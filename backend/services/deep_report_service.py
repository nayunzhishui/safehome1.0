"""B4 深度报告。

见 docs/11_商业化开发/开发框架.md 第 6 节。
原则：每一节有自己的门槛；用中位数不用平均数；不说“最有效”，只说“练完平均降了几分（几次）”；
30 天内有高风险记录时先给支持信息、不出现购买；生成一次存一份快照（records，module_type = "deep_report"），
同一天重复请求返回同一份快照。时间一律按北京时间。
"""

from __future__ import annotations

import json
import re
import sqlite3
from contextlib import nullcontext
from datetime import date, datetime, time, timedelta, timezone
from zoneinfo import ZoneInfo

from flask import current_app, has_app_context

from database import (
    get_connection,
    json_loads,
    load_content_json,
    new_id,
    now_iso,
    rows_to_dicts,
    write_audit_log,
)
from services.progress_summary_service import assessments_comparable
from services.risk_review_service import has_high_risk_review


REPORT_VERSION = "deep-v1"
RECORD_MODULE_TYPE = "deep_report"
WINDOW_DAYS = 30
TIMEZONE = "Asia/Shanghai"
MIN_RECORDS_TO_SELL = 8
SMALL_CHANGE_POINTS = 1
SECTION_THRESHOLDS = {
    "scene_time": {"min_diaries": 8},
    "scene_words": {"min_diaries": 8},
    "scene_cards": {"min_practices_per_scene_card": 3},
    "worksheet_compare": {"min_results": 2, "min_days_apart": 14},
    "vs_previous": {"min_records_previous_window": 8},
}
# (key, 开始小时, 结束小时)；late_night 跨零点
TIME_SLOTS = (
    ("morning", 6, 9),
    ("daytime", 9, 17),
    ("evening", 17, 20),
    ("night", 20, 23),
    ("late_night", 23, 6),
)
SUPPORT_MESSAGE = (
    "这份记录里有需要优先照顾自己的信号。先联系身边可信赖的人、当地紧急服务或线下专业机构；"
    "报告的其他部分可以以后再看。"
)
SUPPORT_URL = "/pages/emergency-guide/index"

BEIJING = ZoneInfo(TIMEZONE)


def _today() -> date:
    return datetime.now(BEIJING).date()


def _parse_moment(value) -> datetime | None:
    try:
        parsed = datetime.fromisoformat(str(value))
    except (TypeError, ValueError):
        return None
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=timezone.utc)
    return parsed


def _event_moment(item: dict) -> datetime:
    return _parse_moment(item.get("event_time") or item.get("created_at")) or datetime.now(BEIJING)


def _event_date(item: dict) -> date:
    return _event_moment(item).astimezone(BEIJING).date()


def _window(end_date: date) -> tuple[date, date]:
    return end_date - timedelta(days=WINDOW_DAYS - 1), end_date


def _utc_bounds(start: date, end: date) -> tuple[str, str]:
    start_at = datetime.combine(start, time.min, tzinfo=BEIJING).astimezone(timezone.utc)
    end_at = datetime.combine(end + timedelta(days=1), time.min, tzinfo=BEIJING).astimezone(timezone.utc)
    return start_at.isoformat(), end_at.isoformat()


def _median(values: list[int]) -> float:
    ordered = sorted(values)
    middle = len(ordered) // 2
    if len(ordered) % 2:
        return float(ordered[middle])
    return (ordered[middle - 1] + ordered[middle]) / 2


def _clean(value: float):
    rounded = round(value, 1)
    return int(rounded) if float(rounded).is_integer() else rounded


def _slot_for(item: dict) -> str:
    hour = _event_moment(item).astimezone(BEIJING).hour
    for key, start, end in TIME_SLOTS:
        if start < end and start <= hour < end:
            return key
        if start > end and (hour >= start or hour < end):
            return key
    return "daytime"


def _split_emotions(value) -> list[str]:
    words = []
    for part in re.split(r"[、,，]", str(value or "")):
        word = re.sub(r"（[^）]*）\s*$", "", part.strip())
        if word:
            words.append(word)
    return words


