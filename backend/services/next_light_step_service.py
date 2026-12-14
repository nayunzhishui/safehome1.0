"""Self-only suggestions, with no saved ranking, event, diagnosis or side effects."""

from collections import Counter
from datetime import datetime, timezone
from urllib.parse import quote

from services import deep_report_service as report
from services import ink_scroll_service as scroll
from services import unified_risk_engine as risk
from services.card_service import APPROVED_REVIEW_STATUSES
from services.participant_safeguard_service import assert_participant_capability, safeguards_enforced
from services.release_gate_service import is_pending_clinical_item
from services.training_recommendation_service import training_permitted
from services.training_reference_service import recommendation_catalog


STAGE_STARTS = {
    "all": ("three_second_pause", "开口前留三秒，想好第一句话就可以。"),
    "preschool": ("alternative_behavior", "学龄前的孩子遇到催促时，可以试试给两个简单的选择。"),
    "primary": ("specific_request_replace_threat", "陪小学生做事时，可以把一串提醒换成一个具体请求。"),
    "teen": ("one_open_question", "和青春期的孩子说话，可以只问一句，给对方留出回答的时间。"),
}
_STAGE_PREFIXES = {"preschool": ("幼儿", "学龄前"), "primary": ("小学",), "teen": ("初中", "高中", "青春期")}
_SLOT_WORKSHOP = {"morning": "phrases", "daytime": "pie", "evening": "up", "night": "bedtime", "late_night": "bedtime"}


def _quiet():
    return {
        "quiet_safety_mode": True,
        "message": "先不用做练习。可以去一个安全的地方，找信任的人陪一会儿。",
        "primary_step": {
            "kind": "grounding", "route": "/emergency", "title": "紧急求助",
            "rationale_cn": "双脚踩稳，慢慢呼气。如果此刻有人身危险，请立即拨打 110 或 120。",
        },
        "secondary_steps": [], "hotlines": scroll._quiet()["hotlines"],
    }


def _observations(conn, user_id, now):
    # Seven Beijing calendar days for context. The scroll helper still tests
    # the latest valid measurement in the last 24 hours, not a weekly average.
    start, _ = report._window(now.astimezone(report.BEIJING).date(), 7)

    def read(sql):
        return scroll._rows(conn, sql, user_id, start, now)

    temperatures = read("""SELECT id, intensity_level, brief_text, created_at FROM emotion_thermometer
        WHERE user_id = ? AND created_at >= ? AND created_at < ?""")
    diaries = read("""SELECT scene, parent_emotion_intensity, event_time, created_at FROM emotion_diaries
        WHERE user_id = ? AND created_at >= ? AND created_at < ?""")
    triage = read("""SELECT data_json, created_at FROM records
        WHERE user_id = ? AND created_at >= ? AND created_at < ?
        AND module_type IN ('triage','home_triage','perfectionism_grid')""")
    checkins = read("""SELECT emotion_before, emotion_after, diary_id, before_thermometer_id,
        after_thermometer_id, created_at FROM checkins
        WHERE user_id = ? AND created_at >= ? AND created_at < ? AND completed = 1""")
    if scroll._recent_lock(temperatures + diaries + triage + checkins, now):
        return None

    # As in deep_report, do not double-count a diary's linked thermometers.
    linked = {c[key] for c in checkins if c["diary_id"]
              for key in ("before_thermometer_id", "after_thermometer_id") if c[key]}
    return diaries + triage + [t for t in temperatures if t["id"] not in linked]


def _context(conn, rows, state, triage):
    """Return only a configured workshop and a public time label, never a scene label."""
    routing = report.get_routing_model(conn=conn)
    custom = report._extract_custom_scenes(state, routing)
    counts = Counter()
    levels = []
    for item in sorted(rows, key=lambda row: row["_at"], reverse=True):
        data = scroll._object(item.get("data_json"))
        level = next((v for v in (item.get("intensity_level"), item.get("parent_emotion_intensity"),
                                 data.get("current_tension"), data.get("intensity"), data.get("temperature"))
                      if scroll._level(v)), None)
        if level is not None:
            levels.append({"slot": report._slot_for_moment(item["_at"]), "intensity": level, "has_intensity": True})
        label = str(item.get("scene") or data.get("scene") or item.get("brief_text") or "")
        match = report._match_custom_scene((label,), custom)
        explicit = data.get("cluster_id") or data.get("scene_cluster") or (match or {}).get("cluster_id")
        # The report's generic cluster fallback is not evidence of a real preference.
        cluster = report._match_cluster_keyword(label, explicit_cluster_id=explicit or "", routing=routing)
        if cluster:
            counts[cluster] += 1

    peak = max(report._build_hourly_drain_profile(levels)["slots"], key=lambda slot: slot["drain_score"])
    if not peak["drain_score"]:
        peak = None
    if not triage.get("enabled_for_production"):
        return None, None, peak
    if counts:
        code = counts.most_common(1)[0][0]
        reason = "按你近七天记下的场景，"
    else:
        code = None
        for scene in custom:
            code = scene["cluster_id"] or report._match_cluster_keyword(scene["label"], routing=routing)
            if code:
                break
        reason = "按你自己保存的场景，"
    route = next((c["recommended_workshop"] for c in triage["scene_clusters"]
                  if c.get("cluster_id") == code and c.get("recommended_workshop")), {})
    key = route.get("workshop")
    if key == "prevention":
        key = {"comparison": "compare", "handoff": "handoff"}.get(route.get("sub_mode"))
    return key if key in scroll.WORKSHOPS else None, reason, peak


