# Author: Antigravity | Date: 2026-12-12 | Tool created by Antigravity
"""Stage 16 P16-02 tests: independent workshops subpackage, 5 core three-tier workshops,
P16-01 6-key cloud sync merge, runtime safety/timers/session guards, and static redlines.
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


def test_workshop_series_engine_and_perfectionism_flow_cloud_merge_node_vm():
    phrase_lib = json.loads((ROOT / "content" / "phrase_library.json").read_text(encoding="utf-8"))
    phrase_scenes_json = json.dumps(phrase_lib.get("scenes") or [], ensure_ascii=False)

    script = f"""
const assert = require("node:assert/strict");
const engine = require("./apps/miniprogram/subpackages/workshops/utils/workshopSeriesEngine");
const visuals = require("./apps/miniprogram/subpackages/workshops/utils/workshopVisuals");
const pf = require("./apps/miniprogram/utils/perfectionismFlow");

const realScenes = {phrase_scenes_json};

// 1. Catalog, bridge routing & tier labels (zero L0/L1/L2/L3 exposure)
assert.deepEqual(engine.WORKSHOP_CATALOG.map((w) => w.key), ["referee", "pie", "experiment", "up", "phrases"]);
assert.deepEqual(engine.TIER_OPTIONS.map((t) => [t.key, t.label]), [
  ["l1", "入门"],
  ["l2", "深化"],
  ["l3", "沉淀"],
]);
assert.equal(engine.resolveHubWorkshopRoute("cooling").workshop, "up");
assert.equal(engine.resolveHubWorkshopRoute("rule").mode, "bridge");
assert.equal(engine.resolveHubWorkshopRoute("bedtime").mode, "bridge");
assert.ok(engine.resolveHubWorkshopRoute("rule").url.includes("workshop=rule"));
assert.ok(engine.resolveHubWorkshopRoute("bedtime").url.includes("workshop=bedtime"));

// 2. Monotonic workshop mastery (never resets, zero L1/L2/L3 in UI summary)
let m = {{}};
let b1 = engine.bumpWorkshopMastery(m, "referee", "l1", new Date("2026-12-10T10:00:00Z"));
let b2 = engine.bumpWorkshopMastery(b1.masteryMap, "referee", "l2", new Date("2026-12-12T10:00:00Z"));
assert.equal(b2.entry.l1, 1);
assert.equal(b2.entry.l2, 1);
assert.equal(b2.entry.l3, 0);
assert.equal(b2.entry.count, 2);
assert.equal(b2.entry.last_at, "2026-12-12");
assert.equal(b2.summary.badgeText, "已记 2 次");
assert.ok(!/L[0-3]/.test(b2.summary.badgeText + b2.summary.detailText));

// 3. Pie (E-140): 3-tier observation, non-parenting micro-budget, cross-date snapshot diff
const obsHigh = engine.describePieTierObservation([
  {{ id: "mother", label: "养育与陪伴", pct: 70, weight: 70 }},
  {{ id: "work", label: "工作与事务", pct: 20, weight: 20 }},
  {{ id: "rest", label: "身体与休息", pct: 10, weight: 10 }},
], "mother");
assert.equal(obsHigh.tier, "concentrated");
const obsMid = engine.describePieTierObservation([
  {{ id: "mother", label: "养育与陪伴", pct: 48, weight: 48 }},
  {{ id: "work", label: "工作与事务", pct: 32, weight: 32 }},
  {{ id: "rest", label: "身体与休息", pct: 20, weight: 20 }},
], "mother");
assert.equal(obsMid.tier, "moderate");
const obsDist = engine.describePieTierObservation([
  {{ id: "mother", label: "养育与陪伴", pct: 35, weight: 35 }},
  {{ id: "work", label: "工作与事务", pct: 35, weight: 35 }},
  {{ id: "rest", label: "身体与休息", pct: 30, weight: 30 }},
], "mother");
assert.equal(obsDist.tier, "distributed");

const cands = engine.extractNonParentingCandidates(
  [{{ id: "mother", label: "养育与陪伴", pct: 70 }}, {{ id: "rest", label: "身体与休息", pct: 30 }}],
  [{{ id: "mother", label: "养育与陪伴", pct: 50 }}, {{ id: "rest", label: "身体与休息", pct: 35 }}, {{ id: "alone", label: "独处喘息", pct: 15 }}],
  true,
);
assert.equal(cands[0].label, "独处喘息");
assert.equal(cands[0].delta, 15);
const pieAnchor = engine.buildPieMicroBudgetAnchor({{ role: "独处喘息", activity: "去楼下慢走 15 分钟", dayLabel: "今晚睡前" }});
assert.equal(pieAnchor.source, "pie_l2_budget");
assert.ok(pieAnchor.trigger.includes("独处喘息"));

