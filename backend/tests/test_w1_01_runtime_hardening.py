import builtins
import importlib
import importlib.util
import json
import os
import sys
from pathlib import Path

import pytest


ROOT = Path(__file__).resolve().parents[2]
BACKEND = ROOT / "backend"


def _clear_backend(monkeypatch):
    monkeypatch.syspath_prepend(str(BACKEND))
    for name in list(sys.modules):
        if name in {"app", "config", "database", "models"} or name.startswith(("routes.", "services.")):
            sys.modules.pop(name, None)


@pytest.fixture
def guard(monkeypatch):
    spec = importlib.util.spec_from_file_location("w1_runtime_guard", ROOT / "deploy/verify_rc0810_f03_images.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    for name in list(os.environ):
        if name.endswith("_ENABLED") or name in {"PRODUCTION_FEATURES_UNLOCKED", "OFFLINE_PRODUCTION_REPLACEMENT_ALLOWED", "RESEARCH_METHODOLOGY_FORMAL_FREEZE_ALLOWED", "RESEARCH_OUTCOME_ANALYSIS_ALLOWED"}:
            monkeypatch.delenv(name, raising=False)
    monkeypatch.setenv("APP_ENV", "production")
    monkeypatch.delenv("SECRET_KEY", raising=False)
    monkeypatch.delenv("PRIVACY_TOMBSTONE_SECRET", raising=False)
    return module.guard_runtime


def test_production_guard_allows_commerce_and_privacy_with_real_prerequisites(guard, monkeypatch):
    monkeypatch.setenv("COMMERCE_ENABLED", "1")
    monkeypatch.setenv("SECRET_KEY", "w1-commerce-secret-at-least-32-characters")
    monkeypatch.setenv("PRIVACY_EXECUTION_ENABLED", "1")
    assert guard("production") == []
    monkeypatch.setenv("PRIVACY_PRODUCTION_EXECUTION_ENABLED", "1")
    monkeypatch.setenv("PRIVACY_TOMBSTONE_SECRET", "t" * 32)
    assert guard("production") == []


@pytest.mark.parametrize("secret", [None, "safehome-local-dev-secret", "s" * 31])
def test_production_guard_rejects_unsafe_commerce_secret(guard, monkeypatch, secret):
    monkeypatch.setenv("COMMERCE_ENABLED", "1")
    if secret is not None:
        monkeypatch.setenv("SECRET_KEY", secret)
    assert any("SECRET_KEY" in error for error in guard("production"))


@pytest.mark.parametrize("execution,secret,expected", [
    ("0", "t" * 32, "requires PRIVACY_EXECUTION_ENABLED"),
    ("1", None, "PRIVACY_TOMBSTONE_SECRET"),
    ("1", "t" * 31, "PRIVACY_TOMBSTONE_SECRET"),
])
def test_production_guard_rejects_missing_privacy_prerequisites(guard, monkeypatch, execution, secret, expected):
    monkeypatch.setenv("PRIVACY_PRODUCTION_EXECUTION_ENABLED", "1")
    monkeypatch.setenv("PRIVACY_EXECUTION_ENABLED", execution)
    if secret is not None:
        monkeypatch.setenv("PRIVACY_TOMBSTONE_SECRET", secret)
    assert any(expected in error for error in guard("production"))


@pytest.mark.parametrize("flag", ["AI_QA_ENABLED", "OFFLINE_PRODUCTION_REPLACEMENT_ALLOWED", "RELIABILITY_FAULT_INJECTION_ENABLED"])
def test_production_guard_still_rejects_locked_capabilities(guard, monkeypatch, flag):
    monkeypatch.setenv(flag, "1")
    assert f"production: runtime override rejected for {flag}" in guard("production")


@pytest.fixture
def app_module(tmp_path, monkeypatch):
    _clear_backend(monkeypatch)
    monkeypatch.setenv("APP_ENV", "testing")
    monkeypatch.setenv("DB_PROVIDER", "sqlite")
    monkeypatch.setenv("DATABASE_PATH", str(tmp_path / "w1-runtime.sqlite3"))
    monkeypatch.setenv("DATABASE_DATA_WATERMARK", "local_fake_only")
    monkeypatch.setenv("CONTENT_DIR", str(ROOT / "content"))
    monkeypatch.setenv("SECRET_KEY", "w1-test-secret-at-least-32-characters")
    for name in ("SESSION_SECRET_KEY", "PHONE_HASH_PEPPER", "ANONYMIZATION_SALT", "DATA_ENCRYPTION_KEY"):
        monkeypatch.setenv(name, f"w1-independent-{name}-test-key-at-least-32-characters")
    monkeypatch.setenv("ADMIN_EXPORT_TOKEN", "w1-admin-token")
    return importlib.import_module("app")


def _observability_count(database):
    with database.get_connection() as conn:
        return conn.execute("SELECT COUNT(*) AS count FROM observability_events").fetchone()["count"]


def test_requests_only_log_json_without_database_or_success_json_parsing(app_module, monkeypatch, capsys):
    app = app_module.app
    app_module.configure_logging(app)
    database = importlib.import_module("database")
    auth = importlib.import_module("routes.auth_utils")
    reliability = importlib.import_module("services.reliability_service")
    metrics = importlib.import_module("services.runtime_metrics")
    before_rows = _observability_count(database)
    before_responses = metrics.snapshot()["api_responses_total"]
    app.add_url_rule("/w1-json", endpoint="w1_json", view_func=lambda: {"payload": "data" * 16384})
    app.add_url_rule("/w1-redirect", endpoint="w1_redirect", view_func=lambda: ("", 302, {"Location": "/healthz"}))
    app.add_url_rule("/w1-range", endpoint="w1_range", view_func=lambda: app.response_class(iter([b"video"]), status=206, mimetype="video/mp4"))

    def forbidden(*args, **kwargs):
        pytest.fail("request completion must not read the registry, resolve actors, access the database or deserialize successful responses")

    with monkeypatch.context() as scoped:
        scoped.setattr(app.response_class, "get_json", forbidden)
        scoped.setattr(auth, "get_current_actor", forbidden)
        scoped.setattr(auth, "get_connection", forbidden)
        scoped.setattr(app_module, "get_connection", forbidden)
        scoped.setattr(database, "get_connection", forbidden)
        scoped.setattr(reliability, "_registry", forbidden)
        capsys.readouterr()
        client = app.test_client()
        paths = ["/healthz", "/w1-json", "/healthz", "/w1-json", "/w1-redirect", "/w1-range"]
        for path in paths:
            response = client.get(path, headers={"X-Request-ID": "w1-request", "X-Retry-Count": "2"})
            assert response.status_code < 400
            response.close()
        captured = capsys.readouterr()
    events = [json.loads(line) for line in captured.out.splitlines()]
    assert len(events) == len(paths)
    assert captured.err == ""
    for path, event in zip(paths, events):
        assert event == {
            "event": "http_request", "request_id": "w1-request", "method": "GET", "path": path,
            "status": event["status"], "duration_ms": event["duration_ms"],
            "actor_scope": "anonymous", "error_code": None, "retry_count": 2,
        }
        assert event["duration_ms"] >= 0
    assert _observability_count(database) == before_rows
    assert metrics.snapshot()["api_responses_total"] - before_responses == len(paths)


def test_json_errors_log_error_code_and_cached_actor_only(app_module, monkeypatch, capsys):
    from flask import g

    app = app_module.app
    app_module.configure_logging(app)
    original = app.response_class.get_json
    parsed_statuses = []

    def track_json(response, *args, **kwargs):
        parsed_statuses.append(response.status_code)
        return original(response, *args, **kwargs)

    def cached_error():
        g._safehome_actor_cache = {True: ({"id": "not-logged", "role": "parent"}, None)}
        return {"error": {"code": "validation_error", "message": "not-logged"}}, 400

    app.add_url_rule("/w1-error", view_func=cached_error)
    app.add_url_rule("/w1-text-error", view_func=lambda: ("not-logged", 400))
    monkeypatch.setattr(app.response_class, "get_json", track_json)
    capsys.readouterr()
    client = app.test_client()
    assert client.get("/w1-error", headers={"X-Retry-Count": "invalid"}).status_code == 400
    assert client.get("/not-found").status_code == 404
    assert client.get("/w1-text-error").status_code == 400
    events = [json.loads(line) for line in capsys.readouterr().out.splitlines() if line.startswith("{")]
    assert parsed_statuses == [400, 404]
    assert [event["error_code"] for event in events] == ["validation_error", "not_found", None]
    assert [event["actor_scope"] for event in events] == ["parent", "anonymous", "anonymous"]
    assert events[0]["retry_count"] == 0
    assert "not-logged" not in json.dumps(events)
    assert _observability_count(importlib.import_module("database")) == 0


def test_cors_preflight_allows_patch_override(app_module):
    response = app_module.app.test_client().options("/api/auth/me")
    assert "X-HTTP-Method-Override" in response.headers["Access-Control-Allow-Headers"].split(", ")


def test_factory_overrides_do_not_mutate_defaults_or_other_databases(app_module, tmp_path):
    config = importlib.import_module("config")
    database = importlib.import_module("database")
    defaults = {name: getattr(config.Config, name) for name in ("DATABASE_PATH", "SECRET_KEY", "ADMIN_EXPORT_TOKEN")}
    first = app_module.create_app(config_overrides={
        "DATABASE_PATH": tmp_path / "first.sqlite3", "SECRET_KEY": "first-secret", "ADMIN_EXPORT_TOKEN": "first-token",
    })
    second = app_module.create_app(config_overrides={"DATABASE_PATH": tmp_path / "second.sqlite3"})
    for name, value in defaults.items():
        assert getattr(config.Config, name) == value
        assert app_module.app.config[name] == value
        if name != "DATABASE_PATH":
            assert second.config[name] == value
    for app in (app_module.app, first, second):
        with app.app_context(), database.get_connection() as conn:
            path = conn.execute("PRAGMA database_list").fetchone()["file"]
            assert Path(path) == app.config["DATABASE_PATH"]
        assert app.test_client().get("/readyz").status_code == 200


def test_factory_validates_effective_overrides_without_poisoning_defaults(app_module):
    config = importlib.import_module("config")
    with pytest.raises(RuntimeError, match="SECRET_KEY"):
        app_module.create_app(config_overrides={"APP_ENV": "staging", "SECRET_KEY": config.DEFAULT_SECRET_KEY}, init_database=False)
    assert config.Config.APP_ENV == "testing"
    assert config.Config.SECRET_KEY == app_module.app.config["SECRET_KEY"]
    assert app_module.create_app(init_database=False).config["APP_ENV"] == "testing"


def test_factory_auth_and_minor_gates_use_instance_configuration(app_module):
    auth = importlib.import_module("routes.auth_utils")
    safeguards = importlib.import_module("services.participant_safeguard_service")
    isolated = app_module.create_app(config_overrides={
        "APP_ENV": "validation", "DATABASE_DATA_WATERMARK": "synthetic_validation_only",
        "LEGACY_ADMIN_TOKEN_ENABLED": None, "MINOR_SAFEGUARDS_ENFORCED": True,
    }, init_database=False)
    with isolated.test_request_context():
        assert auth.legacy_admin_token_enabled() is False
        assert safeguards.safeguards_enforced() is True
        with pytest.raises(auth.AuthError):
            auth.resolve_actor_user_id(allow_dev_fallback=True)
    with app_module.app.test_request_context():
        assert auth.legacy_admin_token_enabled() is False
        assert safeguards.safeguards_enforced() is False


def test_minor_guard_preserves_defaults_outside_app_context(monkeypatch):
    _clear_backend(monkeypatch)
    monkeypatch.setenv("APP_ENV", "development")
    safeguards = importlib.import_module("services.participant_safeguard_service")
    assert safeguards.safeguards_enforced() is False


def test_factory_validation_accepts_explicit_override_path(app_module, monkeypatch, tmp_path):
    config = importlib.import_module("config")
    monkeypatch.setattr(config.Config, "DATABASE_PATH_EXPLICIT", False)
    isolated = app_module.create_app(config_overrides={
        "APP_ENV": "validation", "DATABASE_PATH": tmp_path / "explicit-validation.sqlite3",
        "DATABASE_DATA_WATERMARK": "synthetic_validation_only",
    }, init_database=False)
    assert isolated.config["DATABASE_PATH_EXPLICIT"] is True
    assert config.Config.DATABASE_PATH_EXPLICIT is False


def test_factory_production_accepts_explicit_override_provider(app_module, monkeypatch):
    config = importlib.import_module("config")
    monkeypatch.setattr(config, "DB_PROVIDER_ENV_VALUE", None)
    monkeypatch.setattr(config.Config, "DB_PROVIDER_EXPLICIT", False, raising=False)
    monkeypatch.setattr(config, "startup_profile_errors", lambda settings: [])
    monkeypatch.setattr(config, "tls_contract_errors", lambda settings: [])
    isolated = app_module.create_app(config_overrides={
        "APP_ENV": "production", "DB_PROVIDER": "mysql", "SAFETY_SCHEDULER_ENABLED": False,
        "MYSQL_HOST": "synthetic-host", "MYSQL_USER": "synthetic-user",
        "MYSQL_PASSWORD": "synthetic-password", "MYSQL_DATABASE": "synthetic-db",
        "OPERATIONS_HEALTH_TOKEN": "synthetic-health-token",
    }, init_database=False)
    assert isolated.config["DB_PROVIDER_EXPLICIT"] is True
    assert config.Config.DB_PROVIDER_EXPLICIT is False


@pytest.mark.parametrize("env", ["prod", "staging", "preprod"])
@pytest.mark.parametrize("unsafe,expected", [
    ({"SESSION_SECRET_KEY": "safehome-local-dev-secret"}, "SESSION_SECRET_KEY"),
    ({"SESSION_SECRET_KEY": "short"}, "SESSION_SECRET_KEY"),
    ({"ADMIN_EXPORT_TOKEN": "safehome-local-admin-token"}, "默认 ADMIN_EXPORT_TOKEN"),
    ({"ALLOWED_ORIGINS": "*"}, "ALLOWED_ORIGINS"),
])
def test_non_dev_environments_enforce_secrets_and_cors_before_database_profile(monkeypatch, env, unsafe, expected):
    _clear_backend(monkeypatch)
    monkeypatch.setenv("APP_ENV", env)
    monkeypatch.setenv("SECRET_KEY", "w1-valid-secret-at-least-32-characters")
    for name in ("SESSION_SECRET_KEY", "PHONE_HASH_PEPPER", "ANONYMIZATION_SALT", "DATA_ENCRYPTION_KEY"):
        monkeypatch.setenv(name, f"w1-independent-{name}-test-key-at-least-32-characters")
    monkeypatch.setenv("ADMIN_EXPORT_TOKEN", "w1-non-default-admin-token")
    monkeypatch.setenv("ALLOWED_ORIGINS", "https://example.test")
    for name, value in unsafe.items():
        monkeypatch.setenv(name, value)
    config = importlib.import_module("config")
    with pytest.raises(RuntimeError, match=expected):
        config.Config.validate()


@pytest.mark.parametrize("env,expected", [
    ("development", False), ("testing", False), ("test", False), ("local", False), ("validation", False),
    ("production", True), ("prod", True), ("staging", True), ("preprod", True), ("unknown", True), (" STAGING ", True),
])
def test_non_dev_environment_allowlist(monkeypatch, env, expected):
    _clear_backend(monkeypatch)
    assert importlib.import_module("config").is_non_dev_env(env) is expected


def test_reliability_registry_cache_reloads_only_on_mtime_change(tmp_path, monkeypatch):
    _clear_backend(monkeypatch)
    service = importlib.import_module("services.reliability_service")
    path = tmp_path / "registry.json"
    path.write_text('{"version": 1}', encoding="utf-8")
    monkeypatch.setattr(service, "REGISTRY_PATH", path)
    original = Path.read_text
    reads = []

    def track_read(target, *args, **kwargs):
        reads.append(target)
        return original(target, *args, **kwargs)

    monkeypatch.setattr(Path, "read_text", track_read)
    assert service._registry() == {"version": 1}
    assert service._registry() == {"version": 1}
    assert reads == [path]
    before = path.stat()
    path.write_text('{"version": 2}', encoding="utf-8")
    os.utime(path, ns=(before.st_atime_ns, before.st_mtime_ns + 1_000_000_000))
    assert service._registry() == {"version": 2}
    assert reads == [path, path]


@pytest.mark.parametrize("legacy_flag", [None, "1"])
def test_pre_app_bootstrap_never_imports_retired_rag(monkeypatch, legacy_flag):
    _clear_backend(monkeypatch)
    bootstrap = importlib.import_module("services.runtime_bootstrap")
    if legacy_flag is None:
        monkeypatch.delenv("RAG_V2_ENABLED", raising=False)
    else:
        monkeypatch.setenv("RAG_V2_ENABLED", legacy_flag)
    monkeypatch.setattr(bootstrap, "install_mysql_pool", lambda: {"installed": False})
    original = builtins.__import__

    def reject_rag(name, *args, **kwargs):
        assert name != "services.rag_v2_service", "retired RAG must never be imported"
        return original(name, *args, **kwargs)

    monkeypatch.setattr(builtins, "__import__", reject_rag)
    assert bootstrap.install_pre_app() == {"mysql_pool": {"installed": False}}
