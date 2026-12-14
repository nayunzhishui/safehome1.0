"""S17-01: concurrent HTTP mutations against an isolated, file-backed SQLite DB."""

from concurrent.futures import ThreadPoolExecutor
import importlib
import json
from pathlib import Path
import sqlite3
import sys
from threading import Barrier
from unittest.mock import patch

import pytest


ROOT = Path(__file__).resolve().parents[2]
if str(ROOT / "backend") not in sys.path:
    sys.path.insert(0, str(ROOT / "backend"))
STATE = "/api/perfectionism/state"
MERGE = STATE + "/merge"
DELTA = {"mastery_deltas": {"pie": {"l2": 1, "last_stamp_code": "p2", "updated_at": "2026-12-15T00:01:00Z"}}}


@pytest.fixture(scope="module")
def app(tmp_path_factory):
    with pytest.MonkeyPatch.context() as env:
        env.setenv("APP_ENV", "development")
        env.setenv("DB_PROVIDER", "sqlite")
        env.setenv("DATABASE_DATA_WATERMARK", "local_fake_only")
        env.setenv("DATABASE_PATH", str(tmp_path_factory.mktemp("s17-merge") / "test.sqlite3"))
        env.setenv("CONTENT_DIR", str(ROOT / "content"))
        env.setenv("DEPLOYMENT_CHANNEL", "public_2c")
        env.setenv("COMMERCE_ENABLED", "0")
        env.setenv("SECRET_KEY", "s17-01-synthetic-key-for-regression-only")
        for name in list(sys.modules):
            if name in {"app", "config", "database", "models"} or name.startswith(("routes.", "services.")):
                sys.modules.pop(name, None)
        application = importlib.import_module("app").app
        application.config.update(TESTING=True, LEGACY_ADMIN_TOKEN_ENABLED=False)
        yield application


def _owner(app):
    db = importlib.import_module("database")
    actor = db.new_id("s17")
    with app.app_context(), db.connection_scope() as conn:
        db.ensure_user(conn, actor)
        conn.execute("UPDATE users SET role = 'parent', status = 'active' WHERE id = ?", (actor,))
        user = dict(conn.execute("SELECT * FROM users WHERE id = ?", (actor,)).fetchone())
        token = importlib.import_module("routes.auth_utils").generate_auth_token(user)
    return actor, {"Authorization": "Bearer " + token}


@pytest.fixture
def owner(app):
    return _owner(app)


def _read(app, owner):
    response = app.test_client().get(STATE, headers=owner[1])
    assert response.status_code == 200, response.get_json()
    return response.get_json()["data"]


def _patch(app, owner, key, body, expected_status=200):
    headers = {**owner[1], "Idempotency-Key": key} if key else owner[1]
    response = app.test_client().patch(MERGE, headers=headers, json=body)
    assert response.status_code == expected_status, response.get_json()
    return response.get_json()["data" if expected_status == 200 else "error"]


def _counts(app, owner):
    db = importlib.import_module("database")
    with app.app_context(), db.connection_scope() as conn:
        states = conn.execute("SELECT count(*) FROM perfectionism_states WHERE user_id = ?", (owner[0],)).fetchone()[0]
        receipts = conn.execute(
            "SELECT count(*) FROM core_idempotency_records WHERE actor_id = ? AND endpoint = ?",
            (owner[0], MERGE),
        ).fetchone()[0]
        return states, receipts


def _concurrent(app, label, requests):
    service = importlib.import_module("services.perfectionism_merge_service")
    ready = Barrier(len(requests), timeout=45)

    def submit(args):
        ready.wait()
        return _patch(app, *args)

    with patch.object(service, "_backoff", wraps=service._backoff) as retries:
        with ThreadPoolExecutor(max_workers=len(requests)) as clients:
            result = list(clients.map(submit, requests))
        print(f"S17-01 {label}: HTTP={len(result)}, retries={retries.call_count}")
        return result


def _record(item_id, **fields):
    return {"pie_snapshots": {"upsert": [{"id": item_id, **fields}]}}


