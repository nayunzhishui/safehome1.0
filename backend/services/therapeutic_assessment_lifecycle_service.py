"""Read models and quality metrics for the collaborative feedback lifecycle."""

from __future__ import annotations

from flask import current_app

from database import get_connection, json_loads, now_iso, row_to_dict, rows_to_dicts, write_audit_log
from services.therapeutic_assessment_service import (
    FORMAL_ROLES,
    TherapeuticAssessmentError,
    _assert_read,
    _authorization_scope,
    _authorization_scope_matches,
    _case_row,
    _formal_actor,
)


CORE_CONTINUITY = {
    "independent_routes": [
        "/api/goals",
        "/api/diaries",
        "/api/cards/recommend",
        "/api/checkins",
        "/api/weekly-report",
        "/api/messages",
    ],
    "boundary": "关闭协作式反馈生命周期只关闭本模块入口，不改变目标、日记、训练卡、打卡、周报和消息。",
}


def _enabled() -> bool:
    return bool(current_app.config.get("THERAPEUTIC_ASSESSMENT_LIFECYCLE_ENABLED", False))


def _participant_history(conn, case_id: str, participant_id: str):
    """B04 keeps withdrawal receipts, never unpublished drafts or staff notes."""
    feedback = rows_to_dicts(conn.execute(
        """SELECT id, case_id, version_no, status, feedback_layer, letter_title,
                  sent_at, withdrawn_at, supersedes_feedback_id, lifecycle_version, created_at
           FROM therapeutic_assessment_feedback_versions f
           WHERE case_id = ? AND (recipient_user_id IS NULL OR recipient_user_id = ?)
             AND (status = 'sent' OR (status = 'withdrawn' AND
                 (sent_at IS NOT NULL OR EXISTS (
                     SELECT 1 FROM therapeutic_assessment_feedback_deliveries d
                     WHERE d.case_id = f.case_id AND d.feedback_id = f.id AND d.recipient_user_id = ?
                 ))))
           ORDER BY version_no, created_at, id""",
        (case_id, participant_id, participant_id),
    ).fetchall())
    visible_ids = {item["id"] for item in feedback}
    for item in feedback:
        if item["supersedes_feedback_id"] not in visible_ids:
            item["supersedes_feedback_id"] = None
    deliveries = rows_to_dicts(conn.execute(
        """SELECT id, case_id, feedback_id, sequence_no, status, sent_at, withdrawn_at, created_at
           FROM therapeutic_assessment_feedback_deliveries
           WHERE case_id = ? AND recipient_user_id = ? ORDER BY sequence_no, created_at, id""",
        (case_id, participant_id),
    ).fetchall())
    responses = rows_to_dicts(conn.execute(
        """SELECT id, feedback_id, case_id, participant_user_id, recognition,
                  disagreement_note, supersedes_response_id, created_at
           FROM therapeutic_assessment_feedback_responses
           WHERE case_id = ? AND participant_user_id = ? ORDER BY created_at, id""",
        (case_id, participant_id),
    ).fetchall())
    return (
        feedback,
        [item for item in deliveries if item["feedback_id"] in visible_ids],
        [item for item in responses if item["feedback_id"] in visible_ids],
    )


def _staff_history(conn, case_id: str):
    feedback = rows_to_dicts(conn.execute(
        """SELECT id, case_id, version_no, author_id, source, status, feedback_layer,
                  recipient_user_id, letter_title, evidence_json, supersedes_feedback_id,
                  reviewed_by, reviewed_at, sent_at, withdrawn_at, withdrawal_reason,
                  lifecycle_version, created_at
           FROM therapeutic_assessment_feedback_versions
           WHERE case_id = ? ORDER BY version_no, created_at, id""",
        (case_id,),
    ).fetchall())
    for item in feedback:
        item["evidence"] = json_loads(item.pop("evidence_json"), [])
    deliveries = rows_to_dicts(conn.execute(
        "SELECT * FROM therapeutic_assessment_feedback_deliveries WHERE case_id = ? ORDER BY sequence_no, created_at, id",
        (case_id,),
    ).fetchall())
    responses = rows_to_dicts(conn.execute(
        "SELECT * FROM therapeutic_assessment_feedback_responses WHERE case_id = ? ORDER BY created_at, id",
        (case_id,),
    ).fetchall())
    return feedback, deliveries, responses


