import importlib
import json
import os
import sys
from datetime import datetime, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo


PROJECT_ROOT = Path(__file__).resolve().parents[2]
BACKEND_ROOT = PROJECT_ROOT / "backend"
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

BEIJING = ZoneInfo("Asia/Shanghai")


def _fresh_app(tmp_path):
    for name in list(sys.modules):
        if name in {"app", "config", "database", "models"} or name.startswith("routes.") or name.startswith("services."):
            sys.modules.pop(name, None)
    os.environ["APP_ENV"] = "development"
    os.environ["DATABASE_PATH"] = str(tmp_path / "safehome-deep-report.sqlite3")
    os.environ["CONTENT_DIR"] = str(PROJECT_ROOT / "content")
    os.environ["COMMERCE_ENABLED"] = "0"
    return importlib.import_module("app").app


def _register(client, username):
    response = client.post(
        "/api/auth/register",
        json={"username": username, "password": "password123", "role": "parent"},
    )
    data = response.get_json()["data"]
    return data["user"]["id"], {"Authorization": f"Bearer {data['token']}"}


def _insert_diary(database, user_id, scene, intensity, day, text="合成记录"):
    diary_id = database.new_id("diary")
    with database.get_connection() as conn:
        conn.execute(
            """
            INSERT INTO emotion_diaries (
                id, user_id, scene, event_description, parent_emotion,
                parent_emotion_intensity, event_time, raw_text, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                diary_id,
                user_id,
                scene,
                text,
                "着急",
                intensity,
                f"{day}T19:00:00+08:00",
                text,
                f"{day}T11:00:00+00:00",
                f"{day}T11:00:00+00:00",
            ),
        )
        conn.commit()
    return diary_id


def _insert_checkin(database, user_id, diary_id, before, after, day):
    with database.get_connection() as conn:
        conn.execute(
            """
            INSERT INTO checkins (
                id, user_id, card_id, diary_id, completed, emotion_before, emotion_after, created_at
            ) VALUES (?, ?, 'three_second_pause', ?, 1, ?, ?, ?)
            """,
            (database.new_id("checkin"), user_id, diary_id, before, after, f"{day}T12:00:00+00:00"),
        )
        conn.commit()


def _insert_high_risk_profile(database, user_id, day):
    with database.get_connection() as conn:
        conn.execute(
            """
            INSERT INTO student_profiles (
                id, user_id, anonymous_id, scores_json, text_features_json,
                profile_code, profile_name, dimensions_json, recommended_task_ids_json,
                risk_level, requires_review, created_at, updated_at
            ) VALUES (?, ?, ?, '{}', '{}', 'synthetic', '合成画像', '[]', '[]', 'high', 1, ?, ?)
            """,
            (
                database.new_id("profile"),
                user_id,
                f"anon-{user_id}",
                f"{day}T11:00:00+00:00",
                f"{day}T11:00:00+00:00",
            ),
        )
        conn.commit()


def _eight_diaries(database, user_id, end_day="2026-11-08"):
    end = datetime.fromisoformat(end_day).date()
    diary_ids = []
    levels = [9, 8, 7, 6, 5, 4, 3, 2]
    for index, level in enumerate(levels):
        day = (end - timedelta(days=index)).isoformat()
        scene = "作业拖延" if index < 6 else "睡前冲突"
        diary_ids.append(_insert_diary(database, user_id, scene, level, day, f"第 {index + 1} 天的原句"))
    return diary_ids


def test_deep_report_needs_eight_diaries(tmp_path):
    app = _fresh_app(tmp_path)
    client = app.test_client()
    user_id, _ = _register(client, "deep-few")
    database = importlib.import_module("database")
    service = importlib.import_module("services.deep_report_service")

    for index in range(7):
        day = (datetime.fromisoformat("2026-11-08").date() - timedelta(days=index)).isoformat()
        _insert_diary(database, user_id, "作业拖延", 5, day)

    snapshot = service.build_deep_report(user_id, end_date="2026-11-08")
    assert snapshot["eligibility"] == {"records": 7, "threshold": 8}
    assert snapshot["sections"]["scene_time"]["available"] is False

    day = (datetime.fromisoformat("2026-11-08").date() - timedelta(days=7)).isoformat()
    _insert_diary(database, user_id, "作业拖延", 4, day)
    snapshot = service.build_deep_report(user_id, end_date="2026-11-08")
    assert snapshot["eligibility"]["records"] == 8
    assert snapshot["sections"]["scene_time"]["available"] is True


def test_deep_report_builds_sections_and_plan_seed(tmp_path):
    app = _fresh_app(tmp_path)
    client = app.test_client()
    user_id, _ = _register(client, "deep-full")
    database = importlib.import_module("database")
    service = importlib.import_module("services.deep_report_service")

    diary_ids = _eight_diaries(database, user_id)
    _insert_checkin(database, user_id, diary_ids[0], 7, 4, "2026-11-06")
    _insert_checkin(database, user_id, diary_ids[1], 6, 4, "2026-11-06")
    _insert_checkin(database, user_id, diary_ids[2], 5, 4, "2026-11-07")

    snapshot = service.build_deep_report(user_id, end_date="2026-11-08")

    assert snapshot["sections"]["scene_time"]["available"] is True
    assert snapshot["sections"]["scene_words"]["available"] is True
    assert snapshot["sections"]["scene_cards"]["available"] is True
    item = snapshot["sections"]["scene_cards"]["items"][0]
    assert item["count"] == 3
    assert item["median_drop"] == 2
    assert snapshot["sections"]["own_words"]["available"] is True
    assert snapshot["sections"]["vs_previous"]["available"] is False
    assert snapshot["plan_seed"]["card_ids"] == ["three_second_pause"]


def test_deep_report_high_risk_puts_support_first(tmp_path):
    app = _fresh_app(tmp_path)
    client = app.test_client()
    user_id, _ = _register(client, "deep-risk")
    database = importlib.import_module("database")
    service = importlib.import_module("services.deep_report_service")

    _eight_diaries(database, user_id)
    _insert_high_risk_profile(database, user_id, "2026-11-05")

    snapshot = service.build_deep_report(user_id, end_date="2026-11-08")

    assert snapshot["safety"]["show_support_first"] is True
    assert next(iter(snapshot["sections"])) == "support"
    assert "专业机构" in snapshot["sections"]["support"]["message"]
    assert "购买" not in json.dumps(snapshot, ensure_ascii=False)


def test_deep_report_same_day_returns_one_snapshot(tmp_path):
    app = _fresh_app(tmp_path)
    client = app.test_client()
    user_id, _ = _register(client, "deep-snapshot")
    database = importlib.import_module("database")
    service = importlib.import_module("services.deep_report_service")

    today = datetime.now(BEIJING).date()
    for index in range(8):
        day = (today - timedelta(days=index)).isoformat()
        _insert_diary(database, user_id, "作业拖延", 3 + index % 5, day)

    first = service.generate_or_get_today(user_id)
    second = service.generate_or_get_today(user_id)

    assert first == second
    with database.get_connection() as conn:
        count = conn.execute(
            "SELECT COUNT(*) AS count FROM records WHERE user_id = ? AND module_type = 'deep_report'",
            (user_id,),
        ).fetchone()["count"]
    assert count == 1
    assert service.get_latest(user_id) == first


def test_deep_report_routes_auth_eligibility_and_production_gate(tmp_path):
    app = _fresh_app(tmp_path)
    client = app.test_client()
    user_id, headers = _register(client, "deep-routes")
    database = importlib.import_module("database")

    assert client.get("/api/deep-report/preview").status_code == 401
    preview = client.get("/api/deep-report/preview", headers=headers)
    assert preview.status_code == 200
    assert preview.get_json()["data"]["eligible"] is False

    not_ready = client.post("/api/deep-report", headers=headers, json={})
    assert not_ready.status_code == 409
    assert not_ready.get_json()["error"]["code"] == "not_eligible"

    today = datetime.now(BEIJING).date()
    for index in range(8):
        day = (today - timedelta(days=index)).isoformat()
        _insert_diary(database, user_id, "作业拖延", 5, day)

    app.config["APP_ENV"] = "production"
    app.config["COMMERCE_ENABLED"] = False
    assert client.get("/api/deep-report/preview", headers=headers).status_code == 404

    app.config["COMMERCE_ENABLED"] = True
    assert client.get("/api/deep-report/preview", headers=headers).status_code == 200
    blocked = client.post("/api/deep-report", headers=headers, json={})
    assert blocked.status_code == 403
    assert blocked.get_json()["error"]["code"] == "entitlement_required"
