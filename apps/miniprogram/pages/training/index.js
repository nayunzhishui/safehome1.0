// Author: Antigravity | Date: 2026-12-07 | Tool created by Antigravity
const LATEST_TRAINING_RECOMMENDATION_KEY = "safehome:latestTrainingRecommendation";
const THREE_DAY_LIGHT_PLAN_KEY = "safehome:threeDayLightPlan";
const HOME_MICRO_RECORDS_KEY = "safehome_home_micro_records";
const PEER_RESONANCE_KEY = "safehome_peer_resonance";
const DEFAULT_VISIBLE_MICRO_CARDS = 4;

const { createSafeHomeApi } = require("../../services/api");
const { getAuthUser, isLoggedIn } = require("../../utils/authGuard");
const { navMetrics } = require("../../utils/nav-metrics");
const { getUiThemeClass } = require("../../utils/uiTheme");
const { groupTrainingLibrary } = require("../../utils/training-library");
const { canShowPendingClinicalContent } = require("../../utils/perfectionismFlow");
const { FLAGSHIP_SPECIALTY, PROGRAM_LIST_URL } = require("../../utils/specialtyRegistry");
const triageBundle = require("../../utils/generatedTriageClusters");

const api = createSafeHomeApi();

function readStorage(key, fallback = "") {
  try {
    const value = wx.getStorageSync(key);
    return value === undefined || value === null || value === "" ? fallback : value;
  } catch (error) {
    return fallback;
  }
}

function navigateSafe(url) {
  if (!url || typeof wx.navigateTo !== "function") return;
  wx.navigateTo({
    url,
    fail: () => {
      if (typeof wx.showToast === "function") {
        wx.showToast({ title: "页面暂时未能打开，请稍后再试", icon: "none" });
      }
    },
  });
}

const CLUSTER_KEYWORDS = {
  "CL-01": ["作业", "考分", "成绩", "错题", "学习", "拖延"],
  "CL-02": ["早晨", "出门", "迟到", "书包", "起床"],
  "CL-03": ["睡前", "手机", "屏幕", "熬夜", "电子"],
  "CL-04": ["顶嘴", "关门", "沟通", "倾听", "情绪", "冲突"],
  "CL-05": ["班群", "通知", "比较", "面子", "评判", "羞耻"],
  "CL-06": ["分工", "伴侣", "家务", "两头", "过载", "补能"],
  "CL-07": ["自责", "发火", "内疚", "落地", "呼吸", "关怀"],
};

function buildClusterTabs() {
  const clusters = Array.isArray(triageBundle.scene_clusters) ? triageBundle.scene_clusters : [];
  return [
    { id: "all", label: "全部" },
    ...clusters.map((item) => ({ id: item.cluster_id, label: item.button_label })),
  ];
}

function collectClusterCardIds(clusterId) {
  const clusters = Array.isArray(triageBundle.scene_clusters) ? triageBundle.scene_clusters : [];
  const found = clusters.find((item) => item.cluster_id === clusterId);
  if (!found || !found.routes_by_temperature) return new Set();
  const ids = new Set();
  Object.values(found.routes_by_temperature).forEach((route) => {
    if (!route) return;
    if (route.primary_card_id) ids.add(route.primary_card_id);
    if (route.backup_card_id) ids.add(route.backup_card_id);
    if (route.post_cool_card_id) ids.add(route.post_cool_card_id);
  });
  return ids;
}

