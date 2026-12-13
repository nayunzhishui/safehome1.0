"""Governed pre-freeze research methodology evidence; never reads outcome rows."""

from __future__ import annotations

import hashlib
import json
import math
import random
from contextlib import contextmanager

from flask import current_app

from database import get_connection, json_dumps, new_id, now_iso, row_to_dict, write_audit_log
from services.methodologymeasure import _measure_entry


SIMULATION_VERSION = "t30-feasibility-sensitivity-v1"


class ResearchMethodologyError(ValueError):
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
            raise ValueError("expected a JSON object")
        # Reject non-finite numbers and malformed Unicode before serving it.
        _canonical_hash(payload)
        return payload
    except (OSError, ValueError, RecursionError) as exc:
        raise ResearchMethodologyError("methodology_content_invalid", f"研究方法内容不可用：{filename}", 503) from exc


def _canonical_hash(payload: dict) -> str:
    rendered = json.dumps(payload, ensure_ascii=False, sort_keys=True, allow_nan=False, separators=(",", ":")).encode("utf-8")
    return hashlib.sha256(rendered).hexdigest()


def _read_control(conn, *, lock: bool = False) -> dict:
    suffix = ""
    if lock:
        if getattr(conn, "provider", None) == "mysql":
            # Reserve a lockable singleton even on a first write under READ COMMITTED.
            conn.execute(
                "INSERT INTO research_methodology_runtime_control (id) VALUES ('global') "
                "ON DUPLICATE KEY UPDATE id = id"
            )
            suffix = " FOR UPDATE"
        else:
            conn.execute("BEGIN IMMEDIATE")
    row = conn.execute(
        "SELECT disabled, changed_at FROM research_methodology_runtime_control WHERE id = 'global'" + suffix
    ).fetchone()
    return dict(row) if row else {}


def _control() -> dict:
    with get_connection() as conn:
        return _read_control(conn)


def _require_enabled(control: dict | None = None) -> None:
    if not current_app.config.get("RESEARCH_METHODOLOGY_WORKBENCH_ENABLED", False):
        raise ResearchMethodologyError("methodology_workbench_disabled", "研究方法工作台已关闭", 409)
    if control is None:
        control = _control()
    if int(control.get("disabled") or 0):
        raise ResearchMethodologyError("methodology_workbench_killed", "研究方法工作台已停用", 503)


def _status(registry: dict, control: dict) -> dict:
    return {
        "status": registry["status"],
        "formal_freeze_recorded": False,
        "confirmatory_analysis_allowed": False,
        "real_outcome_data_accessed": False,
        "workbench_enabled": bool(current_app.config.get("RESEARCH_METHODOLOGY_WORKBENCH_ENABLED")) and not bool(control.get("disabled")),
        "boundary_notice": registry["boundary_notice"],
    }


def get_public_status() -> dict:
    return _status(get_registry(), _control())


def get_config() -> dict:
    registry = get_registry()
    control = _control()
    return {
        **_status(registry, control),
        "registry_version": registry["version"],
        "measure_count": len(registry["measures"]),
        "product_line_count": len(registry["product_lines"]),
        "unresolved_blocker_count": len(registry["unresolved_blockers"]),
        "runtime_control": {"disabled": int(control.get("disabled") or 0), "changed_at": control.get("changed_at")},
    }


def _text(value) -> bool:
    return isinstance(value, str) and bool(value.strip())


