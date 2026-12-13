# Author: Antigravity | Date: 2026-12-01 | Tool created by Antigravity
"""B5 交易级订单、权益与退款状态机（事务外 RPC · 并发防脏读 · 超时临界不掉单）。

设计铁律：
- 金额只认 content/commerce_skus.json，前端传来的金额一律忽略；
- 建单与退款严格拆分“短事务落盘释放锁 → 事务外调支付网关 → 短事务回写与写审计链”，严禁持锁做网络 RPC；
- 支付回调先加行锁（MySQL FOR UPDATE / SQLite BEGIN IMMEDIATE）再强核实付金额与币种；
- 超时临界关单后真实到账绝不 409 掉单：无冲突自动补单标 late_paid_fulfilled，冲突标 late_paid_refund_pending 并登记待退单；
- 退款先查 refunds 复用未失败 out_refund_no，重试绝不双退；
- GET /api/commerce/admin/orders 严禁包含任何隐式写库副作用。
"""

from __future__ import annotations

import hashlib
import inspect
import json
import logging
import sqlite3
import time
import uuid
from datetime import datetime, timedelta, timezone

from flask import current_app, has_app_context

from config import Config
from database import (
    connection_scope,
    get_connection,
    load_content_json,
    new_id,
    now_iso,
    row_to_dict,
    rows_to_dicts,
    write_audit_log,
)
from services.idempotency_service import (
    IdempotencyConflictError,
    IdempotencyValidationError,
    reserve_idempotency,
)


logger = logging.getLogger(__name__)

SKUS_FILE = "commerce_skus.json"
ORDER_STATUSES = (
    "pending_prepay",
    "created",
    "prepay_failed",
    "paid",
    "delivered",
    "refunded",
    "closed",
)
ALLOWED_TRANSITIONS = {
    "pending_prepay": {"created", "prepay_failed", "closed"},
    "created": {"paid", "closed"},
    "closed": {"paid"},
    "paid": {"delivered", "refunded"},
    "delivered": {"refunded"},
}
RECONCILE_STATUSES = ("none", "late_paid_fulfilled", "late_paid_refund_pending", "refunded")
REFUND_STATUSES = ("pending", "succeeded", "failed")
ENTITLEMENT_TYPES = ("deep_report", "four_week_plan", "full_courses")
ORDER_TIMEOUT_MINUTES = 30
NOTIFY_IDEMPOTENCY_ENDPOINT = "commerce_notify"
PLATFORMS = ("h5", "android", "ios", "pc")
PLATFORM_ALIASES = {"windows": "pc", "mac": "pc", "devtools": "pc"}

ORDER_COLUMNS = (
    "id",
    "user_id",
    "sku_id",
    "amount_fen",
    "currency",
    "provider",
    "payment_channel",
    "platform",
    "status",
    "out_trade_no",
    "provider_txn_id",
    "client_idempotency_key",
    "prepay_id",
    "paid_amount_fen",
    "expires_at",
    "reconcile_status",
    "sku_snapshot_json",
    "created_at",
    "paid_at",
    "delivered_at",
    "closed_at",
    "refunded_at",
    "updated_at",
)
# 列表不复用交易内部列，避免预支付凭据、用户标识、网关流水及快照进入响应。
ADMIN_ORDER_COLUMNS = (
    "id", "sku_id", "amount_fen", "paid_amount_fen", "currency", "platform",
    "status", "reconcile_status", "created_at", "paid_at", "delivered_at",
    "closed_at", "refunded_at", "expires_at",
)
ENTITLEMENT_COLUMNS = (
    "id",
    "user_id",
    "entitlement_type",
    "source_order_id",
    "starts_at",
    "ends_at",
    "status",
    "created_at",
    "updated_at",
)
REFUND_COLUMNS = (
    "id",
    "out_refund_no",
    "order_id",
    "user_id",
    "provider_refund_id",
    "amount_fen",
    "reason",
    "status",
    "operator_id",
    "created_at",
    "updated_at",
)


class CommerceError(ValueError):
    def __init__(self, code: str, message: str, *, status: int = 400, details: dict | None = None):
        super().__init__(message)
        self.code = code
        self.status = status
        self.details = details


def _is_mysql(conn) -> bool:
    return getattr(conn, "provider", "sqlite") == "mysql"


def _is_integrity_error(exc: Exception) -> bool:
    if isinstance(exc, sqlite3.IntegrityError):
        return True
    name = type(exc).__name__.lower()
    message = str(exc).lower()
    return "integrityerror" in name or "unique constraint" in message or "duplicate entry" in message or "1062" in message


def _begin_write_transaction(conn) -> None:
    """Acquire upfront write serialization on SQLite so concurrent callbacks never hit upgrade deadlocks."""
    if _is_mysql(conn):
        return
    if getattr(conn, "in_transaction", False):
        return
    for attempt in range(20):
        try:
            conn.execute("BEGIN IMMEDIATE")
            return
        except sqlite3.OperationalError as exc:
            if "locked" not in str(exc).lower() or attempt == 19:
                raise
            time.sleep(0.02)


def _ios_xpay_enabled() -> bool:
    if has_app_context():
        enabled = bool(current_app.config.get("WECHAT_XPAY_IOS_ENABLED", False))
        offer_id = str(current_app.config.get("WECHAT_XPAY_OFFER_ID") or "").strip()
        app_key = str(current_app.config.get("WECHAT_XPAY_APP_KEY") or "").strip()
    else:
        enabled = bool(getattr(Config, "WECHAT_XPAY_IOS_ENABLED", False))
        offer_id = str(getattr(Config, "WECHAT_XPAY_OFFER_ID", "") or "").strip()
        app_key = str(getattr(Config, "WECHAT_XPAY_APP_KEY", "") or "").strip()
    return bool(enabled and offer_id and app_key)


def load_skus(include_off_sale: bool = False) -> list[dict]:
    """只返回已定价、已上架（或显式要求包含下架）的商品。"""
    payload = load_content_json(SKUS_FILE)
    skus = payload.get("skus") if isinstance(payload, dict) else None
    if not isinstance(skus, list):
        raise CommerceError("sku_config_invalid", "商品清单格式不正确。")
    result = []
    for sku in skus:
        if not isinstance(sku, dict) or not sku.get("id"):
            continue
        price = sku.get("price_fen")
        priced = isinstance(price, int) and not isinstance(price, bool) and price > 0
        if not include_off_sale and (not sku.get("on_sale") or not priced):
            continue
        result.append(sku)
    return result


def _sku_snapshot(sku: dict) -> str:
    return json.dumps(sku, ensure_ascii=False, sort_keys=True)


