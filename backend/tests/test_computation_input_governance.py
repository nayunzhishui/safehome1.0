"""Synthetic Task37 contract checks. No real participant, source or release approval."""

import importlib
import json

import pytest

from test_task37_p01_data_use_governance import _service
from test_w2_03_suppression_channel_privacy import _fresh_app


def _request(purpose="secondary_research"):
    return {
        "domain": "group_sna", "purpose": purpose, "source_kind": "participant_network",
        "contains_identifiable_data": False,
        "consent": {"agreed": True, "revoked": False, "purpose": purpose, "version": "synthetic-v1"},
    }


@pytest.mark.parametrize("purpose", ["secondary_research", "model_training"])
def test_participant_computation_requires_affirmative_de_identification(purpose):
    policy = _service()
    request = _request(purpose)
    assert policy.authorize_data_use(request)["consent_basis"] == "explicit_opt_in"
    request.pop("contains_identifiable_data")
    for change in ({}, {"contains_identifiable_data": None}, {"contains_identifiable_data": True},
                   {"contains_identifiable_data": "false"}, {"contains_identifiable_data": 0}):
        with pytest.raises(policy.DataUseDenied) as err:
            policy.authorize_data_use({**request, **change})
        assert err.value.code == "de_identification_required"


def test_consent_status_purpose_and_version_are_distinct():
    policy = _service()
    request = _request("quality_evaluation")
    request.pop("contains_identifiable_data")
    assert policy.authorize_data_use(request)["consent_version"] == "synthetic-v1"
    for change in ({"agreed": 1}, {"revoked": True}, {"revoked": None}, {"revoked": "false"},
                   {"purpose": "service_delivery"}, {"version": []}, {"version": " "}):
        with pytest.raises(policy.DataUseDenied):
            policy.authorize_data_use({**request, "consent": {**request["consent"], **change}})
    request["consent"].pop("revoked")
    with pytest.raises(policy.DataUseDenied):
        policy.authorize_data_use(request)


def test_approved_synthetic_source_does_not_create_a_consent_record():
    policy = _service()
    summary = policy.authorize_data_use({
        "domain": "group_sna", "purpose": "secondary_research", "source_kind": "synthetic",
        "rights_status": "approved_synthetic",
    })
    assert summary["consent_version"] is None and summary["external_review_status"] == "pending_human_evidence"
    assert not summary["participant_visible_risk_conclusion"] and not summary["automatic_crisis_action"]


def test_incomplete_governance_is_not_treated_as_permission(tmp_path, monkeypatch):
    policy = _service()
    original = policy.load_governance()
    path = tmp_path / "synthetic-rules.json"
    monkeypatch.setattr(policy, "GOVERNANCE_PATH", path)
    for section, key in (("domains", "group_sna"), ("data_purposes", "secondary_research"),
                         ("source_rules", "participant_network")):
        rules = {**original, section: {key: {}}}
        path.write_text(json.dumps(rules), encoding="utf-8")
        with pytest.raises(policy.DataUseDenied) as err:
            policy.authorize_data_use(_request())
        assert err.value.code == "governance_invalid"


def _dataset():
    return {
        "id": "set-1", "dataset_key": "synthetic-family", "version": "v1", "data_class": "synthetic",
        "storage_layer": "aggregate", "source_kind": "synthetic",
        "rights_status": "approved_synthetic", "purpose": "secondary_research",
        "metadata": {"batches": [{"version": "1", "count": 7}], "derived": False},
    }


def test_lineage_registers_metadata_and_preserves_authorization_hash(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path, monkeypatch)
    lineage = importlib.import_module("services.task37_lineage_service")
    with app.app_context():
        dataset = lineage.register_dataset(_dataset())
        assert dataset["metadata"] == _dataset()["metadata"]
        assert dataset["raw_text_stored"] is False
        subject = "synthetic-subject-1"
        snapshot = lineage.record_authorization(dataset["id"], {
            "subject_ref": subject, "consent_type": "secondary_research",
            "consent_version": "synthetic-v1", "status": "agreed",
        })
        assert len(snapshot["subject_hash"]) == 64 and subject not in json.dumps(snapshot)
        lineage.add_lineage("dataset", dataset["id"], "aggregate", "batch", "v1", "secondary_research")
        lineage.add_lineage("aggregate", "batch", "report", "report", "v1", "secondary_research")
        assert lineage.trace_descendants("dataset", dataset["id"]) == [
            {"resource_type": "aggregate", "resource_id": "batch"},
            {"resource_type": "report", "resource_id": "report"},
        ]


def test_lineage_rejects_raw_declared_fields_before_writing(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path, monkeypatch)
    lineage = importlib.import_module("services.task37_lineage_service")
    db = importlib.import_module("database")
    with app.app_context():
        for field in ("raw_text", "model_input", "subject_ref", "participant_id", "email", "phone", "wechat_openid"):
            metadata = {"batches": [{"source": {field: "synthetic-marker"}}]}
            with pytest.raises(lineage.LineageError) as err:
                lineage.register_dataset({**_dataset(), "metadata": metadata})
            assert err.value.code == "raw_sensitive_data_forbidden"
            assert "synthetic-marker" not in str(err.value)
        with db.connection_scope() as conn:
            assert conn.execute("SELECT COUNT(*) AS n FROM computation_datasets").fetchone()["n"] == 0
