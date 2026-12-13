"""Student profile and risk-check endpoints."""

from datetime import datetime, timedelta, timezone

from flask import Blueprint, current_app, request

from database import connection_scope, ensure_user, get_connection, json_dumps, json_loads, new_id, now_iso, row_to_dict, rows_to_dicts, write_audit_log
from services.content_loader import ContentLoadError
from services.research_access_service import participant_scope_clause
from services.field_crypto_service import anonymized_digest
from services.idempotency_service import IdempotencyValidationError, canonical_request_hash
from services.input_validation_service import InputValidationError, bounded_int, bounded_text
from services.training_reference_service import recommendation_catalog, visible_card_ids
from services.participant_safeguard_service import ParticipantSafeguardError, assert_participant_capability, safeguards_enforced
from services.psychological_content_governance_service import (
    build_assessment_snapshot,
    payload_hash,
    production_legacy_profile_allowed,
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
    parse_bool,
    parse_int,
    require_admin_or_owner,
    require_user_id,
    resolve_user_id_for_query,
)
from routes.auth_utils import AuthError, auth_error_response as jwt_auth_error_response, require_role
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


def _latest_reviews_by_profile(conn, profile_ids: list[str]) -> dict[str, dict]:
    if not profile_ids:
        return {}
    placeholders = ",".join("?" for _ in profile_ids)
    rows = conn.execute(
        f"""
        SELECT * FROM profile_reviews
        WHERE profile_id IN ({placeholders})
        ORDER BY created_at DESC, id DESC
        """,
        profile_ids,
    ).fetchall()
    latest: dict[str, dict] = {}
    for row in rows:
        item = row_to_dict(row)
        profile_id = item.get("profile_id")
        if profile_id and profile_id not in latest:
            latest[profile_id] = item
    return latest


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
            content_snapshot_json, content_snapshot_hash, worksheet_payload_hash,
            worksheet_version, interpretation_version, client_submission_id, request_hash, created_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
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


@bp.get("/profile-results")
def list_profile_results():
    try:
        actor = require_role("researcher", "supervisor", "admin", allow_legacy_admin=False)
    except AuthError as exc:
        return jwt_auth_error_response(exc)

    user_id = request.args.get("user_id")
    limit = max(1, min(parse_int(request.args.get("limit"), 50) or 50, 200))
    offset = max(0, parse_int(request.args.get("offset"), 0) or 0)
    round_number = parse_int(request.args.get("round"))

    scope, scope_params = participant_scope_clause(actor, "p.user_id") if actor["role"] == "researcher" else ("1 = 1", [])
    where_clauses = [scope]
    params: list = list(scope_params)
    if user_id:
        where_clauses.append("user_id = ?")
        params.append(user_id)
    if round_number is not None:
        where_clauses.append("round = ?")
        params.append(round_number)

    where_sql = f"WHERE {' AND '.join(where_clauses)}" if where_clauses else ""
    with get_connection() as conn:
        counts = dict(conn.execute(f"""
            SELECT COUNT(*) AS total,
                   COUNT(CASE WHEN p.risk_level = 'high' THEN 1 END) AS high_risk,
                   COUNT(CASE WHEN p.confidence < 0.5 THEN 1 END) AS low_confidence,
                   COUNT(CASE WHEN (p.requires_review = 1 OR p.risk_level = 'high' OR p.confidence < 0.5)
                     AND COALESCE((SELECT r.review_status FROM profile_reviews r WHERE r.profile_id = p.id
                                   ORDER BY r.created_at DESC, r.id DESC LIMIT 1), 'pending') NOT IN ('reviewed', 'closed')
                     THEN 1 END) AS needs_review
            FROM student_profiles p WHERE {scope}
        """, scope_params).fetchone())
        total = conn.execute(f"SELECT COUNT(*) AS count FROM student_profiles p {where_sql}", params).fetchone()["count"]
        rows = conn.execute(
            f"""
            SELECT p.* FROM student_profiles p
            {where_sql}
            ORDER BY created_at DESC, id DESC
            LIMIT ? OFFSET ?
            """,
            [*params, limit, offset],
        ).fetchall()
        items = rows_to_dicts(rows)
        latest_reviews = _latest_reviews_by_profile(conn, [item["id"] for item in items])

    for item in items:
        item["latest_review"] = latest_reviews.get(item["id"])
        _expand_profile_row(item)
    return ok({"items": items, "total": total, "counts": counts, "limit": limit, "offset": offset})


