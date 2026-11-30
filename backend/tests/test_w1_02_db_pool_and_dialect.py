import importlib
import sqlite3
import sys
import threading
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from types import ModuleType
from unittest.mock import Mock

import pytest
from flask import Flask


ROOT = Path(__file__).resolve().parents[2]
BACKEND = ROOT / "backend"
if str(BACKEND) not in sys.path:
    sys.path.insert(0, str(BACKEND))


@pytest.fixture
def database(monkeypatch):
    module = importlib.import_module("database")
    monkeypatch.setattr(module.Config, "DB_PROVIDER", "mysql")
    monkeypatch.setattr(module.Config, "CONTENT_DIR", ROOT / "content")
    for name in ("MYSQL_POOL_ENABLED", "MYSQL_POOL_MAX_CONNECTIONS", "MYSQL_POOL_MAX_CACHED", "MYSQL_POOL_MIN_CACHED"):
        monkeypatch.delenv(name, raising=False)
    return module


def test_native_pool_defaults_and_bootstrap_do_not_replace_adapter(database, monkeypatch):
    runtime = importlib.import_module("services.mysql_pool_runtime")
    adapter_class = database.MySQLConnection
    assert runtime.pool_settings()["max_connections"] == 12
    assert runtime.pool_settings()["max_cached"] == 6
    assert runtime.pool_settings()["min_cached"] == 1
    assert runtime.install_mysql_pool()["enabled"] is True
    assert database.MySQLConnection is adapter_class
    monkeypatch.setenv("MYSQL_POOL_MAX_CONNECTIONS", "3")
    monkeypatch.setenv("MYSQL_POOL_MAX_CACHED", "2")
    monkeypatch.setenv("MYSQL_POOL_MIN_CACHED", "0")
    assert runtime.pool_settings()["max_connections"] == 3
    assert runtime.pool_settings()["max_cached"] == 2
    assert runtime.pool_settings()["min_cached"] == 0


def test_native_pool_construction_and_single_checkout_ping(database, monkeypatch):
    pooled_module = ModuleType("dbutils.pooled_db")
    physical = Mock()
    pool = Mock()

    def checkout(**kwargs):
        assert kwargs == {"shareable": False}
        physical.ping(reconnect=False)
        return physical

    pool.connection.side_effect = checkout
    pooled_module.PooledDB = Mock(return_value=pool)
    monkeypatch.setitem(sys.modules, "dbutils", ModuleType("dbutils"))
    monkeypatch.setitem(sys.modules, "dbutils.pooled_db", pooled_module)
    monkeypatch.setattr(database, "_MYSQL_POOL", None)
    monkeypatch.setattr(database.Config, "MYSQL_SSL_CA", "")
    with database.get_connection() as conn:
        assert type(conn) is database.MySQLConnection
        conn.execute("SELECT ?", (1,))
        conn.execute("SELECT 2")
    settings = pooled_module.PooledDB.call_args.kwargs
    assert settings["maxconnections"] == 12
    assert settings["maxcached"] == 6
    assert settings["mincached"] == 1
    assert settings["ping"] == 1
    assert settings["blocking"] is True
    physical.ping.assert_called_once_with(reconnect=False)
    physical.begin.assert_called_once()
    physical.close.assert_called_once()
    assert importlib.import_module("services.mysql_pool_runtime").status()["pool_created"] is True


def test_pool_can_be_disabled_without_replacing_adapter(database, monkeypatch):
    import pymysql

    monkeypatch.setenv("MYSQL_POOL_ENABLED", "0")
    monkeypatch.setattr(database.Config, "MYSQL_SSL_CA", "")
    driver = Mock(return_value=Mock())
    monkeypatch.setattr(pymysql, "connect", driver)
    with database.get_connection() as conn:
        assert conn._pooled is False
        conn.execute("SELECT 1")
    driver.return_value.ping.assert_called_once_with(reconnect=True)
    assert importlib.import_module("services.mysql_pool_runtime").status()["reason"] == "disabled_by_config"


@pytest.mark.parametrize("pooled", [False, True])
def test_execute_never_pings(database, pooled):
    adapter_class = (
        importlib.import_module("services.mysql_pool_runtime").PooledMySQLConnection
        if pooled else database.MySQLConnection
    )
    adapter = adapter_class.__new__(adapter_class)
    adapter._connection = physical = Mock()
    adapter.execute("SELECT ?", ("母",))
    physical.ping.assert_not_called()
    physical.cursor.return_value.execute.assert_called_once_with("SELECT %s", ("母",))


