const { createSafeHomeApi } = require("../../../../services/api");
const { getAuthUser, isLoggedIn, requireLogin, captureAuthSession, isCurrentAuthSession } = require("../../../../utils/authGuard");
const { firstSentence } = require("../../../../utils/card-text");
const { getPlatform } = require("../../../../utils/commerce");
const safetyState = require("../../../../utils/safetyState");
const {
  formatTwoWeekRange,
  loadPracticeLogs,
  filterExperimentLogs,
  resolveRecurringQuote,
  loadBedtimeClosures,
  replaceBedtimeClosures,
} = require("../../../../utils/perfectionismFlow");
const { formatExperimentEvidenceRow, formatRecentBedtimeClosures } = require("../../../../utils/perfectionismWorkshops");
const { getUiTheme, getUiThemeClass, THEME_MINIMAL } = require("../../../../utils/uiTheme");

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
  if (!url || typeof wx.navigateTo !== "function") return;
  wx.navigateTo({
    url,
    fail: () => {
      if (typeof wx.showToast === "function") {
        wx.showToast({ title: "页面暂时未能打开，请稍后再试", icon: "none" });
      }
    },
  });
}

function todayKey() {
  const now = new Date();
  const month = `${now.getMonth() + 1}`.padStart(2, "0");
  const day = `${now.getDate()}`.padStart(2, "0");
  return `${now.getFullYear()}-${month}-${day}`;
}

const PHASE_OPTIONS = [
  { value: "start", label: "起步" },
  { value: "practice", label: "练习" },
  { value: "consolidate", label: "巩固" },
];

const CADENCE_OPTIONS = [
  { value: "daily", label: "每日" },
  { value: "every_other_day", label: "隔日" },
  { value: "three_per_week", label: "每周 3 次" },
  { value: "weekly", label: "每周 1 次" },
];

const STATUS_OPTIONS = [
  { value: "active", label: "进行中" },
  { value: "paused", label: "暂缓" },
  { value: "completed", label: "已完成" },
];

const WEEK_NODES = [
  { step: 1, label: "第 1 周", theme: "先稳住当下" },
  { step: 2, label: "第 2 周", theme: "看见旧惯性" },
  { step: 3, label: "第 3 周", theme: "轻量微实验" },
  { step: 4, label: "第 4 周", theme: "温和固节奏" },
];

const DEFAULT_SLOT_CATALOG = [
  { id: "three_second_pause", title: "开口前停三秒" },
  { id: "emotion_naming", title: "给情绪起一个名字" },
  { id: "validation_before_advice", title: "先回应感受，再讨论办法" },
  { id: "one_open_question", title: "一次只问一个开放问题" },
  { id: "nonjudgmental_response", title: "减少评判，先描述事实" },
];

function optionLabel(options, value, fallback) {
  const found = options.find((item) => item.value === value);
  return found ? found.label : fallback;
}

function dateText(value) {
  const matched = String(value || "").match(/^(\d{4})-(\d{2})-(\d{2})/);
  return matched ? `${matched[1]}年${Number(matched[2])}月${Number(matched[3])}日` : "选择开始日期";
}

function reminderView(notification) {
  const status = notification && notification.preference ? notification.preference.consent_status : "unknown";
  if (!notification || !notification.available) {
    return { title: "暂未开放", text: "微信提醒功能筹备中，开放后即可在此按需开启。", accepted: false, showRequest: false, showSettings: false };
  }
  if (status === "accepted") {
    return { title: "已预约提醒", text: "到达下一次练习日期后发送；一次性授权使用后需要重新开启。", accepted: true, showRequest: false, showSettings: false };
  }
  if (status === "consumed") {
    return { title: "上次授权已使用", text: "如需下一次提醒，请再次主动开启。", accepted: false, showRequest: true, showSettings: false };
  }
  if (status === "banned") {
    return { title: "微信设置中已关闭", text: "如需恢复，请前往小程序设置调整订阅消息权限。", accepted: false, showRequest: false, showSettings: true };
  }
  return { title: "需要时再开启", text: "建议在保存好练习节奏后，开启一次微信提醒。", accepted: false, showRequest: true, showSettings: false };
}

function assignmentView(assignment) {
  const phaseLabel = optionLabel(PHASE_OPTIONS, assignment.phase, "起步");
  const cadenceLabel = optionLabel(CADENCE_OPTIONS, assignment.cadence, "每日");
  const statusLabel = optionLabel(STATUS_OPTIONS, assignment.status, "进行中");
  return {
    assignment,
    startDateText: dateText(assignment.start_date),
    goalCount: String(assignment.goal_text || "").length,
    rhythmSummaryText: `${phaseLabel} / ${cadenceLabel} / ${statusLabel}`,
  };
}

