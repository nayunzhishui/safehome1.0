"""Concurrent and idempotent data-item writes, isolated to the fixture database."""
from concurrent.futures import ThreadPoolExecutor
from threading import Barrier

import pytest

from test_task38_f05_dynamic_consent import _create
from test_therapeutic_consent_lifecycle import _change, _ok, workspace


def _counts(client, item):
    with client.application.app_context():
        from database import get_connection
        with get_connection() as conn:
            return tuple(conn.execute(query, (item["id"],)).fetchone()["n"] for query in (
                "SELECT version AS n FROM therapeutic_assessment_data_items WHERE id = ?",
                "SELECT COUNT(*) AS n FROM therapeutic_assessment_data_consents WHERE data_item_id = ?",
                "SELECT COUNT(*) AS n FROM audit_logs WHERE target_id = ? AND action = 'therapeutic_assessment_data_consent_updated'",
            ))


def test_creation_idempotency_cannot_acknowledge_another_item(workspace):
    client, _, _ = workspace
    item = _ok(_create(*workspace))
    assert _ok(_create(*workspace))["id"] == item["id"]
    assert _create(*workspace, content_ref="diary:private-2").status_code == 409
    assert _create(*workspace, purpose="shared_feedback").status_code == 409
    assert _counts(client, item) == (1, 1, 0)


def test_one_key_cannot_apply_to_create_and_change(workspace):
    item = _ok(_create(*workspace))
    assert _change(workspace, item, "p1-f05", "approve", "f05-create").status_code == 409
    _ok(_change(workspace, item, "p1-f05", "modify", "changed", visibility="professionals"))
    assert _create(*workspace, key="changed").status_code == 409


def test_consent_retry_checks_receipt_version_and_terms(workspace):
    client, _, _ = workspace
    item = _ok(_create(*workspace))
    submitted = {"visibility": "professionals", "allowed_viewer_ids": ["r-f05", "s-f05"]}
    changed = _ok(_change(workspace, item, "p1-f05", "modify", "retry", **submitted))
    submitted["allowed_viewer_ids"].reverse()
    assert _ok(_change(workspace, item, "p1-f05", "modify", "retry", **submitted))["version"] == 2
    assert _change(workspace, changed, "p1-f05", "modify", "retry", **submitted).status_code == 409
    submitted["allowed_viewer_ids"].pop()
    assert _change(workspace, item, "p1-f05", "modify", "retry", **submitted).status_code == 409
    assert _counts(client, item) == (2, 2, 1)


def test_rejected_consent_changes_do_not_advance_versions(workspace):
    client, _, _ = workspace
    item = _ok(_create(*workspace))
    for index, fields in enumerate((
        {"expected_version": True}, {"allowed_viewer_ids": [None]},
        {"allowed_viewer_ids": [""]}, {"purpose": "human_review"}, {"expires_at": "invalid"},
    )):
        response = _change(workspace, item, "p1-f05", "modify", f"version-{index}", **fields)
        assert response.status_code == 400
    assert _counts(client, item) == (1, 1, 0)


def test_lost_compare_and_set_writes_neither_receipt_nor_audit(workspace):
    client, _, _ = workspace
    item = _ok(_create(*workspace))
    with client.application.app_context():
        from database import get_connection
        with get_connection() as conn:
            conn.execute(
                """CREATE TRIGGER simulate_zero_affected_rows
                   BEFORE UPDATE ON therapeutic_assessment_data_items BEGIN SELECT RAISE(IGNORE); END"""
            )
    response = _change(workspace, item, "p1-f05", "approve", "stale")
    assert response.status_code == 409
    assert _counts(client, item) == (1, 1, 0)


@pytest.mark.parametrize("retry", [False, True])
def test_concurrent_approvals_apply_at_most_once(workspace, retry):
    client, headers, case_id = workspace
    item = _ok(_create(*workspace))
    ready = Barrier(2)

    def approve(index):
        separate = (client.application.test_client(), headers, case_id)
        ready.wait(timeout=10)
        return _change(separate, item, "p2-f05", "approve", "same" if retry else f"key-{index}").status_code

    with ThreadPoolExecutor(max_workers=2) as pool:
        assert sorted(pool.map(approve, (1, 2))) == ([200, 200] if retry else [200, 409])
    assert _counts(client, item) == (2, 2, 1)
