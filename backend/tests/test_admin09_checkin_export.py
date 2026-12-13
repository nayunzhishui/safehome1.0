"""Admin-09: authorized check-in selection, de-identified export and risk release."""

import json
from importlib import import_module

import pytest

from test_p7_01_workbench_and_self_routes import app, insert


def export(app, **filters):
    return app.test_client().get(
        "/api/admin/export", headers=app.test_headers["admin"],
        query_string={"type": "checkins", "format": "json", **filters},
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
            "SELECT metadata_json FROM audit_logs WHERE action = 'export_checkins' ORDER BY sequence_no"
        ).fetchall()
    return [json.loads(row["metadata_json"]) for row in rows]


def review(conn, level="high"):
    insert(conn, "risk_review_records", id="review-c0", user_id="p1", source_type="checkin",
           source_id="c0", risk_level=level, review_status="pending",
           created_at="2026-01-01", updated_at="2026-01-01")


def test_checkin_export_intersects_filters_and_audits_selection(app):
    from database import connection_scope

    with app.app_context(), connection_scope() as conn:
        conn.execute("UPDATE checkins SET card_id='breathing', created_at='2023-01-01T23:59:59' WHERE id='c0'")
        conn.execute("UPDATE checkins SET created_at='2023-01-02T00:00:00' WHERE id='c1'")

    def ids(**filters):
        return {row["id"] for row in exported(export(app, **filters))}

    assert ids(completed="0") == {"c1"}
    assert ids(completed="true") == {"c0", "c2", "c3"}
    assert ids(worsened="1") == ids(card_id="breathing") == {"c0"}
    assert ids(diary_id="d1") == ids(goal_id="g1") == ids(checkin_id="c1") == ids(id="c1") == {"c1"}
    assert ids(worsened="false", completed="") == {"c0", "c1", "c2", "c3"}
    anon = exported(export(app, id="c0"))[0]["anonymous_id"]
    assert ids(anonymous_id=anon[:-2].upper()) == {"c0", "c1"}
    assert ids(anonymous_id=anon, user_id="p2") == set()
    assert ids(anonymous_id=anon, date_from="2023-01-01", date_to="2023-01-01") == {"c0"}
    filters = dict(completed="true", worsened="1", card_id="breathing", goal_id="g0",
                   diary_id="d0", risk_level="low")
    assert ids(**dict.fromkeys(filters, " ")) == {"c0", "c1", "c2", "c3"}
    assert ids(anonymous_id=anon, date_from="2023-01-01", date_to="2023-01-01", **filters) == {"c0"}
    blank, scoped = audit(app)[-2:]
    assert all(blank[f"{key}_filter"] is None for key in filters)
    assert all(scoped[f"{key}_filter"] == value for key, value in filters.items())
    assert scoped["date_from"] == scoped["date_to"] == "2023-01-01"
    assert scoped["row_count"] == 1 and scoped["contains_high_risk"] is False


def test_invalid_checkin_export_filters_never_release_or_audit(app):
    for key, value in (("anonymous_id", "p1"), ("anonymous_id", "anon_abc"), ("completed", "yes"),
                       ("worsened", "2"), ("risk_level", "urgent")):
        response = export(app, confirm_high_risk="true", **{key: value})
        assert response.status_code == 400 and "Content-Disposition" not in response.headers
        error = response.get_json()["error"]
        assert error["code"] == "validation_error" and error["details"]["field"] == key
    assert audit(app) == []


def test_research_withdrawal_excludes_even_confirmed_anonymous_checkins(app):
    from database import connection_scope
    from services.consent_service import append_consent_event

    anon = exported(export(app, id="c0"))[0]["anonymous_id"]
    with app.app_context(), connection_scope() as conn:
        review(conn)
        append_consent_event(
            conn, actor_id="p1", subject_id="p1", consent_type="research_authorization",
            consent_version="synthetic-v1", agreed=False, source="participant_self",
        )
    assert exported(export(app, anonymous_id=anon, confirm_high_risk="true")) == []
    assert audit(app)[-1]["contains_high_risk"] is False


@pytest.mark.parametrize("level", ("high", "medium"))
def test_selected_checkin_review_requires_confirmation_and_exports_only_safe_fields(app, level):
    from database import connection_scope

    with app.app_context(), connection_scope() as conn:
        review(conn, level)
        conn.execute("UPDATE checkins SET reflection='PRIVATE_TEXT', skip_reason='PRIVATE_REASON' WHERE id='c0'")
    denied = export(app, risk_level=level)
    assert denied.status_code == 409 and "Content-Disposition" not in denied.headers
    assert denied.get_json()["error"]["code"] == "high_risk_export_confirmation_required"
    assert audit(app) == []

    response = export(app, risk_level=level, confirm_high_risk="true")
    row, = exported(response)
    assert set(row) == {"id", "anonymous_id", "card_id", "diary_id", "completed", "emotion_before",
                        "emotion_after", "reflection_length", "created_at"}
    assert row["id"] == "c0" and row["anonymous_id"].startswith("anon_")
    assert row["reflection_length"] == len("PRIVATE_TEXT")
    assert "PRIVATE_" not in response.get_data(as_text=True)
    assert {item["id"] for item in exported(export(app, risk_level="low"))} == {"c1", "c2", "c3"}
    assert [(log["contains_high_risk"], log["confirmed_high_risk_export"]) for log in audit(app)] == [
        (True, True), (False, False),
    ]


def test_review_outside_selected_page_does_not_gate_checkin_export(app):
    from database import connection_scope

    with app.app_context(), connection_scope() as conn:
        review(conn)
        conn.execute("UPDATE checkins SET created_at='2020-01-01' WHERE id='c0'")
    row, = exported(export(app, user_id="p1", limit=1))
    assert row["id"] == "c1"
    log, = audit(app)
    assert log["row_count_before_limit"] == 2 and log["contains_high_risk"] is False


@pytest.mark.parametrize("change", ("add_review", "close_review"))
def test_changed_checkin_review_blocks_release_before_audit(app, monkeypatch, change):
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
                other.execute("UPDATE risk_review_records SET review_status='closed' WHERE id='review-c0'")
        return response

    monkeypatch.setattr(admin, "_render_export_response", interleaved)
    response = export(app, checkin_id="c0", confirm_high_risk="true" if change == "close_review" else "false")
    assert response.status_code == 409 and "Content-Disposition" not in response.headers
    assert response.get_json()["error"]["details"]["reason"] == "export_scope_changed"
    assert audit(app) == []
