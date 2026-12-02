const { createSafeHomeApi } = require("../../../../services/api");
const { requireLogin, captureAuthSession, isCurrentAuthSession } = require("../../../../utils/authGuard");
const { buildErrorDiagnostic, copyErrorDiagnostic } = require("../../../../utils/errorDiagnostics");

const api = createSafeHomeApi();
const PAGE_SIZE = 50;

const HELPFULNESS_LABELS = {
  helpful: "有帮助",
  neutral: "一般",
  not_helpful_yet: "暂时没有帮助",
};

// “10月9日 21:30”（Figma 652:1729）
function formatDate(value) {
  const matched = String(value || "").match(/^\d{4}-(\d{2})-(\d{2})[T ](\d{2}:\d{2})/);
  if (!matched) return value ? String(value).slice(0, 16).replace("T", " ") : "时间待补充";
  return `${Number(matched[1])}月${Number(matched[2])}日 ${matched[3]}`;
}

function formatCheckin(item) {
  const hasBefore = item.emotion_before !== null && item.emotion_before !== undefined && item.emotion_before !== "";
  const hasAfter = item.emotion_after !== null && item.emotion_after !== undefined && item.emotion_after !== "";
  const before = hasBefore ? Number(item.emotion_before) : null;
  const after = hasAfter ? Number(item.emotion_after) : null;
  const hasChange = hasBefore && hasAfter && Number.isFinite(before) && Number.isFinite(after);
  const helpfulnessText = HELPFULNESS_LABELS[item.helpfulness_rating] || "";
  const changeText = hasChange ? `练习前 ${before} → 练习后 ${after}` : "本次未记录前后强度";
  return {
    ...item,
    cardTitle: item.card_title || item.card_id || "训练卡",
    createdAtText: formatDate(item.created_at),
    statusText: item.skip_reason ? "先暂停" : item.completed ? "已完成" : "已记录",
    changeText: helpfulnessText ? `${changeText} · ${helpfulnessText}` : changeText,
    helpfulnessText,
    quoteText: item.reflection || item.skip_reason || "",
  };
}

Page({
  onShow() {
    this._hidden = false;
    if (this._readSession && !isCurrentAuthSession(this._readSession)) {
      this.setData({ items: [], total: 0, hasMore: false, errorMessage: "", errorDiagnostic: null });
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
    loading: true,
    loadingMore: false,
    errorMessage: "",
    errorDiagnostic: null,
    items: [],
    page: 1,
    total: 0,
    hasMore: false,
  },

  onLoad() {
    this._consentDisposed = false;
    this._hidden = false;
    if (!requireLogin({
      redirectUrl: "/subpackages/tools/pages/training-history/index",
      message: "请先登录后再查看训练记录。",
    })) {
      this.setData({ loading: false });
      return;
    }
    this.loadPage(1);
  },

  async loadPage(page) {
    const session = captureAuthSession();
    this._readSession = session;
    const requestId = this._historyRequestId = (this._historyRequestId || 0) + 1;
    const isCurrent = () => !this._hidden && !this._consentDisposed && requestId === this._historyRequestId && isCurrentAuthSession(session);
    const append = page > 1;
    this.setData({ loading: !append, loadingMore: append, errorMessage: append ? this.data.errorMessage : "", errorDiagnostic: append ? this.data.errorDiagnostic : null });
    try {
      const result = await api.listCheckins({ page, page_size: PAGE_SIZE, completed: true });
      if (!isCurrent()) return;
      const nextItems = (result.items || []).map(formatCheckin);
      this.setData({
        loading: false,
        loadingMore: false,
        errorMessage: "",
        errorDiagnostic: null,
        items: append ? this.data.items.concat(nextItems) : nextItems,
        page: result.page || page,
        total: Number(result.total || 0),
        hasMore: Boolean(result.has_more),
      });
    } catch (error) {
      if (!isCurrent()) return;
      this.setData({
        loading: false,
        loadingMore: false,
        errorMessage: error.message || "训练记录暂时没能加载，请检查网络后再试一次。",
        errorDiagnostic: buildErrorDiagnostic(error),
      });
    }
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
