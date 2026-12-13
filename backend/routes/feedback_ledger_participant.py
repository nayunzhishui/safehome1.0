# Author: Antigravity | Date: 2026-12-13 | Tool created by Antigravity
"""Participant-only alternative to the full feedback_ledger blueprint. Mount only one."""

from flask import Blueprint, request

from routes.auth_utils import AuthError, auth_error_response, require_login
from routes.feedback_ledger import create_entry as create_feedback_ledger


participant_bp = Blueprint("feedback_ledger", __name__, url_prefix="/api/feedback-ledger")


@participant_bp.before_request
def _enforce_participant_only():
    if request.method == "OPTIONS":
        return None
    try:
        actor = require_login(allow_legacy_admin=False)
        if actor.get("role") not in {"parent", "student"}:
            raise AuthError("当前接口只供参与者本人使用", status=403)
    except AuthError as exc:
        return auth_error_response(exc)
    return None


participant_bp.post("", endpoint="create_entry")(create_feedback_ledger)
