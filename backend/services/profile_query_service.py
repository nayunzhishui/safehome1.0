"""Shared, parameterized filters and safe labels for profile reads and exports."""

from __future__ import annotations

from flask import has_request_context, request

from database import json_loads
from services.content_loader import load_sandplay_tasks
from services.input_validation_service import InputValidationError, bounded_int


PROFILE_REVIEW_STATUSES: frozenset[str] = frozenset({"pending", "in_progress", "reviewed", "escalated", "closed"})
PROFILE_RISK_LEVELS: frozenset[str] = frozenset({"low", "medium", "high"})

_TRUE_VALUES = {"1", "true", "yes", "on"}
_FALSE_VALUES = {"", "0", "false", "no", "off"}
_FOLLOWUP_CHOICES = {
    "fit": {"像我", "比较像", "部分像我", "不像我", "很贴合", "部分贴合", "不太贴合"},
    "task_done": {"已完成", "部分完成", "未完成", "已尝试", "尚未开始"},
}


def _latest(t: str, field: str) -> str:
    return (f"(SELECT latest.{field} FROM profile_reviews latest WHERE latest.profile_id = {t}id "
            "ORDER BY latest.created_at DESC, latest.id DESC LIMIT 1)")


def _review_needed(t: str) -> str:
    return f"({t}requires_review = 1 OR {t}risk_level = 'high' OR {t}confidence < 0.5)"


def _processed(status: str) -> str:
    return f"({status} IN ('reviewed', 'closed'))"


PROFILE_REVIEW_NEEDED_EXPR = _review_needed("p.")
PROFILE_REVIEW_PROCESSED_EXPR = _processed("COALESCE(r.review_status, 'pending')")
PROFILE_LATEST_REVIEW_JOIN_SQL = f"""
    FROM student_profiles p
    LEFT JOIN profile_reviews r ON r.id = {_latest("p.", "id")}
"""


def build_profile_filter_clauses(
    args,
    *,
    table_alias: str = "p",
    review_alias: str | None = "r",
    allow_user_id: bool = True,
) -> tuple[list[str], list, bool]:
    """Use identical latest-review ordering for joined lists and single-table exports."""
    if not (table_alias or "student_profiles").isidentifier() or (
        review_alias is not None and not review_alias.isidentifier()
    ):
        raise ValueError("Invalid profile query alias")
    t = (table_alias or "student_profiles") + "."

    def review(field):
        return f"{review_alias}.{field}" if review_alias else _latest(t, field)

    conditions, params = [], []
    if allow_user_id and args.get("user_id"):
        conditions.append(f"{t}user_id = ?")
        params.append(args["user_id"])
    round_number = bounded_int(args.get("round"), "round", minimum=0, maximum=2**31 - 1)
    if round_number is not None:
        conditions.append(f"{t}round = ?")
        params.append(round_number)

    risk = args.get("risk_level")
    if risk:
        if risk not in PROFILE_RISK_LEVELS:
            raise InputValidationError("risk_level", "风险等级无效")
        conditions.append(f"{t}risk_level = ?")
        params.append(risk)
    low = str(args.get("low_confidence", "")).strip().lower()
    if low in _TRUE_VALUES:
        conditions.append(f"({t}confidence IS NOT NULL AND {t}confidence < 0.5)")
    elif low not in _FALSE_VALUES:
        raise InputValidationError("low_confidence", "低置信筛选参数无效")

    status_expr = f"COALESCE({review('review_status')}, 'pending')"
    group = args.get("status_group")
    if group and group not in ("pending", "processed"):
        raise InputValidationError("status_group", "复核分组无效")
    if group == "pending" or str(args.get("review_only", "")).strip().lower() in _TRUE_VALUES:
        conditions.append(_review_needed(t))
    if group:
        processed = _processed(status_expr)
        conditions.append(processed if group == "processed" else f"NOT {processed}")
    status = args.get("review_status")
    if status:
        if status not in PROFILE_REVIEW_STATUSES:
            raise InputValidationError("review_status", "复核状态无效")
        conditions.append(f"{status_expr} = ?")
        params.append(status)

    keyword = args.get("q", "")
    if len(keyword) > 60:
        raise InputValidationError("q", "关键词不能超过60个字符")
    keyword = keyword.strip()
    if keyword:
        decision = f"COALESCE({review('review_decision')}, '')"
        conditions.append(f"(INSTR({t}profile_name, ?) > 0 OR INSTR({t}anonymous_id, ?) > 0 "
                          f"OR INSTR({t}id, ?) > 0 OR INSTR({decision}, ?) > 0)")
        params.extend([keyword] * 4)
    return conditions, params, bool(keyword)


def normalize_followup_choice(field_name: str, value: object) -> str:
    label = "" if value is None else str(value).strip()
    if not label:
        return "未填写"
    return label if label in _FOLLOWUP_CHOICES.get(field_name, ()) else "其他（已脱敏）"


def normalize_sandplay_task_title(value: object) -> str:
    title = "" if value is None else str(value).strip()
    if not title:
        return "沙盘式表达任务"
    # A batch export may visit thousands of rows. Keep one snapshot per request,
    # never reuse a stale whitelist after a content change in another request.
    cache = request.environ if has_request_context() else {}
    key = "safehome.profile.sandplay_titles"
    if key not in cache:
        tasks = load_sandplay_tasks()
        templates = [tasks.get("default", {}), *tasks.get("profiles", {}).values()]
        cache[key] = frozenset(task.get("title") for task in templates)
    return title if title in cache[key] else "自定义表达任务（已脱敏）"


def fetch_source_risk_map(conn, module_type: str, source_ids: list[str]) -> dict[str, dict]:
    """Use recorded source-level triage only. Never dilute a flagged duplicate."""
    if module_type not in ("profile_followup", "sandplay_task"):
        raise ValueError("Unsupported profile source")
    ids = list(dict.fromkeys(source_ids))
    result = {}
    priority = {None: 0, "low": 1, "medium": 2, "high": 3}
    for start in range(0, len(ids), 500):
        batch = ids[start:start + 500]
        placeholders = ",".join("?" for _ in batch)
        rows = conn.execute(
            f"SELECT source_id, data_json FROM records WHERE module_type = ? AND source_id IN ({placeholders})",
            [module_type, *batch],
        ).fetchall()
        for row in rows:
            data = json_loads(row["data_json"], {})
            entry = result.setdefault(row["source_id"], {"risk_level": None, "requires_review": False})
            level = data.get("risk_level")
            if level in PROFILE_RISK_LEVELS and priority[level] > priority[entry["risk_level"]]:
                entry["risk_level"] = level
            if str(data.get("requires_review")).lower() in _TRUE_VALUES:
                entry["requires_review"] = True
    return result
