"""Personalized training plan endpoints built from assessments and profile clusters."""

from datetime import date, timedelta
import re

from flask import Blueprint, request

from database import (
    get_connection, load_content_json, prefetch_content_artifacts, write_audit_log,
    json_dumps,
    new_id, now_iso,
    row_to_dict, rows_to_dicts,
)
from routes.auth_utils import AuthError, auth_error_response, require_login, resolve_actor_user_id
from routes.utils import fail, ok
from services.assessment_profile_service import guarded_training_cluster, load_profile_catalog
from services.training_reference_service import recommendation_catalog, visible_card_ids
from services.participant_safeguard_service import (
    ParticipantSafeguardError,
    assert_participant_capability,
    safeguards_enforced,
)
from services.risk_review_service import screen_text
from services.unified_risk_engine import get_user_safety_state
from services.training_recommendation_service import (
    ADAPTIVE_STRATEGY_VERSION,
    LEGACY_STRATEGY_VERSION,
    RECOMMENDATION_STRATEGIES,
    RecommendationReplayError,
    TrainingRankingContext,
    create_recommendation_snapshot,
    decode_training_scores,
    lock_training_owner,
    evaluate_training_rules,
    flatten_card_ids,
    get_recommendation_snapshot,
    training_permitted,
)
from services.training_schedule_service import assignment_schedule, current_local_day, decode_assignment, parse_day


bp = Blueprint("training_plan", __name__, url_prefix="/api/training-plan")
ASSIGNMENT_MODULE_TYPE = "training_plan_assignment"
ASSIGNMENT_SOURCE_ID = "current"
ASSIGNMENT_PHASES = {"start", "practice", "consolidate"}
ASSIGNMENT_CADENCES = {"daily", "every_other_day", "three_per_week", "weekly", "as_needed"}
ASSIGNMENT_FOCUS_CAPABILITIES = {"body", "thought", "flexibility", "repair"}
ASSIGNMENT_STATUSES = {"active", "paused", "completed"}
DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
RECOMMENDATION_COOLDOWN_DAYS = 7


def _worksheet_map() -> dict[str, dict]:
    payload = load_content_json("assessment_worksheets.json")
    return {item.get("id"): item for item in payload.get("worksheets", []) if item.get("id")}


def _card_map() -> dict[str, dict]:
    return recommendation_catalog()


def _compact_cards(card_ids: list[str], cards_by_id: dict[str, dict]) -> list[dict]:
    cards = []
    for card_id in card_ids[:3]:
        card = cards_by_id.get(card_id)
        cards.append(
            {
                "id": card_id,
                "title": card.get("title", card_id) if card else card_id,
                "type": card.get("type") if card else None,
                "duration_minutes": card.get("duration_minutes") if card else None,
                "mechanism_code": card.get("mechanism_code") if card else None,
                "safety_level": card.get("safety_level") if card else None,
                "release_policy": card.get("release_policy") if card else None,
                **(
                    {
                        "is_clinical_preview": True,
                        "preview_banner": card.get("preview_banner") or "",
                    }
                    if card and card.get("is_clinical_preview") is True
                    else {}
                ),
            }
        )
    return cards


def _worksheet_ref(row: dict, worksheet: dict) -> dict:
    worksheet_id = row.get("worksheet_id")
    worksheet_title = row.get("worksheet_title") or worksheet.get("display_title") or worksheet_id
    return {
        "id": worksheet_id,
        "title": worksheet_title,
    }


def _recent_checkin_state(user_id: str, conn=None) -> dict:
    if conn is None:
        with get_connection() as owned_conn:
            return _recent_checkin_state(user_id, owned_conn)
    has_checkin = conn.execute(
        "SELECT 1 FROM checkins WHERE user_id = ? LIMIT 1", (user_id,)
    ).fetchone() is not None
    completed_rows = conn.execute(
        """
        SELECT card_id, MAX(created_at) AS latest_completed_at
        FROM checkins
        WHERE user_id = ? AND completed = 1 AND card_id IS NOT NULL
        GROUP BY card_id
        ORDER BY latest_completed_at DESC
        """,
        (user_id,),
    ).fetchall()
    completed_items = rows_to_dicts(completed_rows)
    completed = [row.get("card_id") for row in completed_items if row.get("card_id")]
    return {
        "has_recent_checkin": has_checkin,
        "last_completed_card_ids": list(dict.fromkeys(completed))[:5],
        "completed_card_ids": list(dict.fromkeys(completed)),
        "completed_at_by_card": {
            row["card_id"]: row.get("latest_completed_at")
            for row in completed_items
            if row.get("card_id")
        },
        "latest_completed_at": completed_items[0]["latest_completed_at"] if completed_items else None,
    }


