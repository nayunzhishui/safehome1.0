# Author: Antigravity | Date: 2026-12-03 | Tool created by Antigravity
import importlib
import json
import shutil
import sys
from pathlib import Path

import pytest


PROJECT_ROOT = Path(__file__).resolve().parents[2]
BACKEND_ROOT = PROJECT_ROOT / "backend"
ORIGIN = "http://127.0.0.1:5173"
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))


@pytest.fixture
def app(tmp_path, monkeypatch):
    for name in list(sys.modules):
        if name in {"app", "config", "database", "models"} or name.startswith("routes.") or name.startswith("services."):
            sys.modules.pop(name, None)
    monkeypatch.setenv("APP_ENV", "development")
    monkeypatch.setenv("DATABASE_PATH", str(tmp_path / "safehome-preflight.sqlite3"))
    monkeypatch.setenv("CONTENT_DIR", str(PROJECT_ROOT / "content"))
    monkeypatch.setenv("COMMERCE_ENABLED", "0")
    monkeypatch.setenv("DEPLOYMENT_CHANNEL", "public_2c")
    monkeypatch.setenv("ALLOWED_ORIGINS", ORIGIN)
    return importlib.import_module("app").app


@pytest.mark.parametrize("path", ["/api/commerce/skus", "/api/commerce/entitlements/me"])
def test_disabled_commerce_allows_cors_preflight(app, path):
    assert app.config["COMMERCE_ENABLED"] is False
    response = app.test_client().options(
        path,
        headers={
            "Origin": ORIGIN,
            "Access-Control-Request-Method": "GET",
            "Access-Control-Request-Headers": "Authorization",
        },
    )

    assert response.status_code == 204
    assert response.data == b""
    assert response.headers["Access-Control-Allow-Origin"] == ORIGIN
    assert "Authorization" in response.headers["Access-Control-Allow-Headers"]
    assert "GET" in response.headers["Access-Control-Allow-Methods"]


@pytest.mark.parametrize(
    ("method", "path"),
    [
        ("GET", "/api/commerce/skus"),
        ("GET", "/api/commerce/entitlements/me"),
        ("POST", "/api/commerce/orders"),
    ],
)
def test_disabled_commerce_keeps_business_routes_hidden(app, method, path):
    response = app.test_client().open(path, method=method, headers={"Origin": ORIGIN})

    assert response.status_code == 404
    assert response.get_json()["error"]["code"] == "not_found"


def test_commerce_lock_rejects_every_non_options_method_when_falsy(app):
    commerce = importlib.import_module("routes.commerce")
    for disabled in (False, None, 0, ""):
        app.config["COMMERCE_ENABLED"] = disabled
        for method in ("GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "TRACE"):
            with app.test_request_context("/api/commerce/skus", method=method):
                response = app.make_response(commerce._hide_when_disabled())
                assert response.status_code == 404, (disabled, method)


@pytest.mark.parametrize(("channel", "status"), [("public_2c", 404), ("contracted_2b_batch", 403)])
def test_supervision_preflight_preserves_channel_locks(app, channel, status):
    app.register_blueprint(importlib.import_module("routes.supervision").bp)
    app.config.update(
        DEPLOYMENT_CHANNEL=channel,
        HUMAN_REVIEW_QUEUE_ENABLED=False,
        DUTY_SUPERVISOR_ROSTER_CONFIGURED=False,
        SIGNED_EMERGENCY_PROTOCOL_ID="",
    )
    client = app.test_client()
    response = client.options(
        "/api/supervision",
        headers={"Origin": ORIGIN, "Access-Control-Request-Method": "POST"},
    )

    assert response.status_code == 204
    assert response.data == b""
    assert response.headers["Access-Control-Allow-Origin"] == ORIGIN
    assert client.get("/api/supervision/missing").status_code == status
    assert client.post("/api/supervision", json={}).status_code == status


@pytest.mark.parametrize("path", ["/api/cards", "/api/cards/emotion_naming"])
def test_card_endpoints_serialize_additive_clinical_fields(app, tmp_path, monkeypatch, path):
    content_dir = tmp_path / "content"
    shutil.copytree(app.config["CONTENT_DIR"], content_dir)
    cards_path = content_dir / "training_cards.json"
    payload = json.loads(cards_path.read_text(encoding="utf-8"))
    card = next(item for item in payload["cards"] if item["id"] == "emotion_naming")
    clinical_fields = {
        "today_goal": "Name one emotion before responding.",
        "anchor_15s": "Pause and notice your breathing for 15 seconds.",
        "if_then": "If tension rises, pause before speaking.",
        "hot_phrase": "I need a moment to pause.",
        "calm_phrase": "We can talk when we are ready.",
        "plan_b": "Take a short break and return later.",
        "age_bands": ["6-12", "13-18"],
        "cluster_id": "emotion_awareness",
    }
    card.update(clinical_fields)
    cards_path.write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")
    monkeypatch.setitem(app.config, "CONTENT_DIR", content_dir)
    monkeypatch.setenv("CONTENT_DIR", str(content_dir))
    monkeypatch.setattr(importlib.import_module("config").Config, "CONTENT_DIR", content_dir)

    response = app.test_client().get(path)

    assert response.status_code == 200
    data = response.get_json()["data"]
    result = next(item for item in data["items"] if item["id"] == "emotion_naming") if path == "/api/cards" else data
    assert {field: result[field] for field in clinical_fields} == clinical_fields
