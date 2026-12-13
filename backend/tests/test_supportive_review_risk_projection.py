"""Self-review list and detail apply the same existing assessment decisions."""

import importlib
import json

import pytest

from test_supportive_review import _app, _create, _data, _patch, _seed_result, _seed_user


BASE = "/api/supportive-review/reviews"
OWNER = "l0_link_owner"


@pytest.fixture
def flow(tmp_path, monkeypatch):
    app = _app(tmp_path, monkeypatch)
    headers = _seed_user(app, OWNER, "student")
    client = app.test_client()
    review = _data(_create(client, headers))
    return app, client, headers, review


def _decision(app, result_id, decision):
    from database import get_connection, json_dumps

    with app.app_context(), get_connection() as conn:
        scores = {"total_score": 12, "risk": decision}
        conn.execute(
            "UPDATE assessment_results SET scores_json = ? WHERE user_id = ? AND id = ?",
            (json_dumps(scores), OWNER, result_id),
        )


def test_list_and_detail_match_and_remove_only_current_links(flow):
    app, client, headers, review = flow
    first = _seed_result(app, OWNER, risk_level="medium")
    second = _seed_result(app, OWNER, risk_level="high")
    other = _data(_create(client, headers, key="key-2"))
    for ids, expected in [([first, second], "high"), ([first], "medium"), ([], "low")]:
        review = _data(_patch(client, headers, review, "scales", {"result_ids": ids}))
        items = _data(client.get(BASE, headers=headers))["items"]
        indexed = {item["id"]: item for item in items}
        assert indexed[other["id"]]["risk_level"] == "low"
        assert indexed[review["id"]]["risk_level"] == review["risk_level"] == review["risk"]["level"] == expected
        assert first not in json.dumps(items) and second not in json.dumps(items)
        assert "linked_results" not in indexed[review["id"]]
        assert review["risk"]["show_emergency_resources"] == bool(ids)
        if expected == "high":
            assert review["letter"]["safety_only"] and review["card_options"] == []


@pytest.mark.parametrize("decision", [
    {"risk_level": "low", "allow_recommended_training_cards": False},
    {"risk_level": "medium", "needs_confirmation": True},
    {"risk_tier": "high"},
    {"risk_level": "unknown"},
    {"risk_level": "low", "allow_recommended_training_cards": None},
])
def test_no_fallback_for_restricted_link(flow, decision):
    app, client, headers, review = flow
    assert review["card_options"]
    result_id = _seed_result(app, OWNER)
    _decision(app, result_id, decision)
    linked = _data(_patch(client, headers, review, "scales", {"result_ids": [result_id]}))
    assert linked["card_options"] == []
    assert _data(client.get(f"{BASE}/{linked['id']}", headers=headers))["card_options"] == []
    if decision.get("risk_tier") == "high":
        assert linked["risk"]["show_emergency_resources"] and linked["letter"]["safety_only"]
    if decision.get("risk_level") == "medium":
        assert linked["risk"]["level"] == "medium" and linked["risk"]["show_emergency_resources"]
    assert _data(_patch(client, headers, linked, "scales", {"result_ids": []}))["card_options"]


def test_text_restriction_survives_new_read_without_retaining_raw_risk(flow, monkeypatch):
    _, client, headers, review = flow
    service = importlib.import_module("services.supportive_review_service")
    decision = {
        "risk_level": "medium", "requires_human_review": False,
        "allow_recommended_training_cards": False, "safe_response": "合成支持提示",
        "matched_categories": [{"label": "合成内部标签"}],
    }
    monkeypatch.setattr(service, "check_text_risk", lambda *a, **kw: decision)
    updated = _data(_patch(client, headers, review, "guess", {"guess": "合成观察"}))
    assert updated["risk"]["show_emergency_resources"]
    assert updated["card_options"] == []
    reread = _data(client.get(f"{BASE}/{review['id']}", headers=headers))
    assert reread["card_options"] == []
    assert "合成内部标签" not in json.dumps(reread, ensure_ascii=False)


def test_existing_link_cannot_recommend_an_unavailable_option(flow, monkeypatch):
    app, client, headers, review = flow
    cards = importlib.import_module("services.training_reference_service")
    first = review["card_options"][0]["id"]
    result_id = _seed_result(app, OWNER, card_ids=[first])
    monkeypatch.setattr(cards, "list_cards", lambda **kw: [{"id": first, "release_policy": "not_for_self_help"}])
    updated = _data(_patch(client, headers, review, "scales", {"result_ids": [result_id]}))
    assert updated["card_options"] == []
