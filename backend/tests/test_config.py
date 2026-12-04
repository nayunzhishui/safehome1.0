import importlib
import hashlib
import os
import sys
from pathlib import Path

import pytest
from conftest import admin_bearer_headers


PROJECT_ROOT = Path(__file__).resolve().parents[2]
BACKEND_ROOT = PROJECT_ROOT / "backend"


def _clear_backend_modules():
    sys.path.insert(0, str(BACKEND_ROOT))
    for name in list(sys.modules):
        if name in {"app", "config", "database", "models"} or name.startswith("routes.") or name.startswith("services."):
            sys.modules.pop(name, None)


def _configure_production_mysql(monkeypatch):
    host = "mysql.internal.example"
    monkeypatch.setenv("PHONE_HASH_PEPPER", "phone-test-pepper-independent-32-characters")
    monkeypatch.setenv("ANONYMIZATION_SALT", "anonymous-test-salt-independent-32-characters")
    monkeypatch.setenv("DATA_ENCRYPTION_KEY", "encryption-test-key-independent-32-characters")
    monkeypatch.delenv("SESSION_SECRET_KEY", raising=False)
    monkeypatch.setenv("APP_ENV", "production")
    monkeypatch.setenv("DB_PROVIDER", "mysql")
    monkeypatch.setenv("MYSQL_HOST", host)
    monkeypatch.setenv("MYSQL_PORT", "3306")
    monkeypatch.setenv("MYSQL_USER", "safehome_runtime")
    monkeypatch.setenv("MYSQL_PASSWORD", "fixture-password")
    monkeypatch.setenv("MYSQL_DATABASE", "safehome")
    monkeypatch.setenv("DATABASE_DATA_WATERMARK", "participant_production")
    monkeypatch.setenv("DB_PROFILE_APPROVAL_ID", "approval-fixture-001")
    monkeypatch.setenv("DB_APPROVED_HOST_SHA256", hashlib.sha256(host.encode()).hexdigest())
    monkeypatch.setenv("DB_APPROVED_DATABASE", "safehome")
    monkeypatch.setenv("DB_APPROVED_PORT", "3306")
    monkeypatch.setenv("DB_APPROVED_MIGRATION_HEAD", "2026_08_24_063+2026_11_08_079")
    monkeypatch.setenv("MYSQL_SSL_CA", str(Path(__file__)))
    monkeypatch.setenv("MYSQL_SSL_VERIFY_IDENTITY", "1")
    monkeypatch.setenv("MYSQL_TLS_MIN_VERSION", "TLSv1.2")
    monkeypatch.setenv("OPERATIONS_HEALTH_TOKEN", "production-operations-health-token")
    monkeypatch.delenv("ALLOW_PRODUCTION_SQLITE", raising=False)


def test_production_requires_operations_health_token(monkeypatch):
    _clear_backend_modules()
    _configure_production_mysql(monkeypatch)
    monkeypatch.delenv("OPERATIONS_HEALTH_TOKEN", raising=False)
    module = importlib.import_module("config")

    with pytest.raises(RuntimeError, match="必须配置 OPERATIONS_HEALTH_TOKEN"):
        module.Config.validate()


def test_production_mysql_accepts_no_ca_without_disabling_other_checks(monkeypatch):
    _clear_backend_modules()
    _configure_production_mysql(monkeypatch)
    monkeypatch.delenv("MYSQL_SSL_CA", raising=False)
    monkeypatch.setenv("ADMIN_EXPORT_TOKEN", "production-test-token")
    monkeypatch.setenv("SECRET_KEY", "production-test-secret-key-32-chars")
    module = importlib.import_module("config")
    module.Config.validate()
    monkeypatch.setattr(module.Config, "OPERATIONS_HEALTH_TOKEN", "")
    with pytest.raises(RuntimeError, match="必须配置 OPERATIONS_HEALTH_TOKEN"):
        module.Config.validate()


