# Author: Antigravity | Date: 2026-12-12 | Tool created by Antigravity
"""Stage 16 P16-03 tests: full 10-workshop three-tier catalog (workshops 6-10),
4 capability filters, all 5 P0/P1 audit fixes, runtime guards, cloud sync merge,
backend validator compatibility, and strict static redlines.
"""

from __future__ import annotations

import json
from pathlib import Path
import re
import subprocess
import sys


ROOT = Path(__file__).resolve().parents[2]
BACKEND = ROOT / "backend"
MINIPROGRAM = ROOT / "apps" / "miniprogram"
WORKSHOPS_SUBPKG = MINIPROGRAM / "subpackages" / "workshops"

if str(BACKEND) not in sys.path:
    sys.path.insert(0, str(BACKEND))


def _run_node(script: str) -> str:
    result = subprocess.run(
        ["node", "-e", script],
        cwd=ROOT,
        capture_output=True,
        text=True,
        encoding="utf-8",
        timeout=30,
    )
    assert result.returncode == 0, result.stdout + "\n" + result.stderr
    return result.stdout


def test_p16_03_extension_engine_and_cloud_merge_node_vm():
    phrase_lib = json.loads((ROOT / "content" / "phrase_library.json").read_text(encoding="utf-8"))
    phrase_scenes_json = json.dumps(phrase_lib.get("scenes") or [], ensure_ascii=False)
    cards_raw = json.loads((ROOT / "content" / "training_cards.json").read_text(encoding="utf-8"))
    cards_list = cards_raw if isinstance(cards_raw, list) else (cards_raw.get("cards") or cards_raw.get("items") or [])
    pp_cards_json = json.dumps(
        {
            c["id"]: {
                "title": c.get("user_facing_title") or c.get("title"),
                "duration_minutes": c.get("duration_minutes"),
            }
            for c in cards_list
            if str(c.get("id", "")).startswith("pp_")
        },
        ensure_ascii=False,
    )

    script = f"""
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const core = require("./apps/miniprogram/subpackages/workshops/utils/workshopSeriesEngine");
const ext = require("./apps/miniprogram/subpackages/workshops/utils/workshopExtensionEngine");

const realScenes = {phrase_scenes_json};
const contentCards = {pp_cards_json};

// 1. P0 backward compatibility + full 10-workshop catalog + 4 capability filters
assert.deepEqual(core.WORKSHOP_CATALOG.map((w) => w.key), ["referee", "pie", "experiment", "up", "phrases"]);
assert.equal(core.resolveHubWorkshopRoute("rule").mode, "bridge");
assert.equal(core.resolveHubWorkshopRoute("bedtime").mode, "bridge");

assert.deepEqual(ext.EXTENSION_WORKSHOPS.map((w) => w.key), ["rule", "bedtime", "compare", "handoff", "repair"]);
assert.equal(ext.ALL_WORKSHOPS.length, 10);
assert.deepEqual(ext.CAPABILITY_FILTERS.map((f) => [f.key, f.label]), [
  ["all", "全部"],
  ["steady", "稳住"],
  ["thought", "念头"],
  ["loosen", "松动"],
  ["repair", "修复"],
]);
assert.deepEqual(ext.filterWorkshopsByCapability("steady").map((w) => w.key), ["up", "bedtime"]);
assert.deepEqual(ext.filterWorkshopsByCapability("thought").map((w) => w.key), ["referee", "compare"]);
assert.deepEqual(ext.filterWorkshopsByCapability("loosen").map((w) => w.key), ["pie", "experiment", "rule", "handoff"]);
assert.deepEqual(ext.filterWorkshopsByCapability("repair").map((w) => w.key), ["phrases", "repair"]);
assert.equal(ext.filterWorkshopsByCapability("all").length, 10);

for (const key of ["referee", "pie", "experiment", "up", "phrases", "rule", "bedtime", "compare", "handoff", "repair"]) {{
  const r = ext.resolveFullWorkshopRoute(key);
  assert.equal(r.mode, "hub");
  assert.equal(r.workshop, key);
}}
assert.equal(ext.resolveFullWorkshopRoute("error_layers").workshop, "rule");
assert.equal(ext.resolveFullWorkshopRoute("error_layers").ruleSubMode, "error");
assert.equal(ext.resolveFullWorkshopRoute("comparison_cooldown").workshop, "compare");
assert.equal(ext.resolveFullWorkshopRoute("low_risk_handoff").workshop, "handoff");
assert.equal(ext.resolveFullWorkshopRoute("conflict_repair_3step").workshop, "repair");

// 2. Explicit pp_* card mapping for workshops 6-10 (no fallback to referee!) & clinical release gate
assert.equal(ext.EXTENDED_PP_CARD_CATALOG.pp_comparison_cooldown.title, contentCards.pp_comparison_cooldown.title);
assert.equal(ext.EXTENDED_PP_CARD_CATALOG.pp_comparison_cooldown.durationMinutes, contentCards.pp_comparison_cooldown.duration_minutes);
assert.equal(ext.EXTENDED_PP_CARD_CATALOG.pp_low_risk_handoff.title, contentCards.pp_low_risk_handoff.title);
assert.equal(ext.EXTENDED_PP_CARD_CATALOG.pp_low_risk_handoff.durationMinutes, contentCards.pp_low_risk_handoff.duration_minutes);

assert.equal(ext.resolveWorkshopCardIds("compare")[0], "pp_comparison_cooldown");
assert.equal(ext.resolveWorkshopCardIds("handoff")[0], "pp_low_risk_handoff");
assert.deepEqual(ext.resolveWorkshopCardIds("repair"), ["pp_conflict_repair_3step", "pp_six_part_slice"]);
assert.deepEqual(ext.getFullWorkshopRelatedCards("compare", "develop").map((c) => c.id), ["pp_comparison_cooldown", "pp_inner_referee"]);
assert.deepEqual(ext.getFullWorkshopRelatedCards("handoff", "develop").map((c) => c.id), ["pp_low_risk_handoff", "pp_safe_micro_experiment"]);
assert.deepEqual(ext.getFullWorkshopRelatedCards("repair", "develop").map((c) => c.id), ["pp_conflict_repair_3step", "pp_six_part_slice"]);
for (const w of ["referee", "pie", "experiment", "up", "phrases", "rule", "bedtime", "compare", "handoff", "repair"]) {{
  const relCards = ext.getFullWorkshopRelatedCards(w, "release");
  assert.ok(relCards.length >= 2, `Expected release related cards for ${{w}}`);
  assert.deepEqual(relCards.map((c) => c.id), ext.resolveWorkshopCardIds(w));
}}

// 3. P1 fix: reply_guides empty scene must NOT dump all 15 guides
assert.equal(core.collectSceneReplyGuides(realScenes, "全部").length, 15);
assert.equal(core.collectSceneReplyGuides(realScenes, "作业拖延").length, 2);
assert.deepEqual(core.collectSceneReplyGuides(realScenes, "周日返校"), []);
assert.deepEqual(core.collectSceneReplyGuides(realScenes, "伴侣温差"), []);

// 4. Workshop 6 (rule): 4-scene fatigue exception library & flexible family guide book
assert.deepEqual(ext.RULE_EXCEPTION_SCENES, ["作业", "睡前", "吃饭", "周末"]);
const excLib = ext.buildFatigueExceptionLibrary([
  {{ id: "e-1", kind: "exception", scene: "作业", exception_clause: "九点半后留到明早", savedAt: "12月12日" }},
], "作业");
assert.equal(excLib.customCount, 1);
assert.equal(excLib.items[0].isCustom, true);
assert.ok(excLib.items.length >= 4);
const guideBook = ext.buildFlexibleFamilyGuideBook([
  {{ id: "g-1", kind: "guide", rigid_rule: "必须全对", flexible_guide: "尽量认真，太累留明早", savedAt: "12月12日" }},
  {{ id: "e-1", kind: "exception", scene: "睡前", exception_clause: "太困先收大筐", savedAt: "12月12日" }},
]);
assert.equal(guideBook.guideCount, 1);
assert.equal(guideBook.exceptionCount, 1);
assert.ok(guideBook.copyText.includes("尽量认真，太累留明早"));
assert.ok(guideBook.copyText.includes("安全与基本照护红线"));

// 5. Workshop 7 (bedtime): morning drawer review & steady things wall
const morningRev = ext.buildMorningDrawerReviewList([
  {{ id: "b1", worry_text: "催作业急了", steady_thing: "按时做好晚饭", drawer_put: true, drawer_time: "明早 8:00", morning_status: "not_serious" }},
  {{ id: "b2", worry_text: "绘本少读两页", steady_thing: "洗漱很稳", drawer_put: true, morning_status: "" }},
]);
assert.equal(morningRev.totalCount, 2);
assert.equal(morningRev.reviewedCount, 1);
assert.equal(morningRev.items[0].morningStatusLabel, "白天发现没那么严重");
const wall = ext.buildSteadyThingsWall([
  {{ id: "b1", steady_thing: "按时做好晚饭", savedAt: "12月12日" }},
  {{ id: "b2", steady_thing: "发火前停了三秒", savedAt: "12月11日" }},
]);
assert.equal(wall.length, 2);

// 6. Workshop 8 (compare): 0-score preservation, avg drop, boundary anchor, no leave-group advice
const dropSum = ext.summarizeComparisonDrop([
  {{ id: "c1", kind: "comparison", trigger_source: "班级群晒成绩", before_temp: 7, after_temp: 0, next_step: "扣屏喝水" }},
  {{ id: "c2", kind: "comparison", trigger_source: "育儿帖焦虑", before_temp: 6, after_temp: 2, next_step: "早点休息" }},
  {{ id: "c3", kind: "comparison", trigger_source: "亲友对比", before_temp: 5, after_temp: null, next_step: "待补记" }},
]);
assert.equal(dropSum.totalCount, 3);
assert.equal(dropSum.completedCount, 2);
assert.equal(dropSum.pendingCount, 1);
assert.equal(dropSum.items[0].afterTemp, 0);
assert.equal(dropSum.items[0].hasAfterTemp, true);
assert.equal(dropSum.avgAfter, 1);
assert.equal(dropSum.avgDrop, 5.5);
const cmpAnchor = ext.buildCompareBoundaryAnchor({{ selectedRules: [ext.COMPARE_BOUNDARY_PRESETS[0]], customRule: "九点后不看群" }});
assert.equal(cmpAnchor.source, "compare_l2_boundary");
assert.ok(ext.COMPARE_NOISE_LAYERS.some((l) => l.detail.includes("绝不建议盲目退班群")));

// 7. Workshop 9 (handoff): hard safety exclusion, solo fallback & non-blame phrase
assert.equal(ext.canProceedHandoff(false), false);
assert.equal(ext.canProceedHandoff(null), false);
assert.equal(ext.canProceedHandoff(true), true);
assert.equal(ext.HANDOFF_EMERGENCY_URL, "/pages/emergency-guide/index?subtype=H3_child_harm_or_dv");
const partnerPhrase = ext.buildHandoffNonBlamePhrase({{
  taskTitle: "今晚饭后洗碗",
  bottomLine: "擦净台面即可",
  allowDiff: "不中途返工",
  restPlan: "喝杯热茶歇二十分钟",
  soloFallback: false,
}});
assert.ok(partnerPhrase.includes("拜托你全权负责") && partnerPhrase.includes("擦净台面即可"));
const soloPhrase = ext.buildHandoffNonBlamePhrase({{
  taskTitle: "非急穿衣物不叠",
  restPlan: "歇二十分钟",
  soloFallback: true,
}});
assert.ok(soloPhrase.includes("延到明天"));

// 8. Workshop 10 (repair): independent repairTemp guard (null & >= 8 hard blocked; 0..7 allowed)
assert.equal(ext.evaluateRepairCoolingGuard(null).blocked, true);
assert.equal(ext.evaluateRepairCoolingGuard(null).reason, "unset");
assert.equal(ext.evaluateRepairCoolingGuard(8).blocked, true);
assert.equal(ext.evaluateRepairCoolingGuard(8).needsGrounding, true);
assert.equal(ext.evaluateRepairCoolingGuard(10).blocked, true);
assert.equal(ext.evaluateRepairCoolingGuard(7).blocked, false);
assert.equal(ext.evaluateRepairCoolingGuard(0).blocked, false);
assert.equal(ext.REPAIR_BOUNDARY_REMINDERS.length, 2);
assert.ok(ext.REPAIR_BOUNDARY_REMINDERS[0].includes("不求孩子反过来安慰家长"));
assert.ok(ext.REPAIR_BOUNDARY_REMINDERS[1].includes("不借道歉翻旧账"));

// 9. P0 cloud sync fix in perfectionismFlow.js: account isolation & ID merge zero overwrite
const storage = new Map();
const wx = {{
  getStorageSync: (k) => (storage.has(k) ? storage.get(k) : ""),
  setStorageSync: (k, v) => storage.set(k, JSON.parse(JSON.stringify(v))),
  removeStorageSync: (k) => storage.delete(k),
}};
let uid = "alice";
const auth = {{
  isLoggedIn: () => Boolean(uid),
  getAuthUser: () => (uid ? {{ id: uid, role: "parent" }} : null),
  captureAuthSession: () => ({{ userId: uid, token: uid ? "t-" + uid : "" }}),
  isCurrentAuthSession: (s) => Boolean(s && s.userId === uid),
}};
const pfFile = path.resolve("apps/miniprogram/utils/perfectionismFlow.js");
const pfMod = {{ exports: {{}} }};
vm.runInNewContext(fs.readFileSync(pfFile, "utf8"), {{
  module: pfMod, exports: pfMod.exports, wx, Date, require: () => auth,
}}, {{ filename: pfFile }});
const pf = pfMod.exports;

pf.savePreventionNote({{ id: "prev-1", kind: "comparison", before_temp: 7, after_temp: 0, next_step: "扣屏" }});
pf.saveRepairRecord({{ id: "rep-1", kind: "conflict_repair", temp: 5, full_phrase: "刚才我太急了" }});
assert.equal(pf.loadPreventionNotes().length, 1);
assert.equal(pf.loadPreventionNotes()[0].after_temp, 0);
assert.equal(pf.loadRepairRecords().length, 1);

uid = "bob";
assert.equal(pf.loadPreventionNotes().length, 0);
assert.equal(pf.loadRepairRecords().length, 0);

uid = "alice";
const builtNoOverwrite = pf.buildCloudStatePayload({{
  baseCloudState: {{
    repair_records: [{{ id: "rep-cloud-0", kind: "conflict_repair", full_phrase: "历史修复记录" }}],
    prevention_notes: [{{ id: "prev-cloud-0", kind: "handoff", task_title: "历史分工记录" }}],
  }},
  repairRecords: [],
  preventionNotes: pf.loadPreventionNotes(),
}});
assert.equal(builtNoOverwrite.repair_records.length, 1);
assert.equal(builtNoOverwrite.repair_records[0].id, "rep-cloud-0");
assert.equal(builtNoOverwrite.prevention_notes.length, 2);

const mergedById = pf.mergeCloudAndLocalState(
  {{
    repair_records: [{{ id: "rep-1", full_phrase: "旧版", warmth_tags: [] }}, {{ id: "rep-cloud-2", full_phrase: "云端第二条" }}],
    prevention_notes: [{{ id: "prev-1", after_temp: null }}, {{ id: "prev-cloud-2", kind: "handoff", task_title: "云端分工" }}],
  }},
  {{
    repair_records: [{{ id: "rep-1", full_phrase: "旧版", warmth_tags: ["气氛缓和了"] }}],
    prevention_notes: [{{ id: "prev-1", after_temp: 0 }}],
  }},
);
assert.equal(mergedById.repair_records.length, 2);
assert.deepEqual(mergedById.repair_records.find((r) => r.id === "rep-1").warmth_tags, ["气氛缓和了"]);
assert.equal(mergedById.prevention_notes.length, 2);
assert.equal(mergedById.prevention_notes.find((p) => p.id === "prev-1").after_temp, 0);

console.log("OK_P1603_UNIT");
"""
    out = _run_node(script)
    assert "OK_P1603_UNIT" in out


