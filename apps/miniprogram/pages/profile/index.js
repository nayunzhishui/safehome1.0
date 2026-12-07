// Author: Antigravity | Date: 2026-12-01 | Tool created by Antigravity
const { createSafeHomeApi } = require("../../services/api");
const { getAuthUser, isLoggedIn, logout, requireLogin, captureAuthSession, isCurrentAuthSession } = require("../../utils/authGuard");
const { navMetrics, FIGMA_NAV_BOTTOM } = require("../../utils/nav-metrics");
const { getUiTheme, getUiThemeClass, setUiTheme, THEME_JOURNAL, THEME_MINIMAL } = require("../../utils/uiTheme");
const { localDisplayIdentity } = require("../../utils/wechatProfile");

const api = createSafeHomeApi();

function readStorageSafe(key, fallback = "") {
  try {
    const value = wx.getStorageSync(key);
    return value === undefined || value === null || value === "" ? fallback : value;
  } catch (error) {
    return fallback;
  }
}

function writeStorageSafe(key, value) {
  try {
    wx.setStorageSync(key, value);
  } catch (error) {
    // 忽略本机存储限额异常
  }
}

function removeStorageSafe(key) {
  try {
    wx.removeStorageSync(key);
  } catch (error) {
    // 忽略本机存储清理异常
  }
}

function navigateSafe(url, { fallbackRedirect = false } = {}) {
  if (!url || typeof wx.navigateTo !== "function") return;
  wx.navigateTo({
    url,
    fail: () => {
      if (fallbackRedirect && typeof wx.redirectTo === "function") {
        wx.redirectTo({
          url,
          fail: () => {
            if (typeof wx.showToast === "function") {
              wx.showToast({ title: "页面暂时未能打开，请稍后再试", icon: "none" });
            }
          },
        });
        return;
      }
      if (typeof wx.showToast === "function") {
        wx.showToast({ title: "页面暂时未能打开，请稍后再试", icon: "none" });
      }
    },
  });
}

function switchTabSafe(url) {
  if (!url || typeof wx.switchTab !== "function") return;
  wx.switchTab({
    url,
    fail: () => {
      if (typeof wx.showToast === "function") {
        wx.showToast({ title: "页面切换失败，请稍后再试", icon: "none" });
      }
    },
  });
}

const RECORD_ENTRIES = [
  { title: "本周复盘与模式图谱", subtitle: "回看近期节奏与 3/7 次个人养育压力模式图谱", url: "/pages/weekly-report/index", icon: "compass", private: true },
  { title: "情绪温度计记录", subtitle: "10 秒免打字回看每日紧绷分走势", url: "/pages/thermometer/index", icon: "chart", private: true },
  { title: "情绪日记记录", subtitle: "翻看已保存的情绪与事件记录", url: "/pages/diary-history/index", icon: "pen", private: true },
  { title: "练习记录", subtitle: "查看已完成的放松与稳态练习", url: "/subpackages/tools/pages/training-history/index", icon: "leaf", private: true },
  { title: "测评记录", subtitle: "查看全部支持性自评记录", url: "/subpackages/tools/pages/assessment-history/index", icon: "book", private: true },
  { title: "陪伴目标", subtitle: "设定阶段轻目标与情境提醒", url: "/subpackages/tools/pages/goal-setting/index", icon: "check", private: true },
  { title: "我的成长档案", subtitle: "分别查看记录、温度计与测评线索", url: "/subpackages/tools/pages/growth-dashboard/index", icon: "clock", private: true },
  { title: "消息通知", subtitle: "查看系统提醒与历史通知", url: "/subpackages/tools/pages/messages/index", icon: "bell", isMessages: true, private: true },
];

const SUPPORT_ENTRIES = [
  { title: "人工支持", subtitle: "给老师留言补充，查看回复进度", url: "/subpackages/staff/pages/supervision/index", icon: "message", private: true },
  { title: "把眼前的事理一理", subtitle: "基于已审核资料整理温和第一步", url: "/subpackages/staff/pages/support-assistant/index", icon: "info", private: true },
];

