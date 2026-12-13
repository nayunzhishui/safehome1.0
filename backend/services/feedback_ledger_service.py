"""Append-only participant evaluations for feedback and recommendations."""

from __future__ import annotations

from dataclasses import dataclass

from flask import current_app

from database import get_connection, json_dumps, json_loads, new_id, now_iso, row_to_dict, rows_to_dicts, write_audit_log
from services.field_crypto_service import anonymized_digest, decrypt_diary_fields
from services.idempotency_service import IdempotencyValidationError, canonical_request_hash
from services.research_access_service import has_staff_record_access, staff_record_scope_clause
from services.research_work_item_service import (
    LEASE_MINUTES, WorkItemError, _iso_after, ensure_work_item, get_work_item_detail,
)
from services.risk_review_service import screen_text


EVALUATIONS = {"matches", "partly_matches", "does_not_match", "uncomfortable"}
LEDGER_ACTIONS = {"withdraw", "correct"}
SOURCE_TABLES = {
    "instant_feedback": ("feedback_results", "user_id"),
    "stage_report": ("relationship_screening_reports", "user_id"),
    "message": ("messages", "user_id"),
}


@dataclass
class FeedbackLedgerError(Exception):
    code: str
    message: str
    status: int = 400

    def __str__(self) -> str:
        return self.message


def _public(item: dict, *, include_reason: bool = True) -> dict:
    fields = {
        "id",
        "user_id",
        "source_type",
        "source_id",
        "content_version",
        "evaluation",
        "reason_code",
        "review_status",
        "status",
        "supersedes_id",
        "participant_status",
        "withdrawn_at",
        "created_at",
        "updated_at",
    }
    if include_reason:
        fields.add("reason_text")
    result = {key: item.get(key) for key in fields}
    result["requires_human_review"] = item.get("evaluation") == "uncomfortable"
    result["stop_reinforcement"] = item.get("evaluation") in {"does_not_match", "uncomfortable"}
    if item.get("already_recorded"):
        result["already_recorded"] = True
    return result


def _normalize_feedback_payload(payload: dict, *, source_type: str = "", source_id: str = "") -> dict:
    fields = ("source_type", "source_id", "content_version", "evaluation", "reason_code", "reason_text")
    if not isinstance(payload, dict) or any(
        payload.get(field) is not None and not isinstance(payload[field], str) for field in fields
    ):
        raise FeedbackLedgerError("validation_error", "评价须为对象，评价字段须为文本。")
    for field, bound in (("source_id", source_id), ("source_type", source_type)):
        if bound and field in payload and (payload[field] or "").strip() != bound:
            raise FeedbackLedgerError("validation_error", "修订不得更换评价来源。")
    values = {
        "source_type": str(source_type or payload.get("source_type") or "").strip(),
        "source_id": str(source_id or payload.get("source_id") or "").strip(),
        "content_version": str(payload.get("content_version") or "").strip(),
        "evaluation": str(payload.get("evaluation") or "").strip(),
        "reason_code": str(payload.get("reason_code") or "").strip(),
        "reason_text": str(payload.get("reason_text") or "").strip(),
    }
    if not values["source_id"] or len(values["source_id"]) > 160:
        raise FeedbackLedgerError("validation_error", "缺少有效的评价来源。")
    if not values["content_version"] or len(values["content_version"]) > 120:
        raise FeedbackLedgerError("validation_error", "缺少有效的内容版本。")
    if values["evaluation"] not in EVALUATIONS:
        raise FeedbackLedgerError("validation_error", "请选择符合、部分符合、不符合或让我不舒服。")
    if len(values["reason_code"]) > 80 or len(values["reason_text"]) > 500:
        raise FeedbackLedgerError("validation_error", "评价补充内容过长。")
    return values


def _insert_feedback_entry(conn, user_id: str, values: dict, *, idempotency_key: str, supersedes_id: str | None = None) -> str:
    timestamp = now_iso()
    entry_id = new_id("feedback-ledger")
    review_status = "pending_review" if values["evaluation"] == "uncomfortable" else "recorded"
    conn.execute(
        """
        INSERT INTO feedback_ledger (
            id, user_id, source_type, source_id, content_version, evaluation,
            reason_code, reason_text, review_status, status, supersedes_id,
            participant_status, idempotency_key, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, 'visible', ?, ?, ?)
        """,
        (
            entry_id,
            user_id,
            values["source_type"],
            values["source_id"],
            values["content_version"],
            values["evaluation"],
            values["reason_code"] or None,
            values["reason_text"] or None,
            review_status,
            supersedes_id,
            idempotency_key or None,
            timestamp,
            timestamp,
        ),
    )
    return entry_id


