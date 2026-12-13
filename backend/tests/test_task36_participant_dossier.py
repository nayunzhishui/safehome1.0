import importlib
import sys
from pathlib import Path


PROJECT_ROOT = Path(__file__).resolve().parents[2]
BACKEND_ROOT = PROJECT_ROOT / "backend"
from conftest import admin_bearer_headers
ADMIN_HEADERS: dict[str, str] = {}


def _fresh_app(tmp_path, monkeypatch):
    sys.path.insert(0, str(BACKEND_ROOT))
    for name in list(sys.modules):
        if name in {"app", "config", "database", "models"} or name.startswith("routes.") or name.startswith("services."):
            sys.modules.pop(name, None)
    monkeypatch.setenv("APP_ENV", "development")
    monkeypatch.setenv("DATABASE_PATH", str(tmp_path / "safehome-test.sqlite3"))
    monkeypatch.setenv("CONTENT_DIR", str(PROJECT_ROOT / "content"))
    app = importlib.import_module("app").create_app({"DEPLOYMENT_CHANNEL": "internal_admin"})
    ADMIN_HEADERS.clear()
    ADMIN_HEADERS.update(admin_bearer_headers(app))
    return app


def _login(client, code):
    data = client.post("/api/auth/wechat-login", json={"code": code, "nickname": "很长的参与者昵称用于检查布局"}).get_json()["data"]
    return data["user"]["id"], {"Authorization": f"Bearer {data['token']}"}


def test_lazy_dossier_paginates_filters_and_audits_sensitive_modules(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path, monkeypatch)
    client = app.test_client()
    user_id, headers = _login(client, "task36-f05-user")
    for index in range(3):
        assert client.post("/api/diaries", headers=headers, json={
            "scene": "沟通" if index < 2 else "学习",
            "event_description": f"第{index + 1}条较长但可按需读取的记录",
            "parent_emotion": "担心",
        }).status_code == 201

    summary = client.get(f"/api/research/participants/{user_id}", headers=ADMIN_HEADERS)
    assert summary.status_code == 200
    payload = summary.get_json()["data"]
    assert isinstance(payload["modules"], list)
    assert "event_description" not in str(payload)
    assert payload["participant"]["anonymous_id"].startswith("anon_")

    first = client.get(f"/api/research/participants/{user_id}/modules/diaries?page=1&page_size=2&type=%E6%B2%9F%E9%80%9A", headers=ADMIN_HEADERS)
    assert first.status_code == 200
    page = first.get_json()["data"]
    assert page["count"] == 2
    assert page["total"] == 2
    assert page["has_more"] is False
    assert page["timezone"] == "Asia/Shanghai"
    assert all(item["scene"] == "沟通" for item in page["items"])

    assert client.get(f"/api/research/participants/{user_id}/modules/unknown", headers=ADMIN_HEADERS).status_code == 400
    assert client.get(f"/api/research/participants/{user_id}/modules/diaries?page=0", headers=ADMIN_HEADERS).status_code == 400
    assert client.get("/api/research/participants/not-authorized/modules/diaries", headers=ADMIN_HEADERS).status_code == 404

    with app.app_context():
        database = importlib.import_module("database")
        with database.get_connection() as conn:
            audit = conn.execute("SELECT metadata_json FROM audit_logs WHERE action = 'research_participant_sensitive_module_viewed' ORDER BY created_at DESC LIMIT 1").fetchone()
            assert audit is not None
            assert "event_description" not in audit["metadata_json"]


def test_deleted_participant_and_revoked_consent_are_not_readable(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path, monkeypatch)
    client = app.test_client()
    user_id, _headers = _login(client, "task36-f05-withdrawn")
    database = importlib.import_module("database")
    with app.app_context():
        with database.get_connection() as conn:
            conn.execute("UPDATE users SET status = 'deleted' WHERE id = ?", (user_id,))
            conn.commit()
    assert client.get(f"/api/research/participants/{user_id}", headers=ADMIN_HEADERS).status_code == 404
    assert client.get(f"/api/research/participants/{user_id}/modules/timeline", headers=ADMIN_HEADERS).status_code == 404


