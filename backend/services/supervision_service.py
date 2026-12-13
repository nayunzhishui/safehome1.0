"""Staff views of human support. Research scope applies to linked records only."""

from __future__ import annotations

import re
from datetime import date, datetime, timezone

from cryptography.exceptions import InvalidTag

from database import json_loads, list_database_columns, new_id, now_iso, write_audit_log
from services.field_crypto_service import anonymized_digest, decrypt_diary_fields
from services.idempotency_service import (
    IdempotencyConflictError, IdempotencyValidationError, canonical_request_hash,
    public_idempotent_resource, reserve_idempotency, store_idempotency_response,
)
from services.research_access_service import has_staff_record_access
from services.research_work_item_service import WorkItemError, complete_active_work_item_for_source


SUPERVISION_STATUS_GROUPS = {
    "pending": ("pending",), "claimed": ("acknowledged", "in_review"),
    "replied": ("replied",), "closed": ("resolved", "closed", "transferred"),
}
SUPERVISION_ACTIVE_STATUSES = {"pending", "acknowledged", "in_review", "replied"}
SUPERVISION_CLOSED_STATUSES = {"resolved", "closed", "transferred"}
SUPERVISION_STATUSES = SUPERVISION_ACTIVE_STATUSES | SUPERVISION_CLOSED_STATUSES
SLA_NOTICE = "响应时间是内部服务目标，不是紧急服务承诺；如存在现实危险，请优先联系现实中的可信成年人、专业机构或当地紧急服务。"

_VISIBLE = """FROM supervision_requests s LEFT JOIN users u ON u.id = s.user_id
              WHERE COALESCE(u.status, 'active') != 'deleted'"""
_COLUMNS = """s.id, s.user_id, s.diary_id, s.source_type, s.source_id, s.source_title,
              s.message, s.contact, s.risk_hint, s.risk_level, s.status, s.priority,
              s.due_at, s.supervisor_reply, s.acknowledged_at, s.replied_at,
              s.resolved_at, s.resolution_code, s.created_at, u.nickname AS participant_nickname"""
_PRIORITY = "CASE s.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 ELSE 2 END"
_NOTE_QUERY = """SELECT n.id, n.actor_role, n.note_type, n.content, n.created_at
                 FROM research_work_item_notes n JOIN research_work_items w ON w.id = n.work_item_id
                 WHERE w.queue_type = 'supervision' AND w.source_type = 'supervision_requests'
                   AND w.source_id = ? AND w.user_id = ?"""


class SupervisionServiceError(Exception):
    def __init__(self, code: str, message: str, status: int = 400, details: dict | None = None):
        super().__init__(message)
        self.code, self.message, self.status, self.details = code, message, status, details


def require_formal_supervision_staff(actor: dict) -> dict:
    if (
        not actor or not actor.get("id") or actor.get("role") not in {"supervisor", "admin"}
        or actor.get("showcase_access") or actor.get("showcase_full_access")
        or actor.get("original_role", actor["role"]) != actor["role"]
        or actor.get("legacy_auth")
    ):
        raise SupervisionServiceError("forbidden", "仅正式督导或管理员可以处理人工支持请求。", 403)
    return actor


def mask_contact(value: str | None) -> str | None:
    text = str(value or "").strip()
    if not text:
        return None
    if re.fullmatch(r"[^@\s]+@[^@\s]+", text):
        return f"{text[0]}***@{text.partition('@')[2]}"
    digits = "".join(ch for ch in text if ch.isdigit())
    if len(digits) >= 11:
        return f"{digits[:3]}****{digits[-4:]}"
    if len(digits) >= 7:
        return f"{digits[:2]}***{digits[-2:]}"
    if len(digits) >= 4:
        return f"{digits[:1]}***{digits[-1:]}"
    return text[:1] + "***"


def anonymous_participant_id(user_id: str | None) -> str:
    return f"anon_{anonymized_digest(user_id)[:10]}" if user_id else "匿名参与者"


def _utc(value) -> datetime | None:
    if not value:
        return None
    try:
        dt = value if isinstance(value, datetime) else datetime.fromisoformat(str(value).replace("Z", "+00:00"))
        return dt.astimezone(timezone.utc) if dt.tzinfo else dt.replace(tzinfo=timezone.utc)
    except (ValueError, OverflowError):
        return None


