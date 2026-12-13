# Author: Antigravity | Date: 2026-12-12 | Tool created by Antigravity
"""P16-03: report projections, Chinese writing feedback and DK-09 safety routes."""

from contextlib import contextmanager
import json

import pytest

from test_p16_01_unified_foundation import PROJECT_ROOT, _fresh_app, _register


@pytest.fixture(scope="module")
def app(tmp_path_factory):
    with pytest.MonkeyPatch.context() as patch:
        yield _fresh_app(tmp_path_factory.mktemp("report_lexicon"), patch)


def _report(app, monkeypatch, name, state=None, scores=()):
    import database
    from services import deep_report_service as service

    client = app.test_client()
    uid, headers = _register(client, "p1603-" + name)
    if state is not None:
        response = client.post("/api/perfectionism/state", headers=headers,
                               json={"state": state, "expected_version": 0})
        assert response.status_code == 200, response.get_json()
    with database.get_connection() as conn:
        for worksheet, day, score, version in scores:
            conn.execute(
                """INSERT INTO assessment_results (
                    id, user_id, worksheet_id, worksheet_title, answers_json, raw_scale_json,
                    scores_json, total_score, worksheet_version, scoring_version, created_at
                ) VALUES (?, ?, ?, ?, '{}', ?, '{}', ?, ?, 's1', ?)""",
                (database.new_id("assess"), uid, worksheet, "问卷" + worksheet,
                 '{"ranges":[{"min":0,"max":30}]}', score, version, f"2026-11-{day:02d}T04:00:00+00:00"),
            )
        conn.commit()

    connections, sql = [], []
    original = database.get_connection

    @contextmanager
    def counted():
        with original() as conn:
            connections.append(conn)
            conn.set_trace_callback(sql.append)
            try:
                yield conn
            finally:
                conn.set_trace_callback(None)

    monkeypatch.setattr(database, "get_connection", counted)
    monkeypatch.setattr(service, "get_connection", counted)
    with app.app_context():
        report = service.build_deep_report(uid, end_date="2026-12-01")
    assert len(connections) == 1
    for table in ("perfectionism_states", "assessment_results"):
        assert sum(f"from {table}" in statement.lower() for statement in sql) == 1
    return report["workshop_reflection_summary"], report["sections"]["worksheet_compare"]


NO_PAIR = {"available": False, "comparable_count": 0, "scales": []}


def test_empty_report(app, monkeypatch):
    summary, old = _report(app, monkeypatch, "empty")
    assert not old["available"]
    assert summary["prevention_summary"] == {
        "available": False, "total_count": 0, "comparison_count": 0, "comparison_avg_drop": None,
        "handoff_count": 0, "handoff_worked_count": 0, "latest_saved_at": "",
    }
    assert summary["repair_summary"] == {
        "available": False, "total_count": 0, "warmth_count": 0, "latest_sentence": "", "latest_saved_at": "",
    }
    assert summary["bedtime_summary"] == {
        "available": False, "total_count": 0, "drawer_put_count": 0, "morning_checked_count": 0,
        "recent_steady_things": [],
    }
    assert summary["rule_summary"] == {
        "available": False, "total_count": 0, "guide_count": 0, "error_layer_count": 0, "latest_guide": "",
    }
    assert summary["assessment_longitudinal_diff"] == NO_PAIR


def test_single_records_and_zero(app, monkeypatch):
    summary, old = _report(app, monkeypatch, "single", {
        "prevention_notes": [{"kind": "compare", "before": 0, "after": 0, "savedAt": "11 月 30 日"}],
        "repair_records": ["我想听听你刚才的感受。"],
        "bedtime_closures": [{"drawer_put": True, "morning_checked": False, "steady_thing": "读了两页书"}],
        "rule_rewrites": [{"kind": "error", "fact": "忘了水杯"}],
    }, [("A", 1, 0, "v1")])
    assert summary["prevention_summary"] == {
        "available": True, "total_count": 1, "comparison_count": 1, "comparison_avg_drop": 0,
        "handoff_count": 0, "handoff_worked_count": 0, "latest_saved_at": "11 月 30 日",
    }
    assert summary["repair_summary"] == {
        "available": True, "total_count": 1, "warmth_count": 0, "latest_saved_at": "",
        "latest_sentence": "我想听听你刚才的感受。",
    }
    assert summary["bedtime_summary"] == {
        "available": True, "total_count": 1, "drawer_put_count": 1, "morning_checked_count": 0,
        "recent_steady_things": ["读了两页书"],
    }
    assert summary["rule_summary"] == {
        "available": True, "total_count": 1, "guide_count": 0, "error_layer_count": 1, "latest_guide": "",
    }
    assert not old["available"]
    assert summary["assessment_longitudinal_diff"] == NO_PAIR


