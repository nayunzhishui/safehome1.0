"""Governed offline affect/network benchmarks using synthetic data by default."""

from __future__ import annotations

import hashlib
import json
from collections import Counter, defaultdict
from itertools import combinations
from math import fsum

from flask import current_app

from config import PROJECT_ROOT
from database import get_connection, json_dumps, json_loads, new_id, now_iso, row_to_dict, rows_to_dicts, write_audit_log
from services.affect_model_benchmark_service import (
    compare_affect_candidates,
    synthetic_case_partition,
)
from services.synthetic_affect_fixture import (
    EMOTION_LABELS as ANNOTATION_EMOTION_LABELS,
    FIXTURE_ID as ANNOTATION_DATASET_ID,
    FIXTURE_NAME,
    SyntheticFixtureError,
    parse_fixture,
)
from services.group_network_analysis_service import (
    analyze_group_network,
    public_policy as public_network_policy,
)


ALLOWED_REFLEX_NODES = {"trigger", "thought", "body_feeling", "emotion", "reaction", "behavior", "outcome", "unmapped"}
REVIEW_DECISIONS = {"engineering_reviewed", "changes_required", "stop"}
ALGORITHM_VERSION = "safehome-offline-affect-network-v1"
ANNOTATION_MANUAL_VERSION = "2026-07-28-t37-a01-v1"
SPLIT_POLICY_VERSION = "synthetic-case-group-hash-70-15-15-v2"


class OfflineBenchmarkError(ValueError):
    def __init__(self, code: str, message: str, status: int = 400, details: dict | None = None):
        super().__init__(message)
        self.code = code
        self.status = status
        self.details = details or {}


def _content_json(filename: str) -> dict:
    path = current_app.config["CONTENT_DIR"] / filename
    try:
        payload = json.loads(path.read_text(encoding="utf-8"))
        if not isinstance(payload, dict):
            raise ValueError("expected content object")
        return payload
    except (OSError, ValueError, RecursionError) as exc:
        raise OfflineBenchmarkError("benchmark_content_invalid", f"离线基准内容不可用：{filename}", 503) from exc


def _control() -> dict:
    with get_connection() as conn:
        row = conn.execute("SELECT disabled, reason, changed_by, changed_at FROM offline_benchmark_runtime_control WHERE id = 'global'").fetchone()
    return dict(row) if row else {"disabled": 0, "reason": None, "changed_by": None, "changed_at": None}


def lock_benchmark_runtime(conn) -> dict:
    """Serialize short result commits with the admin stop, never the model computation."""
    if getattr(conn, "provider", None) == "mysql":
        # A first write also needs a real row to lock, even under READ COMMITTED.
        conn.execute(
            "INSERT INTO offline_benchmark_runtime_control (id) VALUES ('global') "
            "ON DUPLICATE KEY UPDATE id = id"
        )
        suffix = " FOR UPDATE"
    else:
        conn.execute("BEGIN IMMEDIATE")
        suffix = ""
    row = conn.execute(
        "SELECT disabled FROM offline_benchmark_runtime_control WHERE id = 'global'" + suffix
    ).fetchone()
    return dict(row) if row else {}


def require_benchmark_enabled(control: dict | None = None) -> None:
    if not current_app.config.get("OFFLINE_BENCHMARK_ENABLED", False):
        raise OfflineBenchmarkError("offline_benchmark_disabled", "离线基准已关闭", 409)
    if control is None:
        control = _control()
    if int(control.get("disabled") or 0):
        raise OfflineBenchmarkError("offline_benchmark_killed", "离线基准运行已被停用", 503)


def get_config() -> dict:
    registry = _content_json("offline_benchmark_registry.json")
    manual = _content_json("offline_benchmark_annotation_manual.json")
    control = _control()
    disabled = int(control.get("disabled") or 0)
    return {
        "enabled": bool(current_app.config.get("OFFLINE_BENCHMARK_ENABLED")) and not disabled,
        "external_ingest_enabled": False,
        "production_replacement_allowed": False,
        "registry_version": registry["version"],
        "registry_status": registry["status"],
        "annotation_status": manual["status"],
        "synthetic_case_count": manual["target_case_count"],
        "runtime_control": {"disabled": disabled, "changed_at": control.get("changed_at")},
        "boundary_notice": registry["boundary_notice"],
    }


def get_annotation_governance() -> dict:
    policy = _content_json("offline_annotation_data_policy.json")
    return {
        "version": policy["version"],
        "active_dataset_id": policy["active_dataset_id"],
        "active_data_class": policy["active_data_class"],
        "purpose": policy["purpose"],
        "minimum_necessary_fields": policy["minimum_necessary_fields"],
        "identity_fields_hidden": policy["identity_fields_hidden"],
        "deidentification": policy["deidentification"],
        "retention": policy["retention"],
        "split_policy": policy["split_policy"],
        "annotation_policy": policy["annotation_policy"],
        "real_data_gate": policy["real_data_gate"],
    }


def get_affect_model_candidates() -> dict:
    registry = _content_json("affect_model_candidate_registry.json")
    return {
        "version": registry["version"],
        "status": registry["status"],
        "random_seed": registry["random_seed"],
        "dataset_id": registry["dataset_id"],
        "split_policy": registry["split_policy"],
        "feature_contract": registry["feature_contract"],
        "abstention_policy": registry["abstention_policy"],
        "probability_display_policy": registry["probability_display_policy"],
        "production_replacement_allowed": registry[
            "production_replacement_allowed"
        ],
        "candidates": registry["candidates"],
        "model_card": registry["model_card"],
    }


