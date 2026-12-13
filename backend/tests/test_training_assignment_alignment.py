"""Saving a schedule must agree with reading it, journey and reminder cadence."""
import importlib
from datetime import datetime, timedelta, timezone

from test_task23_full_implementation import _fresh_app, _headers, _login


def test_assignment_ignores_skips_after_latest_completed_checkin(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path, monkeypatch)
    assert app.config["DB_PROVIDER"] == "sqlite" and str(tmp_path) in str(app.config["DATABASE_PATH"])
    db = importlib.import_module("database")
    schedule = importlib.import_module("services.training_schedule_service")
    today = schedule.current_local_day()
    yesterday = today - timedelta(days=1)
    completed_at = datetime(yesterday.year, yesterday.month, yesterday.day, 6, tzinfo=timezone.utc)
    client = app.test_client()
    uid, token = _login(client, "training-plan-checkin")
    with app.app_context(), db.get_connection() as conn:
        for offset in range(22):
            conn.execute(
                """INSERT INTO checkins (id, user_id, card_id, completed, created_at)
                   VALUES (?, ?, 'three_second_pause', ?, ?)""",
                (f"sample-{offset}", uid, int(offset == 0), (completed_at + timedelta(minutes=offset)).isoformat()),
            )
        conn.commit()
    value = {"phase": "practice", "cadence": "weekly", "status": "active", "start_date": yesterday.isoformat()}
    saved = client.post("/api/training-plan/assignment", headers=_headers(token), json=value)
    assert saved.status_code == 200
    response = client.get("/api/training-plan", headers=_headers(token))
    assert response.status_code == 200
    plan = response.get_json()["data"]
    assert plan["has_recent_checkin"] and plan["last_completed_card_ids"] == ["three_second_pause"]
    expected = (yesterday + timedelta(days=7)).isoformat()
    assert plan["assignment"]["next_practice_date"] == expected
    assert saved.get_json()["data"]["next_practice_date"] == expected
    assert not saved.get_json()["data"]["is_due_today"] and not plan["assignment"]["is_due_today"]


def test_invalid_calendar_day_does_not_overwrite_existing_assignment(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path, monkeypatch)
    client = app.test_client()
    _, token = _login(client, "training-plan-date")
    value = {"phase": "start", "cadence": "daily", "start_date": "2028-02-29"}
    path = "/api/training-plan/assignment"
    assert client.post(path, headers=_headers(token), json=value).status_code == 200
    for invalid in ("2026-02-29", "2026-04-31", "2027-13-11", "0000-01-01"):
        response = client.post(path, headers=_headers(token), json={**value, "start_date": invalid})
        assert response.status_code == 400
        assert response.get_json()["error"]["code"] == "invalid_start_date"
    plan = client.get("/api/training-plan", headers=_headers(token)).get_json()["data"]
    assert plan["assignment"]["start_date"] == "2028-02-29"
