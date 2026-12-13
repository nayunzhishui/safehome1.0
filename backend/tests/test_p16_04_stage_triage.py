# Author: Antigravity | Date: 2026-12-13 | Tool created by Antigravity
"""Stage 16 P16-04 tests: stage-adaptive triage on pages/home, micro-action-card workshop handoff,
pages/training stage switcher, scoped customScenes/childStage, and all P0/P1 safety & idempotency guards.
"""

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


def test_perfectionism_flow_custom_scenes_child_stage_isolation_and_workshop_urls():
    script = r"""
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const storage = new Map();
const wx = {
  getStorageSync: (k) => (storage.has(k) ? storage.get(k) : ""),
  setStorageSync: (k, v) => storage.set(k, JSON.parse(JSON.stringify(v))),
  removeStorageSync: (k) => storage.delete(k),
};
let currentUser = null;
const auth = {
  isLoggedIn: () => Boolean(currentUser),
  getAuthUser: () => currentUser,
  captureAuthSession: () => ({ userId: currentUser ? currentUser.id : "", token: currentUser ? `tok-${currentUser.id}` : "" }),
  isCurrentAuthSession: (s) => Boolean(s && s.userId === (currentUser ? currentUser.id : "")),
};

const pfFile = path.resolve("apps/miniprogram/utils/perfectionismFlow.js");
const pfMod = { exports: {} };
vm.runInNewContext(fs.readFileSync(pfFile, "utf8"), {
  module: pfMod, exports: pfMod.exports, wx, Date, require: () => auth,
}, { filename: pfFile });
const pf = pfMod.exports;

// 1. P0-3 Account isolation on childStage (guest legacy read fallback, signed-in strict isolation)
storage.set(pf.STORAGE_KEYS.childStage, "preschool");
assert.equal(pf.loadChildStage(), "preschool");
currentUser = { id: "alice", role: "parent" };
assert.equal(pf.loadChildStage(), "all");
pf.saveChildStage("primary");
assert.equal(pf.loadChildStage(), "primary");
assert.equal(storage.get(`${pf.STORAGE_KEYS.childStage}:user:alice`), "primary");
currentUser = { id: "bob", role: "parent" };
assert.equal(pf.loadChildStage(), "all");
pf.saveChildStage("teen");
assert.equal(pf.loadChildStage(), "teen");
currentUser = { id: "alice", role: "parent" };
assert.equal(pf.loadChildStage(), "primary");
currentUser = null;
assert.equal(pf.loadChildStage(), "preschool");
pf.saveChildStage("primary");
assert.equal(storage.get(`${pf.STORAGE_KEYS.childStage}:guest`), "primary");
assert.equal(pf.loadChildStage(), "primary");

// 2. customScenes normalization, internal code rejection, dedupe, max 12, account isolation
currentUser = { id: "alice", role: "parent" };
assert.equal(pf.loadCustomScenes().length, 0);
for (const bad of ["", "   ", "CL-01", "作业 cl-07 催不动", "K-53 卡片", "试试 k-01 吧"]) {
  assert.equal(pf.saveCustomScene({ label: bad, cluster_id: "CL-01" }), null, `Expected reject for ${bad}`);
}
assert.equal(pf.loadCustomScenes().length, 0);

const s1 = pf.saveCustomScene({ label: "  钢琴   陪练总走神  ", cluster_id: "CL-01" });
assert.equal(s1.length, 1);
assert.equal(s1[0].label, "钢琴 陪练总走神");
assert.equal(s1[0].cluster_id, "CL-01");
assert.ok(s1[0].id);

const sInvalidCluster = pf.saveCustomScene({ label: "长" + "字".repeat(48), cluster_id: "BAD" });
assert.equal(sInvalidCluster[0].label.length, 40);
assert.equal(sInvalidCluster[0].cluster_id, "CL-07");

// Case-insensitive dedupe puts newest first
pf.saveCustomScene({ label: "English Reading 打卡", cluster_id: "CL-05" });
const deduped = pf.saveCustomScene({ label: "english reading 打卡", cluster_id: "CL-01" });
assert.equal(deduped.filter((x) => x.label.toLowerCase() === "english reading 打卡").length, 1);
assert.equal(deduped[0].label, "english reading 打卡");
assert.equal(deduped[0].cluster_id, "CL-01");

// Max 12 items
for (let i = 0; i < 15; i += 1) {
  pf.saveCustomScene({ label: `自定义场景第${i}条`, cluster_id: "CL-06" });
}
const capped = pf.loadCustomScenes();
assert.equal(capped.length, 12);
assert.equal(capped[0].label, "自定义场景第14条");
assert.equal(capped[11].label, "自定义场景第3条");

// Account isolation for customScenes
currentUser = { id: "bob", role: "parent" };
assert.equal(pf.loadCustomScenes().length, 0);
pf.saveCustomScene({ label: "乙用户的画面", cluster_id: "CL-02" });
assert.equal(pf.loadCustomScenes().length, 1);
currentUser = { id: "alice", role: "parent" };
assert.equal(pf.loadCustomScenes().length, 12);
assert.equal(pf.loadCustomScenes().some((x) => x.label === "乙用户的画面"), false);

// replaceCustomScenes sanitizes invalid entries
const replaced = pf.replaceCustomScenes([
  { label: "CL-03 不合法", cluster_id: "CL-03" },
  { label: "周末出游收拾", cluster_id: "CL-02" },
  "周末出游收拾",
  "K-12 不合法",
]);
assert.equal(replaced.length, 1);
assert.equal(replaced[0].label, "周末出游收拾");
assert.equal(replaced[0].cluster_id, "CL-02");

// 3. P1-5 resolveTriageWorkshopUrl mapping
assert.equal(
  pf.resolveTriageWorkshopUrl({ workshop: "prevention", sub_mode: "comparison", label: "班群比较60秒断链" }, "primary"),
  "/subpackages/workshops/pages/workshop-hub/index?workshop=compare&stage=primary",
);
assert.equal(
  pf.resolveTriageWorkshopUrl({ workshop: "prevention", sub_mode: "handoff", label: "低风险放手分工约" }, "preschool"),
  "/subpackages/workshops/pages/workshop-hub/index?workshop=handoff&stage=preschool",
);
assert.equal(
  pf.resolveTriageWorkshopUrl({ workshop: "rule", sub_mode: "error", label: "失误三层拿掉羞耻" }, "teen"),
  "/subpackages/workshops/pages/workshop-hub/index?workshop=error_layers&stage=teen",
);
assert.equal(
  pf.resolveTriageWorkshopUrl({ workshop: "up", sub_mode: "grounding", label: "先稳身体再处理" }, ""),
  "/subpackages/workshops/pages/workshop-hub/index?workshop=up&stage=all",
);
assert.equal(
  pf.resolveTriageWorkshopUrl({ workshop: "referee", sub_mode: "volume", label: "给育儿裁判拧低音量" }, "all"),
  "/subpackages/workshops/pages/workshop-hub/index?workshop=referee&stage=all",
);
assert.equal(pf.resolveTriageWorkshopUrl(null, "all"), "");
assert.equal(pf.resolveTriageWorkshopUrl({ workshop: "unknown_ws" }, "all"), "");

console.log("CUSTOM_SCENES_JSON:" + JSON.stringify(capped));
console.log("OK_PF");
"""
    out = _run_node(script)
    assert "OK_PF" in out
    scenes_line = next(line for line in out.splitlines() if line.startswith("CUSTOM_SCENES_JSON:"))
    scenes = json.loads(scenes_line.split("CUSTOM_SCENES_JSON:", 1)[1])
    from routes.perfectionism import _valid_custom_scenes
    assert _valid_custom_scenes(scenes) is True


