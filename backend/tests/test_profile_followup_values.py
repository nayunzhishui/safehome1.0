"""Follow-up ratings are distinct from diary scores and sandplay coordinates."""

import pytest

from test_student_profile_submission_parity import _post, profile_client


@pytest.fixture
def student(profile_client):
    _, client, headers, payload, db = profile_client
    report = _post(client, headers, payload, 201)
    return client, headers, f"/api/profile-results/{report['student_profile_id']}", db


def test_optional_pressure_stays_missing_and_both_endpoints_reach_trends(student):
    client, headers, path, _ = student
    for number, score in enumerate([{}, {"state_score": "1"}, {"state_score": 5}], 1):
        response = client.post(
            path + "/followups", json={"round_no": str(number), **score}, headers=headers,
        )
        assert response.status_code == 201
    trends = client.get(path + "/visuals", headers=headers).get_json()["data"]["trends"]
    assert [(p["round"], p["state_score"]) for p in trends[1:]] == [(1, None), (2, 1), (3, 5)]


def test_invalid_ratings_and_rounds_never_create_a_record(student):
    client, headers, path, db = student
    non_record = client.post(path + "/followups", json=[], headers=headers)
    assert non_record.status_code == 400
    assert non_record.get_json()["error"]["details"]["field"] == "followup"
    for field, values in (("state_score", [False, True, 3.5, 0, 6]), ("round_no", [True, 1.5, -1])):
        for value in values:
            response = client.post(path + "/followups", json={field: value}, headers=headers)
            assert response.status_code == 400
            assert response.get_json()["error"]["details"]["field"] == field
    assert client.get(path + "/followups", headers=headers).get_json()["data"]["items"] == []
    with db.connection_scope() as conn:
        assert not conn.execute("SELECT 1 FROM records WHERE module_type = 'profile_followup'").fetchone()


def test_sandplay_accepts_edges_and_fractions_but_not_switches_or_unknown_types(student):
    client, headers, path, db = student
    url = path + "/sandplay"
    point = {"type": "stone", "x": 0, "y": 100}
    for invalid in ({"type": []}, {"type": "unknown"}, {"x": False}, {"y": True}, {"x": 101}):
        response = client.post(url, json={"scene": {"symbols": [{**point, **invalid}]}}, headers=headers)
        assert response.status_code == 400
        assert response.get_json()["error"]["code"] == "invalid_sandplay_scene"
    scene = {"symbols": [point, {"type": "tree", "x": "12.5", "y": 74.8}]}
    response = client.post(url, json={"scene": scene}, headers=headers)
    assert response.status_code == 201
    saved = client.get(url, headers=headers).get_json()["data"]["items"]
    assert len(saved) == 1 and saved[0]["scene"] == scene
    assert saved[0]["summary"]["symbol_count"] == 2
    with db.connection_scope() as conn:
        assert len(conn.execute("SELECT 1 FROM records WHERE module_type = 'sandplay_task'").fetchall()) == 1
