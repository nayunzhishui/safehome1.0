# Author: Antigravity | Date: 2026-12-01 | Tool created by Antigravity
"""State transitions and audit history for privacy requests."""

from __future__ import annotations

import hashlib
import hmac
import json
import logging
import sqlite3
from datetime import datetime, timedelta, timezone

from flask import current_app, has_app_context

from config import Config
from database import get_connection, json_dumps, json_loads, list_database_columns, new_id, now_iso, row_to_dict, rows_to_dicts, write_audit_log
from services.consent_service import (
    append_consent_event,
    is_verified_participant_event,
    latest_consent_event,
)
from services.field_crypto_service import anonymized_digest
from services.schema_migration_service import apply_pending_schema_migrations


RETIRED_PRIVACY_TABLES = frozenset({
    "ai_qa_sessions", "ai_qa_messages", "ai_qa_feedback", "ai_qa_safety_events",
    "ai_qa_provider_events", "ai_capability_decisions",
    "relationship_pilot_enrollments", "relationship_screening_reports", "relationship_pilot_tasks",
    "relationship_research_notes", "relationship_narratives", "relationship_longitudinal_entries",
    "relationship_hypothesis_feedback",
})


SELF_DELETE_COOLING_OFF_DAYS = 7
SELF_DELETE_SCHEDULED_STATUS = "scheduled"

logger = logging.getLogger(__name__)


PRIVACY_REQUEST_STATUSES = {"pending", "processing", "completed", "rejected", "cancelled"}
PRIVACY_HANDLING_SCOPES = {
    "account_identity",
    "participant_records",
    "feedback_and_training",
    "messages_and_notifications",
    "relationship_pilot",
    "research_outputs",
    "therapeutic_assessment",
}
REVIEW_ACTIONS = {"start_processing", "reject", "return_to_pending"}
RESEARCH_CONSENT_TYPES = {"anonymous_research", "research_authorization"}
CONSENT_TYPES_FOR_STATUS = ["user_agreement", "privacy_policy", "non_diagnostic_notice", "anonymous_research", "research_authorization"]

SCOPE_TABLES = {
    "account_identity": (
        "user_safety_states",
        "consent_record_annotations",
        "consent_records",
        "family_links",
        "data_claims",
        "ai_capability_decisions",
    ),
    "participant_records": (
        "goals", "emotion_diaries", "emotion_thermometer", "assessment_results",
        "student_profiles", "student_profile_followups", "student_sandplay_entries",
        "parent_assessment_submissions", "parent_report_actions", "risk_review_records",
        "orders", "refunds", "entitlements", "product_events", "records_personal", "research_work_item_notes",
    ),
    "feedback_and_training": (
        "feedback_results", "feedback_ledger", "feedback_ledger_actions", "recommendation_snapshots",
        "checkins", "weekly_reports", "supervision_requests", "perfectionism_states", "research_work_item_notes",
    ),
    "messages_and_notifications": (
        "messages", "notification_preferences", "notification_deliveries",
        "ai_qa_feedback", "ai_qa_messages", "ai_qa_safety_events",
        "ai_qa_provider_events", "ai_qa_sessions",
    ),
    "relationship_pilot": (
        "relationship_pilot_enrollments", "relationship_screening_reports", "relationship_pilot_tasks",
        "relationship_research_notes", "relationship_narratives", "relationship_longitudinal_entries",
        "relationship_hypothesis_feedback",
    ),
    "research_outputs": ("records", "profile_reviews"),
    "therapeutic_assessment": (
        "publication_gate_checks",
        "publication_candidate_events",
        "publication_candidates",
        "therapeutic_assessment_data_consents",
        "therapeutic_assessment_participant_draft_events",
        "therapeutic_assessment_researcher_workbench_draft_events",
        "therapeutic_assessment_quality_events",
        "therapeutic_assessment_queue_events",
        "therapeutic_assessment_feedback_deliveries",
        "therapeutic_assessment_feedback_responses",
        "therapeutic_assessment_evidence_items",
        "therapeutic_assessment_data_items",
        "therapeutic_assessment_participant_drafts",
        "therapeutic_assessment_responsibility_chains",
        "therapeutic_assessment_safety_events",
        "therapeutic_assessment_researcher_workbench_drafts",
        "therapeutic_assessment_quality_reviews",
        "therapeutic_assessment_quality_incidents",
        "therapeutic_assessment_work_queue",
        "therapeutic_assessment_feedback_versions",
        "therapeutic_assessment_events",
        "therapeutic_assessment_actions",
        "therapeutic_assessment_cases",
    ),
}

DIRECT_USER_TABLES = {
    "user_safety_states",
    "perfectionism_states",
    "consent_records", "goals", "emotion_diaries", "emotion_thermometer", "assessment_results",
    "student_profiles", "student_profile_followups", "student_sandplay_entries",
    "parent_assessment_submissions", "risk_review_records", "feedback_results", "feedback_ledger",
    "feedback_ledger_actions", "recommendation_snapshots",
    "checkins", "weekly_reports", "supervision_requests", "messages", "notification_preferences",
    "notification_deliveries", "relationship_pilot_enrollments", "relationship_screening_reports",
    "relationship_pilot_tasks", "relationship_narratives", "relationship_longitudinal_entries",
    "relationship_hypothesis_feedback", "records", "ai_qa_feedback", "ai_qa_messages",
    "ai_qa_safety_events", "ai_qa_provider_events", "ai_qa_sessions",
    "orders", "refunds", "entitlements", "product_events",
}


class PrivacyRequestError(ValueError):
    def __init__(self, code: str, message: str, status: int) -> None:
        super().__init__(message)
        self.code = code
        self.status = status


def _latest_consent_status(conn, user_id: str, consent_type: str) -> dict:
    latest = latest_consent_event(conn, user_id, consent_type)
    verified = is_verified_participant_event(latest, user_id)
    agreed = bool(latest and latest.get("agreed") and verified)
    return {
        "user_id": user_id,
        "consent_type": consent_type,
        "agreed": agreed,
        "verification_status": "verified_participant" if verified else (
            "provenance_unknown" if latest else "not_recorded"
        ),
        "consent_version": latest.get("consent_version") if latest else None,
        "purpose": latest.get("purpose") if latest else None,
        "processor": latest.get("processor") if latest else None,
        "source": latest.get("source") if latest else None,
        "event_type": latest.get("event_type") if latest else None,
        "current_record_id": latest.get("id") if latest else None,
        "agreed_at": latest.get("agreed_at") if agreed else None,
        "revoked_at": latest.get("revoked_at") if latest else None,
        "created_at": latest.get("created_at") if latest else None,
    }


def get_participant_consent_status(user_id: str) -> dict:
    with get_connection() as conn:
        items = [_latest_consent_status(conn, user_id, consent_type) for consent_type in CONSENT_TYPES_FOR_STATUS]
    return {"user_id": user_id, "items": items}


def revoke_research_consent(user_id: str, actor: dict, payload: dict, *, default_version: str) -> dict:
    consent_type = str(payload.get("consent_type") or "anonymous_research").strip()
    if consent_type not in RESEARCH_CONSENT_TYPES:
        raise PrivacyRequestError("validation_error", "当前仅支持撤回匿名研究授权", 400)
    reason = str(payload.get("reason") or "用户主动撤回").strip()[:300]
    with get_connection() as conn:
        item, _created = append_consent_event(
            conn,
            actor_id=str(actor["id"]),
            subject_id=user_id,
            consent_type=consent_type,
            consent_version=str(payload.get("consent_version") or default_version),
            agreed=False,
            purpose=payload.get("purpose"),
            processor=str(payload.get("processor") or "safehome"),
            text_hash=payload.get("text_hash"),
            source="participant_self",
            reason=reason,
            expected_latest_id=payload.get("expected_latest_id"),
            require_latest_guard=False,
        )
        for table in ["student_profiles", "student_profile_followups", "student_sandplay_entries", "parent_assessment_submissions", "records"]:
            conn.execute(f"UPDATE {table} SET export_allowed = 0 WHERE user_id = ?", (user_id,))
        write_audit_log(conn, "privacy_revoke_consent", actor["id"], "consent", consent_type, {"route": "/api/privacy/revoke-consent", "reason_length": len(reason), "new_research_processing_blocked": True})
        conn.commit()
    return {
        "user_id": user_id,
        "consent_type": consent_type,
        "agreed": False,
        "revoked_at": item.get("revoked_at"),
        "record_id": item.get("id"),
    }


def create_participant_delete_request(user_id: str, actor: dict, reason: str) -> tuple[dict, int]:
    timestamp = now_iso()
    with get_connection() as conn:
        existing = conn.execute("SELECT id, user_id, request_type, status, created_at, updated_at FROM privacy_requests WHERE user_id = ? AND request_type = 'delete_my_data' AND status IN ('pending', 'processing') ORDER BY created_at DESC LIMIT 1", (user_id,)).fetchone()
        if existing is not None:
            item = row_to_dict(existing)
            item["already_active"] = True
            return item, 200
        request_id = new_id("privacy")
        conn.execute(
            """INSERT INTO privacy_requests (
                id, user_id, request_type, reason, status, handled_by, handled_note,
                handling_scope_json, created_at, updated_at
            ) VALUES (?, ?, 'delete_my_data', ?, 'pending', NULL, NULL, '[]', ?, ?)""",
            (request_id, user_id, reason or None, timestamp, timestamp),
        )
        write_audit_log(conn, "privacy_delete_request", actor["id"], "privacy_request", request_id, {"route": "/api/privacy/delete-my-data", "reason_length": len(reason)})
        conn.commit()
        row = conn.execute("SELECT * FROM privacy_requests WHERE id = ?", (request_id,)).fetchone()
    return row_to_dict(row), 201


def list_participant_requests(user_id: str, *, page: int, page_size: int) -> dict:
    offset = (page - 1) * page_size
    with get_connection() as conn:
        total_row = conn.execute("SELECT COUNT(*) AS count FROM privacy_requests WHERE user_id = ?", (user_id,)).fetchone()
        rows = conn.execute("SELECT id, user_id, request_type, status, participant_notice, execution_proof_hash, created_at, updated_at FROM privacy_requests WHERE user_id = ? ORDER BY created_at DESC LIMIT ? OFFSET ?", (user_id, page_size, offset)).fetchall()
    total = int(total_row["count"] if total_row else 0)
    items = rows_to_dicts(rows)
    return {"items": items, "page": page, "page_size": page_size, "total": total, "has_more": offset + len(items) < total}


