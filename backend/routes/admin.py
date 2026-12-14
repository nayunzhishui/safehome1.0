"""Admin export endpoints for MVP data review."""

import csv
import json
from datetime import date, timedelta
from io import StringIO
from time import perf_counter
from uuid import uuid4

from flask import Blueprint, Response, current_app, request

from database import get_connection, json_dumps, json_loads, load_content_json, now_iso, write_audit_log
from routes.auth_utils import AuthError, auth_error_response, require_capability, require_role
from services.privacy_request_service import export_release_allowed, research_authorized_filter, research_revoked_filter
from services.field_crypto_service import anonymized_digest, decrypt_diary_fields
from services.input_validation_service import InputValidationError
from services.checkin_query_service import (
    build_checkin_filter_clauses,
    fetch_checkin_risk_map,
    resolve_checkin_anonymous_user_ids,
)
from services.diary_query_service import (
    build_diary_filter_clauses,
    fetch_diary_risk_map,
    resolve_diary_anonymous_user_ids,
)
from services.goal_query_service import (
    build_goal_filter_clauses,
    fetch_goal_risk_map,
    resolve_goal_anonymous_user_ids,
)
from services.profile_query_service import (
    build_profile_filter_clauses,
    fetch_source_risk_map,
    normalize_followup_choice,
    normalize_sandplay_task_title,
)
from services.research_assessment_service import item_export_rows, person_wide_export_rows, wide_export_rows
from services.research_text_export_service import (
    ASSESSMENT_TEXT_SOURCE,
    TEXT_SOURCES,
    assessment_text_rows,
    is_text_source,
    mask_context_value,
    record_text_rows,
)
from routes.assessments import worksheets_by_id
from routes.utils import fail, ok, parse_bool, parse_int
from services.content_loader import ContentLoadError, load_parent_scales, load_student_scales
from services.content_sync_service import (
    ContentSyncError,
    apply_content_sync,
    plan_content_sync,
    restore_content_backup,
)
from services.research_access_service import staff_record_scope_clause
from services.workshop_retention_service import workshop_retention

bp = Blueprint("admin", __name__, url_prefix="/api/admin")

EXPORT_TABLES = {
    "goals": "goals",
    "diaries": "emotion_diaries",
    "feedback": "feedback_results",
    "checkins": "checkins",
    "assessments": "assessment_results",
    "reports": "weekly_reports",
    "supervision": "supervision_requests",
    "cards": "training_cards",
    "profile": "student_profiles",
    "student_profiles": "student_profiles",
    "student_followups": "student_profile_followups",
    "sandplay": "student_sandplay_entries",
    "records": "records",
    "parent_assessments": "parent_assessment_submissions",
    "raw_wide": "parent_assessment_submissions",
    "long": "parent_assessment_submissions",
    "assessment_person_wide": "assessment_results",
    "assessment_wide": "assessment_results",
    "assessment_items": "assessment_results",
}

PROFILE_EXPORT_TYPES = {"profile", "student_profiles"}
# Scale exports with questions and scores. assessment_items: one row per answered question;
# assessment_wide: one worksheet, one row per answer sheet; assessment_person_wide: one row per
# person with several worksheets side by side and every answer sheet kept.
ASSESSMENT_DETAIL_EXPORT_TYPES = {"assessment_items", "assessment_wide", "assessment_person_wide"}
# What participants wrote, identifiers masked; needs confirm_raw_text=1 every time.
TEXT_EXPORT_TYPE = "texts"
DEFAULT_EXPORT_LIMIT = 1000
MAX_EXPORT_LIMIT = 5000
ALL_EXPORT_LIMIT = 50000
CSV_FORMULA_PREFIXES = ("=", "+", "-", "@", "\t", "\r")

WORKSHEET_WRITABLE_FIELDS = {
    "display_title",
    "source_title",
    "source_file",
    "category",
    "audience_class",
    "reflex_node",
    "questions",
    "dimensions",
    "dimension_score_method",
    "scoring_notes",
    "search_keywords",
    "boundary_notice",
    "result_disclaimer",
    "instructions",
    "sensitive_category",
    "profile_model_id",
    "enabled_for_user",
    "review_status",
    "review_note",
    "source_version",
    "source_type",
    "audience",
    "audience_class_detail",
    "recommended_card_ids",
    "sections",
    "scoring",
    "pages",
    "_meta",
}


def _csv_safe_cell(value):
    """Prevent spreadsheet formula execution without changing non-string values."""
    if not isinstance(value, str):
        return value
    candidate = value.lstrip(" ")
    if candidate.startswith(CSV_FORMULA_PREFIXES):
        return "'" + value
    return value


def _worksheet_json(value: str | None, fallback):
    try:
        return json_loads(value, fallback)
    except (TypeError, json.JSONDecodeError):
        return fallback


def _worksheet_from_row(row) -> dict:
    item = dict(row)
    return {
        "id": item.get("id"),
        "display_title": item.get("display_title"),
        "source_title": item.get("source_title"),
        "source_file": item.get("source_file"),
        "category": item.get("category"),
        "audience_class": item.get("audience_class"),
        "reflex_node": item.get("reflex_node"),
        "questions": _worksheet_json(item.get("questions_json"), []),
        "dimensions": _worksheet_json(item.get("dimensions_json"), []),
        "dimension_score_method": item.get("dimension_score_method"),
        "scoring_notes": _worksheet_json(item.get("scoring_notes_json"), {}),
        "search_keywords": _worksheet_json(item.get("search_keywords_json"), []),
        "boundary_notice": item.get("boundary_notice"),
        "result_disclaimer": item.get("result_disclaimer"),
        "instructions": item.get("instructions"),
        "sensitive_category": item.get("sensitive_category"),
        "profile_model_id": item.get("profile_model_id"),
        "enabled_for_user": bool(item.get("enabled_for_user", 1)),
        "review_status": item.get("review_status"),
        "review_note": item.get("review_note"),
        "source_version": item.get("source_version"),
        "source_type": item.get("source_type"),
        "audience": item.get("audience"),
        "audience_class_detail": item.get("audience_class_detail"),
        "recommended_card_ids": _worksheet_json(item.get("recommended_card_ids_json"), []),
        "sections": _worksheet_json(item.get("sections_json"), []),
        "scoring": item.get("scoring"),
        "pages": item.get("pages"),
        "_meta": _worksheet_json(item.get("_meta_json"), {}),
        "created_at": item.get("created_at"),
        "updated_at": item.get("updated_at"),
    }


def _worksheet_db_values(payload: dict, timestamp: str, created_at: str | None = None) -> dict:
    return {
        "id": payload["id"],
        "display_title": payload.get("display_title") or payload.get("source_title") or payload["id"],
        "source_title": payload.get("source_title"),
        "source_file": payload.get("source_file"),
        "category": payload.get("category"),
        "audience_class": payload.get("audience_class"),
        "reflex_node": payload.get("reflex_node"),
        "questions_json": json_dumps(payload.get("questions", [])),
        "dimensions_json": json_dumps(payload.get("dimensions", [])),
        "dimension_score_method": payload.get("dimension_score_method") or "sum",
        "scoring_notes_json": json_dumps(payload.get("scoring_notes", {})),
        "search_keywords_json": json_dumps(payload.get("search_keywords", [])),
        "boundary_notice": payload.get("boundary_notice"),
        "result_disclaimer": payload.get("result_disclaimer"),
        "instructions": payload.get("instructions"),
        "sensitive_category": str(payload.get("sensitive_category") or "none"),
        "profile_model_id": payload.get("profile_model_id"),
        "enabled_for_user": 1 if payload.get("enabled_for_user", False) else 0,
        "review_status": payload.get("review_status") or "pilot_review_required",
        "review_note": payload.get("review_note"),
        "source_version": payload.get("source_version"),
        "source_type": payload.get("source_type"),
        "audience": payload.get("audience"),
        "audience_class_detail": payload.get("audience_class_detail"),
        "recommended_card_ids_json": json_dumps(payload.get("recommended_card_ids", [])),
        "sections_json": json_dumps(payload.get("sections", [])),
        "scoring": payload.get("scoring"),
        "pages": payload.get("pages"),
        "_meta_json": json_dumps(payload.get("_meta", {})),
        "created_at": created_at or timestamp,
        "updated_at": timestamp,
    }


def _formal_admin_actor(*roles: str) -> dict:
    """Administrative actions must use a named actor's actual role."""
    actor = require_role(*roles, allow_legacy_admin=False)
    if (actor.get("original_role") or actor.get("role")) not in roles:
        raise AuthError("请使用具有相应权限的正式账号。", status=403)
    return actor


