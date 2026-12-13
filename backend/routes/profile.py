"""Student profile and risk-check endpoints."""

from datetime import datetime, timedelta, timezone

from flask import Blueprint, current_app, request

from database import (
    connection_scope, ensure_user, get_connection, json_dumps, json_loads, new_id, now_iso,
    prefetch_content_artifacts, row_to_dict, rows_to_dicts, write_audit_log,
)
from services.content_loader import ContentLoadError
from services.research_access_service import has_staff_record_access, staff_record_scope_clause
from services.field_crypto_service import anonymized_digest
from services.idempotency_service import (
    IdempotencyConflictError, IdempotencyValidationError, canonical_request_hash,
    reserve_idempotency, store_idempotency_response,
)
from services.input_validation_service import InputValidationError, bounded_int, bounded_text
from services.training_reference_service import recommendation_catalog, visible_card_ids
from services.participant_safeguard_service import ParticipantSafeguardError, assert_participant_capability, safeguards_enforced
from services.psychological_content_governance_service import (
    build_assessment_snapshot,
    payload_hash,
    production_legacy_profile_allowed,
)
from services.profile_query_service import (
    PROFILE_LATEST_REVIEW_JOIN_SQL,
    PROFILE_REVIEW_NEEDED_EXPR,
    PROFILE_REVIEW_PROCESSED_EXPR,
    PROFILE_REVIEW_STATUSES,
    build_profile_filter_clauses,
    fetch_source_risk_map,
    normalize_followup_choice,
    normalize_sandplay_task_title,
)
from services.risk_review_service import screen_text
from services.risk_service import check_text_risk
from services.sandplay_service import SandplayInputError, summarize_sandplay_scene, validate_sandplay_scene
from services.student_profile_model_service import (
    PROFILE_MODEL_TYPE,
    ProfileInputError,
    build_student_visuals,
    extract_keywords,
    prepare_student_profile,
    render_student_profile,
    get_model_info_payload,
    get_student_assessment_payload,
)
from routes.utils import (
    auth_error_response,
    fail,
    ok,
    require_admin_or_owner,
    require_user_id,
    resolve_user_id_for_query,
)
from routes.auth_utils import AuthError, auth_error_response as jwt_auth_error_response, get_current_actor, require_role
from routes.consent import get_latest_consent

bp = Blueprint("profile", __name__, url_prefix="/api")


class ProfileIdempotencyConflict(ValueError):
    """The same client submission key was reused with different profile answers."""


PROFILE_WORKSHEET_ID = "student_profile_v1"
PROFILE_WORKSHEET_TITLE = "学生支持性画像测评"


def _date_key(value: str | None) -> str | None:
    if not value:
        return None
    try:
        return datetime.fromisoformat(str(value).replace("Z", "+00:00")).date().isoformat()
    except ValueError:
        return str(value)[:10] or None


def _week_bounds() -> tuple[str, str]:
    today = datetime.now(timezone.utc).date()
    start = today - timedelta(days=today.weekday())
    end = start + timedelta(days=7)
    return start.isoformat(), end.isoformat()


def _streak_from_dates(date_keys: set[str]) -> int:
    today = datetime.now(timezone.utc).date()
    streak = 0
    current = today
    while current.isoformat() in date_keys:
        streak += 1
        current -= timedelta(days=1)
    return streak


def _anonymous_id(user_id: str) -> str:
    digest = anonymized_digest(user_id)[:12]
    return f"anon_{digest}"


def _input_scores(payload: dict) -> dict:
    raw_scores = payload.get("scores") if isinstance(payload.get("scores"), dict) else payload
    fields = [
        "test_anxiety",
        "test_anxiety_worry",
        "test_anxiety_emotionality",
        "iu_score",
        "iu_total",
        "erf_evaluation",
        "erf_expression",
        "erf_strategy_flex",
        "self_compassion",
        "self_criticism_raw",
        "fear_score",
        "f_score",
    ]
    return {field: raw_scores.get(field) for field in fields if raw_scores.get(field) is not None}


_SUMMARY_FIELDS = (
    "id", "anonymous_id", "round", "profile_code", "profile_name", "confidence",
    "risk_level", "requires_review", "data_quality", "created_at", "updated_at",
)
_REVIEW_LABEL = """CASE u.role WHEN 'supervisor' THEN '督导' WHEN 'admin' THEN '管理员'
                    ELSE '工作人员' END AS reviewer_label"""
_REVIEW_SUMMARY = f"""r.id, r.review_status, r.review_decision, r.visible_to_student, r.created_at,
                      {_REVIEW_LABEL}"""


def _latest_reviews_by_profile(conn, latest_ids: list[str | None], *, summary=False) -> dict[str, dict]:
    """Fetch only the latest IDs already selected by the filter, never the whole history."""
    ids = [key for key in latest_ids if key is not None]
    if not ids:
        return {}
    placeholders = ",".join("?" for _ in ids)
    columns = f"r.profile_id, {_REVIEW_SUMMARY}" if summary else "r.*"
    reviewer = "LEFT JOIN users u ON u.id = r.reviewer_id" if summary else ""
    rows = conn.execute(
        f"""SELECT {columns} FROM profile_reviews r {reviewer} WHERE r.id IN ({placeholders})
            ORDER BY r.created_at DESC, r.id DESC""", ids,
    ).fetchall()
    reviews = {row["profile_id"]: dict(row) for row in rows}
    if summary:
        for review in reviews.values():
            review.pop("profile_id")
    return reviews


def _expand_profile_row(item: dict | None) -> dict | None:
    if item is None:
        return None
    item["scores"] = json_loads(item.get("scores_json"), {})
    item["text_features"] = json_loads(item.get("text_features_json"), {})
    item["dimensions"] = json_loads(item.get("dimensions_json"), [])
    item["recommended_task_ids"] = json_loads(item.get("recommended_task_ids_json"), [])
    item["report"] = json_loads(item.get("report_json"), {})
    item["visuals"] = json_loads(item.get("visuals_json"), {})
    return item


def _assessment_answers(payload: dict, result: dict) -> dict:
    text_answers = result.get("text_answers", {})
    free_text_length = sum(len(str(value or "")) for value in text_answers.values())
    return {
        "answers": payload.get("answers"),
        "aggregate_scores": _input_scores(payload),
        "text_answers_summary": {
            "present": bool(free_text_length),
            "total_length": free_text_length,
            "risk_level": result.get("risk_level", "low"),
            "note": "默认不在导出中展示自由文本原文。",
        },
    }


