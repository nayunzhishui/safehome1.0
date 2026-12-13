"""A delivery attempt is not a resolved research work item."""

from test_admin01_operations_and_work_items import _get, desk
from test_work_item_source_lifecycle import _act


def _delivery(db, item, status, *, exhausted=False):
    with db.get_connection() as conn:
        conn.execute(
            """UPDATE notification_deliveries SET status=?, attempt_count=?, max_attempts=3,
               dead_lettered_at=?, retry_category='retryable' WHERE id=?""",
            (status, 3 if exhausted else 2, db.now_iso() if exhausted else None, item["source_record_id"]),
        )
        conn.commit()


def test_retries_in_progress_are_neither_actionable_nor_completed(desk):
    _, client, db, headers = desk
    who = headers["supervisor-a"]
    path = "queues?queue=notification_failed"
    original = _get(client, who, path)["items"][0]
    _delivery(db, original, "sending")
    assert _get(client, who, path)["total"] == 0
    assert _get(client, who, path + "&status=completed")["total"] == 0
    assert _act(client, who, original, "retry_notification").status_code == 409
    _delivery(db, original, "failed")
    resumed = _get(client, who, path)["items"][0]
    assert resumed["id"] == original["id"] and resumed["version"] == 0
    _delivery(db, original, "sent")
    assert _get(client, who, path)["total"] == 0
    completed = _get(client, who, path + "&status=completed")["items"][0]
    assert completed["resolution_code"] == "source_resolved" and completed["version"] == 1


def test_open_item_follows_retry_exhaustion_and_manual_recovery_once(desk):
    _, client, db, headers = desk
    who = headers["supervisor-a"]
    path = "queues?queue=notification_failed"
    item = _get(client, who, path)["items"][0]
    _delivery(db, item, "failed", exhausted=True)
    dead = _get(client, who, path + "&status=dead_letter")["items"]
    assert len(dead) == 1 and dead[0]["id"] == item["id"] and dead[0]["version"] == 1
    assert _get(client, who, path)["items"][0]["version"] == 1
    detail = _get(client, who, f"work-items/{item['id']}")["work_item"]
    assert detail["status"] == "dead_letter"
    assert _act(client, who, item, "recover_notification", note="合成恢复").status_code == 409
    result = _act(client, who, item, "recover_notification", 1, note="合成恢复")
    assert result.status_code == 200
    current = _get(client, who, path)["items"][0]
    assert current["status"] == "open" and current["version"] == 2
    assert current["attempt_count"] == 0 and current["dead_lettered_at"] is None


def test_retry_exhaustion_never_reassigns_an_active_human_task(desk):
    _, client, db, headers = desk
    who = headers["supervisor-a"]
    path = "queues?queue=notification_failed"
    item = _get(client, who, path)["items"][0]
    assert _act(client, who, item, "claim").status_code == 200
    _delivery(db, item, "failed", exhausted=True)
    active = _get(client, who, path)["items"][0]
    assert active["status"] == "claimed" and active["assignee_id"] == "supervisor-a"
    assert active["version"] == 1
    assert _act(client, who, active, "return", 1).status_code == 200
    assert _get(client, who, path)["items"][0]["status"] == "dead_letter"
