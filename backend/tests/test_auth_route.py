import importlib
import sys
from pathlib import Path
from urllib.error import URLError

import pytest


PROJECT_ROOT = Path(__file__).resolve().parents[2]
BACKEND_ROOT = PROJECT_ROOT / "backend"


def _fresh_app(tmp_path, monkeypatch, app_env="development"):
    sys.path.insert(0, str(BACKEND_ROOT))
    for name in list(sys.modules):
        if name in {"app", "config", "database", "models"} or name.startswith("routes.") or name.startswith("services."):
            sys.modules.pop(name, None)
    runtime_env = "validation" if app_env == "production" else app_env
    monkeypatch.setenv("APP_ENV", runtime_env)
    monkeypatch.delenv("ADMIN_EXPORT_TOKEN", raising=False)
    monkeypatch.delenv("WECHAT_APPID", raising=False)
    monkeypatch.delenv("WECHAT_SECRET", raising=False)
    if app_env == "production":
        monkeypatch.setenv("DB_PROVIDER", "sqlite")
        monkeypatch.setenv("DATABASE_DATA_WATERMARK", "synthetic_validation_only")
        monkeypatch.setenv("SECRET_KEY", "production-test-secret-key-32-characters")
        monkeypatch.setenv("ADMIN_EXPORT_TOKEN", "production-test-admin-token")
    monkeypatch.setenv("DATABASE_PATH", str(tmp_path / "safehome-test.sqlite3"))
    monkeypatch.setenv("CONTENT_DIR", str(PROJECT_ROOT / "content"))
    module = importlib.import_module("app")
    return module.app


def _register(client, username: str, role: str):
    return client.post(
        "/api/auth/register",
        json={
            "username": username,
            "password": "password123",
            "role": role,
            "nickname": "测试账号",
        },
    )


def test_public_register_allows_parent_and_student(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path, monkeypatch)
    client = app.test_client()

    for role in ["parent", "student"]:
        response = _register(client, f"{role}-user", role)

        assert response.status_code == 201
        body = response.get_json()
        assert body["ok"] is True
        assert body["data"]["token"]
        assert body["data"]["user"]["role"] == role


def test_public_register_rejects_backend_roles_without_token(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path, monkeypatch)
    client = app.test_client()

    for role in ["admin", "researcher", "supervisor"]:
        response = _register(client, f"{role}-user", role)

        assert response.status_code == 400
        body = response.get_json()
        assert body["ok"] is False
        assert body["error"]["code"] == "validation_error"
        assert "data" not in body or not body.get("data", {}).get("token")


def test_public_registered_accounts_cannot_access_admin_export(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path, monkeypatch)
    client = app.test_client()

    for role in ["parent", "student"]:
        register_response = _register(client, f"{role}-export-user", role)
        assert register_response.status_code == 201
        token = register_response.get_json()["data"]["token"]

        export_response = client.get("/api/admin/export?type=diaries", headers={"Authorization": f"Bearer {token}"})

        assert export_response.status_code == 404


def _admin_headers(app, username: str = "admin-route-test"):
    import database
    from routes.auth_utils import generate_auth_token

    uid = f"u-{username}"
    with app.app_context():
        with database.get_connection() as conn:
            now = database.now_iso()
            conn.execute(
                """
                INSERT OR REPLACE INTO users (
                    id, username, role, nickname, status, must_change_password, auth_epoch, created_at, updated_at
                ) VALUES (?, ?, 'admin', ?, 'active', 0, 1, ?, ?)
                """,
                (uid, username, username, now, now),
            )
            conn.commit()
        token = generate_auth_token({"id": uid, "role": "admin", "auth_epoch": 1})
    return {"Authorization": f"Bearer {token}"}


