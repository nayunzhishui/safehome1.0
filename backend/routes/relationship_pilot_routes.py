"""Thin HTTP adapter for the relationship-pilot domain modules."""

from __future__ import annotations

import json

from flask import Blueprint, Response, request

from routes.auth_utils import (
    AuthError,
    auth_error_response,
    require_capability,
    require_login,
)
from database import get_connection, rows_to_dicts, write_audit_log
from routes.utils import fail, ok
from services.participant_safeguard_service import ParticipantSafeguardError, assert_participant_capability
from services.relationship_enrollment_service import (
    RESEARCH_ROLES, RelationshipPilotError, ServiceResult, create_enrollment,
    ensure_researcher_access, expand_enrollment, expand_task, get_enrollment, list_enrollments,
)
from services.relationship_growth_service import create_longitudinal_entry, get_growth, researcher_dashboard
from services.relationship_report_service import confirm_report, create_report, get_report, save_hypothesis_feedback, send_report, update_report
from services.relationship_task_service import create_narrative, create_note, create_task, confirm_narrative, get_narrative
from services.research_access_service import sees_all_participants
from services.research_work_item_service import research_authorized_column
from services.runtime_metrics import record_operation_failure


bp = Blueprint("relationship_pilot", __name__, url_prefix="/api/relationship-pilot")


@bp.before_request
def _validate_json_object():
    if request.method in {"POST", "PUT", "PATCH"} and request.get_data() and not isinstance(request.get_json(silent=True), dict):
        return fail("validation_error", "请求正文必须为 JSON 对象。", status=400)


def _actor():
    try:
        actor = require_login(allow_legacy_admin=False)
        return actor, None
    except AuthError as exc:
        return None, auth_error_response(exc)


def _researcher(capability_id: str):
    try:
        actor = require_capability(capability_id, allow_legacy_admin=False)
        if actor.get("showcase_access") or actor["role"] not in RESEARCH_ROLES:
            raise AuthError("需要正式研究人员账号。", status=403)
        return actor, None
    except AuthError as exc:
        return None, auth_error_response(exc)


def _participant_research_guard(actor: dict):
    """Apply the ordinary participant safeguard even if showcase changes role."""
    participant_role = str(actor.get("original_role") or actor.get("role") or "")
    if participant_role != "student":
        return None
    try:
        assert_participant_capability(str(actor["id"]), "research")
    except ParticipantSafeguardError as exc:
        return fail(exc.code, exc.message, status=exc.status, details=exc.details or None)
    return None


def _respond(callable_, *args, **kwargs):
    try:
        result: ServiceResult = callable_(*args, **kwargs)
    except RelationshipPilotError as exc:
        record_operation_failure(callable_.__name__)
        return fail(exc.code, exc.message, status=exc.status, details=exc.details or None)
    except Exception:
        record_operation_failure(callable_.__name__)
        raise
    return ok(result.data, status=result.status)


@bp.post("/enrollments")
def create_enrollment_route():
    actor, error = _actor()
    if error:
        return error
    guard_error = _participant_research_guard(actor)
    if guard_error:
        return guard_error
    return _respond(create_enrollment, actor, request.get_json(silent=True) or {})


@bp.get("/enrollments")
def list_enrollments_route():
    actor, error = _actor()
    if error:
        return error
    if actor["role"] in RESEARCH_ROLES:
        # The archived listing trusted stale legacy assignments. Staff must
        # use the bounded, expiry-aware dashboard projection.
        return researcher_dashboard_route()
    return _respond(list_enrollments, actor)


def _staff_enrollment(actor: dict, enrollment_id: str) -> ServiceResult:
    """Keep the permission check and staff-only material on the same connection."""
    with get_connection() as conn:
        row = conn.execute(
            f"""SELECT e.id, e.user_id, e.assessment_result_id, e.worksheet_id, e.profile_model_id,
                       e.profile_cluster_id, e.dimensions_json, e.radar_features_json, e.profile_json,
                       e.consent_scope, e.assigned_researcher_id, e.status, e.review_status, e.created_at, e.updated_at
                FROM relationship_pilot_enrollments e JOIN users u ON u.id = e.user_id
                WHERE e.id = ? AND e.status IN ('active', 'enrolled', 'completed') AND u.status != 'deleted'
                  AND {research_authorized_column('e.user_id')}""",
            (enrollment_id,),
        ).fetchone()
        if not row:
            raise RelationshipPilotError("not_found", "没有找到可访问的报名记录。", 404)
        enrollment = dict(row)
        ensure_researcher_access(actor, enrollment, conn=conn)
        args = (enrollment_id, enrollment["user_id"])
        tasks = rows_to_dicts(conn.execute(
            """SELECT id, enrollment_id, user_id, task_type, drawing_data_json, narration,
                      answers_json, material_consent, risk_level, review_status, created_at, updated_at
               FROM relationship_pilot_tasks WHERE enrollment_id = ? AND user_id = ?
               ORDER BY created_at, id""", args,
        ).fetchall())
        reports = rows_to_dicts(conn.execute(
            """SELECT id, status, version, created_at, confirmed_at FROM relationship_screening_reports
               WHERE enrollment_id = ? AND user_id = ? ORDER BY created_at, id""", args,
        ).fetchall())
        notes = rows_to_dicts(conn.execute(
            """SELECT id, enrollment_id, researcher_id, note, created_at, updated_at
               FROM relationship_research_notes WHERE enrollment_id = ? ORDER BY created_at, id""",
            (enrollment_id,),
        ).fetchall())
        write_audit_log(conn, "relationship_enrollment_viewed", actor["id"], "relationship_pilot_enrollment",
                        enrollment_id, {"role": actor["role"], "contains_sensitive_material": bool(tasks)})
        conn.commit()
    for task in tasks:
        if not task["material_consent"]:
            for field in ("drawing_data_json", "answers_json", "narration"):
                task.pop(field, None)
    return ServiceResult({
        **expand_enrollment(enrollment), "scope_status": "admin_all" if sees_all_participants(actor) else "assigned",
        "reports": reports, "research_notes": notes, "tasks": [expand_task(task, include_sensitive=bool(task["material_consent"])) for task in tasks],
    })


