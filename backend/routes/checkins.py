"""Practice check-in endpoints."""

import re
from functools import partial

from flask import Blueprint, current_app, request

from services.participant_safeguard_service import ParticipantSafeguardError, assert_participant_capability, safeguards_enforced
from database import ensure_user_exists, update_user_nickname, get_connection, load_content_json, new_id, now_iso, row_to_dict, rows_to_dicts, write_audit_log
from routes.auth_utils import AuthError, auth_error_response, require_role, resolve_actor_user_id
from services.checkin_query_service import (
    build_checkin_filter_clauses,
    checkin_anonymous_id,
    checkin_delta_expression,
    checkin_workbench_summary,
    fetch_checkin_risk_map,
    mask_checkin_text,
    mask_checkin_workbench_fields,
    resolve_checkin_anonymous_user_ids,
)
from services.field_crypto_service import decrypt_diary_fields
from services.research_access_service import has_staff_record_access, staff_record_scope_clause
from routes.utils import fail, ok, parse_bool, parse_int, require_fields
from routes.diaries import retry_mysql_lock_conflicts
from services.card_service import CardCatalogUnavailableError, list_cards as _list_cards
from services.input_validation_service import InputValidationError, bounded_int
from services.risk_review_service import screen_text
from services.idempotency_service import (
    IdempotencyConflictError,
    IdempotencyValidationError,
    canonical_request_hash,
    public_idempotent_resource,
    record_side_effect,
    reserve_idempotency,
    store_idempotency_response,
)

bp = Blueprint("checkins", __name__, url_prefix="/api/checkins")


# The card service reuses the active MySQL connection. Never mistake a DB outage
# for an empty catalog, and do not re-check availability when replaying a receipt.
list_cards = partial(_list_cards, raise_on_unavailable=True)


