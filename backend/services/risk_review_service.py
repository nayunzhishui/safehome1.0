"""Helpers for creating and updating risk review records."""

import re
import sqlite3
from contextlib import contextmanager
from datetime import date, datetime, timedelta, timezone
from urllib.parse import quote

from cryptography.exceptions import InvalidTag

from database import connection_scope, json_dumps, json_loads, new_id, now_iso, row_to_dict, rows_to_dicts, write_audit_log
from services.field_crypto_service import anonymized_digest, decrypt_diary_fields
from services.idempotency_service import canonical_request_hash, reserve_idempotency, store_idempotency_response
from services.input_validation_service import validate_review_fields
from services.research_access_service import has_staff_record_access
from services.research_work_item_service import complete_active_work_item_for_source
from services.risk_service import check_text_risk
from services.schema_migration_service import apply_pending_schema_migrations

REVIEWABLE_RISK_LEVELS = {"medium", "high"}
ROUTE_PRIORITY = {"standard": 0, "human_review": 1, "urgent_human_review": 2}
# The stored diary fields that POST /api/feedback/generate also screens.
DIARY_RISK_TEXT_FIELDS = (
    "scene", "event_description", "parent_emotion", "child_emotion",
    "automatic_thought", "body_sensation", "behavior", "raw_text",
)
REVIEW_STATUSES = {
    "pending",
    "priority_review",
    "reviewed",
    "follow_up_needed",
    "transferred",
    "closed",
}
REVIEW_SLA_MINUTES = {
    "urgent_human_review": 15,
    "human_review": 240,
}


def should_create_risk_review(risk_result: dict | None) -> bool:
    if not risk_result:
        return False
    if "requires_human_review" in risk_result:
        return bool(risk_result["requires_human_review"])
    risk_level = risk_result.get("risk_level", "low")
    return risk_level in REVIEWABLE_RISK_LEVELS or bool(risk_result.get("requires_review"))


def has_high_risk_review(conn, user_id: str, start: str, end: str) -> bool:
    return conn.execute(
        "SELECT 1 FROM risk_review_records WHERE user_id = ? AND risk_level = 'high' "
        "AND created_at >= ? AND created_at < ? LIMIT 1",
        (user_id, start, end),
    ).fetchone() is not None


def _deadline(route: str, timestamp: str) -> str | None:
    minutes = REVIEW_SLA_MINUTES.get(route)
    if not minutes:
        return None
    try:
        parsed = datetime.fromisoformat(timestamp)
    except ValueError:
        parsed = datetime.now(timezone.utc)
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=timezone.utc)
    return (parsed + timedelta(minutes=minutes)).isoformat()


def _route(risk_result: dict | None) -> str:
    if not risk_result:
        return "standard"
    configured = str(risk_result.get("safety_route") or "").strip()
    if configured in {"standard", "human_review", "urgent_human_review"}:
        return configured
    return "urgent_human_review" if risk_result.get("risk_level") == "high" else "human_review"


