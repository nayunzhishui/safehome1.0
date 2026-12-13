"""Assessment worksheet endpoints."""

from contextlib import nullcontext
import json

from flask import Blueprint, current_app, request

from database import get_active_connection, get_connection, json_loads, load_content_json, row_to_dict, rows_to_dicts, write_audit_log
from routes.auth_utils import AuthError, auth_error_response, get_current_actor, resolve_actor_user_id
from routes.utils import fail, ok, parse_bool, parse_int, require_fields
from services.assessment_execution_service import (
    AssessmentSubmissionError,
    replay_assessment_snapshot,
    submit_assessment,
)
from services.assessment_dimension_guide_service import build_dimension_guides
from services.assessment_profile_position_store import backfill_profile_position, profile_cluster_value
from services.assessment_profile_service import ProfilePositionUnavailable, build_assessment_profile_position
from services.idempotency_service import public_idempotent_resource
from services.psychological_content_governance_service import production_worksheet_allowed
from services.temporary_content_access import temporary_content_open, boundary_with_temporary_notice
from services.participant_exploratory_analysis_service import build_participant_exploratory_analysis
from services.progress_summary_service import assessments_comparable, historical_dimensions, is_numeric_score
from services.training_recommendation_service import training_permitted
from services.training_reference_service import (
    project_result_cards, recommendation_catalog, visible_card_ids, visible_rules,
)

bp = Blueprint("assessments", __name__, url_prefix="/api")

APPROVED_REVIEW_STATUSES = {
    "approved",
    "pilot_ready",
    "pilot_approved",
    "production_approved",
    "enabled",
    "trial_enabled",
}
REVIEWER_ROLES = {"admin", "researcher", "supervisor"}


def _governance_enforced() -> bool:
    return bool(current_app.config.get("CONTENT_GOVERNANCE_ENFORCED"))


def _is_governed_for_user(worksheet: dict) -> bool:
    if not worksheet.get("enabled_for_user", True):
        return False
    if not _governance_enforced():
        return True
    if str(worksheet.get("review_status") or "") not in APPROVED_REVIEW_STATUSES:
        return False
    if str(current_app.config.get("APP_ENV") or "development").lower() == "production":
        if temporary_content_open("assessments") and worksheet.get("id") != "student_profile_v1":
            return bool(worksheet.get("questions"))
        return production_worksheet_allowed(str(worksheet.get("id") or ""))
    return True


def _reviewer_preview_requested() -> bool:
    if not parse_bool(request.args.get("include_unapproved"), False):
        return False
    try:
        actor = get_current_actor(allow_legacy_admin=False)
    except AuthError:
        return False
    return bool(actor and actor.get("role") in REVIEWER_ROLES)


def _load_payload() -> dict:
    return load_content_json("assessment_worksheets.json")


def _load_assessment_training_map() -> dict:
    return load_content_json("assessment_training_map.json")


def _worksheets(conn=None) -> list[dict]:
    try:
        active = conn if conn is not None else get_active_connection()
        with nullcontext(active) if active is not None else get_connection() as active_conn:
            worksheets = _worksheets_from_db(active_conn)
            if worksheets:
                return worksheets
    except Exception as exc:
        current_app.logger.exception("assessment_worksheet_db_load_failed")
        if _governance_enforced():
            raise RuntimeError("测评内容数据库不可用；治理环境禁止静默回退到另一数据源") from exc
    return _load_payload().get("worksheets", [])


def _worksheets_from_db(conn, include_disabled: bool = True) -> list[dict]:
    where = "" if include_disabled else "WHERE enabled_for_user = 1"
    try:
        rows = conn.execute(
            f"""
            SELECT * FROM assessment_worksheets
            {where}
            ORDER BY display_title
            """
        ).fetchall()
    except Exception as exc:
        if _governance_enforced():
            raise RuntimeError("测评内容查询失败") from exc
        current_app.logger.warning("assessment_worksheet_db_query_failed error_type=%s", type(exc).__name__)
        return []
    return [_db_row_to_worksheet(row_to_dict(row)) for row in rows]