def get_network_analysis_policy() -> dict:
    return public_network_policy(_content_json("network_analysis_policy.json"))


def analyze_network_payload(actor: dict, data: dict) -> dict:
    require_benchmark_enabled()
    report = analyze_group_network(
        data,
        _content_json("network_analysis_policy.json"),
    )
    with get_connection() as conn:
        require_benchmark_enabled(lock_benchmark_runtime(conn))
        write_audit_log(
            conn,
            "offline_group_network_analyzed",
            actor["id"],
            "offline_group_network",
            report.get("analysis_digest") or "suppressed",
            {
                "suppressed": report["suppressed"],
                "individual_metrics_included": False,
                "node_identifiers_included": False,
                "raw_input_persisted": False,
                "production_replacement_allowed": False,
            },
        )
        conn.commit()
    return report


def _decode_card(row) -> dict:
    item = row_to_dict(row)
    item["allowed_uses"] = json_loads(item.pop("allowed_uses_json"), [])
    item["prohibited_uses"] = json_loads(item.pop("prohibited_uses_json"), [])
    return item


def sync_registry(actor: dict) -> dict:
    require_benchmark_enabled()
    registry = _content_json("offline_benchmark_registry.json")
    timestamp = now_iso()
    with get_connection() as conn:
        require_benchmark_enabled(lock_benchmark_runtime(conn))
        for card in registry["cards"]:
            existing = conn.execute("SELECT created_at FROM offline_dataset_cards WHERE id = ?", (card["id"],)).fetchone()
            created_at = existing["created_at"] if existing else timestamp
            values = (card["name"], card["source_url"], card["source_version"], card["language"], card["platform"],
                      card["population"], card["context"], card["license"], card["content_rights_status"], card["sensitivity"],
                      json_dumps(card["allowed_uses"]), json_dumps(card["prohibited_uses"]), card.get("artifact_sha256"),
                      card.get("local_path"), card["ingest_status"], card["deletion_method"], card.get("review_note"), registry["version"])
            if existing:
                conn.execute("""UPDATE offline_dataset_cards SET name = ?, source_url = ?, source_version = ?, language = ?, platform = ?, population = ?, context = ?, license = ?, content_rights_status = ?, sensitivity = ?, allowed_uses_json = ?, prohibited_uses_json = ?, artifact_sha256 = ?, local_path = ?, ingest_status = ?, deletion_method = ?, review_note = ?, registry_version = ?, updated_at = ? WHERE id = ?""", (*values, timestamp, card["id"]))
            else:
                conn.execute("""INSERT INTO offline_dataset_cards (id, name, source_url, source_version, language, platform, population, context, license, content_rights_status, sensitivity, allowed_uses_json, prohibited_uses_json, artifact_sha256, local_path, ingest_status, deletion_method, review_note, registry_version, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""", (card["id"], *values, created_at, timestamp))
        write_audit_log(conn, "offline_dataset_registry_synced", actor["id"], "offline_dataset_registry", registry["version"], {"card_count": len(registry["cards"]), "external_downloaded": False})
        conn.commit()
    return {"registry_version": registry["version"], "card_count": len(registry["cards"]), "external_downloaded": False}


def list_dataset_cards() -> list[dict]:
    with get_connection() as conn:
        rows = conn.execute("SELECT * FROM offline_dataset_cards ORDER BY ingest_status, id").fetchall()
    return [_decode_card(row) for row in rows]


def load_synthetic_affect_dataset() -> dict:
    try:
        return parse_fixture((current_app.config["CONTENT_DIR"] / FIXTURE_NAME).read_bytes())
    except OSError as exc:
        raise OfflineBenchmarkError("benchmark_content_invalid", "合成基准文件不可用", 503) from exc
    except SyntheticFixtureError as exc:
        raise OfflineBenchmarkError(exc.code, str(exc), exc.status) from exc


def list_blind_cases(actor: dict, offset: int = 0, limit: int = 20) -> dict:
    require_benchmark_enabled()
    try:
        offset = max(0, int(offset))
        limit = max(1, min(int(limit), 50))
    except (TypeError, ValueError, OverflowError) as exc:
        raise OfflineBenchmarkError("benchmark_page_invalid", "分页偏移量和页大小必须为整数") from exc
    payload = load_synthetic_affect_dataset()
    with get_connection() as conn:
        annotated = {row["case_id"] for row in conn.execute("SELECT case_id FROM offline_benchmark_annotations WHERE dataset_card_id = ? AND annotator_id = ?", (ANNOTATION_DATASET_ID, actor["id"])).fetchall()}
    items = []
    for case in payload["cases"][offset: offset + limit]:
        items.append({"id": case["id"], "text": case["text"], "synthetic": True, "already_annotated": case["id"] in annotated})
    return {"items": items, "offset": offset, "limit": limit, "total": 240, "blind": True, "generator_labels_included": False}


