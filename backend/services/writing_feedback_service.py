# Author: Antigravity | Date: 2026-12-01 | Tool created by Antigravity
"""写后反馈规则服务，词表来自 content/writing_feedback_lexicon.json。"""
from __future__ import annotations
import re
from typing import Callable
from database import load_content_json
from services.release_gate_service import CLINICAL_PREVIEW_BANNER, allow_pending_clinical_preview, content_release_gate, is_pending_clinical_item
from services.unified_risk_engine import evaluate_and_persist, evaluate_unified_risk
FEEDBACK_RULES_FILE = "feedback_rules.json"
DIARY_TRAINING_MAP_FILE = "diary_training_map.json"
ASSESSMENT_TRAINING_MAP_FILE = "assessment_training_map.json"
PERFECTIONISM_GRID_FILE = "parenting_perfectionism_grid.json"
PHRASE_LIBRARY_FILE = "phrase_library.json"
WRITING_FEEDBACK_LEXICON_FILE = "writing_feedback_lexicon.json"
WRITING_FEEDBACK_MAX_TEXT_CHARS = 2000
WRITING_FEEDBACK_MAX_SCENE_CHARS = 64
WRITING_FEEDBACK_MAX_CONTEXT_CHARS = 500
WRITING_FEEDBACK_MAX_CONTEXT_KEYS = 32
WRITING_FEEDBACK_BOUNDARY_NOTICE = "以上回应供日常自我梳理与亲子沟通参考，不替代医院心理门诊或紧急医疗救助。"
WRITING_CRISIS_BOUNDARY_NOTICE = "安全优先：当出现自伤、他伤、家庭暴力或失控伤害风险时，系统已暂停普通练习建议，请优先联系现实中的可信支持或紧急援助（12356 / 12338 / 110 / 120）。"
AI_ADAPTER = None
def _safe_load_content(filename: str, loader: Callable[[str], dict] | None = None) -> dict:
    try: payload = (loader or load_content_json)(filename)
    except (FileNotFoundError, OSError, ValueError): return {}
    return payload if isinstance(payload, dict) else {}
def load_writing_feedback_lexicon(loader: Callable[[str], dict] | None = None) -> dict: return _safe_load_content(WRITING_FEEDBACK_LEXICON_FILE, loader)
def _lexicon_value(name: str, loader=None, default=None):
    value = load_writing_feedback_lexicon(loader).get(name)
    return default if value is None else value
def _default_lexicon_value(name, default): return _lexicon_value(name, default=default)
VAGUE_EMOTION_TOKENS = tuple(_default_lexicon_value("vague_emotion_tokens", []))
VAGUE_FILLER_TOKENS = tuple(_default_lexicon_value("vague_filler_tokens", []))
SCENE_INFERENCE_KEYWORDS = tuple((str(scene), tuple(words)) for scene, words in _default_lexicon_value("scene_inference_keywords", {}).items())
PERFECTIONISM_KEYWORD_RULES = tuple((str(rule.get("rule_id") or ""), str(rule.get("cell_id") or ""), tuple(rule.get("keywords") or [])) for rule in _default_lexicon_value("perfectionism_keyword_rules", []) if isinstance(rule, dict))
GENTLE_FOLLOWUP_BY_SCENE = _default_lexicon_value("gentle_followup_by_scene", {})
DEFAULT_GENTLE_FOLLOWUP = str(_default_lexicon_value("default_gentle_followup", ""))
def ai_adapter_enabled() -> bool: return False
def _ai_result(payload: dict) -> None: return None
def _strip_punctuation_and_space(text: str) -> str: return re.sub(r"[\s，。！？、；：“”\"'‘’（）()【】\[\]《》…—\-~!?.,;:/\\|]+", "", str(text or ""))
def _extract_writing_excerpt(text: str, max_len: int = 24) -> str:
    compact = re.sub(r"\s+", " ", str(text or "")).strip()
    if len(compact) <= max_len: return compact
    clipped = compact[:max_len]
    for separator in ("，", "。", "！", "？", "；", ",", " "):
        index = clipped.rfind(separator)
        if index >= 10: clipped = clipped[:index]; break
    return clipped.rstrip("，。！？；, ") + "…"
def _parse_mood_score(value) -> int | None:
    if value is None or value == "": return None
    try:
        score = int(round(float(value)))
    except (TypeError, ValueError):
        return None
    return max(0, min(10, score))