const SAFETY_ENTRIES = [
  { title: "紧急安全指引", subtitle: "出现安全风险时优先联系现实帮助", url: "/pages/emergency-guide/index" },
  { title: "官方热线与专业资源", subtitle: "可随时拨打的公开求助热线与机构说明", url: "/pages/emergency-resources/index" },
];

const SETTINGS_ENTRIES = [
  { title: "三步开始", subtitle: "从一件具体小事开始练习", url: "/subpackages/tools/pages/getting-started/index" },
  { title: "参与者保护", subtitle: "年龄确认、家长绑定与未满14周岁保护", url: "/subpackages/tools/pages/settings-detail/index?type=protection", private: true },
  { title: "知情与边界", subtitle: "了解本工具能做什么、不做什么", url: "/subpackages/tools/pages/settings-detail/index?type=consent" },
  { title: "隐私说明与账号注销", subtitle: "查看数据用途、撤回授权或申请删除", url: "/subpackages/tools/pages/settings-detail/index?type=privacy" },
  { title: "工具边界", subtitle: "不做诊断、不替代紧急帮助", url: "/subpackages/tools/pages/settings-detail/index?type=boundary" },
];

const ENTRY_GROUPS = [
  { key: "recordEntries", title: "我的记录与档案", subtitle: "", entries: RECORD_ENTRIES, showSubtitles: true },
  { key: "supportEntries", title: "支持与陪伴", subtitle: "自助练习之外，可给老师留言或整理眼前的事", entries: SUPPORT_ENTRIES, showSubtitles: true },
  {
    key: "safetyEntries",
    title: "紧急时先找现实帮助",
    subtitle: "本小程序不提供实时人工危机干预，请优先联系身边可信赖的人或拨打官方热线。",
    entries: SAFETY_ENTRIES,
    tone: "warm",
    showSubtitles: true,
  },
  { key: "settingsEntries", title: "设置与说明", subtitle: "", entries: SETTINGS_ENTRIES, showSubtitles: false },
];

function heroLayout() {
  const nav = navMetrics();
  return {
    offset: Math.max(0, Math.round(nav.offset)),
    top: Math.round(nav.navBottom + 8),
    botanicalTop: Math.max(0, Math.round(nav.navBottom - 10)),
    height: Math.round(nav.navBottom + 196 - FIGMA_NAV_BOTTOM),
  };
}

function buildPatternProgress(recordCount = 0) {
  const count = Math.max(0, Number(recordCount) || 0);
  if (count >= 7) {
    return {
      recordCount: count,
      initialThreshold: 3,
      deepenedThreshold: 7,
      stageLabel: "已点亮深化版",
      summaryText: `累计已留存 ${count} 次有效记录（永不清零），可随时查看深化版《个人养育压力模式图谱》。`,
      percent: 100,
    };
  }
  if (count >= 3) {
    return {
      recordCount: count,
      initialThreshold: 3,
      deepenedThreshold: 7,
      stageLabel: "已点亮初版预览",
      summaryText: `累计 ${count}/7 次记录（永不清零），已可看初版图谱；再记 ${7 - count} 次升级深化版。`,
      percent: Math.round((count / 7) * 100),
    };
  }
  return {
    recordCount: count,
    initialThreshold: 3,
    deepenedThreshold: 7,
    stageLabel: `${count}/3 次点亮初版`,
    summaryText: `累计 ${count}/3 次有效记录即可点亮初版《个人养育压力模式图谱》（累计 7 次升级深化版，记录永不清零）。`,
    percent: Math.round((count / 3) * 100),
  };
}