def _new_out_trade_no() -> str:
    stamp = datetime.now(timezone.utc).strftime("%Y%m%d%H%M%S")
    return f"SH{stamp}{uuid.uuid4().hex[:8].upper()}"


def _new_out_refund_no() -> str:
    stamp = datetime.now(timezone.utc).strftime("%Y%m%d%H%M%S")
    return f"RF{stamp}{uuid.uuid4().hex[:8].upper()}"


def _order_dict(row) -> dict | None:
    item = row_to_dict(row)
    if item is None:
        return None
    return {key: item.get(key) for key in ORDER_COLUMNS}


def _entitlement_dicts(rows) -> list[dict]:
    return [{key: item.get(key) for key in ENTITLEMENT_COLUMNS} for item in rows_to_dicts(rows)]


def _refund_dict(row) -> dict | None:
    item = row_to_dict(row)
    if item is None:
        return None
    return {key: item.get(key) for key in REFUND_COLUMNS}


def _order_select_sql(where_clause: str, *, for_update: bool = False) -> str:
    suffix = " FOR UPDATE" if for_update else ""
    return f"SELECT {', '.join(ORDER_COLUMNS)} FROM orders WHERE {where_clause}{suffix}"


def _lock_order_by_trade_no(conn, out_trade_no: str):
    return conn.execute(
        _order_select_sql("out_trade_no = ?", for_update=_is_mysql(conn)),
        (out_trade_no,),
    ).fetchone()


def _lock_order_by_id(conn, order_id: str):
    return conn.execute(
        _order_select_sql("id = ?", for_update=_is_mysql(conn)),
        (order_id,),
    ).fetchone()


def _refund_select_sql(where_clause: str, *, for_update: bool = False) -> str:
    suffix = " FOR UPDATE" if for_update else ""
    return f"SELECT {', '.join(REFUND_COLUMNS)} FROM refunds WHERE {where_clause}{suffix}"


def _lock_refund_by_id(conn, refund_id: str):
    return conn.execute(
        _refund_select_sql("id = ?", for_update=_is_mysql(conn)),
        (refund_id,),
    ).fetchone()


def _lock_refund_by_out_refund_no(conn, out_refund_no: str):
    return conn.execute(
        _refund_select_sql("out_refund_no = ?", for_update=_is_mysql(conn)),
        (out_refund_no,),
    ).fetchone()


def _replay_order_response(order: dict) -> dict:
    channel = order.get("payment_channel") or order.get("provider") or "mock"
    return {
        "order_id": order["id"],
        "out_trade_no": order["out_trade_no"],
        "status": order["status"],
        "payment_channel": channel,
        "prepay_id": order.get("prepay_id"),
        "expires_at": order.get("expires_at"),
        "payment": {
            "provider": order["provider"],
            "payment_channel": channel,
            "order_id": order["id"],
            "out_trade_no": order["out_trade_no"],
            "prepay_id": order.get("prepay_id"),
        },
        "idempotent_replay": True,
    }


def _invoke_provider_create_payment(provider, order: dict, *, payer_openid: str | None = None) -> dict:
    sig = inspect.signature(provider.create_payment)
    if "payer_openid" in sig.parameters or any(
        p.kind == inspect.Parameter.VAR_KEYWORD for p in sig.parameters.values()
    ):
        return provider.create_payment(order, payer_openid=payer_openid)
    return provider.create_payment(order)


def _invoke_provider_refund(provider, order: dict, out_refund_no: str, amount_fen: int, reason: str) -> dict:
    sig = inspect.signature(provider.refund)
    positional = [
        p
        for p in sig.parameters.values()
        if p.kind in (inspect.Parameter.POSITIONAL_ONLY, inspect.Parameter.POSITIONAL_OR_KEYWORD)
    ]
    has_varargs = any(p.kind == inspect.Parameter.VAR_POSITIONAL for p in sig.parameters.values())
    if not has_varargs and len(positional) == 2:
        # Backward compatibility with legacy 2-arg mocks: refund(order, reason)
        return provider.refund(order, reason)
    return provider.refund(order, out_refund_no, amount_fen, reason)


def _lookup_payer_oa_openid(user_id: str) -> str | None:
    with connection_scope() as conn:
        row = conn.execute("SELECT wechat_oa_openid FROM users WHERE id = ?", (user_id,)).fetchone()
    if row is None:
        return None
    return str(row["wechat_oa_openid"] or "").strip() or None