def _describe_mood_intensity(mood_score: int | None) -> tuple[str | None, str]:
    if mood_score is None: return None, ""
    if mood_score >= 8: return "高度紧绷", "这会儿心里已经绷到顶了，先不用急着讲道理，把刚才那口气缓缓吐出来。"
    if mood_score >= 5: return "明显紧绷", "这会儿情绪明显紧绷，先缓一拍，不必急着马上把事情拉回正轨。"
    if mood_score >= 3: return "轻度波动", "趁着心里还有余地，现在停下来看一眼刚才卡住的地方最省力。"
    return "相对平稳", ""
def _infer_writing_scene(raw_scene: str, text: str, lexicon: dict | None = None, *, source: str = "", context: dict | None = None) -> str:
    scene = str(raw_scene or "").strip()
    if scene and scene != "其他": return scene
    pairs = lexicon or {"scene_inference_keywords": dict(SCENE_INFERENCE_KEYWORDS)}
    program_id = str((context or {}).get("program_id") or "").strip()
    mapped = str((pairs.get("program_scene_map") or {}).get(program_id) or "").strip() if program_id else ""
    if mapped: return mapped
    for candidate_scene, keywords in (pairs.get("scene_inference_keywords") or {}).items():
        if any(keyword in text for keyword in keywords): return candidate_scene
    source_key = str(source or (context or {}).get("source") or "").strip()
    default_scene = str((pairs.get("source_scene_defaults") or {}).get(source_key) or "").strip() if source_key else ""
    return default_scene or scene or "其他"
def _evaluate_writing_quality(text: str, scene: str, lexicon: dict | None = None) -> dict:
    values = lexicon or {}
    emotion_tokens = tuple(values.get("vague_emotion_tokens") or VAGUE_EMOTION_TOKENS)
    filler_tokens = tuple(values.get("vague_filler_tokens") or VAGUE_FILLER_TOKENS)
    cleaned = _strip_punctuation_and_space(text)
    char_count = len(cleaned)
    residual = cleaned
    for token in sorted(emotion_tokens + filler_tokens, key=len, reverse=True): residual = residual.replace(token, "")
    is_too_short, is_vague_only = char_count < 12, len(residual) < 4
    if is_too_short or is_vague_only:
        reason = "short_and_vague" if is_too_short and is_vague_only else ("too_short" if is_too_short else "vague_emotion_only")
        followups = values.get("gentle_followup_by_scene") or GENTLE_FOLLOWUP_BY_SCENE
        return {
            "needs_gentle_followup": True, "status": "gentle_followup", "reason": reason,
            "effective_char_count": char_count,
            "gentle_followup": followups.get(scene) or values.get("default_gentle_followup") or DEFAULT_GENTLE_FOLLOWUP,
        }
    return {"needs_gentle_followup": False, "status": "specific_enough", "reason": "concrete_record", "effective_char_count": char_count, "gentle_followup": ""}
def _match_assessment_rule(context: dict, loader=None) -> dict | None:
    worksheet_id = str(context.get("worksheet_id") or "").strip()
    if not worksheet_id: return None
    dimension = str(context.get("dimension") or "").strip()
    level = str(context.get("level") or "").strip()
    profile_code = str(context.get("profile_code") or "").strip()
    rules = _safe_load_content(ASSESSMENT_TRAINING_MAP_FILE, loader).get("rules") or []
    profile_match = default_match = None
    for rule in rules:
        if not isinstance(rule, dict):
            continue
        condition = rule.get("trigger_condition") or {}
        if str(condition.get("worksheet_id") or "").strip() != worksheet_id:
            continue
        condition_dimension = str(condition.get("dimension") or "").strip()
        condition_level = str(condition.get("level") or "").strip()
        if dimension and condition_dimension == dimension and (not level or condition_level == level):
            return rule
        if profile_code and str(condition.get("profile_code") or "").strip() == profile_code:
            profile_match = rule
        if not condition.get("dimension") and not condition.get("profile_code") and default_match is None:
            default_match = rule
    return profile_match or default_match
