"""Changing administrative access invalidates a file being prepared for release."""

import pytest

from test_p7_03_export_inventory_and_smoke import app, export


@pytest.mark.parametrize(
    "change", ["role = 'parent'", "auth_epoch = auth_epoch + 1", "status = 'deleted'", "must_change_password = 1"]
)
def test_authority_lost_during_export_cannot_release_the_attachment(app, monkeypatch, change):
    from database import get_connection
    from routes import admin

    changed = False
    original = admin._csv_safe_cell

    def interleaved(value):
        nonlocal changed
        if not changed:
            changed = True
            with get_connection() as other:
                other.execute(f"UPDATE users SET {change} WHERE id = ?", ("admin",))
                other.commit()
        return original(value)

    monkeypatch.setattr(admin, "_csv_safe_cell", interleaved)
    response = export(app, type="texts", source="diaries", confirm_raw_text=1)
    assert changed and response.status_code == 409
    assert "Content-Disposition" not in response.headers
    assert "PRIVATE_DIARY" not in response.get_data(as_text=True)
    with app.app_context(), get_connection() as conn:
        assert not conn.execute("SELECT 1 FROM audit_logs WHERE target_type = 'export'").fetchone()