def serialize_staff_supervision_item(
    row: dict, *, include_contact: bool = False, now_utc: datetime | None = None,
) -> dict:
    item = public_idempotent_resource(row)
    contact = item.pop("contact", None)
    for internal in ("client_submission_id", "last_actor_id", "resolved_by", "acknowledged_by"):
        item.pop(internal, None)
    item["contact_masked"] = mask_contact(contact)
    item["has_contact"] = item["contact_masked"] is not None
    if include_contact:
        item["contact"] = contact
    item["anonymous_id"] = anonymous_participant_id(item.get("user_id"))
    item["sla_notice"] = SLA_NOTICE
    due = _utc(item.get("due_at"))
    item["is_overdue"] = bool(
        item.get("status") == "pending" and due and due <= (_utc(now_utc) or datetime.now(timezone.utc))
    )
    return item


def _keyword_clause(conn, keyword):
    fields = ("u.nickname", "s.message", "s.source_title", "s.risk_hint", "s.id")
    predicates = [f"INSTR(LOWER(COALESCE({field}, '')), LOWER(?)) > 0" for field in fields]
    params = [keyword] * len(fields)
    needle = keyword.lower()
    if needle == "anon_":
        return "1 = 1", []
    if re.fullmatch(r"anon_[0-9a-f]{1,10}", needle):
        ids = [
            row["user_id"] for row in conn.execute(f"SELECT DISTINCT s.user_id {_VISIBLE}")
            if anonymous_participant_id(row["user_id"]).startswith(needle)
        ]
        if ids:
            predicates.append("s.user_id IN (" + ",".join("?" for _ in ids) + ")")
            params.extend(ids)
    return "(" + " OR ".join(predicates) + ")", params


def _date_filters(date_from, date_to):
    try:
        for value in (date_from, date_to):
            if value and date.fromisoformat(value).isoformat() != value:
                raise ValueError
    except (TypeError, ValueError):
        raise SupervisionServiceError("validation_error", "日期必须是有效的 YYYY-MM-DD。") from None
    if date_from and date_to and date_from > date_to:
        raise SupervisionServiceError("validation_error", "开始日期不能晚于结束日期。")


def _pending_page(conn, scope, params, now, overdue_only, offset, page_size):
    # ISO strings can carry different UTC offsets. Sort only pending IDs in
    # memory, preserving SQL's tie-breaks, and fetch text only for this page.
    rows = conn.execute(
        f"""SELECT s.id, s.due_at, {_PRIORITY} AS sort_priority
            {scope} AND s.status = 'pending' ORDER BY s.created_at DESC, s.id DESC""", params,
    )
    ranked = []
    for row in rows:
        due = _utc(row["due_at"])
        if not overdue_only or (due and due <= now):
            ranked.append((row["sort_priority"], due, row["id"]))
    if offset >= len(ranked):
        return [], len(ranked)
    ranked.sort(key=lambda v: (v[0], v[1] is None, v[1]))
    ids = [v[2] for v in ranked[offset:offset + page_size]]
    marks = ",".join("?" for _ in ids)
    page = conn.execute(
        f"SELECT {_COLUMNS} {scope} AND s.status = 'pending' AND s.id IN ({marks})", (*params, *ids)
    )
    by_id = {row["id"]: dict(row) for row in page}
    return [by_id[key] for key in ids if key in by_id], len(ranked)


