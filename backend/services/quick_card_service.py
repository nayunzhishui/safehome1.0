"""B1 急救卡配置。

见 docs/11_商业化开发/开发框架.md 第 3 节。
只返回卡名、分组、时长和音频文件 ID，不返回卡片正文：正文由 GET /api/cards 提供，前端不能写死正文（第 1.6 节）。
"""

from __future__ import annotations

from database import load_content_json
from services.card_service import list_cards


QUICK_CARDS_FILE = "quick_cards.json"
GROUP_KEYS = ("heat", "after")
APPROVED_STATUS = "production_approved"


class QuickCardConfigError(ValueError):
    """quick_cards.json 引用了不存在或未发布（不是 production_approved）的卡。"""


def _audio_file_id(audio, card_id: str) -> str:
    entry = audio.get(card_id) if isinstance(audio, dict) else None
    if not isinstance(entry, dict):
        return ""
    file_id = entry.get("file_id")
    return file_id if isinstance(file_id, str) else ""


def build_quick_cards(quick: dict, cards_by_id: dict[str, dict]) -> dict:
    """把 quick_cards.json 和可见训练卡合并成接口返回值；不输出正文。"""
    if not isinstance(quick, dict):
        raise QuickCardConfigError("quick_cards.json 必须是对象")
    groups = quick.get("groups")
    if not isinstance(groups, list) or not groups:
        raise QuickCardConfigError("quick_cards.json 缺少 groups")
    audio = quick.get("audio") or {}

    built_groups = []
    seen_keys: set[str] = set()
    for group in groups:
        if not isinstance(group, dict):
            raise QuickCardConfigError("group 必须是对象")
        key = group.get("key")
        if key not in GROUP_KEYS:
            raise QuickCardConfigError(f"未知分组：{key}")
        if key in seen_keys:
            raise QuickCardConfigError(f"分组重复：{key}")
        seen_keys.add(key)

        label = group.get("label")
        card_ids = group.get("card_ids")
        if not label or not isinstance(card_ids, list) or not card_ids:
            raise QuickCardConfigError(f"分组 {key} 缺少 label 或 card_ids")

        cards = []
        for card_id in card_ids:
            card = cards_by_id.get(card_id)
            if not card or not card.get("enabled", True):
                raise QuickCardConfigError(f"急救卡不存在或未启用：{card_id}")
            if card.get("review_status") != APPROVED_STATUS:
                raise QuickCardConfigError(f"急救卡未正式发布：{card_id}")
            cards.append(
                {
                    "id": card_id,
                    "title": card.get("user_facing_title") or card.get("title") or "",
                    "duration_minutes": card.get("duration_minutes"),
                    "audio_file_id": _audio_file_id(audio, card_id),
                }
            )
        built_groups.append({"key": key, "label": label, "cards": cards})

    return {
        "version": quick.get("version") or "",
        "ai_notice": quick.get("ai_notice") or "",
        "groups": built_groups,
    }


def load_quick_cards() -> dict:
    """读内容文件，按 /api/cards 的同一套可见性判断补上卡名和时长。"""
    quick = load_content_json(QUICK_CARDS_FILE)
    visible = {
        card["id"]: card
        for card in list_cards(enabled_only=True)
        if card.get("id")
    }
    return build_quick_cards(quick, visible)