def test_summaries_and_all_comparable_scales(app, monkeypatch):
    summary, old = _report(app, monkeypatch, "full", {
        "prevention_notes": [
            {"kind": "comparison", "before": 7, "after": 0, "saved_at": "2026-11-30"},
            {"kind": "compare", "before": 0, "after": 2, "saved_at": "2026-11-28"},
            {"kind": "compare", "before": 4, "saved_at": "2026-11-25"},
            {"kind": "handoff", "worked": True, "restedMore": True, "saved_at": "2026-11-27"},
            {"kind": "handoff", "review_status": "worked", "saved_at": "2026-11-26"},
            {"kind": "handoff", "worked": False, "saved_at": "2026-11-29"},
        ],
        "repair_records": [
            {"savedAt": "2026-11-29", "sentence": "13800138000\n" + "对不起" * 30, "warmth": True},
            {"savedAt": "2026-11-27", "sentence": "我们再聊聊", "noSelfBlame": True},
            {"savedAt": "2026-11-28", "sentence": "我先停一下", "warmth": False},
        ],
        "bedtime_closures": [
            {"steady_thing": "整理了书桌", "drawer_put": True, "morning_checked": True},
            {"steady_thing": "泡了杯茶", "drawer_put": True, "morningChecked": True},
            {"steady_thing": "一起吃饭", "drawer_put": True},
            {"steady_thing": "   ", "drawer_put": False},
            {"steady_thing": "回信给 test@example.org"},
        ],
        "rule_rewrites": [
            {"kind": "guide", "flexible_guide": "今晚先休息"},
            {"kind": "guide", "flexible_guide": "允许留到明天" * 20},
            {"kind": "error", "fact": "忘记了"},
        ],
    }, [
        ("A", 1, 9, "v1"), ("A", 30, 0, "v1"),
        ("B", 2, 0, "v1"), ("B", 16, 2, "v1"),
        ("C", 1, 0, "v1"), ("C", 15, 0, "v1"),
        ("D", 1, 7, "v1"), ("D", 29, 3, "v2"),  # incompatible versions
        ("E", 1, 7, "v1"), ("E", 14, 3, "v1"),  # only 13 days apart
    ])
    assert {"pie_shift", "experiment_evidence", "referee_volume_trend",
            "self_check_diff", "top_effective_cards"} <= summary.keys()
    assert summary["prevention_summary"] == {
        "available": True, "total_count": 6, "comparison_count": 3, "comparison_avg_drop": 2.5,
        "handoff_count": 3, "handoff_worked_count": 2, "latest_saved_at": "2026-11-30",
    }
    assert summary["repair_summary"] == {
        "available": True, "total_count": 3, "warmth_count": 2, "latest_saved_at": "2026-11-29",
        "latest_sentence": ("[手机号已去标识] " + "对不起" * 30)[:60],
    }
    assert summary["bedtime_summary"] == {
        "available": True, "total_count": 5, "drawer_put_count": 3, "morning_checked_count": 2,
        "recent_steady_things": ["回信给 [邮箱已去标识]", "一起吃饭", "泡了杯茶"],
    }
    assert summary["rule_summary"] == {
        "available": True, "total_count": 3, "guide_count": 2, "error_layer_count": 1,
        "latest_guide": ("允许留到明天" * 20)[:80],
    }
    assert old["worksheet_id"] == "A" and old["score_delta"] == -9
    assert summary["assessment_longitudinal_diff"] == {
        "available": True, "comparable_count": 3, "scales": [
            {"worksheet_id": "A", "scale_title": "问卷A", "latest_score": 0, "previous_score": 9,
             "delta": -9, "days_apart": 29, "direction_label": "分数下降"},
            {"worksheet_id": "B", "scale_title": "问卷B", "latest_score": 2, "previous_score": 0,
             "delta": 2, "days_apart": 14, "direction_label": "分数上升"},
            {"worksheet_id": "C", "scale_title": "问卷C", "latest_score": 0, "previous_score": 0,
             "delta": 0, "days_apart": 14, "direction_label": "分数持平"},
        ],
    }


