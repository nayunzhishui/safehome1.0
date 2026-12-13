"""Admin-07. Synthetic, isolated staff diary and owner compatibility checks."""

import importlib
import json
import re

import pytest

from test_p7_01_workbench_and_self_routes import app, get_data, insert


BASE = "/api/diaries"
DETAIL = BASE + "/admin/"
DAY = "2024-02-29"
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


def assert_hidden(app, diary_id, actor):
    assert workbench(app, actor, diary_id=diary_id)["items"] == []
    response = app.test_client().get(DETAIL + diary_id, headers=app.test_headers[actor])
    assert response.status_code == 404 and response.get_json()["error"]["code"] == "not_found"


@pytest.fixture
def diaries(app):
    from services.field_crypto_service import encrypt_field

    with app.app_context(), db() as conn:
        conn.execute("""
            UPDATE emotion_diaries SET event_description=?, raw_text=?, scene=?, event_time=?,
                parent_emotion_intensity=9, child_emotion_intensity=0, child_emotion='困惑' WHERE id='d0'
        """, (encrypt_field("记录" * 78 + PHONE), encrypt_field("隐藏片段 " + EMAIL), "家庭" + EMAIL, DAY))
        conn.execute("UPDATE emotion_diaries SET parent_emotion_intensity=0 WHERE id='d1'")
        conn.execute("UPDATE emotion_diaries SET scene='未授权场景' WHERE id='d2'")
        conn.execute("UPDATE goals SET smart_goal=?, scene=? WHERE id='g0'", ("目标" + PHONE, EMAIL))
        conn.execute("DELETE FROM feedback_results WHERE id='f1'")
        for key, status, level, stamp in (
            ("open", "pending", "medium", "2024-02-01"), ("closed", "closed", "high", DAY),
        ):
            insert(conn, "risk_review_records", id=key, user_id="p1", source_type="diary", source_id="d0",
                   review_status=status, risk_level=level, safety_route="human_review", priority="high",
                   due_at=DAY, matched_categories_json='["test"]', created_at=stamp, updated_at=stamp)
        insert(conn, "feedback_results", id="old", user_id="p1", diary_id="d0", tags_json="[]",
               supportive_feedback="旧反馈", recommended_card_ids_json="[]", risk_level="medium", created_at="2001")
        conn.execute("UPDATE feedback_results SET supportive_feedback=?, risk_level='low' WHERE id='f0'", (EMAIL,))
        for key, state in (("ledger-a", "visible"), ("ledger-b", "withdrawn")):
            insert(conn, "feedback_ledger", id=key, user_id="p1", source_type="instant_feedback", source_id="f0",
                   content_version="v1", evaluation="matches", reason_code=key, review_status="recorded",
                   participant_status=state, created_at="2099", updated_at="2099")
        cards = conn.execute("SELECT id, type, title, duration_minutes FROM training_cards ORDER BY id DESC LIMIT 2")
        app.expected_cards = [dict(card) for card in cards]
        assert len(app.expected_cards) == 2
        conn.execute("UPDATE feedback_results SET recommended_card_ids_json=? WHERE id='f0'",
                     (json.dumps([card["id"] for card in app.expected_cards]),))
        # Wrong-owner links must never contaminate the approved diary.
        insert(conn, "feedback_results", id="wrong", user_id="p2", diary_id="d1", tags_json="[]",
               supportive_feedback="另一个人", recommended_card_ids_json="[]", risk_level="high", created_at="2099")
        conn.execute("UPDATE emotion_diaries SET goal_id='g2' WHERE id='d1'")
    return app


