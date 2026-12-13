"""Evidence-only release gate for affect computation.

This service can assemble and audit a gate package. It never activates a model
runtime or turns an engineering result into a production approval.
"""

from __future__ import annotations

import hashlib
import json
import re

from flask import current_app

from database import (
    get_connection,
    json_dumps,
    json_loads,
    new_id,
    now_iso,
    row_to_dict,
    rows_to_dicts,
    write_audit_log,
)
from services.affect_shadow_service import AffectShadowError, _content_json
from services.offline_benchmark_service import lock_benchmark_runtime


SHA256_PATTERN = re.compile(r"^[0-9a-f]{64}$")


def _policy() -> dict:
    policy = _content_json("affect_release_gate_policy.json")
    machine = {"abstention_review_and_rollback", "non_diagnostic_output_boundary"}
    external = {
        "data_rights_approval", "annotation_manual_and_double_annotation",
        "independent_test_and_local_validity", "test_cloud_shadow", "accountable_owner_approval",
    }
    # Never turn an incomplete configuration into an empty, trivially passing checklist.
    for key, required in (("gate_order", machine | external), ("machine_gates", machine),
                          ("human_or_external_gates", external)):
        items = policy.get(key)
        if (not isinstance(items, list) or len(items) != len(required)
                or not all(isinstance(item, str) for item in items) or set(items) != required):
            raise AffectShadowError("benchmark_content_invalid", "检查门禁配置不完整", 503)
    prohibited = policy.get("prohibited_outputs")
    if (
        not isinstance(prohibited, list) or not all(isinstance(value, str) for value in prohibited)
        or not {"clinical_diagnosis", "participant_visible_individual_risk_prediction",
                "personality_labeling", "relationship_quality_ranking"}.issubset(prohibited)
        or not isinstance(policy.get("version"), str) or not policy["version"].strip()
        or not isinstance(policy.get("boundary_notice"), str) or not policy["boundary_notice"].strip()
        or policy.get("runtime_activation_allowed") is not False
        or policy.get("temporary_showcase_privilege_counts_as_approval") is not False
        or policy.get("simulated_agent_counts_as_human_signoff") is not False
    ):
        raise AffectShadowError("benchmark_content_invalid", "检查门禁政策有误", 503)
    return policy


def _decode_run(row) -> dict:
    item = row_to_dict(row)
    item["checks"] = json_loads(item.pop("checks_json"), [])
    item["blockers"] = json_loads(item.pop("blockers_json"), [])
    item["runtime_activation_allowed"] = bool(item["runtime_activation_allowed"])
    item["production_release_approved"] = bool(item["production_release_approved"])
    return item


def _formal_fields(item: dict) -> bool:
    """Reject explicit simulation markers; metadata alone never verifies a human signature."""
    for field in ("signer_name", "evidence_type", "source_environment"):
        text = item.get(field)
        if not isinstance(text, str) or not text.strip():
            return False
        if text.strip().casefold() in {
            "demo", "synthetic", "simulated", "simulated_agent", "showcase", "模拟agent", "演示", "合成",
        }:
            return False
    return len(item["signer_name"].strip()) >= 2


def _external_evidence(conn, policy: dict) -> dict[str, list[dict]]:
    rows = conn.execute(
        """SELECT id, gate_id, evidence_hash, evidence_type, signer_name, source_environment,
                  recorded_at, simulated_agent
           FROM offline_model_release_evidence
           WHERE simulated_agent = 0 ORDER BY recorded_at DESC, id DESC"""
    ).fetchall()
    grouped: dict[str, list[dict]] = {}
    for item in rows_to_dicts(rows):
        if (
            item["gate_id"] not in policy["human_or_external_gates"]
            or not SHA256_PATTERN.fullmatch(str(item["evidence_hash"]))
            or not _formal_fields(item)
        ):
            continue
        item["simulated_agent"] = False
        grouped.setdefault(item["gate_id"], []).append(item)
    return grouped


