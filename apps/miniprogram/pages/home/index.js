const { createSafeHomeApi } = require("../../services/api");
const { captureAuthSession, isCurrentAuthSession, isLoggedIn, requireLogin } = require("../../utils/authGuard");
const { loadQuickCards } = require("../../utils/quickCards");
const quickCardStore = require("../../utils/quickCardStore");
const { VERSION: SERVICE_CONSENT_VERSION, hasLocalNotice, latest: latestConsent, agreed: consentAgreed } = require("../../utils/serviceConsent");
const { buildGreeting } = require("../../utils/greeting");
const { navMetrics } = require("../../utils/nav-metrics");
const {
  SPECIALTY_HALL_ITEMS,
  TOOLBOX_ENTRIES,
  USAGE_MAP_VERSION,
  USAGE_MAP_STORAGE_KEY,
} = require("../../utils/entryGuidance");

const api = createSafeHomeApi();
const PRIVACY_NOTICE_VERSION = "2026.10-privacy-notice-v1";
const PRIVACY_NOTICE_KEY = "safehome_privacy_notice_seen";
// The spotlight tour (components/onboarding-guide, ported from the
// codex/cloudrun-login-onboarding branch) runs once after the privacy reminder is
// acknowledged; “重看使用教程” replays it, and the longer three-step guide stays
// under “如何开始”. It only points at entries and never records consent.
const HOME_TOUR_VERSION = "2026.10-home-tour-v1";
const HOME_TOUR_KEY = "safehome_home_tour_seen";
const HOME_TOUR_STEPS = [
  { selector: "#guide-today", title: "此刻稳住 · 日常情绪应急箱", text: "这里放着随时能用的日常工具：“今天的一小步”和“3 秒急救”帮你在情绪刚起浪时先降降温；还没登录时，它会先带你登录。" },
  { selector: "#guide-capture", title: "记录与了解自己，选一个就行", text: "想处理刚发生的事，点“写日记”大约 3 分钟；想了解当下状态，点“测一测”约 5 分钟；没时间写时，点上方“情绪温度计”记一个刻度也可以。" },
  { selector: "#guide-specialty", title: "专项陪伴大厅 · 慢工松动老问题", text: "遇到睡前总自责、长期睡不好、沟通卡壳等反复踩坑的问题，可以进“专项陪伴大厅”挑一个方向，用 2–4 周按自己的节奏慢慢松动，随时可换、没有连续打卡压力。" },
  { selector: "#guide-start", title: "想看完整两层用法", text: "页面顶部“1 分钟使用地图”和底部“三步开始”都讲清了日常应急箱与专项陪伴的区别，拿不准从哪开始还可以点“30 秒帮我选”。" },
  { tabBarIndex: 1, title: "全部日常训练卡在这里", text: "底部的“训练”收着全部日常情绪训练卡，按自己的节奏选一个，做完记下感受。" },
  { selector: "#guide-support", title: "需要时，找人帮忙", text: "这里可以提交人工支持请求。它不是实时聊天，也不是紧急救助；遇到紧急情况，请先联系身边可信任的人或当地紧急服务。" },
  { selector: "#guide-replay", title: "随时可以重看", text: "点“重看使用教程”可以再走一遍。教程只介绍入口，不会替你填写、提交或同意任何用途。" },
];
const TAB_COUNT = 4;
// 常用入口与页尾链接是页面配置（Figma 643:553、643:607），模板只循环渲染。
const QUICK_ACTIONS = [
  { key: "diary", icon: "diary", badge: "warm", title: "写日记", subtitle: "得到支持性反馈" },
  { key: "assessment", icon: "check", badge: "soft", title: "测一测", subtitle: "了解此刻状态" },
  { key: "weekly", icon: "calendar", badge: "soft", title: "本周复盘", subtitle: "看看这一周" },
];

function heroLayout() {
  const nav = navMetrics();
  return {
    offset: Math.max(0, Math.round(nav.offset)),
    greetingTop: Math.round(nav.navBottom + 12),
    bellTop: Math.round(nav.capsuleCenter - 18),
  };
}

function thermometerCountText(loginRequired, ready, count) {
  if (loginRequired) return "登录后记录";
  if (!ready) return "记录次数待更新";
  return `今天已记 ${count} 次`;
}
const PROTECTION_URL = "/pages/settings-detail/index?type=protection";

