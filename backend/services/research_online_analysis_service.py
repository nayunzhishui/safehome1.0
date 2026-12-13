"""Synthetic-only online research analysis for T36-F14.

Real participant text remains blocked until the T35 data, ethics and model
rights gates have human approval.
"""

from __future__ import annotations

import hashlib
import json
from collections import Counter
from datetime import datetime, timedelta, timezone
from pathlib import Path

from flask import current_app

from database import get_connection, json_loads, new_id, now_iso, write_audit_log
from services.research_access_service import assert_capability
from services.research_analysis_service import (
    SYNTHETIC_NOTICE,
    ResearchAnalysisError,
    _claim_job,
    _complete_job,
    _enqueue_locked,
    _fail_job,
    _is_synthetic_snapshot,
    _lock_enqueue,
    _snapshot,
    _validate_retry_key,
    get_job,
)
from services.synthetic_affect_fixture import (
    FIXTURE_ID, FIXTURE_NAME, FIXTURE_VERSION, SyntheticFixtureError, parse_fixture,
)
from services.research_execution_manifest_service import (
    ResearchManifestError,
    canonical_hash,
    fail_execution_manifest,
    finalize_execution_manifest,
    prepare_execution_manifest,
)


CATALOG_VERSION = "2026-12-13-t36-f14-v2"
TASK36_RESILIENCE_PATH = Path(__file__).resolve().parents[2] / "content" / "task36_reliability_security_registry.json"
ALGORITHM_VERSIONS = {
    "affect_aggregate": "affect-rules-synthetic-v2",
    "semantic_network": "semantic-network-synthetic-v2",
    "family_topology": "family-topology-synthetic-v2",
}
ANALYSIS_LABELS = {
    "affect_aggregate": "合成情绪类别计数",
    "semantic_network": "合成类别相邻网络（算法演示）",
    "family_topology": "家庭结构模拟（非观测）",
}
MINIMUM_SAMPLE = 5
MAX_GRAPH_NODES = 40
MAX_GRAPH_EDGES = 80
MODEL_VERSION = "rules-no-model-v1"
DICTIONARY_HASH = canonical_hash({"catalog_version": CATALOG_VERSION, "labels": ANALYSIS_LABELS})
THRESHOLDS_HASH = canonical_hash(
    {"minimum_sample": MINIMUM_SAMPLE, "maximum_graph_nodes": MAX_GRAPH_NODES, "maximum_graph_edges": MAX_GRAPH_EDGES}
)


def _fixture_path():
    return current_app.config["CONTENT_DIR"] / FIXTURE_NAME


def _fixture_bytes() -> bytes:
    try:
        return _fixture_path().read_bytes()
    except OSError as exc:
        raise ResearchAnalysisError(
            "synthetic_fixture_unavailable",
            "合成分析基准暂时不可用。",
            503,
        ) from exc


def _fixture_hash() -> str:
    raw = _fixture_bytes()
    _fixture_cases(raw)
    return hashlib.sha256(raw).hexdigest()


def _fixture_cases(source_bytes: bytes | None = None) -> list[dict]:
    try:
        return parse_fixture(source_bytes if source_bytes is not None else _fixture_bytes())["cases"]
    except SyntheticFixtureError as exc:
        raise ResearchAnalysisError(exc.code, str(exc), exc.status) from exc


