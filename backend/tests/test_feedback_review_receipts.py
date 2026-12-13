"""Dedicated feedback review retries use normalized content, not just an action name."""

import json

import pytest

from test_admin02_feedback_workbench import DETAIL, NOTE, assign, c, data, post


def _conflict(response):
    assert response.status_code == 409
    assert response.get_json()["error"]["code"] == "idempotency_conflict"


def _legacy_receipt(c):
    from database import get_connection

    with c.app.app_context(), get_connection() as conn:
        row = conn.execute("SELECT id, metadata_json FROM research_work_item_actions").fetchone()
        receipt = json.loads(row["metadata_json"])
        receipt.pop("request_hash", None)
        conn.execute("UPDATE research_work_item_actions SET metadata_json=? WHERE id=?",
                     (json.dumps(receipt), row["id"]))
        conn.commit()


@pytest.mark.parametrize("legacy", [False, True])
def test_replay_requires_same_note_and_supervisor_without_leaking_metadata(c, legacy):
    from database import get_connection

    assign(c)
    supervisor, admin = c.users["supervisor"][0], c.users["admin"][0]
    kwargs = {"action": "escalate_supervision", "assignee_id": supervisor}
    first = data(post(c, **kwargs))
    if legacy:
        _legacy_receipt(c)
    assert data(post(c, **kwargs, note="  " + NOTE + " "))["already_processed"]
    _conflict(post(c, **kwargs, note=NOTE[:-1] + "Z"))
    _conflict(post(c, action="escalate_supervision", assignee_id=admin))
    _conflict(post(c, action="escalate_supervision"))
    with c.app.app_context(), get_connection() as conn:
        actions = conn.execute("SELECT metadata_json FROM research_work_item_actions").fetchall()
        assert len(actions) == 1 and NOTE not in actions[0][0] and supervisor not in actions[0][0]
        audit = conn.execute("SELECT metadata_json FROM audit_logs WHERE action='feedback_review_processed'").fetchall()
        assert len(audit) == 1 and NOTE not in audit[0][0] and "request_hash" not in audit[0][0]
    record = data(c.client.get(DETAIL, headers=c.admin))["review_record"]
    assert record["version"] == first["work_item"]["version"] == 1
    assert record["assignee_id"] == supervisor and len(record["notes"]) == 1
    assert "request_hash" not in str([first, record])


def test_completion_requires_same_note_even_after_transition(c):
    assert not data(post(c))["already_processed"]
    _conflict(post(c, note=NOTE[:-1] + "Z"))
    assert data(post(c))["already_processed"]


def test_earlier_target_not_reconstructed_from_later_assignee(c):
    assign(c)
    first = {"action": "escalate_supervision", "assignee_id": c.users["supervisor"][0]}
    data(post(c, **first))
    data(post(c, "next", "escalate_supervision", assignee_id=c.users["admin"][0]))
    assert data(post(c, **first))["already_processed"]
    _conflict(post(c, action="escalate_supervision", assignee_id=c.users["admin"][0]))


@pytest.mark.parametrize("broken", ["[]", "{"])
def test_incomplete_receipt_does_not_repeat_or_guess(c, broken):
    from database import get_connection

    data(post(c))
    with c.app.app_context(), get_connection() as conn:
        conn.execute("UPDATE research_work_item_actions SET metadata_json=?", (broken,))
        conn.commit()
    _conflict(post(c))
    assert len(data(c.client.get(DETAIL, headers=c.admin))["review_record"]["notes"]) == 1


def test_retry_respects_research_withdrawal(c):
    from database import get_connection, now_iso

    data(post(c))
    with c.app.app_context(), get_connection() as conn:
        conn.execute(
            """INSERT INTO consent_records (id,user_id,consent_type,consent_version,agreed,agreed_at,created_at)
               VALUES ('withdrawn',?,'research_authorization','v1',0,?,?)""",
            (c.uid, now_iso(), now_iso()),
        )
        conn.commit()
    assert post(c).status_code == 403
