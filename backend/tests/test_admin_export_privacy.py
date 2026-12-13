import importlib
import os
import sys
from pathlib import Path


PROJECT_ROOT = Path(__file__).resolve().parents[2]
BACKEND_ROOT = PROJECT_ROOT / "backend"


def _fresh_app(tmp_path):
    sys.path.insert(0, str(BACKEND_ROOT))
    for name in list(sys.modules):
        if name in {"app", "config", "database", "models"} or name.startswith("routes.") or name.startswith("services."):
            sys.modules.pop(name, None)
    os.environ["DATABASE_PATH"] = str(tmp_path / "safehome-test.sqlite3")
    os.environ["CONTENT_DIR"] = str(PROJECT_ROOT / "content")
    os.environ.pop("APP_ENV", None)
    module = importlib.import_module("app")
    return module.create_app(config_overrides={"DEPLOYMENT_CHANNEL": "internal_admin"})


def _wechat_login(client, code: str):
    response = client.post("/api/auth/wechat-login", json={"code": code, "nickname": code})
    assert response.status_code == 200
    data = response.get_json()["data"]
    return data["user"]["id"], data["token"]


def _admin_headers(app, username: str = "admin-privacy-test"):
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
    return {"Authorization": f"Bearer {token}"}


def _csv(client, export_type: str, query: str = "") -> str:
    response = client.get(f"/api/admin/export?purpose=synthetic&type={export_type}{query}", headers=_admin_headers(client.application))
    assert response.status_code == 200
    return response.get_data(as_text=True)


def test_diaries_export_uses_lengths_not_original_text(tmp_path):
    app = _fresh_app(tmp_path)
    client = app.test_client()
    user_id, token = _wechat_login(client, "parent-private-diary")

    response = client.post(
        "/api/diaries",
        headers={"Authorization": f"Bearer {token}"},
        json={
            "user_id": user_id,
            "scene": "作业沟通",
            "event_description": "PRIVATE_EVENT_TEXT_001",
            "parent_emotion": "着急",
            "parent_emotion_intensity": 7,
            "automatic_thought": "PRIVATE_THOUGHT_001",
            "body_sensation": "PRIVATE_BODY_001",
            "behavior": "PRIVATE_BEHAVIOR_001",
            "raw_text": "PRIVATE_RAW_TEXT_001",
        },
    )
    assert response.status_code == 201

    csv_text = _csv(client, "diaries")

    assert "parent-private-diary" not in csv_text
    assert "PRIVATE_EVENT_TEXT_001" not in csv_text
    assert "PRIVATE_THOUGHT_001" not in csv_text
    assert "PRIVATE_BEHAVIOR_001" not in csv_text
    assert "PRIVATE_RAW_TEXT_001" not in csv_text
    assert "anonymous_id" in csv_text
    assert "event_description_length" in csv_text


def test_feedback_export_uses_feedback_lengths_not_original_feedback(tmp_path):
    app = _fresh_app(tmp_path)
    client = app.test_client()

    import database

    with database.get_connection() as conn:
        conn.execute(
            """
            INSERT INTO feedback_results (
                id, user_id, diary_id, tags_json, trigger_summary,
                pattern_summary, supportive_feedback, alternative_response,
                recommended_card_ids_json, risk_level, created_at
            )
            VALUES (
                'feedback_privacy_001', 'parent-private-feedback', NULL, '["tag"]',
                'PRIVATE_TRIGGER_001', 'PRIVATE_PATTERN_001',
                'PRIVATE_SUPPORTIVE_FEEDBACK_001', 'PRIVATE_ALTERNATIVE_001',
                '["pause_and_notice"]', 'low', '2026-06-05T00:00:00+00:00'
            )
            """
        )
        conn.commit()

    csv_text = _csv(client, "feedback")

    assert "parent-private-feedback" not in csv_text
    assert "PRIVATE_SUPPORTIVE_FEEDBACK_001" not in csv_text
    assert "PRIVATE_ALTERNATIVE_001" not in csv_text
    assert "PRIVATE_TRIGGER_001" not in csv_text
    assert "supportive_feedback_length" in csv_text


