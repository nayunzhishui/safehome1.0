"""Admin-09: consent, scoped practice reads, masked search and aggregate integrity."""

import importlib
import json
import re

import pytest

from test_p7_01_workbench_and_self_routes import app, get_data, insert

BASE = "/api/checkins"
DETAIL = BASE + "/admin/"
STAMP = "2026-12-01"
PHONE = "13812345678"
EMAIL = "synthetic@example.org"


def db():
    from database import connection_scope

    return connection_scope()


def page(app, actor="researcher", **filters):
    response = app.test_client().get(
        BASE, headers=app.test_headers[actor], query_string={"scope": "all", "view": "workbench", **filters},
    )
    assert response.status_code == 200, response.get_json()
    return response.get_json()["data"]


def assert_hidden(app, actor, checkin_id):
    for view in ("", "workbench"):
        data = page(app, actor, view=view, checkin_id=checkin_id)
        assert data["total"] == 0 and data["items"] == []
    response = app.test_client().get(DETAIL + checkin_id, headers=app.test_headers[actor])
    assert response.status_code == 404 and response.get_json()["error"]["code"] == "not_found"


@pytest.fixture
def practice(app):
    from services.field_crypto_service import encrypt_diary_fields

    with app.app_context(), db() as conn:
        conn.execute("""
            UPDATE checkins SET reflection=?, skip_reason=?, helpfulness_rating=?,
                request_hash='private-hash', client_submission_id='private-submission' WHERE id='c0'
        """, ("A%_ " + PHONE + " " + "练" * 165, EMAIL + " " + "停" * 125, "评分 " + PHONE + " " + EMAIL))
        conn.execute("UPDATE checkins SET card_id='other' WHERE id='c1'")
        event = encrypt_diary_fields({"event_description": "记录 " + PHONE + " " + "事" * 150})
        conn.execute("UPDATE emotion_diaries SET scene=?, event_description=? WHERE id='d0'",
                     ("家庭 " + EMAIL, event["event_description"]))
        conn.execute("UPDATE goals SET scene=?, smart_goal=? WHERE id='g0'",
                     ("亲子 " + PHONE, "目标 " + EMAIL + " " + "读" * 150))
        for key, cid, uid, status, level, stamp in (
            ("early", "c0", "p1", "pending", "low", "2024"),
            ("open", "c0", "p1", "pending", "medium", "2025"),
            ("closed", "c0", "p1", "closed", "high", STAMP),
            ("other", "c1", "p1", "closed", "medium", STAMP),
            ("unrelated", "c1", "p2", "pending", "high", STAMP),
        ):
            insert(conn, "risk_review_records", id=key, user_id=uid, source_type="checkin", source_id=cid,
                   review_status=status, risk_level=level, safety_route="human_review", priority="high",
                   due_at=STAMP, matched_categories_json='["test"]', created_at=stamp, updated_at=stamp)
    return app


def test_supervisor_assignment_and_empty_scope(app):
    empty = page(app, "supervisor")
    assert empty["total"] == empty["counts"]["total"] == 0
    assert empty["available_cards"] == [] and empty["workbench_summary"]["completion_rate"] == 0.0
    assert empty["workbench_summary"]["avg_delta"] is None
    assert_hidden(app, "supervisor", "c0")
    assert_hidden(app, "researcher", "c3")
    assert_hidden(app, "admin", "missing")
    with app.app_context(), db() as conn:
        insert(conn, "research_scope_assignments", id="supervised", enrollment_id="en-p1", actor_id="supervisor",
               assignment_role="supervisor", status="active", assigned_by="admin", created_at=STAMP, updated_at=STAMP)
    assert {item["id"] for item in page(app, "supervisor")["items"]} == {"c0", "c1"}
    assert get_data(app, DETAIL + "c0", "supervisor")["risk_summary"]["can_open_review"]
    assert_hidden(app, "supervisor", "c2")


@pytest.mark.parametrize("reason", ["withdrawn", "deleted"])
def test_consent_and_deletion_exclude_both_staff_reads(app, reason):
    anon = page(app)["items"][0]["anonymous_id"]
    with app.app_context(), db() as conn:
        if reason == "deleted":
            conn.execute("UPDATE users SET status='deleted' WHERE id='p1'")
        else:
            insert(conn, "consent_records", id="deny", user_id="p1", consent_type="research_authorization",
                   consent_version="v1", agreed=0, agreed_at=STAMP, created_at=STAMP)
    for role in ("researcher", "admin"):
        assert_hidden(app, role, "c0")
        assert page(app, role, anonymous_id=anon)["total"] == page(app, role, q=anon)["total"] == 0
        assert page(app, role)["counts"]["total"] == (0 if role == "researcher" else 2)
    if reason == "withdrawn":
        own = get_data(app, BASE, "p1")
        assert own["total"] == 2 and own["effective_cards"]


