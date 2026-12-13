"""Synthetic T38-F05 → F09: check source consent at each material transition."""
import pytest

from test_task38_f09_layered_feedback import _app, _case, _draft, _seed


@pytest.fixture
def collaboration(tmp_path, monkeypatch):
    app = _app(tmp_path, monkeypatch)
    headers = _seed(app)
    client = app.test_client()
    case = _case(client, headers)
    response = client.post(
        f"/api/therapeutic-assessment/cases/{case['id']}/data-items",
        headers={**headers["p-f09"], "Idempotency-Key": "create-private-item"},
        json={
            "subject_user_id": "p-f09", "content_ref": "diary:fixture-only", "content_sha256": "a" * 64,
            "visibility": "professionals", "allowed_viewer_ids": ["r-f09"],
            "purpose": "collaborative_assessment", "expires_at": "2099-01-01T00:00:00Z",
        },
    )
    assert response.status_code == 201
    return client, headers, case, response.get_json()["data"]


def _make(collaboration, key="source-draft"):
    client, headers, case, item = collaboration
    return _draft(client, headers, case["id"], key=key, evidence=[f"data-item:{item['id']}"])


def _withdraw_source(collaboration):
    client, headers, _, item = collaboration
    response = client.patch(
        f"/api/therapeutic-assessment/data-items/{item['id']}/consent",
        headers={**headers["p-f09"], "Idempotency-Key": "source-withdrawal"},
        json={"action": "withdraw", "expected_version": item["version"]},
    )
    assert response.status_code == 200


def _advance(collaboration, feedback_id, stage, prefix="feedback"):
    client, headers, _, _ = collaboration
    return client.post(
        f"/api/therapeutic-assessment/feedback-versions/{feedback_id}/{stage}",
        headers={**headers["s-f09"], "Idempotency-Key": f"{prefix}-{stage}"},
        json={"decision": "approved"} if stage == "review" else {},
    )


def _delivery_count(client, case):
    with client.application.app_context():
        from database import get_connection
        with get_connection() as conn:
            return conn.execute(
                "SELECT COUNT(*) AS n FROM therapeutic_assessment_feedback_deliveries WHERE case_id = ?",
                (case["id"],),
            ).fetchone()["n"]


@pytest.mark.parametrize("stage", ["review", "send", "resend"])
def test_withdrawn_source_stops_new_delivery_not_historical_receipts(collaboration, stage):
    client, headers, case, item = collaboration
    draft = _make(collaboration)
    assert draft.status_code == 201
    fid = draft.get_json()["data"]["id"]
    for step in ("review", "send", "resend"):
        if step == stage:
            break
        assert _advance(collaboration, fid, step).status_code == 200
    _withdraw_source(collaboration)
    assert _advance(collaboration, fid, stage).status_code == 403
    assert _delivery_count(client, case) == (1 if stage == "resend" else 0)
    source = client.get(f"/api/therapeutic-assessment/data-items/{item['id']}", headers=headers["s-f09"])
    assert source.status_code == 404


def test_source_changes_while_checking_a_draft_are_revalidated(collaboration, monkeypatch):
    client, _, case, _ = collaboration
    from services import therapeutic_assessment_service as workflow
    check = workflow.check_text_risk

    def during_check(*args, **kwargs):
        verdict = check(*args, **kwargs)
        _withdraw_source(collaboration)
        return verdict

    monkeypatch.setattr(workflow, "check_text_risk", during_check)
    assert _make(collaboration).status_code == 403
    with client.application.app_context():
        from database import get_connection
        with get_connection() as conn:
            assert conn.execute(
                "SELECT COUNT(*) AS n FROM therapeutic_assessment_feedback_versions WHERE case_id = ?",
                (case["id"],),
            ).fetchone()["n"] == 0


def test_withdrawn_case_blocks_feedback_revision_and_resend(collaboration):
    client, headers, case, _ = collaboration
    draft = _make(collaboration).get_json()["data"]
    for stage in ("review", "send"):
        assert _advance(collaboration, draft["id"], stage).status_code == 200
    assert client.post(
        f"/api/therapeutic-assessment/cases/{case['id']}/withdraw",
        headers={**headers["p-f09"], "Idempotency-Key": "stop-case"}, json={},
    ).status_code == 200
    assert _advance(collaboration, draft["id"], "resend").status_code == 409
    revision = client.post(
        f"/api/therapeutic-assessment/feedback-versions/{draft['id']}/revise",
        headers={**headers["r-f09"], "Idempotency-Key": "revision"},
        json={"revision_reason": "修订阶段反馈", "expected_lifecycle_version": draft["lifecycle_version"]},
    )
    assert revision.status_code == 409
    assert _delivery_count(client, case) == 1
