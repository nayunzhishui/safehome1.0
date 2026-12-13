"""Human responsibility chain and safety pause controls for Task38-F07."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone

from database import get_connection, new_id, now_iso, row_to_dict, write_audit_log
from services.therapeutic_assessment_service import (
    FORMAL_ROLES,
    REVIEW_ROLES,
    TherapeuticAssessmentError,
    _assert_participant,
    _assert_researcher,
    _case_row,
    _event,
    _formal_actor,
    _idempotency,
    _lock_actor,
    _operation_receipt,
)


SIGNAL_TYPES = {
    "self_harm",
    "harm_other",
    "violence",
    "abuse",
    "coercive_control",
    "acute_crisis",
    "other",
}
CHAIN_STATUSES = {"active", "inactive"}
PARTICIPANT_ROLES = {"parent", "student"}


def reserve_runtime(conn) -> None:
    """Serialize F07/F24 writers before checking either source of a global pause."""
    mysql = getattr(conn, "provider", None) == "mysql"
    reserve = " ON DUPLICATE KEY UPDATE id = id" if mysql else " ON CONFLICT(id) DO NOTHING"
    conn.execute(
        """INSERT INTO therapeutic_assessment_runtime_control
           (id, killed, reason, changed_by, changed_at)
           VALUES ('global', 0, NULL, 'system', ?)""" + reserve,
        (now_iso(),),
    )


def _incident_open(conn, except_id: str | None = None) -> bool:
    statement = """SELECT 1 FROM therapeutic_assessment_stop_incidents
                   WHERE status IN ('open', 'recovery_pending')"""
    if except_id is not None:
        statement += " AND id != ?"
    return conn.execute(statement + " LIMIT 1", (except_id,) if except_id is not None else ()).fetchone() is not None


def assert_recovery_clear(conn, *, restoring_incident: str | None = None) -> None:
    """Neither a case review nor an incident review can stand in for the other."""
    if conn.execute(
        """SELECT 1 FROM therapeutic_assessment_safety_events
           WHERE state IN ('needs_human_understanding', 'safety_paused', 'human_taken_over') LIMIT 1"""
    ).fetchone():
        raise TherapeuticAssessmentError("open_safety_events", "仍有未完成人工处置的安全事件。", 409)
    if _incident_open(conn, restoring_incident):
        raise TherapeuticAssessmentError("other_open_incidents", "仍有未关闭的停止事件，不能恢复全局流程。", 409)


def _runtime_row(conn) -> dict:
    query = "SELECT * FROM therapeutic_assessment_runtime_control WHERE id = 'global'"
    row = conn.execute(query).fetchone()
    if row is None:
        reserve_runtime(conn)
        lock = " FOR UPDATE" if getattr(conn, "provider", None) == "mysql" else ""
        row = conn.execute(query + lock).fetchone()
    result = row_to_dict(row)
    # An older restore could clear the shared flag without settling F24.
    # Project the effective state without mutating the historical receipt.
    if not result["killed"] and _incident_open(conn):
        result["killed"] = 1
    return result


def _kill(conn, reason: str, actor_id: str = "system") -> None:
    timestamp = now_iso()
    conn.execute(
        """UPDATE therapeutic_assessment_runtime_control
        SET killed = 1, reason = ?, changed_by = ?, changed_at = ? WHERE id = 'global'""",
        (reason[:500], actor_id, timestamp),
    )


def _chain(conn, case_id: str) -> dict | None:
    row = conn.execute(
        "SELECT * FROM therapeutic_assessment_responsibility_chains WHERE case_id = ?",
        (case_id,),
    ).fetchone()
    return row_to_dict(row) if row is not None else None


# A historical "active" row by itself is not proof that anyone is still on duty.
# Keep the eligibility predicate identical for signal receipt, resolution and scans.
_CURRENT_CHAIN = """
    c.status = 'active' AND c.queue_timeout_minutes BETWEEN 5 AND 1440
    AND TRIM(c.evidence_ref) <> '' AND TRIM(c.support_channel) <> ''
    AND EXISTS (
        SELECT 1 FROM users u WHERE u.id = c.responsible_user_id
        AND u.status = 'active' AND u.role IN ('researcher','supervisor','admin')
    )
    AND EXISTS (
        SELECT 1 FROM users u WHERE u.id = c.supervisor_user_id
        AND u.status = 'active' AND u.role IN ('supervisor','admin')
    )
