"""F04: choices are explicit; old requests cannot confirm or restore a question."""

import pytest

from test_task38_f04_question_quality import _app, _case, _seed, _update


@pytest.fixture
def flow(tmp_path, monkeypatch):
    app = _app(tmp_path, monkeypatch)
    headers = _seed(app)
    client = app.test_client()
    return client, headers, _case(client, headers)


def test_deletion_is_not_reversed_by_candidate_generation_or_noop_submit(flow):
    client, headers, case = flow
    deleted = _update(client, headers, case, {"action": "delete"}, "delete").get_json()["data"]
    assert deleted["working_question"] == ""
    generated = _update(client, headers, deleted, {"action": "generate_candidates"}, "new").get_json()["data"]
    assert generated["working_question"] == ""
    assert generated["assessment_question"] == case["assessment_question"]
    assert generated["question_quality"] == {}
    assert _update(client, headers, generated, {"action": "submit"}, "noop").status_code == 409
    choice = generated["question_candidates"][0]
    selected = _update(client, headers, generated, {
        "action": "select_candidate", "candidate_id": choice["id"],
    }, "choice").get_json()["data"]
    confirmed = _update(client, headers, selected, {"action": "submit"}, "confirm").get_json()["data"]
    assert confirmed["working_question"] == choice["text"]
    assert confirmed["assessment_question"] == case["assessment_question"]
    assert confirmed["question_status"] == "submitted"


def test_pause_or_repeating_original_is_not_explicit_confirmation(flow):
    client, headers, case = flow
    paused = _update(client, headers, case, {"action": "pause"}, "pause").get_json()["data"]
    assert _update(client, headers, paused, {"action": "submit"}, "noop").status_code == 409
    same = _update(client, headers, paused, {
        "action": "revise", "working_question": case["assessment_question"],
    }, "revise").get_json()["data"]
    assert _update(client, headers, same, {"action": "submit"}, "same").status_code == 409
    draft = _update(client, headers, same, {
        "action": "revise", "working_question": "我想探索最近哪些变化？",
    }, "rewrite").get_json()["data"]
    assert _update(client, headers, draft, {"action": "submit"}, "finish").status_code == 200


def test_receipt_is_bound_to_case_before_version_and_content(flow):
    client, headers, case = flow
    body = {"action": "revise", "working_question": "我想探索自己最近的感受。", "best_guess": "暂时不确定"}
    first = _update(client, headers, case, body, "first").get_json()["data"]
    assert _update(client, headers, case, body, "first").get_json()["data"] == first
    assert _update(client, headers, first, body, "first").status_code == 409
    for field in ("working_question", "best_guess"):
        assert _update(client, headers, case, {**body, field: "其他版本"}, "first").status_code == 409
    second = client.post(
        "/api/therapeutic-assessment/cases",
        headers={**headers, "Idempotency-Key": "second-case"},
        json={"assessment_question": "我想理解另一件事", "shared_scope": ["question"], "consent": True},
    ).get_json()["data"]
    assert _update(client, headers, second, body, "first").status_code == 409


def test_retries_and_new_questions_stop_after_withdrawal(flow):
    client, headers, case = flow
    body = {"action": "revise", "working_question": "我想探索这件事"}
    revised = _update(client, headers, case, body, "before").get_json()["data"]
    withdrawn = client.post(
        f"/api/therapeutic-assessment/cases/{case['id']}/withdraw",
        headers={**headers, "Idempotency-Key": "exit"},
        json={"expected_version": revised["version"]},
    ).get_json()["data"]
    assert _update(client, headers, withdrawn, body, "after").status_code == 409
    assert _update(client, headers, case, body, "before").status_code == 409


def test_typed_question_input_and_explicit_length_checks(flow):
    client, headers, case = flow
    for idx, change in enumerate((
        {"action": "submit", "working_question": "问" * 1001},
        {"action": "revise", "working_question": ["列表"]},
        {"action": "revise", "working_question": "问题", "best_guess": "想" * 1001},
        {"action": "pause", "expected_version": True},
    )):
        assert _update(client, headers, case, change, f"invalid-{idx}").status_code == 400
