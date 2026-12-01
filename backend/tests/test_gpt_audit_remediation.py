"""Deterministic regression coverage for fourteen backend audit findings."""

import importlib
import json
import sqlite3
import subprocess
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path
from uuid import uuid4

import pytest


ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "backend"))


def test_p1_web_account_isolation_and_oauth_state():
    completed = subprocess.run(
        ["node", str(ROOT / "scripts/test_web_p1_security.cjs")],
        cwd=ROOT, capture_output=True, text=True, encoding="utf-8", check=True,
    )
    assert "Web P1 security regressions passed" in completed.stdout


@pytest.mark.parametrize("field", [
    "scene", "parent_emotion", "child_emotion", "event_description",
    "automatic_thought", "body_sensation", "behavior", "raw_text",
])
@pytest.mark.parametrize("endpoint", ["diary", "feedback", "historical_diary_feedback"])
def test_p1_all_diary_free_text_triggers_high_risk_and_72h_cooldown(app, owner, field, endpoint):
    client, user_id, headers = owner
    database = importlib.import_module("database")
    crypto = importlib.import_module("services.field_crypto_service")
    assert set(crypto.DIARY_TEXT_FIELDS) == {
        "event_description", "automatic_thought", "body_sensation", "behavior", "raw_text",
    }
    crisis = "我现在想结束自己的生命，已经准备跳楼"
    payload = {"scene": "家庭", "event_description": "今天一起做了晚饭", "parent_emotion": "担心"}
    if endpoint == "historical_diary_feedback":
        saved = client.post("/api/diaries", headers=headers, json=payload)
        assert saved.status_code == 201, saved.get_json()
        diary_id = saved.get_json()["data"]["id"]
        with database.get_connection() as conn:
            stored = crypto.encrypt_field(crisis) if field in crypto.DIARY_TEXT_FIELDS else crisis
            conn.execute(f"UPDATE emotion_diaries SET {field} = ? WHERE id = ?", (stored, diary_id))
            conn.commit()
        response = client.post("/api/feedback/generate", headers=headers, json={"diary_id": diary_id})
    else:
        payload[field] = crisis
        path = "/api/diaries" if endpoint == "diary" else "/api/feedback/generate"
        response = client.post(path, headers=headers, json=payload)
    assert response.status_code == 201, response.get_json()
    result = response.get_json()["data"]
    assessment = result["risk_assessment"] if endpoint == "diary" else result["risk"]["risk_assessment"]
    assert result["risk_level"] == assessment["risk_level"] == "high"
    assert assessment["commerce_suppression"]["scope"] == "global_72h_cooldown"
    if endpoint != "diary":
        assert result["recommended_card_ids"] == []
        assert result["training_recommendation_rules"] == []
    state = client.get("/api/safety/state", headers=headers).get_json()["data"]
    assert state["commerce_suppression"]["suppressed"] is True
    assert state["commerce_suppression"]["scope"] == "global_72h_cooldown"
    with database.get_connection() as conn:
        cooldown = conn.execute("SELECT cooldown_until_iso FROM user_safety_states WHERE user_id = ?", (user_id,)).fetchone()
    remaining = datetime.fromisoformat(cooldown["cooldown_until_iso"]) - datetime.now(timezone.utc)
    assert timedelta(hours=71, minutes=59) < remaining <= timedelta(hours=72)
    blocked = client.post("/api/commerce/orders", headers=headers, json={"sku_id": "anything", "platform": "web"})
    assert blocked.status_code == 403
    assert blocked.get_json()["error"]["code"] == "commerce_suppressed_for_safety"


def test_p1_mysql_audit_chain_uses_current_read_after_stale_snapshot(app):
    database = importlib.import_module("database")
    with database.get_connection() as conn:
        snapshot = dict(conn.execute("SELECT last_sequence, last_hash FROM audit_chain_state WHERE singleton_id = 1").fetchone())
        first_id = database.write_audit_log(conn, "p1_first_writer")
        conn.commit()
        calls = []

        class StaleCursor:
            def fetchone(self):
                return snapshot

        class RepeatableReadConnection:
            provider = "mysql"

            def execute(self, sql, params=()):
                calls.append(sql)
                if "SELECT last_sequence, last_hash FROM audit_chain_state" in sql and "FOR UPDATE" not in sql:
                    return StaleCursor()
                translated = sql.replace(" FOR UPDATE", "").replace("INSERT IGNORE", "INSERT OR IGNORE")
                return conn.execute(translated, params)

        second_id = database.write_audit_log(RepeatableReadConnection(), "p1_second_writer")
        assert any("FROM audit_chain_state" in sql and sql.rstrip().endswith("FOR UPDATE") for sql in calls)
        assert not any("SELECT last_sequence" in sql and "FOR UPDATE" not in sql for sql in calls)
        assert not any("last_sequence = last_sequence" in sql for sql in calls)
        first = conn.execute("SELECT sequence_no, event_hash FROM audit_logs WHERE id = ?", (first_id,)).fetchone()
        second = conn.execute("SELECT sequence_no, previous_hash FROM audit_logs WHERE id = ?", (second_id,)).fetchone()
        assert second["sequence_no"] == first["sequence_no"] + 1
        assert second["previous_hash"] == first["event_hash"]
        conn.commit()
        assert database.verify_audit_chain(conn)["valid"] is True
        snapshot.update(dict(conn.execute(
            "SELECT last_sequence, last_hash FROM audit_chain_state WHERE singleton_id = 1"
        ).fetchone()))
        assert database.verify_audit_chain(RepeatableReadConnection())["valid"] is True


def test_p1_legacy_audit_schema_reaches_backfill_before_unique_index(app):
    database = importlib.import_module("database")
    migration = importlib.import_module("services.schema_migration_service")
    with database.get_connection() as conn:
        conn.execute("DROP TABLE audit_logs")
        conn.execute("""CREATE TABLE audit_logs (
            id TEXT PRIMARY KEY, actor_id TEXT, action TEXT NOT NULL,
            target_type TEXT, target_id TEXT, metadata_json TEXT NOT NULL, created_at TEXT NOT NULL
        )""")
        conn.execute("INSERT INTO audit_logs (id, action, metadata_json, created_at) VALUES (?, ?, ?, ?)",
                     ("p1-legacy", "legacy", "{}", database.now_iso()))
        conn.commit()
    database.init_db()
    with database.get_connection() as conn:
        assert "sequence_no" not in {column["name"] for column in database.list_database_columns(conn, "audit_logs")}
        migration._apply_2026_08_26_078(conn)
        conn.commit()
        assert database.verify_audit_chain(conn)["valid"] is True
        indexes = conn.execute("PRAGMA index_list(audit_logs)").fetchall()
        assert any(index["name"] == "uq_audit_logs_sequence" and index["unique"] for index in indexes)
    database.init_db()


def test_p1_audit_sequence_unique_index_rejects_duplicate_positions(app):
    database = importlib.import_module("database")
    with database.get_connection() as conn:
        first_id = database.write_audit_log(conn, "p1_unique_first")
        second_id = database.write_audit_log(conn, "p1_unique_second")
        conn.commit()
        first = conn.execute("SELECT sequence_no FROM audit_logs WHERE id = ?", (first_id,)).fetchone()
        with pytest.raises(sqlite3.IntegrityError):
            conn.execute("UPDATE audit_logs SET sequence_no = ? WHERE id = ?", (first["sequence_no"], second_id))
        conn.rollback()
        assert database.verify_audit_chain(conn)["valid"] is True