def test_human_support_module_restricted_to_supervisor_and_admin(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path, monkeypatch)
    client = app.test_client()
    user_id, user_headers = _login(client, "task36-human-support-user")
    researcher_id, researcher_headers = _login(client, "task36-human-support-researcher")
    supervisor_id, supervisor_headers = _login(client, "task36-human-support-supervisor")

    assert client.post("/api/diaries", headers=user_headers, json={
        "scene": "沟通", "event_description": "普通研究日记", "parent_emotion": "担心",
    }).status_code == 201

    database = importlib.import_module("database")
    with app.app_context(), database.get_connection() as conn:
        now = database.now_iso()
        conn.execute("UPDATE users SET role = 'researcher' WHERE id = ?", (researcher_id,))
        conn.execute("UPDATE users SET role = 'supervisor' WHERE id = ?", (supervisor_id,))
        conn.execute(
            """INSERT INTO relationship_pilot_enrollments
               (id, user_id, assessment_result_id, worksheet_id, dimensions_json, radar_features_json,
                profile_json, consent_scope, assigned_researcher_id, status, review_status, created_at, updated_at)
               VALUES ('en-hs', ?, 'ar-hs', 'student_profile_v1', '[]', '[]', '{}',
                       'pilot', ?, 'enrolled', 'pending_review', ?, ?)""",
            (user_id, researcher_id, now, now),
        )
        for assign_id, actor_id, role in (("as-hs-r", researcher_id, "researcher"), ("as-hs-s", supervisor_id, "supervisor")):
            conn.execute(
                """INSERT INTO research_scope_assignments
                   (id, enrollment_id, actor_id, assignment_role, status, assigned_by, created_at, updated_at)
                   VALUES (?, 'en-hs', ?, ?, 'active', 'admin-test', ?, ?)""",
                (assign_id, actor_id, role, now, now),
            )
        conn.execute(
            """INSERT INTO supervision_requests
               (id, user_id, message, risk_level, status, supervisor_reply, created_at)
               VALUES ('sup-hs-1', ?, 'SENSITIVE-SUPERVISION-BODY', 'medium', 'replied', 'SENSITIVE-REPLY', ?)""",
            (user_id, now),
        )
        conn.commit()

    # Researcher can still view summary counts, diaries, and desensitized timeline, but NOT human_support details.
    summary = client.get(f"/api/research/participants/{user_id}", headers=researcher_headers)
    assert summary.status_code == 200
    assert "SENSITIVE-SUPERVISION-BODY" not in summary.get_data(as_text=True)
    assert client.get(f"/api/research/participants/{user_id}/modules/diaries", headers=researcher_headers).status_code == 200
    timeline = client.get(f"/api/research/participants/{user_id}/modules/timeline", headers=researcher_headers)
    assert timeline.status_code == 200
    assert "SENSITIVE-SUPERVISION-BODY" not in timeline.get_data(as_text=True)

    denied = client.get(f"/api/research/participants/{user_id}/modules/human_support", headers=researcher_headers)
    assert denied.status_code == 403 and denied.get_json()["error"]["code"] == "forbidden"
    denied_showcase = client.get(
        f"/api/research/participants/{user_id}/modules/human_support",
        headers={**researcher_headers, "X-SafeHome-Researcher-Workspace": "1"},
    )
    assert denied_showcase.status_code == 403

    # Supervisor and admin can view human_support details.
    for staff_headers in (supervisor_headers, ADMIN_HEADERS):
        allowed = client.get(f"/api/research/participants/{user_id}/modules/human_support", headers=staff_headers)
        assert allowed.status_code == 200
        assert allowed.get_json()["data"]["items"][0]["message"] == "SENSITIVE-SUPERVISION-BODY"


def test_web_shared_and_miniprogram_use_the_same_lazy_module_contract():
    shared = (PROJECT_ROOT / "shared" / "types" / "api.ts").read_text(encoding="utf-8")
    web_api = (PROJECT_ROOT / "apps" / "web" / "src" / "services" / "safehomeApi.ts").read_text(encoding="utf-8")
    web_page = (PROJECT_ROOT / "apps" / "web" / "src" / "pages" / "ResearchDashboard.tsx").read_text(encoding="utf-8")
    dossier_component = (PROJECT_ROOT / "apps" / "web" / "src" / "components" / "admin" / "ResearchParticipantDossier.tsx").read_text(encoding="utf-8")

    for module_key in ("assessments", "measurements", "diaries", "training", "stage_reports", "relationship_pilot", "project_tests", "messages", "human_support", "timeline"):
        assert f'"{module_key}"' in shared
    assert "getResearchParticipantModule" in web_api
    assert "ResearchParticipantDossier" in web_page
    assert "getResearchParticipantModule" in dossier_component
    assert not (PROJECT_ROOT / "apps" / "miniprogram" / "pages" / "researcher-dashboard").exists()
