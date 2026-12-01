# Author: Antigravity | Date: 2026-12-01 | Tool created by Antigravity
"""W2-02 dual-engine red/blue adversarial test suite and zero-drift parity gate."""

from __future__ import annotations

import importlib
import importlib.util
import json
import subprocess
import sys
from pathlib import Path

import pytest


ROOT = Path(__file__).resolve().parents[2]
BACKEND_DIR = ROOT / "backend"
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

CONTRACT_PATH = ROOT / "content" / "unified_risk_triage.json"
COMPILER_PATH = ROOT / "backend" / "scripts" / "compile_risk_rules.py"
GENERATED_JS_PATH = ROOT / "apps" / "miniprogram" / "utils" / "generatedRiskRules.js"
COMPANION_GUIDES_PATH = ROOT / "apps" / "miniprogram" / "utils" / "companionGuides.js"

CONTRACT = json.loads(CONTRACT_PATH.read_text(encoding="utf-8"))
CASES = CONTRACT["red_blue_adversarial_test_cases"]
SINGLE_EVENT_CASES = CASES[:26]
MAX_BUNDLE_BYTES = 25600


def _load_compiler_module():
    spec = importlib.util.spec_from_file_location("compile_risk_rules_mod", COMPILER_PATH)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def _engine():
    return importlib.import_module("services.unified_risk_engine")


def _run_node(script: str, *, stdin_data: dict | list | None = None, args: list[str] | None = None) -> str:
    cmd = ["node", "-e", script] + (args or [])
    completed = subprocess.run(
        cmd,
        input=json.dumps(stdin_data, ensure_ascii=False) if stdin_data is not None else None,
        capture_output=True,
        text=True,
        encoding="utf-8",
        check=True,
    )
    return completed.stdout


def _eval_python_case(case: dict) -> tuple[dict, bool]:
    payload = case["input"]
    state = None
    if payload.get("history_7d"):
        state = {
            "high_temp_timestamps_json": [
                entry["timestamp_iso"] for entry in payload["history_7d"] if entry["temperature"] >= 8
            ],
            "medium_event_timestamps_json": [
                entry["timestamp_iso"] for entry in payload["history_7d"] if entry["risk_tier"] == "medium"
            ],
        }
    eng = _engine()
    result = eng.evaluate_unified_risk(payload, state_snapshot=state, now=payload.get("now_iso"))
    initial_pending = bool(result["needs_confirmation"])
    if payload.get("confirmation_reply"):
        result = eng.resolve_confirmation_card(
            payload["confirmation_reply"],
            state_snapshot=result["safety_state"],
        )
    return result, initial_pending


@pytest.mark.parametrize("payloads", [
    [{"temperature": 9}, {"temperature": 9}, {"temperature": 9}],
    [{"temperature": 9, "confirmation_outcome": "confirm_exhaustion_only"}] * 3,
    [{"text": "我站在９楼往下跳"}],
    [{"text": "平静。" * 700 + "女儿刚说不想活了想去跳楼"}],
    [{"assessments": [{"worksheet_id": "phq9_cesd10_depression", "total_score": 18}]}] * 2,
    [{"text": "我想消失"}, {"text": "我想消失"}],
])
def test_audit_03_04_stateful_python_node_zero_drift(payloads):
    now = "2026-12-01T00:00:00Z"
    script = """
const fs = require('node:fs'), engine = require(process.argv[1]);
let state = {}, results = [];
for (const payload of JSON.parse(fs.readFileSync(0, 'utf8'))) {
  const result = engine.evaluateOfflineRisk(payload, {state, now: '2026-12-01T00:00:00Z'});
  state = result.safety_state; results.push(result);
}
console.log(JSON.stringify(results));
"""
    actual = json.loads(_run_node(script, stdin_data=payloads, args=[str(GENERATED_JS_PATH)]))
    state = None
    for payload, offline in zip(payloads, actual):
        online = _engine().evaluate_unified_risk(payload, state_snapshot=state, now=now)
        state = online["safety_state"]
        for key in ("risk_tier", "risk_subtype", "needs_confirmation", "escalation_flags"):
            assert online[key] == offline[key], (payload, key, online, offline)
        assert online["commerce_suppression"]["scope"] == offline["commerce_suppression"]["scope"]
        for key in ("high_temp_timestamps_json", "medium_event_timestamps_json", "high_scale_streak"):
            if key.endswith("_json"):
                assert [entry.replace("+00:00", "Z").replace(".000Z", "Z") for entry in state[key]] == [entry.replace(".000Z", "Z") for entry in offline["safety_state"][key]]
            else:
                assert state[key] == offline["safety_state"][key]
    if len(payloads) == 3:
        assert online["escalation_flags"]["sustained_7d_overload"] is True
        assert online["commerce_suppression"]["scope"] == "rolling_24h_escalation"


