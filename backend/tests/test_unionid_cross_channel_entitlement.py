# Author: Antigravity | Date: 2026-12-01 | Tool created by Antigravity
"""W3-01 tests: wechat_unionid/wechat_oa_openid cross-channel identity merge, H5 OAuth2 & instant entitlements."""

from __future__ import annotations

import importlib
import sys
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
    "platforms": ["android", "pc"],
    "entitlements": [{"type": "deep_report", "valid_days": 7}],
}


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
    monkeypatch.setenv("DATABASE_PATH", str(tmp_path / f"w3_01_{app_env}.sqlite3"))
    monkeypatch.setenv("CONTENT_DIR", str(PROJECT_ROOT / "content"))
    monkeypatch.setenv("COMMERCE_ENABLED", "1")
    monkeypatch.setenv("SECRET_KEY", "w3-01-test-secret-key-at-least-32-chars")
    monkeypatch.setenv("ADMIN_EXPORT_TOKEN", "w3-01-test-admin-export-token")
    for key in (
        "WECHAT_APPID",
        "WECHAT_SECRET",
        "WECHAT_OA_APPID",
        "WECHAT_OA_SECRET",
        "TRUST_CLOUDBASE_IDENTITY_HEADERS",
        "CLOUDBASE_OPENAPI_ENABLED",
    ):
        monkeypatch.delenv(key, raising=False)
    for key, val in (extra_env or {}).items():
        monkeypatch.setenv(key, str(val))
    app = importlib.import_module("app").app
    if app_env == "production":
        app.config["APP_ENV"] = "production"
    app.config["TESTING"] = True
    return app


def test_scenario_a_miniprogram_then_h5_merges_same_user_and_backfills_ids(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path / "scen_a", monkeypatch)
    auth_mod = importlib.import_module("routes.auth")
    database = importlib.import_module("database")

    monkeypatch.setattr(
        auth_mod,
        "_wechat_session_from_code",
        lambda code: {
            "openid": "openid_mp_001",
            "unionid": "unionid_shared_001",
            "dev_fallback": False,
            "identity_source": "jscode2session",
        },
    )
    monkeypatch.setattr(
        auth_mod,
        "_exchange_wechat_oa_code",
        lambda code: {
            "openid": "oa_openid_001",
            "unionid": "unionid_shared_001",
            "dev_fallback": False,
            "identity_source": "wechat_oa_oauth2",
        },
    )

    client = app.test_client()
    mp_resp = client.post(
        "/api/auth/wechat-login",
        json={"code": "mp-code-a", "nickname": "妈妈A"},
    )
    assert mp_resp.status_code == 200, mp_resp.get_json()
    mp_data = mp_resp.get_json()["data"]
    mp_user_id = mp_data["user"]["id"]

    h5_resp = client.post(
        "/api/auth/wechat-h5-login",
        json={"code": "oa-code-a", "anon_id": "anon_web_track_001"},
    )
    assert h5_resp.status_code == 200, h5_resp.get_json()
    h5_data = h5_resp.get_json()["data"]
    assert h5_data["user"]["id"] == mp_user_id
    assert h5_data["anon_id"] == "anon_web_track_001"
    assert h5_data["token"]

    with database.get_connection() as conn:
        row = conn.execute(
            "SELECT id, wechat_openid, wechat_oa_openid, wechat_unionid FROM users WHERE id = ?",
            (mp_user_id,),
        ).fetchone()
        assert row["wechat_openid"] == "openid_mp_001"
        assert row["wechat_oa_openid"] == "oa_openid_001"
        assert row["wechat_unionid"] == "unionid_shared_001"
        assert conn.execute("SELECT COUNT(*) FROM users WHERE wechat_unionid = ?", ("unionid_shared_001",)).fetchone()[0] == 1


