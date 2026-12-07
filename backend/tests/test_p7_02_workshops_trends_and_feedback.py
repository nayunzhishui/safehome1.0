# Author: Antigravity | Date: 2026-12-07 | Tool created by Antigravity
"""P7-02: perfectionism state extensions, assessment longitudinal history, thermometer trend, scene sanitization, and contextual writing/diary feedback."""

import importlib
import json
import sys
from pathlib import Path

import pytest


ROOT = Path(__file__).resolve().parents[2]
BACKEND = ROOT / "backend"


@pytest.fixture
def app(tmp_path, monkeypatch):
    monkeypatch.syspath_prepend(str(BACKEND))
    for name in list(sys.modules):
        if name in {"app", "config", "database", "models"} or name.startswith(("routes.", "services.")):
            sys.modules.pop(name, None)
    for key, val in {
        "APP_ENV": "development",
        "DATABASE_PATH": str(tmp_path / "p702.sqlite3"),
        "CONTENT_DIR": str(ROOT / "content"),
        "COMMERCE_ENABLED": "0",
        "DEPLOYMENT_CHANNEL": "public_2c",
    }.items():
        monkeypatch.setenv(key, val)
    application = importlib.import_module("app").create_app({"DEPLOYMENT_CHANNEL": "public_2c"})
    application.config.update(TESTING=True, LEGACY_ADMIN_TOKEN_ENABLED=False)
    with application.app_context():
        from database import get_connection, now_iso
        from routes.auth_utils import generate_auth_token

        now = now_iso()
        with get_connection() as conn:
            for uid in ("parent-a", "parent-b"):
                conn.execute(
                    "INSERT INTO users (id, role, nickname, anonymous_id, status, created_at, updated_at) VALUES (?, 'parent', ?, ?, 'active', ?, ?)",
                    (uid, uid, f"anon-{uid}", now, now),
                )
            conn.commit()
        application.headers = {
            uid: {"Authorization": f"Bearer {generate_auth_token({'id': uid, 'role': 'parent'})}"}
            for uid in ("parent-a", "parent-b")
        }
    return application


def test_perfectionism_state_extended_keys_backward_compatible(app):
    client = app.test_client()
    base = {
        "value_weights": {"养育": 70, "自己": 30},
        "judge_scales": {"strict": 6},
        "imperfection_list": [{"text": "少检查一遍作业", "done": False}],
        "repair_records": [],
        "self_check_grid": {"1": True},
    }
    res1 = client.post("/api/perfectionism/state", headers=app.headers["parent-a"], json={"state": base, "expected_version": 0})
    assert res1.status_code == 200
    assert res1.get_json()["data"] == {"state": base, "version": 1}

    extended = {
        **base,
        "desired_value_weights": {"养育": 45, "自己": 55},
        "pie_snapshots": [{"created_at": "2026-12-07", "note": "想给自己留多一点"}],
        "custom_swaps": [{"id": "c1", "scene": "作业拖延", "hot": "怎么还不写", "calm": "我们先挑第一道"}],
        "tonight_phrases": [{"text": "先停三秒，我们挑一道最顺手的开始"}],
        "referee_rewrites": [{"before": "我没教好", "after": "今晚大家都累了"}],
        "cool_down_notes": [{"step1": "胸口发紧", "step2": "很多家长也会这样", "step3": "先喝口水"}],
        "saved_knowledge_card_ids": ["K-01"],
        "read_knowledge_card_ids": ["K-01", "K-02"],
        "weekly_plan_anchors": {"if_clause": "晚饭后写作业前", "then_clause": "先做 1 分钟呼吸", "card_ids": ["three_second_pause"]},
    }
    res2 = client.post("/api/perfectionism/state", headers=app.headers["parent-a"], json={"state": extended, "expected_version": 1})
    assert res2.status_code == 200, res2.get_json()
    fetched = client.get("/api/perfectionism/state", headers=app.headers["parent-a"]).get_json()["data"]
    assert fetched["version"] == 2
    assert fetched["state"]["desired_value_weights"] == {"养育": 45, "自己": 55}
    assert fetched["state"]["tonight_phrases"][0]["text"].startswith("先停三秒")
    assert fetched["state"]["saved_knowledge_card_ids"] == ["K-01"]
    assert fetched["state"]["weekly_plan_anchors"]["if_clause"] == "晚饭后写作业前"

    # Unknown keys and invalid types remain strictly rejected.
    assert client.post("/api/perfectionism/state", headers=app.headers["parent-a"], json={"state": {"unknown_key": 1}, "expected_version": 2}).status_code == 400
    assert client.post("/api/perfectionism/state", headers=app.headers["parent-a"], json={"state": {"desired_value_weights": {"a": 105}}, "expected_version": 2}).status_code == 400
    assert client.post("/api/perfectionism/state", headers=app.headers["parent-a"], json={"state": {"saved_knowledge_card_ids": [123]}, "expected_version": 2}).status_code == 400