const pieComp = engine.buildPieSnapshotComparison([
  {{ id: "s2", dateLabel: "12 月 12 日", modeLabel: "想松动一点", summary: "养育与陪伴 55%、工作与事务 20%、身体与休息 25%" }},
  {{ id: "s1", dateLabel: "12 月 1 日", modeLabel: "现在的分配", summary: "养育与陪伴 70%、工作与事务 20%、身体与休息 10%" }},
]);
assert.equal(pieComp.available, true);
assert.equal(pieComp.deltas.find((d) => d.label === "养育与陪伴").delta, -15);
assert.equal(pieComp.deltas.find((d) => d.label === "身体与休息").delta, 15);
const pieBars = visuals.buildPieComparisonBarData(pieComp);
assert.equal(pieBars.available, true);
assert.equal(pieBars.baselineSegments.length, 3);

// 4. Referee (E-141): 6 presets, 4 replies, CFT 3-step, recurring themes
assert.equal(engine.REFEREE_PRESET_OPTIONS.length, 6);
assert.equal(engine.REFEREE_KIND_REPLY_OPTIONS.length, 4);
const cft = engine.buildCftProtectiveResponse({{
  worry: "怕孩子以后吃亏",
  thanks: "谢谢你的提醒",
  decision: "今晚先按七分收尾",
}});
assert.ok(cft.includes("怕孩子以后吃亏") && cft.includes("谢谢你的提醒") && cft.includes("今晚先按七分收尾"));
const themes = engine.summarizeRecurringCriticThemes([
  {{ quote: "刚才又没忍住发火，我根本带不好孩子。", volume: 3 }},
  {{ quote: "明明懂道理还管不住脾气，又凶孩子了。", volume: 2 }},
  {{ quote: "别家都能盯好作业，就我盯不住。", volume: 4 }},
]);
assert.equal(themes.totalCount, 3);
assert.equal(themes.avgVolume, 3);
assert.equal(themes.lowVolumeCount, 2);
assert.equal(themes.themes[0].key, "anger");

// 5. Experiment (E-140): 6 W13 presets, 2-band stage ladder, expectancy gap preserving 0
assert.equal(engine.W13_SAFE_EXPERIMENTS.length, 6);
assert.ok(engine.W13_SAFE_EXPERIMENTS.some((e) => e.label.includes("家长群接龙晚回半小时")));
assert.ok(engine.W13_SAFE_EXPERIMENTS.some((e) => e.label.includes("错题留一两道明早再改")));
const mildLadder = engine.getExperimentLadderByStage("primary", "mild");
const modLadder = engine.getExperimentLadderByStage("primary", "moderate");
assert.ok(mildLadder.principle.includes("2 到 3 分紧张也算成功"));
assert.ok(mildLadder.items.length >= 2 && modLadder.items.length >= 2);
const gapSum = engine.summarizeExperimentExpectancyGap([
  {{ id: "e1", kind: "experiment", title: "实验一", expectedSeverity: 7, expectedDistress: 6, actualSeverity: 0, actualDistress: 2, afterRecorded: true }},
  {{ id: "e2", kind: "experiment", title: "实验二", expectedSeverity: 5, expectedDistress: 6, afterRecorded: false }},
]);
assert.equal(gapSum.completedCount, 1);
assert.equal(gapSum.pendingCount, 1);
assert.equal(gapSum.avgActualSeverity, 0);
assert.equal(gapSum.avgSeverityDrop, 7);
const expBars = visuals.buildExperimentGapBarData({{ expectedSeverity: 7, actualSeverity: 1, expectedDistress: 6, actualDistress: 2, afterRecorded: true }});
assert.ok(expBars.severityGapText.includes("6 分"));

