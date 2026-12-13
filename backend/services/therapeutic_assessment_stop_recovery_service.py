"""Unified fail-closed stop, evidence, recovery and rollback controls for T38-F24."""

from __future__ import annotations

import hashlib
import json
from pathlib import Path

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
from services.therapeutic_assessment_safety_service import (
    _runtime_row,
    assert_recovery_clear,
    reserve_runtime,
)
from services.therapeutic_assessment_service import (
    FORMAL_ROLES,
    REVIEW_ROLES,
    TherapeuticAssessmentError,
    _formal_actor,
    _idempotency,
    _lock_actor,
)


OPEN_STATUSES = {"open", "recovery_pending"}


def _policy() -> dict:
    path = (
        Path(current_app.config["CONTENT_DIR"])
        / "therapeutic_assessment_stop_recovery_policy.json"
    )
    return json.loads(path.read_text(encoding="utf-8"))


def _trigger_map(policy: dict) -> dict[str, dict]:
    return {item["id"]: item for item in policy["immediate_pause_triggers"]}


def _assert_formal(actor: dict) -> None:
    if str(actor.get("role") or "") not in FORMAL_ROLES:
        raise TherapeuticAssessmentError(
            "forbidden",
            "停止与恢复内部账本只向正式研究角色开放。",
            403,
        )


def _assert_reviewer(actor: dict) -> None:
    if str(actor.get("role") or "") not in REVIEW_ROLES:
        raise TherapeuticAssessmentError(
            "forbidden",
            "证据核验和恢复需要督导或管理员。",
            403,
        )


def _begin_write(conn, actor: dict) -> None:
    _lock_actor(conn, actor)
    reserve_runtime(conn)


def _present_evidence(item: dict) -> dict:
    return {k: v for k, v in item.items() if k not in {"idempotency_key", "verification_idempotency_key"}}


def _present_incident(item: dict) -> dict:
    result = dict(item)
    result["scopes"] = json_loads(result.pop("scope_json", None), [])
    result.pop("idempotency_key", None)
    result.pop("restore_idempotency_key", None)
    result["reason_text_stored"] = False
    return result


def stop_recovery_status(actor: dict) -> dict:
    actor = _formal_actor(actor)
    policy = _policy()
    formal = str(actor.get("role") or "") in FORMAL_ROLES
    with get_connection() as conn:
        runtime = _runtime_row(conn)
        result = {
            "ordinary_flow_enabled": not bool(runtime["killed"]),
            "participant_message": (
                policy["pause_behavior"]["participant_message"]
                if runtime["killed"]
                else "普通流程当前可用；需要真人处理的内容仍由人工负责。"
            ),
            "reactivation_requires_all_human_gates": True,
            "internal_reason_exposed": False,
        }
        if formal:
            incidents = [
                _present_incident(item)
                for item in rows_to_dicts(
                    conn.execute(
                        """
                        SELECT * FROM therapeutic_assessment_stop_incidents
                        ORDER BY created_at DESC, id DESC
                        """
                    ).fetchall()
                )
            ]
            result.update(
                {
                    "policy_version": policy["version"],
                    "runtime_reason": runtime.get("reason"),
                    "incidents": incidents,
                    "recovery_gates": policy["recovery_gates"],
                    "rollback_matrix": policy["rollback_matrix"],
                    "production_release_approved": False,
                    "temporary_showcase_counts_as_recovery": False,
                }
            )
        write_audit_log(
            conn,
            "therapeutic_assessment_stop_recovery_status_viewed",
            str(actor["id"]),
            "therapeutic_assessment_runtime",
            "global",
            {"formal_view": formal, "ordinary_flow_enabled": result["ordinary_flow_enabled"]},
        )
        conn.commit()
    return result


