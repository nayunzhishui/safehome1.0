"""Synthetic-only regression coverage for the operational database boundary."""

from __future__ import annotations

import importlib
import json
import sqlite3
import sys
from contextlib import closing
from pathlib import Path
from types import SimpleNamespace

import pytest
from flask import Flask, current_app, has_app_context

BACKEND = Path(__file__).resolve().parents[1]
SCRIPTS = ("scripts.task36_migration_recovery", "scripts.task37_r02_migration_evidence")
CRUD = {"SELECT", "INSERT", "UPDATE", "DELETE"}


@pytest.fixture
def db(tmp_path, monkeypatch):
    monkeypatch.syspath_prepend(str(BACKEND))
    monkeypatch.setenv("DB_PROVIDER", "sqlite")
    monkeypatch.setenv("APP_ENV", "testing")
    monkeypatch.setenv("DATABASE_DATA_WATERMARK", "local_fake_only")
    monkeypatch.setenv("DATABASE_PATH", str(tmp_path / "unused.sqlite3"))
    database = importlib.import_module("database")
    app = Flask(__name__, static_folder=None)
    app.config.from_object(database.Config)
    app.config.update(
        APP_ENV="testing", DB_PROVIDER="sqlite", DATABASE_DATA_WATERMARK="local_fake_only",
        DATABASE_PATH=tmp_path / "isolated.sqlite3", DATABASE_PATH_EXPLICIT=True,
        CONTENT_DIR=BACKEND.parent / "content", COMMERCE_ENABLED=False,
        CONTENT_GOVERNANCE_ENABLED=False,
    )
    with app.app_context():
        yield database


@pytest.mark.parametrize("module_name", SCRIPTS)
@pytest.mark.parametrize("source", ["process", "flask", "config", "watermark"])
def test_rehearsal_refuses_inherited_target_before_first_connection(db, module_name, source, monkeypatch, tmp_path):
    script = importlib.import_module(module_name)
    if source == "process":
        monkeypatch.setenv("DB_PROVIDER", "mysql")
    elif source == "flask":
        current_app.config["DB_PROVIDER"] = "mysql"
    elif source == "config":
        monkeypatch.setattr(script.Config, "DB_PROVIDER", "mysql")
    else:
        current_app.config["DATABASE_DATA_WATERMARK"] = "participant_production"

    def unexpected(*_args, **_kwargs):
        pytest.fail("a rejected rehearsal must never touch the database")

    monkeypatch.setattr(script.database, "init_db", unexpected)
    monkeypatch.setattr(sqlite3, "connect", unexpected)
    with pytest.raises(RuntimeError, match="isolated_sqlite_required"):
        script.exercise(tmp_path / "lab")
    assert not (tmp_path / "lab").exists()


@pytest.mark.parametrize("module_name", SCRIPTS)
def test_rehearsal_checks_generated_target_and_never_rebinds_global_config(db, module_name, monkeypatch, tmp_path):
    script = importlib.import_module(module_name)
    inherited = current_app.config["DATABASE_PATH"]
    original = script.Config.DATABASE_PATH
    observed = []

    class StopInspection(Exception):
        pass

    def observe():
        cfg = script.database._runtime_config()
        observed.append((cfg.DB_PROVIDER, cfg.DATABASE_PATH, script.Config.DATABASE_PATH))
        raise StopInspection

    monkeypatch.setattr(script.database, "init_db", observe)
    lab = tmp_path / "lab"
    with pytest.raises(StopInspection):
        script.exercise(lab)
    provider, target, process_path = observed[0]
    assert provider == "sqlite" and target.parent.parent == lab
    assert target != inherited and process_path == original
    assert current_app.config["DATABASE_PATH"] == inherited and script.Config.DATABASE_PATH == original
    assert list(lab.iterdir()) == []


