"""Synthetic submissions across the Task32 and Task37 queue adapters."""

from concurrent.futures import ThreadPoolExecutor
from threading import Barrier

from test_task32_reliability_release import _actors, _fresh_app


JOBS = "/api/reliability/jobs"
HARNESS = "/api/reliability/computation-harness"
META = {
    "source_type": "computation_dataset", "source_id": "synthetic-source",
    "idempotency_key": "synthetic-job", "max_attempts": 3,
}
DIRECT = {**META, "job_type": "social_network_analysis"}
COMPUTATION = {**META, "capability": "social_network_analysis"}


def _setup(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path, monkeypatch, drills=False)
    return app, _actors(app)["admin-t32"]


def _counts(app):
    with app.app_context():
        from database import get_connection

        with get_connection() as conn:
            return (
                conn.execute("SELECT COUNT(*) FROM reliable_jobs").fetchone()[0],
                conn.execute("SELECT COUNT(*) FROM reliable_job_actions WHERE action='enqueue'").fetchone()[0],
                conn.execute("SELECT COUNT(*) FROM audit_logs WHERE action='reliable_job_enqueued'").fetchone()[0],
            )


def test_replay_matches_source_and_attempt_budget_across_both_adapters(tmp_path, monkeypatch):
    app, admin = _setup(tmp_path, monkeypatch)
    client = app.test_client()
    initial = client.post(JOBS, json=DIRECT, headers=admin)
    assert initial.status_code == 201
    replay = client.post(HARNESS + "/jobs", json=COMPUTATION, headers=admin)
    assert replay.status_code == 200
    assert replay.get_json()["data"]["id"] == initial.get_json()["data"]["id"]
    for edit in ({"source_id": "another"}, {"source_type": "other_type"}, {"max_attempts": 2}):
        changed = client.post(HARNESS + "/jobs", json={**COMPUTATION, **edit}, headers=admin)
        assert changed.status_code == 409
        error = changed.get_json()["error"]
        assert error["code"] == "job_state_conflict"
        assert error["details"]["reason"] == "idempotency_conflict"
    assert _counts(app) == (1, 1, 1)


def test_concurrent_posts_share_one_receipt_and_one_enqueue_action(tmp_path, monkeypatch):
    app, admin = _setup(tmp_path, monkeypatch)
    start = Barrier(4)

    def enqueue():
        client = app.test_client()
        start.wait(timeout=10)
        return client.post(JOBS, json=DIRECT, headers=admin)

    with ThreadPoolExecutor(max_workers=4) as pool:
        calls = [pool.submit(enqueue) for _ in range(4)]
        replies = [call.result(timeout=20) for call in calls]
    assert sorted(reply.status_code for reply in replies) == [200, 200, 200, 201]
    assert len({reply.get_json()["data"]["id"] for reply in replies}) == 1
    assert _counts(app) == (1, 1, 1)


def test_invalid_scheduling_metadata_never_creates_or_truncates_a_job(tmp_path, monkeypatch):
    app, admin = _setup(tmp_path, monkeypatch)
    client = app.test_client()
    for url, body in ((JOBS, DIRECT), (HARNESS + "/jobs", COMPUTATION)):
        for field, invalid in (
            ("max_attempts", "unknown"), ("max_attempts", 2.5), ("max_attempts", True),
            ("max_attempts", 0), ("source_type", "  "), ("source_id", {"nested": "data"}),
            ("idempotency_key", " "), ("idempotency_key", "x" * 192),
        ):
            response = client.post(url, json={**body, field: invalid}, headers=admin)
            assert response.status_code == 400, (field, response.status_code)
        assert client.post(url, json=[{}], headers=admin).status_code == 400
    assert _counts(app) == (0, 0, 0)
    accepted = client.post(JOBS, json={**DIRECT, "max_attempts": "3"}, headers=admin)
    assert accepted.status_code == 201
    assert accepted.get_json()["data"]["max_attempts"] == 3


def test_invalid_worker_counts_do_not_emit_a_heartbeat(tmp_path, monkeypatch):
    app, admin = _setup(tmp_path, monkeypatch)
    client = app.test_client()
    body = {"worker_id": "synthetic-worker", "capacity": 4, "active_jobs": 2}
    for edit in ({"capacity": "not-a-count"}, {"active_jobs": 1.2}, {"capacity": True}, {"worker_id": ["id"]}):
        result = client.post(HARNESS + "/heartbeat", json={**body, **edit}, headers=admin)
        assert result.status_code == 400
    with app.app_context():
        from database import get_connection

        with get_connection() as conn:
            count = conn.execute("SELECT COUNT(*) FROM observability_events WHERE method='HEARTBEAT'").fetchone()[0]
            assert count == 0
    result = client.post(HARNESS + "/heartbeat", json=body, headers=admin)
    assert result.status_code == 200
    assert body["worker_id"] not in result.get_data(as_text=True)