def _worksheet_payload(worksheet_id=None, *, disable=False):
    if disable and not request.get_data():
        payload = {}
    else:
        payload = request.get_json(silent=True)
    if not isinstance(payload, dict):
        raise ValueError("请提交 JSON 对象。")
    allowed = {"expected_updated_at"} if disable else WORKSHEET_WRITABLE_FIELDS | {"id"}
    if worksheet_id is not None:
        allowed = allowed | {"expected_updated_at"}
    if payload.keys() - allowed:
        raise ValueError("请求包含不支持的字段。")
    key = payload.get("id", worksheet_id)
    if not isinstance(key, str) or not key.strip() or key != key.strip() or len(key) > 128 or "/" in key:
        raise ValueError("测评 ID 不能为空、不能含路径分隔符或首尾空格，且最多 128 字。")
    if worksheet_id is not None and key != worksheet_id:
        raise ValueError("测评 ID 必须与路径一致。")
    versions = request.args.getlist("expected_updated_at")
    if "expected_updated_at" in payload:
        versions.append(payload.pop("expected_updated_at"))
    if versions and (
        worksheet_id is None or len(versions) != 1 or not isinstance(versions[0], str)
        or not versions[0].strip() or len(versions[0]) > 64
    ):
        raise ValueError("请提供一个有效的 expected_updated_at。")
    for field, value in payload.items():
        if field in {"questions", "sections"}:
            valid = isinstance(value, list) and all(isinstance(item, dict) for item in value)
        elif field in {"recommended_card_ids", "search_keywords"}:
            valid = isinstance(value, list) and all(isinstance(item, str) and item.strip() for item in value)
        elif field == "dimensions":
            valid = isinstance(value, list) and all(isinstance(item, (str, dict)) for item in value)
        elif field in {"_meta", "scoring_notes"}:
            valid = isinstance(value, dict)
        elif field == "pages":
            valid = value is None or (type(value) is int and 0 <= value <= 2147483647)
        elif field == "enabled_for_user":
            valid = isinstance(value, bool)
        elif field == "review_status":
            valid = isinstance(value, str) and 0 < len(value) <= 64
        else:
            valid = value is None or isinstance(value, str)
        if not valid:
            raise ValueError(f"字段 {field} 的格式或取值无效。")
    # Also reject non-finite numbers nested inside question/score definitions.
    try:
        json.dumps(payload, allow_nan=False, ensure_ascii=False).encode("utf-8")
    except (ValueError, RecursionError):
        raise ValueError("请检查题库文本和计分值。") from None
    return payload, versions[0] if versions else None


def _worksheet_conflict():
    return fail("worksheet_conflict", "测评已被修改，请刷新后重试。", status=409)


def _change_worksheet(conn, current, changes):
    """Even legacy clients must not overwrite a concurrent edit after our read."""
    version = current["updated_at"]
    timestamp = now_iso()
    if timestamp == version:
        from datetime import datetime

        timestamp = (datetime.fromisoformat(version) + timedelta(microseconds=1)).isoformat()
    row = _worksheet_db_values({**current, **changes}, timestamp)
    # Only write fields explicitly changed, never normalize unrelated historical JSON.
    fields = [key if key in row else f"{key}_json" for key in sorted(changes)]
    fields.append("updated_at")
    assignments = ", ".join(f"{field} = ?" for field in fields)
    result = conn.execute(
        f"UPDATE assessment_worksheets SET {assignments} WHERE id = ? AND updated_at = ?",
        [*(row[field] for field in fields), current["id"], version],
    )
    if result.rowcount != 1:
        return None
    updated = conn.execute("SELECT * FROM assessment_worksheets WHERE id = ?", (current["id"],)).fetchone()
    return _worksheet_from_row(updated)


def _admin_list_query(default_limit):
    """Cap filtered scans; the legacy unpaged worksheet list has no limit."""
    for key in ("q", "offset", "limit"):
        if len(request.args.getlist(key)) > 1:
            raise ValueError("请勿重复提交查询参数。")
    q = request.args.get("q", "")
    if len(q) > 100:
        raise ValueError("搜索词最多 100 字。")
    try:
        limit = int(request.args["limit"]) if "limit" in request.args else default_limit
        offset = int(request.args.get("offset", "0"))
    except ValueError:
        raise ValueError("limit 和 offset 必须为整数。") from None
    if (limit is not None and not 1 <= limit <= 100) or not 0 <= offset <= 10000:
        raise ValueError("limit 需为 1 至 100，offset 需为 0 至 10000。")
    return q.strip(), limit, offset


def _literal_contains(value):
    return "%" + value.replace("!", "!!").replace("%", "!%").replace("_", "!_") + "%"


def _parse_export_limit(value: str | None) -> tuple[int | None, tuple | None]:
    if value in (None, ""):
        return DEFAULT_EXPORT_LIMIT, None
    if value == "all":
        return ALL_EXPORT_LIMIT, None
    try:
        limit = int(value)
    except (TypeError, ValueError):
        return None, fail("invalid_export_limit", "limit 必须是整数", status=400)
    if limit <= 0:
        return None, fail("invalid_export_limit", "limit 必须大于 0", status=400)
    if limit > MAX_EXPORT_LIMIT:
        return None, fail("invalid_export_limit", "limit 不能超过 5000", status=400)
    return limit, None


_RECORD_PARENT_PERMISSION = (
    "(module_type <> 'parent_assessment' OR EXISTS ("
    "SELECT 1 FROM parent_assessment_submissions p "
    "WHERE p.id = records.source_id AND p.user_id = records.user_id "
    "AND p.research_consent = 1 AND p.export_allowed = 1))"
)


def _fetch_export_rows(conn, table, clauses, params, limit, *, by_person=False):
    """Select once with a stable tie-breaker. All table names come from the server catalog."""
    where = " WHERE " + " AND ".join(clauses) if clauses else ""
    if by_person:
        # Limit people, not responses; keep all of each selected person's sheets.
        count = conn.execute(
            f"SELECT COUNT(DISTINCT user_id) AS count FROM assessment_results{where}", params
        ).fetchone()["count"]
        people = (
            "SELECT user_id FROM (SELECT user_id, MAX(created_at) AS last_at FROM assessment_results "
            f"{where} GROUP BY user_id ORDER BY last_at DESC, user_id ASC LIMIT ?) AS chosen"
        )
        rows = conn.execute(
            f"SELECT * FROM assessment_results{where} AND user_id IN ({people}) ORDER BY created_at, id",
            [*params, *params, limit],
        ).fetchall()
    else:
        count = conn.execute(f"SELECT COUNT(*) AS count FROM {table}{where}", params).fetchone()["count"]
        rows = conn.execute(
            f"SELECT * FROM {table}{where} ORDER BY created_at DESC, id DESC LIMIT ?", [*params, limit]
        ).fetchall()
    return rows, count


def _export_source_snapshot(rows):
    """Keep only identity and policy/version fields, never free text or answers."""
    if not rows or "user_id" not in rows[0].keys():
        return (), {}
    fields = (
        "user_id", "updated_at", "export_allowed", "research_consent", "module_type",
        "source_id", "withdrawn_at", "status", "risk_level", "requires_review",
    )
    columns = tuple(key for key in fields if key in rows[0].keys())
    return columns, {row["id"]: tuple(row[key] for key in columns) for row in rows}


def _export_source_current(conn, table, snapshot) -> bool:
    """Row-specific withdrawals and partial erasure may leave the account active."""
    columns, expected = snapshot
    ids = sorted(expected)
    lock = " FOR UPDATE" if getattr(conn, "provider", "sqlite") == "mysql" else ""
    linked = f" AND {_RECORD_PARENT_PERMISSION}" if table == "records" else ""
    for start in range(0, len(ids), 300):
        batch = ids[start:start + 300]
        placeholders = ", ".join("?" for _ in batch)
        rows = conn.execute(
            f"SELECT id, {', '.join(columns)} FROM {table} "
            f"WHERE id IN ({placeholders}){linked} ORDER BY id{lock}",
            batch,
        ).fetchall()
        if len(rows) != len(batch) or any(
            tuple(row[key] for key in columns) != expected[row["id"]] for row in rows
        ):
            return False
    return True


def _active_assessment_ids() -> list[str]:
    payload = load_content_json("assessment_worksheets.json")
    return [item["id"] for item in payload.get("worksheets", []) if isinstance(item, dict) and item.get("id")]


def _append_research_consent_filter(conn, where_clauses: list[str], params: list, column: str = "user_id") -> None:
    # Deletion and research withdrawal are independent. Never export a deleted
    # participant's retained records, including in legacy opt-out environments.
    where_clauses.append(f"{column} NOT IN (SELECT id FROM users WHERE status = 'deleted')")
    if current_app.config.get("STRICT_RESEARCH_EXPORT_OPT_IN"):
        clause, clause_params = research_authorized_filter(conn, column)
    else:
        clause, clause_params = research_revoked_filter(conn, column)
    if clause:
        where_clauses.append(clause)
        params.extend(clause_params)


def _append_diary_export_filters(conn, clauses: list[str], params: list) -> None:
    # Keep the export's existing creation-date and participant filters.
    filters, values = build_diary_filter_clauses(
        request.args, table_alias="", allow_user_id=False, allow_id=True, include_date_filters=False,
    )
    clauses.extend(filters)
    params.extend(values)
    anonymous_id = request.args.get("anonymous_id", "").strip()
    if anonymous_id:
        matches = resolve_diary_anonymous_user_ids(
            conn, anonymous_id, " AND ".join(clauses), params, table="emotion_diaries",
        )
        clauses.append(f"user_id IN ({', '.join('?' for _ in matches)})" if matches else "1 = 0")
        params.extend(matches)


def _append_goal_export_filters(conn, clauses: list[str], params: list) -> None:
    # Resolve anonymous prefixes only within the authorized, filtered export scope.
    filters, values = build_goal_filter_clauses(
        request.args, table_alias="", allow_user_id=False, allow_id=True, allow_keyword=False,
    )
    clauses.extend(filters)
    params.extend(values)
    anonymous_id = request.args.get("anonymous_id", "").strip()
    if anonymous_id:
        matches = resolve_goal_anonymous_user_ids(
            conn, anonymous_id, " AND ".join(clauses), params, table="goals",
        )
        clauses.append(f"user_id IN ({', '.join('?' for _ in matches)})" if matches else "1 = 0")
        params.extend(matches)