def create_risk_review_record(
    conn: sqlite3.Connection,
    user_id: str,
    source_type: str,
    source_id: str,
    risk_result: dict | None,
) -> dict | None:
    """Create a pending review record for safety routing.

    `risk_level` is retained for backward compatibility.  Operational decisions
    use `safety_route`, which makes clear that this queue is not a clinical
    probability classification.
    """

    if not should_create_risk_review(risk_result):
        return None

    apply_pending_schema_migrations(conn)
    timestamp = now_iso()
    review_id = new_id("risk_review")
    matched_categories = risk_result.get("matched_categories", []) if risk_result else []
    safety_route = _route(risk_result)
    priority = "urgent" if safety_route == "urgent_human_review" else "high" if safety_route == "human_review" else "normal"
    review_status = "priority_review" if safety_route == "urgent_human_review" else "pending"
    due_at = _deadline(safety_route, timestamp)
    conn.execute(
        """
        INSERT INTO risk_review_records (
            id, user_id, source_type, source_id, risk_level,
            matched_categories_json, review_status, safety_route, priority,
            due_at, review_version, created_at, updated_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)
        """,
        (
            review_id,
            user_id,
            source_type,
            source_id,
            risk_result.get("risk_level", "low") if risk_result else "low",
            json_dumps(matched_categories),
            review_status,
            safety_route,
            priority,
            due_at,
            timestamp,
            timestamp,
        ),
    )
    write_audit_log(
        conn,
        action="risk_review_created",
        actor_id="system",
        target_type="risk_review",
        target_id=review_id,
        metadata={
            "source_type": source_type,
            "source_id": source_id,
            "safety_route": safety_route,
            "priority": priority,
            "due_at": due_at,
        },
    )
    row = conn.execute("SELECT * FROM risk_review_records WHERE id = ?", (review_id,)).fetchone()
    return row_to_dict(row)


def ensure_risk_review_record(
    conn,
    user_id: str,
    source_type: str,
    source_id: str,
    risk_result: dict | None,
    *,
    repeatable_source: bool = False,
) -> dict | None:
    """Create a review unless the source already has one at the same or a more urgent route.

    Reopening the same diary must not queue it again, but a later screening that
    is more urgent than every existing review still creates a new record.
    """

    if not should_create_risk_review(risk_result):
        return None
    apply_pending_schema_migrations(conn)
    route = _route(risk_result)
    query = "SELECT safety_route, risk_level FROM risk_review_records WHERE source_type = ? AND source_id = ?"
    if repeatable_source:
        query += " AND review_status <> 'closed'"
    rows = conn.execute(query, (source_type, source_id)).fetchall()
    for row in rows:
        existing = _route({"safety_route": row["safety_route"], "risk_level": row["risk_level"]})
        if ROUTE_PRIORITY[existing] >= ROUTE_PRIORITY[route]:
            return None
    return create_risk_review_record(conn, user_id, source_type, source_id, risk_result)


def screen_text(conn, user_id: str, source_type: str, source_id: str, text,
                *, repeatable_source: bool = False) -> dict:
    from services.unified_risk_engine import evaluate_and_persist

    unified = evaluate_and_persist(conn, user_id, {"text": text}, source_type=source_type)
    result = check_text_risk(text, source=source_type, unified_result=unified)
    ensure_risk_review_record(
        conn, user_id, source_type, source_id, result, repeatable_source=repeatable_source,
    )
    return result


def screen_diary(conn, user_id: str, diary_id: str, diary: dict) -> dict:
    """Screen a saved diary and queue human review in the same transaction.

    Screening is bound to the write, not to the feedback page, so a diary that
    is saved while automatic feedback is paused, or whose feedback page is never
    opened, still reaches the review queue.
    """

    return screen_text(conn, user_id, "diary", diary_id, [diary.get(field) for field in DIARY_RISK_TEXT_FIELDS])


_GROUPS = {
    "pending": ("pending", "priority_review"),
    "follow_up": ("follow_up_needed",),
    "processed": ("reviewed", "transferred", "closed"),
}
_FILTERS = {
    "status": REVIEW_STATUSES,
    "risk_level": {"low", "medium", "high"},
    "priority": {"urgent", "high", "normal"},
    "source_type": {"diary", "feedback", "supervision", "student_profile", "assessment", "goal", "checkin"},
    "safety_route": ROUTE_PRIORITY,
}
_SEARCH_FIELDS = ("id", "source_id", "source_type", "matched_categories_json", "review_note", "action_taken")
_RECORD_FIELDS = """id, user_id, source_type, source_id, risk_level, matched_categories_json,
                    review_status, reviewer_id, review_note, action_taken, closed_reason, reviewed_at,
                    created_at, updated_at, safety_route, priority, due_at, review_version, escalated_at, last_actor_id"""
