"""Participant views of training references. Never modify signed assessment evidence."""

from __future__ import annotations

from database import json_dumps, json_loads
from services.card_service import list_cards
from services.release_gate_service import filter_and_decorate_clinical_items


def recommendation_catalog() -> dict[str, dict]:
    """Use the same enabled, clinically visible and synced set as GET /api/cards."""
    try:
        cards = list_cards(enabled_only=True)
    except FileNotFoundError:
        return {}
    return {
        card["id"]: card for card in cards
        if card.get("id") and card.get("release_policy", "shared_choice_candidate") == "shared_choice_candidate"
    }


def visible_card_ids(values, catalog) -> list[str]:
    if not isinstance(values, (list, tuple)):
        return []
    return list(dict.fromkeys(value for value in values if isinstance(value, str) and value in catalog))


def _card_metadata(source: dict, allowed: set[str]) -> dict:
    item = dict(source)
    if "replacement_card_ids" in source:
        item["replacement_card_ids"] = visible_card_ids(source["replacement_card_ids"], allowed)
    for key in ("card_roles", "ranking_explanation"):
        if key not in source:
            continue
        entries = source[key] if isinstance(source[key], list) else []
        kept = [
            dict(entry) for entry in entries
            if isinstance(entry, dict) and isinstance(entry.get("card_id"), str) and entry["card_id"] in allowed
        ]
        if key == "ranking_explanation":
            for rank, entry in enumerate(kept, 1):
                entry["rank"] = rank
        item[key] = kept
    return item


def visible_rules(rules, catalog: dict[str, dict] | set[str], *, limit: int | None = None) -> list[dict]:
    projected = []
    for rule in filter_and_decorate_clinical_items(rules):
        ids = visible_card_ids(rule.get("recommended_card_ids"), catalog)[:limit]
        if not ids:
            continue
        item = _card_metadata(rule, set(ids))
        item["recommended_card_ids"] = ids
        for cid in ids:
            if isinstance(catalog, dict) and catalog[cid].get("is_clinical_preview"):
                item["is_clinical_preview"] = True
                item["preview_banner"] = catalog[cid]["preview_banner"]
                break
        projected.append(item)
    return projected


def visible_reasons(reasons, ids: list[str]) -> list[dict]:
    if not ids or not isinstance(reasons, list):
        return []
    kept = []
    allowed = set(ids)
    for reason in reasons:
        if not isinstance(reason, dict):
            continue
        item = _card_metadata(reason, allowed)
        if reason.get("ranking_explanation") and not item["ranking_explanation"]:
            continue
        kept.append(item)
    return kept


def project_result_cards(result: dict, catalog: dict[str, dict]) -> dict:
    """Project only links. All hashes and historical replay refer to the stored original."""
    projected = dict(result)
    snapshot = result.get("content_snapshot")
    if not isinstance(snapshot, dict):
        snapshot = json_loads(result.get("content_snapshot_json"), {})
    snapshot = snapshot if isinstance(snapshot, dict) else {}
    recommendation = snapshot.get("recommendation")
    recommendation = recommendation if isinstance(recommendation, dict) else {}
    ids = visible_card_ids(recommendation.get("card_ids", result.get("recommended_card_ids")), catalog)
    rules = visible_rules(recommendation.get("rules", result.get("training_recommendation_rules")), catalog)
    projected.update(recommended_card_ids=ids, training_recommendation_rules=rules)
    if not snapshot:
        return projected

    view = dict(snapshot)
    if "recommendation" in snapshot:
        view["recommendation"] = {**recommendation, "card_ids": ids, "rules": rules}
    worksheet = snapshot.get("worksheet_payload")
    if isinstance(worksheet, dict) and "recommended_card_ids" in worksheet:
        view["worksheet_payload"] = {
            **worksheet, "recommended_card_ids": visible_card_ids(worksheet["recommended_card_ids"], catalog)
        }
    if isinstance(snapshot.get("related_payloads"), list):
        view["related_payloads"] = [
            item for item in snapshot["related_payloads"]
            if isinstance(item, dict) and (item.get("content_type") != "training_card" or item.get("item_id") in ids)
        ]
    if view != snapshot:
        if "content_snapshot" in result:
            projected["content_snapshot"] = view
        projected["content_snapshot_json"] = json_dumps(view)
        projected["snapshot_projection_notice"] = "仅显示当前可用的练习引用；哈希与历史复算针对原始存档。"
    return projected
