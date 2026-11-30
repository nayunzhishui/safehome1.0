"""W1-03: proxy identity, independent counters and runtime entry-point protection."""

from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
import importlib
import runpy
import sys
from pathlib import Path
from types import SimpleNamespace

import pytest
from werkzeug.middleware.proxy_fix import ProxyFix


ROOT = Path(__file__).resolve().parents[2]
BACKEND = ROOT / "backend"
if str(BACKEND) not in sys.path:
    sys.path.insert(0, str(BACKEND))


@pytest.fixture
def runtime(tmp_path, monkeypatch):
    for name in list(sys.modules):
        if name in {"app", "wsgi", "config", "database", "models"} or name.startswith(("routes.", "services.")):
            monkeypatch.delitem(sys.modules, name)
    monkeypatch.setenv("APP_ENV", "testing")
    monkeypatch.setenv("DB_PROVIDER", "sqlite")
    monkeypatch.setenv("DATABASE_PATH", str(tmp_path / "w1-03.sqlite3"))
    monkeypatch.setenv("CONTENT_DIR", str(ROOT / "content"))
    monkeypatch.setenv("TRUST_PROXY_HOPS", "1")
    monkeypatch.setenv("REDIS_ENABLED", "0")
    monkeypatch.delenv("REDIS_URL", raising=False)
    monkeypatch.delenv("WRITING_FEEDBACK_RATE_LIMIT_PER_MINUTE", raising=False)
    monkeypatch.delenv("WRITING_FEEDBACK_RATE_LIMIT_WINDOW_SECONDS", raising=False)
    module = importlib.import_module("app")
    app = module.app
    app.config.update(TESTING=True, COMMERCE_ENABLED=True)
    limiter = importlib.import_module("services.request_rate_limit_service")
    monkeypatch.setattr(limiter, "time", SimpleNamespace(time=lambda: 1796083210))
    monkeypatch.setattr(limiter.random, "random", lambda: 0.5)
    return SimpleNamespace(
        app=app, module=module, limiter=limiter,
        database=importlib.import_module("database"),
        bootstrap=importlib.import_module("services.runtime_bootstrap"),
    )


def _headers(address, token=None):
    headers = {"X-Forwarded-For": address}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    return headers


def _stub_post(app, monkeypatch, path):
    rule = next(rule for rule in app.url_map.iter_rules() if rule.rule == path and "POST" in rule.methods)
    monkeypatch.setitem(app.view_functions, rule.endpoint, lambda: {"ok": True})


def _register(client, username):
    response = client.post("/api/auth/register", json={"username": username, "password": "password123"})
    assert response.status_code == 201
    return response.get_json()["data"]["token"]


@pytest.mark.parametrize("environment, explicit, expected", [
    ("production", None, 1), ("staging", None, 1),
    ("development", None, 0), ("testing", None, 0),
    ("production", "0", 0), ("development", "2", 2),
])
def test_config_proxy_defaults(monkeypatch, environment, explicit, expected):
    monkeypatch.setenv("APP_ENV", environment)
    monkeypatch.delenv("TRUST_PROXY_HOPS", raising=False)
    if explicit is not None:
        monkeypatch.setenv("TRUST_PROXY_HOPS", explicit)
    assert runpy.run_path(str(BACKEND / "config.py"))["Config"].TRUST_PROXY_HOPS == expected


def test_gunicorn_defaults_and_overrides(monkeypatch):
    for name in ("WEB_CONCURRENCY", "WEB_THREADS", "GUNICORN_PRELOAD_APP", "FORWARDED_ALLOW_IPS"):
        monkeypatch.delenv(name, raising=False)
    defaults = runpy.run_path(str(BACKEND / "gunicorn.conf.py"))
    assert (defaults["workers"], defaults["threads"]) == (2, 4)
    assert defaults["preload_app"] is True
    assert defaults["forwarded_allow_ips"] == "*"
    monkeypatch.setenv("GUNICORN_PRELOAD_APP", "false")
    monkeypatch.setenv("FORWARDED_ALLOW_IPS", "10.0.0.1")
    overrides = runpy.run_path(str(BACKEND / "gunicorn.conf.py"))
    assert overrides["preload_app"] is False
    assert overrides["forwarded_allow_ips"] == "10.0.0.1"


