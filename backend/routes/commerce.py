"""B5 付费（先在测试环境走通）。

见 docs/11_商业化开发/开发框架.md 第 7 节。
COMMERCE_ENABLED 关闭时，所有 /api/commerce/* 都返回 404。
"""

from flask import Blueprint, current_app, request

from routes.auth_utils import AuthError, auth_error_response, require_login, require_role
from routes.utils import fail, ok, parse_int
from services.commerce_service import (
    CommerceError,
    create_order,
    get_active_entitlements,
    get_order,
    handle_payment_success,
    list_admin_orders,
    load_skus,
    refund_order,
)
from services.participant_safeguard_service import ParticipantSafeguardError, assert_participant_capability
from services.payment_provider import get_provider
from services.unified_risk_engine import get_user_safety_state


bp = Blueprint("commerce", __name__, url_prefix="/api/commerce")


@bp.before_request
def _hide_when_disabled():
    if not current_app.config.get("COMMERCE_ENABLED"):
        return fail("not_found", "接口不存在", status=404)
    if request.endpoint == "commerce.create_order_route":
        try:
            actor = require_login(allow_legacy_admin=False)
        except AuthError as exc:
            return auth_error_response(exc)
        suppression = get_user_safety_state(actor["id"])["commerce_suppression"]
        if suppression["suppressed"]:
            return fail(
                "commerce_suppressed_for_safety",
                "此刻仅保留免费支持与求助入口。",
                status=403,
                details={"commerce_suppression": suppression},
            )
    return None


def _login_error():
    try:
        require_login(allow_legacy_admin=False)
    except AuthError as exc:
        return auth_error_response(exc)
    return None


def _provider_or_error():
    try:
        return get_provider(current_app.config.get("APP_ENV", "development")), None
    except RuntimeError:
        return None, fail("commerce_not_available", "这台设备暂不支持购买。", status=503)


@bp.get("/skus")
def list_skus():
    """上架的商品。安全熔断期内返回 200 空列表与熔断原因，便于前端平滑隐藏付费入口。"""
    try:
        actor = require_login(allow_legacy_admin=False)
    except AuthError as exc:
        return auth_error_response(exc)
    suppression = get_user_safety_state(actor["id"])["commerce_suppression"]
    if suppression["suppressed"]:
        return ok({"enabled": True, "items": [], "commerce_suppression": suppression})
    return ok({"enabled": True, "items": load_skus(), "commerce_suppression": suppression})


@bp.post("/orders")
def create_order_route():
    """请求体 {"sku_id", "platform"}。金额按 commerce_skus.json 计算，前端传来的金额一律忽略。"""
    try:
        actor = require_login(allow_legacy_admin=False)
    except AuthError as exc:
        return auth_error_response(exc)
    if actor.get("role") == "student":
        try:
            safeguard_status = assert_participant_capability(actor["id"], "research")
        except ParticipantSafeguardError as exc:
            return fail(exc.code, exc.message, status=exc.status, details=exc.details)
        if safeguard_status.get("age_verification_required"):
            return fail("age_verification_required", "继续前需要先完成年龄确认。", status=403, details=safeguard_status)
        if safeguard_status.get("age_band") != "14_or_over" and safeguard_status.get("status") != "active":
            return fail(
                str(safeguard_status.get("status") or "minor_safeguard_required"),
                "未满14周岁参与者需先完成监护人绑定与同意。",
                status=403,
                details=safeguard_status,
            )
    body = request.get_json(silent=True)
    if not isinstance(body, dict):
        return fail("validation_error", "请求体必须是 JSON 对象", status=400)
    provider, error = _provider_or_error()
    if error is not None:
        return error
    try:
        result = create_order(
            actor["id"],
            str(body.get("sku_id") or "").strip(),
            str(body.get("platform") or "").strip(),
            provider,
        )
    except CommerceError as exc:
        return fail(exc.code, str(exc), status=exc.status, details=exc.details)
    except RuntimeError:
        return fail("commerce_not_available", "这台设备暂不支持购买。", status=503)
    return ok(result, status=201)


