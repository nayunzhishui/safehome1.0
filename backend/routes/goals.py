"""Goal-setting endpoints."""

import re

from flask import Blueprint, request

from database import ensure_user_exists, update_user_nickname, get_connection, new_id, now_iso, row_to_dict, rows_to_dicts, write_audit_log
from routes.auth_utils import AuthError, auth_error_response, require_role, resolve_actor_user_id
from routes.utils import fail, ok, parse_int, require_fields
from services.goal_query_service import (
    build_goal_filter_clauses,
    fetch_goal_risk_map,
    goal_anonymous_id,
    goal_workbench_summary,
    mask_goal_text,
    mask_goal_workbench_fields,
    resolve_goal_anonymous_user_ids,
)
from services.input_validation_service import InputValidationError
from services.research_access_service import has_staff_record_access, staff_record_scope_clause
from services.participant_safeguard_service import (
    ParticipantSafeguardError,
    assert_participant_capability,
    safeguards_enforced,
)
from services.risk_review_service import screen_text
from services.idempotency_service import (
    IdempotencyConflictError,
    IdempotencyValidationError,
    canonical_request_hash,
    public_idempotent_resource,
    reserve_idempotency,
    store_idempotency_response,
)

bp = Blueprint("goals", __name__, url_prefix="/api/goals")
GOAL_KEYWORD_SCAN_LIMIT = 500


