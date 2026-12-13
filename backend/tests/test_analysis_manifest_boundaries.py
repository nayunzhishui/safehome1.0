"""Reproducibility covers the installed profile's pins and the nested result schema."""

from copy import deepcopy

import pytest

from test_task36_online_analysis_views import _fresh_app


@pytest.fixture
def environment(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path, monkeypatch)
    with app.app_context():
        from services import research_execution_manifest_service as proofs

        yield app, proofs


def test_declaration_fingerprint_tracks_the_referenced_pins_not_just_the_wrapper(environment, tmp_path, monkeypatch):
    app, proofs = environment
    wrapper = tmp_path / "requirements.txt"
    dev = tmp_path / "requirements-dev.txt"
    prod = tmp_path / "requirements-prod.txt"
    wrapper.write_text("-r requirements-dev.txt\n", encoding="utf-8")
    dev.write_text("-r requirements-prod.txt\ntest-library==1\n", encoding="utf-8")
    prod.write_text("web-library==1\n", encoding="utf-8")
    monkeypatch.setattr(proofs, "DEPENDENCY_PATH", wrapper)

    def fingerprint():
        return proofs._execution_facts()["dependency_hash"]

    start = fingerprint()
    assert start == fingerprint()
    prod.write_text("web-library==2\n", encoding="utf-8")
    after_prod = fingerprint()
    assert after_prod != start
    dev.write_text("-r requirements-prod.txt\ntest-library==2\n", encoding="utf-8")
    assert fingerprint() != after_prod
    app.config["APP_ENV"] = "production"
    monkeypatch.setenv("SAFEHOME_BUILD_COMMIT", "synthetic-identity")
    monkeypatch.setenv("SAFEHOME_EXECUTION_IMAGE_REF", "synthetic-test-image")
    production = fingerprint()
    dev.write_text("-r requirements-prod.txt\ntest-library==3\n", encoding="utf-8")
    assert production == fingerprint()
    prod.write_text("web-library==3\n", encoding="utf-8")
    assert production != fingerprint()


def _metrics():
    return {
        "coverage_rate": 1.0, "unknown_rate": 0.0, "sample_size": 10, "warnings": [],
        "quality_status": "sufficient",
        "result": {
            "suppressed": False, "categories": [{"key": "fear", "count": 10}],
            "fixture_id": "safehome_synthetic_affect_240_v1",
            "data_mode": "project_owned_synthetic_only", "catalog_version": "v1",
        },
    }


def test_inconsistent_metrics_and_unapproved_nested_fields_are_not_certified(environment):
    _, proofs = environment
    baseline = _metrics()
    proofs._assert_complete_output("affect_aggregate", baseline)
    for change in (
        {"sample_size": True}, {"coverage_rate": 0.6}, {"unknown_rate": float("nan")},
        {"warnings": [{"explanation": "not a code"}]}, {"quality_status": "insufficient"},
    ):
        with pytest.raises(proofs.ResearchManifestError):
            proofs._assert_complete_output("affect_aggregate", {**baseline, **change})
    for change in (
        {"categories": [{"key": "fear", "count": 10, "participant_user_id": "sample"}]},
        {"categories": [{"key": "fear", "count": 11}]},
        {"categories": [{"key": "fear", "count": True}]},
        {"categories": [{"key": "fear", "count": 6}, {"key": "fear", "count": 4}]},
        {"categories": "not a table"}, {"suppressed": True}, {"fixture_id": "different"},
        {"data_mode": "unspecified"},
    ):
        metrics = deepcopy(baseline)
        metrics["result"].update(change)
        with pytest.raises(proofs.ResearchManifestError):
            proofs._assert_complete_output("affect_aggregate", metrics)


def test_graph_requires_supported_distinct_endpoints_and_bounded_counts(environment):
    _, proofs = environment
    metrics = _metrics()
    result = metrics["result"]
    del result["categories"]
    result.update({
        "minimum_support": 5,
        "nodes": [{"id": key, "display_name": key, "support": 5} for key in ("fear", "calm")],
        "edges": [{"source": "fear", "target": "calm", "support": 5}],
    })
    proofs._assert_complete_output("semantic_network", metrics)
    for change in ({"target": "other"}, {"target": "fear"}, {"support": 4}, {"support": 10}, {"text": "note"}):
        invalid = deepcopy(metrics)
        invalid["result"]["edges"][0].update(change)
        with pytest.raises(proofs.ResearchManifestError):
            proofs._assert_complete_output("semantic_network", invalid)
