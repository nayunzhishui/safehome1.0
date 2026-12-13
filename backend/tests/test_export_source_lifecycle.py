"""One verified export source must remain eligible through the release transaction."""

import pytest

from test_p7_03_export_inventory_and_smoke import app, export, insert


def _linked_record():
    from database import get_connection, now_iso

    with get_connection() as conn:
        timestamp = now_iso()
        insert(
            conn, "records", id="link", source_id="submission-A", user_id="parent",
            module_type="parent_assessment", export_allowed=1, data_json="{}",
            created_at=timestamp, updated_at=timestamp,
        )
        conn.commit()


@pytest.mark.parametrize(
    "query,change",
    [
        ({"type": "texts", "source": "diaries", "confirm_raw_text": 1},
         "DELETE FROM emotion_diaries WHERE id = 'diary-parent'"),
        ({"type": "long"}, "UPDATE parent_assessment_submissions SET export_allowed = 0"),
        ({"type": "raw_wide"}, "UPDATE parent_assessment_submissions SET research_consent = 0"),
        ({"type": "parent_assessments"}, "UPDATE parent_assessment_submissions SET user_id = 'student'"),
        ({"type": "records"}, "UPDATE parent_assessment_submissions SET export_allowed = 0"),
    ],
)
def test_removed_or_ineligible_source_stops_release(app, monkeypatch, query, change):
    from database import get_connection
    from routes import admin

    with app.app_context():
        _linked_record()
    original = admin._csv_safe_cell
    changed = False

    def interleaved(value):
        nonlocal changed
        if not changed:
            changed = True
            with get_connection() as other:
                other.execute(change)
                other.commit()
        return original(value)

    monkeypatch.setattr(admin, "_csv_safe_cell", interleaved)
    response = export(app, user_id="parent", **query)
    assert changed and response.status_code == 409
    assert "Content-Disposition" not in response.headers
    assert "PRIVATE_DIARY" not in response.get_data(as_text=True)
    with app.app_context(), get_connection() as conn:
        assert not conn.execute("SELECT 1 FROM audit_logs WHERE target_type = 'export'").fetchone()


def test_summary_and_raw_parent_exports_follow_the_same_per_sheet_permission(app):
    from database import get_connection

    with app.app_context(), get_connection() as conn:
        conn.execute("UPDATE parent_assessment_submissions SET research_consent = 0 WHERE id = 'submission-A'")
        conn.commit()
    for kind in ("raw_wide", "parent_assessments", "long"):
        response = export(app, type=kind, study_batch="A", format="json")
        assert response.status_code == 200 and response.get_json()["rows"] == []
