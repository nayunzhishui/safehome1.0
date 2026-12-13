# Author: Antigravity | Date: 2026-12-01 | Tool created by Antigravity
"""W3-02 tests: out-of-band RPC payment/refund state machine, WeChat V3 JSAPI security,
concurrency deduplication, late-paid reconciliation, refund retry idempotency, zero-write GET,
SKU decision-3 invariants, and migration 2026_12_01_084.
"""

from __future__ import annotations

import base64
import importlib
import json
import sys
import threading
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path

import pytest
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import padding, rsa
from cryptography.hazmat.primitives.ciphers.aead import AESGCM


PROJECT_ROOT = Path(__file__).resolve().parents[2]
BACKEND_ROOT = PROJECT_ROOT / "backend"
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))


TEST_SKUS = [
    {
        "id": "deep_report_single",
        "name": "个人养育压力模式图谱",
        "price_fen": 990,
        "on_sale": True,
        "platforms": ["h5", "android"],
        "entitlements": [{"type": "deep_report", "valid_days": None}],
    },
    {
        "id": "four_week_plan",
        "name": "松动完美专题工具包",
        "price_fen": 4900,
        "on_sale": True,
        "platforms": ["h5", "android"],
        "entitlements": [
            {"type": "four_week_plan", "valid_days": None},
            {"type": "deep_report", "valid_days": None},
        ],
    },
]


def _fresh_app(tmp_path, monkeypatch, *, app_env="development", extra_env=None):
    for name in list(sys.modules):
        if name in {"app", "config", "database", "models"} or name.startswith(("routes.", "services.")):
            sys.modules.pop(name, None)
    effective_env = "validation" if app_env == "production" else app_env
    monkeypatch.setenv("APP_ENV", effective_env)
    monkeypatch.setenv("DB_PROVIDER", "sqlite")
    monkeypatch.setenv(
        "DATABASE_DATA_WATERMARK",
        "synthetic_validation_only" if effective_env == "validation" else "local_fake_only",
    )
    monkeypatch.setenv("DATABASE_PATH", str(tmp_path / f"w3_02_{app_env}.sqlite3"))
    monkeypatch.setenv("CONTENT_DIR", str(PROJECT_ROOT / "content"))
    monkeypatch.setenv("COMMERCE_ENABLED", "1")
    monkeypatch.setenv("SECRET_KEY", "w3-02-test-secret-key-at-least-32-chars")
    monkeypatch.setenv("ADMIN_EXPORT_TOKEN", "w3-02-test-admin-export-token")
    for key in (
        "WECHAT_PAY_MCHID",
        "WECHAT_PAY_APPID",
        "WECHAT_PAY_SERIAL_NO",
        "WECHAT_PAY_PRIVATE_KEY",
        "WECHAT_PAY_API_V3_KEY",
        "WECHAT_PAY_PLATFORM_CERT",
        "WECHAT_PAY_NOTIFY_URL",
        "WECHAT_PAY_REFUND_NOTIFY_URL",
        "WECHAT_PAY_VERIFY_HMAC_SECRET",
        "WECHAT_XPAY_OFFER_ID",
        "WECHAT_XPAY_APP_KEY",
        "WECHAT_XPAY_TOKEN",
        "WECHAT_XPAY_IOS_ENABLED",
    ):
        monkeypatch.delenv(key, raising=False)
    for key, val in (extra_env or {}).items():
        monkeypatch.setenv(key, str(val))
    app = importlib.import_module("app").app
    if app_env == "production":
        app.config["APP_ENV"] = "production"
    app.config["TESTING"] = True
    return app


def _patch_skus(monkeypatch):
    commerce_service = importlib.import_module("services.commerce_service")
    commerce_routes = importlib.import_module("routes.commerce")
    monkeypatch.setattr(commerce_service, "load_skus", lambda include_off_sale=False: TEST_SKUS)
    monkeypatch.setattr(commerce_routes, "load_skus", lambda include_off_sale=False: TEST_SKUS)
    return commerce_service


def _register(client, username: str, role: str = "parent"):
    resp = client.post(
        "/api/auth/register",
        json={"username": username, "password": "W302-StrongPassword!", "role": role},
    )
    assert resp.status_code == 201, resp.get_json()
    data = resp.get_json()["data"]
    return data["user"]["id"], {"Authorization": f"Bearer {data['token']}"}


