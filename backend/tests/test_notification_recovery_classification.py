"""Delivery decisions agree between the offline stub, queue and human actions."""

import pytest

from test_admin01_operations_and_work_items import _get, desk
from test_notification_dispatch_lifecycle import app, reminder
from test_work_item_source_lifecycle import _act


@pytest.mark.parametrize("category,code,reason", [
    ("reauthorization_required", "43101", "notification_reauthorization_required"),
    ("template_error", "40037", "notification_template_error"),
    ("permanent_failure", "receipt_unconfirmed", "notification_permanent_failure"),
    ("retryable", "invalid_recipient", "notification_permanent_failure"),
])
def test_non_retryable_failure_cannot_be_reset_by_a_dead_letter_note(desk, category, code, reason):
    _, client, db, headers = desk
    who = headers["supervisor-a"]
    with db.get_connection() as conn:
        conn.execute(
            """UPDATE notification_deliveries SET retry_category=?, error_code=?,
               attempt_count=3, max_attempts=3, dead_lettered_at='synthetic'""",
            (category, code),
        )
        conn.commit()
    item = _get(client, who, "queues?queue=notification_failed")["items"][0]
    for action in ("recover_notification", "retry_notification"):
        result = _act(client, who, item, action, note="合成恢复")
        assert result.status_code == 409
        assert result.get_json()["error"]["code"] == reason
    assert item["retry_category"] != "retryable"
    with db.get_connection() as conn:
        row = conn.execute(
            """SELECT retry_category, attempt_count, dead_lettered_at FROM notification_deliveries
               WHERE id = ?""", (item["source_record_id"],)
        ).fetchone()
        assert tuple(row) == (category, 3, "synthetic")
        assert not conn.execute(
            "SELECT 1 FROM research_work_item_actions WHERE work_item_id=?", (item["id"],)
        ).fetchone()


def test_worker_respects_provider_code_even_with_an_old_retryable_flag(reminder, monkeypatch):
    _, service, connect = reminder
    monkeypatch.setattr(service, "send_wechat_subscription", lambda _: {})
    assert service.run_due_notifications(dry_run=False)["failed"] == 1
    with connect() as conn:
        conn.execute("UPDATE notification_deliveries SET retry_category='retryable'")
        conn.commit()
    calls = []
    monkeypatch.setattr(service, "send_wechat_subscription", lambda _: calls.append(1) or {"errcode": 0})
    result = service.run_due_notifications(dry_run=False)
    assert not calls and result["requires_action"] == 1
    assert service.get_preference("parent")["consent_status"] == "accepted"
