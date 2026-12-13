"""Rule-based feedback endpoints."""

import re
from datetime import date

from flask import Blueprint, request
from services.research_access_service import has_staff_record_access, staff_record_scope_clause

from services.participant_safeguard_service import ParticipantSafeguardError, assert_participant_capability, safeguards_enforced

from database import get_connection, json_dumps, json_loads, load_content_json, new_id, now_iso, row_to_dict, write_audit_log
from routes.auth_utils import AuthError, auth_error_response as jwt_auth_error_response, get_current_actor, require_role, resolve_actor_user_id
from routes.utils import auth_error_response, fail, ok, parse_int, require_admin_or_owner
from services.feedback_service import generate_feedback
from services.field_crypto_service import DIARY_TEXT_FIELDS, anonymized_digest, decrypt_diary_fields
from services.training_recommendation_service import training_permitted
from services.training_reference_service import recommendation_catalog, visible_rules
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
    return set(recommendation_catalog())


def _match_diary_training_rules(feedback_result: dict, *, catalog: dict | None = None) -> list[dict]:
    if not training_permitted(feedback_result) or not training_permitted(feedback_result.get("risk")):
        return []

    rules = load_content_json("diary_training_map.json").get("rules", [])
    eligible = _eligible_training_card_ids() if catalog is None else catalog
    for rule in visible_rules(rules, eligible, limit=3):
        if not _matches_diary_training_rule(rule, feedback_result):
            continue
        if (
            str(rule.get("rule_id") or "").startswith("diary_scene_fallback_")
            or "反馈规则没有命中时" in str(rule.get("reason") or "")
        ):
            scene = str((feedback_result.get("emotion_overview") or {}).get("scene") or "").strip()
            patterns = load_content_json("writing_feedback_lexicon.json").get("scene_pattern_by_scene", {})
            rule["reason"] = patterns.get(scene) or patterns.get("其他", "")
        return [rule]
    return []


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

    # Resolve the signed actor before opening the business transaction. The owner
    # check below uses the request cache and the same connection for scope checks.
    try:
        if diary_id:
            current_actor = get_current_actor(allow_legacy_admin=False)
        else:
            user_id = resolve_actor_user_id(payload=payload, allow_dev_fallback=True)
    except AuthError as exc:
        return jwt_auth_error_response(exc)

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
            # Self-service is independent of research participation. Cross-user
            # generation also needs formal staff scope before any decryption.
            if current_actor is not None and str(current_actor.get("id")) != authorized_diary_user_id:
                if not has_staff_record_access(
                    conn, current_actor, authorized_diary_user_id, require_research_consent=True
                ):
                    write_audit_log(
                        conn, "participant_object_scope_denied", str(current_actor["id"]),
                        "participant_scope", "hidden",
                        {"path": request.path, "reason": "research_consent_withdrawn_or_scope_denied"},
                    )
                    conn.commit()
                    return fail("not_found", "未找到对应的情绪事件记录", status=404)
            source_payload.update(decrypt_diary_fields(diary))

        if authorized_diary_user_id is not None:
            user_id = authorized_diary_user_id
        if safeguards_enforced():
            try:
                assert_participant_capability(user_id, "sensitive_text", conn=conn)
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
            catalog = recommendation_catalog() if training_permitted(risk_result) else {}
            result = generate_feedback(source_payload, catalog=catalog)
            result["risk_level"] = _highest_risk_level(result.get("risk_level"), risk_result.get("risk_level"))
            result["risk"] = risk_result
            if not training_permitted(result) or not catalog:
                result["recommended_card_ids"] = []
                result["training_recommendation_rules"] = []
            else:
                result["training_recommendation_rules"] = _match_diary_training_rules(result, catalog=catalog)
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


# One stable winner per feedback, including when several active rows share a timestamp.
_LEDGER_JOIN = """
    LEFT JOIN feedback_ledger l ON l.id = (
        SELECT latest.id FROM feedback_ledger latest
        WHERE latest.source_type = 'instant_feedback' AND latest.source_id = f.id
          AND latest.user_id = f.user_id AND latest.status = 'active'
          AND COALESCE(latest.participant_status, '') != 'withdrawn'
        ORDER BY latest.created_at DESC, latest.id DESC LIMIT 1
    )
"""
_DIARY_JOIN = "LEFT JOIN emotion_diaries d ON d.id = f.diary_id AND d.user_id = f.user_id"
_PENDING_REVIEW = "l.evaluation = 'uncomfortable' AND l.review_status = 'pending_review'"
_EVALUATIONS = {"matches", "partly_matches", "does_not_match", "uncomfortable", "pending_review", "fit", "none"}
_SEARCH_FIELDS = (
    "u.nickname", "d.scene", "f.trigger_summary", "f.pattern_summary",
    "f.supportive_feedback", "f.alternative_response", "f.tags_json",
)