def test_supervision_export_uses_lengths_not_message_contact_or_reply(tmp_path):
    app = _fresh_app(tmp_path)
    client = app.test_client()

    import database

    with database.get_connection() as conn:
        conn.execute(
            """
            INSERT INTO supervision_requests (
                id, user_id, diary_id, message, contact, risk_hint,
                risk_level, status, supervisor_reply, created_at, replied_at
            )
            VALUES (
                'supervision_privacy_001', 'parent-private-supervision', NULL,
                'PRIVATE_MESSAGE_001', 'phone-PRIVATE-CONTACT-001',
                'PRIVATE_RISK_HINT_001', 'medium', 'pending',
                'PRIVATE_SUPERVISOR_REPLY_001',
                '2026-06-05T00:00:00+00:00', NULL
            )
            """
        )
        conn.commit()

    csv_text = _csv(client, "supervision")

    assert "parent-private-supervision" not in csv_text
    assert "PRIVATE_MESSAGE_001" not in csv_text
    assert "PRIVATE-CONTACT-001" not in csv_text
    assert "PRIVATE_RISK_HINT_001" not in csv_text
    assert "PRIVATE_SUPERVISOR_REPLY_001" not in csv_text
    assert "message_length" in csv_text
    assert "contact_length" in csv_text


def test_high_risk_profile_and_records_export_confirmed_still_omits_raw_user_and_data_json(tmp_path):
    app = _fresh_app(tmp_path)
    client = app.test_client()

    import database

    with database.get_connection() as conn:
        conn.execute(
            """
            INSERT INTO student_profiles (
                id, user_id, anonymous_id, assessment_result_id, round, source,
                scores_json, text_features_json, profile_code, profile_name,
                confidence, dimensions_json, recommended_task_ids_json,
                risk_level, requires_review, boundary_notice, rules_version,
                report_json, visuals_json, export_allowed, created_at, updated_at
            )
            VALUES (
                'profile_privacy_001', 'student-private-profile', 'anon_profile_privacy',
                NULL, 1, 'test', '{}', '{}', 'support_profile', '阶段性画像',
                0.8, '[]', '[]', 'high', 1, '边界提示', 'test',
                '{"note":"PRIVATE_PROFILE_REPORT_001"}', '{}', 1,
                '2026-06-05T00:00:00+00:00', '2026-06-05T00:00:00+00:00'
            )
            """
        )
        conn.execute(
            """
            INSERT INTO records (
                id, user_id, module_type, source_id, data_json,
                created_at, updated_at, export_allowed
            )
            VALUES (
                'record_privacy_001', 'student-private-profile', 'student_profile',
                'profile_privacy_001',
                '{"anonymous_id":"anon_profile_privacy","risk_level":"high","requires_review":true,"raw_text":"PRIVATE_RECORD_RAW_001","profile_code":"support_profile"}',
                '2026-06-05T00:00:00+00:00', '2026-06-05T00:00:00+00:00', 1
            )
            """
        )
        conn.commit()

    admin_headers = _admin_headers(app)
    blocked_profile = client.get("/api/admin/export?purpose=synthetic&type=profile", headers=admin_headers)
    assert blocked_profile.status_code == 409
    blocked_records = client.get("/api/admin/export?purpose=synthetic&type=records&module_type=student_profile", headers=admin_headers)
    assert blocked_records.status_code == 409

    profile_csv = _csv(client, "profile", "&confirm_high_risk=true")
    records_csv = _csv(client, "records", "&module_type=student_profile&confirm_high_risk=true")

    combined = profile_csv + records_csv
    assert "student-private-profile" not in combined
    assert "PRIVATE_PROFILE_REPORT_001" not in combined
    assert "PRIVATE_RECORD_RAW_001" not in combined
    assert "data_json" not in records_csv.splitlines()[0]
    assert "anonymous_id" in records_csv
    assert "risk_level" in records_csv


def test_parent_assessments_summary_export_omits_answers_and_report_json(tmp_path):
    app = _fresh_app(tmp_path)
    client = app.test_client()

    import database

    with database.get_connection() as conn:
        conn.execute(
            """
            INSERT INTO parent_assessment_submissions (
                id, user_id, anonymous_id, participant_code, research_consent,
                study_batch, source_channel, questionnaire_version, scoring_version,
                answers_json, scores_json, profile_key, report_json,
                started_at, completed_at, duration_seconds, quality_flags_json,
                export_allowed, created_at, updated_at
            )
            VALUES (
                'parent_privacy_001', 'parent-private-assessment', 'anon_parent_privacy',
                'P-PRIVATE-001', 1, 'batch-a', 'web', 'q-v1', 's-v1',
                '{"scale_answers":{"item":"PRIVATE_ANSWER_001"},"question_answers":{"open":"PRIVATE_OPEN_001"}}',
                '{"scale_scores":{"scales":{}}}', 'support_parent',
                '{"role":"支持性报告","action":"PRIVATE_REPORT_ACTION_001"}',
                NULL, '2026-06-05T00:00:00+00:00', 60, '{"flags":[]}', 1,
                '2026-06-05T00:00:00+00:00', '2026-06-05T00:00:00+00:00'
            )
            """
        )
        conn.commit()

    csv_text = _csv(client, "parent_assessments")
    header = csv_text.splitlines()[0]

    assert "parent-private-assessment" not in csv_text
    assert "PRIVATE_ANSWER_001" not in csv_text
    assert "PRIVATE_OPEN_001" not in csv_text
    assert "PRIVATE_REPORT_ACTION_001" not in csv_text
    assert "answers_json" not in header
    assert "report_json" not in header

    raw_wide_csv = _csv(client, "raw_wide")
    raw_wide_header = raw_wide_csv.splitlines()[0]
    assert "P-PRIVATE-001" not in raw_wide_csv
    assert "participant_code_hash" in raw_wide_header


