# Author: Antigravity | Date: 2026-12-10 | Tool created by Antigravity
"""P16-01 tests: unified perfectionism state & lexicon, 7/30/90-day visual deep report API,
0-intensity preservation, dirty thermometer scene cleanup + custom scenes passthrough,
workshop_reflection_summary, 3-layer stage-adaptive & 16 expanded triage routing, and platform-neutral guide.
"""

from __future__ import annotations

import importlib
import json
import subprocess
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path
from zoneinfo import ZoneInfo


PROJECT_ROOT = Path(__file__).resolve().parents[2]
BACKEND_ROOT = PROJECT_ROOT / "backend"
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

BEIJING = ZoneInfo("Asia/Shanghai")

LOCKED_STAGE_LABELS = {
    "CL-01": {"all": "作业考分催不动", "preschool": "吃饭穿衣绘本磨蹭", "primary": "作业考分催不动", "teen": "成绩排名启动卡壳"},
    "CL-02": {"all": "早晨出门像打仗", "preschool": "早晨穿衣入园哭闹", "primary": "早晨出门像打仗", "teen": "早起赖床出门卡点"},
    "CL-03": {"all": "睡前手机拉扯烦", "preschool": "哄睡磨蹭不肯躺下", "primary": "睡前看屏幕拉扯烦", "teen": "熬夜刷手机难收尾"},
    "CL-04": {"all": "顶嘴关门聊不拢", "preschool": "公共场合哭闹撒泼", "primary": "顶嘴倔强说不听", "teen": "关门沉默聊不拢"},
    "CL-05": {"all": "班群通知心里慌", "preschool": "育儿圈同龄对比慌", "primary": "班群接龙心里慌", "teen": "升学对比听着心慌"},
    "CL-06": {"all": "分工带娃两头压", "preschool": "独自带娃隔代分歧", "primary": "职场辅导两头压", "teen": "家庭分担孤立过载"},
    "CL-07": {"all": "忍不住火又自责", "preschool": "累到没忍住吼又悔", "primary": "催作业失控又自责", "teen": "话重闹僵深夜自责"},
}

FORBIDDEN_UI_TOKENS = ("降低标准", "别那么要强", "知足就好", "灾难分", "·")


def _fresh_app(tmp_path: Path, monkeypatch, *, commerce_enabled: bool = False):
    for name in list(sys.modules):
        if name in {"app", "config", "database", "models"} or name.startswith(("routes.", "services.")):
            sys.modules.pop(name, None)
    monkeypatch.setenv("APP_ENV", "development")
    monkeypatch.setenv("DB_PROVIDER", "sqlite")
    monkeypatch.setenv("DATABASE_DATA_WATERMARK", "local_fake_only")
    monkeypatch.setenv("DATABASE_PATH", str(tmp_path / "p16_01.sqlite3"))
    monkeypatch.setenv("CONTENT_DIR", str(PROJECT_ROOT / "content"))
    monkeypatch.setenv("COMMERCE_ENABLED", "1" if commerce_enabled else "0")
    monkeypatch.setenv("DEPLOYMENT_CHANNEL", "public_2c")
    monkeypatch.setenv("SECRET_KEY", "p16-01-test-secret-key-at-least-32-chars")
    monkeypatch.setenv("ADMIN_EXPORT_TOKEN", "p16-01-test-admin-export-token")
    app = importlib.import_module("app").create_app({"DEPLOYMENT_CHANNEL": "public_2c"})
    app.config.update(TESTING=True, LEGACY_ADMIN_TOKEN_ENABLED=False)
    return app


def _register(client, username: str, *, role: str = "parent"):
    resp = client.post(
        "/api/auth/register",
        json={"username": username, "password": "P1601-StrongPassword!", "role": role},
    )
    assert resp.status_code == 201, resp.get_json()
    data = resp.get_json()["data"]
    return data["user"]["id"], {"Authorization": f"Bearer {data['token']}"}