def _machine_checks(policy: dict) -> dict[str, bool]:
    candidate = _content_json("affect_model_candidate_registry.json")
    monitor = _content_json("affect_monitoring_policy.json")
    governance = _content_json("task37_data_use_governance.json")
    try:
        prohibited = governance["domains"]["affective_computing"]["prohibited_uses"]
        required = policy["prohibited_outputs"]
        abstention = candidate["abstention_policy"]
        actions = monitor["rollback_actions"]
        if not isinstance(abstention, dict) or not all(
            isinstance(items, list) and items and all(isinstance(item, str) and item.strip() for item in items)
            for items in (prohibited, required, actions, abstention.get("reasons"))
        ):
            raise ValueError
    except (KeyError, TypeError, ValueError) as exc:
        raise AffectShadowError("benchmark_content_invalid", "检查门禁所需政策不完整", 503) from exc
    return {
        "abstention_review_and_rollback": bool(abstention.get("reasons"))
        and "unknown_human_review" == abstention.get("outcome")
        and {"model_rollback", "threshold_rollback", "full_disable"}.issubset(
            set(actions)
        ),
        "non_diagnostic_output_boundary": set(required).issubset(prohibited),
    }


def _package_payload(policy: dict, evidence: dict) -> dict:
    machine = _machine_checks(policy)
    checks = []
    blockers = []
    for gate_id in policy["gate_order"]:
        if gate_id in machine:
            passed = machine[gate_id]
            source = "machine_contract"
        else:
            passed = bool(evidence.get(gate_id))
            source = "external_evidence"
        check = {
            "gate_id": gate_id,
            "passed": passed,
            "source": source,
            "evidence_count": len(evidence.get(gate_id, [])),
        }
        checks.append(check)
        if not passed:
            blockers.append(gate_id)
    status = (
        "ready_for_separate_release_decision"
        if not blockers
        else "blocked_external_gates"
    )
    return {
        "policy_version": policy["version"],
        "status": status,
        "checks": checks,
        "blockers": blockers,
        "runtime_activation_allowed": False,
        "production_release_approved": False,
    }


def _digest(payload: dict, evidence: dict | None = None) -> str:
    # Old v1 packages covered the checklist only. New ones also bind the precise evidence used.
    if evidence is None:
        text = json_dumps(payload)
    else:
        text = json.dumps({"schema": "a07-evidence-v2", "payload": payload, "evidence": evidence},
                          sort_keys=True, ensure_ascii=False, separators=(",", ":"))
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def build_release_gate(actor: dict) -> dict:
    policy = _policy()
    run_id = new_id("org")
    with get_connection() as conn:
        lock_benchmark_runtime(conn)
        evidence = _external_evidence(conn, policy)
        payload = _package_payload(policy, evidence)
        artifact_hash = _digest(payload, evidence)
        status, checks, blockers = payload["status"], payload["checks"], payload["blockers"]
        timestamp = now_iso()
        conn.execute(
            "INSERT INTO offline_model_release_gate_runs "
            "(id, status, checks_json, blockers_json, artifact_hash, "
            "runtime_activation_allowed, production_release_approved, "
            "generated_by, generated_at) VALUES (?, ?, ?, ?, ?, 0, 0, ?, ?)",
            (
                run_id,
                status,
                json_dumps(checks),
                json_dumps(blockers),
                artifact_hash,
                actor["id"],
                timestamp,
            ),
        )
        write_audit_log(
            conn,
            "offline_model_release_gate_generated",
            actor["id"],
            "offline_model_release_gate",
            run_id,
            {
                "status": status,
                "blockers": blockers,
                "runtime_activation_allowed": False,
                "production_release_approved": False,
            },
        )
        conn.commit()
        row = conn.execute(
            "SELECT * FROM offline_model_release_gate_runs WHERE id = ?",
            (run_id,),
        ).fetchone()
    result = _decode_run(row)
    result["policy_version"] = policy["version"]
    result["boundary_notice"] = policy["boundary_notice"]
    result["temporary_showcase_privilege_counts_as_approval"] = False
    result["simulated_agent_counts_as_human_signoff"] = False
    return result


def _current_package(row, policy: dict, evidence: dict) -> dict | None:
    if row is None or row["runtime_activation_allowed"] != 0 or row["production_release_approved"] != 0:
        return None
    try:
        item = _decode_run(row)
    except (TypeError, ValueError, RecursionError):
        return None
    expected = _package_payload(policy, evidence)
    for field in ("status", "checks", "blockers"):
        if json_dumps(item[field]) != json_dumps(expected[field]):
            return None
    if item["artifact_hash"] == _digest(expected, evidence):
        return item
    # A legacy digest cannot substantiate replaced evidence with the same counts.
    if item["artifact_hash"] == _digest(expected) and not evidence:
        return item
    return None