def test_content_uses_explicit_connection_without_owning_transaction(database, monkeypatch):
    conn = sqlite3.connect(":memory:")
    monkeypatch.setattr(database, "get_connection", Mock(side_effect=AssertionError("nested checkout")))
    try:
        conn.execute("CREATE TABLE outer_transaction (value INTEGER)")
        conn.execute("INSERT INTO outer_transaction VALUES (1)")
        assert database.load_content_json("training_cards.json", conn=conn)["cards"]
        assert database.load_content_text("training_cards.json", conn=conn)
        assert conn.in_transaction
        conn.rollback()
        assert conn.execute("SELECT count(*) FROM outer_transaction").fetchone()[0] == 0
    finally:
        conn.close()


def test_content_reuses_and_restores_active_mysql_connection(database, monkeypatch):
    conn = database.MySQLConnection.__new__(database.MySQLConnection)
    conn._pooled = True
    conn._connection = physical = Mock()
    physical.cursor.return_value.fetchone.return_value = None
    monkeypatch.setattr(database, "get_connection", Mock(side_effect=AssertionError("nested checkout")))
    with conn:
        assert database.load_content_json("training_cards.json")["cards"]
        physical.commit.assert_not_called()
        physical.close.assert_not_called()
    assert getattr(database._ACTIVE_CONNECTION, "connection", None) is None
    physical.close.assert_called_once()


class LimitedPool:
    def __init__(self, maxconnections):
        self.slots = threading.BoundedSemaphore(maxconnections)
        self.lock = threading.Lock()
        self.local = threading.local()
        self.barrier = threading.Barrier(maxconnections)
        self.active = self.peak = self.borrowed = self.returned = 0
        self.snapshots = {}

    def connection(self, shareable=False):
        assert shareable is False
        assert not getattr(self.local, "borrowed", False), "same thread borrowed a second slot"
        assert self.slots.acquire(timeout=5), "pool checkout timed out"
        self.local.borrowed = True
        with self.lock:
            self.active += 1
            self.borrowed += 1
            self.peak = max(self.peak, self.active)
            first_wave = self.borrowed <= 12
        lease = PoolLease(self)
        if first_wave:
            self.barrier.wait(timeout=5)
        return lease


class PoolLease:
    def __init__(self, pool):
        self.pool = pool
        self.closed = False

    def begin(self):
        pass

    def cursor(self):
        return PoolCursor(self.pool)

    def ping(self, **kwargs):
        raise AssertionError("adapter must not ping a pooled lease")

    def commit(self):
        pass

    def rollback(self):
        pass

    def close(self):
        assert not self.closed, "lease returned twice"
        self.closed = True
        with self.pool.lock:
            self.pool.active -= 1
            self.pool.returned += 1
        self.pool.local.borrowed = False
        self.pool.slots.release()


class PoolCursor:
    def __init__(self, pool):
        self.pool = pool
        self.row = None

    def execute(self, sql, params):
        if "SELECT data_json FROM records" in sql:
            with self.pool.lock:
                self.row = self.pool.snapshots.get((params[0], params[2]))
        elif "INSERT INTO records" in sql:
            with self.pool.lock:
                self.pool.snapshots[(params[1], params[3])] = {"data_json": params[4]}
        elif "SELECT last_sequence, last_hash" in sql:
            self.row = {"last_sequence": 0, "last_hash": ""}

    def fetchone(self):
        return self.row

    def fetchall(self):
        return []


def test_sixteen_threads_content_and_deep_report_use_one_of_twelve_slots(database, monkeypatch):
    service = importlib.import_module("services.deep_report_service")
    pool = LimitedPool(maxconnections=12)
    monkeypatch.setattr(database, "_get_mysql_pool", lambda: pool)

    def generate(index):
        user_id = f"synthetic-w1-02-{index}"
        with database.get_connection() as conn:
            assert database.load_content_json("training_cards.json")["cards"]
            direct = service.build_deep_report(user_id, conn=conn)
        snapshot = service.generate_or_get_today(user_id)
        assert snapshot == direct
        assert service.generate_or_get_today(user_id) == snapshot
        assert not getattr(database._ACTIVE_CONNECTION, "connection", None)
        return snapshot

    with ThreadPoolExecutor(max_workers=16) as executor:
        futures = [executor.submit(generate, index) for index in range(16)]
        snapshots = [future.result(timeout=15) for future in futures]
    assert len(snapshots) == len(pool.snapshots) == 16
    assert pool.peak == 12
    assert pool.borrowed == pool.returned == 48
    assert pool.active == 0