def _json_field(row: dict, key: str, fallback):
    try:
        return json_loads(row.get(key), fallback)
    except (TypeError, json.JSONDecodeError):
        return fallback


def _db_row_to_worksheet(row: dict) -> dict:
    return {
        "id": row.get("id"),
        "display_title": row.get("display_title"),
        "source_title": row.get("source_title"),
        "source_file": row.get("source_file"),
        "category": row.get("category"),
        "audience_class": row.get("audience_class"),
        "reflex_node": row.get("reflex_node"),
        "questions": _json_field(row, "questions_json", []),
        "dimensions": _json_field(row, "dimensions_json", []),
        "dimension_score_method": row.get("dimension_score_method") or "sum",
        "scoring_notes": _json_field(row, "scoring_notes_json", {}),
        "search_keywords": _json_field(row, "search_keywords_json", []),
        "boundary_notice": row.get("boundary_notice"),
        "result_disclaimer": row.get("result_disclaimer"),
        "instructions": row.get("instructions"),
        "sensitive_category": row.get("sensitive_category") or "none",
        "profile_model_id": row.get("profile_model_id"),
        "enabled_for_user": bool(row.get("enabled_for_user", 1)),
        "review_status": row.get("review_status"),
        "review_note": row.get("review_note"),
        "source_version": row.get("source_version"),
        "source_type": row.get("source_type"),
        "audience": row.get("audience"),
        "audience_class_detail": row.get("audience_class_detail"),
        "recommended_card_ids": _json_field(row, "recommended_card_ids_json", []),
        "sections": _json_field(row, "sections_json", []),
        "scoring": row.get("scoring"),
        "pages": row.get("pages"),
        "_meta": _json_field(row, "_meta_json", {}),
    }


def _known_worksheet_ids() -> list[str]:
    return [worksheet["id"] for worksheet in _worksheets() if worksheet.get("id")]


def _public_training_links(result: dict, catalog: dict | None = None) -> dict:
    scores = result.get("scores")
    score_risk = scores.get("risk") if isinstance(scores, dict) else None
    if not all(training_permitted(risk) for risk in (result.get("risk"), result.get("risk_assessment"), score_risk)):
        return project_result_cards(result, {})
    return project_result_cards(result, recommendation_catalog() if catalog is None else catalog)


def _expand_result_row(row: dict, *, include_replay: bool = False, catalog: dict | None = None) -> dict:
    row = public_idempotent_resource(row)
    row["answers"] = json_loads(row.get("answers_json"), [])
    row["scores"] = json_loads(row.get("scores_json"), {})
    row["raw_scale"] = json_loads(row.get("raw_scale_json"), {})
    row["raw_scores"] = json_loads(row.get("raw_scores_json"), {})
    row["transformed_scores"] = json_loads(row.get("transformed_scores_json"), {})
    row["score_reporting_notice"] = (
        "九点原分与五点模型输入已分字段保存；报告必须标明量尺，不得混写。"
        if row.get("transformation_version")
        else "当前结果按问卷原始量尺保存；没有模型兼容转换。"
    )
    row["profile_cluster_id"] = profile_cluster_value({"cluster_id": row.get("profile_cluster_id")})
    snapshot = json_loads(row.get("content_snapshot_json"), {})
    risk = row["scores"].get("risk") if isinstance(row.get("scores"), dict) else None
    row["risk"] = risk
    row["risk_assessment"] = risk
    row["risk_level"] = (risk or {}).get("risk_level", "low") if isinstance(risk, dict) else "low"
    if include_replay:
        row["content_snapshot"] = snapshot
        row["historical_replay"] = replay_assessment_snapshot(row)
    return _public_training_links(row, catalog)


