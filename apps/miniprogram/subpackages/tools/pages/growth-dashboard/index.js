const { createSafeHomeApi } = require("../../../../services/api");
const { isLoggedIn, requireLogin, captureAuthSession, isCurrentAuthSession } = require("../../../../utils/authGuard");
const { buildEmotionInsightsView } = require("../../../../utils/emotion-insights-view");
const { buildTrendPoints, drawThermometerRibbon } = require("../../../../utils/thermometer-curve");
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
  return [item.dateText, label].filter(Boolean).join("｜");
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

function decorateAssessmentGroups(groups = []) {
  return groups.map((group) => {
    const ascItems = (group.items || []).slice().sort((a, b) => String(a.created_at || "").localeCompare(String(b.created_at || "")));
    const computed = ascItems.map((item, idx) => {
      const hasValue = item.value !== null && item.value !== undefined && item.value !== "";
      const currVal = hasValue ? Number(item.value) : NaN;
      const prev = idx > 0 ? ascItems[idx - 1] : null;
      const prevVal = prev && prev.value !== null && prev.value !== undefined && prev.value !== "" ? Number(prev.value) : NaN;
      let deltaText = "";
      let deltaTone = "first";
      if (idx === 0) {
        deltaText = "首次记录";
        deltaTone = "first";
      } else if (Number.isFinite(currVal) && Number.isFinite(prevVal)) {
        const diff = Math.round((currVal - prevVal) * 10) / 10;
        if (Math.abs(diff) < 0.05) {
          deltaText = "与上次持平";
          deltaTone = "flat";
        } else if (diff > 0) {
          deltaText = `↑ +${diff}`;
          deltaTone = "up";
        } else {
          deltaText = `↓ ${diff}`;
          deltaTone = "down";
        }
      }
      return {
        ...item,
        worksheetId: group.worksheet_id || "",
        dateText: formatDate(item.created_at),
        hasValue,
        valueText: hasValue ? String(item.value) : "",
        deltaText,
        deltaTone,
      };
    });
    return {
      ...group,
      items: computed.reverse(),
    };
  });
}

function buildFallbackTrendPoints(thermometer = [], range = "7d") {
  const limit = range === "7d" ? 7 : 30;
  const sliced = thermometer.slice(-limit);
  return buildTrendPoints(range, { items: sliced });
}