def _valid_draft(registry: dict) -> bool:
    """A machine check may fail on an incomplete draft, but never authorize a freeze."""
    if (not _text(registry.get("version")) or registry.get("status") != "draft_before_freeze"
            or not _text(registry.get("boundary_notice"))
            or any(registry.get(key) is not False for key in (
                "formal_freeze_allowed", "real_outcome_data_accessed", "confirmatory_analysis_allowed",
            ))):
        return False
    for name in ("generated_from", "simulation_plan", "longitudinal_plan", "missingness_plan", "analysis_sequence"):
        if not isinstance(registry.get(name), dict):
            return False
    for name in ("measures", "metrics", "product_lines", "signature_requirements", "reporting_standards"):
        rows = registry.get(name)
        if not isinstance(rows, list) or not all(isinstance(item, dict) for item in rows):
            return False
    for name in ("unresolved_blockers", "participant_flow_states"):
        items = registry.get(name)
        if not isinstance(items, list) or not all(_text(item) for item in items):
            return False
    plan = registry["simulation_plan"]
    source = registry["generated_from"]
    signatures = registry["signature_requirements"]
    return (
        type(source.get("outcome_rows_read")) is int and source["outcome_rows_read"] == 0
        and type(plan.get("random_seed")) is int and plan.get("contains_real_data") is False
        and plan.get("power_claim_allowed") is False
        and all(m.get("freeze_status") == "draft_before_freeze" for m in registry["measures"])
        and bool(signatures)
        and all(s.get("status") == "pending_human_signature" and _text(s.get("role"))
                and _text(s.get("evidence_required")) for s in signatures)
        and len({s["role"] for s in signatures}) == len(signatures)
    )


def get_registry() -> dict:
    registry = _content_json("research_methodology_registry.json")
    if not _valid_draft(registry):
        raise ResearchMethodologyError("methodology_content_invalid", "研究方法注册表不符合冻结前草案约束。", 503)
    return registry


def _decode_version(row) -> dict:
    item = row_to_dict(row)
    try:
        registry = json.loads(item.pop("registry_json"))
        valid = (
            isinstance(registry, dict) and _valid_draft(registry)
            and item["status"] == registry["status"] and item["version"] == registry["version"]
            and item["formal_freeze_allowed"] == 0 and item["real_outcome_data_accessed"] == 0
            and _canonical_hash(registry) == item["registry_hash"]
        )
    except (TypeError, ValueError, RecursionError):
        valid = False
    if not valid:
        raise ResearchMethodologyError("methodology_version_immutable", "已保存版本的内容与冻结前登记不符，请核对版本。", 409)
    return {**item, "version_id": item["id"], "registry": registry}


def sync_registry(actor: dict) -> dict:
    _require_enabled()
    registry = get_registry()
    registry_hash = _canonical_hash(registry)
    timestamp = now_iso()
    with get_connection() as conn:
        _require_enabled(_read_control(conn, lock=True))
        existing = conn.execute("SELECT * FROM research_methodology_versions WHERE version = ?", (registry["version"],)).fetchone()
        if existing:
            if existing["registry_hash"] != registry_hash:
                raise ResearchMethodologyError("methodology_version_immutable", "同一研究方法版本的哈希已变化，必须生成新版本", 409)
            return {**_decode_version(existing), "reused": True}
        version_id = new_id("rmv")
        conn.execute(
            """INSERT INTO research_methodology_versions
            (id, version, status, registry_json, registry_hash, formal_freeze_allowed, real_outcome_data_accessed, created_by, created_at)
            VALUES (?, ?, 'draft_before_freeze', ?, ?, 0, 0, ?, ?)""",
            (version_id, registry["version"], json_dumps(registry), registry_hash, actor["id"], timestamp),
        )
        write_audit_log(conn, "research_methodology_registry_synced", actor["id"], "research_methodology_version", version_id, {"registry_hash": registry_hash, "formal_freeze_allowed": False, "real_outcome_data_accessed": False})
        conn.commit()
        row = conn.execute("SELECT * FROM research_methodology_versions WHERE id = ?", (version_id,)).fetchone()
    return {**_decode_version(row), "reused": False}


def list_versions() -> list[dict]:
    with get_connection() as conn:
        rows = conn.execute("SELECT * FROM research_methodology_versions ORDER BY created_at DESC, id DESC").fetchall()
    return [_decode_version(row) for row in rows]