def _match_phrase_support(scene: str, loader=None) -> dict | None:
    payload = _safe_load_content(PHRASE_LIBRARY_FILE, loader)
    if not payload:
        return None
    matching_scenes = [item for item in payload.get("scenes") or [] if isinstance(item, dict) and str(item.get("scene") or "").strip() == scene]
    action_tip = str((matching_scenes[0] if matching_scenes else {}).get("action_tip") or "").strip()
    phrase_item = next((item for item in payload.get("phrases") or [] if isinstance(item, dict) and str(item.get("scene") or "").strip() == scene and item.get("text")), None)
    if not action_tip and not phrase_item: return None
    return {
        "scene": scene, "phrase_id": str((phrase_item or {}).get("id") or "") or None,
        "text": str((phrase_item or {}).get("text") or "").strip(), "action_tip": action_tip,
    }
def _collect_context_text_parts(value, *, depth: int = 0) -> list[str]:
    if depth > 4: raise ValueError("补充上下文嵌套层级过深。")
    if value is None: return []
    if isinstance(value, str): return [value]
    if isinstance(value, (int, float, bool)): return [str(value)]
    if isinstance(value, dict):
        if len(value) > WRITING_FEEDBACK_MAX_CONTEXT_KEYS: raise ValueError("补充上下文字段数量过多。")
        parts = []
        for key, nested in value.items():
            if len(str(key)) > WRITING_FEEDBACK_MAX_SCENE_CHARS: raise ValueError("补充上下文字段名过长。")
            parts.extend(_collect_context_text_parts(nested, depth=depth + 1))
        return parts
    if isinstance(value, (list, tuple)):
        if len(value) > WRITING_FEEDBACK_MAX_CONTEXT_KEYS: raise ValueError("补充上下文条目数量过多。")
        return [item for nested in value for item in _collect_context_text_parts(nested, depth=depth + 1)]
    return [str(value)]
def _validate_writing_feedback_inputs(payload: dict) -> tuple[str, str, dict, str]:
    raw_text = "" if payload.get("text") is None else str(payload.get("text"))
    if len(raw_text) > WRITING_FEEDBACK_MAX_TEXT_CHARS:
        raise ValueError("单次书写内容请控制在 2000 字以内。")
    text = raw_text.strip()
    if not text:
        raise ValueError("请先写下一点此刻的片段或感受。")
    raw_scene = "" if payload.get("scene") is None else str(payload.get("scene"))
    if len(raw_scene) > WRITING_FEEDBACK_MAX_SCENE_CHARS:
        raise ValueError("场景名称请控制在 64 字以内。")
    scene_input = raw_scene.strip()
    raw_note = "" if payload.get("note") is None else str(payload.get("note"))
    if len(raw_note) > WRITING_FEEDBACK_MAX_CONTEXT_CHARS:
        raise ValueError("补充说明请控制在 500 字以内。")
    top_note = raw_note.strip()
    raw_context = payload.get("context")
    context_dict, context_parts = {}, []
    if raw_context is None:
        context_note = ""
    elif isinstance(raw_context, str):
        if len(raw_context) > WRITING_FEEDBACK_MAX_CONTEXT_CHARS:
            raise ValueError("补充上下文请控制在 500 字以内。")
        context_note, context_parts = raw_context.strip(), [raw_context]
    elif isinstance(raw_context, dict):
        context_dict = raw_context
        raw_context_note = raw_context.get("note")
        if raw_context_note is not None and len(str(raw_context_note)) > WRITING_FEEDBACK_MAX_CONTEXT_CHARS:
            raise ValueError("补充说明请控制在 500 字以内。")
        context_parts = _collect_context_text_parts(raw_context)
        if sum(len(part) for part in context_parts) > WRITING_FEEDBACK_MAX_CONTEXT_CHARS:
            raise ValueError("补充上下文请控制在 500 字以内。")
        context_note = "" if raw_context_note is None else str(raw_context_note).strip()
    else:
        if len(str(raw_context)) > WRITING_FEEDBACK_MAX_CONTEXT_CHARS:
            raise ValueError("补充上下文请控制在 500 字以内。")
        raise ValueError("补充上下文格式不正确。")
    extra_length = sum(
        len(value.strip()) for key, value in payload.items()
        if key not in {"text", "scene", "note", "context"} and isinstance(value, str)
    )
    total_length = len(text) + len(scene_input) + len(top_note) + sum(len(part.strip()) for part in context_parts) + extra_length
    if total_length > WRITING_FEEDBACK_MAX_TEXT_CHARS:
        raise ValueError("单次书写内容请控制在 2000 字以内。")
    return text, scene_input, context_dict, "\n".join(part for part in (top_note, context_note) if part)
