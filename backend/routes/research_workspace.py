"""Role-scoped participant matrix and read-only multi-module dossier."""

from __future__ import annotations

import re
from datetime import datetime, timedelta, timezone

from flask import Blueprint, current_app, request

from database import get_connection, now_iso, rows_to_dicts, write_audit_log
from routes.auth_utils import AuthError, auth_error_response, require_role
from routes.utils import fail, ok, parse_int
from services.research_queue_service import PENDING_FEEDBACK_REVIEW, list_research_queue, sync_all_work_item_sources
from services.research_delivery_service import (
    ResearchDeliveryError,
    confirm_delivery,
    create_delivery,
    get_delivery,
    list_deliveries,
    preview_delivery,
    save_draft,
    send_delivery,
    withdraw_delivery,
)
from services.research_work_item_service import (
    WorkItemError,
    get_work_item_detail,
    get_work_item_metrics,
    perform_work_item_action,
    research_authorized_column as _research_authorized_column,
)
from services.research_participant_service import (
    ParticipantModulePermissionError,
    anonymous_id,
    can_read_module,
    list_module,
    participant_summary,
    resolve_anonymous_search_user_ids,
)
from services.research_group_insights_service import build_group_insights, normalize_window
from services.research_access_service import sees_all_participants
from services.research_assessment_service import (
    INVITATION_SENDER_ROLES,
    PARTICIPANT_ROLES,
    ResearchAssessmentError,
    assessment_result_detail,
    catalog_item,
    list_assessment_invitations,
    load_assessment_result,
    send_assessment_invitation,
    withdraw_assessment_invitation,
)
from routes.assessments import user_visible_worksheets, worksheets_by_id
from routes.admin import build_content_health_summary, query_recent_export_history


bp = Blueprint("research_workspace", __name__, url_prefix="/api/research")


def _assigned_only(actor: dict) -> bool:
    return actor.get("role") in {"researcher", "supervisor"} and not sees_all_participants(actor)


def _scope_label(actor: dict) -> str:
    return "assigned_participants" if _assigned_only(actor) else "all_participants"


def _formal_staff_scope(actor: dict) -> dict:
    # A preview header cannot turn a real scoped researcher into an administrator.
    original = actor.get("original_role")
    if original in INVITATION_SENDER_ROLES:
        return {**actor, "role": original, "showcase_access": False, "showcase_full_access": False}
    return actor


def _actor():
    try:
        actor = require_role("researcher", "supervisor", "admin", allow_legacy_admin=False)
        return actor, None
    except AuthError as exc:
        return None, auth_error_response(exc)


def _formal_actor():
    """Writes and work-item metrics must use the signed-in staff role, never preview access."""
    actor, error = _actor()
    if error:
        return None, error
    actor = _formal_staff_scope(actor)
    if actor.get("showcase_access") or actor.get("role") not in INVITATION_SENDER_ROLES:
        return None, fail("formal_role_required", "请使用正式研究人员账号。", status=403)
    return actor, None


def _delivery_error(exc: ResearchDeliveryError):
    return fail(exc.code, str(exc), status=exc.status)


def _idempotency_key(payload: dict) -> str:
    return str(request.headers.get("Idempotency-Key") or payload.get("idempotency_key") or "").strip()


@bp.get("/deliveries")
def get_research_deliveries():
    actor, error = _actor()
    if error:
        return error
    enrollment_id = str(request.args.get("enrollment_id") or "").strip()
    page = parse_int(request.args.get("page"), 1) or 1
    page_size = parse_int(request.args.get("page_size"), 20) or 20
    if not enrollment_id:
        return fail("validation_error", "请选择参与者。", status=400)
    if page < 1 or page_size < 1 or page_size > 100:
        return fail("validation_error", "page 需大于等于1，page_size 需为1至100。", status=400)
    try:
        return ok(list_deliveries(actor, enrollment_id, page, page_size))
    except ResearchDeliveryError as exc:
        return _delivery_error(exc)


@bp.post("/deliveries")
def create_research_delivery():
    actor, error = _formal_actor()
    if error:
        return error
    payload = request.get_json(silent=True) or {}
    try:
        data, status = create_delivery(actor, payload, _idempotency_key(payload))
        return ok(data, status=status)
    except ResearchDeliveryError as exc:
        return _delivery_error(exc)


@bp.get("/deliveries/<workflow_id>")
def get_research_delivery(workflow_id: str):
    actor, error = _actor()
    if error:
        return error
    try:
        return ok(get_delivery(actor, workflow_id))
    except ResearchDeliveryError as exc:
        return _delivery_error(exc)


