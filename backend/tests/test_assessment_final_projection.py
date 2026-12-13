"""Assessment projections must all describe the same persisted risk decision."""
import importlib
import json

import pytest

from test_content_sync_and_item_safety import _answers, _app, _phq_with_trigger, _seed_user


@pytest.mark.parametrize("with_key", [True, False])
def test_transaction_only_category_governs_summary_recommendations_and_replay(tmp_path, monkeypatch, with_key):
    app = _app(tmp_path, monkeypatch)
    assert app.config["DB_PROVIDER"] == "sqlite" and str(tmp_path) in str(app.config["DATABASE_PATH"])
    uid = "synthetic-final"
    headers = _seed_user(app, uid, "parent")
    worksheet = _phq_with_trigger()
    worksheet["recommended_card_ids"] = ["ordinary-fallback"]
    with app.app_context():
        execution = importlib.import_module("services.assessment_execution_service")
        risk = importlib.import_module("services.risk_service")
        db = importlib.import_module("database")
        # Only the transaction has current state and supplemental categories.
        calls = []

        def supplemental_category(text):
            calls.append(True)
            return [{"id": "synthetic_category", "risk_level": "high",
                     "safe_response": "category-safety-copy" if with_key else None}]

        monkeypatch.setattr(risk, "match_text_risk_categories", supplemental_category)
        options = dict(user_id=uid, result_summary="ordinary-summary",
                       client_submission_id="synthetic-final-v1" if with_key else None)
        first = execution.submit_assessment(worksheet, _answers(worksheet, 0), **options)
        final = first["risk"]
        assert final["risk_level"] == "high" and not final["allow_auto_feedback"]
        assert first["scores"]["risk"] == first["risk_assessment"] == final
        assert final["safe_response"] == ("category-safety-copy" if with_key else final["short_disclaimer"])
        assert first["result_summary"] == final["safe_response"] != "ordinary-summary"
        engine = importlib.import_module("services.unified_risk_engine")
        restored = engine.get_user_safety_state(uid)
        assert restored["risk_level"] == "high" and restored["safe_response"] == restored["short_disclaimer"]
        assert first["recommended_card_ids"] == first["training_recommendation_rules"] == []
        with db.get_connection() as conn:
            record = conn.execute("SELECT * FROM assessment_results WHERE id = ?", (first["id"],)).fetchone()
            snapshot = json.loads(record["content_snapshot_json"])
            assert snapshot == first["content_snapshot"]
            assert execution.verify_snapshot(snapshot, record["content_snapshot_hash"])["valid"]
            assert record["result_summary"] == snapshot["interpretation_payload"]["result_summary"] == final["safe_response"]
            assert snapshot["recommendation"] == {"card_ids": [], "rules": []}
            assert snapshot["related_payloads"] == []
            assert json.loads(record["scores_json"])["risk"] == final
        detail = app.test_client().get(f"/api/assessment-results/{first['id']}", headers=headers)
        assert detail.status_code == 200
        data = detail.get_json()["data"]
        assert data["result_summary"] == first["result_summary"]
        assert data["recommended_card_ids"] == data["training_recommendation_rules"] == []
        if not with_key:
            return
        with db.get_connection() as conn:
            effect = conn.execute(
                "SELECT metadata_json FROM core_side_effect_ledger WHERE effect_key = 'assessment_training_recommendation'"
            ).fetchone()
            assert json.loads(effect["metadata_json"])["card_count"] == 0
        for cache in (True, False):
            if not cache:
                with db.get_connection() as conn:
                    conn.execute("UPDATE core_idempotency_records SET response_json = NULL WHERE resource_id = ?", (first["id"],))
                    conn.commit()
            replay = execution.submit_assessment(worksheet, _answers(worksheet, 0), **options)
            assert replay["idempotency_replayed"] is True and calls == [True]
            for field in ("id", "result_summary", "recommended_card_ids", "training_recommendation_rules", "risk", "content_snapshot"):
                assert replay[field] == first[field], field


def test_regular_recommendation_uses_current_transaction_only_once(tmp_path, monkeypatch):
    app = _app(tmp_path, monkeypatch)
    uid = "synthetic-regular"
    _seed_user(app, uid, "parent")
    worksheet = _phq_with_trigger()
    with app.app_context():
        execution = importlib.import_module("services.assessment_execution_service")
        original = execution.evaluate_training_rules
        decisions = []

        def observe(*args, **kwargs):
            decisions.append((kwargs.get("conn") is not None, kwargs["risk_result"]))
            return original(*args, **kwargs)

        monkeypatch.setattr(execution, "evaluate_training_rules", observe)
        options = dict(user_id=uid, result_summary="regular-summary", client_submission_id="regular-v1")
        first = execution.submit_assessment(worksheet, _answers(worksheet, 0), **options)
        replay = execution.submit_assessment(worksheet, _answers(worksheet, 0), **options)
        assert first["risk_level"] == "low" and first["result_summary"] == "regular-summary"
        assert replay["recommended_card_ids"] == first["recommended_card_ids"]
        assert decisions == [(True, first["risk"])]
