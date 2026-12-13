"""Evaluate assessment-to-training-card recommendation rules."""

from __future__ import annotations

import math
from contextlib import nullcontext
from functools import cached_property
from copy import deepcopy
from typing import Any

from database import get_connection, json_dumps, json_loads, load_content_json, new_id, now_iso, row_to_dict, write_audit_log
from services.assessment_dimension_guide_service import dimension_thresholds
from services.assessment_profile_service import load_profile_catalog
from services.training_reference_service import (
    recommendation_catalog, visible_card_ids, visible_reasons, visible_rules,
)


EVALUATIONS_FOR_RECOMMENDATION = {"matches", "partly_matches", "does_not_match", "uncomfortable"}
LEGACY_STRATEGY_VERSION = "legacy_rule_order_v1"
ADAPTIVE_STRATEGY_VERSION = "feedback_adaptive_v2"
RECOMMENDATION_STRATEGIES = {LEGACY_STRATEGY_VERSION, ADAPTIVE_STRATEGY_VERSION}


class RecommendationReplayError(ValueError):
    def __init__(self, code: str, message: str, status: int = 400) -> None:
        super().__init__(code)
        self.code, self.message, self.status = code, message, status


def lock_training_owner(conn, user_id: str) -> bool:
    """Serialize a first assignment or receipt even though no child row exists yet."""
    mysql = getattr(conn, "provider", None) == "mysql"
    if not mysql and not conn.in_transaction:
        conn.execute("BEGIN IMMEDIATE")
    lock = " FOR UPDATE" if mysql else ""
    account = conn.execute(f"SELECT status FROM users WHERE id = ?{lock}", (user_id,)).fetchone()
    return account is not None and account["status"] == "active"


def decode_training_scores(raw) -> dict | None:
    """Do not convert unreadable evidence into a new low-risk score."""
    try:
        scores = json_loads(raw) if isinstance(raw, str) else raw
    except (TypeError, ValueError):
        return None
    if not isinstance(scores, dict) or not isinstance(scores.get("dimensions", []), list):
        return None
    for item in scores.get("dimensions", []):
        if not isinstance(item, dict):
            return None
        score = item.get("score")
        if isinstance(score, bool) or (isinstance(score, float) and not math.isfinite(score)):
            return None
    return scores


def training_permitted(risk: dict | None) -> bool:
    """Legacy results may lack a decision; explicit restrictions always win."""
    return risk is None or (
        isinstance(risk, dict)
        and risk.get("risk_level") != "high"
        and risk.get("risk_tier") != "high"
        and not risk.get("needs_confirmation")
        and risk.get("allow_recommended_training_cards", True) is True
    )


class TrainingRankingContext:
    """Request-local inputs, shared by one participant's assessment rows only."""

    def __init__(self, user_id: str, conn=None):
        self.user_id = user_id
        self.conn = conn

    @cached_property
    def automatic_strategy(self) -> str:
        from services.reliability_service import fully_released_for_user

        try:
            with nullcontext(self.conn) if self.conn is not None else get_connection() as conn:
                enabled = fully_released_for_user(conn, "training_feedback_adaptive_ranking", self.user_id)
        except Exception:
            # No reliable release decision: preserve the non-adaptive baseline.
            return LEGACY_STRATEGY_VERSION
        return ADAPTIVE_STRATEGY_VERSION if enabled else LEGACY_STRATEGY_VERSION

    @cached_property
    def feedback(self) -> dict:
        return _load_card_feedback(self.user_id, conn=self.conn)


