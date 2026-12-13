"""Supportive progress summary built from existing user records."""

from __future__ import annotations

from collections import Counter, defaultdict
from contextlib import nullcontext
from datetime import date, datetime, time, timedelta, timezone
from math import isfinite, sqrt
from zoneinfo import ZoneInfo

from database import get_connection, json_loads, rows_to_dicts
from services.card_service import get_card
from services.emotion_vocabulary_service import load_emotion_vocabulary
from services.risk_review_service import has_high_risk_review


BEIJING = ZoneInfo("Asia/Shanghai")
RANGE_DAYS = {"7d": 7, "14d": 14, "30d": 30}
BOUNDARY_NOTICE = "阶段性反馈只用于整理近期记录和练习线索，不构成诊断、筛查、治疗评价或人格判断。"
MIN_SIGNAL_COUNT = 3
MIN_SERIES_POINTS = 3
STABLE_CV_THRESHOLD = 0.18
FLUCTUATING_CV_THRESHOLD = 0.35
STABLE_RANGE_THRESHOLD = 2
FLUCTUATING_RANGE_THRESHOLD = 5


def _beijing_utc_bounds(start: date, end: date) -> tuple[str, str]:
    start_utc = datetime.combine(start, time.min, BEIJING).astimezone(timezone.utc).isoformat()
    end_utc = datetime.combine(end + timedelta(days=1), time.min, BEIJING).astimezone(timezone.utc).isoformat()
    return start_utc, end_utc


def _row_beijing_date(value: object) -> date | None:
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
    except ValueError:
        return None
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=timezone.utc)
    return parsed.astimezone(BEIJING).date()


def _in_beijing_window(value: object, start: date, end: date) -> bool:
    day = _row_beijing_date(value)
    return day is not None and start <= day <= end


def _date_window(range_key: str, *, end_date: date | str | None = None) -> tuple[str, str, int]:
    days = RANGE_DAYS.get(range_key, 7)
    if end_date is None:
        anchor_end = datetime.now(BEIJING).date()
    elif isinstance(end_date, datetime):
        anchor_end = (end_date if end_date.tzinfo else end_date.replace(tzinfo=BEIJING)).astimezone(BEIJING).date()
    elif isinstance(end_date, date):
        anchor_end = end_date
    else:
        anchor_end = date.fromisoformat(str(end_date))
    start = anchor_end - timedelta(days=days - 1)
    return start.isoformat(), anchor_end.isoformat(), days


def _historical_object(value: str | None) -> dict | None:
    try:
        obj = json_loads(value)
    except (TypeError, ValueError):
        return None
    return obj if isinstance(obj, dict) else None


def is_numeric_score(value: object) -> bool:
    try:
        return type(value) in (int, float) and isfinite(value)
    except OverflowError:
        return False


def historical_dimensions(scores_json: str | None) -> list[dict] | None:
    """Distinguish an intentionally total-only scale from unreadable evidence."""
    scores = _historical_object(scores_json)
    if scores is None:
        return None
    dimensions = scores.get("dimensions", [])
    if not isinstance(dimensions, list):
        return None
    for item in dimensions:
        if not isinstance(item, dict) or not is_numeric_score(item.get("score")):
            return None
    return dimensions


def _score_bounds(item: object, lower: str, upper: str) -> tuple | None:
    if not isinstance(item, dict):
        return None
    low, high = item.get(lower), item.get(upper)
    if not is_numeric_score(low) or not is_numeric_score(high) or low >= high:
        return None
    return low, high


