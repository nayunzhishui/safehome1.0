"""B5 支付方式。订单逻辑只依赖 PaymentProvider，换支付方式不用改订单代码。

见 docs/11_商业化开发/开发框架.md 第 7.1、7.2 节。
"""

from __future__ import annotations

import json


class PaymentProvider:
    name = "base"

    def create_payment(self, order: dict) -> dict:
        """返回前端调起支付需要的参数。"""
        raise NotImplementedError

    def verify_notification(self, headers: dict, body: bytes) -> dict:
        """验签并解析支付通知，返回 {"out_trade_no", "provider_txn_id", "paid": bool}；验签失败抛 ValueError。"""
        raise NotImplementedError

    def query(self, out_trade_no: str) -> dict:
        raise NotImplementedError

    def refund(self, order: dict, reason: str) -> dict:
        raise NotImplementedError


class MockPaymentProvider(PaymentProvider):
    """测试环境用。create_payment 返回 {"provider": "mock"}；支付成功由 POST /api/commerce/mock/pay 触发。"""

    name = "mock"

    def create_payment(self, order: dict) -> dict:
        return {
            "provider": self.name,
            "order_id": order["id"],
            "out_trade_no": order["out_trade_no"],
        }

    def verify_notification(self, headers: dict, body: bytes) -> dict:
        try:
            payload = json.loads(body.decode("utf-8") if isinstance(body, bytes) else str(body))
        except (TypeError, ValueError, UnicodeDecodeError) as exc:
            raise ValueError("invalid_notification_payload") from exc
        if not isinstance(payload, dict):
            raise ValueError("invalid_notification_payload")
        out_trade_no = str(payload.get("out_trade_no") or "").strip()
        if not out_trade_no:
            raise ValueError("missing_out_trade_no")
        return {
            "out_trade_no": out_trade_no,
            "provider_txn_id": str(payload.get("provider_txn_id") or f"mock-{out_trade_no}"),
            "paid": bool(payload.get("paid", True)),
        }

    def query(self, out_trade_no: str) -> dict:
        return {"out_trade_no": out_trade_no, "status": "paid", "provider": self.name}

    def refund(self, order: dict, reason: str) -> dict:
        return {
            "out_trade_no": order.get("out_trade_no"),
            "refunded": True,
            "provider": self.name,
            "reason": reason,
        }


class WechatVirtualPaymentProvider(PaymentProvider):
    """小程序虚拟支付。主体迁移、虚拟支付开通、session_key 问题解决之后再实现（B5-后端(3)）。

    开通时逐项以官方文档核对：
    - signData：offerId、buyQuantity、env、currencyType、productId、goodsPrice、outTradeNo、attach；
    - paySig：AppKey 对 "requestVirtualPayment&" 加 signData 做 HMAC-SHA256；
    - signature：用户的 session_key 对 signData 签名；
    - mode："short_series_goods"；
    - 发货通知走小程序消息推送。
    AppKey 和 session_key 只从环境变量和登录态取，不写进代码、日志和审计。
    """

    name = "wechat_virtual"


def get_provider(app_env: str) -> PaymentProvider:
    """非生产环境返回 MockPaymentProvider；生产环境在 B5-后端(3) 完成前拒绝下单。"""
    if str(app_env).lower() == "production":
        raise RuntimeError("wechat_virtual_payment_not_implemented")
    return MockPaymentProvider()