_SOURCES = {
    "diary": ("emotion_diaries", DIARY_RISK_TEXT_FIELDS),
    "feedback": ("feedback_results", ("trigger_summary", "supportive_feedback")),
    "goal": ("goals", ("smart_goal", "motivation")),
    "checkin": ("checkins", ("reflection", "skip_reason")),
    "supervision": ("supervision_requests", ("message", "risk_hint")),
    "student_profile": ("student_profiles", ("profile_name",)),
    "assessment": ("assessment_results", ("worksheet_title", "result_summary")),
}


class RiskReviewServiceError(Exception):
    def __init__(self, code: str, message: str, status: int = 400, details: dict | None = None):
        super().__init__(message)
        self.code, self.message, self.status, self.details = code, message, status, details


def require_formal_risk_staff(actor: dict) -> dict:
    if (
        not actor or not actor.get("id") or actor.get("role") not in {"supervisor", "admin"}
        or actor.get("showcase_access") or actor.get("showcase_full_access")
        or actor.get("original_role", actor["role"]) != actor["role"] or actor.get("legacy_auth")
    ):
        raise RiskReviewServiceError("forbidden", "仅正式督导或管理员可以处理风险安全复核。", 403)
    return actor


@contextmanager
def _transaction():
    # connection_scope commits on successful exit, rolls back on any exception
    # and closes the connection. Reads also write an audit row in this unit.
    with connection_scope() as conn:
        apply_pending_schema_migrations(conn)
        if getattr(conn, "provider", None) != "mysql" and not conn.in_transaction:
            conn.execute("BEGIN IMMEDIATE")
        yield conn


def _utc(value):
    if not value:
        return None
    try:
        dt = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
        return dt.astimezone(timezone.utc) if dt.tzinfo else dt.replace(tzinfo=timezone.utc)
    except (ValueError, OverflowError):
        return None


def _anonymous_id(user_id):
    return "anon_" + anonymized_digest(user_id)[:10]


def _keyword_clause(conn, text):
    needle = text.lower()
    if needle == "anon_":
        return "1 = 1", []
    clauses = [f"INSTR(LOWER(COALESCE({field}, '')), LOWER(?)) > 0" for field in _SEARCH_FIELDS]
    params = [text] * len(clauses)
    if re.fullmatch(r"anon_[0-9a-f]{1,10}", needle):
        # Never compare the keyword against raw participant IDs.
        matches = [row["user_id"] for row in conn.execute("SELECT DISTINCT user_id FROM risk_review_records")
                   if _anonymous_id(row["user_id"]).startswith(needle)]
        if matches:
            clauses.append("user_id IN (" + ",".join("?" for _ in matches) + ")")
            params.extend(matches)
    return "(" + " OR ".join(clauses) + ")", params


def _filters(conn, args):
    clauses, params, audit = [], [], {}
    for name, allowed in _FILTERS.items():
        value = args.get(name)
        if value:
            if value not in allowed:
                raise RiskReviewServiceError("validation_error", f"{name} 不在支持范围内。")
            column = "review_status" if name == "status" else name
            clauses.append(f"{column} = ?")
            params.append(value)
            audit[name] = value
    if group := args.get("status_group"):
        if group not in _GROUPS:
            raise RiskReviewServiceError("validation_error", "不支持的状态分组。")
        statuses = _GROUPS[group]
        clauses.append("review_status IN (" + ",".join("?" for _ in statuses) + ")")
        params.extend(statuses)
        audit["status_group"] = group
    start, end = args.get("date_from"), args.get("date_to")
    for op, value in ((">=", start), ("<=", end)):
        if value is not None:
            try:
                if date.fromisoformat(value).isoformat() != value:
                    raise ValueError
            except ValueError:
                raise RiskReviewServiceError("validation_error", "日期必须是有效的 YYYY-MM-DD。") from None
            clauses.append(f"SUBSTR(created_at, 1, 10) {op} ?")
            params.append(value)
    if start and end and start > end:
        raise RiskReviewServiceError("validation_error", "开始日期不能晚于结束日期。")
    keyword = args.get("q", "").strip()
    if len(keyword) > 60:
        raise RiskReviewServiceError("validation_error", "关键词不能超过60字。")
    if keyword:
        clause, values = _keyword_clause(conn, keyword)
        clauses.append(clause)
        params.extend(values)
    audit["has_keyword"] = bool(keyword)
    return " AND ".join(clauses) or "1 = 1", params, audit


