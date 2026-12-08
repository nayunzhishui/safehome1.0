const { createSafeHomeApi } = require("../../../../services/api");
const { isLoggedIn, requireLogin, captureAuthSession, isCurrentAuthSession } = require("../../../../utils/authGuard");
const { buildErrorDiagnostic, copyErrorDiagnostic } = require("../../../../utils/errorDiagnostics");
const { getUiTheme, getUiThemeClass, THEME_MINIMAL } = require("../../../../utils/uiTheme");

const api = createSafeHomeApi();
const PAGE_SIZE = 50;

function vibrateLight() {
  try {
    if (typeof wx !== "undefined" && typeof wx.vibrateShort === "function") {
      wx.vibrateShort({ type: "light" });
    }
  } catch (error) {}
}

const HELPFULNESS_LABELS = {
  helpful: "有帮助",
  neutral: "一般",
  not_helpful_yet: "暂时没有帮助",
};

function formatDate(value) {
  const matched = String(value || "").match(/^\d{4}-(\d{2})-(\d{2})[T ](\d{2}:\d{2})/);
  if (!matched) return value ? String(value).slice(0, 16).replace("T", " ") : "时间待补充";
  return `${Number(matched[1])}月${Number(matched[2])}日 ${matched[3]}`;
}

function monthKeyOf(value) {
  const matched = String(value || "").match(/^(\d{4})-(\d{2})/);
  return matched ? `${matched[1]}-${matched[2]}` : "recent";
}

function monthLabelOf(key) {
  const matched = String(key || "").match(/^(\d{4})-(\d{2})$/);
  return matched ? `${matched[1]}年${Number(matched[2])}月` : "近期记录";
}

function formatCheckin(item) {
  const hasBefore = item.emotion_before !== null && item.emotion_before !== undefined && item.emotion_before !== "";
  const hasAfter = item.emotion_after !== null && item.emotion_after !== undefined && item.emotion_after !== "";
  const before = hasBefore ? Number(item.emotion_before) : null;
  const after = hasAfter ? Number(item.emotion_after) : null;
  const hasChange = hasBefore && hasAfter && Number.isFinite(before) && Number.isFinite(after);
  const helpfulnessText = HELPFULNESS_LABELS[item.helpfulness_rating] || "";
  const isPaused = Boolean(item.skip_reason || item.completed === false || item.completed === 0);

  let coolingBadgeText = "";
  let coolingTone = "flat";
  if (hasChange) {
    const diff = before - after;
    if (diff > 0) {
      coolingBadgeText = `${before} -> ${after} / 轻了 ${diff} 分`;
      coolingTone = "calm";
    } else if (diff === 0) {
      coolingBadgeText = `${before} -> ${after} / 保持平稳`;
      coolingTone = "flat";
    } else {
      coolingBadgeText = `${before} -> ${after} / 上升了 ${Math.abs(diff)} 分`;
      coolingTone = "warm";
    }
  }

  const mKey = monthKeyOf(item.created_at);
  return {
    ...item,
    cardTitle: item.card_title || item.card_id || "训练卡",
    createdAtText: formatDate(item.created_at),
    monthKey: mKey,
    monthLabel: monthLabelOf(mKey),
    isPaused,
    statusText: isPaused ? "先暂停" : "已完成",
    hasChange,
    coolingBadgeText,
    coolingTone,
    helpfulnessText,
    quoteText: item.reflection || item.skip_reason || "",
  };
}

function groupByMonth(items = [], filter = "all") {
  const filtered = items.filter((item) => {
    if (filter === "completed") return !item.isPaused;
    if (filter === "paused") return item.isPaused;
    return true;
  });
  const groups = [];
  const map = {};
  filtered.forEach((item) => {
    const key = item.monthKey || "recent";
    if (!map[key]) {
      map[key] = { monthKey: key, monthLabel: item.monthLabel || "近期记录", items: [] };
      groups.push(map[key]);
    }
    map[key].items.push(item);
  });
  return { filteredCount: filtered.length, monthGroups: groups };
}

