"""Only currently visible, verified results enter the computation rates."""

import pytest

from test_analysis_workbench_pagination import workbench
from test_task36_online_analysis_views import _catalog, _job, _snapshot


PATH = "/api/reliability/computation-harness/metrics"
BASE = "/api/research/analysis"


def _sample(client, headers, snapshot, key="metric-synthetic"):
    job_id = _job(client, headers, snapshot, _catalog(client, headers)["pipelines"][0], key=key)
    executed = client.post(f"{BASE}/jobs/{job_id}/execute-synthetic", headers=headers["admin-f14"])
    assert executed.status_code == 200
    item = client.get(f"{BASE}/jobs/{job_id}", headers=headers["researcher-f14"]).get_json()["data"]
    metrics = item["artifact"]["metrics"]
    assert metrics["coverage_rate"] > 0
    return job_id, (round(metrics["coverage_rate"], 4), round(metrics["unknown_rate"], 4))


def _rates(client, headers, actor="researcher-f14"):
    response = client.get(PATH, headers=headers[actor])
    assert response.status_code == 200
    payload = response.get_json()["data"]
    assert payload["production_observation"] is False
    assert not {"metrics_json", "job_id", "participant_user_id", "result"}.intersection(payload)
    return payload["coverage_rate"], payload["abstention_rate"]


def test_current_assignment_and_consent_apply_without_side_effects(workbench):
    app, client, headers, connect, jobs = workbench
    snapshot_id = _snapshot(client, headers)
    job_id, expected = _sample(client, headers, snapshot_id)
    assert _rates(client, headers) == expected
    assert _rates(client, headers, "researcher-other-f14") == (0, 0)
    assert _rates(client, headers, "admin-f14") == expected
    with connect() as conn:
        conn.execute("UPDATE consent_records SET revoked_at = created_at WHERE id = 'consent-f14'")
        conn.commit()
    assert _rates(client, headers) == (0, 0)
    assert _rates(client, headers, "admin-f14") == (0, 0)
    with connect() as conn:
        # This telemetry GET never freezes, deletes or releases a job by itself.
        assert conn.execute("SELECT status FROM research_analysis_jobs WHERE id=?", (job_id,)).fetchone()[0] == "succeeded"
        assert conn.execute("SELECT authorization_status FROM research_analysis_snapshots WHERE id=?",
                            (snapshot_id,)).fetchone()[0] == "active"
        artifact_id = conn.execute(
            "SELECT result_artifact_id FROM research_analysis_jobs WHERE id=?", (job_id,)
        ).fetchone()[0]
    direct = client.get(f"{BASE}/artifacts/{artifact_id}", headers=headers["researcher-f14"])
    assert direct.status_code == 409
    assert direct.get_json()["error"]["code"] == "research_authorization_invalid"
    history = client.get(f"{BASE}/jobs/{job_id}", headers=headers["researcher-f14"])
    assert history.status_code == 200
    assert history.get_json()["data"]["status"] == "suspended"
    assert history.get_json()["data"]["artifact"] is None
    assert history.get_json()["data"]["result_artifact_id"] is None


@pytest.mark.parametrize("change", [
    "UPDATE research_analysis_artifacts SET suspended_at=created_at",
    "UPDATE research_analysis_jobs SET status='suspended'",
    "UPDATE research_execution_manifests SET status='failed'",
    "UPDATE research_analysis_snapshots SET expires_at='2000-01-01T00:00:00+00:00'",
    "UPDATE research_analysis_artifacts SET artifact_hash='invalid'",
])
def test_ineligible_result_cannot_affect_aggregates(workbench, change):
    app, client, headers, connect, jobs = workbench
    _sample(client, headers, _snapshot(client, headers))
    with connect() as conn:
        conn.execute(change)
        conn.commit()
    assert _rates(client, headers) == (0, 0)


def test_one_unreadable_result_does_not_hide_valid_result(workbench):
    app, client, headers, connect, jobs = workbench
    snapshot = _snapshot(client, headers)
    first, expected = _sample(client, headers, snapshot)
    other, _ = _sample(client, headers, snapshot, key="metric-other")
    assert first != other
    with connect() as conn:
        conn.execute("UPDATE research_analysis_artifacts SET metrics_json = '{' WHERE job_id = ?", (other,))
        conn.commit()
    assert _rates(client, headers) == expected