def _append_checkin_export_filters(conn, clauses: list[str], params: list) -> None:
    filters, values = build_checkin_filter_clauses(
        request.args, table_alias="", allow_user_id=False, allow_id=True, allow_keyword=False,
    )
    clauses.extend(filters)
    params.extend(values)
    anonymous_id = request.args.get("anonymous_id", "").strip()
    if anonymous_id:
        matches = resolve_checkin_anonymous_user_ids(
            conn, anonymous_id, " AND ".join(clauses), params, table="checkins",
        )
        clauses.append(f"user_id IN ({', '.join('?' for _ in matches)})" if matches else "1 = 0")
        params.extend(matches)


def _parse_export_date_range(date_from_raw: str | None, date_to_raw: str | None):
    date_from = str(date_from_raw or "").strip()
    date_to = str(date_to_raw or "").strip()
    parsed_from: date | None = None
    parsed_to: date | None = None
    if date_from:
        try:
            parsed_from = date.fromisoformat(date_from)
        except ValueError:
            return None, None, None, None, fail("invalid_date_range", "date_from 必须为 YYYY-MM-DD 格式。", status=400)
    if date_to:
        try:
            parsed_to = date.fromisoformat(date_to)
        except ValueError:
            return None, None, None, None, fail("invalid_date_range", "date_to 必须为 YYYY-MM-DD 格式。", status=400)
    if parsed_from and parsed_to and parsed_from > parsed_to:
        return None, None, None, None, fail("invalid_date_range", "开始日期不能晚于结束日期。", status=400)
    start_iso = f"{parsed_from.isoformat()}T00:00:00" if parsed_from else None
    end_exclusive_iso = None
    if parsed_to and parsed_to < date.max:
        end_exclusive_iso = f"{(parsed_to + timedelta(days=1)).isoformat()}T00:00:00"
    return start_iso, end_exclusive_iso, date_from or None, date_to or None, None


def _append_date_range_filter(
    where_clauses: list[str],
    params: list,
    start_iso: str | None,
    end_exclusive_iso: str | None,
    column: str = "created_at",
) -> None:
    if start_iso:
        where_clauses.append(f"{column} >= ?")
        params.append(start_iso)
    if end_exclusive_iso:
        where_clauses.append(f"{column} < ?")
        params.append(end_exclusive_iso)


def _anonymous_id(user_id: str) -> str:
    digest = anonymized_digest(user_id)[:12]
    return f"anon_{digest}"


def _value_hash(value: str | None) -> str:
    if not value:
        return ""
    return anonymized_digest(value)[:12]


def _safe_text_length(value) -> int:
    return len(str(value or ""))


def _json_list_count(value) -> int:
    parsed = _loads(value, [])
    return len(parsed) if isinstance(parsed, list) else 0


def _json_dict_keys(value) -> str:
    parsed = _loads(value, {})
    if not isinstance(parsed, dict):
        return ""
    return ",".join(sorted(str(key) for key in parsed.keys()))


def _goal_export_rows(rows) -> list[dict]:
    return [
        {
            "id": row["id"],
            "anonymous_id": _anonymous_id(row["user_id"]),
            "scene": mask_context_value(row["scene"])[0],
            "status": row["status"],
            "smart_goal_length": _safe_text_length(row["smart_goal"]),
            "motivation_length": _safe_text_length(row["motivation"]),
            "start_date": row["start_date"],
            "created_at": row["created_at"],
            "updated_at": row["updated_at"],
        }
        for row in rows
    ]


def _diary_export_rows(rows) -> list[dict]:
    rows = map(decrypt_diary_fields, rows)
    return [
        {
            "id": row["id"],
            "anonymous_id": _anonymous_id(row["user_id"]),
            "goal_id": row["goal_id"],
            "event_time": mask_context_value(row["event_time"])[0],
            "scene": mask_context_value(row["scene"])[0],
            "parent_emotion": mask_context_value(row["parent_emotion"])[0],
            "parent_emotion_intensity": row["parent_emotion_intensity"],
            "child_emotion": mask_context_value(row["child_emotion"])[0],
            "child_emotion_intensity": row["child_emotion_intensity"],
            "event_description_length": _safe_text_length(row["event_description"]),
            "automatic_thought_length": _safe_text_length(row["automatic_thought"]),
            "body_sensation_length": _safe_text_length(row["body_sensation"]),
            "behavior_length": _safe_text_length(row["behavior"]),
            "raw_text_length": _safe_text_length(row["raw_text"]),
            "created_at": row["created_at"],
            "updated_at": row["updated_at"],
        }
        for row in rows
    ]


def _feedback_export_rows(rows) -> list[dict]:
    return [
        {
            "id": row["id"],
            "anonymous_id": _anonymous_id(row["user_id"] or ""),
            "diary_id": row["diary_id"],
            "tags_count": _json_list_count(row["tags_json"]),
            "tags_json": row["tags_json"],
            "trigger_summary_length": _safe_text_length(row["trigger_summary"]),
            "pattern_summary_length": _safe_text_length(row["pattern_summary"]),
            "supportive_feedback_length": _safe_text_length(row["supportive_feedback"]),
            "alternative_response_length": _safe_text_length(row["alternative_response"]),
            "recommended_card_ids_json": row["recommended_card_ids_json"],
            "risk_level": row["risk_level"],
            "created_at": row["created_at"],
        }
        for row in rows
    ]


def _checkin_export_rows(rows) -> list[dict]:
    return [
        {
            "id": row["id"],
            "anonymous_id": _anonymous_id(row["user_id"]),
            "card_id": row["card_id"],
            "diary_id": row["diary_id"],
            "completed": row["completed"],
            "emotion_before": mask_context_value(row["emotion_before"])[0],
            "emotion_after": mask_context_value(row["emotion_after"])[0],
            "reflection_length": _safe_text_length(row["reflection"]),
            "created_at": row["created_at"],
        }
        for row in rows
    ]


def _assessment_export_rows(rows) -> list[dict]:
    return [
        {
            "id": row["id"],
            "anonymous_id": _anonymous_id(row["user_id"]),
            "worksheet_id": row["worksheet_id"],
            "worksheet_title": row["worksheet_title"],
            "category": row["category"],
            "answers_count": _json_list_count(row["answers_json"]),
            "scores_keys": _json_dict_keys(row["scores_json"]),
            "total_score": row["total_score"],
            "result_summary_length": _safe_text_length(row["result_summary"]),
            "created_at": row["created_at"],
        }
        for row in rows
    ]


def _weekly_report_export_rows(rows) -> list[dict]:
    return [
        {
            "id": row["id"],
            "anonymous_id": _anonymous_id(row["user_id"]),
            "week_start": row["week_start"],
            "week_end": row["week_end"],
            "frequent_scenes_count": _json_list_count(row["frequent_scenes_json"]),
            "frequent_emotions_count": _json_list_count(row["frequent_emotions_json"]),
            "common_patterns_count": _json_list_count(row["common_patterns_json"]),
            "completed_cards_count": _json_list_count(row["completed_cards_json"]),
            "next_week_suggestion_length": _safe_text_length(row["next_week_suggestion"]),
            "created_at": row["created_at"],
        }
        for row in rows
    ]


def _supervision_export_rows(rows) -> list[dict]:
    return [
        {
            "id": row["id"],
            "anonymous_id": _anonymous_id(row["user_id"]),
            "diary_id": row["diary_id"],
            "message_length": _safe_text_length(row["message"]),
            "contact_length": _safe_text_length(row["contact"]),
            "risk_hint_length": _safe_text_length(row["risk_hint"]),
            "risk_level": row["risk_level"],
            "status": row["status"],
            "supervisor_reply_length": _safe_text_length(row["supervisor_reply"]),
            "created_at": row["created_at"],
            "replied_at": row["replied_at"],
        }
        for row in rows
    ]


def _cards_export_rows(rows) -> list[dict]:
    return [
        {
            "id": row["id"],
            "type": row["type"],
            "title": row["title"],
            "tags_json": row["tags_json"],
            "enabled": row["enabled"],
            "version": row["version"],
            "duration_minutes": row["duration_minutes"],
            "steps_count": _json_list_count(row["steps_json"]),
            "purpose_length": _safe_text_length(row["purpose"]),
            "example_length": _safe_text_length(row["example"]),
            "created_at": row["created_at"],
            "updated_at": row["updated_at"],
        }
        for row in rows
    ]


EXPORT_ROW_TRANSFORMS = {
    "goals": _goal_export_rows,
    "diaries": _diary_export_rows,
    "feedback": _feedback_export_rows,
    "checkins": _checkin_export_rows,
    "assessments": _assessment_export_rows,
    "reports": _weekly_report_export_rows,
    "supervision": _supervision_export_rows,
    "cards": _cards_export_rows,
}


