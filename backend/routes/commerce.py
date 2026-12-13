# Author: Antigravity | Date: 2026-12-01 | Tool created by Antigravity
"""B5 付费接口：建单幂等与事务外下单、V3 JSAPI / XPay / 退款 3 条独立回调、纯只读管理端列表。

COMMERCE_ENABLED 关闭时，仅具名管理员订单列表返回关闭状态，其他业务接口返回 404。
"""

from flask import Blueprint, current_app, jsonify, request

from config import resolve_production_switch_status
from routes.auth_utils import AuthError, auth_error_response, require_login, require_role
from routes.utils import fail, ok, parse_int
from services.commerce_service import (
    CommerceError,
    create_order,
    get_active_entitlements,
    get_order,
    get_order_payment_channel,
    handle_payment_success,
    handle_refund_notification,
    list_admin_orders_page,
    load_skus,
    refund_order,
)
from services.participant_safeguard_service import ParticipantSafeguardError, assert_participant_capability
from services.payment_provider import PAYMENT_CHANNELS, get_provider
from services.unified_risk_engine import get_user_safety_state


bp = Blueprint("commerce", __name__, url_prefix="/api/commerce")


@bp.before_request
def _hide_when_disabled():
    if request.method == "OPTIONS":
        return "", 204
    if not current_app.config.get("COMMERCE_ENABLED"):
        if request.method == "GET" and request.endpoint == "commerce.list_admin_orders_route":
            return None
        return fail("not_found", "接口不存在", status=404)
    return None


def _login_error():
    try:
        require_login(allow_legacy_admin=False)
    except AuthError as exc:
        return auth_error_response(exc)
    return None


def _provider_or_error(channel: str | None = None):
    app_env = str(current_app.config.get("APP_ENV", "development"))
    try:
        return get_provider(app_env, channel=channel), None
    except RuntimeError:
        return None, fail("commerce_not_available", "这台设备暂不支持购买。", status=503)


def _resolve_order_channel(platform: str, requested_channel: str | None) -> str | None:
    if requested_channel:
        return requested_channel
    app_env = str(current_app.config.get("APP_ENV", "development")).strip().lower()
    if app_env != "production":
        return None
    normalized = str(platform or "").strip().lower()
    if normalized == "h5":
        return "wechat_jsapi"
    if normalized in {"android", "ios"}:
        return "wechat_virtual"
    return None


def _wechat_v3_ack(success: bool, message: str, *, status: int = 200):
    return jsonify({"code": "SUCCESS" if success else "FAIL", "message": message}), status


@bp.get("/skus")
def list_skus():
    """上架的商品。安全熔断期内返回 200 空列表与熔断原因，便于前端平滑隐藏付费入口。"""
    try:
        actor = require_login(allow_legacy_admin=False)
    except AuthError as exc:
        return auth_error_response(exc)
    suppression = get_user_safety_state(actor["id"])["commerce_suppression"]
    switches = resolve_production_switch_status(current_app.config)
    ready = switches["payment_ready"] and not suppression["suppressed"]
    items = load_skus() if ready else []
    if items and str(current_app.config.get("APP_ENV")).strip().lower() == "production":
        platforms = set()
        if switches["wechat_jsapi_ready"]:
            platforms.add("h5")
        if switches["wechat_virtual_ready"]:
            platforms.add("android")
            if current_app.config.get("WECHAT_XPAY_IOS_ENABLED"):
                platforms.add("ios")
        items = [
            {**sku, "platforms": available} for sku in items
            if (available := [p for p in sku.get("platforms", []) if p in platforms])
        ]
    return ok({"enabled": True, "payment_ready": ready, "items": items, "commerce_suppression": suppression})


@bp.post("/orders")
def create_order_route():
    """请求体 {"sku_id", "platform", "payment_channel"?, "idempotency_key"?}，支持 Idempotency-Key 头。"""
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
    sku_id = str(body.get("sku_id") or "").strip()
    platform = str(body.get("platform") or "").strip()
    requested_channel = str(body.get("payment_channel") or "").strip().lower() or None
    if requested_channel and requested_channel not in PAYMENT_CHANNELS:
        return fail("validation_error", "支付通道不合法。", status=400)
    idempotency_key = (
        str(request.headers.get("Idempotency-Key") or body.get("idempotency_key") or "").strip() or None
    )
    channel = _resolve_order_channel(platform, requested_channel)
    if str(current_app.config.get("APP_ENV")).strip().lower() == "production":
        switches = resolve_production_switch_status(current_app.config)
        available = {"wechat_jsapi": switches["wechat_jsapi_ready"], "wechat_virtual": switches["wechat_virtual_ready"]}
        if not switches["payment_ready"] or not available.get(channel, False):
            return fail("commerce_not_available", "当前暂未开放购买。", status=503, details={"payment_ready": False})
    provider, error = _provider_or_error(channel=channel)
    if error is not None:
        return error
    try:
        result = create_order(
            actor["id"],
            sku_id,
            platform,
            provider,
            client_idempotency_key=idempotency_key,
            payer_openid=(actor.get("user") or {}).get("wechat_oa_openid"),
        )
    except CommerceError as exc:
        return fail(exc.code, str(exc), status=exc.status, details=exc.details)
    except RuntimeError:
        return fail("commerce_not_available", "这台设备暂不支持购买。", status=503)
    return ok(result, status=200 if result.get("idempotent_replay") else 201)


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