def _ensure_source_owner(conn, user_id: str, source_type: str, source_id: str) -> None:
    if source_type == "training_recommendation":
        row = conn.execute("SELECT id FROM training_cards WHERE id = ? AND enabled = 1", (source_id,)).fetchone()
    else:
        table_info = SOURCE_TABLES.get(source_type)
        if table_info is None:
            raise FeedbackLedgerError("validation_error", "不支持的反馈来源。")
        table, owner_column = table_info
        row = conn.execute(
            f"SELECT id FROM {table} WHERE id = ? AND {owner_column} = ?",
            (source_id, user_id),
        ).fetchone()
    if row is None:
        raise FeedbackLedgerError("not_found", "没有找到可评价的内容。", status=404)


def _lock_feedback_owner(conn, user_id: str) -> None:
    # One participant may create a new rating while another device is correcting
    # the previous version. Serialize both paths before looking up receipts.
    mysql = getattr(conn, "provider", None) == "mysql"
    if not mysql and not conn.in_transaction:
        conn.execute("BEGIN IMMEDIATE")
    lock = " FOR UPDATE" if mysql else ""
    if not conn.execute("SELECT id FROM users WHERE id = ? AND status = 'active'" + lock, (user_id,)).fetchone():
        raise FeedbackLedgerError("forbidden", "当前账号不可操作。", 403)


def _same_rating(item: dict, values: dict) -> bool:
    return all((item.get(key) or "") == value for key, value in values.items())


def _owned_entry(conn, user_id: str, entry_id: str) -> dict:
    return row_to_dict(conn.execute(
        "SELECT * FROM feedback_ledger WHERE id = ? AND user_id = ?", (entry_id, user_id),
    ).fetchone()) or {}


def create_feedback_entry(user_id: str, payload: dict, idempotency_key: str = "") -> tuple[dict, int]:
    values = _normalize_feedback_payload(payload)
    source_type = values["source_type"]
    source_id = values["source_id"]
    idempotency_key = str(idempotency_key or payload.get("idempotency_key") or "").strip()
    if len(idempotency_key) > 120:
        raise FeedbackLedgerError("validation_error", "评价补充内容过长。")

    with get_connection() as conn:
        _lock_feedback_owner(conn, user_id)
        timestamp = now_iso()
        _ensure_source_owner(conn, user_id, source_type, source_id)
        if idempotency_key:
            existing = conn.execute(
                "SELECT * FROM feedback_ledger WHERE user_id = ? AND idempotency_key = ?",
                (user_id, idempotency_key),
            ).fetchone()
            if existing:
                item = row_to_dict(existing)
                if item["supersedes_id"] or not _same_rating(item, values):
                    raise FeedbackLedgerError("idempotency_conflict", "该幂等键已用于另一条评价。", status=409)
                item["already_recorded"] = True
                return _public(item), 200

        conn.execute(
            """
            UPDATE feedback_ledger
            SET status = 'superseded', updated_at = ?
            WHERE user_id = ? AND source_type = ? AND source_id = ? AND status = 'active'
            """,
            (timestamp, user_id, source_type, source_id),
        )
        entry_id = _insert_feedback_entry(conn, user_id, values, idempotency_key=idempotency_key)
        write_audit_log(
            conn,
            "participant_feedback_evaluated",
            user_id,
            "feedback_ledger",
            entry_id,
            {
                "source_type": source_type,
                "source_id": source_id,
                "evaluation": values["evaluation"],
                "requires_human_review": values["evaluation"] == "uncomfortable",
            },
        )
        if values["evaluation"] == "uncomfortable":
            write_audit_log(
                conn,
                "product_event_feedback_discomfort_recorded",
                user_id,
                "product_event",
                entry_id,
                {"event_name": "feedback_discomfort_recorded", "source": "feedback_ledger", "status": "recorded"},
            )
            write_audit_log(
                conn,
                "product_event_human_support_escalated",
                user_id,
                "product_event",
                entry_id,
                {"event_name": "human_support_escalated", "source": "feedback_ledger", "status": "escalated"},
            )
        risk_result = screen_text(conn, user_id, "feedback_ledger", entry_id, values.get("reason_text"))
        item = _owned_entry(conn, user_id, entry_id)
        conn.commit()
    public_item = _public(item)
    if risk_result.get("risk_level") == "high":
        public_item["safe_response"] = risk_result.get("safe_response")
    return public_item, 201