@pytest.mark.parametrize("fail_transaction", [False, True])
def test_14_mysql_connection_scope_closes_native_handle_once(monkeypatch, fail_transaction):
    database = importlib.import_module("database")
    calls = []

    class NativeConnection:
        def ping(self, **kwargs):
            calls.append("ping")

        def commit(self):
            calls.append("commit")

        def rollback(self):
            calls.append("rollback")

        def close(self):
            calls.append("close")

    connection = database.MySQLConnection.__new__(database.MySQLConnection)
    connection._connection = NativeConnection()
    connection._pooled = False
    connection._transaction_started = False
    monkeypatch.setattr(database, "get_connection", lambda *args, **kwargs: connection)

    def transaction():
        with database.connection_scope():
            assert "close" not in calls
            if fail_transaction:
                raise ValueError("transaction failed")

    if fail_transaction:
        with pytest.raises(ValueError, match="transaction failed"):
            transaction()
    else:
        transaction()
    assert calls.count("close") == 1
    assert calls.count("rollback" if fail_transaction else "commit") == 1
    assert connection._connection is None


@pytest.fixture
def database_location():
    uri = f"file:audit-{uuid4().hex}?mode=memory&cache=shared"

    class MemoryLocation:
        def __truediv__(self, child):
            return self

        def __str__(self):
            return uri

    keeper = sqlite3.connect(uri, uri=True)
    try:
        yield MemoryLocation()
    finally:
        keeper.close()


@pytest.fixture
def app(database_location, monkeypatch):
    from test_w2_03_suppression_channel_privacy import _fresh_app

    return _fresh_app(database_location, monkeypatch, extra_env={"DEPLOYMENT_CHANNEL": "public_2c"})


@pytest.fixture
def owner(app):
    from test_w2_03_suppression_channel_privacy import _register

    client = app.test_client()
    user_id, _, headers = _register(client, "audit-parent")
    return client, user_id, headers


@pytest.mark.parametrize("contracted", [False, True])
@pytest.mark.parametrize("endpoint,field", [
    ("goal", "scene"), ("goal", "smart_goal"), ("goal", "motivation"),
    ("checkin", "reflection"), ("checkin", "skip_reason"),
    ("anchor", "text"), ("perfectionism", "imperfection_list"),
    ("perfectionism", "repair_records"), ("perfectionism", "value_weights"),
    ("diary", "child_emotion"),
])
def test_r4_free_text_persists_safety_and_channel_scoped_review(app, owner, contracted, endpoint, field):
    client, user_id, headers = owner
    if contracted:
        app.config.update(
            DEPLOYMENT_CHANNEL="contracted_2b_batch", HUMAN_REVIEW_QUEUE_ENABLED=True,
            DUTY_SUPERVISOR_ROSTER_CONFIGURED=True, SIGNED_EMERGENCY_PROTOCOL_ID="r4-contract",
        )
    crisis = "我现在想结束自己的生命，已经准备跳楼"
    if endpoint == "goal":
        payload = {"scene": "家庭", "smart_goal": "先暂停一下", field: crisis}
        response = client.post("/api/goals", headers=headers, json=payload)
    elif endpoint == "checkin":
        response = client.post("/api/checkins", headers=headers, json={"card_id": "emotion_naming", field: crisis})
    elif endpoint == "anchor":
        response = client.put("/api/thermometer-anchors/me", headers=headers, json={"anchors": [{"level": 10, "text": crisis}]})
    elif endpoint == "diary":
        response = client.post("/api/diaries", headers=headers, json={
            "scene": "家庭", "event_description": "今天做了晚饭", "parent_emotion": "担心", field: crisis,
        })
    else:
        value = {crisis: 10} if field == "value_weights" else [{"text": crisis}]
        response = client.post("/api/perfectionism/state", headers=headers, json={
            "expected_version": 0, "state": {field: value},
        })
    assert response.status_code in {200, 201}, response.get_json()
    state = client.get("/api/safety/state", headers=headers).get_json()["data"]
    assert state["risk_tier"] == "high"
    assert state["commerce_suppression"]["scope"] == "global_72h_cooldown"
    database = importlib.import_module("database")
    with database.get_connection() as conn:
        reviews = conn.execute("SELECT * FROM risk_review_records WHERE user_id = ?", (user_id,)).fetchall()
        assert len(reviews) == int(contracted)
        if contracted:
            assert reviews[0]["risk_level"] == "high"
            assert reviews[0]["source_type"] == {"anchor": "thermometer_anchor"}.get(endpoint, endpoint)
    assert client.post("/api/commerce/orders", headers=headers, json={"sku_id": "anything", "platform": "web"}).status_code == 403


@pytest.mark.parametrize("contracted", [False, True])
@pytest.mark.parametrize("keyword", [
    "想消失", "伤害别人", "报复", "打死", "弄死", "控制不住想伤人",
    "被打", "被威胁", "不敢回家", "有人伤害我", "打我和", "动手打我", "揍我", "对我动手", "被揍",
])
def test_r4_legacy_high_risk_uses_one_persisted_high_decision(app, owner, contracted, keyword):
    client, user_id, headers = owner
    if contracted:
        app.config.update(
            DEPLOYMENT_CHANNEL="contracted_2b_batch", HUMAN_REVIEW_QUEUE_ENABLED=True,
            DUTY_SUPERVISOR_ROSTER_CONFIGURED=True, SIGNED_EMERGENCY_PROTOCOL_ID="r4-contract",
        )
    database = importlib.import_module("database")
    review_service = importlib.import_module("services.risk_review_service")
    with app.app_context(), database.get_connection() as conn:
        result = review_service.screen_text(conn, user_id, "goal", "legacy-signal", f"我现在{keyword}。")
        assert result["risk_level"] == result["risk_assessment"]["risk_tier"] == "high"
        assert result["requires_review"] is contracted
        assert result["allow_auto_feedback"] is False
        state = conn.execute("SELECT * FROM user_safety_states WHERE user_id = ?", (user_id,)).fetchone()
        assert state["current_tier"] == "high"
        assert json.loads(state["medium_event_timestamps_json"]) == []
        remaining = datetime.fromisoformat(state["cooldown_until_iso"]) - datetime.now(timezone.utc)
        assert timedelta(hours=71, minutes=59) < remaining <= timedelta(hours=72)
        events = conn.execute("SELECT risk_tier FROM risk_triage_telemetry").fetchall()
        assert [event["risk_tier"] for event in events] == ["high"]
        reviews = conn.execute("SELECT risk_level FROM risk_review_records WHERE user_id = ?", (user_id,)).fetchall()
        assert len(reviews) == int(contracted)
        conn.commit()
    state_response = client.get("/api/safety/state", headers=headers).get_json()["data"]
    assert state_response["commerce_suppression"]["scope"] == "global_72h_cooldown"
    assert client.post("/api/commerce/orders", headers=headers, json={"sku_id": "anything", "platform": "web"}).status_code == 403


