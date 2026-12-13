"""Shared input and serialization rules for the two closed safeguard tracks.

Reference checks establish presence only. They never grant authorization or
replace independent human verification of competency, ethics and pilot review.
"""

from __future__ import annotations

from services.therapeutic_assessment_service import TherapeuticAssessmentError, _case_row, _lock_actor


EVIDENCE_FIELDS = ("t3_evidence_ref", "ethics_evidence_ref", "pilot_evidence_ref")


def expected_version(payload: dict, name: str = "expected_version") -> int:
    version = payload.get(name) if isinstance(payload, dict) else None
    if type(version) is not int or version < 1:
        raise TherapeuticAssessmentError("validation_error", "请提供有效的记录版本。")
    return version


def case_for_update(conn, actor: dict, case_id: str) -> dict:
    _lock_actor(conn, actor)
    return _case_row(conn, case_id, for_update=True)


def has_evidence_refs(item: dict) -> bool:
    return all(
        isinstance(item.get(name), str) and 0 < len(item[name].strip()) <= 500
        for name in EVIDENCE_FIELDS
    )


def evidence_refs(payload: dict) -> dict[str, str]:
    if not has_evidence_refs(payload):
        raise TherapeuticAssessmentError("validation_error", "请填写T3、伦理和试点证据引用，每项不超过500字。")
    return {name: payload[name].strip() for name in EVIDENCE_FIELDS}


def case_consent_current(case: dict) -> bool:
    from services.therapeutic_assessment_safety_service import _is_withdrawn

    return case.get("consent_status") == "active" and not _is_withdrawn(case)