def release_gate_status() -> dict:
    policy = _policy()
    with get_connection() as conn:
        if getattr(conn, "provider", None) != "mysql":
            conn.execute("BEGIN")
        row = conn.execute(
            "SELECT * FROM offline_model_release_gate_runs "
            "ORDER BY generated_at DESC, id DESC LIMIT 1"
        ).fetchone()
        evidence = _external_evidence(conn, policy)
    latest = _current_package(row, policy, evidence)
    # Ready means the package is current, never that production is approved.
    gate_state = "not_generated" if row is None else "ready"
    stale_reason = None
    if row is not None and latest is None:
        gate_state = "stale"
        stale_reason = "已有历史检查包，但当前证据或摘要无法核实，请重新生成。"
    notice = policy["boundary_notice"] + (stale_reason or "")
    return {
        "policy_version": policy["version"],
        "gate_state": gate_state,
        "stale_reason": stale_reason,
        "latest": latest,
        "evidence": evidence,
        "runtime_activation_allowed": False,
        "production_release_approved": False,
        "boundary_notice": notice,
    }


def record_external_evidence(actor: dict, payload: dict) -> dict:
    if actor.get("original_role", actor.get("role")) != "admin":
        raise AffectShadowError("forbidden", "登记正式证据需要管理员本人权限", 403)
    policy = _policy()
    gate_id = str(payload.get("gate_id") or "").strip()
    if gate_id not in policy["human_or_external_gates"]:
        raise AffectShadowError("release_gate_invalid", "该门禁不接受外部证据")
    if payload.get("simulated_agent") is not False:
        raise AffectShadowError(
            "simulated_signoff_forbidden", "模拟Agent不能作为真人签字"
        )
    evidence_hash = str(payload.get("evidence_hash") or "").strip().lower()
    if not isinstance(payload.get("evidence_hash"), str) or not SHA256_PATTERN.fullmatch(evidence_hash):
        raise AffectShadowError("evidence_hash_invalid", "证据必须提供SHA-256哈希")
    if (
        not _formal_fields(payload)
        or not isinstance(payload.get("notes", ""), str) or len(payload.get("notes", "").strip()) > 500
    ):
        raise AffectShadowError("release_evidence_incomplete", "请提供正式证据类型、签字人和来源环境，备注不超过500字")
    fields = {
        "evidence_type": payload["evidence_type"].strip(),
        "signer_name": payload["signer_name"].strip(),
        "source_environment": payload["source_environment"].strip(),
        "notes": payload.get("notes", "").strip(),
        "recorded_by": actor["id"],
    }
    with get_connection() as conn:
        lock_benchmark_runtime(conn)
        lock = " FOR UPDATE" if getattr(conn, "provider", None) == "mysql" else ""
        admin = conn.execute(
            "SELECT id FROM users WHERE id = ? AND role = 'admin' AND status = 'active'" + lock,
            (actor["id"],),
        ).fetchone()
        if admin is None:
            raise AffectShadowError("forbidden", "登记前请重新核实管理员本人权限", 403)
        existing = conn.execute(
            """SELECT id, gate_id, evidence_hash, evidence_type, signer_name,
                      source_environment, notes, simulated_agent, recorded_by, recorded_at
               FROM offline_model_release_evidence WHERE gate_id = ? AND evidence_hash = ?""",
            (gate_id, evidence_hash),
        ).fetchone()
        if existing is not None:
            if existing["simulated_agent"] != 0 or any(existing[k] != v for k, v in fields.items()):
                raise AffectShadowError("release_gate_invalid", "该证据已登记，不能覆盖原有记录", 409)
            return {**row_to_dict(existing), "simulated_agent": False, "production_release_approved": False}
        evidence_id = new_id("ore")
        timestamp = now_iso()
        conn.execute(
            "INSERT INTO offline_model_release_evidence "
            "(id, gate_id, evidence_hash, evidence_type, signer_name, "
            "source_environment, notes, simulated_agent, recorded_by, recorded_at) "
            "VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?)",
            (
                evidence_id,
                gate_id,
                evidence_hash,
                fields["evidence_type"],
                fields["signer_name"],
                fields["source_environment"],
                fields["notes"],
                actor["id"],
                timestamp,
            ),
        )
        write_audit_log(
            conn,
            "offline_model_release_evidence_recorded",
            actor["id"],
            "offline_model_release_evidence",
            evidence_id,
            {
                "gate_id": gate_id,
                "evidence_hash": evidence_hash,
                "simulated_agent": False,
                "runtime_activation_allowed": False,
            },
        )
        conn.commit()
        row = conn.execute(
            "SELECT * FROM offline_model_release_evidence WHERE id = ?",
            (evidence_id,),
        ).fetchone()
    result = row_to_dict(row)
    result["simulated_agent"] = False
    result["production_release_approved"] = False
    return result