def _consent_summary(conn, user_id: str) -> dict:
    summary = {}
    for consent_type in ["user_agreement", "privacy_policy", "non_diagnostic_notice", "research_authorization"]:
        latest = get_latest_consent(conn, user_id, consent_type)
        summary[consent_type] = {
            "status": "agreed" if latest and latest.get("agreed") else "missing_or_declined",
            "version": latest.get("consent_version") if latest else None,
            "recorded_at": latest.get("agreed_at") if latest and latest.get("agreed") else latest.get("created_at") if latest else None,
        }
    return summary


@bp.get("/profile/stats")
def get_profile_stats():
    try:
        user_id = resolve_user_id_for_query(request.args.get("user_id"))
    except ValueError as exc:
        return fail("validation_error", str(exc), status=400)

    week_start, week_end = _week_bounds()
    with get_connection() as conn:
        diary_rows = conn.execute(
            """
            SELECT id, event_time, created_at
            FROM emotion_diaries
            WHERE user_id = ?
            ORDER BY created_at DESC
            LIMIT 120
            """,
            (user_id,),
        ).fetchall()
        checkin_rows = conn.execute(
            """
            SELECT id, created_at
            FROM checkins
            WHERE user_id = ?
            ORDER BY created_at DESC
            LIMIT 120
            """,
            (user_id,),
        ).fetchall()
        assessment_rows = conn.execute(
            """
            SELECT worksheet_id, created_at
            FROM assessment_results
            WHERE user_id = ?
            ORDER BY created_at DESC
            LIMIT 120
            """,
            (user_id,),
        ).fetchall()
        worksheet_row = conn.execute(
            "SELECT COUNT(*) AS count FROM assessment_worksheets WHERE enabled_for_user = 1"
        ).fetchone()
        unread_row = conn.execute(
            "SELECT COUNT(*) AS count FROM messages WHERE user_id = ? AND status = 'unread' AND withdrawn_at IS NULL",
            (user_id,),
        ).fetchone()

    diary_dates = {_date_key(row["event_time"] or row["created_at"]) for row in diary_rows}
    checkin_dates = {_date_key(row["created_at"]) for row in checkin_rows}
    active_dates = {date for date in diary_dates.union(checkin_dates) if date}
    weekly_diaries = sum(1 for row in diary_rows if week_start <= (_date_key(row["event_time"] or row["created_at"]) or "") < week_end)
    weekly_checkins = sum(1 for row in checkin_rows if week_start <= (_date_key(row["created_at"]) or "") < week_end)
    weekly_assessments = sum(1 for row in assessment_rows if week_start <= (_date_key(row["created_at"]) or "") < week_end)
    completed_worksheets = {row["worksheet_id"] for row in assessment_rows if row["worksheet_id"]}
    enabled_worksheet_count = int(worksheet_row["count"] if worksheet_row else 0)

    return ok(
        {
            "user_id": user_id,
            "streak_days": _streak_from_dates(active_dates),
            "weekly_record_count": weekly_diaries + weekly_checkins,
            "weekly_diary_count": weekly_diaries,
            "weekly_checkin_count": weekly_checkins,
            "weekly_assessment_count": weekly_assessments,
            "assessment_completed_count": len(completed_worksheets),
            "unfinished_assessment_count": max(enabled_worksheet_count - len(completed_worksheets), 0),
            "unread_message_count": int(unread_row["count"] if unread_row else 0),
            "week_start": week_start,
            "week_end": (datetime.fromisoformat(week_end) - timedelta(days=1)).date().isoformat(),
            "boundary_notice": "这些统计只用于回顾记录和练习进展，不代表诊断、评价或能力判断。",
        }
    )


_PROFILE_RESULT_FIELDS = (
    "profile_code", "profile_name", "original_profile_name", "confidence", "cluster_id", "pc1", "pc2",
    "risk_level", "requires_review", "allow_auto_feedback", "dimensions", "supportive_explanation",
    "strength_note", "small_step", "boundary_notice", "model_version", "model_type", "rules_version",
    "recommended_card_ids",
)


def _submission_digest(user_id, payload, round_no, text_answers):
    # Hash the effective open answers, not Web's duplicate joined alias. Include
    # the support preference for retry identity only; it never grants consent.
    try:
        return canonical_request_hash(
            actor_id=user_id, endpoint="POST /api/profile", version="v1",
            payload={
                "round": round_no, "answers": payload.get("answers"),
                "aggregate_scores": _input_scores(payload), "text_answers": text_answers,
                "support_resource": payload.get("support_resource"),
            },
        )
    except IdempotencyValidationError:
        raise
    except (ValueError, OverflowError) as exc:
        raise ProfileInputError(["scores"]) from exc


def _replay_profile(conn, user_id, submission_id, digest, payload, round_no, text_answers):
    """Replay the owner's original report without creating a second safety event."""
    rows = conn.execute(
        """SELECT a.id, a.worksheet_id, a.answers_json, a.scores_json, a.request_hash,
                  p.id AS profile_id, p.round, p.report_json, p.text_features_json,
                  p.data_quality, p.nearest_distance, p.second_distance, p.visuals_json, p.created_at
           FROM assessment_results a LEFT JOIN student_profiles p
             ON p.assessment_result_id = a.id AND p.user_id = a.user_id AND p.source = ?
           WHERE a.user_id = ? AND a.client_submission_id = ? LIMIT 2""",
        (PROFILE_WORKSHEET_ID, user_id, submission_id),
    ).fetchall()
    if not rows:
        return None
    row = rows[0]
    if (len(rows) != 1 or row["worksheet_id"] != PROFILE_WORKSHEET_ID
            or not row["profile_id"] or row["round"] != round_no):
        raise ProfileIdempotencyConflict("该提交标识无法与原画像记录对应，请查看历史记录。")
    scores = json_loads(row["scores_json"], {})
    if not isinstance(scores, dict) or not isinstance(scores.get("model_scores"), dict) or any(
        key not in scores for key in _PROFILE_RESULT_FIELDS
    ):
        raise ProfileIdempotencyConflict("原画像记录不完整，请查看历史记录。")
    if row["request_hash"] is None:
        # Historical records only have lengths and labels, not source text.
        expected = _assessment_answers(payload, {"text_answers": text_answers, "risk_level": scores["risk_level"]})
        if any(text_answers.values()) or json_loads(row["answers_json"], {}) != expected:
            raise ProfileIdempotencyConflict("旧记录无法核对本次提交内容，请查看历史记录。")
    elif row["request_hash"] != digest:
        raise ProfileIdempotencyConflict("该提交标识已用于另一份支持性测评。")

    return _stored_profile_result(row, scores, text_answers)


