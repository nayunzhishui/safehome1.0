"""The old record-workflow opt-out rule still honors explicit revocations."""

import pytest

from test_admin01_operations_and_work_items import _get, desk
from test_work_item_source_lifecycle import _act


@pytest.mark.parametrize("change", ["deleted", "revoked_at", "withdrawn_event", "tied_refusal"])
def test_research_only_work_disappears_without_hiding_safety_or_privacy(desk, change):
    _, client, db, headers = desk
    sup, admin = headers["supervisor-a"], headers["admin-a"]
    subject = "participant-assigned"
    paths = ("queues?queue=stage_feedback", "queues?queue=feedback_review")
    items = [_get(client, sup, path)["items"][0] for path in paths]
    assert all(item["user_id"] == subject for item in items)
    with db.get_connection() as conn:
        now = db.now_iso()
        if change == "deleted":
            conn.execute("UPDATE users SET status='deleted' WHERE id=?", (subject,))
        else:
            event = "self_withdrawn" if change == "withdrawn_event" else "self_agreed"
            conn.execute(
                """INSERT INTO consent_records (id, user_id, consent_type, consent_version,
                   agreed, agreed_at, created_at, revoked_at, event_type)
                   VALUES ('synthetic-record', ?, 'research_authorization', 'v1', 1, ?, ?, ?, ?)""",
                (subject, now, now, now if change == "revoked_at" else None, event),
            )
            if change == "tied_refusal":
                conn.execute(
                    """INSERT INTO consent_records (id, user_id, consent_type, consent_version,
                       agreed, agreed_at, created_at, event_type)
                       VALUES ('same-time', ?, 'research_authorization', 'v1', 0, ?, ?, 'self_withdrawn')""",
                    (subject, now, now),
                )
        conn.commit()
    for item, path in zip(items, paths):
        assert _get(client, sup, path)["total"] == 0
        remaining = _get(client, admin, path + "&status=all")
        expected = [] if path.endswith("stage_feedback") else ["participant-other"]
        assert remaining["total"] == len(expected)
        assert [row["user_id"] for row in remaining["items"]] == expected
        for who in (sup, admin):
            assert client.get("/api/research/work-items/" + item["id"], headers=who).status_code == 403
            assert _act(client, who, item, "claim").status_code == 403
    operations = _get(client, sup, "operations")
    assert operations["backlog"]["stage_feedback"] == 0
    assert operations["activity_summary"]["pending_feedback_reviews"] == 0
    assert operations["backlog"]["privacy_requests"] == 1
    assert _get(client, sup, "queues?queue=risk_review")["total"] == 1
    from services.research_access_service import has_staff_record_access
    with db.get_connection() as conn:
        assert not has_staff_record_access(conn, {"id": "admin-a", "role": "admin"}, subject)
        assert has_staff_record_access(conn, {"id": "admin-a", "role": "admin"}, "participant-other")
