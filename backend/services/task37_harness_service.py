"""Metadata-only execution harness for Task 37 production computations."""

from __future__ import annotations

import hashlib
import json
from datetime import datetime, timezone
from pathlib import Path

from database import connection_scope, get_connection, new_id, now_iso, row_to_dict
from services.research_access_service import ResearchAccessError
from services.research_analysis_service import visible_analysis_rates
from services.reliability_service import (
    ALLOWED_REASON_CODES,
    ReliabilityError,
    _get_job,
    _integer_field,
    _record_job_action,
    _require_object,
    create_job,
)


ROOT = Path(__file__).resolve().parents[2]
CONTRACT_PATH = ROOT / "content" / "task37_execution_harness.json"
SENSITIVE_KEYS = {
    "raw_text",
    "text",
    "content",
    "body",
    "prompt",
    "answer",
    "password",
    "secret",
    "token",
    "phone",
    "openid",
    "user_id",
}
ALLOWED_DISPATCH_KEYS = {
    "capability",
    "source_type",
    "source_id",
    "idempotency_key",
    "max_attempts",
}


def contract() -> dict:
    return json.loads(CONTRACT_PATH.read_text(encoding="utf-8"))


def _job_dict(row) -> dict:
    item = row_to_dict(row)
    item.pop("lease_owner", None)
    return item


def dispatch(actor: dict, payload: dict) -> tuple[dict, bool]:
    _require_object(payload)
    keys = {str(key) for key in payload}
    sensitive = sorted(keys & SENSITIVE_KEYS)
    if sensitive:
        raise ReliabilityError(
            "sensitive_payload_rejected",
            "计算队列只接受资源引用，不接受原文、身份、凭据或任意正文。",
            details={"forbidden_fields": sensitive},
        )
    unknown = sorted(keys - ALLOWED_DISPATCH_KEYS)
    if unknown:
        raise ReliabilityError(
            "validation_error",
            "计算任务包含未登记字段。",
            details={"unknown_fields": unknown},
        )
    registry = contract()
    capability = str(payload.get("capability") or "")
    capability_item = registry["capabilities"].get(capability)
    if not capability_item:
        raise ReliabilityError("validation_error", "计算能力未登记。")
    max_attempts = _integer_field(payload, "max_attempts", 3)
    if max_attempts < 1 or max_attempts > int(registry["resource_limits"]["max_attempts"]):
        raise ReliabilityError("resource_limit_exceeded", "最大尝试次数超过资源上限。")
    job_payload = {
        "job_type": capability_item["job_type"],
        "source_type": payload.get("source_type"),
        "source_id": payload.get("source_id"),
        "idempotency_key": payload.get("idempotency_key"),
        "max_attempts": max_attempts,
    }
    # Never merge request metadata into this policy. The shared lease
    # endpoint must distinguish these jobs from older generic queue entries.
    limits = registry["resource_limits"]
    return create_job(actor, job_payload, harness_policy={
        "execution_contract": registry["schema"],
        "job_type": capability_item["job_type"],
        "lease_seconds_min": limits["lease_seconds_min"],
        "lease_seconds_max": limits["lease_seconds_max"],
    })


def _transition(actor: dict, job_id: str, action: str, reason: str | None = None) -> dict:
    allowed, target = {
        "cancel": ({"pending", "retrying", "leased", "suspended"}, "canceled"),
        "freeze": ({"pending", "retrying", "leased"}, "suspended"),
        "resume": ({"suspended"}, "pending"),
    }[action]
    with connection_scope() as conn:
        item = _get_job(conn, job_id, lock=True)
        before = item["status"]
        if before not in allowed:
            raise ReliabilityError("job_state_conflict", "当前任务状态不允许此操作。", 409)
        timestamp = now_iso()
        available_at = timestamp if action == "resume" else item["available_at"]
        changed = conn.execute(
            """UPDATE reliable_jobs SET status = ?, available_at = ?, lease_owner = NULL,
               lease_expires_at = NULL, updated_at = ? WHERE id = ? AND status = ?""",
            (target, available_at, timestamp, job_id, before),
        )
        if changed.rowcount != 1:
            raise ReliabilityError("job_state_conflict", "任务状态已变化，请重新读取。", 409)
        _record_job_action(
            conn, job_id, actor["id"], action, before, target,
            metadata={"reason_code": reason} if reason else None,
        )
        return _job_dict(_get_job(conn, job_id))


def cancel(actor: dict, job_id: str) -> dict:
    return _transition(actor, job_id, "cancel")


def freeze(actor: dict, job_id: str, payload: dict) -> dict:
    _require_object(payload)
    reason = str(payload.get("reason_code") or "")
    if reason not in ALLOWED_REASON_CODES:
        raise ReliabilityError("validation_error", "需要选择受控冻结原因。")
    return _transition(actor, job_id, "freeze", reason)


