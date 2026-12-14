const { createSafeHomeApi } = require("../../../../services/api");
const { isLoggedIn, requireLogin, captureAuthSession, isCurrentAuthSession } = require("../../../../utils/authGuard");
const { buildEmotionInsightsView } = require("../../../../utils/emotion-insights-view");
const { buildTrendPoints, drawThermometerRibbon } = require("../../../../utils/thermometer-curve");
const { getUiTheme, getUiThemeClass, THEME_MINIMAL } = require("../../../../utils/uiTheme");
const { drawInkScrollKeepsake, CLOSING_QUOTE } = require("../../utils/inkScrollCanvas");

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

const SECTION_KEYS = ["activity", "assessments", "scroll"];
const SECTION_META = {
  activity: { label: "记录与练习", hint: "我做过什么" },
  assessments: { label: "测评变化", hint: "同量尺再比较" },
  scroll: { label: "手账长卷", hint: "宣纸墨印留痕" },
};

const INK_SCROLL_WINDOWS = [
  { days: 7, label: "近 7 天" },
  { days: 30, label: "近 30 天" },
  { days: 90, label: "近 90 天" },
];

const WORKSHOP_SEAL_GLYPHS = {
  pie: "饼图",
  referee: "调音",
  experiment: "微瑕",
  up: "稳住",
  phrases: "换说",
  rule: "留余",
  bedtime: "收尾",
  compare: "停比",
  handoff: "分工",
  repair: "修复",
};

const DEFAULT_DK09_HOTLINES = [
  { number: "12356", official_name: "全国心理援助热线", note: "情绪困扰与心理支持" },
  { number: "120", official_name: "医疗急救", note: "紧急身体或自伤风险" },
  { number: "110", official_name: "报警求助", note: "人身安全或冲突险情" },
  { number: "12338", official_name: "全国妇联妇女维权公益服务热线", note: "家庭暴力与权益支持" },
];

const HOTLINE_NOTES_MAP = {
  12356: "情绪困扰与心理支持",
  120: "紧急身体或自伤风险",
  110: "人身安全或冲突险情",
  12338: "家庭暴力与权益支持",
};

const DEFAULT_QUIET_MESSAGE = "先放下回顾，给自己一点喘息的时间。需要支持时，可以联系身边信任的人或拨打下面的电话。";

function parseWindowDaysParam(raw) {
  const n = Number(raw);
  return n === 30 || n === 90 ? n : 7;
}

function resolveLifetimeTotal(counters) {
  if (!counters || typeof counters !== "object") return 0;
  const tiers = (Number(counters.l1) || 0) + (Number(counters.l2) || 0) + (Number(counters.l3) || 0);
  const direct = Math.max(Number(counters.count) || 0, Number(counters.practice_count) || 0);
  return Math.max(tiers, direct);
}

function formatMeasuredAvg(obs, emptyCopy) {
  if (!obs || !obs.count) return emptyCopy;
  if (!obs.measured_count || obs.avg === null || obs.avg === undefined || !Number.isFinite(Number(obs.avg))) {
    return "本周期暂未记录分值";
  }
  const avg = Number(obs.avg);
  if (avg === 0) return "均值 0 分（平静）";
  return `均值 ${avg} / 10（已测 ${obs.measured_count} 次）`;
}

function computeLocalQuietSafety(growth, emotionInsights) {
  if (emotionInsights && emotionInsights.availability === "withheld") {
    return true;
  }
  const list = growth && Array.isArray(growth.thermometer) ? growth.thermometer : [];
  if (!list.length) return false;
  const cutoff = Date.now() - 24 * 60 * 60 * 1000;
  let latestTs = -Infinity;
  let latestLevel = -1;
  list.forEach((item) => {
    const ts = Date.parse(String((item && item.created_at) || ""));
    const lv = Number(item && item.intensity_level);
    if (Number.isFinite(ts) && ts >= cutoff && Number.isFinite(lv) && ts >= latestTs) {
      latestTs = ts;
      latestLevel = lv;
    }
  });
  return latestLevel >= 8;
}

