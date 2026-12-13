"""The same completed practice should contribute one coherent pair across reports."""

from datetime import datetime, timedelta

from test_p7_03_export_inventory_and_smoke import app, insert


CARD = "three_second_pause"


def _seed(app, observations, readings=()):
    from database import get_connection, now_iso

    stamp = now_iso()
    with app.app_context(), get_connection() as conn:
        for tid, uid, level in readings:
            insert(conn, "emotion_thermometer", id=tid, user_id=uid, intensity_level=level,
                   created_at=stamp, updated_at=stamp)
        for n, (completed, before, after, first, second) in enumerate(observations):
            insert(conn, "checkins", id=f"sample-{n}", user_id="parent", card_id=CARD,
                   completed=completed, diary_id="diary-parent", emotion_before=before, emotion_after=after,
                   before_thermometer_id=first, after_thermometer_id=second, created_at=stamp)
        conn.commit()
    return datetime.fromisoformat(stamp).date()


def _summary(app, path):
    response = app.test_client().get("/api/" + path, headers=app.test_headers["parent"])
    assert response.status_code == 200
    return response.get_json()["data"]


def _report_pairs(app, day):
    from services import deep_report_service as deep
    from services.report_service import _build_practice_pairs

    with app.app_context():
        start, end = day - timedelta(days=1), day + timedelta(days=1)
        weekly = _build_practice_pairs("parent", start.isoformat(), end.isoformat())
        completed = deep._load_checkins("parent", start, end)
        ranked = deep._top_cooling_cards(completed, {})
        scenes = deep._scene_cards(completed, {"diary-parent": {"scene": "练习"}}, {})
    return sorted((item["before"], item["after"]) for item in weekly), ranked, scenes


def test_skipped_and_incomplete_attempts_do_not_become_effects(app):
    _seed(app, [(0, 10, 0, None, None), (1, 9, None, None, None)])
    for path in ("training-effectiveness", "progress-summary"):
        data = _summary(app, path)
        assert data["checkins"]["count"] == 2
        assert data["checkins"]["completed_count"] == 1
        assert data["checkins"]["average_emotion_delta"] is None
    assert _summary(app, "training-effectiveness")["per_card_effectiveness"] == []


def test_linked_pair_precedence_and_whole_slider_fallback(app):
    day = _seed(app, [
        (1, 4, 9, "first", "second"),           # linked readings win
        (1, 7, 2, "first", "first"),            # same measurement twice is not a pair
        (1, 8, 5, "first", "other"),            # do not mix one reading with one slider
        (1, None, 1, "first", "other"),         # neither source yields a pair
        (1, None, None, "first", "first"),
        (0, 3, 2, "first", "second"),
    ], [("first", "parent", 10), ("second", "parent", 0), ("other", "student", 1)])
    data = _summary(app, "training-effectiveness")
    card, = data["per_card_effectiveness"]
    assert card["sample_count"] == 3 and card["thermometer_pair_count"] == 1
    assert card["average_intensity_delta"] == -6
    assert CARD not in data["next_action"]
    assert "开口前停三秒" in data["next_action"]
    pairs, ranking, scenes = _report_pairs(app, day)
    assert pairs == [(7, 2), (8, 5), (10, 0)]
    assert ranking[0]["practice_count"] == 3 and ranking[0]["median_drop"] == 5
    assert scenes["items"][0]["count"] == 3 and scenes["items"][0]["median_drop"] == 5


def test_invalid_history_does_not_bias_or_break_other_measurements(app):
    day = _seed(app, [
        (1, "old", 5, None, None), (1, 11, 3, None, None), (1, 7, 3.5, None, None),
        (1, 0, 10, None, None), (1, 6, 2, "bad", "after"),
    ], [("bad", "parent", -1), ("after", "parent", 9)])
    summary = _summary(app, "training-effectiveness")
    assert summary["checkins"]["completed_count"] == 5
    assert summary["checkins"]["average_emotion_delta"] == 3
    card, = summary["per_card_effectiveness"]
    assert card["sample_count"] == 2 and card["thermometer_pair_count"] == 0
    assert card["average_intensity_delta"] == 3
    pairs, ranking, _ = _report_pairs(app, day)
    assert pairs == [(0, 10), (6, 2)]
    assert ranking[0]["practice_count"] == 2 and ranking[0]["median_drop"] == -3
    assert _summary(app, "progress-summary")["thermometer"]["count"] == 1


def test_invalid_checkin_rating_is_not_written_or_silently_converted(app):
    client = app.test_client()
    headers = {**app.test_headers["parent"], "Idempotency-Key": "synthetic-score"}
    for rating in (-1, 11, 4.25, False, "unavailable"):
        result = client.post("/api/checkins", headers=headers,
                             json={"card_id": CARD, "emotion_before": rating, "emotion_after": 0})
        assert result.status_code == 400
        assert result.get_json()["error"]["code"] == "validation_error"
    valid = {"card_id": CARD, "emotion_before": "10", "emotion_after": 0}
    response = client.post("/api/checkins", headers=headers, json=valid)
    assert response.status_code == 201
    retry = client.post("/api/checkins", headers=headers, json={**valid, "emotion_before": 10})
    assert retry.status_code == 200 and retry.get_json()["data"]["idempotency_replayed"]
    assert _summary(app, "training-effectiveness")["checkins"]["average_emotion_delta"] == -10
