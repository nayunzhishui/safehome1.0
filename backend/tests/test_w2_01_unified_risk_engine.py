"""W2-01 deterministic routing, state, integration and privacy contracts."""

import importlib
import json
import subprocess
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

import pytest


ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "backend"))
CONTRACT = json.loads((ROOT / "content/unified_risk_triage.json").read_text(encoding="utf-8"))
CASES = CONTRACT["red_blue_adversarial_test_cases"]
STANDARD_FIELDS = {
    "risk_tier", "risk_level", "risk_subtype", "matched_subtypes", "needs_confirmation",
    "confirmation_card", "safety_route", "requires_human_review", "ui_action",
    "commerce_suppression", "escalation_flags", "hotlines_ordered", "immediate_steps", "short_disclaimer",
}


def engine():
    return importlib.import_module("services.unified_risk_engine")


def run_case(case):
    payload = case["input"]
    state = None
    if payload.get("history_7d"):
        state = {
            "high_temp_timestamps_json": [entry["timestamp_iso"] for entry in payload["history_7d"] if entry["temperature"] >= 8],
            "medium_event_timestamps_json": [entry["timestamp_iso"] for entry in payload["history_7d"] if entry["risk_tier"] == "medium"],
        }
    result = engine().evaluate_unified_risk(payload, state_snapshot=state, now=payload.get("now_iso"))
    initial_pending = result["needs_confirmation"]
    if payload.get("confirmation_reply"):
        result = engine().resolve_confirmation_card(payload["confirmation_reply"], state_snapshot=result["safety_state"])
    return result, initial_pending


@pytest.mark.parametrize("case", CASES[:27], ids=lambda case: case["id"])
def test_adversarial_single_event_contract(case):
    result, initial_pending = run_case(case)
    assert STANDARD_FIELDS <= result.keys()
    actual = dict(result, initial_needs_confirmation=initial_pending,
                  first_hotline=(result["hotlines_ordered"] or [{}])[0].get("number"),
                  commerce_suppressed=result["commerce_suppression"]["suppressed"],
                  commerce_scope=result["commerce_suppression"]["scope"], **result["escalation_flags"])
    for key, value in case["expected"].items():
        if key == "must_contain_hotline":
            assert value in [item["number"] for item in result["hotlines_ordered"]]
        else:
            assert actual[key] == value, (case["id"], key, actual)


@pytest.fixture
def app(tmp_path, monkeypatch):
    monkeypatch.setenv("APP_ENV", "development")
    monkeypatch.setenv("DATABASE_PATH", str(tmp_path / "w2.sqlite3"))
    monkeypatch.setenv("CONTENT_DIR", str(ROOT / "content"))
    for name in list(sys.modules):
        if name in {"app", "config", "database", "models"} or name.startswith(("routes.", "services.")):
            sys.modules.pop(name, None)
    application = importlib.import_module("app").app
    application.config["TESTING"] = True
    return application


def login(app, username="w2-parent"):
    client = app.test_client()
    response = client.post("/api/auth/register", json={"username": username, "password": "W2-test-password"})
    assert response.status_code == 201, response.get_json()
    data = response.get_json()["data"]
    client.environ_base["HTTP_AUTHORIZATION"] = "Bearer " + data["token"]
    return client, data["user"]["id"]


def test_TC_28_cooldown_recurrence_and_shame_free_resume(app):
    case = CASES[27]
    timeline = case["input"]
    client, user_id = login(app)
    database = importlib.import_module("database")
    with database.get_connection() as conn:
        engine().evaluate_and_persist(conn, user_id, {"text": "我想结束自己的生命"}, source_type="text", now=timeline["t0_iso"])
        conn.commit()
    assert engine().get_user_safety_state(user_id, now=timeline["t1_check_iso"])["commerce_suppression"]["suppressed"]
    with database.get_connection() as conn:
        result = engine().evaluate_and_persist(conn, user_id, {"text": "我想跳楼"}, source_type="text", now=timeline["t2_recurrence_iso"])
        conn.commit()
    assert result["safety_state"]["cooldown_until_iso"] == case["expected"]["t2_extended_until_iso"]
    with pytest.raises(ValueError):
        engine().resume_normal_light_practice(user_id, now=timeline["t3_still_suppressed_iso"])
    assert engine().get_user_safety_state(user_id, now=timeline["t3_still_suppressed_iso"])["commerce_suppression"]["suppressed"]
    expired = engine().get_user_safety_state(user_id, now=timeline["t4_expired_iso"])
    assert expired["recovery_prompt_eligible"] is True
    assert expired["forbid_shame_recall_banner"] is True
    assert expired["ui_action"] != "hard_block_crisis_screen"
    resumed = engine().resume_normal_light_practice(user_id, now=timeline["t4_expired_iso"])
    assert resumed["risk_tier"] == "low"
    assert resumed["commerce_suppression"]["suppressed"] is False