def _annotation_fields(data: dict, case_text: str) -> dict:
    for key in ("uncertain", "needs_human_understanding"):
        if key in data and not isinstance(data[key], bool):
            raise OfflineBenchmarkError("annotation_flag_invalid", "标注状态必须为布尔值")
    for key in ("context", "evidence_excerpt", "rationale", "manual_clause", "human_review_reason"):
        if data.get(key) is not None and not isinstance(data[key], str):
            raise OfflineBenchmarkError("annotation_text_invalid", "标注说明必须为文本")
    raw_labels = data.get("emotion_labels")
    if raw_labels is None:
        raw_labels = [data.get("emotion_label")]
    if not isinstance(raw_labels, list):
        raise OfflineBenchmarkError("annotation_labels_invalid", "情绪标签必须为数组")
    labels = list(dict.fromkeys(str(item or "").strip() for item in raw_labels))
    if not 1 <= len(labels) <= 3 or any(label not in ANNOTATION_EMOTION_LABELS for label in labels):
        raise OfflineBenchmarkError("annotation_label_invalid", "情绪标签需为一至三个已登记标签")
    polarity = str(data.get("polarity_status") or ("uncertain" if labels == ["unknown"] else "affirmed"))
    if polarity not in {"affirmed", "negated", "uncertain"}:
        raise OfflineBenchmarkError("annotation_polarity_invalid", "否定状态无效")
    intensity = data.get("intensity", 0 if polarity != "affirmed" else 2)
    if isinstance(intensity, str) and intensity.strip() in {"0", "1", "2", "3", "4"}:
        intensity = int(intensity)
    if type(intensity) is not int or not 0 <= intensity <= 4:
        raise OfflineBenchmarkError("annotation_intensity_invalid", "强度必须为0至4整数")
    evidence_excerpt = str(data.get("evidence_excerpt") or "").strip()
    if evidence_excerpt and (len(evidence_excerpt) > 160 or evidence_excerpt not in case_text):
        raise OfflineBenchmarkError("annotation_evidence_invalid", "证据片段必须来自当前文本且不超过160字")
    rationale = str(data.get("rationale") or "").strip()
    if len(rationale) > 400:
        raise OfflineBenchmarkError("annotation_rationale_invalid", "标注理由不得超过400字")
    needs_human = bool(data.get("needs_human_understanding"))
    review_reason = str(data.get("human_review_reason") or "").strip() or None
    valid_reasons = set(_content_json("emotion_annotation_ontology.json")["human_review_reasons"])
    if review_reason and review_reason not in valid_reasons:
        raise OfflineBenchmarkError("annotation_review_reason_invalid", "真人了解原因未登记")
    if review_reason and not needs_human:
        raise OfflineBenchmarkError("annotation_review_reason_invalid", "填写真人了解原因时必须开启需真人了解")
    return {
        "labels": labels,
        "primary_label": labels[0],
        "intensity": intensity,
        "polarity_status": polarity,
        "evidence_excerpt": evidence_excerpt or None,
        "rationale": rationale or None,
        "needs_human_understanding": int(needs_human),
        "human_review_reason": review_reason,
    }


def _ensure_group_split(conn, case: dict, timestamp: str) -> tuple[str, str]:
    group_hash, split_name = synthetic_case_partition(case)
    row = conn.execute(
        "SELECT split_name, split_policy_version FROM offline_annotation_group_splits "
        "WHERE dataset_card_id = ? AND group_hash = ?",
        (ANNOTATION_DATASET_ID, group_hash),
    ).fetchone()
    if row and (row["split_name"] != split_name or row["split_policy_version"] != SPLIT_POLICY_VERSION):
        raise OfflineBenchmarkError("annotation_split_mismatch", "既有分组与登记策略不一致，请先复核", 409)
    if not row:
        conn.execute(
            "INSERT INTO offline_annotation_group_splits (id, dataset_card_id, group_hash, split_name, split_policy_version, created_at) VALUES (?, ?, ?, ?, ?, ?)",
            (
                f"oas_{group_hash[:24]}",
                ANNOTATION_DATASET_ID,
                group_hash,
                split_name,
                SPLIT_POLICY_VERSION,
                timestamp,
            ),
        )
    return group_hash, split_name


