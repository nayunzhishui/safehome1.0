"""Snapshot, job, and creation audits are all-or-nothing; retries share one job."""

from concurrent.futures import ThreadPoolExecutor
from threading import Barrier

import pytest

from test_task36_online_analysis_views import _catalog, _fresh_app, _quick, _seed, _snapshot


def test_quick_enqueue_failure_rolls_back_the_snapshot_and_both_audits(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path, monkeypatch)
    with app.app_context():
        from database import get_connection
        from services import research_analysis_service as jobs

        headers = _seed(app)
        previous = jobs.write_audit_log

        def fail_enqueue(conn, action, *args):
            if action == "research_analysis_job_enqueued":
                raise jobs.ResearchAnalysisError("analysis_temporarily_unavailable", "暂时无法创建任务。", 503)
            previous(conn, action, *args)

        monkeypatch.setattr(jobs, "write_audit_log", fail_enqueue)
        response = _quick(app.test_client(), headers)
        assert response.status_code == 503
        with get_connection() as conn:
            for table in (
                "research_analysis_snapshots", "research_analysis_snapshot_links",
                "research_analysis_jobs", "research_analysis_events",
            ):
                assert not conn.execute(f"SELECT id FROM {table}").fetchall()
            assert not conn.execute(
                "SELECT id FROM audit_logs WHERE action IN ('research_analysis_snapshot_created', 'research_analysis_job_enqueued')"
            ).fetchall()


@pytest.mark.parametrize("same", [True, False])
def test_concurrent_enqueue_linearizes_a_retry_key(tmp_path, monkeypatch, same):
    app = _fresh_app(tmp_path, monkeypatch)
    with app.app_context():
        from database import get_connection
        from services import research_analysis_service as jobs

        headers = _seed(app)
        client = app.test_client()
        pipeline = _catalog(client, headers)["pipelines"][0]
        snapshot = _snapshot(client, headers)
        start = Barrier(2)
        before_insert = Barrier(2)

        def traced():
            conn = get_connection()
            # Overlap both reads of an unused retry key only when no writer lock
            # protects them. An immediate transaction must never wait on its peer.
            def trace(sql):
                if not conn.in_transaction and "FROM research_analysis_jobs WHERE created_by" in sql:
                    before_insert.wait(timeout=5)
            conn.set_trace_callback(trace)
            return conn

        monkeypatch.setattr(jobs, "get_connection", traced)

        def send(size):
            with app.test_client() as local:
                start.wait(timeout=5)
                response = local.post(
                    "/api/research/analysis/jobs",
                    headers={**headers["researcher-f14"], "Idempotency-Key": "batch-retry"},
                    json={
                        "snapshot_id": snapshot,
                        "analysis_type": pipeline["analysis_type"],
                        "analysis_version": pipeline["analysis_version"],
                        "resource_hash": pipeline["resource_hash"],
                        "parameters": {"synthetic_sample_size": size},
                    },
                )
                return response.status_code, (response.get_json().get("data") or {}).get("id")

        with ThreadPoolExecutor(max_workers=2) as pool:
            outputs = list(pool.map(send, (12, 12 if same else 18)))
        assert sorted(code for code, _ in outputs) == ([200, 201] if same else [201, 409])
        if same:
            assert outputs[0][1] == outputs[1][1]
        with get_connection() as conn:
            assert conn.execute("SELECT COUNT(*) FROM research_analysis_jobs").fetchone()[0] == 1
            assert conn.execute("SELECT COUNT(*) FROM research_analysis_events").fetchone()[0] == 1
            assert conn.execute("SELECT COUNT(*) FROM audit_logs WHERE action = 'research_analysis_job_enqueued'").fetchone()[0] == 1