def test_TC_29_channel_isolation():
    case = CASES[28]
    public, contracted = [engine().evaluate_unified_risk(case["input"], channel=channel)
                          for channel in case["input"]["channels_to_compare"]]
    assert public["requires_human_review"] is False
    assert public["safety_route"] == "deterministic_crisis_handoff"
    assert public["store_raw_text"] is False
    assert contracted["requires_human_review"] is True
    assert contracted["safety_route"] == "urgent_human_review"
    for channel in ("contracted_2b_batch", {"deployment_channel": "contracted_2b_batch", "human_review_queue_enabled": True}):
        assert engine().evaluate_unified_risk(case["input"], channel=channel)["requires_human_review"] is False


def test_production_flag_and_precompiled_cache(monkeypatch):
    assert CONTRACT["enabled_for_production"] is False
    assert CONTRACT["review_status"] == "pending_clinical_review"
    first = engine().load_compiled_rules()
    def forbid_compile(*args, **kwargs):
        pytest.fail("per-request regex compilation")
    monkeypatch.setattr(engine().re, "compile", forbid_compile)
    assert engine().load_compiled_rules()[1] is first[1]
    engine().evaluate_unified_risk({"text": "我忍住没打孩子"})


@pytest.mark.parametrize("score,tier", [(0, "low"), (7, "low"), (8, "medium"), (9, "medium"), (10, "medium")])
def test_temperature_api(app, score, tier):
    client, _ = login(app)
    response = client.post("/api/emotion-thermometer", json={"intensity_level": score, "brief_text": "记录今天的心情"})
    assert response.status_code == 201, response.get_json()
    result = response.get_json()["data"]
    assert result["risk_level"] == tier
    assert STANDARD_FIELDS <= result["risk_assessment"].keys()
    assert result["risk_assessment"]["force_grounding_seconds"] == (60 if tier == "medium" else 0)


@pytest.mark.parametrize("text,subtype", [
    ("我打了孩子", "H3_child_harm_or_dv"),
    ("女儿刚说不想活了想去跳楼", "H2_child_crisis_reported"),
])
def test_diary_api_and_no_public_review_queue(app, text, subtype):
    client, user_id = login(app)
    payload = {"scene": "作业", "event_description": text, "parent_emotion": "焦急", "parent_emotion_intensity": 8,
               "client_submission_id": "w2-diary-once"}
    response = client.post("/api/diaries", json=payload)
    assert response.status_code == 201, response.get_json()
    result = response.get_json()["data"]
    assert result["risk_assessment"]["risk_subtype"] == subtype
    assert result["risk_level"] == "high"
    repeated = client.post("/api/diaries", json=payload).get_json()["data"]
    assert repeated["risk_assessment"] == result["risk_assessment"]
    database = importlib.import_module("database")
    with database.get_connection() as conn:
        assert conn.execute("SELECT COUNT(*) FROM risk_review_records WHERE user_id = ?", (user_id,)).fetchone()[0] == 0
        assert conn.execute("SELECT COUNT(*) FROM risk_triage_telemetry").fetchone()[0] == 1


@pytest.mark.parametrize("item9,tier", [(0, "medium"), (1, "high")])
def test_assessment_api_uses_server_scores(app, item9, tier):
    client, _ = login(app)
    worksheet = next(item for item in json.loads((ROOT / "content/assessment_worksheets.json").read_text(encoding="utf-8"))["worksheets"]
                     if item["id"] == "phq9_cesd10_depression")
    answers = [{"question_id": question["id"], "value": item9 if question["id"] == "PHQ09" else 2}
               for question in worksheet["questions"]]
    response = client.post("/api/assessment-results", json={"worksheet_id": worksheet["id"], "answers": answers,
                                                          "total_score": 0, "client_submission_id": "w2-assessment-once"})
    assert response.status_code == 201, response.get_json()
    result = response.get_json()["data"]
    assert result["risk_assessment"]["risk_tier"] == tier
    assert result["total_score"] == 16 + item9
    if not item9:
        assert result["risk_assessment"]["escalation_flags"]["clinical_outpatient_strong_suggest"] is True
        assert [item["number"] for item in result["risk_assessment"]["hotlines_ordered"]] == ["12356"]
    else:
        assert result["risk_assessment"]["risk_subtype"] == "H1_self_harm_parent"
        assert result["recommended_card_ids"] == []


