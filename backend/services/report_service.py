"""Weekly report service for the MVP backend."""

from collections import Counter
from contextlib import nullcontext
from datetime import date, datetime, time, timedelta, timezone
from zoneinfo import ZoneInfo

from database import get_connection, json_loads, load_content_json, rows_to_dicts
from services.emotion_vocabulary_service import load_emotion_vocabulary
from services.field_crypto_service import decrypt_diary_fields
from services.progress_summary_service import assessments_comparable, build_training_effectiveness, practice_intensity_pair
from services.risk_review_service import has_high_risk_review

BEIJING = ZoneInfo("Asia/Shanghai")


def _parse_date(value: str | None) -> date:
    if not value:
        today = datetime.now(BEIJING).date()
        return today - timedelta(days=today.weekday())
    return datetime.fromisoformat(value).date()


def _beijing_utc_bounds(start: date, end: date) -> tuple[str, str]:
    start_utc = datetime.combine(start, time.min, BEIJING).astimezone(timezone.utc).isoformat()
    end_utc = datetime.combine(end + timedelta(days=1), time.min, BEIJING).astimezone(timezone.utc).isoformat()
    return start_utc, end_utc


def _direction(delta: float | None) -> str:
    if delta is None:
        return "暂无变化"
    if abs(delta) < 0.01:
        return "变化不大"
    return "上升" if delta > 0 else "下降"


def _build_assessment_summary(assessments: list[dict]) -> dict:
    worksheet_counts = Counter(item.get("worksheet_title") for item in assessments if item.get("worksheet_title"))
    dimension_history: dict[tuple[str, str], list[dict]] = {}
    recommended_card_ids: list[str] = []
    requires_review_count = 0
    for item in assessments:
        scores = json_loads(item.get("scores_json"), {})
        if not isinstance(scores, dict):
            continue
        risk = scores.get("risk") or {}
        if scores.get("requires_review") or risk.get("requires_review"):
            requires_review_count += 1
        for card_id in scores.get("recommended_card_ids") or []:
            if card_id not in recommended_card_ids:
                recommended_card_ids.append(card_id)
        for dimension in scores.get("dimensions", []):
            if not isinstance(dimension, dict):
                continue
            key = dimension.get("key") or dimension.get("label")
            score = dimension.get("score")
            if not key or not isinstance(score, (int, float)):
                continue
            worksheet_id = str(item.get("worksheet_id") or "unknown")
            dimension_history.setdefault((worksheet_id, str(key)), []).append(
                {
                    "label": dimension.get("label") or key,
                    "worksheet_id": worksheet_id,
                    "worksheet_title": item.get("worksheet_title") or worksheet_id,
                    "score": float(score),
                    "created_at": item.get("created_at"),
                    "provenance": item,
                }
            )
    dimension_summaries = []
    for (worksheet_id, key), items in dimension_history.items():
        newest = items[0]
        oldest = items[-1]
        comparable = len(items) >= 2 and assessments_comparable(newest["provenance"], oldest["provenance"])
        delta = round(newest["score"] - oldest["score"], 2) if comparable else None
        dimension_summaries.append(
            {
                "key": key,
                "label": newest["label"],
                "worksheet_id": worksheet_id,
                "worksheet_title": newest["worksheet_title"],
                "count": len(items),
                "latest_score": newest["score"],
                "previous_score": oldest["score"] if len(items) >= 2 else None,
                "score_delta": delta,
                "direction": _direction(delta) if comparable else "暂不比较",
            }
        )
    dimension_summaries.sort(key=lambda item: (item["worksheet_title"], item["label"]))
    return {
        "count": len(assessments),
        "worksheet_names": worksheet_counts.most_common(),
        "dimension_summaries": dimension_summaries,
        "profile_position_count": sum(1 for item in assessments if item.get("profile_cluster_id") is not None),
        "requires_review_count": requires_review_count,
        "recommended_card_ids": recommended_card_ids[:8],
    }


def _avg(values: list[int]) -> float | None:
    return round(sum(values) / len(values), 2) if values else None


def _median(values: list[int]) -> float:
    ordered = sorted(values)
    middle = len(ordered) // 2
    if len(ordered) % 2:
        return float(ordered[middle])
    return (ordered[middle - 1] + ordered[middle]) / 2


def _row_date(value) -> date | None:
    if value is None:
        return None
    text = str(value).strip()
    if not text:
        return None
    if len(text) == 10 and text[4:5] == "-" and text[7:8] == "-":
        try:
            return date.fromisoformat(text)
        except ValueError:
            return None
    try:
        parsed = datetime.fromisoformat(text.replace("Z", "+00:00"))
    except (TypeError, ValueError):
        return None
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=timezone.utc)
    return parsed.astimezone(BEIJING).date()