function formatSelfDeleteStatus(raw) {
  if (!raw || typeof raw !== "object") return null;
  const status = String(raw.status || "none");
  const scheduled = raw.scheduled_delete_at ? String(raw.scheduled_delete_at).slice(0, 10) : "";
  return {
    status,
    coolingOff: status === "cooling_off",
    canCancel: Boolean(raw.can_cancel || status === "cooling_off"),
    coolingDays: Number(raw.cooling_off_days) || 7,
    scheduledDate: scheduled,
    guidance: raw.cancel_guidance || "",
  };
}

const DEFAULT_USER = {
  nickname: "温暖的家长",
  avatarPath: "",
  metaText: "自我觉察与日常稳态档案",
  growthLevel: "随时可记，永不清零",
};

Page({
  data: {
    uiTheme: getUiTheme(),
    uiThemeClass: getUiThemeClass(),
    isMinimalTheme: getUiTheme() === THEME_MINIMAL,
    hero: { offset: 0, top: 96, botanicalTop: 80, height: 196 },
    statusBarHeight: 44,
    scrolled: false,
    user: DEFAULT_USER,
    loggedIn: false,
    isStaff: false,
    entryGroups: ENTRY_GROUPS,
    stats: null,
    patternProgress: buildPatternProgress(0),
    dataClaim: null,
    claimBusy: false,
    identityStatus: null,
    identityBusy: false,
    selfDelete: null,
    selfDeleteBusy: false,
    logoutBusy: false,
    unreadMessagesCount: 0,
    profileSheetVisible: false,
    profileSheetUserId: "",
  },

  onLoad() {
    this._consentDisposed = false;
    const nav = navMetrics();
    const uiTheme = getUiTheme();
    this.setData({
      uiTheme,
      uiThemeClass: getUiThemeClass(uiTheme),
      isMinimalTheme: uiTheme === THEME_MINIMAL,
      hero: heroLayout(),
      statusBarHeight: Math.round(nav.statusBar),
    });
  },

  onPageScroll(event) {
    const next = Boolean(event && Number(event.scrollTop) > 12);
    if (next !== this.data.scrolled) {
      this.setData({ scrolled: next });
    }
  },

  onShow() {
    this._hidden = false;
    const uiTheme = getUiTheme();
    this.setData({
      uiTheme,
      uiThemeClass: getUiThemeClass(uiTheme),
      isMinimalTheme: uiTheme === THEME_MINIMAL,
    });
    if (this._readSession && !isCurrentAuthSession(this._readSession)) {
      this.setData({
        stats: null,
        patternProgress: buildPatternProgress(0),
        dataClaim: null,
        identityStatus: null,
        selfDelete: null,
        selfDeleteBusy: false,
        user: DEFAULT_USER,
        loggedIn: false,
        isStaff: false,
        logoutBusy: false,
        unreadMessagesCount: 0,
      });
    }
    this.loadProfile();
  },

  onHide() { this._hidden = true; },
  onUnload() {
    this._consentDisposed = true;
    this._hidden = true;
    if (this._unbindTimer) {
      clearTimeout(this._unbindTimer);
      this._unbindTimer = null;
    }
  },

  async loadProfile() {
    const session = captureAuthSession();
    this._readSession = session;
    const requestId = this._profileRequestId = (this._profileRequestId || 0) + 1;
    const isCurrent = () => !this._hidden && !this._consentDisposed && requestId === this._profileRequestId && isCurrentAuthSession(session);
    const storedUser = getAuthUser();
    const loggedIn = isLoggedIn();
    const isStaff = loggedIn && !!storedUser && ["researcher", "supervisor", "admin"].includes(storedUser.role);
    const canClaim = loggedIn && storedUser && ["parent", "student", "user"].includes(storedUser.role);
    const [claimPreview, identityStatus, reportPreview, selfDeleteRaw, msgSummary] = await Promise.all([
      canClaim ? api.getDataClaimPreview().catch(() => null) : Promise.resolve(null),
      canClaim ? api.getIdentityStatus().catch(() => null) : Promise.resolve(null),
      loggedIn ? api.getDeepReportPreview().catch(() => null) : Promise.resolve(null),
      loggedIn ? api.getPrivacySelfDeleteStatus().catch(() => null) : Promise.resolve(null),
      loggedIn && typeof api.listMessages === "function" ? api.listMessages({ page: 1, page_size: 1 }).catch(() => null) : Promise.resolve(null),
    ]);
    const selfDelete = loggedIn ? formatSelfDeleteStatus(selfDeleteRaw) : null;
    const unreadMessagesCount = loggedIn && msgSummary ? Math.max(0, Number(msgSummary.unread_count) || 0) : 0;
    if (!isCurrent()) return;
    const dismissedClaimId = readStorageSafe("safehome_dismissed_data_claim_id", "");
    const dataClaim = claimPreview && claimPreview.available && claimPreview.claim_id !== dismissedClaimId
      ? claimPreview
      : null;
    try {
      const stats = await api.getProfileStats();
      if (!isCurrent()) return;
      const totalCount = reportPreview && typeof reportPreview.record_count === "number"
        ? reportPreview.record_count
        : Number((stats && (stats.total_records || stats.diary_count || stats.weekly_record_count)) || 0);
      const activeDays = Number((stats && (stats.companion_days || stats.active_days || stats.days_count)) || 0);
      const patternProgress = buildPatternProgress(totalCount);
      const metaParts = [];
      if (activeDays > 0) metaParts.push(`已陪伴 ${activeDays} 天`);
      metaParts.push(`累计留存 ${patternProgress.recordCount} 次记录`);
      this.setData({
        stats,
        patternProgress,
        loggedIn,
        isStaff,
        unreadMessagesCount,
        user: {
          ...localDisplayIdentity(storedUser, DEFAULT_USER.nickname),
          metaText: loggedIn ? metaParts.join(" / ") : "登录后保存记录并同步模式图谱",
          growthLevel: patternProgress.stageLabel,
        },
        dataClaim,
        identityStatus,
        selfDelete,
      });
    } catch (error) {
      if (!isCurrent()) return;
      const totalCount = reportPreview && typeof reportPreview.record_count === "number" ? reportPreview.record_count : 0;
      const patternProgress = buildPatternProgress(totalCount);
      this.setData({
        loggedIn,
        isStaff,
        patternProgress,
        unreadMessagesCount,
        user: {
          ...this.data.user,
          ...localDisplayIdentity(storedUser, DEFAULT_USER.nickname),
          metaText: storedUser ? "已登录（本次暂时离线）" : "登录后保存记录并同步模式图谱",
          growthLevel: patternProgress.stageLabel,
        },
        dataClaim,
        identityStatus,
        selfDelete,
      });
    }
  },

  onSelectUiTheme(event) {
    const requested = event && event.currentTarget && event.currentTarget.dataset
      ? event.currentTarget.dataset.theme
      : THEME_JOURNAL;
    const resolved = setUiTheme(requested);
    const isMinimalTheme = resolved === THEME_MINIMAL;
    this.setData({
      uiTheme: resolved,
      uiThemeClass: getUiThemeClass(resolved),
      isMinimalTheme,
    });
    if (typeof wx !== "undefined" && typeof wx.showToast === "function") {
      wx.showToast({
        title: isMinimalTheme ? "已切换为简洁清雅版" : "已切换为博物馆手账风",
        icon: "none",
      });
    }
  },

  openPatternMap() {
    if (!requireLogin({
      redirectUrl: "/pages/weekly-report/index?tab=deep",
      message: "请先登录，查看你的《个人养育压力模式图谱》进度。",
    })) {
      return;
    }
    navigateSafe("/pages/weekly-report/index?tab=deep");
  },

  openStaffWorkbench() { if (this.data.isStaff) navigateSafe("/subpackages/staff/pages/researcher-dashboard/index"); },

  requestSelfDelete() {
    if (!this.data.loggedIn || this.data.selfDeleteBusy || this._consentDisposed) return;
    wx.showModal({
      title: "自助申请注销账号",
      content: "提交后将进入 7 天冷静期。冷静期内可随时撤销并完整保留全部日记、温度计与图谱记录；到期后将清除个人数据且不可恢复。",
      confirmText: "下一步确认",
      cancelText: "先不注销",
      success: (first) => {
        if (!first.confirm || this._consentDisposed) return;
        wx.showModal({
          title: "再次确认提交注销",
          content: "确认进入 7 天自助注销冷静期吗？冷静期内仍可回到本页撤销申请。",
          confirmText: "确认提交",
          cancelText: "取消",
          success: async (second) => {
            if (!second.confirm || this._consentDisposed) return;
            this.setData({ selfDeleteBusy: true });
            try {
              const res = await api.requestPrivacySelfDelete("用户在档案页自助申请注销");
              if (this._consentDisposed) return;
              this.setData({
                selfDeleteBusy: false,
                selfDelete: formatSelfDeleteStatus(res),
              });
              wx.showToast({ title: "已进入 7 天注销冷静期", icon: "none" });
            } catch (error) {
              if (this._consentDisposed) return;
              this.setData({ selfDeleteBusy: false });
              wx.showToast({ title: (error && error.message) || "申请未提交，请稍后再试", icon: "none" });
            }
          },
        });
      },
    });
  },

  cancelSelfDelete() {
    if (!this.data.loggedIn || this.data.selfDeleteBusy || this._consentDisposed) return;
    wx.showModal({
      title: "撤销账号注销申请",
      content: "撤销后将终止 7 天冷静期，你的账号与全部历史记录会完整保留。",
      confirmText: "确认撤销",
      cancelText: "返回",
      success: async (modalResult) => {
        if (!modalResult.confirm || this._consentDisposed) return;
        this.setData({ selfDeleteBusy: true });
        try {
          const res = await api.cancelPrivacySelfDelete();
          if (this._consentDisposed) return;
          this.setData({
            selfDeleteBusy: false,
            selfDelete: formatSelfDeleteStatus(res),
          });
          wx.showToast({ title: "已撤销注销申请，记录完整保留", icon: "none" });
        } catch (error) {
          if (this._consentDisposed) return;
          this.setData({ selfDeleteBusy: false });
          wx.showToast({ title: (error && error.message) || "撤销未完成，请稍后重试", icon: "none" });
        }
      },
    });
  },

  openEntry(event) {
    const key = event.currentTarget.dataset.group || "recordEntries";
    const index = event.currentTarget.dataset.index;
    const group = this.data.entryGroups.find((item) => item.key === key);
    const entry = group ? group.entries[index] : null;
    if (!entry) return;
    if (entry.private && !requireLogin({
      redirectUrl: entry.tab ? "/pages/profile/index" : entry.url,
      message: "请先登录，这样系统才能保存你的记录并生成后续复盘。",
    })) {
      return;
    }
    if (!entry.url) {
      wx.showToast({ title: "后续会补充更完整说明", icon: "none" });
      return;
    }
    if (entry.tab) {
      switchTabSafe(entry.url);
      return;
    }
    navigateSafe(entry.url, { fallbackRedirect: key === "safetyEntries" });
  },

  goLogin() {
    navigateSafe("/subpackages/tools/pages/login/index?redirect=%2Fpages%2Fprofile%2Findex");
  },

  openProfileSheet() {
    const storedUser = getAuthUser();
    if (!storedUser || !storedUser.id) return;
    this.setData({ profileSheetVisible: true, profileSheetUserId: String(storedUser.id) });
  },

  onProfileSheetDone(event) {
    const storedUser = getAuthUser();
    const update = { profileSheetVisible: false };
    if (event.detail && event.detail.saved && storedUser && String(storedUser.id) === this.data.profileSheetUserId) {
      const identity = localDisplayIdentity(storedUser, DEFAULT_USER.nickname);
      update["user.nickname"] = identity.nickname;
      update["user.avatarPath"] = identity.avatarPath;
    }
    this.setData(update);
  },

  goRegister() {
    navigateSafe("/subpackages/tools/pages/register/index?redirect=%2Fpages%2Fprofile%2Findex");
  },

  dismissDataClaim() {
    if (this.data.dataClaim && this.data.dataClaim.claim_id) {
      writeStorageSafe("safehome_dismissed_data_claim_id", this.data.dataClaim.claim_id);
    }
    this.setData({ dataClaim: null });
  },

  async confirmDataClaim() {
    const claim = this.data.dataClaim;
    if (!claim || !claim.claim_id || this.data.claimBusy || this._consentDisposed) return;
    this.setData({ claimBusy: true });
    try {
      const result = await api.claimAnonymousData(claim.claim_id, claim.version || 0);
      removeStorageSafe("safehome_dismissed_data_claim_id");
      if (this._consentDisposed) return;
      this.setData({ dataClaim: null, claimBusy: false });
      wx.showToast({ title: `已合并 ${result.total_records || 0} 条记录`, icon: "success" });
      await this.loadProfile();
    } catch (error) {
      if (this._consentDisposed) return;
      this.setData({ claimBusy: false });
      wx.showToast({ title: error.message || "暂时未能合并，请稍后再试", icon: "none" });
    }
  },

  requestIdentityUnbind(event) {
    const identityType = event.currentTarget.dataset.identity;
    const status = this.data.identityStatus;
    const descriptor = status && status.identities ? status.identities[identityType] : null;
    if (!descriptor || !descriptor.can_unbind || this.data.identityBusy || this._consentDisposed) return;
    const label = identityType === "wechat" ? "微信登录" : "手机号登录";
    wx.showModal({
      title: `撤销${label}`,
      content: "撤销后会退出所有设备，但不会删除日记、测评或练习记录。确认继续吗？",
      confirmText: "确认撤销",
      success: async (modalResult) => {
        if (!modalResult.confirm || this._consentDisposed) return;
        this.setData({ identityBusy: true });
        try {
          await api.unbindIdentity(identityType, status.auth_epoch);
          logout();
          if (this._consentDisposed) return;
          wx.showToast({ title: "绑定已撤销，请重新登录", icon: "none" });
          if (this._unbindTimer) clearTimeout(this._unbindTimer);
          this._unbindTimer = setTimeout(() => {
            this._unbindTimer = null;
            if (this._consentDisposed) return;
            wx.redirectTo({ url: "/subpackages/tools/pages/login/index?redirect=%2Fpages%2Fprofile%2Findex" });
          }, 500);
        } catch (error) {
          if (this._consentDisposed) return;
          this.setData({ identityBusy: false });
          wx.showToast({ title: error.message || "状态已更新，请刷新后重试", icon: "none" });
        }
      },
    });
  },

  async doLogout() {
    if (this.data.logoutBusy || this._consentDisposed) return;
    this.setData({ logoutBusy: true });
    let shouldReload = false;
    try {
      const result = await api.logout();
      if (this._consentDisposed || (result && result.session_changed)) return;
      shouldReload = true;
      wx.showToast({
        title: result && result.pending_logout ? "已退出，联网后将撤销旧会话" : "已退出",
        icon: "none",
      });
    } catch (error) {
      if (!this._consentDisposed) {
        wx.showToast({
          title: (error && error.message) || "退出遇到一点问题，请稍后重试",
          icon: "none",
        });
      }
    } finally {
      if (!this._consentDisposed) {
        this.setData({ logoutBusy: false });
      }
    }
    if (shouldReload && !this._consentDisposed) {
      await this.loadProfile();
    }
  },
});