def test_twenty_independent_updates_on_one_snapshot(app, owner):
    _patch(app, owner, "seed", {"judge_scales": {"strict": 0}})
    results = _concurrent(app, "independent", [
        (owner, f"record{i}", {"expected_version": 1, "patch": _record(str(i), index=i)}) for i in range(20)
    ])
    assert sorted(r["version"] for r in results) == list(range(2, 22))
    snapshot = _read(app, owner)
    assert snapshot["version"] == 21
    assert snapshot["state"]["judge_scales"] == {"strict": 0}
    records = snapshot["state"]["pie_snapshots"]
    assert len(records) == 20
    assert {item["id"]: item["index"] for item in records} == {str(i): i for i in range(20)}
    assert _counts(app, owner) == (1, 21)


def test_duplicate_submission_replays_one_increment_and_rejects_different_payload(app, owner):
    results = _concurrent(app, "duplicate", [(owner, "once", DELTA)] * 20)
    assert results == [{"version": 1}] * 20
    assert _counts(app, owner) == (1, 1)
    _patch(app, owner, "other", _record("one"))
    assert _patch(app, owner, None, {**DELTA, "client_mutation_id": "once"}) == results[0]
    assert _patch(app, owner, "once", _record("two"), 409)["code"] == "idempotency_conflict"
    assert _patch(app, owner, None, DELTA, 400)["code"] == "missing_idempotency_key"
    snapshot = _read(app, owner)
    assert snapshot["version"] == 2
    assert snapshot["state"]["workshop_mastery"]["pie"] == DELTA["mastery_deltas"]["pie"]
    assert _counts(app, owner) == (1, 2)


def test_concurrent_first_creation_conserves_every_id(app, owner):
    requests = [(owner, str(i), {"expected_version": 0, **_record(i, label="初次")}) for i in range(20)]
    results = _concurrent(app, "create", requests)
    assert sorted(item["version"] for item in results) == list(range(1, 21))
    assert _counts(app, owner) == (1, 20)
    snapshot = _read(app, owner)
    assert snapshot["version"] == 20
    assert {item["id"] for item in snapshot["state"]["pie_snapshots"]} == set(range(20))


def test_mastery_increments_commute_but_absolute_assignments_do_not(app, owner):
    _patch(app, owner, "base", {"workshop_mastery": {"pie": {"l2": 5, "count": 2}}})
    _concurrent(app, "mastery", [(owner, str(i), {"expected_version": 1, **DELTA}) for i in range(20)])
    snapshot = _read(app, owner)
    assert snapshot["version"] == 21
    assert snapshot["state"]["workshop_mastery"]["pie"] == {**DELTA["mastery_deltas"]["pie"], "l2": 25, "count": 2}
    old = {"expected_version": 1, "workshop_mastery": {"pie": {"l2": 6}}}
    assert _patch(app, owner, "overwrite", old, 409)["details"] == snapshot
    assert _counts(app, owner) == (1, 21)


def test_post_patch_mixed_writes_and_stale_conflicts(app, owner):
    def post(version, state, status):
        result = app.test_client().post(STATE, headers=owner[1], json={"state": state, "expected_version": version})
        assert result.status_code == status
        return result.get_json()

    post(0, {"repair_records": ["保留"], "judge_scales": {"prior": 6}}, 200)
    _patch(app, owner, "new", {"expected_version": 1, **_record("A", label="一", value=1)})
    before = _read(app, owner)
    assert post(1, {}, 409)["error"]["details"] == before
    assert _patch(app, owner, "stale", {"expected_version": 1, **_record("A", value=0)}, 409)["details"] == before
    _patch(app, owner, "fresh", {"expected_version": 2, **_record("A", value=0)})
    _patch(app, owner, "other", {"expected_version": 2, **_record("A", label="二")})
    after = _read(app, owner)
    assert after["state"]["repair_records"] == ["保留"]
    assert after["state"]["pie_snapshots"] == [{"id": "A", "label": "二", "value": 0}]
    assert after["state"]["judge_scales"] == {"prior": 6}
    post(4, {**after["state"], "repair_records": ["整态"]}, 200)
    assert _patch(app, owner, "after-post", {"expected_version": 4, **_record("B")}, 409)["details"] == _read(app, owner)
    assert _counts(app, owner) == (1, 3)


