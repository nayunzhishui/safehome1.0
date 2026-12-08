const { createSafeHomeApi } = require("../../../../services/api");
const { isLoggedIn, captureAuthSession, isCurrentAuthSession } = require("../../../../utils/authGuard");
const { getUiTheme, getUiThemeClass, THEME_MINIMAL } = require("../../../../utils/uiTheme");

const api = createSafeHomeApi();

// 仅在小程序中存在可跳转落地页的来源类型展示底部入口按钮，避免死按钮。
const SOURCE_BUTTON_LABELS = {
  assessment_worksheet: "去填写",
  relationship_report: "查看阶段性报告",
  relationship_narrative: "查看探索手记",
};

const SOURCE_ROUTES = {
  assessment_worksheet: (id) => `/pages/assessment-detail/index?id=${encodeURIComponent(id)}`,
  relationship_report: (id) => `/subpackages/pilot/pages/relationship-report/index?id=${encodeURIComponent(id)}`,
  relationship_narrative: (id) => `/subpackages/pilot/pages/relationship-narrative/index?id=${encodeURIComponent(id)}`,
};

function safeDecode(raw) {
  const text = String(raw || "");
  if (!text) return "";
  try {
    return decodeURIComponent(text);
  } catch (error) {
    return text;
  }
}

// 来源行用“10月9日 20:15”；不是今年的消息保留年份。
function messageTimeText(value) {
  const matched = String(value || "").match(/^(\d{4})-(\d{2})-(\d{2})[T\s](\d{2}):(\d{2})/);
  if (!matched) return String(value || "").slice(0, 16).replace("T", " ");
  const sameYear = Number(matched[1]) === new Date().getFullYear();
  return `${sameYear ? "" : `${matched[1]}年`}${Number(matched[2])}月${Number(matched[3])}日 ${matched[4]}:${matched[5]}`;
}

Page({
  data: {
    uiThemeClass: getUiThemeClass(),
    isMinimalTheme: getUiTheme() === THEME_MINIMAL,
    id: "",
    loading: true,
    needsLogin: false,
    errorMessage: "",
    message: null,
    messageTime: "",
    bodyParagraphs: [],
    canOpenSource: false,
    sourceButtonLabel: "",
    canEvaluate: false,
    feedbackEvaluation: "",
    feedbackEvaluationSaving: false,
  },

  onLoad(options = {}) {
    this._disposed = false;
    this.syncUiTheme();
    const id = safeDecode(options && options.id);
    this.setData({ id });
    this.loadMessage(id);
  },

  onShow() {
    this.syncUiTheme();
    if (this._readSession && !isCurrentAuthSession(this._readSession)) {
      this.loadMessage(this.data.id);
    } else if (this.data.needsLogin && isLoggedIn()) {
      this.loadMessage(this.data.id);
    }
  },

  syncUiTheme() {
    const uiThemeClass = getUiThemeClass();
    const isMinimalTheme = getUiTheme() === THEME_MINIMAL;
    if (this.data.uiThemeClass !== uiThemeClass || this.data.isMinimalTheme !== isMinimalTheme) {
      this.setData({ uiThemeClass, isMinimalTheme });
    }
  },

  onUnload() {
    this._disposed = true;
    this._detailReqId = (this._detailReqId || 0) + 1;
  },

  async loadMessage(id) {
    const session = captureAuthSession();
    this._readSession = session;
    if (!id) {
      this.setData({ loading: false, needsLogin: false, errorMessage: "缺少消息 ID。" });
      return;
    }
    if (!isLoggedIn()) {
      this.setData({ loading: false, needsLogin: true, errorMessage: "", message: null });
      return;
    }
    const reqId = this._detailReqId = (this._detailReqId || 0) + 1;
    const isCurrent = () => !this._disposed && reqId === this._detailReqId && isCurrentAuthSession(session);
    this.setData({ loading: true, needsLogin: false, errorMessage: "" });
    try {
      const message = await api.getMessage(id);
      if (!isCurrent()) return;
      const canOpenSource = Boolean(SOURCE_ROUTES[message.source_type] && message.source_id && !message.is_withdrawn);
      this.setData({
        loading: false,
        needsLogin: false,
        message,
        messageTime: messageTimeText(message.created_at),
        // 正文按换行分段显示（Figma 670:3177 两段之间留 12 的间距）。
        bodyParagraphs: String(message.body || "暂无更多内容。").split(/\n+/).map((line) => line.trim()).filter(Boolean),
        canOpenSource,
        sourceButtonLabel: canOpenSource ? (SOURCE_BUTTON_LABELS[message.source_type] || "去填写") : "",
        canEvaluate: ["researcher_message", "relationship_stage_feedback", "supervision_feedback", "relationship_report"].includes(message.message_type),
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
        needsLogin,
        errorMessage: needsLogin ? "" : (error.message || "消息暂时没能打开。"),
      });
    }
  },

  goLogin() {
    const target = this.data.id
      ? `/subpackages/tools/pages/message-detail/index?id=${encodeURIComponent(this.data.id)}`
      : "/subpackages/tools/pages/messages/index";
    wx.navigateTo({
      url: `/subpackages/tools/pages/login/index?redirect=${encodeURIComponent(target)}`,
      fail: () => {
        if (typeof wx.showToast === "function") {
          wx.showToast({ title: "页面暂时未能打开，请稍后再试", icon: "none" });
        }
      },
    });
  },

  goMessages() {
    wx.navigateBack({
      delta: 1,
      fail: () => {
        wx.redirectTo({
          url: "/subpackages/tools/pages/messages/index",
          fail: () => {
            wx.switchTab({ url: "/pages/home/index", fail: () => {} });
          },
        });
      },
    });
  },

  handleStateAction() {
    if (!this.data.id) {
      this.goMessages();
      return;
    }
    this.loadMessage(this.data.id);
  },

  openSource() {
    const message = this.data.message;
    const routeBuilder = message && SOURCE_ROUTES[message.source_type];
    if (routeBuilder && message.source_id && !message.is_withdrawn) {
      wx.navigateTo({
        url: routeBuilder(message.source_id),
        fail: () => {
          if (typeof wx.showToast === "function") {
            wx.showToast({ title: "页面暂时未能打开，请稍后再试", icon: "none" });
          }
        },
      });
    }
  },

  async submitFeedbackEvaluation(event) {
    const message = this.data.message;
    const evaluation = event && event.detail ? event.detail.evaluation : "";
    if (!message || !evaluation || this.data.feedbackEvaluationSaving || this._disposed) return;
    const session = captureAuthSession();
    const isStillValid = () => !this._disposed && isCurrentAuthSession(session);
    this.setData({ feedbackEvaluationSaving: true });
    try {
      await api.createFeedbackLedgerEntry({
        source_type: "message",
        source_id: message.id,
        content_version: message.created_at || message.id,
        evaluation,
        idempotency_key: `message:${message.id}:${Date.now()}`,
      });
      if (!isStillValid()) return;
      this.setData({ feedbackEvaluation: evaluation });
      wx.showToast({ title: evaluation === "uncomfortable" ? "已记录你的反馈，如有紧急困扰请先看安全指引" : "已记录你的核对", icon: "none" });
    } catch (error) {
      if (!isStillValid()) return;
      wx.showToast({ title: error.message || "暂时没能保存", icon: "none" });
    } finally {
      if (!this._disposed) {
        this.setData({ feedbackEvaluationSaving: false });
      }
    }
  },
});
