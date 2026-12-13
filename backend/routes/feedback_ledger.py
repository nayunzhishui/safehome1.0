"""Participant feedback ledger endpoints."""

from flask import Blueprint, request

from routes.auth_utils import AuthError, auth_error_response, require_login, require_role
from routes.utils import fail, ok
from services.participant_safeguard_service import (
    ParticipantSafeguardError,
    assert_participant_capability,
    safeguards_enforced,
)
from services.feedback_ledger_service import (
    FeedbackLedgerError,
    apply_feedback_action,
    create_feedback_entry,
    list_feedback_entries,
    feedback_detail,
    review_feedback_entry,
    researcher_feedback_summary,
)


bp = Blueprint("feedback_ledger", __name__, url_prefix="/api/feedback-ledger")


def _service_error(exc: FeedbackLedgerError):
    return fail(exc.code, exc.message, status=exc.status)


@bp.post("")
def create_entry():
    try:
        actor = require_login(allow_legacy_admin=False)
        if actor.get("role") not in {"parent", "student"}:
            raise AuthError("当前接口只供参与者本人使用", status=403)
        if safeguards_enforced():
            assert_participant_capability(str(actor["id"]), "sensitive_text")
        item, status = create_feedback_entry(
            str(actor["id"]),
            request.get_json(silent=True) or {},
            request.headers.get("Idempotency-Key", ""),
        )
    except AuthError as exc:
        return auth_error_response(exc)
    except ParticipantSafeguardError as exc:
        return fail(exc.code, exc.message, status=exc.status, details=exc.details)
    except FeedbackLedgerError as exc:
        return _service_error(exc)
    return ok(item, status=status)


@bp.get("")
def list_entries():
    try:
        actor = require_login(allow_legacy_admin=False)
        if actor.get("role") not in {"parent", "student"}:
            raise AuthError("当前接口只供参与者本人使用", status=403)
        items = list_feedback_entries(
            str(actor["id"]),
            str(request.args.get("source_type") or "").strip(),
            str(request.args.get("source_id") or "").strip(),
        )
    except AuthError as exc:
        return auth_error_response(exc)
    return ok({"items": items, "count": len(items)})


@bp.post("/<entry_id>/actions")
def apply_entry_action(entry_id: str):
    try:
        actor = require_login(allow_legacy_admin=False)
        if actor.get("role") not in {"parent", "student"}:
            raise AuthError("当前接口只供参与者本人使用", status=403)
        payload = request.get_json(silent=True)
        if not isinstance(payload, dict):
            return fail("validation_error", "请求正文必须为 JSON 对象。", status=400)
        if str(payload.get("action") or "").strip() == "correct" and safeguards_enforced():
            assert_participant_capability(str(actor["id"]), "sensitive_text")
        item, status = apply_feedback_action(
            str(actor["id"]),
            entry_id,
            payload,
            request.headers.get("Idempotency-Key", ""),
        )
    except AuthError as exc:
        return auth_error_response(exc)
    except ParticipantSafeguardError as exc:
        return fail(exc.code, exc.message, status=exc.status, details=exc.details)
    except FeedbackLedgerError as exc:
        return _service_error(exc)
    return ok(item, status=status)


@bp.get("/summary")
def summary():
    try:
        actor = require_role("researcher", "supervisor", "admin", allow_legacy_admin=False)
        data = researcher_feedback_summary(
            actor, str(request.args.get("user_id") or "").strip(),
            feedback_id=str(request.args.get("feedback_id") or "").strip(),
        )
    except AuthError as exc:
        return auth_error_response(exc)
    except FeedbackLedgerError as exc:
        return _service_error(exc)
    return ok(data)


@bp.get("/feedback/<feedback_id>")
def get_feedback_detail(feedback_id: str):
    try:
        actor = require_role("researcher", "supervisor", "admin", allow_legacy_admin=False)
        return ok(feedback_detail(actor, feedback_id))
    except AuthError as exc:
        return auth_error_response(exc)
    except FeedbackLedgerError as exc:
        return _service_error(exc)


@bp.post("/<entry_id>/review")
def review_entry(entry_id: str):
    try:
        actor = require_role("researcher", "supervisor", "admin", allow_legacy_admin=False)
        return ok(review_feedback_entry(
            actor, entry_id, request.get_json(silent=True), request.headers.get("Idempotency-Key", ""),
        ))
    except AuthError as exc:
        return auth_error_response(exc)
    except FeedbackLedgerError as exc:
        return _service_error(exc)
