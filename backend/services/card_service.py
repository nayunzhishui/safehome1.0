"""Training card loading and recommendation service."""

from contextlib import nullcontext

from flask import current_app, has_app_context

from database import get_active_connection, get_connection, load_content_json
from services.release_gate_service import (
    allow_pending_clinical_preview,
    filter_and_decorate_clinical_items,
    is_pending_clinical_item,
    is_production_release_env,
)
from services.showcase_access_service import showcase_training_cards_open
from services.temporary_content_access import temporary_content_open, boundary_with_temporary_notice


APPROVED_REVIEW_STATUSES = {"pilot_approved", "production_approved", "enabled", "trial_enabled"}


class CardCatalogUnavailableError(RuntimeError):
    """Raised when production card visibility cannot be verified due to a database failure."""


def _is_production() -> bool:
    return has_app_context() and str(current_app.config.get("APP_ENV", "development")).lower() == "production"


def list_cards(
    enabled_only: bool = True,
    include_unapproved: bool = False,
    *,
    raise_on_unavailable: bool = False,
) -> list[dict]:
    payload = load_content_json("training_cards.json")
    cards = payload.get("cards", [])
    if enabled_only:
        cards = [card for card in cards if card.get("enabled", True)]
    if is_production_release_env() and not include_unapproved:
        cards = [card for card in cards if not is_pending_clinical_item(card)]
    if _is_production() and not include_unapproved and not showcase_training_cards_open() and not temporary_content_open("training_cards"):
        cards = [card for card in cards if card.get("review_status") in APPROVED_REVIEW_STATUSES]
    if _is_production():
        # A missing sync index cannot confirm availability for check-ins or feedback.
        synced_ids = _database_card_ids() if enabled_only else _database_card_ids(enabled_only=False)
        if synced_ids is None:
            if raise_on_unavailable:
                raise CardCatalogUnavailableError("训练卡目录依赖数据库暂不可用")
            synced_ids = set()
        cards = [card for card in cards if card.get("id") in synced_ids]
    return filter_and_decorate_clinical_items(
        cards,
        allow_preview=allow_pending_clinical_preview() or include_unapproved,
    )


def get_card(
    card_id: str,
    *,
    enabled_only: bool = True,
    include_unapproved: bool = False,
    raise_on_unavailable: bool = False,
) -> dict | None:
    target_id = str(card_id or "").strip()
    if not target_id:
        return None
    for card in list_cards(
        enabled_only=enabled_only,
        include_unapproved=include_unapproved,
        raise_on_unavailable=raise_on_unavailable,
    ):
        if str(card.get("id") or "") == target_id:
            return card
    return None


def _database_card_ids(*, enabled_only: bool = True) -> set[str] | None:
    try:
        active = get_active_connection()
        with nullcontext(active) if active is not None else get_connection() as conn:
            sql = "SELECT id FROM training_cards"
            if enabled_only:
                sql += " WHERE enabled = 1"
            rows = conn.execute(sql).fetchall()
    except Exception as exc:
        message = str(exc).lower()
        if "no such table" in message or "doesn't exist" in message:
            current_app.logger.warning("training_card_database_table_missing")
            return set()
        current_app.logger.warning("training_card_database_ids_unavailable")
        return None
    return {str(row["id"]) for row in rows}


def recommend_cards(
    tags: list[str] | None = None,
    limit: int = 3,
    *,
    raise_on_unavailable: bool = False,
) -> list[dict]:
    cards = [
        card
        for card in list_cards(enabled_only=True, raise_on_unavailable=raise_on_unavailable)
        if card.get("release_policy", "shared_choice_candidate") == "shared_choice_candidate"
    ]
    return rank_visible_cards(cards, tags, limit)


def rank_visible_cards(cards: list[dict], tags: list[str] | None = None, limit: int = 3) -> list[dict]:
    """Reuse the same request's eligible card set for a fallback recommendation."""
    tags = [tag for tag in (tags or []) if tag]
    if not tags:
        return cards[:limit]

    tag_set = set(tags)

    def score(card: dict) -> int:
        return len(tag_set.intersection(card.get("tags", [])))

    ranked = sorted(cards, key=lambda card: (score(card), card.get("id", "")), reverse=True)
    matched = [card for card in ranked if score(card) > 0]
    if matched:
        return matched[:limit]

    cards_by_type: dict[str, list[dict]] = {}
    for card in cards:
        cards_by_type.setdefault(card.get("type") or "general", []).append(card)
    diverse_cards = [type_cards[0] for type_cards in cards_by_type.values()]
    return diverse_cards[:limit]


def get_card_ids(cards: list[dict]) -> list[str]:
    return [card["id"] for card in cards if "id" in card]