def report_stop_incident(
    actor: dict,
    payload: dict,
    idempotency_key: str,
) -> tuple[dict, int]:
    actor = _formal_actor(actor)
    _assert_formal(actor)
    key = _idempotency(idempotency_key)
    policy = _policy()
    trigger_code = str(payload.get("trigger_code") or "").strip()
    trigger = _trigger_map(policy).get(trigger_code)
    if trigger is None:
        raise TherapeuticAssessmentError(
            "validation_error", "不支持的立即暂停条件。", 422
        )
    reason = str(payload.get("reason_summary") or "").strip()
    if not reason or len(reason) > 2000:
        raise TherapeuticAssessmentError(
            "validation_error", "需要不超过2000字的内部原因摘要。", 422
        )
    scopes = payload.get("scopes")
    if scopes is None:
        scopes = trigger["default_scopes"]
    if (
        not isinstance(scopes, list)
        or not scopes
        or len(scopes) > 20
        or any(not isinstance(item, str) or not item.strip() for item in scopes)
    ):
        raise TherapeuticAssessmentError(
            "validation_error", "暂停范围必须是有效字符串列表。", 422
        )
    actor_id = str(actor["id"])
    reason_digest = hashlib.sha256(reason.encode("utf-8")).hexdigest()
    normalized_scopes = sorted(set(item.strip() for item in scopes))
    timestamp = now_iso()
    with get_connection() as conn:
        _begin_write(conn, actor)
        replay = conn.execute(
            """
            SELECT * FROM therapeutic_assessment_stop_incidents
            WHERE detected_by = ? AND idempotency_key = ?
            """,
            (actor_id, key),
        ).fetchone()
        if replay is not None:
            item = row_to_dict(replay)
            if (
                item["trigger_code"] != trigger_code
                or item["reason_digest"] != reason_digest
                or json_loads(item.get("scope_json"), []) != normalized_scopes
            ):
                raise TherapeuticAssessmentError(
                    "idempotency_conflict",
                    "该提交标识已用于其它停止事件。",
                    409,
                )
            return _present_incident(item), 200
        incident_id = new_id("ta_stop")
        conn.execute(
            """
            INSERT INTO therapeutic_assessment_stop_incidents (
                id, trigger_code, severity, scope_json, status, reason_digest,
                detected_by, version, idempotency_key, created_at, updated_at
            ) VALUES (?, ?, ?, ?, 'open', ?, ?, 1, ?, ?, ?)
            """,
            (
                incident_id,
                trigger_code,
                trigger["severity"],
                json_dumps(normalized_scopes),
                reason_digest,
                actor_id,
                key,
                timestamp,
                timestamp,
            ),
        )
        conn.execute(
            """
            UPDATE therapeutic_assessment_runtime_control
            SET killed = 1, reason = ?, changed_by = ?, changed_at = ?
            WHERE id = 'global'
            """,
            (trigger_code, actor_id, timestamp),
        )
        write_audit_log(
            conn,
            "therapeutic_assessment_stop_incident_reported",
            actor_id,
            "therapeutic_assessment_stop_incident",
            incident_id,
            {
                "trigger_code": trigger_code,
                "severity": trigger["severity"],
                "scopes": normalized_scopes,
                "reason_digest": reason_digest,
                "raw_reason_stored": False,
            },
        )
        item = row_to_dict(
            conn.execute(
                "SELECT * FROM therapeutic_assessment_stop_incidents WHERE id = ?",
                (incident_id,),
            ).fetchone()
        )
    return _present_incident(item), 201


def _valid_digest(value) -> bool:
    return isinstance(value, str) and len(value) == 64 and all(ch in "0123456789abcdef" for ch in value.lower())


def _reference_digest(reference: str) -> str:
    return hashlib.sha256(reference.encode("utf-8")).hexdigest()


def _matches_record(item: dict, receipt: dict) -> bool:
    """Old audit entries pin the type and file hash, not the reference string."""
    if (
        receipt.get("evidence_id") != item["id"]
        or receipt.get("evidence_type") != item["evidence_type"]
        or receipt.get("artifact_sha256") != item["artifact_sha256"]
    ):
        return False
    if "artifact_ref_sha256" not in receipt:
        return True
    return receipt["artifact_ref_sha256"] == _reference_digest(item["artifact_ref"])


