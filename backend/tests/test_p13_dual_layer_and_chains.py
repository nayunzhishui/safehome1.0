# Author: Antigravity | Date: 2026-12-10 | Tool created by Antigravity
"""Stage 13 P13-01 tests: dual-layer architecture, universal specialty hall & auditable bridges."""

from __future__ import annotations

import json
from pathlib import Path
import re
import subprocess


ROOT = Path(__file__).resolve().parents[2]
MINIPROGRAM = ROOT / "apps" / "miniprogram"


def _read(relative_path: str) -> str:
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


def test_specialty_registry_single_source_and_all_bridge_rules():
    script = r"""
const assert = require("node:assert/strict");
const registry = require("./apps/miniprogram/utils/specialtyRegistry");

// 1. Single-source flagship 4-week cadence
assert.equal(registry.FLAGSHIP_WEEKS.length, 4);
assert.deepEqual(
  registry.FLAGSHIP_WEEKS.map((w) => w.workshop),
  ["referee", "pie", "experiment", "up"],
);
for (const w of registry.FLAGSHIP_WEEKS) {
  assert.ok(!JSON.stringify(w).includes("·"), "No middle-dot in flagship weeks");
}

// 2. Two universal specialty groups with all 4 parallel self-growth items
assert.equal(registry.SPECIALTY_GROUPS.length, 2);
const parenting = registry.SPECIALTY_GROUPS.find((g) => g.id === "parenting");
const selfGrowth = registry.SPECIALTY_GROUPS.find((g) => g.id === "self_growth");
assert.equal(parenting.title, "养育与家庭专题");
assert.equal(selfGrowth.title, "自我关怀与成长专题");
assert.equal(parenting.flagship.topicUrl, "/pages/hot-topics/index?tab=topic&mode=standalone");
assert.equal(parenting.flagship.selfCheckUrl, "/subpackages/ta/pages/therapeutic-assessment-issue/index?mode=self_check");
assert.equal(parenting.flagship.workshopUrl, "/subpackages/workshops/pages/workshop-hub/index");

assert.equal(selfGrowth.items.length, 4);
assert.deepEqual(
  selfGrowth.items.map((item) => [item.title, item.badge]),
  [
    ["考试焦虑下的自我关怀书写", "备考减压"],
    ["学业压力与睡眠健康促进", "睡眠节律"],
    ["亲密关系中的自我成长书写", "关系成长"],
    ["关系探索试点", "五阶探索"],
  ],
);
for (const item of selfGrowth.items) {
  assert.ok(item.fitFor && item.duration && item.url);
  assert.ok(!JSON.stringify(item).includes("·"));
}

// 3. Home specialty card formally open in develop / trial / release
const devCard = registry.resolveHomeSpecialtyCard("develop");
assert.equal(devCard.stampText, "4周专题");
assert.equal(devCard.url, "/pages/hot-topics/index?tab=topic&mode=standalone");
assert.equal(devCard.isFallbackHall, false);

const trialCard = registry.resolveHomeSpecialtyCard("trial");
assert.equal(trialCard.stampText, "4周专题");
assert.equal(trialCard.url, "/pages/hot-topics/index?tab=topic&mode=standalone");

const releaseCard = registry.resolveHomeSpecialtyCard("release");
assert.equal(releaseCard.stampText, "4周专题");
assert.equal(releaseCard.url, "/pages/hot-topics/index?tab=topic&mode=standalone");
assert.equal(releaseCard.isFallbackHall, false);

// 4. All 6 auditable bridge rules
const requiredFields = ["ruleId", "badge", "title", "reason", "ctaLabel", "url"];
function assertBridgeShape(bridge, expectedRuleId) {
  assert.ok(bridge, `Expected bridge ${expectedRuleId}`);
  assert.equal(bridge.ruleId, expectedRuleId);
  for (const field of requiredFields) {
    assert.equal(typeof bridge[field], "string");
    assert.ok(bridge[field].length > 0, `${expectedRuleId}.${field} must be non-empty`);
    assert.ok(!bridge[field].includes("·"), `${expectedRuleId}.${field} must not contain middle-dot`);
  }
}

// bridge_pp_triage (open in develop & release)
for (const cid of ["CL-01", "CL-05", "CL-07"]) {
  for (const env of ["develop", "release"]) {
    const b = registry.resolveSpecialtyBridge({ source: "triage", clusterId: cid, riskLevel: "low", envVersion: env });
    assertBridgeShape(b, "bridge_pp_triage");
    assert.equal(b.url, "/pages/hot-topics/index?tab=topic&mode=standalone");
  }
}
assert.equal(registry.resolveSpecialtyBridge({ source: "triage", clusterId: "CL-02", riskLevel: "low", envVersion: "develop" }), null);

// bridge_pp_assessment (open in trial & release)
for (const wid of [
  "parental_burnout_pba",
  "self_compassion_scs_cn",
  "parent_reflective_functioning_prfq",
  "rfq8_reflective_functioning",
]) {
  for (const env of ["trial", "release"]) {
    const b = registry.resolveSpecialtyBridge({ source: "assessment", worksheetId: wid, dimension: "自我友善", riskLevel: "low", envVersion: env });
    assertBridgeShape(b, "bridge_pp_assessment");
    assert.ok(b.reason.includes("自我友善"));
    assert.equal(b.url, "/pages/hot-topics/index?tab=topic&mode=standalone");
  }
}

// bridge_sleep (worksheet + scene, open in release)
for (const env of ["develop", "release"]) {
  const byWs = registry.resolveSpecialtyBridge({ source: "assessment", worksheetId: "sleep_isi_psqi", riskLevel: "low", envVersion: env });
  assertBridgeShape(byWs, "bridge_sleep");
  assert.equal(byWs.url, "/subpackages/tools/pages/program-detail/index?id=academic_pressure_sleep_health");

  const byScene = registry.resolveSpecialtyBridge({ source: "diary", scene: "睡前冲突", riskLevel: "low", envVersion: env });
  assertBridgeShape(byScene, "bridge_sleep");
  assert.equal(byScene.url, "/subpackages/tools/pages/program-detail/index?id=academic_pressure_sleep_health");
}

// bridge_exam (worksheets + scene, open in release)
for (const env of ["develop", "release"]) {
  for (const wid of ["academic_buoyancy_4", "study_engagement_uwes_s_17"]) {
    const b = registry.resolveSpecialtyBridge({ source: "assessment", worksheetId: wid, riskLevel: "low", envVersion: env });
    assertBridgeShape(b, "bridge_exam");
    assert.equal(b.url, "/subpackages/tools/pages/program-detail/index?id=self_compassion_exam_anxiety");
  }
  const byScene = registry.resolveSpecialtyBridge({ source: "diary", scene: "考试压力大", riskLevel: "low", envVersion: env });
  assertBridgeShape(byScene, "bridge_exam");
}

// bridge_relationship (worksheets, open in release)
for (const env of ["develop", "release"]) {
  for (const wid of [
    "regulatory_focus_relationship_18",
    "micro_ysq_relationship_18",
    "relationship_initiation_intention_action",
  ]) {
    const b = registry.resolveSpecialtyBridge({ source: "assessment", worksheetId: wid, riskLevel: "low", envVersion: env });
    assertBridgeShape(b, "bridge_relationship");
    assert.equal(b.url, "/subpackages/pilot/pages/relationship-pilot/index");
  }
}

// bridge_pp_diary (scenes open in develop & release)
for (const scene of ["作业拖延", "忍不住自责", "又发火了"]) {
  for (const env of ["develop", "release"]) {
    const b = registry.resolveSpecialtyBridge({ source: "diary", scene, riskLevel: "low", envVersion: env });
    assertBridgeShape(b, "bridge_pp_diary");
    assert.equal(b.url, "/pages/hot-topics/index?tab=topic&mode=standalone");
  }
}

// 5. High-risk hard fuse across ALL rules (both develop & release)
const sampleInputs = [
  { source: "triage", clusterId: "CL-07", envVersion: "develop" },
  { source: "triage", clusterId: "CL-07", envVersion: "release" },
  { source: "assessment", worksheetId: "parental_burnout_pba", envVersion: "develop" },
  { source: "assessment", worksheetId: "parental_burnout_pba", envVersion: "release" },
  { source: "assessment", worksheetId: "sleep_isi_psqi", envVersion: "develop" },
  { source: "assessment", worksheetId: "academic_buoyancy_4", envVersion: "develop" },
  { source: "assessment", worksheetId: "regulatory_focus_relationship_18", envVersion: "develop" },
  { source: "diary", scene: "作业拖延", envVersion: "develop" },
  { source: "diary", scene: "作业拖延", envVersion: "release" },
];
for (const riskLevel of ["high", "crisis", "elevated_crisis", "HIGH"]) {
  for (const payload of sampleInputs) {
    assert.equal(registry.resolveSpecialtyBridge({ ...payload, riskLevel }), null);
  }
}

// 6. Unmatched / empty input returns null
assert.equal(registry.resolveSpecialtyBridge(null), null);
assert.equal(registry.resolveSpecialtyBridge({}), null);
assert.equal(registry.resolveSpecialtyBridge({ source: "assessment", worksheetId: "emotion_regulation_erq", riskLevel: "low" }), null);
assert.equal(registry.resolveSpecialtyBridge({ source: "diary", scene: "出门准备", riskLevel: "low" }), null);
"""
    _run_node(script)


