"""Emotion diary endpoints."""

from datetime import datetime, timedelta
from functools import wraps
from time import sleep

from flask import Blueprint, request
from pymysql.err import OperationalError

from database import ensure_user_exists, update_user_nickname, get_connection, new_id, now_iso, write_audit_log
from routes.auth_utils import AuthError, auth_error_response, require_role, resolve_actor_user_id
from routes.utils import (
    fail,
    ok,
    parse_int,
    require_fields,
)
from services.card_service import list_cards
from services.diary_query_service import (
    DIARY_KEYWORD_SCAN_LIMIT,
    build_diary_filter_clauses,
    diary_anonymous_id,
    diary_workbench_summary,
    fetch_diary_risk_map,
    mask_diary_workbench_fields,
    resolve_diary_anonymous_user_ids,
    string_list,
)
from services.research_access_service import (
    ResearchAccessError,
    assert_capability,
    has_staff_record_access,
    staff_record_scope_clause,
)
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


def retry_mysql_lock_conflicts(write):
    """Retry an entire rolled-back participant transaction, never an individual statement."""
    @wraps(write)
    def attempt(*args, **kwargs):
        for index in range(3):
            try:
                return write(*args, **kwargs)
            except OperationalError as exc:
                if not exc.args or exc.args[0] not in (1205, 1213):
                    raise
                if index == 2:
                    return fail("write_busy", "记录暂时繁忙，请稍后重试。", status=503)
                # The connection context has already rolled back and returned its slot.
                sleep(0.01 * (2 ** index))
    return attempt


@bp.post("")
@retry_mysql_lock_conflicts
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
        ensure_user_exists(conn, user_id)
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
        update_user_nickname(conn, user_id, payload.get("nickname"))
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


_CONTEXT = (
    "id", "goal_id", "event_time", "scene", "parent_emotion", "parent_emotion_intensity",
    "child_emotion", "child_emotion_intensity", "created_at", "updated_at",
)
_DIARY_COLUMNS = ", ".join(("user_id", *_CONTEXT, *DIARY_TEXT_FIELDS))
_SEARCH_FIELDS = ("scene", "parent_emotion", "child_emotion", *DIARY_TEXT_FIELDS)


def _read_diary(row, workbench):
    item = decrypt_diary_fields(row)
    if not workbench:
        return public_idempotent_resource(item)
    masked, count = mask_diary_workbench_fields(item)
    return {
        **{field: masked[field] for field in (*_CONTEXT, *DIARY_TEXT_FIELDS)},
        "anonymous_id": diary_anonymous_id(item["user_id"]),
        "identifiers_masked": count,
    }


def _workbench_items(conn, items):
    if not items:
        return []
    ids = [item["id"] for item in items]
    risks = fetch_diary_risk_map(conn, ids)
    # One bounded lookup for the page, with exactly the same tie break as detail.
    rows = conn.execute(f"""
        SELECT d.id, f.id AS latest_feedback_id, f.risk_level AS latest_feedback_risk_level
        FROM emotion_diaries d
        LEFT JOIN feedback_results f ON f.id = (
            SELECT latest.id FROM feedback_results latest
            WHERE latest.diary_id = d.id AND latest.user_id = d.user_id
            ORDER BY latest.created_at DESC, latest.id DESC LIMIT 1
        )
        WHERE d.id IN ({", ".join("?" for _ in ids)})
    """, ids).fetchall()
    feedback = {row["id"]: row for row in rows}
    result = []
    for item in items:
        risk = risks[item["id"]]
        latest = feedback[item["id"]]
        result.append({
            **{field: item[field] for field in (*_CONTEXT, "anonymous_id", "identifiers_masked")},
            "event_excerpt": (item["event_description"] or "")[:160],
            **{field: risk[field] for field in (
                "risk_level", "requires_review", "open_review", "review_id", "review_status", "safety_route",
            )},
            "has_feedback": latest["latest_feedback_id"] is not None,
            "latest_feedback_id": latest["latest_feedback_id"],
            "latest_feedback_risk_level": latest["latest_feedback_risk_level"],
        })
    return result


def _available_scenes(conn, base_scope, base_params):
    rows = conn.execute(
        f"SELECT DISTINCT scene FROM emotion_diaries WHERE {base_scope} AND scene <> ''", base_params,
    ).fetchall()
    scenes = {mask_diary_workbench_fields(dict(row))[0]["scene"].strip() for row in rows}
    return sorted(scenes - {""})