def test_preload_closes_master_pool_before_fork(runtime, monkeypatch):
    closed = []
    monkeypatch.setattr(runtime.database, "_MYSQL_POOL", SimpleNamespace(close=lambda: closed.append(True)))
    config = runpy.run_path(str(BACKEND / "gunicorn.conf.py"))
    config["pre_fork"](None, None)
    assert closed == [True]
    assert runtime.database._MYSQL_POOL is None
    config["pre_fork"](None, None)
    assert closed == [True]


def test_app_factory_and_wsgi_install_once(runtime):
    app = runtime.app
    wrapped = app.wsgi_app
    assert isinstance(wrapped, ProxyFix)
    hook_count = len(app.before_request_funcs[None])
    runtime.bootstrap.configure_app(app)
    assert app.wsgi_app is wrapped
    assert len(app.before_request_funcs[None]) == hook_count
    assert importlib.import_module("wsgi").app is app
    assert app.wsgi_app is wrapped
    factory_app = runtime.module.create_app(config_overrides={"TRUST_PROXY_HOPS": 1}, init_database=False)
    assert isinstance(factory_app.wsgi_app, ProxyFix)
    assert factory_app.extensions["safehome_engineering_runtime"]["proxy_hops"] == 1
    assert app.test_client().get("/healthz").status_code == 200


@pytest.mark.parametrize("path", ["/api/auth/login", "/api/content-map/writing-feedback"])
def test_forwarded_clients_have_independent_buckets(runtime, path):
    app = runtime.app
    app.config.update(REDIS_LOGIN_RATE_LIMIT_PER_MINUTE=2, WRITING_FEEDBACK_RATE_LIMIT_PER_MINUTE=2)
    client = app.test_client()
    if path.endswith("/login"):
        _register(client, "proxy-client")
        payload = {"username": "proxy-client", "password": "password123"}
    else:
        payload = {"scene": "作业拖延", "text": "今晚先停下来深呼吸三秒。", "mood_score": 6}
    for _ in range(2):
        assert client.post(path, json=payload, headers=_headers("198.51.100.1")).status_code == 200
    blocked = client.post(path, json=payload, headers=_headers("198.51.100.1"))
    assert blocked.status_code == 429
    assert int(blocked.headers["Retry-After"]) > 0
    assert client.post(path, json=payload, headers=_headers("198.51.100.2")).status_code == 200


@pytest.mark.parametrize("path, setting", [
    ("/api/auth/register", "REGISTER_RATE_LIMIT_PER_MINUTE"),
    ("/api/auth/wechat-login", "WECHAT_LOGIN_RATE_LIMIT_PER_MINUTE"),
    ("/api/auth/phone-login", "PHONE_LOGIN_RATE_LIMIT_PER_MINUTE"),
    ("/api/commerce/orders", "COMMERCE_ORDER_RATE_LIMIT_PER_MINUTE"),
])
def test_public_post_limits_and_retry_after(runtime, monkeypatch, path, setting):
    runtime.app.config[setting] = 2
    _stub_post(runtime.app, monkeypatch, path)
    client = runtime.app.test_client()
    for _ in range(2):
        assert client.post(path, json={}).status_code == 200
    blocked = client.post(path, json={})
    assert blocked.status_code == 429
    assert blocked.get_json()["error"]["code"] == "rate_limited"
    assert int(blocked.headers["Retry-After"]) > 0
    assert client.post(path, json={}, headers=_headers("198.51.100.2")).status_code == 200


