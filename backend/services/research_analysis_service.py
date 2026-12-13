"""Authorized snapshots and asynchronous research-analysis jobs (T36-F13)."""

from __future__ import annotations

import hashlib
import json
import re
from datetime import datetime, timedelta, timezone
from itertools import groupby
from operator import itemgetter

from flask import current_app

from database import (
    get_connection,
    json_dumps,
    json_loads,
    new_id,
    now_iso,
    row_to_dict,
    write_audit_log,
)
from services.consent_service import is_verified_participant_event
from services.research_access_service import (
    ASSIGNMENT_ROLES, assert_capability, require_object_scope, sees_all_participants,
)
from services.research_execution_manifest_service import (
    ResearchManifestError,
    consume_completion_manifest,
    validate_completion_manifest,
)


ANALYSIS_TYPES = {"affect_aggregate", "semantic_network", "family_topology"}
JOB_STATUSES = {"queued", "running", "succeeded", "failed", "canceled", "expired", "suspended"}
SOURCE_TYPES = {
    "emotion_diary",
    "assessment_result",
    "relationship_task",
    "checkin",
    "message_feedback",
    "synthetic_fixture",
}
RECOVERY_REASONS = {"dependency_recovered", "resource_reenabled", "authorization_restored", "operator_retry"}
DELETION_REASONS = {"participant_withdrawal", "retention_expired", "correction", "model_retired"}
PARAMETER_KEYS = {
    "window_days",
    "minimum_count",
    "aggregation_level",
    "dimension_ids",
    "include_unknown",
    "synthetic_sample_size",
    "random_seed",
}
METRIC_KEYS = {"coverage_rate", "unknown_rate", "sample_size", "quality_status", "result", "warnings"}
FORBIDDEN_KEYS = {"text", "raw_text", "content", "body", "prompt", "answer", "diagnosis", "label"}
BOUNDARY_NOTICE = "结果仅供授权研究者查看，是聚合研究线索，不构成诊断、人格标签、治疗结论或个体自动决策。"
SYNTHETIC_NOTICE = (
    "项目自有合成数据，仅供算法演示。类别相邻与家庭结构均为模拟，非语义证据、非参与者观测。"
    + BOUNDARY_NOTICE
)


class ResearchAnalysisError(Exception):
    def __init__(self, code: str, message: str, status: int = 400, details: dict | None = None):
        super().__init__(message)
        self.code = code
        self.message = message
        self.status = status
        self.details = details or {}


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _iso(value: datetime) -> str:
    return value.isoformat()


def _integer_option(payload: dict, key: str, default: int) -> int:
    if not isinstance(payload, dict):
        raise ResearchAnalysisError("validation_error", "请求体应为对象。")
    value = payload.get(key, default)
    if isinstance(value, str) and len(value.strip()) <= 10 and value.strip().isdecimal():
        value = int(value)
    if isinstance(value, bool) or not isinstance(value, int):
        raise ResearchAnalysisError("validation_error", f"{key} 必须是整数。")
    return value


def _control_code(payload: dict, key: str, default: str) -> str:
    code = payload.get(key, default)
    if not isinstance(code, str) or not re.fullmatch(r"[A-Za-z][A-Za-z0-9_.:-]{0,63}", code):
        raise ResearchAnalysisError("validation_error", f"{key} 应为简短的状态代码。")
    return code


def _is_sha256(value: str) -> bool:
    return isinstance(value, str) and len(value) == 64 and all(char in "0123456789abcdefABCDEF" for char in value)


def _hash(value: object) -> str:
    raw = json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()


def _expand(item: dict | None) -> dict | None:
    if not item:
        return item
    result = dict(item)
    for key in ("parameters_json", "metrics_json", "metadata_json"):
        if key in result:
            result[key[:-5]] = json_loads(result.pop(key), {})
    if "shadow_mode" in result:
        result["shadow_mode"] = bool(result["shadow_mode"])
    result.pop("lease_owner", None)
    return result


def _utc_timestamp(raw: str) -> datetime | None:
    """Do not infer a timezone for historical records with an unknown clock."""
    if not isinstance(raw, str):
        return None
    try:
        value = datetime.fromisoformat(raw)
        return value.astimezone(timezone.utc) if value.tzinfo is not None else None
    except (ValueError, OverflowError):
        return None


def _confirmed_refusal(current: list[dict]) -> bool:
    """Only a clear refusal can change the persistent lifecycle of a snapshot."""
    refusals = [item for item in current if item["agreed"] == 0 or item["revoked_at"]]
    if not refusals:
        return False
    if len(refusals) == len(current):
        return True
    # Before subject IDs were mandatory a legacy opt-out and a formal event
    # could share a version. A later, dated withdrawal remains effective;
    # any ambiguous tie blocks use without turning it into a recorded withdrawal.
    other_times = [_utc_timestamp(item["created_at"]) for item in current if item["agreed"] != 0 and not item["revoked_at"]]
    if None in other_times:
        return False
    latest_other = max(other_times)
    return any(
        (withdrawn := _utc_timestamp(item["revoked_at"])) is not None and withdrawn > latest_other
        for item in refusals
    )


def _research_grants(conn, enrollment_ids: tuple[str, ...]) -> dict:
    """Current decisions per enrollment and subject. Missing proof is not withdrawal."""
    if not enrollment_ids:
        return {}
    placeholders = ", ".join("?" for _ in enrollment_ids)
    rows = conn.execute(
        f"""SELECT e.id AS enrollment_id, e.user_id, e.status AS pilot_status, u.status AS user_status,
                   c.id, c.subject_id, c.actor_id, c.source, c.event_type, c.consent_type,
                   c.event_version, c.consent_version, c.agreed, c.revoked_at, c.created_at
            FROM relationship_pilot_enrollments e JOIN users u ON u.id = e.user_id
            LEFT JOIN consent_records c ON COALESCE(NULLIF(c.subject_id, ''), c.user_id) = u.id
              AND c.consent_type IN ('research_authorization', 'anonymous_research')
              AND COALESCE(c.source, '') <> 'embedded_parent_assessment'
            WHERE e.id IN ({placeholders})
            ORDER BY e.id, c.event_version DESC, c.created_at DESC, c.id DESC""",
        enrollment_ids,
    )
    grants = {}
    identity = itemgetter("enrollment_id", "user_id", "user_status", "pilot_status")
    for (enrollment_id, user_id, user_status, pilot_status), events in groupby(rows, key=identity):
        key = (enrollment_id, user_id)
        current: dict[str, list[dict]] = {}
        for row in events:
            kind = row["consent_type"]
            if kind:
                batch = current.setdefault(kind, [])
                if not batch or batch[0]["event_version"] == row["event_version"]:
                    batch.append(dict(row))
        if user_status == "deleted" or pilot_status == "withdrawn" or any(
            _confirmed_refusal(batch) for batch in current.values()
        ):
            grants[key] = ("revoked", {})
            continue
        latest = {kind: batch[0] for kind, batch in current.items() if len(batch) == 1}
        if (pilot_status not in ("active", "enrolled", "completed") or not latest or len(latest) != len(current)
                or any(item["agreed"] != 1 or item["event_type"] != "self_agreed"
                       or not is_verified_participant_event(item, user_id) for item in latest.values())):
            grants[key] = ("unverified", {})
        else:
            grants[key] = ("verified", latest)
    return grants