def apply_feedback_action(user_id: str, entry_id: str, payload: dict, idempotency_key: str = "") -> tuple[dict, int]:
    action = str(payload.get("action") or "").strip()
    idempotency_key = str(idempotency_key or payload.get("idempotency_key") or "").strip()
    if action not in LEDGER_ACTIONS:
        raise FeedbackLedgerError("validation_error", "action 仅支持 withdraw 或 correct。")
    if not idempotency_key or len(idempotency_key) > 120:
        raise FeedbackLedgerError("validation_error", "撤回或修订必须提供有效幂等键。")

    with get_connection() as conn:
        _lock_feedback_owner(conn, user_id)
        current = _owned_entry(conn, user_id, entry_id)
        if not current:
            raise FeedbackLedgerError("not_found", "没有找到可操作的评价。", status=404)
        values = None
        if action == "correct":
            values = _normalize_feedback_payload(
                payload.get("replacement", payload), source_type=current["source_type"], source_id=current["source_id"],
            )
        existing_action = conn.execute(
            """SELECT entry_id, action, replacement_entry_id FROM feedback_ledger_actions
               WHERE user_id = ? AND idempotency_key = ?""",
            (user_id, idempotency_key),
        ).fetchone()
        if existing_action:
            recorded = row_to_dict(existing_action)
            if recorded.get("entry_id") != entry_id or recorded.get("action") != action:
                raise FeedbackLedgerError("idempotency_conflict", "该幂等键已用于另一项评价操作。", status=409)
            if action == "correct":
                item = _owned_entry(conn, user_id, recorded.get("replacement_entry_id"))
                if item.get("supersedes_id") != entry_id or not _same_rating(item, values):
                    raise FeedbackLedgerError("idempotency_conflict", "原修订内容不同或无法核对。", 409)
            else:
                item = current
                if recorded.get("replacement_entry_id") or item["participant_status"] != "withdrawn":
                    raise FeedbackLedgerError("idempotency_conflict", "原撤回记录无法核对。", 409)
            item["already_recorded"] = True
            return _public(item), 200

        if current.get("status") != "active" or current.get("participant_status") == "withdrawn":
            raise FeedbackLedgerError("state_conflict", "该评价已不是当前有效版本。", status=409)

        timestamp = now_iso()
        risk_result = {}
        replacement_id = None
        to_status = "withdrawn"
        if action == "withdraw":
            changed = conn.execute(
                """UPDATE feedback_ledger
                   SET status = 'withdrawn', participant_status = 'withdrawn', withdrawn_at = ?, updated_at = ?
                   WHERE id = ? AND user_id = ? AND status = 'active' AND participant_status != 'withdrawn'""",
                (timestamp, timestamp, entry_id, user_id),
            )
        else:
            changed = conn.execute(
                """UPDATE feedback_ledger SET status = 'superseded', participant_status = 'corrected', updated_at = ?
                   WHERE id = ? AND user_id = ? AND status = 'active' AND participant_status != 'withdrawn'""",
                (timestamp, entry_id, user_id),
            )
        if changed.rowcount != 1:
            raise FeedbackLedgerError("state_conflict", "该评价已不是当前有效版本。", status=409)
        if action == "correct":
            # The action owns the unique receipt. Do not reserve a second
            # user-controlled key in the unrelated new-rating namespace.
            replacement_id = _insert_feedback_entry(conn, user_id, values, idempotency_key="", supersedes_id=entry_id)
            risk_result = screen_text(conn, user_id, "feedback_ledger", replacement_id, values.get("reason_text"))
            to_status = "corrected"

        action_id = new_id("feedback-action")
        conn.execute(
            """
            INSERT INTO feedback_ledger_actions (
                id, entry_id, user_id, action, from_status, to_status,
                replacement_entry_id, idempotency_key, created_at
            ) VALUES (?, ?, ?, ?, 'active', ?, ?, ?, ?)
            """,
            (action_id, entry_id, user_id, action, to_status, replacement_id, idempotency_key, timestamp),
        )
        write_audit_log(
            conn,
            f"participant_feedback_{action}",
            user_id,
            "feedback_ledger",
            entry_id,
            {"action_id": action_id, "replacement_entry_id": replacement_id, "participant_status": to_status},
        )
        item = _owned_entry(conn, user_id, replacement_id or entry_id)
        conn.commit()
    result = _public(item)
    if risk_result.get("risk_level") == "high":
        result["safe_response"] = risk_result.get("safe_response")
    return result, 200