@bp.get("")
def list_diaries():
    args = request.args
    view = args.get("view", "").strip()
    if view not in {"", "workbench"}:
        return fail("validation_error", "不支持的情绪记录视图。", status=400, details={"field": "view"})
    workbench = view == "workbench"
    admin_actor = None
    try:
        if args.get("scope", "").strip().lower() == "all":
            admin_actor = require_role("researcher", "supervisor", "admin", allow_legacy_admin=False)
            base_scope, base_params = staff_record_scope_clause(
                admin_actor, "emotion_diaries.user_id", require_research_consent=True,
            )
        elif workbench:
            return fail("forbidden", "工作台仅限工作人员在授权范围内访问。", status=403)
        else:
            base_scope, base_params = "user_id = ?", [resolve_actor_user_id(args.get("user_id"))]
    except AuthError as exc:
        return auth_error_response(exc)

    limit = max(1, min(parse_int(args.get("limit"), 50) or 50, 200))
    offset = max(0, parse_int(args.get("offset"), 0) or 0)
    if offset > 2**63 - 1:
        return fail("validation_error", "分页偏移超出范围。", status=400, details={"field": "offset"})
    keyword = args.get("q", "").strip()[:60].casefold()
    with get_connection() as conn:
        try:
            filters, values = build_diary_filter_clauses(args, allow_user_id=bool(admin_actor))
            anonymous = args.get("anonymous_id", "").strip()
            if admin_actor and anonymous:
                ids = resolve_diary_anonymous_user_ids(conn, anonymous, base_scope, base_params)
                filters.append(f"user_id IN ({', '.join('?' for _ in ids)})" if ids else "1 = 0")
                values.extend(ids)
        except InputValidationError as exc:
            return fail("validation_error", exc.message, status=400, details={"field": exc.field})

        where_sql = " AND ".join([base_scope, *filters])
        params = [*base_params, *values]
        columns = _DIARY_COLUMNS if workbench else "*"
        select_sql = f"SELECT {columns} FROM emotion_diaries WHERE {where_sql} ORDER BY created_at DESC, id DESC"
        keyword_truncated = False
        if keyword:
            rows = conn.execute(f"{select_sql} LIMIT ?", [*params, DIARY_KEYWORD_SCAN_LIMIT + 1]).fetchall()
            keyword_truncated = len(rows) > DIARY_KEYWORD_SCAN_LIMIT
            fields = (*_SEARCH_FIELDS, "id", "anonymous_id") if workbench else _SEARCH_FIELDS
            matches = []
            for row in rows[:DIARY_KEYWORD_SCAN_LIMIT]:
                item = _read_diary(row, workbench)
                if any(keyword in (item.get(field) or "").casefold() for field in fields):
                    matches.append(item)
            total = len(matches)
            items = matches[offset:offset + limit]
        else:
            total = conn.execute(
                f"SELECT COUNT(*) AS count FROM emotion_diaries WHERE {where_sql}", params,
            ).fetchone()["count"]
            rows = conn.execute(f"{select_sql} LIMIT ? OFFSET ?", [*params, limit, offset]).fetchall()
            items = [_read_diary(row, workbench) for row in rows]

        result = {"items": items, "total": total, "limit": limit, "offset": offset}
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
            if workbench:
                result.update(
                    items=_workbench_items(conn, items),
                    has_more=offset + len(items) < total,
                    keyword_truncated=keyword_truncated,
                    keyword_scan_limit=DIARY_KEYWORD_SCAN_LIMIT,
                    available_scenes=_available_scenes(conn, base_scope, base_params),
                    workbench_summary=diary_workbench_summary(conn, base_scope, base_params),
                )
            write_audit_log(
                conn, action="list_diaries_admin", actor_id=admin_actor["id"],
                target_type="emotion_diaries", target_id="all",
                metadata={
                    "route": "/api/diaries", "limit": limit, "offset": offset, "date": args.get("date") or None,
                    "row_count": len(items), "view": view, "has_keyword": bool(keyword),
                },
            )
            conn.commit()
        elif "q" in args:
            result.update(
                keyword_truncated=keyword_truncated,
                keyword_scan_limit=DIARY_KEYWORD_SCAN_LIMIT,
            )
    return ok(result)


