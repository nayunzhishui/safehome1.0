"""Queue writes cannot outlive their live source; reconciliation still preserves history."""

import pytest

from test_admin01_operations_and_work_items import _get, desk


def _act(client, headers, item, action, version=0, **params):
    return client.post(
        f"/api/research/work-items/{item['id']}/actions", headers=headers,
        json={"action": action, "expected_version": version, "idempotency_key": f"test-{action}", **params},
    )


@pytest.mark.parametrize(
    "queue,mutation",
    [
        ("supervision", "UPDATE supervision_requests SET status = 'resolved' WHERE id = ?"),
        ("supervision", "UPDATE supervision_requests SET status = 'replied' WHERE id = ?"),
        ("feedback_review", "UPDATE feedback_ledger SET status = 'withdrawn' WHERE id = ?"),
        ("stage_feedback", "DELETE FROM relationship_screening_reports WHERE id = ?"),
    ],
)
def test_source_ends_between_listing_and_message(desk, queue, mutation):
    _, client, db, headers = desk
    who = headers["supervisor-a"]
    path = "queues?queue=" + queue
    item = _get(client, who, path)["items"][0]
    assert _act(client, who, item, "claim").status_code == 200
    with db.get_connection() as conn:
        conn.execute(mutation, (item["source_record_id"],))
        conn.commit()
    send = _act(client, who, item, "send_participant_message", 1, title="进度更新", body="合成进度。")
    assert send.status_code == 409
    assert _act(client, who, item, "renew", 1).status_code == 409
    with db.get_connection() as conn:
        assert not conn.execute("SELECT 1 FROM messages WHERE source_id = ?", (item["id"],)).fetchone()
        assert conn.execute("SELECT version FROM research_work_items WHERE id = ?", (item["id"],)).fetchone()[0] == 1
    assert not _get(client, who, path)["items"]
    archived = _get(client, who, path + "&status=completed")["items"][0]
    assert archived["id"] == item["id"] and archived["resolution_code"] == "source_resolved"
    assert _act(client, who, item, "reopen", 2, note="复看").status_code == 409
    assert _act(client, who, item, "close", 2, resolution_code="archived").status_code == 200


def test_closed_item_cannot_send_a_progress_message_even_with_open_source(desk):
    _, client, _, headers = desk
    who = headers["supervisor-a"]
    item = _get(client, who, "queues?queue=supervision")["items"][0]
    assert _act(client, who, item, "claim").status_code == 200
    assert _act(client, who, item, "complete", 1, resolution_code="done").status_code == 200
    assert _act(client, who, item, "close", 2, resolution_code="closed").status_code == 200
    assert _act(client, who, item, "send_participant_message", 3, title="更新", body="合成进度").status_code == 409
    assert _act(client, who, item, "reopen", 3, note="重新跟进").status_code == 200


def test_notification_already_delivered_cannot_be_returned_to_retry_queue(desk):
    _, client, db, headers = desk
    who = headers["supervisor-a"]
    item = _get(client, who, "queues?queue=notification_failed")["items"][0]
    with db.get_connection() as conn:
        conn.execute(
            "UPDATE notification_deliveries SET status='sent', attempt_count=3, dead_lettered_at='old' WHERE id=?",
            (item["source_record_id"],),
        )
        conn.commit()
    result = _act(client, who, item, "recover_notification", note="合成恢复")
    assert result.status_code == 409
    with db.get_connection() as conn:
        row = conn.execute(
            "SELECT status, attempt_count FROM notification_deliveries WHERE id=?", (item["source_record_id"],)
        ).fetchone()
        assert tuple(row) == ("sent", 3)