def list_staff_supervision_requests(
    conn, actor: dict, *, status_filter: str = "", status_group: str = "", risk_level: str = "",
    priority: str = "", overdue_only: bool = False, keyword: str = "", date_from: str = "",
    date_to: str = "", page: int = 1, page_size: int = 20, offset: int = 0,
) -> dict:
    require_formal_supervision_staff(actor)
    _date_filters(date_from, date_to)
    if len(keyword) > 60:
        raise SupervisionServiceError("validation_error", "关键词不能超过60字。")
    if page < 1 or not 1 <= page_size <= 200 or not 0 <= offset <= 2**63 - 1:
        raise SupervisionServiceError("validation_error", "分页范围无效。")
    scope, params = _VISIBLE, []
    for field, value, allowed in (
        ("s.status", status_filter, SUPERVISION_STATUSES),
        ("s.risk_level", risk_level, {"low", "medium", "high"}),
        ("s.priority", priority, {"urgent", "high", "normal"}),
    ):
        if value:
            if value not in allowed:
                raise SupervisionServiceError("validation_error", "不支持的筛选条件。")
            scope += f" AND {field} = ?"
            params.append(value)
    if status_group:
        group = SUPERVISION_STATUS_GROUPS.get(status_group)
        if not group:
            raise SupervisionServiceError("validation_error", "不支持的状态分组。")
        scope += " AND s.status IN (" + ",".join("?" for _ in group) + ")"
        params.extend(group)
    for op, value in ((">=", date_from), ("<=", date_to)):
        if value:
            scope += f" AND SUBSTR(s.created_at, 1, 10) {op} ?"
            params.append(value)
    if keyword:
        clause, values = _keyword_clause(conn, keyword)
        scope += " AND " + clause
        params.extend(values)

    now = datetime.now(timezone.utc)
    counts = dict(conn.execute(f"""
        SELECT COUNT(*) AS total,
               COUNT(CASE WHEN s.status = 'pending' THEN 1 END) AS pending,
               COUNT(CASE WHEN s.status IN ('acknowledged', 'in_review') THEN 1 END) AS claimed,
               COUNT(CASE WHEN s.status = 'replied' THEN 1 END) AS replied,
               COUNT(CASE WHEN s.status IN ('resolved', 'closed', 'transferred') THEN 1 END) AS closed,
               COUNT(CASE WHEN s.priority IN ('high', 'urgent') THEN 1 END) AS high_priority
        {_VISIBLE}""").fetchone())
    deadlines = conn.execute(f"SELECT s.due_at {_VISIBLE} AND s.status = 'pending' AND s.due_at IS NOT NULL")
    overdue_count = sum(1 for row in deadlines if (due := _utc(row["due_at"])) and due <= now)
    rows, total = _pending_page(conn, scope, params, now, overdue_only, offset, page_size)
    if not overdue_only:
        other_offset = max(0, offset - total)
        remaining = page_size - len(rows)
        other = scope + " AND s.status <> 'pending'"
        total += conn.execute(f"SELECT COUNT(*) AS n {other}", params).fetchone()["n"]
        if remaining:
            rows.extend(conn.execute(
                f"""SELECT {_COLUMNS} {other}
                    ORDER BY CASE s.status WHEN 'acknowledged' THEN 1 WHEN 'in_review' THEN 2
                                           WHEN 'replied' THEN 3 ELSE 4 END,
                             {_PRIORITY}, s.created_at DESC, s.id DESC LIMIT ? OFFSET ?""",
                (*params, remaining, other_offset),
            ).fetchall())
    items = [serialize_staff_supervision_item(dict(row), now_utc=now) for row in rows]
    write_audit_log(conn, "supervision_requests_viewed", str(actor["id"]), "supervision_requests", "list", {
        "page": page, "page_size": page_size, "row_count": len(items), "has_keyword": bool(keyword),
        "status": status_filter, "status_group": status_group, "risk_level": risk_level,
        "priority": priority, "overdue_only": bool(overdue_only),
    })
    return {
        "items": items, "total": total, "counts": counts, "overdue_count": overdue_count,
        "page": page, "page_size": page_size, "has_more": offset + len(items) < total,
    }


def _request(conn, request_id, *, lock=False):
    # Serialize contact checks and note creation against participant withdrawal.
    # The route owns the transaction; SQLite has no row-level FOR UPDATE.
    mysql = getattr(conn, "provider", None) == "mysql"
    if lock and not mysql and not conn.in_transaction:
        conn.execute("BEGIN IMMEDIATE")
    suffix = " FOR UPDATE" if lock and mysql else ""
    row = conn.execute(f"SELECT {_COLUMNS} {_VISIBLE} AND s.id = ?{suffix}", (request_id,)).fetchone()
    if row is None:
        raise SupervisionServiceError("not_found", "没有找到对应督导请求。", 404)
    return dict(row)


def _withdrawn(row):
    return row["status"] == "closed" and row["resolution_code"] == "user_withdrawn"


def _actor_label(role, action=None):
    if action == "withdrawn" or role in {"participant", "parent", "student"}:
        return "参与者本人"
    return {"supervisor": "督导", "admin": "管理员", "system": "系统"}.get(role, "工作人员")


def _events(conn, request_id):
    rows = conn.execute(
        """SELECT id, action, actor_role, from_status, to_status, metadata_json, created_at
           FROM supervision_request_events WHERE request_id = ? ORDER BY created_at, id""", (request_id,),
    )
    events = []
    for row in rows:
        event = dict(row)
        metadata = json_loads(event.pop("metadata_json"), {})
        code = metadata.get("resolution_code") if isinstance(metadata, dict) else None
        event["resolution_code"] = code if isinstance(code, str) else None
        event["actor_label"] = _actor_label(event["actor_role"], event["action"])
        events.append(event)
    return events