def _deprioritize_recent_cards(
    plan_items: list[dict],
    completed_at_by_card: dict[str, str | None],
    *,
    today: date | None = None,
    cooldown_days: int = RECOMMENDATION_COOLDOWN_DAYS,
) -> list[dict]:
    """Keep repeat practice possible while moving recently completed cards behind fresh options."""

    current_day = today or current_local_day()
    cooldown_start = current_day - timedelta(days=cooldown_days)
    recent = {
        card_id
        for card_id, completed_at in completed_at_by_card.items()
        if (parse_day(completed_at) or date.min) >= cooldown_start
    }
    if not recent:
        return plan_items
    fresh_items = []
    repeat_only_items = []
    for item in plan_items:
        original_ids = item.get("card_ids", [])
        card_ids = [card_id for card_id in original_ids if card_id not in recent] + [
            card_id for card_id in original_ids if card_id in recent
        ]
        cards_by_id = {card.get("id"): card for card in item.get("cards", [])}
        cards = [
            {**cards_by_id[card_id], "recently_completed": card_id in recent}
            for card_id in card_ids
            if card_id in cards_by_id
        ]
        # Keep the displayed rank aligned with the final order, not the pre-cooldown order.
        explanations = {entry["card_id"]: entry for entry in item.get("ranking_explanation", [])}
        normalized = {
            **item,
            "ranking_explanation": [
                {**explanations[cid], "rank": rank}
                for rank, cid in enumerate(card_ids, 1) if cid in explanations
            ],
            "card_ids": card_ids,
            "cards": cards,
            "has_fresh_card": any(card_id not in recent for card_id in card_ids),
            "repeat_note": "近期练过的卡已后移；需要巩固时仍可再次练习。" if any(card_id in recent for card_id in card_ids) else None,
        }
        (fresh_items if normalized["has_fresh_card"] else repeat_only_items).append(normalized)
    return fresh_items + repeat_only_items


def _recent_completed_card_ids(completed_at_by_card: dict[str, str | None], *, today: date | None = None) -> list[str]:
    current_day = today or current_local_day()
    cooldown_start = current_day - timedelta(days=RECOMMENDATION_COOLDOWN_DAYS)
    return [
        card_id
        for card_id, completed_at in completed_at_by_card.items()
        if (parse_day(completed_at) or date.min) >= cooldown_start
    ]


def _latest_assignment(user_id: str, conn=None) -> dict | None:
    if conn is None:
        with get_connection() as owned_conn:
            return _latest_assignment(user_id, owned_conn)
    row = conn.execute(
        """
        SELECT id, user_id, data_json, created_at, updated_at
        FROM records
        WHERE user_id = ? AND module_type = ? AND source_id = ?
        ORDER BY updated_at DESC, id DESC
        LIMIT 1
        """,
        (user_id, ASSIGNMENT_MODULE_TYPE, ASSIGNMENT_SOURCE_ID),
    ).fetchone()
    if row is None:
        return None
    item = row_to_dict(row)
    data = decode_assignment(item.pop("data_json", None))
    return {**data, **item} if data else None


