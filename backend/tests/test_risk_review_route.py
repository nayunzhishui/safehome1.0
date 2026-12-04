import importlib
import json
import sys
from pathlib import Path


PROJECT_ROOT = Path(__file__).resolve().parents[2]
BACKEND_ROOT = PROJECT_ROOT / "backend"
ADMIN_HEADERS = {"X-Admin-Token": "safehome-local-admin-token"}
LEGACY_ADMIN_ACTOR_ID = "admin-token"


def _high_signal() -> str:
    payload = json.loads((PROJECT_ROOT / "content" / "risk_keywords.json").read_text(encoding="utf-8"))
    return str(payload["categories"][0]["keywords"][0])


def _fresh_app(tmp_path, monkeypatch):
    sys.path.insert(0, str(BACKEND_ROOT))
    for name in list(sys.modules):
        if name in {"app", "config", "database", "models"} or name.startswith("routes.") or name.startswith("services."):
            sys.modules.pop(name, None)
    monkeypatch.setenv("APP_ENV", "development")
    monkeypatch.delenv("ADMIN_EXPORT_TOKEN", raising=False)
    monkeypatch.setenv("DATABASE_PATH", str(tmp_path / "safehome-test.sqlite3"))
    monkeypatch.setenv("CONTENT_DIR", str(PROJECT_ROOT / "content"))
    module = importlib.import_module("app")
    app = module.create_app(config_overrides={"DEPLOYMENT_CHANNEL": "internal_admin"})
    app.config.update(
        DEPLOYMENT_CHANNEL="contracted_2b_batch", HUMAN_REVIEW_QUEUE_ENABLED=True,
        DUTY_SUPERVISOR_ROSTER_CONFIGURED=True, SIGNED_EMERGENCY_PROTOCOL_ID="risk-review-test",
    )
    return app


def _admin_headers(app, username: str = "admin-test"):
    import database
    from routes.auth_utils import generate_auth_token

    uid = f"u-{username}"
    with app.app_context():
        with database.get_connection() as conn:
            now = database.now_iso()
            conn.execute(
                """
                INSERT OR REPLACE INTO users (
                    id, username, role, nickname, status, must_change_password, auth_epoch, created_at, updated_at
                ) VALUES (?, ?, 'admin', ?, 'active', 0, 1, ?, ?)
                """,
                (uid, username, username, now, now),
            )
            conn.commit()
        token = generate_auth_token({"id": uid, "role": "admin", "auth_epoch": 1})
    return uid, {"Authorization": f"Bearer {token}"}


def _wechat_login(client, code: str):
    response = client.post("/api/auth/wechat-login", json={"code": code, "nickname": code})
    assert response.status_code == 200
    data = response.get_json()["data"]
    return data["user"]["id"], data["token"]


def test_high_risk_feedback_creates_pending_risk_review_and_review_audit(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path, monkeypatch)
    client = app.test_client()
    signal = _high_signal()

    feedback_response = client.post(
        "/api/feedback/generate",
        json={
            "user_id": "parent-risk-review",
            "event_description": f"当前直接表达：{signal}。",
            "behavior": "需要人工复核",
        },
    )

    assert feedback_response.status_code == 201
    feedback_id = feedback_response.get_json()["data"]["id"]

    admin_id, admin_headers = _admin_headers(app)
    list_response = client.get("/api/risk-review?status=priority_review", headers=admin_headers)
    assert list_response.status_code == 200
    reviews = list_response.get_json()["data"]["items"]
    review = next(item for item in reviews if item["source_id"] == feedback_id)
    assert review["source_type"] == "feedback"
    assert review["risk_level"] == "high"
    assert json.loads(review["matched_categories_json"])[0]["id"] == "self_harm"

    update_response = client.post(
        f"/api/risk-review/{review['id']}/review",
        json={
            "review_status": "follow_up_needed",
            "review_note": "建议人工进一步确认现实支持资源。",
            "action_taken": "已提醒人工跟进现实支持资源",
            "closed_reason": "暂不关闭",
        },
        headers=admin_headers,
    )

    assert update_response.status_code == 200
    updated = update_response.get_json()["data"]
    assert updated["review_status"] == "follow_up_needed"
    assert updated["reviewer_id"] == admin_id
    assert updated["action_taken"] == "已提醒人工跟进现实支持资源"
    assert updated["closed_reason"] == "暂不关闭"

    import database

    with database.get_connection() as conn:
        audit = conn.execute(
            "SELECT actor_id, metadata_json FROM audit_logs WHERE action = 'review_risk' AND target_id = ?",
            (review["id"],),
        ).fetchone()

    assert audit is not None
    assert audit["actor_id"] == admin_id
    metadata = json.loads(audit["metadata_json"])
    assert metadata["source_type"] == "feedback"
    assert metadata["action_taken"] == "已提醒人工跟进现实支持资源"
    assert metadata["closed_reason"] == "暂不关闭"