def _pagination(args):
    try:
        page = int(args.get("page", 1))
        if "page_size" not in args and "limit" in args:
            size = max(1, min(int(args["limit"] or 50), 200))
        else:
            size = int(args.get("page_size", 20))
            if not 1 <= size <= 100:
                raise ValueError
        offset = (page - 1) * size
        if not 0 <= offset <= 2**63 - 1:
            raise ValueError
    except (ValueError, TypeError):
        raise RiskReviewServiceError("validation_error", "分页范围无效。") from None
    return page, size, offset


def _counts(conn, now):
    # These KPIs describe the whole safety queue, independent of search and
    # research assignment/consent. Preserve the exact four original keys.
    counts = dict(conn.execute("""
        SELECT COUNT(*) AS total,
               COUNT(CASE WHEN review_status IN ('pending', 'priority_review', 'follow_up_needed') THEN 1 END) AS pending,
               COUNT(CASE WHEN review_status IN ('reviewed', 'transferred', 'closed') THEN 1 END) AS reviewed,
               COUNT(CASE WHEN risk_level = 'high' THEN 1 END) AS high_risk,
               COUNT(CASE WHEN review_status = 'follow_up_needed' THEN 1 END) AS follow_up
        FROM risk_review_records
    """).fetchone())
    deadlines = conn.execute(
        """SELECT due_at FROM risk_review_records
           WHERE review_status IN ('pending', 'priority_review') AND due_at IS NOT NULL"""
    )
    follow_up = counts.pop("follow_up")
    return {
        "counts": counts, "initial_pending_count": counts["pending"] - follow_up,
        "follow_up_count": follow_up,
        "overdue_count": sum(1 for row in deadlines if (due := _utc(row["due_at"])) and due <= now),
    }


def _page(conn, where, params, now, overdue, sort, size, offset):
    if overdue:
        where += " AND review_status IN ('pending','priority_review') AND due_at IS NOT NULL"
    if sort == "newest" and not overdue:
        total = conn.execute(f"SELECT COUNT(*) AS n FROM risk_review_records WHERE {where}", params).fetchone()["n"]
        rows = conn.execute(
            f"""SELECT {_RECORD_FIELDS} FROM risk_review_records WHERE {where}
                ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?""", (*params, size, offset),
        ).fetchall()
        return rows_to_dicts(rows), total

    # ISO deadlines can have distinct offsets. Compare instants before paging,
    # using narrow keys only, never fetching text for out-of-page records.
    order = "created_at DESC, id DESC" if sort == "newest" else "created_at, id"
    rows = conn.execute(
        f"""SELECT id, due_at,
                   CASE WHEN review_status IN ('pending', 'priority_review') THEN 0
                        WHEN review_status = 'follow_up_needed' THEN 1 ELSE 2 END AS stage,
                   CASE priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 ELSE 2 END AS urgency
            FROM risk_review_records WHERE {where} ORDER BY {order}""", params,
    )
    ranked = []
    for row in rows:
        due = _utc(row["due_at"])
        if overdue and (due is None or due > now):
            continue
        key = (row["stage"], row["urgency"]) if sort == "default" else ()
        ranked.append((key, due is None, due, row["id"]))
    if offset >= len(ranked):
        return [], len(ranked)
    if sort != "newest":
        ranked.sort(key=lambda entry: entry[:-1])
    ids = [entry[-1] for entry in ranked[offset:offset + size]]
    marks = ",".join("?" for _ in ids)
    page = conn.execute(f"SELECT {_RECORD_FIELDS} FROM risk_review_records WHERE id IN ({marks})", ids)
    by_id = {row["id"]: dict(row) for row in page}
    return [by_id[key] for key in ids if key in by_id], len(ranked)


