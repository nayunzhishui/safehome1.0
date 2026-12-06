"""Goal-setting endpoints."""

from flask import Blueprint, request

from database import ensure_user, get_connection, new_id, now_iso, row_to_dict, rows_to_dicts
from routes.auth_utils import AuthError, auth_error_response, require_role, resolve_actor_user_id
from routes.utils import fail, ok, parse_int, require_fields, require_user_id
from services.research_access_service import participant_scope_clause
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


@bp.post("")
def create_goal():
    payload = request.get_json(silent=True) or {}
    missing = require_fields(payload, ["scene", "smart_goal"])
    if missing:
        return fail("missing_fields", f"缺少必填字段：{', '.join(missing)}")

    try:
        user_id = require_user_id(payload)
    except ValueError as exc:
        return fail("validation_error", str(exc), status=400)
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
        ensure_user(conn, user_id, payload.get("nickname"))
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


@bp.get("")
def list_goals():
    try:
        if str(request.args.get("scope") or "").lower() == "all":
            actor = require_role("admin", "researcher", "supervisor", allow_legacy_admin=False)
            if actor.get("role") not in {"admin", "researcher", "supervisor"}:
                raise AuthError("当前角色没有权限访问该接口", status=403)
            scope, scope_params = participant_scope_clause(actor, "user_id") if actor["role"] == "researcher" else ("1 = 1", [])
        else:
            scope, scope_params = "user_id = ?", [resolve_actor_user_id(request.args.get("user_id"))]
    except AuthError as exc:
        return auth_error_response(exc)
    where, params = [scope], list(scope_params)
    for field in ("status", "scene", "user_id"):
        if field == "user_id" and str(request.args.get("scope") or "").lower() != "all":
            continue
        if request.args.get(field):
            where.append(f"{field} = ?")
            params.append(request.args[field])
    if request.args.get("q"):
        where.append("(smart_goal LIKE ? OR motivation LIKE ? OR scene LIKE ?)")
        params.extend([f"%{request.args['q']}%"] * 3)
    limit = max(1, min(parse_int(request.args.get("limit"), 200) or 200, 200))
    offset = max(0, parse_int(request.args.get("offset"), 0) or 0)
    where_sql = " AND ".join(where)

    with get_connection() as conn:
        counts = {"total": 0, "active": 0, "completed": 0, "paused": 0}
        status_rows = conn.execute(f"SELECT status, COUNT(*) AS count FROM goals WHERE {scope} GROUP BY status", scope_params).fetchall()
        for row in status_rows:
            counts["total"] += row["count"]
            if row["status"] in counts:
                counts[row["status"]] = row["count"]
        total = conn.execute(f"SELECT COUNT(*) AS count FROM goals WHERE {where_sql}", params).fetchone()["count"]
        rows = conn.execute(f"SELECT * FROM goals WHERE {where_sql} ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?", [*params, limit, offset]).fetchall()

    return ok({"items": [public_idempotent_resource(item) for item in rows_to_dicts(rows)], "total": total, "counts": counts, "limit": limit, "offset": offset})