def create_order(
    user_id: str,
    sku_id: str,
    platform: str,
    provider,
    *,
    client_idempotency_key: str | None = None,
    payer_openid: str | None = None,
) -> dict:
    """三阶段事务外 RPC 建单：

    阶段 A：短事务写入 pending_prepay 并立刻 commit 释放连接与锁；
    阶段 B：不持有任何 DB 连接与审计锁调用 provider.create_payment()；
    阶段 C：短事务回写 created + prepay_id（或失败标 prepay_failed）并记录审计链。
    """
    if provider is not None and getattr(provider, "supports_refund", True) is False:
        raise CommerceError(
            "channel_refund_not_ready",
            "Refunds are not ready for this payment channel.",
            status=503,
        )

    from services.unified_risk_engine import get_user_safety_state

    suppression = get_user_safety_state(user_id)["commerce_suppression"]
    if suppression.get("suppressed"):
        raise CommerceError(
            "commerce_suppressed_for_safety",
            "此刻仅保留免费支持与求助入口。",
            status=403,
            details={"commerce_suppression": suppression},
        )

    raw_platform = str(platform or "").strip().lower()
    normalized_platform = PLATFORM_ALIASES.get(raw_platform, raw_platform)
    if normalized_platform not in PLATFORMS:
        raise CommerceError("platform_not_supported", "这台设备暂不支持购买。")
    if normalized_platform == "ios" and not _ios_xpay_enabled():
        raise CommerceError("platform_not_supported", "这台设备暂不支持购买。")

    sku = next((item for item in load_skus() if item.get("id") == sku_id), None)
    if sku is None:
        raise CommerceError("sku_not_available", "这个商品暂未上架。")
    platforms = sku.get("platforms")
    if isinstance(platforms, list) and platforms and normalized_platform not in platforms:
        raise CommerceError("platform_not_supported", "这台设备暂不支持购买。")

    idem_key = str(client_idempotency_key or "").strip() or None
    if idem_key is not None and len(idem_key) > 191:
        raise CommerceError("invalid_idempotency_key", "幂等键长度不能超过 191 个字符。")

    # 1. 同用户同 Idempotency-Key 建单强制幂等返回原单（不新建、不误报已购冲突）
    if idem_key is not None:
        with connection_scope() as conn:
            existing_row = conn.execute(
                _order_select_sql("user_id = ? AND client_idempotency_key = ?"),
                (user_id, idem_key),
            ).fetchone()
        if existing_row is not None:
            existing = _order_dict(existing_row)
            if existing["sku_id"] != sku_id:
                raise CommerceError("idempotency_conflict", "该幂等键已用于其他商品订单。", status=409)
            return _replay_order_response(existing)

    # 2. 一次性买断商品防误重购
    sku_entitlement_types = [
        item.get("type")
        for item in (sku.get("entitlements") or [])
        if isinstance(item, dict) and item.get("type") in ENTITLEMENT_TYPES
    ]
    if sku_entitlement_types and all(has_entitlement(user_id, ent_type) for ent_type in sku_entitlement_types):
        raise CommerceError("already_entitled", "你已拥有该专题的有效权益，无需重复购买。", status=409)

    payment_channel = str(getattr(provider, "name", "mock") or "mock").strip().lower()
    resolved_payer_openid = payer_openid
    if payment_channel == "wechat_jsapi" and not resolved_payer_openid:
        resolved_payer_openid = _lookup_payer_oa_openid(user_id)

    timestamp = now_iso()
    expires_at = (datetime.fromisoformat(timestamp) + timedelta(minutes=ORDER_TIMEOUT_MINUTES)).isoformat()
    order_id = new_id("order")
    out_trade_no = _new_out_trade_no()
    amount_fen = int(sku["price_fen"])

    # 阶段 A：短事务写入 pending_prepay 并立刻 commit，绝不持连接与审计锁调用外部支付接口
    with connection_scope() as conn:
        _begin_write_transaction(conn)
        try:
            conn.execute(
                """
                INSERT INTO orders (
                    id, user_id, sku_id, amount_fen, currency, provider, payment_channel, platform,
                    status, out_trade_no, provider_txn_id, client_idempotency_key, prepay_id,
                    paid_amount_fen, expires_at, reconcile_status, sku_snapshot_json,
                    created_at, updated_at
                ) VALUES (?, ?, ?, ?, 'CNY', ?, ?, ?, 'pending_prepay', ?, NULL, ?, NULL, NULL, ?, 'none', ?, ?, ?)
                """,
                (
                    order_id,
                    user_id,
                    sku.get("id"),
                    amount_fen,
                    payment_channel,
                    payment_channel,
                    normalized_platform,
                    out_trade_no,
                    idem_key,
                    expires_at,
                    _sku_snapshot(sku),
                    timestamp,
                    timestamp,
                ),
            )
            order_row = conn.execute(_order_select_sql("id = ?"), (order_id,)).fetchone()
            order_dict = _order_dict(order_row)
            conn.commit()
        except Exception as exc:
            conn.rollback()
            if idem_key is not None and _is_integrity_error(exc):
                existing_row = conn.execute(
                    _order_select_sql("user_id = ? AND client_idempotency_key = ?"),
                    (user_id, idem_key),
                ).fetchone()
                if existing_row is not None:
                    existing = _order_dict(existing_row)
                    if existing["sku_id"] != sku_id:
                        raise CommerceError("idempotency_conflict", "该幂等键已用于其他商品订单。", status=409) from exc
                    return _replay_order_response(existing)
            raise

    # 阶段 B：事务外外部支付 RPC（此时零数据库连接、零 audit_chain_state 锁）
    try:
        payment = _invoke_provider_create_payment(
            provider,
            order_dict,
            payer_openid=resolved_payer_openid,
        )
    except Exception as exc:
        fail_ts = now_iso()
        with connection_scope() as conn:
            _begin_write_transaction(conn)
            conn.execute(
                "UPDATE orders SET status = 'prepay_failed', updated_at = ? "
                "WHERE id = ? AND status = 'pending_prepay'",
                (fail_ts, order_id),
            )
            write_audit_log(
                conn,
                "commerce_order_prepay_failed",
                user_id,
                "order",
                order_id,
                {"payment_channel": payment_channel, "error_type": type(exc).__name__},
            )
            conn.commit()
        logger.warning(
            "commerce_prepay_failed order_id=%s channel=%s error_type=%s",
            order_id,
            payment_channel,
            type(exc).__name__,
        )
        if isinstance(exc, CommerceError):
            raise
        status_code = 503 if isinstance(exc, RuntimeError) else 502
        raise CommerceError(
            "payment_prepay_failed",
            "支付下单暂时失败，请稍后重试。",
            status=status_code,
        ) from exc

    # 阶段 C：短事务回写 created + prepay_id 并记录审计链
    prepay_id = str((payment or {}).get("prepay_id") or "").strip() or None
    done_ts = now_iso()
    with connection_scope() as conn:
        _begin_write_transaction(conn)
        conn.execute(
            "UPDATE orders SET status = 'created', prepay_id = ?, updated_at = ? "
            "WHERE id = ? AND status = 'pending_prepay'",
            (prepay_id, done_ts, order_id),
        )
        write_audit_log(
            conn,
            "commerce_order_created",
            user_id,
            "order",
            order_id,
            {
                "sku_id": sku.get("id"),
                "amount_fen": amount_fen,
                "platform": normalized_platform,
                "payment_channel": payment_channel,
            },
        )
        conn.commit()

    return {
        "order_id": order_id,
        "out_trade_no": out_trade_no,
        "status": "created",
        "payment_channel": payment_channel,
        "prepay_id": prepay_id,
        "expires_at": expires_at,
        "payment": payment,
        "idempotent_replay": False,
    }


def _is_order_expired(order: dict, current: str) -> bool:
    cutoff = (datetime.fromisoformat(current) - timedelta(minutes=ORDER_TIMEOUT_MINUTES)).isoformat()
    expires_at = order.get("expires_at")
    if expires_at and str(expires_at) <= current:
        return True
    return bool(order.get("created_at") and str(order["created_at"]) <= cutoff)


def get_order_payment_channel(order_id: str) -> str | None:
    with connection_scope() as conn:
        row = conn.execute(
            "SELECT payment_channel, provider FROM orders WHERE id = ?",
            (order_id,),
        ).fetchone()
    if row is None:
        return None
    return str(row["payment_channel"] or row["provider"] or "").strip().lower() or None


def get_order(user_id: str, order_id: str) -> dict | None:
    with connection_scope() as conn:
        row = conn.execute(
            _order_select_sql("id = ? AND user_id = ?"),
            (order_id, user_id),
        ).fetchone()
        order = _order_dict(row)
        if order and _close_expired_order(conn, order, now_iso()):
            conn.commit()
            order = _order_dict(
                conn.execute(
                    _order_select_sql("id = ? AND user_id = ?"),
                    (order_id, user_id),
                ).fetchone()
            )
    return order


