const { createSafeHomeApi } = require("../../services/api");
const { isLoggedIn, captureAuthSession, isCurrentAuthSession } = require("../../utils/authGuard");
const { pathFor } = require("../../utils/contentRoute");
const { getUiThemeClass } = require("../../utils/uiTheme");
const { wrapText, drawAndExportLongImage } = require("../../utils/longImage");
const {
  FEATURED_CARDS_FALLBACK,
  getPerfectionismTopicReleaseState,
  loadTonightPhrases,
  saveTonightPhrase,
  replaceTonightPhrases,
  loadCustomSwapCards,
  saveCustomSwapCard,
  replaceCustomSwapCards,
  removeCustomSwapCard,
  loadSavedKnowledgeCardIds,
  toggleSavedKnowledgeCardId,
  replaceSavedKnowledgeCardIds,
  loadReadKnowledgeCardIds,
  markKnowledgeCardRead,
  replaceReadKnowledgeCardIds,
  pullPerfectionismCloudState,
  patchPerfectionismCloudFields,
} = require("../../utils/perfectionismFlow");
const { createGentleSpeaker, getPageGuide } = require("../../utils/companionGuides");
const triageBundle = require("../../utils/generatedTriageClusters");

const api = createSafeHomeApi();

function vibrateLight() {
  try {
    if (typeof wx !== "undefined" && typeof wx.vibrateShort === "function") {
      wx.vibrateShort({ type: "light" });
    }
  } catch (error) {}
}

