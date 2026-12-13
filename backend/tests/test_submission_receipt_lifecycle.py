"""Synthetic lifecycle checks for participant submission receipts."""

import importlib

import pytest

from test_rc0810_f09 import _approve_checkin_card, _assessment_payload, _fresh_app, _register


@pytest.fixture
def participant(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path, monkeypatch)
    _approve_checkin_card(monkeypatch)
    client = app.test_client()
    uid, headers = _register(client, "synthetic-record-owner")
    with app.app_context():
        db = importlib.import_module("database")
        yield client, db, uid, {**headers, "Idempotency-Key": "own-submission"}


@pytest.mark.parametrize("path,table,payload", [
    ("goals", "goals", {"scene": "home", "smart_goal": "synthetic quiet time"}),
    ("diaries", "emotion_diaries", {
        "scene": "home", "event_description": "synthetic family evening",
        "parent_emotion": "worried", "parent_emotion_intensity": 5,
    }),
    ("checkins", "checkins", {"card_id": "three_second_pause", "completed": True}),
    ("assessment-results", "assessment_results", None),
    ("parent-assessments", "parent_assessment_submissions", None),
    ("emotion-thermometer", "emotion_thermometer", {"intensity_level": 5, "brief_text": "合成练习"}),
])
def test_removed_source_is_not_recreated_or_replayed_from_a_stored_response(participant, path, table, payload):
    client, db, uid, headers = participant
    if path == "assessment-results":
        payload, _ = _assessment_payload(client)
    elif path == "parent-assessments":
        form = client.get("/api/parent-assessment").get_json()["data"]
        payload = {
            "answers": {item["item_code"]: "3" for scale in form["scales"]["scales"] for item in scale["items"]},
            "research_consent": False, "participant_code": "synthetic",
        }
    endpoint = "/api/" + path
    first = client.post(endpoint, headers=headers, json=payload)
    assert first.status_code == 201
    resource_id = first.get_json()["data"]["id"]
    replay = client.post(endpoint, headers=headers, json=payload)
    assert replay.status_code == 200 and replay.get_json()["data"]["id"] == resource_id
    with db.get_connection() as conn:
        # Simulate a completed scoped erasure with the submission binding retained.
        assert conn.execute(f"DELETE FROM {table} WHERE user_id=? AND id=?", (uid, resource_id)).rowcount == 1
        conn.commit()
    stale = client.post(endpoint, headers=headers, json=payload)
    assert stale.status_code == 409
    assert stale.get_json()["error"]["code"] == "idempotency_state_conflict"
    assert resource_id not in stale.get_data(as_text=True)
    with db.get_connection() as conn:
        assert not conn.execute(f"SELECT 1 FROM {table} WHERE user_id=?", (uid,)).fetchone()
        assert conn.execute(
            "SELECT COUNT(*) FROM core_idempotency_records WHERE actor_id=? AND resource_id=?", (uid, resource_id)
        ).fetchone()[0] == 1


def test_an_original_key_no_longer_returns_a_record_whose_owner_changed(participant):
    client, db, uid, headers = participant
    other, _ = _register(client, "synthetic-new-owner")
    goal = {"scene": "home", "smart_goal": "synthetic pause"}
    first = client.post("/api/goals", headers=headers, json=goal)
    assert first.status_code == 201
    resource_id = first.get_json()["data"]["id"]
    with db.get_connection() as conn:
        conn.execute("UPDATE goals SET user_id=? WHERE user_id=? AND id=?", (other, uid, resource_id))
        conn.commit()
    stale = client.post("/api/goals", headers=headers, json=goal)
    assert stale.status_code == 409 and stale.get_json()["error"]["code"] == "idempotency_state_conflict"
    assert resource_id not in stale.get_data(as_text=True)


@pytest.mark.parametrize("raw", ['{"id":"different"}', '{"id":"same","user_id":"another"}', '[]', '{'])
def test_unreadable_or_mismatched_cached_receipt_returns_a_controlled_conflict(participant, raw):
    client, db, uid, headers = participant
    goal = {"scene": "home", "smart_goal": "synthetic pause"}
    first = client.post("/api/goals", headers=headers, json=goal)
    assert first.status_code == 201
    resource_id = first.get_json()["data"]["id"]
    with db.get_connection() as conn:
        conn.execute(
            "UPDATE core_idempotency_records SET response_json=? WHERE actor_id=? AND resource_id=?",
            (raw.replace("same", resource_id), uid, resource_id),
        )
        conn.commit()
    retry = client.post("/api/goals", headers=headers, json=goal)
    assert retry.status_code == 409
    assert not retry.get_json().get("data")
    with db.get_connection() as conn:
        assert conn.execute("SELECT COUNT(*) FROM goals WHERE user_id=?", (uid,)).fetchone()[0] == 1