@bp.get("/orders/<order_id>")
def get_order_route(order_id: str):
    """订单状态和已发放的权益；只能查自己的订单。"""
    try:
        actor = require_login(allow_legacy_admin=False)
    except AuthError as exc:
        return auth_error_response(exc)
    order = get_order(actor["id"], order_id)
    if order is None:
        return fail("not_found", "没有找到对应订单。", status=404)
    return ok({"order": order, "entitlements": get_active_entitlements(actor["id"])})


@bp.get("/entitlements/me")
def list_my_entitlements():
    """我的有效权益。"""
    try:
        actor = require_login(allow_legacy_admin=False)
    except AuthError as exc:
        return auth_error_response(exc)
    return ok({"items": get_active_entitlements(actor["id"])})


@bp.post("/notify/wechat-virtual")
def wechat_virtual_notify():
    """微信服务器推送的发货通知。不要求登录，靠验签。"""
    provider, error = _provider_or_error()
    if error is not None:
        return error
    try:
        payload = provider.verify_notification(dict(request.headers), request.get_data())
    except ValueError:
        return fail("invalid_notification", "支付通知无效。", status=400)
    if not payload.get("paid"):
        return ok({"accepted": True, "paid": False})
    try:
        result = handle_payment_success(
            payload["out_trade_no"],
            payload.get("provider_txn_id") or "",
            {"provider": provider.name},
        )
    except CommerceError as exc:
        status = 404 if exc.code == "order_not_found" else 409
        return fail(exc.code, str(exc), status=status)
    return ok(result)


@bp.post("/mock/pay")
def mock_pay():
    """只在非生产环境可用：模拟支付成功，走同一条发货逻辑。"""
    if str(current_app.config.get("APP_ENV", "development")).lower() == "production":
        return fail("not_found", "接口不存在", status=404)
    try:
        actor = require_login(allow_legacy_admin=False)
    except AuthError as exc:
        return auth_error_response(exc)
    body = request.get_json(silent=True)
    if not isinstance(body, dict) or not body.get("order_id"):
        return fail("validation_error", "缺少订单号", status=400)
    order = get_order(actor["id"], str(body["order_id"]))
    if order is None:
        return fail("not_found", "没有找到对应订单。", status=404)
    if order["status"] != "created":
        return fail("order_not_payable", "当前订单状态不能支付。", status=409)
    try:
        result = handle_payment_success(
            order["out_trade_no"],
            f"mock-{order['id']}",
            {"mock": True},
        )
    except CommerceError as exc:
        return fail(exc.code, str(exc), status=409)
    return ok(result)


@bp.get("/admin/orders")
def list_admin_orders_route():
    """只给具名 admin：查看订单列表。"""
    try:
        require_role("admin", allow_legacy_admin=False)
    except AuthError as exc:
        return auth_error_response(exc)
    limit = parse_int(request.args.get("limit"), 50) or 50
    status = str(request.args.get("status") or "").strip() or None
    try:
        items = list_admin_orders(limit=limit, status=status)
    except CommerceError as exc:
        return fail(exc.code, str(exc), status=400)
    return ok({"items": items, "count": len(items)})


@bp.post("/orders/<order_id>/refund")
def refund_order_route(order_id: str):
    """只给 admin：标记退款并收回权益。"""
    try:
        actor = require_role("admin", allow_legacy_admin=False)
    except AuthError as exc:
        return auth_error_response(exc)
    body = request.get_json(silent=True) or {}
    reason = body.get("reason") if isinstance(body, dict) else ""
    provider, error = _provider_or_error()
    if error is not None:
        return error
    try:
        result = refund_order(actor["id"], order_id, str(reason or ""), provider)
    except CommerceError as exc:
        status = 404 if exc.code == "order_not_found" else 409
        return fail(exc.code, str(exc), status=status)
    except RuntimeError:
        return fail("refund_unavailable", "暂时无法退款，请稍后再试。", status=503)
    return ok(result)
