const { createSafeHomeApi } = require("../../../../services/api");
const { getMinorSafeguardStatus } = require("../../../../services/minorSafeguardsApi");
const { getCloudConfig } = require("../../../../services/cloudConfig");
const { shouldOfferLocalProfile } = require("../../../../utils/wechatProfile");
const { acceptLocalNotice } = require("../../../../utils/serviceConsent");
const { hasGuestPerfectionismData, migrateGuestPerfectionismState } = require("../../../../utils/perfectionismFlow");
const { getUiTheme, getUiThemeClass, THEME_MINIMAL } = require("../../../../utils/uiTheme");

function hasAnyGuestPractice() {
  try {
    const recs = wx.getStorageSync("safehome_home_micro_records");
    if (Array.isArray(recs) && recs.some((r) => r && r.owner_id === null)) return true;
  } catch (e) {}
  return hasGuestPerfectionismData();
}

const api = createSafeHomeApi();
const PROTECTION_URL = "/subpackages/tools/pages/settings-detail/index?type=protection";
const AGREEMENT_REQUIRED = "请先阅读并勾选同意《用户服务协议》和《隐私政策》。";

function vibrateLight() {
  try {
    if (typeof wx !== "undefined" && typeof wx.vibrateShort === "function") {
      wx.vibrateShort({ type: "light" });
    }
  } catch (error) {}
}

function evaluatePasswordChecks(newPwd, confirmPwd) {
  const pwd = String(newPwd || "");
  const conf = String(confirmPwd || "");
  let classes = 0;
  if (/[a-z]/.test(pwd)) classes += 1;
  if (/[A-Z]/.test(pwd)) classes += 1;
  if (/\d/.test(pwd)) classes += 1;
  if (/[^A-Za-z0-9]/.test(pwd)) classes += 1;
  return {
    pwdLenOk: pwd.length >= 12,
    pwdClassesOk: classes >= 3,
    pwdMatchOk: pwd.length > 0 && pwd === conf,
  };
}

function phoneAuthFailureMessage(detail) {
  const errMsg = String(detail.errMsg || "");
  const errno = Number(detail.errno);
  if (errno === 112 || /scope is not declared/i.test(errMsg)) {
    return "小程序的用户隐私保护指引还没有声明手机号，暂时不能用手机号登录，请先使用账号密码登录。";
  }
  if (errno === 104 || /privacy permission/i.test(errMsg)) {
    return "需要先同意小程序隐私保护指引，才能用手机号登录。";
  }
  if (/no permission|not authorized|permission denied/i.test(errMsg)) {
    return "这个小程序还没有开通手机号快速验证，暂时不能用手机号登录，请先使用账号密码登录。";
  }
  return `没有取得新的手机号授权凭证，请重新点击或使用账号密码登录。${errMsg ? `（${errMsg}）` : ""}`;
}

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
  return decoded.startsWith("/pages/")
    || /^\/subpackages\/(?:tools|workshops|ta|staff|pilot)\/pages\//.test(decoded)
    ? decoded
    : "";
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
    const tabPages = ["/pages/home/index", "/pages/training/index", "/pages/profile/index"];
    if (tabPages.includes(redirectUrl)) {
      switchTabSafe(redirectUrl);
    } else {
      redirectToSafe(redirectUrl);
    }
    return;
  }
  switchTabSafe("/pages/home/index");
}

function needsMinorSafeguardFlow(status) {
  if (!status) return true;
  if (status.age_verification_required) return true;
  if (!status.minor_safeguards_required) return false;
  return status.status !== "active";
}