def _catalog(stage):
    def matches(card):
        bands = card.get("age_bands") or []
        return (stage == "all" or not bands or any(
            band.startswith(_STAGE_PREFIXES[stage]) or band in ("家长自我关怀", "成人自我照顾", "伴侣与家庭分工")
            for band in bands if isinstance(band, str)
        ))

    return {key: card for key, card in recommendation_catalog().items()
            if card.get("review_status") in APPROVED_REVIEW_STATUSES and not is_pending_clinical_item(card)
            and card.get("enabled_for_production", True) is True and not card.get("is_clinical_preview")
            and matches(card)}


def _card_step(card, rationale, *, delta=None, measured=0):
    key = card["id"]
    return {
        "kind": "card", "card_id": key, "title": card.get("user_facing_title") or card["title"],
        "route": "/companion/training?card_id=" + quote(key, safe=""), "rationale_cn": rationale,
        "avg_cooling_delta": delta, "measured_count": measured,
    }


def _workshop(key, tier, reason):
    return {
        "kind": "workshop", "workshop_key": key, "tier": tier, "title": scroll.WORKSHOPS[key],
        "route": "/companion/topic?workshop=" + key, "rationale_cn": reason,
    }


def _progression(mastery, preferred):
    if not isinstance(mastery, dict):
        return None
    for key in sorted(scroll.WORKSHOPS, key=lambda k: k != preferred):
        record = mastery.get(key)
        if not isinstance(record, dict):
            continue
        counts = [record.get(name, 0) for name in ("l1", "l2", "l3")]
        if not all(type(v) is int and v >= 0 for v in counts):
            continue
        l1, l2, l3 = counts
        if l3:
            continue
        if l2:
            return _workshop(key, "l3", "你已试过深化练习。想回看时，可以在沉淀里留下一句有用的话。")
        if l1:
            return _workshop(key, "l2", "你已试过这间工坊的基础练习，想多走一步时可以看看深化。")
    return None


def build_next_light_step(conn, user_id, *, child_stage, current_tension, load_effective_cards, load_triage):
    """Rank measured benefit, unfinished workshop, scene and time. No paid report snapshot."""
    now = datetime.now(timezone.utc)
    if current_tension is not None and current_tension >= 8:
        return _quiet()
    live = risk.get_user_safety_state(user_id, conn=conn)
    if scroll._safety_lock(live, now) or not training_permitted(live):
        return _quiet()
    if safeguards_enforced():
        assert_participant_capability(user_id, "profile", conn=conn)
    rows = _observations(conn, user_id, now)
    if rows is None:
        return _quiet()

    state = report._load_perfectionism_state(conn, user_id)
    scene_key, scene_reason, peak = _context(conn, rows, state, load_triage())
    catalog = _catalog(child_stage)
    steps = []
    # Keep the exact all-completed, top-ten SQL/rounding used by GET /api/checkins.
    effects = load_effective_cards(conn, user_id)
    for effect in effects:
        key, delta = effect["card_id"], effect["avg_cooling_delta"]
        if key not in catalog or delta is None or delta <= 0:
            continue
        n = effect["measured_count"]
        reason = f"你有 {n} 次练习前后都记了分，练后平均比练前低 {float(delta):g} 分。想试时可以再用一次。"
        steps.append(_card_step(catalog[key], reason, delta=float(delta), measured=n))
        break

    progression = _progression(state.get("workshop_mastery"), scene_key)
    if progression:
        steps.append(progression)
    if scene_key and (not progression or progression["workshop_key"] != scene_key):
        steps.append(_workshop(scene_key, "l1", scene_reason + "可以挑一个小动作试试。"))
    if peak:
        key = _SLOT_WORKSHOP[peak["slot"]]
        when = f"近七天的记录里，{peak['label']}比较耗神。"
        matching = next((s for s in steps if s.get("workshop_key") == key), None)
        if matching:
            matching["rationale_cn"] = when + matching["rationale_cn"]
        elif len(steps) < 3:
            steps.append(_workshop(key, "l1", when + "可以提前给自己留一点空当。"))
        else:
            steps[-1]["rationale_cn"] = when + steps[-1]["rationale_cn"]
    if not steps:
        key, reason = STAGE_STARTS[child_stage]
        if key in catalog and not any(e["card_id"] == key and e["measured_count"] for e in effects):
            steps.append(_card_step(catalog[key], reason))
        else:
            steps.append(_workshop("up", "l1", "想歇一会儿时，可以先感受脚底和地面接触的地方。"))
    return {
        "quiet_safety_mode": False, "child_stage": child_stage,
        "primary_step": steps[0], "secondary_steps": steps[1:3],
        "avg_cooling_delta": steps[0].get("avg_cooling_delta"),
    }
