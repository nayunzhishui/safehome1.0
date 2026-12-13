"""Never replace archived scoring evidence when projecting available practice links."""

import json
from types import SimpleNamespace

import pytest

from test_rc0810_f09 import _assessment_payload, _fresh_app, _register


@pytest.fixture
def case(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path, monkeypatch)
    monkeypatch.delenv("SAFEHOME_ALLOW_CLINICAL_PREVIEW", raising=False)
    monkeypatch.setenv("SAFEHOME_ENV", "production")
    client = app.test_client()
    uid, headers = _register(client, "synthetic-training-projection")
    payload, worksheet = _assessment_payload(client)
    from database import get_connection
    from routes import assessments
    from services import card_service as cards
    from services import psychological_content_governance_service as governance
    from services import training_recommendation_service as rec

    def card(code, **overrides):
        return {"id": code, "review_status": "production_approved", "enabled": True,
                "enabled_for_production": True, "title": "合成练习", **overrides}

    catalog = [
        card("visible"), card("later_hidden"),
        card("pending", review_status="pending_clinical_review", enabled_for_production=False),
        card("disabled", enabled=False), card("controlled", release_policy="clinician_only"),
        card("unsynced"),
    ]
    known = {c["id"] for c in catalog} - {"unsynced"}
    ids = [c["id"] for c in catalog] + ["missing"]
    rules = [{
        "rule_id": "synthetic", "trigger_condition": {"worksheet_id": worksheet["id"]},
        "recommended_card_ids": ids,
        "card_roles": [{"card_id": cid, "role": "练习"} for cid in ids],
    }]
    original_load = cards.load_content_json

    def load(name):
        if name == "training_cards.json":
            return {"cards": catalog, "version": "synthetic-v1"}
        if name == "assessment_training_map.json":
            return {"rules": rules}
        return original_load(name)

    for service in (cards, governance, rec, assessments):
        monkeypatch.setattr(service, "load_content_json", load)
    monkeypatch.setattr(cards, "_database_card_ids", lambda: known)
    real_find = assessments._find_worksheet

    def find(*args, **kwargs):
        original = real_find(*args, **kwargs)
        return {**original, "recommended_card_ids": ids} if original else None

    monkeypatch.setattr(assessments, "_find_worksheet", find)
    with app.app_context():
        yield SimpleNamespace(client=client, connect=get_connection, uid=uid, payload=payload,
                              headers={**headers, "Idempotency-Key": "synthetic-recommendation"},
                              catalog=catalog, rules=rules, ids=ids, rec=rec, governance=governance)


def _submit(case, status=201):
    response = case.client.post("/api/assessment-results", json=case.payload, headers=case.headers)
    assert response.status_code == status
    return response.get_json()["data"]


def test_public_detail_and_rule_ranking_exclude_unavailable_cards(case):
    worksheet = case.payload["worksheet_id"]
    detail = case.client.get("/api/assessments/" + worksheet).get_json()["data"]
    assert detail["recommended_card_ids"] == ["visible", "later_hidden"]
    raw = detail["training_recommendation_rules"][0]
    matched = case.rec.evaluate_training_rules(worksheet, {"dimensions": []})[0]
    for rule in (raw, matched):
        assert rule["recommended_card_ids"] == ["visible", "later_hidden"]
        assert [entry["card_id"] for entry in rule["card_roles"]] == ["visible", "later_hidden"]
    assert [entry["rank"] for entry in matched["ranking_explanation"]] == [1, 2]
    assert len(case.rules[0]["recommended_card_ids"]) == 7


def test_no_matched_rule_uses_only_allowed_worksheet_defaults(case):
    case.rules.clear()
    saved = _submit(case)
    assert saved["recommended_card_ids"] == ["visible", "later_hidden"]
    assert saved["content_snapshot"]["recommendation"]["card_ids"] == saved["recommended_card_ids"]


def test_after_unpublishing_project_all_consumer_views_without_mutating_original(case):
    saved = _submit(case)
    assert saved["recommended_card_ids"] == ["visible", "later_hidden"]
    result_id = saved["id"]
    with case.connect() as conn:
        original = dict(conn.execute(
            "SELECT content_snapshot_json, content_snapshot_hash FROM assessment_results WHERE id=?", (result_id,)
        ).fetchone())
    case.catalog[1].update(review_status="pending_clinical_review", enabled_for_production=False)
    detail = case.client.get("/api/assessment-results/" + result_id, headers=case.headers).get_json()["data"]
    listing = case.client.get("/api/assessment-results", headers=case.headers).get_json()["data"]["items"][0]
    retry = _submit(case, 200)
    for result in (detail, listing, retry):
        assert result["recommended_card_ids"] == ["visible"]
        assert result["training_recommendation_rules"][0]["recommended_card_ids"] == ["visible"]
        view = json.loads(result["content_snapshot_json"])
        assert view["recommendation"]["card_ids"] == ["visible"]
        assert view["worksheet_payload"]["recommended_card_ids"] == ["visible"]
        assert all(p["item_id"] == "visible" for p in view["related_payloads"] if p["content_type"] == "training_card")
        if "content_snapshot" in result:
            assert result["content_snapshot"] == view
        assert "later_hidden" not in json.dumps(result, ensure_ascii=False)
        assert result["content_snapshot_hash"] == original["content_snapshot_hash"]
    assert detail["historical_replay"]["snapshot_valid"] is True
    with case.connect() as conn:
        stored = dict(conn.execute(
            "SELECT content_snapshot_json, content_snapshot_hash FROM assessment_results WHERE id=?", (result_id,)
        ).fetchone())
    assert stored == original
    assert case.governance.verify_snapshot(json.loads(stored["content_snapshot_json"]), stored["content_snapshot_hash"])["valid"]


def test_stored_recommendation_reasons_follow_the_same_visibility_policy(case):
    saved = _submit(case)
    rec = case.rec
    snapshot, _ = rec.create_recommendation_snapshot(
        user_id=case.uid, source_result_id=saved["id"], strategy_version=rec.LEGACY_STRATEGY_VERSION,
        rules=saved["training_recommendation_rules"], source_scores=saved["scores"], idempotency_key="baseline",
    )
    case.catalog[0]["enabled"] = False
    view = rec.get_recommendation_snapshot(case.uid, snapshot["id"])
    assert view["recommended_card_ids"] == ["later_hidden"]
    assert [row["card_id"] for row in view["reasons"][0]["ranking_explanation"]] == ["later_hidden"]
    assert view["reasons"][0]["ranking_explanation"][0]["rank"] == 1
    case.catalog[1]["enabled"] = False
    empty = rec.get_recommendation_snapshot(case.uid, snapshot["id"])
    assert empty["recommended_card_ids"] == empty["reasons"] == []
