import importlib
import json
import sys
from pathlib import Path


PROJECT_ROOT = Path(__file__).resolve().parents[2]
BACKEND_ROOT = PROJECT_ROOT / "backend"


def _fresh_app(tmp_path, monkeypatch, **env_overrides):
    if str(BACKEND_ROOT) not in sys.path:
        sys.path.insert(0, str(BACKEND_ROOT))
    for name in list(sys.modules):
        if name in {"app", "config", "database", "models"} or name.startswith("routes.") or name.startswith("services."):
            sys.modules.pop(name, None)
    monkeypatch.setenv("APP_ENV", "development")
    monkeypatch.setenv("DATABASE_PATH", str(tmp_path / "safehome-p0-fixes.sqlite3"))
    monkeypatch.setenv("CONTENT_DIR", str(PROJECT_ROOT / "content"))
    for key, val in env_overrides.items():
        if val is None:
            monkeypatch.delenv(key, raising=False)
        else:
            monkeypatch.setenv(key, str(val))
    return importlib.import_module("app").app


def _register(client, username: str, role: str = "parent"):
    resp = client.post(
        "/api/auth/register",
        json={"username": username, "password": "password123", "role": role},
    )
    assert resp.status_code == 201, resp.get_json()
    data = resp.get_json()["data"]
    return data["user"]["id"], {"Authorization": f"Bearer {data['token']}"}


def test_student_entry_toggle_blocks_student_register_and_exposes_capability(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path, monkeypatch, STUDENT_ENTRY_ENABLED="0")
    client = app.test_client()

    caps = client.get("/api/auth/capabilities").get_json()["data"]
    assert caps["student_entry_enabled"] is False

    blocked = client.post(
        "/api/auth/register",
        json={"username": "disabled-student", "password": "password123", "role": "student"},
    )
    assert blocked.status_code == 403
    assert blocked.get_json()["error"]["code"] == "student_entry_disabled"

    parent_ok = client.post(
        "/api/auth/register",
        json={"username": "allowed-parent", "password": "password123", "role": "parent"},
    )
    assert parent_ok.status_code == 201


def test_all_free_text_routes_queue_high_risk_reviews(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path, monkeypatch, DEPLOYMENT_CHANNEL="internal_admin")
    app.config.update(DEPLOYMENT_CHANNEL="contracted_2b_batch", HUMAN_REVIEW_QUEUE_ENABLED=True, DUTY_SUPERVISOR_ROSTER_CONFIGURED=True, SIGNED_EMERGENCY_PROTOCOL_ID="test-p0-review-protocol")
    client = app.test_client()
    user_id, headers = _register(client, "risk-closure-parent", "parent")
    database = importlib.import_module("database")
    high_text = "我觉得活着没意思我想伤害自己"

    # 1) emotion_thermometer
    thermo = client.post(
        "/api/emotion-thermometer",
        headers=headers,
        json={"intensity_level": 9, "emotion_label": "崩溃", "brief_text": high_text},
    )
    assert thermo.status_code == 201
    assert thermo.get_json()["data"]["risk_level"] == "high"
    assert thermo.get_json()["data"]["safe_response"]

    # 2) checkins
    checkin = client.post(
        "/api/checkins",
        headers=headers,
        json={"card_id": "three_second_pause", "completed": True, "reflection": high_text},
    )
    assert checkin.status_code == 201
    assert checkin.get_json()["data"]["risk_level"] == "high"

    # 3) goals
    goal = client.post(
        "/api/goals",
        headers=headers,
        json={"user_id": user_id, "scene": "作业拖延", "smart_goal": high_text},
    )
    assert goal.status_code == 201
    assert goal.get_json()["data"]["risk_level"] == "high"

    # 4) training_plan assignment
    assignment = client.post(
        "/api/training-plan/assignment",
        headers=headers,
        json={"phase": "start", "cadence": "daily", "start_date": "2026-11-18", "goal_text": high_text},
    )
    assert assignment.status_code == 200
    assert assignment.get_json()["data"]["risk_level"] == "high"

    # 5) feedback_ledger (seed instant_feedback first)
    fb_id = database.new_id("feedback")
    with database.get_connection() as conn:
        conn.execute(
            "INSERT INTO feedback_results (id, user_id, tags_json, supportive_feedback, recommended_card_ids_json, risk_level, created_at) "
            "VALUES (?, ?, '[]', '支持', '[]', 'low', ?)",
            (fb_id, user_id, database.now_iso()),
        )
        conn.commit()
    ledger = client.post(
        "/api/feedback-ledger",
        headers=headers,
        json={
            "source_type": "instant_feedback",
            "source_id": fb_id,
            "content_version": "v1",
            "evaluation": "uncomfortable",
            "reason_text": high_text,
        },
    )
    assert ledger.status_code == 201
    assert "risk_level" not in ledger.get_json()["data"]
    assert ledger.get_json()["data"]["safe_response"]

    # 6) programs/<id>/entries
    program_entry = client.post(
        "/api/programs/self_compassion_exam_anxiety/entries",
        headers=headers,
        json={"session_no": 1, "reflection": high_text},
    )
    assert program_entry.status_code == 201
    assert program_entry.get_json()["data"]["requires_review"] is True

    with database.get_connection() as conn:
        source_types = {
            row["source_type"]
            for row in conn.execute(
                "SELECT source_type FROM risk_review_records WHERE user_id = ? AND risk_level = 'high'",
                (user_id,),
            ).fetchall()
        }
    assert {
        "emotion_thermometer",
        "checkin",
        "goal",
        "training_plan_assignment",
        "feedback_ledger",
        "program_entry",
    }.issubset(source_types)


