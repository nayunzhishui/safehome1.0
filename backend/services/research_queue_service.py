"""Research queue source adapters and paginated work-item projection."""

from __future__ import annotations

from datetime import datetime, timezone

from database import get_connection, rows_to_dicts, write_audit_log
from services.notification_service import delivery_retry_category
from services.research_access_service import participant_scope_clause, sees_all_participants
from services.research_work_item_service import (
    ITEM_COLUMNS,
    WORK_ITEM_STATUSES,
    WorkItemError,
    ensure_work_items,
    reconcile_notification_dead_letters,
    reconcile_resolved_work_items,
    research_authorized_column as _research_authorized_column,
)


# Shared by live actions, queue reconciliation, and the operations counter.
# Older review labels are still actionable; either withdrawal flag ends work.
PENDING_FEEDBACK_REVIEW = "review_status = 'pending_review' AND status = 'active' AND participant_status != 'withdrawn'"


QUEUE_CONFIG = {
    "notification_failed": {
        "table": "notification_deliveries",
        "where": "status = 'failed'",
        # While a worker owns the attempt, no staff action or automatic closure is valid.
        "unresolved_where": "status IN ('failed', 'sending')",
        "status_column": "status",
        "title": "订阅消息发送失败",
        "extra": "error_code, attempt_count, retry_category, next_attempt_at, max_attempts, dead_lettered_at",
    },
    "stage_feedback": {"table": "relationship_screening_reports", "where": "status IN ('pending_review', 'ready', 'confirmed', 'updated')", "status_column": "status", "title": "阶段性反馈待处理", "extra": "enrollment_id", "requires_research_authorization": True},
    "supervision": {"table": "supervision_requests", "where": "status = 'pending'", "status_column": "status", "title": "人工支持待处理", "extra": "source_type, source_id, risk_level", "roles": {"supervisor", "admin"}},
    "risk_review": {"table": "risk_review_records", "where": "review_status IN ('pending', 'priority_review')", "status_column": "review_status", "title": "风险信号待复核", "extra": "source_type, source_id, risk_level, due_at"},
    "feedback_review": {"table": "feedback_ledger", "where": PENDING_FEEDBACK_REVIEW, "status_column": "review_status", "title": "参与者不适反馈待复核", "extra": "source_type, source_id, evaluation", "requires_research_authorization": True},
    "privacy_request": {"table": "privacy_requests", "where": "status IN ('pending', 'processing')", "status_column": "status", "title": "隐私申请待处理", "extra": "request_type", "roles": {"supervisor", "admin"}},
}
ACTIVE_WORK_ITEM_STATUSES = {"open", "claimed", "processing", "waiting", "dead_letter"}


