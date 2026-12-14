"""Participant-only ink scroll. No snapshot generation, text re-screening or writes."""

from collections import defaultdict
from datetime import datetime, timedelta, timezone
from decimal import Decimal, ROUND_HALF_UP
import json
import re

from database import get_connection
import services.deep_report_service as report
import services.unified_risk_engine as risk
from services.progress_summary_service import assessments_comparable, is_numeric_score


WORKSHOPS = {
    "pie": "精力分配饼图", "referee": "给内心裁判调低音量", "experiment": "微小的不完美实验",
    "up": "稳住当下", "phrases": "换个说法", "rule": "给规则留点余地",
    "bedtime": "睡前收尾", "compare": "刷群时暂停比较", "handoff": "放手分工", "repair": "冲突后修复",
}
_RECORD_KEYS = {
    "pie_snapshots": "pie", "referee_rewrites": "referee", "referee_records": "referee",
    "imperfection_list": "experiment", "micro_experiments": "experiment",
    "cool_down_notes": "up", "soothing_quotes": "phrases",
    "effective_phrases": "phrases", "custom_swaps": "phrases", "tonight_phrases": "phrases",
    "rule_rewrites": "rule", "bedtime_closures": "bedtime", "repair_records": "repair",
}
_PREVENTION = {"comparison": "compare", "compare": "compare", "handoff": "handoff", "rule": "rule"}
# "Current" is independent of the 7/30/90-day album. A later valid observation
# supersedes the last one; a missing measurement is never a cooling signal.
_RECENT = timedelta(hours=24)


def _object(raw):
    try:
        value = json.loads(raw)
    except (TypeError, ValueError):
        return {}
    return value if isinstance(value, dict) else {}


def _quiet():
    contract, _ = risk.load_compiled_rules()
    directory = contract["official_hotlines_dk09"]["directory"]
    return {
        "quiet_safety_mode": True, "export_allowed": False,
        "chapters": [], "workshop_stamps": [], "highlights": [], "resume_links": [],
        "message": "先放下回顾，给自己一点喘息的时间。需要支持时，可以联系身边信任的人或拨打下面的电话。",
        "hotlines": [{"number": n, "official_name": directory[n]["official_name"]}
                     for n in ("12356", "120", "110", "12338")],
    }


def _safety_lock(live, now):
    state = live.get("safety_state") or {}
    contract, _ = risk.load_compiled_rules()
    crisis_types = contract["high_risk_subtypes"]["subtypes"]
    # Restoring a pending confirmation does not recreate the original card.
    # The engine persists it as medium + H1 in user_safety_states.
    pending = (live.get("needs_confirmation") or state.get("needs_confirmation")
               or live.get("safety_route") == "confirmation_pending"
               or live.get("ui_action") == "show_safety_confirmation_card"
               or (state.get("current_tier") == "medium" and state.get("active_subtype") == "H1_self_harm_parent"))
    crisis = (live.get("dk09_crisis") or state.get("dk09_crisis") or live.get("crisis_flag")
              or live.get("safety_route") == "deterministic_crisis_handoff"
              or live.get("risk_subtype") in crisis_types or state.get("active_subtype") in crisis_types)
    high = (live.get("risk_tier") == "high" or live.get("risk_level") == "high"
            or state.get("current_tier") == "high" or live.get("show_support_first"))
    suppression = live.get("commerce_suppression") or {}
    deadlines = [state.get("cooldown_until_iso")]
    if suppression.get("scope") == "global_72h_cooldown":
        deadlines.append(suppression.get("until_iso"))
    cooling = any((until := report._parse_moment(value)) and until > now for value in deadlines)
    return crisis or high or pending or cooling


def _level(value):
    return type(value) is int and 0 <= value <= 10