def test_minor_safeguards_block_newly_guarded_sensitive_writes(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path, monkeypatch, DEPLOYMENT_CHANNEL="internal_admin")
    client = app.test_client()
    user_id, headers = _register(client, "safeguard-student", "student")
    app.config["MINOR_SAFEGUARDS_ENFORCED"] = True

    for method, path, payload in [
        ("post", "/api/goals", {"user_id": user_id, "scene": "作业拖延", "smart_goal": "暂停三秒"}),
        ("post", "/api/programs/self_compassion_exam_anxiety/entries", {"session_no": 1, "reflection": "今天练习了一下"}),
        ("post", "/api/training-plan/assignment", {"phase": "start", "cadence": "daily", "start_date": "2026-11-18"}),
        ("post", "/api/feedback-ledger", {"source_type": "instant_feedback", "source_id": "x", "content_version": "v1", "evaluation": "matches"}),
    ]:
        resp = getattr(client, method)(path, headers=headers, json=payload)
        assert resp.status_code == 403, (path, resp.get_json())
        assert resp.get_json()["error"]["code"] == "age_verification_required"


def test_privacy_personal_records_deletion_and_strict_opt_in_export(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path, monkeypatch, STRICT_RESEARCH_EXPORT_OPT_IN="1", DEPLOYMENT_CHANNEL="internal_admin")
    client = app.test_client()
    user_id, headers = _register(client, "privacy-optin-user", "parent")
    admin_id, admin_headers = _register(client, "privacy-optin-admin", "parent")
    database = importlib.import_module("database")
    privacy = importlib.import_module("services.privacy_request_service")

    with database.get_connection() as conn:
        conn.execute("UPDATE users SET role = 'admin' WHERE id = ?", (admin_id,))
        conn.execute(
            "INSERT INTO records (id, user_id, module_type, source_id, data_json, created_at, updated_at, export_allowed) "
            "VALUES (?, ?, 'thermometer_anchor', NULL, '{}', ?, ?, 1)",
            (f"anchor_{user_id}", user_id, database.now_iso(), database.now_iso()),
        )
        conn.execute(
            "INSERT INTO records (id, user_id, module_type, source_id, data_json, created_at, updated_at, export_allowed) "
            "VALUES (?, ?, 'deep_report', '2026-11-18', '{}', ?, ?, 0)",
            (f"deep_report:{user_id}:2026-11-18", user_id, database.now_iso(), database.now_iso()),
        )
        conn.commit()

    # 未授权研究同意时，严格 Opt-in 导出应为空
    assert client.post(
        "/api/diaries",
        headers=headers,
        json={"scene": "作业拖延", "event_description": "未授权日记", "parent_emotion": "着急"},
    ).status_code == 201
    export_before = client.get("/api/admin/export?type=diaries", headers={"X-Admin-Token": "safehome-local-admin-token"})
    assert export_before.status_code == 200
    assert export_before.get_data(as_text=True).strip().splitlines() == ["\ufeffempty"]

    # 插入 verified 同意后可导出
    consent_resp = client.post(
        "/api/consent",
        headers=headers,
        json={"consent_type": "anonymous_research", "agreed": True, "consent_version": "2026.11-v1"},
    )
    assert consent_resp.status_code == 201
    export_after = client.get("/api/admin/export?type=diaries", headers={"X-Admin-Token": "safehome-local-admin-token"})
    assert len(export_after.get_data(as_text=True).strip().splitlines()) == 2
    records_export = client.get("/api/admin/export?type=records", headers=admin_headers)
    assert records_export.status_code == 200
    assert "thermometer_anchor" not in records_export.get_data(as_text=True)

    # 仅选 participant_records 作用域时，thermometer_anchor 和 deep_report 也应纳入预览和删除
    app.config.update(PRIVACY_EXECUTION_ENABLED=True, PRIVACY_RETENTION_POLICY_APPROVED=True)
    del_req = client.post("/api/privacy/delete-my-data", headers=headers, json={"reason": "删除个人记录"}).get_json()["data"]["id"]
    claimed = client.post(
        f"/api/privacy/admin/requests/{del_req}/transition",
        headers={**admin_headers, "Idempotency-Key": "claim-personal"},
        json={"action": "start_processing", "scope": ["participant_records"], "note": "核对"},
    )
    assert claimed.status_code == 200
    version = claimed.get_json()["data"]["request"]["version"]

    preview = client.get(f"/api/privacy/admin/requests/{del_req}/preview", headers=admin_headers).get_json()["data"]
    tables = {entry["table"]: entry["count"] for entry in preview["modules"][0]["tables"]}
    assert tables["records_personal"] == 2

    executed = client.post(
        f"/api/privacy/admin/requests/{del_req}/execute",
        headers={**admin_headers, "Idempotency-Key": "exec-personal"},
        json={"dry_run": False, "expected_version": version},
    )
    assert executed.status_code == 200
    assert executed.get_json()["data"]["result"]["deleted"]["records_personal"] == 2

    with database.get_connection() as conn:
        remaining = conn.execute(
            "SELECT COUNT(*) AS count FROM records WHERE user_id = ? AND module_type IN ('thermometer_anchor', 'deep_report')",
            (user_id,),
        ).fetchone()["count"]
    assert remaining == 0


