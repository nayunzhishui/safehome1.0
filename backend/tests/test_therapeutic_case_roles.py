"""F06 object scope must accompany F11 task competency at each feedback stage."""
import pytest

from test_task38_f09_layered_feedback import _app, _case, _draft, _seed


@pytest.fixture
def collaboration(tmp_path, monkeypatch):
    app = _app(tmp_path, monkeypatch)
    headers = _seed(app)
    client = app.test_client()
    case = _case(client, headers)
    return client, headers, case


@pytest.mark.parametrize("stage", ["review", "send", "resend"])
def test_task_qualification_does_not_replace_current_supervision_scope(collaboration, stage):
    client, headers, case = collaboration
    draft = _draft(client, headers, case["id"]).get_json()["data"]

    def advance(operation):
        return client.post(
            f"/api/therapeutic-assessment/feedback-versions/{draft['id']}/{operation}",
            headers={**headers["s-f09"], "Idempotency-Key": f"step-{operation}"},
            json={"decision": "approved"} if operation == "review" else {},
        )

    for prior in ("review", "send", "resend"):
        if prior == stage:
            break
        assert advance(prior).status_code == 200
    with client.application.app_context():
        from database import get_connection
        with get_connection() as conn:
            conn.execute(
                "UPDATE therapeutic_assessment_work_queue SET status = 'completed' WHERE case_id = ?",
                (case["id"],),
            )
            conn.commit()
    path = f"/api/therapeutic-assessment/cases/{case['id']}"
    assert client.get(path, headers=headers["s-f09"]).status_code == 404
    assert advance(stage).status_code == 404


def test_only_an_active_staff_account_can_be_assigned(collaboration):
    client, headers, case = collaboration
    path = f"/api/therapeutic-assessment/cases/{case['id']}"
    with client.application.app_context():
        from database import get_connection
        with get_connection() as conn:
            conn.execute("UPDATE users SET status = 'deleted' WHERE id = 'r-f09'")
            conn.commit()
    for uid in ("p2-f09", "r-f09", "missing-staff"):
        response = client.post(
            path + "/assign", headers={**headers["s-f09"], "Idempotency-Key": f"assign-{uid}"},
            json={"researcher_id": uid},
        )
        assert response.status_code == 400
    unchanged = client.get(path, headers=headers["s-f09"]).get_json()["data"]
    assert unchanged["version"] == case["version"]


def test_withdrawn_collaboration_stays_closed_to_new_assignments_and_readiness(collaboration):
    client, headers, case = collaboration
    path = f"/api/therapeutic-assessment/cases/{case['id']}"
    response = client.post(path + "/withdraw", headers={**headers["p-f09"], "Idempotency-Key": "stop"}, json={})
    assert response.status_code == 200
    for step, payload in (
        ("assign", {"researcher_id": "r-f09"}),
        ("readiness", {
            "qualification_evidence_ref": "evidence:q", "supervision_evidence_ref": "evidence:s",
            "ethics_evidence_ref": "evidence:e",
        }),
    ):
        denied = client.post(
            path + "/" + step, headers={**headers["s-f09"], "Idempotency-Key": "late-" + step}, json=payload,
        )
        assert denied.status_code == 409
    detail = client.get(path, headers=headers["p-f09"]).get_json()["data"]
    assert detail["version"] == response.get_json()["data"]["version"]
    assert detail["workflow_state"] == "withdrawn"
