"""Approved display names and rating semantics shared by diary aggregate views."""

from services.content_loader import load_required_content
from services.peer_scene_count_service import LEGACY_SCENES


UNCERTAIN_CHILD_EMOTIONS = frozenset({"不确定", "说不清", "不知道"})


def scene_labels() -> dict[str, str]:
    """Map only catalogued labels and IDs. Never publish a free-text scene."""
    labels = {scene: scene for scenes in LEGACY_SCENES.values() for scene in scenes}
    routing = load_required_content("scene_cluster_triage_routing.json")
    for cluster in routing["scene_clusters"]:
        label = cluster["button_label"]
        labels[cluster["cluster_id"]] = label
        labels[label] = label
        for scene in cluster["member_scenarios"]:
            labels[scene] = scene
    return labels


def diary_intensity(value) -> int | None:
    """Accept integer diary ratings, including zero. Never truncate a fractional rating."""
    if isinstance(value, bool):
        return None
    if isinstance(value, str):
        value = value.strip()
        if not value.isascii() or not value.isdigit() or len(value) > 2:
            return None
        value = int(value)
    if not isinstance(value, (int, float)) or not 0 <= value <= 10 or int(value) != value:
        return None
    return int(value)