@bp.post("")
@retry_mysql_lock_conflicts
def create_checkin():
    raw = request.get_json(silent=True)
    payload = raw if isinstance(raw, dict) else {}
    missing = require_fields(payload, ["card_id"])
    if missing:
        return fail("missing_fields", f"缺少必填字段：{', '.join(missing)}")

    try:
        user_id = resolve_actor_user_id(payload=payload)
    except AuthError as exc:
        return auth_error_response(exc)
    if safeguards_enforced():
        try:
            assert_participant_capability(user_id, "sensitive_text")
        except ParticipantSafeguardError as exc:
            return fail(exc.code, exc.message, status=exc.status, details=exc.details)
    timestamp = now_iso()
    checkin_id = new_id("checkin")
    submission_id = str(request.headers.get("Idempotency-Key") or payload.get("client_submission_id") or "").strip()
    if len(submission_id) > 120:
        return fail("validation_error", "提交标识不能超过120个字符。", status=400)
    completed = parse_bool(payload.get("completed"), True)
    before = bounded_int(payload.get("emotion_before"), "emotion_before", minimum=0, maximum=10)
    after = bounded_int(payload.get("emotion_after"), "emotion_after", minimum=0, maximum=10)
    idempotency_payload = {
        "card_id": payload["card_id"],
        "diary_id": payload.get("diary_id"),
        "completed": completed,
        "emotion_before": before,
        "emotion_after": after,
        "reflection": str(payload.get("reflection") or ""),
        "helpfulness_rating": payload.get("helpfulness_rating"),
        "skip_reason": payload.get("skip_reason"),
        "source_recommendation_id": payload.get("source_recommendation_id"),
        "before_thermometer_id": payload.get("before_thermometer_id"),
        "after_thermometer_id": payload.get("after_thermometer_id"),
    }
    try:
        request_hash = canonical_request_hash(
            actor_id=user_id,
            endpoint="POST /api/checkins",
            version="v1",
            payload=idempotency_payload,
        ) if submission_id else None
    except IdempotencyValidationError as exc:
        return fail(exc.code, exc.message, status=400)

    with get_connection() as conn:
        ensure_user_exists(conn, user_id)
        reservation = None
        if submission_id:
            try:
                reservation = reserve_idempotency(
                    conn,
                    actor_id=user_id,
                    endpoint="POST /api/checkins",
                    idempotency_key=submission_id,
                    request_hash=request_hash,
                    resource_type="checkin",
                    resource_id=checkin_id,
                )
            except IdempotencyConflictError:
                return fail("idempotency_conflict", "该提交标识已用于另一份练习记录。", status=409)
            if not reservation.created:
                if reservation.response is not None:
                    item = public_idempotent_resource(reservation.response)
                    item["idempotency_replayed"] = True
                    return ok(item)
                existing = conn.execute(
                    "SELECT * FROM checkins WHERE id = ? AND user_id = ?",
                    (reservation.resource_id, user_id),
                ).fetchone()
                if existing is None:
                    return fail("idempotency_state_conflict", "原提交结果不可用。", status=409)
                item = public_idempotent_resource(row_to_dict(existing))
                item["idempotency_replayed"] = True
                return ok(item)
        if str(current_app.config.get("APP_ENV", "development")).lower() == "production":
            try:
                cards = list_cards(enabled_only=True)
            except CardCatalogUnavailableError:
                conn.rollback()
                return fail("card_catalog_unavailable", "训练卡目录暂时不可用，请稍后再试。", status=503)
            if not any(card.get("id") == payload["card_id"] for card in cards):
                # Reject only new writes; an earlier receipt still replays above.
                conn.rollback()
                return fail("card_not_available", "这张训练卡当前未开放，请返回选择可用练习。", status=409)
        update_user_nickname(conn, user_id, payload.get("nickname"))
        conn.execute(
            """
            INSERT INTO checkins (
                id, user_id, card_id, diary_id, completed, emotion_before,
                emotion_after, reflection, helpfulness_rating, skip_reason,
                source_recommendation_id, before_thermometer_id,
                after_thermometer_id, client_submission_id, request_hash, created_at
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                checkin_id,
                user_id,
                payload["card_id"],
                payload.get("diary_id"),
                1 if completed else 0,
                before,
                after,
                payload.get("reflection"),
                payload.get("helpfulness_rating"),
                payload.get("skip_reason"),
                payload.get("source_recommendation_id"),
                payload.get("before_thermometer_id"),
                payload.get("after_thermometer_id"),
                submission_id or None,
                request_hash,
                timestamp,
            ),
        )
        event_name = "journey_action_completed" if completed else "journey_action_skipped"
        should_write_audit = reservation is None or record_side_effect(
            conn,
            idempotency_record_id=reservation.id,
            effect_type="audit",
            effect_key=f"product_event_{event_name}",
            status="committed",
            metadata={"resource_id": checkin_id},
        )
        # Match diary writes: lock individual risk state before the shared audit tail.
        risk_result = screen_text(
            conn, user_id, "checkin", checkin_id,
            [str(payload.get("reflection") or ""), str(payload.get("skip_reason") or "")],
        )
        if should_write_audit:
            write_audit_log(
                conn,
                f"product_event_{event_name}",
                user_id,
                "product_event",
                submission_id or checkin_id,
                {
                    "event_name": event_name,
                    "action": "practice_due",
                    "stage": "training",
                    "status": "completed" if completed else "skipped",
                    "source": "today_journey",
                },
            )
        row = conn.execute("SELECT * FROM checkins WHERE id = ?", (checkin_id,)).fetchone()
        item = public_idempotent_resource(row_to_dict(row))
        item["idempotency_replayed"] = False
        item["risk_level"] = risk_result["risk_level"]
        if risk_result.get("risk_level") == "high":
            item["safe_response"] = risk_result.get("safe_response")
        if submission_id:
            store_idempotency_response(
                conn,
                idempotency_record_id=reservation.id,
                response=item,
                response_status=201,
            )
        conn.commit()

    return ok(item, status=201)


def _card_index():
    return {
        card["id"]: card for card in load_content_json("training_cards.json").get("cards", [])
        if card.get("id")
    }


def _with_card_and_intensity(item, cards):
    card = cards.get(item["card_id"], {})
    before, after = item["emotion_before"], item["emotion_after"]
    return {
        **item,
        "pre_intensity": before,
        "post_intensity": after,
        "intensity_delta": after - before if isinstance(before, int) and isinstance(after, int) else None,
        "card_title": _card_title(card, item["card_id"]),
        "card_duration_minutes": card.get("duration_minutes"),
        "card_safety_level": card.get("safety_level"),
    }


_STAFF_SELECT = """
    SELECT c.id, c.user_id, c.card_id, c.diary_id, d.goal_id, c.completed, c.emotion_before,
           c.emotion_after, c.helpfulness_rating, c.reflection, c.skip_reason, c.created_at
    FROM checkins c LEFT JOIN emotion_diaries d ON d.id = c.diary_id AND d.user_id = c.user_id
"""


def _masked_checkin(row, cards):
    item, count = mask_checkin_workbench_fields(row)
    item["anonymous_id"] = checkin_anonymous_id(item.pop("user_id"))
    item["identifiers_masked"] = count
    # Keep legacy non-numeric SQLite values out of staff projections as well as averages.
    for key in ("emotion_before", "emotion_after"):
        if not isinstance(item[key], int):
            item[key] = None
    item = _with_card_and_intensity(item, cards)
    for key in ("card_id", "card_title", "diary_id", "goal_id"):
        if item[key]:
            item[key] = mask_checkin_text(item[key])[0]
    return item


def _checkin_page(conn, where, params, limit, offset, workbench, keyword, cards):
    select = _STAFF_SELECT if workbench else """
        SELECT c.*, u.anonymous_id FROM checkins c LEFT JOIN users u ON u.id = c.user_id
    """
    ordered = f"{select} WHERE {where} ORDER BY c.created_at DESC, c.id DESC"
    if workbench and keyword:
        # Count matches on masked text, retaining only one page in memory.
        items, total = [], 0
        needle = keyword.casefold()
        fields = ("card_title", "card_id", "reflection", "skip_reason", "helpfulness_rating", "id")
        for row in conn.execute(ordered, params):
            item = _masked_checkin(row, cards)
            if not any(needle in (item[key] or "").casefold() for key in fields):
                continue
            if offset <= total < offset + limit:
                items.append(item)
            total += 1
    else:
        total = conn.execute(f"SELECT COUNT(*) AS count FROM checkins c WHERE {where}", params).fetchone()["count"]
        rows = conn.execute(f"{ordered} LIMIT ? OFFSET ?", [*params, limit, offset]).fetchall()
        if not workbench:
            return [_with_card_and_intensity(public_idempotent_resource(dict(row)), cards) for row in rows], total
        items = [_masked_checkin(row, cards) for row in rows]
    risks = fetch_checkin_risk_map(conn, [item["id"] for item in items])
    for item in items:
        item["reflection_excerpt"] = (item.pop("reflection") or "")[:160]
        item["skip_reason_excerpt"] = (item.pop("skip_reason") or "")[:120]
        risk = risks[item["id"]]
        item.update({key: risk[key] for key in (
            "risk_level", "requires_review", "open_review", "review_id", "review_status", "safety_route",
        )})
    return items, total


def _available_cards(conn, base_scope, base_params, cards):
    rows = conn.execute(f"""
        SELECT c.card_id, COUNT(*) AS count FROM checkins c WHERE {base_scope}
        GROUP BY c.card_id ORDER BY count DESC, c.card_id ASC
    """, base_params)
    return [
        {
            "card_id": mask_checkin_text(row["card_id"])[0],
            "card_title": mask_checkin_text(_card_title(cards.get(row["card_id"], {}), row["card_id"]))[0],
            "count": row["count"],
        }
        for row in rows
    ]


def _checkin_counts(conn, base_scope, base_params):
    delta = checkin_delta_expression(conn)
    counts = dict(conn.execute(f"""
        SELECT COUNT(*) AS total,
               COUNT(CASE WHEN completed = 1 THEN 1 END) AS completed,
               COUNT(CASE WHEN completed = 0 THEN 1 END) AS skipped,
               AVG({delta}) AS avg_delta,
               COUNT(CASE WHEN ({delta}) > 0 THEN 1 END) AS worsened_count
        FROM checkins c WHERE {base_scope}
    """, base_params).fetchone())
    if counts["avg_delta"] is not None:
        counts["avg_delta"] = float(counts["avg_delta"])
    counts["completion_rate"] = counts["completed"] / counts["total"] if counts["total"] else 0.0
    return counts


def _self_filters(args):
    # Preserve the original participant filters and Boolean spellings. Staff-only
    # criteria (particularly internal risk reviews) must not affect this query.
    filters = {key: args.get(key) for key in ("diary_id", "goal_id", "q")}
    for field in ("completed", "worsened"):
        raw = args.get(field, "").strip()
        if raw:
            filters[field] = parse_bool(raw, False)
    return filters


@bp.get("")
def list_checkins():
    args = request.args
    view = args.get("view", "").strip()
    if view not in {"", "workbench"}:
        return fail("validation_error", "不支持的练习视图。", status=400, details={"field": "view"})
    workbench = view == "workbench"
    scope_all = args.get("scope", "").strip().lower() == "all"
    try:
        if scope_all:
            actor = require_role("admin", "researcher", "supervisor", allow_legacy_admin=False)
            base_scope, base_params = staff_record_scope_clause(actor, "c.user_id", require_research_consent=True)
        elif workbench:
            return fail("forbidden", "工作台仅限工作人员在授权范围内访问。", status=403)
        else:
            user_id = resolve_actor_user_id(args.get("user_id"))
            base_scope, base_params = "c.user_id = ?", [user_id]
    except AuthError as exc:
        return auth_error_response(exc)
    page = max(1, parse_int(args.get("page"), 1) or 1)
    page_size = parse_int(args.get("page_size"), None)
    if page_size is None:
        page_size = parse_int(args.get("limit"), 50)
    page_size = max(1, min(page_size or 50, 100))
    offset = max(0, parse_int(args.get("offset"), (page - 1) * page_size) or 0)
    if offset > 2**63 - 1:
        return fail("validation_error", "分页偏移超出范围。", status=400, details={"field": "offset"})
    keyword = args.get("q", "").strip()
    anonymous_q = keyword if workbench and re.fullmatch(r"anon_[0-9a-f]{4,16}", keyword, re.I) else ""
    with get_connection() as conn:
        try:
            criteria = args if scope_all else _self_filters(args)
            filters, values = build_checkin_filter_clauses(
                criteria, table_alias="c",
                allow_user_id=scope_all, allow_keyword=not workbench,
            )
            if len(keyword) > 60:
                raise InputValidationError("q", "关键词不能超过60个字符。")
            if scope_all:
                for anonymous in (args.get("anonymous_id", "").strip(), anonymous_q):
                    if anonymous:
                        ids = resolve_checkin_anonymous_user_ids(conn, anonymous, base_scope, base_params, table="c")
                        filters.append(f"c.user_id IN ({', '.join('?' for _ in ids)})" if ids else "1 = 0")
                        values.extend(ids)
            if getattr(conn, "provider", "sqlite") == "sqlite" and parse_bool(criteria.get("worsened")):
                filters.append("typeof(c.emotion_before) = 'integer' AND typeof(c.emotion_after) = 'integer'")
        except InputValidationError as exc:
            return fail("validation_error", exc.message, status=400, details={"field": exc.field})

        cards = _card_index()
        items, total = _checkin_page(
            conn, " AND ".join([base_scope, *filters]), [*base_params, *values], page_size, offset,
            workbench, "" if anonymous_q else keyword, cards,
        )
        result = {
            "items": items, "page": page, "page_size": page_size, "total": total,
            "counts": _checkin_counts(conn, base_scope, base_params),
            "offset": offset, "has_more": offset + len(items) < total,
        }
        if workbench:
            result["available_cards"] = _available_cards(conn, base_scope, base_params, cards)
            result["workbench_summary"] = checkin_workbench_summary(conn, base_scope, base_params)
        if scope_all:
            write_audit_log(
                conn, action="list_checkins_admin", actor_id=actor["id"], target_type="checkins", target_id="all",
                metadata={"route": "/api/checkins", "limit": page_size, "offset": offset, "row_count": len(items),
                          "view": view, "has_keyword": bool(keyword)},
            )
            conn.commit()
        else:
            result["effective_cards"] = _effective_cards(conn, user_id)
            for entry in result["effective_cards"]:
                entry["card_title"] = _card_title(cards.get(entry["card_id"], {}), entry["card_id"])
                if entry["avg_cooling_delta"] is not None:
                    entry["avg_cooling_delta"] = float(entry["avg_cooling_delta"])
    return ok(result)


def _linked_diary(conn, diary_id, user_id):
    if not diary_id:
        return None
    row = conn.execute("""
        SELECT id, scene, parent_emotion, parent_emotion_intensity, event_description, goal_id, created_at
        FROM emotion_diaries WHERE id = ? AND user_id = ?
    """, (diary_id, user_id)).fetchone()
    if row is None:
        return None
    diary = decrypt_diary_fields(row)
    diary["scene"] = mask_checkin_text(diary["scene"])[0]
    diary["parent_emotion"] = mask_checkin_text(diary["parent_emotion"])[0]
    diary["event_excerpt"] = mask_checkin_text(diary.pop("event_description"))[0][:140]
    return diary


def _linked_goal(conn, goal_id, user_id):
    if not goal_id:
        return None
    row = conn.execute("""
        SELECT id, scene, status, smart_goal, created_at FROM goals WHERE id = ? AND user_id = ?
    """, (goal_id, user_id)).fetchone()
    if row is None:
        return None
    goal = dict(row)
    goal["scene"] = mask_checkin_text(goal["scene"])[0]
    goal["smart_goal_excerpt"] = mask_checkin_text(goal.pop("smart_goal"))[0][:140]
    return goal


@bp.get("/admin/<checkin_id>")
def checkin_admin_detail(checkin_id: str):
    try:
        actor = require_role("admin", "researcher", "supervisor", allow_legacy_admin=False)
    except AuthError as exc:
        return auth_error_response(exc)
    with get_connection() as conn:
        row = conn.execute(_STAFF_SELECT + " WHERE c.id = ?", (checkin_id,)).fetchone()
        if row is None or not has_staff_record_access(
            conn, actor, str(row["user_id"]), require_research_consent=True,
        ):
            return fail("not_found", "没有找到对应的练习记录。", status=404)
        checkin_id = row["id"]
        formal_role = str(actor.get("original_role") or actor.get("role") or "")
        risk = fetch_checkin_risk_map(conn, [checkin_id])[checkin_id]
        risk["can_open_review"] = formal_role in {"admin", "supervisor"}
        diary = _linked_diary(conn, row["diary_id"], row["user_id"])
        result = {
            "checkin": _masked_checkin(row, _card_index()),
            "risk_summary": risk,
            "linked_diary": diary,
            "linked_goal": _linked_goal(conn, diary["goal_id"], row["user_id"]) if diary else None,
        }
        write_audit_log(
            conn, action="checkin_detail_viewed", actor_id=actor["id"], target_type="checkins", target_id=checkin_id,
        )
        conn.commit()
    return ok(result)


def _effective_cards(conn, user_id):
    # MySQL enforces the INTEGER columns. SQLite can also hold legacy non-integer values.
    delta = "emotion_before - emotion_after"
    if getattr(conn, "provider", "sqlite") == "sqlite":
        delta = f"CASE WHEN typeof(emotion_before) = 'integer' AND typeof(emotion_after) = 'integer' THEN {delta} END"
    rows = conn.execute(f"""
        SELECT card_id, completed_count, measured_count, avg_cooling_delta, improved_count, last_completed_at
        FROM (
            SELECT card_id, COUNT(*) AS completed_count, COUNT(cooling) AS measured_count,
                   ROUND(AVG(cooling), 2) AS avg_cooling_delta,
                   COUNT(CASE WHEN cooling > 0 THEN 1 END) AS improved_count,
                   MAX(created_at) AS last_completed_at
            FROM (
                SELECT card_id, created_at, {delta} AS cooling
                FROM checkins WHERE user_id = ? AND completed = 1
            ) AS completed_cards
            GROUP BY card_id
        ) AS stats
        ORDER BY (improved_count > 0) DESC, COALESCE(avg_cooling_delta, -999) DESC,
                 completed_count DESC, last_completed_at DESC
        LIMIT 10
    """, (user_id,)).fetchall()
    return rows_to_dicts(rows)


def _card_title(card, card_id):
    return str(card.get("user_facing_title") or "").strip() or str(card.get("title") or "").strip() or card_id