def _normalize_assignment(payload: object) -> tuple[dict | None, tuple[str, str] | None]:
    if not isinstance(payload, dict):
        return None, ("validation_error", "请求正文必须是 JSON 对象。")
    fields = ("phase", "cadence", "focus_capability", "status", "start_date", "goal_text")
    if any(key in payload and not isinstance(payload[key], str) for key in fields):
        return None, ("validation_error", "练习节奏和目标字段必须是文字。")
    phase = str(payload.get("phase") or "").strip()
    cadence = str(payload.get("cadence") or "").strip()
    focus_capability = str(payload.get("focus_capability", "")).strip()
    status = str(payload.get("status") or "active").strip()
    start_date = str(payload.get("start_date") or "").strip()
    goal_text = str(payload.get("goal_text") or "").strip()
    if phase not in ASSIGNMENT_PHASES:
        return None, ("invalid_training_phase", "训练阶段不在允许范围内")
    if cadence not in ASSIGNMENT_CADENCES:
        return None, ("invalid_training_cadence", "练习频率不在允许范围内")
    if focus_capability and focus_capability not in ASSIGNMENT_FOCUS_CAPABILITIES:
        return None, ("invalid_focus_capability", "关注能力方向不在允许范围内")
    if status not in ASSIGNMENT_STATUSES:
        return None, ("invalid_training_status", "训练计划状态不在允许范围内")
    if not DATE_RE.fullmatch(start_date) or parse_day(start_date) is None:
        return None, ("invalid_start_date", "开始日期必须是有效的 YYYY-MM-DD 日期")
    if len(goal_text) > 200:
        return None, ("training_goal_too_long", "训练目标不能超过 200 字")
    return {
        "phase": phase,
        "cadence": cadence,
        "focus_capability": focus_capability,
        "status": status,
        "start_date": start_date,
        "goal_text": goal_text,
        "agreement_status": "self_selected",
        "boundary_notice": "练习节奏由用户自行设置，研究者共同确认前不代表正式干预安排。",
    }, None


def _load_profile_models() -> dict[str, dict]:
    return load_profile_catalog()


def _profile_inputs(conn, user_id: str, eligible: list[tuple[dict, dict]], models: dict) -> dict:
    """Batch only eligible profile inputs; keep private answers out of the response rows."""
    ids = [
        row["id"] for row, _ in eligible
        if row.get("profile_model_id") in models and row.get("profile_cluster_id") not in (None, "")
    ]
    if not ids:
        return {}
    placeholders = ", ".join("?" for _ in ids)
    rows = conn.execute(
        f"SELECT id, answers_json FROM assessment_results WHERE user_id = ? AND id IN ({placeholders})",
        (user_id, *ids),
    ).fetchall()
    return {row["id"]: row["answers_json"] for row in rows}


def _cluster_plan_item(row: dict, worksheet: dict, cards_by_id: dict[str, dict], models: dict[str, dict]) -> dict | None:
    model_id = row.get("profile_model_id")
    cluster_id = row.get("profile_cluster_id")
    if model_id in (None, "") or cluster_id in (None, ""):
        return None
    model = models.get(str(model_id))
    if not model:
        return None
    cluster = guarded_training_cluster(row, worksheet, model)
    if not cluster:
        return None
    card_ids = visible_card_ids(cluster.get("recommended_card_ids"), cards_by_id)
    if not card_ids:
        return None
    worksheet_ref = _worksheet_ref(row, worksheet)
    cluster_name = cluster.get("profile_name")
    reason = cluster.get("card_reason") or f"根据最近一次“{worksheet_ref['title']}”的阶段性画像，优先推荐这些小练习。"
    return {
        "source_type": "profile_cluster",
        "source_result_id": row.get("id"),
        "source_worksheet": worksheet_ref,
        "source_worksheet_id": worksheet_ref["id"],
        "source_worksheet_title": worksheet_ref["title"],
        "source_dimension": None,
        "source_profile_name": cluster_name,
        "cluster_id": cluster.get("cluster_id"),
        "cluster_name": cluster_name,
        "card_ids": card_ids[:3],
        "cards": _compact_cards(card_ids, cards_by_id),
        "reason": reason,
        "recommendation_reason": reason,
        "recommendation_strategy": "profile_cluster_v1",
        "fallback_strategy_version": "profile_cluster_v1",
        "cold_start": False,
        "replacement_card_ids": [],
        "ranking_explanation": [
            {"card_id": card_id, "rank": index + 1, "feedback_applied": False, "participant_controlled": True}
            for index, card_id in enumerate(card_ids[:3])
        ],
        "next_step": "先选一张最容易完成的训练卡，做完后简单打卡。",
        "evidence_summary": f"来源于最近一次支持性测评的阶段性画像：{cluster_name or '未命名画像'}。",
        "boundary_notice": "画像推荐只表示当前更接近某类练习线索，不代表固定类型或诊断。",
    }


