"""Admin-08: staff goal projections, access parity and participant compatibility."""

import importlib
import json
import re

import pytest

from test_p7_01_workbench_and_self_routes import app, get_data, insert


BASE = "/api/goals"
DETAIL = BASE + "/admin/"
STAMP = "2026-12-01"
PHONE = "13812345678"
EMAIL = "synthetic@example.org"


def db():
    from database import connection_scope

    return connection_scope()


def workbench(app, actor="researcher", **filters):
    response = app.test_client().get(
        BASE, headers=app.test_headers[actor], query_string={"scope": "all", "view": "workbench", **filters},
    )
    assert response.status_code == 200, response.get_json()
    return response.get_json()["data"]


def assert_hidden(app, actor, goal_id):
    for view in ("", "workbench"):
        data = workbench(app, actor, view=view, goal_id=goal_id)
        assert data["total"] == 0 and data["items"] == []
    response = app.test_client().get(DETAIL + goal_id, headers=app.test_headers[actor])
    assert response.status_code == 404 and response.get_json()["error"]["code"] == "not_found"


@pytest.fixture
def goals(app):
    with app.app_context(), db() as conn:
        conn.execute("""
            UPDATE goals SET status='done', scene=?, smart_goal=?, motivation=?, start_date=? WHERE id='g0'
        """, ("家庭" + EMAIL, "A%_" + "目标" * 76 + PHONE, "动机" * 58 + EMAIL, "日期" + PHONE))
        conn.execute("UPDATE goals SET scene='其他场景' WHERE id='g2'")
        for key, goal, owner, status, level, stamp in (
            ("first", "g0", "p1", "pending", "low", "2024"),
            ("open", "g0", "p1", "pending", "medium", "2025"),
            ("closed", "g0", "p1", "closed", "high", STAMP),
            ("other", "g1", "p1", "closed", "medium", STAMP),
            ("wrong", "g1", "p2", "pending", "high", STAMP),
        ):
            insert(conn, "risk_review_records", id=key, user_id=owner, source_type="goal", source_id=goal,
                   review_status=status, risk_level=level, safety_route="human_review", priority="high",
                   due_at=STAMP, matched_categories_json='["test"]', created_at=stamp, updated_at=stamp)
        conn.execute("UPDATE emotion_diaries SET goal_id='g0' WHERE id IN ('d1', 'd2')")
        insert(conn, "checkins", id="foreign", user_id="p2", diary_id="d0", card_id="test",
               completed=1, reflection="不可见", created_at="2099")
        for index in range(5):
            insert(conn, "checkins", id=f"extra{index}", user_id="p1", diary_id="d0", card_id="test",
                   completed=1, emotion_before=0, emotion_after=None if index == 0 else 0,
                   reflection=EMAIL + "看" * 84 + PHONE, created_at=f"2098-01-0{index + 1}")
    return app


def test_supervisor_assignment_scope_and_roles(app):
    empty = workbench(app, "supervisor")
    assert empty["counts"] == {"total": 0, "active": 0, "completed": 0, "paused": 0}
    assert not empty["available_scenes"] and empty["workbench_summary"]["completion_rate"] == 0.0
    assert_hidden(app, "supervisor", "g0")
    assert_hidden(app, "researcher", "g3")
    assert_hidden(app, "admin", "missing")
    with app.app_context(), db() as conn:
        insert(conn, "research_scope_assignments", id="supervised", enrollment_id="en-p1", actor_id="supervisor",
               assignment_role="supervisor", status="active", assigned_by="admin", created_at=STAMP, updated_at=STAMP)
    assert {item["id"] for item in workbench(app, "supervisor")["items"]} == {"g0", "g1"}
    assert get_data(app, DETAIL + "g0", "supervisor")["risk_summary"]["can_open_review"]
    assert_hidden(app, "supervisor", "g2")