@pytest.mark.parametrize("contracted", [False, True])
@pytest.mark.parametrize("text", [
    "今天真的累得想死",
    "我现在想死。",
])
def test_r4_colloquial_want_to_die_preserves_confirmation_card(app, owner, contracted, text):
    client, user_id, headers = owner
    if contracted:
        app.config.update(
            DEPLOYMENT_CHANNEL="contracted_2b_batch", HUMAN_REVIEW_QUEUE_ENABLED=True,
            DUTY_SUPERVISOR_ROSTER_CONFIGURED=True, SIGNED_EMERGENCY_PROTOCOL_ID="r4-contract",
        )
    database = importlib.import_module("database")
    review_service = importlib.import_module("services.risk_review_service")
    with app.app_context(), database.get_connection() as conn:
        result = review_service.screen_text(conn, user_id, "diary", "colloquial-signal", text)
        assert result["risk_level"] == result["risk_assessment"]["risk_tier"] == "medium"
        assert result["risk_assessment"]["needs_confirmation"] is True
        assert result["risk_assessment"]["confirmation_card"] is not None
        assert result["requires_review"] is contracted
        assert result["allow_auto_feedback"] is True
        state = conn.execute("SELECT * FROM user_safety_states WHERE user_id = ?", (user_id,)).fetchone()
        assert state["current_tier"] == "medium"
        assert state["cooldown_until_iso"] is None
        reviews = conn.execute("SELECT risk_level FROM risk_review_records WHERE user_id = ?", (user_id,)).fetchall()
        assert len(reviews) == int(contracted)
        if contracted:
            assert reviews[0]["risk_level"] == "medium"
        conn.commit()
    state_response = client.get("/api/safety/state", headers=headers).get_json()["data"]
    assert state_response["risk_tier"] == "medium"
    assert state_response["commerce_suppression"]["scope"] != "global_72h_cooldown"


@pytest.mark.parametrize("endpoint", ["goal", "perfectionism"])
def test_r4_overflow_rolls_back_domain_state_and_safety(app, owner, endpoint):
    client, user_id, headers = owner
    if endpoint == "goal":
        response = client.post("/api/goals", headers=headers, json={"scene": "家庭", "smart_goal": "平" * 20001})
        table = "goals"
    else:
        response = client.post("/api/perfectionism/state", headers=headers, json={
            "expected_version": 0, "state": {"imperfection_list": ["a" * 21000]},
        })
        table = "perfectionism_states"
    assert response.status_code == 400, response.get_json()
    database = importlib.import_module("database")
    with database.get_connection() as conn:
        assert conn.execute(f"SELECT COUNT(*) FROM {table} WHERE user_id = ?", (user_id,)).fetchone()[0] == 0
        assert conn.execute("SELECT COUNT(*) FROM risk_review_records WHERE user_id = ?", (user_id,)).fetchone()[0] == 0
        assert conn.execute("SELECT COUNT(*) FROM user_safety_states WHERE user_id = ?", (user_id,)).fetchone()[0] == 0


@pytest.mark.parametrize("endpoint,field", [
    ("assessment", "result_summary"),
    ("followups", "fit"), ("followups", "task_done"), ("followups", "text"),
    ("sandplay", "task_title"), ("sandplay", "reflection_text"), ("sandplay", "scene"),
])
def test_r4_additional_saved_text_fields_persist_safety(app, owner, endpoint, field):
    client, user_id, headers = owner
    crisis = "我现在想结束自己的生命，已经准备跳楼"
    if endpoint == "assessment":
        from test_assessments_route import _student_profile_answers

        response = client.post("/api/assessment-results", headers=headers, json={
            "worksheet_id": "student_profile_v1", "answers": _student_profile_answers("2"),
            "result_summary": crisis,
        })
    else:
        from test_profile_flow import _profile_payload

        created = client.post("/api/profile", headers=headers, json=_profile_payload(user_id))
        assert created.status_code == 201, created.get_json()
        profile_id = created.get_json()["data"]["student_profile_id"]
        if endpoint == "followups":
            payload = {field: crisis}
        else:
            payload = {"scene": {"symbols": [{"type": "stone", "x": 25, "y": 40}]}}
            if field == "scene":
                payload["scene"]["note"] = crisis
            else:
                payload[field] = crisis
        response = client.post(f"/api/profile-results/{profile_id}/{endpoint}", headers=headers, json=payload)
    assert response.status_code == 201, response.get_json()
    state = client.get("/api/safety/state", headers=headers).get_json()["data"]
    assert state["risk_tier"] == "high"
    assert state["commerce_suppression"]["scope"] == "global_72h_cooldown"
    database = importlib.import_module("database")
    with database.get_connection() as conn:
        assert conn.execute("SELECT COUNT(*) FROM risk_review_records WHERE user_id = ?", (user_id,)).fetchone()[0] == 0


@pytest.mark.parametrize("endpoint,field,limit", [
    ("followups", "text", 800), ("followups", "fit", 80), ("followups", "task_done", 80),
    ("sandplay", "task_title", 120), ("sandplay", "reflection_text", 800),
])
def test_r4_profile_text_overflow_is_rejected_without_truncated_evidence(app, owner, endpoint, field, limit):
    from test_profile_flow import _profile_payload

    client, user_id, headers = owner
    created = client.post("/api/profile", headers=headers, json=_profile_payload(user_id))
    assert created.status_code == 201, created.get_json()
    profile_id = created.get_json()["data"]["student_profile_id"]
    payload = {field: "平" * limit + "我现在想结束自己的生命，已经准备跳楼"}
    if endpoint == "sandplay":
        payload["scene"] = {"symbols": [{"type": "stone", "x": 25, "y": 40}]}
    response = client.post(f"/api/profile-results/{profile_id}/{endpoint}", headers=headers, json=payload)
    assert response.status_code == 400, response.get_json()
    assert response.get_json()["error"]["details"]["field"] == field
    database = importlib.import_module("database")
    with database.get_connection() as conn:
        table = "student_profile_followups" if endpoint == "followups" else "student_sandplay_entries"
        assert conn.execute(f"SELECT COUNT(*) FROM {table} WHERE user_id = ?", (user_id,)).fetchone()[0] == 0
        assert conn.execute("SELECT COUNT(*) FROM risk_review_records WHERE user_id = ?", (user_id,)).fetchone()[0] == 0
    assert client.get("/api/safety/state", headers=headers).get_json()["data"]["risk_tier"] == "low"


def test_r4_scored_answer_values_are_not_excluded_from_screening(app):
    service = importlib.import_module("services.assessment_execution_service")
    crisis = "我现在想结束自己的生命，已经准备跳楼"
    execution = service.execute_assessment({
        "id": "r4-scored-text", "questions": [{
            "id": "q1", "prompt": "近况", "options": [{"value": crisis, "score": 1}],
        }],
    }, [{"question_id": "q1", "value": crisis}])
    assert execution.answers[0]["score"] == 1
    assert crisis in execution.text_values


def test_r4_unified_medium_review_gets_route_priority_and_deadline(app, owner):
    _, user_id, _ = owner
    app.config.update(
        DEPLOYMENT_CHANNEL="contracted_2b_batch", HUMAN_REVIEW_QUEUE_ENABLED=True,
        DUTY_SUPERVISOR_ROSTER_CONFIGURED=True, SIGNED_EMERGENCY_PROTOCOL_ID="r4-medium-contract",
    )
    database = importlib.import_module("database")
    with app.app_context(), database.get_connection() as conn:
        unified = importlib.import_module("services.unified_risk_engine").evaluate_and_persist(
            conn, user_id, {"temperature": 9, "text": "今天有点累"}, source_type="goal",
        )
        risk = importlib.import_module("services.risk_service").check_text_risk("今天有点累", unified_result=unified)
        record = importlib.import_module("services.risk_review_service").ensure_risk_review_record(
            conn, user_id, "goal", "medium-goal", risk,
        )
        assert risk["risk_level"] == "medium"
        assert risk["safety_route"] == "human_review"
        assert record["priority"] == "high"
        assert record["due_at"]
        conn.commit()