def _profile_export_rows(rows) -> list[dict]:
    export_rows = []
    for row in rows:
        item = dict(row)
        try:
            dimensions = json.loads(item.get("dimensions_json") or "[]")
        except json.JSONDecodeError:
            dimensions = []
        try:
            recommended_card_ids = json.loads(item.get("recommended_task_ids_json") or "[]")
        except json.JSONDecodeError:
            recommended_card_ids = []
        report = _loads(item.get("report_json"), {})
        consent_summary = report.get("consent_summary", {}) if isinstance(report, dict) else {}
        research_consent = consent_summary.get("research_authorization", {}) if isinstance(consent_summary, dict) else {}
        dimension_summary = "；".join(
            f"{dimension.get('label')}: {dimension.get('level')}"
            for dimension in dimensions
            if isinstance(dimension, dict)
        )
        export_rows.append(
            {
                "id": item.get("id"),
                "anonymous_id": item.get("anonymous_id") or _anonymous_id(item.get("user_id") or ""),
                "assessment_result_id": item.get("assessment_result_id"),
                "profile_code": item.get("profile_code"),
                "profile_name": item.get("profile_name"),
                "confidence": item.get("confidence"),
                "risk_level": item.get("risk_level"),
                "requires_review": item.get("requires_review"),
                "research_authorization_status": research_consent.get("status"),
                "consent_summary_json": json.dumps(consent_summary, ensure_ascii=False),
                "dimension_summary": dimension_summary,
                "recommended_card_ids": ",".join(recommended_card_ids),
                "rules_version": item.get("rules_version"),
                "export_allowed": item.get("export_allowed"),
                "data_quality": item.get("data_quality"),
                "created_at": item.get("created_at"),
            }
        )
    return export_rows


def _record_export_rows(rows) -> list[dict]:
    export_rows = []
    for row in rows:
        item = dict(row)
        data = _loads(item.get("data_json"), {})
        recommended_card_ids = data.get("recommended_card_ids") or data.get("recommended_task_ids") or []
        if not isinstance(recommended_card_ids, list):
            recommended_card_ids = []
        export_rows.append(
            {
                "id": item.get("id"),
                "anonymous_id": data.get("anonymous_id") or _anonymous_id(item.get("user_id") or ""),
                "module_type": item.get("module_type"),
                "source_id": item.get("source_id"),
                "risk_level": data.get("risk_level", ""),
                "requires_review": 1 if data.get("requires_review") else 0,
                "profile_code": data.get("profile_code", ""),
                "profile_name": data.get("profile_name", ""),
                "recommended_card_ids": ",".join(str(card_id) for card_id in recommended_card_ids),
                "data_keys": ",".join(sorted(str(key) for key in data.keys())),
                "created_at": item.get("created_at"),
                "updated_at": item.get("updated_at"),
                "export_allowed": item.get("export_allowed"),
            }
        )
    return export_rows


def _profile_rows_contain_high_risk(rows) -> bool:
    return any(row["risk_level"] == "high" or bool(row["requires_review"]) for row in rows)


def _record_rows_contain_high_risk(rows) -> bool:
    for row in rows:
        data = _loads(row["data_json"], {})
        if data.get("risk_level") == "high" or bool(data.get("requires_review")):
            return True
    return False


def _loads(value, fallback):
    if not value:
        return fallback
    try:
        return json.loads(value)
    except json.JSONDecodeError:
        return fallback


def _student_followup_rows(rows) -> list[dict]:
    return [
        {
            "id": row["id"],
            "profile_id": row["profile_id"],
            "anonymous_id": _anonymous_id(row["user_id"]),
            "round_no": row["round_no"],
            "fit": normalize_followup_choice("fit", row["fit"]),
            "task_done": normalize_followup_choice("task_done", row["task_done"]),
            "state_score": row["state_score"],
            "text_length": len(row["text"] or ""),
            "keywords_json": row["keywords_json"],
            "created_at": row["created_at"],
        }
        for row in rows
    ]


def _sandplay_rows(rows) -> list[dict]:
    export_rows = []
    for row in rows:
        summary = _loads(row["summary_json"], {})
        scene = _loads(row["scene_json"], {})
        export_rows.append(
            {
                "id": row["id"],
                "profile_id": row["profile_id"],
                "anonymous_id": _anonymous_id(row["user_id"]),
                "task_title": normalize_sandplay_task_title(row["task_title"]),
                "symbol_count": summary.get("symbol_count"),
                "stress_count": summary.get("stress_count"),
                "resource_count": summary.get("resource_count"),
                "category_counts_json": json.dumps(summary.get("category_counts", {}), ensure_ascii=False),
                "reflection_length": len(row["reflection_text"] or ""),
                "scene_symbol_count": len(scene.get("symbols", [])) if isinstance(scene, dict) else "",
                "created_at": row["created_at"],
            }
        )
    return export_rows


def _parent_export_rows(rows) -> list[dict]:
    export_rows = []
    for row in rows:
        scores = _loads(row["scores_json"], {})
        report = _loads(row["report_json"], {})
        quality = _loads(row["quality_flags_json"], {})
        scale_scores = scores.get("scale_scores", {}).get("scales", {})
        scs = scale_scores.get("SCS_SF_CN_12", {})
        ius = scale_scores.get("IUS_12_CN", {})
        export_rows.append(
            {
                "id": row["id"],
                "anonymous_id": row["anonymous_id"],
                "participant_code": row["participant_code"],
                "research_consent": row["research_consent"],
                "research_consent_status": "agreed" if row["research_consent"] else "declined",
                "study_batch": row["study_batch"],
                "source_channel": row["source_channel"],
                "profile_key": row["profile_key"],
                "report_role": report.get("role"),
                "SCS_SF_CN_12_total": scs.get("total"),
                "SCS_SF_CN_12_mean": scs.get("mean"),
                "IUS_12_CN_total": ius.get("total"),
                "IUS_12_CN_mean": ius.get("mean"),
                "duration_seconds": row["duration_seconds"],
                "quality_flags": ",".join(quality.get("flags", [])),
                "created_at": row["created_at"],
            }
        )
    return export_rows


def _scale_items(payload: dict, instrument: str) -> list[dict]:
    rows = []
    for scale in payload.get("scales", []):
        for item in scale.get("items", []):
            rows.append(
                {
                    "instrument": instrument,
                    "scale_code": scale.get("scale_code"),
                    "scale_name": scale.get("name"),
                    "item_code": item.get("item_code"),
                    "display_order": item.get("display_order"),
                    "item_text": item.get("text"),
                    "dimension": item.get("dimension"),
                    "feature": item.get("feature"),
                    "reverse_scored": 1 if item.get("reverse_scored") else 0,
                    "source_version": scale.get("source_version", payload.get("version")),
                    "source_item": item.get("source_item", ""),
                }
            )
    return rows


def _codebook_rows() -> list[dict]:
    return _scale_items(load_parent_scales(), "parent_dual_scale") + _scale_items(load_student_scales(), "student_profile")


@bp.get("/worksheets")
def list_admin_worksheets():
    try:
        _formal_admin_actor("admin")
        q, limit, offset = _admin_list_query(50 if request.args else None)
    except AuthError as exc:
        return auth_error_response(exc)
    except ValueError as exc:
        return fail("validation_error", str(exc), status=400)
    clauses, params = [], []
    if q:
        columns = ("id", "display_title", "source_title", "category")
        clauses.append("(" + " OR ".join(f"{key} LIKE ? ESCAPE '!'" for key in columns) + ")")
        params.extend([_literal_contains(q)] * len(columns))
    for key in ("review_status", "category", "audience_class", "enabled_for_user"):
        value = request.args.get(key, "").strip()
        if len(value) > 100 or len(request.args.getlist(key)) > 1:
            return fail("validation_error", "筛选项过长或重复。", status=400)
        if not value:
            continue
        if key == "enabled_for_user":
            value = {"1": 1, "0": 0, "true": 1, "false": 0}.get(value.lower())
            if value is None:
                return fail("validation_error", "开放状态无效。", status=400)
        clauses.append(f"{key} = ?")
        params.append(value)
    where = " WHERE " + " AND ".join(clauses) if clauses else ""
    query = f"SELECT * FROM assessment_worksheets{where} ORDER BY updated_at DESC, id ASC"
    with get_connection() as conn:
        if limit is not None:
            total = conn.execute(f"SELECT COUNT(*) AS n FROM assessment_worksheets{where}", params).fetchone()["n"]
            rows = conn.execute(query + " LIMIT ? OFFSET ?", [*params, limit, offset]).fetchall()
        else:
            rows = conn.execute(query, params).fetchall()
            total = len(rows)
    return ok({
        "items": [_worksheet_from_row(row) for row in rows], "count": len(rows),
        "total_count": total, "limit": limit, "offset": offset, "has_more": offset + len(rows) < total,
    })


@bp.post("/worksheets")
def create_admin_worksheet():
    try:
        actor = _formal_admin_actor("admin")
        payload, _ = _worksheet_payload()
    except AuthError as exc:
        return auth_error_response(exc)
    except ValueError as exc:
        return fail("validation_error", str(exc), status=400)
    if payload.get("enabled_for_user"):
        return fail("review_required", "请先保存为待复核，再通过内容审核流程开放。", status=400)
    payload.update(enabled_for_user=False, review_status="pilot_review_required")
    row = _worksheet_db_values(payload, now_iso())
    with get_connection() as conn:
        try:
            conn.execute(
                f"INSERT INTO assessment_worksheets ({', '.join(row)}) VALUES ({', '.join('?' for _ in row)})",
                list(row.values()),
            )
        except Exception as exc:
            # SQLite extended primary-key/unique constraint codes and MySQL ER_DUP_ENTRY only.
            if (getattr(exc, "sqlite_errorname", "") not in {"SQLITE_CONSTRAINT_PRIMARYKEY", "SQLITE_CONSTRAINT_UNIQUE"}
                    and not (exc.args and exc.args[0] == 1062)):
                raise
            return fail("worksheet_exists", "该测评 ID 已存在，请改用更新接口。", status=409)
        saved = _worksheet_from_row(row)
        write_audit_log(
            conn, action="create_assessment_worksheet", actor_id=actor["id"],
            target_type="assessment_worksheet", target_id=payload["id"],
            metadata={"review_status": saved["review_status"], "enabled_for_user": False},
        )
        conn.commit()
    return ok(saved, status=201)


