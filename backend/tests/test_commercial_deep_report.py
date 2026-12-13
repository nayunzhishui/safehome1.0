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

    for index in range(2):
        day = (datetime.fromisoformat("2026-11-08").date() - timedelta(days=index)).isoformat()
        _insert_diary(database, user_id, "作业拖延", 5, day)

    snapshot = service.build_deep_report(user_id, end_date="2026-11-08")
    assert snapshot["eligibility"]["records"] == 2
    assert snapshot["eligibility"]["threshold"] == 3
    assert snapshot["eligibility"]["unlock_stage"] == "locked"
    assert snapshot["sections"]["scene_time"]["available"] is False

    day = (datetime.fromisoformat("2026-11-08").date() - timedelta(days=2)).isoformat()
    _insert_diary(database, user_id, "作业拖延", 4, day)
    snapshot = service.build_deep_report(user_id, end_date="2026-11-08")
    assert snapshot["eligibility"]["records"] == 3
    assert snapshot["eligibility"]["unlock_stage"] == "initial_preview"
    assert snapshot["sections"]["scene_time"]["available"] is True

    for index in range(3, 7):
        day = (datetime.fromisoformat("2026-11-08").date() - timedelta(days=index)).isoformat()
        _insert_diary(database, user_id, "作业拖延", 5, day)
    deepened = service.build_deep_report(user_id, end_date="2026-11-08")
    assert deepened["eligibility"]["records"] == 7
    assert deepened["eligibility"]["unlock_stage"] == "deepened"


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
    free_preview = client.get("/api/deep-report/preview", headers=headers)
    assert free_preview.status_code == 200
    assert free_preview.get_json()["data"]["commerce_enabled"] is False
    assert free_preview.get_json()["data"]["eligible"] is True
    free_gen = client.post("/api/deep-report", headers=headers, json={})
    assert free_gen.status_code == 200
    assert free_gen.get_json()["data"]["eligibility"]["records"] == 8
    free_latest = client.get("/api/deep-report/latest", headers=headers)
    assert free_latest.status_code == 200
    assert free_latest.get_json()["data"]["eligibility"]["records"] == 8

    app.config["COMMERCE_ENABLED"] = True
    assert client.get("/api/deep-report/preview", headers=headers).status_code == 200
    blocked = client.post("/api/deep-report", headers=headers, json={})
    assert blocked.status_code == 403
    assert blocked.get_json()["error"]["code"] == "entitlement_required"
    blocked_latest = client.get("/api/deep-report/latest", headers=headers)
    assert blocked_latest.status_code == 403
    assert blocked_latest.get_json()["error"]["code"] == "entitlement_required"


