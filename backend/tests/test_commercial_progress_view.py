import importlib
import os
import sys
from pathlib import Path


PROJECT_ROOT = Path(__file__).resolve().parents[2]
BACKEND_ROOT = PROJECT_ROOT / "backend"
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))


def _fresh_app(tmp_path):
    for name in list(sys.modules):
        if name in {"app", "config", "database", "models"} or name.startswith("routes.") or name.startswith("services."):
            sys.modules.pop(name, None)
    os.environ["APP_ENV"] = "development"
    os.environ["DATABASE_PATH"] = str(tmp_path / "safehome-progress.sqlite3")
    os.environ["CONTENT_DIR"] = str(PROJECT_ROOT / "content")
    return importlib.import_module("app").app


def _register(client, username):
    response = client.post(
        "/api/auth/register",
        json={"username": username, "password": "password123", "role": "parent"},
    )
    data = response.get_json()["data"]
    return data["user"]["id"], {"Authorization": f"Bearer {data['token']}"}


def _insert_thermometer(database, user_id, level, created_at):
    with database.get_connection() as conn:
        conn.execute(
            "INSERT INTO emotion_thermometer (id, user_id, intensity_level, created_at, updated_at) "
            "VALUES (?, ?, ?, ?, ?)",
            (database.new_id("thermo"), user_id, level, created_at, created_at),
        )
        conn.commit()


