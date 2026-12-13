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

import copy
import json
import re
import sqlite3
import threading
import time as monotonic_time
from collections import OrderedDict
from contextlib import nullcontext
from datetime import date, datetime, time, timedelta, timezone
from zoneinfo import ZoneInfo

from flask import current_app, has_app_context

from config import Config, commerce_payment_ready
from database import (
    get_connection,
    json_loads,
    load_content_json,
    now_iso,
    rows_to_dicts,
    write_audit_log,
)
from services.progress_summary_service import assessments_comparable, practice_intensity_pair
from services.field_crypto_service import decrypt_diary_fields
from services.research_text_export_service import mask_identifiers
from services.risk_review_service import has_high_risk_review


REPORT_VERSION = "deep-v2"
RECORD_MODULE_TYPE = "deep_report"
WINDOW_DAYS = 30
ALLOWED_WINDOW_DAYS = (7, 30, 90)
TIMEZONE = "Asia/Shanghai"
INITIAL_PREVIEW_THRESHOLD = 3
DEEPENED_THRESHOLD = 7
MIN_RECORDS_TO_SELL = INITIAL_PREVIEW_THRESHOLD
SMALL_CHANGE_POINTS = 1
PREVIEW_CACHE_TTL_SECONDS = 30.0
PREVIEW_CACHE_MAX_ENTRIES = 512
GENERIC_THERMOMETER_SCENE = "日常温度快记"
DIRTY_THERMOMETER_LABELS = {"情绪温度计记录"}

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
SLOT_SPECS = (
    ("morning", "清晨", "06:00-09:00"),
    ("daytime", "白天", "09:00-17:00"),
    ("evening", "傍晚", "17:00-20:00"),
    ("night", "晚间", "20:00-23:00"),
    ("late_night", "深夜", "23:00-06:00"),
)
SLOT_LABELS = {
    "morning": "清晨（06:00-09:00）",
    "daytime": "白天（09:00-17:00）",
    "evening": "傍晚（17:00-20:00）",
    "night": "晚间（20:00-23:00）",
    "late_night": "深夜（23:00-06:00）",
}

FACTOR_ORDER = ("LF-A", "LF-B", "LF-C", "LF-D", "LF-E")
DEFAULT_CLUSTER_ID = "CL-07"

# CL-01 ~ CL-07 中文关键词归类词表（覆盖 36 场景与 4 项盲区：二胎手足、班群私信点名、同伴排斥孤立欺凌、突发发烧请假）
# 各簇名称、权重矩阵与分温微卡路由均单源动态读取自 content/scene_cluster_triage_routing.json
CLUSTER_KEYWORD_RULES: dict[str, dict[str, tuple[str, ...]]] = {
    "CL-01": {
        "primary": (
            "作业", "考分", "考试", "考卷", "试卷", "卷子", "错题", "成绩", "分数",
            "排名", "升学", "补习", "补课", "听写", "背诵", "背书", "写字", "默写",
            "月考", "期中", "期末", "小测", "网课", "辅导班", "学业", "练琴", "兴趣班", "涂改",
        ),
        "secondary": (
            "学习", "复习", "预习", "拖延", "磨蹭", "粗心", "马虎", "书桌", "橡皮", "课后",
        ),
    },
    "CL-02": {
        "primary": (
            "早晨", "早上", "出门", "起床", "赖床", "迟到", "上学", "送学", "书包",
            "早饭", "早餐", "穿衣", "洗漱", "刷牙", "系鞋带", "校门", "早高峰", "考勤",
            "吃饭", "挑食",
        ),
        "secondary": (
            "磨叽", "自理", "整理", "收拾", "作息", "忘带",
        ),
    },
    "CL-03": {
        "primary": (
            "睡前", "熄灯", "手机", "平板", "iPad", "屏幕", "电子屏幕", "游戏", "手游",
            "短视频", "抖音", "刷视频", "看电视", "电视", "电脑", "拔网线", "抢手机",
            "用屏", "熬夜", "不睡", "睡觉", "哄睡",
        ),
        "secondary": (
            "规则", "约定", "边界", "关灯", "上床", "赖着不睡",
        ),
    },
    "CL-04": {
        "primary": (
            "顶嘴", "关门", "反锁", "摔门", "冷战", "不说话", "青春期", "叛逆",
            "同伴", "排斥", "孤立", "被孤立", "欺凌", "霸凌", "受委屈", "被欺负",
            "同学矛盾", "同学排斥", "同学孤立", "同学欺负", "社交受挫", "没朋友",
            "不合群", "聊不拢", "拒绝沟通", "翻白眼", "甩脸", "公开大闹", "大闹",
            "公共场合", "撒泼",
        ),
        "secondary": (
            "沟通", "不听话", "嫌弃", "嫌烦", "不理人", "沉默", "顶撞", "冲突",
        ),
    },
    "CL-05": {
        "primary": (
            "班群", "家长群", "微信群", "打卡群", "私信", "班主任", "老师", "点名",
            "被点名", "请家长", "约谈", "通知", "群消息", "育儿圈", "朋友圈", "攀比",
            "别人家", "比较", "同龄对比", "晒娃", "鸡娃", "丢脸", "面子", "外人眼光",
            "公开评价",
        ),
        "secondary": (
            "眼光", "评价", "评判", "告状", "反馈", "投诉", "差评", "对比",
        ),
    },
    "CL-06": {
        "primary": (
            "二胎", "二孩", "多孩", "手足", "大宝", "二宝", "哥哥", "弟弟", "姐姐", "妹妹",
            "一拖二", "突发", "发烧", "高烧", "生病", "看病", "医院", "急诊", "请假",
            "停课", "寒暑假", "暑假", "寒假", "托管", "分工", "带娃", "丧偶式", "伴侣",
            "老公", "丈夫", "爸爸不管", "拆台", "隔代", "公婆", "婆婆", "老人带娃",
            "外婆", "奶奶", "家务", "职场", "加班", "两头压", "没人帮", "独自带",
        ),
        "secondary": (
            "疲惫", "耗竭", "透支", "累", "太累", "扛不住", "孤立无援", "独自",
            "超载", "忙不过来", "顾不过来", "接送",
        ),
    },
    "CL-07": {
        "primary": (
            "发火", "吼", "吼孩子", "大吼", "暴怒", "失控", "崩溃", "炸锅", "忍不住",
            "自责", "深夜自责", "内疚", "愧疚", "懊悔", "后悔", "反刍", "搞砸",
            "失职", "不够好", "没做好", "好妈妈", "完美", "苛责", "硬憋", "委屈爆发",
            "冷暴力",
        ),
        "secondary": (
            "修复", "哭闹", "着急", "焦虑", "烦躁", "绝望", "无力", "委屈", "生气", "气哭",
        ),
    },
}