def version_history(*, offset=None, limit=None, summary=None) -> dict:
    # Existing clients request the complete validated registry for every version.
    if offset is None and limit is None and summary is None:
        items = list_versions()
        return {"items": items, "total": len(items)}
    try:
        start = 0 if offset is None else int(offset)
        size = 20 if limit is None else min(int(limit), 100)
        if not 0 <= start <= 2**63 - 1 or size < 1:
            raise ValueError
    except (TypeError, ValueError, OverflowError) as exc:
        raise ResearchMethodologyError("methodology_page_invalid", "请提供非负偏移量和正整数页大小。") from exc
    if summary not in (None, "0", "1", "false", "true"):
        raise ResearchMethodologyError("methodology_page_invalid", "摘要选项应为 0 或 1。")
    brief = summary not in ("0", "false")
    with get_connection() as conn:
        if getattr(conn, "provider", None) != "mysql":
            conn.execute("BEGIN")
        total = conn.execute("SELECT COUNT(*) AS total FROM research_methodology_versions").fetchone()["total"]
        rows = conn.execute(
            "SELECT * FROM research_methodology_versions ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?",
            (size, start),
        ).fetchall()
    items = [_decode_version(row) for row in rows]
    if brief:
        for item in items:
            registry = item.pop("registry")
            item["measure_count"] = len(registry["measures"])
            item["unresolved_blocker_count"] = len(registry["unresolved_blockers"])
    return {"items": items, "total": total, "offset": start, "limit": size, "summary": brief}


def _version(conn, version_id: str | None = None) -> dict:
    if version_id:
        row = conn.execute("SELECT * FROM research_methodology_versions WHERE id = ?", (version_id,)).fetchone()
    else:
        row = conn.execute("SELECT * FROM research_methodology_versions ORDER BY created_at DESC, id DESC LIMIT 1").fetchone()
    if not row:
        raise ResearchMethodologyError("methodology_version_missing", "请先由管理员同步研究方法注册表", 409)
    return _decode_version(row)


def _require_version(version_id: str | None = None) -> dict:
    with get_connection() as conn:
        return _version(conn, version_id)


@contextmanager
def _evidence_commit(version: dict):
    # A stop may arrive while a simulation is running. Serialize just the
    # short evidence commit, never the calculation or the file reads.
    with get_connection() as conn:
        _require_enabled(_read_control(conn, lock=True))
        current = _version(conn, version["id"])
        if current["registry_hash"] != version["registry_hash"]:
            raise ResearchMethodologyError("methodology_version_immutable", "执行期间冻结前登记发生变化。", 409)
        yield conn
        conn.commit()


def _save_evidence_row(
    conn, table: str, prefix: str, columns: list[str], values: list, actor: dict,
    action: str, version_id: str, audit: dict,
) -> str:
    evidence_id, timestamp = new_id(prefix), now_iso()
    placeholders = ", ".join("?" for _ in range(len(columns) + 3))
    names = ", ".join(["id", *columns, "created_by", "created_at"])
    conn.execute(f"INSERT INTO {table} ({names}) VALUES ({placeholders})", (evidence_id, *values, actor["id"], timestamp))
    write_audit_log(conn, action, actor["id"], table, evidence_id, {"version_id": version_id, **audit})
    return evidence_id


def _indexed(rows: list[dict], key: str) -> dict:
    return {item[key]: item for item in rows if isinstance(item, dict) and _text(item.get(key))}


def _complete_rows(rows: list[dict], *fields: str) -> bool:
    return (
        bool(rows) and len(_indexed(rows, "id")) == len(rows)
        and all(_text(row.get(name)) for row in rows for name in fields)
    )


def _measure_matches(worksheet: dict, measure: dict) -> bool:
    # Reuse the generator's pure projection against the configured worksheets.
    # Do not reload its default registry, write files or query participant data.
    try:
        expected = _measure_entry(worksheet)
        return _canonical_hash(expected) == _canonical_hash(measure)
    except (KeyError, AttributeError, ValueError, TypeError, RecursionError):
        return False