def _latest_research_consent(conn, user_id: str, enrollment_id: str) -> dict | None:
    _, events = _research_grants(conn, (enrollment_id,)).get((enrollment_id, user_id), ("unverified", {}))
    consent = events.get("research_authorization") or events.get("anonymous_research")
    if consent:
        granted_at = _utc_timestamp(consent["created_at"])
        if granted_at is not None and granted_at <= _now():
            return consent
    return None


def _snapshot_digest(user_id: str, purpose: str, consent: dict, refs: list[dict], *, legacy=False) -> str:
    payload = {
        "participant_user_id": user_id,
        "purpose_code": purpose,
        "consent_version": consent["consent_version"],
        "source_refs": sorted(refs, key=lambda item: (item["source_type"], item["source_id"])),
    }
    if not legacy:
        payload.update(consent_type=consent["consent_type"], consent_event_id=consent["id"])
    return _hash(payload)


def _enrollment(conn, enrollment_id: str, participant_user_id: str) -> dict:
    row = conn.execute(
        "SELECT * FROM relationship_pilot_enrollments WHERE id = ? AND user_id = ?",
        (enrollment_id, participant_user_id),
    ).fetchone()
    if not row:
        raise ResearchAnalysisError("not_found", "没有找到该参与者的项目报名记录。", 404)
    return row_to_dict(row)


_MAX_DEPTH = 8
_MAX_STR_LEN = 200
_MAX_COLLECTION = 512


def _assert_safe_shape(value: object, allowed: set[str] | None = None, _depth: int = 0) -> None:
    if _depth > _MAX_DEPTH:
        raise ResearchAnalysisError(
            "sensitive_payload_rejected",
            "聚合结构嵌套过深，疑似夹带非聚合数据。",
            details={"max_depth": _MAX_DEPTH},
        )
    if isinstance(value, dict):
        keys = {str(key) for key in value}
        if allowed is not None and not keys.issubset(allowed):
            raise ResearchAnalysisError(
                "validation_error",
                "只允许提交最小聚合参数。",
                details={"unknown_fields": sorted(keys - allowed)},
            )
        found = {key.lower() for key in keys} & FORBIDDEN_KEYS
        if found:
            raise ResearchAnalysisError(
                "sensitive_payload_rejected",
                "分析任务和结果不得包含参与者原文或诊断标签。",
                details={"forbidden_fields": sorted(found)},
            )
        if len(value) > _MAX_COLLECTION:
            raise ResearchAnalysisError(
                "sensitive_payload_rejected",
                "聚合对象字段过多。",
                details={"max": _MAX_COLLECTION},
            )
        for child in value.values():
            _assert_safe_shape(child, None, _depth + 1)
    elif isinstance(value, list):
        if len(value) > _MAX_COLLECTION:
            raise ResearchAnalysisError(
                "sensitive_payload_rejected",
                "聚合数组元素过多。",
                details={"max": _MAX_COLLECTION},
            )
        for child in value:
            _assert_safe_shape(child, None, _depth + 1)
    elif isinstance(value, str) and len(value) > _MAX_STR_LEN:
        raise ResearchAnalysisError(
            "sensitive_payload_rejected",
            "聚合结果中的文本过长，疑似夹带参与者原文。",
            details={"max_chars": _MAX_STR_LEN},
        )


def _snapshot(conn, snapshot_id: str) -> dict:
    row = conn.execute("SELECT * FROM research_analysis_snapshots WHERE id = ?", (snapshot_id,)).fetchone()
    if not row:
        raise ResearchAnalysisError("not_found", "没有找到分析数据快照。", 404)
    return row_to_dict(row)


def _job(conn, job_id: str) -> dict:
    row = conn.execute("SELECT * FROM research_analysis_jobs WHERE id = ?", (job_id,)).fetchone()
    if not row:
        raise ResearchAnalysisError("not_found", "没有找到在线分析任务。", 404)
    return row_to_dict(row)


def _is_synthetic_snapshot(snapshot: dict) -> bool:
    return (
        snapshot["consent_type"] == "synthetic_fixture"
        and snapshot["enrollment_id"] == "synthetic_benchmark_240"
    )


def _require_snapshot_scope(conn, actor: dict, snapshot: dict, capability_id: str) -> None:
    if _is_synthetic_snapshot(snapshot):
        assert_capability(actor, capability_id)
        return
    enrollment = _enrollment(conn, str(snapshot["enrollment_id"]), str(snapshot["participant_user_id"]))
    require_object_scope(conn, actor, enrollment, capability_id)


def _assert_job_executor(actor: dict, item: dict, snapshot: dict) -> None:
    if _is_synthetic_snapshot(snapshot) and item["created_by"] == actor["id"]:
        assert_capability(actor, "research.analysis.create")
        return
    assert_capability(actor, "research.analysis.operate")


def _check_transition(cursor, *, leased: bool = False) -> None:
    if cursor.rowcount != 1:
        if leased:
            raise ResearchAnalysisError("job_lease_conflict", "执行租约已过期或发生变化。", 409)
        raise ResearchAnalysisError("job_state_conflict", "任务状态已变化，请刷新后重试。", 409)


def _event(
    conn,
    job_id: str,
    actor_id: str,
    action: str,
    before: str,
    after: str,
    *,
    error_code: str | None = None,
    metadata: dict | None = None,
) -> None:
    conn.execute(
        """INSERT INTO research_analysis_events
           (id, job_id, actor_id, action, from_status, to_status, error_code, metadata_json, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)""",
        (
            new_id("analysis_event"),
            job_id,
            actor_id,
            action,
            before,
            after,
            error_code,
            json_dumps(metadata or {}),
            now_iso(),
        ),
    )


def _binding_status(snapshot: dict, grant: tuple, refs: list[dict]) -> str:
    status, events = grant
    if status != "verified":
        return status
    consent = events.get(snapshot["consent_type"])
    if not consent or consent["consent_version"] != snapshot["consent_version"]:
        # A verified replacement type/version invalidates this binding, while
        # missing evidence for the entire enrollment was handled above.
        return "superseded"
    granted = _utc_timestamp(consent["created_at"])
    created = _utc_timestamp(snapshot["created_at"])
    if granted is None or created is None:
        return "unverified_clock"
    if granted > created:
        return "superseded"
    if (not 1 <= len(refs) <= 500 or len(refs) != snapshot["source_count"]
            or not isinstance(snapshot["purpose_code"], str)
            or any(ref["source_type"] not in SOURCE_TYPES or not isinstance(ref["source_id"], str)
                   or not ref["source_id"] or not isinstance(ref["source_version"], str)
                   or not _is_sha256(ref["source_hash"]) for ref in refs)):
        return "unverified_sources"

    args = snapshot["participant_user_id"], snapshot["purpose_code"], consent, refs
    if snapshot["snapshot_hash"] == _snapshot_digest(*args):
        return "current"
    # Pre-event-binding snapshots must match the exact previous payload as well
    # as today's authorization. Never rewrite them or upgrade their evidence.
    if snapshot["snapshot_hash"] == _snapshot_digest(*args, legacy=True):
        return "legacy"
    return "unverified_binding"