def test_assessment_longitudinal_history_respects_provenance_and_ownership(app):
    with app.app_context():
        from database import get_connection, json_dumps

        with get_connection() as conn:
            rows = [
                ("ar-1", "parent-a", "scale_demo", "v1", "v1::s1", 12, 6, "2026-11-01T08:00:00+00:00"),
                ("ar-2", "parent-a", "scale_demo", "v1", "v1::s1", 9, 4, "2026-11-20T08:00:00+00:00"),
                ("ar-3", "parent-a", "scale_demo", "v2", "v2::s1", 20, 10, "2026-12-01T08:00:00+00:00"),
                ("ar-other", "parent-b", "scale_demo", "v1", "v1::s1", 50, 25, "2026-12-02T08:00:00+00:00"),
            ]
            for rid, uid, wid, wver, sver, total, dim, ts in rows:
                conn.execute(
                    """
                    INSERT INTO assessment_results (
                        id, user_id, worksheet_id, worksheet_title, category,
                        answers_json, scores_json, total_score, worksheet_version,
                        scoring_version, raw_scale_json, result_summary, created_at
                    ) VALUES (?, ?, ?, '示例量表', '家长量表', '[]', ?, ?, ?, ?, ?, '摘要', ?)
                    """,
                    (rid, uid, wid, json_dumps({"dimensions": [{"key": "d1", "label": "紧绷", "score": dim}]}), total, wver, sver, json_dumps({"ranges": [{"min": 1, "max": 5}]}), ts),
                )
            conn.commit()

    client = app.test_client()
    res = client.get("/api/assessment-results/history?worksheet_id=scale_demo", headers=app.headers["parent-a"])
    assert res.status_code == 200
    data = res.get_json()["data"]
    assert data["count"] == 3
    assert [p["id"] for p in data["points"]] == ["ar-1", "ar-2", "ar-3"]
    assert data["points"][1]["comparable_to_previous"] is True
    assert data["points"][1]["total_delta"] == -3.0
    assert data["points"][1]["dimension_deltas"] == {"d1": -2.0}
    # Cross-version v1 -> v2 must NOT fabricate deltas
    assert data["points"][2]["comparable_to_previous"] is False
    assert data["points"][2]["total_delta"] is None
    assert data["comparable_pairs"] == 1

    detail = client.get("/api/assessment-results/ar-2", headers=app.headers["parent-a"]).get_json()["data"]
    assert detail["history"]["count"] == 3
    assert detail["history"]["points"][1]["total_delta"] == -3.0
    assert client.get("/api/assessment-results/history", headers=app.headers["parent-a"]).status_code == 400


def test_thermometer_trend_today_7d_30d(app):
    with app.app_context():
        from database import get_connection

        with get_connection() as conn:
            samples = [
                ("th-old", 9, "崩溃", "2026-10-01T08:00:00+08:00"),
                ("th-20d", 7, "着急", "2026-11-20T09:00:00+08:00"),
                ("th-3d", 6, "烦躁", "2026-12-04T19:00:00+08:00"),
                ("th-0a", 8, "生气", "2026-12-07T08:30:00+08:00"),
                ("th-0b", 4, "平静", "2026-12-07T20:00:00+08:00"),
            ]
            for tid, lvl, lbl, ts in samples:
                conn.execute(
                    "INSERT INTO emotion_thermometer (id, user_id, intensity_level, emotion_label, brief_text, created_at, updated_at) VALUES (?, 'parent-a', ?, ?, ?, ?, ?)",
                    (tid, lvl, lbl, f"note-{tid}", ts, ts),
                )
            conn.commit()

    client = app.test_client()
    r_today = client.get("/api/emotion-thermometer/trend?range=today&date=2026-12-07", headers=app.headers["parent-a"]).get_json()["data"]
    assert r_today["summary"]["count"] == 2 and r_today["summary"]["avg"] == 6.0
    assert len(r_today["daily_series"]) == 1 and r_today["daily_series"][0]["latest_level"] == 4

    r_7d = client.get("/api/emotion-thermometer/trend?range=7d&date=2026-12-07", headers=app.headers["parent-a"]).get_json()["data"]
    assert r_7d["summary"]["count"] == 3 and [d["date"] for d in r_7d["daily_series"]] == ["2026-12-04", "2026-12-07"]

    r_30d = client.get("/api/emotion-thermometer/trend?range=30d&date=2026-12-07", headers=app.headers["parent-a"]).get_json()["data"]
    assert r_30d["summary"]["count"] == 4 and len(r_30d["daily_series"]) == 3

    r_day_compat = client.get("/api/emotion-thermometer/day?date=2026-12-07&range=7d", headers=app.headers["parent-a"]).get_json()["data"]
    assert r_day_compat["summary"]["count"] == 3 and len(r_day_compat["daily_series"]) == 2
    assert client.get("/api/emotion-thermometer/trend?range=90d", headers=app.headers["parent-a"]).status_code == 400


