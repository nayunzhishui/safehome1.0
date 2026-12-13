"""v2 is an explicitly synthetic demonstration, never a participant observation."""

import hashlib

import pytest

from test_task36_online_analysis_views import _catalog, _fresh_app, _job, _quick, _seed


@pytest.fixture
def environment(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path, monkeypatch)
    with app.app_context():
        from database import get_connection
        from services import research_online_analysis_service as online

        yield app.test_client(), _seed(app), get_connection, online


def test_seed_is_operational_stable_and_not_a_prefix_of_grouped_cases(environment):
    client, headers, _, online = environment
    cases = online._fixture_cases()

    def expected(seed):
        return sorted(
            cases, key=lambda case: hashlib.sha256(f"{seed}:{case['id']}".encode("utf-8")).hexdigest()
        )[:30]

    selected = online._sample_cases(cases, 30, 7)
    assert selected == expected(7) == online._sample_cases(list(reversed(cases)), 30, 7)
    assert selected != cases[:30] and selected != online._sample_cases(cases, 30, 8)
    assert len({item["generator_label"] for item in selected}) > 2
    outcomes = []
    for seed in (7, 7, 8):
        response = _quick(client, headers, random_seed=seed, synthetic_sample_size=30)
        assert response.status_code == 201
        result = response.get_json()["data"]["job"]["artifact"]["metrics"]["result"]
        assert result["catalog_version"].endswith("-v2")
        assert "合成" in result["category_definition"]
        outcomes.append(result["categories"])
    assert outcomes[0] == outcomes[1] and outcomes[0] != outcomes[2]


def test_topology_support_and_algorithm_demo_labels_apply_before_export(environment):
    client, headers, _, online = environment
    for size in (4, 5, 9, 10, 30):
        response = _quick(client, headers, "family_topology", synthetic_sample_size=size)
        assert response.status_code == 201
        result = response.get_json()["data"]["job"]["artifact"]["metrics"]["result"]
        assert result["suppressed"] is (size < 5)
        assert result["inference_disabled"] and result["quality_judgement_disabled"]
        nodes = {node["id"] for node in result["nodes"]}
        assert ("supporter" in nodes) == (size >= 10)
        assert all(node["recorded_count"] >= 5 for node in result["nodes"])
        for edge in result["edges"]:
            assert edge["source"] in nodes and edge["target"] in nodes
            assert edge["event_count"] >= 5
            assert "模拟" in edge["definition"] and "明确记录" not in edge["definition"]
    semantic = _quick(client, headers, "semantic_network").get_json()["data"]["job"]["artifact"]
    result = semantic["metrics"]["result"]
    assert "非语义证据" in result["edge_definition"]
    assert result["edges"] and all(row["support"] >= 5 for row in result["edges"])
    assert "模拟" in semantic["boundary_notice"] and "非参与者观测" in semantic["boundary_notice"]


def test_legacy_completed_artifact_stays_readable_and_version_drift_never_claims_old_queue(environment, monkeypatch):
    client, headers, connect, online = environment
    # Mimic a pre-upgrade deployment writing to a private, synthetic test DB only.
    with monkeypatch.context() as old:
        old.setattr(online, "CATALOG_VERSION", "2026-07-25-t36-f14-v1")
        old.setitem(online.ALGORITHM_VERSIONS, "affect_aggregate", "affect-rules-synthetic-v1")
        previous = _quick(client, headers).get_json()["data"]["job"]
        pipeline = _catalog(client, headers)["pipelines"][0]
        queued = _job(client, headers, previous["snapshot_id"], pipeline, key="pre-upgrade-queued")

    current = _catalog(client, headers)["pipelines"]
    assert all(row["analysis_version"].endswith("-v2") for row in current)
    assert all(row["real_participant_processing_enabled"] is False for row in current)
    admin = headers["admin-f14"]
    detail = client.get(f"/api/research/analysis/jobs/{previous['id']}", headers=admin).get_json()["data"]
    assert detail["artifact"] == previous["artifact"]
    response = client.post(f"/api/research/analysis/jobs/{queued}/execute-synthetic", headers=admin)
    assert response.status_code == 409 and response.get_json()["error"]["code"] == "analysis_version_mismatch"
    with connect() as conn:
        row = conn.execute("SELECT status, attempt_count FROM research_analysis_jobs WHERE id = ?", (queued,)).fetchone()
        assert row["status"] == "queued" and row["attempt_count"] == 0
        assert not conn.execute("SELECT id FROM research_execution_manifests WHERE job_id = ?", (queued,)).fetchall()
