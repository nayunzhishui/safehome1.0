# Author: Antigravity | Date: 2026-12-01 | Tool created by Antigravity
"""独立轻量产品漏斗事件服务（彻底脱离 audit_logs，支持未登录公域匿名归因与登录后归并）。"""

from __future__ import annotations

import json
import re
import sqlite3

from database import get_connection, new_id, now_iso


ANON_ID_PATTERN = re.compile(r"^[A-Za-z0-9_-]{8,64}$")
SAFE_TOKEN_PATTERN = re.compile(r"^[A-Za-z0-9_.:/-]{1,120}$")
CARD_ID_PATTERN = re.compile(r"^(?:[a-z][a-z0-9_-]{1,63}|K-(?:0[1-9]|[1-5]\d|6[0-4]))$")

ALLOWED_CHANNELS = {
    # 公域/投放与跨端渠道
    "xhs",
    "dy",
    "h5",
    "school",
    "oak",
    "miniprogram",
    "direct",
    "web",
    # 兼容既有历史渠道
    "gzh",
    "sph",
    "group",
    "interview",
    "other",
}

ALLOWED_EVENTS = {
    # 7 节点零 PII 留存与转化漏斗
    "app_entry",
    "landing_view",
    "triage_complete",
    "micro_practice_done",
    "auth_converted",
    "retention_hook_set",
    "pattern_map_viewed",
    "workshop_step_completed",
    "sample_report_view",
    "order_created",
    "order_paid",
    # 兼容既有产品事件
    "quick_card_started",
    "quick_card_completed",
    "relationship_entry_clicked",
    "relationship_step_completed",
    "relationship_report_downloaded",
    "relationship_task_save_failed",
    "journey_action_impression",
    "journey_action_clicked",
    "journey_action_completed",
    "journey_action_skipped",
    "journey_action_recovery",
    "feedback_discomfort_recorded",
    "human_support_escalated",
    "weekly_report_viewed",
    "paywall_shown",
}

ALLOWED_BOOLEAN_METADATA_KEYS = {"retryable", "is_logged_in", "had_guest_practice"}

ALLOWED_METADATA_VALUES = {
    "action": {
        "assessment", "report", "drawing", "sentences", "growth", "task_submitted", "task_submit", "long_image",
        "read_feedback", "read_message", "training_paused", "training_stage_completed", "today_completed",
        "practice_due", "start_assessment", "start_diary", "set_training_cadence", "training_not_due",
        "continue_relationship_draft", "login_required",
        "withdraw_feedback", "correct_feedback", "request_human_support",
    },
    "stage": {
        "assessment", "report", "exploration", "feedback", "growth", "journey", "training", "message", "human_support",
        "all", "preschool", "primary", "teen",
    },
    "status": {"success", "failed", "shown", "clicked", "completed", "skipped", "recovered", "escalated"},
    "source": {
        "primary_action", "secondary_action", "task_form", "report", "today_journey", "feedback_ledger", "human_support",
        "home_micro", "task_detail", "checkin", "personalized_plan", "goal_setting", "feedback_result", "workshop_hub",
    },
    "recovery_mode": {"manual_retry", "draft_restore", "idempotent_replay"},
    "channel": ALLOWED_CHANNELS,
    "quick_group": {"heat", "after"},
    "paywall_source": {"deep_report", "four_week_plan", "full_courses"},
    "cluster_id": {"CL-01", "CL-02", "CL-03", "CL-04", "CL-05", "CL-06", "CL-07"},
    "temp_band": {"low", "mid", "high"},
    "delta_bucket": {"down_3plus", "down_1_2", "flat", "up"},
    "auth_method": {"wechat", "phone", "password"},
    "hook_type": {"if_then_anchor", "wechat_reminder", "goal_set"},
    "view_type": {"weekly", "pattern_initial_3", "pattern_deepened_7", "quick_trend"},
    "window_days": {"7", "30", "90"},
    "workshop_key": {"referee", "pie", "experiment", "up", "phrases", "rule", "bedtime", "compare", "handoff", "repair"},
    "tier": {"l1", "l2", "l3"},
}


def _is_integrity_error(exc: Exception) -> bool:
    if isinstance(exc, sqlite3.IntegrityError):
        return True
    name = type(exc).__name__.lower()
    message = str(exc).lower()
    return "integrityerror" in name or "unique constraint" in message or "duplicate entry" in message or "1062" in message