def _latest_research_permissions(conn, *, strict: bool, subjects=None, lock=False) -> dict[str, bool]:
    """Both research purposes must agree if present. Legacy opt-out keys on user_id."""
    owner = "COALESCE(NULLIF(subject_id, ''), user_id)" if strict else "user_id"
    conditions = ["consent_type IN (?, ?)"]
    params = ["anonymous_research", "research_authorization"]
    if strict:
        conditions.append("COALESCE(source, '') <> 'embedded_parent_assessment'")
    if subjects is not None:
        if not subjects:
            return {}
        placeholders = ", ".join("?" for _ in subjects)
        # Keep the subject index usable for the final (small, locked) batches.
        if strict:
            conditions.append(
                f"(subject_id IN ({placeholders}) OR ((subject_id IS NULL OR subject_id = '') "
                f"AND user_id IN ({placeholders})))"
            )
            params.extend(subjects)
        else:
            conditions.append(f"user_id IN ({placeholders})")
        params.extend(subjects)
    suffix = " FOR UPDATE" if lock and getattr(conn, "provider", "sqlite") == "mysql" else ""
    rows = conn.execute(
        "SELECT user_id, subject_id, actor_id, source, consent_type, agreed, event_type, event_version, revoked_at "
        f"FROM consent_records WHERE {' AND '.join(conditions)} "
        f"ORDER BY {owner}, consent_type, event_version DESC, created_at DESC, id DESC{suffix}",
        params,
    ).fetchall()
    latest = {}
    permissions = {}
    for row in rows:
        item = row_to_dict(row)
        subject = (item.get("subject_id") if strict else None) or item.get("user_id")
        key = (subject, item["consent_type"])
        if not subject:
            continue
        if key in latest:
            # A missing subject on a legacy row bypasses the unique version
            # index. Never break a tie in favour of a strict research export.
            if strict and item["event_version"] == latest[key]:
                permissions[subject] = False
            continue
        latest[key] = item["event_version"]
        granted = (
            item.get("agreed") == 1 and item.get("event_type") == "self_agreed"
            and not item.get("revoked_at") and is_verified_participant_event(item, subject)
        )
        permissions[subject] = permissions.get(subject, True) and granted
    return permissions


def revoked_research_user_ids(conn) -> set[str]:
    return {user for user, granted in _latest_research_permissions(conn, strict=False).items() if not granted}


def research_revoked_filter(conn, column: str = "user_id") -> tuple[str, list[str]]:
    revoked_ids = sorted(revoked_research_user_ids(conn))
    if not revoked_ids:
        return "", []
    placeholders = ",".join("?" for _ in revoked_ids)
    return f"{column} NOT IN ({placeholders})", revoked_ids


def authorized_research_user_ids(conn) -> set[str]:
    return {user for user, granted in _latest_research_permissions(conn, strict=True).items() if granted}


def export_release_allowed(conn, selected_users: set[str], *, actor: dict, strict: bool) -> bool:
    """After rendering, recheck just the selected participants in the audit transaction.

    Caller owns a read-only selection transaction. End its snapshot before the
    check; do not hold writer locks during potentially slow file generation.
    """
    conn.commit()
    mysql = getattr(conn, "provider", "sqlite") == "mysql"
    if not mysql:
        conn.execute("BEGIN IMMEDIATE")
    lock = " FOR UPDATE" if mysql else ""
    # A request-scoped cached actor is not a release-time authorization check.
    # Check the original login, never a transient presentation role.
    operator = conn.execute(
        f"SELECT status, role, auth_epoch, must_change_password FROM users WHERE id = ?{lock}",
        (actor["id"],),
    ).fetchone()
    if (
        operator is None or operator["status"] != "active" or operator["must_change_password"]
        or operator["role"] != (actor.get("original_role") or actor["role"])
        or operator["auth_epoch"] != actor["user"]["auth_epoch"]
    ):
        return False
    users = sorted(selected_users)
    for index in range(0, len(users), 300):
        batch = users[index:index + 300]
        placeholders = ", ".join("?" for _ in batch)
        current = conn.execute(
            f"SELECT id, status FROM users WHERE id IN ({placeholders}) ORDER BY id{lock}", batch
        ).fetchall()
        # Historical opt-out exports may contain guest IDs without accounts.
        # Deleted accounts leave a tombstone, never eligible in either mode.
        if (strict and len(current) != len(batch)) or any(row["status"] == "deleted" for row in current):
            return False
        permissions = _latest_research_permissions(conn, strict=strict, subjects=batch, lock=True)
        if not all(permissions.get(subject, not strict) for subject in batch):
            return False
    return True


def research_authorized_filter(conn=None, column: str = "user_id") -> tuple[str, list[str]]:
    if isinstance(conn, str):
        column = conn
        conn = None
    if conn is None:
        with get_connection() as db_conn:
            authorized_ids = sorted(authorized_research_user_ids(db_conn))
    else:
        authorized_ids = sorted(authorized_research_user_ids(conn))
    if not authorized_ids:
        return "1 = 0", []
    placeholders = ",".join("?" for _ in authorized_ids)
    return f"{column} IN ({placeholders})", authorized_ids


def export_participant_privacy_summary(user_id: str) -> dict:
    def count_for_user(conn, table: str) -> int:
        if table in RETIRED_PRIVACY_TABLES:
            return _table_count(conn, table, user_id)
        row = conn.execute(f"SELECT COUNT(*) AS count FROM {table} WHERE user_id = ?", (user_id,)).fetchone()
        return int(row["count"]) if row else 0

    with get_connection() as conn:
        privacy_rows = conn.execute("SELECT id, request_type, status, created_at, updated_at FROM privacy_requests WHERE user_id = ? ORDER BY created_at DESC", (user_id,)).fetchall()
        consent_rows = rows_to_dicts(
            conn.execute(
                """
                SELECT * FROM consent_records
                WHERE COALESCE(subject_id, user_id) = ?
                ORDER BY created_at DESC, id DESC
                """,
                (user_id,),
            ).fetchall()
        )
        annotations = rows_to_dicts(
            conn.execute(
                "SELECT * FROM consent_record_annotations WHERE subject_id = ? ORDER BY created_at DESC, id DESC",
                (user_id,),
            ).fetchall()
        )
        annotations_by_record: dict[str, list[dict]] = {}
        for annotation in annotations:
            annotations_by_record.setdefault(annotation["consent_record_id"], []).append(annotation)
        for consent in consent_rows:
            consent["annotations"] = annotations_by_record.get(consent["id"], [])
        return {
            "user_id": user_id,
            "counts": {
                "goals": count_for_user(conn, "goals"),
                "diaries": count_for_user(conn, "emotion_diaries"),
                "feedback": count_for_user(conn, "feedback_results"),
                "checkins": count_for_user(conn, "checkins"),
                "profiles": count_for_user(conn, "student_profiles"),
                "parent_assessments": count_for_user(conn, "parent_assessment_submissions"),
                "supervision": count_for_user(conn, "supervision_requests"),
                "ai_qa_sessions": count_for_user(conn, "ai_qa_sessions"),
                "ai_capability_decisions": _table_count(conn, "ai_capability_decisions", user_id),
            },
            "consent_status": [_latest_consent_status(conn, user_id, consent_type) for consent_type in CONSENT_TYPES_FOR_STATUS],
            "consent_history": consent_rows,
            "privacy_requests": rows_to_dicts(privacy_rows),
            "boundary_notice": "该摘要不包含自由文本原文、联系方式、后台审计 metadata 或风险处置私密备注。",
        }


def participant_view(item: dict, *, already_processed: bool = False) -> dict:
    return {
        "id": item["id"],
        "user_id": item["user_id"],
        "request_type": item["request_type"],
        "status": item["status"],
        "created_at": item["created_at"],
        "updated_at": item["updated_at"],
        "participant_notice": item.get("participant_notice"),
        "execution_proof_hash": item.get("execution_proof_hash"),
        "already_processed": already_processed,
    }


def _idempotent_replay(conn, request_id: str, actor_id: str, action: str, idempotency_key: str) -> dict | None:
    row = conn.execute(
        "SELECT * FROM privacy_request_actions WHERE actor_id = ? AND idempotency_key = ?",
        (actor_id, idempotency_key),
    ).fetchone()
    if row is None:
        return None
    existing = row_to_dict(row)
    if existing["request_id"] != request_id or existing["action"] != action:
        raise PrivacyRequestError("idempotency_conflict", "该幂等键已用于其他隐私操作。", 409)
    current = conn.execute("SELECT * FROM privacy_requests WHERE id = ?", (request_id,)).fetchone()
    if current is None:
        raise PrivacyRequestError("not_found", "没有找到该隐私申请。", 404)
    return row_to_dict(current)


def _sync_privacy_work_item(conn, item: dict, timestamp: str, operation: str) -> None:
    # A slim participant deployment may not ship the internal queue module.
    if not list_database_columns(conn, "research_work_items"):
        return
    from services import research_work_item_service as work

    sync = {
        "complete": work.complete_active_work_item_for_source,
        "release": work.release_active_work_item_for_source,
        "reopen": work.reopen_work_item_for_source,
    }[operation]
    try:
        sync(
            conn, queue_type="privacy_request", source_type="privacy_requests",
            source_id=item["id"], user_id=item["user_id"], timestamp=timestamp,
        )
    except work.WorkItemError as exc:
        raise PrivacyRequestError("state_conflict", "关联工单状态同步失败，请刷新后重试。", 409) from exc


def cancel_participant_request(request_id: str, actor: dict, idempotency_key: str, note: str) -> dict:
    if not idempotency_key:
        raise PrivacyRequestError("validation_error", "取消申请需要提供 Idempotency-Key。", 400)
    actor_id = str(actor["id"])
    timestamp = now_iso()
    with get_connection() as conn:
        replay = _idempotent_replay(conn, request_id, actor_id, "participant_cancel", idempotency_key)
        if replay is not None:
            return participant_view(replay, already_processed=True)

        row = conn.execute(
            "SELECT * FROM privacy_requests WHERE id = ? AND user_id = ?",
            (request_id, actor_id),
        ).fetchone()
        if row is None:
            raise PrivacyRequestError("not_found", "没有找到可取消的隐私申请。", 404)
        item = row_to_dict(row)
        if item["status"] != "pending":
            raise PrivacyRequestError("invalid_transition", "只有待处理的申请可以由参与者取消。", 409)

        cursor = conn.execute(
            """
            UPDATE privacy_requests
            SET status = 'cancelled', decision = 'cancelled_by_participant',
                handled_at = ?, updated_at = ?, version = version + 1
            WHERE id = ? AND user_id = ? AND status = 'pending' AND version = ?
            """,
            (timestamp, timestamp, request_id, actor_id, int(item.get("version") or 0)),
        )
        if cursor.rowcount != 1:
            raise PrivacyRequestError("state_conflict", "申请状态刚刚发生变化，请刷新后重试。", 409)
        conn.execute(
            """
            INSERT INTO privacy_request_actions (
                id, request_id, actor_id, actor_role, action, from_status, to_status,
                scope_json, note, idempotency_key, created_at
            ) VALUES (?, ?, ?, ?, 'participant_cancel', 'pending', 'cancelled', '[]', ?, ?, ?)
            """,
            (new_id("privacy_action"), request_id, actor_id, str(actor.get("role") or "participant"), note or None, idempotency_key, timestamp),
        )
        _sync_privacy_work_item(conn, item, timestamp, "complete")
        write_audit_log(
            conn,
            "privacy_request_cancelled",
            actor_id,
            "privacy_request",
            request_id,
            {"from_status": "pending", "to_status": "cancelled", "note_length": len(note)},
        )
        conn.commit()
        updated = conn.execute("SELECT * FROM privacy_requests WHERE id = ?", (request_id,)).fetchone()
    return participant_view(row_to_dict(updated))