def _assessment_plan_items(
    row: dict, worksheet: dict, cards_by_id: dict[str, dict], user_id: str,
    conn, profile_models: dict, *, scores: dict, ranking: TrainingRankingContext,
) -> list[dict]:
    rules = evaluate_training_rules(
        str(row.get("worksheet_id")), scores, worksheet=worksheet, user_id=user_id,
        conn=conn, profile_models=profile_models, catalog=cards_by_id, ranking=ranking,
    )
    items = []
    for rule in rules:
        card_ids = flatten_card_ids([rule], catalog=cards_by_id)
        if not card_ids:
            continue
        trigger_dimension = (rule.get("trigger_condition") or {}).get("dimension")
        worksheet_ref = _worksheet_ref(row, worksheet)
        reason = rule.get("reason") or f"根据最近一次“{worksheet_ref['title']}”的支持性测评结果生成。"
        items.append(
            {
                "source_type": "assessment_dimension",
                "source_result_id": row.get("id"),
                "source_worksheet": worksheet_ref,
                "source_worksheet_id": worksheet_ref["id"],
                "source_worksheet_title": worksheet_ref["title"],
                "source_dimension": trigger_dimension,
                "source_profile_name": None,
                "dimension": trigger_dimension,
                "card_ids": card_ids[:3],
                "cards": _compact_cards(card_ids, cards_by_id),
                "reason": reason,
                "recommendation_reason": rule.get("recommendation_reason") or reason,
                "recommendation_strategy": rule.get("recommendation_strategy") or LEGACY_STRATEGY_VERSION,
                "fallback_strategy_version": rule.get("fallback_strategy_version") or LEGACY_STRATEGY_VERSION,
                "cold_start": bool(rule.get("cold_start")),
                "replacement_card_ids": rule.get("replacement_card_ids") or [],
                "ranking_explanation": rule.get("ranking_explanation") or [],
                "next_step": rule.get("today_suggestion") or "先完成一个 1 到 5 分钟的小练习，再记录一点感受。",
                "evidence_summary": f"来源于“{worksheet_ref['title']}”的维度线索：{trigger_dimension or '整体结果'}。",
                "boundary_notice": rule.get("boundary_notice")
                or "训练推荐只用于自我练习参考，不构成诊断或治疗建议。",
            }
        )
    return items


def _dedupe_plan_items(items: list[dict], limit: int = 8) -> list[dict]:
    seen = set()
    deduped = []
    for item in items:
        key = (
            item.get("source_result_id"),
            item.get("source_type"),
            item.get("dimension"),
            item.get("cluster_id"),
            tuple(item.get("card_ids", [])),
        )
        if key in seen:
            continue
        seen.add(key)
        deduped.append(item)
        if len(deduped) >= limit:
            break
    return deduped


