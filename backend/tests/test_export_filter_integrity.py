"""Each requested filter must narrow the export, or be rejected before export."""

import json

import pytest

from test_p7_03_export_inventory_and_smoke import app, export as _export


def export(app, **query):
    return _export(app, purpose="合成验证", **query)


def test_parent_long_and_wide_respect_user_as_well_as_batch(app):
    for kind in ("parent_assessments", "raw_wide", "long"):
        def get(user_id):
            return export(app, type=kind, user_id=user_id, study_batch="A", format="json").get_json()

        assert get("parent")["count"] > 0
        assert get("student")["count"] == 0


def test_unsupported_batch_cannot_silently_export_all_participants(app):
    from database import get_connection

    for kind, extra in (
        ("diaries", {}), ("assessment_items", {}), ("texts", {"source": "diaries", "confirm_raw_text": 1}),
    ):
        response = export(app, type=kind, study_batch="A", format="json", **extra)
        assert response.status_code == 400
        error = response.get_json()["error"]
        assert error["code"] == "validation_error"
        assert error["details"] == {"field": "study_batch", "reason": "invalid_export_filter"}
        assert "批次" in error["message"] and "Content-Disposition" not in response.headers
    with app.app_context(), get_connection() as conn:
        assert not conn.execute("SELECT id FROM audit_logs WHERE target_type = 'export'").fetchall()


@pytest.mark.parametrize("strict", [True, False])
def test_deleted_users_never_appear_even_with_previously_valid_consent(app, strict):
    from database import get_connection
    from services.consent_service import append_consent_event

    app.config["STRICT_RESEARCH_EXPORT_OPT_IN"] = strict
    with app.app_context(), get_connection() as conn:
        for user in ("parent", "student"):
            append_consent_event(
                conn, actor_id=user, subject_id=user, consent_type="research_authorization",
                consent_version="synthetic-v1", agreed=True, source="participant_self",
            )
        conn.execute("UPDATE users SET status = 'deleted' WHERE id = 'parent'")
        conn.commit()
    for kind, extra in (("diaries", {}), ("texts", {"source": "diaries", "confirm_raw_text": 1})):
        rows = export(app, type=kind, format="json", **extra).get_json()["rows"]
        assert len(rows) == 1 and "diary-student" in json.dumps(rows)
        assert "diary-parent" not in json.dumps(rows)
    assert export(app, type="raw_wide", format="json").get_json()["count"] == 0


def test_maximum_iso_calendar_day_does_not_overflow(app):
    result = export(app, format="json", date_to="9999-12-31")
    assert result.status_code == 200 and result.get_json()["count"] == 2


def test_text_export_rechecks_risk_after_render(app, monkeypatch):
    from database import get_connection, now_iso
    from routes import admin

    original = admin._render_export_response

    def interleaved(*args, **kwargs):
        response = original(*args, **kwargs)
        with get_connection() as conn:
            now = now_iso()
            conn.execute(
                """INSERT INTO risk_review_records
                   (id, user_id, source_type, source_id, risk_level, review_status, created_at, updated_at)
                   VALUES ('r-new', 'parent', 'diary', 'diary-parent', 'high', 'pending', ?, ?)""", (now, now),
            )
            conn.commit()
        return response

    monkeypatch.setattr(admin, "_render_export_response", interleaved)
    result = export(app, type="texts", source="diaries", confirm_raw_text=1)
    assert result.status_code == 409 and "Content-Disposition" not in result.headers
    assert result.get_json()["error"]["details"]["reason"] == "export_scope_changed"
    with app.app_context(), get_connection() as conn:
        assert not conn.execute("SELECT id FROM audit_logs WHERE target_type = 'export'").fetchall()


def test_nonempty_goals_do_not_qualify_for_empty_report_compatibility(app):
    assert _export(app, type="goals").status_code == 400
