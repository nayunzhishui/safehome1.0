# Author: Antigravity | Date: 2026-12-13 | Tool created by Antigravity
"""Stage 16 P16-07a tests: 6 main-package daily foundation pages, local time helpers,
0-10 thermometer + undo, diary 6-step/search/edit/workshop bridge, hot-topics reply_guides
& effective_phrases reflow, Astra W18c/W09b assessment-result hardening, and main budget lock.
"""

from __future__ import annotations

import json
from pathlib import Path
import re
import subprocess


ROOT = Path(__file__).resolve().parents[2]
MINIPROGRAM = ROOT / "apps" / "miniprogram"

WHITELIST_MP_FILES = (
    "services/api.js",
    "utils/chart.js",
    "components/p3-thermometer/index.js",
    "components/p3-thermometer/index.wxml",
    "components/p3-thermometer/index.wxss",
    "pages/thermometer/index.js",
    "pages/thermometer/index.wxml",
    "pages/thermometer/index.wxss",
    "pages/diary-form/index.js",
    "pages/diary-form/index.wxml",
    "pages/diary-form/index.wxss",
    "pages/diary-history/index.js",
    "pages/diary-history/index.wxml",
    "pages/diary-history/index.wxss",
    "pages/feedback-result/index.js",
    "pages/feedback-result/index.wxml",
    "pages/feedback-result/index.wxss",
    "pages/hot-topics/index.js",
    "pages/hot-topics/index.wxml",
    "pages/hot-topics/index.wxss",
    "pages/assessment-result/index.js",
    "pages/assessment-result/index.wxml",
    "pages/assessment-result/index.wxss",
)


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


def test_chart_local_timezone_and_api_delete_thermometer_node_vm():
    script = r"""
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const chart = require("./apps/miniprogram/utils/chart");

const pad2 = (n) => String(n).padStart(2, "0");

// 1. Explicit UTC 'Z' and '+00:00' convert to local Date components (no raw string-slice 8h drift)
for (const iso of ["2026-12-13T16:45:00Z", "2026-12-13T16:45:00+00:00"]) {
  const d = new Date(iso);
  const expHM = `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  const expMD = `${d.getMonth() + 1}/${d.getDate()}`;
  const expYM = `${d.getFullYear()}-${pad2(d.getMonth() + 1)}`;
  assert.equal(chart.formatTime(iso), expHM);
  assert.equal(chart.formatLocalMD(iso), expMD);
  assert.equal(chart.formatLocalMDHM(iso), `${expMD} ${expHM}`);
  const parts = chart.formatLocalDateParts(iso);
  assert.equal(parts.ym, expYM);
  assert.equal(parts.dayNum, pad2(d.getDate()));
  assert.equal(parts.monthText, `${d.getMonth() + 1}月`);
  assert.equal(parts.timeText, expHM);
}

// 2. Naive timestamps without timezone suffix pass through as local wall-clock directly
assert.equal(chart.formatTime("2026-12-13T09:15:00"), "09:15");
assert.equal(chart.formatTime("2026-12-13 21:05"), "21:05");
assert.equal(chart.formatLocalMD("2026-12-13T09:15:00"), "12/13");
assert.equal(chart.formatLocalMDHM("2026-12-13 08:05"), "12/13 08:05");
assert.equal(chart.formatTime("2026-12-13"), "");

// 3. prepareLinePoints maps full 0..10 range with yTicks [0, 5, 10]
const prepared = chart.prepareLinePoints([
  { intensity_level: 0, created_at: "2026-12-13T08:00:00" },
  { intensity_level: 5, created_at: "2026-12-13T12:00:00" },
  { intensity_level: 10, created_at: "2026-12-13T18:00:00" },
], 300, 148, 24);
assert.deepEqual(prepared.yTicks, [0, 5, 10]);
assert.equal(prepared.points[0].y, 24 + 100);
assert.equal(prepared.points[1].y, 24 + 50);
assert.equal(prepared.points[2].y, 24);

// 4. api.js deleteEmotionThermometer calls DELETE /api/emotion-thermometer/<id> with auth
const storage = new Map([["auth_token", "tok-1"], ["auth_user", { id: "u-1" }]]);
const calls = [];
const wx = {
  getStorageSync: (k) => storage.get(k) ?? "",
  setStorageSync: (k, v) => storage.set(k, v),
  removeStorageSync: (k) => storage.delete(k),
  request(opts) {
    calls.push(opts);
    opts.success({ statusCode: 200, data: { ok: true, data: { id: "t-1", deleted: true } } });
  },
};
const apiFile = path.resolve("apps/miniprogram/services/api.js");
const apiMod = { exports: {} };
vm.runInNewContext(fs.readFileSync(apiFile, "utf8"), {
  wx, console, module: apiMod, exports: apiMod.exports, Date, Promise, encodeURIComponent,
  require(name) {
    if (name === "./userIdentity") return { getAnonymousUserId: () => "guest" };
    if (name === "../utils/authGuard") return { captureAuthSession: () => ({}), isCurrentAuthSession: () => true };
    if (name === "./cloudConfig") return { DEFAULT_CLOUD_CONFIG: {}, getCloudConfig: () => ({ useLocalHttp: true, localHttpBaseUrl: "http://localhost" }) };
    throw new Error(`Unexpected import ${name}`);
  },
}, { filename: apiFile });
const client = apiMod.exports.createSafeHomeApi();
client.deleteEmotionThermometer("thermo/42").then((res) => {
  assert.equal(res.deleted, true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].method, "DELETE");
  assert.equal(calls[0].url, "http://localhost/api/emotion-thermometer/thermo%2F42");
  assert.equal(calls[0].header.Authorization, "Bearer tok-1");
  console.log("OK_CHART_API");
});
"""
    assert "OK_CHART_API" in _run_node(script)