@pytest.mark.parametrize("reason", ["withdrawn", "deleted"])
def test_research_consent_or_deletion_excludes_both_reads(app, reason):
    anon = workbench(app)["items"][0]["anonymous_id"]
    with app.app_context(), db() as conn:
        if reason == "deleted":
            conn.execute("UPDATE users SET status='deleted' WHERE id='p1'")
        else:
            insert(conn, "consent_records", id="deny", user_id="p1", consent_type="research_authorization",
                   consent_version="v1", agreed=0, agreed_at=STAMP, created_at=STAMP)
    for role in ("researcher", "admin"):
        assert_hidden(app, role, "g0")
        assert workbench(app, role, anonymous_id=anon)["total"] == 0
        assert workbench(app, role, q=anon)["total"] == 0
    if reason == "withdrawn":
        assert get_data(app, BASE, "p1")["total"] == 2


def test_showcase_preserves_formal_role_and_assignment(app, monkeypatch):
    routes = importlib.import_module("routes.goals")
    app.config["RESEARCH_PARTICIPANT_SCOPE"] = "all"
    actor = {"id": "researcher", "role": "admin", "original_role": "researcher",
             "showcase_access": True, "showcase_full_access": True}
    monkeypatch.setattr(routes, "require_role", lambda *args, **kwargs: actor)
    assert_hidden(app, "researcher", "g2")
    assert not get_data(app, DETAIL + "g0", "researcher")["risk_summary"]["can_open_review"]
    actor.update(id="p1", original_role="parent")
    assert_hidden(app, "p1", "g0")


def test_masked_projection_and_scoped_filters(goals):
    data = workbench(goals, id="g0")
    assert data["counts"] == {"total": 2, "active": 0, "completed": 2, "paused": 0}
    assert data["workbench_summary"] == {
        "active_participants": 1, "high_risk_count": 1, "medium_risk_count": 1,
        "open_review_count": 1, "with_checkins_count": 1, "completion_rate": 1.0,
    }
    assert data["available_scenes"] == ["home", "家庭[邮箱已去标识]"]
    row, = data["items"]
    assert row["identifiers_masked"] == 4 and re.fullmatch(r"anon_[0-9a-f]{12}", row["anonymous_id"])
    assert not {"user_id", "smart_goal", "motivation", "client_submission_id", "request_hash"} & row.keys()
    assert not any(text in json.dumps(data) for text in (EMAIL, PHONE, "13812", "synt"))
    assert len(row["smart_goal_excerpt"]) <= 160 and len(row["motivation_excerpt"]) <= 120
    assert (row["checkin_total"], row["checkin_completed"], row["diary_count"]) == (7, 6, 2)
    assert row["risk_level"] == "high" and row["open_review"] and row["requires_review"]
    assert row["review_id"] == "open" and row["review_status"] == "pending"
    for params in (
        {"status": "done"}, {"status": "completed"}, {"q": row["anonymous_id"][:10].upper()},
        {"anonymous_id": row["anonymous_id"]}, {"q": "g"},
    ):
        page = workbench(goals, **params, limit=1)
        assert page["total"] == 2 and page["has_more"]
        assert not workbench(goals, **params, limit=1, offset=1)["has_more"]
    for params in (
        {"q": "a%_"}, {"q": "目标"}, {"q": "g0"}, {"scene": row["scene"]}, {"risk_level": "high"},
    ):
        assert [item["id"] for item in workbench(goals, **params)["items"]] == ["g0"]
    other, = workbench(goals, risk_level="medium")["items"]
    assert other["id"] == "g1" and other["requires_review"] and not other["open_review"]
    for raw in ("p1", PHONE, EMAIL, "13812", "synthetic"):
        assert workbench(goals, q=raw)["total"] == 0
    assert workbench(goals, scene="家庭" + EMAIL)["total"] == 0