def test_admin_create_account_requires_valid_admin_token(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path, monkeypatch)
    client = app.test_client()
    admin_headers = _admin_headers(app)

    payload = {
        "username": "created-researcher",
        "password": "password123",
        "role": "researcher",
        "nickname": "研究员账号",
    }

    no_token = client.post("/api/auth/admin-create-account", json=payload)
    wrong_token = client.post("/api/auth/admin-create-account", json=payload, headers={"X-Admin-Token": "wrong-token"})
    legacy_token = client.post(
        "/api/auth/admin-create-account",
        json=payload,
        headers={"X-Admin-Token": "safehome-local-admin-token"},
    )
    ok_response = client.post(
        "/api/auth/admin-create-account",
        json=payload,
        headers=admin_headers,
    )

    assert no_token.status_code == 401
    assert wrong_token.status_code == 401
    assert legacy_token.status_code == 401
    assert ok_response.status_code == 201
    body = ok_response.get_json()
    assert body["ok"] is True
    assert body["data"]["user"]["role"] == "researcher"
    assert "token" not in body["data"]


def test_admin_created_backend_account_can_login_with_role(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path, monkeypatch)
    client = app.test_client()

    create_response = client.post(
        "/api/auth/admin-create-account",
        json={
            "username": "created-supervisor",
            "password": "password123",
            "role": "supervisor",
            "nickname": "督导账号",
        },
        headers=_admin_headers(app),
    )
    assert create_response.status_code == 201

    login_response = client.post(
        "/api/auth/login",
        json={"username": "created-supervisor", "password": "password123"},
    )

    assert login_response.status_code == 200
    body = login_response.get_json()
    assert body["ok"] is True
    assert body["data"]["token"]
    assert body["data"]["user"]["role"] == "supervisor"


def test_admin_can_rotate_existing_researcher_credentials_explicitly(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path, monkeypatch)
    client = app.test_client()
    headers = _admin_headers(app)
    original = {
        "username": "safehome_researcher_01",
        "password": "initial-password-123",
        "role": "researcher",
        "nickname": "正式研究者",
    }

    created = client.post("/api/auth/admin-create-account", json=original, headers=headers)
    conflict = client.post("/api/auth/admin-create-account", json=original, headers=headers)
    rotated = client.post(
        "/api/auth/admin-create-account",
        json={**original, "password": "rotated-password-456", "rotate_existing": True},
        headers=headers,
    )
    old_login = client.post("/api/auth/login", json={"username": original["username"], "password": original["password"]})
    new_login = client.post("/api/auth/login", json={"username": original["username"], "password": "rotated-password-456"})

    assert created.status_code == 201
    assert conflict.status_code == 409
    assert rotated.status_code == 200
    assert rotated.get_json()["data"]["credentials_rotated"] is True
    assert old_login.status_code == 401
    assert new_login.status_code == 200
    assert new_login.get_json()["data"]["user"]["role"] == "researcher"


def test_admin_create_account_rejects_unknown_role(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path, monkeypatch)
    client = app.test_client()

    response = client.post(
        "/api/auth/admin-create-account",
        json={
            "username": "created-unknown",
            "password": "password123",
            "role": "owner",
        },
        headers=_admin_headers(app),
    )

    assert response.status_code == 400
    body = response.get_json()
    assert body["ok"] is False
    assert body["error"]["code"] == "validation_error"


def test_production_wechat_login_uses_cloudbase_identity_headers_without_secret(tmp_path, monkeypatch):
    monkeypatch.setenv("TRUST_CLOUDBASE_IDENTITY_HEADERS", "1")
    app = _fresh_app(tmp_path, monkeypatch, app_env="production")
    client = app.test_client()

    response = client.post(
        "/api/auth/wechat-login",
        headers={"X-WX-OPENID": "cloudbase-openid-1", "X-WX-SOURCE": "wx_client"},
        json={"nickname": "云托管用户"},
    )

    assert response.status_code == 200
    body = response.get_json()
    assert body["data"]["token"]
    assert body["data"]["dev_fallback"] is False
    assert body["data"]["identity_source"] == "cloudbase_header"


def test_cloudbase_identity_headers_are_ignored_without_explicit_trust(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path, monkeypatch, app_env="production")
    client = app.test_client()

    response = client.post(
        "/api/auth/wechat-login",
        headers={"X-WX-OPENID": "spoofed-openid", "X-WX-SOURCE": "wx_client"},
        json={"nickname": "伪造请求"},
    )

    assert response.status_code == 400
    assert response.get_json()["error"]["code"] == "validation_error"

    from database import get_connection

    with get_connection() as conn:
        created = conn.execute(
            "SELECT COUNT(*) AS count FROM users WHERE source = 'wechat'"
        ).fetchone()
    assert created["count"] == 0