def save_annotation(actor: dict, case_id: str, data: dict) -> dict:
    require_benchmark_enabled()
    payload = load_synthetic_affect_dataset()
    case = next((item for item in payload["cases"] if item["id"] == case_id), None)
    if not case:
        raise OfflineBenchmarkError("case_not_found", "合成案例不存在", 404)
    fields = _annotation_fields(data, case["text"])
    emotion = fields["primary_label"]
    reflex = str(data.get("reflex_node") or "")
    if reflex not in ALLOWED_REFLEX_NODES:
        raise OfflineBenchmarkError("annotation_label_invalid", "标注标签不在允许范围")
    if any(isinstance(data.get(key), bool) for key in ("valence", "arousal")):
        raise OfflineBenchmarkError("annotation_value_invalid", "效价和唤醒必须为数值")
    try:
        valence, arousal = float(data.get("valence")), float(data.get("arousal"))
    except (TypeError, ValueError, OverflowError) as exc:
        raise OfflineBenchmarkError("annotation_value_invalid", "效价和唤醒必须为数值") from exc
    if not -1 <= valence <= 1 or not 0 <= arousal <= 1:
        raise OfflineBenchmarkError("annotation_value_out_of_range", "效价范围-1至1，唤醒范围0至1")
    context_label = str(data.get("context") or "").strip()[:80] or "unmapped"
    blind_round = str(data.get("blind_round") or "round_1")
    if blind_round not in {"round_1", "round_2"}:
        raise OfflineBenchmarkError("blind_round_invalid", "盲标轮次无效")
    timestamp = now_iso()
    annotation_id = new_id("oba")
    with get_connection() as conn:
        require_benchmark_enabled(lock_benchmark_runtime(conn))
        decided = conn.execute(
            "SELECT 1 FROM offline_annotation_adjudications WHERE dataset_card_id = ? AND case_id = ?",
            (ANNOTATION_DATASET_ID, case_id),
        ).fetchone()
        if decided:
            raise OfflineBenchmarkError("case_already_adjudicated", "案例已裁决，原始标注不可更改", 409)
        cross_round = conn.execute(
            "SELECT blind_round FROM offline_benchmark_annotations WHERE dataset_card_id = ? AND case_id = ? AND annotator_id = ? AND blind_round != ?",
            (ANNOTATION_DATASET_ID, case_id, actor["id"], blind_round),
        ).fetchone()
        if cross_round:
            raise OfflineBenchmarkError("annotation_independence_violation", "同一标注者不能以另一轮次充当第二名标注者", 409)
        group_hash, split_name = _ensure_group_split(conn, case, timestamp)
        existing = conn.execute("SELECT id, created_at FROM offline_benchmark_annotations WHERE dataset_card_id = ? AND case_id = ? AND annotator_id = ? AND blind_round = ?", (ANNOTATION_DATASET_ID, case_id, actor["id"], blind_round)).fetchone()
        values = (
            emotion,
            valence,
            arousal,
            context_label,
            reflex,
            int(bool(data.get("uncertain"))),
            json_dumps(fields["labels"]),
            fields["intensity"],
            fields["polarity_status"],
            fields["evidence_excerpt"],
            fields["rationale"],
            fields["needs_human_understanding"],
            fields["human_review_reason"],
            ANNOTATION_MANUAL_VERSION,
            group_hash,
            split_name,
        )
        if existing:
            annotation_id = existing["id"]
            conn.execute(
                "UPDATE offline_benchmark_annotations SET emotion_label = ?, valence = ?, arousal = ?, context_label = ?, reflex_node = ?, uncertain = ?, emotion_labels_json = ?, intensity = ?, polarity_status = ?, evidence_excerpt = ?, rationale = ?, needs_human_understanding = ?, human_review_reason = ?, manual_version = ?, group_hash = ?, data_split = ?, updated_at = ? WHERE id = ?",
                (*values, timestamp, annotation_id),
            )
        else:
            conn.execute(
                "INSERT INTO offline_benchmark_annotations (id, dataset_card_id, case_id, annotator_id, blind_round, emotion_label, valence, arousal, context_label, reflex_node, uncertain, emotion_labels_json, intensity, polarity_status, evidence_excerpt, rationale, needs_human_understanding, human_review_reason, manual_version, group_hash, data_split, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                (annotation_id, ANNOTATION_DATASET_ID, case_id, actor["id"], blind_round, *values, timestamp, timestamp),
            )
        write_audit_log(conn, "offline_blind_annotation_saved", actor["id"], "offline_benchmark_case", case_id, {"blind_round": blind_round, "generator_label_visible": False, "peer_annotation_visible": False, "synthetic": True, "manual_version": ANNOTATION_MANUAL_VERSION, "data_split": split_name})
        conn.commit()
    return {"id": annotation_id, "case_id": case_id, "blind_round": blind_round, "saved": True, "labels": fields["labels"], "data_split": split_name, "generator_label_visible": False, "peer_annotation_visible": False}


def _cohen_kappa(pairs: list[tuple[str, str]]) -> float | None:
    """Unrounded kappa for a fixed pair of raters; constant marginals may be undefined."""
    n = len(pairs)
    left_counts = Counter(left for left, _ in pairs)
    right_counts = Counter(right for _, right in pairs)
    agreements = sum(left == right for left, right in pairs)
    chance = sum(count * right_counts[label] for label, count in left_counts.items())
    denominator = n * n - chance
    return (n * agreements - chance) / denominator if denominator else None


def _round_one_snapshot(conn, case_id: str | None = None) -> tuple[dict[str, list[dict]], set[str]]:
    # One query binds votes and decisions to the same snapshot. Stable A/B roles
    # matter: ordering independently by submission time changes kappa's marginals.
    sql = """
        SELECT a.id, a.case_id, a.annotator_id, a.emotion_label, a.emotion_labels_json,
               a.intensity, a.polarity_status, a.valence, a.arousal, a.evidence_excerpt,
               a.rationale, a.needs_human_understanding, a.human_review_reason, a.manual_version,
               EXISTS (SELECT 1 FROM offline_annotation_adjudications d
                       WHERE d.dataset_card_id = a.dataset_card_id AND d.case_id = a.case_id) AS decided
        FROM offline_benchmark_annotations a
        WHERE a.dataset_card_id = ? AND a.blind_round = 'round_1'
    """
    args = [ANNOTATION_DATASET_ID]
    if case_id is not None:
        sql += " AND a.case_id = ?"
        args.append(case_id)
    sql += " ORDER BY a.case_id, a.annotator_id"
    by_case: dict[str, list[dict]] = defaultdict(list)
    adjudicated = set()
    for row in rows_to_dicts(conn.execute(sql, tuple(args)).fetchall()):
        if row.pop("decided"):
            adjudicated.add(row["case_id"])
        row["emotion_labels"] = json_loads(row.pop("emotion_labels_json"), []) or [row["emotion_label"]]
        # The schema enforces one vote per dataset/case/annotator/round.
        by_case[row["case_id"]].append(row)
    return by_case, adjudicated


