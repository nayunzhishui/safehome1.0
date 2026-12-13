"""Immutable model registration and synthetic-only shadow execution."""

from __future__ import annotations

import hashlib
import json
import re
from collections import Counter
from pathlib import Path

from flask import current_app

from config import PROJECT_ROOT
from database import (
    CURRENT_SCHEMA_VERSION,
    get_connection,
    json_dumps,
    json_loads,
    new_id,
    now_iso,
    row_to_dict,
    rows_to_dicts,
    write_audit_log,
)
from services.affect_model_benchmark_service import evaluate_shadow_candidate
from services.offline_benchmark_service import (
    ANNOTATION_DATASET_ID,
    load_synthetic_affect_dataset,
    lock_benchmark_runtime,
    require_benchmark_enabled,
)


COMMIT_PATTERN = re.compile(r"^[0-9a-f]{40}$")
SYNTHETIC_CASE_PATTERN = re.compile(r"^syn-affect-\d{3}$")


class AffectShadowError(ValueError):
    def __init__(
        self,
        code: str,
        message: str,
        status: int = 400,
        details: dict | None = None,
    ):
        super().__init__(message)
        self.code = code
        self.status = status
        self.details = details or {}


def _read_asset(path: Path) -> tuple[dict, str]:
    """Hash the very same bytes that will be parsed and evaluated."""
    try:
        raw = path.read_bytes()
        payload = json.loads(raw.decode("utf-8"))
        if not isinstance(payload, dict):
            raise ValueError("expected asset object")
        return payload, hashlib.sha256(raw).hexdigest()
    except (OSError, ValueError, RecursionError) as exc:
        raise AffectShadowError(
            "shadow_asset_invalid", f"影子执行制品不可用：{path.name}", 503
        ) from exc


def _content_json(filename: str) -> dict:
    return _read_asset(Path(current_app.config["CONTENT_DIR"]) / filename)[0]


def _load_assets(code_commit: str) -> tuple[dict, dict, dict, dict]:
    if not COMMIT_PATTERN.fullmatch(str(code_commit or "").lower()):
        raise AffectShadowError(
            "code_commit_required", "模型注册必须提供40位Git commit哈希"
        )
    content_dir = Path(current_app.config["CONTENT_DIR"])
    registry_path = content_dir / "affect_model_candidate_registry.json"
    lexicon_path = PROJECT_ROOT / "config" / "affect-emotion-terms.json"
    if not lexicon_path.exists():
        lexicon_path = (
            PROJECT_ROOT / "analysis" / "text_analysis" / "dictionaries" / "emotion_terms.json"
        )
    registry, registry_hash = _read_asset(registry_path)
    dataset = load_synthetic_affect_dataset()
    lexicon, lexicon_hash = _read_asset(lexicon_path)
    if registry.get("dataset_id") != ANNOTATION_DATASET_ID or registry.get("production_replacement_allowed") is not False:
        raise AffectShadowError("shadow_asset_invalid", "模型登记仅允许当前合成基准", 409)
    threshold_hash = hashlib.sha256(
        json_dumps(registry["abstention_policy"]).encode("utf-8")
    ).hexdigest()
    snapshot = {
        "registry_version": registry["version"],
        "registry_hash": registry_hash,
        "lexicon_hash": lexicon_hash,
        "threshold_hash": threshold_hash,
        "feature_version": registry["feature_contract"]["version"],
        "code_commit": code_commit.lower(),
        "dataset_id": registry["dataset_id"],
        "dataset_hash": str(dataset["case_hash"]),
        "schema_version": CURRENT_SCHEMA_VERSION,
    }
    snapshot["asset_manifest_hash"] = hashlib.sha256(
        json_dumps(snapshot).encode("utf-8")
    ).hexdigest()
    return snapshot, registry, dataset, lexicon


def _decode_version(row) -> dict:
    item = row_to_dict(row)
    item["limitations"] = json_loads(item.pop("limitations_json"), [])
    return item


def _decode_run(row) -> dict:
    item = row_to_dict(row)
    result = json_loads(item.pop("result_json"), {})
    item.update(result)
    return item


