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


def test_publication_list_follows_assigned_case_not_recipient(collaboration):
    client, headers, case = collaboration
    fid = _draft(client, headers, case["id"]).get_json()["data"]["id"]
    for stage in ("review", "send"):
        assert client.post(
            f"/api/therapeutic-assessment/feedback-versions/{fid}/{stage}",
            headers={**headers["s-f09"], "Idempotency-Key": "publish-" + stage},
            json={"decision": "approved"} if stage == "review" else {},
        ).status_code == 200
    path = "/api/therapeutic-assessment/publication-candidates"
    researcher = headers["r-f09"]
    assert client.get(path, headers=headers["p-f09"]).status_code == 403
    assert client.get(path, headers=researcher).get_json()["data"]["items"][0]["subject_id"] == fid
    summary = client.get(path + "?summary=1", headers=headers["s-f09"]).get_json()["data"]
    assert summary["total"] == 1
    assert set(summary["items"][0]) == {"id", "status", "channel", "version", "updated_at"}
    count = client.get(path + "?count_only=true", headers=researcher).get_json()["data"]
    assert count["items"] == [] and count["count"] == count["total"] == 1
    with client.application.app_context():
        from database import get_connection

        with get_connection() as conn:
            conn.execute(
                """INSERT INTO therapeutic_assessment_cases
                   (id, participant_user_id, assessment_question, shared_scope_json, consent_status,
                    status, risk_level, workflow_state, hypothesis_state, safety_state, complexity_scope,
                    readiness_level, assigned_researcher_id, version, created_by, created_at, updated_at)
                   SELECT 'other-ta', participant_user_id, '另一条合成记录', shared_scope_json, consent_status,
                          status, risk_level, workflow_state, hypothesis_state, safety_state, complexity_scope,
                          readiness_level, assigned_researcher_id, version, created_by, created_at, updated_at
                   FROM therapeutic_assessment_cases WHERE id = ?""", (case["id"],)
            )
            conn.execute("UPDATE therapeutic_assessment_cases SET assigned_researcher_id = NULL WHERE id = ?",
                         (case["id"],))
            conn.execute("UPDATE therapeutic_assessment_work_queue SET status = 'completed' WHERE case_id = ?",
                         (case["id"],))
            conn.commit()
    for uid in ("s-f09", "r-f09"):
        data = client.get(path, headers=headers[uid]).get_json()["data"]
        assert data["items"] == [] and data["total"] == 0
    assert client.get(path, headers=headers["a-f09"]).get_json()["data"]["total"] == 1


def test_formal_queue_roles_pagination_and_withdrawal_projection(collaboration):
    client, headers, case = collaboration
    base = "/api/therapeutic-assessment"
    parent = {**headers["p-f09"], "X-SafeHome-Researcher-Workspace": "1"}
    for route in ("/work-queue", "/work-queue/runtime", "/quality/runtime"):
        assert client.get(base + route, headers=parent).status_code == 403
        assert client.get(base + route, headers=headers["s-f09"]).status_code == 200
    staff = headers["r-f09"]
    for query in ("/cases?limit=abc", "/cases?offset=-1", "/publication-candidates?limit=0"):
        assert client.get(base + query, headers=staff).status_code == 400
    page = client.get(base + "/cases?offset=1&limit=1", headers=staff).get_json()["data"]
    assert page["total"] == 1 and page["items"] == []
    assert client.post(base + "/cases", headers=headers["p-f09"], json=[]).status_code == 400
    path = base + "/cases/" + case["id"]
    assert client.post(path + "/withdraw", headers={**headers["p-f09"], "Idempotency-Key": "end"},
                       json={}).status_code == 200
    receipt = client.get(path, headers=staff).get_json()["data"]
    assert receipt["status"] == "withdrawn" and not receipt["feedback_versions"]
    assert not {"assessment_question", "participant_user_id", "working_question"}.intersection(receipt)