@bp.patch("/deliveries/<workflow_id>")
def update_research_delivery(workflow_id: str):
    actor, error = _formal_actor()
    if error:
        return error
    payload = request.get_json(silent=True) or {}
    try:
        return ok(save_draft(actor, workflow_id, payload, _idempotency_key(payload)))
    except ResearchDeliveryError as exc:
        return _delivery_error(exc)


def _delivery_action(workflow_id: str, action):
    actor, error = _formal_actor()
    if error:
        return error
    payload = request.get_json(silent=True) or {}
    try:
        result = action(actor, workflow_id, payload, _idempotency_key(payload))
        if isinstance(result, tuple):
            data, status = result
            return ok(data, status=status)
        return ok(result)
    except ResearchDeliveryError as exc:
        return _delivery_error(exc)


@bp.post("/deliveries/<workflow_id>/preview")
def preview_research_delivery(workflow_id: str):
    return _delivery_action(workflow_id, preview_delivery)


@bp.post("/deliveries/<workflow_id>/confirm")
def confirm_research_delivery(workflow_id: str):
    return _delivery_action(workflow_id, confirm_delivery)


@bp.post("/deliveries/<workflow_id>/send")
def send_research_delivery(workflow_id: str):
    return _delivery_action(workflow_id, send_delivery)


@bp.post("/deliveries/<workflow_id>/withdraw")
def withdraw_research_delivery(workflow_id: str):
    return _delivery_action(workflow_id, withdraw_delivery)


def _allowed_user_clause(actor: dict, alias: str = "u") -> tuple[str, list[str]]:
    consent_clause = _research_authorized_column(f"{alias}.id")
    if not _assigned_only(actor):
        return consent_clause, []
    return (
        f"""EXISTS (
            SELECT 1
            FROM relationship_pilot_enrollments access_e
            JOIN research_scope_assignments access_a
              ON access_a.enrollment_id = access_e.id
            WHERE access_e.user_id = {alias}.id
              AND access_e.status IN ('enrolled', 'active')
              AND access_a.actor_id = ?
              AND access_a.assignment_role = ?
              AND access_a.status = 'active'
              AND (access_a.expires_at IS NULL OR access_a.expires_at > ?)
        ) AND ({consent_clause})""",
        [str(actor["id"]), str(actor["role"]), now_iso()],
    )


def _scoped_user_column(actor: dict, column: str) -> tuple[str, list[str]]:
    if not _assigned_only(actor):
        return "1 = 1", []
    return (
        f"""{column} IN (
            SELECT access_e.user_id
            FROM relationship_pilot_enrollments access_e
            JOIN research_scope_assignments access_a ON access_a.enrollment_id = access_e.id
            WHERE access_a.actor_id = ?
              AND access_a.assignment_role = ?
              AND access_a.status = 'active'
              AND (access_a.expires_at IS NULL OR access_a.expires_at > ?)
              AND access_e.status IN ('enrolled', 'active')
        )""",
        [str(actor["id"]), str(actor["role"]), now_iso()],
    )


def _participant_in_scope(conn, actor: dict, user_id: str):
    allowed_clause, params = _allowed_user_clause(actor)
    return conn.execute(
        f"SELECT id, role FROM users u WHERE u.id = ? AND COALESCE(u.status, 'active') != 'deleted' AND ({allowed_clause})",
        tuple([user_id, *params]),
    ).fetchone()


def _status_counts(conn, table: str, scope_clause: str, params: list[str]) -> dict[str, int]:
    rows = conn.execute(
        f"SELECT status, COUNT(*) AS count FROM {table} WHERE {scope_clause} GROUP BY status",
        tuple(params),
    ).fetchall()
    return {str(row["status"]): int(row["count"]) for row in rows}


