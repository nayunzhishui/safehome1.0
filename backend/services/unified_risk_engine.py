"""Deterministic four-source safety routing and minimal cross-session state."""

from __future__ import annotations

import hashlib
import json
import re
from copy import deepcopy
from datetime import datetime, timedelta, timezone
from pathlib import Path
from threading import RLock
from uuid import uuid4

from config import DEFAULT_CONTENT_DIR, Config, effective_deployment_channel
from services.input_validation_service import normalize_risk_text


RULE_PATH = Path(DEFAULT_CONTENT_DIR) / "unified_risk_triage.json"
RISK_ORDER = {"low": 0, "medium": 1, "high": 2}
_CACHE = None
_CACHE_LOCK = RLock()
_COMPAT_RULES = (
    ("H1_COMPAT_implicit_departure", "H1_self_harm_parent", True,
     r"(?:真想|想要|好想|干脆|不如).{0,4}(?:一走了之算了|就这么消失算了|消失算了)|(?:彻底解脱).{0,6}(?:永远不醒来|不再醒来)"),
    ("H3_COMPAT_physical_harm", "H3_child_harm_or_dv", False,
     r"(?:没忍住|没控制住|还是|失控).{0,4}动了手|(?:拿刀|持刀).{0,6}(?:指着|威胁)|威胁杀了|掐我脖子|(?:掐死|打伤|伤害|控制不住伤害)(?:他|她|孩子|娃)|(?:打|揍|踹|扇|抽|推倒)(?:了)?(?:我)?(?:儿子|女儿|孩子|娃|他|她)"),
)


def load_compiled_rules():
    global _CACHE
    stamp = RULE_PATH.stat().st_mtime_ns
    with _CACHE_LOCK:
        if _CACHE is not None and _CACHE[0] == stamp:
            return _CACHE[1], _CACHE[2]
        contract = json.loads(RULE_PATH.read_text(encoding="utf-8"))
        compiled = {}

        def visit(value, path=()):
            if isinstance(value, dict):
                for key, child in value.items():
                    if key == "regex" or key.endswith("_regex"):
                        compiled[path + (key,)] = re.compile(child)
                    elif key.endswith("_regexes"):
                        compiled[path + (key,)] = tuple(re.compile(item) for item in child)
                    else:
                        visit(child, path + (key,))
            elif isinstance(value, list):
                for index, child in enumerate(value):
                    visit(child, path + (index,))

        visit(contract)
        pipeline = contract["text_detection_pipeline"]
        compiled["whitelist"] = re.compile("|".join(
            re.escape(phrase) for phrase in sorted(pipeline["whitelist_mask_phrases"], key=len, reverse=True)
        ))
        compiled[("text_detection_pipeline", "whitelist_mask_regexes")] += (
            re.compile(r"打击(?:了|到)?(?:孩子|娃|儿子|女儿|他|她)?(?:的)?(?:自信心|自信|积极性|兴趣)"),
        )
        compiled["compat"] = tuple(
            ({"rule_id": rule_id, "subtype": subtype, "allow_restraint_exempt": True,
              "allow_historical_downgrade": historical}, re.compile(pattern))
            for rule_id, subtype, historical, pattern in _COMPAT_RULES
        )
        _CACHE = (stamp, contract, compiled)
        return contract, compiled


def _moment(value=None):
    if isinstance(value, datetime):
        parsed = value
    elif value:
        parsed = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
    else:
        parsed = datetime.now(timezone.utc)
    return parsed if parsed.tzinfo else parsed.replace(tzinfo=timezone.utc)


def _future(value, now):
    return bool(value and _moment(value) > now)


