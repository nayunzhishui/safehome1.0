"""Diary ratings are integer observations, not coercions from other JSON types."""

from test_research_group_insights import _fresh_app, _insights, _participant


BASE = {"scene": "亲子沟通", "event_description": "合成日记", "parent_emotion": "着急"}


def test_invalid_ratings_do_not_supply_the_tenth_group_member(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path, monkeypatch)
    client = app.test_client()
    for n in range(9):
        _participant(client, f"rating-{n}", diaries=[("亲子沟通", "着急", 5)])
    _, headers = _participant(client, "rating-tenth")
    headers["Idempotency-Key"] = "rating-single-submit"
    for invalid in (False, True, -0.1, 6.9, 10.1, float("inf"), float("nan")):
        result = client.post("/api/diaries", headers=headers, json={**BASE, "parent_emotion_intensity": invalid})
        assert result.status_code == 400
        assert result.get_json()["error"]["details"]["field"] == "parent_emotion_intensity"
    assert _insights(client)["availability"] == "suppressed"
    created = client.post("/api/diaries", headers=headers, json={**BASE, "parent_emotion_intensity": 0})
    assert created.status_code == 201
    group = _insights(client)
    assert group["participant_count"] == group["record_count"] == 10
    assert group["affect"]["average_intensity"] == 4.5


def test_edit_cannot_overwrite_parent_or_child_rating_with_non_int(tmp_path, monkeypatch):
    client = _fresh_app(tmp_path, monkeypatch).test_client()
    _, headers = _participant(client, "rating-edit")
    created = client.post("/api/diaries", headers=headers, json={
        **BASE, "parent_emotion_intensity": "0", "child_emotion": "委屈", "child_emotion_intensity": 10.0,
    }).get_json()["data"]
    path = f"/api/diaries/{created['id']}"
    for field in ("child_emotion_intensity", "parent_emotion_intensity"):
        for invalid in (-0.2, 2.5, True, float("-inf")):
            result = client.patch(path, headers=headers, json={field: invalid})
            assert result.status_code == 400
            assert result.get_json()["error"]["details"]["field"] == field
    current = client.patch(path, headers=headers, json={"scene": "作业拖延"}).get_json()["data"]
    assert current["parent_emotion_intensity"] == 0
    assert current["child_emotion_intensity"] == 10
    unrated = client.patch(path, headers=headers, json={"child_emotion_intensity": None}).get_json()["data"]
    assert unrated["child_emotion_intensity"] is None


def test_diary_fields_are_text_not_stringified_objects(tmp_path, monkeypatch):
    client = _fresh_app(tmp_path, monkeypatch).test_client()
    _, headers = _participant(client, "text-types")
    for field in ("scene", "parent_emotion", "child_emotion", "event_description", "body_sensation",
                  "raw_text", "automatic_thought", "behavior", "event_time", "goal_id"):
        response = client.post("/api/diaries", headers=headers, json={**BASE, field: ["合成"]})
        assert response.status_code == 400
        assert response.get_json()["error"]["details"]["field"] == field
    # Backward-compatible defaults are intentional for legacy callers.
    legacy = client.post("/api/diaries", headers=headers, json=BASE).get_json()["data"]
    assert legacy["parent_emotion_intensity"] == 5
    assert legacy["child_emotion_intensity"] is None
