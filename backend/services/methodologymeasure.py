# Author: Antigravity | Date: 2026-12-13 | Tool created by Antigravity
"""Pure runtime measure-entry builder shared by methodology service and registry generator."""

from __future__ import annotations


def _numeric_options(question: dict) -> list[float]:
    values = []
    for option in question.get("options", []):
        score = option.get("score")
        if isinstance(score, (int, float)) and not isinstance(score, bool):
            values.append(float(score))
    return values


def _measure_entry(worksheet: dict) -> dict:
    questions = worksheet.get("questions", [])
    numeric = [_numeric_options(question) for question in questions]
    numeric = [values for values in numeric if values]
    ranges = sorted({(min(values), max(values), len(values)) for values in numeric})
    reverse_items = [question.get("id") for question in questions if question.get("reverse_scored")]
    measure = {
        "measure_id": worksheet["id"],
        "display_name": worksheet.get("display_title") or worksheet.get("source_title") or worksheet["id"],
        "construct": worksheet.get("category") or worksheet.get("reflex_node") or "supportive_self_observation",
        "target_population": worksheet.get("audience_class") or worksheet.get("audience") or "pending_population_review",
        "language_version": "zh-CN",
        "evidence_source": worksheet.get("source_file") or "project_draft_source_pending",
        "source_version": worksheet.get("source_version") or "missing",
        "source_type": worksheet.get("source_type") or "missing",
        "review_status": worksheet.get("review_status") or "missing",
        "item_count": len(questions),
        "response_scales": [{"min": low, "max": high, "option_count": count} for low, high, count in ranges],
        "reverse_items": reverse_items,
        "scoring_method": worksheet.get("scoring") or "scoring_evidence_pending",
        "scoring_version": f"{worksheet.get('source_version') or 'unversioned'}::worksheet_server_score_v1",
        "missing_item_rule": "all_required_items_must_be_present" if questions and all(item.get("required") for item in questions) else "required_items_only_optional_text_may_be_missing",
        "assessment_window": "worksheet_instruction_or_protocol_window_pending_freeze",
        "minimum_interval": "pending_research_lead_freeze",
        "allowed_use": ["supportive_self_observation", "governed_recommendation", "authorized_research_after_separate_consent"],
        "prohibited_use": ["diagnosis", "screening_claim_without_validation", "fixed_personality_label", "causal_effect_claim"],
        "raw_answer_field": "assessment_results.answers_json",
        "raw_score_field": "assessment_results.raw_scores_json",
        "derived_score_field": "assessment_results.scores_json",
        "transformed_score_field": "assessment_results.transformed_scores_json",
        "interpretation_boundary": worksheet.get("result_disclaimer") or worksheet.get("boundary_notice") or "只作支持性观察，不构成诊断。",
        "owner": "research_lead_pending_assignment",
        "freeze_date": None,
        "freeze_status": "draft_before_freeze",
    }
    if worksheet["id"] == "regulatory_focus_relationship_18":
        measure["score_separation"] = {
            "raw_scale": {"min": 1, "max": 9, "field": "raw_scores_json"},
            "model_input_scale": {"min": 1, "max": 5, "field": "transformed_scores_json"},
            "formula": "1 + (raw - 1) * 4 / 8",
            "transformation_version": "linear_9_to_5_v1",
            "purpose": "compatibility_with_existing_1_to_5_profile_model_only",
            "raw_values_preserved": True,
            "reporting_rule": "九点原分与五点模型输入不得在同一量尺下混写。",
        }
    return measure
