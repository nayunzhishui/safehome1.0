"""F02/F07: a safety intervention and consent for ordinary work are independent."""
import pytest

from test_task38_f02_state_machine import _transition
from test_task38_f07_safety_chain import _app, _case, _chain, _seed, _signal


API = "/api/therapeutic-assessment"


@pytest.fixture
def flow(tmp_path, monkeypatch):
    app = _app(tmp_path, monkeypatch)
    headers = _seed(app)
    client = app.test_client()
    case = _case(client, headers)
    assert _chain(client, headers, case["id"]).status_code == 200
    return client, headers, case["id"]


def _resolve(flow, event_id, ref="synthetic:reviewed"):
    client, headers, _ = flow
    return client.post(
        f"{API}/safety-events/{event_id}/resolve",
        headers={**headers["a-f07"], "Idempotency-Key": f"resolve-{event_id}"},
        json={"resolution_evidence_ref": ref},
    )


def _detail(flow):
    client, headers, case = flow
    return client.get(f"{API}/cases/{case}", headers=headers["p-f07"]).get_json()["data"]


def _exit(flow):
    client, headers, case = flow
    response = client.post(f"{API}/cases/{case}/withdraw",
                           headers={**headers["p-f07"], "Idempotency-Key": "exit"}, json={})
    assert response.status_code == 200
    return response.get_json()["data"]


@pytest.mark.parametrize("exit_first", [True, False])
def test_human_resolution_never_reopens_withdrawn_workflow(flow, exit_first):
    client, headers, case = flow
    if exit_first:
        withdrawn = _exit(flow)
    signal = _signal(client, headers, case)
    assert signal.status_code == 201
    if not exit_first:
        withdrawn = _exit(flow)
    event = signal.get_json()["data"]
    before = _detail(flow)
    assert before["workflow_state"] == before["status"] == "withdrawn"
    assert before["support_signal"] == "needs_human_understanding"
    triage = client.get("/api/content-map/triage-clusters")
    assert triage.status_code == 200
    assert triage.get_json()["data"]["safety_redline_interceptor"]["emergency_routes"] == [
        "/pages/emergency-guide/index", "/pages/emergency-resources/index",
    ]
    assert _resolve(flow, event["id"]).status_code == 200
    current = _detail(flow)
    assert current["status"] == current["workflow_state"] == current["consent_status"] == "withdrawn"
    assert current["withdrawn_at"] == withdrawn["withdrawn_at"]
    assert current["safety_state"] == "resolved_by_human"
    assert _resolve(flow, event["id"]).status_code == 200
    assert _detail(flow)["version"] == current["version"]


def test_unresolved_event_cannot_be_advanced_with_generic_transition(flow):
    client, headers, case = flow
    first = _signal(client, headers, case).get_json()["data"]
    second = _signal(client, headers, case, "other-event").get_json()["data"]
    assert _resolve(flow, first["id"]).status_code == 200
    current = _detail(flow)
    assert current["support_signal"] == "needs_human_understanding"
    for track, target in (("safety", "stabilized"), ("workflow", "archived")):
        response = _transition(client, headers["a-f07"], case, track, target, current["version"],
                               "generic-" + track, "supervision_review")
        assert response.status_code == 409
    assert _resolve(flow, second["id"]).status_code == 200
    assert _detail(flow)["workflow_state"] == "pending_human_review"


def test_existing_exit_marker_survives_inconsistent_legacy_workflow(flow):
    client, headers, case = flow
    withdrawn = _exit(flow)
    with client.application.app_context():
        from database import get_connection
        with get_connection() as conn:
            conn.execute("UPDATE therapeutic_assessment_cases SET workflow_state='submitted' WHERE id=?", (case,))
            conn.commit()
    result = _transition(client, headers["a-f07"], case, "workflow", "pending_human_review",
                         withdrawn["version"], "legacy", "research_review")
    assert result.status_code == 409 and _detail(flow)["status"] == "withdrawn"


def test_transition_receipt_preserves_reason_and_original_version(flow):
    client, headers, case = flow
    version = _detail(flow)["version"]
    def change(before=version, reason="research_review"):
        return _transition(client, headers["a-f07"], case, "workflow", "pending_human_review",
                           before, "pending", reason)
    assert change().status_code == change().status_code == 200
    assert change(reason="correction").status_code == 409
    assert change(before=version + 1).status_code == 409


def test_signal_and_human_receipt_are_reused_only_for_same_observation_and_evidence(flow):
    client, headers, case = flow
    event = _signal(client, headers, case).get_json()["data"]
    assert _signal(client, headers, case).status_code == 200
    different = client.post(
        f"{API}/cases/{case}/safety-signals",
        headers={**headers["p-f07"], "Idempotency-Key": "f07-signal"},
        json={"signal_type": "other", "source_ref": "synthetic:another-source"},
    )
    assert different.status_code == 409
    assert _resolve(flow, event["id"]).status_code == 200
    assert _resolve(flow, event["id"], "synthetic:different").status_code == 409
    replay = _signal(client, headers, case).get_json()["data"]
    assert replay["state"] == "resolved_by_human" and replay["resolved_at"]
    assert not {"resolved_by", "resolution_evidence_ref", "idempotency_key"} & replay.keys()
