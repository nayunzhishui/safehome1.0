"""The workbench requests 200 rows at a time with a global, access-scoped status summary."""

import pytest

from test_task36_online_analysis_views import _catalog, _fresh_app, _job, _quick, _seed, _snapshot


BASE = "/api/research/analysis"


@pytest.fixture
def workbench(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path, monkeypatch)
    with app.app_context():
        from database import get_connection
        from services import research_analysis_service as jobs

        client = app.test_client()
        headers = _seed(app)
        yield app, client, headers, get_connection, jobs


def test_page_cost_and_status_counts_are_independent_of_repeat_attempts(workbench, monkeypatch):
    app, client, headers, connect, jobs = workbench
    pipeline = _catalog(client, headers)["pipelines"][0]
    snapshot = _snapshot(client, headers)
    created = [_job(client, headers, snapshot, pipeline, key=f"page-job-{number}") for number in range(16)]
    sample = _quick(client, headers).get_json()["data"]["job"]
    with connect() as conn:
        # Same timestamp: keep a stable ID tie-break across pages.
        conn.execute("UPDATE research_analysis_jobs SET created_at = '2026-01-01T00:00:00+00:00'")
        conn.commit()

    selects = []

    def track():
        connection = connect()
        connection.set_trace_callback(lambda sql: selects.append(1) if sql.lstrip().upper().startswith("SELECT") else None)
        return connection

    monkeypatch.setattr(jobs, "get_connection", track)
    result = client.get(BASE + "/jobs?status=queued&limit=3&offset=2", headers=headers["researcher-f14"]).get_json()["data"]
    assert [item["id"] for item in result["items"]] == sorted(created, reverse=True)[2:5]
    assert result["count"] == 3 and result["total"] == 16 and result["counts"]["total"] == 17
    assert result["counts"]["succeeded"] == 1 and result["counts"]["queued"] == 16
    assert len(selects) <= 8

    def list_other():
        return client.get(BASE + "/jobs", headers=headers["researcher-other-f14"]).get_json()["data"]

    other = list_other()
    assert other["total"] == 1 and other["items"][0]["id"] == sample["id"]
    app.config["RESEARCH_PARTICIPANT_SCOPE"] = "all"
    assert list_other()["total"] == 17
    app.config["RESEARCH_PARTICIPANT_SCOPE"] = "assigned"
    with connect() as conn:
        conn.execute("UPDATE consent_records SET agreed = 0")
        conn.commit()
    data = client.get(BASE + "/jobs?status=suspended&limit=1", headers=headers["researcher-f14"]).get_json()["data"]
    assert data["count"] == 1 and data["total"] == data["counts"]["suspended"] == 16
    assert data["counts"]["queued"] == 0 and data["counts"]["total"] == 17
    assert list_other()["total"] == 1


def test_unreadable_metrics_do_not_break_the_rest_of_the_page(workbench):
    _, client, headers, connect, _ = workbench
    first = _quick(client, headers).get_json()["data"]["job"]
    second = _quick(client, headers).get_json()["data"]["job"]
    with connect() as conn:
        conn.execute("UPDATE research_analysis_artifacts SET metrics_json = '{' WHERE job_id = ?", (first["id"],))
        conn.commit()
    admin = headers["admin-f14"]
    data = client.get(BASE + "/jobs", headers=admin).get_json()["data"]
    items = {row["id"]: row for row in data["items"]}
    assert items[first["id"]]["artifact"] is None
    assert items[second["id"]]["artifact"]["id"] == second["result_artifact_id"]
    assert client.get(f"{BASE}/artifacts/{first['result_artifact_id']}", headers=admin).status_code == 410


@pytest.mark.parametrize("field", ["deleted_at", "suspended_at"])
def test_snapshot_lifecycle_markers_override_an_incomplete_active_status(workbench, field):
    _, client, headers, connect, _ = workbench
    job = _quick(client, headers).get_json()["data"]["job"]
    with connect() as conn:
        conn.execute(f"UPDATE research_analysis_snapshots SET {field} = created_at")
        conn.commit()
    admin = headers["admin-f14"]
    page = client.get(BASE + "/jobs", headers=admin).get_json()["data"]
    detail = client.get(f"{BASE}/jobs/{job['id']}", headers=admin).get_json()["data"]
    for item in (page["items"][0], detail):
        assert item["artifact"] is None and item["result_artifact_id"] is None
    assert client.get(f"{BASE}/artifacts/{job['result_artifact_id']}", headers=admin).status_code == 409
