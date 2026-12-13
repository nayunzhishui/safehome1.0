"""Practice check-in endpoints."""

from flask import Blueprint, current_app, request

from services.participant_safeguard_service import ParticipantSafeguardError, assert_participant_capability, safeguards_enforced
from database import ensure_user, get_connection, load_content_json, new_id, now_iso, row_to_dict, rows_to_dicts, write_audit_log
from routes.auth_utils import AuthError, auth_error_response, require_role, resolve_actor_user_id
from services.research_access_service import participant_scope_clause
from routes.utils import fail, ok, parse_bool, parse_int, require_fields
from services.card_service import list_cards
from services.input_validation_service import bounded_int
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


@bp.post("")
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
        ensure_user(conn, user_id, payload.get("nickname"))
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
            if not any(card.get("id") == payload["card_id"] for card in list_cards(enabled_only=True)):
                # Reject only new writes; an earlier receipt still replays above.
                conn.rollback()
                return fail("card_not_available", "这张训练卡当前未开放，请返回选择可用练习。", status=409)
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
        risk_result = screen_text(
            conn, user_id, "checkin", checkin_id,
            [str(payload.get("reflection") or ""), str(payload.get("skip_reason") or "")],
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


@bp.get("")
def list_checkins():
    scope_all = str(request.args.get("scope") or "").lower() == "all"
    try:
        if scope_all:
            actor = require_role("admin", "researcher", "supervisor", allow_legacy_admin=False)
            if actor.get("role") not in {"admin", "researcher", "supervisor"}:
                raise AuthError("当前角色没有权限访问该接口", status=403)
            scope, scope_params = participant_scope_clause(actor, "c.user_id") if actor["role"] == "researcher" else ("1 = 1", [])
        else:
            user_id = resolve_actor_user_id(request.args.get("user_id"))
            scope, scope_params = "c.user_id = ?", [user_id]
    except AuthError as exc:
        return auth_error_response(exc)
    page = max(1, parse_int(request.args.get("page"), 1) or 1)
    page_size = parse_int(request.args.get("page_size"), None)
    if page_size is None:
        page_size = parse_int(request.args.get("limit"), 50)
    page_size = max(1, min(page_size or 50, 100))
    offset = max(0, parse_int(request.args.get("offset"), (page - 1) * page_size) or 0)
    completed_arg = request.args.get("completed")
    completed_filter = None if completed_arg is None else (1 if parse_bool(completed_arg, False) else 0)
    where_sql = scope
    query_params: list = list(scope_params)
    if completed_filter is not None:
        where_sql += " AND c.completed = ?"
        query_params.append(completed_filter)
    for field in ("user_id", "diary_id"):
        if field == "user_id" and not scope_all:
            continue
        if request.args.get(field):
            where_sql += f" AND c.{field} = ?"
            query_params.append(request.args[field])
    if request.args.get("goal_id"):
        where_sql += " AND EXISTS (SELECT 1 FROM emotion_diaries d WHERE d.id = c.diary_id AND d.user_id = c.user_id AND d.goal_id = ?)"
        query_params.append(request.args["goal_id"])
    if parse_bool(request.args.get("worsened"), False):
        where_sql += " AND c.emotion_after > c.emotion_before"
    if request.args.get("q"):
        where_sql += " AND (c.reflection LIKE ? OR c.skip_reason LIKE ? OR c.card_id LIKE ?)"
        query_params.extend([f"%{request.args['q']}%"] * 3)

    with get_connection() as conn:
        summary = dict(conn.execute(f"""
            SELECT COUNT(*) AS total,
                   COUNT(CASE WHEN completed = 1 THEN 1 END) AS completed,
                   COUNT(CASE WHEN completed = 0 THEN 1 END) AS skipped,
                   AVG(emotion_after - emotion_before) AS avg_delta,
                   COUNT(CASE WHEN emotion_after > emotion_before THEN 1 END) AS worsened_count
            FROM checkins c WHERE {scope}
        """, scope_params).fetchone())
        summary["avg_delta"] = float(summary["avg_delta"]) if summary["avg_delta"] is not None else None
        summary["completion_rate"] = summary["completed"] / summary["total"] if summary["total"] else 0
        total_row = conn.execute(
            f"SELECT COUNT(*) AS count FROM checkins c WHERE {where_sql}",
            tuple(query_params),
        ).fetchone()
        total = int(total_row["count"] if total_row else 0)
        rows = conn.execute(
            f"""
            SELECT c.*, u.anonymous_id FROM checkins c
            LEFT JOIN users u ON u.id = c.user_id
            WHERE {where_sql}
            ORDER BY c.created_at DESC, c.id DESC
            LIMIT ? OFFSET ?
            """,
            (*query_params, page_size, offset),
        ).fetchall()
        effective_cards = [] if scope_all else _effective_cards(conn, user_id)

    cards = {
        card.get("id"): card
        for card in load_content_json("training_cards.json").get("cards", [])
        if card.get("id")
    }
    for entry in effective_cards:
        entry["card_title"] = _card_title(cards.get(entry["card_id"], {}), entry["card_id"])
        if entry["avg_cooling_delta"] is not None:
            entry["avg_cooling_delta"] = float(entry["avg_cooling_delta"])
    items = []
    for row in rows_to_dicts(rows):
        row = public_idempotent_resource(row)
        card = cards.get(row.get("card_id"), {})
        items.append(
            {
                **row,
                "pre_intensity": row.get("emotion_before"),
                "post_intensity": row.get("emotion_after"),
                "intensity_delta": row["emotion_after"] - row["emotion_before"] if isinstance(row.get("emotion_before"), int) and isinstance(row.get("emotion_after"), int) else None,
                "card_title": _card_title(card, row.get("card_id")),
                "card_duration_minutes": card.get("duration_minutes"),
                "card_safety_level": card.get("safety_level"),
            }
        )

    return ok(
        {
            "items": items,
            "page": page,
            "page_size": page_size,
            "total": total,
            "counts": summary,
            **({} if scope_all else {"effective_cards": effective_cards}),
            "offset": offset,
            "has_more": offset + len(items) < total,
        }
    )


def _effective_cards(conn, user_id):
    # MySQL enforces the INTEGER columns. SQLite can also hold legacy non-integer values.
    delta = "emotion_before - emotion_after"
    if getattr(conn, "provider", "sqlite") == "sqlite":
        delta = f"CASE WHEN typeof(emotion_before) = 'integer' AND typeof(emotion_after) = 'integer' THEN {delta} END"
    rows = conn.execute(f"""
        SELECT card_id, COUNT(*) AS completed_count, COUNT(cooling) AS measured_count,
               ROUND(AVG(cooling), 2) AS avg_cooling_delta,
               COUNT(CASE WHEN cooling > 0 THEN 1 END) AS improved_count,
               MAX(created_at) AS last_completed_at
        FROM (
            SELECT card_id, created_at, {delta} AS cooling
            FROM checkins WHERE user_id = ? AND completed = 1
        ) AS completed_cards
        GROUP BY card_id
        ORDER BY (improved_count > 0) DESC, COALESCE(avg_cooling_delta, -999) DESC,
                 completed_count DESC, last_completed_at DESC
        LIMIT 10
    """, (user_id,)).fetchall()
    return rows_to_dicts(rows)


def _card_title(card, card_id):
    return str(card.get("user_facing_title") or "").strip() or str(card.get("title") or "").strip() or card_id