def test_high_risk_profile_creates_pending_risk_review(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path, monkeypatch)
    client = app.test_client()
    signal = _high_signal()

    profile_response = client.post(
        "/api/profile",
        json={
            "user_id": "student-risk-review",
            "scores": {
                "test_anxiety": 4.2,
                "iu_score": 4.1,
                "f_score": 2.8,
                "self_compassion": 2.7,
            },
            "free_text": f"当前直接表达：{signal}。需要现实支持。",
        },
    )

    assert profile_response.status_code == 201
    profile_id = profile_response.get_json()["data"]["student_profile_id"]

    list_response = client.get("/api/risk-review?status=priority_review", headers=_admin_headers(client.application)[1])
    assert list_response.status_code == 200
    reviews = list_response.get_json()["data"]["items"]
    review = next(item for item in reviews if item["source_id"] == profile_id)
    assert review["source_type"] == "student_profile"
    assert review["risk_level"] == "high"


def test_followup_and_sandplay_high_risk_text_create_pending_reviews(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path, monkeypatch)
    client = app.test_client()
    signal = _high_signal()

    profile_response = client.post(
        "/api/profile",
        json={
            "user_id": "student-followup-risk",
            "scores": {
                "test_anxiety": 4.2,
                "iu_score": 4.1,
                "f_score": 2.8,
                "self_compassion": 2.7,
            },
            "free_text": "考试前会担心，但愿意先做一次情绪命名练习。",
        },
    )
    profile_id = profile_response.get_json()["data"]["student_profile_id"]

    followup_response = client.post(
        f"/api/profile-results/{profile_id}/followups",
        json={"user_id": "student-followup-risk", "round_no": 1, "text": f"最近又出现{signal}相关表达，需要现实支持。"},
    )
    sandplay_response = client.post(
        f"/api/profile-results/{profile_id}/sandplay",
        json={
            "user_id": "student-followup-risk",
            "scene": {"symbols": [{"type": "stone", "x": 30, "y": 40}]},
            "reflection_text": f"当前直接表达：{signal}。",
        },
    )

    assert followup_response.status_code == 201
    assert followup_response.get_json()["data"]["risk"]["risk_level"] == "high"
    assert sandplay_response.status_code == 201
    assert sandplay_response.get_json()["data"]["risk"]["risk_level"] == "high"

    reviews_response = client.get("/api/risk-review?status=priority_review", headers=_admin_headers(client.application)[1])
    reviews = reviews_response.get_json()["data"]["items"]
    source_types = {item["source_type"] for item in reviews}
    assert "student_profile_followup" in source_types
    assert "student_sandplay" in source_types


def test_supervision_high_risk_message_creates_pending_review(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path, monkeypatch)
    client = app.test_client()
    signal = _high_signal()
    user_id, token = _wechat_login(client, "parent-supervision-risk")

    response = client.post(
        "/api/supervision",
        headers={"Authorization": f"Bearer {token}"},
        json={"user_id": user_id, "message": f"当前直接表达：{signal}。需要人工支持。"},
    )

    assert response.status_code == 201
    data = response.get_json()["data"]
    assert data["risk_level"] == "high"
    assert data["risk"]["risk_level"] == "high"

    reviews_response = client.get("/api/risk-review?status=priority_review", headers=_admin_headers(client.application)[1])
    reviews = reviews_response.get_json()["data"]["items"]
    review = next(item for item in reviews if item["source_id"] == data["id"])
    assert review["source_type"] == "supervision"
    assert review["risk_level"] == "high"


def _parent_answers() -> dict:
    content_path = PROJECT_ROOT / "content" / "readfeedback" / "parent_scales.json"
    payload = json.loads(content_path.read_text(encoding="utf-8"))
    return {
        item["item_code"]: "3"
        for scale in payload["scales"]
        for item in scale["items"]
    }


