import importlib
import importlib.util
import json
import os
import sys
from pathlib import Path


PROJECT_ROOT = Path(__file__).resolve().parents[2]
BACKEND_ROOT = PROJECT_ROOT / "backend"
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))


PUBLISHED_MAP = {
    "version": "test-v1",
    "items": [
        {
            "id": "video:v001",
            "type": "video",
            "title": "视频一",
            "status": "published",
            "next": ["card:three_second_pause"],
        },
        {
            "id": "card:three_second_pause",
            "type": "card",
            "title": "开口前停三秒",
            "status": "published",
            "next": ["story:s001"],
        },
        {
            "id": "story:s001",
            "type": "story",
            "title": "故事一",
            "status": "published",
            "next": ["video:v001"],
        },
    ],
}


def _fresh_app(tmp_path):
    for name in list(sys.modules):
        if name in {"app", "config", "database", "models"} or name.startswith("routes.") or name.startswith("services."):
            sys.modules.pop(name, None)
    os.environ["APP_ENV"] = "development"
    os.environ["DATABASE_PATH"] = str(tmp_path / "safehome-content-map.sqlite3")
    os.environ["CONTENT_DIR"] = str(PROJECT_ROOT / "content")
    return importlib.import_module("app").app


def _service():
    return importlib.import_module("services.content_map_service")


def test_content_map_returns_only_published_next_steps(monkeypatch):
    service = _service()
    monkeypatch.setattr(service, "load_content_map", lambda: PUBLISHED_MAP)

    steps = service.get_next_steps("video:v001")
    assert steps == [
        {"id": "card:three_second_pause", "type": "card", "title": "开口前停三秒"}
    ]
    assert service.get_next_steps("video:v001", risk_level="high") == []
    assert service.get_item("video:v001")["title"] == "视频一"

    for bad in ("video", "unknown:v1", "card:"):
        try:
            service.parse_content_id(bad)
        except ValueError:
            continue
        raise AssertionError(f"应当拒绝：{bad}")


def test_content_map_validation_detects_missing_and_cycle(monkeypatch):
    service = _service()
    broken = {
        "version": "test-v1",
        "items": [
            {"id": "video:v001", "type": "video", "title": "V", "status": "draft", "next": ["card:a"]},
            {"id": "card:a", "type": "card", "title": "A", "status": "draft", "next": ["video:v001"]},
            {"id": "story:s1", "type": "story", "title": "S", "status": "draft", "next": ["story:missing"]},
            {"id": "story:s2", "type": "story", "title": "S2", "status": "draft", "next": []},
        ],
    }
    monkeypatch.setattr(service, "load_content_map", lambda: broken)

    problems = service.validate_references()

    assert any("绕圈" in item for item in problems)
    assert any("不存在" in item for item in problems)
    assert any("缺少下一步" in item for item in problems)


def test_content_map_route_is_public_and_handles_risk(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path)
    service = importlib.import_module("services.content_map_service")
    monkeypatch.setattr(service, "load_content_map", lambda: PUBLISHED_MAP)
    client = app.test_client()

    public = client.get("/api/content-map/next-step?id=video:v001")
    assert public.status_code == 200
    assert public.get_json()["data"]["next"][0]["id"] == "card:three_second_pause"

    high = client.get("/api/content-map/next-step?id=video:v001&risk_level=high")
    assert high.status_code == 200
    assert high.get_json()["data"]["next"] == []

    assert client.get("/api/content-map/next-step?id=video:missing").status_code == 404
    assert client.get("/api/content-map/next-step?id=unknown:v1").status_code == 400
    assert client.get("/api/content-map/next-step").status_code == 400


def test_build_content_map_only_adds_new_ids():
    path = BACKEND_ROOT / "scripts" / "build_content_map.py"
    spec = importlib.util.spec_from_file_location("build_content_map_for_test", path)
    module = importlib.util.module_from_spec(spec)
    assert spec.loader is not None
    spec.loader.exec_module(module)

    existing = {
        "items": [
            {"id": "video:v001", "type": "video", "title": "旧标题", "status": "draft", "next": ["card:a"]}
        ]
    }
    rows = [
        {"id": "video:v001", "title": "新标题", "step": "1", "next": "card:a"},
        {
            "id": "story:s001",
            "title": "新故事",
            "step": "2",
            "scenes": "作业拖延",
            "source_type": "literature",
            "access": "free",
            "next": "video:v001",
        },
    ]

    payload, problems = module.merge_rows(existing, rows)

    assert problems == []
    by_id = {item["id"]: item for item in payload["items"]}
    assert by_id["video:v001"]["title"] == "旧标题"  # 已有条目不被覆盖
    assert by_id["story:s001"]["step"] == 2
    assert by_id["story:s001"]["scenes"] == ["作业拖延"]


def test_diary_scene_fallback_and_parent_report_course_id():
    feedback = importlib.import_module("routes.feedback")
    fallback = feedback._match_diary_training_rules(
        {"risk_level": "low", "tags": [], "emotion_overview": {"scene": "作业拖延"}}
    )
    assert fallback and fallback[0]["trigger_condition"]["scene"] == "作业拖延"
    assert "three_second_pause" in fallback[0]["recommended_card_ids"]
    assert feedback._match_diary_training_rules(
        {"risk_level": "high", "tags": [], "emotion_overview": {"scene": "作业拖延"}}
    ) == []

    parent = importlib.import_module("services.parent_assessment_service")
    report = parent.build_parent_report("gentle_support", {"scales": {}}, {}, {})
    assert report["course_id"] == "understand_child_emotion"
    assert report["course_label"] == "微课 3：高质量回应"
    assert report["course"] == report["course_label"]

    course_ids = {
        course["id"] for course in json.loads((PROJECT_ROOT / "content" / "courses.json").read_text(encoding="utf-8"))["courses"]
    }
    assert report["course_id"] in course_ids
