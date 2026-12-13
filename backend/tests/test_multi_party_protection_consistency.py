"""Synthetic F15 separation, independent evidence and versioned updates."""

import importlib
from concurrent.futures import ThreadPoolExecutor
from threading import Barrier

import pytest

from test_task38_f15_multi_party_safeguards import _app, _init, _screen, _seed


BASE = "/api/therapeutic-assessment/cases/case-f15/multi-party-safeguards"
REFS = {
    "t3_evidence_ref": "example:one",
    "ethics_evidence_ref": "example:two",
    "pilot_evidence_ref": "example:three",
}


@pytest.fixture
def team(tmp_path, monkeypatch):
    app = _app(tmp_path, monkeypatch)
    client = app.test_client()
    headers = _seed(app)
    assert _init(client, headers).status_code == 201
    return app, client, headers


def _consent(team, who, decision, version, key):
    _, client, headers = team
    return client.patch(
        BASE + "/consent", headers={**headers[who], "Idempotency-Key": key},
        json={"decision": decision, "expected_version": version},
    )


def _gates(team, version, key="gate", **changes):
    app, _, headers = team
    return app.test_client().patch(
        BASE + "/gates", headers={**headers["s-f15"], "Idempotency-Key": key},
        json={**REFS, **changes, "expected_version": version},
    )


def test_safety_summary_never_names_the_last_respondent(team):
    app, client, headers = team
    assert _screen(client, headers, "party-a", 1, fear=True).status_code == 200
    view = client.get(BASE, headers=headers["party-b"]).get_json()["data"]
    assert view["safety_signal_present"] and not view["joint_feedback_allowed"]
    assert not {"screening_by_party", "last_actor_id", "created_by", "idempotency_key"} & view.keys()
    service = importlib.import_module("services.therapeutic_assessment_multi_party_service")
    actor = {"id": "party-b", "role": "admin", "original_role": "parent", "showcase_access": True}
    with app.app_context():
        assert "screening_by_party" not in service.get_safeguard(actor, "case-f15")
        with pytest.raises(service.TherapeuticAssessmentError, match="督导"):
            service.update_gates(actor, "case-f15", {**REFS, "expected_version": 2}, "not-a-reviewer")
    staff = client.get(BASE, headers=headers["s-f15"]).get_json()["data"]
    assert staff["screening_by_party"]["party-a"]["fear"] is True


def test_consent_receipt_never_acknowledges_another_decision(team):
    assert _consent(team, "party-a", "consent", 1, "choice").status_code == 200
    assert _consent(team, "party-a", "consent", 1, "choice").status_code == 200
    assert _consent(team, "party-a", "withdraw", 2, "choice").status_code == 409
    state = _consent(team, "party-a", "withdraw", 2, "new-choice").get_json()["data"]
    assert state["party_consents"]["party-a"] == "withdrawn"
    assert not state["joint_feedback_allowed"]


def test_screen_and_gate_replay_use_original_content_and_version(team):
    _, client, headers = team
    assert _screen(client, headers, "party-a", 1).status_code == 200
    assert _screen(client, headers, "party-a", 1).status_code == 200
    assert _screen(client, headers, "party-a", 1, shared_device_risk=True).status_code == 409
    for malformed in (None, ["text"], " " * 5, "x" * 501):
        assert _gates(team, 2, t3_evidence_ref=malformed).status_code == 400
    assert _gates(team, 2).status_code == 200
    assert _gates(team, 2).status_code == 200
    assert _gates(team, 2, t3_evidence_ref="example:different").status_code == 409


def test_only_one_gate_transition_wins(team):
    app, _, _ = team
    start = Barrier(2)

    def send(i):
        start.wait(timeout=10)
        return _gates(team, 1, key=f"gate-{i}", pilot_evidence_ref=f"example:{i}")

    with ThreadPoolExecutor(max_workers=2) as workers:
        outcomes = list(workers.map(send, (1, 2)))
    assert sorted(x.status_code for x in outcomes) == [200, 409]
    from database import get_connection

    with app.app_context(), get_connection() as conn:
        assert conn.execute(
            "SELECT COUNT(*) FROM therapeutic_assessment_events WHERE action = 'multi_party_gates_recorded'"
        ).fetchone()[0] == 1


def test_missing_precheck_or_consent_cannot_be_presented_as_complete(team):
    app, client, headers = team
    from database import get_connection, json_dumps

    service = importlib.import_module("services.therapeutic_assessment_multi_party_service")
    clean = dict.fromkeys(service.policy()["precheck_signals"], False)
    consents = {"party-a": "active", "party-b": "active"}
    for decisions, screens in (
        ({"party-a": "active"}, {"party-a": clean}),
        (consents, {"party-a": clean, "party-b": {}}),
        (consents, {"party-a": clean, "party-b": {**clean, "fear": None}}),
    ):
        with app.app_context(), get_connection() as conn:
            conn.execute(
                """UPDATE therapeutic_assessment_multi_party_safeguards
                   SET status = 'specialist_review_ready', party_consents_json = ?, screening_by_party_json = ?,
                       t3_evidence_ref = 'ref:1', ethics_evidence_ref = 'ref:2', pilot_evidence_ref = 'ref:3'
                   WHERE case_id = 'case-f15'""",
                (json_dumps(decisions), json_dumps(screens)),
            )
        result = client.get(BASE, headers=headers["party-a"]).get_json()["data"]
        assert not result["joint_feedback_allowed"] and result["status"] != "specialist_review_ready"
        assert not result["entry_enabled"] and not result["production_release_approved"]


def test_case_withdrawal_blocks_joint_feedback_but_not_separate_help(team):
    _, client, headers = team
    for i, who in enumerate(("party-a", "party-b")):
        assert _screen(client, headers, who, 2 * i + 1).status_code == 200
        assert _consent(team, who, "consent", 2 * i + 2, "join").status_code == 200
    ready = _gates(team, 5).get_json()["data"]
    assert ready["joint_feedback_allowed"] and not ready["entry_enabled"]
    exit_case = client.post(
        "/api/therapeutic-assessment/cases/case-f15/withdraw",
        headers={**headers["party-a"], "Idempotency-Key": "end-participation"},
        json={"expected_version": 1},
    )
    assert exit_case.status_code == 200
    current = client.get(BASE, headers=headers["party-b"]).get_json()["data"]
    assert not current["joint_feedback_allowed"]
    support = _screen(client, headers, "party-b", current["version"], shared_device_risk=True)
    assert support.get_json()["data"]["status"] == "separate_support_required"
    assert not support.get_json()["data"]["joint_feedback_allowed"]


def test_initial_scope_replay_cannot_add_a_party(team):
    _, client, headers = team
    assert _init(client, headers, scoped=False).status_code == 200
    response = client.post(
        BASE, headers={**headers["s-f15"], "Idempotency-Key": "f15-init"},
        json={"party_user_ids": ["party-a", "party-b", "outsider"], "expected_case_version": 1},
    )
    assert response.status_code == 409