def _make_v3_signed_webhook(
    *,
    platform_private_key,
    api_v3_key: str,
    plaintext_payload: dict,
    timestamp: int | None = None,
    nonce: str = "nonce1234567890",
    aad: str = "transaction",
) -> tuple[dict[str, str], bytes]:
    ts = str(int(timestamp if timestamp is not None else time.time()))
    aes_nonce = "123456789012"
    ciphertext = AESGCM(api_v3_key.encode("utf-8")).encrypt(
        aes_nonce.encode("utf-8"),
        json.dumps(plaintext_payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8"),
        aad.encode("utf-8"),
    )
    envelope = {
        "id": "EV-TEST-001",
        "event_type": "TRANSACTION.SUCCESS",
        "resource_type": "encrypt-resource",
        "resource": {
            "algorithm": "AEAD_AES_256_GCM",
            "ciphertext": base64.b64encode(ciphertext).decode("ascii"),
            "associated_data": aad,
            "nonce": aes_nonce,
        },
    }
    raw_body = json.dumps(envelope, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    message = f"{ts}\n{nonce}\n{raw_body.decode('utf-8')}\n".encode("utf-8")
    sig = platform_private_key.sign(message, padding.PKCS1v15(), hashes.SHA256())
    headers = {
        "Wechatpay-Timestamp": ts,
        "Wechatpay-Nonce": nonce,
        "Wechatpay-Signature": base64.b64encode(sig).decode("ascii"),
        "Content-Type": "application/json",
    }
    return headers, raw_body


def test_idempotency_key_double_click_and_already_entitled_409(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path / "idem", monkeypatch)
    _patch_skus(monkeypatch)
    database = importlib.import_module("database")
    client = app.test_client()
    user_id, headers = _register(client, "w302-idem-buyer")

    # iOS blocked when XPay iOS not enabled
    ios_resp = client.post(
        "/api/commerce/orders",
        headers=headers,
        json={"sku_id": "deep_report_single", "platform": "ios"},
    )
    assert ios_resp.status_code == 400
    assert ios_resp.get_json()["error"]["code"] == "platform_not_supported"

    # Double-click with same Idempotency-Key returns same order, single DB row
    idem_headers = {**headers, "Idempotency-Key": "click-key-001"}
    first = client.post(
        "/api/commerce/orders",
        headers=idem_headers,
        json={"sku_id": "deep_report_single", "platform": "h5"},
    )
    second = client.post(
        "/api/commerce/orders",
        headers=idem_headers,
        json={"sku_id": "deep_report_single", "platform": "h5"},
    )
    assert first.status_code == 201, first.get_json()
    assert second.status_code == 200, second.get_json()
    first_data = first.get_json()["data"]
    second_data = second.get_json()["data"]
    assert first_data["order_id"] == second_data["order_id"]
    assert second_data["idempotent_replay"] is True

    # Same Idempotency-Key reused for a different SKU -> 409 idempotency_conflict
    conflict = client.post(
        "/api/commerce/orders",
        headers=idem_headers,
        json={"sku_id": "four_week_plan", "platform": "h5"},
    )
    assert conflict.status_code == 409
    assert conflict.get_json()["error"]["code"] == "idempotency_conflict"

    with database.get_connection() as conn:
        assert conn.execute("SELECT COUNT(*) FROM orders WHERE user_id = ?", (user_id,)).fetchone()[0] == 1

    # Pay the order -> permanent buy-out entitlement (ends_at IS NULL)
    paid = client.post("/api/commerce/mock/pay", headers=headers, json={"order_id": first_data["order_id"]})
    assert paid.status_code == 200
    entitlements = paid.get_json()["data"]["entitlements"]
    assert len(entitlements) == 1
    assert entitlements[0]["entitlement_type"] == "deep_report"
    assert entitlements[0]["ends_at"] is None

    # Attempting to buy the already-owned buy-out SKU again -> 409 already_entitled
    rebuy = client.post(
        "/api/commerce/orders",
        headers={**headers, "Idempotency-Key": "click-key-002"},
        json={"sku_id": "deep_report_single", "platform": "android"},
    )
    assert rebuy.status_code == 409, rebuy.get_json()
    assert rebuy.get_json()["error"]["code"] == "already_entitled"


def test_out_of_band_rpc_no_db_or_audit_lock_held_during_create_and_refund(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path / "oob_rpc", monkeypatch)
    service = _patch_skus(monkeypatch)
    database = importlib.import_module("database")
    client = app.test_client()
    user_id, _headers = _register(client, "w302-oob-user")

    create_entered = threading.Event()
    create_release = threading.Event()
    refund_entered = threading.Event()
    refund_release = threading.Event()

    class SlowProvider:
        name = "wechat_jsapi"

        def create_payment(self, order, *, payer_openid=None):
            create_entered.set()
            assert create_release.wait(timeout=5), "create_release timed out"
            return {
                "provider": self.name,
                "payment_channel": self.name,
                "order_id": order["id"],
                "out_trade_no": order["out_trade_no"],
                "prepay_id": f"wx_prepay_{order['id']}",
            }

        def refund(self, order, out_refund_no, amount_fen, reason=""):
            refund_entered.set()
            assert refund_release.wait(timeout=5), "refund_release timed out"
            return {
                "out_trade_no": order["out_trade_no"],
                "out_refund_no": out_refund_no,
                "provider_refund_id": f"wx_rf_{out_refund_no}",
                "status": "SUCCESS",
                "refunded": True,
                "provider": self.name,
            }

    provider = SlowProvider()
    create_result: dict = {}
    create_error: list[Exception] = []

    def run_create():
        try:
            with app.app_context():
                create_result["data"] = service.create_order(
                    user_id,
                    "deep_report_single",
                    "h5",
                    provider,
                    client_idempotency_key="oob-create-1",
                    payer_openid="oa_openid_oob",
                )
        except Exception as exc:
            create_error.append(exc)

    t_create = threading.Thread(target=run_create)
    t_create.start()
    assert create_entered.wait(timeout=5)

    # WHILE create_payment RPC is blocked, concurrent DB & audit_chain_state writes succeed with 0 lock wait!
    t0 = time.monotonic()
    with database.get_connection() as conn:
        pending_row = conn.execute(
            "SELECT status, payment_channel FROM orders WHERE user_id = ? AND client_idempotency_key = ?",
            (user_id, "oob-create-1"),
        ).fetchone()
        assert pending_row is not None
        assert pending_row["status"] == "pending_prepay"
        assert pending_row["payment_channel"] == "wechat_jsapi"
        conn.execute("BEGIN IMMEDIATE")
        database.write_audit_log(conn, "concurrent_probe_during_create", user_id, "probe", "p1", {})
        conn.commit()
    elapsed_create_probe = time.monotonic() - t0
    assert elapsed_create_probe < 1.0, f"DB/audit lock held during create_payment RPC ({elapsed_create_probe:.3f}s)"

    create_release.set()
    t_create.join(timeout=5)
    assert not create_error, create_error
    order_id = create_result["data"]["order_id"]
    out_trade_no = create_result["data"]["out_trade_no"]
    assert create_result["data"]["status"] == "created"
    assert create_result["data"]["prepay_id"] == f"wx_prepay_{order_id}"

    # Complete payment, then prove out-of-band refund RPC holds 0 DB/audit locks
    with app.app_context():
        service.handle_payment_success(out_trade_no, "wx_txn_oob_1", {"ok": True}, paid_amount_fen=990)

    refund_result: dict = {}
    refund_error: list[Exception] = []

    def run_refund():
        try:
            with app.app_context():
                refund_result["data"] = service.refund_order("admin-oob", order_id, "测试退款", provider)
        except Exception as exc:
            refund_error.append(exc)

    t_refund = threading.Thread(target=run_refund)
    t_refund.start()
    assert refund_entered.wait(timeout=5)

    t1 = time.monotonic()
    with database.get_connection() as conn:
        rf_row = conn.execute("SELECT status, out_refund_no FROM refunds WHERE order_id = ?", (order_id,)).fetchone()
        assert rf_row is not None
        assert rf_row["status"] == "pending"
        conn.execute("BEGIN IMMEDIATE")
        database.write_audit_log(conn, "concurrent_probe_during_refund", user_id, "probe", "p2", {})
        conn.commit()
    elapsed_refund_probe = time.monotonic() - t1
    assert elapsed_refund_probe < 1.0, f"DB/audit lock held during refund RPC ({elapsed_refund_probe:.3f}s)"

    refund_release.set()
    t_refund.join(timeout=5)
    assert not refund_error, refund_error
    assert refund_result["data"]["order"]["status"] == "refunded"
    assert refund_result["data"]["refund"]["status"] == "succeeded"

    # Also verify prepay failure marks order prepay_failed
    class FailingProvider:
        name = "wechat_jsapi"

        def create_payment(self, order, *, payer_openid=None):
            raise RuntimeError("wechat_jsapi_upstream_error:URLError")

    with app.app_context():
        with pytest.raises(service.CommerceError) as exc_info:
            service.create_order(user_id, "deep_report_single", "h5", FailingProvider(), payer_openid="oa_1")
        assert exc_info.value.status in {502, 503}

    with database.get_connection() as conn:
        failed_row = conn.execute(
            "SELECT status FROM orders WHERE user_id = ? AND status = 'prepay_failed'",
            (user_id,),
        ).fetchone()
        assert failed_row is not None
        assert database.verify_audit_chain(conn)["ok"] is True


def test_wechat_v3_jsapi_signature_replay_decrypt_and_amount_tamper_guards(tmp_path, monkeypatch):
    platform_key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    platform_pub_pem = platform_key.public_key().public_bytes(
        encoding=serialization.Encoding.PEM,
        format=serialization.PublicFormat.SubjectPublicKeyInfo,
    ).decode("ascii")
    api_v3_key = "0123456789abcdef0123456789abcdef"  # 32 bytes

    app = _fresh_app(
        tmp_path / "v3_security",
        monkeypatch,
        extra_env={
            "WECHAT_PAY_MCHID": "1900000109",
            "WECHAT_PAY_API_V3_KEY": api_v3_key,
            "WECHAT_PAY_PLATFORM_CERT": platform_pub_pem,
        },
    )
    service = _patch_skus(monkeypatch)
    database = importlib.import_module("database")
    payment_provider = importlib.import_module("services.payment_provider")
    client = app.test_client()
    user_id, headers = _register(client, "w302-v3-buyer")

    # Production forbids mock provider; missing V3 config raises explicit error
    with pytest.raises(RuntimeError, match="mock_payment_forbidden_in_production"):
        payment_provider.get_provider("production", channel="mock")
    with pytest.raises(RuntimeError, match="wechat_jsapi_config_missing"):
        payment_provider.WechatJsapiPaymentProvider(mchid="", appid="", serial_no="", private_key="", notify_url="").create_payment(
            {"id": "o1", "out_trade_no": "SH1", "amount_fen": 990},
            payer_openid="oa1",
        )

    created = client.post(
        "/api/commerce/orders",
        headers=headers,
        json={"sku_id": "deep_report_single", "platform": "h5"},
    )
    assert created.status_code == 201
    order_id = created.get_json()["data"]["order_id"]
    out_trade_no = created.get_json()["data"]["out_trade_no"]

    valid_tx = {
        "mchid": "1900000109",
        "appid": "wx_oa_test",
        "out_trade_no": out_trade_no,
        "transaction_id": "420000202612010001",
        "trade_state": "SUCCESS",
        "amount": {"total": 990, "payer_total": 990, "currency": "CNY", "payer_currency": "CNY"},
    }

    # 1. Invalid signature -> 400 FAIL, no entitlement
    bad_headers, body = _make_v3_signed_webhook(
        platform_private_key=platform_key,
        api_v3_key=api_v3_key,
        plaintext_payload=valid_tx,
    )
    bad_headers["Wechatpay-Signature"] = base64.b64encode(b"tampered-signature").decode("ascii")
    resp_bad_sig = client.post("/api/commerce/notify/wechat-jsapi", headers=bad_headers, data=body)
    assert resp_bad_sig.status_code == 400
    assert resp_bad_sig.get_json()["code"] == "FAIL"
    assert service.get_active_entitlements(user_id) == []

    # 2. Replay expired timestamp (> 5 minutes old) -> 400 FAIL, no entitlement
    old_headers, old_body = _make_v3_signed_webhook(
        platform_private_key=platform_key,
        api_v3_key=api_v3_key,
        plaintext_payload=valid_tx,
        timestamp=int(time.time()) - 360,
    )
    resp_replay = client.post("/api/commerce/notify/wechat-jsapi", headers=old_headers, data=old_body)
    assert resp_replay.status_code == 400
    assert resp_replay.get_json()["code"] == "FAIL"
    assert service.get_active_entitlements(user_id) == []

    # 3. Tampered payer_total (1 fen != 990 fen) -> 400 FAIL, no entitlement, audit logged
    tampered_tx = {
        **valid_tx,
        "amount": {"total": 990, "payer_total": 1, "currency": "CNY", "payer_currency": "CNY"},
    }
    tamper_headers, tamper_body = _make_v3_signed_webhook(
        platform_private_key=platform_key,
        api_v3_key=api_v3_key,
        plaintext_payload=tampered_tx,
    )
    resp_tamper = client.post("/api/commerce/notify/wechat-jsapi", headers=tamper_headers, data=tamper_body)
    assert resp_tamper.status_code == 400
    assert resp_tamper.get_json()["code"] == "FAIL"
    assert service.get_active_entitlements(user_id) == []
    with database.get_connection() as conn:
        assert conn.execute(
            "SELECT COUNT(*) FROM audit_logs WHERE action = 'commerce_payment_amount_mismatch' AND target_id = ?",
            (order_id,),
        ).fetchone()[0] == 1

    # 4. trade_state != SUCCESS -> ACK 200 without granting entitlements
    unpaid_tx = {**valid_tx, "trade_state": "NOTPAY"}
    unpaid_headers, unpaid_body = _make_v3_signed_webhook(
        platform_private_key=platform_key,
        api_v3_key=api_v3_key,
        plaintext_payload=unpaid_tx,
    )
    resp_unpaid = client.post("/api/commerce/notify/wechat-jsapi", headers=unpaid_headers, data=unpaid_body)
    assert resp_unpaid.status_code == 200
    assert service.get_active_entitlements(user_id) == []

    # 5. Legitimate V3 callback -> 200 SUCCESS, delivers permanent entitlement
    ok_headers, ok_body = _make_v3_signed_webhook(
        platform_private_key=platform_key,
        api_v3_key=api_v3_key,
        plaintext_payload=valid_tx,
    )
    resp_ok = client.post("/api/commerce/notify/wechat-jsapi", headers=ok_headers, data=ok_body)
    assert resp_ok.status_code == 200, resp_ok.get_json()
    assert resp_ok.get_json() == {"code": "SUCCESS", "message": "成功"}
    active = service.get_active_entitlements(user_id)
    assert len(active) == 1
    assert active[0]["entitlement_type"] == "deep_report"
    assert active[0]["ends_at"] is None

    # 6. Refund async notification via /notify/wechat-refund updates refunds.status='succeeded'
    now = database.now_iso()
    with database.get_connection() as conn:
        conn.execute(
            "INSERT INTO refunds (id, out_refund_no, order_id, user_id, amount_fen, reason, status, operator_id, created_at, updated_at) "
            "VALUES ('rf_v3_1', 'RF-V3-NOTIFY-001', ?, ?, 990, 'test', 'pending', 'admin', ?, ?)",
            (order_id, user_id, now, now),
        )
        conn.commit()
    rf_payload = {
        "mchid": "1900000109",
        "out_trade_no": out_trade_no,
        "out_refund_no": "RF-V3-NOTIFY-001",
        "refund_id": "503000001",
        "refund_status": "SUCCESS",
        "amount": {"total": 990, "refund": 990, "payer_refund": 990},
    }
    rf_headers, rf_body = _make_v3_signed_webhook(
        platform_private_key=platform_key,
        api_v3_key=api_v3_key,
        plaintext_payload=rf_payload,
        aad="refund",
    )
    rf_resp = client.post("/api/commerce/notify/wechat-refund", headers=rf_headers, data=rf_body)
    assert rf_resp.status_code == 200, rf_resp.get_json()
    assert rf_resp.get_json() == {"code": "SUCCESS", "message": "成功"}
    with database.get_connection() as conn:
        rf_row = conn.execute("SELECT status, provider_refund_id FROM refunds WHERE out_refund_no = 'RF-V3-NOTIFY-001'").fetchone()
        ord_row = conn.execute("SELECT status FROM orders WHERE id = ?", (order_id,)).fetchone()
        assert rf_row["status"] == "succeeded"
        assert rf_row["provider_refund_id"] == "503000001"
        assert ord_row["status"] == "refunded"
    assert service.get_active_entitlements(user_id) == []


def test_concurrent_dual_payment_callbacks_single_entitlement_consistent_result(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path / "concurrent_cb", monkeypatch)
    service = _patch_skus(monkeypatch)
    database = importlib.import_module("database")
    client = app.test_client()
    user_id, headers = _register(client, "w302-race-buyer")

    created = client.post(
        "/api/commerce/orders",
        headers=headers,
        json={"sku_id": "deep_report_single", "platform": "android"},
    )
    assert created.status_code == 201
    order_id = created.get_json()["data"]["order_id"]
    out_trade_no = created.get_json()["data"]["out_trade_no"]

    barrier = threading.Barrier(2)
    results: list[dict] = []
    errors: list[Exception] = []
    lock = threading.Lock()

    def worker(idx: int):
        try:
            barrier.wait(timeout=5)
            with app.app_context():
                res = service.handle_payment_success(
                    out_trade_no,
                    f"wx_txn_race_{idx}",
                    {"provider": "wechat_jsapi"},
                    paid_amount_fen=990,
                )
            with lock:
                results.append(res)
        except Exception as exc:
            with lock:
                errors.append(exc)

    threads = [threading.Thread(target=worker, args=(i,)) for i in range(2)]
    for t in threads:
        t.start()
    for t in threads:
        t.join(timeout=10)

    assert not errors, errors
    assert len(results) == 2
    assert sorted(r["duplicate"] for r in results) == [False, True]
    for res in results:
        # Both callers receive consistent post-payment state (NEVER stale 'created' or empty entitlements!)
        assert res["order"]["status"] in {"paid", "delivered"}
        assert res["order"]["paid_at"] is not None
        assert res["order"]["paid_amount_fen"] == 990
        assert len(res["entitlements"]) == 1
        assert res["entitlements"][0]["entitlement_type"] == "deep_report"
    assert results[0]["entitlements"][0]["id"] == results[1]["entitlements"][0]["id"]

    with database.get_connection() as conn:
        assert conn.execute("SELECT COUNT(*) FROM entitlements WHERE source_order_id = ?", (order_id,)).fetchone()[0] == 1
        assert database.verify_audit_chain(conn)["ok"] is True


def test_late_paid_after_close_never_drops_order_fulfills_or_queues_refund(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path / "late_paid", monkeypatch)
    service = _patch_skus(monkeypatch)
    database = importlib.import_module("database")
    client = app.test_client()

    # Subcase A: Order closed after timeout -> real payment arrives -> auto-fulfill (late_paid_fulfilled), never 409
    user_a, headers_a = _register(client, "w302-late-a")
    order_a = client.post(
        "/api/commerce/orders",
        headers=headers_a,
        json={"sku_id": "deep_report_single", "platform": "h5"},
    ).get_json()["data"]
    with database.get_connection() as conn:
        conn.execute("UPDATE orders SET provider = 'wechat_jsapi', payment_channel = 'wechat_jsapi' WHERE id = ?", (order_a["order_id"],))
        conn.commit()

    future = (datetime.now(timezone.utc) + timedelta(minutes=35)).isoformat()
    assert service.close_expired_orders(now=future) == 1
    with database.get_connection() as conn:
        assert conn.execute("SELECT status FROM orders WHERE id = ?", (order_a["order_id"],)).fetchone()["status"] == "closed"

    with app.app_context():
        res_a = service.handle_payment_success(
            order_a["out_trade_no"],
            "wx_txn_late_a",
            {"provider": "wechat_jsapi"},
            paid_amount_fen=990,
        )
    assert res_a["order"]["status"] == "delivered"
    assert res_a["order"]["reconcile_status"] == "late_paid_fulfilled"
    assert len(res_a["entitlements"]) == 1
    assert service.has_entitlement(user_a, "deep_report") is True

    # Subcase B: User already owns entitlement via another order -> late payment on closed order queues refund (late_paid_refund_pending)
    user_b, headers_b = _register(client, "w302-late-b")
    order_b1 = client.post(
        "/api/commerce/orders",
        headers=headers_b,
        json={"sku_id": "deep_report_single", "platform": "h5"},
    ).get_json()["data"]
    assert service.close_expired_orders(now=future) == 1

    # User creates order_b2 and pays normally
    order_b2 = client.post(
        "/api/commerce/orders",
        headers=headers_b,
        json={"sku_id": "deep_report_single", "platform": "h5"},
    ).get_json()["data"]
    assert client.post("/api/commerce/mock/pay", headers=headers_b, json={"order_id": order_b2["order_id"]}).status_code == 200

    # Now delayed payment callback arrives for already-closed order_b1
    with app.app_context():
        res_b = service.handle_payment_success(
            order_b1["out_trade_no"],
            "wx_txn_late_b1",
            {"provider": "wechat_jsapi"},
            paid_amount_fen=990,
        )
    assert res_b["reconcile_status"] == "late_paid_refund_pending"
    assert res_b["order"]["reconcile_status"] == "late_paid_refund_pending"
    assert res_b["entitlements"] == []
    assert res_b["refund"]["status"] == "pending"
    queued_out_refund_no = res_b["refund"]["out_refund_no"]
    with database.get_connection() as conn:
        conn.execute("UPDATE users SET role = 'admin' WHERE id = ?", (user_a,))
        conn.commit()
    admin_path = "/api/commerce/admin/orders"
    for status in ("late_paid_pending_refund", "late_paid_refund_pending", "refund_pending"):
        pending = client.get(admin_path, headers=headers_a, query_string={"status": status}).get_json()["data"]
        assert pending["total"] == 1
        assert pending["items"][0]["id"] == order_b1["order_id"]
        assert pending["items"][0]["status"] == "closed"
        assert pending["items"][0]["refund_status"] == "refund_pending"
        assert pending["items"][0]["reconcile_status"] == "late_paid_refund_pending"

    # Executing refund_order on late_paid_refund_pending reuses the queued out_refund_no!
    seen_refund_nos = []

    class CaptureRefundProvider:
        name = "wechat_jsapi"

        def refund(self, order, out_refund_no, amount_fen, reason=""):
            seen_refund_nos.append(out_refund_no)
            return {"refunded": True, "status": "SUCCESS", "provider_refund_id": "rf_auto_1"}

    with app.app_context():
        refunded_b1 = service.refund_order("system", order_b1["order_id"], "重复扣款自动原路退", CaptureRefundProvider())
    assert seen_refund_nos == [queued_out_refund_no]
    assert refunded_b1["order"]["status"] == "refunded"
    assert refunded_b1["order"]["reconcile_status"] == "refunded"
    assert refunded_b1["refund"]["status"] == "succeeded"
    assert refunded_b1["refund_state"] == "completed"
    assert refunded_b1["entitlements_revoked"] is False
    assert client.get(admin_path + "?status=late_paid_pending_refund", headers=headers_a).get_json()["data"]["total"] == 0
    # Order B2's active entitlement remains untouched!
    assert service.has_entitlement(user_b, "deep_report") is True


def test_refund_timeout_retry_reuses_same_out_refund_no_no_double_refund(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path / "refund_retry", monkeypatch)
    service = _patch_skus(monkeypatch)
    database = importlib.import_module("database")
    client = app.test_client()
    user_id, headers = _register(client, "w302-refund-retry")

    created = client.post(
        "/api/commerce/orders",
        headers=headers,
        json={"sku_id": "deep_report_single", "platform": "android"},
    ).get_json()["data"]
    order_id = created["order_id"]
    assert client.post("/api/commerce/mock/pay", headers=headers, json={"order_id": order_id}).status_code == 200

    seen_calls: list[tuple[str, int]] = []

    class FlakyRefundProvider:
        name = "wechat_jsapi"

        def refund(self, order, out_refund_no, amount_fen, reason=""):
            seen_calls.append((out_refund_no, amount_fen))
            if len(seen_calls) == 1:
                raise TimeoutError("wechat refund response timeout")
            return {
                "out_trade_no": order["out_trade_no"],
                "out_refund_no": out_refund_no,
                "provider_refund_id": "wx_rf_retry_ok",
                "status": "SUCCESS",
                "refunded": True,
                "provider": self.name,
            }

    provider = FlakyRefundProvider()

    # 1st attempt times out -> refunds row remains pending, order stays delivered
    with app.app_context():
        with pytest.raises(TimeoutError):
            service.refund_order("admin-1", order_id, "超时重试退款", provider)
    with database.get_connection() as conn:
        rows = conn.execute("SELECT out_refund_no, status FROM refunds WHERE order_id = ?", (order_id,)).fetchall()
        assert len(rows) == 1
        assert rows[0]["status"] == "pending"
        first_out_refund_no = rows[0]["out_refund_no"]

    # 2nd attempt retries -> MUST reuse exact same out_refund_no, never double-refund!
    with app.app_context():
        done = service.refund_order("admin-1", order_id, "超时重试退款", provider)
    assert done["order"]["status"] == "refunded"
    assert done["refund"]["status"] == "succeeded"
    assert done["refund"]["out_refund_no"] == first_out_refund_no
    assert len(seen_calls) == 2
    assert seen_calls[0][0] == seen_calls[1][0] == first_out_refund_no
    assert seen_calls[0][1] == 990

    # 3rd attempt -> already refunded, does NOT call provider again!
    with app.app_context():
        again = service.refund_order("admin-1", order_id, "重复退款", provider)
    assert again["order"]["status"] == "refunded"
    assert len(seen_calls) == 2
    with database.get_connection() as conn:
        assert conn.execute("SELECT COUNT(*) FROM refunds WHERE order_id = ?", (order_id,)).fetchone()[0] == 1
    assert service.get_active_entitlements(user_id) == []


def test_admin_orders_get_zero_writes_skus_policy_and_migration_084(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path / "admin_sku_mig", monkeypatch)
    service = _patch_skus(monkeypatch)
    database = importlib.import_module("database")
    migration = importlib.import_module("services.schema_migration_service")
    client = app.test_client()
    admin_id, admin_headers = _register(client, "w302-admin")

    created = client.post(
        "/api/commerce/orders",
        headers=admin_headers,
        json={"sku_id": "deep_report_single", "platform": "h5"},
    ).get_json()["data"]
    order_id = created["order_id"]

    expired_ts = (datetime.now(timezone.utc) - timedelta(minutes=45)).isoformat()
    with database.get_connection() as conn:
        conn.execute("UPDATE users SET role = 'admin' WHERE id = ?", (admin_id,))
        conn.execute(
            "UPDATE orders SET provider = 'wechat_jsapi', payment_channel = 'wechat_jsapi', "
            "created_at = ?, expires_at = ? WHERE id = ?",
            (expired_ts, expired_ts, order_id),
        )
        conn.commit()
        audit_before = conn.execute("SELECT COUNT(*) FROM audit_logs").fetchone()[0]

    # GET /api/commerce/admin/orders MUST perform ZERO writes (does not implicitly close expired order!)
    resp = client.get("/api/commerce/admin/orders", headers=admin_headers)
    assert resp.status_code == 200
    items = resp.get_json()["data"]["items"]
    target = next(item for item in items if item["id"] == order_id)
    assert target["status"] == "created"
    with database.get_connection() as conn:
        assert conn.execute("SELECT status FROM orders WHERE id = ?", (order_id,)).fetchone()["status"] == "created"
        assert conn.execute("SELECT COUNT(*) FROM audit_logs").fetchone()[0] == audit_before

    # Explicit close_expired_orders closes non-mock channel order too
    assert service.close_expired_orders() == 1
    with database.get_connection() as conn:
        assert conn.execute("SELECT status FROM orders WHERE id = ?", (order_id,)).fetchone()["status"] == "closed"

    # Verify content/commerce_skus.json strictly obeys Decision 3 + DEF-14/15/16
    skus_payload = json.loads((PROJECT_ROOT / "content" / "commerce_skus.json").read_text(encoding="utf-8"))
    skus_by_id = {sku["id"]: sku for sku in skus_payload["skus"]}
    for sku in skus_payload["skus"]:
        assert sku["price_fen"] is None
        assert sku["on_sale"] is False
        assert sku["platforms"] == ["h5", "android"]
        assert all(ent.get("type") != "full_courses" for ent in sku["entitlements"])
        assert all(ent.get("valid_days") is None for ent in sku["entitlements"])
    assert skus_by_id["deep_report_single"]["name"] == "个人养育压力模式图谱"
    assert skus_by_id["deep_report_single"]["suggested_price_range_fen"] == [990, 2990]
    assert skus_by_id["four_week_plan"]["name"] == "松动完美专题工具包"
    assert skus_by_id["four_week_plan"]["suggested_price_range_fen"] == [4900, 9900]
    assert [e["type"] for e in skus_by_id["four_week_plan"]["entitlements"]] == ["four_week_plan", "deep_report"]
    assert skus_payload["always_free_pages"] == [
        "pages/emergency-guide/index",
        "pages/emergency-resources/index",
    ]
    assert "pages/supervision/index" not in skus_payload["always_free_pages"]

    # Verify migration 2026_12_01_084 idempotency and unique indexes
    with database.get_connection() as conn:
        migration._apply_2026_12_01_084(conn)
        migration._apply_2026_12_01_084(conn)
        order_indexes = {row["name"] for row in conn.execute("PRAGMA index_list('orders')").fetchall()}
        ent_indexes = {row["name"] for row in conn.execute("PRAGMA index_list('entitlements')").fetchall()}
        refund_indexes = {row["name"] for row in conn.execute("PRAGMA index_list('refunds')").fetchall()}
        assert "uq_orders_user_idempotency" in order_indexes
        assert "uq_entitlements_order_type" in ent_indexes
        assert "uq_refunds_out_refund_no" in refund_indexes
        assert {"client_idempotency_key", "source_order_id", "out_refund_no", "order_id"} <= database.MYSQL_VARCHAR_COLUMNS


def test_refund_pending_then_confirmed_reports_actual_order_and_entitlements(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path, monkeypatch)
    service = _patch_skus(monkeypatch)
    database = importlib.import_module("database")
    client = app.test_client()
    uid, headers = _register(client, "w302-refund-pending")
    created = client.post(
        "/api/commerce/orders", headers=headers, json={"sku_id": "deep_report_single", "platform": "h5"},
    ).get_json()["data"]
    order_id = created["order_id"]
    assert client.post("/api/commerce/mock/pay", headers=headers, json={"order_id": order_id}).status_code == 200
    with database.get_connection() as conn:
        conn.execute("UPDATE users SET role = 'admin' WHERE id = ?", (uid,))
        conn.commit()

    calls = []

    def processing(self, order, out_refund_no, amount_fen, reason=""):
        calls.append(out_refund_no)
        return {"status": "PROCESSING", "refunded": False, "provider_refund_id": "mock-processing"}

    provider = importlib.import_module("services.payment_provider")
    monkeypatch.setattr(provider.MockPaymentProvider, "refund", processing)
    path = f"/api/commerce/orders/{order_id}/refund"
    pending = client.post(path, headers=headers, json={"reason": "合成异步退款"}).get_json()["data"]
    assert pending["refund_state"] == "pending"
    assert pending["entitlements_revoked"] is False
    assert pending["order"]["status"] == "delivered"
    assert pending["entitlements"][0]["status"] == "active"
    assert calls == [pending["refund"]["out_refund_no"]]

    def orders(status):
        resp = client.get("/api/commerce/admin/orders", headers=headers, query_string={"status": status})
        assert resp.status_code == 200 and b"mock-processing" not in resp.data
        return resp.get_json()["data"]["items"]

    assert orders("refund_pending")[0]["refund_status"] == "refund_pending"
    assert orders("refunded") == []
    with app.app_context():
        service.handle_refund_notification(calls[0], "SUCCESS")
    completed = client.post(path, headers=headers, json={}).get_json()["data"]
    assert completed["refund_state"] == "completed"
    assert completed["entitlements_revoked"] is True
    assert completed["entitlements"][0]["status"] == "revoked"
    assert len(calls) == 1
    assert orders("refund_pending") == []
    assert orders("refunded")[0]["refund_status"] == "refunded"