def test_home_runtime_stage_triage_risk_privacy_idempotency_and_swaps_node_vm():
    script = r"""
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { createRequire } = require("node:module");

const storage = new Map();
const timers = new Map();
let timerId = 0;
const navigations = [];
const toasts = [];
const trackedEvents = [];
const thermometerPayloads = [];
const diaryPayloads = [];
const checkinPayloads = [];
const resonanceCalls = [];
const savedPerfStates = [];
let consentRecords = [{ consent_type: "service_data", agreed: true, event_version: 1 }];
let remotePerfState = {
  version: 2,
  state: {
    value_weights: { "养育与陪伴": 60, "身体与休息": 40 },
    judge_scales: { volume: 3 },
    imperfection_list: [{ id: "imp-1", title: "已有实验" }],
    repair_records: [{ id: "rep-1", full_phrase: "已有修复" }],
    self_check_grid: { "1": true },
    workshop_mastery: { referee: { l1: 2, l2: 1, l3: 0, count: 3 } },
  },
};

const wx = {
  getStorageSync: (k) => (storage.has(k) ? storage.get(k) : ""),
  setStorageSync: (k, v) => storage.set(k, JSON.parse(JSON.stringify(v))),
  removeStorageSync: (k) => storage.delete(k),
  showToast: (o) => toasts.push(o),
  navigateTo: (o) => navigations.push(o.url),
  redirectTo: (o) => navigations.push(o.url),
};
const auth = {
  getAuthUser: () => storage.get("auth_user") || null,
  isLoggedIn: () => Boolean(storage.get("auth_token")),
  captureAuthSession: () => ({ userId: String((storage.get("auth_user") || {}).id || ""), token: storage.get("auth_token") || "" }),
  isCurrentAuthSession: (s) => Boolean(s) && s.userId === String((storage.get("auth_user") || {}).id || "") && s.token === (storage.get("auth_token") || ""),
};
function login(id) { storage.set("auth_token", `tok-${id}`); storage.set("auth_user", { id, role: "parent" }); }
function logout() { storage.delete("auth_token"); storage.delete("auth_user"); }

let engineState = {};
const safety = {
  applyRiskAssessment(ra) { if (ra && ra.safety_state) engineState = JSON.parse(JSON.stringify(ra.safety_state)); },
  getEngineState: () => JSON.parse(JSON.stringify(engineState)),
  resumeNormalPractice() { engineState = {}; return true; },
  isCommerceSuppressed: () => false,
};

const api = {
  getHomeBootstrap: async () => ({ pattern_progress: { record_count: 1 } }),
  getCardDetail: async (id) => ({ id, title: `卡-${id}`, steps: ["第一步", "第二步", "第三步"] }),
  trackProductEvent: async (name, props) => { trackedEvents.push({ name, props }); return {}; },
  createEmotionThermometer: async (p) => { thermometerPayloads.push(p); return {}; },
  createDiary: async (p) => { diaryPayloads.push(p); return {}; },
  createCheckin: async (p) => { checkinPayloads.push(p); return {}; },
  postPeerResonance: async (cid) => { resonanceCalls.push(cid); return {}; },
  listConsentRecords: async () => ({ items: consentRecords }),
  getPerfectionismState: async () => JSON.parse(JSON.stringify(remotePerfState)),
  savePerfectionismState: async (state, expectedVersion) => {
    savedPerfStates.push({ state: JSON.parse(JSON.stringify(state)), expectedVersion });
    remotePerfState = { version: (expectedVersion || 0) + 1, state: JSON.parse(JSON.stringify(state)) };
    return JSON.parse(JSON.stringify(remotePerfState));
  },
};

const pfPath = path.resolve("apps/miniprogram/utils/perfectionismFlow.js");
const pfMod = { exports: {} };
vm.runInNewContext(fs.readFileSync(pfPath, "utf8"), {
  module: pfMod, exports: pfMod.exports, wx, Date, require: () => auth,
}, { filename: pfPath });
const pf = pfMod.exports;

function loadHome() {
  const filename = path.resolve("apps/miniprogram/pages/home/index.js");
  const nativeRequire = createRequire(filename);
  let def;
  const ctx = {
    wx, console, Date, Promise,
    setTimeout: (cb) => { const id = ++timerId; timers.set(id, cb); return id; },
    clearTimeout: (id) => timers.delete(id),
    Page: (v) => { def = v; },
    require(name) {
      if (name.endsWith("/services/api")) return { createSafeHomeApi: () => api };
      if (name.endsWith("/utils/authGuard")) return auth;
      if (name.endsWith("/utils/perfectionismFlow")) return pf;
      if (name.endsWith("/utils/safetyState")) return safety;
      if (name.endsWith("/utils/greeting")) return { buildGreeting: () => ({ greeting: "晚上好", dateText: "12月13日" }) };
      if (name.endsWith("/utils/nav-metrics")) return { navMetrics: () => ({ navBottom: 88, statusBar: 44 }) };
      return nativeRequire(name);
    },
  };
  vm.runInNewContext(fs.readFileSync(filename, "utf8"), ctx, { filename });
  const page = { ...def, data: JSON.parse(JSON.stringify(def.data || {})) };
  page.setData = (values, cb) => { Object.assign(page.data, values); if (cb) cb(); };
  return page;
}
const settle = async () => { for (let i = 0; i < 40; i += 1) await Promise.resolve(); };
const flushTimers = () => { for (const [id, fn] of [...timers]) { timers.delete(id); fn(); } };

(async () => {
  const page = loadHome();
  page.onLoad();

  // 1. 4-stage switching updates 7 cluster labels & strictly filters expanded_scenes (16 / 12 / 15 / 9)
  assert.equal(page.data.expandedScenes.length, 16);
  assert.equal(page.data.clusters.find((c) => c.id === "CL-01").label, "作业考分催不动");

  page.selectStage({ currentTarget: { dataset: { stage: "preschool" } } });
  assert.equal(page.data.expandedScenes.length, 12);
  assert.equal(page.data.clusters.find((c) => c.id === "CL-01").label, "吃饭穿衣绘本磨蹭");

  page.selectStage({ currentTarget: { dataset: { stage: "primary" } } });
  assert.equal(page.data.expandedScenes.length, 15);
  assert.equal(page.data.clusters.find((c) => c.id === "CL-01").label, "作业考分催不动");

  page.selectStage({ currentTarget: { dataset: { stage: "teen" } } });
  assert.equal(page.data.expandedScenes.length, 9);
  assert.equal(page.data.clusters.find((c) => c.id === "CL-01").label, "成绩排名启动卡壳");

  page.selectStage({ currentTarget: { dataset: { stage: "all" } } });
  assert.equal(page.data.expandedScenes.length, 16);

  // 2. P1-3: Server empty triage_clusters is NOT overridden by offline 16 scenes
  const disabledPage = loadHome();
  disabledPage.onLoad();
  assert.equal(disabledPage.data.expandedScenes.length, 16);
  disabledPage.applyBootstrap({
    triage_clusters: { enabled_for_production: false, scene_clusters: [], expanded_scenes: [] },
    pattern_progress: { record_count: 0 },
  });
  assert.equal(disabledPage.data.clusters.length, 0);
  assert.equal(disabledPage.data.expandedScenes.length, 0);

  const emptyExpPage = loadHome();
  emptyExpPage.onLoad();
  emptyExpPage.applyBootstrap({
    triage_clusters: { enabled_for_production: true, scene_clusters: disabledPage._clusters, expanded_scenes: [] },
    pattern_progress: { record_count: 0 },
  });
  assert.equal(emptyExpPage.data.expandedScenes.length, 0);

  // 3. P1-2: Expanded scene es_03 / es_06 / es_11 / es_12 / es_13 / es_14 swap to a DIFFERENT card & keep label
  for (const [expId, temp] of [["es_03", 2], ["es_06", 5], ["es_11", 5], ["es_12", 5], ["es_13", 5], ["es_14", 2]]) {
    page.selectStage({ currentTarget: { dataset: { stage: "primary" } } });
    page.selectStage({ currentTarget: { dataset: { stage: "all" } } });
    page.selectExpandedScene({ currentTarget: { dataset: { id: expId } } });
    const expLabel = page.data.selectedClusterLabel;
    page.onTempCommit({ detail: { value: temp } });
    await settle();
    assert.equal(page.data.selectedClusterLabel, expLabel, `showCard must preserve expanded label for ${expId}`);
    const firstCardId = page.data.card.id;
    assert.ok(page.data.card.swapLabel, `swapLabel expected for ${expId}`);
    page.onCardSwap();
    await settle();
    assert.notEqual(page.data.card.id, firstCardId, `${expId} must swap to a DIFFERENT card`);
  }

  // 4. 0-7 shows valid workshopLink with stage, while 8-10 / grounding hides workshopLink completely
  page.selectStage({ currentTarget: { dataset: { stage: "primary" } } });
  page.selectCluster({ currentTarget: { dataset: { id: "CL-05" } } });
  assert.equal(page.data.subScenes.length, 3);
  page.onTempCommit({ detail: { value: 5 } });
  await settle();
  assert.equal(page.data.grounding, false);
  assert.ok(page.data.workshopLink && page.data.workshopLink.url === "/subpackages/workshops/pages/workshop-hub/index?workshop=compare&stage=primary");
  navigations.length = 0;
  page.onOpenWorkshop({ detail: page.data.workshopLink });
  assert.equal(navigations.at(-1), "/subpackages/workshops/pages/workshop-hub/index?workshop=compare&stage=primary");

  page.onTempCommit({ detail: { value: 9 } });
  await settle();
  assert.equal(page.data.grounding, true);
  assert.equal(page.data.workshopLink, null);
  navigations.length = 0;
  page.onOpenWorkshop({ detail: { url: "/subpackages/workshops/pages/workshop-hub/index?workshop=compare&stage=primary" } });
  assert.equal(navigations.length, 0);

  // 5. P0-1: Custom scene high-risk text at low temp (3) -> redirects emergency, NOT saved, NO normal card/workshop
  engineState = {};
  page.selectStage({ currentTarget: { dataset: { stage: "all" } } });
  page.selectCluster({ currentTarget: { dataset: { id: "CL-01" } } });
  page.onTempChange({ detail: { value: 3 } });
  navigations.length = 0;
  savedPerfStates.length = 0;
  page.onCustomSceneInput({ detail: { value: "熬不下去了今晚想跳楼结束生命" } });
  page.onUseCustomScene();
  await settle();
  assert.ok(navigations.some((u) => u.startsWith("/pages/emergency-guide/index")), "High-risk custom text must redirect to emergency");
  assert.equal(pf.loadCustomScenes().length, 0, "High-risk custom text must NOT be saved");
  assert.equal(page.data.card, null);
  assert.equal(page.data.workshopLink, null);
  assert.equal(savedPerfStates.length, 0);

  // Colloquial confirmation custom text -> opens safety-confirm-card & grounding, NOT saved
  engineState = {};
  page.onResumeNormal();
  page.onCustomSceneInput({ detail: { value: "陪写作业快气死我了" } });
  page.onUseCustomScene();
  await settle();
  assert.equal(page.data.confirmShow, true);
  assert.equal(page.data.grounding, true);
  assert.equal(page.data.workshopLink, null);
  assert.equal(pf.loadCustomScenes().length, 0, "Unconfirmed text must NOT be saved");

  // Direct runTriage with activeCustomSceneText high-risk at temp 3
  engineState = {};
  page.onResumeNormal();
  page.setData({ confirmShow: false, activeCustomSceneText: "我没忍住打了孩子脸肿出血" });
  navigations.length = 0;
  page.runTriage(3);
  assert.ok(navigations.some((u) => u.startsWith("/pages/emergency-guide/index")));
  assert.equal(page.data.card, null);
  assert.equal(page.data.workshopLink, null);

  // 6. P0-3 Guest custom scene free text does NOT enter cross-account-claimable LOCAL_RECORDS_KEY
  engineState = {};
  page.onResumeNormal();
  logout();
  page.selectCluster({ currentTarget: { dataset: { id: "CL-01" } } });
  page.onCustomSceneInput({ detail: { value: "游客专属私密画面" } });
  page.onUseCustomScene();
  page.onTempCommit({ detail: { value: 4 } });
  await settle();
  page.onRecordAfter({ detail: { value: 0 } });
  await settle();
  const guestQueue = storage.get("safehome_home_micro_records") || [];
  assert.equal(guestQueue.length, 1);
  assert.equal(guestQueue[0].owner_id, null);
  assert.equal(guestQueue[0].sync_stage, "checkin");
  assert.equal(guestQueue[0].after, 0, "0-score micro-action must preserve 0");
  assert.notEqual(guestQueue[0].scene_label, "游客专属私密画面", "Guest raw custom text must not enter shared queue");
  assert.equal(guestQueue[0].scene_label, "作业考分催不动");

  // 7. P0-2 & P1-4: Custom scene cloud sync respects consent & never overwrites workshop data
  storage.delete("safehome_home_micro_records");
  storage.delete("safehome_privacy_notice_seen");
  login("alice");
  page.onShow();
  await settle();
  assert.equal(page.data.activeCustomSceneText, "", "Account switch must clear transient custom scene text");
  assert.equal(page.data.customSceneInput, "");

  // Before privacy notice acknowledged -> NO cloud push
  savedPerfStates.length = 0;
  page.onCustomSceneInput({ detail: { value: "练小提琴老走神" } });
  page.onUseCustomScene();
  await settle();
  assert.equal(pf.loadCustomScenes().length, 1);
  assert.equal(savedPerfStates.length, 0, "No cloud push before privacy notice acknowledged");

  // Withdrawn consent -> NO cloud push
  page.acknowledgePrivacyNotice();
  consentRecords = [{ consent_type: "service_data", agreed: false, event_version: 2 }];
  page.onCustomSceneInput({ detail: { value: "钢琴考级前紧张" } });
  page.onUseCustomScene();
  await settle();
  assert.equal(savedPerfStates.length, 0, "No cloud push when service_data consent withdrawn");

  // Agreed consent -> pulls cloud first and patches custom_scenes without overwriting existing workshop data
  page._consentDeclined = false;
  consentRecords = [{ consent_type: "service_data", agreed: true, event_version: 3 }];
  page.onCustomSceneInput({ detail: { value: "周末作业拖到周日晚" } });
  page.onUseCustomScene();
  await settle();
  assert.equal(savedPerfStates.length, 1);
  const pushed = savedPerfStates[0].state;
  assert.equal(pushed.workshop_mastery.referee.count, 3, "Must preserve existing cloud workshop_mastery");
  assert.equal(pushed.repair_records[0].id, "rep-1", "Must preserve existing cloud repair_records");
  assert.equal(pushed.value_weights["养育与陪伴"], 60, "Must preserve existing cloud value_weights");
  assert.ok(pushed.custom_scenes.some((s) => s.label === "周末作业拖到周日晚"));

  // Never pass raw custom text into analytics or peer resonance; scheduleRecord does NOT ambush thermometer
  trackedEvents.length = 0;
  resonanceCalls.length = 0;
  thermometerPayloads.length = 0;
  checkinPayloads.length = 0;
  page.onTempCommit({ detail: { value: 5 } });
  flushTimers();
  await settle();
  page.onResonate();
  await settle();
  assert.equal(JSON.stringify(trackedEvents).includes("周末作业拖到周日晚"), false);
  assert.equal(JSON.stringify(resonanceCalls).includes("周末作业拖到周日晚"), false);
  assert.equal(thermometerPayloads.length, 0, "scheduleRecord must not write background thermometer");
  assert.ok(trackedEvents.some((e) => e.name === "triage_complete" && e.props.temp_band === "mid"));

  // onRecordAfter writes 1 unified checkin carrying the active scene label, and sub-scene toggle updates label cleanly
  page.onRecordAfter({ detail: { value: 3 } });
  await settle();
  assert.equal(checkinPayloads.length, 1);
  assert.ok(checkinPayloads[0].reflection.includes("周末作业拖到周日晚"));
  const firstSubId = checkinPayloads[0].client_submission_id;
  page.selectSubScene({ currentTarget: { dataset: { text: page.data.subScenes[0] } } });
  page.onRecordAfter({ detail: { value: 2 } });
  await settle();
  assert.notEqual(checkinPayloads.at(-1).client_submission_id, firstSubId, "Sub-scene change must generate new submission ID");
  assert.ok(checkinPayloads.at(-1).reflection.includes(page.data.subScenes[0]));

  // 8. P1-1: Legacy queued diary (intensity 1) & legacy thermometer (no scene_label) replayed UNCHANGED
  thermometerPayloads.length = 0;
  diaryPayloads.length = 0;
  const legacyAt = 1734000000000;
  storage.set("safehome_home_micro_records", [
    {
      client_id: "legacy-rec-1",
      owner_id: "alice",
      cluster_id: "CL-02",
      card_id: "morning_bag_prep_3min",
      before: 6,
      after: 0,
      at: legacyAt,
      sync_stage: "thermometer",
      diary: {
        scene: "早晨出门像打仗",
        event_description: "旧队列记录",
        parent_emotion: "平静",
        parent_emotion_intensity: 1,
        event_time: new Date(legacyAt).toISOString(),
        client_submission_id: "legacy-rec-1-diary",
      },
    },
  ]);
  await page.syncPendingRecords(auth.captureAuthSession());
  assert.equal(thermometerPayloads.length, 1);
  assert.equal("scene_label" in thermometerPayloads[0], false, "Legacy queued thermometer must omit scene_label");
  assert.equal(diaryPayloads.length, 1);
  assert.equal(diaryPayloads[0].parent_emotion_intensity, 1, "Existing queued record.diary must NEVER be mutated");

  console.log("PUSHED_CLOUD_STATE:" + JSON.stringify(pushed));
  console.log("OK_HOME");
})().catch((err) => { console.error(err); process.exit(1); });
"""
    out = _run_node(script)
    assert "OK_HOME" in out
    pushed_line = next(line for line in out.splitlines() if line.startswith("PUSHED_CLOUD_STATE:"))
    pushed_state = json.loads(pushed_line.split("PUSHED_CLOUD_STATE:", 1)[1])
    from routes.perfectionism import _valid_state
    assert _valid_state(pushed_state) is True


