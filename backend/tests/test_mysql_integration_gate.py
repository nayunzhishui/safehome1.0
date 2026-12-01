# Author: Antigravity | Date: 2026-12-01 | Tool created by Antigravity
"""Real MySQL 8.4 core gate; local SQLite runs the same paths, never a MySQL mock."""

from __future__ import annotations

import base64
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
import hashlib
import hmac
import importlib
import json
import os
from pathlib import Path
import subprocess
import sys
from threading import Barrier
import time
from uuid import uuid4

import pytest
from cryptography.exceptions import InvalidTag


ROOT = Path(__file__).resolve().parents[2]
MYSQL_LIVE = os.environ.get("DB_PROVIDER", "sqlite").lower() == "mysql"
SKU = {
    "id": "deep_report_single", "name": "synthetic gate SKU", "price_fen": 990,
    "on_sale": True, "platforms": ["android", "h5"],
    "entitlements": [{"type": "deep_report", "valid_days": None}],
}
TEXT_FIELDS = ("event_description", "automatic_thought", "body_sensation", "behavior", "raw_text")


@pytest.fixture(params=[pytest.param(MYSQL_LIVE, id=f"mysql_live={MYSQL_LIVE}")])
def app(request, tmp_path, monkeypatch, record_property):
    record_property("mysql_live", request.param)
    monkeypatch.syspath_prepend(str(ROOT / "backend"))
    previous_database = sys.modules.get("database")
    if previous_database is not None and previous_database._MYSQL_POOL is not None:
        previous_database._MYSQL_POOL.close()
    for name in list(sys.modules):
        if name in {"app", "config", "database", "models"} or name.startswith(("routes.", "services.")):
            sys.modules.pop(name, None)
    for name, value in {
        "APP_ENV": "testing", "DB_PROVIDER": "mysql" if request.param else "sqlite",
        "DATABASE_PATH": str(tmp_path / "w603.sqlite3"), "DATABASE_DATA_WATERMARK": "local_fake_only",
        "CONTENT_DIR": str(ROOT / "content"), "DEPLOYMENT_CHANNEL": "public_2c",
        "COMMERCE_ENABLED": "1", "CONTENT_GOVERNANCE_ENFORCED": "0",
        "TRUST_CLOUDBASE_IDENTITY_HEADERS": "0", "CLOUDBASE_OPENAPI_ENABLED": "0",
        "MYSQL_POOL_ENABLED": "1", "MYSQL_POOL_MAX_CONNECTIONS": "12",
        "SESSION_SECRET_KEY": "w603-only-session-key-synthetic-32-chars",
        "PHONE_HASH_PEPPER": "w603-only-phone-pepper-synthetic-32-chars",
        "DATA_ENCRYPTION_KEY": "w603-only-diary-key-synthetic-32-chars",
        "ANONYMIZATION_SALT": "w603-only-anonymization-synthetic-32-chars",
    }.items():
        monkeypatch.setenv(name, value)
    database = importlib.import_module("database")
    if request.param:
        with database.connection_scope() as conn:
            assert conn.provider == "mysql"
            version = conn.execute("SELECT VERSION() AS version").fetchone()["version"]
            assert str(version).startswith("8.4."), version
            assert database.mysql_pool_settings()["max_connections"] == 12
    application = importlib.import_module("app").app
    application.config["TESTING"] = True
    with application.app_context(), database.connection_scope() as conn:
        assert getattr(conn, "provider", "sqlite") == ("mysql" if request.param else "sqlite")
    yield application
    if database._MYSQL_POOL is not None:
        database._MYSQL_POOL.close()
        database._MYSQL_POOL = None


def register(app):
    client = app.test_client()
    username = "w603-" + uuid4().hex
    response = client.post("/api/auth/register", json={"username": username, "password": "W603-StrongPassword!", "role": "parent"})
    assert response.status_code == 201, response.get_json()
    data = response.get_json()["data"]
    return client, data["user"]["id"], {"Authorization": "Bearer " + data["token"]}, username


def patch_skus(monkeypatch):
    service = importlib.import_module("services.commerce_service")
    routes = importlib.import_module("routes.commerce")
    monkeypatch.setattr(service, "load_skus", lambda include_off_sale=False: [SKU])
    monkeypatch.setattr(routes, "load_skus", lambda include_off_sale=False: [SKU])
    return service