def test_showcase_preserves_formal_role_and_assignment(app, monkeypatch):
    routes = importlib.import_module("routes.checkins")
    app.config["RESEARCH_PARTICIPANT_SCOPE"] = "all"
    actor = {"id": "researcher", "role": "admin", "original_role": "researcher",
             "showcase_access": True, "showcase_full_access": True}
    monkeypatch.setattr(routes, "require_role", lambda *args, **kwargs: actor)
    assert_hidden(app, "researcher", "c2")
    assert not get_data(app, DETAIL + "c0", "researcher")["risk_summary"]["can_open_review"]
    actor.update(id="p1", original_role="parent")
    assert_hidden(app, "p1", "c0")


def test_masked_projection_and_scoped_filters(practice):
    data = page(practice, id="c0")
    assert data["counts"] == {
        "total": 2, "completed": 1, "skipped": 1, "avg_delta": 0.5, "worsened_count": 1, "completion_rate": 0.5,
    }
    assert data["workbench_summary"] == {
        "active_participants": 1, "high_risk_count": 1, "medium_risk_count": 1, "open_review_count": 1,
        "with_diary_count": 2, "cooling_count": 1, "worsened_count": 1, "completion_rate": 0.5, "avg_delta": 0.5,
    }
    row, = data["items"]
    assert data["available_cards"] == [
        {"card_id": "emotion_naming", "card_title": row["card_title"], "count": 1},
        {"card_id": "other", "card_title": "other", "count": 1},
    ]
    assert set(row) == {
        "id", "anonymous_id", "card_id", "card_title", "card_duration_minutes", "card_safety_level",
        "diary_id", "goal_id", "completed", "emotion_before", "emotion_after", "pre_intensity", "post_intensity",
        "intensity_delta", "helpfulness_rating", "reflection_excerpt", "skip_reason_excerpt", "identifiers_masked",
        "risk_level", "requires_review", "open_review", "review_id", "review_status", "safety_route", "created_at",
    }
    assert row["identifiers_masked"] == 4 and re.fullmatch(r"anon_[0-9a-f]{12}", row["anonymous_id"])
    assert len(row["reflection_excerpt"]) == 160 and len(row["skip_reason_excerpt"]) == 120
    assert row["goal_id"] == "g0" and row["intensity_delta"] == 2
    assert row["risk_level"] == "high" and row["open_review"] and row["requires_review"]
    assert row["review_id"] == "open" and row["review_status"] == "pending"
    assert not any(value in json.dumps(data) for value in (PHONE, EMAIL, "13812", "synthetic", "private-"))
    for params in (
        {"completed": ""}, {"worsened": "false"}, {"q": row["anonymous_id"][:10].upper()},
        {"anonymous_id": row["anonymous_id"]}, {"q": "c"},
    ):
        first = page(practice, **params, page_size=1)
        assert first["total"] == 2 and first["has_more"] and first["page"] == 1
        second = page(practice, **params, page_size=1, page=2)
        assert not second["has_more"] and second["offset"] == 1 and second["items"] != first["items"]
    for params in (
        {"q": "a%_"}, {"q": "%"}, {"q": "_"}, {"q": row["card_title"]}, {"q": "评分"},
        {"worsened": "TRUE"}, {"risk_level": "high"}, {"diary_id": "d0", "goal_id": "g0", "completed": "1"},
    ):
        assert [item["id"] for item in page(practice, **params)["items"]] == ["c0"]
    other, = page(practice, risk_level="medium")["items"]
    assert other["id"] == "c1" and other["requires_review"] and not other["open_review"]
    for raw in ("p1", PHONE, EMAIL, "13812", "synthetic"):
        assert page(practice, q=raw)["total"] == 0


def test_linked_detail_decryption_masking_and_persistent_audits(practice):
    page(practice, q="评分", limit=5)
    detail = get_data(practice, DETAIL + "c0", "researcher")
    assert not any(value in json.dumps(detail) for value in (
        "user_id", "request_hash", "client_submission_id", PHONE, EMAIL, "13812", "synthetic", "private-",
    ))
    item = detail["checkin"]
    assert item["identifiers_masked"] == 4
    assert len(item["reflection"]) > 160 and len(item["skip_reason"]) > 120
    assert item["goal_id"] == "g0" and item["anonymous_id"].startswith("anon_")
    assert detail["risk_summary"] == {
        "risk_level": "high", "requires_review": True, "open_review": True, "review_id": "open",
        "review_status": "pending", "safety_route": "human_review", "priority": "high", "due_at": STAMP,
        "matched_categories": ["test"], "can_open_review": False,
    }
    diary, goal = detail["linked_diary"], detail["linked_goal"]
    assert diary["id"] == "d0" and diary["event_excerpt"].startswith("记录 [手机号已去标识]")
    assert diary["scene"].endswith("[邮箱已去标识]")
    assert goal["id"] == "g0" and goal["smart_goal_excerpt"].startswith("目标 [邮箱已去标识]")
    assert goal["scene"].endswith("[手机号已去标识]")
    assert len(diary["event_excerpt"]) == len(goal["smart_goal_excerpt"]) == 140
    with practice.app_context(), db() as conn:
        assert conn.execute("""
            SELECT 1 FROM audit_logs WHERE action='checkin_detail_viewed' AND target_type='checkins'
            AND target_id='c0' AND actor_id='researcher'
        """).fetchone()
        audit = conn.execute("""
            SELECT metadata_json FROM audit_logs WHERE action='list_checkins_admin' AND target_type='checkins'
            AND target_id='all' AND actor_id='researcher'
        """).fetchone()
        assert json.loads(audit["metadata_json"]) == {
            "route": BASE, "limit": 5, "offset": 0, "row_count": 1, "view": "workbench", "has_keyword": True,
        }


