"""Emotion diary endpoints."""

from flask import Blueprint, request

from database import ensure_user, get_connection, new_id, now_iso, write_audit_log
from routes.auth_utils import AuthError, auth_error_response, require_role, resolve_actor_user_id
from routes.utils import (
    fail,
    ok,
    parse_int,
    require_fields,
)
from services.research_access_service import participant_scope_clause
from services.emotion_vocabulary_service import load_emotion_vocabulary
from services.field_crypto_service import DIARY_TEXT_FIELDS, decrypt_diary_fields, encrypt_diary_fields
from services.participant_safeguard_service import ParticipantSafeguardError, assert_participant_capability, safeguards_enforced
from services.input_validation_service import InputValidationError, validate_diary_payload
from services.unified_risk_engine import evaluate_and_persist
from services.risk_review_service import ensure_risk_review_record
from services.idempotency_service import (
    IdempotencyConflictError,
    IdempotencyValidationError,
    canonical_request_hash,
    public_idempotent_resource,
    reserve_idempotency,
    store_idempotency_response,
)

bp = Blueprint("diaries", __name__, url_prefix="/api/diaries")


@bp.post("")
def create_diary():
    raw_payload = request.get_json(silent=True) or {}
    if not isinstance(raw_payload, dict):
        return fail("validation_error", "请求正文必须是JSON对象。", status=400)
    missing = require_fields(raw_payload, ["scene", "event_description", "parent_emotion"])
    if missing:
        return fail("missing_fields", f"缺少必填字段：{', '.join(missing)}")
    try:
        payload = validate_diary_payload(raw_payload)
    except InputValidationError as exc:
        return fail(exc.code, exc.message, status=400, details={"field": exc.field})
    vocabulary = load_emotion_vocabulary()
    for field, role in (("parent_emotion", "parent"), ("child_emotion", "child")):
        message = vocabulary.validation_error(payload.get(field), role)
        if message:
            return fail("validation_error", message, status=400, details={"field": field})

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
    diary_id = new_id("diary")
    submission_id = str(request.headers.get("Idempotency-Key") or payload.get("client_submission_id") or "").strip()
    if len(submission_id) > 120:
        return fail("validation_error", "提交标识不能超过120个字符。", status=400)
    idempotency_payload = {
        "goal_id": payload.get("goal_id"),
        "event_time": payload.get("event_time"),
        "scene": payload["scene"],
        "event_description": payload["event_description"],
        "parent_emotion": payload["parent_emotion"],
        "parent_emotion_intensity": payload["parent_emotion_intensity"],
        "child_emotion": payload.get("child_emotion"),
        "child_emotion_intensity": payload.get("child_emotion_intensity"),
        "automatic_thought": payload.get("automatic_thought"),
        "body_sensation": payload.get("body_sensation"),
        "behavior": payload.get("behavior"),
        "raw_text": payload.get("raw_text"),
    }
    try:
        request_hash = canonical_request_hash(
            actor_id=user_id,
            endpoint="POST /api/diaries",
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
                    endpoint="POST /api/diaries",
                    idempotency_key=submission_id,
                    request_hash=request_hash,
                    resource_type="diary",
                    resource_id=diary_id,
                )
            except IdempotencyConflictError:
                return fail("idempotency_conflict", "该提交标识已用于另一份情绪记录。", status=409)
            if not reservation.created:
                if reservation.response is not None:
                    item = public_idempotent_resource(decrypt_diary_fields(reservation.response))
                    item["idempotency_replayed"] = True
                    return ok(item)
                existing = conn.execute(
                    "SELECT * FROM emotion_diaries WHERE id = ? AND user_id = ?",
                    (reservation.resource_id, user_id),
                ).fetchone()
                if existing is None:
                    return fail("idempotency_state_conflict", "原提交结果不可用。", status=409)
                item = public_idempotent_resource(decrypt_diary_fields(existing))
                item["idempotency_replayed"] = True
                return ok(item)
        stored_payload = encrypt_diary_fields(payload)
        conn.execute(
            """
            INSERT INTO emotion_diaries (
                id, user_id, goal_id, event_time, scene, event_description,
                parent_emotion, parent_emotion_intensity, child_emotion,
                child_emotion_intensity, automatic_thought, body_sensation,
                behavior, raw_text, client_submission_id, request_hash, created_at, updated_at
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                diary_id,
                user_id,
                payload.get("goal_id"),
                payload.get("event_time"),
                payload["scene"],
                stored_payload["event_description"],
                payload["parent_emotion"],
                payload["parent_emotion_intensity"],
                payload.get("child_emotion"),
                payload.get("child_emotion_intensity"),
                stored_payload.get("automatic_thought"),
                stored_payload.get("body_sensation"),
                stored_payload.get("behavior"),
                stored_payload.get("raw_text"),
                submission_id or None,
                request_hash,
                timestamp,
                timestamp,
            ),
        )
        row = conn.execute("SELECT * FROM emotion_diaries WHERE id = ?", (diary_id,)).fetchone()
        item = public_idempotent_resource(decrypt_diary_fields(row))
        risk_assessment = evaluate_and_persist(conn, user_id, {
            "text": [payload.get(key) for key in ("scene", "parent_emotion", "child_emotion", *DIARY_TEXT_FIELDS)],
        }, source_type="text")
        ensure_risk_review_record(conn, user_id, "diary", diary_id, risk_assessment)
        item["risk_assessment"] = risk_assessment
        item["risk_level"] = risk_assessment["risk_level"]
        item["idempotency_replayed"] = False
        if submission_id:
            store_idempotency_response(
                conn,
                idempotency_record_id=reservation.id,
                response=encrypt_diary_fields(item),
                response_status=201,
            )
        conn.commit()

    return ok(item, status=201)


@bp.get("")
def list_diaries():
    requested_user_id = request.args.get("user_id")
    requested_scope = str(request.args.get("scope") or "").strip().lower()
    staff_actor = None
    admin_actor = None
    if requested_scope == "all":
        try:
            staff_actor = require_role("researcher", "supervisor", "admin", allow_legacy_admin=False)
            admin_actor = str(staff_actor["id"])
        except AuthError as exc:
            return auth_error_response(exc)

    try:
        user_id = None if admin_actor else resolve_actor_user_id(requested_user_id)
    except AuthError as exc:
        return auth_error_response(exc)
    limit = max(1, min(parse_int(request.args.get("limit"), 50) or 50, 200))
    offset = max(0, parse_int(request.args.get("offset"), 0) or 0)
    date_filter = str(request.args.get("date") or "").strip()
    scene_filter = str(request.args.get("scene") or "").strip()
    diary_id_filter = str(request.args.get("id") or request.args.get("diary_id") or "").strip()
    if date_filter and (len(date_filter) != 10 or date_filter[4:5] != "-" or date_filter[7:8] != "-"):
        return fail("validation_error", "date 必须使用 YYYY-MM-DD 格式。", status=400)

    emotion_filter = request.args.get("emotion", "").strip()
    date_from = str(request.args.get("date_from") or "").strip()
    date_to = str(request.args.get("date_to") or "").strip()
    for field, value in (("date_from", date_from), ("date_to", date_to)):
        if value and not _valid_diary_date(value):
            return fail("validation_error", f"{field} 必须是有效的 YYYY-MM-DD 日期。", status=400)
    if date_from and date_to and date_from > date_to:
        return fail("validation_error", "开始日期不能晚于结束日期。", status=400)
    keyword = request.args.get("q", "").strip()[:60].casefold()

    if admin_actor:
        base_scope, base_params = (
            participant_scope_clause(staff_actor, "user_id")
            if staff_actor["role"] == "researcher"
            else ("1 = 1", [])
        )
    else:
        base_scope, base_params = "user_id = ?", [user_id]
    where_clauses = [base_scope]
    params = list(base_params)
    if admin_actor and requested_user_id:
        where_clauses.append("user_id = ?")
        params.append(requested_user_id)
    for column, value in (("id", diary_id_filter), ("scene", scene_filter), ("parent_emotion", emotion_filter)):
        if value:
            where_clauses.append(f"{column} = ?")
            params.append(value)
    for operator, value in (("=", date_filter), (">=", date_from), ("<=", date_to)):
        if value:
            where_clauses.append(f"substr(COALESCE(event_time, created_at), 1, 10) {operator} ?")
            params.append(value)
    where_sql = " AND ".join(where_clauses)
    select_sql = f"SELECT * FROM emotion_diaries WHERE {where_sql} ORDER BY created_at DESC, id DESC"

    with get_connection() as conn:
        if keyword:
            # Scope before decryption. Count matches within the latest 500 candidates before paging.
            fields = ("scene", "parent_emotion", "child_emotion", *DIARY_TEXT_FIELDS)
            rows = conn.execute(f"{select_sql} LIMIT 500", params).fetchall()
            matches = [
                item for item in map(decrypt_diary_fields, rows)
                if any(keyword in (item.get(field) or "").casefold() for field in fields)
            ]
            total = len(matches)
            items = matches[offset:offset + limit]
        else:
            total = conn.execute(
                f"SELECT COUNT(*) AS count FROM emotion_diaries WHERE {where_sql}",
                params,
            ).fetchone()["count"]
            rows = conn.execute(f"{select_sql} LIMIT ? OFFSET ?", [*params, limit, offset]).fetchall()
            items = [decrypt_diary_fields(row) for row in rows]

        result = {
            "items": [public_idempotent_resource(item) for item in items],
            "total": total,
            "limit": limit,
            "offset": offset,
        }
        if admin_actor:
            result["counts"] = dict(conn.execute(
                f"""
                SELECT COUNT(*) AS total,
                       COUNT(CASE WHEN parent_emotion_intensity >= 7 THEN 1 END) AS high_intensity,
                       COUNT(CASE WHEN COALESCE(child_emotion, '') <> '' THEN 1 END) AS with_child_emotion
                FROM emotion_diaries WHERE {base_scope}
                """,
                base_params,
            ).fetchone())
            write_audit_log(
                conn,
                action="list_diaries_admin",
                actor_id=admin_actor,
                target_type="emotion_diaries",
                target_id="all",
                metadata={"route": "/api/diaries", "limit": limit, "offset": offset, "date": date_filter or None, "row_count": len(items)},
            )
    return ok(result)


def _valid_diary_date(value: str) -> bool:
    from datetime import date

    try:
        return date.fromisoformat(value).isoformat() == value
    except ValueError:
        return False


@bp.patch("/<diary_id>")
def update_own_diary(diary_id: str):
    try:
        actor = require_role("parent", "student", allow_legacy_admin=False)
    except AuthError as exc:
        return auth_error_response(exc)
    payload = request.get_json(silent=True)
    allowed = {"scene", "parent_emotion", "child_emotion", "parent_emotion_intensity", "child_emotion_intensity", *DIARY_TEXT_FIELDS}
    if not isinstance(payload, dict) or not payload or set(payload) - allowed:
        return fail("validation_error", "仅支持修改记录的文字、情绪、场景和强度字段。", status=400)
    with get_connection() as conn:
        row = conn.execute("SELECT * FROM emotion_diaries WHERE id = ?", (diary_id,)).fetchone()
        if row is None:
            return fail("not_found", "没有找到对应的情绪记录。", status=404)
        if row["user_id"] != actor["id"]:
            return fail("forbidden", "只能修改本人的情绪记录。", status=403)
        try:
            if safeguards_enforced():
                assert_participant_capability(str(actor["id"]), "sensitive_text")
            original = decrypt_diary_fields(row)
            normalized = validate_diary_payload({**original, **payload})
        except ParticipantSafeguardError as exc:
            return fail(exc.code, exc.message, status=exc.status, details=exc.details)
        except InputValidationError as exc:
            return fail(exc.code, exc.message, status=400, details={"field": exc.field})
        vocabulary = load_emotion_vocabulary()
        for field, role in (("parent_emotion", "parent"), ("child_emotion", "child")):
            if field in payload:
                message = vocabulary.validation_error(normalized.get(field), role)
                if message:
                    return fail("validation_error", message, status=400, details={"field": field})
        stored = encrypt_diary_fields(normalized)
        fields = sorted(payload)
        conn.execute(
            f"UPDATE emotion_diaries SET {', '.join(field + ' = ?' for field in fields)}, updated_at = ? WHERE id = ? AND user_id = ?",
            [*(stored[field] for field in fields), now_iso(), diary_id, actor["id"]],
        )
        item = public_idempotent_resource(decrypt_diary_fields(conn.execute("SELECT * FROM emotion_diaries WHERE id = ?", (diary_id,)).fetchone()))
        text_fields = ("scene", "parent_emotion", "child_emotion", *DIARY_TEXT_FIELDS)
        if any(normalized.get(field) != original.get(field) for field in text_fields):
            risk = evaluate_and_persist(conn, str(actor["id"]), {"text": [normalized.get(field) for field in text_fields]}, source_type="text")
            ensure_risk_review_record(conn, str(actor["id"]), "diary", diary_id, risk, repeatable_source=True)
            item["risk_assessment"] = risk
            item["risk_level"] = risk["risk_level"]
        # A create retry must not replay the old text after an edit or deletion.
        conn.execute("UPDATE core_idempotency_records SET response_json = NULL WHERE actor_id = ? AND resource_type = 'diary' AND resource_id = ?", (actor["id"], diary_id))
        write_audit_log(conn, "update_own_diary", str(actor["id"]), "emotion_diaries", diary_id, {"fields": fields})
        conn.commit()
    return ok(item)


@bp.delete("/<diary_id>")
def delete_own_diary(diary_id: str):
    try:
        actor = require_role("parent", "student", allow_legacy_admin=False)
    except AuthError as exc:
        return auth_error_response(exc)
    with get_connection() as conn:
        row = conn.execute("SELECT user_id FROM emotion_diaries WHERE id = ?", (diary_id,)).fetchone()
        if row is None:
            return fail("not_found", "没有找到对应的情绪记录。", status=404)
        if row["user_id"] != actor["id"]:
            return fail("forbidden", "只能删除本人的情绪记录。", status=403)
        conn.execute("DELETE FROM emotion_diaries WHERE id = ? AND user_id = ?", (diary_id, actor["id"]))
        conn.execute("UPDATE core_idempotency_records SET response_json = NULL WHERE actor_id = ? AND resource_type = 'diary' AND resource_id = ?", (actor["id"], diary_id))
        write_audit_log(conn, "delete_own_diary", str(actor["id"]), "emotion_diaries", diary_id, {})
        conn.commit()
    return ok({"id": diary_id, "deleted": True})
