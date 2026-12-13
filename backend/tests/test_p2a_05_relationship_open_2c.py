# Author: Antigravity | Date: 2026-12-13 | Tool created by Antigravity
"""Verify relationship exploration & growth dashboard open to all authenticated users on public_2c."""

from __future__ import annotations

import importlib
import json
import sys
from pathlib import Path

import pytest


ROOT = Path(__file__).resolve().parents[2]
BACKEND = ROOT / "backend"
MP = ROOT / "apps" / "miniprogram"


@pytest.fixture
def rel_apps(tmp_path, monkeypatch):
    monkeypatch.syspath_prepend(str(BACKEND))
    for name in list(sys.modules):
        if name in {"app", "config", "database", "models"} or name.startswith(("routes.", "services.")):
            sys.modules.pop(name, None)
    db_path = tmp_path / "rel-open-2c.sqlite3"
    for key, value in {
        "APP_ENV": "development",
        "DB_PROVIDER": "sqlite",
        "DATABASE_PATH": str(db_path),
        "DATABASE_DATA_WATERMARK": "local_fake_only",
        "CONTENT_DIR": str(ROOT / "content"),
        "DEPLOYMENT_CHANNEL": "public_2c",
        "REDIS_ENABLED": "0",
        "SAFETY_SCHEDULER_ENABLED": "0",
        "HUMAN_REVIEW_QUEUE_ENABLED": "0",
        "DUTY_SUPERVISOR_ROSTER_CONFIGURED": "0",
        "SIGNED_EMERGENCY_PROTOCOL_ID": "",
    }.items():
        monkeypatch.setenv(key, value)

    app_mod = importlib.import_module("app")
    database = importlib.import_module("database")
    auth_utils = importlib.import_module("routes.auth_utils")

    public_app = app_mod.create_app({
        "TESTING": True,
        "DEPLOYMENT_CHANNEL": "public_2c",
        "DATABASE_PATH": str(db_path),
        "CONTENT_DIR": ROOT / "content",
        "LEGACY_ADMIN_TOKEN_ENABLED": False,
        "MINOR_SAFEGUARDS_ENFORCED": False,
    })
    internal_app = app_mod.create_app(
        {
            "TESTING": True,
            "DEPLOYMENT_CHANNEL": "internal_admin",
            "DATABASE_PATH": str(db_path),
            "CONTENT_DIR": ROOT / "content",
            "LEGACY_ADMIN_TOKEN_ENABLED": False,
            "MINOR_SAFEGUARDS_ENFORCED": False,
        },
        init_database=False,
    )

    headers = {}
    ts = database.now_iso()
    with public_app.app_context(), database.get_connection() as conn:
        for uid, role in (
            ("rel-parent-1", "parent"),
            ("rel-student-1", "student"),
            ("rel-researcher-1", "researcher"),
            ("rel-admin-1", "admin"),
        ):
            conn.execute(
                """
                INSERT INTO users (id, nickname, role, status, auth_epoch, created_at, updated_at)
                VALUES (?, ?, ?, 'active', 1, ?, ?)
                """,
                (uid, uid, role, ts, ts),
            )
            token = auth_utils.generate_auth_token({"id": uid, "role": role, "auth_epoch": 1})
            headers[uid] = {"Authorization": f"Bearer {token}"}
        conn.commit()

    return public_app, internal_app, database, headers