def _excerpt(text):
    from services.research_text_export_service import mask_identifiers

    masked = mask_identifiers(text)[0]
    return re.sub(r"(?<!\d)\+?\d(?:[ \-()]?\d){6,}(?!\d)", "[电话已去标识]", masked)[:180]


def _enrich(conn, items, now):
    # Stale source IDs may point at a different owner. Never decrypt or expose
    # that person's text even to an operator who can see this safety ticket.
    wanted = {(row["source_type"], row["source_id"], row["user_id"]) for row in items}
    excerpts = {}
    for kind, (table, fields) in _SOURCES.items():
        ids = {key for source, key, _ in wanted if source == kind}
        if not ids:
            continue
        marks = ",".join("?" for _ in ids)
        rows = conn.execute(
            f"SELECT id, user_id, {', '.join(fields)} FROM {table} WHERE id IN ({marks})", tuple(ids),
        )
        for row in rows:
            key = kind, row["id"], row["user_id"]
            if key not in wanted:
                continue
            try:
                source = decrypt_diary_fields(row) if kind == "diary" else dict(row)
            except (InvalidTag, ValueError):
                continue
            excerpts[key] = _excerpt(" ".join(str(source.get(field) or "") for field in fields).strip())
    for row in items:
        due = _utc(row["due_at"])
        row["anonymous_id"] = _anonymous_id(row["user_id"])
        row["is_overdue"] = row["review_status"] in _GROUPS["pending"] and due is not None and due <= now
        row["source_excerpt"] = excerpts.get((row["source_type"], row["source_id"], row["user_id"]), "")
    return excerpts


def list_risk_review_records(conn, actor: dict, args) -> dict:
    require_formal_risk_staff(actor)
    page, size, offset = _pagination(args)
    sort = args.get("sort", "default")
    if sort not in {"default", "newest", "due_asc"}:
        raise RiskReviewServiceError("validation_error", "不支持的排列方式。")
    overdue = args.get("overdue", "").lower() in {"1", "true", "yes", "on"}
    where, params, audit = _filters(conn, args)
    now = datetime.now(timezone.utc)
    totals = _counts(conn, now)
    items, total = _page(conn, where, params, now, overdue, sort, size, offset)
    _enrich(conn, items, now)
    write_audit_log(conn, "list_risk_review", str(actor["id"]), "risk_review", "all", {
        **audit, "sort": sort, "overdue": overdue, "page": page, "page_size": size, "row_count": len(items),
    })
    return {
        "items": items, "count": len(items), "total": total, **totals,
        "page": page, "page_size": size, "has_more": offset + len(items) < total,
    }


def _record(conn, review_id, *, lock=False):
    suffix = " FOR UPDATE" if lock and getattr(conn, "provider", None) == "mysql" else ""
    return row_to_dict(conn.execute(
        f"SELECT {_RECORD_FIELDS} FROM risk_review_records WHERE id = ?{suffix}", (review_id,),
    ).fetchone())


def _source_context(conn, actor, record, available):
    kind, source_id = record["source_type"], record["source_id"]
    href = None
    encoded = quote(source_id, safe="")
    if kind == "supervision":
        href = f"/supervision?id={encoded}" if available else "/supervision"
    elif available and (kind in {"feedback", "student_profile"} or (kind == "diary" and actor["role"] == "admin")):
        if has_staff_record_access(conn, actor, record["user_id"], require_research_consent=True):
            if kind == "diary":
                href = f"/diaries?id={encoded}"
            elif kind == "feedback":
                href = "/feedback"
            elif source_id not in {".", ".."}:
                href = f"/profiles/{encoded}"
    notice = "仅展示去标识摘要。" if available else "来源不可用，请依据现有安全记录复核。"
    return {
        "source_type": kind, "source_id": source_id, "available": available,
        "excerpt": record["source_excerpt"], "can_open_link": bool(href), "href": href, "notice": notice,
    }