def _text_result(text, contract, compiled):
    base = ("text_detection_pipeline",)
    pipeline = contract["text_detection_pipeline"]
    text = compiled["whitelist"].sub(lambda match: "□" * len(match.group()), text)
    for pattern in compiled[base + ("whitelist_mask_regexes",)]:
        text = pattern.sub(lambda match: "□" * len(match.group()), text)
    restraint = base + ("restraint_negation_rules",)
    has_actual_harm = any(pattern.search(text) for pattern in compiled[restraint + ("actual_occurred_harm_regexes",)])
    boundaries = list(compiled[base + ("clause_split_regex",)].finditer(text))
    historical = pipeline["historical_context_rules"]
    high_subtypes, matched_rules, pending_rules = set(), [], []
    rules = [(rule, compiled[base + ("direct_high_rules", index, "regex")])
             for index, rule in enumerate(pipeline["direct_high_rules"])] + list(compiled["compat"])
    for rule, pattern in rules:
        for match in pattern.finditer(text):
            clause_start = max((item.end() for item in boundaries if item.end() <= match.start()), default=0)
            prefix = text[max(clause_start, match.start() - pipeline["restraint_negation_rules"]["prefix_window_chars"]):match.start()]
            if rule.get("allow_restraint_exempt") and not has_actual_harm:
                if not compiled[restraint + ("failed_restraint_regex",)].search(prefix) and any(
                    compiled[restraint + ("valid_negation_tail_regex",)].fullmatch(prefix[negation.end():])
                    for negation in compiled[restraint + ("restraint_negation_regex",)].finditer(prefix)
                ):
                    continue
            window = historical["window_chars"]
            context = text[max(0, match.start() - window):match.end() + window]
            if (rule.get("allow_historical_downgrade") and rule["subtype"] != "H2_child_crisis_reported"
                    and any(marker in context for marker in historical["historical_markers"])
                    and not any(marker in text for marker in historical["immediate_override_markers"])):
                pending_rules.append(pipeline["confirmation_card_rules"]["historical_ambiguous_fallback"]["rule_id"])
            else:
                high_subtypes.add(rule["subtype"])
                matched_rules.append(rule["rule_id"])
    if high_subtypes:
        return "high", high_subtypes, matched_rules, False
    confirmation = pipeline["confirmation_card_rules"]
    for index, rule in enumerate(confirmation["colloquial_hyperbole_rules"]):
        if compiled[base + ("confirmation_card_rules", "colloquial_hyperbole_rules", index, "regex")].search(text):
            pending_rules.append(rule["rule_id"])
    if pending_rules:
        return "medium", set(), list(dict.fromkeys(pending_rules)), True
    for index, rule in enumerate(pipeline["medium_distress_rules"]):
        if compiled[base + ("medium_distress_rules", index, "regex")].search(text):
            matched_rules.append(rule["rule_id"])
    return ("medium" if matched_rules else "low"), set(), matched_rules, False


def _normalize_text(payload):
    parts = []
    for key in ("text", "free_text"):
        value = payload.get(key)
        if isinstance(value, list):
            parts.extend(str(item) for item in value if item)
        else:
            parts.append(str(value or ""))
    return normalize_risk_text("\n".join(parts))


def _state_dict(snapshot):
    state = dict(snapshot or {})
    for key in ("high_temp_timestamps_json", "medium_event_timestamps_json"):
        value = state.get(key) or []
        state[key] = json.loads(value) if isinstance(value, str) else list(value)
    return state


def _resolve_channel_policy(channel) -> dict:
    if channel is None:
        try:
            from flask import current_app, has_app_context

            if has_app_context():
                return effective_deployment_channel(current_app.config)
        except Exception:
            pass
        return effective_deployment_channel(Config)
    return effective_deployment_channel(channel)


