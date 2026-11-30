"""Authenticated safety state, confirmation and shame-free recovery."""

from flask import Blueprint, request

from routes.auth_utils import AuthError, auth_error_response, require_login
from routes.utils import fail, ok
from services.unified_risk_engine import (
    confirm_user_safety,
    get_user_safety_state,
    resume_normal_light_practice,
)


bp = Blueprint("safety", __name__, url_prefix="/api/safety")


@bp.get("/state")
def safety_state():
    try:
        actor = require_login(allow_legacy_admin=False)
    except AuthError as exc:
        return auth_error_response(exc)
    return ok(get_user_safety_state(actor["id"]))


@bp.post("/confirm-card")
def confirm_card():
    try:
        actor = require_login(allow_legacy_admin=False)
    except AuthError as exc:
        return auth_error_response(exc)
    payload = request.get_json(silent=True)
    if not isinstance(payload, dict):
        return fail("validation_error", "请求体必须是 JSON 对象", status=400)
    try:
        result = confirm_user_safety(actor["id"], payload.get("action_id"))
    except ValueError as exc:
        return fail("validation_error", str(exc), status=400)
    return ok(result)


@bp.post("/resume-normal")
def resume_normal():
    try:
        actor = require_login(allow_legacy_admin=False)
    except AuthError as exc:
        return auth_error_response(exc)
    try:
        result = resume_normal_light_practice(actor["id"])
    except ValueError as exc:
        return fail("safety_cooldown_active", str(exc), status=409)
    return ok(result)
