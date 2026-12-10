const { createSafeHomeApi } = require("../../services/api");
const { requireLogin, getAuthUser, isLoggedIn, captureAuthSession, isCurrentAuthSession } = require("../../utils/authGuard");
const { getPlatform } = require("../../utils/commerce");
const { buildTrendPoints, drawThermometerRibbon } = require("../../utils/thermometer-curve");
const { getUiTheme, getUiThemeClass, THEME_MINIMAL } = require("../../utils/uiTheme");
const safetyState = require("../../utils/safetyState");

const api = createSafeHomeApi();
const SAVED_SNAPSHOTS_KEY = "safehome_saved_pattern_snapshots";

function readSavedSnapshots() {
  try {
    wx.removeStorageSync(SAVED_SNAPSHOTS_KEY);
    const userId = isLoggedIn() && String((getAuthUser() || {}).id || "");
    if (!userId) return [];
    const raw = wx.getStorageSync(`${SAVED_SNAPSHOTS_KEY}:${userId}`);
    return Array.isArray(raw) ? raw.filter((item) => item && item.user_id === userId
      && item.snapshot && String(item.snapshot.user_id || "") === userId) : [];
  } catch (error) {
    return [];
  }
}

function storeSavedSnapshot(snapshot) {
  const current = readSavedSnapshots();
  const userId = isLoggedIn() && String((getAuthUser() || {}).id || "");
  if (!userId || (snapshot && snapshot.user_id && String(snapshot.user_id) !== userId)) return current;
  if (!snapshot || typeof snapshot !== "object" || (!snapshot.sections && !snapshot.pattern_map)) return readSavedSnapshots();
  const id = String(snapshot.id || (snapshot.window ? `${snapshot.window.start}_${snapshot.window.end}` : Date.now()));
  const windowText = snapshot.window ? `${snapshot.window.start} 至 ${snapshot.window.end}` : "历史快照";
  const title = (snapshot.pattern_map && snapshot.pattern_map.title) || "个人养育压力模式图谱";
  const entry = { id, title, windowText, user_id: userId, snapshot: { ...snapshot, user_id: userId } };
  const list = current.filter((item) => item && item.id !== id);
  const next = [entry, ...list].slice(0, 10);
  try {
    wx.setStorageSync(`${SAVED_SNAPSHOTS_KEY}:${userId}`, next);
  } catch (error) {
    // 忽略本机缓存限额
  }
  return next;
}

const DISPLAY_LABELS = {
  general_support: "日常陪伴线索",
  high_demand_language: "要求较密集",
  repeated_prompting: "重复提醒",
  three_second_pause: "开口前停三秒",
  one_open_question: "一次只问一个开放问题",
  validation_before_advice: "先回应感受，再讨论办法",
  emotion_naming: "给情绪起一个名字",
  nonjudgmental_response: "减少评判，先描述事实",
};

function userLabel(value, fallback = "可继续观察的线索") {
  const key = String(value || "").trim();
  if (!key) return fallback;
  if (DISPLAY_LABELS[key]) return DISPLAY_LABELS[key];
  if (/^[a-z0-9_:-]+$/i.test(key)) return fallback;
  return key;
}

function formatPairs(items = []) {
  return items.map((item) => ({
    name: userLabel(item[0]),
    count: item[1],
  }));
}

function directionTone(direction, delta) {
  if (typeof delta === "number" && Number.isFinite(delta)) {
    if (delta > 0) return "up";
    if (delta < 0) return "down";
    return "flat";
  }
  const text = String(direction || "");
  if (text.includes("升") || text.includes("高") || text.includes("增")) return "up";
  if (text.includes("降") || text.includes("低") || text.includes("减")) return "down";
  return "flat";
}

function formatDimensionSummaries(items = [], latestResultMap = {}) {
  const groups = [];
  const groupMap = {};
  items.forEach((item) => {
    const worksheetId = item.worksheet_id || "unknown";
    if (!groupMap[worksheetId]) {
      groupMap[worksheetId] = {
        worksheetId,
        resultId: latestResultMap[worksheetId] || "",
        worksheetTitle: item.worksheet_title || "支持性测评",
        dimensions: [],
      };
      groups.push(groupMap[worksheetId]);
    }
    const delta = item.score_delta;
    const tone = directionTone(item.direction, delta);
    const arrow = tone === "up" ? "↑" : tone === "down" ? "↓" : "";
    const deltaText = delta === null || delta === undefined
      ? (item.count > 1 ? "暂不比较" : "首次记录")
      : `${delta > 0 ? "+" : ""}${delta}`;
    groupMap[worksheetId].dimensions.push({
      key: item.key || item.label,
      label: item.label || item.key,
      direction: item.direction || "暂无变化",
      tone,
      arrow,
      deltaText,
    });
  });
  return groups;
}