function filterCardsByClusterAndQuery(cards, clusterId, query = "") {
  const list = Array.isArray(cards) ? cards : [];
  let scoped = list;
  if (clusterId && clusterId !== "all") {
    const directIds = collectClusterCardIds(clusterId);
    const keywords = CLUSTER_KEYWORDS[clusterId] || [];
    const matched = [];
    const seen = new Set();
    list.forEach((card) => {
      if (!card || !card.id || seen.has(card.id)) return;
      if (directIds.has(card.id)) {
        seen.add(card.id);
        matched.push(card);
      }
    });
    list.forEach((card) => {
      if (!card || !card.id || seen.has(card.id)) return;
      const hay = `${card.title || ""} ${card.purpose || ""} ${(card.tags || []).join(" ")} ${(card.scenarios || []).join(" ")}`;
      if (keywords.some((kw) => hay.includes(kw))) {
        seen.add(card.id);
        matched.push(card);
      }
    });
    scoped = matched;
  }
  const kw = String(query || "").trim().toLowerCase();
  if (!kw) return scoped;
  return scoped.filter((card) => {
    if (!card) return false;
    const hay = `${card.title || ""} ${card.purpose || ""} ${card.suitable_scene || ""} ${(card.tags || []).join(" ")} ${(card.scenarios || []).join(" ")}`.toLowerCase();
    return hay.includes(kw);
  });
}

function detectRecentTriageCluster() {
  const records = readStorage(HOME_MICRO_RECORDS_KEY, []);
  if (Array.isArray(records) && records.length) {
    const latest = records[records.length - 1];
    if (latest && latest.cluster_id) return String(latest.cluster_id);
  }
  const user = isLoggedIn() ? getAuthUser() : null;
  const resonanceKey = `${PEER_RESONANCE_KEY}:${user && user.id ? `user:${user.id}` : "guest"}`;
  const resonanceMap = readStorage(resonanceKey, null);
  if (resonanceMap && typeof resonanceMap === "object") {
    const clusterIds = Object.keys(resonanceMap).filter((id) => /^CL-0[1-7]$/.test(id));
    if (clusterIds.length) return clusterIds[clusterIds.length - 1];
  }
  return "";
}

function recommendationStampText(card, isFallback) {
  const minutes = card && Number(card.duration_minutes);
  if (minutes > 0) return `约${minutes}分钟`;
  return isFallback ? "轻起步" : "约3分钟";
}

function reasonRows(recommendation, hasPlan) {
  const rows = [];
  if (recommendation.reason) rows.push({ label: "推荐理由", text: recommendation.reason });
  if (recommendation.todaySuggestion && !hasPlan) rows.push({ label: "今天可以这样做", text: recommendation.todaySuggestion });
  if (recommendation.longTermSuggestion) rows.push({ label: "长期方向", text: recommendation.longTermSuggestion });
  return rows;
}

function buildFallbackRecommendation(cards) {
  const list = Array.isArray(cards) ? cards : [];
  if (!list.length) return null;
  const available = new Map(list.map((card) => [card.id, card]));
  const recentClusterId = detectRecentTriageCluster();
  const clusters = Array.isArray(triageBundle.scene_clusters) ? triageBundle.scene_clusters : [];
  const matchedCluster = recentClusterId
    ? clusters.find((item) => item.cluster_id === recentClusterId)
    : null;

  let candidateIds = [];
  let sourceLabel = "温和起步推荐";
  let reason = "不用先完成测评，也可以先挑一张 3 分钟就能落地的小练习开始。";

  if (matchedCluster && matchedCluster.routes_by_temperature) {
    const mid = matchedCluster.routes_by_temperature["4_to_7_mid"] || {};
    const low = matchedCluster.routes_by_temperature["0_to_3_low"] || {};
    candidateIds = [mid.primary_card_id, low.primary_card_id, mid.backup_card_id, low.backup_card_id]
      .filter((id) => id && available.has(id));
    if (candidateIds.length) {
      sourceLabel = `最近关注「${matchedCluster.button_label}」`;
      reason = mid.why_this_card || low.why_this_card || reason;
    }
  }

  if (!candidateIds.length) {
    const starterOrder = ["three_second_pause", "exam_micro_start", "bedtime_15min_preview", "validation_before_advice"];
    candidateIds = starterOrder.filter((id) => available.has(id));
    if (!candidateIds.length) candidateIds = list.slice(0, 3).map((item) => item.id);
  }

  const uniqueIds = [...new Set(candidateIds)].slice(0, 3);
  const pickedCards = uniqueIds.map((id) => available.get(id)).filter(Boolean);
  const primaryCard = pickedCards[0] || null;
  if (!primaryCard) return null;

  return {
    isFallback: true,
    cardIds: uniqueIds,
    cards: pickedCards,
    primaryCard,
    stampText: recommendationStampText(primaryCard, true),
    reasonRows: [{ label: "为什么先推这一张", text: reason }],
    cardIdsText: uniqueIds.join(","),
    sourceLabel,
  };
}

