"""Queue work and its business source have independent optimistic versions."""

from test_admin01_operations_and_work_items import _get, desk
from test_work_item_source_lifecycle import _act


def test_privacy_request_version_never_replaces_its_queue_version(desk):
    _, client, db, headers = desk
    who = headers["supervisor-a"]
    path = "queues?queue=privacy_request"
    with db.get_connection() as conn:
        conn.execute("UPDATE privacy_requests SET version=7 WHERE user_id='participant-assigned'")
        conn.commit()
    item = _get(client, who, path)["items"][0]
    assert item["version"] == 0
    assert _act(client, who, item, "claim", item["version"]).status_code == 200
    active = _get(client, who, path)["items"][0]
    detail = _get(client, who, f"work-items/{item['id']}")["work_item"]
    assert active["version"] == detail["version"] == 1
    assert _act(client, who, active, "renew", active["version"]).status_code == 200
    with db.get_connection() as conn:
        assert conn.execute(
            "SELECT version FROM privacy_requests WHERE id=?", (item["source_record_id"],)
        ).fetchone()[0] == 7
