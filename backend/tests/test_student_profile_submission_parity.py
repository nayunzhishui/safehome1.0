"""The submitted student profile, its immutable receipt and safety record agree."""

import importlib
import json
from concurrent.futures import ThreadPoolExecutor
from threading import Barrier

import pytest

from test_profile_flow import _profile_payload, _high_risk_profile_payload
from test_w2_03_suppression_channel_privacy import _fresh_app, _register


@pytest.fixture
def profile_client(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path, monkeypatch, extra_env={"DEPLOYMENT_CHANNEL": "public_2c"})
    client = app.test_client()
    owner, _, headers = _register(client, "student-profile-parity")
    payload = _profile_payload(owner)
    payload.pop("free_text")
    payload["client_submission_id"] = "student-profile-parity"
    with app.app_context():
        yield app, client, headers, payload, importlib.import_module("database")


def _post(client, headers, payload, expected):
    response = client.post("/api/profile", headers=headers, json=payload)
    assert response.status_code == expected, response.get_json().get("error")
    assert "request_hash" not in response.get_data(as_text=True)
    if expected == 500:
        assert response.get_json()["error"]["code"] == "content_load_error"
    if expected == 409:
        assert response.get_json()["error"]["code"] == "idempotency_conflict"
    return response.get_json().get("data")


def _counts(db):
    with db.connection_scope() as conn:
        return tuple(conn.execute(f"SELECT COUNT(*) AS n FROM {table}").fetchone()["n"] for table in (
            "student_profiles", "assessment_results", "risk_triage_telemetry", "risk_review_records",
        ))


def test_web_joined_alias_does_not_duplicate_second_answer_or_replay_changed_text(profile_client):
    _, client, headers, payload, db = profile_client
    answer = "本周合成记录甲"
    payload["text_answers"] = {"TEXT02": answer}
    first = _post(client, headers, {**payload, "free_text": answer}, 201)
    assert first["text_answers"] == {"TEXT01": "", "TEXT02": answer}
    assert first["text_features"]["keywords"] == []
    replay = _post(client, headers, payload, 200)
    assert replay == {**first, "idempotency_replayed": True}
    for change in (
        {"text_answers": {"TEXT02": "本周合成记录乙"}},
        {"text_answers": {"TEXT01": answer}},
        {"round": 2},
        {"scores": {**payload["scores"], "iu_score": 3.1}},
        {"support_resource": "仅生成个人反馈"},
    ):
        _post(client, headers, {**payload, **change}, 409)
    assert _counts(db) == (1, 1, 1, 0)
    with db.connection_scope() as conn:
        row = conn.execute("SELECT answers_json, request_hash FROM assessment_results").fetchone()
        assert len(row["request_hash"]) == 64 and answer not in row["answers_json"]
        assert json.loads(row["answers_json"])["text_answers_summary"]["total_length"] == len(answer)
    detail = client.get(f"/api/assessment-results/{first['assessment_result_id']}", headers=headers)
    assert detail.status_code == 200 and row["request_hash"] not in detail.get_data(as_text=True)


def test_both_open_answers_accept_reverse_web_order_and_legacy_aliases(profile_client):
    _, client, headers, payload, _ = profile_client
    initial, later = "开始" * 300, "总结" * 300
    first = _post(client, headers, {
        **payload, "text_answers": {"TEXT01": initial, "TEXT02": later}, "free_text": f"{later} {initial}",
    }, 201)
    replay = _post(client, headers, {**payload, "free_text": initial, "followup_text": later}, 200)
    assert first["text_answers"] == {"TEXT01": initial, "TEXT02": later}
    assert replay == {**first, "idempotency_replayed": True}


def test_invalid_open_answer_is_not_clipped_or_saved(profile_client):
    _, client, headers, payload, db = profile_client
    for change in (
        {"text_answers": {"TEXT01": "字" * 601}},
        {"followup_text": "字" * 601},
        {"text_answers": {"TEXT02": ["不是文本"]}},
        {"text_answers": {"TEXT01": "合成甲"}, "free_text": "合成乙"},
        {"round": 1.5},
        {"round": True},
    ):
        _post(client, headers, {**payload, **change}, 400)
    assert _counts(db) == (0, 0, 0, 0)