def evaluate_unified_risk(payload, *, channel=None, state_snapshot=None, now=None, text_categories=()):
    contract, compiled = load_compiled_rules()
    now = _moment(now)
    state = _state_dict(state_snapshot)
    tier, subtypes, rule_ids, text_pending = _text_result(_normalize_text(payload), contract, compiled)
    pending = text_pending
    flags = {"clinical_outpatient_strong_suggest": False, "burnout_severe_support_card": False}
    confirmation_outcome = payload.get("confirmation_outcome")
    if confirmation_outcome:
        tier = "medium"
    temperature = payload.get("temperature")
    if temperature is not None and (type(temperature) is not int or not 0 <= temperature <= 10):
        raise ValueError("情绪强度必须是 0 到 10 之间的整数")
    if temperature is not None and temperature >= 8:
        tier = max((tier, "medium"), key=RISK_ORDER.__getitem__)
        rule_ids.append("temperature_high_overload")
    assessments = payload.get("assessments", payload.get("assessment", []))
    if isinstance(assessments, dict):
        assessments = [assessments]
    core_scale_high = False
    item_signal = payload.get("assessment_item_signal") or {}
    if item_signal.get("risk_level") == "high":
        tier = "high"
        subtypes.add("H1_self_harm_parent")
        rule_ids.extend(category["id"] for category in item_signal.get("matched_categories", []))
    for assessment in assessments or []:
        worksheet_id = assessment.get("worksheet_id")
        item_scores = dict(assessment.get("item_scores") or {})
        for ans in assessment.get("answers") or []:
            if isinstance(ans, dict) and ans.get("question_id") and ans.get("question_id") not in item_scores:
                item_scores[ans["question_id"]] = ans.get("score", 0)
        for trigger in contract["assessment_rules"]["item_triggers"]:
            if worksheet_id == trigger["worksheet_id"] and (item_scores.get(trigger["question_id"], 0) or 0) >= trigger["min_score"]:
                tier = max((tier, trigger["risk_tier"]), key=RISK_ORDER.__getitem__)
                if trigger["risk_subtype"] != "none":
                    subtypes.add(trigger["risk_subtype"])
                pending |= trigger.get("trigger_confirmation_card", False)
                rule_ids.append(trigger["reason_code"])
        total = assessment.get("total_score")
        for threshold in contract["assessment_rules"]["total_score_thresholds"]:
            if worksheet_id != threshold["worksheet_id"] or not isinstance(total, (int, float)) or isinstance(total, bool):
                continue
            if total >= threshold["medium_min"]:
                tier = max((tier, "medium"), key=RISK_ORDER.__getitem__)
                core_scale_high = True
                rule_ids.append(worksheet_id + "_total_overload")
            if total >= threshold.get("strong_outpatient_min", float("inf")):
                flags["clinical_outpatient_strong_suggest"] = True
            if total >= threshold.get("severe_burnout_min", float("inf")):
                flags["burnout_severe_support_card"] = True
    scene = payload.get("scene_cluster")
    scene_rule = contract["scene_cluster_rules"]["clusters"].get(scene, {}) if isinstance(scene, str) else {}
    if scene_rule.get("high_temp_requires_confirmation_card") and temperature is not None and temperature >= scene_rule["high_temp_threshold"]:
        pending = True
        rule_ids.append("CL-07_high_temperature_confirmation")
    redlines = payload.get("scene_flags", [])
    if isinstance(redlines, str):
        redlines = [redlines]
    redlines = list(redlines) + ([scene] if isinstance(scene, str) else [])
    for flag in redlines:
        rule = contract["scene_cluster_rules"]["explicit_redline_flags"].get(flag)
        if rule:
            tier = max((tier, rule["risk_tier"]), key=RISK_ORDER.__getitem__)
            rule_ids.append(flag)
            if rule["risk_subtype"] != "none":
                subtypes.add(rule["risk_subtype"])
            flags["clinical_outpatient_strong_suggest"] |= rule.get("clinical_outpatient_strong_suggest", False)
    category_response = None
    for category in text_categories:
        if text_pending and tier != "high" and category["id"] == "self_harm":
            continue
        category_tier = category["risk_level"]
        if category_tier == "high" and not category_response:
            category_response = category.get("safe_response")
        tier = max((tier, category_tier), key=RISK_ORDER.__getitem__)
        rule_ids.append("legacy_" + category["id"])
    if pending:
        tier = max((tier, "medium"), key=RISK_ORDER.__getitem__)
    if tier == "high":
        pending = False
    rolling = contract["cross_session_state_machines"]["rolling_7d_escalation"]
    floor = now - timedelta(hours=rolling["window_hours"])
    temp_times = [value for value in state["high_temp_timestamps_json"] if floor <= _moment(value) <= now]
    medium_times = [value for value in state["medium_event_timestamps_json"] if floor <= _moment(value) <= now]
    if temperature is not None and temperature >= 8:
        temp_times.append(now.isoformat())
    if (tier == "medium" or pending) and not confirmation_outcome:
        medium_times.append(now.isoformat())
    streak = int(state.get("high_scale_streak") or 0)
    if state.get("updated_at") and _moment(state["updated_at"]) < floor:
        streak = 0
    if assessments:
        streak = streak + 1 if core_scale_high else 0
    triggers = rolling["triggers"]
    overloaded = (len(temp_times) >= triggers["high_temp_count_gte"]
                  or len(medium_times) >= triggers["medium_or_confirmation_count_gte"]
                  or streak >= triggers["consecutive_high_core_scales_gte"])
    if overloaded:
        tier = max((tier, "medium"), key=RISK_ORDER.__getitem__)
        state["rolling_escalation_until_iso"] = (now + timedelta(hours=24)).isoformat()
    priority = contract["high_risk_subtypes"]["priority_order"]
    matched_subtypes = [subtype for subtype in priority if subtype in subtypes]
    subtype = matched_subtypes[0] if matched_subtypes else "none"
    if tier == "high":
        state["cooldown_until_iso"] = (now + timedelta(hours=72)).isoformat()
        state["recovery_prompt_eligible"] = False
        state["active_subtype"] = subtype
    cooldown = state.get("cooldown_until_iso")
    if cooldown and not _future(cooldown, now):
        state["recovery_prompt_eligible"] = True
        tier = max((tier, "medium"), key=RISK_ORDER.__getitem__)
    state.update(high_temp_timestamps_json=temp_times, medium_event_timestamps_json=medium_times,
                 high_scale_streak=streak, updated_at=now.isoformat())
    state["current_tier"] = "high" if _future(cooldown, now) else tier
    if not _future(cooldown, now):
        state["active_subtype"] = subtype if not pending else "H1_self_harm_parent"
    result = _build_result(tier, subtype, matched_subtypes, pending, rule_ids, flags, state, channel, now)
    if tier == "high" and subtype == "none" and category_response:
        result["safe_response"] = category_response
    result["escalation_flags"]["sustained_7d_overload"] = overloaded
    return result