def test_production_rejects_default_admin_export_token(tmp_path, monkeypatch):
    _clear_backend_modules()
    _configure_production_mysql(monkeypatch)
    monkeypatch.delenv("ADMIN_EXPORT_TOKEN", raising=False)
    monkeypatch.setenv("SECRET_KEY", "production-test-secret-key-32-chars")
    monkeypatch.setenv("DATABASE_PATH", str(tmp_path / "safehome-test.sqlite3"))
    monkeypatch.setenv("CONTENT_DIR", str(PROJECT_ROOT / "content"))

    with pytest.raises(RuntimeError, match="生产环境禁止使用默认 ADMIN_EXPORT_TOKEN"):
        importlib.import_module("app")


def test_production_requires_explicit_db_provider(tmp_path, monkeypatch):
    _clear_backend_modules()
    monkeypatch.setenv("APP_ENV", "production")
    monkeypatch.delenv("DB_PROVIDER", raising=False)
    monkeypatch.setenv("ADMIN_EXPORT_TOKEN", "production-test-token")
    monkeypatch.setenv("DATABASE_PATH", str(tmp_path / "safehome-test.sqlite3"))
    monkeypatch.setenv("CONTENT_DIR", str(PROJECT_ROOT / "content"))

    with pytest.raises(RuntimeError, match="生产环境必须显式配置 DB_PROVIDER"):
        importlib.import_module("app")


def test_production_sqlite_is_rejected_even_with_legacy_override(tmp_path, monkeypatch):
    _clear_backend_modules()
    monkeypatch.setenv("APP_ENV", "production")
    monkeypatch.setenv("DB_PROVIDER", "sqlite")
    monkeypatch.setenv("ALLOW_PRODUCTION_SQLITE", "1")
    monkeypatch.setenv("ADMIN_EXPORT_TOKEN", "production-test-token")
    monkeypatch.setenv("DATABASE_PATH", str(tmp_path / "safehome-test.sqlite3"))
    monkeypatch.setenv("CONTENT_DIR", str(PROJECT_ROOT / "content"))

    with pytest.raises(RuntimeError, match="只允许 MySQL"):
        importlib.import_module("app")


def test_explicit_admin_export_token_requires_legacy_opt_in(tmp_path, monkeypatch):
    _clear_backend_modules()
    monkeypatch.setenv("DEPLOYMENT_CHANNEL", "internal_admin")
    monkeypatch.setenv("APP_ENV", "testing")
    monkeypatch.setenv("DB_PROVIDER", "sqlite")
    monkeypatch.setenv("ADMIN_EXPORT_TOKEN", "production-test-token")
    monkeypatch.setenv("LEGACY_ADMIN_TOKEN_ENABLED", "1")
    monkeypatch.setenv("SECRET_KEY", "production-test-secret-key-32-chars")
    monkeypatch.setenv("DATABASE_PATH", str(tmp_path / "safehome-test.sqlite3"))
    monkeypatch.setenv("CONTENT_DIR", str(PROJECT_ROOT / "content"))

    module = importlib.import_module("app")
    client = module.app.test_client()

    unauthorized = client.get("/api/admin/export?type=diaries", headers={"X-Admin-Token": "safehome-local-admin-token"})
    legacy_rejected = client.get("/api/admin/export?type=diaries", headers={"X-Admin-Token": "production-test-token"})
    authorized = client.get("/api/admin/export?type=diaries", headers=admin_bearer_headers(module.app))

    assert unauthorized.status_code == 401
    assert legacy_rejected.status_code == 401
    assert authorized.status_code == 200


def test_production_rejects_default_secret_key(tmp_path, monkeypatch):
    _clear_backend_modules()
    _configure_production_mysql(monkeypatch)
    monkeypatch.setenv("ADMIN_EXPORT_TOKEN", "production-test-token")
    monkeypatch.delenv("SECRET_KEY", raising=False)
    monkeypatch.setenv("DATABASE_PATH", str(tmp_path / "safehome-test.sqlite3"))
    monkeypatch.setenv("CONTENT_DIR", str(PROJECT_ROOT / "content"))

    with pytest.raises(RuntimeError, match="独立强密钥 SESSION_SECRET_KEY"):
        importlib.import_module("app")


