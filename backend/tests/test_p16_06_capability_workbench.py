# Author: Antigravity | Date: 2026-12-13 | Tool created by Antigravity
"""P16-06 tests: 図1 个人能力与情境工具台重构 (capabilityWorkbench, personalized-plan, goal-setting)."""

from __future__ import annotations

import importlib
import json
import re
import subprocess
import sys
from pathlib import Path


PROJECT_ROOT = Path(__file__).resolve().parents[2]
BACKEND_ROOT = PROJECT_ROOT / "backend"
MINIPROGRAM_ROOT = PROJECT_ROOT / "apps" / "miniprogram"

if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))


def _run_node(script: str) -> None:
    proc = subprocess.run(
        ["node", "-e", script],
        cwd=PROJECT_ROOT,
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
    )
    assert proc.returncode == 0, f"Node test failed:\nSTDOUT:\n{proc.stdout}\nSTDERR:\n{proc.stderr}"


def _fresh_app(tmp_path: Path, monkeypatch):
    for name in list(sys.modules):
        if name in {"app", "config", "database", "models"} or name.startswith(("routes.", "services.")):
            sys.modules.pop(name, None)
    monkeypatch.setenv("APP_ENV", "development")
    monkeypatch.setenv("DB_PROVIDER", "sqlite")
    monkeypatch.setenv("DATABASE_DATA_WATERMARK", "local_fake_only")
    monkeypatch.setenv("DATABASE_PATH", str(tmp_path / "p16_06.sqlite3"))
    monkeypatch.setenv("CONTENT_DIR", str(PROJECT_ROOT / "content"))
    monkeypatch.setenv("COMMERCE_ENABLED", "0")
    monkeypatch.setenv("DEPLOYMENT_CHANNEL", "public_2c")
    monkeypatch.setenv("SECRET_KEY", "p16-06-test-secret-key-at-least-32-chars")
    monkeypatch.setenv("ADMIN_EXPORT_TOKEN", "p16-06-test-admin-export-token")
    app = importlib.import_module("app").create_app({"DEPLOYMENT_CHANNEL": "public_2c"})
    app.config.update(TESTING=True, LEGACY_ADMIN_TOKEN_ENABLED=False)
    return app


