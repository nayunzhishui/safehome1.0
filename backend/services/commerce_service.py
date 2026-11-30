"""B5 订单和权益。

见 docs/11_商业化开发/开发框架.md 第 7 节。
- 金额只认 content/commerce_skus.json，前端传来的金额一律忽略；
- 订单状态只允许 ALLOWED_TRANSITIONS 里的转换，每次转换写审计 commerce_order_<状态>；
- 支付通知按 out_trade_no 调 reserve_idempotency 防重复，重复通知不重复发货；
- 发货就是写 entitlements，退款把对应权益改成 revoked。
"""

from __future__ import annotations

import hashlib
import json
import uuid
from datetime import datetime, timedelta, timezone

from database import (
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


SKUS_FILE = "commerce_skus.json"
ORDER_STATUSES = ("created", "paid", "delivered", "refunded", "closed")
ALLOWED_TRANSITIONS = {
    "created": {"paid", "closed"},
    "paid": {"delivered", "refunded"},
    "delivered": {"refunded"},
}
ENTITLEMENT_TYPES = ("deep_report", "four_week_plan", "full_courses")
ORDER_TIMEOUT_MINUTES = 30
NOTIFY_IDEMPOTENCY_ENDPOINT = "commerce_notify"
PLATFORMS = ("android", "ios", "pc")
PLATFORM_ALIASES = {"windows": "pc", "mac": "pc", "devtools": "pc"}
ORDER_COLUMNS = (
    "id",
    "user_id",
    "sku_id",
    "amount_fen",
    "currency",
    "provider",
    "platform",
    "status",
    "out_trade_no",
    "provider_txn_id",
    "sku_snapshot_json",
    "created_at",
    "paid_at",
    "delivered_at",
    "closed_at",
    "refunded_at",
    "updated_at",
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


class CommerceError(ValueError):
    def __init__(self, code: str, message: str, *, status: int = 400, details: dict | None = None):
        super().__init__(message)
        self.code = code
        self.status = status
        self.details = details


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
    return f"SH{stamp}{uuid.uuid4().hex[:6].upper()}"


def _order_dict(row) -> dict | None:
    item = row_to_dict(row)
    if item is None:
        return None
    return {key: item.get(key) for key in ORDER_COLUMNS}


def _entitlement_dicts(rows) -> list[dict]:
    return [{key: item.get(key) for key in ENTITLEMENT_COLUMNS} for item in rows_to_dicts(rows)]


def create_order(user_id: str, sku_id: str, platform: str, provider) -> dict:
    """建单（created），返回 {"order_id", "status", "payment": provider.create_payment(order)}。"""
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
    platform = PLATFORM_ALIASES.get(raw_platform, raw_platform)
    if platform not in PLATFORMS:
        raise CommerceError("platform_not_supported", "这台设备暂不支持购买。")
    sku = next((item for item in load_skus() if item.get("id") == sku_id), None)
    if sku is None:
        raise CommerceError("sku_not_available", "这个商品暂未上架。")
    platforms = sku.get("platforms")
    if isinstance(platforms, list) and platforms and platform not in platforms:
        raise CommerceError("platform_not_supported", "这台设备暂不支持购买。")

    timestamp = now_iso()
    order_id = new_id("order")
    out_trade_no = _new_out_trade_no()
    amount_fen = int(sku["price_fen"])
    with get_connection() as conn:
        conn.execute(
            """
            INSERT INTO orders (
                id, user_id, sku_id, amount_fen, currency, provider, platform, status,
                out_trade_no, provider_txn_id, sku_snapshot_json, created_at, updated_at
            ) VALUES (?, ?, ?, ?, 'CNY', ?, ?, 'created', ?, NULL, ?, ?, ?)
            """,
            (
                order_id,
                user_id,
                sku.get("id"),
                amount_fen,
                getattr(provider, "name", "mock"),
                platform,
                out_trade_no,
                _sku_snapshot(sku),
                timestamp,
                timestamp,
            ),
        )
        write_audit_log(
            conn,
            "commerce_order_created",
            user_id,
            "order",
            order_id,
            {"sku_id": sku.get("id"), "amount_fen": amount_fen, "platform": platform},
        )
        row = conn.execute(
            f"SELECT {', '.join(ORDER_COLUMNS)} FROM orders WHERE id = ?", (order_id,)
        ).fetchone()
        payment = provider.create_payment(_order_dict(row))
        conn.commit()

    return {
        "order_id": order_id,
        "status": "created",
        "payment": payment,
    }


def get_order(user_id: str, order_id: str) -> dict | None:
    with get_connection() as conn:
        row = conn.execute(
            f"SELECT {', '.join(ORDER_COLUMNS)} FROM orders WHERE id = ? AND user_id = ?",
            (order_id, user_id),
        ).fetchone()
        order = _order_dict(row)
        if order and _close_expired_order(conn, order, now_iso()):
            conn.commit()
            order = _order_dict(conn.execute(
                f"SELECT {', '.join(ORDER_COLUMNS)} FROM orders WHERE id = ? AND user_id = ?",
                (order_id, user_id),
            ).fetchone())
    return order


def _order_by_trade_no(conn, out_trade_no: str):
    return conn.execute(
        f"SELECT {', '.join(ORDER_COLUMNS)} FROM orders WHERE out_trade_no = ?",
        (out_trade_no,),
    ).fetchone()


def _grant_entitlements(conn, order: dict, sku_snapshot: dict, timestamp: str) -> None:
    for item in sku_snapshot.get("entitlements") or []:
        if not isinstance(item, dict):
            continue
        entitlement_type = item.get("type")
        if entitlement_type not in ENTITLEMENT_TYPES:
            continue
        valid_days = item.get("valid_days")
        ends_at = None
        if isinstance(valid_days, int) and not isinstance(valid_days, bool) and valid_days > 0:
            ends_at = (
                datetime.now(timezone.utc) + timedelta(days=valid_days)
            ).isoformat()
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
        write_audit_log(
            conn,
            "commerce_entitlement_granted",
            order["user_id"],
            "entitlement",
            order["id"],
            {"type": entitlement_type},
        )


def _load_entitlements(conn, order_id: str, user_id: str) -> list[dict]:
    rows = conn.execute(
        f"SELECT {', '.join(ENTITLEMENT_COLUMNS)} FROM entitlements "
        "WHERE source_order_id = ? AND user_id = ? ORDER BY created_at ASC",
        (order_id, user_id),
    ).fetchall()
    return _entitlement_dicts(rows)


def handle_payment_success(out_trade_no: str, provider_txn_id: str, raw_payload: dict) -> dict:
    """防重复 → paid → 写权益 → delivered。重复通知直接返回已有结果。raw_payload 只存摘要，不存密钥和签名原文。"""
    payload_hash = hashlib.sha256(
        json.dumps(raw_payload or {}, ensure_ascii=False, sort_keys=True).encode("utf-8")
    ).hexdigest()[:16]
    with get_connection() as conn:
        row = _order_by_trade_no(conn, out_trade_no)
        if row is None:
            raise CommerceError("order_not_found", "没有找到对应订单。")
        order = _order_dict(row)
        if _close_expired_order(conn, order, now_iso()):
            conn.commit()
            raise CommerceError("order_closed", "订单已关闭。")
        if order["status"] in {"delivered", "refunded"}:
            return {
                "order": order,
                "entitlements": _load_entitlements(conn, order["id"], order["user_id"]),
                "duplicate": True,
            }
        if order["status"] == "closed":
            raise CommerceError("order_closed", "订单已关闭。")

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
            raise CommerceError("idempotency_conflict", "该支付通知已用于另一份请求。") from exc
        except IdempotencyValidationError as exc:
            raise CommerceError("invalid_notification", "支付通知缺少必要标识。") from exc
        if not reservation.created:
            return {
                "order": order,
                "entitlements": _load_entitlements(conn, order["id"], order["user_id"]),
                "duplicate": True,
            }

        timestamp = now_iso()
        paid_cursor = conn.execute(
            "UPDATE orders SET status = 'paid', provider_txn_id = ?, paid_at = ?, updated_at = ? "
            "WHERE id = ? AND status = 'created'",
            (provider_txn_id, timestamp, timestamp, order["id"]),
        )
        if paid_cursor.rowcount == 0:
            conn.rollback()
            latest = _order_dict(
                conn.execute(
                    f"SELECT {', '.join(ORDER_COLUMNS)} FROM orders WHERE id = ?", (order["id"],)
                ).fetchone()
            )
            if latest and latest["status"] in {"paid", "delivered", "refunded"}:
                return {
                    "order": latest,
                    "entitlements": _load_entitlements(conn, latest["id"], latest["user_id"]),
                    "duplicate": True,
                }
            raise CommerceError("order_closed", "订单已关闭。")
        write_audit_log(
            conn,
            "commerce_order_paid",
            None,
            "order",
            order["id"],
            {"amount_fen": order["amount_fen"], "payload_hash": payload_hash},
        )
        sku_snapshot = json.loads(order.get("sku_snapshot_json") or "{}")
        _grant_entitlements(conn, order, sku_snapshot, timestamp)
        conn.execute(
            "UPDATE orders SET status = 'delivered', delivered_at = ?, updated_at = ? "
            "WHERE id = ? AND status = 'paid'",
            (timestamp, timestamp, order["id"]),
        )
        write_audit_log(conn, "commerce_order_delivered", None, "order", order["id"], {})
        conn.commit()
        updated = _order_dict(
            conn.execute(
                f"SELECT {', '.join(ORDER_COLUMNS)} FROM orders WHERE id = ?", (order["id"],)
            ).fetchone()
        )
        return {
            "order": updated,
            "entitlements": _load_entitlements(conn, order["id"], order["user_id"]),
            "duplicate": False,
        }


def refund_order(actor_id: str, order_id: str, reason: str, provider=None) -> dict:
    with get_connection() as conn:
        timestamp = now_iso()
        refund_cursor = conn.execute(
            "UPDATE orders SET status = 'refunded', refunded_at = ?, updated_at = ? "
            "WHERE id = ? AND status IN ('paid', 'delivered')",
            (timestamp, timestamp, order_id),
        )
        row = conn.execute(
            f"SELECT {', '.join(ORDER_COLUMNS)} FROM orders WHERE id = ?", (order_id,)
        ).fetchone()
        if row is None:
            raise CommerceError("order_not_found", "没有找到对应订单。")
        order = _order_dict(row)
        if refund_cursor.rowcount != 1:
            if order["status"] == "refunded":
                return {"order": order, "entitlements": _load_entitlements(conn, order_id, order["user_id"])}
            raise CommerceError("order_not_refundable", "当前订单状态不能退款。")
        if provider is not None:
            try:
                provider.refund(order, reason)
            except Exception:
                conn.rollback()
                raise
        conn.execute(
            "UPDATE entitlements SET status = 'revoked', updated_at = ? "
            "WHERE source_order_id = ? AND status = 'active'",
            (timestamp, order_id),
        )
        write_audit_log(
            conn,
            "commerce_order_refunded",
            actor_id,
            "order",
            order_id,
            {"reason_present": bool(reason), "reason_length": len(str(reason or ""))},
        )
        conn.commit()
        updated = _order_dict(
            conn.execute(
                f"SELECT {', '.join(ORDER_COLUMNS)} FROM orders WHERE id = ?", (order_id,)
            ).fetchone()
        )
        return {
            "order": updated,
            "entitlements": _load_entitlements(conn, order_id, order["user_id"]),
        }


def _close_expired_order(conn, order: dict, current: str) -> bool:
    if order["status"] != "created" or order["provider"] != "mock":
        return False
    cutoff = (datetime.fromisoformat(current) - timedelta(minutes=ORDER_TIMEOUT_MINUTES)).isoformat()
    if order["created_at"] > cutoff:
        return False
    cursor = conn.execute(
        "UPDATE orders SET status = 'closed', closed_at = ?, updated_at = ? "
        "WHERE id = ? AND status = 'created' AND created_at <= ?",
        (current, current, order["id"], cutoff),
    )
    if cursor.rowcount != 1:
        return False
    write_audit_log(conn, "commerce_order_closed", None, "order", order["id"], {})
    return True


def close_expired_orders(now: str | None = None) -> int:
    """created 超过 ORDER_TIMEOUT_MINUTES 分钟的订单改成 closed，返回条数。"""
    current = now or now_iso()
    cutoff = (datetime.fromisoformat(current) - timedelta(minutes=ORDER_TIMEOUT_MINUTES)).isoformat()
    closed_count = 0
    with get_connection() as conn:
        rows = conn.execute(
            "SELECT id, status, provider, created_at FROM orders "
            "WHERE provider = 'mock' AND status = 'created' AND created_at <= ?",
            (cutoff,),
        ).fetchall()
        for row in rows:
            if _close_expired_order(conn, row, current):
                closed_count += 1
        conn.commit()
    return closed_count


def list_admin_orders(limit: int = 50, status: str | None = None) -> list[dict]:
    bounded_limit = max(1, min(int(limit or 50), 200))
    where_sql = ""
    params: list = []
    if status:
        status_clean = str(status).strip()
        if status_clean not in ORDER_STATUSES:
            raise CommerceError("validation_error", "订单状态不合法。")
        where_sql = "WHERE status = ?"
        params.append(status_clean)
    params.append(bounded_limit)
    close_expired_orders()
    with get_connection() as conn:
        rows = conn.execute(
            f"SELECT {', '.join(ORDER_COLUMNS)} FROM orders {where_sql} ORDER BY created_at DESC LIMIT ?",
            tuple(params),
        ).fetchall()
    return [_order_dict(row) for row in rows if row is not None]


def get_active_entitlements(user_id: str) -> list[dict]:
    with get_connection() as conn:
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