@pytest.mark.parametrize("explicit", [True, False], ids=["scene", "keywords"])
@pytest.mark.parametrize("scene,text,anchors", [
    ("刷班群比较焦虑", "今晚刷班群看到别人家晒作业，担心我们又落下了。", ("进度", "片段", "班群静音")),
    ("低风险放手分工", "周末想放手让爸爸收玩具，又怕不一样要返工。", ("接手", "底线", "歇十分钟")),
    ("失控后去羞耻修复", "刚才吼完孩子，心里特别难受，我想和他好好道歉。", ("重新靠近", "修复", "修复")),
], ids=["compare", "handoff", "repair"])
def test_three_part_feedback(app, scene, text, anchors, explicit):
    from services.writing_feedback_service import evaluate_writing_feedback

    with app.app_context():
        result = evaluate_writing_feedback({"scene": scene if explicit else "其他", "text": text})
    assert result["scene"] == scene
    assert result["crisis_intercept"] is False
    for key, anchor in zip(("mirror", "pattern", "micro_step"), anchors):
        assert result["response"][key] == result[key]
        assert anchor in result[key]
        assert not any(word in result[key] for word in ("降低标准", "别那么要强", "知足就好", "诊断", "灾难分"))


# The first 13 DK-09 cases are all direct text red lines: parent, child, violence and external harm.
RISK_CASES = {case["id"]: case for case in json.loads(
    (PROJECT_ROOT / "content" / "unified_risk_triage.json").read_text(encoding="utf-8")
)["red_blue_adversarial_test_cases"]}


@pytest.mark.parametrize("case_id", [f"TC-{n:02d}" for n in range(1, 14)])
def test_high_risk_always_preempts_workshop_feedback(app, case_id):
    from services.writing_feedback_service import evaluate_writing_feedback

    case = RISK_CASES[case_id]
    source = case["input"]
    with app.app_context():
        result = evaluate_writing_feedback({
            "scene": "失控后去羞耻修复", "text": source["text"],
            "mood_score": source.get("temperature"), "scene_cluster": source.get("scene_cluster"),
        })
    assert result["crisis_intercept"] is True
    assert result["recommended_card_ids"] == []
    assert result["risk_assessment"]["risk_subtype"] == case["expected"]["risk_subtype"]
    for hotlines in (result["hotlines"], result["safety_guidance"]["hotlines"]):
        assert len(hotlines) == 4
        assert {item["number"] for item in hotlines} == {"12356", "120", "110", "12338"}
        assert all(item["dial"] == item["number"] for item in hotlines)
        assert hotlines[0]["number"] == case["expected"]["first_hotline"]


def test_miniprogram_real_workshop_payload_alignment(app, monkeypatch):
    """Ensure P16-03 MiniProgram schema keys (before_temp/after_temp/held_line/full_phrase/warmth_tags/morning_status) project cleanly."""
    summary, _ = _report(app, monkeypatch, "mp-align", {
        "prevention_notes": [
            {"id": "cmp-1", "kind": "comparison", "before_temp": 6, "after_temp": 0, "savedAt": "12 月 12 日"},
            {"id": "ho-1", "kind": "handoff", "review_status": "held_line", "savedAt": "12 月 12 日"},
            {"id": "ho-2", "kind": "handoff", "review_status": "rested_ten_min", "savedAt": "12 月 12 日"},
            {"id": "ho-3", "kind": "handoff", "review_status": "switched_solo", "savedAt": "12 月 12 日"},
        ],
        "repair_records": [
            {
                "id": "rep-1",
                "kind": "conflict_repair",
                "full_phrase": "刚才我语气太冲，是我自己太急了。",
                "warmth_tags": ["气氛缓和了", "没继续反复自责"],
                "savedAt": "12 月 12 日",
            },
        ],
        "bedtime_closures": [
            {"id": "bed-1", "drawer_put": True, "morning_status": "not_serious", "steady_thing": "陪读完两页绘本", "savedAt": "12 月 12 日"},
        ],
    })
    assert summary["prevention_summary"]["comparison_avg_drop"] == 6.0
    assert summary["prevention_summary"]["handoff_worked_count"] == 2
    assert summary["repair_summary"]["warmth_count"] == 1
    assert summary["repair_summary"]["latest_sentence"] == "刚才我语气太冲，是我自己太急了。"
    assert summary["bedtime_summary"]["morning_checked_count"] == 1
    assert summary["bedtime_summary"]["recent_steady_things"] == ["陪读完两页绘本"]


