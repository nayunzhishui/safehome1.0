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
    monkeypatch.setenv("DB_PROVIDER", "sqlite")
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
    lookup = client.get("/api/research/participants", query_string={"q": detail["participant"]["anonymous_id"].upper()},
                        headers=_admin_headers(app)[1])
    assert [row["user_id"] for row in lookup.get_json()["data"]["items"]] == [user_id]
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


def test_dossier_search_and_full_day_timeline_windows(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path, monkeypatch)
    from database import get_connection
    from services import research_participant_service as dossier

    def cards(filename, *, conn):
        assert conn is db and filename == "training_cards.json"
        return {"cards": [{"id": "K-01", "title": "内部标题", "user_facing_title": "照顾自己"}]}

    monkeypatch.setattr(dossier, "load_content_json", cards)
    with app.app_context(), get_connection() as db:
        day = "2026-12-01"
        end = day + "T23:59:59.999999+00:00"
        db.execute(
            """INSERT INTO users (id, nickname, anonymous_id, created_at, updated_at)
               VALUES ('subject', '合成', 'anon_History', ?, ?)""", (day, day),
        )
        resolve = dossier.resolve_anonymous_search_user_ids
        assert resolve(db, " ANON_history ") == ["subject"]
        assert resolve(db, dossier.anonymous_id("subject").upper()) == ["subject"]
        assert resolve(db, "anon_%") == resolve(db, "subject") == []
        db.executemany(
            """INSERT INTO messages (id, user_id, message_type, title, body, created_at)
               VALUES (?, ?, 'fixture', '私密消息标题', '私密正文', ?)""",
            [(f"m{i:04}", "subject", end) for i in range(505)]
            + [("later", "subject", "2026-12-02T00:00:00"), ("foreign", "other", end)],
        )
        db.execute(
            """INSERT INTO checkins (id, user_id, card_id, completed, reflection, created_at)
               VALUES ('z', 'subject', 'K-01', 1, '私密反思', ?)""", (end,),
        )

        def page(module, number=1, **filters):
            return dossier.list_module(db, "subject", module, page=number, page_size=10,
                                       date_from=day, date_to=day, **filters)

        assert page("training")["items"][0]["card_title"] == "照顾自己"
        assert page("messages")["total"] == 505
        first = page("timeline")
        assert first["total"] == 506 and first["has_more"]
        assert "照顾自己" in first["items"][0]["summary"]
        assert all(item["summary"] for item in first["items"])
        assert "私密" not in json.dumps(first, ensure_ascii=False)
        tail = page("timeline", 51)
        assert tail["total"] == 506 and not tail["has_more"]
        assert [item["id"] for item in tail["items"]] == [f"m{i:04}" for i in range(5, -1, -1)]
        assert page("timeline", 51, item_type="messages")["count"] == 5
        assert page("timeline", 52)["items"] == []