def _check_results(registry: dict) -> dict:
    source = _content_json("assessment_worksheets.json")
    worksheets = source.get("worksheets")
    if not isinstance(worksheets, list):
        raise ResearchMethodologyError("methodology_content_invalid", "测评工作表清单不可用。", 503)
    worksheet_ids = _indexed(worksheets, "id")
    measure_ids = _indexed(registry["measures"], "measure_id")
    complete = (
        bool(worksheets) and len(worksheet_ids) == len(worksheets)
        and len(measure_ids) == len(registry["measures"]) and worksheet_ids.keys() == measure_ids.keys()
        and _text(source.get("version"))
        and registry["generated_from"].get("assessment_worksheets_version") == source["version"]
        and all(_measure_matches(row, measure_ids[key]) for key, row in worksheet_ids.items())
    )
    separation = measure_ids.get("regulatory_focus_relationship_18", {}).get("score_separation")
    if not isinstance(separation, dict):
        separation = {}
    hard_checks = {
        "all_worksheets_registered": complete,
        "nine_point_raw_range_is_1_to_9": separation.get("raw_scale") == {"min": 1, "max": 9, "field": "raw_scores_json"},
        "five_point_model_input_separate": (
            separation.get("model_input_scale") == {"min": 1, "max": 5, "field": "transformed_scores_json"}
            and separation.get("transformation_version") == "linear_9_to_5_v1"
        ),
        "nine_point_raw_values_preserved": separation.get("raw_values_preserved") is True,
        "product_lines_have_prohibited_interpretation": _complete_rows(
            registry["product_lines"], "primary_question", "prohibited_interpretation",
        ),
        "metrics_have_denominator_and_dedup": _complete_rows(
            registry["metrics"], "numerator_event", "denominator_event", "deduplication", "window",
        ),
        "between_within_separated": registry.get("longitudinal_plan", {}).get("between_within_separated") is True,
        "real_outcomes_not_accessed": registry.get("real_outcome_data_accessed") is False,
        "formal_freeze_not_auto_granted": registry.get("formal_freeze_allowed") is False,
        "confirmatory_analysis_blocked": registry.get("confirmatory_analysis_allowed") is False,
    }
    blockers = list(registry.get("unresolved_blockers", []))
    return {
        "hard_checks": hard_checks,
        "hard_check_passed": all(hard_checks.values()),
        "worksheet_count": len(worksheet_ids),
        "measure_count": len(measure_ids),
        "unresolved_blockers": blockers,
        "formal_freeze_ready": False,
        "formal_freeze_recorded": False,
        "real_outcome_rows_read": 0,
        "status": "machine_structure_complete_human_freeze_pending" if all(hard_checks.values()) else "machine_structure_failed",
    }


def run_machine_checks(actor: dict, version_id: str | None = None) -> dict:
    _require_enabled()
    version = _require_version(version_id)
    results = _check_results(version["registry"])
    artifact_hash = _canonical_hash(results)
    with _evidence_commit(version) as conn:
        check_id = _save_evidence_row(
            conn,
            "research_methodology_checks", "rmc",
            ["version_id", "check_type", "status", "results_json", "artifact_hash"],
            [version["id"], "pre_freeze_machine_readiness", results["status"], json_dumps(results), artifact_hash],
            actor, "research_methodology_check_run", version["id"], {"status": results["status"], "real_outcome_rows_read": 0},
        )
    return {"id": check_id, "version_id": version["id"], "artifact_hash": artifact_hash, **results}


def _wilson_half_width(successes: int, total: int, z: float = 1.96) -> float:
    proportion = successes / total
    denominator = 1 + z * z / total
    radius = z * math.sqrt((proportion * (1 - proportion) + z * z / (4 * total)) / total) / denominator
    return round(radius, 4)


