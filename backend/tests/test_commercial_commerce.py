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
    user_id, headers = _register(client, "commerce-off")
    path = "/api/commerce/admin/orders"
    assert client.get(path).status_code == 401
    assert client.get(path, headers=headers).status_code == 403
    database = importlib.import_module("database")
    with database.get_connection() as conn:
        conn.execute("UPDATE users SET role = 'admin' WHERE id = ?", (user_id,))
        conn.commit()
    assert client.get(path + "?status=invalid&offset=-1", headers=headers).get_json()["data"] == {
        "enabled": False, "orders": [], "items": [], "count": 0, "total": 0, "counts": {},
    }
    assert client.get("/api/commerce/orders/off", headers=headers).status_code == 404
    assert client.get("/api/commerce/entitlements/me", headers=headers).status_code == 404
    assert client.post("/api/commerce/orders/off/refund", headers=headers).status_code == 404

    assert client.get("/api/commerce/skus", headers=headers).status_code == 404
    assert client.post("/api/commerce/orders", headers=headers, json={"sku_id": "x"}).status_code == 404


def test_course_details_hide_paid_sections_until_entitlement(tmp_path):
    app = _fresh_app(tmp_path, enabled=True)
    client = app.test_client()
    user_id, headers = _register(client, "course-access")
    database = importlib.import_module("database")
    path = "/api/courses/understand_child_emotion"

    sections = client.get(path).get_json()["data"]["course"]["sections"]
    assert sections[0]["body"]
    assert set(sections[1]) == {"title", "free_preview"}

    timestamp = database.now_iso()
    with database.get_connection() as conn:
        conn.execute(
            "INSERT INTO entitlements (id, user_id, entitlement_type, starts_at, status, created_at, updated_at) "
            "VALUES ('course-access', ?, 'full_courses', ?, 'active', ?, ?)",
            (user_id, timestamp, timestamp, timestamp),
        )
        conn.commit()
    sections = client.get(path, headers=headers).get_json()["data"]["course"]["sections"]
    assert sections[1]["body"] and sections[1]["video"]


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
        if reason == "合成失败":
            raise RuntimeError("channel unavailable")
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

    refund_path = f"/api/commerce/orders/{order_id}/refund"
    assert client.post(refund_path, headers=headers, json={"reason": "合成失败"}).status_code == 503
    assert client.get(f"/api/commerce/orders/{order_id}", headers=headers).get_json()["data"]["order"]["status"] == "delivered"
    refunded = client.post(
        refund_path,
        headers=headers,
        json={"reason": "合成测试退款"},
    )

    assert refunded.status_code == 200
    assert refunded.get_json()["data"]["refund_state"] == "completed"
    assert refunded.get_json()["data"]["entitlements_revoked"] is True
    assert refunded.get_json()["data"]["order"]["status"] == "refunded"
    assert [item["status"] for item in refunded.get_json()["data"]["entitlements"]] == ["revoked"]
    assert called == {"order_id": order_id, "reason": "合成测试退款"}
    assert client.post(refund_path, headers=headers, json={"reason": "重复提交"}).status_code == 200
    assert called["reason"] == "合成测试退款"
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

    second = client.post(
        "/api/commerce/orders",
        headers=headers,
        json={"sku_id": "deep_report_single", "platform": "android"},
    ).get_json()["data"]["order_id"]
    expired_at = (datetime.now(timezone.utc) - timedelta(minutes=31)).isoformat()
    with service.get_connection() as conn:
        conn.execute("UPDATE orders SET created_at = ? WHERE id = ?", (expired_at, second))
        conn.commit()
    result = client.get(f"/api/commerce/orders/{second}", headers=headers)
    assert result.get_json()["data"]["order"]["status"] == "closed"
    assert client.post("/api/commerce/mock/pay", headers=headers, json={"order_id": second}).status_code == 409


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


