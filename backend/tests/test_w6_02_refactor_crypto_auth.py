# Author: Antigravity | Date: 2026-12-01 | Tool created by Antigravity
"""W6-02 crypto, authentication and backend refactor contracts."""

import ast
import base64
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
import hashlib
import hmac
import importlib
import inspect
import json
from pathlib import Path
import sys
from threading import Barrier

import pytest


ROOT = Path(__file__).resolve().parents[2]
BACKEND = ROOT / "backend"
if str(BACKEND) not in sys.path:
    sys.path.insert(0, str(BACKEND))

DIARY_TEXT_FIELDS = (
    "event_description",
    "automatic_thought",
    "body_sensation",
    "behavior",
    "raw_text",
)
REFACTORED_SERVICES = (
    "release_gate_service.py",
    "content_catalog_service.py",
    "writing_feedback_service.py",
    "content_map_service.py",
)
AUTH_HELPERS = (
    "_resolve_actor_uncached",
    "get_current_actor",
    "require_login",
    "require_role",
    "require_capability",
)


def _clear_backend_modules():
    for name in list(sys.modules):
        if name in {"app", "config", "database", "models"} or name.startswith(("routes.", "services.")):
            sys.modules.pop(name, None)


@pytest.fixture
def app(tmp_path, monkeypatch):
    _clear_backend_modules()
    values = {
        "APP_ENV": "development",
        "DB_PROVIDER": "sqlite",
        "DATABASE_DATA_WATERMARK": "local_fake_only",
        "DATABASE_PATH": str(tmp_path / "w602.sqlite3"),
        "CONTENT_DIR": str(ROOT / "content"),
        "SECRET_KEY": "w602-session-key-rotatable-32-characters",
        "SESSION_SECRET_KEY": "w602-session-key-rotatable-32-characters",
        "PHONE_HASH_PEPPER": "w602-phone-hash-pepper-32-characters",
        "ANONYMIZATION_SALT": "w602-anonymization-salt-32-characters",
        "DATA_ENCRYPTION_KEY": "w602-diary-encryption-key-32-characters",
        "ADMIN_EXPORT_TOKEN": "w602-admin-export-token-32-characters",
        "LEGACY_ADMIN_TOKEN_ENABLED": "0",
        "OWNER_CLAIM_CODE": "w602-owner-claim-code-20261201",
        "CONTENT_GOVERNANCE_ENFORCED": "0",
        "TRUST_CLOUDBASE_IDENTITY_HEADERS": "0",
    }
    for key, value in values.items():
        monkeypatch.setenv(key, value)
    module = importlib.import_module("app")
    application = module.create_app(
        config_overrides={
            "TESTING": True,
            "APP_ENV": "development",
            "DB_PROVIDER": "sqlite",
            "DATABASE_PATH": str(tmp_path / "w602.sqlite3"),
            "CONTENT_DIR": str(ROOT / "content"),
            "LEGACY_ADMIN_TOKEN_ENABLED": False,
        }
    )
    application.config["TESTING"] = True
    return application


def _wechat_login(client, code):
    response = client.post("/api/auth/wechat-login", json={"code": code, "nickname": code})
    assert response.status_code == 200, response.get_json()
    data = response.get_json()["data"]
    return data["user"]["id"], {"Authorization": f"Bearer {data['token']}"}


def _named_admin_headers(app):
    database = importlib.import_module("database")
    auth_utils = importlib.import_module("routes.auth_utils")
    with app.app_context(), database.get_connection() as conn:
        database.ensure_user(conn, "w602-named-admin", "W602 Admin")
        timestamp = database.now_iso()
        conn.execute(
            """
            UPDATE users
            SET username = ?, role = 'admin', source = 'admin_created',
                status = 'active', updated_at = ?
            WHERE id = ?
            """,
            ("w602-named-admin", timestamp, "w602-named-admin"),
        )
        user = dict(conn.execute("SELECT * FROM users WHERE id = ?", ("w602-named-admin",)).fetchone())
        conn.commit()
        return {"Authorization": f"Bearer {auth_utils.generate_auth_token(user)}"}


def test_w6_02_refactored_services_are_thin_and_cards_are_content_map_free():
    for filename in REFACTORED_SERVICES:
        path = BACKEND / "services" / filename
        assert len(path.read_text(encoding="utf-8-sig").splitlines()) <= 350, filename

    for filename in ("cards.py", "training_plan.py"):
        path = BACKEND / "routes" / filename
        tree = ast.parse(path.read_text(encoding="utf-8-sig"))
        imported_modules = []
        for node in ast.walk(tree):
            if isinstance(node, ast.Import):
                imported_modules.extend(alias.name for alias in node.names)
            elif isinstance(node, ast.ImportFrom) and node.module:
                imported_modules.append(node.module)
        assert not any("content_map" in module for module in imported_modules), filename