# LF-A ~ LF-E 5 维非诊断白话定义（与 Web H5 / 小程序严格一致，0 内部码；card_ids 100% 对齐 training_cards.json 与路由表）
LATENT_FACTOR_PLAIN_SPECS: dict[str, dict] = {
    "LF-A": {
        "label": "高标准苛责与评价压力",
        "week1_step": "遇到小疏漏或班群评价让你心头一紧时，先按三层把具体事实和“我没教好”拆开，选 1 个低后果细节刻意留出 10% 不完美空间。",
        "card_ids": ["pp_error_three_layers", "pp_value_basket"],
    },
    "LF-B": {
        "label": "催促控制与节律拉扯",
        "week1_step": "在高频催促时段开口前先停 3 秒，把反复盯控换成“只报一次客观时间点，或把大任务缩成 10 分钟第一步”。",
        "card_ids": ["three_second_pause", "morning_one_line_handoff"],
    },
    "LF-C": {
        "label": "情绪压抑与冲动爆发",
        "week1_step": "胸口发紧快顶不住或事后反复苛责自己时，先倒扣手机做 3 分钟呼吸落地，再用一句自我关怀打断硬憋与反刍循环。",
        "card_ids": ["parent_self_compassion_break", "breathing_space_3min"],
    },
    "LF-D": {
        "label": "精力透支与分工负荷",
        "week1_step": "把本周最耗神的一件重复琐事拆出一小块整包交接给伴侣或家人，先替自己留出 5 分钟不被打断的补能空隙。",
        "card_ids": ["coparent_warmth_buffer", "parent_recharge_break"],
    },
    "LF-E": {
        "label": "冲突冷战与修复空间",
        "week1_step": "孩子顶嘴、受委屈或关门沉默时，先接住情绪再谈办法；若还是忍不住提高了音量，降温后用 3 句话做低压力修复。",
        "card_ids": ["validation_before_advice", "pp_conflict_repair_3step"],
    },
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
_PREVIEW_CACHE: OrderedDict[str, tuple[float, tuple, dict]] = OrderedDict()
_ROUTING_CACHE_LOCK = threading.RLock()
_ROUTING_CACHE: dict[str, tuple[object, dict]] = {}

WORKSHOP_EFFECTIVE_SPECS: tuple[tuple[str, str, str], ...] = (
    ("prevention_notes", "刷班群与分工预案", "CL-05"),
    ("repair_records", "冲突后温和修复", "CL-07"),
    ("bedtime_closures", "睡前温和收尾", "CL-03"),
    ("rule_rewrites", "松绑完美规则", "CL-01"),
    ("referee_rewrites", "内疚裁判降噪", "CL-07"),
    ("imperfection_list", "10% 不完美实验", "CL-07"),
    ("cool_down_notes", "降温稳住当下", "CL-07"),
    ("pie_snapshots", "精力责任饼图", "CL-06"),
    ("self_check_history", "养育完美标准自检", "CL-07"),
)
_WORKSHOP_CN_DATE_RE = re.compile(r"(\d{1,2})\s*月\s*(\d{1,2})\s*日")
_WORKSHOP_TEXT_KEYS = (
    "sentence",
    "repair_sentence",
    "repairSentence",
    "full_phrase",
    "fullPhrase",
    "step1_ack",
    "step1Ack",
    "kind_reply",
    "note",
    "text",
    "steady_thing",
    "steadyThing",
    "flexible_guide",
    "flexibleGuide",
    "guide",
    "fact",
    "reply",
    "quote",
    "title",
    "summary",
    "after",
)
_WORKSHOP_INTENSITY_KEYS = (
    "intensity",
    "temperature",
    "temp",
    "mood_score",
    "before",
    "before_temp",
    "beforeTemp",
    "volume",
    "volume_to",
    "volumeTo",
    "actual_scale",
    "worry_scale",
    "expectedDistress",
    "expected_distress",
    "expectedSeverity",
    "expected_severity",
    "worryScore",
    "worry_score",
)
_WORKSHOP_TIME_KEYS = (
    "saved_at",
    "savedAt",
    "created_at",
    "createdAt",
    "updated_at",
    "updatedAt",
    "timestamp",
    "date",
    "recorded_at",
)


def _active_content_dir_key() -> str:
    directory = current_app.config["CONTENT_DIR"] if has_app_context() else Config.CONTENT_DIR
    return str(directory)


def _parse_routing_model(raw: dict) -> dict:
    """将单源 content/scene_cluster_triage_routing.json 编排为场景簇、权重矩阵与 5 维因子模型。"""
    scene_clusters: dict[str, dict] = {}
    cluster_to_factor_weights: dict[str, dict[str, float]] = {}

    for entry in raw.get("scene_clusters") or ():
        cluster_id = str(entry.get("cluster_id") or "").strip()
        if not cluster_id:
            continue
        button_label = str(entry.get("button_label") or cluster_id).strip()
        raw_weights = entry.get("factor_weights_for_7_14d_map") or {}
        weights: dict[str, float] = {}
        for fcode in FACTOR_ORDER:
            weights[fcode] = float(raw_weights.get(fcode, 0.0))
        for fcode, val in raw_weights.items():
            if fcode not in weights:
                weights[str(fcode)] = float(val)

        kw_rule = CLUSTER_KEYWORD_RULES.get(cluster_id, {"primary": (), "secondary": ()})
        primary_keywords = tuple(dict.fromkeys(k for k in (button_label, *kw_rule["primary"]) if k))
        secondary_keywords = tuple(dict.fromkeys(k for k in kw_rule["secondary"] if k and k not in primary_keywords))
        all_keywords = primary_keywords + secondary_keywords
        routes_by_temp = {
            str(band): dict(route_spec)
            for band, route_spec in (entry.get("routes_by_temperature") or {}).items()
            if isinstance(route_spec, dict)
        }

        scene_clusters[cluster_id] = {
            "cluster_id": cluster_id,
            "label": button_label,
            "button_label": button_label,
            "primary_keywords": primary_keywords,
            "secondary_keywords": secondary_keywords,
            "keywords": all_keywords,
            "member_scenarios": list(entry.get("member_scenarios") or ()),
            "primary_latent_factors": list(entry.get("primary_latent_factors") or ()),
            "factor_weights_for_7_14d_map": dict(weights),
            "routes_by_temperature": routes_by_temp,
        }
        cluster_to_factor_weights[cluster_id] = dict(weights)

    raw_factors = {
        str(item.get("factor_id") or "").strip(): item
        for item in (raw.get("latent_factors_for_pattern_report") or ())
        if item.get("factor_id")
    }
    factor_codes = list(FACTOR_ORDER)
    for fcode in raw_factors:
        if fcode not in factor_codes:
            factor_codes.append(fcode)

    latent_factors: dict[str, dict] = {}
    for fcode in factor_codes:
        plain = LATENT_FACTOR_PLAIN_SPECS.get(fcode)
        raw_entry = raw_factors.get(fcode) or {}
        if plain is not None:
            label = plain["label"]
            week1_step = plain["week1_step"]
            card_ids = list(plain["card_ids"])
        else:
            label = str(raw_entry.get("name") or fcode).strip()
            week1_step = str(raw_entry.get("report_insight_direction") or "先停三秒稳住呼吸，再选一件小事轻调。").strip()
            card_ids = ["three_second_pause"]
        latent_factors[fcode] = {
            "code": fcode,
            "label": label,
            "week1_step": week1_step,
            "card_ids": card_ids,
        }

    return {
        "version": str(raw.get("version") or ""),
        "scene_clusters": scene_clusters,
        "latent_factors": latent_factors,
        "cluster_to_factor_weights": cluster_to_factor_weights,
    }


def get_routing_model(conn=None) -> dict:
    """动态单源加载 scene_cluster_triage_routing.json（按 CONTENT_DIR 与文件版本安全缓存）。"""
    dir_key = _active_content_dir_key()
    raw = load_content_json("scene_cluster_triage_routing.json", conn=conn)
    with _ROUTING_CACHE_LOCK:
        cached = _ROUTING_CACHE.get(dir_key)
        if cached is not None and cached[0] is raw:
            return cached[1]
        model = _parse_routing_model(raw)
        _ROUTING_CACHE[dir_key] = (raw, model)
        return model


# 模块级只读快照（源自单源 JSON，供直接引用校验；运行时函数统一通过 get_routing_model 动态读取）
_BOOT_ROUTING_MODEL = get_routing_model()
SCENE_CLUSTERS: dict[str, dict] = _BOOT_ROUTING_MODEL["scene_clusters"]
LATENT_FACTORS: dict[str, dict] = _BOOT_ROUTING_MODEL["latent_factors"]
CLUSTER_TO_FACTOR_WEIGHTS: dict[str, dict[str, float]] = _BOOT_ROUTING_MODEL["cluster_to_factor_weights"]


def clear_preview_cache() -> None:
    """清空进程内预览与单源路由缓存（供测试与变更后主动失效）。"""
    with _PREVIEW_CACHE_LOCK:
        _PREVIEW_CACHE.clear()
    with _ROUTING_CACHE_LOCK:
        _ROUTING_CACHE.clear()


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


def parse_window_days(raw_value, default: int = WINDOW_DAYS) -> int:
    if raw_value is None or raw_value == "":
        return default
    if isinstance(raw_value, bool):
        raise ValueError("统计窗口仅支持 7、30 或 90 天。")
    try:
        parsed = int(str(raw_value).strip()) if isinstance(raw_value, str) else int(raw_value)
    except (TypeError, ValueError) as exc:
        raise ValueError("统计窗口仅支持 7、30 或 90 天。") from exc
    if isinstance(raw_value, float) and not raw_value.is_integer():
        raise ValueError("统计窗口仅支持 7、30 或 90 天。")
    if parsed not in ALLOWED_WINDOW_DAYS:
        raise ValueError("统计窗口仅支持 7、30 或 90 天。")
    return parsed


def _eligibility_threshold(window_days: int = WINDOW_DAYS) -> int:
    return 1 if window_days == 7 else INITIAL_PREVIEW_THRESHOLD


def _window(end_date: date, window_days: int = WINDOW_DAYS) -> tuple[date, date]:
    return end_date - timedelta(days=window_days - 1), end_date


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


def _unlock_stage(record_count: int, window_days: int = WINDOW_DAYS) -> str:
    if record_count >= DEEPENED_THRESHOLD:
        return "deepened"
    if record_count >= INITIAL_PREVIEW_THRESHOLD:
        return "initial_preview"
    if window_days == 7 and record_count >= 1:
        return "quick_trend"
    return "locked"


def _parse_intensity(value, default: int | None = None) -> tuple[int | None, bool]:
    if value is None or isinstance(value, bool):
        return default, False
    try:
        numeric = int(round(float(value)))
    except (TypeError, ValueError, OverflowError):
        return default, False
    return max(0, min(10, numeric)), True


def _match_cluster_keyword(
    scene: str,
    emotion_text: str = "",
    raw_text: str = "",
    *,
    explicit_cluster_id: str = "",
    routing: dict | None = None,
    conn=None,
    primary_only: bool = False,
) -> str | None:
    """按单源路由表与中文关键词规则匹配 CL-01 ~ CL-07；无实际命中时返回 None（不静默兜底 CL-07）。"""
    model = routing or get_routing_model(conn=conn)
    clusters = model["scene_clusters"]

    explicit = str(explicit_cluster_id or "").strip().upper()
    if explicit in clusters:
        return explicit

    scene_text = str(scene or "").strip()
    if scene_text.upper() in clusters:
        return scene_text.upper()

    for code, spec in clusters.items():
        button_label = str(spec.get("button_label") or "").strip()
        if button_label and (scene_text == button_label or button_label in scene_text):
            return code
        if primary_only and button_label and button_label in str(raw_text or ""):
            return code

    scene_lower = scene_text.lower()
    body_lower = f"{emotion_text or ''} {raw_text or ''}".lower()

    best_code = ""
    best_score = 0
    for code, spec in clusters.items():
        score = 0
        for kw in spec.get("primary_keywords") or ():
            kw_low = kw.lower()
            if kw_low in scene_lower:
                score += 6
            elif kw_low in body_lower:
                score += 3
        if not primary_only:
            for kw in spec.get("secondary_keywords") or ():
                kw_low = kw.lower()
                if kw_low in scene_lower:
                    score += 2
                elif kw_low in body_lower:
                    score += 1
        if score > best_score:
            best_score = score
            best_code = code

    return best_code or None


def _classify_cluster(
    scene: str,
    emotion_text: str = "",
    raw_text: str = "",
    *,
    explicit_cluster_id: str = "",
    routing: dict | None = None,
    conn=None,
) -> str:
    """按单源路由表与中文关键词规则将日常记录归入 CL-01 ~ CL-07（覆盖 36 场景与 4 项盲区）。"""
    model = routing or get_routing_model(conn=conn)
    clusters = model["scene_clusters"]
    matched = _match_cluster_keyword(
        scene,
        emotion_text,
        raw_text,
        explicit_cluster_id=explicit_cluster_id,
        routing=model,
    )
    if matched:
        return matched
    return DEFAULT_CLUSTER_ID if DEFAULT_CLUSTER_ID in clusters else next(iter(clusters))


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


def _load_perfectionism_state_with_meta(conn, user_id: str) -> tuple[dict, str | None]:
    """复用调用方传入的单连接读取用户工坊状态及更新时间，严禁嵌套调用 get_connection()。"""
    if conn is None or not user_id:
        return {}, None
    try:
        row = conn.execute(
            "SELECT state_json, updated_at FROM perfectionism_states WHERE user_id = ? LIMIT 1",
            (user_id,),
        ).fetchone()
    except Exception:
        return {}, None
    if row is None:
        return {}, None
    parsed = json_loads(row["state_json"], {})
    updated_at = str(row["updated_at"]) if row["updated_at"] else None
    return (parsed if isinstance(parsed, dict) else {}), updated_at


def _load_perfectionism_state(conn, user_id: str) -> dict:
    """复用调用方传入的单连接读取用户工坊状态，严禁嵌套调用 get_connection()。"""
    state, _updated_at = _load_perfectionism_state_with_meta(conn, user_id)
    return state


def _extract_custom_scenes(perfectionism_state: dict | None, routing: dict | None = None) -> list[dict]:
    if not isinstance(perfectionism_state, dict):
        return []
    raw_items = perfectionism_state.get("custom_scenes")
    if not isinstance(raw_items, list):
        return []
    valid_clusters = set((routing or {}).get("scene_clusters") or {f"CL-0{i}" for i in range(1, 8)})
    seen: set[str] = set()
    result: list[dict] = []
    for item in raw_items:
        label = ""
        cluster_id = ""
        if isinstance(item, str):
            label = item.strip()
        elif isinstance(item, dict):
            label = str(item.get("label") or item.get("name") or "").strip()
            raw_cid = str(item.get("cluster_id") or "").strip().upper()
            if raw_cid in valid_clusters:
                cluster_id = raw_cid
        if not label or label in DIRTY_THERMOMETER_LABELS or label in seen:
            continue
        seen.add(label)
        result.append({"label": label, "cluster_id": cluster_id})
    return result


def _match_custom_scene(texts: tuple[str, ...], custom_scenes: list[dict] | None) -> dict | None:
    if not custom_scenes:
        return None
    cleaned = [str(t or "").strip() for t in texts if str(t or "").strip()]
    if not cleaned:
        return None
    ordered = sorted(custom_scenes, key=lambda item: (-len(item["label"]), item["label"]))
    for entry in ordered:
        if any(text == entry["label"] for text in cleaned):
            return entry
    for entry in ordered:
        if any(entry["label"] in text for text in cleaned):
            return entry
    return None


def _sanitize_scene_label(raw_scene, fallback: str = "日常养育") -> str:
    text = str(raw_scene or "").strip()
    if text in DIRTY_THERMOMETER_LABELS:
        return GENERIC_THERMOMETER_SCENE
    if not text or re.fullmatch(r"[\d\s._\-/]+", text):
        return fallback
    return text


def _ranking_records(effective_records: list[dict]) -> list[dict]:
    non_generic = [rec for rec in effective_records if not rec.get("is_generic_thermometer")]
    return non_generic if non_generic else effective_records


def _parse_workshop_moment(
    entry: dict,
    *,
    fallback_iso: str | None = None,
    reference_end: date | None = None,
) -> datetime | None:
    for key in _WORKSHOP_TIME_KEYS:
        raw = entry.get(key)
        if not isinstance(raw, str) or not raw.strip():
            continue
        text = raw.strip()
        if len(text) == 10 and text[4:5] == "-" and text[7:8] == "-":
            try:
                day = date.fromisoformat(text)
                return datetime.combine(day, time(20, 0), tzinfo=BEIJING)
            except ValueError:
                pass
        parsed = _parse_moment(text)
        if parsed is not None:
            return parsed.astimezone(BEIJING)
        match = _WORKSHOP_CN_DATE_RE.search(text)
        if match:
            month, day_num = int(match.group(1)), int(match.group(2))
            anchor = reference_end or _today()
            for year in (anchor.year, anchor.year - 1):
                try:
                    candidate = date(year, month, day_num)
                except ValueError:
                    continue
                if candidate <= anchor + timedelta(days=1):
                    return datetime.combine(candidate, time(20, 0), tzinfo=BEIJING)
    if fallback_iso:
        parsed_fallback = _parse_moment(fallback_iso)
        if parsed_fallback is not None:
            return parsed_fallback.astimezone(BEIJING)
    return None


def _workshop_entry_text(entry: dict) -> str:
    for key in _WORKSHOP_TEXT_KEYS:
        val = entry.get(key)
        if isinstance(val, str) and val.strip():
            return val.strip()
    return ""


def _workshop_entry_fingerprint(entry: dict, text_summary: str) -> str:
    if text_summary:
        return " ".join(text_summary.split())[:120]
    stable = {
        k: v
        for k, v in entry.items()
        if k not in {"id", *_WORKSHOP_TIME_KEYS}
    }
    try:
        return json.dumps(stable, ensure_ascii=False, sort_keys=True, separators=(",", ":"))[:160]
    except (TypeError, ValueError):
        return str(stable)[:160]


def _is_workshop_draft(entry) -> bool:
    if not isinstance(entry, dict):
        return False
    return (
        any(str(entry.get(k) or "").strip().lower().replace("_", "-").startswith(("draft", "web-draft"))
            for k in ("id", "source", "status"))
        or any(entry.get(k) is True for k in ("is_draft", "isDraft", "draft"))
    )


def _cooling_mirror_key(entry: dict) -> tuple | None:
    # Only compare actual recorded timestamps, never the fallback state update or a day bucket.
    stamp = next((str(entry[k]).strip() for k in _WORKSHOP_TIME_KEYS
                  if isinstance(entry.get(k), str) and entry[k].strip()), "")
    moment = _parse_moment(stamp) if len(stamp) > 10 else None
    if not moment:
        return None
    text = _workshop_entry_text(entry)
    if not text:
        text = " ".join(str(entry.get(k) or "").strip()
                        for k in ("self_notice", "self_common", "self_kind", "friend_text"))
    return (moment, " ".join(text.split())) if text.strip() else None


def _submitted_workshop_state(state: dict) -> dict:
    """Remove drafts and prefer the canonical cooling record over its old repair-list mirror."""
    result = dict(state)
    for key, _, _ in WORKSHOP_EFFECTIVE_SPECS:
        rows = state.get(key)
        if isinstance(rows, list):
            result[key] = [row for row in rows if not _is_workshop_draft(row)]
    cooling = result.get("cool_down_notes")
    repairs = result.get("repair_records")
    if not isinstance(cooling, list) or not isinstance(repairs, list) or not cooling or not repairs:
        return result
    by_id, by_content = {}, {}
    for idx, row in enumerate(cooling):
        if not isinstance(row, dict):
            continue
        if identifier := str(row.get("id") or "").strip():
            by_id[identifier] = idx
        if key := _cooling_mirror_key(row):
            by_content[key] = idx
    kept = []
    for row in repairs:
        if not isinstance(row, dict):
            kept.append(row)
            continue
        idx = by_id.get(str(row.get("id") or "").strip())
        if idx is None:
            idx = by_content.get(_cooling_mirror_key(row))
        if idx is None:
            kept.append(row)
            continue
        # Preserve an observed zero or an earlier reading missing in the canonical copy.
        if _first_numeric(cooling[idx], _WORKSHOP_INTENSITY_KEYS) is None:
            value = _first_numeric(row, _WORKSHOP_INTENSITY_KEYS)
            if value is not None:
                cooling[idx] = {**cooling[idx], "temp": value}
    result["repair_records"] = kept
    return result


def _extract_workshop_effective_records(
    perfectionism_state: dict | None,
    *,
    window_start: date | None = None,
    window_end: date | None = None,
    state_updated_at: str | None = None,
    routing: dict | None = None,
    custom_scenes: list[dict] | None = None,
    existing_grid_dates: set[str] | None = None,
) -> list[dict]:
    """从 perfectionism_states 提取窗口内用户真实沉淀的工坊练习记录（按 ID 与 日期+内容 去重，防重复膨胀）。"""
    if not isinstance(perfectionism_state, dict) or not perfectionism_state:
        return []
    model = routing or get_routing_model()
    perfectionism_state = _submitted_workshop_state(perfectionism_state)
    grid_dates = existing_grid_dates or set()
    extracted: list[dict] = []
    seen_ids: set[tuple[str, str]] = set()
    seen_day_content: set[tuple[str, str, str]] = set()

    for workshop_key, default_scene, default_cluster in WORKSHOP_EFFECTIVE_SPECS:
        raw_items = perfectionism_state.get(workshop_key)
        if not isinstance(raw_items, list) or not raw_items:
            continue
        for raw_item in raw_items:
            if isinstance(raw_item, str):
                text_clean = raw_item.strip()
                if not text_clean:
                    continue
                entry = {"text": text_clean}
            elif isinstance(raw_item, dict) and raw_item:
                entry = raw_item
            else:
                continue

            moment = _parse_workshop_moment(
                entry,
                fallback_iso=state_updated_at,
                reference_end=window_end,
            )
            if moment is None:
                if window_start is not None or window_end is not None:
                    continue
                moment = datetime.now(BEIJING)

            event_day = moment.astimezone(BEIJING).date()
            if window_start is not None and event_day < window_start:
                continue
            if window_end is not None and event_day > window_end:
                continue
            event_date = event_day.isoformat()

            if workshop_key == "self_check_history" and event_date in grid_dates:
                continue

            text_summary = _workshop_entry_text(entry)
            content_fp = _workshop_entry_fingerprint(entry, text_summary)
            if not content_fp or content_fp == "{}":
                continue

            entry_id = str(entry.get("id") or "").strip()
            if entry_id:
                id_key = (workshop_key, entry_id)
                if id_key in seen_ids:
                    continue
                seen_ids.add(id_key)
            content_key = (workshop_key, event_date, content_fp)
            if content_key in seen_day_content:
                continue
            seen_day_content.add(content_key)

            raw_intensity = _first_numeric(entry, _WORKSHOP_INTENSITY_KEYS)
            intensity, has_intensity = _parse_intensity(raw_intensity)
            scene = _sanitize_scene_label(entry.get("scene"), default_scene)
            explicit_cluster = str(entry.get("cluster_id") or entry.get("scene_cluster") or "").strip().upper()
            if not explicit_cluster:
                matched_custom = _match_custom_scene((scene, text_summary), custom_scenes)
                if matched_custom and matched_custom["cluster_id"]:
                    explicit_cluster = matched_custom["cluster_id"]
            if not explicit_cluster:
                if workshop_key == "prevention_notes" and entry.get("kind") == "handoff":
                    explicit_cluster = "CL-06"
                else:
                    explicit_cluster = (
                        _match_cluster_keyword(scene, "", text_summary, routing=model)
                        or default_cluster
                    )
            emotion_text = str(entry.get("emotion") or entry.get("emotion_label") or "").strip()
            extracted.append(
                {
                    "id": entry_id or f"ws:{workshop_key}:{event_date}:{len(extracted)}",
                    "source_kind": f"workshop:{workshop_key}",
                    "scene": scene,
                    "intensity": intensity,
                    "has_intensity": has_intensity,
                    "emotions": _split_emotions(emotion_text),
                    "emotion_text": emotion_text,
                    "raw_text": text_summary,
                    "slot": _slot_for_moment(moment),
                    "event_date": event_date,
                    "event_ts": moment.isoformat(),
                    "is_generic_thermometer": False,
                    "cluster_id": _classify_cluster(
                        scene,
                        emotion_text,
                        text_summary,
                        explicit_cluster_id=explicit_cluster,
                        routing=model,
                    ),
                }
            )
    return extracted


def _build_effective_records(
    diaries: list[dict],
    thermometers: list[dict],
    triage_records: list[dict],
    checkins: list[dict],
    *,
    perfectionism_state: dict | None = None,
    window_start: date | None = None,
    window_end: date | None = None,
    state_updated_at: str | None = None,
    routing: dict | None = None,
    custom_scenes: list[dict] | None = None,
    conn=None,
) -> list[dict]:
    """合并日记、独立温度计、分诊/九宫格与有效工坊沉淀并去重，作为 3/7 次门槛与图谱基础记录集。"""
    model = routing or get_routing_model(conn=conn)
    clusters = model["scene_clusters"]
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
        scene = _sanitize_scene_label(item.get("scene"), "日常养育")
        emotion_text = str(item.get("parent_emotion") or "")
        raw_text = str(item.get("raw_text") or item.get("event_description") or "").strip()
        intensity, has_intensity = _parse_intensity(item.get("parent_emotion_intensity"))
        moment = _event_moment(item)
        matched_custom = _match_custom_scene((scene,), custom_scenes)
        explicit_cid = matched_custom["cluster_id"] if matched_custom else ""
        records.append(
            {
                "id": rec_id,
                "source_kind": "diary",
                "scene": scene,
                "intensity": intensity,
                "has_intensity": has_intensity,
                "emotions": _split_emotions(emotion_text),
                "emotion_text": emotion_text,
                "raw_text": raw_text,
                "slot": _slot_for_moment(moment),
                "event_date": moment.astimezone(BEIJING).date().isoformat(),
                "event_ts": moment.isoformat(),
                "is_generic_thermometer": False,
                "cluster_id": _classify_cluster(
                    scene,
                    emotion_text,
                    raw_text,
                    explicit_cluster_id=explicit_cid,
                    routing=model,
                ),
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
        explicit_scene = str(item.get("scene") or "").strip()
        if explicit_scene in DIRTY_THERMOMETER_LABELS:
            explicit_scene = ""
        intensity, has_intensity = _parse_intensity(item.get("intensity_level"))
        moment = _event_moment(item)

        matched_custom = _match_custom_scene((brief_text, emotion_label, explicit_scene), custom_scenes)
        if matched_custom is not None:
            scene = matched_custom["label"]
            is_generic = False
            cluster_id = _classify_cluster(
                scene,
                emotion_label,
                brief_text,
                explicit_cluster_id=matched_custom["cluster_id"],
                routing=model,
            )
        else:
            strong_cluster = _match_cluster_keyword(
                explicit_scene,
                "",
                brief_text,
                routing=model,
                primary_only=True,
            )
            if strong_cluster and strong_cluster in clusters:
                scene = clusters[strong_cluster]["label"]
                is_generic = False
                cluster_id = strong_cluster
            else:
                scene = GENERIC_THERMOMETER_SCENE
                is_generic = True
                cluster_id = _classify_cluster("", emotion_label, brief_text, routing=model)

        records.append(
            {
                "id": rec_id,
                "source_kind": "thermometer",
                "scene": scene,
                "intensity": intensity,
                "has_intensity": has_intensity,
                "emotions": _split_emotions(emotion_label),
                "emotion_text": emotion_label,
                "raw_text": brief_text,
                "slot": _slot_for_moment(moment),
                "event_date": moment.astimezone(BEIJING).date().isoformat(),
                "event_ts": moment.isoformat(),
                "is_generic_thermometer": is_generic,
                "cluster_id": cluster_id,
            }
        )

    for item in triage_records:
        rec_id = str(item.get("id") or "")
        dedup_key = ("triage", rec_id) if rec_id else ("triage", item.get("created_at"), item.get("module_type"))
        if dedup_key in seen_keys:
            continue
        seen_keys.add(dedup_key)
        data = json_loads(item.get("data_json"), {}) or {}
        fallback_scene = "养育完美标准自检" if item.get("module_type") == "perfectionism_grid" else "首页分诊记录"
        scene = _sanitize_scene_label(data.get("scene"), fallback_scene)
        raw_intensity = data.get("intensity")
        if raw_intensity is None:
            raw_intensity = data.get("temperature")
        intensity, has_intensity = _parse_intensity(raw_intensity)
        emotion_val = str(data.get("emotion") or "")
        raw_text_val = str(data.get("raw_text") or data.get("note") or data.get("text") or "").strip()
        explicit_cluster = str(data.get("cluster_id") or data.get("scene_cluster") or "").strip()
        if not explicit_cluster:
            matched_custom = _match_custom_scene((scene, raw_text_val), custom_scenes)
            if matched_custom and matched_custom["cluster_id"]:
                explicit_cluster = matched_custom["cluster_id"]
        moment = _event_moment(item)
        records.append(
            {
                "id": rec_id,
                "source_kind": str(item.get("module_type") or "triage"),
                "scene": scene,
                "intensity": intensity,
                "has_intensity": has_intensity,
                "emotions": _split_emotions(emotion_val),
                "emotion_text": emotion_val,
                "raw_text": raw_text_val,
                "slot": _slot_for_moment(moment),
                "event_date": moment.astimezone(BEIJING).date().isoformat(),
                "event_ts": moment.isoformat(),
                "is_generic_thermometer": False,
                "cluster_id": _classify_cluster(
                    scene,
                    emotion_val,
                    raw_text_val,
                    explicit_cluster_id=explicit_cluster,
                    routing=model,
                ),
            }
        )

    existing_grid_dates = {
        rec["event_date"]
        for rec in records
        if rec.get("source_kind") == "perfectionism_grid" and rec.get("event_date")
    }
    if perfectionism_state:
        records.extend(
            _extract_workshop_effective_records(
                perfectionism_state,
                window_start=window_start,
                window_end=window_end,
                state_updated_at=state_updated_at,
                routing=model,
                custom_scenes=custom_scenes,
                existing_grid_dates=existing_grid_dates,
            )
        )

    return records


def _scene_time(effective_records: list[dict]) -> dict:
    if len(effective_records) < SECTION_THRESHOLDS["scene_time"]["min_diaries"]:
        return {"available": False, "reason": f"有效记录还不够 {INITIAL_PREVIEW_THRESHOLD} 条"}
    buckets: dict[tuple[str, str], list[int]] = {}
    for item in _ranking_records([r for r in effective_records if r.get("has_intensity")]):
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
    for item in _ranking_records(effective_records):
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
        pair = practice_intensity_pair(row)
        if pair is None:
            continue
        before, after, _ = pair
        key = (_sanitize_scene_label(diary.get("scene"), "日常养育"), str(row.get("card_id")))
        buckets.setdefault(key, []).append(before - after)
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


def _top_cooling_cards(checkins: list[dict], cards: dict[str, dict], *, limit: int = 2) -> list[dict]:
    """按全部已完成打卡统计实测降温最显著的前 N 张卡（中位降温，非临床宣称）。"""
    by_card: dict[str, list[int]] = {}
    for row in checkins:
        pair = practice_intensity_pair(row)
        if pair is None:
            continue
        before, after, _ = pair
        card_id = str(row.get("card_id") or "").strip()
        if not card_id:
            continue
        by_card.setdefault(card_id, []).append(before - after)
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
    return ranked[:limit]


def _worksheet_compare(results: list[dict]) -> tuple[dict, list[dict]]:
    """只判定一次可比性；原报告仍展示第一组，工坊按量表分别展示全部可比组。"""
    comparisons: list[dict] = []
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
        comparisons.append({
            "available": True,
            "worksheet_id": worksheet_id,
            "worksheet_title": latest.get("worksheet_title") or worksheet_id,
            "earliest_score": earliest.get("total_score"),
            "latest_score": latest.get("total_score"),
            "score_delta": float(latest["total_score"]) - float(earliest["total_score"]),
            "earliest_at": earliest.get("created_at"),
            "latest_at": latest.get("created_at"),
            "days_apart": days_apart,
        })
    if comparisons:
        return comparisons[0], comparisons
    reason = ("同一份问卷的版本或量尺不同，本次不比较分数变化。" if incomparable_seen
              else "同一份问卷还没有间隔 14 天的两次填写")
    return {"available": False, "reason": reason}, []


def _vs_previous(current_levels: list[int], previous_levels: list[int], *, window_days: int = WINDOW_DAYS) -> dict:
    min_prev = SECTION_THRESHOLDS["vs_previous"]["min_records_previous_window"]
    if len(previous_levels) < min_prev or len(current_levels) < min_prev:
        return {"available": False, "reason": f"前 {window_days} 天的记录还不够 {min_prev} 条"}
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
        by_scene.setdefault(_sanitize_scene_label(item.get("scene"), "日常养育"), []).append(text)
    return {"available": bool(by_scene), "by_scene": by_scene}


def _valid_card_ids(card_ids: list[str], cards: dict[str, dict]) -> list[str]:
    """确保推荐微卡 ID 100% 存在且在 training_cards.json 中处于启用状态（0 死链）。"""
    valid: list[str] = []
    for cid in card_ids:
        card = cards.get(cid)
        if card is not None and card.get("enabled", True) and cid not in valid:
            valid.append(cid)
    return valid


def _compute_factor_profile(
    effective_records: list[dict],
    model: dict,
    *,
    available: bool = True,
) -> tuple[list[dict], dict[str, int]]:
    """按单源透明权重计算 CL-01~CL-07 -> LF-A~LF-E 5 维负荷（保留 0 分平静记录）。"""
    scene_clusters = model["scene_clusters"]
    latent_factors = model["latent_factors"]
    cluster_weights = model["cluster_to_factor_weights"]
    fallback_cluster = DEFAULT_CLUSTER_ID if DEFAULT_CLUSTER_ID in scene_clusters else next(iter(scene_clusters))

    cluster_loads: dict[str, float] = {code: 0.0 for code in scene_clusters}
    cluster_counts: dict[str, int] = {code: 0 for code in scene_clusters}

    for rec in effective_records:
        tension, measured = _parse_intensity(rec.get("intensity"))
        cluster_id = str(rec.get("cluster_id") or fallback_cluster)
        if cluster_id not in scene_clusters:
            cluster_id = fallback_cluster
        if measured and rec.get("has_intensity", True):
            cluster_loads[cluster_id] += tension / 10.0
        cluster_counts[cluster_id] += 1

    if not available:
        empty_profile = [
            {
                "code": factor_code,
                "label": spec["label"],
                "load_index": 0.0,
                "relative_share": 0.0,
                "contributing_clusters": [],
                "non_diagnostic": True,
                "available": False,
            }
            for factor_code, spec in latent_factors.items()
        ]
        return empty_profile, cluster_counts

    factor_loads: dict[str, float] = {code: 0.0 for code in latent_factors}
    factor_sources: dict[str, list[str]] = {code: [] for code in latent_factors}
    for cluster_id, load_val in cluster_loads.items():
        if load_val <= 0:
            continue
        for factor_code, weight in (cluster_weights.get(cluster_id) or {}).items():
            if weight <= 0 or factor_code not in factor_loads:
                continue
            factor_loads[factor_code] += load_val * weight
            if cluster_id not in factor_sources[factor_code]:
                factor_sources[factor_code].append(cluster_id)

    total_factor_load = sum(factor_loads.values())
    five_factor_profile = []
    for factor_code, spec in latent_factors.items():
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
                "available": True,
            }
        )
    return five_factor_profile, cluster_counts


def _build_pattern_map(
    effective_records: list[dict],
    checkins: list[dict],
    cards: dict[str, dict],
    unlock_stage: str,
    *,
    window_days: int = WINDOW_DAYS,
    routing: dict | None = None,
    conn=None,
) -> dict:
    """构建 4 模块结构化《个人养育压力模式图谱》与 CL-01~CL-07 -> LF-A~LF-E 单源透明权重映射。"""
    model = routing or get_routing_model(conn=conn)
    scene_clusters = model["scene_clusters"]
    latent_factors = model["latent_factors"]
    fallback_cluster = DEFAULT_CLUSTER_ID if DEFAULT_CLUSTER_ID in scene_clusters else next(iter(scene_clusters))

    # 1. 高频耗电时空 Top 2（存在核心育儿场景记录时，排除纯温度快记占位）
    window_buckets: dict[tuple[str, str, str], list[int]] = {}
    observations = [r for r in effective_records if r.get("has_intensity", True)]
    for rec in _ranking_records(observations):
        tension, measured = _parse_intensity(rec.get("intensity"))
        if not measured:
            continue
        cluster_id = str(rec.get("cluster_id") or fallback_cluster)
        if cluster_id not in scene_clusters:
            cluster_id = fallback_cluster
        slot = str(rec.get("slot") or "daytime")
        scene = str(rec.get("scene") or scene_clusters[cluster_id]["label"])
        window_buckets.setdefault((scene, slot, cluster_id), []).append(tension)

    ranked_windows = []
    for (scene, slot, cluster_id), tensions in window_buckets.items():
        drain_score = round(sum(t / 10.0 for t in tensions), 2)
        ranked_windows.append(
            {
                "scene": scene,
                "slot": slot,
                "slot_label": SLOT_LABELS.get(slot, slot),
                "cluster_id": cluster_id,
                "cluster_label": scene_clusters[cluster_id]["label"],
                "count": len(tensions),
                "median_intensity": _clean(_median(tensions)),
                "drain_score": drain_score,
            }
        )
    ranked_windows.sort(key=lambda item: (-item["drain_score"], -item["count"], item["scene"], item["slot"]))
    top_drain_windows = ranked_windows[:2]

    # 2. 5 维非诊断结构 LF-A ~ LF-E（严格要求 >= 3 条有效记录防噪，严禁合并单一临床总分）
    five_factor_available = len(effective_records) >= INITIAL_PREVIEW_THRESHOLD
    five_factor_profile, cluster_counts = _compute_factor_profile(
        effective_records,
        model,
        available=five_factor_available,
    )

    # 3. 实测降温最有效 2 张卡与已做对的保护力量
    top_cards = _top_cooling_cards(checkins, cards, limit=2)
    strengths = []
    if effective_records:
        strengths.append(f"近 {window_days} 天你留下了 {len(effective_records)} 次真实记录，愿意在紧绷时刻停下来觉察自己本身就是保护力量。")
    if checkins:
        strengths.append(f"你已完成 {len(checkins)} 次微练习，说明在压力来袭时你已经开始练习先稳住自己。")
    if not strengths:
        strengths.append("愿意打开图谱看看自己的节奏，已经是松动消耗循环的第一步。")

    # 4. 未来 2 周极轻微调路线
    factor_keys = list(latent_factors)
    primary_factor = max(five_factor_profile, key=lambda item: (item["load_index"], -factor_keys.index(item["code"])))
    primary_code = primary_factor["code"] if primary_factor["load_index"] > 0 else "LF-A"
    primary_spec = latent_factors[primary_code]
    week1_cards = _valid_card_ids(list(primary_spec["card_ids"]), cards)
    week2_fallback = _valid_card_ids(list(latent_factors["LF-E"]["card_ids"]), cards)
    week2_cards = _valid_card_ids([item["card_id"] for item in top_cards], cards) or week2_fallback
    two_week_micro_route = {
        "stage": unlock_stage,
        "week_1": {
            "focus_factor_code": primary_code,
            "focus_factor_label": primary_spec["label"],
            "micro_action": primary_spec["week1_step"],
            "suggested_card_ids": week1_cards,
        },
        "week_2": {
            "focus_factor_code": "LF-E",
            "focus_factor_label": latent_factors["LF-E"]["label"],
            "micro_action": (
                "把第 1 周最顺手的那 1 个小动作放进高频时段前 3 分钟；若仍有摩擦，允许自己事后用 2 句话做低压力修复，不需要零犯错。"
            ),
            "suggested_card_ids": week2_cards,
        },
        "note": "每次只松动 1 个低后果日常细节，保留用心，先稳住自己再回应孩子。",
    }

    boundary_notice = (
        PATTERN_BOUNDARY_NOTICE
        if window_days == WINDOW_DAYS
        else PATTERN_BOUNDARY_NOTICE.replace("近 30 天", f"近 {window_days} 天")
    )

    return {
        "title": "个人养育压力模式图谱",
        "unlock_stage": unlock_stage,
        "five_factor_available": five_factor_available,
        "five_factor_reason": (
            ""
            if five_factor_available
            else f"有效记录满 {INITIAL_PREVIEW_THRESHOLD} 条后点亮 5 维压力分布，避免单次波动以偏概全。"
        ),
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
            "boundary_notice": boundary_notice,
        },
    }