def appeal_participant_request(request_id: str, actor: dict, idempotency_key: str, reason: str) -> dict:
    if not idempotency_key:
        raise PrivacyRequestError("validation_error", "重新提交需要提供 Idempotency-Key。", 400)
    if not reason or len(reason) > 500:
        raise PrivacyRequestError("validation_error", "请填写不超过500字的补充说明。", 400)
    actor_id = str(actor["id"])
    timestamp = now_iso()
    with get_connection() as conn:
        replay = _idempotent_replay(conn, request_id, actor_id, "participant_appeal", idempotency_key)
        if replay is not None:
            return participant_view(replay, already_processed=True)
        row = conn.execute(
            "SELECT * FROM privacy_requests WHERE id = ? AND user_id = ?", (request_id, actor_id)
        ).fetchone()
        if row is None:
            raise PrivacyRequestError("not_found", "没有找到可重新提交的隐私申请。", 404)
        item = row_to_dict(row)
        if item["status"] != "rejected":
            raise PrivacyRequestError("invalid_transition", "只有已退回的申请可以补充说明后重新提交。", 409)
        cursor = conn.execute(
            """
            UPDATE privacy_requests
            SET status = 'pending', reason = ?, handled_by = NULL, handled_note = NULL,
                handling_scope_json = '[]', decision = NULL, processing_started_at = NULL,
                handled_at = NULL, participant_notice = NULL, updated_at = ?, version = version + 1
            WHERE id = ? AND user_id = ? AND status = 'rejected' AND version = ?
            """,
            (reason, timestamp, request_id, actor_id, int(item.get("version") or 0)),
        )
        if cursor.rowcount != 1:
            raise PrivacyRequestError("state_conflict", "申请状态刚刚发生变化，请刷新后重试。", 409)
        conn.execute(
            """
            INSERT INTO privacy_request_actions (
                id, request_id, actor_id, actor_role, action, from_status, to_status,
                scope_json, note, idempotency_key, created_at
            ) VALUES (?, ?, ?, ?, 'participant_appeal', 'rejected', 'pending', '[]', ?, ?, ?)
            """,
            (new_id("privacy_action"), request_id, actor_id, str(actor.get("role") or "participant"), reason, idempotency_key, timestamp),
        )
        _sync_privacy_work_item(conn, item, timestamp, "reopen")
        write_audit_log(conn, "privacy_request_appealed", actor_id, "privacy_request", request_id, {"reason_length": len(reason)})
        conn.commit()
        updated = conn.execute("SELECT * FROM privacy_requests WHERE id = ?", (request_id,)).fetchone()
    return participant_view(row_to_dict(updated))


def _require_reviewer(actor: dict) -> None:
    role = actor.get("role")
    if (not actor.get("id") or role not in {"supervisor", "admin"}
            or actor.get("original_role", role) != role or actor.get("legacy_auth")
            or actor.get("showcase_access") or actor.get("showcase_full_access")):
        raise PrivacyRequestError("forbidden", "仅限正式督导或管理员处理隐私申请。", 403)


def _handler_or_admin(item: dict, actor: dict) -> bool:
    return actor["role"] == "admin" or item.get("handled_by") == actor["id"]


def _anonymous_id(user_id: str) -> str:
    return user_id if user_id.startswith("deleted_") else "anon_" + anonymized_digest(user_id)[:10]


def _staff_label(role: str | None) -> str:
    return {"supervisor": "督导", "admin": "管理员"}.get(role, "工作人员")


def _add_display_labels(item: dict) -> None:
    item["anonymous_id"] = _anonymous_id(item["user_id"])
    role = item.pop("handler_role", None)
    item["handled_by_label"] = _staff_label(role) if item.get("handled_by") else None


def _review_preview(conn, item: dict, policy: dict | None) -> dict | None:
    if not policy or item["status"] != "processing":
        return None
    try:
        return _build_privacy_preview(conn, item, policy)
    except PrivacyRequestError as exc:
        if exc.code != "validation_error":
            raise
        # Legacy rows without a usable scope are pending review, never executable.
        return None


def _review_policy() -> dict | None:
    try:
        return _load_policy()
    except PrivacyRequestError as exc:
        if exc.code not in {"policy_unavailable", "policy_invalid"}:
            raise
        # Keep triage available; writes requiring a preview still fail closed.
        return None


def _round_evidence(conn, preview: dict | None, actor: dict) -> dict:
    approved = {}
    has_dry_run = False
    if preview:
        key = preview["request_id"], preview["scope_hash"], preview["policy_version"]
        approved = {
            row["actor_id"]: row["actor_role"] for row in conn.execute(
                """SELECT actor_id, actor_role FROM privacy_request_approvals
                   WHERE request_id = ? AND scope_hash = ? AND policy_version = ?
                     AND decision = 'approved' AND actor_role IN ('admin', 'supervisor')""", key,
            ).fetchall()
        }
        has_dry_run = conn.execute(
            """SELECT 1 FROM privacy_request_executions
               WHERE request_id = ? AND scope_hash = ? AND policy_version = ?
                 AND mode = 'dry_run' AND status = 'completed' LIMIT 1""", key,
        ).fetchone() is not None
    return {
        "approval_count": len(approved),
        "has_admin_approval": "admin" in approved.values(),
        "current_actor_approved": actor["id"] in approved,
        "has_dry_run": has_dry_run,
    }


def _needs_dual_approval(evidence: dict) -> bool:
    return evidence["approval_count"] < 2 or not evidence["has_admin_approval"]


def _processing_evidence(conn, actor: dict) -> dict:
    # Most rows have no signatures: avoid counting every scope table for them.
    candidates = conn.execute(
        """SELECT p.id, p.user_id, p.status, p.handling_scope_json, p.version
           FROM privacy_requests p WHERE p.status = 'processing' AND (
               EXISTS (SELECT 1 FROM privacy_request_approvals a WHERE a.request_id = p.id)
               OR EXISTS (SELECT 1 FROM privacy_request_executions e WHERE e.request_id = p.id)
           )"""
    ).fetchall()
    policy = _review_policy() if candidates else None
    return {
        row["id"]: _round_evidence(conn, _review_preview(conn, row_to_dict(row), policy), actor)
        for row in candidates
    }


def _review_page(conn, status: str, q: str, offset: int, page_size: int, counts: dict):
    where = "WHERE p.status = ?" if status else ""
    params = (status,) if status else ()
    match = ", INSTR(LOWER(p.id), LOWER(?)) AS id_match" if q else ""
    sql = f"""
        SELECT p.id, p.user_id, p.request_type, p.status, p.handled_by, u.role AS handler_role,
               p.processing_started_at, p.handled_at, p.created_at, p.updated_at, p.version{match}
        FROM privacy_requests p LEFT JOIN users u ON u.id = p.handled_by
        {where}
        ORDER BY CASE p.status WHEN 'pending' THEN 0 WHEN 'processing' THEN 1 ELSE 2 END,
                 p.created_at ASC, p.id ASC
    """
    if not q:
        rows = conn.execute(sql + " LIMIT ? OFFSET ?", (*params, page_size, offset)).fetchall()
        return rows_to_dicts(rows), counts[status or "total"]

    # The display ID is a salted HMAC, not users.anonymous_id. Match it before
    # pagination, never filtering on a raw participant ID or free text.
    items = []
    total = 0
    keyword = q.casefold()
    for row in conn.execute(sql, (q, *params)):
        if not row["id_match"] and keyword not in _anonymous_id(row["user_id"]).casefold():
            continue
        if offset <= total < offset + page_size:
            item = row_to_dict(row)
            item.pop("id_match")
            items.append(item)
        total += 1
    return items, total


def list_reviewer_requests(actor: dict, *, status: str, page: int, page_size: int, q: str = "") -> dict:
    _require_reviewer(actor)
    if status and status not in PRIVACY_REQUEST_STATUSES:
        raise PrivacyRequestError("validation_error", "不支持的隐私申请状态。", 400)
    q = str(q or "").strip()
    if len(q) > 60:
        raise PrivacyRequestError("validation_error", "搜索关键词不能超过60字。", 400)
    offset = (page - 1) * page_size
    with get_connection() as conn:
        _begin_review(conn)
        counts = {state: 0 for state in PRIVACY_REQUEST_STATUSES}
        counts.update({row["status"]: row["count"] for row in conn.execute(
            "SELECT status, COUNT(*) AS count FROM privacy_requests GROUP BY status"
        ).fetchall()})
        counts["total"] = sum(counts.values())
        evidence = _processing_evidence(conn, actor)
        awaiting = counts["processing"] - sum(not _needs_dual_approval(e) for e in evidence.values())
        items, total = _review_page(conn, status, q, offset, page_size, counts)
        empty = _round_evidence(conn, None, actor)
        for item in items:
            _add_display_labels(item)
            state = evidence.get(item["id"], empty)
            for key in ("approval_count", "has_admin_approval", "has_dry_run"):
                item[key] = state[key]
        write_audit_log(
            conn, "privacy_request_queue_viewed", str(actor["id"]), "privacy_request_queue",
            status or "all", {"page": page, "page_size": page_size, "result_count": len(items), "has_keyword": bool(q)},
        )
    return {
        "items": items,
        "page": page,
        "page_size": page_size,
        "total": total,
        "has_more": offset + len(items) < total,
        "counts": counts,
        "awaiting_dual_approval_count": awaiting,
        "boundary_notice": "列表只展示申请状态和处理标识；申请原因与内部备注需进入详情并记录审计后查看。",
    }


def get_reviewer_request(request_id: str, actor: dict) -> dict:
    _require_reviewer(actor)
    with get_connection() as conn:
        _begin_review(conn)
        row = conn.execute(
            """SELECT p.*, u.role AS handler_role FROM privacy_requests p
               LEFT JOIN users u ON u.id = p.handled_by WHERE p.id = ?""", (request_id,),
        ).fetchone()
        if row is None:
            raise PrivacyRequestError("not_found", "没有找到该隐私申请。", 404)
        actions = conn.execute(
            """
            SELECT id, actor_id, actor_role, action, from_status, to_status,
                   scope_json, note, created_at
            FROM privacy_request_actions
            WHERE request_id = ?
            ORDER BY created_at ASC, id ASC
            """,
            (request_id,),
        ).fetchall()
        approvals = conn.execute(
            "SELECT actor_id, actor_role, scope_hash, policy_version, decision, created_at FROM privacy_request_approvals WHERE request_id = ? ORDER BY created_at, id",
            (request_id,),
        ).fetchall()
        executions = conn.execute(
            "SELECT id, actor_id, environment, mode, policy_version, scope_hash, status, proof_hash, started_at, completed_at FROM privacy_request_executions WHERE request_id = ? ORDER BY started_at, id",
            (request_id,),
        ).fetchall()
        request_item = row_to_dict(row)
        _add_display_labels(request_item)
        policy = _review_policy()
        preview = _review_preview(conn, request_item, policy)
        gate = _execution_gate(conn, request_item, actor, policy, preview)
        write_audit_log(
            conn,
            "privacy_request_detail_viewed",
            str(actor["id"]),
            "privacy_request",
            request_id,
            {"status": row["status"], "reason_present": bool(row["reason"])},
        )
    request_item["handling_scope"] = json_loads(request_item.pop("handling_scope_json", None), [])
    action_items = rows_to_dicts(actions)
    for action in action_items:
        action["scope"] = json_loads(action.pop("scope_json", None), [])
    return {
        "request": request_item,
        "actions": action_items,
        "approvals": [dict(a, actor_label=_staff_label(a["actor_role"])) for a in approvals],
        "execution_gate": gate,
        "can_view_verification": request_item["status"] == "completed" and gate["is_handler_or_admin"],
        "executions": rows_to_dicts(executions),
        "allowed_scopes": sorted(PRIVACY_HANDLING_SCOPES),
        "boundary_notice": "申请原因和处理备注仅用于受控隐私处理，不得复制到普通研究记录或导出文件。",
    }