def test_phone_hash_uses_stable_pepper_and_session_key_is_independent(app, monkeypatch):
    auth = importlib.import_module("routes.auth")
    database = importlib.import_module("database")

    class FakeResponse:
        def __enter__(self):
            return self

        def __exit__(self, exc_type, exc_value, traceback):
            return False

        def read(self):
            return b'{"errcode": 0, "phone_info": {"purePhoneNumber": "13800138000"}}'

    app.config["CLOUDBASE_OPENAPI_ENABLED"] = True
    monkeypatch.setattr(auth, "urlopen", lambda request, timeout: FakeResponse())
    client = app.test_client()
    first = client.post("/api/auth/phone-login", json={"code": "w602-phone-code"})
    assert first.status_code == 200, first.get_json()
    first_user_id = first.get_json()["data"]["user"]["id"]

    app.config["SECRET_KEY"] = "w602-session-key-rotated-32-characters"
    app.config["SESSION_SECRET_KEY"] = "w602-session-key-rotated-32-characters"
    second = client.post("/api/auth/phone-login", json={"code": "w602-phone-code"})
    assert second.status_code == 200, second.get_json()
    assert second.get_json()["data"]["user"]["id"] == first_user_id

    with database.get_connection() as conn:
        phone_users = conn.execute(
            "SELECT COUNT(*) AS count FROM users WHERE phone_hash IS NOT NULL"
        ).fetchone()["count"]
    assert phone_users == 1


def test_diary_free_text_is_encrypted_legacy_plaintext_is_readable_and_replay_is_safe(app):
    client = app.test_client()
    user_id, headers = _wechat_login(client, "w602-diary-user")
    payload = {
        "scene": "作业拖延",
        "event_description": "W602_EVENT_DESCRIPTION",
        "parent_emotion": "anxious",
        "parent_emotion_intensity": 6,
        "automatic_thought": "W602_AUTOMATIC_THOUGHT",
        "body_sensation": "W602_BODY_SENSATION",
        "behavior": "W602_BEHAVIOR",
        "raw_text": "W602_RAW_TEXT",
    }
    request_headers = {**headers, "Idempotency-Key": "w602-diary-idempotency"}
    created = client.post("/api/diaries", headers=request_headers, json=payload)
    assert created.status_code == 201, created.get_json()
    diary = created.get_json()["data"]
    for field in DIARY_TEXT_FIELDS:
        assert diary[field] == payload[field]

    database = importlib.import_module("database")
    with database.get_connection() as conn:
        row = conn.execute("SELECT * FROM emotion_diaries WHERE id = ?", (diary["id"],)).fetchone()
        stored_idempotency = conn.execute(
            """
            SELECT response_json FROM core_idempotency_records
            WHERE actor_id = ? AND endpoint = 'POST /api/diaries'
              AND idempotency_key = ?
            """,
            (user_id, "w602-diary-idempotency"),
        ).fetchone()
    for field in DIARY_TEXT_FIELDS:
        assert str(row[field]).startswith("v1:")
        assert payload[field] not in str(row[field])
    response_json = json.loads(stored_idempotency["response_json"])
    for field in DIARY_TEXT_FIELDS:
        assert str(response_json[field]).startswith("v1:")
        assert payload[field] not in stored_idempotency["response_json"]

    replayed = client.post("/api/diaries", headers=request_headers, json=payload)
    assert replayed.status_code == 200
    assert replayed.get_json()["data"]["id"] == diary["id"]
    assert replayed.get_json()["data"]["idempotency_replayed"] is True
    for field in DIARY_TEXT_FIELDS:
        assert replayed.get_json()["data"][field] == payload[field]

    with database.get_connection() as conn:
        conn.execute(
            "UPDATE emotion_diaries SET "
            + ", ".join(f"{field} = ?" for field in DIARY_TEXT_FIELDS)
            + " WHERE id = ?",
            (*[f"legacy-{field}" for field in DIARY_TEXT_FIELDS], diary["id"]),
        )
        conn.commit()
    legacy_response = client.get(f"/api/diaries?user_id={user_id}", headers=headers)
    assert legacy_response.status_code == 200
    legacy_item = legacy_response.get_json()["data"]["items"][0]
    for field in DIARY_TEXT_FIELDS:
        assert legacy_item[field] == f"legacy-{field}"