def get_catalog(actor: dict) -> dict:
    assert_capability(actor, "research.analysis.read")
    resource_hash = _fixture_hash()
    pipelines = [
        {
            "analysis_type": analysis_type,
            "label": ANALYSIS_LABELS[analysis_type],
            "analysis_version": version,
            "resource_hash": resource_hash,
            "data_mode": "project_owned_synthetic_only",
            "real_participant_processing_enabled": False,
            "minimum_sample": MINIMUM_SAMPLE,
            "maximum_graph_nodes": MAX_GRAPH_NODES if analysis_type != "affect_aggregate" else 0,
            "maximum_graph_edges": MAX_GRAPH_EDGES if analysis_type != "affect_aggregate" else 0,
            "status": "engineering_shadow_ready",
        }
        for analysis_type, version in ALGORITHM_VERSIONS.items()
    ]
    resilience = json.loads(TASK36_RESILIENCE_PATH.read_text(encoding="utf-8"))
    analysis_journey = next(item for item in resilience["journeys"] if item["id"] == "research_analysis")
    return {
        "catalog_version": CATALOG_VERSION,
        "fixture_id": FIXTURE_ID,
        "pipelines": pipelines,
        "external_datasets_downloaded": False,
        "production_training_enabled": False,
        "real_participant_processing_enabled": False,
        "human_rights_review_status": "pending",
        "resilience_summary": {
            "idempotency": analysis_journey["idempotency"],
            "concurrency": analysis_journey["concurrency"],
            "retry": analysis_journey["retry"],
            "dead_letter": analysis_journey["dead_letter"],
            "manual_recovery": analysis_journey["manual_recovery"],
            "derived_deletion": analysis_journey["deletion_scope"],
            "production_release_approved": resilience["production_release_approved"],
        },
        "boundary_notice": SYNTHETIC_NOTICE,
    }


def _sample_cases(cases: list[dict], size: int, seed: int) -> list[dict]:
    """Stable without-replacement ordering, independent of file order and Python's RNG."""
    def rank(case: dict) -> tuple[bytes, str]:
        key = f"{seed}:{case['id']}".encode("utf-8")
        return hashlib.sha256(key).digest(), case["id"]

    return sorted(cases, key=rank)[:size]


def _quality(sample_size: int, unknown_count: int, minimum_count: int) -> tuple[str, float, float, list[str]]:
    unknown_rate = round(unknown_count / sample_size, 4) if sample_size else 1.0
    coverage_rate = round(1 - unknown_rate, 4)
    warnings: list[str] = []
    if sample_size < minimum_count:
        warnings.append("small_sample_suppressed")
        return "insufficient", coverage_rate, unknown_rate, warnings
    if unknown_rate > 0.4:
        warnings.append("high_unknown_rate")
        return "limited", coverage_rate, unknown_rate, warnings
    return "sufficient", coverage_rate, unknown_rate, warnings


def _affect_result(cases: list[dict], suppressed: bool) -> dict:
    if suppressed:
        return {"suppressed": True, "categories": []}
    counts = Counter(str(item.get("generator_label") or "unmapped") for item in cases)
    return {
        "suppressed": False,
        "categories": [
            {"key": key, "count": count}
            for key, count in sorted(counts.items(), key=lambda item: (-item[1], item[0]))
        ],
        "category_definition": "合成句子按种子排序后取样的生成类别计数，不是人工金标或参与者观测。",
    }


def _semantic_result(cases: list[dict], minimum_count: int, suppressed: bool) -> dict:
    if suppressed:
        return {"suppressed": True, "nodes": [], "edges": [], "minimum_support": minimum_count}
    labels = [str(item.get("generator_label") or "unmapped") for item in cases]
    counts = Counter(labels)
    nodes = [
        {"id": key, "display_name": key, "support": count}
        for key, count in sorted(counts.items(), key=lambda item: (-item[1], item[0]))
        if count >= minimum_count
    ][:MAX_GRAPH_NODES]
    allowed = {item["id"] for item in nodes}
    edge_counts: Counter[tuple[str, str]] = Counter()
    for index in range(len(labels) - 1):
        left, right = sorted((labels[index], labels[index + 1]))
        if left != right and left in allowed and right in allowed:
            edge_counts[(left, right)] += 1
    edges = [
        {"source": left, "target": right, "support": support}
        for (left, right), support in sorted(edge_counts.items(), key=lambda item: (-item[1], item[0]))
        if support >= minimum_count
    ][:MAX_GRAPH_EDGES]
    return {
        "suppressed": False,
        "nodes": nodes,
        "edges": edges,
        "node_definition": "合成情绪类别",
        "edge_definition": "种子排序后的合成类别相邻次数，仅供图算法演示，非语义证据。",
        "minimum_support": minimum_count,
        "node_limit": MAX_GRAPH_NODES,
        "edge_limit": MAX_GRAPH_EDGES,
    }