def register_model_version(actor: dict, code_commit: str) -> dict:
    require_benchmark_enabled()
    policy = _content_json("affect_shadow_execution_policy.json")
    snapshot, registry, _, _ = _load_assets(code_commit)
    candidate = next(
        (
            item
            for item in registry["candidates"]
            if item["id"] == policy["active_candidate_id"]
        ),
        None,
    )
    if not candidate or candidate.get("execution_status") != "runnable_synthetic_engineering_only":
        raise AffectShadowError(
            "active_candidate_unavailable", "当前影子候选模型未通过工程准入", 409
        )
    timestamp = now_iso()
    model_id = new_id("omv")
    with get_connection() as conn:
        require_benchmark_enabled(lock_benchmark_runtime(conn))
        existing = conn.execute(
            "SELECT * FROM offline_model_versions "
            "WHERE candidate_id = ? AND model_version = ? AND asset_manifest_hash = ?",
            (candidate["id"], candidate["version"], snapshot["asset_manifest_hash"]),
        ).fetchone()
        if existing:
            return _decode_version(existing)
        conn.execute(
            "INSERT INTO offline_model_versions "
            "(id, candidate_id, model_version, registry_version, lexicon_hash, "
            "threshold_hash, feature_version, code_commit, dataset_id, dataset_hash, "
            "schema_version, asset_manifest_hash, limitations_json, status, created_by, created_at) "
            "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'registered_shadow_only', ?, ?)",
            (
                model_id,
                candidate["id"],
                candidate["version"],
                snapshot["registry_version"],
                snapshot["lexicon_hash"],
                snapshot["threshold_hash"],
                snapshot["feature_version"],
                snapshot["code_commit"],
                snapshot["dataset_id"],
                snapshot["dataset_hash"],
                snapshot["schema_version"],
                snapshot["asset_manifest_hash"],
                json_dumps(registry["model_card"]["known_limitations"]),
                actor["id"],
                timestamp,
            ),
        )
        write_audit_log(
            conn,
            "offline_model_version_registered",
            actor["id"],
            "offline_model_version",
            model_id,
            {
                "candidate_id": candidate["id"],
                "asset_manifest_hash": snapshot["asset_manifest_hash"],
                "raw_text_included": False,
                "participant_effect_allowed": False,
            },
        )
        conn.commit()
        row = conn.execute(
            "SELECT * FROM offline_model_versions WHERE id = ?", (model_id,)
        ).fetchone()
    return _decode_version(row)


def list_model_versions() -> dict:
    with get_connection() as conn:
        rows = conn.execute(
            "SELECT * FROM offline_model_versions ORDER BY created_at DESC LIMIT 50"
        ).fetchall()
    return {
        "items": [_decode_version(row) for row in rows],
        "boundary_notice": _content_json("affect_shadow_execution_policy.json")[
            "boundary_notice"
        ],
    }


def _assert_assets_unchanged(model: dict, snapshot: dict) -> None:
    comparisons = {
        "registry_version": model["registry_version"],
        "lexicon_hash": model["lexicon_hash"],
        "threshold_hash": model["threshold_hash"],
        "feature_version": model["feature_version"],
        "code_commit": model["code_commit"],
        "dataset_id": model["dataset_id"],
        "dataset_hash": model["dataset_hash"],
        "schema_version": model["schema_version"],
        "asset_manifest_hash": model["asset_manifest_hash"],
    }
    drift = [
        key for key, expected in comparisons.items() if snapshot.get(key) != expected
    ]
    if drift:
        raise AffectShadowError(
            "shadow_asset_drift",
            "模型、内容、数据或数据库契约发生漂移，影子执行已停止",
            409,
            {"drift_fields": drift},
        )


def _dictionary_terms(payload: dict) -> dict[str, list[str]]:
    terms: dict[str, list[str]] = {}
    for item in payload["terms"]:
        terms.setdefault(str(item["category"]), []).append(str(item["word"]))
    return terms


def read_model_control(conn) -> dict:
    row = conn.execute("SELECT * FROM offline_model_runtime_controls WHERE id = 'global'").fetchone()
    if row:
        return row_to_dict(row)
    return {
        "id": "global",
        "mode": "shadow",
        "active_model_version_id": None,
        "active_threshold_hash": None,
        "version": 0,
        "reason": "initial_shadow_default",
        "changed_by": "system",
        "changed_at": None,
    }