def test_update_me_nickname_follows_the_account_and_is_not_logged(tmp_path, monkeypatch, caplog):
    monkeypatch.setenv("TRUST_CLOUDBASE_IDENTITY_HEADERS", "1")
    app = _fresh_app(tmp_path, monkeypatch, app_env="production")
    monkeypatch.setattr(app.logger, "handlers", [*app.logger.handlers, caplog.handler])
    client = app.test_client()
    identity = {"X-WX-OPENID": "cloudbase-nickname-1", "X-WX-SOURCE": "other"}
    login = client.post("/api/auth/wechat-login", headers=identity, json={}).get_json()["data"]
    headers = {"Authorization": f"Bearer {login['token']}"}
    assert login["user"]["nickname"] is None

    updated = client.post("/api/auth/me", headers=headers, json={"nickname": "  合成\t 昵称  "})
    assert updated.status_code == 200
    assert updated.get_json()["data"]["user"]["nickname"] == "合成 昵称"
    assert client.get("/api/auth/me", headers=headers).get_json()["data"]["user"]["nickname"] == "合成 昵称"
    # Logging in again, as from another phone, brings the nickname back with the account.
    again = client.post("/api/auth/wechat-login", headers=identity, json={}).get_json()["data"]
    assert again["user"]["nickname"] == "合成 昵称"

    cleared = client.post("/api/auth/me", headers=headers, json={"nickname": " "})
    assert cleared.status_code == 200
    assert cleared.get_json()["data"]["user"]["nickname"] is None

    from database import get_connection

    with get_connection() as conn:
        audits = conn.execute(
            "SELECT metadata_json FROM audit_logs WHERE action = 'account_nickname_updated' ORDER BY created_at"
        ).fetchall()
    assert len(audits) == 2
    assert all("合成" not in row["metadata_json"] for row in audits)
    assert "合成" not in caplog.text


def test_update_me_only_accepts_a_short_plain_nickname(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path, monkeypatch)
    client = app.test_client()
    token = _register(client, "nickname-user", "parent").get_json()["data"]["token"]
    headers = {"Authorization": f"Bearer {token}"}

    assert client.post("/api/auth/me", json={"nickname": "未登录"}).status_code == 401
    for body in [
        {"nickname": "x" * 21},
        {"nickname": 123},
        {"nickname": "坏\x00字"},
        {"nickname": "好", "role": "admin"},
        {"avatar_url": "https://example.invalid/a.png"},
        [],
    ]:
        response = client.post("/api/auth/me", headers=headers, json=body)
        assert response.status_code == 400, body
        assert response.get_json()["error"]["code"] == "validation_error"
    user = client.get("/api/auth/me", headers=headers).get_json()["data"]["user"]
    assert user["nickname"] == "测试账号"
    assert user["role"] == "parent"
    # Twenty emoji are twenty characters, the same count the mini program uses.
    assert client.post("/api/auth/me", headers=headers, json={"nickname": "😀" * 20}).status_code == 200


def test_wechat_login_reuses_identity_and_rejects_disabled_account(tmp_path, monkeypatch):
    monkeypatch.setenv("TRUST_CLOUDBASE_IDENTITY_HEADERS", "1")
    app = _fresh_app(tmp_path, monkeypatch, app_env="production")
    client = app.test_client()
    headers = {
        "X-WX-OPENID": "cloudbase-repeat-login",
        "X-WX-SOURCE": "wx_devtools",
    }

    first = client.post("/api/auth/wechat-login", headers=headers, json={"nickname": "首次"})
    second = client.post("/api/auth/wechat-login", headers=headers, json={"nickname": "再次"})

    assert first.status_code == 200
    assert second.status_code == 200
    first_user = first.get_json()["data"]["user"]
    second_user = second.get_json()["data"]["user"]
    assert first_user["id"] == second_user["id"]
    assert first_user["role"] == "parent"

    from database import get_connection

    with get_connection() as conn:
        conn.execute(
            "UPDATE users SET status = 'disabled' WHERE id = ?",
            (first_user["id"],),
        )
        conn.commit()

    disabled = client.post("/api/auth/wechat-login", headers=headers, json={})
    assert disabled.status_code == 403
    assert disabled.get_json()["error"]["code"] == "account_inactive"