def evaluate_writing_feedback(payload: dict, *, user_id=None, loader: Callable[[str], dict] | None = None) -> dict:
    if not isinstance(payload, dict): raise ValueError("请求体格式不正确。")
    text, scene_input, context_dict, context_text = _validate_writing_feedback_inputs(payload)
    lexicon = load_writing_feedback_lexicon(loader)
    mood_score = _parse_mood_score(payload.get("mood_score"))
    mood_label, mood_note = _describe_mood_intensity(mood_score)
    source_input = str(payload.get("source") or context_dict.get("source") or "").strip()
    scene = _infer_writing_scene(scene_input, text, lexicon, source=source_input, context=context_dict)
    risk_payload = {"text": f"{text}\n{context_text}".strip(), "temperature": mood_score, "scene_cluster": payload.get("scene_cluster")}
    if user_id:
        from database import get_connection
        with get_connection() as connection:
            risk_result = evaluate_and_persist(connection, user_id, risk_payload, source_type="text")
            connection.commit()
    else:
        risk_result = evaluate_unified_risk(risk_payload)
    if risk_result["risk_tier"] == "high":
        category_id, rule_source = risk_result["risk_subtype"], "unified_risk_triage.json"
        safety_guidance = {
            "title": "此刻先暂停记录，安全放在第一位",
            "message": risk_result["safe_response"],
            "hotlines": [dict(item, name=item["official_name"]) for item in risk_result["hotlines_ordered"]],
            "immediate_steps": [
                "先把手机放稳、暂时离开当前冲突房间或远离可能造成伤害的物品，确保你和孩子都在安全位置。",
                "立刻给身边一位可信任的家人/朋友打电话搭把手，或拨打全国统一心理援助热线 12356、全国妇联妇女维权公益服务热线 12338、紧急报警 110 / 医疗急救 120。",
            ],
            "emergency_routes": ["/pages/emergency-guide/index", "/pages/emergency-resources/index"],
        }
        mirror = "看到你写下的这些话，能感受到此刻的压力已经非常沉重，甚至让人快要扛不住。"
        pattern = "当出现可能伤害自己、孩子或他人以及现实安全威胁的信号时，此刻最重要的不是分析原因或做普通练习，而是立刻护住安全。"
        micro_step = "现在先暂停写作业或复盘：立刻退开一步到安全空间，联系可信任的家人搭把手，或直接拨打全国统一心理援助热线 12356、全国妇联妇女维权公益服务热线 12338（紧急情况拨打 110 / 120）。"
        matched_rule_id = f"crisis_intercept:{category_id}"
        crisis = {
            "scene": scene, "mood_score": mood_score, "mood_intensity_label": mood_label,
            "crisis_intercept": True, "crisis_triggered": True, "risk_level": risk_result["risk_level"],
            "risk_assessment": risk_result, "safety_notice": risk_result["safe_response"],
            "hotlines": risk_result["hotlines_ordered"], "safety_guidance": safety_guidance,
            "quality_check": {"needs_gentle_followup": False, "status": "crisis_intercept", "reason": "crisis_intercept", "effective_char_count": len(_strip_punctuation_and_space(text)), "gentle_followup": ""},
            "response": {"mirror": mirror, "pattern": pattern, "micro_step": micro_step},
            "mirror": mirror, "pattern": pattern, "micro_step": micro_step, "matched_rule_id": matched_rule_id,
            "matched_rule_source": rule_source, "recommended_card_ids": [], "suggested_phrase": None,
            "audit": {"source": source_input or None, "matched_rule_id": matched_rule_id, "matched_rule_source": rule_source, "feedback_rule_ids": [], "assessment_rule_id": None, "perfectionism_cell_id": None, "phrase_scene": None, "phrase_id": None, "risk_level": "high", "safety_route": risk_result.get("safety_route") or "urgent_human_review", "extra_harm_keywords": risk_result["matched_rule_ids"]},
            "boundary_notice": WRITING_CRISIS_BOUNDARY_NOTICE,
        }
        return crisis
    quality_check = _evaluate_writing_quality(text, scene, lexicon)
    feedback_payload = _safe_load_content(FEEDBACK_RULES_FILE, loader)
    feedback_rules = [rule for rule in feedback_payload.get("rules") or [] if isinstance(rule, dict) and any(keyword and keyword in text for keyword in rule.get("match_keywords") or [])]
    feedback_ids = [str(rule.get("id") or "") for rule in feedback_rules if rule.get("id")]
    diary_rules = [rule for rule in _safe_load_content(DIARY_TRAINING_MAP_FILE, loader).get("rules") or [] if isinstance(rule, dict)]
    diary_by_id = {str(rule.get("rule_id") or ""): rule for rule in diary_rules if rule.get("rule_id")}
    preview_allowed = allow_pending_clinical_preview()
    grid_payload = _safe_load_content(PERFECTIONISM_GRID_FILE, loader)
    grid_gate = content_release_gate(grid_payload)
    grid_is_pending = is_pending_clinical_item(grid_payload)
    grid_allowed = bool(grid_payload) and grid_gate["allowed"] and (preview_allowed or not grid_is_pending)
    pp_rule_id = pp_cell_id = None
    for rule_id, cell_id, keywords in (
        (str(rule.get("rule_id") or ""), str(rule.get("cell_id") or ""), tuple(rule.get("keywords") or []))
        for rule in lexicon.get("perfectionism_keyword_rules") or []
        if isinstance(rule, dict)
    ):
        if any(keyword in text for keyword in keywords):
            pp_rule_id, pp_cell_id = rule_id, cell_id if grid_allowed else None
            if scene == "其他":
                scene = "养育完美主义"
            break
    pp_cell_note = ""
    if pp_cell_id:
        pp_cell_note = next((str(cell.get("normalized_note") or "").strip() for cell in grid_payload.get("cells") or [] if isinstance(cell, dict) and cell.get("id") == pp_cell_id), "")
    matched_diary_rule, is_specific_match = None, False
    if pp_rule_id and pp_rule_id in diary_by_id:
        matched_diary_rule, is_specific_match = diary_by_id[pp_rule_id], True
    elif feedback_ids:
        matched_diary_rule = next((r for r in diary_rules if (r.get("trigger_condition") or {}).get("feedback_rule_id") in feedback_ids and str((r.get("trigger_condition") or {}).get("scene") or "").strip() == scene), None)
        if matched_diary_rule is None:
            matched_diary_rule = next((r for r in diary_rules if (r.get("trigger_condition") or {}).get("feedback_rule_id") in feedback_ids and not (r.get("trigger_condition") or {}).get("scene")), None)
        is_specific_match = matched_diary_rule is not None
    if matched_diary_rule is None:
        matched_diary_rule = next(
            (rule for rule in diary_rules if str((rule.get("trigger_condition") or {}).get("scene") or "").strip() == scene and not (rule.get("trigger_condition") or {}).get("feedback_rule_id")),
            None,
        ) or diary_by_id.get("diary_scene_fallback_other")
    assessment_rule = _match_assessment_rule(context_dict, loader)
    if is_specific_match and matched_diary_rule:
        primary_rule, matched_rule_id = matched_diary_rule, str(matched_diary_rule.get("rule_id") or "")
        matched_rule_source = PERFECTIONISM_GRID_FILE if pp_rule_id and pp_cell_id and grid_allowed else DIARY_TRAINING_MAP_FILE
    elif assessment_rule:
        primary_rule, matched_rule_id, matched_rule_source = assessment_rule, str(assessment_rule.get("rule_id") or ""), ASSESSMENT_TRAINING_MAP_FILE
    elif matched_diary_rule:
        primary_rule, matched_rule_id, matched_rule_source = matched_diary_rule, str(matched_diary_rule.get("rule_id") or ""), DIARY_TRAINING_MAP_FILE
    else:
        primary_rule, matched_rule_id, matched_rule_source = {}, "writing_general_support", FEEDBACK_RULES_FILE
    phrase_support = _match_phrase_support(scene, loader)
    excerpt = _extract_writing_excerpt(text)
    scene_empathy = str((lexicon.get("scene_empathy_by_scene") or {}).get(scene) or "")
    emo_note = next((str(v) for k, v in (lexicon.get("emotion_empathy_by_emotion") or {}).items() if k and (k in text or k in str(payload.get("emotion") or context_dict.get("emotion") or ""))), "")
    if quality_check["needs_gentle_followup"]:
        mirror = f"记下了“{excerpt}”。哪怕只有短短几字，把堵在心里的感受落到纸上，紧绷感就已经松开了一角。{mood_note}".strip()
    elif mood_score is not None and mood_score >= 8:
        mirror = f"“{excerpt}”——「{scene}」这一幕来得又急又猛，{scene_empathy or '换作谁卡在当场都很难保持平稳。'}{mood_note}".strip()
    else:
        mirror = f"“{excerpt}”——{scene_empathy or f'在「{scene}」里反复拉扯确实很耗心力。'}{emo_note}{mood_note}".strip()
    primary_reason = str(primary_rule.get("reason") or "").strip()
    explanation = str(feedback_rules[0].get("explanation") or "").strip() if feedback_rules else ""
    scene_pattern = str((lexicon.get("scene_mechanism_by_scene") or lexicon.get("scene_pattern_by_scene") or {}).get(scene) or "").strip()
    fallback_pattern = scene_pattern if matched_rule_id.startswith("diary_scene_fallback_") else ""
    if pp_cell_note: pattern = pp_cell_note
    elif fallback_pattern or primary_reason: pattern = fallback_pattern or primary_reason
    elif explanation: pattern = explanation
    else: pattern = scene_pattern or "累意和担心叠在一起时，人很容易下意识提高语速、想立刻把事情拉回正轨，反而让双方都绷得更紧。"
    scene_alternative = str((lexicon.get("scene_alternative_by_scene") or {}).get(scene) or "").strip()
    fallback_alternative = scene_alternative if matched_rule_id == "diary_scene_fallback_other" else ""
    suggestion = str(primary_rule.get("today_suggestion") or "").strip()
    alternative = str((feedback_rules[0].get("alternative_response") if feedback_rules else "") or scene_alternative).strip()
    step_parts = [fallback_alternative or suggestion or alternative or "今晚先不做大改动，挑一个 3 分钟内能完成的小停顿，先把自己的呼吸放慢。"]
    if phrase_support:
        step_parts.append(phrase_support["action_tip"] if phrase_support.get("action_tip") else f"顺口可以借用一句：“{phrase_support['text']}”")
    micro_step = "".join(step_parts)
    cards = {str(card.get("id")): card for card in _safe_load_content("training_cards.json", loader).get("cards") or [] if isinstance(card, dict) and card.get("id")}
    recommended_card_ids, used_pending_card = [], False
    for card_id in [str(value) for value in primary_rule.get("recommended_card_ids") or [] if value]:
        card_meta = cards.get(card_id)
        if card_meta and not content_release_gate(card_meta)["allowed"]:
            continue
        if is_pending_clinical_item(card_meta):
            if not preview_allowed:
                continue
            used_pending_card = True
        recommended_card_ids.append(card_id)
        if len(recommended_card_ids) >= 3:
            break
    if not risk_result["allow_recommended_training_cards"]:
        recommended_card_ids = []
    phrase = {"text": phrase_support["text"], "action_tip": phrase_support["action_tip"]} if phrase_support else None
    uses_preview = bool(preview_allowed and ((pp_cell_id and grid_is_pending) or used_pending_card))
    result = {
        "scene": scene, "mood_score": mood_score, "mood_intensity_label": mood_label,
        "crisis_intercept": False, "crisis_triggered": False, "risk_level": risk_result["risk_level"],
        "risk_assessment": risk_result, "safety_notice": risk_result["safe_response"] if risk_result["risk_level"] != "low" else None,
        "hotlines": risk_result["hotlines_ordered"], "safety_guidance": None,
        "is_clinical_preview": uses_preview, "preview_banner": CLINICAL_PREVIEW_BANNER if uses_preview else "",
        "quality_check": quality_check, "response": {"mirror": mirror, "pattern": pattern, "micro_step": micro_step},
        "mirror": mirror, "pattern": pattern, "micro_step": micro_step, "matched_rule_id": matched_rule_id,
        "matched_rule_source": matched_rule_source, "recommended_card_ids": recommended_card_ids, "suggested_phrase": phrase,
        "audit": {"source": source_input or None, "matched_rule_id": matched_rule_id, "matched_rule_source": matched_rule_source, "feedback_rule_ids": feedback_ids, "assessment_rule_id": str((assessment_rule or {}).get("rule_id") or "") or None, "perfectionism_cell_id": pp_cell_id, "phrase_scene": (phrase_support or {}).get("scene"), "phrase_id": (phrase_support or {}).get("phrase_id"), "risk_level": risk_result["risk_level"], "safety_route": risk_result["safety_route"]},
        "boundary_notice": WRITING_FEEDBACK_BOUNDARY_NOTICE,
    }
    return result