def list_feedback_entries(user_id: str, source_type: str = "", source_id: str = "") -> list[dict]:
    where = ["user_id = ?"]
    params: list = [user_id]
    if source_type:
        where.append("source_type = ?")
        params.append(source_type)
    if source_id:
        where.append("source_id = ?")
        params.append(source_id)
    with get_connection() as conn:
        rows = conn.execute(
            f"SELECT * FROM feedback_ledger WHERE {' AND '.join(where)} ORDER BY created_at DESC",
            params,
        ).fetchall()
    return [_public(item) for item in rows_to_dicts(rows)]


def researcher_feedback_summary(actor: dict, user_id: str = "", *, feedback_id: str = "") -> dict:
    _assert_formal_staff(actor)
    if not user_id and not feedback_id:
        raise FeedbackLedgerError("validation_error", "请指定参与者 user_id 或反馈 feedback_id。")
    with get_connection() as conn:
        if feedback_id:
            user_id = _feedback_owner(conn, feedback_id)
        _require_access(conn, actor, user_id)
        rows = rows_to_dicts(
            conn.execute(
                """SELECT source_type, evaluation, review_status FROM feedback_ledger
                   WHERE user_id = ? AND status = 'active' AND participant_status != 'withdrawn'""",
                (user_id,),
            ).fetchall()
        )
        legacy_checkins = rows_to_dicts(
            conn.execute(
                """
                SELECT helpfulness_rating AS evaluation, COUNT(*) AS count
                FROM checkins WHERE user_id = ? AND helpfulness_rating IS NOT NULL
                GROUP BY helpfulness_rating
                """,
                (user_id,),
            ).fetchall()
        )
        legacy_hypotheses = rows_to_dicts(
            conn.execute(
                """
                SELECT response AS evaluation, COUNT(*) AS count
                FROM relationship_hypothesis_feedback WHERE user_id = ?
                GROUP BY response
                """,
                (user_id,),
            ).fetchall()
        )
        write_audit_log(conn, "feedback_ledger_summary_viewed", actor["id"], "participant", user_id,
                        {"total_active_count": len(rows)}, pseudonymize_target=True)
        conn.commit()

    evaluation_counts = {value: 0 for value in sorted(EVALUATIONS)}
    source_counts: dict[str, int] = {}
    pending_review_count = 0
    for row in rows:
        evaluation_counts[row["evaluation"]] = evaluation_counts.get(row["evaluation"], 0) + 1
        source_counts[row["source_type"]] = source_counts.get(row["source_type"], 0) + 1
        if row["review_status"] == "pending_review":
            pending_review_count += 1
    return {
        "user_id": user_id,
        "anonymous_id": f"anon_{anonymized_digest(user_id)[:10]}",
        "total_active_count": len(rows),
        "evaluation_counts": evaluation_counts,
        "source_counts": source_counts,
        "pending_review_count": pending_review_count,
        "legacy_sources": {
            "checkins": legacy_checkins,
            "relationship_hypotheses": legacy_hypotheses,
        },
        "boundary_notice": "摘要只用于共同修订反馈与练习建议，不用于诊断或风险推断。",
    }


def _assert_formal_staff(actor: dict) -> None:
    if (actor.get("role") not in {"researcher", "supervisor", "admin"}
            or actor.get("showcase_access") or actor.get("showcase_full_access")
            or actor.get("original_role", actor["role"]) != actor["role"] or actor.get("legacy_auth")):
        raise FeedbackLedgerError("forbidden", "仅限正式研究人员使用。", 403)


def _require_access(conn, actor: dict, user_id: str) -> None:
    if not has_staff_record_access(conn, actor, user_id, require_research_consent=True):
        raise FeedbackLedgerError("forbidden", "无权查看该参与者的反馈。", 403)