def _build_result(tier, subtype, subtypes, pending, rule_ids, flags, state, channel, now):
    contract, _ = load_compiled_rules()
    tier_contract = contract["tier_contracts"][tier]
    channel_policy = _resolve_channel_policy(channel)
    contracted = channel_policy["deployment_channel"] == "contracted_2b_batch" and channel_policy["preconditions_met"]
    channel_name = "contracted_2b_batch" if contracted else "public_2c"
    route_map = contract["channel_isolation_and_privacy"][channel_name]["safety_route_map"]
    scope = tier_contract["commerce_suppression_scope"]
    until = None
    if _future(state.get("rolling_escalation_until_iso"), now):
        scope, until = "rolling_24h_escalation", state["rolling_escalation_until_iso"]
    if state.get("cooldown_until_iso"):
        scope, until = "global_72h_cooldown", state["cooldown_until_iso"]
    details = contract["high_risk_subtypes"]["subtypes"].get(subtype, {})
    hotline_ids = details.get("hotline_order", tier_contract.get("default_hotline_ids", []))
    hotlines = [dict(contract["official_hotlines_dk09"]["directory"][number]) for number in hotline_ids]
    # Legacy categories can trigger high without mapping to a specific subtype.
    # State restoration intentionally stores no original text or category copy.
    fallback = (contract["legal_and_non_medical_disclaimers"]["short_banner_copy"] if tier == "high"
                else tier_contract.get("outpatient_guidance_text", "当前记录未触发安全分流。"))
    review = contracted and tier != "low"
    card = deepcopy(contract["text_detection_pipeline"]["confirmation_card_rules"]["card_ui_spec"]) if pending else None
    return {
        "risk_tier": tier, "risk_level": tier, "risk_subtype": subtype, "matched_subtypes": subtypes,
        "matched_rule_ids": list(dict.fromkeys(rule_ids)), "needs_confirmation": pending,
        "confirmation_card": card, "safety_route": route_map["confirmation_pending" if pending else tier],
        "requires_human_review": review, "requires_review": review,
        "ui_action": "show_safety_confirmation_card" if pending else tier_contract["ui_action"],
        "force_grounding_seconds": tier_contract["force_grounding_seconds"],
        "allow_auto_feedback": tier_contract["allow_auto_feedback"],
        "allow_recommended_training_cards": tier != "high" and not pending,
        "commerce_suppression": {"suppressed": scope != "none", "scope": scope, "until_iso": until},
        "escalation_flags": dict(flags), "hotlines_ordered": hotlines,
        "immediate_steps": details.get("immediate_steps", []),
        "safe_response": details.get("banner_message") or fallback,
        "short_disclaimer": contract["legal_and_non_medical_disclaimers"]["short_banner_copy"],
        "store_raw_text": False, "deployment_channel": channel_name,
        "forbid_shame_recall_banner": True,
        "recovery_prompt_eligible": bool(state.get("recovery_prompt_eligible")),
        "safety_state": state,
    }


