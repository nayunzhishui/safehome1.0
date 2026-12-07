"""Rule-based non-diagnostic feedback generation."""

from database import load_content_json
from services.card_service import get_card_ids, list_cards, recommend_cards
from services.emotion_vocabulary_service import load_emotion_vocabulary

RISK_ORDER = {"low": 0, "medium": 1, "high": 2}


def _combine_text(payload: dict) -> str:
    parts = [
        payload.get("scene"),
        payload.get("event_description"),
        payload.get("parent_emotion"),
        payload.get("child_emotion"),
        payload.get("automatic_thought"),
        payload.get("body_sensation"),
        payload.get("behavior"),
        payload.get("raw_text"),
    ]
    return "\n".join(str(part) for part in parts if part)


def _highest_risk(levels: list[str]) -> str:
    if not levels:
        return "low"
    return max(levels, key=lambda level: RISK_ORDER.get(level, 0))


def _intensity_text(value) -> str:
    try:
        level = int(value)
    except (TypeError, ValueError):
        return "未记录"
    if level >= 8:
        return "较强"
    if level >= 4:
        return "中等"
    return "较轻"


def _emotion_overview(payload: dict) -> dict:
    # Show the chosen words; a typed word's stored category suffix stays out of the feedback text.
    vocabulary = load_emotion_vocabulary()
    primary_emotion = (
        vocabulary.display(payload.get("parent_emotion"), "parent")
        or vocabulary.display(payload.get("child_emotion"), "child")
    )
    scene = str(payload.get("scene") or "").strip()
    intensity = payload.get("parent_emotion_intensity")
    if intensity is None:
        intensity = payload.get("child_emotion_intensity")
    return {
        "primary_emotion": primary_emotion or "这次记录中的感受",
        "intensity_level": intensity,
        "intensity_text": _intensity_text(intensity),
        "scene": scene or "这次互动",
    }


def _trigger_summary(payload: dict, overview: dict) -> str:
    scene = overview["scene"]
    emotion = overview["primary_emotion"]
    return f"刚才在「{scene}」里，最先涌上来的感受是「{emotion}」。"


def _lexicon() -> dict:
    try:
        payload = load_content_json("writing_feedback_lexicon.json")
        return payload if isinstance(payload, dict) else {}
    except (FileNotFoundError, OSError, ValueError):
        return {}


def _infer_scene(raw_scene: str, text: str, lexicon: dict) -> str:
    scene = str(raw_scene or "").strip()
    if scene and scene not in {"其他", "这次互动"}:
        return scene
    for candidate, words in (lexicon.get("scene_inference_keywords") or {}).items():
        if any(word and word in text for word in words):
            return str(candidate)
    return scene or "其他"


def _match_emotion_note(emotion_text: str, lexicon: dict) -> str:
    notes = lexicon.get("emotion_empathy_by_emotion") or {}
    for key, note in notes.items():
        if key and key in emotion_text:
            return str(note)
    return ""


def _pattern_summary(payload: dict, labels: list[str], overview: dict, lexicon: dict, text: str) -> str:
    behavior = str(payload.get("behavior") or "").strip()
    thought = str(payload.get("automatic_thought") or "").strip()
    if behavior and thought:
        return f"脑海里冒出“{thought}”之后，紧接着做出了“{behavior}”——想法一急，动作往往就跟着绷紧。"
    if behavior:
        return f"刚才的回应是“{behavior}”，通常在出手或开口前的几秒钟，身体就已经先发紧了。"
    if thought:
        return f"脑海里闪过的念头是“{thought}”，把这句念头和眼前实际发生的事稍微分开看，心里会松一点。"
    visible_labels = [label for label in labels if label != "一般情绪记录"]
    if visible_labels:
        return "这一幕里比较明显的线索是：" + "、".join(visible_labels) + "。"
    scene = _infer_scene(overview.get("scene") or "", text, lexicon)
    scene_mechanisms = lexicon.get("scene_mechanism_by_scene") or lexicon.get("scene_pattern_by_scene") or {}
    return str(scene_mechanisms.get(scene) or scene_mechanisms.get("其他") or "琐事和疲惫叠在一起时，压力很容易让人下意识加快语速、想立刻把局面拉回正轨。")