def test_cloudbase_identity_matching_appid_is_still_rejected_without_explicit_trust(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path, monkeypatch, app_env="production")
    monkeypatch.setenv("WECHAT_APPID", "wx-test-appid")
    monkeypatch.setenv("WECHAT_SECRET", "test-secret")
    client = app.test_client()

    response = client.post(
        "/api/auth/wechat-login",
        headers={
            "X-WX-OPENID": "cloudbase-guarded-openid",
            "X-WX-APPID": "wx-test-appid",
            "X-WX-SOURCE": "wx_client",
        },
        json={},
    )

    assert response.status_code == 400
    assert response.get_json()["error"]["code"] == "validation_error"


def test_cloudbase_identity_guarded_mode_rejects_mismatched_appid(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path, monkeypatch, app_env="production")
    monkeypatch.setenv("WECHAT_APPID", "wx-test-appid")
    monkeypatch.setenv("WECHAT_SECRET", "test-secret")
    client = app.test_client()

    response = client.post(
        "/api/auth/wechat-login",
        headers={
            "X-WX-OPENID": "cloudbase-guarded-openid",
            "X-WX-APPID": "wx-other-appid",
            "X-WX-SOURCE": "wx_client",
        },
        json={},
    )

    assert response.status_code == 400
    assert response.get_json()["error"]["code"] == "validation_error"


def test_cloudbase_identity_matching_appid_without_source_is_rejected_without_explicit_trust(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path, monkeypatch, app_env="production")
    monkeypatch.setenv("WECHAT_APPID", "wx-test-appid")
    monkeypatch.setenv("WECHAT_SECRET", "test-secret")
    client = app.test_client()

    response = client.post(
        "/api/auth/wechat-login",
        headers={
            "X-WX-OPENID": "cloudbase-no-source-openid",
            "X-WX-APPID": "wx-test-appid",
        },
        json={},
    )

    assert response.status_code == 400
    assert response.get_json()["error"]["code"] == "validation_error"


def test_wechat_login_reports_network_failure_without_leaking_credentials(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path, monkeypatch, app_env="production")
    monkeypatch.setenv("WECHAT_APPID", "wx-test-appid")
    app.config.update(WECHAT_APPID="wx-test-appid", WECHAT_SECRET="secret-must-not-leak")
    auth_module = importlib.import_module("routes.auth")

    def fail_network(*_args, **_kwargs):
        raise URLError(OSError("network unreachable"))

    monkeypatch.setattr(auth_module, "urlopen", fail_network)
    response = app.test_client().post(
        "/api/auth/wechat-login",
        json={"code": "one-time-code-must-not-leak"},
    )

    assert response.status_code == 502
    body = response.get_json()
    assert body["error"]["code"] == "wechat_network_unavailable"
    assert "secret-must-not-leak" not in str(body)
    assert "one-time-code-must-not-leak" not in str(body)


def test_cloudbase_identity_requires_source_header_and_valid_openid(tmp_path, monkeypatch):
    monkeypatch.setenv("TRUST_CLOUDBASE_IDENTITY_HEADERS", "1")
    app = _fresh_app(tmp_path, monkeypatch, app_env="production")
    client = app.test_client()

    for headers in [
        {"X-WX-OPENID": "valid-openid-1"},
        {"X-WX-OPENID": "valid-openid-1", "X-WX-SOURCE": "   "},
        {"X-WX-OPENID": "bad openid", "X-WX-SOURCE": "wx_client"},
    ]:
        response = client.post("/api/auth/wechat-login", headers=headers, json={})
        assert response.status_code == 400
        assert response.get_json()["error"]["code"] == "validation_error"