def _pick_top_scene(records: list[dict]) -> str:
    if not records:
        return ""
    candidates = _ranking_records(records)
    counts: dict[str, int] = {}
    max_level: dict[str, int] = {}
    for rec in candidates:
        scene = str(rec.get("scene") or "").strip()
        if not scene:
            continue
        counts[scene] = counts.get(scene, 0) + 1
        lvl, _ = _parse_intensity(rec.get("intensity"), default=0)
        if scene not in max_level or lvl > max_level[scene]:
            max_level[scene] = lvl
    if not counts:
        return ""
    return min(counts, key=lambda scene: (-counts[scene], -max_level.get(scene, 0), scene))


def _record_preview_summary(rec: dict) -> str:
    raw = str(rec.get("raw_text") or "").strip()
    if raw:
        return raw if len(raw) <= 36 else raw[:35] + "…"
    emo = str(rec.get("emotion_text") or "").strip()
    if emo:
        return emo[:36]
    return str(rec.get("scene") or GENERIC_THERMOMETER_SCENE)[:36]


def _build_period_series(effective_records: list[dict], start: date, end: date, window_days: int) -> dict:
    by_day: dict[str, list[dict]] = {}
    for rec in effective_records:
        day_iso = str(rec.get("event_date") or "")
        if day_iso:
            by_day.setdefault(day_iso, []).append(rec)

    days: list[dict] = []
    cursor = start
    while cursor <= end:
        day_iso = cursor.isoformat()
        day_recs = sorted(by_day.get(day_iso, []), key=lambda r: str(r.get("event_ts") or ""), reverse=True)
        levels = [int(r["intensity"]) for r in day_recs if r.get("has_intensity")]
        previews = [
            {
                "id": str(r.get("id") or ""),
                "source_kind": str(r.get("source_kind") or ""),
                "scene": str(r.get("scene") or GENERIC_THERMOMETER_SCENE),
                "intensity": int(r["intensity"]) if r.get("has_intensity") else None,
                "slot": str(r.get("slot") or "daytime"),
                "summary": _record_preview_summary(r),
            }
            for r in day_recs[:3]
        ]
        days.append(
            {
                "date": day_iso,
                "count": len(day_recs),
                "median_intensity": _clean(_median(levels)) if levels else None,
                "min_intensity": min(levels) if levels else None,
                "max_intensity": max(levels) if levels else None,
                "top_scene": _pick_top_scene(day_recs),
                "records_preview": previews,
            }
        )
        cursor += timedelta(days=1)

    return {
        "available": bool(effective_records),
        "window_days": window_days,
        "start_date": start.isoformat(),
        "end_date": end.isoformat(),
        "days": days,
    }