def test_pages_runtime_universal_hall_and_bridge_wiring():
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
  showToast() {},
  vibrateShort() {},
  navigateTo: (opts) => navigations.push(opts.url),
  redirectTo: (opts) => navigations.push(opts.url),
  switchTab: (opts) => navigations.push(opts.url),
};

const auth = {
  getAuthUser: () => ({ id: "u-parent", role: "parent" }),
  isLoggedIn: () => true,
  captureAuthSession: () => ({ userId: "u-parent", token: "tok" }),
  isCurrentAuthSession: () => true,
};
const safety = { applyRiskAssessment() {} };
let mockApi = {};

function loadPage(relative) {
  const filename = path.resolve("apps/miniprogram", relative);
  const nativeRequire = createRequire(filename);
  let definition;
  const context = {
    wx, console, Date, Promise,
    Page: (v) => { definition = v; },
    require(name) {
      if (name.endsWith("/services/api")) return { createSafeHomeApi: () => mockApi };
      if (name.endsWith("/utils/authGuard")) return auth;
      if (name.endsWith("/utils/safetyState")) return safety;
      if (name.endsWith("/utils/companionGuides")) return { fetchScaleExplainer: async () => null };
      if (name.endsWith("/utils/emotion-insights-view")) return { buildEmotionInsightsView: () => null };
      if (name.endsWith("/utils/assessment-dimension-visualization")) return { buildDimensionVisualization: () => ({ dimensions: [], composites: [] }) };
      return nativeRequire(name);
    },
  };
  vm.runInNewContext(fs.readFileSync(filename, "utf8"), context, { filename });
  const page = { ...definition, data: JSON.parse(JSON.stringify(definition.data || {})) };
  page.setData = (values, cb) => { Object.assign(page.data, values); if (cb) cb(); };
  return page;
}

