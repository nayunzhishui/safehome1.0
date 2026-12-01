# Author: Antigravity | Date: 2026-12-01 | Tool created by Antigravity
"""B4 深度报告《个人养育压力模式图谱》。

核心设计（BE-19 / DEF-15 / DEF-16）：
- 门槛：3 次有效记录点亮初版预览（initial_preview），7 次升级深化版（deepened）；
- 单连接复用：build_preview / build_deep_report / generate_or_get_today / POST 接口全链路复用同一连接，
  全量日期条件 SQL 下推，严禁无日期过滤的 LIMIT 500 截断；
- 4 模块结构化 pattern_map + CL-01~CL-07 → LF-A~LF-E 透明权重映射（场景簇频次 × 紧绷分 / 10），
  严禁合并不同量尺为单一临床总分，严禁使用临床诊断词；
- 已购历史快照绑定 unlocked_by_order_id 与 permanently_readable=True，即使权益期满仍永久可读。
"""

from __future__ import annotations

import json
import re
import sqlite3
import threading
import time as monotonic_time
from contextlib import nullcontext
from datetime import date, datetime, time, timedelta, timezone
from zoneinfo import ZoneInfo

from flask import current_app, has_app_context

from database import (
    get_connection,
    json_loads,
    load_content_json,
    now_iso,
    rows_to_dicts,
    write_audit_log,
)
from services.progress_summary_service import assessments_comparable
from services.field_crypto_service import decrypt_diary_fields
from services.risk_review_service import has_high_risk_review


REPORT_VERSION = "deep-v2"
RECORD_MODULE_TYPE = "deep_report"
WINDOW_DAYS = 30
TIMEZONE = "Asia/Shanghai"
INITIAL_PREVIEW_THRESHOLD = 3
DEEPENED_THRESHOLD = 7
MIN_RECORDS_TO_SELL = INITIAL_PREVIEW_THRESHOLD
SMALL_CHANGE_POINTS = 1
PREVIEW_CACHE_TTL_SECONDS = 30.0

SECTION_THRESHOLDS = {
    "scene_time": {"min_diaries": INITIAL_PREVIEW_THRESHOLD},
    "scene_words": {"min_diaries": INITIAL_PREVIEW_THRESHOLD},
    "scene_cards": {"min_practices_per_scene_card": 3},
    "worksheet_compare": {"min_results": 2, "min_days_apart": 14},
    "vs_previous": {"min_records_previous_window": INITIAL_PREVIEW_THRESHOLD},
}

# (key, 开始小时, 结束小时)；late_night 跨零点
TIME_SLOTS = (
    ("morning", 6, 9),
    ("daytime", 9, 17),
    ("evening", 17, 20),
    ("night", 20, 23),
    ("late_night", 23, 6),
)
SLOT_LABELS = {
    "morning": "清晨（06:00-09:00）",
    "daytime": "白天（09:00-17:00）",
    "evening": "傍晚（17:00-20:00）",
    "night": "晚间（20:00-23:00）",
    "late_night": "深夜（23:00-06:00）",
}

# CL-01 ~ CL-07 日常养育压力场景簇（非诊断分类）
SCENE_CLUSTERS = {
    "CL-01": {
        "label": "作业与学业拖延",
        "keywords": ("作业", "写字", "学习", "拖延", "磨蹭", "考试", "成绩", "复习", "背书"),
    },
    "CL-02": {
        "label": "作息、睡前与起床拉扯",
        "keywords": ("睡前", "睡觉", "起床", "早晨", "出门", "迟到", "刷牙", "吃饭", "作息"),
    },
    "CL-03": {
        "label": "电子屏幕与规则边界",
        "keywords": ("手机", "平板", "屏幕", "游戏", "电视", "规则", "不听话", "顶嘴", "约定"),
    },
    "CL-04": {
        "label": "完美标准与自我苛责",
        "keywords": ("完美", "标准", "搞砸", "自责", "内疚", "愧疚", "不够好", "没做好", "失职", "焦虑"),
    },
    "CL-05": {
        "label": "比较眼光与外界评价",
        "keywords": ("比较", "别人家", "老师", "家长群", "丢脸", "面子", "眼光", "评价", "催促"),
    },
    "CL-06": {
        "label": "分工失衡与孤立耗竭",
        "keywords": ("分工", "没人帮", "孤立", "累", "疲惫", "耗竭", "家务", "伴侣", "长辈", "独自"),
    },
    "CL-07": {
        "label": "发火后的懊悔与破裂修复",
        "keywords": ("发火", "吼", "崩溃", "失控", "后悔", "懊悔", "修复", "冷战", "冲突", "哭闹", "着急"),
    },
}

# LF-A ~ LF-E 5 维非诊断结构（严禁合并单一临床总分）
LATENT_FACTORS = {
    "LF-A": {
        "label": "养育完美主义自我苛责",
        "week1_step": "选 1 个低后果生活小细节（如桌面整齐度或非关键练习字迹），刻意留出 10% 不完美空间，观察自己紧绷感如何自然回落。",
        "card_ids": ["pp_error_three_layers", "pp_grid_checkin"],
    },
    "LF-B": {
        "label": "亲子控制施压",
        "week1_step": "在高频拉扯时段开口前先停 3 秒，把一句催促改成“先给 2 个有限选择，把节奏还给孩子一小步”。",
        "card_ids": ["three_second_pause", "boundary_choice_card"],
    },
    "LF-C": {
        "label": "社会评价与比较羞耻",
        "week1_step": "刷到同龄对比或群消息感到心里一紧时，先做 30 秒身体落地，用一句“我们只按自家节奏走”切回当下。",
        "card_ids": ["body_grounding_30s", "self_compassion_pause"],
    },
    "LF-D": {
        "label": "分工孤立与资源耗竭",
        "week1_step": "把本周最耗神的一件重复琐事拆出 10 分钟可外包或可降标的部分，先替自己腾出一段不被打断的喘息空隙。",
        "card_ids": ["energy_mini_reset", "three_second_pause"],
    },
    "LF-E": {
        "label": "情绪失控后的破裂修复",
        "week1_step": "如果还是忍不住提高了音量，等双方都降温后用 2 句话做低压力修复：“刚才妈妈太急了，不是怪你，我们重新来一次。”",
        "card_ids": ["after_conflict_repair", "three_second_pause"],
    },
}