def _grant_entitlements(conn, order: dict, sku_snapshot: dict, timestamp: str) -> None:
    for item in sku_snapshot.get("entitlements") or []:
        if not isinstance(item, dict):
            continue
        entitlement_type = item.get("type")
        if entitlement_type not in ENTITLEMENT_TYPES:
            continue
        existing = conn.execute(
            "SELECT id FROM entitlements WHERE source_order_id = ? AND entitlement_type = ?",
            (order["id"], entitlement_type),
        ).fetchone()
        if existing is not None:
            continue
        valid_days = item.get("valid_days")
        ends_at = None
        if isinstance(valid_days, int) and not isinstance(valid_days, bool) and valid_days > 0:
            ends_at = (
                datetime.now(timezone.utc) + timedelta(days=valid_days)
            ).isoformat()
        try:
            conn.execute(
                """
                INSERT INTO entitlements (
                    id, user_id, entitlement_type, source_order_id, starts_at, ends_at,
                    status, created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?)
                """,
                (
                    new_id("entitlement"),
                    order["user_id"],
                    entitlement_type,
                    order["id"],
                    timestamp,
                    ends_at,
                    timestamp,
                    timestamp,
                ),
            )
        except Exception as exc:
            if _is_integrity_error(exc):
                continue
            raise
        write_audit_log(
            conn,
            "commerce_entitlement_granted",
            order["user_id"],
            "entitlement",
            order["id"],
            {"type": entitlement_type, "permanent": ends_at is None},
        )


def _load_entitlements(conn, order_id: str, user_id: str) -> list[dict]:
    rows = conn.execute(
        f"SELECT {', '.join(ENTITLEMENT_COLUMNS)} FROM entitlements "
        "WHERE source_order_id = ? AND user_id = ? ORDER BY created_at ASC",
        (order_id, user_id),
    ).fetchall()
    return _entitlement_dicts(rows)


def _load_latest_refund(conn, order_id: str) -> dict | None:
    row = conn.execute(
        f"SELECT {', '.join(REFUND_COLUMNS)} FROM refunds "
        "WHERE order_id = ? ORDER BY created_at DESC LIMIT 1",
        (order_id,),
    ).fetchone()
    return _refund_dict(row)


def _has_active_entitlement_from_other_source(conn, user_id: str, entitlement_type: str, exclude_order_id: str, current: str) -> bool:
    row = conn.execute(
        "SELECT id FROM entitlements "
        "WHERE user_id = ? AND entitlement_type = ? AND status = 'active' "
        "AND (ends_at IS NULL OR ends_at >= ?) "
        "AND (source_order_id IS NULL OR source_order_id <> ?) LIMIT 1",
        (user_id, entitlement_type, current, exclude_order_id),
    ).fetchone()
    return row is not None


def _ensure_pending_refund_row(
    conn,
    *,
    order: dict,
    amount_fen: int,
    reason: str,
    operator_id: str | None,
    timestamp: str,
) -> dict:
    existing = conn.execute(
        f"SELECT {', '.join(REFUND_COLUMNS)} FROM refunds "
        "WHERE order_id = ? AND status IN ('pending', 'succeeded') "
        "ORDER BY created_at ASC LIMIT 1"
        + (" FOR UPDATE" if _is_mysql(conn) else ""),
        (order["id"],),
    ).fetchone()
    if existing is not None:
        item = _refund_dict(existing)
        if item["status"] == "pending":
            conn.execute(
                "UPDATE refunds SET reason = COALESCE(NULLIF(?, ''), reason), "
                "operator_id = COALESCE(?, operator_id), updated_at = ? WHERE id = ?",
                (reason, operator_id, timestamp, item["id"]),
            )
            item = _refund_dict(
                conn.execute(
                    f"SELECT {', '.join(REFUND_COLUMNS)} FROM refunds WHERE id = ?",
                    (item["id"],),
                ).fetchone()
            )
        return item

    refund_id = new_id("refund")
    out_refund_no = _new_out_refund_no()
    conn.execute(
        """
        INSERT INTO refunds (
            id, out_refund_no, order_id, user_id, provider_refund_id,
            amount_fen, reason, status, operator_id, created_at, updated_at
        ) VALUES (?, ?, ?, ?, NULL, ?, ?, 'pending', ?, ?, ?)
        """,
        (
            refund_id,
            out_refund_no,
            order["id"],
            order["user_id"],
            int(amount_fen),
            reason or None,
            operator_id,
            timestamp,
            timestamp,
        ),
    )
    return _refund_dict(
        conn.execute(
            f"SELECT {', '.join(REFUND_COLUMNS)} FROM refunds WHERE id = ?",
            (refund_id,),
        ).fetchone()
    )


