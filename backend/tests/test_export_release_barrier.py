"""Export is successful only after serialization, a current permission check and an audit."""

import json

import pytest

from test_p7_03_export_inventory_and_smoke import app, export


def _consent(conn, user, agreed):
    from services.consent_service import append_consent_event

    append_consent_event(
        conn, actor_id=user, subject_id=user, consent_type="research_authorization",
        consent_version="synthetic-v1", agreed=agreed, source="participant_self",
    )


def _export_audits(app):
    from database import get_connection

    with app.app_context(), get_connection() as conn:
        return conn.execute("SELECT metadata_json FROM audit_logs WHERE target_type = 'export'").fetchall()


@pytest.mark.parametrize("strict", [True, False])
@pytest.mark.parametrize("action", ["withdraw", "delete"])
def test_permission_changes_while_rendering_prevent_a_successful_export(app, monkeypatch, strict, action):
    from database import get_connection
    from routes import admin

    app.config["STRICT_RESEARCH_EXPORT_OPT_IN"] = strict
    with app.app_context(), get_connection() as conn:
        _consent(conn, "parent", True)
        conn.commit()

    original = admin._csv_safe_cell
    changed = False

    def interleaved(value):
        nonlocal changed
        if not changed:
            changed = True
            with get_connection() as other:
                if action == "withdraw":
                    _consent(other, "parent", False)
                else:
                    other.execute("UPDATE users SET status = 'deleted' WHERE id = 'parent'")
                other.commit()
        return original(value)

    monkeypatch.setattr(admin, "_csv_safe_cell", interleaved)
    response = export(app, type="texts", source="diaries", user_id="parent", confirm_raw_text=1)
    assert changed and response.status_code == 409
    error = response.get_json()["error"]
    assert error["code"] == "http_error" and error["details"]["reason"] == "export_scope_changed"
    assert "授权" in error["message"] and "重新导出" in error["message"]
    assert "PRIVATE_DIARY" not in response.get_data(as_text=True)
    assert "Content-Disposition" not in response.headers
    assert not _export_audits(app)


def test_rendering_failure_does_not_create_a_success_record(app, monkeypatch):
    from routes import admin

    def unavailable(_):
        raise ValueError("internal rendering error")

    monkeypatch.setattr(admin, "_csv_safe_cell", unavailable)
    response = export(app, type="diaries")
    assert not _export_audits(app)
    assert response.status_code == 503 and "internal rendering error" not in response.get_data(as_text=True)
    error = response.get_json()["error"]
    assert error["code"] == "internal_error" and error["details"]["reason"] == "export_render_failed"
    assert "未导出" in error["message"] and "Content-Disposition" not in response.headers


def test_long_limit_uses_item_rows_for_both_counts_and_keeps_filter_ids_out_of_history(app):
    full = export(app, type="long", format="json", user_id="parent").get_json()
    limited = export(app, type="long", format="json", user_id="parent", limit=1).get_json()
    assert full["count"] > 2 and limited["count"] == 1
    audit = next(
        entry for entry in (json.loads(row["metadata_json"]) for row in _export_audits(app))
        if entry["limit"] == 1
    )
    assert audit["row_count_before_limit"] == full["count"]
    assert audit["row_count_exported"] == 1
    assert audit.get("user_id_filter") != "parent"


@pytest.mark.parametrize("strict", [True, False])
@pytest.mark.parametrize("column,value", [("event_type", "self_withdrawn"), ("revoked_at", "2026-10-01")])
def test_inconsistent_withdrawal_cannot_authorize_export(app, strict, column, value):
    from database import get_connection

    app.config["STRICT_RESEARCH_EXPORT_OPT_IN"] = strict
    with app.app_context(), get_connection() as conn:
        _consent(conn, "parent", True)
        conn.execute(
            f"UPDATE consent_records SET {column} = ? WHERE user_id = ? AND consent_type = ?",
            (value, "parent", "research_authorization"),
        )
        conn.commit()
    response = export(app, type="diaries", user_id="parent", format="json")
    assert response.status_code == 200 and response.get_json()["rows"] == []
