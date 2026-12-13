"""The executing attempt, manifest, artifact and operational audit form one result."""

import pytest

from test_task36_online_analysis_views import _catalog, _fresh_app, _job, _seed, _snapshot


@pytest.fixture
def task(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path, monkeypatch)
    with app.app_context():
        from database import get_connection
        from services import research_analysis_service as jobs
        from services import research_online_analysis_service as online

        client = app.test_client()
        headers = _seed(app)
        snapshot = _snapshot(client, headers)
        job = _job(client, headers, snapshot, _catalog(client, headers)["pipelines"][0])

        def run():
            return client.post(f"/api/research/analysis/jobs/{job}/execute-synthetic", headers=headers["admin-f14"])

        yield run, job, jobs, online, get_connection


@pytest.mark.parametrize("finish", ["complete", "fail"])
def test_prior_worker_cannot_finish_a_reclaimed_job_even_under_the_same_account(task, monkeypatch, finish):
    run, job, jobs, online, connect = task
    calculate = online._affect_result
    newer = {}

    def interleave(*args):
        with connect() as conn:
            conn.execute(
                "UPDATE research_analysis_jobs SET lease_expires_at = '2000-01-01T00:00:00+00:00' WHERE id = ?",
                (job,),
            )
            conn.commit()
        renewed = jobs.claim_job({"id": "admin-f14", "role": "admin"}, job, {"lease_seconds": 600})
        newer["expires"] = renewed["lease_expires_at"]
        if finish == "fail":
            raise RuntimeError("synthetic interruption after reclaim")
        return calculate(*args)

    monkeypatch.setattr(online, "_affect_result", interleave)
    response = run()
    assert "expires" in newer
    assert response.status_code == (409 if finish == "complete" else 503)
    with connect() as conn:
        row = conn.execute("SELECT * FROM research_analysis_jobs WHERE id = ?", (job,)).fetchone()
        assert row["status"] == "running"
        assert row["attempt_count"] == 0
        assert row["lease_expires_at"] == newer["expires"]
        assert row["result_artifact_id"] is None
        assert not conn.execute("SELECT id FROM research_analysis_artifacts WHERE job_id = ?", (job,)).fetchall()
        old = conn.execute("SELECT status FROM research_execution_manifests WHERE job_id = ?", (job,)).fetchone()
        assert old["status"] == "failed"


def test_audit_interruption_leaves_no_success_or_half_written_result(task, monkeypatch):
    run, job, jobs, online, connect = task
    original = jobs.write_audit_log

    def refuse_execution_audit(conn, action, *args):
        if action == "research_analysis_synthetic_executed":
            raise RuntimeError("synthetic audit interruption")
        return original(conn, action, *args)

    monkeypatch.setattr(jobs, "write_audit_log", refuse_execution_audit)
    monkeypatch.setattr(online, "write_audit_log", refuse_execution_audit)
    response = run()
    assert response.status_code == 503
    with connect() as conn:
        row = conn.execute("SELECT * FROM research_analysis_jobs WHERE id = ?", (job,)).fetchone()
        assert row["status"] == "failed"
        assert row["result_artifact_id"] is None
        assert not conn.execute("SELECT id FROM research_analysis_artifacts WHERE job_id = ?", (job,)).fetchall()
        manifest = conn.execute("SELECT status FROM research_execution_manifests WHERE job_id = ?", (job,)).fetchone()
        assert manifest["status"] == "failed"


def test_missing_snapshot_is_reported_before_a_worker_claim(task):
    run, job, _, _, connect = task
    with connect() as conn:
        conn.execute(
            "DELETE FROM research_analysis_snapshots WHERE id = (SELECT snapshot_id FROM research_analysis_jobs WHERE id = ?)",
            (job,),
        )
        conn.commit()
    assert run().status_code == 404
    with connect() as conn:
        row = conn.execute("SELECT status FROM research_analysis_jobs WHERE id = ?", (job,)).fetchone()
        assert row["status"] == "queued"