def test_generic_diary_export_excludes_withdrawn_participant(tmp_path):
    app = _fresh_app(tmp_path)
    client = app.test_client()
    revoked_id, revoked_token = _wechat_login(client, "synthetic-withdrawn-export")
    active_id, active_token = _wechat_login(client, "synthetic-active-export")
    ids = []
    for uid, token in [(revoked_id, revoked_token), (active_id, active_token)]:
        response = client.post("/api/diaries", headers={"Authorization": f"Bearer {token}"}, json={"user_id": uid, "scene": "合成场景", "event_description": "合成测试记录", "parent_emotion": "担心", "parent_emotion_intensity": 0})
        assert response.status_code == 201, response.get_json()
        ids.append(response.get_json()["data"]["id"])
    with app.app_context():
        from database import get_connection
        from services.consent_service import append_consent_event
        with get_connection() as conn:
            append_consent_event(conn, actor_id=revoked_id, subject_id=revoked_id, consent_type="research_authorization", consent_version="synthetic-v1", agreed=False, source="participant_self")
            conn.commit()
    text = _csv(client, "diaries")
    assert ids[0] not in text
    assert ids[1] in text
    assert ids[0] not in _csv(client, "diaries", f"&user_id={revoked_id}")


def test_text_exports_require_raw_and_high_risk_confirmations_and_audit_only_selected_rows(tmp_path):
    import json

    app = _fresh_app(tmp_path)
    client = app.test_client()
    headers = _admin_headers(app)
    from database import get_connection, now_iso

    user, _ = _wechat_login(client, "synthetic-text-owner")
    now = now_iso()
    with get_connection() as conn:
        conn.execute(
            """INSERT INTO emotion_diaries
               (id, user_id, scene, event_description, parent_emotion, parent_emotion_intensity, created_at, updated_at)
               VALUES ('d-test', ?, '合成', 'SYNTHETIC_PRIVATE', '', 2, ?, ?)""", (user, now, now),
        )
        conn.execute(
            """INSERT INTO checkins (id, user_id, card_id, completed, reflection, created_at)
               VALUES ('c-test', ?, 'synthetic', 1, 'SYNTHETIC_PRIVATE', ?)""", (user, now),
        )
        for kind, key in (("diary", "d-test"), ("checkin", "c-test")):
            conn.execute(
                """INSERT INTO risk_review_records
                   (id, user_id, source_type, source_id, risk_level, review_status, created_at, updated_at)
                   VALUES (?, ?, ?, ?, 'high', 'pending', ?, ?)""", (kind + "-risk", user, kind, key, now, now),
            )
        conn.commit()
    for source in ("diaries", "checkins"):
        def get(**confirmations):
            return client.get("/api/admin/export", headers=headers, query_string={
                "type": "texts", "source": source, "purpose": "合成验证", "format": "json", **confirmations,
            })
        assert get(confirm_high_risk=1).status_code == 409
        denied = get(confirm_raw_text=1)
        assert denied.status_code == 409 and "Content-Disposition" not in denied.headers
        assert denied.get_json()["error"]["code"] == "high_risk_export_confirmation_required"
        allowed = get(confirm_raw_text=1, confirm_high_risk=1)
        assert allowed.status_code == 200 and allowed.get_json()["count"] == 1
    with get_connection() as conn:
        audits = conn.execute("SELECT metadata_json FROM audit_logs WHERE action = 'export_texts'").fetchall()
        assert len(audits) == 2
        for row in audits:
            assert "SYNTHETIC_PRIVATE" not in row[0]
            meta = json.loads(row[0])
            assert meta["contains_high_risk"] and meta["confirmed_high_risk_export"] and meta["raw_text_included"]
        conn.execute("UPDATE checkins SET reflection = '' WHERE id = 'c-test'")
        conn.commit()
    empty = get(confirm_raw_text=1)
    assert empty.status_code == 200 and empty.get_json()["count"] == 0
    with get_connection() as conn:
        latest = conn.execute(
            "SELECT metadata_json FROM audit_logs WHERE action = 'export_texts' ORDER BY sequence_no DESC LIMIT 1"
        ).fetchone()
        assert not json.loads(latest[0])["contains_high_risk"]