def evaluate_training_rules(
    worksheet_id: str,
    scores_json: str | dict,
    worksheet: dict | None = None,
    risk_result: dict | None = None,
    user_id: str | None = None,
    strategy_version: str | None = None,
    conn=None,
    profile_models: dict | None = None,
    catalog: dict | None = None,
    ranking: TrainingRankingContext | None = None,
) -> list[dict]:
    """Return assessment training rules whose dimension conditions match scores."""

    if not training_permitted(risk_result):
        return []
    scores = decode_training_scores(scores_json)
    if scores is None or not training_permitted(scores.get("risk")):
        return []

    dim_map = {
        str(item.get("key")): item.get("score")
        for item in scores.get("dimensions", [])
        if isinstance(item, dict) and item.get("key") and isinstance(item.get("score"), (int, float))
    }
    model = _find_profile_model(worksheet_id, worksheet, profile_models)
    matched = []
    for rule in _load_rules():
        condition = rule.get("trigger_condition") or {}
        if not _matches_worksheet(condition, worksheet_id):
            continue
        if _evaluate_condition(condition, dim_map, model, worksheet, worksheet_id):
            matched.append(rule)
    if not matched:
        return []
    matched = visible_rules(matched, recommendation_catalog() if catalog is None else catalog)
    if not user_id:
        return [_with_strategy_metadata(rule, LEGACY_STRATEGY_VERSION, cold_start=True) for rule in matched]
    if not matched:
        return []
    if ranking is None or ranking.user_id != user_id or ranking.conn is not conn:
        ranking = TrainingRankingContext(user_id, conn)
    # Explicit version comparison is separate from the live automatic strategy.
    selected_strategy = strategy_version or ranking.automatic_strategy
    if selected_strategy != ADAPTIVE_STRATEGY_VERSION:
        return [_with_strategy_metadata(rule, LEGACY_STRATEGY_VERSION) for rule in matched]
    return _apply_user_feedback(matched, ranking.feedback)


def flatten_card_ids(rules: list[dict], *, catalog: dict | None = None) -> list[str]:
    if not rules:
        return []
    if catalog is None:
        catalog = recommendation_catalog()
    ids = [
        cid for rule in rules if isinstance(rule, dict)
        for cid in visible_card_ids(rule.get("recommended_card_ids"), catalog)
    ]
    return list(dict.fromkeys(ids))


def _apply_user_feedback(rules: list[dict], feedback: dict) -> list[dict]:
    if not feedback:
        return [_with_strategy_metadata(rule, ADAPTIVE_STRATEGY_VERSION, cold_start=True) for rule in rules]
    adjusted = []
    for rule_index, rule in enumerate(rules):
        cloned = dict(rule)
        card_ids = list(cloned.get("recommended_card_ids") or [])
        scored_cards = []
        for index, card_id in enumerate(card_ids):
            score = 100 - rule_index * 5 - index
            stats = feedback.get(card_id, {})
            score += int(stats.get("helpful", 0)) * 8
            score += int(stats.get("neutral", 0)) * 1
            score -= int(stats.get("not_helpful_yet", 0)) * 10
            score -= int(stats.get("skipped", 0)) * 6
            score += int(stats.get("matches", 0)) * 8
            score += int(stats.get("partly_matches", 0))
            score -= int(stats.get("does_not_match", 0)) * 20
            score -= int(stats.get("uncomfortable", 0)) * 100
            score += min(int(stats.get("completed", 0)), 5)
            scored_cards.append((score, card_id, stats))
        scored_cards.sort(key=lambda item: item[0], reverse=True)
        ranked_ids = [card_id for _score, card_id, _stats in scored_cards]
        cloned["recommended_card_ids"] = ranked_ids
        cloned["recommendation_reason"] = _feedback_reason(scored_cards)
        cloned["recommendation_strategy"] = ADAPTIVE_STRATEGY_VERSION
        cloned["fallback_strategy_version"] = LEGACY_STRATEGY_VERSION
        cloned["cold_start"] = False
        cloned["replacement_card_ids"] = [card_id for index, card_id in enumerate(ranked_ids) if index < len(card_ids) and card_id != card_ids[index]]
        cloned["ranking_explanation"] = [
            {
                "card_id": card_id,
                "rank": index + 1,
                "feedback_applied": any(int(value or 0) for value in stats.values()),
                "participant_controlled": True,
            }
            for index, (_score, card_id, stats) in enumerate(scored_cards)
        ]
        adjusted.append((sum(score for score, _card_id, _stats in scored_cards), cloned))
    adjusted.sort(key=lambda item: item[0], reverse=True)
    return [rule for _score, rule in adjusted]


def _with_strategy_metadata(rule: dict, strategy_version: str, *, cold_start: bool = False) -> dict:
    cloned = dict(rule)
    card_ids = list(cloned.get("recommended_card_ids") or [])
    cloned["recommendation_strategy"] = strategy_version
    cloned["fallback_strategy_version"] = LEGACY_STRATEGY_VERSION
    cloned["cold_start"] = cold_start
    cloned["replacement_card_ids"] = []
    cloned["ranking_explanation"] = [
        {"card_id": card_id, "rank": index + 1, "feedback_applied": False, "participant_controlled": True}
        for index, card_id in enumerate(card_ids)
    ]
    if cold_start:
        cloned["recommendation_reason"] = "当前还没有可用于排序的练习反馈，先按支持性测评规则展示候选训练卡。"
    else:
        cloned.setdefault("recommendation_reason", "当前沿用已验证的规则顺序，未使用参与者反馈调整排序。")
    return cloned


