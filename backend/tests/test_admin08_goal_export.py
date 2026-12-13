"""Admin-08 goal exports: authorized selection, review confirmation and release."""

import json
from importlib import import_module

import pytest

from test_p7_01_workbench_and_self_routes import app, insert


def export(app, **filters):
    return app.test_client().get(
        "/api/admin/export", headers=app.test_headers["admin"],
        query_string={"type": "goals", "format": "json", **filters},
    )


def exported(response):
    assert response.status_code == 200, response.get_json()
    data = response.get_json()
    assert data["count"] == len(data["rows"])
    return data["rows"]


def audit(app):
    from database import connection_scope

    with app.app_context(), connection_scope() as conn:
        rows = conn.execute(
            "SELECT metadata_json FROM audit_logs WHERE action = 'export_goals' ORDER BY sequence_no"
        ).fetchall()
    return [json.loads(row["metadata_json"]) for row in rows]


def review(conn, level="high"):
    insert(conn, "risk_review_records", id="review-g1", user_id="p1", source_type="goal",
           source_id="g1", risk_level=level, review_status="pending",
           created_at="2026-01-01", updated_at="2026-01-01")


def test_scoped_goal_filters_and_masked_audit(app):
    from database import connection_scope

    scene = "school synthetic@example.org"
    with app.app_context(), connection_scope() as conn:
        conn.execute("UPDATE goals SET scene=?, created_at='2023-01-01T10:00:00' WHERE id='g1'", (scene,))
        insert(conn, "goals", id="g4", user_id="p2", scene="school", smart_goal="test",
               status="done", created_at="2024-01-01", updated_at="2024-01-01")

    def ids(**filters):
        return {row["id"] for row in exported(export(app, **filters))}

    assert ids(status="done") == ids(status="completed") == {"g1", "g4"}
    assert ids(status="active") == {"g0", "g3"}
    assert ids(status="paused") == {"g2"}
    assert ids(scene=scene) == ids(id="g1") == ids(goal_id="g1") == {"g1"}
    assert ids(date_from="2023-01-01", date_to="2023-01-01") == {"g1"}
    anon = exported(export(app, id="g1"))[0]["anonymous_id"]
    assert ids(anonymous_id=anon[:-2].upper()) == {"g0", "g1"}
    assert ids(anonymous_id=anon, user_id="p2") == set()
    assert ids(anonymous_id=anon, status="done", scene=scene, risk_level="low") == {"g1"}
    blank, scoped = audit(app)[-2:]
    assert all(blank[key] is None for key in ("status_filter", "scene_filter", "risk_level_filter"))
    assert scoped["status_filter"] == "done" and scoped["risk_level_filter"] == "low"
    assert scoped["scene_filter"].startswith("school ") and "synthetic@example.org" not in scoped["scene_filter"]


def test_invalid_goal_filters_never_release_or_audit(app):
    for key, value in (("anonymous_id", "p1"), ("anonymous_id", "anon_abc"),
                       ("status", "pending"), ("risk_level", "urgent")):
        response = export(app, confirm_high_risk="true", **{key: value})
        assert response.status_code == 400 and "Content-Disposition" not in response.headers
        error = response.get_json()["error"]
        assert error["code"] == "validation_error" and error["details"]["field"] == key
    assert audit(app) == []


def test_withdrawal_blocks_even_confirmed_anonymous_goal_export(app):
    from database import connection_scope
    from services.consent_service import append_consent_event

    anon = exported(export(app, id="g1"))[0]["anonymous_id"]
    with app.app_context(), connection_scope() as conn:
        review(conn)
        append_consent_event(
            conn, actor_id="p1", subject_id="p1", consent_type="research_authorization",
            consent_version="synthetic-v1", agreed=False, source="participant_self",
        )
    assert exported(export(app, anonymous_id=anon, confirm_high_risk="true")) == []
    assert audit(app)[-1]["contains_high_risk"] is False


@pytest.mark.parametrize("level", ("high", "medium"))
def test_confirm_selected_review_only_and_release_lengths(app, level):
    from database import connection_scope

    with app.app_context(), connection_scope() as conn:
        review(conn, level)
        conn.execute("UPDATE goals SET smart_goal='PRIVATE_GOAL', motivation='PRIVATE_REASON' WHERE id='g1'")
    denied = export(app, risk_level=level)
    assert denied.status_code == 409 and "Content-Disposition" not in denied.headers
    assert denied.get_json()["error"]["code"] == "high_risk_export_confirmation_required"
    assert audit(app) == []

    response = export(app, confirm_high_risk="true", risk_level=level)
    row, = exported(response)
    assert row["id"] == "g1" and row["anonymous_id"].startswith("anon_")
    assert {"smart_goal", "motivation", "user_id"}.isdisjoint(row)
    assert row["smart_goal_length"] == len("PRIVATE_GOAL")
    assert row["motivation_length"] == len("PRIVATE_REASON")
    assert "PRIVATE_" not in response.get_data(as_text=True)
    assert {item["id"] for item in exported(export(app, risk_level="low"))} == {"g0", "g2", "g3"}
    assert [item["id"] for item in exported(export(app, status="paused"))] == ["g2"]
    assert [(log["contains_high_risk"], log["confirmed_high_risk_export"]) for log in audit(app)] == [
        (True, True), (False, False), (False, False),
    ]


def test_review_outside_selected_page_does_not_gate_goal_export(app):
    from database import connection_scope

    with app.app_context(), connection_scope() as conn:
        review(conn)
        conn.execute("UPDATE goals SET created_at='2020-01-01' WHERE id='g1'")
    row, = exported(export(app, user_id="p1", limit=1))
    assert row["id"] == "g0"
    log, = audit(app)
    assert log["row_count_before_limit"] == 2 and log["contains_high_risk"] is False


@pytest.mark.parametrize("change", ("add_review", "close_review"))
def test_changed_goal_review_stops_release_before_audit(app, monkeypatch, change):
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
                review(other, "medium")
            else:
                other.execute("UPDATE risk_review_records SET review_status='closed' WHERE id='review-g1'")
        return response

    monkeypatch.setattr(admin, "_render_export_response", interleaved)
    response = export(app, goal_id="g1", confirm_high_risk="true" if change == "close_review" else "false")
    assert response.status_code == 409 and "Content-Disposition" not in response.headers
    assert response.get_json()["error"]["details"]["reason"] == "export_scope_changed"
    assert audit(app) == []
