"""B02: queue event retries must identify the original item, action, and version."""
import pytest

from test_task37_b02_queue_duty import _app, _seed
from test_therapeutic_duty_coverage import API, _change, _post, _shift


@pytest.fixture
def queue(tmp_path, monkeypatch):
    app = _app(tmp_path, monkeypatch)
    flow = app.test_client(), _seed(app)
    assert _shift(flow, queue_types=["review"]).status_code == 201
    return flow


def _create(queue, key="create", **changes):
    return _post(queue, "/cases/case-b02/work-queue", key, **{"queue_type": "review", **changes})


def _claim(queue, item, key="claim", version=1):
    return _post(queue, f"/work-queue/{item}/claim", key, "researcher-b02", expected_version=version)


def _release(queue, item, key="release", user="researcher-b02", reason="交班"):
    return _post(queue, f"/work-queue/{item}/handoff", key, user, expected_version=2, reason=reason)


def test_create_receipt_never_substitutes_a_different_task_or_author(queue):
    item = _create(queue).get_json()["data"]
    assert _create(queue).get_json()["data"]["id"] == item["id"]
    assert _create(queue, queue_type="information").status_code == 409
    assert _create(queue, drafted_by="researcher-b02").status_code == 409


def test_claim_receipt_applies_to_its_item_only_and_honors_changed_task_access(queue):
    one = _create(queue).get_json()["data"]["id"]
    two = _create(queue, key="other").get_json()["data"]["id"]
    assert _claim(queue, one).status_code == 200
    retry = _claim(queue, one)
    assert retry.status_code == 200 and retry.get_json()["data"]["version"] == 2
    assert _claim(queue, two).status_code == 409
    assert _claim(queue, one, version=2).status_code == 409
    _change(queue, "UPDATE therapeutic_assessment_authorizations SET status='revoked' WHERE user_id='researcher-b02'")
    assert _claim(queue, one).status_code == 403
    assert _release(queue, one).status_code == 200


def test_handoff_requires_assignment_or_independent_management_scope(queue):
    item = _create(queue).get_json()["data"]["id"]
    assert _claim(queue, item).status_code == 200
    assert _release(queue, item, user="supervisor-b02").status_code == 404
    assert _release(queue, item, user="admin-b02").status_code == 200


def test_handoff_is_atomic_idempotent_and_never_reuses_a_claim_receipt(queue):
    item = _create(queue).get_json()["data"]["id"]
    assert _claim(queue, item).status_code == 200
    assert _release(queue, item, key="claim").status_code == 409
    assert _release(queue, item).status_code == 200
    retry = _release(queue, item)
    assert retry.status_code == 200 and retry.get_json()["data"]["version"] == 3
    assert _release(queue, item, reason="另一个安排").status_code == 409
    assert _claim(queue, item).status_code == 409
    assert _claim(queue, item, key="renewed", version=3).status_code == 200
    assert _release(queue, item).status_code == 409
    with queue[0].application.app_context():
        from database import get_connection
        with get_connection() as conn:
            history = conn.execute(
                "SELECT action, after_version FROM therapeutic_assessment_queue_events ORDER BY after_version"
            ).fetchall()
            audit = conn.execute(
                "SELECT metadata_json FROM audit_logs WHERE action='therapeutic_assessment_queue_item_handed_off'"
            ).fetchall()
    assert [(r["action"], r["after_version"]) for r in history] == [
        ("created", 1), ("claimed", 2), ("handoff_requested", 3), ("claimed", 4),
    ]
    assert len(audit) == 1 and "交班" not in audit[0]["metadata_json"]


@pytest.mark.parametrize("change", [
    "UPDATE therapeutic_assessment_cases SET consent_status='withdrawn'",
    "UPDATE users SET status='deleted' WHERE id='parent-b02'",
])
def test_no_new_ordinary_review_for_closed_participant(queue, change):
    item = _create(queue).get_json()["data"]["id"]
    _change(queue, change)
    assert _claim(queue, item).status_code in (404, 409)
    assert _create(queue, key="new").status_code in (404, 409)
    client, headers = queue
    listed = client.get(API + "/work-queue", headers=headers["researcher-b02"])
    assert listed.get_json()["data"]["count"] == 0


@pytest.mark.parametrize("snapshot", ['{}', '[]', '[', '{"case_id":"different"}'])
def test_partial_or_unreadable_snapshot_requires_reassessment(queue, snapshot):
    item = _create(queue).get_json()["data"]["id"]
    _change(queue, "UPDATE therapeutic_assessment_work_queue SET scope_snapshot_json=?", (snapshot,))
    denied = _claim(queue, item)
    assert denied.status_code == 409 and denied.get_json()["error"]["code"] == "object_scope_changed"
    client, headers = queue
    listed = client.get(API + "/work-queue", headers=headers["researcher-b02"])
    assert listed.get_json()["data"]["count"] == 0


def test_non_integer_claim_versions_are_not_accepted(queue):
    item = _create(queue).get_json()["data"]["id"]
    assert _claim(queue, item, version=True).status_code == 400
    assert _claim(queue, item, version=1).status_code == 200
