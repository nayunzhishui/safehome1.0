"""Participant retries preserve the safety response but read the current request."""

import json

import pytest

from test_p16_03b_supervision_participant import CONTRACTED, HIGH, URL, app


def _post(app, payload):
    return app.test_client().post(URL, headers=app.headers_for["parent"], json=payload)


@pytest.mark.parametrize("legacy", [True, False])
def test_retry_after_withdrawal_cannot_restore_pending_status(app, legacy):
    from database import get_connection

    payload = {"message": "希望了解倾听技巧。", "client_submission_id": "withdrawn-retry"}
    first = _post(app, payload).get_json()["data"]
    req_id = first["id"]
    if legacy:
        with app.app_context(), get_connection() as conn:
            conn.execute(
                "UPDATE core_idempotency_records SET response_json = ? WHERE resource_id = ?",
                (json.dumps(first), req_id),
            )
            conn.commit()
    assert app.test_client().post(
        f"{URL}/{req_id}/withdraw", headers=app.headers_for["parent"]
    ).status_code == 200
    retry = _post(app, payload)
    assert retry.status_code == 200
    data = retry.get_json()["data"]
    assert data["id"] == req_id and data["idempotency_replayed"] is True
    assert data["status"] == "closed" and data["resolution_code"] == "user_withdrawn"
    assert data["risk"] == first["risk"] and data["due_at"] is None
    with app.app_context(), get_connection() as conn:
        actions = conn.execute("SELECT action FROM supervision_request_events WHERE request_id=?", (req_id,)).fetchall()
        assert sorted(row["action"] for row in actions) == ["created", "withdrawn"]


def test_receipt_does_not_duplicate_user_writing_or_resurrect_an_erased_request(app):
    from database import get_connection

    payload = {
        "message": "synthetic-private-message", "contact": "synthetic-contact",
        "risk_hint": "synthetic-hint", "source_title": "synthetic-title",
        "client_submission_id": "erasure-retry",
    }
    posted = _post(app, payload)
    assert posted.status_code == 201
    req_id = posted.get_json()["data"]["id"]
    with app.app_context(), get_connection() as conn:
        receipt = conn.execute(
            "SELECT response_json FROM core_idempotency_records WHERE resource_id = ?", (req_id,)
        ).fetchone()["response_json"]
        assert not any(field in json.loads(receipt) for field in ("message", "contact_masked", "risk_hint", "source_title"))
        assert "synthetic-private-message" not in receipt
        conn.execute("DELETE FROM supervision_requests WHERE id = ?", (req_id,))
        conn.commit()
    response = _post(app, payload)
    assert response.status_code == 409
    assert response.get_json()["error"]["code"] == "idempotency_state_conflict"
    assert "synthetic-private-message" not in response.get_data(as_text=True)


def test_replay_uses_current_reply_and_public_safety_boundary_after_channel_change(app):
    from database import get_connection

    app.config.update(CONTRACTED)
    payload = {**HIGH, "client_submission_id": "channel-transition"}
    first = _post(app, payload).get_json()["data"]
    assert first["risk"]["requires_human_review"] and first["priority"] == "urgent"
    with app.app_context(), get_connection() as conn:
        conn.execute(
            "UPDATE supervision_requests SET status = 'replied', last_actor_id = 'supervisor', supervisor_reply = ? WHERE id = ?",
            ("合成回复。", first["id"]),
        )
        conn.commit()
    app.config["DEPLOYMENT_CHANNEL"] = "public_2c"
    retry = _post(app, payload).get_json()["data"]
    assert retry["supervisor_reply"] == "合成回复。" and retry["status"] == "replied"
    assert retry.get("last_actor_id") is None
    assert retry["due_at"] is None and retry["priority"] == "normal"
    assert not retry["risk"]["requires_human_review"]
    assert retry["risk"]["risk_assessment"]["deployment_channel"] == "public_2c"
    assert retry["risk"]["safe_response"] and not retry["risk"]["allow_recommended_training_cards"]