def _excerpt(value):
    from services.research_text_export_service import mask_identifiers

    text = mask_identifiers(value)[0]
    # Include short local and landline numbers; mask before the cutoff.
    return re.sub(r"(?<!\d)\+?\d(?:[ \-()]?\d){6,}(?!\d)", "[电话已去标识]", text)[:140]


def _source_context(conn, actor, row):
    kind, key, owner = row["source_type"], row["source_id"], row["user_id"]
    if not key or kind not in {"diary", "assessment"}:
        return None
    if not has_staff_record_access(conn, actor, owner, require_research_consent=True):
        return None
    if kind == "diary":
        diary = conn.execute(
            "SELECT scene, event_description, created_at FROM emotion_diaries WHERE id = ? AND user_id = ?",
            (key, owner),
        ).fetchone()
        if not diary:
            return None
        try:
            description = decrypt_diary_fields({"event_description": diary["event_description"]})["event_description"]
        except (InvalidTag, ValueError):
            return None
        return {
            "source_type": kind, "source_id": key, "scene": _excerpt(diary["scene"]),
            "excerpt": _excerpt(description), "created_at": diary["created_at"],
            "can_open_link": actor["role"] in {"admin", "researcher"},
        }
    result = conn.execute(
        """SELECT worksheet_id, worksheet_title, scores_json, result_summary, created_at
           FROM assessment_results WHERE id = ? AND user_id = ?""", (key, owner),
    ).fetchone()
    if not result:
        return None
    scores = json_loads(result["scores_json"], {})
    risk = scores.get("risk") if isinstance(scores, dict) else None
    level = risk.get("risk_level") if isinstance(risk, dict) else None
    return {
        "source_type": kind, "source_id": key, "worksheet_id": result["worksheet_id"],
        "worksheet_title": _excerpt(result["worksheet_title"]), "created_at": result["created_at"],
        "risk_level": level if level in ("low", "medium", "high") else None,
        "result_summary": _excerpt(result["result_summary"]), "can_open_link": False,
    }


def _public_note(row):
    return {**dict(row), "actor_label": _actor_label(row["actor_role"])}


def _notes_available(conn):
    return bool(list_database_columns(conn, "research_work_item_notes") and list_database_columns(conn, "research_work_items"))


def get_staff_supervision_detail(
    conn, actor: dict, request_id: str, *, operations_write_enabled: bool = False,
) -> dict:
    require_formal_supervision_staff(actor)
    row = _request(conn, request_id)
    item = serialize_staff_supervision_item(row)
    source = _source_context(conn, actor, row)
    notes = []
    if _notes_available(conn):
        notes = [_public_note(note) for note in conn.execute(
            _NOTE_QUERY + " ORDER BY n.created_at DESC, n.id DESC", (request_id, row["user_id"]),
        )]
    return {
        "request": item, "events": _events(conn, request_id), "source_context": source,
        "source_context_available": source is not None,
        "source_context_notice": "" if source else "暂无可查看的关联记录，仍可处理这条人工支持请求。",
        "notes": notes, "can_reveal_contact": item["has_contact"] and not _withdrawn(row),
        "can_act": row["status"] in SUPERVISION_ACTIVE_STATUSES,
        "operations_write_enabled": operations_write_enabled,
    }


def get_staff_supervision_reviewer_contact(conn, actor: dict, request_id: str) -> dict:
    require_formal_supervision_staff(actor)
    row = _request(conn, request_id, lock=True)
    if _withdrawn(row):
        raise SupervisionServiceError("contact_unavailable", "参与者已撤回请求，联系方式不可查阅。", 409)
    item = serialize_staff_supervision_item(row, include_contact=True)
    write_audit_log(
        conn, "supervision_sensitive_contact_viewed", str(actor["id"]), "supervision_request", request_id,
        {"actor_role": actor["role"], "contact_present": item["has_contact"]},
    )
    return item


def sync_supervision_work_item_on_leave_pending(
    conn, request_id: str, user_id: str, *, timestamp: str | None = None,
) -> int:
    try:
        return complete_active_work_item_for_source(
            conn, queue_type="supervision", source_type="supervision_requests",
            source_id=request_id, user_id=user_id, timestamp=timestamp,
        )
    except WorkItemError as exc:
        raise SupervisionServiceError(exc.code, str(exc), exc.status) from exc


