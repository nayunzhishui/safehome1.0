"""Task37 B02: a duty entry is not on its own evidence of coverage."""
from datetime import datetime, timedelta, timezone

import pytest

from test_task37_b02_queue_duty import _app, _seed


API = "/api/therapeutic-assessment"


@pytest.fixture
def flow(tmp_path, monkeypatch):
    app = _app(tmp_path, monkeypatch)
    return app.test_client(), _seed(app)


def _post(flow, path, key, who="admin-b02", **payload):
    client, headers = flow
    return client.post(API + path, headers={**headers[who], "Idempotency-Key": key}, json=payload)


def _shift(flow, key="shift", **changes):
    return _post(flow, "/duty-shifts", key, **{
        "user_id": "researcher-b02", "supervisor_user_id": "supervisor-b02", "queue_types": ["risk"],
        "scope": {"case_ids": ["case-b02"]}, "starts_at": "2020-01-01T00:00:00Z",
        "expires_at": "2099-12-01T00:00:00Z", "evidence_ref": "synthetic-duty", **changes,
    })


def _risk(flow, **changes):
    res = _post(flow, "/cases/case-b02/work-queue", "risk", queue_type="risk", **changes)
    assert res.status_code == 201
    return res.get_json()["data"]


def _runtime(flow):
    response = _post(flow, "/work-queue/monitor", "monitor")
    assert response.status_code == 200
    return response.get_json()["data"]


def _change(flow, statement, values=()):
    with flow[0].application.app_context():
        from database import get_connection
        with get_connection() as conn:
            conn.execute(statement, values)
            conn.commit()


def test_rejects_unbounded_or_unknown_shift_and_conflicting_replay(flow):
    for index, scope in enumerate(({"case_ids": []}, {"unscoped": True}, {"readiness_levels": "L1"})):
        assert _shift(flow, key=f"bad-{index}", scope=scope).status_code == 400
    assert _shift(flow, key="bad-type", queue_types=[{"name": "risk"}]).status_code == 400
    assert _shift(flow).status_code == 201
    assert _shift(flow).status_code == 200
    assert _shift(flow, queue_types=["feedback"]).status_code == 409


@pytest.mark.parametrize("change", [
    "UPDATE therapeutic_assessment_authorizations SET status = 'revoked' WHERE user_id = 'researcher-b02'",
    "UPDATE users SET status = 'deleted' WHERE id = 'researcher-b02'",
    "UPDATE users SET status = 'deleted' WHERE id = 'supervisor-b02'",
    "UPDATE therapeutic_assessment_duty_shifts SET scope_json = '{}'",
    "UPDATE therapeutic_assessment_duty_shifts SET queue_types_json = '['",
    "UPDATE therapeutic_assessment_cases SET readiness_level = 'L2' WHERE id = 'case-b02'",
])
def test_urgent_row_needs_a_current_authorized_and_scoped_responder(flow, change):
    assert _shift(flow).status_code == 201
    _risk(flow)
    assert _runtime(flow)["paused"] == 0
    _change(flow, change)
    observed = _runtime(flow)
    assert observed["paused"] == 1 and observed["unattended_urgent_count"] == 1
    assert observed["reason"] == "urgent_queue_unattended"


def test_independent_coverage_recovers_without_assignment(flow):
    assert _shift(flow).status_code == 201
    _risk(flow, drafted_by="researcher-b02")
    assert _runtime(flow)["unattended_urgent_count"] == 1
    assert _shift(flow, key="independent", user_id="supervisor-b02").status_code == 201
    assert _runtime(flow)["unattended_urgent_count"] == 0
    client, headers = flow
    queue = client.get(API + "/work-queue", headers=headers["admin-b02"]).get_json()["data"]
    assert queue["items"][0]["status"] == "open" and queue["items"][0]["assigned_user_id"] is None


def test_coverage_uses_scheduler_time_including_authorization_expiry(flow):
    assert _shift(flow).status_code == 201
    _risk(flow)
    expiry = datetime.now(timezone.utc) + timedelta(minutes=10)
    _change(flow, "UPDATE therapeutic_assessment_authorizations SET expires_at = ?", (expiry.isoformat(),))
    with flow[0].application.app_context():
        from database import get_connection
        from services.therapeutic_assessment_queue_service import refresh_queue_runtime
        with get_connection() as conn:
            before = refresh_queue_runtime(conn, timestamp=(expiry - timedelta(seconds=1)).isoformat(), actor_id="clock")
            end = refresh_queue_runtime(conn, timestamp=expiry.isoformat(), actor_id="clock")
    assert before["unattended_urgent_count"] == 0 and end["unattended_urgent_count"] == 1


def test_claimed_urgent_loss_is_separate_audit_evidence_not_reassignment(flow):
    assert _shift(flow).status_code == 201
    task = _risk(flow)
    claimed = _post(flow, f"/work-queue/{task['id']}/claim", "claim", "researcher-b02", expected_version=1)
    assert claimed.status_code == 200
    _change(flow, "UPDATE therapeutic_assessment_authorizations SET status = 'revoked'")
    observed = _runtime(flow)
    assert observed["unattended_urgent_count"] == 0 and observed["paused"] == 0
    with flow[0].application.app_context():
        from database import get_connection, json_loads
        with get_connection() as conn:
            item = conn.execute("SELECT status, assigned_user_id FROM therapeutic_assessment_work_queue").fetchone()
            audit = conn.execute(
                "SELECT metadata_json FROM audit_logs WHERE action = 'therapeutic_assessment_queue_monitored'"
            ).fetchone()
    assert item["status"] == "claimed" and item["assigned_user_id"] == "researcher-b02"
    assert json_loads(audit["metadata_json"])["claimed_urgent_recheck_count"] == 1
