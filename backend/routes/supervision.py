"""Human supervision request endpoints."""

from datetime import datetime, timedelta, timezone

from flask import Blueprint, current_app, request

from config import deployment_channel_explicit, effective_deployment_channel, is_non_dev_env
from services.participant_safeguard_service import ParticipantSafeguardError, assert_participant_capability, safeguards_enforced

from database import ensure_user, get_connection, json_dumps, new_id, now_iso, row_to_dict, write_audit_log
from routes.auth_utils import AuthError, auth_error_response, require_role, resolve_actor_user_id
from routes.utils import fail, ok, parse_int, require_fields
from services.input_validation_service import InputValidationError, bounded_text, validate_supervision_payload
from services.idempotency_service import (
    IdempotencyConflictError,
    IdempotencyValidationError,
    canonical_request_hash,
    public_idempotent_resource,
    record_side_effect,
    reserve_idempotency,
    store_idempotency_response,
)
from services.message_service import create_message
from services.risk_review_service import create_risk_review_record, should_create_risk_review
from services.risk_service import check_text_risk
from services.unified_risk_engine import evaluate_and_persist
from services.schema_migration_service import apply_pending_schema_migrations

bp = Blueprint("supervision", __name__, url_prefix="/api/supervision")


@bp.before_request
def _enforce_channel_isolation():
    return enforce_supervision_channel(participant_only=False)


def enforce_supervision_channel(*, participant_only: bool):
    """A downgraded 2B request must never enter through the public 2C gate."""
    if request.method == "OPTIONS":
        return "", 204
    channel_info = effective_deployment_channel(current_app.config)
    requested = channel_info["requested_channel"]
    if requested == "contracted_2b_batch":
        if not channel_info["preconditions_met"]:
            return fail(
                "supervision_preconditions_unmet",
                "轻 2B 人工督导前提未集齐（需开启人工队列、配置值班督导名录并签署应急协议）。",
                status=403,
                details={
                    "missing_preconditions": channel_info["missing_preconditions"],
                    "effective_channel": channel_info["deployment_channel"],
                },
            )
        return None
    if requested == "internal_admin" or (participant_only and requested == "public_2c"):
        return None

    env = str(current_app.config.get("APP_ENV", "development")).strip().lower()
    explicit_channel = deployment_channel_explicit(current_app.config)
    if (
        not is_non_dev_env(env)
        and not explicit_channel
        and current_app.config.get("SUPERVISION_LEGACY_DEV_ALLOW", False) is True
    ):
        return None
    return fail("not_found", "接口不存在", status=404)

SUPERVISION_TARGET_MINUTES = {
    "urgent_human_review": 15,
    "human_review": 240,
    "standard": 1440,
}
SUPERVISION_STATUSES = {"pending", "acknowledged", "in_review", "replied", "resolved", "transferred", "closed"}


def _due_at(route: str, timestamp: str) -> str:
    minutes = SUPERVISION_TARGET_MINUTES.get(route, 1440)
    parsed = datetime.fromisoformat(timestamp)
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=timezone.utc)
    return (parsed + timedelta(minutes=minutes)).isoformat()


def _priority(route: str) -> str:
    if route == "urgent_human_review":
        return "urgent"
    if route == "human_review":
        return "high"
    return "normal"


def _mask_contact(value: str | None) -> str | None:
    text = str(value or "").strip()
    if not text:
        return None
    if "@" in text:
        local, _, domain = text.partition("@")
        return f"{local[:1]}***@{domain}" if domain else "***"
    digits = "".join(char for char in text if char.isdigit())
    if len(digits) >= 7:
        return f"{digits[:3]}****{digits[-4:]}"
    return text[:1] + "***"


def _public_item(row: dict, *, include_contact: bool = False) -> dict:
    item = public_idempotent_resource(row)
    contact = item.pop("contact", None)
    item["contact_masked"] = _mask_contact(contact)
    if include_contact:
        item["contact"] = contact
    item["sla_notice"] = "响应时间是内部服务目标，不是紧急服务承诺；如存在现实危险，请优先联系现实中的可信成年人、专业机构或当地紧急服务。"
    return item