def test_p16_06_capability_workbench_unit_helpers():
    script = r"""
const assert = require("assert");
const path = require("path");
const wb = require(path.resolve("apps/miniprogram/subpackages/tools/utils/capabilityWorkbench.js"));

// 1. 4 capabilities -> 10 unique workshops with valid workshop-hub URLs
assert.equal(wb.CAPABILITY_CATALOG.length, 4);
assert.deepEqual(wb.CAPABILITY_CATALOG.map((c) => c.key), ["body", "thought", "flexibility", "repair"]);
const allWs = wb.CAPABILITY_CATALOG.flatMap((c) => wb.buildCapabilityWorkshops(c.key, {}).workshops);
assert.equal(allWs.length, 10);
const keys = new Set(allWs.map((w) => w.key));
assert.deepEqual(
  [...keys].sort(),
  ["bedtime", "compare", "experiment", "handoff", "phrases", "pie", "referee", "repair", "rule", "up"],
);
for (const ws of allWs) {
  assert.equal(ws.url, `/subpackages/workshops/pages/workshop-hub/index?workshop=${ws.key}`);
  assert.ok(ws.durationText.endsWith("分钟"));
  assert.equal(ws.badgeText, "轻起步");
  assert.equal(ws.tierText, "可随时点开试试");
}

// 2. 5 cadence options & anti-streak gentle line
assert.deepEqual(
  wb.CADENCE_OPTIONS.map((o) => o.value),
  ["daily", "every_other_day", "three_per_week", "weekly", "as_needed"],
);
assert.equal(wb.ANTI_STREAK_NOTE, "偶尔停几天，之前攒下的手感也都还在");

// 3. formatWorkshopMasteryView: plain Chinese only, ZERO L0-L3 or middle dot
const m1 = wb.formatWorkshopMasteryView("referee", { referee: { l1: 2, l2: 1, l3: 0, count: 3 } });
assert.equal(m1.total, 3);
assert.equal(m1.badgeText, "已练 3 次");
assert.equal(m1.tierText, "入门 2 / 深化 1");
assert.ok(!/L[0-3]|·/.test(m1.badgeText + m1.tierText));

const m2 = wb.formatWorkshopMasteryView("up", { up: { l1: 1, l2: 2, l3: 3, count: 4 } });
assert.equal(m2.total, 6);
assert.equal(m2.badgeText, "已练 6 次");
assert.equal(m2.tierText, "入门 1 / 深化 2 / 沉淀 3");

const m0 = wb.formatWorkshopMasteryView("bedtime", {});
assert.equal(m0.total, 0);
assert.equal(m0.badgeText, "轻起步");
assert.equal(m0.tierText, "可随时点开试试");

// 4. migrateAndMergeAnchors: legacy migration, dedupe, richer-field merge, internal-code strip, 50-item cap
const legacy = {
  selectedCardIds: ["three_second_pause"],
  anchors: [
    { id: "leg-1", situation: "CL-01 晚饭后催作业·发火", action: "L1 先停三秒喝水" },
    { id: "leg-2", situation: "刷班群心慌", action: "把手机倒扣一分钟" },
  ],
};
const cloud = [
  { id: "c-1", trigger: "刷班群心慌", action: "把手机倒扣一分钟", plan_b: "关掉群提醒", review_status: "worked" },
];
const res1 = wb.migrateAndMergeAnchors(cloud, legacy, []);
assert.equal(res1.migratedFromLegacy, true);
assert.equal(res1.anchors.length, 2);
const mergedShared = res1.anchors.find((a) => a.trigger === "刷班群心慌");
assert.equal(mergedShared.plan_b, "关掉群提醒");
assert.equal(mergedShared.review_status, "worked");
const migratedItem = res1.anchors.find((a) => a.id === "leg-1");
assert.ok(migratedItem && !/CL-01|L1|·/.test(migratedItem.trigger + migratedItem.action));
assert.equal(migratedItem.trigger, "晚饭后催作业 发火");
assert.equal(migratedItem.action, "先停三秒喝水");

// Idempotency on second run with already-migrated cloud list
const res2 = wb.migrateAndMergeAnchors(res1.anchors, legacy, []);
assert.equal(res2.migratedFromLegacy, false);
assert.equal(res2.anchors.length, 2);

// 50-item cap
const sixty = Array.from({ length: 60 }, (_, i) => ({ id: `a-${i}`, trigger: `场景${i}`, action: `动作${i}` }));
assert.equal(wb.migrateAndMergeAnchors(sixty, [], []).anchors.length, 50);

// 5. extractTriggerChipsFromDeepReport: hourly_drain_profile priority, dirty scene filter, stage fallback
const report = {
  content: {
    hourly_drain_profile: {
      available: true,
      slots: [
        { slot: "morning", label: "清晨", hours: "06:00-09:00", count: 2, drain_score: 1.4, top_scene: "情绪温度计记录" },
        { slot: "night", label: "晚间", hours: "20:00-23:00", count: 5, drain_score: 4.2, top_scene: "CL-01 作业催促" },
        { slot: "evening", label: "傍晚", hours: "17:00-20:00", count: 3, drain_score: 2.6, top_scene: "收手机拉扯" },
      ],
    },
  },
};
const fromReport = wb.extractTriggerChipsFromDeepReport(report, "primary");
assert.equal(fromReport.sourceLabel, "来自近期模式图谱");
assert.equal(fromReport.chips[0], "晚间 20–23 点 作业催促");
assert.ok(fromReport.chips.some((c) => c.includes("收手机拉扯")));
assert.ok(fromReport.chips.every((c) => !c.includes("情绪温度计记录") && !c.includes("CL-01") && c.length <= 24));

const fallbackPre = wb.extractTriggerChipsFromDeepReport(null, "preschool");
assert.equal(fallbackPre.sourceLabel, "常见高频触发瞬间");
assert.ok(fallbackPre.chips.some((c) => c.includes("玩具")));

const fallbackSuppressed = wb.extractTriggerChipsFromDeepReport({ safety: { show_support_first: true }, hourly_drain_profile: report.content.hourly_drain_profile }, "teen");
assert.equal(fallbackSuppressed.sourceLabel, "常见高频触发瞬间");
assert.ok(fallbackSuppressed.chips.some((c) => c.includes("手机")));

// 6. buildGroupedSlotPicker: 3 groups, zero duplicates, excludes non-improving from Group 1
const effectiveCards = [
  { card_id: "three_second_pause", card_title: "开口前停三秒", improved_count: 3, avg_cooling_delta: 3.5 },
  { card_id: "emotion_naming", card_title: "先命名情绪", improved_count: 2, avg_cooling_delta: null },
  { card_id: "nonjudgmental_response", card_title: "把批评改成确认", improved_count: 0, avg_cooling_delta: -1.0 },
  { card_id: "one_open_question", card_title: "把一串追问砍成一句温和问", improved_count: 0, avg_cooling_delta: 0 },
];
const grouped = wb.buildGroupedSlotPicker(effectiveCards, "body", [], wb.DEFAULT_SLOT_CATALOG, ["three_second_pause"]);
assert.deepEqual(grouped.groups.map((g) => g.id), ["effective", "capability", "daily"]);
assert.deepEqual(grouped.groups[0].items.map((i) => i.id), ["three_second_pause", "emotion_naming"]);
assert.equal(grouped.groups[0].items[0].badge, "平均降 3.5 分");
assert.equal(grouped.groups[0].items[0].selected, true);
assert.equal(grouped.groups[0].items[1].badge, "已稳住 2 次");
const flatIds = grouped.groups.flatMap((g) => g.items.map((i) => i.id));
assert.equal(flatIds.length, new Set(flatIds).size);
assert.ok(!grouped.groups[0].items.some((i) => i.id === "nonjudgmental_response" || i.id === "one_open_question"));

// 7. Astra W08b reminderView 3-state verification
assert.equal(wb.reminderView(null).title, "暂未开放");
assert.equal(wb.reminderView({ available: false }).showRequest, false);
const w08Unknown = wb.reminderView({ available: true, send_enabled: false, preference: { consent_status: "unknown" } });
assert.equal(w08Unknown.title, "可先留存提醒偏好");
assert.equal(w08Unknown.showRequest, true);
const w08Accepted = wb.reminderView({ available: true, send_enabled: false, preference: { consent_status: "accepted" } });
assert.equal(w08Accepted.title, "已记录提醒偏好");
assert.equal(w08Accepted.accepted, true);
assert.equal(w08Accepted.showRequest, false);
const w08Live = wb.reminderView({ available: true, send_enabled: true, preference: { consent_status: "accepted" } });
assert.equal(w08Live.title, "已预约提醒");
assert.equal(wb.reminderView({ available: true, send_enabled: true, preference: { consent_status: "consumed" } }).showRequest, true);
assert.equal(wb.reminderView({ available: true, send_enabled: true, preference: { consent_status: "banned" } }).showSettings, true);

// 8. Astra W09e normalizeLegacyMiniProgramUrl
assert.equal(wb.normalizeLegacyMiniProgramUrl("/pages/personalized-plan/index?foo=1"), "/subpackages/tools/pages/personalized-plan/index?foo=1");
assert.equal(wb.normalizeLegacyMiniProgramUrl("pages/personalized-plan/index"), "/subpackages/tools/pages/personalized-plan/index");
assert.equal(wb.normalizeLegacyMiniProgramUrl("/pages/message-detail/index?id=2"), "/subpackages/tools/pages/message-detail/index?id=2");
assert.equal(wb.normalizeLegacyMiniProgramUrl("/pages/goal-setting/index"), "/subpackages/tools/pages/goal-setting/index");
assert.equal(wb.normalizeLegacyMiniProgramUrl("/pages/training/index"), "/pages/training/index");

// 9. parseGoalToAnchor
const parsed1 = wb.parseGoalToAnchor("作业拖延", "反复催促", "先停三秒", "这周如果遇到「作业拖延」而快要「反复催促」时，我就先「先停三秒」，至少练习 3 次。");
assert.equal(parsed1.trigger, "作业拖延而快要反复催促时");
assert.equal(parsed1.action, "先停三秒");
const parsed2 = wb.parseGoalToAnchor("睡前冲突", "声音变大", "先说出情绪", "今晚熄灯前先安静深呼吸三次");
assert.equal(parsed2.trigger, "遇到睡前冲突快要声音变大时");
assert.equal(parsed2.action, "今晚熄灯前先安静深呼吸三次");
"""
    _run_node(script)