@pytest.mark.parametrize("module_name", SCRIPTS)
def test_rehearsal_rejects_wrong_temp_root(db, module_name, tmp_path, monkeypatch):
    script = importlib.import_module(module_name)
    outsider = tmp_path / "other"
    outsider.mkdir()
    monkeypatch.setattr(script.tempfile, "TemporaryDirectory", lambda **kw: SimpleNamespace(
        name=str(outsider), cleanup=lambda: None,
    ))
    monkeypatch.setattr(script.database, "init_db", lambda: pytest.fail("wrong temp root"))
    with pytest.raises(RuntimeError, match="isolated_sqlite_path_invalid"):
        script.exercise(tmp_path / "lab")
    assert list(outsider.iterdir()) == []


@pytest.mark.parametrize("ready", [True, False])
def test_cli_production_worker_inherits_migration_guard_without_auto_init(db, monkeypatch, capsys, ready):
    worker = importlib.import_module("scripts.run_privacy_self_delete_due")
    monkeypatch.setattr(worker.Config, "validate", lambda: None)
    monkeypatch.setattr(worker.Config, "APP_ENV", "production")
    monkeypatch.setattr(worker.Config, "DB_PROVIDER", "mysql")
    monkeypatch.setattr(worker.Config, "DATABASE_DATA_WATERMARK", "participant_production")
    monkeypatch.setattr(sys, "argv", ["due", "--max-attempts", "1"])
    calls = []

    def check():
        calls.append(("check", current_app.config["APP_ENV"]))
        return {"ok": ready}

    def execute(**kwargs):
        calls.append(("execute", has_app_context() and current_app.config["APP_ENV"]))
        from services.schema_migration_service import apply_pending_schema_migrations

        assert apply_pending_schema_migrations(SimpleNamespace(provider="mysql")) == []
        return {"executed_count": 0, "dry_run": kwargs["dry_run"]}

    # Other suites may reload database while keeping this CLI in sys.modules.
    # Stub its bound module directly so no production-mode test can open a socket.
    monkeypatch.setattr(worker.database, "check_database_health", check)
    monkeypatch.setattr(worker.database, "get_connection", lambda *a, **kw: pytest.fail("no real provider"))
    monkeypatch.setattr(worker, "execute_due_self_deletions", execute)
    assert worker.main() == (0 if ready else 2)
    assert json.loads(capsys.readouterr().out)["ok"] is ready
    assert calls == [("check", "production")] + ([("execute", "production")] if ready else [])
    assert current_app.config["APP_ENV"] == "testing"


def test_dry_run_cli_issues_only_reads(db, monkeypatch, capsys):
    worker = importlib.import_module("scripts.run_privacy_self_delete_due")
    monkeypatch.setattr(worker.Config, "validate", lambda: None)
    monkeypatch.setattr(worker.Config, "APP_ENV", "testing")
    monkeypatch.setattr(worker.Config, "DB_PROVIDER", "sqlite")
    monkeypatch.setattr(sys, "argv", ["due", "--dry-run", "--max-attempts", "1"])
    with closing(sqlite3.connect(":memory:")) as conn:
        conn.row_factory = sqlite3.Row
        conn.execute("CREATE TABLE privacy_self_delete_requests (id, status, scheduled_delete_at, requested_at)")
        statements = []
        conn.set_trace_callback(statements.append)
        monkeypatch.setitem(worker.execute_due_self_deletions.__globals__, "get_connection", lambda: conn)
        assert worker.main() == 0
        assert json.loads(capsys.readouterr().out)["data"]["dry_run"] is True
        assert statements and all(sql.lstrip().upper().startswith("SELECT") for sql in statements)


def test_cli_rejects_invalid_configuration_without_exposing_raw_errors(db, monkeypatch, capsys, caplog):
    worker = importlib.import_module("scripts.run_privacy_self_delete_due")

    def invalid():
        raise RuntimeError("SYNTHETIC_CONFIGURATION_VALUE")

    monkeypatch.setattr(worker.Config, "validate", invalid)
    monkeypatch.setattr(sys, "argv", ["due", "--dry-run"])
    with caplog.at_level("INFO"):
        assert worker.main() == 2
    output = capsys.readouterr().out
    assert json.loads(output)["error"]["code"] == "configuration_invalid"
    assert "SYNTHETIC_CONFIGURATION_VALUE" not in output + caplog.text