def test_scenario_b_h5_purchase_entitlement_visible_immediately_in_miniprogram(tmp_path, monkeypatch):
    app = _fresh_app(
        tmp_path / "scen_b",
        monkeypatch,
        extra_env={"TRUST_CLOUDBASE_IDENTITY_HEADERS": "1"},
    )
    auth_mod = importlib.import_module("routes.auth")
    commerce_service = importlib.import_module("services.commerce_service")
    commerce_routes = importlib.import_module("routes.commerce")
    monkeypatch.setattr(commerce_service, "load_skus", lambda include_off_sale=False: [FAKE_SKU])
    monkeypatch.setattr(commerce_routes, "load_skus", lambda include_off_sale=False: [FAKE_SKU])

    monkeypatch.setattr(
        auth_mod,
        "_exchange_wechat_oa_code",
        lambda code: {
            "openid": "oa_openid_ios_002",
            "unionid": "unionid_ios_002",
            "dev_fallback": False,
            "identity_source": "wechat_oa_oauth2",
        },
    )

    client = app.test_client()
    # 1. Mother logs in via Service Account H5 OAuth2 and purchases deep_report.
    h5_login = client.post("/api/auth/wechat-h5-login", json={"code": "oa-code-ios"})
    assert h5_login.status_code == 200, h5_login.get_json()
    h5_data = h5_login.get_json()["data"]
    h5_user_id = h5_data["user"]["id"]
    h5_headers = {"Authorization": f"Bearer {h5_data['token']}"}

    created = client.post(
        "/api/commerce/orders",
        headers=h5_headers,
        json={"sku_id": "deep_report_single", "platform": "pc"},
    )
    assert created.status_code == 201, created.get_json()
    order_id = created.get_json()["data"]["order_id"]

    paid = client.post("/api/commerce/mock/pay", headers=h5_headers, json={"order_id": order_id})
    assert paid.status_code == 200, paid.get_json()
    assert any(item["entitlement_type"] == "deep_report" for item in paid.get_json()["data"]["entitlements"])

    # 2. Same mother enters WeChat MiniProgram via trusted CloudBase headers (X-WX-OPENID + X-WX-UNIONID).
    mp_login = client.post(
        "/api/auth/wechat-login",
        headers={
            "X-WX-OPENID": "openid_mp_ios_002",
            "X-WX-UNIONID": "unionid_ios_002",
            "X-WX-SOURCE": "wx_client",
        },
        json={},
    )
    assert mp_login.status_code == 200, mp_login.get_json()
    mp_data = mp_login.get_json()["data"]
    assert mp_data["identity_source"] == "cloudbase_header"
    assert mp_data["user"]["id"] == h5_user_id

    # 3. Entitlements immediately visible on mini-program Bearer token!
    mp_headers = {"Authorization": f"Bearer {mp_data['token']}"}
    entitlements_resp = client.get("/api/commerce/entitlements/me", headers=mp_headers)
    assert entitlements_resp.status_code == 200, entitlements_resp.get_json()
    items = entitlements_resp.get_json()["data"]["items"]
    assert len(items) == 1
    assert items[0]["entitlement_type"] == "deep_report"
    assert items[0]["status"] == "active"

    database = importlib.import_module("database")
    with database.get_connection() as conn:
        user_row = conn.execute(
            "SELECT wechat_openid, wechat_oa_openid, wechat_unionid FROM users WHERE id = ?",
            (h5_user_id,),
        ).fetchone()
        assert user_row["wechat_openid"] == "openid_mp_ios_002"
        assert user_row["wechat_oa_openid"] == "oa_openid_ios_002"
        assert user_row["wechat_unionid"] == "unionid_ios_002"