def _conflicting_pair(votes: list[dict]) -> tuple[dict, dict] | None:
    for left, right in combinations(votes, 2):
        if (
            left["emotion_label"] != right["emotion_label"]
            or set(left["emotion_labels"]) != set(right["emotion_labels"])
            or abs(int(left["intensity"]) - int(right["intensity"])) >= 2
            or left["polarity_status"] != right["polarity_status"]
            or left["needs_human_understanding"] != right["needs_human_understanding"]
            or left["human_review_reason"] != right["human_review_reason"]
        ):
            return left, right
    return None


def _mean_gap(pairs: list[list[dict]], field: str) -> float | None:
    if not pairs:
        return None
    return fsum(abs(float(a[field]) - float(b[field])) for a, b in pairs) / len(pairs)


def agreement_summary() -> dict:
    manual = _content_json("offline_benchmark_annotation_manual.json")
    thresholds = manual["agreement_thresholds"]
    minimum = int(manual["minimum_annotators"])
    case_ids = {case["id"] for case in load_synthetic_affect_dataset()["cases"]}
    with get_connection() as conn:
        snapshot, adjudicated = _round_one_snapshot(conn)
    by_case = {key: votes for key, votes in snapshot.items() if key in case_ids}
    votes = [vote for group in by_case.values() for vote in group]
    complete = [group for group in by_case.values() if len(group) >= 2]
    fixed_pair = bool(complete) and len({vote["annotator_id"] for group in complete for vote in group}) == 2
    # Do not silently choose the two most convenient votes from a larger panel.
    paired = [group for group in complete if len(group) == 2]
    pairs = [(a["emotion_label"], b["emotion_label"]) for a, b in paired]
    kappa = _cohen_kappa(pairs) if fixed_pair else None
    mean_valence_gap = _mean_gap(paired, "valence")
    mean_arousal_gap = _mean_gap(paired, "arousal")
    limitations = [
        "仅统计第一轮独立盲标；第二轮不与第一轮合并。Kappa受类别分布和低基率影响。",
        "当前240例为合成文本，不能代表真实中文参与者表达。",
        "一致性达标不等于心理学有效性或产品有效性。",
    ]
    displayed_kappa = round(kappa, 4) if kappa is not None else None
    if complete and not fixed_pair:
        limitations.append("标注者组合不固定，不合并计算双人Kappa。两两差异仅统计恰好两人标注的案例。")
    elif len(pairs) == 1 and kappa is None:
        displayed_kappa = 1.0  # Legacy single-case display, never a gate input.
        limitations.append("单例同标签的1.0仅表示本例一致，不能估计Kappa或作为发布依据。")
    elif complete and kappa is None:
        limitations.append("标签没有变异，Kappa不可估计，不作为发布依据。")
    exact = sum(set(a["emotion_labels"]) == set(b["emotion_labels"]) for a, b in paired)
    distribution = Counter(label for vote in votes for label in vote["emotion_labels"])
    disagreement_matrix: dict[str, dict[str, int]] = defaultdict(lambda: defaultdict(int))
    for left, right in pairs:
        if left != right:
            disagreement_matrix[left][right] += 1
    conflicts = {key for key, group in by_case.items() if _conflicting_pair(group)}
    pending = conflicts - adjudicated
    missing_slots = sum(max(0, minimum - len(by_case.get(key, ()))) for key in case_ids)
    # Compare raw values, not rounded presentation numbers.
    release_eligible = (
        not pending
        and len(paired) >= int(thresholds["minimum_complete_cases"])
        and minimum == 2
        and kappa is not None
        and kappa >= float(thresholds["emotion_cohen_kappa"])
        and mean_valence_gap is not None
        and mean_valence_gap <= float(thresholds["maximum_mean_valence_gap"])
        and mean_arousal_gap is not None
        and mean_arousal_gap <= float(thresholds["maximum_mean_arousal_gap"])
    )
    return {
        "complete_double_annotated_cases": len(complete),
        "required_cases": int(thresholds["minimum_complete_cases"]),
        "distinct_annotators": len({vote["annotator_id"] for vote in votes}),
        "emotion_cohen_kappa": displayed_kappa,
        "exact_multilabel_agreement": round(exact / len(paired), 4) if paired else None,
        "mean_valence_gap": round(mean_valence_gap, 4) if mean_valence_gap is not None else None,
        "mean_arousal_gap": round(mean_arousal_gap, 4) if mean_arousal_gap is not None else None,
        "label_distribution": dict(sorted(distribution.items())),
        "missing_annotation_slots": missing_slots,
        "disagreement_matrix": {
            left: dict(sorted(values.items()))
            for left, values in sorted(disagreement_matrix.items())
        },
        "pending_adjudication_cases": len(pending),
        "adjudicated_cases": len(adjudicated & case_ids),
        "agreement_thresholds": thresholds,
        "human_gold_release_eligible": release_eligible,
        "human_gold_released": False,
        "limitations": limitations,
        "boundary_notice": "系统不把生成标签、工程阈值或自动裁决升级为人工金标准。",
    }