def test_cloudbase_identity_accepts_real_device_source_and_logs_rejections(tmp_path, monkeypatch, caplog):
    monkeypatch.setenv("TRUST_CLOUDBASE_IDENTITY_HEADERS", "1")
    app = _fresh_app(tmp_path, monkeypatch, app_env="production")
    client = app.test_client()

    # 2026-10-15 production logs: real-device callContainer requests carried X-WX-SOURCE=other.
    accepted = client.post(
        "/api/auth/wechat-login",
        headers={"X-WX-OPENID": "cloudbase-openid-device", "X-WX-SOURCE": "other"},
        json={},
    )
    assert accepted.status_code == 200
    assert accepted.get_json()["data"]["identity_source"] == "cloudbase_header"

    monkeypatch.setattr(app.logger, "handlers", [*app.logger.handlers, caplog.handler])
    with caplog.at_level("WARNING"):
        rejected = client.post(
            "/api/auth/wechat-login",
            headers={"X-WX-OPENID": "cloudbase-openid-nosource"},
            json={},
        )
    assert rejected.status_code == 400
    assert "cloudbase_identity_rejected reason=source source=-" in caplog.text
    assert "cloudbase-openid-nosource" not in caplog.text


def test_phone_login_creates_and_reuses_verified_phone_without_storing_raw(tmp_path, monkeypatch, caplog):
    monkeypatch.setenv("TRUST_CLOUDBASE_IDENTITY_HEADERS", "1")
    app = _fresh_app(tmp_path, monkeypatch)
    client = app.test_client()
    auth_module = importlib.import_module("routes.auth")
    monkeypatch.setattr(
        auth_module,
        "_wechat_phone_from_code",
        lambda _code: {"phone_number": "13800138000", "pure_phone_number": "13800138000", "country_code": "86"},
    )
    headers = {"X-WX-OPENID": "cloudbase-phone-openid", "X-WX-SOURCE": "wx_client"}

    first = client.post("/api/auth/phone-login", headers=headers, json={"code": "phone-code-1"})
    second = client.post("/api/auth/phone-login", headers=headers, json={"code": "phone-code-2"})

    assert first.status_code == 200
    assert second.status_code == 200
    first_data = first.get_json()["data"]
    second_data = second.get_json()["data"]
    assert first_data["user"]["id"] == second_data["user"]["id"]
    assert first_data["phone_bound"] is True
    assert first_data["phone_masked"] == "138****8000"

    from database import get_connection

    with get_connection() as conn:
        row = conn.execute("SELECT * FROM users WHERE id = ?", (first_data["user"]["id"],)).fetchone()
    assert row["phone_hash"]
    assert row["phone_verified_at"]
    assert row["phone_source"] == "wechat_phone"
    assert row["source"] == "wechat_phone"
    assert row["phone_or_email"] is None
    assert "13800138000" not in str(dict(row))
    assert "13800138000" not in caplog.text


def test_phone_login_returns_safe_configuration_error_without_token_source(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path, monkeypatch, app_env="production")
    client = app.test_client()

    response = client.post("/api/auth/phone-login", json={"code": "phone-code"})

    assert response.status_code == 503
    body = response.get_json()
    assert body["error"]["code"] == "wechat_phone_config_missing"
    assert "WECHAT_SECRET" not in body["error"]["message"]


def test_phone_login_conflict_is_non_destructive_and_redacted(tmp_path, monkeypatch):
    monkeypatch.setenv("TRUST_CLOUDBASE_IDENTITY_HEADERS", "1")
    app = _fresh_app(tmp_path, monkeypatch)
    client = app.test_client()
    auth_module = importlib.import_module("routes.auth")
    monkeypatch.setattr(
        auth_module,
        "_wechat_phone_from_code",
        lambda _code: {
            "phone_number": "13800138000",
            "pure_phone_number": "13800138000",
            "country_code": "86",
        },
    )
    phone_only = client.post("/api/auth/phone-login", json={"code": "first-phone-code"})
    assert phone_only.status_code == 200
    phone_user_id = phone_only.get_json()["data"]["user"]["id"]

    headers = {
        "X-WX-OPENID": "different-wechat-identity",
        "X-WX-SOURCE": "wx_client",
    }
    wechat_only = client.post("/api/auth/wechat-login", headers=headers, json={})
    assert wechat_only.status_code == 200
    wechat_user_id = wechat_only.get_json()["data"]["user"]["id"]
    assert phone_user_id != wechat_user_id

    conflict = client.post(
        "/api/auth/phone-login",
        headers=headers,
        json={"code": "conflict-phone-code"},
    )
    assert conflict.status_code == 409
    body = conflict.get_json()
    assert body["error"]["code"] == "phone_account_conflict"
    assert "13800138000" not in str(body)

    from database import get_connection

    with get_connection() as conn:
        phone_row = conn.execute(
            "SELECT * FROM users WHERE id = ?", (phone_user_id,)
        ).fetchone()
        wechat_row = conn.execute(
            "SELECT * FROM users WHERE id = ?", (wechat_user_id,)
        ).fetchone()
    assert phone_row["phone_hash"]
    assert wechat_row["phone_hash"] is None
    assert "13800138000" not in str(dict(phone_row))
    assert "13800138000" not in str(dict(wechat_row))