def _snapshot_checks(conn, snapshots: list[dict], now: datetime) -> dict[str, str]:
    """Resolve one bounded page without reading participant content or mutating jobs."""
    checks = {}
    pending = {}
    for snapshot in snapshots:
        sid = snapshot["id"]
        expires = _utc_timestamp(snapshot["expires_at"])
        if snapshot["authorization_status"] != "active" or snapshot.get("suspended_at") or snapshot.get("deleted_at"):
            checks[sid] = "inactive"
        elif expires is None:
            checks[sid] = "invalid_expiry"
        elif expires <= now:
            checks[sid] = "expired"
        elif _is_synthetic_snapshot(snapshot):
            checks[sid] = "synthetic"
        else:
            pending[sid] = snapshot
    if not pending:
        return checks

    grants = _research_grants(conn, tuple(dict.fromkeys(s["enrollment_id"] for s in pending.values())))
    links = {sid: [] for sid in pending}
    placeholders = ", ".join("?" for _ in pending)
    for row in conn.execute(
        f"""SELECT snapshot_id, source_type, source_id, source_version, source_hash
            FROM research_analysis_snapshot_links WHERE snapshot_id IN ({placeholders})""",
        tuple(pending),
    ):
        refs = links[row["snapshot_id"]]
        if len(refs) <= 500:  # Keep the first excess row to reject invalid oversized sets.
            refs.append({
                "source_type": row["source_type"], "source_id": row["source_id"],
                "source_version": row["source_version"] or "", "source_hash": row["source_hash"],
            })
    for sid, snapshot in pending.items():
        key = (snapshot["enrollment_id"], snapshot["participant_user_id"])
        checks[sid] = _binding_status(snapshot, grants.get(key, ("unverified", {})), links[sid])
    return checks


_VALID_SNAPSHOT_CHECKS = {"current", "legacy", "synthetic"}
_TRANSITIONS = {"expired", "revoked", "superseded"}


def _apply_snapshot_transition(conn, snapshot_id: str, now: datetime, check: str) -> None:
    """Keep confirmed lifecycle changes distinct from unavailable or damaged proof."""
    if check not in _TRANSITIONS:
        return
    timestamp = _iso(now)
    status = "expired" if check == "expired" else "suspended"
    transition = conn.execute(
        """UPDATE research_analysis_snapshots SET authorization_status = ?, suspended_at = ?
           WHERE id = ? AND authorization_status = 'active' AND suspended_at IS NULL AND deleted_at IS NULL""",
        (status, timestamp, snapshot_id),
    )
    if transition.rowcount != 1:
        # Another transaction already ended this snapshot's active lifetime.
        return
    if check == "expired":
        conn.execute(
            """UPDATE research_analysis_jobs SET status = 'expired', expired_at = ?, updated_at = ?,
                   lease_owner = NULL, lease_expires_at = NULL
               WHERE snapshot_id = ? AND status IN ('queued', 'running', 'failed', 'suspended')""",
            (timestamp, timestamp, snapshot_id),
        )
    else:
        conn.execute(
            """UPDATE research_analysis_jobs SET status = 'suspended', suspended_at = ?, updated_at = ?,
                   lease_owner = NULL, lease_expires_at = NULL
               WHERE snapshot_id = ? AND status NOT IN ('canceled', 'expired')""",
            (timestamp, timestamp, snapshot_id),
        )
    conn.execute(
        """UPDATE research_analysis_artifacts SET status = 'suspended', suspended_at = ?
           WHERE snapshot_id = ? AND status = 'active'""",
        (timestamp, snapshot_id),
    )
    conn.commit()


def _freeze_invalid_snapshot(conn, snapshot: dict) -> str:
    now = _now()
    check = _snapshot_checks(conn, [snapshot], now)[snapshot["id"]]
    if check in _VALID_SNAPSHOT_CHECKS:
        return check
    _apply_snapshot_transition(conn, snapshot["id"], now, check)
    if check == "inactive":
        raise ResearchAnalysisError("analysis_suspended", "数据授权已失效，分析任务已冻结。", 409)
    if check == "invalid_expiry":
        raise ResearchAnalysisError("analysis_suspended", "无法核实数据快照有效期。", 409)
    if check == "expired":
        raise ResearchAnalysisError("analysis_expired", "数据快照已过期，任务和派生结果已冻结。", 409)
    if check in {"revoked", "superseded"}:
        raise ResearchAnalysisError(
            "research_authorization_invalid", "研究授权已撤回或发生变化，任务和派生结果已冻结。", 409,
        )
    raise ResearchAnalysisError(
        "research_authorization_invalid", "无法核实当前授权与数据快照的一致性，请重新核对或创建快照。", 409,
    )


def create_snapshot(actor: dict, payload: dict) -> tuple[dict, int]:
    assert_capability(actor, "research.analysis.create")
    expires_in_days = _integer_option(payload, "expires_in_days", 30)
    allowed = {"participant_user_id", "enrollment_id", "purpose_code", "expires_in_days", "source_refs"}
    unknown = set(payload) - allowed
    if unknown:
        raise ResearchAnalysisError("validation_error", "数据快照包含未知字段。", details={"unknown_fields": sorted(unknown)})
    participant_user_id = str(payload.get("participant_user_id") or "").strip()
    enrollment_id = str(payload.get("enrollment_id") or "").strip()
    purpose_code = str(payload.get("purpose_code") or "").strip()
    refs = payload.get("source_refs")
    purposes = {"affect_research", "semantic_network_research", "family_topology_research"}
    if not (1 <= len(participant_user_id) <= 191 and 1 <= len(enrollment_id) <= 191 and purpose_code in purposes):
        raise ResearchAnalysisError("validation_error", "参与者、报名记录或研究用途无效。")
    if not isinstance(refs, list) or not refs or len(refs) > 500 or expires_in_days not in range(1, 91):
        raise ResearchAnalysisError("validation_error", "来源引用或有效期无效。")
    normalized: list[dict] = []
    seen: set[tuple[str, str]] = set()
    for ref in refs:
        if not isinstance(ref, dict) or set(ref) - {"source_type", "source_id", "source_version", "source_hash"}:
            raise ResearchAnalysisError("validation_error", "来源只允许类型、ID、版本和内容指纹。")
        source_type = str(ref.get("source_type") or "")
        source_id = str(ref.get("source_id") or "").strip()
        source_hash = str(ref.get("source_hash") or "")
        source_version = str(ref.get("source_version") or "")
        if (source_type not in SOURCE_TYPES or not 1 <= len(source_id) <= 191
                or len(source_version) > 191 or not _is_sha256(source_hash)):
            raise ResearchAnalysisError("validation_error", "来源引用类型、ID或SHA256无效。")
        key = (source_type, source_id)
        if key in seen:
            raise ResearchAnalysisError("validation_error", "同一快照的来源引用不能重复。")
        seen.add(key)
        normalized.append(
            {
                "source_type": source_type,
                "source_id": source_id,
                "source_version": source_version,
                "source_hash": source_hash.lower(),
            }
        )
    with get_connection() as conn:
        enrollment = _enrollment(conn, enrollment_id, participant_user_id)
        require_object_scope(conn, actor, enrollment, "research.analysis.create")
        consent = _latest_research_consent(conn, participant_user_id, enrollment_id)
        if not consent:
            raise ResearchAnalysisError("research_authorization_required", "参与者尚未授权该研究用途。", 409)
        timestamp = now_iso()
        snapshot_id = new_id("analysis_snapshot")
        snapshot_hash = _snapshot_digest(participant_user_id, purpose_code, consent, normalized)
        expires_at = _iso(_now() + timedelta(days=expires_in_days))
        conn.execute(
            """INSERT INTO research_analysis_snapshots
               (id, participant_user_id, enrollment_id, purpose_code, consent_type, consent_version,
                authorization_status, source_count, snapshot_hash, expires_at, created_by, created_at)
               VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?, ?, ?, ?)""",
            (
                snapshot_id,
                participant_user_id,
                enrollment_id,
                purpose_code,
                consent["consent_type"],
                consent["consent_version"],
                len(normalized),
                snapshot_hash,
                expires_at,
                actor["id"],
                timestamp,
            ),
        )
        for ref in normalized:
            conn.execute(
                """INSERT INTO research_analysis_snapshot_links
                   (id, snapshot_id, source_type, source_id, source_version, source_hash, created_at)
                   VALUES (?, ?, ?, ?, ?, ?, ?)""",
                (
                    new_id("analysis_link"),
                    snapshot_id,
                    ref["source_type"],
                    ref["source_id"],
                    ref["source_version"] or None,
                    ref["source_hash"],
                    timestamp,
                ),
            )
        write_audit_log(
            conn,
            "research_analysis_snapshot_created",
            actor["id"],
            "research_analysis_snapshot",
            snapshot_id,
            {"purpose_code": purpose_code, "source_count": len(normalized), "raw_text_included": False},
        )
        conn.commit()
        result = _snapshot(conn, snapshot_id)
    result.pop("participant_user_id", None)
    return {**result, "raw_text_included": False}, 201


