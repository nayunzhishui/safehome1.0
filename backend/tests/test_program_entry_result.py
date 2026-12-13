"""Program-detail receives the same decision as the saved private entry."""

import json

import pytest

from test_risk_review_route import _high_signal
from test_t10_routes import _fresh_app, _wechat_login


URL = "/api/programs/self_compassion_exam_anxiety/entries"


@pytest.fixture
def session(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path, monkeypatch)
    client = app.test_client()
    uid, token = _wechat_login(client, "synthetic-program-owner")
    with app.app_context():
        from database import get_connection

        yield client, {"Authorization": f"Bearer {token}"}, uid, get_connection


@pytest.mark.parametrize("contracted", [False, True])
def test_current_tier_reaches_program_detail_even_when_no_human_queue(session, contracted):
    client, headers, uid, connect = session
    if contracted:
        client.application.config.update(
            DEPLOYMENT_CHANNEL="contracted_2b_batch", HUMAN_REVIEW_QUEUE_ENABLED=True,
            DUTY_SUPERVISOR_ROSTER_CONFIGURED=True, SIGNED_EMERGENCY_PROTOCOL_ID="synthetic-test",
        )
    for text, expected in (("今天先练习一小步", "low"), (_high_signal(), "high")):
        response = client.post(URL, json={"session_no": 1, "reflection": text}, headers=headers)
        assert response.status_code == 201
        data = response.get_json()["data"]
        screened = json.loads(data["record"]["data_json"])["risk"]
        assert data["risk_level"] == screened["risk_level"] == expected
        assert data["requires_review"] is (contracted and expected == "high")
        assert data["risk_safe_response"] == (screened["safe_response"] if expected == "high" else None)
        assert {"matched_categories", "safety_state", "matched_rule_ids"}.isdisjoint(data)
        with connect() as conn:
            reviews = conn.execute(
                "SELECT COUNT(*) FROM risk_review_records WHERE user_id=? AND source_type='program_entry' AND source_id=?",
                (uid, data["record"]["id"]),
            ).fetchone()[0]
            assert reviews == int(data["requires_review"])


def test_response_does_not_label_an_unknown_outcome_as_low_or_promised_review(session, monkeypatch):
    client, headers, _, _ = session
    from routes import programs

    result = {"risk_level": "unknown", "allow_auto_feedback": False, "requires_review": False,
              "safe_response": "合成提示"}
    monkeypatch.setattr(programs, "screen_text", lambda *args: result)
    response = client.post(URL, json={"session_no": 1, "reflection": "合成记录"}, headers=headers)
    assert response.status_code == 201
    data = response.get_json()["data"]
    assert data["risk_level"] is None and data["requires_review"] is False
    assert data["risk_safe_response"] == result["safe_response"]


def test_invalid_input_is_not_truncated_into_a_valid_observation(session):
    client, headers, uid, connect = session
    base = {"session_no": 1, "reflection": "练习"}
    for body in (
        ["not a form"], {**base, "session_no": True}, {**base, "session_no": 1.9},
        {**base, "distress_before": True}, {**base, "distress_after": 6.9},
        {**base, "distress_after": "unknown"}, {**base, "distress_before": {}},
    ):
        assert client.post(URL, json=body, headers=headers).status_code == 400
    with connect() as conn:
        assert not conn.execute("SELECT 1 FROM records WHERE user_id=? AND module_type='program_entry'", (uid,)).fetchone()
    valid = {**base, "session_no": "1", "distress_before": "10", "distress_after": 0}
    assert client.post(URL, json=valid, headers=headers).status_code == 201
    entry = client.get(URL, headers=headers).get_json()["data"]["items"][0]
    assert entry["distress_before"] == 10 and entry["distress_after"] == 0