def test_legacy_invalid_deltas_and_same_owner_relationships(app):
    with app.app_context(), db() as conn:
        conn.execute("UPDATE checkins SET emotion_after='unmeasured', diary_id='d2' WHERE id='c0'")
        conn.execute("UPDATE emotion_diaries SET goal_id='g2' WHERE id='d1'")
    data = page(app, checkin_id="c0")
    row, = data["items"]
    assert row["intensity_delta"] is None and row["goal_id"] is None
    assert page(app, worsened="1")["total"] == 0
    for summary in (data["counts"], data["workbench_summary"]):
        assert summary["avg_delta"] == -1.0 and summary["worsened_count"] == 0
    assert data["workbench_summary"]["cooling_count"] == 1
    assert page(app, goal_id="g2", diary_id="d2")["total"] == 0
    first = get_data(app, DETAIL + "c0", "researcher")
    assert first["linked_diary"] is None and first["linked_goal"] is None
    second = get_data(app, DETAIL + "c1", "researcher")
    assert second["linked_diary"]["id"] == "d1" and second["linked_goal"] is None


def test_legacy_self_and_staff_literal_search_and_validation(practice):
    own = get_data(practice, BASE + "?completed=", "p1")
    assert own["total"] == 2 and own["effective_cards"]
    legacy = page(practice, view="", completed="")
    assert legacy == {key: value for key, value in own.items() if key != "effective_cards"}
    assert {row["user_id"] for row in legacy["items"]} == {"p1"}
    assert any(PHONE in row["reflection"] for row in own["items"])
    client = practice.test_client()
    for keyword in ("%", "_", "A%_"):
        for actor, args in (("p1", {}), ("researcher", {"scope": "all"})):
            response = client.get(BASE, headers=practice.test_headers[actor], query_string={**args, "q": keyword})
            assert [row["id"] for row in response.get_json()["data"]["items"]] == ["c0"]
    for url in (BASE + "?view=workbench", BASE + "?scope=all&view=workbench", DETAIL + "c0"):
        assert client.get(url, headers=practice.test_headers["p1"]).status_code == 403
    for field, value in (
        ("view", "unknown"), ("completed", "yes"), ("worsened", "other"), ("risk_level", "bad"),
        ("anonymous_id", "anon_gggg"), ("q", "词" * 61), ("offset", 2**63),
    ):
        for view in ("", "workbench"):
            response = client.get(BASE, headers=practice.test_headers["admin"],
                                  query_string={"scope": "all", "view": view, field: value})
            assert response.status_code == 400, field
            error = response.get_json()["error"]
            assert error["code"] == "validation_error" and error["details"] == {"field": field}


def test_shared_filter_alias_and_batched_risk(practice):
    from services.checkin_query_service import (
        build_checkin_filter_clauses, checkin_workbench_summary, fetch_checkin_risk_map,
        resolve_checkin_anonymous_user_ids,
    )

    with practice.app_context(), db() as conn:
        for alias in ("d", "RR", "bad alias", "a.b"):
            with pytest.raises(ValueError):
                build_checkin_filter_clauses({}, table_alias=alias)
            with pytest.raises(ValueError):
                resolve_checkin_anonymous_user_ids(conn, "anon_1234", "1=1", [], table=alias)
        clauses, params = build_checkin_filter_clauses({"risk_level": "high", "goal_id": "g0", "q": "%"},
                                                      table_alias="c")
        rows = conn.execute("SELECT c.id FROM checkins c WHERE " + " AND ".join(clauses), params).fetchall()
        assert [row["id"] for row in rows] == ["c0"]
        assert checkin_workbench_summary(conn, "checkins.user_id = ?", ["p1"])["high_risk_count"] == 1
        ids = ["c3"] + [f"missing-{i}" for i in range(499)] + ["c0", "c1"]
        risks = fetch_checkin_risk_map(conn, ids)
        assert len(risks) == 502
        assert risks["c3"] == {
            "risk_level": "low", "requires_review": False, "open_review": False,
            "review_id": None, "review_status": None, "safety_route": None,
            "priority": None, "due_at": None, "matched_categories": [],
        }
        assert risks["c0"]["risk_level"] == "high" and risks["c1"]["risk_level"] == "medium"