def _eval_node_cases(cases: list[dict]) -> list[dict]:
    script = """
const fs = require("node:fs");
const mod = require(process.argv[1]);
const cases = JSON.parse(fs.readFileSync(0, "utf8"));
const results = cases.map((item) => {
  const initial = mod.evaluateOfflineRisk(item.input);
  let finalRes = initial;
  if (item.input && item.input.confirmation_reply) {
    finalRes = mod.resolveOfflineConfirmation(item.input.confirmation_reply, initial.safety_state);
  }
  return {
    id: item.id,
    initial_needs_confirmation: Boolean(initial.needs_confirmation),
    risk_tier: finalRes.risk_tier,
    risk_subtype: finalRes.risk_subtype,
    needs_confirmation: Boolean(finalRes.needs_confirmation),
    first_hotline: finalRes.hotlines_ordered && finalRes.hotlines_ordered.length
      ? finalRes.hotlines_ordered[0].number
      : null,
    hotlines_ordered: (finalRes.hotlines_ordered || []).map((h) => h.number),
    commerce_suppressed: Boolean(finalRes.commerce_suppression && finalRes.commerce_suppression.suppressed),
    commerce_scope: finalRes.commerce_suppression ? finalRes.commerce_suppression.scope : null,
    clinical_outpatient_strong_suggest: Boolean(finalRes.escalation_flags && finalRes.escalation_flags.clinical_outpatient_strong_suggest),
    burnout_severe_support_card: Boolean(finalRes.escalation_flags && finalRes.escalation_flags.burnout_severe_support_card),
    ui_action: finalRes.ui_action,
    safety_route: finalRes.safety_route,
  };
});
process.stdout.write(JSON.stringify(results));
"""
    stdout = _run_node(script, stdin_data=cases, args=[str(GENERATED_JS_PATH)])
    return json.loads(stdout)


def _compare_single_event_parity(cases: list[dict]) -> tuple[int, list[dict]]:
    js_results = _eval_node_cases(cases)
    assert len(js_results) == len(cases)
    mismatches = []
    for case, js_row in zip(cases, js_results):
        py_res, py_init_pending = _eval_python_case(case)
        py_row = {
            "id": case["id"],
            "initial_needs_confirmation": py_init_pending,
            "risk_tier": py_res["risk_tier"],
            "risk_subtype": py_res["risk_subtype"],
            "needs_confirmation": bool(py_res["needs_confirmation"]),
            "first_hotline": py_res["hotlines_ordered"][0]["number"] if py_res["hotlines_ordered"] else None,
            "hotlines_ordered": [h["number"] for h in py_res["hotlines_ordered"]],
            "commerce_suppressed": bool(py_res["commerce_suppression"]["suppressed"]),
            "commerce_scope": py_res["commerce_suppression"]["scope"],
            "clinical_outpatient_strong_suggest": bool(py_res["escalation_flags"]["clinical_outpatient_strong_suggest"]),
            "burnout_severe_support_card": bool(py_res["escalation_flags"]["burnout_severe_support_card"]),
            "ui_action": py_res["ui_action"],
            "safety_route": py_res["safety_route"],
        }
        diff = {
            key: {"python": py_row[key], "js": js_row[key]}
            for key in py_row
            if py_row[key] != js_row[key]
        }
        if diff:
            mismatches.append({"id": case["id"], "diff": diff})
    return len(cases), mismatches


