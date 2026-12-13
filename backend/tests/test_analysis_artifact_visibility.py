"""Only the active artifact bound to a successful run may leave the workbench."""

import pytest

from test_task36_online_analysis_views import _fresh_app, _quick, _seed


@pytest.fixture
def completed(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path, monkeypatch)
    with app.app_context():
        from database import get_connection

        client = app.test_client()
        headers = _seed(app)
        job = _quick(client, headers).get_json()["data"]["job"]
        assert job["artifact"]["id"] == job["result_artifact_id"]
        yield client, headers["admin-f14"], job, get_connection


def _assert_hidden(client, admin, job):
    base = "/api/research/analysis"
    listing = client.get(base + "/jobs", headers=admin).get_json()["data"]["items"]
    detail = client.get(f"{base}/jobs/{job['id']}", headers=admin).get_json()["data"]
    for item in (listing[0], detail):
        assert item["artifact"] is None
        assert item["result_artifact_id"] is None
    assert client.get(f"{base}/artifacts/{job['result_artifact_id']}", headers=admin).status_code == 410


def test_completed_run_is_immutable_across_freeze_and_recovery(completed):
    client, admin, job, connect = completed
    url = f"/api/research/analysis/jobs/{job['id']}"
    assert client.post(url + "/suspend", headers=admin).status_code == 200
    response = client.post(url + "/recover", headers=admin, json={"reason_code": "operator_retry"})
    assert response.status_code == 409
    _assert_hidden(client, admin, job)
    with connect() as conn:
        row = conn.execute("SELECT status, result_artifact_id FROM research_analysis_jobs").fetchone()
        assert row["status"] == "suspended"
        assert row["result_artifact_id"] == job["result_artifact_id"]
        assert conn.execute("SELECT status FROM research_analysis_artifacts").fetchone()["status"] == "suspended"


@pytest.mark.parametrize(
    "change",
    [
        "UPDATE research_analysis_jobs SET result_artifact_id = NULL",
        "UPDATE research_analysis_jobs SET status = 'suspended'",
        "UPDATE research_execution_manifests SET status = 'failed'",
        "UPDATE research_analysis_artifacts SET metrics_json = '{}'",
        "UPDATE research_analysis_artifacts SET analysis_version = 'retired'",
    ],
)
def test_incomplete_or_stale_results_do_not_expose_an_export_link(completed, change):
    client, admin, job, connect = completed
    with connect() as conn:
        conn.execute(change)
        conn.commit()
    _assert_hidden(client, admin, job)


def test_deleted_result_retains_audit_reference_but_no_workbench_link(completed):
    client, admin, job, connect = completed
    url = f"/api/research/analysis/artifacts/{job['result_artifact_id']}"
    assert client.delete(url, headers=admin, json={"reason_code": "correction"}).status_code == 200
    _assert_hidden(client, admin, job)
    assert client.delete(url, headers=admin, json={"reason_code": "correction"}).get_json()["data"]["idempotent"]
    with connect() as conn:
        row = conn.execute("SELECT result_artifact_id FROM research_analysis_jobs").fetchone()
        assert row["result_artifact_id"] == job["result_artifact_id"]
