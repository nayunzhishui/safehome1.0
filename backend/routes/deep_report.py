"""B4 深度报告。

见 docs/11_商业化开发/开发框架.md 第 6 节。

规则：
- 生产环境（APP_ENV=production）在 COMMERCE_ENABLED 打开之前，三个接口都返回 404；
- POST 没有权益时返回 403，code 为 entitlement_required；
- 同一天重复 POST，返回当天已经生成的快照。
"""

from flask import Blueprint, current_app

from routes.auth_utils import AuthError, auth_error_response, require_login
from routes.utils import fail, ok
from services.commerce_service import has_entitlement
from services.deep_report_service import build_preview, generate_or_get_today, get_latest, with_current_safety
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
    """能不能生成、能生成哪几节、有没有权益。"""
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
    """生成，或返回当天已有的快照。"""
    if _production_closed():
        return fail("not_found", "接口不存在", status=404)
    try:
        actor = _actor()
    except AuthError as exc:
        return auth_error_response(exc)
    safeguard_error = _check_profile_safeguard(actor["id"])
    if safeguard_error is not None:
        return safeguard_error
    preview = build_preview(actor["id"])
    if not preview["eligible"]:
        return fail("not_eligible", "最近 30 天的记录还不够 8 条。", status=409, details=preview)
    if current_app.config.get("COMMERCE_ENABLED") and not preview["entitled"]:
        return fail("entitlement_required", "需要先获得深度报告权益。", status=403)
    return ok(with_current_safety(actor["id"], generate_or_get_today(actor["id"])))


@bp.get("/latest")
def get_latest_report():
    """最近一份快照；没有时返回 data 为 null。"""
    if _production_closed():
        return fail("not_found", "接口不存在", status=404)
    try:
        actor = _actor()
    except AuthError as exc:
        return auth_error_response(exc)
    safeguard_error = _check_profile_safeguard(actor["id"])
    if safeguard_error is not None:
        return safeguard_error
    snapshot = get_latest(actor["id"])
    if snapshot is None:
        return ok(None, preserve_none=True)
    if current_app.config.get("COMMERCE_ENABLED") and not has_entitlement(actor["id"], "deep_report"):
        return fail("entitlement_required", "需要有效的深度报告权益才能回看。", status=403)
    return ok(with_current_safety(actor["id"], snapshot))