def test_p3_thermometer_and_thermometer_page_zero_scene_undo_node_vm():
    script = r"""
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { createRequire } = require("node:module");

const navigations = [];
const toasts = [];
const modals = [];
const createdPayloads = [];
const deletedIds = [];
let trendItems = [];

const wx = {
  getWindowInfo: () => ({ windowWidth: 375, pixelRatio: 2 }),
  vibrateShort() {},
  showToast: (o) => toasts.push(o),
  showModal: (o) => { modals.push(o); if (o.success) o.success({ confirm: true }); },
  navigateTo: (o) => navigations.push(o.url),
  redirectTo: (o) => navigations.push(o.url),
  createSelectorQuery: () => ({
    in() { return this; },
    select() { return this; },
    fields() { return this; },
    boundingClientRect(cb) { if (cb) cb({ left: 0, width: 300 }); return this; },
    exec(cb) { if (cb) cb([]); },
  }),
};

// 1. p3-thermometer component supports full 0..10 (11 ticks)
const compFile = path.resolve("apps/miniprogram/components/p3-thermometer/index.js");
let compDef = null;
vm.runInNewContext(fs.readFileSync(compFile, "utf8"), {
  wx, Component: (def) => { compDef = def; }, Array, Math, Number,
}, { filename: compFile });
const comp = {
  ...compDef.methods,
  data: JSON.parse(JSON.stringify(compDef.data)),
  events: [],
  setData(p) { Object.assign(this.data, p); },
  triggerEvent(n, d) { this.events.push({ n, d }); },
};
comp.data.value = 0;
comp.data.interactive = true;
compDef.lifetimes.attached.call(comp);
assert.equal(comp.data.ticks.length, 11);
assert.equal(comp.data.ticks[0].value, 0);
assert.equal(comp.data.ticks[10].value, 10);
assert.ok(comp.data.mercuryWidth.includes("* 0)"), "0 score still renders calm bulb mercury");
assert.ok(comp.data.markerLeft.includes("* 0)"), "0 score still renders marker on tick 0");
comp._rect = { left: 0, width: 375 };
comp._rpx = 0.5;
assert.equal(comp.stepAt(40), 0);
assert.equal(comp.stepAt(361), 10);
comp.pick({ currentTarget: { dataset: { value: 3 } } });
comp.pick({ currentTarget: { dataset: { value: 0 } } });
assert.deepEqual(comp.events.map((e) => e.d.value), [3, 0]);

// 2. pages/thermometer runtime: 0-score clamp, scene_label, CL/K strip, two-step undo, 0 handoff
const mockApi = {
  getThermometerAnchors: async () => ({ bands: [], mine: [] }),
  getEmotionThermometerTrend: async () => ({
    items: trendItems,
    summary: { count: trendItems.length, min: 0, max: 0, avg: 0 },
  }),
  createEmotionThermometer: async (p) => {
    createdPayloads.push(p);
    const rec = { id: `th-${createdPayloads.length}`, ...p, created_at: "2026-12-13T00:30:00Z" };
    trendItems = [rec];
    return { ...rec, receipt: { messages: ["已记下"], practice_available: true } };
  },
  deleteEmotionThermometer: async (id) => {
    deletedIds.push(id);
    trendItems = trendItems.filter((it) => it.id !== id);
    return { id, deleted: true };
  },
};
const auth = {
  requireLogin: () => true,
  captureAuthSession: () => ({ userId: "u1", token: "t1" }),
  isCurrentAuthSession: () => true,
};
const pageFile = path.resolve("apps/miniprogram/pages/thermometer/index.js");
const baseReq = createRequire(pageFile);
let pageDef = null;
vm.runInNewContext(fs.readFileSync(pageFile, "utf8"), {
  wx, console, Date, Promise, Math, Number, String, Array, encodeURIComponent,
  Page: (def) => { pageDef = def; },
  require(name) {
    if (name.endsWith("/services/api")) return { createSafeHomeApi: () => mockApi };
    if (name.endsWith("/utils/authGuard")) return auth;
    if (name.endsWith("/utils/safetyState")) return { applyRiskAssessment() {} };
    if (name.endsWith("/utils/uiTheme")) return { getUiThemeClass: () => "theme-journal" };
    return baseReq(name);
  },
}, { filename: pageFile });
const page = { ...pageDef, data: JSON.parse(JSON.stringify(pageDef.data)) };
page.setData = (p, cb) => { Object.assign(page.data, p); if (cb) cb(); };

(async () => {
  page.onLoad({ intensity: "0" });
  for (let i = 0; i < 20; i += 1) await Promise.resolve();
  assert.equal(page.data.intensityLevel, 0);
  assert.equal(page.data.semanticLabel, "平静松弛");
  assert.equal(page.clampIntensity(0), 0);
  assert.equal(page.clampIntensity(-3), 0);
  assert.equal(page.clampIntensity(12), 10);

  // Scene chip with internal code gets sanitized; normal chip passed as scene_label
  page.pickQuickScene({ currentTarget: { dataset: { scene: "CL-01 作业催促 K-05" } } });
  assert.equal(page.data.sceneLabel, "作业催促");
  page.saveRecord();
  for (let i = 0; i < 30; i += 1) await Promise.resolve();
  assert.equal(createdPayloads.length, 1);
  assert.equal(createdPayloads[0].intensity_level, 0);
  assert.equal(createdPayloads[0].scene_label, "作业催促");
  assert.equal(page.data.sceneLabel, "");
  assert.equal(page.data.lastSavedIntensity, 0);
  assert.equal(page.data.recentRecords.length, 1);
  assert.equal(page.data.recentRecords[0].intensity_level, 0);
  assert.equal(page.data.recentRecords[0].badgeLevel, 1, "0 score uses --p3-intensity-1 fallback token");

  // 0-score handoff to diary-form and task-detail preserves intensity=0
  navigations.length = 0;
  page.openDiaryWithTemperature();
  page.openPractice();
  assert.equal(navigations[0], "/pages/diary-form/index?intensity=0&scene=%E4%BD%9C%E4%B8%9A%E5%82%AC%E4%BF%83");
  assert.equal(navigations[1], "/pages/task-detail/index?intensity=0&source=thermometer");

  // Two-step undo modal -> DELETE /api/emotion-thermometer/<id> -> removes record + reloads trend
  page.confirmDeleteRecord({ currentTarget: { dataset: { id: "th-1" } } });
  for (let i = 0; i < 30; i += 1) await Promise.resolve();
  assert.equal(modals.length, 1);
  assert.deepEqual(deletedIds, ["th-1"]);
  assert.equal(page.data.recentRecords.length, 0);
  assert.ok(toasts.some((t) => t.title === "已撤回这条记录"));
  console.log("OK_THERMO");
})().catch((e) => { console.error(e); process.exit(1); });
"""
    assert "OK_THERMO" in _run_node(script)


