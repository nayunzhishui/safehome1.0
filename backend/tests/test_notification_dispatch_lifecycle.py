"""Reminder dispatch uses isolated local records and a stub transport only."""

import json
from concurrent.futures import ThreadPoolExecutor
from threading import Barrier

import pytest

from test_p7_03_export_inventory_and_smoke import app, insert


@pytest.fixture
def reminder(app, monkeypatch):
    from database import get_connection, now_iso
    from services import notification_service as service

    def offline(*args, **kwargs):
        raise AssertionError("real transport is not part of this test")

    monkeypatch.setattr(service, "_wechat_json", offline)
    monkeypatch.setattr(service, "send_wechat_subscription", offline)
    app.config.update(
        WECHAT_TRAINING_DUE_TEMPLATE_ID="synthetic-training-due", WECHAT_SUBSCRIBE_MODE="once",
        WECHAT_SUBSCRIBE_SEND_ENABLED=True,
    )
    with app.app_context():
        with get_connection() as conn:
            timestamp = now_iso()
            conn.execute("UPDATE users SET wechat_openid = 'synthetic-participant' WHERE id = 'parent'")
            insert(
                conn, "records", id="plan", user_id="parent", module_type="training_plan_assignment",
                source_id="current", data_json=json.dumps({"status": "active", "cadence": "daily"}),
                created_at=timestamp, updated_at=timestamp, export_allowed=0,
            )
            conn.commit()
        service.record_consent("parent", "synthetic-training-due", "accept")
        assert len(service.due_candidates()) == 1
        yield app, service, get_connection


@pytest.mark.parametrize("action", ["pause", "revoke", "delete", "new_binding"])
def test_dispatch_rechecks_candidate_before_claim(reminder, monkeypatch, action):
    _, service, connect = reminder
    stale = service.due_candidates()
    if action == "revoke":
        service.record_consent("parent", "synthetic-training-due", "reject")
    else:
        with connect() as conn:
            if action == "pause":
                conn.execute("UPDATE records SET data_json = ? WHERE id = 'plan'", ('{"status":"paused"}',))
            elif action == "delete":
                conn.execute("UPDATE users SET status = 'deleted' WHERE id = 'parent'")
            else:
                conn.execute("UPDATE users SET wechat_openid = 'synthetic-replacement' WHERE id = 'parent'")
            conn.commit()
    calls = []
    monkeypatch.setattr(service, "due_candidates", lambda *_: stale)
    monkeypatch.setattr(service, "send_wechat_subscription", lambda _: calls.append(1) or {"errcode": 0})
    result = service.run_due_notifications(dry_run=False)
    assert calls == [] and result["sent"] == 0
    with connect() as conn:
        assert not conn.execute("SELECT 1 FROM notification_deliveries").fetchone()


@pytest.mark.parametrize("decision,code,expected", [
    ("ban", 0, "banned"), ("accept", 0, "accepted"), ("accept", 43101, "accepted"),
])
def test_delayed_response_does_not_overwrite_a_new_preference(reminder, monkeypatch, decision, code, expected):
    _, service, _ = reminder

    def sent(_):
        service.record_consent("parent", "synthetic-training-due", decision)
        return {"errcode": code}

    monkeypatch.setattr(service, "send_wechat_subscription", sent)
    result = service.run_due_notifications(dry_run=False)
    assert result["sent" if not code else "failed"] == 1
    assert service.get_preference("parent")["consent_status"] == expected


@pytest.mark.parametrize("reply", [{}, {"errcode": False}, {"errcode": "invalid"}, None])
def test_unconfirmed_result_is_not_a_success_or_an_automatic_retry(reminder, monkeypatch, reply):
    _, service, connect = reminder
    monkeypatch.setattr(service, "send_wechat_subscription", lambda _: reply)
    result = service.run_due_notifications(dry_run=False)
    assert result["sent"] == 0 and result["failed"] == 1
    assert service.get_preference("parent")["consent_status"] == "accepted"
    with connect() as conn:
        row = conn.execute("SELECT status, next_attempt_at, retry_category FROM notification_deliveries").fetchone()
        assert row["status"] == "failed" and row["next_attempt_at"] is None
        assert row["retry_category"] != "retryable"


def test_parallel_runners_use_one_dispatch_claim(reminder, monkeypatch):
    app, service, connect = reminder
    selected = service.due_candidates()
    gate = Barrier(2)
    calls = []

    def same_selection(*_):
        gate.wait(timeout=10)
        return selected

    def run():
        with app.app_context():
            return service.run_due_notifications(dry_run=False)

    monkeypatch.setattr(service, "due_candidates", same_selection)
    monkeypatch.setattr(service, "send_wechat_subscription", lambda _: calls.append(1) or {"errcode": 0})
    with ThreadPoolExecutor(max_workers=2) as pool:
        futures = [pool.submit(run) for _ in range(2)]
        results = [future.result(timeout=15) for future in futures]
    assert calls == [1] and sum(r["sent"] for r in results) == 1
    with connect() as conn:
        assert conn.execute("SELECT COUNT(*) FROM notification_deliveries WHERE status = 'sent'").fetchone()[0] == 1