def test_owner_claim_concurrency_has_one_winner_and_one_conflict(app, monkeypatch):
    auth = importlib.import_module("routes.auth")
    database = importlib.import_module("database")
    preflight_barrier = Barrier(2)
    original_claimed = auth._owner_claimed

    def synchronized_preflight(conn, **kwargs):
        claimed = original_claimed(conn, **kwargs)
        if kwargs.get("include_lock", True) and not claimed:
            preflight_barrier.wait(timeout=15)
        return claimed

    monkeypatch.setattr(auth, "_owner_claimed", synchronized_preflight)
    client = app.test_client()
    _, first_headers = _wechat_login(client, "w602-owner-first")
    _, second_headers = _wechat_login(client, "w602-owner-second")

    def claim(headers):
        return app.test_client().post(
            "/api/auth/owner-claim",
            headers=headers,
            json={"code": "w602-owner-claim-code-20261201"},
        )

    with ThreadPoolExecutor(max_workers=2) as pool:
        responses = list(pool.map(claim, (first_headers, second_headers)))

    assert sorted(response.status_code for response in responses) == [200, 409]
    with database.get_connection() as conn:
        assert conn.execute("SELECT COUNT(*) AS count FROM users WHERE role = 'admin'").fetchone()["count"] == 1
        assert conn.execute("SELECT COUNT(*) AS count FROM owner_claim_locks").fetchone()["count"] == 1
        assert conn.execute("SELECT COUNT(*) AS count FROM audit_logs WHERE action = 'owner_claimed'").fetchone()["count"] == 1
        assert conn.execute("SELECT COUNT(*) AS count FROM explicit_schema_migrations WHERE version = ?", ("2026_12_01_087",)).fetchone()["count"] == 1


def test_weekly_get_is_read_only_and_post_is_period_idempotent(app):
    client = app.test_client()
    user_id, headers = _wechat_login(client, "w602-weekly-user")
    week_start = "2026-11-30"
    database = importlib.import_module("database")

    with database.get_connection() as conn:
        before = conn.execute(
            "SELECT COUNT(*) AS count FROM weekly_reports WHERE user_id = ? AND week_start = ?",
            (user_id, week_start),
        ).fetchone()["count"]
    get_ids = []
    for _ in range(3):
        response = client.get(f"/api/weekly-report?week_start={week_start}", headers=headers)
        assert response.status_code == 200, response.get_json()
        get_data = response.get_json()["data"]
        assert get_data["week_start"] == week_start
        get_ids.append(get_data["id"])
    assert len(set(get_ids)) == 1
    assert get_ids[0] == f"weekly-view:{user_id}:{week_start}"
    with database.get_connection() as conn:
        after_get = conn.execute(
            "SELECT COUNT(*) AS count FROM weekly_reports WHERE user_id = ? AND week_start = ?",
            (user_id, week_start),
        ).fetchone()["count"]
    assert after_get == before

    post_headers = {**headers, "Idempotency-Key": "w602-weekly-idempotency"}
    first = client.post(
        f"/api/weekly-report?week_start={week_start}",
        headers=post_headers,
        json={"week_start": week_start},
    )
    assert first.status_code == 201, first.get_json()
    first_data = first.get_json()["data"]
    second = client.post(
        f"/api/weekly-report?week_start={week_start}",
        headers=post_headers,
        json={"week_start": week_start},
    )
    assert second.status_code == 200, second.get_json()
    assert second.get_json()["data"]["id"] == first_data["id"]
    with database.get_connection() as conn:
        count = conn.execute(
            "SELECT COUNT(*) AS count FROM weekly_reports WHERE user_id = ? AND week_start = ?",
            (user_id, week_start),
        ).fetchone()["count"]
    assert count == 1


