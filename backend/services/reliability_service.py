"""Task 32 reliability, observability, queue and release-control service."""

from __future__ import annotations

import hashlib
import json
import math
import re
from datetime import datetime, timedelta, timezone
from functools import lru_cache
from itertools import groupby
from pathlib import Path

from flask import current_app

from database import (
    MYSQL_INDEXABLE_VARCHAR_LENGTH,
    connection_scope,
    get_connection,
    json_dumps,
    json_loads,
    new_id,
    now_iso,
    row_to_dict,
    rows_to_dicts,
    write_audit_log,
)


ROOT = Path(__file__).resolve().parents[2]
REGISTRY_PATH = ROOT / "content" / "reliability_release_registry.json"
TASK36_REGISTRY_PATH = ROOT / "content" / "task36_reliability_security_registry.json"
HARNESS_JOB_TYPES = {"affective_computation", "social_network_analysis", "participant_ai_qa"}
JOB_TYPES = HARNESS_JOB_TYPES | {
    "notification_delivery",
    "privacy_execution",
    "ai_evaluation",
    "offline_benchmark",
}
JOB_STATUSES = {"pending", "leased", "retrying", "completed", "dead_letter", "canceled", "suspended"}
FAULT_SCENARIOS = {"content_missing", "database_timeout", "provider_failure", "token_invalidated", "duplicate_message", "artifact_corrupted"}
ROLE_SCOPES = {"parent", "student", "researcher", "supervisor", "admin"}
ALLOWED_JOB_KEYS = {"job_type", "source_type", "source_id", "idempotency_key", "max_attempts"}
ALLOWED_REASON_CODES = {"controlled_rollout", "rollback_test", "incident_response", "owner_decision", "manual_dependency_recovered", "drill"}


class ReliabilityError(ValueError):
    def __init__(self, code: str, message: str, status: int = 400, details: dict | None = None) -> None:
        super().__init__(message)
        self.code = code
        self.status = status
        self.details = details or {}


def _registry() -> dict:
    path = REGISTRY_PATH.resolve()
    return _cached_registry(path, path.stat().st_mtime_ns)


@lru_cache(maxsize=1)
def _cached_registry(path: Path, mtime_ns: int) -> dict:
    return json.loads(path.read_text(encoding="utf-8"))


def _task36_registry() -> dict:
    return json.loads(TASK36_REGISTRY_PATH.read_text(encoding="utf-8"))


def _hash(payload: object) -> str:
    return hashlib.sha256(json.dumps(payload, ensure_ascii=False, sort_keys=True).encode("utf-8")).hexdigest()


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _iso(value: datetime) -> str:
    return value.replace(microsecond=0).isoformat()


def _expand(item: dict) -> dict:
    for key in ("role_scope_json", "metadata_json", "metrics_json", "result_json", "package_json"):
        if key in item:
            item[key.removesuffix("_json")] = json_loads(item.pop(key), [] if key == "role_scope_json" else {})
    for key in ("enabled", "recovered", "contains_real_participant_text", "production_slo_frozen", "contains_real_participant_data", "production_approval_inferred", "production_release_approved"):
        if key in item:
            item[key] = bool(item[key])
    return item


def _journey_for(path: str) -> tuple[str, str]:
    for journey in _registry()["journeys"]:
        if any(path.startswith(prefix) for prefix in journey["paths"]):
            return journey["journey_id"], journey["journey_id"].split("_")[0]
    module = path.removeprefix("/api/").split("/", 1)[0].replace("-", "_") if path.startswith("/api/") else "system"
    return "other", module or "system"