@bp.put("/worksheets/<worksheet_id>")
def update_admin_worksheet(worksheet_id: str):
    try:
        actor = _formal_admin_actor("admin")
        changes, expected = _worksheet_payload(worksheet_id)
    except AuthError as exc:
        return auth_error_response(exc)
    except ValueError as exc:
        return fail("validation_error", str(exc), status=400)
    changes.pop("id", None)
    if not changes:
        return fail("missing_fields", "没有可更新的字段", status=400)
    if changes.get("enabled_for_user"):
        return fail("review_required", "请通过内容审核流程开放测评。", status=400)
    with get_connection() as conn:
        existing = conn.execute("SELECT * FROM assessment_worksheets WHERE id = ?", (worksheet_id,)).fetchone()
        if existing is None:
            return fail("not_found", "没有找到对应测评。", status=404)
        current = _worksheet_from_row(existing)
        if expected is not None and current["updated_at"] != expected:
            return _worksheet_conflict()
        # Compare typed JSON, not Python equality (true == 1). Only reviewer notes
        # and explicit lifecycle controls are exempt from content re-review.
        substantive = any(
            json.dumps(changes[key], sort_keys=True) != json.dumps(current[key], sort_keys=True)
            for key in changes.keys() - {"review_note", "review_status", "enabled_for_user"}
        )
        if substantive:
            changes.update(enabled_for_user=False, review_status="pilot_review_required")
        elif "review_status" in changes:
            if changes["review_status"] not in {"pilot_review_required", "disabled"}:
                return fail("review_required", "审核通过须经内容审核流程。", status=400)
            changes["enabled_for_user"] = False
        saved = _change_worksheet(conn, current, changes)
        if saved is None:
            return _worksheet_conflict()
        write_audit_log(
            conn, action="update_assessment_worksheet", actor_id=actor["id"],
            target_type="assessment_worksheet", target_id=worksheet_id,
            metadata={"fields": sorted(changes), "review_reset": substantive},
        )
        conn.commit()
    return ok(saved)


@bp.delete("/worksheets/<worksheet_id>")
def disable_admin_worksheet(worksheet_id: str):
    try:
        actor = _formal_admin_actor("admin")
        _, expected = _worksheet_payload(worksheet_id, disable=True)
    except AuthError as exc:
        return auth_error_response(exc)
    except ValueError as exc:
        return fail("validation_error", str(exc), status=400)
    with get_connection() as conn:
        existing = conn.execute("SELECT * FROM assessment_worksheets WHERE id = ?", (worksheet_id,)).fetchone()
        if existing is None:
            return fail("not_found", "没有找到对应测评。", status=404)
        if expected is not None and existing["updated_at"] != expected:
            return _worksheet_conflict()
        changes = {"enabled_for_user": False, "review_status": "disabled"}
        saved = _change_worksheet(conn, _worksheet_from_row(existing), changes)
        if saved is None:
            return _worksheet_conflict()
        write_audit_log(
            conn, action="disable_assessment_worksheet", actor_id=actor["id"],
            target_type="assessment_worksheet", target_id=worksheet_id, metadata=changes,
        )
        conn.commit()
    return ok(saved)


@bp.get("/content-sync/plan")
def content_sync_plan():
    """Read-only diff between deployed content and its database copy, with a full backup."""
    try:
        require_role("admin", allow_legacy_admin=False)
    except AuthError as exc:
        return auth_error_response(exc)
    return ok(plan_content_sync())


_HISTORY_TYPES = set(EXPORT_TABLES) | {TEXT_EXPORT_TYPE, "codebook"}


def query_recent_export_history(conn, limit: int = 10, offset: int = 0, export_type: str = "", q: str = "") -> dict:
    """Only query visible summary fields; never search hidden audit metadata."""
    safe_limit = max(1, min(int(limit or 10), 100))
    offset = max(0, int(offset))
    clauses = ["a.target_type = 'export'"]
    params = []
    if export_type:
        clauses.append("a.target_id = ?")
        params.append(export_type)
    if q:
        clauses.append("a.target_id LIKE ? ESCAPE '!'")
        params.append(_literal_contains(q))
    source = "FROM audit_logs a LEFT JOIN users u ON u.id = a.actor_id WHERE " + " AND ".join(clauses)
    total = conn.execute(f"SELECT COUNT(*) AS n {source}", params).fetchone()["n"]
    rows = conn.execute(
        f"""
        SELECT a.id, a.target_id, a.metadata_json, a.created_at, u.role AS actor_role
        {source}
        ORDER BY a.created_at DESC, a.sequence_no DESC
        LIMIT ? OFFSET ?
        """,
        [*params, safe_limit, offset],
    ).fetchall()
    items = []
    roles = {"admin": "管理员", "supervisor": "督导", "researcher": "研究员"}
    for row in rows:
        try:
            meta = json_loads(row["metadata_json"], {})
        except (TypeError, json.JSONDecodeError):
            meta = {}
        if not isinstance(meta, dict):
            meta = {}
        role = row["actor_role"] if row["actor_role"] in roles else "staff"
        count = meta.get("row_count_exported", meta.get("row_count"))
        items.append({
            "id": str(row["id"]),
            "export_type": row["target_id"] if row["target_id"] in _HISTORY_TYPES else "other",
            "actor_label": roles.get(role, "研究成员"),
            "actor_role": role,
            "row_count": count if type(count) is int and count >= 0 else 0,
            "raw_text_included": bool(meta.get("raw_text_included")),
            "contains_high_risk": bool(meta.get("contains_high_risk")),
            "created_at": str(row["created_at"] or ""),
        })
    return {
        "total_count": total, "latest_at": items[0]["created_at"] if items else None,
        "items": items, "limit": safe_limit, "offset": offset, "has_more": offset + len(items) < total,
    }


def build_content_health_summary() -> dict:
    """Inspect deployed content files and profile model integrity using app.check_content_health."""
    from pathlib import Path
    from app import check_content_health

    configured_dir = current_app.config.get("CONTENT_DIR")
    content_dir = Path(configured_dir) if configured_dir else Path(__file__).resolve().parents[2] / "content"
    channel = str(current_app.config.get("DEPLOYMENT_CHANNEL") or "internal_admin")
    raw = check_content_health(content_dir, deployment_channel=channel)
    missing_files = list(raw.get("missing_files") or [])
    invalid_models = sorted(
        set(list(raw.get("invalid_profile_artifacts") or []) + list(raw.get("ungoverned_profile_models") or []))
    )
    return {
        "ok": bool(raw.get("ok")),
        "missing_count": len(missing_files),
        "invalid_model_count": len(invalid_models),
        "missing_files": missing_files,
        "invalid_models": invalid_models,
        "content_versions": raw.get("content_versions") or {},
    }


@bp.get("/export-history")
def list_export_history():
    try:
        _formal_admin_actor("researcher", "supervisor", "admin")
        q, limit, offset = _admin_list_query(10)
    except AuthError as exc:
        return auth_error_response(exc)
    except ValueError as exc:
        return fail("validation_error", str(exc), status=400)
    kind = request.args.get("type", "")
    if len(kind) > 64 or len(request.args.getlist("type")) > 1 or (kind and kind not in _HISTORY_TYPES):
        return fail("validation_error", "导出类型无效。", status=400)
    with get_connection() as conn:
        return ok(query_recent_export_history(conn, limit=limit, offset=offset, export_type=kind, q=q))


@bp.get("/content-health")
def get_admin_content_health():
    try:
        require_role("researcher", "supervisor", "admin", allow_legacy_admin=False)
    except AuthError as exc:
        return auth_error_response(exc)
    return ok(build_content_health_summary())


def _smoke_step(steps: list, step_id: str, label: str, check) -> bool:
    started = perf_counter()
    try:
        passed, summary = check()
        status = "passed" if passed else "failed"
    except Exception:
        current_app.logger.exception("integration_smoke_step_failed: %s", step_id)
        status, summary = "failed", "检查未完成，请管理员查看服务日志。"
    steps.append({"id": step_id, "label": label, "status": status,
                  "duration_ms": round((perf_counter() - started) * 1000, 2), "summary": summary})
    return status == "passed"


def _smoke_database_read():
    with get_connection() as conn:
        conn.execute("SELECT COUNT(*) AS count FROM emotion_diaries").fetchone()
        conn.execute("SELECT COUNT(*) AS count FROM feedback_results").fetchone()
    return True, "日记与反馈表可读取，未读取参与者正文。"


def _smoke_content_health():
    health = build_content_health_summary()
    return health["ok"], f"缺失内容 {health['missing_count']} 项，异常模型 {health['invalid_model_count']} 项。"


def _smoke_cards_ready():
    from services.card_service import recommend_cards

    cards = recommend_cards(limit=3)
    return bool(cards), f"当前发布规则下可推荐训练卡 {len(cards)} 张。"


def _smoke_risk_dry_run():
    from services.risk_service import check_text_risk

    result = check_text_risk("今天先暂停片刻，记录当下感受。", source="integration_smoke")
    return result["risk_level"] == "low", "已用固定合成文本运行风险规则，未保存记录。"