def create_recommendation_snapshot(
    user_id: str,
    *,
    source_result_id: str,
    strategy_version: str,
    rules: list[dict] | None = None,
    source_scores: dict | None = None,
    idempotency_key: str,
    conn=None,
) -> tuple[dict, int]:
    if strategy_version not in RECOMMENDATION_STRATEGIES:
        raise RecommendationReplayError("invalid_recommendation_strategy", "推荐回放参数无效。")
    idempotency_key = str(idempotency_key or "").strip()
    if not idempotency_key or len(idempotency_key) > 120:
        raise RecommendationReplayError("invalid_idempotency_key", "推荐回放参数无效。")
    with nullcontext(conn) if conn is not None else get_connection() as conn:
        if not lock_training_owner(conn, user_id):
            raise RecommendationReplayError("forbidden", "账号暂不可用", 403)
        lock = " FOR UPDATE" if getattr(conn, "provider", None) == "mysql" else ""
        source = conn.execute(
            f"SELECT worksheet_id, scores_json FROM assessment_results WHERE id = ? AND user_id = ?{lock}",
            (source_result_id, user_id),
        ).fetchone()
        if source is None:
            raise RecommendationReplayError("not_found", "没有找到可回放的测评结果。", 404)
        scores = decode_training_scores(source["scores_json"])
        if scores is None:
            raise RecommendationReplayError("validation_error", "测评结果不可用于推荐回放。")
        permitted = training_permitted(scores.get("risk"))
        if source_scores is not None:
            permitted = permitted and training_permitted(source_scores.get("risk"))
        existing = conn.execute(
            f"SELECT * FROM recommendation_snapshots WHERE user_id = ? AND idempotency_key = ?{lock}",
            (user_id, idempotency_key),
        ).fetchone()
        if existing and (existing["source_result_id"] != source_result_id or existing["strategy_version"] != strategy_version):
            raise RecommendationReplayError("idempotency_conflict", "推荐回放参数无效或幂等键冲突。", 409)
        catalog = recommendation_catalog() if permitted else {}
        if existing:
            return _public_snapshot(row_to_dict(existing), catalog=catalog, already_recorded=True), 200

        if rules is None and catalog:
            worksheet_id = source["worksheet_id"]
            rules = evaluate_training_rules(
                worksheet_id, scores, worksheet=_find_worksheet_in_content(worksheet_id), user_id=user_id,
                strategy_version=strategy_version, conn=conn, catalog=catalog,
            )
        rules = visible_rules(rules or [], catalog)
        card_ids = flatten_card_ids(rules, catalog=catalog)
        reasons = [
            {
                "recommendation_reason": rule.get("recommendation_reason"),
                "ranking_explanation": rule.get("ranking_explanation") or [],
                "replacement_card_ids": rule.get("replacement_card_ids") or [],
            }
            for rule in rules
        ]
        snapshot_id = new_id("recommendation-snapshot")
        timestamp = now_iso()
        previous_strategy = LEGACY_STRATEGY_VERSION if strategy_version == ADAPTIVE_STRATEGY_VERSION else None
        conn.execute(
            """
            INSERT INTO recommendation_snapshots (
                id, user_id, source_result_id, strategy_version, previous_strategy_version,
                recommended_card_ids_json, reasons_json, status, idempotency_key, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, 'active', ?, ?)
            """,
            (
                snapshot_id,
                user_id,
                source_result_id,
                strategy_version,
                previous_strategy,
                json_dumps(card_ids),
                json_dumps(reasons),
                idempotency_key,
                timestamp,
            ),
        )
        write_audit_log(
            conn,
            "recommendation_strategy_replayed",
            user_id,
            "recommendation_snapshot",
            snapshot_id,
            {"strategy_version": strategy_version, "source_result_id": source_result_id, "card_count": len(card_ids)},
        )
        item = row_to_dict(conn.execute("SELECT * FROM recommendation_snapshots WHERE id = ?", (snapshot_id,)).fetchone())
        conn.commit()
    return _public_snapshot(item, catalog=catalog), 201