def resume(actor: dict, job_id: str, payload: dict) -> dict:
    _require_object(payload)
    reason = str(payload.get("reason_code") or "")
    if reason not in ALLOWED_REASON_CODES:
        raise ReliabilityError("validation_error", "需要选择受控恢复原因。")
    return _transition(actor, job_id, "resume", reason)


def heartbeat(payload: dict) -> dict:
    _require_object(payload)
    unknown = set(payload) - {"worker_id", "capacity", "active_jobs"}
    if unknown:
        raise ReliabilityError(
            "validation_error",
            "worker心跳只接受容量元数据。",
            details={"unknown_fields": sorted(unknown)},
        )
    worker_id = payload.get("worker_id")
    capacity = _integer_field(payload, "capacity", 0)
    active_jobs = _integer_field(payload, "active_jobs", 0)
    limits = contract()["resource_limits"]
    if (
        not isinstance(worker_id, str) or len(worker_id.strip()) < 4
        or capacity < 1
        or capacity > int(limits["heartbeat_capacity_max"])
        or active_jobs < 0
        or active_jobs > min(capacity, int(limits["heartbeat_active_jobs_max"]))
    ):
        raise ReliabilityError("resource_limit_exceeded", "worker容量或活动任务数超出限制。")
    worker_ref = "worker_" + hashlib.sha256(worker_id.encode("utf-8")).hexdigest()[:16]
    timestamp = now_iso()
    with get_connection() as conn:
        conn.execute(
            """INSERT INTO observability_events
               (id, request_id, method, path, actor_scope, module, journey, outcome,
                error_code, status_code, latency_ms, retry_count, recovered, created_at)
               VALUES (?, ?, 'HEARTBEAT', '/internal/computation-worker', 'admin',
                       'computation_worker', 'computation_harness', 'success', ?, 200, 0, ?, 0, ?)""",
            (
                new_id("obs"),
                worker_ref,
                f"capacity_{capacity}",
                active_jobs,
                timestamp,
            ),
        )
        conn.commit()
    return {
        "worker_ref": worker_ref,
        "capacity": capacity,
        "active_jobs": active_jobs,
        "recorded_at": timestamp,
    }


def _duration_ms(start: str | None, end: str | None) -> float:
    if not start or not end:
        return 0.0
    try:
        return max(
            0.0,
            (datetime.fromisoformat(str(end)) - datetime.fromisoformat(str(start))).total_seconds() * 1000,
        )
    except (TypeError, ValueError):
        return 0.0


def metrics(actor: dict) -> dict:
    job_types = tuple(item["job_type"] for item in contract()["capabilities"].values())
    placeholders = ",".join("?" for _ in job_types)
    formal = {"id": actor["id"], "role": actor.get("original_role") or actor["role"]}
    with connection_scope() as conn:
        if getattr(conn, "provider", "sqlite") == "sqlite":
            conn.execute("BEGIN")
        try:
            coverage, abstention = visible_analysis_rates(conn, formal)
        except ResearchAccessError as exc:
            raise ReliabilityError(exc.code, exc.message, exc.status) from exc
        # System health counters remain aggregate. Never project source IDs,
        # raw job payloads or worker references into this dashboard.
        status_rows = conn.execute(
            f"""SELECT status, COUNT(*) AS total FROM reliable_jobs
                WHERE job_type IN ({placeholders}) GROUP BY status""",
            job_types,
        ).fetchall()
        counts = {row["status"]: int(row["total"]) for row in status_rows}
        total = sum(counts.values())
        failures = counts.get("retrying", 0) + counts.get("dead_letter", 0)
        throughput = counts.get("completed", 0)
        actions = conn.execute(
            f"""SELECT j.created_at AS enqueued, a.created_at AS claimed
                FROM reliable_job_actions a JOIN reliable_jobs j ON j.id = a.job_id
                WHERE j.job_type IN ({placeholders}) AND a.action IN ('claim', 'reclaim')""",
            job_types,
        )
        total_ms = 0.0
        count = 0
        for row in actions:
            total_ms += _duration_ms(row["enqueued"], row["claimed"])
            count += 1
        backlog_row = conn.execute(
            """SELECT COUNT(*) AS count FROM research_work_items
               WHERE status IN ('open', 'claimed', 'processing', 'waiting', 'dead_letter')"""
        ).fetchone()
    return {
        "throughput": throughput,
        "queue_duration_ms": round(total_ms / count, 2) if count else 0.0,
        "failure_rate": round(failures / total, 4) if total else 0.0,
        "coverage_rate": coverage,
        "abstention_rate": abstention,
        "cost_microunits": 0,
        "human_backlog": int(backlog_row["count"] if backlog_row else 0),
        "production_observation": False,
        "generated_at": datetime.now(timezone.utc).replace(microsecond=0).isoformat(),
    }


def error_categories() -> dict:
    return {
        "items": list(contract()["error_categories"]),
        "mapping": {
            "validation_error": "user",
            "authorization_or_data_error": "data",
            "model_execution_error": "model",
            "provider_unavailable": "provider",
            "forbidden": "permission",
        },
    }