def test_p16_06_miniprogram_pages_vm_flows():
    script = r"""
const assert = require("assert");
const path = require("path");
const Module = require("module");

const storage = new Map();
const navigations = [];
const redirects = [];
const toasts = [];
const navTitles = [];
let mockApi = {};
let activePage = null;

global.wx = {
  getStorageSync: (k) => (storage.has(k) ? storage.get(k) : ""),
  setStorageSync: (k, v) => storage.set(k, v),
  removeStorageSync: (k) => storage.delete(k),
  navigateTo: ({ url }) => navigations.push(url),
  redirectTo: ({ url }) => redirects.push(url),
  switchTab: ({ url }) => navigations.push(url),
  showToast: (opts) => toasts.push(opts),
  setNavigationBarTitle: ({ title }) => navTitles.push(title),
  vibrateShort: () => {},
  getAccountInfoSync: () => ({ miniProgram: { envVersion: "develop" } }),
  getSystemInfoSync: () => ({ platform: "devtools" }),
};
global.getCurrentPages = () => (activePage ? [activePage] : []);

function clone(v) {
  return v === undefined ? undefined : JSON.parse(JSON.stringify(v));
}

function makePageInstance(config) {
  const inst = {
    data: clone(config.data || {}),
    setData(patch, cb) {
      for (const [key, val] of Object.entries(patch || {})) {
        if (key.includes(".")) {
          const parts = key.split(".");
          let cur = this.data;
          for (let i = 0; i < parts.length - 1; i += 1) {
            if (!cur[parts[i]] || typeof cur[parts[i]] !== "object") cur[parts[i]] = {};
            cur = cur[parts[i]];
          }
          cur[parts[parts.length - 1]] = clone(val);
        } else {
          this.data[key] = clone(val);
        }
      }
      if (typeof cb === "function") cb();
    },
  };
  for (const [k, v] of Object.entries(config)) {
    if (k !== "data") inst[k] = typeof v === "function" ? v.bind(inst) : v;
  }
  return inst;
}

const origLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request.endsWith("/services/api") || request.endsWith("services/api")) {
    return { createSafeHomeApi: () => new Proxy({}, { get: (_, prop) => mockApi[prop] }) };
  }
  return origLoad.apply(this, arguments);
};

function loadPage(relPath) {
  let captured = null;
  global.Page = (cfg) => { captured = cfg; };
  const abs = path.resolve("apps/miniprogram", relPath);
  delete require.cache[abs];
  require(abs);
  const inst = makePageInstance(captured);
  activePage = inst;
  return inst;
}

async function settle(n = 25) {
  for (let i = 0; i < n; i += 1) await Promise.resolve();
}

function loginAs(userId, token) {
  storage.set("auth_token", token);
  storage.set("auth_user", { id: userId, role: "parent", nickname: userId });
}

(async () => {
  // === 1. personalized-plan: capability tap, stale-response drop, as_needed, anchor CRUD + sibling preservation, safety, 404 fallback, cross-account switch ===
  loginAs("user-a", "tok-a");
  let cloudState = {
    value_weights: { 养育与陪伴: 60, 身体与休息: 40 },
    workshop_mastery: {
      up: { l1: 2, l2: 1, count: 3 },
      phrases: { l1: 1, l2: 2, l3: 1, count: 4 },
    },
    bedtime_closures: [
      { id: "bed-1", worry_text: "今晚作业又着急了", steady_thing: "按时做了晚饭", drawer_put: true, savedAt: "12 月 12 日" },
    ],
    weekly_plan_anchors: {
      selectedCardIds: ["three_second_pause"],
      anchors: [{ id: "leg-1", situation: "早晨催出门", action: "只提醒一次时间" }],
    },
    if_then_anchors: [],
  };
  let cloudVersion = 2;
  const savedAssignments = [];
  const pendingAssignmentResolvers = [];

  mockApi = {
    getTrainingPlan: async () => ({
      has_assessment: true,
      assignment: {
        phase: "start",
        cadence: "daily",
        focus_capability: "body",
        status: "active",
        start_date: "2026-12-01",
        goal_text: "",
        is_due_today: false,
        cadence_label: "每日",
        due_reason: "按自己的节奏来",
      },
      plan_items: [],
      next_action: { title: "去工具台", url: "/pages/personalized-plan/index?from=empty" },
    }),
    listCheckins: async () => ({
      items: [{ card_id: "three_second_pause", completed: true }],
      effective_cards: [
        { card_id: "three_second_pause", card_title: "开口前停三秒", improved_count: 3, avg_cooling_delta: 4 },
        { card_id: "emotion_naming", card_title: "先命名情绪", improved_count: 0, avg_cooling_delta: -1 },
      ],
    }),
    getPerfectionismState: async () => ({ state: clone(cloudState), version: cloudVersion }),
    savePerfectionismState: async (nextState, expectedVersion) => {
      assert.equal(expectedVersion, cloudVersion);
      cloudState = clone(nextState);
      cloudVersion += 1;
      return { state: clone(cloudState), version: cloudVersion };
    },
    getLatestDeepReport: async () => {
      const err = new Error("not found");
      err.status = 404;
      throw err;
    },
    getNotificationConfig: async () => ({
      available: true,
      send_enabled: false,
      template_id: "tmpl-1",
      preference: { consent_status: "unknown" },
    }),
    getAuthCapabilities: async () => ({ commerce_enabled: false }),
    saveTrainingPlanAssignment: (payload) => {
      savedAssignments.push(clone(payload));
      return new Promise((resolve) => {
        pendingAssignmentResolvers.push({ payload: clone(payload), resolve });
      });
    },
  };

  const plan = loadPage("subpackages/tools/pages/personalized-plan/index.js");
  plan.onLoad({});
  plan.onShow();
  await settle();

  // 404 from getLatestDeepReport silently fell back without toast
  assert.equal(toasts.length, 0);
  assert.equal(plan.data.triggerSuggestions.sourceLabel, "常见高频触发瞬间");
  assert.ok(plan.data.triggerSuggestions.chips.length >= 4);

  // Legacy anchor migrated into cloud if_then_anchors while keeping sibling keys & selectedCardIds
  assert.equal(plan.data.ifThenAnchors.length, 1);
  assert.equal(plan.data.ifThenAnchors[0].trigger, "早晨催出门");
  assert.deepEqual(plan.data.planAnchors.selectedCardIds, ["three_second_pause"]);
  assert.equal(cloudState.if_then_anchors.length, 1);
  assert.deepEqual(cloudState.value_weights, { 养育与陪伴: 60, 身体与休息: 40 });
  assert.equal(cloudState.workshop_mastery.up.count, 3);
  assert.equal(cloudState.bedtime_closures.length, 1);

  // W08b notification copy reflected
  assert.equal(plan.data.reminder.title, "可先留存提醒偏好");
  assert.equal(plan.data.reminder.showRequest, true);

  // W09e normalized next_action URL
  navigations.length = 0;
  plan.openNextAction();
  assert.equal(navigations[0], "/subpackages/tools/pages/personalized-plan/index?from=empty");

  // Grouped slot picker separates measured cooling card in Group 1
  assert.equal(plan.data.slotGroups[0].id, "effective");
  assert.deepEqual(plan.data.slotGroups[0].items.map((i) => i.id), ["three_second_pause"]);
  assert.equal(plan.data.slotGroups[0].items[0].badge, "平均降 4 分");

  // Rapid capability taps: stale response from tap #1 is dropped!
  plan.selectFocusCapability({ currentTarget: { dataset: { capability: "thought" } } });
  plan.selectFocusCapability({ currentTarget: { dataset: { capability: "repair" } } });
  assert.equal(savedAssignments.length, 2);
  assert.equal(savedAssignments[0].focus_capability, "thought");
  assert.equal(savedAssignments[1].focus_capability, "repair");
  // Resolve tap #2 first, then stale tap #1
  pendingAssignmentResolvers[1].resolve({ ...savedAssignments[1], cadence_label: "每日", is_due_today: false });
  await settle(5);
  assert.equal(plan.data.activeCapability, "repair");
  assert.deepEqual(plan.data.capabilityWorkshops.map((w) => w.key), ["phrases", "repair"]);
  assert.equal(plan.data.capabilityWorkshops[0].badgeText, "已练 4 次");
  assert.equal(plan.data.capabilityWorkshops[0].tierText, "入门 1 / 深化 2 / 沉淀 1");
  pendingAssignmentResolvers[0].resolve({ ...savedAssignments[0], cadence_label: "每日", is_due_today: false });
  await settle(5);
  assert.equal(plan.data.activeCapability, "repair"); // stale tap #1 dropped!

  // Quick cadence tap to as_needed
  plan.selectQuickCadence({ currentTarget: { dataset: { cadence: "as_needed" } } });
  const latestReq = pendingAssignmentResolvers[pendingAssignmentResolvers.length - 1];
  assert.equal(latestReq.payload.cadence, "as_needed");
  assert.equal(latestReq.payload.focus_capability, "repair");
  latestReq.resolve({ ...latestReq.payload, cadence_label: "按需随时", is_due_today: false, due_reason: "按需随时练习，需要时打开即可，不设打卡期限。" });
  await settle(5);
  assert.equal(plan.data.assignment.cadence, "as_needed");

  // Anchor add, edit, review pill, delete while preserving sibling keys
  plan.toggleAnchorForm();
  plan.onAnchorTriggerInput({ detail: { value: "晚饭后催作业" } });
  plan.onAnchorActionInput({ detail: { value: "先停三秒喝水" } });
  plan.onAnchorPlanBInput({ detail: { value: "直接去阳台透气" } });
  plan.saveIfThenAnchor();
  await settle();
  assert.equal(plan.data.ifThenAnchors.length, 2);
  const createdId = plan.data.ifThenAnchors[0].id;
  assert.equal(cloudState.if_then_anchors[0].plan_b, "直接去阳台透气");

  // Edit anchor
  plan.editIfThenAnchor({ currentTarget: { dataset: { id: createdId } } });
  assert.equal(plan.data.editingAnchorId, createdId);
  plan.onAnchorActionInput({ detail: { value: "先做 15 秒慢呼气" } });
  plan.saveIfThenAnchor();
  await settle();
  assert.equal(plan.data.ifThenAnchors.find((a) => a.id === createdId).action, "先做 15 秒慢呼气");

  // Review pill set & toggle
  plan.setAnchorReviewStatus({ currentTarget: { dataset: { id: createdId, status: "worked" } } });
  await settle();
  assert.equal(plan.data.ifThenAnchors.find((a) => a.id === createdId).review_status, "worked");
  assert.equal(cloudState.if_then_anchors.find((a) => a.id === createdId).review_status, "worked");
  plan.setAnchorReviewStatus({ currentTarget: { dataset: { id: createdId, status: "worked" } } });
  await settle();
  assert.equal(plan.data.ifThenAnchors.find((a) => a.id === createdId).review_status, "");

  // Delete anchor
  plan.removeIfThenAnchor({ currentTarget: { dataset: { id: createdId } } });
  await settle();
  assert.equal(plan.data.ifThenAnchors.length, 1);
  assert.equal(cloudState.if_then_anchors.length, 1);
  assert.deepEqual(cloudState.value_weights, { 养育与陪伴: 60, 身体与休息: 40 });
  assert.equal(cloudState.workshop_mastery.phrases.count, 4);
  assert.deepEqual(cloudState.weekly_plan_anchors.selectedCardIds, ["three_second_pause"]);

  // Review tab pattern map link & bedtime_closures
  navigations.length = 0;
  plan.openPatternMap();
  assert.equal(navigations[0], "/pages/weekly-report/index?tab=pattern");
  assert.equal(plan.data.bedtimeClosures.length, 1);

  // High-risk anchor text -> crisis redirect, NOT saved
  navigations.length = 0;
  plan.toggleAnchorForm();
  plan.onAnchorTriggerInput({ detail: { value: "撑不住了今晚想跳楼结束生命" } });
  plan.onAnchorActionInput({ detail: { value: "不知道怎么办" } });
  plan.saveIfThenAnchor();
  await settle();
  assert.equal(navigations[0], "/pages/emergency-guide/index");
  assert.equal(plan.data.commerceSuppressed, true);
  assert.equal(plan.data.ifThenAnchors.length, 1); // crisis text not saved!

  // Cross-account switch clears prior user's anchors & effective cards
  loginAs("user-b", "tok-b");
  mockApi.getTrainingPlan = async () => ({ has_assessment: false, plan_items: [] });
  mockApi.listCheckins = async () => ({ items: [], effective_cards: [] });
  mockApi.getPerfectionismState = async () => ({ state: {}, version: 0 });
  plan.onShow();
  await settle();
  assert.equal(plan.data.ifThenAnchors.length, 0);
  assert.equal(plan.data.effectiveCards.length, 0);
  assert.equal(plan.data.slotGroups[0].id, "capability");
  plan.onUnload();

  // === 2. goal-setting: saved handoff -> diary navigation + opt-in anchor save preserving sibling keys + high-risk redirect ===
  storage.clear();
  loginAs("user-g", "tok-g");
  let goalCloudState = {
    value_weights: { 养育与陪伴: 50, 个人兴趣: 50 },
    workshop_mastery: { pie: { l1: 1, count: 1 } },
    bedtime_closures: [{ id: "g-bed", worry_text: "睡前复盘", steady_thing: "陪读完成" }],
    if_then_anchors: [{ id: "old-anc", trigger: "早起迟到", action: "提前备好书包" }],
  };
  let goalCloudVer = 1;
  mockApi = {
    listConsentRecords: async () => ({ items: [{ feature: "goal", version: "2026.07-v1", accepted: true }] }),
    createGoal: async (body) => ({ id: "goal-101", ...body, risk_level: "low" }),
    getPerfectionismState: async () => ({ state: clone(goalCloudState), version: goalCloudVer }),
    savePerfectionismState: async (nextState, expectedVersion) => {
      assert.equal(expectedVersion, goalCloudVer);
      goalCloudState = clone(nextState);
      goalCloudVer += 1;
      return { state: clone(goalCloudState), version: goalCloudVer };
    },
  };

  const goalPage = loadPage("subpackages/tools/pages/goal-setting/index.js");
  goalPage.setData({ serviceReady: true });
  goalPage.loadAfterConsent();
  goalPage.applyIfThenToSmartGoal();
  await goalPage.submitGoal();
  await settle();

  assert.equal(goalPage.data.showSavedHandoff, true);
  assert.equal(goalPage.data.savedGoalId, "goal-101");
  assert.equal(goalPage.data.anchorPreview.action, "先停三秒");

  navigations.length = 0;
  goalPage.openDiaryWithGoal();
  assert.equal(navigations[0], "/pages/diary-form/index?goal_id=goal-101");

  // Opt-in save as anchor preserves sibling cloud keys
  goalPage.onAnchorPlanBInput({ detail: { value: "先去喝口温水" } });
  await goalPage.saveGoalAsAnchor();
  await settle();
  assert.equal(goalPage.data.anchorSaved, true);
  assert.equal(goalCloudState.if_then_anchors.length, 2);
  assert.equal(goalCloudState.if_then_anchors[0].plan_b, "先去喝口温水");
  assert.deepEqual(goalCloudState.value_weights, { 养育与陪伴: 50, 个人兴趣: 50 });
  assert.equal(goalCloudState.workshop_mastery.pie.count, 1);
  assert.equal(goalCloudState.bedtime_closures.length, 1);

  navigations.length = 0;
  goalPage.openWorkbench();
  assert.equal(navigations[0], "/subpackages/tools/pages/personalized-plan/index?tab=rhythm");

  // High-risk goal redirects immediately to emergency-guide
  navigations.length = 0;
  goalPage.setData({ smartGoal: "我实在撑不住了今晚想跳楼结束生命", showSavedHandoff: false });
  await goalPage.submitGoal();
  await settle();
  assert.equal(navigations[0], "/pages/emergency-guide/index");
  assert.equal(goalPage.data.showSavedHandoff, false);
  goalPage.onUnload();
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
"""
    _run_node(script)


