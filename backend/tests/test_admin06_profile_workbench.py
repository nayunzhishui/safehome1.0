"""Admin-06: synthetic SQLite fixtures for separated participant and staff projections."""

import importlib
import json

import pytest

from test_p7_01_workbench_and_self_routes import app, get_data, insert


BASE = "/api/profile-results"
DETAIL = BASE + "/sp0"
READS = ("", "/visuals", "/followups", "/sandplay")
PRIVATE = "合成私密内容"
TEXT = PRIVATE + "担心担心"
STAMP = "2026-12-01"


def db():
    from database import connection_scope

    return connection_scope()


@pytest.fixture
def records(app):
    with app.app_context(), db() as conn:
        insert(conn, "research_scope_assignments", id="assigned-supervisor", enrollment_id="en-p1",
               actor_id="supervisor", assignment_role="supervisor", status="active", assigned_by="admin",
               created_at=STAMP, updated_at=STAMP)
        insert(conn, "profile_reviews", id="workbench-review", profile_id="sp0", reviewer_id="supervisor",
               review_status="in_progress", review_decision="待跟进", note=PRIVATE, created_at=STAMP, updated_at=STAMP)
        report = {"summary": "摘要", "mechanism": "机制", "escalation": "支持",
                  "first_task": PRIVATE, "integrative_path": {"detail": PRIVATE}}
        conn.execute("UPDATE student_profiles SET report_json=?, recommended_task_ids_json=?, scores_json=? WHERE id='sp0'",
                     (json.dumps(report), '["historical-card"]', json.dumps({"raw": PRIVATE})))
        scene = {"symbols": [{"type": "bridge", "x": 17, "y": 88}]}
        summary = {"symbol_count": 1, "stress_count": 0, "resource_count": 1, "category_counts": {"resource": 1},
                   "spatial_spread": 0, "observation": "资源线索", "note": PRIVATE}
        for i in (1, 2):
            insert(conn, "student_profile_followups", id=f"fu{i}", profile_id="sp0", user_id="p1", round_no=i,
                   state_score=None if i == 1 else 3, fit=PRIVATE if i == 1 else "像我",
                   task_done=PRIVATE if i == 1 else "已尝试", text=TEXT if i == 1 else None,
                   keywords_json=json.dumps([PRIVATE]), created_at=STAMP)
            insert(conn, "student_sandplay_entries", id=f"sa{i}", profile_id="sp0", user_id="p1",
                   task_title=PRIVATE if i == 1 else "沙盘式表达任务", reflection_text=TEXT if i == 1 else None,
                   scene_json=json.dumps(scene), summary_json=json.dumps(summary), created_at=STAMP)
        for module, source, risk, review in (("profile_followup", "fu1", "medium", True),
                                             ("sandplay_task", "sa1", "low", False),
                                             ("sandplay_task", "fu2", "high", True)):
            insert(conn, "records", id=f"triage-{source}", user_id="p1", module_type=module, source_id=source,
                   data_json=json.dumps({"risk_level": risk, "requires_review": review}), created_at=STAMP, updated_at=STAMP)
    return app


def test_owner_reads_preserve_full_shape_and_development_compatibility(records):
    client = records.test_client()
    for suffix in READS:
        owner = get_data(records, DETAIL + suffix, "p1")
        assert client.get(DETAIL + suffix + "?user_id=p1").get_json()["data"] == owner
    visuals = get_data(records, DETAIL + "/visuals", "p1")
    assert {"trends", "keywords", "pca", "radar"} == set(visuals)
    assert [v["state_score"] for v in visuals["trends"][1:]] == [None, 3]
    followups = get_data(records, DETAIL + "/followups", "p1")
    assert set(followups) == {"items"}
    assert followups["items"][0]["text"] == TEXT and followups["items"][0]["user_id"] == "p1"
    sand = get_data(records, DETAIL + "/sandplay", "p1")
    assert set(sand) == {"items"}
    item = next(row for row in sand["items"] if row["id"] == "sa1")
    assert item["reflection_text"] == TEXT and item["task_title"] == PRIVATE
    assert item["scene"] == json.loads(item["scene_json"])
    assert item["summary"] == json.loads(item["summary_json"])