def test_backend_zero_score_diary_and_legacy_idempotency_replay(tmp_path, monkeypatch):
    monkeypatch.syspath_prepend(str(BACKEND))
    config = {
        "APP_ENV": "development",
        "DB_PROVIDER": "sqlite",
        "DATABASE_PATH": str(tmp_path / "p16-04-idempotency.sqlite3"),
        "CONTENT_DIR": str(ROOT / "content"),
        "CONTENT_GOVERNANCE_PUBLISH_ENABLED": False,
        "TESTING": True,
    }
    for name in ("APP_ENV", "DB_PROVIDER", "DATABASE_PATH", "CONTENT_DIR"):
        monkeypatch.setenv(name, config[name])
    monkeypatch.setenv("CONTENT_GOVERNANCE_PUBLISH_ENABLED", "0")
    app = importlib.import_module("app").create_app(config_overrides=config)
    database = importlib.import_module("database")
    with app.app_context(), database.get_connection() as conn:
        database.ensure_user(conn, "p1604-user")
        user = dict(conn.execute("SELECT * FROM users WHERE id = ?", ("p1604-user",)).fetchone())
        conn.commit()
        token = importlib.import_module("routes.auth_utils").generate_auth_token(user)
    headers = {"Authorization": f"Bearer {token}"}
    client = app.test_client()

    # 1. New 0-score diary succeeds and preserves parent_emotion_intensity == 0
    diary_body = {
        "scene": "作业涂改忍不住想替改",
        "event_description": "首页微动作练习：紧绷分从 5 分到 0 分",
        "parent_emotion": "平静",
        "parent_emotion_intensity": 0,
        "client_submission_id": "p1604-zero-diary-1",
    }
    res = client.post("/api/diaries", headers=headers, json=diary_body)
    assert res.status_code in (200, 201), res.get_json()
    assert res.get_json()["data"]["parent_emotion_intensity"] == 0

    # 2. Legacy thermometer replay (without scene_label) returns 200/201, NOT 409
    legacy_thermo = {
        "intensity_level": 0,
        "scene_cluster": "CL-02",
        "client_submission_id": "p1604-legacy-thermo-1",
    }
    r1 = client.post("/api/emotion-thermometer", headers=headers, json=legacy_thermo)
    assert r1.status_code in (200, 201), r1.get_json()
    r2 = client.post("/api/emotion-thermometer", headers=headers, json=legacy_thermo)
    assert r2.status_code in (200, 201), r2.get_json()


