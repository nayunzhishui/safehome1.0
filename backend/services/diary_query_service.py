"""Shared, scoped diary filters and masked staff projections for lists and exports."""

from __future__ import annotations

from datetime import date
import json
import re

from services.field_crypto_service import DIARY_TEXT_FIELDS, anonymized_digest
from services.input_validation_service import InputValidationError, bounded_int
from services.research_text_export_service import mask_identifiers

DIARY_RISK_LEVELS: frozenset[str] = frozenset({"low", "medium", "high"})
DIARY_KEYWORD_SCAN_LIMIT: int = 500
_TRUE = {"1", "true", "yes", "on"}
_FALSE = {"", "0", "false", "no", "off"}
_RANK = {"low": 0, "medium": 1, "high": 2}
_PHONE = re.compile(r"(?<!\d)(?:(?:\+?86|0086)[\s-]*)?[1１][3-9３-９](?:[\s-]*\d){9}(?!\d)")
_MASK_FIELDS = (
    *DIARY_TEXT_FIELDS, "event_time", "scene", "parent_emotion", "child_emotion",
    "trigger_summary", "pattern_summary", "supportive_feedback", "alternative_response",
    "smart_goal", "start_date",
)


def diary_anonymous_id(user_id: str | None) -> str:
    return f"anon_{anonymized_digest(user_id)[:12]}" if user_id else ""


def valid_diary_date(value: str) -> bool:
    try:
        return date.fromisoformat(value).isoformat() == value
    except (TypeError, ValueError):
        return False


def _signals(table: str) -> tuple[str, str, str]:
    # Qualify even the unaliased export: otherwise id/user_id bind to the inner table.
    review = (f"SELECT 1 FROM risk_review_records rr WHERE rr.source_type = 'diary' "
              f"AND rr.source_id = {table}.id AND rr.user_id = {table}.user_id")
    feedback = (f"SELECT 1 FROM feedback_results fb WHERE fb.diary_id = {table}.id "
                f"AND fb.user_id = {table}.user_id")

    def at_level(level):
        return (f"EXISTS ({review} AND rr.risk_level = '{level}') OR "
                f"EXISTS ({feedback} AND fb.risk_level = '{level}')")

    risk = (f"CASE WHEN {at_level('high')} THEN 'high' "
            f"WHEN {at_level('medium')} THEN 'medium' ELSE 'low' END")
    return risk, f"EXISTS ({feedback})", f"EXISTS ({review} AND rr.review_status <> 'closed')"


def build_diary_filter_clauses(
    args,
    *,
    table_alias: str = "",
    allow_user_id: bool = True,
    allow_id: bool = True,
    include_date_filters: bool = True,
) -> tuple[list[str], list]:
    table = table_alias or "emotion_diaries"
    if not table.isidentifier() or table.lower() in {"rr", "fb"}:
        raise ValueError("Invalid diary table alias")
    clauses, params = [], []

    def value(field):
        raw = args.get(field)
        return str(raw).strip() if raw is not None else ""

    def add(expression, operand):
        if operand != "":
            clauses.append(f"{expression} ?")
            params.append(operand)

    if allow_id:
        add(f"{table}.id =", value("id") or value("diary_id"))
    if allow_user_id:
        add(f"{table}.user_id =", value("user_id"))
    for field, column in (("goal_id", "goal_id"), ("scene", "scene"), ("emotion", "parent_emotion")):
        add(f"{table}.{column} =", value(field))

    if include_date_filters:
        for field, operator in (("date", "="), ("date_from", ">="), ("date_to", "<=")):
            day = value(field)
            if day and not valid_diary_date(day):
                raise InputValidationError(field, f"{field} 必须是有效的 YYYY-MM-DD 日期。")
            add(f"substr(COALESCE({table}.event_time, {table}.created_at), 1, 10) {operator}", day)
        if value("date_to") and value("date_from") > value("date_to"):
            raise InputValidationError("date_from", "开始日期不能晚于结束日期。")

    minimum = bounded_int(args.get("min_intensity"), "min_intensity", minimum=0, maximum=10)
    if minimum is not None:
        add(f"{table}.parent_emotion_intensity >=", minimum)
    intense = value("high_intensity").lower()
    if intense in _TRUE:
        clauses.append(f"{table}.parent_emotion_intensity >= 7")
    elif intense not in _FALSE:
        raise InputValidationError("high_intensity", "高强度筛选参数无效。")

    risk, feedback, _ = _signals(table)
    level = value("risk_level")
    if level and level not in DIARY_RISK_LEVELS:
        raise InputValidationError("risk_level", "风险等级无效。")
    add(f"({risk}) =", level)
    present = value("has_feedback").lower()
    if present and present not in _TRUE | _FALSE:
        raise InputValidationError("has_feedback", "反馈筛选参数无效。")
    if present:
        clauses.append(feedback if present in _TRUE else f"NOT {feedback}")
    return clauses, params