@bp.get("")
def get_training_plan():
    try:
        user_id = resolve_actor_user_id(request.args.get("user_id"))
    except AuthError as exc:
        return auth_error_response(exc)

    plan_items: list[dict] = []
    high_risk_active = False
    with get_connection() as conn:
        prefetch_content_artifacts(
            conn,
            (
                "assessment_worksheets.json",
                "training_cards.json",
                "assessment_training_map.json",
                "assessment_dimension_guides.json",
            ),
        )
        worksheets = _worksheet_map()
        cards_by_id = _card_map()
        profile_models = _load_profile_models()
        safety_state = get_user_safety_state(user_id, conn=conn)
        high_risk_active = str(safety_state.get("risk_tier") or "") == "high"
        rows = conn.execute(
            """
            SELECT id, user_id, worksheet_id, worksheet_title, scores_json, total_score,
                   profile_model_id, profile_cluster_id, profile_confidence, created_at
            FROM assessment_results
            WHERE user_id = ?
            ORDER BY created_at DESC
            LIMIT 8
            """,
            (user_id,),
        ).fetchall()
        results = rows_to_dicts(rows)
        checkin_state = _recent_checkin_state(user_id, conn)
        latest_assignment = _latest_assignment(user_id, conn)

        restricted = high_risk_active
        unreadable = False
        eligible = []
        if not high_risk_active:
            for row in results:
                scores = decode_training_scores(row.get("scores_json"))
                if scores is None:
                    unreadable = True
                    row["scores_json"] = "{}"
                    continue
                if not training_permitted(scores.get("risk")):
                    restricted = True
                    continue
                eligible.append((row, scores))
            ranking = TrainingRankingContext(user_id, conn)
            answers = _profile_inputs(conn, user_id, eligible, profile_models)
            for row, scores in eligible:
                worksheet = worksheets.get(row.get("worksheet_id"), {})
                plan_items.extend(_assessment_plan_items(
                    row, worksheet, cards_by_id, user_id, conn, profile_models, scores=scores, ranking=ranking,
                ))
                if row["id"] not in answers:
                    continue
                cluster_item = _cluster_plan_item(
                    {**row, "answers_json": answers[row["id"]]}, worksheet, cards_by_id, profile_models,
                )
                if cluster_item:
                    plan_items.append(cluster_item)

    plan_items = [] if high_risk_active else _deprioritize_recent_cards(_dedupe_plan_items(plan_items), checkin_state["completed_at_by_card"])
    empty_state = None
    if high_risk_active:
        empty_state = {
            "title": "先关注当下安全",
            "description": "当前处于安全优先状态，暂不推荐普通训练卡。可以先查看安全支持与求助入口。",
            "url": "/pages/emergency-guide/index",
        }
    elif not results:
        empty_state = {
            "title": "先完成一次测一测",
            "description": "完成支持性测评后，这里会按结果推荐更合适的小练习。",
            "url": "/pages/assessment/index",
        }
    elif not plan_items and restricted:
        empty_state = {
            "title": "先关注当下安全",
            "description": "本次暂不推荐普通训练卡。可以先查看安全支持与求助入口。",
            "url": "/pages/emergency-guide/index",
        }
    elif not plan_items and unreadable:
        empty_state = {
            "title": "暂时无法读取测评结果",
            "description": "当前结果无法核对，暂不生成练习建议。请稍后再试。",
            "url": "/pages/assessment/index",
        }
    elif not plan_items:
        empty_state = {
            "title": "暂时没有匹配到训练推荐",
            "description": "可以先从训练中心选择一张容易完成的训练卡，后续测评记录更多后再生成推荐。",
            "url": "/pages/training/index",
        }
    assignment = assignment_schedule(latest_assignment, checkin_state["latest_completed_at"])
    today_plan_items = [] if high_risk_active else (plan_items[:2] if assignment and assignment.get("is_due_today") else [])
    return ok(
        {
            "user_id": user_id,
            "high_risk_active": high_risk_active,
            "has_assessment": bool(results),
            "has_recent_checkin": checkin_state["has_recent_checkin"],
            "last_completed_card_ids": checkin_state["last_completed_card_ids"],
            "completed_card_ids": checkin_state["completed_card_ids"],
            "recently_completed_card_ids": _recent_completed_card_ids(checkin_state["completed_at_by_card"]),
            "assignment": assignment,
            "latest_result": row_to_dict(results[0]) if results else None,
            "plan_items": plan_items,
            "today_plan_items": today_plan_items,
            "recommendation_strategy": next(
                (item.get("recommendation_strategy") for item in plan_items if item.get("recommendation_strategy")),
                LEGACY_STRATEGY_VERSION,
            ),
            "fallback_strategy_version": LEGACY_STRATEGY_VERSION,
            "recommendation_controls": {
                "feedback_can_change_order": True,
                "participant_can_correct_or_withdraw_feedback": True,
                "legacy_strategy_replay_available": True,
                "global_rollback_flag": "training_feedback_adaptive_ranking",
            },
            "empty_state": empty_state,
            "next_action": empty_state,
            "boundary_notice": "个性化训练计划只用于阶段性练习建议，不构成诊断、筛查或治疗方案。",
        }
    )


@bp.post("/recommendations/replay")
def replay_training_recommendation():
    payload = request.get_json(silent=True)
    if not isinstance(payload, dict):
        return fail("validation_error", "请求正文必须是 JSON 对象。", status=400)
    try:
        actor = require_login(allow_legacy_admin=False)
        if actor.get("role") not in {"parent", "student"}:
            raise AuthError("当前接口只供参与者本人回放自己的推荐。", status=403)
        user_id = str(actor["id"])
    except AuthError as exc:
        return auth_error_response(exc)

    source_result_id = str(payload.get("source_result_id") or "").strip()
    strategy_version = str(payload.get("strategy_version") or ADAPTIVE_STRATEGY_VERSION).strip()
    idempotency_key = str(request.headers.get("Idempotency-Key") or payload.get("idempotency_key") or "").strip()
    if not source_result_id or strategy_version not in RECOMMENDATION_STRATEGIES:
        return fail("validation_error", "请提供自己的测评结果和允许的推荐策略版本。", status=400)
    try:
        snapshot, status = create_recommendation_snapshot(
            user_id, source_result_id=source_result_id, strategy_version=strategy_version,
            idempotency_key=idempotency_key,
        )
    except RecommendationReplayError as exc:
        if exc.status == 404:
            # A missing source and another participant's source have the same public response.
            return fail("not_found", "没有找到可回放的测评结果。", status=404)
        return fail(exc.code, exc.message, status=exc.status)
    return ok(snapshot, status=status)


