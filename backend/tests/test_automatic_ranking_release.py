"""Automatic ranking respects registered roles, rollout state and an explicit rollback."""

from test_p7_03_export_inventory_and_smoke import app
from test_task23_full_implementation import _assessment


FLAG = "training_feedback_adaptive_ranking"
ADAPTIVE = "feedback_adaptive_v2"
LEGACY = "legacy_rule_order_v1"


def change(service, roles, percent=100, *, enabled=True):
    return service.update_feature_flag({"id": "admin"}, FLAG, {
        "role_scope": roles, "rollout_percent": percent,
        "enabled": enabled, "reason_code": "rollback_test",
    })


def test_automatic_ranking_is_read_only_and_never_expands_a_partial_rollout(app):
    from database import get_connection
    from services import reliability_service as release
    from services import training_recommendation_service as ranking

    with app.app_context():
        def strategy(subject):
            with get_connection() as conn:
                rule, = ranking.evaluate_training_rules(
                    "gad7_anxiety", {"dimensions": [{"key": "TOTAL", "score": 7}]}, user_id=subject, conn=conn,
                )
                return rule["recommendation_strategy"]

        with get_connection() as conn:
            conn.execute("DELETE FROM feature_flag_versions WHERE flag_name = ?", (FLAG,))
            conn.commit()
        assert strategy("parent") == strategy("student") == ADAPTIVE
        with get_connection() as conn:
            assert not conn.execute("SELECT id FROM feature_flag_versions WHERE flag_name = ?", (FLAG,)).fetchall()
        assert strategy("admin") == strategy("missing") == LEGACY
        change(release, ["parent"])
        assert strategy("parent") == ADAPTIVE and strategy("student") == LEGACY
        change(release, ["parent", "student"], 25)
        assert strategy("parent") == strategy("student") == LEGACY
        change(release, ["student"], 100, enabled=False)
        assert strategy("student") == LEGACY
        change(release, ["admin", "student"])
        assert strategy("admin") == LEGACY and strategy("student") == ADAPTIVE


def test_plan_reads_feedback_once_and_rollback_does_not_rewrite_receipts(app, monkeypatch):
    from services import reliability_service as release
    from services import training_recommendation_service as ranking

    client = app.test_client()
    headers = app.test_headers["parent"]
    token = headers["Authorization"].split()[1]
    for _ in range(3):
        result = _assessment(client, token)
    with app.app_context():
        change(release, ["parent"])
    calls = []
    original = ranking._load_card_feedback

    def observe(subject, conn=None):
        calls.append(subject)
        return original(subject, conn=conn)

    monkeypatch.setattr(ranking, "_load_card_feedback", observe)
    plan = client.get("/api/training-plan", headers=headers).get_json()["data"]
    assert plan["recommendation_strategy"] == ADAPTIVE
    assert calls == ["parent"]
    response = client.post("/api/training-plan/recommendations/replay", headers=headers, json={
        "source_result_id": result, "strategy_version": ADAPTIVE, "idempotency_key": "existing-receipt",
    })
    assert response.status_code == 201
    receipt = response.get_json()["data"]
    with app.app_context():
        change(release, ["parent"], enabled=False)
    calls.clear()
    reverted = client.get("/api/training-plan", headers=headers).get_json()["data"]
    assert reverted["recommendation_strategy"] == LEGACY
    replay = client.get("/api/training-plan/recommendation-snapshots/" + receipt["id"], headers=headers)
    assert replay.get_json()["data"] == receipt
    assert not calls
