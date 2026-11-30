# Author: Antigravity | Date: 2026-12-01 | Tool created by Antigravity
"""B4 深度报告《个人养育压力模式图谱》接口（单连接收敛 · 3/7 次门槛 · 已购快照永久可读）。"""

from flask import Blueprint, current_app

from routes.auth_utils import AuthError, auth_error_response, require_login
from routes.utils import fail, ok
from services.deep_report_service import (
    INITIAL_PREVIEW_THRESHOLD,
    build_preview,
    generate_deep_report_for_request,
    get_latest_for_request,
)
from services.participant_safeguard_service import (
    ParticipantSafeguardError,
    assert_participant_capability,
    safeguards_enforced,
)


bp = Blueprint("deep_report", __name__, url_prefix="/api/deep-report")


def _production_closed() -> bool:
    is_production = str(current_app.config.get("APP_ENV", "development")).lower() == "production"
    return is_production and not current_app.config.get("COMMERCE_ENABLED")


def _actor():
    return require_login(allow_legacy_admin=False)


def _check_profile_safeguard(user_id: str):
    if not safeguards_enforced():
        return None
    try:
        assert_participant_capability(user_id, "profile")
    except ParticipantSafeguardError as exc:
        return fail(exc.code, exc.message, status=exc.status, details=exc.details)
    return None


@bp.get("/preview")
def get_preview():
    """能不能生成、处于 3/7 次哪一阶段、能生成哪几节、有没有权益。"""
    if _production_closed():
        return fail("not_found", "接口不存在", status=404)
    try:
        actor = _actor()
    except AuthError as exc:
        return auth_error_response(exc)
    safeguard_error = _check_profile_safeguard(actor["id"])
    if safeguard_error is not None:
        return safeguard_error
    return ok(build_preview(actor["id"]))


@bp.post("")
def generate_report():
    """单连接生成，或返回当天已有的《个人养育压力模式图谱》快照。"""
    if _production_closed():
        return fail("not_found", "接口不存在", status=404)
    try:
        actor = _actor()
    except AuthError as exc:
        return auth_error_response(exc)
    safeguard_error = _check_profile_safeguard(actor["id"])
    if safeguard_error is not None:
        return safeguard_error

    outcome, payload = generate_deep_report_for_request(
        actor["id"],
        commerce_enabled=bool(current_app.config.get("COMMERCE_ENABLED")),
    )
    if outcome == "not_eligible":
        return fail(
            "not_eligible",
            f"最近 30 天的有效记录还不够 {INITIAL_PREVIEW_THRESHOLD} 条。",
            status=409,
            details=payload,
        )
    if outcome == "entitlement_required":
        return fail("entitlement_required", "需要先获得个人养育压力模式图谱权益。", status=403)
    return ok(payload)


@bp.get("/latest")
def get_latest_report():
    """最近一份快照；已买断历史快照即使期满仍永久可读，无快照时 data 为 null。"""
    if _production_closed():
        return fail("not_found", "接口不存在", status=404)
    try:
        actor = _actor()
    except AuthError as exc:
        return auth_error_response(exc)
    safeguard_error = _check_profile_safeguard(actor["id"])
    if safeguard_error is not None:
        return safeguard_error

    outcome, snapshot = get_latest_for_request(
        actor["id"],
        commerce_enabled=bool(current_app.config.get("COMMERCE_ENABLED")),
    )
    if outcome == "entitlement_required":
        return fail("entitlement_required", "需要有效的个人养育压力模式图谱权益才能回看。", status=403)
    if snapshot is None:
        return ok(None, preserve_none=True)
    return ok(snapshot)
