"""Wave 1A: owner writes, transaction ordering and bounded staff searches on synthetic data."""

import importlib
import re
from contextlib import contextmanager

import pytest
from pymysql.err import OperationalError

from test_p7_01_workbench_and_self_routes import app, get_data


@pytest.fixture(autouse=True)
def isolate(monkeypatch):
    monkeypatch.setenv("DB_PROVIDER", "sqlite")
    monkeypatch.setenv("DATABASE_DATA_WATERMARK", "local_fake_only")


GOAL = {"scene": "家庭", "smart_goal": "今天先听完"}
DIARY = {"scene": "家庭", "parent_emotion": "担心", "event_description": "一起安排周末"}
CHECKIN = {"card_id": "emotion_naming", "emotion_before": 7, "emotion_after": 4}


def scalar(app, sql):
    from database import connection_scope

    with app.app_context(), connection_scope() as conn:
        return conn.execute(sql).fetchone()[0]


def test_effective_cards_order_uses_outer_columns_not_same_level_aggregate_aliases(app):
    from database import connection_scope
    from routes.checkins import _effective_cards

    class MySQLShape:
        provider = "mysql"

        def execute(self, sql, params):
            assert "typeof(" not in sql.lower()
            # SQLite accepts the unsafe single query block; require a derived result before sorting.
            assert re.search(r"GROUP BY card_id\s*\)\s+(?:AS )?\w+\s+ORDER BY", sql, re.I)
            return conn.execute(sql, params)

    with app.app_context(), connection_scope() as conn:
        conn.execute("""INSERT INTO checkins (id, user_id, card_id, completed, emotion_before, emotion_after, created_at)
                        VALUES ('cool', 'p1', 'pause', 1, 7, 2, '2026-12-01')""")
        rows = _effective_cards(MySQLShape(), "p1")
        assert [(r["card_id"], r["avg_cooling_delta"]) for r in rows] == [("pause", 5), ("emotion_naming", -2)]


@pytest.mark.parametrize("path,body", [("goals", GOAL), ("feedback/generate", DIARY),
                                      ("feedback/generate", {"diary_id": "d0"})])
def test_auth_status_survives_validation(app, path, body):
    from database import connection_scope

    app.config["APP_ENV"] = "pilot"
    client = app.test_client()
    response = client.post("/api/" + path, json=body)
    assert response.status_code == 401 and response.get_json()["error"]["code"] == "unauthorized"
    with app.app_context(), connection_scope() as conn:
        conn.execute("UPDATE users SET must_change_password = 1 WHERE id = 'p1'")
    response = client.post("/api/" + path, json=body, headers=app.test_headers["p1"])
    assert response.status_code == 403 and response.get_json()["error"]["code"] == "password_change_required"


@pytest.mark.parametrize("path,body,changed", [
    ("goals", GOAL, {"scene": "其他"}),
    ("diaries", DIARY, {"event_description": "另外的一天"}),
    ("checkins", CHECKIN, {"emotion_before": 6}),
])
def test_only_new_success_can_change_nickname(app, path, body, changed):
    client = app.test_client()
    headers = {**app.test_headers["p1"], "Idempotency-Key": "stable"}

    def submit(name, **extra):
        return client.post("/api/" + path, headers=headers, json={**body, "nickname": name, **extra})

    assert submit("new").status_code == 201
    before = scalar(app, "SELECT nickname || updated_at FROM users WHERE id='p1'")
    assert before.startswith("new")
    replay = submit("stale")
    assert replay.status_code == 200 and replay.get_json()["data"]["idempotency_replayed"]
    assert scalar(app, "SELECT nickname || updated_at FROM users WHERE id='p1'") == before
    assert submit("rejected", **changed).status_code == 409
    assert scalar(app, "SELECT nickname || updated_at FROM users WHERE id='p1'") == before