def _build_hourly_drain_profile(effective_records: list[dict]) -> dict:
    by_slot: dict[str, list[dict]] = {key: [] for key, _label, _hours in SLOT_SPECS}
    for rec in effective_records:
        slot_key = str(rec.get("slot") or "daytime")
        if slot_key not in by_slot:
            slot_key = "daytime"
        by_slot[slot_key].append(rec)

    slots: list[dict] = []
    for slot_key, label, hours in SLOT_SPECS:
        slot_recs = by_slot[slot_key]
        levels = [int(r["intensity"]) for r in slot_recs if r.get("has_intensity")]
        drain_score = round(sum(lvl / 10.0 for lvl in levels), 2)
        slots.append(
            {
                "slot": slot_key,
                "label": label,
                "hours": hours,
                "count": len(slot_recs),
                "median_intensity": _clean(_median(levels)) if levels else None,
                "drain_score": drain_score,
                "top_scene": _pick_top_scene(slot_recs),
            }
        )
    return {
        "available": bool(effective_records),
        "slots": slots,
    }


def _build_previous_period_comparison(
    effective_records: list[dict],
    previous_effective_records: list[dict],
    window_days: int,
    routing: dict,
) -> dict:
    curr_count = len(effective_records)
    prev_count = len(previous_effective_records)
    curr_levels = [int(r["intensity"]) for r in effective_records if r.get("has_intensity")]
    prev_levels = [int(r["intensity"]) for r in previous_effective_records if r.get("has_intensity")]
    curr_med = _clean(_median(curr_levels)) if curr_levels else None
    prev_med = _clean(_median(prev_levels)) if prev_levels else None

    if curr_count < INITIAL_PREVIEW_THRESHOLD or prev_count < INITIAL_PREVIEW_THRESHOLD:
        return {
            "available": False,
            "window_days": window_days,
            "reason": f"当前和上一个 {window_days} 天均需满 {INITIAL_PREVIEW_THRESHOLD} 条有效记录后再做周期对照。",
            "current_record_count": curr_count,
            "previous_record_count": prev_count,
            "current_median_intensity": curr_med,
            "previous_median_intensity": prev_med,
            "median_delta": None,
            "factor_deltas": [],
        }

    curr_profile, _ = _compute_factor_profile(effective_records, routing, available=True)
    prev_profile, _ = _compute_factor_profile(previous_effective_records, routing, available=True)
    prev_by_code = {item["code"]: item for item in prev_profile}
    factor_deltas = []
    for curr_item in curr_profile:
        code = curr_item["code"]
        prev_item = prev_by_code.get(code, {})
        c_pct = int(round(float(curr_item.get("relative_share") or 0.0) * 100))
        p_pct = int(round(float(prev_item.get("relative_share") or 0.0) * 100))
        factor_deltas.append(
            {
                "code": code,
                "label": curr_item["label"],
                "current_pct": c_pct,
                "previous_pct": p_pct,
                "delta_pct": c_pct - p_pct,
            }
        )

    median_delta = _clean(float(curr_med) - float(prev_med)) if (curr_med is not None and prev_med is not None) else None
    return {
        "available": True,
        "window_days": window_days,
        "reason": "",
        "current_record_count": curr_count,
        "previous_record_count": prev_count,
        "current_median_intensity": curr_med,
        "previous_median_intensity": prev_med,
        "median_delta": median_delta,
        "factor_deltas": factor_deltas,
    }