def test_public_2c_relationship_growth_and_enrollments_open_to_all_roles(rel_apps):
    public_app, internal_app, database, headers = rel_apps
    client = public_app.test_client()

    # Unauthenticated blocked cleanly
    assert client.get("/api/relationship-pilot/growth").status_code == 401
    assert client.get("/api/relationship-pilot/enrollments").status_code == 401

    # Seed one enrollment for student to prove cross-user isolation on public_2c
    with public_app.app_context(), database.get_connection() as conn:
        conn.execute(
            """
            INSERT INTO relationship_pilot_enrollments (
                id, user_id, assessment_result_id, worksheet_id, profile_model_id,
                profile_cluster_id, dimensions_json, radar_features_json, profile_json,
                consent_scope, status, review_status, created_at, updated_at
            ) VALUES (
                'enroll-stu-1', 'rel-student-1', 'ar-stu-1', 'regulatory_focus_relationship_18',
                'model-1', 'cluster-1', '[]', '[]', '{}', 'relationship_pilot_stage2_v1',
                'enrolled', 'pending', ?, ?
            )
            """,
            (database.now_iso(), database.now_iso()),
        )
        conn.commit()

    # Parent, student, researcher, and admin can all open their own growth dashboard on public_2c
    for uid in ("rel-parent-1", "rel-student-1", "rel-researcher-1", "rel-admin-1"):
        growth_resp = client.get("/api/relationship-pilot/growth", headers=headers[uid])
        assert growth_resp.status_code == 200, (uid, growth_resp.get_json())
        enroll_resp = client.get("/api/relationship-pilot/enrollments", headers=headers[uid])
        assert enroll_resp.status_code == 200, (uid, enroll_resp.get_json())

    # Cross-user isolation on public_2c: researcher/admin cannot query student's growth or enrollment
    cross_growth = client.get(
        "/api/relationship-pilot/growth?user_id=rel-student-1",
        headers=headers["rel-admin-1"],
    )
    assert cross_growth.status_code == 200
    assert cross_growth.get_json()["data"].get("latest_enrollment_id") != "enroll-stu-1"
    assert (
        client.get("/api/relationship-pilot/enrollments/enroll-stu-1", headers=headers["rel-admin-1"]).status_code
        == 404
    )
    assert (
        client.get("/api/relationship-pilot/enrollments", headers=headers["rel-admin-1"]).get_json()["data"]["items"]
        == []
    )

    # Parent is no longer rejected with 403 student-only error on enrollment (gets 409 assessment_required instead)
    parent_enroll = client.post(
        "/api/relationship-pilot/enrollments",
        headers=headers["rel-parent-1"],
        json={"research_consent": True},
    )
    assert parent_enroll.status_code == 409
    assert parent_enroll.get_json()["error"]["code"] == "assessment_required"

    # Researcher/admin-only management endpoints remain unmounted on public_2c
    # (PATCH /reports/<id> returns 405 because participant GET /reports/<id> is mounted;
    # all other researcher paths return 404).
    for method, path, expected_status in (
        ("get", "/api/relationship-pilot/researcher/dashboard", 404),
        ("post", "/api/relationship-pilot/enrollments/enroll-stu-1/report", 404),
        ("post", "/api/relationship-pilot/enrollments/enroll-stu-1/notes", 404),
        ("post", "/api/relationship-pilot/enrollments/enroll-stu-1/narrative", 404),
        ("post", "/api/relationship-pilot/reports/rep-1/confirm", 404),
        ("patch", "/api/relationship-pilot/reports/rep-1", 405),
        ("post", "/api/relationship-pilot/reports/rep-1/send", 404),
        ("post", "/api/relationship-pilot/narratives/nar-1/confirm", 404),
    ):
        resp = getattr(client, method)(path, headers=headers["rel-admin-1"], json={})
        assert resp.status_code == expected_status, (method, path, resp.status_code)

    # internal_admin still serves researcher dashboard
    internal_dash = internal_app.test_client().get(
        "/api/relationship-pilot/researcher/dashboard",
        headers=headers["rel-admin-1"],
    )
    assert internal_dash.status_code == 200, internal_dash.get_json()


def test_miniprogram_relationship_pages_allow_all_authenticated_roles():
    pilot_pages = (
        "relationship-pilot",
        "relationship-growth",
        "relationship-report",
        "relationship-task",
        "relationship-narrative",
    )
    for page in pilot_pages:
        source = (MP / "subpackages" / "pilot" / "pages" / page / "index.js").read_text(encoding="utf-8")
        assert '"parent"' in source and '"student"' in source, f"{page} must allow parent and student"
        assert 'user.role !== "student"' not in source, f"{page} still blocks non-student roles"
    pilot_js = (MP / "subpackages" / "pilot" / "pages" / "relationship-pilot" / "index.js").read_text(encoding="utf-8")
    assert "audience_class=student" not in pilot_js
