"""One recommendation receipt per user and key, projected against current source data."""

from concurrent.futures import ThreadPoolExecutor
from threading import Barrier
import importlib

import pytest

from test_task23_full_implementation import _assessment, _fresh_app, _headers, _login


REPLAY = "/api/training-plan/recommendations/replay"
SNAPSHOTS = "/api/training-plan/recommendation-snapshots/"


@pytest.fixture
def source(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path, monkeypatch)
    assert app.config["DB_PROVIDER"] == "sqlite" and str(tmp_path) in str(app.config["DATABASE_PATH"])
    client = app.test_client()
    uid, token = _login(client, "snapshot-owner")
    result_id = _assessment(client, token)
    payload = {"source_result_id": result_id, "strategy_version": "legacy_rule_order_v1"}
    return app, uid, client, _headers(token, "one-recommendation"), payload


def test_retry_projects_existing_receipt_without_recomputing_and_rechecks_ownership(source, monkeypatch):
    app, uid, client, headers, payload = source
    service = importlib.import_module("services.training_recommendation_service")
    db = importlib.import_module("database")
    created = client.post(REPLAY, headers=headers, json=payload)
    assert created.status_code == 201
    item = created.get_json()["data"]

    def unavailable():
        raise AssertionError("a retry must not rely on today's ranking rules")

    monkeypatch.setattr(service, "_load_rules", unavailable)
    replay = client.post(REPLAY, headers=headers, json=payload)
    assert replay.status_code == 200 and replay.get_json()["data"]["id"] == item["id"]
    conflict = client.post(REPLAY, headers=headers, json={**payload, "strategy_version": "feedback_adaptive_v2"})
    assert conflict.status_code == 409 and conflict.get_json()["error"]["code"] == "idempotency_conflict"
    with app.app_context(), db.get_connection() as conn:
        conn.execute("DELETE FROM assessment_results WHERE id = ? AND user_id = ?", (payload["source_result_id"], uid))
        conn.commit()
    assert client.post(REPLAY, headers=headers, json=payload).status_code == 404
    assert client.get(SNAPSHOTS + item["id"], headers=headers).status_code == 404


def test_concurrent_replay_has_one_snapshot_and_audit(source):
    app, uid, _, headers, payload = source
    db = importlib.import_module("database")
    barrier = Barrier(3)

    def replay(_):
        with app.test_client() as client:
            barrier.wait(timeout=15)
            response = client.post(REPLAY, headers=headers, json=payload)
            return response.status_code, (response.get_json() or {}).get("data", {})

    with ThreadPoolExecutor(max_workers=3) as pool:
        results = list(pool.map(replay, range(3)))
    assert sorted(status for status, _ in results) == [200, 200, 201]
    assert len({data["id"] for _, data in results}) == 1
    with app.app_context(), db.get_connection() as conn:
        assert len(conn.execute("SELECT id FROM recommendation_snapshots WHERE user_id = ?", (uid,)).fetchall()) == 1
        assert len(conn.execute(
            "SELECT id FROM audit_logs WHERE actor_id=? AND action='recommendation_strategy_replayed'", (uid,)
        ).fetchall()) == 1


def test_corrupt_source_or_snapshot_never_exposes_unverified_cards(source):
    app, _, client, headers, payload = source
    db = importlib.import_module("database")
    item = client.post(REPLAY, headers=headers, json=payload).get_json()["data"]
    with app.app_context(), db.get_connection() as conn:
        conn.execute("UPDATE recommendation_snapshots SET recommended_card_ids_json = 'bad' WHERE id = ?", (item["id"],))
        conn.commit()
    corrupt = client.get(SNAPSHOTS + item["id"], headers=headers)
    assert corrupt.status_code == 200 and corrupt.get_json()["data"]["recommended_card_ids"] == []
    with app.app_context(), db.get_connection() as conn:
        conn.execute("UPDATE recommendation_snapshots SET recommended_card_ids_json = ? WHERE id = ?",
                     ('["emotion_naming"]', item["id"]))
        for raw in ("bad", "[]", '{"dimensions":null}', '{"dimensions":[{"key":"x","score":true}]}'):
            conn.execute("UPDATE assessment_results SET scores_json = ? WHERE id = ?", (raw, payload["source_result_id"]))
            conn.commit()
            read = client.get(SNAPSHOTS + item["id"], headers=headers)
            assert read.status_code == 200 and not read.get_json()["data"]["recommended_card_ids"]
            plan = client.get("/api/training-plan", headers=headers)
            assert plan.status_code == 200 and not plan.get_json()["data"]["plan_items"]
            invalid = client.post(REPLAY, headers=headers, json=payload)
            assert invalid.status_code == 400 and invalid.get_json()["error"]["code"] == "validation_error"


def test_withdrawn_participant_vote_is_not_used_in_feedback_ranking(source):
    app, uid, client, headers, _ = source
    db = importlib.import_module("database")
    service = importlib.import_module("services.training_recommendation_service")
    card = "emotion_naming"
    receipt = client.post("/api/feedback-ledger", headers=headers, json={
        "source_type": "training_recommendation", "source_id": card,
        "content_version": "card-v1", "evaluation": "uncomfortable",
    })
    assert receipt.status_code == 201
    with app.app_context(), db.get_connection() as conn:
        assert service._load_card_feedback(uid, conn)[card]["uncomfortable"] == 1
        # Imported legacy data can have a lagging status column.
        conn.execute("UPDATE feedback_ledger SET participant_status='withdrawn' WHERE user_id=?", (uid,))
        conn.commit()
        assert card not in service._load_card_feedback(uid, conn)