def assessment_comparison_key(row: dict) -> tuple | None:
    """Match the worksheet, scoring version and units, never the observed scores."""
    worksheet = str(row.get("worksheet_id") or "").strip()
    version = str(row.get("worksheet_version") or "").strip()
    scoring = str(row.get("scoring_version") or "").strip()
    if not worksheet or not version or not scoring or "unversioned" in scoring.lower():
        return None
    if row.get("total_score") is not None and not is_numeric_score(row["total_score"]):
        return None
    scale = _historical_object(row.get("raw_scale_json"))
    if not scale or scale.get("worksheet_id", worksheet) != worksheet:
        return None
    raw_ranges = scale.get("ranges")
    if not isinstance(raw_ranges, list) or not raw_ranges:
        return None
    ranges = tuple(_score_bounds(r, "min", "max") for r in raw_ranges)
    if None in ranges:
        return None

    dimensions = historical_dimensions(row.get("scores_json"))
    if dimensions is None:
        return None
    units = {}
    for item in dimensions:
        key = item.get("key")
        if not isinstance(key, str) or not key.strip() or key in units:
            return None
        bounds = None
        if "score_range" in item:
            bounds = _score_bounds(item["score_range"], "minimum", "maximum")
            if bounds is None:
                return None
        units[key] = (item.get("score_method"), bounds)
    return worksheet, version, scoring, ranges, tuple(sorted(units.items()))


def assessments_comparable(newest: dict, oldest: dict) -> bool:
    key = assessment_comparison_key(newest)
    return key is not None and key == assessment_comparison_key(oldest)


def _assessment_summary(rows: list[dict]) -> dict:
    by_worksheet: dict[str, list[dict]] = defaultdict(list)
    for row in rows:
        by_worksheet[str(row.get("worksheet_id"))].append(row)

    repeated = []
    latest = rows[0] if rows else None
    for worksheet_id, items in by_worksheet.items():
        if len(items) < 2:
            continue
        newest = items[0]
        oldest = items[-1]
        comparable = assessments_comparable(newest, oldest)
        delta = None
        if comparable and newest.get("total_score") is not None and oldest.get("total_score") is not None:
            delta = float(newest["total_score"]) - float(oldest["total_score"])
        repeated.append(
            {
                "worksheet_id": worksheet_id,
                "title": newest.get("worksheet_title") or worksheet_id,
                "count": len(items),
                "latest_score": newest.get("total_score") if is_numeric_score(newest.get("total_score")) else None,
                "previous_score": oldest.get("total_score") if is_numeric_score(oldest.get("total_score")) else None,
                "score_delta": delta,
                "comparable": comparable,
                "comparison_notice": "" if comparable else "版本或量尺不同，或历史来源信息不足，本次不比较分数变化。",
                "dimension_trends": _dimension_trends(items),
            }
        )

    return {
        "count": len(rows),
        "latest": {
            "id": latest.get("id"),
            "title": latest.get("worksheet_title"),
            "created_at": latest.get("created_at"),
        }
        if latest
        else None,
        "repeated_worksheets": repeated[:3],
    }


def _dimension_trends(items: list[dict]) -> list[dict]:
    if not assessments_comparable(items[0], items[-1]):
        return []
    newest_dimensions = {item.get("key"): item for item in (historical_dimensions(items[0].get("scores_json")) or [])}
    oldest_dimensions = {item.get("key"): item for item in (historical_dimensions(items[-1].get("scores_json")) or [])}
    trends = []
    for key, newest in newest_dimensions.items():
        oldest = oldest_dimensions.get(key)
        if not key or not oldest:
            continue
        latest_score = newest.get("score")
        previous_score = oldest.get("score")
        if not isinstance(latest_score, (int, float)) or not isinstance(previous_score, (int, float)):
            continue
        trends.append(
            {
                "key": key,
                "label": newest.get("label") or key,
                "latest_score": latest_score,
                "previous_score": previous_score,
                "score_delta": round(float(latest_score) - float(previous_score), 2),
            }
        )
    return trends[:5]


def _is_intensity(value: object) -> bool:
    return type(value) is int and 0 <= value <= 10


def practice_intensity_pair(row: dict) -> tuple[int, int, str] | None:
    """One completed practice, one complete source. Never pair a reading with itself."""
    # Weekly/deep queries already filter completed = 1 in SQL.
    if row.get("completed", 1) != 1:
        return None
    first, second = row.get("before_thermometer_id"), row.get("after_thermometer_id")
    if first and second and first != second:
        before, after = row.get("before_thermometer_level"), row.get("after_thermometer_level")
        if _is_intensity(before) and _is_intensity(after):
            return before, after, "thermometer"
    before, after = row.get("emotion_before"), row.get("emotion_after")
    if _is_intensity(before) and _is_intensity(after):
        return before, after, "checkin_slider"
    return None