@pytest.mark.parametrize("branch", ["granted", "cross_write", "scope_denied"])
@pytest.mark.parametrize("supplied", [False, True])
def test_admin_or_owner_closes_only_owned_connection(database, monkeypatch, branch, supplied):
    auth = importlib.import_module("routes.auth_utils")
    access = importlib.import_module("services.research_access_service")
    utils = importlib.import_module("routes.utils")
    conn = Mock()
    factory = Mock(return_value=conn)
    monkeypatch.setattr(database, "get_connection", factory)
    monkeypatch.setattr(database, "write_audit_log", Mock())
    monkeypatch.setattr(auth, "get_current_actor", lambda **kwargs: {"id": "reviewer", "role": "researcher"})
    scope = Mock()
    if branch == "scope_denied":
        scope.side_effect = access.ResearchAccessError("scope_denied", "synthetic denial")
    monkeypatch.setattr(access, "require_participant_scope", scope)
    app = Flask(__name__)
    with app.test_request_context("/api/diaries/example", method="POST" if branch == "cross_write" else "GET"):
        if branch == "granted":
            assert utils.require_admin_or_owner("participant", conn=conn if supplied else None) == "reviewer"
        else:
            with pytest.raises(auth.AuthError) as error:
                utils.require_admin_or_owner("participant", conn=conn if supplied else None)
            assert error.value.status == 404
    assert conn.close.call_count == (0 if supplied else 1)
    assert conn.commit.call_count == (0 if supplied else 1)
    assert factory.call_count == (0 if supplied else 1)
    assert scope.call_count == (0 if branch == "cross_write" else 1)


def test_sqlite_file_uses_wal_and_enforces_foreign_keys(database, tmp_path):
    conn = database.get_connection(tmp_path / "wal.sqlite3")
    try:
        assert conn.execute("PRAGMA journal_mode").fetchone()[0] == "wal"
        assert conn.execute("PRAGMA foreign_keys").fetchone()[0] == 1
        conn.execute("CREATE TABLE parent (id INTEGER PRIMARY KEY)")
        conn.execute("CREATE TABLE child (parent_id INTEGER REFERENCES parent(id))")
        with pytest.raises(sqlite3.IntegrityError):
            conn.execute("INSERT INTO child VALUES (999)")
    finally:
        conn.close()


def test_sqlite_memory_and_readonly_are_supported(database, tmp_path):
    conn = database.get_connection(":memory:")
    try:
        assert conn.execute("PRAGMA journal_mode").fetchone()[0] == "memory"
        assert conn.execute("PRAGMA foreign_keys").fetchone()[0] == 1
    finally:
        conn.close()
    path = tmp_path / "readonly.sqlite3"
    conn = sqlite3.connect(path)
    conn.execute("CREATE TABLE example (id INTEGER)")
    conn.close()
    conn = database.get_connection(f"{path.as_uri().replace('file:///', 'file:')}?mode=ro")
    try:
        assert conn.execute("SELECT * FROM example").fetchall() == []
        assert conn.execute("PRAGMA foreign_keys").fetchone()[0] == 1
    finally:
        conn.close()


def test_mysqlize_query_escapes_literal_percent(database):
    assert database._mysqlize_query("SELECT * FROM t WHERE a LIKE '%母%' AND b = ?") == (
        "SELECT * FROM t WHERE a LIKE '%%母%%' AND b = %s"
    )


@pytest.mark.parametrize("params", [None, (), [], ("母亲",)])
def test_mysql_execute_percent_with_real_pymysql_formatting(database, monkeypatch, params):
    import pymysql

    physical = pymysql.connect(defer_connect=True)
    physical.server_status = 0
    cursor = physical.cursor()
    rendered = []
    monkeypatch.setattr(cursor, "_query", rendered.append)
    monkeypatch.setattr(physical, "cursor", lambda: cursor)
    adapter = database.MySQLConnection.__new__(database.MySQLConnection)
    adapter._connection = physical
    sql = "SELECT * FROM t WHERE a LIKE '%母%'"
    expected = sql
    if params:
        sql += " AND b = ?"
        expected += " AND b = '母亲'"
    try:
        adapter.execute(sql, params)
        assert rendered == [expected]
    finally:
        physical.close()


def test_mysql_real_conversion_preserves_identifiers_and_quoted_literals(database):
    statement = "CREATE TABLE t (real_score REAL, is_realtime TEXT)"
    assert database.mysqlize_schema_statement(statement) == "CREATE TABLE t (real_score DOUBLE, is_realtime TEXT)"
    assert database.mysqlize_column_definition("real_score", "REAL DEFAULT 1") == "DOUBLE DEFAULT 1"
    statement = 'CREATE TABLE t (REAL_SCORE REAL, IS_REALTIME TEXT, "REAL" REAL, note TEXT DEFAULT \'REAL\')'
    expected = 'CREATE TABLE t (REAL_SCORE DOUBLE, IS_REALTIME TEXT, "REAL" DOUBLE, note VARCHAR(191) DEFAULT \'REAL\')'
    assert database.mysqlize_schema_statement(statement) == expected
    assert database.mysqlize_column_definition("note", "TEXT DEFAULT 'REAL'") == "VARCHAR(191) DEFAULT 'REAL'"
