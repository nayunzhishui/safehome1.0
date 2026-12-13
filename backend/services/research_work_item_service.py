"""Persistent, role-scoped operational work items for researcher workflows."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone

from database import json_dumps, json_loads, list_database_columns, new_id, now_iso, row_to_dict, write_audit_log
from services.idempotency_service import IdempotencyValidationError, canonical_request_hash
from services.research_access_service import (
    has_participant_scope, has_staff_record_access, participant_scope_clause, sees_all_participants,
    no_current_research_refusal, staff_record_scope_clause,
)


LEASE_MINUTES = 15
WORK_ITEM_STATUSES = {"open", "claimed", "processing", "waiting", "completed", "closed", "dead_letter"}
PRIORITIES = {"routine", "attention", "urgent"}
PRIVILEGED_QUEUES = {"privacy_request", "risk_review", "supervision"}
RESEARCH_QUEUES = {"stage_feedback", "feedback_review"}
ITEM_COLUMNS = (
    "id, queue_type, source_type, source_id, user_id, priority, status, assignee_id, "
    "lease_expires_at, due_at, version, resolution_code, closed_at, last_action_at, created_at, updated_at"
)


def research_authorized_column(column: str) -> str:
    """Exclude deleted users and explicit withdrawals, preserving historical opt-out scope."""
    return f"""({no_current_research_refusal(column)} AND NOT EXISTS (
        SELECT 1 FROM users removed WHERE removed.id = {column} AND removed.status = 'deleted'
    ))"""


def work_item_scope(actor: dict) -> tuple[str, list[str]]:
    scope, params = participant_scope_clause(actor, "w.user_id")
    if actor.get("role") not in {"supervisor", "admin"}:
        scope += " AND w.queue_type NOT IN ('privacy_request', 'risk_review', 'supervision')"
    return (
        f"({scope}) AND (w.queue_type NOT IN ('stage_feedback', 'feedback_review') "
        f"OR {research_authorized_column('w.user_id')})",
        params,
    )


class WorkItemError(RuntimeError):
    def __init__(self, code: str, message: str, status: int = 400) -> None:
        super().__init__(message)
        self.code = code
        self.status = status


def _iso_after(minutes: int) -> str:
    return (datetime.now(timezone.utc) + timedelta(minutes=minutes)).isoformat()


def _priority_for(queue_type: str, source: dict) -> str:
    if queue_type == "risk_review" and source.get("risk_level") == "high":
        return "urgent"
    if queue_type in {"risk_review", "feedback_review", "notification_failed"}:
        return "attention"
    return "routine"


def ensure_work_items(conn, queue_type: str, source_type: str, sources: list[dict]) -> None:
    """Bound the number of SQL parameters, never overwrite a concurrently claimed shell."""
    timestamp = now_iso()
    conflict = (
        "ON DUPLICATE KEY UPDATE id = id" if getattr(conn, "provider", None) == "mysql"
        else "ON CONFLICT(queue_type, source_type, source_id) DO NOTHING"
    )
    for start in range(0, len(sources), 90):
        batch = sources[start:start + 90]
        values = ", ".join(["(?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"] * len(batch))
        params = []
        for source in batch:
            dead_letter = queue_type == "notification_failed" and source.get("dead_lettered_at")
            params.extend((
                new_id("work_item"), queue_type, source_type, source["id"], source["user_id"],
                _priority_for(queue_type, source), "dead_letter" if dead_letter else "open",
                source.get("due_at") or source.get("scheduled_for"), source.get("created_at") or timestamp,
                timestamp,
            ))
        conn.execute(
            f"""INSERT INTO research_work_items
                (id, queue_type, source_type, source_id, user_id, priority, status, due_at, created_at, updated_at)
                VALUES {values} {conflict}""",
            tuple(params),
        )


def ensure_work_item(conn, queue_type: str, source_type: str, source: dict) -> dict:
    ensure_work_items(conn, queue_type, source_type, [source])
    # Read the current upserted version even when the MySQL snapshot predates it.
    lock = " FOR UPDATE" if getattr(conn, "provider", None) == "mysql" else ""
    return row_to_dict(conn.execute(
        f"SELECT {ITEM_COLUMNS} FROM research_work_items WHERE queue_type = ? AND source_type = ? AND source_id = ?{lock}",
        (queue_type, source_type, source["id"]),
    ).fetchone()) or {}


def _load_accessible(conn, work_item_id: str, actor: dict) -> dict:
    role = actor.get("role")
    if role not in {"researcher", "supervisor", "admin"} or actor.get("original_role", role) != role:
        raise WorkItemError("forbidden", "当前角色不能处理研究运营工作项。", 403)
    item = row_to_dict(conn.execute(
        f"SELECT {ITEM_COLUMNS} FROM research_work_items WHERE id = ?", (work_item_id,),
    ).fetchone())
    if not item:
        raise WorkItemError("not_found", "没有找到该工作项。", 404)
    if item["queue_type"] in PRIVILEGED_QUEUES and role not in {"supervisor", "admin"}:
        raise WorkItemError("forbidden", "该工作项仅限督导或管理员访问。", 403)
    if item["queue_type"] == "feedback_review" and not has_staff_record_access(conn, actor, item["user_id"]):
        raise WorkItemError("forbidden", "当前人员无权处理此反馈。", 403)
    if role != "admin" and not has_participant_scope(conn, actor, item["user_id"]):
        raise WorkItemError("forbidden", "该工作项不在你的参与者范围内。", 403)
    if item["queue_type"] in RESEARCH_QUEUES and not conn.execute(
        f"SELECT 1 FROM research_work_items w WHERE w.id = ? AND {research_authorized_column('w.user_id')}",
        (work_item_id,),
    ).fetchone():
        raise WorkItemError("forbidden", "该参与者的研究授权已撤回。", 403)
    return item


def _require_active_source(conn, item: dict):
    """Use the queue's live eligibility rule even before its next reconciliation."""
    from services.research_queue_service import QUEUE_CONFIG

    config = QUEUE_CONFIG.get(item["queue_type"])
    if not config or config["table"] != item["source_type"]:
        raise WorkItemError("invalid_work_item_transition", "来源记录类型不匹配，请刷新工作台。", 409)
    fields = "id"
    if item["queue_type"] == "notification_failed":
        fields += ", retry_category, error_code, attempt_count, max_attempts, dead_lettered_at"
    # Same lock order as a human feedback review: source before work item.
    lock = " FOR UPDATE" if getattr(conn, "provider", None) == "mysql" else ""
    source = conn.execute(
        f"SELECT {fields} FROM {config['table']} WHERE id = ? AND user_id = ? AND ({config['where']}){lock}",
        (item["source_id"], item["user_id"]),
    ).fetchone()
    if source is None:
        raise WorkItemError(
            "invalid_work_item_transition", "来源记录已结束或不再需要处理，请刷新工作台。", 409
        )
    return source


