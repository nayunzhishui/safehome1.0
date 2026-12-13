"""Human-gated pilot evidence packages for Task38 F19-F23."""

from __future__ import annotations

import hashlib
import json
from pathlib import Path

from flask import current_app

from database import get_connection, write_audit_log
from services.therapeutic_assessment_service import FORMAL_ROLES, TherapeuticAssessmentError, _formal_actor


# The templates are checklists, never signed evidence or authorization to release.
_CLOSED_FLAGS = {
    "A0": ("simulated_role_may_sign", "automatic_test_may_sign"),
    "A1": ("synthetic_interview_may_sign", "human_interviews_complete", "usability_is_efficacy_research"),
    "A2": ("system_may_generate_h", "system_may_publish_feedback", "real_cases_completed", "human_supervision_complete"),
    "A3": ("synthetic_or_automation_may_sign", "formative_pilot_complete", "human_entry_dependencies_complete"),
    "A4": (
        "synthetic_or_automation_may_sign", "feasibility_pilot_complete", "efficacy_claim_allowed",
        "treatment_effect_estimation_allowed", "symptom_change_claim_allowed",
    ),
}


def _text(value) -> bool:
    return isinstance(value, str) and bool(value.strip())


def _valid_registry(payload) -> bool:
    if not isinstance(payload, dict) or payload.get("schema") != "safehome.therapeutic-assessment.pilot-evidence.v1":
        return False
    if not _text(payload.get("version")) or not _text(payload.get("boundary_notice")):
        return False
    stages = payload.get("stages")
    if not isinstance(stages, list) or len(stages) != len(_CLOSED_FLAGS):
        return False
    seen = set()
    for stage in stages:
        if not isinstance(stage, dict) or not all(_text(stage.get(key)) for key in ("id", "title", "status")):
            return False
        stage_id = stage["id"]
        if stage_id in seen or stage_id not in _CLOSED_FLAGS:
            return False
        seen.add(stage_id)
        if any(stage.get(flag) is not False for flag in ("production_release_approved", *_CLOSED_FLAGS[stage_id])):
            return False
    return True


def _registry() -> dict:
    path = Path(current_app.config["CONTENT_DIR"]) / "therapeutic_assessment_pilot_evidence_registry.json"
    try:
        payload = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError) as exc:
        raise TherapeuticAssessmentError("pilot_evidence_unavailable", "试点证据模板暂时不可读取", 503) from exc
    if not _valid_registry(payload):
        raise TherapeuticAssessmentError("pilot_evidence_invalid", "试点证据模板不完整或版本不兼容", 503)
    return payload


def build_package(actor: dict, stage_id: str) -> dict:
    actor = _formal_actor(actor)
    if str(actor.get("role") or "") not in FORMAL_ROLES:
        raise TherapeuticAssessmentError("pilot_evidence_forbidden", "试点证据包仅向正式研究角色开放", 403)
    payload = _registry()
    stage = next((item for item in payload["stages"] if item.get("id") == stage_id), None)
    if stage is None:
        raise TherapeuticAssessmentError("pilot_stage_not_found", "未找到对应试点阶段", 404)
    package = {
        "schema": "safehome.therapeutic-assessment.pilot-evidence-package.v1",
        "registry_version": payload["version"],
        "stage": stage,
        "human_reviews": [],
        "unresolved_critical_issues": [],
        "human_signoff_complete": False,
        "simulated_signoffs_counted": False,
        "production_release_approved": False,
        "boundary_notice": payload["boundary_notice"],
    }
    canonical = json.dumps(package, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
    package["sha256"] = hashlib.sha256(canonical.encode("utf-8")).hexdigest()
    with get_connection() as conn:
        write_audit_log(
            conn, "therapeutic_assessment_pilot_evidence_built", str(actor["id"]),
            "therapeutic_assessment_pilot_stage", stage_id,
            {"human_signoff_complete": False, "simulated_signoffs_counted": False, "sha256": package["sha256"]},
        )
        conn.commit()
    return package
