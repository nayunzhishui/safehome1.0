"""Boundary variants and simulated edge loss obey the same aggregate-only policy."""

import importlib
import json
from copy import deepcopy
from itertools import combinations

import pytest

from test_task37_a04_group_network_analysis import BACKEND, CONTENT, _app, _headers, _synthetic_payload


@pytest.fixture
def network(monkeypatch):
    monkeypatch.syspath_prepend(str(BACKEND))
    service = importlib.import_module("services.group_network_analysis_service")
    policy = json.loads((CONTENT / "network_analysis_policy.json").read_text(encoding="utf-8"))
    return service, policy


def _edges(nodes, count):
    return [
        {"source": left["id"], "target": right["id"], "weight": 1}
        for left, right in list(combinations(nodes, 2))[:count]
    ]


def test_sensitivity_sets_are_intersected_with_approved_nodes(network):
    service, policy = network
    payload = _synthetic_payload()
    nodes = payload["nodes"]
    for index, node in enumerate(nodes):
        node.update(approved_cohort=index < 12, observed=True, active=index < 8)
    for window in payload["windows"]:
        window["edges"] = _edges(nodes[:12], 15) + _edges(nodes[12:], 10)
    report = service.analyze_group_network(payload, policy)
    assert report["suppressed"] is False
    assert [row["boundary"] for row in report["boundary_sensitivity"]] == ["approved_cohort", "observed_nodes"]
    assert all(row["metrics"] == report["aggregate_metrics"] for row in report["boundary_sensitivity"])
    assert report["input_summary"]["node_count"] == 12
    assert "抑制" in report["analysis_summary"]["summary_text"]


def test_sparse_scenarios_are_omitted_without_losing_the_main_estimate(network):
    service, policy = network
    payload = _synthetic_payload()
    for window in payload["windows"]:
        window["edges"] = _edges(payload["nodes"], 10)
    report = service.analyze_group_network(payload, policy)
    assert report["aggregate_metrics"]["edge_count"] == 10
    assert len(report["missingness_sensitivity"]) == 1
    assert report["missingness_sensitivity"][0]["removed_edge_rate"] == 0.0
    assert report["analysis_summary"]["missingness_density_range"] == {"minimum": None, "maximum": None}


def test_observed_loss_and_density_differences_use_raw_counts_without_reordering_input(network):
    service, policy = network
    payload = _synthetic_payload()
    for window, count in zip(payload["windows"], [12, 28]):
        window["edges"] = _edges(payload["nodes"], count)
    payload["windows"].reverse()
    original = deepcopy(payload)
    report = service.analyze_group_network(payload, policy)
    assert payload == original
    assert report["temporal_change"]["density_change_first_to_last"] == round(16 / 153, 4)
    samples = report["missingness_sensitivity"]
    assert [item["metrics"]["edge_count"] for item in samples] == [28, 25, 22]
    assert [item["removed_edge_rate"] for item in samples] == [0, round(3 / 28, 4), round(6 / 28, 4)]
    for window in payload["windows"]:
        window["edges"].reverse()
    assert report["analysis_digest"] == service.analyze_group_network(payload, policy)["analysis_digest"]
    payload["windows"] = payload["windows"][:1]
    one = service.analyze_group_network(payload, policy)
    assert one["analysis_summary"]["density_change_first_to_last"] is None


@pytest.mark.parametrize("kind", ["boolean_weight", "boolean_missingness", "bad_question", "extra_field"])
def test_only_registered_typed_input_is_accepted(network, kind):
    service, policy = network
    payload = _synthetic_payload()
    if kind == "boolean_weight":
        payload["windows"][0]["edges"][0]["weight"] = True
    elif kind == "boolean_missingness":
        payload["expected_missing_edge_rate"] = False
    elif kind == "bad_question":
        payload["research_question_id"] = []
    else:
        payload["custom_notes"] = "not part of the network input contract"
    with pytest.raises(service.NetworkAnalysisError) as error:
        service.analyze_group_network(payload, policy)
    assert error.value.status == 400


def test_saved_benchmark_rejects_fixture_drift_before_writing_a_run(tmp_path, monkeypatch):
    app = _app(tmp_path, monkeypatch)
    headers = _headers(app)["researcher-a"]
    client = app.test_client()
    path = tmp_path / "content" / "synthetic_group_network_suite.json"
    payload = _synthetic_payload()
    payload["windows"][0]["edges"][0]["weight"] = 9.75
    path.write_text(json.dumps(payload), encoding="utf-8")
    result = client.post("/api/research/benchmarks/runs/network", headers=headers)
    assert result.status_code == 503
    runs = client.get("/api/research/benchmarks/runs", headers=headers).get_json()["data"]
    assert runs["items"] == []
