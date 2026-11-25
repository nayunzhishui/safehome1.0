"""B2 温度计刻度说明。

见 docs/11_商业化开发/开发框架.md 第 4 节。
"""

from flask import Blueprint, request

from routes.auth_utils import AuthError, auth_error_response, get_current_actor, require_login
from routes.utils import fail, ok
from services.participant_safeguard_service import (
    ParticipantSafeguardError,
    assert_participant_capability,
    safeguards_enforced,
)
from services.thermometer_anchor_service import (
    AnchorValidationError,
    get_user_anchors,
    load_default_anchors,
    save_user_anchors,
)


bp = Blueprint("thermometer_anchors", __name__, url_prefix="/api/thermometer-anchors")


@bp.get("")
def get_anchors():
    """不要求登录；登录时额外返回 mine。"""
    try:
        actor = get_current_actor(allow_legacy_admin=False)
    except AuthError as exc:
        return auth_error_response(exc)
    payload = load_default_anchors()
    payload["mine"] = []
    if actor:
        if safeguards_enforced():
            try:
                assert_participant_capability(actor["id"], "sensitive_text")
            except ParticipantSafeguardError:
                return ok(payload)
        payload["mine"] = get_user_anchors(actor["id"])
    return ok(payload)


@bp.put("/me")
def save_my_anchors():
    """保存她自己写的刻度。请求体 {"anchors": [{"level": 8, "text": "..."}]}。"""
    try:
        actor = require_login(allow_legacy_admin=False)
    except AuthError as exc:
        return auth_error_response(exc)
    if safeguards_enforced():
        try:
            assert_participant_capability(actor["id"], "sensitive_text")
        except ParticipantSafeguardError as exc:
            return fail(exc.code, exc.message, status=exc.status, details=exc.details)

    body = request.get_json(silent=True)
    if not isinstance(body, dict) or not isinstance(body.get("anchors"), list):
        return fail("validation_error", "anchors 必须是数组", status=400)
    try:
        saved, risk_result = save_user_anchors(actor["id"], body["anchors"])
    except AnchorValidationError as exc:
        return fail("validation_error", str(exc), status=400)
    response_data = {"anchors": saved, "risk_level": risk_result["risk_level"]}
    if risk_result.get("risk_level") == "high":
        response_data["safe_response"] = risk_result.get("safe_response")
    return ok(response_data)