def test_training_page_stage_switcher_scoped_history_and_workshop_jump_node_vm():
    script = r"""
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { createRequire } = require("node:module");

const storage = new Map();
const navigations = [];
const wx = {
  getStorageSync: (k) => (storage.has(k) ? storage.get(k) : ""),
  setStorageSync: (k, v) => storage.set(k, JSON.parse(JSON.stringify(v))),
  removeStorageSync: (k) => storage.delete(k),
  showToast() {},
  navigateTo: (o) => navigations.push(o.url),
};
let currentUser = null;
const auth = {
  isLoggedIn: () => Boolean(currentUser),
  getAuthUser: () => currentUser,
  captureAuthSession: () => ({ userId: currentUser ? currentUser.id : "", token: currentUser ? `tok-${currentUser.id}` : "" }),
  isCurrentAuthSession: (s) => Boolean(s && s.userId === (currentUser ? currentUser.id : "")),
};

const pfPath = path.resolve("apps/miniprogram/utils/perfectionismFlow.js");
const pfMod = { exports: {} };
vm.runInNewContext(fs.readFileSync(pfPath, "utf8"), {
  module: pfMod, exports: pfMod.exports, wx, Date, require: () => auth,
}, { filename: pfPath });
const pf = pfMod.exports;

const mockApi = {
  listCards: async () => ({
    items: [
      { id: "exam_micro_start", title: "10分钟微启动", purpose: "作业启动" },
      { id: "three_second_pause", title: "三秒暂停", purpose: "暂停" },
      { id: "morning_one_line_handoff", title: "早晨一句话交接", purpose: "早晨出门" },
      { id: "bedtime_15min_preview", title: "睡前15分钟预告", purpose: "睡前" },
    ],
  }),
  getTrainingPlan: async () => ({ recently_completed_card_ids: [] }),
};

function loadTraining() {
  const filename = path.resolve("apps/miniprogram/pages/training/index.js");
  const nativeRequire = createRequire(filename);
  let def;
  vm.runInNewContext(fs.readFileSync(filename, "utf8"), {
    wx, console, Date, Promise,
    Page: (v) => { def = v; },
    require(name) {
      if (name.endsWith("/services/api")) return { createSafeHomeApi: () => mockApi };
      if (name.endsWith("/utils/authGuard")) return auth;
      if (name.endsWith("/utils/perfectionismFlow")) return pf;
      if (name.endsWith("/utils/nav-metrics")) return { navMetrics: () => ({ statusBar: 44 }) };
      return nativeRequire(name);
    },
  }, { filename });
  const page = { ...def, data: JSON.parse(JSON.stringify(def.data || {})) };
  page.setData = (values, cb) => { Object.assign(page.data, values); if (cb) cb(); };
  return page;
}

(async () => {
  // P0-3 scoped detectRecentTriageCluster: alice has CL-02, guest has CL-03, bob has none
  storage.set("safehome_home_micro_records", [
    { owner_id: "alice", cluster_id: "CL-02" },
    { owner_id: null, cluster_id: "CL-03" },
  ]);

  // 1. Alice sees CL-02 recommendation (NOT guest's CL-03!) and syncs stage switcher
  currentUser = { id: "alice", role: "parent" };
  storage.set("auth_token", "tok-alice");
  pf.saveChildStage("preschool");
  const page = loadTraining();
  page.onLoad();
  await page.onShow();
  assert.equal(page.data.activeStage, "preschool");
  assert.equal(page.data.clusterTabs.find((t) => t.id === "CL-01").label, "吃饭穿衣绘本磨蹭");
  assert.ok(page.data.latestRecommendation.sourceLabel.includes("早晨穿衣入园哭闹"));

  // Switch stage to teen -> updates clusterTabs & saves scoped childStage
  page.selectStage({ currentTarget: { dataset: { stage: "teen" } } });
  assert.equal(pf.loadChildStage(), "teen");
  assert.equal(page.data.clusterTabs.find((t) => t.id === "CL-01").label, "成绩排名启动卡壳");

  // Select cluster CL-05 -> shows workshop jump to compare&stage=teen; select all -> hides it
  page.selectCluster({ currentTarget: { dataset: { id: "CL-05" } } });
  assert.equal(page.data.selectedClusterWorkshop.url, "/subpackages/workshops/pages/workshop-hub/index?workshop=compare&stage=teen");
  navigations.length = 0;
  page.openClusterWorkshop();
  assert.equal(navigations.at(-1), "/subpackages/workshops/pages/workshop-hub/index?workshop=compare&stage=teen");

  page.selectCluster({ currentTarget: { dataset: { id: "all" } } });
  assert.equal(page.data.selectedClusterWorkshop, null);

  // 2. Bob does NOT inherit Alice's CL-02 or Guest's CL-03 history, nor Alice's stage
  currentUser = { id: "bob", role: "parent" };
  storage.set("auth_token", "tok-bob");
  await page.onShow();
  assert.equal(page.data.activeStage, "all");
  assert.equal(page.data.latestRecommendation.sourceLabel, "温和起步推荐");

  // 3. Guest sees Guest's CL-03 (NOT Alice's CL-02)
  currentUser = null;
  storage.delete("auth_token");
  await page.onShow();
  assert.ok(page.data.latestRecommendation.sourceLabel.includes("睡前手机拉扯烦"));

  console.log("OK_TRAINING");
})().catch((err) => { console.error(err); process.exit(1); });
"""
    out = _run_node(script)
    assert "OK_TRAINING" in out