def test_dirty_numeric_scene_sanitized_across_reports(app):
    with app.app_context():
        from database import get_connection, now_iso
        from services.deep_report_service import build_preview, _build_effective_records, _scene_time, _own_words
        from services.report_service import build_weekly_report
        from services.progress_summary_service import _diary_summary

        now = now_iso()
        with get_connection() as conn:
            for idx in range(3):
                conn.execute(
                    "INSERT INTO emotion_diaries (id, user_id, scene, event_description, parent_emotion, parent_emotion_intensity, created_at, updated_at) VALUES (?, 'parent-a', '1', '测试内容', '着急', 6, ?, ?)",
                    (f"dirty-{idx}", now, now),
                )
            conn.commit()
        preview = build_preview("parent-a", bypass_cache=True)
        assert preview["threshold"] == preview["initial_threshold"] == 3
        assert preview["section_labels"]["pattern_map"] == "个人压力模式图谱"

        diaries = [{"id": f"dirty-{i}", "scene": "1", "parent_emotion": "着急", "parent_emotion_intensity": 6, "event_description": "写作业", "created_at": now} for i in range(3)]
        recs = _build_effective_records(diaries, [], [], [])
        assert all(r["scene"] == "日常养育" for r in recs)
        st = _scene_time(recs)
        assert all(c["scene"] != "1" for c in st["cells"])
        ow = _own_words(diaries)
        assert "1" not in ow["by_scene"] and "日常养育" in ow["by_scene"]

        weekly = build_weekly_report("parent-a")
        assert all(scene != "1" for scene, _ in weekly["frequent_scenes"])
        ps = _diary_summary(diaries)
        assert ps["frequent_scenes"] == []


def test_contextual_feedback_replaces_boilerplate_and_preserves_crisis_and_line_lock(app):
    wf_path = BACKEND / "services" / "writing_feedback_service.py"
    assert len(wf_path.read_text(encoding="utf-8").splitlines()) <= 350

    with app.app_context():
        from services.feedback_service import generate_feedback
        from services.writing_feedback_service import evaluate_writing_feedback

        fb = generate_feedback({
            "scene": "作业拖延",
            "parent_emotion": "着急",
            "parent_emotion_intensity": 7,
            "event_description": "晚上九点孩子还在削铅笔，一道题都没开始写",
        })
        assert "眼下不必立刻给出完美答案" not in fb["supportive_feedback"]
        assert "作业" in fb["supportive_feedback"] or "焦灼" in fb["supportive_feedback"]
        assert "也可以顺带补一句" not in fb["pattern_summary"]
        assert "作业" in fb["pattern_summary"] or "催促" in fb["pattern_summary"]

        wf = evaluate_writing_feedback({
            "scene": "手机使用",
            "mood_score": 6,
            "text": "约好八点放下平板，现在八点半还在刷视频，喊了三遍都当没听见",
        })
        assert wf["crisis_intercept"] is False
        assert "手机" in wf["mirror"] or "收不回手机" in wf["mirror"]

        crisis = evaluate_writing_feedback({"text": "我撑不住了，今晚真想跳楼结束生命", "mood_score": 10})
        assert crisis["crisis_intercept"] is True
        hotline_nums = {item["number"] for item in crisis["hotlines"]}
        assert {"12356", "120", "110", "12338"}.issubset(hotline_nums)
        assert crisis["recommended_card_ids"] == []