function normalizeWeekStep(raw) {
  const n = Math.round(Number(raw));
  return n >= 1 && n <= 4 ? n : 1;
}

function parseWeeklyPlanAnchors(raw) {
  const fallback = { weekStep: 1, selectedCardIds: [], anchors: [] };
  if (!raw || typeof raw !== "object") return fallback;
  if (Array.isArray(raw)) {
    const anchors = raw.slice(0, 6).map((item, idx) => ({
      id: String((item && item.id) || `ifthen-${idx}`),
      situation: String((item && item.situation) || "").trim().slice(0, 80),
      action: String((item && item.action) || "").trim().slice(0, 80),
    })).filter((item) => item.situation && item.action);
    return { weekStep: 1, selectedCardIds: [], anchors };
  }
  const rawCards = Array.isArray(raw.selectedCardIds)
    ? raw.selectedCardIds
    : (Array.isArray(raw.selected_card_ids) ? raw.selected_card_ids : []);
  const selectedCardIds = [...new Set(rawCards.map((x) => String(x || "").trim()).filter(Boolean))].slice(0, 3);
  const rawAnchors = Array.isArray(raw.anchors) ? raw.anchors : [];
  const anchors = rawAnchors.slice(0, 6).map((item, idx) => ({
    id: String((item && item.id) || `ifthen-${idx}`),
    situation: String((item && item.situation) || "").trim().slice(0, 80),
    action: String((item && item.action) || "").trim().slice(0, 80),
    cardId: item && item.cardId ? String(item.cardId).trim() : "",
  })).filter((item) => item.situation && item.action);
  return {
    weekStep: normalizeWeekStep(raw.weekStep != null ? raw.weekStep : raw.week_step),
    selectedCardIds,
    anchors,
    updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : "",
  };
}

function readLocalAnchors(userId) {
  if (!userId) return { weekStep: 1, selectedCardIds: [], anchors: [] };
  try {
    const raw = wx.getStorageSync(`${ANCHORS_LOCAL_PREFIX}${userId}`);
    return parseWeeklyPlanAnchors(raw);
  } catch (error) {
    return { weekStep: 1, selectedCardIds: [], anchors: [] };
  }
}

function writeLocalAnchors(userId, data) {
  if (!userId) return;
  try {
    wx.setStorageSync(`${ANCHORS_LOCAL_PREFIX}${userId}`, data);
  } catch (error) {}
}