def _contextual_support_copy(overview: dict, lexicon: dict, text: str) -> tuple[str, str]:
    scene = _infer_scene(overview.get("scene") or "", text, lexicon)
    empathy_map = lexicon.get("scene_empathy_by_scene") or {}
    alt_map = lexicon.get("scene_alternative_by_scene") or {}
    scene_empathy = str(empathy_map.get(scene) or empathy_map.get("其他") or "把这一刻如实记下来，已经帮自己把紧绷稍微松开了一角。")
    emotion_note = _match_emotion_note(str(overview.get("primary_emotion") or ""), lexicon)
    intensity = overview.get("intensity_level")
    high_note = "此刻情绪强度已经很高，先照顾呼吸和停顿，比当场把道理讲完更重要。" if isinstance(intensity, int) and intensity >= 8 else ""
    supportive = "".join(part for part in (scene_empathy, emotion_note, high_note) if part)
    alternative = str(alt_map.get(scene) or alt_map.get("其他") or "下次可以先稳住语气说一句：“刚才我们俩都有点急了，先停 3 秒喘口气，把眼下最小的一步找出来。”")
    return supportive, alternative


def generate_feedback(payload: dict) -> dict:
    """Generate supportive feedback from content/feedback_rules.json.

    This function deliberately uses transparent rules instead of AI calls.
    Feedback stays non-diagnostic and focuses on observable language/patterns.
    """

    rules_payload = load_content_json("feedback_rules.json")
    lexicon = _lexicon()
    text = _combine_text(payload)
    overview = _emotion_overview(payload)
    matched_rules = []

    for rule in rules_payload.get("rules", []):
        keywords = rule.get("match_keywords", [])
        if any(keyword and keyword in text for keyword in keywords):
            matched_rules.append(rule)

    used_general_fallback = not matched_rules
    if used_general_fallback:
        contextual_support, contextual_alt = _contextual_support_copy(overview, lexicon, text)
        matched_rules = [
            {
                "id": "general_support",
                "label": "一般情绪记录",
                "explanation": _pattern_summary(payload, [], overview, lexicon, text),
                "supportive_feedback": contextual_support,
                "alternative_response": contextual_alt,
                "recommended_card_ids": ["emotion_naming", "three_second_pause"],
                "risk_level": "low",
            }
        ]

    tags = [rule["id"] for rule in matched_rules]
    labels = [rule.get("label", rule["id"]) for rule in matched_rules]
    recommended_ids = []
    for rule in matched_rules:
        recommended_ids.extend(rule.get("recommended_card_ids", []))
    if not recommended_ids:
        recommended_ids = get_card_ids(recommend_cards(tags))

    eligible_ids = {
        card["id"]
        for card in list_cards(enabled_only=True)
        if card.get("release_policy", "shared_choice_candidate") == "shared_choice_candidate"
    }
    recommended_ids = [card_id for card_id in dict.fromkeys(recommended_ids) if card_id in eligible_ids]
    if not recommended_ids:
        recommended_ids = get_card_ids(recommend_cards(tags))
    recommended_ids = recommended_ids[:3]

    supportive_text = matched_rules[0]["supportive_feedback"]
    if not used_general_fallback:
        emotion_note = _match_emotion_note(str(overview.get("primary_emotion") or ""), lexicon)
        if emotion_note and emotion_note not in supportive_text:
            supportive_text = f"{supportive_text}{emotion_note}"

    return {
        "tags": tags,
        "labels": labels,
        "emotion_overview": overview,
        "trigger_summary": _trigger_summary(payload, overview),
        "pattern_summary": _pattern_summary(payload, labels, overview, lexicon, text),
        "supportive_feedback": supportive_text,
        "alternative_response": matched_rules[0].get("alternative_response", ""),
        "recommended_card_ids": recommended_ids,
        "risk_level": _highest_risk([rule.get("risk_level", "low") for rule in matched_rules]),
    }
