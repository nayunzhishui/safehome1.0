const { createSafeHomeApi } = require("../../../../services/api");
const { getMinorSafeguardStatus } = require("../../../../services/minorSafeguardsApi");

const api = createSafeHomeApi();
const PROTECTION_URL = "/subpackages/tools/pages/settings-detail/index?type=protection";
const TAB_PAGES = ["/pages/home/index", "/pages/training/index", "/pages/profile/index"];
const AGREEMENT_REQUIRED = "请先阅读并勾选同意《用户服务协议》和《隐私政策》。";

function safeDecode(raw) {
  if (!raw) return "";
  try {
    return decodeURIComponent(String(raw));
  } catch (error) {
    return "";
  }
}

function normalizeRedirect(rawRedirect) {
  const decoded = safeDecode(rawRedirect);
  return decoded.startsWith("/pages/") || decoded.startsWith("/subpackages/tools/pages/") ? decoded : "";
}

function switchTabSafe(url) {
  wx.switchTab({
    url,
    fail: () => {
      if (typeof wx.showToast === "function") {
        wx.showToast({ title: "页面暂时未能打开，请稍后再试", icon: "none" });
      }
    },
  });
}

function redirectToSafe(url) {
  wx.redirectTo({
    url,
    fail: () => switchTabSafe("/pages/home/index"),
  });
}

function navigateToSafe(url) {
  wx.navigateTo({
    url,
    fail: () => {
      if (typeof wx.showToast === "function") {
        wx.showToast({ title: "页面暂时未能打开，请稍后再试", icon: "none" });
      }
    },
  });
}

function navigateAfterAuth(redirectUrl) {
  if (redirectUrl) {
    if (TAB_PAGES.includes(redirectUrl)) {
      switchTabSafe(redirectUrl);
    } else {
      redirectToSafe(redirectUrl);
    }
    return;
  }
  switchTabSafe("/pages/home/index");
}

// Same gate as the login page: a new student account goes through the
// participant-protection flow before reaching protected functions.
function navigateAfterParticipantGate(user, redirectUrl, page) {
  if (!user || user.role !== "student") {
    navigateAfterAuth(redirectUrl);
    return;
  }
  getMinorSafeguardStatus()
    .then((status) => {
      if (page && page._disposed) return;
      const needsFlow = !status
        || status.age_verification_required
        || (status.minor_safeguards_required && status.status !== "active");
      if (needsFlow) {
        redirectToSafe(PROTECTION_URL);
        return;
      }
      navigateAfterAuth(redirectUrl);
    })
    .catch(() => {
      if (page && page._disposed) return;
      redirectToSafe(PROTECTION_URL);
    });
}

Page({
  data: {
    username: "",
    password: "",
    nickname: "",
    redirectUrl: "",
    roleIndex: 0,
    roleOptions: [
      { value: "parent", label: "家长", segmentLabel: "我是家长" },
      { value: "student", label: "学生", segmentLabel: "我是学生" },
    ],
    studentEntryEnabled: true,
    agreed: false,
    loading: false,
    status: "idle",
    message: "",
  },

  onLoad(options = {}) {
    this._disposed = false;
    this.setData({ redirectUrl: normalizeRedirect(options.redirect) });
    api.getAuthCapabilities()
      .then((caps) => {
        if (this._disposed) return;
        if (caps && caps.student_entry_enabled === false) {
          this.setData({
            studentEntryEnabled: false,
            roleIndex: 0,
            roleOptions: [{ value: "parent", label: "家长", segmentLabel: "我是家长" }],
          });
        }
      })
      .catch(() => {});
  },

  onUnload() {
    this._disposed = true;
  },

  onAgreementChange(event) {
    const values = (event.detail && event.detail.value) || [];
    this.setData({ agreed: values.indexOf("agreed") !== -1 });
  },

  toggleAgreement() {
    this.setData({ agreed: !this.data.agreed });
  },

  openAgreement() {
    navigateToSafe("/subpackages/tools/pages/settings-detail/index?type=agreement");
  },

  openPrivacy() {
    navigateToSafe("/subpackages/tools/pages/settings-detail/index?type=privacy");
  },

  onUsernameInput(event) {
    this.setData({ username: event.detail.value });
  },

  onPasswordInput(event) {
    this.setData({ password: event.detail.value });
  },

  onNicknameInput(event) {
    this.setData({ nickname: event.detail.value });
  },

  onRoleChange(event) {
    this.setData({ roleIndex: Number(event.detail.value || 0) });
  },

  selectRole(event) {
    this.setData({ roleIndex: Number(event.currentTarget.dataset.index || 0) });
  },

  submitRegister() {
    if (this.data.loading || this._disposed) return;
    const username = this.data.username.trim();
    const password = this.data.password;
    const roleOption = this.data.roleOptions[this.data.roleIndex] || this.data.roleOptions[0] || { value: "parent" };
    const role = roleOption.value;
    if (!this.data.agreed) {
      this.setData({ status: "error", message: AGREEMENT_REQUIRED });
      return;
    }
    if (username.length < 3) {
      this.setData({ status: "error", message: "用户名至少需要 3 个字符" });
      return;
    }
    if (password.length < 8) {
      this.setData({ status: "error", message: "密码至少需要 8 个字符" });
      return;
    }
    this.setData({ loading: true, status: "loading", message: "正在注册..." });
    api.register({ username, password, role, nickname: this.data.nickname.trim() || undefined })
      .then((result) => {
        if (this._disposed) return;
        const app = getApp();
        if (app && app.setAuthSession) {
          app.setAuthSession(result.token, result.user);
        }
        wx.showToast({ title: "已注册", icon: "success" });
        navigateAfterParticipantGate(result.user, this.data.redirectUrl, this);
      })
      .catch((error) => {
        if (this._disposed) return;
        this.setData({ status: "error", message: error.message || "注册失败，请稍后重试。" });
      })
      .finally(() => {
        if (this._disposed) return;
        this.setData({ loading: false });
      });
  },

  goLogin() {
    const redirectQuery = this.data.redirectUrl ? `?redirect=${encodeURIComponent(this.data.redirectUrl)}` : "";
    navigateToSafe(`/subpackages/tools/pages/login/index${redirectQuery}`);
  },
});
