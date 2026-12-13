"""Scoped practice queries shared by staff workbench and CSV export."""

from __future__ import annotations

import re

from services.diary_query_service import string_list
from services.field_crypto_service import anonymized_digest
from services.goal_query_service import mask_goal_text
from services.input_validation_service import InputValidationError

CHECKIN_RISK_LEVELS: frozenset[str] = frozenset({"low", "medium", "high"})
_RANK = {"low": 0, "medium": 1, "high": 2}


def checkin_anonymous_id(user_id: str | None) -> str:
    return f"anon_{anonymized_digest(user_id)[:12]}" if user_id else ""


def parse_checkin_bool_filter(raw, field: str) -> bool | None:
    value = str(raw).strip().lower() if raw is not None else ""
    if not value:
        return None
    if value in {"1", "true"}:
        return True
    if value in {"0", "false"}:
        return False
    message = "练后升温筛选参数无效。" if field == "worsened" else "不支持的完成状态筛选条件。"
    raise InputValidationError(field, message)


def _validate_table(table: str) -> None:
    if not table.isidentifier() or table.lower() in {"rr", "d"}:
        raise ValueError("Invalid checkin table alias")


def _risk_expressions(table: str) -> tuple[str, str]:
    review = (f"SELECT 1 FROM risk_review_records rr WHERE rr.source_type = 'checkin' "
              f"AND rr.source_id = {table}.id AND rr.user_id = {table}.user_id")
    peak = (f"CASE WHEN EXISTS ({review} AND rr.risk_level = 'high') THEN 'high' "
            f"WHEN EXISTS ({review} AND rr.risk_level = 'medium') THEN 'medium' ELSE 'low' END")
    return peak, f"EXISTS ({review} AND rr.review_status <> 'closed')"


def build_checkin_filter_clauses(
    args,
    *,
    table_alias: str = "",
    allow_user_id: bool = True,
    allow_id: bool = True,
    allow_keyword: bool = True,
) -> tuple[list[str], list]:
    table = table_alias or "checkins"
    _validate_table(table)
    clauses, params = [], []

    def value(field):
        raw = args.get(field)
        return str(raw).strip() if raw is not None else ""

    def equal(column, operand):
        if operand:
            clauses.append(f"{table}.{column} = ?")
            params.append(operand)

    if allow_id:
        equal("id", value("id") or value("checkin_id"))
    if allow_user_id:
        equal("user_id", value("user_id"))
    equal("diary_id", value("diary_id"))
    equal("card_id", value("card_id"))
    if goal_id := value("goal_id"):
        clauses.append(f"EXISTS (SELECT 1 FROM emotion_diaries d WHERE d.id = {table}.diary_id "
                       f"AND d.user_id = {table}.user_id AND d.goal_id = ?)")
        params.append(goal_id)
    completed = parse_checkin_bool_filter(args.get("completed"), "completed")
    if completed is not None:
        clauses.append(f"{table}.completed = ?")
        params.append(int(completed))
    if parse_checkin_bool_filter(args.get("worsened"), "worsened"):
        clauses.append(f"{table}.emotion_before IS NOT NULL AND {table}.emotion_after IS NOT NULL "
                       f"AND {table}.emotion_after > {table}.emotion_before")
    if level := value("risk_level"):
        if level not in CHECKIN_RISK_LEVELS:
            raise InputValidationError("risk_level", "风险等级无效。")
        peak, _ = _risk_expressions(table)
        clauses.append(f"({peak}) = ?")
        params.append(level)
    keyword = value("q") if allow_keyword else ""
    if len(keyword) > 60:
        raise InputValidationError("q", "关键词不能超过60个字符。")
    if keyword:
        fields = ("reflection", "skip_reason", "card_id", "id")
        clauses.append("(" + " OR ".join(
            f"INSTR(LOWER(COALESCE({table}.{field}, '')), LOWER(?)) > 0" for field in fields
        ) + ")")
        params.extend([keyword] * len(fields))
    return clauses, params


