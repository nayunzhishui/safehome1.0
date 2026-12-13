"""Front-end reminder links and API validation. No network provider is contacted."""

import json
from pathlib import Path

from test_p7_03_export_inventory_and_smoke import app


def test_training_notice_uses_registered_miniprogram_subpackage_and_preserves_config(app, monkeypatch):
    from services import notification_service as service

    mini = Path(__file__).resolve().parents[2] / "apps" / "miniprogram"
    manifest = json.loads((mini / "app.json").read_text(encoding="utf-8-sig"))
    packages = manifest.get("subPackages", manifest.get("subpackages", []))
    registered = {f"{package['root']}/{page}" for package in packages for page in package["pages"]}
    target = "subpackages/tools/pages/personalized-plan/index"
    assert target in registered and (mini / (target + ".js")).is_file()
    delivered = []

    def fake_transport(_url, payload):
        delivered.append(payload["page"])
        return {"errcode": 0}

    monkeypatch.setattr(service, "_wechat_json", fake_transport)
    monkeypatch.setattr(service, "_access_token", lambda: "synthetic")
    app.config["WECHAT_TRAINING_DUE_TEMPLATE_FIELDS"] = '{"thing1":"title"}'
    with app.app_context():
        for configured, expected in (
            ("pages/personalized-plan/index", target),
            ("/pages/personalized-plan/index?from=notice", target + "?from=notice"),
            (target, target),
            ("pages/other/index", "pages/other/index"),
        ):
            app.config["WECHAT_TRAINING_DUE_PAGE"] = configured
            service.send_wechat_subscription({"openid": "synthetic", "template_id": "synthetic"})
            assert delivered[-1] == expected


def test_invalid_documents_do_not_schedule_or_create_preferences(app, monkeypatch):
    from database import get_connection
    from routes import notifications

    app.config["WECHAT_TRAINING_DUE_TEMPLATE_ID"] = "test-template"
    calls = []
    monkeypatch.setattr(notifications, "run_due_notifications", lambda **params: calls.append(params) or {})
    client = app.test_client()
    for path, actor, body in (
        ("consent", "parent", ["accept"]),
        ("consent", "parent", {"template_id": "test-template", "decision": ["accept"]}),
        ("run-due", "admin", ["dry_run"]),
        ("run-due", "admin", {"dry_run": "false"}),
        ("run-due", "admin", {"dry_run": 0}),
    ):
        response = client.post(
            "/api/notifications/" + path, headers=app.test_headers[actor], json=body
        )
        assert response.status_code == 400
    assert not calls
    with app.app_context(), get_connection() as conn:
        assert not conn.execute("SELECT 1 FROM notification_preferences").fetchone()
    response = client.post("/api/notifications/run-due", headers=app.test_headers["admin"])
    assert response.status_code == 200 and calls == [{"dry_run": True}]