"""


def _chain_available(conn, case_id: str) -> bool:
    return conn.execute(
        f"SELECT 1 FROM therapeutic_assessment_responsibility_chains c WHERE c.case_id = ? AND {_CURRENT_CHAIN}",
        (case_id,),
    ).fetchone() is not None


def safety_alerts(conn, now: datetime):
    """Return only the event id and established pause reason; no free text."""
    rows = conn.execute(
        f"""SELECT e.id, e.created_at, c.status AS chain_status, c.queue_timeout_minutes,
                   CASE WHEN {_CURRENT_CHAIN} THEN 1 ELSE 0 END AS covered
            FROM therapeutic_assessment_safety_events e
            LEFT JOIN therapeutic_assessment_responsibility_chains c ON c.case_id = e.case_id
            WHERE e.state IN ('needs_human_understanding', 'safety_paused', 'human_taken_over')
            ORDER BY e.created_at, e.id"""
    ).fetchall()
    for row in rows:
        if row["chain_status"] != "active":
            yield row["id"], "responsibility_chain_unavailable"
            continue
        try:
            start = datetime.fromisoformat(str(row["created_at"]).replace("Z", "+00:00"))
            if start.tzinfo is None:
                start = start.replace(tzinfo=timezone.utc)
            minutes = int(row["queue_timeout_minutes"])
            if not 5 <= minutes <= 1440:
                raise ValueError("invalid responsibility timeout")
            deadline = start.astimezone(timezone.utc) + timedelta(minutes=minutes)
        except (TypeError, ValueError, OverflowError):
            yield row["id"], "responsibility_chain_unavailable"
            continue
        # F15 preserves the original timeout reason once an active rota's
        # recorded deadline is reached, even if the staffing record lapsed too.
        if now >= deadline:
            yield row["id"], "human_queue_timeout"
        elif not row["covered"]:
            yield row["id"], "responsibility_chain_unavailable"


def _visible_open_count(conn, actor: dict) -> int:
    role = str(actor.get("role") or "")
    actor_id = str(actor["id"])
    where = ""
    params: tuple[str, ...] = ()
    if role in PARTICIPANT_ROLES:
        where = " AND c.participant_user_id = ?"
        params = (actor_id,)
    elif role == "researcher":
        where = " AND c.assigned_researcher_id = ?"
        params = (actor_id,)
    elif role not in REVIEW_ROLES:
        return 0
    row = conn.execute(
        f"""SELECT COUNT(*) AS c
        FROM therapeutic_assessment_safety_events e
        JOIN therapeutic_assessment_cases c ON c.id = e.case_id
        WHERE e.state IN ('needs_human_understanding', 'safety_paused', 'human_taken_over')
        {where}""",
        params,
    ).fetchone()
    return int(row["c"])


def evaluate_runtime(conn) -> dict:
    runtime = _runtime_row(conn)
    for _, reason in safety_alerts(conn, datetime.now(timezone.utc)):
        _kill(conn, reason)
        return _runtime_row(conn)
    return runtime


def public_safety_status(actor: dict) -> dict:
    actor = _formal_actor(actor)
    with get_connection() as conn:
        runtime = evaluate_runtime(conn)
        open_count = _visible_open_count(conn, actor)
        write_audit_log(
            conn,
            "therapeutic_assessment_safety_status_viewed",
            str(actor["id"]),
            "therapeutic_assessment_runtime",
            "global",
            {"killed": bool(runtime["killed"]), "open_count": open_count},
        )
        conn.commit()
        result = {
            "ordinary_flow_enabled": not bool(runtime["killed"]),
            "needs_human_understanding_count": open_count,
            "participant_message": (
                "普通反馈和训练暂时暂停，请等待真人支持。"
                if runtime["killed"]
                else "普通流程当前可用；安全信号仍由真人负责处理。"
            ),
            "reactivation_requires_human_evidence": True,
        }
        if str(actor.get("role") or "") in REVIEW_ROLES:
            result["pause_reason"] = runtime.get("reason")
        return result


def configure_responsibility_chain(
    actor: dict,
    case_id: str,
    payload: dict,
    idempotency_key: str,
) -> dict:
    actor = _formal_actor(actor)
    if str(actor.get("role") or "") not in REVIEW_ROLES:
        raise TherapeuticAssessmentError("forbidden", "责任链只能由督导或管理员配置。", 403)
    key = _idempotency(idempotency_key)
    responsible = str(payload.get("responsible_user_id") or "").strip()
    supervisor = str(payload.get("supervisor_user_id") or "").strip()
    channel = str(payload.get("support_channel") or "").strip()[:500]
    evidence = str(payload.get("evidence_ref") or "").strip()[:500]
    status = str(payload.get("status") or "active")
    timeout = payload.get("queue_timeout_minutes", 30)
    expected = payload.get("expected_version", 0)
    if (
        not responsible
        or not supervisor
        or not channel
        or not evidence
        or status not in CHAIN_STATUSES
        or type(timeout) is not int
        or not 5 <= timeout <= 1440
        or type(expected) is not int or expected < 0
    ):
        raise TherapeuticAssessmentError("validation_error", "责任人、督导、支持通道、证据、状态、超时或版本无效。")
    timestamp = now_iso()
    with get_connection() as conn:
        _lock_actor(conn, actor)
        case = _case_row(conn, case_id, for_update=True)
        _assert_researcher(conn, actor, case)
        for user_id, allowed_roles in ((responsible, FORMAL_ROLES), (supervisor, REVIEW_ROLES)):
            user = conn.execute(
                "SELECT role, status FROM users WHERE id = ?",
                (user_id,),
            ).fetchone()
            if user is None or user["status"] != "active" or user["role"] not in allowed_roles:
                raise TherapeuticAssessmentError("validation_error", "责任链人员必须是有效的专业角色。")
        existing = _chain(conn, case_id)
        if existing and existing["idempotency_key"] == key:
            if (
                existing["version"] != expected + 1 or existing["status"] != status
                or existing["responsible_user_id"] != responsible or existing["supervisor_user_id"] != supervisor
                or existing["support_channel"] != channel or existing["evidence_ref"] != evidence
                or existing["queue_timeout_minutes"] != timeout
            ):
                raise TherapeuticAssessmentError("idempotency_conflict", "该提交标识已用于其他责任链配置。", 409)
            return existing
        current_version = int(existing["version"]) if existing else 0
        if current_version != expected:
            raise TherapeuticAssessmentError("version_conflict", "责任链已更新，请刷新后重试。", 409)
        if existing is None:
            chain_id = new_id("ta_chain")
            conn.execute(
                """INSERT INTO therapeutic_assessment_responsibility_chains
                (id, case_id, responsible_user_id, supervisor_user_id, support_channel,
                 evidence_ref, status, queue_timeout_minutes, version, idempotency_key,
                 created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)""",
                (chain_id, case_id, responsible, supervisor, channel, evidence, status, timeout, key, timestamp, timestamp),
            )
        else:
            chain_id = str(existing["id"])
            updated = conn.execute(
                """UPDATE therapeutic_assessment_responsibility_chains
                SET responsible_user_id = ?, supervisor_user_id = ?, support_channel = ?,
                    evidence_ref = ?, status = ?, queue_timeout_minutes = ?,
                    version = version + 1, idempotency_key = ?, updated_at = ?
                WHERE id = ? AND version = ?""",
                (responsible, supervisor, channel, evidence, status, timeout, key, timestamp, chain_id, expected),
            )
            if updated.rowcount != 1:
                raise TherapeuticAssessmentError("version_conflict", "责任链已更新，请刷新后重试。", 409)
        if status == "inactive":
            _runtime_row(conn)
            _kill(conn, "responsibility_chain_inactive", str(actor["id"]))
        write_audit_log(
            conn,
            "therapeutic_assessment_responsibility_chain_configured",
            str(actor["id"]),
            "therapeutic_assessment_case",
            case_id,
            {"status": status, "queue_timeout_minutes": timeout},
        )
        conn.commit()
        return row_to_dict(conn.execute(
            "SELECT * FROM therapeutic_assessment_responsibility_chains WHERE id = ?",
            (chain_id,),
        ).fetchone())


def _is_withdrawn(case: dict) -> bool:
    return (
        case.get("status") == "withdrawn" or case.get("workflow_state") == "withdrawn"
        or case.get("consent_status") == "withdrawn" or bool(case.get("withdrawn_at"))
    )


def _has_open_signal(conn, case_id: str) -> bool:
    return conn.execute(
        """SELECT 1 FROM therapeutic_assessment_safety_events
           WHERE case_id = ? AND state IN ('needs_human_understanding', 'safety_paused', 'human_taken_over')
           LIMIT 1""", (case_id,),
    ).fetchone() is not None


def _record_safety_state(conn, case: dict, timestamp: str, *, resolved: bool) -> None:
    """Preserve the right to withdraw independently of the human safety response."""
    if _is_withdrawn(case):
        workflow = status = "withdrawn"
    elif resolved:
        workflow, status = "pending_human_review", "open"
    else:
        workflow, status = "safety_path", "support_required"
    safety = "resolved_by_human" if resolved else "safety_path"
    cursor = conn.execute(
        """UPDATE therapeutic_assessment_cases
           SET safety_state = ?, workflow_state = ?, status = ?, version = version + 1, updated_at = ?
           WHERE id = ? AND version = ?""",
        (safety, workflow, status, timestamp, case["id"], case["version"]),
    )
    if cursor.rowcount != 1:
        raise TherapeuticAssessmentError("version_conflict", "记录已变化，请刷新后重试。", 409)


def _signal_response(actor: dict, event: dict) -> dict:
    if actor.get("role") not in PARTICIPANT_ROLES:
        return event
    # A retry after human review is still a participant receipt, not a staff audit.
    return {field: event.get(field) for field in (
        "id", "case_id", "signal_type", "state", "source_ref", "reason_summary", "created_at", "resolved_at",
    )}


def create_safety_signal(actor: dict, case_id: str, payload: dict, idempotency_key: str) -> tuple[dict, int]:
    actor = _formal_actor(actor)
    key = _idempotency(idempotency_key)
    signal_type = str(payload.get("signal_type") or "")
    source_ref = str(payload.get("source_ref") or "").strip()[:500]
    reason = str(payload.get("reason_summary") or "").strip()[:500]
    if signal_type not in SIGNAL_TYPES or not source_ref:
        raise TherapeuticAssessmentError("validation_error", "需要有效的安全信号类型和来源引用。")
    actor_id = str(actor["id"])
    timestamp = now_iso()
    with get_connection() as conn:
        _lock_actor(conn, actor)
        case = _case_row(conn, case_id, for_update=True)
        reserve_runtime(conn)
        if str(actor.get("role") or "") in PARTICIPANT_ROLES:
            _assert_participant(actor, case)
        else:
            _assert_researcher(conn, actor, case)
        replay = conn.execute(
            "SELECT * FROM therapeutic_assessment_safety_events WHERE detected_by = ? AND idempotency_key = ?",
            (actor_id, key),
        ).fetchone()
        if replay is not None:
            if (
                replay["case_id"] != case_id or replay["signal_type"] != signal_type
                or replay["source_ref"] != source_ref or (replay["reason_summary"] or "") != reason
            ):
                raise TherapeuticAssessmentError("idempotency_conflict", "该提交标识已用于其它安全事件。", 409)
            return _signal_response(actor, row_to_dict(replay)), 200
        event_id = new_id("ta_safety")
        conn.execute(
            """INSERT INTO therapeutic_assessment_safety_events
            (id, case_id, signal_type, state, source_ref, reason_summary, detected_by,
             idempotency_key, created_at, updated_at)
            VALUES (?, ?, ?, 'needs_human_understanding', ?, ?, ?, ?, ?, ?)""",
            (event_id, case_id, signal_type, source_ref, reason, actor_id, key, timestamp, timestamp),
        )
        _record_safety_state(conn, case, timestamp, resolved=False)
        if not _chain_available(conn, case_id):
            _kill(conn, "responsibility_chain_unavailable")
        authorization_recheck_count = 0
        if signal_type != "other":
            from services.therapeutic_assessment_competency_service import (
                require_reauthorization_after_major_event,
            )

            authorization_recheck_count = require_reauthorization_after_major_event(
                conn,
                case,
                event_id,
                actor_id,
            )
        write_audit_log(
            conn,
            "therapeutic_assessment_safety_signal_recorded",
            actor_id,
            "therapeutic_assessment_case",
            case_id,
            {
                "signal_type": signal_type,
                "ordinary_flow_paused": True,
                "authorization_recheck_count": authorization_recheck_count,
            },
        )
        event = row_to_dict(conn.execute(
            "SELECT * FROM therapeutic_assessment_safety_events WHERE id = ?",
            (event_id,),
        ).fetchone())
        conn.commit()
        return _signal_response(actor, event), 201


def resolve_safety_event(actor: dict, event_id: str, payload: dict, idempotency_key: str) -> dict:
    actor = _formal_actor(actor)
    if str(actor.get("role") or "") not in REVIEW_ROLES:
        raise TherapeuticAssessmentError("forbidden", "只有督导或管理员可以解除安全暂停。", 403)
    key = _idempotency(idempotency_key)
    evidence = str(payload.get("resolution_evidence_ref") or "").strip()[:500]
    if not evidence:
        raise TherapeuticAssessmentError("evidence_required", "解除安全暂停必须提供真人处置证据。", 422)
    timestamp = now_iso()
    with get_connection() as conn:
        lock = _lock_actor(conn, actor)
        row = conn.execute(
            "SELECT * FROM therapeutic_assessment_safety_events WHERE id = ?" + lock, (event_id,)
        ).fetchone()
        if row is None:
            raise TherapeuticAssessmentError("not_found", "没有找到该安全事件。", 404)
        event = row_to_dict(row)
        case = _case_row(conn, str(event["case_id"]), for_update=True)
        _assert_researcher(conn, actor, case)
        receipt = _operation_receipt(conn, actor, key, case, "safety_resolved", event_id=event_id)
        if not _chain_available(conn, str(event["case_id"])):
            raise TherapeuticAssessmentError("human_chain_required", "责任链未生效，不能解除安全暂停。", 409)
        if event["state"] == "resolved_by_human":
            if event["resolved_by"] != actor["id"] or event["resolution_evidence_ref"] != evidence:
                raise TherapeuticAssessmentError("idempotency_conflict", "该事件已用其他处置证据结案。", 409)
            return event
        if receipt is not None:
            raise TherapeuticAssessmentError("version_conflict", "处置回执与事件不一致，请核对。", 409)
        cursor = conn.execute(
            """UPDATE therapeutic_assessment_safety_events
            SET state = 'resolved_by_human', resolution_evidence_ref = ?, resolved_by = ?,
                resolved_at = ?, updated_at = ? WHERE id = ?
                AND state IN ('needs_human_understanding', 'safety_paused', 'human_taken_over')""",
            (evidence, str(actor["id"]), timestamp, timestamp, event_id),
        )
        if cursor.rowcount != 1:
            raise TherapeuticAssessmentError("version_conflict", "事件已变化，请刷新后重试。", 409)
        remaining = int(conn.execute(
            """SELECT COUNT(*) AS c FROM therapeutic_assessment_safety_events
            WHERE case_id = ? AND state IN ('needs_human_understanding', 'safety_paused', 'human_taken_over')""",
            (event["case_id"],),
        ).fetchone()["c"])
        if remaining == 0:
            _record_safety_state(conn, case, timestamp, resolved=True)
        _event(
            conn, str(event["case_id"]), actor, "safety_resolved", key,
            case["version"], case["version"] + int(remaining == 0), {"event_id": event_id},
        )
        write_audit_log(
            conn,
            "therapeutic_assessment_safety_event_resolved",
            str(actor["id"]),
            "therapeutic_assessment_safety_event",
            event_id,
            {"resolution_evidence_ref_recorded": True, "remaining_open": remaining},
        )
        conn.commit()
        return row_to_dict(conn.execute(
            "SELECT * FROM therapeutic_assessment_safety_events WHERE id = ?",
            (event_id,),
        ).fetchone())


def restore_runtime(actor: dict, payload: dict) -> dict:
    actor = _formal_actor(actor)
    if str(actor.get("role") or "") not in REVIEW_ROLES:
        raise TherapeuticAssessmentError("forbidden", "只有督导或管理员可以提交恢复证据。", 403)
    evidence = str(payload.get("restoration_evidence_ref") or "").strip()[:500]
    if not evidence:
        raise TherapeuticAssessmentError("evidence_required", "恢复普通流程必须提供证据。", 422)
    with get_connection() as conn:
        _lock_actor(conn, actor)
        reserve_runtime(conn)
        assert_recovery_clear(conn)
        timestamp = now_iso()
        conn.execute(
            """UPDATE therapeutic_assessment_runtime_control
            SET killed = 0, reason = NULL, changed_by = ?, changed_at = ?,
                restoration_evidence_ref = ? WHERE id = 'global'""",
            (str(actor["id"]), timestamp, evidence),
        )
        write_audit_log(
            conn,
            "therapeutic_assessment_runtime_restored",
            str(actor["id"]),
            "therapeutic_assessment_runtime",
            "global",
            {"restoration_evidence_ref_recorded": True},
        )
        conn.commit()
        return {
            "ordinary_flow_enabled": True,
            "needs_human_understanding_count": 0,
            "pause_reason": None,
            "participant_message": "普通流程当前可用；安全信号仍由真人负责处理。",
            "reactivation_requires_human_evidence": True,
        }


def assert_normal_flow_allowed(conn, case: dict) -> None:
    runtime = evaluate_runtime(conn)
    if runtime["killed"]:
        raise TherapeuticAssessmentError("safety_kill_switch", "普通反馈和训练暂时暂停，请等待真人支持。", 409)
    if (
        case.get("status") == "support_required" or case.get("safety_state") in {"needs_human_review", "safety_path"}
        or case.get("workflow_state") == "safety_path" or _has_open_signal(conn, case["id"])
    ):
        raise TherapeuticAssessmentError("human_support_required", "当前记录需要真人了解，不能进入普通反馈或训练。", 409)
