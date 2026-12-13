"""Synthetic delivery checks for diary feedback, writing feedback and card sync."""

import importlib
import json

import pytest

from test_task23_full_implementation import _fresh_app, _headers, _login


@pytest.fixture
def app(tmp_path, monkeypatch):
    instance = _fresh_app(tmp_path, monkeypatch)
    assert str(tmp_path) in str(instance.config["DATABASE_PATH"]) and instance.config["DB_PROVIDER"] == "sqlite"
    monkeypatch.setenv("SAFEHOME_ENV", "production")
    monkeypatch.delenv("SAFEHOME_ALLOW_CLINICAL_PREVIEW", raising=False)
    return instance


def test_visible_cards_require_a_current_enabled_database_record(app, monkeypatch):
    cards = importlib.import_module("services.card_service")
    database = importlib.import_module("database")
    with app.app_context():
        original = cards.list_cards()
        first, second = original[0]["id"], original[1]["id"]
        with database.get_connection() as conn:
            conn.execute("UPDATE training_cards SET enabled = 0 WHERE id = ?", (first,))
            conn.commit()
        app.config["APP_ENV"] = "production"
        ids = {item["id"] for item in cards.list_cards()}
        assert first not in ids and second in ids

        def unavailable():
            raise RuntimeError("synthetic database unavailable")

        monkeypatch.setattr(cards, "get_connection", unavailable)
        assert cards.list_cards() == [] and cards.recommend_cards() == []
        assert cards.get_card(second) is None


def test_diary_feedback_uses_the_first_available_rule_and_filters_its_metadata(app, monkeypatch):
    feedback = importlib.import_module("routes.feedback")
    ids = ["emotion_naming", "sandplay_expression_01", "removed"]
    rule = {
        "rule_id": "current", "source_type": "diary", "trigger_condition": {}, "recommended_card_ids": ids,
        "card_roles": [{"card_id": cid} for cid in ids], "replacement_card_ids": ids,
        "ranking_explanation": [{"card_id": cid, "rank": 8} for cid in ids],
    }
    rules = [{**rule, "rule_id": "pending", "review_status": "pending_clinical_review",
              "enabled_for_production": False}, rule]
    original = feedback.load_content_json
    monkeypatch.setattr(feedback, "load_content_json", lambda name: {"rules": rules} if name == "diary_training_map.json" else original(name))
    with app.app_context():
        selected, = feedback._match_diary_training_rules({"risk_level": "low"})
        assert selected["rule_id"] == "current"
        assert selected["recommended_card_ids"] == selected["replacement_card_ids"] == ["emotion_naming"]
        assert selected["card_roles"] == [{"card_id": "emotion_naming"}]
        assert selected["ranking_explanation"] == [{"card_id": "emotion_naming", "rank": 1}]
        assert rule["recommended_card_ids"] == ids and len(rule["card_roles"]) == 3
        assert not feedback._match_diary_training_rules({"risk": {"needs_confirmation": True}})


def test_unconfirmed_result_never_persists_or_sends_ordinary_cards(app, monkeypatch):
    feedback = importlib.import_module("routes.feedback")
    database = importlib.import_module("database")
    client = app.test_client()
    _, token = _login(client, "feedback-synthetic-confirmation")
    check = feedback.check_text_risk
    monkeypatch.setattr(feedback, "check_text_risk", lambda *args, **kwargs: {
        **check(*args, **kwargs), "needs_confirmation": True, "allow_recommended_training_cards": True,
    })
    response = client.post("/api/feedback/generate", headers=_headers(token), json={
        "scene": "作业拖延", "event_description": "今天我们一起制定了作业计划。",
    })
    assert response.status_code == 201
    data = response.get_json()["data"]
    assert data["supportive_feedback"] and not data["recommended_card_ids"] and not data["training_recommendation_rules"]
    with app.app_context(), database.get_connection() as conn:
        saved = conn.execute("SELECT recommended_card_ids_json FROM feedback_results WHERE id = ?", (data["id"],)).fetchone()
        assert json.loads(saved["recommended_card_ids_json"]) == []


def test_writing_feedback_references_must_resolve_against_the_delivery_catalog(app, monkeypatch):
    route = importlib.import_module("routes.content_map")
    expected = {
        "recommended_card_ids": ["emotion_naming", "sandplay_expression_01", "removed", "emotion_naming"],
        "risk_assessment": {"risk_level": "low"}, "response": {"micro_step": "合成步骤"},
    }
    monkeypatch.setattr(route, "evaluate_writing_feedback", lambda *a, **k: expected)
    client = app.test_client()

    def request():
        response = client.post("/api/content-map/writing-feedback", json={"scene": "其他", "text": "合成练习"})
        assert response.status_code == 200
        result = response.get_json()["data"]
        assert result["response"] == expected["response"]
        return result["recommended_card_ids"]

    assert request() == ["emotion_naming"] and len(expected["recommended_card_ids"]) == 4
    expected["risk_assessment"] = {"needs_confirmation": True}
    assert request() == []