_DEFAULT_SELF_CHECK_TITLES: dict[str, str] = {
    "1": "小岔子就怀疑自己",
    "2": "公开场合怕被评判",
    "3": "睡前反复回放失误",
    "4": "忍不住处处纠偏接管",
    "5": "立满“必须”清单",
    "6": "价值全押在娃表现上",
    "7": "职场育儿都要满分",
    "8": "一直忍到爆发又内疚",
    "9": "标准不同不敢放手",
    "pp_cell_01_outcome_self_worth": "小岔子就怀疑自己",
    "pp_cell_02_public_crying_shame": "公开场合怕被评判",
    "pp_cell_03_bedtime_self_replay": "睡前反复回放失误",
    "pp_cell_04_homework_micro_correct": "忍不住处处纠偏接管",
    "pp_cell_05_rigid_must_list": "立满“必须”清单",
    "pp_cell_06_single_value_basket": "价值全押在娃表现上",
    "pp_cell_07_work_parenting_squeeze": "职场育儿都要满分",
    "pp_cell_08_suppress_then_explode": "一直忍到爆发又内疚",
    "pp_cell_09_family_handoff_fear": "标准不同不敢放手",
}
_PIE_PAIR_RE = re.compile(r"([^、,，;；\s]+?)\s*(\d+(?:\.\d+)?)\s*%")
_ID_TS_RE = re.compile(r"(?:^|[-_])(\d{10,13})(?:[-_]|$)")


def _chronological_order(items: list[dict]) -> list[dict]:
    """按 ISO 时间戳或嵌入毫秒 ID 排成从早到晚；无时间戳时保持原始顺序。"""
    if len(items) <= 1:
        return list(items)
    iso_keys = []
    for idx, item in enumerate(items):
        raw_ts = item.get("created_at") or item.get("saved_at") or item.get("timestamp") or item.get("date")
        parsed = _parse_moment(raw_ts) if raw_ts and re.match(r"^\d{4}-\d{2}-\d{2}", str(raw_ts)) else None
        iso_keys.append((parsed, idx))
    if all(parsed is not None for parsed, _ in iso_keys):
        return [items[idx] for _, idx in sorted(iso_keys, key=lambda pair: (pair[0], pair[1]))]

    id_keys = []
    for idx, item in enumerate(items):
        m = _ID_TS_RE.search(str(item.get("id") or ""))
        id_keys.append((int(m.group(1)) if m else None, idx))
    if all(ts is not None for ts, _ in id_keys):
        return [items[idx] for _, idx in sorted(id_keys, key=lambda pair: (pair[0], pair[1]))]

    return list(items)


def _extract_pie_weights(entry: dict) -> dict[str, int]:
    weights: dict[str, int] = {}
    raw_weights = entry.get("weights")
    if isinstance(raw_weights, dict):
        for k, v in raw_weights.items():
            if not isinstance(v, bool) and isinstance(v, (int, float)):
                label = str(k).strip()
                if label:
                    weights[label] = int(round(float(v)))
        if weights:
            return weights
    raw_slices = entry.get("slices")
    if isinstance(raw_slices, list):
        for sl in raw_slices:
            if not isinstance(sl, dict):
                continue
            label = str(sl.get("label") or sl.get("name") or "").strip()
            val = sl.get("pct") if sl.get("pct") is not None else sl.get("weight")
            if label and not isinstance(val, bool) and isinstance(val, (int, float)):
                weights[label] = int(round(float(val)))
        if weights:
            return weights
    summary = str(entry.get("summary") or "")
    for label, pct_str in _PIE_PAIR_RE.findall(summary):
        clean_label = label.strip("：:()（）")
        if clean_label:
            weights[clean_label] = int(round(float(pct_str)))
    return weights


def _format_pie_summary(weights: dict[str, int]) -> str:
    return "、".join(f"{k} {v}%" for k, v in weights.items())


def _normalize_weights_pct(raw_map: dict) -> dict[str, int]:
    cleaned: dict[str, float] = {}
    for k, v in (raw_map or {}).items():
        if not isinstance(v, bool) and isinstance(v, (int, float)) and v >= 0:
            label = str(k).strip()
            if label:
                cleaned[label] = float(v)
    total = sum(cleaned.values())
    if total <= 0:
        return {}
    if abs(total - 100.0) <= 1.0:
        return {k: int(round(v)) for k, v in cleaned.items()}
    return {k: int(round((v / total) * 100.0)) for k, v in cleaned.items()}


def _build_pie_shift(state: dict) -> dict:
    raw_snaps = [item for item in (state.get("pie_snapshots") or []) if isinstance(item, dict)]
    snap_count = len(raw_snaps)
    if snap_count >= 2:
        ordered = _chronological_order(raw_snaps)
        earliest, latest = ordered[0], ordered[-1]
        e_weights = _extract_pie_weights(earliest)
        l_weights = _extract_pie_weights(latest)
        earliest_summary = str(earliest.get("summary") or "").strip() or _format_pie_summary(e_weights)
        latest_summary = str(latest.get("summary") or "").strip() or _format_pie_summary(l_weights)
        labels = list(dict.fromkeys([*e_weights.keys(), *l_weights.keys()]))
        deltas = [
            {
                "label": lbl,
                "earliest_pct": e_weights.get(lbl, 0),
                "latest_pct": l_weights.get(lbl, 0),
                "delta_pct": l_weights.get(lbl, 0) - e_weights.get(lbl, 0),
            }
            for lbl in labels
        ]
        return {
            "available": True,
            "snapshot_count": snap_count,
            "earliest_summary": earliest_summary,
            "latest_summary": latest_summary,
            "deltas": deltas,
        }

    now_w = _normalize_weights_pct(state.get("value_weights") if isinstance(state.get("value_weights"), dict) else {})
    des_w = _normalize_weights_pct(state.get("desired_value_weights") if isinstance(state.get("desired_value_weights"), dict) else {})
    if now_w and des_w:
        labels = list(dict.fromkeys([*now_w.keys(), *des_w.keys()]))
        deltas = [
            {
                "label": lbl,
                "earliest_pct": now_w.get(lbl, 0),
                "latest_pct": des_w.get(lbl, 0),
                "delta_pct": des_w.get(lbl, 0) - now_w.get(lbl, 0),
            }
            for lbl in labels
        ]
        return {
            "available": True,
            "snapshot_count": snap_count,
            "earliest_summary": _format_pie_summary(now_w),
            "latest_summary": _format_pie_summary(des_w),
            "deltas": deltas,
        }

    single_summary = ""
    if snap_count == 1:
        single_summary = str(raw_snaps[0].get("summary") or "").strip() or _format_pie_summary(_extract_pie_weights(raw_snaps[0]))
    return {
        "available": False,
        "snapshot_count": snap_count,
        "earliest_summary": single_summary,
        "latest_summary": single_summary,
        "deltas": [],
    }


def _first_numeric(entry: dict, keys: tuple[str, ...]) -> float | None:
    for key in keys:
        if key not in entry:
            continue
        val = entry[key]
        if val is None or isinstance(val, bool):
            continue
        try:
            num = float(val)
        except (TypeError, ValueError, OverflowError):
            continue
        if 0.0 <= num <= 10.0:
            return num
    return None


def _build_experiment_evidence(state: dict) -> dict:
    raw_items = state.get("imperfection_list") or []
    completed_count = 0
    pending_count = 0
    exp_sevs: list[float] = []
    act_sevs: list[float] = []
    sev_drops: list[float] = []
    exp_dists: list[float] = []
    act_dists: list[float] = []
    dist_drops: list[float] = []

    exp_keys = {
        "expectedSeverity", "expected_severity", "worryScore", "worry_score",
        "afterRecorded", "after_recorded", "afterWorrySet", "after_worry_set",
        "actualSeverity", "actual_severity", "actual_scale", "worry_scale",
    }
    for item in raw_items:
        if not isinstance(item, dict):
            continue
        is_experiment = item.get("kind") == "experiment" or any(k in item for k in exp_keys)
        if not is_experiment:
            continue
        exp_sev = _first_numeric(item, ("worry_scale", "expectedSeverity", "expected_severity", "worryScore", "worry_score"))
        exp_dist = _first_numeric(item, ("expectedDistress", "expected_distress"))
        act_sev = _first_numeric(item, ("actual_scale", "actualSeverity", "actual_severity", "afterWorryScore", "after_worry_score"))
        act_dist = _first_numeric(item, ("actualDistress", "actual_distress"))
        after_flag = (
            item.get("afterRecorded")
            if "afterRecorded" in item
            else item.get("after_recorded")
            if "after_recorded" in item
            else item.get("afterWorrySet")
            if "afterWorrySet" in item
            else item.get("after_worry_set")
        )
        is_completed = bool(after_flag) if after_flag is not None else (act_sev is not None or act_dist is not None)

        if exp_sev is not None:
            exp_sevs.append(exp_sev)
        if exp_dist is not None:
            exp_dists.append(exp_dist)

        if is_completed:
            completed_count += 1
            if act_sev is not None:
                act_sevs.append(act_sev)
                if exp_sev is not None:
                    sev_drops.append(exp_sev - act_sev)
            if act_dist is not None:
                act_dists.append(act_dist)
                if exp_dist is not None:
                    dist_drops.append(exp_dist - act_dist)
        else:
            pending_count += 1

    def _avg(values: list[float]) -> float | None:
        return round(sum(values) / len(values), 1) if values else None

    return {
        "available": bool(completed_count > 0 or pending_count > 0),
        "completed_count": completed_count,
        "pending_count": pending_count,
        "avg_expected_severity": _avg(exp_sevs),
        "avg_actual_severity": _avg(act_sevs),
        "avg_severity_drop": _avg(sev_drops),
        "avg_expected_distress": _avg(exp_dists),
        "avg_actual_distress": _avg(act_dists),
        "avg_distress_drop": _avg(dist_drops),
    }