def _process_metrics(
    feedback: list[dict],
    deliveries: list[dict],
    responses: list[dict],
    actions: list[dict],
    events: list[dict],
) -> dict:
    revised = sum(1 for item in events if item["action"] == "feedback_revised")
    withdrawn = sum(1 for item in feedback if item["status"] == "withdrawn")
    completed_actions = sum(1 for item in actions if item["status"] == "completed")
    return {
        "feedback_version_count": len(feedback),
        "revision_count": revised,
        "withdrawn_feedback_count": withdrawn,
        "delivery_receipt_count": len(deliveries),
        "participant_response_count": len(responses),
        "action_selected_count": len(actions),
        "action_followup_count": completed_actions,
        "latest_event_at": events[-1]["created_at"] if events else None,
    }


def _implementation_metrics(
    deliveries: list[dict],
    feedback: list[dict],
    actions: list[dict],
) -> dict:
    active_sent = [item for item in feedback if item["status"] == "sent" and not item.get("withdrawn_at")]
    statuses = {item["id"]: item["status"] for item in feedback}
    return {
        "active_sent_feedback_count": len(active_sent),
        "delivery_attempt_count": len(deliveries),
        "withdrawal_propagation_ok": all(
            item["status"] == "withdrawn"
            for item in deliveries
            if statuses.get(item["feedback_id"]) == "withdrawn"
        ),
        "orphan_delivery_receipt_count": sum(item["feedback_id"] not in statuses for item in deliveries),
        "versioned_action_count": sum(1 for item in actions if int(item.get("version") or 0) >= 1),
    }