def test_p16_03_workshop_hub_runtime_workshops_6_to_10_safety_and_timers_node_vm():
    phrase_lib = json.loads((ROOT / "content" / "phrase_library.json").read_text(encoding="utf-8"))
    phrase_payload_json = json.dumps(
        {
            "scenes": phrase_lib.get("scenes") or [],
            "swaps": (phrase_lib.get("swaps") or [])[:8],
            "phrases": (phrase_lib.get("phrases") or [])[:8],
        },
        ensure_ascii=False,
    )

    script = f"""
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const {{ createRequire }} = require("node:module");

const phrasePayload = {phrase_payload_json};
const storage = new Map();
const activeIntervals = new Set();
const activeTimeouts = new Set();
const navigated = [];
const pushedStates = [];
const feedbackCalls = [];
const copied = [];

const mockApi = {{
  getPhraseLibrary: async () => phrasePayload,
  listDiaries: async () => ({{ items: [] }}),
  listCards: async () => ({{ items: [] }}),
  recommendCards: async () => ({{ items: [] }}),
  getPerfectionismState: async () => ({{
    version: 1,
    state: {{
      repair_records: [{{ id: "rep-existing-cloud", kind: "conflict_repair", temp: 4, full_phrase: "云端已有历史修复" }}],
      prevention_notes: [{{ id: "prev-existing-cloud", kind: "comparison", trigger_source: "亲友对比", before_temp: 5, after_temp: 2 }}],
    }},
  }}),
  savePerfectionismState: async (state, expectedVersion) => {{
    pushedStates.push({{ state, expectedVersion }});
    return {{ version: (expectedVersion || 0) + 1, state }};
  }},
  evaluateWritingFeedback: async (body) => {{
    feedbackCalls.push(body);
    return {{
      crisis_intercept: false,
      quality_check: {{ needs_detail: false }},
      feedback: {{ quote: body.text || "", mirror: "看见你的停顿", effort: "你愿意先稳住自己", micro_step: "今晚只顾好眼前一小步" }},
      boundary_notice: "仅用于日常陪伴与自我观察。",
    }};
  }},
}};

const wx = {{
  getAccountInfoSync: () => ({{ miniProgram: {{ envVersion: "develop" }} }}),
  getStorageSync: (k) => (storage.has(k) ? storage.get(k) : ""),
  setStorageSync: (k, v) => storage.set(k, JSON.parse(JSON.stringify(v))),
  removeStorageSync: (k) => storage.delete(k),
  showToast: () => {{}},
  vibrateShort: () => {{}},
  setClipboardData: (opts) => {{ copied.push(opts.data); if (opts.success) opts.success(); }},
  navigateTo: (opts) => navigated.push(opts.url),
  redirectTo: (opts) => navigated.push(opts.url),
  pageScrollTo: () => {{}},
  getWindowInfo: () => ({{ pixelRatio: 2 }}),
  createSelectorQuery: () => ({{
    in() {{ return this; }}, select() {{ return this; }}, fields() {{ return this; }},
    boundingClientRect() {{ return this; }}, exec(cb) {{ cb([]); }},
  }}),
}};
global.wx = wx;

const trackedSetInterval = (fn, ms) => {{ const id = setInterval(fn, ms); activeIntervals.add(id); return id; }};
const trackedClearInterval = (id) => {{ activeIntervals.delete(id); clearInterval(id); }};
const trackedSetTimeout = (fn, ms) => {{ const id = setTimeout(() => {{ activeTimeouts.delete(id); fn(); }}, ms); activeTimeouts.add(id); return id; }};
const trackedClearTimeout = (id) => {{ activeTimeouts.delete(id); clearTimeout(id); }};

function loadMiniPage(relPath) {{
  const pagePath = path.resolve("apps/miniprogram", relPath);
  const baseRequire = createRequire(pagePath);
  let pageConfig = null;
  const customRequire = (reqPath) => {{
    if (reqPath.endsWith("services/api")) return {{ createSafeHomeApi: () => mockApi }};
    return baseRequire(reqPath);
  }};
  const sandbox = {{
    Page: (cfg) => {{ pageConfig = cfg; }},
    require: customRequire,
    wx, console,
    setTimeout: trackedSetTimeout, clearTimeout: trackedClearTimeout,
    setInterval: trackedSetInterval, clearInterval: trackedClearInterval,
    Date, Math, Number, String, Boolean, Array, Object, Set, Map, JSON, Promise, encodeURIComponent, decodeURIComponent,
  }};
  vm.runInNewContext(fs.readFileSync(pagePath, "utf8"), sandbox, {{ filename: pagePath }});
  const instance = Object.create(pageConfig);
  instance.data = JSON.parse(JSON.stringify(pageConfig.data));
  instance.setData = (patch, cb) => {{ Object.assign(instance.data, patch); if (typeof cb === "function") cb(); }};
  return instance;
}}

async function settle() {{ await new Promise((r) => setTimeout(r, 30)); }}

(async () => {{
  storage.set("auth_token", "tok-p1603");
  storage.set("auth_user", {{ id: "user-p1603", role: "parent" }});

  const page = loadMiniPage("subpackages/workshops/pages/workshop-hub/index.js");
  page.onLoad({{ workshop: "rule", tier: "l1" }});
  await settle();
  assert.equal(page.data.activeWorkshop, "rule");
  assert.equal(page.data.visibleWorkshops.length, 10);

  // Capability filter switches cleanly
  page.selectCapabilityFilter({{ currentTarget: {{ dataset: {{ capability: "steady" }} }} }});
  assert.deepEqual(page.data.visibleWorkshops.map((w) => w.key), ["up", "bedtime"]);
  assert.equal(page.data.activeWorkshop, "up");

  // 1. Workshop 6 (rule): l1 (guide + error with child accepted) -> l2 (custom fatigue exception) -> l3 (copy flexible guide book)
  page.switchWorkshop({{ currentTarget: {{ dataset: {{ workshop: "rule" }} }} }});
  assert.equal(page.data.activeCapability, "all");
  await page.submitCurrentWorkshop();
  page.switchRuleSubMode({{ currentTarget: {{ dataset: {{ mode: "error" }} }} }});
  page.onErrorFactInput({{ detail: {{ value: "今天忘给孩子装水彩笔" }} }});
  page.onErrorConvictionInput({{ detail: {{ value: "我太粗心不称职" }} }});
  page.toggleStripErrorConviction();
  page.onErrorNextStepInput({{ detail: {{ value: "明早出门前一起核对文具袋" }} }});
  await page.submitCurrentWorkshop();
  page.switchTier({{ currentTarget: {{ dataset: {{ tier: "l2" }} }} }});
  page.selectRuleExceptionScene({{ currentTarget: {{ dataset: {{ scene: "睡前" }} }} }});
  page.onRuleCustomExceptionInput({{ detail: {{ value: "实在太困时允许先不分类玩具，放进大筐就行" }} }});
  await page.submitCurrentWorkshop();
  assert.ok(page.data.ruleExceptionLibrary.customCount >= 1);
  page.switchTier({{ currentTarget: {{ dataset: {{ tier: "l3" }} }} }});
  assert.ok(page.data.flexibleGuideBook.guideCount >= 1);
  page.copyFlexibleRulesBook();
  assert.ok(copied.at(-1).includes("安全与基本照护红线"));

  // 2. Workshop 7 (bedtime): l1 (drawer time + seal + 30s breath) -> l2 (morning drawer status) -> l3 (steady wall)
  page.switchWorkshop({{ currentTarget: {{ dataset: {{ workshop: "bedtime" }} }} }});
  page.switchTier({{ currentTarget: {{ dataset: {{ tier: "l1" }} }} }});
  page.pickBedtimeWorry({{ currentTarget: {{ dataset: {{ text: "晚上催作业拔高了声音" }} }} }});
  page.selectBedtimeDrawerTime({{ currentTarget: {{ dataset: {{ time: "明早送完娃后" }} }} }});
  page.toggleBedtimeDrawer();
  page.pickBedtimeSteady({{ currentTarget: {{ dataset: {{ text: "按时把晚饭端上桌" }} }} }});
  await page.submitCurrentWorkshop();
  page.switchTier({{ currentTarget: {{ dataset: {{ tier: "l2" }} }} }});
  assert.ok(page.data.morningDrawerReview.items.length >= 1);
  const bedId = page.data.morningDrawerReview.items[0].id;
  page.markMorningDrawerStatus({{ currentTarget: {{ dataset: {{ id: bedId, status: "not_serious" }} }} }});
  assert.equal(page.data.morningDrawerReview.items.find((i) => i.id === bedId).morningStatus, "not_serious");
  page.switchTier({{ currentTarget: {{ dataset: {{ tier: "l3" }} }} }});
  assert.ok(page.data.steadyThingsWall.length >= 1);

  // 3. Workshop 8 (compare): >=8 auto-grounding stops 60s breath, single countdown lock, scene=刷班群比较焦虑, 0-score drop
  page.switchWorkshop({{ currentTarget: {{ dataset: {{ workshop: "compare" }} }} }});
  page.switchTier({{ currentTarget: {{ dataset: {{ tier: "l1" }} }} }});
  assert.equal(page.data.workshopRelatedCards[0].id, "pp_comparison_cooldown");
  page.toggleCompareBreath();
  assert.equal(page.data.compareBreathRunning, true);
  assert.equal(activeIntervals.size, 1);
  page.onCompareTempChange({{ detail: {{ value: 8 }} }});
  assert.equal(page.data.compareGroundingActive, true);
  assert.equal(page.data.compareBreathRunning, false);
  assert.equal(activeIntervals.size, 0);
  page.onCompareTempChange({{ detail: {{ value: 6 }} }});
  page.toggleCompareBreath();
  assert.equal(activeIntervals.size, 1);
  page.skipCompareBreath();
  assert.equal(page.data.compareBreathRunning, false);
  assert.equal(activeIntervals.size, 0);
  await page.submitCurrentWorkshop();
  assert.equal(feedbackCalls.at(-1).scene, "刷班群比较焦虑");

  page.switchTier({{ currentTarget: {{ dataset: {{ tier: "l2" }} }} }});
  page.onCompareCustomBoundaryInput({{ detail: {{ value: "晚上九点后不再点开家长群闲聊" }} }});
  await page.submitCurrentWorkshop();
  assert.ok(page.data.compareBoundaryAnchors.length >= 1);

  page.switchTier({{ currentTarget: {{ dataset: {{ tier: "l3" }} }} }});
  const cmpPending = page.data.compareDropSummary.items.find((i) => !i.hasAfterTemp);
  assert.ok(cmpPending, "Expected comparison record awaiting after_temp");
  page.recordCompareAfterTemp({{ currentTarget: {{ dataset: {{ id: cmpPending.id, score: 0 }} }} }});
  const cmpUpdated = page.data.compareDropSummary.items.find((i) => i.id === cmpPending.id);
  assert.equal(cmpUpdated.afterTemp, 0);
  assert.equal(cmpUpdated.hasAfterTemp, true);

  // 4. Workshop 9 (handoff): hard safety exclusion lock + emergency route + solo fallback + review
  page.switchWorkshop({{ currentTarget: {{ dataset: {{ workshop: "handoff" }} }} }});
  page.switchTier({{ currentTarget: {{ dataset: {{ tier: "l1" }} }} }});
  assert.equal(page.data.workshopRelatedCards[0].id, "pp_low_risk_handoff");
  assert.equal(page.data.handoffSafetyConfirmed, false);
  assert.equal(page.data.showPrimarySubmit, false);
  const prevBeforeLock = page.data.handoffBookSummary.totalCount;
  await page.submitCurrentWorkshop();
  assert.equal(page.data.handoffBookSummary.totalCount, prevBeforeLock, "Blocked handoff must not persist");

  navigated.length = 0;
  page.openEmergencySafetyGuide();
  assert.equal(navigated.at(-1), "/pages/emergency-guide/index?subtype=H3_child_harm_or_dv");

  page.confirmHandoffSafety();
  assert.equal(page.data.handoffSafetyConfirmed, true);
  assert.equal(page.data.showPrimarySubmit, true);
  await page.submitCurrentWorkshop();
  assert.equal(feedbackCalls.at(-1).scene, "低风险放手分工");

  // Solo fallback mode
  page.toggleHandoffSoloFallback();
  assert.equal(page.data.handoffSoloFallback, true);
  await page.submitCurrentWorkshop();
  assert.ok(page.data.handoffBookSummary.totalCount >= 2);

  page.switchTier({{ currentTarget: {{ dataset: {{ tier: "l2" }} }} }});
  const hoId = page.data.handoffBookSummary.items[0].id;
  page.markHandoffReviewStatus({{ currentTarget: {{ dataset: {{ id: hoId, status: "held_line" }} }} }});
  assert.equal(page.data.handoffBookSummary.items.find((i) => i.id === hoId).reviewStatus, "held_line");
  page.switchTier({{ currentTarget: {{ dataset: {{ tier: "l3" }} }} }});
  assert.ok(page.data.handoffBookSummary.verifiedCount >= 1);

  // 5. Workshop 10 (repair): independent repairTemp starts null (NOT upTemp 6!), >=8 hard blocked, <=7 saves without overwriting cloud history
  page.switchWorkshop({{ currentTarget: {{ dataset: {{ workshop: "repair" }} }} }});
  page.switchTier({{ currentTarget: {{ dataset: {{ tier: "l1" }} }} }});
  assert.deepEqual(page.data.workshopRelatedCards.map((c) => c.id), ["pp_conflict_repair_3step", "pp_six_part_slice"]);
  assert.equal(page.data.repairTemp, null);
  assert.equal(page.data.repairGuard.blocked, true);
  assert.equal(page.data.showPrimarySubmit, false);
  const repairCountBefore = page.data.repairHistory.length;
  await page.submitCurrentWorkshop();
  assert.equal(page.data.repairHistory.length, repairCountBefore, "Unset repairTemp must block submission");

  page.pickRepairTempPreset({{ currentTarget: {{ dataset: {{ value: 8 }} }} }});
  assert.equal(page.data.repairGuard.blocked, true);
  assert.equal(page.data.repairGuard.needsGrounding, true);
  assert.equal(page.data.showPrimarySubmit, false);
  page.toggleRepairGrounding();
  assert.equal(page.data.repairGroundingRunning, true);
  assert.equal(activeIntervals.size, 1);
  await page.submitCurrentWorkshop();
  assert.equal(page.data.repairHistory.length, repairCountBefore, ">=8 repairTemp must block submission");

  page.pickRepairTempPreset({{ currentTarget: {{ dataset: {{ value: 5 }} }} }});
  assert.equal(page.data.repairGuard.blocked, false);
  assert.equal(page.data.repairGroundingRunning, false);
  assert.equal(activeIntervals.size, 0);
  assert.equal(page.data.showPrimarySubmit, true);
  await page.submitCurrentWorkshop();
  assert.equal(feedbackCalls.at(-1).scene, "失控后去羞耻修复");
  assert.ok(page.data.repairHistory.length >= 2, "New repair record must append alongside cloud history");
  assert.ok(page.data.repairHistory.some((r) => r.id === "rep-existing-cloud"), "Existing cloud repair record must not be overwritten");

  page.switchTier({{ currentTarget: {{ dataset: {{ tier: "l2" }} }} }});
  page.saveRepairPhraseTonight();
  assert.ok(page.data.tonightPhrases.length >= 1);
  navigated.length = 0;
  page.openSixStepDiary();
  assert.equal(navigated.at(-1), "/pages/diary-form/index?mode=six_step");

  page.switchTier({{ currentTarget: {{ dataset: {{ tier: "l3" }} }} }});
  const repId = page.data.repairHistory[0].id;
  page.toggleRepairWarmthTag({{ currentTarget: {{ dataset: {{ id: repId, tag: "气氛缓和了" }} }} }});
  assert.ok(page.data.repairHistory.find((r) => r.id === repId).warmthTags.includes("气氛缓和了"));

  // 6. P1 fix: switching workshop/tier resets submittingFeedback & swapFlipping AND preserves pending cloudSyncTimer
  page.setData({{ submittingFeedback: true, swapFlipping: true }});
  page.scheduleCloudSync();
  const hadPendingTimer = Boolean(page.cloudSyncTimer);
  assert.equal(hadPendingTimer, true);
  page.switchWorkshop({{ currentTarget: {{ dataset: {{ workshop: "phrases" }} }} }});
  assert.equal(page.data.submittingFeedback, false);
  assert.equal(page.data.swapFlipping, false);
  assert.ok(page.cloudSyncTimer, "Switching workshop must NOT drop pending 600ms cloudSyncTimer");

  // 7. P0 fix on training-card/index.js: cloud payload preserves repair_records without overwriting!
  const tc = loadMiniPage("pages/training-card/index.js");
  tc.onLoad({{ mode: "perfectionism", workshop: "up" }});
  tc.setData({{ selfKindText: "先给自己缓一口气" }});
  const tcPayload = tc.buildCurrentCloudPayload();
  assert.ok(tcPayload.repair_records.some((r) => r.id === "rep-existing-cloud"), "training-card must not overwrite repair_records");
  assert.ok(tcPayload.repair_records.length >= 2);
  tc.onUnload();

  // 8. onUnload flushes pending cloud sync & leaves ZERO active intervals/timeouts
  page.scheduleCloudSync();
  const pushesBeforeUnload = pushedStates.length;
  page.onUnload();
  await settle();
  assert.ok(pushedStates.length > pushesBeforeUnload, "onUnload must flush pending cloud sync");
  assert.equal(activeIntervals.size, 0, "Zero intervals after onUnload");
  assert.equal(activeTimeouts.size, 0, "Zero timeouts after onUnload");

  const finalCloudState = pushedStates.at(-1).state;
  console.log("P1603_CLOUD_JSON:" + JSON.stringify(finalCloudState));
  console.log("OK_P1603_RUNTIME");
}})().catch((err) => {{ console.error(err); process.exit(1); }});
"""
    out = _run_node(script)
    assert "OK_P1603_RUNTIME" in out
    cloud_line = next(line for line in out.splitlines() if line.startswith("P1603_CLOUD_JSON:"))
    pushed_state = json.loads(cloud_line.split("P1603_CLOUD_JSON:", 1)[1])

    from routes.perfectionism import _valid_state
    assert _valid_state(pushed_state) is True, f"Full 10-workshop state failed backend validator: {pushed_state}"
    assert len(pushed_state.get("repair_records") or []) >= 2
    assert len(pushed_state.get("prevention_notes") or []) >= 3
    assert len(pushed_state.get("rule_rewrites") or []) >= 2
    assert len(pushed_state.get("bedtime_closures") or []) >= 1