def _feedback_owner(conn, feedback_id: str) -> str:
    source = conn.execute("SELECT user_id FROM feedback_results WHERE id = ?", (feedback_id,)).fetchone()
    if source is None:
        raise FeedbackLedgerError("not_found", "没有找到该反馈。", 404)
    return source["user_id"]


def _reviewable(entry: dict) -> bool:
    return (
        entry.get("status") == "active" and entry.get("participant_status") != "withdrawn"
        and entry.get("evaluation") == "uncomfortable" and entry.get("review_status") == "pending_review"
    )


def _review_record(conn, actor: dict, entry: dict) -> dict | None:
    row = conn.execute(
        """SELECT id FROM research_work_items WHERE queue_type = 'feedback_review'
           AND source_type = 'feedback_ledger' AND source_id = ? AND user_id = ?""",
        (entry["id"], entry["user_id"]),
    ).fetchone()
    if not row:
        return None
    try:
        detail = get_work_item_detail(conn, row["id"], actor)
    except WorkItemError as exc:
        raise FeedbackLedgerError(exc.code, str(exc), exc.status) from exc
    return {
        **detail["work_item"], "work_item_id": row["id"],
        "notes": [note for note in detail["notes"] if note["note_type"] == "handling"],
        "actions": detail["actions"],
    }


def feedback_detail(actor: dict, feedback_id: str) -> dict:
    _assert_formal_staff(actor)
    with get_connection() as conn:
        user_id = _feedback_owner(conn, feedback_id)
        _require_access(conn, actor, user_id)
        feedback = row_to_dict(conn.execute(
            """SELECT f.*, u.nickname AS participant_nickname
               FROM feedback_results f JOIN users u ON u.id = f.user_id
               WHERE f.id = ? AND f.user_id = ?""", (feedback_id, user_id),
        ).fetchone())
        if not feedback:
            raise FeedbackLedgerError("not_found", "没有找到该反馈。", 404)
        feedback["anonymous_id"] = f"anon_{anonymized_digest(user_id)[:10]}"
        for field in ("tags", "recommended_card_ids"):
            values = json_loads(feedback.pop(field + "_json"), [])
            feedback[field] = values if isinstance(values, list) else []
        diary = None
        if feedback.get("diary_id"):
            diary = decrypt_diary_fields(conn.execute(
                """SELECT id, event_time, scene, event_description, parent_emotion, parent_emotion_intensity,
                          child_emotion, child_emotion_intensity, automatic_thought, body_sensation, behavior,
                          raw_text, created_at, updated_at FROM emotion_diaries WHERE id = ? AND user_id = ?""",
                (feedback["diary_id"], user_id),
            ).fetchone())
        feedback["diary_scene"] = diary["scene"] if diary else ""
        history = []
        for row in conn.execute(
            """SELECT * FROM feedback_ledger WHERE user_id = ? AND source_type = 'instant_feedback'
               AND source_id = ? ORDER BY created_at DESC, id DESC""", (user_id, feedback_id),
        ).fetchall():
            item = _public(dict(row))
            item["reason_redacted"] = item["status"] == "withdrawn" or item["participant_status"] == "withdrawn"
            if item["reason_redacted"]:
                item["reason_text"] = None
            history.append(item)
        active = next((i for i in history if i["status"] == "active" and not i["reason_redacted"]), None)
        record = _review_record(conn, actor, active) if active else None
        enabled = bool(current_app.config.get("RESEARCH_OPERATIONS_WRITE_ENABLED", False))
        write_audit_log(conn, "feedback_detail_viewed", actor["id"], "feedback_results", feedback_id,
                        {"has_diary": diary is not None, "evaluation_count": len(history)})
        conn.commit()
    return {
        "feedback": feedback, "diary": diary, "active_evaluation": active,
        "evaluation_history": history, "review_record": record,
        "operations_write_enabled": enabled, "can_review": enabled and _reviewable(active or {}),
        "boundary_notice": "不适反馈仅用于人工复核与改进支持，不用于诊断或风险推断。处理备注仅供内部使用。",
    }


