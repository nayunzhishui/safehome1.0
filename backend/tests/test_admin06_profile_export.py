"""Admin-06: profile filters, source-specific triage and redaction in SQLite exports."""

import json

import pytest

from test_p7_01_workbench_and_self_routes import app, insert


PROFILES = ("profile", "student_profiles")
CHILDREN = (("student_followups", "profile_followup"), ("sandplay", "sandplay_task"))


def export(app, kind, actor="admin", **query):
    return app.test_client().get(
        "/api/admin/export", headers=app.test_headers[actor],
        query_string={"type": kind, "format": "json", **query},
    )


def rows(response):
    assert response.status_code == 200, response.get_json()
    data = response.get_json()
    assert data["count"] == len(data["rows"])
    return data["rows"]


def needs_confirmation(response):
    assert response.status_code == 409 and "Content-Disposition" not in response.headers
    assert response.get_json()["error"]["code"] == "high_risk_export_confirmation_required"


def export_flags(app, kind):
    from database import connection_scope

    with app.app_context(), connection_scope() as conn:
        logs = conn.execute(
            "SELECT metadata_json FROM audit_logs WHERE action = ? ORDER BY sequence_no", ("export_" + kind,)
        ).fetchall()
    assert all("PRIVATE_" not in log["metadata_json"] for log in logs)
    meta = [json.loads(log["metadata_json"]) for log in logs]
    return [(entry["contains_high_risk"], entry["confirmed_high_risk_export"]) for entry in meta]


@pytest.mark.parametrize("actor", ("researcher", "supervisor"))
def test_profile_export_admin_only(app, actor):
    for kind in PROFILES:
        assert export(app, kind, actor=actor, confirm_high_risk="true").status_code == 403


@pytest.mark.parametrize("kind", PROFILES)
def test_filters_follow_latest_review_and_limit_before_confirmation(app, kind):
    from database import connection_scope

    with app.app_context(), connection_scope() as conn:
        conn.execute("UPDATE student_profiles SET confidence=0.8, requires_review=0 WHERE id='sp0'")
        conn.execute("UPDATE student_profiles SET round=0, profile_name='适应画像' WHERE id='sp1'")
        conn.execute("UPDATE student_profiles SET confidence=0.5, risk_level='medium', requires_review=1 WHERE id='sp2'")
        conn.execute("UPDATE student_profiles SET confidence=NULL WHERE id='sp3'")
        for suffix, status in (("a", "escalated"), ("b", "reviewed")):
            insert(conn, "profile_reviews", id="tie-" + suffix, profile_id="sp1", reviewer_id="admin",
                   review_status=status, review_decision="PRIVATE_decision_" + suffix,
                   created_at="2099-01-01", updated_at="2099-01-01")

    def ids(**query):
        return {row["id"] for row in rows(export(app, kind, **query))}

    assert ids(risk_level="low") == {"sp1", "sp3"}
    assert ids(low_confidence="true") == {"sp1"}
    assert ids(round=0) == ids(status_group="processed") == ids(review_status="reviewed") == {"sp1"}
    assert ids(q="适应") == ids(q="PRIVATE_decision_b") == {"sp1"}
    assert ids(q="PRIVATE_decision_a") == ids(review_status="escalated") == set()
    assert ids(risk_level="low", q="anon-p1", user_id="p1", low_confidence="yes", round=0,
               status_group="processed", review_status="reviewed") == {"sp1"}
    assert ids(user_id="p3", q="sp1") == set()
    assert ids(limit=1) == {"sp3"}
    assert ids(status_group="pending", confirm_high_risk="true") == {"sp0", "sp2"}
    assert ids(review_only="on", confirm_high_risk="true") == {"sp0", "sp1", "sp2"}
    for level, expected in (("high", "sp0"), ("medium", "sp2")):
        needs_confirmation(export(app, kind, risk_level=level))
        assert ids(risk_level=level, confirm_high_risk="true") == {expected}
    assert export_flags(app, kind)[-2:] == [(True, True), (True, True)]


@pytest.mark.parametrize("kind", PROFILES)
def test_invalid_profile_filters_are_not_ignored(app, kind):
    for field, value in (
        ("round", -1), ("round", 2**31), ("round", "1.5"), ("q", "字" * 61),
        ("risk_level", "urgent"), ("low_confidence", "maybe"),
        ("status_group", "invalid"), ("review_status", "invalid"),
    ):
        response = export(app, kind, **{field: value})
        assert response.status_code == 400 and "Content-Disposition" not in response.headers
        error = response.get_json()["error"]
        assert error["code"] == "validation_error" and error["details"]["field"] == field
    assert export_flags(app, kind) == []

    invalid_diary_risk = export(app, "diaries", risk_level="urgent", user_id="p3")
    assert invalid_diary_risk.status_code == 400 and "Content-Disposition" not in invalid_diary_risk.headers
    error = invalid_diary_risk.get_json()["error"]
    assert error["code"] == "validation_error" and error["details"]["field"] == "risk_level"
    assert export_flags(app, "diaries") == []

    assert len(rows(export(app, "diaries", round=-1, low_confidence="maybe",
                           status_group="invalid", review_status="invalid", user_id="p3"))) == 1