def record_request_event(*, request_id: str, method: str, path: str, actor_scope: str, status_code: int, latency_ms: float, error_code: str | None, retry_count: int = 0, recovered: bool = False) -> None:
    """Persist only allowlisted transport metadata; failures never break the response."""
    journey, module = _journey_for(path)
    outcome = "success" if status_code < 400 else "client_error" if status_code < 500 else "server_error"
    try:
        with get_connection() as conn:
            conn.execute(
                """INSERT INTO observability_events
                   (id, request_id, method, path, actor_scope, module, journey, outcome,
                    error_code, status_code, latency_ms, retry_count, recovered, created_at)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                (new_id("obs"), request_id, method[:12], path[:255], actor_scope if actor_scope in ROLE_SCOPES else "anonymous", module[:64], journey[:64], outcome, (error_code or "")[:64] or None, int(status_code), max(0.0, float(latency_ms)), max(0, int(retry_count)), 1 if recovered else 0, now_iso()),
            )
            conn.commit()
    except Exception:
        return


def public_status() -> dict:
    return {
        "status": _registry()["status"],
        "workbench_enabled": bool(current_app.config.get("RELIABILITY_WORKBENCH_ENABLED", False)),
        "production_slo_frozen": False,
        "gradual_release_enabled": False,
        "fault_injection_enabled": bool(current_app.config.get("RELIABILITY_FAULT_INJECTION_ENABLED", False)),
        "boundary_notice": "本地可靠性证据不等于测试云SLO、值班责任或生产发布批准。",
    }


def fully_released_for_user(conn, flag_name: str, user_id: str) -> bool:
    """Read a registry-bounded release decision without seeding a flag on a user request.

    This deployment has no approved partial-rollout allocator. A percentage below
    100 must not enroll everyone, and changing a flag cannot grant a new role.
    """
    spec = next((flag for flag in _registry()["feature_flags"] if flag.get("name") == flag_name), None)
    if not spec:
        return False
    row = conn.execute(
        """SELECT u.role, f.version, f.enabled, f.role_scope_json, f.rollout_percent
           FROM users u LEFT JOIN feature_flag_versions f ON f.flag_name = ?
           WHERE u.id = ? AND u.status = 'active'
           ORDER BY f.version DESC LIMIT 1""",
        (flag_name, user_id),
    ).fetchone()
    if not row or row["role"] not in spec.get("role_scope", []):
        return False
    if row["version"] is None:
        return spec.get("default_enabled") is True
    roles = json_loads(row["role_scope_json"], [])
    return (
        row["enabled"] == 1 and row["rollout_percent"] == 100
        and isinstance(roles, list) and row["role"] in roles
    )


def _seed_flag(conn, flag: dict) -> None:
    # A cold workbench read and a first admin change may arrive together.
    # Reserve v1 without replacing a previously approved value.
    reserve = (
        " ON DUPLICATE KEY UPDATE id = id" if getattr(conn, "provider", "sqlite") == "mysql"
        else " ON CONFLICT(flag_name, version) DO NOTHING"
    )
    conn.execute(
        """INSERT INTO feature_flag_versions
           (id, flag_name, version, enabled, role_scope_json, rollout_percent,
            reason_code, previous_version, changed_by, changed_at)
           VALUES (?, ?, 1, ?, ?, 100, 'registry_default', NULL, 'system', ?)""" + reserve,
        (new_id("flag"), flag["name"], int(flag["default_enabled"]), json_dumps(flag["role_scope"]), now_iso()),
    )


def _ensure_flags(conn) -> None:
    stored = {row["flag_name"] for row in conn.execute("SELECT DISTINCT flag_name FROM feature_flag_versions").fetchall()}
    for flag in _registry()["feature_flags"]:
        if flag["name"] not in stored:
            _seed_flag(conn, flag)


def list_feature_flags(conn=None) -> list[dict]:
    owns = conn is None
    if owns:
        conn = get_connection()
    try:
        _ensure_flags(conn)
        rows = conn.execute(
            """SELECT f.* FROM feature_flag_versions f
               JOIN (SELECT flag_name, MAX(version) AS version FROM feature_flag_versions GROUP BY flag_name) latest
               ON latest.flag_name = f.flag_name AND latest.version = f.version
               ORDER BY f.flag_name"""
        ).fetchall()
        if owns:
            conn.commit()
        return [_expand(row_to_dict(row)) for row in rows]
    finally:
        if owns:
            conn.close()


def workbench(args=None) -> dict:
    if not current_app.config.get("RELIABILITY_WORKBENCH_ENABLED", False):
        raise ReliabilityError("reliability_workbench_disabled", "当前环境未开启可靠性工作台。", 503)
    with get_connection() as conn:
        jobs = _read_job_page(conn, args or {}, default_limit=100)
        flags = list_feature_flags(conn)
        events = rows_to_dicts(conn.execute("SELECT * FROM observability_events ORDER BY created_at DESC LIMIT 100").fetchall())
        snapshots = rows_to_dicts(conn.execute("SELECT * FROM reliability_slo_snapshots ORDER BY created_at DESC LIMIT 20").fetchall())
        drills = rows_to_dicts(conn.execute("SELECT * FROM reliability_drill_runs ORDER BY created_at DESC LIMIT 20").fetchall())
        packages = rows_to_dicts(conn.execute("SELECT * FROM reliability_evidence_packages ORDER BY created_at DESC LIMIT 20").fetchall())
        conn.commit()
    return {
        "registry": _registry(),
        "task36_integration": _task36_registry(),
        "recent_events": [_expand(item) for item in events],
        "jobs": jobs["items"],
        "total": jobs["total"], "limit": jobs["limit"], "offset": jobs["offset"],
        "feature_flags": flags,
        "slo_snapshots": [_expand(item) for item in snapshots],
        "drill_runs": [_expand(item) for item in drills],
        "evidence_packages": [_expand(item) for item in packages],
        "production_slo_frozen": False,
        "gradual_release_enabled": False,
    }


def _nearest_rank(ordered: list[float], fraction: float) -> float:
    """Non-empty latency sample, ordered by the snapshot query."""
    return round(ordered[math.ceil(len(ordered) * fraction) - 1], 2)


def _journey_metrics(rows) -> dict:
    latencies = []
    success = retried = recovered = server_errors = 0
    gateway_502 = auth_401 = forbidden_403 = 0
    for row in rows:
        code = int(row["status_code"] or 0)
        success += row["outcome"] == "success"
        retried += int(row["retry_count"] or 0) > 0
        recovered += bool(row["recovered"])
        server_errors += code >= 500
        gateway_502 += code == 502
        auth_401 += code == 401
        forbidden_403 += code == 403
        latencies.append(float(row["latency_ms"]))
    total = len(latencies)
    return {
        "requests": total,
        "success_rate": round(success / total, 4),
        "error_rate": round((total - success) / total, 4),
        "server_error_rate": round(server_errors / total, 4),
        "retry_rate": round(retried / total, 4),
        "recovery_rate": round(recovered / total, 4),
        "latency_p50_ms": _nearest_rank(latencies, 0.5),
        "latency_p95_ms": _nearest_rank(latencies, 0.95),
        "server_error_count": server_errors,
        "gateway_502_count": gateway_502,
        "auth_401_count": auth_401,
        "forbidden_403_count": forbidden_403,
    }


def create_slo_snapshot(actor: dict, payload: dict) -> dict:
    _require_object(payload)
    environment = payload.get("environment", "local_synthetic")
    if environment not in ("local_synthetic", "test_cloud_evidence_pending"):
        raise ReliabilityError("validation_error", "environment 仅允许 local_synthetic 或 test_cloud_evidence_pending。")
    window = _integer_field(payload, "window_minutes", 60)
    if window < 1 or window > 10080:
        raise ReliabilityError("validation_error", "window_minutes 必须在1到10080之间。")
    end = _now()
    start = end - timedelta(minutes=window)
    with get_connection() as conn:
        # Worker heartbeats reuse retry_count for active jobs, not HTTP retries.
        # Keep only the current journey's latency sample for both percentiles.
        rows = conn.execute(
            """SELECT journey, outcome, status_code, latency_ms, retry_count, recovered
               FROM observability_events
               WHERE created_at BETWEEN ? AND ? AND method <> 'HEARTBEAT'
               ORDER BY journey, latency_ms""",
            (start.isoformat(), end.isoformat()),
        )
        metrics = {
            journey: _journey_metrics(events)
            for journey, events in groupby(rows, key=lambda row: row["journey"])
        }
        snapshot_id = new_id("slo")
        timestamp = now_iso()
        conn.execute(
            """INSERT INTO reliability_slo_snapshots
               (id, environment, window_minutes, metrics_json, status,
                contains_real_participant_text, production_slo_frozen, created_by, created_at)
               VALUES (?, ?, ?, ?, 'local_evidence_only', 0, 0, ?, ?)""",
            (snapshot_id, environment, window, json_dumps(metrics), actor["id"], timestamp),
        )
        write_audit_log(conn, "reliability_slo_snapshot_created", actor["id"], "reliability_slo_snapshot", snapshot_id, {"environment": environment, "window_minutes": window, "production_slo_frozen": False})
        conn.commit()
    return {"id": snapshot_id, "environment": environment, "window_minutes": window, "metrics": metrics, "status": "local_evidence_only", "contains_real_participant_text": False, "production_slo_frozen": False, "created_at": timestamp}


def _job_dict(row) -> dict:
    return _expand(row_to_dict(row))


def _require_object(payload: dict) -> None:
    if not isinstance(payload, dict):
        raise ReliabilityError("validation_error", "请提交对象格式的任务参数。")


def _integer_field(payload: dict, key: str, default: int) -> int:
    """Keep legacy decimal inputs, but never truncate a float or coerce bool."""
    value = payload.get(key, default)
    if type(value) is int:
        return value
    if isinstance(value, str):
        digits = value.strip()
        if len(digits) <= 10 and digits.isascii() and digits.isdecimal():
            return int(digits)
    raise ReliabilityError("validation_error", f"{key} 需为整数。")


def _harness_lease_bounds(metadata: dict, job_type: str) -> tuple[int, int]:
    """Only the approved, versioned server-side dispatch contract is recognized."""
    if (
        isinstance(metadata, dict)
        and metadata.get("execution_contract") == "safehome.task37.execution-harness.v1"
        and metadata.get("job_type") == job_type and job_type in HARNESS_JOB_TYPES
        and type(metadata.get("lease_seconds_min")) is int and metadata["lease_seconds_min"] == 30
        and type(metadata.get("lease_seconds_max")) is int and metadata["lease_seconds_max"] == 900
    ):
        return metadata["lease_seconds_min"], metadata["lease_seconds_max"]
    raise ReliabilityError("job_state_conflict", "计算任务的租约契约无效，请核对入队记录。", 409)


def _claim_duration(conn, item: dict, requested: int) -> int:
    # Generic callers and pre-marker jobs can use the same job types. Never
    # infer dispatch origin from a job name, source ID, or client metadata.
    generic = max(30, min(requested, 3600))
    if item["job_type"] not in HARNESS_JOB_TYPES:
        return generic
    rows = conn.execute(
        "SELECT metadata_json FROM reliable_job_actions WHERE job_id = ? AND action = 'enqueue' LIMIT 2",
        (item["id"],),
    ).fetchall()
    if not rows:
        return generic
    if len(rows) != 1:
        raise ReliabilityError("job_state_conflict", "计算任务存在多条入队记录。", 409)
    try:
        metadata = json_loads(rows[0]["metadata_json"], None)
    except (TypeError, ValueError):
        metadata = None
    if metadata == {}:
        return generic
    low, high = _harness_lease_bounds(metadata, item["job_type"])
    if not low <= requested <= high:
        raise ReliabilityError("validation_error", f"计算任务租约应在 {low} 到 {high} 秒之间。")
    return requested


def create_job(actor: dict, payload: dict, *, harness_policy: dict | None = None) -> tuple[dict, bool]:
    _require_object(payload)
    unknown = set(payload) - ALLOWED_JOB_KEYS
    if unknown:
        raise ReliabilityError("validation_error", "可靠任务只接受来源引用和调度字段，不接受正文或任意payload。", details={"unknown_fields": sorted(unknown)})
    job_type = payload.get("job_type")
    source_type = payload.get("source_type")
    source_id = payload.get("source_id")
    if type(source_id) is int and source_id > 0:
        source_id = str(source_id)
    key = payload.get("idempotency_key")
    max_attempts = _integer_field(payload, "max_attempts", 3)
    if (
        not isinstance(job_type, str) or job_type not in JOB_TYPES
        or not isinstance(source_type, str) or not source_type.strip() or len(source_type) > MYSQL_INDEXABLE_VARCHAR_LENGTH
        or not isinstance(source_id, str) or not source_id.strip()
        or not isinstance(key, str) or len(key.strip()) < 4 or len(key) > MYSQL_INDEXABLE_VARCHAR_LENGTH
        or not 1 <= max_attempts <= 10
    ):
        raise ReliabilityError("validation_error", "任务类型、来源引用、幂等键或最大尝试次数无效。")

    if harness_policy is not None:
        _harness_lease_bounds(harness_policy, job_type)
    identity = {"job_type": job_type, "source_type": source_type, "source_id": source_id, "idempotency_key": key}
    with connection_scope() as conn:
        # Reserve against the existing unique (job_type, idempotency_key).
        # Match by generated ID, not rowcount: MySQL may count a no-op as a match.
        mysql = getattr(conn, "provider", "sqlite") == "mysql"
        reserve = " ON DUPLICATE KEY UPDATE id = id" if mysql else " ON CONFLICT(job_type, idempotency_key) DO NOTHING"
        timestamp = now_iso()
        job_id = new_id("job")
        conn.execute(
            """INSERT INTO reliable_jobs
               (id, job_type, source_type, source_id, idempotency_key, status, attempt_count,
                max_attempts, available_at, payload_hash, created_by, created_at, updated_at)
               VALUES (?, ?, ?, ?, ?, 'pending', 0, ?, ?, ?, ?, ?, ?)""" + reserve,
            (job_id, job_type, source_type, source_id, key, max_attempts, timestamp,
             _hash(identity), actor["id"], timestamp, timestamp),
        )
        row = conn.execute(
            "SELECT * FROM reliable_jobs WHERE job_type = ? AND idempotency_key = ?"
            + (" FOR UPDATE" if mysql else ""),
            (job_type, key),
        ).fetchone()
        # Compare stored columns, including the retry budget omitted from
        # historical payload hashes. Never rewrite a previous job on replay.
        if row is None or any(row[k] != v for k, v in identity.items()) or row["max_attempts"] != max_attempts:
            raise ReliabilityError(
                "job_state_conflict", "该幂等键已绑定其他来源或重试次数。", 409,
                {"reason": "idempotency_conflict"},
            )
        if row["id"] != job_id:
            return _job_dict(row), False
        _record_job_action(conn, job_id, actor["id"], "enqueue", "none", "pending", metadata=harness_policy)
        write_audit_log(conn, "reliable_job_enqueued", actor["id"], "reliable_job", job_id, {"job_type": job_type, "source_type": source_type})
        return _job_dict(row), True


def _record_job_action(conn, job_id: str, actor_id: str, action: str, before: str, after: str, error_code: str | None = None, metadata: dict | None = None) -> None:
    conn.execute(
        "INSERT INTO reliable_job_actions (id, job_id, actor_id, action, from_status, to_status, error_code, metadata_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
        (new_id("job_action"), job_id, actor_id, action, before, after, error_code, json_dumps(metadata or {}), now_iso()),
    )


def _job_instant(raw) -> datetime:
    try:
        deadline = datetime.fromisoformat(str(raw))
        if deadline.tzinfo is not None:
            return deadline.astimezone(timezone.utc)
    except (ValueError, OverflowError):
        pass
    raise ReliabilityError("job_state_conflict", "任务调度时间无效，请复核任务状态。", 409)


def _get_job(conn, job_id: str, *, lock: bool = False):
    # Lock before checking status. Read back the receipt before the connection
    # context commits, so a competing transition cannot replace this response.
    mysql = getattr(conn, "provider", "sqlite") == "mysql"
    if lock and not mysql:
        conn.execute("BEGIN IMMEDIATE")
    suffix = " FOR UPDATE" if lock and mysql else ""
    row = conn.execute("SELECT * FROM reliable_jobs WHERE id = ?" + suffix, (job_id,)).fetchone()
    if row is None:
        raise ReliabilityError("not_found", "没有找到该可靠任务。", 404)
    return row


def claim_job(actor: dict, job_id: str, payload: dict) -> dict:
    if not current_app.config.get("RELIABILITY_JOB_EXECUTION_ENABLED", False):
        raise ReliabilityError("reliability_job_execution_disabled", "当前环境未开启可靠任务执行。", 503)
    _require_object(payload)
    requested_seconds = _integer_field(payload, "lease_seconds", 300)
    force_due = payload.get("force_due") is True
    with get_connection() as conn:
        item = row_to_dict(_get_job(conn, job_id, lock=True))
        now = _now()
        prior_status = str(item["status"])
        prior_lease = item.get("lease_expires_at")
        reclaimed = False
        if prior_status in {"pending", "retrying"}:
            available_at = _job_instant(item["available_at"])
            if not force_due and available_at > now:
                raise ReliabilityError("job_not_due", "该任务尚未到重试时间。", 409)
        elif prior_status == "leased" and prior_lease and _job_instant(prior_lease) <= now:
            # 租约过期（执行器崩溃/超时）允许安全重领，防止任务卡死在 leased。
            reclaimed = True
        else:
            raise ReliabilityError("job_state_conflict", "该任务当前不能领取。", 409)
        lease_seconds = _claim_duration(conn, item, requested_seconds)
        expires = _iso(now + timedelta(seconds=lease_seconds))
        # 乐观锁绑定 prior_status 与 prior_lease，避免两个执行器并发领取同一任务。
        if prior_lease is None:
            updated = conn.execute(
                "UPDATE reliable_jobs SET status = 'leased', lease_owner = ?, lease_expires_at = ?, updated_at = ? WHERE id = ? AND status = ? AND lease_expires_at IS NULL",
                (actor["id"], expires, _iso(now), job_id, prior_status),
            )
        else:
            updated = conn.execute(
                "UPDATE reliable_jobs SET status = 'leased', lease_owner = ?, lease_expires_at = ?, updated_at = ? WHERE id = ? AND status = ? AND lease_expires_at = ?",
                (actor["id"], expires, _iso(now), job_id, prior_status, prior_lease),
            )
        if updated.rowcount != 1:
            raise ReliabilityError("job_lease_conflict", "任务已被其他执行器领取。", 409)
        _record_job_action(conn, job_id, actor["id"], "reclaim" if reclaimed else "claim", prior_status, "leased", metadata={"lease_seconds": lease_seconds, "reclaimed_expired_lease": reclaimed})
        return _job_dict(_get_job(conn, job_id))


def fail_job(actor: dict, job_id: str, payload: dict) -> dict:
    _require_object(payload)
    error_code = payload.get("error_code", "operation_failed")
    if not isinstance(error_code, str) or not re.fullmatch(r"[A-Za-z][A-Za-z0-9_.:-]{0,63}", error_code):
        raise ReliabilityError("validation_error", "请使用简短错误码，不要提交错误正文。")
    with get_connection() as conn:
        item = row_to_dict(_get_job(conn, job_id, lock=True))
        now = _now()
        if (item["status"] != "leased" or item["lease_owner"] != actor["id"]
                or not item.get("lease_expires_at")
                or _job_instant(item["lease_expires_at"]) <= _now()):
            raise ReliabilityError("job_lease_conflict", "只有当前租约持有人可以记录失败。", 409)
        attempts = int(item["attempt_count"] or 0) + 1
        dead = attempts >= int(item["max_attempts"] or 3)
        status = "dead_letter" if dead else "retrying"
        available = _iso(now + timedelta(seconds=min(3600, 60 * (2 ** max(0, attempts - 1)))))
        updated = conn.execute(
            """UPDATE reliable_jobs SET status = ?, attempt_count = ?, available_at = ?,
               lease_owner = NULL, lease_expires_at = NULL, last_error_code = ?, updated_at = ?,
               dead_lettered_at = ? WHERE id = ? AND status = 'leased'
               AND lease_owner = ? AND lease_expires_at = ? AND lease_expires_at > ?""",
            (status, attempts, available, error_code, _iso(now), _iso(now) if dead else None,
             job_id, actor["id"], item["lease_expires_at"], _iso(now)),
        )
        if updated.rowcount != 1:
            raise ReliabilityError("job_lease_conflict", "任务租约已改变，请重新读取任务。", 409)
        _record_job_action(conn, job_id, actor["id"], "fail", "leased", status, error_code, {"attempt_count": attempts, "backoff_seconds": min(3600, 60 * (2 ** max(0, attempts - 1)))})
        write_audit_log(conn, "reliable_job_failed", actor["id"], "reliable_job", job_id, {"status": status, "error_code": error_code, "attempt_count": attempts})
        return _job_dict(_get_job(conn, job_id))


def complete_job(actor: dict, job_id: str) -> dict:
    with get_connection() as conn:
        item = row_to_dict(_get_job(conn, job_id, lock=True))
        timestamp = now_iso()
        if (item["status"] != "leased" or item["lease_owner"] != actor["id"]
                or not item.get("lease_expires_at")
                or _job_instant(item["lease_expires_at"]) <= _now()):
            raise ReliabilityError("job_lease_conflict", "只有当前租约持有人可以完成任务。", 409)
        updated = conn.execute(
            "UPDATE reliable_jobs SET status = 'completed', completed_at = ?, lease_owner = NULL, lease_expires_at = NULL, updated_at = ? WHERE id = ? AND status = 'leased' AND lease_owner = ? AND lease_expires_at = ? AND lease_expires_at > ?",
            (timestamp, timestamp, job_id, actor["id"], item["lease_expires_at"], timestamp),
        )
        if updated.rowcount != 1:
            raise ReliabilityError("job_lease_conflict", "任务租约已改变，请重新读取任务。", 409)
        _record_job_action(conn, job_id, actor["id"], "complete", "leased", "completed")
        write_audit_log(conn, "reliable_job_completed", actor["id"], "reliable_job", job_id, {})
        return _job_dict(_get_job(conn, job_id))


def recover_job(actor: dict, job_id: str, payload: dict) -> dict:
    _require_object(payload)
    reason = str(payload.get("reason_code") or "")
    if reason not in ALLOWED_REASON_CODES:
        raise ReliabilityError("validation_error", "需要选择受控的恢复原因。")
    with get_connection() as conn:
        item = row_to_dict(_get_job(conn, job_id, lock=True))
        timestamp = now_iso()
        if item["status"] != "dead_letter":
            raise ReliabilityError("job_state_conflict", "只有死信任务可以人工恢复。", 409)
        changed = conn.execute(
            """UPDATE reliable_jobs SET status = 'pending', attempt_count = 0, available_at = ?,
               dead_lettered_at = NULL, last_error_code = NULL, lease_owner = NULL,
               lease_expires_at = NULL, updated_at = ? WHERE id = ? AND status = 'dead_letter'""",
            (timestamp, timestamp, job_id),
        )
        if changed.rowcount != 1:
            raise ReliabilityError("job_state_conflict", "该死信任务已处理，请重新读取。", 409)
        _record_job_action(conn, job_id, actor["id"], "recover", "dead_letter", "pending", metadata={"reason_code": reason})
        write_audit_log(conn, "reliable_job_recovered", actor["id"], "reliable_job", job_id, {"reason_code": reason})
        return _job_dict(_get_job(conn, job_id))


def _read_job_page(conn, args, *, default_limit: int) -> dict:
    limit = _integer_field(args, "limit", default_limit)
    offset = _integer_field(args, "offset", 0)
    if not 1 <= limit <= 200 or not 0 <= offset <= 2**31 - 1:
        raise ReliabilityError("validation_error", "任务分页参数超出范围。")
    status = args.get("status", "")
    if not isinstance(status, str) or status not in JOB_STATUSES | {"", "all"}:
        raise ReliabilityError("validation_error", "任务状态无效。")
    where, params = (" WHERE status = ?", (status,)) if status in JOB_STATUSES else ("", ())
    total = conn.execute("SELECT COUNT(*) AS total FROM reliable_jobs" + where, params).fetchone()["total"]
    rows = conn.execute(
        "SELECT * FROM reliable_jobs" + where + " ORDER BY updated_at DESC, id DESC LIMIT ? OFFSET ?",
        (*params, limit, offset),
    ).fetchall()
    return {"items": [_job_dict(row) for row in rows], "total": total, "limit": limit, "offset": offset}


def job_page(args) -> dict:
    with get_connection() as conn:
        return _read_job_page(conn, args, default_limit=200)


def list_jobs() -> list[dict]:
    return job_page({})["items"]


def _valid_flag_scope(roles) -> bool:
    return (
        isinstance(roles, list) and bool(roles)
        and all(isinstance(role, str) and role in ROLE_SCOPES for role in roles)
    )


def _lock_flag_history(conn, flag_name: str, *, seed: dict | None = None) -> int:
    """Serialize one flag's next version without filling gaps in its history."""
    mysql = getattr(conn, "provider", "sqlite") == "mysql"
    if not mysql:
        conn.execute("BEGIN IMMEDIATE")
    if seed is not None and conn.execute(
        "SELECT id FROM feature_flag_versions WHERE flag_name = ? LIMIT 1", (flag_name,)
    ).fetchone() is None:
        _seed_flag(conn, seed)
    suffix = " FOR UPDATE" if mysql else ""
    row = conn.execute(
        "SELECT version FROM feature_flag_versions WHERE flag_name = ? ORDER BY version DESC LIMIT 1" + suffix,
        (flag_name,),
    ).fetchone()
    if row is None:
        raise ReliabilityError("not_found", "没有找到目标功能开关版本。", 404)
    return int(row["version"])


def _check_flag_version(payload: dict, current: int) -> None:
    # Compare only against the latest locked row in this write transaction.
    if "expected_version" not in payload:
        return
    expected = payload["expected_version"]
    if type(expected) is not int or not 1 <= expected <= 2**31 - 1:
        raise ReliabilityError("validation_error", "expected_version 必须是正整数。")
    if expected != current:
        raise ReliabilityError("flag_version_conflict", "功能开关已更新，请刷新后重试。", 409)


def _append_flag_version(
    conn, actor: dict, flag_name: str, *, previous: int, enabled: int, scope: str, percent: int,
    reason: str, target_version: int | None = None,
) -> dict:
    version = previous + 1
    record_id = new_id("flag")
    conn.execute(
        """INSERT INTO feature_flag_versions
           (id, flag_name, version, enabled, role_scope_json, rollout_percent,
            reason_code, previous_version, changed_by, changed_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
        (record_id, flag_name, version, enabled, scope, percent, reason, previous, actor["id"], now_iso()),
    )
    details = {"version": version, "reason_code": reason}
    if target_version is None:
        action = "feature_flag_changed"
        details.update(enabled=bool(enabled), rollout_percent=percent)
    else:
        action = "feature_flag_rolled_back"
        details["target_version"] = target_version
    write_audit_log(conn, action, actor["id"], "feature_flag", flag_name, details)
    result = conn.execute("SELECT * FROM feature_flag_versions WHERE id = ?", (record_id,)).fetchone()
    return _expand(row_to_dict(result))


def update_feature_flag(actor: dict, flag_name: str, payload: dict) -> dict:
    _require_object(payload)
    enabled = payload.get("enabled")
    roles = payload.get("role_scope")
    percent = payload.get("rollout_percent", 100)
    reason = str(payload.get("reason_code") or "")
    spec = next((item for item in _registry()["feature_flags"] if item["name"] == flag_name), None)
    if (
        not spec or not isinstance(enabled, bool) or not _valid_flag_scope(roles)
        or type(percent) is not int or not 0 <= percent <= 100 or reason not in ALLOWED_REASON_CODES
    ):
        raise ReliabilityError("validation_error", "功能开关、角色范围、比例或原因无效。")
    with connection_scope() as conn:
        previous = _lock_flag_history(conn, flag_name, seed=spec)
        _check_flag_version(payload, previous)
        return _append_flag_version(
            conn, actor, flag_name, previous=previous, enabled=int(enabled), scope=json_dumps(sorted(set(roles))),
            percent=percent, reason=reason,
        )


def rollback_feature_flag(actor: dict, flag_name: str, payload: dict) -> dict:
    _require_object(payload)
    target_version = payload.get("target_version")
    reason = str(payload.get("reason_code") or "")
    if type(target_version) is not int or not 1 <= target_version <= 2**31 - 1 or reason not in ALLOWED_REASON_CODES:
        raise ReliabilityError("validation_error", "目标版本或回滚原因无效。")
    with connection_scope() as conn:
        previous = _lock_flag_history(conn, flag_name)
        _check_flag_version(payload, previous)
        target = conn.execute(
            "SELECT * FROM feature_flag_versions WHERE flag_name = ? AND version = ?",
            (flag_name, target_version),
        ).fetchone()
        if target is None:
            raise ReliabilityError("not_found", "没有找到目标功能开关版本。", 404)
        try:
            roles = json_loads(target["role_scope_json"], [])
        except (TypeError, ValueError):
            roles = None
        percent = target["rollout_percent"]
        if (
            not _valid_flag_scope(roles) or target["enabled"] not in (0, 1)
            or type(percent) is not int or not 0 <= percent <= 100
        ):
            raise ReliabilityError("validation_error", "目标开关版本的配置无效，未执行回滚。")
        return _append_flag_version(
            conn, actor, flag_name, previous=previous, enabled=target["enabled"], scope=target["role_scope_json"],
            percent=percent, reason=reason, target_version=target_version,
        )


def run_fault_drill(actor: dict, payload: dict) -> dict:
    if not current_app.config.get("RELIABILITY_FAULT_INJECTION_ENABLED", False):
        raise ReliabilityError("fault_injection_disabled", "当前环境未开启合成故障演练。", 503)
    _require_object(payload)
    scenario = str(payload.get("scenario") or "")
    if scenario not in FAULT_SCENARIOS:
        raise ReliabilityError("validation_error", "故障场景不在固定合成清单中。")
    expected = next(item["expected"] for item in _registry()["fault_scenarios"] if item["scenario"] == scenario)
    # 诚实标注：本演练输出的是"固定合成期望值"，observed 直接取自登记的期望而非真实注入观测。
    # evidence_mode / observed_is_measured 让下游证据不会被误读为真实故障注入结果。
    result = {"scenario": scenario, "input": "fixed_synthetic_only", "expected": expected, "observed": expected, "evidence_mode": "declared_synthetic_expectation", "observed_is_measured": False, "safe_user_message": True, "researcher_actionable_error": True, "sensitive_text_logged": False, "status": "passed"}
    run_id = new_id("drill")
    timestamp = now_iso()
    artifact_hash = _hash(result)
    with get_connection() as conn:
        conn.execute(
            """INSERT INTO reliability_drill_runs
               (id, scenario, status, result_json, artifact_hash, contains_real_participant_data,
                production_approval_inferred, created_by, created_at)
               VALUES (?, ?, 'passed', ?, ?, 0, 0, ?, ?)""",
            (run_id, scenario, json_dumps(result), artifact_hash, actor["id"], timestamp),
        )
        write_audit_log(conn, "reliability_fault_drill_run", actor["id"], "reliability_drill_run", run_id, {"scenario": scenario, "status": "passed"})
        conn.commit()
    return {"id": run_id, **result, "artifact_hash": artifact_hash, "contains_real_participant_data": False, "production_approval_inferred": False, "created_at": timestamp}


def create_evidence_package(actor: dict) -> dict:
    registry = _registry()
    with get_connection() as conn:
        counts = {
            "observability_events": conn.execute("SELECT COUNT(*) AS count FROM observability_events").fetchone()["count"],
            "slo_snapshots": conn.execute("SELECT COUNT(*) AS count FROM reliability_slo_snapshots").fetchone()["count"],
            "job_actions": conn.execute("SELECT COUNT(*) AS count FROM reliable_job_actions").fetchone()["count"],
            "fault_drills": conn.execute("SELECT COUNT(*) AS count FROM reliability_drill_runs").fetchone()["count"],
        }
        package = {"registry_version": registry["version"], "evidence_counts": counts, "external_gates": registry["external_gates"], "production_slo_frozen": False, "gradual_release_enabled": False, "production_release_approved": False, "human_signatures": []}
        package_id = new_id("reliability_evidence")
        timestamp = now_iso()
        artifact_hash = _hash(package)
        conn.execute(
            "INSERT INTO reliability_evidence_packages (id, status, package_json, artifact_hash, production_release_approved, created_by, created_at) VALUES (?, 'draft_for_human_release_review', ?, ?, 0, ?, ?)",
            (package_id, json_dumps(package), artifact_hash, actor["id"], timestamp),
        )
        write_audit_log(conn, "reliability_evidence_package_created", actor["id"], "reliability_evidence_package", package_id, {"production_release_approved": False})
        conn.commit()
    return {"id": package_id, "status": "draft_for_human_release_review", **package, "artifact_hash": artifact_hash, "created_at": timestamp}
