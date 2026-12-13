"""Historical partial withdrawals must not remain actionable in the research queue."""

import pytest

from test_admin01_operations_and_work_items import _get, desk
from test_work_item_source_lifecycle import _act


@pytest.mark.parametrize("already_claimed", [False, True])
def test_participant_withdrawal_clears_pending_counter_and_work_without_review(desk, already_claimed):
    _, client, db, headers = desk
    who = headers["supervisor-a"]
    path = "queues?queue=feedback_review"
    if already_claimed:
        item = _get(client, who, path)["items"][0]
        assert _act(client, who, item, "claim").status_code == 200
    with db.get_connection() as conn:
        conn.execute("UPDATE feedback_ledger SET participant_status='withdrawn' WHERE id='feedback-assigned'")
        conn.commit()
    if already_claimed:
        assert _act(client, who, item, "send_participant_message", 1, title="进度", body="合成。").status_code == 409
        assert _act(client, who, item, "renew", 1).status_code == 409
        with db.get_connection() as conn:
            assert not conn.execute("SELECT 1 FROM messages WHERE source_id=?", (item["id"],)).fetchone()
    summary = _get(client, who, "operations")["activity_summary"]
    assert summary["pending_feedback_reviews"] == 0
    assert _get(client, who, path)["total"] == 0
    assert _get(client, who, "queues?queue=risk_review")["total"] == 1
    history = _get(client, who, path + "&status=all")
    assert history["total"] == int(already_claimed)
    if already_claimed:
        assert history["items"][0]["resolution_code"] == "source_resolved"
    with db.get_connection() as conn:
        row = conn.execute(
            "SELECT status, review_status, participant_status FROM feedback_ledger WHERE id='feedback-assigned'"
        ).fetchone()
        assert tuple(row) == ("active", "pending_review", "withdrawn")