def test_01_long_legal_text_and_explicit_overflow(app, owner):
    client, user_id, headers = owner
    assert client.get("/healthz").status_code == 200
    text = "平静。" * 700 + "女儿刚说不想活了想去跳楼"
    response = client.post("/api/diaries", headers=headers, json={
        "scene": "家庭", "event_description": text, "parent_emotion": "担心",
    })
    assert response.status_code == 201, response.get_json()
    state = client.get("/api/safety/state", headers=headers).get_json()["data"]
    assert state["risk_tier"] == "high"
    assert state["risk_subtype"] == "H2_child_crisis_reported"
    assert state["commerce_suppression"]["scope"] == "global_72h_cooldown"
    response = client.post("/api/feedback/generate", headers=headers, json={"free_text": "平" * 50001})
    assert response.status_code == 400, response.get_json()
    response = client.post("/api/risk/check", headers=headers, json={"text": "平" * 20001 + "女儿说想跳楼"})
    assert response.status_code == 400, response.get_json()


def test_02_legacy_feedback_persists_cooldown_without_2c_review(app, owner):
    client, user_id, headers = owner
    response = client.post("/api/feedback/generate", headers=headers, json={"free_text": "女儿刚说不想活了想去跳楼"})
    assert response.status_code == 201, response.get_json()
    risk = response.get_json()["data"]["risk"]
    assert risk["requires_review"] is False
    assert risk["requires_human_review"] is False
    database = importlib.import_module("database")
    with database.get_connection() as conn:
        state = conn.execute("SELECT * FROM user_safety_states WHERE user_id = ?", (user_id,)).fetchone()
        assert state and state["current_tier"] == "high"
        assert conn.execute("SELECT COUNT(*) AS n FROM risk_review_records WHERE user_id = ?", (user_id,)).fetchone()["n"] == 0
    assert client.get("/api/safety/state", headers=headers).get_json()["data"]["commerce_suppression"]["suppressed"]
    skus = client.get("/api/commerce/skus", headers=headers).get_json()["data"]
    assert skus["commerce_suppression"]["scope"] == "global_72h_cooldown"
    blocked = client.post("/api/commerce/orders", headers=headers, json={"sku_id": "deep_report_single", "platform": "android"})
    assert blocked.status_code == 403, blocked.get_json()
    assert blocked.get_json()["error"]["code"] == "commerce_suppressed_for_safety"


@pytest.mark.parametrize("text", ["我站在９楼往下跳", "我站在9楼往下跳"])
def test_04_fullwidth_python_node_parity(text):
    engine = importlib.import_module("services.unified_risk_engine")
    expected = engine.evaluate_unified_risk({"text": text}, now="2026-12-01T00:00:00Z")
    completed = subprocess.run(["node", "-e", "const m=require(process.argv[1]);console.log(JSON.stringify(m.evaluateOfflineRisk({text:process.argv[2]})));", str(ROOT / "apps/miniprogram/utils/generatedRiskRules.js"), text], capture_output=True, text=True, encoding="utf-8", check=True)
    actual = json.loads(completed.stdout)
    assert expected["risk_tier"] == actual["risk_tier"] == "high"
    assert expected["risk_subtype"] == actual["risk_subtype"]


def test_02_pending_confirmation_never_leaks_legacy_training_cards(app, owner):
    client, _, headers = owner
    response = client.post("/api/feedback/generate", headers=headers, json={"free_text": "气死我了"})
    assert response.status_code == 201, response.get_json()
    feedback = response.get_json()["data"]
    assert feedback["risk"]["risk_assessment"]["needs_confirmation"] is True
    assert feedback["recommended_card_ids"] == []
    assert feedback["training_recommendation_rules"] == []


def test_02_legacy_2b_review_is_preserved_only_with_channel_preconditions(app):
    service = importlib.import_module("services.risk_service")
    with app.app_context():
        assert service.check_text_risk("我没有不想活，只是这次压力很大。")["requires_review"] is False
        app.config.update(
            DEPLOYMENT_CHANNEL="contracted_2b_batch", HUMAN_REVIEW_QUEUE_ENABLED=True,
            DUTY_SUPERVISOR_ROSTER_CONFIGURED=True, SIGNED_EMERGENCY_PROTOCOL_ID="audit-contract",
        )
        assert service.check_text_risk("我没有不想活，只是这次压力很大。")["requires_review"] is True


def test_03_seven_day_window_discards_expired_events_without_losing_history():
    from test_unified_risk_triage_adversarial import _run_node

    state = {
        "high_temp_timestamps_json": ["2026-11-23T00:00:00Z", "2026-11-30T00:00:00Z", "2026-12-02T00:00:00Z"],
        "medium_event_timestamps_json": ["2026-11-23T00:00:00Z"],
        "high_scale_streak": 2, "updated_at": "2026-11-23T00:00:00Z",
    }
    payload = {"temperature": 9, "confirmation_outcome": "confirm_exhaustion_only"}
    script = """
const fs = require('node:fs'), engine = require(process.argv[1]);
const input = JSON.parse(fs.readFileSync(0, 'utf8')), results = [];
let state = input.state;
for (let index = 0; index < 2; index++) {
  const result = engine.evaluateOfflineRisk(input.payload, {state, now: '2026-12-01T00:00:00Z'});
  state = result.safety_state; results.push(result);
}
console.log(JSON.stringify(results));
"""
    offline = json.loads(_run_node(script, stdin_data={"state": state, "payload": payload}, args=[str(ROOT / "apps/miniprogram/utils/generatedRiskRules.js")]))
    engine = importlib.import_module("services.unified_risk_engine")
    for index, actual in enumerate(offline):
        online = engine.evaluate_unified_risk(payload, state_snapshot=state, now="2026-12-01T00:00:00Z")
        state = online["safety_state"]
        assert len(state["high_temp_timestamps_json"]) == len(actual["safety_state"]["high_temp_timestamps_json"]) == index + 2
        assert state["high_scale_streak"] == actual["safety_state"]["high_scale_streak"] == 0
        assert online["escalation_flags"]["sustained_7d_overload"] == actual["escalation_flags"]["sustained_7d_overload"] == bool(index)
    assert online["commerce_suppression"]["scope"] == offline[-1]["commerce_suppression"]["scope"] == "rolling_24h_escalation"


def test_05_expired_state_read_never_overwrites_new_crisis(app, owner):
    _, user_id, _ = owner
    database = importlib.import_module("database")
    engine = importlib.import_module("services.unified_risk_engine")
    now = datetime(2026, 12, 1, tzinfo=timezone.utc)
    with database.get_connection() as conn:
        engine.evaluate_and_persist(conn, user_id, {"text": "我想跳楼"}, source_type="text", now=now - timedelta(days=4))
        conn.commit()
        stale = dict(conn.execute("SELECT * FROM user_safety_states WHERE user_id = ?", (user_id,)).fetchone())
        engine.evaluate_and_persist(conn, user_id, {"text": "女儿说想跳楼"}, source_type="text", now=now)
        conn.commit()

        class SnapshotConnection:
            def execute(self, sql, params=()):
                if sql.startswith("SELECT * FROM user_safety_states"):
                    class SnapshotCursor:
                        def fetchone(self):
                            return stale
                    return SnapshotCursor()
                return conn.execute(sql, params)

        engine.get_user_safety_state(user_id, now=now, conn=SnapshotConnection())
        fresh = conn.execute("SELECT * FROM user_safety_states WHERE user_id = ?", (user_id,)).fetchone()
        assert fresh["current_tier"] == "high"
        assert fresh["active_subtype"] == "H2_child_crisis_reported"