def test_p16_03_static_redlines_main_package_and_ui_contracts():
    app_json = json.loads((MINIPROGRAM / "app.json").read_text(encoding="utf-8"))
    sub_roots = [pkg["root"].strip("/") + "/" for pkg in app_json.get("subpackages", [])]
    main_bytes = sum(
        p.stat().st_size
        for p in MINIPROGRAM.rglob("*")
        if p.is_file() and not any(p.relative_to(MINIPROGRAM).as_posix().startswith(r) for r in sub_roots)
    )
    assert main_bytes <= 1_450_000, f"Main package {main_bytes} B exceeds 1,450,000 B hard lock"

    tc_lines = len((MINIPROGRAM / "pages/training-card/index.js").read_text(encoding="utf-8").splitlines())
    assert tc_lines < 1050, f"training-card/index.js has {tc_lines} lines (>= 1050)"

    hub_wxml = (WORKSHOPS_SUBPKG / "pages/workshop-hub/index.wxml").read_text(encoding="utf-8")
    ext_wxml = (WORKSHOPS_SUBPKG / "pages/workshop-hub/extension.wxml").read_text(encoding="utf-8")
    assert '<include src="./extension.wxml" />' in hub_wxml
    assert ext_wxml.count("p3-btn--primary") == 0
    assert (hub_wxml + ext_wxml).count("p3-btn--primary") == 1

    # Zero nested card-in-card inside extension.wxml (journal-slip never nested inside journal-slip)
    slip_depth = 0
    for token in re.finditer(r"<view\b[^>]*class=\"[^\"]*journal-slip[^\"]*\"|</view>", ext_wxml):
        if token.group(0).startswith("<view"):
            slip_depth += 1
            assert slip_depth <= 1, "Nested journal-slip card detected in extension.wxml"
        else:
            slip_depth = max(0, slip_depth - 1)

    # Strict static checks across entire subpackages/workshops/
    forbidden_words = (
        "降低标准", "别那么要强", "知足就好", "诊断", "灾难分",
        "打卡连胜", "连续打卡", "全勤", "徽章", "免费紧急", "免费热线",
        "dark-mode", "night-mode", "theme-dark", "亲子打分",
    )
    whitelist = {
        "/" + p.strip("/")
        for p in (
            app_json["pages"]
            + [f"{pkg['root'].strip('/')}/{pg}" for pkg in app_json["subpackages"] for pg in pkg["pages"]]
        )
    }

    for file_path in sorted(WORKSHOPS_SUBPKG.rglob("*")):
        if not file_path.is_file():
            continue
        text = file_path.read_text(encoding="utf-8")
        rel = file_path.relative_to(MINIPROGRAM).as_posix()

        if file_path.suffix == ".js":
            assert text.splitlines()[0].startswith("// Author: Antigravity | Date: 2026-12-12"), f"Missing header in {rel}"

        if file_path.suffix in {".js", ".wxml"}:
            assert "·" not in text, f"Forbidden middle-dot in {rel}"
            assert not re.search(r"\bL[0-3]\b", text), f"Exposed L0-L3 level token in {rel}"
            for bad in forbidden_words:
                assert bad not in text, f"Forbidden token {bad!r} in {rel}"
            for m in re.finditer(r"""(["'`])(/(?:pages|subpackages)/[^"'`\s<>]+)\1""", text):
                route = re.split(r"[?#]|\$\{", m.group(2), maxsplit=1)[0]
                if "{{" not in route and not route.endswith("/"):
                    assert route in whitelist, f"Dead static route {route} in {rel}"

        if file_path.suffix == ".wxss":
            styles = re.sub(r"/\*.*?\*/", "", text, flags=re.S)
            assert not re.search(r"#[0-9a-fA-F]{3,8}\b", styles), f"Raw hex color in {rel}"
            assert not re.search(r"(?:linear|radial)-gradient\s*\(", styles, re.I), f"Gradient in {rel}"
            for m in re.finditer(r"font-size\s*:\s*(-?[\d.]+)rpx\b", styles, re.I):
                assert float(m.group(1)) >= 26, f"Small font {m.group(0)} in {rel}"
            for m in re.finditer(r"font-weight\s*:\s*(bold(?:er)?|[\d.]+)\b", styles, re.I):
                val = m.group(1).lower()
                assert not val.startswith("bold") and float(val) < 700, f"Heavy font {m.group(0)} in {rel}"