// “10月4日 – 10月10日”；日期缺失时退回原始文字。
function formatRange(start, end) {
  const toText = (value) => {
    const matched = String(value || "").match(/^(\d{4})-(\d{2})-(\d{2})/);
    return matched ? `${Number(matched[2])}月${Number(matched[3])}日` : String(value || "");
  };
  return `${toText(start)} – ${toText(end)}`;
}

function formatMomentTime(value) {
  const text = String(value || "");
  const matched = text.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T\s](\d{2}):(\d{2}))?/);
  if (!matched) return text.slice(0, 16);
  return `${Number(matched[2])}月${Number(matched[3])}日${matched[4] ? ` ${matched[4]}:${matched[5]}` : ""}`;
}

// 近 7 天阶段反馈（原首页“阶段性反馈”，随设计移到本周复盘）。
const PROGRESS_STATUS_TEXT = {
  insufficient: "记录还不够",
  fluctuating: "仍在观察",
  converging: "开始形成线索",
  stable: "较稳定",
  low_confidence: "暂不归纳",
};

function formatProgressSummary(summary) {
  if (!summary || typeof summary !== "object") return null;
  return {
    status: summary.stability_status || "",
    statusText: PROGRESS_STATUS_TEXT[summary.stability_status] || "阶段复盘",
    summaryText: summary.summary_text || "记录还不够，先继续完成测评和练习。",
    nextAction: summary.next_action || "先完成一次测一测或一张训练卡。",
  };
}

