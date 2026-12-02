// Author: Antigravity | Date: 2026-12-01 | Tool created by Antigravity
const LATEST_TRAINING_RECOMMENDATION_KEY = "safehome:latestTrainingRecommendation";
const THREE_DAY_LIGHT_PLAN_KEY = "safehome:threeDayLightPlan";
const { createSafeHomeApi } = require("../../services/api");
const { getAuthUser } = require("../../utils/authGuard");
const { groupTrainingLibrary } = require("../../utils/training-library");
const triageBundle = require("../../utils/generatedTriageClusters");

const api = createSafeHomeApi();

const PHRASE_PAGE_SIZE = 24;
const SWAP_PAGE_SIZE = 20;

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

function normalizePhraseScenes(rawScenes) {
  const list = Array.isArray(rawScenes) ? rawScenes : [];
  const seen = new Set(["全部"]);
  const scenes = [];
  list.forEach((item) => {
    const name = typeof item === "string"
      ? item.trim()
      : String((item && item.scene) || "").trim();
    if (name && !seen.has(name)) {
      seen.add(name);
      scenes.push(name);
    }
  });
  return scenes;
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

function filterCardsByCluster(cards, clusterId) {
  const list = Array.isArray(cards) ? cards : [];
  if (!clusterId || clusterId === "all") return list.slice(0, 8);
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
  return matched.slice(0, 8);
}

function recommendationMeta(card) {
  const minutes = card && Number(card.duration_minutes);
  return minutes > 0 ? `约 ${minutes} 分钟 · 今天只做第一步` : "今天只做第一步";
}

function reasonRows(recommendation, hasPlan) {
  const rows = [];
  if (recommendation.reason) rows.push({ label: "推荐理由", text: recommendation.reason });
  if (recommendation.todaySuggestion && !hasPlan) rows.push({ label: "今天可以这样做", text: recommendation.todaySuggestion });
  if (recommendation.longTermSuggestion) rows.push({ label: "长期方向", text: recommendation.longTermSuggestion });
  return rows;
}

function planDays(days, completed) {
  let currentAssigned = false;
  return days.map((day) => {
    const done = completed.has(day.cardId);
    const state = done ? "done" : currentAssigned ? "upcoming" : "current";
    if (!done) currentAssigned = true;
    return { ...day, kicker: `${day.title} · ${day.role}`, state };
  });
}

Page({
  data: {
    latestRecommendation: null,
    recommendationReasonOpen: false,
    threeDayPlan: null,
    clusterTabs: buildClusterTabs(),
    selectedClusterId: "all",
    filteredCards: [],
    libraryStages: [],
    libraryExpanded: false,
    cardsLoading: true,
    cardsError: "",

    // 250 句说法速查 / 急话换法（按需拉取，不塞主包）
    phraseOpen: false,
    phraseLoading: false,
    phraseError: "",
    phraseTab: "phrases", // phrases | swaps
    phraseScenes: ["全部"],
    selectedPhraseScene: "全部",
    phraseItems: [],
    swapItems: [],
    phraseTotalCount: 0,
    swapTotalCount: 0,
    phraseRemainingCount: 0,
    swapRemainingCount: 0,
  },

  onLoad() {
    this._disposed = false;
  },

  async loadAvailableCards() {
    const loadId = this._cardsLoadId = (this._cardsLoadId || 0) + 1;
    const token = readStorage("auth_token", "");
    this._availableCards = [];
    this._completedCardIds = new Set();
    if (this._disposed) return;
    this.setData({ cardsLoading: true, cardsError: "", filteredCards: [], libraryStages: [], latestRecommendation: null, threeDayPlan: null });
    try {
      const result = await api.listCards();
      if (this._disposed || loadId !== this._cardsLoadId || token !== readStorage("auth_token", "")) return;
      const cards = result.items || [];
      this._availableCards = cards;
      this.setData({
        cardsLoading: false,
        filteredCards: filterCardsByCluster(cards, this.data.selectedClusterId),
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
      this.setData({ filteredCards: [], libraryStages: [], latestRecommendation: null, threeDayPlan: null });
    }
  },

  onUnload() {
    this._disposed = true;
    this._cardsLoadId = (this._cardsLoadId || 0) + 1;
    this._phraseLoadId = (this._phraseLoadId || 0) + 1;
    this._availableCards = [];
  },

  async onShow() {
    this._disposed = false;
    await this.loadAvailableCards();
  },

  selectCluster(event) {
    const id = event.currentTarget.dataset.id || "all";
    if (id === this.data.selectedClusterId) return;
    this.setData({
      selectedClusterId: id,
      filteredCards: filterCardsByCluster(this._availableCards || [], id),
    });
  },

  openMicroCard(event) {
    const id = event.currentTarget.dataset.id || "";
    const title = event.currentTarget.dataset.title || "";
    if (!id) return;
    navigateSafe(`/pages/training-card/index?card_ids=${encodeURIComponent(id)}&source=library&topic=${encodeURIComponent(title)}`);
  },

  async togglePhraseDrawer() {
    const nextOpen = !this.data.phraseOpen;
    this.setData({ phraseOpen: nextOpen });
    if (nextOpen && !this._phrasesLoaded && !this.data.phraseLoading) {
      await this.loadPhraseLibrary("");
    }
  },

  retryPhraseLibrary() {
    const currentScene = this.data.selectedPhraseScene;
    this.loadPhraseLibrary(currentScene === "全部" ? "" : currentScene);
  },

  async loadPhraseLibrary(scene = "") {
    const sceneName = typeof scene === "string" ? scene.trim() : "";
    const loadId = this._phraseLoadId = (this._phraseLoadId || 0) + 1;
    if (this._disposed) return;
    this.setData({ phraseLoading: true, phraseError: "" });
    try {
      const res = await api.getPhraseLibrary(sceneName);
      if (this._disposed || loadId !== this._phraseLoadId) return;
      const extractedScenes = normalizePhraseScenes(res && res.scenes);
      const shouldReplaceScenes = !sceneName || (Array.isArray(this.data.phraseScenes) && this.data.phraseScenes.length <= 1);
      const scenes = shouldReplaceScenes && extractedScenes.length
        ? ["全部", ...extractedScenes]
        : this.data.phraseScenes;
      const phrases = Array.isArray(res && res.phrases) ? res.phrases : [];
      const swaps = Array.isArray(res && res.swaps) ? res.swaps : [];
      this._allPhrases = phrases;
      this._allSwaps = swaps;
      this._phraseLimit = PHRASE_PAGE_SIZE;
      this._swapLimit = SWAP_PAGE_SIZE;
      const visiblePhrases = phrases.slice(0, this._phraseLimit);
      const visibleSwaps = swaps.slice(0, this._swapLimit);
      this._phrasesLoaded = true;
      this.setData({
        phraseLoading: false,
        phraseScenes: scenes,
        phraseItems: visiblePhrases,
        swapItems: visibleSwaps,
        phraseTotalCount: phrases.length,
        swapTotalCount: swaps.length,
        phraseRemainingCount: Math.max(0, phrases.length - visiblePhrases.length),
        swapRemainingCount: Math.max(0, swaps.length - visibleSwaps.length),
      });
    } catch (error) {
      if (this._disposed || loadId !== this._phraseLoadId) return;
      this.setData({
        phraseLoading: false,
        phraseError: (error && error.message) || "说法速查暂时未能加载，请稍后重试。",
      });
    }
  },

  loadMorePhrases() {
    const all = Array.isArray(this._allPhrases) ? this._allPhrases : [];
    const nextLimit = (this._phraseLimit || PHRASE_PAGE_SIZE) + PHRASE_PAGE_SIZE;
    this._phraseLimit = nextLimit;
    const visible = all.slice(0, nextLimit);
    this.setData({
      phraseItems: visible,
      phraseRemainingCount: Math.max(0, all.length - visible.length),
    });
  },

  loadMoreSwaps() {
    const all = Array.isArray(this._allSwaps) ? this._allSwaps : [];
    const nextLimit = (this._swapLimit || SWAP_PAGE_SIZE) + SWAP_PAGE_SIZE;
    this._swapLimit = nextLimit;
    const visible = all.slice(0, nextLimit);
    this.setData({
      swapItems: visible,
      swapRemainingCount: Math.max(0, all.length - visible.length),
    });
  },

  switchPhraseTab(event) {
    const tab = event.currentTarget.dataset.tab === "swaps" ? "swaps" : "phrases";
    this.setData({ phraseTab: tab });
  },

  selectPhraseScene(event) {
    const scene = event.currentTarget.dataset.scene || "全部";
    if (scene === this.data.selectedPhraseScene) return;
    this.setData({ selectedPhraseScene: scene });
    this.loadPhraseLibrary(scene === "全部" ? "" : scene);
  },

  copyPhrase(event) {
    const text = String(event.currentTarget.dataset.text || "").trim();
    if (!text || typeof wx.setClipboardData !== "function") return;
    wx.setClipboardData({
      data: text,
      success: () => {
        if (typeof wx.showToast === "function") {
          wx.showToast({ title: "已复制这句话", icon: "none" });
        }
      },
      fail: () => {
        if (typeof wx.showToast === "function") {
          wx.showToast({ title: "复制失败，请长按手动复制", icon: "none" });
        }
      },
    });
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
          ? { ...recommendation, cardIds, cards, primaryCard, metaText: recommendationMeta(primaryCard), cardIdsText: cardIds.slice(0, 3).join(",") }
          : null,
        threeDayPlan: lightPlan ? { ...lightPlan, days: planDays(lightPlan.days, completed) } : null,
      });
    } catch (error) {
      // 保留可用练习展示
    }
  },

  loadLatestRecommendation() {
    let recommendation = readStorage(LATEST_TRAINING_RECOMMENDATION_KEY, null);
    if (!recommendation || !Array.isArray(recommendation.cardIds) || !recommendation.cardIds.length) {
      this.setData({ latestRecommendation: null });
      return;
    }
    const available = new Map((this._availableCards || []).map((card) => [card.id, card]));
    const cardIds = recommendation.cardIds.filter((id) => available.has(id));
    if (!cardIds.length) { this.setData({ latestRecommendation: null }); return; }
    recommendation = { ...recommendation, cardIds, cards: cardIds.map((id) => available.get(id)) };
    const primaryCard = recommendation.cards[0] || null;
    const plan = readStorage(THREE_DAY_LIGHT_PLAN_KEY, null);
    const hasPlan = !!(plan && plan.sourceType === "assessment" && Array.isArray(plan.days) && plan.days.length);
    this.setData({
      recommendationReasonOpen: false,
      latestRecommendation: {
        ...recommendation,
        cards: recommendation.cards.slice(0, 3),
        primaryCard,
        metaText: recommendationMeta(primaryCard),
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
    navigateSafe(`/pages/training-card/index?card_ids=${encodeURIComponent(cardId)}`);
  },

  openLatestRecommendation() {
    const recommendation = this.data.latestRecommendation;
    if (!recommendation || !recommendation.cardIdsText) {
      wx.showToast({ title: "还没有最近推荐，可以先完成一次测一测或情绪日记。", icon: "none" });
      return;
    }
    navigateSafe(`/pages/training-card/index?card_ids=${encodeURIComponent(recommendation.cardIdsText)}`);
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
    navigateSafe(`/pages/training-card/index?card_ids=${encodeURIComponent(ids)}&source=library&topic=${encodeURIComponent(label || "")}`);
  },

  openAssessment() {
    navigateSafe("/pages/assessment/index");
  },

  openPerfectionismWorkshop() {
    navigateSafe("/pages/training-card/index?mode=perfectionism");
  },

  openHotTopics() {
    navigateSafe("/pages/hot-topics/index");
  },

  openPersonalizedPlan() {
    navigateSafe("/subpackages/tools/pages/personalized-plan/index");
  },

  openProgramList() {
    navigateSafe("/subpackages/tools/pages/program-list/index");
  },
});
