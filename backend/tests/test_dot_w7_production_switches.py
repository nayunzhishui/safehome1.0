"""Wave 7A: isolated switch checks, synthetic records, no payment or deployment calls."""

import importlib
import importlib.util
import json
import secrets
import sys
from datetime import datetime, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

import pytest

ROOT = Path(__file__).resolve().parents[2]
BACKEND = ROOT / "backend"


def _config(monkeypatch, channel, **overrides):
    monkeypatch.syspath_prepend(str(BACKEND))
    monkeypatch.setenv("APP_ENV", "production")
    monkeypatch.setenv("DEPLOYMENT_CHANNEL", channel)
    for key in (
        "STUDENT_ENTRY_ENABLED", "RESEARCH_OPERATIONS_WRITE_ENABLED",
        "CONTENT_GOVERNANCE_PUBLISH_ENABLED", "AI_QA_ENABLED", "SAFETY_SCHEDULER_ENABLED",
        "PRIVACY_TOMBSTONE_SECRET", "WECHAT_SUBSCRIBE_SEND_ENABLED",
        "PRIVACY_PRODUCTION_EXECUTION_ENABLED", "OFFLINE_PRODUCTION_REPLACEMENT_ALLOWED",
    ):
        monkeypatch.delenv(key, raising=False)
    for key, value in overrides.items():
        monkeypatch.setenv(key, value)
    spec = importlib.util.spec_from_file_location("switch_config", BACKEND / "config.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


@pytest.mark.parametrize("channel,override,expected", [
    ("public_2c", None, False), ("public_2c", "1", False),
    ("internal_admin", None, True), ("internal_admin", "0", False),
    ("contracted_2b_batch", "1", False),
])
def test_channel_switches_are_never_implicitly_granted_to_public(monkeypatch, channel, override, expected):
    overrides = {} if override is None else {
        "RESEARCH_OPERATIONS_WRITE_ENABLED": override,
        "CONTENT_GOVERNANCE_PUBLISH_ENABLED": override,
        "STUDENT_ENTRY_ENABLED": override,
    }
    module = _config(monkeypatch, channel, **overrides)
    config = module.Config
    assert config.STUDENT_ENTRY_ENABLED is (override != "0")
    assert config.RESEARCH_OPERATIONS_WRITE_ENABLED is expected
    assert config.CONTENT_GOVERNANCE_PUBLISH_ENABLED is expected
    assert not config.AI_QA_ENABLED and not config.SAFETY_SCHEDULER_ENABLED
    assert not config.OFFLINE_PRODUCTION_REPLACEMENT_ALLOWED
    assert not config.PRIVACY_PRODUCTION_EXECUTION_ENABLED and not config.WECHAT_SUBSCRIBE_SEND_ENABLED
    raw = {"APP_ENV": "production", "DEPLOYMENT_CHANNEL": channel, **overrides}
    status = module.resolve_production_switch_status(raw)
    assert status["research_operations_write_enabled"] is expected
    assert status["content_governance_publish_enabled"] is expected
    assert status["student_entry_enabled"] is config.STUDENT_ENTRY_ENABLED


def _v3_fields():
    # Only checks presence and shape; no merchant lookup or PEM file access.
    return {
        "WECHAT_PAY_MCHID": secrets.token_hex(8), "WECHAT_PAY_APPID": secrets.token_hex(9),
        "WECHAT_PAY_SERIAL_NO": secrets.token_hex(20), "WECHAT_PAY_API_V3_KEY": secrets.token_hex(16),
        "WECHAT_PAY_PRIVATE_KEY": "/run/secrets/merchant.pem",
        "WECHAT_PAY_PLATFORM_CERT": "/run/secrets/platform.pem",
        "WECHAT_PAY_NOTIFY_URL": "https://merchant.invalid/notify",
    }


def test_payment_readiness_is_static_and_never_returns_inputs(monkeypatch):
    module = _config(monkeypatch, "public_2c")
    raw = {"APP_ENV": "production", "COMMERCE_ENABLED": "1", **_v3_fields()}
    status = module.resolve_production_switch_status(raw)
    assert module.commerce_payment_ready(raw) and status["wechat_jsapi_ready"]
    assert not module.commerce_payment_ready({**raw, "COMMERCE_ENABLED": "0"})
    assert all(isinstance(v, bool) or k == "deployment_channel" for k, v in status.items())
    for key, value in raw.items():
        if key.startswith("WECHAT_"):
            assert value not in json.dumps(status)
            assert not module.commerce_payment_ready({**raw, key: "__FROM_CLOUDBASE_SECRET_STORE__"})
    assert not module.commerce_payment_ready({**raw, "WECHAT_PAY_API_V3_KEY": secrets.token_hex(12)})
    assert not module.commerce_payment_ready({**raw, "WECHAT_PAY_NOTIFY_URL": "http://merchant.invalid/"})
    assert module.commerce_payment_ready({**raw, "WECHAT_PAY_APPID": "", "WECHAT_OA_APPID": secrets.token_hex(8)})
    virtual = module.resolve_production_switch_status({
        "APP_ENV": "production", "COMMERCE_ENABLED": "1",
        "WECHAT_XPAY_OFFER_ID": secrets.token_hex(5), "WECHAT_XPAY_APP_KEY": secrets.token_hex(16),
        "WECHAT_XPAY_TOKEN": secrets.token_hex(16),
    })
    assert virtual["wechat_virtual_configured"]
    assert not virtual["wechat_virtual_ready"] and not virtual["payment_ready"]


def test_mandatory_secret_guards_remain_fail_closed(monkeypatch):
    module = _config(monkeypatch, "public_2c", SESSION_SECRET_KEY=secrets.token_hex(24))
    # Isolate these two validators from unrelated production MySQL and release approval gates.
    monkeypatch.setattr(module, "startup_profile_errors", lambda cfg: [])
    monkeypatch.setattr(module, "tls_contract_errors", lambda cfg: [])

    class LocalGuard(module.Config):
        DB_PROVIDER = "sqlite"
        DB_PROVIDER_EXPLICIT = True
        OPERATIONS_HEALTH_TOKEN = secrets.token_hex(16)
        ADMIN_EXPORT_TOKEN = secrets.token_hex(16)
        PHONE_HASH_PEPPER = secrets.token_hex(24)
        ANONYMIZATION_SALT = secrets.token_hex(24)
        DATA_ENCRYPTION_KEY = secrets.token_hex(16)
        WECHAT_TRAINING_DUE_TEMPLATE_ID = ""
        COMMERCE_ENABLED = True

    LocalGuard.validate()
    LocalGuard.WECHAT_SUBSCRIBE_SEND_ENABLED = True
    with pytest.raises(RuntimeError, match="WECHAT_TRAINING_DUE_TEMPLATE_ID"):
        LocalGuard.validate()
    LocalGuard.WECHAT_SUBSCRIBE_SEND_ENABLED = False
    LocalGuard.PRIVACY_EXECUTION_ENABLED = True
    LocalGuard.PRIVACY_RETENTION_POLICY_APPROVED = True
    LocalGuard.PRIVACY_PRODUCTION_EXECUTION_ENABLED = True
    for missing in ("", "__FROM_CLOUDBASE_SECRET_STORE_MIN_32_CHARS__", secrets.token_hex(15)):
        LocalGuard.PRIVACY_TOMBSTONE_SECRET = missing
        with pytest.raises(RuntimeError, match="墓碑"):
            LocalGuard.validate()


def test_free_window_paid_history_course_and_unavailable_checkout(monkeypatch, tmp_path):
    monkeypatch.syspath_prepend(str(BACKEND))
    for name in list(sys.modules):
        if name in {"app", "config", "database", "models"} or name.startswith(("routes.", "services.")):
            sys.modules.pop(name, None)
    for key, value in {
        "APP_ENV": "development", "DB_PROVIDER": "sqlite", "DATABASE_DATA_WATERMARK": "local_fake_only",
        "DATABASE_PATH": str(tmp_path / "switches.sqlite3"), "CONTENT_DIR": str(ROOT / "content"),
        "DEPLOYMENT_CHANNEL": "public_2c", "COMMERCE_ENABLED": "0",
    }.items():
        monkeypatch.setenv(key, value)
    from test_commercial_deep_report import _register, _insert_diary

    app = importlib.import_module("app").app
    client = app.test_client()
    database = importlib.import_module("database")
    user_id, headers = _register(client, "synthetic-switches")
    today = datetime.now(ZoneInfo("Asia/Shanghai")).date()
    for offset in range(3):
        _insert_diary(database, user_id, "课后", 3, (today - timedelta(days=offset)).isoformat())
    app.config.update(APP_ENV="production", WECHAT_PAY_MCHID="", WECHAT_XPAY_OFFER_ID="")
    course = "/api/courses/understand_child_emotion"
    report = "/api/deep-report"
    assert client.get(course).get_json()["data"]["course"]["sections"][1]["body"]
    for days in (30, 90):
        assert client.post(report, headers=headers, json={"window_days": days}).status_code == 200

    app.config["COMMERCE_ENABLED"] = True
    assert client.get(course).get_json()["data"]["course"]["sections"][1]["body"]
    skus = client.get("/api/commerce/skus", headers=headers).get_json()["data"]
    assert skus["items"] == [] and not skus["payment_ready"]
    commerce = importlib.import_module("routes.commerce")
    monkeypatch.setattr(commerce, "create_order", lambda *a, **k: pytest.fail("no order without payment"))
    rejected = client.post("/api/commerce/orders", headers=headers, json={"platform": "h5", "sku_id": "none"})
    assert rejected.status_code == 503 and not rejected.get_json()["error"]["details"]["payment_ready"]
    for ready in (False, True):
        if ready:
            app.config.update(_v3_fields())
        preview = client.get(report + "/preview?window_days=7", headers=headers).get_json()["data"]
        assert preview["eligible"] and not preview["commerce_enabled"]
        assert preview["payment_ready"] is ready
        assert client.post(report, headers=headers, json={"window_days": 7}).status_code == 200
        assert client.get(report + "/latest?window_days=7", headers=headers).status_code == 200
        for days in (30, 90):
            for response in (client.post(report, headers=headers, json={"window_days": days}),
                             client.get(f"{report}/latest?window_days={days}", headers=headers)):
                assert response.status_code == 403
                error = response.get_json()["error"]
                assert error["code"] == "entitlement_required" and error["details"]["free_window_days"] == 7
                if not ready:
                    assert error["details"]["payment_ready"] is False
    response = client.get(course)
    assert response.cache_control.no_store and response.cache_control.private
    sections = response.get_json()["data"]["course"]["sections"]
    assert sections[0]["body"] and set(sections[1]) == {"title", "free_preview"}
    assert client.get(report + "/preview?window_days=7").status_code == 401
