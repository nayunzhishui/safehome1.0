"""F07: in-request safety status and the independent scan use the same chain."""
from datetime import datetime, timedelta, timezone

import pytest

from test_task38_f07_safety_chain import _app, _case, _chain, _seed, _signal


@pytest.fixture
def flow(tmp_path, monkeypatch):
    app = _app(tmp_path, monkeypatch)
    headers = _seed(app)
    client = app.test_client()
    case = _case(client, headers)
    return client, headers, case["id"]


def _configure(flow, **changes):
    client, headers, case = flow
    return client.put(
        f"/api/therapeutic-assessment/cases/{case}/responsibility-chain",
        headers={**headers["a-f07"], "Idempotency-Key": "f07-chain"},
        json={"responsible_user_id": "r-f07", "supervisor_user_id": "s-f07",
              "support_channel": "研究团队内部值守队列", "evidence_ref": "evidence:staff-roster-v1",
              "status": "active", "queue_timeout_minutes": 5, "expected_version": 0, **changes},
    )


def _change(flow, statement):
    with flow[0].application.app_context():
        from database import get_connection
        with get_connection() as conn:
            conn.execute(statement)
            conn.commit()


def _open(flow):
    assert _chain(*flow).status_code == 200
    response = _signal(*flow)
    assert response.status_code == 201
    return response.get_json()["data"]


def _scan(flow, instant):
    # Exercise only the scan in a synthetic transaction; do not run scheduler startup.
    with flow[0].application.app_context():
        from database import get_connection
        from services.safety_scheduler_service import _scan_safety_timeouts
        with get_connection() as conn:
            count = _scan_safety_timeouts(conn, instant.isoformat())
            conn.commit()
    return count


def test_chain_requires_actual_supervisor_and_unchanged_replay(flow):
    assert _configure(flow, supervisor_user_id="r-f07").status_code == 400
    assert _configure(flow, expected_version=False).status_code == 400
    assert _configure(flow).status_code == 200
    assert _chain(*flow).status_code == 200
    assert _configure(flow, status="inactive").status_code == 409
    assert _configure(flow, support_channel="其他通道").status_code == 409


@pytest.mark.parametrize("change", [
    "UPDATE users SET status='deleted' WHERE id='r-f07'",
    "UPDATE users SET role='researcher' WHERE id='s-f07'",
    "UPDATE therapeutic_assessment_responsibility_chains SET evidence_ref=''",
])
def test_responsibility_loss_blocks_release_and_is_detected_without_user_refresh(flow, change):
    client, headers, case = flow
    event = _open(flow)
    now = datetime.now(timezone.utc)
    assert _scan(flow, now) == 0
    _change(flow, change)
    assert _scan(flow, now) == 1
    assert _scan(flow, now) == 0
    status = client.get("/api/therapeutic-assessment/safety/status", headers=headers["a-f07"])
    assert status.get_json()["data"]["pause_reason"] == "responsibility_chain_unavailable"
    denied = client.post(
        f"/api/therapeutic-assessment/safety-events/{event['id']}/resolve",
        headers={**headers["a-f07"], "Idempotency-Key": "resolution"},
        json={"resolution_evidence_ref": "synthetic:human"},
    )
    assert denied.status_code == 409 and denied.get_json()["error"]["code"] == "human_chain_required"


def test_request_check_detects_departure_before_scheduler_ticks(flow):
    _open(flow)
    _change(flow, "UPDATE users SET status='deleted' WHERE id='s-f07'")
    client, headers, _ = flow
    status = client.get("/api/therapeutic-assessment/safety/status", headers=headers["p-f07"])
    assert status.get_json()["data"]["ordinary_flow_enabled"] is False
    assert "pause_reason" not in status.get_json()["data"]


def test_timeout_boundary_is_preserved_and_audited_once(flow):
    event = _open(flow)
    deadline = datetime.fromisoformat(event["created_at"]) + timedelta(minutes=5)
    assert _scan(flow, deadline - timedelta(microseconds=1)) == 0
    assert _scan(flow, deadline) == 1
    assert _scan(flow, deadline + timedelta(seconds=1)) == 0


def test_overdue_legacy_entry_keeps_f15_deadline_reason_when_staff_no_longer_available(flow):
    event = _open(flow)
    _change(flow, "UPDATE users SET status='deleted' WHERE id='s-f07'")
    assert _scan(flow, datetime.fromisoformat(event["created_at"]) + timedelta(minutes=6)) == 1
    with flow[0].application.app_context():
        from database import get_connection
        with get_connection() as conn:
            row = conn.execute("SELECT reason FROM therapeutic_assessment_runtime_control WHERE id='global'").fetchone()
    assert row["reason"] == "human_queue_timeout"
