const { createSafeHomeApi } = require("../../../../services/api");
const { requireLogin, captureAuthSession, isCurrentAuthSession } = require("../../../../utils/authGuard");
const { buildEmotionInsightsView } = require("../../../../utils/emotion-insights-view");

const api = createSafeHomeApi();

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
              wx.showToast({ title: "请直接联系身边可信赖的人或拨打官方热线", icon: "none" });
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
const SECTION_KEYS = ["activity", "assessments"];
const SECTION_META = {
  activity: { label: "记录与练习", hint: "我做过什么" },
  assessments: { label: "测评变化", hint: "同量尺再比较" },
};

// “10月10日”；读不到日期时保留原文前 10 位。
function formatDate(value) {
  const text = value ? String(value) : "";
  const matched = text.match(/^(\d{4})-(\d{2})-(\d{2})/);
  return matched ? `${Number(matched[2])}月${Number(matched[3])}日` : text.slice(0, 10);
}

function timelineKicker(item) {
  const label = item.type_label || item.typeLabel || "";
  return [item.dateText, label].filter(Boolean).join(" · ");
}

function sectionCount(key, section = {}) {
  if (key === "activity") return Number(section.record_count || 0) + Number(section.practice_count || 0);
  if (key === "assessments") return Number(section.group_count || 0);
  return Number(section.count || 0);
}

function buildSectionTabs(sections = {}, activeSection = "activity") {
  return SECTION_KEYS.map((key) => ({
    key,
    ...SECTION_META[key],
    count: sectionCount(key, sections[key]),
    active: key === activeSection,
  }));
}

Page({
  data: {
    loading: true,
    errorMessage: "",
    growth: null,
    baseline: null,
    activeSection: "activity",
    sectionTabs: buildSectionTabs(),
    activityTimeline: [],
    thermometer: [],
    emotionInsights: null,
    assessmentGroups: [],
  },

  onLoad(options = {}) {
    this._disposed = false;
    this._readSession = captureAuthSession();
    if (!requireLogin({ redirectUrl: "/subpackages/tools/pages/growth-dashboard/index" })) {
      this.setData({ loading: false });
      return;
    }
    const activeSection = SECTION_KEYS.includes(options.section) ? options.section : "activity";
    this.setData({ activeSection });
    this.loadGrowth();
  },

  onShow() {
    if (this._readSession && !isCurrentAuthSession(this._readSession)) {
      this._readSession = captureAuthSession();
      this.setData({
        growth: null,
        baseline: null,
        sectionTabs: buildSectionTabs({}, this.data.activeSection),
        activityTimeline: [],
        thermometer: [],
        emotionInsights: null,
        assessmentGroups: [],
        errorMessage: "",
      });
      if (!requireLogin({ redirectUrl: "/subpackages/tools/pages/growth-dashboard/index" })) {
        this.setData({ loading: false });
        return;
      }
      this.loadGrowth();
    }
  },

  onUnload() {
    this._disposed = true;
    this._growthReqId = (this._growthReqId || 0) + 1;
  },

  async loadGrowth() {
    if (this._disposed) return;
    const session = captureAuthSession();
    this._readSession = session;
    const reqId = this._growthReqId = (this._growthReqId || 0) + 1;
    this.setData({ loading: true, errorMessage: "" });
    try {
      const [growth, baseline] = await Promise.all([
        api.getGrowthOverview(),
        api.getPersonalBaseline().catch(() => null),
      ]);
      if (this._disposed || reqId !== this._growthReqId || !isCurrentAuthSession(session)) return;
      const sections = growth.sections || {};
      const timeline = (growth.timeline || []).map((item) => {
        const dated = { ...item, dateText: formatDate(item.created_at) };
        return { ...dated, kicker: timelineKicker(dated) };
      });
      const activityTypes = new Set(["diary", "checkin", "program", "report"]);
      this.setData({
        loading: false,
        growth,
        baseline,
        sectionTabs: buildSectionTabs(sections, this.data.activeSection),
        thermometer: (growth.thermometer || []).map((item) => ({
          ...item,
          dateText: formatDate(item.created_at),
          level: Math.max(1, Math.min(10, Math.round(Number(item.intensity_level) || 1))),
          width: `${Math.max(10, Number(item.intensity_level || 0) * 10)}%`,
        })),
        emotionInsights: buildEmotionInsightsView(growth.emotion_insights),
        assessmentGroups: (growth.assessment_groups || []).map((group) => ({
          ...group,
          items: (group.items || []).map((item) => ({
            ...item,
            dateText: formatDate(item.created_at),
            hasValue: item.value !== null && item.value !== undefined && item.value !== "",
          })),
        })),
        activityTimeline: timeline.filter((item) => activityTypes.has(item.type)),
      });
    } catch (error) {
      if (this._disposed || reqId !== this._growthReqId || !isCurrentAuthSession(session)) return;
      this.setData({ loading: false, errorMessage: error.message || "成长记录暂时无法读取。" });
    }
  },

  selectSection(event) {
    const activeSection = event.detail.key || event.currentTarget.dataset.key;
    if (!SECTION_KEYS.includes(activeSection)) return;
    this.setData({
      activeSection,
      sectionTabs: this.data.sectionTabs.map((item) => ({ ...item, active: item.key === activeSection })),
    });
  },

  startDiary() {
    navigateSafe("/pages/diary-form/index");
  },

  onEmotionInsightsAction() {
    const insights = this.data.emotionInsights;
    if (insights && insights.availability === "withheld") {
      navigateSafe("/pages/emergency-resources/index", { fallbackRedirect: true });
      return;
    }
    this.startDiary();
  },

  openTraining() {
    switchTabSafe("/pages/training/index");
  },

  openAssessment() {
    navigateSafe("/pages/assessment/index");
  },

  openMessages() {
    navigateSafe("/subpackages/tools/pages/messages/index");
  },
});