def _recommended_cards(conn, ids):
    if not ids:
        return []
    fields = ("id", "type", "title", "duration_minutes")
    catalog = {}
    keys = list(dict.fromkeys(ids))
    for start in range(0, len(keys), 500):
        batch = keys[start:start + 500]
        rows = conn.execute(
            f"SELECT id, type, title, duration_minutes FROM training_cards WHERE id IN "
            f"({', '.join('?' for _ in batch)})", batch,
        ).fetchall()
        catalog.update({row["id"]: dict(row) for row in rows})
    if len(catalog) < len(keys):
        for card in list_cards(enabled_only=False, include_unapproved=True):
            catalog.setdefault(card["id"], {key: card.get(key) for key in fields})
    return [catalog[key] for key in ids if key in catalog]


def _diary_feedback(conn, diary_id, user_id):
    row = conn.execute("""
        SELECT f.id, f.created_at, f.risk_level, f.trigger_summary, f.pattern_summary,
               f.supportive_feedback, f.alternative_response, f.recommended_card_ids_json,
               f.tags_json, l.evaluation, l.reason_code AS evaluation_reason_code,
               l.review_status AS evaluation_review_status,
               (SELECT COUNT(*) FROM feedback_results other
                WHERE other.diary_id = f.diary_id AND other.user_id = f.user_id) AS feedback_count
        FROM feedback_results f
        LEFT JOIN feedback_ledger l ON l.id = (
            SELECT latest.id FROM feedback_ledger latest
            WHERE latest.source_type = 'instant_feedback' AND latest.source_id = f.id
              AND latest.user_id = f.user_id AND latest.status = 'active'
              AND COALESCE(latest.participant_status, '') <> 'withdrawn' AND latest.withdrawn_at IS NULL
            ORDER BY latest.created_at DESC, latest.id DESC LIMIT 1
        )
        WHERE f.diary_id = ? AND f.user_id = ?
        ORDER BY f.created_at DESC, f.id DESC LIMIT 1
    """, (diary_id, user_id)).fetchone()
    if row is None:
        return None, 0
    latest, _ = mask_diary_workbench_fields(dict(row))
    latest["tags"] = string_list(latest.pop("tags_json"))
    ids = string_list(latest.pop("recommended_card_ids_json"))
    latest["recommended_card_ids"] = ids
    latest["recommended_cards"] = _recommended_cards(conn, ids)
    count = latest.pop("feedback_count")
    return latest, count


def _linked_goal(conn, row):
    if not row["goal_id"]:
        return None
    goal = conn.execute(
        "SELECT id, scene, status, smart_goal, start_date FROM goals WHERE id = ? AND user_id = ?",
        (row["goal_id"], row["user_id"]),
    ).fetchone()
    if goal is None:
        return None
    masked, _ = mask_diary_workbench_fields(dict(goal))
    masked["smart_goal_excerpt"] = (masked.pop("smart_goal") or "")[:160]
    return masked


def _feedback_blocker(formal_role, risk, latest):
    try:
        assert_capability({"role": formal_role}, "research.feedback.write")
    except ResearchAccessError:
        return "missing_capability"
    if risk["risk_level"] == "high" and risk["open_review"]:
        return "high_risk_review_active"
    if latest is not None:
        return "already_has_feedback"
    return None


@bp.get("/admin/<diary_id>")
def diary_admin_detail(diary_id: str):
    try:
        actor = require_role("researcher", "supervisor", "admin", allow_legacy_admin=False)
    except AuthError as exc:
        return auth_error_response(exc)

    with get_connection() as conn:
        row = conn.execute(
            f"SELECT {_DIARY_COLUMNS} FROM emotion_diaries WHERE id = ?", (diary_id,),
        ).fetchone()
        if row is None or not has_staff_record_access(
            conn, actor, str(row["user_id"]), require_research_consent=True,
        ):
            return fail("not_found", "没有找到对应的情绪记录。", status=404)
        formal_role = str(actor.get("original_role") or actor.get("role") or "")
        risk = fetch_diary_risk_map(conn, [diary_id])[diary_id]
        risk["can_open_review"] = formal_role in {"admin", "supervisor"}
        latest, feedback_count = _diary_feedback(conn, diary_id, row["user_id"])
        blocked = _feedback_blocker(formal_role, risk, latest)
        result = {
            "diary": _read_diary(row, True), "risk_summary": risk,
            "latest_feedback": latest, "feedback_count": feedback_count,
            "linked_goal": _linked_goal(conn, row),
            "can_generate_feedback": blocked is None, "generate_feedback_blocked_reason": blocked,
        }
        write_audit_log(
            conn, action="diary_detail_viewed", actor_id=actor["id"],
            target_type="emotion_diaries", target_id=diary_id,
        )
        conn.commit()
    return ok(result)