@pytest.mark.parametrize("contracted", [False, True])
def test_second_question_alone_uses_the_existing_channel_policy(profile_client, contracted):
    app, client, headers, payload, db = profile_client
    if contracted:
        app.config.update(DEPLOYMENT_CHANNEL="contracted_2b_batch", HUMAN_REVIEW_QUEUE_ENABLED=True,
                          DUTY_SUPERVISOR_ROSTER_CONFIGURED=True, SIGNED_EMERGENCY_PROTOCOL_ID="synthetic")
    answer = _high_risk_profile_payload()["free_text"]
    payload["text_answers"] = {"TEXT02": answer}
    first = _post(client, headers, payload, 201)
    assert first["risk_level"] == "high" and first["allow_auto_feedback"] is False
    assert first["recommended_card_ids"] == []
    assert _post(client, headers, payload, 200) == {**first, "idempotency_replayed": True}
    assert _counts(db) == (1, 1, 1, int(contracted))
    with db.connection_scope() as conn:
        assert conn.execute("SELECT current_tier FROM user_safety_states WHERE user_id = ?",
                            (payload["user_id"],)).fetchone()["current_tier"] == "high"
        event = conn.execute("SELECT source_type, risk_tier FROM risk_triage_telemetry").fetchone()
        assert event["source_type"] == "student_profile" and event["risk_tier"] == "high"
        if contracted:
            review = conn.execute("SELECT source_id FROM risk_review_records").fetchone()
            assert review["source_id"] == first["student_profile_id"]


@pytest.mark.parametrize("has_text", [False, True])
def test_legacy_receipt_requires_verifiable_answers_and_round(profile_client, has_text):
    _, client, headers, payload, db = profile_client
    if has_text:
        payload["free_text"] = "以往合成短句"
    _post(client, headers, payload, 201)
    with db.connection_scope() as conn:
        conn.execute("UPDATE assessment_results SET request_hash = NULL")
    _post(client, headers, payload, 409 if has_text else 200)
    _post(client, headers, {**payload, "round": 2}, 409)
    assert _counts(db) == (1, 1, 1, 0)


def test_owner_card_projection_keeps_history_and_excludes_manual_choices(profile_client):
    _, client, headers, payload, db = profile_client
    model = importlib.import_module("services.student_profile_model_service")
    assert model._recommended_cards("stable_resource") == ["student_emotion_naming"]
    first = _post(client, headers, payload, 201)
    assert first["recommended_card_ids"] and "sandplay_expression_01" not in first["recommended_card_ids"]
    historical = json.dumps(["student_emotion_naming", "sandplay_expression_01"])
    with db.connection_scope() as conn:
        conn.execute("UPDATE student_profiles SET recommended_task_ids_json = ?", (historical,))
    detail = client.get(f"/api/profile-results/{first['student_profile_id']}", headers=headers)
    assert detail.status_code == 200
    data = detail.get_json()["data"]
    assert json.loads(data["recommended_task_ids_json"]) == data["recommended_task_ids"] == ["student_emotion_naming"]
    with db.connection_scope() as conn:
        row = conn.execute("SELECT recommended_task_ids_json FROM student_profiles").fetchone()
        assert row["recommended_task_ids_json"] == historical


def test_concurrent_identical_requests_have_one_event_and_report(profile_client):
    app, _, headers, payload, db = profile_client
    start = Barrier(2)

    def submit():
        with app.test_client() as client:
            start.wait(timeout=10)
            response = client.post("/api/profile", headers=headers, json=payload)
            return response.status_code, response.get_json()["data"]["student_profile_id"]

    with ThreadPoolExecutor(max_workers=2) as pool:
        futures = [pool.submit(submit) for _ in range(2)]
        pairs = [future.result(timeout=20) for future in futures]
    assert sorted(status for status, _ in pairs) == [200, 201]
    assert len({profile for _, profile in pairs}) == 1
    assert _counts(db) == (1, 1, 1, 0)


def test_catalog_changes_apply_to_replay_and_owner_detail_without_reclassification(profile_client, monkeypatch):
    _, client, headers, payload, db = profile_client
    first = _post(client, headers, payload, 201)
    assert first["recommended_card_ids"]
    route = importlib.import_module("routes.profile")
    monkeypatch.setattr(route, "recommendation_catalog", lambda: {})
    monkeypatch.setattr(route, "render_student_profile", lambda *args: pytest.fail("a retry is not new inference"))
    replay = _post(client, headers, payload, 200)
    assert replay == {**first, "idempotency_replayed": True, "recommended_card_ids": []}
    detail = client.get(f"/api/profile-results/{first['student_profile_id']}", headers=headers).get_json()["data"]
    assert detail["recommended_task_ids"] == [] and json.loads(detail["recommended_task_ids_json"]) == []
    with db.connection_scope() as conn:
        saved = conn.execute("SELECT recommended_task_ids_json FROM student_profiles").fetchone()
        assert json.loads(saved["recommended_task_ids_json"]) == first["recommended_card_ids"]


def test_failed_content_render_rolls_back_profile_and_safety_event(profile_client, monkeypatch):
    _, client, headers, payload, db = profile_client
    route = importlib.import_module("routes.profile")

    def unavailable(*args):
        raise route.ContentLoadError("synthetic.json", "合成内容暂不可用")

    with monkeypatch.context() as patch:
        patch.setattr(route, "render_student_profile", unavailable)
        _post(client, headers, payload, 500)
    assert _counts(db) == (0, 0, 0, 0)
    _post(client, headers, payload, 201)
    assert _counts(db) == (1, 1, 1, 0)
