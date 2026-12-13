# Author: Antigravity | Date: 2026-12-13 | Tool created by Antigravity
"""Participant-only alternative to the full therapeutic_assessment blueprint. Mount only one."""

from flask import Blueprint, request

from routes.auth_utils import AuthError, auth_error_response, require_login
from routes.utils import fail, ok
from services.therapeutic_assessment_child_service import public_policy as child_safeguard_policy
from services.therapeutic_assessment_contract_service import contract_status
from services.therapeutic_assessment_draft_service import get_draft, save_draft
from services.therapeutic_assessment_evidence_service import (
    create_action_followup,
    create_evidence,
    list_evidence,
)
from services.therapeutic_assessment_launch_service import (
    latest_screening,
    public_scope as adult_launch_scope,
    record_screening,
)
from services.therapeutic_assessment_level_service import public_status as service_level_status
from services.therapeutic_assessment_method_service import (
    get_method as get_method_library_item,
    public_catalog as method_library_catalog,
)
from services.therapeutic_assessment_multi_party_service import public_policy as multi_party_policy
from services.therapeutic_assessment_quality_service import (
    create_quality_incident,
    list_quality_incidents,
)
from services.therapeutic_assessment_question_service import update_question
from services.therapeutic_assessment_service import (
    TherapeuticAssessmentError,
    create_action,
    create_case,
    get_case,
    list_cases,
    participant_transition,
    submit_feedback_response,
    update_action,
    update_scope,
)
from services.therapeutic_assessment_stop_recovery_service import stop_recovery_status
from services.therapeutic_assessment_transition_service import transition_case


participant_bp = Blueprint(
    "therapeutic_assessment",
    __name__,
    url_prefix="/api/therapeutic-assessment",
)


def _participant_actor():
    try:
        actor = require_login(allow_legacy_admin=False)
        if actor.get("role") not in {"parent", "student"}:
            raise AuthError("当前接口只供参与者本人使用。", status=403)
        return actor, None
    except AuthError as exc:
        return None, auth_error_response(exc)


@participant_bp.before_request
def _enforce_participant_only():
    if request.method == "OPTIONS":
        return None
    _, error = _participant_actor()
    return error


def _respond(callable_, *args, **kwargs):
    try:
        result = callable_(*args, **kwargs)
    except TherapeuticAssessmentError as exc:
        return fail(exc.code, exc.message, status=exc.status, details=exc.details)
    if isinstance(result, tuple):
        data, status = result
        return ok(data, status=status)
    return ok(result)


def _payload():
    return request.get_json(silent=True) or {}


def _key():
    return str(request.headers.get("Idempotency-Key") or "")


@participant_bp.get("/launch-scope")
def get_launch_scope_route():
    return _respond(adult_launch_scope)


@participant_bp.get("/child-safeguards")
def get_child_safeguards_policy_route():
    return _respond(child_safeguard_policy)


@participant_bp.get("/multi-party-safeguards")
def get_multi_party_policy_route():
    return _respond(multi_party_policy)


@participant_bp.get("/method-library")
def get_method_library_route():
    actor, error = _participant_actor()
    return error or _respond(method_library_catalog, actor)


@participant_bp.get("/method-library/<item_id>")
def get_method_library_item_route(item_id: str):
    actor, error = _participant_actor()
    return error or _respond(get_method_library_item, actor, item_id)


@participant_bp.get("/service-levels")
def get_service_levels_route():
    return ok(service_level_status())


@participant_bp.get("/production-contract")
def get_production_contract_route():
    return _respond(contract_status)


@participant_bp.get("/stop-recovery/status")
def get_stop_recovery_status_route():
    actor, error = _participant_actor()
    return error or _respond(stop_recovery_status, actor)


@participant_bp.get("/cases")
def get_cases_route():
    actor, error = _participant_actor()
    return error or _respond(list_cases, actor)


@participant_bp.post("/cases")
def post_case_route():
    actor, error = _participant_actor()
    return error or _respond(create_case, actor, _payload(), _key())


