"""F09 receipts must prove the same workflow step for the same object."""
import pytest

from test_task38_f09_layered_feedback import _app, _seed, _case, _draft, _send


@pytest.fixture
def feedback_flow(tmp_path, monkeypatch):
    app = _app(tmp_path, monkeypatch)
    headers = _seed(app)
    client = app.test_client()
    case = _case(client, headers)
    draft = _draft(client, headers, case["id"]).get_json()["data"]
    return client, headers, case, draft


def _post(flow, actor, version, action, key, **payload):
    client, headers, _, _ = flow
    return client.post(
        f"/api/therapeutic-assessment/feedback-versions/{version['id']}/{action}",
        headers={**headers[actor], "Idempotency-Key": key}, json=payload,
    )


def test_draft_key_cannot_cover_different_text(feedback_flow):
    client, headers, case, draft = feedback_flow
    replay = _draft(client, headers, case["id"])
    assert replay.status_code == 200
    assert replay.get_json()["data"]["id"] == draft["id"]
    assert _draft(client, headers, case["id"], participant_content="想和你讨论另一件事。").status_code == 409


def test_review_key_cannot_change_object_or_decision(feedback_flow):
    client, headers, case, draft = feedback_flow
    second = _draft(client, headers, case["id"], key="another").get_json()["data"]

    def review(target, decision):
        return _post(feedback_flow, "s-f09", target, "review", "review-once", decision=decision)

    assert review(draft, "approved").status_code == 200
    assert review(draft, "approved").status_code == 200
    assert review(second, "approved").status_code == 409
    assert review(draft, "changes_requested").status_code == 409


def test_delivery_replay_is_bound_to_feedback_and_operation(feedback_flow):
    client, headers, case, draft = feedback_flow
    _send(client, headers, draft["id"], "initial")
    second = _draft(client, headers, case["id"], key="another").get_json()["data"]
    _send(client, headers, second["id"], "later")
    assert _post(feedback_flow, "s-f09", draft, "resend", "again").status_code == 200
    assert _post(feedback_flow, "s-f09", second, "resend", "again").status_code == 409
    assert _post(feedback_flow, "s-f09", second, "send", "initial-send").status_code == 409
    assert _post(feedback_flow, "s-f09", draft, "resend", "initial-send").status_code == 409


def test_response_replay_is_bound_to_participant_decision_and_note(feedback_flow):
    client, headers, _, draft = feedback_flow
    _send(client, headers, draft["id"])
    args = (feedback_flow, "p-f09", draft, "responses", "one-response")
    first = _post(*args, recognition="not_like", disagreement_note="不是我的体验")
    assert first.status_code == 201
    assert _post(*args, recognition="not_like", disagreement_note="不是我的体验").status_code == 200
    assert _post(*args, recognition="like").status_code == 409
    assert _post(*args, recognition="not_like", disagreement_note="另一个原因").status_code == 409


def test_response_after_withdrawal_does_not_move_the_case(feedback_flow):
    client, headers, case, draft = feedback_flow
    _send(client, headers, draft["id"])
    path = f"/api/therapeutic-assessment/cases/{case['id']}"
    withdrawal = client.post(path + "/withdraw", headers={**headers["p-f09"], "Idempotency-Key": "quit"}, json={})
    assert withdrawal.status_code == 200
    response = _post(feedback_flow, "p-f09", draft, "responses", "late-response", recognition="like")
    assert response.status_code == 409
    detail = client.get(path, headers=headers["p-f09"]).get_json()["data"]
    assert detail["workflow_state"] == "withdrawn"
    assert detail["version"] == withdrawal.get_json()["data"]["version"]
    assert detail["feedback_versions"][0]["participant_response"] is None


def test_revision_and_withdrawal_keys_cannot_cover_another_feedback(feedback_flow):
    client, headers, case, draft = feedback_flow
    _send(client, headers, draft["id"], "initial")
    second = _draft(client, headers, case["id"], key="second").get_json()["data"]
    _send(client, headers, second["id"], "later")
    revise = {"revision_reason": "重新核对内容", "expected_lifecycle_version": draft["lifecycle_version"]}
    withdraw = {"reason": "修订期间暂停", "expected_lifecycle_version": draft["lifecycle_version"]}
    assert _post(feedback_flow, "r-f09", draft, "revise", "revision", **revise).status_code == 201
    assert _post(feedback_flow, "r-f09", second, "revise", "revision", **revise).status_code == 409
    assert _post(feedback_flow, "s-f09", draft, "withdraw", "withdrawal", **withdraw).status_code == 200
    assert _post(feedback_flow, "s-f09", second, "withdraw", "withdrawal", **withdraw).status_code == 409