def _validate_retry_key(key: str) -> None:
    if not isinstance(key, str) or len(key.strip()) < 4 or len(key) > 191:
        raise ResearchAnalysisError("validation_error", "幂等键长度应为 4 至 191 个字符。")


def _lock_enqueue(conn, actor: dict) -> None:
    # Same lock order as work-item actions: actor first, audit chain last.
    if getattr(conn, "provider", None) == "mysql":
        conn.execute("SELECT id FROM users WHERE id = ? FOR UPDATE", (actor["id"],)).fetchone()
    elif not conn.in_transaction:
        conn.execute("BEGIN IMMEDIATE")


def enqueue_job(actor: dict, payload: dict, idempotency_key: str) -> tuple[dict, int]:
    assert_capability(actor, "research.analysis.create")
    with get_connection() as conn:
        _lock_enqueue(conn, actor)
        return _enqueue_locked(conn, actor, payload, idempotency_key)


def _enqueue_locked(conn, actor: dict, payload: dict, idempotency_key: str) -> tuple[dict, int]:
    """Persist one job and its event/audit in the caller's transaction."""
    max_attempts = _integer_option(payload, "max_attempts", 3)
    allowed = {"snapshot_id", "analysis_type", "analysis_version", "resource_hash", "parameters", "max_attempts"}
    unknown = set(payload) - allowed
    if unknown:
        raise ResearchAnalysisError(
            "validation_error",
            "分析任务只接受快照和版本化聚合参数。",
            details={"unknown_fields": sorted(unknown)},
        )
    snapshot_id = str(payload.get("snapshot_id") or "")
    analysis_type = str(payload.get("analysis_type") or "")
    analysis_version = payload.get("analysis_version")
    resource_hash = str(payload.get("resource_hash") or "")
    parameters = payload.get("parameters", {})
    if not isinstance(parameters, dict):
        raise ResearchAnalysisError("validation_error", "分析参数必须是对象。")
    _assert_safe_shape(parameters, PARAMETER_KEYS)
    # The generic job framework also supports non-synthetic analysis plans with
    # their own minimum count. Never coerce a synthetic sample size or seed.
    for key, lower, upper in (
        ("synthetic_sample_size", 1, 240),
        ("minimum_count", 5 if "synthetic_sample_size" in parameters else 1, 50),
        ("random_seed", -(2**31), 2**31 - 1),
    ):
        if key in parameters:
            value = parameters[key]
            if type(value) is not int or not lower <= value <= upper:
                raise ResearchAnalysisError("validation_error", f"{key} 超出允许的整数范围。")
    _validate_retry_key(idempotency_key)
    if (
        not 1 <= len(snapshot_id) <= 191
        or analysis_type not in ANALYSIS_TYPES
        or not isinstance(analysis_version, str) or not analysis_version.strip() or len(analysis_version) > 191
        or not _is_sha256(resource_hash)
        or max_attempts not in range(1, 11)
    ):
        raise ResearchAnalysisError("validation_error", "幂等键、分析类型、版本、资源SHA256或重试次数无效。")
    snapshot = _snapshot(conn, snapshot_id)
    _require_snapshot_scope(conn, actor, snapshot, "research.analysis.create")
    _freeze_invalid_snapshot(conn, snapshot)
    existing = conn.execute(
        "SELECT * FROM research_analysis_jobs WHERE created_by = ? AND idempotency_key = ?",
        (actor["id"], idempotency_key),
    ).fetchone()
    if existing:
        # A retry key identifies one immutable request, not every job by the actor.
        if (
            existing["snapshot_id"] != snapshot_id
            or existing["analysis_type"] != analysis_type
            or existing["analysis_version"] != analysis_version
            or existing["resource_hash"] != resource_hash.lower()
            or int(existing["max_attempts"]) != max_attempts
            or _hash(json_loads(existing["parameters_json"], {})) != _hash(parameters)
        ):
            raise ResearchAnalysisError("idempotency_conflict", "该幂等键已用于其他分析任务。", 409)
        return _job_receipt(conn, row_to_dict(existing)), 200
    timestamp = now_iso()
    job_id = new_id("analysis_job")
    conn.execute(
        """INSERT INTO research_analysis_jobs
           (id, snapshot_id, analysis_type, analysis_version, resource_hash, parameters_json,
            idempotency_key, status, attempt_count, max_attempts, available_at, shadow_mode,
            created_by, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, 'queued', 0, ?, ?, 1, ?, ?, ?)""",
        (
            job_id,
            snapshot_id,
            analysis_type,
            analysis_version,
            resource_hash.lower(),
            json_dumps(parameters),
            idempotency_key,
            max_attempts,
            timestamp,
            actor["id"],
            timestamp,
            timestamp,
        ),
    )
    _event(
        conn,
        job_id,
        actor["id"],
        "enqueue",
        "none",
        "queued",
        metadata={"analysis_type": analysis_type, "raw_text_included": False},
    )
    write_audit_log(
        conn,
        "research_analysis_job_enqueued",
        actor["id"],
        "research_analysis_job",
        job_id,
        {"analysis_type": analysis_type, "snapshot_id": snapshot_id, "shadow_mode": True},
    )
    return _expand(_job(conn, job_id)), 201


def _artifact_hash(job_id: str, snapshot_hash: str, version: str, manifest_hash: str, metrics: dict) -> str:
    return _hash(
        {
            "job_id": job_id,
            "snapshot_hash": snapshot_hash,
            "analysis_version": version,
            "execution_manifest_hash": manifest_hash,
            "metrics": metrics,
        }
    )


