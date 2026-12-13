"""Synthetic drift, fairness and rollback drills for registered affect models."""

from __future__ import annotations

import hashlib
import json

from flask import current_app

from database import (
    get_connection,
    json_dumps,
    json_loads,
    new_id,
    now_iso,
    row_to_dict,
    write_audit_log,
)
from services.affect_shadow_service import AffectShadowError, read_model_control
from services.offline_benchmark_service import lock_benchmark_runtime


SCENARIO_VALUES = {
    "baseline": {},
    "input_length_shift": {"mean_input_length_delta": 0.62},
    "label_distribution_shift": {"label_distribution_jsd": 0.31},
    "colloquial_style_shift": {"colloquial_style_rate_delta": 0.36},
    "missingness_spike": {"missing_rate": 0.34},
    "abstention_spike": {"abstention_rate": 0.57},
    "subgroup_error_gap": {"maximum_subgroup_error_gap": 0.29},
    "human_overturn_spike": {"human_overturn_rate": 0.39},
    "provider_exception": {"provider_exception_rate": 0.18},
}
BASELINE_METRICS = {
    "mean_input_length_delta": 0.04,
    "label_distribution_jsd": 0.03,
    "colloquial_style_rate_delta": 0.05,
    "missing_rate": 0.0,
    "abstention_rate": 0.11,
    "maximum_subgroup_error_gap": 0.06,
    "human_overturn_rate": 0.0,
    "provider_exception_rate": 0.0,
}
RUNTIME_ACTIONS = {
    "model_rollback",
    "threshold_rollback",
    "readonly_degrade",
    "full_disable",
}


def _policy() -> dict:
    path = current_app.config["CONTENT_DIR"] / "affect_monitoring_policy.json"
    return json.loads(path.read_text(encoding="utf-8"))


def _decode_monitor(row) -> dict:
    item = row_to_dict(row)
    item["metrics"] = json_loads(item.pop("metrics_json"), {})
    item["triggers"] = json_loads(item.pop("triggers_json"), [])
    return item


def get_monitoring_status() -> dict:
    with get_connection() as conn:
        rows = conn.execute(
            "SELECT * FROM offline_model_monitor_runs ORDER BY created_at DESC LIMIT 20"
        ).fetchall()
        control = read_model_control(conn)
    policy = _policy()
    return {
        "policy_version": policy["version"],
        "runtime_control": control,
        "recent_runs": [_decode_monitor(row) for row in rows],
        "participant_feedback_dependency": False,
        "training_card_dependency": False,
        "group_difference_interpretation": policy["group_difference_interpretation"],
        "boundary_notice": policy["boundary_notice"],
    }


def _set_control(
    conn,
    actor: dict,
    *,
    mode: str,
    model_version_id: str | None,
    threshold_hash: str | None,
    reason: str,
    expected_version: int | None = None,
) -> dict:
    """Caller holds the benchmark lock. Keep the state change and its audit atomic."""
    current = read_model_control(conn)
    if expected_version is not None and expected_version != int(current["version"]):
        raise AffectShadowError("runtime_version_conflict", "运行控制已变化，请刷新后重试", 409)
    requested_mode = mode
    if mode != "shadow":
        # Only an explicit rollback to a registered model can lift a full stop.
        if current["mode"] == "off":
            mode = "off"
        model_version_id = current["active_model_version_id"]
        threshold_hash = current["active_threshold_hash"]
    version = int(current["version"]) + 1
    values = (mode, model_version_id, threshold_hash, version, reason, actor["id"], now_iso())
    if current["changed_at"] is None:
        conn.execute(
            "INSERT INTO offline_model_runtime_controls "
            "(id, mode, active_model_version_id, active_threshold_hash, version, reason, changed_by, changed_at) "
            "VALUES ('global', ?, ?, ?, ?, ?, ?, ?)",
            values,
        )
    else:
        updated = conn.execute(
            "UPDATE offline_model_runtime_controls SET mode = ?, active_model_version_id = ?, "
            "active_threshold_hash = ?, version = ?, reason = ?, changed_by = ?, changed_at = ? "
            "WHERE id = 'global' AND version = ?",
            (*values, current["version"]),
        )
        if updated.rowcount != 1:
            raise AffectShadowError("runtime_version_conflict", "运行控制已变化，请刷新后重试", 409)
    write_audit_log(
        conn,
        "offline_model_runtime_changed",
        actor["id"],
        "offline_model_runtime",
        "global",
        {
            "from_mode": current["mode"],
            "requested_mode": requested_mode,
            "to_mode": mode,
            "version": version,
            "reason": reason,
            "participant_feedback_changed": False,
            "training_cards_changed": False,
        },
    )
    return read_model_control(conn)