def _anonymous_id(user_id: str) -> str:
    return f"anon_{anonymized_digest(user_id)[:10]}" if user_id else "匿名参与者"


def _keyword_filter(conn, keyword: str, base_scope: str, base_params: list[str]) -> tuple[str, list[str]]:
    # INSTR treats '%' and '_' literally and works on both SQLite and MySQL.
    matches = [f"INSTR(LOWER(COALESCE({field}, '')), LOWER(?)) > 0" for field in _SEARCH_FIELDS]
    params = [keyword] * len(matches)
    needle = keyword.lower()
    if needle == "anon_":
        return "1 = 1", []
    # The displayed pseudonym is a salted digest, not users.anonymous_id.
    # Only compute it for identifiers in the authorized feedback population.
    if re.fullmatch(r"anon_[0-9a-f]{1,10}", needle):
        candidates = conn.execute(
            f"SELECT DISTINCT f.user_id FROM feedback_results f WHERE {base_scope}", base_params
        ).fetchall()
        ids = [row["user_id"] for row in candidates if needle in _anonymous_id(row["user_id"])]
        if ids:
            matches.append(f"f.user_id IN ({', '.join('?' for _ in ids)})")
            params.extend(ids)
    return "(" + " OR ".join(matches) + ")", params


def _diary_excerpt(value: str | None) -> str:
    if not value:
        return ""
    from services.research_text_export_service import mask_identifiers

    # Mask before slicing, so a contact straddling the cutoff cannot leak.
    text = decrypt_diary_fields({"event_description": value})["event_description"]
    text = re.sub(r"(?<!\d)(?:\+?86[ -]?)?1[3-9]\d[ -]?\d{4}[ -]?\d{4}(?!\d)", "[手机号已去标识]", text)
    return mask_identifiers(text)[0][:120]


def _feedback_list_item(row) -> dict:
    item = row_to_dict(row)
    item["anonymous_id"] = _anonymous_id(str(item.pop("user_id") or ""))
    for field in ("tags", "recommended_card_ids"):
        values = json_loads(item.pop(f"{field}_json"), [])
        item[field] = values if isinstance(values, list) else []
    for field in (
        "participant_nickname", "diary_id", "diary_scene", "trigger_summary", "pattern_summary",
        "supportive_feedback", "alternative_response", "created_at",
    ):
        item[field] = item[field] or ""
    item["risk_level"] = item["risk_level"] or "low"
    item["diary_excerpt"] = _diary_excerpt(item.pop("event_description"))
    return item


