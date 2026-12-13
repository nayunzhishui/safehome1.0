"""Worker leases use absolute instants and cannot overrule changed scheduling data."""

import importlib
from datetime import datetime, timedelta, timezone

import pytest

from test_analysis_job_consistency import BASE, _claim, _enqueue, context


def _set_clock(db, **updates):
    assert set(updates) <= {"available_at", "lease_expires_at"}
    with db.get_connection() as conn:
        conn.execute("UPDATE research_analysis_jobs SET " + ", ".join(f"{key}=?" for key in updates),
                     tuple(updates.values()))
        conn.commit()


@pytest.mark.parametrize("force", [False, True])
def test_unverifiable_due_time_cannot_start_a_job_even_if_forced(context, force):
    client, headers, _, db = context
    job = _enqueue(context).get_json()["data"]
    for raw in ("unknown", "2001-01-01T00:00:00"):
        _set_clock(db, available_at=raw)
        response = client.post(f"{BASE}/jobs/{job['id']}/claim", headers=headers["admin-f13"], json={"force_due": force})
        assert response.status_code == 409 and response.get_json()["error"]["code"] == "job_state_conflict"
    with db.get_connection() as conn:
        assert conn.execute("SELECT status FROM research_analysis_jobs").fetchone()[0] == "queued"


def test_unverifiable_lease_neither_reclaimed_nor_failed(context):
    client, headers, _, db = context
    url = _claim(context)
    for raw in ("bad-clock", "2001-01-01T00:00:00", None):
        _set_clock(db, lease_expires_at=raw)
        for action in ("claim", "fail"):
            result = client.post(url + "/" + action, headers=headers["admin-f13"], json={})
            assert result.status_code == 409
    with db.get_connection() as conn:
        assert conn.execute("SELECT attempt_count FROM research_analysis_jobs").fetchone()[0] == 0
        assert not conn.execute("SELECT 1 FROM research_analysis_events WHERE action IN ('reclaim','fail')").fetchone()


@pytest.mark.parametrize("remaining,offset,expected", [(-5, 8, 409), (5, -8, 200)])
def test_lease_freshness_is_not_lexicographic(context, remaining, offset, expected):
    client, headers, _, db = context
    url = _claim(context)
    expiry = (datetime.now(timezone.utc) + timedelta(minutes=remaining)).astimezone(timezone(timedelta(hours=offset)))
    _set_clock(db, lease_expires_at=expiry.isoformat())
    result = client.post(url + "/fail", headers=headers["admin-f13"], json={})
    assert result.status_code == expected
    with db.get_connection() as conn:
        assert conn.execute("SELECT attempt_count FROM research_analysis_jobs").fetchone()[0] == int(remaining > 0)
    if remaining < 0:
        assert client.post(url + "/claim", headers=headers["admin-f13"], json={}).status_code == 200


def test_stale_queued_claim_cannot_cancel_a_new_backoff(context, monkeypatch):
    client, headers, _, db = context
    job = _enqueue(context).get_json()["data"]
    service = importlib.import_module("services.research_analysis_service")
    original = service._job
    changed = []

    def reschedule_once(conn, job_id):
        current = original(conn, job_id)
        if not changed:
            _set_clock(db, available_at=(datetime.now(timezone.utc) + timedelta(minutes=20)).isoformat())
            changed.append(job_id)
        return current

    monkeypatch.setattr(service, "_job", reschedule_once)
    result = client.post(f"{BASE}/jobs/{job['id']}/claim", headers=headers["admin-f13"], json={})
    assert result.status_code == 409
    with db.get_connection() as conn:
        assert conn.execute("SELECT status FROM research_analysis_jobs").fetchone()[0] == "queued"
        assert not conn.execute("SELECT 1 FROM research_analysis_events WHERE action='claim'").fetchone()
