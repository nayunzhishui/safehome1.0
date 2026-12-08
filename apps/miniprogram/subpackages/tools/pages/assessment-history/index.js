const { createSafeHomeApi } = require("../../../../services/api");
const { isLoggedIn, requireLogin, captureAuthSession, isCurrentAuthSession } = require("../../../../utils/authGuard");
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

// “10月10日 20:40”；读不到时间时显示占位。
function formatDate(value) {
  const matched = String(value || "").match(/^(\d{4})-(\d{2})-(\d{2})(?:[T\s](\d{2}):(\d{2}))?/);
  if (!matched) return "时间待补充";
  const day = `${Number(matched[2])}月${Number(matched[3])}日`;
  return matched[4] ? `${day} ${matched[4]}:${matched[5]}` : day;
}

// 保留国际英文量表缩写（如 RFQ-8 / AAQ-II / SCS-26 / PBA / PRFQ / PSI-SF / PHQ-9 / GAD-7 / MAAS / IUS-12）
function extractScaleChipLabel(title, worksheetId) {
  const raw = String(title || "");
  const parenMatch = raw.match(/[（(]([A-Za-z][A-Za-z0-9-]{1,14})[）)]/);
  if (parenMatch) return parenMatch[1];
  const tokenMatch = raw.match(/\b([A-Z]{2,6}(?:-[A-Za-z0-9]{1,4})?)\b/);
  if (tokenMatch) return tokenMatch[1];
  const clean = raw.replace(/[（(][^）)]*[）)]/g, "").trim();
  if (clean) return clean.length > 6 ? clean.slice(0, 6) : clean;
  return String(worksheetId || "测评");
}

function formatResult(item) {
  const scores = item.scores || {};
  const dimensions = Array.isArray(scores.dimensions) ? scores.dimensions : [];
  const worksheetTitle = item.worksheet_title || "支持性测评";
  const worksheetId = String(item.worksheet_id || worksheetTitle);
  const scaleTag = extractScaleChipLabel(worksheetTitle, worksheetId);
  const createdAtText = formatDate(item.created_at);
  const summaryText = item.result_summary || "已保存本次测评记录。";
  const dimensionText = dimensions.length ? `${dimensions.length} 个维度` : "";
  return {
    ...item,
    worksheetKey: worksheetId,
    scaleTag,
    worksheetTitle,
    createdAtText,
    summaryText,
    dimensionCount: dimensions.length,
    dimensionText,
    rowMeta: `${createdAtText}｜查看报告与对比`,
    cardItem: {
      id: item.id,
      display_title: worksheetTitle,
      topic_label: createdAtText,
      meta_text: dimensionText ? `${createdAtText}｜${dimensionText}` : createdAtText,
      question_count: dimensions.length,
      estimated_minutes: 0,
      instructions: summaryText,
      action_text: "查看",
      is_enabled_for_user: true,
    },
  };
}

function buildScaleFilters(items = []) {
  const countMap = {};
  const labelMap = {};
  const order = [];
  items.forEach((item) => {
    const key = item.worksheetKey || "other";
    if (!countMap[key]) {
      countMap[key] = 0;
      labelMap[key] = item.scaleTag || "测评";
      order.push(key);
    }
    countMap[key] += 1;
  });
  return [
    { key: "all", label: "全部", count: items.length },
    ...order.map((key) => ({ key, label: labelMap[key], count: countMap[key] })),
  ];
}

function filterItemsByScale(items = [], scaleKey = "all") {
  if (!scaleKey || scaleKey === "all") return items;
  return items.filter((item) => item.worksheetKey === scaleKey);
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
        visibleItems: [],
        scaleFilters: [],
        activeScaleKey: "all",
        total: 0,
        hasMore: false,
        errorMessage: "",
      });
      return;
    }
    if (this.data.needsLogin || (this._readSession && !isCurrentAuthSession(this._readSession))) {
      this.setData({ needsLogin: false, items: [], visibleItems: [], scaleFilters: [], activeScaleKey: "all", total: 0, hasMore: false, errorMessage: "" });
      this.loadPage(1);
    } else if ((this.data.loading || this.data.loadingMore) && this._readSession) { this.loadPage(1); }
  },
  onHide() { this._hidden = true; },
  onUnload() { this._consentDisposed = true; this._hidden = true; },
  data: {
    uiThemeClass: getUiThemeClass(),
    isMinimalTheme: getUiTheme() === THEME_MINIMAL,
    loading: true,
    loadingMore: false,
    needsLogin: false,
    errorMessage: "",
    items: [],
    visibleItems: [],
    scaleFilters: [],
    activeScaleKey: "all",
    page: 1,
    total: 0,
    hasMore: false,
  },

  onLoad() {
    this.syncUiTheme();
    this._readSession = captureAuthSession();
    if (!requireLogin({
      redirectUrl: "/subpackages/tools/pages/assessment-history/index",
      message: "请先登录后再查看测评记录。",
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
    this.setData({
      loading: !append,
      loadingMore: append,
      errorMessage: append ? this.data.errorMessage : "",
    });
    try {
      const result = await api.listAssessmentResults({ page, page_size: PAGE_SIZE });
      if (!isCurrent()) return;
      const nextItems = (result.items || []).map(formatResult);
      const merged = append ? this.data.items.concat(nextItems) : nextItems;
      const scaleFilters = buildScaleFilters(merged);
      const activeScaleKey = scaleFilters.some((f) => f.key === this.data.activeScaleKey)
        ? this.data.activeScaleKey
        : "all";
      this.setData({
        loading: false,
        loadingMore: false,
        errorMessage: "",
        items: merged,
        scaleFilters,
        activeScaleKey,
        visibleItems: filterItemsByScale(merged, activeScaleKey),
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
        errorMessage: needsLogin ? "" : (error.message || "测评记录暂时没能加载，请检查网络后再试一次。"),
      });
    }
  },

  goLogin() {
    requireLogin({
      redirectUrl: "/subpackages/tools/pages/assessment-history/index",
      message: "请先登录后再查看测评记录。",
    });
  },

  selectScaleFilter(event) {
    const key = String((event.currentTarget.dataset && event.currentTarget.dataset.key) || "all");
    if (key === this.data.activeScaleKey) return;
    vibrateLight();
    this.setData({
      activeScaleKey: key,
      visibleItems: filterItemsByScale(this.data.items, key),
    });
  },

  loadMore() {
    if (!this.data.hasMore || this.data.loadingMore) return;
    this.loadPage(this.data.page + 1);
  },

  retry() {
    this.loadPage(this.data.items.length ? this.data.page + 1 : 1);
  },

  openResult(event) {
    const id = (event.detail && event.detail.id) || (event.currentTarget && event.currentTarget.dataset.id) || "";
    const selected = this.data.items.find((item) => item.id === id) || {};
    const worksheetId = selected.worksheet_id || "";
    if (!id) return;
    wx.navigateTo({
      url: `/pages/assessment-result/index?id=${encodeURIComponent(id)}&worksheet_id=${encodeURIComponent(worksheetId)}`,
      fail: () => {
        if (typeof wx.showToast === "function") {
          wx.showToast({ title: "页面暂时未能打开，请稍后再试", icon: "none" });
        }
      },
    });
  },

  goAssessment() {
    wx.navigateTo({
      url: "/pages/assessment/index",
      fail: () => {
        if (typeof wx.showToast === "function") {
          wx.showToast({ title: "页面暂时未能打开，请稍后再试", icon: "none" });
        }
      },
    });
  },
});