def _timeline(conn, review_id):
    rows = conn.execute(
        """SELECT id, action, metadata_json, created_at FROM audit_logs
           WHERE target_type = 'risk_review' AND target_id = ? ORDER BY created_at, sequence_no, id""",
        (review_id,),
    )
    events = []
    labels = {"supervisor": "督导", "admin": "管理员", "system": "系统", "staff": "工作人员"}
    for row in rows:
        try:
            metadata = json_loads(row["metadata_json"], {})
        except (ValueError, TypeError):
            metadata = {}
        if not isinstance(metadata, dict):
            metadata = {}
        role = metadata.get("actor_role")
        if not isinstance(role, str) or role not in labels:
            role = "system" if row["action"] == "risk_review_created" else "staff"
        status = metadata.get("review_status")
        version = metadata.get("review_version")
        events.append({
            "id": row["id"], "action": row["action"], "actor_role": role, "actor_label": labels[role],
            "review_status": status if isinstance(status, str) and status in REVIEW_STATUSES else None,
            "action_taken": metadata.get("action_taken") if isinstance(metadata.get("action_taken"), str) else None,
            "closed_reason": metadata.get("closed_reason") if isinstance(metadata.get("closed_reason"), str) else None,
            "review_version": version if type(version) is int else None, "created_at": row["created_at"],
        })
    return events


def get_risk_review_detail(conn, actor, review_id):
    require_formal_risk_staff(actor)
    record = _record(conn, review_id)
    if record is None:
        raise RiskReviewServiceError("not_found", "没有找到对应的风险复核记录。", 404)
    sources = _enrich(conn, [record], datetime.now(timezone.utc))
    available = (record["source_type"], record["source_id"], record["user_id"]) in sources
    context = _source_context(conn, actor, record, available)
    timeline = _timeline(conn, review_id)
    write_audit_log(conn, "view_risk_review", str(actor["id"]), "risk_review", review_id, {"actor_role": actor["role"]})
    return {
        "record": record, "source_context": context, "can_open_link": context["can_open_link"],
        "can_review": record["review_status"] != "closed", "timeline": timeline,
    }


def _review_payload(actor, raw):
    if not isinstance(raw, dict):
        raise RiskReviewServiceError("validation_error", "请求内容必须为 JSON 对象。")
    for key in ("reviewer_id", "review_status", "review_note", "note", "action_taken", "closed_reason"):
        if key in raw and not isinstance(raw[key], str):
            raise RiskReviewServiceError("validation_error", f"{key} 必须是文本。", details={"field": key})
    supplied = raw.get("reviewer_id", "").strip()
    if supplied and supplied != str(actor["id"]):
        raise RiskReviewServiceError("reviewer_identity_mismatch", "复核人身份必须与当前登录账号一致。", 403)
    if "expected_version" in raw and type(raw["expected_version"]) is not int:
        raise RiskReviewServiceError("validation_error", "expected_version 必须为整数。")
    status = raw.get("review_status", "reviewed")
    if status not in REVIEW_STATUSES:
        raise RiskReviewServiceError("validation_error", "review_status 不在支持范围内。")
    fields = validate_review_fields({
        "review_note": raw.get("review_note") or raw.get("note"),
        "action_taken": raw.get("action_taken"), "closed_reason": raw.get("closed_reason"),
    })
    return {**fields, "review_status": status, "expected_version": raw.get("expected_version")}