@bp.get("/enrollments/<enrollment_id>")
def get_enrollment_route(enrollment_id: str):
    actor, error = _actor()
    if error:
        return error
    if actor["role"] in RESEARCH_ROLES:
        return _respond(_staff_enrollment, actor, enrollment_id)
    return _respond(get_enrollment, actor, enrollment_id)


@bp.post("/enrollments/<enrollment_id>/report")
def create_report_route(enrollment_id: str):
    actor, error = _researcher("research.feedback.write")
    if error:
        return error
    return _respond(create_report, actor, enrollment_id)


@bp.get("/reports/<report_id>")
def get_report_route(report_id: str):
    actor, error = _actor()
    if error:
        return error
    download = request.args.get("download") == "1"
    try:
        result = get_report(actor, report_id, download=download)
    except RelationshipPilotError as exc:
        return fail(exc.code, exc.message, status=exc.status, details=exc.details or None)
    if download:
        body = json.dumps(result.data, ensure_ascii=False, indent=2)
        return Response(body, mimetype="application/json", headers={"Content-Disposition": f'attachment; filename="relationship-report-{report_id}.json"'})
    return ok(result.data, status=result.status)


@bp.put("/reports/<report_id>/hypotheses/<int:hypothesis_index>")
def save_hypothesis_feedback_route(report_id: str, hypothesis_index: int):
    actor, error = _actor()
    if error:
        return error
    guard_error = _participant_research_guard(actor)
    if guard_error:
        return guard_error
    response = str((request.get_json(silent=True) or {}).get("response") or "").strip()
    return _respond(save_hypothesis_feedback, actor, report_id, hypothesis_index, response)


@bp.post("/reports/<report_id>/confirm")
def confirm_report_route(report_id: str):
    actor, error = _researcher("research.feedback.write")
    if error:
        return error
    return _respond(confirm_report, actor, report_id)


@bp.patch("/reports/<report_id>")
def update_report_route(report_id: str):
    actor, error = _researcher("research.feedback.write")
    if error:
        return error
    return _respond(update_report, actor, report_id, request.get_json(silent=True) or {})


@bp.post("/reports/<report_id>/send")
def send_report_route(report_id: str):
    actor, error = _researcher("research.feedback.write")
    if error:
        return error
    return _respond(send_report, actor, report_id)


@bp.post("/enrollments/<enrollment_id>/tasks")
def create_task_route(enrollment_id: str):
    actor, error = _actor()
    if error:
        return error
    guard_error = _participant_research_guard(actor)
    if guard_error:
        return guard_error
    return _respond(
        create_task,
        actor,
        enrollment_id,
        request.get_json(silent=True) or {},
        request.headers.get("Idempotency-Key", ""),
    )


@bp.post("/enrollments/<enrollment_id>/longitudinal")
def create_longitudinal_entry_route(enrollment_id: str):
    actor, error = _actor()
    if error:
        return error
    guard_error = _participant_research_guard(actor)
    if guard_error:
        return guard_error
    return _respond(
        create_longitudinal_entry,
        actor,
        enrollment_id,
        request.get_json(silent=True) or {},
        request.headers.get("Idempotency-Key", ""),
    )


@bp.get("/growth")
def relationship_growth_route():
    actor, error = _actor()
    if error:
        return error
    return _respond(get_growth, actor, str(request.args.get("user_id") or "").strip())


@bp.get("/researcher/dashboard")
def researcher_dashboard_route():
    actor, error = _researcher("research.dashboard.read")
    if error:
        return error
    try:
        limit = int(request.args.get("limit", "100"))
        offset = int(request.args.get("offset", "0"))
    except ValueError:
        return fail("validation_error", "分页参数必须为整数。", status=400)
    if not 1 <= limit <= 100 or not 0 <= offset <= 2**31 - 1:
        return fail("validation_error", "limit 需为 1 至 100，offset 需为非负整数且在有效范围内。", status=400)
    return _respond(
        researcher_dashboard, actor, limit=limit, offset=offset,
        status=request.args.get("status", "").strip(), q=request.args.get("q", "").strip(),
    )


@bp.post("/enrollments/<enrollment_id>/notes")
def create_note_route(enrollment_id: str):
    actor, error = _researcher("research.feedback.write")
    if error:
        return error
    note = str((request.get_json(silent=True) or {}).get("note") or "")
    return _respond(create_note, actor, enrollment_id, note)


@bp.post("/enrollments/<enrollment_id>/narrative")
def create_narrative_route(enrollment_id: str):
    actor, error = _researcher("research.narrative.manage")
    if error:
        return error
    return _respond(create_narrative, actor, enrollment_id, request.get_json(silent=True) or {})


@bp.post("/narratives/<narrative_id>/confirm")
def confirm_narrative_route(narrative_id: str):
    actor, error = _researcher("research.narrative.manage")
    if error:
        return error
    return _respond(confirm_narrative, actor, narrative_id)


@bp.get("/narratives/<narrative_id>")
def get_narrative_route(narrative_id: str):
    actor, error = _actor()
    if error:
        return error
    return _respond(get_narrative, actor, narrative_id)