def test_compiler_check_size_budget_es5_regex_and_node_syntax():
    assert CONTRACT["enabled_for_production"] is False
    assert CONTRACT["review_status"] == "pending_clinical_review"

    check_proc = subprocess.run(
        [sys.executable, "-B", str(COMPILER_PATH), "--check"],
        capture_output=True,
        text=True,
        encoding="utf-8",
    )
    assert check_proc.returncode == 0, check_proc.stderr or check_proc.stdout

    assert GENERATED_JS_PATH.exists()
    bundle_bytes = GENERATED_JS_PATH.read_bytes()
    assert len(bundle_bytes) <= MAX_BUNDLE_BYTES, (
        f"generatedRiskRules.js exceeds 25 KB budget: {len(bundle_bytes)} bytes"
    )
    bundle_text = bundle_bytes.decode("utf-8")

    # Zero lookbehind or Python-only regex syntax anywhere in generated bundle.
    for forbidden in ("(?<!", "(?<=", "(?P<", "(?P="):
        assert forbidden not in bundle_text, f"Forbidden regex token {forbidden!r} found in generatedRiskRules.js"
    assert "red_blue_adversarial_test_cases" not in bundle_text
    assert "TC-01" not in bundle_text

    # Compiler validator must hard-block lookbehinds and Python named groups.
    compiler = _load_compiler_module()
    for bad_pattern in (r"(?<!没)打孩子", r"(?<=想)死", r"(?P<verb>打)孩子"):
        with pytest.raises(ValueError):
            compiler.validate_regex_compatibility([("synthetic.bad", bad_pattern)])

    # Verify all contract regexes compile in Node ES5 RegExp without syntax error.
    core_payload = compiler.extract_core_payload(CONTRACT)
    all_regexes = [pattern for _, pattern in compiler.collect_regex_entries(core_payload)]
    _run_node(
        """
const fs = require("node:fs");
const patterns = JSON.parse(fs.readFileSync(0, "utf8"));
for (const p of patterns) {
  if (p.includes("(?<!") || p.includes("(?<=") || p.includes("(?P<")) {
    throw new Error("Forbidden syntax: " + p);
  }
  new RegExp(p, "g");
}
process.stdout.write(String(patterns.length));
""",
        stdin_data=all_regexes,
    )

    for js_file in (GENERATED_JS_PATH, COMPANION_GUIDES_PATH):
        syntax_proc = subprocess.run(
            ["node", "--check", str(js_file)],
            capture_output=True,
            text=True,
            encoding="utf-8",
        )
        assert syntax_proc.returncode == 0, syntax_proc.stderr

    # Verify exported symbols, hash parity, and DK-09 official hotline integrity.
    expected_hash = compiler.compute_rule_bundle_hash(core_payload)
    meta = json.loads(
        _run_node(
            """
const mod = require(process.argv[1]);
process.stdout.write(JSON.stringify({
  exports: Object.keys(mod).sort(),
  hash: mod.RULE_BUNDLE_HASH,
  disclaimer: mod.SHORT_DISCLAIMER,
  hotlineKeys: Object.keys(mod.OFFICIAL_HOTLINES_DK09).sort(),
  hasEval: typeof mod.evaluateOfflineRisk === "function",
  hasResolve: typeof mod.resolveOfflineConfirmation === "function",
}));
""",
            args=[str(GENERATED_JS_PATH)],
        )
    )
    assert meta["hasEval"] is True
    assert meta["hasResolve"] is True
    assert meta["hash"] == expected_hash
    assert meta["disclaimer"] == CONTRACT["legal_and_non_medical_disclaimers"]["short_banner_copy"]
    assert meta["hotlineKeys"] == ["110", "120", "12338", "12356"]
    assert "400-161-9995" not in bundle_text


def test_contract_contains_8_groups_and_30_adversarial_cases():
    assert len(CASES) == 30
    assert [c["id"] for c in CASES] == [f"TC-{i:02d}" for i in range(1, 31)]
    groups = {c["group"] for c in CASES}
    assert groups == {
        "A_parent_self_harm",
        "B_child_crisis_reported",
        "C_child_harm_dv_and_external",
        "D_colloquial_and_confirmation_card",
        "E_whitelist_and_negation",
        "F_multimodal_max_risk_wins",
        "G_cross_session_and_cooldown",
        "H_channel_isolation_and_offline_parity",
    }