def _build_referee_volume_trend(state: dict) -> dict:
    raw_items = [item for item in (state.get("referee_rewrites") or []) if isinstance(item, dict)]
    if not raw_items:
        return {
            "available": False,
            "count": 0,
            "avg_volume": None,
            "latest_volume": None,
            "latest_reply": "",
        }
    ordered = _chronological_order(raw_items)
    volumes: list[int] = []
    for item in ordered:
        vol = _first_numeric(item, ("volume", "volume_to", "volumeTo"))
        if vol is not None:
            volumes.append(int(round(vol)))
    latest = ordered[-1]
    latest_vol_raw = _first_numeric(latest, ("volume", "volume_to", "volumeTo"))
    latest_vol = int(round(latest_vol_raw)) if latest_vol_raw is not None else (volumes[-1] if volumes else None)
    latest_reply = str(latest.get("reply") or latest.get("after") or "").strip()
    return {
        "available": True,
        "count": len(ordered),
        "avg_volume": round(sum(volumes) / len(volumes), 1) if volumes else None,
        "latest_volume": latest_vol,
        "latest_reply": latest_reply,
    }


def _self_check_title_map(conn=None) -> dict[str, str]:
    titles = dict(_DEFAULT_SELF_CHECK_TITLES)
    try:
        grid = load_content_json("parenting_perfectionism_grid.json", conn=conn) or {}
    except Exception:
        return titles
    for idx, cell in enumerate(grid.get("cells") or (), start=1):
        if not isinstance(cell, dict):
            continue
        title = str(cell.get("short_title") or cell.get("title") or "").strip()
        cid = str(cell.get("id") or "").strip()
        if title:
            titles[str(idx)] = title
            if cid:
                titles[cid] = title
    return titles


def _extract_checked_tiles(raw_entry, title_map: dict[str, str]) -> set[str]:
    tiles: set[str] = set()
    if isinstance(raw_entry, dict):
        if isinstance(raw_entry.get("grid"), dict):
            source_map = raw_entry["grid"]
            for k, checked in source_map.items():
                if checked is True:
                    label = title_map.get(str(k).strip(), str(k).strip())
                    if label:
                        tiles.add(label)
            return tiles
        for list_key in ("tiles", "selected_ids", "selectedIds", "checked"):
            if isinstance(raw_entry.get(list_key), list):
                for item in raw_entry[list_key]:
                    clean = str(item or "").strip()
                    if clean:
                        tiles.add(title_map.get(clean, clean))
                return tiles
        for k, checked in raw_entry.items():
            if checked is True:
                clean_k = str(k).strip()
                if clean_k in title_map:
                    tiles.add(title_map[clean_k])
    elif isinstance(raw_entry, list):
        for item in raw_entry:
            clean = str(item or "").strip()
            if clean:
                tiles.add(title_map.get(clean, clean))
    return tiles


def _build_self_check_diff(state: dict, conn=None) -> dict:
    title_map = _self_check_title_map(conn=conn)
    raw_history = [item for item in (state.get("self_check_history") or []) if isinstance(item, (dict, list))]
    history_count = len(raw_history)
    dict_history = [item for item in raw_history if isinstance(item, dict)]
    ordered_history = _chronological_order(dict_history) if len(dict_history) == history_count else raw_history

    current_grid = state.get("self_check_grid") if isinstance(state.get("self_check_grid"), dict) else {}
    has_current_grid = bool(current_grid)

    if history_count >= 2:
        earliest_set = _extract_checked_tiles(ordered_history[0], title_map)
        latest_set = _extract_checked_tiles(ordered_history[-1], title_map)
        return {
            "available": True,
            "history_count": history_count,
            "eased_tiles": sorted(earliest_set - latest_set),
            "new_tiles": sorted(latest_set - earliest_set),
            "steady_tiles": sorted(earliest_set & latest_set),
        }
    if history_count == 1 and has_current_grid:
        earliest_set = _extract_checked_tiles(ordered_history[0], title_map)
        latest_set = _extract_checked_tiles(current_grid, title_map)
        return {
            "available": True,
            "history_count": history_count,
            "eased_tiles": sorted(earliest_set - latest_set),
            "new_tiles": sorted(latest_set - earliest_set),
            "steady_tiles": sorted(earliest_set & latest_set),
        }
    return {
        "available": False,
        "history_count": history_count,
        "eased_tiles": [],
        "new_tiles": [],
        "steady_tiles": [],
    }


def _workshop_excerpt(value, limit: int) -> str:
    if not isinstance(value, str):
        return ""
    masked, _ = mask_identifiers(value)
    return " ".join(masked.split())[:limit]


def _workshop_entries(state: dict, key: str) -> list[dict]:
    """兼容旧版纯文本记录与两种保存时间拼写；不从自由文本推断复盘结果。"""
    raw = state.get(key)
    entries = []
    for item in raw if isinstance(raw, list) else ():
        if isinstance(item, str) and item.strip():
            item = {"text": item}
        if not isinstance(item, dict) or not item:
            continue
        saved = item.get("saved_at") or item.get("savedAt") or item.get("created_at") or item.get("date")
        entries.append({**item, "saved_at": _workshop_excerpt(saved, 40)})
    return _chronological_order(entries)


def _marked(item: dict, *keys: str) -> bool:
    return any(item.get(key) is True for key in keys)


def _has_nonempty_list(item: dict, *keys: str) -> bool:
    for key in keys:
        val = item.get(key)
        if isinstance(val, list) and any(str(v or "").strip() for v in val):
            return True
    return False


def _has_nonempty_str(item: dict, *keys: str) -> bool:
    return any(isinstance(item.get(key), str) and item.get(key).strip() for key in keys)


def _build_prevention_summary(state: dict) -> dict:
    entries = _workshop_entries(state, "prevention_notes")
    comparisons = [e for e in entries if e.get("kind") in ("comparison", "compare")]
    handoffs = [e for e in entries if e.get("kind") == "handoff"]
    drops = []
    for entry in comparisons:
        before = _first_numeric(entry, ("before", "before_temp", "beforeTemp"))
        after = _first_numeric(entry, ("after", "after_temp", "afterTemp"))
        if before is not None and after is not None:
            drops.append(before - after)
    worked_statuses = {"worked", "held_line", "rested_ten_min"}
    return {
        "available": bool(entries),
        "total_count": len(entries),
        "comparison_count": len(comparisons),
        "comparison_avg_drop": round(sum(drops) / len(drops), 1) if drops else None,
        "handoff_count": len(handoffs),
        "handoff_worked_count": sum(
            _marked(e, "worked", "handoff_worked", "handoffWorked", "bottom_line_kept", "bottomLineKept",
                    "rested_more", "restedMore")
            or (e.get("review_status") in worked_statuses)
            or (e.get("reviewStatus") in worked_statuses)
            for e in handoffs
        ),
        "latest_saved_at": entries[-1]["saved_at"] if entries else "",
    }


def _build_repair_summary(state: dict) -> dict:
    entries = _workshop_entries(state, "repair_records")
    latest = entries[-1] if entries else {}
    sentence = (
        latest.get("sentence")
        or latest.get("repair_sentence")
        or latest.get("repairSentence")
        or latest.get("full_phrase")
        or latest.get("fullPhrase")
        or latest.get("step1_ack")
        or latest.get("step1Ack")
        or latest.get("kind_reply")
        or latest.get("text")
    )
    return {
        "available": bool(entries),
        "total_count": len(entries),
        "warmth_count": sum(
            _marked(e, "warmth", "warmed", "no_self_blame", "noSelfBlame", "stopped_blame", "stoppedBlame")
            or _has_nonempty_list(e, "warmth_tags", "warmthTags")
            or _has_nonempty_str(e, "warmth_note", "warmthNote")
            for e in entries
        ),
        "latest_sentence": _workshop_excerpt(sentence, 60),
        "latest_saved_at": latest.get("saved_at", ""),
    }


def _build_bedtime_summary(state: dict) -> dict:
    entries = _workshop_entries(state, "bedtime_closures")
    steady = []
    for entry in reversed(entries):
        excerpt = _workshop_excerpt(entry.get("steady_thing") or entry.get("steadyThing"), 60)
        if excerpt:
            steady.append(excerpt)
            if len(steady) == 3:
                break
    return {
        "available": bool(entries),
        "total_count": len(entries),
        "drawer_put_count": sum(_marked(e, "drawer_put", "drawerPut") for e in entries),
        "morning_checked_count": sum(
            _marked(e, "morning_checked", "morningChecked")
            or _has_nonempty_str(e, "morning_status", "morningStatus")
            for e in entries
        ),
        "recent_steady_things": steady,
    }


def _build_rule_summary(state: dict) -> dict:
    entries = _workshop_entries(state, "rule_rewrites")
    guides = [e for e in entries if e.get("kind") == "guide"]
    latest = guides[-1] if guides else {}
    return {
        "available": bool(entries),
        "total_count": len(entries),
        "guide_count": len(guides),
        "error_layer_count": sum(e.get("kind") in ("error", "error_layer") for e in entries),
        "latest_guide": _workshop_excerpt(latest.get("flexible_guide") or latest.get("flexibleGuide") or latest.get("guide"), 80),
    }


def _assessment_longitudinal_diff(comparisons: list[dict]) -> dict:
    scales = []
    for pair in comparisons:
        delta = pair["score_delta"]
        scales.append({
            "worksheet_id": pair["worksheet_id"],
            "scale_title": pair["worksheet_title"],
            "latest_score": pair["latest_score"],
            "previous_score": pair["earliest_score"],
            "delta": delta,
            "days_apart": pair["days_apart"],
            "direction_label": "分数上升" if delta > 0 else "分数下降" if delta < 0 else "分数持平",
        })
    return {"available": bool(scales), "comparable_count": len(scales), "scales": scales}


def _build_workshop_reflection_summary(
    perfectionism_state: dict,
    checkins: list[dict],
    cards: dict[str, dict],
    *,
    comparisons: list[dict] | None = None,
    conn=None,
) -> dict:
    state = _submitted_workshop_state(perfectionism_state) if isinstance(perfectionism_state, dict) else {}
    return {
        "pie_shift": _build_pie_shift(state),
        "experiment_evidence": _build_experiment_evidence(state),
        "referee_volume_trend": _build_referee_volume_trend(state),
        "self_check_diff": _build_self_check_diff(state, conn=conn),
        "top_effective_cards": _top_cooling_cards(checkins, cards, limit=3),
        "prevention_summary": _build_prevention_summary(state),
        "repair_summary": _build_repair_summary(state),
        "bedtime_summary": _build_bedtime_summary(state),
        "rule_summary": _build_rule_summary(state),
        "assessment_longitudinal_diff": _assessment_longitudinal_diff(comparisons or []),
    }


def _live_safety(user_id: str, conn) -> tuple[bool, dict]:
    from services.unified_risk_engine import get_user_safety_state

    assessment = get_user_safety_state(user_id, conn=conn)
    state = assessment.get("safety_state") or {}
    suppression = assessment["commerce_suppression"]
    until = _parse_moment(state.get("cooldown_until_iso"))
    if until is None and suppression.get("scope") == "global_72h_cooldown":
        until = _parse_moment(suppression.get("until_iso"))
    # An expired timestamp can remain on disk pending acknowledgement.
    support = (
        assessment.get("show_support_first") is True
        or assessment.get("risk_tier") == "high"
        or assessment.get("risk_level") == "high"
        or state.get("current_tier") == "high"
        or (until is not None and until > datetime.now(timezone.utc))
    )
    return support, suppression


def _support_first(user_id: str, start: date, end: date, conn=None, *, live_safety=None) -> bool:
    start_iso, end_iso = _utc_bounds(start, end)
    with nullcontext(conn) if conn is not None else get_connection() as active_conn:
        if (live_safety if live_safety is not None else _live_safety(user_id, active_conn))[0]:
            return True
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