def handle_payment_success(
    out_trade_no: str,
    provider_txn_id: str,
    raw_payload: dict,
    *,
    paid_amount_fen: int | None = None,
    currency: str = "CNY",
) -> dict:
    """并发安全支付回调处理：行锁 → 实付金额强核对 → 正常发货或超时临界自动补单/待退。"""
    payload_hash = hashlib.sha256(
        json.dumps(raw_payload or {}, ensure_ascii=False, sort_keys=True).encode("utf-8")
    ).hexdigest()[:16]

    with connection_scope() as conn:
        _begin_write_transaction(conn)
        row = _lock_order_by_trade_no(conn, out_trade_no)
        if row is None:
            conn.rollback()
            raise CommerceError("order_not_found", "没有找到对应订单。", status=404)
        order = _order_dict(row)

        # 1. 实付金额与币种强核对（防 1 分钱买大单）
        expected_fen = int(order["amount_fen"])
        expected_currency = str(order.get("currency") or "CNY").strip().upper()
        actual_currency = str(currency or expected_currency).strip().upper()
        if paid_amount_fen is not None:
            valid_amount = (
                isinstance(paid_amount_fen, int)
                and not isinstance(paid_amount_fen, bool)
                and int(paid_amount_fen) == expected_fen
                and actual_currency == expected_currency
            )
            if not valid_amount:
                write_audit_log(
                    conn,
                    "commerce_payment_amount_mismatch",
                    None,
                    "order",
                    order["id"],
                    {
                        "expected_fen": expected_fen,
                        "paid_amount_fen": paid_amount_fen,
                        "expected_currency": expected_currency,
                        "actual_currency": actual_currency,
                        "payload_hash": payload_hash,
                    },
                )
                conn.commit()
                logger.error(
                    "commerce_payment_amount_mismatch order_id=%s out_trade_no=%s expected_fen=%s got_fen=%s",
                    order["id"],
                    out_trade_no,
                    expected_fen,
                    paid_amount_fen,
                )
                raise CommerceError(
                    "amount_mismatch",
                    "实付金额或币种与订单金额不一致，已拒绝发货。",
                    status=400,
                )

        # 2. 已支付/已发货/已退款/已入待退对账：锁后已读取最新已提交行，直接返回真实状态与真实权益
        if order["status"] in {"paid", "delivered", "refunded"}:
            entitlements = _load_entitlements(conn, order["id"], order["user_id"])
            conn.commit()
            return {
                "order": order,
                "entitlements": entitlements,
                "duplicate": True,
                "reconcile_status": order.get("reconcile_status") or "none",
            }
        if order.get("reconcile_status") == "late_paid_refund_pending":
            existing_refund = _load_latest_refund(conn, order["id"])
            conn.commit()
            return {
                "order": order,
                "entitlements": [],
                "duplicate": True,
                "reconcile_status": "late_paid_refund_pending",
                "refund": existing_refund,
            }

        try:
            reservation = reserve_idempotency(
                conn,
                actor_id="payment_provider",
                endpoint=NOTIFY_IDEMPOTENCY_ENDPOINT,
                idempotency_key=out_trade_no,
                request_hash=payload_hash,
                resource_type="order",
                resource_id=order["id"],
            )
        except IdempotencyConflictError as exc:
            conn.rollback()
            raise CommerceError("idempotency_conflict", "该支付通知已用于另一份请求。", status=409) from exc
        except IdempotencyValidationError as exc:
            conn.rollback()
            raise CommerceError("invalid_notification", "支付通知缺少必要标识。", status=400) from exc
        if not reservation.created:
            latest = _order_dict(_lock_order_by_id(conn, order["id"])) or order
            entitlements = _load_entitlements(conn, latest["id"], latest["user_id"])
            conn.commit()
            return {
                "order": latest,
                "entitlements": entitlements,
                "duplicate": True,
                "reconcile_status": latest.get("reconcile_status") or "none",
            }

        timestamp = now_iso()
        effective_paid_fen = int(paid_amount_fen) if paid_amount_fen is not None else expected_fen
        previous_status = str(order["status"])
        is_late_paid = previous_status == "closed" or _is_order_expired(order, timestamp)
        sku_snapshot = json.loads(order.get("sku_snapshot_json") or "{}")

        # 3. 超时临界支付不掉单：判断可补单发货 vs 冲突触发待退单
        if is_late_paid:
            sku_types = [
                item.get("type")
                for item in (sku_snapshot.get("entitlements") or [])
                if isinstance(item, dict) and item.get("type") in ENTITLEMENT_TYPES
            ]
            already_owned_elsewhere = bool(sku_types) and all(
                _has_active_entitlement_from_other_source(conn, order["user_id"], ent_type, order["id"], timestamp)
                for ent_type in sku_types
            )
            account_deleted = str(order["user_id"]).startswith("deleted_")
            if already_owned_elsewhere or account_deleted:
                refund_row = _ensure_pending_refund_row(
                    conn,
                    order=order,
                    amount_fen=effective_paid_fen,
                    reason="late_paid_duplicate_conflict" if already_owned_elsewhere else "late_paid_account_deleted",
                    operator_id="system_reconcile",
                    timestamp=timestamp,
                )
                conn.execute(
                    "UPDATE orders SET provider_txn_id = ?, paid_amount_fen = ?, "
                    "paid_at = COALESCE(paid_at, ?), reconcile_status = 'late_paid_refund_pending', "
                    "updated_at = ? WHERE id = ?",
                    (provider_txn_id, effective_paid_fen, timestamp, timestamp, order["id"]),
                )
                write_audit_log(
                    conn,
                    "commerce_order_late_paid_refund_pending",
                    None,
                    "order",
                    order["id"],
                    {
                        "previous_status": previous_status,
                        "out_refund_no": refund_row["out_refund_no"],
                        "amount_fen": effective_paid_fen,
                        "payload_hash": payload_hash,
                    },
                )
                conn.commit()
                updated = _order_dict(conn.execute(_order_select_sql("id = ?"), (order["id"],)).fetchone())
                logger.error(
                    "commerce_late_paid_refund_pending order_id=%s out_trade_no=%s out_refund_no=%s",
                    order["id"],
                    out_trade_no,
                    refund_row["out_refund_no"],
                )
                return {
                    "order": updated,
                    "entitlements": [],
                    "duplicate": False,
                    "reconcile_status": "late_paid_refund_pending",
                    "refund": refund_row,
                }

            # 无冲突：自动补单发货并标记 late_paid_fulfilled
            conn.execute(
                "UPDATE orders SET status = 'paid', provider_txn_id = ?, paid_amount_fen = ?, "
                "paid_at = ?, reconcile_status = 'late_paid_fulfilled', updated_at = ? "
                "WHERE id = ?",
                (provider_txn_id, effective_paid_fen, timestamp, timestamp, order["id"]),
            )
            write_audit_log(
                conn,
                "commerce_order_late_paid_fulfilled",
                None,
                "order",
                order["id"],
                {
                    "previous_status": previous_status,
                    "amount_fen": effective_paid_fen,
                    "payload_hash": payload_hash,
                },
            )
            write_audit_log(
                conn,
                "commerce_order_paid",
                None,
                "order",
                order["id"],
                {"amount_fen": effective_paid_fen, "payload_hash": payload_hash, "reconcile_status": "late_paid_fulfilled"},
            )
            _grant_entitlements(conn, order, sku_snapshot, timestamp)
            conn.execute(
                "UPDATE orders SET status = 'delivered', delivered_at = ?, updated_at = ? "
                "WHERE id = ? AND status = 'paid'",
                (timestamp, timestamp, order["id"]),
            )
            write_audit_log(conn, "commerce_order_delivered", None, "order", order["id"], {"reconcile_status": "late_paid_fulfilled"})
            conn.commit()
            updated = _order_dict(conn.execute(_order_select_sql("id = ?"), (order["id"],)).fetchone())
            entitlements = _load_entitlements(conn, order["id"], order["user_id"])
            logger.warning(
                "commerce_late_paid_fulfilled order_id=%s out_trade_no=%s previous_status=%s",
                order["id"],
                out_trade_no,
                previous_status,
            )
            return {
                "order": updated,
                "entitlements": entitlements,
                "duplicate": False,
                "reconcile_status": "late_paid_fulfilled",
            }

        # 4. 正常路径：created/pending_prepay → paid → 写权益 → delivered
        paid_cursor = conn.execute(
            "UPDATE orders SET status = 'paid', provider_txn_id = ?, paid_amount_fen = ?, "
            "paid_at = ?, updated_at = ? "
            "WHERE id = ? AND status IN ('created', 'pending_prepay')",
            (provider_txn_id, effective_paid_fen, timestamp, timestamp, order["id"]),
        )
        if paid_cursor.rowcount == 0:
            latest = _order_dict(_lock_order_by_id(conn, order["id"])) or order
            entitlements = _load_entitlements(conn, latest["id"], latest["user_id"])
            conn.commit()
            return {
                "order": latest,
                "entitlements": entitlements,
                "duplicate": True,
                "reconcile_status": latest.get("reconcile_status") or "none",
            }
        write_audit_log(
            conn,
            "commerce_order_paid",
            None,
            "order",
            order["id"],
            {"amount_fen": effective_paid_fen, "payload_hash": payload_hash},
        )
        _grant_entitlements(conn, order, sku_snapshot, timestamp)
        conn.execute(
            "UPDATE orders SET status = 'delivered', delivered_at = ?, updated_at = ? "
            "WHERE id = ? AND status = 'paid'",
            (timestamp, timestamp, order["id"]),
        )
        write_audit_log(conn, "commerce_order_delivered", None, "order", order["id"], {})
        conn.commit()
        updated = _order_dict(conn.execute(_order_select_sql("id = ?"), (order["id"],)).fetchone())
        entitlements = _load_entitlements(conn, order["id"], order["user_id"])
        return {
            "order": updated,
            "entitlements": entitlements,
            "duplicate": False,
            "reconcile_status": updated.get("reconcile_status") or "none",
        }