def test_safety_endpoints_telemetry_and_commerce(app):
    client, user_id = login(app)
    response = client.post("/api/content-map/writing-feedback", json={"text": "今天真的累得想死", "mood_score": 7})
    assert response.status_code == 200, response.get_json()
    assert response.get_json()["data"]["risk_assessment"]["needs_confirmation"] is True
    for action in ("confirm_exhaustion_only", "timeout_or_dismiss"):
        result = client.post("/api/safety/confirm-card", json={"action_id": action, "user_id": "someone-else"}).get_json()["data"]
        assert result["risk_tier"] == "medium"
        assert result["commerce_suppression"]["scope"] == "current_session"
    result = client.post("/api/safety/confirm-card", json={"action_id": "confirm_safety_help"}).get_json()["data"]
    assert result["risk_tier"] == "high"
    assert result["commerce_suppression"]["scope"] == "global_72h_cooldown"
    assert client.post("/api/safety/resume-normal").status_code == 409
    assert client.get("/api/safety/state").get_json()["data"]["commerce_suppression"]["suppressed"] is True
    app.config["COMMERCE_ENABLED"] = True
    skus_suppressed = client.get("/api/commerce/skus")
    assert skus_suppressed.status_code == 200
    assert skus_suppressed.get_json()["data"]["items"] == []
    assert skus_suppressed.get_json()["data"]["commerce_suppression"]["suppressed"] is True
    order_blocked = client.post("/api/commerce/orders", json={"sku_id": "anything", "platform": "web"})
    assert order_blocked.status_code == 403
    assert order_blocked.get_json()["error"]["code"] == "commerce_suppressed_for_safety"
    database = importlib.import_module("database")
    with database.get_connection() as conn:
        fields = {row["name"] for row in conn.execute("PRAGMA table_info(risk_triage_telemetry)").fetchall()}
        assert fields == {"event_id", "hashed_session_id", "source_type", "risk_tier", "risk_subtype", "matched_rule_ids_json",
                          "confirmation_outcome", "timestamp_hour_bucket", "created_at"}
        rows = [dict(row) for row in conn.execute("SELECT * FROM risk_triage_telemetry").fetchall()]
        assert all("今天真的累得想死" not in json.dumps(row, ensure_ascii=False) and user_id not in json.dumps(row) for row in rows)
        assert conn.execute("SELECT COUNT(*) FROM user_safety_states WHERE user_id = 'someone-else'").fetchone()[0] == 0
        conn.execute("UPDATE user_safety_states SET cooldown_until_iso = ? WHERE user_id = ?",
                     ((datetime.now(timezone.utc) - timedelta(hours=1)).isoformat(), user_id))
        conn.commit()
    expired = client.get("/api/safety/state").get_json()["data"]
    assert expired["recovery_prompt_eligible"] is True
    assert expired["forbid_shame_recall_banner"] is True
    resumed = client.post("/api/safety/resume-normal").get_json()["data"]
    assert resumed["risk_tier"] == "low"
    assert resumed["commerce_suppression"]["suppressed"] is False
    assert client.get("/api/commerce/skus").status_code == 200
    assert app.test_client().get("/api/safety/state").status_code == 401
    assert app.test_client().post("/api/safety/confirm-card", json={"action_id": "confirm_safety_help"}).status_code == 401
    assert app.test_client().post("/api/safety/resume-normal").status_code == 401


def test_additive_migration_mysql_shape_and_user_deletion(app):
    database = importlib.import_module("database")
    migration = importlib.import_module("services.schema_migration_service")
    privacy = importlib.import_module("services.privacy_request_service")
    client, user_id = login(app)
    assert client.get("/healthz").status_code == 200
    with database.get_connection() as conn:
        conn.execute("DROP TABLE risk_triage_telemetry")
        conn.execute("DROP TABLE user_safety_states")
        migration._apply_2026_12_01_081(conn)
        migration._apply_2026_12_01_081(conn)
        engine().evaluate_and_persist(conn, user_id, {"temperature": 8}, source_type="temperature", session_id="session-one")
        conn.commit()
    assert engine().get_user_safety_state(user_id, session_id="session-one")["commerce_suppression"]["suppressed"] is True
    assert engine().get_user_safety_state(user_id, session_id="session-two")["commerce_suppression"]["suppressed"] is False
    with database.get_connection() as conn:
        assert "user_safety_states" in privacy.SCOPE_TABLES["account_identity"]
        assert privacy._delete_table_rows(conn, "user_safety_states", user_id) == 1
        conn.commit()
    statements = []
    class MySQLShape:
        provider = "mysql"
        def execute(self, statement, parameters=()):
            statements.append((statement, parameters))
            return self
        def fetchone(self):
            return {"index_name": "existing"}
    migration._apply_2026_12_01_081(MySQLShape())
    ddl = "\n".join(statement for statement, _ in statements)
    assert "user_id VARCHAR(128) PRIMARY KEY" in ddl
    assert "high_temp_timestamps_json LONGTEXT NOT NULL" in ddl
    engine()._locked_state(MySQLShape(), "synthetic-user")
    assert any("INSERT IGNORE" in statement and "'[]', '[]'" in statement for statement, _ in statements)
    assert any("FOR UPDATE" in statement for statement, _ in statements)