@bp.get("/recommendation-snapshots/<snapshot_id>")
def get_training_recommendation_snapshot(snapshot_id: str):
    try:
        actor = require_login(allow_legacy_admin=False)
        if actor.get("role") not in {"parent", "student"}:
            raise AuthError("当前接口只供参与者本人查看自己的推荐回放。", status=403)
    except AuthError as exc:
        return auth_error_response(exc)
    item = get_recommendation_snapshot(str(actor["id"]), snapshot_id)
    if item is None:
        return fail("not_found", "没有找到推荐回放记录。", status=404)
    return ok(item)


@bp.post("/assignment")
def save_training_plan_assignment():
    payload = request.get_json(silent=True)
    try:
        user_id = resolve_actor_user_id(payload=payload if isinstance(payload, dict) else {})
    except AuthError as exc:
        return auth_error_response(exc)
    if safeguards_enforced():
        try:
            assert_participant_capability(user_id, "sensitive_text")
        except ParticipantSafeguardError as exc:
            return fail(exc.code, exc.message, status=exc.status, details=exc.details)

    assignment, error = _normalize_assignment(payload)
    if error:
        return fail(error[0], error[1], status=400)

    with get_connection() as conn:
        if not lock_training_owner(conn, user_id):
            return fail("forbidden", "账号暂不可用", status=403)
        lock = " FOR UPDATE" if getattr(conn, "provider", None) == "mysql" else ""
        timestamp = now_iso()
        existing = conn.execute(
            f"""
            SELECT id FROM records
            WHERE user_id = ? AND module_type = ? AND source_id = ?
            ORDER BY updated_at DESC, id DESC
            LIMIT 1{lock}
            """,
            (user_id, ASSIGNMENT_MODULE_TYPE, ASSIGNMENT_SOURCE_ID),
        ).fetchone()
        if existing:
            record_id = existing["id"]
            conn.execute(
                "UPDATE records SET data_json = ?, updated_at = ?, export_allowed = 0 WHERE id = ?",
                (json_dumps(assignment), timestamp, record_id),
            )
        else:
            record_id = new_id("record")
            conn.execute(
                """
                INSERT INTO records (
                    id, user_id, module_type, source_id, data_json,
                    created_at, updated_at, export_allowed
                ) VALUES (?, ?, ?, ?, ?, ?, ?, 0)
                """,
                (
                    record_id,
                    user_id,
                    ASSIGNMENT_MODULE_TYPE,
                    ASSIGNMENT_SOURCE_ID,
                    json_dumps(assignment),
                    timestamp,
                    timestamp,
                ),
            )
        risk_result = screen_text(
            conn, user_id, "training_plan_assignment", record_id, assignment["goal_text"], repeatable_source=True,
        )
        write_audit_log(
            conn,
            action="training_plan_assignment_saved",
            actor_id=user_id,
            target_type=ASSIGNMENT_MODULE_TYPE,
            target_id=record_id,
            metadata={
                "phase": assignment["phase"],
                "cadence": assignment["cadence"],
                "status": assignment["status"],
                "has_goal_text": bool(assignment["goal_text"]),
            },
        )
        latest_completed_at = conn.execute(
            "SELECT MAX(created_at) AS latest FROM checkins WHERE user_id = ? AND completed = 1",
            (user_id,),
        ).fetchone()["latest"]
        conn.commit()

    response_data = {
        "id": record_id,
        "user_id": user_id,
        **(assignment_schedule(assignment, latest_completed_at) or assignment),
        "updated_at": timestamp,
        "risk_level": risk_result["risk_level"],
    }
    if risk_result.get("risk_level") == "high":
        response_data["safe_response"] = risk_result.get("safe_response")
    return ok(response_data)