def _visible_artifacts(conn, job_ids: list[str]) -> dict[str, dict]:
    """Project only results still bound to authorized, successful jobs on this page."""
    if not job_ids:
        return {}
    placeholders = ", ".join("?" for _ in job_ids)
    rows = conn.execute(
        f"""SELECT a.*, s.snapshot_hash, m.manifest_hash
            FROM research_analysis_artifacts a
            JOIN research_analysis_jobs j
              ON j.id = a.job_id AND j.result_artifact_id = a.id AND j.status = 'succeeded'
             AND j.snapshot_id = a.snapshot_id AND j.analysis_version = a.analysis_version
             AND j.analysis_type = a.analysis_type
            JOIN research_analysis_snapshots s
              ON s.id = j.snapshot_id AND s.authorization_status = 'active'
             AND s.deleted_at IS NULL AND s.suspended_at IS NULL
            JOIN research_execution_manifests m
              ON m.id = a.execution_manifest_id AND m.job_id = j.id AND m.status = 'consumed'
             AND m.input_snapshot_hash = s.snapshot_hash AND m.algorithm_version = j.analysis_version
             AND m.source_hash = j.resource_hash
            WHERE a.job_id IN ({placeholders}) AND a.status = 'active'
              AND a.visibility = 'researcher_only' AND a.deleted_at IS NULL AND a.suspended_at IS NULL""",
        tuple(job_ids),
    ).fetchall()
    results = {}
    for row in rows:
        try:
            artifact = _expand(row_to_dict(row))
        except (ValueError, RecursionError):
            # One corrupt retained row must not block other authorized results.
            continue
        metrics = artifact["metrics"]
        if not isinstance(metrics, dict) or metrics.get("quality_status") != artifact["quality_status"]:
            continue
        digest = _artifact_hash(
            artifact["job_id"], artifact.pop("snapshot_hash"), artifact["analysis_version"],
            artifact.pop("manifest_hash"), metrics,
        )
        if digest == artifact["artifact_hash"]:
            results[artifact["job_id"]] = artifact
    return results


def _matches_artifact(item: dict, artifact: dict | None) -> bool:
    return bool(
        artifact and item["status"] == "succeeded"
        and item["snapshot_id"] == artifact["snapshot_id"]
        and item["result_artifact_id"] == artifact["id"]
    )


def _job_receipt(conn, item: dict) -> dict:
    """Keep the historical artifact reference private unless it is still usable."""
    receipt = _expand(item)
    if receipt["result_artifact_id"]:
        artifact = _visible_artifacts(conn, [receipt["id"]]).get(receipt["id"])
        if not _matches_artifact(receipt, artifact):
            receipt["result_artifact_id"] = None
    return receipt


def _attach_artifact(item: dict, artifact: dict | None) -> None:
    # The web workbench uses the ID (not the metrics) to enable its export button.
    if not _matches_artifact(item, artifact):
        artifact = None
        item["result_artifact_id"] = None
    item["artifact"] = artifact


def _snapshot_scope(actor: dict) -> tuple[str, tuple]:
    """Batch equivalent of _require_snapshot_scope, keyed by enrollment (not just user)."""
    role = actor.get("role")
    if sees_all_participants(actor):
        allowed, params = "1 = 1", ()
    elif role in ASSIGNMENT_ROLES:
        allowed = """EXISTS (
            SELECT 1 FROM research_scope_assignments a
             WHERE a.enrollment_id = e.id AND a.actor_id = ? AND a.assignment_role = ?
               AND a.status = 'active' AND (a.expires_at IS NULL OR a.expires_at > ?)
        )"""
        params = (actor["id"], role, now_iso())
    else:
        allowed, params = "e.user_id = ?", (actor["id"],)
    return f"""((s.consent_type = 'synthetic_fixture' AND s.enrollment_id = 'synthetic_benchmark_240')
        OR EXISTS (SELECT 1 FROM relationship_pilot_enrollments e
                    WHERE e.id = s.enrollment_id AND e.user_id = s.participant_user_id AND {allowed}))""", params


def _snapshot_visibility(
    conn, actor: dict, *, read_only: bool = False, snapshot_ids: tuple[str, ...] | None = None,
    job_filter: str = "1 = 1", filter_params: tuple = (),
) -> dict[str, bool]:
    """Check only matching snapshots, before computing counts affected by revocations."""
    scope, params = _snapshot_scope(actor)
    if snapshot_ids is None:
        # Probe the (snapshot_id, analysis_type, created_at) index per candidate
        # instead of rebuilding a full list of matching jobs for every batch.
        condition = f"""EXISTS (SELECT 1 FROM research_analysis_jobs j
                                WHERE j.snapshot_id = s.id AND {job_filter})"""
        params += filter_params
    elif snapshot_ids:
        condition = f"s.id IN ({', '.join('?' for _ in snapshot_ids)})"
        params += snapshot_ids
    else:
        return {}
    visibility = {}
    cursor = ""
    while True:
        rows = conn.execute(
            f"""SELECT s.id, s.enrollment_id, s.participant_user_id, s.consent_type, s.consent_version,
                       s.authorization_status, s.created_at, s.expires_at, s.suspended_at, s.deleted_at,
                       s.purpose_code, s.source_count, s.snapshot_hash
                FROM research_analysis_snapshots s
                WHERE {scope} AND {condition} AND s.id > ?
                ORDER BY s.id LIMIT 100""",
            (*params, cursor),
        ).fetchall()
        if not rows:
            break
        page = [row_to_dict(row) for row in rows]
        now = _now()
        checks = _snapshot_checks(conn, page, now)
        for snapshot in page:
            sid = snapshot["id"]
            check = checks[sid]
            visibility[sid] = check in _VALID_SNAPSHOT_CHECKS
            if not read_only:
                _apply_snapshot_transition(conn, sid, now, check)
        if len(page) < 100:
            break
        cursor = page[-1]["id"]
    return visibility


def visible_analysis_rates(conn, actor: dict) -> tuple[float, float]:
    """Mean of the same verified artifacts the caller may currently open.

    Only rate pairs leave the analysis service. Keyset pages bound memory even
    when the operating history is long, and telemetry never changes a job.
    """
    assert_capability(actor, "research.analysis.read")
    total_coverage = total_unknown = 0.0
    count = 0
    cursor = ""
    while True:
        page = conn.execute(
            """SELECT id, snapshot_id FROM research_analysis_jobs
               WHERE status = 'succeeded' AND result_artifact_id IS NOT NULL AND id > ?
               ORDER BY id LIMIT 100""",
            (cursor,),
        ).fetchall()
        if not page:
            break
        cursor = page[-1]["id"]
        links = {row["id"]: row["snapshot_id"] for row in page}
        visible = _snapshot_visibility(
            conn, actor, read_only=True, snapshot_ids=tuple(dict.fromkeys(links.values())),
        )
        authorized = [job_id for job_id, sid in links.items() if visible.get(sid)]
        for job_id, artifact in _visible_artifacts(conn, authorized).items():
            if links[job_id] != artifact["snapshot_id"]:
                continue
            values = artifact["metrics"]
            coverage, unknown = values.get("coverage_rate"), values.get("unknown_rate")
            if not all(type(rate) in (int, float) and 0 <= rate <= 1 for rate in (coverage, unknown)):
                continue
            total_coverage += coverage
            total_unknown += unknown
            count += 1
    if not count:
        return 0.0, 0.0
    return round(total_coverage / count, 4), round(total_unknown / count, 4)


