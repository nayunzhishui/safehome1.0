"""RC0810-F21 protected health, incident and isolated drill contracts."""

from __future__ import annotations

from datetime import datetime
import hmac
import ipaddress
import json
import logging
from pathlib import Path
import re
from typing import Any
import unicodedata
import uuid

from flask import current_app, g, has_request_context, request

from database import get_connection
from services.redis_service import health as redis_health


ROOT = Path(__file__).resolve().parents[2]
POLICY_PATH = ROOT / "config" / "rc0810" / "operations_reliability_policy.json"


class OperationsReliabilityError(ValueError):
    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code


def load_operations_policy() -> dict:
    return json.loads(POLICY_PATH.read_text(encoding="utf-8"))


def _trusted_source(remote_addr: str | None, configured_cidrs: str) -> bool:
    try:
        address = ipaddress.ip_address(str(remote_addr or ""))
    except ValueError:
        return False
    networks = []
    for value in configured_cidrs.split(","):
        if not value.strip():
            continue
        try:
            networks.append(ipaddress.ip_network(value.strip(), strict=True))
        except ValueError:
            return False
    return any(address in network for network in networks)


def protected_health_allowed() -> bool:
    """Require the operations token in production; local CIDRs are explicit."""

    configured = str(current_app.config.get("OPERATIONS_HEALTH_TOKEN") or "")
    supplied = str(request.headers.get("X-Operations-Token") or "")
    token_allowed = bool(configured and supplied and hmac.compare_digest(configured, supplied))
    if str(current_app.config.get("APP_ENV") or "").lower() == "production":
        return token_allowed
    trusted_cidrs = str(current_app.config.get("OPERATIONS_HEALTH_TRUSTED_CIDRS") or "")
    return token_allowed or _trusted_source(request.remote_addr, trusted_cidrs)


def protected_runtime_components() -> dict:
    redis = redis_health()
    try:
        with get_connection() as conn:
            scheduler_row = conn.execute(
                "SELECT * FROM safety_scheduler_runtime WHERE id = 'global'"
            ).fetchone()
            latest_run = conn.execute(
                "SELECT status FROM safety_scheduler_runs ORDER BY updated_at DESC LIMIT 1"
            ).fetchone()
        if scheduler_row is None:
            raise LookupError("scheduler_runtime_missing")
        scheduler_enabled = bool(current_app.config.get("SAFETY_SCHEDULER_ENABLED", False))
        scheduler_public = {
            "enabled": scheduler_enabled,
            "ok": not scheduler_enabled or not scheduler_row["paused"] and not scheduler_row["kill_switch"],
            "paused": bool(scheduler_row["paused"]),
            "kill_switch": bool(scheduler_row["kill_switch"]),
            "backlog_count": int(scheduler_row["backlog_count"] or 0),
            "oldest_due_age_seconds": int(scheduler_row["oldest_due_age_seconds"] or 0),
            "last_run_status": latest_run["status"] if latest_run else None,
        }
    except Exception:
        scheduler_public = {"enabled": bool(current_app.config.get("SAFETY_SCHEDULER_ENABLED", False)), "ok": False}
    try:
        with get_connection() as conn:
            pending = int(
                conn.execute(
                    "SELECT COUNT(*) AS count FROM reliable_jobs WHERE status IN ('pending','leased','retrying')"
                ).fetchone()["count"]
            )
            dead = int(
                conn.execute(
                    "SELECT COUNT(*) AS count FROM reliable_jobs WHERE status = 'dead_letter'"
                ).fetchone()["count"]
            )
            notification_backlog = int(
                conn.execute(
                    "SELECT COUNT(*) AS count FROM notification_deliveries WHERE status IN ('pending','retrying')"
                ).fetchone()["count"]
            )
        queues = {
            "ok": pending < 100 and dead == 0,
            "pending_jobs": pending,
            "dead_letter_jobs": dead,
            "notification_backlog": notification_backlog,
        }
    except Exception:
        queues = {"ok": False, "pending_jobs": None, "dead_letter_jobs": None, "notification_backlog": None}
    redis_public = {
        "enabled": bool(redis.get("enabled")),
        "ok": bool(redis.get("ok")),
        "status": redis.get("status"),
        "latency_ms": redis.get("latency_ms"),
    }
    return {"redis": redis_public, "queues": queues, "scheduler": scheduler_public}


# Character-level checks do not turn arbitrary text into safe metadata. Only
# project known fields, and reject unrecognised incident structures entirely.
_MACHINE_CODE = re.compile(r"[a-z][a-z0-9_]{0,79}")
_EVIDENCE_REF = re.compile(
    r"(?:[a-z][a-z0-9_]{0,31}:[a-z0-9][a-z0-9._-]{0,95}"
    r"|evidence://[a-z0-9][a-z0-9_-]{0,31}(?:/[a-z0-9][a-z0-9_-]{0,63}){1,4}"
    r"|[a-zA-Z][a-zA-Z0-9_]{0,31}(?:-[a-zA-Z0-9_]{1,32}){1,8})"
)
_TIMESTAMP = re.compile(r"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,6})?(?:Z|[+-]\d\d:\d\d)", re.ASCII)
_TRACE_ID = re.compile(
    r"(?:[a-fA-F0-9]{32}|[a-fA-F0-9]{8}(?:-[a-fA-F0-9]{4}){3}-[a-fA-F0-9]{12}"
    r"|[a-z][a-z0-9]*(?:-[a-z0-9]+)+)"
)
_SENSITIVE = frozenset({
    "authorization", "cookie", "setcookie", "password", "accesstoken", "token",
    "secret", "credential", "phone", "mobile", "contact", "rawanswer", "answers",
    "participanttext", "messagebody", "eventdescription", "brieftext", "querystring",
})


