"""Rule-based feedback endpoints."""

from flask import Blueprint, request
from services.research_access_service import participant_scope_clause

from services.participant_safeguard_service import ParticipantSafeguardError, assert_participant_capability, safeguards_enforced

from database import get_connection, json_dumps, json_loads, load_content_json, new_id, now_iso, row_to_dict
from routes.auth_utils import AuthError, auth_error_response as jwt_auth_error_response, require_role
from routes.utils import auth_error_response, fail, ok, parse_int, require_admin_or_owner, require_user_id
from services.feedback_service import generate_feedback
from services.field_crypto_service import DIARY_TEXT_FIELDS, anonymized_digest, decrypt_diary_fields
from services.card_service import list_cards
from services.risk_review_service import create_risk_review_record, ensure_risk_review_record
from services.risk_service import check_text_risk
from services.safety_scheduler_service import SchedulerError, assert_automation_allowed

bp = Blueprint("feedback", __name__, url_prefix="/api/feedback")

RISK_ORDER = {"low": 0, "medium": 1, "high": 2}


def _highest_risk_level(*levels: str | None) -> str:
    valid_levels = [level for level in levels if level]
    if not valid_levels:
        return "low"
    return max(valid_levels, key=lambda level: RISK_ORDER.get(level, 0))


def _feedback_risk_text(source_payload: dict) -> list[str | None]:
    return [source_payload.get(field) for field in ("scene", "parent_emotion", "child_emotion", *DIARY_TEXT_FIELDS, "text", "free_text")]


def _high_risk_feedback_result(risk_result: dict) -> dict:
    return {
        "tags": [],
        "labels": [],
        "trigger_summary": "本次记录包含需要优先人工关注的安全提示。",
        "pattern_summary": "此时系统不会继续生成普通互动模式反馈或训练卡建议。",
        "supportive_feedback": risk_result["safe_response"],
        "alternative_response": risk_result["boundary_notice"],
        "recommended_card_ids": [],
        "training_recommendation_rules": [],
        "emotion_overview": {
            "primary_emotion": "需要优先关注安全",
            "intensity_level": None,
            "intensity_text": "建议人工关注",
            "scene": "本次记录",
        },
        "risk_level": risk_result["risk_level"],
        "risk": risk_result,
    }


def _matches_diary_training_rule(rule: dict, feedback_result: dict) -> bool:
    condition = rule.get("trigger_condition", {})
    expected_feedback_rule = condition.get("feedback_rule_id")
    expected_risk_level = condition.get("risk_level")
    tags = set(feedback_result.get("tags") or [])
    risk_level = feedback_result.get("risk_level", "low")

    if rule.get("source_type") != "diary":
        return False
    if expected_feedback_rule and expected_feedback_rule not in tags:
        return False
    if expected_risk_level and expected_risk_level != risk_level:
        return False
    expected_scene = condition.get("scene")
    if expected_scene:
        scene = str((feedback_result.get("emotion_overview") or {}).get("scene") or "").strip()
        if str(expected_scene).strip() != scene:
            return False
    return True


def _eligible_training_card_ids() -> set[str]:
    return {
        card["id"]
        for card in list_cards(enabled_only=True)
        if card.get("release_policy", "shared_choice_candidate") == "shared_choice_candidate"
    }


def _normalize_training_rule(rule: dict, eligible_card_ids: set[str]) -> dict | None:
    normalized = dict(rule)
    normalized["recommended_card_ids"] = [
        card_id
        for card_id in dict.fromkeys(rule.get("recommended_card_ids") or [])
        if card_id in eligible_card_ids
    ][:3]
    normalized["card_roles"] = [
        role
        for role in (rule.get("card_roles") or [])
        if role.get("card_id") in normalized["recommended_card_ids"]
    ]
    return normalized if normalized["recommended_card_ids"] else None


def _match_diary_training_rules(feedback_result: dict) -> list[dict]:
    if feedback_result.get("risk_level") == "high":
        return []

    rules_payload = load_content_json("diary_training_map.json")
    eligible_card_ids = _eligible_training_card_ids()
    matched_rules = []
    for rule in rules_payload.get("rules", []):
        if _matches_diary_training_rule(rule, feedback_result):
            normalized = _normalize_training_rule(rule, eligible_card_ids)
            if normalized is not None:
                if (
                    str(rule.get("rule_id") or "").startswith("diary_scene_fallback_")
                    or "反馈规则没有命中时" in str(rule.get("reason") or "")
                ):
                    scene = str((feedback_result.get("emotion_overview") or {}).get("scene") or "").strip()
                    scene_patterns = load_content_json("writing_feedback_lexicon.json").get("scene_pattern_by_scene", {})
                    normalized["reason"] = scene_patterns.get(scene) or scene_patterns.get("其他", "")
                matched_rules.append(normalized)

    return matched_rules[:1]


