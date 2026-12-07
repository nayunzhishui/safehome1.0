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
from services.privacy_request_service import research_authorized_filter, research_revoked_filter
from services.field_crypto_service import anonymized_digest, decrypt_diary_fields
from services.research_assessment_service import item_export_rows, person_wide_export_rows, wide_export_rows
from services.research_text_export_service import (
    ASSESSMENT_TEXT_SOURCE,
    TEXT_SOURCES,
    assessment_text_rows,
    is_text_source,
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
from services.research_access_service import sees_all_participants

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
        "enabled_for_user": 1 if payload.get("enabled_for_user", True) else 0,
        "review_status": payload.get("review_status") or "approved",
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


def _save_worksheet(conn, payload: dict, created_at: str | None = None) -> dict:
    timestamp = now_iso()
    row = _worksheet_db_values(payload, timestamp, created_at=created_at)
    columns = list(row.keys())
    placeholders = ", ".join("?" for _ in columns)
    column_sql = ", ".join(columns)
    update_columns = [column for column in columns if column not in {"id", "created_at"}]
    params = [row[column] for column in columns]
    if getattr(conn, "provider", "sqlite") == "mysql":
        updates = ", ".join(f"{column}=VALUES({column})" for column in update_columns)
        conn.execute(
            f"""
            INSERT INTO assessment_worksheets ({column_sql})
            VALUES ({placeholders})
            ON DUPLICATE KEY UPDATE {updates}
            """,
            params,
        )
    else:
        updates = ", ".join(f"{column}=excluded.{column}" for column in update_columns)
        conn.execute(
            f"""
            INSERT INTO assessment_worksheets ({column_sql})
            VALUES ({placeholders})
            ON CONFLICT(id) DO UPDATE SET {updates}
            """,
            params,
        )
    saved = conn.execute("SELECT * FROM assessment_worksheets WHERE id = ?", (payload["id"],)).fetchone()
    return _worksheet_from_row(saved)


def _requested_enabled_true(payload: dict) -> bool:
    if "enabled_for_user" not in payload:
        return False
    value = payload.get("enabled_for_user")
    if isinstance(value, str):
        return value.strip().lower() in {"1", "true", "yes", "y", "是", "开放"}
    return bool(value)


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


def _fetch_limited_rows(conn, base_sql: str, params: list | tuple | None, limit: int):
    params = list(params or [])
    count_row = conn.execute(f"SELECT COUNT(*) AS count FROM ({base_sql}) AS export_source", params).fetchone()
    rows = conn.execute(f"{base_sql} LIMIT ?", [*params, limit]).fetchall()
    return rows, count_row["count"]


def _active_assessment_ids() -> list[str]:
    payload = load_content_json("assessment_worksheets.json")
    return [item["id"] for item in payload.get("worksheets", []) if isinstance(item, dict) and item.get("id")]


def _append_research_consent_filter(conn, where_clauses: list[str], params: list, column: str = "user_id") -> None:
    if current_app.config.get("STRICT_RESEARCH_EXPORT_OPT_IN"):
        clause, clause_params = research_authorized_filter(conn, column)
    else:
        clause, clause_params = research_revoked_filter(conn, column)
    if clause:
        where_clauses.append(clause)
        params.extend(clause_params)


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
    end_exclusive_iso = f"{(parsed_to + timedelta(days=1)).isoformat()}T00:00:00" if parsed_to else None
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
            "scene": row["scene"],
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
            "event_time": row["event_time"],
            "scene": row["scene"],
            "parent_emotion": row["parent_emotion"],
            "parent_emotion_intensity": row["parent_emotion_intensity"],
            "child_emotion": row["child_emotion"],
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
            "emotion_before": row["emotion_before"],
            "emotion_after": row["emotion_after"],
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
            "fit": row["fit"],
            "task_done": row["task_done"],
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
                "task_title": row["task_title"],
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
        require_role("researcher", "supervisor", "admin", allow_legacy_admin=False)
    except AuthError as exc:
        return auth_error_response(exc)
    with get_connection() as conn:
        rows = conn.execute("SELECT * FROM assessment_worksheets ORDER BY updated_at DESC").fetchall()
    return ok({"items": [_worksheet_from_row(row) for row in rows], "count": len(rows)})


@bp.post("/worksheets")
def create_admin_worksheet():
    try:
        actor = require_role("admin", allow_legacy_admin=False)
    except AuthError as exc:
        return auth_error_response(exc)
    payload = request.get_json(silent=True) or {}
    if not payload.get("id"):
        return fail("missing_fields", "缺少必填字段：id", status=400)
    if _requested_enabled_true(payload):
        return fail(
            "review_required",
            "测评题库管理不能直接开放用户端入口。请先保存为待复核，再通过内容审核流程开放。",
            status=400,
        )
    payload = {**payload, "enabled_for_user": False, "review_status": payload.get("review_status") or "pilot_review_required"}
    with get_connection() as conn:
        existing = conn.execute("SELECT id FROM assessment_worksheets WHERE id = ?", (payload["id"],)).fetchone()
        if existing:
            return fail("worksheet_exists", "该测评 ID 已存在，请改用更新接口。", status=409)
        saved = _save_worksheet(conn, payload)
        write_audit_log(
            conn,
            action="create_assessment_worksheet",
            actor_id=actor["id"],
            target_type="assessment_worksheet",
            target_id=payload["id"],
            metadata={"review_status": saved.get("review_status"), "enabled_for_user": saved.get("enabled_for_user")},
        )
        conn.commit()
    return ok(saved, status=201)


@bp.put("/worksheets/<worksheet_id>")
def update_admin_worksheet(worksheet_id: str):
    try:
        actor = require_role("admin", allow_legacy_admin=False)
    except AuthError as exc:
        return auth_error_response(exc)
    payload = request.get_json(silent=True) or {}
    update_payload = {key: value for key, value in payload.items() if key in WORKSHEET_WRITABLE_FIELDS}
    if not update_payload:
        return fail("missing_fields", "没有可更新的字段", status=400)
    if _requested_enabled_true(update_payload):
        return fail(
            "review_required",
            "测评题库管理不能直接把测评开放到用户端。请通过内容审核流程开放。",
            status=400,
        )
    with get_connection() as conn:
        existing = conn.execute("SELECT * FROM assessment_worksheets WHERE id = ?", (worksheet_id,)).fetchone()
        if existing is None:
            return fail("not_found", "没有找到对应测评。", status=404)
        merged = {**_worksheet_from_row(existing), **update_payload, "id": worksheet_id}
        saved = _save_worksheet(conn, merged, created_at=existing["created_at"])
        write_audit_log(
            conn,
            action="update_assessment_worksheet",
            actor_id=actor["id"],
            target_type="assessment_worksheet",
            target_id=worksheet_id,
            metadata={"fields": sorted(update_payload.keys())},
        )
        conn.commit()
    return ok(saved)


@bp.delete("/worksheets/<worksheet_id>")
def disable_admin_worksheet(worksheet_id: str):
    try:
        actor = require_role("admin", allow_legacy_admin=False)
    except AuthError as exc:
        return auth_error_response(exc)
    timestamp = now_iso()
    with get_connection() as conn:
        existing = conn.execute("SELECT * FROM assessment_worksheets WHERE id = ?", (worksheet_id,)).fetchone()
        if existing is None:
            return fail("not_found", "没有找到对应测评。", status=404)
        conn.execute(
            """
            UPDATE assessment_worksheets
            SET enabled_for_user = 0, review_status = 'disabled', updated_at = ?
            WHERE id = ?
            """,
            (timestamp, worksheet_id),
        )
        write_audit_log(
            conn,
            action="disable_assessment_worksheet",
            actor_id=actor["id"],
            target_type="assessment_worksheet",
            target_id=worksheet_id,
            metadata={"enabled_for_user": False, "review_status": "disabled"},
        )
        conn.commit()
        row = conn.execute("SELECT * FROM assessment_worksheets WHERE id = ?", (worksheet_id,)).fetchone()
    return ok(_worksheet_from_row(row))


@bp.get("/content-sync/plan")
def content_sync_plan():
    """Read-only diff between deployed content and its database copy, with a full backup."""
    try:
        require_role("admin", allow_legacy_admin=False)
    except AuthError as exc:
        return auth_error_response(exc)
    return ok(plan_content_sync())


def query_recent_export_history(conn, limit: int = 10, offset: int = 0, export_type: str = "", q: str = "") -> dict:
    """Return redacted export audit history without participant identifiers or raw text."""
    safe_limit = max(1, min(int(limit or 10), 100))
    offset = max(0, int(offset))
    clauses = ["a.target_type = 'export'"]
    params = []
    if export_type:
        clauses.append("a.target_id = ?")
        params.append(export_type)
    if q:
        clauses.append("(a.target_id LIKE ? OR u.nickname LIKE ? OR a.metadata_json LIKE ?)")
        params.extend([f"%{q}%"] * 3)
    source = "FROM audit_logs a LEFT JOIN users u ON u.id = a.actor_id WHERE " + " AND ".join(clauses)
    total_row = conn.execute(f"SELECT COUNT(*) AS count {source}", params).fetchone()
    rows = conn.execute(
        f"""
        SELECT a.id, a.action, a.target_id, a.metadata_json, a.created_at,
               u.nickname AS actor_nickname, u.role AS actor_role
        {source}
        ORDER BY a.created_at DESC, a.sequence_no DESC
        LIMIT ? OFFSET ?
        """,
        [*params, safe_limit, offset],
    ).fetchall()
    items = []
    for row in rows:
        meta = json_loads(row["metadata_json"], {}) if row["metadata_json"] else {}
        if not isinstance(meta, dict):
            meta = {}
        export_type = str(meta.get("type") or row["target_id"] or str(row["action"] or "").replace("export_", ""))
        actor_role = str(row["actor_role"] or "staff")
        role_fallback = {"admin": "管理员", "supervisor": "督导", "researcher": "研究员"}.get(actor_role, "研究成员")
        actor_label = str(row["actor_nickname"] or "").strip() or role_fallback
        items.append(
            {
                "id": str(row["id"]),
                "export_type": export_type,
                "actor_label": actor_label,
                "actor_role": actor_role,
                "row_count": int(meta.get("row_count_exported") or meta.get("row_count") or 0),
                "raw_text_included": bool(meta.get("raw_text_included")),
                "contains_high_risk": bool(meta.get("contains_high_risk")),
                "created_at": str(row["created_at"] or ""),
                "research_ethics_purpose": str(meta.get("research_ethics_purpose") or ""),
                "format": meta.get("format") or "csv_bom",
                "date_from": meta.get("date_from"),
                "date_to": meta.get("date_to"),
            }
        )
    return {
        "total_count": int(total_row["count"]) if total_row else 0,
        "latest_at": items[0]["created_at"] if items else None,
        "items": items,
        "limit": safe_limit,
        "offset": offset,
        "has_more": offset + len(items) < int(total_row["count"]),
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
        require_role("researcher", "supervisor", "admin", allow_legacy_admin=False)
    except AuthError as exc:
        return auth_error_response(exc)
    try:
        limit = int(request.args.get("limit", "10"))
        offset = int(request.args.get("offset", "0"))
    except ValueError:
        return fail("validation_error", "limit 和 offset 必须为整数。", status=400)
    if not 1 <= limit <= 100 or offset < 0:
        return fail("validation_error", "limit 需为 1 至 100，offset 不得小于 0。", status=400)
    with get_connection() as conn:
        return ok(query_recent_export_history(
            conn, limit=limit, offset=offset,
            export_type=request.args.get("type", "").strip(), q=request.args.get("q", "").strip(),
        ))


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
    from services.card_service import recommend_cards
    from services.feedback_service import generate_feedback
    from services.risk_service import check_text_risk

    # No HTTP calls or independently committed writers: every synthetic row belongs
    # to this connection's transaction, including any trigger-created risk review.
    diary_id, feedback_id = f"smoke-d-{uuid4().hex}", f"smoke-f-{uuid4().hex}"
    steps = []
    payload = {"scene": "合成联调", "event_description": "今天先暂停片刻，记录当下感受。",
               "parent_emotion": "平静", "parent_emotion_intensity": 2}
    with get_connection() as conn:
        before = _smoke_row_counts(conn)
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
            row = conn.execute("SELECT scene, event_description, parent_emotion, parent_emotion_intensity FROM emotion_diaries WHERE id = ?", (diary_id,)).fetchone()
            source = dict(row)
            risk = check_text_risk(source["event_description"], source="integration_smoke")
            if not risk["allow_auto_feedback"] or not risk["allow_recommended_training_cards"]:
                return False, "风险规则阻止自动反馈或训练建议。"
            feedback.update(generate_feedback(source))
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
            return True, "已生成支持性反馈并写入同一未提交事务。"

        def recommend():
            row = conn.execute("SELECT tags_json FROM feedback_results WHERE id = ?", (feedback_id,)).fetchone()
            cards = recommend_cards(json_loads(row["tags_json"], []), limit=3)
            return bool(cards), f"根据合成反馈推荐训练卡 {len(cards)} 张。"

        try:
            proceed = True
            for step_id, label, check in (
                ("create_synthetic_diary", "创建合成日记", create_diary),
                ("generate_feedback", "生成支持性反馈", create_feedback),
                ("recommend_cards", "推荐训练卡", recommend),
            ):
                if proceed:
                    proceed = _smoke_step(steps, step_id, label, check)
                else:
                    steps.append({"id": step_id, "label": label, "status": "skipped",
                                  "duration_ms": 0, "summary": "前一步失败，未执行。"})
        finally:
            # Rollback also removes dependent risk_review_records, even on exceptions.
            conn.rollback()
        after = _smoke_row_counts(conn)
    delta = {table: after[table] - count for table, count in before.items()}
    return {"ok": all(step["status"] == "passed" for step in steps),
            "mode": "controlled_write_rollback", "cleaned_up": True,
            "db_delta": delta, "steps": steps, "checked_at": now_iso()}


def _smoke_row_counts(conn) -> dict:
    return {table: conn.execute(f"SELECT COUNT(*) AS count FROM {table}").fetchone()["count"]
            for table in ("emotion_diaries", "feedback_results")}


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
    payload = request.get_json(silent=True) or {}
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
    payload = request.get_json(silent=True) or {}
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


@bp.get("/assessment-results")
def list_admin_assessment_results():
    try:
        actor = require_capability("research.participant.read", allow_legacy_admin=False)
    except AuthError as exc:
        return auth_error_response(exc)

    limit = min(parse_int(request.args.get("limit"), 100), 500)
    worksheet_id = request.args.get("worksheet_id")
    profile_model_id = request.args.get("profile_model_id")
    where = []
    params: list = []
    if actor.get("role") in {"researcher", "supervisor"} and not sees_all_participants(actor):
        where.append(
            """
            user_id IN (
                SELECT enrollment.user_id
                FROM relationship_pilot_enrollments enrollment
                JOIN research_scope_assignments assignment
                  ON assignment.enrollment_id = enrollment.id
                WHERE assignment.actor_id = ?
                  AND assignment.assignment_role = ?
                  AND assignment.status = 'active'
                  AND (assignment.expires_at IS NULL OR assignment.expires_at > ?)
                  AND enrollment.status IN ('enrolled', 'active')
            )
            """
        )
        params.extend([str(actor["id"]), str(actor["role"]), now_iso()])
    if worksheet_id:
        where.append("worksheet_id = ?")
        params.append(worksheet_id)
    if profile_model_id:
        where.append("profile_model_id = ?")
        params.append(profile_model_id)
    where_sql = f"WHERE {' AND '.join(where)}" if where else ""
    params.append(limit)
    with get_connection() as conn:
        rows = conn.execute(
            f"""
            SELECT * FROM assessment_results
            {where_sql}
            ORDER BY created_at DESC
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


def _parent_long_rows(rows) -> list[dict]:
    item_lookup = {item["item_code"]: item for item in _scale_items(load_parent_scales(), "parent_dual_scale")}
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
    purpose = (request.args.get("research_ethics_purpose") or request.args.get("purpose") or "").strip()[:300]
    if export_format not in {"csv_bom", "csv", "tsv", "json", "codebook"}:
        return fail("invalid_export_format", "不支持的导出格式。", status=400)
    if missing_value not in {"blank", "NA", "-99"}:
        return fail("invalid_missing_value", "不支持的缺失值标记。", status=400)
    if audience not in {"parent", "student", "adult", "all"}:
        return fail("invalid_export_audience", "不支持的导出人群。", status=400)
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
            if export_type in PROFILE_EXPORT_TYPES:
                where_clauses = ["export_allowed = 1"]
                params = []
                _append_research_consent_filter(conn, where_clauses, params)
                _append_audience_filter(where_clauses, params, audience)
                _append_date_range_filter(where_clauses, params, start_iso, end_exclusive_iso)
                if user_id:
                    where_clauses.append("user_id = ?")
                    params.append(user_id)
                rows, row_count_before_limit = _fetch_limited_rows(
                    conn,
                    f"""
                    SELECT * FROM student_profiles
                    WHERE {' AND '.join(where_clauses)}
                    ORDER BY created_at DESC
                    """,
                    params,
                    limit,
                )
                contains_high_risk = _profile_rows_contain_high_risk(rows)
                if contains_high_risk and not confirmed_high_risk_export:
                    return fail(
                        "high_risk_export_confirmation_required",
                        "本次导出包含高风险或需复核画像，请确认高风险导出后重试。",
                        status=409,
                    )
                rows = _profile_export_rows(rows)
            elif export_type == "records":
                where_clauses = [
                    "export_allowed = 1",
                    "module_type <> 'thermometer_anchor'",
                    "(module_type <> 'parent_assessment' OR EXISTS ("
                    "SELECT 1 FROM parent_assessment_submissions p "
                    "WHERE p.id = records.source_id AND p.user_id = records.user_id "
                    "AND p.research_consent = 1 AND p.export_allowed = 1))",
                ]
                params = []
                _append_research_consent_filter(conn, where_clauses, params)
                _append_audience_filter(where_clauses, params, audience)
                _append_date_range_filter(where_clauses, params, start_iso, end_exclusive_iso)
                if user_id:
                    where_clauses.append("user_id = ?")
                    params.append(user_id)
                if module_type:
                    where_clauses.append("module_type = ?")
                    params.append(module_type)
                rows, row_count_before_limit = _fetch_limited_rows(
                    conn,
                    f"""
                    SELECT * FROM records
                    WHERE {' AND '.join(where_clauses)}
                    ORDER BY created_at DESC
                    """,
                    params,
                    limit,
                )
                contains_high_risk = _record_rows_contain_high_risk(rows)
                if contains_high_risk and not confirmed_high_risk_export:
                    return fail(
                        "high_risk_export_confirmation_required",
                        "本次导出包含高风险或需复核摘要，请确认高风险导出后重试。",
                        status=409,
                    )
                rows = _record_export_rows(rows)
            elif export_type == "student_followups":
                where_clauses = ["export_allowed = 1"]
                params = []
                _append_research_consent_filter(conn, where_clauses, params)
                _append_audience_filter(where_clauses, params, audience)
                _append_date_range_filter(where_clauses, params, start_iso, end_exclusive_iso)
                if user_id:
                    where_clauses.append("user_id = ?")
                    params.append(user_id)
                rows, row_count_before_limit = _fetch_limited_rows(
                    conn,
                    f"""
                    SELECT * FROM student_profile_followups
                    WHERE {' AND '.join(where_clauses)}
                    ORDER BY created_at DESC
                    """,
                    params,
                    limit,
                )
                rows = _student_followup_rows(rows)
            elif export_type == "sandplay":
                where_clauses = ["export_allowed = 1"]
                params = []
                _append_research_consent_filter(conn, where_clauses, params)
                _append_audience_filter(where_clauses, params, audience)
                _append_date_range_filter(where_clauses, params, start_iso, end_exclusive_iso)
                if user_id:
                    where_clauses.append("user_id = ?")
                    params.append(user_id)
                rows, row_count_before_limit = _fetch_limited_rows(
                    conn,
                    f"""
                    SELECT * FROM student_sandplay_entries
                    WHERE {' AND '.join(where_clauses)}
                    ORDER BY created_at DESC
                    """,
                    params,
                    limit,
                )
                rows = _sandplay_rows(rows)
            elif export_type == "parent_assessments":
                where_clauses = ["export_allowed = 1"]
                params = []
                _append_research_consent_filter(conn, where_clauses, params)
                _append_audience_filter(where_clauses, params, audience)
                _append_date_range_filter(where_clauses, params, start_iso, end_exclusive_iso)
                if user_id:
                    where_clauses.append("user_id = ?")
                    params.append(user_id)
                if study_batch:
                    where_clauses.append("study_batch = ?")
                    params.append(study_batch)
                rows, row_count_before_limit = _fetch_limited_rows(
                    conn,
                    f"""
                    SELECT * FROM parent_assessment_submissions
                    WHERE {' AND '.join(where_clauses)}
                    ORDER BY created_at DESC
                    """,
                    params,
                    limit,
                )
                rows = _parent_export_rows(rows)
            elif export_type in {"raw_wide", "long"}:
                where_clauses = ["research_consent = 1", "export_allowed = 1"]
                params = []
                _append_research_consent_filter(conn, where_clauses, params)
                _append_audience_filter(where_clauses, params, audience)
                _append_date_range_filter(where_clauses, params, start_iso, end_exclusive_iso)
                if study_batch:
                    where_clauses.append("study_batch = ?")
                    params.append(study_batch)
                rows, row_count_before_limit = _fetch_limited_rows(
                    conn,
                    f"""
                    SELECT * FROM parent_assessment_submissions
                    WHERE {' AND '.join(where_clauses)}
                    ORDER BY created_at DESC
                    """,
                    params,
                    limit,
                )
                rows = _parent_raw_wide_rows(rows) if export_type == "raw_wide" else _parent_long_rows(rows)
                if len(rows) > limit:
                    row_count_before_limit = len(rows)
                    rows = rows[:limit]
            elif export_type in ASSESSMENT_DETAIL_EXPORT_TYPES:
                where_clauses = []
                params = []
                _append_research_consent_filter(conn, where_clauses, params)
                _append_audience_filter(where_clauses, params, audience)
                _append_date_range_filter(where_clauses, params, start_iso, end_exclusive_iso)
                if user_id:
                    where_clauses.append("user_id = ?")
                    params.append(user_id)
                if export_type == "assessment_person_wide":
                    scoped_ids = worksheet_ids or list(worksheets)
                else:
                    scoped_ids = [worksheet_id] if worksheet_id else list(worksheets)
                where_clauses.append(f"worksheet_id IN ({', '.join('?' for _ in scoped_ids) or 'NULL'})")
                params.extend(scoped_ids)
                filters = " AND ".join(where_clauses)
                if export_type == "assessment_person_wide":
                    # The limit counts people (most recently active first); all their answer sheets are kept.
                    row_count_before_limit = conn.execute(
                        f"SELECT COUNT(DISTINCT user_id) AS count FROM assessment_results WHERE {filters}", params
                    ).fetchone()["count"]
                    people = (
                        "SELECT user_id FROM (SELECT user_id, MAX(created_at) AS last_at FROM assessment_results "
                        f"WHERE {filters} GROUP BY user_id ORDER BY last_at DESC LIMIT ?) AS chosen"
                    )
                    rows = conn.execute(
                        f"SELECT * FROM assessment_results WHERE {filters} AND user_id IN ({people}) ORDER BY created_at ASC, id ASC",
                        [*params, *params, limit],
                    ).fetchall()
                    rows = person_wide_export_rows(rows, scoped_ids, worksheets.get, _anonymous_id)
                else:
                    # The limit counts answer sheets; the long table has one row per answered question.
                    rows, row_count_before_limit = _fetch_limited_rows(
                        conn,
                        f"SELECT * FROM assessment_results WHERE {filters} ORDER BY created_at DESC",
                        params,
                        limit,
                    )
                    if export_type == "assessment_wide":
                        rows = wide_export_rows(rows, worksheets[worksheet_id], worksheets.get, _anonymous_id)
                    else:
                        rows = item_export_rows(rows, worksheets.get, _anonymous_id)
            elif export_type == TEXT_EXPORT_TYPE:
                where_clauses = []
                params = []
                _append_research_consent_filter(conn, where_clauses, params)
                _append_audience_filter(where_clauses, params, audience)
                _append_date_range_filter(where_clauses, params, start_iso, end_exclusive_iso)
                if user_id:
                    where_clauses.append("user_id = ?")
                    params.append(user_id)
                if text_source == ASSESSMENT_TEXT_SOURCE:
                    # Only worksheets with typed questions, so the limit is not spent on option-only sheets.
                    table = "assessment_results"
                    typed_ids = [
                        key for key, item in worksheets.items()
                        if any(isinstance(question, dict) and not question.get("options") for question in item.get("questions") or [])
                    ]
                    where_clauses.append(f"worksheet_id IN ({', '.join('?' for _ in typed_ids) or 'NULL'})")
                    params.extend(typed_ids)
                else:
                    table = TEXT_SOURCES[text_source].table
                where_sql = f" WHERE {' AND '.join(where_clauses)}" if where_clauses else ""
                rows, row_count_before_limit = _fetch_limited_rows(
                    conn,
                    f"SELECT * FROM {table}{where_sql} ORDER BY created_at DESC",
                    params,
                    limit,
                )
                if text_source == ASSESSMENT_TEXT_SOURCE:
                    rows = assessment_text_rows(rows, worksheets.get, _anonymous_id)
                else:
                    rows = record_text_rows(TEXT_SOURCES[text_source], rows, _anonymous_id)
            elif export_type == "codebook":
                rows = _codebook_rows()
                row_count_before_limit = len(rows)
                rows = rows[:limit]
            else:
                table = EXPORT_TABLES.get(export_type)
                if table is None:
                    return fail(
                        "invalid_export_type",
                        "支持的 type：goals, diaries, feedback, checkins, assessments, assessment_items, assessment_wide, assessment_person_wide, texts, profile, student_profiles, records, student_followups, sandplay, parent_assessments, raw_wide, long, codebook, reports, supervision, cards",
                    )
                where_clauses = []
                params = []
                if table != "training_cards":
                    _append_research_consent_filter(conn, where_clauses, params, "user_id")
                    _append_audience_filter(where_clauses, params, audience)
                    _append_date_range_filter(where_clauses, params, start_iso, end_exclusive_iso)
                if user_id and table != "training_cards":
                    where_clauses.append("user_id = ?")
                    params.append(user_id)
                if export_type == "assessments":
                    active_assessment_ids = _active_assessment_ids()
                    if not active_assessment_ids:
                        where_clauses.append("1 = 0")
                    else:
                        placeholders = ", ".join("?" for _ in active_assessment_ids)
                        where_clauses.append(f"worksheet_id IN ({placeholders})")
                        params.extend(active_assessment_ids)
                where_sql = f" WHERE {' AND '.join(where_clauses)}" if where_clauses else ""
                if params:
                    rows, row_count_before_limit = _fetch_limited_rows(
                        conn,
                        f"SELECT * FROM {table}{where_sql} ORDER BY created_at DESC",
                        params,
                        limit,
                    )
                elif where_clauses:
                    rows, row_count_before_limit = _fetch_limited_rows(
                        conn,
                        f"SELECT * FROM {table}{where_sql} ORDER BY created_at DESC",
                        [],
                        limit,
                    )
                else:
                    rows, row_count_before_limit = _fetch_limited_rows(
                        conn,
                        f"SELECT * FROM {table} ORDER BY created_at DESC",
                        [],
                        limit,
                    )
                transform = EXPORT_ROW_TRANSFORMS.get(export_type)
                if transform:
                    rows = transform(rows)

            codebook = _codebook_rows() if export_format == "codebook" else None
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
                    "user_id_filter": user_id,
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
                },
            )
            conn.commit()
    except ContentLoadError as exc:
        return fail("content_load_error", str(exc), status=500)

    rows = [dict(row) for row in rows]
    if missing_value != "blank":
        rows = [{key: missing_value if value is None or value == "" else value
                 for key, value in row.items()} for row in rows]
    if export_format in {"json", "codebook"}:
        payload = {"export_type": export_type, "count": len(rows), "rows": rows}
        if export_format == "codebook":
            payload["codebook"] = codebook
        content = json.dumps(payload, ensure_ascii=False)
        extension, mimetype = "json", "application/json"
    else:
        output = StringIO()
        if rows:
            writer = csv.DictWriter(output, fieldnames=rows[0].keys(),
                                    delimiter="\t" if export_format == "tsv" else ",")
            writer.writeheader()
            writer.writerows([
                {key: (-99 if missing_value == "-99" and value == "-99" else _csv_safe_cell(value))
                 for key, value in dict(row).items()} for row in rows
            ])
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
