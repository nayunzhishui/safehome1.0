"""Work item retries refer to the original operation, not merely its action name."""

import json

from test_admin01_operations_and_work_items import _get, desk


def _work(desk):
    _, client, db, headers = desk
    who = headers["supervisor-a"]
    item = _get(client, who, "queues?queue=supervision")["items"][0]

    def post(key, action, version=0, **params):
        return client.post(
            f"/api/research/work-items/{item['id']}/actions", headers=who,
            json={"action": action, "expected_version": version, "idempotency_key": key, **params},
        )

    return db, item, post


def test_same_message_retries_restore_receipt_but_edited_body_is_a_conflict(desk):
    db, item, post = _work(desk)
    assert post("claim", "claim").status_code == 200
    params = {"title": "进度通知", "body": "PRIVATE_SAMPLE_BODY"}
    first = post("send", "send_participant_message", 1, **params)
    assert first.status_code == 200
    data = first.get_json()["data"]
    replay = post("send", "send_participant_message", 1, **params)
    receipt = replay.get_json()["data"]
    assert receipt["already_processed"] and receipt["message_id"] == data["message_id"]
    conflict = post("send", "send_participant_message", 1, **{**params, "body": "已更换内容"})
    assert conflict.status_code == 409 and conflict.get_json()["error"]["code"] == "idempotency_conflict"
    assert post("send", "send_participant_message", 2, **params).status_code == 409
    with db.get_connection() as conn:
        assert conn.execute("SELECT COUNT(*) FROM messages WHERE source_id = ?", (item["id"],)).fetchone()[0] == 1
        receipt_json = conn.execute(
            "SELECT metadata_json FROM research_work_item_actions WHERE work_item_id = ? AND action = ?",
            (item["id"], "send_participant_message"),
        ).fetchone()[0]
        assert "PRIVATE_SAMPLE_BODY" not in receipt_json
        assert json.loads(receipt_json)["message_id"] == data["message_id"]


def test_actions_require_integral_versions_and_text_values(desk):
    db, item, post = _work(desk)
    for version in (False, 0.5, 0.0, "0.5"):
        assert post("version", "claim", version).status_code == 400
    assert post(["not-a-key"], "claim").status_code == 400
    assert post("claim", "claim", "0").status_code == 200
    for arguments in (
        {"action": "add_note", "note": {"wrong": "shape"}},
        {"action": "send_participant_message", "title": "x", "body": ["not a string"]},
        {"action": "complete", "resolution_code": True},
    ):
        assert post("malformed", version=1, **arguments).status_code == 400
    with db.get_connection() as conn:
        assert conn.execute("SELECT version FROM research_work_items WHERE id=?", (item["id"],)).fetchone()[0] == 1


def test_existing_receipts_without_a_digest_remain_readable(desk):
    db, item, post = _work(desk)
    assert post("claim", "claim").status_code == 200
    with db.get_connection() as conn:
        conn.execute(
            "UPDATE research_work_item_actions SET metadata_json = ? WHERE work_item_id = ?",
            ('{"version": 1}', item["id"]),
        )
        conn.commit()
    response = post("claim", "claim")
    assert response.status_code == 200
    assert response.get_json()["data"]["already_processed"] is True
    assert response.get_json()["data"]["work_item"]["version"] == 1


def test_zero_or_nonnumeric_pagination_is_not_silently_coerced_to_first_page(desk):
    _, client, _, headers = desk
    for bad in ("page=0", "page_size=0", "page=first", "page_size=2.5"):
        result = client.get("/api/research/queues?queue=supervision&" + bad, headers=headers["supervisor-a"])
        assert result.status_code == 400