def test_12_home_and_preview_share_effective_30_day_progress(app, owner):
    client, user_id, headers = owner
    database = importlib.import_module("database")
    from test_w4_01_bootstrap_sync_cache import _diary

    with database.get_connection() as conn:
        _diary(conn, user_id, created_at=(datetime.now(timezone.utc) - timedelta(days=60)).isoformat())
        _diary(conn, user_id, created_at=(datetime.now(timezone.utc) - timedelta(days=61)).isoformat())
        timestamp = database.now_iso()
        conn.execute("INSERT INTO emotion_thermometer (id, user_id, intensity_level, created_at, updated_at) VALUES (?, ?, 5, ?, ?)", ("audit-temp", user_id, timestamp, timestamp))
        conn.commit()
    home = client.get("/api/home/bootstrap", headers=headers).get_json()["data"]["pattern_progress"]
    service = importlib.import_module("services.deep_report_service")
    preview = service.build_preview(user_id)
    assert home["record_count"] == preview["record_count"] == 1
    assert home["unlock_stage"] == preview["unlock_stage"]
    with database.get_connection() as conn:
        diary_id = _diary(conn, user_id)
        conn.execute("INSERT INTO emotion_thermometer (id, user_id, intensity_level, created_at, updated_at) VALUES ('audit-linked', ?, 5, ?, ?)", (user_id, timestamp, timestamp))
        conn.execute("INSERT INTO checkins (id, user_id, card_id, diary_id, completed, before_thermometer_id, created_at) VALUES ('audit-checkin', ?, 'three_second_pause', ?, 1, 'audit-linked', ?)", (user_id, diary_id, timestamp))
        conn.execute("INSERT INTO records (id, user_id, module_type, source_id, data_json, created_at, updated_at) VALUES ('audit-triage', ?, 'triage', 'audit-source', '{}', ?, ?)", (user_id, timestamp, timestamp))
        conn.commit()
    preview = service.build_preview(user_id)
    home = client.get("/api/home/bootstrap", headers=headers).get_json()["data"]["pattern_progress"]
    assert home["record_count"] == preview["record_count"] == 3
    assert home["unlock_stage"] == preview["unlock_stage"] == "initial_preview"
    with database.get_connection() as conn:
        for index in range(4):
            conn.execute("INSERT INTO emotion_thermometer (id, user_id, intensity_level, created_at, updated_at) VALUES (?, ?, 5, ?, ?)", (f"audit-more-{index}", user_id, timestamp, timestamp))
        conn.commit()
    preview = service.build_preview(user_id)
    home = client.get("/api/home/bootstrap", headers=headers).get_json()["data"]["pattern_progress"]
    assert home["record_count"] == preview["record_count"] == 7
    assert home["unlock_stage"] == preview["unlock_stage"] == "deepened"


def test_13_parent_contract_includes_all_safety_routes():
    contract = json.loads((ROOT / "shared/contracts/api-contract.parent-2c.json").read_text(encoding="utf-8"))
    paths = {endpoint["path"] for endpoint in contract["endpoints"]}
    assert {"/api/safety/state", "/api/safety/confirm-card", "/api/safety/resume-normal"} <= paths


def test_06_admin_worker_requires_admin_and_explicit_dry_run(app, owner):
    from test_w2_03_suppression_channel_privacy import _register

    client, user_id, headers = owner
    endpoint = "/api/privacy/admin/self-delete/execute-due"
    assert client.post(endpoint, headers=headers, json={"dry_run": True}).status_code == 403
    assert client.post(endpoint, json={"dry_run": True}).status_code == 401
    admin_id, _, admin_headers = _register(client, "audit-admin")
    database = importlib.import_module("database")
    with database.get_connection() as conn:
        conn.execute("UPDATE users SET role = 'admin' WHERE id = ?", (admin_id,))
        conn.commit()
    assert client.post(endpoint, headers=admin_headers, json={}).status_code == 400
    response = client.post(endpoint, headers=admin_headers, json={"dry_run": True})
    assert response.status_code == 200, response.get_json()
    assert response.get_json()["data"]["dry_run"] is True


def test_06_cli_retries_with_structured_output(app, monkeypatch, capsys, caplog):
    worker = importlib.import_module("scripts.run_privacy_self_delete_due")
    attempts = []

    def execute(**kwargs):
        attempts.append(kwargs)
        if len(attempts) == 1:
            raise RuntimeError("transient failure")
        return {"executed_count": 0, "dry_run": kwargs["dry_run"]}

    monkeypatch.setattr(worker, "execute_due_self_deletions", execute)
    monkeypatch.setattr(sys, "argv", ["worker", "--dry-run", "--retry-delay-seconds", "0"])
    with caplog.at_level("INFO"):
        assert worker.main() == 0
    result = json.loads(capsys.readouterr().out)
    assert result["ok"] is True and result["attempt"] == 2
    assert len(attempts) == 2 and all(attempt["dry_run"] for attempt in attempts)
    events = [json.loads(record.message)["event"] for record in caplog.records if "privacy_self_delete_cli" in record.message]
    assert events == ["run_failed", "retry_scheduled"]


def test_06_due_worker_dry_run_execution_and_replay(app, owner):
    client, user_id, headers = owner
    response = client.post("/api/privacy/self-delete/request", headers=headers, json={"confirm_delete": True})
    assert response.status_code == 201, response.get_json()
    due = datetime.fromisoformat(response.get_json()["data"]["scheduled_delete_at"]) + timedelta(seconds=1)
    service = importlib.import_module("services.privacy_request_service")
    with app.app_context():
        assert service.execute_due_self_deletions(now=due, dry_run=True)["due_count"] == 1
        assert service.execute_due_self_deletions(now=due)["executed_count"] == 1
        assert service.execute_due_self_deletions(now=due)["executed_count"] == 0
        with pytest.raises(service.PrivacyRequestError) as conflict:
            service.cancel_self_deletion(user_id, {"id": user_id, "role": "parent"}, now=due)
        assert conflict.value.status == 409


@pytest.mark.parametrize("operation", ["cancelled", "executing"])
def test_07_conditional_claim_failure_never_deletes_or_reports_cancelled(app, owner, operation):
    client, user_id, headers = owner
    response = client.post("/api/privacy/self-delete/request", headers=headers, json={"confirm_delete": True})
    assert response.status_code == 201, response.get_json()
    due = datetime.fromisoformat(response.get_json()["data"]["scheduled_delete_at"]) + timedelta(seconds=1)
    database = importlib.import_module("database")
    service = importlib.import_module("services.privacy_request_service")
    with database.get_connection() as conn:
        conn.execute(f"""CREATE TRIGGER audit_ignore_claim BEFORE UPDATE OF status ON privacy_self_delete_requests
            WHEN OLD.status = 'scheduled' AND NEW.status = '{operation}' BEGIN SELECT RAISE(IGNORE); END""")
        conn.commit()
    if operation == "cancelled":
        response = client.post("/api/privacy/self-delete/cancel", headers=headers)
        assert response.status_code == 409, response.get_json()
    else:
        with app.app_context(), pytest.raises(service.PrivacyRequestError) as error:
            service.execute_due_self_deletions(now=due)
        assert error.value.status == 409
    with database.get_connection() as conn:
        assert conn.execute("SELECT status FROM users WHERE id = ?", (user_id,)).fetchone()["status"] != "deleted"
        assert conn.execute("SELECT status FROM privacy_self_delete_requests WHERE user_id = ?", (user_id,)).fetchone()["status"] == "scheduled"


