"""Scoped goal queries shared by the staff workbench and CSV export."""

from __future__ import annotations

import re

from services.diary_query_service import string_list
from services.field_crypto_service import anonymized_digest
from services.input_validation_service import InputValidationError
from services.research_text_export_service import mask_identifiers

GOAL_RISK_LEVELS: frozenset[str] = frozenset({"low", "medium", "high"})
GOAL_STATUS_FILTERS: frozenset[str] = frozenset({"active", "done", "completed", "paused"})
_RANK = {"low": 0, "medium": 1, "high": 2}
_PHONE = re.compile(r"(?<!\d)(?:(?:\+?86|0086)[\s-]*)?[1１][3-9３-９](?:[\s-]*\d){9}(?!\d)")


def goal_anonymous_id(user_id: str | None) -> str:
    return f"anon_{anonymized_digest(user_id)[:12]}" if user_id else ""


def _risk_expressions(table: str) -> tuple[str, str]:
    # Qualify the outer columns even on the unaliased CSV path.
    review = (f"SELECT 1 FROM risk_review_records rr WHERE rr.source_type = 'goal' "
              f"AND rr.source_id = {table}.id AND rr.user_id = {table}.user_id")
    peak = (f"CASE WHEN EXISTS ({review} AND rr.risk_level = 'high') THEN 'high' "
            f"WHEN EXISTS ({review} AND rr.risk_level = 'medium') THEN 'medium' ELSE 'low' END")
    return peak, f"EXISTS ({review} AND rr.review_status <> 'closed')"


def build_goal_filter_clauses(
    args,
    *,
    table_alias: str = "",
    allow_user_id: bool = True,
    allow_id: bool = True,
    allow_keyword: bool = True,
) -> tuple[list[str], list]:
    table = table_alias or "goals"
    if not table.isidentifier() or table.lower() == "rr":
        raise ValueError("Invalid goal table alias")
    clauses, params = [], []

    def value(field):
        raw = args.get(field)
        return str(raw).strip() if raw is not None else ""

    def equal(column, operand):
        if operand:
            clauses.append(f"{table}.{column} = ?")
            params.append(operand)

    if allow_id:
        equal("id", value("id") or value("goal_id"))
    if allow_user_id:
        equal("user_id", value("user_id"))
    equal("scene", value("scene"))
    status = value("status")
    if status and status not in GOAL_STATUS_FILTERS:
        raise InputValidationError("status", "不支持的目标状态筛选条件。")
    if status in {"done", "completed"}:
        clauses.append(f"{table}.status IN ('done', 'completed')")
    else:
        equal("status", status)
    level = value("risk_level")
    if level:
        if level not in GOAL_RISK_LEVELS:
            raise InputValidationError("risk_level", "风险等级无效。")
        peak, _ = _risk_expressions(table)
        clauses.append(f"({peak}) = ?")
        params.append(level)
    keyword = value("q") if allow_keyword else ""
    if len(keyword) > 60:
        raise InputValidationError("q", "关键词不能超过60个字符。")
    if keyword:
        fields = ("scene", "smart_goal", "motivation", "id")
        clauses.append("(" + " OR ".join(
            f"INSTR(LOWER(COALESCE({table}.{field}, '')), LOWER(?)) > 0" for field in fields
        ) + ")")
        params.extend([keyword] * len(fields))
    return clauses, params


def resolve_goal_anonymous_user_ids(
    conn,
    anonymous_id_filter: str,
    base_scope: str,
    base_params: list,
    *,
    table: str = "goals",
) -> list[str]:
    needle = anonymous_id_filter.strip().lower()
    if not re.fullmatch(r"anon_[0-9a-f]{4,16}", needle):
        raise InputValidationError("anonymous_id", "参与者去标识编号格式无效。")
    if not table.isidentifier():
        raise ValueError("Invalid goal table")
    rows = conn.execute(
        f"SELECT DISTINCT user_id FROM {table} WHERE {base_scope or '1 = 1'}", base_params
    ).fetchall()
    return [row["user_id"] for row in rows if goal_anonymous_id(row["user_id"]).startswith(needle)]


def fetch_goal_risk_map(conn, goal_ids: list[str]) -> dict[str, dict]:
    """Choose review metadata separately from the highest historical severity."""
    ids = list(dict.fromkeys(goal_ids))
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
            JOIN goals g ON g.id = r.source_id AND g.user_id = r.user_id
            WHERE r.source_type = 'goal' AND r.source_id IN ({marks})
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
    return result


def mask_goal_text(value: str) -> tuple[str, int]:
    text, count = mask_identifiers(value)
    text, extra = _PHONE.subn("[手机号已去标识]", text)
    return text, count + extra


def mask_goal_workbench_fields(item: dict) -> tuple[dict, int]:
    masked, total = dict(item), 0
    for field in ("scene", "smart_goal", "motivation", "start_date"):
        if isinstance(masked.get(field), str):
            masked[field], count = mask_goal_text(masked[field])
            total += count
    return masked, total


def goal_workbench_summary(conn, base_scope: str, base_params: list) -> dict:
    peak, opened = _risk_expressions("goals")
    row = conn.execute(f"""
        SELECT COUNT(DISTINCT goals.user_id) AS active_participants,
               COUNT(CASE WHEN ({peak}) = 'high' THEN 1 END) AS high_risk_count,
               COUNT(CASE WHEN ({peak}) = 'medium' THEN 1 END) AS medium_risk_count,
               COUNT(CASE WHEN {opened} THEN 1 END) AS open_review_count,
               COUNT(CASE WHEN EXISTS (
                   SELECT 1 FROM emotion_diaries d
                   JOIN checkins c ON c.diary_id = d.id AND c.user_id = d.user_id
                   WHERE d.goal_id = goals.id AND d.user_id = goals.user_id
               ) THEN 1 END) AS with_checkins_count,
               COUNT(CASE WHEN goals.status IN ('done', 'completed') THEN 1 END) AS completed,
               COUNT(*) AS total
        FROM goals WHERE {base_scope}
    """, base_params).fetchone()
    summary = dict(row)
    total, completed = summary.pop("total"), summary.pop("completed")
    summary["completion_rate"] = completed / total if total else 0.0
    return summary