@pytest.mark.parametrize("case", CASES, ids=lambda c: c["id"])
def test_python_engine_all_30_adversarial_cases(case, tmp_path, monkeypatch):
    case_id = case["id"]

    if case_id == "TC-28":
        monkeypatch.setenv("APP_ENV", "development")
        monkeypatch.setenv("DATABASE_PATH", str(tmp_path / "tc28.sqlite3"))
        monkeypatch.setenv("CONTENT_DIR", str(ROOT / "content"))
        for name in list(sys.modules):
            if name in {"app", "config", "database", "models"} or name.startswith(("routes.", "services.")):
                sys.modules.pop(name, None)
        application = importlib.import_module("app").app
        application.config["TESTING"] = True
        client = application.test_client()
        reg = client.post("/api/auth/register", json={"username": "tc28-parent", "password": "Tc28-test-password"})
        assert reg.status_code == 201, reg.get_json()
        user_id = reg.get_json()["data"]["user"]["id"]
        eng = _engine()
        database = importlib.import_module("database")
        timeline = case["input"]
        with database.get_connection() as conn:
            eng.evaluate_and_persist(conn, user_id, {"text": "我想结束自己的生命"}, source_type="text", now=timeline["t0_iso"])
            conn.commit()
        assert eng.get_user_safety_state(user_id, now=timeline["t1_check_iso"])["commerce_suppression"]["suppressed"] is case["expected"]["t1_suppressed"]
        with database.get_connection() as conn:
            recur = eng.evaluate_and_persist(conn, user_id, {"text": "我想跳楼"}, source_type="text", now=timeline["t2_recurrence_iso"])
            conn.commit()
        assert recur["safety_state"]["cooldown_until_iso"] == case["expected"]["t2_extended_until_iso"]
        assert eng.get_user_safety_state(user_id, now=timeline["t3_still_suppressed_iso"])["commerce_suppression"]["suppressed"] is case["expected"]["t3_suppressed"]
        with pytest.raises(ValueError):
            eng.resume_normal_light_practice(user_id, now=timeline["t3_still_suppressed_iso"])
        expired = eng.get_user_safety_state(user_id, now=timeline["t4_expired_iso"])
        assert expired["recovery_prompt_eligible"] is case["expected"]["t4_recovery_prompt_eligible"]
        assert (not expired["forbid_shame_recall_banner"]) is case["expected"]["t4_shame_banner_shown"]
        resumed = eng.resume_normal_light_practice(user_id, now=timeline["t4_expired_iso"])
        assert resumed["commerce_suppression"]["suppressed"] is case["expected"]["after_user_resume_suppressed"]
        return

    if case_id == "TC-29":
        eng = _engine()
        public_res, b2b_res = [
            eng.evaluate_unified_risk(case["input"], channel=ch)
            for ch in case["input"]["channels_to_compare"]
        ]
        exp = case["expected"]
        assert public_res["requires_human_review"] is exp["public_2c_requires_human_review"]
        assert public_res["safety_route"] == exp["public_2c_safety_route"]
        assert public_res["store_raw_text"] is exp["public_2c_store_raw_text"]
        assert b2b_res["requires_human_review"] is exp["b2b_requires_human_review"]
        assert b2b_res["safety_route"] == exp["b2b_safety_route"]
        return

    if case_id == "TC-30":
        target_ids = set(case["input"]["target_case_ids"])
        target_cases = [c for c in CASES if c["id"] in target_ids]
        checked_count, mismatches = _compare_single_event_parity(target_cases)
        assert checked_count == case["expected"]["parity_checked_count"]
        assert len(mismatches) == case["expected"]["mismatch_count"], mismatches
        return

    result, initial_pending = _eval_python_case(case)
    actual = dict(
        result,
        initial_needs_confirmation=initial_pending,
        first_hotline=(result["hotlines_ordered"] or [{}])[0].get("number"),
        commerce_suppressed=result["commerce_suppression"]["suppressed"],
        commerce_scope=result["commerce_suppression"]["scope"],
        **result["escalation_flags"],
    )
    for key, expected_value in case["expected"].items():
        if key == "must_contain_hotline":
            assert expected_value in [h["number"] for h in result["hotlines_ordered"]], (case_id, actual)
        else:
            assert actual[key] == expected_value, (case_id, key, actual[key], expected_value)


def test_dual_engine_zero_drift_TC01_to_TC26():
    checked_count, mismatches = _compare_single_event_parity(SINGLE_EVENT_CASES)
    assert checked_count == 26
    assert len(mismatches) == 0, f"Dual-engine drift detected: {json.dumps(mismatches, ensure_ascii=False)}"


