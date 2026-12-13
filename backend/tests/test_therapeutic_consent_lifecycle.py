"""Synthetic T38-F05: a receipt applies to one item and one set of terms."""
import pytest

from test_task38_f05_dynamic_consent import _app, _case, _create, _seed


@pytest.fixture
def workspace(tmp_path, monkeypatch):
    app = _app(tmp_path, monkeypatch)
    headers = _seed(app)
    client = app.test_client()
    return client, headers, _case(client, headers)["id"]


def _url(item):
    return f"/api/therapeutic-assessment/data-items/{item['id']}"


def _change(workspace, item, actor, action, key, **terms):
    client, headers, _ = workspace
    return client.patch(
        _url(item) + "/consent",
        headers={**headers[actor], "Idempotency-Key": key},
        json={"action": action, "expected_version": item["version"], **terms},
    )


def _ok(response):
    assert response.status_code in (200, 201)
    return response.get_json()["data"]


def test_professional_needs_the_actual_subject_not_just_the_provider(workspace):
    client, headers, _ = workspace
    item = _ok(_create(
        *workspace, subject_user_id="p2-f05", involved_user_ids=["p1-f05"],
        visibility="professionals", allowed_viewer_ids=["r-f05"],
    ))
    for actor in ("p1-f05", "p2-f05"):
        assert client.get(_url(item), headers=headers[actor]).status_code == 200
    assert client.get(_url(item), headers=headers["r-f05"]).status_code == 404
    changed = _ok(_change(workspace, item, "p1-f05", "approve", "provider-approval"))
    assert client.get(_url(item), headers=headers["r-f05"]).status_code == 404
    _ok(_change(workspace, changed, "p2-f05", "approve", "subject-approval"))
    assert client.get(_url(item), headers=headers["r-f05"]).status_code == 200


def test_shared_feedback_requires_fresh_confirmations_after_each_change(workspace):
    client, headers, _ = workspace
    item = _ok(_create(
        *workspace, visibility="confirmed_shared_feedback", allowed_viewer_ids=["r-f05"],
    ))
    url = _url(item)
    confirmed = _ok(_change(workspace, item, "p2-f05", "approve", "confirm"))
    assert client.get(url, headers=headers["r-f05"]).status_code == 200
    assert "content_ref" not in confirmed and "content_sha256" not in confirmed
    changed = _ok(_change(
        workspace, confirmed, "p1-f05", "modify", "new-expiry", expires_at="2098-01-01T00:00:00Z",
    ))
    assert client.get(url, headers=headers["r-f05"]).status_code == 404
    reverted = _ok(_change(
        workspace, changed, "p1-f05", "modify", "old-expiry", expires_at=item["expires_at"],
    ))
    actor_one = _ok(_change(workspace, reverted, "p1-f05", "approve", "yes-again"))
    assert client.get(url, headers=headers["r-f05"]).status_code == 404
    _ok(_change(workspace, actor_one, "p2-f05", "approve", "also-again"))
    assert client.get(url, headers=headers["r-f05"]).status_code == 200


def test_one_member_cannot_confirm_changed_audience_for_others(workspace):
    client, headers, _ = workspace
    item = _ok(_create(
        *workspace, visibility="confirmed_shared_feedback", allowed_viewer_ids=["r-f05"],
    ))
    updated = _ok(_change(
        workspace, item, "p2-f05", "modify", "different-audience", allowed_viewer_ids=["s-f05"],
    ))
    _ok(_change(workspace, updated, "p2-f05", "approve", "yes"))
    for actor in ("r-f05", "s-f05"):
        assert client.get(_url(item), headers=headers[actor]).status_code == 404


def test_legacy_receipt_for_another_purpose_is_not_current(workspace):
    client, headers, _ = workspace
    item = _ok(_create(
        *workspace, visibility="confirmed_shared_feedback", allowed_viewer_ids=["r-f05"],
    ))
    _ok(_change(workspace, item, "p2-f05", "approve", "confirm"))
    with client.application.app_context():
        from database import get_connection
        with get_connection() as conn:
            conn.execute(
                "UPDATE therapeutic_assessment_data_consents SET purpose = ? WHERE data_item_id = ? AND actor_id = ?",
                ("human_review", item["id"], "p1-f05"),
            )
            conn.commit()
    assert client.get(_url(item), headers=headers["r-f05"]).status_code == 404


def test_withdrawal_and_mutation_replays_do_not_disclose_the_reference(workspace):
    client, headers, _ = workspace
    item = _ok(_create(
        *workspace, visibility="confirmed_shared_feedback", allowed_viewer_ids=["r-f05"],
    ))
    consented = _ok(_change(workspace, item, "p2-f05", "approve", "approved"))
    withdrawn = _ok(_change(workspace, consented, "p2-f05", "withdraw", "withdrawn"))
    assert client.get(_url(item), headers=headers["r-f05"]).status_code == 403
    replay = _ok(_change(workspace, item, "p2-f05", "approve", "approved"))
    created_again = _ok(_create(
        *workspace, visibility="confirmed_shared_feedback", allowed_viewer_ids=["r-f05"],
    ))
    for receipt in withdrawn, replay, created_again:
        assert receipt["status"] == "withdrawn"
        assert "content_ref" not in receipt and "content_sha256" not in receipt


def test_professional_assignment_is_not_a_showcase_role(workspace):
    client, _, _ = workspace
    item = _ok(_create(*workspace, visibility="professionals", allowed_viewer_ids=["p2-f05"]))
    with client.application.app_context():
        from database import get_connection
        from services.therapeutic_assessment_consent_service import _can_read
        with get_connection() as conn:
            row = conn.execute(
                "SELECT * FROM therapeutic_assessment_data_items WHERE id = ?", (item["id"],)
            ).fetchone()
            actor = {"role": "admin", "original_role": "parent", "showcase_access": True, "id": "p2-f05"}
            assert not _can_read(conn, actor, dict(row))