@pytest.mark.parametrize("actor", ["researcher", "supervisor", "admin"])
def test_staff_reads_are_structured_source_specific_and_read_only(records, actor):
    visuals = get_data(records, DETAIL + "/visuals", actor)
    assert [v["state_score"] for v in visuals["trends"][1:]] == [None, 3]
    followups = get_data(records, DETAIL + "/followups", actor)
    assert "不直接展示自由文本原文" in followups["boundary_notice"]
    f1, f2 = followups["items"]
    assert f1 == {
        "id": "fu1", "profile_id": "sp0", "round_no": 1, "state_score": None, "created_at": STAMP,
        "fit_label": "其他（已脱敏）", "task_done_label": "其他（已脱敏）", "keywords": [{"word": "担心", "count": 2}],
        "has_text": True, "text_length": len(TEXT), "risk_level": "medium", "requires_review": True,
    }
    assert (f2["fit_label"], f2["task_done_label"], f2["state_score"]) == ("像我", "已尝试", 3)
    assert (f2["risk_level"], f2["requires_review"], f2["has_text"], f2["text_length"]) == (None, False, False, 0)
    sand = get_data(records, DETAIL + "/sandplay", actor)
    assert "不展示场景坐标明细与反思原文" in sand["boundary_notice"]
    s1, s2 = sorted(sand["items"], key=lambda row: row["id"])
    assert s1 == {
        "id": "sa1", "profile_id": "sp0", "created_at": STAMP, "task_title": "自定义表达任务（已脱敏）",
        "symbol_count": 1, "stress_count": 0, "resource_count": 1, "category_counts": {"resource": 1},
        "spatial_spread": 0, "observation": "资源线索", "has_reflection": True, "reflection_length": len(TEXT),
        "risk_level": "low", "requires_review": False,
    }
    assert (s2["risk_level"], s2["requires_review"], s2["task_title"]) == (None, False, "沙盘式表达任务")
    assert not s2["has_reflection"] and s2["reflection_length"] == 0
    assert PRIVATE not in json.dumps([visuals, followups, sand], ensure_ascii=False)
    for suffix, payload in (("followups", {"text": "测试"}),
                            ("sandplay", {"scene": {"symbols": [{"type": "bridge", "x": 40, "y": 60}]}})):
        denied = records.test_client().post(f"{DETAIL}/{suffix}", headers=records.test_headers[actor], json=payload)
        assert denied.status_code in (403, 404)


def test_scope_failures_never_fall_back_to_owner(app, monkeypatch):
    client = app.test_client()
    route = importlib.import_module("routes.profile")
    for suffix in READS:
        path = DETAIL + suffix + "?user_id=p1"
        assert client.get(path, headers=app.test_headers["p2"]).status_code == 404
        assert client.get(path, headers={"X-Admin-Token": "retired"}).status_code == 401
        assert client.get(BASE + "/missing" + suffix, headers=app.test_headers["admin"]).status_code == 404

    def no_owner(*args, **kwargs):
        pytest.fail("staff access must not use the participant branch")

    monkeypatch.setattr(route, "require_admin_or_owner", no_owner)
    for suffix in READS:
        for uid, pid, actor in (("p1", "sp0", "supervisor"), ("p2", "sp2", "researcher"), ("p3", "sp3", "researcher")):
            path = f"{BASE}/{pid}{suffix}?user_id={uid}"
            assert client.get(path, headers=app.test_headers[actor]).status_code == 403
    for flag in ({"showcase_access": True}, {"showcase_full_access": True},
                 {"original_role": "parent"}, {"legacy_auth": True}):
        actor = {"id": "admin", "role": "admin", **flag}
        monkeypatch.setattr(route, "require_role", lambda *a, **kw: actor)
        for suffix in READS:
            assert client.get(DETAIL + suffix, headers=app.test_headers["admin"]).status_code == 403


@pytest.mark.parametrize("reason", ["withdrawn", "deleted"])
def test_withdrawal_or_deletion_blocks_staff_even_when_assigned(records, reason):
    with records.app_context(), db() as conn:
        if reason == "withdrawn":
            insert(conn, "consent_records", id="withdraw", user_id="p1", consent_type="research_authorization",
                   consent_version="v1", agreed=0, agreed_at=STAMP, created_at=STAMP)
        else:
            conn.execute("UPDATE users SET status='deleted' WHERE id='p1'")
    for role in ("admin", "researcher", "supervisor"):
        for suffix in (*READS, "/reviews"):
            result = records.test_client().get(DETAIL + suffix + "?user_id=p1", headers=records.test_headers[role])
            assert result.status_code == 403
        assert get_data(records, BASE, role)["risk_counts"]["high"] == 0


def test_staff_read_audits_are_minimal_and_exclude_owner_reads(records):
    for suffix in READS[1:]:
        get_data(records, DETAIL + suffix, "p1")
        get_data(records, DETAIL + suffix, "researcher")
    get_data(records, DETAIL + "/reviews?page=1&page_size=5&q=担心", "researcher")
    expected = {
        "profile_visuals_viewed": {"profile_id": "sp0"},
        "profile_followups_viewed": {"profile_id": "sp0", "row_count": 2},
        "profile_sandplay_viewed": {"profile_id": "sp0", "row_count": 2},
        "profile_reviews_viewed": {"profile_id": "sp0", "page": 1, "page_size": 5, "row_count": 1},
    }
    with records.app_context(), db() as conn:
        for action, fields in expected.items():
            logs = conn.execute("SELECT actor_id, metadata_json FROM audit_logs WHERE action=?", (action,)).fetchall()
            assert [(r["actor_id"], json.loads(r["metadata_json"])) for r in logs] == [("researcher", fields)]