@bp.get("")
def list_feedback_results_for_staff():
    try:
        actor = require_role("researcher", "supervisor", "admin", allow_legacy_admin=False)
    except AuthError as exc:
        return jwt_auth_error_response(exc)

    args = request.args
    page = max(1, parse_int(args.get("page"), 1))
    legacy_limit = "page_size" not in args and "limit" in args
    page_size = max(1, min(parse_int(args.get("limit" if legacy_limit else "page_size"), 20), 200 if legacy_limit else 100))
    offset = (page - 1) * page_size
    if offset > 2**63 - 1:
        return fail("validation_error", "页码超出范围。", status=400)
    risk = args.get("risk_level", "").strip()
    scene = args.get("scene", "").strip()
    diary_id = args.get("diary_id", "").strip()
    if len(diary_id) > 120:
        return fail("validation_error", "情绪记录编号不能超过 120 字。", status=400, details={"field": "diary_id"})
    evaluation = args.get("evaluation", "").strip()
    keyword = args.get("q", "").strip()
    date_from = args.get("date_from", "").strip()
    date_to = args.get("date_to", "").strip()
    if risk and risk not in RISK_ORDER:
        return fail("validation_error", "不支持的风险等级筛选条件。", status=400)
    if evaluation and evaluation not in _EVALUATIONS:
        return fail("validation_error", "不支持的评价筛选条件。", status=400)
    if len(keyword) > 60:
        return fail("validation_error", "关键词不能超过 60 字。", status=400)
    for field, value in (("date_from", date_from), ("date_to", date_to)):
        try:
            if value and date.fromisoformat(value).isoformat() != value:
                raise ValueError
        except ValueError:
            return fail("validation_error", f"{field} 必须是有效的 YYYY-MM-DD 日期。", status=400)
    if date_from and date_to and date_from > date_to:
        return fail("validation_error", "开始日期不能晚于结束日期。", status=400)

    base_scope, base_params = staff_record_scope_clause(actor, "f.user_id", require_research_consent=True)
    where = [base_scope]
    params = list(base_params)
    for condition, value in (
        ("f.risk_level = ?", risk), ("d.scene = ?", scene), ("f.diary_id = ?", diary_id),
        ("SUBSTR(f.created_at, 1, 10) >= ?", date_from), ("SUBSTR(f.created_at, 1, 10) <= ?", date_to),
    ):
        if value:
            where.append(condition)
            params.append(value)
    if evaluation == "none":
        where.append("l.id IS NULL")
    elif evaluation == "pending_review":
        where.append(_PENDING_REVIEW)
    elif evaluation == "fit":
        where.append("l.evaluation IN ('matches', 'partly_matches')")
    elif evaluation:
        where.append("l.evaluation = ?")
        params.append(evaluation)

    with get_connection() as conn:
        counts = dict(conn.execute(f"""
            SELECT COUNT(*) AS total,
                   COUNT(CASE WHEN f.risk_level = 'high' THEN 1 END) AS high_risk,
                   COUNT(CASE WHEN f.risk_level = 'medium' THEN 1 END) AS medium_risk,
                   COUNT(CASE WHEN f.risk_level = 'low' THEN 1 END) AS low_risk,
                   COUNT(CASE WHEN l.evaluation = 'uncomfortable' THEN 1 END) AS uncomfortable_count,
                   COUNT(CASE WHEN l.evaluation = 'matches' THEN 1 END) AS fit_count,
                   COUNT(l.id) AS evaluated_count,
                   COUNT(CASE WHEN {_PENDING_REVIEW} THEN 1 END) AS pending_review_count
            FROM feedback_results f {_LEDGER_JOIN} WHERE {base_scope}
        """, base_params).fetchone())
        pending_review_count = counts.pop("pending_review_count")
        scenes = conn.execute(f"""
            SELECT DISTINCT d.scene FROM feedback_results f {_DIARY_JOIN}
            WHERE {base_scope} AND TRIM(d.scene) <> '' ORDER BY d.scene
        """, base_params).fetchall()
        if keyword:
            condition, values = _keyword_filter(conn, keyword, base_scope, base_params)
            where.append(condition)
            params.extend(values)
        filtered = f"""
            FROM feedback_results f JOIN users u ON u.id = f.user_id
            {_DIARY_JOIN} {_LEDGER_JOIN} WHERE {' AND '.join(where)}
        """
        total = counts["total"] if len(where) == 1 else conn.execute(
            f"SELECT COUNT(*) AS total {filtered}", params
        ).fetchone()["total"]
        rows = conn.execute(f"""
            SELECT f.id, f.user_id, f.diary_id, f.tags_json, f.trigger_summary,
                   f.pattern_summary, f.supportive_feedback, f.alternative_response,
                   f.recommended_card_ids_json, f.risk_level, f.created_at,
                   u.nickname AS participant_nickname, d.scene AS diary_scene, d.event_description,
                   l.evaluation, l.id AS evaluation_entry_id, l.reason_code AS evaluation_reason_code,
                   l.review_status AS evaluation_review_status, l.created_at AS evaluation_created_at
            {filtered} ORDER BY f.created_at DESC, f.id DESC LIMIT ? OFFSET ?
        """, [*params, page_size, offset]).fetchall()
        items = [_feedback_list_item(row) for row in rows]
        write_audit_log(
            conn, "feedback_results_viewed", str(actor["id"]), "feedback_results", "list",
            {
                "page": page, "page_size": page_size, "row_count": len(items),
                "has_keyword": bool(keyword), "has_diary_filter": bool(diary_id),
            },
        )
        conn.commit()
    return ok({
        "items": items, "total": total, "counts": counts, "pending_review_count": pending_review_count,
        "page": page, "page_size": page_size, "has_more": offset + len(items) < total,
        "available_scenes": [row["scene"] for row in scenes],
    })