// 6. Cooling (up, E-141): W13 fixed flipFriendSentenceToSelf, MSC chips, brake anchor, soothing library
const flipped1 = engine.flipFriendSentenceToSelf("换作谁连着忙工作又盯作业都会绷不住，你别再苛责自己，你可以先歇五分钟。");
assert.ok(!flipped1.includes("换作谁"));
assert.ok(flipped1.includes("我不用再") && flipped1.includes("我允许自己"));
assert.equal(engine.COMMON_HUMANITY_CHIPS.length, 3);
assert.equal(engine.FRIEND_COMFORT_PRESETS.length, 3);
const brake = engine.buildBodyBrakeAnchor({{ signal: "喉咙发紧", action: "退后半步喝温水数三秒", planB: "去阳台透两分钟气" }});
assert.equal(brake.source, "up_l2_brake");
const sootheLib = engine.buildPersonalSoothingLibrary([
  {{ id: "c1", self_kind: "第一句安抚", temp: 7, savedAt: "12月10日" }},
  {{ id: "c2", self_kind: "第二句安抚", temp: 5, savedAt: "12月11日" }},
], "c2");
assert.equal(sootheLib[0].id, "c2");
assert.equal(sootheLib[0].isPinned, true);

// 7. Phrases (E-141 & E-007): all 15 reply_guides, savedOnly filter, diary snippets, follow-up
const allGuides = engine.collectSceneReplyGuides(realScenes, "全部");
assert.equal(allGuides.length, 15);
const hwGuides = engine.collectSceneReplyGuides(realScenes, "作业拖延");
assert.equal(hwGuides.length, 2);
const deckSaved = engine.buildPhraseDeck({{
  allSwaps: engine.FALLBACK_PHRASE_SWAPS,
  customSwaps: [],
  scene: "全部",
  savedOnly: true,
  tonightPhrases: [engine.FALLBACK_PHRASE_SWAPS[0].better_phrase],
}});
assert.equal(deckSaved.length, 1);
const snips = engine.extractDiarySnippetsForPhrases({{
  items: [
    {{ id: "d1", scene: "作业拖延", automatic_thought: "怎么讲了三遍还是写错，今晚又要熬到十一点" }},
    {{ id: "d2", scene: "睡前冲突", event_description: "刷手机拖了半小时不肯关灯睡觉" }},
  ],
}}, 5);
assert.equal(snips.length, 2);
assert.equal(engine.extractDiarySnippetsForPhrases(null, 5).length, 0);
const followups = engine.buildPhraseFollowupItems(
  ["先喝口水歇五分钟"],
  [{{ id: "cs1", scene: "作业拖延", raw_phrase: "快写", better_phrase: "先挑一道简单的开头" }}],
  [{{ id: "ep1", text: "先喝口水歇五分钟" }}],
);
assert.equal(followups.length, 2);
assert.equal(followups.find((f) => f.betterPhrase === "先喝口水歇五分钟").isEffective, true);

// 8. perfectionismFlow.js 6 P16-01 cloud keys preservation & monotonic workshop_mastery merge
const built = pf.buildCloudStatePayload({{
  slices: pf.PIE_INITIAL_NOW,
  baseCloudState: {{
    workshop_mastery: {{ referee: {{ l1: 3, l2: 1, l3: 0, count: 4, last_at: "2026-12-09" }} }},
    prevention_notes: [{{ id: "p1", kind: "comparison", note: "折叠班群" }}],
    self_check_history: [{{ date: "2026-12-01", grid: {{ "1": true }} }}],
    custom_scenes: [{{ label: "钢琴陪练", cluster_id: "CL-01" }}],
  }},
  workshopMastery: {{ referee: {{ l1: 2, l2: 2, l3: 1, count: 5, last_at: "2026-12-12" }} }},
  ifThenAnchors: [brake],
  effectivePhrases: [{{ id: "ep1", scene: "作业拖延", text: "先挑顺手的一题开头" }}],
}});
assert.equal(built.workshop_mastery.referee.l1, 3); // never decreases!
assert.equal(built.workshop_mastery.referee.l2, 2);
assert.equal(built.workshop_mastery.referee.l3, 1);
assert.equal(built.workshop_mastery.referee.count, 6);
assert.equal(built.if_then_anchors.length, 1);
assert.equal(built.effective_phrases.length, 1);
assert.equal(built.prevention_notes.length, 1);
assert.equal(built.self_check_history.length, 1);
assert.equal(built.custom_scenes.length, 1);