def test_scenario_c_legacy_openid_user_backfills_unionid_without_duplicate(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path / "scen_c", monkeypatch)
    auth_mod = importlib.import_module("routes.auth")
    database = importlib.import_module("database")

    # First login: legacy openid-only (unionid is None).
    monkeypatch.setattr(
        auth_mod,
        "_wechat_session_from_code",
        lambda code: {
            "openid": "openid_legacy_003",
            "unionid": None,
            "dev_fallback": False,
            "identity_source": "jscode2session",
        },
    )
    client = app.test_client()
    first = client.post("/api/auth/wechat-login", json={"code": "legacy-code-1"})
    assert first.status_code == 200
    legacy_user_id = first.get_json()["data"]["user"]["id"]

    with database.get_connection() as conn:
        assert conn.execute("SELECT wechat_unionid FROM users WHERE id = ?", (legacy_user_id,)).fetchone()["wechat_unionid"] is None

    # Second login: same openid now carrying unionid -> backfills without creating a duplicate account.
    monkeypatch.setattr(
        auth_mod,
        "_wechat_session_from_code",
        lambda code: {
            "openid": "openid_legacy_003",
            "unionid": "unionid_backfilled_003",
            "dev_fallback": False,
            "identity_source": "jscode2session",
        },
    )
    second = client.post("/api/auth/wechat-login", json={"code": "legacy-code-2"})
    assert second.status_code == 200
    assert second.get_json()["data"]["user"]["id"] == legacy_user_id

    with database.get_connection() as conn:
        row = conn.execute(
            "SELECT wechat_openid, wechat_unionid FROM users WHERE id = ?",
            (legacy_user_id,),
        ).fetchone()
        assert row["wechat_openid"] == "openid_legacy_003"
        assert row["wechat_unionid"] == "unionid_backfilled_003"
        assert conn.execute("SELECT COUNT(*) FROM users WHERE wechat_openid = ?", ("openid_legacy_003",)).fetchone()[0] == 1


def test_scenario_d_openid_fallback_conflict_409_prod_503_and_h5_rate_limit_429(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path / "scen_d", monkeypatch)
    auth_mod = importlib.import_module("routes.auth")
    database = importlib.import_module("database")
    client = app.test_client()

    # 1. Openid-only without unionid works smoothly for multiple users (NULLs do not collide in unique index).
    u1 = client.post("/api/auth/wechat-login", json={"code": "no-union-mp-1"})
    u2 = client.post("/api/auth/wechat-login", json={"code": "no-union-mp-2"})
    h1 = client.post("/api/auth/wechat-h5-login", json={"code": "no-union-h5-1"})
    assert u1.status_code == 200 and u2.status_code == 200 and h1.status_code == 200
    assert len({u1.get_json()["data"]["user"]["id"], u2.get_json()["data"]["user"]["id"], h1.get_json()["data"]["user"]["id"]}) == 3

    # 2. Two-account conflict: unionid points to Account A, openid points to Account B -> 409 wechat_identity_conflict.
    now = database.now_iso()
    with database.get_connection() as conn:
        conn.execute(
            "INSERT INTO users (id, nickname, role, source, wechat_unionid, status, created_at, updated_at) VALUES (?, 'A', 'parent', 'wechat_h5', ?, 'active', ?, ?)",
            ("user_conflict_a", "unionid_conflict_x", now, now),
        )
        conn.execute(
            "INSERT INTO users (id, nickname, role, source, wechat_openid, status, created_at, updated_at) VALUES (?, 'B', 'parent', 'wechat', ?, 'active', ?, ?)",
            ("user_conflict_b", "openid_conflict_y", now, now),
        )
        conn.commit()

    monkeypatch.setattr(
        auth_mod,
        "_wechat_session_from_code",
        lambda code: {
            "openid": "openid_conflict_y",
            "unionid": "unionid_conflict_x",
            "dev_fallback": False,
            "identity_source": "jscode2session",
        },
    )
    conflict_resp = client.post("/api/auth/wechat-login", json={"code": "conflict-code"})
    assert conflict_resp.status_code == 409, conflict_resp.get_json()
    assert conflict_resp.get_json()["error"]["code"] == "wechat_identity_conflict"

    with database.get_connection() as conn:
        # Neither account was silently overwritten, and an audit log was written.
        row_a = conn.execute("SELECT wechat_openid, wechat_unionid FROM users WHERE id = 'user_conflict_a'").fetchone()
        row_b = conn.execute("SELECT wechat_openid, wechat_unionid FROM users WHERE id = 'user_conflict_b'").fetchone()
        assert row_a["wechat_openid"] is None and row_a["wechat_unionid"] == "unionid_conflict_x"
        assert row_b["wechat_openid"] == "openid_conflict_y" and row_b["wechat_unionid"] is None
        assert conn.execute("SELECT COUNT(*) FROM audit_logs WHERE action = 'wechat_identity_conflict'").fetchone()[0] == 1

    # 3. Rate limit on POST /api/auth/wechat-h5-login triggers 429 with Retry-After.
    app.config["WECHAT_LOGIN_RATE_LIMIT_PER_MINUTE"] = 2
    ip_headers = {"REMOTE_ADDR": "198.51.100.77"}
    assert client.post("/api/auth/wechat-h5-login", json={"code": "rl-1"}, environ_base=ip_headers).status_code == 200
    assert client.post("/api/auth/wechat-h5-login", json={"code": "rl-2"}, environ_base=ip_headers).status_code == 200
    blocked = client.post("/api/auth/wechat-h5-login", json={"code": "rl-3"}, environ_base=ip_headers)
    assert blocked.status_code == 429
    assert blocked.get_json()["error"]["code"] == "rate_limited"
    assert int(blocked.headers["Retry-After"]) > 0

    # 4. Production without WECHAT_OA_APPID/WECHAT_OA_SECRET returns 503 wechat_oa_config_missing.
    app_prod = _fresh_app(tmp_path / "scen_d_prod", monkeypatch, app_env="production")
    prod_client = app_prod.test_client()
    missing_cfg = prod_client.post("/api/auth/wechat-h5-login", json={"code": "prod-oa-code"})
    assert missing_cfg.status_code == 503, missing_cfg.get_json()
    assert missing_cfg.get_json()["error"]["code"] == "wechat_oa_config_missing"