def _profile_card_view(card_ids, risk_level):
    if risk_level not in ("low", "medium") or not card_ids:
        return []
    return visible_card_ids(card_ids, recommendation_catalog())


def _stored_profile_result(row, scores, text_answers):
    # Restore saved projections rather than mixing a newly classified report
    # with historical scores. A now-hidden card must not be reintroduced.
    result = {key: scores[key] for key in _PROFILE_RESULT_FIELDS}
    result["recommended_card_ids"] = _profile_card_view(result["recommended_card_ids"], result["risk_level"])
    report = json_loads(row["report_json"], {})
    if not isinstance(report, dict) or not report.get("role"):
        raise ProfileIdempotencyConflict("原画像报告不可用，请查看历史记录。")
    report = {key: report[key] for key in (
        "role", "summary", "mechanism", "first_task", "integrative_path", "next_questions",
        "escalation", "metrics", "keywords", "sandplay_task",
    ) if key in report}
    visuals = json_loads(row["visuals_json"], {})
    if not isinstance(visuals, dict) or not isinstance(visuals.get("pca"), dict):
        raise ProfileIdempotencyConflict("原画像图表不可用，请查看历史记录。")
    visuals["pca"]["points"] = []
    profile = {key: result[key] for key in ("profile_code", "profile_name", "cluster_id", "confidence", "pc1", "pc2")}
    if result["original_profile_name"] is not None:
        profile["original_profile_name"] = result["original_profile_name"]
    profile.update(profile_id=result["profile_code"], nearest_distance=row["nearest_distance"],
                   second_distance=row["second_distance"])
    for key in ("summary", "mechanism", "first_task", "integrative_path", "next_questions", "escalation"):
        profile[key] = report.get(key)
    result.update(
        assessment_result_id=row["id"], student_profile_id=row["profile_id"], created_at=row["created_at"],
        nearest_distance=row["nearest_distance"], second_distance=row["second_distance"],
        scores=scores["model_scores"], text_answers=text_answers, text_features=json_loads(row["text_features_json"], {}),
        profile_result=profile, report=report, visuals=visuals,
        sandplay_task=report.get("sandplay_task"), data_quality=row["data_quality"], idempotency_replayed=True,
    )
    return result


def _save_profile_result(user_id: str, payload: dict, client_submission_id: str | None) -> dict:
    round_no = bounded_int(payload.get("round"), "round", minimum=0, maximum=2**31 - 1, default=1) or 1
    model_scores, text_answers = prepare_student_profile(payload)
    digest = _submission_digest(user_id, payload, round_no, text_answers) if client_submission_id else None
    with connection_scope() as conn:
        # The existing user upsert serializes submissions for one owner. Check
        # retries before persisting a risk decision, never afterwards.
        ensure_user(conn, user_id, payload.get("nickname"))
        consent_summary = _consent_summary(conn, user_id)
        if client_submission_id:
            replay = _replay_profile(conn, user_id, client_submission_id, digest, payload, round_no, text_answers)
            if replay is not None:
                replay["consent_summary"] = consent_summary
                return replay
        result_id = new_id("assessment")
        profile_id = new_id("profile")
        text = " ".join(text_answers.values()).strip()
        decision = screen_text(conn, user_id, "student_profile", profile_id, text)
        result = render_student_profile(model_scores, text_answers, decision)
        _insert_profile(
            conn, user_id, payload, result, round_no, result_id, profile_id,
            client_submission_id, digest, consent_summary,
        )
        result.update(assessment_result_id=result_id, student_profile_id=profile_id,
                      consent_summary=consent_summary, idempotency_replayed=False)
        return result