def _payment_ready() -> bool:
    return has_app_context() and commerce_payment_ready(current_app.config)


def _requires_entitlement(window_days: int, commerce_enabled: bool) -> bool:
    # The seven-day view is always free. Merchant downtime is not a paid grant.
    return commerce_enabled and window_days in (30, 90)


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
    window_days: int = WINDOW_DAYS,
    include_entitlement: bool = False,
    include_safety_state: bool = False,
    live_safety: tuple[bool, dict] | None = None,
) -> dict:
    """在单一数据库连接上一次性装载窗口内全部所需记录，杜绝多次开连接与重复扫表。"""
    days = parse_window_days(window_days)
    start, _ = _window(end, days)
    previous_start = start - timedelta(days=days)
    previous_end = start - timedelta(days=1)

    # 一次 SQL 读取当前 + 前一等长窗口全部日记（按日期下推，无 LIMIT 500 截断）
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

    thermo_rows = conn.execute(
        """
        SELECT id, intensity_level, emotion_label, brief_text, created_at
        FROM emotion_thermometer
        WHERE user_id = ? AND created_at >= ? AND created_at < ?
        ORDER BY created_at DESC
        """,
        (user_id, combined_start_iso, combined_end_iso),
    ).fetchall()
    thermometers: list[dict] = []
    previous_thermometers: list[dict] = []
    for item in rows_to_dicts(thermo_rows):
        d = _event_date(item)
        if start <= d <= end:
            thermometers.append(item)
        elif previous_start <= d <= previous_end:
            previous_thermometers.append(item)

    triage_rows = conn.execute(
        """
        SELECT id, module_type, source_id, data_json, created_at
        FROM records
        WHERE user_id = ? AND module_type IN ('perfectionism_grid', 'triage', 'home_triage')
          AND created_at >= ? AND created_at < ?
        ORDER BY created_at DESC
        """,
        (user_id, combined_start_iso, combined_end_iso),
    ).fetchall()
    triage_records: list[dict] = []
    previous_triage_records: list[dict] = []
    for item in rows_to_dicts(triage_rows):
        d = _event_date(item)
        if start <= d <= end:
            triage_records.append(item)
        elif previous_start <= d <= previous_end:
            previous_triage_records.append(item)

    checkin_rows = conn.execute(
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
        (user_id, combined_start_iso, combined_end_iso),
    ).fetchall()
    checkins: list[dict] = []
    previous_checkins: list[dict] = []
    for item in rows_to_dicts(checkin_rows):
        d = _event_date(item)
        if start <= d <= end:
            checkins.append(item)
        elif previous_start <= d <= previous_end:
            previous_checkins.append(item)

    worksheet_compare, comparisons = _worksheet_compare(_load_assessments(user_id, conn=conn))
    cards = _cards(conn=conn)
    routing = get_routing_model(conn=conn)
    perfectionism_state, state_updated_at = _load_perfectionism_state_with_meta(conn, user_id)
    custom_scenes = _extract_custom_scenes(perfectionism_state, routing)
    if live_safety is None:
        live_safety = _live_safety(user_id, conn)
    support_first = _support_first(user_id, start, end, conn=conn, live_safety=live_safety)
    effective_records = _build_effective_records(
        diaries,
        thermometers,
        triage_records,
        checkins,
        perfectionism_state=perfectionism_state,
        window_start=start,
        window_end=end,
        state_updated_at=state_updated_at,
        routing=routing,
        custom_scenes=custom_scenes,
        conn=conn,
    )
    previous_effective_records = _build_effective_records(
        previous_diaries,
        previous_thermometers,
        previous_triage_records,
        previous_checkins,
        perfectionism_state=perfectionism_state,
        window_start=previous_start,
        window_end=previous_end,
        state_updated_at=state_updated_at,
        routing=routing,
        custom_scenes=custom_scenes,
        conn=conn,
    )

    active_entitlement = _active_deep_report_entitlement(conn, user_id) if include_entitlement else None
    suppression = {"suppressed": False, "scope": "none", "until_iso": None}
    if include_safety_state:
        suppression = live_safety[1]

    return {
        "window_days": days,
        "start": start,
        "end": end,
        "diaries": diaries,
        "previous_diaries": previous_diaries,
        "thermometers": thermometers,
        "triage_records": triage_records,
        "effective_records": effective_records,
        "previous_effective_records": previous_effective_records,
        "checkins": checkins,
        "worksheet_compare": worksheet_compare,
        "worksheet_comparisons": comparisons,
        "cards": cards,
        "routing": routing,
        "perfectionism_state": perfectionism_state,
        "custom_scenes": custom_scenes,
        "support_first": support_first,
        "active_entitlement": active_entitlement,
        "suppression": suppression,
    }


def _preview_from_bundle(bundle: dict, *, commerce_enabled_flag: bool) -> dict:
    window_days = int(bundle.get("window_days") or WINDOW_DAYS)
    effective_records = bundle["effective_records"]
    previous_records = bundle.get("previous_effective_records") or bundle["previous_diaries"]
    diaries = bundle["diaries"]
    checkins = bundle["checkins"]
    cards = bundle["cards"]
    diaries_by_id = {item["id"]: item for item in diaries if item.get("id")}

    record_count = len(effective_records)
    threshold = _eligibility_threshold(window_days)
    stage = _unlock_stage(record_count, window_days)
    sections_available = []
    if record_count >= 1:
        sections_available.append("period_series")
        sections_available.append("hourly_drain_profile")
    if record_count >= SECTION_THRESHOLDS["scene_time"]["min_diaries"]:
        sections_available.append("scene_time")
        sections_available.append("pattern_map")
    if record_count >= SECTION_THRESHOLDS["scene_words"]["min_diaries"]:
        sections_available.append("scene_words")
    if _scene_cards(checkins, diaries_by_id, cards)["available"]:
        sections_available.append("scene_cards")
    if bundle["worksheet_compare"]["available"]:
        sections_available.append("worksheet_compare")
    if record_count >= INITIAL_PREVIEW_THRESHOLD and len(previous_records) >= SECTION_THRESHOLDS["vs_previous"]["min_records_previous_window"]:
        sections_available.append("vs_previous")

    entitled = bundle["active_entitlement"] is not None
    suppression = bundle["suppression"]
    show_support_first = bool(bundle["support_first"])
    payment_ready = commerce_enabled_flag and not (suppression.get("suppressed") or show_support_first)
    commerce_enabled = _requires_entitlement(window_days, payment_ready)

    return {
        "window_days": window_days,
        "eligible": record_count >= threshold,
        "record_count": record_count,
        "threshold": threshold,
        "initial_threshold": INITIAL_PREVIEW_THRESHOLD,
        "deepened_threshold": DEEPENED_THRESHOLD,
        "unlock_stage": stage,
        "sections_available": sections_available,
        "section_labels": {
            "period_series": "每日起伏与情绪轨迹",
            "hourly_drain_profile": "一日耗电时段分布",
            "scene_time": "什么时间、哪件事容易拉紧",
            "pattern_map": "个人压力模式图谱",
            "scene_words": "这些场景里常出现的感受",
            "scene_cards": "哪些练习对你更顺手",
            "worksheet_compare": "前后测评对比",
            "vs_previous": f"与上一个 {window_days} 天对照",
        },
        "entitled": entitled,
        "commerce_enabled": commerce_enabled,
        "payment_ready": payment_ready,
        "free_window_days": 7,
        "commerce_suppression": suppression,
        "show_support_first": show_support_first,
    }


def _preview_state_fingerprint(
    conn,
    user_id: str,
    end: date,
    commerce_enabled_flag: bool,
    window_days: int = WINDOW_DAYS,
) -> tuple:
    """轻量单查询指纹，用于 30s TTL 预览缓存命中判定，保证写入后立即可见、无脏读。"""
    row = conn.execute(
        """
        SELECT
            (SELECT COUNT(*) FROM emotion_diaries WHERE user_id = ?) AS d_cnt,
            (SELECT MAX(updated_at) FROM emotion_diaries WHERE user_id = ?) AS d_max,
            (SELECT COUNT(*) FROM emotion_thermometer WHERE user_id = ?) AS t_cnt,
            (SELECT MAX(updated_at) FROM emotion_thermometer WHERE user_id = ?) AS t_max,
            (SELECT COUNT(*) FROM checkins WHERE user_id = ? AND completed = 1) AS c_cnt,
            (SELECT COUNT(*) FROM checkins WHERE user_id = ?) AS c_all_cnt,
            (SELECT MAX(created_at) FROM checkins WHERE user_id = ?) AS c_max,
            (SELECT COUNT(*) FROM entitlements WHERE user_id = ? AND entitlement_type = 'deep_report') AS e_cnt,
            (SELECT MAX(updated_at) FROM entitlements WHERE user_id = ? AND entitlement_type = 'deep_report') AS e_max,
            (SELECT MAX(updated_at) FROM user_safety_states WHERE user_id = ?) AS s_max,
            (SELECT COUNT(*) FROM risk_review_records WHERE user_id = ?) AS r_cnt,
            (SELECT MAX(updated_at) FROM risk_review_records WHERE user_id = ?) AS r_max,
            (SELECT COUNT(*) FROM student_profiles WHERE user_id = ? AND (risk_level = 'high' OR requires_review = 1)) AS p_cnt,
            (SELECT COUNT(*) FROM feedback_results WHERE user_id = ? AND risk_level = 'high') AS f_cnt,
            (SELECT COUNT(*) FROM records WHERE user_id = ? AND module_type IN ('perfectionism_grid', 'triage', 'home_triage')) AS tr_cnt,
            (SELECT MAX(updated_at) FROM records WHERE user_id = ? AND module_type IN ('perfectionism_grid', 'triage', 'home_triage')) AS tr_max,
            (SELECT MAX(updated_at) FROM perfectionism_states WHERE user_id = ?) AS ps_max,
            (SELECT COUNT(*) FROM assessment_results WHERE user_id = ?) AS a_cnt,
            (SELECT MAX(created_at) FROM assessment_results WHERE user_id = ?) AS a_max
        """,
        (user_id,) * 19,
    ).fetchone()
    return (
        end.isoformat(),
        int(window_days),
        bool(commerce_enabled_flag),
        tuple(row[key] for key in row.keys()) if row is not None else (),
    )


def _snapshot_from_bundle(bundle: dict, *, conn=None) -> dict:
    window_days = int(bundle.get("window_days") or WINDOW_DAYS)
    start = bundle["start"]
    end = bundle["end"]
    diaries = bundle["diaries"]
    effective_records = bundle["effective_records"]
    previous_effective_records = bundle.get("previous_effective_records") or []
    checkins = bundle["checkins"]
    cards = bundle["cards"]
    routing = bundle.get("routing") or get_routing_model(conn=conn)
    perfectionism_state = bundle.get("perfectionism_state") or {}
    support_first = bool(bundle["support_first"])

    diaries_by_id = {item["id"]: item for item in diaries if item.get("id")}
    current_levels = [int(item["intensity"]) for item in effective_records if item.get("has_intensity")]
    previous_levels = [int(item["intensity"]) for item in previous_effective_records if item.get("has_intensity")]

    record_count = len(effective_records)
    threshold = _eligibility_threshold(window_days)
    stage = _unlock_stage(record_count, window_days)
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
    sections["worksheet_compare"] = bundle["worksheet_compare"]
    sections["vs_previous"] = _vs_previous(current_levels, previous_levels, window_days=window_days)
    sections["own_words"] = _own_words(diaries)

    pattern_map = _build_pattern_map(
        effective_records,
        checkins,
        cards,
        stage,
        window_days=window_days,
        routing=routing,
        conn=conn,
    )
    period_series = _build_period_series(effective_records, start, end, window_days)
    hourly_drain_profile = _build_hourly_drain_profile(effective_records)
    previous_period_comparison = _build_previous_period_comparison(
        effective_records,
        previous_effective_records,
        window_days,
        routing,
    )
    workshop_reflection_summary = _build_workshop_reflection_summary(
        perfectionism_state,
        checkins,
        cards,
        comparisons=bundle["worksheet_comparisons"],
        conn=conn,
    )
    plan_seed = [item["card_id"] for item in scene_cards.get("items", [])[:2]]
    return {
        "report_version": REPORT_VERSION,
        "window_days": window_days,
        "window": {"start": start.isoformat(), "end": end.isoformat(), "tz": TIMEZONE, "days": window_days},
        "eligibility": {
            "records": record_count,
            "threshold": threshold,
            "initial_threshold": INITIAL_PREVIEW_THRESHOLD,
            "deepened_threshold": DEEPENED_THRESHOLD,
            "unlock_stage": stage,
        },
        "safety": {"show_support_first": support_first},
        "sections": sections,
        "pattern_map": pattern_map,
        "period_series": period_series,
        "hourly_drain_profile": hourly_drain_profile,
        "previous_period_comparison": previous_period_comparison,
        "workshop_reflection_summary": workshop_reflection_summary,
        "plan_seed": {"card_ids": plan_seed},
    }