def get_case_lifecycle(actor: dict, case_id: str) -> dict:
    actor = _formal_actor(actor)
    with get_connection() as conn:
        case = _case_row(conn, case_id)
        _assert_read(conn, actor, case)
        participant_id = case["participant_user_id"]
        if not conn.execute("SELECT 1 FROM users WHERE id = ? AND status = 'active'", (participant_id,)).fetchone():
            raise TherapeuticAssessmentError("not_found", "没有找到该协作记录。", 404)
        own = actor["id"] == participant_id
        if not _enabled():
            return {
                "enabled": False,
                "case_id": case_id,
                "workflow_state": case["workflow_state"],
                "core_continuity": CORE_CONTINUITY,
            }

        if own:
            feedback, deliveries, responses = _participant_history(conn, case_id, participant_id)
        else:
            feedback, deliveries, responses = _staff_history(conn, case_id)
        actions = rows_to_dicts(conn.execute(
            """SELECT * FROM therapeutic_assessment_actions
               WHERE case_id = ? AND participant_user_id = ? ORDER BY created_at, id""",
            (case_id, participant_id),
        ).fetchall())
        actor_filter = " AND actor_id = ?" if own else ""
        events = rows_to_dicts(conn.execute(
            f"""SELECT id, action, actor_id, before_version, after_version,
                       metadata_json, idempotency_key, created_at
                FROM therapeutic_assessment_events
                WHERE case_id = ?{actor_filter}
                ORDER BY created_at, id""",
            (case_id, participant_id) if own else (case_id,),
        ).fetchall())
        incidents = rows_to_dicts(
            conn.execute(
                """
                SELECT id, category, status, created_at, updated_at
                FROM therapeutic_assessment_quality_incidents
                WHERE case_id = ?
                ORDER BY created_at, id
                """,
                (case_id,),
            ).fetchall()
        )
        pending_privacy = conn.execute(
            """
            SELECT id, status, created_at
            FROM privacy_requests
            WHERE user_id = ? AND request_type = 'delete_my_data'
              AND status IN ('pending', 'processing')
            ORDER BY created_at DESC LIMIT 1
            """,
            (case["participant_user_id"],),
        ).fetchone()
        write_audit_log(
            conn,
            "therapeutic_assessment_lifecycle_viewed",
            str(actor["id"]),
            "therapeutic_assessment_case",
            case_id,
            {"workflow_state": case["workflow_state"], "event_count": len(events)},
        )
        conn.commit()

    for item in events:
        metadata = json_loads(item.pop("metadata_json", None), {})
        if own:
            # Even a participant-authored intake event contains internal risk labels.
            allowed = {"track", "from", "to", "reason_code", "shared_scope", "workflow_state", "recognition"}
            metadata = {key: value for key, value in metadata.items() if key in allowed}
        item["metadata"] = metadata
    process_quality = _process_metrics(feedback, deliveries, responses, actions, events)
    if own:
        process_quality["revision_count"] = sum(bool(item["supersedes_feedback_id"]) for item in feedback)
    implementation_quality = _implementation_metrics(deliveries, feedback, actions)
    harm_incidents = {
        "total": len(incidents),
        "open": sum(1 for item in incidents if item["status"] not in {"resolved", "closed"}),
        "resolved": sum(1 for item in incidents if item["status"] in {"resolved", "closed"}),
        "items": [] if own else incidents,
        "boundary": "伤害事件单独统计，不与流程完成率或行动次数合并。",
    }
    return {
        "enabled": True,
        "case_id": case_id,
        "case_version": int(case["version"]),
        "workflow_state": case["workflow_state"],
        "hypothesis_state": case["hypothesis_state"],
        "safety_state": case["safety_state"],
        "feedback_versions": feedback,
        "delivery_receipts": deliveries,
        "participant_responses": responses,
        "actions": actions,
        "events": events,
        "recovery": {
            "retryable_feedback_ids": [
                item["id"]
                for item in feedback
                if item["status"] == "sent" and not item.get("withdrawn_at")
                and case["status"] != "withdrawn" and case["consent_status"] == "active"
            ],
            "withdrawal_propagation_ok": implementation_quality["withdrawal_propagation_ok"],
            "privacy_deletion_request": row_to_dict(pending_privacy),
        },
        "metrics": {
            "process_quality": process_quality,
            "implementation_quality": implementation_quality,
            "harm_incidents": harm_incidents,
        },
        "core_continuity": CORE_CONTINUITY,
        "boundary_notice": "流程指标描述服务过程，不代表疗效、诊断、关系质量或个体风险结论。",
    }


def _metric_cases(conn, actor: dict) -> list[dict]:
    """Use the same individual-case scope as the workbench without per-case reads."""
    actor_id = actor["id"]
    role = actor["role"]
    assigned = " AND c.assigned_researcher_id = ?" if role == "researcher" else ""
    cases = rows_to_dicts(conn.execute(
        f"""SELECT c.id, c.workflow_state, c.assigned_researcher_id, c.complexity_scope, c.readiness_level
            FROM therapeutic_assessment_cases c
            JOIN users p ON p.id = c.participant_user_id AND p.status = 'active'
            WHERE 1=1{assigned}""",
        (actor_id,) if assigned else (),
    ).fetchall())
    if role != "supervisor":
        return cases
    claimed = {row["case_id"] for row in conn.execute(
        """SELECT case_id FROM therapeutic_assessment_work_queue
           WHERE assigned_user_id = ? AND status = 'claimed'""", (actor_id,),
    ).fetchall()}
    timestamp = now_iso()
    grants: dict[str, list[dict]] = {}
    for row in conn.execute(
        """SELECT a.user_id, a.scope_json FROM therapeutic_assessment_authorizations a
           JOIN users u ON u.id = a.user_id AND u.status = 'active'
             AND u.role IN ('researcher','supervisor','admin')
           WHERE a.supervisor_user_id = ? AND a.status = 'active' AND a.evidence_ref <> ''
             AND a.starts_at <= ? AND a.expires_at > ?""",
        (actor_id, timestamp, timestamp),
    ).fetchall():
        grants.setdefault(row["user_id"], []).append(_authorization_scope(row["scope_json"]))
    return [
        case for case in cases if case["id"] in claimed or any(
            _authorization_scope_matches(scope, case)
            for scope in grants.get(case["assigned_researcher_id"], ())
        )
    ]


