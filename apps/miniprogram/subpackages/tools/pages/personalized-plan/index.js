// Author: Antigravity | Date: 2026-12-13 | Tool created by Antigravity
const { createSafeHomeApi } = require("../../../../services/api");
const { getAuthUser, isLoggedIn, requireLogin, captureAuthSession, isCurrentAuthSession } = require("../../../../utils/authGuard");
const { firstSentence } = require("../../../../utils/card-text");
const { getPlatform } = require("../../../../utils/commerce");
const { dialNumber } = require("../../../../utils/crisisContent");
const safetyState = require("../../../../utils/safetyState");
const { evaluateOfflineRisk } = require("../../../../utils/generatedRiskRules");
const {
  formatTwoWeekRange,
  loadPracticeLogs,
  filterExperimentLogs,
  resolveRecurringQuote,
  loadBedtimeClosures,
  replaceBedtimeClosures,
  loadChildStage,
  getChildStageProfile,
  loadWorkshopMastery,
  replaceWorkshopMastery,
  loadIfThenAnchors,
  replaceIfThenAnchors,
  pullPerfectionismCloudState,
  patchPerfectionismCloudFields,
} = require("../../../../utils/perfectionismFlow");
const { formatExperimentEvidenceRow, formatRecentBedtimeClosures } = require("../../../../utils/perfectionismWorkshops");
const { getUiTheme, getUiThemeClass, THEME_MINIMAL } = require("../../../../utils/uiTheme");
const {
  CAPABILITY_CATALOG,
  CADENCE_OPTIONS,
  ANTI_STREAK_NOTE,
  ANCHOR_REVIEW_OPTIONS,
  DEFAULT_ACTION_CHIPS,
  DEFAULT_PLAN_B_CHIPS,
  DEFAULT_CARD_TITLES,
  DEFAULT_SLOT_CATALOG,
  sanitizeVisibleText,
  normalizeCapabilityKey,
  buildCapabilityWorkshops,
  normalizeAnchorItem,
  migrateAndMergeAnchors,
  extractTriggerChipsFromDeepReport,
  buildGroupedSlotPicker,
  reminderView,
  normalizeLegacyMiniProgramUrl,
} = require("../../utils/capabilityWorkbench");

const api = createSafeHomeApi();
const ANCHORS_LOCAL_PREFIX = "safehome:weeklyPlanAnchors:user:";

function vibrateLight() {
  try {
    if (typeof wx !== "undefined" && typeof wx.vibrateShort === "function") {
      wx.vibrateShort({ type: "light" });
    }
  } catch (error) {}
}

function navigateSafe(url) {
  if (!url || typeof wx === "undefined" || typeof wx.navigateTo !== "function") return;
  wx.navigateTo({
    url,
    fail: () => {
      if (typeof wx.showToast === "function") {
        wx.showToast({ title: "页面暂时未能打开，请稍后再试", icon: "none" });
      }
    },
  });
}

function navigateCrisis() {
  if (typeof wx === "undefined") return;
  if (typeof wx.navigateTo === "function") {
    wx.navigateTo({
      url: "/pages/emergency-guide/index",
      fail: () => {
        if (typeof wx.redirectTo === "function") {
          wx.redirectTo({ url: "/pages/emergency-guide/index" });
        }
      },
    });
    return;
  }
  if (typeof wx.redirectTo === "function") {
    wx.redirectTo({ url: "/pages/emergency-guide/index" });
  }
}

function todayKey() {
  const now = new Date();
  const month = `${now.getMonth() + 1}`.padStart(2, "0");
  const day = `${now.getDate()}`.padStart(2, "0");
  return `${now.getFullYear()}-${month}-${day}`;
}

function formatMonthDayLabel(date) {
  const d = date instanceof Date ? date : new Date();
  return `${d.getMonth() + 1} 月 ${d.getDate()} 日`;
}

const PHASE_OPTIONS = [
  { value: "start", label: "起步" },
  { value: "practice", label: "练习" },
  { value: "consolidate", label: "巩固" },
];

const STATUS_OPTIONS = [
  { value: "active", label: "进行中" },
  { value: "paused", label: "暂缓" },
  { value: "completed", label: "已完成" },
];

const VALID_PHASES = new Set(PHASE_OPTIONS.map((item) => item.value));
const VALID_CADENCES = new Set(CADENCE_OPTIONS.map((item) => item.value));
const VALID_STATUSES = new Set(STATUS_OPTIONS.map((item) => item.value));
const VALID_CAPABILITIES = new Set(["", ...CAPABILITY_CATALOG.map((item) => item.key)]);
const DATE_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;

const PREFILL_SLOT_META = {
  morning: { label: "早晨", hours: "6–9 点" },
  daytime: { label: "白天", hours: "9–17 点" },
  evening: { label: "傍晚", hours: "17–20 点" },
  night: { label: "晚上", hours: "20–23 点" },
  late_night: { label: "深夜", hours: "23–6 点" },
};

const DIRTY_PREFILL_SCENES = new Set(["情绪温度计记录", "日常温度快记", "首页分诊记录", "其他"]);

function safeDecodeQuery(raw) {
  if (!raw) return "";
  try {
    return decodeURIComponent(String(raw));
  } catch (error) {
    return String(raw);
  }
}