@pytest.mark.parametrize("kind", PROFILES)
def test_confirmation_does_not_restore_deleted_or_withdrawn_participants(app, kind):
    from database import connection_scope
    from services.consent_service import append_consent_event

    app.config["STRICT_RESEARCH_EXPORT_OPT_IN"] = True
    with app.app_context(), connection_scope() as conn:
        for uid, agreed in (("p1", True), ("p2", True), ("p3", True), ("p2", False)):
            append_consent_event(
                conn, actor_id=uid, subject_id=uid, consent_type="research_authorization",
                consent_version="synthetic-v1", agreed=agreed, source="participant_self",
            )
        conn.execute("UPDATE users SET status='deleted' WHERE id='p3'")
        conn.execute("UPDATE student_profiles SET risk_level='high' WHERE id IN ('sp2', 'sp3')")
    needs_confirmation(export(app, kind, risk_level="high"))
    result = rows(export(app, kind, risk_level="high", confirm_high_risk="true"))
    assert [row["id"] for row in result] == ["sp0"]
    assert export_flags(app, kind) == [(True, True)]


def add_child(conn, kind, source_id, created_at):
    # Even a high-risk parent and many symbols are not evidence of a child's risk.
    common = dict(id=source_id, user_id="p1", profile_id="sp0", created_at=created_at)
    if kind == "student_followups":
        insert(conn, "student_profile_followups", **common, round_no=1, fit="PRIVATE_fit",
               task_done="PRIVATE_task", text="PRIVATE_text", state_score=None)
    else:
        insert(conn, "student_sandplay_entries", **common, task_title="PRIVATE_title",
               reflection_text="PRIVATE_reflection", summary_json='{"symbol_count": 80}',
               scene_json='{"symbols": [{"x": 0.1234567, "y": 0.8765432}]}')


def triage(conn, module, source_id, level, review):
    insert(conn, "records", id=module + "-" + source_id, user_id="p1", module_type=module, source_id=source_id,
           data_json=json.dumps({"risk_level": level, "requires_review": review}),
           created_at="2026-01-01", updated_at="2026-01-01")


def redacted(response, kind):
    result = rows(response)
    for marker in ("PRIVATE_", "0.1234567", "0.8765432", '"p1"'):
        assert marker not in response.get_data(as_text=True)
    for row in result:
        assert not ({"user_id", "text", "reflection_text", "scene", "scene_json"} & row.keys())
        assert row["anonymous_id"].startswith("anon_")
        if kind == "student_followups":
            assert row["fit"] == row["task_done"] == "其他（已脱敏）"
            assert row["state_score"] is None
        else:
            assert row["task_title"] == "自定义表达任务（已脱敏）"
    return [row["id"] for row in result]


@pytest.mark.parametrize("kind,module", CHILDREN)
@pytest.mark.parametrize("level,review", [("high", False), ("low", True)])
def test_child_risk_and_redaction_use_selected_sources_only(app, kind, module, level, review):
    from database import connection_scope

    other = "sandplay_task" if module == "profile_followup" else "profile_followup"
    with app.app_context(), connection_scope() as conn:
        add_child(conn, kind, "new", "2026-01-02")
        add_child(conn, kind, "old", "2026-01-01")
        triage(conn, other, "new", "high", True)
        triage(conn, module, "old", level, review)
    assert redacted(export(app, kind, limit=1), kind) == ["new"]
    needs_confirmation(export(app, kind))
    assert redacted(export(app, kind, confirm_high_risk="true"), kind) == ["new", "old"]
    assert export_flags(app, kind) == [(False, False), (True, True)]


@pytest.mark.parametrize("kind,module", CHILDREN)
def test_adding_a_risk_record_while_rendering_stops_release(app, kind, module, monkeypatch):
    from database import connection_scope
    from routes import admin

    with app.app_context(), connection_scope() as conn:
        add_child(conn, kind, "child", "2026-01-01")
    render = admin._render_export_response

    def interleaved(*args, **kwargs):
        response = render(*args, **kwargs)
        with connection_scope() as other:
            triage(other, module, "child", "high", False)
        return response

    monkeypatch.setattr(admin, "_render_export_response", interleaved)
    response = export(app, kind)
    assert response.status_code == 409 and "Content-Disposition" not in response.headers
    assert response.get_json()["error"]["details"]["reason"] == "export_scope_changed"
    assert export_flags(app, kind) == []