def test_deep_report_worksheet_compare_skips_incomparable_and_checks_feedback_risk(tmp_path):
    app = _fresh_app(tmp_path)
    client = app.test_client()
    user_id, _ = _register(client, "deep-compare-and-feedback-risk")
    database = importlib.import_module("database")
    service = importlib.import_module("services.deep_report_service")

    _eight_diaries(database, user_id)

    scale = json.dumps({"ranges": [{"min": 0, "max": 30}]})
    scores = json.dumps({"dimensions": [{"key": "d1", "label": "维度一", "score": 10}]})
    with database.get_connection() as conn:
        # 第一份问卷版本不同（不可比）
        conn.execute(
            """
            INSERT INTO assessment_results (
                id, user_id, worksheet_id, worksheet_title, answers_json,
                raw_scale_json, scores_json, total_score, worksheet_version, scoring_version, created_at
            ) VALUES (?, ?, 'ws_one', '问卷一', '{}', ?, ?, 10, 'v1', 's1', '2026-10-10T04:00:00+00:00')
            """,
            (database.new_id("assess"), user_id, scale, scores),
        )
        conn.execute(
            """
            INSERT INTO assessment_results (
                id, user_id, worksheet_id, worksheet_title, answers_json,
                raw_scale_json, scores_json, total_score, worksheet_version, scoring_version, created_at
            ) VALUES (?, ?, 'ws_one', '问卷一', '{}', ?, ?, 14, 'v2', 's1', '2026-11-01T04:00:00+00:00')
            """,
            (database.new_id("assess"), user_id, scale, scores),
        )
        # 第二份问卷版本一致、间隔 >= 14 天（可比）
        conn.execute(
            """
            INSERT INTO assessment_results (
                id, user_id, worksheet_id, worksheet_title, answers_json,
                raw_scale_json, scores_json, total_score, worksheet_version, scoring_version, created_at
            ) VALUES (?, ?, 'ws_two', '问卷二', '{}', ?, ?, 18, 'v1', 's1', '2026-10-12T04:00:00+00:00')
            """,
            (database.new_id("assess"), user_id, scale, scores),
        )
        conn.execute(
            """
            INSERT INTO assessment_results (
                id, user_id, worksheet_id, worksheet_title, answers_json,
                raw_scale_json, scores_json, total_score, worksheet_version, scoring_version, created_at
            ) VALUES (?, ?, 'ws_two', '问卷二', '{}', ?, ?, 12, 'v1', 's1', '2026-11-02T04:00:00+00:00')
            """,
            (database.new_id("assess"), user_id, scale, scores),
        )
        # 没有 student_profiles，但在 feedback_results 中有一条近 30 天 high risk
        conn.execute(
            """
            INSERT INTO feedback_results (
                id, user_id, tags_json, supportive_feedback, recommended_card_ids_json,
                risk_level, created_at
            ) VALUES (?, ?, '[]', '支持提示', '[]', 'high', '2026-11-05T04:00:00+00:00')
            """,
            (database.new_id("feedback"), user_id),
        )
        conn.commit()

    snapshot = service.build_deep_report(user_id, end_date="2026-11-08")
    compare = snapshot["sections"]["worksheet_compare"]
    assert compare["available"] is True
    assert compare["worksheet_id"] == "ws_two"
    assert compare["score_delta"] == -6.0
    assert snapshot["safety"]["show_support_first"] is True
    assert next(iter(snapshot["sections"])) == "support"


def test_deep_report_latest_null_preview_support_first_and_completed_checkins(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path)
    client = app.test_client()
    user_id, headers = _register(client, "deep-null-latest")
    database = importlib.import_module("database")
    service = importlib.import_module("services.deep_report_service")

    latest_empty = client.get("/api/deep-report/latest", headers=headers)
    assert latest_empty.status_code == 200
    assert latest_empty.get_json()["data"] is None

    preview_before = client.get("/api/deep-report/preview", headers=headers)
    assert preview_before.status_code == 200
    assert preview_before.get_json()["data"]["show_support_first"] is False

    today = datetime.now(BEIJING).date()
    for index in range(8):
        day = (today - timedelta(days=index)).isoformat()
        _insert_diary(database, user_id, "作业拖延", 6, day)

    assert client.post("/api/deep-report", headers=headers).status_code == 200
    assert service.get_latest(user_id)["safety"]["show_support_first"] is False
    # 未完成的打卡（completed=0）不应进入 _load_checkins
    with database.get_connection() as conn:
        conn.execute(
            "INSERT INTO checkins (id, user_id, card_id, completed, emotion_before, emotion_after, created_at) "
            "VALUES (?, ?, 'three_second_pause', 0, 8, 2, ?)",
            (database.new_id("checkin"), user_id, database.now_iso()),
        )
        conn.commit()
    assert service._load_checkins(user_id, today - timedelta(days=29), today) == []

    risk_review = importlib.import_module("services.risk_review_service")
    with database.get_connection() as conn:
        risk_review.ensure_risk_review_record(
            conn, user_id, "checkin", "synthetic-high-risk-checkin", {"risk_level": "high"},
        )
        conn.commit()
    preview_risk = client.get("/api/deep-report/preview", headers=headers)
    assert preview_risk.status_code == 200
    assert preview_risk.get_json()["data"]["show_support_first"] is True
    weekly = client.get(f"/api/weekly-report?week_start={today - timedelta(days=3)}", headers=headers)
    assert weekly.get_json()["data"]["next_week_support"]
    progress = client.get("/api/progress-summary?range=7d", headers=headers).get_json()["data"]
    assert "安全" in progress["next_action"]
    latest = client.get("/api/deep-report/latest", headers=headers).get_json()["data"]
    assert latest["safety"]["show_support_first"] is True
    assert latest["sections"]["support"]["available"] is True
    assert service.get_latest(user_id)["safety"]["show_support_first"] is False
    app.config["COMMERCE_ENABLED"] = True
    with database.get_connection() as conn:
        timestamp = database.now_iso()
        conn.execute(
            "INSERT INTO entitlements (id, user_id, entitlement_type, starts_at, status, created_at, updated_at) "
            "VALUES ('deep-report-read', ?, 'deep_report', ?, 'active', ?, ?)",
            (user_id, timestamp, timestamp, timestamp),
        )
        conn.commit()
    assert client.get("/api/deep-report/latest", headers=headers).status_code == 200
    with database.get_connection() as conn:
        conn.execute("UPDATE entitlements SET status = 'revoked' WHERE id = 'deep-report-read'")
        conn.commit()
    assert client.get("/api/deep-report/latest", headers=headers).status_code == 403
    app.config["COMMERCE_ENABLED"] = False

    # 未验证年龄的学生在 safeguards_enforced 时被拦截
    student_resp = client.post(
        "/api/auth/register",
        json={"username": "deep-student-guard", "password": "password123", "role": "student"},
    )
    student_headers = {"Authorization": f"Bearer {student_resp.get_json()['data']['token']}"}
    monkeypatch.setitem(app.config, "MINOR_SAFEGUARDS_ENFORCED", True)
    for method, path in [
        ("get", "/api/deep-report/preview"),
        ("post", "/api/deep-report"),
        ("get", "/api/deep-report/latest"),
    ]:
        resp = getattr(client, method)(path, headers=student_headers)
        assert resp.status_code == 403
        assert resp.get_json()["error"]["code"] == "age_verification_required"