def _verified_gates(conn, incident_id: str, required: list[str]) -> set[str]:
    rows = conn.execute(
        """SELECT id, evidence_type, artifact_ref, artifact_sha256
           FROM therapeutic_assessment_recovery_evidence
           WHERE incident_id = ? AND status = 'verified' AND TRIM(verified_by) <> ''
             AND TRIM(recorded_by) <> '' AND verified_by != recorded_by""",
        (incident_id,),
    ).fetchall()
    receipts = conn.execute(
        """SELECT metadata_json FROM audit_logs
           WHERE action = 'therapeutic_assessment_recovery_evidence_recorded'
             AND target_type = 'therapeutic_assessment_stop_incident' AND target_id = ?""",
        (incident_id,),
    ).fetchall()
    by_id: dict[str, list[dict]] = {}
    for row in receipts:
        try:
            receipt = json_loads(row["metadata_json"])
        except (TypeError, ValueError):
            return set()
        if not isinstance(receipt, dict) or not isinstance(receipt.get("evidence_id"), str):
            return set()
        by_id.setdefault(receipt["evidence_id"], []).append(receipt)

    verified = set()
    for row in rows:
        item = row_to_dict(row)
        ref = item["artifact_ref"]
        if not isinstance(ref, str) or not 0 < len(ref.strip()) <= 500 or not _valid_digest(item["artifact_sha256"]):
            continue
        # A historical verification remains governed by its original evidence
        # rules. Where a registration receipt exists it must agree, not replace it.
        if item["evidence_type"] in required and all(
            _matches_record(item, receipt) for receipt in by_id.get(item["id"], ())
        ):
            verified.add(item["evidence_type"])
    return verified


def record_recovery_evidence(
    actor: dict,
    incident_id: str,
    payload: dict,
    idempotency_key: str,
) -> tuple[dict, int]:
    actor = _formal_actor(actor)
    _assert_formal(actor)
    key = _idempotency(idempotency_key)
    policy = _policy()
    evidence_type = str(payload.get("evidence_type") or "").strip()
    ref = payload.get("artifact_ref")
    digest = payload.get("artifact_sha256")
    artifact_ref = ref.strip() if isinstance(ref, str) else ""
    artifact_sha256 = digest.strip().lower() if isinstance(digest, str) else ""
    if evidence_type not in set(policy["recovery_gates"]):
        raise TherapeuticAssessmentError(
            "validation_error", "不支持的恢复证据类型。", 422
        )
    if not artifact_ref or len(artifact_ref) > 500:
        raise TherapeuticAssessmentError(
            "validation_error", "证据引用不能为空且不能超过500字。", 422
        )
    if not _valid_digest(artifact_sha256):
        raise TherapeuticAssessmentError(
            "validation_error", "恢复证据必须提供64位SHA-256。", 422
        )
    actor_id = str(actor["id"])
    timestamp = now_iso()
    with get_connection() as conn:
        _begin_write(conn, actor)
        incident = conn.execute(
            "SELECT * FROM therapeutic_assessment_stop_incidents WHERE id = ?",
            (incident_id,),
        ).fetchone()
        if incident is None:
            raise TherapeuticAssessmentError(
                "not_found", "没有找到停止事件。", 404
            )
        if incident["status"] not in OPEN_STATUSES:
            raise TherapeuticAssessmentError(
                "incident_closed", "已恢复的事件不能追加证据。", 409
            )
        replay = conn.execute(
            """
            SELECT * FROM therapeutic_assessment_recovery_evidence
            WHERE recorded_by = ? AND idempotency_key = ?
            """,
            (actor_id, key),
        ).fetchone()
        if replay is not None:
            item = row_to_dict(replay)
            if (
                item["incident_id"] != incident_id
                or item["evidence_type"] != evidence_type
                or item["artifact_ref"] != artifact_ref
                or item["artifact_sha256"] != artifact_sha256
            ):
                raise TherapeuticAssessmentError(
                    "idempotency_conflict",
                    "该提交标识已用于其它恢复证据。",
                    409,
                )
            return _present_evidence(item), 200
        evidence_id = new_id("ta_recovery")
        conn.execute(
            """
            INSERT INTO therapeutic_assessment_recovery_evidence (
                id, incident_id, evidence_type, artifact_ref, artifact_sha256,
                status, recorded_by, version, idempotency_key, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, 'pending', ?, 1, ?, ?, ?)
            """,
            (
                evidence_id,
                incident_id,
                evidence_type,
                artifact_ref,
                artifact_sha256,
                actor_id,
                key,
                timestamp,
                timestamp,
            ),
        )
        conn.execute(
            """
            UPDATE therapeutic_assessment_stop_incidents
            SET status = 'recovery_pending', updated_at = ?
            WHERE id = ? AND status = 'open'
            """,
            (timestamp, incident_id),
        )
        write_audit_log(
            conn,
            "therapeutic_assessment_recovery_evidence_recorded",
            actor_id,
            "therapeutic_assessment_stop_incident",
            incident_id,
            {
                "evidence_id": evidence_id,
                "evidence_type": evidence_type,
                "artifact_sha256": artifact_sha256,
                "artifact_ref_sha256": _reference_digest(artifact_ref),
            },
        )
        item = row_to_dict(
            conn.execute(
                "SELECT * FROM therapeutic_assessment_recovery_evidence WHERE id = ?",
                (evidence_id,),
            ).fetchone()
        )
        return _present_evidence(item), 201


