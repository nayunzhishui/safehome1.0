import importlib
import os
import sys
from pathlib import Path


PROJECT_ROOT = Path(__file__).resolve().parents[2]
BACKEND_ROOT = PROJECT_ROOT / "backend"


def _fresh_app(tmp_path):
    sys.path.insert(0, str(BACKEND_ROOT))
    for name in list(sys.modules):
        if name in {"app", "config", "database", "models"} or name.startswith("routes.") or name.startswith("services."):
            sys.modules.pop(name, None)
    os.environ["DATABASE_PATH"] = str(tmp_path / "safehome-research-operations.sqlite3")
    os.environ["CONTENT_DIR"] = str(PROJECT_ROOT / "content")
    app = importlib.import_module("app").create_app(config_overrides={"DEPLOYMENT_CHANNEL": "internal_admin"})
    app.config["ADMIN_EXPORT_TOKEN"] = "operations-admin-token"
    return app


def _create_staff_user(client, username: str, role: str):
    register = client.post("/api/auth/register", json={"username": username, "password": "password-123"})
    assert register.status_code == 201
    user_id = register.get_json()["data"]["user"]["id"]
    if role != "parent":
        database = importlib.import_module("database")
        with database.get_connection() as conn:
            conn.execute("UPDATE users SET role = ? WHERE id = ?", (role, user_id))
            conn.commit()
    login = client.post("/api/auth/login", json={"username": username, "password": "password-123"})
    assert login.status_code == 200
    token = login.get_json()["data"]["token"]
    return user_id, {"Authorization": f"Bearer {token}"}


def _create_researcher(client):
    return _create_staff_user(client, "operations-researcher", "researcher")


def _seed_operations(researcher_id):
    database = importlib.import_module("database")
    timestamp = database.now_iso()
    with database.get_connection() as conn:
        for user_id in ["participant-assigned", "participant-other"]:
            database.ensure_user(conn, user_id, user_id)
        conn.execute(
            """
            INSERT INTO relationship_pilot_enrollments (
                id, user_id, assessment_result_id, worksheet_id, dimensions_json, radar_features_json,
                profile_json, consent_scope, assigned_researcher_id, status, review_status, created_at, updated_at
            ) VALUES ('enroll-assigned', 'participant-assigned', 'assessment-assigned', 'relationship_action_style_v1',
                      '[]', '[]', '{}', 'pilot', ?, 'enrolled', 'pending_review', ?, ?)
            """,
            (researcher_id, timestamp, timestamp),
        )
        conn.execute("""INSERT INTO research_scope_assignments
            (id, enrollment_id, actor_id, assignment_role, status, assigned_by, created_at, updated_at)
            VALUES ('assignment-operations', 'enroll-assigned', ?, 'researcher', 'active', 'synthetic-admin', ?, ?)""",
            (researcher_id, timestamp, timestamp))
        for suffix, user_id in [("assigned", "participant-assigned"), ("other", "participant-other")]:
            conn.execute(
                """
                INSERT INTO notification_preferences (
                    id, user_id, channel, notification_type, template_id, subscription_mode,
                    consent_status, created_at, updated_at
                ) VALUES (?, ?, 'wechat_subscribe', 'training_due', 'template-private', 'once', 'accepted', ?, ?)
                """,
                (f"pref-{suffix}", user_id, timestamp, timestamp),
            )
            conn.execute(
                """
                INSERT INTO notification_deliveries (
                    id, user_id, preference_id, notification_type, template_id, schedule_key,
                    idempotency_key, status, attempt_count, scheduled_for, error_code, error_message,
                    created_at, updated_at
                ) VALUES (?, ?, ?, 'training_due', 'template-private', ?, ?, 'failed', 2, ?,
                          'wechat_service_unavailable', 'PRIVATE_PROVIDER_MESSAGE', ?, ?)
                """,
                (f"delivery-{suffix}", user_id, f"pref-{suffix}", suffix, f"delivery-key-{suffix}", timestamp, timestamp, timestamp),
            )
            conn.execute(
                """
                INSERT INTO supervision_requests (
                    id, user_id, message, status, risk_level, created_at
                ) VALUES (?, ?, 'PRIVATE_SUPERVISION_TEXT', 'pending', 'low', ?)
                """,
                (f"supervision-{suffix}", user_id, timestamp),
            )
            conn.execute(
                """
                INSERT INTO risk_review_records (
                    id, user_id, source_type, source_id, risk_level, review_status, created_at, updated_at
                ) VALUES (?, ?, 'feedback', ?, 'medium', 'pending', ?, ?)
                """,
                (f"risk-{suffix}", user_id, f"source-{suffix}", timestamp, timestamp),
            )
        conn.execute(
            """
            INSERT INTO relationship_screening_reports (
                id, enrollment_id, user_id, assessment_result_id, status, version,
                report_json, created_at, updated_at
            ) VALUES ('report-assigned', 'enroll-assigned', 'participant-assigned', 'assessment-assigned',
                      'pending_review', 'v1', '{"raw":"PRIVATE_REPORT_TEXT"}', ?, ?)
            """,
            (timestamp, timestamp),
        )
        conn.commit()