function safeDecode(raw) {
  if (!raw) return "";
  try {
    return decodeURIComponent(String(raw));
  } catch (error) {
    return String(raw);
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

function previewImageSafe(options) {
  if (!options || typeof wx.previewImage !== "function") return;
  wx.previewImage({
    ...options,
    fail: () => {
      if (typeof wx.showToast === "function") {
        wx.showToast({ title: "图片预览未能打开，请稍后再试", icon: "none" });
      }
    },
  });
}

function buildIdMap(ids = []) {
  const map = {};
  (Array.isArray(ids) ? ids : []).forEach((id) => {
    if (id) map[id] = true;
  });
  return map;
}

const CLUSTER_KEYWORDS = {
  "CL-01": ["作业", "考分", "成绩", "错题", "学习", "拖延", "书写"],
  "CL-02": ["早晨", "出门", "迟到", "起床", "书包"],
  "CL-03": ["睡前", "手机", "屏幕", "电子", "熬夜", "作息"],
  "CL-04": ["顶嘴", "关门", "沟通", "倾听", "哭闹", "冲突", "青春期", "情绪"],
  "CL-05": ["班群", "通知", "比较", "面子", "公开", "羞耻", "评判"],
  "CL-06": ["分工", "伴侣", "长辈", "家务", "两头", "职场", "过载"],
  "CL-07": ["自责", "发火", "内疚", "完美", "苛责", "吼", "失控"],
};

const CLUSTER_COVER_STYLE = {
  "CL-01": { tone: "celadon", art: "/assets/art/journal-desk-lamp.svg" },
  "CL-02": { tone: "apricot", art: "/assets/art/journal-botanical-corner.svg" },
  "CL-03": { tone: "mist", art: "/assets/art/journal-teacup-steam.svg" },
  "CL-04": { tone: "sage", art: "/assets/art/journal-specimen-frame.svg" },
  "CL-05": { tone: "apricot", art: "/assets/art/journal-specimen-frame.svg" },
  "CL-06": { tone: "mist", art: "/assets/art/journal-teacup-steam.svg" },
  "CL-07": { tone: "celadon", art: "/assets/art/journal-botanical-corner.svg" },
};

const INTERNAL_CODE_RE = /\b(?:PBA|SCS|PRFQ|RSCA|HPLP|ERQ|DERS|GAD|PHQ|PSS|SA-\d+|K-\d{2,3}|E-\d{2,3}|CL-0[1-7]|LF-[A-E]|SC-\d+|L[0-3])\b[：:\s\u00b7-]*/g;

function sanitizeDisplayText(raw = "") {
  return String(raw || "").replace(INTERNAL_CODE_RE, "").replace(/\s{2,}/g, " ").trim();
}

function resolveCardClusterId(item = {}) {
  const explicit = String(item.cluster_id || "").trim().toUpperCase();
  if (/^CL-0[1-7]$/.test(explicit)) return explicit;
  const hay = `${item.scene || ""} ${item.title || ""} ${item.category || ""}`;
  for (const [cid, words] of Object.entries(CLUSTER_KEYWORDS)) {
    if (words.some((w) => hay.includes(w))) return cid;
  }
  return "CL-04";
}

function buildClusterTabs() {
  const clusters = Array.isArray(triageBundle.scene_clusters) ? triageBundle.scene_clusters : [];
  return [
    { id: "all", label: "全部" },
    ...clusters.map((item) => ({ id: item.cluster_id, label: item.button_label })),
  ];
}

const SOURCE_LABELS = {
  example: "示例故事",
  literature: "研究文献整理",
  ai_assisted: "AI 辅助生成",
  clinical_consensus: "专业共识整理",
};

function resolveSourceLabel(item = {}) {
  if (item.source_label) return item.source_label;
  if (item.is_example) return "示例故事";
  return SOURCE_LABELS[item.source_type] || "研究文献整理";
}

function stripOuterQuotes(raw = "") {
  return String(raw || "").trim().replace(/^[“「『"']+|[”」』"']+$/g, "").trim();
}

function extractReplyQuote(guide = "") {
  const text = String(guide || "").trim();
  if (!text) return "";
  const matches = text.match(/“([^”]{8,90})”/g);
  if (matches && matches.length) {
    return matches[matches.length - 1];
  }
  return text;
}

function extractTriggerNote(guide = "", replyQuote = "") {
  const text = String(guide || "").trim();
  if (!text) return "";
  const firstLine = text.split(/\r?\n/)[0].trim();
  const lead = firstLine.split(/[,，]?[\s]*(?:顺手接一句|温和接一句|平和接一句|可以稳住语气接一句|可以平实地接一句|可以直接承认|接一句)/)[0].trim();
  const clean = sanitizeDisplayText(lead.replace(/[：:]+$/, ""));
  if (!clean || clean === sanitizeDisplayText(replyQuote)) return "";
  return clean.length > 56 ? `${clean.slice(0, 55)}…` : clean;
}

function attachCardComparisons(cards = [], swaps = []) {
  const swapList = Array.isArray(swaps) ? swaps.filter((item) => item && item.scene && item.raw_phrase) : [];
  if (!swapList.length) return cards;
  const sceneBuckets = {};
  swapList.forEach((swap) => {
    if (!sceneBuckets[swap.scene]) sceneBuckets[swap.scene] = [];
    sceneBuckets[swap.scene].push(swap);
  });
  const sceneCursor = {};
  return cards.map((card) => {
    const bucket = sceneBuckets[card.scene];
    if (!bucket || !bucket.length) return card;
    const nextCardId = String(card.next_id || "").replace(/^card:/, "");
    const direct = nextCardId
      ? bucket.find((item) => Array.isArray(item.card_ids) && item.card_ids.includes(nextCardId))
      : null;
    const ordinal = sceneCursor[card.scene] || 0;
    sceneCursor[card.scene] = ordinal + 1;
    const picked = direct || bucket[ordinal % bucket.length];
    if (!picked) return card;
    const lessSay = sanitizeDisplayText(stripOuterQuotes(picked.raw_phrase));
    const sayInstead = card.replyQuoteClean || sanitizeDisplayText(stripOuterQuotes(picked.better_phrase));
    return {
      ...card,
      lessSay,
      replyQuoteClean: sayInstead,
    };
  });
}

function decorateCard(item = {}) {
  const rawCategory = item.category || "常见疑问";
  const categoryDisplay = sanitizeDisplayText(rawCategory === "知识卡" ? "常见疑问" : rawCategory) || "常见疑问";
  const deep = item.deep_read && typeof item.deep_read === "object" ? item.deep_read : {};
  const evidencePlain = sanitizeDisplayText(deep.evidence_plain || "");
  const replyQuote = sanitizeDisplayText(extractReplyQuote(deep.child_response_guide || ""));
  const replyQuoteClean = stripOuterQuotes(replyQuote);
  const triggerNote = extractTriggerNote(deep.child_response_guide || "", replyQuote);
  const tonightStep = sanitizeDisplayText(deep.tonight_micro_step || "");
  const handNote = sanitizeDisplayText(item.hand_note || "");
  const authorityText = sanitizeDisplayText(item.authority_source || "");
  const clusterId = resolveCardClusterId(item);
  const cover = CLUSTER_COVER_STYLE[clusterId] || CLUSTER_COVER_STYLE["CL-01"];
  return {
    ...item,
    clusterId,
    coverTone: cover.tone,
    coverArt: cover.art,
    scene: sanitizeDisplayText(item.scene || "日常陪伴") || "日常陪伴",
    title: sanitizeDisplayText(item.title || ""),
    category: rawCategory,
    categoryDisplay,
    coreBody: sanitizeDisplayText(item.body || ""),
    evidencePlain,
    replyQuote,
    replyQuoteClean,
    lessSay: "",
    triggerNote,
    handNote,
    tonightStep,
    authorityText,
    sourceLabel: resolveSourceLabel(item),
  };
}

function decorateStory(item = {}) {
  return {
    ...item,
    tag: item.tag || item.scene || "陪伴故事",
    readTime: item.read_time || item.readTime || "4 分钟阅读",
    usualResponse: item.usual_response || item.usualResponse || "",
    supportiveResponse: item.supportive_response || item.supportiveResponse || "",
    sourceLabel: resolveSourceLabel(item),
  };
}

function uniqueTags(items, key) {
  const tags = ["全部"];
  items.forEach((item) => {
    const val = item && item[key];
    if (val && !tags.includes(val)) tags.push(val);
  });
  return tags;
}

function filterPerfectionismTopicCards(cards = []) {
  return (Array.isArray(cards) ? cards : []).filter((item) => {
    if (!item) return false;
    const num = Number(String(item.id || "").replace(/^K-/, ""));
    return String(item.scene || "").includes("完美主义") || (Number.isFinite(num) && num >= 53 && num <= 64);
  });
}

function filterKnowledgeCards(cards, clusterId, query, savedOnly, savedMap) {
  const list = Array.isArray(cards) ? cards : [];
  let scoped = list;
  if (savedOnly) {
    scoped = scoped.filter((item) => item && savedMap && savedMap[item.id]);
  } else if (clusterId && clusterId !== "all") {
    scoped = scoped.filter((item) => item && item.clusterId === clusterId);
  }
  const kw = String(query || "").trim().toLowerCase();
  if (!kw) return scoped;
  return scoped.filter((item) => {
    if (!item) return false;
    const hay = `${item.title || ""} ${item.scene || ""} ${item.categoryDisplay || ""} ${item.coreBody || ""} ${item.replyQuote || ""}`.toLowerCase();
    return hay.includes(kw);
  });
}

function computeReaderNavState(visibleCards, selectedCard, savedMap) {
  const list = Array.isArray(visibleCards) ? visibleCards : [];
  const idx = selectedCard ? list.findIndex((item) => item && item.id === selectedCard.id) : -1;
  const prevCard = idx > 0 ? list[idx - 1] : null;
  const nextCard = idx >= 0 && idx < list.length - 1 ? list[idx + 1] : null;
  return {
    currentCardSaved: Boolean(selectedCard && savedMap && savedMap[selectedCard.id]),
    currentCardPositionText: idx >= 0 ? `第 ${idx + 1} / ${list.length} 篇` : "",
    hasPrevCard: Boolean(prevCard),
    hasNextCard: Boolean(nextCard),
    prevCardTitle: prevCard ? prevCard.title : "",
    nextCardTitle: nextCard ? nextCard.title : "",
  };
}

Page({
  data: {
    uiThemeClass: getUiThemeClass(),
    loading: true,
    errorMessage: "",
    boundaryNotice: "",
    standaloneTopicMode: false,
    topicCardReturnTarget: "topic",
    activeTab: "cards", // topic (standalone only) | cards | stories | phrases
    requestedId: "",
    // 养育完美主义专题
    topicGuide: getPageGuide("hot_topics_perfectionism"),
    topicFeaturedCards: FEATURED_CARDS_FALLBACK,
    topicCardCount: 12,
    topicSceneName: "养育完美主义",
    canShowBedtimeEntry: false,
    // 64 张知识卡画册 + 收藏 / 已读 / 搜索 / 连读
    cards: [],
    clusterTabs: buildClusterTabs(),
    activeClusterId: "all",
    cardSearchQuery: "",
    savedCardsOnly: false,
    savedCardIds: [],
    savedCardMap: {},
    readCardIds: [],
    readCardMap: {},
    visibleCards: [],
    selectedCard: null,
    cardReaderOpen: false,
    currentCardSaved: false,
    currentCardPositionText: "",
    hasPrevCard: false,
    hasNextCard: false,
    prevCardTitle: "",
    nextCardTitle: "",
    evidenceExpanded: false,
    posterEdition: "watercolor", // watercolor | celadon
    activePosterUrl: "",
    posterLoadError: false,
    // 陪伴故事
    stories: [],
    storyTags: ["全部"],
    activeStoryTag: "全部",
    visibleStories: [],
    selectedStory: null,
    nextSteps: [],
    // 说法速查
    phraseLoaded: false,
    phraseBoundary: "",
    phraseScenes: [],
    phraseSceneMeta: {},
    allPhrases: [],
    allSwaps: [],
    allVoices: [],
    activePhraseScene: "",
    currentSceneMeta: null,
    sceneSwaps: [],
    swapIndex: 0,
    swapIndexDisplay: "01",
    swapTotalDisplay: "01",
    currentSwap: null,
    swapFlipped: false,
    swapFlipping: false,
    swapSpeaking: false,
    swapSubtitle: "",
    tonightPhrases: [],
    currentSwapSaved: false,
    customSwapCards: [],
    customWorkshopOpen: false,
    customRawPhrase: "",
    customBetterPhrase: "",
    customSceneIndex: 0,
    customPhraseScene: "",
    customSuggestions: [],
    sceneVoices: [],
    voiceIndex: 0,
    currentVoice: null,
    sceneAllPhrases: [],
    scenePhraseTotal: 0,
    phraseGroups: ["全部"],
    activePhraseGroup: "全部",
    showAllScenePhrases: false,
    visibleScenePhrases: [],
    hiddenPhraseCount: 0,
    scenePhrasesPreview: [],
    // 分享长图
    shareCanvasHeight: 1200,
    exportingCard: false,
  },

  swapSpeaker: null,
  swapFlipTimer: null,
  cloudSyncTimer: null,

  onLoad(options = {}) {
    this._disposed = false;
    this.swapSpeaker = createGentleSpeaker();
    const mode = String((options && options.mode) || "").trim().toLowerCase();
    const rawTab = String((options && options.tab) || "").trim().toLowerCase();
    const standaloneTopicMode = mode === "standalone" || mode === "perfectionism_topic" || rawTab === "topic";
    const libraryTabs = ["cards", "stories", "phrases"];
    const requestedId = safeDecode(options.id || "");
    const activeTab = standaloneTopicMode
      ? "topic"
      : (libraryTabs.includes(rawTab) ? rawTab : (requestedId ? "stories" : "cards"));
    const savedIds = loadSavedKnowledgeCardIds();
    const readIds = loadReadKnowledgeCardIds();
    this.setData({
      uiThemeClass: getUiThemeClass(),
      standaloneTopicMode,
      canShowBedtimeEntry: Boolean(getPerfectionismTopicReleaseState().allowed),
      topicCardReturnTarget: "topic",
      activeTab,
      requestedId,
      savedCardIds: savedIds,
      savedCardMap: buildIdMap(savedIds),
      readCardIds: readIds,
      readCardMap: buildIdMap(readIds),
    });
    if (typeof wx !== "undefined" && typeof wx.setNavigationBarTitle === "function") {
      wx.setNavigationBarTitle({
        title: standaloneTopicMode ? "松动完美" : "家长内容库",
        fail: () => {},
      });
    }
    this.loadLibrary();
  },

  computeScopedCards(cards, savedMap) {
    if (this.data.standaloneTopicMode) {
      const topicList = filterPerfectionismTopicCards(cards);
      return topicList.length ? topicList : (Array.isArray(cards) ? cards : []);
    }
    return filterKnowledgeCards(
      cards,
      this.data.activeClusterId,
      this.data.cardSearchQuery,
      this.data.savedCardsOnly,
      savedMap,
    );
  },

  onShow() {
    this.clearCloudSyncTimer();
    const savedIds = loadSavedKnowledgeCardIds();
    const readIds = loadReadKnowledgeCardIds();
    const savedMap = buildIdMap(savedIds);
    const readMap = buildIdMap(readIds);
    const visibleCards = this.computeScopedCards(this.data.cards, savedMap);
    const readerNav = computeReaderNavState(visibleCards, this.data.selectedCard, savedMap);
    this.setData({
      uiThemeClass: getUiThemeClass(),
      canShowBedtimeEntry: Boolean(getPerfectionismTopicReleaseState().allowed),
      customWorkshopOpen: false,
      customRawPhrase: "",
      customBetterPhrase: "",
      savedCardIds: savedIds,
      savedCardMap: savedMap,
      readCardIds: readIds,
      readCardMap: readMap,
      ...(this.data.cards.length ? { visibleCards, ...readerNav } : {}),
    });
    this.refreshSwapCards();
    this.syncCollectionsFromCloud();
  },

  onHide() {
    this.clearCloudSyncTimer();
    this.stopSwapMedia();
  },

  onUnload() {
    this._disposed = true;
    this._libraryLoadId = (this._libraryLoadId || 0) + 1;
    this._nextStepsLoadId = (this._nextStepsLoadId || 0) + 1;
    this.clearCloudSyncTimer();
    this.stopSwapMedia();
  },

  clearCloudSyncTimer() {
    if (this.cloudSyncTimer) {
      clearTimeout(this.cloudSyncTimer);
      this.cloudSyncTimer = null;
    }
  },

  stopSwapMedia() {
    if (this.swapFlipTimer) {
      clearTimeout(this.swapFlipTimer);
      this.swapFlipTimer = null;
    }
    if (this.swapSpeaker) {
      if (this._disposed) {
        this.swapSpeaker.stop();
        return;
      }
      this.swapSpeaker.stop((state) => {
        if (this._disposed) return;
        this.setData({ swapSpeaking: state.speaking, swapSubtitle: state.subtitle });
      });
    }
  },

  async syncCollectionsFromCloud() {
    if (!isLoggedIn() || typeof api.getPerfectionismState !== "function" || this._cloudPulling || this._disposed) {
      return;
    }
    const session = captureAuthSession();
    this._cloudPulling = true;
    try {
      const result = await pullPerfectionismCloudState(api);
      if (this._disposed || !isCurrentAuthSession(session) || !result || !result.state) return;
      const remote = result.state;
      let changed = false;
      if (Array.isArray(remote.custom_swaps)) {
        const localSwaps = loadCustomSwapCards();
        const mergedMap = new Map();
        [...localSwaps, ...remote.custom_swaps].forEach((item) => {
          if (item && item.id && !mergedMap.has(item.id)) mergedMap.set(item.id, item);
        });
        replaceCustomSwapCards(Array.from(mergedMap.values()));
        changed = true;
      }
      if (Array.isArray(remote.tonight_phrases)) {
        const mergedPhrases = [...loadTonightPhrases(), ...remote.tonight_phrases];
        replaceTonightPhrases(mergedPhrases);
        changed = true;
      }
      let nextSaved = loadSavedKnowledgeCardIds();
      if (Array.isArray(remote.saved_knowledge_card_ids)) {
        nextSaved = replaceSavedKnowledgeCardIds([...nextSaved, ...remote.saved_knowledge_card_ids]);
        changed = true;
      }
      let nextRead = loadReadKnowledgeCardIds();
      if (Array.isArray(remote.read_knowledge_card_ids)) {
        nextRead = replaceReadKnowledgeCardIds([...nextRead, ...remote.read_knowledge_card_ids]);
        changed = true;
      }
      if (!changed || this._disposed || !isCurrentAuthSession(session)) return;
      const savedMap = buildIdMap(nextSaved);
      const readMap = buildIdMap(nextRead);
      const visibleCards = this.computeScopedCards(this.data.cards, savedMap);
      this.setData({
        savedCardIds: nextSaved,
        savedCardMap: savedMap,
        readCardIds: nextRead,
        readCardMap: readMap,
        ...(this.data.cards.length ? { visibleCards, ...computeReaderNavState(visibleCards, this.data.selectedCard, savedMap) } : {}),
      });
      this.refreshSwapCards();
    } catch (error) {
      // 网络离线时保留本机兜底，不干扰阅读与翻卡
    } finally {
      this._cloudPulling = false;
    }
  },

  scheduleCollectionCloudSync(partialFields = {}, overrideKeys = []) {
    if (!isLoggedIn() || typeof api.savePerfectionismState !== "function" || this._disposed) {
      return;
    }
    this._pendingCloudPatch = { ...(this._pendingCloudPatch || {}), ...partialFields };
    this._pendingOverrideKeys = [...new Set([...(this._pendingOverrideKeys || []), ...overrideKeys])];
    this.clearCloudSyncTimer();
    const session = captureAuthSession();
    this.cloudSyncTimer = setTimeout(() => {
      this.cloudSyncTimer = null;
      if (this._disposed || !isCurrentAuthSession(session)) return;
      const patch = this._pendingCloudPatch || {};
      const overrides = this._pendingOverrideKeys || [];
      this._pendingCloudPatch = null;
      this._pendingOverrideKeys = [];
      patchPerfectionismCloudFields(api, patch, overrides).catch(() => null);
    }, 600);
  },

  async loadLibrary() {
    const loadId = this._libraryLoadId = (this._libraryLoadId || 0) + 1;
    if (this._disposed) return;
    this.setData({ loading: true, errorMessage: "" });
    try {
      const [payload, phrasePayload] = await Promise.all([
        api.getContentLibrary(),
        api.getPhraseLibrary().catch(() => null),
      ]);
      if (this._disposed || loadId !== this._libraryLoadId) return;
      const allSwaps = (phrasePayload && Array.isArray(phrasePayload.swaps) ? phrasePayload.swaps : []);
      const cards = attachCardComparisons(
        ((payload && payload.knowledge_cards) || []).map(decorateCard),
        allSwaps,
      );
      const stories = ((payload && payload.stories) || []).map(decorateStory);
      const storyTags = uniqueTags(stories, "tag");

      const reqId = this.data.requestedId;
      const isStandalone = Boolean(this.data.standaloneTopicMode);
      const matchedStory = !isStandalone && reqId ? stories.find((item) => item.id === reqId) : null;
      const matchedCard = !matchedStory && reqId ? cards.find((item) => item.id === reqId) : null;

      let activeTab = this.data.activeTab;
      if (isStandalone) {
        activeTab = matchedCard ? "cards" : "topic";
      } else if (matchedStory) {
        activeTab = "stories";
      } else if (matchedCard) {
        activeTab = "cards";
      } else if (!cards.length && stories.length && activeTab === "cards") {
        activeTab = "stories";
      }

      const savedIds = loadSavedKnowledgeCardIds();
      let readIds = loadReadKnowledgeCardIds();
      if (matchedCard && matchedCard.id) {
        readIds = markKnowledgeCardRead(matchedCard.id);
      }
      const savedMap = buildIdMap(savedIds);
      const readMap = buildIdMap(readIds);

      const perfectionismCards = filterPerfectionismTopicCards(cards);
      const activeClusterId = matchedCard ? matchedCard.clusterId : "all";
      const visibleCards = isStandalone
        ? (perfectionismCards.length ? perfectionismCards : cards)
        : filterKnowledgeCards(cards, activeClusterId, "", false, savedMap);
      const selectedCard = matchedCard || visibleCards[0] || cards[0] || null;
      const readerNav = computeReaderNavState(visibleCards, selectedCard, savedMap);

      const activeStoryTag = matchedStory ? matchedStory.tag : "全部";
      const visibleStories = activeStoryTag === "全部" ? stories : stories.filter((item) => item.tag === activeStoryTag);
      const selectedStory = matchedStory || visibleStories[0] || stories[0] || null;

      const rawScenes = (phrasePayload && Array.isArray(phrasePayload.scenes) ? phrasePayload.scenes : []);
      const phraseScenes = rawScenes
        .map((s) => (typeof s === "string" ? s.trim() : String((s && s.scene) || "").trim()))
        .filter(Boolean);
      const phraseSceneMeta = {};
      rawScenes.forEach((s) => {
        if (s && typeof s === "object" && s.scene) phraseSceneMeta[s.scene] = s;
      });
      const allPhrases = (phrasePayload && Array.isArray(phrasePayload.phrases) ? phrasePayload.phrases : []);
      const allVoices = (phrasePayload && Array.isArray(phrasePayload.parent_voices) ? phrasePayload.parent_voices : []);
      const firstPhraseScene = phraseScenes[0] || "";

      const topicSceneName = (perfectionismCards[0] && perfectionismCards[0].scene) || "养育完美主义";
      const topicFeaturedCards = perfectionismCards.length >= 3
        ? perfectionismCards.slice(0, 3).map((item) => ({
            id: item.id,
            title: item.title,
            subtitle: item.categoryDisplay || "专题知识卡",
          }))
        : FEATURED_CARDS_FALLBACK;

      this.setData({
        loading: false,
        boundaryNotice: (payload && payload.boundary_notice) || "",
        activeTab,
        topicFeaturedCards,
        topicCardCount: perfectionismCards.length || 12,
        topicSceneName,
        cards,
        activeClusterId,
        savedCardIds: savedIds,
        savedCardMap: savedMap,
        readCardIds: readIds,
        readCardMap: readMap,
        visibleCards,
        selectedCard,
        cardReaderOpen: Boolean(matchedCard),
        ...readerNav,
        evidenceExpanded: false,
        activePosterUrl: this.resolvePosterUrl(selectedCard, this.data.posterEdition),
        posterLoadError: false,
        stories,
        storyTags,
        activeStoryTag,
        visibleStories,
        selectedStory,
        phraseLoaded: Boolean(phraseScenes.length),
        phraseBoundary: (phrasePayload && phrasePayload.boundary_notice) || "",
        phraseScenes,
        phraseSceneMeta,
        allPhrases,
        allSwaps,
        allVoices,
      });

      if (firstPhraseScene) {
        this.applyPhraseScene(firstPhraseScene);
      }

      if (activeTab === "stories" && selectedStory) {
        this.loadNextSteps(selectedStory.id);
      } else {
        this.setData({ nextSteps: [] });
      }
      this.syncCollectionsFromCloud();
    } catch (error) {
      if (this._disposed || loadId !== this._libraryLoadId) return;
      this.setData({
        loading: false,
        errorMessage: (error && error.message) || "内容库暂时没能加载，请检查网络后重试。",
      });
    }
  },

  padTwo(n) {
    return String(Math.max(1, Number(n) || 1)).padStart(2, "0");
  },

  resolvePosterUrl(card, edition = "watercolor") {
    if (!card || !card.id || typeof api.buildPosterImageUrl !== "function") return "";
    return api.buildPosterImageUrl(edition, card.id);
  },

  computeVisiblePhrases(scenePhrases, group = "全部", showAll = false) {
    const filtered = group === "全部"
      ? scenePhrases
      : scenePhrases.filter((it) => it && it.group === group);
    const limit = showAll ? filtered.length : 4;
    const visible = filtered.slice(0, limit);
    return {
      visibleScenePhrases: visible,
      hiddenPhraseCount: Math.max(0, filtered.length - visible.length),
      scenePhrasesPreview: visible,
    };
  },

  applyPhraseScene(scene) {
    this.stopSwapMedia();
    const meta = this.data.phraseSceneMeta[scene] || null;
    const voices = this.data.allVoices.filter((it) => it.scene === scene);
    const sceneAllPhrases = this.data.allPhrases.filter((it) => it.scene === scene);
    const phraseGroups = uniqueTags(sceneAllPhrases, "group");
    const slice = this.computeVisiblePhrases(sceneAllPhrases, "全部", false);
    this.setData({
      activePhraseScene: scene,
      currentSceneMeta: meta,
      customSceneIndex: Math.max(0, this.data.phraseScenes.indexOf(scene)),
      customPhraseScene: scene,
      customSuggestions: this.buildCustomSuggestions(scene),
      sceneVoices: voices,
      voiceIndex: 0,
      currentVoice: voices[0] || null,
      sceneAllPhrases,
      scenePhraseTotal: sceneAllPhrases.length,
      phraseGroups,
      activePhraseGroup: "全部",
      showAllScenePhrases: false,
      ...slice,
    });
    this.refreshSwapCards();
  },

  refreshSwapCards() {
    this.stopSwapMedia();
    const customSwapCards = loadCustomSwapCards();
    const scene = this.data.activePhraseScene;
    const swaps = [
      ...customSwapCards.filter((item) => item.scene === scene),
      ...this.data.allSwaps.filter((item) => item.scene === scene),
    ];
    const savedList = loadTonightPhrases();
    const firstSwap = swaps[0] || null;
    this.setData({
      customSwapCards,
      sceneSwaps: swaps,
      swapIndex: 0,
      swapIndexDisplay: this.padTwo(1),
      swapTotalDisplay: this.padTwo(swaps.length),
      currentSwap: firstSwap,
      swapFlipped: false,
      swapFlipping: false,
      tonightPhrases: savedList,
      currentSwapSaved: Boolean(firstSwap && savedList.includes(firstSwap.better_phrase)),
    });
  },

  buildCustomSuggestions(scene) {
    const phrases = this.data.allPhrases.filter((item) => item.scene === scene).map((item) => item.text);
    const swaps = this.data.allSwaps.filter((item) => item.scene === scene).map((item) => item.better_phrase);
    return [...new Set([...phrases, ...swaps].map((text) => String(text || "").trim()).filter(Boolean))].slice(0, 4);
  },

  toggleCustomWorkshop() {
    const scene = this.data.activePhraseScene;
    this.setData({
      customWorkshopOpen: !this.data.customWorkshopOpen,
      customSceneIndex: Math.max(0, this.data.phraseScenes.indexOf(scene)),
      customPhraseScene: scene,
      customSuggestions: this.buildCustomSuggestions(scene),
    });
  },

  onCustomRawPhraseInput(event) {
    this.setData({ customRawPhrase: event.detail.value });
  },

  onCustomBetterPhraseInput(event) {
    this.setData({ customBetterPhrase: event.detail.value });
  },

  onCustomSceneChange(event) {
    const index = Number(event.detail.value);
    const scene = this.data.phraseScenes[index];
    if (!scene) return;
    this.setData({
      customSceneIndex: index,
      customPhraseScene: scene,
      customBetterPhrase: "",
      customSuggestions: this.buildCustomSuggestions(scene),
    });
  },

  selectCustomSuggestion(event) {
    this.setData({ customBetterPhrase: event.currentTarget.dataset.text });
  },

  generateCustomSwap() {
    const rawPhrase = this.data.customRawPhrase.trim();
    const betterPhrase = this.data.customBetterPhrase.trim();
    if (!rawPhrase || !betterPhrase) {
      wx.showToast({ title: "请先写下气话和想换成的说法", icon: "none" });
      return;
    }
    const scene = this.data.customPhraseScene || this.data.activePhraseScene;
    if (!this.data.phraseScenes.includes(scene)) return;
    const nextCustomSwaps = saveCustomSwapCard({ scene, raw_phrase: rawPhrase, better_phrase: betterPhrase });
    this.setData({ customRawPhrase: "", customBetterPhrase: "", customWorkshopOpen: false });
    this.applyPhraseScene(scene);
    this.scheduleCollectionCloudSync({ custom_swaps: nextCustomSwaps }, ["custom_swaps"]);
  },

  deleteCurrentCustomSwap() {
    const swap = this.data.currentSwap;
    if (!swap || !swap.isCustom) return;
    const nextCustomSwaps = removeCustomSwapCard(swap.id);
    this.refreshSwapCards();
    this.scheduleCollectionCloudSync({ custom_swaps: nextCustomSwaps }, ["custom_swaps"]);
  },

  selectPhraseGroup(event) {
    const group = event.currentTarget.dataset.group || "全部";
    const slice = this.computeVisiblePhrases(this.data.sceneAllPhrases || [], group, false);
    this.setData({
      activePhraseGroup: group,
      showAllScenePhrases: false,
      ...slice,
    });
  },

  toggleExpandPhrases() {
    const nextShowAll = !this.data.showAllScenePhrases;
    const slice = this.computeVisiblePhrases(
      this.data.sceneAllPhrases || [],
      this.data.activePhraseGroup || "全部",
      nextShowAll,
    );
    this.setData({
      showAllScenePhrases: nextShowAll,
      ...slice,
    });
  },

  copyPhrase(event) {
    const text = String(event.currentTarget.dataset.text || "").trim();
    if (!text) return;
    vibrateLight();
    if (typeof wx.setClipboardData === "function") {
      wx.setClipboardData({
        data: text,
        success: () => {
          if (typeof wx.showToast === "function") {
            wx.showToast({ title: "已复制这句温和说法", icon: "none" });
          }
        },
        fail: () => {
          if (typeof wx.showToast === "function") {
            wx.showToast({ title: "复制失败，请长按手动复制", icon: "none" });
          }
        },
      });
    }
  },

  switchPosterEdition(event) {
    const edition = event.currentTarget.dataset.edition === "celadon" ? "celadon" : "watercolor";
    if (edition === this.data.posterEdition) return;
    this.setData({
      posterEdition: edition,
      activePosterUrl: this.resolvePosterUrl(this.data.selectedCard, edition),
      posterLoadError: false,
    });
  },

  onPosterImageError() {
    this.setData({ posterLoadError: true });
  },

  previewKnowledgePosters() {
    const card = this.data.selectedCard;
    if (!card || this.data.posterLoadError) return;
    const wcUrl = this.resolvePosterUrl(card, "watercolor");
    const celUrl = this.resolvePosterUrl(card, "celadon");
    const current = this.data.posterEdition === "celadon" ? celUrl : wcUrl;
    const urls = [wcUrl, celUrl].filter(Boolean);
    if (urls.length) {
      previewImageSafe({ current: current || urls[0], urls });
    }
  },

  saveActivePoster() {
    const url = this.data.activePosterUrl;
    if (!url || this.data.posterLoadError || typeof wx.downloadFile !== "function") {
      this.exportKnowledgeCard();
      return;
    }
    if (this.data.exportingCard) return;
    this.setData({ exportingCard: true });
    wx.downloadFile({
      url,
      success: (res) => {
        if (this._disposed) return;
        if (res && res.statusCode === 200 && res.tempFilePath) {
          if (typeof wx.saveImageToPhotosAlbum === "function") {
            wx.saveImageToPhotosAlbum({
              filePath: res.tempFilePath,
              success: () => {
                if (this._disposed) return;
                this.setData({ exportingCard: false });
                wx.showToast({ title: "已保存海报到相册", icon: "success" });
              },
              fail: () => {
                if (this._disposed) return;
                this.setData({ exportingCard: false });
                wx.showToast({ title: "请长按大图保存", icon: "none" });
                this.previewKnowledgePosters();
              },
            });
            return;
          }
        }
        this.setData({ exportingCard: false });
        this.exportKnowledgeCard();
      },
      fail: () => {
        if (this._disposed) return;
        this.setData({ exportingCard: false });
        this.exportKnowledgeCard();
      },
    });
  },

  switchTab(event) {
    if (this.data.standaloneTopicMode) return;
    const tab = event.currentTarget.dataset.tab;
    const allowedLibraryTabs = ["cards", "stories", "phrases"];
    if (!allowedLibraryTabs.includes(tab) || tab === this.data.activeTab) return;
    this.stopSwapMedia();
    this.setData({ activeTab: tab });
    if (tab === "stories" && this.data.selectedStory) {
      this.loadNextSteps(this.data.selectedStory.id);
    } else {
      this.setData({ nextSteps: [] });
    }
  },

  applyCardListFilter(clusterId, query, savedOnly) {
    const savedMap = this.data.savedCardMap || {};
    const visibleCards = filterKnowledgeCards(this.data.cards, clusterId, query, savedOnly, savedMap);
    const nextCard = visibleCards[0] || null;
    this.setData({
      activeClusterId: clusterId,
      cardSearchQuery: query,
      savedCardsOnly: savedOnly,
      visibleCards,
      selectedCard: nextCard,
      cardReaderOpen: false,
      ...computeReaderNavState(visibleCards, nextCard, savedMap),
      evidenceExpanded: false,
      activePosterUrl: this.resolvePosterUrl(nextCard, this.data.posterEdition),
      posterLoadError: false,
    });
  },

  onCardSearchInput(event) {
    const query = String((event && event.detail && event.detail.value) || "");
    this.applyCardListFilter(this.data.activeClusterId, query, this.data.savedCardsOnly);
  },

  clearCardSearch() {
    this.applyCardListFilter(this.data.activeClusterId, "", this.data.savedCardsOnly);
  },

  selectClusterFilter(event) {
    const clusterId = event.currentTarget.dataset.clusterId || "all";
    this.applyCardListFilter(clusterId, this.data.cardSearchQuery, false);
  },

  toggleSavedCardsOnly() {
    this.applyCardListFilter(this.data.activeClusterId, this.data.cardSearchQuery, !this.data.savedCardsOnly);
  },

  selectTag(event) {
    const tag = event.currentTarget.dataset.tag || "全部";
    if (this.data.activeTab === "phrases") {
      this.applyPhraseScene(tag);
      return;
    }
    const visibleStories = tag === "全部" ? this.data.stories : this.data.stories.filter((item) => item.tag === tag);
    const selectedStory = visibleStories[0] || this.data.stories[0] || null;
    this.setData({
      activeStoryTag: tag,
      visibleStories,
      selectedStory,
    });
    if (selectedStory) this.loadNextSteps(selectedStory.id);
  },

  toggleSwapFlip() {
    if (this.data.swapFlipping || this._disposed) return;
    this.stopSwapMedia();
    vibrateLight();
    const targetFlipped = !this.data.swapFlipped;
    this.setData({ swapFlipping: true });
    this.swapFlipTimer = setTimeout(() => {
      if (this._disposed) {
        this.swapFlipTimer = null;
        return;
      }
      this.setData({ swapFlipped: targetFlipped }, () => {
        if (this._disposed) {
          this.swapFlipTimer = null;
          return;
        }
        this.swapFlipTimer = setTimeout(() => {
          this.swapFlipTimer = null;
          if (this._disposed) return;
          this.setData({ swapFlipping: false });
        }, 30);
      });
    }, 170);
  },

  toggleSwapReadAlong() {
    const swap = this.data.currentSwap;
    if (!swap || !swap.better_phrase || this._disposed) return;
    if (!this.swapSpeaker) this.swapSpeaker = createGentleSpeaker();
    if (this.data.swapSpeaking) {
      this.swapSpeaker.stop((state) => {
        if (this._disposed) return;
        this.setData({ swapSpeaking: state.speaking, swapSubtitle: state.subtitle });
      });
      return;
    }
    if (!this.data.swapFlipped) {
      this.setData({ swapFlipped: true });
    }
    const audioUrl = swap.audio_url && typeof api.buildMediaUrl === "function"
      ? api.buildMediaUrl(swap.audio_url)
      : (swap.audio_url || "");
    const readText = `先停三秒，放轻语气试着这样说。${swap.better_phrase}`;
    this.swapSpeaker.play({
      audioUrl,
      text: readText,
      onStateChange: (state) => {
        if (this._disposed) return;
        this.setData({
          swapSpeaking: Boolean(state.speaking),
          swapSubtitle: state.subtitle || "",
        });
      },
    });
  },

  saveCurrentSwapTonight() {
    const swap = this.data.currentSwap;
    if (!swap || !swap.better_phrase) return;
    vibrateLight();
    const next = saveTonightPhrase(swap.better_phrase);
    this.setData({
      tonightPhrases: next,
      currentSwapSaved: true,
    });
    this.scheduleCollectionCloudSync({ tonight_phrases: next }, ["tonight_phrases"]);
    wx.showToast({ title: "已收藏为今晚想试的一句", icon: "none" });
  },

  nextSwap() {
    const list = this.data.sceneSwaps || [];
    if (list.length <= 1) return;
    this.stopSwapMedia();
    const nextIdx = (this.data.swapIndex + 1) % list.length;
    const nextSwap = list[nextIdx];
    const saved = this.data.tonightPhrases || [];
    this.setData({
      swapIndex: nextIdx,
      swapIndexDisplay: this.padTwo(nextIdx + 1),
      currentSwap: nextSwap,
      swapFlipped: false,
      swapFlipping: false,
      currentSwapSaved: Boolean(nextSwap && saved.includes(nextSwap.better_phrase)),
    });
  },

  nextVoice() {
    const list = this.data.sceneVoices || [];
    if (list.length <= 1) return;
    const nextIdx = (this.data.voiceIndex + 1) % list.length;
    this.setData({ voiceIndex: nextIdx, currentVoice: list[nextIdx] });
  },

  openReaderForCard(selectedCard) {
    if (!selectedCard) return;
    const nextReadIds = markKnowledgeCardRead(selectedCard.id);
    const readMap = buildIdMap(nextReadIds);
    const nav = computeReaderNavState(this.data.visibleCards, selectedCard, this.data.savedCardMap);
    this.setData({
      selectedCard,
      cardReaderOpen: true,
      readCardIds: nextReadIds,
      readCardMap: readMap,
      ...nav,
      evidenceExpanded: false,
      activePosterUrl: this.resolvePosterUrl(selectedCard, this.data.posterEdition),
      posterLoadError: false,
    }, () => {
      if (typeof wx.pageScrollTo === "function") wx.pageScrollTo({ scrollTop: 0, duration: 220 });
    });
    this.scheduleCollectionCloudSync({ read_knowledge_card_ids: nextReadIds });
  },

  selectCard(event) {
    const id = event.currentTarget.dataset.id;
    const selectedCard = this.data.cards.find((item) => item.id === id);
    this.openReaderForCard(selectedCard);
  },

  toggleSaveCurrentCard() {
    const card = this.data.selectedCard;
    if (!card || !card.id) return;
    vibrateLight();
    const result = toggleSavedKnowledgeCardId(card.id);
    const savedMap = buildIdMap(result.ids);
    const visibleCards = this.data.savedCardsOnly
      ? filterKnowledgeCards(this.data.cards, this.data.activeClusterId, this.data.cardSearchQuery, true, savedMap)
      : this.data.visibleCards;
    this.setData({
      savedCardIds: result.ids,
      savedCardMap: savedMap,
      visibleCards,
      ...computeReaderNavState(visibleCards, card, savedMap),
    });
    this.scheduleCollectionCloudSync({ saved_knowledge_card_ids: result.ids }, ["saved_knowledge_card_ids"]);
    wx.showToast({ title: result.saved ? "已收藏这篇知识卡" : "已取消收藏", icon: "none" });
  },

  openPrevCard() {
    const list = this.data.visibleCards || [];
    const current = this.data.selectedCard;
    if (!current) return;
    const idx = list.findIndex((item) => item && item.id === current.id);
    if (idx > 0) this.openReaderForCard(list[idx - 1]);
  },

  openNextCard() {
    const list = this.data.visibleCards || [];
    const current = this.data.selectedCard;
    if (!current) return;
    const idx = list.findIndex((item) => item && item.id === current.id);
    if (idx >= 0 && idx < list.length - 1) this.openReaderForCard(list[idx + 1]);
  },

  closeCardReader() {
    if (this.data.standaloneTopicMode && this.data.topicCardReturnTarget === "topic") {
      this.setData({
        activeTab: "topic",
        cardReaderOpen: false,
        evidenceExpanded: false,
      });
      return;
    }
    this.setData({ cardReaderOpen: false, evidenceExpanded: false });
  },

  backToStandaloneTopic() {
    if (!this.data.standaloneTopicMode) return;
    this.setData({
      activeTab: "topic",
      cardReaderOpen: false,
      topicCardReturnTarget: "topic",
      evidenceExpanded: false,
    }, () => {
      if (typeof wx.pageScrollTo === "function") wx.pageScrollTo({ scrollTop: 0, duration: 220 });
    });
  },

  toggleEvidenceExpanded() {
    this.setData({ evidenceExpanded: !this.data.evidenceExpanded });
  },

  selectStory(event) {
    const id = event.currentTarget.dataset.id;
    const selectedStory = this.data.stories.find((item) => item.id === id);
    if (!selectedStory) return;
    this.setData({ selectedStory }, () => {
      if (typeof wx.pageScrollTo === "function") wx.pageScrollTo({ selector: ".topic-breakdown", duration: 280 });
    });
    this.loadNextSteps(selectedStory.id);
  },

  loadNextSteps(storyId) {
    const reqId = this._nextStepsLoadId = (this._nextStepsLoadId || 0) + 1;
    if (!storyId) {
      if (!this._disposed) this.setData({ nextSteps: [] });
      return;
    }
    api.getContentMapNextStep(`story:${storyId}`)
      .then((res) => {
        if (this._disposed || reqId !== this._nextStepsLoadId) return;
        if (this.data.selectedStory && this.data.selectedStory.id === storyId) {
          this.setData({ nextSteps: (res && Array.isArray(res.next) ? res.next : []) });
        }
      })
      .catch(() => {
        if (this._disposed || reqId !== this._nextStepsLoadId) return;
        if (this.data.selectedStory && this.data.selectedStory.id === storyId) {
          this.setData({ nextSteps: [] });
        }
      });
  },

  openNextStepTarget(event) {
    const nextId = event.currentTarget.dataset.nextId || "";
    const url = pathFor(nextId);
    if (url) {
      navigateSafe(url);
      return;
    }
    switchTabSafe("/pages/training/index");
  },

  openCardById(event) {
    const cardId = event.currentTarget.dataset.cardId || "";
    if (!cardId) return;
    const url = pathFor(`card:${cardId}`);
    if (url) {
      navigateSafe(url);
      return;
    }
    switchTabSafe("/pages/training/index");
  },

  exportKnowledgeCard() {
    const card = this.data.selectedCard;
    if (!card || this.data.exportingCard) return;
    const blocks = [
      {
        kind: "quote",
        title: `${card.scene}`,
        lines: wrapText(card.coreBody || card.body || "", 24),
      },
    ];
    if (card.evidencePlain) {
      blocks.push({
        kind: "note",
        title: "研究与标准",
        lines: wrapText(card.evidencePlain, 24),
      });
    }
    if (card.replyQuote) {
      blocks.push({
        kind: "body",
        title: "遇冷脸或顶嘴时，顺手接一句",
        lines: wrapText(card.replyQuote, 24),
      });
    }
    if (card.tonightStep || card.next_title) {
      blocks.push({
        kind: "practice",
        title: "今晚一分钟试做",
        lines: wrapText(card.tonightStep || card.next_title, 24),
      });
    }
    drawAndExportLongImage({
      context: this,
      canvasId: "knowledgeCardShareCanvas",
      headerKicker: `${card.scene || "日常陪伴"}`,
      title: card.title || "家庭陪伴手账",
      subtitle: card.authorityText || "",
      blocks,
      footnote: card.authorityText ? `权威参考：${card.authorityText}` : "日常情绪理解与亲子沟通参考，非医疗诊断",
      previewOnSuccess: false,
      onHeight: (height, done) => {
        if (this._disposed) return;
        this.setData({ shareCanvasHeight: height, exportingCard: true }, done);
      },
      onSuccess: (tempFilePath) => {
        if (this._disposed) return;
        this.setData({ exportingCard: false });
        if (typeof wx.saveImageToPhotosAlbum === "function") {
          wx.saveImageToPhotosAlbum({
            filePath: tempFilePath,
            success: () => wx.showToast({ title: "已保存到相册", icon: "success" }),
            fail: () => {
              wx.showToast({ title: "请长按预览图保存", icon: "none" });
              previewImageSafe({ current: tempFilePath, urls: [tempFilePath] });
            },
          });
        } else {
          previewImageSafe({ current: tempFilePath, urls: [tempFilePath] });
        }
      },
      onFail: () => {
        if (this._disposed) return;
        this.setData({ exportingCard: false });
        wx.showToast({ title: "分享卡片生成失败，请稍后重试", icon: "none" });
      },
    });
  },

  openTopicCard(event) {
    const id = event.currentTarget.dataset.id || "";
    const cards = this.data.cards || [];
    const topicCards = filterPerfectionismTopicCards(cards);
    const finalList = topicCards.length ? topicCards : cards;
    const matched = finalList.find((item) => item.id === id) || cards.find((item) => item.id === id) || finalList[0] || null;
    if (!matched) {
      if (typeof wx.showToast === "function") {
        wx.showToast({ title: "专题知识卡正在加载，请稍候", icon: "none" });
      }
      return;
    }
    const nextReadIds = matched.id ? markKnowledgeCardRead(matched.id) : this.data.readCardIds;
    this.setData({
      activeTab: "cards",
      topicCardReturnTarget: "topic",
      activeClusterId: (matched && matched.clusterId) || "CL-07",
      cardSearchQuery: "",
      savedCardsOnly: false,
      visibleCards: finalList,
      selectedCard: matched,
      cardReaderOpen: true,
      readCardIds: nextReadIds,
      readCardMap: buildIdMap(nextReadIds),
      ...computeReaderNavState(finalList, matched, this.data.savedCardMap),
      evidenceExpanded: false,
      activePosterUrl: this.resolvePosterUrl(matched, this.data.posterEdition),
      posterLoadError: false,
    }, () => {
      if (typeof wx.pageScrollTo === "function") wx.pageScrollTo({ scrollTop: 0, duration: 220 });
    });
    if (matched.id) {
      this.scheduleCollectionCloudSync({ read_knowledge_card_ids: nextReadIds });
    }
  },

  openAllTopicCards() {
    const cards = this.data.cards || [];
    const topicCards = filterPerfectionismTopicCards(cards);
    const finalCards = topicCards.length ? topicCards : cards;
    const selectedCard = finalCards[0] || cards[0] || null;
    this.setData({
      activeTab: "cards",
      topicCardReturnTarget: "gallery",
      activeClusterId: "CL-07",
      cardSearchQuery: "",
      savedCardsOnly: false,
      visibleCards: finalCards,
      selectedCard,
      cardReaderOpen: false,
      ...computeReaderNavState(finalCards, selectedCard, this.data.savedCardMap),
      evidenceExpanded: false,
      activePosterUrl: this.resolvePosterUrl(selectedCard, this.data.posterEdition),
      posterLoadError: false,
    }, () => {
      if (typeof wx.pageScrollTo === "function") wx.pageScrollTo({ scrollTop: 0, duration: 220 });
    });
  },

  startPerfectionismSelfCheck() {
    navigateSafe("/subpackages/ta/pages/therapeutic-assessment-issue/index?mode=self_check");
  },

  openPerfectionismWorkshop(e) {
    const w = e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.workshop;
    const base = "/subpackages/workshops/pages/workshop-hub/index";
    navigateSafe(w ? `${base}?workshop=${encodeURIComponent(w)}` : base);
  },

  openBedtimeClosure() {
    if (!getPerfectionismTopicReleaseState().allowed) return;
    navigateSafe("/pages/training-card/index?mode=perfectionism&workshop=bedtime");
  },

  openPerfectionismReview() {
    navigateSafe("/subpackages/tools/pages/personalized-plan/index?tab=review");
  },

  goHome() {
    switchTabSafe("/pages/home/index");
  },
});