function sanitizePrefillScene(raw) {
  const decoded = safeDecodeQuery(raw).replace(/[\r\n\t]+/g, " ").trim();
  const clean = sanitizeVisibleText(decoded)
    .replace(/[，。！？；：、,.!?;:"'“”‘’<>《》【】\[\]()（）]/g, "")
    .trim()
    .slice(0, 16);
  if (!clean) return "";
  if (DIRTY_PREFILL_SCENES.has(clean)) return "";
  if (/^[\d\s._\-/]+$/.test(clean)) return "";
  if (/^[a-z][a-z0-9]*(?:_[a-z0-9]+)+$/i.test(clean)) return "";
  return clean;
}

function parsePrefillOptions(options = {}) {
  const rawSlot = safeDecodeQuery(options && options.prefill_slot).trim().toLowerCase();
  const meta = PREFILL_SLOT_META[rawSlot];
  if (!meta) return null;
  const scene = sanitizePrefillScene(options && options.prefill_scene);
  const trigger = scene
    ? `${meta.label}（${meta.hours}）遇到「${scene}」开始拉紧时`
    : `${meta.label}（${meta.hours}）觉得精力开始告急时`;
  const bannerText = scene
    ? `已按模式图谱「${meta.label} ${scene}」预填锚点草稿，改顺口后即可存下`
    : `已按模式图谱「${meta.label}」高耗电时段预填草稿，改顺口后即可存下`;
  return {
    slotKey: rawSlot,
    slotLabel: meta.label,
    scene,
    trigger: trigger.slice(0, 120),
    action: DEFAULT_ACTION_CHIPS[0] || "开口前先停三秒",
    bannerText,
  };
}

function decorateWorkshopsWithPips(workshops = [], masteryMap = {}) {
  const map = masteryMap && typeof masteryMap === "object" && !Array.isArray(masteryMap) ? masteryMap : {};
  return (Array.isArray(workshops) ? workshops : []).map((ws) => {
    const entry = map[ws.key] && typeof map[ws.key] === "object" ? map[ws.key] : {};
    const l1 = Math.max(0, Math.floor(Number(entry.l1) || 0));
    const l2 = Math.max(0, Math.floor(Number(entry.l2) || 0));
    const l3 = Math.max(0, Math.floor(Number(entry.l3) || 0));
    return {
      ...ws,
      masteryPips: [
        { key: "l1", label: "入门", count: l1, filled: l1 > 0 },
        { key: "l2", label: "深化", count: l2, filled: l2 > 0 },
        { key: "l3", label: "沉淀", count: l3, filled: l3 > 0 },
      ],
    };
  });
}

function buildCoolingBadgeMap(effectiveCards = []) {
  const map = {};
  (Array.isArray(effectiveCards) ? effectiveCards : []).forEach((entry) => {
    if (!entry || !entry.card_id) return;
    const cid = String(entry.card_id).trim();
    if (!cid) return;
    const hasDelta = entry.avg_cooling_delta !== null && entry.avg_cooling_delta !== undefined && entry.avg_cooling_delta !== "";
    const delta = hasDelta ? Number(entry.avg_cooling_delta) : null;
    const improved = Math.max(0, Math.floor(Number(entry.improved_count) || 0));
    if (delta !== null && Number.isFinite(delta) && delta > 0) {
      map[cid] = `实测降 ${Number(delta.toFixed(1))} 分`;
    } else if (improved > 0 && (!hasDelta || (Number.isFinite(delta) && delta >= 0))) {
      map[cid] = `实测稳住 ${improved} 次`;
    }
  });
  return map;
}

function defaultAssignment() {
  return {
    phase: "start",
    cadence: "daily",
    focus_capability: "",
    status: "active",
    start_date: todayKey(),
    goal_text: "",
  };
}

function optionLabel(options, value, fallback) {
  const found = options.find((item) => item.value === value);
  return found ? found.label : fallback;
}

function dateText(value) {
  const matched = String(value || "").match(/^(\d{4})-(\d{2})-(\d{2})/);
  return matched ? `${matched[1]}年${Number(matched[2])}月${Number(matched[3])}日` : "选择开始日期";
}

function assignmentView(assignment) {
  const safe = { ...defaultAssignment(), ...(assignment || {}) };
  const phaseLabel = optionLabel(PHASE_OPTIONS, safe.phase, "起步");
  const cadenceLabel = optionLabel(CADENCE_OPTIONS, safe.cadence, "每日轻练");
  const statusLabel = optionLabel(STATUS_OPTIONS, safe.status, "进行中");
  return {
    assignment: safe,
    startDateText: dateText(safe.start_date),
    goalCount: String(safe.goal_text || "").length,
    rhythmSummaryText: `${phaseLabel} / ${cadenceLabel} / ${statusLabel}`,
  };
}

function buildValidAssignmentPayload(current, overrides = {}) {
  const merged = { ...defaultAssignment(), ...(current || {}), ...(overrides || {}) };
  const phase = VALID_PHASES.has(merged.phase) ? merged.phase : "start";
  const cadence = VALID_CADENCES.has(merged.cadence) ? merged.cadence : "daily";
  const status = VALID_STATUSES.has(merged.status) ? merged.status : "active";
  const rawFocus = String(merged.focus_capability || "").trim().toLowerCase();
  const focusCapability = VALID_CAPABILITIES.has(rawFocus) ? rawFocus : "";
  const startDate = DATE_KEY_RE.test(String(merged.start_date || "").trim())
    ? String(merged.start_date).trim()
    : todayKey();
  const goalText = String(merged.goal_text || "").trim().slice(0, 200);
  return {
    phase,
    cadence,
    focus_capability: focusCapability,
    status,
    start_date: startDate,
    goal_text: goalText,
  };
}

function parseWeeklyPlanAnchors(raw) {
  const fallback = { selectedCardIds: [], anchors: [], updatedAt: "" };
  if (!raw || typeof raw !== "object") return fallback;
  if (Array.isArray(raw)) {
    return { selectedCardIds: [], anchors: raw.slice(0, 20), updatedAt: "" };
  }
  const rawCards = Array.isArray(raw.selectedCardIds)
    ? raw.selectedCardIds
    : (Array.isArray(raw.selected_card_ids) ? raw.selected_card_ids : []);
  const selectedCardIds = [...new Set(rawCards.map((x) => String(x || "").trim()).filter(Boolean))].slice(0, 3);
  const anchors = Array.isArray(raw.anchors) ? raw.anchors.slice(0, 20) : [];
  return {
    selectedCardIds,
    anchors,
    updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : "",
  };
}

function readLocalAnchors(userId) {
  if (!userId) return { selectedCardIds: [], anchors: [], updatedAt: "" };
  try {
    const raw = wx.getStorageSync(`${ANCHORS_LOCAL_PREFIX}${userId}`);
    return parseWeeklyPlanAnchors(raw);
  } catch (error) {
    return { selectedCardIds: [], anchors: [], updatedAt: "" };
  }
}

function writeLocalAnchors(userId, data) {
  if (!userId) return;
  try {
    wx.setStorageSync(`${ANCHORS_LOCAL_PREFIX}${userId}`, data);
  } catch (error) {}
}

function buildSlotViews(selectedCardIds = [], titleMap = {}, coolingMap = {}) {
  return [0, 1, 2].map((idx) => {
    const cardId = selectedCardIds[idx] || "";
    return {
      slotNo: idx + 1,
      cardId,
      filled: Boolean(cardId),
      title: cardId ? (titleMap[cardId] || DEFAULT_CARD_TITLES[cardId] || "已选微练卡") : `第 ${idx + 1} 格顺手卡位`,
      coolingBadge: cardId ? (coolingMap[cardId] || "") : "",
    };
  });
}

function buildQuoteState(logs = []) {
  const userThoughts = (logs || [])
    .map((item) => String((item && item.thought) || "").trim())
    .filter(Boolean);
  if (userThoughts.length) {
    return {
      hasPersonalThought: true,
      showQuoteBlock: true,
      isExampleQuote: false,
      quote: {
        label: `近期记录里出现过 ${userThoughts.length} 次`,
        text: userThoughts[0],
      },
    };
  }
  if (!logs || !logs.length) {
    return {
      hasPersonalThought: false,
      showQuoteBlock: false,
      isExampleQuote: true,
      quote: resolveRecurringQuote(),
    };
  }
  const fallback = resolveRecurringQuote();
  return {
    hasPersonalThought: false,
    showQuoteBlock: true,
    isExampleQuote: true,
    quote: {
      label: "常见高标准内心独白参考",
      text: fallback.text,
    },
  };
}

const DEFAULT_DK09_HOTLINES = [
  { number: "12356", official_name: "全国心理援助热线" },
  { number: "120", official_name: "医疗急救" },
  { number: "110", official_name: "报警求助" },
  { number: "12338", official_name: "妇联维权热线" },
];

function extractQueryParam(route, key) {
  const m = String(route || "").match(new RegExp(`[?&]${key}=([^&]+)`));
  return m ? safeDecodeQuery(m[1]).trim() : "";
}

function mapNextLightStepRoute(step) {
  if (!step || typeof step !== "object") return "";
  const kind = String(step.kind || "").trim().toLowerCase();
  if (kind === "grounding" || String(step.route || "").trim() === "/emergency") {
    return "/pages/emergency-guide/index";
  }
  if (kind === "workshop") {
    const wsKey = String(step.workshop_key || extractQueryParam(step.route, "workshop") || "").trim();
    const rawTier = String(step.tier || extractQueryParam(step.route, "tier") || "l1").trim().toLowerCase();
    const tier = rawTier === "l2" || rawTier === "l3" ? rawTier : "l1";
    if (!wsKey) return "/subpackages/workshops/pages/workshop-hub/index";
    return `/subpackages/workshops/pages/workshop-hub/index?workshop=${encodeURIComponent(wsKey)}&tier=${encodeURIComponent(tier)}`;
  }
  if (kind === "card") {
    const cardId = String(step.card_id || extractQueryParam(step.route, "card_id") || "").trim();
    if (!cardId) return "/pages/training/index";
    const enc = encodeURIComponent(cardId);
    return `/pages/training-card/index?cardId=${enc}&card_id=${enc}`;
  }
  return "";
}

function formatNextLightStepKindLabel(step) {
  const kind = String((step && step.kind) || "").trim().toLowerCase();
  if (kind === "workshop") {
    const tier = String((step && step.tier) || "").trim().toLowerCase();
    if (tier === "l3") return "工坊沉淀";
    if (tier === "l2") return "工坊深化";
    return "工坊入门";
  }
  if (kind === "card") return "顺手微卡";
  return "安全着陆";
}

function normalizeNextLightStepItem(step) {
  if (!step || typeof step !== "object") return null;
  const title = sanitizeVisibleText(String(step.title || "").trim());
  const rationale = sanitizeVisibleText(String(step.rationale_cn || "").trim());
  const routeUrl = mapNextLightStepRoute(step);
  if (!title || !routeUrl) return null;
  const measured = typeof step.measured_count === "number" && Number.isFinite(step.measured_count)
    ? Math.floor(step.measured_count)
    : 0;
  const hasDelta = step.avg_cooling_delta !== null && step.avg_cooling_delta !== undefined && step.avg_cooling_delta !== "";
  const delta = hasDelta ? Number(step.avg_cooling_delta) : null;
  const coolingBadge = measured > 0 && delta !== null && Number.isFinite(delta) && delta > 0
    ? `实测均降 ${Number(delta.toFixed(1))} 分（${measured} 次）`
    : "";
  return {
    id: `${step.kind || "step"}-${step.card_id || step.workshop_key || title}`,
    kind: String(step.kind || ""),
    kindLabel: formatNextLightStepKindLabel(step),
    title,
    rationale,
    coolingBadge,
    routeUrl,
  };
}

function normalizeNextLightStepPayload(raw) {
  if (!raw || typeof raw !== "object") return { quiet: false, data: null };
  if (raw.quiet_safety_mode === true) {
    const rawHotlines = Array.isArray(raw.hotlines) && raw.hotlines.length
      ? raw.hotlines
          .map((item) => ({
            number: String((item && item.number) || "").replace(/[^\d]/g, ""),
            official_name: sanitizeVisibleText(String((item && item.official_name) || "").trim()),
          }))
          .filter((item) => item.number && item.official_name)
      : [];
    return {
      quiet: true,
      data: {
        message: sanitizeVisibleText(String(raw.message || "").trim())
          || "先不用做练习。可以去一个安全的地方，找信任的人陪一会儿。",
        groundingCopy: sanitizeVisibleText(String((raw.primary_step && raw.primary_step.rationale_cn) || "").trim())
          || "双脚踩稳，慢慢呼气。如果此刻有人身危险，请立即拨打 110 或 120。",
        hotlines: rawHotlines.length ? rawHotlines : DEFAULT_DK09_HOTLINES,
      },
    };
  }
  const primaryStep = normalizeNextLightStepItem(raw.primary_step);
  if (!primaryStep) return { quiet: false, data: null };
  const secondarySteps = (Array.isArray(raw.secondary_steps) ? raw.secondary_steps : [])
    .map(normalizeNextLightStepItem)
    .filter(Boolean)
    .slice(0, 2);
  return {
    quiet: false,
    data: {
      primaryStep,
      secondarySteps,
    },
  };
}

const initialCapabilityView = buildCapabilityWorkshops("body", {});
const initialSlotPicker = buildGroupedSlotPicker([], "body", [], DEFAULT_SLOT_CATALOG, []);
const initialTriggerSuggestions = extractTriggerChipsFromDeepReport(null, "all");

Page({
  data: {
    uiThemeClass: getUiThemeClass(),
    isMinimalTheme: getUiTheme() === THEME_MINIMAL,
    activeChildStage: loadChildStage() || "all",
    nextLightStep: null,
    nextLightStepQuiet: false,
    viewTab: "rhythm",
    twoWeekRange: formatTwoWeekRange(new Date()),
    practiceLogs: [],
    evidenceLogs: [],
    bedtimeClosures: [],
    showQuoteBlock: false,
    isExampleQuote: false,
    recurringQuote: resolveRecurringQuote(),
    nextRecommendedCard: {
      id: "three_second_pause",
      title: "开口前停三秒",
      subtitle: "约 1 分钟，在快要催促前先留出三秒缓冲",
    },
    paywallSource: "four_week_plan",
    loading: true,
    needsLogin: false,
    plan: null,
    planItems: [],
    nextActionUrl: "",
    cardCountMap: {},
    effectiveCards: [],

    capabilityOptions: CAPABILITY_CATALOG.map((item) => ({
      key: item.key,
      title: item.title,
      shortHint: item.shortHint,
    })),
    activeCapability: initialCapabilityView.capability.key,
    activeCapabilityTitle: initialCapabilityView.capability.title,
    capabilityWorkshops: decorateWorkshopsWithPips(initialCapabilityView.workshops, {}),
    workshopMastery: {},
    savingQuickAssignment: false,
    antiStreakNote: ANTI_STREAK_NOTE,

    ifThenAnchors: [],
    anchorReviewOptions: ANCHOR_REVIEW_OPTIONS,
    triggerSuggestions: initialTriggerSuggestions,
    actionChips: DEFAULT_ACTION_CHIPS,
    planBChips: DEFAULT_PLAN_B_CHIPS,
    anchorFormOpen: false,
    anchorPrefillBanner: "",
    editingAnchorId: "",
    anchorTriggerInput: "",
    anchorActionInput: "",
    anchorPlanBInput: "",
    safetyNotice: null,

    planAnchors: { selectedCardIds: [], anchors: [], updatedAt: "" },
    weekSlots: buildSlotViews([], DEFAULT_CARD_TITLES),
    slotGroups: initialSlotPicker.groups,
    slotPickerOpen: false,
    anchorsSyncLabel: "",

    rhythmSettingsOpen: false,
    rhythmSummaryText: "起步 / 每日轻练 / 进行中",
    phaseOptions: PHASE_OPTIONS,
    cadenceOptions: CADENCE_OPTIONS,
    statusOptions: STATUS_OPTIONS,
    assignment: defaultAssignment(),
    startDateText: dateText(todayKey()),
    goalCount: 0,
    savingAssignment: false,
    requestingReminder: false,
    reminder: reminderView(null),
    notification: {
      available: false,
      send_enabled: false,
      template_id: "",
      subscription_mode: "once",
      preference: { consent_status: "unknown" },
    },
    errorMessage: "",
    boundaryNotice: "练习建议只用于自我观察和自助练习，不构成诊断、治疗方案或固定评价。",
    platform: getPlatform(),
    commerceSuppressed: safetyState.isCommerceSuppressed(),
    commerceAvailable: false,
    hasFourWeekEntitlement: false,
    paywallSkus: [],
    paywallShow: false,
  },

  onLoad(options = {}) {
    this._disposed = false;
    this.syncUiTheme();
    this._cloudState = null;
    this._cloudVersion = 0;
    this._cardTitleMap = { ...DEFAULT_CARD_TITLES };
    if (this._unsubSafety) this._unsubSafety();
    this._unsubSafety = safetyState.subscribe((snap) => {
      if (this._disposed) return;
      if (snap && snap.suppressed) {
        this.setData({ commerceSuppressed: true, commerceAvailable: false, paywallShow: false });
      } else {
        this.setData({ commerceSuppressed: Boolean(snap && snap.suppressed) });
      }
    });
    const parsedPrefill = parsePrefillOptions(options);
    this._pendingPrefill = parsedPrefill;
    const rawTab = String((options && options.tab) || "").trim().toLowerCase();
    const initialTab = parsedPrefill ? "rhythm" : (rawTab === "review" ? "review" : "rhythm");
    this.setData({ viewTab: initialTab });
    this.syncNavTitle(initialTab);
  },

  syncNavTitle(tab) {
    if (typeof wx !== "undefined" && typeof wx.setNavigationBarTitle === "function") {
      wx.setNavigationBarTitle({
        title: tab === "review" ? "这两周复盘" : "个人练习计划",
        fail: () => {},
      });
    }
  },

  invalidateRequests() {
    if (this._quickReconcileTimer) {
      clearTimeout(this._quickReconcileTimer);
      this._quickReconcileTimer = null;
    }
    this._quickSaveSettledMax = 0;
    this._latestQuickPayload = null;
    this._planReqId = (this._planReqId || 0) + 1;
    this._commerceReqId = (this._commerceReqId || 0) + 1;
    this._notifReqId = (this._notifReqId || 0) + 1;
    this._saveReqId = (this._saveReqId || 0) + 1;
    this._quickSaveReqId = (this._quickSaveReqId || 0) + 1;
    this._reminderReqId = (this._reminderReqId || 0) + 1;
    this._anchorsReqId = (this._anchorsReqId || 0) + 1;
    this._deepReportReqId = (this._deepReportReqId || 0) + 1;
    this._nextLightStepReqId = (this._nextLightStepReqId || 0) + 1;
  },

  onUnload() {
    this._disposed = true;
    if (this._unsubSafety) {
      this._unsubSafety();
      this._unsubSafety = null;
    }
    this.invalidateRequests();
  },

  onShow() {
    this.syncUiTheme();
    const suppressed = safetyState.isCommerceSuppressed();
    const logs = loadPracticeLogs();
    const evidenceLogs = filterExperimentLogs(logs, 10).map(formatExperimentEvidenceRow);
    const bedtimeClosures = formatRecentBedtimeClosures(loadBedtimeClosures(), 3);
    const quoteState = buildQuoteState(logs);
    const basePatch = {
      twoWeekRange: formatTwoWeekRange(new Date()),
      practiceLogs: logs,
      evidenceLogs,
      bedtimeClosures,
      showQuoteBlock: quoteState.showQuoteBlock,
      isExampleQuote: quoteState.isExampleQuote,
      recurringQuote: quoteState.quote,
      commerceSuppressed: suppressed,
    };
    if (suppressed) {
      basePatch.paywallShow = false;
      basePatch.commerceAvailable = false;
    }
    this.setData(basePatch);

    const authUser = getAuthUser();
    if (!authUser || !isLoggedIn()) {
      this.invalidateRequests();
      this._cloudState = null;
      this._cloudVersion = 0;
      this._cardTitleMap = { ...DEFAULT_CARD_TITLES };
      this._lastSession = captureAuthSession();
      const guestCap = buildCapabilityWorkshops("body", {});
      const guestSlots = buildGroupedSlotPicker([], "body", [], DEFAULT_SLOT_CATALOG, []);
      this.setData({
        loading: false,
        needsLogin: true,
        nextLightStep: null,
        nextLightStepQuiet: false,
        plan: null,
        planItems: [],
        nextActionUrl: "",
        cardCountMap: {},
        effectiveCards: [],
        ifThenAnchors: [],
        workshopMastery: {},
        activeCapability: guestCap.capability.key,
        activeCapabilityTitle: guestCap.capability.title,
        capabilityWorkshops: decorateWorkshopsWithPips(guestCap.workshops, {}),
        planAnchors: { selectedCardIds: [], anchors: [], updatedAt: "" },
        weekSlots: buildSlotViews([], this._cardTitleMap, {}),
        slotGroups: guestSlots.groups,
        slotPickerOpen: false,
        anchorFormOpen: false,
        anchorPrefillBanner: "",
        editingAnchorId: "",
        safetyNotice: null,
        commerceAvailable: false,
        paywallSkus: [],
        hasFourWeekEntitlement: false,
        paywallShow: false,
        errorMessage: "",
        savingAssignment: false,
        savingQuickAssignment: false,
        requestingReminder: false,
        ...assignmentView(defaultAssignment()),
      });
      return;
    }

    this.setData({ needsLogin: false });
    const sessionSwitched = Boolean(this._lastSession && !isCurrentAuthSession(this._lastSession));
    if (sessionSwitched) {
      this.invalidateRequests();
      this._cloudState = null;
      this._cloudVersion = 0;
      this._cardTitleMap = { ...DEFAULT_CARD_TITLES };
      this.setData({
        nextLightStep: null,
        nextLightStepQuiet: false,
        plan: null,
        planItems: [],
        nextActionUrl: "",
        cardCountMap: {},
        effectiveCards: [],
        ifThenAnchors: [],
        workshopMastery: {},
        activeCapability: "body",
        activeCapabilityTitle: "稳住身体",
        slotPickerOpen: false,
        anchorFormOpen: false,
        anchorPrefillBanner: "",
        editingAnchorId: "",
        anchorTriggerInput: "",
        anchorActionInput: "",
        anchorPlanBInput: "",
        safetyNotice: null,
        anchorsSyncLabel: "",
        commerceAvailable: false,
        paywallSkus: [],
        hasFourWeekEntitlement: false,
        paywallShow: false,
        errorMessage: "",
        savingAssignment: false,
        savingQuickAssignment: false,
        requestingReminder: false,
        ...assignmentView(defaultAssignment()),
      });
    }
    this._lastSession = captureAuthSession();

    const childStageId = loadChildStage();
    const stageProfile = getChildStageProfile(childStageId);
    const localSlotState = readLocalAnchors(authUser.id);
    const localIfThen = loadIfThenAnchors();
    const localMastery = loadWorkshopMastery();
    const { anchors: mergedLocalAnchors } = migrateAndMergeAnchors([], localSlotState.anchors, localIfThen);
    const activeCapKey = sessionSwitched ? "body" : normalizeCapabilityKey(this.data.activeCapability);
    const capView = buildCapabilityWorkshops(activeCapKey, localMastery);
    const activeEffective = sessionSwitched ? [] : this.data.effectiveCards;
    const coolingMap = buildCoolingBadgeMap(activeEffective);
    const grouped = buildGroupedSlotPicker(
      activeEffective,
      capView.capability.key,
      sessionSwitched ? [] : this.data.planItems,
      DEFAULT_SLOT_CATALOG,
      localSlotState.selectedCardIds,
    );
    Object.assign(this._cardTitleMap, grouped.titleMap);

    let prefillPatch = {};
    if (this._pendingPrefill && !suppressed) {
      const prefill = this._pendingPrefill;
      this._pendingPrefill = null;
      prefillPatch = {
        viewTab: "rhythm",
        anchorFormOpen: true,
        editingAnchorId: "",
        anchorTriggerInput: prefill.trigger,
        anchorActionInput: this.data.anchorActionInput || prefill.action,
        anchorPlanBInput: "",
        anchorPrefillBanner: prefill.bannerText,
      };
    } else if (suppressed) {
      this._pendingPrefill = null;
    }

    this.setData({
      activeChildStage: childStageId || "all",
      planAnchors: { ...localSlotState, anchors: [] },
      ifThenAnchors: mergedLocalAnchors,
      workshopMastery: localMastery,
      activeCapability: capView.capability.key,
      activeCapabilityTitle: capView.capability.title,
      capabilityWorkshops: decorateWorkshopsWithPips(capView.workshops, localMastery),
      weekSlots: buildSlotViews(localSlotState.selectedCardIds, this._cardTitleMap, coolingMap),
      slotGroups: grouped.groups,
      triggerSuggestions: extractTriggerChipsFromDeepReport(null, childStageId, stageProfile),
      ...prefillPatch,
    });

    this.loadPlan();
    this.loadNextLightStep();
    this.loadWorkbenchCloudState();
    this.loadTriggerSuggestions();
    this.loadNotificationConfig();
    this.loadCommerceState();
  },

  syncUiTheme() {
    const uiThemeClass = getUiThemeClass();
    const isMinimalTheme = getUiTheme() === THEME_MINIMAL;
    if (this.data.uiThemeClass !== uiThemeClass || this.data.isMinimalTheme !== isMinimalTheme) {
      this.setData({ uiThemeClass, isMinimalTheme });
    }
  },

  switchViewTab(event) {
    const tab = event.currentTarget.dataset.tab === "review" ? "review" : "rhythm";
    if (tab === this.data.viewTab) return;
    vibrateLight();
    this.setData({ viewTab: tab });
    this.syncNavTitle(tab);
    if (tab === "rhythm") {
      if (!getAuthUser() || !isLoggedIn()) {
        this.setData({ needsLogin: true, loading: false });
        return;
      }
      if (!this.data.plan) {
        this.loadPlan();
        this.loadNextLightStep();
        this.loadWorkbenchCloudState();
        this.loadTriggerSuggestions();
        this.loadNotificationConfig();
        this.loadCommerceState();
      }
    }
  },

  refreshSlotViews(overrides = {}) {
    const effectiveCards = overrides.effectiveCards !== undefined ? overrides.effectiveCards : this.data.effectiveCards;
    const focusCapability = overrides.activeCapability !== undefined ? overrides.activeCapability : this.data.activeCapability;
    const planItems = overrides.planItems !== undefined ? overrides.planItems : this.data.planItems;
    const selectedCardIds = overrides.selectedCardIds !== undefined
      ? overrides.selectedCardIds
      : (this.data.planAnchors && this.data.planAnchors.selectedCardIds) || [];
    const grouped = buildGroupedSlotPicker(effectiveCards, focusCapability, planItems, DEFAULT_SLOT_CATALOG, selectedCardIds);
    Object.assign(this._cardTitleMap, grouped.titleMap);
    const coolingMap = buildCoolingBadgeMap(effectiveCards);
    return {
      slotGroups: grouped.groups,
      weekSlots: buildSlotViews(selectedCardIds, this._cardTitleMap, coolingMap),
    };
  },

  loadNextLightStep() {
    if (this._disposed || typeof api.getNextLightStep !== "function") return;
    const authUser = getAuthUser();
    if (!authUser || !authUser.id || !isLoggedIn()) {
      this.setData({ nextLightStep: null, nextLightStepQuiet: false });
      return;
    }
    const session = captureAuthSession();
    const reqId = this._nextLightStepReqId = (this._nextLightStepReqId || 0) + 1;
    api
      .getNextLightStep({ child_stage: this.data.activeChildStage || "all" })
      .then((res) => {
        if (this._disposed || reqId !== this._nextLightStepReqId || !isCurrentAuthSession(session)) return;
        const normalized = normalizeNextLightStepPayload(res);
        this.setData({
          nextLightStep: normalized.data,
          nextLightStepQuiet: normalized.quiet,
        });
      })
      .catch(() => {
        if (this._disposed || reqId !== this._nextLightStepReqId || !isCurrentAuthSession(session)) return;
        this.setData({ nextLightStep: null, nextLightStepQuiet: false });
      });
  },

  openNextLightStep(event) {
    const url = String(
      (event && event.currentTarget && event.currentTarget.dataset && event.currentTarget.dataset.url) || "",
    ).trim();
    if (!url) return;
    if (url === "/pages/emergency-guide/index") {
      navigateCrisis();
      return;
    }
    vibrateLight();
    navigateSafe(url);
  },

  dialNextStepHotline(event) {
    const number = String(
      (event && event.currentTarget && event.currentTarget.dataset && event.currentTarget.dataset.number) || "",
    ).trim();
    if (!number) return;
    dialNumber(number);
  },

  loadWorkbenchCloudState() {
    if (this._disposed || typeof api.getPerfectionismState !== "function") return;
    const authUser = getAuthUser();
    if (!authUser || !authUser.id) return;
    const session = captureAuthSession();
    const reqId = this._anchorsReqId = (this._anchorsReqId || 0) + 1;
    pullPerfectionismCloudState(api)
      .then((pulled) => {
        if (this._disposed || reqId !== this._anchorsReqId || !isCurrentAuthSession(session)) return;
        const remoteState = (pulled && pulled.state && typeof pulled.state === "object") ? pulled.state : {};
        this._cloudState = remoteState;
        this._cloudVersion = Number(pulled && pulled.version) || 0;

        const remoteWeekly = parseWeeklyPlanAnchors(remoteState.weekly_plan_anchors);
        const currentSelected = (this.data.planAnchors && this.data.planAnchors.selectedCardIds) || [];
        const selectedCardIds = remoteWeekly.selectedCardIds.length ? remoteWeekly.selectedCardIds : currentSelected;
        const localSlotState = readLocalAnchors(authUser.id);
        const { anchors, migratedFromLegacy } = migrateAndMergeAnchors(
          remoteState.if_then_anchors,
          remoteWeekly.anchors.length ? remoteWeekly.anchors : localSlotState.anchors,
          loadIfThenAnchors(),
        );
        replaceIfThenAnchors(anchors);
        const nextWeekly = {
          selectedCardIds,
          anchors: [],
          updatedAt: remoteWeekly.updatedAt || "",
        };
        writeLocalAnchors(authUser.id, nextWeekly);

        const nextMastery = remoteState.workshop_mastery && typeof remoteState.workshop_mastery === "object"
          ? replaceWorkshopMastery(remoteState.workshop_mastery)
          : loadWorkshopMastery();
        const capView = buildCapabilityWorkshops(this.data.activeCapability, nextMastery);

        let bedtimeClosures = this.data.bedtimeClosures;
        if (Array.isArray(remoteState.bedtime_closures) && remoteState.bedtime_closures.length) {
          const mergedClosures = replaceBedtimeClosures([...loadBedtimeClosures(), ...remoteState.bedtime_closures]);
          bedtimeClosures = formatRecentBedtimeClosures(mergedClosures, 3);
        }

        const slotViews = this.refreshSlotViews({ selectedCardIds });
        this.setData({
          planAnchors: nextWeekly,
          ifThenAnchors: anchors,
          workshopMastery: nextMastery,
          activeCapability: capView.capability.key,
          activeCapabilityTitle: capView.capability.title,
          capabilityWorkshops: decorateWorkshopsWithPips(capView.workshops, nextMastery),
          ...slotViews,
          anchorsSyncLabel: "网页与小程序互通",
          bedtimeClosures,
        });

        if (migratedFromLegacy && typeof api.savePerfectionismState === "function") {
          patchPerfectionismCloudFields(api, { if_then_anchors: anchors }, [])
            .then((saved) => {
              if (!this._disposed && isCurrentAuthSession(session) && saved && saved.state) {
                this._cloudState = saved.state;
                this._cloudVersion = Number(saved.version) || this._cloudVersion;
              }
            })
            .catch(() => {});
        }
      })
      .catch(() => {
        if (this._disposed || reqId !== this._anchorsReqId || !isCurrentAuthSession(session)) return;
        this.setData({ anchorsSyncLabel: "本机已暂存" });
      });
  },

  loadTriggerSuggestions() {
    if (this._disposed || typeof api.getLatestDeepReport !== "function") return;
    if (safetyState.isCommerceSuppressed()) return;
    const authUser = getAuthUser();
    if (!authUser || !authUser.id) return;
    const session = captureAuthSession();
    const reqId = this._deepReportReqId = (this._deepReportReqId || 0) + 1;
    const childStageId = loadChildStage();
    const stageProfile = getChildStageProfile(childStageId);
    api.getLatestDeepReport()
      .then((report) => {
        if (this._disposed || reqId !== this._deepReportReqId || !isCurrentAuthSession(session)) return;
        this.setData({
          triggerSuggestions: extractTriggerChipsFromDeepReport(report, childStageId, stageProfile),
        });
      })
      .catch(() => {
        if (this._disposed || reqId !== this._deepReportReqId || !isCurrentAuthSession(session)) return;
        this.setData({
          triggerSuggestions: extractTriggerChipsFromDeepReport(null, childStageId, stageProfile),
        });
      });
  },

  async ensureCloudHydrated() {
    if (this._cloudState || typeof api.getPerfectionismState !== "function") return;
    const pulled = await pullPerfectionismCloudState(api).catch(() => null);
    if (pulled && pulled.state && typeof pulled.state === "object") {
      this._cloudState = pulled.state;
      this._cloudVersion = Number(pulled.version) || 0;
    }
  },

  async persistIfThenAnchors(nextAnchors, { isDelete = false } = {}) {
    const authUser = getAuthUser();
    const normalized = (Array.isArray(nextAnchors) ? nextAnchors : [])
      .map((item, idx) => normalizeAnchorItem(item, `anc-${idx}`))
      .filter(Boolean)
      .slice(0, 50);
    replaceIfThenAnchors(normalized);
    this.setData({
      ifThenAnchors: normalized,
      anchorsSyncLabel: "正在同步...",
    });
    if (!authUser || !authUser.id || typeof api.savePerfectionismState !== "function") {
      this.setData({ anchorsSyncLabel: "本机已保存" });
      return;
    }
    const session = captureAuthSession();
    try {
      await this.ensureCloudHydrated();
      if (this._disposed || !isCurrentAuthSession(session)) return;
      let payloadAnchors = normalized;
      if (!isDelete && this._cloudState && Array.isArray(this._cloudState.if_then_anchors)) {
        const seen = new Set();
        const merged = [];
        [...normalized, ...this._cloudState.if_then_anchors].forEach((item, idx) => {
          const norm = normalizeAnchorItem(item, `anc-m-${idx}`);
          if (norm && !seen.has(norm.id)) {
            seen.add(norm.id);
            merged.push(norm);
          }
        });
        payloadAnchors = merged.slice(0, 50);
        replaceIfThenAnchors(payloadAnchors);
        this.setData({ ifThenAnchors: payloadAnchors });
      }
      const overrides = isDelete && this._cloudState ? ["if_then_anchors"] : [];
      const result = await patchPerfectionismCloudFields(
        api,
        { if_then_anchors: payloadAnchors },
        overrides,
      );
      if (this._disposed || !isCurrentAuthSession(session)) return;
      if (result && result.synced) {
        this._cloudState = result.state || this._cloudState;
        this._cloudVersion = Number(result.version) || this._cloudVersion;
        this.setData({ anchorsSyncLabel: "已同步" });
      } else {
        this.setData({ anchorsSyncLabel: "已存本机，联网后同步" });
      }
    } catch (error) {
      if (!this._disposed && isCurrentAuthSession(session)) {
        this.setData({ anchorsSyncLabel: "已存本机，联网后同步" });
      }
    }
  },

  async persistSelectedCardIds(nextSelectedCardIds) {
    const authUser = getAuthUser();
    const selectedCardIds = [...new Set((nextSelectedCardIds || []).map((x) => String(x || "").trim()).filter(Boolean))].slice(0, 3);
    const existingWeekly = (this._cloudState && this._cloudState.weekly_plan_anchors && typeof this._cloudState.weekly_plan_anchors === "object" && !Array.isArray(this._cloudState.weekly_plan_anchors))
      ? this._cloudState.weekly_plan_anchors
      : {};
    const nextWeekly = {
      ...existingWeekly,
      selectedCardIds,
      anchors: [],
      updatedAt: new Date().toISOString(),
    };
    if (authUser && authUser.id) writeLocalAnchors(authUser.id, nextWeekly);
    const slotViews = this.refreshSlotViews({ selectedCardIds });
    this.setData({
      planAnchors: nextWeekly,
      ...slotViews,
      anchorsSyncLabel: "正在同步...",
    });
    if (!authUser || !authUser.id || typeof api.savePerfectionismState !== "function") {
      this.setData({ anchorsSyncLabel: "本机已保存" });
      return;
    }
    const session = captureAuthSession();
    try {
      await this.ensureCloudHydrated();
      if (this._disposed || !isCurrentAuthSession(session)) return;
      const result = await patchPerfectionismCloudFields(
        api,
        { weekly_plan_anchors: nextWeekly },
        [],
      );
      if (this._disposed || !isCurrentAuthSession(session)) return;
      if (result && result.synced) {
        this._cloudState = result.state || this._cloudState;
        this._cloudVersion = Number(result.version) || this._cloudVersion;
        this.setData({ anchorsSyncLabel: "已同步" });
      } else {
        this.setData({ anchorsSyncLabel: "已存本机，联网后同步" });
      }
    } catch (error) {
      if (!this._disposed && isCurrentAuthSession(session)) {
        this.setData({ anchorsSyncLabel: "已存本机，联网后同步" });
      }
    }
  },

  selectFocusCapability(event) {
    const rawKey = (event && event.currentTarget && event.currentTarget.dataset && event.currentTarget.dataset.capability) || "";
    const nextCap = normalizeCapabilityKey(rawKey);
    vibrateLight();
    const capView = buildCapabilityWorkshops(nextCap, this.data.workshopMastery);
    const nextAssignment = { ...this.data.assignment, focus_capability: nextCap };
    const slotViews = this.refreshSlotViews({ activeCapability: nextCap });
    this.setData({
      activeCapability: capView.capability.key,
      activeCapabilityTitle: capView.capability.title,
      capabilityWorkshops: decorateWorkshopsWithPips(capView.workshops, this.data.workshopMastery),
      ...assignmentView(nextAssignment),
      ...slotViews,
    });
    this.saveQuickAssignment(
      { focus_capability: nextCap },
      `已切到「${capView.capability.title}」`,
    );
  },

  selectQuickCadence(event) {
    const nextCadence = String(
      (event && event.currentTarget && event.currentTarget.dataset && event.currentTarget.dataset.cadence) || "",
    ).trim();
    if (!VALID_CADENCES.has(nextCadence)) return;
    vibrateLight();
    const cadenceOpt = CADENCE_OPTIONS.find((item) => item.value === nextCadence);
    const nextAssignment = {
      ...this.data.assignment,
      cadence: nextCadence,
      cadence_label: cadenceOpt ? cadenceOpt.shortLabel : nextCadence,
    };
    this.setData(assignmentView(nextAssignment));
    this.saveQuickAssignment(
      { cadence: nextCadence },
      `已切到「${cadenceOpt ? cadenceOpt.shortLabel : nextCadence}」节奏`,
    );
  },

  saveQuickAssignment(patch, successToast) {
    if (this._disposed || typeof api.saveTrainingPlanAssignment !== "function") return;
    if (!getAuthUser() || !isLoggedIn()) return;
    if (this._quickReconcileTimer) {
      clearTimeout(this._quickReconcileTimer);
      this._quickReconcileTimer = null;
    }
    const session = captureAuthSession();
    const reqId = this._quickSaveReqId = (this._quickSaveReqId || 0) + 1;
    const payload = buildValidAssignmentPayload(this.data.assignment, patch);
    this._latestQuickPayload = payload;
    this.setData({ savingQuickAssignment: true });
    api.saveTrainingPlanAssignment(payload)
      .then((saved) => {
        if (this._disposed || !isCurrentAuthSession(session)) return;
        const settledOutOfOrder = (this._quickSaveSettledMax || 0) > reqId;
        this._quickSaveSettledMax = Math.max(this._quickSaveSettledMax || 0, reqId);
        if (reqId !== this._quickSaveReqId) {
          if (settledOutOfOrder && this._latestQuickPayload) {
            if (this._quickReconcileTimer) clearTimeout(this._quickReconcileTimer);
            const expectedReqId = this._quickSaveReqId;
            const reconcilePayload = { ...this._latestQuickPayload };
            this._quickReconcileTimer = setTimeout(() => {
              this._quickReconcileTimer = null;
              if (this._disposed || !isCurrentAuthSession(session) || expectedReqId !== this._quickSaveReqId) return;
              api.saveTrainingPlanAssignment(reconcilePayload).catch(() => {});
            }, 300);
            if (this._quickReconcileTimer && typeof this._quickReconcileTimer.unref === "function") {
              this._quickReconcileTimer.unref();
            }
          }
          return;
        }
        if (saved && saved.risk_level === "high") {
          this.setData({ savingQuickAssignment: false });
          this.handleHighRiskResponse(saved);
          return;
        }
        const nextCap = saved && saved.focus_capability
          ? normalizeCapabilityKey(saved.focus_capability)
          : this.data.activeCapability;
        const capView = buildCapabilityWorkshops(nextCap, this.data.workshopMastery);
        const slotViews = this.refreshSlotViews({ activeCapability: nextCap });
        this.setData({
          ...assignmentView(saved || payload),
          activeCapability: capView.capability.key,
          activeCapabilityTitle: capView.capability.title,
          capabilityWorkshops: decorateWorkshopsWithPips(capView.workshops, this.data.workshopMastery),
          ...slotViews,
          savingQuickAssignment: false,
        });
        if (successToast && typeof wx !== "undefined" && typeof wx.showToast === "function") {
          wx.showToast({ title: successToast, icon: "none" });
        }
      })
      .catch((error) => {
        if (this._disposed || reqId !== this._quickSaveReqId || !isCurrentAuthSession(session)) return;
        this.setData({ savingQuickAssignment: false });
        if (typeof wx !== "undefined" && typeof wx.showToast === "function") {
          wx.showToast({ title: (error && error.message) || "保存失败，请稍后再试", icon: "none" });
        }
      });
  },

  handleHighRiskResponse(payload) {
    safetyState.applyRiskAssessment({
      risk_tier: "high",
      risk_level: "high",
      safe_response: payload && payload.safe_response,
    });
    this.setData({
      commerceSuppressed: true,
      commerceAvailable: false,
      paywallShow: false,
    });
    if (typeof wx !== "undefined" && typeof wx.showToast === "function") {
      wx.showToast({ title: "已为你优先打开安全支持指引", icon: "none" });
    }
    navigateCrisis();
  },

  openWorkshop(event) {
    const url = String(
      (event && event.currentTarget && event.currentTarget.dataset && event.currentTarget.dataset.url) || "",
    ).trim();
    if (!url) return;
    vibrateLight();
    navigateSafe(url);
  },

  openPatternMap() {
    vibrateLight();
    navigateSafe("/pages/weekly-report/index?tab=pattern");
  },

  openEmergencyGuide() {
    navigateCrisis();
  },

  toggleSlotPicker() {
    vibrateLight();
    this.setData({ slotPickerOpen: !this.data.slotPickerOpen });
  },

  toggleSlotCard(event) {
    const cardId = String((event.currentTarget.dataset && event.currentTarget.dataset.cardId) || "");
    if (!cardId) return;
    vibrateLight();
    const current = [...(this.data.planAnchors.selectedCardIds || [])];
    const idx = current.indexOf(cardId);
    if (idx >= 0) {
      current.splice(idx, 1);
    } else {
      if (current.length >= 3) {
        wx.showToast({ title: "手边最多放 3 张顺手卡，轻装更容易用上", icon: "none" });
        return;
      }
      current.push(cardId);
    }
    this.persistSelectedCardIds(current);
  },

  onSlotTap(event) {
    const cardId = String((event.currentTarget.dataset && event.currentTarget.dataset.cardId) || "");
    if (cardId) {
      navigateSafe(`/pages/task-detail/index?card_id=${encodeURIComponent(cardId)}`);
      return;
    }
    this.toggleSlotPicker();
  },

  toggleAnchorForm() {
    vibrateLight();
    const nextOpen = !this.data.anchorFormOpen;
    this.setData({
      anchorFormOpen: nextOpen,
      ...(nextOpen ? {} : {
        editingAnchorId: "",
        anchorTriggerInput: "",
        anchorActionInput: "",
        anchorPlanBInput: "",
        anchorPrefillBanner: "",
      }),
    });
  },

  cancelAnchorForm() {
    vibrateLight();
    this.setData({
      anchorFormOpen: false,
      editingAnchorId: "",
      anchorTriggerInput: "",
      anchorActionInput: "",
      anchorPlanBInput: "",
      anchorPrefillBanner: "",
    });
  },

  onAnchorTriggerInput(event) {
    this.setData({ anchorTriggerInput: event.detail.value });
  },

  onAnchorActionInput(event) {
    this.setData({ anchorActionInput: event.detail.value });
  },

  onAnchorPlanBInput(event) {
    this.setData({ anchorPlanBInput: event.detail.value });
  },

  pickTriggerChip(event) {
    const text = String((event.currentTarget.dataset && event.currentTarget.dataset.text) || "").trim();
    if (!text) return;
    vibrateLight();
    this.setData({ anchorTriggerInput: text });
  },

  pickActionChip(event) {
    const text = String((event.currentTarget.dataset && event.currentTarget.dataset.text) || "").trim();
    if (!text) return;
    vibrateLight();
    this.setData({ anchorActionInput: text });
  },

  pickPlanBChip(event) {
    const text = String((event.currentTarget.dataset && event.currentTarget.dataset.text) || "").trim();
    if (!text) return;
    vibrateLight();
    this.setData({ anchorPlanBInput: text });
  },

  editIfThenAnchor(event) {
    const id = String((event.currentTarget.dataset && event.currentTarget.dataset.id) || "");
    if (!id) return;
    const found = (this.data.ifThenAnchors || []).find((item) => item && item.id === id);
    if (!found) return;
    vibrateLight();
    this.setData({
      anchorFormOpen: true,
      editingAnchorId: found.id,
      anchorTriggerInput: found.trigger || "",
      anchorActionInput: found.action || "",
      anchorPlanBInput: found.plan_b || "",
    });
  },

  saveIfThenAnchor() {
    const trigger = String(this.data.anchorTriggerInput || "").trim().slice(0, 120);
    const action = String(this.data.anchorActionInput || "").trim().slice(0, 140);
    const planB = String(this.data.anchorPlanBInput || "").trim().slice(0, 120);
    if (!trigger || !action) {
      wx.showToast({ title: "请填写触发情境和准备先做的微动作", icon: "none" });
      return;
    }

    const risk = evaluateOfflineRisk(
      { text: [trigger, action, planB].filter(Boolean) },
      { state: safetyState.getEngineState() },
    );
    if (risk && risk.risk_tier === "high") {
      safetyState.applyRiskAssessment(risk);
      this.setData({
        commerceSuppressed: true,
        commerceAvailable: false,
        paywallShow: false,
      });
      wx.showToast({ title: "已为你优先打开安全支持指引", icon: "none" });
      navigateCrisis();
      return;
    }
    if (risk && (risk.needs_confirmation || risk.risk_tier === "medium")) {
      safetyState.applyRiskAssessment(risk);
      this.setData({
        commerceSuppressed: true,
        commerceAvailable: false,
        paywallShow: false,
        safetyNotice: {
          title: "先照顾好此刻的自己",
          text: "如果你正觉得扛不住或很煎熬，可以随时拨打全国统一心理援助热线 12356，或查看安全支持指引。",
        },
      });
    }

    vibrateLight();
    const editingId = String(this.data.editingAnchorId || "").trim();
    const existingList = Array.isArray(this.data.ifThenAnchors) ? this.data.ifThenAnchors : [];
    let nextList;
    if (editingId) {
      nextList = existingList.map((item) => {
        if (!item || item.id !== editingId) return item;
        return normalizeAnchorItem({
          ...item,
          trigger,
          action,
          plan_b: planB,
          savedAt: formatMonthDayLabel(new Date()),
        }, editingId);
      }).filter(Boolean);
    } else {
      const created = normalizeAnchorItem({
        id: `anc-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        trigger,
        action,
        plan_b: planB,
        cadence: this.data.assignment.cadence || "",
        review_status: "",
        source: "workbench",
        savedAt: formatMonthDayLabel(new Date()),
      });
      nextList = created ? [created, ...existingList].slice(0, 50) : existingList;
    }

    this.setData({
      anchorTriggerInput: "",
      anchorActionInput: "",
      anchorPlanBInput: "",
      editingAnchorId: "",
      anchorFormOpen: false,
      anchorPrefillBanner: "",
    });
    this.persistIfThenAnchors(nextList);
    if (typeof api.trackProductEvent === "function") {
      api.trackProductEvent("retention_hook_set", { hook_type: "if_then_anchor", source: "personalized_plan" }).catch(() => {});
    }
  },

  setAnchorReviewStatus(event) {
    const id = String((event.currentTarget.dataset && event.currentTarget.dataset.id) || "");
    const status = String((event.currentTarget.dataset && event.currentTarget.dataset.status) || "");
    if (!id || !status) return;
    vibrateLight();
    const nextList = (this.data.ifThenAnchors || []).map((item) => {
      if (!item || item.id !== id) return item;
      const nextStatus = item.review_status === status ? "" : status;
      return { ...item, review_status: nextStatus };
    });
    this.persistIfThenAnchors(nextList);
  },

  removeIfThenAnchor(event) {
    const id = String((event.currentTarget.dataset && event.currentTarget.dataset.id) || "");
    if (!id) return;
    vibrateLight();
    const nextList = (this.data.ifThenAnchors || []).filter((item) => item && item.id !== id);
    this.persistIfThenAnchors(nextList, { isDelete: true });
  },

  toggleRhythmSettings() {
    vibrateLight();
    this.setData({ rhythmSettingsOpen: !this.data.rhythmSettingsOpen });
  },

  openPracticeLog(event) {
    const dataset = (event.currentTarget && event.currentTarget.dataset) || {};
    const detail = (event && event.detail) || {};
    const kind = String(dataset.kind || "");
    const itemId = String(detail.id || dataset.id || "").trim();
    const workshopMap = {
      experiment: "experiment",
      pie: "pie",
      referee: "referee",
      repair: "repair",
      cooldown: "up",
      up: "up",
      rule: "rule",
      bedtime: "bedtime",
      phrases: "phrases",
      compare: "compare",
      handoff: "handoff",
    };
    const workshop = workshopMap[kind] || "referee";
    const extra = kind === "experiment" && itemId ? `&editLogId=${encodeURIComponent(itemId)}` : "";
    navigateSafe(`/subpackages/workshops/pages/workshop-hub/index?workshop=${encodeURIComponent(workshop)}${extra}`);
  },

  openBedtimeClosure() {
    navigateSafe("/pages/training-card/index?mode=perfectionism&workshop=bedtime");
  },

  openEvidenceLog(event) {
    const id = String((event.currentTarget && event.currentTarget.dataset && event.currentTarget.dataset.id) || "").trim();
    const extra = id ? `&editLogId=${encodeURIComponent(id)}` : "";
    navigateSafe(`/pages/training-card/index?mode=perfectionism&workshop=experiment${extra}`);
  },

  loadCommerceState() {
    if (this._disposed) return;
    if (safetyState.isCommerceSuppressed()) {
      this.setData({
        commerceSuppressed: true,
        commerceAvailable: false,
        paywallSkus: [],
        hasFourWeekEntitlement: false,
        paywallShow: false,
      });
      return;
    }
    const session = captureAuthSession();
    const reqId = this._commerceReqId = (this._commerceReqId || 0) + 1;
    const capsPromise = typeof api.getAuthCapabilities === "function"
      ? api.getAuthCapabilities().catch(() => null)
      : Promise.resolve(null);
    capsPromise.then((caps) => {
      if (this._disposed || reqId !== this._commerceReqId || !isCurrentAuthSession(session)) return;
      if (!caps || caps.commerce_enabled !== true) {
        this.setData({
          commerceSuppressed: safetyState.isCommerceSuppressed(),
          commerceAvailable: false,
          paywallSkus: [],
          hasFourWeekEntitlement: false,
          paywallShow: false,
        });
        return;
      }
      Promise.all([
        api.getCommerceSkus().catch(() => null),
        api.getMyEntitlements().catch(() => null),
      ]).then(([skuPayload, entPayload]) => {
        if (this._disposed || reqId !== this._commerceReqId || !isCurrentAuthSession(session)) return;
        if (skuPayload && skuPayload.commerce_suppression && skuPayload.commerce_suppression.suppressed) {
          safetyState.applyRiskAssessment({ commerce_suppression: skuPayload.commerce_suppression });
        }
        if (safetyState.isCommerceSuppressed()) {
          this.setData({
            commerceSuppressed: true,
            commerceAvailable: false,
            paywallSkus: [],
            hasFourWeekEntitlement: false,
            paywallShow: false,
          });
          return;
        }
        const skus = (skuPayload && skuPayload.enabled && Array.isArray(skuPayload.items)) ? skuPayload.items : [];
        const planSkus = skus.filter((sku) => Array.isArray(sku.entitlements)
          && sku.entitlements.some((ent) => ent.type === "four_week_plan"));
        const entitlements = (entPayload && Array.isArray(entPayload.items)) ? entPayload.items : [];
        const hasFourWeekEntitlement = entitlements.some(
          (item) => item && item.entitlement_type === "four_week_plan" && item.status === "active",
        );
        this.setData({
          commerceSuppressed: false,
          commerceAvailable: planSkus.length > 0,
          paywallSkus: planSkus,
          hasFourWeekEntitlement,
        });
      });
    });
  },

  openPaywall() {
    if (safetyState.isCommerceSuppressed()) {
      this.setData({ commerceSuppressed: true, commerceAvailable: false, paywallShow: false });
      return;
    }
    if (!this.data.paywallSkus.length) {
      wx.showToast({ title: "当前体验阶段暂未开启付费", icon: "none" });
      return;
    }
    this.setData({ paywallShow: true });
    api.trackProductEvent("paywall_shown", {
      paywall_source: "four_week_plan",
      stage: "growth",
      status: "shown",
    }).catch(() => {});
  },

  closePaywall() {
    this.setData({ paywallShow: false });
  },

  onPlanPurchased() {
    this.setData({ hasFourWeekEntitlement: true, paywallShow: false });
    wx.showToast({ title: "已解锁进阶练习方案", icon: "success" });
    this.loadCommerceState();
    this.loadPlan();
  },

  loadNotificationConfig() {
    if (this._disposed || typeof api.getNotificationConfig !== "function") return;
    const session = captureAuthSession();
    const reqId = this._notifReqId = (this._notifReqId || 0) + 1;
    api
      .getNotificationConfig()
      .then((notification) => {
        if (this._disposed || reqId !== this._notifReqId || !isCurrentAuthSession(session)) return;
        const next = {
          send_enabled: false,
          ...notification,
          preference: (notification && notification.preference) || { consent_status: "unknown" },
        };
        this.setData({ notification: next, reminder: reminderView(next) });
      })
      .catch(() => {
        if (this._disposed || reqId !== this._notifReqId || !isCurrentAuthSession(session)) return;
        this.setData({ "notification.available": false, reminder: reminderView(null) });
      });
  },

  loadPlan() {
    if (this._disposed || typeof api.getTrainingPlan !== "function") return;
    const session = captureAuthSession();
    const reqId = this._planReqId = (this._planReqId || 0) + 1;
    this.setData({ loading: true, errorMessage: "" });
    Promise.all([
      api.getTrainingPlan(),
      typeof api.listCheckins === "function" ? api.listCheckins().catch(() => null) : Promise.resolve(null),
    ])
      .then(([plan, checkinsRes]) => {
        if (this._disposed || reqId !== this._planReqId || !isCurrentAuthSession(session)) return;
        const safePlan = plan && typeof plan === "object" ? plan : { has_assessment: false, plan_items: [] };
        const cardCountMap = {};
        const checkinRows = Array.isArray(checkinsRes && checkinsRes.items)
          ? checkinsRes.items
          : Array.isArray(checkinsRes)
            ? checkinsRes
            : [];
        checkinRows.forEach((row) => {
          if (row && row.card_id && row.completed !== false) {
            const cid = String(row.card_id);
            cardCountMap[cid] = (cardCountMap[cid] || 0) + 1;
          }
        });
        const effectiveCards = Array.isArray(checkinsRes && checkinsRes.effective_cards)
          ? checkinsRes.effective_cards
          : [];
        effectiveCards.forEach((entry) => {
          if (entry && entry.card_id && entry.card_title) {
            this._cardTitleMap[String(entry.card_id)] = entry.card_title;
          }
        });

        const rawItems = safePlan.assignment
          ? (safePlan.assignment.is_due_today ? safePlan.today_plan_items || [] : safePlan.plan_items || [])
          : (safePlan.plan_items || []);
        const planItems = rawItems.map((item) => ({
          ...item,
          sourceLabel: item.source_type === "profile_cluster" ? "画像推荐" : "测一测推荐",
          cardIdsText: Array.isArray(item.card_ids) ? item.card_ids.join(",") : "",
          cards: (item.cards || []).map((card) => {
            const cid = String(card.id || "");
            if (cid && card.title) {
              this._cardTitleMap[cid] = card.title;
            }
            const doneCount = cardCountMap[cid] || 0;
            return {
              ...card,
              doneCount,
              doneBadge: doneCount > 0 ? `已练 ${doneCount} 次` : "",
              sceneText: firstSentence(card.purpose),
              metaText: card.duration_minutes ? `${card.duration_minutes} 分钟` : "",
            };
          }),
        }));

        const assignment = safePlan.assignment || this.data.assignment;
        const activeCapKey = assignment && assignment.focus_capability
          ? normalizeCapabilityKey(assignment.focus_capability)
          : this.data.activeCapability;
        const capView = buildCapabilityWorkshops(activeCapKey, this.data.workshopMastery);
        const slotViews = this.refreshSlotViews({
          effectiveCards,
          activeCapability: capView.capability.key,
          planItems,
        });
        const firstCard = planItems[0] && planItems[0].cards && planItems[0].cards[0];
        const nextActionUrl = normalizeLegacyMiniProgramUrl(
          safePlan.next_action && safePlan.next_action.url,
        );

        this.setData({
          loading: false,
          plan: safePlan,
          nextActionUrl,
          cardCountMap,
          effectiveCards,
          activeCapability: capView.capability.key,
          activeCapabilityTitle: capView.capability.title,
          capabilityWorkshops: decorateWorkshopsWithPips(capView.workshops, this.data.workshopMastery),
          ...slotViews,
          ...(firstCard
            ? {
                nextRecommendedCard: {
                  id: firstCard.id,
                  title: firstCard.title,
                  subtitle: firstCard.sceneText || (firstCard.metaText ? `约 ${firstCard.metaText}` : "挑一件轻松的小动作试试"),
                },
              }
            : {}),
          ...assignmentView(assignment),
          planItems,
          boundaryNotice: safePlan.boundary_notice || this.data.boundaryNotice,
        });
      })
      .catch((error) => {
        if (this._disposed || reqId !== this._planReqId || !isCurrentAuthSession(session)) return;
        this.setData({
          loading: false,
          errorMessage: (error && error.message) || "训练方案暂时没能读取，请检查网络后再试一次。",
        });
        wx.showToast({ title: (error && error.message) || "读取失败", icon: "none" });
      });
  },

  selectAssignmentOption(event) {
    const field = event.currentTarget.dataset.field;
    const value = event.currentTarget.dataset.value;
    if (!field || !value) return;
    vibrateLight();
    const next = { ...this.data.assignment, [field]: value };
    this.setData(assignmentView(next));
  },

  onStartDateChange(event) {
    this.setData({ "assignment.start_date": event.detail.value, startDateText: dateText(event.detail.value) });
  },

  onGoalInput(event) {
    this.setData({ "assignment.goal_text": event.detail.value, goalCount: String(event.detail.value || "").length });
  },

  saveAssignment() {
    if (this.data.savingAssignment || this._disposed) return;
    const goalText = String((this.data.assignment && this.data.assignment.goal_text) || "").trim();
    if (goalText) {
      const risk = evaluateOfflineRisk({ text: goalText }, { state: safetyState.getEngineState() });
      if (risk && risk.risk_tier === "high") {
        safetyState.applyRiskAssessment(risk);
        this.setData({ commerceSuppressed: true, commerceAvailable: false, paywallShow: false });
        wx.showToast({ title: "已为你优先打开安全支持指引", icon: "none" });
        navigateCrisis();
        return;
      }
      if (risk && (risk.needs_confirmation || risk.risk_tier === "medium")) {
        safetyState.applyRiskAssessment(risk);
      }
    }

    const session = captureAuthSession();
    const reqId = this._saveReqId = (this._saveReqId || 0) + 1;
    const payload = buildValidAssignmentPayload(this.data.assignment, {
      focus_capability: this.data.assignment.focus_capability || this.data.activeCapability,
    });
    this.setData({ savingAssignment: true });
    api
      .saveTrainingPlanAssignment(payload)
      .then((assignment) => {
        if (this._disposed || reqId !== this._saveReqId || !isCurrentAuthSession(session)) return;
        if (assignment && assignment.risk_level === "high") {
          this.setData({ savingAssignment: false });
          this.handleHighRiskResponse(assignment);
          return;
        }
        vibrateLight();
        this.setData({ ...assignmentView(assignment), savingAssignment: false, rhythmSettingsOpen: false });
        wx.showToast({ title: "练习节奏已保存", icon: "success" });
        this.loadPlan();
        this.loadNotificationConfig();
      })
      .catch((error) => {
        if (this._disposed || reqId !== this._saveReqId || !isCurrentAuthSession(session)) return;
        this.setData({ savingAssignment: false });
        wx.showToast({ title: (error && error.message) || "保存失败", icon: "none" });
      });
  },

  requestTrainingReminder() {
    if (this._disposed) return;
    const notification = this.data.notification || {};
    if (!notification.available || !notification.template_id) {
      wx.showToast({ title: "微信提醒模板尚未配置", icon: "none" });
      return;
    }
    if (this.data.requestingReminder || typeof wx.requestSubscribeMessage !== "function") return;
    const session = captureAuthSession();
    const reqId = this._reminderReqId = (this._reminderReqId || 0) + 1;
    this.setData({ requestingReminder: true });
    wx.requestSubscribeMessage({
      tmplIds: [notification.template_id],
      success: (result) => {
        if (this._disposed || reqId !== this._reminderReqId || !isCurrentAuthSession(session)) return;
        const decision = result[notification.template_id] || "reject";
        api
          .saveNotificationConsent({ template_id: notification.template_id, decision })
          .then(({ preference }) => {
            if (this._disposed || reqId !== this._reminderReqId || !isCurrentAuthSession(session)) return;
            if (decision === "accept") vibrateLight();
            const nextNotification = { ...this.data.notification, preference };
            this.setData({
              "notification.preference": preference,
              reminder: reminderView(nextNotification),
              requestingReminder: false,
            });
            const acceptTitle = nextNotification.send_enabled ? "已预约一次微信提醒" : "已记录提醒偏好";
            wx.showToast({
              title: decision === "accept" ? acceptTitle : "未开启提醒",
              icon: "none",
            });
          })
          .catch((error) => {
            if (this._disposed || reqId !== this._reminderReqId || !isCurrentAuthSession(session)) return;
            this.setData({ requestingReminder: false });
            wx.showToast({ title: (error && error.message) || "授权状态保存失败", icon: "none" });
          });
      },
      fail: () => {
        if (this._disposed || reqId !== this._reminderReqId || !isCurrentAuthSession(session)) return;
        this.setData({ requestingReminder: false });
        wx.showToast({ title: "未开启提醒，可稍后再试", icon: "none" });
      },
    });
  },

  openNotificationSettings() {
    if (typeof wx.openSetting === "function") {
      wx.openSetting({
        withSubscriptions: true,
        fail: () => {
          if (typeof wx.showToast === "function") {
            wx.showToast({ title: "暂时未能打开微信设置，请稍后再试", icon: "none" });
          }
        },
      });
    }
  },

  openAssessment() {
    navigateSafe("/pages/assessment/index");
  },

  openNextAction() {
    const url = this.data.nextActionUrl
      || normalizeLegacyMiniProgramUrl(this.data.plan && this.data.plan.next_action && this.data.plan.next_action.url);
    if (!url) return;
    navigateSafe(url);
  },

  openGoalSetting() {
    navigateSafe("/subpackages/tools/pages/goal-setting/index");
  },

  goRhythmLogin() {
    const qs = ["tab=rhythm"];
    if (this._pendingPrefill && this._pendingPrefill.slotKey) {
      qs.push(`prefill_slot=${encodeURIComponent(this._pendingPrefill.slotKey)}`);
      if (this._pendingPrefill.scene) {
        qs.push(`prefill_scene=${encodeURIComponent(this._pendingPrefill.scene)}`);
      }
    }
    requireLogin({
      redirectUrl: `/subpackages/tools/pages/personalized-plan/index?${qs.join("&")}`,
      message: "请先登录后查看训练方案。",
    });
  },

  openCard(event) {
    const ids = event.currentTarget.dataset.cardIds || "";
    if (!ids) {
      wx.showToast({ title: "暂无可打开的训练卡", icon: "none" });
      return;
    }
    navigateSafe(`/pages/task-detail/index?card_ids=${encodeURIComponent(ids)}&source=plan`);
  },

  openSingleCard(event) {
    const cardId = (event.detail && event.detail.id) || (event.currentTarget.dataset && event.currentTarget.dataset.cardId) || "";
    if (!cardId) return;
    navigateSafe(`/pages/task-detail/index?card_id=${encodeURIComponent(cardId)}`);
  },
});