@bp.post("")
def create_goal():
    payload = request.get_json(silent=True) or {}
    missing = require_fields(payload, ["scene", "smart_goal"])
    if missing:
        return fail("missing_fields", f"缺少必填字段：{', '.join(missing)}")

    try:
        user_id = resolve_actor_user_id(payload=payload, allow_dev_fallback=True)
    except AuthError as exc:
        return auth_error_response(exc)
    if safeguards_enforced():
        try:
            assert_participant_capability(user_id, "sensitive_text")
        except ParticipantSafeguardError as exc:
            return fail(exc.code, exc.message, status=exc.status, details=exc.details)
    timestamp = now_iso()
    goal_id = new_id("goal")
    submission_id = str(request.headers.get("Idempotency-Key") or payload.get("client_submission_id") or "").strip()
    if len(submission_id) > 120:
        return fail("validation_error", "提交标识不能超过120个字符。", status=400)
    idempotency_payload = {
        "scene": payload["scene"],
        "smart_goal": payload["smart_goal"],
        "motivation": payload.get("motivation"),
        "start_date": payload.get("start_date"),
        "status": payload.get("status", "active"),
    }
    try:
        request_hash = canonical_request_hash(
            actor_id=user_id,
            endpoint="POST /api/goals",
            version="v1",
            payload=idempotency_payload,
        ) if submission_id else None
    except IdempotencyValidationError as exc:
        return fail(exc.code, exc.message, status=400)

    with get_connection() as conn:
        ensure_user_exists(conn, user_id)
        if submission_id:
            try:
                reservation = reserve_idempotency(
                    conn,
                    actor_id=user_id,
                    endpoint="POST /api/goals",
                    idempotency_key=submission_id,
                    request_hash=request_hash,
                    resource_type="goal",
                    resource_id=goal_id,
                )
            except IdempotencyConflictError:
                return fail("idempotency_conflict", "该提交标识已用于另一份目标。", status=409)
            if not reservation.created:
                if reservation.response is not None:
                    item = public_idempotent_resource(reservation.response)
                    item["idempotency_replayed"] = True
                    return ok(item)
                existing = conn.execute(
                    "SELECT * FROM goals WHERE id = ? AND user_id = ?",
                    (reservation.resource_id, user_id),
                ).fetchone()
                if existing is None:
                    return fail("idempotency_state_conflict", "原提交结果不可用。", status=409)
                item = public_idempotent_resource(row_to_dict(existing))
                item["idempotency_replayed"] = True
                return ok(item)
        update_user_nickname(conn, user_id, payload.get("nickname"))
        conn.execute(
            """
            INSERT INTO goals (
                id, user_id, scene, smart_goal, motivation, start_date,
                status, client_submission_id, request_hash, created_at, updated_at
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                goal_id,
                user_id,
                payload["scene"],
                payload["smart_goal"],
                payload.get("motivation"),
                payload.get("start_date"),
                payload.get("status", "active"),
                submission_id or None,
                request_hash,
                timestamp,
                timestamp,
            ),
        )
        risk_result = screen_text(
            conn, user_id, "goal", goal_id,
            [str(payload.get(field) or "") for field in ("scene", "smart_goal", "motivation")],
        )
        row = conn.execute("SELECT * FROM goals WHERE id = ?", (goal_id,)).fetchone()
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


_GOAL_COLUMNS = "id, user_id, scene, smart_goal, motivation, start_date, status, created_at, updated_at"


def _masked_goal(row):
    item, count = mask_goal_workbench_fields(dict(row))
    item["anonymous_id"] = goal_anonymous_id(item.pop("user_id"))
    item["identifiers_masked"] = count
    return item


def _workbench_items(conn, items):
    if not items:
        return []
    ids = [item["id"] for item in items]
    risks = fetch_goal_risk_map(conn, ids)
    rows = conn.execute(f"""
        SELECT g.id, COUNT(DISTINCT d.id) AS diary_count, COUNT(c.id) AS checkin_total,
               COUNT(CASE WHEN c.completed = 1 THEN 1 END) AS checkin_completed
        FROM goals g
        LEFT JOIN emotion_diaries d ON d.goal_id = g.id AND d.user_id = g.user_id
        LEFT JOIN checkins c ON c.diary_id = d.id AND c.user_id = d.user_id
        WHERE g.id IN ({", ".join("?" for _ in ids)})
        GROUP BY g.id
    """, ids).fetchall()
    progress = {row["id"]: dict(row) for row in rows}
    for item in items:
        item["smart_goal_excerpt"] = (item.pop("smart_goal") or "")[:160]
        item["motivation_excerpt"] = (item.pop("motivation") or "")[:120]
        item.update(progress[item["id"]])
        risk = risks[item["id"]]
        item.update({field: risk[field] for field in (
            "risk_level", "requires_review", "open_review", "review_id", "review_status", "safety_route",
        )})
    return items


def _workbench_scenes(conn, base_scope, base_params):
    rows = conn.execute(
        f"SELECT DISTINCT scene FROM goals WHERE {base_scope} AND scene <> ''", base_params,
    ).fetchall()
    return sorted({mask_goal_text(row["scene"])[0].strip() for row in rows} - {""})


def _goal_page(conn, where, params, limit, offset, workbench, keyword, scene):
    columns = _GOAL_COLUMNS if workbench else "*"
    select = f"SELECT {columns} FROM goals WHERE {where} ORDER BY created_at DESC, id DESC"
    if workbench and (keyword or scene):
        # Apply the scope in SQL first, then search only masked text within a bounded window.
        items, total = [], 0
        needle = keyword.casefold()
        rows = conn.execute(f"{select} LIMIT ?", [*params, GOAL_KEYWORD_SCAN_LIMIT + 1]).fetchall()
        for row in rows[:GOAL_KEYWORD_SCAN_LIMIT]:
            item = _masked_goal(row)
            if scene and item["scene"].strip() != scene:
                continue
            if needle and not any(needle in (item[key] or "").casefold()
                                  for key in ("scene", "smart_goal", "motivation", "id")):
                continue
            if offset <= total < offset + limit:
                items.append(item)
            total += 1
        return items, total, len(rows) > GOAL_KEYWORD_SCAN_LIMIT
    total = conn.execute(f"SELECT COUNT(*) AS count FROM goals WHERE {where}", params).fetchone()["count"]
    rows = conn.execute(f"{select} LIMIT ? OFFSET ?", [*params, limit, offset]).fetchall()
    if workbench:
        return [_masked_goal(row) for row in rows], total, False
    return [public_idempotent_resource(item) for item in rows_to_dicts(rows)], total, False


@bp.get("")
def list_goals():
    args = request.args
    view = args.get("view", "").strip()
    if view not in {"", "workbench"}:
        return fail("validation_error", "不支持的目标视图。", status=400, details={"field": "view"})
    workbench = view == "workbench"
    admin_actor = None
    try:
        if args.get("scope", "").strip().lower() == "all":
            admin_actor = require_role("researcher", "supervisor", "admin", allow_legacy_admin=False)
            base_scope, base_params = staff_record_scope_clause(
                admin_actor, "goals.user_id", require_research_consent=True,
            )
        elif workbench:
            return fail("forbidden", "工作台仅限工作人员在授权范围内访问。", status=403)
        else:
            base_scope, base_params = "goals.user_id = ?", [resolve_actor_user_id(args.get("user_id"))]
    except AuthError as exc:
        return auth_error_response(exc)

    limit = max(1, min(parse_int(args.get("limit"), 200) or 200, 200))
    offset = max(0, parse_int(args.get("offset"), 0) or 0)
    if offset > 2**63 - 1:
        return fail("validation_error", "分页偏移超出范围。", status=400, details={"field": "offset"})
    keyword = args.get("q", "").strip()
    scene = args.get("scene", "").strip()
    with get_connection() as conn:
        try:
            # Staff scene options are masked too: never filter them against the original PII.
            filters, values = build_goal_filter_clauses(
                {**args, "scene": ""} if workbench else args,
                allow_user_id=bool(admin_actor), allow_keyword=not workbench,
            )
            if len(keyword) > 60:
                raise InputValidationError("q", "关键词不能超过60个字符。")
            anonymous_q = keyword if workbench and re.fullmatch(r"anon_[0-9a-f]{4,16}", keyword, re.I) else ""
            if admin_actor:
                for anonymous in (args.get("anonymous_id", "").strip(), anonymous_q):
                    if anonymous:
                        ids = resolve_goal_anonymous_user_ids(conn, anonymous, base_scope, base_params)
                        filters.append(f"goals.user_id IN ({', '.join('?' for _ in ids)})" if ids else "1 = 0")
                        values.extend(ids)
        except InputValidationError as exc:
            return fail("validation_error", exc.message, status=400, details={"field": exc.field})

        counts = dict(conn.execute(f"""
            SELECT COUNT(*) AS total,
                   COUNT(CASE WHEN status = 'active' THEN 1 END) AS active,
                   COUNT(CASE WHEN status IN ('done', 'completed') THEN 1 END) AS completed,
                   COUNT(CASE WHEN status = 'paused' THEN 1 END) AS paused
            FROM goals WHERE {base_scope}
        """, base_params).fetchone())
        items, total, keyword_truncated = _goal_page(
            conn, " AND ".join([base_scope, *filters]), [*base_params, *values],
            limit, offset, workbench, "" if anonymous_q else keyword, scene,
        )
        result = {"items": items, "total": total, "counts": counts, "limit": limit, "offset": offset}
        if admin_actor:
            if workbench:
                result.update(
                    items=_workbench_items(conn, items),
                    has_more=offset + len(items) < total,
                    keyword_truncated=keyword_truncated,
                    keyword_scan_limit=GOAL_KEYWORD_SCAN_LIMIT,
                    available_scenes=_workbench_scenes(conn, base_scope, base_params),
                    workbench_summary=goal_workbench_summary(conn, base_scope, base_params),
                )
            write_audit_log(
                conn, action="list_goals_admin", actor_id=admin_actor["id"], target_type="goals", target_id="all",
                metadata={
                    "route": "/api/goals", "limit": limit, "offset": offset, "row_count": len(items),
                    "view": view, "has_keyword": bool(keyword),
                },
            )
            conn.commit()
    return ok(result)


def _linked_checkins(conn, goal_id, user_id):
    params = (goal_id, user_id)
    scope = """
        FROM checkins c JOIN emotion_diaries d ON d.id = c.diary_id AND d.user_id = c.user_id
        WHERE d.goal_id = ? AND d.user_id = ?
    """
    progress = dict(conn.execute(f"""
        SELECT COUNT(*) AS total,
               COUNT(CASE WHEN c.completed = 1 THEN 1 END) AS completed,
               COUNT(CASE WHEN c.completed = 0 THEN 1 END) AS skipped,
               COUNT(CASE WHEN c.emotion_after > c.emotion_before THEN 1 END) AS worsened_count,
               AVG(c.emotion_after - c.emotion_before) AS avg_delta
        {scope}
    """, params).fetchone())
    progress["completion_rate"] = progress["completed"] / progress["total"] if progress["total"] else 0.0
    if progress["avg_delta"] is not None:
        progress["avg_delta"] = float(progress["avg_delta"])
    rows = conn.execute(f"""
        SELECT c.id, c.card_id, c.completed, c.emotion_before, c.emotion_after,
               c.emotion_after - c.emotion_before AS intensity_delta, c.reflection, c.created_at
        {scope} ORDER BY c.created_at DESC, c.id DESC LIMIT 5
    """, params).fetchall()
    recent = []
    for row in rows:
        entry = dict(row)
        entry["reflection_excerpt"] = mask_goal_text(entry.pop("reflection") or "")[0][:100]
        recent.append(entry)
    return progress, recent


@bp.get("/admin/<goal_id>")
def goal_admin_detail(goal_id: str):
    try:
        actor = require_role("researcher", "supervisor", "admin", allow_legacy_admin=False)
    except AuthError as exc:
        return auth_error_response(exc)

    with get_connection() as conn:
        row = conn.execute(f"SELECT {_GOAL_COLUMNS} FROM goals WHERE id = ?", (goal_id,)).fetchone()
        if row is None or not has_staff_record_access(
            conn, actor, str(row["user_id"]), require_research_consent=True,
        ):
            return fail("not_found", "没有找到对应的目标。", status=404)
        goal_id = row["id"]
        formal_role = str(actor.get("original_role") or actor.get("role") or "")
        risk = fetch_goal_risk_map(conn, [goal_id])[goal_id]
        risk["can_open_review"] = formal_role in {"admin", "supervisor"}
        progress, recent = _linked_checkins(conn, goal_id, row["user_id"])
        diaries = conn.execute(
            "SELECT COUNT(*) AS count FROM emotion_diaries WHERE goal_id = ? AND user_id = ?",
            (goal_id, row["user_id"]),
        ).fetchone()["count"]
        result = {
            "goal": _masked_goal(row), "risk_summary": risk, "checkin_progress": progress,
            "recent_diaries_count": diaries, "recent_checkins": recent,
        }
        write_audit_log(
            conn, action="goal_detail_viewed", actor_id=actor["id"], target_type="goals", target_id=goal_id,
        )
        conn.commit()
    return ok(result)