Page({
  onShow() {
    this._hidden = false;
    this.syncUiTheme();
    if (!isLoggedIn()) {
      this._readSession = captureAuthSession();
      this.setData({
        loading: false,
        loadingMore: false,
        needsLogin: true,
        items: [],
        monthGroups: [],
        filteredCount: 0,
        completedCount: 0,
        pausedCount: 0,
        activeFilter: "all",
        total: 0,
        hasMore: false,
        errorMessage: "",
        errorDiagnostic: null,
      });
      return;
    }
    if (this.data.needsLogin || (this._readSession && !isCurrentAuthSession(this._readSession))) {
      this.setData({ needsLogin: false, items: [], monthGroups: [], filteredCount: 0, activeFilter: "all", total: 0, hasMore: false, errorMessage: "", errorDiagnostic: null });
      this.loadPage(1);
    } else if ((this.data.loading || this.data.loadingMore) && this._readSession) {
      this.loadPage(1);
    }
  },
  onHide() { this._hidden = true; },
  onUnload() {
    this._consentDisposed = true;
    this._hidden = true;
    this._historyRequestId = (this._historyRequestId || 0) + 1;
  },

  data: {
    uiThemeClass: getUiThemeClass(),
    isMinimalTheme: getUiTheme() === THEME_MINIMAL,
    loading: true,
    loadingMore: false,
    needsLogin: false,
    errorMessage: "",
    errorDiagnostic: null,
    items: [],
    monthGroups: [],
    activeFilter: "all",
    filteredCount: 0,
    completedCount: 0,
    pausedCount: 0,
    page: 1,
    total: 0,
    hasMore: false,
  },

  onLoad() {
    this._consentDisposed = false;
    this._hidden = false;
    this.syncUiTheme();
    this._readSession = captureAuthSession();
    if (!requireLogin({
      redirectUrl: "/subpackages/tools/pages/training-history/index",
      message: "请先登录后再查看训练记录。",
    })) {
      this.setData({ loading: false, needsLogin: true });
      return;
    }
    this.setData({ needsLogin: false });
    this.loadPage(1);
  },

  syncUiTheme() {
    const uiThemeClass = getUiThemeClass();
    const isMinimalTheme = getUiTheme() === THEME_MINIMAL;
    if (this.data.uiThemeClass !== uiThemeClass || this.data.isMinimalTheme !== isMinimalTheme) {
      this.setData({ uiThemeClass, isMinimalTheme });
    }
  },

  async loadPage(page) {
    const session = captureAuthSession();
    this._readSession = session;
    const requestId = this._historyRequestId = (this._historyRequestId || 0) + 1;
    const isCurrent = () => !this._hidden && !this._consentDisposed && requestId === this._historyRequestId && isCurrentAuthSession(session);
    const append = page > 1;
    this.setData({ loading: !append, loadingMore: append, errorMessage: append ? this.data.errorMessage : "", errorDiagnostic: append ? this.data.errorDiagnostic : null });
    try {
      const result = await api.listCheckins({ page, page_size: PAGE_SIZE });
      if (!isCurrent()) return;
      const nextItems = (result.items || []).map(formatCheckin);
      const merged = append ? this.data.items.concat(nextItems) : nextItems;
      const { filteredCount, monthGroups } = groupByMonth(merged, this.data.activeFilter);
      const pausedCount = merged.filter((it) => it.isPaused).length;
      const completedCount = merged.length - pausedCount;
      this.setData({
        loading: false,
        loadingMore: false,
        errorMessage: "",
        errorDiagnostic: null,
        items: merged,
        monthGroups,
        filteredCount,
        completedCount,
        pausedCount,
        page: result.page || page,
        total: Number(result.total || merged.length),
        hasMore: Boolean(result.has_more),
      });
    } catch (error) {
      if (!isCurrent()) return;
      const needsLogin = Boolean(error && (
        error.statusCode === 401
        || error.status === 401
        || error.code === "auth_required"
        || error.code === "unauthorized"
      ));
      this.setData({
        loading: false,
        loadingMore: false,
        needsLogin,
        errorMessage: needsLogin ? "" : (error.message || "训练记录暂时没能加载，请检查网络后再试一次。"),
        errorDiagnostic: needsLogin ? null : buildErrorDiagnostic(error),
      });
    }
  },

  goLogin() {
    requireLogin({
      redirectUrl: "/subpackages/tools/pages/training-history/index",
      message: "请先登录后再查看训练记录。",
    });
  },

  switchFilter(event) {
    const filter = String((event.currentTarget.dataset && event.currentTarget.dataset.filter) || "all");
    if (filter === this.data.activeFilter || !["all", "completed", "paused"].includes(filter)) return;
    vibrateLight();
    const { filteredCount, monthGroups } = groupByMonth(this.data.items, filter);
    this.setData({ activeFilter: filter, filteredCount, monthGroups });
  },

  async copyDiagnostic() {
    try {
      await copyErrorDiagnostic(this.data.errorDiagnostic || {});
      wx.showToast({ title: "诊断信息已复制", icon: "success" });
    } catch (error) {
      wx.showToast({ title: "复制失败", icon: "none" });
    }
  },

  loadMore() {
    if (!this.data.hasMore || this.data.loadingMore) return;
    this.loadPage(this.data.page + 1);
  },

  retry() {
    this.loadPage(this.data.items.length ? this.data.page + 1 : 1);
  },

  openCard(event) {
    const cardId = event.currentTarget.dataset.cardId || "";
    if (!cardId) return;
    wx.navigateTo({
      url: `/pages/training-card/index?card_ids=${encodeURIComponent(cardId)}&mode=repeat`,
      fail: () => {
        if (typeof wx.showToast === "function") {
          wx.showToast({ title: "页面暂时未能打开，请稍后再试", icon: "none" });
        }
      },
    });
  },

  goTraining() {
    wx.switchTab({
      url: "/pages/training/index",
      fail: () => {
        if (typeof wx.showToast === "function") {
          wx.showToast({ title: "页面暂时未能打开，请稍后再试", icon: "none" });
        }
      },
    });
  },
});