def _refund_result(order: dict, entitlements: list[dict], refund: dict | None) -> dict:
    """按本单实际落库状态回执。迟到款可能根本未发权益，不能报已撤销。"""
    completed = order["status"] == "refunded"
    statuses = {item["status"] for item in entitlements}
    return {
        "order": order,
        "entitlements": entitlements,
        "refund": refund,
        "refund_state": "completed" if completed else "pending",
        "entitlements_revoked": completed and "revoked" in statuses and "active" not in statuses,
    }


def refund_order(actor_id: str, order_id: str, reason: str, provider=None) -> dict:
    """三阶段事务外 RPC 退款：

    阶段 A：短事务查/复用同 order_id 未失败 refunds 行（复用同一 out_refund_no 绝不双退）并立刻 commit 释锁；
    阶段 B：事务外调用 provider.refund()；超时/网络异常保留 pending 供重试复用同一 out_refund_no；
    阶段 C：短事务回写 refunds='succeeded'、orders='refunded'、收回权益并写审计链。
    """
    timestamp = now_iso()
    clean_reason = str(reason or "").strip()

    # 阶段 A：短事务登记或复用 refunds(status='pending') 并立刻 commit 释放连接与锁
    with connection_scope() as conn:
        _begin_write_transaction(conn)
        row = _lock_order_by_id(conn, order_id)
        if row is None:
            conn.rollback()
            raise CommerceError("order_not_found", "没有找到对应订单。", status=404)
        order = _order_dict(row)
        if order["status"] == "refunded":
            latest_refund = _load_latest_refund(conn, order_id)
            entitlements = _load_entitlements(conn, order_id, order["user_id"])
            conn.commit()
            return _refund_result(order, entitlements, latest_refund)

        refundable = (
            order["status"] in {"paid", "delivered"}
            or order.get("reconcile_status") == "late_paid_refund_pending"
        )
        if not refundable:
            conn.rollback()
            raise CommerceError("order_not_refundable", "当前订单状态不能退款。", status=409)

        if provider is not None and getattr(provider, "supports_refund", True) is False:
            conn.rollback()
            raise CommerceError(
                "channel_refund_not_ready",
                "Refunds are not ready for this payment channel.",
                status=503,
            )

        refund_amount_fen = int(order.get("paid_amount_fen") or order["amount_fen"])
        refund_row = _ensure_pending_refund_row(
            conn,
            order=order,
            amount_fen=refund_amount_fen,
            reason=clean_reason,
            operator_id=actor_id,
            timestamp=timestamp,
        )
        if refund_row["status"] == "succeeded":
            conn.execute(
                "UPDATE orders SET status = 'refunded', refunded_at = COALESCE(refunded_at, ?), "
                "reconcile_status = CASE WHEN reconcile_status = 'late_paid_refund_pending' THEN 'refunded' ELSE reconcile_status END, "
                "updated_at = ? WHERE id = ?",
                (timestamp, timestamp, order_id),
            )
            conn.execute(
                "UPDATE entitlements SET status = 'revoked', updated_at = ? "
                "WHERE source_order_id = ? AND status = 'active'",
                (timestamp, order_id),
            )
            conn.commit()
            updated_order = _order_dict(conn.execute(_order_select_sql("id = ?"), (order_id,)).fetchone())
            return _refund_result(
                updated_order, _load_entitlements(conn, order_id, order["user_id"]), refund_row
            )
        conn.commit()

    out_refund_no = refund_row["out_refund_no"]
    refund_id = refund_row["id"]
    refund_amount_fen = int(refund_row["amount_fen"])

    # 阶段 B：事务外外部退款 RPC（此时零数据库连接、零 audit_chain_state 锁）
    provider_result = None
    if provider is not None:
        try:
            provider_result = _invoke_provider_refund(
                provider,
                order,
                out_refund_no,
                refund_amount_fen,
                clean_reason,
            )
        except Exception:
            # 超时/网络失败保持 refunds.status='pending'，重试将复用同一 out_refund_no 绝不双退
            logger.warning(
                "commerce_refund_rpc_failed order_id=%s out_refund_no=%s",
                order_id,
                out_refund_no,
            )
            raise

        if isinstance(provider_result, dict):
            explicit_status = str(provider_result.get("status") or "").strip().upper()
            provider_refund_id = (
                str(provider_result.get("provider_refund_id") or provider_result.get("refund_id") or "").strip()
                or None
            )
            if explicit_status in {"PROCESSING", "PENDING"}:
                pending_ts = now_iso()
                with connection_scope() as conn:
                    _begin_write_transaction(conn)
                    locked_order = _lock_order_by_id(conn, order_id)
                    if locked_order is None:
                        conn.rollback()
                        raise CommerceError("order_not_found", "Order not found.", status=404)
                    locked_refund = _lock_refund_by_id(conn, refund_id)
                    if locked_refund is None:
                        conn.rollback()
                        raise CommerceError("refund_not_found", "Refund not found.", status=404)
                    if locked_refund["status"] != "succeeded":
                        conn.execute(
                            "UPDATE refunds SET status = 'pending', "
                            "provider_refund_id = COALESCE(?, provider_refund_id), updated_at = ? "
                            "WHERE id = ?",
                            (provider_refund_id, pending_ts, refund_id),
                        )
                        write_audit_log(
                            conn,
                            "commerce_refund_pending",
                            actor_id,
                            "order",
                            order_id,
                            {"out_refund_no": out_refund_no, "provider_status": "PROCESSING"},
                        )
                    # 在同一锁内读取回执，避免异步通知在三个读取之间提交。
                    updated_order = _order_dict(
                        conn.execute(_order_select_sql("id = ?"), (order_id,)).fetchone()
                    )
                    updated_refund = _refund_dict(
                        conn.execute(
                            f"SELECT {', '.join(REFUND_COLUMNS)} FROM refunds WHERE id = ?",
                            (refund_id,),
                        ).fetchone()
                    )
                    entitlements = _load_entitlements(
                        conn,
                        order_id,
                        locked_order["user_id"],
                    )
                    conn.commit()
                return _refund_result(updated_order, entitlements, updated_refund)
            if provider_result.get("refunded") is False or explicit_status in {"FAILED", "CLOSED", "ABNORMAL"}:
                fail_ts = now_iso()
                with connection_scope() as conn:
                    _begin_write_transaction(conn)
                    locked_order = _lock_order_by_id(conn, order_id)
                    if locked_order is None:
                        conn.rollback()
                        raise CommerceError("order_not_found", "Order not found.", status=404)
                    locked_refund = _lock_refund_by_id(conn, refund_id)
                    if locked_refund is None:
                        conn.rollback()
                        raise CommerceError("refund_not_found", "Refund not found.", status=404)
                    if locked_refund["status"] != "succeeded":
                        conn.execute(
                            "UPDATE refunds SET status = 'failed', "
                            "provider_refund_id = COALESCE(?, provider_refund_id), updated_at = ? "
                            "WHERE id = ?",
                            (provider_refund_id, fail_ts, refund_id),
                        )
                        write_audit_log(
                            conn,
                            "commerce_refund_failed",
                            actor_id,
                            "order",
                            order_id,
                            {
                                "out_refund_no": out_refund_no,
                                "provider_status": explicit_status or "FAILED",
                            },
                        )
                    conn.commit()
                raise CommerceError("refund_failed", "微信退款未能完成，请核对后重试。", status=502)

    # 阶段 C：短事务回写 succeeded + 订单 refunded + 收回权益 + 审计链
    done_ts = now_iso()
    provider_refund_id = None
    if isinstance(provider_result, dict):
        provider_refund_id = (
            str(provider_result.get("provider_refund_id") or provider_result.get("refund_id") or "").strip() or None
        )

    with connection_scope() as conn:
        _begin_write_transaction(conn)
        locked_order = _lock_order_by_id(conn, order_id)
        if locked_order is None:
            conn.rollback()
            raise CommerceError("order_not_found", "Order not found.", status=404)
        locked_refund = _lock_refund_by_id(conn, refund_id)
        if locked_refund is None:
            conn.rollback()
            raise CommerceError("refund_not_found", "Refund not found.", status=404)
        conn.execute(
            "UPDATE refunds SET status = 'succeeded', provider_refund_id = COALESCE(?, provider_refund_id), "
            "updated_at = ? WHERE id = ?",
            (provider_refund_id, done_ts, refund_id),
        )
        conn.execute(
            "UPDATE orders SET status = 'refunded', refunded_at = COALESCE(refunded_at, ?), "
            "reconcile_status = CASE WHEN reconcile_status = 'late_paid_refund_pending' THEN 'refunded' ELSE reconcile_status END, "
            "updated_at = ? WHERE id = ? AND status IN ('paid', 'delivered', 'closed')",
            (done_ts, done_ts, order_id),
        )
        conn.execute(
            "UPDATE entitlements SET status = 'revoked', updated_at = ? "
            "WHERE source_order_id = ? AND status = 'active'",
            (done_ts, order_id),
        )
        write_audit_log(
            conn,
            "commerce_order_refunded",
            actor_id,
            "order",
            order_id,
            {
                "out_refund_no": out_refund_no,
                "amount_fen": refund_amount_fen,
                "reason_present": bool(clean_reason),
                "reason_length": len(clean_reason),
            },
        )
        conn.commit()
        updated_order = _order_dict(conn.execute(_order_select_sql("id = ?"), (order_id,)).fetchone())
        updated_refund = _refund_dict(
            conn.execute(
                f"SELECT {', '.join(REFUND_COLUMNS)} FROM refunds WHERE id = ?",
                (refund_id,),
            ).fetchone()
        )
        entitlements = _load_entitlements(conn, order_id, locked_order["user_id"])

    return _refund_result(updated_order, entitlements, updated_refund)