def test_p16_04_static_ui_contracts_redlines_and_main_package_budget():
    home_wxml = (MINIPROGRAM / "pages/home/index.wxml").read_text(encoding="utf-8")
    micro_wxml = (MINIPROGRAM / "components/micro-action-card/index.wxml").read_text(encoding="utf-8")
    training_wxml = (MINIPROGRAM / "pages/training/index.wxml").read_text(encoding="utf-8")

    # 1. Home progressive disclosure: 8th toggle OUTSIDE radiogroup, aria-expanded, workshop-link bound
    clusters_start = home_wxml.index('class="home-clusters"')
    clusters_end = home_wxml.index("</view>", clusters_start)
    more_btn_idx = home_wxml.index("toggleMoreScenes")
    assert more_btn_idx > clusters_end, "8th expand toggle must sit AFTER role=radiogroup .home-clusters"
    assert 'aria-expanded="{{moreScenesOpen}}"' in home_wxml
    assert 'workshop-link="{{workshopLink}}"' in home_wxml
    assert 'bind:workshop="onOpenWorkshop"' in home_wxml

    # 2. Micro-action-card workshop button strictly gated on !grounding
    assert 'wx:if="{{!grounding && workshopLink && workshopLink.url}}"' in micro_wxml
    assert "想再深练一步：{{workshopLink.label}}" in micro_wxml

    # 3. Training dual-layer invariants & single primary button preserved
    assert training_wxml.count("p3-btn--primary") == 1
    assert 'bindtap="selectStage"' in training_wxml
    assert 'bindtap="openClusterWorkshop"' in training_wxml
    assert "记一件事" not in training_wxml

    # 4. Zero raw hex / gradients / <26rpx / >=700 weight / middle dots / exposed codes
    hex_re = re.compile(r"#[0-9a-fA-F]{3,8}\b")
    grad_re = re.compile(r"(?:linear|radial)-gradient\s*\(", re.I)
    for rel in (
        "pages/home/index.wxss",
        "components/micro-action-card/index.wxss",
        "pages/training/index.wxss",
    ):
        styles = re.sub(r"/\*.*?\*/", "", (MINIPROGRAM / rel).read_text(encoding="utf-8"), flags=re.S)
        assert not hex_re.search(styles), f"Raw hex in {rel}"
        assert not grad_re.search(styles), f"Gradient in {rel}"
        for m in re.finditer(r"font-size\s*:\s*(-?[\d.]+)rpx\b", styles, re.I):
            assert float(m.group(1)) >= 26, f"Small font {m.group(0)} in {rel}"
        for m in re.finditer(r"font-weight\s*:\s*(bold(?:er)?|[\d.]+)\b", styles, re.I):
            val = m.group(1).lower()
            assert not val.startswith("bold") and float(val) < 700, f"Heavy font {m.group(0)} in {rel}"

    for rel in (
        "pages/home/index.wxml",
        "components/micro-action-card/index.wxml",
        "pages/training/index.wxml",
    ):
        tpl = re.sub(r"<!--.*?-->", "", (MINIPROGRAM / rel).read_text(encoding="utf-8"), flags=re.S)
        assert "·" not in tpl, f"Forbidden middle-dot in {rel}"
        assert not re.search(r"\b(?:L[0-3]|(?:CL|K)-\d+)\b", tpl), f"Exposed internal code in {rel}"

    # 5. Main package hard lock <= 1,450,000 B
    app_json = json.loads((MINIPROGRAM / "app.json").read_text(encoding="utf-8"))
    sub_roots = [pkg["root"].strip("/") + "/" for pkg in app_json.get("subpackages", [])]
    main_bytes = sum(
        p.stat().st_size
        for p in MINIPROGRAM.rglob("*")
        if p.is_file() and not any(p.relative_to(MINIPROGRAM).as_posix().startswith(r) for r in sub_roots)
    )
    assert main_bytes <= 1_450_000, f"Main package {main_bytes} B exceeds 1,450,000 B lock"