function normalizeHotlines(rawList) {
  if (Array.isArray(rawList) && rawList.length) {
    return rawList.map((item) => {
      const num = String((item && item.number) || "").trim();
      return {
        number: num,
        official_name: String((item && item.official_name) || "").trim() || num,
        note: HOTLINE_NOTES_MAP[num] || "",
      };
    }).filter((item) => item.number);
  }
  return DEFAULT_DK09_HOTLINES;
}

function buildInkScrollView(raw, fallbackWindow) {
  if (!raw || typeof raw !== "object") {
    return { quietLocked: false, message: "", hotlines: DEFAULT_DK09_HOTLINES, scroll: null, activeCount: 0 };
  }
  if (raw.quiet_safety_mode === true) {
    return {
      quietLocked: true,
      message: String(raw.message || DEFAULT_QUIET_MESSAGE),
      hotlines: normalizeHotlines(raw.hotlines),
      scroll: null,
      activeCount: 0,
    };
  }
  const windowDays = parseWindowDaysParam(raw.window_days || fallbackWindow);
  const startDate = String(raw.start_date || "").trim();
  const endDate = String(raw.end_date || "").trim();
  const chapters = Array.isArray(raw.chapters) ? raw.chapters : [];
  const findChapter = (key) => chapters.find((ch) => ch && ch.key === key) || null;

  const obsChapter = findChapter("observations");
  const practiceChapter = findChapter("practice");
  const selfCheckChapter = findChapter("self_check_history");
  const assessChapter = findChapter("assessments");

  const rawStamps = Array.isArray(raw.workshop_stamps) ? raw.workshop_stamps : [];
  const workshopStamps = rawStamps.map((stamp) => {
    const key = String((stamp && stamp.workshop_key) || "").trim();
    const count = Number(stamp && stamp.count) || 0;
    const undatedCount = Number(stamp && stamp.undated_count) || 0;
    const lifetimeTotal = resolveLifetimeTotal(stamp && stamp.lifetime_counters);
    const isWindowActive = count > 0;
    const isLifetimeOnly = !isWindowActive && (undatedCount > 0 || lifetimeTotal > 0);
    return {
      workshop_key: key,
      title: String((stamp && stamp.title) || key),
      glyph: WORKSHOP_SEAL_GLYPHS[key] || "工坊",
      count,
      sealLabel: isWindowActive ? `${count}次` : isLifetimeOnly ? "留痕" : "待印",
      statusText: isWindowActive ? `本周期 ${count} 次` : isLifetimeOnly ? "此前留过练习痕迹" : "尚未落印",
      lastDateText: stamp && stamp.last_date ? `最近 ${formatDate(stamp.last_date)}` : "",
      undatedText: undatedCount > 0 ? `另有 ${undatedCount} 条未标日期` : "",
      tone: count >= 3 ? "vermilion" : isWindowActive ? "celadon" : isLifetimeOnly ? "ink" : "idle",
      isWindowActive,
    };
  });
  const activeWorkshopCount = workshopStamps.filter((s) => s.isWindowActive).length;

  const thermoObs = obsChapter && obsChapter.thermometer ? obsChapter.thermometer : { count: 0, measured_count: 0, avg: null };
  const diaryObs = obsChapter && obsChapter.diaries ? obsChapter.diaries : { count: 0, measured_count: 0, avg: null };

  const rawCards = practiceChapter && Array.isArray(practiceChapter.effective_cards) ? practiceChapter.effective_cards : [];
  const effectiveCards = rawCards.map((card, idx) => {
    const measured = Number(card && card.measured_count) || 0;
    const hasDelta = measured > 0 && card && card.avg_cooling_delta !== null && card.avg_cooling_delta !== undefined && Number.isFinite(Number(card.avg_cooling_delta));
    const delta = hasDelta ? Number(card.avg_cooling_delta) : null;
    let coolingText = "未测前后温度";
    let coolingTone = "muted";
    if (delta !== null) {
      if (delta > 0) {
        coolingText = `均降 ${delta} 分（${measured} 次）`;
        coolingTone = "calm";
      } else if (delta === 0) {
        coolingText = `基本持平（${measured} 次）`;
        coolingTone = "muted";
      } else {
        coolingText = `波动 ${Math.abs(delta)} 分（${measured} 次）`;
        coolingTone = "warm";
      }
    }
    return {
      key: `card-${idx}`,
      card_title: String((card && card.card_title) || "情绪练习卡"),
      completedText: `完成 ${Number(card && card.completed_count) || 0} 次${card && card.last_completed_at ? `，最近 ${formatDate(card.last_completed_at)}` : ""}`,
      coolingText,
      coolingTone,
    };
  });

  const anchorsRaw = (practiceChapter && practiceChapter.if_then_anchors) || {};
  const anchors = {
    count: Number(anchorsRaw.count) || 0,
    workedCount: Number(anchorsRaw.worked_count) || 0,
    undatedCount: Number(anchorsRaw.undated_count) || 0,
  };

  const selfCheck = {
    available: Boolean(selfCheckChapter && selfCheckChapter.available),
    historyCount: Number(selfCheckChapter && selfCheckChapter.history_count) || 0,
    undatedCount: Number(selfCheckChapter && selfCheckChapter.undated_count) || 0,
    easedTiles: Array.isArray(selfCheckChapter && selfCheckChapter.eased_tiles)
      ? selfCheckChapter.eased_tiles
      : (Array.isArray(raw.highlights) ? raw.highlights : []),
    newTiles: Array.isArray(selfCheckChapter && selfCheckChapter.new_tiles) ? selfCheckChapter.new_tiles : [],
  };

  const rawComparisons = assessChapter && Array.isArray(assessChapter.comparisons) ? assessChapter.comparisons : [];
  const assessments = rawComparisons.map((row, idx) => {
    const comparable = Boolean(
      row && row.comparable_to_previous === true
      && row.total_delta !== null && row.total_delta !== undefined
      && Number.isFinite(Number(row.total_delta))
    );
    const delta = comparable ? Number(row.total_delta) : null;
    let deltaText = "换版或首次记录，仅作单次参考";
    let deltaTone = "muted";
    if (comparable && delta !== null) {
      if (delta < 0) {
        deltaText = `较上次同版降 ${Math.abs(delta)} 分`;
        deltaTone = "calm";
      } else if (delta > 0) {
        deltaText = `较上次同版升 ${delta} 分`;
        deltaTone = "warm";
      } else {
        deltaText = "与上次同版持平";
        deltaTone = "muted";
      }
    }
    return {
      key: `cmp-${idx}`,
      worksheet_title: String((row && row.worksheet_title) || "支持性测评"),
      dateText: formatDate(row && row.date_iso),
      deltaText,
      deltaTone,
    };
  });

  const summaryRaw = raw.export_card_summary && typeof raw.export_card_summary === "object" ? raw.export_card_summary : null;
  const canExport = Boolean(raw.export_allowed === true && summaryRaw);

  return {
    quietLocked: false,
    message: "",
    hotlines: DEFAULT_DK09_HOTLINES,
    activeCount: activeWorkshopCount,
    scroll: {
      windowDays,
      startDate,
      endDate,
      dateRangeText: startDate && endDate ? `${startDate} 至 ${endDate}` : `近 ${windowDays} 天`,
      activeWorkshopCount,
      workshopStamps,
      observations: {
        thermoCount: Number(thermoObs.count) || 0,
        thermoMeta: formatMeasuredAvg(thermoObs, "本周期暂未记情绪温度，想留痕时随时记一笔"),
        diaryCount: Number(diaryObs.count) || 0,
        diaryMeta: formatMeasuredAvg(diaryObs, "本周期暂未写日记，长卷不展开日记原文"),
      },
      selfCheck,
      effectiveCards,
      anchors,
      assessments,
      canExport,
      closingQuote: CLOSING_QUOTE,
      exportSummary: summaryRaw ? {
        workshopCounts: summaryRaw.workshop_counts || {},
        easedTiles: Array.isArray(summaryRaw.eased_tiles) ? summaryRaw.eased_tiles : [],
        effectiveCardTitles: Array.isArray(summaryRaw.effective_card_titles) ? summaryRaw.effective_card_titles : [],
      } : null,
    },
  };
}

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

