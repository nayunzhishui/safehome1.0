"""A consent receipt belongs to its own transaction, not the next save."""

import json
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from threading import Barrier, local

import pytest

from test_p7_03_export_inventory_and_smoke import app


@pytest.fixture
def channel(app):
    from database import get_connection
    from services import notification_service as service

    app.config.update(WECHAT_TRAINING_DUE_TEMPLATE_ID="synthetic-training-due")
    with app.app_context():
        yield app, service, get_connection


def test_simultaneous_first_saves_return_two_own_receipts_and_one_preference(channel, monkeypatch):
    app, service, connect = channel
    ready, committed = Barrier(2, timeout=10), Barrier(2, timeout=10)
    thread = local()

    @contextmanager
    def simultaneous():
        first = not getattr(thread, "started", False)
        thread.started = True
        with connect() as conn:
            if first:
                ready.wait()
            yield conn
        if first:
            # Both transactions have committed before either request can read again.
            committed.wait()

    def save(decision):
        with app.app_context():
            return service.record_consent("parent", "synthetic-training-due", decision)

    with monkeypatch.context() as patch:
        patch.setattr(service, "get_connection", simultaneous)
        with ThreadPoolExecutor(max_workers=2) as pool:
            accepted, rejected = pool.map(save, ["accept", "reject"])
    assert accepted["id"] == rejected["id"]
    assert accepted["consent_status"] == "accepted" and not accepted["revoked_at"]
    assert rejected["consent_status"] == "rejected" and rejected["revoked_at"]
    assert "wechat_openid" not in accepted and "user_id" not in rejected
    with connect() as conn:
        assert conn.execute("SELECT COUNT(*) FROM notification_preferences").fetchone()[0] == 1
        actions = conn.execute(
            """SELECT metadata_json FROM audit_logs WHERE target_id = ? AND actor_id = 'parent'
               AND action = 'wechat_subscription_consent_recorded' ORDER BY sequence_no""",
            (accepted["id"],),
        ).fetchall()
    decisions = [json.loads(row["metadata_json"])["decision"] for row in actions]
    assert sorted(decisions) == ["accepted", "rejected"]
    assert service.get_preference("parent")["consent_status"] == decisions[-1]


def test_profile_deleted_after_authentication_cannot_regain_a_preference(channel):
    _, service, connect = channel
    with connect() as conn:
        conn.execute("UPDATE users SET status = 'deleted' WHERE id = 'parent'")
        conn.commit()
    with pytest.raises(service.NotificationError) as error:
        service.record_consent("parent", "synthetic-training-due", "accept")
    assert error.value.status == 403
    assert service.get_preference("parent") is None
    with connect() as conn:
        assert not conn.execute(
            "SELECT 1 FROM audit_logs WHERE action = 'wechat_subscription_consent_recorded'"
        ).fetchone()


def test_equal_clock_ticks_do_not_reuse_an_inflight_preference_version(channel, monkeypatch):
    _, service, connect = channel
    fixed = service.now_iso()
    monkeypatch.setattr(service, "now_iso", lambda: fixed)
    first = service.record_consent("parent", "synthetic-training-due", "accept")
    service.record_consent("parent", "synthetic-training-due", "reject")
    latest = service.record_consent("parent", "synthetic-training-due", "accept")
    assert latest["consented_at"] == first["consented_at"] == fixed
    assert latest["updated_at"] != first["updated_at"]
    with connect() as conn:
        service._change_claimed_preference(
            conn, {"user_id": "parent", "preference_id": first["id"],
                   "preference_version": first["updated_at"]}, "consumed",
        )
        conn.commit()
    assert service.get_preference("parent") == latest