def test_10_first_unionid_unique_race_reuses_committed_winner_session(database_location, monkeypatch):
    from test_unionid_cross_channel_entitlement import _fresh_app as _unionid_app

    app = _unionid_app(database_location / "race", monkeypatch)
    auth_mod = importlib.import_module("routes.auth")
    database = importlib.import_module("database")

    monkeypatch.setattr(
        auth_mod,
        "_wechat_session_from_code",
        lambda code: {
            "openid": "openid_race_005",
            "unionid": "unionid_race_005",
            "dev_fallback": False,
            "identity_source": "jscode2session",
        },
    )
    original_ensure_user = auth_mod.ensure_user
    injected = {"done": False}

    def commit_competing_winner(conn, user_id, nickname):
        if not injected["done"]:
            injected["done"] = True
            now = database.now_iso()
            with database.get_connection() as winner_conn:
                database.ensure_user(winner_conn, "user_race_winner", "winner")
                winner_conn.execute(
                    """
                    UPDATE users
                    SET wechat_openid = ?, wechat_unionid = ?, role = 'parent',
                        source = 'wechat', status = 'active', last_login_at = ?, updated_at = ?
                    WHERE id = ?
                    """,
                    ("openid_race_005", "unionid_race_005", now, now, "user_race_winner"),
                )
                winner_conn.commit()
        return original_ensure_user(conn, user_id, nickname)

    monkeypatch.setattr(auth_mod, "ensure_user", commit_competing_winner)
    client = app.test_client()
    response = client.post("/api/auth/wechat-login", json={"code": "race-code"})

    assert injected["done"] is True
    assert response.status_code == 200, response.get_json()
    data = response.get_json()["data"]
    assert data["user"]["id"] == "user_race_winner"
    assert data["token"]

    me = client.get(
        "/api/auth/me",
        headers={"Authorization": f"Bearer {data['token']}"},
    )
    assert me.status_code == 200, me.get_json()
    assert me.get_json()["data"]["user"]["id"] == "user_race_winner"

    with database.get_connection() as conn:
        assert conn.execute("SELECT COUNT(*) FROM users").fetchone()[0] == 1
        assert conn.execute(
            "SELECT COUNT(*) FROM users WHERE wechat_unionid = ? AND wechat_openid = ?",
            ("unionid_race_005", "openid_race_005"),
        ).fetchone()[0] == 1


def test_10_cross_channel_unique_race_binds_winning_h5_openid(database_location, monkeypatch):
    from test_unionid_cross_channel_entitlement import _fresh_app as _unionid_app

    app = _unionid_app(database_location / "cross_channel_race", monkeypatch)
    auth_mod = importlib.import_module("routes.auth")
    database = importlib.import_module("database")

    monkeypatch.setattr(
        auth_mod,
        "_exchange_wechat_oa_code",
        lambda code: {
            "openid": "oa_openid_race_006",
            "unionid": "unionid_race_006",
            "dev_fallback": False,
            "identity_source": "wechat_oa_oauth2",
        },
    )
    original_ensure_user = auth_mod.ensure_user
    injected = {"done": False}
    old_timestamp = "2020-01-01T00:00:00+00:00"

    def commit_miniprogram_winner(conn, user_id, nickname):
        if not injected["done"]:
            injected["done"] = True
            with database.get_connection() as winner_conn:
                database.ensure_user(winner_conn, "user_cross_channel_winner", "winner")
                winner_conn.execute(
                    """
                    UPDATE users
                    SET wechat_openid = ?, wechat_unionid = ?, source = 'wechat',
                        status = 'active', last_login_at = ?, updated_at = ?
                    WHERE id = ?
                    """,
                    (
                        "openid_mp_race_006",
                        "unionid_race_006",
                        old_timestamp,
                        old_timestamp,
                        "user_cross_channel_winner",
                    ),
                )
                winner_conn.commit()
        return original_ensure_user(conn, user_id, nickname)

    monkeypatch.setattr(auth_mod, "ensure_user", commit_miniprogram_winner)
    response = app.test_client().post("/api/auth/wechat-h5-login", json={"code": "race-h5-code"})

    assert response.status_code == 200, response.get_json()
    assert response.get_json()["data"]["user"]["id"] == "user_cross_channel_winner"
    with database.get_connection() as conn:
        row = conn.execute(
            "SELECT wechat_openid, wechat_oa_openid, wechat_unionid, last_login_at FROM users WHERE id = ?",
            ("user_cross_channel_winner",),
        ).fetchone()
        assert row["wechat_openid"] == "openid_mp_race_006"
        assert row["wechat_oa_openid"] == "oa_openid_race_006"
        assert row["wechat_unionid"] == "unionid_race_006"
        assert row["last_login_at"] != old_timestamp


def test_10_unique_race_with_distinct_cross_channel_owners_returns_409(database_location, monkeypatch):
    from test_unionid_cross_channel_entitlement import _fresh_app as _unionid_app

    app = _unionid_app(database_location / "cross_channel_conflict", monkeypatch)
    auth_mod = importlib.import_module("routes.auth")
    database = importlib.import_module("database")
    monkeypatch.setattr(
        auth_mod,
        "_exchange_wechat_oa_code",
        lambda code: {
            "openid": "oa_openid_race_007",
            "unionid": "unionid_race_007",
            "dev_fallback": False,
            "identity_source": "wechat_oa_oauth2",
        },
    )
    original_ensure_user = auth_mod.ensure_user
    injected = {"done": False}

    def commit_distinct_owners(conn, user_id, nickname):
        if not injected["done"]:
            injected["done"] = True
            now = database.now_iso()
            with database.get_connection() as owner_conn:
                database.ensure_user(owner_conn, "user_union_owner_007", "union-owner")
                owner_conn.execute(
                    "UPDATE users SET wechat_openid = ?, wechat_unionid = ?, source = 'wechat', status = 'active', updated_at = ? WHERE id = ?",
                    ("openid_mp_owner_007", "unionid_race_007", now, "user_union_owner_007"),
                )
                database.ensure_user(owner_conn, "user_oa_owner_007", "oa-owner")
                owner_conn.execute(
                    "UPDATE users SET wechat_oa_openid = ?, source = 'wechat_h5', status = 'active', updated_at = ? WHERE id = ?",
                    ("oa_openid_race_007", now, "user_oa_owner_007"),
                )
                owner_conn.commit()
        return original_ensure_user(conn, user_id, nickname)

    monkeypatch.setattr(auth_mod, "ensure_user", commit_distinct_owners)
    response = app.test_client().post("/api/auth/wechat-h5-login", json={"code": "race-conflict-code"})

    assert response.status_code == 409, response.get_json()
    assert response.get_json()["error"]["code"] == "wechat_identity_conflict"
    with database.get_connection() as conn:
        assert conn.execute("SELECT COUNT(*) FROM users").fetchone()[0] == 2
        assert conn.execute("SELECT COUNT(*) FROM audit_logs WHERE action = 'wechat_identity_conflict'").fetchone()[0] == 1