def _find_worksheet(
    worksheet_id: str,
    include_disabled: bool = False,
    include_unapproved: bool = False,
    *,
    conn=None,
) -> dict | None:
    db_query_failed = False
    try:
        active = conn if conn is not None else get_active_connection()
        with nullcontext(active) if active is not None else get_connection() as active_conn:
            row = active_conn.execute(
                "SELECT * FROM assessment_worksheets WHERE id = ?",
                (worksheet_id,),
            ).fetchone()
    except Exception as exc:
        db_query_failed = True
        current_app.logger.exception("assessment_worksheet_db_load_failed")
        if _governance_enforced():
            raise RuntimeError("测评内容数据库不可用；治理环境禁止静默回退到另一数据源") from exc
        row = None

    if row is not None:
        worksheet = _db_row_to_worksheet(row_to_dict(row))
    elif db_query_failed:
        worksheet = next(
            (
                item
                for item in _load_payload().get("worksheets", [])
                if item.get("id") == worksheet_id
            ),
            None,
        )
    else:
        return None
    if worksheet is None:
        return None
    if not include_disabled and not include_unapproved and not _is_governed_for_user(worksheet):
        return None
    return worksheet


def user_visible_worksheets() -> list[dict]:
    """The worksheets 测一测 currently offers to participants.

    Researcher scale invitations reuse this exact list, so a worksheet added or
    enabled in content becomes sendable without touching research code.
    """
    return [item for item in _worksheets() if _is_governed_for_user(item)]


def worksheets_by_id() -> dict[str, dict]:
    """Every known worksheet, including disabled ones, for reading old results."""
    return {item["id"]: item for item in _worksheets() if item.get("id")}


def _summarize_worksheet(worksheet: dict) -> dict:
    return {
        "id": worksheet.get("id"),
        "source_file": worksheet.get("source_file"),
        "source_title": worksheet.get("source_title"),
        "display_title": worksheet.get("display_title"),
        "category": worksheet.get("category"),
        "pages": worksheet.get("pages"),
        "instructions": worksheet.get("instructions"),
        "source_version": worksheet.get("source_version"),
        "source_type": worksheet.get("source_type"),
        "audience": worksheet.get("audience"),
        "audience_class": worksheet.get("audience_class"),
        "reflex_node": worksheet.get("reflex_node"),
        "search_keywords": worksheet.get("search_keywords", []),
        "sensitive_category": worksheet.get("sensitive_category", "none"),
        "result_disclaimer": worksheet.get("result_disclaimer"),
        "boundary_notice": worksheet.get("boundary_notice"),
        "profile_model_id": worksheet.get("profile_model_id"),
        "review_status": worksheet.get("review_status"),
        "enabled_for_user": worksheet.get("enabled_for_user", True),
        "review_note": boundary_with_temporary_notice("assessments", worksheet.get("review_note")),
        "question_count": len(worksheet.get("questions", [])),
        "is_reference": worksheet.get("category") == "示例参考",
    }


def _training_rules_for_worksheet(worksheet_id: str) -> list[dict]:
    try:
        payload = _load_assessment_training_map()
    except FileNotFoundError:
        return []

    matched_rules = []
    for rule in payload.get("rules", []):
        if not isinstance(rule, dict):
            continue
        condition = rule.get("trigger_condition") or {}
        if condition.get("worksheet_id") == worksheet_id or condition.get("scale_id") == worksheet_id:
            matched_rules.append(rule)
    return matched_rules


@bp.get("/assessments")
def list_assessments():
    payload = _load_payload()
    category = request.args.get("category")
    audience_class = request.args.get("audience_class")
    reflex_node = request.args.get("reflex_node")
    query = (request.args.get("q") or request.args.get("query") or "").strip().lower()
    include_unapproved = _reviewer_preview_requested()
    items = [
        _summarize_worksheet(item)
        for item in (_worksheets() if include_unapproved else user_visible_worksheets())
    ]
    if category:
        items = [item for item in items if item.get("category") == category]
    if audience_class:
        items = [item for item in items if item.get("audience_class") == audience_class]
    if reflex_node:
        items = [item for item in items if item.get("reflex_node") == reflex_node]
    if query:
        items = [
            item
            for item in items
            if query
            in " ".join(
                str(part)
                for part in [
                    item.get("id"),
                    item.get("display_title"),
                    item.get("source_title"),
                    item.get("category"),
                    item.get("audience_class"),
                    item.get("reflex_node"),
                    " ".join(item.get("search_keywords", [])),
                ]
            ).lower()
        ]
    groups: dict[str, dict] = {}
    for item in items:
        group_key = item.get("audience_class") or "uncategorized"
        node_key = item.get("reflex_node") or "uncategorized"
        group = groups.setdefault(group_key, {"key": group_key, "count": 0, "nodes": {}})
        group["count"] += 1
        node = group["nodes"].setdefault(node_key, {"key": node_key, "count": 0})
        node["count"] += 1
    group_items = [
        {**group, "nodes": list(group["nodes"].values())}
        for group in groups.values()
    ]
    return ok(
        {
            "version": payload.get("version"),
            "boundary_notice": boundary_with_temporary_notice("assessments", payload.get("boundary_notice")),
            "items": items,
            "groups": group_items,
        }
    )


