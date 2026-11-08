"""B2 温度计刻度说明。

见 docs/11_商业化开发/开发框架.md 第 4 节。
默认三档来自 content/thermometer_anchors.json。她自己写的刻度存在 records 表，
module_type = "thermometer_anchor"，每人只留一条，更新时覆盖。
"""

from __future__ import annotations

import json

from database import get_connection, json_loads, load_content_json, new_id, now_iso, write_audit_log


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
    for item in anchors:
        if not isinstance(item, dict):
            raise AnchorValidationError("每条刻度必须是对象")
        level = item.get("level")
        if isinstance(level, bool) or not isinstance(level, int):
            raise AnchorValidationError("level 必须是 0–10 的整数")
        if level < LEVEL_MIN or level > LEVEL_MAX:
            raise AnchorValidationError("level 必须是 0–10 的整数")
        text = item.get("text")
        if not isinstance(text, str):
            raise AnchorValidationError("text 必须是文字")
        text = text.strip()
        if not text:
            raise AnchorValidationError("text 不能为空")
        if len(text) > MAX_TEXT_LENGTH:
            raise AnchorValidationError(f"每条最多 {MAX_TEXT_LENGTH} 个字")
        cleaned.append({"level": level, "text": text})
    return cleaned


def get_user_anchors(user_id: str) -> list[dict]:
    """返回 [{"level": 8, "text": "..."}]；没有就返回空列表。"""
    with get_connection() as conn:
        row = conn.execute(
            "SELECT data_json FROM records WHERE user_id = ? AND module_type = ? "
            "ORDER BY created_at DESC LIMIT 1",
            (user_id, RECORD_MODULE_TYPE),
        ).fetchone()
    if row is None:
        return []
    payload = json_loads(row["data_json"], {}) or {}
    anchors = payload.get("anchors") if isinstance(payload, dict) else None
    return anchors if isinstance(anchors, list) else []


def save_user_anchors(user_id: str, anchors: list[dict]) -> list[dict]:
    """校验后覆盖保存；写审计 thermometer_anchor_saved，metadata 只记条数，不记文字。"""
    cleaned = _normalize(anchors)
    timestamp = now_iso()
    record_id = new_id("record")
    with get_connection() as conn:
        conn.execute(
            "DELETE FROM records WHERE user_id = ? AND module_type = ?",
            (user_id, RECORD_MODULE_TYPE),
        )
        if cleaned:
            conn.execute(
                """
                INSERT INTO records (id, user_id, module_type, source_id, data_json, created_at, updated_at, export_allowed)
                VALUES (?, ?, ?, NULL, ?, ?, ?, 1)
                """,
                (
                    record_id,
                    user_id,
                    RECORD_MODULE_TYPE,
                    json.dumps({"anchors": cleaned, "version": 1}, ensure_ascii=False),
                    timestamp,
                    timestamp,
                ),
            )
        write_audit_log(
            conn,
            AUDIT_ACTION,
            user_id,
            "thermometer_anchor",
            record_id if cleaned else None,
            {"count": len(cleaned)},
        )
        conn.commit()
    return cleaned