def _reserve(conn, actor_id, review_id, key, payload):
    if key is None:
        return None
    endpoint = "risk_review"
    digest = canonical_request_hash(
        actor_id=actor_id, endpoint=endpoint, version="v1", payload={"review_id": review_id, **payload},
    )
    return reserve_idempotency(
        conn, actor_id=actor_id, endpoint=endpoint, idempotency_key=key, request_hash=digest,
        resource_type="risk_review", resource_id=review_id,
    )


def update_risk_review_record(conn, actor, review_id, raw, idempotency_key=None):
    require_formal_risk_staff(actor)
    reviewer_id = str(actor["id"])
    payload = _review_payload(actor, raw)
    receipt = _reserve(conn, reviewer_id, review_id, idempotency_key, payload)
    existing = _record(conn, review_id, lock=True)
    if receipt and not receipt.created:
        # A retry is not a new transition: read the latest record even if the
        # scheduler or another reviewer has since advanced its version.
        if existing is None or receipt.resource_id != review_id or receipt.resource_type != "risk_review":
            raise RiskReviewServiceError("idempotency_state_conflict", "原复核记录已不可用。", 409)
        return existing
    if existing is None:
        raise RiskReviewServiceError("not_found", "没有找到对应的风险复核记录。", 404)
    version = existing["review_version"]
    if payload["expected_version"] is not None and payload["expected_version"] != version:
        raise RiskReviewServiceError("state_conflict", "复核记录已更新，请刷新后重试。", 409)
    prior, status = existing["review_status"], payload["review_status"]
    if prior == "closed" and status != "closed":
        raise RiskReviewServiceError("invalid_status_transition", "已关闭的安全复核不能重新打开。", 409)
    if prior not in _GROUPS["pending"] and status in _GROUPS["pending"]:
        raise RiskReviewServiceError("invalid_status_transition", "已复核记录不能恢复为待复核。", 409)

    timestamp = now_iso()
    escalated_at = existing["escalated_at"]
    if status in {"follow_up_needed", "transferred"} and not escalated_at:
        escalated_at = timestamp
    cursor = conn.execute(
        """UPDATE risk_review_records
           SET reviewer_id = ?, last_actor_id = ?, review_status = ?, review_note = ?,
               action_taken = ?, closed_reason = ?, escalated_at = ?, reviewed_at = ?,
               review_version = review_version + 1, updated_at = ?
           WHERE id = ? AND review_version = ?""",
        (reviewer_id, reviewer_id, status, payload["review_note"], payload["action_taken"],
         payload["closed_reason"], escalated_at, timestamp, timestamp, review_id, version),
    )
    if cursor.rowcount != 1:
        raise RiskReviewServiceError("state_conflict", "复核记录已更新，请刷新后重试。", 409)
    if status not in _GROUPS["pending"]:
        try:
            complete_active_work_item_for_source(
                conn, queue_type="risk_review", source_type="risk_review_records", source_id=review_id,
                user_id=existing["user_id"], timestamp=timestamp,
            )
        except Exception as exc:
            raise RiskReviewServiceError("state_conflict", "关联工单未能同步完成，请刷新重试。", 409) from exc

    updated = _record(conn, review_id)
    write_audit_log(
        conn, action="review_risk", actor_id=reviewer_id, target_type="risk_review", target_id=review_id,
        metadata={
            "actor_role": actor["role"], "review_status": status,
            "source_type": existing["source_type"], "source_id": existing["source_id"],
            "risk_level": existing["risk_level"], "safety_route": existing["safety_route"],
            "action_taken": payload["action_taken"], "closed_reason": payload["closed_reason"],
            "review_version": updated["review_version"],
        },
    )
    if receipt:
        store_idempotency_response(
            conn, idempotency_record_id=receipt.id, response_status=200,
            response={"review_id": review_id, "review_version": updated["review_version"], "review_status": status},
        )
    return updated