def _insert_diary(database, user_id, scene, intensity, created_at, event_time=None):
    with database.get_connection() as conn:
        conn.execute(
            """
            INSERT INTO emotion_diaries (
                id, user_id, scene, event_description, parent_emotion,
                parent_emotion_intensity, event_time, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                database.new_id("diary"),
                user_id,
                scene,
                "合成记录，仅用于测试。",
                "着急",
                intensity,
                event_time or created_at,
                created_at,
                created_at,
            ),
        )
        conn.commit()


def _insert_checkin(database, user_id, before, after, created_at, completed=1):
    with database.get_connection() as conn:
        conn.execute(
            """
            INSERT INTO checkins (
                id, user_id, card_id, completed, emotion_before, emotion_after, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?)
            """,
            (database.new_id("checkin"), user_id, "three_second_pause", completed, before, after, created_at),
        )
        conn.commit()


def _insert_high_risk_profile(database, user_id, created_at):
    with database.get_connection() as conn:
        conn.execute(
            """
            INSERT INTO student_profiles (
                id, user_id, anonymous_id, scores_json, text_features_json,
                profile_code, profile_name, dimensions_json, recommended_task_ids_json,
                risk_level, requires_review, created_at, updated_at
            ) VALUES (?, ?, ?, '{}', '{}', 'synthetic', '合成画像', '[]', '[]', 'high', 1, ?, ?)
            """,
            (database.new_id("profile"), user_id, f"anon-{user_id}", created_at, created_at),
        )
        conn.commit()


def test_baseline_needs_two_weeks_and_six_records(tmp_path):
    app = _fresh_app(tmp_path)
    client = app.test_client()
    user_id, _ = _register(client, "baseline-empty")
    database = importlib.import_module("database")
    service = importlib.import_module("services.personal_baseline_service")

    empty = service.build_personal_baseline(user_id, today="2026-11-08")
    assert empty == {"available": False, "need_days": 14, "need_records": 6}

    _insert_thermometer(database, user_id, 3, "2026-09-01T04:00:00+00:00")
    for index, day in enumerate(("2026-10-20", "2026-10-25", "2026-11-01", "2026-11-05", "2026-11-07")):
        _insert_thermometer(database, user_id, 4 + index, f"{day}T04:00:00+00:00")

    partial = service.build_personal_baseline(user_id, today="2026-11-08")
    assert partial == {"available": False, "need_days": 0, "need_records": 1}


def test_baseline_returns_median_and_quartiles(tmp_path):
    app = _fresh_app(tmp_path)
    client = app.test_client()
    user_id, _ = _register(client, "baseline-ready")
    database = importlib.import_module("database")
    service = importlib.import_module("services.personal_baseline_service")

    _insert_thermometer(database, user_id, 9, "2026-09-01T04:00:00+00:00")
    for level, day in zip(
        range(1, 8),
        ("2026-10-12", "2026-10-18", "2026-10-22", "2026-10-27", "2026-11-01", "2026-11-05", "2026-11-07"),
    ):
        _insert_thermometer(database, user_id, level, f"{day}T04:00:00+00:00")

    result = service.build_personal_baseline(user_id, today="2026-11-08")

    assert result == {
        "available": True,
        "window_days": 28,
        "record_count": 7,
        "median": 4,
        "q1": 2.5,
        "q3": 5.5,
    }


def test_baseline_endpoint_requires_login_and_returns_shape(tmp_path):
    app = _fresh_app(tmp_path)
    client = app.test_client()
    _, headers = _register(client, "baseline-endpoint")

    assert client.get("/api/insights/baseline").status_code == 401
    response = client.get("/api/insights/baseline", headers=headers)
    assert response.status_code == 200
    assert response.get_json()["data"] == {
        "available": False,
        "need_days": 14,
        "need_records": 6,
    }


def test_weekly_report_adds_practice_pairs_and_top_moments(tmp_path):
    app = _fresh_app(tmp_path)
    client = app.test_client()
    user_id, headers = _register(client, "weekly-detail")
    database = importlib.import_module("database")

    _insert_diary(database, user_id, "作业拖延", 9, "2026-11-03T04:00:00+00:00", "2026-11-03T19:00:00+08:00")
    _insert_diary(database, user_id, "睡前冲突", 4, "2026-11-05T04:00:00+00:00", "2026-11-05T21:00:00+08:00")
    _insert_diary(database, user_id, "作业拖延", 7, "2026-11-07T04:00:00+00:00", "2026-11-07T18:00:00+08:00")
    _insert_checkin(database, user_id, 7, 4, "2026-11-06T04:00:00+00:00")
    _insert_checkin(database, user_id, 8, 6, "2026-11-06T05:00:00+00:00", completed=0)
    for level, day in (("3", "2026-11-02"), ("4", "2026-11-03"), ("7", "2026-11-06"), ("8", "2026-11-07")):
        _insert_thermometer(database, user_id, int(level), f"{day}T04:00:00+00:00")

    response = client.get("/api/weekly-report?week_start=2026-11-02", headers=headers)

    assert response.status_code == 200
    report = response.get_json()["data"]
    assert report["practice_pairs"] == [
        {
            "card_id": "three_second_pause",
            "title": "开口前停三秒",
            "before": 7,
            "after": 4,
            "created_at": "2026-11-06T04:00:00+00:00",
        }
    ]
    assert [item["intensity"] for item in report["top_intensity_moments"]] == [9, 7, 4]
    assert report["top_intensity_moments"][0]["scene"] == "作业拖延"
    assert report["thermometer_trend"]["first_half_median"] == 3.5
    assert report["thermometer_trend"]["second_half_median"] == 7.5
    assert report["thermometer_trend"]["intensity_trend"] == "up"


def test_weekly_report_high_risk_uses_parent_facing_words_and_support_entry(tmp_path):
    app = _fresh_app(tmp_path)
    client = app.test_client()
    user_id, headers = _register(client, "weekly-high-risk")
    database = importlib.import_module("database")

    _insert_high_risk_profile(database, user_id, "2026-11-04T04:00:00+00:00")
    _insert_diary(database, user_id, "睡前冲突", 8, "2026-11-05T04:00:00+00:00")

    response = client.get("/api/weekly-report?week_start=2026-11-02", headers=headers)

    assert response.status_code == 200
    report = response.get_json()["data"]
    suggestion = report["next_week_suggestion"]
    assert "个案" not in suggestion
    assert "自动训练" not in suggestion
    assert "专业机构" in suggestion
    assert report["next_week_support"] == {
        "label": "需要时先找现实帮助",
        "url": "/pages/emergency-guide/index",
    }