@bp.get("/staff-directory")
def get_staff_directory():
    try:
        actor = _formal_staff_scope(require_role("supervisor", "admin", allow_legacy_admin=False))
    except AuthError as exc:
        return auth_error_response(exc)
    if actor.get("showcase_access") or actor.get("role") not in {"supervisor", "admin"}:
        return fail("forbidden", "仅限正式督导和管理员查看。", status=403)
    role = request.args.get("role", "").strip()
    query = request.args.get("q", "").strip().lower()
    limit = parse_int(request.args.get("limit", "50"))
    if (role and role not in INVITATION_SENDER_ROLES) or limit is None or not 1 <= limit <= 100 or len(query) > 100:
        return fail("validation_error", "角色或检索条件无效，limit 需为 1 至 100。", status=400)
    filters = ["status = 'active'", "role IN ('researcher', 'supervisor', 'admin')"]
    params = []
    if role:
        filters.append("role = ?")
        params.append(role)
    if query:
        filters.append("(INSTR(LOWER(id), ?) > 0 OR INSTR(LOWER(COALESCE(nickname, '')), ?) > 0)")
        params.extend((query, query))
    with get_connection() as conn:
        rows = conn.execute(
            f"""SELECT id, nickname, role FROM users WHERE {' AND '.join(filters)}
                ORDER BY role, nickname, id LIMIT ?""",
            (*params, limit),
        ).fetchall()
        items = []
        for staff in rows_to_dicts(rows):
            # A nickname can itself contain a phone number or an email.
            nickname = str(staff["nickname"] or "")
            if "@" in nickname or re.search(r"(?:\d[\s()+-]*){7,}", nickname):
                staff["nickname"] = "工作人员"
            items.append(staff)
        write_audit_log(conn, "research_staff_directory_viewed", actor["id"], "staff_directory", role or "all",
                        {"count": len(items), "query_used": bool(query)})
        conn.commit()
    return ok({"items": items, "count": len(items)})


@bp.get("/participants")
def list_participants():
    actor, error = _actor()
    if error:
        return error
    query = str(request.args.get("q") or "").strip().lower()
    page = parse_int(request.args.get("page"), 1)
    legacy_limit = parse_int(request.args.get("limit"), 50)
    page_size = parse_int(request.args.get("page_size"), legacy_limit)
    page = 1 if page is None else page
    legacy_limit = 50 if legacy_limit is None else legacy_limit
    page_size = legacy_limit if page_size is None else page_size
    if page < 1 or page_size < 1 or page_size > 100:
        return fail("validation_error", "page 需大于等于1，page_size 需为1至100。", status=400)
    worksheet_id = str(request.args.get("worksheet_id") or "").strip()
    allowed_clause, params = _allowed_user_clause(actor)
    # Browsing hides empty accounts; a search also finds new users who have no
    # records yet, so a researcher can send them a first scale.
    activity_clause = "" if query else """
        AND (
            EXISTS (SELECT 1 FROM assessment_results a WHERE a.user_id = u.id)
            OR EXISTS (SELECT 1 FROM emotion_diaries d WHERE d.user_id = u.id)
            OR EXISTS (SELECT 1 FROM checkins c WHERE c.user_id = u.id)
            OR EXISTS (SELECT 1 FROM records r WHERE r.user_id = u.id AND r.module_type = 'program_entry')
            OR EXISTS (SELECT 1 FROM relationship_pilot_enrollments e WHERE e.user_id = u.id)
            OR EXISTS (SELECT 1 FROM supervision_requests s WHERE s.user_id = u.id)
        )
    """
    worksheet_clause = ""
    if worksheet_id:
        worksheet_clause = "AND EXISTS (SELECT 1 FROM assessment_results wf WHERE wf.user_id = u.id AND wf.worksheet_id = ?)"
        params.append(worksheet_id)
    offset = (page - 1) * page_size
    with get_connection() as conn:
        search_clause = ""
        if query.startswith("anon_"):
            user_ids = resolve_anonymous_search_user_ids(conn, query)
            if user_ids:
                search_clause = "AND u.id IN (" + ",".join("?" for _ in user_ids) + ")"
                params.extend(user_ids)
            else:
                search_clause = "AND 1 = 0"
        elif query:
            search_clause = "AND (LOWER(u.id) LIKE ? OR LOWER(COALESCE(u.nickname, '')) LIKE ?)"
            params.extend([f"%{query}%", f"%{query}%"])
        participant_clause = f"""
            u.role IN ('parent', 'student', 'user')
            AND COALESCE(u.status, 'active') != 'deleted'
            AND ({allowed_clause})
            {activity_clause}
            {worksheet_clause}
            {search_clause}
        """
        total = int(
            conn.execute(
                f"SELECT COUNT(*) AS count FROM users u WHERE {participant_clause}",
                tuple(params),
            ).fetchone()["count"]
        )
        rows = conn.execute(
            f"""
            SELECT
                u.id AS user_id,
                u.nickname,
                u.role,
                u.updated_at AS last_activity_at,
                (SELECT COUNT(*) FROM assessment_results a WHERE a.user_id = u.id) AS assessment_count,
                (SELECT COUNT(*) FROM emotion_diaries d WHERE d.user_id = u.id) AS diary_count,
                (SELECT COUNT(*) FROM checkins c WHERE c.user_id = u.id) AS checkin_count,
                (SELECT COUNT(*) FROM records r WHERE r.user_id = u.id AND r.module_type = 'program_entry') AS program_count,
                (SELECT COUNT(*) FROM relationship_pilot_enrollments e WHERE e.user_id = u.id) AS relationship_count,
                (SELECT COUNT(*) FROM supervision_requests s WHERE s.user_id = u.id) AS supervision_count,
                (SELECT COUNT(*) FROM messages m WHERE m.user_id = u.id AND m.status = 'unread') AS unread_message_count
            FROM users u
            WHERE {participant_clause}
            ORDER BY u.updated_at DESC, u.id ASC
            LIMIT ? OFFSET ?
            """,
            tuple([*params, page_size, offset]),
        ).fetchall()
        write_audit_log(
            conn,
            "research_participant_matrix_viewed",
            actor["id"],
            "research_participant_matrix",
            "filtered" if query else "all",
            {"result_count": len(rows), "query_used": bool(query), "worksheet_filter": bool(worksheet_id), "page": page, "page_size": page_size},
        )
        conn.commit()
    items = rows_to_dicts(rows)
    for item in items:
        item["anonymous_id"] = anonymous_id(str(item["user_id"]))
    return ok(
        {
            "items": items,
            "count": len(rows),
            "total": total,
            "page": page,
            "page_size": page_size,
            "has_more": offset + len(rows) < total,
            "scope": _scope_label(actor),
            "boundary_notice": "研究者仅查看获授权范围内的参与者资料；敏感详情访问会写入审计日志。",
        }
    )