def _without_practice_prompts(value):
    """Suppress action plans in new and legacy snapshots; keep measured history unchanged."""
    if isinstance(value, list):
        return [_without_practice_prompts(item) for item in value]
    if not isinstance(value, dict):
        return value
    result = {}
    for key, item in value.items():
        if key in {"two_week_micro_route", "two_week_plan", "recommended_cards",
                   "recommended_card_ids", "suggested_card_ids", "next_steps", "micro_action"}:
            result[key] = {} if isinstance(item, dict) else [] if isinstance(item, list) else None
        else:
            result[key] = _without_practice_prompts(item)
    return result


def _apply_safety_overlay(snapshot: dict, support_first: bool) -> dict:
    if support_first:
        snapshot = _without_practice_prompts(snapshot)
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
    days = int(snapshot.get("window_days") or WINDOW_DAYS) if isinstance(snapshot, dict) else WINDOW_DAYS
    if days not in ALLOWED_WINDOW_DAYS:
        days = WINDOW_DAYS
    start, _ = _window(end, days)
    support_first = _support_first(user_id, start, end, conn=conn)
    return _apply_safety_overlay(snapshot, support_first)


def build_deep_report(
    user_id: str,
    end_date: str | None = None,
    conn=None,
    *,
    window_days: int = WINDOW_DAYS,
) -> dict:
    """单连接构建《个人养育压力模式图谱》快照结构。end_date 仅用于测试（YYYY-MM-DD）。"""
    days = parse_window_days(window_days)
    end = date.fromisoformat(end_date) if end_date else _today()
    with nullcontext(conn) if conn is not None else get_connection() as active_conn:
        bundle = _load_window_bundle(active_conn, user_id, end, window_days=days)
        snapshot = _snapshot_from_bundle(bundle, conn=active_conn)
        return _apply_safety_overlay(snapshot, bundle["support_first"])


def effective_record_progress(
    user_id: str | None,
    *,
    conn=None,
    end=None,
    effective_records=None,
    window_days: int = WINDOW_DAYS,
) -> dict:
    """Read the shared rolling-window, deduplicated diary/thermometer/triage progress."""
    days = parse_window_days(window_days)
    if effective_records is None:
        if not user_id:
            effective_records = []
        else:
            end = end or _today()
            start, end = _window(end, days)
            with nullcontext(conn) if conn is not None else get_connection() as active_conn:
                routing = get_routing_model(conn=active_conn)
                perfectionism_state, state_updated_at = _load_perfectionism_state_with_meta(active_conn, user_id)
                custom_scenes = _extract_custom_scenes(perfectionism_state, routing)
                effective_records = _build_effective_records(
                    _load_diaries(user_id, start, end, conn=active_conn),
                    _load_thermometers(user_id, start, end, conn=active_conn),
                    _load_triage_records(user_id, start, end, conn=active_conn),
                    _load_checkins(user_id, start, end, conn=active_conn),
                    perfectionism_state=perfectionism_state,
                    window_start=start,
                    window_end=end,
                    state_updated_at=state_updated_at,
                    routing=routing,
                    custom_scenes=custom_scenes,
                    conn=active_conn,
                )
    count = len(effective_records)
    return {
        "record_count": count,
        "initial_threshold": INITIAL_PREVIEW_THRESHOLD,
        "deepened_threshold": DEEPENED_THRESHOLD,
        "unlock_stage": _unlock_stage(count, days),
    }


def _prune_preview_cache(now_mono: float) -> None:
    expired = [
        key
        for key, (cached_at, _fp, _val) in _PREVIEW_CACHE.items()
        if now_mono - cached_at > PREVIEW_CACHE_TTL_SECONDS
    ]
    for key in expired:
        _PREVIEW_CACHE.pop(key, None)
    while len(_PREVIEW_CACHE) > PREVIEW_CACHE_MAX_ENTRIES:
        _PREVIEW_CACHE.popitem(last=False)


def build_preview(
    user_id: str,
    *,
    conn=None,
    bypass_cache: bool = False,
    window_days: int = WINDOW_DAYS,
) -> dict:
    """单连接返回解锁进度、可用章节、权益状态与安全熔断状态（带 30 秒 TTL 进程内有界 LRU 缓存）。"""
    days = parse_window_days(window_days)
    end = _today()
    commerce_flag = _payment_ready()
    now_mono = monotonic_time.monotonic()
    cache_key = f"{user_id}:{days}"

    with nullcontext(conn) if conn is not None else get_connection() as active_conn:
        # Safety is live, even when two transitions share updated_at or a cooldown expires in cache.
        live_safety = _live_safety(user_id, active_conn)
        fingerprint = None
        if not bypass_cache:
            try:
                fingerprint = (
                    _preview_state_fingerprint(active_conn, user_id, end, commerce_flag, days),
                    live_safety[0], tuple(sorted(live_safety[1].items())),
                )
            except Exception:
                fingerprint = None
            if fingerprint is not None:
                with _PREVIEW_CACHE_LOCK:
                    cached = _PREVIEW_CACHE.get(cache_key)
                    if cached is not None:
                        cached_at, cached_fp, cached_val = cached
                        if now_mono - cached_at <= PREVIEW_CACHE_TTL_SECONDS and cached_fp == fingerprint:
                            _PREVIEW_CACHE.move_to_end(cache_key)
                            return copy.deepcopy(cached_val)
                        if now_mono - cached_at > PREVIEW_CACHE_TTL_SECONDS:
                            _PREVIEW_CACHE.pop(cache_key, None)

        bundle = _load_window_bundle(
            active_conn,
            user_id,
            end,
            window_days=days,
            include_entitlement=True,
            include_safety_state=True,
            live_safety=live_safety,
        )
        preview = _preview_from_bundle(bundle, commerce_enabled_flag=commerce_flag)

    if not bypass_cache and fingerprint is not None:
        with _PREVIEW_CACHE_LOCK:
            _prune_preview_cache(now_mono)
            _PREVIEW_CACHE[cache_key] = (now_mono, fingerprint, copy.deepcopy(preview))
            _PREVIEW_CACHE.move_to_end(cache_key)
            while len(_PREVIEW_CACHE) > PREVIEW_CACHE_MAX_ENTRIES:
                _PREVIEW_CACHE.popitem(last=False)
    return preview


def _is_integrity_error(exc: Exception) -> bool:
    return isinstance(exc, sqlite3.IntegrityError) or exc.__class__.__name__ == "IntegrityError"


def _snapshot_source_key(today_key: str, window_days: int) -> str:
    return today_key if window_days == WINDOW_DAYS else f"{today_key}:w{window_days}"


def _persist_or_get_today_on_conn(
    conn,
    user_id: str,
    today_key: str,
    *,
    window_days: int = WINDOW_DAYS,
    bundle: dict | None = None,
    active_entitlement: dict | None = None,
) -> dict:
    days = parse_window_days(window_days)
    source_key = _snapshot_source_key(today_key, days)
    record_id = f"deep_report:{user_id}:{source_key}"
    existing = conn.execute(
        "SELECT data_json FROM records WHERE user_id = ? AND module_type = ? AND source_id = ? "
        "ORDER BY created_at DESC LIMIT 1",
        (user_id, RECORD_MODULE_TYPE, source_key),
    ).fetchone()
    if existing is not None:
        return json_loads(existing["data_json"], {}) or {}

    snapshot = (
        _snapshot_from_bundle(bundle, conn=conn)
        if bundle is not None
        else build_deep_report(user_id, today_key, conn=conn, window_days=days)
    )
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
                source_key,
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
                "window_days": days,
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
            (record_id, user_id, RECORD_MODULE_TYPE, source_key),
        ).fetchone()
        if reread is not None:
            return json_loads(reread["data_json"], {}) or {}
        raise
    return snapshot


def generate_or_get_today(user_id: str, *, conn=None, window_days: int = WINDOW_DAYS) -> dict:
    """当天已有同窗口快照就直接返回；没有就在单一连接内生成并持久化至 records。"""
    days = parse_window_days(window_days)
    today_key = _today().isoformat()
    with nullcontext(conn) if conn is not None else get_connection() as active_conn:
        snapshot = _persist_or_get_today_on_conn(active_conn, user_id, today_key, window_days=days)
        return with_current_safety(user_id, snapshot, conn=active_conn)


def generate_deep_report_for_request(
    user_id: str,
    *,
    commerce_enabled: bool,
    window_days: int = WINDOW_DAYS,
) -> tuple[str, dict | None]:
    """POST /api/deep-report 单连接统一入口：一次装载完成门槛、权益、生成落盘与安全叠加。"""
    days = parse_window_days(window_days)
    today = _today()
    today_key = today.isoformat()
    with get_connection() as conn:
        bundle = _load_window_bundle(
            conn,
            user_id,
            today,
            window_days=days,
            include_entitlement=True,
            include_safety_state=True,
        )
        preview = _preview_from_bundle(bundle, commerce_enabled_flag=commerce_enabled and _payment_ready())
        if not preview["eligible"]:
            return "not_eligible", preview
        if _requires_entitlement(days, commerce_enabled) and not preview["entitled"]:
            return "entitlement_required", None
        snapshot = _persist_or_get_today_on_conn(
            conn,
            user_id,
            today_key,
            window_days=days,
            bundle=bundle,
            active_entitlement=bundle["active_entitlement"],
        )
        return "ok", _apply_safety_overlay(snapshot, bool(bundle["support_first"]))


def get_latest(user_id: str, *, conn=None, window_days: int = WINDOW_DAYS) -> dict | None:
    days = parse_window_days(window_days)
    with nullcontext(conn) if conn is not None else get_connection() as active_conn:
        if days == WINDOW_DAYS:
            rows = active_conn.execute(
                "SELECT data_json, source_id FROM records "
                "WHERE user_id = ? AND module_type = ? "
                "  AND (source_id IS NULL OR source_id NOT LIKE '%:w%' OR source_id LIKE '%:w30') "
                "ORDER BY created_at DESC, id DESC LIMIT 20",
                (user_id, RECORD_MODULE_TYPE),
            ).fetchall()
        else:
            rows = active_conn.execute(
                "SELECT data_json, source_id FROM records "
                "WHERE user_id = ? AND module_type = ? AND source_id LIKE ? "
                "ORDER BY created_at DESC, id DESC LIMIT 20",
                (user_id, RECORD_MODULE_TYPE, f"%:w{days}"),
            ).fetchall()
            if not rows:
                rows = active_conn.execute(
                    "SELECT data_json, source_id FROM records "
                    "WHERE user_id = ? AND module_type = ? "
                    "  AND (source_id IS NULL OR source_id NOT LIKE '%:w%') "
                    "ORDER BY created_at DESC, id DESC LIMIT 30",
                    (user_id, RECORD_MODULE_TYPE),
                ).fetchall()
    for row in rows:
        parsed = json_loads(row["data_json"], {})
        if not isinstance(parsed, dict) or not parsed:
            continue
        snap_days = parsed.get("window_days")
        if snap_days is None:
            source_id = str(row["source_id"] or "")
            if source_id.endswith(":w7"):
                snap_days = 7
            elif source_id.endswith(":w90"):
                snap_days = 90
            else:
                snap_days = WINDOW_DAYS
        if int(snap_days) == days:
            return parsed
    return None


def get_latest_for_request(
    user_id: str,
    *,
    commerce_enabled: bool,
    window_days: int = WINDOW_DAYS,
) -> tuple[str, dict | None]:
    """GET /api/deep-report/latest 单连接统一入口：支持按窗口回看且已购历史快照期满后永久可读。"""
    days = parse_window_days(window_days)
    end = _today()
    start, _ = _window(end, days)
    with get_connection() as conn:
        snapshot = get_latest(user_id, conn=conn, window_days=days)
        if snapshot is None:
            return "ok", None
        if _requires_entitlement(days, commerce_enabled):
            has_active = _active_deep_report_entitlement(conn, user_id) is not None
            if not has_active and not _snapshot_permanently_readable(conn, user_id, snapshot):
                return "entitlement_required", None
        support_first = _support_first(user_id, start, end, conn=conn)
        return "ok", _apply_safety_overlay(snapshot, support_first)
