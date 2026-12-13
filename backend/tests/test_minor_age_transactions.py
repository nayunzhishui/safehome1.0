"""Age confirmation and guardian status must reflect the latest committed decision."""

from test_minor_guardian_continuity import BASE, household
from test_p7_03_export_inventory_and_smoke import app


def test_unrecognized_age_is_not_a_verified_band(household):
    c = household
    with c.connect() as conn:
        conn.execute("UPDATE users SET age_band='unknown' WHERE id=?", (c.uid,))
        conn.commit()
    state = c.client.get(BASE + "status", headers=c.student).get_json()["data"]
    assert state["age_verification_required"] and state["status"] == "age_verification_required"


def test_status_for_parent_requires_current_link(household):
    c = household
    url = BASE + "status"
    args = {"headers": c.parent, "query_string": {"child_user_id": c.uid}}
    assert c.client.get(url, **args).status_code == 200
    with c.connect() as conn:
        conn.execute("UPDATE family_links SET revoked_at=updated_at")
        conn.commit()
    assert c.client.get(url, **args).status_code == 403


def test_malformed_confirmation_objects_do_not_write_or_return_server_errors(app):
    from database import get_connection

    client = app.test_client()
    for path, role in (
        ("age-confirmation", "student"), ("child-assent", "student"),
        ("guardian-consent", "parent"), ("age-override", "supervisor"),
    ):
        result = client.post(BASE + path, headers=app.test_headers[role], json=["not-an-object"])
        assert result.status_code == 400, path
    with app.app_context(), get_connection() as conn:
        assert not conn.execute("SELECT 1 FROM participant_minor_safeguards").fetchone()


def test_earlier_self_report_cannot_overwrite_intervening_under14_confirmation(app, monkeypatch):
    from database import get_connection
    from services import participant_safeguard_service as safeguard

    previous = safeguard._user
    changed = []

    def concurrent_confirmation(conn, user_id):
        user = previous(conn, user_id)
        if not changed and user_id == "student":
            with get_connection() as writer:
                writer.execute("UPDATE users SET age_band='under_14' WHERE id='student'")
                writer.commit()
            changed.append(user_id)
        return user

    monkeypatch.setattr(safeguard, "_user", concurrent_confirmation)
    client = app.test_client()
    response = client.post(BASE + "age-confirmation", headers=app.test_headers["student"],
                           json={"age_band": "14_or_over"})
    assert response.status_code == 409
    with app.app_context(), get_connection() as conn:
        assert conn.execute("SELECT age_band FROM users WHERE id='student'").fetchone()[0] == "under_14"
        assert not conn.execute("SELECT 1 FROM audit_logs WHERE action='participant_age_confirmed'").fetchone()
    override = client.post(BASE + "age-override", headers=app.test_headers["supervisor"],
                           json={"age_band": "14_or_over", "user_id": "student"})
    assert override.status_code == 200 and override.get_json()["data"]["status"] == "age_verified"