def _thermometer_summary(rows: list[dict]) -> dict:
    levels = [item["intensity_level"] for item in rows if _is_intensity(item.get("intensity_level"))]
    if not levels:
        return {
            "count": 0,
            "avg": None,
            "min": None,
            "max": None,
            "range": None,
            "stddev": None,
            "cv": None,
            "trend_text": "还没有情绪温度计记录。",
        }
    avg = round(sum(levels) / len(levels), 2)
    variance = sum((value - avg) ** 2 for value in levels) / len(levels)
    stddev = round(sqrt(variance), 2)
    cv = round(stddev / avg, 3) if avg else None
    level_range = max(levels) - min(levels)
    if len(levels) >= 2:
        delta = levels[-1] - levels[0]
        if abs(delta) <= 1:
            trend_text = "情绪强度近期变化不大，可以继续观察。"
        elif delta > 1:
            trend_text = "近期情绪强度有上升迹象，建议先选更短、更容易完成的小练习。"
        else:
            trend_text = "近期情绪强度有下降迹象，可以保留已经能完成的小练习。"
    else:
        trend_text = "已有一次情绪温度记录，继续记录后会更容易看出变化。"
    return {
        "count": len(levels),
        "avg": avg,
        "min": min(levels),
        "max": max(levels),
        "range": level_range,
        "stddev": stddev,
        "cv": cv,
        "trend_text": trend_text,
    }


def _checkin_summary(rows: list[dict]) -> dict:
    completed = [item for item in rows if item.get("completed") == 1]
    card_counts = Counter(item.get("card_id") for item in completed if item.get("card_id"))
    # This legacy summary describes slider changes, not the linked thermometer series.
    deltas = [
        item["emotion_after"] - item["emotion_before"]
        for item in completed
        if _is_intensity(item.get("emotion_before")) and _is_intensity(item.get("emotion_after"))
    ]
    average_delta = round(sum(deltas) / len(deltas), 2) if deltas else None
    helpfulness_counts = Counter(item.get("helpfulness_rating") for item in rows if item.get("helpfulness_rating"))
    skip_reasons = [item.get("skip_reason") for item in rows if item.get("skip_reason")]
    if not rows:
        effectiveness_text = "还没有训练打卡记录。"
    elif helpfulness_counts.get("helpful", 0) >= 1:
        effectiveness_text = "已有训练被标记为有帮助，可以优先保留这些更容易执行的小动作。"
    elif helpfulness_counts.get("not_helpful_yet", 0) >= 1:
        effectiveness_text = "有训练暂时没有帮助，建议降低难度或换一张更短的训练卡。"
    else:
        effectiveness_text = "已有训练记录，但帮助程度还需要继续观察。"
    return {
        "count": len(rows),
        "completed_count": len(completed),
        "top_cards": card_counts.most_common(3),
        "average_emotion_delta": average_delta,
        "helpfulness_counts": helpfulness_counts.most_common(),
        "skip_reasons": skip_reasons[:3],
        "effectiveness_text": effectiveness_text,
    }


def _diary_summary(rows: list[dict]) -> dict:
    scenes = Counter(
        scene
        for item in rows
        if (scene := str(item.get("scene") or "").strip())
        and not all(ch.isdigit() or ch in " ._-/" for ch in scene)
    )
    emotions = load_emotion_vocabulary().count_words(item.get("parent_emotion") for item in rows)
    return {
        "count": len(rows),
        "frequent_scenes": scenes.most_common(3),
        "frequent_emotions": emotions.most_common(3),
    }


def _assessment_delta_signal(assessment_summary: dict) -> float | None:
    deltas: list[float] = []
    for item in assessment_summary.get("repeated_worksheets") or []:
        if isinstance(item.get("score_delta"), (int, float)):
            deltas.append(abs(float(item["score_delta"])))
        for dimension in item.get("dimension_trends") or []:
            if isinstance(dimension.get("score_delta"), (int, float)):
                deltas.append(abs(float(dimension["score_delta"])))
    if not deltas:
        return None
    return max(deltas)