@bp.get("/participants/<user_id>")
def get_participant_dossier(user_id: str):
    actor, error = _actor()
    if error:
        return error
    with get_connection() as conn:
        if _participant_in_scope(conn, actor, user_id) is None:
            return fail("not_found", "没有找到可访问的参与者档案。", status=404)
        summary = participant_summary(conn, user_id)
        write_audit_log(
            conn,
            "research_participant_summary_viewed",
            actor["id"],
            "user",
            user_id,
            {"module_count": len(summary["modules"]), "raw_text_included": False},
        )
        conn.commit()
    return ok(summary)


@bp.get("/participants/<user_id>/modules/<module_key>")
def get_participant_module(user_id: str, module_key: str):
    actor, error = _actor()
    if error:
        return error
    page = parse_int(request.args.get("page"), 1)
    page_size = parse_int(request.args.get("page_size"), 20)
    page = 1 if page is None else page
    page_size = 20 if page_size is None else page_size
    if page < 1 or page_size < 1 or page_size > 100:
        return fail("validation_error", "page 需大于等于1，page_size 需为1至100。", status=400)
    if not can_read_module(actor, module_key):
        return fail("forbidden", "仅限督导或管理员查看人工支持留言明细。", status=403)
    with get_connection() as conn:
        if _participant_in_scope(conn, actor, user_id) is None:
            return fail("not_found", "没有找到可访问的参与者档案。", status=404)
        try:
            payload = list_module(
                conn,
                user_id,
                module_key,
                page=page,
                page_size=page_size,
                date_from=str(request.args.get("date_from") or "").strip(),
                date_to=str(request.args.get("date_to") or "").strip(),
                item_type=str(request.args.get("type") or "").strip(),
                status=str(request.args.get("status") or "").strip(),
                batch=str(request.args.get("batch") or "").strip(),
                actor=actor,
            )
        except ParticipantModulePermissionError as exc:
            return fail("forbidden", str(exc), status=403)
        except KeyError:
            return fail("validation_error", "未知的参与者档案标签。", status=400)
        write_audit_log(
            conn,
            "research_participant_sensitive_module_viewed" if payload["sensitive"] else "research_participant_timeline_viewed",
            actor["id"],
            f"research_participant_{module_key}",
            user_id,
            {
                "module": module_key,
                "result_count": payload["count"],
                "page": page,
                "page_size": page_size,
                "filter_flags": {
                    "batch": bool(request.args.get("batch")),
                    "date": bool(request.args.get("date_from") or request.args.get("date_to")),
                    "type": bool(request.args.get("type")),
                    "status": bool(request.args.get("status")),
                },
            },
        )
        conn.commit()
    payload["boundary_notice"] = "仅按当前标签读取必要资料；联系方式、登录凭据和无关敏感字段不会返回。"
    return ok(payload)