def _note_work_item(conn, row, timestamp):
    mysql = getattr(conn, "provider", None) == "mysql"
    conflict = ("ON DUPLICATE KEY UPDATE id = id" if mysql else
                "ON CONFLICT(queue_type, source_type, source_id) DO NOTHING")
    pending = row["status"] == "pending"
    conn.execute(
        f"""INSERT INTO research_work_items (
                id, queue_type, source_type, source_id, user_id, status, due_at,
                resolution_code, closed_at, created_at, updated_at
            ) VALUES (?, 'supervision', 'supervision_requests', ?, ?, ?, ?, ?, ?, ?, ?) {conflict}""",
        (new_id("work_item"), row["id"], row["user_id"], "open" if pending else "completed",
         row["due_at"], None if pending else "source_resolved", None if pending else timestamp,
         row["created_at"], timestamp),
    )
    item = conn.execute(
        """SELECT id FROM research_work_items WHERE queue_type = 'supervision'
           AND source_type = 'supervision_requests' AND source_id = ? AND user_id = ?"""
        + (" FOR UPDATE" if mysql else ""), (row["id"], row["user_id"]),
    ).fetchone()
    if item is None:
        raise SupervisionServiceError("work_item_conflict", "工作项归属已变化，请刷新重试。", 409)
    return item["id"]


def add_supervision_internal_note(
    conn, actor: dict, request_id: str, *, note: str, idempotency_key: str, operations_write_enabled: bool,
) -> dict:
    require_formal_supervision_staff(actor)
    if not operations_write_enabled:
        raise SupervisionServiceError("operations_write_disabled", "内部备注暂未开放写入。", 503)
    if not isinstance(idempotency_key, str) or not idempotency_key.strip():
        raise SupervisionServiceError("missing_idempotency_key", "请提供提交标识。")
    key = idempotency_key.strip()
    if len(key) > 120:
        raise SupervisionServiceError("invalid_idempotency_key", "提交标识不能超过120个字符。")
    if not isinstance(note, str) or not 1 <= len(note.strip()) <= 2000:
        raise SupervisionServiceError("validation_error", "请填写1至2000字的内部备注。")
    note = note.strip()
    row = _request(conn, request_id, lock=True)
    if row["status"] not in SUPERVISION_ACTIVE_STATUSES:
        raise SupervisionServiceError("invalid_status_transition", "该请求已结束，不能再添加备注。", 409)
    if not _notes_available(conn):
        raise SupervisionServiceError("operations_write_disabled", "当前环境不支持内部备注。", 503)
    actor_id = str(actor["id"])
    endpoint = f"POST /api/supervision/{request_id}/notes"
    note_id = new_id("work_note")
    try:
        digest = canonical_request_hash(actor_id=actor_id, endpoint=endpoint, version="v1", payload={"note": note})
        reservation = reserve_idempotency(
            conn, actor_id=actor_id, endpoint=endpoint, idempotency_key=key, request_hash=digest,
            resource_type="supervision_internal_note", resource_id=note_id,
        )
    except IdempotencyConflictError as exc:
        raise SupervisionServiceError("idempotency_conflict", "该提交标识已用于另一条备注。", 409) from exc
    except IdempotencyValidationError as exc:
        raise SupervisionServiceError(exc.code, exc.message) from exc

    if not reservation.created:
        receipt = reservation.response if isinstance(reservation.response, dict) else {}
        existing = conn.execute(
            _NOTE_QUERY + " AND n.id = ? AND w.id = ? AND n.actor_id = ? AND n.note_type = 'internal'",
            (request_id, row["user_id"], reservation.resource_id, receipt.get("work_item_id"), actor_id),
        ).fetchone()
        if not existing or receipt.get("note_id") != reservation.resource_id:
            raise SupervisionServiceError("idempotency_state_conflict", "原备注已不可用。", 409)
        return {"note": _public_note(existing), "already_processed": True}

    timestamp = now_iso()
    item_id = _note_work_item(conn, row, timestamp)
    conn.execute(
        """INSERT INTO research_work_item_notes
           (id, work_item_id, actor_id, actor_role, note_type, content, created_at)
           VALUES (?, ?, ?, ?, 'internal', ?, ?)""",
        (note_id, item_id, actor_id, actor["role"], note, timestamp),
    )
    store_idempotency_response(
        conn, idempotency_record_id=reservation.id, response_status=201,
        response={"note_id": note_id, "work_item_id": item_id},
    )
    write_audit_log(conn, "supervision_internal_note_added", actor_id, "supervision_request", request_id,
                    {"actor_role": actor["role"], "work_item_id": item_id, "note_id": note_id})
    return {
        "note": _public_note({"id": note_id, "actor_role": actor["role"], "note_type": "internal",
                              "content": note, "created_at": timestamp}),
        "already_processed": False,
    }