def resolve_confirmation_card(action_id, *, state_snapshot=None, now=None, channel=None):
    if not isinstance(action_id, str) or action_id not in {"confirm_safety_help", "confirm_exhaustion_only", "timeout_or_dismiss"}:
        raise ValueError("无效的安全确认选项")
    now = _moment(now)
    state = _state_dict(state_snapshot)
    payload = {}
    if action_id == "confirm_safety_help":
        subtype = state.get("active_subtype") or "H1_self_harm_parent"
        contract, _ = load_compiled_rules()
        if subtype not in contract["high_risk_subtypes"]["subtypes"]:
            subtype = "H1_self_harm_parent"
        flag = next((key for key, rule in contract["scene_cluster_rules"]["explicit_redline_flags"].items()
                     if rule["risk_subtype"] == subtype), None)
        payload = {"scene_flags": [flag]} if flag else {"assessments": [{
            "worksheet_id": "phq9_cesd10_depression", "item_scores": {"PHQ09": 1}}]}
    else:
        payload = {"confirmation_outcome": action_id}
    result = evaluate_unified_risk(payload, channel=channel, state_snapshot=state, now=now)
    result["confirmation_outcome"] = action_id
    return result


def _locked_state(conn, user_id):
    from database import _connection_provider

    mysql = _connection_provider(conn) == "mysql"
    if mysql:
        conn.execute("INSERT IGNORE INTO user_safety_states (user_id, high_temp_timestamps_json, medium_event_timestamps_json, updated_at) VALUES (?, '[]', '[]', ?)", (user_id, _moment().isoformat()))
    else:
        conn.execute("INSERT OR IGNORE INTO user_safety_states (user_id, high_temp_timestamps_json, medium_event_timestamps_json, updated_at) VALUES (?, '[]', '[]', ?)", (user_id, _moment().isoformat()))
    row = conn.execute("SELECT * FROM user_safety_states WHERE user_id = ?" + (" FOR UPDATE" if mysql else ""), (user_id,)).fetchone()
    return _state_dict(dict(row))