def verify_recovery_evidence(
    actor: dict,
    evidence_id: str,
    payload: dict,
    idempotency_key: str,
) -> dict:
    actor = _formal_actor(actor)
    _assert_reviewer(actor)
    key = _idempotency(idempotency_key)
    decision = str(payload.get("decision") or "").strip()
    expected_version = payload.get("expected_version")
    if decision not in {"verified", "rejected"} or type(expected_version) is not int or expected_version < 1:
        raise TherapeuticAssessmentError(
            "validation_error",
            "需要有效decision和expected_version。",
            422,
        )
    actor_id = str(actor["id"])
    with get_connection() as conn:
        _begin_write(conn, actor)
        replay = conn.execute(
            """
            SELECT * FROM therapeutic_assessment_recovery_evidence
            WHERE verified_by = ? AND verification_idempotency_key = ?
            """,
            (actor_id, key),
        ).fetchone()
        if replay is not None:
            if (
                replay["id"] != evidence_id
                or replay["status"] != decision
                or int(replay["version"]) != expected_version + 1
            ):
                raise TherapeuticAssessmentError(
                    "idempotency_conflict",
                    "该提交标识已用于其它证据核验。",
                    409,
                )
            return _present_evidence(row_to_dict(replay))
        row = conn.execute(
            "SELECT * FROM therapeutic_assessment_recovery_evidence WHERE id = ?",
            (evidence_id,),
        ).fetchone()
        if row is None:
            raise TherapeuticAssessmentError(
                "not_found", "没有找到恢复证据。", 404
            )
        if row["status"] != "pending":
            raise TherapeuticAssessmentError(
                "evidence_already_reviewed",
                "该恢复证据已经核验；如需更正请新增证据。",
                409,
            )
        if row["recorded_by"] == actor_id:
            raise TherapeuticAssessmentError(
                "self_verification_forbidden",
                "证据记录人不能核验自己的证据。",
                403,
            )
        if int(row["version"]) != expected_version:
            raise TherapeuticAssessmentError(
                "version_conflict", "证据版本已变化。", 409
            )
        timestamp = now_iso()
        updated = conn.execute(
            """
            UPDATE therapeutic_assessment_recovery_evidence
            SET status = ?, verified_by = ?, verified_at = ?,
                verification_idempotency_key = ?, version = version + 1,
                updated_at = ?
            WHERE id = ? AND version = ?
            """,
            (
                decision,
                actor_id,
                timestamp,
                key,
                timestamp,
                evidence_id,
                expected_version,
            ),
        )
        if updated.rowcount != 1:
            raise TherapeuticAssessmentError(
                "version_conflict", "证据版本已变化。", 409
            )
        write_audit_log(
            conn,
            "therapeutic_assessment_recovery_evidence_verified",
            actor_id,
            "therapeutic_assessment_recovery_evidence",
            evidence_id,
            {"decision": decision, "incident_id": row["incident_id"]},
        )
        result = row_to_dict(
            conn.execute(
                "SELECT * FROM therapeutic_assessment_recovery_evidence WHERE id = ?",
                (evidence_id,),
            ).fetchone()
        )
        return _present_evidence(result)


