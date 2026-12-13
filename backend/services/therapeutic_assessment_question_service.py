"""Participant-owned question wording, candidates and quality rubric."""

from __future__ import annotations

from database import get_connection, json_dumps, json_loads, now_iso, write_audit_log
from services.therapeutic_assessment_service import (
    TherapeuticAssessmentError,
    _case_row,
    _event,
    _formal_actor,
    _idempotency,
    _operation_receipt,
    _participant_case_for_update,
    _present_case,
)


ACTIONS = {"generate_candidates", "revise", "select_candidate", "none_fit", "pause", "delete", "submit"}
BEST_GUESS_NOTICE = "最好猜测不是结论，可以随新资料修订或删除。"


def _quality(question: str) -> dict:
    text = question.strip()
    blame_terms = ("都是你", "都怪", "就是他", "就是她", "我太差", "我没用")
    absolute_terms = ("一定", "肯定", "永远", "从来都")
    return {
        "personal_concern": bool(text),
        "explorable": any(term in text for term in ("想", "理解", "探索", "观察", "发生")),
        "non_blame": not any(term in text for term in blame_terms),
        "evidence_responsive": len(text) >= 8,
        "allows_uncertainty": any(term in text for term in ("可能", "也许", "不确定", "暂时")) or not any(term in text for term in absolute_terms),
    }


def _text(value: object, label: str, *, required: bool = True) -> str:
    if not required and value is None:
        return ""
    if not isinstance(value, str) or len(value.strip()) > 1000 or (required and not value.strip()):
        raise TherapeuticAssessmentError("validation_error", f"{label}须为有效文本且不能超过1000字。")
    return value.strip()


def update_question(actor: dict, case_id: str, payload: dict, idempotency_key: str) -> dict:
    key = _idempotency(idempotency_key)
    if not isinstance(payload, dict):
        raise TherapeuticAssessmentError("validation_error", "请提供有效的问题操作。")
    action = payload.get("action")
    expected = payload.get("expected_version")
    if not isinstance(action, str) or action not in ACTIONS or type(expected) is not int or expected < 1:
        raise TherapeuticAssessmentError("validation_error", "需要有效action和expected_version。")
    proposed = None
    if action == "revise" or (action == "submit" and "working_question" in payload):
        proposed = _text(payload.get("working_question"), "工作议题")
    guess = _text(payload.get("best_guess"), "最好猜测", required=False) if action == "revise" else ""
    actor = _formal_actor(actor)
    with get_connection() as conn:
        case = _participant_case_for_update(conn, actor, case_id)
        receipt = _operation_receipt(conn, actor, key, case, f"question:{action}", before=expected)
        if receipt is not None:
            # Do not persist private wording in events. Compare only while the exact version is available.
            if action == "select_candidate" and receipt.get("candidate_decision") != payload.get("candidate_id"):
                raise TherapeuticAssessmentError("idempotency_conflict", "该提交标识已用于其他候选。", 409)
            if int(case["version"]) == expected + 1 and (
                (proposed is not None and proposed != case.get("working_question"))
                or (action == "revise" and guess != (case.get("best_guess") or ""))
            ):
                raise TherapeuticAssessmentError("idempotency_conflict", "该提交标识已用于其他内容。", 409)
            return _present_case(conn, case, actor)
        before = int(case["version"])
        if expected != before:
            raise TherapeuticAssessmentError("version_conflict", "记录已更新，请刷新后重试。", 409)

        # An empty working question is a deliberate deletion, not a missing legacy column.
        working = case.get("working_question")
        if working is None:
            working = "" if case.get("question_status") == "deleted" else case["assessment_question"]
        candidates = json_loads(case.get("question_candidates_json"), [])
        candidate_decision = str(case.get("candidate_decision") or "unreviewed")
        status = str(case.get("question_status") or "submitted")
        best_guess = str(case.get("best_guess") or "")
        if action == "generate_candidates":
            candidates = [
                {"id": "candidate-1", "text": "在这次具体情境里，我最想理解自己什么？", "source": "system_prompt"},
                {"id": "candidate-2", "text": "我想先观察哪些变化、例外或可尝试的小一步？", "source": "system_prompt"},
            ]
            candidate_decision = "unreviewed"
        elif action == "revise":
            working = proposed
            best_guess = guess
            status = "draft"
            candidate_decision = "participant_revised"
        elif action == "select_candidate":
            candidate_id = payload.get("candidate_id")
            selected = next((item for item in candidates if item.get("id") == candidate_id), None)
            if selected is None:
                raise TherapeuticAssessmentError("validation_error", "没有找到所选候选。")
            working = str(selected["text"])
            candidate_decision = candidate_id
            status = "draft"
        elif action == "none_fit":
            candidate_decision = "none_fit"
        elif action == "pause":
            status = "paused"
        elif action == "delete":
            working = ""
            best_guess = ""
            candidates = []
            candidate_decision = "deleted"
            status = "deleted"
        elif action == "submit":
            changed = proposed is not None and proposed != working
            explicit_draft = (
                status == "draft" and bool(working) and (
                    (candidate_decision == "participant_revised" and working != case["assessment_question"])
                    or any(item.get("id") == candidate_decision and item.get("text") == working for item in candidates)
                )
            )
            if not changed and not explicit_draft:
                raise TherapeuticAssessmentError("no_explicit_change", "未修改或未作明确选择不算确认。", 409)
            if changed:
                working = proposed
                candidate_decision = "participant_revised"
            status = "submitted"

        quality = _quality(working) if working else {}
        timestamp = now_iso()
        cursor = conn.execute(
            """
            UPDATE therapeutic_assessment_cases
            SET working_question = ?, question_candidates_json = ?, question_quality_json = ?,
                best_guess = ?, question_status = ?, candidate_decision = ?,
                question_version = question_version + 1, version = version + 1, updated_at = ?
            WHERE id = ? AND version = ?
            """,
            (
                working, json_dumps(candidates), json_dumps(quality), best_guess, status,
                candidate_decision, timestamp, case_id, before,
            ),
        )
        if cursor.rowcount != 1:
            raise TherapeuticAssessmentError("version_conflict", "记录已更新，请刷新后重试。", 409)
        _event(
            conn, case_id, actor, f"question:{action}", key, before, before + 1,
            {"question_status": status, "candidate_decision": candidate_decision, "best_guess_present": bool(best_guess)},
        )
        write_audit_log(
            conn, "therapeutic_assessment_question_updated", str(actor["id"]),
            "therapeutic_assessment_case", case_id,
            {"action": action, "before_version": before, "after_version": before + 1},
        )
        result = _present_case(conn, _case_row(conn, case_id), actor)
        result["best_guess_notice"] = BEST_GUESS_NOTICE
        conn.commit()
        return result
