"""F07 and F24 share one pause switch, not independent grants to reactivate it."""

import importlib
import json
from concurrent.futures import ThreadPoolExecutor
from threading import Barrier

import pytest

from test_task38_f07_safety_chain import _case, _chain, _seed as _safety_users, _signal
from test_task38_f24_stop_recovery import POLICY, _app, _report, _seed


ROOT = "/api/therapeutic-assessment"
BASE = ROOT + "/stop-recovery"
GATES = json.loads(POLICY.read_text(encoding="utf-8"))["recovery_gates"]


@pytest.fixture
def flow(tmp_path, monkeypatch):
    app = _app(tmp_path, monkeypatch)
    return app, {**_seed(app), **_safety_users(app)}


def _send(flow, path, actor, key, **payload):
    app, headers = flow
    return app.test_client().post(
        BASE + path, headers={**headers[actor], "Idempotency-Key": key}, json=payload,
    )


def _incident(flow):
    app, headers = flow
    response = _report(app.test_client(), headers["researcher-f24"])
    assert response.status_code == 201
    return response.get_json()["data"]["id"]


def _record(flow, incident, gate=GATES[0]):
    return _send(
        flow, f"/incidents/{incident}/evidence", "researcher-f24", f"record-{gate}",
        evidence_type=gate, artifact_ref=f"synthetic:{gate}", artifact_sha256=f"{GATES.index(gate) + 1:064x}",
    ).get_json()["data"]["id"]


def _verify(flow, evidence, decision="verified", version=1):
    return _send(
        flow, f"/evidence/{evidence}/verify", "supervisor-f24", f"verify-{evidence}",
        decision=decision, expected_version=version,
    )


def _ready(flow):
    incident = _incident(flow)
    for gate in GATES:
        assert _verify(flow, _record(flow, incident, gate)).status_code == 200
    return incident


def _restore(flow, incident, actor="admin-f24", version=1):
    return _send(flow, f"/incidents/{incident}/restore", actor, "restore", expected_version=version)


def _state(flow):
    app, headers = flow
    return app.test_client().get(BASE + "/status", headers=headers["participant-f24"]).get_json()["data"]


def test_safety_only_receipt_cannot_replace_the_seven_incident_reviews(flow):
    app, headers = flow
    _incident(flow)
    response = app.test_client().post(
        ROOT + "/safety/runtime/restore", headers=headers["a-f07"], json={"restoration_evidence_ref": "synthetic:f07"},
    )
    assert response.status_code == 409
    assert not _state(flow)["ordinary_flow_enabled"]


def test_stop_reviews_cannot_replace_safety_response_but_human_support_stays_open(flow):
    app, headers = flow
    client = app.test_client()
    case = _case(client, headers)["id"]
    incident = _ready(flow)
    event = _signal(client, headers, case)
    assert event.status_code == 201
    assert _restore(flow, incident).status_code == 409
    assert not _state(flow)["ordinary_flow_enabled"]
    assert _chain(client, headers, case).status_code == 200
    resolved = client.post(
        ROOT + f"/safety-events/{event.get_json()['data']['id']}/resolve",
        headers={**headers["a-f07"], "Idempotency-Key": "resolve"},
        json={"resolution_evidence_ref": "synthetic:case-review"},
    )
    assert resolved.status_code == 200
    assert _restore(flow, incident).status_code == 200
    assert _state(flow)["ordinary_flow_enabled"]


def test_only_current_verification_content_can_reuse_the_receipt(flow):
    evidence = _record(flow, _incident(flow))
    assert _verify(flow, evidence).status_code == _verify(flow, evidence).status_code == 200
    assert _verify(flow, evidence, decision="rejected").status_code == 409
    assert _verify(flow, evidence, version=2).status_code == 409
    assert _verify(flow, evidence, version=True).status_code == 422


def test_restore_acknowledges_only_the_original_actor_and_expected_version(flow):
    incident = _ready(flow)
    assert _restore(flow, incident).status_code == _restore(flow, incident).status_code == 200
    assert _restore(flow, incident, actor="supervisor-f24").status_code == 409
    assert _restore(flow, incident, version=2).status_code == 409
    assert _restore(flow, incident, version=True).status_code == 422