def resolve_checkin_anonymous_user_ids(
    conn,
    anonymous_id_filter: str,
    base_scope: str,
    base_params: list,
    *,
    table: str = "checkins",
) -> list[str]:
    needle = anonymous_id_filter.strip().lower()
    if not re.fullmatch(r"anon_[0-9a-f]{4,16}", needle):
        raise InputValidationError("anonymous_id", "参与者去标识编号格式无效。")
    _validate_table(table)
    source = "checkins" if table == "checkins" else f"checkins {table}"
    rows = conn.execute(
        f"SELECT DISTINCT {table}.user_id FROM {source} WHERE {base_scope or '1 = 1'}", base_params,
    )
    return [row["user_id"] for row in rows if checkin_anonymous_id(row["user_id"]).startswith(needle)]


def fetch_checkin_risk_map(conn, checkin_ids: list[str]) -> dict[str, dict]:
    """Use the most recent open review for metadata but never downgrade peak severity."""
    ids = list(dict.fromkeys(checkin_ids))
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
            JOIN checkins c ON c.id = r.source_id AND c.user_id = r.user_id
            WHERE r.source_type = 'checkin' AND r.source_id IN ({marks})
            ORDER BY CASE WHEN r.review_status <> 'closed' THEN 0 ELSE 1 END,
                     r.created_at DESC, r.id DESC
        """, batch)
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


def mask_checkin_text(value: str) -> tuple[str, int]:
    # Reuse the same identifier and mobile-number masking policy as the goal workbench.
    return mask_goal_text(value)


def mask_checkin_workbench_fields(item: dict) -> tuple[dict, int]:
    masked, total = dict(item), 0
    for field in ("reflection", "skip_reason", "helpfulness_rating"):
        if isinstance(masked.get(field), str):
            masked[field], count = mask_checkin_text(masked[field])
            total += count
    return masked, total


def checkin_delta_expression(conn, table: str = "c") -> str:
    _validate_table(table)
    before, after = f"{table}.emotion_before", f"{table}.emotion_after"
    delta = f"{after} - {before}"
    if getattr(conn, "provider", "sqlite") == "sqlite":
        return f"CASE WHEN typeof({before}) = 'integer' AND typeof({after}) = 'integer' THEN {delta} END"
    return delta


def checkin_workbench_summary(conn, base_scope: str, base_params: list) -> dict:
    # The staff route supplies c.user_id; callers using checkins.user_id need no alias.
    table = "c" if re.search(r"\bc\.", base_scope) else "checkins"
    source = "checkins c" if table == "c" else "checkins"
    peak, opened = _risk_expressions(table)
    delta = checkin_delta_expression(conn, table)
    row = conn.execute(f"""
        SELECT COUNT(DISTINCT user_id) AS active_participants,
               COUNT(CASE WHEN ({peak}) = 'high' THEN 1 END) AS high_risk_count,
               COUNT(CASE WHEN ({peak}) = 'medium' THEN 1 END) AS medium_risk_count,
               COUNT(CASE WHEN {opened} THEN 1 END) AS open_review_count,
               COUNT(CASE WHEN diary_id IS NOT NULL AND diary_id <> '' THEN 1 END) AS with_diary_count,
               COUNT(CASE WHEN ({delta}) < 0 THEN 1 END) AS cooling_count,
               COUNT(CASE WHEN ({delta}) > 0 THEN 1 END) AS worsened_count,
               AVG({delta}) AS avg_delta,
               COUNT(CASE WHEN completed = 1 THEN 1 END) AS completed, COUNT(*) AS total
        FROM {source} WHERE {base_scope or '1 = 1'}
    """, base_params).fetchone()
    summary = dict(row)
    total, completed = summary.pop("total"), summary.pop("completed")
    summary["completion_rate"] = completed / total if total else 0.0
    if summary["avg_delta"] is not None:
        summary["avg_delta"] = float(summary["avg_delta"])
    return summary