@bp.get("/profile-results/<profile_id>")
def get_profile_result(profile_id: str):
    with get_connection() as conn:
        row = conn.execute("SELECT * FROM student_profiles WHERE id = ?", (profile_id,)).fetchone()
        if row is None:
            return fail("not_found", "没有找到对应的学生画像结果", status=404)
        try:
            actor_id = require_admin_or_owner(row["user_id"])
        except ValueError as exc:
            return auth_error_response(exc)
        latest_review = conn.execute(
            """
            SELECT * FROM profile_reviews
            WHERE profile_id = ?
            ORDER BY created_at DESC
            LIMIT 1
            """,
            (profile_id,),
        ).fetchone()
        write_audit_log(
            conn,
            "view_profile",
            actor_id,
            "student_profile",
            profile_id,
            {"route": "/api/profile-results/<id>"},
        )
        conn.commit()
    data = row_to_dict(row)
    _expand_profile_row(data)
    if actor_id == data["user_id"]:
        visible = _profile_card_view(data["recommended_task_ids"], data["risk_level"])
        data["recommended_task_ids"] = visible
        data["recommended_task_ids_json"] = json_dumps(visible)
    data["latest_review"] = row_to_dict(latest_review)
    return ok(data)


@bp.get("/profile-results/<profile_id>/visuals")
def get_profile_visuals(profile_id: str):
    with get_connection() as conn:
        row = conn.execute("SELECT * FROM student_profiles WHERE id = ?", (profile_id,)).fetchone()
        if row is None:
            return fail("not_found", "没有找到对应的学生画像结果", status=404)
        try:
            require_admin_or_owner(row["user_id"])
        except ValueError as exc:
            return auth_error_response(exc)
        followup_rows = conn.execute(
            """
            SELECT * FROM student_profile_followups
            WHERE profile_id = ?
            ORDER BY round_no ASC, created_at ASC
            """,
            (profile_id,),
        ).fetchall()
    item = row_to_dict(row)
    scores = json_loads(item.get("scores_json"), {})
    report = json_loads(item.get("report_json"), {})
    profile_result = {
        "profile_code": item.get("profile_code"),
        "cluster_id": item.get("cluster_id"),
        "confidence": item.get("confidence"),
        "pc1": item.get("pc1"),
        "pc2": item.get("pc2"),
    }
    visuals = build_student_visuals(scores, profile_result, rows_to_dicts(followup_rows))
    visuals["keywords"] = report.get("keywords", [])
    return ok(visuals)


@bp.get("/profile-results/<profile_id>/followups")
def list_profile_followups(profile_id: str):
    with get_connection() as conn:
        profile = conn.execute("SELECT id, user_id FROM student_profiles WHERE id = ?", (profile_id,)).fetchone()
        if profile is None:
            return fail("not_found", "没有找到对应的学生画像结果", status=404)
        try:
            require_admin_or_owner(profile["user_id"])
        except ValueError as exc:
            return auth_error_response(exc)
        rows = conn.execute(
            """
            SELECT * FROM student_profile_followups
            WHERE profile_id = ?
            ORDER BY round_no ASC, created_at ASC
            """,
            (profile_id,),
        ).fetchall()
    return ok({"items": rows_to_dicts(rows)})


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

    with get_connection() as conn:
        profile = conn.execute("SELECT * FROM student_profiles WHERE id = ?", (profile_id,)).fetchone()
        if profile is None:
            return fail("not_found", "没有找到对应的学生画像结果", status=404)
        try:
            require_admin_or_owner(profile["user_id"])
        except ValueError as exc:
            return auth_error_response(exc)
        if safeguards_enforced():
            try:
                assert_participant_capability(profile["user_id"], "sensitive_text")
            except ParticipantSafeguardError as exc:
                return fail(exc.code, exc.message, status=exc.status, details=exc.details)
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


