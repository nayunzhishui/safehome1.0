"""Queue state transitions are single-writer, retry-safe and lease-bounded."""

from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from threading import Barrier

from test_reliable_job_submission import DIRECT, HARNESS, JOBS, _setup


REASON = {"reason_code": "manual_dependency_recovered"}


def _job(app, headers, key="job-state", **overrides):
    body = {**DIRECT, "idempotency_key": key, **overrides}
    response = app.test_client().post(JOBS, json=body, headers=headers)
    assert response.status_code == 201
    return response.get_json()["data"]["id"]


def _parallel_action(app, headers, url):
    start = Barrier(3)

    def post():
        client = app.test_client()
        start.wait(timeout=10)
        return client.post(url, headers=headers, json=REASON)

    with ThreadPoolExecutor(max_workers=3) as pool:
        calls = [pool.submit(post) for _ in range(3)]
        replies = [call.result(timeout=20) for call in calls]
    assert sorted(reply.status_code for reply in replies) == [200, 409, 409]
    for reply in replies:
        if reply.status_code == 409:
            assert reply.get_json()["error"]["code"] == "job_state_conflict"
    return next(reply.get_json()["data"] for reply in replies if reply.status_code == 200)


def test_one_record_per_manual_transition_with_concurrent_retries(tmp_path, monkeypatch):
    app, headers = _setup(tmp_path, monkeypatch)
    job_id = _job(app, headers)
    path = f"{HARNESS}/jobs/{job_id}"
    for action, target in (("freeze", "suspended"), ("resume", "pending"), ("cancel", "canceled")):
        item = _parallel_action(app, headers, f"{path}/{action}")
        assert item["status"] == target
        assert "lease_owner" not in item
    assert app.test_client().post(f"{JOBS}/{job_id}/claim", headers=headers, json={}).status_code == 409
    with app.app_context():
        from database import get_connection

        with get_connection() as conn:
            rows = conn.execute(
                "SELECT action, from_status, to_status FROM reliable_job_actions WHERE job_id = ?", (job_id,)
            ).fetchall()
            assert sorted(map(tuple, rows)) == [
                ("cancel", "pending", "canceled"), ("enqueue", "none", "pending"),
                ("freeze", "pending", "suspended"), ("resume", "suspended", "pending"),
            ]


def test_dead_letter_recovery_commits_once_and_releases_lease(tmp_path, monkeypatch):
    app, headers = _setup(tmp_path, monkeypatch)
    job_id = _job(app, headers, max_attempts=1)
    client = app.test_client()
    path = f"{JOBS}/{job_id}"
    assert client.post(path + "/claim", json={}, headers=headers).status_code == 200
    failed = client.post(path + "/fail", json={"error_code": "provider_timeout"}, headers=headers)
    assert failed.get_json()["data"]["status"] == "dead_letter"
    item = _parallel_action(app, headers, path + "/recover")
    assert item["status"] == "pending" and item["attempt_count"] == 0
    assert all(item[key] is None for key in ("lease_owner", "lease_expires_at", "last_error_code", "dead_lettered_at"))
    with app.app_context():
        from database import get_connection

        with get_connection() as conn:
            recoveries = conn.execute(
                "SELECT COUNT(*) FROM reliable_job_actions WHERE job_id = ? AND action = 'recover'", (job_id,)
            ).fetchone()[0]
            assert recoveries == 1


def test_lease_half_open_boundary_and_invalid_scheduler_dates(tmp_path, monkeypatch):
    app, headers = _setup(tmp_path, monkeypatch)
    job_id = _job(app, headers)
    from database import get_connection
    from services import reliability_service as jobs

    clock = datetime(2030, 4, 5, tzinfo=timezone.utc)
    monkeypatch.setattr(jobs, "_now", lambda: clock)
    path = f"{JOBS}/{job_id}/claim"
    client = app.test_client()
    with app.app_context(), get_connection() as conn:
        conn.execute(
            "UPDATE reliable_jobs SET status='leased', lease_expires_at=?, lease_owner='previous' WHERE id=?",
            (clock.isoformat(), job_id),
        )
        conn.commit()
    reply = client.post(path, headers=headers, json={"lease_seconds": 60})
    assert reply.status_code == 200
    assert reply.get_json()["data"]["lease_expires_at"] == "2030-04-05T00:01:00+00:00"
    for bad_date in ("missing", "2030-04-05T00:00:00"):
        with app.app_context(), get_connection() as conn:
            conn.execute("UPDATE reliable_jobs SET lease_expires_at=? WHERE id=?", (bad_date, job_id))
            conn.commit()
        assert client.post(path, headers=headers, json={}).status_code == 409
        assert client.post(f"{JOBS}/{job_id}/complete", headers=headers, json={}).status_code == 409
        assert client.post(f"{JOBS}/{job_id}/fail", headers=headers, json={}).status_code == 409


def test_bad_control_inputs_cannot_change_status_or_save_error_text(tmp_path, monkeypatch):
    app, headers = _setup(tmp_path, monkeypatch)
    job_id = _job(app, headers)
    path = f"{JOBS}/{job_id}"
    client = app.test_client()
    for value in ("unknown", True, 41.5):
        assert client.post(path + "/claim", headers=headers, json={"lease_seconds": value}).status_code == 400
    for action in ("freeze", "resume"):
        assert client.post(f"{HARNESS}/jobs/{job_id}/{action}", headers=headers, json=["reason"]).status_code == 400
    assert client.post(path + "/claim", headers=headers, json={"lease_seconds": 60}).status_code == 200
    for value in ({"body": "synthetic"}, "this is a sentence", "x" * 65):
        assert client.post(path + "/fail", headers=headers, json={"error_code": value}).status_code == 400
    assert client.post(path + "/complete", headers=headers, json={}).status_code == 200
