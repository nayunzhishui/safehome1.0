const { createSafeHomeApi } = require("../../../../services/api");
const { requireLogin } = require("../../../../utils/authGuard");
const { buildEmotionInsightsView } = require("../../../../utils/emotion-insights-view");

const api = createSafeHomeApi();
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
    if (!requireLogin({ redirectUrl: "/subpackages/tools/pages/growth-dashboard/index" })) return;
    const activeSection = SECTION_KEYS.includes(options.section) ? options.section : "activity";
    this.setData({ activeSection });
    this.loadGrowth();
  },

  async loadGrowth() {
    this.setData({ loading: true, errorMessage: "" });
    try {
      const [growth, baseline] = await Promise.all([
        api.getGrowthOverview(),
        api.getPersonalBaseline().catch(() => null),
      ]);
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
    wx.navigateTo({ url: "/pages/diary-form/index" });
  },

  onEmotionInsightsAction() {
    const insights = this.data.emotionInsights;
    if (insights && insights.availability === "withheld") {
      wx.navigateTo({ url: "/pages/emergency-resources/index" });
      return;
    }
    this.startDiary();
  },

  openTraining() {
    wx.switchTab({ url: "/pages/training/index" });
  },

  openAssessment() {
    wx.navigateTo({ url: "/pages/assessment/index" });
  },

  openMessages() {
    wx.navigateTo({ url: "/subpackages/tools/pages/messages/index" });
  },
});