def _topology_result(sample_size: int, minimum_count: int, suppressed: bool) -> dict:
    # The fixture has no family observations. These counts exercise the renderer only.
    disabled = {"inference_disabled": True, "quality_judgement_disabled": True}
    if suppressed:
        return {"suppressed": True, "nodes": [], "edges": [], "minimum_support": minimum_count, **disabled}
    nodes = [
        {"id": "caregiver", "display_name": "照顾者（合成）", "recorded_count": sample_size},
        {"id": "child", "display_name": "孩子（合成）", "recorded_count": sample_size},
        {"id": "supporter", "display_name": "支持者（合成）", "recorded_count": sample_size // 2},
    ]
    edges = [
        {
            "source": "caregiver",
            "target": "child",
            "event_count": sample_size,
            "definition": "按样本量 N 模拟的连接，非参与者观测。",
        },
        {
            "source": "caregiver",
            "target": "supporter",
            "event_count": sample_size // 2,
            "definition": "按样本量 N 的一半向下取整模拟的连接，非参与者观测。",
        },
    ]
    return {
        "suppressed": False,
        "nodes": [node for node in nodes if node["recorded_count"] >= minimum_count],
        "edges": [edge for edge in edges if edge["event_count"] >= minimum_count],
        "minimum_support": minimum_count,
        **disabled,
    }


def run_quick_synthetic_analysis(
    actor: dict, payload: dict, idempotency_key: str | None = None,
) -> tuple[dict, int]:
    assert_capability(actor, "research.analysis.create")
    if not current_app.config.get("RESEARCH_ANALYSIS_JOB_EXECUTION_ENABLED", False):
        raise ResearchAnalysisError("analysis_execution_disabled", "当前环境未开启在线分析执行器。", 503)
    if idempotency_key is not None:
        _validate_retry_key(idempotency_key)
    else:
        idempotency_key = new_id("quick_synthetic")
    allowed = {"analysis_type", "synthetic_sample_size", "minimum_count", "random_seed"}
    if not isinstance(payload, dict) or set(payload) - allowed:
        raise ResearchAnalysisError("validation_error", "仅允许选择合成分析类型、样本量、最小计数和随机种子。")
    analysis_type = payload.get("analysis_type")
    if not isinstance(analysis_type, str) or analysis_type not in ALGORITHM_VERSIONS:
        raise ResearchAnalysisError("validation_error", "请选择有效的分析管线。")
    parameters = {}
    for key, default, lower, upper in (
        ("synthetic_sample_size", 240, 1, 240),
        ("minimum_count", 5, 5, 50),
        ("random_seed", 0, -(2**31), 2**31 - 1),
    ):
        value = payload.get(key, default)
        if isinstance(value, bool) or not isinstance(value, int) or not lower <= value <= upper:
            raise ResearchAnalysisError("validation_error", "样本量、最小计数或随机种子超出允许的整数范围。")
        parameters[key] = value
    fixture_bytes = _fixture_bytes()
    _fixture_cases(fixture_bytes)
    fixture_hash = hashlib.sha256(fixture_bytes).hexdigest()
    with get_connection() as conn:
        _lock_enqueue(conn, actor)
        existing = conn.execute(
            "SELECT snapshot_id FROM research_analysis_jobs WHERE created_by = ? AND idempotency_key = ?",
            (actor["id"], idempotency_key),
        ).fetchone()
        if existing:
            snapshot_id = existing["snapshot_id"]
            snapshot = _snapshot(conn, snapshot_id)
            if not _is_synthetic_snapshot(snapshot) or snapshot["consent_version"] != CATALOG_VERSION:
                raise ResearchAnalysisError("idempotency_conflict", "该幂等键已用于其他分析任务。", 409)
        else:
            snapshot_id = _create_synthetic_snapshot(conn, actor, analysis_type, fixture_hash)
        # Same transaction and identity check as explicit jobs, including parameters and fixture hash.
        job, status = _enqueue_locked(conn, actor, {
            "snapshot_id": snapshot_id,
            "analysis_type": analysis_type,
            "analysis_version": ALGORITHM_VERSIONS[analysis_type],
            "resource_hash": fixture_hash,
            "parameters": parameters,
        }, idempotency_key)
    # A retry may see a queued/running job. Only its creator dispatches the worker.
    if status == 201:
        _execute_synthetic_job(actor, job["id"])
    return {"job": get_job(actor, job["id"])}, status


def _create_synthetic_snapshot(conn, actor: dict, analysis_type: str, fixture_hash: str) -> str:
    snapshot_id = new_id("analysis_snapshot")
    timestamp = now_iso()
    purpose_code = {
        "affect_aggregate": "affect_research",
        "semantic_network": "semantic_network_research",
        "family_topology": "family_topology_research",
    }[analysis_type]
    conn.execute(
        """INSERT INTO research_analysis_snapshots
           (id, participant_user_id, enrollment_id, purpose_code, consent_type, consent_version,
            authorization_status, source_count, snapshot_hash, expires_at, created_by, created_at)
           VALUES (?, 'synthetic_benchmark_cohort', 'synthetic_benchmark_240', ?, 'synthetic_fixture', ?,
                   'active', 1, ?, ?, ?, ?)""",
        (snapshot_id, purpose_code, CATALOG_VERSION, fixture_hash,
         (datetime.now(timezone.utc) + timedelta(days=30)).isoformat(), actor["id"], timestamp),
    )
    conn.execute(
        """INSERT INTO research_analysis_snapshot_links
           (id, snapshot_id, source_type, source_id, source_version, source_hash, created_at)
           VALUES (?, ?, 'synthetic_fixture', ?, ?, ?, ?)""",
        (new_id("analysis_link"), snapshot_id, FIXTURE_ID, FIXTURE_VERSION, fixture_hash, timestamp),
    )
    write_audit_log(
        conn, "research_analysis_snapshot_created", actor["id"], "research_analysis_snapshot", snapshot_id,
        {"purpose_code": purpose_code, "source_count": 1, "real_participant_data_used": False},
    )
    return snapshot_id


def execute_synthetic_job(actor: dict, job_id: str) -> dict:
    """Claim and complete one job against the governed project-owned fixture."""

    assert_capability(actor, "research.analysis.operate")
    return _execute_synthetic_job(actor, job_id)


def _execute_synthetic_job(actor: dict, job_id: str) -> dict:
    if not current_app.config.get("RESEARCH_ANALYSIS_JOB_EXECUTION_ENABLED", False):
        raise ResearchAnalysisError("analysis_execution_disabled", "当前环境未开启在线分析执行器。", 503)
    with get_connection() as conn:
        row = conn.execute("SELECT * FROM research_analysis_jobs WHERE id = ?", (job_id,)).fetchone()
        if not row:
            raise ResearchAnalysisError("not_found", "没有找到在线分析任务。", 404)
        item = dict(row)
        links = [
            dict(link)
            for link in conn.execute(
                "SELECT source_type, source_id, source_hash FROM research_analysis_snapshot_links WHERE snapshot_id = ?",
                (item["snapshot_id"],),
            ).fetchall()
        ]
        snapshot = _snapshot(conn, str(item["snapshot_id"]))
    if _is_synthetic_snapshot(snapshot) and item["created_by"] == actor["id"]:
        assert_capability(actor, "research.analysis.create")
    else:
        assert_capability(actor, "research.analysis.operate")
    expected_version = ALGORITHM_VERSIONS.get(str(item["analysis_type"]))
    fixture_bytes = _fixture_bytes()
    expected_hash = hashlib.sha256(fixture_bytes).hexdigest()
    if not links or any(
        link["source_type"] != "synthetic_fixture" or link["source_id"] != FIXTURE_ID for link in links
    ):
        raise ResearchAnalysisError(
            "real_participant_analysis_blocked",
            "在线执行器当前只接受项目自有合成基准。",
            409,
        )
    if any(link["source_hash"] != expected_hash for link in links) or item["resource_hash"] != expected_hash:
        raise ResearchAnalysisError(
            "source_hash_mismatch",
            "任务声明的来源指纹与服务端读取结果不一致。",
            409,
        )
    if item["analysis_version"] != expected_version:
        raise ResearchAnalysisError(
            "analysis_version_mismatch",
            "任务版本或资源指纹与受控目录不一致。",
            409,
        )

    claimed = _claim_job(actor, job_id, {"lease_seconds": 300})
    lease = claimed["lease_expires_at"]
    manifest_id = ""
    try:
        params = json_loads(item.get("parameters_json"), {})
        random_seed = params.get("random_seed", 0)
        if not isinstance(random_seed, int) or isinstance(random_seed, bool) or not -(2**31) <= random_seed < 2**31:
            raise ResearchManifestError("analysis_parameter_invalid", "随机种子必须是32位整数。", 409)
        with get_connection() as conn:
            manifest = prepare_execution_manifest(
                conn,
                actor_id=actor["id"],
                job=item,
                snapshot_hash=snapshot["snapshot_hash"],
                source_id=FIXTURE_ID,
                source_type="synthetic_fixture",
                source_path=_fixture_path(),
                declared_hash=links[0]["source_hash"],
                model_version=MODEL_VERSION,
                dictionary_hash=DICTIONARY_HASH,
                thresholds_hash=THRESHOLDS_HASH,
                random_seed=random_seed,
                source_bytes=fixture_bytes,
            )
            manifest_id = manifest["id"]
            conn.commit()

        minimum_count = max(MINIMUM_SAMPLE, min(int(params.get("minimum_count") or MINIMUM_SAMPLE), 50))
        requested = max(0, min(int(params.get("synthetic_sample_size") or 240), 240))
        cases = _sample_cases(_fixture_cases(fixture_bytes), requested, random_seed)
        unknown_count = sum(1 for case in cases if str(case.get("generator_label") or "unmapped") == "unmapped")
        quality, coverage, unknown_rate, warnings = _quality(len(cases), unknown_count, minimum_count)
        suppressed = quality == "insufficient"
        if item["analysis_type"] == "affect_aggregate":
            result = _affect_result(cases, suppressed)
        elif item["analysis_type"] == "semantic_network":
            result = _semantic_result(cases, minimum_count, suppressed)
        else:
            result = _topology_result(len(cases), minimum_count, suppressed)
        metrics = {
            "coverage_rate": coverage,
            "unknown_rate": unknown_rate,
            "sample_size": len(cases),
            "quality_status": quality,
            "result": {
                **result,
                "catalog_version": CATALOG_VERSION,
                "fixture_id": FIXTURE_ID,
                "data_mode": "project_owned_synthetic_only",
            },
            "warnings": warnings,
        }
        with get_connection() as conn:
            try:
                manifest = finalize_execution_manifest(conn, manifest_id, item["analysis_type"], metrics)
            except ResearchManifestError:
                conn.commit()
                raise
            conn.commit()
        return _complete_job(
            actor,
            job_id,
            {"metrics": metrics},
            execution_manifest_id=manifest_id,
            expected_lease=lease,
        )
    except Exception as exc:
        known = isinstance(exc, (ResearchAnalysisError, ResearchManifestError))
        code = exc.code if known else "algorithm_execution_failed"
        if manifest_id:
            with get_connection() as conn:
                fail_execution_manifest(conn, manifest_id, code)
                conn.commit()
        try:
            _fail_job(actor, job_id, {"error_code": code}, expected_lease=lease)
        except ResearchAnalysisError:
            # A newer lease, a cancellation, or withdrawn consent must take precedence.
            pass
        if isinstance(exc, ResearchAnalysisError):
            raise
        if isinstance(exc, ResearchManifestError):
            raise ResearchAnalysisError(exc.code, exc.message, exc.status, exc.details) from exc
        raise ResearchAnalysisError(code, "研究算法执行失败，未生成部分结果。", 503) from exc