def test_unionid_oa_schema_uniqueness_and_migration_083(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path / "mig_083", monkeypatch)
    database = importlib.import_module("database")
    migration = importlib.import_module("services.schema_migration_service")

    assert {"wechat_unionid", "wechat_oa_openid"} <= database.MYSQL_VARCHAR_COLUMNS
    assert "wechat_unionid" in database.IDENTITY_FIELDS
    assert "wechat_oa_openid" in database.IDENTITY_FIELDS

    with database.get_connection() as conn:
        # Idempotent migration 083
        migration._apply_2026_12_01_083(conn)
        migration._apply_2026_12_01_083(conn)
        assert database.identity_unique_indexes_present(conn) is True
        indexes = {row["name"] for row in conn.execute("PRAGMA index_list('users')").fetchall()}
        assert "uq_users_wechat_unionid" in indexes
        assert "uq_users_wechat_oa_openid" in indexes
        uniqueness = database.check_identity_uniqueness(conn)
        assert uniqueness["ok"] is True
        assert "wechat_unionid" in uniqueness["duplicate_groups"]
        assert "wechat_oa_openid" in uniqueness["duplicate_groups"]

        # Unique index enforces no duplicate non-null unionid/oa_openid
        now = database.now_iso()
        conn.execute(
            "INSERT INTO users (id, wechat_unionid, wechat_oa_openid, created_at, updated_at) VALUES ('u_idx_1', 'uid_dup', 'oa_dup', ?, ?)",
            (now, now),
        )
        with pytest.raises(Exception):
            conn.execute(
                "INSERT INTO users (id, wechat_unionid, created_at, updated_at) VALUES ('u_idx_2', 'uid_dup', ?, ?)",
                (now, now),
            )
        with pytest.raises(Exception):
            conn.execute(
                "INSERT INTO users (id, wechat_oa_openid, created_at, updated_at) VALUES ('u_idx_3', 'oa_dup', ?, ?)",
                (now, now),
            )