@bp.post("/generate")
def generate():
    payload = request.get_json(silent=True) or {}
    from services.input_validation_service import InputValidationError, bounded_text
    from services.unified_risk_engine import evaluate_and_persist

    if not isinstance(payload, dict):
        return fail("validation_error", "请求正文必须是JSON对象。", status=400)
    try:
        for field in ("scene", "parent_emotion", "child_emotion", *DIARY_TEXT_FIELDS, "text", "free_text"):
            if field in payload:
                payload[field] = bounded_text(payload[field], field)
    except InputValidationError as exc:
        return fail(exc.code, exc.message, status=400, details={"field": exc.field})
    diary_id = payload.get("diary_id")
    authorized_diary_user_id = None

    with get_connection() as conn:
        source_payload = dict(payload)
        if diary_id:
            diary = conn.execute("SELECT * FROM emotion_diaries WHERE id = ?", (diary_id,)).fetchone()
            if diary is None:
                return fail("not_found", "未找到对应的情绪事件记录", status=404)
            try:
                require_admin_or_owner(diary["user_id"], conn=conn)
            except ValueError as exc:
                return auth_error_response(exc)
            authorized_diary_user_id = str(diary["user_id"])
            source_payload.update(decrypt_diary_fields(diary))

        if authorized_diary_user_id is not None:
            user_id = authorized_diary_user_id
        else:
            try:
                user_id = require_user_id(source_payload)
            except ValueError as exc:
                return fail("validation_error", str(exc), status=400)
        if safeguards_enforced():
            try:
                assert_participant_capability(user_id, "sensitive_text")
            except ParticipantSafeguardError as exc:
                return fail(exc.code, exc.message, status=exc.status, details=exc.details)
        unified = evaluate_and_persist(conn, user_id, {"text": _feedback_risk_text(source_payload)}, source_type="feedback")
        risk_result = check_text_risk(_feedback_risk_text(source_payload), source="feedback", unified_result=unified)
        if authorized_diary_user_id is not None:
            # Diaries are screened when saved; this only covers diaries saved
            # before that and never queues the same diary twice.
            ensure_risk_review_record(conn, user_id, "diary", str(diary_id), risk_result)
        if risk_result["allow_auto_feedback"] is not False:
            # The kill switch pauses ordinary automatic feedback only. Screening,
            # human review and the high-risk safety response keep running.
            try:
                assert_automation_allowed(conn, "automatic_feedback")
            except SchedulerError as exc:
                conn.commit()
                return fail(exc.code, str(exc), status=exc.status)

        if risk_result["allow_auto_feedback"] is False:
            result = _high_risk_feedback_result(risk_result)
        else:
            result = generate_feedback(source_payload)
            result["risk_level"] = _highest_risk_level(result.get("risk_level"), risk_result.get("risk_level"))
            result["risk"] = risk_result
            if risk_result.get("allow_recommended_training_cards") is False:
                result["recommended_card_ids"] = []
                result["training_recommendation_rules"] = []
            else:
                result["training_recommendation_rules"] = _match_diary_training_rules(result)
        feedback_id = new_id("feedback")
        timestamp = now_iso()
        conn.execute(
            """
            INSERT INTO feedback_results (
                id, user_id, diary_id, tags_json, trigger_summary,
                pattern_summary, supportive_feedback, alternative_response,
                recommended_card_ids_json, risk_level, created_at
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                feedback_id,
                user_id,
                diary_id,
                json_dumps(result["tags"]),
                result["trigger_summary"],
                result["pattern_summary"],
                result["supportive_feedback"],
                result["alternative_response"],
                json_dumps(result["recommended_card_ids"]),
                result["risk_level"],
                timestamp,
            ),
        )
        if authorized_diary_user_id is None:
            create_risk_review_record(conn, user_id, "feedback", feedback_id, risk_result)
        conn.commit()

    return ok({"id": feedback_id, "diary_id": diary_id, **result}, status=201)
@bp.get("")
def list_feedback_results_for_staff():
    try:
        actor = require_role("researcher", "supervisor", "admin", allow_legacy_admin=False)
    except AuthError as exc:
        return jwt_auth_error_response(exc)

    risk_filter = str(request.args.get("risk_level") or "").strip()
    limit = max(1, min(parse_int(request.args.get("limit"), 100) or 100, 200))
    scope, scope_params = participant_scope_clause(actor, "f.user_id") if actor["role"] == "researcher" else ("1 = 1", [])
    where_clauses: list[str] = [scope]
    params: list[object] = list(scope_params)
    if risk_filter:
        if risk_filter not in {"low", "medium", "high"}:
            return fail("validation_error", "不支持的风险等级筛选条件。", status=400)
        where_clauses.append("f.risk_level = ?")
        params.append(risk_filter)
    where_sql = f" WHERE {' AND '.join(where_clauses)}" if where_clauses else ""

    with get_connection() as conn:
        counts = dict(conn.execute(f"""
            SELECT COUNT(*) AS total,
                   COUNT(CASE WHEN risk_level = 'high' THEN 1 END) AS high_risk,
                   COUNT(CASE WHEN risk_level = 'medium' THEN 1 END) AS medium_risk,
                   COUNT(CASE WHEN risk_level = 'low' THEN 1 END) AS low_risk
            FROM feedback_results f WHERE {scope}
        """, scope_params).fetchone())
        evaluations = conn.execute(f"""
            SELECT l.evaluation, COUNT(DISTINCT f.id) AS count
            FROM feedback_ledger l JOIN feedback_results f ON f.id = l.source_id AND f.user_id = l.user_id
            WHERE {scope} AND l.source_type = 'instant_feedback' AND l.status = 'active'
            GROUP BY l.evaluation
        """, scope_params).fetchall()
        evaluation_counts = {row["evaluation"]: row["count"] for row in evaluations}
        counts["uncomfortable_count"] = evaluation_counts.get("uncomfortable", 0)
        counts["fit_count"] = evaluation_counts.get("matches", 0)
        counts["evaluated_count"] = conn.execute(f"""
            SELECT COUNT(DISTINCT f.id) AS count FROM feedback_results f
            JOIN feedback_ledger l ON f.id = l.source_id AND f.user_id = l.user_id
            WHERE {scope} AND l.source_type = 'instant_feedback' AND l.status = 'active'
        """, scope_params).fetchone()["count"]
        total_row = conn.execute(
            f"SELECT COUNT(*) AS count FROM feedback_results f{where_sql}",
            tuple(params),
        ).fetchone()
        rows = conn.execute(
            f"""
            SELECT f.id, f.user_id, f.diary_id, f.tags_json, f.trigger_summary,
                   f.pattern_summary, f.supportive_feedback, f.alternative_response,
                   f.recommended_card_ids_json, f.risk_level, f.created_at,
                   u.nickname AS participant_nickname,
                   d.scene AS diary_scene
            FROM feedback_results f
            LEFT JOIN users u ON u.id = f.user_id
            LEFT JOIN emotion_diaries d ON d.id = f.diary_id
            {where_sql}
            ORDER BY f.created_at DESC
            LIMIT ?
            """,
            tuple([*params, limit]),
        ).fetchall()

    items = []
    for row in rows:
        data = row_to_dict(row)
        raw_user_id = str(data.get("user_id") or "")
        tags = json_loads(data.get("tags_json"), [])
        card_ids = json_loads(data.get("recommended_card_ids_json"), [])
        items.append(
            {
                "id": data["id"],
                "anonymous_id": f"anon_{anonymized_digest(raw_user_id)[:10]}" if raw_user_id else "匿名参与者",
                "participant_nickname": data.get("participant_nickname") or "",
                "diary_id": data.get("diary_id") or "",
                "diary_scene": data.get("diary_scene") or "",
                "tags": tags if isinstance(tags, list) else [],
                "trigger_summary": data.get("trigger_summary") or "",
                "pattern_summary": data.get("pattern_summary") or "",
                "supportive_feedback": data.get("supportive_feedback") or "",
                "alternative_response": data.get("alternative_response") or "",
                "recommended_card_ids": card_ids if isinstance(card_ids, list) else [],
                "risk_level": data.get("risk_level") or "low",
                "created_at": data.get("created_at") or "",
            }
        )
    return ok({"items": items, "total": int(total_row["count"]) if total_row else len(items), "counts": counts})