const merged = pf.mergeCloudAndLocalState(
  {{
    workshop_mastery: {{ referee: {{ l1: 5, l2: 0, l3: 2, count: 7 }}, pie: {{ l1: 2, l2: 1, l3: 0, count: 3 }} }},
    if_then_anchors: [{{ id: "a1", trigger: "云端触发", action: "云端动作" }}],
    effective_phrases: [{{ id: "e1", scene: "睡前冲突", text: "云端管用句" }}],
    prevention_notes: [{{ id: "p1", note: "云端预防" }}],
    self_check_history: [{{ id: "sc1", date: "2026-12-01", grid: {{ "1": true }} }}],
    custom_scenes: ["钢琴陪练"],
  }},
  {{
    workshop_mastery: {{ referee: {{ l1: 2, l2: 3, l3: 1, count: 6 }} }},
    if_then_anchors: [{{ id: "a2", trigger: "本地触发", action: "本地动作" }}],
    effective_phrases: [{{ id: "e2", scene: "作业拖延", text: "本地管用句" }}],
  }},
);
assert.equal(merged.workshop_mastery.referee.l1, 5);
assert.equal(merged.workshop_mastery.referee.l2, 3);
assert.equal(merged.workshop_mastery.referee.l3, 2);
assert.equal(merged.workshop_mastery.referee.count, 10);
assert.equal(merged.workshop_mastery.pie.l1, 2);
assert.equal(merged.if_then_anchors.length, 2);
assert.equal(merged.effective_phrases.length, 2);
assert.equal(merged.prevention_notes.length, 1);
assert.equal(merged.self_check_history.length, 1);
assert.equal(merged.custom_scenes.length, 1);
console.log("OK_UNIT");
"""
    out = _run_node(script)
    assert "OK_UNIT" in out


def test_workshop_hub_page_runtime_five_workshops_three_tiers_safety_and_timers_node_vm():
    phrase_lib = json.loads((ROOT / "content" / "phrase_library.json").read_text(encoding="utf-8"))
    phrase_payload_json = json.dumps(
        {
            "scenes": phrase_lib.get("scenes") or [],
            "swaps": (phrase_lib.get("swaps") or [])[:12],
            "phrases": (phrase_lib.get("phrases") or [])[:12],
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
const redirected = [];
const pushedStates = [];
let envVersion = "develop";

const pagePath = path.resolve("apps/miniprogram/subpackages/workshops/pages/workshop-hub/index.js");
const baseRequire = createRequire(pagePath);

const mockApi = {{
  getPhraseLibrary: async () => phrasePayload,
  listDiaries: async (params) => ({{
    items: [
      {{ id: "d-1", scene: "作业拖延", automatic_thought: "怎么又写歪了，气死我了" }},
    ],
  }}),
  getPerfectionismState: async () => ({{ version: 1, state: {{ workshop_mastery: {{ referee: {{ l1: 1, l2: 0, l3: 0, count: 1 }} }} }} }}),
  savePerfectionismState: async (state, expectedVersion) => {{
    pushedStates.push({{ state, expectedVersion }});
    return {{ version: (expectedVersion || 0) + 1, state }};
  }},
  evaluateWritingFeedback: async (body) => ({{
    crisis_intercept: false,
    quality_check: {{ needs_detail: false }},
    feedback: {{ quote: body.text || "", mirror: "看见你的紧绷", effort: "你愿意先停一停", micro_step: "今晚先留一口气" }},
    boundary_notice: "仅用于日常陪伴与自我观察。",
  }}),
}};

function makeCtx() {{
  return {{
    setTransform() {{}}, clearRect() {{}}, fillRect() {{}}, strokeRect() {{}},
    beginPath() {{}}, moveTo() {{}}, lineTo() {{}}, quadraticCurveTo() {{}},
    arc() {{}}, closePath() {{}}, fill() {{}}, stroke() {{}}, fillText() {{}},
  }};
}}

function createPageInstance() {{
  let pageConfig = null;
  const wx = {{
    getAccountInfoSync: () => ({{ miniProgram: {{ envVersion }} }}),
    getStorageSync: (k) => (storage.has(k) ? storage.get(k) : ""),
    setStorageSync: (k, v) => storage.set(k, v),
    removeStorageSync: (k) => storage.delete(k),
    showToast: () => {{}},
    vibrateShort: () => {{}},
    setClipboardData: (opts) => opts && opts.success && opts.success(),
    navigateTo: (opts) => navigated.push(opts.url),
    redirectTo: (opts) => redirected.push(opts.url),
    pageScrollTo: () => {{}},
    getWindowInfo: () => ({{ pixelRatio: 2 }}),
    canvasToTempFilePath: (opts) => opts.success({{ tempFilePath: "/tmp/p.png" }}),
    saveImageToPhotosAlbum: (opts) => opts.success(),
    createSelectorQuery: () => ({{
      in() {{ return this; }},
      select() {{ return this; }},
      fields() {{ return this; }},
      boundingClientRect() {{ return this; }},
      exec(cb) {{ cb([{{ node: {{ width: 240, height: 240, getContext: () => makeCtx() }}, width: 240, height: 240, left: 0, top: 0 }}]); }},
    }}),
  }};

  const trackedSetInterval = (fn, ms) => {{
    const id = setInterval(fn, ms);
    activeIntervals.add(id);
    return id;
  }};
  const trackedClearInterval = (id) => {{
    activeIntervals.delete(id);
    clearInterval(id);
  }};
  const trackedSetTimeout = (fn, ms) => {{
    const id = setTimeout(() => {{ activeTimeouts.delete(id); fn(); }}, ms);
    activeTimeouts.add(id);
    return id;
  }};
  const trackedClearTimeout = (id) => {{
    activeTimeouts.delete(id);
    clearTimeout(id);
  }};

  global.wx = wx;
  const customRequire = (reqPath) => {{
    if (reqPath.endsWith("services/api")) {{
      return {{ createSafeHomeApi: () => mockApi }};
    }}
    return baseRequire(reqPath);
  }};

  const code = fs.readFileSync(pagePath, "utf8");
  const sandbox = {{
    Page: (cfg) => {{ pageConfig = cfg; }},
    require: customRequire,
    wx,
    console,
    setTimeout: trackedSetTimeout,
    clearTimeout: trackedClearTimeout,
    setInterval: trackedSetInterval,
    clearInterval: trackedClearInterval,
    Date, Math, Number, String, Boolean, Array, Object, Set, Map, JSON, Promise, encodeURIComponent, decodeURIComponent,
  }};
  vm.runInNewContext(code, sandbox, {{ filename: pagePath }});
  assert.ok(pageConfig, "Page() must register config");
  const instance = Object.create(pageConfig);
  instance.data = JSON.parse(JSON.stringify(pageConfig.data));
  instance.setData = (patch, cb) => {{
    Object.assign(instance.data, patch);
    if (typeof cb === "function") cb();
  }};
  return instance;
}}

async function settle() {{
  await new Promise((r) => setTimeout(r, 25));
}}

(async () => {{
  // 1. Release env formally opens workshop-hub with zero preview banner & real related pp_* cards
  envVersion = "release";
  const releasePage = createPageInstance();
  releasePage.onLoad({{ workshop: "referee" }});
  assert.equal(releasePage.data.pendingReviewBlocked, false);
  assert.equal(releasePage.data.showPendingPreviewBanner, false);
  assert.equal(releasePage.data.activeWorkshop, "referee");
  assert.equal(releasePage.data.workshopRelatedCards.length, 2);
  releasePage.onUnload();

  // 2. Native in-hub loading for rule & bedtime (P16-03 full 10-workshop hub; legacy engine bridge verified in unit test above)
  envVersion = "develop";
  const hubRule = createPageInstance();
  hubRule.onLoad({{ workshop: "rule" }});
  assert.equal(hubRule.data.activeWorkshop, "rule");
  hubRule.onUnload();
  const hubBed = createPageInstance();
  hubBed.onLoad({{ workshop: "bedtime" }});
  assert.equal(hubBed.data.activeWorkshop, "bedtime");
  hubBed.onUnload();

  // 3. Logged-in full 5 workshops x 3 tiers flow
  storage.set("auth_token", "tok-p1602");
  storage.set("auth_user", {{ id: "user-p1602", role: "parent" }});
  const page = createPageInstance();
  page.onLoad({{ workshop: "referee", tier: "l1" }});
  await settle();
  assert.equal(page.data.pendingReviewBlocked, false);
  assert.equal(page.data.showPendingPreviewBanner, false);
  assert.equal(page.data.sceneReplyGuides.length, 7);
  assert.equal(page.data.recentDiarySnippets.length, 0);

  // Referee l1 -> l2 -> l3
  page.toggleExternalizeThought();
  page.tuneRefereeToThree();
  assert.equal(page.data.refereeVolume, 3);
  await page.submitCurrentWorkshop();
  assert.equal(page.data.instantFeedbackMode, "feedback");
  page.switchTier({{ currentTarget: {{ dataset: {{ tier: "l2" }} }} }});
  await page.submitCurrentWorkshop();
  assert.equal(page.data.workshopMastery.referee.l2, 1);
  page.switchTier({{ currentTarget: {{ dataset: {{ tier: "l3" }} }} }});
  assert.ok(page.data.refereeThemesSummary.totalCount >= 2);

  // Pie l1 -> l2 (if_then_anchors) -> l3 (2 snapshots comparison)
  page.switchWorkshop({{ currentTarget: {{ dataset: {{ workshop: "pie" }} }} }});
  page.switchTier({{ currentTarget: {{ dataset: {{ tier: "l1" }} }} }});
  page.onPieNoteInput({{ detail: {{ value: "今天育儿占七成，想给自己留喘息空间" }} }});
  await page.submitCurrentWorkshop();
  page.switchPieMode({{ currentTarget: {{ dataset: {{ mode: "ease" }} }} }});
  page.addPieRoleSlice({{ currentTarget: {{ dataset: {{ role: "独处喘息" }} }} }});
  page.onPieNoteInput({{ detail: {{ value: "切出一块独处喘息，心里轻一点" }} }});
  await page.submitCurrentWorkshop();
  page.switchTier({{ currentTarget: {{ dataset: {{ tier: "l2" }} }} }});
  await page.submitCurrentWorkshop();
  assert.ok(page.data.pieBudgetAnchors.length >= 1);
  page.switchTier({{ currentTarget: {{ dataset: {{ tier: "l3" }} }} }});
  assert.equal(page.data.pieComparison.available, true);

  // Experiment l1 (0-score preserved) -> l2 (ladder) -> l3 (expectancy gap)
  page.switchWorkshop({{ currentTarget: {{ dataset: {{ workshop: "experiment" }} }} }});
  page.switchTier({{ currentTarget: {{ dataset: {{ tier: "l1" }} }} }});
  page.markActualZero();
  page.onActualTextInput({{ detail: {{ value: "晚回半小时家长群完全没人介意，和平常一样" }} }});
  await page.submitCurrentWorkshop();
  assert.equal(page.data.expGapSummary.completedCount, 1);
  assert.equal(page.data.expGapSummary.avgActualSeverity, 0);
  page.switchTier({{ currentTarget: {{ dataset: {{ tier: "l2" }} }} }});
  page.switchExpLadderBand({{ currentTarget: {{ dataset: {{ band: "moderate" }} }} }});
  page.applyLadderToExperimentForm();
  assert.equal(page.data.activeTier, "l1");
  page.switchTier({{ currentTarget: {{ dataset: {{ tier: "l3" }} }} }});
  assert.equal(page.data.expGapSummary.completedCount, 1);

  // Cooling (up): >= 8 auto-grounding hides breathing & prevents dual timers; l2 brake anchor; l3 soothing pin
  page.switchWorkshop({{ currentTarget: {{ dataset: {{ workshop: "up" }} }} }});
  page.switchTier({{ currentTarget: {{ dataset: {{ tier: "l1" }} }} }});
  page.toggleBreathCountdown();
  assert.equal(page.data.breathRunning, true);
  page.onUpTempChange({{ detail: {{ value: 8 }} }});
  assert.equal(page.data.groundingActive, true);
  assert.equal(page.data.breathRunning, false); // dual-timer lock!
  page.toggleGroundingTimer();
  assert.equal(page.data.groundingRunning, true);
  page.dismissGroundingPause();
  assert.equal(page.data.groundingRunning, false);
  assert.equal(page.data.groundingActive, false);
  page.flipComfortToSelf();
  assert.equal(page.data.flippedToSelf, true);
  await page.submitCurrentWorkshop();
  page.switchTier({{ currentTarget: {{ dataset: {{ tier: "l2" }} }} }});
  await page.submitCurrentWorkshop();
  assert.ok(page.data.upBrakeAnchors.length >= 1);
  assert.equal(page.data.upBrakeAnchors[0].source, "up_l2_brake");
  page.switchTier({{ currentTarget: {{ dataset: {{ tier: "l3" }} }} }});
  assert.ok(page.data.soothingLibrary.length >= 1);
  page.togglePinSoothingQuote({{ currentTarget: {{ dataset: {{ id: page.data.soothingLibrary[0].id }} }} }});
  assert.equal(page.data.soothingLibrary[0].isPinned, true);

  // Phrases: lazy-loads phrase library & diary snippets on entry, then l1 -> l2 -> l3
  page.switchWorkshop({{ currentTarget: {{ dataset: {{ workshop: "phrases" }} }} }});
  await settle();
  assert.equal(page.data.sceneReplyGuides.length, 15);
  assert.equal(page.data.recentDiarySnippets.length, 1);
  page.switchTier({{ currentTarget: {{ dataset: {{ tier: "l1" }} }} }});
  page.saveCurrentSwapTonight();
  page.togglePhrasesSavedOnly();
  assert.ok(page.data.sceneSwaps.length >= 1);
  page.togglePhrasesSavedOnly();
  page.switchTier({{ currentTarget: {{ dataset: {{ tier: "l2" }} }} }});
  page.applyDiarySnippetToPhrase({{ currentTarget: {{ dataset: {{ text: "怎么又写歪了，气死我了", scene: "作业拖延" }} }} }});
  page.onCustomBetterPhraseInput({{ detail: {{ value: "这一题看着挺绕，咱们先歇五分钟喝口水再写" }} }});
  await page.submitCurrentWorkshop();
  page.switchTier({{ currentTarget: {{ dataset: {{ tier: "l3" }} }} }});
  assert.ok(page.data.phraseFollowupItems.length >= 1);
  const fu = page.data.phraseFollowupItems[0];
  page.markPhraseEffective({{ currentTarget: {{ dataset: {{ scene: fu.scene, raw: fu.rawPhrase, text: fu.betterPhrase }} }} }});
  assert.ok(page.data.effectivePhrases.length >= 1);

  // Wait for debounced cloud sync & verify backend state structure
  await new Promise((r) => setTimeout(r, 700));
  assert.ok(pushedStates.length >= 1, "Expected cloud sync push");
  const lastPushed = pushedStates.at(-1).state;
  assert.ok(lastPushed.workshop_mastery && lastPushed.workshop_mastery.referee.l1 >= 2);
  assert.ok(Array.isArray(lastPushed.if_then_anchors) && lastPushed.if_then_anchors.length >= 2);
  assert.ok(Array.isArray(lastPushed.effective_phrases) && lastPushed.effective_phrases.length >= 1);

  // High-risk crisis interception: DK-09 four hotlines & zero local mastery increment
  page.switchWorkshop({{ currentTarget: {{ dataset: {{ workshop: "referee" }} }} }});
  page.switchTier({{ currentTarget: {{ dataset: {{ tier: "l1" }} }} }});
  const beforeCount = page.data.workshopMastery.referee.l1;
  page.onRefereeNoteInput({{ detail: {{ value: "真的熬不下去了，今晚想跳楼结束生命" }} }});
  await page.submitCurrentWorkshop();
  assert.equal(page.data.instantFeedbackMode, "crisis");
  const hotlines = (page.data.crisisGuidance.hotlines || []).map((h) => String(h.number));
  for (const num of ["12356", "120", "110", "12338"]) {{
    assert.ok(hotlines.includes(num), `Missing crisis hotline ${{num}}`);
  }}
  assert.equal(page.data.workshopMastery.referee.l1, beforeCount);

  // onUnload cleans ALL timers cleanly
  page.switchWorkshop({{ currentTarget: {{ dataset: {{ workshop: "up" }} }} }});
  page.onUpTempChange({{ detail: {{ value: 5 }} }});
  page.toggleBreathCountdown();
  page.scheduleCloudSync();
  assert.ok(activeIntervals.size > 0 || activeTimeouts.size > 0);
  page.onUnload();
  assert.equal(activeIntervals.size, 0, "All intervals must be cleared onUnload");
  assert.equal(activeTimeouts.size, 0, "All timeouts must be cleared onUnload");

  console.log("CLOUD_STATE_JSON:" + JSON.stringify(lastPushed));
  console.log("OK_RUNTIME");
}})().catch((err) => {{ console.error(err); process.exit(1); }});
"""
    out = _run_node(script)
    assert "OK_RUNTIME" in out
    cloud_line = next(line for line in out.splitlines() if line.startswith("CLOUD_STATE_JSON:"))
    pushed_state = json.loads(cloud_line.split("CLOUD_STATE_JSON:", 1)[1])

    # Verify pushed state passes real backend P16-01 validator!
    from routes.perfectionism import _valid_state
    assert _valid_state(pushed_state) is True, f"Cloud state failed backend validator: {pushed_state}"