def _status(assessment: dict, checkin: dict, thermometer: dict) -> str:
    total = int(assessment.get("count") or 0) + int(checkin.get("completed_count") or 0) + int(thermometer.get("count") or 0)
    if total < MIN_SIGNAL_COUNT:
        return "insufficient"

    thermometer_count = int(thermometer.get("count") or 0)
    thermometer_cv = thermometer.get("cv")
    thermometer_range = thermometer.get("range")
    assessment_delta = _assessment_delta_signal(assessment)
    has_repeated_assessment = any(item.get("comparable") for item in assessment.get("repeated_worksheets") or [])

    if thermometer_count < MIN_SERIES_POINTS and not has_repeated_assessment:
        return "low_confidence"

    is_fluctuating_temperature = (
        thermometer_count >= MIN_SERIES_POINTS
        and (
            (isinstance(thermometer_cv, (int, float)) and thermometer_cv >= FLUCTUATING_CV_THRESHOLD)
            or (isinstance(thermometer_range, (int, float)) and thermometer_range >= FLUCTUATING_RANGE_THRESHOLD)
        )
    )
    is_large_assessment_shift = isinstance(assessment_delta, (int, float)) and assessment_delta >= 3
    if is_fluctuating_temperature or is_large_assessment_shift:
        return "fluctuating"

    is_stable_temperature = (
        thermometer_count >= MIN_SERIES_POINTS
        and isinstance(thermometer_cv, (int, float))
        and thermometer_cv <= STABLE_CV_THRESHOLD
        and isinstance(thermometer_range, (int, float))
        and thermometer_range <= STABLE_RANGE_THRESHOLD
    )
    is_small_assessment_shift = assessment_delta is None or assessment_delta <= 1
    if is_stable_temperature and is_small_assessment_shift and total >= 4:
        return "stable"

    return "converging"


def _summary_text(status: str, diary_summary: dict, assessment_summary: dict) -> str:
    if status == "insufficient":
        return "记录还不够，先继续完成测评和练习。"
    if status == "low_confidence":
        return "已有一些记录，但来源还不够稳定，暂时只把它当作观察线索。"
    if status == "fluctuating":
        return "近期结果仍在波动中，暂不做明确归纳。"
    if status == "stable":
        return "近期记录的波动较小，可以继续保留已经容易完成的小练习。"
    scene = diary_summary.get("frequent_scenes", [[None]])[0][0] if diary_summary.get("frequent_scenes") else None
    repeated = [item for item in assessment_summary.get("repeated_worksheets") or [] if item.get("comparable")]
    if repeated:
        return f"近期已有重复测评记录，可以先观察“{repeated[0]['title']}”的变化。"
    if scene:
        return f"近期记录显示“{scene}”出现较多，可以继续从这个场景选择一张容易完成的训练卡。"
    return "近期记录显示某些模式较稳定，可继续观察。"


