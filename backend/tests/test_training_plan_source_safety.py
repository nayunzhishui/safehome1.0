"""A plan or historical replay must not re-enable cards denied by its source."""
import importlib
import json

import pytest

from test_task23_full_implementation import _assessment, _fresh_app, _headers, _login


def test_rules_respect_all_denial_signals_and_legacy_positive(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path, monkeypatch)
    with app.app_context():
        service = importlib.import_module("services.training_recommendation_service")
        scores = {"dimensions": [{"key": "TOTAL", "score": 12}]}
        evaluate = service.evaluate_training_rules
        assert evaluate("gad7_anxiety", scores)
        for risk in (
            {"risk_level": "high"},
            {"risk_tier": "high"},
            {"risk_level": "medium", "allow_recommended_training_cards": False},
            {"risk_level": "medium", "needs_confirmation": True},
        ):
            assert evaluate("gad7_anxiety", scores, risk_result=risk) == []
            assert evaluate("gad7_anxiety", {**scores, "risk": risk}, risk_result={"risk_level": "low"}) == []
        assert evaluate("gad7_anxiety", scores, risk_result={"risk_level": "medium", "allow_recommended_training_cards": True})


@pytest.mark.parametrize("risk", [
    {"risk_level": "medium", "needs_confirmation": True, "allow_recommended_training_cards": False},
    {"risk_level": "high"},
])
def test_plan_and_replays_respect_source_even_for_saved_snapshots(tmp_path, monkeypatch, risk):
    app = _fresh_app(tmp_path, monkeypatch)
    assert app.config["DB_PROVIDER"] == "sqlite" and str(tmp_path) in str(app.config["DATABASE_PATH"])
    client = app.test_client()
    uid, token = _login(client, "synthetic-plan-guard")
    result_id = _assessment(client, token)
    route = importlib.import_module("routes.training_plan")
    db = importlib.import_module("database")
    from test_training_profile_visibility import synthetic_profile

    model = synthetic_profile()
    monkeypatch.setattr(route, "_load_profile_models", lambda: {"synthetic": model})

    def plan():
        response = client.get("/api/training-plan", headers=_headers(token))
        assert response.status_code == 200
        return response.get_json()["data"]

    def replay(key, expected):
        response = client.post("/api/training-plan/recommendations/replay", headers=_headers(token, key),
                               json={"source_result_id": result_id, "strategy_version": "legacy_rule_order_v1"})
        assert response.status_code == expected
        return response.get_json()["data"]

    with app.app_context(), db.get_connection() as conn:
        conn.execute("UPDATE assessment_results SET profile_model_id = 'synthetic', profile_cluster_id = '1' WHERE id = ?", (result_id,))
        conn.commit()
    assert "profile_cluster" in {item["source_type"] for item in plan()["plan_items"]}
    earlier = replay("before", 201)
    with app.app_context(), db.get_connection() as conn:
        # Simulate a historical snapshot produced before the gate existed.
        conn.execute("UPDATE recommendation_snapshots SET recommended_card_ids_json = ?, reasons_json = ? WHERE id = ?",
                     (json.dumps(["student_emotion_naming"]), json.dumps([{"recommendation_reason": "historical"}]), earlier["id"]))
        row = conn.execute("SELECT scores_json FROM assessment_results WHERE id = ? AND user_id = ?", (result_id, uid)).fetchone()
        scores = {**json.loads(row["scores_json"]), "risk": risk}
        conn.execute("UPDATE assessment_results SET scores_json = ? WHERE id = ?", (json.dumps(scores), result_id))
        conn.commit()

    current = plan()
    assert current["has_assessment"] and current["latest_result"]["id"] == result_id
    assert current["plan_items"] == current["today_plan_items"] == []
    assert current["next_action"]["url"] == "/pages/emergency-guide/index"
    read = client.get("/api/training-plan/recommendation-snapshots/" + earlier["id"], headers=_headers(token))
    assert read.status_code == 200
    for snapshot in (read.get_json()["data"], replay("before", 200), replay("after", 201)):
        assert snapshot["recommended_card_ids"] == snapshot["reasons"] == []
    with app.app_context(), db.get_connection() as conn:
        original = conn.execute("SELECT reasons_json FROM recommendation_snapshots WHERE id = ?", (earlier["id"],)).fetchone()
        assert json.loads(original["reasons_json"]) == [{"recommendation_reason": "historical"}]