# 透明权重矩阵：CL-01~CL-07 -> LF-A~LF-E（每行和为 1.0）
CLUSTER_TO_FACTOR_WEIGHTS = {
    "CL-01": {"LF-A": 0.3, "LF-B": 0.5, "LF-C": 0.2},
    "CL-02": {"LF-B": 0.5, "LF-D": 0.3, "LF-E": 0.2},
    "CL-03": {"LF-B": 0.6, "LF-D": 0.2, "LF-E": 0.2},
    "CL-04": {"LF-A": 0.7, "LF-C": 0.2, "LF-E": 0.1},
    "CL-05": {"LF-A": 0.2, "LF-C": 0.7, "LF-E": 0.1},
    "CL-06": {"LF-D": 0.8, "LF-E": 0.2},
    "CL-07": {"LF-E": 0.8, "LF-A": 0.2},
}

SUPPORT_MESSAGE = (
    "这份记录里有需要优先照顾自己的信号。先联系身边可信赖的人、当地紧急服务或线下专业机构；"
    "报告的其他部分可以以后再看。"
)
SUPPORT_URL = "/pages/emergency-guide/index"
PATTERN_BOUNDARY_NOTICE = (
    "本图谱基于你近 30 天的日常记录按透明权重生成，用于觉察养育消耗时段与微调练习方向，"
    "不合并不同量尺为单一总分，不划分父母类型，不构成心理评估结论。"
)

BEIJING = ZoneInfo(TIMEZONE)

_PREVIEW_CACHE_LOCK = threading.RLock()
_PREVIEW_CACHE: dict[str, tuple[float, tuple, dict]] = {}


def clear_preview_cache() -> None:
    """清空进程内预览短缓存（供测试与变更后主动失效）。"""
    with _PREVIEW_CACHE_LOCK:
        _PREVIEW_CACHE.clear()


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


def _median(values: list[int | float]) -> float:
    ordered = sorted(values)
    middle = len(ordered) // 2
    if len(ordered) % 2:
        return float(ordered[middle])
    return (ordered[middle - 1] + ordered[middle]) / 2


def _clean(value: float):
    rounded = round(float(value), 1)
    return int(rounded) if float(rounded).is_integer() else rounded


def _slot_for_moment(moment: datetime) -> str:
    hour = moment.astimezone(BEIJING).hour
    for key, start, end in TIME_SLOTS:
        if start < end and start <= hour < end:
            return key
        if start > end and (hour >= start or hour < end):
            return key
    return "daytime"


def _slot_for(item: dict) -> str:
    return _slot_for_moment(_event_moment(item))


def _split_emotions(value) -> list[str]:
    words = []
    for part in re.split(r"[、,，]", str(value or "")):
        word = re.sub(r"（[^）]*）\s*$", "", part.strip())
        if word:
            words.append(word)
    return words


def _unlock_stage(record_count: int) -> str:
    if record_count >= DEEPENED_THRESHOLD:
        return "deepened"
    if record_count >= INITIAL_PREVIEW_THRESHOLD:
        return "initial_preview"
    return "locked"


def _classify_cluster(scene: str, emotion_text: str = "", raw_text: str = "") -> str:
    haystack = f"{scene} {emotion_text} {raw_text}"
    for code, spec in SCENE_CLUSTERS.items():
        if any(keyword in haystack for keyword in spec["keywords"]):
            return code
    return "CL-04"


def _load_diaries(user_id: str, start: date, end: date, conn=None) -> list[dict]:
    """SQL 日期范围下推（带 ±1 天时区缓冲 + 北京日期精确过滤），彻底取消 LIMIT 500 截断。"""
    sql_start_iso, sql_end_iso = _utc_bounds(start - timedelta(days=1), end + timedelta(days=1))
    with nullcontext(conn) if conn is not None else get_connection() as active_conn:
        rows = active_conn.execute(
            """
            SELECT id, scene, event_time, parent_emotion, parent_emotion_intensity,
                   raw_text, event_description, created_at
            FROM emotion_diaries
            WHERE user_id = ? AND created_at >= ? AND created_at < ?
            ORDER BY created_at DESC
            """,
            (user_id, sql_start_iso, sql_end_iso),
        ).fetchall()
    return [decrypt_diary_fields(item) for item in rows_to_dicts(rows) if start <= _event_date(item) <= end]


def _load_previous_diaries(user_id: str, start: date, end: date, conn=None) -> list[dict]:
    return _load_diaries(user_id, start, end, conn=conn)


def _load_thermometers(user_id: str, start: date, end: date, conn=None) -> list[dict]:
    sql_start_iso, sql_end_iso = _utc_bounds(start - timedelta(days=1), end + timedelta(days=1))
    with nullcontext(conn) if conn is not None else get_connection() as active_conn:
        rows = active_conn.execute(
            """
            SELECT id, intensity_level, emotion_label, brief_text, created_at
            FROM emotion_thermometer
            WHERE user_id = ? AND created_at >= ? AND created_at < ?
            ORDER BY created_at DESC
            """,
            (user_id, sql_start_iso, sql_end_iso),
        ).fetchall()
    return [item for item in rows_to_dicts(rows) if start <= _event_date(item) <= end]


