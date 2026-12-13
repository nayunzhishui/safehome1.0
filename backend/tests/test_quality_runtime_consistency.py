"""Existing F12 capacity and deadlines are identical on every read surface."""

from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from threading import Barrier

import pytest

from test_task38_f12_quality_supervision import (
    _app, _create_ready_case, _grant, _seed, _send_feedback,
)


BASE = "/api/therapeutic-assessment/quality"


@pytest.fixture
def pool(tmp_path, monkeypatch):
    app = _app(tmp_path, monkeypatch)
    return app, _seed(app)


def test_capacity_threshold_uses_absolute_time_and_open_status(pool):
    app, _ = pool
    from database import get_connection, now_iso
    from services.therapeutic_assessment_quality_service import quality_runtime_status

    now = datetime.now(timezone.utc)
    east = timezone(timedelta(hours=8))
    west = timezone(timedelta(hours=-8))
    past = (now - timedelta(hours=1)).astimezone(east).isoformat()
    future = (now + timedelta(hours=1)).astimezone(west).isoformat()

    with app.app_context():
        with get_connection() as conn:
            for i, (due, state) in enumerate([
                (past, "pending"), (past, "in_review"), (past, "pending"), (past, "passed"), (future, "pending")
            ]):
                conn.execute(
                    """INSERT INTO therapeutic_assessment_quality_reviews (
                           id, case_id, feedback_id, service_level, sample_reason, status,
                           due_at, version, created_at, updated_at
                       ) VALUES (?, 'synthetic', ?, 'L2', 'mandatory_l2', ?, ?, 1, ?, ?)""",
                    (str(i), f"synthetic-{i}", state, due, now_iso(), now_iso()),
                )
        snapshot = quality_runtime_status()
        assert snapshot["pending_count"] == 4 and snapshot["overdue_count"] == 3
        assert snapshot["paused"] and not snapshot["new_case_intake_enabled"]
        with get_connection() as conn:
            conn.execute("UPDATE therapeutic_assessment_quality_reviews SET status = 'passed' WHERE id = '0'")
        snapshot = quality_runtime_status()
        assert snapshot["pending_count"] == 3 and snapshot["overdue_count"] == 2
        assert not snapshot["paused"] and snapshot["new_case_intake_enabled"]


def test_queue_and_runtime_share_the_deadline_and_reject_invalid_pages(pool):
    app, headers = pool
    client = app.test_client()
    _create_ready_case(client, headers)
    _send_feedback(client, headers)
    assert _grant(client, headers, "a-f12", "quality_review", "test-scope").status_code == 201
    from database import get_connection

    due = datetime.now(timezone(timedelta(hours=8))) - timedelta(minutes=40)
    with app.app_context(), get_connection() as conn:
        conn.execute("UPDATE therapeutic_assessment_quality_reviews SET due_at = ?", (due.isoformat(),))
    queue = client.get(BASE + "/reviews", headers=headers["a-f12"]).get_json()["data"]
    assert queue["items"][0]["overdue"] and queue["runtime"]["overdue_count"] == 1
    for query in ("page=first", "page_size=2.5"):
        response = client.get(f"{BASE}/reviews?{query}", headers=headers["a-f12"])
        assert response.status_code == 400 and response.get_json()["error"]["code"] == "validation_error"


def test_first_concurrent_runtime_reads_record_one_transition(pool):
    app, _ = pool
    from database import get_connection
    from services.therapeutic_assessment_quality_service import quality_runtime_status

    start = Barrier(4)

    def read(_):
        with app.app_context():
            start.wait(timeout=10)
            return quality_runtime_status()

    with ThreadPoolExecutor(max_workers=4) as workers:
        states = list(workers.map(read, range(4)))
    assert all(state == states[0] and state["new_case_intake_enabled"] for state in states)
    with app.app_context(), get_connection() as conn:
        assert conn.execute(
            "SELECT COUNT(*) FROM audit_logs WHERE action = 'therapeutic_assessment_quality_runtime_changed'"
        ).fetchone()[0] == 1
        assert conn.execute(
            "SELECT version FROM therapeutic_assessment_quality_runtime WHERE id = 'quality-runtime'"
        ).fetchone()[0] == 4


def test_reviews_page_after_authorization_and_keep_legacy_windows(pool):
    app, headers = pool
    client = app.test_client()
    _create_ready_case(client, headers)
    first = _send_feedback(client, headers)
    assert _grant(client, headers, "a-f12", "quality_review", "first-quality").status_code == 201
    path = BASE + "/reviews"

    def page(**filters):
        response = client.get(path, query_string=filters, headers=headers["a-f12"])
        assert response.status_code == 200
        return response.get_json()["data"]

    result = page(limit=1, offset=0)
    assert (result["total"], result["limit"], result["offset"]) == (1, 1, 0)
    assert result["items"][0]["feedback_id"] == first["id"]
    assert page(limit=1, offset=1)["items"] == page(page=2, page_size=1)["items"] == []
    assert page(status="passed")["total"] == 0
    for query in ("offset=-1", "limit=0", "limit=101", "offset=1&offset=2", "page=1&offset=2"):
        assert client.get(path + "?" + query, headers=headers["a-f12"]).status_code == 400