def _quality_totals(conn, case_ids: list[str]) -> dict:
    # Both supported databases have parameter limits. Count in deterministic
    # batches; keep the case id in the join even though feedback ids are unique.
    totals = dict.fromkeys(("feedback", "receipts", "orphaned", "failed", "incidents", "open_count"), 0)
    for start in range(0, len(case_ids), 400):
        batch = tuple(case_ids[start:start + 400])
        slots = ", ".join("?" for _ in batch)
        totals["feedback"] += conn.execute(
            f"SELECT COUNT(*) AS n FROM therapeutic_assessment_feedback_versions WHERE case_id IN ({slots})",
            batch,
        ).fetchone()["n"]
        delivery = conn.execute(
            f"""SELECT COUNT(*) AS receipts,
                       COUNT(CASE WHEN f.id IS NULL THEN 1 END) AS orphaned,
                       COUNT(DISTINCT CASE WHEN f.status = 'withdrawn' AND d.status <> 'withdrawn'
                                           THEN f.id END) AS failed
                FROM therapeutic_assessment_feedback_deliveries d
                LEFT JOIN therapeutic_assessment_feedback_versions f
                     ON d.case_id = f.case_id AND d.feedback_id = f.id
                WHERE d.case_id IN ({slots})""", batch,
        ).fetchone()
        incidents = conn.execute(
            f"""SELECT COUNT(*) AS incidents,
                       COUNT(CASE WHEN status NOT IN ('resolved', 'closed') THEN 1 END) AS open_count
                FROM therapeutic_assessment_quality_incidents WHERE case_id IN ({slots})""", batch,
        ).fetchone()
        for key in ("receipts", "orphaned", "failed"):
            totals[key] += delivery[key]
        for key in ("incidents", "open_count"):
            totals[key] += incidents[key]
    return totals


def get_lifecycle_metrics(actor: dict) -> dict:
    actor = _formal_actor(actor)
    role = str(actor.get("role") or "")
    if role not in FORMAL_ROLES:
        raise TherapeuticAssessmentError("forbidden", "汇总指标仅向正式研究角色开放。", 403)
    with get_connection() as conn:
        case_rows = _metric_cases(conn, actor)
        totals = _quality_totals(conn, [item["id"] for item in case_rows])
        result = {
            "enabled": _enabled(),
            "process_quality": {
                "case_count": len(case_rows),
                "archived_case_count": sum(1 for item in case_rows if item["workflow_state"] == "archived"),
                "withdrawn_case_count": sum(1 for item in case_rows if item["workflow_state"] == "withdrawn"),
                "feedback_version_count": totals["feedback"],
                "delivery_receipt_count": totals["receipts"],
            },
            "implementation_quality": {
                "withdrawal_propagation_failures": totals["failed"],
                "orphan_delivery_receipt_count": totals["orphaned"],
            },
            "harm_incidents": {"total": totals["incidents"], "open": totals["open_count"]},
            "core_continuity": CORE_CONTINUITY,
            "boundary_notice": "汇总只描述流程与实施质量；伤害事件独立呈现。",
        }
        write_audit_log(
            conn,
            "therapeutic_assessment_lifecycle_metrics_viewed",
            str(actor["id"]),
            "therapeutic_assessment_lifecycle",
            "aggregate",
            {"case_count": len(case_rows)},
        )
        conn.commit()
        return result
