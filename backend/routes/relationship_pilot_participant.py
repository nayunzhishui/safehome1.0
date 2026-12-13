# Author: Antigravity | Date: 2026-12-13 | Tool created by Antigravity
"""Participant-only alternative to the full relationship_pilot blueprint. Mount only one."""

from __future__ import annotations

import json

from flask import Blueprint, Response, request

from routes.auth_utils import AuthError, auth_error_response, require_login
from routes.utils import fail, ok
from services.participant_safeguard_service import (
    ParticipantSafeguardError,
    assert_participant_capability,
)
from services.relationship_enrollment_service import (
    RESEARCH_ROLES,
    RelationshipPilotError,
    ServiceResult,
    create_enrollment,
    get_enrollment,
    list_enrollments,
)
from services.relationship_growth_service import create_longitudinal_entry, get_growth
from services.relationship_report_service import get_report, save_hypothesis_feedback
from services.relationship_task_service import create_task, get_narrative
from services.runtime_metrics import record_operation_failure


participant_bp = Blueprint("relationship_pilot", __name__, url_prefix="/api/relationship-pilot")


def _authenticated_actor():
    try:
        actor = require_login(allow_legacy_admin=False)
        return actor, None
    except AuthError as exc:
        return None, auth_error_response(exc)


def _own_actor(actor: dict) -> dict:
    """Force strictly own-record scoping on public_2c regardless of caller role."""
    if actor.get("role") in RESEARCH_ROLES:
        return {**actor, "role": "parent", "original_role": actor.get("role")}
    return actor


def _participant_research_guard(actor: dict):
    """Apply the minor safeguard check for student participants when enforced."""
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


@participant_bp.before_request
def _enforce_authenticated_and_json():
    if request.method == "OPTIONS":
        return None
    if (
        request.method in {"POST", "PUT", "PATCH"}
        and request.get_data()
        and not isinstance(request.get_json(silent=True), dict)
    ):
        return fail("validation_error", "请求正文必须为 JSON 对象。", status=400)
    _, error = _authenticated_actor()
    return error


@participant_bp.post("/enrollments")
def create_enrollment_route():
    actor, error = _authenticated_actor()
    if error:
        return error
    guard_error = _participant_research_guard(actor)
    if guard_error:
        return guard_error
    return _respond(create_enrollment, _own_actor(actor), request.get_json(silent=True) or {})


@participant_bp.get("/enrollments")
def list_enrollments_route():
    actor, error = _authenticated_actor()
    if error:
        return error
    return _respond(list_enrollments, _own_actor(actor))


@participant_bp.get("/enrollments/<enrollment_id>")
def get_enrollment_route(enrollment_id: str):
    actor, error = _authenticated_actor()
    if error:
        return error
    return _respond(get_enrollment, _own_actor(actor), enrollment_id)


@participant_bp.get("/reports/<report_id>")
def get_report_route(report_id: str):
    actor, error = _authenticated_actor()
    if error:
        return error
    download = request.args.get("download") == "1"
    try:
        result = get_report(_own_actor(actor), report_id, download=download)
    except RelationshipPilotError as exc:
        return fail(exc.code, exc.message, status=exc.status, details=exc.details or None)
    if download:
        body = json.dumps(result.data, ensure_ascii=False, indent=2)
        return Response(
            body,
            mimetype="application/json",
            headers={"Content-Disposition": f'attachment; filename="relationship-report-{report_id}.json"'},
        )
    return ok(result.data, status=result.status)


@participant_bp.put("/reports/<report_id>/hypotheses/<int:hypothesis_index>")
def save_hypothesis_feedback_route(report_id: str, hypothesis_index: int):
    actor, error = _authenticated_actor()
    if error:
        return error
    guard_error = _participant_research_guard(actor)
    if guard_error:
        return guard_error
    response = str((request.get_json(silent=True) or {}).get("response") or "").strip()
    return _respond(save_hypothesis_feedback, _own_actor(actor), report_id, hypothesis_index, response)


@participant_bp.post("/enrollments/<enrollment_id>/tasks")
def create_task_route(enrollment_id: str):
    actor, error = _authenticated_actor()
    if error:
        return error
    guard_error = _participant_research_guard(actor)
    if guard_error:
        return guard_error
    return _respond(
        create_task,
        _own_actor(actor),
        enrollment_id,
        request.get_json(silent=True) or {},
        request.headers.get("Idempotency-Key", ""),
    )


@participant_bp.post("/enrollments/<enrollment_id>/longitudinal")
def create_longitudinal_entry_route(enrollment_id: str):
    actor, error = _authenticated_actor()
    if error:
        return error
    guard_error = _participant_research_guard(actor)
    if guard_error:
        return guard_error
    return _respond(
        create_longitudinal_entry,
        _own_actor(actor),
        enrollment_id,
        request.get_json(silent=True) or {},
        request.headers.get("Idempotency-Key", ""),
    )


@participant_bp.get("/growth")
def relationship_growth_route():
    actor, error = _authenticated_actor()
    if error:
        return error
    # On public_2c, strictly return the authenticated user's own growth dashboard.
    return _respond(get_growth, _own_actor(actor), "")


@participant_bp.get("/narratives/<narrative_id>")
def get_narrative_route(narrative_id: str):
    actor, error = _authenticated_actor()
    if error:
        return error
    return _respond(get_narrative, _own_actor(actor), narrative_id)