@pytest.mark.parametrize("path, payload, setting", [
    ("/api/auth/login", {"username": "target-user"}, "LOGIN_ACCOUNT_RATE_LIMIT_PER_MINUTE"),
    ("/api/auth/phone-login", {"anonymous_id": "same-anonymous-user"}, "PHONE_LOGIN_IDENTIFIER_RATE_LIMIT_PER_MINUTE"),
])
def test_identity_limit_survives_ip_rotation(runtime, monkeypatch, path, payload, setting):
    runtime.app.config[setting] = 2
    _stub_post(runtime.app, monkeypatch, path)
    client = runtime.app.test_client()
    for number in (1, 2):
        submitted = payload
        if "username" in payload and number == 2:
            submitted = {"username": " " + payload["username"].upper() + " "}
        assert client.post(path, json=submitted, headers=_headers(f"198.51.100.{number}")).status_code == 200
    blocked = client.post(path, json=payload, headers=_headers("198.51.100.3"))
    assert blocked.status_code == 429
    assert int(blocked.headers["Retry-After"]) > 0
    other = {key: value + "-other" for key, value in payload.items()}
    assert client.post(path, json=other, headers=_headers("198.51.100.3")).status_code == 200


def test_order_user_limit_uses_authenticated_identity(runtime, monkeypatch):
    client = runtime.app.test_client()
    first_token = _register(client, "first-buyer")
    second_token = _register(client, "second-buyer")
    runtime.app.config["COMMERCE_ORDER_USER_RATE_LIMIT_PER_MINUTE"] = 2
    path = "/api/commerce/orders"
    _stub_post(runtime.app, monkeypatch, path)
    for number in (1, 2):
        assert client.post(path, json={"user_id": f"spoof-{number}"}, headers=_headers(f"198.51.100.{number}", first_token)).status_code == 200
    blocked = client.post(path, json={"user_id": "spoof-3"}, headers=_headers("198.51.100.3", first_token))
    assert blocked.status_code == 429
    assert int(blocked.headers["Retry-After"]) > 0
    assert client.post(path, json={}, headers=_headers("198.51.100.3", second_token)).status_code == 200


def test_get_and_options_do_not_consume_post_limits(runtime):
    client = runtime.app.test_client()
    for path in ("/api/auth/login", "/api/auth/register", "/api/auth/wechat-login", "/api/auth/phone-login", "/api/commerce/orders"):
        client.get(path)
        assert client.options(path).status_code < 400
    with closing(runtime.database.get_connection()) as conn:
        assert conn.execute("SELECT COUNT(*) AS count FROM rate_limit_buckets").fetchone()["count"] == 0


def test_dedicated_schema_and_no_per_request_delete(runtime, monkeypatch):
    statements = []
    original = runtime.database.get_connection

    def traced_connection():
        conn = original()
        conn.set_trace_callback(statements.append)
        return conn

    monkeypatch.setattr(runtime.limiter, "get_connection", traced_connection)
    assert runtime.limiter.rate_limit("unit:hashed-identity", limit=2, window_seconds=60)["allowed"]
    assert not any(statement.lstrip().upper().startswith("DELETE") for statement in statements)
    with closing(original()) as conn:
        columns = {row["name"] for row in conn.execute("PRAGMA table_info(rate_limit_buckets)")}
        assert columns == {"id", "dimension", "dimension_hash", "window_key", "attempt_count", "last_attempt_at", "created_at", "updated_at"}
        indexes = {row["name"]: row for row in conn.execute("PRAGMA index_list(rate_limit_buckets)")}
        assert indexes["uq_rate_limit_buckets_key"]["unique"] == 1
        assert "idx_rate_limit_buckets_dim_window" in indexes
        index_columns = [row["name"] for row in conn.execute("PRAGMA index_info(idx_rate_limit_buckets_dim_window)")]
        assert index_columns == ["dimension", "window_key"]
        assert conn.execute("SELECT COUNT(*) AS count FROM rate_limit_buckets").fetchone()["count"] == 1
        assert conn.execute("SELECT COUNT(*) AS count FROM family_bind_rate_limits").fetchone()["count"] == 0
    assert {"dimension", "dimension_hash", "window_key"} <= runtime.database.MYSQL_VARCHAR_COLUMNS