def _recent_lock(observations, now):
    # Same instant with conflicting readings: don't infer cooling.
    latest = (now - _RECENT, -1)
    for item in observations:
        if item["_at"] < now - _RECENT:
            continue
        if "data_json" in item:
            data = _object(item["data_json"])
            if (data.get("dk09_crisis") or data.get("crisis_flag") or data.get("needs_confirmation")
                    or data.get("safety_route") in ("deterministic_crisis_handoff", "confirmation_pending")
                    or data.get("risk_tier") == "high" or data.get("risk_level") == "high"):
                return True
            values = (data.get("current_tension"), data.get("intensity"), data.get("temperature"))
        else:
            values = (item.get("intensity_level"), item.get("parent_emotion_intensity"),
                      item.get("emotion_after"), item.get("emotion_before"))
        value = next((v for v in values if _level(v)), None)
        if value is not None:
            latest = max(latest, (item["_at"], value))
    return latest[1] >= 8


def _local_moment(raw):
    # A calendar day is local, not 00:00 UTC (08:00 Beijing). Midnight
    # is only a comparison bound; no inferred clock time is sent to users.
    if not isinstance(raw, str) or not re.match(r"^\d{4}-\d{2}-\d{2}(?:[T ]|$)", raw):
        return None
    stamp = report._parse_moment(raw)
    if stamp is None:
        return None
    if len(raw) == 10:
        return stamp.replace(tzinfo=report.BEIJING)
    try:
        return stamp.astimezone(report.BEIJING)
    except OverflowError:
        return None


def _rows(conn, sql, user_id, start, now):
    """Pad the indexed UTC range, then compare instants, including legacy offsets."""
    lower, upper = report._utc_bounds(start - timedelta(days=1), now.astimezone(report.BEIJING).date() + timedelta(days=1))
    rows = conn.execute(sql, (user_id, lower, upper)).fetchall()
    result = []
    for row in rows:
        item = dict(row)
        stamp = _local_moment(item.get("event_time")) or _local_moment(item["created_at"])
        if stamp and stamp <= now and stamp.date() >= start:
            result.append({**item, "_at": stamp})
    return sorted(result, key=lambda item: item["_at"])


def _record_time(item):
    # An id, "12月3日" label or state sync time is not a practice date.
    for key in ("created_at", "saved_at", "date_iso"):
        stamp = _local_moment(item.get(key))
        if stamp:
            return stamp
    return None


def _entries(state, field, start, now):
    rows = state.get(field)
    if not isinstance(rows, list):
        return
    for row in rows:
        if isinstance(row, str) and row.strip():
            row = {"text": row}
        if isinstance(row, list) and field == "self_check_history":
            row = {"tiles": row}
        if not isinstance(row, dict) or not row or report._is_workshop_draft(row):
            continue
        stamp = _record_time(row)
        if stamp is None or (stamp.date() >= start and stamp <= now):
            yield row, stamp


def _workshops(state, events, start, now):
    history = defaultdict(list)
    seen = set()
    # Mirror copies from older clients share the cooling entry's id. Equal
    # wording/time alone is not enough to erase an independent repair.
    for field in (*_RECORD_KEYS, "prevention_notes"):
        for row, stamp in _entries(state, field, start, now):
            key = _RECORD_KEYS.get(field) or _PREVENTION.get(str(row.get("kind", "")))
            ident = str(row.get("id") or "")
            if key == "repair" and ident and ("up", ident) in seen:
                continue
            if not key or (ident and (key, ident) in seen):
                continue
            seen.add((key, ident))
            history[key].append(stamp.date().isoformat() if stamp else None)

    # Step events and saved records can describe the same exercise. Keep their
    # counts separate; only use step events as evidence when no dated log exists.
    steps = defaultdict(list)
    for event in events:
        key = _object(event["payload_json"]).get("workshop_key")
        if isinstance(key, str) and key in WORKSHOPS:
            steps[key].append(event["_at"].date().isoformat())
    mastery = state.get("workshop_mastery")
    stamps = []
    for key, title in WORKSHOPS.items():
        dates = sorted(d for d in history[key] if d)
        dated = dates or steps[key]
        lifetime = mastery.get(key) if isinstance(mastery, dict) else None
        counters = {name: value for name, value in lifetime.items()
                    if name in ("l1", "l2", "l3", "count", "practice_count")
                    and type(value) is int and value >= 0} if isinstance(lifetime, dict) else {}
        stamps.append({
            "workshop_key": key, "title": title, "count": len(dated),
            "last_date": dated[-1] if dated else None, "undated_count": history[key].count(None),
            "source": "records" if dates else ("product_events" if dated else None),
            "step_count": len(steps[key]), "lifetime_counters": counters,
        })
    return stamps


