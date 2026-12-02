const { createSafeHomeApi } = require("../../../../services/api");
const { getAuthUser, requireLogin, captureAuthSession, isCurrentAuthSession } = require("../../../../utils/authGuard");
const { firstSentence } = require("../../../../utils/card-text");
const { getPlatform } = require("../../../../utils/commerce");
const safetyState = require("../../../../utils/safetyState");
const {
  formatTwoWeekRange,
  loadPracticeLogs,
  resolveRecurringQuote,
} = require("../../../../utils/perfectionismFlow");

const api = createSafeHomeApi();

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

// “2026年10月10日”（Figma 655:1676 开始日期）
function dateText(value) {
  const matched = String(value || "").match(/^(\d{4})-(\d{2})-(\d{2})/);
  return matched ? `${matched[1]}年${Number(matched[2])}月${Number(matched[3])}日` : "选择开始日期";
}

// 微信提醒状态（Figma 655:1751）：一行“状态 · 说明”，按钮随状态出现。
function reminderView(notification) {
  const status = notification && notification.preference ? notification.preference.consent_status : "unknown";
  if (!notification || !notification.available) {
    return { title: "暂未开放", text: "微信提醒功能筹备中，开放后即可在此按需开启。", showRequest: false, showSettings: false };
  }
  if (status === "accepted") {
    return { title: "已同意本次提醒", text: "到达下一次练习日期后发送；一次性授权使用后需要重新开启。", showRequest: false, showSettings: false };
  }
  if (status === "consumed") {
    return { title: "上次授权已使用", text: "如需下一次提醒，请再次主动开启。", showRequest: true, showSettings: false };
  }
  if (status === "banned") {
    return { title: "微信设置中已关闭", text: "如需恢复，请前往小程序设置调整订阅消息权限。", showRequest: false, showSettings: true };
  }
  return { title: "需要时再开启", text: "建议在保存好练习节奏后，开启一次微信提醒。", showRequest: true, showSettings: false };
}

function assignmentView(assignment) {
  return {
    assignment,
    startDateText: dateText(assignment.start_date),
    goalCount: String(assignment.goal_text || "").length,
  };
}

const STATUS_OPTIONS = [
  { value: "active", label: "进行中" },
  { value: "paused", label: "暂缓" },
  { value: "completed", label: "已完成" },
];

Page({
  data: {
    viewTab: "review", // review | rhythm
    twoWeekRange: formatTwoWeekRange(new Date()),
    practiceLogs: loadPracticeLogs(),
    recurringQuote: resolveRecurringQuote(),
    nextRecommendedCard: {
      id: "pp_rule_to_guide",
      title: "把“必须”改成“尽量”",
      subtitle: "约 1 分钟 · 写一句更有余地的说法",
    },
    paywallSource: "four_week_plan",
    loading: true,
    plan: null,
    planItems: [],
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
    if (this._unsubSafety) this._unsubSafety();
    this._unsubSafety = safetyState.subscribe((snap) => {
      if (this._disposed) return;
      if (snap && snap.suppressed) {
        this.setData({ commerceSuppressed: true, commerceAvailable: false, paywallShow: false });
      } else {
        this.setData({ commerceSuppressed: Boolean(snap && snap.suppressed) });
      }
    });
    if (options.tab === "rhythm") {
      this.setData({ viewTab: "rhythm" });
    } else if (options.tab === "review") {
      this.setData({ viewTab: "review" });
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
  },

  onShow() {
    const suppressed = safetyState.isCommerceSuppressed();
    const basePatch = {
      twoWeekRange: formatTwoWeekRange(new Date()),
      practiceLogs: loadPracticeLogs(),
      recurringQuote: resolveRecurringQuote(),
      commerceSuppressed: suppressed,
    };
    if (suppressed) {
      basePatch.paywallShow = false;
      basePatch.commerceAvailable = false;
    }
    this.setData(basePatch);
    const authUser = getAuthUser();
    if (!authUser) {
      this._lastSession = captureAuthSession();
      this.setData({
        loading: false,
        plan: null,
        planItems: [],
        commerceAvailable: false,
        paywallSkus: [],
        hasFourWeekEntitlement: false,
        paywallShow: false,
        errorMessage: "",
      });
      if (this.data.viewTab === "rhythm") {
        requireLogin({
          redirectUrl: "/subpackages/tools/pages/personalized-plan/index?tab=rhythm",
          message: "请先登录后查看训练方案。",
        });
      }
      return;
    }
    if (this._lastSession && !isCurrentAuthSession(this._lastSession)) {
      this.setData({
        plan: null,
        planItems: [],
        commerceAvailable: false,
        paywallSkus: [],
        hasFourWeekEntitlement: false,
        paywallShow: false,
        errorMessage: "",
      });
    }
    this._lastSession = captureAuthSession();
    this.loadPlan();
    this.loadNotificationConfig();
    this.loadCommerceState();
  },

  switchViewTab(event) {
    const tab = event.currentTarget.dataset.tab === "rhythm" ? "rhythm" : "review";
    if (tab === this.data.viewTab) return;
    if (tab === "rhythm" && !getAuthUser()) {
      requireLogin({
        redirectUrl: "/subpackages/tools/pages/personalized-plan/index?tab=rhythm",
        message: "请先登录后设置练习节奏。",
      });
      return;
    }
    this.setData({ viewTab: tab });
    if (tab === "rhythm" && !this.data.plan) {
      this.loadPlan();
      this.loadNotificationConfig();
      this.loadCommerceState();
    }
  },

  loadCommerceState() {
    if (this._disposed) return;
    const session = captureAuthSession();
    const reqId = this._commerceReqId = (this._commerceReqId || 0) + 1;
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
    api
      .getTrainingPlan()
      .then((plan) => {
        if (this._disposed || reqId !== this._planReqId || !isCurrentAuthSession(session)) return;
        const assignment = plan.assignment || this.data.assignment;
        this.setData({
          loading: false,
          plan,
          ...assignmentView(assignment),
          planItems: (
            plan.assignment
              ? (plan.assignment.is_due_today ? plan.today_plan_items || [] : [])
              : plan.plan_items || []
          ).map((item) => ({
            ...item,
            sourceLabel: item.source_type === "profile_cluster" ? "画像推荐" : "测一测推荐",
            cardIdsText: Array.isArray(item.card_ids) ? item.card_ids.join(",") : "",
            cards: (item.cards || []).map((card) => ({
              ...card,
              sceneText: firstSentence(card.purpose),
              metaText: card.duration_minutes ? `${card.duration_minutes} 分钟` : "",
            })),
          })),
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
    this.setData({ [`assignment.${field}`]: value });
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
        this.setData({ ...assignmentView(assignment), savingAssignment: false });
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
            this.setData({
              "notification.preference": preference,
              reminder: reminderView({ ...this.data.notification, preference }),
              requestingReminder: false,
            });
            wx.showToast({
              title: decision === "accept" ? "已开启一次提醒" : "未开启提醒",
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

  openCard(event) {
    const ids = event.currentTarget.dataset.cardIds || "";
    if (!ids) {
      wx.showToast({ title: "暂无可打开的训练卡", icon: "none" });
      return;
    }
    navigateSafe(`/pages/training-card/index?card_ids=${encodeURIComponent(ids)}`);
  },

  openSingleCard(event) {
    const cardId = (event.detail && event.detail.id) || event.currentTarget.dataset.cardId || "";
    if (!cardId) return;
    navigateSafe(`/pages/training-card/index?card_ids=${encodeURIComponent(cardId)}`);
  },
});