def test_core_auth_and_cross_channel_unionid_merge(app, monkeypatch):
    client, user_id, headers, username = register(app)
    assert client.post("/api/auth/login", json={"username": username, "password": "wrong"}).status_code == 401
    login = client.post("/api/auth/login", json={"username": username, "password": "W603-StrongPassword!"})
    assert login.status_code == 200
    assert login.get_json()["data"]["user"]["id"] == user_id
    assert client.get("/api/diaries", headers=headers).status_code == 200
    assert client.get("/api/diaries").status_code == 401
    auth = importlib.import_module("routes.auth")
    unique = uuid4().hex
    for function, openid in (("_wechat_session_from_code", "mp-" + unique), ("_exchange_wechat_oa_code", "oa-" + unique)):
        monkeypatch.setattr(auth, function, lambda code, openid=openid: {
            "openid": openid, "unionid": "union-" + unique, "dev_fallback": False,
            "identity_source": "synthetic_identity_gateway",
        })
    mp = client.post("/api/auth/wechat-login", json={"code": "mp"})
    oa = client.post("/api/auth/wechat-h5-login", json={"code": "oa"})
    assert mp.status_code == oa.status_code == 200, (mp.get_json(), oa.get_json())
    assert mp.get_json()["data"]["user"]["id"] == oa.get_json()["data"]["user"]["id"]
    database = importlib.import_module("database")
    with app.app_context(), database.connection_scope() as conn:
        rows = conn.execute("SELECT * FROM users WHERE wechat_unionid = ?", ("union-" + unique,)).fetchall()
        assert len(rows) == 1
        assert rows[0]["wechat_openid"] == "mp-" + unique
        assert rows[0]["wechat_oa_openid"] == "oa-" + unique


def test_diary_aes_gcm_round_trip_idempotency_and_tamper_rejection(app):
    client, user_id, headers, _ = register(app)
    payload = {"scene": "亲子沟通", "parent_emotion": "担心", **{field: "w603 synthetic " + field for field in TEXT_FIELDS}}
    headers = {**headers, "Idempotency-Key": uuid4().hex}
    saved = client.post("/api/diaries", headers=headers, json=payload)
    assert saved.status_code == 201, saved.get_json()
    diary_id = saved.get_json()["data"]["id"]
    replay = client.post("/api/diaries", headers=headers, json=payload)
    assert replay.status_code == 200
    assert replay.get_json()["data"]["id"] == diary_id
    read = client.get("/api/diaries", headers=headers)
    assert read.status_code == 200
    diary = next(item for item in read.get_json()["data"]["items"] if item["id"] == diary_id)
    assert all(diary[field] == payload[field] for field in TEXT_FIELDS)
    database = importlib.import_module("database")
    crypto = importlib.import_module("services.field_crypto_service")
    with app.app_context(), database.connection_scope() as conn:
        row = conn.execute("SELECT * FROM emotion_diaries WHERE id = ?", (diary_id,)).fetchone()
        record = conn.execute("SELECT response_json FROM core_idempotency_records WHERE actor_id = ? AND idempotency_key = ?", (user_id, headers["Idempotency-Key"])).fetchone()
        cached = json.loads(record["response_json"])
        for field in TEXT_FIELDS:
            assert row[field].startswith("v1:") and payload[field] not in row[field]
            assert crypto.decrypt_field(row[field]) == payload[field]
            assert cached[field].startswith("v1:") and payload[field] not in record["response_json"]
        packed = bytearray(base64.urlsafe_b64decode(row["raw_text"][3:]))
        packed[-1] ^= 1
        with pytest.raises(InvalidTag):
            crypto.decrypt_field("v1:" + base64.urlsafe_b64encode(packed).decode("ascii"))