def test_showcase_cannot_disclose_the_incident_ledger_or_grant_reviewer_status(flow):
    app, _ = flow
    evidence = _record(flow, _incident(flow))
    service = importlib.import_module("services.therapeutic_assessment_stop_recovery_service")
    actor = {"id": "participant-f24", "original_role": "parent", "role": "admin", "showcase_access": True}
    with app.app_context():
        view = service.stop_recovery_status(actor)
        assert not {"runtime_reason", "incidents", "recovery_gates"} & set(view)
        with pytest.raises(service.TherapeuticAssessmentError, match="督导"):
            service.verify_recovery_evidence(actor, evidence, {"decision": "verified", "expected_version": 1}, "v")


def test_concurrent_report_retries_open_exactly_one_incident(flow):
    app, headers = flow
    barrier = Barrier(2)

    def report(_):
        barrier.wait(timeout=15)
        return _report(app.test_client(), headers["researcher-f24"])

    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(report, (1, 2)))
    assert sorted(result.status_code for result in results) == [200, 201]
    assert len({result.get_json()["data"]["id"] for result in results}) == 1
    assert not _state(flow)["ordinary_flow_enabled"]


def test_restoration_rechecks_current_evidence_without_rewriting_its_history(flow):
    app, _ = flow
    incident = _ready(flow)
    from database import get_connection

    def history(reference, digest):
        with app.app_context(), get_connection() as conn:
            changed = conn.execute(
                """UPDATE therapeutic_assessment_recovery_evidence
                   SET artifact_ref = ?, artifact_sha256 = ? WHERE incident_id = ? AND evidence_type = ?""",
                (reference, digest, incident, GATES[0]),
            )
            assert changed.rowcount == 1

    initial_ref, initial_digest = "synthetic:" + GATES[0], f"{1:064x}"
    for ref, checksum in (
        (" ", initial_digest),
        (initial_ref, "invalid"),
        (initial_ref, "f" * 64),
        ("synthetic:different", initial_digest),
    ):
        history(ref, checksum)
        response = _restore(flow, incident)
        assert response.status_code == 409
        assert response.get_json()["error"]["code"] == "recovery_evidence_incomplete"
        assert not _state(flow)["ordinary_flow_enabled"]
        with app.app_context(), get_connection() as conn:
            stored = conn.execute(
                """SELECT artifact_ref, artifact_sha256, version FROM therapeutic_assessment_recovery_evidence
                   WHERE incident_id = ? AND evidence_type = ?""", (incident, GATES[0])
            ).fetchone()
            assert (stored["artifact_ref"], stored["artifact_sha256"], stored["version"]) == (ref, checksum, 2)
    history(initial_ref, initial_digest)
    assert _restore(flow, incident).status_code == 200


def test_legacy_audit_metadata_without_reference_digest_remains_comparable(flow):
    service = importlib.import_module("services.therapeutic_assessment_stop_recovery_service")
    historical = {"evidence_id": "r", "evidence_type": GATES[0], "artifact_sha256": "a" * 64}
    evidence = {"id": "r", "evidence_type": GATES[0], "artifact_ref": "ref:1", "artifact_sha256": "a" * 64}
    assert service._matches_record(evidence, historical)
    assert not service._matches_record(evidence, {**historical, "artifact_ref_sha256": ""})
    assert not service._matches_record(evidence, {**historical, "evidence_type": "unknown"})
    assert not service._matches_record(evidence, {**historical, "artifact_sha256": "b" * 64})


def test_incomplete_gate_index_is_not_a_shorter_approval_path(flow, monkeypatch):
    app, _ = flow
    incident = _incident(flow)
    service = importlib.import_module("services.therapeutic_assessment_stop_recovery_service")
    with app.app_context():
        policy = service._policy()
    for values in ([], None, [GATES[0]] * len(GATES)):
        monkeypatch.setattr(service, "_policy", lambda: {**policy, "recovery_gates": values})
        assert _restore(flow, incident).status_code == 409
        assert not _state(flow)["ordinary_flow_enabled"]
