"""F11 authorization receipts, supervision boundaries and scoped matching."""
from datetime import datetime, timedelta, timezone

import pytest

from test_task38_f11_competency_authorization import _app, _case, _grant, _seed


@pytest.fixture
def setup(tmp_path, monkeypatch):
    app = _app(tmp_path, monkeypatch)
    headers = _seed(app)
    client = app.test_client()
    case = _case(client, headers)
    now = datetime.now(timezone.utc)
    fields = {
        "user_id": "r-f11", "level": "T1", "task_code": "workbench_draft",
        "scope": {"case_ids": [case["id"]]}, "key": "initial",
        "starts_at": (now - timedelta(hours=1)).isoformat(),
        "expires_at": (now + timedelta(days=2)).isoformat(),
    }
    response = _grant(client, headers, **fields)
    assert response.status_code == 201
    return client, headers, case, fields, response.get_json()["data"]


def _is_effective(setup):
    client, headers, case, _, _ = setup
    response = client.get(
        f"/api/therapeutic-assessment/competency/effective?case_id={case['id']}&task_code=workbench_draft",
        headers=headers["r-f11"],
    )
    assert response.status_code == 200
    return response.get_json()["data"]["authorized"]


def _revoke(setup, item, key, reason="任务结束"):
    client, headers, _, _, _ = setup
    return client.patch(
        f"/api/therapeutic-assessment/competency/authorizations/{item['id']}/revoke",
        headers={**headers["a-f11"], "Idempotency-Key": key}, json={"reason": reason, "expected_version": 1},
    )


def test_grant_receipt_requires_original_target_task_scope_and_deadline(setup):
    client, headers, _, fields, original = setup
    assert _grant(client, headers, **fields).get_json()["data"]["id"] == original["id"]
    for update in (
        {"user_id": "r2-f11"}, {"task_code": "evidence_organize"},
        {"scope": {"readiness_levels": ["L0"]}}, {"expires_at": "2099-01-01T00:00:00Z"},
    ):
        assert _grant(client, headers, **{**fields, **update}).status_code == 409
    assert _revoke(setup, original, "initial").status_code == 409
    assert _is_effective(setup) is True


def test_revoke_receipt_cannot_acknowledge_another_authorization(setup):
    client, headers, _, fields, original = setup
    other = _grant(client, headers, **{**fields, "key": "second", "user_id": "r2-f11"}).get_json()["data"]
    assert _revoke(setup, other, "end-second").status_code == 200
    assert _revoke(setup, other, "end-second").status_code == 200
    assert _revoke(setup, other, "end-second", "另外的原因").status_code == 409
    assert _revoke(setup, original, "end-second").status_code == 409
    assert _is_effective(setup) is True


def test_authorization_scope_does_not_expand_when_missing_or_damaged(setup):
    client, _, case, _, original = setup
    assert _is_effective(setup) is True
    with client.application.app_context():
        from database import get_connection, json_dumps
        with get_connection() as conn:
            for raw, expected in (
                (json_dumps({"case_ids": [case["id"]]}), True),  # legitimate legacy case scope
                ("{}", False), ('{"case_ids":[]}', False), ('{"other":true}', False),
                (json_dumps({"case_ids": [case["id"]], "case_scope_snapshots": {}}), False),
                ("null", False), ("[", False),
            ):
                conn.execute(
                    "UPDATE therapeutic_assessment_authorizations SET scope_json = ? WHERE id = ?",
                    (raw, original["id"]),
                )
                conn.commit()
                assert _is_effective(setup) is expected


def test_assignment_does_not_create_task_permission_when_supervisor_leaves(setup):
    client, _, _, _, _ = setup
    assert _is_effective(setup) is True
    with client.application.app_context():
        from database import get_connection
        with get_connection() as conn:
            conn.execute("UPDATE users SET status = 'deleted' WHERE id = 'a-f11'")
            conn.commit()
    assert _is_effective(setup) is False


def test_temporary_display_role_is_not_a_formal_grantor(setup):
    client, _, _, _, original = setup
    with client.application.app_context():
        from services.therapeutic_assessment_competency_service import revoke_authorization
        from services.therapeutic_assessment_service import TherapeuticAssessmentError
        display_actor = {"id": "p-f11", "role": "admin", "showcase_access": True, "original_role": "parent"}
        with pytest.raises(TherapeuticAssessmentError) as denial:
            revoke_authorization(display_actor, original["id"], {"reason": "任务结束", "expected_version": 1}, "trial")
        assert denial.value.status == 403
    assert _is_effective(setup) is True