@bp.get("/profile-results/<profile_id>/sandplay")
def list_profile_sandplay(profile_id: str):
    with get_connection() as conn:
        profile = conn.execute("SELECT id, user_id FROM student_profiles WHERE id = ?", (profile_id,)).fetchone()
        if profile is None:
            return fail("not_found", "没有找到对应的学生画像结果", status=404)
        try:
            require_admin_or_owner(profile["user_id"])
        except ValueError as exc:
            return auth_error_response(exc)
        rows = conn.execute(
            """
            SELECT * FROM student_sandplay_entries
            WHERE profile_id = ?
            ORDER BY created_at DESC
            """,
            (profile_id,),
        ).fetchall()
    items = rows_to_dicts(rows)
    for item in items:
        item["scene"] = json_loads(item.get("scene_json"), {})
        item["summary"] = json_loads(item.get("summary_json"), {})
    return ok({"items": items})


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

    with get_connection() as conn:
        profile = conn.execute("SELECT * FROM student_profiles WHERE id = ?", (profile_id,)).fetchone()
        if profile is None:
            return fail("not_found", "没有找到对应的学生画像结果", status=404)
        try:
            require_admin_or_owner(profile["user_id"])
        except ValueError as exc:
            return auth_error_response(exc)
        if safeguards_enforced():
            try:
                assert_participant_capability(profile["user_id"], "sensitive_text")
            except ParticipantSafeguardError as exc:
                return fail(exc.code, exc.message, status=exc.status, details=exc.details)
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


@bp.get("/profile-results/<profile_id>/reviews")
def list_profile_reviews(profile_id: str):
    try:
        require_role("researcher", "supervisor", "admin", allow_legacy_admin=False)
    except AuthError as exc:
        return jwt_auth_error_response(exc)

    with get_connection() as conn:
        profile = conn.execute("SELECT id FROM student_profiles WHERE id = ?", (profile_id,)).fetchone()
        if profile is None:
            return fail("not_found", "没有找到对应的学生画像结果", status=404)
        rows = conn.execute(
            """
            SELECT * FROM profile_reviews
            WHERE profile_id = ?
            ORDER BY created_at DESC
            """,
            (profile_id,),
        ).fetchall()
    return ok({"items": rows_to_dicts(rows)})


@bp.post("/profile-results/<profile_id>/review")
def create_profile_review(profile_id: str):
    try:
        actor = require_role("supervisor", "admin", allow_legacy_admin=False)
    except AuthError as exc:
        return jwt_auth_error_response(exc)
    actor_id = str(actor["id"])

    payload = request.get_json(silent=True) or {}
    review_status = str(payload.get("review_status") or "reviewed").strip()
    review_decision = str(payload.get("review_decision") or "").strip()
    note = str(payload.get("note") or "").strip()
    action_summary = str(payload.get("action_summary") or "").strip()

    allowed_statuses = {"pending", "in_progress", "reviewed", "escalated", "closed"}
    if review_status not in allowed_statuses:
        return fail("invalid_review_status", "复核状态无效", status=400)
    if not any([review_decision, note, action_summary]):
        return fail("missing_review_content", "请至少填写复核结论、备注或处置摘要", status=400)

    timestamp = now_iso()
    review_id = new_id("review")
    visible_to_student = 1 if parse_bool(payload.get("visible_to_student"), False) else 0

    with get_connection() as conn:
        profile = conn.execute("SELECT id FROM student_profiles WHERE id = ?", (profile_id,)).fetchone()
        if profile is None:
            return fail("not_found", "没有找到对应的学生画像结果", status=404)
        conn.execute(
            """
            INSERT INTO profile_reviews (
                id, profile_id, reviewer_id, review_status, review_decision,
                note, action_summary, visible_to_student, created_at, updated_at
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                review_id,
                profile_id,
                actor_id,
                review_status,
                review_decision or None,
                note or None,
                action_summary or None,
                visible_to_student,
                timestamp,
                timestamp,
            ),
        )
        write_audit_log(
            conn,
            "review_profile",
            actor_id,
            "student_profile",
            profile_id,
            {
                "review_id": review_id,
                "review_status": review_status,
                "review_decision": review_decision,
                "visible_to_student": bool(visible_to_student),
            },
        )
        conn.commit()
        row = conn.execute("SELECT * FROM profile_reviews WHERE id = ?", (review_id,)).fetchone()

    return ok(row_to_dict(row), status=201)


@bp.get("/model/info")
def model_info():
    try:
        payload = get_model_info_payload()
    except ContentLoadError as exc:
        return fail("content_load_error", str(exc), status=500)
    return ok(payload)