@bp.get("/assessments/<worksheet_id>")
def get_assessment(worksheet_id: str):
    worksheet = _find_worksheet(worksheet_id, include_unapproved=_reviewer_preview_requested())
    if worksheet is None:
        return fail("not_found", "没有找到对应的测一测内容", status=404)
    payload = _load_payload()
    catalog = recommendation_catalog()
    return ok(
        {
            **worksheet,
            "recommended_card_ids": visible_card_ids(worksheet.get("recommended_card_ids"), catalog),
            "boundary_notice": boundary_with_temporary_notice("assessments", worksheet.get("boundary_notice") or payload.get("boundary_notice")),
            "result_disclaimer": worksheet.get("result_disclaimer") or payload.get("boundary_notice"),
            "training_recommendation_rules": visible_rules(_training_rules_for_worksheet(worksheet_id), catalog),
        }
    )


@bp.post("/assessment-results")
def create_assessment_result():
    payload = request.get_json(silent=True) or {}
    missing = require_fields(payload, ["worksheet_id", "answers"])
    if missing:
        return fail("missing_fields", f"缺少必填字段：{', '.join(missing)}")

    try:
        user_id = resolve_actor_user_id(payload=payload)
    except AuthError as exc:
        return auth_error_response(exc)

    worksheet = _find_worksheet(payload["worksheet_id"], include_disabled=True)
    if worksheet is None:
        return fail("not_found", "没有找到对应的测一测内容", status=404)
    if not _is_governed_for_user(worksheet):
        return fail("assessment_not_enabled", "这份测一测内容仍在人工审核中，暂不开放填写。", status=400)

    submitted_answers = payload.get("answers")
    submission_id = str(request.headers.get("Idempotency-Key") or payload.get("client_submission_id") or "").strip()
    if len(submission_id) > 120:
        return fail("validation_error", "提交标识不能超过120个字符。", status=400)
    try:
        result = submit_assessment(
            worksheet,
            submitted_answers,
            user_id=user_id,
            nickname=payload.get("nickname"),
            result_summary=payload.get("result_summary"),
            client_submission_id=submission_id or None,
        )
    except AssessmentSubmissionError as exc:
        return fail(exc.code, exc.message, status=exc.status, details=exc.details or None)
    return ok(_public_training_links(result), status=200 if result.get("idempotency_replayed") else 201)