def handle_refund_notification(
    out_refund_no: str,
    refund_status: str,
    *,
    provider_refund_id: str | None = None,
    raw_payload: dict | None = None,
) -> dict:
    """处理微信退款异步通知，回写 refunds.status 与订单/权益状态。"""
    normalized_status = str(refund_status or "").strip().upper()
    timestamp = now_iso()
    with connection_scope() as conn:
        _begin_write_transaction(conn)
        lookup = conn.execute(
            "SELECT order_id FROM refunds WHERE out_refund_no = ?",
            (out_refund_no,),
        ).fetchone()
        if lookup is None:
            conn.rollback()
            raise CommerceError("refund_not_found", "没有找到对应退款记录。", status=404)
        order_row = _lock_order_by_id(conn, lookup["order_id"])
        if order_row is None:
            conn.rollback()
            raise CommerceError("order_not_found", "Order not found.", status=404)
        row = _lock_refund_by_out_refund_no(conn, out_refund_no)
        if row is None:
            conn.rollback()
            raise CommerceError("refund_not_found", "Refund not found.", status=404)
        refund_row = _refund_dict(row)
        order_id = refund_row["order_id"]

        if normalized_status == "SUCCESS":
            conn.execute(
                "UPDATE refunds SET status = 'succeeded', "
                "provider_refund_id = COALESCE(?, provider_refund_id), updated_at = ? "
                "WHERE id = ?",
                (provider_refund_id or None, timestamp, refund_row["id"]),
            )
            conn.execute(
                "UPDATE orders SET status = 'refunded', refunded_at = COALESCE(refunded_at, ?), "
                "reconcile_status = CASE WHEN reconcile_status = 'late_paid_refund_pending' THEN 'refunded' ELSE reconcile_status END, "
                "updated_at = ? WHERE id = ?",
                (timestamp, timestamp, order_id),
            )
            conn.execute(
                "UPDATE entitlements SET status = 'revoked', updated_at = ? "
                "WHERE source_order_id = ? AND status = 'active'",
                (timestamp, order_id),
            )
            write_audit_log(
                conn,
                "commerce_refund_notified",
                None,
                "order",
                order_id,
                {"out_refund_no": out_refund_no, "refund_status": "succeeded"},
            )
        elif normalized_status in {"PROCESSING", "PENDING"}:
            conn.execute(
                "UPDATE refunds SET status = CASE WHEN status = 'succeeded' THEN status ELSE 'pending' END, "
                "provider_refund_id = COALESCE(?, provider_refund_id), updated_at = ? "
                "WHERE id = ?",
                (provider_refund_id or None, timestamp, refund_row["id"]),
            )
        elif normalized_status in {"CLOSED", "ABNORMAL", "FAILED"}:
            conn.execute(
                "UPDATE refunds SET status = 'failed', "
                "provider_refund_id = COALESCE(?, provider_refund_id), updated_at = ? "
                "WHERE id = ? AND status <> 'succeeded'",
                (provider_refund_id or None, timestamp, refund_row["id"]),
            )
            write_audit_log(
                conn,
                "commerce_refund_failed",
                None,
                "order",
                order_id,
                {"out_refund_no": out_refund_no, "refund_status": normalized_status},
            )
        conn.commit()
        updated_refund = _refund_dict(
            conn.execute(
                f"SELECT {', '.join(REFUND_COLUMNS)} FROM refunds WHERE id = ?",
                (refund_row["id"],),
            ).fetchone()
        )
        updated_order = _order_dict(conn.execute(_order_select_sql("id = ?"), (order_id,)).fetchone())
    return {"refund": updated_refund, "order": updated_order}