def _key(value: str) -> str:
    return "".join(c for c in unicodedata.normalize("NFKC", value).casefold() if c.isalnum())


def contains_sensitive_metadata(value: Any, prohibited=()) -> bool:
    """Fail closed on non-JSON, cyclic, too deep or oversized metadata before storage."""
    denied = _SENSITIVE.union(_key(key) for key in prohibited)
    budget = 1024

    def unsafe(item, depth):
        nonlocal budget
        budget -= 1
        if depth > 12 or budget < 0:
            return True
        if isinstance(item, dict):
            return any(
                not isinstance(k, str) or len(k) > 128 or _key(k) in denied or unsafe(v, depth + 1)
                for k, v in item.items()
            )
        if isinstance(item, list):
            return any(unsafe(v, depth + 1) for v in item)
        return item is not None and not isinstance(item, (str, bool, int, float))

    return unsafe(value, 0)


def _machine_value(value, pattern=_MACHINE_CODE) -> bool:
    return isinstance(value, str) and bool(pattern.fullmatch(value)) and not re.search(r"\d{7}", value)


def _incident_time(value) -> bool:
    if not isinstance(value, str) or not _TIMESTAMP.fullmatch(value):
        return False
    try:
        datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        return False
    return True


def safe_request_id(value: str) -> str:
    # Retain UUIDs and short, conventional client trace labels; not opaque headers.
    if 8 <= len(value) <= 64 and _TRACE_ID.fullmatch(value):
        if len(value) in (32, 36) and re.fullmatch(r"[0-9a-fA-F-]+", value):
            return value
        if not re.search(r"\d{7}", value) and not _SENSITIVE.intersection(value.split("-")):
            return value
    return uuid.uuid4().hex


def _route_template() -> str:
    return request.url_rule.rule if request.url_rule is not None else "<unmatched>"


def _exception_class(error) -> str:
    name = type(error).__name__
    return name if re.fullmatch(r"[A-Z][a-zA-Z0-9]{0,79}", name) else "Exception"


class _ProjectedLine(str):
    """Internal marker for a line already projected, not inferred from message text."""


def log_request_completion(logger, *, status, request_id, duration_ms, actor_scope, error_code, retry_count):
    template = _route_template()
    event = {
        "event": "http_request", "request_id": request_id,
        "method": request.method if request.method in {"GET", "POST", "PUT", "DELETE", "PATCH", "HEAD", "OPTIONS"} else "OTHER",
        "path": template, "status": status, "duration_ms": duration_ms,
        "actor_scope": actor_scope if actor_scope in {"anonymous", "student", "parent", "researcher", "supervisor", "admin"} else "other",
        "error_code": error_code if _machine_value(error_code) else None,
        "retry_count": retry_count,
    }
    if status >= 500:
        event.update(
            route_template=template, error_code=event["error_code"] or f"http_{status}",
            exception_class=getattr(g, "_request_exception_class", "HTTPStatusResponse"),
        )
        if hasattr(g, "_request_exception_site"):
            event["exception_site"] = g._request_exception_site
    logger.log(logging.ERROR if status >= 500 else logging.INFO,
               _ProjectedLine(json.dumps(event, ensure_ascii=False)))


def remember_request_exception(error) -> None:
    # Never hand the exception object, arguments, source line or traceback to a formatter.
    g._request_exception_class = _exception_class(error)
    if error.__traceback__:
        frame = error.__traceback__
        while frame.tb_next:
            frame = frame.tb_next
        module = Path(frame.tb_frame.f_code.co_filename).stem
        if _machine_value(module):
            g._request_exception_site = f"{module}:{frame.tb_lineno}"


def _auth_diagnostic(record) -> str:
    # Preserve useful typed upstream diagnostics, not credentials or header values.
    args = record.args
    if not isinstance(args, tuple):
        return ""
    if record.msg == "wechat_upstream_errcode operation=%s errcode=%s" and len(args) == 2:
        operation, code = args
        if operation in ("jscode2session", "oa_oauth2_access_token", "stable_access_token", "getuserphonenumber"):
            if type(code) is int and abs(code) < 1000000:
                return f"wechat_upstream_errcode operation={operation} errcode={code}"
    if record.msg == "cloudbase_identity_rejected reason=%s source=%s appid_present=%s" and len(args) == 3:
        reason, source, appid = args
        if reason in ("openid", "unionid", "source", "appid") and type(appid) is bool:
            return f"cloudbase_identity_rejected reason={reason} source={'-' if source == '-' else 'present'} appid_present={appid}"
    return ""