def test_phone_login_rejects_disabled_phone_account(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path, monkeypatch)
    client = app.test_client()
    auth_module = importlib.import_module("routes.auth")
    monkeypatch.setattr(
        auth_module,
        "_wechat_phone_from_code",
        lambda _code: {
            "phone_number": "13900139000",
            "pure_phone_number": "13900139000",
            "country_code": "86",
        },
    )
    first = client.post("/api/auth/phone-login", json={"code": "phone-code-1"})
    assert first.status_code == 200
    user_id = first.get_json()["data"]["user"]["id"]

    from database import get_connection

    with get_connection() as conn:
        conn.execute("UPDATE users SET status = 'disabled' WHERE id = ?", (user_id,))
        conn.commit()

    disabled = client.post("/api/auth/phone-login", json={"code": "phone-code-2"})
    assert disabled.status_code == 403
    assert disabled.get_json()["error"]["code"] == "account_inactive"


def test_auth_capabilities_report_missing_external_configuration_without_secrets(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path, monkeypatch, app_env="production")
    client = app.test_client()

    response = client.get("/api/auth/capabilities")

    assert response.status_code == 200
    data = response.get_json()["data"]
    assert data["account_password"]["available"] is True
    assert data["wechat_login"] == {"available": False, "mode": "not_configured"}
    assert data["phone_login"] == {"available": False, "mode": "not_configured"}
    assert "WECHAT_SECRET" not in str(data)
    assert "phone_number" not in data
    assert "access_token" not in data


def test_auth_capabilities_report_cloudbase_identity_when_trust_is_configured(tmp_path, monkeypatch):
    monkeypatch.setenv("TRUST_CLOUDBASE_IDENTITY_HEADERS", "1")
    app = _fresh_app(tmp_path, monkeypatch, app_env="production")
    client = app.test_client()

    response = client.get("/api/auth/capabilities")

    assert response.status_code == 200
    data = response.get_json()["data"]
    assert data["wechat_login"] == {"available": True, "mode": "cloudbase_identity"}


def test_cloudbase_identity_accepts_official_developer_tool_source(tmp_path, monkeypatch):
    monkeypatch.setenv("TRUST_CLOUDBASE_IDENTITY_HEADERS", "1")
    app = _fresh_app(tmp_path, monkeypatch, app_env="production")
    client = app.test_client()

    response = client.post(
        "/api/auth/wechat-login",
        headers={"X-WX-OPENID": "cloudbase-openid-devtools", "X-WX-SOURCE": "wx_devtools"},
        json={},
    )

    assert response.status_code == 200
    assert response.get_json()["data"]["identity_source"] == "cloudbase_header"


def test_auth_capabilities_detect_cloudbase_phone_token_file(tmp_path, monkeypatch):
    token_path = tmp_path / "cloudbase_access_token"
    token_path.write_text("test-token", encoding="utf-8")
    monkeypatch.setenv("CLOUDBASE_ACCESS_TOKEN_PATH", str(token_path))
    app = _fresh_app(tmp_path, monkeypatch, app_env="production")
    client = app.test_client()

    response = client.get("/api/auth/capabilities")

    assert response.status_code == 200
    data = response.get_json()["data"]
    assert data["phone_login"] == {"available": True, "mode": "cloudbase_access_token"}


