"""The supervisor and participant APIs must agree on action, source and event identity."""

from test_p7_03_export_inventory_and_smoke import app


URL = "/api/supervision"


def _pending(app):
    response = app.test_client().post(URL, headers=app.test_headers["parent"], json={"message": "合成留言。"})
    assert response.status_code == 201
    return response.get_json()["data"]["id"]


def test_bad_action_documents_never_close_or_reply_to_the_request(app):
    req_id = _pending(app)
    client = app.test_client()
    for action, payload in (
        ("resolve", []), ("resolve", ["support_completed"]), ("resolve", {"resolution_code": {"name": "done"}}),
        ("resolve", {"resolution_code": "user_withdrawn"}), ("resolve", {"resolution_code": " "}),
        ("reply", ["回复"]), ("reply", {"reply": ["非文本"]}), ("reply", {"supervisor_reply": True}),
    ):
        response = client.post(f"{URL}/{req_id}/{action}", headers=app.test_headers["supervisor"], json=payload)
        assert response.status_code == 400, (action, payload)
    mine = client.get(f"{URL}/mine", headers=app.test_headers["parent"]).get_json()["data"]
    assert mine["items"][0]["status"] == "pending" and mine["items"][0]["reply_text"] is None
    default = client.post(f"{URL}/{req_id}/resolve", headers=app.test_headers["supervisor"], json={})
    assert default.status_code == 200 and default.get_json()["data"]["resolution_code"] == "support_completed"


def test_same_reply_retry_sends_one_notice_but_revision_is_delivered(app):
    from database import get_connection

    req_id = _pending(app)
    client = app.test_client()

    def reply(text):
        result = client.post(f"{URL}/{req_id}/reply", headers=app.test_headers["supervisor"], json={"reply": text})
        assert result.status_code == 200
        return result.get_json()["data"]

    first = reply("第一条合成回复。")
    assert reply(" 第一条合成回复。 ")["replied_at"] == first["replied_at"]
    assert reply("修订过的合成回复。")["status"] == "replied"
    mine = client.get(f"{URL}/mine", headers=app.test_headers["parent"]).get_json()["data"]
    assert mine["items"][0]["reply_text"] == "修订过的合成回复。"
    with app.app_context(), get_connection() as conn:
        for query in (
            "SELECT id FROM messages WHERE source_type = 'supervision' AND source_id = ?",
            "SELECT id FROM supervision_request_events WHERE action = 'replied' AND request_id = ?",
            "SELECT id FROM audit_logs WHERE action = 'supervision_replied' AND target_id = ?",
        ):
            assert len(conn.execute(query, (req_id,)).fetchall()) == 2


def test_structured_fields_and_mixed_link_sources_do_not_create_unverified_links(app):
    client = app.test_client()
    headers = app.test_headers["parent"]
    for item in (
        {"message": ["not text"]}, {"contact": {"nested": True}}, {"source_title": []},
        {"risk_hint": True}, {"client_submission_id": ["wrong"]},
        {"source_id": "untyped"}, {"source_type": "diary", "source_id": "diary-parent", "diary_id": "other"},
    ):
        response = client.post(URL, headers=headers, json={"message": "合成留言。", **item})
        assert response.status_code == 400, item
    assert client.get(URL + "/mine", headers=headers).get_json()["data"]["total"] == 0
    for source in ({"diary_id": "diary-parent"}, {"source_type": "diary", "source_id": "diary-parent"}):
        result = client.post(URL, headers=headers, json={"message": "合成留言。", **source})
        assert result.status_code == 201 and result.get_json()["data"]["source_id"] == "diary-parent"


def test_transferred_is_an_archived_status_like_the_management_workbench(app):
    from database import get_connection

    req_id = _pending(app)
    with app.app_context(), get_connection() as conn:
        conn.execute("UPDATE supervision_requests SET status = 'transferred' WHERE id = ?", (req_id,))
        conn.commit()
    client = app.test_client()
    for action in ("reply", "resolve"):
        response = client.post(
            f"{URL}/{req_id}/{action}", headers=app.test_headers["supervisor"], json={"reply": "合成回复。"}
        )
        assert response.status_code == 409