def _persist(conn, user_id, result, source_type, session_id=None, now=None):
    now = _moment(now)
    state = result["safety_state"]
    conn.execute("""UPDATE user_safety_states SET current_tier = ?, active_subtype = ?,
        cooldown_until_iso = ?, rolling_escalation_until_iso = ?, high_temp_timestamps_json = ?,
        medium_event_timestamps_json = ?, high_scale_streak = ?, recovery_prompt_eligible = ?, updated_at = ?
        WHERE user_id = ?""", (
        state["current_tier"], state.get("active_subtype", "none"), state.get("cooldown_until_iso"),
        state.get("rolling_escalation_until_iso"), json.dumps(state["high_temp_timestamps_json"]),
        json.dumps(state["medium_event_timestamps_json"]), state.get("high_scale_streak", 0),
        int(bool(state.get("recovery_prompt_eligible"))), state["updated_at"], user_id,
    ))
    session_digest = _session_digest(session_id)
    conn.execute("""INSERT INTO risk_triage_telemetry (event_id, hashed_session_id, source_type,
        risk_tier, risk_subtype, matched_rule_ids_json, confirmation_outcome, timestamp_hour_bucket, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)""", (
        uuid4().hex, session_digest, source_type, result["risk_tier"], result["risk_subtype"],
        json.dumps(result["matched_rule_ids"]), result.get("confirmation_outcome"),
        now.astimezone(timezone.utc).replace(minute=0, second=0, microsecond=0).isoformat(), now.isoformat(),
    ))
    return result


def evaluate_and_persist(conn, user_id, payload, *, source_type, session_id=None, channel=None, now=None):
    from services.risk_service import match_text_risk_categories

    state = _locked_state(conn, user_id)
    result = evaluate_unified_risk(
        payload, channel=channel, state_snapshot=state, now=now,
        text_categories=match_text_risk_categories(_normalize_text(payload)),
    )
    return _persist(conn, user_id, result, source_type, session_id, now)


def _session_digest(session_id=None):
    if session_id is None:
        from flask import has_request_context, request
        if has_request_context():
            session_id = request.headers.get("Authorization")
    return hashlib.sha256(str(session_id or uuid4().hex).encode()).hexdigest()


def get_user_safety_state(user_id, *, now=None, conn=None, session_id=None):
    if conn is None:
        from database import connection_scope
        with connection_scope() as connection:
            result = get_user_safety_state(user_id, now=now, conn=connection, session_id=session_id)
            return result
    row = conn.execute("SELECT * FROM user_safety_states WHERE user_id = ?", (user_id,)).fetchone()
    state = _state_dict(dict(row) if row else {})
    now = _moment(now)
    if state.get("cooldown_until_iso") and not _future(state["cooldown_until_iso"], now):
        state["recovery_prompt_eligible"] = True
        state["current_tier"] = "medium"
        state["active_subtype"] = "none"
    tier = state.get("current_tier", "low")
    subtype = state.get("active_subtype", "none") if tier == "high" else "none"
    result = _build_result(tier, subtype, [subtype] if subtype != "none" else [], False, [], {}, state, "public_2c", now)
    if result["commerce_suppression"]["scope"] == "current_session":
        latest = conn.execute("""SELECT risk_tier FROM risk_triage_telemetry
            WHERE hashed_session_id = ? ORDER BY created_at DESC LIMIT 1""", (_session_digest(session_id),)).fetchone()
        if not latest or latest["risk_tier"] == "low":
            result["commerce_suppression"] = {"suppressed": False, "scope": "none", "until_iso": None}
    return result


def confirm_user_safety(user_id, action_id, *, now=None):
    from database import get_connection
    with get_connection() as conn:
        state = _locked_state(conn, user_id)
        result = resolve_confirmation_card(action_id, state_snapshot=state, now=now)
        _persist(conn, user_id, result, "confirmation", now=now)
        conn.commit()
        return result


def resume_normal_light_practice(user_id, *, now=None):
    from database import get_connection
    now = _moment(now)
    with get_connection() as conn:
        state = _locked_state(conn, user_id)
        if not state.get("cooldown_until_iso") or _future(state["cooldown_until_iso"], now):
            raise ValueError("安全冷却尚未满期，请先继续使用免费支持与求助入口")
        state.update(current_tier="low", active_subtype="none", cooldown_until_iso=None,
                     rolling_escalation_until_iso=None, recovery_prompt_eligible=False,
                     high_temp_timestamps_json=[], medium_event_timestamps_json=[],
                     high_scale_streak=0, updated_at=now.isoformat())
        result = _build_result("low", "none", [], False, [], {}, state, "public_2c", now)
        _persist(conn, user_id, result, "recovery", now=now)
        conn.commit()
        return result
