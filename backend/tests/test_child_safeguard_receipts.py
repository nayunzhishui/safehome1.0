"""F14 guardian and child decisions are always independent and scoped."""

import importlib
from concurrent.futures import ThreadPoolExecutor
from threading import Barrier

import pytest

from test_task38_f14_child_safeguards import _app, _initialize, _seed


BASE = "/api/therapeutic-assessment/cases/case-f14/child-safeguards"
REFS = {"t3_evidence_ref": "ref:t3", "ethics_evidence_ref": "ref:ethics", "pilot_evidence_ref": "ref:pilot"}


@pytest.fixture
def group(tmp_path, monkeypatch):
    app = _app(tmp_path, monkeypatch)
    headers = _seed(app)
    assert _initialize(app.test_client(), headers).status_code == 201
    return app, headers


def _decide(group, user, action, version, key):
    app, headers = group
    return app.test_client().patch(
        BASE + "/decision", headers={**headers[user], "Idempotency-Key": key},
        json={"action": action, "expected_version": version},
    )


def _gate(group, version, key="evidence", **changes):
    app, headers = group
    return app.test_client().patch(
        BASE + "/gates", headers={**headers["s-f14"], "Idempotency-Key": key},
        json={**REFS, **changes, "expected_version": version},
    )


def test_a_previous_receipt_cannot_replace_a_current_child_choice(group):
    assert _decide(group, "child-f14", "child_assent", 1, "child").status_code == 200
    assert _decide(group, "child-f14", "child_assent", 1, "child").status_code == 200
    assert _decide(group, "child-f14", "child_refuse", 2, "child").status_code == 409
    assert _decide(group, "child-f14", "child_refuse", 2, "new").status_code == 200
    assert _decide(group, "child-f14", "child_assent", 1, "child").status_code == 409
    result = _decide(group, "guardian-f14", "guardian_consent", 3, "guardian").get_json()["data"]
    assert result["status"] == "blocked_child_refusal"
    assert result["child_assent_status"] == "refused" and result["guardian_consent_status"] == "active"
    assert _decide(group, "guardian-f14", "child_assent", 3, "guardian").status_code == 403


def test_existing_relationship_and_evidence_are_not_replaced_on_replay(group):
    app, headers = group
    assert _initialize(app.test_client(), headers, scoped=False).status_code == 200
    replacement = app.test_client().post(
        BASE, headers={**headers["s-f14"], "Idempotency-Key": "f14-init"},
        json={"guardian_user_id": "other-f14", "child_user_id": "child-f14", "expected_case_version": 1},
    )
    assert replacement.status_code == 409
    for bad in (123, ["ref"], "x" * 501):
        assert _gate(group, 1, ethics_evidence_ref=bad).status_code == 400
    assert _gate(group, 1).status_code == _gate(group, 1).status_code == 200
    assert _gate(group, 1, ethics_evidence_ref="changed").status_code == 409


def test_child_and_guardian_views_do_not_expand_in_preview(group):
    app, _ = group
    service = importlib.import_module("services.therapeutic_assessment_child_service")
    assert _gate(group, 1).status_code == 200
    for user_id, role in (("guardian-f14", "parent"), ("child-f14", "student")):
        actor = {"id": user_id, "role": "admin", "original_role": role, "showcase_access": True}
        with app.app_context():
            view = service.get_safeguard(actor, "case-f14")
            assert not set(view) & {*REFS, "last_actor_id", "created_by", "idempotency_key"}
            assert all(not value["joint_feedback_allowed"] for value in view["source_permissions"].values())
            with pytest.raises(service.TherapeuticAssessmentError, match="督导"):
                service.update_gates(actor, "case-f14", {**REFS, "expected_version": 2}, "not-staff")


def test_two_gate_updates_record_one_event(group):
    app, _ = group
    barrier = Barrier(2)

    def submit(index):
        barrier.wait(timeout=10)
        return _gate(group, 1, key=f"gate-{index}", pilot_evidence_ref=f"ref:{index}")

    with ThreadPoolExecutor(max_workers=2) as workers:
        results = list(workers.map(submit, (1, 2)))
    assert sorted(item.status_code for item in results) == [200, 409]
    from database import get_connection

    with app.app_context(), get_connection() as conn:
        assert conn.execute(
            "SELECT COUNT(*) FROM therapeutic_assessment_events WHERE action = 'child_safeguard_gates_recorded'"
        ).fetchone()[0] == 1


def test_case_exit_stops_readiness_not_the_childs_right_to_refuse(group):
    app, headers = group
    assert _decide(group, "guardian-f14", "guardian_consent", 1, "g").status_code == 200
    assert _decide(group, "child-f14", "child_assent", 2, "c").status_code == 200
    ready = _gate(group, 3).get_json()["data"]
    assert ready["status"] == "specialist_review_ready" and not ready["entry_enabled"]
    withdrawn = app.test_client().post(
        "/api/therapeutic-assessment/cases/case-f14/withdraw",
        headers={**headers["child-f14"], "Idempotency-Key": "exit"},
        json={"expected_version": 1},
    )
    assert withdrawn.status_code == 200
    view = app.test_client().get(BASE, headers=headers["guardian-f14"]).get_json()["data"]
    assert view["status"] != "specialist_review_ready" and not view["production_release_approved"]
    refused = _decide(group, "child-f14", "child_refuse", 4, "refuse").get_json()["data"]
    assert refused["status"] == "blocked_child_refusal"