def _insert_diary(conn, database, user_id: str, scene: str, intensity: int, day_iso: str, hour: int = 20, emotion: str = "着急", text: str = ""):
    diary_id = database.new_id("diary")
    moment_bj = datetime.fromisoformat(f"{day_iso}T{hour:02d}:15:00+08:00")
    created_utc = moment_bj.astimezone(timezone.utc).isoformat()
    body = text or f"{scene}记录"
    conn.execute(
        """
        INSERT INTO emotion_diaries (
            id, user_id, scene, event_description, parent_emotion,
            parent_emotion_intensity, event_time, raw_text, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (diary_id, user_id, scene, body, emotion, intensity, moment_bj.isoformat(), body, created_utc, created_utc),
    )
    return diary_id


def _insert_thermometer(conn, database, user_id: str, intensity: int, day_iso: str, hour: int = 21, label: str = "", brief: str = ""):
    tid = database.new_id("thermo")
    moment_bj = datetime.fromisoformat(f"{day_iso}T{hour:02d}:20:00+08:00")
    created_utc = moment_bj.astimezone(timezone.utc).isoformat()
    conn.execute(
        """
        INSERT INTO emotion_thermometer (
            id, user_id, intensity_level, emotion_label, brief_text, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?)
        """,
        (tid, user_id, intensity, label, brief, created_utc, created_utc),
    )
    return tid


def _insert_triage(conn, database, user_id: str, payload: dict, day_iso: str, hour: int = 8, module_type: str = "home_triage"):
    rid = database.new_id("triage")
    moment_bj = datetime.fromisoformat(f"{day_iso}T{hour:02d}:10:00+08:00")
    created_utc = moment_bj.astimezone(timezone.utc).isoformat()
    conn.execute(
        """
        INSERT INTO records (id, user_id, module_type, source_id, data_json, created_at, updated_at, export_allowed)
        VALUES (?, ?, ?, ?, ?, ?, ?, 0)
        """,
        (rid, user_id, module_type, rid, json.dumps(payload, ensure_ascii=False), created_utc, created_utc),
    )
    return rid


def _insert_checkin(conn, database, user_id: str, card_id: str, before: int, after: int, day_iso: str, hour: int = 21):
    cid = database.new_id("ck")
    moment_bj = datetime.fromisoformat(f"{day_iso}T{hour:02d}:40:00+08:00")
    created_utc = moment_bj.astimezone(timezone.utc).isoformat()
    conn.execute(
        """
        INSERT INTO checkins (id, user_id, card_id, completed, emotion_before, emotion_after, created_at)
        VALUES (?, ?, ?, 1, ?, ?, ?)
        """,
        (cid, user_id, card_id, before, after, created_utc),
    )
    return cid


def test_perfectionism_write_requires_minor_safeguards_without_blocking_reads(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path, monkeypatch)
    app.config.update(STUDENT_ENTRY_ENABLED=True, MINOR_SAFEGUARDS_ENFORCED=True)
    client = app.test_client()
    user_id, headers = _register(client, "p1601-pf-student", role="student")
    age = client.post("/api/minor-safeguards/age-confirmation", headers=headers, json={"age_band": "under_14"})
    assert age.status_code == 200
    path = "/api/perfectionism/state"
    initial = client.get(path, headers=headers)
    assert initial.status_code == 200
    assert initial.get_json()["data"]["version"] == 0
    payload = {"state": {"repair_records": ["合成记录"]}, "expected_version": 0}
    blocked = client.post(path, headers=headers, json=payload)
    assert blocked.status_code == 403
    error = blocked.get_json()["error"]
    assert error["code"] == "guardian_link_required"
    assert error["details"]["user_id"] == user_id
    assert error["details"]["status"] == "guardian_link_required"
    assert client.get(path, headers=headers).get_json()["data"] == initial.get_json()["data"]

    app.config["MINOR_SAFEGUARDS_ENFORCED"] = False
    saved = client.post(path, headers=headers, json=payload)
    assert saved.status_code == 200
    assert saved.get_json()["data"]["version"] == 1


def test_perfectionism_state_new_keys_validation_crisis_scan_and_lexicon(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path / "pf", monkeypatch)
    client = app.test_client()
    user_id, headers = _register(client, "p1601-pf-parent")

    # Lock check: writing_feedback_service.py must remain <= 350 lines (334 lines)
    wf_lines = len((BACKEND_ROOT / "services" / "writing_feedback_service.py").read_text(encoding="utf-8").splitlines())
    assert wf_lines == 334 and wf_lines <= 350

    valid_state = {
        "value_weights": {"养育与陪伴": 60, "工作与事务": 25, "身体与休息": 15},
        "judge_scales": {"volume": 3},
        "imperfection_list": [],
        "repair_records": [],
        "self_check_grid": {"1": True, "5": True},
        "prevention_notes": [
            {"id": "prev-1", "kind": "comparison", "note": "折叠了班群晒作业接龙，心里松了半格"}
        ],
        "self_check_history": [
            {"date": "2026-12-01", "grid": {"1": True, "2": True, "5": True}},
            {"date": "2026-12-10", "grid": {"1": True, "5": True}},
        ],
        "if_then_anchors": [
            {
                "id": "anc-1",
                "trigger": "晚饭后催作业快提高嗓门时",
                "action": "先退后一步喝口温水数三秒",
                "plan_b": "直接说我先去阳台透两分钟气",
                "cadence": "workdays",
                "review_status": "worked",
            },
            {
                "id": "anc-2",
                "trigger": "班群弹出别人家晒作业时",
                "action": "把手机倒扣一分钟再决定要不要看",
                "review_status": "adjusted",
            },
            "睡前放空两分钟再收尾",
        ],
        "effective_phrases": [
            {"id": "ep-1", "scene": "作业拖延", "text": "先挑最顺手的一道题开个头"}
        ],
        "custom_scenes": [
            "钢琴陪练",
            {"label": "围棋复盘卡壳", "cluster_id": "CL-01"},
            {"name": "周末走亲戚比较", "cluster_id": "CL-05"},
        ],
        "workshop_mastery": {
            "referee": {"count": 4, "last_used_at": "2026-12-10"},
            "prevention": {"practice_count": 2, "avg_drop": 2.5},
        },
    }

    r1 = client.post("/api/perfectionism/state", headers=headers, json={"state": valid_state, "expected_version": 0})
    assert r1.status_code == 200, r1.get_json()
    fetched = client.get("/api/perfectionism/state", headers=headers).get_json()["data"]
    assert fetched["version"] == 1
    assert len(fetched["state"]["custom_scenes"]) == 3
    assert fetched["state"]["if_then_anchors"][0]["plan_b"] == "直接说我先去阳台透两分钟气"
    assert fetched["state"]["if_then_anchors"][0]["cadence"] == "workdays"
    assert fetched["state"]["if_then_anchors"][0]["review_status"] == "worked"
    assert fetched["state"]["workshop_mastery"]["referee"]["count"] == 4

    # Validation rejections
    bad_states = [
        {"custom_scenes": [f"场景{i}" for i in range(13)]},  # > 12 rejected
        {"custom_scenes": ["   "]},
        {"custom_scenes": ["超" * 41]},
        {"custom_scenes": [{"label": "有效名称", "cluster_id": "CL-99"}]},
        {"custom_scenes": [{"label": ""}]},
        {"if_then_anchors": [{"trigger": "t", "action": "a", "review_status": "invalid_status"}]},
        {"if_then_anchors": [{"trigger": "t", "action": "a"} for _ in range(51)]},
        {"workshop_mastery": []},
        {"workshop_mastery": {"referee": "not-dict"}},
        {"workshop_mastery": {"referee": {"count": True}}},
        {"workshop_mastery": {"referee": {"count": -1}}},
        {"workshop_mastery": {f"ws-{i}": {"count": 1} for i in range(21)}},
    ]
    for bad in bad_states:
        resp = client.post(
            "/api/perfectionism/state",
            headers=headers,
            json={"state": {**valid_state, **bad}, "expected_version": 1},
        )
        assert resp.status_code == 400, f"Expected 400 for {bad}, got {resp.status_code}"

    # High-risk crisis scan covers newly added keys (e.g. prevention_notes)
    crisis_state = {
        **valid_state,
        "prevention_notes": [{"id": "prev-crisis", "note": "真的熬不下去了，今晚想跳楼结束生命"}],
    }
    r2 = client.post("/api/perfectionism/state", headers=headers, json={"state": crisis_state, "expected_version": 1})
    assert r2.status_code == 200, r2.get_json()
    database = importlib.import_module("database")
    with app.app_context(), database.get_connection() as conn:
        safety_row = conn.execute(
            "SELECT current_tier, active_subtype FROM user_safety_states WHERE user_id = ?",
            (user_id,),
        ).fetchone()
        assert safety_row is not None and safety_row["current_tier"] == "high"
        telemetry_row = conn.execute(
            "SELECT source_type, risk_tier FROM risk_triage_telemetry WHERE source_type = 'perfectionism' ORDER BY created_at DESC LIMIT 1"
        ).fetchone()
        assert telemetry_row is not None and telemetry_row["risk_tier"] == "high"

    # Lexicon upstream prevention & post-conflict repair keywords route cleanly
    with app.app_context():
        from services.writing_feedback_service import evaluate_writing_feedback

        r_prev = evaluate_writing_feedback({"text": "今晚刷到班群接龙晒作业，看别人家进度心里发慌，又怕分工放手会返工。"})
        assert r_prev["crisis_intercept"] is False
        assert r_prev["scene"] == "养育完美主义"
        assert r_prev["matched_rule_id"] in {
            "diary_pp_high_demand_control",
            "diary_scene_fallback_parenting_perfectionism",
        }

        r_repair = evaluate_writing_feedback({"text": "刚才没忍住吼完孩子特别难受，降温后想温和道歉并做一次修复。"})
        assert r_repair["crisis_intercept"] is False
        assert r_repair["matched_rule_id"] == "diary_pp_repair_self_blame"


def test_deep_report_multi_window_tiered_thresholds_snapshots_and_single_conn(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path / "windows", monkeypatch)
    database = importlib.import_module("database")
    deep_service = importlib.import_module("services.deep_report_service")
    auth_utils = importlib.import_module("routes.auth_utils")
    client = app.test_client()
    user_id, headers = _register(client, "p1601-window-parent")
    today = datetime.now(BEIJING).date()

    # Invalid window_days rejected with 400 validation_error across all 3 endpoints
    for bad in ("14", "0", "-7", "abc"):
        assert client.get(f"/api/deep-report/preview?window_days={bad}", headers=headers).status_code == 400
        assert client.post(f"/api/deep-report?window_days={bad}", headers=headers).status_code == 400
        assert client.get(f"/api/deep-report/latest?window_days={bad}", headers=headers).status_code == 400
    assert client.post("/api/deep-report", headers=headers, json={"window_days": 15}).status_code == 400
    assert client.post("/api/deep-report", headers=headers, json={"window_days": True}).status_code == 400

    # Insert 1 record inside 7-day window:
    # - 7d is eligible (>=1) with period_series & hourly_drain_profile available,
    #   BUT pattern_map.five_factor_available and previous_period_comparison MUST be False (<3)!
    # - 30d and 90d remain locked (<3)!
    with database.get_connection() as conn:
        _insert_diary(conn, database, user_id, "作业拖延", 7, today.isoformat(), hour=20, emotion="着急")
        conn.commit()

    p7_one = client.get("/api/deep-report/preview?window_days=7", headers=headers).get_json()["data"]
    assert p7_one["window_days"] == 7
    assert p7_one["eligible"] is True
    assert p7_one["threshold"] == 1
    assert p7_one["record_count"] == 1

    p30_one = client.get("/api/deep-report/preview?window_days=30", headers=headers).get_json()["data"]
    assert p30_one["eligible"] is False and p30_one["threshold"] == 3
    p90_one = client.get("/api/deep-report/preview?window_days=90", headers=headers).get_json()["data"]
    assert p90_one["eligible"] is False and p90_one["threshold"] == 3
    assert client.post("/api/deep-report?window_days=30", headers=headers).status_code == 409

    gen7 = client.post("/api/deep-report", headers=headers, json={"window_days": 7})
    assert gen7.status_code == 200, gen7.get_json()
    r7 = gen7.get_json()["data"]
    assert r7["window_days"] == 7
    assert r7["period_series"]["available"] is True
    assert len(r7["period_series"]["days"]) == 7
    assert r7["hourly_drain_profile"]["available"] is True
    assert [s["slot"] for s in r7["hourly_drain_profile"]["slots"]] == ["morning", "daytime", "evening", "night", "late_night"]
    assert r7["pattern_map"]["five_factor_available"] is False
    assert all(f["available"] is False and f["load_index"] == 0.0 for f in r7["pattern_map"]["five_factor_profile"])
    assert r7["previous_period_comparison"]["available"] is False

    # Add 2 more records in current 7d (total 3 in 7d), 3 in previous 7d (days 8..10 -> also in 30d),
    # and 2 in days 45..50 (only in 90d!)
    with database.get_connection() as conn:
        _insert_diary(conn, database, user_id, "作业拖延", 8, (today - timedelta(days=1)).isoformat(), hour=20)
        _insert_diary(conn, database, user_id, "睡前冲突", 6, (today - timedelta(days=2)).isoformat(), hour=22)
        # Previous 7-day window (days 8, 9, 10)
        _insert_diary(conn, database, user_id, "班群通知心里慌", 5, (today - timedelta(days=8)).isoformat(), hour=18)
        _insert_diary(conn, database, user_id, "班群通知心里慌", 4, (today - timedelta(days=9)).isoformat(), hour=18)
        _insert_diary(conn, database, user_id, "作业拖延", 5, (today - timedelta(days=10)).isoformat(), hour=20)
        # Older inside 90-day window only (days 45, 50)
        _insert_diary(conn, database, user_id, "分工带娃两头压", 9, (today - timedelta(days=45)).isoformat(), hour=9)
        _insert_diary(conn, database, user_id, "分工带娃两头压", 8, (today - timedelta(days=50)).isoformat(), hour=9)
        conn.commit()

    # Check live build for 7d now unlocks 5-factor AND previous_period_comparison (3 curr vs 3 prev)
    with app.app_context():
        live7 = deep_service.build_deep_report(user_id, end_date=today.isoformat(), window_days=7)
    assert live7["pattern_map"]["five_factor_available"] is True
    assert all(f["available"] is True for f in live7["pattern_map"]["five_factor_profile"])
    cmp7 = live7["previous_period_comparison"]
    assert cmp7["available"] is True
    assert cmp7["current_record_count"] == 3 and cmp7["previous_record_count"] == 3
    assert cmp7["current_median_intensity"] == 7 and cmp7["previous_median_intensity"] == 5
    assert cmp7["median_delta"] == 2
    assert [f["code"] for f in cmp7["factor_deltas"]] == ["LF-A", "LF-B", "LF-C", "LF-D", "LF-E"]

    # Generate 30d and 90d snapshots on the SAME day -> 3 distinct non-colliding snapshots!
    # Also verify single-connection budget <= 2 on POST /api/deep-report!
    real_get_conn = database.get_connection
    conn_calls = {"n": 0}

    def counted_get_conn(*args, **kwargs):
        conn_calls["n"] += 1
        return real_get_conn(*args, **kwargs)

    monkeypatch.setattr(database, "get_connection", counted_get_conn)
    monkeypatch.setattr(deep_service, "get_connection", counted_get_conn)
    monkeypatch.setattr(auth_utils, "get_connection", counted_get_conn)

    gen30 = client.post("/api/deep-report?window_days=30", headers=headers)
    assert gen30.status_code == 200, gen30.get_json()
    assert conn_calls["n"] <= 2, f"Expected <= 2 connections, got {conn_calls['n']}"
    r30 = gen30.get_json()["data"]
    assert r30["window_days"] == 30
    assert r30["eligibility"]["records"] == 6  # 3 recent + 3 from days 8..10

    gen90 = client.post("/api/deep-report?window_days=90", headers=headers)
    assert gen90.status_code == 200, gen90.get_json()
    r90 = gen90.get_json()["data"]
    assert r90["window_days"] == 90
    assert r90["eligibility"]["records"] == 8
    assert len(r90["period_series"]["days"]) == 90
    assert len(json.dumps(r90["period_series"], ensure_ascii=False).encode("utf-8")) < 25 * 1024

    # Latest returns each exact window's snapshot without collision
    latest7 = client.get("/api/deep-report/latest?window_days=7", headers=headers).get_json()["data"]
    latest30 = client.get("/api/deep-report/latest?window_days=30", headers=headers).get_json()["data"]
    latest90 = client.get("/api/deep-report/latest?window_days=90", headers=headers).get_json()["data"]
    assert latest7["window_days"] == 7 and latest7["eligibility"]["records"] == 1
    assert latest30["window_days"] == 30 and latest30["eligibility"]["records"] == 6
    assert latest90["window_days"] == 90 and latest90["eligibility"]["records"] == 8

    with real_get_conn() as conn:
        snap_count = conn.execute(
            "SELECT COUNT(*) FROM records WHERE user_id = ? AND module_type = 'deep_report'",
            (user_id,),
        ).fetchone()[0]
    assert snap_count == 3


def test_zero_intensity_calm_preservation_and_dirty_thermometer_cleanup_and_custom_scenes(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path / "calm_and_clean", monkeypatch)
    database = importlib.import_module("database")
    deep_service = importlib.import_module("services.deep_report_service")
    client = app.test_client()
    user_id, headers = _register(client, "p1601-calm-parent")
    today = datetime.now(BEIJING).date()

    # Save custom_scenes first
    pf_resp = client.post(
        "/api/perfectionism/state",
        headers=headers,
        json={
            "expected_version": 0,
            "state": {
                "value_weights": {},
                "judge_scales": {},
                "imperfection_list": [],
                "repair_records": [],
                "self_check_grid": {},
                "custom_scenes": [
                    {"label": "钢琴陪练", "cluster_id": "CL-01"},
                ],
            },
        },
    )
    assert pf_resp.status_code == 200

    # Insert:
    # 1. Pure unlabeled thermometer with intensity=0 (calm!)
    # 2. Mood-only thermometer with intensity=0
    # 3. Triage record with {"intensity": 0}
    # 4. Keyword-matched thermometer ("班群通知又点名") with intensity=6
    # 5. Custom-scene-matched thermometer ("钢琴陪练卡壳") with intensity=7
    with database.get_connection() as conn:
        _insert_thermometer(conn, database, user_id, 0, today.isoformat(), hour=7, label="", brief="")
        _insert_thermometer(conn, database, user_id, 0, today.isoformat(), hour=11, label="平静", brief="散步很轻松")
        _insert_triage(conn, database, user_id, {"scene": "作业拖延", "intensity": 0}, (today - timedelta(days=1)).isoformat(), hour=19)
        _insert_thermometer(conn, database, user_id, 6, (today - timedelta(days=2)).isoformat(), hour=20, label="紧张", brief="班群通知又点名心里慌")
        _insert_thermometer(conn, database, user_id, 7, (today - timedelta(days=3)).isoformat(), hour=21, label="着急", brief="今晚钢琴陪练卡壳了")
        conn.commit()

    with app.app_context():
        report = deep_service.build_deep_report(user_id, end_date=today.isoformat(), window_days=30)

    serialized = json.dumps(report, ensure_ascii=False)
    assert "情绪温度计记录" not in serialized

    # Verify 0-intensity preserved in period_series & hourly_drain_profile & _scene_time!
    days_by_date = {d["date"]: d for d in report["period_series"]["days"]}
    assert days_by_date[today.isoformat()]["count"] == 2
    assert days_by_date[today.isoformat()]["min_intensity"] == 0
    assert days_by_date[today.isoformat()]["max_intensity"] == 0
    assert days_by_date[today.isoformat()]["median_intensity"] == 0
    assert days_by_date[(today - timedelta(days=1)).isoformat()]["median_intensity"] == 0

    slots_by_key = {s["slot"]: s for s in report["hourly_drain_profile"]["slots"]}
    assert slots_by_key["morning"]["count"] == 1
    assert slots_by_key["morning"]["median_intensity"] == 0
    assert slots_by_key["morning"]["drain_score"] == 0.0
    assert slots_by_key["evening"]["median_intensity"] == 0
    assert slots_by_key["evening"]["drain_score"] == 0.0

    # Generic thermometer ("日常温度快记") kept in total records (5) & period_series,
    # BUT excluded from core parenting scene rankings (_scene_time, _scene_words, top_drain_windows)!
    assert report["eligibility"]["records"] == 5
    st_scenes = {cell["scene"] for cell in report["sections"]["scene_time"]["cells"]}
    sw_scenes = {item["scene"] for item in report["sections"]["scene_words"]["items"]}
    top_scenes = {w["scene"] for w in report["pattern_map"]["top_drain_windows"]}
    assert "日常温度快记" not in st_scenes
    assert "日常温度快记" not in sw_scenes
    assert "日常温度快记" not in top_scenes
    assert "作业拖延" in st_scenes
    assert "班群通知心里慌" in st_scenes
    assert "钢琴陪练" in st_scenes
    # Triage 0-intensity record kept exact 0 in _scene_time
    hw_cell = next(c for c in report["sections"]["scene_time"]["cells"] if c["scene"] == "作业拖延")
    assert hw_cell["median_intensity"] == 0

    # All-generic thermometer user: still NEVER outputs "情绪温度计记录", uses "日常温度快记" cleanly
    user_b, _headers_b = _register(client, "p1601-all-generic-thermo")
    with database.get_connection() as conn:
        for d_off in range(3):
            _insert_thermometer(conn, database, user_b, 0 if d_off == 0 else 4, (today - timedelta(days=d_off)).isoformat(), hour=20, label="", brief="")
        conn.commit()
    with app.app_context():
        rep_b = deep_service.build_deep_report(user_b, end_date=today.isoformat(), window_days=30)
    assert "情绪温度计记录" not in json.dumps(rep_b, ensure_ascii=False)
    assert rep_b["pattern_map"]["top_drain_windows"][0]["scene"] == "日常温度快记"


def test_workshop_reflection_summary_aggregates_all_five_blocks(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path / "workshop_summary", monkeypatch)
    database = importlib.import_module("database")
    deep_service = importlib.import_module("services.deep_report_service")
    client = app.test_client()
    user_id, headers = _register(client, "p1601-workshop-parent")
    today = datetime.now(BEIJING).date()

    pf_state = {
        "value_weights": {"养育与陪伴": 65, "工作与事务": 20, "身体与休息": 15},
        "desired_value_weights": {"养育与陪伴": 50, "工作与事务": 20, "身体与休息": 30},
        "judge_scales": {"volume": 3},
        "pie_snapshots": [
            {"id": "pie-1", "created_at": "2026-12-01T10:00:00+08:00", "summary": "养育与陪伴 70%、工作与事务 20%、身体与休息 10%"},
            {"id": "pie-2", "created_at": "2026-12-09T10:00:00+08:00", "summary": "养育与陪伴 55%、工作与事务 20%、身体与休息 25%"},
        ],
        "imperfection_list": [
            {
                "id": "exp-1",
                "kind": "experiment",
                "title": "晚饭少做一个菜",
                "expectedSeverity": 8,
                "expectedDistress": 7,
                "actualSeverity": 2,
                "actualDistress": 3,
                "afterRecorded": True,
            },
            {
                "id": "exp-2",
                "kind": "experiment",
                "title": "便笺留涂改",
                "expectedSeverity": 6,
                "expectedDistress": 5,
                "actualSeverity": 0,
                "actualDistress": 1,
                "afterRecorded": True,
            },
            {
                "id": "exp-3",
                "kind": "experiment",
                "title": "沙发靠垫不摆齐",
                "expectedSeverity": 5,
                "expectedDistress": 6,
                "afterRecorded": False,
            },
        ],
        "referee_rewrites": [
            {"id": "ref-1", "created_at": "2026-12-02T20:00:00+08:00", "quote": "又没教好", "volume": 6, "reply": "先缓一下"},
            {"id": "ref-2", "created_at": "2026-12-08T20:00:00+08:00", "quote": "不够温柔", "volume": 2, "reply": "今晚已经很用心了"},
        ],
        "self_check_grid": {"1": True, "5": True},
        "self_check_history": [
            {"date": "2026-12-01", "grid": {"1": True, "2": True}},
            {"date": "2026-12-09", "grid": {"1": True, "5": True}},
        ],
        "repair_records": [],
    }
    resp = client.post("/api/perfectionism/state", headers=headers, json={"state": pf_state, "expected_version": 0})
    assert resp.status_code == 200, resp.get_json()

    with database.get_connection() as conn:
        for i in range(3):
            _insert_diary(conn, database, user_id, "作业拖延", 7, (today - timedelta(days=i)).isoformat())
        # 4 distinct cooling cards -> top_effective_cards must return Top 3 sorted by median_drop
        _insert_checkin(conn, database, user_id, "three_second_pause", 8, 4, today.isoformat())       # drop 4
        _insert_checkin(conn, database, user_id, "breathing_space_3min", 9, 6, today.isoformat())     # drop 3
        _insert_checkin(conn, database, user_id, "parent_body_grounding", 7, 5, today.isoformat())    # drop 2
        _insert_checkin(conn, database, user_id, "emotion_naming", 6, 5, today.isoformat())           # drop 1
        conn.commit()

    with app.app_context():
        report = deep_service.build_deep_report(user_id, end_date=today.isoformat(), window_days=30)

    wrs = report["workshop_reflection_summary"]

    pie = wrs["pie_shift"]
    assert pie["available"] is True
    assert pie["snapshot_count"] == 2
    assert "70%" in pie["earliest_summary"] and "55%" in pie["latest_summary"]
    deltas = {d["label"]: d["delta_pct"] for d in pie["deltas"]}
    assert deltas["养育与陪伴"] == -15
    assert deltas["身体与休息"] == 15

    exp = wrs["experiment_evidence"]
    assert exp["available"] is True
    assert exp["completed_count"] == 2
    assert exp["pending_count"] == 1
    assert exp["avg_expected_severity"] == round((8 + 6 + 5) / 3, 1)
    assert exp["avg_actual_severity"] == 1.0  # (2 + 0) / 2 — preserves 0!
    assert exp["avg_severity_drop"] == 6.0    # ((8-2) + (6-0)) / 2
    assert exp["avg_expected_distress"] == 6.0
    assert exp["avg_actual_distress"] == 2.0
    assert exp["avg_distress_drop"] == 4.0

    ref = wrs["referee_volume_trend"]
    assert ref["available"] is True
    assert ref["count"] == 2
    assert ref["avg_volume"] == 4.0
    assert ref["latest_volume"] == 2
    assert ref["latest_reply"] == "今晚已经很用心了"

    sc = wrs["self_check_diff"]
    assert sc["available"] is True
    assert sc["history_count"] == 2
    assert sc["eased_tiles"] == ["公开场合怕被评判"]
    assert sc["new_tiles"] == ["立满“必须”清单"]
    assert sc["steady_tiles"] == ["小岔子就怀疑自己"]

    top3 = wrs["top_effective_cards"]
    assert len(top3) == 3
    assert [c["card_id"] for c in top3] == ["three_second_pause", "breathing_space_3min", "parent_body_grounding"]
    assert [c["median_drop"] for c in top3] == [4, 3, 2]


def test_triage_clusters_3layer_stage_adaptive_16_expanded_scenes_and_platform_neutral_guide(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path / "triage_3layer", monkeypatch)
    client = app.test_client()
    _user_id, headers = _register(client, "p1601-triage-parent")

    cards_data = json.loads((PROJECT_ROOT / "content" / "training_cards.json").read_text(encoding="utf-8"))
    cards_by_id = {c["id"]: c for c in cards_data["cards"] if c.get("id")}
    assert sum(1 for c in cards_data["cards"] if c.get("review_status") == "production_approved") == 86

    # 1. API endpoint contract
    resp = client.get("/api/content-map/triage-clusters")
    assert resp.status_code == 200, resp.get_json()
    api_data = resp.get_json()["data"]

    # 2. Compiled offline bundle contract (via Node require)
    node_out = subprocess.run(
        ["node", "-e", "console.log(JSON.stringify(require('./apps/miniprogram/utils/generatedTriageClusters.js')))"],
        cwd=PROJECT_ROOT,
        capture_output=True,
        text=True,
        encoding="utf-8",
        timeout=15,
    )
    assert node_out.returncode == 0, node_out.stderr
    compiled = json.loads(node_out.stdout)

    for source_name, payload in (("api", api_data), ("compiled", compiled)):
        clusters = payload["scene_clusters"]
        assert len(clusters) == 7, source_name
        assert [c["cluster_id"] for c in clusters] == [f"CL-0{i}" for i in range(1, 8)]
        for c in clusters:
            cid = c["cluster_id"]
            assert c["stage_labels"] == LOCKED_STAGE_LABELS[cid], (source_name, cid)
            assert set(c["sub_scenes"].keys()) == {"all", "preschool", "primary", "teen"}
            for stage, items in c["sub_scenes"].items():
                assert len(items) == 3 and all(isinstance(s, str) and s.strip() for s in items), (cid, stage)
            ws = c["recommended_workshop"]
            assert ws["workshop"] in {"rule", "up", "bedtime", "phrases", "prevention", "referee", "repair", "pie", "experiment"}
            assert ws["label"]

        expanded = payload["expanded_scenes"]
        assert len(expanded) == 16, source_name
        assert len({e["id"] for e in expanded}) == 16
        for scene in expanded:
            assert scene["cluster_id"] in LOCKED_STAGE_LABELS
            assert scene["stages"] and set(scene["stages"]) <= {"all", "preschool", "primary", "teen"}
            assert scene["recommended_workshop"]["workshop"] in {"rule", "up", "bedtime", "phrases", "prevention", "referee", "repair", "pie", "experiment"}
            card_id = scene["card_id"]
            assert card_id in cards_by_id, f"Dead card_id in expanded_scenes: {card_id}"
            assert cards_by_id[card_id].get("enabled", True) is True

        raw_str = json.dumps({"scene_clusters": clusters, "expanded_scenes": expanded}, ensure_ascii=False)
        for bad in FORBIDDEN_UI_TOKENS:
            assert bad not in raw_str, f"Forbidden token {bad!r} in {source_name}"

    # 3. Platform-neutral supportive review guide ("在自己的账号里", zero "在小程序里")
    # Opened to participants on public_2c (P0-08b / Decision 1b); unauth remains 401
    assert client.get("/api/supportive-review/guide").status_code == 401
    guide_resp = client.get("/api/supportive-review/guide", headers=headers)
    assert guide_resp.status_code == 200
    guide_json = json.dumps(guide_resp.get_json()["data"], ensure_ascii=False)
    assert "在小程序里" not in guide_json
    assert "在自己的账号里" in guide_json
    assert "在小程序里" not in (BACKEND_ROOT / "services" / "supportive_review_service.py").read_text(encoding="utf-8")


def test_production_triage_hides_disabled_routes_but_keeps_emergency_fallback(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path / "triage_gate", monkeypatch)
    app.config.update(APP_ENV="production")
    monkeypatch.delenv("SAFEHOME_ALLOW_CLINICAL_PREVIEW", raising=False)
    routes = importlib.import_module("routes.content_map")
    source = routes.load_required_content("scene_cluster_triage_routing.json")
    payload = dict(source)
    monkeypatch.setattr(routes, "load_required_content", lambda _: payload)
    client = app.test_client()

    def read():
        return client.get("/api/content-map/triage-clusters").get_json()["data"]

    for status, enabled in (("pending_clinical_review", True), ("production_approved", False)):
        payload.update(review_status=status, enabled_for_production=enabled)
        data = read()
        assert data["enabled_for_production"] is False
        assert data["scene_clusters"] == data["expanded_scenes"] == data["temperature_bands"] == []
        assert data["safety_redline_interceptor"] == source["safety_redline_interceptor"]
    payload.update(review_status="production_approved", enabled_for_production=True)
    assert len(read()["scene_clusters"]) == 7