def test_production_rejects_short_secret_key(tmp_path, monkeypatch):
    _clear_backend_modules()
    _configure_production_mysql(monkeypatch)
    monkeypatch.setenv("ADMIN_EXPORT_TOKEN", "production-test-token")
    monkeypatch.setenv("SECRET_KEY", "short-secret")
    monkeypatch.setenv("DATABASE_PATH", str(tmp_path / "safehome-test.sqlite3"))
    monkeypatch.setenv("CONTENT_DIR", str(PROJECT_ROOT / "content"))

    with pytest.raises(RuntimeError, match="独立强密钥 SESSION_SECRET_KEY"):
        importlib.import_module("app")


def test_guarded_production_features_require_explicit_unlock(tmp_path, monkeypatch):
    _clear_backend_modules()
    monkeypatch.setenv("APP_ENV", "testing")
    monkeypatch.setenv("AI_QA_ENABLED", "1")
    monkeypatch.delenv("PRODUCTION_FEATURES_UNLOCKED", raising=False)
    monkeypatch.setenv("DATABASE_PATH", str(tmp_path / "safehome-test.sqlite3"))
    monkeypatch.setenv("CONTENT_DIR", str(PROJECT_ROOT / "content"))

    with pytest.raises(RuntimeError, match="PRODUCTION_FEATURES_UNLOCKED"):
        importlib.import_module("app")


def test_guarded_production_features_can_be_opened_with_explicit_unlock(
    tmp_path, monkeypatch
):
    _clear_backend_modules()
    monkeypatch.setenv("APP_ENV", "testing")
    monkeypatch.setenv("PRODUCTION_FEATURES_UNLOCKED", "1")
    monkeypatch.setenv("AI_QA_ENABLED", "1")
    monkeypatch.setenv("AI_QA_SANDBOX_ENABLED", "1")
    monkeypatch.setenv("OFFLINE_EXTERNAL_INGEST_ENABLED", "1")
    monkeypatch.setenv("RESEARCH_METHODOLOGY_FORMAL_FREEZE_ALLOWED", "1")
    monkeypatch.setenv("RESEARCH_OUTCOME_ANALYSIS_ALLOWED", "1")
    monkeypatch.setenv("RELIABILITY_GRADUAL_RELEASE_ENABLED", "1")
    monkeypatch.setenv("RELIABILITY_PRODUCTION_SLO_FROZEN", "1")
    monkeypatch.setenv("OPERATIONS_PRODUCTION_RELEASE_ENABLED", "1")
    monkeypatch.setenv("DATABASE_PATH", str(tmp_path / "safehome-test.sqlite3"))
    monkeypatch.setenv("CONTENT_DIR", str(PROJECT_ROOT / "content"))

    module = importlib.import_module("app")

    assert module.app.config["PRODUCTION_FEATURES_UNLOCKED"] is True
    assert module.app.config["AI_QA_ENABLED"] is True
    assert module.app.config["OPERATIONS_PRODUCTION_RELEASE_ENABLED"] is True


def test_production_ai_flag_is_forced_closed_even_when_requested(tmp_path, monkeypatch):
    _clear_backend_modules()
    _configure_production_mysql(monkeypatch)
    monkeypatch.setenv("ADMIN_EXPORT_TOKEN", "production-test-token")
    monkeypatch.setenv("SECRET_KEY", "production-test-secret-key-32-chars")
    monkeypatch.setenv("PRODUCTION_FEATURES_UNLOCKED", "1")
    monkeypatch.setenv("AI_QA_ENABLED", "1")
    monkeypatch.setenv("AI_QA_PROVIDER", "fake")
    monkeypatch.setenv("DATABASE_PATH", str(tmp_path / "safehome-test.sqlite3"))
    monkeypatch.setenv("CONTENT_DIR", str(PROJECT_ROOT / "content"))

    config = importlib.import_module("config")

    assert config.Config.AI_QA_REQUESTED_ENABLED is True
    assert config.Config.AI_QA_ENABLED is False
    assert config.Config.AI_QA_SANDBOX_ENABLED is False
    assert config.Config.AI_QA_REAL_PROVIDER_ENABLED is False