def _current_diary_version(row, payload):
    # Older clients omit the version. Pin the first observed version across
    # lock retries so a concurrent edit is not silently taken as the new base.
    observed = request.environ.setdefault("safehome.diary_version", row["updated_at"])
    expected = payload.get("expected_updated_at", request.args.get("expected_updated_at", observed))
    return observed == expected == row["updated_at"]


def _diary_changed():
    return fail("diary_version_conflict", "记录已发生变化，请刷新后再试。", status=409)


@bp.patch("/<diary_id>")
@retry_mysql_lock_conflicts
def update_own_diary(diary_id: str):
    try:
        actor = require_role("parent", "student", allow_legacy_admin=False)
    except AuthError as exc:
        return auth_error_response(exc)
    payload = request.get_json(silent=True)
    allowed = {"scene", "parent_emotion", "child_emotion", "parent_emotion_intensity", "child_emotion_intensity", *DIARY_TEXT_FIELDS}
    if not isinstance(payload, dict) or not set(payload) & allowed or set(payload) - allowed - {"expected_updated_at"}:
        return fail("validation_error", "仅支持修改记录的文字、情绪、场景和强度字段。", status=400)
    with get_connection() as conn:
        row = conn.execute("SELECT * FROM emotion_diaries WHERE id = ?", (diary_id,)).fetchone()
        if row is None:
            return fail("not_found", "没有找到对应的情绪记录。", status=404)
        if row["user_id"] != actor["id"]:
            return fail("forbidden", "只能修改本人的情绪记录。", status=403)
        if not _current_diary_version(row, payload):
            return _diary_changed()
        payload = {key: value for key, value in payload.items() if key in allowed}
        try:
            if safeguards_enforced():
                assert_participant_capability(str(actor["id"]), "sensitive_text", conn=conn)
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
        version = now_iso()
        if version == row["updated_at"]:
            version = (datetime.fromisoformat(version) + timedelta(microseconds=1)).isoformat()
        changed = conn.execute(
            f"UPDATE emotion_diaries SET {', '.join(field + ' = ?' for field in fields)}, updated_at = ? "
            "WHERE id = ? AND user_id = ? AND updated_at = ?",
            [*(stored[field] for field in fields), version, diary_id, actor["id"], row["updated_at"]],
        )
        if changed.rowcount != 1:
            conn.rollback()
            return _diary_changed()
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
@retry_mysql_lock_conflicts
def delete_own_diary(diary_id: str):
    try:
        actor = require_role("parent", "student", allow_legacy_admin=False)
    except AuthError as exc:
        return auth_error_response(exc)
    with get_connection() as conn:
        row = conn.execute("SELECT user_id, updated_at FROM emotion_diaries WHERE id = ?", (diary_id,)).fetchone()
        if row is None:
            return fail("not_found", "没有找到对应的情绪记录。", status=404)
        if row["user_id"] != actor["id"]:
            return fail("forbidden", "只能删除本人的情绪记录。", status=403)
        payload = request.get_json(silent=True)
        if not _current_diary_version(row, payload if isinstance(payload, dict) else {}):
            return _diary_changed()
        deleted = conn.execute(
            "DELETE FROM emotion_diaries WHERE id = ? AND user_id = ? AND updated_at = ?",
            (diary_id, actor["id"], row["updated_at"]),
        )
        if deleted.rowcount != 1:
            conn.rollback()
            return _diary_changed()
        conn.execute("UPDATE core_idempotency_records SET response_json = NULL WHERE actor_id = ? AND resource_type = 'diary' AND resource_id = ?", (actor["id"], diary_id))
        write_audit_log(conn, "delete_own_diary", str(actor["id"]), "emotion_diaries", diary_id, {})
        conn.commit()
    return ok({"id": diary_id, "deleted": True})