@bp.get("/assessment-catalog")
def get_research_assessment_catalog():
    """Scales a researcher can filter by or send: exactly what 测一测 offers participants."""
    actor, error = _actor()
    if error:
        return error
    return ok({"items": [catalog_item(item) for item in user_visible_worksheets()]})


@bp.get("/participants/<user_id>/assessments/<result_id>")
def get_participant_assessment_result(user_id: str, result_id: str):
    actor, error = _actor()
    if error:
        return error
    with get_connection() as conn:
        if _participant_in_scope(conn, actor, user_id) is None:
            return fail("not_found", "没有找到可访问的参与者档案。", status=404)
        row = load_assessment_result(conn, user_id, result_id)
        if row is None:
            return fail("not_found", "没有找到这份量表结果。", status=404)
        write_audit_log(
            conn,
            "research_participant_assessment_viewed",
            actor["id"],
            "assessment_result",
            result_id,
            {"user_id": user_id, "worksheet_id": row.get("worksheet_id")},
        )
        conn.commit()
    return ok(assessment_result_detail(row, worksheets_by_id().get))


@bp.get("/participants/<user_id>/assessment-invitations")
def list_participant_assessment_invitations(user_id: str):
    actor, error = _actor()
    if error:
        return error
    titles = {item.get("id"): catalog_item(item)["title"] for item in user_visible_worksheets()}
    with get_connection() as conn:
        if _participant_in_scope(conn, actor, user_id) is None:
            return fail("not_found", "没有找到可访问的参与者档案。", status=404)
        items = list_assessment_invitations(conn, user_id)
    for item in items:
        item["worksheet_title"] = titles.get(item["worksheet_id"]) or item["title"]
    return ok({"items": items})


@bp.post("/participants/<user_id>/assessment-invitations")
def create_participant_assessment_invitation(user_id: str):
    actor, error = _formal_actor()
    if error:
        return error
    payload = request.get_json(silent=True) or {}
    worksheet_id = str(payload.get("worksheet_id") or "").strip()
    worksheet = next((item for item in user_visible_worksheets() if item.get("id") == worksheet_id), None)
    if worksheet is None:
        return fail("validation_error", "请从测一测目前开放的量表里选择。", status=400)
    with get_connection() as conn:
        target = _participant_in_scope(conn, actor, user_id)
        if target is None or target["role"] not in PARTICIPANT_ROLES:
            return fail("not_found", "没有找到可访问的参与者档案。", status=404)
        try:
            message = send_assessment_invitation(conn, actor, user_id, worksheet)
        except ResearchAssessmentError as exc:
            return fail(exc.code, str(exc), status=exc.status)
        conn.commit()
    return ok(message, status=201)


@bp.post("/participants/<user_id>/assessment-invitations/<invitation_id>/withdraw")
def withdraw_participant_assessment_invitation(user_id: str, invitation_id: str):
    actor, error = _formal_actor()
    if error:
        return error
    payload = request.get_json(silent=True) if request.get_data() else {}
    if not isinstance(payload, dict) or not isinstance(payload.get("reason", ""), str):
        return fail("validation_error", "请提供有效的撤回说明。", status=400)
    try:
        with get_connection() as conn:
            if getattr(conn, "provider", None) != "mysql" and not conn.in_transaction:
                conn.execute("BEGIN IMMEDIATE")
            target = _participant_in_scope(conn, actor, user_id)
            if target is None or target["role"] not in PARTICIPANT_ROLES:
                return fail("not_found", "没有找到可访问的参与者档案。", status=404)
            result = withdraw_assessment_invitation(
                conn, actor, user_id, invitation_id, reason=payload.get("reason", ""),
            )
            conn.commit()
    except ResearchAssessmentError as exc:
        return fail(exc.code, str(exc), status=exc.status)
    return ok(result)


def _beijing_windows(timestamp: str) -> tuple[str, str, str, str]:
    local = datetime.fromisoformat(timestamp.replace("Z", "+00:00")).astimezone(timezone(timedelta(hours=8)))
    midnight = local.replace(hour=0, minute=0, second=0, microsecond=0)
    monday = midnight - timedelta(days=midnight.weekday())
    return tuple(
        point.astimezone(timezone.utc).isoformat()
        for point in (midnight, midnight + timedelta(days=1), monday, monday + timedelta(days=7))
    )