def _in_beijing_range(value, start: date, end: date) -> bool:
    day = _row_date(value)
    return day is not None and start <= day <= end


def _week_halves(thermometers: list[dict], week_start: date | None) -> tuple[list[dict], list[dict]]:
    """按北京时间前 3 天 / 后 4 天分组；记录集中在一半时退回按时间顺序对半分。"""
    if week_start is not None:
        midpoint = week_start + timedelta(days=3)
        first: list[dict] = []
        second: list[dict] = []
        for item in thermometers:
            day = _row_date(item.get("created_at"))
            if day is None:
                continue
            (first if day < midpoint else second).append(item)
        if first and second:
            return first, second

    split_at = (len(thermometers) + 1) // 2
    return thermometers[:split_at], thermometers[split_at:]


def _build_thermometer_summary(thermometers: list[dict], week_start: date | None = None) -> dict:
    intensity = [int(item["intensity_level"]) for item in thermometers if item.get("intensity_level") is not None]
    valence = [int(item["valence_level"]) for item in thermometers if item.get("valence_level") is not None]
    arousal = [int(item["arousal_level"]) for item in thermometers if item.get("arousal_level") is not None]
    control = [int(item["control_level"]) for item in thermometers if item.get("control_level") is not None]
    trend_text = "本周还没有情绪温度计记录。"
    intensity_trend = "none"
    first_half_median = None
    second_half_median = None
    if len(intensity) >= 2:
        first_rows, second_rows = _week_halves(thermometers, week_start)
        first_levels = [int(item["intensity_level"]) for item in first_rows if item.get("intensity_level") is not None]
        second_levels = [int(item["intensity_level"]) for item in second_rows if item.get("intensity_level") is not None]
        if first_levels and second_levels:
            first_half_median = round(_median(first_levels), 1)
            second_half_median = round(_median(second_levels), 1)
            delta = second_half_median - first_half_median
            if abs(delta) <= 1:
                trend_text = "本周前半周和后半周的情绪温度整体变化不大，可以继续观察高频场景。"
                intensity_trend = "steady"
            elif delta > 1:
                trend_text = "本周后半周的情绪温度比前半周更高，建议优先选择短暂停顿类练习。"
                intensity_trend = "up"
            else:
                trend_text = "本周后半周的情绪温度比前半周更低，可以记录哪些练习或场景可能有帮助。"
                intensity_trend = "down"
    elif len(intensity) == 1:
        trend_text = "本周已有 1 次情绪温度记录，继续记录后才能看趋势。"
        intensity_trend = "single"
    return {
        "count": len(thermometers),
        "avg_intensity": _avg(intensity),
        "min_intensity": min(intensity) if intensity else None,
        "max_intensity": max(intensity) if intensity else None,
        "avg_valence": _avg(valence),
        "avg_arousal": _avg(arousal),
        "avg_control": _avg(control),
        "first_half_median": first_half_median,
        "second_half_median": second_half_median,
        "intensity_trend": intensity_trend,
        "trend_text": trend_text,
    }


def _build_practice_pairs(user_id: str, start: date | str, end: date | str, *, conn=None) -> list[dict]:
    """本周练完的前后分数；优先用关联温度计，没有再用练习页滑块（统一北京时间半开区间）。"""
    start_day = start if isinstance(start, date) else date.fromisoformat(str(start))
    end_day = end if isinstance(end, date) else date.fromisoformat(str(end))
    sql_start, sql_end = _beijing_utc_bounds(start_day - timedelta(days=1), end_day + timedelta(days=1))
    with nullcontext(conn) if conn is not None else get_connection() as active_conn:
        rows = active_conn.execute(
            """
            SELECT c.card_id, c.emotion_before, c.emotion_after, c.created_at,
                   c.before_thermometer_id, c.after_thermometer_id,
                   before_t.intensity_level AS before_thermometer_level,
                   after_t.intensity_level AS after_thermometer_level
            FROM checkins c
            LEFT JOIN emotion_thermometer before_t
              ON before_t.id = c.before_thermometer_id AND before_t.user_id = c.user_id
            LEFT JOIN emotion_thermometer after_t
              ON after_t.id = c.after_thermometer_id AND after_t.user_id = c.user_id
            WHERE c.user_id = ? AND c.completed = 1 AND c.created_at >= ? AND c.created_at < ?
            ORDER BY c.created_at ASC
            """,
            (user_id, sql_start, sql_end),
        ).fetchall()
    cards = {
        card["id"]: card
        for card in load_content_json("training_cards.json").get("cards", [])
        if card.get("id")
    }
    pairs = []
    for row in rows_to_dicts(rows):
        if not _in_beijing_range(row.get("created_at"), start_day, end_day):
            continue
        pair = practice_intensity_pair(row)
        if pair is None:
            continue
        before, after, _ = pair
        card_id = row.get("card_id")
        card = cards.get(card_id, {})
        pairs.append(
            {
                "card_id": card_id,
                "title": card.get("user_facing_title") or card.get("title") or card_id,
                "before": before,
                "after": after,
                "created_at": row.get("created_at"),
            }
        )
    return pairs