def test_diary_form_history_and_feedback_workshop_bridge_node_vm():
    script = r"""
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { createRequire } = require("node:module");

const navigations = [];
const storage = new Map();
const wx = {
  getStorageSync: (k) => storage.get(k) ?? "",
  setStorageSync: (k, v) => storage.set(k, v),
  removeStorageSync: (k) => storage.delete(k),
  vibrateShort() {},
  showToast() {},
  showModal: (o) => o.success && o.success({ confirm: true }),
  navigateTo: (o) => navigations.push(o.url),
  redirectTo: (o) => navigations.push(o.url),
  switchTab: (o) => navigations.push(o.url),
};
const auth = {
  requireLogin: () => true,
  captureAuthSession: () => ({ userId: "u1", token: "tok1" }),
  isCurrentAuthSession: () => true,
};
let mockApi = {};

function loadPage(rel) {
  const filename = path.resolve("apps/miniprogram", rel);
  const baseReq = createRequire(filename);
  let def = null;
  vm.runInNewContext(fs.readFileSync(filename, "utf8"), {
    wx, console, Date, Promise, setTimeout, clearTimeout, Math, Number, String, Array, Object, Set, JSON, encodeURIComponent, decodeURIComponent,
    Page: (d) => { def = d; },
    require(name) {
      if (name.endsWith("/services/api")) return { createSafeHomeApi: () => mockApi };
      if (name.endsWith("/utils/authGuard")) return auth;
      if (name.endsWith("/utils/safetyState")) return { applyRiskAssessment() {} };
      if (name.endsWith("/utils/uiTheme")) return { getUiTheme: () => "journal", getUiThemeClass: () => "theme-journal", THEME_MINIMAL: "minimal" };
      if (name.endsWith("/utils/serviceConsent")) return { beginServiceEntry: (p, _a, _f, q) => { p.setData({ serviceReady: true }); return p.loadAfterConsent(q); }, finishServiceConsent() {} };
      if (name.endsWith("/utils/resilientForm")) return { createResilientForm: () => ({ restore: () => null, flush: () => ({ saveStatus: "已保存" }), schedule() {}, clear() {}, getSubmissionId: () => "sub-1" }) };
      if (name.endsWith("/utils/perfectionismFlow")) return { saveLatestThought() {} };
      return baseReq(name);
    },
  }, { filename });
  const page = { ...def, data: JSON.parse(JSON.stringify(def.data || {})) };
  page.setData = (p, cb) => { Object.assign(page.data, p); if (cb) cb(); };
  return page;
}

const settle = async () => { for (let i = 0; i < 30; i += 1) await Promise.resolve(); };

(async () => {
  // 1. diary-form: intensity=0 preserved + six-step 6th slot rewritePhrase -> raw_text + crisis intercept
  const createdDiaries = [];
  mockApi = {
    createDiary: async (payload) => { createdDiaries.push(payload); return { id: "d-1", risk_level: "low" }; },
  };
  const df = loadPage("pages/diary-form/index.js");
  df.onLoad({ mode: "six_step", intensity: "0" });
  assert.equal(df.data.entryMode, "six_step");
  assert.equal(df.data.parentIntensity, 0);
  assert.equal(df.data.parentIntensitySet, true);
  df.onTextInput({ currentTarget: { dataset: { key: "eventDescription" } }, detail: { value: "晚上八点半孩子写语文练笔发呆，我心里一紧差点又要催。" } });
  df.onTextInput({ currentTarget: { dataset: { key: "automaticThought" } }, detail: { value: "再磨蹭今晚又要十一点才睡。" } });
  df.onTextInput({ currentTarget: { dataset: { key: "behavior" } }, detail: { value: "嗓门提高了半度催了一遍。" } });
  df.onTextInput({ currentTarget: { dataset: { key: "rewritePhrase" } }, detail: { value: "我现在也有点急，咱们先喝口水再看这题。" } });
  await df.submitDiary();
  assert.equal(createdDiaries.length, 1);
  assert.equal(createdDiaries[0].parent_emotion_intensity, 0);
  assert.ok(createdDiaries[0].raw_text.includes("重来想换的一句：我现在也有点急，咱们先喝口水再看这题。"));
  df.resetForAnotherDiary();
  assert.equal(df.data.rewritePhrase, "");

  // High-risk text in rewritePhrase intercepted offline without creating diary
  df.setData({ parentIntensity: 8, parentIntensitySet: true, eventDescription: "今晚辅导作业绷不住了。", rewritePhrase: "真的撑不住了，今晚想跳楼结束生命" });
  await df.submitDiary();
  assert.equal(df.data.instantFeedbackMode, "crisis");
  assert.equal(createdDiaries.length, 1);

  // 2. diary-history: UTC local time, q/emotion/date_from params, 0-score display, inline edit thought+behavior
  const listCalls = [];
  const updateCalls = [];
  const sampleUtc = "2026-12-13T16:20:00Z";
  const localD = new Date(sampleUtc);
  const expClock = `${String(localD.getHours()).padStart(2, "0")}:${String(localD.getMinutes()).padStart(2, "0")}`;
  mockApi = {
    listDiaries: async (params) => {
      listCalls.push(params);
      return {
        items: [{
          id: "dh-1", scene: "作业拖延", event_description: "孩子磨蹭写作业",
          parent_emotion: "平静", parent_emotion_intensity: 0,
          automatic_thought: "先缓一缓", behavior: "深呼吸三秒",
          created_at: sampleUtc,
        }],
      };
    },
    updateDiary: async (id, payload) => {
      updateCalls.push({ id, payload });
      return {
        id, scene: payload.scene, event_description: payload.event_description,
        parent_emotion: "着急", parent_emotion_intensity: payload.parent_emotion_intensity,
        automatic_thought: payload.automatic_thought, behavior: payload.behavior,
        created_at: sampleUtc,
      };
    },
  };
  const dh = loadPage("pages/diary-history/index.js");
  dh.onLoad();
  await settle();
  assert.equal(dh.data.records[0].timeText, expClock);
  assert.equal(dh.data.records[0].rawIntensity, 0);
  assert.equal(dh.data.records[0].intensityText, "0 / 10 (平静)");

  dh.selectEmotionFilter({ currentTarget: { dataset: { emotion: "着急" } } });
  dh.selectPeriodFilter({ currentTarget: { dataset: { period: "30d" } } });
  dh.setData({ searchQuery: "作业" });
  dh.onSearchConfirm();
  await settle();
  const lastCall = listCalls.at(-1);
  assert.equal(lastCall.emotion, "着急");
  assert.equal(lastCall.q, "作业");
  assert.match(lastCall.date_from, /^\d{4}-\d{2}-\d{2}$/);

  dh.openEditSheet({ currentTarget: { dataset: { id: "dh-1" } } });
  assert.equal(dh.data.editThought, "先缓一缓");
  assert.equal(dh.data.editBehavior, "深呼吸三秒");
  dh.onEditThoughtInput({ detail: { value: "修改后的想法" } });
  dh.onEditBehaviorInput({ detail: { value: "修改后的做法" } });
  await dh.saveEdit();
  assert.equal(updateCalls.length, 1);
  assert.equal(updateCalls[0].payload.automatic_thought, "修改后的想法");
  assert.equal(updateCalls[0].payload.behavior, "修改后的做法");
  dh.onUnload();

  // 3. feedback-result: single matched workshopBridge + strict high-risk fuse
  const cases = [
    ["班群接龙比较成绩", "焦虑", "compare"],
    ["睡前熬夜回放", "疲惫", "bedtime"],
    ["伴侣家务分工", "委屈", "handoff"],
    ["吼完孩子很后悔", "生气", "repair"],
    ["作业催促拖延", "着急", "rule"],
    ["觉得自己不够好很自责", "自责", "referee"],
    ["手机沟通说重气话", "烦躁", "phrases"],
    ["普通散步", "平静", "up"],
  ];
  for (const [scene, emotion, expectedKey] of cases) {
    mockApi = {
      listCards: async () => ({ items: [] }),
      generateFeedback: async () => ({
        id: `fb-${expectedKey}`, risk_level: "low", supportive_feedback: "接住你。",
        emotion_overview: { primary_emotion: emotion, intensity_text: "5/10", scene },
        training_recommendation_rules: [],
      }),
    };
    const fb = loadPage("pages/feedback-result/index.js");
    fb.onLoad({ diary_id: `d-${expectedKey}` });
    await settle();
    assert.equal(fb.data.workshopBridge.key, expectedKey, `Scene ${scene} should map to ${expectedKey}`);
    navigations.length = 0;
    fb.openWorkshopBridge();
    assert.equal(navigations[0], `/subpackages/workshops/pages/workshop-hub/index?workshop=${expectedKey}`);
  }

  // High-risk fuse hides workshopBridge and blocks navigation
  mockApi.generateFeedback = async () => ({
    id: "fb-hi", risk_level: "high", supportive_feedback: "请先找现实支持。",
    emotion_overview: { primary_emotion: "绝望", intensity_text: "10/10", scene: "作业拖延" },
    training_recommendation_rules: [],
  });
  const fbHi = loadPage("pages/feedback-result/index.js");
  fbHi.onLoad({ diary_id: "d-hi" });
  await settle();
  assert.equal(fbHi.data.isHighRisk, true);
  assert.equal(fbHi.data.workshopBridge, null);
  navigations.length = 0;
  fbHi.openWorkshopBridge();
  assert.equal(navigations.length, 0);

  console.log("OK_DIARY_FEEDBACK");
})().catch((e) => { console.error(e); process.exit(1); });
"""
    assert "OK_DIARY_FEEDBACK" in _run_node(script)