def _insert_profile(conn, user_id, payload, result, round_no, result_id, profile_id,
                    client_submission_id, digest, consent_summary):
    timestamp = result["created_at"]
    answers = _assessment_answers(payload, result)
    model_scores = result.get("scores", {})
    model_features = model_scores.get("features", {})
    text_features = result.get("text_features", {})
    recommended_card_ids = result.get("recommended_card_ids", [])
    scores = {key: result[key] for key in _PROFILE_RESULT_FIELDS}
    scores.update(model_scores=model_scores, model_features=model_features)
    result_summary = f"{result.get('profile_name')}：{result.get('supportive_explanation')}"
    assessment_payload = get_student_assessment_payload()
    worksheet_payload = {
        "id": PROFILE_WORKSHEET_ID,
        "source_file": "readfeedback/student_scales.json",
        "source_version": assessment_payload.get("version") or "unversioned",
        "display_title": PROFILE_WORKSHEET_TITLE,
        "boundary_notice": assessment_payload.get("boundary_notice"),
        "result_disclaimer": result.get("boundary_notice"),
        **assessment_payload,
    }
    content_snapshot = build_assessment_snapshot(
        worksheet_payload,
        result_summary=result_summary,
        recommended_card_ids=recommended_card_ids,
        interpretation_payload={
            "result_summary": result_summary,
            "boundary_notice": result.get("boundary_notice"),
            "rules_version": result.get("rules_version"),
            "model_version": result.get("model_version"),
            "model_type": result.get("model_type"),
            "dimensions": result.get("dimensions", []),
        },
    )
    snapshot_hash = payload_hash(content_snapshot)

    report = dict(result.get("report") or {})
    report["consent_summary"] = consent_summary
    conn.execute(
        """
        INSERT INTO assessment_results (
            id, user_id, worksheet_id, worksheet_title, category,
            answers_json, scores_json, total_score, result_summary,
            raw_scale_json, raw_scores_json, transformed_scores_json,
            content_snapshot_json, content_snapshot_hash, worksheet_payload_hash,
            worksheet_version, interpretation_version, client_submission_id, request_hash, created_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, '{}', '{}', '{}', ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            result_id,
            user_id,
            PROFILE_WORKSHEET_ID,
            PROFILE_WORKSHEET_TITLE,
            "学生画像",
            json_dumps(answers),
            json_dumps(scores),
            None,
            result_summary,
            json_dumps(content_snapshot),
            snapshot_hash,
            content_snapshot["worksheet"]["payload_hash"],
            content_snapshot["worksheet"]["version"],
            content_snapshot["interpretation"]["version"],
            client_submission_id,
            digest,
            timestamp,
        ),
    )
    conn.execute(
        """
        INSERT INTO student_profiles (
            id, user_id, anonymous_id, assessment_result_id, round, source,
            scores_json, text_features_json, profile_code, profile_name,
            confidence, dimensions_json, recommended_task_ids_json,
            risk_level, requires_review, boundary_notice, rules_version,
            model_version, model_type, cluster_id, pc1, pc2, nearest_distance,
            second_distance, report_json, visuals_json,
            export_allowed, data_quality, created_at, updated_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            profile_id,
            user_id,
            _anonymous_id(user_id),
            result_id,
            round_no,
            PROFILE_WORKSHEET_ID,
            json_dumps(model_scores),
            json_dumps(text_features),
            result.get("profile_code"),
            result.get("profile_name"),
            result.get("confidence"),
            json_dumps(result.get("dimensions", [])),
            json_dumps(recommended_card_ids),
            result.get("risk_level", "low"),
            1 if result.get("requires_review") else 0,
            result.get("boundary_notice"),
            result.get("rules_version"),
            result.get("model_version"),
            result.get("model_type", PROFILE_MODEL_TYPE),
            result.get("cluster_id"),
            result.get("pc1"),
            result.get("pc2"),
            result.get("nearest_distance"),
            result.get("second_distance"),
            json_dumps(report),
            json_dumps(result.get("visuals", {})),
            1,
            result.get("data_quality", "valid"),
            timestamp,
            timestamp,
        ),
    )
    conn.execute(
        """
        INSERT INTO records (
            id, user_id, module_type, source_id, data_json,
            created_at, updated_at, export_allowed
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            new_id("record"),
            user_id,
            "student_profile",
            profile_id,
            json_dumps(
                {
                    "anonymous_id": _anonymous_id(user_id),
                    "assessment_result_id": result_id,
                    "profile_code": result.get("profile_code"),
                    "profile_name": result.get("profile_name"),
                    "confidence": result.get("confidence"),
                    "model_version": result.get("model_version"),
                    "model_type": result.get("model_type", PROFILE_MODEL_TYPE),
                    "cluster_id": result.get("cluster_id"),
                    "pc1": result.get("pc1"),
                    "pc2": result.get("pc2"),
                    "risk_level": result.get("risk_level", "low"),
                    "requires_review": bool(result.get("requires_review")),
                    "consent_summary": consent_summary,
                    "recommended_card_ids": recommended_card_ids,
                    "rules_version": result.get("rules_version"),
                }
            ),
            timestamp,
            timestamp,
            1,
        ),
    )


@bp.post("/profile")
def create_profile():
    if (
        str(current_app.config.get("APP_ENV") or "development").lower() == "production"
        and not production_legacy_profile_allowed()
    ):
        return fail(
            "assessment_not_in_production_manifest",
            "该支持性测评尚未完成 production 内容与版权审核。",
            status=409,
        )
    payload = request.get_json(silent=True) or {}
    if not isinstance(payload, dict):
        return fail("validation_error", "画像提交内容必须是对象。", status=400)
    submission_id = str(request.headers.get("Idempotency-Key") or payload.get("client_submission_id") or "").strip()
    if len(submission_id) > 120:
        return fail("validation_error", "提交标识不能超过120个字符。", status=400)
    try:
        user_id = require_user_id(payload)
    except ValueError as exc:
        return fail("validation_error", str(exc), status=400)
    if safeguards_enforced():
        try:
            assert_participant_capability(user_id, "profile")
        except ParticipantSafeguardError as exc:
            return fail(exc.code, exc.message, status=exc.status, details=exc.details)
    try:
        result = _save_profile_result(user_id, payload, submission_id or None)
    except (InputValidationError, IdempotencyValidationError) as exc:
        return fail(exc.code, exc.message, status=400)
    except ProfileInputError as exc:
        return fail("missing_profile_scores", str(exc), status=400)
    except ContentLoadError as exc:
        return fail("content_load_error", str(exc), status=500)
    except ProfileIdempotencyConflict as exc:
        return fail("idempotency_conflict", str(exc), status=409)
    result["saved_to_assessment_results"] = True
    result["saved_to_student_profiles"] = True
    return ok(result, status=200 if result["idempotency_replayed"] else 201)


@bp.get("/student-assessment")
def get_student_assessment():
    if (
        str(current_app.config.get("APP_ENV") or "development").lower() == "production"
        and not production_legacy_profile_allowed()
    ):
        return fail(
            "assessment_not_in_production_manifest",
            "该支持性测评尚未完成 production 内容与版权审核。",
            status=409,
        )
    try:
        return ok(get_student_assessment_payload())
    except ContentLoadError as exc:
        return fail("content_load_error", str(exc), status=500)


@bp.post("/risk/check")
def check_risk():
    from services.input_validation_service import InputValidationError

    payload = request.get_json(silent=True) or {}
    text = [payload.get(field) for field in ("text", "free_text", "raw_text")]
    source = payload.get("source") or "student_profile"
    try:
        return ok(check_text_risk(text, source=source))
    except InputValidationError as exc:
        return fail(exc.code, exc.message, status=400, details={"field": exc.field})
    except ContentLoadError as exc:
        return fail("content_load_error", str(exc), status=500)


_PROFILE_STAFF = ("researcher", "supervisor", "admin")


def _require_formal_profile_staff(*roles):
    actor = require_role(*roles, allow_legacy_admin=False)
    if (actor.get("showcase_access") or actor.get("showcase_full_access") or actor.get("legacy_auth")
            or actor.get("original_role", actor["role"]) != actor["role"] or actor["role"] not in roles):
        raise AuthError("仅限正式工作人员访问画像复核", status=403, code="forbidden")
    return actor


def _check_profile_access(conn, actor, user_id):
    if not has_staff_record_access(conn, actor, user_id, require_research_consent=True):
        raise AuthError("没有该画像的访问权限", status=403, code="forbidden")


def _profile_page(*, history=False):
    args = request.args
    maximum = 2**63 - 1
    page = bounded_int(args.get("page"), "page", minimum=1, maximum=maximum, default=1)
    if history or "page_size" in args:
        size = bounded_int(args.get("page_size"), "page_size", minimum=1, maximum=100, default=20 if history else 50)
    else:
        size = bounded_int(args.get("limit"), "limit", minimum=1, maximum=200, default=50)
        if "page" not in args:
            offset = bounded_int(args.get("offset"), "offset", minimum=0, maximum=maximum, default=0)
            return offset // size + 1, size, offset
    offset = (page - 1) * size
    if offset > maximum:
        raise InputValidationError("page", "分页偏移量超出范围")
    return page, size, offset


def _profile_view(compact: str) -> bool:
    view = request.args.get("view", "full")
    if view not in ("full", compact):
        raise InputValidationError("view", "画像视图无效")
    return view == compact


@bp.get("/profile-results")
def list_profile_results():
    try:
        actor = _require_formal_profile_staff(*_PROFILE_STAFF)
    except AuthError as exc:
        return jwt_auth_error_response(exc)

    page, limit, offset = _profile_page()
    summary = _profile_view("summary")
    filters, filter_params, has_keyword = build_profile_filter_clauses(request.args, table_alias="p", review_alias="r")
    scope, scope_params = staff_record_scope_clause(actor, "p.user_id", require_research_consent=True)
    where_sql = " AND ".join([scope, *filters])
    params = [*scope_params, *filter_params]

    with connection_scope() as conn:
        # Workbench totals describe the whole authorized scope, never just this page.
        counts = dict(conn.execute(f"""
            SELECT COUNT(*) AS total,
                   COUNT(CASE WHEN p.risk_level = 'high' THEN 1 END) AS high_risk,
                   COUNT(CASE WHEN p.risk_level = 'low' THEN 1 END) AS low_risk,
                   COUNT(CASE WHEN p.risk_level = 'medium' THEN 1 END) AS medium_risk,
                   COUNT(CASE WHEN p.confidence IS NOT NULL AND p.confidence < 0.5 THEN 1 END) AS low_confidence,
                   COUNT(CASE WHEN p.risk_level = 'high' OR p.confidence < 0.5 THEN 1 END) AS risk_or_low,
                   COUNT(CASE WHEN {PROFILE_REVIEW_NEEDED_EXPR} AND NOT {PROFILE_REVIEW_PROCESSED_EXPR} THEN 1 END) AS needs_review
            {PROFILE_LATEST_REVIEW_JOIN_SQL} WHERE {scope}
        """, scope_params).fetchone())
        risk_counts = {"low": counts.pop("low_risk"), "medium": counts.pop("medium_risk"), "high": counts["high_risk"]}
        risk_or_low = counts.pop("risk_or_low")
        total = counts["total"]
        if filters:
            total = conn.execute(
                f"SELECT COUNT(*) AS n {PROFILE_LATEST_REVIEW_JOIN_SQL} WHERE {where_sql}", params,
            ).fetchone()["n"]
        columns = ", ".join(f"p.{field}" for field in _SUMMARY_FIELDS) if summary else "p.*"
        items = rows_to_dicts(conn.execute(
            f"""SELECT {columns}, r.id AS latest_id {PROFILE_LATEST_REVIEW_JOIN_SQL} WHERE {where_sql}
                ORDER BY p.created_at DESC, p.id DESC LIMIT ? OFFSET ?""",
            [*params, limit, offset],
        ).fetchall())
        latest_reviews = _latest_reviews_by_profile(conn, [item.pop("latest_id") for item in items], summary=summary)
        write_audit_log(
            conn, "profile_results_viewed", actor["id"], "student_profile", "list",
            {"has_keyword": has_keyword, "page": page, "page_size": limit, "row_count": len(items)},
        )
    for item in items:
        item["latest_review"] = latest_reviews.get(item["id"])
        if not summary:
            _expand_profile_row(item)
    return ok({
        "risk_counts": risk_counts,
        "items": items, "total": total, "counts": counts, "limit": limit, "offset": offset,
        "high_risk_or_low_confidence_count": risk_or_low, "page": page, "page_size": limit,
        "has_more": offset + len(items) < total,
    })


def _participant_review(review):
    if not review or review["visible_to_student"] != 1:
        return None
    return {key: review[key] for key in (
        "id", "review_status", "review_decision", "created_at", "updated_at", "visible_to_student",
    )}


def _profile_reader():
    """Resolve the request-cached principal and any staff role audit before checkout."""
    actor = get_current_actor(allow_legacy_admin=False)
    if actor is not None and actor["role"] in _PROFILE_STAFF:
        return _require_formal_profile_staff(*_PROFILE_STAFF)
    return None


def _readable_profile(conn, profile_id, staff, *, identity_only=False):
    """A staff identity is authoritative: a denied staff read never retries as the owner."""
    columns = "p.id, p.user_id" if identity_only else "p.*"
    row = conn.execute(f"SELECT {columns} FROM student_profiles p WHERE p.id = ?", (profile_id,)).fetchone()
    if row is None:
        raise AuthError("没有找到对应的学生画像结果", status=404, code="not_found")
    if staff is not None:
        _check_profile_access(conn, staff, row["user_id"])
        return row, staff["id"], True
    return row, require_admin_or_owner(row["user_id"], conn=conn), False


def _workbench_profile(row, latest_review):
    report = json_loads(row["report_json"], {})
    return {
        **{key: row[key] for key in (*_SUMMARY_FIELDS, "boundary_notice", "rules_version", "model_version", "model_type")},
        "dimensions": json_loads(row["dimensions_json"], []),
        "recommended_task_ids": [] if row["risk_level"] == "high" else json_loads(row["recommended_task_ids_json"], []),
        "report_summary": {key: report.get(key) for key in ("summary", "mechanism", "escalation")},
        "latest_review": latest_review,
    }


@bp.get("/profile-results/<profile_id>")
def get_profile_result(profile_id: str):
    try:
        staff = _profile_reader()
    except AuthError as exc:
        return auth_error_response(exc)
    with connection_scope() as conn:
        try:
            row, actor_id, is_staff = _readable_profile(conn, profile_id, staff)
        except ValueError as exc:
            return auth_error_response(exc)
        workbench = _profile_view("workbench") and is_staff
        columns = _REVIEW_SUMMARY if workbench else "r.*"
        reviewer = "LEFT JOIN users u ON u.id = r.reviewer_id" if workbench else ""
        latest_review = row_to_dict(conn.execute(
            f"""SELECT {columns} FROM profile_reviews r {reviewer} WHERE r.profile_id = ?
                ORDER BY r.created_at DESC, r.id DESC LIMIT 1""", (profile_id,),
        ).fetchone())
        write_audit_log(conn, "view_profile", actor_id, "student_profile", profile_id,
                        {"route": "/api/profile-results/<id>"})
        if workbench:
            return ok(_workbench_profile(row, latest_review))

    data = _expand_profile_row(row_to_dict(row))
    if not is_staff:
        visible = _profile_card_view(data["recommended_task_ids"], data["risk_level"])
        data["recommended_task_ids"] = visible
        data["recommended_task_ids_json"] = json_dumps(visible)
        latest_review = _participant_review(latest_review)
    data["latest_review"] = latest_review
    return ok(data)


def _profile_history(conn, sql, profile_id, owner_id):
    """Bound history at the DB, never materialize a full history just to count it."""
    page, size, offset = _profile_page()
    rows = conn.execute(sql + " LIMIT ? OFFSET ?", (profile_id, owner_id, size + 1, offset)).fetchall()
    has_more = len(rows) > size
    # Keep the old shape for small, unpaginated participant histories.
    meta = {}
    if has_more or any(key in request.args for key in ("page", "page_size", "limit", "offset")):
        meta = {"page": page, "page_size": size, "offset": offset, "has_more": has_more}
    return rows[:size], meta


@bp.get("/profile-results/<profile_id>/visuals")
def get_profile_visuals(profile_id: str):
    try:
        staff = _profile_reader()
    except AuthError as exc:
        return auth_error_response(exc)
    with connection_scope() as conn:
        try:
            row, actor_id, is_staff = _readable_profile(conn, profile_id, staff)
        except ValueError as exc:
            return auth_error_response(exc)
        followup_rows, page = _profile_history(
            conn,
            """SELECT round_no, state_score FROM student_profile_followups
               WHERE profile_id = ? AND user_id = ? ORDER BY round_no ASC, created_at ASC, id ASC""",
            profile_id, row["user_id"],
        )
        scores = json_loads(row["scores_json"], {})
        report = json_loads(row["report_json"], {})
        profile_result = {key: row[key] for key in ("profile_code", "cluster_id", "confidence", "pc1", "pc2")}
        prefetch_content_artifacts(conn, ["readfeedback/student_profile_model.json"])
        visuals = build_student_visuals(scores, profile_result, rows_to_dicts(followup_rows))
        visuals["keywords"] = report.get("keywords", [])
        if is_staff:
            write_audit_log(conn, "profile_visuals_viewed", actor_id, "student_profile", profile_id,
                            {"profile_id": profile_id})
    return ok({**visuals, **page})


def _source_summary(row, risks):
    risk = risks.get(row["id"], {})
    return {
        "id": row["id"], "profile_id": row["profile_id"], "created_at": row["created_at"],
        "risk_level": risk.get("risk_level"), "requires_review": risk.get("requires_review", False),
    }


def _followup_summary(row, risks):
    text = row["text"] or ""
    return {
        **_source_summary(row, risks),
        "round_no": row["round_no"], "state_score": row["state_score"],
        "fit_label": normalize_followup_choice("fit", row["fit"]),
        "task_done_label": normalize_followup_choice("task_done", row["task_done"]),
        # Recompute from the fixed lexicon, never forward arbitrary legacy keywords_json.
        "keywords": extract_keywords(text), "has_text": bool(text.strip()), "text_length": len(text),
    }


@bp.get("/profile-results/<profile_id>/followups")
def list_profile_followups(profile_id: str):
    try:
        staff = _profile_reader()
    except AuthError as exc:
        return auth_error_response(exc)
    with connection_scope() as conn:
        try:
            profile, actor_id, is_staff = _readable_profile(conn, profile_id, staff, identity_only=True)
        except ValueError as exc:
            return auth_error_response(exc)
        columns = "f.id, f.profile_id, f.round_no, f.state_score, f.fit, f.task_done, f.text, f.created_at" if is_staff else "f.*"
        rows, page = _profile_history(
            conn,
            f"""SELECT {columns} FROM student_profile_followups f
                WHERE f.profile_id = ? AND f.user_id = ? ORDER BY f.round_no ASC, f.created_at ASC, f.id ASC""",
            profile_id, profile["user_id"],
        )
        if not is_staff:
            return ok({"items": rows_to_dicts(rows), **page})
        risks = fetch_source_risk_map(conn, "profile_followup", [row["id"] for row in rows])
        items = [_followup_summary(row, risks) for row in rows]
        write_audit_log(conn, "profile_followups_viewed", actor_id, "student_profile", profile_id,
                        {"profile_id": profile_id, "row_count": len(items)})
    return ok({"items": items, **page, "boundary_notice": "工作人员视图仅展示随访结构化摘要与固定词表关键词，不直接展示自由文本原文。"})


@bp.post("/profile-results/<profile_id>/followups")
def create_profile_followup(profile_id: str):
    payload = request.get_json(silent=True)
    if not isinstance(payload, dict):
        raise InputValidationError("followup", "追踪反馈格式无效")
    round_no = bounded_int(payload.get("round_no"), "round_no", minimum=0, maximum=2**31 - 1, default=1) or 1
    # The 1–5 exam-pressure response is optional. Missing is not a low score.
    state_score = bounded_int(payload.get("state_score"), "state_score", minimum=1, maximum=5)
    text = bounded_text(payload.get("text"), "text", limit_key="profile_followup_text") or ""
    fit = bounded_text(payload.get("fit"), "fit", limit_key="profile_followup_choice") or ""
    task_done = bounded_text(payload.get("task_done"), "task_done", limit_key="profile_followup_choice") or ""
    timestamp = now_iso()
    followup_id = new_id("followup")

    try:
        get_current_actor(allow_legacy_admin=False)
    except AuthError as exc:
        return auth_error_response(exc)
    with connection_scope() as conn:
        profile = conn.execute("SELECT * FROM student_profiles WHERE id = ?", (profile_id,)).fetchone()
        if profile is None:
            return fail("not_found", "没有找到对应的学生画像结果", status=404)
        try:
            require_admin_or_owner(profile["user_id"], conn=conn)
        except ValueError as exc:
            return auth_error_response(exc)
        if safeguards_enforced():
            try:
                assert_participant_capability(profile["user_id"], "sensitive_text", conn=conn)
            except ParticipantSafeguardError as exc:
                return fail(exc.code, exc.message, status=exc.status, details=exc.details)
        prefetch_content_artifacts(conn, ["risk_keywords.json"])
        profile_item = row_to_dict(profile)
        risk_result = screen_text(conn, profile["user_id"], "student_profile_followup", followup_id,
                                  [text, fit, task_done])
        keywords = extract_keywords(text)
        conn.execute(
            """
            INSERT INTO student_profile_followups (
                id, profile_id, user_id, round_no, fit, task_done,
                state_score, text, keywords_json, created_at, export_allowed
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                followup_id,
                profile_id,
                profile_item.get("user_id"),
                round_no,
                fit,
                task_done,
                state_score,
                text,
                json_dumps(keywords),
                timestamp,
                1,
            ),
        )
        conn.execute(
            """
            INSERT INTO records (
                id, user_id, module_type, source_id, data_json,
                created_at, updated_at, export_allowed
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                new_id("record"),
                profile_item.get("user_id"),
                "profile_followup",
                followup_id,
                json_dumps(
                    {
                        "profile_id": profile_id,
                        "round_no": round_no,
                        "state_score": state_score,
                        "keywords": keywords,
                        "risk_level": risk_result.get("risk_level", "low"),
                        "requires_review": bool(risk_result.get("requires_review")),
                    }
                ),
                timestamp,
                timestamp,
                1,
            ),
        )
        conn.commit()
        row = conn.execute("SELECT * FROM student_profile_followups WHERE id = ?", (followup_id,)).fetchone()
    item = row_to_dict(row)
    item["risk"] = risk_result
    item["boundary_notice"] = risk_result.get("boundary_notice")
    return ok(item, status=201)


def _sandplay_summary(row, risks):
    summary = json_loads(row["summary_json"], {})
    reflection = row["reflection_text"] or ""
    return {
        **_source_summary(row, risks),
        "task_title": normalize_sandplay_task_title(row["task_title"]),
        "symbol_count": summary.get("symbol_count"), "stress_count": summary.get("stress_count"),
        "resource_count": summary.get("resource_count"), "category_counts": summary.get("category_counts", {}),
        "spatial_spread": summary.get("spatial_spread"), "observation": summary.get("observation"),
        "has_reflection": bool(reflection.strip()), "reflection_length": len(reflection),
    }


@bp.get("/profile-results/<profile_id>/sandplay")
def list_profile_sandplay(profile_id: str):
    try:
        staff = _profile_reader()
    except AuthError as exc:
        return auth_error_response(exc)
    with connection_scope() as conn:
        try:
            profile, actor_id, is_staff = _readable_profile(conn, profile_id, staff, identity_only=True)
        except ValueError as exc:
            return auth_error_response(exc)
        columns = "s.id, s.profile_id, s.task_title, s.summary_json, s.reflection_text, s.created_at" if is_staff else "s.*"
        rows, page = _profile_history(
            conn,
            f"""SELECT {columns} FROM student_sandplay_entries s
                WHERE s.profile_id = ? AND s.user_id = ? ORDER BY s.created_at DESC, s.id DESC""",
            profile_id, profile["user_id"],
        )
        if not is_staff:
            items = rows_to_dicts(rows)
            for item in items:
                item["scene"] = json_loads(item.get("scene_json"), {})
                item["summary"] = json_loads(item.get("summary_json"), {})
            return ok({"items": items, **page})
        risks = fetch_source_risk_map(conn, "sandplay_task", [row["id"] for row in rows])
        if rows:
            prefetch_content_artifacts(conn, ["readfeedback/sandplay_tasks.json"])
        items = [_sandplay_summary(row, risks) for row in rows]
        write_audit_log(conn, "profile_sandplay_viewed", actor_id, "student_profile", profile_id,
                        {"profile_id": profile_id, "row_count": len(items)})
    return ok({"items": items, **page, "boundary_notice": "沙盘内容仅作为表达与访谈线索，不用于诊断或潜意识解释；工作人员视图不展示场景坐标明细与反思原文。"})


@bp.post("/profile-results/<profile_id>/sandplay")
def create_profile_sandplay(profile_id: str):
    payload = request.get_json(silent=True) or {}
    scene = payload.get("scene") if isinstance(payload, dict) else None
    if not isinstance(scene, dict):
        return fail("invalid_sandplay_scene", "沙盘场景格式无效", status=400)
    try:
        validate_sandplay_scene(scene)
    except SandplayInputError as exc:
        return fail("invalid_sandplay_scene", str(exc), status=400)

    timestamp = now_iso()
    entry_id = new_id("sandplay")
    summary = summarize_sandplay_scene(scene)
    reflection_text = bounded_text(payload.get("reflection_text"), "reflection_text", limit_key="profile_followup_text") or ""

    try:
        get_current_actor(allow_legacy_admin=False)
    except AuthError as exc:
        return auth_error_response(exc)
    with connection_scope() as conn:
        profile = conn.execute("SELECT * FROM student_profiles WHERE id = ?", (profile_id,)).fetchone()
        if profile is None:
            return fail("not_found", "没有找到对应的学生画像结果", status=404)
        try:
            require_admin_or_owner(profile["user_id"], conn=conn)
        except ValueError as exc:
            return auth_error_response(exc)
        if safeguards_enforced():
            try:
                assert_participant_capability(profile["user_id"], "sensitive_text", conn=conn)
            except ParticipantSafeguardError as exc:
                return fail(exc.code, exc.message, status=exc.status, details=exc.details)
        prefetch_content_artifacts(conn, ["risk_keywords.json"])
        profile_item = row_to_dict(profile)
        report = json_loads(profile_item.get("report_json"), {})
        task_title = bounded_text(payload.get("task_title") or report.get("sandplay_task", {}).get("title") or "沙盘式表达任务", "task_title", limit_key="sandplay_task_title")
        risk_result = screen_text(conn, profile["user_id"], "student_sandplay", entry_id,
                                  [reflection_text, task_title, json_dumps(scene)])
        conn.execute(
            """
            INSERT INTO student_sandplay_entries (
                id, profile_id, user_id, task_title, scene_json,
                reflection_text, summary_json, created_at, export_allowed
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                entry_id,
                profile_id,
                profile_item.get("user_id"),
                task_title,
                json_dumps(scene),
                reflection_text,
                json_dumps(summary),
                timestamp,
                1,
            ),
        )
        conn.execute(
            """
            INSERT INTO records (
                id, user_id, module_type, source_id, data_json,
                created_at, updated_at, export_allowed
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                new_id("record"),
                profile_item.get("user_id"),
                "sandplay_task",
                entry_id,
                json_dumps(
                    {
                        "profile_id": profile_id,
                        "task_title": task_title,
                        "summary": summary,
                        "risk_level": risk_result.get("risk_level", "low"),
                        "requires_review": bool(risk_result.get("requires_review")),
                        "note": "沙盘内容只作为表达线索，不做潜意识解释。",
                    }
                ),
                timestamp,
                timestamp,
                1,
            ),
        )
        conn.commit()
        row = conn.execute("SELECT * FROM student_sandplay_entries WHERE id = ?", (entry_id,)).fetchone()
    item = row_to_dict(row)
    item["scene"] = json_loads(item.get("scene_json"), {})
    item["summary"] = json_loads(item.get("summary_json"), {})
    item["risk"] = risk_result
    item["boundary_notice"] = risk_result.get("boundary_notice")
    return ok(item, status=201)


def _require_review_target(conn, actor, profile_id, *, for_write=False):
    # Serialize on the profile, not on its latest review: there may be no review yet.
    lock = ""
    if for_write:
        if getattr(conn, "provider", "sqlite") == "mysql":
            lock = " FOR UPDATE"
        else:
            conn.execute("BEGIN IMMEDIATE")
    profile = conn.execute("SELECT user_id FROM student_profiles WHERE id = ?" + lock, (profile_id,)).fetchone()
    if profile is None:
        raise AuthError("没有找到对应的学生画像结果", status=404, code="not_found")
    _check_profile_access(conn, actor, profile["user_id"])


@bp.get("/profile-results/<profile_id>/reviews")
def list_profile_reviews(profile_id: str):
    try:
        actor = _require_formal_profile_staff(*_PROFILE_STAFF)
        page, size, offset = _profile_page(history=True)
        with connection_scope() as conn:
            _require_review_target(conn, actor, profile_id)
            total = conn.execute(
                "SELECT COUNT(*) AS n FROM profile_reviews WHERE profile_id = ?", (profile_id,),
            ).fetchone()["n"]
            rows = conn.execute(
                f"""SELECT r.*, {_REVIEW_LABEL}
                   FROM profile_reviews r LEFT JOIN users u ON u.id = r.reviewer_id
                   WHERE r.profile_id = ? ORDER BY r.created_at DESC, r.id DESC LIMIT ? OFFSET ?""",
                (profile_id, size, offset),
            ).fetchall()
            write_audit_log(conn, "profile_reviews_viewed", actor["id"], "student_profile", profile_id,
                            {"profile_id": profile_id, "page": page, "page_size": size, "row_count": len(rows)})
    except AuthError as exc:
        return jwt_auth_error_response(exc)
    return ok({"items": rows_to_dicts(rows), "total": total, "page": page, "page_size": size,
               "has_more": offset + len(rows) < total})


def _review_input(payload):
    if not isinstance(payload, dict):
        raise InputValidationError("body", "复核内容必须是 JSON 对象")
    status = payload.get("review_status", "reviewed")
    if not isinstance(status, str) or status not in PROFILE_REVIEW_STATUSES:
        raise InputValidationError("review_status", "复核状态无效", "invalid_review_status")
    fields = {}
    for name, limit in (("review_decision", 500), ("note", 2000), ("action_summary", 500)):
        value = payload.get(name, "")
        if not isinstance(value, str) or len(value) > limit:
            raise InputValidationError(name, f"{name} 必须是最多 {limit} 个字符的文本")
        fields[name] = value.strip() or None
    if not any(fields.values()):
        raise InputValidationError("body", "请至少填写复核结论、备注或处置摘要", "missing_review_content")
    visible = payload.get("visible_to_student", False)
    if not isinstance(visible, (bool, int)) or visible not in (0, 1):
        raise InputValidationError("visible_to_student", "学生可见标识必须是布尔值或 0、1")
    if "expected_latest_review_id" in payload and not isinstance(payload["expected_latest_review_id"], str):
        raise InputValidationError("expected_latest_review_id", "预期的最新复核标识必须是字符串")
    return {**fields, "review_status": status, "visible_to_student": bool(visible),
            "expected_latest_review_id": payload.get("expected_latest_review_id")}


class _ReviewStateConflict(ValueError):
    def __init__(self, message, code="state_conflict"):
        super().__init__(message)
        self.code = code


def _write_profile_review(conn, actor, profile_id, fields, key):
    actor_id = actor["id"]
    _require_review_target(conn, actor, profile_id, for_write=True)
    review_id = new_id("review")
    reservation = None
    if key is not None:
        endpoint = "POST /api/profile-results/<profile_id>/review"
        digest = canonical_request_hash(
            actor_id=actor_id, endpoint=endpoint, version="v1", payload={"profile_id": profile_id, **fields},
        )
        reservation = reserve_idempotency(
            conn, actor_id=actor_id, endpoint=endpoint, idempotency_key=key, request_hash=digest,
            resource_type="profile_review", resource_id=review_id,
        )
        if not reservation.created:
            # Recheck scope above and read live data: a receipt never restores deleted content.
            row = conn.execute(
                "SELECT r.* FROM profile_reviews r WHERE id = ? AND profile_id = ? AND reviewer_id = ?",
                (reservation.resource_id, profile_id, actor_id),
            ).fetchone()
            if row is None:
                raise _ReviewStateConflict("原复核记录已不可用", "idempotency_state_conflict")
            return row_to_dict(row), 200

    expected = fields["expected_latest_review_id"]
    if expected is not None:
        latest = conn.execute(
            "SELECT id FROM profile_reviews WHERE profile_id = ? ORDER BY created_at DESC, id DESC LIMIT 1",
            (profile_id,),
        ).fetchone()
        if expected != (latest["id"] if latest else ""):
            raise _ReviewStateConflict("复核记录已更新，请刷新后重试")

    timestamp = now_iso()
    conn.execute(
        """INSERT INTO profile_reviews (
               id, profile_id, reviewer_id, review_status, review_decision,
               note, action_summary, visible_to_student, created_at, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
        (review_id, profile_id, actor_id, fields["review_status"], fields["review_decision"],
         fields["note"], fields["action_summary"], int(fields["visible_to_student"]), timestamp, timestamp),
    )
    write_audit_log(
        conn, "review_profile", actor_id, "student_profile", profile_id,
        {"review_id": review_id, "review_status": fields["review_status"],
         "visible_to_student": fields["visible_to_student"], "actor_role": actor["role"]},
    )
    if reservation:
        store_idempotency_response(
            conn, idempotency_record_id=reservation.id, response={"review_id": review_id}, response_status=201,
        )
    row = conn.execute("SELECT r.* FROM profile_reviews r WHERE id = ?", (review_id,)).fetchone()
    return row_to_dict(row), 201


@bp.post("/profile-results/<profile_id>/review")
def create_profile_review(profile_id: str):
    try:
        actor = _require_formal_profile_staff("supervisor", "admin")
        fields = _review_input(request.get_json(silent=True))
        key = request.headers.get("Idempotency-Key")
        if key is not None and (not key.strip() or len(key) > 120):
            raise InputValidationError("Idempotency-Key", "提交标识须为 1 到 120 个字符", "invalid_idempotency_key")
        # Raise conflicts across the context boundary so even a new reservation is rolled back.
        with connection_scope() as conn:
            result, status = _write_profile_review(conn, actor, profile_id, fields, key)
    except AuthError as exc:
        return jwt_auth_error_response(exc)
    except IdempotencyValidationError as exc:
        return fail(exc.code, exc.message, status=400)
    except (IdempotencyConflictError, _ReviewStateConflict) as exc:
        return fail(exc.code, str(exc), status=409)
    return ok(result, status=status)


@bp.get("/model/info")
def model_info():
    try:
        payload = get_model_info_payload()
    except ContentLoadError as exc:
        return fail("content_load_error", str(exc), status=500)
    return ok(payload)