def _build_worksheet_history(conn, user_id: str, worksheet_id: str, *, limit: int = 20) -> dict:
    safe_limit = max(1, min(int(limit or 20), 50))
    rows = conn.execute(
        """
        SELECT id, user_id, worksheet_id, worksheet_title, category,
               scores_json, total_score, worksheet_version, scoring_version,
               raw_scale_json, result_summary, created_at
        FROM assessment_results
        WHERE user_id = ? AND worksheet_id = ?
        ORDER BY created_at DESC, id DESC
        LIMIT ?
        """,
        (user_id, worksheet_id, safe_limit),
    ).fetchall()
    raw_rows = list(reversed(rows_to_dicts(rows)))
    points = []
    comparable_count = 0
    latest_delta = None
    prev_raw = None
    prev_dims = {}
    for row in raw_rows:
        dims = historical_dimensions(row.get("scores_json")) or []
        dim_map = {d["key"]: d for d in dims if isinstance(d.get("key"), str)}
        comparable = False
        total_delta = None
        dimension_deltas = {}
        if prev_raw is not None:
            comparable = assessments_comparable(row, prev_raw)
            if comparable:
                comparable_count += 1
                curr_total = row.get("total_score")
                prev_total = prev_raw.get("total_score")
                if isinstance(curr_total, (int, float)) and isinstance(prev_total, (int, float)):
                    total_delta = round(float(curr_total) - float(prev_total), 2)
                for key, dim in dim_map.items():
                    prev_dim = prev_dims.get(key)
                    if prev_dim and isinstance(dim.get("score"), (int, float)) and isinstance(prev_dim.get("score"), (int, float)):
                        dimension_deltas[key] = round(float(dim["score"]) - float(prev_dim["score"]), 2)
        point = {
            "id": row["id"],
            "created_at": row.get("created_at") or "",
            "total_score": row.get("total_score") if is_numeric_score(row.get("total_score")) else None,
            "dimensions": dims,
            "worksheet_version": row.get("worksheet_version"),
            "scoring_version": row.get("scoring_version"),
            "comparable_to_previous": comparable,
            "total_delta": total_delta,
            "dimension_deltas": dimension_deltas,
        }
        points.append(point)
        # The client labels this field “compared with last time”, not “last comparable pair”.
        latest_delta = None
        if comparable and (total_delta is not None or dimension_deltas):
            latest_delta = {"total_delta": total_delta, "dimension_deltas": dimension_deltas}
        prev_raw, prev_dims = row, dim_map
    return {
        "worksheet_id": worksheet_id,
        "count": len(points),
        "comparable_pairs": comparable_count,
        "points": points,
        "latest_delta": latest_delta,
    }


@bp.get("/assessment-results/history")
def get_assessment_results_history():
    try:
        user_id = resolve_actor_user_id(request.args.get("user_id"))
    except AuthError as exc:
        return auth_error_response(exc)
    worksheet_id = str(request.args.get("worksheet_id") or "").strip()
    if not worksheet_id:
        return fail("validation_error", "请指定 worksheet_id。", status=400)
    limit = max(1, min(parse_int(request.args.get("limit"), 20) or 20, 50))
    with get_connection() as conn:
        history = _build_worksheet_history(conn, user_id, worksheet_id, limit=limit)
    return ok(history)


@bp.get("/assessment-results")
def list_assessment_results():
    try:
        user_id = resolve_actor_user_id(request.args.get("user_id"))
    except AuthError as exc:
        return auth_error_response(exc)
    page = max(1, parse_int(request.args.get("page"), 1) or 1)
    page_size = parse_int(request.args.get("page_size"), None)
    if page_size is None:
        page_size = parse_int(request.args.get("limit"), 50)
    page_size = max(1, min(page_size or 50, 100))
    offset = (page - 1) * page_size
    worksheet_filter = str(request.args.get("worksheet_id") or "").strip()
    worksheet_ids = _known_worksheet_ids()
    if worksheet_filter:
        worksheet_ids = [wid for wid in worksheet_ids if wid == worksheet_filter]
    if not worksheet_ids:
        return ok({"items": [], "page": page, "page_size": page_size, "total": 0, "has_more": False})
    placeholders = ", ".join("?" for _ in worksheet_ids)

    with get_connection() as conn:
        total = conn.execute(
            f"""
            SELECT COUNT(*) AS count FROM assessment_results
            WHERE user_id = ? AND worksheet_id IN ({placeholders})
            """,
            (user_id, *worksheet_ids),
        ).fetchone()["count"]
        rows = conn.execute(
            f"""
            SELECT * FROM assessment_results
            WHERE user_id = ?
              AND worksheet_id IN ({placeholders})
            ORDER BY created_at DESC
            LIMIT ? OFFSET ?
            """,
            (user_id, *worksheet_ids, page_size, offset),
        ).fetchall()

    catalog = recommendation_catalog() if rows else {}
    return ok(
        {
            "items": [_expand_result_row(row, catalog=catalog) for row in rows_to_dicts(rows)],
            "page": page,
            "page_size": page_size,
            "total": total,
            "has_more": offset + len(rows) < total,
        }
    )


