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
assert.equal(parenting.flagship.workshopUrl, "/pages/training-card/index?mode=perfectionism");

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

// 3. Home specialty card clinical gate & release fallback
const devCard = registry.resolveHomeSpecialtyCard("develop");
assert.equal(devCard.stampText, "4周专题");
assert.equal(devCard.url, "/pages/hot-topics/index?tab=topic&mode=standalone");
assert.equal(devCard.isFallbackHall, false);

const trialCard = registry.resolveHomeSpecialtyCard("trial");
assert.equal(trialCard.stampText, "4周专题");
assert.equal(trialCard.url, "/pages/hot-topics/index?tab=topic&mode=standalone");

const releaseCard = registry.resolveHomeSpecialtyCard("release");
assert.equal(releaseCard.title, "专项陪伴大厅");
assert.equal(releaseCard.url, "/subpackages/tools/pages/program-list/index");
assert.equal(releaseCard.isFallbackHall, true);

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

// bridge_pp_triage
for (const cid of ["CL-01", "CL-05", "CL-07"]) {
  const b = registry.resolveSpecialtyBridge({ source: "triage", clusterId: cid, riskLevel: "low", envVersion: "develop" });
  assertBridgeShape(b, "bridge_pp_triage");
  assert.equal(b.url, "/pages/hot-topics/index?tab=topic&mode=standalone");
  assert.equal(
    registry.resolveSpecialtyBridge({ source: "triage", clusterId: cid, riskLevel: "low", envVersion: "release" }),
    null,
  );
}
assert.equal(registry.resolveSpecialtyBridge({ source: "triage", clusterId: "CL-02", riskLevel: "low", envVersion: "develop" }), null);

// bridge_pp_assessment
for (const wid of [
  "parental_burnout_pba",
  "self_compassion_scs_cn",
  "parent_reflective_functioning_prfq",
  "rfq8_reflective_functioning",
]) {
  const b = registry.resolveSpecialtyBridge({ source: "assessment", worksheetId: wid, dimension: "自我友善", riskLevel: "low", envVersion: "trial" });
  assertBridgeShape(b, "bridge_pp_assessment");
  assert.ok(b.reason.includes("自我友善"));
  assert.equal(b.url, "/pages/hot-topics/index?tab=topic&mode=standalone");
  assert.equal(
    registry.resolveSpecialtyBridge({ source: "assessment", worksheetId: wid, riskLevel: "low", envVersion: "release" }),
    null,
  );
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

// bridge_pp_diary (scenes + clinical gate)
for (const scene of ["作业拖延", "忍不住自责", "又发火了"]) {
  const b = registry.resolveSpecialtyBridge({ source: "diary", scene, riskLevel: "low", envVersion: "develop" });
  assertBridgeShape(b, "bridge_pp_diary");
  assert.equal(b.url, "/pages/hot-topics/index?tab=topic&mode=standalone");
  assert.equal(
    registry.resolveSpecialtyBridge({ source: "diary", scene, riskLevel: "low", envVersion: "release" }),
    null,
  );
}

// 5. High-risk hard fuse across ALL rules
const sampleInputs = [
  { source: "triage", clusterId: "CL-07", envVersion: "develop" },
  { source: "assessment", worksheetId: "parental_burnout_pba", envVersion: "develop" },
  { source: "assessment", worksheetId: "sleep_isi_psqi", envVersion: "develop" },
  { source: "assessment", worksheetId: "academic_buoyancy_4", envVersion: "develop" },
  { source: "assessment", worksheetId: "regulatory_focus_relationship_18", envVersion: "develop" },
  { source: "diary", scene: "作业拖延", envVersion: "develop" },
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
      "/pages/training-card/index?mode=perfectionism",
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
    assert "/subpackages/staff/pages/support-assistant/index" in _read("subpackages/staff/pages/supervision/index.js")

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

