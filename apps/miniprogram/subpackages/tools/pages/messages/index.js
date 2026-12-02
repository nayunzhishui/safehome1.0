const { createSafeHomeApi } = require("../../../../services/api");
const { captureAuthSession, isCurrentAuthSession } = require("../../../../utils/authGuard");
const { buildErrorDiagnostic, copyErrorDiagnostic } = require("../../../../utils/errorDiagnostics");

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

Page({
  data: {
    loading: true,
    errorMessage: "",
    errorDiagnostic: null,
    needsLogin: false,
    messages: [],
    unreadCount: 0,
  },

  onLoad() {
    this._disposed = false;
  },

  onUnload() {
    this._disposed = true;
    this._msgReqId = (this._msgReqId || 0) + 1;
  },

  onShow() {
    this._disposed = false;
    if (this._readSession && !isCurrentAuthSession(this._readSession)) {
      this.setData({ messages: [], unreadCount: 0, errorMessage: "", errorDiagnostic: null, needsLogin: false });
    }
    this.loadMessages();
  },

  async loadMessages() {
    const session = captureAuthSession();
    this._readSession = session;
    const reqId = this._msgReqId = (this._msgReqId || 0) + 1;
    const isCurrent = () => !this._disposed && reqId === this._msgReqId && isCurrentAuthSession(session);
    this.setData({ loading: true, errorMessage: "", errorDiagnostic: null, needsLogin: false });
    try {
      // CloudBase currently rejects the legacy `limit` response headers at
      // the gateway. `page_size` is the canonical equivalent and avoids 502.
      const result = await api.listMessages({ page: 1, page_size: 50 });
      if (!isCurrent()) return;
      this.setData({
        loading: false,
        messages: result.items || [],
        unreadCount: result.unread_count || 0,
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
        errorMessage: error.message || "消息暂时没能加载，请检查网络后再试一次。",
        errorDiagnostic: buildErrorDiagnostic(error),
        needsLogin,
      });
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