def _activity_summary(conn, actor: dict, timestamp: str, pending_risk_reviews: int) -> dict:
    today, tomorrow, monday, next_monday = _beijing_windows(timestamp)

    def aggregate(table: str, columns: str, bounds: tuple = (), *, require_consent: bool = True) -> dict:
        scope, params = _scoped_user_column(actor, "src.user_id")
        if require_consent:
            scope += f" AND ({_research_authorized_column('src.user_id')})"
        row = conn.execute(
            f"SELECT {columns} FROM {table} src WHERE {scope}", (*bounds, *params),
        ).fetchone()
        return {key: int(value) for key, value in dict(row).items()}

    # Match the profile queue: only the latest review can clear a flagged profile.
    pending_profiles = """COUNT(CASE WHEN (
        src.requires_review = 1 OR src.risk_level = 'high' OR src.confidence < 0.5
    ) AND COALESCE((
        SELECT pr.review_status FROM profile_reviews pr WHERE pr.profile_id = src.id
        ORDER BY pr.created_at DESC, pr.id DESC LIMIT 1
    ), 'pending') NOT IN ('reviewed', 'closed') THEN 1 END) AS pending_profile_reviews"""
    in_window = "COUNT(CASE WHEN src.created_at >= ? AND src.created_at < ? THEN 1 END)"
    return {
        **aggregate("emotion_diaries", f"COUNT(*) AS total_diaries, {in_window} AS today_diaries", (today, tomorrow)),
        **aggregate("checkins", f"COUNT(*) AS total_checkins, {in_window} AS weekly_checkins", (monday, next_monday)),
        **aggregate("goals", "COUNT(CASE WHEN src.status = 'active' THEN 1 END) AS active_goals"),
        **aggregate("relationship_pilot_enrollments",
                    "COUNT(DISTINCT CASE WHEN src.status IN ('enrolled', 'active') THEN src.user_id END) AS enrolled_participants"),
        **aggregate("assessment_results", "COUNT(*) AS total_assessments"),
        **aggregate("student_profiles", pending_profiles),
        **aggregate("feedback_ledger",
                    f"COUNT(CASE WHEN {PENDING_FEEDBACK_REVIEW} THEN 1 END) AS pending_feedback_reviews"),
        # Safety operations retain their own role scope independently of research consent.
        **aggregate("risk_review_records", """COUNT(CASE WHEN src.risk_level = 'high'
                        AND src.created_at >= ? AND src.created_at < ? THEN 1 END) AS today_high_risk""",
                    (today, tomorrow), require_consent=False),
        "pending_risk_reviews": int(pending_risk_reviews),
    }