def _close_expired_order(conn, order: dict, current: str) -> bool:
    """全通道超时关单（不再硬编码仅限 mock）。"""
    if order["status"] not in {"pending_prepay", "created"}:
        return False
    if not _is_order_expired(order, current):
        return False
    cursor = conn.execute(
        "UPDATE orders SET status = 'closed', closed_at = ?, updated_at = ? "
        "WHERE id = ? AND status IN ('pending_prepay', 'created')",
        (current, current, order["id"]),
    )
    if cursor.rowcount != 1:
        return False
    write_audit_log(
        conn,
        "commerce_order_closed",
        None,
        "order",
        order["id"],
        {"payment_channel": order.get("payment_channel") or order.get("provider")},
    )
    return True


def close_expired_orders(now: str | None = None) -> int:
    """关闭全通道超过超时窗口仍未支付的订单，返回关闭条数。"""
    current = now or now_iso()
    cutoff = (datetime.fromisoformat(current) - timedelta(minutes=ORDER_TIMEOUT_MINUTES)).isoformat()
    closed_count = 0
    with connection_scope() as conn:
        _begin_write_transaction(conn)
        rows = conn.execute(
            "SELECT id, status, provider, payment_channel, created_at, expires_at FROM orders "
            "WHERE status IN ('pending_prepay', 'created') "
            "AND ((expires_at IS NOT NULL AND expires_at <= ?) OR created_at <= ?)",
            (current, cutoff),
        ).fetchall()
        for row in rows:
            if _close_expired_order(conn, dict(row), current):
                closed_count += 1
        conn.commit()
    return closed_count


# 退款按订单汇总，失败重试不重复计数；沿用 (order_id, status) 组合索引。
_ADMIN_REFUND_STATUS = """
    CASE
        WHEN o.status = 'refunded' THEN 'refunded'
        WHEN EXISTS (SELECT 1 FROM refunds r WHERE r.order_id = o.id AND r.status = 'pending')
            THEN 'refund_pending'
        WHEN EXISTS (SELECT 1 FROM refunds r WHERE r.order_id = o.id AND r.status = 'failed')
            THEN 'refund_failed'
        WHEN o.reconcile_status = 'late_paid_refund_pending' THEN 'refund_pending'
        ELSE 'none'
    END
"""


def list_admin_orders_page(
    limit: int = 50, status: str | None = None, *, offset: int = 0, q: str | None = None
) -> dict:
    """纯只读；按订单号、商品编号片段或完整商户单号查找，不返回商户单号。"""
    bounded_limit = max(1, min(int(limit or 50), 200))
    filters = []
    params: list = []
    status = (status or "").strip()
    if status in ORDER_STATUSES:
        filters.append("o.status = ?")
        params.append(status)
    elif status in {"late_paid_pending_refund", "late_paid_refund_pending", "late_paid_fulfilled"}:
        # 迟到款保留原订单状态，工作台别名只映射到已有的对账列。
        filters.append("o.reconcile_status = ?")
        params.append("late_paid_refund_pending" if status == "late_paid_pending_refund" else status)
    elif status in {"refund_pending", "refund_failed"}:
        filters.append(f"({_ADMIN_REFUND_STATUS}) = ?")
        params.append(status)
    elif status:
        raise CommerceError("validation_error", "订单状态不合法。")
    query = (q or "").strip()
    if len(query) > 191:
        raise CommerceError("validation_error", "订单搜索内容过长。")
    if query:
        filters.append("(INSTR(o.id, ?) > 0 OR INSTR(o.sku_id, ?) > 0 OR o.out_trade_no = ?)")
        params.extend([query, query, query])
    where_sql = "WHERE " + " AND ".join(filters) if filters else ""
    columns = ", ".join(f"o.{name}" for name in ADMIN_ORDER_COLUMNS)
    with connection_scope() as conn:
        total = conn.execute(
            f"SELECT COUNT(*) AS n FROM orders o {where_sql}", tuple(params)
        ).fetchone()["n"]
        rows = conn.execute(
            f"SELECT {columns}, COALESCE(NULLIF(o.payment_channel, ''), o.provider) AS payment_channel, "
            f"{_ADMIN_REFUND_STATUS} AS refund_status FROM orders o {where_sql} "
            "ORDER BY o.created_at DESC, o.id DESC LIMIT ? OFFSET ?",
            (*params, bounded_limit, offset),
        ).fetchall()
    items = rows_to_dicts(rows)
    return {
        "enabled": True, "items": items, "orders": items, "count": len(items),
        "total": total, "limit": bounded_limit, "offset": offset,
    }


def list_admin_orders(limit: int = 50, status: str | None = None) -> list[dict]:
    """兼容原有仅取订单数组的服务调用。"""
    return list_admin_orders_page(limit, status)["items"]


def get_active_entitlements(user_id: str) -> list[dict]:
    with connection_scope() as conn:
        rows = conn.execute(
            f"SELECT {', '.join(ENTITLEMENT_COLUMNS)} FROM entitlements "
            "WHERE user_id = ? AND status = 'active' AND (ends_at IS NULL OR ends_at >= ?) "
            "ORDER BY created_at DESC",
            (user_id, now_iso()),
        ).fetchall()
    return _entitlement_dicts(rows)


def has_entitlement(user_id: str, entitlement_type: str) -> bool:
    return any(
        item["entitlement_type"] == entitlement_type
        for item in get_active_entitlements(user_id)
    )