def _public_annotation(item: dict, slot: str) -> dict:
    return {
        "slot": slot,
        "annotation_id": item["id"],
        "emotion_labels": item["emotion_labels"],
        "intensity": item["intensity"],
        "polarity_status": item["polarity_status"],
        "evidence_excerpt": item["evidence_excerpt"],
        "rationale": item["rationale"],
        "needs_human_understanding": bool(item["needs_human_understanding"]),
        "human_review_reason": item["human_review_reason"],
        "manual_version": item["manual_version"],
    }


def list_adjudication_queue() -> dict:
    texts = {item["id"]: item["text"] for item in load_synthetic_affect_dataset()["cases"]}
    with get_connection() as conn:
        by_case, adjudicated = _round_one_snapshot(conn)
    items = []
    for case_id, annotations in by_case.items():
        if case_id in adjudicated or case_id not in texts:
            continue
        pair = _conflicting_pair(annotations)
        if pair is None:
            continue
        left, right = pair
        items.append(
            {
                "case_id": case_id,
                "text": texts[case_id],
                "annotations": [_public_annotation(left, "A"), _public_annotation(right, "B")],
                "annotator_identity_included": False,
                "model_prediction_included": False,
            }
        )
    return {"items": items, "total": len(items), "blind_identity": True}


def adjudicate_case(actor: dict, case_id: str, data: dict) -> dict:
    require_benchmark_enabled()
    case = next((item for item in load_synthetic_affect_dataset()["cases"] if item["id"] == case_id), None)
    if not case:
        raise OfflineBenchmarkError("adjudication_case_unavailable", "当前案例不在待裁决队列", 409)
    fields = _annotation_fields(data, case["text"])
    rationale = fields["rationale"] or ""
    manual_clause = (data.get("manual_clause") or "").strip()
    if len(rationale) < 5 or not 3 <= len(manual_clause) <= 400:
        raise OfflineBenchmarkError("adjudication_evidence_required", "裁决必须填写理由和手册条款")
    with get_connection() as conn:
        require_benchmark_enabled(lock_benchmark_runtime(conn))
        votes, decided = _round_one_snapshot(conn, case_id)
        pair = _conflicting_pair(votes.get(case_id, []))
        if case_id in decided or pair is None:
            raise OfflineBenchmarkError("adjudication_case_unavailable", "当前案例不在待裁决队列", 409)
        prior_vote = conn.execute(
            "SELECT 1 FROM offline_benchmark_annotations "
            "WHERE dataset_card_id = ? AND case_id = ? AND annotator_id = ?",
            (ANNOTATION_DATASET_ID, case_id, actor["id"]),
        ).fetchone()
        if prior_vote:
            raise OfflineBenchmarkError("adjudicator_not_independent", "前两轮标注者不能裁决自己的案例", 403)
        annotation_ids = [vote["id"] for vote in pair]
        timestamp, adjudication_id = now_iso(), new_id("oadj")
        conn.execute(
            "INSERT INTO offline_annotation_adjudications (id, dataset_card_id, case_id, annotation_a_id, annotation_b_id, adjudicator_id, final_labels_json, final_intensity, final_polarity_status, needs_human_understanding, human_review_reason, rationale, manual_clause, manual_version, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            (
                adjudication_id,
                ANNOTATION_DATASET_ID,
                case_id,
                annotation_ids[0],
                annotation_ids[1],
                actor["id"],
                json_dumps(fields["labels"]),
                fields["intensity"],
                fields["polarity_status"],
                fields["needs_human_understanding"],
                fields["human_review_reason"],
                rationale,
                manual_clause,
                ANNOTATION_MANUAL_VERSION,
                timestamp,
            ),
        )
        write_audit_log(
            conn,
            "offline_annotation_adjudicated",
            actor["id"],
            "offline_benchmark_case",
            case_id,
            {
                "annotation_ids": annotation_ids,
                "manual_version": ANNOTATION_MANUAL_VERSION,
                "original_annotations_preserved": True,
            },
        )
        conn.commit()
    return {
        "id": adjudication_id,
        "case_id": case_id,
        "final_labels": fields["labels"],
        "manual_version": ANNOTATION_MANUAL_VERSION,
        "original_annotations_preserved": True,
    }


def split_report() -> dict:
    expected = {case["id"]: synthetic_case_partition(case) for case in load_synthetic_affect_dataset()["cases"]}
    expected_groups = dict(expected.values())
    # The registry is unique by design. Inspect the actual assignment of every
    # annotation, including round two, in the same snapshot as its registry row.
    with get_connection() as conn:
        rows = conn.execute(
            """
            SELECT group_hash, split_name, split_policy_version, NULL AS case_id
            FROM offline_annotation_group_splits WHERE dataset_card_id = ?
            UNION ALL
            SELECT group_hash, data_split, NULL, case_id
            FROM offline_benchmark_annotations WHERE dataset_card_id = ?
            """,
            (ANNOTATION_DATASET_ID, ANNOTATION_DATASET_ID),
        ).fetchall()
    registered, used = set(), set()
    by_group: dict[str, set[str]] = defaultdict(set)
    counts = Counter()
    consistent = True
    for row in rows:
        split = row["split_name"]
        group_hash = row["group_hash"]
        if split not in {"train", "validation", "test"} or group_hash not in expected_groups:
            consistent = False
            continue
        by_group[group_hash].add(split)
        if row["case_id"] is None:
            registered.add(group_hash)
            counts[split] += 1
            if row["split_policy_version"] != SPLIT_POLICY_VERSION or expected_groups[group_hash] != split:
                consistent = False
        else:
            used.add(group_hash)
            if expected.get(row["case_id"]) != (group_hash, split):
                consistent = False
    leakage = [
        {"dataset_card_id": ANNOTATION_DATASET_ID, "group_hash": group_hash, "splits": sorted(splits)}
        for group_hash, splits in sorted(by_group.items())
        if len(splits) > 1
    ]
    return {
        "policy_version": SPLIT_POLICY_VERSION,
        "group_key_persisted": False,
        "group_hash_persisted": True,
        "split_group_counts": dict(sorted(counts.items())),
        "cross_split_group_leakage": leakage,
        "passed": bool(used) and registered == used and consistent and not leakage,
    }