@bp.post("/notify/wechat-jsapi")
def wechat_jsapi_notify():
    """微信支付 V3 JSAPI 异步支付回调。不要求登录，严格验签、防重放与实付金额核对。"""
    app_env = str(current_app.config.get("APP_ENV", "development"))
    try:
        provider = get_provider(app_env, channel="wechat_jsapi")
        payload = provider.verify_notification(dict(request.headers), request.get_data())
    except ValueError:
        return _wechat_v3_ack(False, "支付通知验签失败", status=400)
    except RuntimeError:
        return _wechat_v3_ack(False, "支付通道配置缺失", status=500)

    if not payload.get("paid"):
        return _wechat_v3_ack(True, "成功", status=200)

    try:
        handle_payment_success(
            payload["out_trade_no"],
            payload.get("provider_txn_id") or "",
            {"provider": provider.name, "mchid": payload.get("mchid")},
            paid_amount_fen=payload.get("paid_amount_fen"),
            currency=payload.get("currency") or "CNY",
        )
    except CommerceError as exc:
        return _wechat_v3_ack(False, str(exc), status=400 if exc.status < 500 else 500)
    except Exception:
        return _wechat_v3_ack(False, "支付通知处理失败", status=500)
    return _wechat_v3_ack(True, "成功", status=200)


@bp.post("/notify/wechat-virtual")
def wechat_virtual_notify():
    """小程序虚拟支付（XPay）发货通知。不要求登录，靠强验签与实付金额核对。"""
    app_env = str(current_app.config.get("APP_ENV", "development")).strip().lower()
    channel = "wechat_virtual" if app_env == "production" else None
    provider, error = _provider_or_error(channel=channel)
    if error is not None:
        return error
    try:
        payload = provider.verify_notification(dict(request.headers), request.get_data())
    except ValueError:
        return fail("invalid_notification", "支付通知无效。", status=400)
    if not payload.get("paid"):
        return ok({"accepted": True, "paid": False, "ErrCode": 0})
    try:
        result = handle_payment_success(
            payload["out_trade_no"],
            payload.get("provider_txn_id") or "",
            {"provider": provider.name},
            paid_amount_fen=payload.get("paid_amount_fen"),
            currency=payload.get("currency") or "CNY",
        )
    except CommerceError as exc:
        status = exc.status if exc.status in {400, 404, 409} else 409
        return fail(exc.code, str(exc), status=status)
    return ok({**result, "ErrCode": 0})


@bp.post("/notify/wechat-refund")
def wechat_refund_notify():
    """微信支付 V3 退款异步通知。不要求登录，严格验签并回写 refunds.status。"""
    app_env = str(current_app.config.get("APP_ENV", "development"))
    try:
        provider = get_provider(app_env, channel="wechat_jsapi")
        payload = provider.verify_refund_notification(dict(request.headers), request.get_data())
    except ValueError:
        return _wechat_v3_ack(False, "退款通知验签失败", status=400)
    except RuntimeError:
        return _wechat_v3_ack(False, "退款通知配置缺失", status=500)

    try:
        handle_refund_notification(
            payload["out_refund_no"],
            payload.get("refund_status") or "",
            provider_refund_id=payload.get("provider_refund_id"),
            raw_payload={"provider": provider.name, "mchid": payload.get("mchid")},
        )
    except CommerceError as exc:
        return _wechat_v3_ack(False, str(exc), status=400 if exc.status < 500 else 500)
    except Exception:
        return _wechat_v3_ack(False, "退款通知处理失败", status=500)
    return _wechat_v3_ack(True, "成功", status=200)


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
            paid_amount_fen=int(order["amount_fen"]),
            currency=order.get("currency") or "CNY",
        )
    except CommerceError as exc:
        return fail(exc.code, str(exc), status=exc.status if exc.status in {400, 404, 409} else 409)
    return ok(result)


@bp.get("/admin/orders")
def list_admin_orders_route():
    """只给具名 admin：纯只读查看订单列表（严禁隐式写库关单）。"""
    try:
        require_role("admin", allow_legacy_admin=False)
    except AuthError as exc:
        return auth_error_response(exc)
    if not current_app.config.get("COMMERCE_ENABLED"):
        return ok({"enabled": False, "orders": [], "items": [], "count": 0, "total": 0, "counts": {}})
    limit = parse_int(request.args.get("limit", "50"))
    offset = parse_int(request.args.get("offset", "0"))
    if limit is None or limit < 1 or offset is None or not 0 <= offset <= 2**63 - 1:
        return fail("validation_error", "分页参数不合法。", status=400)
    try:
        page = list_admin_orders_page(
            limit=limit,
            offset=offset,
            status=request.args.get("status"),
            q=request.args.get("q"),
        )
    except CommerceError as exc:
        return fail(exc.code, str(exc), status=400)
    return ok(page)


@bp.post("/orders/<order_id>/refund")
def refund_order_route(order_id: str):
    """只给 admin：事务外调用支付退款、收回权益并复用同一 out_refund_no 防双退。"""
    try:
        actor = require_role("admin", allow_legacy_admin=False)
    except AuthError as exc:
        return auth_error_response(exc)
    body = request.get_json(silent=True) or {}
    reason = body.get("reason") if isinstance(body, dict) else ""
    requested_channel = str(body.get("payment_channel") or "").strip().lower() or None if isinstance(body, dict) else None
    if requested_channel is None and str(current_app.config.get("APP_ENV", "development")).strip().lower() == "production":
        requested_channel = get_order_payment_channel(order_id)
    provider, error = _provider_or_error(channel=requested_channel)
    if error is not None:
        return error
    try:
        result = refund_order(actor["id"], order_id, str(reason or ""), provider)
    except CommerceError as exc:
        status = exc.status if exc.status in {400, 404, 409, 502, 503} else 409
        return fail(exc.code, str(exc), status=status)
    except RuntimeError:
        return fail("refund_unavailable", "暂时无法退款，请稍后再试。", status=503)
    return ok(result)