def get_recommendation_snapshot(user_id: str, snapshot_id: str) -> dict | None:
    with get_connection() as conn:
        row = conn.execute(
            """SELECT s.*, r.scores_json AS source_scores_json
               FROM recommendation_snapshots s
               JOIN assessment_results r ON r.id = s.source_result_id AND r.user_id = s.user_id
               WHERE s.id = ? AND s.user_id = ?""",
            (snapshot_id, user_id),
        ).fetchone()
    if not row:
        return None
    scores = decode_training_scores(row["source_scores_json"])
    permitted = scores is not None and training_permitted(scores.get("risk"))
    return _public_snapshot(row_to_dict(row), catalog=recommendation_catalog() if permitted else {})


def _receipt_list(value) -> list:
    try:
        items = json_loads(value, [])
    except (TypeError, ValueError):
        return []
    return items if isinstance(items, list) else []


def _public_snapshot(item: dict, *, catalog: dict, already_recorded: bool = False) -> dict:
    ids = visible_card_ids(_receipt_list(item.get("recommended_card_ids_json")), catalog) if catalog else []
    result = {
        "id": item.get("id"),
        "user_id": item.get("user_id"),
        "source_result_id": item.get("source_result_id"),
        "strategy_version": item.get("strategy_version"),
        "previous_strategy_version": item.get("previous_strategy_version"),
        "recommended_card_ids": ids,
        "reasons": visible_reasons(_receipt_list(item.get("reasons_json")), ids) if ids else [],
        "status": item.get("status"),
        "created_at": item.get("created_at"),
        "rollback_available": item.get("strategy_version") != LEGACY_STRATEGY_VERSION,
        "boundary_notice": "推荐回放只解释候选训练卡排序，不用于诊断、疗效判断或自动替代人工共同决定。",
    }
    if already_recorded:
        result["already_recorded"] = True
    return result


def _feedback_reason(scored_cards: list[tuple[float, str, dict]]) -> str:
    helpful = [card_id for _score, card_id, stats in scored_cards if int(stats.get("helpful", 0)) > 0]
    not_helpful = [
        card_id
        for _score, card_id, stats in scored_cards
        if int(stats.get("not_helpful_yet", 0)) > 0
        or int(stats.get("skipped", 0)) > 0
        or int(stats.get("does_not_match", 0)) > 0
        or int(stats.get("uncomfortable", 0)) > 0
    ]
    if helpful:
        return "已结合你之前标记为有帮助的训练卡，优先保留更容易执行的小练习。"
    if not_helpful:
        return "已结合你之前暂时没有帮助或跳过的训练反馈，降低相似训练卡的优先级。"
    return "已结合近期训练完成情况做轻量排序。"


def _load_card_feedback(user_id: str, conn=None) -> dict[str, dict[str, int]]:
    with nullcontext(conn) if conn is not None else get_connection() as conn:
        rows = conn.execute(
            """
            SELECT card_id, completed, helpfulness_rating, skip_reason
            FROM checkins
            WHERE user_id = ?
            ORDER BY created_at DESC, id DESC
            LIMIT 50
            """,
            (user_id,),
        ).fetchall()
        ledger_rows = conn.execute(
            """
            SELECT source_id AS card_id, evaluation
            FROM feedback_ledger
            WHERE user_id = ? AND source_type = 'training_recommendation' AND status = 'active'
              AND COALESCE(participant_status, '') != 'withdrawn' AND withdrawn_at IS NULL
            ORDER BY created_at DESC, id DESC
            LIMIT 50
            """,
            (user_id,),
        ).fetchall()
    feedback: dict[str, dict[str, int]] = {}
    for row in rows:
        card_id = row["card_id"]
        if not card_id:
            continue
        stats = feedback.setdefault(card_id, {"completed": 0, "helpful": 0, "neutral": 0, "not_helpful_yet": 0, "skipped": 0, "matches": 0, "partly_matches": 0, "does_not_match": 0, "uncomfortable": 0})
        if row["completed"]:
            stats["completed"] += 1
        helpfulness = row["helpfulness_rating"]
        if helpfulness in stats:
            stats[helpfulness] += 1
        if row["skip_reason"]:
            stats["skipped"] += 1
    for row in ledger_rows:
        card_id = row["card_id"]
        evaluation = row["evaluation"]
        if not card_id or evaluation not in EVALUATIONS_FOR_RECOMMENDATION:
            continue
        stats = feedback.setdefault(card_id, {"completed": 0, "helpful": 0, "neutral": 0, "not_helpful_yet": 0, "skipped": 0, "matches": 0, "partly_matches": 0, "does_not_match": 0, "uncomfortable": 0})
        stats[evaluation] += 1
    return feedback