def _grid_changes(conn, state, start, now):
    titles = report._self_check_title_map(conn=conn)
    allowed = set(titles.values())
    history = []
    undated = 0
    for row, stamp in _entries(state, "self_check_history", start, now):
        if not stamp:
            undated += 1
            continue
        # Never turn an unrecognized/malformed sample into an empty selection.
        if isinstance(row.get("grid"), dict) and any(type(v) is not bool for v in row["grid"].values()):
            continue
        if not (isinstance(row.get("grid"), dict)
                or any(isinstance(row.get(k), list) for k in ("tiles", "selected_ids", "selectedIds", "checked"))
                or any(k in titles and type(v) is bool for k, v in row.items())):
            continue
        tiles = report._extract_checked_tiles(row, titles)
        if tiles <= allowed:
            history.append((stamp, tiles))
    history.sort(key=lambda item: item[0])
    comparable = len(history) >= 2 and history[0][0] < history[-1][0]
    return {
        "history_count": len(history), "undated_count": undated, "available": comparable,
        "eased_tiles": sorted(history[0][1] - history[-1][1]) if comparable else [],
        "new_tiles": sorted(history[-1][1] - history[0][1]) if comparable else [],
    }


def _effective_cards(conn, checkins):
    """Windowed equivalent of checkins._effective_cards, using the catalog only."""
    catalog = report._cards(conn=conn)
    grouped = defaultdict(list)
    for row in checkins:
        if row["card_id"] in catalog:
            grouped[row["card_id"]].append(row)
    cards = []
    for key, rows in grouped.items():
        card = catalog[key]
        title = str(card.get("user_facing_title") or "").strip() or str(card.get("title") or "").strip()
        if card.get("enabled_for_production") is False or not re.search("[一-鿿]", title):
            continue
        values = [r["emotion_before"] - r["emotion_after"] for r in rows
                  if type(r["emotion_before"]) is int and type(r["emotion_after"]) is int]
        avg = (Decimal(sum(values)) / len(values)).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP) if values else None
        cards.append({
            "card_title": title, "completed_count": len(rows), "measured_count": len(values),
            "avg_cooling_delta": float(avg) if avg is not None else None,
            "improved_count": sum(v > 0 for v in values), "last_completed_at": rows[-1]["_at"].isoformat(),
        })
    cards.sort(key=lambda c: (c["improved_count"] > 0,
                              c["avg_cooling_delta"] if c["avg_cooling_delta"] is not None else -999,
                              c["completed_count"], c["last_completed_at"]), reverse=True)
    return cards[:10]


def _comparisons(rows):
    last = {}
    comparisons = []
    for row in rows:
        worksheet = row["worksheet_id"]
        previous = last.get(worksheet)
        comparable = bool(previous and assessments_comparable(row, previous)
                          and is_numeric_score(row["total_score"]) and is_numeric_score(previous["total_score"]))
        comparisons.append({
            "worksheet_title": row["worksheet_title"],
            "date_iso": row["_at"].date().isoformat(),
            "comparable_to_previous": comparable,
            "total_delta": row["total_score"] - previous["total_score"] if comparable else None,
        })
        last[worksheet] = row
    return comparisons


def _overview(rows, field):
    values = [row[field] for row in rows if _level(row[field])]
    return {"count": len(rows), "measured_count": len(values),
            "avg": round(sum(values) / len(values), 2) if values else None}


