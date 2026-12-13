"""Admin-07: consent-aware staff feedback and scoped diary exports on synthetic SQLite data."""

import json
from importlib import import_module

import pytest

from test_p7_01_workbench_and_self_routes import app, insert


GENERATE = "/api/feedback/generate"
PRIVATE = ("event_description", "automatic_thought", "body_sensation", "behavior", "raw_text")


def audit(app, action):
    from database import connection_scope

    with app.app_context(), connection_scope() as conn:
        rows = conn.execute(
            "SELECT metadata_json FROM audit_logs WHERE action = ? ORDER BY sequence_no", (action,),
        ).fetchall()
    return [json.loads(row["metadata_json"]) for row in rows]


def feedback_ids(app):
    from database import connection_scope

    with app.app_context(), connection_scope() as conn:
        return {row["id"] for row in conn.execute("SELECT id FROM feedback_results").fetchall()}


def generate(app, actor, diary_id="d1"):
    return app.test_client().post(GENERATE, json={"diary_id": diary_id}, headers=app.test_headers[actor])


def withdraw(conn, uid):
    from services.consent_service import append_consent_event

    append_consent_event(
        conn, actor_id=uid, subject_id=uid, consent_type="research_authorization",
        consent_version="synthetic-v1", agreed=False, source="participant_self",
    )


def assert_denied(app, actor, *, reason="research_consent_withdrawn_or_scope_denied"):
    before = feedback_ids(app)
    response = generate(app, actor)
    assert response.status_code == 404 and response.get_json()["error"]["code"] == "not_found"
    assert feedback_ids(app) == before
    metadata = audit(app, "participant_object_scope_denied")[-1]
    assert metadata["path"] == GENERATE
    assert metadata["reason"] == reason


def test_withdrawal_stops_staff_generation_but_preserves_owner(app):
    from database import connection_scope

    assert generate(app, "admin").status_code == 201
    with app.app_context(), connection_scope() as conn:
        withdraw(conn, "p1")
    assert_denied(app, "admin")
    own = generate(app, "p1")
    assert own.status_code == 201
    assert own.get_json()["data"]["diary_id"] == "d1"
    assert own.get_json()["data"]["id"] in feedback_ids(app)


def test_deleted_participant_not_available_for_feedback(app):
    from database import connection_scope

    with app.app_context(), connection_scope() as conn:
        conn.execute("UPDATE users SET status = 'deleted' WHERE id = 'p1'")
    # Admin is rejected at the existing object guard. The assigned
    # researcher reaches the new record-eligibility check despite assignment.
    assert_denied(app, "admin", reason="not_found")
    assert_denied(app, "researcher")


def test_showcase_is_not_a_formal_assignment(app, monkeypatch):
    # Exercise a synthetic elevated context at both authorization steps.
    actor = dict(id="p2", role="admin", original_role="parent", showcase_access=True, showcase_full_access=True)
    for name in ("routes.auth_utils", "routes.feedback"):
        monkeypatch.setattr(import_module(name), "get_current_actor", lambda **kwargs: actor)
    assert_denied(app, "p2")


def test_exact_diary_filter_keeps_assignment_and_validates_length(app):
    def listing(value):
        return app.test_client().get(
            "/api/feedback", headers=app.test_headers["researcher"], query_string={"diary_id": value},
        )

    result = listing(" d1 ").get_json()["data"]
    assert result["total"] == 1 and [item["id"] for item in result["items"]] == ["f1"]
    for value in ("d", "d2", "a" * 120):
        assert listing(value).get_json()["data"]["total"] == 0
    assert listing("  ").get_json()["data"]["total"] == 2
    error = listing("a" * 121)
    assert error.status_code == 400 and error.get_json()["error"]["code"] == "validation_error"
    logs = audit(app, "feedback_results_viewed")
    assert [log["has_diary_filter"] for log in logs] == [True, True, True, True, False]
    assert all("diary_id" not in log for log in logs)


def export(app, **filters):
    return app.test_client().get(
        "/api/admin/export", headers=app.test_headers["admin"],
        query_string={"type": "diaries", "format": "json", **filters},
    )


def exported(response):
    assert response.status_code == 200, response.get_json()
    data = response.get_json()
    assert data["count"] == len(data["rows"])
    return data["rows"]


def review(conn, level="high"):
    insert(conn, "risk_review_records", id="review-d1", user_id="p1", source_type="diary",
           source_id="d1", risk_level=level, review_status="pending",
           created_at="2026-01-01", updated_at="2026-01-01")