def _load_rules() -> list[dict]:
    try:
        payload = load_content_json("assessment_training_map.json")
    except FileNotFoundError:
        return []
    return [rule for rule in payload.get("rules", []) if isinstance(rule, dict)]


def _matches_worksheet(condition: dict, worksheet_id: str) -> bool:
    return condition.get("worksheet_id") == worksheet_id or condition.get("scale_id") == worksheet_id


def _evaluate_condition(
    condition: dict,
    dim_map: dict[str, float],
    model: dict | None,
    worksheet: dict | None,
    worksheet_id: str,
) -> bool:
    dimension = condition.get("dimension")
    level = condition.get("level")
    if not dimension:
        return True
    score = dim_map.get(str(dimension))
    if score is None:
        return False
    # Explicit cut-offs (for example a published band) take precedence over derived thresholds.
    at_least = condition.get("score_at_least")
    below = condition.get("score_below")
    if at_least is not None or below is not None:
        if at_least is not None and float(score) < float(at_least):
            return False
        if below is not None and float(score) >= float(below):
            return False
        return True
    threshold = _get_threshold(str(dimension), model, worksheet, worksheet_id)
    if not threshold:
        return False
    return _check_level(str(level or ""), float(score), threshold)


def _check_level(level: str, score: float, threshold: dict[str, float]) -> bool:
    support_below = threshold["support_below"]
    high_above = threshold["high_above"]
    if level == "needs_support":
        return score < support_below
    if level == "high":
        return score > high_above
    if level == "low":
        return score < support_below
    if level == "high_or_needs_support":
        return score < support_below or score > high_above
    return True


def _get_threshold(dimension: str, model: dict | None, worksheet: dict | None, worksheet_id: str) -> dict[str, float] | None:
    model_threshold = _threshold_from_model(dimension, model)
    if model_threshold:
        return model_threshold
    return _threshold_from_worksheet(dimension, worksheet, worksheet_id)


def _threshold_from_model(dimension: str, model: dict | None) -> dict[str, float] | None:
    if not model:
        return None
    for feature in model.get("features", []):
        if not isinstance(feature, dict):
            continue
        feature_id = str(feature.get("feature_id") or "")
        label = str(feature.get("label") or "")
        if dimension not in {feature_id, label}:
            continue
        mean = feature.get("mean")
        std = feature.get("std") or 1
        if isinstance(mean, (int, float)):
            return {"support_below": float(mean) - 0.5 * float(std), "high_above": float(mean) + 0.5 * float(std)}
    return None


def _threshold_from_worksheet(dimension: str, worksheet: dict | None, worksheet_id: str) -> dict[str, float] | None:
    if not worksheet:
        worksheet = _find_worksheet_in_content(worksheet_id=worksheet_id)
    if not worksheet:
        return {"support_below": 3.5, "high_above": 4.5}
    # Same bands as the result page: dimension norms first, else the scale midpoint ± 10% of the range.
    shared = dimension_thresholds(worksheet, dimension, worksheet_id=worksheet_id)
    if not shared:
        return {"support_below": 3.5, "high_above": 4.5}
    return {"support_below": shared["support_below"], "high_above": shared["high_above"]}


def _find_worksheet_in_content(worksheet_id: str) -> dict | None:
    try:
        worksheets = load_content_json("assessment_worksheets.json").get("worksheets", [])
    except FileNotFoundError:
        return None
    for worksheet in worksheets:
        if not worksheet_id or worksheet.get("id") == worksheet_id:
            return worksheet
    return None


def _find_profile_model(worksheet_id: str, worksheet: dict | None = None, profile_models: dict | None = None) -> dict | None:
    model_id = (worksheet or {}).get("profile_model_id")
    payloads = (load_profile_catalog() if profile_models is None else profile_models).values()
    candidates: list[dict[str, Any]] = []
    for payload in payloads:
        if worksheet_id not in {payload.get("worksheet_id"), payload.get("scale_id")}:
            continue
        if model_id and model_id in {payload.get("model_id"), payload.get("group_id")}:
            return deepcopy(payload)
        if payload.get("worksheet_id") == worksheet_id:
            candidates.append(payload)
    if not candidates:
        return None
    return deepcopy(sorted(candidates, key=lambda item: int(item.get("n_cases") or 0), reverse=True)[0])