@participant_bp.get("/cases/<case_id>")
def get_case_route(case_id: str):
    actor, error = _participant_actor()
    return error or _respond(get_case, actor, case_id)


@participant_bp.patch("/cases/<case_id>/scope")
def patch_scope_route(case_id: str):
    actor, error = _participant_actor()
    return error or _respond(update_scope, actor, case_id, _payload(), _key())


@participant_bp.patch("/cases/<case_id>/question")
def patch_question_route(case_id: str):
    actor, error = _participant_actor()
    return error or _respond(update_question, actor, case_id, _payload(), _key())


@participant_bp.post("/cases/<case_id>/transitions")
def post_transition_route(case_id: str):
    actor, error = _participant_actor()
    return error or _respond(transition_case, actor, case_id, _payload(), _key())


@participant_bp.post("/cases/<case_id>/disagree")
def post_disagree_route(case_id: str):
    actor, error = _participant_actor()
    return error or _respond(participant_transition, actor, case_id, _payload(), _key(), "disagree")


@participant_bp.post("/cases/<case_id>/withdraw")
def post_withdraw_route(case_id: str):
    actor, error = _participant_actor()
    return error or _respond(participant_transition, actor, case_id, _payload(), _key(), "withdraw")


@participant_bp.get("/cases/<case_id>/evidence")
def get_evidence_route(case_id: str):
    actor, error = _participant_actor()
    return error or _respond(list_evidence, actor, case_id)


@participant_bp.post("/cases/<case_id>/evidence")
def post_evidence_route(case_id: str):
    actor, error = _participant_actor()
    return error or _respond(create_evidence, actor, case_id, _payload(), _key())


@participant_bp.get("/cases/<case_id>/participant-drafts/<step_id>")
def get_participant_draft_route(case_id: str, step_id: str):
    actor, error = _participant_actor()
    return error or _respond(get_draft, actor, case_id, step_id)


@participant_bp.put("/cases/<case_id>/participant-drafts/<step_id>")
def put_participant_draft_route(case_id: str, step_id: str):
    actor, error = _participant_actor()
    return error or _respond(save_draft, actor, case_id, step_id, _payload(), _key())


@participant_bp.post("/feedback-versions/<feedback_id>/responses")
def post_feedback_response_route(feedback_id: str):
    actor, error = _participant_actor()
    return error or _respond(submit_feedback_response, actor, feedback_id, _payload(), _key())


@participant_bp.post("/cases/<case_id>/actions")
def post_action_route(case_id: str):
    actor, error = _participant_actor()
    return error or _respond(create_action, actor, case_id, _payload(), _key())


@participant_bp.patch("/actions/<action_id>")
def patch_action_route(action_id: str):
    actor, error = _participant_actor()
    return error or _respond(update_action, actor, action_id, _payload(), _key())


@participant_bp.post("/actions/<action_id>/followups")
def post_action_followup_route(action_id: str):
    actor, error = _participant_actor()
    return error or _respond(create_action_followup, actor, action_id, _payload(), _key())


@participant_bp.post("/cases/<case_id>/launch-screenings")
def post_launch_screening_route(case_id: str):
    actor, error = _participant_actor()
    return error or _respond(record_screening, actor, case_id, _payload(), _key())


@participant_bp.get("/cases/<case_id>/launch-screenings/latest")
def get_latest_launch_screening_route(case_id: str):
    actor, error = _participant_actor()
    return error or _respond(latest_screening, actor, case_id)


@participant_bp.post("/cases/<case_id>/quality-incidents")
def post_quality_incident_route(case_id: str):
    actor, error = _participant_actor()
    return error or _respond(create_quality_incident, actor, case_id, _payload(), _key())


@participant_bp.get("/quality/incidents")
def get_quality_incidents_route():
    actor, error = _participant_actor()
    return error or _respond(list_quality_incidents, actor, request.args.to_dict())
