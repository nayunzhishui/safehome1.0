"""Anonymous seven-cluster counts over a rolling 30-day window."""

from collections import OrderedDict
from contextlib import nullcontext
import threading
import time
from datetime import date, datetime, time as dt_time, timedelta, timezone
from zoneinfo import ZoneInfo

from flask import current_app, has_app_context

from database import get_connection
from services.content_loader import load_required_content


MIN_N = 10
CACHE_SECONDS = 3600
CACHE_MAXSIZE = 64
TIMEZONE = "Asia/Shanghai"
BEIJING = ZoneInfo(TIMEZONE)
_CACHE = OrderedDict()
_CACHE_LOCK = threading.Lock()
LEGACY_SCENES = {
    "CL-01": ("作业拖延", "考试出分"),
    "CL-02": ("出门准备", "周日返校"),
    "CL-03": ("睡前冲突", "手机使用", "睡眠与支持"),
    "CL-04": ("亲子沟通",),
    "CL-05": ("家长群通知", "班群通知"),
    "CL-06": ("伴侣温差", "家务分工", "隔代养育"),
    "CL-07": ("妈妈耗竭", "专业求助", "跨诊断情绪", "情绪性养育", "养育完美主义", "其他"),
}


def clear_cache():
    with _CACHE_LOCK:
        _CACHE.clear()


def _week_start(week_start=None):
    today = datetime.now(BEIJING).date()
    current = today - timedelta(days=today.weekday())
    if not week_start:
        return current
    try:
        parsed = date.fromisoformat(week_start)
    except (ValueError, TypeError):
        raise ValueError("week 需要是近八周的周一（YYYY-MM-DD）") from None
    if parsed.isoformat() != week_start or parsed.weekday() != 0 or not current - timedelta(weeks=7) <= parsed <= current:
        raise ValueError("week 需要是近八周的周一（YYYY-MM-DD）")
    return parsed


def _window(monday):
    now = datetime.now(BEIJING)
    current = now.date() - timedelta(days=now.weekday())
    end = now if monday == current else datetime.combine(monday + timedelta(days=7), dt_time.min, tzinfo=BEIJING) - timedelta(microseconds=1)
    return end - timedelta(days=30), end


def count_peers_by_scene(week_start=None, *, conn=None):
    monday = _week_start(week_start)
    routing = load_required_content("scene_cluster_triage_routing.json")
    settings = current_app.config if has_app_context() else {}
    key = (str(settings.get("DATABASE_PATH", "")), monday.isoformat(), datetime.now(BEIJING).date().isoformat(), routing["version"])
    with _CACHE_LOCK:
        cached = _CACHE.get(key)
        if cached and cached[0] > time.time():
            _CACHE.move_to_end(key)
            return cached[1]
    clusters = routing["scene_clusters"]
    clauses, arguments = [], []
    for cluster in clusters:
        scenes = [cluster["cluster_id"], cluster["button_label"], *cluster["member_scenarios"], *LEGACY_SCENES[cluster["cluster_id"]]]
        clauses.append("WHEN d.scene IN (" + ", ".join("?" for _ in scenes) + ") THEN ?")
        arguments.extend([*scenes, cluster["cluster_id"]])
    start, end = _window(monday)
    with nullcontext(conn) if conn is not None else get_connection() as connection:
        rows = connection.execute(
            "SELECT CASE " + " ".join(clauses) + " END AS cluster_id, COUNT(DISTINCT d.user_id) AS n "
            "FROM emotion_diaries d JOIN users u ON u.id = d.user_id "
            "WHERE d.created_at >= ? AND d.created_at <= ? AND u.role = 'parent' AND u.status = 'active' GROUP BY cluster_id",
            (*arguments, start.astimezone(timezone.utc).isoformat(), end.astimezone(timezone.utc).isoformat()),
        ).fetchall()
        resonances = connection.execute(
            "SELECT cluster_id, SUM(resonance_count) AS n FROM peer_resonance_counts WHERE day_key >= ? AND day_key <= ? GROUP BY cluster_id",
            ((end.date() - timedelta(days=29)).isoformat(), end.date().isoformat()),
        ).fetchall()
    counts = {row["cluster_id"]: int(row["n"]) for row in rows}
    resonance_counts = {row["cluster_id"]: int(row["n"]) for row in resonances}
    cluster_items = []
    for cluster in clusters:
        count = counts.get(cluster["cluster_id"], 0)
        resonance = resonance_counts.get(cluster["cluster_id"], 0)
        cluster_items.append({
            "cluster_id": cluster["cluster_id"], "scene": cluster["button_label"],
            "n": count // MIN_N * MIN_N if count >= MIN_N else None,
            "resonance_count": resonance // MIN_N * MIN_N if resonance >= MIN_N else None,
            "status": "available" if count >= MIN_N else "insufficient_data",
        })
    payload = {
        "week_start": monday.isoformat(), "min_n": MIN_N, "window_days": 30,
        "count_method": "distinct_parents_rounded_down_to_tens",
        "items": [{"scene": item["scene"], "cluster_id": item["cluster_id"], "n": item["n"]} for item in cluster_items if item["n"] is not None],
        "clusters": cluster_items,
    }
    with _CACHE_LOCK:
        _CACHE[key] = (time.time() + CACHE_SECONDS, payload)
        _CACHE.move_to_end(key)
        while len(_CACHE) > CACHE_MAXSIZE:
            _CACHE.popitem(last=False)
    return payload


def add_peer_resonance(cluster_id):
    clusters = load_required_content("scene_cluster_triage_routing.json")["scene_clusters"]
    if cluster_id not in {cluster["cluster_id"] for cluster in clusters}:
        raise ValueError("请选择有效场景簇。")
    today = datetime.now(BEIJING).date().isoformat()
    with get_connection() as conn:
        suffix = (
            " ON DUPLICATE KEY UPDATE resonance_count = resonance_count + 1"
            if getattr(conn, "provider", "sqlite") == "mysql"
            else " ON CONFLICT(cluster_id, day_key) DO UPDATE SET resonance_count = resonance_count + 1"
        )
        conn.execute("INSERT INTO peer_resonance_counts (cluster_id, day_key, resonance_count) VALUES (?, ?, 1)" + suffix, (cluster_id, today))
        conn.execute("DELETE FROM peer_resonance_counts WHERE day_key < ?", ((datetime.now(BEIJING).date() - timedelta(days=90)).isoformat(),))
        conn.commit()
    clear_cache()
    return {"cluster_id": cluster_id, "accepted": True}