def test_research_operations_are_role_scoped_and_redacted(tmp_path):
    app = _fresh_app(tmp_path)
    client = app.test_client()
    researcher_id, researcher_headers = _create_researcher(client)
    _seed_operations(researcher_id)

    assert client.get("/api/research/operations").status_code == 401
    researcher_response = client.get("/api/research/operations", headers=researcher_headers)
    assert researcher_response.status_code == 200
    data = researcher_response.get_json()["data"]
    assert data["scope"] == "assigned_participants"
    assert data["notification_preferences"]["accepted"] == 1
    assert data["notification_deliveries"]["failed"] == 1
    assert data["backlog"] == {"stage_feedback": 1, "supervision": 1, "risk_review": 1, "privacy_requests": 0}
    assert data["privacy_management_available"] is False
    assert data["operations_write_enabled"] is bool(app.config.get("RESEARCH_OPERATIONS_WRITE_ENABLED"))
    assert data["activity_summary"] == {
        "today_diaries": 0, "today_high_risk": 0, "weekly_checkins": 0, "active_goals": 0,
        "enrolled_participants": 1, "total_diaries": 0, "total_checkins": 0, "total_assessments": 0,
        "pending_risk_reviews": 1, "pending_profile_reviews": 0, "pending_feedback_reviews": 0,
    }
    assert data["content_health"]["ok"] is True
    assert data["content_health"]["missing_count"] == 0
    assert data["recent_exports"]["total_count"] == 0
    assert data["recent_exports"]["items"] == []
    serialized = str(data)
    assert "PRIVATE_" not in serialized
    assert "template-private" not in serialized
    assert "'openid':" not in serialized.lower()

    _, parent_headers = _create_staff_user(client, "operations-parent", "parent")
    _, admin_headers = _create_staff_user(client, "operations-admin", "admin")

    assert client.get("/api/research/operations", headers={"X-Admin-Token": "operations-admin-token"}).status_code == 401
    assert client.get("/api/admin/export-history").status_code == 401
    assert client.get("/api/admin/export-history", headers=parent_headers).status_code == 403
    assert client.get("/api/admin/content-health").status_code == 401
    assert client.get("/api/admin/content-health", headers=parent_headers).status_code == 403

    export_res = client.get("/api/admin/export?type=goals&limit=10", headers=admin_headers)
    assert export_res.status_code == 200

    history_res = client.get("/api/admin/export-history", headers=researcher_headers)
    assert history_res.status_code == 200
    history_data = history_res.get_json()["data"]
    assert history_data["total_count"] == 1
    assert history_data["items"][0]["export_type"] == "goals"

    health_res = client.get("/api/admin/content-health", headers=researcher_headers)
    assert health_res.status_code == 200
    assert health_res.get_json()["data"]["ok"] is True

    admin_data = client.get(
        "/api/research/operations",
        headers=admin_headers,
    ).get_json()["data"]
    assert admin_data["scope"] == "all_participants"
    assert admin_data["notification_deliveries"]["failed"] == 2
    assert admin_data["backlog"]["supervision"] == 2
    assert admin_data["recent_exports"]["total_count"] == 1
    assert admin_data["content_health"]["ok"] is True

    # Researcher sees desensitized backlog count only; supervision queue & human_support text stay supervisor/admin-only.
    assert client.get("/api/research/queues?queue=supervision", headers=researcher_headers).status_code == 403
    assert client.get("/api/research/participants/participant-assigned/modules/human_support", headers=researcher_headers).status_code == 403
    assert client.get("/api/research/queues?queue=supervision", headers=admin_headers).status_code == 200
    assert client.get("/api/research/participants/participant-assigned/modules/human_support", headers=admin_headers).status_code == 200