def test_hot_topics_reply_guides_help_search_and_effective_phrases_node_vm():
    script = r"""
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { createRequire } = require("node:module");

const realPhrases = JSON.parse(fs.readFileSync(path.resolve("content/phrase_library.json"), "utf8"));
const storage = new Map();
const copied = [];
const wx = {
  getStorageSync: (k) => storage.get(k) ?? "",
  setStorageSync: (k, v) => storage.set(k, JSON.parse(JSON.stringify(v))),
  removeStorageSync: (k) => storage.delete(k),
  vibrateShort() {},
  showToast() {},
  setNavigationBarTitle() {},
  pageScrollTo() {},
  setClipboardData: (o) => { copied.push(o.data); if (o.success) o.success(); },
};
let currentUser = "alice";
const auth = {
  getAuthUser: () => ({ id: currentUser, role: "parent" }),
  isLoggedIn: () => true,
  captureAuthSession: () => ({ userId: currentUser, token: "tok-" + currentUser }),
  isCurrentAuthSession: (s) => s && s.userId === currentUser,
};

const pfFile = path.resolve("apps/miniprogram/utils/perfectionismFlow.js");
const pfMod = { exports: {} };
vm.runInNewContext(fs.readFileSync(pfFile, "utf8"), {
  module: pfMod, exports: pfMod.exports, wx, Date, require: () => auth,
}, { filename: pfFile });
const pf = pfMod.exports;

const mockApi = {
  getContentLibrary: async () => ({
    knowledge_cards: [
      { id: "K-01", scene: "作业拖延", title: "磨蹭正常吗", body: "孩子写作业拖延" },
      { id: "K-47", scene: "自评与路径", title: "误解：轻度硬扛重度自己练就行", body: "该求助时找专业才是真负责" },
      { id: "K-52", scene: "睡眠与支持", title: "快撑不住时怎么先补支持网？", body: "开口向人借力" },
      { id: "K-99", scene: "专业求助", title: "什么时候需要联系专业求助或 12356 热线", body: "持续失眠可寻求就医与心理咨询" },
    ],
    stories: [],
  }),
  getPhraseLibrary: async () => realPhrases,
  getPerfectionismState: async () => ({
    version: 2,
    state: {
      effective_phrases: [
        { id: "ep-cloud-1", scene: "作业拖延", text: "我们先一起看最顺手的一道题" },
      ],
    },
  }),
  savePerfectionismState: async (state, v) => ({ state, version: v + 1 }),
  buildPosterImageUrl: () => "",
};

const pageFile = path.resolve("apps/miniprogram/pages/hot-topics/index.js");
const baseReq = createRequire(pageFile);
let def = null;
vm.runInNewContext(fs.readFileSync(pageFile, "utf8"), {
  wx, console, Date, Promise, setTimeout, clearTimeout, Math, Number, String, Array, Object, Set, Map, JSON,
  Page: (d) => { def = d; },
  require(name) {
    if (name.endsWith("/services/api")) return { createSafeHomeApi: () => mockApi };
    if (name.endsWith("/utils/authGuard")) return auth;
    if (name.endsWith("/utils/perfectionismFlow")) return pf;
    if (name.endsWith("/utils/uiTheme")) return { getUiThemeClass: () => "theme-journal" };
    if (name.endsWith("/utils/companionGuides")) return { createGentleSpeaker: () => ({ stop() {}, play() {} }), getPageGuide: () => ({}) };
    return baseReq(name);
  },
}, { filename: pageFile });
const page = { ...def, data: JSON.parse(JSON.stringify(def.data)) };
page.setData = (p, cb) => { Object.assign(page.data, p); if (cb) cb(); };

const settle = async () => { for (let i = 0; i < 40; i += 1) await Promise.resolve(); };

(async () => {
  page.onLoad({ tab: "cards" });
  await settle();

  // 1. 专业求助 cluster tab + keyword search
  assert.ok(page.data.clusterTabs.some((t) => t.id === "help" && t.label === "专业求助"));
  page.selectClusterFilter({ currentTarget: { dataset: { clusterId: "help" } } });
  const helpIds = page.data.visibleCards.map((c) => c.id);
  assert.ok(helpIds.includes("K-47") && helpIds.includes("K-52") && helpIds.includes("K-99"));
  assert.equal(helpIds.includes("K-01"), false);

  page.selectClusterFilter({ currentTarget: { dataset: { clusterId: "all" } } });
  page.onCardSearchInput({ detail: { value: "专业求助" } });
  assert.ok(page.data.visibleCards.some((c) => c.id === "K-47"));
  assert.ok(page.data.visibleCards.some((c) => c.id === "K-99"));
  assert.equal(page.data.visibleCards.some((c) => c.id === "K-01"), false);

  // 2. Per-scene reply_guides (15 total across library, hidden on 0-guide scenes)
  page.switchTab({ currentTarget: { dataset: { tab: "phrases" } } });
  let totalGuides = 0;
  for (const sc of page.data.phraseScenes) {
    page.applyPhraseScene(sc);
    totalGuides += page.data.sceneReplyGuides.length;
  }
  assert.equal(totalGuides, 15, "All 15 real reply_guides must be reachable across scenes");

  page.applyPhraseScene("周日返校");
  assert.equal(page.data.sceneReplyGuides.length, 0);
  page.applyPhraseScene("伴侣温差");
  assert.equal(page.data.sceneReplyGuides.length, 0);
  page.applyPhraseScene("作业拖延");
  assert.equal(page.data.sceneReplyGuides.length, 2);
  page.copyPhrase({ currentTarget: { dataset: { text: page.data.sceneReplyGuides[0].reply } } });
  assert.equal(copied.at(-1), page.data.sceneReplyGuides[0].reply);

  // 3. effective_phrases cloud reflow + account isolation
  assert.ok(page.data.effectivePhrases.some((e) => e.text === "我们先一起看最顺手的一道题"));
  assert.ok(page.data.visibleEffectivePhrases.some((e) => e.text === "我们先一起看最顺手的一道题"));
  currentUser = "bob";
  mockApi.getPerfectionismState = async () => ({ version: 0, state: {} });
  page.onShow();
  assert.equal(page.data.effectivePhrases.length, 0);
  assert.equal(page.data.visibleEffectivePhrases.length, 0);
  page.onUnload();
  console.log("OK_HOT_TOPICS");
})().catch((e) => { console.error(e); process.exit(1); });
"""
    assert "OK_HOT_TOPICS" in _run_node(script)