def test_explicit_removals_and_per_field_merges(app, owner):
    _patch(app, owner, "seed", {
        **_record("A", label="甲"), "tonight_phrases": {"add": ["甲", "乙", "甲"]},
        "weekly_plan_anchors": {"one": False, "two": 1}, "grid_state": {"1": True},
        "read_knowledge_card_ids": {"add": ["A", "A", "B"]}, "judge_scales": {"A": 1},
        "value_weights": {"x": 60, "y": 40},
    })
    _patch(app, owner, "remove", {
        "pie_snapshots": {"remove_ids": ["A"]}, "tonight_phrases": {"remove": ["甲"], "add": ["乙", "丙"]},
        "selected_tiles": {"1": False}, "weekly_plan_anchors": {"two": 0}, "judge_scales": {"A": 0},
        "value_weights": {"z": 100},
    })
    for key, body in [("revive", _record("A", label="乙")), ("readd", {"tonight_phrases": {"add": ["甲"]}})]:
        assert _patch(app, owner, key, {"expected_version": 1, **body}, 409)["code"] == "version_conflict"
    _patch(app, owner, "independent", {"expected_version": 1, "self_check_grid": {"2": True}})
    state = _read(app, owner)["state"]
    assert state["pie_snapshots"] == []
    assert state["tonight_phrases"] == ["乙", "丙"]
    assert state["read_knowledge_card_ids"] == ["A", "B"]
    assert state["weekly_plan_anchors"] == {"one": False, "two": 0}
    assert state["self_check_grid"] == {"1": False, "2": True}
    assert state["judge_scales"] == {"A": 0}
    assert state["value_weights"] == {"z": 100}
    assert _counts(app, owner) == (1, 3)


