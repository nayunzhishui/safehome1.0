"""Synthetic participant intake and cross-device scope retries."""
import pytest

from test_task38_f05_dynamic_consent import _app, _seed


@pytest.fixture
def participant(tmp_path, monkeypatch):
    app = _app(tmp_path, monkeypatch)
    return app.test_client(), _seed(app)["p1-f05"]


def _intake(participant, key="intake", **updates):
    client, headers = participant
    return client.post(
        "/api/therapeutic-assessment/cases",
        headers={**headers, "Idempotency-Key": key},
        json={"assessment_question": "我想理解这个变化", "shared_scope": ["question"], "consent": True, **updates},
    )


def _scope(participant, case, key="scope", **updates):
    client, headers = participant
    return client.patch(
        f"/api/therapeutic-assessment/cases/{case['id']}/scope",
        headers={**headers, "Idempotency-Key": key},
        json={"expected_version": case["version"], "shared_scope": ["question", "recent_record"], **updates},
    )


def test_case_created_receipt_tracks_original_request_not_later_edits(participant):
    created = _intake(participant).get_json()["data"]
    assert _scope(participant, created).status_code == 200
    retry = _intake(participant)
    assert retry.status_code == 200
    assert retry.get_json()["data"]["id"] == created["id"]
    assert retry.get_json()["data"]["shared_scope"] == ["question", "recent_record"]
    assert _intake(participant, assessment_question="另一个问题").status_code == 409
    assert _intake(participant, shared_scope=["question", "recent_record"]).status_code == 409
    assert _intake(participant, key="scope").status_code == 409


def test_same_scope_retry_does_not_mutate_twice_and_refuses_different_terms(participant):
    case = _intake(participant).get_json()["data"]
    updated = _scope(participant, case)
    assert updated.status_code == 200
    repeated = _scope(participant, case)
    assert repeated.status_code == 200
    assert repeated.get_json()["data"]["version"] == updated.get_json()["data"]["version"]
    assert _scope(participant, case, shared_scope=["recent_record"]).status_code == 409
    assert _scope(participant, case, key="different-request").status_code == 409


def test_initial_receipt_skips_duplicate_screening_and_closed_intake(participant, monkeypatch):
    created = _intake(participant).get_json()["data"]
    from services import therapeutic_assessment_service as workflow

    calls = []
    check = workflow.check_text_risk

    def record_calls(*args, **kwargs):
        calls.append(1)
        return check(*args, **kwargs)

    monkeypatch.setattr(workflow, "check_text_risk", record_calls)
    monkeypatch.setattr(workflow, "human_review_intake_open", lambda: False)
    retried = _intake(participant)
    assert retried.status_code == 200
    assert retried.get_json()["data"]["id"] == created["id"]
    assert calls == []
    assert _intake(participant, key="new-request").status_code == 409


def test_scope_requires_named_fields_and_a_positive_version(participant):
    assert _intake(participant, shared_scope=[" "]).status_code == 400
    assert _intake(participant, assessment_question=["问题"]).status_code == 400
    created = _intake(participant).get_json()["data"]
    assert _scope(participant, created, expected_version=True).status_code == 400
    assert _scope(participant, created, shared_scope=[None]).status_code == 400
    assert _scope(participant, created, expected_version="not-a-version").status_code == 400
    assert _scope(participant, created).status_code == 200