def test_parent_assessment_open_text_high_risk_creates_pending_review(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path, monkeypatch)
    client = app.test_client()
    signal = _high_signal()

    response = client.post(
        "/api/parent-assessments",
        json={
            "user_id": "parent-assessment-risk",
            "answers": _parent_answers(),
            "question_answers": {
                "q1": "comfort",
                "q2": "sometimes",
                "q3": "early",
                "q4": "balanced",
                "q5": "some",
                "q6": f"最近压力很大，出现过{signal}相关表达。",
                "q7": "clear",
                "q8": "pause",
            },
        },
    )

    assert response.status_code == 201
    data = response.get_json()["data"]
    assert data["risk"]["risk_level"] == "high"
    assert data["report"]["action_title"] == "优先确认现实支持"

    reviews_response = client.get("/api/risk-review?status=priority_review", headers=_admin_headers(client.application)[1])
    reviews = reviews_response.get_json()["data"]["items"]
    review = next(item for item in reviews if item["source_id"] == data["id"])
    assert review["source_type"] == "parent_assessment"
    assert review["risk_level"] == "high"


def _diary_reviews(client, diary_id: str) -> list[dict]:
    response = client.get("/api/risk-review?limit=200", headers=_admin_headers(client.application)[1])
    assert response.status_code == 200
    return [item for item in response.get_json()["data"]["items"] if item["source_id"] == diary_id]


def test_diary_save_queues_review_once_even_when_feedback_page_reopens(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path, monkeypatch)
    client = app.test_client()
    _user_id, token = _wechat_login(client, "parent-diary-screening")
    headers = {"Authorization": f"Bearer {token}"}

    diary = client.post(
        "/api/diaries",
        headers=headers,
        json={"scene": "睡前", "event_description": "孩子说他不想活了，今晚就要从楼上跳下去。", "parent_emotion": "害怕"},
    )
    assert diary.status_code == 201
    diary_id = diary.get_json()["data"]["id"]
    reviews = _diary_reviews(client, diary_id)
    assert [(item["source_type"], item["safety_route"]) for item in reviews] == [("diary", "urgent_human_review")]

    for _ in range(2):
        feedback = client.post("/api/feedback/generate", headers=headers, json={"diary_id": diary_id})
        assert feedback.status_code == 201
        assert feedback.get_json()["data"]["recommended_card_ids"] == []
    assert len(_diary_reviews(client, diary_id)) == 1


def test_kill_switch_keeps_diary_screening_and_high_risk_safety_response(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path, monkeypatch)
    import database
    from services.safety_scheduler_service import activate_unattended_kill_switch

    with database.get_connection() as conn:
        activate_unattended_kill_switch(conn, "synthetic_unattended")
        conn.commit()
    client = app.test_client()
    _user_id, token = _wechat_login(client, "parent-kill-switch-screening")
    headers = {"Authorization": f"Bearer {token}"}

    diary = client.post(
        "/api/diaries",
        headers=headers,
        json={"scene": "晚饭", "event_description": "孩子说想死。", "parent_emotion": "害怕"},
    )
    assert diary.status_code == 201
    diary_id = diary.get_json()["data"]["id"]
    assert len(_diary_reviews(client, diary_id)) == 1

    feedback = client.post("/api/feedback/generate", headers=headers, json={"diary_id": diary_id})
    assert feedback.status_code == 201
    assert feedback.get_json()["data"]["risk_level"] == "high"
    assert feedback.get_json()["data"]["recommended_card_ids"] == []
    assert len(_diary_reviews(client, diary_id)) == 1


def test_feedback_queues_one_review_for_a_diary_saved_before_screening(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path, monkeypatch)
    client = app.test_client()
    user_id, token = _wechat_login(client, "parent-legacy-diary")
    headers = {"Authorization": f"Bearer {token}"}
    import database

    timestamp = database.now_iso()
    with database.get_connection() as conn:
        conn.execute(
            """
            INSERT INTO emotion_diaries (
                id, user_id, scene, event_description, parent_emotion,
                parent_emotion_intensity, created_at, updated_at
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            """,
            ("diary-legacy-unscreened", user_id, "作业", "孩子割腕了。", "害怕", 8, timestamp, timestamp),
        )
        conn.commit()
    assert _diary_reviews(client, "diary-legacy-unscreened") == []

    for _ in range(2):
        feedback = client.post("/api/feedback/generate", headers=headers, json={"diary_id": "diary-legacy-unscreened"})
        assert feedback.status_code == 201
    reviews = _diary_reviews(client, "diary-legacy-unscreened")
    assert [(item["source_type"], item["risk_level"]) for item in reviews] == [("diary", "high")]