@bp.get("/integration-smoke/probe")
def integration_smoke_probe():
    try:
        actor = require_role("researcher", "supervisor", "admin", allow_legacy_admin=False)
    except AuthError as exc:
        return auth_error_response(exc)
    steps = []
    _smoke_step(steps, "auth_and_channel", "身份与部署通道", lambda: (
        True, f"已验证 {actor['role']} 身份；部署通道 {current_app.config.get('DEPLOYMENT_CHANNEL')}。",
    ))
    _smoke_step(steps, "database_read", "数据库只读检查", _smoke_database_read)
    _smoke_step(steps, "content_catalog_health", "内容目录健康", _smoke_content_health)
    _smoke_step(steps, "card_recommendation_ready", "训练卡推荐就绪", _smoke_cards_ready)
    _smoke_step(steps, "risk_engine_dry_run", "风险规则合成检查", _smoke_risk_dry_run)
    return ok({"ok": all(step["status"] == "passed" for step in steps),
               "mode": "read_only_probe", "db_delta": 0, "steps": steps, "checked_at": now_iso()})


def _run_controlled_smoke(actor: dict) -> dict:
    from database import prefetch_content_artifacts
    from services.card_service import recommend_cards
    from services.feedback_service import generate_feedback
    from services.risk_service import check_text_risk
    from services.training_reference_service import recommendation_catalog

    # No HTTP calls or independently committed writers: every synthetic row belongs
    # to this connection's transaction, including any trigger-created risk review.
    diary_id, feedback_id = f"smoke-d-{uuid4().hex}", f"smoke-f-{uuid4().hex}"
    steps = []
    payload = {"scene": "合成联调", "event_description": "今天先暂停片刻，记录当下感受。",
               "parent_emotion": "平静", "parent_emotion_intensity": 2}
    # Catalog resolution can use its own connection. Do not hold a writer during it.
    try:
        catalog = recommendation_catalog()
    except Exception as exc:
        # Preserve this probe's per-step failure contract without logging content.
        current_app.logger.error("integration_smoke_catalog_failed: %s", type(exc).__name__)
        catalog = None
    tags = []
    with get_connection() as conn:
        feedback = {}

        def create_diary():
            timestamp = now_iso()
            conn.execute(
                """INSERT INTO emotion_diaries
                (id, user_id, scene, event_description, parent_emotion, parent_emotion_intensity, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)""",
                (diary_id, actor["id"], payload["scene"], payload["event_description"],
                 payload["parent_emotion"], payload["parent_emotion_intensity"], timestamp, timestamp),
            )
            return True, "合成日记已写入未提交事务。"

        def create_feedback():
            if catalog is None:
                return False, "训练卡目录读取失败，已停止生成反馈。"
            row = conn.execute("SELECT scene, event_description, parent_emotion, parent_emotion_intensity FROM emotion_diaries WHERE id = ?", (diary_id,)).fetchone()
            source = dict(row)
            prefetch_content_artifacts(conn, (
                "risk_keywords.json", "feedback_rules.json", "writing_feedback_lexicon.json", "emotion_vocabulary.json",
            ))
            risk = check_text_risk(source["event_description"], source="integration_smoke")
            if not risk["allow_auto_feedback"] or not risk["allow_recommended_training_cards"]:
                return False, "风险规则阻止自动反馈或训练建议。"
            feedback.update(generate_feedback(source, catalog=catalog))
            if feedback.get("risk_level") == "high":
                return False, "反馈规则要求人工复核，已停止自动建议。"
            conn.execute(
                """INSERT INTO feedback_results
                (id, user_id, diary_id, tags_json, trigger_summary, pattern_summary,
                 supportive_feedback, alternative_response, recommended_card_ids_json, risk_level, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                (feedback_id, actor["id"], diary_id, json_dumps(feedback["tags"]),
                 feedback.get("trigger_summary"), feedback.get("pattern_summary"), feedback["supportive_feedback"],
                 feedback.get("alternative_response"), json_dumps(feedback["recommended_card_ids"]),
                 feedback["risk_level"], now_iso()),
            )
            row = conn.execute("SELECT tags_json FROM feedback_results WHERE id = ?", (feedback_id,)).fetchone()
            tags.extend(json_loads(row["tags_json"], []))
            return True, "已生成支持性反馈并写入同一未提交事务。"

        try:
            proceed = True
            for step_id, label, check in (
                ("create_synthetic_diary", "创建合成日记", create_diary),
                ("generate_feedback", "生成支持性反馈", create_feedback),
            ):
                if proceed:
                    proceed = _smoke_step(steps, step_id, label, check)
                else:
                    steps.append({"id": step_id, "label": label, "status": "skipped",
                                  "duration_ms": 0, "summary": "前一步失败，未执行。"})
        finally:
            # Rollback also removes dependent risk_review_records, even on exceptions.
            conn.rollback()
        remaining = _smoke_row_counts(conn, diary_id, feedback_id)

    def recommend():
        cards = recommend_cards(tags, limit=3, raise_on_unavailable=True)
        return bool(cards), f"根据合成反馈推荐训练卡 {len(cards)} 张。"

    if proceed:
        _smoke_step(steps, "recommend_cards", "推荐训练卡", recommend)
    else:
        steps.append({"id": "recommend_cards", "label": "推荐训练卡", "status": "skipped",
                      "duration_ms": 0, "summary": "前一步失败，未执行。"})
    remaining_count = sum(remaining.values())
    cleaned_up = remaining_count == 0
    # The legacy two keys now count only this run's synthetic records.
    delta = {table: remaining[table] for table in ("emotion_diaries", "feedback_results")}
    return {"ok": cleaned_up and all(step["status"] == "passed" for step in steps),
            "mode": "controlled_write_rollback", "cleaned_up": cleaned_up,
            "remaining_count": remaining_count, "remaining_by_table": remaining,
            "db_delta": delta, "steps": steps, "checked_at": now_iso()}


def _smoke_row_counts(conn, diary_id: str, feedback_id: str) -> dict:
    """One post-rollback snapshot; unrelated concurrent activity cannot affect it."""
    row = conn.execute(
        """SELECT (SELECT COUNT(*) FROM emotion_diaries WHERE id = ?) AS emotion_diaries,
                  (SELECT COUNT(*) FROM feedback_results WHERE id = ? OR diary_id = ?) AS feedback_results,
                  (SELECT COUNT(*) FROM risk_review_records WHERE source_id IN (?, ?)) AS risk_review_records""",
        (diary_id, feedback_id, diary_id, diary_id, feedback_id),
    ).fetchone()
    return dict(row)


@bp.post("/integration-smoke/run")
def integration_smoke_run():
    try:
        actor = require_role("admin", allow_legacy_admin=False)
    except AuthError as exc:
        return auth_error_response(exc)
    return ok(_run_controlled_smoke(actor))


@bp.post("/content-sync/apply")
def content_sync_apply():
    try:
        actor = require_role("admin", allow_legacy_admin=False)
    except AuthError as exc:
        return auth_error_response(exc)
    payload = request.get_json(silent=True)
    if not isinstance(payload, dict):
        payload = {}
    try:
        return ok(apply_content_sync(actor, payload.get("plan_hash")))
    except ContentSyncError as exc:
        return fail(exc.code, exc.message, status=exc.status)


@bp.post("/content-sync/restore")
def content_sync_restore():
    try:
        actor = require_role("admin", allow_legacy_admin=False)
    except AuthError as exc:
        return auth_error_response(exc)
    payload = request.get_json(silent=True)
    if not isinstance(payload, dict):
        payload = {}
    try:
        return ok(restore_content_backup(actor, payload.get("backup"), str(payload.get("confirm") or "")))
    except ContentSyncError as exc:
        return fail(exc.code, exc.message, status=exc.status)


def _assessment_result_from_row(row) -> dict:
    item = dict(row)
    item["answers"] = json_loads(item.get("answers_json"), [])
    item["scores"] = json_loads(item.get("scores_json"), {})
    if item.get("profile_cluster_id") in {"", None}:
        item["profile_cluster_id"] = None
    else:
        try:
            item["profile_cluster_id"] = int(item["profile_cluster_id"])
        except (TypeError, ValueError):
            item["profile_cluster_id"] = None
    return item


@bp.get("/research/workshop-retention")
def get_workshop_retention():
    try:
        actor = _formal_admin_actor("researcher", "admin")
    except AuthError as exc:
        return auth_error_response(exc)
    if request.args:
        return fail("validation_error", "仅提供固定口径的工坊汇总。", status=400)
    # Do not pass a transient showcase elevation to participant scope.
    formal = {"id": actor["id"], "role": actor.get("original_role") or actor["role"]}
    response, status = ok(workshop_retention(formal))
    response.headers["Cache-Control"] = "private, no-store"
    return response, status


@bp.get("/assessment-results")
def list_admin_assessment_results():
    try:
        actor = require_capability("research.participant.read", allow_legacy_admin=False)
    except AuthError as exc:
        return auth_error_response(exc)

    # A negative SQLite LIMIT means unbounded. Preserve a zero-sized request.
    limit = max(0, min(parse_int(request.args.get("limit"), 100), 500))
    worksheet_id = request.args.get("worksheet_id")
    profile_model_id = request.args.get("profile_model_id")
    scope, params = staff_record_scope_clause(actor, "r.user_id")
    where = [scope]
    if worksheet_id:
        where.append("r.worksheet_id = ?")
        params.append(worksheet_id)
    if profile_model_id:
        where.append("r.profile_model_id = ?")
        params.append(profile_model_id)
    params.append(limit)
    # This legacy AssessmentResult contract requires the original JSON pair.
    # Do not expose worksheet snapshots or submission keys to staff. The
    # anonymous enrollment summary is a separate endpoint and projection.
    with get_connection() as conn:
        rows = conn.execute(
            f"""
            SELECT r.id, r.user_id, r.worksheet_id, r.worksheet_title, r.category,
                   r.answers_json, r.scores_json, r.scoring_version,
                   r.raw_scale_json, r.raw_scores_json, r.transformed_scores_json,
                   r.transformation_version, r.total_score, r.result_summary,
                   r.profile_model_id, r.profile_cluster_id, r.profile_pc1,
                   r.profile_pc2, r.profile_confidence, r.created_at
            FROM assessment_results r
            WHERE {' AND '.join(where)}
            ORDER BY r.created_at DESC, r.id DESC
            LIMIT ?
            """,
            params,
        ).fetchall()
    return ok({"items": [_assessment_result_from_row(row) for row in rows], "count": len(rows)})


def _parent_raw_wide_rows(rows) -> list[dict]:
    item_codes = [item["item_code"] for item in _scale_items(load_parent_scales(), "parent_dual_scale")]
    export_rows = []
    for row in rows:
        answers = _loads(row["answers_json"], {}).get("scale_answers", {})
        export_row = {
            "id": row["id"],
            "anonymous_id": row["anonymous_id"],
            "participant_code_hash": _value_hash(row["participant_code"]),
            "study_batch": row["study_batch"],
            "source_channel": row["source_channel"],
            "duration_seconds": row["duration_seconds"],
            "quality_flags_json": row["quality_flags_json"],
        }
        for code in item_codes:
            export_row[code] = answers.get(code, "")
        export_rows.append(export_row)
    return export_rows


def _parent_long_rows(rows, item_lookup: dict) -> list[dict]:
    export_rows = []
    for row in rows:
        answers = _loads(row["answers_json"], {}).get("scale_answers", {})
        item_scores = _loads(row["scores_json"], {}).get("scale_scores", {}).get("item_scores", {})
        for item_code, item in item_lookup.items():
            score = item_scores.get(item_code, {})
            export_rows.append(
                {
                    "submission_id": row["id"],
                    "anonymous_id": row["anonymous_id"],
                    "participant_code_hash": _value_hash(row["participant_code"]),
                    "scale_code": item.get("scale_code"),
                    "item_code": item_code,
                    "dimension": item.get("dimension"),
                    "raw_score": score.get("raw", answers.get(item_code, "")),
                    "scored_value": score.get("scored", ""),
                    "reverse_scored": item.get("reverse_scored"),
                    "created_at": row["created_at"],
                }
            )
    return export_rows


def _append_audience_filter(where_clauses: list[str], params: list, audience: str) -> None:
    if audience == "all":
        return
    roles = ["parent", "adult"] if audience == "adult" else [audience]
    placeholders = ", ".join("?" for _ in roles)
    where_clauses.append(f"user_id IN (SELECT id FROM users WHERE role IN ({placeholders}))")
    params.extend(roles)


@bp.get("/export")
def export_csv():
    export_type = request.args.get("type", "diaries")
    try:
        actor = require_capability("research.export", allow_legacy_admin=False)
        if actor.get("showcase_access") or actor.get("showcase_full_access"):
            raise AuthError("请使用具有导出权限的正式账号。", status=403)
    except AuthError as exc:
        return auth_error_response(exc)
    limit, limit_error = _parse_export_limit(request.args.get("limit"))
    if limit_error:
        return limit_error
    start_iso, end_exclusive_iso, date_from, date_to, date_error = _parse_export_date_range(
        request.args.get("date_from"),
        request.args.get("date_to"),
    )
    if date_error:
        return date_error

    export_format = request.args.get("format", "csv_bom")
    missing_value = request.args.get("missing_value", "blank")
    audience = request.args.get("audience", "all")
    study_batch = request.args.get("study_batch", "").strip()
    purpose_values = request.args.getlist("research_ethics_purpose") + request.args.getlist("purpose")
    purpose = purpose_values[0].strip()[:300] if len(purpose_values) == 1 else ""
    # Legacy local operations smoke checks request an empty goals report without
    # purpose. Never allow a blank parameter, a real row, or a deployed profile.
    allow_empty_smoke = (
        not purpose_values and export_type == "goals"
        and current_app.config.get("APP_ENV") in {"development", "testing", "test"}
        and current_app.config.get("DB_PROVIDER") == "sqlite"
        and current_app.config.get("DEPLOYMENT_CHANNEL") == "internal_admin"
    )
    if not purpose and not allow_empty_smoke:
        return fail("validation_error", "请填写本次导出的伦理或研究用途。", status=400)
    purpose = mask_context_value(purpose)[0]
    if export_format not in {"csv_bom", "csv", "tsv", "json", "codebook"}:
        return fail("invalid_export_format", "不支持的导出格式。", status=400)
    if missing_value not in {"blank", "NA", "-99"}:
        return fail("invalid_missing_value", "不支持的缺失值标记。", status=400)
    if audience not in {"parent", "student", "adult", "all"}:
        return fail("invalid_export_audience", "不支持的导出人群。", status=400)
    if study_batch and export_type not in {"parent_assessments", "raw_wide", "long"}:
        return fail(
            "validation_error", "当前表不支持批次筛选，请清空批次后重试。", status=400,
            details={"field": "study_batch", "reason": "invalid_export_filter"},
        )
    user_id = request.args.get("user_id")
    module_type = request.args.get("module_type")
    confirmed_high_risk_export = parse_bool(request.args.get("confirm_high_risk"), False)
    contains_high_risk = False
    row_count_before_limit = 0
    # Scale exports with questions and scores. Worksheets are read before the
    # export connection opens because loading them uses a connection of its own.
    worksheet_id = str(request.args.get("worksheet_id") or "").strip()
    worksheet_ids = [item.strip() for item in str(request.args.get("worksheet_ids") or "").split(",") if item.strip()]
    text_source = str(request.args.get("source") or "").strip()
    needs_worksheets = export_type in ASSESSMENT_DETAIL_EXPORT_TYPES or (
        export_type == TEXT_EXPORT_TYPE and text_source == ASSESSMENT_TEXT_SOURCE
    )
    worksheets = worksheets_by_id() if needs_worksheets else {}
    if export_type == "assessment_wide" and worksheet_id not in worksheets:
        return fail("validation_error", "按量表导出需要先选一份量表。", status=400)
    if export_type == TEXT_EXPORT_TYPE:
        if not is_text_source(text_source):
            return fail("validation_error", "请选择要导出的文字来源。", status=400)
        if not parse_bool(request.args.get("confirm_raw_text"), False):
            return fail(
                "raw_text_export_confirmation_required",
                "这次导出包含用户写的原文：手机号、邮箱、证件号和 IP 会自动遮盖，人名等无法自动识别。确认用途后再导出。",
                status=409,
            )
    try:
        with get_connection() as conn:
            table = EXPORT_TABLES.get(export_type)
            if export_type == TEXT_EXPORT_TYPE:
                table = "assessment_results" if text_source == ASSESSMENT_TEXT_SOURCE else TEXT_SOURCES[text_source].table
            if table is None and export_type != "codebook":
                return fail(
                    "invalid_export_type",
                    "支持的 type：goals, diaries, feedback, checkins, assessments, assessment_items, assessment_wide, assessment_person_wide, texts, profile, student_profiles, records, student_followups, sandplay, parent_assessments, raw_wide, long, codebook, reports, supervision, cards",
                )

            clauses, params = [], []
            if table not in {None, "training_cards"}:
                _append_research_consent_filter(conn, clauses, params)
                _append_audience_filter(clauses, params, audience)
                _append_date_range_filter(clauses, params, start_iso, end_exclusive_iso)
                if user_id:
                    clauses.append("user_id = ?")
                    params.append(user_id)
            try:
                if export_type == "diaries":
                    _append_diary_export_filters(conn, clauses, params)
                elif export_type == "goals":
                    _append_goal_export_filters(conn, clauses, params)
                elif export_type == "checkins":
                    _append_checkin_export_filters(conn, clauses, params)
                elif export_type in PROFILE_EXPORT_TYPES:
                    filters, values, _ = build_profile_filter_clauses(
                        request.args, table_alias="", review_alias=None, allow_user_id=False
                    )
                    clauses.extend(filters)
                    params.extend(values)
            except InputValidationError as exc:
                return fail("validation_error", exc.message, status=400, details={"field": exc.field})
            if table in {
                "student_profiles", "student_profile_followups", "student_sandplay_entries",
                "records", "parent_assessment_submissions",
            }:
                clauses.append("export_allowed = 1")
            if table == "records":
                clauses.extend(["module_type <> 'thermometer_anchor'", _RECORD_PARENT_PERMISSION])
                if module_type:
                    clauses.append("module_type = ?")
                    params.append(module_type)
            if table == "parent_assessment_submissions":
                clauses.append("research_consent = 1")
                if study_batch:
                    clauses.append("study_batch = ?")
                    params.append(study_batch)
            if table == "assessment_results":
                if export_type == "assessments":
                    scoped_ids = _active_assessment_ids()
                elif export_type == TEXT_EXPORT_TYPE:
                    scoped_ids = [
                        key for key, item in worksheets.items()
                        if any(isinstance(q, dict) and not q.get("options") for q in item.get("questions") or [])
                    ]
                elif export_type == "assessment_person_wide":
                    scoped_ids = worksheet_ids or list(worksheets)
                else:
                    scoped_ids = [worksheet_id] if worksheet_id else list(worksheets)
                clauses.append(f"worksheet_id IN ({', '.join('?' for _ in scoped_ids) or 'NULL'})")
                params.extend(scoped_ids)

            source_limit = limit
            if export_type == "long":
                items = _scale_items(load_parent_scales(), "parent_dual_scale")
                item_lookup = {item["item_code"]: item for item in items}
                width = len(item_lookup)
                source_limit = (limit + width - 1) // width if width else 0
            if export_type == "codebook":
                rows = _codebook_rows()
                row_count_before_limit = len(rows)
                rows = rows[:limit]
            else:
                rows, row_count_before_limit = _fetch_export_rows(
                    conn, table, clauses, params, source_limit, by_person=export_type == "assessment_person_wide"
                )
            if not purpose:
                if rows or getattr(conn, "provider", "sqlite") != "sqlite":
                    return fail("validation_error", "请填写本次导出的伦理或研究用途。", status=400)
                purpose = "本地空表验证（未导出记录）"
            snapshot = _export_source_snapshot(rows)
            risk_module = None
            selected_users = {row["user_id"] for row in rows if "user_id" in row.keys() and row["user_id"]}

            risk_source = text_source if export_type == TEXT_EXPORT_TYPE else export_type
            risk_lookup = {
                "diaries": fetch_diary_risk_map, "checkins": fetch_checkin_risk_map, "goals": fetch_goal_risk_map,
            }.get(risk_source)
            if risk_lookup:
                if export_type == TEXT_EXPORT_TYPE:
                    # Rows without text are not exported. Check exactly the selected IDs.
                    rows = record_text_rows(TEXT_SOURCES[text_source], rows, _anonymous_id)
                    source_ids = [row["record_id"] for row in rows]
                else:
                    source_ids = [row["id"] for row in rows]
                record_risks = risk_lookup(conn, source_ids)
                contains_high_risk = any(
                    item["risk_level"] == "high" or item["requires_review"] for item in record_risks.values()
                )
                if contains_high_risk and not confirmed_high_risk_export:
                    return fail(
                        "high_risk_export_confirmation_required",
                        "本次导出包含高风险或需复核记录，请确认高风险导出后重试。",
                        status=409,
                    )
                if export_type != TEXT_EXPORT_TYPE:
                    rows = {"diaries": _diary_export_rows, "goals": _goal_export_rows,
                            "checkins": _checkin_export_rows}[export_type](rows)
            elif export_type in PROFILE_EXPORT_TYPES:
                contains_high_risk = _profile_rows_contain_high_risk(rows)
                if contains_high_risk and not confirmed_high_risk_export:
                    return fail(
                        "high_risk_export_confirmation_required",
                        "本次导出包含高风险或需复核画像，请确认高风险导出后重试。",
                        status=409,
                    )
                rows = _profile_export_rows(rows)
            elif export_type == "records":
                contains_high_risk = _record_rows_contain_high_risk(rows)
                if contains_high_risk and not confirmed_high_risk_export:
                    return fail(
                        "high_risk_export_confirmation_required",
                        "本次导出包含高风险或需复核摘要，请确认高风险导出后重试。",
                        status=409,
                    )
                rows = _record_export_rows(rows)
            elif export_type in {"student_followups", "sandplay"}:
                followups = export_type == "student_followups"
                risk_module = "profile_followup" if followups else "sandplay_task"
                source_ids = [row["id"] for row in rows]
                source_risks = fetch_source_risk_map(conn, risk_module, source_ids)
                contains_high_risk = _profile_rows_contain_high_risk(source_risks.values())
                if contains_high_risk and not confirmed_high_risk_export:
                    return fail(
                        "high_risk_export_confirmation_required",
                        "本次导出包含高风险或需复核记录，请确认高风险导出后重试。",
                        status=409,
                    )
                rows = _student_followup_rows(rows) if followups else _sandplay_rows(rows)
            elif export_type == "parent_assessments":
                rows = _parent_export_rows(rows)
            elif export_type == "raw_wide":
                rows = _parent_raw_wide_rows(rows)
            elif export_type == "long":
                row_count_before_limit *= len(item_lookup)
                rows = _parent_long_rows(rows, item_lookup)[:limit]
            elif export_type == "assessment_person_wide":
                rows = person_wide_export_rows(rows, scoped_ids, worksheets.get, _anonymous_id)
            elif export_type == "assessment_wide":
                rows = wide_export_rows(rows, worksheets[worksheet_id], worksheets.get, _anonymous_id)
            elif export_type == "assessment_items":
                rows = item_export_rows(rows, worksheets.get, _anonymous_id)
            elif export_type == TEXT_EXPORT_TYPE:
                if text_source == ASSESSMENT_TEXT_SOURCE:
                    rows = assessment_text_rows(rows, worksheets.get, _anonymous_id)
                else:
                    rows = record_text_rows(TEXT_SOURCES[text_source], rows, _anonymous_id)
            elif export_type != "codebook":
                rows = EXPORT_ROW_TRANSFORMS[export_type](rows)

            codebook = _codebook_rows() if export_format == "codebook" else None
            try:
                response = _render_export_response(rows, export_type, export_format, missing_value, codebook)
            except (ValueError, TypeError, csv.Error, OverflowError):
                return fail(
                    "internal_error", "文件生成失败，未导出数据。请稍后重试。", status=503,
                    details={"reason": "export_render_failed"},
                )
            if not export_release_allowed(
                conn, selected_users, actor=actor, strict=bool(current_app.config.get("STRICT_RESEARCH_EXPORT_OPT_IN"))
            ) or not _export_source_current(conn, table, snapshot):
                return fail(
                    "http_error", "生成文件期间授权、账号或数据状态发生变化，请重新导出。", status=409,
                    details={"reason": "export_scope_changed"},
                )
            # Linked triage can change during rendering without changing the source row.
            if (
                risk_lookup and risk_lookup(conn, source_ids) != record_risks
            ) or (
                risk_module and fetch_source_risk_map(conn, risk_module, source_ids) != source_risks
            ):
                return fail(
                    "http_error", "生成文件期间风险分流状态发生变化，请重新导出。", status=409,
                    details={"reason": "export_scope_changed"},
                )
            write_audit_log(
                conn,
                action=f"export_{export_type}",
                actor_id=actor["id"],
                target_type="export",
                target_id=export_type,
                metadata={
                    "type": export_type,
                    "research_ethics_purpose": purpose,
                    "format": export_format,
                    "missing_value": missing_value,
                    "audience": audience,
                    "study_batch": study_batch or None,
                    "user_id_filter": _anonymous_id(user_id) if user_id else None,
                    "date_from": date_from,
                    "date_to": date_to,
                    "module_type_filter": module_type,
                    "worksheet_id_filter": worksheet_id or None,
                    "worksheet_ids_filter": worksheet_ids or None,
                    "text_source": text_source if export_type == TEXT_EXPORT_TYPE else None,
                    "raw_text_included": export_type == TEXT_EXPORT_TYPE,
                    "row_count": len(rows),
                    "limit": limit,
                    "row_count_before_limit": row_count_before_limit,
                    "row_count_exported": len(rows),
                    "contains_high_risk": contains_high_risk,
                    "confirmed_high_risk_export": confirmed_high_risk_export,
                    **({
                        f"{key}_filter": mask_context_value(request.args.get(key, "").strip() or None)[0]
                        for key in ("scene", "emotion", "risk_level", "min_intensity")
                    } if export_type == "diaries" else {}),
                    **({
                        "status_filter": request.args.get("status", "").strip() or None,
                        "scene_filter": mask_context_value(request.args.get("scene", "").strip() or None)[0],
                        "risk_level_filter": request.args.get("risk_level", "").strip() or None,
                    } if export_type == "goals" else {}),
                    **({
                        f"{key}_filter": mask_context_value(request.args.get(key, "").strip() or None)[0]
                        for key in ("completed", "worsened", "card_id", "goal_id", "diary_id", "risk_level")
                    } if export_type == "checkins" else {}),
                },
            )
            conn.commit()
    except ContentLoadError as exc:
        return fail("content_load_error", str(exc), status=500)

    return response


def _render_export_response(rows, export_type, export_format, missing_value, codebook):
    rows = [dict(row) for row in rows]
    if missing_value != "blank":
        rows = [{key: missing_value if value is None or value == "" else value
                 for key, value in row.items()} for row in rows]
    if export_format in {"json", "codebook"}:
        payload = {"export_type": export_type, "count": len(rows), "rows": rows}
        if export_format == "codebook":
            payload["codebook"] = codebook
        content = json.dumps(payload, ensure_ascii=False, allow_nan=False)
        extension, mimetype = "json", "application/json"
    else:
        output = StringIO()
        if rows:
            columns = list(dict.fromkeys(key for row in rows for key in row))
            writer = csv.writer(output, delimiter="\t" if export_format == "tsv" else ",")
            writer.writerow(_csv_safe_cell(key) for key in columns)
            for row in rows:
                values = (row.get(key, "" if missing_value == "blank" else missing_value) for key in columns)
                writer.writerow(
                    -99 if missing_value == "-99" and value == "-99" else _csv_safe_cell(value)
                    for value in values
                )
        else:
            output.write("empty\n")
        content = ("\ufeff" if export_format != "csv" else "") + output.getvalue()
        extension = "tsv" if export_format == "tsv" else "csv"
        mimetype = "text/tab-separated-values" if export_format == "tsv" else "text/csv"
    return Response(
        content, content_type=f"{mimetype}; charset=utf-8",
        headers={
            "Content-Disposition": f"attachment; filename=safehome_{export_type}.{extension}",
            "X-Content-Type-Options": "nosniff",
            "Cache-Control": "no-store",
        },
    )