def test_wechat_phone_exchange_uses_cloudbase_token_file(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path, monkeypatch)
    auth_module = importlib.import_module("routes.auth")
    token_path = tmp_path / "cloudbase_access_token"
    token_path.write_text("cloudbase-token", encoding="utf-8")
    app.config["CLOUDBASE_ACCESS_TOKEN_PATH"] = str(token_path)
    observed = {}

    class FakeResponse:
        def __enter__(self):
            return self

        def __exit__(self, *_args):
            return False

        def read(self):
            return (
                b'{"errcode":0,"phone_info":{"phoneNumber":"+86 13800138000",'
                b'"purePhoneNumber":"13800138000","countryCode":"86"}}'
            )

    def fake_urlopen(api_request, timeout):
        observed["url"] = api_request.full_url
        observed["body"] = api_request.data
        observed["timeout"] = timeout
        return FakeResponse()

    monkeypatch.setattr(auth_module, "urlopen", fake_urlopen)
    with app.app_context():
        result = auth_module._wechat_phone_from_code("one-time-code")

    assert "cloudbase_access_token=cloudbase-token" in observed["url"]
    assert b'"code": "one-time-code"' in observed["body"]
    assert observed["timeout"] == 8
    assert result["pure_phone_number"] == "13800138000"


def test_cloudrun_openapi_phone_exchange_needs_no_legacy_token(tmp_path, monkeypatch):
    import json

    monkeypatch.setenv("CLOUDBASE_OPENAPI_ENABLED", "1")
    app = _fresh_app(tmp_path, monkeypatch)
    auth = importlib.import_module("routes.auth")
    calls = []

    class Response:
        def __enter__(self): return self
        def __exit__(self, *_args): return False
        def read(self):
            return b'{"errcode":0,"phone_info":{"purePhoneNumber":"13900139000"}}'

    def open_request(request, timeout):
        calls.append((request, timeout))
        return Response()

    def forbidden_credentials():
        raise AssertionError("sidecar must not read legacy credentials")

    monkeypatch.setattr(auth, "urlopen", open_request)
    monkeypatch.setattr(auth, "_wechat_api_credential", forbidden_credentials)
    monkeypatch.setattr(auth, "_cloudbase_access_token", forbidden_credentials)
    with app.test_request_context():
        assert auth._wechat_phone_from_code("synthetic-phone-code")["phone_number"] == "13900139000"
    assert calls[0][0].full_url == "http://api.weixin.qq.com/wxa/business/getuserphonenumber"
    assert json.loads(calls[0][0].data) == {"code": "synthetic-phone-code"}
    assert calls[0][1] == 8
    capabilities = app.test_client().get("/api/auth/capabilities").get_json()["data"]
    assert capabilities["phone_login"] == {"available": True, "mode": "cloudbase_openapi"}


@pytest.mark.parametrize("errcode,status,error_code", [
    (48001, 503, "wechat_phone_permission_denied"),
    (48002, 400, "wechat_phone_exchange_failed"),
])
def test_phone_permission_error_is_not_expired_user_code(tmp_path, monkeypatch, errcode, status, error_code):
    import json

    app = _fresh_app(tmp_path, monkeypatch)
    auth = importlib.import_module("routes.auth")
    monkeypatch.setattr(auth, "_wechat_api_credential", lambda: ("access_token", "synthetic"))

    class Response:
        def __enter__(self): return self
        def __exit__(self, *_args): return False
        def read(self): return json.dumps({"errcode": errcode, "errmsg": "api unauthorized"}).encode()

    monkeypatch.setattr(auth, "urlopen", lambda *_args, **_kwargs: Response())
    response = app.test_client().post("/api/auth/phone-login", json={"code": "synthetic"})
    assert response.status_code == status
    assert response.get_json()["error"]["code"] == error_code
    assert "失效" not in response.get_json()["error"]["message"]


class _JsonResponse:
    def __init__(self, payload):
        self._payload = payload

    def __enter__(self):
        return self

    def __exit__(self, *_args):
        return False

    def read(self):
        import json

        return json.dumps(self._payload).encode("utf-8")