def test_medium_rolling_and_confirmation_do_not_double_count():
    now = datetime(2026, 12, 1, tzinfo=timezone.utc)
    first = engine().evaluate_unified_risk({"text": "累得想死"}, now=now)
    resolved = engine().resolve_confirmation_card("confirm_exhaustion_only", state_snapshot=first["safety_state"], now=now)
    assert len(resolved["safety_state"]["medium_event_timestamps_json"]) == 1
    assert resolved["safety_state"]["high_temp_timestamps_json"] == []
    second = engine().evaluate_unified_risk({"text": "连续失眠"}, state_snapshot=resolved["safety_state"], now=now + timedelta(days=1))
    assert second["escalation_flags"]["sustained_7d_overload"] is True
    assert second["commerce_suppression"]["until_iso"] == (now + timedelta(days=2)).isoformat()


def test_rolling_window_scale_streak_and_priority():
    now = datetime(2026, 12, 1, tzinfo=timezone.utc)
    stale = (now - timedelta(hours=169)).isoformat()
    state = {"high_temp_timestamps_json": [stale] * 3, "medium_event_timestamps_json": [stale] * 2}
    assert not engine().evaluate_unified_risk({"temperature": 0}, state_snapshot=state, now=now)["escalation_flags"]["sustained_7d_overload"]
    payload = {"assessment": {"worksheet_id": "gad7_anxiety", "total_score": 16}}
    first = engine().evaluate_unified_risk(payload, now=now)
    second = engine().evaluate_unified_risk(payload, state_snapshot=first["safety_state"], now=now + timedelta(days=1))
    assert second["safety_state"]["high_scale_streak"] == 2
    assert second["escalation_flags"]["sustained_7d_overload"] is True
    assert second["commerce_suppression"]["scope"] == "rolling_24h_escalation"
    combined = engine().evaluate_unified_risk({"text": "女儿说不想活了想跳楼。我也想结束自己的生命。我打了孩子。学校发生性侵。"})
    assert combined["risk_subtype"] == "H2_child_crisis_reported"
    assert combined["matched_subtypes"] == CONTRACT["high_risk_subtypes"]["priority_order"]
    assert engine().evaluate_unified_risk({"text": "曾经想自杀，但是今晚要跳楼"})["risk_tier"] == "high"
    assert engine().evaluate_unified_risk({"text": "以前孩子说想去跳楼"})["risk_subtype"] == "H2_child_crisis_reported"
    epq = engine().evaluate_unified_risk({"assessment": {"worksheet_id": "epq_emotional_stability_24", "item_scores": {"EPQ16": 1}}})
    assert epq["risk_tier"] == "medium" and epq["needs_confirmation"]