def _within_person_sensitivity(seed: int) -> dict:
    rng = random.Random(seed)
    estimates = []
    for _ in range(100):
        numerator = denominator = 0.0
        for _participant in range(40):
            intercept = rng.gauss(0, 1)
            xs, ys = [], []
            for wave in range(3):
                x = wave - 1
                y = intercept + 0.2 * x + rng.gauss(0, 0.6)
                xs.append(x); ys.append(y)
            mean_x, mean_y = sum(xs) / 3, sum(ys) / 3
            numerator += sum((x - mean_x) * (y - mean_y) for x, y in zip(xs, ys))
            denominator += sum((x - mean_x) ** 2 for x in xs)
        estimates.append(numerator / denominator)
    mean_estimate = sum(estimates) / len(estimates)
    rmse = math.sqrt(sum((value - 0.2) ** 2 for value in estimates) / len(estimates))
    return {"true_within_slope": 0.2, "mean_recovered_slope": round(mean_estimate, 4), "rmse": round(rmse, 4), "participants": 40, "waves": 3, "replications": 100, "interpretation": "仅验证三波合成设计的估计可恢复性，不构成功效依据。"}


def _cluster_sensitivity(seed: int) -> dict:
    rng = random.Random(seed + 31)
    stabilities = []
    minimum_ratios = []
    for _ in range(100):
        values = [rng.gauss(-1.2, 0.35) for _ in range(40)] + [rng.gauss(1.2, 0.35) for _ in range(40)]
        baseline = [int(value >= 0) for value in values]
        perturbed = [int((value + rng.gauss(0, 0.12)) >= 0) for value in values]
        stabilities.append(sum(a == b for a, b in zip(baseline, perturbed)) / len(values))
        ratio = min(sum(baseline), len(baseline) - sum(baseline)) / len(baseline)
        minimum_ratios.append(ratio)
    return {"mean_assignment_stability": round(sum(stabilities) / len(stabilities), 4), "minimum_cluster_ratio": round(min(minimum_ratios), 4), "replications": 100, "perturbation_sd": 0.12, "interpretation": "只检查合成可分结构，不证明真实人群存在类别或发展轨迹。"}


def _simulation(registry: dict) -> tuple[dict, dict]:
    seed = registry["simulation_plan"]["random_seed"]
    completion_precision = []
    for sample_size in (20, 40, 80):
        successes = round(sample_size * 0.7)
        completion_precision.append({"n": sample_size, "assumed_for_sensitivity_only": 0.7, "wilson_half_width": _wilson_half_width(successes, sample_size)})
    metrics = {
        "contains_real_data": False,
        "real_outcome_rows_read": 0,
        "confirmatory_power_claim": False,
        "completion_precision": completion_precision,
        "attrition_sensitivity": [{"attrition": rate, "starting_n": 80, "effective_n": round(80 * (1 - rate))} for rate in (0.0, 0.2, 0.4)],
        "longitudinal_identifiability": _within_person_sensitivity(seed),
        "cluster_stability": _cluster_sensitivity(seed),
        "unresolved_for_power": ["primary_estimand", "effect_size_or_precision_target", "primary_timepoint", "sample_size_basis"],
        "status": "engineering_feasibility_only_human_design_freeze_pending",
    }
    parameters = {"seed": seed, "simulation_version": SIMULATION_VERSION, "outcome_source": "synthetic_only"}
    return parameters, metrics


def run_simulation(actor: dict, version_id: str | None = None) -> dict:
    _require_enabled()
    version = _require_version(version_id)
    parameters, metrics = _simulation(version["registry"])
    artifact_hash = _canonical_hash({"parameters": parameters, "metrics": metrics})
    with _evidence_commit(version) as conn:
        simulation_id = _save_evidence_row(
            conn,
            "research_methodology_simulation_runs", "rms",
            ["version_id", "simulation_version", "parameters_json", "metrics_json", "artifact_hash", "contains_real_data", "confirmatory_power_claim", "status"],
            [version["id"], SIMULATION_VERSION, json_dumps(parameters), json_dumps(metrics), artifact_hash, 0, 0, metrics["status"]],
            actor, "research_methodology_simulation_run", version["id"], {"contains_real_data": False, "confirmatory_power_claim": False},
        )
    return {"id": simulation_id, "version_id": version["id"], "parameters": parameters, "metrics": metrics, "artifact_hash": artifact_hash, "status": metrics["status"]}


