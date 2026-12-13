"""Participant correction is one source-bound decision, including parallel retries."""
from concurrent.futures import ThreadPoolExecutor
from threading import Barrier

import pytest

from test_admin02_feedback_workbench import BASE, c, data
from test_task23_feedback_ledger import _payload


def _act(c, key="change", *, client=None, action="correct", **changes):
    body = {"action": action}
    if action == "correct":
        body["replacement"] = {"evaluation": "partly_matches", "content_version": "v2",
                               "reason_text": "合成说明", **changes}
    return (client or c.client).post(f"{BASE}/{c.entry}/actions", json=body,
                                     headers={**c.owner, "Idempotency-Key": key})


def test_correction_replay_compares_version_evaluation_and_reason(c):
    first = data(_act(c))
    assert data(_act(c, reason_text=" 合成说明 "))["id"] == first["id"]
    for changes in ({"reason_text": "合成备忘"}, {"reason_code": "tone"}, {"content_version": "v3"},
                    {"evaluation": "matches"}):
        conflict = _act(c, **changes)
        assert conflict.status_code == 409 and conflict.get_json()["error"]["code"] == "idempotency_conflict"
    assert data(c.client.get(BASE, headers=c.owner))["count"] == 2


@pytest.mark.parametrize("damage", ["missing", "detached"])
def test_incomplete_revision_receipt_does_not_return_an_unrelated_or_new_record(c, damage):
    from database import get_connection

    result = data(_act(c))
    with c.app.app_context(), get_connection() as conn:
        if damage == "missing":
            conn.execute("DELETE FROM feedback_ledger WHERE id=?", (result["id"],))
        else:
            conn.execute("UPDATE feedback_ledger SET supersedes_id=NULL WHERE id=?", (result["id"],))
        conn.commit()
    assert _act(c).status_code == 409
    with c.app.app_context(), get_connection() as conn:
        assert conn.execute("SELECT COUNT(*) FROM feedback_ledger_actions").fetchone()[0] == 1


def test_structured_text_and_mismatched_source_cannot_replace_an_entry(c):
    assert c.client.post(BASE, headers=c.owner, json=[1]).status_code == 400
    for changes in ({"reason_text": ["text"]}, {"reason_code": {}}, {"source_id": "other"}):
        assert _act(c, **changes).status_code == 400
    assert data(c.client.get(BASE, headers=c.owner))["count"] == 1


def test_participant_creation_and_correction_use_distinct_key_spaces(c):
    source = data(c.client.post(
        BASE, headers={**c.owner, "Idempotency-Key": "change:replacement"}, json=_payload("source-a"),
    ), 201)
    c.entry = source["id"]
    corrected = data(_act(c))
    assert corrected["supersedes_id"] == c.entry
    assert data(_act(c))["id"] == corrected["id"]


@pytest.mark.parametrize("same", [False, True])
def test_parallel_changes_have_only_one_effect(c, same):
    from database import get_connection

    gate = Barrier(2)

    def send(index):
        with c.app.test_client() as client:
            gate.wait(timeout=10)
            if same or not index:
                return _act(c, client=client)
            return _act(c, "stop", client=client, action="withdraw")

    with ThreadPoolExecutor(max_workers=2) as pool:
        replies = list(pool.map(send, range(2)))
    assert sorted(response.status_code for response in replies) == ([200, 200] if same else [200, 409])
    if same:
        assert len({data(response)["id"] for response in replies}) == 1
    with c.app.app_context(), get_connection() as conn:
        assert conn.execute("SELECT COUNT(*) FROM feedback_ledger_actions").fetchone()[0] == 1
        assert conn.execute("SELECT COUNT(*) FROM feedback_ledger WHERE status='active'").fetchone()[0] <= 1
