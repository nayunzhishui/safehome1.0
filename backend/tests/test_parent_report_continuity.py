"""Synthetic parent-report checks: client time quality and consistent next steps."""

import pytest

from test_risk_review_route import _high_signal
from test_submission_receipt_lifecycle import participant


def _payload(client):
    form = client.get("/api/parent-assessment").get_json()["data"]
    return {
        "answers": {x["item_code"]: 3 for scale in form["scales"]["scales"] for x in scale["items"]},
        "participant_code": "synthetic",
    }


def test_submission_detail_and_replay_agree_on_next_step(participant):
    client, db, uid, headers = participant
    path = "/api/parent-assessments"
    for kind, question in (("ordinary", "合成练习"), ("safety", _high_signal())):
        request = dict(headers={**headers, "Idempotency-Key": "parent-" + kind},
                       json={**_payload(client), "question_answers": {"q6": question}})
        response = client.post(path, **request)
        assert response.status_code == 201
        data = response.get_json()["data"]
        assert data["risk"]["allow_auto_feedback"] is (kind == "ordinary")
        replay = client.post(path, **request)
        detail = client.get(f"{path}/{data['id']}", headers=headers)
        assert replay.status_code == detail.status_code == 200
        for record in [data, replay.get_json()["data"], detail.get_json()["data"]]:
            report = record["report"]
            assert report["course"] == report["course_label"]
            if kind == "safety":
                assert report["course_id"] is None
                assert report["course"] == "人工关注与现实支持"
                assert report["action"] == data["risk"]["safe_response"]
            else:
                assert report["course_id"] and report["course_label"]
    with db.get_connection() as conn:
        assert conn.execute("SELECT COUNT(*) FROM parent_assessment_submissions WHERE user_id=?", (uid,)).fetchone()[0] == 2


@pytest.mark.parametrize("started,completed,seconds,flags", [
    (None, None, 0, []),
    ("2026-08-24T09:00:00+08:00", "2026-08-24T01:01:00+00:00", 60, []),
    ("2026-08-24T09:00:00", "2026-08-24T09:00:59", 59, ["too_fast"]),
    ("2026-08-24T09:00:00.100Z", "2026-08-24T09:00:00.500Z", 0, ["too_fast"]),
    ("2026-08-24T09:00:00", "2026-08-24T09:01:00+08:00", 0, ["invalid_duration"]),
    ("2026-08-24T09:00:00Z", "2026-08-24T09:01:00+08:00", 0, ["invalid_duration"]),
    ("unavailable", "2026-08-24T09:01:00Z", 0, ["invalid_duration"]),
])
def test_time_flags_distinguish_missing_invalid_and_fast(started, completed, seconds, flags):
    from services.parent_assessment_service import build_quality_flags

    result = build_quality_flags({"started_at": started, "completed_at": completed, "participant_code": "test"}, {})
    assert result["flags"] == flags
    assert result["duration_seconds"] == seconds


@pytest.mark.parametrize("contracted", [False, True])
def test_clock_mismatch_does_not_interrupt_feedback_or_safety_review(participant, contracted):
    client, db, uid, headers = participant
    if contracted:
        client.application.config.update(
            DEPLOYMENT_CHANNEL="contracted_2b_batch", HUMAN_REVIEW_QUEUE_ENABLED=True,
            DUTY_SUPERVISOR_ROSTER_CONFIGURED=True, SIGNED_EMERGENCY_PROTOCOL_ID="risk-review-test",
        )
    payload = {**_payload(client), "started_at": "2026-08-24T09:00:00",
               "completed_at": "2026-08-24T09:01:00+08:00", "question_answers": {"q6": _high_signal()}}
    response = client.post("/api/parent-assessments", headers=headers, json=payload)
    assert response.status_code == 201
    data = response.get_json()["data"]
    assert data["risk"]["requires_review"] is contracted
    assert data["risk"]["allow_auto_feedback"] is False
    assert data["quality_flags"]["flags"] == ["invalid_duration"]
    assert data["report"]["quality_flags"] == data["quality_flags"]
    assert data["report"]["metrics"][-1]["value"] == "需复核"
    with db.get_connection() as conn:
        row = conn.execute("SELECT duration_seconds, quality_flags_json FROM parent_assessment_submissions WHERE user_id=?",
                           (uid,)).fetchone()
        review_count = conn.execute(
            "SELECT COUNT(*) FROM risk_review_records WHERE source_type='parent_assessment' AND source_id=?",
            (data["id"],),
        ).fetchone()[0]
        assert review_count == int(contracted)
        assert row["duration_seconds"] == 0
        assert db.json_loads(row["quality_flags_json"], {}) == data["quality_flags"]


def test_invalid_object_shapes_never_create_half_a_report(participant):
    client, db, uid, headers = participant
    url = "/api/parent-assessments"
    valid = _payload(client)
    for bad in (["not a form"], {**valid, "completed_at": ["unavailable"]}, {**valid, "started_at": {}}):
        response = client.post(url, headers=headers, json=bad)
        assert response.status_code == 400
    with db.get_connection() as conn:
        assert not conn.execute("SELECT 1 FROM parent_assessment_submissions WHERE user_id=?", (uid,)).fetchone()
    response = client.post(url, headers=headers, json=valid)
    assert response.status_code == 201
    action = client.post(f"{url}/{response.get_json()['data']['id']}/actions", headers=headers, json=["not an action"])
    assert action.status_code == 400
    with db.get_connection() as conn:
        assert not conn.execute("SELECT 1 FROM parent_report_actions").fetchone()