def test_worksheet_detail_uses_id_lookup_and_profile_models_are_cached(app, tmp_path, monkeypatch):
    assessments = importlib.import_module("routes.assessments")
    statements = []
    original_get_connection = assessments.get_connection

    @contextmanager
    def traced_connection(*args, **kwargs):
        with original_get_connection(*args, **kwargs) as conn:
            conn.set_trace_callback(statements.append)
            yield conn

    monkeypatch.setattr(assessments, "get_connection", traced_connection)
    response = app.test_client().get("/api/assessments/student_profile_v1")
    assert response.status_code == 200, response.get_json()
    worksheet_queries = [
        " ".join(sql.upper().split())
        for sql in statements
        if "ASSESSMENT_WORKSHEETS" in sql.upper() and sql.lstrip().upper().startswith("SELECT")
    ]
    assert len(worksheet_queries) == 1
    assert "WHERE ID =" in worksheet_queries[0]
    assert "ORDER BY DISPLAY_TITLE" not in worksheet_queries[0]

    profile_dir = tmp_path / "profiles"
    profile_dir.mkdir()
    profile_path = profile_dir / "w602-profile.json"
    profile_path.write_text(json.dumps({"model_id": "w602-profile", "clusters": []}), encoding="utf-8")
    app.config["CONTENT_DIR"] = tmp_path
    training_plan = importlib.import_module("routes.training_plan")
    training_plan = importlib.reload(training_plan)
    reads = []
    original_read_text = Path.read_text

    def tracked_read_text(path, *args, **kwargs):
        if Path(path) == profile_path:
            reads.append(Path(path))
        return original_read_text(path, *args, **kwargs)

    monkeypatch.setattr(Path, "read_text", tracked_read_text)
    with app.app_context():
        first = training_plan._load_profile_models()
        first["w602-profile"]["clusters"].append({"cluster_id": "w602-mutated"})
        second = training_plan._load_profile_models()
    assert second["w602-profile"]["clusters"] == []
    assert reads == [profile_path]


def test_audit_chain_supports_batch_pages_and_detects_cross_page_tampering(app):
    database = importlib.import_module("database")
    with database.get_connection() as conn:
        base_count = conn.execute("SELECT COUNT(*) AS count FROM audit_logs").fetchone()["count"]
        audit_ids = [
            database.write_audit_log(
                conn,
                action=f"w602_audit_{index}",
                actor_id="w602-admin",
                target_type="w602",
                target_id=str(index),
                metadata={"index": index},
            )
            for index in range(5)
        ]
        conn.commit()
        valid = database.verify_audit_chain(conn, batch_size=2)
        assert valid["valid"] is True
        assert valid["checked_count"] == base_count + 5
        conn.execute(
            "UPDATE audit_logs SET action = 'w602_tampered' WHERE id = ?",
            (audit_ids[3],),
        )
        conn.commit()
        tampered = database.verify_audit_chain(conn, batch_size=2)
    assert tampered["valid"] is False
    assert tampered["checked_count"] == base_count + 4
    assert tampered["first_invalid_audit_id"] == audit_ids[3]
    assert tampered["reason"] == "audit_chain_mismatch"


def test_auth_helpers_default_to_no_legacy_header_and_admin_token_uses_compare_digest(app):
    auth_utils = importlib.import_module("routes.auth_utils")
    utils = importlib.import_module("routes.utils")
    for name in AUTH_HELPERS:
        parameter = inspect.signature(getattr(auth_utils, name)).parameters["allow_legacy_admin"]
        assert parameter.default is False, name
    assert "hmac.compare_digest" in inspect.getsource(utils.require_admin_token)
    app.config["LEGACY_ADMIN_TOKEN_ENABLED"] = True
    with app.test_request_context(headers={"X-Admin-Token": app.config["ADMIN_EXPORT_TOKEN"]}):
        assert auth_utils._resolve_actor_uncached() is None
        assert auth_utils.get_current_actor(allow_legacy_admin=True)["legacy_auth"] is True
        assert auth_utils.get_current_actor() is None
        for resolve in (
            auth_utils.require_login,
            lambda: auth_utils.require_role("admin"),
            lambda: auth_utils.require_capability("research.export"),
        ):
            with pytest.raises(auth_utils.AuthError):
                resolve()
    with app.test_request_context(headers={"X-Admin-Token": "无效令牌"}):
        with pytest.raises(ValueError):
            utils.require_admin_token()


