const { createSafeHomeApi } = require("../../../../services/api");
const { buildErrorDiagnostic, copyErrorDiagnostic } = require("../../../../utils/errorDiagnostics");

const api = createSafeHomeApi();

Page({
  data: {
    loading: true,
    errorMessage: "",
    errorDiagnostic: null,
    needsLogin: false,
    messages: [],
    unreadCount: 0,
  },

  onShow() {
    this.loadMessages();
  },

  async loadMessages() {
    this.setData({ loading: true, errorMessage: "", errorDiagnostic: null, needsLogin: false });
    try {
      // CloudBase currently rejects the legacy `limit` response headers at
      // the gateway. `page_size` is the canonical equivalent and avoids 502.
      const result = await api.listMessages({ page: 1, page_size: 50 });
      this.setData({
        loading: false,
        messages: result.items || [],
        unreadCount: result.unread_count || 0,
      });
    } catch (error) {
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
    wx.navigateTo({ url: `/subpackages/tools/pages/message-detail/index?id=${encodeURIComponent(id)}` });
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
    wx.reLaunch({ url: "/pages/home/index" });
  },

  goLogin() {
    wx.navigateTo({ url: "/subpackages/tools/pages/login/index?redirect=%2Fsubpackages%2Ftools%2Fpages%2Fmessages%2Findex" });
  },

  goRegister() {
    wx.navigateTo({ url: "/subpackages/tools/pages/register/index?redirect=%2Fsubpackages%2Ftools%2Fpages%2Fmessages%2Findex" });
  },
});