(async () => {
  // 1. program-list exposes both partitions unconditionally to all users
  const hall = loadPage("subpackages/tools/pages/program-list/index.js");
  hall.onLoad();
  assert.equal(hall.data.parentingGroup.title, "养育与家庭专题");
  assert.equal(hall.data.selfGrowthGroup.title, "自我关怀与成长专题");
  assert.equal(hall.data.flagshipWeeks.length, 4);
  assert.equal(hall.data.selfGrowthPrograms.length, 4);
  assert.equal("isStudent" in hall.data, false);
  assert.equal("studentSectionOpen" in hall.data, false);
  hall.openPerfectionismTopic();
  assert.equal(navigations.at(-1), "/pages/hot-topics/index?tab=topic&mode=standalone");
  hall.openCourses();
  assert.equal(navigations.at(-1), "/subpackages/pilot/pages/course/index");

  // 2. feedback-result: diary scene bridge + high-risk fuse
  mockApi = {
    listCards: async () => ({ items: [] }),
    generateFeedback: async () => ({
      id: "fb-1",
      risk_level: "low",
      supportive_feedback: "先稳住。",
      emotion_overview: { primary_emotion: "自责", intensity_text: "6/10", scene: "作业拖延" },
      training_recommendation_rules: [],
    }),
  };
  const fbLow = loadPage("pages/feedback-result/index.js");
  fbLow.onLoad({ diary_id: "d-1" });
  for (let i = 0; i < 20; i += 1) await Promise.resolve();
  assert.equal(fbLow.data.isHighRisk, false);
  assert.equal(fbLow.data.specialtyBridge.ruleId, "bridge_pp_diary");
  navigations.length = 0;
  fbLow.openSpecialtyBridge();
  assert.equal(navigations[0], "/pages/hot-topics/index?tab=topic&mode=standalone");

  mockApi.generateFeedback = async () => ({
    id: "fb-hi",
    risk_level: "high",
    supportive_feedback: "请先联系现实支持。",
    emotion_overview: { primary_emotion: "绝望", intensity_text: "10/10", scene: "作业拖延" },
    training_recommendation_rules: [],
  });
  const fbHigh = loadPage("pages/feedback-result/index.js");
  fbHigh.onLoad({ diary_id: "d-hi" });
  for (let i = 0; i < 20; i += 1) await Promise.resolve();
  assert.equal(fbHigh.data.isHighRisk, true);
  assert.equal(fbHigh.data.specialtyBridge, null);
  navigations.length = 0;
  fbHigh.openSpecialtyBridge();
  assert.equal(navigations.length, 0);

  // 3. assessment-result: worksheet bridge + high-risk fuse
  mockApi = {
    listCards: async () => ({ items: [] }),
    getAssessment: async (id) => ({ id, title: "量表", questions: [] }),
    getAssessmentExploratoryAnalysis: async () => null,
    getAssessmentResultsHistory: async () => null,
    getAssessmentProfilePosition: async () => null,
    getAssessmentResult: async () => ({
      id: "ar-1",
      worksheet_id: "parental_burnout_pba",
      worksheet_title: "父母养育倦怠量表",
      scores_json: JSON.stringify({ dimensions: [{ key: "exhaustion", label: "情绪耗竭", score: 12 }], risk: { risk_level: "low" } }),
    }),
  };
  const arLow = loadPage("pages/assessment-result/index.js");
  arLow.onLoad({ id: "ar-1", worksheet_id: "parental_burnout_pba" });
  for (let i = 0; i < 30; i += 1) await Promise.resolve();
  assert.equal(arLow.data.highRisk, false);
  assert.equal(arLow.data.specialtyBridge.ruleId, "bridge_pp_assessment");
  navigations.length = 0;
  arLow.openSpecialtyBridge();
  assert.equal(navigations[0], "/pages/hot-topics/index?tab=topic&mode=standalone");

  mockApi.getAssessmentResult = async () => ({
    id: "ar-hi",
    worksheet_id: "parental_burnout_pba",
    worksheet_title: "父母养育倦怠量表",
    scores_json: JSON.stringify({ dimensions: [], risk: { risk_level: "high" } }),
  });
  const arHigh = loadPage("pages/assessment-result/index.js");
  arHigh.onLoad({ id: "ar-hi", worksheet_id: "parental_burnout_pba" });
  for (let i = 0; i < 30; i += 1) await Promise.resolve();
  assert.equal(arHigh.data.highRisk, true);
  assert.equal(arHigh.data.specialtyBridge, null);
  navigations.length = 0;
  arHigh.openSpecialtyBridge();
  assert.equal(navigations.length, 0);
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
"""
    _run_node(script)


def test_dual_layer_pages_static_ui_and_hierarchy_contracts():
    # 1. Home page dual-layer presentation
    home_wxml = _read("pages/home/index.wxml")
    home_wxss = _read("pages/home/index.wxss")
    assert '<p3-section-header title="一般性日常工具" />' in home_wxml
    assert '<p3-section-header title="特异性专题" />' in home_wxml
    assert home_wxml.index("一般性日常工具") < home_wxml.index("特异性专题")
    assert "<journal-stamp" in home_wxml
    assert "查看全部特异性专题 ›" in home_wxml
    assert "home-explore" not in home_wxml
    assert "home-explore" not in home_wxss
    assert "border-radius: var(--p3-radius-sheet)" in home_wxss

    # 2. Training page explicit two layers & deduplicated top capsules
    training_wxml = _read("pages/training/index.wxml")
    training_js = _read("pages/training/index.js")
    assert '<p3-section-header title="特异性专题" />' in training_wxml
    assert '<p3-section-header title="一般性情绪能力" />' in training_wxml
    assert training_wxml.index("特异性专题") < training_wxml.index("一般性情绪能力")
    for text in (
        "养育旗舰",
        "松动完美",
        "全员可见",
        "专项陪伴大厅",
        "松动完美互动工坊",
        "2 分钟九宫格自查",
        "家长知识卡画册",
        "主题音视频短课",
        "支持性评估",
        "个人练习计划",
    ):
        assert text in training_wxml
    assert "training-tools" not in training_wxml
    assert "记一件事" not in training_wxml
    assert "openDiaryForm" not in training_js
    assert training_wxml.count("p3-btn--primary") == 1

    # 3. Universal specialty hall (program-list)
    hall_wxml = _read("subpackages/tools/pages/program-list/index.wxml")
    hall_js = _read("subpackages/tools/pages/program-list/index.js")
    assert "specialtyRegistry" in hall_js
    assert "isStudent" not in hall_wxml and "isStudent" not in hall_js
    assert "studentSectionOpen" not in hall_wxml and "studentSectionOpen" not in hall_js
    assert "journal-pill" in hall_wxml
    assert "前往主题音视频短课 ›" in hall_wxml
    assert '<p3-section-header title="主题音视频短课" />' not in hall_wxml
    assert hall_wxml.count("p3-btn--primary") == 1

    # 4. Feedback-result & assessment-result auditable bridge cards
    fb_wxml = _read("pages/feedback-result/index.wxml")
    ar_wxml = _read("pages/assessment-result/index.wxml")
    assert 'wx:if="{{!isHighRisk && specialtyBridge}}"' in fb_wxml
    assert "{{specialtyBridge.reason}}" in fb_wxml
    assert 'bindtap="openSpecialtyBridge"' in fb_wxml
    assert 'wx:if="{{!highRisk && specialtyBridge}}"' in ar_wxml
    assert "{{specialtyBridge.reason}}" in ar_wxml
    assert 'bindtap="openSpecialtyBridge"' in ar_wxml

    # 5. Strict visual token guardrails across all 5 modified pages
    hex_re = re.compile(r"#[0-9a-fA-F]{3,8}\b")
    grad_re = re.compile(r"(?:linear|radial)-gradient\s*\(", re.I)
    small_font_re = re.compile(r"font-size\s*:\s*([01]?\d|2[0-5])\s*rpx", re.I)
    heavy_weight_re = re.compile(r"font-weight\s*:\s*(700|800|900|bold)\b", re.I)
    for rel in (
        "pages/home/index.wxss",
        "pages/training/index.wxss",
        "subpackages/tools/pages/program-list/index.wxss",
        "pages/feedback-result/index.wxss",
        "pages/assessment-result/index.wxss",
    ):
        clean_wxss = re.sub(r"/\*[\s\S]*?\*/", "", _read(rel))
        assert not hex_re.search(clean_wxss), f"Raw hex color in {rel}"
        assert not grad_re.search(clean_wxss), f"Gradient in {rel}"
        assert not small_font_re.search(clean_wxss), f"Small font in {rel}"
        assert not heavy_weight_re.search(clean_wxss), f"Heavy font in {rel}"

    # 6. App manifest invariants: 3 tabs / 16 main pages
    app_json = json.loads(_read("app.json"))
    assert len(app_json["tabBar"]["list"]) == 3
    assert len(app_json["pages"]) == 16


def test_p13_02_runtime_dual_state_isolation_plan_defaults_profile_and_settings_tabs():
    script = r"""
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { createRequire } = require("node:module");

const navigations = [];
const redirects = [];
const navTitles = [];
const toasts = [];
const storage = new Map();
let failNextNavigate = false;

const wx = {
  getStorageSync: (k) => storage.get(k) ?? "",
  setStorageSync: (k, v) => storage.set(k, v),
  removeStorageSync: (k) => storage.delete(k),
  showToast: (opts) => toasts.push(opts),
  vibrateShort() {},
  pageScrollTo() {},
  setNavigationBarTitle: (opts) => navTitles.push(opts.title),
  navigateTo: (opts) => {
    if (failNextNavigate) {
      failNextNavigate = false;
      if (opts.fail) opts.fail(new Error("nav_fail"));
      return;
    }
    navigations.push(opts.url);
  },
  redirectTo: (opts) => redirects.push(opts.url),
  switchTab: (opts) => navigations.push(opts.url),
};

const auth = {
  getAuthUser: () => ({ id: "u-parent", role: "parent" }),
  isLoggedIn: () => true,
  requireLogin: () => true,
  logout() {},
  captureAuthSession: () => ({ userId: "u-parent", token: "tok" }),
  isCurrentAuthSession: () => true,
};
const safety = {
  applyRiskAssessment() {},
  isCommerceSuppressed: () => false,
  subscribe: () => () => {},
};
let mockApi = {};

function loadPage(relative) {
  const filename = path.resolve("apps/miniprogram", relative);
  const nativeRequire = createRequire(filename);
  let definition;
  const context = {
    wx, console, Date, Promise, setTimeout, clearTimeout,
    Page: (v) => { definition = v; },
    require(name) {
      if (name.endsWith("/services/api")) return { createSafeHomeApi: () => mockApi };
      if (name.endsWith("/services/minorSafeguardsApi")) {
        return {
          bindStudent: async () => ({}),
          confirmAge: async () => ({}),
          createFamilyBindCode: async () => ({ bind_code: "1234567890", expires_at: "2026-12-31" }),
          getMinorSafeguardStatus: async () => ({ status: "age_verified" }),
          listFamilyMembers: async () => ({ items: [] }),
          updateChildAssent: async () => ({}),
          updateGuardianConsent: async () => ({}),
        };
      }
      if (name.endsWith("/utils/authGuard")) return auth;
      if (name.endsWith("/utils/safetyState")) return safety;
      if (name.endsWith("/utils/nav-metrics")) return { navMetrics: () => ({ offset: 0, navBottom: 88, statusBar: 44 }), FIGMA_NAV_BOTTOM: 88 };
      if (name.endsWith("/utils/commerce")) return { getPlatform: () => "android" };
      if (name.endsWith("/utils/wechatProfile")) return { localDisplayIdentity: (u, fb) => ({ nickname: fb, avatarPath: "" }) };
      if (name.endsWith("/utils/perfectionismFlow")) {
        const pfFile = nativeRequire.resolve(name);
        const pfMod = { exports: {} };
        vm.runInNewContext(fs.readFileSync(pfFile, "utf8"), {
          wx, Date, module: pfMod,
          require(inner) {
            if (inner === "./authGuard") return auth;
            return createRequire(pfFile)(inner);
          },
        }, { filename: pfFile });
        return pfMod.exports;
      }
      if (name.endsWith("/utils/companionGuides")) {
        const cgFile = nativeRequire.resolve(name);
        const cgMod = { exports: {} };
        vm.runInNewContext(fs.readFileSync(cgFile, "utf8"), {
          wx, console, Date, Promise, setTimeout, clearTimeout, setInterval, clearInterval,
          module: cgMod, require: createRequire(cgFile),
        }, { filename: cgFile });
        return cgMod.exports;
      }
      return nativeRequire(name);
    },
  };
  vm.runInNewContext(fs.readFileSync(filename, "utf8"), context, { filename });
  const page = { ...definition, data: JSON.parse(JSON.stringify(definition.data || {})) };
  page.setData = (values, cb) => { Object.assign(page.data, values); if (cb) cb(); };
  return page;
}

const settle = async () => { for (let i = 0; i < 30; i += 1) await Promise.resolve(); };

(async () => {
  // 1. hot-topics dual-mode pure isolation
  mockApi = {
    getContentLibrary: async () => ({
      knowledge_cards: [
        { id: "K-01", scene: "作业拖延", title: "通用卡一", body: "正文一" },
        { id: "K-53", scene: "养育完美主义", title: "专题卡一", body: "专题正文一" },
        { id: "K-54", scene: "养育完美主义", title: "专题卡二", body: "专题正文二" },
        { id: "K-55", scene: "养育完美主义", title: "专题卡三", body: "专题正文三" },
      ],
      stories: [{ id: "S-01", tag: "作业", title: "陪伴故事一", summary: "摘要" }],
    }),
    getPhraseLibrary: async () => ({
      scenes: ["作业拖延"],
      phrases: [{ id: "P-1", scene: "作业拖延", group: "温和开口", text: "我们先做一小步" }],
      swaps: [{ id: "SW-1", scene: "作业拖延", raw_phrase: "快写！", better_phrase: "我们先做一小步" }],
      parent_voices: [],
    }),
    getContentMapNextStep: async () => ({ next: [] }),
    buildPosterImageUrl: () => "",
  };

  for (const trigger of [{ mode: "standalone" }, { mode: "perfectionism_topic" }, { tab: "topic" }]) {
    navTitles.length = 0;
    const topicPage = loadPage("pages/hot-topics/index.js");
    topicPage.onLoad(trigger);
    await settle();
    assert.equal(topicPage.data.standaloneTopicMode, true);
    assert.equal(topicPage.data.activeTab, "topic");
    assert.equal(navTitles.at(-1), "松动完美");

    // Cannot switch to general stories or phrases in standalone mode
    topicPage.switchTab({ currentTarget: { dataset: { tab: "stories" } } });
    assert.equal(topicPage.data.activeTab, "topic");
    topicPage.switchTab({ currentTarget: { dataset: { tab: "phrases" } } });
    assert.equal(topicPage.data.activeTab, "topic");

    // In-topic card reader returns directly to topic home
    topicPage.openTopicCard({ currentTarget: { dataset: { id: "K-53" } } });
    assert.equal(topicPage.data.activeTab, "cards");
    assert.equal(topicPage.data.cardReaderOpen, true);
    assert.equal(topicPage.data.topicCardReturnTarget, "topic");
    assert.equal(topicPage.data.visibleCards.every((c) => c.id !== "K-01"), true);
    topicPage.closeCardReader();
    assert.equal(topicPage.data.activeTab, "topic");
    assert.equal(topicPage.data.cardReaderOpen, false);

    // 12-card topic gallery returns to topic home, reader inside gallery returns to gallery
    topicPage.openAllTopicCards();
    assert.equal(topicPage.data.activeTab, "cards");
    assert.equal(topicPage.data.cardReaderOpen, false);
    assert.equal(topicPage.data.topicCardReturnTarget, "gallery");
    assert.equal(topicPage.data.visibleCards.length, 3);
    topicPage.selectCard({ currentTarget: { dataset: { id: "K-54" } } });
    assert.equal(topicPage.data.cardReaderOpen, true);
    topicPage.closeCardReader();
    assert.equal(topicPage.data.activeTab, "cards");
    assert.equal(topicPage.data.cardReaderOpen, false);
    topicPage.backToStandaloneTopic();
    assert.equal(topicPage.data.activeTab, "topic");

    // Standalone action card routes
    navigations.length = 0;
    topicPage.startPerfectionismSelfCheck();
    topicPage.openPerfectionismWorkshop();
    topicPage.openPerfectionismReview();
    assert.deepEqual(navigations, [
      "/subpackages/ta/pages/therapeutic-assessment-issue/index?mode=self_check",
      "/subpackages/workshops/pages/workshop-hub/index",
      "/subpackages/tools/pages/personalized-plan/index?tab=review",
    ]);
    topicPage.onUnload();
  }

  // General content library mode: no-param defaults to cards, 3 tabs only, topic rejected
  navTitles.length = 0;
  const libPage = loadPage("pages/hot-topics/index.js");
  libPage.onLoad({});
  await settle();
  assert.equal(libPage.data.standaloneTopicMode, false);
  assert.equal(libPage.data.activeTab, "cards");
  assert.equal(navTitles.at(-1), "家长内容库");
  libPage.switchTab({ currentTarget: { dataset: { tab: "topic" } } });
  assert.equal(libPage.data.activeTab, "cards");
  libPage.switchTab({ currentTarget: { dataset: { tab: "stories" } } });
  assert.equal(libPage.data.activeTab, "stories");
  libPage.switchTab({ currentTarget: { dataset: { tab: "phrases" } } });
  assert.equal(libPage.data.activeTab, "phrases");
  libPage.onUnload();

  // 2. personalized-plan default rhythm vs explicit ?tab=review
  mockApi = {
    getTrainingPlan: async () => ({ has_assessment: false, plan_items: [] }),
    listCheckins: async () => ({ items: [] }),
    getPerfectionismState: async () => ({ state: {}, version: 0 }),
    getNotificationConfig: async () => ({ available: false }),
    getAuthCapabilities: async () => ({ commerce_enabled: false }),
  };
  navTitles.length = 0;
  const planDefault = loadPage("subpackages/tools/pages/personalized-plan/index.js");
  planDefault.onLoad({});
  assert.equal(planDefault.data.viewTab, "rhythm");
  assert.equal(navTitles.at(-1), "个人练习计划");
  navigations.length = 0;
  planDefault.openGoalSetting();
  assert.equal(navigations[0], "/subpackages/tools/pages/goal-setting/index");
  planDefault.switchViewTab({ currentTarget: { dataset: { tab: "review" } } });
  assert.equal(planDefault.data.viewTab, "review");
  assert.equal(navTitles.at(-1), "这两周复盘");
  planDefault.onUnload();

  const planReview = loadPage("subpackages/tools/pages/personalized-plan/index.js");
  planReview.onLoad({ tab: "review" });
  assert.equal(planReview.data.viewTab, "review");
  assert.equal(navTitles.at(-1), "这两周复盘");
  planReview.onUnload();

  // 3. weekly-report hands off to growth-dashboard with fail fallback
  const weekly = loadPage("pages/weekly-report/index.js");
  navigations.length = 0;
  weekly.openGrowthDashboard();
  assert.equal(navigations[0], "/subpackages/tools/pages/growth-dashboard/index");
  toasts.length = 0;
  failNextNavigate = true;
  weekly.openGrowthDashboard();
  assert.ok(toasts.length >= 1);

  // 4. profile slimmed to 3 groups, <= 12 entries, zero dead links, safety fallbackRedirect
  const appJson = JSON.parse(fs.readFileSync("apps/miniprogram/app.json", "utf8"));
  const whitelist = new Set([
    ...appJson.pages.map((p) => "/" + p),
    ...appJson.subpackages.flatMap((pkg) => pkg.pages.map((p) => "/" + pkg.root + "/" + p)),
  ]);
  const profile = loadPage("pages/profile/index.js");
  assert.equal(profile.data.entryGroups.length, 3);
  const allEntries = profile.data.entryGroups.flatMap((g) => g.entries);
  assert.ok(allEntries.length <= 12 && allEntries.length >= 10, `Unexpected entry count: ${allEntries.length}`);
  const urls = allEntries.map((e) => e.url);
  for (const url of urls) {
    const cleanRoute = url.split("?")[0];
    assert.ok(whitelist.has(cleanRoute), `Dead link in profile: ${url}`);
  }
  assert.equal(urls.some((u) => u.includes("growth-dashboard")), false);
  assert.equal(urls.some((u) => u.includes("goal-setting")), false);
  assert.ok(urls.includes("/subpackages/tools/pages/settings-detail/index?type=protection"));
  assert.ok(urls.includes("/subpackages/tools/pages/settings-detail/index?type=privacy"));
  assert.ok(urls.includes("/pages/emergency-guide/index"));

  // Safety entry falls back to redirectTo when navigateTo fails
  const safetyGroup = profile.data.entryGroups.find((g) => g.entries.some((e) => e.isSafety));
  const safetyIndex = safetyGroup.entries.findIndex((e) => e.isSafety);
  redirects.length = 0;
  failNextNavigate = true;
  profile.openEntry({ currentTarget: { dataset: { group: safetyGroup.key, index: safetyIndex } } });
  assert.equal(redirects[0], "/pages/emergency-guide/index");

  // 5. settings-detail 4-tab in-page switch & direct param compatibility
  let privacyLoads = 0;
  mockApi = {
    listPrivacyRequests: async () => { privacyLoads += 1; return { items: [] }; },
    getPrivacySelfDeleteStatus: async () => ({ status: "none" }),
  };
  for (const directType of ["protection", "consent", "privacy", "boundary"]) {
    const sd = loadPage("subpackages/tools/pages/settings-detail/index.js");
    sd.onLoad({ type: directType });
    assert.equal(sd.data.noticeType, directType);
    assert.equal(sd.data.showNoticeTabs, true);
    assert.equal(sd.data.noticeTabs.length, 4);
  }
  const sdSwitch = loadPage("subpackages/tools/pages/settings-detail/index.js");
  sdSwitch.onLoad({ type: "protection" });
  sdSwitch.switchNoticeTab({ currentTarget: { dataset: { type: "consent" } } });
  assert.equal(sdSwitch.data.noticeType, "consent");
  assert.equal(sdSwitch.data.notice.kicker, "知情与边界");
  sdSwitch.switchNoticeTab({ currentTarget: { dataset: { type: "privacy" } } });
  await settle();
  assert.equal(sdSwitch.data.noticeType, "privacy");
  assert.ok(privacyLoads >= 1);
  sdSwitch.switchNoticeTab({ currentTarget: { dataset: { type: "boundary" } } });
  assert.equal(sdSwitch.data.noticeType, "boundary");
  assert.equal(sdSwitch.data.notice.kicker, "工具边界");

  const sdAgreement = loadPage("subpackages/tools/pages/settings-detail/index.js");
  sdAgreement.onLoad({ type: "agreement" });
  assert.equal(sdAgreement.data.noticeType, "agreement");
  assert.equal(sdAgreement.data.showNoticeTabs, false);
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
"""
    _run_node(script)


def test_p13_02_static_contracts_and_visual_guardrails():
    # 1. hot-topics dual-mode templates
    ht_wxml = _read("pages/hot-topics/index.wxml")
    assert 'wx:if="{{!standaloneTopicMode}}" class="topic-tabs"' in ht_wxml
    tabs_block = ht_wxml.split('class="topic-tabs"', 1)[1].split("</view>", 1)[0]
    assert 'data-tab="topic"' not in tabs_block
    assert "常见疑问" in tabs_block and "陪伴故事" in tabs_block and "说法速查" in tabs_block
    for text in (
        "开始 2 分钟九宫格自查",
        "直接进入互动工坊",
        "查看这两周专题复盘 ›",
        "返回《松动完美》专题",
        "查看全部 {{topicCardCount}} 张专题卡",
    ):
        assert text in ht_wxml

    # 2. weekly-report -> growth-dashboard quiet link
    wr_wxml = _read("pages/weekly-report/index.wxml")
    wr_js = _read("pages/weekly-report/index.js")
    assert "查看长期成长档案明细 ›" in wr_wxml
    assert 'bindtap="openGrowthDashboard"' in wr_wxml
    assert "/subpackages/tools/pages/growth-dashboard/index" in wr_js

    # 3. personalized-plan default rhythm order & callers
    pp_wxml = _read("subpackages/tools/pages/personalized-plan/index.wxml")
    pp_js = _read("subpackages/tools/pages/personalized-plan/index.js")
    assert pp_wxml.index('data-tab="rhythm"') < pp_wxml.index('data-tab="review"')
    assert "设定或调整陪伴目标" in pp_wxml
    assert 'viewTab: "rhythm"' in pp_js
    assert "/subpackages/tools/pages/personalized-plan/index?tab=rhythm" in _read("pages/training/index.js")
    assert "/subpackages/tools/pages/personalized-plan/index?tab=rhythm" in _read("components/deep-report-view/index.js")

    # 4. profile 3 groups & supervision assistant reachability
    prof_wxml = _read("pages/profile/index.wxml")
    prof_js = _read("pages/profile/index.js")
    assert "查看图谱与本周复盘" in prof_wxml
    assert "界面风格" in prof_wxml
    assert "研究者与督导工作台" in prof_wxml
    assert 'title: "我的记录与节奏"' in prof_js
    assert 'title: "支持与安全"' in prof_js
    assert 'title: "说明与隐私"' in prof_js
    assert "/subpackages/staff/pages/researcher-dashboard/index" in _read("subpackages/staff/pages/supervision/index.js")

    # 5. settings-detail 4-tab segment bar
    sd_wxml = _read("subpackages/tools/pages/settings-detail/index.wxml")
    assert 'wx:if="{{showNoticeTabs}}" class="sd-tabs"' in sd_wxml
    assert 'bindtap="switchNoticeTab"' in sd_wxml
    assert "safe-outline-button return-action" in sd_wxml

    # 6. Strict visual token guardrails across all P13-02 modified stylesheets
    hex_re = re.compile(r"#[0-9a-fA-F]{3,8}\b")
    grad_re = re.compile(r"(?:linear|radial)-gradient\s*\(", re.I)
    small_font_re = re.compile(r"font-size\s*:\s*([01]?\d|2[0-5])\s*rpx", re.I)
    heavy_weight_re = re.compile(r"font-weight\s*:\s*(700|800|900|bold)\b", re.I)
    for rel in (
        "pages/hot-topics/index.wxss",
        "pages/weekly-report/index.wxss",
        "pages/profile/index.wxss",
        "subpackages/tools/pages/personalized-plan/index.wxss",
        "subpackages/tools/pages/settings-detail/index.wxss",
    ):
        clean_wxss = re.sub(r"/\*[\s\S]*?\*/", "", _read(rel))
        assert not hex_re.search(clean_wxss), f"Raw hex color in {rel}"
        assert not grad_re.search(clean_wxss), f"Gradient in {rel}"
        assert not small_font_re.search(clean_wxss), f"Small font in {rel}"
        assert not heavy_weight_re.search(clean_wxss), f"Heavy font in {rel}"


def test_p13_03_instant_feedback_card_seven_page_coverage_and_visual_guardrails():
    expected_pages = {
        "pages/diary-form",
        "pages/training-card",
        "subpackages/ta/pages/therapeutic-assessment",
        "subpackages/ta/pages/therapeutic-assessment-issue",
        "subpackages/ta/pages/therapeutic-assessment-recent-event",
        "subpackages/tools/pages/program-detail",
        "subpackages/ta/pages/supportive-review-step",
    }

    registered_pages = set()
    mounted_pages = set()
    for json_path in sorted(MINIPROGRAM.rglob("index.json")):
        rel_dir = json_path.parent.relative_to(MINIPROGRAM).as_posix()
        if rel_dir.startswith("components/"):
            continue
        cfg = json.loads(json_path.read_text(encoding="utf-8-sig"))
        using = cfg.get("usingComponents") or {}
        if using.get("instant-feedback-card") == "/components/instant-feedback-card/index":
            registered_pages.add(rel_dir)
            wxml = (json_path.parent / "index.wxml").read_text(encoding="utf-8-sig")
            if "<instant-feedback-card" in wxml:
                mounted_pages.add(rel_dir)

    assert expected_pages <= registered_pages
    assert registered_pages == mounted_pages
    assert len(mounted_pages) >= 7

    # program-detail & supportive-review-step mount instant-feedback-card as single-layer sibling (not nested inside .journal-slip)
    pd_wxml = _read("subpackages/tools/pages/program-detail/index.wxml")
    sr_wxml = _read("subpackages/ta/pages/supportive-review-step/index.wxml")
    assert 'wx:if="{{!previewMode && instantFeedbackMode}}"' in pd_wxml
    assert 'bind:refine="onQualityRefine"' in pd_wxml
    assert 'bind:submitanyway="onQualitySubmitAnyway"' in pd_wxml
    assert 'bind:primaryaction="onFeedbackPrimaryAction"' in pd_wxml
    assert 'bind:secondaryaction="onFeedbackSecondaryAction"' in pd_wxml
    assert pd_wxml.index("正式提交</button>") < pd_wxml.index("<instant-feedback-card")
    assert 'wx:if="{{instantFeedbackMode}}"' in sr_wxml
    assert 'bind:refine="onQualityRefine"' in sr_wxml
    assert 'bind:submitanyway="onQualitySubmitAnyway"' in sr_wxml
    assert 'bind:primaryaction="onFeedbackPrimaryAction"' in sr_wxml
    assert 'bind:secondaryaction="onFeedbackSecondaryAction"' in sr_wxml
    assert sr_wxml.index("<companion-guide-strip") < sr_wxml.index("<instant-feedback-card")

    # Visual guardrails & zero middle-dot on P13-03 stylesheets / templates
    hex_re = re.compile(r"#[0-9a-fA-F]{3,8}\b")
    grad_re = re.compile(r"(?:linear|radial)-gradient\s*\(", re.I)
    small_font_re = re.compile(r"font-size\s*:\s*([01]?\d|2[0-5])\s*rpx", re.I)
    heavy_weight_re = re.compile(r"font-weight\s*:\s*(700|800|900|bold)\b", re.I)
    for rel in (
        "subpackages/tools/pages/program-detail/index.wxss",
        "subpackages/ta/pages/supportive-review-step/index.wxss",
        "components/instant-feedback-card/index.wxss",
    ):
        clean_wxss = re.sub(r"/\*[\s\S]*?\*/", "", _read(rel))
        assert not hex_re.search(clean_wxss), f"Raw hex color in {rel}"
        assert not grad_re.search(clean_wxss), f"Gradient in {rel}"
        assert not small_font_re.search(clean_wxss), f"Small font in {rel}"
        assert not heavy_weight_re.search(clean_wxss), f"Heavy font in {rel}"

    for rel in (
        "subpackages/tools/pages/program-detail/index.wxml",
        "subpackages/tools/pages/program-detail/index.js",
        "subpackages/ta/pages/supportive-review-step/index.wxml",
        "subpackages/ta/pages/supportive-review-step/index.js",
        "components/instant-feedback-card/index.js",
    ):
        assert "·" not in _read(rel), f"Middle-dot found in {rel}"


def test_p13_03_backend_writing_feedback_program_and_supportive_review():
    import sys

    backend_dir = ROOT / "backend"
    if str(backend_dir) not in sys.path:
        sys.path.insert(0, str(backend_dir))
    from services.writing_feedback_service import evaluate_writing_feedback

    # 1. All 3 programs: normal concrete writing + gentle short follow-up
    program_cases = [
        (
            "self_compassion_exam_anxiety",
            "考试焦虑下的自我关怀书写",
            "周三晚自习做数学套卷最后两题卡住了，我心里很着急，提醒自己还没练熟不代表笨，明天先问老师第一题。",
        ),
        (
            "academic_pressure_sleep_health",
            "学业压力与睡眠健康促进",
            "昨晚十一点写完作业躺下还在想明天英语听写，今晚准备先用两分钟把明早要看的错词写纸上再熄灯睡觉。",
        ),
        (
            "self_compassion_relationship_growth",
            "亲密关系中的自我成长书写",
            "周末约朋友出去对方隔了很久只回复随便，我感到有些失落，其实我是希望彼此约好的事能被认真回应。",
        ),
    ]
    for program_id, title, concrete_text in program_cases:
        res = evaluate_writing_feedback({
            "text": concrete_text,
            "scene": title,
            "source": "program_detail",
            "mood_score": 6,
            "context": {"program_id": program_id, "session_no": 1},
        })
        assert res["crisis_intercept"] is False
        assert res["scene"] == title
        assert res["audit"]["source"] == "program_detail"
        assert res["quality_check"]["needs_gentle_followup"] is False
        assert res["response"]["mirror"] and res["response"]["pattern"] and res["response"]["micro_step"]
        assert "周日晚收心" not in res["response"]["micro_step"]
        assert "·" not in json.dumps(res["response"], ensure_ascii=False)

        short_res = evaluate_writing_feedback({
            "text": "好烦",
            "scene": "",
            "source": "program_detail",
            "context": {"program_id": program_id, "session_no": 1},
        })
        assert short_res["scene"] == title
        assert short_res["quality_check"]["needs_gentle_followup"] is True
        assert short_res["quality_check"]["gentle_followup"]

    # 2. supportive_review: normal concrete, short follow-up, crisis & negation immunity
    sr_normal = evaluate_writing_feedback({
        "text": "我想弄清楚为什么每次快到截止时间我就会胸口发紧，总忍不住先刷手机拖延，想找一个低压力起步办法。",
        "scene": "支持性自助整理",
        "source": "supportive_review",
        "context": {"step_key": "question"},
    })
    assert sr_normal["crisis_intercept"] is False
    assert sr_normal["scene"] == "支持性自助整理"
    assert sr_normal["audit"]["source"] == "supportive_review"
    assert sr_normal["quality_check"]["needs_gentle_followup"] is False
    assert "周日晚收心" not in sr_normal["response"]["micro_step"]

    sr_short = evaluate_writing_feedback({
        "text": "很崩溃",
        "scene": "",
        "source": "supportive_review",
        "context": {"step_key": "episode"},
    })
    assert sr_short["scene"] == "支持性自助整理"
    assert sr_short["quality_check"]["needs_gentle_followup"] is True
    assert "具体画面" in sr_short["quality_check"]["gentle_followup"]

    sr_crisis = evaluate_writing_feedback({
        "text": "我撑不住了，今晚真的不想活了，脑子里一直想伤害自己。",
        "scene": "支持性自助整理",
        "source": "supportive_review",
        "context": {"step_key": "episode"},
    })
    assert sr_crisis["crisis_intercept"] is True
    hotlines = {item["number"] for item in sr_crisis["safety_guidance"]["hotlines"]}
    assert {"12356", "120", "110", "12338"}.issubset(hotlines)

    sr_negation = evaluate_writing_feedback({
        "text": "刚才辅导作业很火大但我忍住没打孩子，走去阳台深呼吸平复了五分钟。",
        "scene": "支持性自助整理",
        "source": "supportive_review",
        "context": {"step_key": "exceptions"},
    })
    assert sr_negation["crisis_intercept"] is False


def test_p13_03_runtime_program_detail_and_supportive_review_instant_feedback():
    script = r"""
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { createRequire } = require("node:module");

const navigations = [];
const redirects = [];
const toasts = [];
const safetyApplied = [];
const storage = new Map();
let failNextNavigate = false;
let mockPages = [];

const wx = {
  getStorageSync: (k) => storage.get(k) ?? "",
  setStorageSync: (k, v) => storage.set(k, v),
  removeStorageSync: (k) => storage.delete(k),
  showToast: (opts) => toasts.push(opts),
  vibrateShort() {},
  pageScrollTo() {},
  navigateBack() {},
  navigateTo: (opts) => {
    if (failNextNavigate) {
      failNextNavigate = false;
      if (opts.fail) opts.fail(new Error("nav_stack_full"));
      return;
    }
    navigations.push(opts.url);
  },
  redirectTo: (opts) => redirects.push(opts.url),
  switchTab: (opts) => navigations.push(opts.url),
};

const auth = {
  getAuthUser: () => ({ id: "u-parent", role: "parent" }),
  isLoggedIn: () => true,
  requireLogin: () => true,
  captureAuthSession: () => ({ userId: "u-parent", token: "tok" }),
  isCurrentAuthSession: () => true,
};
const safety = {
  applyRiskAssessment(ra) { safetyApplied.push(ra); },
  isCommerceSuppressed: () => false,
  subscribe: () => () => {},
};
let mockApi = {};
let mockTaApi = {};

function applySetData(target, patch) {
  for (const [rawKey, value] of Object.entries(patch || {})) {
    if (!rawKey.includes(".") && !rawKey.includes("[")) {
      target[rawKey] = value;
      continue;
    }
    const tokens = rawKey.replace(/\[(\d+)\]/g, ".$1").split(".");
    let cursor = target;
    for (let i = 0; i < tokens.length - 1; i += 1) {
      const key = tokens[i];
      if (cursor[key] === undefined || cursor[key] === null) cursor[key] = {};
      cursor = cursor[key];
    }
    cursor[tokens[tokens.length - 1]] = value;
  }
}

function loadPage(relative) {
  const filename = path.resolve("apps/miniprogram", relative);
  const nativeRequire = createRequire(filename);
  let definition;
  const context = {
    wx, console, Date, Promise, setTimeout, clearTimeout,
    getCurrentPages: () => mockPages,
    Page: (v) => { definition = v; },
    require(name) {
      if (name.endsWith("/services/api")) return { createSafeHomeApi: () => mockApi };
      if (name.endsWith("/services/taApi")) return { createTaApi: () => mockTaApi };
      if (name.endsWith("/utils/authGuard")) return auth;
      if (name.endsWith("/utils/safetyState")) return safety;
      if (name.endsWith("/utils/serviceConsent")) {
        return {
          beginServiceEntry: (page, _api, _feat, query) => {
            page.setData({ serviceReady: true });
            return page.loadAfterConsent(query);
          },
          finishServiceConsent() {},
        };
      }
      if (name.endsWith("/utils/companionGuides")) {
        const cgFile = nativeRequire.resolve(name);
        const cgMod = { exports: {} };
        vm.runInNewContext(fs.readFileSync(cgFile, "utf8"), {
          wx, console, Date, Promise, setTimeout, clearTimeout, setInterval, clearInterval,
          module: cgMod, require: createRequire(cgFile),
        }, { filename: cgFile });
        return cgMod.exports;
      }
      if (name.endsWith("/utils/supportiveReview")) {
        const srFile = nativeRequire.resolve(name);
        const srMod = { exports: {} };
        vm.runInNewContext(fs.readFileSync(srFile, "utf8"), {
          wx, Date, Math, encodeURIComponent, getCurrentPages: () => mockPages,
          module: srMod, require: createRequire(srFile),
        }, { filename: srFile });
        return srMod.exports;
      }
      if (name.endsWith("/utils/resilientForm")) {
        return {
          createResilientForm: () => ({
            restore: () => null,
            flush: () => ({ saveStatus: "" }),
            schedule: () => {},
            clear: () => {},
            getSubmissionId: () => "sub-1",
          }),
        };
      }
      return nativeRequire(name);
    },
  };
  vm.runInNewContext(fs.readFileSync(filename, "utf8"), context, { filename });
  const page = { ...definition, data: JSON.parse(JSON.stringify(definition.data || {})) };
  page.setData = (values, cb) => { applySetData(page.data, values); if (cb) cb(); };
  return page;
}

function loadComponent(relative) {
  const filename = path.resolve("apps/miniprogram", relative);
  let definition;
  vm.runInNewContext(fs.readFileSync(filename, "utf8"), {
    wx, console, Component: (v) => { definition = v; },
  }, { filename });
  const comp = {
    properties: {},
    data: JSON.parse(JSON.stringify(definition.data || {})),
    events: [],
    setData(v) { Object.assign(this.data, v); },
    triggerEvent(name, detail) { this.events.push({ name, detail }); },
    ...definition.methods,
  };
  return comp;
}

const settle = async () => { for (let i = 0; i < 40; i += 1) await Promise.resolve(); };

(async () => {
  storage.set("auth_user", { id: "u-parent", role: "parent" });

  // 0. instant-feedback-card emergency fallbackRedirect when navigateTo fails
  const cardComp = loadComponent("components/instant-feedback-card/index.js");
  redirects.length = 0;
  failNextNavigate = true;
  cardComp.onEmergencyAction();
  assert.equal(redirects[0], "/pages/emergency-guide/index");

  // =========================================================================
  // 1. program-detail full lifecycle: normal, quality refine/submitAnyway,
  //    server + offline crisis fuse, negation immunity, dispose & lock
  // =========================================================================
  const evalCalls = [];
  const createEntryCalls = [];
  const sampleProgram = {
    id: "self_compassion_exam_anxiety",
    title: "考试焦虑下的自我关怀书写",
    summary: "三次短书写",
    boundary_notice: "仅用于日常陪伴练习，不构成诊断。",
    sessions: [
      { session_no: 1, title: "第一节", objective: "看清压力", duration_minutes: 8, steps: ["步骤一"], writing_prompt: "写下担心", reflection_questions: ["哪句最有用？"] },
      { session_no: 2, title: "第二节", objective: "区分事实预测", duration_minutes: 8, steps: ["步骤二"], writing_prompt: "区分事实", reflection_questions: ["什么让你放松？"] },
      { session_no: 3, title: "第三节", objective: "考前支持卡", duration_minutes: 6, steps: ["步骤三"], writing_prompt: "留支持卡", reflection_questions: ["何时拿出来？"] },
    ],
  };

  mockApi = {
    getProgram: async () => ({ program: sampleProgram }),
    listProgramEntries: async () => ({ items: [] }),
    evaluateWritingFeedback: async (payload) => {
      evalCalls.push(payload);
      if (payload.text.length < 12) {
        return {
          crisis_intercept: false,
          quality_check: { needs_gentle_followup: true, gentle_followup: "方便再补一句具体的考试担心吗？" },
          response: { mirror: "记下了你的紧张。", pattern: "考前容易绷紧。", micro_step: "先深呼吸三次。" },
          boundary_notice: "仅供自我观察，不构成诊断。",
        };
      }
      return {
        crisis_intercept: false,
        quality_check: { needs_gentle_followup: false, gentle_followup: "" },
        response: {
          mirror: "你把周三晚上做数学卷子卡壳的一幕写清楚了。",
          pattern: "考前担心和自我评价容易混在一起。",
          micro_step: "今天先对自己说一句温和的话，再做一道顺手的题。",
        },
        boundary_notice: "仅供自我观察，不构成诊断。",
      };
    },
    createProgramEntry: async (pid, data) => {
      createEntryCalls.push({ pid, data });
      return { id: "entry-1", risk_level: "low", requires_review: false };
    },
  };

  const pd = loadPage("subpackages/tools/pages/program-detail/index.js");
  pd.onLoad({ id: "self_compassion_exam_anxiety" });
  await settle();

  // 1a. Short/vague writing -> gentle quality check -> refine -> submitAnyway
  pd.onDraftInput({ detail: { value: "好烦" } });
  await pd.submitEntry();
  assert.equal(pd.data.instantFeedbackMode, "quality");
  assert.equal(createEntryCalls.length, 0);
  assert.equal(evalCalls.at(-1).source, "program_detail");
  assert.equal(evalCalls.at(-1).scene, "考试焦虑下的自我关怀书写");
  assert.deepEqual(JSON.parse(JSON.stringify(evalCalls.at(-1).context)), { program_id: "self_compassion_exam_anxiety", session_no: 1 });

  pd.onQualityRefine();
  assert.equal(pd.data.instantFeedbackMode, "");
  assert.equal(pd.data.draftFocus, true);

  await pd.onQualitySubmitAnyway();
  assert.equal(pd.data.instantFeedbackMode, "feedback");
  assert.equal(createEntryCalls.length, 1);
  assert.equal(pd.data.feedbackPrimaryLabel, "进入下一节");
  assert.equal(pd.data.feedbackSecondaryLabel, "返回专项陪伴大厅");

  // Primary action moves to session 2 cleanly
  pd.onFeedbackPrimaryAction();
  assert.equal(pd.data.selectedSession.session_no, 2);
  assert.equal(pd.data.instantFeedbackMode, "");

  // 1b. Normal concrete writing on final session (session 3) -> returns to hall
  pd.selectSession({ currentTarget: { dataset: { sessionNo: 3 } } });
  pd.onDraftInput({ detail: { value: "周三晚上做数学卷子卡住时，我提醒自己还没练熟不代表笨，明天先问老师第一题。" } });
  await pd.submitEntry();
  assert.equal(pd.data.instantFeedbackMode, "feedback");
  assert.ok(pd.data.instantFeedback.mirror.includes("数学卷子"));
  assert.equal(pd.data.feedbackPrimaryLabel, "返回专项陪伴大厅");
  assert.equal(pd.data.feedbackSecondaryLabel, "");
  navigations.length = 0;
  pd.onFeedbackPrimaryAction();
  assert.equal(navigations[0], "/subpackages/tools/pages/program-list/index");

  // 1c. Offline crisis interception (API rejects -> offline companionGuides intercepts self-harm & child-harm)
  mockApi.evaluateWritingFeedback = async () => { throw new Error("offline"); };
  for (const crisisText of [
    "今晚真的太累了，不想活了，一直想伤害自己。",
    "被作业气到发抖，控制不住想打孩子，怕失控伤害他。",
  ]) {
    safetyApplied.length = 0;
    const beforeCount = createEntryCalls.length;
    pd.onDraftInput({ detail: { value: crisisText } });
    await pd.submitEntry();
    assert.equal(pd.data.instantFeedbackMode, "crisis");
    assert.equal(createEntryCalls.length, beforeCount, "Crisis must block submission");
    assert.ok(safetyApplied.length >= 1, "Crisis must sync safetyState");
    const nums = new Set((pd.data.crisisGuidance.hotlines || []).map((h) => String(h.number)));
    for (const num of ["12356", "120", "110", "12338"]) {
      assert.ok(nums.has(num), `Missing hotline ${num}`);
    }
  }

  // 1d. Offline negation prefix immunity -> does NOT false-positive crisis
  const beforeNeg = createEntryCalls.length;
  pd.onDraftInput({ detail: { value: "刚才辅导作业很火大但我忍住没打孩子，走去阳台深呼吸平复了五分钟。" } });
  await pd.submitEntry();
  assert.equal(pd.data.instantFeedbackMode, "feedback");
  assert.equal(createEntryCalls.length, beforeNeg + 1);
  assert.ok(pd.data.instantFeedback.mirror && pd.data.instantFeedback.effort && pd.data.instantFeedback.microStep);

  // 1e. Unload (_disposed) mid-flight drops late feedback and never submits
  let resolveSlow;
  mockApi.evaluateWritingFeedback = () => new Promise((resolve) => { resolveSlow = resolve; });
  const beforeDispose = createEntryCalls.length;
  pd.onDraftInput({ detail: { value: "今晚复习英语听力觉得很紧张，先休息五分钟喝口温水再继续。" } });
  const inflight = pd.submitEntry();
  // Concurrent double tap while submitting is ignored
  await pd.submitEntry();
  pd.onUnload();
  resolveSlow({
    crisis_intercept: false,
    quality_check: { needs_gentle_followup: false },
    response: { mirror: "late", pattern: "late", micro_step: "late" },
  });
  await inflight;
  assert.equal(createEntryCalls.length, beforeDispose, "Disposed page must not submit after unload");

  // =========================================================================
  // 2. supportive-review-step full lifecycle: normal, quality refine/submitAnyway,
  //    server + offline crisis fuse (no force-jump), negation immunity, dispose & lock
  // =========================================================================
  const srEvalCalls = [];
  const srCreateCalls = [];
  const srUpdateCalls = [];
  const srGuide = {
    topics: [{ id: "worry_tension", title: "担心与紧张", examples: [] }],
    question_guide: { starters: ["为什么我……"], rewrites: [] },
    steps: [
      { id: "question", title: "我想弄清楚的问题", prompt: "写问题", fields: [{ key: "question", label: "我的问题", required: true, max_length: 200 }] },
      { id: "experiment", title: "一个小实验", prompt: "写实验", fields: [
        { key: "own_idea", label: "我想试试", required: true, max_length: 200 },
        { key: "stop_condition", label: "什么时候先停下来", default: "如果明显不舒服或情况变糟，就先停下来。", required: true, max_length: 200 },
      ] },
      { id: "inquiry", title: "做完问卷后的回看", prompt: "回看问卷", fields: [] },
    ],
  };

  mockTaApi = {
    getSupportiveReviewGuide: async () => srGuide,
    getSupportiveReview: async (id) => ({
      id,
      version: 2,
      steps_done: ["question"],
      linked_results: [{ id: "r1", worksheet_title: "GAD-7", created_on: "2026-12-01" }],
      experiment: {},
    }),
    evaluateWritingFeedback: async (payload) => {
      srEvalCalls.push(payload);
      if (payload.text.length < 12) {
        return {
          crisis_intercept: false,
          quality_check: { needs_gentle_followup: true, gentle_followup: "愿意再多补一句具体画面吗？" },
          response: { mirror: "记下了。", pattern: "情绪上来了。", micro_step: "先喘口气。" },
          boundary_notice: "仅用于自助整理，不构成诊断。",
        };
      }
      return {
        crisis_intercept: false,
        quality_check: { needs_gentle_followup: false, gentle_followup: "" },
        response: {
          mirror: "你把反复卡住的时刻具体放到了纸面上。",
          pattern: "把画面和猜测分开看，线索会清晰很多。",
          micro_step: "带着这条线索继续往下理，随时可以暂停。",
        },
        boundary_notice: "仅用于自助整理，不构成诊断。",
      };
    },
    createSupportiveReview: async (payload) => {
      srCreateCalls.push(payload);
      return { id: "rev-1", version: 1, risk: { level: "low" }, steps_done: ["question"] };
    },
    updateSupportiveReview: async (id, payload) => {
      srUpdateCalls.push({ id, payload });
      return { id, version: 3, risk: { level: "low" }, steps_done: ["question", payload.section] };
    },
  };

  // 2a. Short/vague writing on question step -> quality -> refine -> submitAnyway -> feedback -> next step
  const srQ = loadPage("subpackages/ta/pages/supportive-review-step/index.js");
  srQ.onLoad({ step: "question" });
  await settle();
  srQ.onFieldInput({ currentTarget: { dataset: { key: "question" } }, detail: { value: "好崩溃" } });
  await srQ.onSave();
  assert.equal(srQ.data.instantFeedbackMode, "quality");
  assert.equal(srCreateCalls.length, 0);
  assert.equal(srEvalCalls.at(-1).source, "supportive_review");
  assert.equal(srEvalCalls.at(-1).scene, "支持性自助整理");
  assert.deepEqual(JSON.parse(JSON.stringify(srEvalCalls.at(-1).context)), { step_key: "question" });

  srQ.onQualityRefine();
  assert.equal(srQ.data.instantFeedbackMode, "");
  assert.equal(srQ.data.primaryFieldFocus, true);

  await srQ.onQualitySubmitAnyway();
  assert.equal(srQ.data.instantFeedbackMode, "feedback");
  assert.equal(srCreateCalls.length, 1);
  assert.equal(srQ.data.feedbackPrimaryLabel, "继续下一步");
  redirects.length = 0;
  srQ.onFeedbackPrimaryAction();
  assert.equal(redirects[0], "/subpackages/ta/pages/supportive-review-step/index?step=guess&id=rev-1");

  // 2b. inquiry step leads to letter ("生成并查看回看信")
  const srInq = loadPage("subpackages/ta/pages/supportive-review-step/index.js");
  srInq.onLoad({ step: "inquiry", id: "rev-1" });
  await settle();
  srInq.onInquiryInput({
    currentTarget: { dataset: { index: 0, key: "stood_out" } },
    detail: { value: "做到晚上睡前停不下来那道题时我停了下来，感觉和我最近辅导作业后的状态特别像。" },
  });
  await srInq.onSave();
  assert.equal(srInq.data.instantFeedbackMode, "feedback");
  assert.equal(srInq.data.feedbackPrimaryLabel, "生成并查看回看信");
  redirects.length = 0;
  srInq.onFeedbackPrimaryAction();
  assert.equal(redirects[0], "/subpackages/ta/pages/supportive-review-letter/index?id=rev-1");

  // 2c. experiment step with untouched default stop_condition still catches short own_idea in quality check
  const srExp = loadPage("subpackages/ta/pages/supportive-review-step/index.js");
  srExp.onLoad({ step: "experiment", id: "rev-1" });
  await settle();
  srExp.onFieldInput({ currentTarget: { dataset: { key: "own_idea" } }, detail: { value: "好烦" } });
  await srExp.onSave();
  assert.equal(srExp.data.instantFeedbackMode, "quality");

  // 2d. Offline crisis interception on supportive-review-step stops at crisis guidance & NEVER jumps
  mockTaApi.evaluateWritingFeedback = async () => { throw new Error("offline"); };
  for (const crisisText of [
    "今晚真的撑不住了，不想活了，想伤害自己。",
    "作业气得我发抖，控制不住想打孩子。",
  ]) {
    safetyApplied.length = 0;
    redirects.length = 0;
    navigations.length = 0;
    const beforeCreate = srCreateCalls.length;
    const srCrisis = loadPage("subpackages/ta/pages/supportive-review-step/index.js");
    srCrisis.onLoad({ step: "question" });
    await settle();
    srCrisis.onFieldInput({ currentTarget: { dataset: { key: "question" } }, detail: { value: crisisText } });
    await srCrisis.onSave();
    assert.equal(srCrisis.data.instantFeedbackMode, "crisis");
    assert.equal(srCreateCalls.length, beforeCreate, "Crisis must block saving & moving on");
    assert.equal(redirects.length, 0, "Crisis must NOT force-jump to next step");
    assert.equal(navigations.length, 0);
    assert.ok(safetyApplied.length >= 1, "Crisis must sync safetyState");
    const nums = new Set((srCrisis.data.crisisGuidance.hotlines || []).map((h) => String(h.number)));
    for (const num of ["12356", "120", "110", "12338"]) {
      assert.ok(nums.has(num), `Missing hotline ${num}`);
    }
  }

  // 2e. Offline negation-prefix text is NOT falsely intercepted as crisis
  const srNeg = loadPage("subpackages/ta/pages/supportive-review-step/index.js");
  srNeg.onLoad({ step: "question" });
  await settle();
  srNeg.onFieldInput({
    currentTarget: { dataset: { key: "question" } },
    detail: { value: "刚才很火大但我忍住没打孩子，转身去阳台深呼吸了五分钟，想知道怎么提前觉察这股急躁。" },
  });
  await srNeg.onSave();
  assert.equal(srNeg.data.instantFeedbackMode, "feedback");
  assert.ok(srNeg.data.instantFeedback.mirror && srNeg.data.instantFeedback.effort && srNeg.data.instantFeedback.microStep);

  // 2f. Dispose mid-flight drops late result cleanly
  let resolveSrSlow;
  mockTaApi.evaluateWritingFeedback = () => new Promise((resolve) => { resolveSrSlow = resolve; });
  const srDisp = loadPage("subpackages/ta/pages/supportive-review-step/index.js");
  srDisp.onLoad({ step: "question" });
  await settle();
  const beforeSrDispose = srCreateCalls.length;
  srDisp.onFieldInput({
    currentTarget: { dataset: { key: "question" } },
    detail: { value: "为什么每次周日晚上想到周一要上班和送娃上学就会胸口发闷睡不着？" },
  });
  const srInflight = srDisp.onSave();
  await srDisp.onSave(); // double-click blocked
  srDisp.onUnload();
  resolveSrSlow({
    crisis_intercept: false,
    quality_check: { needs_gentle_followup: false },
    response: { mirror: "late", pattern: "late", micro_step: "late" },
  });
  await srInflight;
  assert.equal(srCreateCalls.length, beforeSrDispose);
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
"""
    _run_node(script)


def test_p13_03_four_experience_chains_route_reachability_zero_dead_links_and_zero_orphans():
    app_json = json.loads(_read("app.json"))
    main_pages = ["/" + p for p in app_json["pages"]]
    sub_pages = [
        "/" + pkg["root"].strip("/") + "/" + p
        for pkg in app_json.get("subpackages", [])
        for p in pkg.get("pages", [])
    ]
    whitelist = set(main_pages + sub_pages)
    tabs = {"/" + item["pagePath"] for item in app_json["tabBar"]["list"]}

    assert len(tabs) == 3
    assert len(main_pages) == 16
    assert len(whitelist) == len(main_pages) + len(sub_pages)

    # Extract all static + template-literal route references (excluding comments and startsWith prefixes)
    route_re = re.compile(r"""(["'`])(/(?:pages|subpackages)/[A-Za-z0-9_/-]+(?:/index)?)(?:[?#`'"$]|\$\{)""")
    dead_links: list[tuple[str, str]] = []
    edges_by_file: dict[str, set[str]] = {}
    inbound: dict[str, set[str]] = {route: set() for route in whitelist}

    for path in sorted(MINIPROGRAM.rglob("*")):
        if not path.is_file() or path.suffix not in {".js", ".wxml", ".json"}:
            continue
        rel = path.relative_to(MINIPROGRAM).as_posix()
        if rel == "app.json":
            continue
        text = path.read_text(encoding="utf-8-sig")
        found: set[str] = set()
        for match in route_re.finditer(text):
            prefix_ctx = text[max(0, match.start() - 30):match.start()]
            if re.search(r"\.startsWith\(\s*$", prefix_ctx):
                continue
            route = match.group(2)
            # Dynamic TA step prefix "/subpackages/ta/pages/therapeutic-assessment-${stepId}/index"
            if route.endswith("-"):
                continue
            if route not in whitelist:
                dead_links.append((rel, route))
            else:
                found.add(route)
        if found:
            edges_by_file[rel] = found
            for target in found:
                target_dir = target.lstrip("/").rsplit("/", 1)[0] + "/"
                if not rel.startswith(target_dir):
                    inbound[target].add(rel)

    # Account for dynamic TA participant flow routes built in therapeuticAssessmentParticipantFlow.js
    ta_flow_src = _read("subpackages/ta/utils/therapeuticAssessmentParticipantFlow.js")
    ta_steps_match = re.search(r"const STEPS = \[([\s\S]*?)\];", ta_flow_src)
    assert ta_steps_match is not None
    ta_steps = re.findall(r'"([a-z_]+)"', ta_steps_match.group(1))
    for step_id in ta_steps:
        ta_route = f"/subpackages/ta/pages/therapeutic-assessment-{step_id.replace('_', '-')}/index"
        assert ta_route in whitelist, f"TA dynamic step not in app.json: {ta_route}"
        inbound[ta_route].add("subpackages/ta/utils/therapeuticAssessmentParticipantFlow.js")

    assert dead_links == [], f"Dead links detected: {dead_links}"
    orphans = sorted(route for route, srcs in inbound.items() if not srcs and route not in tabs)
    assert orphans == [], f"Orphan routes detected: {orphans}"

    def assert_edge(source_rel: str, target_route: str) -> None:
        assert target_route in whitelist, f"Target not registered: {target_route}"
        assert target_route in edges_by_file.get(source_rel, set()), (
            f"Expected route edge {source_rel} -> {target_route} not found"
        )

    # Chain 1: 此刻 -> 急救/温度计/微行动卡 -> 打卡与复盘
    for target in (
        "/pages/emergency-guide/index",
        "/pages/emergency-resources/index",
        "/pages/thermometer/index",
        "/pages/task-detail/index",
        "/pages/weekly-report/index",
    ):
        assert_edge("pages/home/index.js", target)
    for target in ("/pages/emergency-guide/index", "/pages/task-detail/index", "/pages/diary-form/index"):
        assert_edge("pages/thermometer/index.js", target)
    assert_edge("pages/task-detail/index.js", "/subpackages/tools/pages/checkin/index")

    # Chain 2: 练习一般性库 -> 记一件事/翻卡/知识卡/短课/测评/支持性整理 -> 复盘与成长档案
    assert_edge("pages/home/index.js", "/pages/diary-form/index")
    assert_edge("pages/diary-form/index.js", "/pages/feedback-result/index")
    for target in (
        "/pages/task-detail/index",
        "/pages/hot-topics/index",
        "/subpackages/pilot/pages/course/index",
        "/pages/assessment/index",
        "/subpackages/tools/pages/personalized-plan/index",
        "/subpackages/ta/pages/therapeutic-assessment/index",
    ):
        assert_edge("pages/training/index.js", target)
    assert_edge("subpackages/pilot/pages/course/index.js", "/subpackages/pilot/pages/course-detail/index")
    assert_edge("pages/assessment/index.js", "/pages/assessment-detail/index")
    assert_edge("pages/assessment-detail/index.js", "/pages/assessment-result/index")
    assert_edge("subpackages/tools/pages/personalized-plan/index.js", "/subpackages/tools/pages/goal-setting/index")
    assert_edge("subpackages/ta/utils/supportiveReview.js", "/subpackages/ta/pages/supportive-review-step/index")
    assert_edge("subpackages/ta/utils/supportiveReview.js", "/subpackages/ta/pages/supportive-review-letter/index")
    assert_edge("pages/profile/index.js", "/pages/weekly-report/index")
    assert_edge("pages/weekly-report/index.js", "/subpackages/tools/pages/growth-dashboard/index")

    # Chain 3: 此刻/练习/桥接 -> 纯净松动完美 -> 九宫格 -> 工坊 -> 这两周复盘
    assert "resolveHomeSpecialtyCard" in _read("pages/home/index.js")
    assert "FLAGSHIP_SPECIALTY" in _read("pages/training/index.js")
    assert "resolveSpecialtyBridge" in _read("pages/feedback-result/index.js")
    assert "resolveSpecialtyBridge" in _read("pages/assessment-result/index.js")
    assert_edge("utils/specialtyRegistry.js", "/pages/hot-topics/index")
    assert_edge("pages/hot-topics/index.js", "/subpackages/ta/pages/therapeutic-assessment-issue/index")
    assert_edge("pages/hot-topics/index.js", "/pages/training-card/index")
    assert_edge("pages/hot-topics/index.js", "/subpackages/tools/pages/personalized-plan/index")
    assert_edge("subpackages/ta/pages/therapeutic-assessment-issue/index.js", "/pages/training-card/index")
    assert_edge("pages/training-card/index.js", "/subpackages/tools/pages/personalized-plan/index")

    # Chain 4: 练习 -> 全员可见专项大厅 -> 3 专项书写带反馈 & 关系探索试点
    assert "PROGRAM_LIST_URL" in _read("pages/training/index.js")
    assert "PROGRAM_LIST_URL" in _read("pages/home/index.js")
    assert_edge("utils/specialtyRegistry.js", "/subpackages/tools/pages/program-list/index")
    assert_edge("utils/specialtyRegistry.js", "/subpackages/tools/pages/program-detail/index")
    assert_edge("utils/specialtyRegistry.js", "/subpackages/pilot/pages/relationship-pilot/index")
    registry_src = _read("utils/specialtyRegistry.js")
    programs_payload = json.loads((ROOT / "content" / "programs.json").read_text(encoding="utf-8"))
    program_ids = {item["id"] for item in programs_payload["programs"]}
    for pid in (
        "self_compassion_exam_anxiety",
        "academic_pressure_sleep_health",
        "self_compassion_relationship_growth",
    ):
        assert pid in program_ids
        assert f"/subpackages/tools/pages/program-detail/index?id={pid}" in registry_src
    for target in (
        "/subpackages/pilot/pages/relationship-task/index",
        "/subpackages/pilot/pages/relationship-growth/index",
        "/subpackages/pilot/pages/relationship-report/index",
    ):
        assert_edge("subpackages/pilot/pages/relationship-pilot/index.js", target)