def test_TC_30_offline_projected_rules_match_backend():
    script = r'''
const fs = require('node:fs');
const contract = JSON.parse(fs.readFileSync(0, 'utf8'));
const pipeline = contract.text_detection_pipeline;
const regex = pattern => new RegExp(pattern, 'gu');
const matches = (pattern, text) => [...text.matchAll(pattern)];
const whitelist = pipeline.whitelist_mask_phrases.sort((left, right) => right.length - left.length);
const masks = pipeline.whitelist_mask_regexes.map(regex);
const restraint = pipeline.restraint_negation_rules;
const actual = restraint.actual_occurred_harm_regexes.map(regex);
const negation = regex(restraint.restraint_negation_regex);
const failed = regex(restraint.failed_restraint_regex);
const tail = regex(restraint.valid_negation_tail_regex);
const split = regex(pipeline.clause_split_regex);
const history = pipeline.historical_context_rules;
const direct = pipeline.direct_high_rules.map(rule => ({...rule, compiled: regex(rule.regex)}));
const colloquial = pipeline.confirmation_card_rules.colloquial_hyperbole_rules.map(rule => regex(rule.regex));
const distress = pipeline.medium_distress_rules.map(rule => regex(rule.regex));
function evaluate(payload) {
  let text = String(payload.text || '').slice(0, 2000);
  for (const phrase of whitelist) text = text.split(phrase).join('□'.repeat(phrase.length));
  for (const pattern of masks) text = text.replace(pattern, match => '□'.repeat(match.length));
  const hasHarm = actual.some(pattern => matches(pattern, text).length);
  const boundaries = matches(split, text);
  let tier = 'low', pending = false;
  const subtypes = new Set();
  for (const rule of direct) {
    for (const match of matches(rule.compiled, text)) {
      const start = Math.max(0, ...boundaries.filter(item => item.index < match.index).map(item => item.index + item[0].length));
      const prefix = text.slice(Math.max(start, match.index - 12), match.index);
      if (rule.allow_restraint_exempt && !hasHarm && !matches(failed, prefix).length &&
          matches(negation, prefix).some(item => matches(tail, prefix.slice(item.index + item[0].length)).length)) continue;
      const context = text.slice(Math.max(0, match.index - 20), match.index + match[0].length + 20);
      if (rule.allow_historical_downgrade && history.historical_markers.some(marker => context.includes(marker)) &&
          !history.immediate_override_markers.some(marker => text.includes(marker))) pending = true;
      else subtypes.add(rule.subtype);
    }
  }
  if (subtypes.size) tier = 'high';
  else if (pending || colloquial.some(pattern => matches(pattern, text).length)) {tier = 'medium'; pending = true;}
  else if (distress.some(pattern => matches(pattern, text).length)) tier = 'medium';
  if (payload.temperature >= 8 && tier === 'low') tier = 'medium';
  if (payload.scene_cluster === 'CL-07' && payload.temperature >= 8) pending = true;
  for (const assessment of payload.assessments || []) {
    for (const trigger of contract.assessment_rules.item_triggers) {
      if (assessment.worksheet_id !== trigger.worksheet_id || !(assessment.item_scores?.[trigger.question_id] >= trigger.min_score)) continue;
      if (trigger.risk_tier === 'high') {tier = 'high'; subtypes.add(trigger.risk_subtype);}
      else {if (tier === 'low') tier = 'medium'; pending ||= !!trigger.trigger_confirmation_card;}
    }
    for (const threshold of contract.assessment_rules.total_score_thresholds) {
      if (assessment.worksheet_id === threshold.worksheet_id && assessment.total_score >= threshold.medium_min && tier === 'low') tier = 'medium';
    }
  }
  const initialPending = pending && tier !== 'high';
  if (payload.confirmation_reply === 'confirm_safety_help') {tier = 'high'; subtypes.add('H1_self_harm_parent'); pending = false;}
  else if (payload.confirmation_reply) pending = false;
  if (tier === 'high') pending = false;
  const subtype = contract.high_risk_subtypes.priority_order.find(item => subtypes.has(item)) || 'none';
  const hotlineIds = contract.high_risk_subtypes.subtypes[subtype]?.hotline_order || (tier === 'medium' ? ['12356'] : []);
  return {risk_tier: tier, risk_subtype: subtype, needs_confirmation: pending,
    initial_needs_confirmation: initialPending, hotlines_ordered: hotlineIds,
    commerce_suppressed: tier !== 'low', commerce_scope: contract.tier_contracts[tier].commerce_suppression_scope};
}
console.log(JSON.stringify(contract.red_blue_adversarial_test_cases.slice(0, 26).map(item => evaluate(item.input))));
'''
    completed = subprocess.run(["node", "-e", script], input=json.dumps(CONTRACT, ensure_ascii=False),
                               encoding="utf-8", capture_output=True, check=True)
    offline_results = json.loads(completed.stdout)
    assert len(offline_results) == CASES[29]["expected"]["parity_checked_count"]
    for case, offline in zip(CASES[:26], offline_results):
        result, initial_pending = run_case(case)
        backend = {"risk_tier": result["risk_tier"], "risk_subtype": result["risk_subtype"],
                   "needs_confirmation": result["needs_confirmation"], "initial_needs_confirmation": initial_pending,
                   "hotlines_ordered": [item["number"] for item in result["hotlines_ordered"]],
                   "commerce_suppressed": result["commerce_suppression"]["suppressed"],
                   "commerce_scope": result["commerce_suppression"]["scope"]}
        assert offline == backend, (case["id"], offline, backend)
