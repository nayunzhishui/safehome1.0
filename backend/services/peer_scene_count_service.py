"""D1 本周记过同一场景的人数（“本周有 N 位妈妈也记了作业”）。

见 docs/11_商业化开发/开发框架.md 第 9 节。
"""

from __future__ import annotations

import threading
import time
from datetime import date, datetime, time as dt_time, timedelta, timezone
from zoneinfo import ZoneInfo

from database import get_connection
from services.content_map_service import SCENES


MIN_N = 10
CACHE_SECONDS = 3600
TIMEZONE = "Asia/Shanghai"
BEIJING = ZoneInfo(TIMEZONE)

_CACHE: dict[str, tuple[float, dict]] = {}
_CACHE_LOCK = threading.Lock()


def clear_cache() -> None:
    with _CACHE_LOCK:
        _CACHE.clear()


def _week_start(week_start: str | None) -> date:
    if not week_start:
        today = datetime.now(BEIJING).date()
        return today - timedelta(days=today.weekday())
    parsed = date.fromisoformat(week_start)
    if parsed.weekday() != 0:
        raise ValueError("week 需要是北京时间的周一（YYYY-MM-DD）")
    return parsed


def _utc_bounds(monday: date) -> tuple[str, str]:
    start = datetime.combine(monday, dt_time.min, tzinfo=BEIJING).astimezone(timezone.utc)
    end = datetime.combine(monday + timedelta(days=7), dt_time.min, tzinfo=BEIJING).astimezone(timezone.utc)
    return start.isoformat(), end.isoformat()


def count_peers_by_scene(week_start: str | None = None) -> dict:
    """返回 {"week_start", "min_n": 10, "items": [{"scene", "n"}]}，n 小于 MIN_N 的场景不返回。"""
    monday = _week_start(week_start)
    key = monday.isoformat()
    now = time.time()
    with _CACHE_LOCK:
        cached = _CACHE.get(key)
        if cached and cached[0] > now:
            return cached[1]

    start_iso, end_iso = _utc_bounds(monday)
    with get_connection() as conn:
        rows = conn.execute(
            f"""
            SELECT d.scene, COUNT(DISTINCT d.user_id) AS n
            FROM emotion_diaries d
            JOIN users u ON u.id = d.user_id
            WHERE d.created_at >= ? AND d.created_at < ? AND u.role = 'parent'
                AND u.status = 'active' AND d.scene IN ({", ".join("?" for _ in SCENES)})
            GROUP BY d.scene
            """,
            (start_iso, end_iso, *SCENES),
        ).fetchall()
    items = [
        {"scene": str(row["scene"]), "n": int(row["n"])}
        for row in rows
        if row["scene"] in SCENES and int(row["n"]) >= MIN_N
    ]
    items.sort(key=lambda item: (-item["n"], item["scene"]))
    payload = {"week_start": key, "min_n": MIN_N, "items": items}
    with _CACHE_LOCK:
        _CACHE[key] = (time.time() + CACHE_SECONDS, payload)
    return payload