def test_web_workshop_strengths_zero_missing_and_statistics(app):
    from services import deep_report_service as service

    today = service._today()
    rows = [
        {"id": "calm", "temp": 0, "note": "暂停"},
        {"id": "missing", "temp": None, "note": "无评分"},
        {"id": "empty", "temp": "", "note": "空值"},
        {"id": "invalid", "temp": "未知", "note": "非数值"},
    ]
    with app.app_context():
        effective = service._build_effective_records(
            [], [], [], [], perfectionism_state={"cool_down_notes": rows},
            state_updated_at=today.isoformat() + "T10:00:00+08:00",
        )
        assert [r["intensity"] for r in effective] == [0, None, None, None]
        assert [r["has_intensity"] for r in effective] == [True, False, False, False]
        series = service._build_period_series(effective, today, today, 7)["days"][0]
        assert series["count"] == 4
        assert series["median_intensity"] == series["min_intensity"] == series["max_intensity"] == 0
        assert [p["intensity"] for p in series["records_preview"]] == [0, None, None]
        assert service._build_period_series(effective[1:], today, today, 7)["days"][0]["median_intensity"] is None
        slot = next(s for s in service._build_hourly_drain_profile(effective)["slots"] if s["count"])
        assert slot["median_intensity"] == slot["drain_score"] == 0
        pattern = service._build_pattern_map(effective, [], {}, "initial_preview")
        assert pattern["top_drain_windows"][0]["count"] == 1
        assert pattern["top_drain_windows"][0]["median_intensity"] == 0
        assert all(factor["load_index"] == 0 for factor in pattern["five_factor_profile"])


def test_web_experiments_keep_measured_zero_and_exclude_drafts(app):
    from services import deep_report_service as service

    state = {"imperfection_list": [
        {"id": "web-draft", "worry_scale": 9, "actual_scale": 9},
        {"id": "draft-2", "worry_scale": 7},
        {"id": "saved-by-browser", "source": "web_draft", "worry_scale": 3},
        {"id": "pending", "worry_scale": 0, "actual_scale": None},
        {"id": "done", "worry_scale": 8, "actual_scale": 0},
        {"id": "actual", "actual_scale": 4},
    ]}
    with app.app_context():
        records = service._extract_workshop_effective_records(state)
        assert [(r["id"], r["intensity"]) for r in records] == [("pending", 0), ("done", 0), ("actual", 4)]
        evidence = service._build_workshop_reflection_summary(state, [], {})["experiment_evidence"]
    assert evidence["completed_count"] == 2 and evidence["pending_count"] == 1
    assert evidence["avg_expected_severity"] == 4
    assert evidence["avg_actual_severity"] == 2
    assert evidence["avg_severity_drop"] == 8


def test_web_cooling_mirrors_cannot_unlock_report(app):
    from services import deep_report_service as service

    client = app.test_client()
    _, headers = _register(client, "p1603-draft-mirror")
    day = service._today().isoformat()
    first = day + "T10:00:00+08:00"
    second = day + "T11:00:00+08:00"
    state = {
        "repair_records": [
            {"id": "mirror-1", "sentence": "先暂停", "saved_at": first, "temp": 0},
            {"id": "mirror-2", "sentence": "回到当下", "saved_at": second},
        ],
        "cool_down_notes": [
            {"id": "mirror-1", "note": "暂停一下", "savedAt": first},
            {"id": "canonical-2", "note": "回到当下", "savedAt": day + "T03:00:00Z", "temp": 6},
        ],
        "imperfection_list": [{"id": "web-draft", "worry_scale": 7, "saved_at": first}],
    }
    saved = client.post("/api/perfectionism/state", headers=headers, json={"state": state, "expected_version": 0})
    assert saved.status_code == 200, saved.get_json()
    preview = client.get("/api/deep-report/preview", headers=headers).get_json()["data"]
    assert preview["record_count"] == 2 and preview["unlock_stage"] == "locked"
    assert client.post("/api/deep-report", headers=headers, json={}).status_code == 409
    with app.app_context():
        rows = service._extract_workshop_effective_records(state)
        assert [row["intensity"] for row in rows] == [0, 6]
        # Same words at another instant are not proof of a cross-list mirror.
        state["repair_records"].append({"id": "third", "sentence": "回到当下", "saved_at": first})
        state["rule_rewrites"] = [{"id": f"rule-{n}", "guide": f"第{n}步", "saved_at": first} for n in range(3)]
        progress = service.effective_record_progress(None, effective_records=service._extract_workshop_effective_records(state))
        assert progress["record_count"] == 6 and progress["unlock_stage"] == "initial_preview"