def _build_top_intensity_moments(diaries: list[dict]) -> list[dict]:
    """本周情绪强度最高的三次；从日记取，因为日记同时有场景和强度。"""
    moments = []
    for item in diaries:
        intensity = item.get("parent_emotion_intensity")
        if intensity is None:
            continue
        moments.append(
            {
                "scene": item.get("scene"),
                "intensity": int(intensity),
                "event_time": item.get("event_time") or item.get("created_at"),
            }
        )
    moments.sort(key=lambda item: (item["intensity"], str(item.get("event_time") or "")), reverse=True)
    return moments[:3]


def build_weekly_report(user_id: str, week_start: str | None = None) -> dict:
    start = _parse_date(week_start)
    end = start + timedelta(days=6)
    start_iso = start.isoformat()
    end_iso = end.isoformat()
    risk_start, risk_end = _beijing_utc_bounds(start, end)
    sql_start, sql_end = _beijing_utc_bounds(start - timedelta(days=1), end + timedelta(days=1))
    today_beijing = datetime.now(BEIJING).date()
    effectiveness_end = end if end < today_beijing else None

    with get_connection() as conn:
        diary_rows = conn.execute(
            """
            SELECT * FROM emotion_diaries
            WHERE user_id = ? AND created_at >= ? AND created_at < ?
            ORDER BY created_at DESC
            """,
            (user_id, sql_start, sql_end),
        ).fetchall()
        checkin_rows = conn.execute(
            """
            SELECT * FROM checkins
            WHERE user_id = ? AND created_at >= ? AND created_at < ?
            ORDER BY created_at DESC
            """,
            (user_id, sql_start, sql_end),
        ).fetchall()
        feedback_rows = conn.execute(
            """
            SELECT * FROM feedback_results
            WHERE user_id = ? AND created_at >= ? AND created_at < ?
            ORDER BY created_at DESC
            """,
            (user_id, sql_start, sql_end),
        ).fetchall()
        has_queued_high_risk = has_high_risk_review(conn, user_id, risk_start, risk_end)
        profile_rows = conn.execute(
            """
            SELECT * FROM student_profiles
            WHERE user_id = ? AND created_at >= ? AND created_at < ?
            ORDER BY created_at DESC
            """,
            (user_id, sql_start, sql_end),
        ).fetchall()
        assessment_rows = conn.execute(
            """
            SELECT * FROM assessment_results
            WHERE user_id = ? AND created_at >= ? AND created_at < ?
            ORDER BY created_at DESC
            """,
            (user_id, sql_start, sql_end),
        ).fetchall()
        thermometer_rows = conn.execute(
            """
            SELECT * FROM emotion_thermometer
            WHERE user_id = ? AND created_at >= ? AND created_at < ?
            ORDER BY created_at ASC
            """,
            (user_id, sql_start, sql_end),
        ).fetchall()
        action_rows = conn.execute(
            """
            SELECT id, action_text, purpose_text, status, training_card_id, linked_checkin_id,
                   planned_date, created_at, completed_at
            FROM therapeutic_assessment_actions
            WHERE participant_user_id = ? AND created_at >= ? AND created_at < ?
            ORDER BY created_at DESC
            """,
            (user_id, sql_start, sql_end),
        ).fetchall()
        practice_pairs = _build_practice_pairs(user_id, start, end, conn=conn)
        training_effectiveness = build_training_effectiveness(
            user_id, "30d", end_date=effectiveness_end, conn=conn
        )

    diaries = [
        decrypted
        for row in rows_to_dicts(diary_rows)
        if _in_beijing_range(row.get("created_at"), start, end)
        and (decrypted := decrypt_diary_fields(row)) is not None
    ]
    checkins = [row for row in rows_to_dicts(checkin_rows) if _in_beijing_range(row.get("created_at"), start, end)]
    feedback = [row for row in rows_to_dicts(feedback_rows) if _in_beijing_range(row.get("created_at"), start, end)]
    profiles = [row for row in rows_to_dicts(profile_rows) if _in_beijing_range(row.get("created_at"), start, end)]
    assessments = [row for row in rows_to_dicts(assessment_rows) if _in_beijing_range(row.get("created_at"), start, end)]
    thermometers = [row for row in rows_to_dicts(thermometer_rows) if _in_beijing_range(row.get("created_at"), start, end)]
    therapeutic_actions = [row for row in rows_to_dicts(action_rows) if _in_beijing_range(row.get("created_at"), start, end)]

    scene_counts = Counter(
        scene
        for item in diaries
        if (scene := str(item.get("scene") or "").strip())
        and not all(ch.isdigit() or ch in " ._-/" for ch in scene)
    )
    emotion_counts = load_emotion_vocabulary().count_words(item.get("parent_emotion") for item in diaries)
    profile_counts = Counter(item.get("profile_name") for item in profiles if item.get("profile_name"))
    pattern_counts = Counter()
    for item in feedback:
        for tag in json_loads(item.get("tags_json"), []):
            pattern_counts[tag] += 1

    completed_cards = [item["card_id"] for item in checkins if item.get("completed")]
    assessment_summary = _build_assessment_summary(assessments)
    thermometer_summary = _build_thermometer_summary(thermometers, start)
    top_intensity_moments = _build_top_intensity_moments(diaries)
    training_effectiveness_summary = {
        "checkins": training_effectiveness.get("checkins", {}),
        "per_card_effectiveness": training_effectiveness.get("per_card_effectiveness", []),
        "next_action": training_effectiveness.get("next_action"),
    }
    review_count = sum(1 for item in profiles if item.get("requires_review"))
    high_risk_count = sum(1 for item in profiles if item.get("risk_level") == "high")
    latest_profile_round = max((int(item.get("round") or 0) for item in profiles), default=0)

    needs_support = (
        has_queued_high_risk
        or any(item.get("risk_level") == "high" for item in feedback)
        or bool(high_risk_count or review_count)
    )
    if needs_support:
        suggestion = (
            "这周的记录里有一些可能需要更多支持。下周先照顾好自己的休息和安全；"
            "如果这种压力持续或影响到你和孩子，可以联系身边可信赖的人、当地紧急服务或线下专业机构。"
        )
        assessment_summary["recommended_card_ids"] = []
        training_effectiveness_summary["next_action"] = suggestion
    elif assessment_summary.get("recommended_card_ids"):
        suggestion = "下周可以从本周测评推荐的一张训练卡开始，先做一次最小练习。"
    elif completed_cards:
        suggestion = "下周继续保留一张最容易完成的训练卡，观察练习前后感受是否有轻微变化。"
    elif profiles:
        suggestion = "下周可以从画像推荐的一张训练卡开始，先完成一次 3-5 分钟小练习。"
    elif diaries:
        suggestion = "下周建议继续选择一个高频场景，优先练习一张最容易执行的训练卡。"
    else:
        suggestion = "本周记录较少。下周可以先从记录一次具体亲子互动场景开始。"

    next_week_support = (
        {"label": "需要时先找现实帮助", "url": "/pages/emergency-guide/index"}
        if needs_support
        else None
    )

    return {
        "user_id": user_id,
        "week_start": start_iso,
        "week_end": end_iso,
        "frequent_scenes": scene_counts.most_common(5),
        "frequent_emotions": emotion_counts.most_common(5),
        "common_patterns": pattern_counts.most_common(5),
        "completed_cards": completed_cards,
        "practice_pairs": practice_pairs,
        "top_intensity_moments": top_intensity_moments,
        "profile_trend": {
            "profile_count": len(profiles),
            "latest_round": latest_profile_round,
            "profile_names": profile_counts.most_common(5),
            "requires_review_count": review_count,
            "high_risk_count": high_risk_count,
        },
        "assessment_trend": {
            "assessment_count": assessment_summary["count"],
            "worksheet_names": assessment_summary["worksheet_names"],
            "dimension_names": [(item["label"], item["count"]) for item in assessment_summary["dimension_summaries"]],
        },
        "assessment_summary": assessment_summary,
        "thermometer_trend": {"record_count": thermometer_summary["count"], **thermometer_summary},
        "thermometer_summary": thermometer_summary,
        "training_effectiveness_summary": training_effectiveness_summary,
        "therapeutic_action_summary": {
            "record_count": len(therapeutic_actions),
            "completed_count": sum(
                1 for item in therapeutic_actions if item.get("status") == "completed"
            ),
            "items": therapeutic_actions[:8],
            "interpretation_boundary": "这里仅记录参与和回看情况，不把完成次数解释为疗效。",
        },
        "next_week_suggestion": suggestion,
        "next_week_support": next_week_support,
    }
