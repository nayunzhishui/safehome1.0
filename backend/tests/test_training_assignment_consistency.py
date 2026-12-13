"""Synthetic consistency checks across the plan, journey and offline reminder selection."""

from concurrent.futures import ThreadPoolExecutor
from datetime import date
import importlib
import json
from threading import Barrier

import pytest

from test_task23_full_implementation import _fresh_app, _headers, _login


ASSIGNMENT = {"phase": "practice", "cadence": "daily", "status": "active", "start_date": "2026-01-01"}


@pytest.fixture
def participant(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path, monkeypatch)
    assert str(tmp_path) in str(app.config["DATABASE_PATH"]) and app.config["DB_PROVIDER"] == "sqlite"
    client = app.test_client()
    uid, token = _login(client, "assignment-consistency")
    return app, client, uid, _headers(token)


def test_plan_and_journey_use_the_same_latest_assignment_as_reminders(participant):
    app, client, uid, headers = participant
    db = importlib.import_module("database")
    service = importlib.import_module("services.notification_service")
    app.config.update(WECHAT_TRAINING_DUE_TEMPLATE_ID="local-training", WECHAT_SUBSCRIBE_SEND_ENABLED=False)
    with app.app_context(), db.get_connection() as conn:
        conn.execute("UPDATE users SET wechat_openid = 'synthetic-training' WHERE id = ?", (uid,))
        for key, state in (("a", "active"), ("b", "paused")):
            conn.execute(
                """INSERT INTO records (id,user_id,module_type,source_id,data_json,created_at,updated_at,export_allowed)
                   VALUES (?,?,'training_plan_assignment','current',?,'2026-01-01','2026-01-01',0)""",
                (key, uid, json.dumps({**ASSIGNMENT, "status": state})),
            )
        conn.commit()
        service.record_consent(uid, "local-training", "accept")
        assert service.due_candidates() == []

    plan = client.get("/api/training-plan", headers=headers).get_json()["data"]
    assert plan["assignment"]["id"] == "b" and not plan["assignment"]["is_due_today"]
    journey = client.get("/api/journey/today", headers=headers).get_json()["data"]
    assert journey["state"] == "paused" and journey["primary_action"]["source_id"] == "b"
    saved = client.post("/api/training-plan/assignment", headers=headers, json=ASSIGNMENT)
    assert saved.status_code == 200 and saved.get_json()["data"]["id"] == "b"
    with app.app_context():
        assert [row["assignment_id"] for row in service.due_candidates()] == ["b"]


def test_partial_or_corrupted_schedule_cannot_become_a_new_daily_reminder(participant):
    app, client, uid, headers = participant
    db = importlib.import_module("database")
    schedule = importlib.import_module("services.training_schedule_service")
    for invalid in ({"cadence": "unknown"}, {"start_date": "2026-02-30"}, {"status": "invalid"}):
        assert schedule.assignment_schedule({**ASSIGNMENT, **invalid}) is None
    assert schedule.assignment_schedule({"cadence": "daily", "status": "active"})["is_due_today"]
    with app.app_context(), db.get_connection() as conn:
        conn.execute(
            """INSERT INTO records (id,user_id,module_type,source_id,data_json,created_at,updated_at,export_allowed)
               VALUES ('bad',?,'training_plan_assignment','current','[]','2026-01-01','2026-01-01',0)""",
            (uid,),
        )
        conn.commit()
        for value in ("[]", "not-json", '{"cadence":"unknown"}'):
            conn.execute("UPDATE records SET data_json = ? WHERE id = 'bad'", (value,))
            conn.commit()
            plan = client.get("/api/training-plan", headers=headers)
            assert plan.status_code == 200 and plan.get_json()["data"]["assignment"] is None
            journey = client.get("/api/journey/today", headers=headers)
            assert journey.status_code == 200 and journey.get_json()["data"]["primary_action"]["type"] == "start_assessment"


def test_invalid_training_inputs_have_no_side_effects(participant):
    app, client, uid, headers = participant
    database = importlib.import_module("database")
    for endpoint, payload in (
        ("recommendations/replay", ["not-an-object"]),
        ("assignment", ["not-an-object"]),
        ("assignment", {**ASSIGNMENT, "goal_text": ["not-text"]}),
        ("assignment", {**ASSIGNMENT, "status": False}),
    ):
        response = client.post("/api/training-plan/" + endpoint, headers=headers, json=payload)
        assert response.status_code == 400 and response.get_json()["error"]["code"] == "validation_error"
    with app.app_context(), database.get_connection() as conn:
        assert not conn.execute("SELECT id FROM records WHERE user_id = ?", (uid,)).fetchall()
        assert not conn.execute("SELECT id FROM recommendation_snapshots WHERE user_id = ?", (uid,)).fetchall()


def test_parallel_initial_saves_have_one_current_record(participant):
    app, _, uid, headers = participant
    database = importlib.import_module("database")
    barrier = Barrier(2)

    def save(phase):
        with app.test_client() as client:
            barrier.wait(timeout=15)
            response = client.post("/api/training-plan/assignment", headers=headers, json={**ASSIGNMENT, "phase": phase})
            assert response.status_code == 200
            return response.get_json()["data"]["id"]

    with ThreadPoolExecutor(max_workers=2) as pool:
        ids = list(pool.map(save, ["start", "practice"]))
    assert ids[0] == ids[1]
    with app.app_context(), database.get_connection() as conn:
        rows = conn.execute(
            "SELECT id FROM records WHERE user_id = ? AND module_type='training_plan_assignment' AND source_id='current'",
            (uid,),
        ).fetchall()
        assert [row["id"] for row in rows] == [ids[0]]


def test_cooldown_reorders_explanations_but_preserves_algorithm_evidence(participant):
    route = importlib.import_module("routes.training_plan")
    entry = {
        "card_ids": ["a", "b"], "cards": [{"id": "a"}, {"id": "b"}],
        "ranking_explanation": [
            {"card_id": "a", "rank": 1, "feedback_applied": True},
            {"card_id": "b", "rank": 2, "feedback_applied": False},
        ],
    }
    item, = route._deprioritize_recent_cards([entry], {"a": "2026-05-03"}, today=date(2026, 5, 3))
    assert item["card_ids"] == [card["id"] for card in item["cards"]] == ["b", "a"]
    assert [(reason["card_id"], reason["rank"], reason["feedback_applied"]) for reason in item["ranking_explanation"]] == [
        ("b", 1, False), ("a", 2, True),
    ]
    assert entry["ranking_explanation"][0] == {"card_id": "a", "rank": 1, "feedback_applied": True}