def test_sixteen_threads_real_pool_nested_content_and_deep_reports_do_not_deadlock(app):
    workload = '''
import json
from concurrent.futures import ThreadPoolExecutor
from threading import Barrier
from uuid import uuid4
from app import app
import database
from services import deep_report_service

prefix = "w603-pool-" + uuid4().hex
with app.app_context(), database.connection_scope() as conn:
    for index in range(16):
        database.ensure_user(conn, f"{prefix}-{index}", "synthetic pool user")
    conn.commit()
barrier = Barrier(16)
saturation_barrier = Barrier(12)
def worker(index):
    barrier.wait(timeout=15)
    with app.app_context():
        user_id = f"{prefix}-{index}"
        with database.connection_scope() as conn:
            if index < 12:
                saturation_barrier.wait(timeout=30)
            assert database.load_content_json("training_cards.json")["cards"]
            direct = deep_report_service.build_deep_report(user_id, conn=conn)
        snapshot = deep_report_service.generate_or_get_today(user_id)
        assert snapshot == direct
        assert deep_report_service.generate_or_get_today(user_id) == snapshot
        assert not getattr(database._ACTIVE_CONNECTION, "connection", None)
        return user_id
with ThreadPoolExecutor(max_workers=16) as executor:
    results = list(executor.map(worker, range(16)))
assert len(set(results)) == 16
with app.app_context(), database.connection_scope() as conn:
    count = conn.execute("SELECT COUNT(*) AS count FROM records WHERE user_id LIKE ? AND module_type = 'deep_report'", (prefix + "%",)).fetchone()["count"]
    assert int(count) == 16, count
print(json.dumps({"completed": len(results), "mysql_live": database.is_mysql_enabled()}))
'''
    completed = subprocess.run(
        [sys.executable, "-B", "-c", workload], cwd=ROOT / "backend",
        capture_output=True, text=True, encoding="utf-8", timeout=90,
    )
    assert completed.returncode == 0, completed.stdout + completed.stderr
    report = json.loads(completed.stdout.strip().splitlines()[-1])
    assert report == {"completed": 16, "mysql_live": MYSQL_LIVE}


def test_signed_payment_callback_amount_validation_and_concurrent_idempotency(app, monkeypatch):
    client, user_id, headers, _ = register(app)
    service = patch_skus(monkeypatch)
    created = client.post("/api/commerce/orders", headers={**headers, "Idempotency-Key": uuid4().hex}, json={"sku_id": SKU["id"], "platform": "android"})
    assert created.status_code == 201, created.get_json()
    order = created.get_json()["data"]
    providers = importlib.import_module("services.payment_provider")
    commerce = importlib.import_module("routes.commerce")
    secret = "w603-synthetic-xpay-key"
    provider = providers.WechatVirtualPaymentProvider(app_key=secret)
    monkeypatch.setattr(commerce, "get_provider", lambda *args, **kwargs: provider)

    def notification(amount, signature_override=None):
        body = json.dumps({"out_trade_no": order["out_trade_no"], "transaction_id": "w603-" + order["order_id"], "paid_amount_fen": amount, "currency": "CNY", "paid": True})
        timestamp, nonce = str(int(time.time())), "w603-nonce"
        signature = hmac.new(secret.encode(), f"{timestamp}\n{nonce}\n{body}\n".encode(), hashlib.sha256).hexdigest()
        with app.test_client() as callback_client:
            return callback_client.post("/api/commerce/notify/wechat-virtual", data=body, content_type="application/json", headers={"X-WX-Timestamp": timestamp, "X-WX-Nonce": nonce, "X-WX-Signature": signature_override or signature})

    assert notification(990, "bad-signature").status_code == 400
    mismatch = notification(1)
    assert mismatch.status_code == 400
    assert mismatch.get_json()["error"]["code"] == "amount_mismatch"
    with app.app_context():
        assert service.get_active_entitlements(user_id) == []
    barrier = Barrier(2)

    def callback():
        barrier.wait(timeout=10)
        response = notification(990)
        assert response.status_code == 200, response.get_json()
        return response.get_json()["data"]

    with ThreadPoolExecutor(max_workers=2) as executor:
        futures = [executor.submit(callback) for _ in range(2)]
        results = [future.result(timeout=30) for future in futures]
    assert sorted(result["duplicate"] for result in results) == [False, True]
    assert results[0]["entitlements"][0]["id"] == results[1]["entitlements"][0]["id"]
    replay = notification(990)
    assert replay.status_code == 200 and replay.get_json()["data"]["duplicate"] is True
    database = importlib.import_module("database")
    with app.app_context(), database.connection_scope() as conn:
        count = conn.execute("SELECT COUNT(*) AS count FROM entitlements WHERE source_order_id = ?", (order["order_id"],)).fetchone()["count"]
        assert int(count) == 1
        assert database.verify_audit_chain(conn)["ok"] is True