def _verified_record(row) -> dict:
    """Read retained evidence without passing off damaged or non-draft rows as valid."""
    item = dict(row)
    try:
        if "results_json" in item:
            payload = item["results"] = json.loads(item.pop("results_json"))
            valid = (
                item["check_type"] == "pre_freeze_machine_readiness"
                and payload["formal_freeze_recorded"] is False and payload["formal_freeze_ready"] is False
                and payload["real_outcome_rows_read"] == 0 and item["status"] == payload["status"]
            )
        elif "metrics_json" in item:
            params = item["parameters"] = json.loads(item.pop("parameters_json"))
            metrics = item["metrics"] = json.loads(item.pop("metrics_json"))
            payload = {"parameters": params, "metrics": metrics}
            valid = (
                params["simulation_version"] == item["simulation_version"] and params["outcome_source"] == "synthetic_only"
                and item["contains_real_data"] == 0 and metrics["contains_real_data"] is False
                and item["confirmatory_power_claim"] == 0 and metrics["confirmatory_power_claim"] is False
                and metrics["real_outcome_rows_read"] == 0 and item["status"] == metrics["status"]
            )
        else:
            payload = item["package"] = json.loads(item.pop("package_json"))
            valid = (
                item["status"] == payload["status"] == "draft_for_human_signature"
                and item["formal_freeze_recorded"] == 0 and payload["formal_freeze_recorded"] is False
                and payload["confirmatory_analysis_allowed"] is False and payload["real_outcome_rows_read"] == 0
                and payload["signature_placeholders"]
                and all(entry["status"] == "pending_human_signature" for entry in payload["signature_placeholders"])
            )
        if valid and _canonical_hash(payload) == item["artifact_hash"]:
            return item
    except (KeyError, TypeError, ValueError, RecursionError):
        pass
    raise ResearchMethodologyError("methodology_evidence_failed", "保存的草案证据未通过完整性检查，请核对原记录。", 409)


def _package_references(conn, version_id: str, expected_check: str, expected_run: str) -> tuple[dict, dict]:
    check = conn.execute(
        """SELECT id, status, check_type, artifact_hash, results_json
           FROM research_methodology_checks WHERE version_id = ? ORDER BY created_at DESC, id DESC LIMIT 1""",
        (version_id,),
    ).fetchone()
    simulation = conn.execute(
        """SELECT id, status, artifact_hash, simulation_version, parameters_json, metrics_json,
                  contains_real_data, confirmatory_power_claim
           FROM research_methodology_simulation_runs WHERE version_id = ? ORDER BY created_at DESC, id DESC LIMIT 1""",
        (version_id,),
    ).fetchone()
    if not check or not simulation:
        raise ResearchMethodologyError("methodology_evidence_incomplete", "需先完成机器检查和合成仿真", 409)
    check, simulation = _verified_record(check), _verified_record(simulation)
    if (check["status"] != "machine_structure_complete_human_freeze_pending"
            or simulation["status"] != "engineering_feasibility_only_human_design_freeze_pending"
            or check["artifact_hash"] != expected_check or simulation["artifact_hash"] != expected_run):
        raise ResearchMethodologyError("methodology_evidence_failed", "最新证据未通过复算，请核对版本后重新运行。", 409)
    keys = ("id", "status", "artifact_hash")
    return {key: check[key] for key in keys}, {key: simulation[key] for key in keys}