def perform_work_item_action(
    conn,
    work_item_id: str,
    actor: dict,
    *,
    action: str,
    expected_version: int,
    idempotency_key: str,
    payload: dict | None = None,
) -> dict:
    payload = payload or {}
    if not idempotency_key or len(idempotency_key) > 120:
        raise WorkItemError("validation_error", "请提供不超过120字符的幂等键。", 400)
    # Match the workbench's retry identity without copying notes or message bodies
    # into the action history. Old actions remain readable without backfilling.
    fields = ("note", "assignee_id", "resolution_code", "title", "body")
    if any(payload.get(key) is not None and not isinstance(payload[key], str) for key in fields):
        raise WorkItemError("validation_error", "处置说明、消息和操作标识必须为文本。", 400)
    normalized = {key: (payload.get(key) or "").strip() for key in fields}
    try:
        digest = canonical_request_hash(
            actor_id=actor["id"], endpoint="research_work_item_action", version="v1",
            payload={"id": work_item_id, "version": expected_version, "action": action, **normalized},
        )
    except (IdempotencyValidationError, UnicodeError) as exc:
        raise WorkItemError("validation_error", "工作项内容过长或编码无效。", 400) from exc

    # Serialize concurrent requests by actor before reading replay state.
    if getattr(conn, "provider", None) == "mysql":
        conn.execute("SELECT id FROM users WHERE id = ? FOR UPDATE", (actor["id"],)).fetchone()
    elif not conn.in_transaction:
        conn.execute("BEGIN IMMEDIATE")
    previous = conn.execute(
        "SELECT work_item_id, action, metadata_json FROM research_work_item_actions "
        "WHERE actor_id = ? AND idempotency_key = ?",
        (actor["id"], idempotency_key),
    ).fetchone()
    if previous:
        if previous["work_item_id"] != work_item_id or previous["action"] != action:
            raise WorkItemError("idempotency_conflict", "该幂等键已用于其他工作项或操作。", 409)
        replay = _load_accessible(conn, work_item_id, actor)
        try:
            receipt = json_loads(previous["metadata_json"], {})
        except (ValueError, TypeError) as exc:
            raise WorkItemError("work_item_conflict", "历史操作回执不可用，请刷新核对。", 409) from exc
        if not isinstance(receipt, dict) or receipt.get("request_hash", digest) != digest:
            raise WorkItemError("idempotency_conflict", "该幂等键已用于不同版本或内容的操作。", 409)
        result = {"work_item": replay, "already_processed": True}
        if action == "send_participant_message" and receipt.get("message_id"):
            result["message_id"] = receipt["message_id"]
        return result

    item = _load_accessible(conn, work_item_id, actor)
    if int(item.get("version") or 0) != expected_version:
        raise WorkItemError("work_item_conflict", "工作项已被其他处理人更新，请刷新后重试。", 409)
    # History may be annotated or closed after the original record is gone;
    # active operations, including messages and retries, need a live source.
    if action not in {"close", "add_note"}:
        if action != "reopen" and item["status"] in {"completed", "closed"}:
            raise WorkItemError("invalid_work_item_transition", "工作项已结束，请先核对来源并重新打开。", 409)
        source = _require_active_source(conn, item)
    now = now_iso()
    role = str(actor.get("role") or "")
    privileged = role in {"supervisor", "admin"}
    old_status = str(item["status"])
    new_status = old_status
    assignee_id = item.get("assignee_id")
    lease_expires_at = item.get("lease_expires_at")
    resolution_code = item.get("resolution_code")
    closed_at = item.get("closed_at")
    note_type = None
    note_content = ""
    message_id = None
    metadata: dict = {"request_hash": digest}

    if action == "claim":
        if assignee_id and lease_expires_at and str(lease_expires_at) > now and assignee_id != actor["id"]:
            raise WorkItemError("work_item_claimed", "该工作项已由其他处理人领取。", 409)
        if old_status in {"completed", "closed", "dead_letter"}:
            raise WorkItemError("invalid_work_item_transition", "当前状态不能领取。", 409)
        new_status = "claimed"
        assignee_id = actor["id"]
        lease_expires_at = _iso_after(LEASE_MINUTES)
    elif action == "renew":
        if assignee_id != actor["id"] and not privileged:
            raise WorkItemError("forbidden", "只能续租自己领取的工作项。", 403)
        if old_status not in {"claimed", "processing", "waiting"}:
            raise WorkItemError("invalid_work_item_transition", "当前状态不能续租。", 409)
        assignee_id = assignee_id or actor["id"]
        lease_expires_at = _iso_after(LEASE_MINUTES)
    elif action == "return":
        if assignee_id != actor["id"] and not privileged:
            raise WorkItemError("forbidden", "只能退回自己领取的工作项。", 403)
        if old_status not in {"claimed", "processing", "waiting"}:
            raise WorkItemError("invalid_work_item_transition", "当前状态不能退回。", 409)
        new_status = "open"
        assignee_id = None
        lease_expires_at = None
    elif action == "transfer":
        if not privileged:
            raise WorkItemError("forbidden", "转交工作项需要督导或管理员权限。", 403)
        target = str(payload.get("assignee_id") or "").strip()
        target_row = conn.execute("SELECT id, role, status FROM users WHERE id = ?", (target,)).fetchone()
        if not target_row or target_row["status"] != "active" or target_row["role"] not in {"researcher", "supervisor", "admin"}:
            raise WorkItemError("validation_error", "请选择有效的研究处理人员。", 400)
        if item["queue_type"] in PRIVILEGED_QUEUES and target_row["role"] == "researcher":
            raise WorkItemError("forbidden", "该工作项只能转交给督导或管理员。", 403)
        if old_status in {"completed", "closed"}:
            raise WorkItemError("invalid_work_item_transition", "已完成或已关闭的工作项不能转交。", 409)
        if target_row["role"] in {"researcher", "supervisor"}:
            if not has_participant_scope(conn, dict(target_row), item["user_id"]):
                raise WorkItemError("forbidden", "目标研究者未获该参与者授权。", 403)
        new_status = "claimed"
        assignee_id = target
        lease_expires_at = _iso_after(LEASE_MINUTES)
        metadata["transferred_to"] = target
    elif action in {"start_processing", "wait"}:
        if assignee_id != actor["id"] and not privileged:
            raise WorkItemError("forbidden", "请先领取该工作项。", 403)
        if old_status not in {"claimed", "processing", "waiting"}:
            raise WorkItemError("invalid_work_item_transition", "当前状态不能进入处理流程。", 409)
        new_status = "processing" if action == "start_processing" else "waiting"
        lease_expires_at = _iso_after(LEASE_MINUTES)
    elif action == "add_note":
        if assignee_id != actor["id"] and not privileged:
            raise WorkItemError("forbidden", "请先领取该工作项再补充说明。", 403)
        note_content = str(payload.get("note") or "").strip()
        if not note_content or len(note_content) > 2000:
            raise WorkItemError("validation_error", "内部备注需为1至2000个字符。", 400)
        note_type = "internal"
    elif action == "send_participant_message":
        if item["queue_type"] not in {"stage_feedback", "supervision", "feedback_review"}:
            raise WorkItemError("invalid_work_item_transition", "该队列不能直接发送参与者消息。", 409)
        if assignee_id != actor["id"] and not privileged:
            raise WorkItemError("forbidden", "请先领取该工作项再发送消息。", 403)
        title = str(payload.get("title") or "").strip()
        body = str(payload.get("body") or "").strip()
        if not title or len(title) > 60 or not body or len(body) > 2000:
            raise WorkItemError("validation_error", "消息标题需为1至60字，正文需为1至2000字。", 400)
        from services.risk_service import check_text_risk

        risk = check_text_risk([title, body], source="research_work_item_message")
        if risk.get("risk_level") == "high" and not privileged:
            raise WorkItemError("message_requires_supervisor_review", "该消息需先由督导复核。", 409)
        from services.message_service import create_message

        message = create_message(
            conn,
            item["user_id"],
            title,
            body,
            "researcher_message",
            "research_work_item",
            work_item_id,
            sender_id=str(actor["id"]),
            sender_role=role,
            idempotency_key=idempotency_key,
        )
        message_id = message["id"]
        metadata["message_id"] = message_id
        metadata["risk_level"] = risk.get("risk_level")
    elif action in {"retry_notification", "recover_notification"}:
        if not privileged:
            raise WorkItemError("forbidden", "通知恢复需要督导或管理员权限。", 403)
        if item["queue_type"] != "notification_failed":
            raise WorkItemError("invalid_work_item_transition", "该动作只适用于通知失败工作项。", 409)
        delivery = source
        from services.notification_service import delivery_retry_category

        category = delivery_retry_category(delivery)
        if category != "retryable":
            code, message = {
                "reauthorization_required": ("notification_reauthorization_required", "需要参与者重新授权，不能自动重试。"),
                "template_error": ("notification_template_error", "订阅模板配置错误，请先核对配置。"),
                "permanent_failure": ("notification_permanent_failure", "该失败不能直接恢复投递，请核对原始回执。"),
            }.get(category, ("notification_retry_unknown", "投递状态不明确，请先核对原始回执。"))
            raise WorkItemError(code, message, 409)
        if action == "retry_notification":
            if delivery["dead_lettered_at"] or int(delivery["attempt_count"] or 0) >= int(delivery["max_attempts"] or 3):
                raise WorkItemError("notification_dead_letter", "重试次数已用尽，请执行人工恢复。", 409)
            conn.execute(
                """
                UPDATE notification_deliveries
                SET retry_category = 'retryable', next_attempt_at = ?, updated_at = ?
                WHERE id = ?
                """,
                (now, now, item["source_id"]),
            )
        else:
            if not delivery["dead_lettered_at"] and int(delivery["attempt_count"] or 0) < int(delivery["max_attempts"] or 3):
                raise WorkItemError("invalid_work_item_transition", "该通知尚未进入死信，无需人工恢复。", 409)
            note_content = str(payload.get("note") or "").strip()
            if not note_content or len(note_content) > 2000:
                raise WorkItemError("validation_error", "人工恢复时需填写1至2000字说明。", 400)
            note_type = "handling"
            conn.execute(
                """
                UPDATE notification_deliveries
                SET status = 'failed', attempt_count = 0, retry_category = 'retryable',
                    next_attempt_at = ?, dead_lettered_at = NULL, updated_at = ?
                WHERE id = ?
                """,
                (now, now, item["source_id"]),
            )
        new_status = "open"
        assignee_id = None
        lease_expires_at = None
        resolution_code = None
        closed_at = None
        metadata["retry_category"] = "retryable"
    elif action == "complete":
        if item["queue_type"] == "privacy_request":
            raise WorkItemError(
                "invalid_work_item_transition",
                "隐私申请需在隐私申请处理台完成受控核验与执行，不能直接将工单标记完成。",
                409,
            )
        if item["queue_type"] == "risk_review":
            raise WorkItemError(
                "invalid_work_item_transition",
                "风险安全复核需在人工复核工作台完成正式结论登记，不能直接将工单标记完成。",
                409,
            )
        if assignee_id != actor["id"] and not privileged:
            raise WorkItemError("forbidden", "只能完成自己领取的工作项。", 403)
        if old_status not in {"claimed", "processing", "waiting"}:
            raise WorkItemError("invalid_work_item_transition", "当前状态不能标记完成。", 409)
        resolution_code = str(payload.get("resolution_code") or "").strip()
        if not resolution_code or len(resolution_code) > 80:
            raise WorkItemError("validation_error", "完成工作项时需填写有效的处理结果代码。", 400)
        new_status = "completed"
        lease_expires_at = None
        note_content = str(payload.get("note") or "").strip()
        if len(note_content) > 2000:
            raise WorkItemError("validation_error", "处理说明不能超过2000个字符。", 400)
        note_type = "handling" if note_content else None
        metadata["resolution_code"] = resolution_code
    elif action == "close":
        if not privileged:
            raise WorkItemError("forbidden", "关闭工作项需要督导或管理员权限。", 403)
        if old_status != "completed":
            raise WorkItemError("invalid_work_item_transition", "只有已完成工作项可以关闭。", 409)
        resolution_code = str(payload.get("resolution_code") or resolution_code or "").strip()
        if not resolution_code or len(resolution_code) > 80:
            raise WorkItemError("validation_error", "关闭工作项时需填写关闭原因代码。", 400)
        new_status = "closed"
        closed_at = now
        assignee_id = None
        lease_expires_at = None
        note_content = str(payload.get("note") or "").strip()
        if len(note_content) > 2000:
            raise WorkItemError("validation_error", "关闭说明不能超过2000个字符。", 400)
        note_type = "handling" if note_content else None
        metadata["resolution_code"] = resolution_code
    elif action == "reopen":
        if not privileged:
            raise WorkItemError("forbidden", "重新打开工作项需要督导或管理员权限。", 403)
        if old_status not in {"completed", "closed"}:
            raise WorkItemError("invalid_work_item_transition", "当前状态不能重新打开。", 409)
        new_status = "open"
        assignee_id = None
        lease_expires_at = None
        resolution_code = None
        closed_at = None
        note_content = str(payload.get("note") or "").strip()
        if not note_content or len(note_content) > 2000:
            raise WorkItemError("validation_error", "重新打开时需填写1至2000字原因。", 400)
        note_type = "handling"
    else:
        raise WorkItemError("unsupported_action", "不支持的工作项动作。", 400)

    # Re-evaluate scope in the compare-and-set itself. A participant or a
    # transfer recipient may have lost authorization since the initial read.
    scope, scope_args = participant_scope_clause(actor, "research_work_items.user_id")
    feedback_review = item["queue_type"] == "feedback_review" and item["source_type"] == "feedback_ledger"
    if feedback_review:
        scope, scope_args = staff_record_scope_clause(actor, "research_work_items.user_id")
    elif item["queue_type"] in RESEARCH_QUEUES:
        scope += f" AND ({research_authorized_column('research_work_items.user_id')})"
    if action == "transfer":
        recipient_scope, recipient_args = participant_scope_clause(dict(target_row), "research_work_items.user_id")
        scope += f""" AND ({recipient_scope}) AND EXISTS (
            SELECT 1 FROM users recipient WHERE recipient.id = ? AND recipient.role = ? AND recipient.status = 'active'
        )"""
        scope_args.extend([*recipient_args, assignee_id, target_row["role"]])
    cursor = conn.execute(
        f"""
        UPDATE research_work_items
        SET status = ?, assignee_id = ?, lease_expires_at = ?, resolution_code = ?,
            closed_at = ?, last_action_at = ?, updated_at = ?, version = version + 1
        WHERE id = ? AND version = ? AND ({scope})
        """,
        (
            new_status, assignee_id, lease_expires_at, resolution_code, closed_at,
            now, now, work_item_id, expected_version, *scope_args,
        ),
    )
    if int(cursor.rowcount or 0) != 1:
        raise WorkItemError("work_item_conflict", "工作项已被其他处理人更新，请刷新后重试。", 409)
    if feedback_review and action == "complete":
        # Only an explicit human completion can mark the evaluation reviewed.
        changed = conn.execute(
            """UPDATE feedback_ledger SET review_status = 'reviewed', updated_at = ?
               WHERE id = ? AND user_id = ? AND review_status = 'pending_review'
                 AND status = 'active' AND participant_status != 'withdrawn' AND evaluation = 'uncomfortable'""",
            (now, item["source_id"], item["user_id"]),
        )
        if changed.rowcount != 1:
            raise WorkItemError("state_conflict", "反馈已撤回或不再需要复核。", 409)
    updated = _load_accessible(conn, work_item_id, actor)
    if note_type:
        conn.execute(
            """
            INSERT INTO research_work_item_notes (id, work_item_id, actor_id, actor_role, note_type, content, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            """,
            (new_id("work_note"), work_item_id, actor["id"], role, note_type, note_content, now),
        )
    conn.execute(
        """
        INSERT INTO research_work_item_actions (
            id, work_item_id, actor_id, actor_role, action, from_status, to_status,
            metadata_json, idempotency_key, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            new_id("work_action"), work_item_id, actor["id"], actor.get("role") or "researcher",
            action, item["status"], updated["status"], json_dumps({**metadata, "version": updated["version"]}),
            idempotency_key, now,
        ),
    )
    write_audit_log(
        conn,
        "research_work_item_action",
        actor["id"],
        "research_work_item",
        work_item_id,
        {"queue_type": item["queue_type"], "action": action, "from_status": item["status"], "to_status": updated["status"]},
    )
    result = {"work_item": updated, "already_processed": False}
    if message_id:
        result["message_id"] = message_id
    return result


def _source_summary(conn, item: dict) -> dict:
    # SQL identifiers come only from the queue adapter allowlist, not persisted values.
    from services.research_queue_service import QUEUE_CONFIG

    config = QUEUE_CONFIG.get(item["queue_type"])
    summary = {"source_type": item["source_type"], "created_at": item["created_at"], "status": None}
    if config and config["table"] == item["source_type"]:
        risk = ", risk_level" if item["queue_type"] in {"supervision", "risk_review"} else ""
        row = conn.execute(
            f"""SELECT created_at, {config['status_column']} AS status{risk}
                FROM {config['table']} WHERE id = ? AND user_id = ?""",
            (item["source_id"], item["user_id"]),
        ).fetchone()
        if row:
            summary.update(dict(row))
    return summary


def get_work_item_detail(conn, work_item_id: str, actor: dict) -> dict:
    item = _load_accessible(conn, work_item_id, actor)
    assignee_label = None
    if item.get("assignee_id"):
        staff = conn.execute("SELECT role FROM users WHERE id = ?", (item["assignee_id"],)).fetchone()
        labels = {"admin": "管理员", "supervisor": "督导", "researcher": "研究员"}
        assignee_label = labels.get(staff["role"] if staff else "", "工作人员")
    notes = [dict(row) for row in conn.execute(
        """
        SELECT id, actor_id, actor_role, note_type, content, created_at
        FROM research_work_item_notes WHERE work_item_id = ? ORDER BY created_at ASC, id ASC
        """,
        (work_item_id,),
    ).fetchall()]
    actions = [dict(row) for row in conn.execute(
        """
        SELECT id, actor_id, actor_role, action, from_status, to_status, created_at
        FROM research_work_item_actions WHERE work_item_id = ? ORDER BY created_at ASC, id ASC
        """,
        (work_item_id,),
    ).fetchall()]
    return {
        "work_item": {**item, "assignee_label": assignee_label},
        "assignee_label": assignee_label,
        "source_summary": _source_summary(conn, item),
        "source": {
            "source_type": item["source_type"],
            "source_id": item["source_id"],
            "user_id": item["user_id"],
            "read_only": True,
        },
        "notes": notes,
        "actions": actions,
        "boundary_notice": "原始参与者内容保持只读；内部备注与参与者可见消息分开保存。",
    }


def get_work_item_metrics(conn, actor: dict, window_days: int = 7) -> dict:
    now = datetime.now(timezone.utc)
    start = (now - timedelta(days=window_days)).isoformat()
    scope, params = work_item_scope(actor)
    status_rows = conn.execute(
        f"SELECT status, COUNT(*) AS count FROM research_work_items w WHERE {scope} GROUP BY status",
        tuple(params),
    ).fetchall()
    totals = {status: 0 for status in sorted(WORK_ITEM_STATUSES)}
    for row in status_rows:
        totals[str(row["status"])] = int(row["count"])
    overdue = conn.execute(
        f"""
        SELECT COUNT(*) AS count FROM research_work_items w
        WHERE {scope} AND status IN ('open', 'claimed', 'processing', 'waiting', 'dead_letter')
          AND due_at IS NOT NULL AND due_at <= ?
        """,
        tuple([*params, now.isoformat()]),
    ).fetchone()["count"]
    expired_leases = conn.execute(
        f"""
        SELECT COUNT(*) AS count FROM research_work_items w
        WHERE {scope} AND status IN ('claimed', 'processing', 'waiting')
          AND lease_expires_at IS NOT NULL AND lease_expires_at <= ?
        """,
        tuple([*params, now.isoformat()]),
    ).fetchone()["count"]
    close_rows = conn.execute(
        f"""
        SELECT COALESCE(resolution_code, 'unspecified') AS resolution_code, COUNT(*) AS count
        FROM research_work_items w WHERE {scope} AND status = 'closed'
        GROUP BY COALESCE(resolution_code, 'unspecified') ORDER BY count DESC, resolution_code ASC
        """,
        tuple(params),
    ).fetchall()
    opened_rows = conn.execute(
        f"""
        SELECT SUBSTR(created_at, 1, 10) AS day, COUNT(*) AS count FROM research_work_items w
        WHERE {scope} AND created_at >= ? GROUP BY SUBSTR(created_at, 1, 10) ORDER BY day ASC
        """,
        tuple([*params, start]),
    ).fetchall()
    closed_rows = conn.execute(
        f"""
        SELECT SUBSTR(closed_at, 1, 10) AS day, COUNT(*) AS count FROM research_work_items w
        WHERE {scope} AND closed_at IS NOT NULL AND closed_at >= ?
        GROUP BY SUBSTR(closed_at, 1, 10) ORDER BY day ASC
        """,
        tuple([*params, start]),
    ).fetchall()
    trend_by_day: dict[str, dict] = {}
    for row in opened_rows:
        trend_by_day[str(row["day"])] = {"day": str(row["day"]), "opened": int(row["count"]), "closed": 0}
    for row in closed_rows:
        trend_by_day.setdefault(str(row["day"]), {"day": str(row["day"]), "opened": 0, "closed": 0})["closed"] = int(row["count"])
    action_scope, action_params = scope, params
    workload_rows = conn.execute(
        f"""
        SELECT a.actor_id, a.actor_role, a.action, COUNT(*) AS count
        FROM research_work_item_actions a
        JOIN research_work_items w ON w.id = a.work_item_id
        WHERE {action_scope} AND a.created_at >= ?
        GROUP BY a.actor_id, a.actor_role, a.action
        ORDER BY a.actor_id, a.action
        """,
        tuple([*action_params, start]),
    ).fetchall()
    return {
        "scope": "all_participants" if sees_all_participants(actor) else "assigned_participants",
        "generated_at": now.isoformat(),
        "window_days": window_days,
        "totals": totals,
        "sla": {"overdue": int(overdue), "expired_leases": int(expired_leases)},
        "close_reasons": [{"resolution_code": str(row["resolution_code"]), "count": int(row["count"])} for row in close_rows],
        "workload": [dict(row) for row in workload_rows],
        "trend": [trend_by_day[key] for key in sorted(trend_by_day)],
        "quality_boundary": "工作量和等待时间只用于安排运营，不用于评价心理支持质量或参与者变化。",
    }


def reconcile_notification_dead_letters(conn, actor: dict) -> int:
    """Reflect exhausted deliveries on existing open shells, never on a live assignment."""
    scope, params = participant_scope_clause(actor, "w.user_id")
    lock = " FOR UPDATE" if getattr(conn, "provider", None) == "mysql" else ""
    rows = conn.execute(
        f"""SELECT w.id FROM notification_deliveries src
            JOIN research_work_items w ON w.source_id = src.id AND w.user_id = src.user_id
            WHERE w.queue_type = 'notification_failed' AND w.source_type = 'notification_deliveries'
              AND w.status = 'open' AND w.assignee_id IS NULL AND ({scope})
              AND src.status = 'failed' AND src.dead_lettered_at IS NOT NULL
            ORDER BY w.id LIMIT 5000{lock}""",
        tuple(params),
    ).fetchall()
    timestamp = now_iso()
    for start in range(0, len(rows), 100):
        ids = [row["id"] for row in rows[start:start + 100]]
        placeholders = ",".join("?" for _ in ids)
        changed = conn.execute(
            f"""UPDATE research_work_items SET status = 'dead_letter', updated_at = ?, version = version + 1
                WHERE status = 'open' AND assignee_id IS NULL AND id IN ({placeholders})""",
            (timestamp, *ids),
        )
        if changed.rowcount != len(ids):
            raise WorkItemError("work_item_conflict", "工作项状态已变化，请刷新重试。", 409)
    if rows:
        # This is a projection of source state, not a recovery by a staff member.
        write_audit_log(conn, "research_notification_dead_letters_reconciled", "system",
                        "research_work_item_queue", "notification_failed", {"count": len(rows)})
    return len(rows)


def complete_active_work_item_for_source(
    conn, *, queue_type: str, source_type: str, source_id: str, user_id: str,
    timestamp: str | None = None,
) -> int:
    """Finish an existing shell within the caller's source transition."""
    return _sync_source_work_item(
        conn, action="complete", queue_type=queue_type, source_type=source_type,
        source_id=source_id, user_id=user_id, timestamp=timestamp,
    )


def release_active_work_item_for_source(
    conn, *, queue_type: str, source_type: str, source_id: str, user_id: str,
    timestamp: str | None = None,
) -> int:
    """Return a live assignment to the pool when the source goes back to pending."""
    return _sync_source_work_item(
        conn, action="return", queue_type=queue_type, source_type=source_type,
        source_id=source_id, user_id=user_id, timestamp=timestamp,
    )


def reopen_work_item_for_source(
    conn, *, queue_type: str, source_type: str, source_id: str, user_id: str,
    timestamp: str | None = None,
) -> int:
    """Reactivate the original shell on appeal; never create a duplicate."""
    return _sync_source_work_item(
        conn, action="reopen", queue_type=queue_type, source_type=source_type,
        source_id=source_id, user_id=user_id, timestamp=timestamp,
    )


_SOURCE_TRANSITIONS = {
    "complete": ({"open", "claimed", "processing", "waiting"}, "completed", "source_resolved"),
    "return": ({"claimed", "processing", "waiting"}, "open", "source_released"),
    "reopen": ({"completed", "closed"}, "open", "source_reopened"),
}


def _sync_source_work_item(
    conn, *, action: str, queue_type: str, source_type: str, source_id: str,
    user_id: str, timestamp: str | None,
) -> int:
    """Source row first, then shell. The caller owns commit/rollback of both and the audit."""
    if not list_database_columns(conn, "research_work_items"):
        return 0
    allowed, next_status, reason = _SOURCE_TRANSITIONS[action]
    lock = " FOR UPDATE" if getattr(conn, "provider", None) == "mysql" else ""
    # UNIQUE(queue_type, source_type, source_id); the owner must still match.
    row = conn.execute(
        f"""SELECT id, status, version, closed_at FROM research_work_items
            WHERE queue_type = ? AND source_type = ? AND source_id = ? AND user_id = ?{lock}""",
        (queue_type, source_type, source_id, user_id),
    ).fetchone()
    if row is None or row["status"] not in allowed:
        return 0
    now = timestamp or now_iso()
    resolution = reason if next_status == "completed" else None
    closed_at = (row["closed_at"] or now) if next_status == "completed" else None
    result = conn.execute(
        """UPDATE research_work_items SET status = ?, assignee_id = NULL,
               lease_expires_at = NULL, resolution_code = ?, closed_at = ?,
               last_action_at = ?, updated_at = ?, version = version + 1
           WHERE id = ? AND status = ? AND version = ? AND user_id = ?
             AND queue_type = ? AND source_type = ? AND source_id = ?""",
        (next_status, resolution, closed_at, now, now, row["id"], row["status"], row["version"],
         user_id, queue_type, source_type, source_id),
    )
    if result.rowcount != 1:
        raise WorkItemError("work_item_conflict", "工作项状态已变化，请刷新重试。", 409)
    conn.execute(
        """INSERT INTO research_work_item_actions (
               id, work_item_id, actor_id, actor_role, action, from_status, to_status,
               metadata_json, idempotency_key, created_at
           ) VALUES (?, ?, 'system', 'system', ?, ?, ?, ?, ?, ?)""",
        (new_id("work_action"), row["id"], action, row["status"], next_status,
         json_dumps({"reason": reason}), f"{reason}:{row['id']}:{row['version']}", now),
    )
    return 1


def reconcile_resolved_work_items(conn, queue_type: str, actor: dict, config: dict) -> int:
    """Reconcile under row locks (SQLite: caller holds the writer transaction)."""
    unresolved = config.get("unresolved_where", config["where"])
    scope, params = work_item_scope(actor)
    lock = " FOR UPDATE" if getattr(conn, "provider", None) == "mysql" else ""
    rows = conn.execute(
        f"""SELECT w.id, w.status, w.version FROM research_work_items w
            WHERE w.queue_type = ? AND w.source_type = ? AND {scope}
              AND w.status IN ('open', 'claimed', 'processing', 'waiting', 'dead_letter')
              AND NOT EXISTS (
                  SELECT 1 FROM {config['table']} src
                  WHERE src.id = w.source_id AND src.user_id = w.user_id AND ({unresolved})
              )
            ORDER BY w.id LIMIT 5000{lock}""",
        (queue_type, config["table"], *params),
    ).fetchall()
    timestamp = now_iso()
    for start in range(0, len(rows), 100):
        batch = rows[start:start + 100]
        ids = [row["id"] for row in batch]
        placeholders = ",".join("?" for _ in ids)
        cursor = conn.execute(
            f"""UPDATE research_work_items
                SET status = 'completed', assignee_id = NULL, lease_expires_at = NULL,
                    resolution_code = 'source_resolved', last_action_at = ?, updated_at = ?, version = version + 1
                WHERE id IN ({placeholders})""",
            (timestamp, timestamp, *ids),
        )
        if cursor.rowcount != len(batch):
            raise WorkItemError("work_item_conflict", "工作项状态已变化，请刷新重试。", 409)
        values = ", ".join(["(?, ?, 'system', 'system', 'complete', ?, 'completed', ?, ?, ?)"] * len(batch))
        action_params = []
        for row in batch:
            action_params.extend((
                new_id("work_action"), row["id"], row["status"], json_dumps({"reason": "source_resolved"}),
                f"source_resolved:{row['id']}:{row['version']}", timestamp,
            ))
        conn.execute(
            f"""INSERT INTO research_work_item_actions (
                    id, work_item_id, actor_id, actor_role, action, from_status, to_status,
                    metadata_json, idempotency_key, created_at
                ) VALUES {values}""",
            tuple(action_params),
        )
    if rows:
        write_audit_log(conn, "research_work_items_source_reconciled", "system",
                        "research_work_item_queue", queue_type, {"completed_count": len(rows)})
    return len(rows)
