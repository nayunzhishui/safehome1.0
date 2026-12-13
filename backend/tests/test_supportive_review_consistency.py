"""Self-review: one acknowledged write per version, consistent across devices."""

from concurrent.futures import ThreadPoolExecutor
from threading import Barrier, local

import pytest

from test_supportive_review import _app, _create, _data, _patch, _seed_user


BASE = "/api/supportive-review/reviews"


@pytest.fixture
def participant(tmp_path, monkeypatch):
    app = _app(tmp_path, monkeypatch)
    headers = _seed_user(app, "owner_l0", "parent")
    review = _data(_create(app.test_client(), headers))
    return app, headers, review


@pytest.mark.parametrize("action", ["update", "delete"])
def test_two_devices_get_one_receipt_per_change(participant, monkeypatch, action):
    app, headers, review = participant
    from database import get_connection
    from services import supportive_review_service as service

    # If a read is outside the write transaction, arrange for both devices
    # to finish that read before either saves. Never wait holding a DB lock.
    start, after_read, state = Barrier(2), Barrier(2), local()
    original = service._row

    def read_once(conn, *args, **kwargs):
        row = original(conn, *args, **kwargs)
        if not conn.in_transaction and not getattr(state, "seen", False):
            state.seen = True
            after_read.wait(timeout=10)
        return row

    url = f"{BASE}/{review['id']}"

    def submit(device):
        client = app.test_client()
        start.wait(timeout=10)
        if action == "delete":
            return client.delete(url, headers=headers)
        return _patch(client, headers, review, "guess", {"guess": f"合成想法{device}"})

    with monkeypatch.context() as m:
        m.setattr(service, "_row", read_once)
        with ThreadPoolExecutor(max_workers=2) as pool:
            replies = sorted(pool.map(submit, (1, 2)), key=lambda r: r.status_code)
    winner, stale = replies
    assert winner.status_code == 200
    client = app.test_client()
    current = client.get(url, headers=headers)
    if action == "update":
        assert stale.status_code == 409
        assert stale.get_json()["error"]["code"] == "version_conflict"
        assert _data(winner)["version"] == _data(current)["version"] == 2
        assert _data(winner)["guess"] == _data(current)["guess"]
    else:
        assert stale.status_code == current.status_code == 404
        assert _create(client, headers).status_code == 404
    with app.app_context(), get_connection() as conn:
        audit = conn.execute(
            "SELECT metadata_json FROM audit_logs WHERE target_id = ? AND action = ?",
            (review["id"], f"supportive_review_{action}d"),
        ).fetchall()
    assert len(audit) == 1
    assert "合成想法" not in audit[0]["metadata_json"]


def test_scheduling_is_validated_before_saving(participant):
    app, headers, review = participant
    client = app.test_client()
    plan = {"own_idea": "早起", "stop_condition": "不舒服时停下", "planned_date": "9999-12-31"}
    invalid = _patch(client, headers, review, "experiment", plan)
    assert invalid.status_code == 400
    assert invalid.get_json()["error"]["code"] == "validation_error"
    current = _data(client.get(f"{BASE}/{review['id']}", headers=headers))
    assert current["version"] == 1 and current["experiment"] == {}
    plan["planned_date"] = "2028-02-29"
    updated = _data(_patch(client, headers, review, "experiment", plan))
    assert updated["version"] == 2 and updated["followup_due_on"] == "2028-03-07"


def test_invalid_payloads_are_not_received_as_updates(participant):
    app, headers, review = participant
    client = app.test_client()
    res = client.post(BASE, headers={**headers, "Idempotency-Key": "key-2"}, json=[{}])
    assert res.status_code == 400
    assert client.patch(f"{BASE}/{review['id']}", headers=headers, json=[{}]).status_code == 400
    assert _data(client.get(BASE, headers=headers))["count"] == 1


def test_limit_failure_does_not_consume_the_next_key(participant, monkeypatch):
    app, headers, review = participant
    from services import supportive_review_service as service

    monkeypatch.setattr(service, "MAX_REVIEWS_PER_USER", 1)
    client = app.test_client()
    assert _create(client, headers, "key-2").status_code == 409
    assert _create(client, headers).status_code == 200
    assert client.delete(f"{BASE}/{review['id']}", headers=headers).status_code == 200
    assert _create(client, headers, "key-2").status_code == 201