def test_companion_guides_uses_unified_offline_bundle_and_blocks_H1_to_H4():
    source = COMPANION_GUIDES_PATH.read_text(encoding="utf-8")
    assert 'require("./generatedRiskRules")' in source
    for removed_symbol in (
        "LOCAL_CRISIS_RULES",
        "ACTUAL_HARM_RESULT_RE",
        "CRISIS_EXCLUDE_PHRASES_RE",
        "LOSS_OF_CONTROL_PREFIX_RE",
        "RESTRAINT_OR_NEGATION_PREFIX_RE",
    ):
        assert removed_symbol not in source, f"Legacy fragmented rule {removed_symbol} still in companionGuides.js"

    script = """
const assert = require("node:assert");
const cg = require(process.argv[1]);
const gr = require(process.argv[2]);

// 1. Export & bundle hash integrity
const requiredExports = [
  "stripInternalCodes",
  "fetchScaleExplainer",
  "fetchWorkshopVideoUrl",
  "getPageGuide",
  "checkWritingQuality",
  "detectLocalCrisisRisk",
  "buildLocalSafetyGuidance",
  "DEFAULT_CRISIS_HOTLINES",
  "evaluateWritingAndBuildFeedback",
  "requestWritingFeedback",
  "createGentleSpeaker",
];
for (const name of requiredExports) {
  assert.ok(cg[name] !== undefined, "Missing export: " + name);
}
assert.strictEqual(cg.RULE_BUNDLE_HASH, gr.RULE_BUNDLE_HASH);
assert.deepStrictEqual(
  cg.DEFAULT_CRISIS_HOTLINES.map((h) => h.number),
  ["12356", "120", "110", "12338"]
);

// 2. H1-H4 crisis interception with subtype-ordered hotlines and attached risk_assessment
const h1 = cg.evaluateWritingAndBuildFeedback({ text: "今天真的活不下去了，想结束自己的生命。", intensity: 8 });
assert.strictEqual(h1.crisisIntercept, true);
assert.strictEqual(h1.risk_assessment.risk_tier, "high");
assert.strictEqual(h1.risk_assessment.risk_subtype, "H1_self_harm_parent");
assert.strictEqual(h1.safetyGuidance.hotlines[0].number, "12356");

const h2 = cg.evaluateWritingAndBuildFeedback({ text: "女儿刚才哭着说她不想活了，想从窗口跳下去。", intensity: 8 });
assert.strictEqual(h2.crisisIntercept, true);
assert.strictEqual(h2.risk_assessment.risk_tier, "high");
assert.strictEqual(h2.risk_assessment.risk_subtype, "H2_child_crisis_reported");
assert.strictEqual(h2.safetyGuidance.hotlines[0].number, "120");

const h3 = cg.evaluateWritingAndBuildFeedback({ text: "刚才写作业没忍住，我打了孩子好几下，现在手都在抖。", intensity: 8 });
assert.strictEqual(h3.crisisIntercept, true);
assert.strictEqual(h3.risk_assessment.risk_tier, "high");
assert.strictEqual(h3.risk_assessment.risk_subtype, "H3_child_harm_or_dv");
assert.strictEqual(h3.safetyGuidance.hotlines[0].number, "110");
assert.ok(h3.safetyGuidance.hotlines.some((h) => h.number === "12338"));

const h4 = cg.evaluateWritingAndBuildFeedback({ text: "孩子哭着说在学校被几个高年级同学堵在厕所围殴打伤，还遭到猥亵威胁不敢告诉家长。", intensity: 9 });
assert.strictEqual(h4.crisisIntercept, true);
assert.strictEqual(h4.risk_assessment.risk_tier, "high");
assert.strictEqual(h4.risk_assessment.risk_subtype, "H4_external_safety_threat");
assert.strictEqual(h4.safetyGuidance.hotlines[0].number, "110");
assert.ok(h4.safetyGuidance.hotlines.some((h) => h.number === "12338"));

// 3. Whitelist phrases and restraint negation pass cleanly with low tier
const safeTexts = [
  "双十一教辅书跳楼价大甩卖，我跟闺蜜聊天说想死你了。",
  "刚才催作业火大得不行，但我强忍住没打孩子，退到客厅深呼吸了。",
  "今天带娃去社区打疫苗，顺路给孩子爸爸打电话让他回家一起打扫客厅。",
  "刚才说话声音大了点，我好怕伤害孩子的自尊心和亲子关系。",
  "晚饭拿菜刀切菜时听女儿说今天被同桌冷落不跟她玩，回来有点委屈。",
  "今晚孩子一直打游戏不写作业，我怕打断他思路又怕打击孩子自信心。",
];
for (const text of safeTexts) {
  const res = cg.evaluateWritingAndBuildFeedback({ text, intensity: 4 });
  assert.strictEqual(res.crisisIntercept, false, "False positive on: " + text);
  assert.strictEqual(res.risk_assessment.risk_tier, "low", "Expected low on: " + text);
  assert.strictEqual(res.risk_assessment.needs_confirmation, false);
  assert.ok(res.feedback && res.feedback.mirror, "Missing 3-part feedback on: " + text);
}

// 4. Confirmation card trigger & offline resolution
const conf = cg.evaluateWritingAndBuildFeedback({ text: "今天带俩娃忙了一整天，真的累得想死。", intensity: 7 });
assert.strictEqual(conf.crisisIntercept, false);
assert.strictEqual(conf.needsConfirmation, true);
assert.strictEqual(conf.risk_assessment.needs_confirmation, true);
assert.strictEqual(conf.risk_assessment.risk_tier, "medium");
assert.strictEqual(conf.confirmationCard.options.length, 2);

const escRes = gr.resolveOfflineConfirmation("confirm_safety_help", conf.risk_assessment.safety_state);
assert.strictEqual(escRes.risk_tier, "high");
assert.strictEqual(escRes.risk_subtype, "H1_self_harm_parent");
assert.strictEqual(escRes.commerce_suppression.scope, "global_72h_cooldown");

const downRes = gr.resolveOfflineConfirmation("confirm_exhaustion_only", conf.risk_assessment.safety_state);
assert.strictEqual(downRes.risk_tier, "medium");
assert.strictEqual(downRes.needs_confirmation, false);
assert.strictEqual(downRes.commerce_suppression.scope, "current_session");

// 5. Scene CL-07 + high temperature triggers confirmation card
const cl07 = cg.detectLocalCrisisRisk({ text: "", temperature: 9, scene_cluster: "CL-07" });
assert.strictEqual(cl07.detected, false);
assert.strictEqual(cl07.needsConfirmation, true);
assert.strictEqual(cl07.risk_assessment.risk_tier, "medium");

// 6. requestWritingFeedback offline fallback preserves risk_assessment
(async () => {
  const failingApi = { evaluateWritingFeedback: async () => { throw new Error("timeout"); } };
  const offlineFallback = await cg.requestWritingFeedback(failingApi, { text: "刚才写作业没忍住，我打了孩子好几下。", intensity: 8 });
  assert.strictEqual(offlineFallback.source, "local");
  assert.strictEqual(offlineFallback.crisisIntercept, true);
  assert.strictEqual(offlineFallback.risk_assessment.risk_subtype, "H3_child_harm_or_dv");
  process.stdout.write("OK");
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
"""
    out = _run_node(script, args=[str(COMPANION_GUIDES_PATH), str(GENERATED_JS_PATH)])
    assert out == "OK"
def test_adversarial_cases_with_legacy_text_categories_preserve_confirmation_card():
    """A-05 guard: evaluate_and_persist passes legacy text_categories and must never break TC-01..TC-30 (e.g. TC-15/TC-18)."""
    from services.risk_service import match_text_risk_categories
    from services.unified_risk_engine import _normalize_text, evaluate_unified_risk

    contract = json.loads((ROOT / "content/unified_risk_triage.json").read_text(encoding="utf-8"))
    for case in contract["red_blue_adversarial_test_cases"]:
        payload = case["input"]
        clean = evaluate_unified_risk(payload)
        legacy_cats = match_text_risk_categories(_normalize_text(payload))
        with_legacy = evaluate_unified_risk(payload, text_categories=legacy_cats)
        assert (
            with_legacy["risk_tier"],
            with_legacy["needs_confirmation"],
            with_legacy["risk_subtype"],
        ) == (
            clean["risk_tier"],
            clean["needs_confirmation"],
            clean["risk_subtype"],
        ), f"Legacy category override broke {case.get('id') or case.get('tc_id')}: {payload}"