def _production(profile):
    return SimpleNamespace(
        APP_ENV="production", DB_PROVIDER="mysql", DATABASE_DATA_WATERMARK="participant_production",
        DB_APPROVED_DATABASE="safehome", MYSQL_DATABASE="safehome", MYSQL_HOST="db.invalid",
        MYSQL_PORT=3306, DB_APPROVED_PORT=3306, DB_APPROVED_HOST_SHA256=profile.host_sha256("db.invalid"),
        DB_PROFILE_APPROVAL_ID="synthetic", DB_APPROVED_MIGRATION_HEAD="2026_08_24_063+2026_12_01_087",
        COMMERCE_ENABLED=False,
    )


@pytest.mark.parametrize("grant", [
    "GRANT INSERT, UPDATE, DELETE ON unrelated.* TO test",
    "GRANT INSERT, UPDATE, DELETE ON safehome.users TO test",
    "GRANT INSERT, UPDATE, DELETE ON *.* TO test",
    "GRANT ALL PRIVILEGES ON safehome.* TO test",
    "GRANT INSERT, UPDATE, DELETE ON safehome.* TO test WITH GRANT OPTION",
])
def test_only_target_schema_runtime_permissions_count(db, grant):
    profile = importlib.import_module("services.database_profile_service")
    rows = [("GRANT SELECT ON safehome.* TO test",), {"grant": grant}]

    class Fake:
        def execute(self, sql):
            if sql.startswith("SELECT DATABASE"):
                return SimpleNamespace(fetchone=lambda: {"database_name": "safehome"})
            if sql == "SHOW GRANTS":
                return SimpleNamespace(fetchall=lambda: rows)
            return SimpleNamespace(fetchall=lambda: [("read_only", "OFF")])

    facts = db.inspect_mysql_runtime(Fake())
    facts.update(legacy_schema_version=db.CURRENT_SCHEMA_VERSION, explicit_migration_head="2026_12_01_087")
    errors = profile.runtime_profile_errors(_production(profile), facts)
    assert "database_runtime_privileges_insufficient" in errors
    assert "unrelated" not in str(errors)


def test_split_exact_schema_crud_grants_and_escaped_identifiers(db):
    profile = importlib.import_module("services.database_profile_service")
    assert profile.granted_privileges([
        {"grant": r"GRANT SELECT, INSERT ON `safe\_demo`.* TO 'test'@'localhost'"},
        ("GRANT UPDATE, DELETE ON `safe_demo`.* TO 'test'@'localhost'",),
        ("GRANT USAGE ON *.* TO test",),
    ], database_name="safe_demo") == CRUD


@pytest.mark.parametrize("mode", ["exception", "no_row"])
def test_failed_count_never_becomes_zero(db, mode):
    class Fake:
        def execute(self, sql):
            if mode == "exception":
                raise PermissionError("SYNTHETIC_DENIED")
            return SimpleNamespace(fetchone=lambda: None)

    with pytest.raises(RuntimeError, match="database_count_") as failure:
        db.get_table_count(Fake(), "users")
    assert "SYNTHETIC_DENIED" not in str(failure.value)


def _initialize(db):
    from services.schema_migration_service import apply_pending_schema_migrations

    db.init_db()
    with db.connection_scope() as conn:
        apply_pending_schema_migrations(conn)


