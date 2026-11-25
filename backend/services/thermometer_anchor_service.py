"""B2 温度计刻度说明。

见 docs/11_商业化开发/开发框架.md 第 4 节。
默认三档来自 content/thermometer_anchors.json。她自己写的刻度存在 records 表，
module_type = "thermometer_anchor"，每人只留一条，更新时覆盖。
"""

from __future__ import annotations

import json

from database import get_connection, is_mysql_enabled, json_loads, load_content_json, now_iso, write_audit_log
from services.risk_review_service import ensure_risk_review_record
from services.risk_service import check_text_risk


ANCHORS_FILE = "thermometer_anchors.json"
RECORD_MODULE_TYPE = "thermometer_anchor"
MAX_ANCHORS = 3
MAX_TEXT_LENGTH = 40
LEVEL_MIN, LEVEL_MAX = 0, 10
AUDIT_ACTION = "thermometer_anchor_saved"


class AnchorValidationError(ValueError):
    """level 不在 0–10、text 超过 40 个字，或者条数超过 3 条。"""


def load_default_anchors() -> dict:
    """返回 {"version", "bands": [{"min", "max", "label"}]}。"""
    payload = load_content_json(ANCHORS_FILE)
    bands = payload.get("bands")
    if not isinstance(bands, list):
        raise AnchorValidationError("thermometer_anchors.json 缺少 bands")
    return {"version": payload.get("version") or "", "bands": bands}


def _normalize(anchors: list[dict]) -> list[dict]:
    if not isinstance(anchors, list):
        raise AnchorValidationError("anchors 必须是数组")
    if len(anchors) > MAX_ANCHORS:
        raise AnchorValidationError(f"最多写 {MAX_ANCHORS} 条")
    cleaned = []
    seen_levels: set[int] = set()
    for item in anchors:
        if not isinstance(item, dict):
            raise AnchorValidationError("每条刻度必须是对象")
        level = item.get("level")
        if isinstance(level, bool) or not isinstance(level, int):
            raise AnchorValidationError("level 必须是 0–10 的整数")
        if level < LEVEL_MIN or level > LEVEL_MAX:
            raise AnchorValidationError("level 必须是 0–10 的整数")
        if level in seen_levels:
            raise AnchorValidationError("同一个刻度分数不能重复")
        text = item.get("text")
        if not isinstance(text, str):
            raise AnchorValidationError("text 必须是文字")
        text = text.strip()
        if not text:
            raise AnchorValidationError("text 不能为空")
        if len(text) > MAX_TEXT_LENGTH:
            raise AnchorValidationError(f"每条最多 {MAX_TEXT_LENGTH} 个字")
        seen_levels.add(level)
        cleaned.append({"level": level, "text": text})
    cleaned.sort(key=lambda item: item["level"])
    return cleaned


def get_user_anchors(user_id: str) -> list[dict]:
    """返回 [{"level": 8, "text": "..."}]；没有就返回空列表。"""
    with get_connection() as conn:
        row = conn.execute(
            "SELECT data_json FROM records WHERE user_id = ? AND module_type = ? "
            "ORDER BY updated_at DESC, created_at DESC LIMIT 1",
            (user_id, RECORD_MODULE_TYPE),
        ).fetchone()
    if row is None:
        return []
    payload = json_loads(row["data_json"], {}) or {}
    anchors = payload.get("anchors") if isinstance(payload, dict) else None
    return anchors if isinstance(anchors, list) else []


def save_user_anchors(user_id: str, anchors: list[dict]) -> tuple[list[dict], dict]:
    """校验后原子更新/插入保存；写审计 thermometer_anchor_saved，metadata 只记条数，不记文字。"""
    cleaned = _normalize(anchors)
    risk_result = check_text_risk([item["text"] for item in cleaned], source=RECORD_MODULE_TYPE)
    timestamp = now_iso()
    record_id = f"anchor_{user_id}"
    with get_connection() as conn:
        if cleaned:
            payload_json = json.dumps({"anchors": cleaned, "version": 1}, ensure_ascii=False)
            if is_mysql_enabled():
                conn.execute(
                    """
                    INSERT INTO records (id, user_id, module_type, source_id, data_json, created_at, updated_at, export_allowed)
                    VALUES (?, ?, ?, NULL, ?, ?, ?, 0)
                    ON DUPLICATE KEY UPDATE
                        data_json = VALUES(data_json),
                        updated_at = VALUES(updated_at),
                        export_allowed = 0
                    """,
                    (
                        record_id,
                        user_id,
                        RECORD_MODULE_TYPE,
                        payload_json,
                        timestamp,
                        timestamp,
                    ),
                )
            else:
                conn.execute(
                    """
                    INSERT INTO records (id, user_id, module_type, source_id, data_json, created_at, updated_at, export_allowed)
                    VALUES (?, ?, ?, NULL, ?, ?, ?, 0)
                    ON CONFLICT(id) DO UPDATE SET
                        data_json = excluded.data_json,
                        updated_at = excluded.updated_at,
                        export_allowed = 0
                    """,
                    (
                        record_id,
                        user_id,
                        RECORD_MODULE_TYPE,
                        payload_json,
                        timestamp,
                        timestamp,
                    ),
                )
        else:
            conn.execute(
                "DELETE FROM records WHERE id = ? OR (user_id = ? AND module_type = ?)",
                (record_id, user_id, RECORD_MODULE_TYPE),
            )
        ensure_risk_review_record(conn, user_id, RECORD_MODULE_TYPE, record_id, risk_result, repeatable_source=True)
        write_audit_log(
            conn,
            AUDIT_ACTION,
            user_id,
            "thermometer_anchor",
            record_id if cleaned else None,
            {"count": len(cleaned)},
        )
        conn.commit()
    return cleaned, risk_result
