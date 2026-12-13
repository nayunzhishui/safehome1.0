"""F10: voluntary exit remains possible while new collection is closed."""
import pytest

from test_task38_f10_action_followup import _action_payload, _app, _ready_case, _seed


@pytest.fixture
def flow(tmp_path, monkeypatch):
    app = _app(tmp_path, monkeypatch)
    headers = _seed(app)
    client = app.test_client()
    case, feedback = _ready_case(client, headers)
    return client, headers, case, feedback


def _choose(flow, key="choose", **changes):
    client, headers, case, feedback = flow
    return client.post(
        f"/api/therapeutic-assessment/cases/{case}/actions",
        headers={**headers["p-f10"], "Idempotency-Key": key},
        json=_action_payload(feedback, **changes),
    )


def _update(flow, action, status, key, **changes):
    client, headers, _, _ = flow
    return client.patch(
        f"/api/therapeutic-assessment/actions/{action['id']}",
        headers={**headers["p-f10"], "Idempotency-Key": key},
        json={"status": status, "expected_version": action["version"], **changes},
    )


def _follow(flow, action, key="follow"):
    client, headers, _, _ = flow
    return client.post(
        f"/api/therapeutic-assessment/actions/{action['id']}/followups",
        headers={**headers["p-f10"], "Idempotency-Key": key},
        json={"kind": "O", "content": "这是一次自愿记录。", "observed_at": "2026-07-27T12:00:00+08:00"},
    )


@pytest.mark.parametrize("exit_status", ["stopped", "declined"])
def test_withdrawn_case_allows_exit_without_new_notes_or_progress(flow, exit_status):
    client, headers, case, _ = flow
    action = _choose(flow).get_json()["data"]
    path = f"/api/therapeutic-assessment/cases/{case}"
    withdrawn = client.post(path + "/withdraw", headers={**headers["p-f10"], "Idempotency-Key": "quit"}, json={})
    assert withdrawn.status_code == 200
    result = _update(flow, action, exit_status, "stop", followup_note="不再采集", linked_checkin_id="not-linked")
    assert result.status_code == 200
    stopped = result.get_json()["data"]
    assert stopped["status"] == exit_status and not stopped["followup_note"] and not stopped["linked_checkin_id"]
    retry = _update(flow, action, exit_status, "stop", followup_note="不再采集", linked_checkin_id="not-linked")
    assert retry.status_code == 200 and retry.get_json()["data"]["version"] == stopped["version"]
    assert _update(flow, stopped, "completed", "late").status_code == 409
    assert _choose(flow).status_code == 409
    assert _follow(flow, stopped).status_code == 409
    current = client.get(path, headers=headers["p-f10"]).get_json()["data"]
    assert current["workflow_state"] == "withdrawn" and current["version"] == withdrawn.get_json()["data"]["version"]


def test_action_cannot_complete_after_voluntary_stop(flow):
    chosen = _choose(flow).get_json()["data"]
    stopped = _update(flow, chosen, "stopped", "stop").get_json()["data"]
    assert _update(flow, stopped, "completed", "late").status_code == 409
    assert _choose(flow).get_json()["data"]["status"] == "stopped"


def test_feedback_must_still_be_effective_at_completion_and_followup(flow):
    client, headers, _, feedback = flow
    action = _choose(flow).get_json()["data"]
    withdrawal = client.post(
        f"/api/therapeutic-assessment/feedback-versions/{feedback}/withdraw",
        headers={**headers["s-f10"], "Idempotency-Key": "withdraw-version"},
        json={"reason": "需要重新核对", "expected_lifecycle_version": 1},
    )
    assert withdrawal.status_code == 200
    assert _update(flow, action, "completed", "finish").status_code == 409
    assert _follow(flow, action).status_code == 409
    assert _update(flow, action, "stopped", "stop").status_code == 200


def test_reference_must_be_the_sent_version_not_a_new_draft(flow):
    client, headers, case, feedback = flow
    revised = client.post(
        f"/api/therapeutic-assessment/feedback-versions/{feedback}/revise",
        headers={**headers["r-f10"], "Idempotency-Key": "new-draft"},
        json={"revision_reason": "依据新核对意见更新", "expected_lifecycle_version": 1},
    )
    assert revised.status_code == 201
    assert _choose(flow, feedback_version_id=revised.get_json()["data"]["id"]).status_code == 409
    assert _choose(flow, key="current-version").status_code == 201


def test_safety_pause_blocks_new_completion_but_preserves_exit(flow):
    client, _, case, _ = flow
    chosen = _choose(flow).get_json()["data"]
    with client.application.app_context():
        from database import get_connection
        with get_connection() as conn:
            conn.execute(
                "UPDATE therapeutic_assessment_cases SET risk_level = 'high', safety_state = 'needs_human_review' WHERE id = ?",
                (case,),
            )
            conn.commit()
    assert _update(flow, chosen, "completed", "finish").status_code == 409
    assert _update(flow, chosen, "declined", "decline").status_code == 200


def test_calendar_date_and_action_specific_receipts(flow):
    assert _choose(flow, key="date", planned_date="2026-02-29").status_code == 400
    original = _choose(flow).get_json()["data"]
    assert _choose(flow, action_text="不同的安排").status_code == 409
    other = _choose(flow, key="other", action_text="不同的安排").get_json()["data"]
    assert _update(flow, original, "completed", "finish", followup_note="记录一").status_code == 200
    assert _update(flow, original, "completed", "finish", followup_note="记录一").status_code == 200
    assert _update(flow, original, "completed", "finish", followup_note="不同记录").status_code == 409
    assert _update(flow, other, "completed", "finish").status_code == 409