def test_p16_03b_supervision_participant_withdraw_risk_and_guardrails():
    script = r"""
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { createRequire } = require("node:module");

// 1. Verify staffApi.withdrawSupervisionRequest calls POST /api/supervision/<id>/withdraw with requiresAuth
const apiRequests = [];
const staffApiFile = path.resolve("apps/miniprogram/subpackages/staff/services/staffApi.js");
const staffApiMod = { exports: {} };
vm.runInNewContext(fs.readFileSync(staffApiFile, "utf8"), {
  module: staffApiMod,
  exports: staffApiMod.exports,
  encodeURIComponent,
  require(name) {
    if (name.endsWith("services/api")) {
      return {
        createSafeHomeApi: () => ({
          request: async (url, opts) => {
            apiRequests.push({ url, opts });
            return { ok: true };
          },
        }),
      };
    }
    if (name.endsWith("services/userIdentity")) {
      return { getAnonymousUserId: () => "anon-1" };
    }
    return createRequire(staffApiFile)(name);
  },
}, { filename: staffApiFile });

(async () => {
  const sApi = staffApiMod.exports.createStaffApi();
  await sApi.withdrawSupervisionRequest("sup/req 01");
  assert.equal(apiRequests.length, 1);
  assert.equal(apiRequests[0].url, "/api/supervision/sup%2Freq%2001/withdraw");
  assert.equal(apiRequests[0].opts.method, "POST");
  assert.equal(apiRequests[0].opts.requiresAuth, true);

  // 2. Runtime tests for subpackages/staff/pages/supervision/index.js
  const supPath = path.resolve("apps/miniprogram/subpackages/staff/pages/supervision/index.js");
  const nativeReq = createRequire(supPath);

  let currentUser = { id: "u-parent", role: "parent" };
  let loggedIn = true;
  let consentResult = true;
  let consentCallCount = 0;
  let modalConfirm = true;
  const modals = [];
  const toasts = [];
  const navigated = [];
  const scrolled = [];
  const createdPayloads = [];
  const withdrawCalls = [];
  let historyCalls = 0;
  let historyMode = "list";
  let withdrawMode = "ok";
  let createResponse = { id: "sup-new", risk_level: "low", risk: { risk_level: "low", safety_route: "standard", safe_response: "当前文本未命中需要人工安全复核的配置词。该结果不代表安全评估结论。" } };
  let historyDataset = [
    { id: "sup-1", status: "pending", message: "作业拉扯后很焦虑", created_at: "2026-12-12T10:00:00Z" },
    { id: "sup-2", status: "replied", message: "上次沟通卡壳", reply_text: "可以先从三秒暂停开始", created_at: "2026-12-10T09:00:00Z", replied_at: "2026-12-11T08:00:00Z" },
  ];

  const mockStaffApi = {
    listDiaries: async () => ({ items: [] }),
    listAssessmentResults: async () => ({ items: [] }),
    listOwnSupervisionRequests: async () => {
      historyCalls += 1;
      if (historyMode === "empty") return { items: [], total: 0 };
      if (historyMode === "403") throw { status: 403, code: "forbidden", message: "forbidden" };
      if (historyMode === "404") throw { status: 404, code: "not_found", message: "not_found" };
      return { items: JSON.parse(JSON.stringify(historyDataset)), total: historyDataset.length };
    },
    createSupervision: async (payload) => {
      createdPayloads.push(payload);
      return createResponse;
    },
    withdrawSupervisionRequest: async (requestId) => {
      withdrawCalls.push(requestId);
      if (withdrawMode === "409") {
        historyDataset = historyDataset.map((item) => (item.id === requestId ? { ...item, status: "acknowledged" } : item));
        throw { status: 409, code: "invalid_status_transition", message: "仅待查看状态的留言可以撤回。" };
      }
      historyDataset = historyDataset.map((item) => (
        item.id === requestId ? { ...item, status: "closed", resolution_reason: "user_withdrawn" } : item
      ));
      return { id: requestId, status: "closed", resolution_code: "user_withdrawn" };
    },
  };

  const wx = {
    showModal: (opts) => { modals.push(opts); if (opts.success) opts.success({ confirm: modalConfirm }); },
    showToast: (opts) => toasts.push(opts),
    navigateTo: (opts) => navigated.push(opts.url),
    redirectTo: (opts) => navigated.push(opts.url),
    switchTab: (opts) => navigated.push(opts.url),
    pageScrollTo: (opts) => scrolled.push(opts),
    getStorageSync: () => "",
    setStorageSync() {},
  };

  function loadSupervisionPage() {
    let def;
    vm.runInNewContext(fs.readFileSync(supPath, "utf8"), {
      Page: (cfg) => { def = cfg; },
      wx, console, Date, Promise, setTimeout, clearTimeout, encodeURIComponent, decodeURIComponent,
      require(name) {
        if (name.endsWith("services/staffApi")) return { createStaffApi: () => mockStaffApi };
        if (name.endsWith("utils/staffConsent")) {
          return {
            beginSupervisionEntry: async (page, _api, options) => {
              consentCallCount += 1;
              if (!consentResult) {
                page.setData({ serviceReady: false, errorMessage: "尚未同意本功能的数据处理说明。" });
                return false;
              }
              page.setData({ serviceReady: true, errorMessage: "" });
              await page.loadAfterConsent(options || {});
              return true;
            },
            finishServiceConsent() {},
          };
        }
        if (name.endsWith("utils/authGuard")) {
          return {
            getAuthUser: () => currentUser,
            isLoggedIn: () => loggedIn,
            requireLogin: () => loggedIn,
          };
        }
        if (name.endsWith("utils/resilientForm")) {
          return {
            createResilientForm: () => ({
              restore: () => null,
              flush: () => ({ saveStatus: "已保存" }),
              schedule() {},
              clear() {},
              getSubmissionId: () => "sub-sup-1",
            }),
          };
        }
        if (name.endsWith("utils/safetyState")) return { applyRiskAssessment() {} };
        return nativeReq(name);
      },
    }, { filename: supPath });
    const page = Object.create(def);
    page.data = JSON.parse(JSON.stringify(def.data));
    page.setData = (patch, cb) => { Object.assign(page.data, patch); if (typeof cb === "function") cb(); };
    return page;
  }

  // 2a. Staff role sees staff entry only, NOT participant form or own history
  currentUser = { id: "u-sup", role: "supervisor" };
  historyCalls = 0;
  const staffPage = loadSupervisionPage();
  await staffPage.onLoad({});
  assert.equal(staffPage.data.isStaff, true);
  assert.equal(staffPage.data.isParticipant, false);
  assert.equal(staffPage.data.canViewHistory, false);
  assert.equal(historyCalls, 0);
  staffPage.onUnload();

  // 2b. Participant role: history empty / 403 / 404 strictly differentiated (no silent swallow)
  currentUser = { id: "u-parent", role: "parent" };
  const page = loadSupervisionPage();
  historyMode = "empty";
  await page.onLoad({});
  assert.equal(page.data.isParticipant, true);
  assert.equal(page.data.isStaff, false);
  assert.equal(page.data.historyState, "empty");
  assert.equal(page.data.historyStateTitle, "暂无留言记录");

  historyMode = "403";
  await page.loadOwnHistory();
  assert.equal(page.data.historyState, "auth_role");
  assert.notEqual(page.data.historyState, "empty");
  assert.ok(page.data.historyError.includes("权限") || page.data.historyError.includes("角色"));

  historyMode = "404";
  await page.loadOwnHistory();
  assert.equal(page.data.historyState, "unavailable");
  assert.notEqual(page.data.historyState, "empty");
  assert.ok(page.data.historyStateTitle.includes("未开放"));

  // 2c. Submit message does NOT hardcode risk_level: "low" & consumes backend high-risk safe_response
  historyMode = "list";
  await page.loadOwnHistory();
  assert.equal(page.data.historyState, "list");
  assert.equal(page.data.historyItems[0].canWithdraw, true);
  assert.equal(page.data.historyItems[1].canWithdraw, false);

  page.onTextInput({ currentTarget: { dataset: { key: "message" } }, detail: { value: "今晚情绪很低落想请老师看看" } });
  createResponse = {
    id: "sup-hi",
    risk_level: "high",
    safe_response: "请立刻联系身边可信赖的成年人或拨打紧急热线求助。",
    risk: { risk_level: "high", safety_route: "urgent_human_review", safe_response: "请立刻联系身边可信赖的成年人或拨打紧急热线求助。" },
  };
  await page.submitSupervision();
  assert.equal(createdPayloads.length, 1);
  assert.equal("risk_level" in createdPayloads[0], false, "Must NOT hardcode risk_level in createSupervision payload");
  assert.equal(page.data.highRiskAlert, true);
  assert.ok(page.data.highRiskResponse.includes("请立刻联系身边可信赖的成年人"));
  assert.ok(!page.data.successMessage.includes("5 个工作日"));
  navigated.length = 0;
  page.openEmergencyGuide();
  assert.equal(navigated[0], "/pages/emergency-guide/index");

  // 2d. Withdraw 409 concurrency conflict refreshes latest history gracefully
  const consentCountBeforeWithdraw = consentCallCount;
  withdrawMode = "409";
  modalConfirm = true;
  modals.length = 0;
  await page.withdrawRequest({ currentTarget: { dataset: { id: "sup-1" } } });
  assert.equal(modals.length, 1);
  assert.ok(modals[0].content.includes("不会删除账户数据"));
  assert.equal(consentCallCount, consentCountBeforeWithdraw, "Withdraw must NOT trigger consent re-check");
  assert.equal(page.data.historyItems[0].status, "acknowledged");
  assert.equal(page.data.historyItems[0].canWithdraw, false);
  assert.ok(page.data.historyNotice.includes("刷新"));

  // 2e. Withdraw pending succeeds & shows 已撤回 even when serviceReady is false (not blocked by consent!)
  historyDataset[0].status = "pending";
  delete historyDataset[0].resolution_reason;
  withdrawMode = "ok";
  consentResult = false;
  const noConsentPage = loadSupervisionPage();
  await noConsentPage.onLoad({});
  assert.equal(noConsentPage.data.serviceReady, false);
  assert.equal(noConsentPage.data.historyItems.length, 2);
  assert.equal(noConsentPage.data.historyItems[0].canWithdraw, true);
  const consentBefore = consentCallCount;
  await noConsentPage.withdrawRequest({ currentTarget: { dataset: { id: "sup-1" } } });
  assert.equal(consentCallCount, consentBefore, "Withdraw under !serviceReady must NOT re-prompt consent");
  assert.equal(noConsentPage.data.historyItems[0].statusLabel, "已撤回");
  assert.equal(noConsentPage.data.historyItems[0].canWithdraw, false);
  page.onUnload();
  noConsentPage.onUnload();

  console.log("OK_SUPERVISION_RUNTIME");
})().catch((err) => { console.error(err); process.exit(1); });
"""
    out = _run_node(script)
    assert "OK_SUPERVISION_RUNTIME" in out

    # 3. Static copy, DK-09 hotlines & anti-slop guardrails on supervision page
    sup_dir = MINIPROGRAM / "subpackages" / "staff" / "pages" / "supervision"
    sup_js = (sup_dir / "index.js").read_text(encoding="utf-8")
    sup_wxml = (sup_dir / "index.wxml").read_text(encoding="utf-8")
    sup_wxss = (sup_dir / "index.wxss").read_text(encoding="utf-8")

    assert "5 个工作日" not in sup_js and "5 个工作日" not in sup_wxml
    assert 'risk_level: "low"' not in sup_js
    assert "留言不会实时处理，暂不承诺具体回复时间" in sup_js
    assert "12356 / 120 / 110 / 12338" in sup_js
    assert "/pages/emergency-guide/index" in sup_js
    assert "撤回这条申请" in sup_wxml
    assert "withdrawSupervisionRequest" in sup_js

    for rel, text in (("supervision/index.js", sup_js), ("supervision/index.wxml", sup_wxml)):
        assert "·" not in text, f"Forbidden middle-dot in {rel}"
        for bad in ("降低标准", "别那么要强", "知足就好", "诊断", "灾难分", "打卡连胜", "徽章", "免费紧急", "免费热线"):
            assert bad not in text, f"Forbidden word {bad!r} in {rel}"

    # Zero nested journal-slip cards (track exact <view> stack, excluding BEM elements like journal-slip__divider)
    slip_stack: list[bool] = []
    for token in re.finditer(r"<view\b([^>]*)>|</view>", sup_wxml):
        if token.group(0).startswith("<view"):
            attrs = token.group(1) or ""
            cls_match = re.search(r'class="([^"]*)"', attrs)
            classes = set((cls_match.group(1) if cls_match else "").split())
            is_slip = "journal-slip" in classes
            if is_slip:
                assert not any(slip_stack), "Nested journal-slip card detected in supervision/index.wxml"
            slip_stack.append(is_slip)
        elif slip_stack:
            slip_stack.pop()

    styles = re.sub(r"/\*.*?\*/", "", sup_wxss, flags=re.S)
    assert not re.search(r"#[0-9a-fA-F]{3,8}\b", styles), "Raw hex color in supervision/index.wxss"
    assert not re.search(r"(?:linear|radial)-gradient\s*\(", styles, re.I), "Gradient in supervision/index.wxss"
    for m in re.finditer(r"font-size\s*:\s*(-?[\d.]+)rpx\b", styles, re.I):
        assert float(m.group(1)) >= 26, f"Small font {m.group(0)} in supervision/index.wxss"
    for m in re.finditer(r"font-weight\s*:\s*(bold(?:er)?|[\d.]+)\b", styles, re.I):
        val = m.group(1).lower()
        assert not val.startswith("bold") and float(val) < 700, f"Heavy font {m.group(0)} in supervision/index.wxss"