def test_diary_filters_scope_before_selection_and_confirmation(app):
    from database import connection_scope

    with app.app_context(), connection_scope() as conn:
        conn.execute("""UPDATE emotion_diaries SET scene='school', parent_emotion='惊讶',
                        parent_emotion_intensity=7, created_at='2023-01-01T10:00:00', event_time='2021-09-09'
                        WHERE id='d1'""")
        conn.execute("UPDATE feedback_results SET risk_level='medium' WHERE id='f1'")
        insert(conn, "emotion_diaries", id="d4", user_id="p2", scene="home", event_description="合成",
               parent_emotion="担心", parent_emotion_intensity=0, created_at="2025-01-01", updated_at="2025-01-01")

    def ids(**query):
        return {row["id"] for row in exported(export(app, **query))}

    assert ids(scene="school") == ids(emotion="惊讶") == ids(goal_id="g1") == {"d1"}
    assert ids(min_intensity=7) == ids(high_intensity="yes") == ids(risk_level="medium") == {"d1"}
    assert ids(min_intensity=8) == set()
    assert ids(has_feedback="false") == {"d4"}
    assert ids(risk_level="low", has_feedback="true") == {"d2", "d3"}
    assert ids(id="d1") == ids(diary_id="d1") == ids(date_from="2023-01-01", date_to="2023-01-01") == {"d1"}
    anon = exported(export(app, id="d1"))[0]["anonymous_id"]
    assert ids(anonymous_id=anon[:-2].upper(), user_id="p2") == set()
    assert ids(anonymous_id=anon, confirm_high_risk="true") == {"d0", "d1"}
    assert ids(anonymous_id=anon[:-2], scene="school", emotion="惊讶", risk_level="medium",
               min_intensity=0, has_feedback="on", goal_id="g1") == {"d1"}
    logs = audit(app, "export_diaries")
    for key, value in (("scene", "school"), ("emotion", "惊讶"), ("risk_level", "medium"), ("min_intensity", "0")):
        assert logs[-1][key + "_filter"] == value
        assert logs[-2][key + "_filter"] is None


def test_invalid_diary_filters_do_not_widen_export(app):
    for key, value in (("anonymous_id", "p1"), ("high_intensity", "maybe"), ("has_feedback", "maybe"),
                       ("min_intensity", 11), ("risk_level", "urgent")):
        response = export(app, confirm_high_risk="true", **{key: value})
        assert response.status_code == 400 and "Content-Disposition" not in response.headers
        error = response.get_json()["error"]
        assert error["code"] == "validation_error" and error["details"]["field"] == key
    assert audit(app, "export_diaries") == []


@pytest.mark.parametrize("source,level", (("feedback", "high"), ("review", "high"), ("review", "medium")))
def test_confirmation_only_for_selected_risk_and_never_releases_raw_text(app, source, level):
    from database import connection_scope

    diary_id = "d0" if source == "feedback" else "d1"
    with app.app_context(), connection_scope() as conn:
        if source == "review":
            review(conn, level)
        conn.execute(
            "UPDATE emotion_diaries SET " + ", ".join(f"{key} = ?" for key in PRIVATE) + " WHERE id = ?",
            [*("PRIVATE_" + key for key in PRIVATE), diary_id],
        )
    filters = {"id": diary_id, "risk_level": level}
    denied = export(app, **filters)
    assert denied.status_code == 409 and "Content-Disposition" not in denied.headers
    assert denied.get_json()["error"]["code"] == "high_risk_export_confirmation_required"
    assert audit(app, "export_diaries") == []
    response = export(app, confirm_high_risk="true", **filters)
    row, = exported(response)
    assert row["id"] == diary_id and "user_id" not in row and "PRIVATE_" not in response.get_data(as_text=True)
    for key in PRIVATE:
        assert key not in row and row[key + "_length"] == len("PRIVATE_" + key)
    assert [item["id"] for item in exported(export(app, id="d2"))] == ["d2"]
    logs = audit(app, "export_diaries")
    assert [(log["contains_high_risk"], log["confirmed_high_risk_export"]) for log in logs] == [
        (True, True), (False, False),
    ]


def test_anonymous_selection_cannot_restore_research_consent(app):
    from database import connection_scope

    anonymous_id = exported(export(app, id="d1"))[0]["anonymous_id"]
    with app.app_context(), connection_scope() as conn:
        withdraw(conn, "p1")
    assert exported(export(app, anonymous_id=anonymous_id, confirm_high_risk="true")) == []


@pytest.mark.parametrize("change", ("add_review", "close_review", "feedback_upgrade"))
def test_risk_change_during_render_prevents_release_and_audit(app, monkeypatch, change):
    from database import connection_scope

    admin = import_module("routes.admin")
    if change == "close_review":
        with app.app_context(), connection_scope() as conn:
            review(conn)
    render = admin._render_export_response

    def interleaved(*args, **kwargs):
        response = render(*args, **kwargs)
        with connection_scope() as other:
            if change == "add_review":
                review(other)
            elif change == "close_review":
                other.execute("UPDATE risk_review_records SET review_status='closed' WHERE id='review-d1'")
            else:
                other.execute("UPDATE feedback_results SET risk_level='high' WHERE id='f1'")
        return response

    monkeypatch.setattr(admin, "_render_export_response", interleaved)
    response = export(app, id="d1", confirm_high_risk="true" if change == "close_review" else "false")
    assert response.status_code == 409 and "Content-Disposition" not in response.headers
    assert response.get_json()["error"]["details"]["reason"] == "export_scope_changed"
    assert audit(app, "export_diaries") == []
