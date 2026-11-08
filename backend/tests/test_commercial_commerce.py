import importlib
import os
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

import pytest


PROJECT_ROOT = Path(__file__).resolve().parents[2]
BACKEND_ROOT = PROJECT_ROOT / "backend"
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))


FAKE_SKU = {
    "id": "deep_report_single",
    "name": "深度报告（单次）",
    "price_fen": 990,
    "on_sale": True,
    "platforms": ["android"],
    "entitlements": [{"type": "deep_report", "valid_days": 7}],
}


def _fresh_app(tmp_path, enabled=True):
    for name in list(sys.modules):
        if name in {"app", "config", "database", "models"} or name.startswith("routes.") or name.startswith("services."):
            sys.modules.pop(name, None)
    os.environ["APP_ENV"] = "development"
    os.environ["DATABASE_PATH"] = str(tmp_path / "safehome-commerce.sqlite3")
    os.environ["CONTENT_DIR"] = str(PROJECT_ROOT / "content")
    os.environ["COMMERCE_ENABLED"] = "1" if enabled else "0"
    return importlib.import_module("app").app


def _register(client, username):
    response = client.post(
        "/api/auth/register",
        json={"username": username, "password": "password123", "role": "parent"},
    )
    data = response.get_json()["data"]
    return data["user"]["id"], {"Authorization": f"Bearer {data['token']}"}


def _patch_skus(monkeypatch):
    service = importlib.import_module("services.commerce_service")
    monkeypatch.setattr(service, "load_skus", lambda include_off_sale=False: [FAKE_SKU])
    return service


def test_commerce_hidden_when_disabled(tmp_path):
    app = _fresh_app(tmp_path, enabled=False)
    client = app.test_client()
    _, headers = _register(client, "commerce-off")

    assert client.get("/api/commerce/skus", headers=headers).status_code == 404
    assert client.post("/api/commerce/orders", headers=headers, json={"sku_id": "x"}).status_code == 404


def test_commerce_order_uses_server_price_and_mock_payment_grants_entitlement(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path, enabled=True)
    service = _patch_skus(monkeypatch)
    client = app.test_client()
    user_id, headers = _register(client, "commerce-buyer")

    created = client.post(
        "/api/commerce/orders",
        headers=headers,
        json={"sku_id": "deep_report_single", "platform": "android", "amount_fen": 1},
    )

    assert created.status_code == 201
    body = created.get_json()["data"]
    assert body["status"] == "created"
    assert body["payment"]["provider"] == "mock"
    order_id = body["order_id"]

    with service.get_connection() as conn:
        row = conn.execute("SELECT amount_fen, status, out_trade_no FROM orders WHERE id = ?", (order_id,)).fetchone()
    assert row["amount_fen"] == 990  # 前端传的 1 分被忽略
    assert row["status"] == "created"

    paid = client.post("/api/commerce/mock/pay", headers=headers, json={"order_id": order_id})
    assert paid.status_code == 200
    assert paid.get_json()["data"]["order"]["status"] == "delivered"
    assert [item["entitlement_type"] for item in paid.get_json()["data"]["entitlements"]] == ["deep_report"]

    mine = client.get("/api/commerce/entitlements/me", headers=headers).get_json()["data"]["items"]
    assert [item["entitlement_type"] for item in mine] == ["deep_report"]

    duplicate = client.post(
        "/api/commerce/notify/wechat-virtual",
        json={"out_trade_no": row["out_trade_no"], "paid": True},
    )
    assert duplicate.status_code == 200
    assert duplicate.get_json()["data"]["duplicate"] is True
    mine_after = client.get("/api/commerce/entitlements/me", headers=headers).get_json()["data"]["items"]
    assert len(mine_after) == 1