def list_jobs(
    actor: dict, status: str = "", limit: int = 50, offset: int = 0, pipeline: str = "", q: str = "",
) -> dict:
    assert_capability(actor, "research.analysis.read")
    if status and status not in JOB_STATUSES:
        raise ResearchAnalysisError("validation_error", "任务状态无效。")
    if pipeline and pipeline not in ANALYSIS_TYPES:
        raise ResearchAnalysisError("validation_error", "分析管线无效。")
    if type(limit) is not int or not 1 <= limit <= 200:
        raise ResearchAnalysisError("validation_error", "limit 必须为 1 至 200 的整数。")
    if type(offset) is not int or not 0 <= offset <= 10_000:
        raise ResearchAnalysisError("validation_error", "offset 必须为 0 至 10000 的整数。")
    if not isinstance(q, str) or len(q) > 100:
        raise ResearchAnalysisError("validation_error", "q 最多为 100 个字符。")
    clauses, params = [], []
    if pipeline:
        clauses.append("j.analysis_type = ?")
        params.append(pipeline)
    q = q.strip().lower()
    if q:
        # INSTR treats '%' and '_' as text. Do not search actor IDs, keys or payloads.
        fields = ("j.id", "j.analysis_type", "j.analysis_version")
        clauses.append("(" + " OR ".join(f"INSTR(LOWER({field}), ?) > 0" for field in fields) + ")")
        params.extend([q] * len(fields))
    filters = " AND ".join(clauses) or "1 = 1"
    counts = {state: 0 for state in JOB_STATUSES}
    items = []
    with get_connection() as conn:
        visibility = _snapshot_visibility(conn, actor, job_filter=filters, filter_params=tuple(params))
        scope, scope_params = _snapshot_scope(actor)
        source = f"""FROM research_analysis_jobs j JOIN research_analysis_snapshots s ON s.id = j.snapshot_id
                     WHERE {filters} AND {scope}"""
        args = (*params, *scope_params)
        # Status tabs share the same search results, including newly frozen jobs.
        for row in conn.execute(f"SELECT j.status, COUNT(*) AS n {source} GROUP BY j.status", args):
            counts[row["status"]] = int(row["n"])
        counts["total"] = sum(counts.values())
        total = counts[status or "total"]
        if offset < total:
            if status:
                source += " AND j.status = ?"
                args += (status,)
            page = conn.execute(
                f"SELECT j.* {source} ORDER BY j.created_at DESC, j.id DESC LIMIT ? OFFSET ?",
                (*args, limit, offset),
            ).fetchall()
            items = [_expand(row_to_dict(row)) for row in page if row["snapshot_id"] in visibility]
            artifacts = _visible_artifacts(conn, [
                item["id"] for item in items if visibility[item["snapshot_id"]] and item["status"] == "succeeded"
            ])
            for item in items:
                _attach_artifact(item, artifacts.get(item["id"]))
    return {
        "items": items, "count": len(items), "total": total, "counts": counts, "offset": offset,
        "raw_text_included": False, "boundary_notice": BOUNDARY_NOTICE,
    }


def get_job(actor: dict, job_id: str) -> dict:
    assert_capability(actor, "research.analysis.read")
    with get_connection() as conn:
        item = _job(conn, job_id)
        snapshot = _snapshot(conn, str(item["snapshot_id"]))
        _require_snapshot_scope(conn, actor, snapshot, "research.analysis.read")
        now = _now()
        check = _snapshot_checks(conn, [snapshot], now)[snapshot["id"]]
        snapshot_valid = check in _VALID_SNAPSHOT_CHECKS
        if check in _TRANSITIONS:
            _apply_snapshot_transition(conn, snapshot["id"], now, check)
            item = _job(conn, job_id)
        events = [
            _expand(row_to_dict(row))
            for row in conn.execute(
                "SELECT * FROM research_analysis_events WHERE job_id = ? ORDER BY created_at",
                (job_id,),
            ).fetchall()
        ]
        artifact = _visible_artifacts(conn, [job_id]).get(job_id) if snapshot_valid else None
        _attach_artifact(item, artifact)
        write_audit_log(
            conn,
            "research_analysis_job_viewed",
            actor["id"],
            "research_analysis_job",
            job_id,
            {"status": item["status"], "snapshot_check": check},
        )
        conn.commit()
    return {
        **_expand(item),
        "events": events,
        "raw_text_included": False,
        "boundary_notice": BOUNDARY_NOTICE,
    }


def claim_job(actor: dict, job_id: str, payload: dict) -> dict:
    assert_capability(actor, "research.analysis.operate")
    return _claim_job(actor, job_id, payload)


def _claim_job(actor: dict, job_id: str, payload: dict) -> dict:
    if not current_app.config.get("RESEARCH_ANALYSIS_JOB_EXECUTION_ENABLED", False):
        raise ResearchAnalysisError("analysis_execution_disabled", "当前环境未开启在线分析执行器。", 503)
    lease_seconds = max(30, min(_integer_option(payload, "lease_seconds", 300), 3600))
    force_due = payload.get("force_due", False)
    if not isinstance(force_due, bool):
        raise ResearchAnalysisError("validation_error", "force_due 必须为布尔值。")
    with get_connection() as conn:
        item = _job(conn, job_id)
        snapshot = _snapshot(conn, str(item["snapshot_id"]))
        _assert_job_executor(actor, item, snapshot)
        _freeze_invalid_snapshot(conn, snapshot)
        now = _now()
        prior_status = str(item["status"])
        prior_lease = item.get("lease_expires_at")
        deadline = _utc_timestamp(prior_lease)
        reclaimed = False
        if item.get("dead_lettered_at"):
            raise ResearchAnalysisError("job_state_conflict", "该任务当前不能领取。", 409)
        if prior_status in {"queued", "failed"}:
            available = _utc_timestamp(item.get("available_at"))
            if available is None or prior_lease is not None:
                raise ResearchAnalysisError("job_state_conflict", "任务调度信息无效，请核对后再领取。", 409)
            if not force_due and available > now:
                raise ResearchAnalysisError("job_not_due", "该任务尚未到重试时间。", 409)
        elif prior_status == "running" and deadline is not None and deadline <= now:
            # 执行器崩溃或超时后租约过期，允许安全重领，避免任务永久卡在 running。
            reclaimed = True
        else:
            raise ResearchAnalysisError("job_state_conflict", "该任务当前不能领取。", 409)
        expires_at = _iso(now + timedelta(seconds=lease_seconds))
        # Bind the exact schedule as well as the state. A concurrent retry
        # can change the backoff while leaving status and lease unchanged.
        updated = conn.execute(
            """UPDATE research_analysis_jobs SET status = 'running', lease_owner = ?, lease_expires_at = ?, updated_at = ?
               WHERE id = ? AND status = ? AND updated_at = ? AND available_at = ? AND dead_lettered_at IS NULL
                 AND (lease_expires_at = ? OR (lease_expires_at IS NULL AND ? IS NULL))""",
            (actor["id"], expires_at, _iso(now), job_id, prior_status, item["updated_at"],
             item["available_at"], prior_lease, prior_lease),
        )
        if updated.rowcount != 1:
            raise ResearchAnalysisError("job_lease_conflict", "任务已被其他执行器领取。", 409)
        _event(
            conn,
            job_id,
            actor["id"],
            "reclaim" if reclaimed else "claim",
            prior_status,
            "running",
            metadata={"lease_seconds": lease_seconds, "reclaimed_expired_lease": reclaimed},
        )
        claimed = _expand(_job(conn, job_id))
        conn.commit()
        return claimed


def complete_job(
    actor: dict,
    job_id: str,
    payload: dict,
    *,
    execution_manifest_id: str | None = None,
) -> dict:
    assert_capability(actor, "research.analysis.operate")
    return _complete_job(actor, job_id, payload, execution_manifest_id=execution_manifest_id)