def _load_triage_records(user_id: str, start: date, end: date, conn=None) -> list[dict]:
    start_iso, end_iso = _utc_bounds(start, end)
    with nullcontext(conn) if conn is not None else get_connection() as active_conn:
        rows = active_conn.execute(
            """
            SELECT id, module_type, source_id, data_json, created_at
            FROM records
            WHERE user_id = ? AND module_type IN ('perfectionism_grid', 'triage', 'home_triage')
              AND created_at >= ? AND created_at < ?
            ORDER BY created_at DESC
            """,
            (user_id, start_iso, end_iso),
        ).fetchall()
    return rows_to_dicts(rows)


def _load_checkins(user_id: str, start: date, end: date, conn=None) -> list[dict]:
    start_iso, end_iso = _utc_bounds(start, end)
    with nullcontext(conn) if conn is not None else get_connection() as active_conn:
        rows = active_conn.execute(
            """
            SELECT c.card_id, c.diary_id, c.before_thermometer_id, c.after_thermometer_id,
                   c.emotion_before, c.emotion_after, c.created_at,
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


def _load_assessments(user_id: str, conn=None) -> list[dict]:
    with nullcontext(conn) if conn is not None else get_connection() as active_conn:
        rows = active_conn.execute(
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


def _build_effective_records(
    diaries: list[dict],
    thermometers: list[dict],
    triage_records: list[dict],
    checkins: list[dict],
) -> list[dict]:
    """合并日记、独立温度计与分诊/九宫格记录并去重，作为 3/7 次门槛与图谱基础记录集。"""
    records: list[dict] = []
    # 已绑定在关联日记打卡中的温度计记录不再重复计次
    linked_thermometer_ids = set()
    for row in checkins:
        if row.get("diary_id"):
            if row.get("before_thermometer_id"):
                linked_thermometer_ids.add(str(row["before_thermometer_id"]))
            if row.get("after_thermometer_id"):
                linked_thermometer_ids.add(str(row["after_thermometer_id"]))

    seen_keys: set[tuple] = set()
    for item in diaries:
        rec_id = str(item.get("id") or "")
        dedup_key = ("diary", rec_id) if rec_id else ("diary", item.get("created_at"), item.get("scene"))
        if dedup_key in seen_keys:
            continue
        seen_keys.add(dedup_key)
        scene = str(item.get("scene") or "日常养育")
        emotion_text = str(item.get("parent_emotion") or "")
        raw_text = str(item.get("raw_text") or item.get("event_description") or "").strip()
        intensity = item.get("parent_emotion_intensity")
        moment = _event_moment(item)
        records.append(
            {
                "id": rec_id,
                "source_kind": "diary",
                "scene": scene,
                "intensity": int(intensity) if intensity is not None else 5,
                "has_intensity": intensity is not None,
                "emotions": _split_emotions(emotion_text),
                "emotion_text": emotion_text,
                "raw_text": raw_text,
                "slot": _slot_for_moment(moment),
                "cluster_id": _classify_cluster(scene, emotion_text, raw_text),
            }
        )

    for item in thermometers:
        rec_id = str(item.get("id") or "")
        if rec_id and rec_id in linked_thermometer_ids:
            continue
        dedup_key = ("thermometer", rec_id) if rec_id else ("thermometer", item.get("created_at"), item.get("intensity_level"))
        if dedup_key in seen_keys:
            continue
        seen_keys.add(dedup_key)
        emotion_label = str(item.get("emotion_label") or "").strip()
        brief_text = str(item.get("brief_text") or "").strip()
        scene = emotion_label or "情绪温度计记录"
        intensity = item.get("intensity_level")
        moment = _event_moment(item)
        records.append(
            {
                "id": rec_id,
                "source_kind": "thermometer",
                "scene": scene,
                "intensity": int(intensity) if intensity is not None else 5,
                "has_intensity": intensity is not None,
                "emotions": _split_emotions(emotion_label),
                "emotion_text": emotion_label,
                "raw_text": brief_text,
                "slot": _slot_for_moment(moment),
                "cluster_id": _classify_cluster(scene, emotion_label, brief_text),
            }
        )

    for item in triage_records:
        rec_id = str(item.get("id") or "")
        dedup_key = ("triage", rec_id) if rec_id else ("triage", item.get("created_at"), item.get("module_type"))
        if dedup_key in seen_keys:
            continue
        seen_keys.add(dedup_key)
        data = json_loads(item.get("data_json"), {}) or {}
        scene = str(data.get("scene") or ("养育完美标准自检" if item.get("module_type") == "perfectionism_grid" else "首页分诊记录"))
        intensity_val = data.get("intensity") or data.get("temperature")
        intensity = int(intensity_val) if isinstance(intensity_val, (int, float)) else 5
        moment = _event_moment(item)
        records.append(
            {
                "id": rec_id,
                "source_kind": str(item.get("module_type") or "triage"),
                "scene": scene,
                "intensity": max(1, min(10, intensity)),
                "has_intensity": True,
                "emotions": _split_emotions(data.get("emotion") or ""),
                "emotion_text": str(data.get("emotion") or ""),
                "raw_text": "",
                "slot": _slot_for_moment(moment),
                "cluster_id": _classify_cluster(scene, str(data.get("emotion") or ""), ""),
            }
        )

    return records


def _scene_time(effective_records: list[dict]) -> dict:
    if len(effective_records) < SECTION_THRESHOLDS["scene_time"]["min_diaries"]:
        return {"available": False, "reason": f"有效记录还不够 {INITIAL_PREVIEW_THRESHOLD} 条"}
    buckets: dict[tuple[str, str], list[int]] = {}
    for item in effective_records:
        if not item.get("has_intensity"):
            continue
        key = (str(item.get("scene") or "其他"), str(item.get("slot") or "daytime"))
        buckets.setdefault(key, []).append(int(item["intensity"]))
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


def _scene_words(effective_records: list[dict]) -> dict:
    if len(effective_records) < SECTION_THRESHOLDS["scene_words"]["min_diaries"]:
        return {"available": False, "reason": f"有效记录还不够 {INITIAL_PREVIEW_THRESHOLD} 条"}
    scenes: dict[str, dict] = {}
    for item in effective_records:
        scene = str(item.get("scene") or "其他")
        bucket = scenes.setdefault(scene, {"counts": {}, "levels": []})
        for word in item.get("emotions") or []:
            bucket["counts"][word] = bucket["counts"].get(word, 0) + 1
        if item.get("has_intensity"):
            bucket["levels"].append(int(item["intensity"]))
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


def _top_cooling_cards(checkins: list[dict], cards: dict[str, dict]) -> list[dict]:
    """按全部已完成打卡统计实测降温最显著的前 2 张卡（中位降温，非临床宣称）。"""
    by_card: dict[str, list[int]] = {}
    for row in checkins:
        before = row.get("before_thermometer_level")
        after = row.get("after_thermometer_level")
        if before is None or after is None:
            before = row.get("emotion_before")
            after = row.get("emotion_after")
        if before is None or after is None:
            continue
        card_id = str(row.get("card_id") or "").strip()
        if not card_id:
            continue
        by_card.setdefault(card_id, []).append(int(before) - int(after))
    ranked = []
    for card_id, drops in by_card.items():
        card = cards.get(card_id, {})
        med = _clean(_median(drops))
        ranked.append(
            {
                "card_id": card_id,
                "title": card.get("user_facing_title") or card.get("title") or card_id,
                "practice_count": len(drops),
                "median_drop": med,
                "summary": f"练完中位降温 {med} 分（共 {len(drops)} 次）" if med > 0 else f"已完成 {len(drops)} 次稳态练习",
            }
        )
    ranked.sort(key=lambda item: (-item["median_drop"], -item["practice_count"], item["card_id"]))
    return ranked[:2]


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
    min_prev = SECTION_THRESHOLDS["vs_previous"]["min_records_previous_window"]
    if len(previous_levels) < min_prev or not current_levels:
        return {"available": False, "reason": f"前 30 天的记录还不够 {min_prev} 条"}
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


def _build_pattern_map(
    effective_records: list[dict],
    checkins: list[dict],
    cards: dict[str, dict],
    unlock_stage: str,
) -> dict:
    """构建 4 模块结构化《个人养育压力模式图谱》与 CL-01~CL-07 -> LF-A~LF-E 透明权重映射。"""
    # 1. 高频耗电时空 Top 2
    window_buckets: dict[tuple[str, str, str], list[int]] = {}
    cluster_loads: dict[str, float] = {code: 0.0 for code in SCENE_CLUSTERS}
    cluster_counts: dict[str, int] = {code: 0 for code in SCENE_CLUSTERS}

    for rec in effective_records:
        tension = max(1, min(10, int(rec.get("intensity") or 5)))
        cluster_id = str(rec.get("cluster_id") or "CL-04")
        slot = str(rec.get("slot") or "daytime")
        scene = str(rec.get("scene") or SCENE_CLUSTERS[cluster_id]["label"])
        window_buckets.setdefault((scene, slot, cluster_id), []).append(tension)
        # 透明权重核心：场景簇频次 × (紧绷分 / 10)
        cluster_loads[cluster_id] += tension / 10.0
        cluster_counts[cluster_id] += 1

    ranked_windows = []
    for (scene, slot, cluster_id), tensions in window_buckets.items():
        drain_score = round(sum(t / 10.0 for t in tensions), 2)
        ranked_windows.append(
            {
                "scene": scene,
                "slot": slot,
                "slot_label": SLOT_LABELS.get(slot, slot),
                "cluster_id": cluster_id,
                "cluster_label": SCENE_CLUSTERS[cluster_id]["label"],
                "count": len(tensions),
                "median_intensity": _clean(_median(tensions)),
                "drain_score": drain_score,
            }
        )
    ranked_windows.sort(key=lambda item: (-item["drain_score"], -item["count"], item["scene"], item["slot"]))
    top_drain_windows = ranked_windows[:2]

    # 2. 5 维非诊断结构 LF-A ~ LF-E（按透明权重映射，严禁合并单一临床总分）
    factor_loads: dict[str, float] = {code: 0.0 for code in LATENT_FACTORS}
    factor_sources: dict[str, list[str]] = {code: [] for code in LATENT_FACTORS}
    for cluster_id, load_val in cluster_loads.items():
        if load_val <= 0:
            continue
        for factor_code, weight in CLUSTER_TO_FACTOR_WEIGHTS[cluster_id].items():
            factor_loads[factor_code] += load_val * weight
            if cluster_id not in factor_sources[factor_code]:
                factor_sources[factor_code].append(cluster_id)

    total_factor_load = sum(factor_loads.values())
    five_factor_profile = []
    for factor_code, spec in LATENT_FACTORS.items():
        load_index = round(factor_loads[factor_code], 2)
        share = round(load_index / total_factor_load, 3) if total_factor_load > 0 else 0.0
        five_factor_profile.append(
            {
                "code": factor_code,
                "label": spec["label"],
                "load_index": load_index,
                "relative_share": share,
                "contributing_clusters": sorted(factor_sources[factor_code]),
                "non_diagnostic": True,
            }
        )

    # 3. 实测降温最有效 2 张卡与已做对的保护力量
    top_cards = _top_cooling_cards(checkins, cards)
    strengths = []
    if effective_records:
        strengths.append(f"近 30 天你留下了 {len(effective_records)} 次真实记录，愿意在紧绷时刻停下来觉察自己本身就是保护力量。")
    if checkins:
        strengths.append(f"你已完成 {len(checkins)} 次微练习，说明在压力来袭时你已经开始练习先稳住自己。")
    if not strengths:
        strengths.append("愿意打开图谱看看自己的节奏，已经是松动消耗循环的第一步。")

    # 4. 未来 2 周极轻微调路线
    primary_factor = max(five_factor_profile, key=lambda item: (item["load_index"], -list(LATENT_FACTORS).index(item["code"])))
    primary_code = primary_factor["code"] if primary_factor["load_index"] > 0 else "LF-A"
    primary_spec = LATENT_FACTORS[primary_code]
    two_week_micro_route = {
        "stage": unlock_stage,
        "week_1": {
            "focus_factor_code": primary_code,
            "focus_factor_label": primary_spec["label"],
            "micro_action": primary_spec["week1_step"],
            "suggested_card_ids": list(primary_spec["card_ids"]),
        },
        "week_2": {
            "focus_factor_code": "LF-E",
            "focus_factor_label": LATENT_FACTORS["LF-E"]["label"],
            "micro_action": (
                "把第 1 周最顺手的那 1 个小动作放进高频时段前 3 分钟；若仍有摩擦，允许自己事后用 2 句话做低压力修复，不需要零犯错。"
            ),
            "suggested_card_ids": [item["card_id"] for item in top_cards] or list(LATENT_FACTORS["LF-E"]["card_ids"]),
        },
        "note": "每次只松动 1 个低后果日常细节，保留用心，先稳住自己再回应孩子。",
    }

    return {
        "title": "个人养育压力模式图谱",
        "unlock_stage": unlock_stage,
        "top_drain_windows": top_drain_windows,
        "five_factor_profile": five_factor_profile,
        "protective_strengths": {
            "top_cooling_cards": top_cards,
            "already_doing_well": strengths,
        },
        "two_week_micro_route": two_week_micro_route,
        "mapping_transparency": {
            "formula": "场景簇频次 × (紧绷分 / 10)",
            "has_combined_total_score": False,
            "non_diagnostic": True,
            "cluster_counts": {k: v for k, v in cluster_counts.items() if v > 0},
            "boundary_notice": PATTERN_BOUNDARY_NOTICE,
        },
    }


def _support_first(user_id: str, start: date, end: date, conn=None) -> bool:
    start_iso, end_iso = _utc_bounds(start, end)
    with nullcontext(conn) if conn is not None else get_connection() as active_conn:
        profile_row = active_conn.execute(
            "SELECT id FROM student_profiles WHERE user_id = ? AND created_at >= ? AND created_at < ? "
            "AND (risk_level = 'high' OR requires_review = 1) LIMIT 1",
            (user_id, start_iso, end_iso),
        ).fetchone()
        if profile_row is not None:
            return True
        feedback_row = active_conn.execute(
            "SELECT id FROM feedback_results WHERE user_id = ? AND created_at >= ? AND created_at < ? "
            "AND risk_level = 'high' LIMIT 1",
            (user_id, start_iso, end_iso),
        ).fetchone()
        if feedback_row is not None:
            return True
        return has_high_risk_review(active_conn, user_id, start_iso, end_iso)


def _commerce_enabled() -> bool:
    return bool(has_app_context() and current_app.config.get("COMMERCE_ENABLED"))


def _active_deep_report_entitlement(conn, user_id: str) -> dict | None:
    try:
        row = conn.execute(
            "SELECT id, source_order_id, ends_at, status FROM entitlements "
            "WHERE user_id = ? AND entitlement_type = 'deep_report' AND status = 'active' "
            "AND (ends_at IS NULL OR ends_at >= ?) ORDER BY created_at DESC LIMIT 1",
            (user_id, now_iso()),
        ).fetchone()
    except Exception:
        return None
    return dict(row) if row is not None else None


def _snapshot_permanently_readable(conn, user_id: str, snapshot: dict) -> bool:
    """已买断/凭有效权益解锁过的历史快照，即使后续权益过期（ends_at < now）仍永久可读；
    但若对应订单已退款或权益被撤销（status = 'revoked'），则停止放行。
    """
    if not isinstance(snapshot, dict):
        return False
    unlocked_order_id = str(snapshot.get("unlocked_by_order_id") or "").strip()
    unlocked_ent_id = str(snapshot.get("unlocked_by_entitlement_id") or "").strip()
    is_marked = bool(snapshot.get("permanently_readable")) or bool(unlocked_order_id)
    if not is_marked:
        return False

    if unlocked_ent_id:
        ent_row = conn.execute(
            "SELECT status FROM entitlements WHERE id = ? AND user_id = ? LIMIT 1",
            (unlocked_ent_id, user_id),
        ).fetchone()
        if ent_row is not None and str(ent_row["status"] or "") == "revoked":
            return False

    if unlocked_order_id:
        order_row = conn.execute(
            "SELECT status FROM orders WHERE id = ? AND user_id = ? LIMIT 1",
            (unlocked_order_id, user_id),
        ).fetchone()
        if order_row is not None and str(order_row["status"] or "") == "refunded":
            return False
        revoked_row = conn.execute(
            "SELECT status FROM entitlements WHERE source_order_id = ? AND user_id = ? "
            "AND entitlement_type = 'deep_report' ORDER BY created_at DESC LIMIT 1",
            (unlocked_order_id, user_id),
        ).fetchone()
        if revoked_row is not None and str(revoked_row["status"] or "") == "revoked":
            return False

    return True


def _load_window_bundle(
    conn,
    user_id: str,
    end: date,
    *,
    include_entitlement: bool = False,
    include_safety_state: bool = False,
) -> dict:
    """在单一数据库连接上一次性装载窗口内全部所需记录，杜绝多次开连接与重复扫表。"""
    start, _ = _window(end)
    previous_start = start - timedelta(days=WINDOW_DAYS)
    previous_end = start - timedelta(days=1)

    # 一次 SQL 读取当前 + 前一窗口全部日记（按日期下推，无 LIMIT 500 截断）
    combined_start_iso, combined_end_iso = _utc_bounds(
        previous_start - timedelta(days=1),
        end + timedelta(days=1),
    )
    diary_rows = conn.execute(
        """
        SELECT id, scene, event_time, parent_emotion, parent_emotion_intensity,
               raw_text, event_description, created_at
        FROM emotion_diaries
        WHERE user_id = ? AND created_at >= ? AND created_at < ?
        ORDER BY created_at DESC
        """,
        (user_id, combined_start_iso, combined_end_iso),
    ).fetchall()
    diaries: list[dict] = []
    previous_diaries: list[dict] = []
    for item in map(decrypt_diary_fields, diary_rows):
        d = _event_date(item)
        if start <= d <= end:
            diaries.append(item)
        elif previous_start <= d <= previous_end:
            previous_diaries.append(item)

    thermometers = _load_thermometers(user_id, start, end, conn=conn)
    triage_records = _load_triage_records(user_id, start, end, conn=conn)
    checkins = _load_checkins(user_id, start, end, conn=conn)
    assessments = _load_assessments(user_id, conn=conn)
    cards = _cards(conn=conn)
    support_first = _support_first(user_id, start, end, conn=conn)
    effective_records = _build_effective_records(diaries, thermometers, triage_records, checkins)

    active_entitlement = _active_deep_report_entitlement(conn, user_id) if include_entitlement else None
    suppression = {"suppressed": False, "scope": "none", "until_iso": None}
    if include_safety_state:
        from services.unified_risk_engine import get_user_safety_state

        suppression = get_user_safety_state(user_id, conn=conn)["commerce_suppression"]

    return {
        "start": start,
        "end": end,
        "diaries": diaries,
        "previous_diaries": previous_diaries,
        "thermometers": thermometers,
        "triage_records": triage_records,
        "effective_records": effective_records,
        "checkins": checkins,
        "assessments": assessments,
        "cards": cards,
        "support_first": support_first,
        "active_entitlement": active_entitlement,
        "suppression": suppression,
    }


def _preview_from_bundle(bundle: dict, *, commerce_enabled_flag: bool) -> dict:
    effective_records = bundle["effective_records"]
    diaries = bundle["diaries"]
    previous = bundle["previous_diaries"]
    checkins = bundle["checkins"]
    assessments = bundle["assessments"]
    cards = bundle["cards"]
    diaries_by_id = {item["id"]: item for item in diaries if item.get("id")}

    progress = effective_record_progress(None, effective_records=effective_records)
    record_count = progress["record_count"]
    stage = progress["unlock_stage"]
    sections_available = []
    if record_count >= SECTION_THRESHOLDS["scene_time"]["min_diaries"]:
        sections_available.append("scene_time")
        sections_available.append("pattern_map")
    if record_count >= SECTION_THRESHOLDS["scene_words"]["min_diaries"]:
        sections_available.append("scene_words")
    if _scene_cards(checkins, diaries_by_id, cards)["available"]:
        sections_available.append("scene_cards")
    if _worksheet_compare(assessments)["available"]:
        sections_available.append("worksheet_compare")
    if len(previous) >= SECTION_THRESHOLDS["vs_previous"]["min_records_previous_window"]:
        sections_available.append("vs_previous")

    entitled = bundle["active_entitlement"] is not None
    suppression = bundle["suppression"]
    show_support_first = bool(bundle["support_first"])
    commerce_enabled = False if (suppression.get("suppressed") or show_support_first) else commerce_enabled_flag

    return {
        "eligible": record_count >= INITIAL_PREVIEW_THRESHOLD,
        "record_count": record_count,
        "threshold": INITIAL_PREVIEW_THRESHOLD,
        "initial_threshold": INITIAL_PREVIEW_THRESHOLD,
        "deepened_threshold": DEEPENED_THRESHOLD,
        "unlock_stage": stage,
        "sections_available": sections_available,
        "entitled": entitled,
        "commerce_enabled": commerce_enabled,
        "commerce_suppression": suppression,
        "show_support_first": show_support_first,
    }


def _preview_state_fingerprint(conn, user_id: str, end: date, commerce_enabled_flag: bool) -> tuple:
    """轻量单查询指纹，用于 30s TTL 预览缓存命中判定，保证写入后立即可见、无脏读。"""
    row = conn.execute(
        """
        SELECT
            (SELECT COUNT(*) FROM emotion_diaries WHERE user_id = ?) AS d_cnt,
            (SELECT MAX(updated_at) FROM emotion_diaries WHERE user_id = ?) AS d_max,
            (SELECT COUNT(*) FROM emotion_thermometer WHERE user_id = ?) AS t_cnt,
            (SELECT MAX(updated_at) FROM emotion_thermometer WHERE user_id = ?) AS t_max,
            (SELECT COUNT(*) FROM checkins WHERE user_id = ? AND completed = 1) AS c_cnt,
            (SELECT COUNT(*) FROM entitlements WHERE user_id = ? AND entitlement_type = 'deep_report') AS e_cnt,
            (SELECT MAX(updated_at) FROM entitlements WHERE user_id = ? AND entitlement_type = 'deep_report') AS e_max,
            (SELECT MAX(updated_at) FROM user_safety_states WHERE user_id = ?) AS s_max,
            (SELECT COUNT(*) FROM risk_review_records WHERE user_id = ?) AS r_cnt,
            (SELECT COUNT(*) FROM student_profiles WHERE user_id = ? AND (risk_level = 'high' OR requires_review = 1)) AS p_cnt,
            (SELECT COUNT(*) FROM feedback_results WHERE user_id = ? AND risk_level = 'high') AS f_cnt,
            (SELECT COUNT(*) FROM records WHERE user_id = ? AND module_type IN ('perfectionism_grid', 'triage', 'home_triage')) AS tr_cnt,
            (SELECT MAX(updated_at) FROM records WHERE user_id = ? AND module_type IN ('perfectionism_grid', 'triage', 'home_triage')) AS tr_max,
            (SELECT MAX(updated_at) FROM checkins WHERE user_id = ?) AS c_max
        """,
        (user_id,) * 14,
    ).fetchone()
    return (
        end.isoformat(),
        bool(commerce_enabled_flag),
        tuple(row[key] for key in row.keys()) if row is not None else (),
    )


def _snapshot_from_bundle(bundle: dict) -> dict:
    start = bundle["start"]
    end = bundle["end"]
    diaries = bundle["diaries"]
    previous_diaries = bundle["previous_diaries"]
    effective_records = bundle["effective_records"]
    checkins = bundle["checkins"]
    assessments = bundle["assessments"]
    cards = bundle["cards"]
    support_first = bool(bundle["support_first"])

    diaries_by_id = {item["id"]: item for item in diaries if item.get("id")}
    current_levels = [int(item["intensity"]) for item in effective_records if item.get("has_intensity")]
    previous_levels = [
        int(item["parent_emotion_intensity"])
        for item in previous_diaries
        if item.get("parent_emotion_intensity") is not None
    ]

    record_count = len(effective_records)
    stage = _unlock_stage(record_count)
    scene_cards = _scene_cards(checkins, diaries_by_id, cards)
    sections = {}
    if support_first:
        sections["support"] = {
            "available": True,
            "message": SUPPORT_MESSAGE,
            "url": SUPPORT_URL,
        }
    sections["scene_time"] = _scene_time(effective_records)
    sections["scene_words"] = _scene_words(effective_records)
    sections["scene_cards"] = scene_cards
    sections["worksheet_compare"] = _worksheet_compare(assessments)
    sections["vs_previous"] = _vs_previous(current_levels, previous_levels)
    sections["own_words"] = _own_words(diaries)

    pattern_map = _build_pattern_map(effective_records, checkins, cards, stage)
    plan_seed = [item["card_id"] for item in scene_cards.get("items", [])[:2]]
    return {
        "report_version": REPORT_VERSION,
        "window": {"start": start.isoformat(), "end": end.isoformat(), "tz": TIMEZONE},
        "eligibility": {
            "records": record_count,
            "threshold": INITIAL_PREVIEW_THRESHOLD,
            "initial_threshold": INITIAL_PREVIEW_THRESHOLD,
            "deepened_threshold": DEEPENED_THRESHOLD,
            "unlock_stage": stage,
        },
        "safety": {"show_support_first": support_first},
        "sections": sections,
        "pattern_map": pattern_map,
        "plan_seed": {"card_ids": plan_seed},
    }


def _apply_safety_overlay(snapshot: dict, support_first: bool) -> dict:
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


def with_current_safety(user_id: str, snapshot: dict, *, conn=None) -> dict:
    """Overlay current support guidance without modifying the saved snapshot."""
    end = _today()
    start, _ = _window(end)
    support_first = _support_first(user_id, start, end, conn=conn)
    return _apply_safety_overlay(snapshot, support_first)


def build_deep_report(user_id: str, end_date: str | None = None, conn=None) -> dict:
    """单连接构建《个人养育压力模式图谱》快照结构。end_date 仅用于测试（YYYY-MM-DD）。"""
    end = date.fromisoformat(end_date) if end_date else _today()
    with nullcontext(conn) if conn is not None else get_connection() as active_conn:
        bundle = _load_window_bundle(active_conn, user_id, end)
    return _snapshot_from_bundle(bundle)


def effective_record_progress(user_id: str | None, *, conn=None, end=None, effective_records=None) -> dict:
    """Read the shared 30-day, deduplicated diary/thermometer/triage progress."""
    if effective_records is None:
        if not user_id:
            effective_records = []
        else:
            end = end or _today()
            start, end = _window(end)
            with nullcontext(conn) if conn is not None else get_connection() as active_conn:
                effective_records = _build_effective_records(
                    _load_diaries(user_id, start, end, conn=active_conn),
                    _load_thermometers(user_id, start, end, conn=active_conn),
                    _load_triage_records(user_id, start, end, conn=active_conn),
                    _load_checkins(user_id, start, end, conn=active_conn),
                )
    count = len(effective_records)
    return {"record_count": count, "initial_threshold": INITIAL_PREVIEW_THRESHOLD,
            "deepened_threshold": DEEPENED_THRESHOLD, "unlock_stage": _unlock_stage(count)}


def build_preview(user_id: str, *, conn=None, bypass_cache: bool = False) -> dict:
    """单连接返回解锁进度、可用章节、权益状态与安全熔断状态（带 30 秒 TTL 进程内短缓存）。"""
    end = _today()
    commerce_flag = _commerce_enabled()
    now_mono = monotonic_time.monotonic()

    with nullcontext(conn) if conn is not None else get_connection() as active_conn:
        fingerprint = None
        if not bypass_cache:
            try:
                fingerprint = _preview_state_fingerprint(active_conn, user_id, end, commerce_flag)
            except Exception:
                fingerprint = None
            if fingerprint is not None:
                with _PREVIEW_CACHE_LOCK:
                    cached = _PREVIEW_CACHE.get(user_id)
                    if cached is not None:
                        cached_at, cached_fp, cached_val = cached
                        if now_mono - cached_at <= PREVIEW_CACHE_TTL_SECONDS and cached_fp == fingerprint:
                            return dict(cached_val)

        bundle = _load_window_bundle(
            active_conn,
            user_id,
            end,
            include_entitlement=True,
            include_safety_state=True,
        )
        preview = _preview_from_bundle(bundle, commerce_enabled_flag=commerce_flag)

    if not bypass_cache and fingerprint is not None:
        with _PREVIEW_CACHE_LOCK:
            _PREVIEW_CACHE[user_id] = (now_mono, fingerprint, dict(preview))
    return preview


def _is_integrity_error(exc: Exception) -> bool:
    return isinstance(exc, sqlite3.IntegrityError) or exc.__class__.__name__ == "IntegrityError"


def _persist_or_get_today_on_conn(
    conn,
    user_id: str,
    today_key: str,
    *,
    bundle: dict | None = None,
    active_entitlement: dict | None = None,
) -> dict:
    record_id = f"deep_report:{user_id}:{today_key}"
    existing = conn.execute(
        "SELECT data_json FROM records WHERE user_id = ? AND module_type = ? AND source_id = ? "
        "ORDER BY created_at DESC LIMIT 1",
        (user_id, RECORD_MODULE_TYPE, today_key),
    ).fetchone()
    if existing is not None:
        return json_loads(existing["data_json"], {}) or {}

    snapshot = _snapshot_from_bundle(bundle) if bundle is not None else build_deep_report(user_id, today_key, conn=conn)
    ent = active_entitlement if active_entitlement is not None else _active_deep_report_entitlement(conn, user_id)
    if ent is not None:
        snapshot["unlocked_by_order_id"] = ent.get("source_order_id") or ent.get("id")
        snapshot["unlocked_by_entitlement_id"] = ent.get("id")
        snapshot["permanently_readable"] = True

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
                "unlock_stage": snapshot["eligibility"]["unlock_stage"],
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


def generate_or_get_today(user_id: str, *, conn=None) -> dict:
    """当天已有快照就直接返回；没有就在单一连接内生成并持久化至 records。"""
    today_key = _today().isoformat()
    with nullcontext(conn) if conn is not None else get_connection() as active_conn:
        return _persist_or_get_today_on_conn(active_conn, user_id, today_key)


def generate_deep_report_for_request(user_id: str, *, commerce_enabled: bool) -> tuple[str, dict | None]:
    """POST /api/deep-report 单连接统一入口：一次装载完成门槛、权益、生成落盘与安全叠加。"""
    today = _today()
    today_key = today.isoformat()
    with get_connection() as conn:
        bundle = _load_window_bundle(
            conn,
            user_id,
            today,
            include_entitlement=True,
            include_safety_state=True,
        )
        preview = _preview_from_bundle(bundle, commerce_enabled_flag=commerce_enabled)
        if not preview["eligible"]:
            return "not_eligible", preview
        if commerce_enabled and not preview["entitled"]:
            return "entitlement_required", None
        snapshot = _persist_or_get_today_on_conn(
            conn,
            user_id,
            today_key,
            bundle=bundle,
            active_entitlement=bundle["active_entitlement"],
        )
        return "ok", _apply_safety_overlay(snapshot, bool(bundle["support_first"]))


def get_latest(user_id: str, *, conn=None) -> dict | None:
    with nullcontext(conn) if conn is not None else get_connection() as active_conn:
        row = active_conn.execute(
            "SELECT data_json FROM records WHERE user_id = ? AND module_type = ? "
            "ORDER BY created_at DESC LIMIT 1",
            (user_id, RECORD_MODULE_TYPE),
        ).fetchone()
    if row is None:
        return None
    return json_loads(row["data_json"], {}) or None


def get_latest_for_request(user_id: str, *, commerce_enabled: bool) -> tuple[str, dict | None]:
    """GET /api/deep-report/latest 单连接统一入口：支持已购历史快照在权益期满后永久可读。"""
    end = _today()
    start, _ = _window(end)
    with get_connection() as conn:
        snapshot = get_latest(user_id, conn=conn)
        if snapshot is None:
            return "ok", None
        if commerce_enabled:
            has_active = _active_deep_report_entitlement(conn, user_id) is not None
            if not has_active and not _snapshot_permanently_readable(conn, user_id, snapshot):
                return "entitlement_required", None
        support_first = _support_first(user_id, start, end, conn=conn)
        return "ok", _apply_safety_overlay(snapshot, support_first)