def test_commerce_refund_revokes_entitlement(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path, enabled=True)
    _patch_skus(monkeypatch)
    client = app.test_client()
    user_id, headers = _register(client, "commerce-refund")
    database = importlib.import_module("database")
    provider_module = importlib.import_module("services.payment_provider")
    called = {}

    def fake_refund(self, order, reason):
        called["order_id"] = order["id"]
        called["reason"] = reason
        return {"refunded": True}

    monkeypatch.setattr(provider_module.MockPaymentProvider, "refund", fake_refund)

    created = client.post(
        "/api/commerce/orders",
        headers=headers,
        json={"sku_id": "deep_report_single", "platform": "android"},
    )
    order_id = created.get_json()["data"]["order_id"]
    paid = client.post("/api/commerce/mock/pay", headers=headers, json={"order_id": order_id})
    assert paid.status_code == 200

    with database.get_connection() as conn:
        conn.execute("UPDATE users SET role = 'admin' WHERE id = ?", (user_id,))
        conn.commit()

    refunded = client.post(
        f"/api/commerce/orders/{order_id}/refund",
        headers=headers,
        json={"reason": "合成测试退款"},
    )

    assert refunded.status_code == 200
    assert refunded.get_json()["data"]["order"]["status"] == "refunded"
    assert [item["status"] for item in refunded.get_json()["data"]["entitlements"]] == ["revoked"]
    assert called == {"order_id": order_id, "reason": "合成测试退款"}
    mine = client.get("/api/commerce/entitlements/me", headers=headers).get_json()["data"]["items"]
    assert mine == []


def test_privacy_delete_anonymizes_orders_and_removes_entitlements(tmp_path):
    app = _fresh_app(tmp_path, enabled=True)
    database = importlib.import_module("database")
    privacy = importlib.import_module("services.privacy_request_service")
    user_id = "privacy-order-user"
    timestamp = database.now_iso()

    with database.get_connection() as conn:
        conn.execute(
            "INSERT INTO orders (id, user_id, sku_id, amount_fen, provider, status, out_trade_no, created_at, updated_at) "
            "VALUES (?, ?, 'deep_report_single', 990, 'mock', 'paid', 'SH-TEST', ?, ?)",
            (database.new_id("order"), user_id, timestamp, timestamp),
        )
        conn.execute(
            "INSERT INTO entitlements (id, user_id, entitlement_type, starts_at, status, created_at, updated_at) "
            "VALUES (?, ?, 'deep_report', ?, 'active', ?, ?)",
            (database.new_id("entitlement"), user_id, timestamp, timestamp, timestamp),
        )
        conn.commit()

    with database.get_connection() as conn:
        assert privacy._delete_table_rows(conn, "orders", user_id, "deleted_test") == 1
        assert privacy._delete_table_rows(conn, "entitlements", user_id, "deleted_test") == 1
        conn.commit()
        order = conn.execute("SELECT user_id FROM orders WHERE out_trade_no = 'SH-TEST'").fetchone()
        entitlements = conn.execute("SELECT COUNT(*) AS count FROM entitlements").fetchone()["count"]

    assert order["user_id"] == "deleted_test"
    assert entitlements == 0


def test_expired_created_orders_are_closed(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path, enabled=True)
    service = _patch_skus(monkeypatch)
    client = app.test_client()
    _, headers = _register(client, "commerce-expired")

    created = client.post(
        "/api/commerce/orders",
        headers=headers,
        json={"sku_id": "deep_report_single", "platform": "android"},
    )
    order_id = created.get_json()["data"]["order_id"]

    future = (datetime.now(timezone.utc) + timedelta(minutes=31)).isoformat()
    assert service.close_expired_orders(now=future) == 1

    with service.get_connection() as conn:
        row = conn.execute("SELECT status FROM orders WHERE id = ?", (order_id,)).fetchone()
    assert row["status"] == "closed"
    assert client.post("/api/commerce/mock/pay", headers=headers, json={"order_id": order_id}).status_code == 409


def test_commerce_rejects_unknown_sku_and_production_provider(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path, enabled=True)
    _patch_skus(monkeypatch)
    client = app.test_client()
    _, headers = _register(client, "commerce-invalid")

    missing = client.post(
        "/api/commerce/orders",
        headers=headers,
        json={"sku_id": "not_exists", "platform": "android"},
    )
    assert missing.status_code == 400
    assert missing.get_json()["error"]["code"] == "sku_not_available"

    provider = importlib.import_module("services.payment_provider")
    with pytest.raises(RuntimeError):
        provider.get_provider("production")