def run_monitor_drill(actor: dict, scenario: str, model_version_id: str | None) -> dict:
    policy = _policy()
    if scenario not in SCENARIO_VALUES:
        raise AffectShadowError(
            "monitor_scenario_invalid", "未知的合成漂移或异常演练场景"
        )
    if model_version_id:
        with get_connection() as conn:
            exists = conn.execute(
                "SELECT id FROM offline_model_versions WHERE id = ?",
                (model_version_id,),
            ).fetchone()
        if not exists:
            raise AffectShadowError("model_version_not_found", "模型版本不存在", 404)
    metrics = {**BASELINE_METRICS, **SCENARIO_VALUES[scenario]}
    triggers = []
    gate_status = "green"
    for metric, value in metrics.items():
        thresholds = policy["metrics"][metric]
        if float(value) >= float(thresholds["red"]):
            level = "red"
            gate_status = "red_stopped"
        elif float(value) >= float(thresholds["yellow"]):
            level = "yellow"
            if gate_status == "green":
                gate_status = "yellow_review"
        else:
            continue
        triggers.append(
            {
                "metric": metric,
                "value": value,
                "level": level,
                "threshold": thresholds[level],
            }
        )
    timestamp = now_iso()
    run_id = new_id("omr")
    artifact_hash = hashlib.sha256(
        json_dumps(
            {
                "policy_version": policy["version"],
                "scenario": scenario,
                "model_version_id": model_version_id,
                "metrics": metrics,
                "triggers": triggers,
                "gate_status": gate_status,
            }
        ).encode("utf-8")
    ).hexdigest()
    with get_connection() as conn:
        lock_benchmark_runtime(conn)
        conn.execute(
            "INSERT INTO offline_model_monitor_runs "
            "(id, scenario, model_version_id, metrics_json, triggers_json, gate_status, "
            "artifact_hash, contains_real_data, created_by, created_at) "
            "VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?)",
            (
                run_id,
                scenario,
                model_version_id,
                json_dumps(metrics),
                json_dumps(triggers),
                gate_status,
                artifact_hash,
                actor["id"],
                timestamp,
            ),
        )
        write_audit_log(
            conn,
            "offline_model_monitor_drill",
            actor["id"],
            "offline_model_monitor_run",
            run_id,
            {
                "scenario": scenario,
                "gate_status": gate_status,
                "contains_real_data": False,
            },
        )
        if gate_status in {"red_stopped", "yellow_review"}:
            red = gate_status == "red_stopped"
            control = _set_control(
                conn,
                actor,
                mode="off" if red else "readonly_degraded",
                model_version_id=None,
                threshold_hash=None,
                reason=f"{'red' if red else 'yellow'}_monitor_trigger:{scenario}",
            )
        else:
            control = read_model_control(conn)
        saved = conn.execute(
            "SELECT * FROM offline_model_monitor_runs WHERE id = ?", (run_id,)
        ).fetchone()
        conn.commit()
    result = _decode_monitor(saved)
    result["runtime_control"] = control
    result["boundary_notice"] = policy["boundary_notice"]
    return result


def apply_runtime_action(actor: dict, action: str, data: dict) -> dict:
    if action not in RUNTIME_ACTIONS:
        raise AffectShadowError("runtime_action_invalid", "未知的模型回滚动作")
    expected_version = data.get("expected_version")
    if "expected_version" in data and (type(expected_version) is not int or expected_version < 0):
        raise AffectShadowError("runtime_version_invalid", "预期版本应为非负整数")
    reason = data.get("reason")
    reason = reason.strip() if isinstance(reason, str) else ""
    max_length = 191 - len(action) - 1  # Stored as action:reason.
    if not 5 <= len(reason) <= max_length:
        raise AffectShadowError("runtime_reason_invalid", f"回滚原因需为5至{max_length}字")
    model_version_id = str(data.get("model_version_id") or "") or None
    threshold_hash = str(data.get("threshold_hash") or "") or None
    with get_connection() as conn:
        lock_benchmark_runtime(conn)
        if action in {"model_rollback", "threshold_rollback"}:
            row = conn.execute(
                "SELECT id, threshold_hash FROM offline_model_versions WHERE id = ?",
                (model_version_id,),
            ).fetchone()
            if not row:
                raise AffectShadowError("model_version_not_found", "回滚目标模型不存在", 404)
            if action == "threshold_rollback" and threshold_hash != row["threshold_hash"]:
                raise AffectShadowError("threshold_not_registered", "阈值回滚只能选择已登记版本")
            threshold_hash = row["threshold_hash"]
            mode = "shadow"
        else:
            mode = "readonly_degraded" if action == "readonly_degrade" else "off"
        control = _set_control(
            conn,
            actor,
            mode=mode,
            model_version_id=model_version_id,
            threshold_hash=threshold_hash,
            reason=f"{action}:{reason}",
            expected_version=expected_version,
        )
        conn.commit()
        return control
