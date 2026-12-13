import json
import importlib.util
import sys
from pathlib import Path
from conftest import admin_bearer_headers


ROOT = Path(__file__).resolve().parents[2]


def test_task18_opening_matrix_covers_all_governed_content(tmp_path):
    # 运行真实审计逻辑，但不得覆盖仓库中的正式矩阵和文档。
    spec = importlib.util.spec_from_file_location("audit_task18_opening", ROOT / "scripts" / "audit_task18_opening.py")
    audit = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(audit)
    audit.OUTPUT_JSON = tmp_path / "matrix.json"
    audit.OUTPUT_CSV = tmp_path / "matrix.csv"
    audit.OUTPUT_MD = tmp_path / "matrix.md"
    assert audit.main() == 0
    payload = json.loads(audit.OUTPUT_JSON.read_text(encoding="utf-8"))
    rows = payload["rows"]

    assert sum(1 for item in rows if item["kind"] == "量表") == 33
    assert sum(1 for item in rows if item["kind"] == "训练卡") == 86
    assert sum(1 for item in rows if item["kind"] == "课程") == 9
    assert sum(1 for item in rows if item["kind"] == "项目") == 3
    assert sum(1 for item in rows if item["kind"] == "画像模型") == 11
    assert all(item["opening_category"] == "开放" for item in rows if item["kind"] == "课程")
    assert all(item["opening_category"] == "开放" for item in rows if item["kind"] == "项目")
    assert all(item["opening_category"] in {"研究者受控", "继续隐藏"} for item in rows if item["kind"] == "研究分析")


def test_validation_showcase_opens_cards_and_courses_without_changing_review_status(tmp_path, monkeypatch):
    sys.path.insert(0, str(ROOT / "backend"))
    for name in list(sys.modules):
        if name in {"app", "config", "database", "models"} or name.startswith("routes.") or name.startswith("services."):
            sys.modules.pop(name, None)
    monkeypatch.setenv("APP_ENV", "validation")
    monkeypatch.setenv("DATABASE_PATH", str(tmp_path / "safehome-test.sqlite3"))
    monkeypatch.setenv("CONTENT_DIR", str(ROOT / "content"))
    monkeypatch.setenv("DB_PROVIDER", "sqlite")
    monkeypatch.setenv("DATABASE_DATA_WATERMARK", "synthetic_validation_only")
    monkeypatch.setenv("SECRET_KEY", "task18-opening-production-secret")
    monkeypatch.setenv("ADMIN_EXPORT_TOKEN", "task18-opening-admin")
    monkeypatch.setenv("LEGACY_ADMIN_TOKEN_ENABLED", "1")
    app = __import__("app").app
    client = app.test_client()

    assert len(client.get("/api/cards").get_json()["data"]["items"]) == 86
    assert len(client.get("/api/cards/recommend").get_json()["data"]["items"]) > 0
    courses = client.get("/api/courses").get_json()["data"]
    assert len(courses["items"]) == 9
    assert courses["pathways"]
    assert courses["pending_review_count"] == 0
    assert client.get("/api/courses/understand_child_emotion").status_code == 200

    headers = admin_bearer_headers(app)
    assert len(client.get("/api/cards?include_unapproved=true", headers=headers).get_json()["data"]["items"]) == 86
    assert len(client.get("/api/courses?include_unapproved=true", headers=headers).get_json()["data"]["items"]) == 9


def test_production_courses_ignore_showcase_and_require_formal_approval(tmp_path, monkeypatch):
    sys.path.insert(0, str(ROOT / "backend"))
    from flask import Flask
    from routes import courses
    app = Flask(__name__)
    app.config.update(TESTING=True, APP_ENV="production", COMMERCE_ENABLED=False)
    app.register_blueprint(courses.bp)
    approved = {"enabled": True, "review_status": "production_approved"}
    records = [
        {"id": "visible", **approved}, {"id": "off", **approved, "enabled_for_production": False},
        {"id": "level", **approved, "release_level": "L2"},
        {"id": "draft", "enabled": True, "review_status": "draft_requires_psychology_review"},
        {"id": "pilot", "enabled": True, "review_status": "pilot_approved"},
        {"id": "pending", "enabled": True, "review_status": "pending_clinical_review"},
    ]
    payload = {"courses": records, "pathways": [
        {**approved, "nodes": [{"course_ids": [item["id"] for item in records]}]},
    ]}
    monkeypatch.setattr(courses, "_load_courses_payload", lambda: payload)
    monkeypatch.setattr(courses, "require_role", lambda *args: None)
    monkeypatch.setenv("SAFEHOME_ALLOW_CLINICAL_PREVIEW", "1")
    client = app.test_client()
    for query in ("", "?include_unapproved=true"):
        data = client.get("/api/courses" + query, headers={"X-SafeHome-Researcher-Workspace": "1"}).get_json()["data"]
        assert [item["id"] for item in data["items"]] == ["visible"]
        assert data["preview_mode"] is False
        assert data["pathways"][0]["nodes"][0]["course_ids"] == ["visible"]
        assert client.get("/api/courses/visible" + query).status_code == 200
        for course in records[1:]:
            assert client.get("/api/courses/" + course["id"] + query).status_code == 404