def test_summary_projection_search_and_filters(diaries):
    listing = workbench(diaries, limit=1, diary_id="d0")
    assert listing["total"] == 1 and not listing["has_more"]
    assert listing["counts"] == {"total": 2, "high_intensity": 1, "with_child_emotion": 1}
    assert listing["workbench_summary"] == {
        "active_participants": 1, "avg_intensity": 4.5, "high_risk_count": 1,
        "medium_risk_count": 0, "open_review_count": 1, "with_feedback_count": 1,
    }
    assert listing["available_scenes"] == ["home", "家庭[邮箱已去标识]"]
    row = listing["items"][0]
    assert re.fullmatch(r"anon_[a-f0-9]{12}", row["anonymous_id"])
    assert row["child_emotion_intensity"] == 0 and row["identifiers_masked"] == 3
    assert row["open_review"] and row["requires_review"] and row["risk_level"] == "high"
    assert row["has_feedback"] and row["latest_feedback_id"] == "f0" and row["latest_feedback_risk_level"] == "low"
    assert len(row["event_excerpt"]) <= 160 and "1381" not in row["event_excerpt"]
    assert not {"event_description", "raw_text", "client_submission_id", "request_hash"} & row.keys()
    assert all(word not in json.dumps(listing) for word in ("user_id", PHONE, EMAIL))
    anon = row["anonymous_id"]
    for filters in (
        {"min_intensity": 9}, {"high_intensity": "on"}, {"risk_level": "high"}, {"has_feedback": 1},
        {"goal_id": "g0"}, {"date": DAY}, {"date_from": DAY, "date_to": DAY}, {"id": "d0"},
        {"q": "d0"}, {"q": "隐藏片段"}, {"q": "困惑"}, {"q": "家庭"},
    ):
        assert [row["id"] for row in workbench(diaries, **filters)["items"]] == ["d0"], filters
    for filters in ({"scene": "home"}, {"has_feedback": 0}, {"risk_level": "low"}):
        item, = workbench(diaries, **filters)["items"]
        assert item["id"] == "d1" and not item["has_feedback"]
        assert item["parent_emotion_intensity"] == 0 and item["child_emotion_intensity"] is None
    for filters in ({"anonymous_id": anon[:15].upper()}, {"q": anon}, {"q": "担心"}, {"emotion": "担心"}):
        assert workbench(diaries, **filters)["total"] == 2
    for query in ("p1", PHONE, EMAIL):
        assert workbench(diaries, q=query)["total"] == 0
    assert workbench(diaries, risk_level="medium")["total"] == 0
    assert workbench(diaries, "admin", anonymous_id=anon)["total"] == 2
    assert workbench(diaries, limit=1)["has_more"]
    assert not workbench(diaries, limit=1, offset=1)["has_more"]


def test_detail_aggregation_and_audits(diaries):
    workbench(diaries, q="记录")
    detail = get_data(diaries, DETAIL + "d0", "researcher")
    assert not any(value in json.dumps(detail) for value in ("user_id", EMAIL, PHONE, "client_submission_id"))
    assert detail["diary"]["raw_text"] == "隐藏片段 [邮箱已去标识]"
    assert detail["linked_goal"]["smart_goal_excerpt"] == "目标[手机号已去标识]"
    assert detail["feedback_count"] == 2
    feedback = detail["latest_feedback"]
    assert feedback["id"] == "f0" and feedback["recommended_cards"] == diaries.expected_cards
    assert (feedback["evaluation"], feedback["evaluation_reason_code"], feedback["evaluation_review_status"]) == (
        "matches", "ledger-a", "recorded",
    )
    assert detail["risk_summary"] == {
        "risk_level": "high", "requires_review": True, "open_review": True, "review_id": "open",
        "review_status": "pending", "safety_route": "human_review", "priority": "high", "due_at": DAY,
        "matched_categories": ["test"], "can_open_review": False,
    }
    assert not detail["can_generate_feedback"] and detail["generate_feedback_blocked_reason"] == "high_risk_review_active"
    assert get_data(diaries, DETAIL + "d0")["risk_summary"]["can_open_review"]
    blank = get_data(diaries, DETAIL + "d1")
    assert blank["linked_goal"] is None and blank["latest_feedback"] is None and blank["feedback_count"] == 0
    assert blank["can_generate_feedback"] and blank["generate_feedback_blocked_reason"] is None
    with diaries.app_context(), db() as conn:
        assert conn.execute("""
            SELECT 1 FROM audit_logs WHERE action='diary_detail_viewed' AND target_type='emotion_diaries'
            AND target_id='d0' AND actor_id='researcher'
        """).fetchone()
        meta = conn.execute("SELECT metadata_json FROM audit_logs WHERE action='list_diaries_admin'").fetchone()
        info = json.loads(meta["metadata_json"])
        assert info["view"] == "workbench" and info["has_keyword"] is True and "记录" not in info.values()
        conn.execute("UPDATE risk_review_records SET review_status='closed' WHERE id='open'")
    closed = get_data(diaries, DETAIL + "d0")
    assert not closed["risk_summary"]["open_review"] and closed["risk_summary"]["review_id"] == "closed"
    assert closed["generate_feedback_blocked_reason"] == "already_has_feedback"