def test_assessment_result_astra_w18c_w09b_and_clean_titles_node_vm():
    script = r"""
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { createRequire } = require("node:module");

const navigations = [];
const toasts = [];
const storage = new Map();
const canvasOps = [];

function makeMockCtx() {
  canvasOps.length = 0;
  return {
    strokeStyle: "", fillStyle: "", lineWidth: 1, font: "", textAlign: "", textBaseline: "", lineJoin: "", lineCap: "",
    setTransform() {},
    clearRect() {},
    createLinearGradient: () => ({ addColorStop() {} }),
    beginPath() { canvasOps.push(["beginPath"]); },
    moveTo(x, y) { canvasOps.push(["moveTo", Math.round(x), Math.round(y)]); },
    lineTo(x, y) { canvasOps.push(["lineTo", Math.round(x), Math.round(y)]); },
    closePath() { canvasOps.push(["closePath"]); },
    fill() { canvasOps.push(["fill"]); },
    stroke() { canvasOps.push(["stroke", this.strokeStyle]); },
    arc(x, y, r) { canvasOps.push(["arc", Math.round(x), Math.round(y), r]); },
    fillText() {},
    setLineDash() {},
  };
}

const wx = {
  getStorageSync: (k) => storage.get(k) ?? "",
  setStorageSync: (k, v) => storage.set(k, v),
  removeStorageSync: (k) => storage.delete(k),
  getWindowInfo: () => ({ pixelRatio: 2 }),
  vibrateShort() {},
  showToast: (o) => toasts.push(o),
  navigateTo: (o) => navigations.push(o.url),
  redirectTo: (o) => navigations.push(o.url),
  switchTab: (o) => navigations.push(o.url),
  createSelectorQuery: () => ({
    in() { return this; },
    select(sel) { this._sel = sel; return this; },
    fields() { return this; },
    exec(cb) {
      if (this._sel === "#historyTrendCanvas") {
        cb([{ width: 310, height: 140, node: { width: 0, height: 0, getContext: () => makeMockCtx() } }]);
      } else {
        cb([]);
      }
    },
  }),
};
const auth = {
  captureAuthSession: () => ({ userId: "u1", token: "t1" }),
  isCurrentAuthSession: () => true,
};
let mockApi = {};

function loadResultPage() {
  const filename = path.resolve("apps/miniprogram/pages/assessment-result/index.js");
  const baseReq = createRequire(filename);
  let def = null;
  vm.runInNewContext(fs.readFileSync(filename, "utf8"), {
    wx, console, Date, Promise, Math, Number, String, Array, Object, JSON, encodeURIComponent, decodeURIComponent,
    Page: (d) => { def = d; },
    require(name) {
      if (name.endsWith("/services/api")) return { createSafeHomeApi: () => mockApi };
      if (name.endsWith("/utils/authGuard")) return auth;
      if (name.endsWith("/utils/safetyState")) return { applyRiskAssessment() {} };
      if (name.endsWith("/utils/uiTheme")) return { getUiThemeClass: () => "theme-journal" };
      if (name.endsWith("/utils/companionGuides")) return { fetchScaleExplainer: async () => null };
      if (name.endsWith("/utils/emotion-insights-view")) return { buildEmotionInsightsView: () => null };
      if (name.endsWith("/utils/assessment-dimension-visualization")) return { buildDimensionVisualization: () => ({ dimensions: [], composites: [] }) };
      return baseReq(name);
    },
  }, { filename });
  const page = { ...def, data: JSON.parse(JSON.stringify(def.data)) };
  page.setData = (p, cb) => { Object.assign(page.data, p); if (cb) cb(); };
  return page;
}

const settle = async () => { for (let i = 0; i < 35; i += 1) await Promise.resolve(); };
const genericWs = {
  id: "ws-1",
  title: "父母养育观察",
  questions: [{ id: "q1" }],
  training_recommendation_rules: [{
    rule_id: "generic-fallback",
    trigger_condition: {},
    recommended_card_ids: ["card_generic"],
    reason: "通用默认推荐",
    today_suggestion: "做一张通用卡",
  }],
};
const cardsCatalog = {
  items: [
    { id: "card_generic", title: "K-01 CL-01 通用卡标题", user_facing_title: "三秒暂停呼吸" },
    { id: "card_real", title: "K-53 CL-07 给耳边的裁判拧低音量", purpose: "L1 降低自责音量" },
  ],
};

(async () => {
  // 1. Astra W18c: v1(2 comparable pts) + v2(1 incompatible pt, latest_delta: null)
  const utcStamp = "2026-12-13T16:30:00Z";
  const localD = new Date(utcStamp);
  const expHM = `${String(localD.getHours()).padStart(2, "0")}:${String(localD.getMinutes()).padStart(2, "0")}`;
  mockApi = {
    listCards: async () => cardsCatalog,
    getAssessment: async () => genericWs,
    getAssessmentExploratoryAnalysis: async () => null,
    getAssessmentProfilePosition: async () => null,
    getAssessmentResultsHistory: async () => ({
      worksheet_id: "ws-1",
      count: 3,
      comparable_pairs: 1,
      latest_delta: null,
      points: [
        { id: "r1", created_at: "2026-12-01T08:00:00Z", total_score: 20, comparable_to_previous: false, dimensions: [{ key: "d1", label: "情绪耗竭", score: 20 }] },
        { id: "r2", created_at: "2026-12-08T08:00:00Z", total_score: 24, comparable_to_previous: true, dimensions: [{ key: "d1", label: "情绪耗竭", score: 24 }] },
        { id: "r3", created_at: utcStamp, total_score: 5, comparable_to_previous: false, dimensions: [{ key: "d1", label: "情绪耗竭", score: 5 }] },
      ],
    }),
    getAssessmentResult: async () => ({
      id: "r3",
      worksheet_id: "ws-1",
      worksheet_title: "父母养育观察",
      created_at: utcStamp,
      scores_json: JSON.stringify({ dimensions: [{ key: "d1", label: "情绪耗竭", score: 5 }], risk: { risk_level: "low" } }),
      content_snapshot: {
        recommendation: {
          rules: [{
            rule_id: "matched-1",
            recommended_card_ids: ["card_real"],
            reason: "K-53 对应练习",
            today_suggestion: "CL-07 先停三秒",
          }],
        },
      },
    }),
  };

  const p1 = loadResultPage();
  p1.onLoad({ id: "r3", worksheet_id: "ws-1" });
  await settle();
  assert.ok(p1.data.resultMetaText.includes(expHM), `Expected local time ${expHM} in ${p1.data.resultMetaText}`);
  assert.equal(p1.data.historyCompare.deltaBadge, "跨版本并列参考");
  assert.equal(p1.data.historyCompare.hasLatestDelta, false);
  assert.ok(p1.data.historyCompare.latestIncomparableNote.includes("版本不同"));
  assert.equal(p1.data.historyCompare.dimensionDeltas[0].deltaText, "跨版本不直接比较");
  assert.notEqual(p1.data.historyCompare.dimensionDeltas[0].deltaText, "首次记录");

  // Verify canvas chart did NOT draw a lineTo to the 3rd incompatible point (x=294)
  const strokeSegs = [];
  let curMove = null;
  for (const op of canvasOps) {
    if (op[0] === "moveTo") curMove = op;
    if (op[0] === "stroke" && op[1] === "#23666E") strokeSegs.push(curMove);
  }
  assert.equal(strokeSegs.length, 1, "Only the 1 comparable segment (r1->r2) should be stroked");

  // Clean Chinese card title with zero K-xx / CL-xx / L1 leaks
  assert.equal(p1.data.trainingRecommendation.recommendedCards[0].title, "给耳边的裁判拧低音量");
  assert.ok(!/K-\d+|CL-0\d|L[0-3]/.test(JSON.stringify(p1.data.trainingRecommendation)));

  // 1b. Two separate comparable segments (v1: r1->r2, v2: r3->r4) call moveTo for BOTH segments without bridging r2->r3
  mockApi.getAssessmentResultsHistory = async () => ({
    worksheet_id: "ws-1",
    count: 4,
    comparable_pairs: 2,
    latest_delta: { total_delta: 1, dimension_deltas: { d1: 1 } },
    points: [
      { id: "r1", created_at: "2026-12-01T08:00:00Z", total_score: 20, comparable_to_previous: false, dimensions: [{ key: "d1", label: "情绪耗竭", score: 20 }] },
      { id: "r2", created_at: "2026-12-05T08:00:00Z", total_score: 24, comparable_to_previous: true, dimensions: [{ key: "d1", label: "情绪耗竭", score: 24 }] },
      { id: "r3", created_at: "2026-12-10T08:00:00Z", total_score: 4, comparable_to_previous: false, dimensions: [{ key: "d1", label: "情绪耗竭", score: 4 }] },
      { id: "r4", created_at: "2026-12-13T08:00:00Z", total_score: 5, comparable_to_previous: true, dimensions: [{ key: "d1", label: "情绪耗竭", score: 5 }] },
    ],
  });
  const pSeg = loadResultPage();
  pSeg.onLoad({ id: "r4", worksheet_id: "ws-1" });
  await settle();
  const primaryStrokes = [];
  let segPath = [];
  for (const op of canvasOps) {
    if (op[0] === "beginPath") segPath = [];
    if (op[0] === "moveTo" || op[0] === "lineTo") segPath.push(op);
    if (op[0] === "stroke" && op[1] === "#23666E") primaryStrokes.push(segPath.slice());
  }
  assert.equal(primaryStrokes.length, 2, "Two separate comparable segments must be drawn with independent moveTo");
  assert.equal(primaryStrokes[0].length, 2, "Segment 1 has 2 points (r1 -> r2)");
  assert.equal(primaryStrokes[1].length, 2, "Segment 2 has 2 points (r3 -> r4)");
  assert.equal(primaryStrokes[1][0][0], "moveTo", "Second segment starts with fresh moveTo");

  // 2. Astra W09b: empty/blocked/suppressed snapshot recommendation NEVER falls back to worksheet generic rules
  const w09bCases = [
    { name: "empty_rules", result: { id: "b1", worksheet_id: "ws-1", scores_json: "{}", content_snapshot: { recommendation: { rules: [], card_ids: [] } } } },
    { name: "allowed_false", result: { id: "b2", worksheet_id: "ws-1", scores_json: "{}", content_snapshot: { recommendation: { allowed: false, rules: [{ recommended_card_ids: ["card_generic"] }] } } } },
    { name: "risk_disallow", result: { id: "b3", worksheet_id: "ws-1", scores_json: JSON.stringify({ risk: { risk_level: "medium", allow_recommended_training_cards: false } }) } },
    { name: "projected_empty", result: { id: "b4", worksheet_id: "ws-1", scores_json: "{}", training_recommendation_rules: [], recommended_card_ids: [], snapshot_projection_notice: "仅显示当前可用" } },
  ];
  for (const c of w09bCases) {
    mockApi.getAssessmentResult = async () => c.result;
    const pb = loadResultPage();
    pb.onLoad({ id: c.result.id, worksheet_id: "ws-1" });
    await settle();
    assert.equal(pb.data.trainingRecommendation, null, `W09b failed for ${c.name}: leaked generic recommendation`);
    assert.equal(pb.data.recommendationBlocked, true, `W09b must flag recommendationBlocked for ${c.name}`);
    navigations.length = 0;
    toasts.length = 0;
    pb.openRecommendedCards();
    assert.equal(navigations.length, 0, `W09b must block openRecommendedCards navigation for ${c.name}`);
    assert.ok(toasts.length >= 1);
  }
  console.log("OK_ASSESSMENT_RESULT");
})().catch((e) => { console.error(e); process.exit(1); });
"""
    assert "OK_ASSESSMENT_RESULT" in _run_node(script)