def build_progress_summary(user_id: str, range_key: str = "7d") -> dict:
    start_iso, end_iso, days = _date_window(range_key)
    start_day = date.fromisoformat(start_iso)
    end_day = date.fromisoformat(end_iso)
    risk_start, risk_end = _beijing_utc_bounds(start_day, end_day)
    sql_start, sql_end = _beijing_utc_bounds(start_day - timedelta(days=1), end_day + timedelta(days=1))
    with get_connection() as conn:
        needs_support = has_high_risk_review(conn, user_id, risk_start, risk_end)
        assessment_rows = conn.execute(
            """
            SELECT id, worksheet_id, worksheet_title, scores_json, total_score,
                   profile_model_id, profile_cluster_id, profile_confidence, created_at,
                   worksheet_version, scoring_version, raw_scale_json
            FROM assessment_results
            WHERE user_id = ? AND created_at >= ? AND created_at < ?
            ORDER BY created_at DESC
            """,
            (user_id, sql_start, sql_end),
        ).fetchall()
        checkin_rows = conn.execute(
            """
            SELECT id, card_id, completed, emotion_before, emotion_after,
                   helpfulness_rating, skip_reason, created_at
            FROM checkins
            WHERE user_id = ? AND created_at >= ? AND created_at < ?
            ORDER BY created_at DESC
            """,
            (user_id, sql_start, sql_end),
        ).fetchall()
        thermometer_rows = conn.execute(
            """
            SELECT id, intensity_level, created_at
            FROM emotion_thermometer
            WHERE user_id = ? AND created_at >= ? AND created_at < ?
            ORDER BY created_at ASC
            """,
            (user_id, sql_start, sql_end),
        ).fetchall()
        diary_rows = conn.execute(
            """
            SELECT id, scene, parent_emotion, parent_emotion_intensity, created_at
            FROM emotion_diaries
            WHERE user_id = ? AND created_at >= ? AND created_at < ?
            ORDER BY created_at DESC
            """,
            (user_id, sql_start, sql_end),
        ).fetchall()

    assessments = [item for item in rows_to_dicts(assessment_rows) if _in_beijing_window(item.get("created_at"), start_day, end_day)]
    checkins = [item for item in rows_to_dicts(checkin_rows) if _in_beijing_window(item.get("created_at"), start_day, end_day)]
    thermometers = [item for item in rows_to_dicts(thermometer_rows) if _in_beijing_window(item.get("created_at"), start_day, end_day)]
    diaries = [item for item in rows_to_dicts(diary_rows) if _in_beijing_window(item.get("created_at"), start_day, end_day)]
    assessment = _assessment_summary(assessments)
    thermometer = _thermometer_summary(thermometers)
    checkin = _checkin_summary(checkins)
    diary = _diary_summary(diaries)
    status = _status(assessment, checkin, thermometer)

    next_action = "先完成一次测一测或一张训练卡，阶段性反馈会随着记录逐步清晰。"
    if status != "insufficient":
        next_action = "下次可以继续选择一张最容易完成的训练卡，并记录练习前后的情绪变化。"
    if diary.get("frequent_scenes"):
        next_action = f"下次可以围绕“{diary['frequent_scenes'][0][0]}”场景，先选一张最短的练习卡。"
    summary_text = _summary_text(status, diary, assessment)
    if needs_support:
        summary_text = "近期记录中有可能需要更多支持的内容。"
        next_action = "先照顾好眼下的安全，必要时联系身边可信赖的人或专业支持。"

    return {
        "user_id": user_id,
        "range": range_key,
        "days": days,
        "start_date": start_iso,
        "end_date": end_iso,
        "stability_status": status,
        "summary_text": summary_text,
        "assessment": assessment,
        "thermometer": thermometer,
        "checkins": checkin,
        "diaries": diary,
        "next_action": next_action,
        "boundary_notice": BOUNDARY_NOTICE,
    }