def test_live_safety_controls_cached_preview_generation_and_history(tmp_path):
    app = _fresh_app(tmp_path)
    client = app.test_client()
    user_id, headers = _register(client, "deep-live-safety")
    database = importlib.import_module("database")
    service = importlib.import_module("services.deep_report_service")
    now = datetime.now(BEIJING)
    days = _eight_diaries(database, user_id, now.date().isoformat())
    for diary_id in days[:3]:
        _insert_checkin(database, user_id, diary_id, 7, 3, now.date().isoformat())

    def update_state(tier, until):
        # Keep updated_at constant to exercise the cache hit path.
        with database.get_connection() as conn:
            conn.execute(
                "INSERT OR REPLACE INTO user_safety_states (user_id, current_tier, cooldown_until_iso, updated_at) "
                "VALUES (?, ?, ?, ?)", (user_id, tier, until, now.isoformat()),
            )
            conn.commit()

    def read(method, path):
        response = getattr(client, method)("/api/deep-report" + path, headers=headers)
        assert response.status_code == 200, response.get_json()
        return response.get_json()["data"]

    update_state("low", None)
    assert read("get", "/preview")["show_support_first"] is False
    saved = read("post", "")
    assert saved["pattern_map"]["two_week_micro_route"]["week_1"]["micro_action"]
    assert saved["plan_seed"]["card_ids"]

    for tier, until in (("high", None), ("medium", (now + timedelta(hours=1)).isoformat())):
        update_state(tier, until)
        preview = read("get", "/preview")
        assert preview["show_support_first"] is True
        assert preview["payment_ready"] is False
        for snapshot in (read("post", ""), read("get", "/latest")):
            assert snapshot["safety"]["show_support_first"] is True
            assert snapshot["sections"]["support"]["available"]
            assert snapshot["plan_seed"] == {"card_ids": []}
            assert snapshot["pattern_map"]["two_week_micro_route"] == {}
            assert snapshot["period_series"] == saved["period_series"]
    assert service.get_latest(user_id) == saved

    update_state("medium", (now - timedelta(hours=1)).isoformat())
    assert read("get", "/preview")["show_support_first"] is False
    assert read("get", "/latest")["pattern_map"]["two_week_micro_route"] == saved["pattern_map"]["two_week_micro_route"]

    legacy = {"recommended_cards": ["card"], "sections": {"next_steps": ["try"]},
              "pattern_map": {"two_week_plan": {"week_1": "try"}}}
    projected = service._apply_safety_overlay(legacy, True)
    assert projected["recommended_cards"] == [] and projected["sections"]["next_steps"] == []
    assert projected["pattern_map"]["two_week_plan"] == {}
    assert legacy["sections"]["next_steps"] == ["try"]
