# Author: Antigravity | Date: 2026-12-10 | Tool created by Antigravity
"""Stage 14 P14-01: 4 deepened perfectionism workshops, modular refactor, 8 pp_* card links & evidence notebook."""

from __future__ import annotations

import importlib
import json
from pathlib import Path
import re
import subprocess
import sys

import pytest


ROOT = Path(__file__).resolve().parents[2]
BACKEND = ROOT / "backend"
MINIPROGRAM = ROOT / "apps" / "miniprogram"


def _read_mp(relative_path: str) -> str:
    return (MINIPROGRAM / relative_path).read_text(encoding="utf-8")


def _run_node(script: str) -> None:
    result = subprocess.run(
        ["node", "-e", script],
        cwd=ROOT,
        capture_output=True,
        text=True,
        encoding="utf-8",
        timeout=25,
    )
    assert result.returncode == 0, result.stdout + result.stderr


def test_training_card_modularization_and_line_budget():
    tc_js = _read_mp("pages/training-card/index.js")
    pie_js = _read_mp("utils/perfectionismPieCanvas.js")
    ws_js = _read_mp("utils/perfectionismWorkshops.js")

    line_count = len(tc_js.splitlines())
    assert line_count < 1050, f"pages/training-card/index.js must be < 1050 lines, got {line_count}"
    assert 'require("../../utils/perfectionismPieCanvas")' in tc_js
    assert 'require("../../utils/perfectionismWorkshops")' in tc_js
    assert "drawInteractivePieCanvas" in pie_js and "drawPieExportPoster" in pie_js and "savePiePosterToAlbum" in pie_js
    assert "PP_CARD_CATALOG" in ws_js and "buildWorkshopSubmissionSpec" in ws_js
    assert "Author: Antigravity | Date: 2026-12-10" in pie_js
    assert "Author: Antigravity | Date: 2026-12-10" in ws_js


def test_perfectionism_workshops_domain_engine_node_vm():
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
const pf = require("./apps/miniprogram/utils/perfectionismFlow");
const ws = require("./apps/miniprogram/utils/perfectionismWorkshops");
const contentCards = {pp_cards_json};

// 0. Topic membership vs pending clinical review separation (formal open + future pending gate preserved)
assert.equal("PENDING_CLINICAL_CARD_IDS" in pf, false, "Deprecated hardcoded PENDING_CLINICAL_CARD_IDS must be removed");
assert.equal(pf.isPerfectionismCard("pp_inner_referee"), true);
assert.equal(pf.isPerfectionismCard({{ id: "pp_value_basket" }}), true);
assert.equal(pf.isPerfectionismCard({{ id: "custom_x", type: "parent_perfectionism" }}), true);
assert.equal(pf.isPerfectionismCard({{ id: "custom_y", type: "perfectionism" }}), true);
assert.equal(pf.isPerfectionismCard("three_second_pause"), false);
assert.equal(pf.isPendingClinicalCard("pp_inner_referee"), false);
assert.equal(pf.isPendingClinicalCard({{ id: "pp_inner_referee", review_status: "approved", enabled_for_production: true }}), false);
assert.equal(pf.isPendingClinicalCard({{ id: "future_pending_card", review_status: "pending_clinical_review" }}), true);
assert.equal(pf.isPendingClinicalCard({{ id: "future_disabled_card", enabled_for_production: false }}), true);
assert.equal(pf.canShowPendingClinicalContent("release").allowed, false);
assert.equal(pf.canShowPendingClinicalContent("develop").allowed, true);
for (const env of ["develop", "trial", "release"]) {{
  const rel = pf.getPerfectionismTopicReleaseState(env);
  assert.equal(rel.allowed, true);
  assert.equal(rel.showPreviewBanner, false);
}}
assert.equal(pf.SELF_CHECK_GRID_META.enabledForProduction, true);
assert.equal(pf.SELF_CHECK_GRID_META.reviewStatus, "approved");

// 1. All 8 pp_* cards match content/training_cards.json exactly
const expectedIds = [
  "pp_grid_checkin",
  "pp_value_basket",
  "pp_inner_referee",
  "pp_six_part_slice",
  "pp_error_three_layers",
  "pp_safe_micro_experiment",
  "pp_rule_to_guide",
  "pp_conflict_repair_3step",
];
assert.deepEqual(Object.keys(ws.PP_CARD_CATALOG).sort(), expectedIds.slice().sort());
for (const id of expectedIds) {{
  assert.equal(ws.PP_CARD_CATALOG[id].title, contentCards[id].title);
  assert.equal(ws.PP_CARD_CATALOG[id].durationMinutes, contentCards[id].duration_minutes);
  assert.ok(!ws.PP_CARD_CATALOG[id].shortHint.includes("·"));
}}

// 2. Workshop -> pp_* mapping covers all 8 cards and is open in develop / trial / release
assert.deepEqual(ws.getWorkshopRelatedCards("referee", "develop").map((c) => c.id), ["pp_inner_referee", "pp_error_three_layers"]);
assert.deepEqual(ws.getWorkshopRelatedCards("pie", "develop").map((c) => c.id), ["pp_value_basket", "pp_grid_checkin"]);
assert.deepEqual(ws.getWorkshopRelatedCards("experiment", "develop").map((c) => c.id), ["pp_safe_micro_experiment", "pp_rule_to_guide"]);
assert.deepEqual(ws.getWorkshopRelatedCards("up", "develop").map((c) => c.id), ["pp_conflict_repair_3step", "pp_six_part_slice"]);
assert.deepEqual(ws.getWorkshopRelatedCards("cooling", "trial").map((c) => c.id), ["pp_conflict_repair_3step", "pp_six_part_slice"]);
for (const w of ["referee", "pie", "experiment", "up"]) {{
  assert.deepEqual(
    ws.getWorkshopRelatedCards(w, "release").map((c) => c.id),
    ws.getWorkshopRelatedCards(w, "develop").map((c) => c.id),
  );
}}

// 3. Grid -> pp_* deduplicated max 3 & formally open in release
assert.deepEqual(ws.getGridRelatedCards([], "develop"), []);
const gridCards = ws.getGridRelatedCards(
  ["pp_cell_01_outcome_self_worth", "pp_cell_02_public_crying_shame", "pp_cell_03_bedtime_self_replay"],
  "develop",
);
assert.equal(gridCards.length, 3);
assert.equal(new Set(gridCards.map((c) => c.id)).size, 3);
assert.ok(gridCards[0].url.startsWith("/pages/task-detail/index?card_id="));
assert.deepEqual(
  ws.getGridRelatedCards(["pp_cell_01_outcome_self_worth"], "release").map((c) => c.id),
  ["pp_grid_checkin", "pp_error_three_layers"],
);

// 4. Dual-dimension micro-experiment normalization & legacy backward compatibility
const legacyPending = ws.normalizeExperimentEntry({{ id: "e1", title: "不重誊便笺", worryScore: 6, afterWorrySet: false, afterWorryScore: 0 }});
assert.equal(legacyPending.expectedSeverity, 6);
assert.equal(legacyPending.expectedDistress, 6);
assert.equal(legacyPending.afterRecorded, false);
assert.equal(legacyPending.worryScore, 6);
const pendingRow = ws.formatExperimentEvidenceRow(legacyPending);
assert.match(pendingRow.scoreSummary, /待补记/);
assert.ok(pendingRow.editUrl.includes("workshop=experiment&editLogId=e1"));

const dualDone = ws.normalizeExperimentEntry({{
  id: "e2",
  title: "留两个不工整的字",
  expectedSeverity: 7,
  expectedDistress: 8,
  actualSeverity: 2,
  actualDistress: 3,
  afterRecorded: true,
  worryText: "担心老师怪家长",
  actualText: "老师照常批改了",
}});
assert.equal(dualDone.worryScore, 7);
assert.equal(dualDone.afterWorryScore, 2);
assert.equal(dualDone.afterWorrySet, true);
const doneRow = ws.formatExperimentEvidenceRow(dualDone);
assert.equal(doneRow.scoreSummary, "后果 7 -> 2 / 难受 8 -> 3");
assert.ok(!doneRow.scoreSummary.includes("灾难分"));

// 5. Pie delta rows
const now = [
  {{ id: "m", label: "养育与陪伴", pct: 65, weight: 65 }},
  {{ id: "w", label: "工作与事务", pct: 20, weight: 20 }},
  {{ id: "r", label: "身体与休息", pct: 15, weight: 15 }},
];
const ease = [
  {{ id: "m", label: "养育与陪伴", pct: 55, weight: 55 }},
  {{ id: "w", label: "工作与事务", pct: 20, weight: 20 }},
  {{ id: "r", label: "身体与休息", pct: 25, weight: 25 }},
];
assert.deepEqual(ws.computePieDeltaRows(now, ease, false), []);
assert.deepEqual(ws.computePieDeltaRows(now, now, true), []);
const deltas = ws.computePieDeltaRows(now, ease, true);
assert.deepEqual(deltas.map((d) => [d.label, d.deltaText]), [
  ["养育与陪伴", "-10%"],
  ["工作与事务", "持平"],
  ["身体与休息", "+10%"],
]);

// 6. Referee reply anti-overwrite & recent history
assert.equal(
  ws.resolveRefereeReplyAfterVolumeChange({{ volume: 3, currentReply: "我手写给自己的话", userEdited: true }}),
  "我手写给自己的话",
);
assert.equal(
  ws.resolveRefereeReplyAfterVolumeChange({{ volume: 3, currentReply: "旧默认", userEdited: false }}),
  ws.buildRefereeReply(3),
);
const recent = ws.formatRecentRefereeRewrites([
  {{ id: "1", quote: "q1", reply: "r1", volume: 3, savedAt: "12月10日" }},
  {{ id: "2", quote: "q2", reply: "r2", volume: 5, savedAt: "12月9日" }},
  {{ id: "3", quote: "q3", reply: "r3", volume: 2, savedAt: "12月8日" }},
  {{ id: "4", quote: "q4", reply: "r4", volume: 4, savedAt: "12月7日" }},
], 3);
assert.equal(recent.length, 3);
assert.equal(recent[0].volumePct, 30);