def test_named_admin_works_and_legacy_header_requires_explicit_operational_opt_in(app, tmp_path, monkeypatch):
    client = app.test_client()
    named_admin_headers = _named_admin_headers(app)
    operational_endpoint = "/api/auth/admin-create-account"
    named_operation = client.post(
        operational_endpoint,
        headers=named_admin_headers,
        json={
            "username": "w602-named-created",
            "password": "W602adminpass!",
            "role": "researcher",
        },
    )
    assert named_operation.status_code == 201, named_operation.get_json()

    legacy_headers = {"X-Admin-Token": "w602-admin-export-token-32-characters"}
    disabled_operation = client.post(
        operational_endpoint,
        headers=legacy_headers,
        json={
            "username": "w602-legacy-disabled",
            "password": "W602adminpass!",
            "role": "researcher",
        },
    )
    assert disabled_operation.status_code == 401, disabled_operation.get_json()

    # In default public_2c mode, /api/admin/export is physically absent (404).
    assert client.get("/api/admin/export?type=diaries", headers=named_admin_headers).status_code == 404

    # In internal_admin mode, named admin works and legacy header requires explicit opt-in.
    monkeypatch.setenv("DEPLOYMENT_CHANNEL", "internal_admin")
    app_module = importlib.import_module("app")
    admin_app = app_module.create_app(
        config_overrides={
            "TESTING": True,
            "APP_ENV": "development",
            "DEPLOYMENT_CHANNEL": "internal_admin",
            "DB_PROVIDER": "sqlite",
            "DATABASE_PATH": str(tmp_path / "w602.sqlite3"),
            "CONTENT_DIR": str(ROOT / "content"),
            "LEGACY_ADMIN_TOKEN_ENABLED": False,
        }
    )
    admin_client = admin_app.test_client()
    named_response = admin_client.get("/api/admin/export?type=diaries", headers=named_admin_headers)
    assert named_response.status_code == 200

    disabled = admin_client.get("/api/admin/export?type=diaries", headers=legacy_headers)
    assert disabled.status_code == 401
    app.config["LEGACY_ADMIN_TOKEN_ENABLED"] = True
    admin_app.config["LEGACY_ADMIN_TOKEN_ENABLED"] = True

    enabled_operation = client.post(
        operational_endpoint,
        headers=legacy_headers,
        json={
            "username": "w602-legacy-enabled",
            "password": "W602adminpass!",
            "role": "researcher",
        },
    )
    assert enabled_operation.status_code == 201, enabled_operation.get_json()
    enabled = admin_client.get("/api/admin/export?type=diaries", headers=legacy_headers)
    assert enabled.status_code == 200


def _load_production_config(monkeypatch):
    _clear_backend_modules()
    values = {
        "APP_ENV": "staging",
        "ALLOWED_ORIGINS": "https://example.test",
        "ADMIN_EXPORT_TOKEN": "w602-production-admin-token-32-characters",
        "SESSION_SECRET_KEY": "w602-production-session-key-32-characters",
        "SECRET_KEY": "w602-production-session-key-32-characters",
        "PHONE_HASH_PEPPER": "w602-production-phone-pepper-32-characters",
        "ANONYMIZATION_SALT": "w602-production-anonymization-32-characters",
        "DATA_ENCRYPTION_KEY": "w602-production-encryption-key-32-characters",
    }
    for key, value in values.items():
        monkeypatch.setenv(key, value)
    return importlib.import_module("config")


def test_non_dev_rejects_default_or_reused_crypto_keys(monkeypatch):
    config = _load_production_config(monkeypatch)
    default_pairs = (
        ("SESSION_SECRET_KEY", "DEFAULT_SECRET_KEY"),
        ("PHONE_HASH_PEPPER", "DEFAULT_PHONE_HASH_PEPPER"),
        ("ANONYMIZATION_SALT", "DEFAULT_ANONYMIZATION_SALT"),
        ("DATA_ENCRYPTION_KEY", "DEFAULT_DATA_ENCRYPTION_KEY"),
    )
    for key, default_name in default_pairs:
        original = getattr(config.Config, key)
        setattr(config.Config, key, getattr(config, default_name))
        try:
            with pytest.raises(RuntimeError):
                config.Config._validate_environment_security()
        finally:
            setattr(config.Config, key, original)

    original = config.Config.PHONE_HASH_PEPPER
    config.Config.PHONE_HASH_PEPPER = config.Config.SESSION_SECRET_KEY
    try:
        with pytest.raises(RuntimeError):
            config.Config._validate_environment_security()
    finally:
        config.Config.PHONE_HASH_PEPPER = original


def test_aes_gcm_rejects_tampered_diary_ciphertext(app):
    crypto = importlib.import_module("services.field_crypto_service")
    with app.app_context():
        encrypted = crypto.encrypt_field("W602_SECRET_TEXT")
        packed = bytearray(base64.urlsafe_b64decode(encrypted[3:]))
        packed[-1] ^= 1
        tampered = "v1:" + base64.urlsafe_b64encode(packed).decode("ascii")
        with pytest.raises(Exception):
            crypto.decrypt_field(tampered)


def test_anonymous_identifier_is_salted_hmac_and_changes_with_salt(app):
    crypto = importlib.import_module("services.field_crypto_service")
    with app.app_context():
        first = crypto.anonymized_digest("w602-user")
        expected = hmac.new(
            app.config["ANONYMIZATION_SALT"].encode("utf-8"),
            b"w602-user",
            hashlib.sha256,
        ).hexdigest()
        assert first == expected
        assert len(first) == 64
        app.config["ANONYMIZATION_SALT"] = "w602-rotated-anonymization-salt-32"
        assert crypto.anonymized_digest("w602-user") != first