function trackJourneyEvent(eventName, journey, status, extra = {}) {
  if (!journey || journey.type === "login_required") return;
  const clientEventId = [eventName, journey.type || "unknown", journey.sourceId || "none", formatLocalDate(new Date())].join(":");
  api.trackProductEvent(eventName, {
    action: journey.type,
    stage: journey.type === "read_feedback" || journey.type === "read_message" ? "message" : "journey",
    status,
    source: "today_journey",
    ...extra,
  }, clientEventId).catch(() => {});
}

function formatLocalDate(date) {
  const year = date.getFullYear();
  const month = `${date.getMonth() + 1}`.padStart(2, "0");
  const day = `${date.getDate()}`.padStart(2, "0");
  return `${year}-${month}-${day}`;
}

const JOURNEY_STATE_LABELS = {
  ready: "可以继续",
  paused: "已暂停",
  completed: "今日完成",
  not_due: "按节奏进行",
};

function formatTodayJourney(payload) {
  const action = payload && payload.primary_action ? payload.primary_action : null;
  if (!action) {
    return null;
  }
  const state = payload.state || "ready";
  return {
    state,
    stateLabel: JOURNEY_STATE_LABELS[state] || "可以继续",
    type: action.type || "continue",
    title: action.title || "继续今天的一小步",
    description: action.description || "选择一个现在容易完成的小动作。",
    buttonLabel: action.button_label || "继续",
    url: action.url || "",
    sourceType: action.source_type || "",
    sourceId: action.source_id || "",
    estimatedMinutes: action.estimated_minutes || null,
    metaText: action.estimated_minutes ? `约 ${action.estimated_minutes} 分钟` : "按自己的节奏",
    actionAriaLabel: `${action.button_label || "继续"}：${action.title || "今天的一小步"}`,
    boundaryNotice: payload.boundary_notice || "这只是一个可选建议，可按自己的节奏决定是否继续。",
  };
}

function hasDraftContent(stored) {
  if (!stored) return false;
  if (typeof stored === "string") return !!stored.trim();
  if (typeof stored !== "object") return false;
  if (String(stored.draftText || "").trim()) return true;
  if (String(stored.narration || "").trim() || (Array.isArray(stored.strokes) && stored.strokes.length)) return true;
  if (Object.values(stored.answers || {}).some(value => String(value || "").trim())) return true;
  return Object.values(stored.reflectionAnswers || {}).some((value) => String(value || "").trim());
}

function findLocalDraftAction() {
  const ownerId = String((wx.getStorageSync("auth_user") || {}).id || "");
  if (!ownerId) return null;
  const ownerSuffix = `:user:${encodeURIComponent(ownerId)}`;
  let keys = [];
  try {
    const storageInfo = wx.getStorageInfoSync();
    keys = Array.isArray(storageInfo.keys) ? storageInfo.keys.filter(key => key.endsWith(ownerSuffix)) : [];
  } catch (error) {
    return null;
  }

  for (const key of keys) {
    if (!key.startsWith("relationship_task_draft:")) continue;
    const stored = wx.getStorageSync(key);
    if (!hasDraftContent(stored)) continue;
    const [, enrollmentId, type] = key.split(":");
    if (!enrollmentId || !type) continue;
    return {
      state: "ready",
      primary_action: {
        type: "continue_relationship_draft",
        title: "继续未完成的关系探索记录",
        description: "本机还有一份未提交的草稿，可以从上次停下的位置继续。",
        button_label: "继续填写",
        url: `/pages/relationship-task/index?enrollment_id=${encodeURIComponent(enrollmentId)}&type=${encodeURIComponent(type)}`,
        source_type: "local_draft",
        source_id: key,
        estimated_minutes: 3,
      },
      boundary_notice: "草稿只保存在本机，提交前不会发送其中的文字。",
    };
  }

  for (const key of keys) {
    if (!key.startsWith("safehome:programDraft:")) continue;
    const stored = wx.getStorageSync(key);
    if (!hasDraftContent(stored)) continue;
    const parts = key.split(":");
    const programId = parts[2];
    const sessionNo = parts[3];
    if (!programId || !sessionNo) continue;
    return {
      state: "ready",
      primary_action: {
        type: "continue_program_draft",
        title: "继续未完成的项目记录",
        description: "本机还有一份未提交的项目草稿，可以接着填写。",
        button_label: "继续填写",
        url: `/pages/program-detail/index?id=${encodeURIComponent(programId)}&session=${encodeURIComponent(sessionNo)}`,
        source_type: "local_draft",
        source_id: key,
        estimated_minutes: 3,
      },
      boundary_notice: "草稿只保存在本机，提交前不会发送其中的文字。",
    };
  }
  return null;
}