def test_p16_07a_static_guardrails_lf_only_and_main_package_budget():
    # 1. Pure LF on every whitelisted miniprogram file + this test file
    for rel in WHITELIST_MP_FILES:
        raw = (MINIPROGRAM / rel).read_bytes()
        assert b"\r" not in raw, f"CRLF found in {rel}"
    assert b"\r" not in Path(__file__).read_bytes(), "CRLF found in test_p16_07a_main_foundations.py"

    # 2. Visual token guardrails on all whitelisted .wxss files
    hex_re = re.compile(r"#[0-9a-fA-F]{3,8}\b")
    grad_re = re.compile(r"(?:linear|radial)-gradient\s*\(", re.I)
    small_font_re = re.compile(r"font-size\s*:\s*([01]?\d|2[0-5])\s*rpx", re.I)
    heavy_weight_re = re.compile(r"font-weight\s*:\s*(700|800|900|bold)\b", re.I)
    for rel in WHITELIST_MP_FILES:
        if not rel.endswith(".wxss"):
            continue
        clean = re.sub(r"/\*[\s\S]*?\*/", "", (MINIPROGRAM / rel).read_text(encoding="utf-8"))
        assert not hex_re.search(clean), f"Raw hex color in {rel}"
        assert not grad_re.search(clean), f"Gradient in {rel}"
        assert not small_font_re.search(clean), f"Small font (<26rpx) in {rel}"
        assert not heavy_weight_re.search(clean), f"Heavy font weight in {rel}"

    # 3. Zero middle-dot in WXML / JS user copy across all 6 pages + p3-thermometer
    for rel in WHITELIST_MP_FILES:
        if rel in {"services/api.js", "utils/chart.js"} or rel.endswith(".wxss"):
            continue
        txt = (MINIPROGRAM / rel).read_text(encoding="utf-8")
        stripped = re.sub(r"<!--[\s\S]*?-->", "", txt)
        stripped = re.sub(r"/\*[\s\S]*?\*/", "", stripped)
        stripped = re.sub(r"(^|[^:])//.*$", r"\1", stripped, flags=re.M)
        assert "·" not in stripped, f"Middle-dot found in {rel}"

    # 4. Non-real-time supervision wording present on thermometer & feedback-result
    assert "非实时值班" in (MINIPROGRAM / "pages/thermometer/index.wxml").read_text(encoding="utf-8")
    assert "非实时值班" in (MINIPROGRAM / "pages/feedback-result/index.wxml").read_text(encoding="utf-8")

    # 5. Main package byte budget strictly <= 1,450,000 B (and <= 1,449,000 B target)
    app_json = json.loads((MINIPROGRAM / "app.json").read_text(encoding="utf-8"))
    sub_roots = [pkg["root"].strip("/") + "/" for pkg in app_json.get("subpackages", [])]
    main_bytes = sum(
        p.stat().st_size
        for p in MINIPROGRAM.rglob("*")
        if p.is_file() and not any(p.relative_to(MINIPROGRAM).as_posix().startswith(r) for r in sub_roots)
    )
    assert main_bytes <= 1_450_000, f"Main package {main_bytes} B exceeds 1,450,000 B lock"
    assert main_bytes <= 1_449_000, f"Main package {main_bytes} B exceeds 1,449,000 B safety margin"