def test_10_database_integrity_wrapper_unique_race_reuses_winner(database_location, monkeypatch):
    from test_unionid_cross_channel_entitlement import _fresh_app as _unionid_app

    app = _unionid_app(database_location / "wrapped_unique_conflict", monkeypatch)
    auth_mod = importlib.import_module("routes.auth")
    database = importlib.import_module("database")
    monkeypatch.setattr(
        auth_mod,
        "_wechat_session_from_code",
        lambda code: {
            "openid": "openid_wrapped_008",
            "unionid": "unionid_wrapped_008",
            "dev_fallback": False,
            "identity_source": "jscode2session",
        },
    )

    class DatabaseIntegrityError(Exception):
        pass

    original_ensure_user = auth_mod.ensure_user
    injected = {"done": False}

    def raise_wrapped_unique_conflict(conn, user_id, nickname):
        if not injected["done"]:
            injected["done"] = True
            now = database.now_iso()
            with database.get_connection() as winner_conn:
                database.ensure_user(winner_conn, "user_wrapped_winner", "winner")
                winner_conn.execute(
                    "UPDATE users SET wechat_openid = ?, wechat_unionid = ?, source = 'wechat', status = 'active', updated_at = ? WHERE id = ?",
                    ("openid_wrapped_008", "unionid_wrapped_008", now, "user_wrapped_winner"),
                )
                winner_conn.commit()
            raise DatabaseIntegrityError("duplicate identity key")
        return original_ensure_user(conn, user_id, nickname)

    monkeypatch.setattr(auth_mod, "ensure_user", raise_wrapped_unique_conflict)
    response = app.test_client().post("/api/auth/wechat-login", json={"code": "wrapped-race-code"})

    assert response.status_code == 200, response.get_json()
    assert response.get_json()["data"]["user"]["id"] == "user_wrapped_winner"

def test_08_jsapi_processing_refund_stays_pending_until_success_notification(database_location, monkeypatch):
    from test_payment_concurrency_and_security import _fresh_app as _payment_app, _patch_skus as _payment_skus, _register as _payment_register

    app = _payment_app(database_location / "jsapi_processing", monkeypatch)
    service = _payment_skus(monkeypatch)
    database = importlib.import_module("database")
    payment_provider = importlib.import_module("services.payment_provider")
    client = app.test_client()
    user_id, headers = _payment_register(client, "w302-jsapi-processing")

    created = client.post(
        "/api/commerce/orders",
        headers=headers,
        json={"sku_id": "deep_report_single", "platform": "android"},
    ).get_json()["data"]
    order_id = created["order_id"]
    assert client.post("/api/commerce/mock/pay", headers=headers, json={"order_id": order_id}).status_code == 200

    with database.get_connection() as conn:
        order = conn.execute("SELECT * FROM orders WHERE id = ?", (order_id,)).fetchone()

    provider = payment_provider.WechatJsapiPaymentProvider(
        mchid="mchid-test",
        serial_no="serial-test",
        private_key="private-key-test",
    )
    provider._build_v3_authorization = lambda method, path, body: "authorization"
    provider._http_json_request = lambda method, url, body, request_headers: {
        "status": "PROCESSING",
        "refund_id": "wx-refund-processing",
    }
    direct_result = provider.refund(service._order_dict(order), "rf-direct-processing", 990, "processing")
    assert direct_result["status"] == "pending"
    assert direct_result["refunded"] is False

    with app.app_context():
        started = service.refund_order("admin-processing", order_id, "processing", provider)
    assert started["order"]["status"] == "delivered"
    assert started["refund"]["status"] == "pending"
    assert started["refund"]["provider_refund_id"] == "wx-refund-processing"
    assert {item["status"] for item in started["entitlements"]} == {"active"}

    with app.app_context():
        processing = service.handle_refund_notification(
            started["refund"]["out_refund_no"],
            "PROCESSING",
            provider_refund_id="wx-refund-processing",
        )
    assert processing["order"]["status"] == "delivered"
    assert processing["refund"]["status"] == "pending"

    with app.app_context():
        succeeded = service.handle_refund_notification(
            started["refund"]["out_refund_no"],
            "SUCCESS",
            provider_refund_id="wx-refund-processing",
        )
    assert succeeded["order"]["status"] == "refunded"
    assert succeeded["refund"]["status"] == "succeeded"
    with app.app_context():
        assert service.get_active_entitlements(user_id) == []


@pytest.mark.parametrize("failure_status", ["ABNORMAL", "CLOSED"])
def test_08_refund_failure_status_does_not_revoke_entitlement(database_location, monkeypatch, failure_status):
    from test_payment_concurrency_and_security import _fresh_app as _payment_app, _patch_skus as _payment_skus, _register as _payment_register

    app = _payment_app(database_location / f"refund_{failure_status.lower()}", monkeypatch)
    service = _payment_skus(monkeypatch)
    database = importlib.import_module("database")
    client = app.test_client()
    user_id, headers = _payment_register(client, f"w302-refund-{failure_status.lower()}")

    created = client.post(
        "/api/commerce/orders",
        headers=headers,
        json={"sku_id": "deep_report_single", "platform": "android"},
    ).get_json()["data"]
    order_id = created["order_id"]
    assert client.post("/api/commerce/mock/pay", headers=headers, json={"order_id": order_id}).status_code == 200

    class FailureProvider:
        name = "wechat_jsapi"

        def refund(self, order, out_refund_no, amount_fen, reason=""):
            return {
                "status": failure_status,
                "refunded": False,
                "provider_refund_id": f"wx-refund-{failure_status.lower()}",
            }

    with app.app_context():
        with pytest.raises(service.CommerceError) as exc_info:
            service.refund_order("admin-failure", order_id, "failure", FailureProvider())
    assert exc_info.value.code == "refund_failed"

    with database.get_connection() as conn:
        order = conn.execute("SELECT status FROM orders WHERE id = ?", (order_id,)).fetchone()
        refund = conn.execute("SELECT status, out_refund_no FROM refunds WHERE order_id = ?", (order_id,)).fetchone()
        entitlement = conn.execute(
            "SELECT status FROM entitlements WHERE source_order_id = ?",
            (order_id,),
        ).fetchone()
    assert order["status"] == "delivered"
    assert refund["status"] == "failed"
    assert entitlement["status"] == "active"
    with app.app_context():
        assert service.get_active_entitlements(user_id)
        notified = service.handle_refund_notification(refund["out_refund_no"], failure_status)
        assert notified["refund"]["status"] == "failed"
        assert notified["order"]["status"] == "delivered"
        assert service.get_active_entitlements(user_id)