Page({
  data: {
    ...buildGreeting(new Date()),
    hero: { offset: 0, greetingTop: 100, bellTop: 48 },
    quickActions: QUICK_ACTIONS,
    specialtyHallItems: SPECIALTY_HALL_ITEMS,
    toolboxEntries: TOOLBOX_ENTRIES,
    toolboxExpanded: false,
    quickChooserOpen: false,
    usageMapBannerVisible: false,
    homeLoginRequired: false,
    privacyNoticeVisible: true,
    tourVisible: false,
    tourIndex: 0,
    tourTotal: 0,
    tourRect: null,
    tourStep: {},
    tourPosition: { top: 80 },
    todayRecordCount: 0,
    todayRecordCountReady: false,
    thermometerRecordCount: 0,
    thermometerRecordReady: false,
    thermometerLatest: 0,
    thermometerCountText: "记录次数待更新",
    unreadMessageCount: 0,
    homeOverviewError: "",
    latestRecord: null,
    latestRecordReady: false,
    latestRecordError: "",
    todayJourney: null,
    todayJourneyLoading: true,
    todayJourneyError: "",
    // B1 急救卡浮层（docs/11_商业化开发/开发框架.md 第 3 节）
    quickCard: { show: false, group: "heat", cards: [], loadError: false, loggedIn: false, saveMessage: "" },
    pendingQuickSyncCount: 0,
  },

  onLoad() {
    this.setData({ hero: heroLayout() });
  },

  async hasSilentCheckinConsent() {
    if (!hasLocalNotice()) return false;
    if (typeof wx.getPrivacySetting === "function") {
      const needAuth = await new Promise((resolve) => {
        wx.getPrivacySetting({
          success: (res) => resolve(Boolean(res && res.needAuthorization)),
          fail: () => resolve(true),
        });
      });
      if (needAuth) return false;
    }
    const payload = await api.listConsentRecords().catch(() => null);
    const items = (payload && Array.isArray(payload.items)) ? payload.items : [];
    if (!items.length) return false;
    const current = latestConsent(items, "service_data");
    const withdrawal = Math.max(0, ...items
      .filter((item) => item.consent_type === "service_data" && !consentAgreed(item))
      .map((item) => Number(item.event_version || 0)));
    const matching = items.find((item) => item.consent_type === "service_data"
      && consentAgreed(item)
      && item.consent_version === SERVICE_CONSENT_VERSION
      && item.purpose === "practice_checkin"
      && Number(item.event_version || 0) > withdrawal);
    return Boolean(consentAgreed(current) && matching);
  },

  onShow() {
    this._homeHidden = false;
    this.setData(buildGreeting(new Date()));
    if (!this._homeSession || !isCurrentAuthSession(this._homeSession)) {
      this.setData({
        todayRecordCount: 0, todayRecordCountReady: false,
        thermometerRecordCount: 0, thermometerRecordReady: false, thermometerLatest: 0,
        thermometerCountText: thermometerCountText(false, false, 0), unreadMessageCount: 0,
        homeOverviewError: "", latestRecord: null, latestRecordReady: false, latestRecordError: "",
        todayJourney: null, todayJourneyLoading: false, todayJourneyError: "",
      });
    }
    this._homeSession = captureAuthSession();
    const privacyNoticeVisible = wx.getStorageSync(PRIVACY_NOTICE_KEY) !== PRIVACY_NOTICE_VERSION;
    const usageMapBannerVisible = !privacyNoticeVisible && wx.getStorageSync(USAGE_MAP_STORAGE_KEY) !== USAGE_MAP_VERSION;
    const pendingCount = isLoggedIn() ? quickCardStore.listPending().length : 0;
    this.setData({ privacyNoticeVisible, usageMapBannerVisible, pendingQuickSyncCount: pendingCount });
    this.refreshHomeData();
    // 没登录时做过的急救卡记录，先静默确认用户已有打卡知情同意再补传；未同意时改由用户主动点击按钮同步，避免 onShow 弹窗死循环。
    if (isLoggedIn()) {
      quickCardStore.uploadPendingEvents(api).catch(() => {});
      if (pendingCount > 0) {
        this.hasSilentCheckinConsent()
          .then((ok) => {
            if (!ok || this._homeHidden || this._homeDisposed) return;
            return quickCardStore.uploadPending(api).then(() => {
              if (!this._homeHidden && !this._homeDisposed) {
                this.setData({ pendingQuickSyncCount: quickCardStore.listPending().length });
              }
            });
          })
          .catch(() => {});
      }
    }
    if (!privacyNoticeVisible && !this.data.tourVisible && wx.getStorageSync(HOME_TOUR_KEY) !== HOME_TOUR_VERSION) this.startGuide();
  },

  onHide() {
    this._homeHidden = true;
    // Leaving mid-tour closes it without marking it seen, so it resumes next time.
    if (this.data.tourVisible) { this.setData({ tourVisible: false }); if (wx.showTabBar) wx.showTabBar({ animation: false }); }
  },
  onUnload() { this._homeDisposed = true; },

  // 急救卡：第一次点击打开浮层，第二次点分数就开始。没登录也能做，记录先存在手机上。
  openQuickCard(event) {
    const group = (event && event.detail && event.detail.group) || "heat";
    this.setData({
      quickChooserOpen: false,
      quickCard: { show: true, group, cards: [], loadError: false, loggedIn: isLoggedIn(), saveMessage: "" },
    });
    loadQuickCards(api, group, (cards, meta = {}) => {
      if (this.data.quickCard.show && this.data.quickCard.group === group) {
        this.setData({
          "quickCard.cards": cards,
          "quickCard.loadError": Boolean(meta.failed) && !cards.length,
        });
      }
    });
  },

  retryQuickCard() {
    const group = (this.data.quickCard && this.data.quickCard.group) || "heat";
    this.setData({ "quickCard.loadError": false });
    loadQuickCards(api, group, (cards, meta = {}) => {
      if (this.data.quickCard.show && this.data.quickCard.group === group) {
        this.setData({
          "quickCard.cards": cards,
          "quickCard.loadError": Boolean(meta.failed) && !cards.length,
        });
      }
    });
  },

  syncPendingQuickCards() {
    if (!isLoggedIn() || this._syncingQuickPending) return;
    this._syncingQuickPending = true;
    quickCardStore.uploadPending(api)
      .then((uploaded) => {
        const remaining = quickCardStore.listPending().length;
        this.setData({ pendingQuickSyncCount: remaining });
        if (uploaded > 0 && remaining === 0) {
          wx.showToast({ title: "已同步未保存记录", icon: "success" });
        }
      })
      .catch((error) => {
        const msg = (error && (error.code === "consent_declined" || error.code === "consent_required"))
          ? "尚未同意数据处理说明，暂未同步"
          : ((error && error.message) || "暂时没能同步，请稍后再试");
        wx.showToast({ title: msg, icon: "none" });
      })
      .finally(() => {
        this._syncingQuickPending = false;
      });
  },

  closeQuickCard() {
    if (this.data.quickCard.show) this.setData({ "quickCard.show": false });
  },

  onQuickCardStarted(event) {
    const detail = event.detail || {};
    const metadata = { quick_group: detail.group || "heat" };
    const clientEventId = `quick_card_started:${detail.card_id || "card"}:${Date.now()}:${Math.random().toString(36).slice(2, 8)}`;
    if (!isLoggedIn()) {
      quickCardStore.addPendingEvent({
        event_name: "quick_card_started",
        metadata,
        client_event_id: clientEventId,
      });
      return;
    }
    api.trackProductEvent("quick_card_started", metadata, clientEventId).catch(() => {
      quickCardStore.addPendingEvent({
        event_name: "quick_card_started",
        metadata,
        client_event_id: clientEventId,
      });
    });
  },

  onQuickCardCompleted(event) {
    const detail = event.detail || {};
    const metadata = { quick_group: detail.group || "heat" };
    const clientEventId = `quick_card_completed:${detail.card_id || "card"}:${Date.now()}:${Math.random().toString(36).slice(2, 8)}`;
    const record = {
      card_id: detail.card_id,
      completed: true,
      emotion_before: detail.emotion_before,
      emotion_after: detail.emotion_after,
      client_submission_id: `quick:${Date.now()}:${Math.random().toString(36).slice(2, 8)}`,
    };
    if (!isLoggedIn()) {
      quickCardStore.addPending(record);
      quickCardStore.addPendingEvent({
        event_name: "quick_card_completed",
        metadata,
        client_event_id: clientEventId,
      });
      this.setData({ "quickCard.saveMessage": "这次记录先存在手机上，登录后会自动保存。" });
      return;
    }
    api.trackProductEvent("quick_card_completed", metadata, clientEventId).catch(() => {
      quickCardStore.addPendingEvent({
        event_name: "quick_card_completed",
        metadata,
        client_event_id: clientEventId,
      });
    });
    api.createCheckin(record)
      .then(() => this.setData({ "quickCard.saveMessage": "已保存到练习记录。" }))
      .catch((error) => {
        if (error && (error.code === "consent_declined" || error.code === "consent_required")) {
          this.setData({ "quickCard.saveMessage": "尚未同意数据处理说明，本次未保存。" });
          return;
        }
        quickCardStore.addPending(record);
        this.setData({
          "quickCard.saveMessage": "网络不太好，这次记录先存在手机上，下次打开会自动补上。",
          pendingQuickSyncCount: quickCardStore.listPending().length,
        });
      });
  },

  loginForQuickCard() {
    this.setData({ "quickCard.show": false });
    requireLogin({ redirectUrl: "/pages/home/index", message: "登录后保存这次练习" });
  },

  openPrivacyNotice() { wx.navigateTo({ url: "/pages/settings-detail/index?type=privacy" }); },

  acknowledgePrivacyNotice() {
    // Reading this reminder is not agreement to any data purpose.
    wx.setStorageSync(PRIVACY_NOTICE_KEY, PRIVACY_NOTICE_VERSION);
    const usageMapBannerVisible = wx.getStorageSync(USAGE_MAP_STORAGE_KEY) !== USAGE_MAP_VERSION;
    this.setData({ privacyNoticeVisible: false, usageMapBannerVisible });
    if (wx.getStorageSync(HOME_TOUR_KEY) !== HOME_TOUR_VERSION) this.startGuide();
  },

  openUsageMapFromBanner() {
    wx.setStorageSync(USAGE_MAP_STORAGE_KEY, USAGE_MAP_VERSION);
    this.setData({ usageMapBannerVisible: false });
    wx.navigateTo({ url: "/pages/getting-started/index?section=usage-map" });
  },

  dismissUsageMapBanner() {
    wx.setStorageSync(USAGE_MAP_STORAGE_KEY, USAGE_MAP_VERSION);
    this.setData({ usageMapBannerVisible: false });
  },

  startGuide() {
    this.setData({ tourVisible: true });
    this.positionGuide(0);
  },

  positionGuide(index) {
    const step = HOME_TOUR_STEPS[index];
    if (!step) return;
    this.setData({ tourStep: step, tourIndex: index, tourTotal: HOME_TOUR_STEPS.length, tourRect: null, tourPosition: { top: 80 } });
    const current = () => !this._homeHidden && this.data.tourVisible && this.data.tourIndex === index;
    if (step.tabBarIndex !== undefined) {
      // 训练入口在原生底部标签栏：这一步把标签栏露出来，提示框贴底并指向对应标签。
      if (wx.showTabBar) wx.showTabBar({ animation: false });
      const info = wx.getWindowInfo ? wx.getWindowInfo() : wx.getSystemInfoSync();
      const width = info.windowWidth;
      this.setData({
        tourPosition: {
          top: Math.max(16, info.windowHeight - 330),
          arrow: "down",
          arrowLeft: Math.round((width / TAB_COUNT) * (step.tabBarIndex + 0.5) - 24),
        },
      });
      return;
    }
    if (wx.hideTabBar) wx.hideTabBar({ animation: false });
    const measure = () => {
      if (!current() || !wx.createSelectorQuery) return;
      wx.createSelectorQuery().select(step.selector).boundingClientRect((rect) => {
        if (!current()) return;
        const info = wx.getWindowInfo ? wx.getWindowInfo() : wx.getSystemInfoSync();
        const height = info.windowHeight;
        const width = info.windowWidth;
        const valid = rect && rect.height > 0 && rect.top >= 0 && rect.bottom <= height;
        const below = valid && rect.bottom + 310 < height;
        const above = valid && rect.top > 310;
        const top = below ? rect.bottom + 18 : above ? rect.top - 300 : Math.max(16, (height - 300) / 2);
        const arrowLeft = valid ? Math.max(20, Math.min(width - 68, rect.left + rect.width / 2 - 24)) : 20;
        this.setData({ tourRect: valid ? rect : null, tourPosition: { top, arrow: below ? "up" : above ? "down" : "", arrowLeft } });
      }).exec();
    };
    if (wx.pageScrollTo) wx.pageScrollTo({ selector: step.selector, offsetTop: -90, duration: 0, complete: measure });
    else measure();
  },

  nextGuide() {
    if (this.data.tourIndex + 1 >= HOME_TOUR_STEPS.length) this.endGuide();
    else this.positionGuide(this.data.tourIndex + 1);
  },

  previousGuide() {
    if (this.data.tourIndex > 0) this.positionGuide(this.data.tourIndex - 1);
  },

  endGuide() {
    wx.setStorageSync(HOME_TOUR_KEY, HOME_TOUR_VERSION);
    this.setData({ tourVisible: false });
    if (wx.showTabBar) wx.showTabBar({ animation: false });
  },

  showLoginRequired() {
    this._overviewRequestId = (this._overviewRequestId || 0) + 1;
    this._journeyRequestId = (this._journeyRequestId || 0) + 1;
    this.setData({
      homeLoginRequired: true,
      todayRecordCount: 0, todayRecordCountReady: false,
      thermometerRecordCount: 0, thermometerRecordReady: false, thermometerLatest: 0,
      thermometerCountText: thermometerCountText(true, false, 0), unreadMessageCount: 0,
      homeOverviewError: "", latestRecord: null, latestRecordReady: true, latestRecordError: "",
      todayJourney: formatTodayJourney({
        state: "not_due",
        primary_action: {
          type: "login_required",
          title: "登录后查看今天的一小步",
          description: "登录后才能根据你的记录和练习节奏整理下一步。",
          button_label: "去登录",
          url: "/pages/login/index",
          source_type: "auth",
        },
        boundary_notice: "登录前不会读取或上传本机草稿内容。",
      }),
      todayJourneyLoading: false, todayJourneyError: "",
    });
  },

  async refreshHomeData() {
    if (this._homeHidden || this._homeDisposed) return;
    if (!isLoggedIn()) { this.showLoginRequired(); return; }
    this.setData({ homeLoginRequired: false });
    const session = captureAuthSession();
    const requestId = this._overviewRequestId = (this._overviewRequestId || 0) + 1;
    const current = () => {
      if (this._homeHidden || this._homeDisposed || this._overviewRequestId !== requestId) return false;
      if (!isLoggedIn()) { this.showLoginRequired(); return false; }
      return isCurrentAuthSession(session);
    };
    this.loadTodayJourney();
    try {
      const todayKey = formatLocalDate(new Date());
      const [todayResult, latestResult, stats, thermometerDay] = await Promise.all([
        api.listDiaries({ date: todayKey, limit: 100 }).catch((error) => ({ __error: error })),
        api.listDiaries({ limit: 1 }).catch((error) => ({ items: [], __error: error })),
        api.getProfileStats().catch((error) => ({ __error: error })),
        api.getEmotionThermometerDay({ date: todayKey }).catch((error) => ({ __error: error })),
      ]);
      if (!current()) return;
      const todayError = todayResult && todayResult.__error ? todayResult.__error : null;
      const statsError = stats && stats.__error ? stats.__error : null;
      const thermometerError = thermometerDay && thermometerDay.__error ? thermometerDay.__error : null;
      const overviewErrors = [todayError, statsError, thermometerError].filter(Boolean);
      const todayItems = !todayError && todayResult && Array.isArray(todayResult.items) ? todayResult.items : [];
      const latestItems = latestResult && Array.isArray(latestResult.items) ? latestResult.items : [];
      const latestError = latestResult && latestResult.__error ? latestResult.__error : null;
      const thermometerRecordCount = !thermometerError && thermometerDay && thermometerDay.summary ? thermometerDay.summary.count || 0 : 0;
      const thermometerItems = !thermometerError && thermometerDay && Array.isArray(thermometerDay.items) ? thermometerDay.items : [];
      const lastReading = thermometerItems.length ? Number(thermometerItems[thermometerItems.length - 1].intensity_level) || 0 : 0;
      const latest = latestItems[0] || null;
      this.setData({
        todayRecordCount: todayItems.length,
        todayRecordCountReady: !todayError,
        thermometerRecordCount,
        thermometerRecordReady: !thermometerError,
        thermometerLatest: Math.max(0, Math.min(10, lastReading)),
        thermometerCountText: thermometerCountText(false, !thermometerError, thermometerRecordCount),
        unreadMessageCount: !statsError && stats ? stats.unread_message_count || 0 : 0,
        homeOverviewError: overviewErrors.length ? "首页摘要暂时没有加载成功，请重新加载。" : "",
        latestRecordReady: !latestError,
        latestRecordError: latestError ? latestError.message || "暂时无法读取最近记录。" : "",
        latestRecord: latest
          ? {
              mood: latest.parent_emotion || "一次记录",
              time: (latest.event_time || latest.created_at || "").slice(0, 16).replace("T", " "),
              trigger: latest.scene || latest.event_description || "亲子互动",
              status: "查看记录",
            }
          : null,
      });
    } catch (error) {
      if (!current()) return;
      this.setData({
        todayRecordCount: 0,
        todayRecordCountReady: false,
        thermometerRecordCount: 0,
        thermometerRecordReady: false,
        thermometerLatest: 0,
        thermometerCountText: thermometerCountText(false, false, 0),
        homeOverviewError: "首页摘要暂时没有加载成功，请重新加载。",
        latestRecord: null,
        latestRecordReady: false,
        latestRecordError: "联网后可以查看最近记录。",
      });
    }
  },

  startGoalSetting() { wx.navigateTo({ url: "/pages/goal-setting/index" }); },
  startDiary() { wx.navigateTo({ url: "/pages/diary-form/index" }); },
  openDiaryHistory() { wx.navigateTo({ url: "/pages/diary-history/index" }); },
  openThermometer() { wx.navigateTo({ url: "/pages/thermometer/index" }); },
  pickThermometer(event) {
    const value = Number(event.detail && event.detail.value);
    const intensity = value >= 1 && value <= 10 ? Math.round(value) : 0;
    // 只带入初始强度；温度计页确认“记录一次”后才保存。
    wx.navigateTo({ url: intensity ? `/pages/thermometer/index?intensity=${intensity}` : "/pages/thermometer/index" });
  },
  openLogin() { wx.navigateTo({ url: "/pages/login/index" }); },
  openEmergencyGuide() { wx.navigateTo({ url: "/pages/emergency-guide/index" }); },
  openWeeklyReport() { wx.navigateTo({ url: "/pages/weekly-report/index" }); },
  retryHomeData() { this.refreshHomeData(); },

  async loadTodayJourney() {
    if (this._homeHidden || this._homeDisposed) return;
    if (!isLoggedIn()) { this.showLoginRequired(); return; }
    this.setData({ homeLoginRequired: false });
    const session = captureAuthSession();
    const requestId = this._journeyRequestId = (this._journeyRequestId || 0) + 1;
    const current = () => {
      if (this._homeHidden || this._homeDisposed || this._journeyRequestId !== requestId) return false;
      if (!isLoggedIn()) { this.showLoginRequired(); return false; }
      return isCurrentAuthSession(session);
    };
    this.setData({ todayJourneyLoading: true, todayJourneyError: "" });
    try {
      const payload = await api.getTodayJourney();
      if (!current()) return;
      const protectedTypes = new Set(["read_feedback", "read_message", "training_paused", "training_stage_completed", "today_completed"]);
      const localDraft = findLocalDraftAction();
      const serverType = payload && payload.primary_action ? payload.primary_action.type : "";
      const selectedPayload = localDraft && !protectedTypes.has(serverType) ? localDraft : payload;
      const todayJourney = formatTodayJourney(selectedPayload);
      this.setData({ todayJourney, todayJourneyLoading: false, todayJourneyError: "" });
      trackJourneyEvent("journey_action_impression", todayJourney, "shown");
    } catch (error) {
      if (!current()) return;
      if (error && error.code === "auth_required") {
        this.showLoginRequired();
        return;
      }
      if (error && ["age_verification_required", "guardian_link_required", "guardian_consent_required", "child_assent_required", "blocked_withdrawn_or_refused"].includes(error.code)) {
        this.setData({
          todayJourney: formatTodayJourney({
            state: "ready",
            primary_action: {
              type: "participant_safeguard",
              title: "先完成参与者保护设置",
              description: "完成年龄确认和必要的监护人/本人确认后，再继续受保护功能。",
              button_label: "去完成",
              url: PROTECTION_URL,
              source_type: "minor_safeguards",
              estimated_minutes: 2,
            },
            boundary_notice: "年龄信息只用于未成年人保护，不用于诊断或能力判断。",
          }),
          todayJourneyLoading: false,
          todayJourneyError: "",
        });
        return;
      }
      this.setData({ todayJourney: null, todayJourneyLoading: false, todayJourneyError: error && error.message ? error.message : "暂时没能整理今天的一小步。" });
    }
  },

  retryTodayJourney() {
    const journey = this.data.todayJourney;
    if (journey) trackJourneyEvent("journey_action_recovery", journey, "recovered", { recovery_mode: "manual_retry" });
    this.loadTodayJourney();
  },

  openTodayAction() {
    if (this.data.todayJourneyError) { this.retryTodayJourney(); return; }
    const url = this.data.todayJourney ? this.data.todayJourney.url : "";
    if (!url) return;
    trackJourneyEvent("journey_action_clicked", this.data.todayJourney, "clicked");
    if (url.startsWith("/pages/training/index")) { wx.switchTab({ url: "/pages/training/index" }); return; }
    wx.navigateTo({ url });
  },

  openAssessment() { wx.navigateTo({ url: "/pages/assessment/index" }); },
  openPerfectionismTopic() { wx.navigateTo({ url: "/pages/hot-topics/index?tab=topic" }); },
  openQuickChooser() {
    this.setData({ quickChooserOpen: !this.data.quickChooserOpen });
  },
  closeQuickChooser() {
    if (this.data.quickChooserOpen) this.setData({ quickChooserOpen: false });
  },
  openUsageMap() { wx.navigateTo({ url: "/pages/getting-started/index?section=usage-map" }); },
  openSpecialtyHall() { wx.navigateTo({ url: "/pages/program-list/index" }); },
  openSpecialtyItem(event) {
    const url = event && event.currentTarget && event.currentTarget.dataset && event.currentTarget.dataset.url;
    if (url) wx.navigateTo({ url });
  },
  toggleToolbox() {
    this.setData({ toolboxExpanded: !this.data.toolboxExpanded });
  },
  openToolboxEntry(event) {
    const dataset = (event && event.currentTarget && event.currentTarget.dataset) || {};
    const url = dataset.url || "";
    if (!url) return;
    if (dataset.tab === "1") {
      wx.switchTab({ url });
      return;
    }
    wx.navigateTo({ url });
  },
  openMessages() { wx.navigateTo({ url: "/pages/messages/index" }); },
  openIntegrationTest() { wx.navigateTo({ url: "/pages/integration-test/index" }); },
  openGettingStarted() { wx.navigateTo({ url: "/pages/getting-started/index" }); },

  openCoreEntry(event) {
    const key = (event.detail && event.detail.key) || event.currentTarget.dataset.key;
    if (key === "diary") { this.startDiary(); return; }
    if (key === "training") { wx.switchTab({ url: "/pages/training/index" }); return; }
    if (key === "feedback") {
      wx.showToast({ title: "请先记录一次事件", icon: "none" });
      wx.navigateTo({ url: "/pages/diary-form/index" });
      return;
    }
    if (key === "supervision") { wx.navigateTo({ url: "/pages/supervision/index" }); return; }
    if (key === "weekly") { this.openWeeklyReport(); return; }
    if (key === "assessment") wx.navigateTo({ url: "/pages/assessment/index" });
  },

});
