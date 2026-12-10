import importlib
import json
import sys
from pathlib import Path


PROJECT_ROOT = Path(__file__).resolve().parents[2]
BACKEND_ROOT = PROJECT_ROOT / "backend"


def _fresh_app(tmp_path, monkeypatch):
    sys.path.insert(0, str(BACKEND_ROOT))
    for name in list(sys.modules):
        if name in {"app", "config", "database", "models"} or name.startswith("routes.") or name.startswith("services."):
            sys.modules.pop(name, None)
    monkeypatch.setenv("APP_ENV", "development")
    monkeypatch.setenv("DATABASE_PATH", str(tmp_path / "safehome-test.sqlite3"))
    monkeypatch.setenv("CONTENT_DIR", str(PROJECT_ROOT / "content"))
    return importlib.import_module("app").create_app(config_overrides={"DEPLOYMENT_CHANNEL": "internal_admin"})


def _admin_headers(app, username: str = "admin-test"):
    import database
    from routes.auth_utils import generate_auth_token

    uid = f"u-{username}"
    with app.app_context():
        with database.get_connection() as conn:
            now = database.now_iso()
            conn.execute(
                """
                INSERT OR REPLACE INTO users (
                    id, username, role, nickname, status, must_change_password, auth_epoch, created_at, updated_at
                ) VALUES (?, ?, 'admin', ?, 'active', 0, 1, ?, ?)
                """,
                (uid, username, username, now, now),
            )
            conn.commit()
        token = generate_auth_token({"id": uid, "role": "admin", "auth_epoch": 1})
    return uid, {"Authorization": f"Bearer {token}"}


def _wechat_login(client, code):
    response = client.post("/api/auth/wechat-login", json={"code": code, "nickname": code})
    assert response.status_code == 200
    data = response.get_json()["data"]
    return data["user"]["id"], data["token"]


def test_research_workspace_lists_and_reads_multi_module_participant(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path, monkeypatch)
    client = app.test_client()
    user_id, token = _wechat_login(client, "research-matrix-user")
    diary = client.post(
        "/api/diaries",
        headers={"Authorization": f"Bearer {token}"},
        json={
            "scene": "亲子沟通",
            "event_description": "我先停下来听完，再说自己的担心。",
            "parent_emotion": "着急",
        },
    )
    assert diary.status_code == 201
    program = client.post(
        "/api/programs/self_compassion_exam_anxiety/entries",
        headers={"Authorization": f"Bearer {token}"},
        json={"session_no": 1, "reflection": "我愿意先完成一个小步骤。", "recommendation_source": "user_choice"},
    )
    assert program.status_code == 201

    matrix = client.get(f"/api/research/participants?q={user_id}", headers=_admin_headers(app)[1])
    assert matrix.status_code == 200
    data = matrix.get_json()["data"]
    assert data["count"] == 1
    assert data["items"][0]["user_id"] == user_id
    assert data["items"][0]["diary_count"] == 1
    assert data["items"][0]["program_count"] == 1

    dossier = client.get(f"/api/research/participants/{user_id}", headers=_admin_headers(app)[1])
    assert dossier.status_code == 200
    detail = dossier.get_json()["data"]
    assert detail["participant"]["user_id"] == user_id
    assert detail["participant"]["anonymous_id"].startswith("anon_")
    assert next(item for item in detail["modules"] if item["key"] == "diaries")["count"] == 1
    assert "contact" not in detail["participant"]

    diaries = client.get(f"/api/research/participants/{user_id}/modules/diaries?page=1&page_size=10", headers=_admin_headers(app)[1])
    assert diaries.status_code == 200
    assert diaries.get_json()["data"]["items"][0]["event_description"]

    projects = client.get(f"/api/research/participants/{user_id}/modules/project_tests?page=1&page_size=10", headers=_admin_headers(app)[1])
    assert projects.status_code == 200
    assert projects.get_json()["data"]["items"][0]["reflection"]
    assert "原始填写" in detail["boundary_notice"]


def test_research_workspace_requires_research_role(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path, monkeypatch)
    client = app.test_client()
    assert client.get("/api/research/participants").status_code == 401


def test_researcher_dossier_exposes_participant_exploratory_analysis(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path, monkeypatch)
    client = app.test_client()
    user_id, token = _wechat_login(client, "research-participant-analysis")
    for index, (scene, emotion) in enumerate(
        [
            ("亲子沟通", "着急"),
            ("亲子沟通", "着急"),
            ("作业拖延", "担心"),
            ("作业拖延", "担心"),
            ("亲子沟通", "担心"),
        ]
    ):
        response = client.post(
            "/api/diaries",
            headers={"Authorization": f"Bearer {token}"},
            json={"scene": scene, "event_description": f"记录{index}", "parent_emotion": emotion},
        )
        assert response.status_code == 201

    dossier = client.get(f"/api/research/participants/{user_id}", headers=_admin_headers(app)[1])
    assert dossier.status_code == 200
    analysis_tab = next(
        item for item in dossier.get_json()["data"]["modules"] if item["key"] == "exploratory_analysis"
    )
    assert analysis_tab["label"] == "情绪与互动线索"
    assert analysis_tab["count"] == 1

    module = client.get(
        f"/api/research/participants/{user_id}/modules/exploratory_analysis",
        headers=_admin_headers(app)[1],
    )
    assert module.status_code == 200
    data = module.get_json()["data"]
    assert data["items"][0]["availability"] == "available"
    assert data["items"][0]["raw_text_included"] is False
    assert data["items"][0]["other_participant_data_included"] is False


def test_miniprogram_physically_excludes_researcher_dashboard_and_web_owns_analysis_views():
    assert not (PROJECT_ROOT / "apps/miniprogram/pages/researcher-dashboard").exists()
    app_json = json.loads((PROJECT_ROOT / "apps/miniprogram/app.json").read_text(encoding="utf-8"))
    assert "pages/researcher-dashboard/index" not in app_json["pages"]

    offline_page = (PROJECT_ROOT / "apps/web/src/pages/OfflineBenchmarkWorkbench.tsx").read_text(encoding="utf-8")
    online_page = (PROJECT_ROOT / "apps/web/src/pages/ResearchAnalysisWorkbench.tsx").read_text(encoding="utf-8")
    assert "群体描述网络分析" in offline_page
    assert "可用分析管线" in online_page

    registry = json.loads((PROJECT_ROOT / "content/researcher_capability_registry.json").read_text(encoding="utf-8"))
    analysis_capability = next(item for item in registry["capabilities"] if item["id"] == "research.analysis.read")
    assert "GET /api/research/benchmarks/runs" in analysis_capability["operations"]