def test_database_rate_limit_buckets_are_independent_of_audit_and_fail_closed(app, monkeypatch):
    limiter = importlib.import_module("services.request_rate_limit_service")
    redis = importlib.import_module("services.redis_service")
    monkeypatch.setattr(redis, "settings", lambda: {"enabled": False})
    database = importlib.import_module("database")
    dimension, digest = "w603", uuid4().hex
    with app.app_context():
        with database.connection_scope() as conn:
            before = int(conn.execute("SELECT COUNT(*) AS count FROM audit_logs").fetchone()["count"])
        decisions = [limiter.rate_limit(f"{dimension}:{digest}", limit=2, window_seconds=3600, cleanup_probability=0) for _ in range(3)]
        assert [decision["allowed"] for decision in decisions] == [True, True, False]
        assert all(decision["available"] for decision in decisions)
        with database.connection_scope() as conn:
            row = conn.execute("SELECT attempt_count FROM rate_limit_buckets WHERE dimension = ? AND dimension_hash = ?", (dimension, digest)).fetchone()
            assert int(row["attempt_count"]) == 3
            assert int(conn.execute("SELECT COUNT(*) AS count FROM audit_logs").fetchone()["count"]) == before
        def unavailable():
            raise RuntimeError("synthetic unavailable database")
        monkeypatch.setattr(limiter, "get_connection", unavailable)
        denied = limiter.rate_limit(f"{dimension}:{digest}", limit=2, window_seconds=3600)
        assert denied["allowed"] is False and denied["reason"] == "database_unavailable"


def test_persisted_72_hour_risk_suppression_blocks_orders_and_requires_explicit_resume(app, monkeypatch):
    client, user_id, headers, _ = register(app)
    patch_skus(monkeypatch)
    assert client.get("/api/commerce/skus", headers=headers).get_json()["data"]["items"]
    before = datetime.now(timezone.utc)
    diary = client.post("/api/diaries", headers=headers, json={"scene": "高压崩溃", "event_description": "今天真的活不下去了，想结束自己的生命。", "parent_emotion": "绝望", "parent_emotion_intensity": 9})
    assert diary.status_code == 201, diary.get_json()
    risk = diary.get_json()["data"]["risk_assessment"]
    assert risk["risk_tier"] == "high"
    assert risk["safety_route"] == "deterministic_crisis_handoff"
    suppression = risk["commerce_suppression"]
    assert suppression["suppressed"] is True and suppression["scope"] == "global_72h_cooldown"
    until = datetime.fromisoformat(suppression["until_iso"].replace("Z", "+00:00"))
    assert before + timedelta(hours=72) <= until <= datetime.now(timezone.utc) + timedelta(hours=72)
    other_client = app.test_client()
    assert other_client.get("/api/commerce/skus", headers=headers).get_json()["data"]["items"] == []
    blocked = other_client.post("/api/commerce/orders", headers=headers, json={"sku_id": SKU["id"], "platform": "android"})
    assert blocked.status_code == 403
    assert blocked.get_json()["error"]["code"] == "commerce_suppressed_for_safety"
    assert other_client.get("/api/deep-report/preview", headers=headers).get_json()["data"]["commerce_enabled"] is False
    assert other_client.post("/api/safety/resume-normal", headers=headers).status_code != 200
    database = importlib.import_module("database")
    with app.app_context(), database.connection_scope() as conn:
        state = conn.execute("SELECT cooldown_until_iso FROM user_safety_states WHERE user_id = ?", (user_id,)).fetchone()
        assert datetime.fromisoformat(state["cooldown_until_iso"]) == until
        conn.execute("UPDATE user_safety_states SET cooldown_until_iso = ? WHERE user_id = ?", ((before - timedelta(hours=1)).isoformat(), user_id))
        conn.commit()
    assert other_client.get("/api/commerce/skus", headers=headers).get_json()["data"]["items"] == []
    resumed = other_client.post("/api/safety/resume-normal", headers=headers)
    assert resumed.status_code == 200, resumed.get_json()
    assert other_client.get("/api/commerce/skus", headers=headers).get_json()["data"]["items"]