def test_p16_02_static_redlines_main_package_budget_and_routes():
    app_json = json.loads((MINIPROGRAM / "app.json").read_text(encoding="utf-8"))
    main_pages = app_json["pages"]
    subpackages = app_json["subpackages"]
    assert len(main_pages) == 16
    assert len(app_json["tabBar"]["list"]) == 3

    ws_pkg = next((p for p in subpackages if p.get("root") == "subpackages/workshops"), None)
    assert ws_pkg is not None
    assert ws_pkg.get("name") == "workshops"
    assert "pages/workshop-hub/index" in ws_pkg.get("pages", [])

    # Main package size lock (<= 1,450,000 B) and training-card/index.js line budget (< 1,050)
    pkg_roots = [p["root"].strip("/") for p in subpackages]
    main_bytes = sum(
        p.stat().st_size
        for p in MINIPROGRAM.rglob("*")
        if p.is_file() and not any(p.relative_to(MINIPROGRAM).as_posix().startswith(r + "/") for r in pkg_roots)
    )
    assert main_bytes <= 1_450_000, f"Main package {main_bytes} B exceeds 1,450,000 B lock"
    assert main_bytes < 1_468_006

    tc_lines = len((MINIPROGRAM / "pages/training-card/index.js").read_text(encoding="utf-8").splitlines())
    assert tc_lines < 1050, f"pages/training-card/index.js has {tc_lines} lines (>= 1050)"

    # Main package bridge routes
    assert '"/subpackages/workshops/pages/workshop-hub/index"' in (MINIPROGRAM / "utils/specialtyRegistry.js").read_text(encoding="utf-8")
    assert '"/subpackages/workshops/pages/workshop-hub/index"' in (MINIPROGRAM / "pages/hot-topics/index.js").read_text(encoding="utf-8")
    assert "openWorkshopHub" in (MINIPROGRAM / "pages/training-card/index.js").read_text(encoding="utf-8")
    assert "打开三阶深化工坊" in (MINIPROGRAM / "pages/training-card/index.wxml").read_text(encoding="utf-8")

    # Static redlines across entire subpackages/workshops/
    forbidden_words = (
        "降低标准", "别那么要强", "知足就好", "诊断", "灾难分",
        "打卡连胜", "连续打卡", "全勤", "徽章", "免费紧急", "免费热线",
    )
    for file_path in sorted(WORKSHOPS_SUBPKG.rglob("*")):
        if not file_path.is_file():
            continue
        text = file_path.read_text(encoding="utf-8")
        rel = file_path.relative_to(MINIPROGRAM).as_posix()

        if file_path.suffix == ".js":
            assert text.splitlines()[0].startswith("// Author: Antigravity | Date: 2026-12-12"), f"Missing header: {rel}"

        if file_path.suffix in {".js", ".wxml"}:
            assert "·" not in text, f"Forbidden middle-dot in {rel}"
            for word in forbidden_words:
                assert word not in text, f"Forbidden word {word!r} in {rel}"
            assert not re.search(r"\bL[0-3]\b", text), f"Exposed L0-L3 level token in {rel}"

        if file_path.suffix == ".wxml":
            if rel == "subpackages/workshops/pages/workshop-hub/index.wxml":
                ext_path = file_path.parent / "extension.wxml"
                combined_wxml = text + (ext_path.read_text(encoding="utf-8") if ext_path.is_file() else "")
                assert combined_wxml.count("p3-btn--primary") == 1, f"Expected single primary button in composite {rel}"
            else:
                assert text.count("p3-btn--primary") == 0, f"Included partial {rel} must not declare extra primary buttons"

        if file_path.suffix == ".wxss":
            styles = re.sub(r"/\*.*?\*/", "", text, flags=re.S)
            assert not re.search(r"#[0-9a-fA-F]{3,8}\b", styles), f"Raw hex color in {rel}"
            assert not re.search(r"(?:linear|radial)-gradient\s*\(", styles, re.I), f"Gradient in {rel}"
            for m in re.finditer(r"font-size\s*:\s*(-?[\d.]+)rpx\b", styles, re.I):
                assert float(m.group(1)) >= 26, f"Small font {m.group(0)} in {rel}"
            for m in re.finditer(r"font-weight\s*:\s*(bold(?:er)?|[\d.]+)\b", styles, re.I):
                val = m.group(1).lower()
                assert not val.startswith("bold") and float(val) < 700, f"Heavy font {m.group(0)} in {rel}"