def resolve_diary_anonymous_user_ids(
    conn,
    anonymous_id_filter: str,
    base_scope: str,
    base_params: list,
    *,
    table: str = "emotion_diaries",
) -> list[str]:
    needle = anonymous_id_filter.strip().lower()
    if not re.fullmatch(r"anon_[0-9a-f]{4,16}", needle):
        raise InputValidationError("anonymous_id", "参与者去标识编号格式无效。")
    if not table.isidentifier():
        raise ValueError("Invalid diary table")
    rows = conn.execute(
        f"SELECT DISTINCT user_id FROM {table} WHERE {base_scope or '1 = 1'}", base_params
    ).fetchall()
    return [row["user_id"] for row in rows if diary_anonymous_id(row["user_id"]).startswith(needle)]


def string_list(value) -> list[str]:
    try:
        parsed = json.loads(value) if value else []
    except (ValueError, TypeError):
        return []
    return [item for item in parsed if isinstance(item, str)] if isinstance(parsed, list) else []


def fetch_diary_risk_map(conn, diary_ids: list[str]) -> dict[str, dict]:
    """Select review metadata independently of peak risk across all historical signals."""
    ids = list(dict.fromkeys(diary_ids))
    result = {
        key: {
            "risk_level": "low", "requires_review": False, "open_review": False,
            "review_id": None, "review_status": None, "safety_route": None,
            "priority": None, "due_at": None, "matched_categories": [],
        }
        for key in ids
    }
    for start in range(0, len(ids), 500):
        batch = ids[start:start + 500]
        marks = ",".join("?" for _ in batch)
        reviews = conn.execute(f"""
            SELECT r.source_id, r.id, r.risk_level, r.review_status, r.safety_route,
                   r.priority, r.due_at, r.matched_categories_json
            FROM risk_review_records r
            JOIN emotion_diaries d ON d.id = r.source_id AND d.user_id = r.user_id
            WHERE r.source_type = 'diary' AND r.source_id IN ({marks})
            ORDER BY CASE WHEN r.review_status <> 'closed' THEN 0 ELSE 1 END,
                     r.created_at DESC, r.id DESC
        """, batch).fetchall()
        for row in reviews:
            item = result[row["source_id"]]
            if item["review_id"] is None:
                item.update(
                    review_id=row["id"], review_status=row["review_status"],
                    safety_route=row["safety_route"], priority=row["priority"], due_at=row["due_at"],
                    matched_categories=string_list(row["matched_categories_json"]),
                    requires_review=True, open_review=row["review_status"] != "closed",
                )
            if _RANK.get(row["risk_level"], 0) > _RANK[item["risk_level"]]:
                item["risk_level"] = row["risk_level"]
        levels = conn.execute(f"""
            SELECT DISTINCT f.diary_id, f.risk_level FROM feedback_results f
            JOIN emotion_diaries d ON d.id = f.diary_id AND d.user_id = f.user_id
            WHERE f.diary_id IN ({marks}) AND f.risk_level IN ('medium', 'high')
        """, batch).fetchall()
        for row in levels:
            item = result[row["diary_id"]]
            if _RANK.get(row["risk_level"], 0) > _RANK[item["risk_level"]]:
                item["risk_level"] = row["risk_level"]
            if item["risk_level"] == "high":
                item["requires_review"] = True
    return result


def mask_diary_workbench_fields(item: dict) -> tuple[dict, int]:
    masked, total = dict(item), 0
    for field in _MASK_FIELDS:
        if isinstance(masked.get(field), str):
            text, count = mask_identifiers(masked[field])
            masked[field], extra = _PHONE.subn("[手机号已去标识]", text)
            total += count + extra
    return masked, total


def diary_workbench_summary(conn, base_scope, base_params):
    risk, feedback, opened = _signals("emotion_diaries")
    row = conn.execute(f"""
        SELECT COUNT(DISTINCT user_id) AS active_participants,
               AVG(parent_emotion_intensity) AS avg_intensity,
               COUNT(CASE WHEN ({risk}) = 'high' THEN 1 END) AS high_risk_count,
               COUNT(CASE WHEN ({risk}) = 'medium' THEN 1 END) AS medium_risk_count,
               COUNT(CASE WHEN {opened} THEN 1 END) AS open_review_count,
               COUNT(CASE WHEN {feedback} THEN 1 END) AS with_feedback_count
        FROM emotion_diaries WHERE {base_scope}
    """, base_params).fetchone()
    summary = dict(row)
    if summary["avg_intensity"] is not None:
        summary["avg_intensity"] = float(summary["avg_intensity"])
    return summary
