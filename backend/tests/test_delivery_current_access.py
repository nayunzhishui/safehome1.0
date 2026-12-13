"""Research deliveries must use the current enrollment and access state on retries."""
import importlib
from pathlib import Path

import pytest


ROOT = Path(__file__).resolve().parents[2]
BASE = "/api/research/deliveries"
DRAFT = {
    "enrollment_id": "pilot-1", "delivery_type": "participant_message",
    "title": "练习记录", "content": {"body": "如有需要，可回看已有练习。"},
}


@pytest.fixture
def research(tmp_path, monkeypatch):
    monkeypatch.syspath_prepend(str(ROOT / "backend"))
    settings = {
        "APP_ENV": "development", "DB_PROVIDER": "sqlite",
        "DATABASE_PATH": str(tmp_path / "delivery.sqlite3"), "CONTENT_DIR": str(ROOT / "content"),
    }
    for name, value in settings.items():
        monkeypatch.setenv(name, value)
    app = importlib.import_module("app").create_app({
        **settings, "TESTING": True, "DEPLOYMENT_CHANNEL": "internal_admin",
        "RESEARCH_PARTICIPANT_SCOPE": "assigned",
    })
    db = importlib.import_module("database")
    auth = importlib.import_module("routes.auth_utils")
    with app.app_context():
        with db.get_connection() as conn:
            now = db.now_iso()
            for uid, role in (("owner", "student"), ("staff", "researcher"), ("lead", "admin")):
                conn.execute(
                    "INSERT INTO users (id, role, status, created_at, updated_at) VALUES (?, ?, 'active', ?, ?)",
                    (uid, role, now, now),
                )
            conn.execute(
                """INSERT INTO relationship_pilot_enrollments
                   (id, user_id, assessment_result_id, worksheet_id, consent_scope, created_at, updated_at)
                   VALUES ('pilot-1', 'owner', 'assessment-1', 'sheet-1', 'relationship_pilot_stage2_v1', ?, ?)""",
                (now, now),
            )
            conn.execute(
                """INSERT INTO research_scope_assignments
                   (id, enrollment_id, actor_id, assignment_role, assigned_by, created_at, updated_at)
                   VALUES ('assignment-1', 'pilot-1', 'staff', 'researcher', 'lead', ?, ?)""",
                (now, now),
            )
            conn.execute(
                """INSERT INTO consent_records (id, user_id, subject_id, actor_id, consent_type, consent_version,
                   source, event_type, agreed, agreed_at, created_at)
                   VALUES ('decision-1', 'owner', 'owner', 'owner', 'research_authorization', 'v1',
                           'participant_self', 'self_agreed', 1, ?, ?)""", (now, now),
            )
            conn.commit()

        def client_for(uid, role):
            client = app.test_client()
            token = auth.generate_auth_token({"id": uid, "role": role})
            client.environ_base["HTTP_AUTHORIZATION"] = f"Bearer {token}"
            return client

        yield client_for("staff", "researcher"), client_for("lead", "admin"), db


def _post(client, path, key, payload):
    return client.post(path, headers={"Idempotency-Key": key}, json=payload)


@pytest.mark.parametrize("change", ["assignment_expired", "consent_withdrawn", "account_deleted", "pilot_withdrawn"])
def test_current_access_applies_to_views_and_replays(research, change):
    staff, lead, db = research
    created = _post(staff, BASE, "create", DRAFT)
    assert created.status_code == 201
    detail = f"{BASE}/{created.get_json()['data']['id']}"
    preview = f"{detail}/preview"
    assert _post(staff, preview, "preview", {"expected_version": 0}).status_code == 200
    assert _post(staff, BASE, "create", DRAFT).get_json()["data"]["idempotency_replayed"]
    assert _post(staff, preview, "preview", {"expected_version": 0}).get_json()["data"]["idempotency_replayed"]
    with db.get_connection() as conn:
        if change == "assignment_expired":
            conn.execute("UPDATE research_scope_assignments SET expires_at = ? WHERE id = 'assignment-1'", (db.now_iso(),))
        elif change == "consent_withdrawn":
            now = db.now_iso()
            conn.execute(
                """INSERT INTO consent_records (id, user_id, subject_id, actor_id, consent_type, consent_version,
                   source, event_type, event_version, agreed, agreed_at, created_at)
                   VALUES ('decision-2', 'owner', 'owner', 'owner', 'research_authorization', 'v1',
                           'participant_self', 'self_withdrawn', 2, 0, ?, ?)""", (now, now),
            )
        elif change == "account_deleted":
            conn.execute("UPDATE users SET status = 'deleted' WHERE id = 'owner'")
        else:
            conn.execute("UPDATE relationship_pilot_enrollments SET status = 'withdrawn' WHERE id = 'pilot-1'")
        conn.commit()

    listing = f"{BASE}?enrollment_id=pilot-1"
    for response in (
        _post(staff, BASE, "create", DRAFT),
        _post(staff, preview, "preview", {"expected_version": 0}),
        staff.get(detail), staff.get(listing),
        _post(staff, f"{detail}/confirm", "confirm", {"expected_version": 1}),
    ):
        assert response.status_code == 404
        assert not response.get_json().get("data")
    expected = 200 if change == "assignment_expired" else 404
    assert lead.get(detail).status_code == expected
    assert lead.get(listing).status_code == expected
    with db.get_connection() as conn:
        assert conn.execute("SELECT COUNT(*) FROM research_delivery_events").fetchone()[0] == 2
        assert conn.execute("SELECT status FROM research_delivery_workflows").fetchone()[0] == "previewed"


def test_completed_enrollment_is_readable_but_not_editable(research):
    staff, _, db = research
    mid = _post(staff, BASE, "create", DRAFT).get_json()["data"]["id"]
    with db.get_connection() as conn:
        conn.execute("UPDATE relationship_pilot_enrollments SET status = 'completed' WHERE id = 'pilot-1'")
        conn.commit()
    assert staff.get(f"{BASE}/{mid}").status_code == 200
    assert staff.get(f"{BASE}?enrollment_id=pilot-1").get_json()["data"]["total"] == 1
    assert _post(staff, f"{BASE}/{mid}/preview", "preview", {"expected_version": 0}).status_code == 409