function planDays(days, completed) {
  let currentAssigned = false;
  return days.map((day) => {
    const done = completed.has(day.cardId);
    const state = done ? "done" : currentAssigned ? "upcoming" : "current";
    if (!done) currentAssigned = true;
    return { ...day, kicker: `${day.title}：${day.role}`, state };
  });
}

Page({
  data: {
    uiThemeClass: getUiThemeClass(),
    statusBarHeight: 44,
    scrolled: false,
    latestRecommendation: null,
    recommendationReasonOpen: false,
    threeDayPlan: null,
    clusterTabs: buildClusterTabs(),
    selectedClusterId: "all",
    searchQuery: "",
    filteredCards: [],
    visibleCards: [],
    filteredTotalCount: 0,
    microCardsExpanded: false,
    libraryStages: [],
    libraryExpanded: false,
    cardsLoading: true,
    cardsError: "",
  },

  onLoad() {
    this._disposed = false;
    this.setData({
      uiThemeClass: getUiThemeClass(),
      statusBarHeight: Math.round(navMetrics().statusBar),
    });
  },

  onPageScroll(event) {
    const next = Boolean(event && Number(event.scrollTop) > 12);
    if (next !== this.data.scrolled) {
      this.setData({ scrolled: next });
    }
  },

  applyMicroCardFilter(clusterId, query, expanded) {
    const matched = filterCardsByClusterAndQuery(this._availableCards || [], clusterId, query);
    const isExpanded = Boolean(expanded);
    const visible = isExpanded ? matched : matched.slice(0, DEFAULT_VISIBLE_MICRO_CARDS);
    return {
      filteredCards: matched,
      visibleCards: visible,
      filteredTotalCount: matched.length,
      microCardsExpanded: isExpanded,
    };
  },

  async loadAvailableCards() {
    const loadId = this._cardsLoadId = (this._cardsLoadId || 0) + 1;
    const token = readStorage("auth_token", "");
    this._availableCards = [];
    this._completedCardIds = new Set();
    if (this._disposed) return;
    this.setData({
      cardsLoading: true,
      cardsError: "",
      filteredCards: [],
      visibleCards: [],
      filteredTotalCount: 0,
      libraryStages: [],
      latestRecommendation: null,
      threeDayPlan: null,
    });
    try {
      const result = await api.listCards();
      if (this._disposed || loadId !== this._cardsLoadId || token !== readStorage("auth_token", "")) return;
      const cards = result.items || [];
      this._availableCards = cards;
      this.setData({
        cardsLoading: false,
        ...this.applyMicroCardFilter(this.data.selectedClusterId, this.data.searchQuery, this.data.microCardsExpanded),
        libraryStages: groupTrainingLibrary(cards),
      });
      this.loadLatestRecommendation();
      this.loadThreeDayPlan();
      this.filterCompletedRecommendations(getAuthUser());
    } catch (error) {
      if (!this._disposed && loadId === this._cardsLoadId && token === readStorage("auth_token", "")) {
        this.setData({ cardsLoading: false, cardsError: error.message || "可用练习暂时无法读取，请重试。" });
      }
    }
  },

  onHide() {
    this._cardsLoadId = (this._cardsLoadId || 0) + 1;
    this._availableCards = [];
    if (!this._disposed) {
      this.setData({
        filteredCards: [],
        visibleCards: [],
        filteredTotalCount: 0,
        libraryStages: [],
        latestRecommendation: null,
        threeDayPlan: null,
      });
    }
  },

  onUnload() {
    this._disposed = true;
    this._cardsLoadId = (this._cardsLoadId || 0) + 1;
    this._availableCards = [];
  },

  async onShow() {
    this._disposed = false;
    this.setData({ uiThemeClass: getUiThemeClass() });
    await this.loadAvailableCards();
  },

  onSearchInput(event) {
    const query = String((event && event.detail && event.detail.value) || "");
    this.setData({
      searchQuery: query,
      ...this.applyMicroCardFilter(this.data.selectedClusterId, query, false),
    });
  },

  clearSearch() {
    this.setData({
      searchQuery: "",
      ...this.applyMicroCardFilter(this.data.selectedClusterId, "", false),
    });
  },

  selectCluster(event) {
    const id = event.currentTarget.dataset.id || "all";
    if (id === this.data.selectedClusterId) return;
    this.setData({
      selectedClusterId: id,
      ...this.applyMicroCardFilter(id, this.data.searchQuery, false),
    });
  },

  toggleExpandCards() {
    const nextExpanded = !this.data.microCardsExpanded;
    this.setData(this.applyMicroCardFilter(this.data.selectedClusterId, this.data.searchQuery, nextExpanded));
  },

  openMicroCard(event) {
    const id = event.currentTarget.dataset.id || "";
    const title = event.currentTarget.dataset.title || "";
    if (!id) return;
    navigateSafe(`/pages/task-detail/index?card_id=${encodeURIComponent(id)}&source=library&topic=${encodeURIComponent(title)}`);
  },

  async filterCompletedRecommendations(user) {
    if (!user || this._disposed) return;
    const loadId = this._cardsLoadId;
    const token = readStorage("auth_token", "");
    try {
      const plan = await api.getTrainingPlan();
      if (this._disposed || loadId !== this._cardsLoadId || token !== readStorage("auth_token", "")) return;
      const completed = new Set(plan.recently_completed_card_ids || []);
      if (!completed.size) return;
      this._completedCardIds = completed;
      const recommendation = this.data.latestRecommendation;
      const lightPlan = this.data.threeDayPlan;
      const cardIds = recommendation
        ? [...recommendation.cardIds.filter((id) => !completed.has(id)), ...recommendation.cardIds.filter((id) => completed.has(id))]
        : [];
      const cardById = {};
      if (recommendation) recommendation.cards.forEach((card) => { cardById[card.id] = card; });
      const cards = cardIds.map((id) => ({ ...cardById[id], recentlyCompleted: completed.has(id) })).filter((card) => card.id);
      const primaryCard = cards[0] || null;
      this.setData({
        latestRecommendation: recommendation
          ? {
              ...recommendation,
              cardIds,
              cards,
              primaryCard,
              stampText: recommendationStampText(primaryCard, recommendation.isFallback),
              cardIdsText: cardIds.slice(0, 3).join(","),
            }
          : null,
        threeDayPlan: lightPlan ? { ...lightPlan, days: planDays(lightPlan.days, completed) } : null,
      });
    } catch (error) {
      // 保留可用练习展示
    }
  },

  loadLatestRecommendation() {
    let recommendation = readStorage(LATEST_TRAINING_RECOMMENDATION_KEY, null);
    const availableList = this._availableCards || [];
    const available = new Map(availableList.map((card) => [card.id, card]));
    if (!recommendation || !Array.isArray(recommendation.cardIds) || !recommendation.cardIds.length) {
      this.setData({
        recommendationReasonOpen: false,
        latestRecommendation: buildFallbackRecommendation(availableList),
      });
      return;
    }
    const cardIds = recommendation.cardIds.filter((id) => available.has(id));
    if (!cardIds.length) {
      this.setData({
        recommendationReasonOpen: false,
        latestRecommendation: buildFallbackRecommendation(availableList),
      });
      return;
    }
    recommendation = { ...recommendation, cardIds, cards: cardIds.map((id) => available.get(id)) };
    const primaryCard = recommendation.cards[0] || null;
    const plan = readStorage(THREE_DAY_LIGHT_PLAN_KEY, null);
    const hasPlan = !!(plan && plan.sourceType === "assessment" && Array.isArray(plan.days) && plan.days.length);
    this.setData({
      recommendationReasonOpen: false,
      latestRecommendation: {
        ...recommendation,
        isFallback: false,
        cards: recommendation.cards.slice(0, 3),
        primaryCard,
        stampText: recommendationStampText(primaryCard, false),
        reasonRows: reasonRows(recommendation, hasPlan),
        cardIdsText: recommendation.cardIds.slice(0, 3).join(","),
        sourceLabel: recommendation.sourceTitle || "最近推荐",
      },
    });
  },

  loadThreeDayPlan() {
    let plan = readStorage(THREE_DAY_LIGHT_PLAN_KEY, null);
    if (!plan || plan.sourceType !== "assessment" || !Array.isArray(plan.days) || !plan.days.length) {
      this.setData({ threeDayPlan: null });
      return;
    }
    const available = new Map((this._availableCards || []).map((card) => [card.id, card]));
    const days = plan.days.filter((day) => available.has(day.cardId)).map((day) => ({ ...day, cardTitle: available.get(day.cardId).title }));
    if (!days.length) { this.setData({ threeDayPlan: null }); return; }
    plan = { ...plan, days: planDays(days.slice(0, 3), this._completedCardIds || new Set()) };
    this.setData({ threeDayPlan: plan });
  },

  openPlanDay(event) {
    const cardId = event.currentTarget.dataset.cardId || "";
    if (!cardId) {
      wx.showToast({ title: "这一天还没有对应训练卡。", icon: "none" });
      return;
    }
    navigateSafe(`/pages/task-detail/index?card_id=${encodeURIComponent(cardId)}&source=plan`);
  },

  openLatestRecommendation() {
    const recommendation = this.data.latestRecommendation;
    if (!recommendation || !recommendation.cardIdsText) {
      wx.showToast({ title: "还没有可用推荐，可先在下方挑一张练习卡。", icon: "none" });
      return;
    }
    navigateSafe(`/pages/task-detail/index?card_ids=${encodeURIComponent(recommendation.cardIdsText)}&source=recommendation`);
  },

  toggleRecommendationReason() {
    this.setData({ recommendationReasonOpen: !this.data.recommendationReasonOpen });
  },

  toggleLibrary() {
    this.setData({ libraryExpanded: !this.data.libraryExpanded });
  },

  openLibraryCategory(event) {
    const { ids, label } = event.currentTarget.dataset;
    if (!ids) return;
    navigateSafe(`/pages/task-detail/index?card_ids=${encodeURIComponent(ids)}&source=library&topic=${encodeURIComponent(label || "")}`);
  },

  openAssessment() {
    navigateSafe("/pages/assessment/index");
  },

  openPerfectionismTopic() {
    const clinical = canShowPendingClinicalContent();
    navigateSafe(clinical && clinical.allowed ? FLAGSHIP_SPECIALTY.topicUrl : PROGRAM_LIST_URL);
  },

  openPerfectionismWorkshop() {
    const clinical = canShowPendingClinicalContent();
    navigateSafe(clinical && clinical.allowed ? FLAGSHIP_SPECIALTY.workshopUrl : PROGRAM_LIST_URL);
  },

  openPerfectionismSelfCheck() {
    const clinical = canShowPendingClinicalContent();
    navigateSafe(clinical && clinical.allowed ? FLAGSHIP_SPECIALTY.selfCheckUrl : PROGRAM_LIST_URL);
  },

  openHotTopicsCards() {
    navigateSafe("/pages/hot-topics/index?tab=cards");
  },

  openPhraseFlipLibrary() {
    navigateSafe("/pages/hot-topics/index?tab=phrases");
  },

  openPersonalizedPlan() {
    navigateSafe("/subpackages/tools/pages/personalized-plan/index?tab=rhythm");
  },

  openProgramList() {
    navigateSafe(PROGRAM_LIST_URL);
  },

  openTherapeuticAssessment() {
    navigateSafe("/subpackages/ta/pages/therapeutic-assessment/index");
  },

  openCourses() {
    navigateSafe("/subpackages/pilot/pages/course/index");
  },
});