@pytest.mark.parametrize("errcode,status,error_code", [
    (40029, 400, "wechat_login_failed"),
    (40163, 400, "wechat_login_failed"),
    (45011, 503, "wechat_service_unavailable"),
    (-1, 503, "wechat_service_unavailable"),
    (40125, 503, "wechat_login_config_missing"),
    (85107, 503, "wechat_login_config_missing"),
])
def test_wechat_code_login_separates_user_code_from_service_and_config_errors(
    tmp_path, monkeypatch, caplog, errcode, status, error_code
):
    app = _fresh_app(tmp_path, monkeypatch, app_env="production")
    app.config.update(WECHAT_APPID="wx-test-appid", WECHAT_SECRET="secret-must-not-leak")
    monkeypatch.setattr(app.logger, "handlers", [*app.logger.handlers, caplog.handler])
    auth = importlib.import_module("routes.auth")
    monkeypatch.setattr(auth, "urlopen", lambda *_args, **_kwargs: _JsonResponse({"errcode": errcode, "errmsg": "x"}))

    response = app.test_client().post("/api/auth/wechat-login", json={"code": "one-time-code-must-not-leak"})

    assert response.status_code == status
    body = response.get_json()
    assert body["error"]["code"] == error_code
    assert "token" not in body.get("data", {})
    assert f"errcode={errcode}" in caplog.text
    assert "secret-must-not-leak" not in caplog.text + str(body)
    assert "one-time-code-must-not-leak" not in caplog.text + str(body)


def test_cloudbase_openapi_mode_reports_and_blocks_code_login_without_upstream_call(tmp_path, monkeypatch):
    monkeypatch.setenv("CLOUDBASE_OPENAPI_ENABLED", "1")
    app = _fresh_app(tmp_path, monkeypatch, app_env="production")
    app.config.update(WECHAT_APPID="wx-test-appid", WECHAT_SECRET="secret-must-not-leak")
    auth = importlib.import_module("routes.auth")

    def forbidden_upstream(*_args, **_kwargs):
        raise AssertionError("code login must not reach the CloudRun open-API proxy")

    monkeypatch.setattr(auth, "urlopen", forbidden_upstream)
    client = app.test_client()

    capabilities = client.get("/api/auth/capabilities").get_json()["data"]
    assert capabilities["wechat_login"] == {"available": False, "mode": "blocked_by_cloudbase_openapi"}
    assert capabilities["phone_login"] == {"available": True, "mode": "cloudbase_openapi"}

    response = client.post("/api/auth/wechat-login", json={"code": "synthetic-code"})
    assert response.status_code == 503
    assert response.get_json()["error"]["code"] == "wechat_login_config_missing"


def test_standard_phone_exchange_uses_shared_stable_token_and_retries_rejected_token(tmp_path, monkeypatch):
    import json

    app = _fresh_app(tmp_path, monkeypatch)
    app.config.update(WECHAT_APPID="wx-test-appid", WECHAT_SECRET="synthetic-secret")
    auth = importlib.import_module("routes.auth")
    auth._WECHAT_ACCESS_TOKEN_CACHE.update({"appid": "", "token": "", "expires_at": 0.0})
    tokens = iter(["stable-token-a", "stable-token-b"])
    calls = []

    def fake_urlopen(api_request, timeout):
        calls.append(api_request)
        if api_request.full_url == auth.WECHAT_STABLE_ACCESS_TOKEN_URL:
            return _JsonResponse({"access_token": next(tokens), "expires_in": 7200})
        if "access_token=stable-token-a" in api_request.full_url:
            return _JsonResponse({"errcode": 40001, "errmsg": "invalid credential"})
        return _JsonResponse({"errcode": 0, "phone_info": {"purePhoneNumber": "13700137000"}})

    monkeypatch.setattr(auth, "urlopen", fake_urlopen)
    with app.test_request_context():
        result = auth._wechat_phone_from_code("synthetic-phone-code")

    assert result["pure_phone_number"] == "13700137000"
    token_calls = [call for call in calls if call.full_url == auth.WECHAT_STABLE_ACCESS_TOKEN_URL]
    assert len(token_calls) == 2
    assert token_calls[0].get_method() == "POST"
    assert json.loads(token_calls[0].data) == {
        "grant_type": "client_credential",
        "appid": "wx-test-appid",
        "secret": "synthetic-secret",
        "force_refresh": False,
    }
    assert "access_token=stable-token-b" in calls[-1].full_url
    assert all("/cgi-bin/token" not in call.full_url for call in calls)