Page({
  data: {
    uiThemeClass: getUiThemeClass(),
    isMinimalTheme: getUiTheme() === THEME_MINIMAL,
    activeTab: "weekly", // weekly | deep
    loading: true,
    needsLogin: false,
    isWeekEmpty: false,
    hasThermometerData: false,
    hasTrainingData: false,
    hasPerCardEffectiveness: false,
    nextWeekSuggestionText: "",
    hasNextWeekCard: false,
    errorMessage: "",
    report: null,
    baseline: null,
    practicePairs: [],
    topMoments: [],
    peerSceneItems: [],
    isHighRisk: false,
    nextSteps: [],
    frequentScenes: [],
    frequentEmotions: [],
    commonPatterns: [],
    completedCardsText: "",
    profileTrendNamesText: "",
    assessmentNamesText: "",
    dimensionGroups: [],
    recommendedCardsText: "",
    recommendedCardItems: [],
    hasProfileClues: false,
    hasAssessments: false,
    emptyNotesText: "",
    trendPoints: [],
    thermometerDetailText: "",
    trainingEffectivenessText: "",
    rangeText: "",
    statCells: [],
    primaryStatCells: [],
    secondaryStatCells: [],
    commonRows: [],
    progressSummary: null,
    // B4 深度报告与 B5 付费
    deepLoading: false,
    deepErrorMessage: "",
    deepPreview: null,
    deepReport: null,
    historySnapshots: [],
    generatingDeep: false,
    platform: getPlatform(),
    paywallShow: false,
    paywallSkus: [],
    paywallSource: "deep_report",
    paywallSuppressed: false,
  },

  onLoad(options = {}) {
    this._disposed = false;
    this.setData({ uiThemeClass: getUiThemeClass(), isMinimalTheme: getUiTheme() === THEME_MINIMAL });
    this._session = captureAuthSession();
    readSavedSnapshots();
    const rawTab = String((options && options.tab) || "").trim().toLowerCase();
    const startTab = rawTab === "deep" || rawTab === "pattern" || rawTab === "map" ? "deep" : "weekly";
    if (!requireLogin({
      redirectUrl: startTab === "deep" ? "/pages/weekly-report/index?tab=pattern" : "/pages/weekly-report/index",
      message: "请先登录后再查看周度复盘与模式图谱。",
    })) {
      this.setData({ activeTab: startTab, loading: false, needsLogin: true, report: null });
      return;
    }
    this.setData({ activeTab: startTab, needsLogin: false, historySnapshots: readSavedSnapshots() });
    this.loadReport();
    if (startTab === "deep") {
      this.loadDeepTab();
    }
  },

  onReady() {
    this.drawWeeklyTrendCanvas();
  },

  onUnload() {
    this._disposed = true;
  },

  onShow() {
    this.setData({ uiThemeClass: getUiThemeClass(), isMinimalTheme: getUiTheme() === THEME_MINIMAL });
    if (this._session && isCurrentAuthSession(this._session)) return;
    this._session = captureAuthSession();
    this.setData({
      report: null, baseline: null, practicePairs: [], topMoments: [], peerSceneItems: [],
      isHighRisk: false, nextSteps: [], frequentScenes: [], frequentEmotions: [], commonPatterns: [],
      completedCardsText: "", profileTrendNamesText: "", assessmentNamesText: "", dimensionGroups: [],
      recommendedCardsText: "", recommendedCardItems: [], hasProfileClues: false, hasAssessments: false,
      emptyNotesText: "", trendPoints: [], thermometerDetailText: "", trainingEffectivenessText: "", rangeText: "",
      statCells: [], primaryStatCells: [], secondaryStatCells: [], commonRows: [], progressSummary: null,
      isWeekEmpty: false, hasThermometerData: false, hasTrainingData: false, hasPerCardEffectiveness: false,
      nextWeekSuggestionText: "", hasNextWeekCard: false,
      deepReport: null, deepPreview: null, historySnapshots: readSavedSnapshots(),
      generatingDeep: false, deepLoading: false, paywallShow: false, paywallSkus: [],
    });
    if (!requireLogin({ redirectUrl: this.data.activeTab === "deep" ? "/pages/weekly-report/index?tab=pattern" : "/pages/weekly-report/index" })) {
      this.setData({ loading: false, needsLogin: true });
      return;
    }
    this.setData({ needsLogin: false });
    this.loadReport();
    if (this.data.activeTab === "deep") this.loadDeepTab();
  },

  switchTab(event) {
    const tab = event.currentTarget.dataset.tab;
    if (!tab || tab === this.data.activeTab) return;
    this.setData({ activeTab: tab }, () => {
      if (tab === "weekly") this.drawWeeklyTrendCanvas();
    });
    if (tab === "deep" && !this.data.needsLogin && !this.data.deepPreview && !this.data.deepReport && !this.data.deepLoading) {
      this.loadDeepTab();
    }
  },

  async loadReport() {
    const session = captureAuthSession();
    this.setData({ loading: true, errorMessage: "", needsLogin: false });

    try {
      const [report, progress, baseline, peerCounts, trendRes, resultsRes] = await Promise.all([
        api.getWeeklyReport(),
        api.getProgressSummary({ range: "7d" }).catch(() => null),
        api.getPersonalBaseline().catch(() => null),
        api.getPeerSceneCounts().catch(() => null),
        typeof api.getEmotionThermometerTrend === "function"
          ? api.getEmotionThermometerTrend({ range: "7d" }).catch(() => null)
          : Promise.resolve(null),
        typeof api.listAssessmentResults === "function"
          ? api.listAssessmentResults().catch(() => null)
          : Promise.resolve(null),
      ]);
      if (this._disposed || !isCurrentAuthSession(session)) return;
      const frequentScenes = formatPairs(report.frequent_scenes || []);
      const frequentEmotions = formatPairs(report.frequent_emotions || []);
      const commonPatterns = formatPairs(report.common_patterns || []);
      const completedCards = report.completed_cards || [];
      const practicePairs = (report.practice_pairs || []).map((item, index) => ({
        key: `${item.card_id || "card"}-${item.created_at || index}-${index}`,
        cardId: item.card_id || "",
        title: item.title || userLabel(item.card_id, "练习卡"),
        before: Number(item.before),
        after: Number(item.after),
        timeLabel: formatMomentTime(item.created_at),
      }));
      const topMoments = (report.top_intensity_moments || []).map((item, index) => ({
        key: `${item.scene || "scene"}-${item.event_time || index}-${index}`,
        scene: item.scene || "亲子互动",
        intensity: item.intensity,
        timeLabel: formatMomentTime(item.event_time),
      }));
      const peerSceneItems = (peerCounts && Array.isArray(peerCounts.items) ? peerCounts.items : [])
        .filter((item) => item && item.scene && Number(item.n) > 0);
      const isHighRisk = Boolean(
        report.next_week_support
        || (report.profile_trend && (report.profile_trend.high_risk_count > 0 || report.profile_trend.requires_review_count > 0)),
      );

      const latestResultMap = {};
      const resultItems = Array.isArray(resultsRes && resultsRes.items)
        ? resultsRes.items
        : Array.isArray(resultsRes)
          ? resultsRes
          : [];
      resultItems.forEach((item) => {
        if (item && item.worksheet_id && item.id && !latestResultMap[item.worksheet_id]) {
          latestResultMap[item.worksheet_id] = item.id;
        }
      });

      const profileTrendNamesText = ((report.profile_trend && report.profile_trend.profile_names) || [])
        .map((item) => `${item[0]} ${item[1]} 次`)
        .join("、");
      const assessmentNamesText = ((report.assessment_summary && report.assessment_summary.worksheet_names) || (report.assessment_trend && report.assessment_trend.worksheet_names) || [])
        .map((item) => `${item[0]} ${item[1]} 次`)
        .join("、");
      const dimensionGroups = formatDimensionSummaries(
        (report.assessment_summary && report.assessment_summary.dimension_summaries) || [],
        latestResultMap,
      );
      const recommendedCardIds = (report.assessment_summary && report.assessment_summary.recommended_card_ids) || [];
      const recommendedCardItems = recommendedCardIds.map((cardId) => ({
        id: String(cardId),
        title: userLabel(cardId, "适合当前阶段的小练习"),
      }));
      const hasProfileClues = Boolean(
        (report.profile_trend && (report.profile_trend.profile_count > 0 || report.profile_trend.requires_review_count > 0))
        || profileTrendNamesText,
      );
      const hasAssessments = Boolean(dimensionGroups.length || assessmentNamesText || recommendedCardItems.length);
      const emptyParts = [];
      if (!hasProfileClues) emptyParts.push("阶段性画像线索");
      if (!hasAssessments) emptyParts.push("本周测评记录");
      const emptyNotesText = emptyParts.length
        ? `本周暂无${emptyParts.join("与")}，不影响你继续按自己的节奏记录与练习。`
        : "";

      const thermoCount = Number(
        (report.thermometer_trend && report.thermometer_trend.record_count)
        || (report.thermometer_summary && report.thermometer_summary.count)
        || 0,
      );
      const assessmentCount = Number(
        (report.assessment_trend && report.assessment_trend.assessment_count)
        || (report.assessment_summary && report.assessment_summary.count)
        || 0,
      );
      const primaryStatCells = [
        { label: "温度记录", value: String(thermoCount) },
        { label: "测评记录", value: String(assessmentCount) },
        { label: "练习尝试", value: String(completedCards.length) },
      ];
      const secondaryStatCells = [
        { label: "常见场景", value: `${frequentScenes.length} 类` },
        { label: "常见情绪", value: `${frequentEmotions.length} 类` },
        { label: "互动线索", value: `${commonPatterns.length} 条` },
      ];
      const commonRows = [
        ...frequentScenes.map((item, index) => ({ ...item, kind: "场景", key: `scene-${index}` })),
        ...frequentEmotions.map((item, index) => ({ ...item, kind: "情绪", key: `emotion-${index}` })),
        ...commonPatterns.map((item, index) => ({ ...item, kind: "线索", key: `pattern-${index}` })),
      ];
      const trendPoints = trendRes ? buildTrendPoints("7d", trendRes) : [];
      const completedCardsText = completedCards.map((item) => userLabel(item, "已完成一项练习")).join("、");
      const perCardEff = report.training_effectiveness_summary && Array.isArray(report.training_effectiveness_summary.per_card_effectiveness)
        ? report.training_effectiveness_summary.per_card_effectiveness
        : [];
      const hasPerCardEffectiveness = perCardEff.length > 0;
      const hasThermometerData = Boolean(trendPoints.length > 0 || thermoCount > 0);
      const hasTrainingData = Boolean(completedCardsText || practicePairs.length > 0 || hasPerCardEffectiveness);
      const nextWeekSuggestionText = String((report && report.next_week_suggestion) || "").trim();
      const hasNextWeekCard = Boolean(nextWeekSuggestionText || (report && report.next_week_support));
      const isWeekEmpty = (
        thermoCount === 0
        && assessmentCount === 0
        && completedCards.length === 0
        && topMoments.length === 0
        && commonRows.length === 0
        && practicePairs.length === 0
        && !hasAssessments
        && !hasProfileClues
        && !report.next_week_support
      );

      this.setData({
        report,
        baseline,
        practicePairs,
        topMoments,
        peerSceneItems,
        isHighRisk,
        nextSteps: [],
        frequentScenes,
        frequentEmotions,
        commonPatterns,
        rangeText: formatRange(report.week_start, report.week_end),
        statCells: [...primaryStatCells, ...secondaryStatCells],
        primaryStatCells,
        secondaryStatCells,
        commonRows,
        progressSummary: formatProgressSummary(progress),
        completedCardsText,
        profileTrendNamesText,
        assessmentNamesText,
        dimensionGroups,
        recommendedCardsText: recommendedCardItems.map((item) => item.title).join("、"),
        recommendedCardItems,
        hasProfileClues,
        hasAssessments,
        emptyNotesText,
        trendPoints,
        hasThermometerData,
        hasTrainingData,
        hasPerCardEffectiveness,
        nextWeekSuggestionText,
        hasNextWeekCard,
        isWeekEmpty,
        thermometerDetailText: this.formatThermometerDetail(report.thermometer_summary || report.thermometer_trend),
        trainingEffectivenessText: this.formatTrainingEffectiveness(report.training_effectiveness_summary),
        loading: false,
      }, () => {
        this.drawWeeklyTrendCanvas();
      });

      api.trackProductEvent("weekly_report_viewed", {
        stage: "growth",
        status: "shown",
      }, `weekly_report_viewed:${report.week_start || "current"}`).catch(() => {});
    } catch (error) {
      if (this._disposed || !isCurrentAuthSession(session)) return;
      this.setData({
        loading: false,
        errorMessage: error.message || "周度复盘暂时没能加载，请检查网络后再试一次。",
      });
    }
  },

  drawWeeklyTrendCanvas() {
    if (this._disposed || this.data.activeTab !== "weekly" || this.data.isWeekEmpty || !this.data.hasThermometerData || !this.data.trendPoints.length || !wx.createSelectorQuery) {
      return;
    }
    wx.createSelectorQuery()
      .in(this)
      .select("#weeklyTrendCanvas")
      .fields({ node: true, size: true })
      .exec((res) => {
        const entry = res && res[0];
        if (this._disposed || !entry || !entry.node) return;
        try {
          const width = entry.width || 300;
          const height = entry.height || 132;
          const info = wx.getWindowInfo ? wx.getWindowInfo() : wx.getSystemInfoSync();
          const dpr = Number(info && info.pixelRatio) > 0 ? Number(info.pixelRatio) : 2;
          entry.node.width = Math.round(width * dpr);
          entry.node.height = Math.round(height * dpr);
          const ctx = entry.node.getContext("2d");
          if (!ctx) return;
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
          drawThermometerRibbon(ctx, width, height, this.data.trendPoints, this.data.trendPoints.length - 1);
        } catch (error) {
          // 忽略低版本画布初始化异常
        }
      });
  },

  openAssessmentResult(event) {
    const dataset = (event && event.currentTarget && event.currentTarget.dataset) || {};
    const resultId = String(dataset.resultId || "");
    const worksheetId = String(dataset.worksheetId || "");
    if (resultId) {
      wx.navigateTo({
        url: `/pages/assessment-result/index?id=${encodeURIComponent(resultId)}&worksheet_id=${encodeURIComponent(worksheetId)}`,
      });
      return;
    }
    wx.navigateTo({
      url: "/subpackages/tools/pages/assessment-history/index",
    });
  },

  openPracticeCard(event) {
    const cardId = String((event && event.currentTarget && event.currentTarget.dataset && event.currentTarget.dataset.cardId) || "");
    if (cardId) {
      wx.navigateTo({
        url: `/pages/task-detail/index?card_id=${encodeURIComponent(cardId)}`,
      });
      return;
    }
    if (typeof wx.switchTab === "function") {
      wx.switchTab({ url: "/pages/training/index" });
    }
  },

  openNextPractice() {
    const items = this.data.recommendedCardItems || [];
    if (items.length && items[0].id) {
      wx.navigateTo({
        url: `/pages/task-detail/index?card_id=${encodeURIComponent(items[0].id)}`,
      });
      return;
    }
    const nextAction = (this.data.progressSummary && this.data.progressSummary.nextAction) || "";
    if (nextAction.includes("测一测") || nextAction.includes("测评")) {
      wx.navigateTo({ url: "/pages/assessment/index" });
      return;
    }
    if (typeof wx.switchTab === "function") {
      wx.switchTab({ url: "/pages/training/index" });
    }
  },

  async loadDeepTab() {
    const session = captureAuthSession();
    if (this._disposed) return;
    this.setData({ deepLoading: true, deepErrorMessage: "" });
    try {
      const [preview, latest] = await Promise.all([
        api.getDeepReportPreview(),
        api.getLatestDeepReport().catch(() => null),
      ]);
      if (this._disposed || !isCurrentAuthSession(session)) return;
      const validLatest = latest && (!latest.user_id || String(latest.user_id) === session.userId)
        && (latest.sections || latest.pattern_map) ? latest : null;
      const historySnapshots = validLatest && (validLatest.permanently_readable || validLatest.unlocked_by_order_id)
        ? storeSavedSnapshot(validLatest)
        : readSavedSnapshots();
      if (preview && preview.commerce_suppression && preview.commerce_suppression.suppressed) {
        safetyState.applyRiskAssessment({ commerce_suppression: preview.commerce_suppression });
      }
      this.setData({
        deepLoading: false,
        deepPreview: preview || null,
        deepReport: validLatest,
        historySnapshots,
        paywallSuppressed: Boolean(
          this.data.isHighRisk
          || safetyState.isCommerceSuppressed()
          || (preview && (preview.show_support_first || preview.commerce_enabled === false)),
        ),
      });
    } catch (error) {
      if (this._disposed || !isCurrentAuthSession(session)) return;
      const isClosed = error && error.status === 404;
      this.setData({
        deepLoading: false,
        deepErrorMessage: isClosed
          ? "近 30 天深度报告当前暂未开放。"
          : ((error && error.message) || "近 30 天深度报告暂时没有加载成功。"),
      });
    }
  },

  async onGenerateDeepReport() {
    if (this.data.generatingDeep || this._disposed) return;
    const session = captureAuthSession();
    this.setData({ generatingDeep: true });
    try {
      const snapshot = await api.generateDeepReport();
      if (this._disposed || !isCurrentAuthSession(session)) return;
      const preview = await api.getDeepReportPreview().catch(() => this.data.deepPreview);
      if (this._disposed || !isCurrentAuthSession(session)) return;
      const historySnapshots = snapshot && (snapshot.permanently_readable || snapshot.unlocked_by_order_id)
        ? storeSavedSnapshot(snapshot)
        : this.data.historySnapshots;
      this.setData({
        generatingDeep: false,
        deepReport: snapshot,
        deepPreview: preview,
        historySnapshots,
      });
    } catch (error) {
      if (this._disposed || !isCurrentAuthSession(session)) return;
      this.setData({ generatingDeep: false });
      if (error && error.code === "entitlement_required") {
        this.openPaywall();
        return;
      }
      wx.showToast({ title: (error && error.message) || "暂时没能生成报告", icon: "none" });
    }
  },

  onSelectHistorySnapshot(event) {
    const id = event.detail && event.detail.id;
    const historySnapshots = readSavedSnapshots();
    this.setData({ historySnapshots });
    const matched = historySnapshots.find((item) => item && item.id === id);
    if (matched && matched.snapshot) {
      this.setData({ deepReport: matched.snapshot });
    }
  },

  async openPaywall() {
    if (this._openingPaywall || this._disposed) return;
    if (this.data.isHighRisk
      || safetyState.isCommerceSuppressed()
      || (this.data.deepReport && this.data.deepReport.safety && this.data.deepReport.safety.show_support_first)
      || (this.data.deepPreview && (this.data.deepPreview.show_support_first || this.data.deepPreview.commerce_enabled === false))) {
      return;
    }
    const session = captureAuthSession();
    this._openingPaywall = true;
    try {
      const payload = await api.getCommerceSkus();
      if (this._disposed || !isCurrentAuthSession(session)) return;
      if (payload && payload.commerce_suppression && payload.commerce_suppression.suppressed) {
        safetyState.applyRiskAssessment({ commerce_suppression: payload.commerce_suppression });
        this.setData({
          paywallSkus: [],
          paywallSuppressed: true,
          paywallShow: false,
        });
        return;
      }
      if (payload && payload.enabled === false) {
        this.setData({
          paywallSkus: [],
          paywallShow: false,
        });
        if (typeof wx.showToast === "function") {
          wx.showToast({ title: "进阶图谱当前筹备中，日常分诊与回看均可免费使用", icon: "none" });
        }
        return;
      }
      const items = (payload && Array.isArray(payload.items)) ? payload.items : [];
      const deepSkus = items.filter((sku) => Array.isArray(sku.entitlements)
        && sku.entitlements.some((ent) => ent.type === "deep_report"));
      const finalSkus = deepSkus.length ? deepSkus : items;
      this.setData({
        paywallSkus: finalSkus,
        paywallShow: true,
        paywallSuppressed: false,
      });
      api.trackProductEvent("paywall_shown", {
        paywall_source: "deep_report",
        stage: "growth",
        status: "shown",
      }).catch(() => {});
    } catch (error) {
      if (this._disposed || !isCurrentAuthSession(session)) return;
      const isClosed = Boolean(error && error.status === 404);
      this.setData({
        paywallSkus: [],
        paywallShow: false,
      });
      if (typeof wx.showToast === "function") {
        wx.showToast({
          title: isClosed ? "当前暂未开启付费服务" : "暂时未能获取方案信息，请稍后再试",
          icon: "none",
        });
      }
    } finally {
      this._openingPaywall = false;
    }
  },

  closePaywall() {
    this.setData({ paywallShow: false });
  },

  onDeepReportPurchased() {
    if (this._disposed) return;
    const session = captureAuthSession();
    this.setData({ paywallShow: false });
    wx.showToast({ title: "已解锁深度报告", icon: "success" });
    this.loadDeepTab().then(() => {
      if (this._disposed || !isCurrentAuthSession(session)) return;
      return this.onGenerateDeepReport();
    });
  },

  openNextWeekSupport() {
    const support = this.data.report && this.data.report.next_week_support;
    const url = (support && support.url) || "/pages/emergency-guide/index";
    wx.navigateTo({
      url,
      fail: () => {
        if (typeof wx.redirectTo === "function") {
          wx.redirectTo({
            url,
            fail: () => {
              if (typeof wx.showToast === "function") {
                wx.showToast({ title: "请直接联系身边可信赖的人或拨打官方热线", icon: "none" });
              }
            },
          });
        }
      },
    });
  },

  refreshReport() {
    if (this.data.activeTab === "deep") {
      this.loadDeepTab();
      return;
    }
    this.loadReport();
  },

  formatThermometerDetail(summary) {
    if (!summary || !summary.count) {
      return "本周还没有情绪温度记录。";
    }
    const parts = [`平均强度 ${summary.avg_intensity ?? "-"}`];
    if (summary.avg_valence != null) parts.push(`愉悦 ${summary.avg_valence}`);
    if (summary.avg_arousal != null) parts.push(`唤起 ${summary.avg_arousal}`);
    if (summary.avg_control != null) parts.push(`可控 ${summary.avg_control}`);
    return parts.join("，");
  },

  formatTrainingEffectiveness(summary) {
    const perCard = summary && summary.per_card_effectiveness ? summary.per_card_effectiveness : [];
    if (!perCard.length) {
      return "本周练习前后的记录还不多，可以先记一次练习前后的感受变化。";
    }
    const first = perCard[0];
    const delta = first.average_intensity_delta;
    const deltaText = delta < 0 ? `练习后强度平均低 ${Math.abs(delta)} 分` : delta > 0 ? `练习后强度平均高 ${delta} 分` : "练习前后强度变化不大";
    return `${userLabel(first.card_id, "本次练习")}：${first.sample_note ? `${first.sample_note}，` : ""}${deltaText}。`;
  },

  goLogin() {
    requireLogin({
      redirectUrl: this.data.activeTab === "deep" ? "/pages/weekly-report/index?tab=pattern" : "/pages/weekly-report/index",
      message: "请先登录后再查看周度复盘与模式图谱。",
    });
  },

  goDiaryForm() {
    wx.navigateTo({ url: "/pages/diary-form/index" });
  },

  goThermometer() {
    wx.navigateTo({ url: "/pages/thermometer/index" });
  },

  openGrowthDashboard() {
    if (typeof wx.navigateTo !== "function") return;
    wx.navigateTo({
      url: "/subpackages/tools/pages/growth-dashboard/index",
      fail: () => {
        if (typeof wx.showToast === "function") {
          wx.showToast({ title: "页面暂时未能打开，请稍后再试", icon: "none" });
        }
      },
    });
  },

  goHome() {
    wx.reLaunch({ url: "/pages/home/index" });
  },
});