def validate_anon_id(value: str | None) -> str | None:
    cleaned = str(value or "").strip()
    if not cleaned:
        return None
    if not ANON_ID_PATTERN.fullmatch(cleaned):
        raise ValueError("anon_id 格式不正确（需为 8-64 位字母、数字、连字符或下划线）")
    return cleaned


def validate_metadata(value) -> tuple[dict | None, str | None]:
    if value is None:
        return {}, None
    if not isinstance(value, dict):
        return None, "metadata 必须是对象"
    allowed_keys = set(ALLOWED_METADATA_VALUES) | ALLOWED_BOOLEAN_METADATA_KEYS | {"card_id"}
    unknown = sorted(set(value) - allowed_keys)
    if unknown:
        return None, f"metadata 包含未允许字段：{', '.join(unknown)}"

    clean = {}
    for key, item in value.items():
        if key in ALLOWED_BOOLEAN_METADATA_KEYS:
            if not isinstance(item, bool):
                return None, f"metadata.{key} 必须是布尔值"
            clean[key] = item
            continue
        if key == "card_id":
            if not isinstance(item, str) or not CARD_ID_PATTERN.fullmatch(item.strip()):
                return None, "metadata.card_id 不是合法的练习卡编码"
            clean[key] = item.strip()
            continue
        if key == "window_days" and isinstance(item, int) and not isinstance(item, bool):
            item = str(item)
        if not isinstance(item, str) or item not in ALLOWED_METADATA_VALUES[key]:
            return None, f"metadata.{key} 不是允许的枚举值"
        clean[key] = item
    return clean, None


def record_product_event(
    *,
    event_name: str,
    user_id: str | None = None,
    anon_id: str | None = None,
    event_key: str | None = None,
    channel: str | None = None,
    utm_source: str | None = None,
    target_type: str | None = None,
    target_id: str | None = None,
    metadata: dict | None = None,
) -> dict:
    """将产品埋点写入独立 product_events 轻表，严禁触碰 audit_logs 与 audit_chain_state。"""
    clean_event_key = str(event_key or "").strip() or None
    payload_dict = dict(metadata or {})
    if channel and "channel" not in payload_dict:
        payload_dict["channel"] = channel
    payload_json = json.dumps(payload_dict, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
    row_id = new_id("pevt")
    created_at = now_iso()

    with get_connection() as conn:
        if clean_event_key:
            existing = conn.execute(
                "SELECT id FROM product_events WHERE event_key = ? LIMIT 1",
                (clean_event_key,),
            ).fetchone()
            if existing is not None:
                return {
                    "id": str(existing["id"]),
                    "accepted": True,
                    "duplicate": True,
                    "event_key": clean_event_key,
                    "client_event_id": clean_event_key,
                    "anon_id": anon_id,
                    "user_id": user_id,
                }
        try:
            conn.execute(
                """
                INSERT INTO product_events (
                    id, event_key, anon_id, user_id, event_name,
                    channel, utm_source, target_type, target_id,
                    payload_json, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    row_id,
                    clean_event_key,
                    anon_id,
                    user_id,
                    event_name,
                    channel,
                    utm_source,
                    target_type,
                    target_id,
                    payload_json,
                    created_at,
                ),
            )
            conn.commit()
        except Exception as exc:
            conn.rollback()
            if clean_event_key and _is_integrity_error(exc):
                existing = conn.execute(
                    "SELECT id FROM product_events WHERE event_key = ? LIMIT 1",
                    (clean_event_key,),
                ).fetchone()
                return {
                    "id": str(existing["id"]) if existing else None,
                    "accepted": True,
                    "duplicate": True,
                    "event_key": clean_event_key,
                    "client_event_id": clean_event_key,
                    "anon_id": anon_id,
                    "user_id": user_id,
                }
            raise

    return {
        "id": row_id,
        "accepted": True,
        "duplicate": False,
        "event_key": clean_event_key,
        "client_event_id": clean_event_key,
        "anon_id": anon_id,
        "user_id": user_id,
    }


def merge_anon_events(conn, anon_id: str | None, user_id: str) -> int:
    """将指定 anon_id 下未归属（user_id IS NULL）的历史漏斗事件归并到当前登录用户。"""
    clean_anon = str(anon_id or "").strip()
    clean_user = str(user_id or "").strip()
    if not clean_anon or not clean_user or not ANON_ID_PATTERN.fullmatch(clean_anon):
        return 0
    cursor = conn.execute(
        "UPDATE product_events SET user_id = ? WHERE anon_id = ? AND user_id IS NULL",
        (clean_user, clean_anon),
    )
    return int(cursor.rowcount or 0)