Page({
  data: {
    uiThemeClass: getUiThemeClass(),
    isMinimalTheme: getUiTheme() === THEME_MINIMAL,
    loading: true,
    needsLogin: false,
    errorMessage: "",
    growth: null,
    baseline: null,
    activeSection: "activity",
    sectionTabs: buildSectionTabs(),
    activeTrendRange: "7d",
    trendPoints: [],
    selectedPointIndex: -1,
    selectedPoint: null,
    showThermoDetails: false,
    activityTimeline: [],
    thermometer: [],
    emotionInsights: null,
    assessmentGroups: [],
  },

  onLoad(options = {}) {
    this._disposed = false;
    this.syncUiTheme();
    this._readSession = captureAuthSession();
    this._checkinCardMap = {};
    this._timelineIndex = {};
    if (!requireLogin({ redirectUrl: "/subpackages/tools/pages/growth-dashboard/index" })) {
      this.setData({ loading: false, needsLogin: true, growth: null });
      return;
    }
    const activeSection = SECTION_KEYS.includes(options.section) ? options.section : "activity";
    this.setData({ activeSection, needsLogin: false });
    this.loadGrowth();
  },

  onReady() {
    this.drawTrendCanvas();
  },

  onShow() {
    this.syncUiTheme();
    if (!isLoggedIn()) {
      this._readSession = captureAuthSession();
      this.setData({
        loading: false,
        needsLogin: true,
        growth: null,
        baseline: null,
        sectionTabs: buildSectionTabs({}, this.data.activeSection),
        trendPoints: [],
        selectedPointIndex: -1,
        selectedPoint: null,
        showThermoDetails: false,
        activityTimeline: [],
        thermometer: [],
        emotionInsights: null,
        assessmentGroups: [],
        errorMessage: "",
      });
      return;
    }
    if (this.data.needsLogin || (this._readSession && !isCurrentAuthSession(this._readSession))) {
      this._readSession = captureAuthSession();
      this.setData({
        needsLogin: false,
        growth: null,
        baseline: null,
        sectionTabs: buildSectionTabs({}, this.data.activeSection),
        trendPoints: [],
        selectedPointIndex: -1,
        selectedPoint: null,
        showThermoDetails: false,
        activityTimeline: [],
        thermometer: [],
        emotionInsights: null,
        assessmentGroups: [],
        errorMessage: "",
      });
      this.loadGrowth();
    }
  },

  onUnload() {
    this._disposed = true;
    this._growthReqId = (this._growthReqId || 0) + 1;
  },

  syncUiTheme() {
    const uiThemeClass = getUiThemeClass();
    const isMinimalTheme = getUiTheme() === THEME_MINIMAL;
    if (this.data.uiThemeClass !== uiThemeClass || this.data.isMinimalTheme !== isMinimalTheme) {
      this.setData({ uiThemeClass, isMinimalTheme });
    }
  },

  async loadGrowth() {
    if (this._disposed) return;
    const session = captureAuthSession();
    this._readSession = session;
    const reqId = this._growthReqId = (this._growthReqId || 0) + 1;
    const range = this.data.activeTrendRange || "7d";
    this.setData({ loading: true, errorMessage: "" });
    try {
      const [growth, baseline, trendRes, checkinsRes] = await Promise.all([
        api.getGrowthOverview(),
        api.getPersonalBaseline().catch(() => null),
        api.getEmotionThermometerTrend({ range }).catch(() => null),
        api.listCheckins().catch(() => null),
      ]);
      if (this._disposed || reqId !== this._growthReqId || !isCurrentAuthSession(session)) return;
      const checkinCardMap = {};
      const checkinItems = Array.isArray(checkinsRes && checkinsRes.items)
        ? checkinsRes.items
        : Array.isArray(checkinsRes)
          ? checkinsRes
          : [];
      checkinItems.forEach((row) => {
        if (row && row.id && row.card_id) checkinCardMap[String(row.id)] = String(row.card_id);
      });
      this._checkinCardMap = checkinCardMap;

      const sections = growth.sections || {};
      const navigableTypes = new Set(["diary", "checkin", "assessment", "program", "report"]);
      const timeline = (growth.timeline || []).map((item) => {
        const dated = { ...item, dateText: formatDate(item.created_at) };
        const cardId = item.type === "checkin" ? (checkinCardMap[String(item.id)] || "") : "";
        return {
          ...dated,
          kicker: timelineKicker(dated),
          cardId,
          clickable: navigableTypes.has(item.type),
        };
      });
      const activityTimeline = timeline.filter((item) => navigableTypes.has(item.type));
      const timelineIndex = {};
      activityTimeline.forEach((item) => {
        timelineIndex[`${item.type}:${item.id}`] = item;
      });
      this._timelineIndex = timelineIndex;

      const thermometer = (growth.thermometer || []).map((item) => ({
        ...item,
        dateText: formatDate(item.created_at),
        level: Math.max(1, Math.min(10, Math.round(Number(item.intensity_level) || 1))),
        width: `${Math.max(10, Number(item.intensity_level || 0) * 10)}%`,
      }));
      const rawPoints = trendRes ? buildTrendPoints(range, trendRes) : [];
      const trendPoints = rawPoints.length ? rawPoints : buildFallbackTrendPoints(growth.thermometer || [], range);
      const selectedIdx = trendPoints.length ? trendPoints.length - 1 : -1;

      this.setData({
        loading: false,
        growth,
        baseline,
        sectionTabs: buildSectionTabs(sections, this.data.activeSection),
        thermometer,
        trendPoints,
        selectedPointIndex: selectedIdx,
        selectedPoint: selectedIdx >= 0 ? trendPoints[selectedIdx] : null,
        emotionInsights: buildEmotionInsightsView(growth.emotion_insights),
        assessmentGroups: decorateAssessmentGroups(growth.assessment_groups || []),
        activityTimeline,
      }, () => {
        this.drawTrendCanvas();
      });
    } catch (error) {
      if (this._disposed || reqId !== this._growthReqId || !isCurrentAuthSession(session)) return;
      const needsLogin = Boolean(error && (
        error.statusCode === 401
        || error.status === 401
        || error.code === "auth_required"
        || error.code === "unauthorized"
      ));
      this.setData({
        loading: false,
        needsLogin,
        errorMessage: needsLogin ? "" : (error.message || "成长记录暂时无法读取。"),
      });
    }
  },

  goLogin() {
    requireLogin({
      redirectUrl: "/subpackages/tools/pages/growth-dashboard/index",
      message: "请先登录后再查看我的成长档案。",
    });
  },

  async switchTrendRange(event) {
    const range = String((event.currentTarget.dataset && event.currentTarget.dataset.range) || "7d");
    if (range === this.data.activeTrendRange || (range !== "7d" && range !== "30d")) return;
    vibeLight();
    const session = captureAuthSession();
    const reqId = this._trendReqId = (this._trendReqId || 0) + 1;
    this.setData({ activeTrendRange: range });
    try {
      const trendRes = await api.getEmotionThermometerTrend({ range }).catch(() => null);
      if (this._disposed || reqId !== this._trendReqId || !isCurrentAuthSession(session)) return;
      const rawPoints = trendRes ? buildTrendPoints(range, trendRes) : [];
      const fallbackSource = (this.data.growth && this.data.growth.thermometer) || [];
      const trendPoints = rawPoints.length ? rawPoints : buildFallbackTrendPoints(fallbackSource, range);
      const selectedIdx = trendPoints.length ? trendPoints.length - 1 : -1;
      this.setData({
        trendPoints,
        selectedPointIndex: selectedIdx,
        selectedPoint: selectedIdx >= 0 ? trendPoints[selectedIdx] : null,
      }, () => {
        this.drawTrendCanvas();
      });
    } catch (error) {
      // 保留既有展示
    }
  },

  toggleThermoDetails() {
    vibeLight();
    this.setData({ showThermoDetails: !this.data.showThermoDetails });
  },

  drawTrendCanvas() {
    if (this._disposed || this.data.activeSection !== "activity" || !this.data.trendPoints.length || !wx.createSelectorQuery) {
      return;
    }
    wx.createSelectorQuery()
      .in(this)
      .select("#growthTrendCanvas")
      .fields({ node: true, size: true, rect: true })
      .exec((res) => {
        const entry = res && res[0];
        if (this._disposed || !entry || !entry.node) return;
        try {
          const width = entry.width || 300;
          const height = entry.height || 148;
          const info = wx.getWindowInfo ? wx.getWindowInfo() : wx.getSystemInfoSync();
          const dpr = Number(info && info.pixelRatio) > 0 ? Number(info.pixelRatio) : 2;
          entry.node.width = Math.round(width * dpr);
          entry.node.height = Math.round(height * dpr);
          const ctx = entry.node.getContext("2d");
          if (!ctx) return;
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
          this._canvasRect = { left: entry.left || 0, width, height };
          this._pointCoords = drawThermometerRibbon(ctx, width, height, this.data.trendPoints, this.data.selectedPointIndex);
        } catch (error) {
          // 忽略低版本画布初始化异常
        }
      });
  },

  onTrendCanvasTap(event) {
    const coords = this._pointCoords || [];
    if (!coords.length) return;
    const detail = event && event.detail ? event.detail : {};
    const left = (this._canvasRect && this._canvasRect.left) || 0;
    const tapX = Number(detail.x) - left;
    if (!Number.isFinite(tapX)) return;
    let nearest = coords[0];
    let minDist = Math.abs(coords[0].x - tapX);
    for (let i = 1; i < coords.length; i += 1) {
      const dist = Math.abs(coords[i].x - tapX);
      if (dist < minDist) {
        minDist = dist;
        nearest = coords[i];
      }
    }
    if (!nearest) return;
    vibeLight();
    this.setData({
      selectedPointIndex: nearest.index,
      selectedPoint: nearest.point,
    }, () => {
      this.drawTrendCanvas();
    });
  },

  selectSection(event) {
    const activeSection = (event.detail && event.detail.key) || (event.currentTarget.dataset && event.currentTarget.dataset.key);
    if (!SECTION_KEYS.includes(activeSection) || activeSection === this.data.activeSection) return;
    vibeLight();
    this.setData({
      activeSection,
      sectionTabs: this.data.sectionTabs.map((item) => ({ ...item, active: item.key === activeSection })),
    }, () => {
      if (activeSection === "activity") this.drawTrendCanvas();
    });
  },

  onTimelineSelect(event) {
    const dataset = (event.currentTarget && event.currentTarget.dataset) || {};
    const type = String(dataset.type || "");
    const id = String(dataset.id || "");
    const cardId = String(dataset.cardId || "");
    if (!type) return;
    if (type === "diary" && id) {
      navigateSafe(`/pages/feedback-result/index?diary_id=${encodeURIComponent(id)}`);
      return;
    }
    if (type === "checkin") {
      if (cardId) {
        navigateSafe(`/pages/task-detail/index?card_id=${encodeURIComponent(cardId)}`);
      } else {
        navigateSafe("/subpackages/tools/pages/training-history/index");
      }
      return;
    }
    if (type === "assessment" && id) {
      navigateSafe(`/pages/assessment-result/index?id=${encodeURIComponent(id)}`);
      return;
    }
    if (type === "program") {
      navigateSafe("/subpackages/tools/pages/program-list/index");
      return;
    }
    if (type === "report") {
      navigateSafe("/pages/weekly-report/index");
    }
  },

  openAssessmentDetail(event) {
    const dataset = (event.currentTarget && event.currentTarget.dataset) || {};
    const id = String(dataset.id || "");
    const worksheetId = String(dataset.worksheetId || "");
    if (!id) return;
    navigateSafe(`/pages/assessment-result/index?id=${encodeURIComponent(id)}&worksheet_id=${encodeURIComponent(worksheetId)}`);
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

  openGoalSetting() {
    navigateSafe("/subpackages/tools/pages/goal-setting/index");
  },

  openMessages() {
    navigateSafe("/subpackages/tools/pages/messages/index");
  },
});

function vibeLight() {
  vibrateLight();
}