def restore_after_incident(
    actor: dict,
    incident_id: str,
    payload: dict,
    idempotency_key: str,
) -> dict:
    actor = _formal_actor(actor)
    _assert_reviewer(actor)
    key = _idempotency(idempotency_key)
    expected_version = payload.get("expected_version")
    if type(expected_version) is not int or expected_version < 1:
        raise TherapeuticAssessmentError(
            "validation_error", "恢复必须提供expected_version。", 422
        )
    policy = _policy()
    actor_id = str(actor["id"])
    with get_connection() as conn:
        _begin_write(conn, actor)
        row = conn.execute(
            "SELECT * FROM therapeutic_assessment_stop_incidents WHERE id = ?",
            (incident_id,),
        ).fetchone()
        if row is None:
            raise TherapeuticAssessmentError(
                "not_found", "没有找到停止事件。", 404
            )
        incident = row_to_dict(row)
        if incident["status"] == "restored":
            if (
                incident.get("restore_idempotency_key") == key
                and incident.get("restored_by") == actor_id
                and int(incident["version"]) == expected_version + 1
            ):
                return _present_incident(incident)
            raise TherapeuticAssessmentError(
                "incident_closed", "该停止事件已经恢复。", 409
            )
        if int(incident["version"]) != expected_version:
            raise TherapeuticAssessmentError(
                "version_conflict", "停止事件版本已变化。", 409
            )
        required = policy.get("recovery_gates")
        if (
            not isinstance(required, list) or len(required) != 7
            or not all(isinstance(name, str) and name.strip() for name in required)
            or len(set(required)) != len(required)
        ):
            raise TherapeuticAssessmentError("recovery_evidence_incomplete", "恢复条件不完整，需人工核对。", 409)
        verified_types = _verified_gates(conn, incident_id, required)
        missing = [item for item in required if item not in verified_types]
        if missing:
            raise TherapeuticAssessmentError(
                "recovery_evidence_incomplete",
                "恢复证据尚未齐全。",
                409,
                details={"missing": missing},
            )
        assert_recovery_clear(conn, restoring_incident=incident_id)
        timestamp = now_iso()
        updated = conn.execute(
            """
            UPDATE therapeutic_assessment_stop_incidents
            SET status = 'restored', restore_idempotency_key = ?, restored_by = ?,
                restored_at = ?, version = version + 1, updated_at = ?
            WHERE id = ? AND version = ?
            """,
            (
                key,
                actor_id,
                timestamp,
                timestamp,
                incident_id,
                expected_version,
            ),
        )
        if updated.rowcount != 1:
            raise TherapeuticAssessmentError(
                "version_conflict", "停止事件版本已变化。", 409
            )
        conn.execute(
            """
            UPDATE therapeutic_assessment_runtime_control
            SET killed = 0, reason = NULL, changed_by = ?, changed_at = ?,
                restoration_evidence_ref = ?
            WHERE id = 'global'
            """,
            (
                actor_id,
                timestamp,
                f"incident:{incident_id}:verified-gates:{len(verified_types)}",
            ),
        )
        write_audit_log(
            conn,
            "therapeutic_assessment_stop_incident_restored",
            actor_id,
            "therapeutic_assessment_stop_incident",
            incident_id,
            {
                "verified_gates": sorted(verified_types),
                "independent_evidence_only": True,
                "temporary_showcase_counted": False,
            },
        )
        restored = row_to_dict(
            conn.execute(
                "SELECT * FROM therapeutic_assessment_stop_incidents WHERE id = ?",
                (incident_id,),
            ).fetchone()
        )
    return _present_incident(restored)