def _validate_scope(scope: object, *, required: bool) -> list[str]:
    if not isinstance(scope, list):
        if required:
            raise PrivacyRequestError("validation_error", "处理范围必须是数组。", 400)
        return []
    normalized = list(dict.fromkeys(str(item).strip() for item in scope if str(item).strip()))
    invalid = [item for item in normalized if item not in PRIVACY_HANDLING_SCOPES]
    if invalid:
        raise PrivacyRequestError("validation_error", f"包含不支持的处理范围：{invalid[0]}。", 400)
    if required and not normalized:
        raise PrivacyRequestError("validation_error", "开始处理前必须选择至少一个处理范围。", 400)
    return normalized


def transition_reviewer_request(
    request_id: str,
    actor: dict,
    *,
    action: str,
    scope: object,
    note: str,
    idempotency_key: str,
) -> dict:
    _require_reviewer(actor)
    if action not in REVIEW_ACTIONS:
        if action == "mark_completed":
            raise PrivacyRequestError("execution_required", "删除申请只能由T24-03受控执行器完成。", 409)
        raise PrivacyRequestError("validation_error", "不支持的处理动作。", 400)
    if not idempotency_key:
        raise PrivacyRequestError("validation_error", "处理申请需要提供 Idempotency-Key。", 400)
    if len(note) > 1000:
        raise PrivacyRequestError("validation_error", "处理备注不能超过1000字。", 400)
    if action in {"reject", "return_to_pending"} and not note:
        raise PrivacyRequestError("validation_error", "该处理动作必须填写备注。", 400)
    normalized_scope = _validate_scope(scope, required=action == "start_processing")
    actor_id = str(actor["id"])
    actor_role = str(actor.get("role") or "")
    timestamp = now_iso()

    with get_connection() as conn:
        replay = _idempotent_replay(conn, request_id, actor_id, action, idempotency_key)
        if replay is not None:
            result = get_reviewer_request(request_id, actor)
            result["already_processed"] = True
            return result

        row = conn.execute("SELECT * FROM privacy_requests WHERE id = ?", (request_id,)).fetchone()
        if row is None:
            raise PrivacyRequestError("not_found", "没有找到该隐私申请。", 404)
        item = row_to_dict(row)
        from_status = str(item["status"])
        if from_status == "processing" and not _handler_or_admin(item, actor):
            raise PrivacyRequestError("processing_conflict", "该申请已由其他处理人领取。", 409)

        transition = {
            "start_processing": ({"pending"}, "processing"),
            "reject": ({"pending", "processing"}, "rejected"),
            "return_to_pending": ({"processing"}, "pending"),
        }[action]
        allowed_from, to_status = transition
        if from_status not in allowed_from:
            raise PrivacyRequestError("invalid_transition", f"申请当前为{from_status}，不能执行该操作。", 409)

        stored_scope = normalized_scope or json_loads(item.get("handling_scope_json"), [])
        next_handled_by = actor_id if to_status in {"processing", "rejected"} else None
        next_processing_started = timestamp if action == "start_processing" else item.get("processing_started_at")
        next_handled_at = timestamp if to_status == "rejected" else None
        decision = "rejected" if to_status == "rejected" else None
        participant_notice = "当前申请暂不能继续处理。你可以补充说明后重新提交；如需帮助，可联系项目支持人员。" if to_status == "rejected" else None
        cursor = conn.execute(
            """
            UPDATE privacy_requests
            SET status = ?, handled_by = ?, handled_note = ?, handling_scope_json = ?,
                decision = ?, processing_started_at = ?, handled_at = ?, participant_notice = ?,
                updated_at = ?, version = version + 1
            WHERE id = ? AND status = ? AND version = ?
            """,
            (
                to_status,
                next_handled_by,
                note or None,
                json_dumps(stored_scope),
                decision,
                next_processing_started,
                next_handled_at,
                participant_notice,
                timestamp,
                request_id,
                from_status,
                int(item.get("version") or 0),
            ),
        )
        if cursor.rowcount != 1:
            raise PrivacyRequestError("state_conflict", "申请状态刚刚发生变化，请刷新后重试。", 409)
        conn.execute(
            """
            INSERT INTO privacy_request_actions (
                id, request_id, actor_id, actor_role, action, from_status, to_status,
                scope_json, note, idempotency_key, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                new_id("privacy_action"),
                request_id,
                actor_id,
                actor_role,
                action,
                from_status,
                to_status,
                json_dumps(stored_scope),
                note or None,
                idempotency_key,
                timestamp,
            ),
        )
        if action in {"return_to_pending", "reject"}:
            _sync_privacy_work_item(conn, item, timestamp, "release" if action == "return_to_pending" else "complete")
        write_audit_log(
            conn,
            "privacy_request_transitioned",
            actor_id,
            "privacy_request",
            request_id,
            {
                "action": action,
                "from_status": from_status,
                "to_status": to_status,
                "scope": stored_scope,
                "note_length": len(note),
            },
        )
        conn.commit()
    return get_reviewer_request(request_id, actor)


def _load_policy() -> dict:
    path = current_app.config["CONTENT_DIR"] / "privacy_retention_policy.json"
    try:
        payload = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        raise PrivacyRequestError("policy_unavailable", "隐私保存策略不可用，执行已停止。", 503) from exc
    if not payload.get("policy_version") or not isinstance(payload.get("retained_categories"), list):
        raise PrivacyRequestError("policy_invalid", "隐私保存策略缺少必要字段，执行已停止。", 503)
    return payload


def _stable_hash(payload: object) -> str:
    raw = json.dumps(payload, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()


def _count(conn, sql: str, params: tuple) -> int:
    row = conn.execute(sql, params).fetchone()
    return int(row["count"] if row else 0)


# Scope internal notes to the subject and the exact support/review source.
_FEEDBACK_NOTES_SCOPE = """work_item_id IN (
    SELECT id FROM research_work_items WHERE user_id = ? AND (
        queue_type = 'feedback_review'
        OR (queue_type = 'supervision' AND source_type = 'supervision_requests')
        OR (queue_type = 'risk_review' AND source_type = 'risk_review_records')
    )
)"""


def _table_count(conn, table: str, user_id: str) -> int:
    if table == "research_work_item_notes":
        # A slim 2C schema may omit either side of the notes join.
        if not list_database_columns(conn, table) or not list_database_columns(conn, "research_work_items"):
            return 0
        return _count(conn, f"SELECT COUNT(*) AS count FROM research_work_item_notes WHERE {_FEEDBACK_NOTES_SCOPE}", (user_id,))
    if table in RETIRED_PRIVACY_TABLES and not list_database_columns(conn, table):
        return 0
    if table == "ai_capability_decisions":
        return _count(
            conn,
            "SELECT COUNT(*) AS count FROM ai_capability_decisions WHERE actor_id = ?",
            (user_id,),
        )
    if table == "records_personal":
        return _count(
            conn,
            "SELECT COUNT(*) AS count FROM records WHERE user_id = ? AND module_type IN ('thermometer_anchor', 'deep_report')",
            (user_id,),
        )
    if table == "records":
        return _count(
            conn,
            "SELECT COUNT(*) AS count FROM records WHERE user_id = ? AND (module_type IS NULL OR module_type NOT IN ('thermometer_anchor', 'deep_report'))",
            (user_id,),
        )
    if table in DIRECT_USER_TABLES:
        return _count(conn, f"SELECT COUNT(*) AS count FROM {table} WHERE user_id = ?", (user_id,))
    if table == "family_links":
        return _count(conn, "SELECT COUNT(*) AS count FROM family_links WHERE parent_user_id = ? OR student_user_id = ?", (user_id, user_id))
    if table == "data_claims":
        return _count(conn, "SELECT COUNT(*) AS count FROM data_claims WHERE target_user_id = ?", (user_id,))
    if table == "consent_record_annotations":
        return _count(conn, "SELECT COUNT(*) AS count FROM consent_record_annotations WHERE subject_id = ?", (user_id,))
    if table == "parent_report_actions":
        return _count(conn, "SELECT COUNT(*) AS count FROM parent_report_actions WHERE submission_id IN (SELECT id FROM parent_assessment_submissions WHERE user_id = ?)", (user_id,))
    if table == "profile_reviews":
        return _count(conn, "SELECT COUNT(*) AS count FROM profile_reviews WHERE profile_id IN (SELECT id FROM student_profiles WHERE user_id = ?)", (user_id,))
    if table == "relationship_research_notes":
        if not list_database_columns(conn, "relationship_pilot_enrollments"):
            return 0
        return _count(conn, "SELECT COUNT(*) AS count FROM relationship_research_notes WHERE enrollment_id IN (SELECT id FROM relationship_pilot_enrollments WHERE user_id = ?)", (user_id,))
    case_linked_tables = {
        "therapeutic_assessment_feedback_versions",
        "therapeutic_assessment_feedback_deliveries",
        "therapeutic_assessment_feedback_responses",
        "therapeutic_assessment_evidence_items",
        "therapeutic_assessment_data_items",
        "therapeutic_assessment_participant_drafts",
        "therapeutic_assessment_responsibility_chains",
        "therapeutic_assessment_safety_events",
        "therapeutic_assessment_researcher_workbench_drafts",
        "therapeutic_assessment_quality_reviews",
        "therapeutic_assessment_quality_incidents",
        "therapeutic_assessment_work_queue",
        "therapeutic_assessment_events",
    }
    if table in case_linked_tables:
        return _count(
            conn,
            f"SELECT COUNT(*) AS count FROM {table} WHERE case_id IN (SELECT id FROM therapeutic_assessment_cases WHERE participant_user_id = ?)",
            (user_id,),
        )
    if table == "therapeutic_assessment_data_consents":
        return _count(
            conn,
            "SELECT COUNT(*) AS count FROM therapeutic_assessment_data_consents WHERE data_item_id IN (SELECT id FROM therapeutic_assessment_data_items WHERE case_id IN (SELECT id FROM therapeutic_assessment_cases WHERE participant_user_id = ?))",
            (user_id,),
        )
    if table == "therapeutic_assessment_participant_draft_events":
        return _count(
            conn,
            "SELECT COUNT(*) AS count FROM therapeutic_assessment_participant_draft_events WHERE draft_id IN (SELECT id FROM therapeutic_assessment_participant_drafts WHERE case_id IN (SELECT id FROM therapeutic_assessment_cases WHERE participant_user_id = ?))",
            (user_id,),
        )
    if table == "therapeutic_assessment_researcher_workbench_draft_events":
        return _count(
            conn,
            "SELECT COUNT(*) AS count FROM therapeutic_assessment_researcher_workbench_draft_events WHERE draft_id IN (SELECT id FROM therapeutic_assessment_researcher_workbench_drafts WHERE case_id IN (SELECT id FROM therapeutic_assessment_cases WHERE participant_user_id = ?))",
            (user_id,),
        )
    if table == "therapeutic_assessment_queue_events":
        return _count(
            conn,
            "SELECT COUNT(*) AS count FROM therapeutic_assessment_queue_events WHERE queue_item_id IN (SELECT id FROM therapeutic_assessment_work_queue WHERE case_id IN (SELECT id FROM therapeutic_assessment_cases WHERE participant_user_id = ?))",
            (user_id,),
        )
    if table == "therapeutic_assessment_quality_events":
        return _count(
            conn,
            """
            SELECT COUNT(*) AS count FROM therapeutic_assessment_quality_events
            WHERE (entity_type = 'quality_review' AND entity_id IN (
                SELECT id FROM therapeutic_assessment_quality_reviews
                WHERE case_id IN (SELECT id FROM therapeutic_assessment_cases WHERE participant_user_id = ?)
            )) OR (entity_type = 'quality_incident' AND entity_id IN (
                SELECT id FROM therapeutic_assessment_quality_incidents
                WHERE case_id IN (SELECT id FROM therapeutic_assessment_cases WHERE participant_user_id = ?)
            ))
            """,
            (user_id, user_id),
        )
    if table == "publication_candidates":
        return _count(
            conn,
            "SELECT COUNT(*) AS count FROM publication_candidates WHERE channel = 'therapeutic_feedback' AND subject_id IN (SELECT id FROM therapeutic_assessment_feedback_versions WHERE case_id IN (SELECT id FROM therapeutic_assessment_cases WHERE participant_user_id = ?))",
            (user_id,),
        )
    if table in {"publication_gate_checks", "publication_candidate_events"}:
        return _count(
            conn,
            f"SELECT COUNT(*) AS count FROM {table} WHERE candidate_id IN (SELECT id FROM publication_candidates WHERE channel = 'therapeutic_feedback' AND subject_id IN (SELECT id FROM therapeutic_assessment_feedback_versions WHERE case_id IN (SELECT id FROM therapeutic_assessment_cases WHERE participant_user_id = ?)))",
            (user_id,),
        )
    if table in {"therapeutic_assessment_actions", "therapeutic_assessment_cases"}:
        return _count(
            conn,
            f"SELECT COUNT(*) AS count FROM {table} WHERE participant_user_id = ?",
            (user_id,),
        )
    return 0


def _begin_review(conn, actor: dict | None = None) -> None:
    # Both database contexts commit once on success and roll back on exception.
    if getattr(conn, "provider", "sqlite") != "mysql":
        conn.execute("BEGIN IMMEDIATE")
    elif actor:
        # Approval keys are unique per actor in the API, but the legacy schema
        # only has a UNIQUE on (request, actor, scope, policy). Serialize this
        # actor across requests *before* the first consistent read.
        staff = conn.execute(
            "SELECT id, role, status FROM users WHERE id = ? FOR UPDATE", (actor["id"],)
        ).fetchone()
        if not staff or staff["status"] != "active" or staff["role"] != actor["role"]:
            raise PrivacyRequestError("forbidden", "审核身份已变化，请重新登录。", 403)


def _locked_request(conn, request_id: str) -> dict:
    suffix = " FOR UPDATE" if getattr(conn, "provider", "sqlite") == "mysql" else ""
    row = conn.execute(
        "SELECT * FROM privacy_requests WHERE id = ?" + suffix, (request_id,),
    ).fetchone()
    if row is None:
        raise PrivacyRequestError("not_found", "没有找到该隐私申请。", 404)
    return row_to_dict(row)


def _require_processing(item: dict) -> None:
    if item["status"] != "processing":
        raise PrivacyRequestError("invalid_transition", "仅可对处理中的申请执行该操作。", 409)


def _build_privacy_preview(conn, item: dict, policy: dict) -> dict:
    request_id = item["id"]
    scopes = _validate_scope(json_loads(item.get("handling_scope_json"), []), required=True)
    modules = []
    # A combined request must preview the same distinct rows it later verifies.
    counted = set()
    for scope in scopes:
        tables = [
            {"table": table, "count": _table_count(conn, table, item["user_id"])}
            for table in SCOPE_TABLES[scope] if table not in counted
        ]
        counted.update(SCOPE_TABLES[scope])
        modules.append({
            "scope": scope,
            "label": policy.get("scope_labels", {}).get(scope, scope),
            "method": "delete_or_anonymize_by_whitelist",
            "count": sum(entry["count"] for entry in tables),
            "tables": tables,
        })
    users_count = _count(conn, "SELECT COUNT(*) AS count FROM users WHERE id = ?", (item["user_id"],)) if "account_identity" in scopes else 0
    if users_count:
        modules[scopes.index("account_identity")]["tables"].append({"table": "users", "count": users_count})
        modules[scopes.index("account_identity")]["count"] += users_count
    preview = {
        "request_id": request_id,
        "request_version": int(item.get("version") or 0),
        "policy_version": policy["policy_version"],
        "policy_approval_status": policy.get("approval_status"),
        "scope": scopes,
        "modules": modules,
        "total_affected": sum(module["count"] for module in modules),
        "retained_categories": policy["retained_categories"],
        "external_surfaces": [
            {"surface": "application_cache", "status": "not_present_in_current_architecture"},
            {"surface": "search_index", "status": "not_present_in_current_architecture"},
            {"surface": "offline_exports", "status": "blocked_by_consent_and_export_flags"},
            {"surface": "backups", "status": "retention_confirmation_required", "rule": policy.get("backup_policy", {}).get("rule")},
        ],
        "irreversible_notice": "正式执行会删除或匿名化白名单内数据；事务失败将整笔回滚，但已完成执行不能由页面撤销。",
    }
    preview["scope_hash"] = _stable_hash({
        "request_id": request_id, "request_version": preview["request_version"],
        "policy_version": policy["policy_version"], "scope": scopes, "modules": modules,
    })
    return preview


def preview_privacy_request(request_id: str, actor: dict) -> dict:
    _require_reviewer(actor)
    with get_connection() as conn:
        _begin_review(conn)
        item = _locked_request(conn, request_id)
        _require_processing(item)
        preview = _build_privacy_preview(conn, item, _load_policy())
        write_audit_log(
            conn, "privacy_request_previewed", str(actor["id"]), "privacy_request", request_id,
            {"scope_hash": preview["scope_hash"], "total_affected": preview["total_affected"]},
        )
        return preview


def _approval_replay(conn, actor_id, key, request_id, scope_hash, policy_version) -> dict | None:
    rows = conn.execute(
        "SELECT * FROM privacy_request_approvals WHERE actor_id = ? AND idempotency_key = ?",
        (actor_id, key),
    ).fetchall()
    if not rows:
        return None
    for row in rows:
        if (row["request_id"], row["scope_hash"], row["policy_version"]) != (request_id, scope_hash, policy_version):
            raise PrivacyRequestError("idempotency_conflict", "该幂等键已用于其他批准。", 409)
    return dict(rows[0], already_processed=True)


def _integrity_error_type(conn):
    if getattr(conn, "provider", "sqlite") == "mysql":
        from pymysql.err import IntegrityError

        return IntegrityError
    return sqlite3.IntegrityError


def _is_duplicate_key(exc) -> bool:
    if isinstance(exc, sqlite3.IntegrityError):
        return exc.sqlite_errorcode == sqlite3.SQLITE_CONSTRAINT_UNIQUE
    return bool(exc.args and exc.args[0] == 1062)


def approve_privacy_execution(request_id: str, actor: dict, scope_hash: str, policy_version: str, idempotency_key: str) -> dict:
    _require_reviewer(actor)
    if not idempotency_key or not scope_hash or not policy_version:
        raise PrivacyRequestError("validation_error", "批准需要幂等键、策略版本和范围哈希。", 400)
    with get_connection() as conn:
        _begin_review(conn, actor)
        item = _locked_request(conn, request_id)
        key = (actor["id"], idempotency_key, request_id, scope_hash, policy_version)
        replay = _approval_replay(conn, *key)
        if replay:
            return replay
        _require_processing(item)
        preview = _build_privacy_preview(conn, item, _load_policy())
        if preview["scope_hash"] != scope_hash or preview["policy_version"] != policy_version:
            raise PrivacyRequestError("preview_changed", "范围或策略已经变化，请重新预览。", 409)
        approval_id = new_id("privacy_approval")
        try:
            conn.execute(
                """INSERT INTO privacy_request_approvals
                   (id, request_id, actor_id, actor_role, scope_hash, policy_version, decision, idempotency_key, created_at)
                   VALUES (?, ?, ?, ?, ?, ?, 'approved', ?, ?)""",
                (approval_id, request_id, actor["id"], actor["role"], scope_hash, policy_version, idempotency_key, now_iso()),
            )
        except _integrity_error_type(conn) as exc:
            if not _is_duplicate_key(exc):
                raise
            replay = _approval_replay(conn, *key)
            if replay:
                return replay
            duplicate = conn.execute(
                """SELECT 1 FROM privacy_request_approvals
                   WHERE request_id = ? AND actor_id = ? AND scope_hash = ? AND policy_version = ?""",
                (request_id, actor["id"], scope_hash, policy_version),
            ).fetchone()
            if not duplicate:
                raise
            raise PrivacyRequestError("approval_conflict", "同一人员不能对同一范围重复批准。", 409) from exc
        write_audit_log(
            conn, "privacy_execution_approved", str(actor["id"]), "privacy_request", request_id,
            {"scope_hash": scope_hash, "policy_version": policy_version},
        )
        return row_to_dict(conn.execute(
            "SELECT * FROM privacy_request_approvals WHERE id = ?", (approval_id,),
        ).fetchone())


def _delete_table_rows(
    conn, table: str, user_id: str, replacement_user_id: str | None = None
) -> int:
    if table in RETIRED_PRIVACY_TABLES and not list_database_columns(conn, table):
        return 0
    if table == "research_work_item_notes":
        if not list_database_columns(conn, table) or not list_database_columns(conn, "research_work_items"):
            return 0
        return conn.execute(
            f"DELETE FROM research_work_item_notes WHERE {_FEEDBACK_NOTES_SCOPE}", (user_id,),
        ).rowcount
    if table == "ai_capability_decisions":
        return conn.execute(
            "UPDATE ai_capability_decisions SET actor_id = ? WHERE actor_id = ?",
            (replacement_user_id, user_id),
        ).rowcount
    if table == "orders":
        # 财务记录保留金额和状态用于对账，只把 user_id 换成不可逆的删除占位。
        return conn.execute(
            "UPDATE orders SET user_id = ? WHERE user_id = ?",
            (replacement_user_id, user_id),
        ).rowcount
    if table == "refunds":
        return conn.execute(
            "UPDATE refunds SET user_id = ? WHERE user_id = ?",
            (replacement_user_id, user_id),
        ).rowcount
    if table == "records_personal":
        return conn.execute(
            "DELETE FROM records WHERE user_id = ? AND module_type IN ('thermometer_anchor', 'deep_report')",
            (user_id,),
        ).rowcount
    if table == "records":
        return conn.execute(
            "DELETE FROM records WHERE user_id = ? AND (module_type IS NULL OR module_type NOT IN ('thermometer_anchor', 'deep_report'))",
            (user_id,),
        ).rowcount
    if table in DIRECT_USER_TABLES:
        return conn.execute(f"DELETE FROM {table} WHERE user_id = ?", (user_id,)).rowcount
    if table == "family_links":
        return conn.execute("DELETE FROM family_links WHERE parent_user_id = ? OR student_user_id = ?", (user_id, user_id)).rowcount
    if table == "data_claims":
        return conn.execute("DELETE FROM data_claims WHERE target_user_id = ?", (user_id,)).rowcount
    if table == "consent_record_annotations":
        return conn.execute("DELETE FROM consent_record_annotations WHERE subject_id = ?", (user_id,)).rowcount
    if table == "parent_report_actions":
        return conn.execute("DELETE FROM parent_report_actions WHERE submission_id IN (SELECT id FROM parent_assessment_submissions WHERE user_id = ?)", (user_id,)).rowcount
    if table == "profile_reviews":
        return conn.execute("DELETE FROM profile_reviews WHERE profile_id IN (SELECT id FROM student_profiles WHERE user_id = ?)", (user_id,)).rowcount
    if table == "relationship_research_notes":
        if not list_database_columns(conn, "relationship_pilot_enrollments"):
            return 0
        return conn.execute("DELETE FROM relationship_research_notes WHERE enrollment_id IN (SELECT id FROM relationship_pilot_enrollments WHERE user_id = ?)", (user_id,)).rowcount
    case_linked_tables = {
        "therapeutic_assessment_feedback_versions",
        "therapeutic_assessment_feedback_deliveries",
        "therapeutic_assessment_feedback_responses",
        "therapeutic_assessment_evidence_items",
        "therapeutic_assessment_data_items",
        "therapeutic_assessment_participant_drafts",
        "therapeutic_assessment_responsibility_chains",
        "therapeutic_assessment_safety_events",
        "therapeutic_assessment_researcher_workbench_drafts",
        "therapeutic_assessment_quality_reviews",
        "therapeutic_assessment_quality_incidents",
        "therapeutic_assessment_work_queue",
        "therapeutic_assessment_events",
    }
    if table in case_linked_tables:
        return conn.execute(
            f"DELETE FROM {table} WHERE case_id IN (SELECT id FROM therapeutic_assessment_cases WHERE participant_user_id = ?)",
            (user_id,),
        ).rowcount
    if table == "therapeutic_assessment_data_consents":
        return conn.execute(
            "DELETE FROM therapeutic_assessment_data_consents WHERE data_item_id IN (SELECT id FROM therapeutic_assessment_data_items WHERE case_id IN (SELECT id FROM therapeutic_assessment_cases WHERE participant_user_id = ?))",
            (user_id,),
        ).rowcount
    if table == "therapeutic_assessment_participant_draft_events":
        return conn.execute(
            "DELETE FROM therapeutic_assessment_participant_draft_events WHERE draft_id IN (SELECT id FROM therapeutic_assessment_participant_drafts WHERE case_id IN (SELECT id FROM therapeutic_assessment_cases WHERE participant_user_id = ?))",
            (user_id,),
        ).rowcount
    if table == "therapeutic_assessment_researcher_workbench_draft_events":
        return conn.execute(
            "DELETE FROM therapeutic_assessment_researcher_workbench_draft_events WHERE draft_id IN (SELECT id FROM therapeutic_assessment_researcher_workbench_drafts WHERE case_id IN (SELECT id FROM therapeutic_assessment_cases WHERE participant_user_id = ?))",
            (user_id,),
        ).rowcount
    if table == "therapeutic_assessment_queue_events":
        return conn.execute(
            "DELETE FROM therapeutic_assessment_queue_events WHERE queue_item_id IN (SELECT id FROM therapeutic_assessment_work_queue WHERE case_id IN (SELECT id FROM therapeutic_assessment_cases WHERE participant_user_id = ?))",
            (user_id,),
        ).rowcount
    if table == "therapeutic_assessment_quality_events":
        return conn.execute(
            """
            DELETE FROM therapeutic_assessment_quality_events
            WHERE (entity_type = 'quality_review' AND entity_id IN (
                SELECT id FROM therapeutic_assessment_quality_reviews
                WHERE case_id IN (SELECT id FROM therapeutic_assessment_cases WHERE participant_user_id = ?)
            )) OR (entity_type = 'quality_incident' AND entity_id IN (
                SELECT id FROM therapeutic_assessment_quality_incidents
                WHERE case_id IN (SELECT id FROM therapeutic_assessment_cases WHERE participant_user_id = ?)
            ))
            """,
            (user_id, user_id),
        ).rowcount
    if table == "publication_candidates":
        return conn.execute(
            "DELETE FROM publication_candidates WHERE channel = 'therapeutic_feedback' AND subject_id IN (SELECT id FROM therapeutic_assessment_feedback_versions WHERE case_id IN (SELECT id FROM therapeutic_assessment_cases WHERE participant_user_id = ?))",
            (user_id,),
        ).rowcount
    if table in {"publication_gate_checks", "publication_candidate_events"}:
        return conn.execute(
            f"DELETE FROM {table} WHERE candidate_id IN (SELECT id FROM publication_candidates WHERE channel = 'therapeutic_feedback' AND subject_id IN (SELECT id FROM therapeutic_assessment_feedback_versions WHERE case_id IN (SELECT id FROM therapeutic_assessment_cases WHERE participant_user_id = ?)))",
            (user_id,),
        ).rowcount
    if table in {"therapeutic_assessment_actions", "therapeutic_assessment_cases"}:
        return conn.execute(
            f"DELETE FROM {table} WHERE participant_user_id = ?",
            (user_id,),
        ).rowcount
    return 0


def _ordered_scope_tables(scopes: list[str]) -> tuple[str, ...]:
    """Order selected child rows before their parents without adding other scopes."""
    selected = dict.fromkeys(table for scope in scopes for table in SCOPE_TABLES[scope])
    children = ("parent_report_actions", "profile_reviews", "relationship_research_notes")
    return tuple(table for table in children if table in selected) + tuple(
        table for table in selected if table not in children
    )


def _verify_deleted_scope(conn, user_id: str, scopes: list[str], preview: dict, deleted: dict) -> dict:
    expected = {
        entry["table"]: int(entry["count"])
        for module in preview.get("modules", [])
        for entry in module.get("tables", [])
        if entry.get("table") != "users"
    }
    plan = _ordered_scope_tables(scopes)
    result_keys = set(plan) | ({"users_anonymized"} if "account_identity" in scopes else set())
    if set(expected) != set(plan) or set(deleted) != result_keys:
        raise PrivacyRequestError("deletion_verification_failed", "删除范围与预览不一致，本次事务已回滚。", 409)
    checks = []
    for table in plan:
        post_count = _table_count(conn, table, user_id)
        expected_count = expected.get(table, 0)
        deleted_count = int(deleted.get(table, 0))
        checks.append(
            {
                "table": table,
                "expected_count": expected_count,
                "deleted_count": deleted_count,
                "post_count": post_count,
                "passed": post_count == 0 and deleted_count == expected_count,
            }
        )
    if "account_identity" in scopes:
        user = conn.execute(
            "SELECT status, username, phone_or_email, password_hash, wechat_openid, wechat_unionid, wechat_oa_openid, phone_hash, avatar_url FROM users WHERE id = ?",
            (user_id,),
        ).fetchone()
        checks.append(
            {
                "table": "users_identity",
                "expected_count": 1,
                "deleted_count": int(deleted.get("users_anonymized", 0)),
                "post_count": 0 if user and user["status"] == "deleted" and not any(user[key] for key in ("username", "phone_or_email", "password_hash", "wechat_openid", "wechat_unionid", "wechat_oa_openid", "phone_hash", "avatar_url")) else 1,
                "passed": bool(user and user["status"] == "deleted" and not any(user[key] for key in ("username", "phone_or_email", "password_hash", "wechat_openid", "wechat_unionid", "wechat_oa_openid", "phone_hash", "avatar_url"))),
            }
        )
    return {
        "status": "verified" if all(item["passed"] for item in checks) else "failed",
        "checks": checks,
        "all_queries_zero_or_anonymized": all(item["passed"] for item in checks),
        "new_export_blocked": True,
        "offline_and_ai_participant_text_allowed": False,
        "backup_erasure_status": "human_policy_pending",
    }


_GATE_ERRORS = {
    "invalid_transition": ("申请当前不在处理中。", 409),
    "processing_conflict": ("该申请由其他处理人负责。", 409),
    "policy_unavailable": ("隐私保存策略不可用，执行已停止。", 503),
    "scope_required": ("缺少有效的处理范围。", 409),
    "execution_disabled": ("真实执行开关未开启；当前只允许预览和 dry-run。", 503),
    "policy_not_approved": ("数据保存矩阵或源控策略尚未获得负责人确认。", 409),
    "production_execution_disabled": ("生产执行开关未开启。", 503),
    "dual_approval_required": ("生产执行需要两名不同人员批准，且至少一名为管理员。", 409),
}


def _execution_gate(conn, item: dict, actor: dict, policy: dict | None, preview: dict | None) -> dict:
    config = current_app.config
    production = str(config.get("APP_ENV", "development")).lower() == "production"
    enabled = bool(config.get("PRIVACY_EXECUTION_ENABLED", False))
    policy_approved = bool(config.get("PRIVACY_RETENTION_POLICY_APPROVED", False))
    policy_status = (policy or {}).get("approval_status")
    production_enabled = bool(config.get("PRIVACY_PRODUCTION_EXECUTION_ENABLED", False))
    responsible = _handler_or_admin(item, actor)
    evidence = _round_evidence(conn, preview, actor)
    processing = item["status"] == "processing"
    ready = processing and preview is not None
    reasons = []
    if not processing:
        reasons.append("invalid_transition")
    elif not policy:
        reasons.append("policy_unavailable")
    elif not preview:
        reasons.append("scope_required")
    if not responsible:
        reasons.append("processing_conflict")
    if not enabled:
        reasons.append("execution_disabled")
    if not policy_approved or (production and policy_status != "approved"):
        reasons.append("policy_not_approved")
    if production and not production_enabled:
        reasons.append("production_execution_disabled")
    if production and _needs_dual_approval(evidence):
        reasons.append("dual_approval_required")
    return {
        "execution_enabled": enabled, "policy_approved": policy_approved,
        "policy_approval_status": policy_status, "production_execution_enabled": production_enabled,
        "is_production": production, "requires_dual_approval": production,
        "requires_admin_approval": production, "is_handler_or_admin": responsible,
        **evidence,
        "current_scope_hash": preview["scope_hash"] if preview else None,
        "can_approve": ready and not evidence["current_actor_approved"],
        "can_dry_run": ready and responsible,
        "can_execute": not reasons, "blocking_reasons": reasons,
    }


def _execution_receipt(row, *, replay: bool) -> dict:
    item = row_to_dict(row)
    result = json_loads(item.pop("result_json"), {})
    item.pop("preview_json", None)
    return {"execution": item, "result": result, "already_processed": replay}


def execute_privacy_request(request_id: str, actor: dict, *, dry_run: bool, idempotency_key: str, expected_version: int | None) -> dict:
    _require_reviewer(actor)
    if not idempotency_key:
        raise PrivacyRequestError("validation_error", "执行需要 Idempotency-Key。", 400)
    mode = "dry_run" if dry_run else "execute"
    with get_connection() as conn:
        _begin_review(conn, actor)
        row = _locked_request(conn, request_id)
        replay = conn.execute(
            "SELECT * FROM privacy_request_executions WHERE actor_id = ? AND idempotency_key = ?",
            (actor["id"], idempotency_key),
        ).fetchone()
        if replay is not None and (replay["request_id"] != request_id or replay["mode"] != mode):
            raise PrivacyRequestError("idempotency_conflict", "该幂等键已用于其他执行。", 409)
        if not _handler_or_admin(row, actor):
            raise PrivacyRequestError("processing_conflict", "该申请由其他处理人负责。", 409)
        if replay is not None:
            return _execution_receipt(replay, replay=True)
        _require_processing(row)
        if expected_version is not None and expected_version != int(row["version"]):
            raise PrivacyRequestError("state_conflict", "申请版本已经变化，请重新预览。", 409)
        policy = _load_policy()
        preview = _build_privacy_preview(conn, row, policy)
        gate = _execution_gate(conn, row, actor, policy, preview)
        if not gate["can_dry_run" if dry_run else "can_execute"]:
            code = gate["blocking_reasons"][0]
            raise PrivacyRequestError(code, *_GATE_ERRORS[code])
        timestamp = now_iso()
        execution_id = new_id("privacy_execution")
        conn.execute(
            "INSERT INTO privacy_request_executions (id, request_id, actor_id, environment, mode, policy_version, scope_hash, preview_json, result_json, status, idempotency_key, started_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, '{}', 'running', ?, ?)",
            (execution_id, request_id, actor["id"], str(current_app.config.get("APP_ENV", "development")), mode, preview["policy_version"], preview["scope_hash"], json_dumps(preview), idempotency_key, timestamp),
        )
        if dry_run:
            result = {"mode": mode, "deleted": {}, "total_deleted": 0, "would_affect": preview["total_affected"], "external_surfaces": preview["external_surfaces"]}
        else:
            user_id = row["user_id"]
            scopes = preview["scope"]
            deleted: dict[str, int] = {}
            replacement = f"deleted_{_stable_hash({'request_id': request_id, 'user_id': user_id})[:16]}"
            ordered_tables = _ordered_scope_tables(scopes)
            previewed = {entry["table"] for module in preview["modules"] for entry in module["tables"]}
            if previewed != set(ordered_tables) | ({"users"} if "account_identity" in scopes else set()):
                raise PrivacyRequestError("preview_changed", "范围或策略已经变化，请重新预览。", 409)
            for table in ordered_tables:
                deleted[table] = _delete_table_rows(
                    conn, table, user_id, replacement
                )
            subject_hash = hmac.new(str(current_app.config.get("PRIVACY_TOMBSTONE_SECRET", "")).encode(), user_id.encode(), hashlib.sha256).hexdigest()
            if "account_identity" in scopes:
                conn.execute(
                    "UPDATE users SET nickname = '已删除用户', username = NULL, phone_or_email = NULL, password_hash = NULL, anonymous_id = ?, wechat_openid = NULL, wechat_unionid = NULL, wechat_oa_openid = NULL, phone_hash = NULL, avatar_url = NULL, status = 'deleted', auth_epoch = auth_epoch + 1, updated_at = ? WHERE id = ?",
                    (replacement, timestamp, user_id),
                )
                deleted["users_anonymized"] = 1
                conn.execute("UPDATE privacy_request_actions SET actor_id = ?, note = NULL WHERE request_id = ? AND actor_id = ?", (replacement, request_id, user_id))
                # Append-only audit log: never UPDATE historical audit_logs rows, or the SHA-256 chain will break.
                write_audit_log(
                    conn,
                    "privacy_account_deleted_redaction",
                    replacement,
                    "privacy_tombstone",
                    replacement,
                    {
                        "request_id": request_id,
                        "subject_hash": subject_hash,
                        "replacement_user_id": replacement,
                        "historical_audit_immutable": True,
                    },
                )
            verification = _verify_deleted_scope(conn, user_id, scopes, preview, deleted)
            if verification["status"] != "verified":
                raise PrivacyRequestError("deletion_verification_failed", "删除后核验未通过，本次事务已回滚。", 409)
            verification_id = new_id("privacy_verification")
            conn.execute(
                """INSERT INTO privacy_deletion_verifications
                   (id, request_id, execution_id, subject_hash, scope_hash,
                    verification_json, status, verified_at)
                   VALUES (?, ?, ?, ?, ?, ?, 'verified', ?)""",
                (verification_id, request_id, execution_id, subject_hash, preview["scope_hash"], json_dumps(verification), timestamp),
            )
            result = {"mode": mode, "deleted": deleted, "total_deleted": sum(deleted.values()), "replacement_user_id": replacement, "verification_id": verification_id, "verification_status": "verified", "external_surfaces": preview["external_surfaces"]}
            proof_hash = _stable_hash({"request_id": request_id, "policy_version": preview["policy_version"], "scope_hash": preview["scope_hash"], "result": result, "completed_at": timestamp})
            conn.execute("INSERT INTO privacy_deletion_tombstones (id, request_id, subject_hash, replacement_user_id, policy_version, scope_json, proof_hash, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)", (new_id("privacy_tombstone"), request_id, subject_hash, replacement, preview["policy_version"], json_dumps(scopes), proof_hash, timestamp))
            request_user_id = replacement if "account_identity" in scopes else user_id
            completion = conn.execute("UPDATE privacy_requests SET user_id = ?, reason = NULL, handled_note = NULL, participant_notice = '申请已完成。系统仅保留最小审计证明，不保留申请原因或业务原文。', status = 'completed', decision = 'executed', handled_at = ?, policy_version = ?, execution_proof_hash = ?, updated_at = ?, version = version + 1 WHERE id = ? AND status = 'processing' AND version = ?", (request_user_id, timestamp, preview["policy_version"], proof_hash, timestamp, request_id, preview["request_version"]))
            if completion.rowcount != 1:
                raise PrivacyRequestError("state_conflict", "完成前申请状态发生变化，执行已回滚。", 409)
            # The locked snapshot retains the original subject even after anonymization.
            _sync_privacy_work_item(conn, row, timestamp, "complete")
        proof_hash = None if dry_run else proof_hash
        completed_at = now_iso()
        conn.execute("UPDATE privacy_request_executions SET result_json = ?, proof_hash = ?, status = 'completed', completed_at = ? WHERE id = ?", (json_dumps(result), proof_hash, completed_at, execution_id))
        write_audit_log(conn, "privacy_request_dry_run" if dry_run else "privacy_request_executed", str(actor["id"]), "privacy_request", request_id, {"scope_hash": preview["scope_hash"], "policy_version": preview["policy_version"], "proof_hash": proof_hash, "total": result.get("total_deleted", 0)})
        execution = conn.execute("SELECT * FROM privacy_request_executions WHERE id = ?", (execution_id,)).fetchone()
        return _execution_receipt(execution, replay=False)


def get_deletion_verification(request_id: str, actor: dict) -> dict:
    _require_reviewer(actor)
    with get_connection() as conn:
        _begin_review(conn)
        request_item = _locked_request(conn, request_id)
        if not _handler_or_admin(request_item, actor):
            raise PrivacyRequestError("forbidden", "只能核对自己负责的隐私申请。", 403)
        row = conn.execute(
            """SELECT id, request_id, execution_id, scope_hash, verification_json, status, verified_at
               FROM privacy_deletion_verifications WHERE request_id = ? ORDER BY verified_at DESC LIMIT 1""",
            (request_id,),
        ).fetchone()
        if request_item["status"] != "completed" or row is None:
            raise PrivacyRequestError("not_found", "该申请尚无删除核验证据。", 404)
        item = row_to_dict(row)
        item["verification"] = json_loads(item.pop("verification_json"), {})
        write_audit_log(
            conn, "privacy_deletion_verification_viewed", str(actor["id"]), "privacy_request",
            request_id, {"verification_id": item["id"]},
        )
        return item


def _parse_utc_moment(value: datetime | str | None = None) -> datetime:
    if isinstance(value, datetime):
        parsed = value
    elif value:
        parsed = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
    else:
        parsed = datetime.now(timezone.utc)
    if parsed.tzinfo is None:
        return parsed.replace(tzinfo=timezone.utc)
    return parsed.astimezone(timezone.utc)


def _privacy_self_delete_log(event: str, **fields) -> None:
    logger.info(
        json.dumps(
            {"component": "privacy_self_delete", "event": event, **fields},
            ensure_ascii=False,
            sort_keys=True,
        )
    )


def _begin_self_delete_transaction(conn) -> None:
    conn.commit()
    if getattr(conn, "provider", "sqlite") == "sqlite":
        conn.execute("BEGIN IMMEDIATE")


def _self_delete_lock_suffix(conn) -> str:
    return " FOR UPDATE" if getattr(conn, "provider", "sqlite") == "mysql" else ""


def _normalize_self_delete_row(conn, row, timestamp: str) -> dict:
    item = row_to_dict(row)
    if item.get("status") != "cooling_off":
        return item
    normalized = conn.execute(
        """
        UPDATE privacy_self_delete_requests
        SET status = 'scheduled', updated_at = ?
        WHERE id = ? AND status = 'cooling_off'
        """,
        (timestamp, item["id"]),
    )
    if normalized.rowcount != 1:
        raise PrivacyRequestError("state_conflict", "注销申请状态已变化，请稍后重试。", 409)
    item["status"] = "scheduled"
    item["updated_at"] = timestamp
    return item


def _due_self_delete_rows(
    conn,
    timestamp: str,
    *,
    limit: int | None = None,
    for_update: bool = True,
):
    limit_sql = " LIMIT 1" if limit == 1 else ""
    lock_sql = _self_delete_lock_suffix(conn) if for_update else ""
    return conn.execute(
        """
        SELECT * FROM privacy_self_delete_requests
        WHERE status IN ('scheduled', 'cooling_off') AND scheduled_delete_at <= ?
        ORDER BY scheduled_delete_at ASC, requested_at ASC, id ASC
        """ + limit_sql + lock_sql,
        (timestamp,),
    ).fetchall()


def _tombstone_secret() -> str:
    if has_app_context():
        val = current_app.config.get("PRIVACY_TOMBSTONE_SECRET")
        if val:
            return str(val)
    return str(getattr(Config, "PRIVACY_TOMBSTONE_SECRET", "") or Config.SECRET_KEY)


def _self_delete_payload(row: dict) -> dict:
    database_status = str(row.get("status") or "none")
    active = database_status in {SELF_DELETE_SCHEDULED_STATUS, "cooling_off"}
    status = "cooling_off" if active else database_status
    can_cancel = active
    return {
        "has_request": True,
        "id": row.get("id"),
        "user_id": row.get("user_id"),
        "status": status,
        "requested_at": row.get("requested_at"),
        "scheduled_delete_at": row.get("scheduled_delete_at"),
        "cancelled_at": row.get("cancelled_at"),
        "executed_at": row.get("executed_at"),
        "cooling_off_days": SELF_DELETE_COOLING_OFF_DAYS,
        "can_cancel": can_cancel,
        "cancel_endpoint": "/api/privacy/self-delete/cancel",
        "cancel_guidance": (
            "在 7 天冷静期截止前任意时间登录并调用一键撤销，即可取消注销并完整保留账号与记录。"
            if can_cancel
            else ""
        ),
    }


def request_self_deletion(
    user_id: str,
    actor: dict,
    *,
    confirm_delete: bool,
    reason: str = "",
    now: datetime | str | None = None,
) -> tuple[dict, int]:
    """2C self-service account deletion with explicit double confirmation and 7-day cooling-off."""
    if confirm_delete is not True:
        raise PrivacyRequestError(
            "confirmation_required",
            "发起自助注销必须完成二次确认（请传 confirm_delete: true）。",
            400,
        )
    now_dt = _parse_utc_moment(now)
    requested_at = now_dt.isoformat()
    scheduled_delete_at = (now_dt + timedelta(days=SELF_DELETE_COOLING_OFF_DAYS)).isoformat()
    clean_reason = str(reason or "").strip()[:500] or None

    with get_connection() as conn:
        apply_pending_schema_migrations(conn)
        _begin_self_delete_transaction(conn)
        existing = conn.execute(
            """
            SELECT * FROM privacy_self_delete_requests
            WHERE user_id = ? AND status IN ('scheduled', 'cooling_off')
            ORDER BY requested_at DESC LIMIT 1
            """ + _self_delete_lock_suffix(conn),
            (user_id,),
        ).fetchone()
        if existing is not None:
            item = _self_delete_payload(_normalize_self_delete_row(conn, existing, requested_at))
            item["already_scheduled"] = True
            return item, 200

        request_id = new_id("self_delete")
        conn.execute(
            """
            INSERT INTO privacy_self_delete_requests (
                id, user_id, status, confirm_delete, reason,
                requested_at, scheduled_delete_at, created_at, updated_at
            ) VALUES (?, ?, 'scheduled', 1, ?, ?, ?, ?, ?)
            """,
            (request_id, user_id, clean_reason, requested_at, scheduled_delete_at, requested_at, requested_at),
        )
        write_audit_log(
            conn,
            "privacy_self_delete_requested",
            str(actor["id"]),
            "privacy_self_delete",
            request_id,
            {
                "cooling_off_days": SELF_DELETE_COOLING_OFF_DAYS,
                "scheduled_delete_at": scheduled_delete_at,
                "reason_length": len(clean_reason or ""),
            },
            pseudonymize_actor=True,
        )
        conn.commit()
        row = conn.execute(
            "SELECT * FROM privacy_self_delete_requests WHERE id = ?",
            (request_id,),
        ).fetchone()
    item = _self_delete_payload(row_to_dict(row))
    item["already_scheduled"] = False
    return item, 201


def cancel_self_deletion(
    user_id: str,
    actor: dict,
    *,
    now: datetime | str | None = None,
) -> dict:
    """Cancel an active cooling-off self-deletion request in one click."""
    timestamp = _parse_utc_moment(now).isoformat()
    with get_connection() as conn:
        apply_pending_schema_migrations(conn)
        _begin_self_delete_transaction(conn)
        existing = conn.execute(
            """
            SELECT * FROM privacy_self_delete_requests
            WHERE user_id = ?
            ORDER BY requested_at DESC LIMIT 1
            """ + _self_delete_lock_suffix(conn),
            (user_id,),
        ).fetchone()
        if existing is None:
            deleted_user = conn.execute(
                "SELECT 1 FROM users WHERE id = ? AND status = 'deleted'" + _self_delete_lock_suffix(conn),
                (user_id,),
            ).fetchone()
            if deleted_user is not None:
                raise PrivacyRequestError("state_conflict", "注销申请已执行，无法撤销。", 409)
            raise PrivacyRequestError("not_found", "当前没有处于冷静期的自助注销申请。", 404)
        existing = _normalize_self_delete_row(conn, existing, timestamp)
        if existing["status"] != "scheduled":
            raise PrivacyRequestError("state_conflict", "注销申请状态已变化，无法撤销，请刷新后重试。", 409)
        request_id = existing["id"]
        cancellation = conn.execute(
            """
            UPDATE privacy_self_delete_requests
            SET status = 'cancelled', cancelled_at = ?, updated_at = ?
            WHERE id = ? AND status = 'scheduled'
            """,
            (timestamp, timestamp, request_id),
        )
        if cancellation.rowcount != 1:
            raise PrivacyRequestError("state_conflict", "注销申请状态已变化，无法撤销，请刷新后重试。", 409)
        write_audit_log(
            conn,
            "privacy_self_delete_cancelled",
            str(actor["id"]),
            "privacy_self_delete",
            request_id,
            {"cancelled_at": timestamp},
            pseudonymize_actor=True,
        )
        conn.commit()
        row = conn.execute(
            "SELECT * FROM privacy_self_delete_requests WHERE id = ?",
            (request_id,),
        ).fetchone()
    item = _self_delete_payload(row_to_dict(row))
    item["message"] = "已撤销自助注销申请，您的账号与历史数据已完整保留。"
    return item


def get_self_deletion_status(user_id: str) -> dict:
    with get_connection() as conn:
        row = conn.execute(
            """
            SELECT * FROM privacy_self_delete_requests
            WHERE user_id = ?
            ORDER BY requested_at DESC LIMIT 1
            """,
            (user_id,),
        ).fetchone()
    if row is None:
        return {
            "has_request": False,
            "id": None,
            "user_id": user_id,
            "status": "none",
            "requested_at": None,
            "scheduled_delete_at": None,
            "cancelled_at": None,
            "executed_at": None,
            "cooling_off_days": SELF_DELETE_COOLING_OFF_DAYS,
            "can_cancel": False,
            "cancel_endpoint": "/api/privacy/self-delete/cancel",
            "cancel_guidance": "",
        }
    return _self_delete_payload(row_to_dict(row))


def execute_due_self_deletions(
    now: datetime | str | None = None,
    *,
    dry_run: bool = False,
    actor_id: str | None = None,
) -> dict:
    """Automatically execute cooling-off self-deletions whose 7-day window has elapsed.

    Clears personal tables, anonymizes financial orders.user_id to an irreversible tombstone,
    revokes all user sessions, and appends a single audit event without mutating historical audit_logs.
    """
    now_dt = _parse_utc_moment(now)
    timestamp = now_dt.isoformat()
    _privacy_self_delete_log(
        "due_scan_started",
        actor_id=actor_id,
        checked_at=timestamp,
        dry_run=dry_run,
    )
    secret = _tombstone_secret().encode("utf-8")
    all_scopes = sorted(PRIVACY_HANDLING_SCOPES)
    ordered_tables = _ordered_scope_tables(all_scopes)

    executed_items: list[dict] = []
    with get_connection() as conn:
        if dry_run:
            due_rows = [row_to_dict(row) for row in _due_self_delete_rows(conn, timestamp, for_update=False)]
            result = {
                "executed_count": 0,
                "executed": [],
                "due_count": len(due_rows),
                "would_execute": [
                    {
                        "request_id": item["id"],
                        "scheduled_delete_at": item["scheduled_delete_at"],
                    }
                    for item in due_rows
                ],
                "checked_at": timestamp,
                "dry_run": True,
            }
            _privacy_self_delete_log(
                "due_scan_completed",
                actor_id=actor_id,
                checked_at=timestamp,
                dry_run=True,
                due_count=len(due_rows),
                executed_count=0,
            )
            return result
        apply_pending_schema_migrations(conn)
        due_count = 0
        while True:
            _begin_self_delete_transaction(conn)
            due_rows = [
                _normalize_self_delete_row(conn, row, timestamp)
                for row in _due_self_delete_rows(conn, timestamp, limit=1)
            ]
            if not due_rows:
                conn.commit()
                break
            req = due_rows[0]
            request_id = str(req["id"])
            claim = conn.execute(
                """
                UPDATE privacy_self_delete_requests
                SET status = 'executing', updated_at = ?
                WHERE id = ? AND status = 'scheduled' AND scheduled_delete_at <= ?
                """,
                (timestamp, request_id, timestamp),
            )
            if claim.rowcount != 1:
                raise PrivacyRequestError("state_conflict", "注销申请状态已变化，未执行删除，请稍后重试。", 409)
            user_id = str(req["user_id"])
            replacement = f"deleted_{_stable_hash({'request_id': request_id, 'user_id': user_id})[:16]}"
            deleted: dict[str, int] = {}
            for table in ordered_tables:
                deleted[table] = _delete_table_rows(conn, table, user_id, replacement)
            conn.execute(
                """
                UPDATE users
                SET nickname = '已删除用户', username = NULL, phone_or_email = NULL,
                    password_hash = NULL, anonymous_id = ?, wechat_openid = NULL,
                    wechat_unionid = NULL, wechat_oa_openid = NULL,
                    phone_hash = NULL, avatar_url = NULL, status = 'deleted',
                    auth_epoch = auth_epoch + 1, updated_at = ?
                WHERE id = ?
                """,
                (replacement, timestamp, user_id),
            )
            deleted["users_anonymized"] = 1
            subject_hash = hmac.new(secret, user_id.encode("utf-8"), hashlib.sha256).hexdigest()
            proof_hash = _stable_hash(
                {
                    "request_id": request_id,
                    "mode": "self_delete_2c",
                    "scopes": all_scopes,
                    "deleted": deleted,
                    "executed_at": timestamp,
                }
            )
            conn.execute(
                """
                INSERT INTO privacy_deletion_tombstones (
                    id, request_id, subject_hash, replacement_user_id,
                    policy_version, scope_json, proof_hash, created_at
                ) VALUES (?, ?, ?, ?, 'self-delete-2c-v1', ?, ?, ?)
                """,
                (
                    new_id("privacy_tombstone"),
                    request_id,
                    subject_hash,
                    replacement,
                    json_dumps(all_scopes),
                    proof_hash,
                    timestamp,
                ),
            )
            completion = conn.execute(
                """
                UPDATE privacy_self_delete_requests
                SET user_id = ?, reason = NULL, status = 'executed',
                    executed_at = ?, replacement_user_id = ?, proof_hash = ?, updated_at = ?
                WHERE id = ? AND status = 'executing'
                """,
                (replacement, timestamp, replacement, proof_hash, timestamp, request_id),
            )
            if completion.rowcount != 1:
                raise PrivacyRequestError("state_conflict", "注销申请状态已变化，删除事务已回滚。", 409)
            # Append-only audit trail: never UPDATE historical audit_logs rows.
            write_audit_log(
                conn,
                "privacy_self_delete_executed",
                replacement,
                "privacy_tombstone",
                replacement,
                {
                    "request_id": request_id,
                    "subject_hash": subject_hash,
                    "proof_hash": proof_hash,
                    "total_deleted": sum(deleted.values()),
                    "orders_anonymized": deleted.get("orders", 0),
                    "historical_audit_immutable": True,
                },
            )
            executed_items.append(
                {
                    "request_id": request_id,
                    "replacement_user_id": replacement,
                    "executed_at": timestamp,
                    "total_deleted": sum(deleted.values()),
                    "orders_anonymized": deleted.get("orders", 0),
                    "proof_hash": proof_hash,
                }
            )
            conn.commit()
            due_count += 1
    result = {
        "executed_count": len(executed_items),
        "executed": executed_items,
        "due_count": due_count,
        "checked_at": timestamp,
        "dry_run": False,
    }
    _privacy_self_delete_log(
        "due_scan_completed",
        actor_id=actor_id,
        checked_at=timestamp,
        dry_run=False,
        due_count=due_count,
        executed_count=len(executed_items),
    )
    return result