def _review_payload(payload: dict, key: str) -> tuple[str, str, str, str | None]:
    if not isinstance(payload, dict):
        raise FeedbackLedgerError("validation_error", "请求正文必须为 JSON 对象。")
    key = key or payload.get("idempotency_key")
    if not isinstance(key, str) or not 1 <= len(key.strip()) <= 120:
        raise FeedbackLedgerError("validation_error", "请提供 1 至 120 字符的幂等键。")
    action = payload.get("review_action")
    if action not in ("mark_reviewed", "escalate_supervision"):
        raise FeedbackLedgerError("validation_error", "请选择标记已复核或升级督导。")
    note = payload.get("note")
    if not isinstance(note, str) or not 1 <= len(note.strip()) <= 1000:
        raise FeedbackLedgerError("validation_error", "处理备注须为 1 至 1000 字。")
    target = payload.get("assignee_id")
    if target is not None:
        if action != "escalate_supervision" or not isinstance(target, str) or not target.strip():
            raise FeedbackLedgerError("validation_error", "仅升级督导可指定有效的处理人。")
        target = target.strip()
    return key.strip(), action, note.strip(), target


def _matches_legacy_review(conn, item, actor_id, recorded, when, to_status, note, target) -> bool:
    # Earlier receipts stored only note length and the resulting version. A
    # handling note may have been erased; an assignee may since have changed.
    if recorded.get("note_length") != len(note):
        return False
    if recorded["review_action"] == "escalate_supervision":
        if to_status != ("claimed" if target else "waiting"):
            return False
        if target and (recorded.get("version") != item["version"] or item["assignee_id"] != target):
            return False
    elif to_status != "completed":
        return False
    notes = conn.execute(
        """SELECT content FROM research_work_item_notes
           WHERE work_item_id = ? AND actor_id = ? AND created_at = ? AND note_type = 'handling' LIMIT 2""",
        (item["id"], actor_id, when),
    ).fetchall()
    return len(notes) == 1 and notes[0]["content"] == note