def test_filter_thresholds_unfiltered_totals_and_parameter_errors(app):
    with app.app_context(), db() as conn:
        conn.execute("UPDATE student_profiles SET risk_level='medium', confidence=0.5 WHERE id='sp2'")
        conn.execute("UPDATE student_profiles SET confidence=NULL WHERE id='sp3'")
    for flag in ("yes", "true", "on", "1"):
        result = get_data(app, BASE + "?low_confidence=" + flag)
        assert [item["id"] for item in result["items"]] == ["sp1", "sp0"]
        assert result["risk_counts"] == {"low": 2, "medium": 1, "high": 1}
        assert result["counts"] == {"total": 4, "high_risk": 1, "needs_review": 1, "low_confidence": 2}
    for flag in ("", "false", "0", "off", "no"):
        assert get_data(app, BASE + "?low_confidence=" + flag)["total"] == 4
    assert get_data(app, BASE + "?risk_level=medium")["items"][0]["id"] == "sp2"
    assert get_data(app, BASE + "?risk_level=medium&low_confidence=true")["total"] == 0
    assert get_data(app, BASE + "?risk_level=high&low_confidence=yes")["total"] == 1
    for path in (BASE + "?risk_level=invalid", BASE + "?low_confidence=maybe", BASE + "?view=workbench",
                 BASE + "?round=-1", BASE + "?round=2147483648", DETAIL + "?view=summary"):
        response = app.test_client().get(path, headers=app.test_headers["admin"])
        assert response.status_code == 400 and response.get_json()["error"]["code"] == "validation_error"


def test_compact_views_are_allowlisted_full_and_owner_views_are_unchanged(records):
    result = get_data(records, BASE + "?view=summary&q=待跟进")
    assert result["total"] == 1
    summary = result["items"][0]
    assert set(summary) == {"id", "anonymous_id", "round", "profile_code", "profile_name", "confidence", "risk_level",
                            "requires_review", "data_quality", "created_at", "updated_at", "latest_review"}
    assert summary["latest_review"] == {
        "id": "workbench-review", "review_status": "in_progress", "review_decision": "待跟进",
        "visible_to_student": 0, "created_at": STAMP, "reviewer_label": "督导",
    }
    detail = get_data(records, DETAIL + "?view=workbench")
    assert set(detail) == set(summary) | {"dimensions", "recommended_task_ids", "boundary_notice", "rules_version",
                                          "model_version", "model_type", "report_summary"}
    assert detail["report_summary"] == {"summary": "摘要", "mechanism": "机制", "escalation": "支持"}
    assert detail["recommended_task_ids"] == [] and detail["latest_review"] == summary["latest_review"]
    assert PRIVATE not in json.dumps([summary, detail], ensure_ascii=False)
    for path in (BASE, DETAIL):
        full = get_data(records, path)
        assert full == get_data(records, path + "?view=full")
        row = full if path == DETAIL else next(item for item in full["items"] if item["id"] == "sp0")
        assert row["user_id"] == "p1" and row["scores"]["raw"] == PRIVATE
        assert row["latest_review"]["note"] == PRIVATE
    owner = get_data(records, DETAIL, "p1")
    assert owner == get_data(records, DETAIL + "?view=workbench", "p1")
    assert owner["latest_review"] is None


def test_safe_labels_and_source_batches(records, monkeypatch):
    service = importlib.import_module("services.profile_query_service")
    loads = []

    def templates():
        loads.append(1)
        return {"default": {"title": "固定标题"}, "profiles": {"p": {"title": f"第{len(loads)}版"}}}

    monkeypatch.setattr(service, "load_sandplay_tasks", templates)
    normalize = service.normalize_sandplay_task_title
    with records.test_request_context():
        assert normalize(None) == "沙盘式表达任务"
        assert normalize("固定标题") == "固定标题" and normalize("第1版") == "第1版"
        assert normalize(PRIVATE) == "自定义表达任务（已脱敏）"
        assert len(loads) == 1
    with records.test_request_context():
        assert normalize("第1版") == "自定义表达任务（已脱敏）"
        assert normalize("第2版") == "第2版"
    assert service.normalize_followup_choice("fit", "  ") == "未填写"
    assert service.normalize_followup_choice("fit", "已完成") == "其他（已脱敏）"
    with records.app_context(), db() as conn:
        insert(conn, "records", id="duplicate", user_id="p1", module_type="profile_followup", source_id="fu1",
               data_json='{"risk_level":"high","requires_review":false}', created_at=STAMP, updated_at=STAMP)
        ids = [f"missing{i}" for i in range(1000)] + ["fu1", "fu2", "fu1"]
        assert service.fetch_source_risk_map(conn, "profile_followup", ids) == {
            "fu1": {"risk_level": "high", "requires_review": True},
        }
