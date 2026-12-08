const { createSafeHomeApi } = require("../../../../services/api");
const { isLoggedIn, captureAuthSession, isCurrentAuthSession } = require("../../../../utils/authGuard");
const { buildErrorDiagnostic, copyErrorDiagnostic } = require("../../../../utils/errorDiagnostics");
const { getUiTheme, getUiThemeClass, THEME_MINIMAL } = require("../../../../utils/uiTheme");

const api = createSafeHomeApi();

function vibrateLight() {
  try {
    if (typeof wx !== "undefined" && typeof wx.vibrateShort === "function") {
      wx.vibrateShort({ type: "light" });
    }
  } catch (error) {
    // 忽略不支持震动的环境
  }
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

function isMessageUnread(item) {
  return Boolean(item && (item.is_unread || item.status === "unread"));
}

function filterMessages(messages = [], filter = "all") {
  if (filter === "unread") {
    return messages.filter((item) => isMessageUnread(item));
  }
  return messages;
}

Page({
  data: {
    uiThemeClass: getUiThemeClass(),
    isMinimalTheme: getUiTheme() === THEME_MINIMAL,
    loading: true,
    errorMessage: "",
    errorDiagnostic: null,
    needsLogin: false,
    messages: [],
    visibleMessages: [],
    activeFilter: "all",
    unreadCount: 0,
    markingAllRead: false,
  },

  onLoad() {
    this._disposed = false;
    this.syncUiTheme();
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
    this._msgReqId = (this._msgReqId || 0) + 1;
  },

  onShow() {
    this._disposed = false;
    this.syncUiTheme();
    if (this._readSession && !isCurrentAuthSession(this._readSession)) {
      this.setData({
        messages: [],
        visibleMessages: [],
        activeFilter: "all",
        unreadCount: 0,
        markingAllRead: false,
        errorMessage: "",
        errorDiagnostic: null,
        needsLogin: false,
      });
    }
    this.loadMessages();
  },

  async loadMessages() {
    const session = captureAuthSession();
    this._readSession = session;
    const reqId = this._msgReqId = (this._msgReqId || 0) + 1;
    if (!isLoggedIn()) {
      this.setData({
        loading: false,
        needsLogin: true,
        errorMessage: "",
        errorDiagnostic: null,
        messages: [],
        visibleMessages: [],
        unreadCount: 0,
      });
      return;
    }
    const isCurrent = () => !this._disposed && reqId === this._msgReqId && isCurrentAuthSession(session);
    this.setData({ loading: true, errorMessage: "", errorDiagnostic: null, needsLogin: false });
    try {
      // CloudBase currently rejects the legacy `limit` response headers at
      // the gateway. `page_size` is the canonical equivalent and avoids 502.
      const result = await api.listMessages({ page: 1, page_size: 50 });
      if (!isCurrent()) return;
      const messages = result.items || [];
      const unreadCount = typeof result.unread_count === "number"
        ? result.unread_count
        : messages.filter(isMessageUnread).length;
      this.setData({
        loading: false,
        needsLogin: false,
        messages,
        visibleMessages: filterMessages(messages, this.data.activeFilter),
        unreadCount,
      });
    } catch (error) {
      if (!isCurrent()) return;
      const needsLogin = error && (
        error.statusCode === 401
        || error.status === 401
        || error.code === "auth_required"
        || error.code === "unauthorized"
      );
      this.setData({
        loading: false,
        errorMessage: needsLogin ? "" : (error.message || "消息暂时没能加载，请检查网络后再试一次。"),
        errorDiagnostic: needsLogin ? null : buildErrorDiagnostic(error),
        needsLogin,
      });
    }
  },

  switchFilter(event) {
    const filter = String((event.currentTarget.dataset && event.currentTarget.dataset.filter) || "all");
    if (filter === this.data.activeFilter || (filter !== "all" && filter !== "unread")) return;
    vibrateLight();
    this.setData({
      activeFilter: filter,
      visibleMessages: filterMessages(this.data.messages, filter),
    });
  },

  async markAllRead() {
    if (this.data.markingAllRead || this.data.unreadCount <= 0 || this._disposed) return;
    const session = captureAuthSession();
    vibrateLight();
    this.setData({ markingAllRead: true });
    try {
      await api.markAllMessagesRead();
      if (this._disposed || !isCurrentAuthSession(session)) return;
      const updated = (this.data.messages || []).map((item) => ({
        ...item,
        is_unread: false,
        status: item.status === "unread" ? "read" : item.status,
      }));
      this.setData({
        markingAllRead: false,
        messages: updated,
        visibleMessages: filterMessages(updated, this.data.activeFilter),
        unreadCount: 0,
      });
      wx.showToast({ title: "已全部标为已读", icon: "success" });
    } catch (error) {
      if (this._disposed || !isCurrentAuthSession(session)) return;
      this.setData({ markingAllRead: false });
      wx.showToast({ title: (error && error.message) || "操作未完成，请稍后再试", icon: "none" });
    }
  },

  openMessage(event) {
    const id = event.detail && event.detail.id;
    if (!id) return;
    navigateSafe(`/subpackages/tools/pages/message-detail/index?id=${encodeURIComponent(id)}`);
  },

  async copyDiagnostic() {
    try {
      await copyErrorDiagnostic(this.data.errorDiagnostic || {});
      wx.showToast({ title: "诊断信息已复制", icon: "success" });
    } catch (error) {
      wx.showToast({ title: "复制失败", icon: "none" });
    }
  },

  handleStateAction() {
    if (this.data.needsLogin) {
      this.goLogin();
      return;
    }
    this.loadMessages();
  },

  goHome() {
    wx.reLaunch({
      url: "/pages/home/index",
      fail: () => {
        wx.switchTab({
          url: "/pages/home/index",
          fail: () => {
            if (typeof wx.showToast === "function") {
              wx.showToast({ title: "页面暂时未能打开，请稍后再试", icon: "none" });
            }
          },
        });
      },
    });
  },

  goLogin() {
    navigateSafe("/subpackages/tools/pages/login/index?redirect=%2Fsubpackages%2Ftools%2Fpages%2Fmessages%2Findex");
  },

  goRegister() {
    navigateSafe("/subpackages/tools/pages/register/index?redirect=%2Fsubpackages%2Ftools%2Fpages%2Fmessages%2Findex");
  },
});
