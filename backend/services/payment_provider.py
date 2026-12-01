# Author: Antigravity | Date: 2026-12-01 | Tool created by Antigravity
"""B5 支付通道抽象：微信服务号 V3 JSAPI、小程序 XPay 虚拟支付与非生产 Mock 通道。

订单状态机仅依赖 PaymentProvider 契约：
- 生产环境彻底禁用 MockPaymentProvider；
- 支付与退款异步通知强制验签、5 分钟防重放窗口、AES-256-GCM 解密及实付金额核对；
- 密钥与私钥仅从应用配置/环境变量读取，严禁写入日志、数据库或审计链。
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import secrets
import time
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

from cryptography import x509
from cryptography.exceptions import InvalidSignature, InvalidTag
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import padding
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from flask import current_app, has_app_context

from config import Config


PAYMENT_CHANNELS = ("wechat_jsapi", "wechat_virtual", "mock")
REPLAY_WINDOW_SECONDS = 300
WECHAT_V3_JSAPI_URL = "https://api.mch.weixin.qq.com/v3/pay/transactions/jsapi"
WECHAT_V3_REFUND_URL = "https://api.mch.weixin.qq.com/v3/refund/domestic/refunds"


def _cfg(name: str, default: str = "") -> str:
    if has_app_context():
        value = current_app.config.get(name)
        if value is not None:
            return str(value).strip()
    return str(getattr(Config, name, default) or default).strip()


def _header_get(headers: dict, name: str) -> str:
    target = name.lower()
    for key, value in (headers or {}).items():
        if str(key).lower() == target:
            return str(value or "").strip()
    return ""


def _decode_body(raw_body: bytes | str) -> str:
    if isinstance(raw_body, bytes):
        return raw_body.decode("utf-8")
    return str(raw_body or "")


def _load_pem_text(value: str) -> bytes:
    cleaned = str(value or "").strip()
    if not cleaned:
        return b""
    if "-----BEGIN " in cleaned:
        return cleaned.replace("\\n", "\n").encode("utf-8")
    path = Path(cleaned)
    if path.is_file():
        return path.read_bytes()
    return cleaned.encode("utf-8")


def _positive_int(value) -> int | None:
    if isinstance(value, bool) or value is None:
        return None
    if isinstance(value, int):
        return value if value > 0 else None
    return None


class PaymentProvider:
    name = "base"
    supports_refund = True

    def create_payment(self, order: dict, *, payer_openid: str | None = None) -> dict:
        """返回前端调起支付需要的参数。"""
        raise NotImplementedError

    def verify_notification(self, headers: dict, raw_body: bytes, *, now_ts: int | None = None) -> dict:
        """验签并解析支付通知；验签/时间戳/解密失败一律抛 ValueError。"""
        raise NotImplementedError

    def verify_refund_notification(self, headers: dict, raw_body: bytes, *, now_ts: int | None = None) -> dict:
        """验签并解析退款异步通知；验签/时间戳/解密失败一律抛 ValueError。"""
        raise NotImplementedError

    def query(self, out_trade_no: str) -> dict:
        raise NotImplementedError

    def refund(
        self,
        order: dict,
        out_refund_no: str,
        amount_fen: int,
        reason: str = "",
    ) -> dict:
        raise NotImplementedError


class MockPaymentProvider(PaymentProvider):
    """非生产测试通道。生产环境由 get_provider 彻底拒绝。"""

    name = "mock"

    def create_payment(self, order: dict, *, payer_openid: str | None = None) -> dict:
        return {
            "provider": self.name,
            "payment_channel": self.name,
            "order_id": order["id"],
            "out_trade_no": order["out_trade_no"],
            "prepay_id": f"mock_prepay_{order['id']}",
        }

    def verify_notification(self, headers: dict, raw_body: bytes, *, now_ts: int | None = None) -> dict:
        try:
            payload = json.loads(_decode_body(raw_body))
        except (TypeError, ValueError, UnicodeDecodeError) as exc:
            raise ValueError("invalid_notification_payload") from exc
        if not isinstance(payload, dict):
            raise ValueError("invalid_notification_payload")
        out_trade_no = str(payload.get("out_trade_no") or "").strip()
        if not out_trade_no:
            raise ValueError("missing_out_trade_no")
        raw_amount = payload.get("paid_amount_fen")
        if raw_amount is None:
            raw_amount = payload.get("payer_total")
        paid_amount_fen = _positive_int(raw_amount) if raw_amount is not None else None
        return {
            "out_trade_no": out_trade_no,
            "provider_txn_id": str(payload.get("provider_txn_id") or payload.get("transaction_id") or f"mock-{out_trade_no}"),
            "paid_amount_fen": paid_amount_fen,
            "currency": str(payload.get("currency") or "CNY").strip().upper(),
            "paid": bool(payload.get("paid", True)),
        }

    def verify_refund_notification(self, headers: dict, raw_body: bytes, *, now_ts: int | None = None) -> dict:
        try:
            payload = json.loads(_decode_body(raw_body))
        except (TypeError, ValueError, UnicodeDecodeError) as exc:
            raise ValueError("invalid_refund_notification_payload") from exc
        if not isinstance(payload, dict):
            raise ValueError("invalid_refund_notification_payload")
        out_refund_no = str(payload.get("out_refund_no") or "").strip()
        if not out_refund_no:
            raise ValueError("missing_out_refund_no")
        return {
            "out_refund_no": out_refund_no,
            "out_trade_no": str(payload.get("out_trade_no") or "").strip(),
            "provider_refund_id": str(payload.get("provider_refund_id") or payload.get("refund_id") or f"mock-rf-{out_refund_no}"),
            "refund_status": str(payload.get("refund_status") or "SUCCESS").strip().upper(),
            "refund_fen": _positive_int(payload.get("refund_fen") or payload.get("amount_fen")),
        }

    def query(self, out_trade_no: str) -> dict:
        return {"out_trade_no": out_trade_no, "status": "paid", "provider": self.name}

    def refund(
        self,
        order: dict,
        out_refund_no: str | None = None,
        amount_fen: int | None = None,
        reason: str = "",
    ) -> dict:
        refund_no = str(out_refund_no or f"mock-rf-{order.get('id', 'order')}")
        return {
            "out_trade_no": order.get("out_trade_no"),
            "out_refund_no": refund_no,
            "provider_refund_id": f"mock-refund-{refund_no}",
            "amount_fen": int(amount_fen if amount_fen is not None else order.get("amount_fen") or 0),
            "refunded": True,
            "status": "SUCCESS",
            "provider": self.name,
            "reason": reason,
        }


class WechatJsapiPaymentProvider(PaymentProvider):
    """微信支付 V3 JSAPI 通道（服务号 H5 收银台 + V3 强验签/防重放/AES-256-GCM 解密）。"""

    name = "wechat_jsapi"

    def __init__(
        self,
        *,
        mchid: str | None = None,
        appid: str | None = None,
        serial_no: str | None = None,
        private_key: str | None = None,
        api_v3_key: str | None = None,
        platform_cert: str | None = None,
        notify_url: str | None = None,
        refund_notify_url: str | None = None,
        verify_hmac_secret: str | None = None,
    ) -> None:
        self._mchid = mchid
        self._appid = appid
        self._serial_no = serial_no
        self._private_key = private_key
        self._api_v3_key = api_v3_key
        self._platform_cert = platform_cert
        self._notify_url = notify_url
        self._refund_notify_url = refund_notify_url
        self._verify_hmac_secret = verify_hmac_secret

    @property
    def mchid(self) -> str:
        return self._mchid if self._mchid is not None else _cfg("WECHAT_PAY_MCHID")

    @property
    def appid(self) -> str:
        if self._appid is not None:
            return self._appid
        return _cfg("WECHAT_PAY_APPID") or _cfg("WECHAT_OA_APPID")

    @property
    def serial_no(self) -> str:
        return self._serial_no if self._serial_no is not None else _cfg("WECHAT_PAY_SERIAL_NO")

    @property
    def private_key(self) -> str:
        return self._private_key if self._private_key is not None else _cfg("WECHAT_PAY_PRIVATE_KEY")

    @property
    def api_v3_key(self) -> str:
        return self._api_v3_key if self._api_v3_key is not None else _cfg("WECHAT_PAY_API_V3_KEY")

    @property
    def platform_cert(self) -> str:
        return self._platform_cert if self._platform_cert is not None else _cfg("WECHAT_PAY_PLATFORM_CERT")

    @property
    def notify_url(self) -> str:
        return self._notify_url if self._notify_url is not None else _cfg("WECHAT_PAY_NOTIFY_URL")

    @property
    def refund_notify_url(self) -> str:
        return self._refund_notify_url if self._refund_notify_url is not None else _cfg("WECHAT_PAY_REFUND_NOTIFY_URL")

    @property
    def verify_hmac_secret(self) -> str:
        return (
            self._verify_hmac_secret
            if self._verify_hmac_secret is not None
            else _cfg("WECHAT_PAY_VERIFY_HMAC_SECRET")
        )

    def _sign_rsa_sha256(self, message: bytes) -> str:
        pem_bytes = _load_pem_text(self.private_key)
        if not pem_bytes:
            raise RuntimeError("wechat_jsapi_config_missing")
        key = serialization.load_pem_private_key(pem_bytes, password=None)
        signature = key.sign(message, padding.PKCS1v15(), hashes.SHA256())
        return base64.b64encode(signature).decode("ascii")

    def _build_v3_authorization(self, method: str, canonical_path: str, body_text: str) -> str:
        timestamp = str(int(time.time()))
        nonce = secrets.token_hex(16)
        message = f"{method.upper()}\n{canonical_path}\n{timestamp}\n{nonce}\n{body_text}\n".encode("utf-8")
        signature = self._sign_rsa_sha256(message)
        return (
            "WECHATPAY2-SHA256-RSA2048 "
            f'mchid="{self.mchid}",nonce_str="{nonce}",signature="{signature}",'
            f'timestamp="{timestamp}",serial_no="{self.serial_no}"'
        )

    def _http_json_request(self, method: str, url: str, body_text: str, headers: dict[str, str]) -> dict:
        req = Request(
            url,
            data=body_text.encode("utf-8") if method.upper() in {"POST", "PUT", "PATCH"} else None,
            headers=headers,
            method=method.upper(),
        )
        try:
            with urlopen(req, timeout=8) as resp:
                return json.loads(resp.read().decode("utf-8"))
        except (HTTPError, URLError, OSError, json.JSONDecodeError) as exc:
            raise RuntimeError(f"wechat_jsapi_upstream_error:{type(exc).__name__}") from exc

    def create_payment(self, order: dict, *, payer_openid: str | None = None) -> dict:
        if not all((self.mchid, self.appid, self.serial_no, self.private_key, self.notify_url)):
            raise RuntimeError("wechat_jsapi_config_missing")
        openid = str(payer_openid or "").strip()
        if not openid:
            raise ValueError("missing_payer_openid")

        sku_snapshot = {}
        try:
            sku_snapshot = json.loads(order.get("sku_snapshot_json") or "{}")
        except (TypeError, ValueError):
            sku_snapshot = {}
        description = str(sku_snapshot.get("name") or order.get("sku_id") or "心安处专题服务")[:127]
        request_payload = {
            "appid": self.appid,
            "mchid": self.mchid,
            "description": description,
            "out_trade_no": order["out_trade_no"],
            "notify_url": self.notify_url,
            "amount": {
                "total": int(order["amount_fen"]),
                "currency": str(order.get("currency") or "CNY").upper(),
            },
            "payer": {"openid": openid},
        }
        if order.get("expires_at"):
            request_payload["time_expire"] = str(order["expires_at"])

        body_text = json.dumps(request_payload, ensure_ascii=False, separators=(",", ":"))
        auth_header = self._build_v3_authorization("POST", "/v3/pay/transactions/jsapi", body_text)
        headers = {
            "Authorization": auth_header,
            "Accept": "application/json",
            "Content-Type": "application/json",
            "User-Agent": "SafeHome-WeChatPay-V3/1.0",
        }
        response = self._http_json_request("POST", WECHAT_V3_JSAPI_URL, body_text, headers)
        prepay_id = str((response or {}).get("prepay_id") or "").strip()
        if not prepay_id:
            raise RuntimeError("wechat_jsapi_prepay_missing")

        ts = str(int(time.time()))
        nonce = secrets.token_hex(16)
        package = f"prepay_id={prepay_id}"
        sign_message = f"{self.appid}\n{ts}\n{nonce}\n{package}\n".encode("utf-8")
        pay_sign = self._sign_rsa_sha256(sign_message)
        return {
            "provider": self.name,
            "payment_channel": self.name,
            "order_id": order["id"],
            "out_trade_no": order["out_trade_no"],
            "prepay_id": prepay_id,
            "jsapi_params": {
                "appId": self.appid,
                "timeStamp": ts,
                "nonceStr": nonce,
                "package": package,
                "signType": "RSA",
                "paySign": pay_sign,
            },
        }

    def _verify_v3_envelope(self, headers: dict, raw_body: bytes, *, now_ts: int | None = None) -> dict:
        signature_b64 = _header_get(headers, "Wechatpay-Signature")
        ts_header = _header_get(headers, "Wechatpay-Timestamp")
        nonce_header = _header_get(headers, "Wechatpay-Nonce")
        if not signature_b64 or not ts_header or not nonce_header:
            raise ValueError("missing_wechatpay_signature_headers")
        try:
            ts_int = int(ts_header)
        except ValueError as exc:
            raise ValueError("invalid_wechatpay_timestamp") from exc

        current_ts = int(now_ts if now_ts is not None else time.time())
        if abs(current_ts - ts_int) > REPLAY_WINDOW_SECONDS:
            raise ValueError("wechatpay_timestamp_expired")

        body_text = _decode_body(raw_body)
        message = f"{ts_header}\n{nonce_header}\n{body_text}\n".encode("utf-8")

        if self.platform_cert:
            pem_bytes = _load_pem_text(self.platform_cert)
            try:
                if b"BEGIN CERTIFICATE" in pem_bytes:
                    public_key = x509.load_pem_x509_certificate(pem_bytes).public_key()
                else:
                    public_key = serialization.load_pem_public_key(pem_bytes)
                sig_bytes = base64.b64decode(signature_b64, validate=True)
                public_key.verify(sig_bytes, message, padding.PKCS1v15(), hashes.SHA256())
            except (ValueError, TypeError, InvalidSignature) as exc:
                raise ValueError("invalid_wechatpay_signature") from exc
        elif self.verify_hmac_secret:
            digest = hmac.new(self.verify_hmac_secret.encode("utf-8"), message, hashlib.sha256).digest()
            expected_b64 = base64.b64encode(digest).decode("ascii")
            expected_hex = digest.hex()
            if not (
                hmac.compare_digest(signature_b64, expected_b64)
                or hmac.compare_digest(signature_b64.lower(), expected_hex)
            ):
                raise ValueError("invalid_wechatpay_signature")
        else:
            raise ValueError("wechatpay_verification_key_missing")

        try:
            envelope = json.loads(body_text)
        except (TypeError, ValueError) as exc:
            raise ValueError("invalid_notification_payload") from exc
        if not isinstance(envelope, dict):
            raise ValueError("invalid_notification_payload")

        resource = envelope.get("resource")
        if isinstance(resource, dict) and "ciphertext" in resource:
            v3_key = self.api_v3_key.encode("utf-8")
            if len(v3_key) != 32:
                raise ValueError("wechatpay_apiv3_key_missing")
            res_nonce = str(resource.get("nonce") or "").encode("utf-8")
            aad = str(resource.get("associated_data") or "").encode("utf-8")
            ciphertext_b64 = str(resource.get("ciphertext") or "")
            if not res_nonce or not ciphertext_b64:
                raise ValueError("invalid_wechatpay_resource")
            try:
                plaintext = AESGCM(v3_key).decrypt(
                    res_nonce,
                    base64.b64decode(ciphertext_b64, validate=True),
                    aad,
                )
                decrypted = json.loads(plaintext.decode("utf-8"))
            except (ValueError, InvalidTag, UnicodeDecodeError) as exc:
                raise ValueError("wechatpay_resource_decrypt_failed") from exc
            if not isinstance(decrypted, dict):
                raise ValueError("invalid_wechatpay_resource")
            return decrypted
        return envelope

    def verify_notification(self, headers: dict, raw_body: bytes, *, now_ts: int | None = None) -> dict:
        tx = self._verify_v3_envelope(headers, raw_body, now_ts=now_ts)
        out_trade_no = str(tx.get("out_trade_no") or "").strip()
        if not out_trade_no:
            raise ValueError("missing_out_trade_no")
        mchid = str(tx.get("mchid") or "").strip()
        if self.mchid and mchid and not hmac.compare_digest(self.mchid, mchid):
            raise ValueError("wechatpay_mchid_mismatch")
        transaction_id = str(tx.get("transaction_id") or "").strip()
        trade_state = str(tx.get("trade_state") or "").strip().upper()
        amount = tx.get("amount") if isinstance(tx.get("amount"), dict) else {}
        payer_total = _positive_int(amount.get("payer_total"))
        currency = str(amount.get("payer_currency") or amount.get("currency") or "CNY").strip().upper()
        # 严格规则：缺少实付金额 payer_total 或 trade_state != "SUCCESS" 一律视为未完成，绝不发货。
        paid = trade_state == "SUCCESS" and payer_total is not None
        return {
            "out_trade_no": out_trade_no,
            "provider_txn_id": transaction_id,
            "transaction_id": transaction_id,
            "trade_state": trade_state,
            "payer_total": payer_total,
            "paid_amount_fen": payer_total,
            "currency": currency,
            "mchid": mchid,
            "paid": paid,
        }

    def verify_refund_notification(self, headers: dict, raw_body: bytes, *, now_ts: int | None = None) -> dict:
        rf = self._verify_v3_envelope(headers, raw_body, now_ts=now_ts)
        out_refund_no = str(rf.get("out_refund_no") or "").strip()
        if not out_refund_no:
            raise ValueError("missing_out_refund_no")
        mchid = str(rf.get("mchid") or "").strip()
        if self.mchid and mchid and not hmac.compare_digest(self.mchid, mchid):
            raise ValueError("wechatpay_mchid_mismatch")
        amount = rf.get("amount") if isinstance(rf.get("amount"), dict) else {}
        return {
            "out_refund_no": out_refund_no,
            "out_trade_no": str(rf.get("out_trade_no") or "").strip(),
            "provider_refund_id": str(rf.get("refund_id") or "").strip(),
            "refund_status": str(rf.get("refund_status") or "").strip().upper(),
            "refund_fen": _positive_int(amount.get("refund") or amount.get("payer_refund")),
            "mchid": mchid,
        }

    def refund(
        self,
        order: dict,
        out_refund_no: str,
        amount_fen: int,
        reason: str = "",
    ) -> dict:
        if not all((self.mchid, self.serial_no, self.private_key)):
            raise RuntimeError("wechat_jsapi_config_missing")
        if not str(out_refund_no or "").strip():
            raise ValueError("missing_out_refund_no")
        request_payload = {
            "out_trade_no": order["out_trade_no"],
            "out_refund_no": str(out_refund_no).strip(),
            "reason": str(reason or "用户申请退款")[:80],
            "amount": {
                "refund": int(amount_fen),
                "total": int(order["amount_fen"]),
                "currency": str(order.get("currency") or "CNY").upper(),
            },
        }
        if self.refund_notify_url:
            request_payload["notify_url"] = self.refund_notify_url

        body_text = json.dumps(request_payload, ensure_ascii=False, separators=(",", ":"))
        auth_header = self._build_v3_authorization("POST", "/v3/refund/domestic/refunds", body_text)
        headers = {
            "Authorization": auth_header,
            "Accept": "application/json",
            "Content-Type": "application/json",
            "User-Agent": "SafeHome-WeChatPay-V3/1.0",
        }
        response = self._http_json_request("POST", WECHAT_V3_REFUND_URL, body_text, headers)
        raw_status = str((response or {}).get("status") or "PROCESSING").strip().upper()
        status = "pending" if raw_status == "PROCESSING" else raw_status
        return {
            "out_trade_no": order["out_trade_no"],
            "out_refund_no": str(out_refund_no).strip(),
            "provider_refund_id": str((response or {}).get("refund_id") or "").strip() or None,
            "status": status,
            "refunded": status == "SUCCESS",
            "provider": self.name,
        }


class WechatVirtualPaymentProvider(PaymentProvider):
    """小程序虚拟支付（XPay）通道骨架：强验签、5 分钟防重放、实付金额核对。"""

    name = "wechat_virtual"
    supports_refund = False

    def __init__(
        self,
        *,
        offer_id: str | None = None,
        app_key: str | None = None,
        token: str | None = None,
    ) -> None:
        self._offer_id = offer_id
        self._app_key = app_key
        self._token = token

    @property
    def offer_id(self) -> str:
        return self._offer_id if self._offer_id is not None else _cfg("WECHAT_XPAY_OFFER_ID")

    @property
    def app_key(self) -> str:
        return self._app_key if self._app_key is not None else _cfg("WECHAT_XPAY_APP_KEY")

    @property
    def token(self) -> str:
        return self._token if self._token is not None else _cfg("WECHAT_XPAY_TOKEN")

    def create_payment(self, order: dict, *, payer_openid: str | None = None) -> dict:
        if not self.offer_id or not self.app_key:
            raise RuntimeError("wechat_virtual_config_missing")
        sign_data = json.dumps(
            {
                "offerId": self.offer_id,
                "buyQuantity": 1,
                "env": 0 if _cfg("APP_ENV", "development").lower() == "production" else 1,
                "currencyType": str(order.get("currency") or "CNY").upper(),
                "productId": order["sku_id"],
                "goodsPrice": int(order["amount_fen"]),
                "outTradeNo": order["out_trade_no"],
                "attach": order["id"],
            },
            ensure_ascii=False,
            separators=(",", ":"),
        )
        pay_sig = hmac.new(
            self.app_key.encode("utf-8"),
            f"requestVirtualPayment&{sign_data}".encode("utf-8"),
            hashlib.sha256,
        ).hexdigest()
        return {
            "provider": self.name,
            "payment_channel": self.name,
            "order_id": order["id"],
            "out_trade_no": order["out_trade_no"],
            "prepay_id": order["out_trade_no"],
            "mode": "short_series_goods",
            "signData": sign_data,
            "paySig": pay_sig,
        }

    def verify_notification(self, headers: dict, raw_body: bytes, *, now_ts: int | None = None) -> dict:
        secret = self.app_key or self.token
        if not secret:
            raise ValueError("wechat_virtual_config_missing")
        signature = _header_get(headers, "X-WX-Signature") or _header_get(headers, "Wechatpay-Signature")
        ts_header = _header_get(headers, "X-WX-Timestamp") or _header_get(headers, "Wechatpay-Timestamp")
        nonce_header = _header_get(headers, "X-WX-Nonce") or _header_get(headers, "Wechatpay-Nonce")
        if not signature or not ts_header:
            raise ValueError("missing_xpay_signature_headers")
        try:
            ts_int = int(ts_header)
        except ValueError as exc:
            raise ValueError("invalid_xpay_timestamp") from exc
        current_ts = int(now_ts if now_ts is not None else time.time())
        if abs(current_ts - ts_int) > REPLAY_WINDOW_SECONDS:
            raise ValueError("xpay_timestamp_expired")

        body_text = _decode_body(raw_body)
        signing_input = f"{ts_header}\n{nonce_header}\n{body_text}\n".encode("utf-8")
        expected_hex = hmac.new(secret.encode("utf-8"), signing_input, hashlib.sha256).hexdigest()
        expected_b64 = base64.b64encode(bytes.fromhex(expected_hex)).decode("ascii")
        if not (
            hmac.compare_digest(signature.lower(), expected_hex)
            or hmac.compare_digest(signature, expected_b64)
        ):
            raise ValueError("invalid_xpay_signature")

        try:
            payload = json.loads(body_text)
        except (TypeError, ValueError) as exc:
            raise ValueError("invalid_notification_payload") from exc
        if not isinstance(payload, dict):
            raise ValueError("invalid_notification_payload")
        out_trade_no = str(payload.get("out_trade_no") or payload.get("OutTradeNo") or "").strip()
        if not out_trade_no:
            raise ValueError("missing_out_trade_no")
        raw_amount = payload.get("paid_amount_fen")
        if raw_amount is None:
            raw_amount = payload.get("actual_price")
        if raw_amount is None:
            raw_amount = payload.get("payer_total")
        paid_amount_fen = _positive_int(raw_amount)
        event_ok = bool(payload.get("paid", True)) and str(payload.get("trade_state") or "SUCCESS").upper() == "SUCCESS"
        return {
            "out_trade_no": out_trade_no,
            "provider_txn_id": str(payload.get("wxpay_order_id") or payload.get("transaction_id") or "").strip(),
            "paid_amount_fen": paid_amount_fen,
            "currency": str(payload.get("currency") or "CNY").strip().upper(),
            "paid": event_ok and paid_amount_fen is not None,
        }

    def refund(
        self,
        order: dict,
        out_refund_no: str,
        amount_fen: int,
        reason: str = "",
    ) -> dict:
        if not self.offer_id or not self.app_key:
            raise RuntimeError("wechat_virtual_config_missing")
        raise RuntimeError("wechat_virtual_refund_not_connected")


def get_provider(app_env: str, channel: str | None = None) -> PaymentProvider:
    """按通道路由支付 Provider；生产环境彻底禁用 Mock。"""
    env = str(app_env or "development").strip().lower()
    requested = str(channel or "").strip().lower() or None

    if env == "production":
        if requested == "mock":
            raise RuntimeError("mock_payment_forbidden_in_production")
        if requested is None:
            raise RuntimeError("wechat_payment_channel_not_configured")
        if requested == "wechat_jsapi":
            return WechatJsapiPaymentProvider()
        if requested == "wechat_virtual":
            return WechatVirtualPaymentProvider()
        raise RuntimeError(f"unsupported_payment_channel:{requested}")

    if requested is None or requested == "mock":
        return MockPaymentProvider()
    if requested == "wechat_jsapi":
        return WechatJsapiPaymentProvider()
    if requested == "wechat_virtual":
        return WechatVirtualPaymentProvider()
    raise RuntimeError(f"unsupported_payment_channel:{requested}")