@pytest.mark.parametrize("payload", [DIARY, {"diary_id": "d0"}])
def test_feedback_auth_finishes_before_transaction_and_safeguard_uses_same_connection(app, monkeypatch, payload):
    auth = importlib.import_module("routes.auth_utils")
    route = importlib.import_module("routes.feedback")
    auth_connect, connect = auth.get_connection, route.get_connection
    held, seen = [], []

    @contextmanager
    def one_slot():
        with connect() as conn:
            held.append(conn)
            try:
                yield conn
            finally:
                held.pop()

    def authenticate():
        assert not held, "authentication borrowed a second connection"
        return auth_connect()

    def safeguard(user_id, capability, *, conn=None):
        assert held and conn is held[-1]
        seen.append((user_id, capability))

    monkeypatch.setattr(route, "get_connection", one_slot)
    monkeypatch.setattr(auth, "get_connection", authenticate)
    monkeypatch.setattr(route, "safeguards_enforced", lambda: True)
    monkeypatch.setattr(route, "assert_participant_capability", safeguard)
    response = app.test_client().post("/api/feedback/generate", headers=app.test_headers["p1"], json=payload)
    assert response.status_code == 201, response.get_json()
    assert seen == [("p1", "sensitive_text")] and not held


def test_checkin_unavailable_catalog_rolls_back_then_same_key_can_succeed(app, monkeypatch):
    cards = importlib.import_module("services.card_service")
    route = importlib.import_module("routes.checkins")
    app.config["APP_ENV"] = "production"
    monkeypatch.setattr(route, "safeguards_enforced", lambda: False)
    client = app.test_client()
    headers = {**app.test_headers["p1"], "Idempotency-Key": "w1-catalog"}
    calls = []

    def submit():
        return client.post("/api/checkins", headers=headers, json={**CHECKIN, "nickname": "catalog-test"})

    def synced():
        calls.append(1)
        return None if len(calls) == 1 else {"emotion_naming"}

    monkeypatch.setattr(cards, "_database_card_ids", synced)
    failed = submit()
    assert failed.status_code == 503 and failed.get_json()["error"]["code"] == "card_catalog_unavailable"
    assert "no-store" in failed.headers["Cache-Control"]
    assert scalar(app, "SELECT nickname FROM users WHERE id='p1'") == "p1"
    assert scalar(app, "SELECT COUNT(*) FROM core_idempotency_records WHERE idempotency_key='w1-catalog'") == 0
    assert submit().status_code == 201
    assert submit().status_code == 200 and len(calls) == 2


def test_checkin_risk_state_is_locked_before_audit_tail(app, monkeypatch):
    route = importlib.import_module("routes.checkins")
    calls = []
    screen, audit = route.screen_text, route.write_audit_log

    def record_screen(*args, **kwargs):
        result = screen(*args, **kwargs)
        calls.append("risk")
        return result

    def record_audit(*args, **kwargs):
        calls.append("audit")
        return audit(*args, **kwargs)

    monkeypatch.setattr(route, "screen_text", record_screen)
    monkeypatch.setattr(route, "write_audit_log", record_audit)
    response = app.test_client().post("/api/checkins", headers=app.test_headers["p1"], json=CHECKIN)
    assert response.status_code == 201 and calls == ["risk", "audit"]


@pytest.mark.parametrize("route_name,method,path,payload,action", [
    ("checkins", "post", "/api/checkins", CHECKIN, "product_event_journey_action_completed"),
    ("diaries", "patch", "/api/diaries/d0", {"scene": "修改"}, "update_own_diary"),
    ("diaries", "delete", "/api/diaries/d0", None, "delete_own_diary"),
])
def test_mysql_lock_retries_whole_transaction_once_without_duplicate_effects(
    app, monkeypatch, route_name, method, path, payload, action
):
    route = importlib.import_module("routes." + route_name)
    audit = route.write_audit_log
    attempts = []

    def transient(conn, *args, **kwargs):
        attempts.append(conn)
        result = audit(conn, *args, **kwargs)
        if len(attempts) == 1:
            raise OperationalError(1213, "synthetic lock conflict")
        return result

    monkeypatch.setattr(route, "write_audit_log", transient)
    response = app.test_client().open(path, method=method, headers=app.test_headers["p1"], json=payload)
    assert response.status_code in {200, 201}, response.get_json()
    assert len(attempts) == 2 and attempts[0] is not attempts[1]
    assert scalar(app, f"SELECT COUNT(*) FROM audit_logs WHERE action='{action}'") == 1
    assert scalar(app, "SELECT COUNT(*) FROM risk_triage_telemetry") == (0 if method == "delete" else 1)
    assert scalar(app, "SELECT COUNT(*) FROM checkins") == (5 if method == "post" else 4)