function sectionCount(key, section = {}, extra = {}) {
  if (key === "activity") return Number(section.record_count || 0) + Number(section.practice_count || 0);
  if (key === "assessments") return Number(section.group_count || 0);
  if (key === "scroll") return Number(extra.scrollCount || 0);
  return Number(section.count || 0);
}

function buildSectionTabs(sections = {}, activeSection = "activity", extra = {}) {
  return SECTION_KEYS.map((key) => ({
    key,
    ...SECTION_META[key],
    count: sectionCount(key, sections[key], extra),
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
    inkScrollWindow: 7,
    inkScrollWindowOptions: INK_SCROLL_WINDOWS,
    inkScrollLoading: false,
    inkScrollError: "",
    inkScrollEntitlementHint: "",
    inkScroll: null,
    inkScrollActiveCount: 0,
    inkScrollQuietLock: false,
    inkScrollQuietMessage: DEFAULT_QUIET_MESSAGE,
    inkScrollHotlines: DEFAULT_DK09_HOTLINES,
    inkScrollExporting: false,
    inkScrollKeepsakePath: "",
    inkScrollExportHint: "",
    inkScrollAlbumDenied: false,
  },

  onLoad(options = {}) {
    this._disposed = false;
    this.syncUiTheme();
    this._readSession = captureAuthSession();
    this._checkinCardMap = {};
    this._timelineIndex = {};
    this._inkScrollCache = {};
    const activeSection = SECTION_KEYS.includes(options.section) ? options.section : "activity";
    const inkScrollWindow = parseWindowDaysParam(options.window_days);
    if (!requireLogin({ redirectUrl: `/subpackages/tools/pages/growth-dashboard/index?section=${activeSection}` })) {
      this.setData({ loading: false, needsLogin: true, growth: null, activeSection, inkScrollWindow });
      return;
    }
    this.setData({
      activeSection,
      inkScrollWindow,
      needsLogin: false,
      sectionTabs: buildSectionTabs({}, activeSection, { scrollCount: 0 }),
    });
    this.loadGrowth();
    if (activeSection === "scroll") {
      this.loadInkScroll(inkScrollWindow);
    }
  },

  onReady() {
    this.drawTrendCanvas();
  },

  onShow() {
    this.syncUiTheme();
    if (!isLoggedIn()) {
      this._readSession = captureAuthSession();
      this._inkScrollCache = {};
      this.setData({
        loading: false,
        needsLogin: true,
        growth: null,
        baseline: null,
        sectionTabs: buildSectionTabs({}, this.data.activeSection, { scrollCount: 0 }),
        trendPoints: [],
        selectedPointIndex: -1,
        selectedPoint: null,
        showThermoDetails: false,
        activityTimeline: [],
        thermometer: [],
        emotionInsights: null,
        assessmentGroups: [],
        errorMessage: "",
        inkScrollLoading: false,
        inkScrollError: "",
        inkScrollEntitlementHint: "",
        inkScroll: null,
        inkScrollActiveCount: 0,
        inkScrollQuietLock: false,
        inkScrollQuietMessage: DEFAULT_QUIET_MESSAGE,
        inkScrollHotlines: DEFAULT_DK09_HOTLINES,
        inkScrollKeepsakePath: "",
        inkScrollExportHint: "",
        inkScrollAlbumDenied: false,
      });
      return;
    }
    if (this.data.needsLogin || (this._readSession && !isCurrentAuthSession(this._readSession))) {
      this._readSession = captureAuthSession();
      this._inkScrollCache = {};
      this.setData({
        needsLogin: false,
        growth: null,
        baseline: null,
        sectionTabs: buildSectionTabs({}, this.data.activeSection, { scrollCount: 0 }),
        trendPoints: [],
        selectedPointIndex: -1,
        selectedPoint: null,
        showThermoDetails: false,
        activityTimeline: [],
        thermometer: [],
        emotionInsights: null,
        assessmentGroups: [],
        errorMessage: "",
        inkScrollLoading: false,
        inkScrollError: "",
        inkScrollEntitlementHint: "",
        inkScroll: null,
        inkScrollActiveCount: 0,
        inkScrollQuietLock: false,
        inkScrollQuietMessage: DEFAULT_QUIET_MESSAGE,
        inkScrollHotlines: DEFAULT_DK09_HOTLINES,
        inkScrollKeepsakePath: "",
        inkScrollExportHint: "",
        inkScrollAlbumDenied: false,
      });
      this.loadGrowth();
      if (this.data.activeSection === "scroll") {
        this.loadInkScroll(this.data.inkScrollWindow, { force: true });
      }
    }
  },

  onUnload() {
    this._disposed = true;
    this._growthReqId = (this._growthReqId || 0) + 1;
    this._inkScrollReqId = (this._inkScrollReqId || 0) + 1;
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

      const emotionInsights = buildEmotionInsightsView(growth.emotion_insights);
      const localQuietLock = computeLocalQuietSafety(growth, emotionInsights);

      this.setData({
        loading: false,
        growth,
        baseline,
        sectionTabs: buildSectionTabs(sections, this.data.activeSection, { scrollCount: this.data.inkScrollActiveCount }),
        thermometer,
        trendPoints,
        selectedPointIndex: selectedIdx,
        selectedPoint: selectedIdx >= 0 ? trendPoints[selectedIdx] : null,
        emotionInsights,
        assessmentGroups: decorateAssessmentGroups(growth.assessment_groups || []),
        activityTimeline,
        ...(localQuietLock ? {
          inkScrollQuietLock: true,
          inkScrollQuietMessage: DEFAULT_QUIET_MESSAGE,
          inkScrollHotlines: DEFAULT_DK09_HOTLINES,
          inkScrollKeepsakePath: "",
        } : {}),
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
      if (activeSection === "scroll" && !this.data.inkScroll && !this.data.inkScrollQuietLock) {
        this.loadInkScroll(this.data.inkScrollWindow);
      }
    });
  },

  async loadInkScroll(windowDays, options = {}) {
    if (this._disposed) return;
    const win = parseWindowDaysParam(windowDays || this.data.inkScrollWindow);
    const force = Boolean(options && options.force);
    const localQuiet = computeLocalQuietSafety(this.data.growth, this.data.emotionInsights);
    if (localQuiet) {
      this.setData({
        inkScrollLoading: false,
        inkScrollQuietLock: true,
        inkScrollQuietMessage: DEFAULT_QUIET_MESSAGE,
        inkScrollHotlines: DEFAULT_DK09_HOTLINES,
        inkScroll: null,
        inkScrollKeepsakePath: "",
      });
      return;
    }

    const cache = this._inkScrollCache || {};
    if (!force && cache[win]) {
      const cached = cache[win];
      const sections = (this.data.growth && this.data.growth.sections) || {};
      this.setData({
        inkScrollWindow: win,
        inkScrollLoading: false,
        inkScrollError: "",
        inkScrollEntitlementHint: "",
        inkScrollQuietLock: cached.quietLocked,
        inkScrollQuietMessage: cached.message || DEFAULT_QUIET_MESSAGE,
        inkScrollHotlines: cached.hotlines,
        inkScroll: cached.scroll,
        inkScrollActiveCount: cached.activeCount,
        sectionTabs: buildSectionTabs(sections, this.data.activeSection, { scrollCount: cached.activeCount }),
      });
      return;
    }

    const session = captureAuthSession();
    const reqId = this._inkScrollReqId = (this._inkScrollReqId || 0) + 1;
    this.setData({
      inkScrollWindow: win,
      inkScrollLoading: true,
      inkScrollError: "",
      inkScrollEntitlementHint: "",
    });
    try {
      const res = await api.getInkScroll({ window_days: win });
      if (this._disposed || reqId !== this._inkScrollReqId || !isCurrentAuthSession(session)) return;
      const view = buildInkScrollView(res, win);
      this._inkScrollCache = { ...(this._inkScrollCache || {}), [win]: view };
      const sections = (this.data.growth && this.data.growth.sections) || {};
      this.setData({
        inkScrollLoading: false,
        inkScrollQuietLock: view.quietLocked,
        inkScrollQuietMessage: view.message || DEFAULT_QUIET_MESSAGE,
        inkScrollHotlines: view.hotlines,
        inkScroll: view.scroll,
        inkScrollActiveCount: view.activeCount,
        inkScrollKeepsakePath: view.quietLocked ? "" : this.data.inkScrollKeepsakePath,
        sectionTabs: buildSectionTabs(sections, this.data.activeSection, { scrollCount: view.activeCount }),
      });
    } catch (error) {
      if (this._disposed || reqId !== this._inkScrollReqId || !isCurrentAuthSession(session)) return;
      const status = Number((error && (error.statusCode || error.status)) || 0);
      const code = String((error && error.code) || "");
      if (status === 401 || code === "auth_required" || code === "unauthorized") {
        this.setData({ inkScrollLoading: false, needsLogin: true });
        return;
      }
      if (status === 403 || status === 402 || code === "entitlement_required") {
        this.setData({
          inkScrollLoading: false,
          inkScrollEntitlementHint: (error && error.message) || "当前周期暂未开放，可先查看近 7 天宣纸手账长卷。",
        });
        return;
      }
      this.setData({
        inkScrollLoading: false,
        inkScrollError: (error && error.message) || "宣纸手账长卷暂时未能读取，请稍后重试。",
      });
    }
  },

  switchInkScrollWindow(event) {
    const days = parseWindowDaysParam(event.currentTarget && event.currentTarget.dataset && event.currentTarget.dataset.days);
    if (days === this.data.inkScrollWindow && !this.data.inkScrollEntitlementHint && this.data.inkScroll) return;
    vibeLight();
    this.setData({
      inkScrollKeepsakePath: "",
      inkScrollExportHint: "",
      inkScrollAlbumDenied: false,
    });
    this.loadInkScroll(days);
  },

  retryInkScroll() {
    this.loadInkScroll(this.data.inkScrollWindow, { force: true });
  },

  openWorkshopFromScroll(event) {
    const key = String((event.currentTarget && event.currentTarget.dataset && event.currentTarget.dataset.key) || "").trim();
    if (!key) return;
    vibeLight();
    navigateSafe(`/subpackages/workshops/pages/workshop-hub/index?workshop=${encodeURIComponent(key)}`);
  },

  openPlanWorkbench() {
    navigateSafe("/subpackages/tools/pages/personalized-plan/index");
  },

  openEmergencyResources() {
    navigateSafe("/pages/emergency-resources/index", { fallbackRedirect: true });
  },

  callSafetyHotline(event) {
    const phone = String((event.currentTarget && event.currentTarget.dataset && event.currentTarget.dataset.number) || "").trim();
    if (!phone) return;
    if (typeof wx.makePhoneCall !== "function") {
      wx.showToast({ title: `请直接拨打 ${phone}`, icon: "none" });
      return;
    }
    wx.makePhoneCall({
      phoneNumber: phone,
      fail: () => {
        if (typeof wx.showToast === "function") {
          wx.showToast({ title: `请直接拨打 ${phone}`, icon: "none" });
        }
      },
    });
  },

  generateInkScrollKeepsake() {
    const scroll = this.data.inkScroll;
    if (
      this._disposed
      || this.data.inkScrollQuietLock
      || this.data.inkScrollExporting
      || !scroll
      || !scroll.canExport
      || !scroll.exportSummary
      || !wx.createSelectorQuery
    ) {
      return;
    }
    vibeLight();
    this.setData({ inkScrollExporting: true, inkScrollExportHint: "", inkScrollAlbumDenied: false });

    const logicalW = 600;
    const logicalH = 860;
    const payload = {
      windowDays: scroll.windowDays,
      startDate: scroll.startDate,
      endDate: scroll.endDate,
      workshopCounts: scroll.exportSummary.workshopCounts,
      easedTiles: scroll.exportSummary.easedTiles,
      effectiveCardTitles: scroll.exportSummary.effectiveCardTitles,
    };

    wx.createSelectorQuery()
      .in(this)
      .select("#inkScrollExportCanvas")
      .fields({ node: true, size: true })
      .exec((res) => {
        const entry = res && res[0];
        if (this._disposed || this.data.inkScrollQuietLock || !entry || !entry.node) {
          if (!this._disposed) {
            this.setData({
              inkScrollExporting: false,
              inkScrollExportHint: "当前环境暂未就绪，请稍后再试生成留念图。",
            });
          }
          return;
        }
        try {
          const canvas = entry.node;
          const dpr = 2;
          canvas.width = logicalW * dpr;
          canvas.height = logicalH * dpr;
          const ctx = canvas.getContext("2d");
          if (!ctx) {
            this.setData({
              inkScrollExporting: false,
              inkScrollExportHint: "画布暂不可用，请稍后重试。",
            });
            return;
          }
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
          drawInkScrollKeepsake(ctx, logicalW, logicalH, payload);

          wx.canvasToTempFilePath({
            canvas,
            x: 0,
            y: 0,
            width: logicalW,
            height: logicalH,
            destWidth: logicalW * dpr,
            destHeight: logicalH * dpr,
            fileType: "png",
            success: (fileRes) => {
              if (this._disposed || this.data.inkScrollQuietLock) return;
              const tempFilePath = String((fileRes && fileRes.tempFilePath) || "");
              this.setData({
                inkScrollExporting: false,
                inkScrollKeepsakePath: tempFilePath,
                inkScrollExportHint: "宣纸留念图已生成，不含日记原文与个人信息。",
              });
              if (tempFilePath && typeof wx.previewImage === "function") {
                wx.previewImage({ current: tempFilePath, urls: [tempFilePath] });
              }
            },
            fail: () => {
              if (!this._disposed) {
                this.setData({
                  inkScrollExporting: false,
                  inkScrollExportHint: "生成留念图图片失败，请稍后重试。",
                });
              }
            },
          });
        } catch (error) {
          if (!this._disposed) {
            this.setData({
              inkScrollExporting: false,
              inkScrollExportHint: "生成留念图遇到异常，请稍后再试。",
            });
          }
        }
      });
  },

  previewInkScrollKeepsake() {
    const path = this.data.inkScrollKeepsakePath;
    if (!path || this.data.inkScrollQuietLock || typeof wx.previewImage !== "function") return;
    wx.previewImage({ current: path, urls: [path] });
  },

  saveInkScrollKeepsake() {
    const filePath = this.data.inkScrollKeepsakePath;
    if (!filePath || this.data.inkScrollQuietLock || typeof wx.saveImageToPhotosAlbum !== "function") return;
    vibeLight();
    wx.saveImageToPhotosAlbum({
      filePath,
      success: () => {
        if (!this._disposed) {
          this.setData({
            inkScrollAlbumDenied: false,
            inkScrollExportHint: "已保存到手机相册，随时可回看这份松动留痕。",
          });
        }
        if (typeof wx.showToast === "function") {
          wx.showToast({ title: "已保存到相册", icon: "success" });
        }
      },
      fail: (err) => {
        if (this._disposed) return;
        const msg = String((err && err.errMsg) || "");
        const denied = /auth deny|authorize no response|deny/i.test(msg);
        if (denied) {
          this.setData({
            inkScrollAlbumDenied: true,
            inkScrollExportHint: "暂未开启相册权限，可点预览后长按图片保存，或前往设置开启相册权限。",
          });
        } else if (!/cancel/i.test(msg)) {
          this.setData({
            inkScrollExportHint: "保存未能完成，可先预览并长按图片保存。",
          });
        }
      },
    });
  },

  openAlbumSetting() {
    if (typeof wx.openSetting !== "function") return;
    wx.openSetting({
      success: () => {
        if (!this._disposed) {
          this.setData({
            inkScrollAlbumDenied: false,
            inkScrollExportHint: "设置已更新，可重新点击保存到相册。",
          });
        }
      },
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