def build_ink_scroll(user_id, *, window_days, current_tension=None, commerce_enabled):
    """Return None for the existing paid-window gate, never for a quiet response."""
    now = datetime.now(timezone.utc)
    start, end = report._window(now.astimezone(report.BEIJING).date(), window_days)
    with get_connection() as conn:
        if current_tension is not None and current_tension >= 8:
            return _quiet()
        if _safety_lock(risk.get_user_safety_state(user_id, conn=conn), now):
            return _quiet()

        def read(sql):
            return _rows(conn, sql, user_id, start, now)

        thermometers = read("""SELECT intensity_level, created_at FROM emotion_thermometer
            WHERE user_id = ? AND created_at >= ? AND created_at < ?""")
        diaries = read("""SELECT parent_emotion_intensity, event_time, created_at FROM emotion_diaries
            WHERE user_id = ? AND created_at >= ? AND created_at < ?""")
        checkins = read("""SELECT card_id, emotion_before, emotion_after, created_at FROM checkins
            WHERE user_id = ? AND created_at >= ? AND created_at < ? AND completed = 1""")
        triage = _rows(conn, """SELECT data_json, created_at FROM records
            WHERE user_id = ? AND created_at >= ? AND created_at < ?
            AND module_type IN ('triage','home_triage','perfectionism_grid')""",
            user_id, (now - _RECENT).astimezone(report.BEIJING).date(), now)
        if _recent_lock(thermometers + diaries + checkins + triage, now):
            return _quiet()
        if (report._requires_entitlement(window_days, commerce_enabled)
                and report._active_deep_report_entitlement(conn, user_id) is None):
            return None

        row = conn.execute("SELECT state_json FROM perfectionism_states WHERE user_id = ?", (user_id,)).fetchone()
        state = _object(row["state_json"]) if row else {}
        events = read("""SELECT payload_json, created_at FROM product_events
            WHERE user_id = ? AND created_at >= ? AND created_at < ? AND event_name = 'workshop_step_completed'""")
        assessments = read("""SELECT worksheet_id, worksheet_title, worksheet_version, scoring_version,
            raw_scale_json, scores_json, total_score, created_at FROM assessment_results
            WHERE user_id = ? AND created_at >= ? AND created_at < ? ORDER BY created_at, id""")

        stamps = _workshops(state, events, start, now)
        grid = _grid_changes(conn, state, start, now)
        cards = _effective_cards(conn, checkins)
        anchors = list(_entries(state, "if_then_anchors", start, now))
    active = [s for s in stamps if s["count"]]
    return {
        "window_days": window_days, "start_date": start.isoformat(), "end_date": end.isoformat(),
        "quiet_safety_mode": False, "export_allowed": True,
        "workshop_stamps": stamps, "highlights": grid["eased_tiles"],
        "resume_links": [{"workshop_key": s["workshop_key"],
                          "path": "/subpackages/workshops/pages/workshop-hub/index?workshop=" + s["workshop_key"]}
                         for s in active],
        "chapters": [
            {"key": "observations", "thermometer": _overview(thermometers, "intensity_level"),
             "diaries": _overview(diaries, "parent_emotion_intensity")},
            {"key": "practice", "effective_cards": cards, "if_then_anchors": {
                "count": sum(bool(t) for _, t in anchors), "undated_count": sum(not t for _, t in anchors),
                "worked_count": sum(1 for a, t in anchors if t and a.get("review_status") == "worked"),
            }},
            {"key": "self_check_history", **grid},
            {"key": "assessments", "comparisons": _comparisons(assessments)},
        ],
        # Construct the keepsake from known labels and measured counts, not a
        # filtered copy of the participant response or its free-form fields.
        "export_card_summary": {
            "workshop_counts": {s["title"]: s["count"] for s in active},
            "eased_tiles": grid["eased_tiles"],
            "effective_card_titles": [c["card_title"] for c in cards
                                      if c["measured_count"] and c["avg_cooling_delta"] > 0],
        },
    }