def _check_shadow_runtime(conn, model, *, expected_version=None) -> int:
    control = read_model_control(conn)
    if control["mode"] != "shadow":
        raise AffectShadowError("shadow_runtime_inactive", "模型运行已停用或只读降级，仍可查阅历史结果", 409)
    version = int(control["version"])
    if expected_version is not None and version != expected_version:
        raise AffectShadowError("shadow_runtime_changed", "计算期间运行配置已更改，请重新核验", 409)
    if (
        control.get("active_model_version_id") not in (None, model["id"])
        or control.get("active_threshold_hash") not in (None, model["threshold_hash"])
    ):
        raise AffectShadowError("shadow_runtime_mismatch", "仅允许使用当前登记的模型与阈值", 409)
    return version


def run_shadow(actor: dict, model_version_id: str, parent_run_id: str | None = None) -> dict:
    require_benchmark_enabled()
    with get_connection() as conn:
        row = conn.execute(
            "SELECT * FROM offline_model_versions WHERE id = ?", (model_version_id,)
        ).fetchone()
        if parent_run_id:
            parent = conn.execute(
                "SELECT id, model_version_id FROM offline_model_shadow_runs "
                "WHERE id = ? AND (? IN ('admin', 'supervisor') OR created_by = ?)",
                (parent_run_id, actor["role"], actor["id"]),
            ).fetchone()
            if not parent:
                raise AffectShadowError(
                    "shadow_run_not_found", "待回放运行不存在", 404
                )
            if parent["model_version_id"] != model_version_id:
                raise AffectShadowError(
                    "shadow_replay_model_mismatch",
                    "回放必须使用父运行登记的模型版本",
                    409,
                )
        if not row:
            raise AffectShadowError("model_version_not_found", "模型版本不存在", 404)
        model = _decode_version(row)
        runtime_version = _check_shadow_runtime(conn, model)
    snapshot, registry, dataset, lexicon = _load_assets(model["code_commit"])
    _assert_assets_unchanged(model, snapshot)
    policy = _content_json("affect_shadow_execution_policy.json")
    if (
        policy.get("active_candidate_id") != model["candidate_id"]
        or policy.get("allowed_data_classes") != ["synthetic"]
        or any(policy.get(key) is not False for key in (
            "participant_effect_allowed", "feedback_write_allowed",
            "training_card_write_allowed", "raw_text_persistence_allowed",
        ))
    ):
        raise AffectShadowError("shadow_policy_mismatch", "影子运行策略已变更，需重新核验", 409)
    selected, queue = evaluate_shadow_candidate(
        dataset["cases"], _dictionary_terms(lexicon), registry, model["candidate_id"]
    )
    expected_unknown = int(selected["metrics"]["unknown_count"])
    if len(queue) != expected_unknown:
        raise AffectShadowError("shadow_queue_mismatch", "复核队列与模型弃答数量不匹配，未保存", 409)
    sample_count = int(selected["metrics"]["sample_count"])
    known_count = max(0, sample_count - expected_unknown)
    unknown_rate = round(expected_unknown / sample_count, 4) if sample_count else 0.0
    reported_coverage_rate = float(selected["metrics"]["coverage_rate"])
    computed_coverage_rate = round(known_count / sample_count, 4) if sample_count else 0.0
    coverage_rate_gap = round(reported_coverage_rate - computed_coverage_rate, 4)
    coverage_rate_consistent = abs(coverage_rate_gap) <= 0.0001
    review_reason_counts = dict(sorted(Counter(item["reason"] for item in queue).items()))
    result = {
        "sample_count": sample_count,
        "known_count": known_count,
        "coverage_rate": reported_coverage_rate,
        "computed_coverage_rate": computed_coverage_rate,
        "coverage_rate_gap": coverage_rate_gap,
        "coverage_rate_consistent": coverage_rate_consistent,
        "unknown_count": expected_unknown,
        "unknown_rate": unknown_rate,
        "review_queue_count": len(queue),
        "review_queue_rate": round(len(queue) / sample_count, 4) if sample_count else 0.0,
        "review_reason_counts": review_reason_counts,
        "limitations": model["limitations"],
        "model_version": model["model_version"],
        "summary_text": (
            f"合成测试 {sample_count} 条：可覆盖 {known_count} 条，"
            f"未知 {expected_unknown} 条，人工复核队列 {len(queue)} 条。"
        ),
        "next_check_text": (
            "覆盖率与未知数分母不一致，先停止版本比较并核对评测产物。"
            if not coverage_rate_consistent
            else "先按原因分布复核未知案例，再比较模型版本；不得据此影响参与者反馈。"
            if queue
            else "继续用固定合成集回放并核对版本漂移。"
        ),
        "boundary_notice": policy["boundary_notice"],
    }
    timestamp = now_iso()
    run_id = new_id("osr")
    artifact_hash = hashlib.sha256(
        json_dumps(
            {
                "model_version_id": model_version_id,
                "input_snapshot_hash": dataset["case_hash"],
                "result": result,
                "review_queue": queue,
                "parent_run_id": parent_run_id,
            }
        ).encode("utf-8")
    ).hexdigest()
    with get_connection() as conn:
        require_benchmark_enabled(lock_benchmark_runtime(conn))
        _check_shadow_runtime(conn, model, expected_version=runtime_version)
        conn.execute(
            "INSERT INTO offline_model_shadow_runs "
            "(id, model_version_id, parent_run_id, input_snapshot_hash, result_json, "
            "artifact_hash, status, raw_text_included, participant_effect_allowed, created_by, created_at) "
            "VALUES (?, ?, ?, ?, ?, ?, 'completed_shadow_only', 0, 0, ?, ?)",
            (
                run_id,
                model_version_id,
                parent_run_id,
                dataset["case_hash"],
                json_dumps(result),
                artifact_hash,
                actor["id"],
                timestamp,
            ),
        )
        for item in queue:
            if not SYNTHETIC_CASE_PATTERN.fullmatch(item["case_id"]):
                raise AffectShadowError(
                    "review_case_identifier_invalid",
                    "人工复核队列只允许合成案例代号",
                )
            conn.execute(
                "INSERT INTO offline_model_review_queue "
                "(id, shadow_run_id, case_id, reason, status, raw_text_included, created_at) "
                "VALUES (?, ?, ?, ?, 'pending', 0, ?)",
                (new_id("omq"), run_id, item["case_id"], item["reason"], timestamp),
            )
        write_audit_log(
            conn,
            "offline_model_shadow_run_created",
            actor["id"],
            "offline_model_shadow_run",
            run_id,
            {
                "model_version_id": model_version_id,
                "parent_run_id": parent_run_id,
                "input_snapshot_hash": dataset["case_hash"],
                "raw_text_included": False,
                "participant_effect_allowed": False,
            },
        )
        conn.commit()
        saved = conn.execute(
            "SELECT * FROM offline_model_shadow_runs WHERE id = ?", (run_id,)
        ).fetchone()
    return _decode_run(saved)