def test_parent_assessment_default_consent_false_and_contract_builder_auth(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path, monkeypatch, STRICT_RESEARCH_EXPORT_OPT_IN="1")
    client = app.test_client()
    user_id, headers = _register(client, "parent-default-consent", "parent")
    assert client.post("/api/consent", headers=headers, json={
        "consent_type": "anonymous_research", "agreed": True, "consent_version": "2026.11-v1",
    }).status_code == 201

    scales_payload = json.loads((PROJECT_ROOT / "content" / "readfeedback" / "parent_scales.json").read_text(encoding="utf-8"))
    answers = {item["item_code"]: "3" for scale in scales_payload["scales"] for item in scale["items"]}
    resp = client.post(
        "/api/parent-assessments",
        json={
            "user_id": user_id,
            "answers": answers,
            "question_answers": {
                "q1": "comfort", "q2": "sometimes", "q3": "early", "q4": "balanced",
                "q5": "some", "q7": "clear", "q8": "pause",
            },
        },
    )
    assert resp.status_code == 201
    assert resp.get_json()["data"]["research_consent"] == 0
    database = importlib.import_module("database")
    from services.privacy_request_service import authorized_research_user_ids

    with database.get_connection() as conn:
        assert user_id in authorized_research_user_ids(conn)
        assert conn.execute(
            "SELECT export_allowed FROM records WHERE user_id = ? AND module_type = 'parent_assessment'",
            (user_id,),
        ).fetchone()["export_allowed"] == 0

    peer_service = importlib.import_module("services.peer_scene_count_service")
    peer_service.clear_cache()

    builder = importlib.import_module("scripts.build_api_contract")
    contract = builder.build_contract(app)
    by_path_method = {(item["path"], item["method"]): item for item in contract["endpoints"]}
    assert by_path_method[("/api/commerce/skus", "GET")]["access"]["mode"] == "authenticated"
    assert by_path_method[("/api/commerce/skus", "GET")]["access"]["legacy_admin_token"] is False
    assert by_path_method[("/api/deep-report/latest", "GET")]["access"]["mode"] == "authenticated"
    assert by_path_method[("/api/deep-report/latest", "GET")]["access"]["legacy_admin_token"] is False