@bp.get("/operations")
def get_research_operations():
    """Return role-scoped operational counts without participant secrets or raw text."""

    actor, error = _actor()
    if error:
        return error
    scope_clause, params = _scoped_user_column(actor, "user_id")
    timestamp = now_iso()
    with get_connection() as conn:
        preference_rows = conn.execute(
            f"SELECT consent_status, COUNT(*) AS count FROM notification_preferences WHERE {scope_clause} GROUP BY consent_status",
            tuple(params),
        ).fetchall()
        preference_counts = {str(row["consent_status"]): int(row["count"]) for row in preference_rows}
        delivery_counts = _status_counts(conn, "notification_deliveries", scope_clause, params)
        retry_count = conn.execute(
            f"""
            SELECT COUNT(*) AS count FROM notification_deliveries
            WHERE {scope_clause} AND status = 'failed' AND dead_lettered_at IS NULL
              AND attempt_count < max_attempts
              AND COALESCE(retry_category, CASE
                    WHEN error_code IN ('43101', 'user_refuse', 'subscription_refused') THEN 'reauthorization_required'
                    WHEN error_code IN ('40037', 'template_invalid', 'subscription_fields_invalid', 'subscription_fields_missing') THEN 'template_error'
                    WHEN error_code IN ('40003', 'invalid_openid', 'invalid_recipient') THEN 'permanent_failure'
                    ELSE 'retryable' END) = 'retryable'
            """,
            tuple(params),
        ).fetchone()["count"]
        exhausted_count = conn.execute(
            f"SELECT COUNT(*) AS count FROM notification_deliveries WHERE {scope_clause} AND status = 'failed' AND (dead_lettered_at IS NOT NULL OR attempt_count >= max_attempts)",
            tuple(params),
        ).fetchone()["count"]
        overdue_count = conn.execute(
            f"SELECT COUNT(*) AS count FROM notification_deliveries WHERE {scope_clause} AND status = 'pending' AND scheduled_for <= ?",
            tuple([*params, timestamp]),
        ).fetchone()["count"]
        failure_rows = conn.execute(
            f"""
            SELECT COALESCE(error_code, 'unknown') AS error_code,
                   COALESCE(retry_category, 'unclassified') AS retry_category,
                   COUNT(*) AS count
            FROM notification_deliveries
            WHERE {scope_clause} AND status = 'failed'
            GROUP BY COALESCE(error_code, 'unknown'), COALESCE(retry_category, 'unclassified')
            ORDER BY count DESC, error_code ASC
            LIMIT 8
            """,
            tuple(params),
        ).fetchall()
        report_scope, report_params = _scoped_user_column(actor, "rsr.user_id")
        stage_feedback_count = conn.execute(
            f"""
            SELECT COUNT(*) AS count FROM relationship_screening_reports rsr
            WHERE {report_scope} AND ({_research_authorized_column('rsr.user_id')})
              AND status IN ('pending_review', 'ready', 'confirmed', 'updated')
            """,
            tuple(report_params),
        ).fetchone()["count"]
        supervision_count = conn.execute(
            f"SELECT COUNT(*) AS count FROM supervision_requests WHERE {scope_clause} AND status = 'pending'",
            tuple(params),
        ).fetchone()["count"]
        risk_review_count = conn.execute(
            f"SELECT COUNT(*) AS count FROM risk_review_records WHERE {scope_clause} AND review_status IN ('pending', 'priority_review')",
            tuple(params),
        ).fetchone()["count"]
        privacy_request_count = 0
        privacy_actor = _formal_staff_scope(actor)
        privacy_available = privacy_actor["role"] in {"admin", "supervisor"} and not privacy_actor.get("showcase_access")
        if privacy_available:
            privacy_scope, privacy_params = _scoped_user_column(privacy_actor, "pr.user_id")
            privacy_request_count = conn.execute(
                f"""SELECT COUNT(*) AS count FROM privacy_requests pr
                    WHERE ({privacy_scope}) AND pr.status IN ('pending', 'processing')""",
                tuple(privacy_params),
            ).fetchone()["count"]
        activity_summary = _activity_summary(conn, actor, timestamp, risk_review_count)
        recent_exports = query_recent_export_history(conn, limit=10)
        write_audit_log(
            conn,
            "research_operations_viewed",
            actor["id"],
            "research_operations",
            "assigned" if _assigned_only(actor) else "all",
            {
                "notification_failed": delivery_counts.get("failed", 0),
                "stage_feedback_pending": int(stage_feedback_count),
                "supervision_pending": int(supervision_count),
            },
        )
        conn.commit()

    content_health = build_content_health_summary()
    return ok(
        {
            "scope": _scope_label(actor),
            "generated_at": timestamp,
            "notification_preferences": {
                "accepted": preference_counts.get("accepted", 0),
                "rejected": preference_counts.get("rejected", 0),
                "consumed": preference_counts.get("consumed", 0),
                "unknown": preference_counts.get("unknown", 0),
            },
            "notification_deliveries": {
                "pending": delivery_counts.get("pending", 0),
                "sending": delivery_counts.get("sending", 0),
                "sent": delivery_counts.get("sent", 0),
                "failed": delivery_counts.get("failed", 0),
                "retry_queue": int(retry_count),
                "exhausted": int(exhausted_count),
                "overdue": int(overdue_count),
            },
            "failure_reasons": [
                {"error_code": str(row["error_code"]), "retry_category": str(row["retry_category"]), "count": int(row["count"])} for row in failure_rows
            ],
            "backlog": {
                "stage_feedback": int(stage_feedback_count),
                "supervision": int(supervision_count),
                "risk_review": int(risk_review_count),
                "privacy_requests": int(privacy_request_count),
            },
            "recent_exports": recent_exports,
            "content_health": content_health,
            "privacy_management_available": privacy_available,
            "operations_write_enabled": bool(current_app.config.get("RESEARCH_OPERATIONS_WRITE_ENABLED", False)),
            "activity_summary": activity_summary,
            "boundary_notice": "仅展示脱敏数量和错误代码，不返回 OpenID、模板密钥、联系方式或填写原文。",
        }
    )