def _review_update(
    conn, actor: dict, entry: dict, action: str, note: str, key: str, target: str | None, digest: str,
) -> dict:
    uid = entry["user_id"]
    scope, params = staff_record_scope_clause(actor, "research_work_items.user_id", require_research_consent=True)
    if target:
        recipient = row_to_dict(conn.execute("SELECT id, role, status FROM users WHERE id = ?", (target,)).fetchone())
        if not recipient or recipient["status"] != "active" or recipient["role"] not in {"supervisor", "admin"}:
            raise FeedbackLedgerError("validation_error", "请选择有效的督导或管理员。")
        _require_access(conn, recipient, uid)
        target_scope, target_args = staff_record_scope_clause(recipient, "research_work_items.user_id")
        scope += f""" AND ({target_scope}) AND EXISTS (
            SELECT 1 FROM users r WHERE r.id = ? AND r.role = ? AND r.status = 'active')"""
        params.extend([*target_args, target, recipient["role"]])

    item = ensure_work_item(conn, "feedback_review", "feedback_ledger", entry)
    if not item or item["user_id"] != uid:
        raise FeedbackLedgerError("state_conflict", "复核工单与反馈不一致。", 409)
    now = now_iso()
    completed = action == "mark_reviewed"
    if completed:
        updated = conn.execute(
            """UPDATE feedback_ledger SET review_status = 'reviewed', updated_at = ?
               WHERE id = ? AND user_id = ? AND status = 'active' AND participant_status != 'withdrawn'
               AND evaluation = 'uncomfortable' AND review_status = 'pending_review'""", (now, entry["id"], uid),
        )
        if updated.rowcount != 1:
            raise FeedbackLedgerError("state_conflict", "该评价已不是待复核状态。", 409)
    status = "completed" if completed else ("claimed" if target else "waiting")
    assignee_id = actor["id"] if completed else target
    resolution = "feedback_reviewed" if completed else "escalated_to_supervision"
    cursor = conn.execute(
        f"""UPDATE research_work_items SET priority = ?, status = ?, resolution_code = ?, assignee_id = ?,
            lease_expires_at = ?, closed_at = NULL, version = version + 1, last_action_at = ?, updated_at = ?
            WHERE id = ? AND version = ? AND user_id = ? AND ({scope})""",
        (item["priority"] if completed else "urgent", status, resolution, assignee_id,
         _iso_after(LEASE_MINUTES) if target else None, now, now, item["id"], item["version"], uid, *params),
    )
    if cursor.rowcount != 1:
        raise FeedbackLedgerError("state_conflict", "工单或授权已变化，请刷新后重试。", 409)
    conn.execute(
        """INSERT INTO research_work_item_notes (id, work_item_id, actor_id, actor_role, note_type, content, created_at)
           VALUES (?, ?, ?, ?, 'handling', ?, ?)""",
        (new_id("work_note"), item["id"], actor["id"], actor["role"], note, now),
    )
    metadata = {"review_action": action, "version": item["version"] + 1,
                "resolution_code": resolution, "note_length": len(note)}
    conn.execute(
        """INSERT INTO research_work_item_actions
           (id, work_item_id, actor_id, actor_role, action, from_status, to_status, metadata_json, idempotency_key, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
        (new_id("work_action"), item["id"], actor["id"], actor["role"], "complete" if completed else action,
         item["status"], status, json_dumps({**metadata, "request_hash": digest}), key, now),
    )
    write_audit_log(conn, "feedback_review_processed", actor["id"], "feedback_ledger", entry["id"], metadata)
    return row_to_dict(conn.execute("SELECT * FROM research_work_items WHERE id = ?", (item["id"],)).fetchone())


def review_feedback_entry(actor: dict, entry_id: str, payload: dict, key: str = "") -> dict:
    _assert_formal_staff(actor)
    if not current_app.config.get("RESEARCH_OPERATIONS_WRITE_ENABLED", False):
        raise FeedbackLedgerError("operations_write_disabled", "研究运营写操作尚未启用。", 503)
    key, action, note, target = _review_payload(payload, key)
    try:
        digest = canonical_request_hash(
            actor_id=actor["id"], endpoint="feedback_ledger_review", version="v1",
            payload={"entry_id": entry_id, "review_action": action, "note": note, "assignee_id": target},
        )
    except (IdempotencyValidationError, UnicodeError) as exc:
        raise FeedbackLedgerError("validation_error", "复核内容过长或编码无效。") from exc
    with get_connection() as conn:
        # Serialize per actor across both work-item endpoints, then lock the source.
        mysql = getattr(conn, "provider", None) == "mysql"
        lock = " FOR UPDATE" if mysql else ""
        if not mysql:
            conn.execute("BEGIN IMMEDIATE")
        staff = conn.execute("SELECT role, status FROM users WHERE id = ?" + lock, (actor["id"],)).fetchone()
        if not staff or staff["status"] != "active" or staff["role"] != actor["role"]:
            raise FeedbackLedgerError("forbidden", "当前账号已无处理权限。", 403)
        entry = row_to_dict(conn.execute(
            """SELECT id, user_id, status, participant_status, evaluation, review_status, created_at
               FROM feedback_ledger WHERE id = ?""" + lock, (entry_id,),
        ).fetchone())
        if not entry:
            raise FeedbackLedgerError("not_found", "没有找到该评价。", 404)
        _require_access(conn, actor, entry["user_id"])
        previous = conn.execute(
            """SELECT a.metadata_json, a.created_at AS acted_at, a.to_status, w.* FROM research_work_item_actions a
               JOIN research_work_items w ON w.id = a.work_item_id
               WHERE a.actor_id = ? AND a.idempotency_key = ?""", (actor["id"], key),
        ).fetchone()
        if previous:
            item = dict(previous)
            when, to_status = item.pop("acted_at"), item.pop("to_status")
            try:
                recorded = json_loads(item.pop("metadata_json"), {})
            except (TypeError, ValueError, RecursionError):
                recorded = None
            if (item["queue_type"] != "feedback_review" or item["source_type"] != "feedback_ledger"
                    or item["source_id"] != entry_id or item["user_id"] != entry["user_id"]
                    or not isinstance(recorded, dict) or recorded.get("review_action") != action):
                raise FeedbackLedgerError("idempotency_conflict", "该幂等键已用于其他记录或操作。", 409)
            if "request_hash" in recorded:
                matches = recorded["request_hash"] == digest
            else:
                matches = _matches_legacy_review(conn, item, actor["id"], recorded, when, to_status, note, target)
            if not matches:
                raise FeedbackLedgerError("idempotency_conflict", "原复核内容不同或无法核对，请刷新查看处理记录。", 409)
        else:
            if not _reviewable(entry):
                raise FeedbackLedgerError("state_conflict", "该评价已不是待复核状态。", 409)
            item = _review_update(conn, actor, entry, action, note, key, target, digest)
            if action == "mark_reviewed":
                entry["review_status"] = "reviewed"
        conn.commit()
    return {
        "entry_id": entry_id, "review_action": action, "review_status": entry["review_status"],
        "work_item": item, "already_processed": previous is not None,
    }