def build_training_effectiveness(
    user_id: str,
    range_key: str = "30d",
    *,
    end_date: date | str | None = None,
    conn=None,
) -> dict:
    start_iso, end_iso, days = _date_window(range_key, end_date=end_date)
    start_day = date.fromisoformat(start_iso)
    end_day = date.fromisoformat(end_iso)
    sql_start, sql_end = _beijing_utc_bounds(start_day - timedelta(days=1), end_day + timedelta(days=1))
    with nullcontext(conn) if conn is not None else get_connection() as active_conn:
        rows = active_conn.execute(
            """
            SELECT c.id, c.card_id, c.completed, c.emotion_before, c.emotion_after,
                   c.helpfulness_rating, c.skip_reason,
                   c.before_thermometer_id, c.after_thermometer_id, c.created_at,
                   before_t.intensity_level AS before_thermometer_level,
                   after_t.intensity_level AS after_thermometer_level
            FROM checkins c
            LEFT JOIN emotion_thermometer before_t
              ON before_t.id = c.before_thermometer_id AND before_t.user_id = c.user_id
            LEFT JOIN emotion_thermometer after_t
              ON after_t.id = c.after_thermometer_id AND after_t.user_id = c.user_id
            WHERE c.user_id = ? AND c.created_at >= ? AND c.created_at < ?
            ORDER BY c.created_at DESC
            """,
            (user_id, sql_start, sql_end),
        ).fetchall()
    checkins = [item for item in rows_to_dicts(rows) if _in_beijing_window(item.get("created_at"), start_day, end_day)]
    summary = _checkin_summary(checkins)
    per_card = _training_effectiveness_by_card(checkins)
    next_action = "先完成一张容易执行的训练卡，再记录一点练习后感受。"
    if per_card:
        best = per_card[0]
        delta = best.get("average_intensity_delta")
        if isinstance(delta, (int, float)) and delta < 0:
            card = get_card(best["card_id"]) or {}
            title = card.get("user_facing_title") or card.get("title")
            practice = f"“{title}”" if title else "这项练习"
            next_action = f"可以优先复盘{practice}，近期练习后强度平均下降 {abs(delta)} 分；这只是个人记录线索。"
        else:
            next_action = "优先复盘最近完成过的训练卡，观察哪类小练习更容易坚持。"
    elif summary.get("completed_count"):
        next_action = "优先复盘最近完成过的训练卡，观察哪类小练习更容易坚持。"
    return {
        "user_id": user_id,
        "range": range_key,
        "days": days,
        "start_date": start_iso,
        "end_date": end_iso,
        "training_effectiveness": summary,
        "per_card_effectiveness": per_card,
        "checkins": summary,
        "next_action": next_action,
        "boundary_notice": BOUNDARY_NOTICE,
    }


def _training_effectiveness_by_card(rows: list[dict]) -> list[dict]:
    buckets: dict[str, list[dict]] = defaultdict(list)
    for row in rows:
        card_id = row.get("card_id")
        if not card_id:
            continue
        pair = practice_intensity_pair(row)
        if pair is None:
            continue
        before, after, source = pair
        buckets[str(card_id)].append(
            {
                "delta": after - before,
                "helpfulness_rating": row.get("helpfulness_rating"),
                "source": source,
            }
        )
    summaries = []
    for card_id, items in buckets.items():
        deltas = [item["delta"] for item in items]
        helpful_count = sum(1 for item in items if item.get("helpfulness_rating") == "helpful")
        thermometer_count = sum(1 for item in items if item.get("source") == "thermometer")
        average_delta = round(sum(deltas) / len(deltas), 2)
        summaries.append(
            {
                "card_id": card_id,
                "sample_count": len(items),
                "thermometer_pair_count": thermometer_count,
                "average_intensity_delta": average_delta,
                "helpful_rate": round(helpful_count / len(items), 2) if items else 0,
                "sample_note": "样本偏小，仅供参考。" if len(items) < 3 else "来自近期多次练习记录，仅作个人复盘线索。",
            }
        )
    return sorted(summaries, key=lambda item: (item["average_intensity_delta"], -item["sample_count"]))[:8]


def build_profile_convergence(user_id: str, worksheet_id: str | None = None) -> dict:
    params: list[str] = [user_id]
    where = "WHERE user_id = ?"
    if worksheet_id:
        where += " AND worksheet_id = ?"
        params.append(worksheet_id)
    with get_connection() as conn:
        rows = conn.execute(
            f"""
            SELECT id, worksheet_id, worksheet_title, profile_cluster_id,
                   profile_confidence, total_score, created_at
            FROM assessment_results
            {where}
            ORDER BY created_at DESC
            LIMIT 10
            """,
            tuple(params),
        ).fetchall()
    items = rows_to_dicts(rows)
    clusters = [item.get("profile_cluster_id") for item in items if item.get("profile_cluster_id") is not None]
    cluster_counts = Counter(clusters).most_common()
    status = "insufficient"
    if len(items) >= 3 and cluster_counts:
        status = "stable" if cluster_counts[0][1] >= 2 else "fluctuating"
    elif len(items) >= 2:
        status = "converging"
    return {
        "user_id": user_id,
        "worksheet_id": worksheet_id,
        "record_count": len(items),
        "stability_status": status,
        "cluster_counts": cluster_counts,
        "latest": items[0] if items else None,
        "boundary_notice": BOUNDARY_NOTICE,
    }
