"""Public request and status contracts for the participant-facing route boundaries."""

from test_p7_03_export_inventory_and_smoke import app


def test_malformed_inputs_are_rejected_with_the_standard_envelope_before_writes(app, monkeypatch):
    from database import get_connection
    from routes import notifications

    def not_called(*args, **kwargs):
        raise AssertionError("invalid input cannot reach a scheduler or consent write")

    monkeypatch.setattr(notifications, "run_due_notifications", not_called)
    monkeypatch.setattr(notifications, "record_consent", not_called)
    client = app.test_client()
    for role, endpoint, body in (
        ("admin", "notifications/run-due", {"dry_run": "false"}),
        ("parent", "notifications/consent", {"template_id": "synthetic", "decision": []}),
        ("supervisor", "supervision/unknown/reply", {"supervisor_reply": ["not text"]}),
        ("parent", "training-plan/assignment", ["not an object"]),
    ):
        response = client.post("/api/" + endpoint, headers=app.test_headers[role], json=body)
        assert response.status_code == 400
        payload = response.get_json()
        assert payload["ok"] is False and payload["request_id"]
        assert payload["error"]["code"] == "validation_error" and payload["error"]["message"]
    with app.app_context(), get_connection() as conn:
        for table in ("notification_preferences", "notification_deliveries", "supervision_requests", "records"):
            assert not conn.execute(f"SELECT id FROM {table} LIMIT 1").fetchone()


def test_replay_distinguishes_participant_missing_source_and_wrong_role(app):
    client = app.test_client()
    for role, status, code in (("parent", 404, "not_found"), ("researcher", 403, "forbidden")):
        response = client.post(
            "/api/training-plan/recommendations/replay", headers=app.test_headers[role],
            json={"source_result_id": "unknown", "idempotency_key": "synthetic-retry"},
        )
        assert response.status_code == status and response.get_json()["error"]["code"] == code