def test_p16_06_backend_assignment_effective_cards_and_anchors_contract(tmp_path, monkeypatch):
    app = _fresh_app(tmp_path / "be", monkeypatch)
    client = app.test_client()
    reg = client.post(
        "/api/auth/register",
        json={"username": "p1606-parent", "password": "P1606-StrongPassword!", "role": "parent"},
    )
    assert reg.status_code == 201
    token = reg.get_json()["data"]["token"]
    headers = {"Authorization": f"Bearer {token}"}

    # Save assignment with focus_capability + as_needed
    saved = client.post(
        "/api/training-plan/assignment",
        headers=headers,
        json={
            "phase": "practice",
            "cadence": "as_needed",
            "focus_capability": "flexibility",
            "status": "active",
            "start_date": "2026-12-13",
            "goal_text": "",
        },
    )
    assert saved.status_code == 200, saved.get_json()
    assignment = saved.get_json()["data"]
    assert assignment["focus_capability"] == "flexibility"
    assert assignment["cadence"] == "as_needed"
    assert assignment["cadence_label"] == "按需随时"

    plan_res = client.get("/api/training-plan", headers=headers)
    assert plan_res.status_code == 200
    assert plan_res.get_json()["data"]["assignment"]["focus_capability"] == "flexibility"

    # Checkins effective_cards cooling aggregation
    for before, after in ((8, 4), (7, 4)):
        r = client.post(
            "/api/checkins",
            headers=headers,
            json={"card_id": "three_second_pause", "completed": True, "emotion_before": before, "emotion_after": after},
        )
        assert r.status_code == 201
    ck = client.get("/api/checkins", headers=headers).get_json()["data"]
    assert len(ck["effective_cards"]) == 1
    assert ck["effective_cards"][0]["card_id"] == "three_second_pause"
    assert ck["effective_cards"][0]["improved_count"] == 2
    assert ck["effective_cards"][0]["avg_cooling_delta"] == 3.5

    # Perfectionism state preserves sibling keys when updating if_then_anchors
    init_state = {
        "value_weights": {"养育与陪伴": 65, "身体与休息": 35},
        "judge_scales": {"volume": 4},
        "imperfection_list": [],
        "repair_records": [],
        "self_check_grid": {"1": True},
        "workshop_mastery": {"up": {"l1": 2, "count": 2}},
        "weekly_plan_anchors": {"selectedCardIds": ["three_second_pause"], "anchors": []},
        "if_then_anchors": [
            {
                "id": "anc-1",
                "trigger": "晚饭后催作业想发火时",
                "action": "开口前先停三秒",
                "plan_b": "直接说我先去透口气",
                "cadence": "as_needed",
                "review_status": "worked",
            }
        ],
    }
    p1 = client.post("/api/perfectionism/state", headers=headers, json={"state": init_state, "expected_version": 0})
    assert p1.status_code == 200, p1.get_json()
    fetched = client.get("/api/perfectionism/state", headers=headers).get_json()["data"]["state"]
    assert fetched["if_then_anchors"][0]["review_status"] == "worked"
    assert fetched["workshop_mastery"]["up"]["l1"] == 2
    assert fetched["weekly_plan_anchors"]["selectedCardIds"] == ["three_second_pause"]