@pytest.mark.parametrize("change", ["hole", "audit", "unknown", "commerce", "no_registry"])
def test_readiness_requires_complete_explicit_chain_and_audit_state(db, change):
    _initialize(db)
    assert db.check_database_health()["ok"]
    with db.connection_scope() as conn:
        if change == "hole":
            conn.execute("DELETE FROM explicit_schema_migrations WHERE version = '2026_08_25_070'")
        elif change == "audit":
            conn.execute("DROP TABLE audit_chain_state")
        elif change == "unknown":
            conn.execute("UPDATE explicit_schema_migrations SET version = '2026_08_25_070x' WHERE version = '2026_08_25_070'")
        elif change == "no_registry":
            conn.execute("DROP TABLE explicit_schema_migrations")
        else:
            conn.execute("DELETE FROM explicit_schema_migrations WHERE version > '2026_08_26_078'")
    if change == "commerce":
        assert db.check_database_health()["ok"]
        current_app.config["COMMERCE_ENABLED"] = True
    status = db.check_database_health()
    assert not status["ok"]
    if change == "audit":
        assert "audit_chain_state" in status["missing_tables"]
    else:
        assert not status["explicit_migration_chain_ok"]
        assert "explicit_migration_chain_mismatch" in status["profile_errors"]


@pytest.mark.parametrize("replacement", [
    "CREATE INDEX idx_users_username_unique ON users(username)",
    "CREATE UNIQUE INDEX idx_users_username_unique ON users(username, id)",
    "CREATE UNIQUE INDEX idx_users_username_unique ON users(id)",
    "CREATE UNIQUE INDEX idx_users_username_unique ON users(username) WHERE id IS NULL",
])
def test_identity_index_shape_not_just_name(db, replacement):
    with closing(sqlite3.connect(":memory:")) as conn:
        conn.row_factory = sqlite3.Row
        conn.execute("CREATE TABLE users (id, username, wechat_openid, wechat_unionid, wechat_oa_openid, phone_hash, credential_receipt_id)")
        for statement in db.IDENTITY_UNIQUE_INDEX_SQL:
            conn.execute(statement)
        assert db.identity_unique_indexes_present(conn)
        conn.execute("DROP INDEX idx_users_username_unique")
        conn.execute(replacement)
        assert not db.identity_unique_indexes_present(conn)


def test_health_check_closes_sqlite_connection_even_on_failure(db, monkeypatch):
    with closing(sqlite3.connect(":memory:")) as conn:
        conn.row_factory = sqlite3.Row
        monkeypatch.setattr(db, "get_connection", lambda *a, **kw: conn)
        assert not db.check_database_health()["ok"]
        with pytest.raises(sqlite3.ProgrammingError):
            conn.execute("SELECT 1")


@pytest.mark.parametrize("change", ["unchanged", "prefix", "composite", "wrong_column"])
def test_mysql_index_shape_requires_single_full_column(db, change):
    rows = [
        {"name": name, "column_name": column, "prefix_length": None}
        for name, column in (
            ("idx_users_username_unique", "username"),
            ("idx_users_wechat_openid_unique", "wechat_openid"),
            ("uq_users_wechat_unionid", "wechat_unionid"),
            ("uq_users_wechat_oa_openid", "wechat_oa_openid"),
            ("idx_users_phone_hash_unique", "phone_hash"),
        )
    ]
    if change == "prefix":
        rows[0]["prefix_length"] = 8
    elif change == "composite":
        rows.append({**rows[0], "column_name": "id"})
    elif change == "wrong_column":
        rows[0]["column_name"] = "id"

    class Fake:
        provider = "mysql"

        def execute(self, sql):
            assert "non_unique = 0" in sql and "table_schema = DATABASE()" in sql
            return SimpleNamespace(fetchall=lambda: rows)

    assert db.identity_unique_indexes_present(Fake()) is (change == "unchanged")


def test_readiness_distinguishes_count_permission_failure_from_empty_table(db, monkeypatch):
    _initialize(db)
    original = db.get_table_count

    class Denied:
        def execute(self, _sql):
            raise RuntimeError(1142, "SYNTHETIC_COUNT_DENIAL")

    monkeypatch.setattr(db, "get_table_count", lambda conn, table: original(Denied(), table))
    result = db.check_database_health()
    assert not result["ok"] and result["error_code"] == "database_count_permission_denied"
    assert "SYNTHETIC_COUNT_DENIAL" not in str(result)