def list_shadow_runs(actor: dict) -> dict:
    scope = "" if actor["role"] in {"admin", "supervisor"} else " WHERE created_by = ?"
    params = () if not scope else (actor["id"],)
    with get_connection() as conn:
        rows = conn.execute(
            f"SELECT * FROM offline_model_shadow_runs{scope} "
            "ORDER BY created_at DESC LIMIT 100",
            params,
        ).fetchall()
    return {"items": [_decode_run(row) for row in rows]}


def list_review_queue(actor: dict, *, offset: int = 0, limit: int = 200) -> dict:
    try:
        offset, limit = int(offset), int(limit)
        if not 0 <= offset <= 2**63 - 1 or limit < 1:
            raise ValueError
    except (ValueError, TypeError, OverflowError) as exc:
        raise AffectShadowError("benchmark_page_invalid", "请提供非负偏移量和正整数页大小") from exc
    limit = min(limit, 200)
    scope = (
        " FROM offline_model_review_queue q "
        "JOIN offline_model_shadow_runs r ON r.id = q.shadow_run_id "
        "WHERE (? IN ('admin', 'supervisor') OR r.created_by = ?) "
    )
    params = (actor["role"], actor["id"])
    with get_connection() as conn:
        if getattr(conn, "provider", None) != "mysql":
            conn.execute("BEGIN")
        total = conn.execute("SELECT COUNT(*) AS total" + scope, params).fetchone()["total"]
        rows = rows_to_dicts(
            conn.execute(
                "SELECT q.id, q.shadow_run_id, q.case_id, q.reason, q.status, "
                "q.raw_text_included, q.created_at" + scope +
                "ORDER BY q.created_at DESC, q.id DESC LIMIT ? OFFSET ?",
                (*params, limit, offset),
            ).fetchall()
        )
    return {
        "items": rows,
        "total": total,
        "offset": offset,
        "limit": limit,
        "raw_text_included": False,
        "participant_identifiers_included": False,
    }