@bp.get("/assessment-results/<result_id>")
def get_assessment_result(result_id: str):
    try:
        user_id = resolve_actor_user_id(request.args.get("user_id"))
    except AuthError as exc:
        return auth_error_response(exc)

    with get_connection() as conn:
        row = conn.execute(
            "SELECT * FROM assessment_results WHERE id = ? AND user_id = ?",
            (result_id, user_id),
        ).fetchone()
        if row is None:
            return fail("not_found", "没有找到对应的测一测结果", status=404)
        raw_row = row_to_dict(row)
        history = _build_worksheet_history(conn, user_id, str(raw_row.get("worksheet_id") or ""))
    payload = _expand_result_row(raw_row, include_replay=True)
    payload["history"] = history
    worksheet = _find_worksheet(payload.get("worksheet_id"), include_disabled=True, include_unapproved=True)
    if worksheet:
        payload["worksheet_title"] = worksheet.get("display_title") or worksheet.get("source_title")
        payload["boundary_notice"] = boundary_with_temporary_notice(
            "assessments",
            worksheet.get("boundary_notice") or _load_payload().get("boundary_notice"),
        )
        payload["result_disclaimer"] = worksheet.get("result_disclaimer") or _load_payload().get("boundary_notice")
        payload["dimension_guides"] = build_dimension_guides(worksheet, payload["scores"].get("dimensions") or [])
    return ok(payload)


@bp.get("/assessment-results/<result_id>/profile-position")
def get_assessment_profile_position(result_id: str):
    try:
        user_id = resolve_actor_user_id(request.args.get("user_id"))
    except AuthError as exc:
        return auth_error_response(exc)

    with get_connection() as conn:
        row = conn.execute(
            """
            SELECT * FROM assessment_results
            WHERE id = ? AND user_id = ?
            """,
            (result_id, user_id),
        ).fetchone()

        if row is None:
            return fail("not_found", "没有找到对应的测一测结果", status=404)

        result = row_to_dict(row)
        worksheet = _find_worksheet(result.get("worksheet_id"), conn=conn)
        if worksheet is None:
            return ok(
                {
                    "available": False,
                    "reason": "这条结果对应的测评内容已不在当前内容库中。",
                }
            )

        try:
            position = build_assessment_profile_position(
                result,
                worksheet,
                requested_model_id=request.args.get("model_id"),
            )
            backfill_profile_position(conn, result_id, position)
            conn.commit()
        except ProfilePositionUnavailable as exc:
            return ok({"available": False, "reason": exc.reason})

    scores = json_loads(result.get("scores_json"), {})
    allowed = (
        position["position"]["can_use_interpretation"]
        and isinstance(scores, dict) and training_permitted(scores.get("risk"))
    )
    catalog = recommendation_catalog() if allowed else {}
    for cluster in position["clusters"]:
        cluster["recommended_card_ids"] = visible_card_ids(cluster.get("recommended_card_ids"), catalog)
        if not cluster["recommended_card_ids"]:
            cluster["card_reason"] = ""
    return ok(position)


@bp.get("/assessment-results/<result_id>/exploratory-analysis")
def get_assessment_exploratory_analysis(result_id: str):
    try:
        user_id = resolve_actor_user_id(request.args.get("user_id"))
    except AuthError as exc:
        return auth_error_response(exc)

    with get_connection() as conn:
        result = conn.execute(
            "SELECT id FROM assessment_results WHERE id = ? AND user_id = ?",
            (result_id, user_id),
        ).fetchone()
        if result is None:
            return fail("not_found", "没有找到对应的测一测结果", status=404)
        payload = build_participant_exploratory_analysis(conn, user_id)
        write_audit_log(
            conn,
            "participant_exploratory_analysis_viewed",
            user_id,
            "assessment_result",
            result_id,
            {
                "availability": payload["availability"],
                "record_count": payload["record_count"],
                "raw_text_included": False,
                "other_participant_data_included": False,
            },
        )
        conn.commit()
    return ok(payload)