def _wait_minutes(created_at: object) -> int:
    try:
        created = datetime.fromisoformat(str(created_at).replace("Z", "+00:00"))
        if created.tzinfo is None:
            created = created.replace(tzinfo=timezone.utc)
        return max(0, int((datetime.now(timezone.utc) - created).total_seconds() // 60))
    except (TypeError, ValueError):
        return 0


def _sync_queue(conn, actor: dict, queue_name: str, config: dict) -> bool:
    # Only discover *missing* shells, so a large backlog cannot starve later rows.
    if getattr(conn, "provider", None) != "mysql" and not conn.in_transaction:
        conn.execute("BEGIN IMMEDIATE")
    scope, params = participant_scope_clause(actor, "src.user_id")
    where = f"({scope}) AND ({config['where']})"
    if config.get("requires_research_authorization"):
        where += f" AND ({_research_authorized_column('src.user_id')})"
    rows = conn.execute(
        f"""SELECT src.id, src.user_id, src.created_at, {config['extra']}
            FROM {config['table']} src
            WHERE {where} AND NOT EXISTS (
                SELECT 1 FROM research_work_items existing
                WHERE existing.queue_type = ? AND existing.source_type = ? AND existing.source_id = src.id
            ) ORDER BY src.created_at, src.id LIMIT 5001""",
        (*params, queue_name, config["table"]),
    ).fetchall()
    ensure_work_items(conn, queue_name, config["table"], rows_to_dicts(rows[:5000]))
    reconciled = reconcile_resolved_work_items(conn, queue_name, actor, config)
    exhausted = reconcile_notification_dead_letters(conn, actor) if queue_name == "notification_failed" else 0
    return len(rows) > 5000 or reconciled == 5000 or exhausted == 5000


def sync_all_work_item_sources(conn, actor: dict) -> dict[str, bool]:
    if actor.get("showcase_access"):
        return {}
    return {
        name: _sync_queue(conn, actor, name, config)
        for name, config in QUEUE_CONFIG.items()
        if not config.get("roles") or actor.get("role") in config["roles"]
    }


def list_research_queue(actor: dict, *, queue_name: str, page: int, page_size: int, requested_status: str) -> dict:
    if actor.get("showcase_access"):
        # A preview must not inherit an elevated admin's participant scope.
        actor = {**actor, "role": actor.get("original_role") or ""}
    config = QUEUE_CONFIG.get(queue_name)
    if config is None:
        raise WorkItemError("validation_error", "不支持的队列类型。", 400)
    if config.get("roles") and actor.get("role") not in config["roles"]:
        raise WorkItemError("forbidden", "当前角色不能查看该队列。", 403)
    if requested_status not in WORK_ITEM_STATUSES | {"active", "all"}:
        raise WorkItemError("validation_error", "工作项状态不在允许范围内。", 400)
    if page < 1 or not 1 <= page_size <= 100 or (page - 1) * page_size > 2**63 - 1:
        raise WorkItemError("validation_error", "分页参数无效。", 400)
    offset = (page - 1) * page_size
    scope, params = participant_scope_clause(actor, "w.user_id")
    where = ["w.queue_type = ?", "w.source_type = ?", f"({scope})"]
    item_params = [queue_name, config["table"], *params]
    if config.get("requires_research_authorization"):
        where.append(_research_authorized_column("w.user_id"))
    if requested_status == "active":
        placeholders = ",".join("?" for _ in ACTIVE_WORK_ITEM_STATUSES)
        where.append(f"w.status IN ({placeholders})")
        item_params.extend(sorted(ACTIVE_WORK_ITEM_STATUSES))
        where.append(f"""EXISTS (
            SELECT 1 FROM {config['table']} src
            WHERE src.id = w.source_id AND src.user_id = w.user_id AND ({config['where']})
        )""")
    elif requested_status != "all":
        where.append("w.status = ?")
        item_params.append(requested_status)
    predicate = " AND ".join(where)
    with get_connection() as conn:
        sync_truncated = _sync_queue(conn, actor, queue_name, config)
        total_row = conn.execute(
            f"SELECT COUNT(*) AS count FROM research_work_items w WHERE {predicate}",
            tuple(item_params),
        ).fetchone()
        work_rows = conn.execute(
            f"""SELECT {ITEM_COLUMNS} FROM research_work_items w WHERE {predicate}
                ORDER BY CASE w.priority WHEN 'urgent' THEN 0 WHEN 'attention' THEN 1 ELSE 2 END,
                         w.created_at, w.id LIMIT ? OFFSET ?""",
            (*item_params, page_size, offset),
        ).fetchall()
        # The existing researcher risk list is a read-only queue stub. It
        # exposes neither participant/source identifiers nor risk details.
        stub_only = queue_name == "risk_review" and actor["role"] == "researcher"
        source_by_id = {}
        if work_rows and not stub_only:
            placeholders = ",".join("?" for _ in work_rows)
            extras = conn.execute(
                f"SELECT id, user_id, {config['extra']} FROM {config['table']} WHERE id IN ({placeholders})",
                tuple(row["source_id"] for row in work_rows),
            ).fetchall()
            source_by_id = {(row["id"], row["user_id"]): dict(row) for row in extras}
        items = []
        for row in rows_to_dicts(work_rows):
            item = {key: row[key] for key in ("id", "status", "created_at", "version")}
            item["work_item_id"] = row["id"]
            if not stub_only:
                extra = source_by_id.get((row["source_id"], row["user_id"]), {})
                # Queue actions are versioned by the work item, not its source record.
                item.update({key: value for key, value in extra.items() if key != "user_id" and key not in item})
                if queue_name == "notification_failed" and extra:
                    item["retry_category"] = delivery_retry_category(extra)
                item.update({key: row[key] for key in (
                    "user_id", "source_type", "source_id", "priority", "assignee_id", "lease_expires_at",
                    "due_at", "resolution_code",
                )})
                item["source_record_id"] = row["source_id"]
            items.append(item)
        write_audit_log(conn, "research_queue_viewed", actor["id"], "research_queue", queue_name, {"page": page, "page_size": page_size})
        conn.commit()
    items = [{**item, "title": config["title"], "wait_minutes": _wait_minutes(item.get("created_at"))} for item in items]
    total = int(total_row["count"] if total_row else 0)
    return {"queue": queue_name, "items": items, "page": page, "page_size": page_size, "total": total, "has_more": offset + len(items) < total, "sync_truncated": sync_truncated, "scope": "all_participants" if sees_all_participants(actor) else "assigned_participants", "boundary_notice": "队列只返回必要状态和来源标识，不返回填写原文、消息正文或内部复核备注。"}