def _load_diaries(user_id: str, start: date, end: date, conn=None) -> list[dict]:
    with nullcontext(conn) if conn is not None else get_connection() as conn:
        rows = conn.execute(
            """
            SELECT id, scene, event_time, parent_emotion, parent_emotion_intensity,
                   raw_text, event_description, created_at
            FROM emotion_diaries
            WHERE user_id = ?
            ORDER BY created_at DESC
            LIMIT 500
            """,
            (user_id,),
        ).fetchall()
    return [item for item in rows_to_dicts(rows) if start <= _event_date(item) <= end]


def _load_previous_diaries(user_id: str, start: date, end: date, conn=None) -> list[dict]:
    return _load_diaries(user_id, start, end, conn=conn)


def _load_checkins(user_id: str, start: date, end: date, conn=None) -> list[dict]:
    start_iso, end_iso = _utc_bounds(start, end)
    with nullcontext(conn) if conn is not None else get_connection() as conn:
        rows = conn.execute(
            """
            SELECT c.card_id, c.diary_id, c.emotion_before, c.emotion_after, c.created_at,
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
            (user_id, start_iso, end_iso),
        ).fetchall()
    return rows_to_dicts(rows)


def _load_high_risk_profiles(user_id: str, start: date, end: date) -> list[dict]:
    start_iso, end_iso = _utc_bounds(start, end)
    with get_connection() as conn:
        rows = conn.execute(
            "SELECT id FROM student_profiles WHERE user_id = ? AND created_at >= ? AND created_at < ? "
            "AND (risk_level = 'high' OR requires_review = 1)",
            (user_id, start_iso, end_iso),
        ).fetchall()
    return rows_to_dicts(rows)


def _load_assessments(user_id: str, conn=None) -> list[dict]:
    with nullcontext(conn) if conn is not None else get_connection() as conn:
        rows = conn.execute(
            "SELECT id, worksheet_id, worksheet_title, total_score, raw_scale_json, scores_json, "
            "worksheet_version, scoring_version, created_at FROM assessment_results "
            "WHERE user_id = ? ORDER BY created_at DESC LIMIT 100",
            (user_id,),
        ).fetchall()
    return rows_to_dicts(rows)


def _cards(conn=None) -> dict[str, dict]:
    return {
        card["id"]: card
        for card in load_content_json("training_cards.json", conn=conn).get("cards", [])
        if card.get("id")
    }


def _scene_time(diaries: list[dict]) -> dict:
    if len(diaries) < SECTION_THRESHOLDS["scene_time"]["min_diaries"]:
        return {"available": False, "reason": "日记还不够 8 条"}
    buckets: dict[tuple[str, str], list[int]] = {}
    for item in diaries:
        intensity = item.get("parent_emotion_intensity")
        if intensity is None:
            continue
        key = (str(item.get("scene") or "其他"), _slot_for(item))
        buckets.setdefault(key, []).append(int(intensity))
    cells = [
        {
            "scene": scene,
            "slot": slot,
            "count": len(levels),
            "median_intensity": _clean(_median(levels)),
        }
        for (scene, slot), levels in sorted(buckets.items())
    ]
    return {"available": bool(cells), "cells": cells}


def _scene_words(diaries: list[dict]) -> dict:
    if len(diaries) < SECTION_THRESHOLDS["scene_words"]["min_diaries"]:
        return {"available": False, "reason": "日记还不够 8 条"}
    scenes: dict[str, dict] = {}
    for item in diaries:
        scene = str(item.get("scene") or "其他")
        bucket = scenes.setdefault(scene, {"counts": {}, "levels": []})
        for word in _split_emotions(item.get("parent_emotion")):
            bucket["counts"][word] = bucket["counts"].get(word, 0) + 1
        if item.get("parent_emotion_intensity") is not None:
            bucket["levels"].append(int(item["parent_emotion_intensity"]))
    items = []
    for scene, bucket in scenes.items():
        top = sorted(bucket["counts"].items(), key=lambda pair: (-pair[1], pair[0]))[:2]
        items.append(
            {
                "scene": scene,
                "top_emotions": [word for word, _count in top],
                "median_intensity": _clean(_median(bucket["levels"])) if bucket["levels"] else None,
            }
        )
    return {"available": bool(items), "items": items}


def _scene_cards(checkins: list[dict], diaries_by_id: dict[str, dict], cards: dict[str, dict]) -> dict:
    buckets: dict[tuple[str, str], list[int]] = {}
    for row in checkins:
        diary = diaries_by_id.get(str(row.get("diary_id") or ""))
        if not diary:
            continue
        before = row.get("before_thermometer_level")
        after = row.get("after_thermometer_level")
        if before is None or after is None:
            before = row.get("emotion_before")
            after = row.get("emotion_after")
        if before is None or after is None:
            continue
        key = (str(diary.get("scene") or "其他"), str(row.get("card_id")))
        buckets.setdefault(key, []).append(int(before) - int(after))
    items = []
    for (scene, card_id), drops in buckets.items():
        if len(drops) < SECTION_THRESHOLDS["scene_cards"]["min_practices_per_scene_card"]:
            continue
        card = cards.get(card_id, {})
        items.append(
            {
                "scene": scene,
                "card_id": card_id,
                "title": card.get("user_facing_title") or card.get("title") or card_id,
                "count": len(drops),
                "median_drop": _clean(_median(drops)),
            }
        )
    items.sort(key=lambda item: (-item["median_drop"], item["card_id"]))
    return {"available": bool(items), "items": items}


def _worksheet_compare(results: list[dict]) -> dict:
    by_worksheet: dict[str, list[dict]] = {}
    for item in results:
        by_worksheet.setdefault(str(item.get("worksheet_id")), []).append(item)
    incomparable_seen = False
    for worksheet_id, items in by_worksheet.items():
        ordered = sorted(items, key=lambda item: item.get("created_at") or "")
        if len(ordered) < SECTION_THRESHOLDS["worksheet_compare"]["min_results"]:
            continue
        earliest, latest = ordered[0], ordered[-1]
        earliest_at = _parse_moment(earliest.get("created_at"))
        latest_at = _parse_moment(latest.get("created_at"))
        if earliest_at is None or latest_at is None:
            continue
        days_apart = (latest_at.astimezone(BEIJING).date() - earliest_at.astimezone(BEIJING).date()).days
        if days_apart < SECTION_THRESHOLDS["worksheet_compare"]["min_days_apart"]:
            continue
        if not assessments_comparable(latest, earliest):
            incomparable_seen = True
            continue
        if earliest.get("total_score") is None or latest.get("total_score") is None:
            continue
        return {
            "available": True,
            "worksheet_id": worksheet_id,
            "worksheet_title": latest.get("worksheet_title") or worksheet_id,
            "earliest_score": earliest.get("total_score"),
            "latest_score": latest.get("total_score"),
            "score_delta": float(latest["total_score"]) - float(earliest["total_score"]),
            "earliest_at": earliest.get("created_at"),
            "latest_at": latest.get("created_at"),
            "days_apart": days_apart,
        }
    if incomparable_seen:
        return {
            "available": False,
            "reason": "同一份问卷的版本或量尺不同，本次不比较分数变化。",
        }
    return {"available": False, "reason": "同一份问卷还没有间隔 14 天的两次填写"}


def _vs_previous(current_levels: list[int], previous_levels: list[int]) -> dict:
    if len(previous_levels) < SECTION_THRESHOLDS["vs_previous"]["min_records_previous_window"]:
        return {"available": False, "reason": "前 30 天的记录还不够 8 条"}
    median_change = _median(current_levels) - _median(previous_levels)
    record_change = len(current_levels) - len(previous_levels)
    if abs(median_change) <= SMALL_CHANGE_POINTS:
        label = "变化不大"
    else:
        label = "上升" if median_change > 0 else "下降"
    return {
        "available": True,
        "median_change": _clean(median_change),
        "record_change": record_change,
        "label": label,
    }


def _own_words(diaries: list[dict]) -> dict:
    by_scene: dict[str, list[str]] = {}
    for item in diaries:
        text = str(item.get("raw_text") or item.get("event_description") or "").strip()
        if not text:
            continue
        by_scene.setdefault(str(item.get("scene") or "其他"), []).append(text)
    return {"available": bool(by_scene), "by_scene": by_scene}


def _support_first(user_id: str, start: date, end: date, conn=None) -> bool:
    start_iso, end_iso = _utc_bounds(start, end)
    with nullcontext(conn) if conn is not None else get_connection() as conn:
        profile_row = conn.execute(
            "SELECT id FROM student_profiles WHERE user_id = ? AND created_at >= ? AND created_at < ? "
            "AND (risk_level = 'high' OR requires_review = 1) LIMIT 1",
            (user_id, start_iso, end_iso),
        ).fetchone()
        if profile_row is not None:
            return True
        feedback_row = conn.execute(
            "SELECT id FROM feedback_results WHERE user_id = ? AND created_at >= ? AND created_at < ? "
            "AND risk_level = 'high' LIMIT 1",
            (user_id, start_iso, end_iso),
        ).fetchone()
        if feedback_row is not None:
            return True
        return has_high_risk_review(conn, user_id, start_iso, end_iso)


def _commerce_enabled() -> bool:
    return bool(has_app_context() and current_app.config.get("COMMERCE_ENABLED"))


def with_current_safety(user_id: str, snapshot: dict) -> dict:
    """Overlay current support guidance without modifying the saved snapshot."""
    end = _today()
    start, _ = _window(end)
    support_first = _support_first(user_id, start, end)
    sections = {key: value for key, value in snapshot.get("sections", {}).items() if key != "support"}
    if support_first:
        sections = {
            "support": {"available": True, "message": SUPPORT_MESSAGE, "url": SUPPORT_URL},
            **sections,
        }
    return {
        **snapshot,
        "safety": {**snapshot.get("safety", {}), "show_support_first": support_first},
        "sections": sections,
        "plan_seed": {"card_ids": []} if support_first else snapshot.get("plan_seed", {"card_ids": []}),
    }


def build_deep_report(user_id: str, end_date: str | None = None, conn=None) -> dict:
    """返回开发框架第 6.3 节的快照结构。end_date 只给测试用（YYYY-MM-DD）。"""
    end = date.fromisoformat(end_date) if end_date else _today()
    start, _ = _window(end)
    previous_start = start - timedelta(days=WINDOW_DAYS)
    previous_end = start - timedelta(days=1)

    with nullcontext(conn) if conn is not None else get_connection() as conn:
        diaries = _load_diaries(user_id, start, end, conn=conn)
        previous_diaries = _load_previous_diaries(user_id, previous_start, previous_end, conn=conn)
        checkins = _load_checkins(user_id, start, end, conn=conn)
        assessments = _load_assessments(user_id, conn=conn)
        cards = _cards(conn=conn)
        support_first = _support_first(user_id, start, end, conn=conn)
    diaries_by_id = {item["id"]: item for item in diaries if item.get("id")}
    current_levels = [
        int(item["parent_emotion_intensity"])
        for item in diaries
        if item.get("parent_emotion_intensity") is not None
    ]
    previous_levels = [
        int(item["parent_emotion_intensity"])
        for item in previous_diaries
        if item.get("parent_emotion_intensity") is not None
    ]

    scene_cards = _scene_cards(checkins, diaries_by_id, cards)
    sections = {}
    if support_first:
        sections["support"] = {
            "available": True,
            "message": SUPPORT_MESSAGE,
            "url": SUPPORT_URL,
        }
    sections["scene_time"] = _scene_time(diaries)
    sections["scene_words"] = _scene_words(diaries)
    sections["scene_cards"] = scene_cards
    sections["worksheet_compare"] = _worksheet_compare(assessments)
    sections["vs_previous"] = _vs_previous(current_levels, previous_levels)
    sections["own_words"] = _own_words(diaries)

    plan_seed = [item["card_id"] for item in scene_cards.get("items", [])[:2]]
    return {
        "report_version": REPORT_VERSION,
        "window": {"start": start.isoformat(), "end": end.isoformat(), "tz": TIMEZONE},
        "eligibility": {"records": len(diaries), "threshold": MIN_RECORDS_TO_SELL},
        "safety": {"show_support_first": support_first},
        "sections": sections,
        "plan_seed": {"card_ids": plan_seed},
    }


def build_preview(user_id: str) -> dict:
    """返回 {"eligible", "record_count", "threshold", "sections_available": [...], "entitled", "commerce_enabled"}。"""
    end = _today()
    start, _ = _window(end)
    diaries = _load_diaries(user_id, start, end)
    checkins = _load_checkins(user_id, start, end)
    previous = _load_previous_diaries(user_id, start - timedelta(days=WINDOW_DAYS), start - timedelta(days=1))
    assessments = _load_assessments(user_id)
    cards = _cards()
    diaries_by_id = {item["id"]: item for item in diaries if item.get("id")}

    sections_available = []
    if len(diaries) >= SECTION_THRESHOLDS["scene_time"]["min_diaries"]:
        sections_available.append("scene_time")
    if len(diaries) >= SECTION_THRESHOLDS["scene_words"]["min_diaries"]:
        sections_available.append("scene_words")
    if _scene_cards(checkins, diaries_by_id, cards)["available"]:
        sections_available.append("scene_cards")
    if _worksheet_compare(assessments)["available"]:
        sections_available.append("worksheet_compare")
    if len(previous) >= SECTION_THRESHOLDS["vs_previous"]["min_records_previous_window"]:
        sections_available.append("vs_previous")

    entitled = False
    try:
        from services.commerce_service import has_entitlement

        entitled = has_entitlement(user_id, "deep_report")
    except Exception:
        entitled = False

    from services.unified_risk_engine import get_user_safety_state

    suppression = get_user_safety_state(user_id)["commerce_suppression"]
    show_support_first = _support_first(user_id, start, end)
    commerce_enabled = False if (suppression.get("suppressed") or show_support_first) else _commerce_enabled()
    return {
        "eligible": len(diaries) >= MIN_RECORDS_TO_SELL,
        "record_count": len(diaries),
        "threshold": MIN_RECORDS_TO_SELL,
        "sections_available": sections_available,
        "entitled": entitled,
        "commerce_enabled": commerce_enabled,
        "commerce_suppression": suppression,
        "show_support_first": show_support_first,
    }


def _is_integrity_error(exc: Exception) -> bool:
    return isinstance(exc, sqlite3.IntegrityError) or exc.__class__.__name__ == "IntegrityError"


def generate_or_get_today(user_id: str) -> dict:
    """当天已有快照就直接返回；没有就调用 build_deep_report 生成，存进 records。"""
    today = _today()
    today_key = today.isoformat()
    record_id = f"deep_report:{user_id}:{today_key}"
    with get_connection() as conn:
        existing = conn.execute(
            "SELECT data_json FROM records WHERE user_id = ? AND module_type = ? AND source_id = ? "
            "ORDER BY created_at DESC LIMIT 1",
            (user_id, RECORD_MODULE_TYPE, today_key),
        ).fetchone()
        if existing is not None:
            return json_loads(existing["data_json"], {}) or {}

        snapshot = build_deep_report(user_id, today_key, conn=conn)
        timestamp = now_iso()
        try:
            conn.execute(
                """
                INSERT INTO records (id, user_id, module_type, source_id, data_json, created_at, updated_at, export_allowed)
                VALUES (?, ?, ?, ?, ?, ?, ?, 0)
                """,
                (
                    record_id,
                    user_id,
                    RECORD_MODULE_TYPE,
                    today_key,
                    json.dumps(snapshot, ensure_ascii=False),
                    timestamp,
                    timestamp,
                ),
            )
            write_audit_log(
                conn,
                "deep_report_generated",
                user_id,
                "deep_report",
                record_id,
                {
                    "window_start": snapshot["window"]["start"],
                    "window_end": snapshot["window"]["end"],
                    "record_count": snapshot["eligibility"]["records"],
                },
            )
            conn.commit()
        except Exception as exc:
            if not _is_integrity_error(exc):
                raise
            conn.rollback()
            reread = conn.execute(
                "SELECT data_json FROM records WHERE id = ? OR (user_id = ? AND module_type = ? AND source_id = ?) "
                "ORDER BY created_at DESC LIMIT 1",
                (record_id, user_id, RECORD_MODULE_TYPE, today_key),
            ).fetchone()
            if reread is not None:
                return json_loads(reread["data_json"], {}) or {}
            raise
    return snapshot


def get_latest(user_id: str) -> dict | None:
    with get_connection() as conn:
        row = conn.execute(
            "SELECT data_json FROM records WHERE user_id = ? AND module_type = ? "
            "ORDER BY created_at DESC LIMIT 1",
            (user_id, RECORD_MODULE_TYPE),
        ).fetchone()
    if row is None:
        return None
    return json_loads(row["data_json"], {}) or None