function buildSlotViews(selectedCardIds = [], titleMap = {}) {
  return [0, 1, 2].map((idx) => {
    const cardId = selectedCardIds[idx] || "";
    return {
      slotNo: idx + 1,
      cardId,
      filled: Boolean(cardId),
      title: cardId ? (titleMap[cardId] || "已选微练卡") : `第 ${idx + 1} 格微练卡位`,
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

Page({
  data: {
    uiThemeClass: getUiThemeClass(),
    isMinimalTheme: getUiTheme() === THEME_MINIMAL,
    viewTab: "rhythm", // rhythm (default) | review (explicit ?tab=review)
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
    cardCountMap: {},
    weekNodes: WEEK_NODES,
    planAnchors: { weekStep: 1, selectedCardIds: [], anchors: [] },
    weekSlots: buildSlotViews(),
    slotCatalog: DEFAULT_SLOT_CATALOG,
    slotPickerOpen: false,
    anchorSituationInput: "",
    anchorActionInput: "",
    anchorFormOpen: false,
    anchorsSyncLabel: "",
    rhythmSettingsOpen: false,
    rhythmSummaryText: "起步 / 每日 / 进行中",
    phaseOptions: PHASE_OPTIONS,
    cadenceOptions: CADENCE_OPTIONS,
    statusOptions: STATUS_OPTIONS,
    assignment: {
      phase: "start",
      cadence: "daily",
      status: "active",
      start_date: todayKey(),
      goal_text: "",
    },
    startDateText: dateText(todayKey()),
    goalCount: 0,
    savingAssignment: false,
    requestingReminder: false,
    reminder: reminderView(null),
    notification: {
      available: false,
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
    this._cardTitleMap = {};
    DEFAULT_SLOT_CATALOG.forEach((c) => { this._cardTitleMap[c.id] = c.title; });
    if (this._unsubSafety) this._unsubSafety();
    this._unsubSafety = safetyState.subscribe((snap) => {
      if (this._disposed) return;
      if (snap && snap.suppressed) {
        this.setData({ commerceSuppressed: true, commerceAvailable: false, paywallShow: false });
      } else {
        this.setData({ commerceSuppressed: Boolean(snap && snap.suppressed) });
      }
    });
    const rawTab = String((options && options.tab) || "").trim().toLowerCase();
    const initialTab = rawTab === "review" ? "review" : "rhythm";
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

  onUnload() {
    this._disposed = true;
    if (this._unsubSafety) {
      this._unsubSafety();
      this._unsubSafety = null;
    }
    this._planReqId = (this._planReqId || 0) + 1;
    this._commerceReqId = (this._commerceReqId || 0) + 1;
    this._notifReqId = (this._notifReqId || 0) + 1;
    this._saveReqId = (this._saveReqId || 0) + 1;
    this._reminderReqId = (this._reminderReqId || 0) + 1;
    this._anchorsReqId = (this._anchorsReqId || 0) + 1;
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
      this._lastSession = captureAuthSession();
      this.setData({
        loading: false,
        needsLogin: true,
        plan: null,
        planItems: [],
        commerceAvailable: false,
        paywallSkus: [],
        hasFourWeekEntitlement: false,
        paywallShow: false,
        errorMessage: "",
      });
      return;
    }
    this.setData({ needsLogin: false });
    if (this._lastSession && !isCurrentAuthSession(this._lastSession)) {
      this._cloudState = null;
      this._cloudVersion = 0;
      this.setData({
        plan: null,
        planItems: [],
        cardCountMap: {},
        commerceAvailable: false,
        paywallSkus: [],
        hasFourWeekEntitlement: false,
        paywallShow: false,
        errorMessage: "",
      });
    }
    this._lastSession = captureAuthSession();
    const localAnchors = readLocalAnchors(authUser.id);
    this.setData({
      planAnchors: localAnchors,
      weekSlots: buildSlotViews(localAnchors.selectedCardIds, this._cardTitleMap),
    });
    this.loadPlan();
    this.loadWeeklyPlanAnchors();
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
        this.loadWeeklyPlanAnchors();
        this.loadNotificationConfig();
        this.loadCommerceState();
      }
    }
  },

  loadWeeklyPlanAnchors() {
    if (this._disposed || typeof api.getPerfectionismState !== "function") return;
    const authUser = getAuthUser();
    if (!authUser || !authUser.id) return;
    const session = captureAuthSession();
    const reqId = this._anchorsReqId = (this._anchorsReqId || 0) + 1;
    api.getPerfectionismState()
      .then((res) => {
        if (this._disposed || reqId !== this._anchorsReqId || !isCurrentAuthSession(session)) return;
        const remoteState = (res && res.state && typeof res.state === "object") ? res.state : {};
        this._cloudState = remoteState;
        this._cloudVersion = Number(res && res.version) || 0;
        const parsed = parseWeeklyPlanAnchors(remoteState.weekly_plan_anchors);
        writeLocalAnchors(authUser.id, parsed);
        let bedtimeClosures = this.data.bedtimeClosures;
        if (Array.isArray(remoteState.bedtime_closures) && remoteState.bedtime_closures.length) {
          const mergedClosures = replaceBedtimeClosures([...loadBedtimeClosures(), ...remoteState.bedtime_closures]);
          bedtimeClosures = formatRecentBedtimeClosures(mergedClosures, 3);
        }
        this.setData({
          planAnchors: parsed,
          weekSlots: buildSlotViews(parsed.selectedCardIds, this._cardTitleMap),
          anchorsSyncLabel: "网页与小程序互通",
          bedtimeClosures,
        });
      })
      .catch(() => {
        if (this._disposed || reqId !== this._anchorsReqId || !isCurrentAuthSession(session)) return;
        this.setData({ anchorsSyncLabel: "本机已暂存" });
      });
  },

  async persistWeeklyPlanAnchors(nextAnchors) {
    const authUser = getAuthUser();
    const normalized = {
      weekStep: normalizeWeekStep(nextAnchors.weekStep),
      selectedCardIds: [...new Set((nextAnchors.selectedCardIds || []).map((x) => String(x || "").trim()).filter(Boolean))].slice(0, 3),
      anchors: (nextAnchors.anchors || []).slice(0, 6).map((item) => ({
        id: item.id,
        situation: String(item.situation || "").trim().slice(0, 80),
        action: String(item.action || "").trim().slice(0, 80),
        ...(item.cardId ? { cardId: String(item.cardId).trim() } : {}),
      })),
      updatedAt: new Date().toISOString(),
    };
    if (authUser && authUser.id) writeLocalAnchors(authUser.id, normalized);
    this.setData({
      planAnchors: normalized,
      weekSlots: buildSlotViews(normalized.selectedCardIds, this._cardTitleMap),
      anchorsSyncLabel: "正在同步...",
    });
    if (!authUser || !authUser.id || typeof api.savePerfectionismState !== "function") {
      this.setData({ anchorsSyncLabel: "本机已保存" });
      return;
    }
    const session = captureAuthSession();
    const commitOnce = async (baseState, version) => {
      const nextState = { ...(baseState || {}), weekly_plan_anchors: normalized };
      const saved = await api.savePerfectionismState(nextState, version);
      this._cloudState = (saved && saved.state) || nextState;
      this._cloudVersion = Number(saved && saved.version) || (version + 1);
    };
    try {
      if (!this._cloudState && typeof api.getPerfectionismState === "function") {
        const latest = await api.getPerfectionismState().catch(() => null);
        if (latest && latest.state) {
          this._cloudState = latest.state;
          this._cloudVersion = Number(latest.version) || 0;
        }
      }
      await commitOnce(this._cloudState || {}, this._cloudVersion || 0);
      if (!this._disposed && isCurrentAuthSession(session)) {
        this.setData({ anchorsSyncLabel: "已同步" });
      }
    } catch (error) {
      if (error && (error.code === "version_conflict" || error.status === 409) && typeof api.getPerfectionismState === "function") {
        try {
          const refreshed = await api.getPerfectionismState();
          await commitOnce((refreshed && refreshed.state) || {}, Number(refreshed && refreshed.version) || 0);
          if (!this._disposed && isCurrentAuthSession(session)) {
            this.setData({ anchorsSyncLabel: "已同步" });
          }
          return;
        } catch (retryErr) {}
      }
      if (!this._disposed && isCurrentAuthSession(session)) {
        this.setData({ anchorsSyncLabel: "已存本机，联网后同步" });
      }
    }
  },

  selectWeekStep(event) {
    const step = normalizeWeekStep(event.currentTarget.dataset.step);
    if (step === this.data.planAnchors.weekStep) return;
    vibrateLight();
    this.persistWeeklyPlanAnchors({
      ...this.data.planAnchors,
      weekStep: step,
    });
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
        wx.showToast({ title: "本周最多放 3 张卡，轻装更容易坚持", icon: "none" });
        return;
      }
      current.push(cardId);
    }
    this.persistWeeklyPlanAnchors({
      ...this.data.planAnchors,
      selectedCardIds: current,
    });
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
    this.setData({ anchorFormOpen: !this.data.anchorFormOpen });
  },

  onAnchorSituationInput(event) {
    this.setData({ anchorSituationInput: event.detail.value });
  },

  onAnchorActionInput(event) {
    this.setData({ anchorActionInput: event.detail.value });
  },

  addIfThenAnchor() {
    const situation = String(this.data.anchorSituationInput || "").trim().slice(0, 80);
    const action = String(this.data.anchorActionInput || "").trim().slice(0, 80);
    if (!situation || !action) {
      wx.showToast({ title: "请填写触发情境和准备先做的微动作", icon: "none" });
      return;
    }
    vibrateLight();
    const nextAnchor = {
      id: `ifthen-${Date.now()}`,
      situation,
      action,
    };
    const nextList = [nextAnchor, ...(this.data.planAnchors.anchors || [])].slice(0, 6);
    this.setData({ anchorSituationInput: "", anchorActionInput: "", anchorFormOpen: false });
    this.persistWeeklyPlanAnchors({
      ...this.data.planAnchors,
      anchors: nextList,
    });
  },

  removeIfThenAnchor(event) {
    const id = String((event.currentTarget.dataset && event.currentTarget.dataset.id) || "");
    if (!id) return;
    vibrateLight();
    const nextList = (this.data.planAnchors.anchors || []).filter((item) => item.id !== id);
    this.persistWeeklyPlanAnchors({
      ...this.data.planAnchors,
      anchors: nextList,
    });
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
      repair: "up",
      cooldown: "up",
      rule: "rule",
      bedtime: "bedtime",
    };
    const workshop = workshopMap[kind] || "referee";
    const extra = kind === "experiment" && itemId ? `&editLogId=${encodeURIComponent(itemId)}` : "";
    navigateSafe(`/pages/training-card/index?mode=perfectionism&workshop=${encodeURIComponent(workshop)}${extra}`);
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
    wx.showToast({ title: "已解锁 4 周方案", icon: "success" });
    this.loadCommerceState();
    this.loadPlan();
  },

  loadNotificationConfig() {
    if (this._disposed) return;
    const session = captureAuthSession();
    const reqId = this._notifReqId = (this._notifReqId || 0) + 1;
    api
      .getNotificationConfig()
      .then((notification) => {
        if (this._disposed || reqId !== this._notifReqId || !isCurrentAuthSession(session)) return;
        const next = {
          ...notification,
          preference: notification.preference || { consent_status: "unknown" },
        };
        this.setData({ notification: next, reminder: reminderView(next) });
      })
      .catch(() => {
        if (this._disposed || reqId !== this._notifReqId || !isCurrentAuthSession(session)) return;
        this.setData({ "notification.available": false, reminder: reminderView(null) });
      });
  },

  loadPlan() {
    if (this._disposed) return;
    const session = captureAuthSession();
    const reqId = this._planReqId = (this._planReqId || 0) + 1;
    this.setData({ loading: true, errorMessage: "" });
    Promise.all([
      api.getTrainingPlan(),
      api.listCheckins().catch(() => null),
    ])
      .then(([plan, checkinsRes]) => {
        if (this._disposed || reqId !== this._planReqId || !isCurrentAuthSession(session)) return;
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
        const catalogMap = {};
        DEFAULT_SLOT_CATALOG.forEach((item) => { catalogMap[item.id] = item; });
        const rawItems = plan.assignment
          ? (plan.assignment.is_due_today ? plan.today_plan_items || [] : plan.plan_items || [])
          : (plan.plan_items || []);
        const planItems = rawItems.map((item) => ({
          ...item,
          sourceLabel: item.source_type === "profile_cluster" ? "画像推荐" : "测一测推荐",
          cardIdsText: Array.isArray(item.card_ids) ? item.card_ids.join(",") : "",
          cards: (item.cards || []).map((card) => {
            const cid = String(card.id || "");
            if (cid && card.title) {
              this._cardTitleMap[cid] = card.title;
              catalogMap[cid] = { id: cid, title: card.title };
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
        const assignment = plan.assignment || this.data.assignment;
        const slotCatalog = Object.values(catalogMap).slice(0, 10);
        const firstCard = planItems[0] && planItems[0].cards && planItems[0].cards[0];
        this.setData({
          loading: false,
          plan,
          cardCountMap,
          slotCatalog,
          weekSlots: buildSlotViews(this.data.planAnchors.selectedCardIds, this._cardTitleMap),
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
          boundaryNotice: plan.boundary_notice || this.data.boundaryNotice,
        });
      })
      .catch((error) => {
        if (this._disposed || reqId !== this._planReqId || !isCurrentAuthSession(session)) return;
        this.setData({
          loading: false,
          errorMessage: error.message || "训练方案暂时没能读取，请检查网络后再试一次。",
        });
        wx.showToast({ title: error.message || "读取失败", icon: "none" });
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
    const session = captureAuthSession();
    const reqId = this._saveReqId = (this._saveReqId || 0) + 1;
    this.setData({ savingAssignment: true });
    api
      .saveTrainingPlanAssignment(this.data.assignment)
      .then((assignment) => {
        if (this._disposed || reqId !== this._saveReqId || !isCurrentAuthSession(session)) return;
        vibrateLight();
        this.setData({ ...assignmentView(assignment), savingAssignment: false, rhythmSettingsOpen: false });
        wx.showToast({ title: "练习节奏已保存", icon: "success" });
        this.loadPlan();
        this.loadNotificationConfig();
      })
      .catch((error) => {
        if (this._disposed || reqId !== this._saveReqId || !isCurrentAuthSession(session)) return;
        this.setData({ savingAssignment: false });
        wx.showToast({ title: error.message || "保存失败", icon: "none" });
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
            this.setData({
              "notification.preference": preference,
              reminder: reminderView({ ...this.data.notification, preference }),
              requestingReminder: false,
            });
            wx.showToast({
              title: decision === "accept" ? "已预约一次微信提醒" : "未开启提醒",
              icon: "none",
            });
          })
          .catch((error) => {
            if (this._disposed || reqId !== this._reminderReqId || !isCurrentAuthSession(session)) return;
            this.setData({ requestingReminder: false });
            wx.showToast({ title: error.message || "授权状态保存失败", icon: "none" });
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

  openGoalSetting() {
    navigateSafe("/subpackages/tools/pages/goal-setting/index");
  },

  goRhythmLogin() {
    requireLogin({
      redirectUrl: "/subpackages/tools/pages/personalized-plan/index?tab=rhythm",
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
