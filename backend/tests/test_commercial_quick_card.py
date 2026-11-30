import importlib
import json
import os
import sys
from pathlib import Path

import pytest


PROJECT_ROOT = Path(__file__).resolve().parents[2]
BACKEND_ROOT = PROJECT_ROOT / "backend"
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))


def _fresh_app(tmp_path):
    for name in list(sys.modules):
        if name in {"app", "config", "database", "models"} or name.startswith("routes.") or name.startswith("services."):
            sys.modules.pop(name, None)
    os.environ["APP_ENV"] = "development"
    os.environ["DATABASE_PATH"] = str(tmp_path / "safehome-quick.sqlite3")
    os.environ["CONTENT_DIR"] = str(PROJECT_ROOT / "content")
    return importlib.import_module("app").app


def _student_headers(client, username):
    response = client.post(
        "/api/auth/register",
        json={"username": username, "password": "password123", "role": "student"},
    )
    token = response.get_json()["data"]["token"]
    return {"Authorization": f"Bearer {token}"}


def _service():
    return importlib.import_module("services.quick_card_service")


def _approved(card_id, title, minutes=1):
    return {
        "id": card_id,
        "title": title,
        "user_facing_title": title,
        "duration_minutes": minutes,
        "review_status": "production_approved",
        "enabled": True,
    }


def test_quick_cards_payload_has_names_and_audio_but_no_body_text():
    service = _service()
    quick = {
        "version": "2026.11-quick-cards-v1",
        "ai_notice": "以下语音由 AI 合成",
        "groups": [
            {"key": "heat", "label": "我现在很火", "card_ids": ["a", "b"]},
            {"key": "after", "label": "刚吵完", "card_ids": ["c"]},
        ],
        "audio": {"a": {"file_id": "cloud://a", "duration_seconds": 44.9}},
    }
    cards = {
        "a": _approved("a", "卡A"),
        "b": _approved("b", "卡B", 2),
        "c": _approved("c", "卡C", 3),
    }

    payload = service.build_quick_cards(quick, cards)

    assert payload["version"] == "2026.11-quick-cards-v1"
    assert payload["ai_notice"] == "以下语音由 AI 合成"
    assert payload["groups"][0]["cards"][0] == {
        "id": "a",
        "title": "卡A",
        "duration_minutes": 1,
        "audio_file_id": "cloud://a",
        "audio_url": "",
        "audio_ready": True,
    }
    assert payload["groups"][0]["cards"][1]["audio_file_id"] == ""
    rendered = json.dumps(payload)
    assert "steps" not in rendered
    assert "example" not in rendered


def test_quick_cards_reject_missing_or_unapproved_card():
    service = _service()
    quick = {
        "version": "v1",
        "groups": [{"key": "heat", "label": "我现在很火", "card_ids": ["a", "b"]}],
    }
    cards = {"a": _approved("a", "卡A")}

    with pytest.raises(service.QuickCardConfigError) as missing:
        service.build_quick_cards(quick, cards)
    assert "b" in str(missing.value)

    cards["b"] = _approved("b", "卡B")
    cards["b"]["review_status"] = "pilot_ready"
    with pytest.raises(service.QuickCardConfigError):
        service.build_quick_cards(quick, cards)

    bad_group = {"version": "v1", "groups": [{"key": "cold", "label": "冷", "card_ids": ["a"]}]}
    with pytest.raises(service.QuickCardConfigError):
        service.build_quick_cards(bad_group, cards)


def test_quick_cards_endpoint_is_public_and_returns_the_six_cards(tmp_path):
    app = _fresh_app(tmp_path)
    client = app.test_client()

    response = client.get("/api/cards/quick")

    assert response.status_code == 200
    data = response.get_json()["data"]
    groups = {group["key"]: group for group in data["groups"]}
    assert set(groups) == {"heat", "after"}
    ids = [card["id"] for group in data["groups"] for card in group["cards"]]
    assert ids == [
        "three_second_pause",
        "parent_body_signal_check",
        "parent_body_grounding",
        "emotion_naming",
        "parent_after_conflict_repair",
        "parent_repair_question",
    ]
    rendered = json.dumps(data)
    assert "steps" not in rendered
    assert "example" not in rendered
    assert all(card["audio_file_id"] == "" for group in data["groups"] for card in group["cards"])


def test_quick_card_events_accept_only_known_groups(tmp_path):
    app = _fresh_app(tmp_path)
    client = app.test_client()
    headers = _student_headers(client, "quick-event")

    accepted = client.post(
        "/api/product-events",
        headers=headers,
        json={"event_name": "quick_card_started", "metadata": {"quick_group": "heat"}},
    )
    rejected = client.post(
        "/api/product-events",
        headers=headers,
        json={"event_name": "quick_card_completed", "metadata": {"quick_group": "cold"}},
    )

    assert accepted.status_code == 201
    assert rejected.status_code == 400