class RequestLogFilter(logging.Filter):
    """Prevent unstructured request diagnostics and traceback text reaching configured sinks."""

    def filter(self, record):
        if isinstance(record.msg, _ProjectedLine):
            return True
        if not has_request_context() and record.name != "werkzeug":
            return True
        diagnostic = _auth_diagnostic(record) if type(record.msg) is str else ""
        event = {
            "event": "request_diagnostic",
            "request_id": getattr(g, "request_id", None) if has_request_context() else None,
            "route_template": _route_template() if has_request_context() else "<server>",
            "error_code": "request_diagnostic",
            "exception_class": _exception_class(record.exc_info[1]) if record.exc_info and record.exc_info[1] else None,
            "source": f"{record.module}:{record.lineno}" if _machine_value(record.module) else "external",
        }
        if diagnostic:
            event["diagnostic"] = diagnostic
        record.msg = _ProjectedLine(json.dumps(event, ensure_ascii=False))
        record.name = "safehome"
        record.args = ()
        record.exc_info = record.exc_text = record.stack_info = None
        return True


def sanitize_incident_record(payload: dict[str, Any]) -> dict:
    policy = load_operations_policy()["incident_record"]
    if not isinstance(payload, dict) or contains_sensitive_metadata(payload, policy["prohibited_fields"]):
        raise OperationsReliabilityError(
            "incident_sensitive_field_forbidden",
            "事件记录不得包含参与者正文、回答或凭据。",
        )
    allowed = set(policy["required_fields"])
    unknown = set(payload) - allowed
    if unknown:
        raise OperationsReliabilityError("incident_unknown_field", "事件记录包含未登记字段。")
    required = allowed - {"recovered_at"}
    if any(payload.get(field) in (None, "", []) for field in required):
        raise OperationsReliabilityError("incident_required_field_missing", "事件时间线或处置字段不完整。")
    arrays = ("evidence_refs", "decisions", "followup_actions")
    if not all(isinstance(payload.get(field), list) for field in arrays):
        raise OperationsReliabilityError("incident_list_field_invalid", "事件证据、决策和后续动作必须为数组。")
    if not (
        _machine_value(payload["impact_code"])
        and all(_incident_time(payload[field]) for field in ("started_at", "detected_at"))
        and (payload.get("recovered_at") is None or _incident_time(payload["recovered_at"]))
        and all(_machine_value(ref, _EVIDENCE_REF) for ref in payload["evidence_refs"])
        and all(_machine_value(code) for field in ("decisions", "followup_actions") for code in payload[field])
    ):
        raise OperationsReliabilityError("incident_value_invalid", "事件记录仅允许机器码、带时区时间和证据引用。")
    return {field: list(payload[field]) if field in arrays else payload.get(field) for field in policy["required_fields"]}


def _alert_state(alert_id: str, metrics: dict[str, Any]) -> bool:
    checks = {
        "http_5xx_spike": lambda: float(metrics.get("http_5xx_rate", 0)) > 0.02,
        "database_unavailable": lambda: metrics.get("database_ok") is False,
        "redis_unavailable": lambda: metrics.get("redis_enabled") is True and metrics.get("redis_ok") is False,
        "queue_backlog": lambda: int(metrics.get("pending_jobs", 0)) >= 100 or int(metrics.get("dead_letter_jobs", 0)) > 0,
        "content_version_mismatch": lambda: metrics.get("content_version_match") is False,
    }
    return bool(checks[alert_id]())


def _recovery_state(alert_id: str, metrics: dict[str, Any]) -> bool:
    checks = {
        "http_5xx_spike": lambda: float(metrics.get("http_5xx_rate", 1)) <= 0.005,
        "database_unavailable": lambda: metrics.get("database_ok") is True and metrics.get("integrity_check") is True,
        "redis_unavailable": lambda: metrics.get("redis_ok") is True,
        "queue_backlog": lambda: int(metrics.get("pending_jobs", 100)) < 50 and int(metrics.get("dead_letter_jobs", 1)) == 0,
        "content_version_mismatch": lambda: metrics.get("content_version_match") is True and metrics.get("artifact_hash_verified") is True,
    }
    return bool(checks[alert_id]())


def run_isolated_drills(policy: dict | None = None) -> dict:
    policy = policy or load_operations_policy()
    results = []
    for drill in policy["isolated_drills"]:
        results.append(
            {
                "scenario": drill["scenario"],
                "alert": drill["alert"],
                "alert_detected": _alert_state(drill["alert"], drill["injected"]),
                "recovery_verified": _recovery_state(drill["alert"], drill["recovered"]),
                "evidence_mode": "isolated_policy_injection",
            }
        )
    return {
        "ok": all(item["alert_detected"] and item["recovery_verified"] for item in results),
        "results": results,
        "contains_real_participant_data": False,
        "production_mutation_executed": False,
        "production_gate_eligible": False,
    }