// 7. Submission spec builder
assert.equal(
  ws.buildWorkshopSubmissionSpec({{ activeWorkshop: "experiment", selectedSafeExpId: "custom_safe_exp", customSafeExpLabel: "   " }}),
  null,
);
const expSpec = ws.buildWorkshopSubmissionSpec({{
  activeWorkshop: "experiment",
  selectedSafeExpId: "custom_safe_exp",
  customSafeExpLabel: "晚饭省去摆盘",
  expectedSeverity: 6,
  expectedDistress: 8,
  actualSeverity: 1,
  actualDistress: 2,
  afterRecorded: true,
  worryText: "怕家人嫌敷衍",
  actualText: "大家吃得很开心",
}});
assert.equal(expSpec.effects.experimentEntry.expectedDistress, 8);
assert.equal(expSpec.effects.experimentEntry.actualDistress, 2);
assert.equal(expSpec.effects.experimentEntry.worryScore, 6);
assert.equal(expSpec.effects.experimentEntry.afterWorryScore, 1);
"""
    _run_node(script)


def test_perfectionism_pie_canvas_node_vm():
    script = r"""
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");
const { createRequire } = require("node:module");

function makeMockCtx() {
  const texts = [];
  const fills = [];
  const ops = [];
  return {
    texts,
    fills,
    ops,
    fillStyle: "",
    strokeStyle: "",
    lineWidth: 1,
    font: "",
    textAlign: "",
    textBaseline: "",
    clearRect(...a) { ops.push(["clearRect", ...a]); },
    fillRect(...a) { fills.push(this.fillStyle); ops.push(["fillRect", ...a]); },
    strokeRect(...a) { ops.push(["strokeRect", ...a]); },
    beginPath() { ops.push(["beginPath"]); },
    moveTo(...a) { ops.push(["moveTo", ...a]); },
    lineTo(...a) { ops.push(["lineTo", ...a]); },
    quadraticCurveTo(...a) { ops.push(["quadraticCurveTo", ...a]); },
    arc(...a) { ops.push(["arc", ...a]); },
    closePath() { ops.push(["closePath"]); },
    fill() { fills.push(this.fillStyle); ops.push(["fill"]); },
    stroke() { ops.push(["stroke"]); },
    fillText(text, ...a) { texts.push(String(text)); ops.push(["fillText", text, ...a]); },
  };
}

const filename = path.resolve("apps/miniprogram/utils/perfectionismPieCanvas.js");
const nativeRequire = createRequire(filename);
const toasts = [];
const modals = [];
let openSettingCalled = 0;
let albumBehavior = "ok";

const wx = {
  showToast: (opts) => toasts.push(opts),
  showModal: (opts) => { modals.push(opts); if (opts.success) opts.success({ confirm: true }); },
  openSetting: () => { openSettingCalled += 1; },
  canvasToTempFilePath: (opts) => opts.success({ tempFilePath: "/tmp/pie-poster.png" }),
  saveImageToPhotosAlbum: (opts) => {
    if (albumBehavior === "ok") opts.success({});
    else opts.fail({ errMsg: "saveImageToPhotosAlbum:fail auth deny" });
  },
};

const mod = { exports: {} };
vm.runInNewContext(fs.readFileSync(filename, "utf8"), {
  module: mod,
  exports: mod.exports,
  require: nativeRequire,
  wx,
  Promise,
  Math,
  Number,
  String,
  Array,
}, { filename });
const pie = mod.exports;

const slices = [
  { id: "m", label: "养育与陪伴", pct: 60, color: "#23666E" },
  { id: "w", label: "工作与事务", pct: 25, color: "#4C8B8F" },
  { id: "r", label: "身体与休息", pct: 15, color: "#B59F7E" },
];
const geoms = pie.computePieAngles(slices);
assert.equal(geoms.length, 3);
assert.equal(pie.hitTestPieSlice(geoms, 120, 60).id, "m");
assert.equal(pie.hitTestPieSlice(geoms, 400, 400), null);

const interactiveCtx = makeMockCtx();
pie.drawInteractivePieCanvas(interactiveCtx, { slices, pulledSliceId: "m" });
assert.ok(interactiveCtx.texts.includes("60%"));
assert.ok(interactiveCtx.ops.some((op) => op[0] === "arc"));

const posterCtx = makeMockCtx();
const posterRes = pie.drawPieExportPoster(posterCtx, {
  width: 1080,
  height: 1350,
  modeLabel: "想松动一点",
  nowSlices: slices,
  easeSlices: [
    { id: "m", label: "养育与陪伴", pct: 50, color: "#23666E" },
    { id: "w", label: "工作与事务", pct: 25, color: "#4C8B8F" },
    { id: "r", label: "身体与休息", pct: 25, color: "#B59F7E" },
  ],
  easeEdited: true,
  note: "想多留一块给晚间散步与喘息",
  deltaRows: [{ label: "养育与陪伴", deltaText: "-10%" }, { label: "身体与休息", deltaText: "+10%" }],
});
assert.equal(posterRes.ok, true);
assert.ok(posterCtx.fills.includes("#F4EEE2"));
const allText = posterCtx.texts.join(" ");
assert.ok(allText.includes("心安处 家庭情绪陪伴手账 / 仅存本机用于自我观察"));
assert.ok(allText.includes("身体与休息"));
for (const forbidden of ["诊断", "70%", "标准比例", "分享", "社群", "匿名社区", "打卡连胜", "徽章", "·"]) {
  assert.ok(!allText.includes(forbidden), `Poster text must not contain ${forbidden}`);
}