def _complete_job(
    actor: dict,
    job_id: str,
    payload: dict,
    *,
    execution_manifest_id: str | None = None,
    expected_lease: str | None = None,
) -> dict:
    metrics = payload.get("metrics", {})
    if not isinstance(metrics, dict):
        raise ResearchAnalysisError("validation_error", "结果指标应为对象。")
    _assert_safe_shape(metrics, METRIC_KEYS)
    if not execution_manifest_id:
        raise ResearchAnalysisError(
            "server_execution_proof_required",
            "任务只能由服务端执行器使用一次性 Manifest 完成。",
            409,
        )
    coverage = metrics.get("coverage_rate")
    unknown = metrics.get("unknown_rate")
    sample_size = metrics.get("sample_size")
    quality = str(metrics.get("quality_status") or "")
    if (
        type(coverage) not in (int, float)
        or not 0 <= coverage <= 1
        or type(unknown) not in (int, float)
        or not 0 <= unknown <= 1
        or type(sample_size) is not int
        or sample_size < 0
        or quality not in {"sufficient", "limited", "insufficient"}
    ):
        raise ResearchAnalysisError("validation_error", "结果必须包含合法覆盖率、未知率、样本量和质量状态。")
    with get_connection() as conn:
        item = _job(conn, job_id)
        snapshot = _snapshot(conn, str(item["snapshot_id"]))
        _assert_job_executor(actor, item, snapshot)
        _freeze_invalid_snapshot(conn, snapshot)
        _checked_lease_time(item, actor, expected_lease)
        try:
            execution_manifest = validate_completion_manifest(
                conn,
                job=item,
                manifest_id=execution_manifest_id,
                metrics=metrics,
            )
        except ResearchManifestError as exc:
            raise ResearchAnalysisError(exc.code, exc.message, exc.status, exc.details) from exc
        artifact_id = new_id("analysis_artifact")
        artifact_hash = _artifact_hash(
            job_id, snapshot["snapshot_hash"], item["analysis_version"], execution_manifest["manifest_hash"], metrics,
        )
        # Recheck the absolute deadline after validation. Identity in the
        # conditional UPDATE uses the exact stored spelling of the lease.
        timestamp = _iso(_checked_lease_time(item, actor, expected_lease))
        # Claim the transition before creating the artifact. Both writes and
        # manifest consumption roll back together if any later step fails.
        changed = conn.execute(
            """UPDATE research_analysis_jobs SET status = 'succeeded', result_artifact_id = ?, completed_at = ?,
               lease_owner = NULL, lease_expires_at = NULL, updated_at = ?
               WHERE id = ? AND status = 'running' AND lease_owner = ?
                 AND lease_expires_at = ? AND updated_at = ?""",
            (artifact_id, timestamp, timestamp, job_id, actor["id"], item["lease_expires_at"], item["updated_at"]),
        )
        _check_transition(changed, leased=True)
        conn.execute(
            """INSERT INTO research_analysis_artifacts
               (id, job_id, execution_manifest_id, snapshot_id, analysis_type, analysis_version, metrics_json, artifact_hash,
                quality_status, boundary_notice, visibility, status, created_by, created_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'researcher_only', 'active', ?, ?)""",
            (
                artifact_id,
                job_id,
                execution_manifest_id,
                item["snapshot_id"],
                item["analysis_type"],
                item["analysis_version"],
                json_dumps(metrics),
                artifact_hash,
                quality,
                SYNTHETIC_NOTICE if metrics["result"].get("data_mode") == "project_owned_synthetic_only" else BOUNDARY_NOTICE,
                actor["id"],
                timestamp,
            ),
        )
        try:
            consume_completion_manifest(conn, execution_manifest_id, artifact_id)
        except ResearchManifestError as exc:
            raise ResearchAnalysisError(exc.code, exc.message, exc.status, exc.details) from exc
        _event(
            conn,
            job_id,
            actor["id"],
            "complete",
            "running",
            "succeeded",
            metadata={
                "artifact_hash": artifact_hash,
                "execution_manifest_hash": execution_manifest["manifest_hash"],
                "quality_status": quality,
            },
        )
        write_audit_log(
            conn,
            "research_analysis_job_completed",
            actor["id"],
            "research_analysis_job",
            job_id,
            {
                "artifact_id": artifact_id,
                "execution_manifest_id": execution_manifest_id,
                "quality_status": quality,
                "raw_text_included": False,
            },
        )
        result = metrics["result"]
        if result.get("data_mode") == "project_owned_synthetic_only":
            write_audit_log(
                conn,
                "research_analysis_synthetic_executed",
                actor["id"],
                "research_analysis_job",
                job_id,
                {
                    "analysis_type": item["analysis_type"],
                    "analysis_version": item["analysis_version"],
                    "sample_size": sample_size,
                    "small_sample_suppressed": result["suppressed"],
                    "execution_manifest_id": execution_manifest_id,
                    "manifest_hash": execution_manifest["manifest_hash"],
                    "reproducibility_status": execution_manifest["reproducibility_status"],
                    "real_participant_data_used": False,
                },
            )
        completed = _expand(_job(conn, job_id))
        conn.commit()
        return completed


def fail_job(actor: dict, job_id: str, payload: dict) -> dict:
    assert_capability(actor, "research.analysis.operate")
    return _fail_job(actor, job_id, payload)


def _checked_lease_time(item: dict, actor: dict, expected_lease: str | None) -> datetime:
    # The deadline identifies an attempt, not just an account. Comparing stored
    # ISO strings directly would reverse time order for some timezone offsets.
    now = _now()
    deadline = _utc_timestamp(item.get("lease_expires_at"))
    if (
        item["status"] != "running"
        or item["lease_owner"] != actor["id"]
        or deadline is None or deadline <= now
        or (expected_lease is not None and item["lease_expires_at"] != expected_lease)
    ):
        raise ResearchAnalysisError("job_lease_conflict", "执行租约已过期或发生变化。", 409)
    return now


def _fail_job(actor: dict, job_id: str, payload: dict, *, expected_lease: str | None = None) -> dict:
    error_code = _control_code(payload, "error_code", "analysis_failed")
    with get_connection() as conn:
        item = _job(conn, job_id)
        snapshot = _snapshot(conn, str(item["snapshot_id"]))
        _assert_job_executor(actor, item, snapshot)
        _freeze_invalid_snapshot(conn, snapshot)
        now = _checked_lease_time(item, actor, expected_lease)
        attempts = int(item["attempt_count"] or 0) + 1
        dead = attempts >= int(item["max_attempts"] or 3)
        backoff = min(3600, 60 * (2 ** max(0, attempts - 1)))
        changed = conn.execute(
            """UPDATE research_analysis_jobs SET status = 'failed', attempt_count = ?, available_at = ?,
               lease_owner = NULL, lease_expires_at = NULL, last_error_code = ?, dead_lettered_at = ?,
               updated_at = ? WHERE id = ? AND status = 'running' AND lease_owner = ?
                 AND lease_expires_at = ? AND updated_at = ?""",
            (
                attempts,
                _iso(now + timedelta(seconds=backoff)),
                error_code,
                _iso(now) if dead else None,
                _iso(now),
                job_id,
                actor["id"],
                item["lease_expires_at"],
                item["updated_at"],
            ),
        )
        _check_transition(changed, leased=True)
        _event(
            conn,
            job_id,
            actor["id"],
            "fail",
            "running",
            "failed",
            error_code=error_code,
            metadata={"attempt_count": attempts, "dead_letter": dead, "backoff_seconds": backoff},
        )
        write_audit_log(
            conn,
            "research_analysis_job_failed",
            actor["id"],
            "research_analysis_job",
            job_id,
            {"error_code": error_code, "dead_letter": dead},
        )
        conn.commit()
        return _expand(_job(conn, job_id))