@bp.get("/queues")
def get_research_queue():
    """Thin adapter for the role-scoped queue domain service."""

    actor, error = _actor()
    if error:
        return error
    page = parse_int(request.args.get("page", "1"))
    page_size = parse_int(request.args.get("page_size", "20"))
    if page is None or page_size is None or page < 1 or not 1 <= page_size <= 100:
        return fail("validation_error", "page 需大于等于1，page_size 需为1至100。", status=400)
    try:
        return ok(
            list_research_queue(
                actor,
                queue_name=str(request.args.get("queue") or "").strip(),
                page=page,
                page_size=page_size,
                requested_status=str(request.args.get("status") or "active").strip(),
            )
        )
    except WorkItemError as exc:
        return fail(exc.code, str(exc), status=exc.status)


@bp.post("/work-items/<work_item_id>/actions")
def act_on_research_work_item(work_item_id: str):
    actor, error = _formal_actor()
    if error:
        return error
    if not bool(current_app.config.get("RESEARCH_OPERATIONS_WRITE_ENABLED", False)):
        return fail("operations_write_disabled", "研究运营写操作尚未启用。", status=503)
    payload = request.get_json(silent=True)
    if not isinstance(payload, dict):
        return fail("validation_error", "请求正文必须为 JSON 对象。", status=400)
    action = payload.get("action") or ""
    idempotency_key = request.headers.get("Idempotency-Key") or payload.get("idempotency_key") or ""
    if not isinstance(action, str) or not isinstance(idempotency_key, str):
        return fail("validation_error", "动作和幂等键必须为文本。", status=400)
    action, idempotency_key = action.strip(), idempotency_key.strip()
    version = payload.get("expected_version")
    if isinstance(version, str) and re.fullmatch(r"[0-9]{1,19}", version.strip()):
        version = int(version)
    if type(version) is not int or not 0 <= version < 2**63:
        return fail("validation_error", "expected_version 必须是非负整数。", status=400)
    expected_version = version
    try:
        with get_connection() as conn:
            result = perform_work_item_action(
                conn,
                work_item_id,
                actor,
                action=action,
                expected_version=expected_version,
                idempotency_key=idempotency_key,
                payload=payload,
            )
            conn.commit()
    except WorkItemError as exc:
        return fail(exc.code, str(exc), status=exc.status)
    return ok(result)


@bp.get("/work-items/<work_item_id>")
def get_research_work_item(work_item_id: str):
    actor, error = _actor()
    if error:
        return error
    try:
        with get_connection() as conn:
            detail = get_work_item_detail(conn, work_item_id, actor)
            write_audit_log(
                conn,
                "research_work_item_viewed",
                actor["id"],
                "research_work_item",
                work_item_id,
                {"queue_type": detail["work_item"]["queue_type"]},
            )
            conn.commit()
    except WorkItemError as exc:
        return fail(exc.code, str(exc), status=exc.status)
    return ok(detail)


@bp.get("/work-items/metrics")
def get_research_work_item_metric_snapshot():
    actor, error = _formal_actor()
    if error:
        return error
    window_days = parse_int(request.args.get("window_days"), 7) or 7
    if window_days < 1 or window_days > 90:
        return fail("validation_error", "window_days 需为1至90。", status=400)
    with get_connection() as conn:
        sync_truncation = sync_all_work_item_sources(conn, actor)
        metrics = get_work_item_metrics(conn, actor, window_days)
        metrics["sync_truncation"] = sync_truncation
        write_audit_log(
            conn,
            "research_work_item_metrics_viewed",
            actor["id"],
            "research_work_item_metrics",
            metrics["scope"],
            {"window_days": window_days},
        )
        conn.commit()
    return ok(metrics)


@bp.get("/group-insights")
def get_research_group_insights():
    """Return consented, group-level emotion summaries and networks; never rows or raw text."""

    actor, error = _actor()
    if error:
        return error
    window_days = normalize_window(request.args.get("window_days"))
    scope_clause, params = _scoped_user_column(actor, "d.user_id")
    scope_label = _scope_label(actor)
    with get_connection() as conn:
        payload = build_group_insights(
            conn,
            window_days=window_days,
            scope_clause=scope_clause,
            scope_params=params,
            scope_label=scope_label,
        )
        write_audit_log(
            conn,
            "research_group_insights_viewed",
            actor["id"],
            "research_group_insights",
            f"window_{window_days}",
            {
                "scope": scope_label,
                "availability": payload["availability"],
                "participant_count": payload["participant_count"],
                "raw_text_included": False,
                "individual_results_included": False,
            },
        )
        conn.commit()
    return ok(payload)