def test_exhausted_lock_budget_is_an_explicit_temporary_failure(app, monkeypatch):
    route = importlib.import_module("routes.checkins")
    attempts = []

    def busy(*args):
        attempts.append(1)
        raise OperationalError(1205, "synthetic lock timeout")

    monkeypatch.setattr(route, "screen_text", busy)
    response = app.test_client().post("/api/checkins", headers=app.test_headers["p1"], json=CHECKIN)
    assert response.status_code == 503 and 1 < len(attempts) <= 3
    assert scalar(app, "SELECT COUNT(*) FROM checkins") == 4
    assert scalar(app, "SELECT COUNT(*) FROM audit_logs WHERE action='product_event_journey_action_completed'") == 0


@pytest.mark.parametrize("method", ["patch", "delete"])
def test_no_matching_diary_write_means_no_success_side_effects(app, method):
    from database import connection_scope

    event = "UPDATE" if method == "patch" else "DELETE"
    with app.app_context(), connection_scope() as conn:
        conn.execute(f"""CREATE TRIGGER lost_write BEFORE {event} ON emotion_diaries
                         BEGIN SELECT RAISE(IGNORE); END""")
    response = app.test_client().open("/api/diaries/d0", headers=app.test_headers["p1"],
                                      method=method, json={"scene": "冲突"})
    assert response.status_code == 409
    assert scalar(app, "SELECT COUNT(*) FROM audit_logs WHERE target_id='d0'") == 0
    assert scalar(app, "SELECT COUNT(*) FROM risk_triage_telemetry") == 0


def test_diary_safeguard_shares_transaction_and_version_rejects_stale_clients(app, monkeypatch):
    route = importlib.import_module("routes.diaries")
    before = scalar(app, "SELECT updated_at FROM emotion_diaries WHERE id='d0'")
    used = []

    def safeguard(user_id, capability, *, conn=None):
        assert conn is not None
        used.append(conn.execute("SELECT updated_at FROM emotion_diaries WHERE id='d0'").fetchone()[0])

    monkeypatch.setattr(route, "safeguards_enforced", lambda: True)
    monkeypatch.setattr(route, "assert_participant_capability", safeguard)
    client = app.test_client()
    headers = app.test_headers["p1"]
    path = "/api/diaries/d0"
    changed = client.patch(path, headers=headers, json={"scene": "新记录", "expected_updated_at": before})
    assert changed.status_code == 200 and used == [before]
    current = changed.get_json()["data"]["updated_at"]
    assert current != before
    assert client.patch(path, headers=headers, json={"scene": "过期", "expected_updated_at": before}).status_code == 409
    assert client.delete(path, headers=headers, json={"expected_updated_at": before}).status_code == 409
    assert scalar(app, "SELECT scene FROM emotion_diaries WHERE id='d0'") == "新记录"
    assert client.delete(path, headers=headers, json={"expected_updated_at": current}).status_code == 200


def test_legacy_patch_checks_observed_version_even_without_client_token(app, monkeypatch):
    from database import connection_scope

    route = importlib.import_module("routes.diaries")
    encrypt = route.encrypt_diary_fields

    def race(payload):
        with connection_scope() as other:
            other.execute("UPDATE emotion_diaries SET scene='winner', updated_at='newer' WHERE id='d0'")
        return encrypt(payload)

    monkeypatch.setattr(route, "encrypt_diary_fields", race)
    response = app.test_client().patch("/api/diaries/d0", headers=app.test_headers["p1"], json={"scene": "loser"})
    assert response.status_code == 409
    assert scalar(app, "SELECT scene FROM emotion_diaries WHERE id='d0'") == "winner"
    assert scalar(app, "SELECT COUNT(*) FROM audit_logs WHERE target_id='d0'") == 0


def test_goal_search_has_a_query_limit_and_explicit_truncation(app, monkeypatch):
    route = importlib.import_module("routes.goals")
    monkeypatch.setattr(route, "GOAL_KEYWORD_SCAN_LIMIT", 1, raising=False)
    filtered = get_data(app, "/api/goals?view=workbench&scope=all&q=practice", "researcher")
    assert filtered["total"] == 1 and filtered["keyword_truncated"] and filtered["keyword_scan_limit"] == 1
    assert filtered["counts"]["total"] == 2
    assert len(filtered["items"]) == 1 and not filtered["has_more"]
    plain = get_data(app, "/api/goals?view=workbench&scope=all", "researcher")
    assert plain["total"] == 2 and not plain["keyword_truncated"]