def test_commerce_platform_aliases_student_safeguard_and_admin_orders(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path, enabled=True)
    service = importlib.import_module("services.commerce_service")
    pc_sku = {**FAKE_SKU, "id": "pc_only_sku", "platforms": ["pc"]}
    monkeypatch.setattr(service, "load_skus", lambda include_off_sale=False: [FAKE_SKU, pc_sku])
    client = app.test_client()
    parent_id, parent_headers = _register(client, "commerce-parent-admin")

    # devtools/windows/mac 映射为 pc：不支持 pc 的 sku 报错“这台设备暂不支持购买。”，支持 pc 的 sku 正常建单且记录为 pc
    devtools_blocked = client.post(
        "/api/commerce/orders",
        headers=parent_headers,
        json={"sku_id": "deep_report_single", "platform": "devtools"},
    )
    assert devtools_blocked.status_code == 400
    assert devtools_blocked.get_json()["error"]["code"] == "platform_not_supported"

    devtools_ok = client.post(
        "/api/commerce/orders",
        headers=parent_headers,
        json={"sku_id": "pc_only_sku", "platform": "devtools"},
    )
    assert devtools_ok.status_code == 201
    order_id = devtools_ok.get_json()["data"]["order_id"]

    # 未完成未成年人保护校验的学生不能下单
    student_reg = client.post(
        "/api/auth/register",
        json={"username": "commerce-student", "password": "password123", "role": "student"},
    ).get_json()["data"]
    student_headers = {"Authorization": f"Bearer {student_reg['token']}"}
    student_blocked = client.post(
        "/api/commerce/orders",
        headers=student_headers,
        json={"sku_id": "deep_report_single", "platform": "android"},
    )
    assert student_blocked.status_code == 403
    assert student_blocked.get_json()["error"]["code"] == "age_verification_required"

    # 管理端订单列表：非 admin 403，legacy admin token 401，具名 admin 200
    assert client.get("/api/commerce/admin/orders", headers=parent_headers).status_code == 403
    assert client.get("/api/commerce/admin/orders", headers={"X-Admin-Token": "safehome-local-admin-token"}).status_code == 401
    database = importlib.import_module("database")
    with database.get_connection() as conn:
        conn.execute("UPDATE users SET role = 'admin' WHERE id = ?", (parent_id,))
        conn.commit()
    admin_list = client.get("/api/commerce/admin/orders?status=created", headers=parent_headers)
    assert admin_list.status_code == 200
    items = admin_list.get_json()["data"]["items"]
    assert any(item["id"] == order_id and item["platform"] == "pc" for item in items)


def test_admin_order_projection_search_and_paging(tmp_path):
    app = _fresh_app(tmp_path)
    client = app.test_client()
    user_id, headers = _register(client, "commerce-list")
    database = importlib.import_module("database")
    timestamp = database.now_iso()
    with database.get_connection() as conn:
        conn.execute("UPDATE users SET role = 'admin' WHERE id = ?", (user_id,))
        for i, status in enumerate(("pending_prepay", "prepay_failed", "pending_prepay")):
            conn.execute(
                "INSERT INTO orders (id, user_id, sku_id, amount_fen, currency, provider, payment_channel, "
                "platform, status, out_trade_no, provider_txn_id, prepay_id, client_idempotency_key, "
                "sku_snapshot_json, created_at, updated_at) "
                "VALUES (?, ?, 'test_sku', 990, 'CNY', 'mock', 'mock', 'android', ?, ?, ?, ?, ?, ?, ?, ?)",
                (f"page-{i}", user_id, status, f"trade-{i}", "private-txn", "private-prepay",
                 f"private-key-{i}", '{"note":"private-raw"}', timestamp, timestamp),
            )
        conn.commit()
        audit_before = conn.execute("SELECT COUNT(*) FROM audit_logs").fetchone()[0]

    path = "/api/commerce/admin/orders"

    def page(**params):
        response = client.get(path, headers=headers, query_string=params)
        assert response.status_code == 200
        assert b"private-" not in response.data and user_id.encode() not in response.data
        result = response.get_json()["data"]
        assert result["orders"] == result["items"]
        return result

    first = page(q="page-", status="pending_prepay", limit=1)
    assert (first["total"], first["count"], first["offset"], first["limit"]) == (2, 1, 0, 1)
    item = first["items"][0]
    assert item["id"] == "page-2"
    assert item["payment_channel"] == "mock"
    assert item["reconcile_status"] == item["refund_status"] == "none"
    assert not set(item).intersection({
        "prepay_id", "client_idempotency_key", "idempotency_key", "provider_txn_id", "user_id",
        "out_trade_no", "sku_snapshot_json", "raw_payload", "provider_refund_id", "reason",
    })
    second = page(status="pending_prepay", offset=1, limit=1)
    assert second["items"][0]["id"] == "page-0" and second["offset"] == 1
    empty = page(status="pending_prepay", offset=2)
    assert empty["total"] == 2 and empty["items"] == []
    assert page(q="trade-1", status="prepay_failed")["items"][0]["id"] == "page-1"
    assert page(q="trade-1", status="pending_prepay")["total"] == 0
    assert page(q="test_sku", limit=500)["limit"] == 200
    assert page(q="%")["total"] == 0
    for params in ({"status": "bad"}, {"offset": -1}, {"limit": "x"}, {"q": "a" * 192}):
        assert client.get(path, headers=headers, query_string=params).status_code == 400
    with database.get_connection() as conn:
        assert conn.execute("SELECT COUNT(*) FROM audit_logs").fetchone()[0] == audit_before