def test_exact_utf8_budget_and_default_expansion_are_transactional(app, owner):
    def wire(value):
        return json.dumps(value, ensure_ascii=False, separators=(",", ":")).encode("utf-8")

    defaults = _read(app, owner)["state"]
    remaining = 65536 - len(wire({**defaults, "repair_records": [""]}))
    text = "字" * (remaining // 3) + "a" * (remaining % 3)
    payload = {"state": {"repair_records": [text + "x"]}, "expected_version": 0}
    assert len(wire(payload)) < 65536
    client = app.test_client()
    result = client.post(STATE, data=wire(payload), headers=owner[1], content_type="application/json")
    assert result.status_code == 413 and _counts(app, owner) == (0, 0)
    payload["state"]["repair_records"] = [text]
    assert client.post(STATE, data=wire(payload), headers=owner[1], content_type="application/json").status_code == 200
    snapshot = _read(app, owner)
    assert len(wire(snapshot["state"])) == 65536
    for body in (_record("B"), _record("B", label="界" * 30000)):
        assert _patch(app, owner, "size", body, 413)["code"] == "state_budget_exceeded"
    assert _read(app, owner) == snapshot
    assert _counts(app, owner) == (1, 0)


def test_screening_covers_tail_of_long_state_and_logs_exactly_one_event(app, owner):
    db = importlib.import_module("database")
    with app.app_context(), db.connection_scope() as conn:
        before = conn.execute("SELECT count(*) FROM risk_triage_telemetry WHERE source_type = 'perfectionism'").fetchone()[0]
    body = _record("long", text="a" * 42000 + "今晚想跳楼结束生命")
    result = _patch(app, owner, "tail", body)
    assert result["risk_level"] == "high" and result["safe_response"]
    assert _patch(app, owner, "tail", body) == result
    with app.app_context(), db.connection_scope() as conn:
        after = conn.execute("SELECT count(*) FROM risk_triage_telemetry WHERE source_type = 'perfectionism'").fetchone()[0]
    assert after == before + 1


def test_validation_and_screening_fault_leave_no_state_or_receipt(app, owner, monkeypatch):
    for body in (
        {"value_weights": {"a": 90}}, {"mastery_deltas": {"pie": {"l2": True}}},
        {"mastery_deltas": {"pie": {"l2": -1}}}, {"pie_snapshots": {"upsert": [{}]}},
        {"read_knowledge_card_ids": {"add": [str(i) for i in range(201)]}},
        {"pie_snapshots": {"upsert": [{"id": "x"}], "remove_ids": ["x"]}},
        {"unknown": {"a": 0}}, {"expected_version": False, **DELTA},
    ):
        _patch(app, owner, "fault", body, 400)
    assert _counts(app, owner) == (0, 0)
    _patch(app, owner, "seed", _record("base"))
    before = _read(app, owner)
    route = importlib.import_module("routes.perfectionism")
    real_screen = route.screen_text

    def fail_after_screen(*args, **kwargs):
        real_screen(*args, **kwargs)
        raise RuntimeError("synthetic screening fault")

    crisis = {"prevention_notes": {"upsert": [{"id": "risk", "note": "合成示例，今晚想跳楼结束生命"}]}}
    monkeypatch.setattr(route, "screen_text", fail_after_screen)
    assert _patch(app, owner, "fault", crisis, 503)["code"] == "screening_unavailable"
    assert _counts(app, owner) == (1, 1)
    assert _read(app, owner) == before
    db = importlib.import_module("database")
    with app.app_context(), db.connection_scope() as conn:
        assert conn.execute("SELECT 1 FROM user_safety_states WHERE user_id = ? AND current_tier = 'high'", (owner[0],)).fetchone() is None
    monkeypatch.setattr(route, "screen_text", real_screen)
    receipt = _patch(app, owner, "fault", crisis)
    assert receipt["risk_level"] == "high" and receipt["safe_response"]
    assert _patch(app, owner, "fault", crisis) == receipt
    assert _counts(app, owner) == (1, 2)
    with app.app_context(), db.connection_scope() as conn:
        row = conn.execute(
            "SELECT response_json FROM core_idempotency_records WHERE actor_id = ? AND idempotency_key = 'fault'",
            (owner[0],),
        ).fetchone()
        assert "合成示例" not in row["response_json"]
        assert conn.execute("SELECT current_tier FROM user_safety_states WHERE user_id = ?", (owner[0],)).fetchone()[0] == "high"


def test_concurrent_users_are_isolated_even_with_shared_keys(app):
    owners = [_owner(app) for _ in range(4)]
    _concurrent(app, "multi-user", [
        (owner, f"key{i}", _record(str(i), group=n)) for n, owner in enumerate(owners) for i in range(5)
    ])
    for n, owner in enumerate(owners):
        snapshot = _read(app, owner)
        assert snapshot["version"] == 5
        assert {row["group"] for row in snapshot["state"]["pie_snapshots"]} == {n}
        assert _counts(app, owner) == (1, 5)


def test_retry_restarts_complete_transaction_and_exhaustion_rolls_back(app, owner, monkeypatch):
    service = importlib.import_module("services.perfectionism_merge_service")
    actual_persist = service._persist
    failures = [sqlite3.OperationalError("database is locked"), service._RetryWrite()]

    def fail_twice(*args):
        actual_persist(*args)
        if failures:
            raise failures.pop()

    monkeypatch.setattr(service, "_persist", fail_twice)
    with patch.object(service, "_backoff") as retries:
        assert _patch(app, owner, "retry", DELTA) == {"version": 1}
        assert retries.call_count == 2
    assert _counts(app, owner) == (1, 1)
    assert _read(app, owner)["state"]["workshop_mastery"]["pie"]["l2"] == 1
    monkeypatch.setattr(service, "_persist", lambda *args: (_ for _ in ()).throw(sqlite3.OperationalError("database is locked")))
    with patch.object(service, "_backoff") as retries:
        assert _patch(app, owner, "busy", DELTA, 503)["code"] == "state_busy"
        assert retries.call_count == service.MAX_ATTEMPTS - 1
    assert _counts(app, owner) == (1, 1)