def test_empty_scope_legacy_and_errors(app):
    empty = workbench(app, "supervisor")
    assert empty["total"] == 0 and empty["workbench_summary"]["avg_intensity"] is None
    assert not empty["available_scenes"] and not empty["has_more"]
    owner = get_data(app, BASE, "p1")
    assert set(owner) == {"items", "total", "limit", "offset"}
    assert all(row["user_id"] == "p1" and "event_description" in row for row in owner["items"])
    legacy = get_data(app, BASE + "?scope=all", "researcher")
    assert legacy["items"] == owner["items"] and set(legacy["counts"]) == {"total", "high_intensity", "with_child_emotion"}
    client = app.test_client()
    assert client.get(BASE + "?view=workbench", headers=app.test_headers["p1"]).status_code == 403
    assert client.get(DETAIL + "d0", headers=app.test_headers["p1"]).status_code == 403
    for field, value in (
        ("view", "other"), ("date", "2023-02-29"), ("date_from", "2024-03-01"), ("date_to", "2024-3-1"),
        ("risk_level", "invalid"), ("min_intensity", "11"), ("high_intensity", "sometimes"),
        ("has_feedback", "maybe"), ("anonymous_id", "anon_ghi"),
    ):
        response = client.get(BASE, headers=app.test_headers["admin"],
                              query_string={"scope": "all", "date_to": DAY, field: value})
        assert response.status_code == 400, field
        error = response.get_json()["error"]
        assert error["code"] == "validation_error" and error["details"]["field"] == field


@pytest.mark.parametrize("reason", ["withdrawn", "deleted"])
def test_record_scope_matches_across_reads(app, reason):
    assert_hidden(app, "d2", "researcher")
    assert_hidden(app, "d3", "researcher")
    assert_hidden(app, "missing", "admin")
    foreign = workbench(app, "admin", id="d2")["items"][0]["anonymous_id"]
    assert workbench(app, anonymous_id=foreign)["total"] == 0
    with app.app_context(), db() as conn:
        if reason == "deleted":
            conn.execute("UPDATE users SET status='deleted' WHERE id='p1'")
        else:
            insert(conn, "consent_records", id="deny", user_id="p1", consent_type="research_authorization",
                   consent_version="v1", agreed=0, agreed_at=DAY, created_at=DAY)
    for role in ("researcher", "admin"):
        assert_hidden(app, "d0", role)
    if reason == "withdrawn":
        assert get_data(app, BASE, "p1")["total"] == 2


def test_showcase_does_not_expand_formal_rights(app, monkeypatch):
    routes = importlib.import_module("routes.diaries")
    app.config["RESEARCH_PARTICIPANT_SCOPE"] = "all"
    actor = {"role": "admin", "id": "researcher", "original_role": "researcher",
             "showcase_access": True, "showcase_full_access": True}
    monkeypatch.setattr(routes, "require_role", lambda *args, **kwargs: actor)
    assert_hidden(app, "d2", "researcher")
    assert not get_data(app, DETAIL + "d0", "researcher")["risk_summary"]["can_open_review"]
    actor.update(id="p1", original_role="parent")
    assert_hidden(app, "d0", "p1")


def test_keyword_limit_applied_before_decryption_and_paging(app):
    from services.diary_query_service import fetch_diary_risk_map

    ids = [f"keyword-{i:03}" for i in range(501)]
    with app.app_context(), db() as conn:
        conn.executemany("""
            INSERT INTO emotion_diaries (id, user_id, scene, event_description, parent_emotion,
                                         parent_emotion_intensity, created_at, updated_at)
            VALUES (?, 'p1', 'search', ?, '担心', 0, ?, ?)
        """, [(key, "v1:unreadable" if i == 0 else "目标片段", DAY, DAY) for i, key in enumerate(ids)])
        conn.execute("UPDATE feedback_results SET diary_id=?, risk_level='medium' WHERE id='f1'", (ids[-1],))
        risk = fetch_diary_risk_map(conn, ids)
        assert len(risk) == 501 and risk[ids[-1]]["risk_level"] == "medium"
    last = workbench(app, q="目标", scene="search", offset=499, limit=10)
    assert last["keyword_scan_limit"] == 500 and last["keyword_truncated"] and last["total"] == 500
    assert not last["has_more"] and [row["id"] for row in last["items"]] == [ids[1]]
    assert workbench(app, risk_level="medium")["items"][0]["id"] == ids[-1]