def create_evidence_package(actor: dict, version_id: str | None = None) -> dict:
    _require_enabled()
    version = _require_version(version_id)
    expected_check = _canonical_hash(_check_results(version["registry"]))
    parameters, metrics = _simulation(version["registry"])
    expected_run = _canonical_hash({"parameters": parameters, "metrics": metrics})
    with _evidence_commit(version) as conn:
        check, simulation = _package_references(conn, version["id"], expected_check, expected_run)
        package = {
            "registry_version": version["version"],
            "registry_hash": version["registry_hash"],
            "machine_check": check,
            "synthetic_simulation": simulation,
            "signature_placeholders": version["registry"].get("signature_requirements", []),
            "unresolved_blockers": version["registry"].get("unresolved_blockers", []),
            "status": "draft_for_human_signature",
            "formal_freeze_recorded": False,
            "confirmatory_analysis_allowed": False,
            "real_outcome_rows_read": 0,
            "boundary_notice": "本包只供真人核对和签字；系统不签字、不自动冻结、不解锁主要结果分析。",
        }
        artifact_hash = _canonical_hash(package)
        package_id = _save_evidence_row(
            conn,
            "research_methodology_evidence_packages", "rmep",
            ["version_id", "package_json", "artifact_hash", "status", "formal_freeze_recorded"],
            [version["id"], json_dumps(package), artifact_hash, "draft_for_human_signature", 0],
            actor, "research_methodology_evidence_package_created", version["id"], {"formal_freeze_recorded": False, "real_outcome_rows_read": 0},
        )
    return {"id": package_id, "version_id": version["id"], "artifact_hash": artifact_hash, **package}


def list_evidence(version_id: str | None = None) -> dict:
    # Apply the same selection before each independent latest-50 window.
    scope, params = "", ()
    result = {}
    if version_id is not None:
        if not _text(version_id) or len(version_id.strip()) > 191:
            raise ResearchMethodologyError("methodology_version_missing", "研究方法版本 ID 应为非空字符串。")
        version_id = version_id.strip()
        result["version_id"] = version_id
        scope, params = " WHERE version_id = ?", (version_id,)
    tables = {
        "checks": "research_methodology_checks",
        "simulations": "research_methodology_simulation_runs",
        "packages": "research_methodology_evidence_packages",
    }
    with get_connection() as conn:
        if getattr(conn, "provider", None) != "mysql":
            conn.execute("BEGIN")
        elif version_id is not None:
            # Keep the indexed predicate while rejecting collation-equivalent IDs.
            scope += " AND CAST(version_id AS BINARY) = CAST(? AS BINARY)"
            params = (version_id, version_id)
        for key, table in tables.items():
            rows = conn.execute(
                f"SELECT * FROM {table}{scope} ORDER BY created_at DESC, id DESC LIMIT 50", params
            ).fetchall()
            result[key] = [_verified_record(row) for row in rows]
    return result


def disable_runtime(actor: dict, data: dict) -> dict:
    reason = data.get("reason") if isinstance(data, dict) else None
    reason = reason.strip() if isinstance(reason, str) else ""
    if not 5 <= len(reason) <= 191:
        raise ResearchMethodologyError("disable_reason_invalid", "停用原因需为5至191字")
    with get_connection() as conn:
        existing = _read_control(conn, lock=True)
        timestamp = now_iso()
        if existing:
            conn.execute("UPDATE research_methodology_runtime_control SET disabled = 1, reason = ?, changed_by = ?, changed_at = ? WHERE id = 'global'", (reason, actor["id"], timestamp))
        else:
            conn.execute("INSERT INTO research_methodology_runtime_control (id, disabled, reason, changed_by, changed_at) VALUES ('global', 1, ?, ?, ?)", (reason, actor["id"], timestamp))
        write_audit_log(conn, "research_methodology_workbench_disabled", actor["id"], "research_methodology_runtime", "global", {"reason": reason, "formal_freeze_recorded": False})
        conn.commit()
    return {"disabled": True, "changed_at": timestamp}