def test_family_binding_ledger_remains_separate(runtime):
    family = importlib.import_module("services.family_binding_service")
    with closing(runtime.database.get_connection()) as conn:
        family.enforce_redemption_rate_limits(
            conn, actor_id="test-actor", device_id="test-device", ip_address="198.51.100.1",
            bind_code="1234567890", timestamp="2026-12-01T12:00:00+00:00",
        )
        conn.commit()
        assert conn.execute("SELECT COUNT(*) AS count FROM family_bind_rate_limits").fetchone()["count"] == 4
        assert conn.execute("SELECT COUNT(*) AS count FROM rate_limit_buckets").fetchone()["count"] == 0
    assert runtime.limiter.rate_limit("unit:digest", limit=2, window_seconds=60)["allowed"]


def test_explicit_cleanup_is_indexed_and_dimension_scoped(runtime):
    limiter = runtime.limiter
    with closing(runtime.database.get_connection()) as conn:
        for dimension in ("unit", "other"):
            limiter.increment_db_limit(conn, dimension=dimension, dimension_hash="digest", window_key="2000-01-01", timestamp="2000-01-01")
        conn.commit()
        plan = conn.execute("EXPLAIN QUERY PLAN DELETE FROM rate_limit_buckets INDEXED BY idx_rate_limit_buckets_dim_window WHERE dimension = ? AND window_key < ?", ("unit", "2020-01-01")).fetchall()
        assert any("idx_rate_limit_buckets_dim_window" in row["detail"] for row in plan)
    limiter.rate_limit("unit:current-digest", limit=2, window_seconds=60)
    assert limiter.purge_expired_rate_limit_buckets("unit") == 1
    with closing(runtime.database.get_connection()) as conn:
        rows = conn.execute("SELECT dimension, dimension_hash FROM rate_limit_buckets").fetchall()
        assert {(row["dimension"], row["dimension_hash"]) for row in rows} == {("unit", "current-digest"), ("other", "digest")}


def test_sampled_cleanup_failure_does_not_reject_committed_request(runtime, monkeypatch):
    cleanups = []

    def unavailable_cleanup(*args, **kwargs):
        cleanups.append(args[0])
        raise OSError("synthetic cleanup failure")

    monkeypatch.setattr(runtime.limiter, "purge_expired_rate_limit_buckets", unavailable_cleanup)
    decision = runtime.limiter.rate_limit("unit:digest", limit=2, window_seconds=60, cleanup_probability=1)
    assert decision["available"] and decision["allowed"]
    assert cleanups == ["unit"]


@pytest.mark.parametrize("fail_open", [False, True])
def test_database_failure_policy(runtime, monkeypatch, fail_open):
    def unavailable_connection():
        raise OSError("synthetic database failure")

    monkeypatch.setattr(runtime.limiter, "get_connection", unavailable_connection)
    decision = runtime.limiter.rate_limit("unit:digest", limit=2, window_seconds=60, fail_open=fail_open)
    assert decision["available"] is False
    assert decision["allowed"] is fail_open
    assert decision["reason"] == "database_unavailable"


@pytest.mark.parametrize("allowed", [False, True])
def test_enabled_redis_is_preferred(runtime, monkeypatch, allowed):
    monkeypatch.setenv("REDIS_URL", "redis://unused-test-host")
    monkeypatch.setenv("REDIS_ENABLED", "1")
    expected = {"available": True, "allowed": allowed, "limit": 2, "remaining": 0, "retry_after": 30}
    calls = []

    def redis_limit(key, **kwargs):
        calls.append((key, kwargs))
        return expected

    def unexpected_database():
        pytest.fail("available Redis must not write a database bucket")

    monkeypatch.setattr(runtime.limiter.redis_service, "rate_limit", redis_limit)
    monkeypatch.setattr(runtime.limiter, "get_connection", unexpected_database)
    assert runtime.limiter.rate_limit("unit:digest", limit=2, window_seconds=60) == expected
    assert calls[0][0] == "unit:digest"


def test_unavailable_redis_falls_back_to_database(runtime, monkeypatch):
    monkeypatch.setenv("REDIS_URL", "redis://unused-test-host")
    monkeypatch.setenv("REDIS_ENABLED", "1")
    monkeypatch.setattr(runtime.limiter.redis_service, "rate_limit", lambda *args, **kwargs: {"available": False, "allowed": False})
    decision = runtime.limiter.rate_limit("unit:digest", limit=2, window_seconds=60)
    assert decision["available"] and decision["allowed"]
    with closing(runtime.database.get_connection()) as conn:
        assert conn.execute("SELECT attempt_count FROM rate_limit_buckets").fetchone()["attempt_count"] == 1


