"""B3 个人基线：参照物是她自己，不提供常模。

见 docs/11_商业化开发/开发框架.md 第 5 节。只用温度计记录（emotion_thermometer.intensity_level），日期按北京时间。
"""

from __future__ import annotations

from datetime import date, datetime, timedelta, timezone
from zoneinfo import ZoneInfo

from database import get_connection


WINDOW_DAYS = 28
MIN_DAYS_SINCE_FIRST = 14
MIN_RECORDS = 6
TIMEZONE = "Asia/Shanghai"
BEIJING = ZoneInfo(TIMEZONE)


def _today(today: str | None) -> date:
    if today:
        return date.fromisoformat(today)
    return datetime.now(BEIJING).date()


def _local_date(value) -> date | None:
    try:
        parsed = datetime.fromisoformat(str(value))
    except (TypeError, ValueError):
        return None
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=timezone.utc)
    return parsed.astimezone(BEIJING).date()


def _percentile(ordered: list[int], fraction: float) -> float:
    if len(ordered) == 1:
        return float(ordered[0])
    position = (len(ordered) - 1) * fraction
    lower = int(position)
    upper = min(lower + 1, len(ordered) - 1)
    weight = position - lower
    return ordered[lower] + (ordered[upper] - ordered[lower]) * weight


def _clean_number(value: float):
    rounded = round(value, 1)
    return int(rounded) if float(rounded).is_integer() else rounded


def build_personal_baseline(user_id: str, today: str | None = None) -> dict:
    """返回两种形状之一：

    {"available": True, "window_days": 28, "record_count": 12, "median": 5, "q1": 4, "q3": 7}
    {"available": False, "need_days": 5, "need_records": 2}

    条件：第一条温度计记录距今满 14 天，并且近 28 天至少 6 条。today 只给测试用（YYYY-MM-DD）。
    """
    today_date = _today(today)
    with get_connection() as conn:
        rows = conn.execute(
            "SELECT intensity_level, created_at FROM emotion_thermometer WHERE user_id = ?",
            (user_id,),
        ).fetchall()

    points = []
    for row in rows:
        if row["intensity_level"] is None:
            continue
        day = _local_date(row["created_at"])
        if day is None:
            continue
        points.append((day, int(row["intensity_level"])))
    points.sort(key=lambda item: item[0])

    if not points:
        return {
            "available": False,
            "need_days": MIN_DAYS_SINCE_FIRST,
            "need_records": MIN_RECORDS,
        }

    age_days = (today_date - points[0][0]).days
    window_start = today_date - timedelta(days=WINDOW_DAYS - 1)
    window = [level for day, level in points if window_start <= day <= today_date]
    need_days = max(0, MIN_DAYS_SINCE_FIRST - age_days)
    need_records = max(0, MIN_RECORDS - len(window))
    if need_days > 0 or need_records > 0:
        return {
            "available": False,
            "need_days": need_days,
            "need_records": need_records,
        }

    ordered = sorted(window)
    return {
        "available": True,
        "window_days": WINDOW_DAYS,
        "record_count": len(ordered),
        "median": _clean_number(_percentile(ordered, 0.5)),
        "q1": _clean_number(_percentile(ordered, 0.25)),
        "q3": _clean_number(_percentile(ordered, 0.75)),
    }