def cancel_job(actor: dict, job_id: str) -> dict:
    assert_capability(actor, "research.analysis.create")
    timestamp = now_iso()
    with get_connection() as conn:
        item = _job(conn, job_id)
        _require_snapshot_scope(conn, actor, _snapshot(conn, item["snapshot_id"]), "research.analysis.create")
        if item["status"] not in {"queued", "failed", "running", "suspended"}:
            raise ResearchAnalysisError("job_state_conflict", "该任务当前不能取消。", 409)
        if actor["role"] != "admin" and str(item["created_by"]) != str(actor["id"]):
            raise ResearchAnalysisError("forbidden", "只能取消本人创建的分析任务。", 403)
        changed = conn.execute(
            """UPDATE research_analysis_jobs SET status = 'canceled', canceled_at = ?,
               lease_owner = NULL, lease_expires_at = NULL, updated_at = ?
               WHERE id = ? AND status = ? AND updated_at = ?""",
            (timestamp, timestamp, job_id, item["status"], item["updated_at"]),
        )
        _check_transition(changed)
        _event(conn, job_id, actor["id"], "cancel", item["status"], "canceled")
        write_audit_log(conn, "research_analysis_job_canceled", actor["id"], "research_analysis_job", job_id, {})
        receipt = _job_receipt(conn, _job(conn, job_id))
        conn.commit()
        return receipt


def recover_job(actor: dict, job_id: str, payload: dict) -> dict:
    assert_capability(actor, "research.analysis.operate")
    reason = str(payload.get("reason_code") or "")
    if reason not in RECOVERY_REASONS:
        raise ResearchAnalysisError("validation_error", "需要选择受控的恢复原因。")
    timestamp = now_iso()
    with get_connection() as conn:
        item = _job(conn, job_id)
        snapshot = _snapshot(conn, str(item["snapshot_id"]))
        _freeze_invalid_snapshot(conn, snapshot)
        if item["status"] not in {"failed", "suspended"}:
            raise ResearchAnalysisError("job_state_conflict", "只有失败或已冻结任务可以人工恢复。", 409)
        # Each job has one immutable artifact slot, even after retention deletion.
        if item["result_artifact_id"] or conn.execute(
            "SELECT 1 FROM research_analysis_artifacts WHERE job_id = ?", (job_id,),
        ).fetchone():
            raise ResearchAnalysisError("job_state_conflict", "已产出结果的任务不能重跑，请新建任务。", 409)
        changed = conn.execute(
            """UPDATE research_analysis_jobs SET status = 'queued', attempt_count = 0, available_at = ?,
               dead_lettered_at = NULL, last_error_code = NULL, suspended_at = NULL, updated_at = ?
               WHERE id = ? AND status = ? AND updated_at = ?""",
            (timestamp, timestamp, job_id, item["status"], item["updated_at"]),
        )
        _check_transition(changed)
        _event(conn, job_id, actor["id"], "recover", item["status"], "queued", metadata={"reason_code": reason})
        write_audit_log(
            conn,
            "research_analysis_job_recovered",
            actor["id"],
            "research_analysis_job",
            job_id,
            {"reason_code": reason},
        )
        conn.commit()
        return _expand(_job(conn, job_id))


def suspend_job(actor: dict, job_id: str, payload: dict) -> dict:
    assert_capability(actor, "research.analysis.operate")
    reason = _control_code(payload, "reason_code", "resource_disabled")
    timestamp = now_iso()
    with get_connection() as conn:
        item = _job(conn, job_id)
        if item["status"] in {"canceled", "expired"}:
            raise ResearchAnalysisError("job_state_conflict", "终止任务不能再冻结。", 409)
        changed = conn.execute(
            """UPDATE research_analysis_jobs SET status = 'suspended', suspended_at = ?,
               lease_owner = NULL, lease_expires_at = NULL, updated_at = ?
               WHERE id = ? AND status = ? AND updated_at = ?""",
            (timestamp, timestamp, job_id, item["status"], item["updated_at"]),
        )
        _check_transition(changed)
        conn.execute(
            "UPDATE research_analysis_artifacts SET status = 'suspended', suspended_at = ? WHERE job_id = ? AND status = 'active'",
            (timestamp, job_id),
        )
        _event(
            conn,
            job_id,
            actor["id"],
            "suspend",
            item["status"],
            "suspended",
            metadata={"reason_code": reason},
        )
        write_audit_log(
            conn,
            "research_analysis_job_suspended",
            actor["id"],
            "research_analysis_job",
            job_id,
            {"reason_code": reason},
        )
        receipt = _job_receipt(conn, _job(conn, job_id))
        conn.commit()
        return receipt


def get_artifact(actor: dict, artifact_id: str) -> dict:
    assert_capability(actor, "research.analysis.read")
    with get_connection() as conn:
        row = conn.execute(
            "SELECT job_id, snapshot_id FROM research_analysis_artifacts WHERE id = ?",
            (artifact_id,),
        ).fetchone()
        if not row:
            raise ResearchAnalysisError("not_found", "没有找到分析结果。", 404)
        snapshot = _snapshot(conn, str(row["snapshot_id"]))
        _require_snapshot_scope(conn, actor, snapshot, "research.analysis.read")
        check = _freeze_invalid_snapshot(conn, snapshot)
        item = _visible_artifacts(conn, [row["job_id"]]).get(row["job_id"])
        if not item or item["id"] != artifact_id or item["snapshot_id"] != snapshot["id"]:
            raise ResearchAnalysisError("artifact_unavailable", "该派生结果已冻结、删除或验证失败。", 410)
        write_audit_log(
            conn,
            "research_analysis_artifact_viewed",
            actor["id"],
            "research_analysis_artifact",
            artifact_id,
            {"quality_status": item["quality_status"], "snapshot_check": check},
        )
        conn.commit()
    return {**item, "raw_text_included": False}


def delete_artifact(actor: dict, artifact_id: str, payload: dict) -> dict:
    assert_capability(actor, "research.analysis.operate")
    reason = str(payload.get("reason_code") or "")
    if reason not in DELETION_REASONS:
        raise ResearchAnalysisError("validation_error", "需要选择受控的派生数据删除原因。")
    timestamp = now_iso()
    with get_connection() as conn:
        # Update first: concurrent deletes serialize on the row. Only the winner
        # writes the audit, and a retry reads the original deletion timestamp.
        changed = conn.execute(
            """UPDATE research_analysis_artifacts SET status = 'deleted', metrics_json = '{}',
               deleted_at = ?, deletion_reason_code = ?
               WHERE id = ? AND status <> 'deleted' AND deleted_at IS NULL""",
            (timestamp, reason, artifact_id),
        )
        if changed.rowcount != 1:
            row = conn.execute(
                "SELECT status, deleted_at FROM research_analysis_artifacts WHERE id = ?", (artifact_id,),
            ).fetchone()
            if not row:
                raise ResearchAnalysisError("not_found", "没有找到分析结果。", 404)
            if row["status"] != "deleted":
                raise ResearchAnalysisError("artifact_state_conflict", "产物状态已变更，请刷新。", 409)
            return {
                "id": artifact_id, "status": "deleted", "deleted_at": row["deleted_at"], "idempotent": True,
            }
        write_audit_log(
            conn,
            "research_analysis_artifact_deleted",
            actor["id"],
            "research_analysis_artifact",
            artifact_id,
            {"reason_code": reason, "derived_data_only": True},
        )
        conn.commit()
    return {
        "id": artifact_id,
        "status": "deleted",
        "deleted_at": timestamp,
        "derived_data_only": True,
    }