def test_additive_migration_creates_table_and_unique_indexes(runtime):
    migration = importlib.import_module("services.schema_migration_service")
    with closing(runtime.database.get_connection()) as conn:
        conn.execute("DROP TABLE rate_limit_buckets")
        conn.execute("DELETE FROM explicit_schema_migrations WHERE version = ?", ("2026_12_01_080",))
        conn.commit()
        assert migration.apply_pending_schema_migrations(conn) == ["2026_12_01_080"]
        conn.commit()
        assert migration.apply_pending_schema_migrations(conn) == []
        indexes = {row["name"] for row in conn.execute("PRAGMA index_list(rate_limit_buckets)")}
        assert {"uq_rate_limit_buckets_key", "idx_rate_limit_buckets_dim_window"} <= indexes


def test_mysql_upsert_cleanup_and_schema_dialect(runtime, monkeypatch):
    statements = []

    class Connection:
        provider = "mysql"

        def execute(self, statement, params=()):
            statements.append((statement, params))
            return SimpleNamespace(fetchone=lambda: {"attempt_count": 1}, rowcount=1)

        def commit(self):
            pass

        def rollback(self):
            pass

        def close(self):
            pass

    conn = Connection()
    assert runtime.limiter.increment_db_limit(conn, dimension="unit", dimension_hash="digest", window_key="2026-12-01", timestamp="2026-12-01") == 1
    assert "ON DUPLICATE KEY UPDATE attempt_count = attempt_count + 1" in statements[0][0]
    monkeypatch.setattr(runtime.limiter, "get_connection", lambda: conn)
    assert runtime.limiter.purge_expired_rate_limit_buckets("unit", cutoff="2020-01-01") == 1
    delete, params = statements[-1]
    assert "DELETE rate_limit_buckets FROM rate_limit_buckets FORCE INDEX (idx_rate_limit_buckets_dim_window)" in delete
    assert "WHERE dimension = ? AND window_key < ?" in delete
    assert params == ("unit", "2020-01-01")
    models = importlib.import_module("models")
    schema = next(statement for statement in models.SCHEMA_SQL if "CREATE TABLE IF NOT EXISTS rate_limit_buckets (" in statement)
    mysql_schema = runtime.database.mysqlize_schema_statement(schema)
    for column in ("dimension", "dimension_hash", "window_key"):
        assert f"{column} VARCHAR(191) NOT NULL" in mysql_schema


def test_mysql_migration_creates_both_indexes(runtime, monkeypatch):
    migration = importlib.import_module("services.schema_migration_service")
    statements = []

    class Connection:
        provider = "mysql"

        def execute(self, statement, params=()):
            statements.append(statement)
            return SimpleNamespace(fetchone=lambda: None)

    monkeypatch.setattr(migration, "ensure_mysql_index_columns", lambda *args: None)
    migration._apply_2026_12_01_080(Connection())
    assert any("CREATE TABLE IF NOT EXISTS rate_limit_buckets" in statement for statement in statements)
    assert "CREATE UNIQUE INDEX uq_rate_limit_buckets_key ON rate_limit_buckets(dimension, dimension_hash, window_key)" in statements
    assert "CREATE INDEX idx_rate_limit_buckets_dim_window ON rate_limit_buckets(dimension, window_key)" in statements


def test_concurrent_requests_have_atomic_counts(runtime):
    def attempt(number):
        return runtime.limiter.rate_limit("concurrent:digest", limit=10, window_seconds=60)

    with ThreadPoolExecutor(max_workers=8) as executor:
        decisions = list(executor.map(attempt, range(32)))
    assert all(decision["available"] for decision in decisions)
    assert sum(decision["allowed"] for decision in decisions) == 10
    with closing(runtime.database.get_connection()) as conn:
        assert conn.execute("SELECT attempt_count FROM rate_limit_buckets WHERE dimension = ?", ("concurrent",)).fetchone()["attempt_count"] == 32