def _dictionary_terms() -> dict[str, list[str]]:
    path = PROJECT_ROOT / "config" / "affect-emotion-terms.json"
    if not path.exists():
        path = PROJECT_ROOT / "analysis" / "text_analysis" / "dictionaries" / "emotion_terms.json"
    payload = json.loads(path.read_text(encoding="utf-8"))
    terms: dict[str, list[str]] = defaultdict(list)
    for item in payload.get("terms", []):
        terms[str(item["category"])].append(str(item["word"]))
    return terms


def _artifact_digest(kind: str, metrics: dict, parameters: dict, algorithm: str) -> str:
    """Canonical v1 digest shared by saved, listed and reviewed reports."""
    content = {"type": kind, "metrics": metrics, "parameters": parameters, "algorithm": algorithm}
    encoded = json.dumps(content, ensure_ascii=False, sort_keys=True, separators=(",", ":"), allow_nan=False)
    return hashlib.sha256(encoded.encode("utf-8")).hexdigest()


def _save_run(actor: dict, benchmark_type: str, card_id: str, metrics: dict, parameters: dict) -> dict:
    timestamp = now_iso()
    run_id = new_id("obr")
    artifact_hash = _artifact_digest(benchmark_type, metrics, parameters, ALGORITHM_VERSION)
    status = (
        "engineering_threshold_passed"
        if metrics.get("passed") is True and not metrics.get("failed_cases")
        else "engineering_review_required"
    )
    with get_connection() as conn:
        require_benchmark_enabled(lock_benchmark_runtime(conn))
        conn.execute("INSERT INTO offline_benchmark_runs (id, benchmark_type, dataset_card_id, evidence_level, algorithm_version, parameters_json, metrics_json, artifact_hash, raw_text_included, production_replacement_allowed, status, created_by, created_at) VALUES (?, ?, ?, 'synthetic_engineering_only', ?, ?, ?, ?, 0, 0, ?, ?, ?)", (run_id, benchmark_type, card_id, ALGORITHM_VERSION, json_dumps(parameters), json_dumps(metrics), artifact_hash, status, actor["id"], timestamp))
        write_audit_log(conn, "offline_benchmark_run_created", actor["id"], "offline_benchmark_run", run_id, {"benchmark_type": benchmark_type, "dataset_card_id": card_id, "raw_text_included": False, "production_replacement_allowed": False})
        conn.commit()
    return get_run(run_id)


def run_affect_benchmark(actor: dict) -> dict:
    require_benchmark_enabled()
    payload = load_synthetic_affect_dataset()
    registry = _content_json("affect_model_candidate_registry.json")
    metrics = compare_affect_candidates(
        payload["cases"], _dictionary_terms(), registry
    )
    return _save_run(
        actor,
        "affect_candidate_comparison",
        ANNOTATION_DATASET_ID,
        metrics,
        {
            "random_seed": registry["random_seed"],
            "case_hash": payload["case_hash"],
            "label_reference": "generator_seed_not_human_gold",
            "registry_version": registry["version"],
            "feature_version": registry["feature_contract"]["version"],
            "experiment_digest": metrics["experiment_digest"],
        },
    )


def run_network_benchmark(actor: dict) -> dict:
    require_benchmark_enabled()
    fixture = _content_json("synthetic_group_network_suite.json")
    policy = _content_json("network_analysis_policy.json")
    canonical = {key: fixture.get(key) for key in ("nodes", "windows")}
    try:
        encoded = json.dumps(
            canonical, ensure_ascii=False, sort_keys=True, separators=(",", ":"), allow_nan=False,
        ).encode("utf-8")
    except (ValueError, RecursionError) as exc:
        raise OfflineBenchmarkError("network_fixture_invalid", "网络基准格式无效", 503) from exc
    if hashlib.sha256(encoded).hexdigest() != fixture.get("fixture_hash"):
        raise OfflineBenchmarkError("network_fixture_hash_mismatch", "网络基准哈希不一致", 503)
    metrics = analyze_group_network(fixture, policy)
    return _save_run(
        actor,
        "network_group_descriptive",
        "safehome_synthetic_network_v1",
        metrics,
        {
            "fixture_hash": fixture["fixture_hash"],
            "policy_version": policy["version"],
            "raw_input_persisted": False,
            "individual_output_allowed": False,
        },
    )


