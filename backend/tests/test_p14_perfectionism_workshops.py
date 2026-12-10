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
    assert line_count < 1600, f"pages/training-card/index.js must be < 1600 lines, got {line_count}"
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
const ws = require("./apps/miniprogram/utils/perfectionismWorkshops");
const contentCards = {pp_cards_json};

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

// 2. Workshop -> pp_* mapping covers all 8 cards and respects release clinical gate
assert.deepEqual(ws.getWorkshopRelatedCards("referee", "develop").map((c) => c.id), ["pp_inner_referee", "pp_error_three_layers"]);
assert.deepEqual(ws.getWorkshopRelatedCards("pie", "develop").map((c) => c.id), ["pp_value_basket", "pp_grid_checkin"]);
assert.deepEqual(ws.getWorkshopRelatedCards("experiment", "develop").map((c) => c.id), ["pp_safe_micro_experiment", "pp_rule_to_guide"]);
assert.deepEqual(ws.getWorkshopRelatedCards("up", "develop").map((c) => c.id), ["pp_conflict_repair_3step", "pp_six_part_slice"]);
assert.deepEqual(ws.getWorkshopRelatedCards("cooling", "trial").map((c) => c.id), ["pp_conflict_repair_3step", "pp_six_part_slice"]);
for (const w of ["referee", "pie", "experiment", "up"]) {{
  assert.deepEqual(ws.getWorkshopRelatedCards(w, "release"), []);
}}

// 3. Grid -> pp_* deduplicated max 3 & release gate
assert.deepEqual(ws.getGridRelatedCards([], "develop"), []);
const gridCards = ws.getGridRelatedCards(
  ["pp_cell_01_outcome_self_worth", "pp_cell_02_public_crying_shame", "pp_cell_03_bedtime_self_replay"],
  "develop",
);
assert.equal(gridCards.length, 3);
assert.equal(new Set(gridCards.map((c) => c.id)).size, 3);
assert.ok(gridCards[0].url.startsWith("/pages/task-detail/index?card_id="));
assert.deepEqual(ws.getGridRelatedCards(["pp_cell_01_outcome_self_worth"], "release"), []);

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

  // 4. Self-check grid shows deduplicated pp_* cards & navigates to task-detail
  const ta = loadPage("subpackages/ta/pages/therapeutic-assessment-issue/index.js");
  ta.onLoad({ mode: "self_check" });
  assert.equal(ta.data.gridRelatedCards.length, 0);
  ta.toggleSelfCheckTile({ currentTarget: { dataset: { id: "pp_cell_01_outcome_self_worth" } } });
  assert.equal(ta.data.gridRelatedCards.length, 2);
  navigations.length = 0;
  ta.openGridRelatedCard({ currentTarget: { dataset: { id: ta.data.gridRelatedCards[0].id, title: ta.data.gridRelatedCards[0].title } } });
  assert.ok(navigations[0].startsWith("/pages/task-detail/index?card_id="));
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
