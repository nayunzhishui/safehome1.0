"""A changed questionnaire must never relabel old answers or erase retired items."""

import json

from test_p7_03_export_inventory_and_smoke import app


def _question(key, label, score=1):
    return {"id": key, "prompt": label, "options": [{"value": "A", "score": score, "label": "同意"}]}


def _row(person, questions, answers, day=1):
    snapshot = {"id": "scale", "display_title": "合成量表", "questions": questions}
    return {
        "id": f"{person}-{day}", "user_id": person, "worksheet_id": "scale",
        "created_at": f"2026-01-{day:02d}T00:00:00+00:00",
        "content_snapshot_json": json.dumps({"worksheet_payload": snapshot}, ensure_ascii=False),
        "answers_json": json.dumps(answers, ensure_ascii=False), "scores_json": "{}",
    }


def _answer(key, value, score=None):
    return {"question_id": key, "value": value, "score": score}


def test_mixed_revisions_keep_old_prompts_retired_questions_and_current_answers_distinct(app):
    from services.research_assessment_service import person_wide_export_rows, wide_export_rows

    old = [_question("q1", "旧版问题", 1), _question("q2", "已停用问题", 2), {"id": "q3", "prompt": "文字题"}]
    new = [_question("q1", "新版问题", 3)]
    current = {"id": "scale", "display_title": "合成量表", "questions": new}
    rows = [
        _row("past", old, [_answer("q1", "A", 1), _answer("q2", "A", 2), _answer("q3", "不可外发原文")]),
        _row("now", new, [_answer("q1", "A", 3)]),
    ]
    for output in (
        wide_export_rows(rows, current, lambda _: current, lambda user: user),
        person_wide_export_rows(rows, ["scale"], lambda _: current, lambda user: user),
    ):
        assert list(output[0]) == list(output[1])
        for phrase, pair in (("旧版问题", [1, ""]), ("新版问题", ["", 3]), ("已停用问题", [2, ""])):
            matching = [key for key in output[0] if phrase in key]
            assert len(matching) == 1
            assert [row[matching[0]] for row in output] == pair
        assert "不可外发原文" not in str(output) and "不导出原文" in str(output)


def test_same_prompt_with_changed_scoring_does_not_pool_in_one_item_column(app):
    from services.research_assessment_service import wide_export_rows

    versions = [_question("q1", "相同题干", value) for value in (1, 3)]
    current = {"id": "scale", "questions": [versions[-1]]}
    rows = [_row(str(value), [question], [_answer("q1", "A", value)]) for value, question in zip((1, 3), versions)]
    output = wide_export_rows(rows, current, lambda _: current, lambda user: user)
    columns = [key for key in output[0] if "相同题干" in key]
    assert len(columns) == 2
    assert {tuple(row[key] for row in output) for key in columns} == {(1, ""), ("", 3)}


def test_confirmed_text_source_only_includes_known_typed_answers_not_unmatched_options(app):
    from services.research_text_export_service import assessment_text_rows

    questions = [_question("q1", "选择题"), {"id": "q2", "prompt": "文字题"}]
    row = _row("one", questions, [
        _answer("q1", "未知选项"), _answer("unmapped", "未知题"), _answer("q2", "合成填写内容"),
    ])
    output = assessment_text_rows([row], lambda _: {}, lambda _: "anonymous")
    assert [item["answer_text"] for item in output] == ["合成填写内容"]
