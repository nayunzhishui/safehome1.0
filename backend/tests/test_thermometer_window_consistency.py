"""Personal baseline, day, trend and receipts must count valid observations."""

from test_emotion_thermometer_receipt import app


BASE = "/api/emotion-thermometer"


def _insert(app, *observations, owner="owner"):
    with app.app_context():
        from database import get_connection, new_id
        with get_connection() as conn:
            for when, level in observations:
                conn.execute(
                    """INSERT INTO emotion_thermometer (id, user_id, intensity_level, created_at, updated_at)
                       VALUES (?, ?, ?, ?, ?)""",
                    (new_id("t"), owner, level, when, when),
                )


def _baseline(app):
    with app.app_context():
        from services.personal_baseline_service import build_personal_baseline
        return build_personal_baseline("owner", today="2026-12-10")


def test_future_or_invalid_data_do_not_establish_the_first_valid_day(app):
    _insert(app, ("2026-12-20T10:00:00Z", 2))
    assert _baseline(app) == {"available": False, "need_days": 14, "need_records": 6}
    _insert(app, ("2026-11-01T10:00:00Z", 15), ("2026-12-10T01:00:00Z", 0),
            ("2026-12-09T02:00:00Z", 0.8), ("not-a-date", 4), ("9999-12-31T23:00:00Z", 7))
    assert _baseline(app) == {"available": False, "need_days": 14, "need_records": 5}


def test_beijing_window_includes_zero_and_ten_without_replacing_missingness(app):
    _insert(app, ("2026-11-12T15:59:59Z", 9), ("2026-11-12T16:00:00Z", 0),
            ("2026-11-13T08:00:00+08:00", 2), ("2026-11-20T04:00:00Z", 4),
            ("2026-11-21T04:00:00Z", 6), ("2026-12-09T17:00:00Z", 8),
            ("2026-12-10T15:59:59Z", 10), ("2026-12-10T16:00:00Z", 1),
            ("2026-12-10T00:00:00Z", "missing"))
    _insert(app, ("2026-12-10T09:00:00Z", 5), owner="other")
    assert _baseline(app) == {"available": True, "window_days": 28, "record_count": 6, "median": 5, "q1": 2.5, "q3": 7.5}


def test_day_trend_and_receipt_agree_for_mixed_offsets_and_incomplete_history(app):
    # The first two timestamps are 00:01 and 23:59 Beijing on the same day.
    _insert(app, ("2026-12-09T08:01:00-08:00", 0), ("2026-12-11T04:59:00+13:00", 10),
            ("2026-12-10T02:00:00Z", "missing"), ("2026-12-10T04:00:00Z", 2.6),
            ("2026-12-10Tabc", 5), ("2026-12-09T06:15:00Z", 6), ("2026-12-08T09:10:00Z", 13))
    client = app.test_client()
    headers = app.test_headers["owner"]
    for part in ("day", "trend"):
        view = client.get(BASE + f"/{part}?date=2026-12-10&range=today", headers=headers)
        assert view.status_code == 200
        data = view.get_json()["data"]
        assert data["summary"]["count"] == 2
        assert data["summary"]["avg"] == 5
        if part == "trend":
            assert data["daily_series"][0]["latest_level"] == 10
    saved = client.post(BASE, headers=headers, json={"intensity_level": 5, "created_at": "2026-12-10T15:59:30Z"})
    assert saved.status_code == 201
    receipt = saved.get_json()["data"]["receipt"]
    assert receipt["sequence_today"] == 3 and receipt["today_intensity_avg"] == 5
    assert receipt["recent_week_intensity_avg"] == 6


def test_timestamp_overflow_returns_existing_validation_response(app):
    headers = app.test_headers["owner"]
    client = app.test_client()
    response = client.post(BASE, headers=headers, json={"intensity_level": 5, "created_at": "9999-12-31T23:35:00Z"})
    assert response.status_code == 400
    assert response.get_json()["error"]["code"] == "invalid_created_at"
    assert client.get(BASE + "/trend?date=0001-01-02&range=30d", headers=headers).status_code == 400