(async () => {
  const mockCanvas = { width: 0, height: 0, getContext: () => makeMockCtx() };
  albumBehavior = "ok";
  const okRes = await pie.savePiePosterToAlbum({ canvas: mockCanvas, nowSlices: slices });
  assert.equal(okRes.ok, true);
  assert.equal(toasts.at(-1).title, "已保存手账饼图到相册");

  albumBehavior = "deny";
  const denyRes = await pie.savePiePosterToAlbum({ canvas: mockCanvas, nowSlices: slices });
  assert.equal(denyRes.ok, false);
  assert.equal(denyRes.reason, "auth_denied");
  assert.equal(modals.length, 1);
  assert.equal(openSettingCalled, 1);
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
"""
    _run_node(script)


def test_p14_pages_runtime_deepened_interactions():
    script = r"""
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { createRequire } = require("node:module");

const storage = new Map();
const navigations = [];
const intervals = new Map();
let timerId = 0;

const wx = {
  getStorageSync: (k) => storage.get(k) ?? "",
  setStorageSync: (k, v) => storage.set(k, JSON.parse(JSON.stringify(v))),
  removeStorageSync: (k) => storage.delete(k),
  showToast() {},
  vibrateShort() {},
  setNavigationBarTitle() {},
  pageScrollTo() {},
  navigateTo: (opts) => navigations.push(opts.url),
  redirectTo: (opts) => navigations.push(opts.url),
};
const auth = {
  getAuthUser: () => ({ id: "p14-user", role: "parent" }),
  isLoggedIn: () => true,
  captureAuthSession: () => ({ userId: "p14-user", token: "tok" }),
  isCurrentAuthSession: () => true,
  requireLogin: () => true,
};
const safety = {
  applyRiskAssessment() {},
  isCommerceSuppressed: () => false,
  subscribe: () => () => {},
};
const api = {
  listCards: async () => ({ items: [] }),
  recommendCards: async () => ({ items: [] }),
  getPerfectionismState: async () => ({ state: {}, version: 0 }),
  savePerfectionismState: async (state, v) => ({ state, version: v + 1 }),
  evaluateWritingFeedback: async () => ({}),
  getTrainingPlan: async () => ({ has_assessment: false, plan_items: [] }),
  listCheckins: async () => ({ items: [] }),
  getNotificationConfig: async () => ({ available: false }),
  getAuthCapabilities: async () => ({ commerce_enabled: false }),
};

const pfFilename = path.resolve("apps/miniprogram/utils/perfectionismFlow.js");
const pfMod = { exports: {} };
vm.runInNewContext(fs.readFileSync(pfFilename, "utf8"), {
  module: pfMod,
  exports: pfMod.exports,
  wx,
  Date,
  require: () => auth,
}, { filename: pfFilename });
const perfectionismFlow = pfMod.exports;

function loadPage(relative) {
  const filename = path.resolve("apps/miniprogram", relative);
  const nativeRequire = createRequire(filename);
  let definition;
  const context = {
    wx,
    console,
    Date,
    Promise,
    setTimeout: (cb) => ++timerId,
    clearTimeout() {},
    setInterval: (cb) => { const id = ++timerId; intervals.set(id, cb); return id; },
    clearInterval: (id) => intervals.delete(id),
    Page: (v) => { definition = v; },
    require(name) {
      if (name.endsWith("/services/api")) return { createSafeHomeApi: () => api };
      if (name.endsWith("/utils/authGuard")) return auth;
      if (name.endsWith("/utils/perfectionismFlow")) return perfectionismFlow;
      if (name.endsWith("/utils/safetyState")) return safety;
      if (name.endsWith("/utils/commerce")) return { getPlatform: () => "android" };
      if (name.endsWith("/utils/companionGuides")) {
        return {
          fetchWorkshopVideoUrl: async () => "",
          requestWritingFeedback: async () => ({ feedback: { quote: "", mirror: "", effort: "", microStep: "" }, boundaryNote: "" }),
          createGentleSpeaker: () => ({ play() {}, stop() {} }),
          getPageGuide: () => ({ steps: [] }),
          evaluateWritingAndBuildFeedback: () => ({}),
        };
      }
      if (name.endsWith("/utils/therapeuticAssessmentParticipantFlow")) {
        return {
          createTherapeuticAssessmentStepPageConfig: () => ({
            data: { uiThemeClass: "theme-journal" },
            syncUiTheme() {},
            onLoad() {},
            onValueChange() {},
            onContinue() {},
            validate: () => "",
          }),
        };
      }
      return nativeRequire(name);
    },
  };
  vm.runInNewContext(fs.readFileSync(filename, "utf8"), context, { filename });
  const page = { ...definition, data: JSON.parse(JSON.stringify(definition.data || {})) };
  page.setData = (values, cb) => { Object.assign(page.data, values); if (cb) cb(); };
  return page;
}

(async () => {
  // 1. Referee custom reply not overwritten by volume slider/preset; reset works
  const tc = loadPage("pages/training-card/index.js");
  tc.onLoad({ mode: "perfectionism", workshop: "referee" });
  assert.equal(tc.data.workshopRelatedCards.length, 2);
  assert.deepEqual(tc.data.workshopRelatedCards.map((c) => c.id), ["pp_inner_referee", "pp_error_three_layers"]);
  tc.onRefereeKindReplyInput({ detail: { value: "我今天已经很用心了，先休息十分钟" } });
  assert.equal(tc.data.userEditedRefereeReply, true);
  tc.onRefereeVolumeChange({ detail: { value: 2 } });
  assert.equal(tc.data.refereeKindReply, "我今天已经很用心了，先休息十分钟");
  tc.setRefereeDialValue({ currentTarget: { dataset: { value: 5 } } });
  assert.equal(tc.data.refereeKindReply, "我今天已经很用心了，先休息十分钟");
  tc.resetRefereeKindReply();
  assert.equal(tc.data.userEditedRefereeReply, false);
  assert.ok(tc.data.refereeKindReply.includes("我知道你怕我把孩子带歪"));

  // Open related pp card from workshop
  navigations.length = 0;
  tc.openRelatedPpCard({ currentTarget: { dataset: { id: "pp_inner_referee", title: "给耳边的「育儿裁判」拧低音量" } } });
  assert.ok(navigations[0].startsWith("/pages/task-detail/index?card_id=pp_inner_referee"));

  // 2. Dual-dimension experiment save + editLogId deep-link from personalized-plan
  tc.switchWorkshop({ currentTarget: { dataset: { workshop: "experiment" } } });
  assert.deepEqual(tc.data.workshopRelatedCards.map((c) => c.id), ["pp_safe_micro_experiment", "pp_rule_to_guide"]);
  tc.selectSafeExperiment({ currentTarget: { dataset: { id: "custom_safe_exp" } } });
  tc.onCustomSafeExpLabelInput({ detail: { value: "桌角书本今晚不按高矮排" } });
  tc.onExpectedSeverityChange({ detail: { value: 7 } });
  tc.onExpectedDistressChange({ detail: { value: 8 } });
  tc.onWorryTextInput({ detail: { value: "担心看起来太乱影响心情" } });
  tc.buildWorkshopSubmissionPayload().saveLocal();
  const savedExp = tc.data.recentExperimentLogs[0];
  assert.equal(savedExp.expectedSeverity, 7);
  assert.equal(savedExp.expectedDistress, 8);
  assert.equal(savedExp.afterRecorded, false);
  assert.match(savedExp.scoreSummary, /待补记/);

  // Personalized plan review tab renders evidenceLogs and navigates with editLogId
  const plan = loadPage("subpackages/tools/pages/personalized-plan/index.js");
  plan.onLoad({ tab: "review" });
  plan.onShow();
  assert.equal(plan.data.evidenceLogs.length, 1);
  assert.equal(plan.data.evidenceLogs[0].id, savedExp.id);
  navigations.length = 0;
  plan.openEvidenceLog({ currentTarget: { dataset: { id: savedExp.id } } });
  assert.equal(navigations[0], `/pages/training-card/index?mode=perfectionism&workshop=experiment&editLogId=${encodeURIComponent(savedExp.id)}`);

  // Opening training-card with editLogId auto-loads the exact experiment
  const tcEdit = loadPage("pages/training-card/index.js");
  tcEdit.onLoad({ mode: "perfectionism", workshop: "experiment", editLogId: savedExp.id });
  assert.equal(tcEdit.data.activeWorkshop, "experiment");
  assert.equal(tcEdit.data.editingExperimentLogId, savedExp.id);
  assert.equal(tcEdit.data.expectedSeverity, 7);
  assert.equal(tcEdit.data.expectedDistress, 8);
  tcEdit.onActualSeverityChange({ detail: { value: 2 } });
  tcEdit.onActualDistressChange({ detail: { value: 3 } });
  tcEdit.onActualTextInput({ detail: { value: "其实睡前完全没注意到" } });
  tcEdit.buildWorkshopSubmissionPayload().saveLocal();
  assert.equal(tcEdit.data.recentExperimentLogs[0].scoreSummary, "后果 7 -> 2 / 难受 8 -> 3");

  // 3. UP grounding pause continuation prompt via dismiss AND timer end
  tc.switchWorkshop({ currentTarget: { dataset: { workshop: "up" } } });
  tc.onUpTempChange({ detail: { value: 9 } });
  assert.equal(tc.data.groundingActive, true);
  assert.equal(tc.data.groundingCompletedNotice, false);
  tc.dismissGroundingPause();
  assert.equal(tc.data.groundingActive, false);
  assert.equal(tc.data.groundingCompletedNotice, true);

  tc.onUpTempChange({ detail: { value: 8 } });
  tc.data.groundingLeft = 1;
  tc.toggleGroundingTimer();
  const [tid, cb] = intervals.entries().next().value;
  cb();
  assert.equal(tc.data.groundingActive, false);
  assert.equal(tc.data.groundingLeft, 0);
  assert.equal(tc.data.groundingCompletedNotice, true);

  // 4. Self-check grid shows deduplicated pp_* cards & navigates to task-detail (open in release too, zero preview banner)
  wx.getAccountInfoSync = () => ({ miniProgram: { envVersion: "release" } });
  const ta = loadPage("subpackages/ta/pages/therapeutic-assessment-issue/index.js");
  ta.onLoad({ mode: "self_check" });
  assert.equal(ta.data.selfCheckMode, true);
  assert.equal(ta.data.showPendingPreviewBanner, false);
  assert.equal(ta.data.gridRelatedCards.length, 0);
  ta.toggleSelfCheckTile({ currentTarget: { dataset: { id: "pp_cell_01_outcome_self_worth" } } });
  assert.equal(ta.data.gridRelatedCards.length, 2);
  navigations.length = 0;
  ta.openGridRelatedCard({ currentTarget: { dataset: { id: ta.data.gridRelatedCards[0].id, title: ta.data.gridRelatedCards[0].title } } });
  assert.ok(navigations[0].startsWith("/pages/task-detail/index?card_id="));
  navigations.length = 0;
  await ta.saveSelfCheckAndPractice();
  assert.ok(navigations[0].startsWith("/pages/training-card/index?mode=perfectionism&card_ids="));

  // 5. Release env: card_ids=pp_inner_referee stays in perfectionism guided mode via isPerfectionismCard (no redirect to task-detail),
  //    while task-detail allows approved pp_* cards and still blocks synthetic pending_clinical_review cards!
  navigations.length = 0;
  const tcRel = loadPage("pages/training-card/index.js");
  tcRel.onLoad({ card_ids: "pp_inner_referee" });
  assert.equal(navigations.length, 0, "pp_* card_id must not redirect to ordinary task-detail");
  assert.equal(tcRel.data.perfectionismGuidedMode, true);
  assert.equal(tcRel.data.pendingReviewBlocked, false);
  assert.equal(tcRel.data.workshopRelatedCards.length, 2);
  tcRel.onUnload();

  api.listCards = async () => ({
    items: [
      { id: "pp_inner_referee", title: "给耳边的「育儿裁判」拧低音量", review_status: "approved", enabled_for_production: true, steps: ["步骤1"] },
      { id: "future_pending_card", title: "未来待审卡", review_status: "pending_clinical_review", enabled_for_production: false, steps: ["步骤1"] },
      { id: "three_second_pause", title: "三秒暂停", review_status: "approved", enabled_for_production: true, steps: ["步骤1"] },
    ],
  });
  const tdApproved = loadPage("pages/task-detail/index.js");
  tdApproved.onLoad({ card_id: "pp_inner_referee" });
  await tdApproved.onShow();
  assert.equal(tdApproved.data.task.cardId, "pp_inner_referee");
  tdApproved.onUnload();

  const tdPending = loadPage("pages/task-detail/index.js");
  tdPending.onLoad({ card_id: "future_pending_card" });
  await tdPending.onShow();
  assert.notEqual(tdPending.data.task.cardId, "future_pending_card", "Release env must still block future pending_clinical_review card");
  tdPending.onUnload();

  tc.onUnload();
  tcEdit.onUnload();
  plan.onUnload();
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
"""
    _run_node(script)


@pytest.fixture
def flask_app(tmp_path, monkeypatch):
    monkeypatch.syspath_prepend(str(BACKEND))
    for name in list(sys.modules):
        if name in {"app", "config", "database", "models"} or name.startswith(("routes.", "services.")):
            sys.modules.pop(name, None)
    for key, val in {
        "APP_ENV": "development",
        "DATABASE_PATH": str(tmp_path / "p14.sqlite3"),
        "CONTENT_DIR": str(ROOT / "content"),
        "COMMERCE_ENABLED": "0",
    }.items():
        monkeypatch.setenv(key, val)
    application = importlib.import_module("app").create_app()
    application.config.update(TESTING=True, LEGACY_ADMIN_TOKEN_ENABLED=False)
    with application.app_context():
        from database import get_connection, now_iso
        from routes.auth_utils import generate_auth_token

        now = now_iso()
        with get_connection() as conn:
            conn.execute(
                "INSERT INTO users (id, role, nickname, anonymous_id, status, created_at, updated_at) VALUES ('p14-owner', 'parent', 'p14', 'anon-p14', 'active', ?, ?)",
                (now, now),
            )
            conn.commit()
        application.owner_headers = {
            "Authorization": f"Bearer {generate_auth_token({'id': 'p14-owner', 'role': 'parent'})}",
        }
    return application


def test_backend_perfectionism_state_dual_dimension_and_risk_screening(flask_app):
    client = flask_app.test_client()
    payload = {
        "value_weights": {"养育与陪伴": 60, "工作与事务": 25, "身体与休息": 15},
        "desired_value_weights": {"养育与陪伴": 50, "工作与事务": 25, "身体与休息": 25},
        "judge_scales": {
            "volume": 3,
            "worry_before": 7,
            "expected_distress": 8,
            "worry_after": 2,
            "actual_distress": 3,
        },
        "imperfection_list": [
            {
                "id": "pp-log-dual-1",
                "kind": "experiment",
                "title": "晚饭少做一个菜",
                "expectedSeverity": 7,
                "expectedDistress": 8,
                "actualSeverity": 2,
                "actualDistress": 3,
                "afterRecorded": True,
                "worryScore": 7,
                "afterWorrySet": True,
                "afterWorryScore": 2,
                "worryText": "担心家人觉得敷衍",
                "actualText": "家人照常吃完聊得挺轻松",
            }
        ],
        "repair_records": [],
        "self_check_grid": {"1": True, "6": True},
    }
    res1 = client.post("/api/perfectionism/state", headers=flask_app.owner_headers, json={"state": payload, "expected_version": 0})
    assert res1.status_code == 200, res1.get_json()
    fetched = client.get("/api/perfectionism/state", headers=flask_app.owner_headers).get_json()["data"]
    assert fetched["version"] == 1
    assert fetched["state"]["judge_scales"]["expected_distress"] == 8
    assert fetched["state"]["judge_scales"]["actual_distress"] == 3
    item = fetched["state"]["imperfection_list"][0]
    assert item["expectedSeverity"] == 7 and item["actualDistress"] == 3

    # High-risk text inside imperfection_list triggers screen_text risk event
    crisis_payload = {
        **payload,
        "imperfection_list": [
            {
                **item,
                "actualText": "我真的撑不住了，今晚想跳楼结束生命",
            }
        ],
    }
    res2 = client.post("/api/perfectionism/state", headers=flask_app.owner_headers, json={"state": crisis_payload, "expected_version": 1})
    assert res2.status_code == 200, res2.get_json()
    with flask_app.app_context():
        from database import get_connection

        with get_connection() as conn:
            safety_row = conn.execute(
                "SELECT current_tier, active_subtype FROM user_safety_states WHERE user_id = 'p14-owner'"
            ).fetchone()
            assert safety_row is not None
            assert safety_row["current_tier"] == "high"
            assert safety_row["active_subtype"] == "H1_self_harm_parent"
            telemetry_row = conn.execute(
                "SELECT source_type, risk_tier FROM risk_triage_telemetry WHERE source_type = 'perfectionism' ORDER BY created_at DESC LIMIT 1"
            ).fetchone()
            assert telemetry_row is not None
            assert telemetry_row["risk_tier"] == "high"


def test_p14_static_ui_contracts_and_guardrails():
    tc_wxml = _read_mp("pages/training-card/index.wxml")
    tc_wxss = _read_mp("pages/training-card/index.wxss")
    pp_wxml = _read_mp("subpackages/tools/pages/personalized-plan/index.wxml")
    pp_wxss = _read_mp("subpackages/tools/pages/personalized-plan/index.wxss")
    ta_wxml = _read_mp("subpackages/ta/pages/therapeutic-assessment-issue/index.wxml")
    ta_wxss = _read_mp("subpackages/ta/pages/therapeutic-assessment-issue/index.wxss")

    # Feature wiring contracts
    for required in (
        "配套 4 步微卡",
        "openRelatedPpCard",
        "保存这张饼图到相册",
        "valuePieExportCanvas",
        "角色变化差值",
        "预计后果有多严重",
        "预计自己会有多难受",
        "实际后果有多严重",
        "实际自己有多难受",
        "我的现实证据本",
        "近期裁判改写回看",
        "恢复默认参考句",
        "已先照顾身体稳住，下面按你的节奏慢慢写",
    ):
        assert required in tc_wxml, f"Missing {required} in training-card/index.wxml"

    assert "我的现实证据本" in pp_wxml and "openEvidenceLog" in pp_wxml
    assert "对应的 4 步练习卡" in ta_wxml and "openGridRelatedCard" in ta_wxml

    # Global de-noising removals
    assert "self-check-header__subtitle" not in ta_wxml
    assert "self-check-header__subtitle" not in ta_wxss
    assert "点选加入或移出（最多 3 张）" not in pp_wxml

    # Copy & middle-dot guardrails
    forbidden_copy = (
        "降低标准",
        "别那么要强",
        "知足就好",
        "灾难分",
        "打卡连胜",
        "徽章",
        "匿名社区",
        "亲子打分",
        "·",
    )
    for rel in (
        "pages/training-card/index.wxml",
        "pages/training-card/index.js",
        "utils/perfectionismPieCanvas.js",
        "utils/perfectionismWorkshops.js",
        "subpackages/tools/pages/personalized-plan/index.wxml",
        "subpackages/ta/pages/therapeutic-assessment-issue/index.wxml",
    ):
        src = _read_mp(rel)
        stripped = re.sub(r"<!--[\s\S]*?-->", "", src)
        stripped = re.sub(r"/\*[\s\S]*?\*/", "", stripped)
        stripped = re.sub(r"(^|[^:])//.*$", r"\1", stripped, flags=re.M)
        for bad in forbidden_copy:
            assert bad not in stripped, f"Forbidden token {bad!r} found in {rel}"

    # WXSS token guardrails (no raw hex, no gradients, no <26rpx, no bold/>=700)
    hex_re = re.compile(r"#[0-9a-fA-F]{3,8}\b")
    grad_re = re.compile(r"(?:linear|radial)-gradient\s*\(", re.I)
    small_font_re = re.compile(r"font-size\s*:\s*([01]?\d|2[0-5])\s*rpx", re.I)
    heavy_weight_re = re.compile(r"font-weight\s*:\s*(700|800|900|bold)\b", re.I)
    for name, wxss in (
        ("training-card/index.wxss", tc_wxss),
        ("personalized-plan/index.wxss", pp_wxss),
        ("therapeutic-assessment-issue/index.wxss", ta_wxss),
    ):
        clean = re.sub(r"/\*[\s\S]*?\*/", "", wxss)
        assert not hex_re.search(clean), f"Raw hex color in {name}"
        assert not grad_re.search(clean), f"Gradient in {name}"
        assert not small_font_re.search(clean), f"Small font in {name}"
        assert not heavy_weight_re.search(clean), f"Heavy font in {name}"


def test_p14_02_backend_rule_rewrites_validation_risk_and_lexicon(flask_app):
    client = flask_app.test_client()
    # 1. Valid rule_rewrites storage & retrieval (both guide and error entries)
    state = {
        "value_weights": {"养育与陪伴": 60, "身体与休息": 40},
        "judge_scales": {"volume": 4},
        "imperfection_list": [],
        "repair_records": [],
        "self_check_grid": {"5": True},
        "rule_rewrites": [
            {
                "id": "rule-1",
                "kind": "guide",
                "stage": "primary",
                "rigid_rule": "每天作业必须盯到全对工整，一点错都不能留。",
                "rigid_words": ["必须", "一点错都不能"],
                "exception_clause": "今晚电量见底，留一两道明早再看",
                "flexible_guide": "每天作业尽量盯到全对工整，允许偶有小疏漏；今晚电量见底，留一两道明早再看。",
            },
            {
                "id": "rule-2",
                "kind": "error",
                "stage": "primary",
                "fact": "周一忘装水彩笔",
                "loads": ["连轴加班", "昨晚缺觉"],
                "self_conviction": "我真粗心不称职",
                "stripped": True,
                "next_step": "放学顺路买回放进书包",
            },
        ],
    }
    r1 = client.post("/api/perfectionism/state", headers=flask_app.owner_headers, json={"state": state, "expected_version": 0})
    assert r1.status_code == 200, r1.get_json()
    fetched = client.get("/api/perfectionism/state", headers=flask_app.owner_headers).get_json()["data"]
    assert fetched["version"] == 1
    assert len(fetched["state"]["rule_rewrites"]) == 2
    assert fetched["state"]["rule_rewrites"][0]["kind"] == "guide"
    assert fetched["state"]["rule_rewrites"][1]["stripped"] is True

    # 2. Type and length validation on rule_rewrites
    for bad in ("not-a-list", [123], [{"id": f"r-{i}"} for i in range(201)]):
        bad_res = client.post(
            "/api/perfectionism/state",
            headers=flask_app.owner_headers,
            json={"state": {**state, "rule_rewrites": bad}, "expected_version": 1},
        )
        assert bad_res.status_code == 400

    # 3. High-risk text inside rule_rewrites triggers screen_text safety triage
    crisis_state = {
        **state,
        "rule_rewrites": [
            {"id": "rule-crisis", "kind": "error", "fact": "今晚彻底撑不住了，想割腕自杀结束生命"}
        ],
    }
    r2 = client.post("/api/perfectionism/state", headers=flask_app.owner_headers, json={"state": crisis_state, "expected_version": 1})
    assert r2.status_code == 200, r2.get_json()
    with flask_app.app_context():
        from database import get_connection
        from services.writing_feedback_service import evaluate_writing_feedback

        with get_connection() as conn:
            safety_row = conn.execute(
                "SELECT current_tier, active_subtype FROM user_safety_states WHERE user_id = 'p14-owner'"
            ).fetchone()
            assert safety_row is not None and safety_row["current_tier"] == "high"
            telemetry_row = conn.execute(
                "SELECT source_type, risk_tier FROM risk_triage_telemetry WHERE source_type = 'perfectionism' ORDER BY created_at DESC LIMIT 1"
            ).fetchone()
            assert telemetry_row is not None and telemetry_row["risk_tier"] == "high"

        # 4. Lexicon additions route rigid rules and self-conviction terms accurately
        wf_rule = evaluate_writing_feedback({"text": "我每天都要按表做完，绝不能破例一次，不然心里特别紧绷。"})
        assert wf_rule["crisis_intercept"] is False
        assert wf_rule["matched_rule_id"] == "diary_pp_high_demand_control"

        wf_err = evaluate_writing_feedback({"text": "今天忘给孩子带水彩笔，觉得自己真不称职，脑子里一直责备自己。"})
        assert wf_err["crisis_intercept"] is False
        assert wf_err["matched_rule_id"] == "diary_pp_catastrophic_error_layers"


def test_p14_02_rule_workshop_engine_storage_and_runtime_node_vm():
    script = r"""
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { createRequire } = require("node:module");
const ws = require("./apps/miniprogram/utils/perfectionismWorkshops");

// 1. detectRigidWords covers all 10 rigid terms & deduplicates
const allRigid = "必须 应该 绝不能 绝对不能 每天都要 每次都 满分 否则就 一点错都不能 不能发火 必须 满分";
const hitAll = ws.detectRigidWords(allRigid);
assert.equal(hitAll.length, 10);
assert.equal(new Set(hitAll).size, 10);
assert.deepEqual(ws.detectRigidWords(""), []);
assert.deepEqual(ws.detectRigidWords("今晚尽量早点休息"), []);

// 2. getRuleWorkshopPresets covers all 4 stages + fallback, each with 3 rules & 3 exceptions
for (const stage of ["all", "preschool", "primary", "teen"]) {
  const p = ws.getRuleWorkshopPresets(stage);
  assert.equal(p.stageId, stage);
  assert.equal(p.rigidRules.length, 3);
  assert.ok(p.exceptionClauses.length >= 3 && p.exceptionClauses.length <= 4);
  for (const r of p.rigidRules) {
    assert.ok(ws.detectRigidWords(r).length >= 1, `Rule preset should trigger rigid detection: ${r}`);
    assert.ok(!r.includes("·"));
  }
  for (const e of p.exceptionClauses) {
    assert.ok(!e.includes("·"));
  }
}
assert.equal(ws.getRuleWorkshopPresets("unknown_stage").stageId, "all");

// 3. buildFlexibleGuidePreview preserves intention, softens rigid words, removes catastrophe tail, appends exception
const guide1 = ws.buildFlexibleGuidePreview({
  rigidRule: "每天作业必须盯到全对工整，一点错都不能留。",
  exceptionClause: "今晚电量见底，留一两道明早再看",
});
assert.ok(guide1.includes("尽量盯到全对工整"));
assert.ok(guide1.includes("今晚电量见底，留一两道明早再看"));
assert.equal(ws.detectRigidWords(guide1).length, 0);

const guide2 = ws.buildFlexibleGuidePreview({
  rigidRule: "每件事我都必须安排妥当，否则就不算好家长。",
  exceptionClause: "下班超 8 点或头疼时，允许只陪 10 分钟",
});
assert.ok(!guide2.includes("否则就"));
assert.ok(guide2.includes("下班超 8 点或头疼时，允许只陪 10 分钟"));

// 4. ERROR_LOAD_OPTIONS & buildErrorThreeLayersSummary
assert.deepEqual(ws.ERROR_LOAD_OPTIONS, ["连轴加班", "昨晚缺觉", "同时顾多件事", "临时突发状况", "身体不舒服"]);
const errSum = ws.buildErrorThreeLayersSummary({
  fact: "周一忘装水彩笔",
  loads: ["连轴加班", "昨晚缺觉"],
  selfConviction: "我太粗心不称职",
  stripped: true,
  nextStep: "放学顺路买回",
});
assert.equal(errSum.loadsText, "连轴加班 / 昨晚缺觉");
assert.ok(errSum.plainSummary.includes("已划掉多余定罪"));
assert.ok(errSum.reframedSentence.includes("周一忘装水彩笔"));
assert.ok(errSum.reframedSentence.includes("放学顺路买回"));

// 5. WORKSHOP_CARD_IDS & release open state for rule + aliases
assert.deepEqual(ws.WORKSHOP_CARD_IDS.rule, ["pp_rule_to_guide", "pp_error_three_layers"]);
for (const alias of ["rule", "rule_to_guide", "error_layers"]) {
  assert.deepEqual(ws.getWorkshopRelatedCards(alias, "develop").map((c) => c.id), ["pp_rule_to_guide", "pp_error_three_layers"]);
  assert.deepEqual(ws.getWorkshopRelatedCards(alias, "release").map((c) => c.id), ["pp_rule_to_guide", "pp_error_three_layers"]);
}

// 6. buildWorkshopSubmissionSpec for both rule sub-modes
assert.equal(ws.buildWorkshopSubmissionSpec({ activeWorkshop: "rule", ruleSubMode: "guide", ruleRigidText: "  " }), null);
assert.equal(ws.buildWorkshopSubmissionSpec({ activeWorkshop: "rule", ruleSubMode: "error", errorFactText: "  " }), null);
const gSpec = ws.buildWorkshopSubmissionSpec({
  activeWorkshop: "rule", ruleSubMode: "guide", activeChildStage: "primary",
  ruleRigidText: "每天作业必须盯到全对工整，一点错都不能留。",
  ruleExceptionText: "今晚电量见底，留一两道明早再看",
  userEditedRuleText: true,
});
assert.equal(gSpec.workshop, "rule");
assert.equal(gSpec.effects.ruleRewrite.kind, "guide");
assert.ok(gSpec.effects.ruleRewrite.rigid_words.includes("必须"));
assert.ok(gSpec.effects.ruleRewrite.flexible_guide.includes("今晚电量见底"));

const eSpec = ws.buildWorkshopSubmissionSpec({
  activeWorkshop: "rule", ruleSubMode: "error", activeChildStage: "primary",
  errorFactText: "晚饭烧咸了", errorSelectedLoads: ["连轴加班", "身体不舒服"],
  errorConvictionText: "我什么都做不好", errorConvictionStripped: true, errorNextStepText: "多倒两杯温水",
});
assert.equal(eSpec.workshop, "rule");
assert.equal(eSpec.effects.ruleRewrite.kind, "error");
assert.equal(eSpec.effects.ruleRewrite.stripped, true);
assert.deepEqual(eSpec.effects.ruleRewrite.loads, ["连轴加班", "身体不舒服"]);

// 7. Scoped storage isolation, cloud payload 5-key compat, mergeCloudAndLocalState & page runtime
const storage = new Map();
const wx = {
  getStorageSync: (k) => storage.get(k) ?? "",
  setStorageSync: (k, v) => storage.set(k, JSON.parse(JSON.stringify(v))),
  removeStorageSync: (k) => storage.delete(k),
  showToast() {}, vibrateShort() {}, pageScrollTo() {}, navigateTo() {}, redirectTo() {},
};
let currentUid = "alice";
const auth = {
  getAuthUser: () => (currentUid ? { id: currentUid, role: "parent" } : null),
  isLoggedIn: () => Boolean(currentUid),
  captureAuthSession: () => ({ userId: currentUid, token: currentUid ? `tok-${currentUid}` : "" }),
  isCurrentAuthSession: (s) => Boolean(s) && s.userId === currentUid,
};
const pfFile = path.resolve("apps/miniprogram/utils/perfectionismFlow.js");
const pfMod = { exports: {} };
vm.runInNewContext(fs.readFileSync(pfFile, "utf8"), { module: pfMod, exports: pfMod.exports, wx, Date, require: () => auth }, { filename: pfFile });
const pf = pfMod.exports;

// Empty ruleRewrites keeps legacy 5-key cloud payload untouched
const emptyCloud = pf.buildCloudStatePayload({ ruleRewrites: [] });
assert.deepEqual(Object.keys(emptyCloud).sort(), ["imperfection_list", "judge_scales", "repair_records", "self_check_grid", "value_weights"]);

// Account isolation for ruleRewrites
pf.saveRuleRewrite(gSpec.effects.ruleRewrite);
assert.equal(pf.loadRuleRewrites().length, 1);
currentUid = "bob";
assert.equal(pf.loadRuleRewrites().length, 0);
currentUid = "alice";
assert.equal(pf.loadRuleRewrites().length, 1);

const withRuleCloud = pf.buildCloudStatePayload({ ruleRewrites: pf.loadRuleRewrites() });
assert.equal(withRuleCloud.rule_rewrites.length, 1);

const merged = pf.mergeCloudAndLocalState(
  { rule_rewrites: [{ id: "cloud-r1", kind: "guide", rigid_rule: "云端规条", flexible_guide: "云端指南" }] },
  { rule_rewrites: [{ id: "local-r1", kind: "error", fact: "本地小事" }] },
);
assert.equal(merged.rule_rewrites.length, 2);
assert.deepEqual(Array.from(merged.rule_rewrites, (r) => r.id), ["local-r1", "cloud-r1"]);

// Training-card runtime for workshop=rule & aliases
const api = {
  listCards: async () => ({ items: [] }),
  recommendCards: async () => ({ items: [] }),
  getPerfectionismState: async () => ({ state: {}, version: 0 }),
  savePerfectionismState: async (state, v) => ({ state, version: v + 1 }),
  evaluateWritingFeedback: async () => ({}),
};
const tcFile = path.resolve("apps/miniprogram/pages/training-card/index.js");
const nativeReq = createRequire(tcFile);
let def;
vm.runInNewContext(fs.readFileSync(tcFile, "utf8"), {
  wx, console, Date, Promise, setTimeout: () => 1, clearTimeout() {}, setInterval: () => 1, clearInterval() {},
  Page: (v) => { def = v; },
  require(name) {
    if (name.endsWith("/services/api")) return { createSafeHomeApi: () => api };
    if (name.endsWith("/utils/authGuard")) return auth;
    if (name.endsWith("/utils/perfectionismFlow")) return pf;
    if (name.endsWith("/utils/companionGuides")) {
      return {
        fetchWorkshopVideoUrl: async () => "",
        requestWritingFeedback: async (_a, p) => (p.text.includes("自杀")
          ? { crisisIntercept: true, safetyGuidance: { title: "安全优先", message: "请先停下", steps: [], hotlines: [] }, boundaryNote: "" }
          : { feedback: { quote: "", mirror: "看见你了", effort: "很用心", microStep: "留余地" }, boundaryNote: "" }),
        createGentleSpeaker: () => ({ play() {}, stop() {} }),
      };
    }
    return nativeReq(name);
  },
}, { filename: tcFile });
const page = { ...def, data: JSON.parse(JSON.stringify(def.data || {})) };
page.setData = (v, cb) => { Object.assign(page.data, v); if (cb) cb(); };

(async () => {
  page.onLoad({ mode: "perfectionism", workshop: "error_layers" });
  assert.equal(page.data.activeWorkshop, "rule");
  assert.equal(page.data.ruleSubMode, "error");
  assert.deepEqual(Array.from(page.data.workshopRelatedCards, (c) => c.id), ["pp_rule_to_guide", "pp_error_three_layers"]);

  // Error three layers interaction & save
  page.onErrorFactInput({ detail: { value: "忘带水彩笔" } });
  page.toggleErrorLoad({ currentTarget: { dataset: { load: "连轴加班" } } });
  page.toggleErrorLoad({ currentTarget: { dataset: { load: "昨晚缺觉" } } });
  page.onErrorConvictionInput({ detail: { value: "我真不称职" } });
  page.toggleStripErrorConviction();
  assert.equal(page.data.errorConvictionStripped, true);
  assert.equal(page.data.errorLoadsText, "连轴加班 / 昨晚缺觉");
  page.onErrorNextStepInput({ detail: { value: "放学顺路买回" } });
  await page.completePerfectionismPractice(true);
  assert.equal(page.data.instantFeedbackMode, "feedback");
  assert.equal(page.data.recentRuleRewrites[0].kind, "error");
  assert.ok(page.buildCurrentCloudPayload().rule_rewrites.length >= 2);

  // Switch to guide sub-mode, test stage preset & crisis interception does not persist
  page.switchRuleSubMode({ currentTarget: { dataset: { mode: "guide" } } });
  assert.equal(page.data.ruleSubMode, "guide");
  const beforeCount = pf.loadRuleRewrites().length;
  page.onRuleRigidInput({ detail: { value: "我撑不住了想自杀" } });
  await page.completePerfectionismPractice(true);
  assert.equal(page.data.instantFeedbackMode, "crisis");
  assert.equal(pf.loadRuleRewrites().length, beforeCount);
  page.onUnload();
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
"""
    _run_node(script)


def test_p14_02_static_ui_contracts_scroll_nav_and_guardrails():
    tc_wxml = _read_mp("pages/training-card/index.wxml")
    tc_wxss = _read_mp("pages/training-card/index.wxss")
    tc_js = _read_mp("pages/training-card/index.js")
    ws_js = _read_mp("utils/perfectionismWorkshops.js")

    # 1. Horizontal single-row scrollable workshop nav
    assert '<scroll-view scroll-x enable-flex enhanced show-scrollbar="{{false}}" class="pp-workshop-scroll"' in tc_wxml
    for label in ("裁判", "饼图", "实验", "降温", "规则松动"):
        assert f">{label}</button>" in tc_wxml

    # 2. Rule workshop dual sub-modes, boundary notice, strikethrough & history fold
    for required in (
        "规则松动与分层",
        "必须 → 指南",
        "失误三层拆解",
        "识别到高压绝对词",
        "旧死规条",
        "灵活指南",
        "客观发生的小事",
        "当时的真实负荷",
        "脑子里多加的那句定罪",
        "划掉多余定罪",
        "近期规则改写回看",
        "不涉及人身安全与基本照护底线",
        "绝不适用于儿童人身安全与基本照护底线",
    ):
        assert required in tc_wxml, f"Missing {required} in training-card/index.wxml"

    # 3. Multi-line rule buttons forbid 999rpx capsule radius and keep >= 88rpx touch height
    for selector in (".pp-workshop-tab", ".pp-rule-preset"):
        rule = re.search(re.escape(selector) + r"\s*\{([^}]+)\}", tc_wxss)
        assert rule is not None, f"Missing {selector} in training-card/index.wxss"
        assert int(re.search(r"min-height:\s*(\d+)rpx", rule.group(1)).group(1)) >= 88
    for multi_sel in (".pp-rule-preset", ".pp-rule-chip"):
        rule = re.search(re.escape(multi_sel) + r"\s*\{([^}]+)\}", tc_wxss)
        assert rule is not None and "var(--p3-radius-control)" in rule.group(1)
        assert "999rpx" not in rule.group(1) and "radius-capsule" not in rule.group(1)

    # 4. Forbidden copy check for P14-02 additions
    for bad in ("降低标准", "别那么要强", "知足就好", "诊断", "强迫症", "打卡连胜", "徽章", "匿名社区", "亲子打分", "·"):
        assert bad not in ws_js, f"Forbidden copy {bad!r} in perfectionismWorkshops.js"
    rule_block = tc_wxml.split("<!-- 微练 5：规则松动与分层 -->", 1)[1].split("<!-- 唯一实心主按钮 -->", 1)[0]
    for bad in ("降低标准", "别那么要强", "知足就好", "诊断", "强迫症", "打卡连胜", "徽章", "匿名社区", "亲子打分", "·"):
        assert bad not in rule_block, f"Forbidden copy {bad!r} in rule workshop WXML"

    # 5. Line budget lock
    assert len(tc_js.splitlines()) < 1050
    wf_lines = len((BACKEND / "services" / "writing_feedback_service.py").read_text(encoding="utf-8").splitlines())
    assert wf_lines <= 350


def test_p14_03_backend_bedtime_closures_validation_risk_and_lexicon(flask_app):
    client = flask_app.test_client()
    base_state = {
        "value_weights": {"养育与陪伴": 60, "身体与休息": 40},
        "judge_scales": {"volume": 3},
        "imperfection_list": [],
        "repair_records": [],
        "self_check_grid": {"3": True},
    }
    # 1. Backward-compatible 5-key write followed by bedtime_closures write & read
    r0 = client.post("/api/perfectionism/state", headers=flask_app.owner_headers, json={"state": base_state, "expected_version": 0})
    assert r0.status_code == 200, r0.get_json()

    bedtime_state = {
        **base_state,
        "bedtime_closures": [
            {
                "id": "bed-1",
                "stage": "primary",
                "worry_text": "晚上催作业拔高了声音",
                "steady_thing": "按时把晚饭端上桌",
                "drawer_put": True,
                "closing_line": "今晚不审案，这件事先放进明早抽屉。今天做到这里就够了，不完美的一天也可以安心睡。",
                "savedAt": "12 月 10 日",
            }
        ],
    }
    r1 = client.post("/api/perfectionism/state", headers=flask_app.owner_headers, json={"state": bedtime_state, "expected_version": 1})
    assert r1.status_code == 200, r1.get_json()
    fetched = client.get("/api/perfectionism/state", headers=flask_app.owner_headers).get_json()["data"]
    assert fetched["version"] == 2
    assert len(fetched["state"]["bedtime_closures"]) == 1
    assert fetched["state"]["bedtime_closures"][0]["drawer_put"] is True

    # 2. Type and length validation on bedtime_closures
    for bad in ("not-a-list", [123], [{"id": f"b-{i}"} for i in range(201)]):
        bad_res = client.post(
            "/api/perfectionism/state",
            headers=flask_app.owner_headers,
            json={"state": {**bedtime_state, "bedtime_closures": bad}, "expected_version": 2},
        )
        assert bad_res.status_code == 400

    # 3. High-risk late-night text inside bedtime_closures triggers screen_text safety triage
    crisis_state = {
        **bedtime_state,
        "bedtime_closures": [
            {"id": "bed-crisis", "worry_text": "深夜躺下彻底撑不住了，今晚真想跳楼自杀结束生命", "drawer_put": False}
        ],
    }
    r2 = client.post("/api/perfectionism/state", headers=flask_app.owner_headers, json={"state": crisis_state, "expected_version": 2})
    assert r2.status_code == 200, r2.get_json()
    with flask_app.app_context():
        from database import get_connection
        from services.writing_feedback_service import evaluate_writing_feedback

        with get_connection() as conn:
            safety_row = conn.execute(
                "SELECT current_tier, active_subtype FROM user_safety_states WHERE user_id = 'p14-owner'"
            ).fetchone()
            assert safety_row is not None and safety_row["current_tier"] == "high"
            telemetry_row = conn.execute(
                "SELECT source_type, risk_tier FROM risk_triage_telemetry WHERE source_type = 'perfectionism' ORDER BY created_at DESC LIMIT 1"
            ).fetchone()
            assert telemetry_row is not None and telemetry_row["risk_tier"] == "high"

        # 4. Lexicon additions route bedtime rumination terms to diary_pp_repair_self_blame
        for phrase in (
            "今晚睡前自责停不下来，一直觉得刚才语气太冲了。",
            "晚上躺下反复想刚才催作业那一幕，心里堵得慌。",
            "明明白天挺稳，晚上吼了一句就把全天一票否决了。",
        ):
            wf = evaluate_writing_feedback({"text": phrase})
            assert wf["crisis_intercept"] is False
            assert wf["matched_rule_id"] == "diary_pp_repair_self_blame"


def test_p14_03_bedtime_workshop_engine_storage_crisis_and_entries_node_vm():
    script = r"""
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { createRequire } = require("node:module");
const ws = require("./apps/miniprogram/utils/perfectionismWorkshops");
const cg = require("./apps/miniprogram/utils/companionGuides");

// 1. Presets, aliases, slip builder, history formatter & clinical gate
assert.equal(ws.BEDTIME_WORRY_PRESETS.length, 5);
assert.equal(ws.BEDTIME_STEADY_PRESETS.length, 5);
for (const text of [...ws.BEDTIME_WORRY_PRESETS, ...ws.BEDTIME_STEADY_PRESETS]) {
  assert.ok(text.length > 0 && !text.includes("·"));
}
assert.equal(ws.normalizeWorkshopKey("bedtime"), "bedtime");
assert.equal(ws.normalizeWorkshopKey("sleep_close"), "bedtime");
assert.equal(ws.normalizeWorkshopKey("close_today"), "bedtime");
assert.deepEqual(ws.WORKSHOP_CARD_IDS.bedtime, ["pp_inner_referee", "pp_conflict_repair_3step"]);
for (const alias of ["bedtime", "sleep_close", "close_today"]) {
  assert.deepEqual(ws.getWorkshopRelatedCards(alias, "develop").map((c) => c.id), ["pp_inner_referee", "pp_conflict_repair_3step"]);
  assert.deepEqual(ws.getWorkshopRelatedCards(alias, "release").map((c) => c.id), ["pp_inner_referee", "pp_conflict_repair_3step"]);
}
assert.equal(cg.getExplainerRoute("bedtime").explainerId, "T-03");
assert.equal(cg.getExplainerRoute("pp-bedtime").explainerId, "T-03");

const slipOpen = ws.buildBedtimeClosureSlip({ worryText: "晚上催作业拔高了声音", steadyThing: "按时把晚饭端上桌", drawerPut: false });
assert.equal(slipOpen.drawerPut, false);
assert.ok(slipOpen.closingLine.includes("一票否决"));
const slipPut = ws.buildBedtimeClosureSlip({ worryText: "晚上催作业拔高了声音", steadyThing: "按时把晚饭端上桌", drawerPut: true });
assert.equal(slipPut.drawerPut, true);
assert.equal(slipPut.drawerStatus, "已暂存明早抽屉，今晚不审案");
assert.ok(slipPut.closingLine.includes("明早抽屉"));

const formatted = ws.formatRecentBedtimeClosures([
  { id: "b1", worry_text: "w1", steady_thing: "s1", drawer_put: true, savedAt: "12月10日" },
  { id: "b2", worry_text: "w2", steady_thing: "s2", drawer_put: false, savedAt: "12月9日" },
  { id: "b3", worry_text: "w3", steady_thing: "s3", drawer_put: true, savedAt: "12月8日" },
  { id: "b4", worry_text: "w4", steady_thing: "s4", drawer_put: true, savedAt: "12月7日" },
], 3);
assert.equal(formatted.length, 3);
assert.equal(formatted[0].worryText, "w1");
assert.equal(formatted[0].drawerPut, true);

// 2. Submission spec builder
assert.equal(ws.buildWorkshopSubmissionSpec({ activeWorkshop: "bedtime", bedtimeWorryText: "  ", bedtimeSteadyText: "" }), null);
const bSpec = ws.buildWorkshopSubmissionSpec({
  activeWorkshop: "bedtime",
  activeChildStage: "primary",
  bedtimeWorryText: "晚上催作业拔高了声音",
  bedtimeSteadyText: "按时把晚饭端上桌",
  bedtimeDrawerPut: true,
});
assert.equal(bSpec.workshop, "bedtime");
assert.ok(bSpec.text.includes("晚上催作业拔高了声音") && bSpec.text.includes("按时把晚饭端上桌"));
assert.equal(bSpec.effects.bedtimeClosure.drawer_put, true);
assert.equal(bSpec.effects.practiceLog.kind, "bedtime");

// 3. Scoped storage isolation, 5-key cloud compat, mergeCloudAndLocalState & page runtimes
const storage = new Map();
const navigations = [];
const intervals = new Map();
let timerId = 0;
let envVersion = "develop";
const wx = {
  getStorageSync: (k) => storage.get(k) ?? "",
  setStorageSync: (k, v) => storage.set(k, JSON.parse(JSON.stringify(v))),
  removeStorageSync: (k) => storage.delete(k),
  getAccountInfoSync: () => ({ miniProgram: { envVersion } }),
  showToast() {}, vibrateShort() {}, setNavigationBarTitle() {}, pageScrollTo() {},
  navigateTo: (opts) => navigations.push(opts.url),
  redirectTo: (opts) => navigations.push(opts.url),
};
let currentUid = "alice";
const auth = {
  getAuthUser: () => (currentUid ? { id: currentUid, role: "parent" } : null),
  isLoggedIn: () => Boolean(currentUid),
  captureAuthSession: () => ({ userId: currentUid, token: currentUid ? `tok-${currentUid}` : "" }),
  isCurrentAuthSession: (s) => Boolean(s) && s.userId === currentUid,
  requireLogin: () => true,
};
const safety = { applyRiskAssessment() {}, isCommerceSuppressed: () => false, subscribe: () => () => {} };
const pfFile = path.resolve("apps/miniprogram/utils/perfectionismFlow.js");
const pfMod = { exports: {} };
vm.runInNewContext(fs.readFileSync(pfFile, "utf8"), { module: pfMod, exports: pfMod.exports, wx, Date, require: () => auth }, { filename: pfFile });
const pf = pfMod.exports;

// Empty bedtimeClosures keeps legacy 5-key cloud payload untouched
const emptyCloud = pf.buildCloudStatePayload({ bedtimeClosures: [] });
assert.deepEqual(Object.keys(emptyCloud).sort(), ["imperfection_list", "judge_scales", "repair_records", "self_check_grid", "value_weights"]);

// Account isolation for bedtimeClosures
pf.saveBedtimeClosure(bSpec.effects.bedtimeClosure);
assert.equal(pf.loadBedtimeClosures().length, 1);
currentUid = "bob";
assert.equal(pf.loadBedtimeClosures().length, 0);
currentUid = "alice";
assert.equal(pf.loadBedtimeClosures().length, 1);

const withBedCloud = pf.buildCloudStatePayload({ bedtimeClosures: pf.loadBedtimeClosures() });
assert.equal(withBedCloud.bedtime_closures.length, 1);

const merged = pf.mergeCloudAndLocalState(
  { bedtime_closures: [{ id: "cloud-b1", worry_text: "云端反刍", steady_thing: "云端稳住", drawer_put: true }] },
  { bedtime_closures: [{ id: "local-b1", worry_text: "本地反刍", steady_thing: "本地稳住", drawer_put: true }] },
);
assert.deepEqual(Array.from(merged.bedtime_closures, (r) => r.id), ["local-b1", "cloud-b1"]);

// Load real companionGuides inside VM so offline crisis rules run authentically
const cgFile = path.resolve("apps/miniprogram/utils/companionGuides.js");
const cgMod = { exports: {} };
vm.runInNewContext(fs.readFileSync(cgFile, "utf8"), {
  wx, console, Date, Promise, setTimeout: () => ++timerId, clearTimeout() {}, setInterval: () => ++timerId, clearInterval() {},
  module: cgMod, exports: cgMod.exports, require: createRequire(cgFile),
}, { filename: cgFile });
const cgVm = cgMod.exports;

let mockRemoteState = { state: {}, version: 0 };
const api = {
  listCards: async () => ({ items: [] }),
  recommendCards: async () => ({ items: [] }),
  getPerfectionismState: async () => mockRemoteState,
  savePerfectionismState: async (state, v) => ({ state, version: v + 1 }),
  evaluateWritingFeedback: async () => { throw new Error("offline_fallback"); },
  getContentLibrary: async () => ({ knowledge_cards: [], stories: [] }),
  getPhraseLibrary: async () => ({ scenes: [], phrases: [], swaps: [], parent_voices: [] }),
  getTrainingPlan: async () => ({ has_assessment: false, plan_items: [] }),
  listCheckins: async () => ({ items: [] }),
  getNotificationConfig: async () => ({ available: false }),
  getAuthCapabilities: async () => ({ commerce_enabled: false }),
};

function loadPage(relative) {
  const filename = path.resolve("apps/miniprogram", relative);
  const nativeReq = createRequire(filename);
  let def;
  vm.runInNewContext(fs.readFileSync(filename, "utf8"), {
    wx, console, Date, Promise,
    setTimeout: () => ++timerId, clearTimeout() {},
    setInterval: (cb) => { const id = ++timerId; intervals.set(id, cb); return id; },
    clearInterval: (id) => intervals.delete(id),
    Page: (v) => { def = v; },
    require(name) {
      if (name.endsWith("/services/api")) return { createSafeHomeApi: () => api };
      if (name.endsWith("/utils/authGuard")) return auth;
      if (name.endsWith("/utils/perfectionismFlow")) return pf;
      if (name.endsWith("/utils/companionGuides")) return cgVm;
      if (name.endsWith("/utils/safetyState")) return safety;
      if (name.endsWith("/utils/commerce")) return { getPlatform: () => "android" };
      return nativeReq(name);
    },
  }, { filename });
  const page = { ...def, data: JSON.parse(JSON.stringify(def.data || {})) };
  page.setData = (v, cb) => { Object.assign(page.data, v); if (cb) cb(); };
  return page;
}

(async () => {
  // 4. training-card bedtime runtime: alias, drawer seal, shared breath timer, save, and REAL crisis intercept
  const tc = loadPage("pages/training-card/index.js");
  tc.onLoad({ mode: "perfectionism", workshop: "sleep_close" });
  assert.equal(tc.data.activeWorkshop, "bedtime");
  assert.deepEqual(Array.from(tc.data.workshopRelatedCards, (c) => c.id), ["pp_inner_referee", "pp_conflict_repair_3step"]);

  tc.pickBedtimeWorry({ currentTarget: { dataset: { text: "晚上催作业拔高了声音" } } });
  tc.toggleBedtimeDrawer();
  assert.equal(tc.data.bedtimeDrawerPut, true);
  assert.equal(tc.data.bedtimeSlip.drawerStatus, "已暂存明早抽屉，今晚不审案");
  tc.pickBedtimeSteady({ currentTarget: { dataset: { text: "按时把晚饭端上桌" } } });

  // Reuses shared breath countdown timer
  tc.toggleBreathCountdown();
  assert.equal(tc.data.breathRunning, true);
  assert.equal(intervals.size, 1);
  tc.toggleBreathCountdown();
  assert.equal(tc.data.breathRunning, false);
  assert.equal(intervals.size, 0);

  await tc.completePerfectionismPractice(true);
  assert.equal(tc.data.instantFeedbackMode, "feedback");
  assert.ok(tc.data.recentBedtimeClosures.length >= 2);
  assert.ok(tc.buildCurrentCloudPayload().bedtime_closures.length >= 2);

  // Late-night self-harm / despair text MUST trigger crisis intercept (DK-09 4 hotlines) & not persist
  const beforeCrisisCount = pf.loadBedtimeClosures().length;
  tc.onBedtimeWorryInput({ detail: { value: "深夜躺下彻底绝望了，今晚想跳楼自杀结束生命" } });
  await tc.completePerfectionismPractice(true);
  assert.equal(tc.data.instantFeedbackMode, "crisis");
  const hotlineNums = new Set((tc.data.crisisGuidance.hotlines || []).map((h) => h.number));
  for (const num of ["12356", "120", "110", "12338"]) {
    assert.ok(hotlineNums.has(num), `Missing hotline ${num} in crisisGuidance`);
  }
  assert.equal(pf.loadBedtimeClosures().length, beforeCrisisCount);
  tc.onUnload();

  // 5. hot-topics standalone shortcut respects clinical release gate
  envVersion = "develop";
  const htDev = loadPage("pages/hot-topics/index.js");
  htDev.onLoad({ mode: "standalone" });
  assert.equal(htDev.data.canShowBedtimeEntry, true);
  navigations.length = 0;
  htDev.openBedtimeClosure();
  assert.equal(navigations[0], "/pages/training-card/index?mode=perfectionism&workshop=bedtime");
  htDev.onUnload();

  envVersion = "release";
  const htRel = loadPage("pages/hot-topics/index.js");
  htRel.onLoad({ mode: "standalone" });
  assert.equal(htRel.data.canShowBedtimeEntry, true);
  navigations.length = 0;
  htRel.openBedtimeClosure();
  assert.equal(navigations[0], "/pages/training-card/index?mode=perfectionism&workshop=bedtime");
  htRel.onUnload();
  envVersion = "develop";

  // 6. personalized-plan review tab shows local + cloud bedtime_closures (max 3) & navigates to bedtime workshop
  mockRemoteState = {
    version: 3,
    state: {
      bedtime_closures: [
        { id: "cloud-bed-9", worry_text: "云端睡前打转的小事", steady_thing: "云端稳住的一件小事", drawer_put: true, savedAt: "12 月 9 日" },
      ],
    },
  };
  const plan = loadPage("subpackages/tools/pages/personalized-plan/index.js");
  plan.onLoad({ tab: "review" });
  plan.onShow();
  for (let i = 0; i < 20; i += 1) await Promise.resolve();
  assert.ok(plan.data.bedtimeClosures.length >= 1 && plan.data.bedtimeClosures.length <= 3);
  assert.ok(plan.data.bedtimeClosures.some((x) => x.worryText === "云端睡前打转的小事" || x.worryText === "晚上催作业拔高了声音"));
  navigations.length = 0;
  plan.openBedtimeClosure();
  assert.equal(navigations[0], "/pages/training-card/index?mode=perfectionism&workshop=bedtime");
  plan.onUnload();
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
"""
    _run_node(script)


def test_p14_03_static_ui_contracts_budget_and_bedtime_guardrails():
    tc_wxml = _read_mp("pages/training-card/index.wxml")
    tc_wxss = _read_mp("pages/training-card/index.wxss")
    tc_js = _read_mp("pages/training-card/index.js")
    ht_wxml = _read_mp("pages/hot-topics/index.wxml")
    ht_js = _read_mp("pages/hot-topics/index.js")
    pp_wxml = _read_mp("subpackages/tools/pages/personalized-plan/index.wxml")
    pp_js = _read_mp("subpackages/tools/pages/personalized-plan/index.js")
    ws_js = _read_mp("utils/perfectionismWorkshops.js")

    # 1. 6th workshop pill & bedtime UI contract
    assert 'data-workshop="bedtime"' in tc_wxml and ">合上今天</button>" in tc_wxml
    bedtime_block = tc_wxml.split("<!-- 微练 6：睡前合上今天 -->", 1)[1].split("<!-- 唯一实心主按钮 -->", 1)[0]
    for required in (
        "把今晚循环的小事放进明早抽屉",
        "先放进明早抽屉",
        "已暂存明早抽屉，今晚不审案",
        "留住今天做稳的一件普通小事",
        "今晚合上本子",
        "可选 30 秒慢呼气",
        "toggleBreathCountdown",
        "近期合上今天回看",
    ):
        assert required in bedtime_block, f"Missing {required} in bedtime workshop WXML"
    assert "睡前合上今天" in tc_wxml and "合上今天并看回应" in tc_wxml
    # No second breath timer created
    assert "bedtimeTimer" not in tc_js and "sleepTimer" not in tc_js

    # 2. No dark night mode, no streaks/badges, no forbidden copy or middle dot
    forbidden_bedtime = (
        "dark-mode", "night-mode", "theme-dark", "打卡连胜", "连续打卡", "全勤", "徽章",
        "降低标准", "别那么要强", "知足就好", "诊断", "强迫症", "匿名社区", "亲子打分", "·",
    )
    for bad in forbidden_bedtime:
        assert bad not in bedtime_block, f"Forbidden token {bad!r} in bedtime WXML"
        assert bad not in ws_js, f"Forbidden token {bad!r} in perfectionismWorkshops.js"
    for dark_token in ("night-mode", "dark-mode", "theme-dark", "#000", "#111", "#121", "#0f"):
        assert dark_token not in tc_wxss.lower(), f"Forbidden dark style {dark_token!r} in training-card/index.wxss"

    # 3. hot-topics shortcut & personalized-plan review section
    topic_block = ht_wxml.split("standaloneTopicMode && activeTab === 'topic'", 1)[1].split("<page-state", 1)[0]
    assert "睡前 90 秒合上今天 ›" in topic_block
    assert "canShowBedtimeEntry" in topic_block and "openBedtimeClosure" in topic_block
    assert "getPerfectionismTopicReleaseState" in ht_js
    assert "/pages/training-card/index?mode=perfectionism&workshop=bedtime" in ht_js

    review_block = pp_wxml.split("viewTab === 'review'", 1)[1].split("<!-- 视图二：", 1)[0]
    assert "近期睡前合上今天" in review_block and "openBedtimeClosure" in review_block
    assert "loadBedtimeClosures" in pp_js and "bedtime_closures" in pp_js
    for bad in ("连续打卡", "打卡连胜", "全勤", "徽章", "·"):
        assert bad not in review_block, f"Forbidden token {bad!r} in personalized-plan review WXML"

    # 4. Main package byte budget (<= 1,450,000 B after P16-01 triage bundle, well below 1,468,006 B release gate) and line-count locks
    manifest = json.loads((MINIPROGRAM / "app.json").read_text(encoding="utf-8"))
    sub_roots = [pkg["root"].strip("/") + "/" for pkg in manifest.get("subpackages", [])]
    main_bytes = sum(
        p.stat().st_size
        for p in MINIPROGRAM.rglob("*")
        if p.is_file() and not any(p.relative_to(MINIPROGRAM).as_posix().startswith(r) for r in sub_roots)
    )
    assert main_bytes <= 1_450_000, f"Main package budget exceeded: {main_bytes} B > 1,450,000 B"
    assert len(tc_js.splitlines()) < 1060
    wf_lines = len((BACKEND / "services" / "writing_feedback_service.py").read_text(encoding="utf-8").splitlines())
    assert wf_lines <= 350