def test_detail_progress_masking_and_persistent_audits(goals):
    workbench(goals, q="家庭", limit=5)
    detail = get_data(goals, DETAIL + "g0", "researcher")
    assert not any(value in json.dumps(detail) for value in ("user_id", PHONE, EMAIL, "13812", "foreign"))
    assert detail["goal"]["smart_goal"].endswith("[手机号已去标识]")
    assert detail["goal"]["identifiers_masked"] == 4
    assert detail["risk_summary"] == {
        "risk_level": "high", "requires_review": True, "open_review": True, "review_id": "open",
        "review_status": "pending", "safety_route": "human_review", "priority": "high", "due_at": STAMP,
        "matched_categories": ["test"], "can_open_review": False,
    }
    assert detail["recent_diaries_count"] == 2
    assert detail["checkin_progress"] == {
        "total": 7, "completed": 6, "skipped": 1, "worsened_count": 1, "completion_rate": 6 / 7,
        "avg_delta": pytest.approx(1 / 6),
    }
    recent = detail["recent_checkins"]
    assert [row["id"] for row in recent] == [f"extra{i}" for i in reversed(range(5))]
    assert recent[-1]["intensity_delta"] is None and recent[0]["intensity_delta"] == 0
    assert all("reflection" not in row and len(row["reflection_excerpt"]) <= 100 for row in recent)
    blank = get_data(goals, DETAIL + "g1")
    assert blank["recent_checkins"] == [] and blank["recent_diaries_count"] == 0
    assert blank["checkin_progress"]["completion_rate"] == 0.0 and blank["checkin_progress"]["avg_delta"] is None
    assert blank["risk_summary"]["can_open_review"]
    with goals.app_context(), db() as conn:
        assert conn.execute("""
            SELECT 1 FROM audit_logs WHERE action='goal_detail_viewed' AND target_type='goals'
            AND target_id='g0' AND actor_id='researcher'
        """).fetchone()
        audit = conn.execute("""
            SELECT metadata_json FROM audit_logs WHERE action='list_goals_admin' AND target_type='goals'
            AND target_id='all' AND actor_id='researcher'
        """).fetchone()
        assert json.loads(audit["metadata_json"]) == {
            "route": BASE, "limit": 5, "offset": 0, "row_count": 1, "view": "workbench", "has_keyword": True,
        }


def test_legacy_owner_literal_search_and_validation(goals):
    own = get_data(goals, BASE, "p1")
    assert set(own) == {"items", "total", "counts", "limit", "offset"}
    assert own == get_data(goals, BASE + "?scope=all", "researcher")
    assert {row["user_id"] for row in own["items"]} == {"p1"}
    assert any(PHONE in row["smart_goal"] for row in own["items"])
    assert own["counts"]["completed"] == 2
    client = goals.test_client()
    for keyword in ("%", "_", "A%_"):
        response = client.get(BASE, headers=goals.test_headers["p1"], query_string={"q": keyword})
        assert [row["id"] for row in response.get_json()["data"]["items"]] == ["g0"]
    assert client.get(BASE + "?view=workbench", headers=goals.test_headers["p1"]).status_code == 403
    assert client.get(DETAIL + "g0", headers=goals.test_headers["p1"]).status_code == 403
    for field, value in (
        ("view", "invalid"), ("risk_level", "bad"), ("status", "off"), ("anonymous_id", "anon_gggg"),
        ("q", "词" * 61), ("offset", 2**63),
    ):
        response = client.get(BASE, headers=goals.test_headers["admin"],
                              query_string={"scope": "all", "view": "workbench", field: value})
        assert response.status_code == 400, field
        error = response.get_json()["error"]
        assert error["code"] == "validation_error" and error["details"] == {"field": field}


def test_shared_filter_alias_and_batched_risk(goals):
    from services.goal_query_service import build_goal_filter_clauses, fetch_goal_risk_map

    with goals.app_context(), db() as conn:
        clauses, params = build_goal_filter_clauses({"risk_level": "high", "status": "completed", "q": "%"},
                                                   table_alias="g")
        rows = conn.execute("SELECT g.id FROM goals g WHERE " + " AND ".join(clauses), params).fetchall()
        assert [row["id"] for row in rows] == ["g0"]
        ids = ["g3"] + [f"missing-{i}" for i in range(499)] + ["g0", "g1"]
        risks = fetch_goal_risk_map(conn, ids)
        assert len(risks) == 502 and not risks["g3"]["requires_review"]
        assert risks["g0"]["risk_level"] == "high" and risks["g1"]["risk_level"] == "medium"