function navigateAfterParticipantGate(user, redirectUrl, page) {
  if (!user || user.role !== "student") {
    navigateAfterAuth(redirectUrl);
    return;
  }
  getMinorSafeguardStatus()
    .then((status) => {
      if (page && page._disposed) return;
      if (needsMinorSafeguardFlow(status)) {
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
    uiThemeClass: getUiThemeClass(),
    isMinimalTheme: getUiTheme() === THEME_MINIMAL,
    username: "",
    password: "",
    showPassword: false,
    passwordFormOpen: false,
    redirectUrl: "",
    agreed: false,
    loading: false,
    wechatLoading: false,
    phoneLoading: false,
    wechatAvailable: true,
    wechatMode: "",
    phoneAvailable: true,
    status: "idle",
    message: "",
    capabilityMessage: "",
    mustChangePassword: false,
    currentPassword: "",
    newPassword: "",
    confirmPassword: "",
    showCurrentPassword: false,
    showNewPassword: false,
    showConfirmPassword: false,
    pwdLenOk: false,
    pwdClassesOk: false,
    pwdMatchOk: false,
    profileSheetVisible: false,
    profileSheetUserId: "",
  },

  onLoad(options = {}) {
    this._disposed = false;
    this.syncUiTheme();
    this.setData({ redirectUrl: normalizeRedirect(options.redirect) });
    this.loadAuthCapabilities();
  },

  onShow() {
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
  },

  loadAuthCapabilities() {
    api.getAuthCapabilities()
      .then((capabilities) => {
        if (this._disposed) return;
        const wechatAvailable = !!(capabilities.wechat_login && capabilities.wechat_login.available);
        const phoneAvailable = !!(capabilities.phone_login && capabilities.phone_login.available);
        let capabilityMessage = "";
        if (!wechatAvailable && !phoneAvailable) {
          capabilityMessage = "微信与手机号快捷登录尚未完成云端配置，请先使用账号密码登录。";
        } else if (!wechatAvailable) {
          capabilityMessage = "微信一键登录尚未完成云端配置，可使用手机号或账号密码登录。";
        } else if (!phoneAvailable) {
          capabilityMessage = "手机号快捷登录尚未完成云端配置，可使用微信或账号密码登录。";
        }
        this.setData({
          capabilityMessage,
          wechatAvailable,
          phoneAvailable,
          passwordFormOpen: !wechatAvailable ? true : this.data.passwordFormOpen,
          wechatMode: capabilities.wechat_login.mode || "",
        });
      })
      .catch(() => {
        // 兼容旧部署：保留快捷与账密入口
      });
  },

  togglePasswordForm() {
    vibrateLight();
    this.setData({ passwordFormOpen: !this.data.passwordFormOpen });
  },

  togglePasswordVisibility(event) {
    const field = String((event.currentTarget.dataset && event.currentTarget.dataset.field) || "showPassword");
    if (!["showPassword", "showCurrentPassword", "showNewPassword", "showConfirmPassword"].includes(field)) return;
    vibrateLight();
    this.setData({ [field]: !this.data[field] });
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

  ensureAgreed() {
    if (this.data.agreed) return true;
    this.setData({ status: "error", message: AGREEMENT_REQUIRED });
    return false;
  },

  onUsernameInput(event) {
    this.setData({ username: event.detail.value });
  },

  onPasswordInput(event) {
    this.setData({ password: event.detail.value });
  },

  submitLogin() {
    if (this.data.loading || this.data.wechatLoading || this.data.phoneLoading || this._disposed) return;
    if (!this.ensureAgreed()) return;
    const username = this.data.username.trim();
    const password = this.data.password;
    if (!username || !password) {
      this.setData({ status: "error", message: "请填写用户名和密码" });
      return;
    }
    this.setData({ loading: true, status: "loading", message: "正在登录..." });
    api.login({ username, password })
      .then((result) => {
        if (this._disposed) return;
        this.completeLogin(result, "已登录", false, "password");
      })
      .catch((error) => {
        if (this._disposed) return;
        this.setData({ status: "error", message: error.message || "登录失败，请稍后重试。" });
      })
      .finally(() => {
        if (this._disposed) return;
        this.setData({ loading: false });
      });
  },

  completeLogin(result, toastTitle, offerWechatProfile = false, authMethod = "password") {
    if (this._disposed) return;
    const hadGuestPractice = hasAnyGuestPractice();
    acceptLocalNotice();
    const app = getApp();
    if (app && app.setAuthSession) {
      app.setAuthSession(result.token, result.user);
    }
    const user = result.user || {};
    const userId = user.id ? String(user.id) : "";
    if (userId) {
      migrateGuestPerfectionismState(userId, api);
    }
    if (typeof api.trackProductEvent === "function") {
      api.trackProductEvent("auth_converted", { auth_method: authMethod, had_guest_practice: hadGuestPractice }).catch(() => {});
    }
    if (result.user && result.user.must_change_password) {
      this.setData({
        mustChangePassword: true,
        currentPassword: this.data.password,
        password: "",
        newPassword: "",
        confirmPassword: "",
        ...evaluatePasswordChecks("", ""),
        status: "idle",
        message: "首次登录，请先设置新密码。完成后才可继续。",
      });
      return;
    }
    wx.showToast({ title: toastTitle, icon: "success" });
    if (offerWechatProfile && !this.data.redirectUrl && user.role !== "student" && shouldOfferLocalProfile(userId)) {
      this._pendingAuthUser = result.user;
      this.setData({ profileSheetVisible: true, profileSheetUserId: userId });
      return;
    }
    navigateAfterParticipantGate(result.user, this.data.redirectUrl, this);
  },

  onProfileSheetDone() {
    const user = this._pendingAuthUser;
    this._pendingAuthUser = null;
    if (!this._disposed) {
      this.setData({ profileSheetVisible: false });
    }
    navigateAfterParticipantGate(user, this.data.redirectUrl, this);
  },

  onCurrentPasswordInput(event) {
    this.setData({ currentPassword: event.detail.value });
  },

  onNewPasswordInput(event) {
    const val = event.detail.value;
    this.setData({
      newPassword: val,
      ...evaluatePasswordChecks(val, this.data.confirmPassword),
    });
  },

  onConfirmPasswordInput(event) {
    const val = event.detail.value;
    this.setData({
      confirmPassword: val,
      ...evaluatePasswordChecks(this.data.newPassword, val),
    });
  },

  submitPasswordChange() {
    if (this.data.loading || this.data.wechatLoading || this.data.phoneLoading || this._disposed) return;
    const currentPassword = this.data.currentPassword;
    const newPassword = this.data.newPassword;
    if (!currentPassword || !newPassword) {
      this.setData({ status: "error", message: "请填写临时密码和新密码。" });
      return;
    }
    if (newPassword !== this.data.confirmPassword) {
      this.setData({ status: "error", message: "两次输入的新密码不一致。" });
      return;
    }
    this.setData({ loading: true, status: "loading", message: "正在更新密码..." });
    api.changePassword({ current_password: currentPassword, new_password: newPassword })
      .then((result) => {
        if (this._disposed) return;
        const app = getApp();
        if (app && app.setAuthSession) app.setAuthSession(result.token, result.user);
        wx.showToast({ title: "密码已更新", icon: "success" });
        navigateAfterParticipantGate(result.user, this.data.redirectUrl, this);
      })
      .catch((error) => {
        if (this._disposed) return;
        this.setData({ status: "error", message: error.message || "密码更新失败，请检查后重试。" });
      })
      .finally(() => {
        if (this._disposed) return;
        this.setData({ loading: false });
      });
  },

  submitWechatLogin() {
    if (this.data.loading || this.data.wechatLoading || this.data.phoneLoading || this._disposed) return;
    if (!this.ensureAgreed()) return;
    let cloudIdentity = false;
    if (this.data.wechatMode === "cloudbase_identity") {
      try {
        cloudIdentity = !getCloudConfig().useLocalHttp;
      } catch (error) {
        this.setData({ status: "error", message: error.message || "连接配置不可用，请重新打开页面。" });
        return;
      }
    }
    if (cloudIdentity) {
      this.setData({ wechatLoading: true, status: "loading", message: "正在完成微信登录..." });
      api.wechatLogin({})
        .then((result) => {
          if (this._disposed) return;
          this.completeLogin(result, "微信登录成功", true, "wechat");
        })
        .catch((error) => {
          if (this._disposed) return;
          this.setData({ status: "error", message: error.message || "微信登录暂不可用，请稍后重试。" });
        })
        .finally(() => {
          if (this._disposed) return;
          this.setData({ wechatLoading: false });
        });
      return;
    }
    if (!wx.login) {
      this.setData({
        status: "error",
        message: "当前环境不支持微信登录，请使用账号密码登录。",
      });
      return;
    }
    this.setData({
      wechatLoading: true,
      status: "loading",
      message: "正在获取微信登录凭证...",
    });
    wx.login({
      success: (loginResult) => {
        if (this._disposed) return;
        if (!loginResult.code) {
          this.setData({
            wechatLoading: false,
            status: "error",
            message: "没有拿到微信登录凭证，请稍后重试或使用账号密码登录。",
          });
          return;
        }
        api.wechatLogin({ code: loginResult.code })
          .then((result) => {
            if (this._disposed) return;
            this.completeLogin(result, "微信登录成功", true, "wechat");
          })
          .catch((error) => {
            if (this._disposed) return;
            this.setData({
              status: "error",
              message: error.message || "微信登录暂不可用，请尝试其他登录方式。",
            });
          })
          .finally(() => {
            if (this._disposed) return;
            this.setData({ wechatLoading: false });
          });
      },
      fail: (error) => {
        if (this._disposed) return;
        const canceled = String((error && error.errMsg) || "").includes("cancel");
        this.setData({
          wechatLoading: false,
          status: canceled ? "idle" : "error",
          message: canceled
            ? "你已取消微信登录，可以继续选择其他登录方式。"
            : "微信登录凭证获取失败，请重新尝试或使用账号密码登录。",
        });
      },
    });
  },

  handlePhoneLogin(event) {
    if (this.data.loading || this.data.wechatLoading || this.data.phoneLoading || this._disposed) return;
    if (!this.ensureAgreed()) return;
    const detail = event.detail || {};
    const code = detail.code || "";
    if (!code) {
      const detailMessage = String(detail.errMsg || "");
      const canceled = detailMessage.includes("deny") || detailMessage.includes("cancel");
      this.setData({
        status: canceled ? "idle" : "error",
        message: canceled
          ? "你已取消手机号授权，可以继续选择其他登录方式。"
          : phoneAuthFailureMessage(detail),
      });
      return;
    }
    this.setData({
      phoneLoading: true,
      status: "loading",
      message: "正在完成手机号登录...",
    });
    api.phoneLogin({ code })
      .then((result) => {
        if (this._disposed) return;
        this.completeLogin(result, "手机号登录成功", true, "phone");
      })
      .catch((error) => {
        if (this._disposed) return;
        this.setData({
          status: "error",
          message: error.message || "手机号登录暂不可用，请尝试其他登录方式。",
        });
      })
      .finally(() => {
        if (this._disposed) return;
        this.setData({ phoneLoading: false });
      });
  },

  goRegister() {
    const redirectQuery = this.data.redirectUrl ? `?redirect=${encodeURIComponent(this.data.redirectUrl)}` : "";
    navigateToSafe(`/subpackages/tools/pages/register/index${redirectQuery}`);
  },
});