def test_p16_06_static_guardrails_budget_and_pure_lf():
    whitelisted = [
        MINIPROGRAM_ROOT / "subpackages/tools/utils/capabilityWorkbench.js",
        MINIPROGRAM_ROOT / "subpackages/tools/pages/personalized-plan/index.js",
        MINIPROGRAM_ROOT / "subpackages/tools/pages/personalized-plan/index.wxml",
        MINIPROGRAM_ROOT / "subpackages/tools/pages/personalized-plan/index.wxss",
        MINIPROGRAM_ROOT / "subpackages/tools/pages/goal-setting/index.js",
        MINIPROGRAM_ROOT / "subpackages/tools/pages/goal-setting/index.wxml",
        MINIPROGRAM_ROOT / "subpackages/tools/pages/goal-setting/index.wxss",
        Path(__file__).resolve(),
    ]
    for path in whitelisted:
        raw_bytes = path.read_bytes()
        assert b"\r\n" not in raw_bytes, f"CRLF detected in {path}"

    # Main package byte budget <= 1,450,000 B
    manifest = json.loads((MINIPROGRAM_ROOT / "app.json").read_text(encoding="utf-8"))
    sub_roots = [pkg["root"].strip("/") + "/" for pkg in manifest.get("subpackages", [])]
    main_bytes = sum(
        p.stat().st_size
        for p in MINIPROGRAM_ROOT.rglob("*")
        if p.is_file() and not any(p.relative_to(MINIPROGRAM_ROOT).as_posix().startswith(r) for r in sub_roots)
    )
    assert main_bytes <= 1_450_000, f"Main package budget exceeded: {main_bytes} B > 1,450,000 B"

    # WXSS token guardrails
    hex_re = re.compile(r"#[0-9a-fA-F]{3,8}\b")
    grad_re = re.compile(r"(?:linear|radial)-gradient\s*\(", re.I)
    small_font_re = re.compile(r"font-size\s*:\s*([01]?\d|2[0-5])\s*rpx", re.I)
    heavy_weight_re = re.compile(r"font-weight\s*:\s*(700|800|900|bold)\b", re.I)
    for rel in (
        "subpackages/tools/pages/personalized-plan/index.wxss",
        "subpackages/tools/pages/goal-setting/index.wxss",
    ):
        clean = re.sub(r"/\*[\s\S]*?\*/", "", (MINIPROGRAM_ROOT / rel).read_text(encoding="utf-8"))
        assert not hex_re.search(clean), f"Raw hex color in {rel}"
        assert not grad_re.search(clean), f"Gradient in {rel}"
        assert not small_font_re.search(clean), f"Small font in {rel}"
        assert not heavy_weight_re.search(clean), f"Heavy weight in {rel}"

    # WXML guardrails for personalized-plan & goal-setting
    pp_wxml = (MINIPROGRAM_ROOT / "subpackages/tools/pages/personalized-plan/index.wxml").read_text(encoding="utf-8")
    pp_clean = re.sub(r"<!--[\s\S]*?-->", "", pp_wxml)
    for forbidden in (
        "4 周陪伴轨道",
        "W1",
        "W2",
        "W3",
        "W4",
        "L0",
        "L1",
        "L2",
        "L3",
        "CL-0",
        "LF-",
        "·",
        "连续打卡",
        "打卡连胜",
        "全勤",
        "徽章",
        "降低标准",
        "别那么要强",
        "知足就好",
        "灾难分",
        "匿名社区",
        "亲子打分",
        "免费紧急",
        "免费热线",
        "免费拨打",
    ):
        assert forbidden not in pp_clean, f"Forbidden token {forbidden!r} in personalized-plan/index.wxml"

    assert "<!-- 视图二：" in pp_wxml
    assert pp_wxml.index('data-tab="rhythm"') < pp_wxml.index('data-tab="review"')
    assert "7 / 30 / 90 天可视化模式图谱" in pp_wxml
    assert "当前关注能力" in pp_wxml
    assert "情境锚点工具箱" in pp_wxml
    assert "手边 1–3 张顺手卡" in pp_wxml
    assert "更多节奏与微信提醒" in pp_wxml

    goal_wxml = (MINIPROGRAM_ROOT / "subpackages/tools/pages/goal-setting/index.wxml").read_text(encoding="utf-8")
    goal_clean = re.sub(r"<!--[\s\S]*?-->", "", goal_wxml)
    assert "goal-step__number" not in goal_wxml
    assert goal_wxml.count('role="heading" aria-level="2"') == 4
    assert "同时存进我的情境锚点库" in goal_wxml
    assert "继续去记一件事" in goal_wxml
    for forbidden in ("·", "连续打卡", "打卡连胜", "徽章", "免费紧急", "免费热线", "免费拨打", "降低标准", "灾难分"):
        assert forbidden not in goal_clean, f"Forbidden token {forbidden!r} in goal-setting/index.wxml"