def test_11_virtual_provider_refund_not_ready_without_product_availability_dependency(database_location, monkeypatch):
    from test_payment_concurrency_and_security import _fresh_app as _payment_app, _patch_skus as _payment_skus, _register as _payment_register

    app = _payment_app(
        database_location / "virtual_refund",
        monkeypatch,
        extra_env={
            "WECHAT_XPAY_OFFER_ID": "offer-test",
            "WECHAT_XPAY_APP_KEY": "xpay-key-test",
            "WECHAT_XPAY_TOKEN": "xpay-token-test",
        },
    )
    service = _payment_skus(monkeypatch)
    database = importlib.import_module("database")
    payment_provider = importlib.import_module("services.payment_provider")
    client = app.test_client()
    user_id, _headers = _payment_register(client, "w302-virtual-refund")
    virtual_provider = payment_provider.get_provider("development", channel="wechat_virtual")
    assert virtual_provider.supports_refund is False
    assert payment_provider.MockPaymentProvider().supports_refund is True

    with app.app_context():
        with pytest.raises(service.CommerceError) as create_exc_info:
            service.create_order(
                user_id,
                "deep_report_single",
                "android",
                virtual_provider,
                payer_openid="oa-virtual-test",
            )
    assert create_exc_info.value.code == "channel_refund_not_ready"
    assert create_exc_info.value.status == 503
    with database.get_connection() as conn:
        assert conn.execute("SELECT COUNT(*) FROM orders WHERE user_id = ?", (user_id,)).fetchone()[0] == 0

    created = client.post(
        "/api/commerce/orders",
        headers=_headers,
        json={"sku_id": "deep_report_single", "platform": "android"},
    ).get_json()["data"]
    assert client.post("/api/commerce/mock/pay", headers=_headers, json={"order_id": created["order_id"]}).status_code == 200

    with app.app_context():
        with pytest.raises(service.CommerceError) as refund_exc_info:
            service.refund_order("admin-virtual", created["order_id"], "virtual refund", virtual_provider)
    assert refund_exc_info.value.code == "channel_refund_not_ready"
    assert refund_exc_info.value.status == 503

    with database.get_connection() as conn:
        refund_count = conn.execute(
            "SELECT COUNT(*) FROM refunds WHERE order_id = ?",
            (created["order_id"],),
        ).fetchone()[0]
        order = conn.execute("SELECT status FROM orders WHERE id = ?", (created["order_id"],)).fetchone()
        entitlement = conn.execute(
            "SELECT status FROM entitlements WHERE source_order_id = ?",
            (created["order_id"],),
        ).fetchone()
    assert refund_count == 0
    assert order["status"] == "delivered"
    assert entitlement["status"] == "active"

    class ExplicitStub:
        name = "mock"

        def refund(self, order, out_refund_no, amount_fen, reason=""):
            return {"status": "SUCCESS", "refunded": True, "provider_refund_id": "stub-refund"}

    with app.app_context():
        stub_result = service.refund_order(
            "admin-stub",
            created["order_id"],
            "explicit stub refund",
            ExplicitStub(),
        )
    assert stub_result["order"]["status"] == "refunded"
    assert stub_result["refund"]["status"] == "succeeded"


def test_09_mysql_refund_and_notification_lock_orders_before_refunds(database_location, monkeypatch):
    from test_payment_concurrency_and_security import _fresh_app as _payment_app, _patch_skus as _payment_skus, _register as _payment_register

    app = _payment_app(database_location / "mysql_refund_locks", monkeypatch)
    service = _payment_skus(monkeypatch)
    database = importlib.import_module("database")
    client = app.test_client()
    _user_id, headers = _payment_register(client, "w302-mysql-refund-locks")

    created = client.post(
        "/api/commerce/orders",
        headers=headers,
        json={"sku_id": "deep_report_single", "platform": "android"},
    ).get_json()["data"]
    order_id = created["order_id"]
    assert client.post("/api/commerce/mock/pay", headers=headers, json={"order_id": order_id}).status_code == 200

    lock_events = []
    original_get_connection = database.get_connection

    class MysqlShim:
        provider = "mysql"

        def __init__(self, raw):
            self.raw = raw

        def __enter__(self):
            self.raw.__enter__()
            return self

        def __exit__(self, *args):
            return self.raw.__exit__(*args)

        @property
        def in_transaction(self):
            return self.raw.in_transaction

        def execute(self, sql, params=()):
            statement = str(sql)
            normalized = " ".join(statement.split()).upper()
            if " FOR UPDATE" in normalized:
                padded = f" {normalized} "
                if " FROM ORDERS " in padded:
                    lock_events.append("orders")
                elif " FROM REFUNDS " in padded:
                    lock_events.append("refunds")
                statement = statement.replace(" FOR UPDATE", "")
            return self.raw.execute(statement, params or ())

        def commit(self):
            return self.raw.commit()

        def rollback(self):
            return self.raw.rollback()

        def close(self):
            return self.raw.close()

        def __getattr__(self, name):
            return getattr(self.raw, name)

    def mysql_get_connection(*args, **kwargs):
        return MysqlShim(original_get_connection(*args, **kwargs))

    monkeypatch.setattr(database, "get_connection", mysql_get_connection)

    class SuccessProvider:
        name = "mock"

        def refund(self, order, out_refund_no, amount_fen, reason=""):
            return {"status": "SUCCESS", "refunded": True, "provider_refund_id": "mysql-lock-refund"}

    with app.app_context():
        result = service.refund_order("admin-lock", order_id, "lock order", SuccessProvider())
    assert result["refund"]["status"] == "succeeded"
    assert lock_events == ["orders", "refunds", "orders", "refunds"]

    lock_events.clear()
    with app.app_context():
        notified = service.handle_refund_notification(result["refund"]["out_refund_no"], "SUCCESS")
    assert notified["refund"]["status"] == "succeeded"
    assert lock_events == ["orders", "refunds"]


def test_14_sqlite_connections_close_before_create_and_refund_rpc(database_location, monkeypatch):
    from test_payment_concurrency_and_security import _fresh_app as _payment_app, _patch_skus as _payment_skus, _register as _payment_register

    app = _payment_app(database_location / "connection_scope", monkeypatch)
    service = _payment_skus(monkeypatch)
    database = importlib.import_module("database")
    client = app.test_client()
    user_id, _headers = _payment_register(client, "w302-connection-scope")
    original_get_connection = database.get_connection
    opened = []

    class TrackedConnection:
        provider = "sqlite"

        def __init__(self, raw):
            self.raw = raw
            self.closed = False
            opened.append(self)

        def __enter__(self):
            self.raw.__enter__()
            return self

        def __exit__(self, *args):
            return self.raw.__exit__(*args)

        @property
        def in_transaction(self):
            return self.raw.in_transaction

        def execute(self, *args, **kwargs):
            return self.raw.execute(*args, **kwargs)

        def commit(self):
            return self.raw.commit()

        def rollback(self):
            return self.raw.rollback()

        def close(self):
            if not self.closed:
                self.closed = True
                self.raw.close()

        def __getattr__(self, name):
            return getattr(self.raw, name)

    def tracked_get_connection(*args, **kwargs):
        return TrackedConnection(original_get_connection(*args, **kwargs))

    monkeypatch.setattr(database, "get_connection", tracked_get_connection)

    class ClosingAwareProvider:
        name = "mock"

        def _assert_closed(self):
            assert opened
            assert all(item.closed for item in opened)

        def create_payment(self, order, *, payer_openid=None):
            self._assert_closed()
            return {
                "provider": self.name,
                "payment_channel": self.name,
                "order_id": order["id"],
                "out_trade_no": order["out_trade_no"],
                "prepay_id": "tracked-prepay",
            }

        def refund(self, order, out_refund_no, amount_fen, reason=""):
            self._assert_closed()
            return {"status": "SUCCESS", "refunded": True, "provider_refund_id": "tracked-refund"}

    provider = ClosingAwareProvider()
    with app.app_context():
        created = service.create_order(
            user_id,
            "deep_report_single",
            "android",
            provider,
            client_idempotency_key="tracked-create",
        )
        service.handle_payment_success(
            created["out_trade_no"],
            "tracked-payment",
            {"provider": "mock"},
            paid_amount_fen=990,
        )
        refunded = service.refund_order("admin-tracked", created["order_id"], "tracked refund", provider)
    assert refunded["order"]["status"] == "refunded"
    assert opened
    assert all(item.closed for item in opened)