def _event(conn, request_id: str, actor_id: str, actor_role: str, action: str, from_status: str | None, to_status: str, metadata: dict | None = None) -> None:
    conn.execute(
        """
        INSERT INTO supervision_request_events (
            id, request_id, actor_id, actor_role, action,
            from_status, to_status, metadata_json, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            new_id("supervision_event"),
            request_id,
            actor_id,
            actor_role,
            action,
            from_status,
            to_status,
            json_dumps(metadata or {}),
            now_iso(),
        ),
    )


@bp.get("")
def list_supervision_requests_for_staff():
    try:
        require_role("supervisor", "admin", allow_legacy_admin=False)
    except AuthError as exc:
        return auth_error_response(exc)

    status_filter = str(request.args.get("status") or "").strip()
    risk_filter = str(request.args.get("risk_level") or "").strip()
    limit = max(1, min(parse_int(request.args.get("limit"), 100) or 100, 200))
    where_clauses: list[str] = []
    params: list[object] = []
    if status_filter:
        if status_filter not in SUPERVISION_STATUSES:
            return fail("validation_error", "不支持的状态筛选条件。", status=400)
        where_clauses.append("s.status = ?")
        params.append(status_filter)
    if risk_filter:
        if risk_filter not in {"low", "medium", "high"}:
            return fail("validation_error", "不支持的风险等级筛选条件。", status=400)
        where_clauses.append("s.risk_level = ?")
        params.append(risk_filter)
    where_sql = f" WHERE {' AND '.join(where_clauses)}" if where_clauses else ""

    with get_connection() as conn:
        apply_pending_schema_migrations(conn)
        counts = dict(conn.execute("""
            SELECT COUNT(*) AS total,
                   COUNT(CASE WHEN status = 'pending' THEN 1 END) AS pending,
                   COUNT(CASE WHEN status IN ('acknowledged', 'in_review') THEN 1 END) AS claimed,
                   COUNT(CASE WHEN status = 'replied' THEN 1 END) AS replied,
                   COUNT(CASE WHEN status IN ('resolved', 'closed', 'transferred') THEN 1 END) AS closed,
                   COUNT(CASE WHEN priority IN ('high', 'urgent') THEN 1 END) AS high_priority
            FROM supervision_requests
        """).fetchone())
        total_row = conn.execute(
            f"SELECT COUNT(*) AS count FROM supervision_requests s{where_sql}",
            tuple(params),
        ).fetchone()
        rows = conn.execute(
            f"""
            SELECT s.id, s.user_id, s.diary_id, s.source_type, s.source_id, s.source_title,
                   s.message, s.contact, s.risk_hint, s.risk_level, s.status, s.priority,
                   s.due_at, s.supervisor_reply, s.acknowledged_at, s.replied_at,
                   s.resolved_at, s.resolution_code, s.created_at,
                   u.nickname AS participant_nickname
            FROM supervision_requests s
            LEFT JOIN users u ON u.id = s.user_id
            {where_sql}
            ORDER BY CASE s.status WHEN 'pending' THEN 0 WHEN 'acknowledged' THEN 1 ELSE 2 END,
                     s.created_at DESC
            LIMIT ?
            """,
            tuple([*params, limit]),
        ).fetchall()

    items = []
    for row in rows:
        item = _public_item(row_to_dict(row), include_contact=False)
        items.append(item)
    return ok({"items": items, "total": int(total_row["count"]) if total_row else len(items), "counts": counts})


@bp.get("/mine", endpoint="list_own_supervision_requests")
def list_my_supervision_requests():
    try:
        actor = require_role("parent", "student", allow_legacy_admin=False)
    except AuthError as exc:
        return auth_error_response(exc)
    limit = max(1, min(parse_int(request.args.get("limit"), 50) or 50, 200))
    offset = max(0, parse_int(request.args.get("offset"), 0) or 0)
    with get_connection() as conn:
        apply_pending_schema_migrations(conn)
        total = conn.execute("SELECT COUNT(*) AS count FROM supervision_requests WHERE user_id = ?", (actor["id"],)).fetchone()["count"]
        rows = conn.execute("""
            SELECT id, message, source_type, source_id, source_title,
                   status, created_at, supervisor_reply AS reply_text,
                   replied_at, resolution_code AS resolution_reason
            FROM supervision_requests WHERE user_id = ?
            ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?
        """, (actor["id"], limit, offset)).fetchall()
    return ok({"items": [dict(row) for row in rows], "total": total, "limit": limit, "offset": offset})


def _async_risk(risk: dict) -> dict:
    """Keep the clinical signal and DK-09 response, never a live queue promise."""
    assessment = dict(risk.get("risk_assessment") or {})
    route = assessment.get("safety_route") or risk.get("safety_route")
    if risk.get("risk_level") == "high":
        route = "deterministic_crisis_handoff"
    elif route in {"urgent_human_review", "human_review"}:
        route = "guided_grounding_and_hotline"
    flags = {"requires_human_review": False, "requires_review": False, "safety_route": route}
    return {
        **risk, **flags,
        "risk_assessment": {**assessment, **flags, "deployment_channel": "public_2c"},
        "boundary_notice": "安全提示不构成诊断或实时人工复核。请勿等待留言回复再寻求紧急帮助。",
    }


def _participant_item(item: dict, *, public_2c: bool) -> dict:
    # Reapply the channel boundary even to cached results from a previous deployment.
    if public_2c:
        item.update(priority="normal", due_at=None,
                    sla_notice="这是非实时留言，不提供值班或限时回复。如有现实危险，请立即寻求当地紧急帮助。")
        if item.get("risk"):
            item["risk"] = _async_risk(item["risk"])
            item["boundary_notice"] = item["risk"]["boundary_notice"]
    return item


@bp.post("")
def create_supervision_request():
    try:
        require_role("parent", "student", allow_legacy_admin=False)
    except AuthError as exc:
        return auth_error_response(exc)
    raw_payload = request.get_json(silent=True) or {}
    if not isinstance(raw_payload, dict):
        return fail("validation_error", "请提交有效的留言内容。", status=400)
    missing = require_fields(raw_payload, ["message"])
    if missing:
        return fail("missing_fields", f"缺少必填字段：{', '.join(missing)}")
    try:
        payload = validate_supervision_payload(raw_payload)
    except InputValidationError as exc:
        return fail(exc.code, exc.message, status=400, details={"field": exc.field})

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
    request_id = new_id("supervision")
    submission_id = str(request.headers.get("Idempotency-Key") or payload.get("client_submission_id") or "").strip()
    if len(submission_id) > 120:
        return fail("validation_error", "提交标识不能超过120个字符。", status=400)
    source_type = str(payload.get("source_type") or ("diary" if payload.get("diary_id") else "")).strip()
    source_id = str(payload.get("source_id") or payload.get("diary_id") or "").strip()
    source_title = str(payload.get("source_title") or "").strip()[:120]
    if source_type not in {"", "diary", "assessment"}:
        return fail("invalid_source_type", "关联记录类型不受支持。", status=400)

    channel_info = effective_deployment_channel(current_app.config)
    public_2c = channel_info["deployment_channel"] == "public_2c"
    risk_text = [payload.get(key) for key in ("message", "risk_hint", "source_title", "contact")]
    idempotency_payload = {
        "message": payload["message"],
        "source_type": source_type,
        "source_id": source_id,
        "source_title": source_title,
        "contact": payload.get("contact"),
        "risk_hint": payload.get("risk_hint"),
    }
    try:
        request_hash = canonical_request_hash(
            actor_id=user_id,
            endpoint="POST /api/supervision",
            version="v1",
            payload=idempotency_payload,
        ) if submission_id else None
    except IdempotencyValidationError as exc:
        return fail(exc.code, exc.message, status=400)

    with get_connection() as conn:
        apply_pending_schema_migrations(conn)
        ensure_user(conn, user_id, payload.get("nickname"))
        reservation = None
        if submission_id:
            try:
                reservation = reserve_idempotency(
                    conn,
                    actor_id=user_id,
                    endpoint="POST /api/supervision",
                    idempotency_key=submission_id,
                    request_hash=request_hash,
                    resource_type="supervision_request",
                    resource_id=request_id,
                )
            except IdempotencyConflictError:
                return fail("idempotency_conflict", "该提交标识已用于另一份人工支持请求。", status=409)
            if not reservation.created:
                if reservation.response is not None:
                    item = dict(reservation.response)
                    item["idempotency_replayed"] = True
                    return ok(_participant_item(item, public_2c=public_2c))
                existing = conn.execute(
                    "SELECT * FROM supervision_requests WHERE id = ? AND user_id = ?",
                    (reservation.resource_id, user_id),
                ).fetchone()
                if existing is None:
                    return fail("idempotency_state_conflict", "原提交结果不可用。", status=409)
                item = _public_item(row_to_dict(existing))
                risk_result = check_text_risk(risk_text, source="supervision")
                item["risk"] = risk_result
                item["boundary_notice"] = risk_result.get("boundary_notice")
                item["idempotency_replayed"] = True
                return ok(_participant_item(item, public_2c=public_2c))
        if source_type == "diary":
            source_row = conn.execute(
                "SELECT id, scene FROM emotion_diaries WHERE id = ? AND user_id = ?",
                (source_id, user_id),
            ).fetchone()
            if source_row is None:
                if reservation is not None:
                    conn.rollback()
                return fail("source_not_found", "没有找到可关联的情绪日记。", status=404)
            source_title = source_title or f"情绪日记 · {source_row['scene'] or '具体事件'}"
        elif source_type == "assessment":
            source_row = conn.execute(
                "SELECT id, worksheet_title FROM assessment_results WHERE id = ? AND user_id = ?",
                (source_id, user_id),
            ).fetchone()
            if source_row is None:
                if reservation is not None:
                    conn.rollback()
                return fail("source_not_found", "没有找到可关联的测评记录。", status=404)
            source_title = source_title or f"测一测 · {source_row['worksheet_title'] or '支持性测评'}"

        unified = evaluate_and_persist(conn, user_id, {"text": risk_text}, source_type="supervision")
        risk_result = check_text_risk(risk_text, source="supervision", unified_result=unified)
        if public_2c:
            risk_result = _async_risk(risk_result)
        safety_route = str(risk_result.get("safety_route") or "standard")
        stored_risk_level = str(risk_result.get("risk_level") or "low")
        priority = "normal" if public_2c else _priority(safety_route)
        due_at = None if public_2c else _due_at(safety_route, timestamp)
        conn.execute(
            """
            INSERT INTO supervision_requests (
                id, user_id, diary_id, source_type, source_id, source_title,
                message, contact, risk_hint, risk_level, status, client_submission_id,
                request_hash, priority, due_at, last_actor_id, created_at
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?, ?)
            """,
            (
                request_id,
                user_id,
                source_id if source_type == "diary" else None,
                source_type or None,
                source_id or None,
                source_title or None,
                payload["message"],
                payload.get("contact"),
                payload.get("risk_hint"),
                stored_risk_level,
                submission_id or None,
                request_hash,
                priority,
                due_at,
                user_id,
                timestamp,
            ),
        )
        if reservation is None or record_side_effect(
            conn,
            idempotency_record_id=reservation.id,
            effect_type="database_event",
            effect_key="supervision_created",
            status="committed",
            metadata={"resource_id": request_id},
        ):
            _event(
                conn,
                request_id,
                user_id,
                "participant",
                "created",
                None,
                "pending",
                {"priority": priority, "due_at": due_at, "safety_route": safety_route},
            )
        if reservation is None or record_side_effect(
            conn,
            idempotency_record_id=reservation.id,
            effect_type="risk_task",
            effect_key="supervision_risk_review",
            status="committed" if should_create_risk_review(risk_result) else "not_required",
            metadata={"resource_id": request_id, "risk_level": stored_risk_level},
        ):
            if not public_2c:
                create_risk_review_record(conn, user_id, "supervision", request_id, risk_result)
        if reservation is None or record_side_effect(
            conn,
            idempotency_record_id=reservation.id,
            effect_type="audit",
            effect_key="supervision_requested",
            status="committed",
            metadata={"resource_id": request_id},
        ):
            write_audit_log(
                conn,
                action="supervision_requested",
                actor_id=user_id,
                target_type="supervision_request",
                target_id=request_id,
                metadata={"priority": priority, "due_at": due_at, "safety_route": safety_route},
            )
        row = conn.execute("SELECT * FROM supervision_requests WHERE id = ?", (request_id,)).fetchone()
        item = _public_item(row_to_dict(row))
        item["risk"] = risk_result
        item["boundary_notice"] = risk_result.get("boundary_notice")
        item["idempotency_replayed"] = False
        item = _participant_item(item, public_2c=public_2c)
        if reservation is not None:
            store_idempotency_response(
                conn,
                idempotency_record_id=reservation.id,
                response=item,
                response_status=201,
            )
        conn.commit()

    return ok(item, status=201)


@bp.get("/<request_id>")
def get_supervision_request(request_id: str):
    try:
        actor_user_id = resolve_actor_user_id()
    except AuthError as exc:
        return auth_error_response(exc)
    with get_connection() as conn:
        apply_pending_schema_migrations(conn)
        row = conn.execute("SELECT * FROM supervision_requests WHERE id = ?", (request_id,)).fetchone()
        if row is None:
            return fail("not_found", "没有找到对应督导请求。", status=404)
        item = row_to_dict(row)
        if str(item["user_id"]) != str(actor_user_id):
            return fail("forbidden", "只能查看自己的人工支持请求。", status=403)
    return ok(_public_item(item))


@bp.get("/<request_id>/reviewer")
def get_supervision_request_for_reviewer(request_id: str):
    try:
        actor = require_role("supervisor", "admin", allow_legacy_admin=False)
    except AuthError as exc:
        return auth_error_response(exc)
    with get_connection() as conn:
        apply_pending_schema_migrations(conn)
        row = conn.execute("SELECT * FROM supervision_requests WHERE id = ?", (request_id,)).fetchone()
        if row is None:
            return fail("not_found", "没有找到对应督导请求。", status=404)
        write_audit_log(
            conn,
            action="supervision_sensitive_contact_viewed",
            actor_id=str(actor["id"]),
            target_type="supervision_request",
            target_id=request_id,
            metadata={"actor_role": actor.get("role"), "contact_present": bool(row["contact"])},
        )
        conn.commit()
    return ok(_public_item(row_to_dict(row), include_contact=True))


@bp.post("/<request_id>/acknowledge")
def acknowledge_supervision_request(request_id: str):
    try:
        actor = require_role("supervisor", "admin", allow_legacy_admin=False)
    except AuthError as exc:
        return auth_error_response(exc)
    timestamp = now_iso()
    with get_connection() as conn:
        apply_pending_schema_migrations(conn)
        row = conn.execute("SELECT * FROM supervision_requests WHERE id = ?", (request_id,)).fetchone()
        if row is None:
            return fail("not_found", "没有找到对应督导请求。", status=404)
        before = row_to_dict(row)
        if before["status"] != "pending":
            return fail("invalid_status_transition", "仅待查看的留言可以接单。", status=409)
        changed = conn.execute(
            """
            UPDATE supervision_requests
            SET status = 'acknowledged', acknowledged_at = ?, acknowledged_by = ?,
                last_actor_id = ?
            WHERE id = ? AND status != 'closed' AND status = ?
            """,
            (timestamp, str(actor["id"]), str(actor["id"]), request_id, before["status"]),
        )
        if changed.rowcount != 1:
            return fail("invalid_status_transition", "留言状态已变更，请刷新后重试。", status=409)
        _event(conn, request_id, str(actor["id"]), str(actor.get("role") or "supervisor"), "acknowledged", before["status"], "acknowledged")
        write_audit_log(conn, "supervision_acknowledged", str(actor["id"]), "supervision_request", request_id, {"previous_status": before["status"]})
        conn.commit()
        updated = conn.execute("SELECT * FROM supervision_requests WHERE id = ?", (request_id,)).fetchone()
    return ok(_public_item(row_to_dict(updated)))


@bp.post("/<request_id>/reply")
def reply_supervision_request(request_id: str):
    try:
        actor = require_role("supervisor", "admin", allow_legacy_admin=False)
    except AuthError as exc:
        return auth_error_response(exc)

    payload = request.get_json(silent=True) or {}
    try:
        reply = bounded_text(
            payload.get("supervisor_reply") or payload.get("reply"),
            "supervisor_reply",
            allow_none=False,
        )
    except InputValidationError as exc:
        return fail(exc.code, exc.message, status=400, details={"field": exc.field})

    timestamp = now_iso()
    with get_connection() as conn:
        apply_pending_schema_migrations(conn)
        row = conn.execute("SELECT * FROM supervision_requests WHERE id = ?", (request_id,)).fetchone()
        if row is None:
            return fail("not_found", "没有找到对应督导请求。", status=404)
        before = row_to_dict(row)
        if before["status"] not in {"pending", "acknowledged", "in_review", "replied", "transferred"}:
            return fail("invalid_status_transition", "已结束的人工支持请求不能继续回复。", status=409)
        changed = conn.execute(
            """
            UPDATE supervision_requests
            SET supervisor_reply = ?, status = 'replied', replied_at = ?, last_actor_id = ?
            WHERE id = ? AND status != 'closed' AND status = ?
            """,
            (reply, timestamp, str(actor["id"]), request_id, before["status"]),
        )
        if changed.rowcount != 1:
            return fail("invalid_status_transition", "留言状态已变更，请刷新后重试。", status=409)
        _event(conn, request_id, str(actor["id"]), str(actor.get("role") or "supervisor"), "replied", before["status"], "replied")
        create_message(
            conn,
            user_id=row["user_id"],
            message_type="supervision_feedback",
            title="老师补充反馈已更新",
            body="你提交的人工支持请求已有补充反馈，可以到消息里查看。这里不替代紧急帮助。",
            source_type="supervision",
            source_id=request_id,
        )
        write_audit_log(conn, "supervision_replied", str(actor["id"]), "supervision_request", request_id, {"previous_status": before["status"]})
        conn.commit()
        updated = conn.execute("SELECT * FROM supervision_requests WHERE id = ?", (request_id,)).fetchone()

    return ok(_public_item(row_to_dict(updated)))


@bp.post("/<request_id>/resolve")
def resolve_supervision_request(request_id: str):
    try:
        actor = require_role("supervisor", "admin", allow_legacy_admin=False)
    except AuthError as exc:
        return auth_error_response(exc)
    payload = request.get_json(silent=True) or {}
    resolution_code = str(payload.get("resolution_code") or "support_completed").strip()[:80]
    if not resolution_code:
        return fail("validation_error", "resolution_code 不能为空。", status=400)
    timestamp = now_iso()
    with get_connection() as conn:
        apply_pending_schema_migrations(conn)
        row = conn.execute("SELECT * FROM supervision_requests WHERE id = ?", (request_id,)).fetchone()
        if row is None:
            return fail("not_found", "没有找到对应督导请求。", status=404)
        before = row_to_dict(row)
        if before["status"] not in {"pending", "acknowledged", "in_review", "replied", "transferred"}:
            return fail("invalid_status_transition", "请求已经关闭。", status=409)
        changed = conn.execute(
            """
            UPDATE supervision_requests
            SET status = 'resolved', resolved_at = ?, resolved_by = ?,
                resolution_code = ?, last_actor_id = ?
            WHERE id = ? AND status != 'closed' AND status = ?
            """,
            (timestamp, str(actor["id"]), resolution_code, str(actor["id"]), request_id, before["status"]),
        )
        if changed.rowcount != 1:
            return fail("invalid_status_transition", "留言状态已变更，请刷新后重试。", status=409)
        _event(conn, request_id, str(actor["id"]), str(actor.get("role") or "supervisor"), "resolved", before["status"], "resolved", {"resolution_code": resolution_code})
        write_audit_log(conn, "supervision_resolved", str(actor["id"]), "supervision_request", request_id, {"resolution_code": resolution_code})
        conn.commit()
        updated = conn.execute("SELECT * FROM supervision_requests WHERE id = ?", (request_id,)).fetchone()
    return ok(_public_item(row_to_dict(updated)))


@bp.post("/<request_id>/withdraw", endpoint="withdraw_own_supervision_request")
def withdraw_my_supervision_request(request_id: str):
    """Allow the owning participant to withdraw a still-pending supervision request."""
    try:
        actor = require_role("parent", "student", allow_legacy_admin=False)
    except AuthError as exc:
        return auth_error_response(exc)
    timestamp = now_iso()
    with get_connection() as conn:
        apply_pending_schema_migrations(conn)
        row = conn.execute("SELECT * FROM supervision_requests WHERE id = ?", (request_id,)).fetchone()
        if row is None:
            return fail("not_found", "没有找到对应督导请求。", status=404)
        before = row_to_dict(row)
        if str(before["user_id"]) != str(actor["id"]):
            return fail("forbidden", "只能撤回自己的人工支持留言。", status=403)
        if before["status"] != "pending":
            return fail("invalid_status_transition", "仅待查看状态的留言可以撤回。", status=409)
        changed = conn.execute(
            """
            UPDATE supervision_requests
            SET status = 'closed', resolved_at = ?, resolved_by = ?,
                resolution_code = 'user_withdrawn', last_actor_id = ?
            WHERE id = ? AND user_id = ? AND status = 'pending'
            """,
            (timestamp, str(actor["id"]), str(actor["id"]), request_id, str(actor["id"])),
        )
        if changed.rowcount != 1:
            return fail("invalid_status_transition", "仅待查看状态的留言可以撤回。", status=409)
        _event(
            conn,
            request_id,
            str(actor["id"]),
            str(actor.get("role") or "parent"),
            "withdrawn",
            before["status"],
            "closed",
            {"resolution_code": "user_withdrawn"},
        )
        write_audit_log(
            conn,
            "supervision_withdrawn",
            str(actor["id"]),
            "supervision_request",
            request_id,
            {"previous_status": before["status"]},
        )
        conn.commit()
        updated = conn.execute("SELECT * FROM supervision_requests WHERE id = ?", (request_id,)).fetchone()
    public_2c = effective_deployment_channel(current_app.config)["deployment_channel"] == "public_2c"
    return ok(_participant_item(_public_item(row_to_dict(updated)), public_2c=public_2c))