_RUN_DATASETS = {
    "affect_lexicon": ANNOTATION_DATASET_ID,
    "affect_candidate_comparison": ANNOTATION_DATASET_ID,
    "network_algorithms": "safehome_synthetic_network_v1",
    "network_group_descriptive": "safehome_synthetic_network_v1",
}


def _decode_run(row) -> dict | None:
    item = row_to_dict(row)
    if (
        item["evidence_level"] != "synthetic_engineering_only"
        or item["raw_text_included"] != 0 or item["production_replacement_allowed"] != 0
        or _RUN_DATASETS.get(item["benchmark_type"]) != item["dataset_card_id"]
        or item["status"] not in {"engineering_threshold_passed", "engineering_review_required"}
    ):
        return None
    try:
        metrics = json.loads(item.pop("metrics_json"))
        parameters = json.loads(item.pop("parameters_json"))
        if not isinstance(metrics, dict) or not isinstance(parameters, dict):
            return None
        digest = _artifact_digest(item["benchmark_type"], metrics, parameters, item["algorithm_version"])
    except (ValueError, TypeError, RecursionError, OverflowError):
        return None
    if digest != item["artifact_hash"]:
        return None
    return {**item, "metrics": metrics, "parameters": parameters}


def _verified_run(conn, run_id: str, *, for_update: bool = False) -> dict:
    lock = " FOR UPDATE" if for_update and getattr(conn, "provider", None) == "mysql" else ""
    row = conn.execute("SELECT * FROM offline_benchmark_runs WHERE id = ?" + lock, (run_id,)).fetchone()
    if not row:
        raise OfflineBenchmarkError("run_not_found", "基准运行不存在", 404)
    item = _decode_run(row)
    if item is None:
        raise OfflineBenchmarkError("benchmark_content_invalid", "离线基准结果无法核验，暂不可复核", 503)
    return item


def get_run(run_id: str) -> dict:
    with get_connection() as conn:
        return _verified_run(conn, run_id)


def list_runs(actor: dict) -> dict:
    scope = "" if actor["role"] in {"admin", "supervisor"} else " WHERE created_by = ?"
    params = () if not scope else (actor["id"],)
    with get_connection() as conn:
        rows = conn.execute(
            f"SELECT * FROM offline_benchmark_runs{scope} ORDER BY created_at DESC, id DESC LIMIT 100",
            params,
        ).fetchall()
    # Counts describe the same scoped 100-row window, never a global population.
    items = [item for row in rows if (item := _decode_run(row)) is not None]
    return {
        "items": items,
        "count": len(items),
        "counts": {"checked": len(rows), "integrity_withheld": len(rows) - len(items)},
    }


def review_run(actor: dict, run_id: str, data: dict) -> dict:
    decision = data.get("decision")
    path = data.get("evidence_path")
    evidence_path = path.strip() if isinstance(path, str) else ""
    notes = data.get("notes")
    if (
        not isinstance(decision, str) or decision not in REVIEW_DECISIONS
        or not evidence_path or len(evidence_path) > 191 or ".." in evidence_path
        or (notes is not None and not isinstance(notes, str))
    ):
        raise OfflineBenchmarkError("review_invalid", "复核决定或证据路径无效")
    with get_connection() as conn:
        if getattr(conn, "provider", None) != "mysql":
            conn.execute("BEGIN IMMEDIATE")
        run = _verified_run(conn, run_id, for_update=True)
        review_id, timestamp = new_id("obrv"), now_iso()
        conn.execute(
            """INSERT INTO offline_benchmark_reviews
               (id, run_id, reviewer_id, decision, evidence_path, notes, created_at)
               VALUES (?, ?, ?, ?, ?, ?, ?)""",
            (review_id, run_id, actor["id"], decision, evidence_path, (notes or "")[:1000] or None, timestamp),
        )
        write_audit_log(
            conn, "offline_benchmark_review_saved", actor["id"], "offline_benchmark_run", run_id,
            {"decision": decision, "evidence_path": evidence_path,
             "artifact_hash": run["artifact_hash"], "production_replacement_allowed": False},
        )
        conn.commit()
    return {
        "id": review_id, "run_id": run_id, "reviewer_id": actor["id"], "decision": decision,
        "evidence_path": evidence_path, "created_at": timestamp, "production_replacement_allowed": False,
    }


def disable_runtime(actor: dict, data: dict) -> dict:
    reason = data.get("reason")
    reason = reason.strip() if isinstance(reason, str) else ""
    if not 5 <= len(reason) <= 191:
        raise OfflineBenchmarkError("disable_reason_invalid", "停用原因需为5至191字")
    timestamp = now_iso()
    with get_connection() as conn:
        if lock_benchmark_runtime(conn):
            conn.execute("UPDATE offline_benchmark_runtime_control SET disabled = 1, reason = ?, changed_by = ?, changed_at = ? WHERE id = 'global'", (reason, actor["id"], timestamp))
        else:
            conn.execute("INSERT INTO offline_benchmark_runtime_control (id, disabled, reason, changed_by, changed_at) VALUES ('global', 1, ?, ?, ?)", (reason, actor["id"], timestamp))
        write_audit_log(conn, "offline_benchmark_disabled", actor["id"], "offline_benchmark_runtime", "global", {"reason": reason})
        conn.commit()
    return {"disabled": True, "changed_at": timestamp}
