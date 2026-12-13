const { createSafeHomeApi } = require("../../services/api");
const { isLoggedIn, captureAuthSession, isCurrentAuthSession } = require("../../utils/authGuard");
const { pathFor } = require("../../utils/contentRoute");
const { getUiThemeClass } = require("../../utils/uiTheme");
const { wrapText, drawAndExportLongImage } = require("../../utils/longImage");
const {
  FEATURED_CARDS_FALLBACK, getPerfectionismTopicReleaseState,
  loadTonightPhrases, saveTonightPhrase, replaceTonightPhrases,
  loadCustomSwapCards, saveCustomSwapCard, replaceCustomSwapCards, removeCustomSwapCard,
  loadEffectivePhrases, replaceEffectivePhrases,
  loadSavedKnowledgeCardIds, toggleSavedKnowledgeCardId, replaceSavedKnowledgeCardIds,
  loadReadKnowledgeCardIds, markKnowledgeCardRead, replaceReadKnowledgeCardIds,
  loadCloudSyncMeta, pullPerfectionismCloudState, patchPerfectionismCloudFields,
} = require("../../utils/perfectionismFlow");
const { createGentleSpeaker, getPageGuide } = require("../../utils/companionGuides");
const triageBundle = require("../../utils/generatedTriageClusters");

const api = createSafeHomeApi();
const vibe = () => { try { wx.vibrateShort && wx.vibrateShort({ type: "light" }); } catch (e) {} };
const safeDecode = (raw) => { if (!raw) return ""; try { return decodeURIComponent(String(raw)); } catch (e) { return String(raw); } };
const toast = (title, icon = "none") => { wx.showToast && wx.showToast({ title, icon }); };
const nav = (url) => { if (url && wx.navigateTo) wx.navigateTo({ url, fail: () => toast("页面暂时未能打开，请稍后再试") }); };
const tab = (url) => { if (url && wx.switchTab) wx.switchTab({ url, fail: () => toast("页面切换失败，请稍后再试") }); };
const preview = (opts) => { if (opts && wx.previewImage) wx.previewImage({ ...opts, fail: () => toast("图片预览未能打开，请稍后再试") }); };
const idMap = (ids = []) => { const m = {}; (Array.isArray(ids) ? ids : []).forEach((id) => { if (id) m[id] = true; }); return m; };

const CLUSTER_KEYWORDS = {
  "CL-01": ["作业", "考分", "成绩", "错题", "学习", "拖延", "书写"],
  "CL-02": ["早晨", "出门", "迟到", "起床", "书包"],
  "CL-03": ["睡前", "手机", "屏幕", "电子", "熬夜", "作息"],
  "CL-04": ["顶嘴", "关门", "沟通", "倾听", "哭闹", "冲突", "青春期", "情绪"],
  "CL-05": ["班群", "通知", "比较", "面子", "公开", "羞耻", "评判"],
  "CL-06": ["分工", "伴侣", "长辈", "家务", "两头", "职场", "过载"],
  "CL-07": ["自责", "发火", "内疚", "完美", "苛责", "吼", "失控"],
};
const CLUSTER_COVER = {
  "CL-01": { tone: "celadon", art: "/assets/art/journal-desk-lamp.svg" },
  "CL-02": { tone: "apricot", art: "/assets/art/journal-botanical-corner.svg" },
  "CL-03": { tone: "mist", art: "/assets/art/journal-teacup-steam.svg" },
  "CL-04": { tone: "sage", art: "/assets/art/journal-specimen-frame.svg" },
  "CL-05": { tone: "apricot", art: "/assets/art/journal-specimen-frame.svg" },
  "CL-06": { tone: "mist", art: "/assets/art/journal-teacup-steam.svg" },
  "CL-07": { tone: "celadon", art: "/assets/art/journal-botanical-corner.svg" },
};
const SOURCE_LABELS = { example: "示例故事", literature: "研究文献整理", ai_assisted: "AI 辅助生成", clinical_consensus: "专业共识整理" };
const INTERNAL_CODE_RE = /\b(?:PBA|SCS|PRFQ|RSCA|HPLP|ERQ|DERS|GAD|PHQ|PSS|SA-\d+|K-\d{2,3}|E-\d{2,3}|CL-0[1-7]|LF-[A-E]|SC-\d+|L[0-3])\b[：:\s\u00b7-]*/g;
const HELP_RE = /专业求助|专业帮助|热线|就医|求助|12356|支持网|重度|分级应对|急诊|心理咨询/;
const HELP_QUERY_RE = /专业求助|专业帮助|求助|热线|就医/;

const cleanTxt = (raw = "") => String(raw || "").replace(INTERNAL_CODE_RE, "").replace(/\s{2,}/g, " ").trim();
const stripQuotes = (raw = "") => String(raw || "").trim().replace(/^[“「『"']+|[”」』"']+$/g, "").trim();
const isHelpCard = (it) => Boolean(it && HELP_RE.test(`${it.scene || ""} ${it.title || ""} ${it.categoryDisplay || ""} ${it.coreBody || ""}`));
const srcLabel = (it = {}) => it.source_label || (it.is_example ? "示例故事" : SOURCE_LABELS[it.source_type] || "研究文献整理");

function resolveClusterId(it = {}) {
  const ex = String(it.cluster_id || "").trim().toUpperCase();
  if (/^CL-0[1-7]$/.test(ex)) return ex;
  const hay = `${it.scene || ""} ${it.title || ""} ${it.category || ""}`;
  for (const [cid, words] of Object.entries(CLUSTER_KEYWORDS)) if (words.some((w) => hay.includes(w))) return cid;
  return "CL-04";
}

function buildClusterTabs() {
  const clusters = Array.isArray(triageBundle.scene_clusters) ? triageBundle.scene_clusters : [];
  return [
    { id: "all", label: "全部" },
    ...clusters.map((it) => ({ id: it.cluster_id, label: it.button_label })),
    { id: "help", label: "专业求助" },
  ];
}

function extractReplyQuote(guide = "") {
  const t = String(guide || "").trim();
  if (!t) return "";
  const ms = t.match(/“([^”]{8,90})”/g);
  return ms && ms.length ? ms[ms.length - 1] : t;
}

function extractTriggerNote(guide = "", replyQuote = "") {
  const t = String(guide || "").trim();
  if (!t) return "";
  const lead = t.split(/\r?\n/)[0].trim().split(/[,，]?[\s]*(?:顺手接一句|温和接一句|平和接一句|可以稳住语气接一句|可以平实地接一句|可以直接承认|接一句)/)[0].trim();
  const c = cleanTxt(lead.replace(/[：:]+$/, ""));
  if (!c || c === cleanTxt(replyQuote)) return "";
  return c.length > 56 ? `${c.slice(0, 55)}…` : c;
}

function attachCardComparisons(cards = [], swaps = []) {
  const list = Array.isArray(swaps) ? swaps.filter((it) => it && it.scene && it.raw_phrase) : [];
  if (!list.length) return cards;
  const buckets = {}, cursor = {};
  list.forEach((s) => { (buckets[s.scene] || (buckets[s.scene] = [])).push(s); });
  return cards.map((card) => {
    const b = buckets[card.scene];
    if (!b || !b.length) return card;
    const cid = String(card.next_id || "").replace(/^card:/, "");
    const direct = cid ? b.find((it) => Array.isArray(it.card_ids) && it.card_ids.includes(cid)) : null;
    const ord = cursor[card.scene] || 0;
    cursor[card.scene] = ord + 1;
    const p = direct || b[ord % b.length];
    return p ? { ...card, lessSay: cleanTxt(stripQuotes(p.raw_phrase)), replyQuoteClean: card.replyQuoteClean || cleanTxt(stripQuotes(p.better_phrase)) } : card;
  });
}

function decorateCard(it = {}) {
  const rawCat = it.category || "常见疑问";
  const deep = it.deep_read && typeof it.deep_read === "object" ? it.deep_read : {};
  const rq = cleanTxt(extractReplyQuote(deep.child_response_guide || ""));
  const cid = resolveClusterId(it), cov = CLUSTER_COVER[cid] || CLUSTER_COVER["CL-01"];
  return {
    ...it, clusterId: cid, coverTone: cov.tone, coverArt: cov.art,
    scene: cleanTxt(it.scene || "日常陪伴") || "日常陪伴", title: cleanTxt(it.title || ""),
    category: rawCat, categoryDisplay: cleanTxt(rawCat === "知识卡" ? "常见疑问" : rawCat) || "常见疑问",
    coreBody: cleanTxt(it.body || ""), evidencePlain: cleanTxt(deep.evidence_plain || ""),
    replyQuote: rq, replyQuoteClean: stripQuotes(rq), lessSay: "",
    triggerNote: extractTriggerNote(deep.child_response_guide || "", rq),
    handNote: cleanTxt(it.hand_note || ""), tonightStep: cleanTxt(deep.tonight_micro_step || ""),
    authorityText: cleanTxt(it.authority_source || ""), sourceLabel: srcLabel(it),
  };
}

const decorateStory = (it = {}) => ({
  ...it, tag: it.tag || it.scene || "陪伴故事", readTime: it.read_time || it.readTime || "4 分钟阅读",
  usualResponse: it.usual_response || it.usualResponse || "", supportiveResponse: it.supportive_response || it.supportiveResponse || "",
  sourceLabel: srcLabel(it),
});

function uniqueTags(items, key) {
  const tags = ["全部"];
  items.forEach((it) => { const v = it && it[key]; if (v && !tags.includes(v)) tags.push(v); });
  return tags;
}

const filterTopicCards = (cards = []) => (Array.isArray(cards) ? cards : []).filter((it) => {
  if (!it) return false;
  const n = Number(String(it.id || "").replace(/^K-/, ""));
  return String(it.scene || "").includes("完美主义") || (Number.isFinite(n) && n >= 53 && n <= 64);
});

function filterKnowledgeCards(cards, clusterId, query, savedOnly, savedMap) {
  let scoped = Array.isArray(cards) ? cards : [];
  if (savedOnly) scoped = scoped.filter((it) => it && savedMap && savedMap[it.id]);
  else if (clusterId === "help") scoped = scoped.filter(isHelpCard);
  else if (clusterId && clusterId !== "all") scoped = scoped.filter((it) => it && it.clusterId === clusterId);
  const kw = String(query || "").trim().toLowerCase();
  if (!kw) return scoped;
  const helpKw = HELP_QUERY_RE.test(kw);
  return scoped.filter((it) => {
    if (!it) return false;
    if (helpKw && isHelpCard(it)) return true;
    return `${it.title || ""} ${it.scene || ""} ${it.categoryDisplay || ""} ${it.coreBody || ""} ${it.replyQuote || ""}`.toLowerCase().includes(kw);
  });
}

function readerNavState(list = [], sel, savedMap) {
  const arr = Array.isArray(list) ? list : [];
  const idx = sel ? arr.findIndex((it) => it && it.id === sel.id) : -1;
  const prev = idx > 0 ? arr[idx - 1] : null;
  const next = idx >= 0 && idx < arr.length - 1 ? arr[idx + 1] : null;
  return {
    currentCardSaved: Boolean(sel && savedMap && savedMap[sel.id]),
    currentCardPositionText: idx >= 0 ? `第 ${idx + 1} / ${arr.length} 篇` : "",
    hasPrevCard: Boolean(prev), hasNextCard: Boolean(next),
    prevCardTitle: prev ? prev.title : "", nextCardTitle: next ? next.title : "",
  };
}

function pickEffectivePhrases(all = [], scene = "") {
  const list = Array.isArray(all) ? all.filter((it) => it && it.text) : [];
  const matched = scene ? list.filter((it) => it.scene === scene) : [];
  return (matched.length ? matched : list).slice(0, 6);
}

Page({
  data: {
    uiThemeClass: getUiThemeClass(), loading: true, errorMessage: "", boundaryNotice: "",
    standaloneTopicMode: false, topicCardReturnTarget: "topic", activeTab: "cards", requestedId: "",
    topicGuide: getPageGuide("hot_topics_perfectionism"), topicFeaturedCards: FEATURED_CARDS_FALLBACK,
    topicCardCount: 12, topicSceneName: "养育完美主义", canShowBedtimeEntry: false,
    cards: [], clusterTabs: buildClusterTabs(), activeClusterId: "all", cardSearchQuery: "",
    savedCardsOnly: false, savedCardIds: [], savedCardMap: {}, readCardIds: [], readCardMap: {},
    visibleCards: [], selectedCard: null, cardReaderOpen: false, currentCardSaved: false,
    currentCardPositionText: "", hasPrevCard: false, hasNextCard: false, prevCardTitle: "", nextCardTitle: "",
    evidenceExpanded: false, posterEdition: "watercolor", activePosterUrl: "", posterLoadError: false,
    stories: [], storyTags: ["全部"], activeStoryTag: "全部", visibleStories: [], selectedStory: null, nextSteps: [],
    phraseLoaded: false, phraseBoundary: "", phraseScenes: [], phraseSceneMeta: {},
    allPhrases: [], allSwaps: [], allVoices: [], activePhraseScene: "", currentSceneMeta: null,
    sceneReplyGuides: [], sceneSwaps: [], swapIndex: 0, swapIndexDisplay: "01", swapTotalDisplay: "01",
    currentSwap: null, swapFlipped: false, swapFlipping: false, swapSpeaking: false, swapSubtitle: "",
    tonightPhrases: [], currentSwapSaved: false, customSwapCards: [], customWorkshopOpen: false,
    customRawPhrase: "", customBetterPhrase: "", customSceneIndex: 0, customPhraseScene: "", customSuggestions: [],
    effectivePhrases: [], visibleEffectivePhrases: [],
    sceneVoices: [], voiceIndex: 0, currentVoice: null, sceneAllPhrases: [], scenePhraseTotal: 0,
    phraseGroups: ["全部"], activePhraseGroup: "全部", showAllScenePhrases: false,
    visibleScenePhrases: [], hiddenPhraseCount: 0, scenePhrasesPreview: [],
    shareCanvasHeight: 1200, exportingCard: false,
  },
  swapSpeaker: null, swapFlipTimer: null, cloudSyncTimer: null,

  onLoad(options = {}) {
    this._disposed = false;
    this.swapSpeaker = createGentleSpeaker();
    const mode = String((options && options.mode) || "").trim().toLowerCase();
    const rawTab = String((options && options.tab) || "").trim().toLowerCase();
    const standalone = mode === "standalone" || mode === "perfectionism_topic" || rawTab === "topic";
    const requestedId = safeDecode(options.id || "");
    const activeTab = standalone ? "topic" : (["cards", "stories", "phrases"].includes(rawTab) ? rawTab : (requestedId ? "stories" : "cards"));
    const savedIds = loadSavedKnowledgeCardIds(), readIds = loadReadKnowledgeCardIds();
    this.setData({
      uiThemeClass: getUiThemeClass(), standaloneTopicMode: standalone,
      canShowBedtimeEntry: Boolean(getPerfectionismTopicReleaseState().allowed),
      topicCardReturnTarget: "topic", activeTab, requestedId,
      savedCardIds: savedIds, savedCardMap: idMap(savedIds), readCardIds: readIds, readCardMap: idMap(readIds),
    });
    wx.setNavigationBarTitle && wx.setNavigationBarTitle({ title: standalone ? "松动完美" : "家长内容库", fail: () => {} });
    this.loadLibrary();
  },

  computeScopedCards(cards, savedMap) {
    if (this.data.standaloneTopicMode) {
      const list = filterTopicCards(cards);
      return list.length ? list : (Array.isArray(cards) ? cards : []);
    }
    return filterKnowledgeCards(cards, this.data.activeClusterId, this.data.cardSearchQuery, this.data.savedCardsOnly, savedMap);
  },

  onShow() {
    const switched = Boolean(this._session && !isCurrentAuthSession(this._session));
    if (switched) {
      this._cloudHydrated = false;
      this._pendingCloudPatch = null;
      this._pendingOverrideKeys = [];
      this.clearCloudSyncTimer();
    }
    this._session = captureAuthSession();
    const savedIds = loadSavedKnowledgeCardIds(), readIds = loadReadKnowledgeCardIds();
    const savedMap = idMap(savedIds), readMap = idMap(readIds);
    const visibleCards = this.computeScopedCards(this.data.cards, savedMap);
    const eff = loadEffectivePhrases();
    this.setData({
      uiThemeClass: getUiThemeClass(), canShowBedtimeEntry: Boolean(getPerfectionismTopicReleaseState().allowed),
      customWorkshopOpen: false, customRawPhrase: "", customBetterPhrase: "",
      savedCardIds: savedIds, savedCardMap: savedMap, readCardIds: readIds, readCardMap: readMap,
      effectivePhrases: eff, visibleEffectivePhrases: pickEffectivePhrases(eff, this.data.activePhraseScene),
      ...(this.data.cards.length ? { visibleCards, ...readerNavState(visibleCards, this.data.selectedCard, savedMap) } : {}),
    });
    this.refreshSwapCards();
    this.syncCollectionsFromCloud();
  },

  flushCollectionCloudSyncNow() {
    const hadTimer = Boolean(this.cloudSyncTimer);
    this.clearCloudSyncTimer();
    const patch = this._pendingCloudPatch;
    const overrides = this._pendingOverrideKeys || [];
    this._pendingCloudPatch = null;
    this._pendingOverrideKeys = [];
    if ((!hadTimer && !patch) || !patch || !isLoggedIn() || typeof api.savePerfectionismState !== "function") return;
    patchPerfectionismCloudFields(api, patch, overrides).catch(() => null);
  },

  onHide() { this.flushCollectionCloudSyncNow(); this.stopSwapMedia(); },
  onUnload() {
    this._disposed = true;
    this._libraryLoadId = (this._libraryLoadId || 0) + 1;
    this._nextStepsLoadId = (this._nextStepsLoadId || 0) + 1;
    this.flushCollectionCloudSyncNow();
    this.stopSwapMedia();
  },
  clearCloudSyncTimer() { if (this.cloudSyncTimer) { clearTimeout(this.cloudSyncTimer); this.cloudSyncTimer = null; } },
  stopSwapMedia() {
    if (this.swapFlipTimer) { clearTimeout(this.swapFlipTimer); this.swapFlipTimer = null; }
    if (!this.swapSpeaker) return;
    if (this._disposed) return this.swapSpeaker.stop();
    this.swapSpeaker.stop((st) => { if (!this._disposed) this.setData({ swapSpeaking: st.speaking, swapSubtitle: st.subtitle }); });
  },

  async syncCollectionsFromCloud() {
    if (!isLoggedIn() || typeof api.getPerfectionismState !== "function" || this._cloudPulling || this._disposed) return;
    const s = captureAuthSession();
    this._cloudPulling = true;
    try {
      const res = await pullPerfectionismCloudState(api);
      if (this._disposed || !isCurrentAuthSession(s) || !res || !res.state) return;
      this._cloudHydrated = true;
      const remote = res.state;
      let changed = false;
      if (Array.isArray(remote.custom_swaps)) {
        const m = new Map();
        [...loadCustomSwapCards(), ...remote.custom_swaps].forEach((it) => { if (it && it.id && !m.has(it.id)) m.set(it.id, it); });
        replaceCustomSwapCards(Array.from(m.values()));
        changed = true;
      }
      if (Array.isArray(remote.tonight_phrases)) {
        replaceTonightPhrases([...loadTonightPhrases(), ...remote.tonight_phrases]);
        changed = true;
      }
      let nextEff = loadEffectivePhrases();
      if (Array.isArray(remote.effective_phrases)) {
        const em = new Map();
        [...nextEff, ...remote.effective_phrases].forEach((it) => {
          const k = it && typeof it === "object" ? (it.id || it.text) : String(it || "").trim();
          if (k && !em.has(k)) em.set(k, it);
        });
        nextEff = replaceEffectivePhrases(Array.from(em.values()));
        changed = true;
      }
      let nextSaved = loadSavedKnowledgeCardIds();
      if (Array.isArray(remote.saved_knowledge_card_ids)) { nextSaved = replaceSavedKnowledgeCardIds([...nextSaved, ...remote.saved_knowledge_card_ids]); changed = true; }
      let nextRead = loadReadKnowledgeCardIds();
      if (Array.isArray(remote.read_knowledge_card_ids)) { nextRead = replaceReadKnowledgeCardIds([...nextRead, ...remote.read_knowledge_card_ids]); changed = true; }
      if (!changed || this._disposed || !isCurrentAuthSession(s)) return;
      const savedMap = idMap(nextSaved), readMap = idMap(nextRead);
      const visibleCards = this.computeScopedCards(this.data.cards, savedMap);
      this.setData({
        savedCardIds: nextSaved, savedCardMap: savedMap, readCardIds: nextRead, readCardMap: readMap,
        effectivePhrases: nextEff, visibleEffectivePhrases: pickEffectivePhrases(nextEff, this.data.activePhraseScene),
        ...(this.data.cards.length ? { visibleCards, ...readerNavState(visibleCards, this.data.selectedCard, savedMap) } : {}),
      });
      this.refreshSwapCards();
    } catch (e) {} finally { this._cloudPulling = false; }
  },

  scheduleCollectionCloudSync(partialFields = {}, overrideKeys = []) {
    if (!isLoggedIn() || typeof api.savePerfectionismState !== "function" || this._disposed) return;
    this._pendingCloudPatch = { ...(this._pendingCloudPatch || {}), ...partialFields };
    this._pendingOverrideKeys = [...new Set([...(this._pendingOverrideKeys || []), ...overrideKeys])];
    this.clearCloudSyncTimer();
    const s = captureAuthSession();
    this.cloudSyncTimer = setTimeout(() => {
      this.cloudSyncTimer = null;
      if (this._disposed || !isCurrentAuthSession(s)) return;
      const patch = this._pendingCloudPatch || {}, overrides = this._pendingOverrideKeys || [];
      this._pendingCloudPatch = null; this._pendingOverrideKeys = [];
      patchPerfectionismCloudFields(api, patch, overrides).catch(() => null);
    }, 600);
  },

  async loadLibrary() {
    const loadId = this._libraryLoadId = (this._libraryLoadId || 0) + 1;
    if (this._disposed) return;
    this.setData({ loading: true, errorMessage: "" });
    try {
      const [payload, phrasePayload] = await Promise.all([api.getContentLibrary(), api.getPhraseLibrary().catch(() => null)]);
      if (this._disposed || loadId !== this._libraryLoadId) return;
      const allSwaps = (phrasePayload && Array.isArray(phrasePayload.swaps) ? phrasePayload.swaps : []);
      const cards = attachCardComparisons(((payload && payload.knowledge_cards) || []).map(decorateCard), allSwaps);
      const stories = ((payload && payload.stories) || []).map(decorateStory);
      const storyTags = uniqueTags(stories, "tag");
      const reqId = this.data.requestedId, isStandalone = Boolean(this.data.standaloneTopicMode);
      const matchedStory = !isStandalone && reqId ? stories.find((it) => it.id === reqId) : null;
      const matchedCard = !matchedStory && reqId ? cards.find((it) => it.id === reqId) : null;
      let activeTab = this.data.activeTab;
      if (isStandalone) activeTab = matchedCard ? "cards" : "topic";
      else if (matchedStory) activeTab = "stories";
      else if (matchedCard) activeTab = "cards";
      else if (!cards.length && stories.length && activeTab === "cards") activeTab = "stories";

      const savedIds = loadSavedKnowledgeCardIds();
      let readIds = loadReadKnowledgeCardIds();
      if (matchedCard && matchedCard.id) readIds = markKnowledgeCardRead(matchedCard.id);
      const savedMap = idMap(savedIds), readMap = idMap(readIds);
      const topicCards = filterTopicCards(cards);
      const activeClusterId = matchedCard ? matchedCard.clusterId : "all";
      const visibleCards = isStandalone ? (topicCards.length ? topicCards : cards) : filterKnowledgeCards(cards, activeClusterId, "", false, savedMap);
      const selectedCard = matchedCard || visibleCards[0] || cards[0] || null;
      const activeStoryTag = matchedStory ? matchedStory.tag : "全部";
      const visibleStories = activeStoryTag === "全部" ? stories : stories.filter((it) => it.tag === activeStoryTag);
      const selectedStory = matchedStory || visibleStories[0] || stories[0] || null;

      const rawScenes = (phrasePayload && Array.isArray(phrasePayload.scenes) ? phrasePayload.scenes : []);
      const phraseScenes = rawScenes.map((s) => (typeof s === "string" ? s.trim() : String((s && s.scene) || "").trim())).filter(Boolean);
      const phraseSceneMeta = {};
      rawScenes.forEach((s) => { if (s && typeof s === "object" && s.scene) phraseSceneMeta[s.scene] = s; });
      const allPhrases = (phrasePayload && Array.isArray(phrasePayload.phrases) ? phrasePayload.phrases : []);
      const allVoices = (phrasePayload && Array.isArray(phrasePayload.parent_voices) ? phrasePayload.parent_voices : []);
      const topicFeaturedCards = topicCards.length >= 3
        ? topicCards.slice(0, 3).map((it) => ({ id: it.id, title: it.title, subtitle: it.categoryDisplay || "专题知识卡" }))
        : FEATURED_CARDS_FALLBACK;

      this.setData({
        loading: false, boundaryNotice: (payload && payload.boundary_notice) || "", activeTab,
        topicFeaturedCards, topicCardCount: topicCards.length || 12,
        topicSceneName: (topicCards[0] && topicCards[0].scene) || "养育完美主义",
        cards, activeClusterId, savedCardIds: savedIds, savedCardMap: savedMap, readCardIds: readIds, readCardMap: readMap,
        visibleCards, selectedCard, cardReaderOpen: Boolean(matchedCard), ...readerNavState(visibleCards, selectedCard, savedMap),
        evidenceExpanded: false, activePosterUrl: this.resolvePosterUrl(selectedCard, this.data.posterEdition), posterLoadError: false,
        stories, storyTags, activeStoryTag, visibleStories, selectedStory,
        phraseLoaded: Boolean(phraseScenes.length), phraseBoundary: (phrasePayload && phrasePayload.boundary_notice) || "",
        phraseScenes, phraseSceneMeta, allPhrases, allSwaps, allVoices,
      });
      if (phraseScenes[0]) this.applyPhraseScene(phraseScenes[0]);
      if (activeTab === "stories" && selectedStory) this.loadNextSteps(selectedStory.id);
      else this.setData({ nextSteps: [] });
      this.syncCollectionsFromCloud();
    } catch (e) {
      if (!this._disposed && loadId === this._libraryLoadId) {
        this.setData({ loading: false, errorMessage: (e && e.message) || "内容库暂时没能加载，请检查网络后重试。" });
      }
    }
  },

  padTwo(n) { return String(Math.max(1, Number(n) || 1)).padStart(2, "0"); },
  resolvePosterUrl(card, ed = "watercolor") { return card && card.id && typeof api.buildPosterImageUrl === "function" ? api.buildPosterImageUrl(ed, card.id) : ""; },
  computeVisiblePhrases(list, group = "全部", showAll = false) {
    const filtered = group === "全部" ? list : list.filter((it) => it && it.group === group);
    const visible = filtered.slice(0, showAll ? filtered.length : 4);
    return { visibleScenePhrases: visible, hiddenPhraseCount: Math.max(0, filtered.length - visible.length), scenePhrasesPreview: visible };
  },

  applyPhraseScene(scene) {
    this.stopSwapMedia();
    const meta = this.data.phraseSceneMeta[scene] || null;
    const sceneReplyGuides = Array.isArray(meta && meta.reply_guides) ? meta.reply_guides.filter((g) => g && g.trigger && g.reply) : [];
    const voices = this.data.allVoices.filter((it) => it.scene === scene);
    const sceneAllPhrases = this.data.allPhrases.filter((it) => it.scene === scene);
    const eff = loadEffectivePhrases();
    this.setData({
      activePhraseScene: scene, currentSceneMeta: meta, sceneReplyGuides,
      customSceneIndex: Math.max(0, this.data.phraseScenes.indexOf(scene)), customPhraseScene: scene,
      customSuggestions: this.buildCustomSuggestions(scene),
      effectivePhrases: eff, visibleEffectivePhrases: pickEffectivePhrases(eff, scene),
      sceneVoices: voices, voiceIndex: 0, currentVoice: voices[0] || null,
      sceneAllPhrases, scenePhraseTotal: sceneAllPhrases.length,
      phraseGroups: uniqueTags(sceneAllPhrases, "group"), activePhraseGroup: "全部", showAllScenePhrases: false,
      ...this.computeVisiblePhrases(sceneAllPhrases, "全部", false),
    });
    this.refreshSwapCards();
  },

  refreshSwapCards() {
    this.stopSwapMedia();
    const customSwapCards = loadCustomSwapCards(), scene = this.data.activePhraseScene;
    const swaps = [...customSwapCards.filter((it) => it.scene === scene), ...this.data.allSwaps.filter((it) => it.scene === scene)];
    const savedList = loadTonightPhrases(), eff = loadEffectivePhrases(), first = swaps[0] || null;
    this.setData({
      customSwapCards, sceneSwaps: swaps, swapIndex: 0, swapIndexDisplay: this.padTwo(1), swapTotalDisplay: this.padTwo(swaps.length),
      currentSwap: first, swapFlipped: false, swapFlipping: false, tonightPhrases: savedList,
      currentSwapSaved: Boolean(first && savedList.includes(first.better_phrase)),
      effectivePhrases: eff, visibleEffectivePhrases: pickEffectivePhrases(eff, scene),
    });
  },

  buildCustomSuggestions(scene) {
    const ps = this.data.allPhrases.filter((it) => it.scene === scene).map((it) => it.text);
    const sw = this.data.allSwaps.filter((it) => it.scene === scene).map((it) => it.better_phrase);
    return [...new Set([...ps, ...sw].map((t) => String(t || "").trim()).filter(Boolean))].slice(0, 4);
  },
  toggleCustomWorkshop() {
    const sc = this.data.activePhraseScene;
    this.setData({ customWorkshopOpen: !this.data.customWorkshopOpen, customSceneIndex: Math.max(0, this.data.phraseScenes.indexOf(sc)), customPhraseScene: sc, customSuggestions: this.buildCustomSuggestions(sc) });
  },
  onCustomRawPhraseInput(e) { this.setData({ customRawPhrase: e.detail.value }); },
  onCustomBetterPhraseInput(e) { this.setData({ customBetterPhrase: e.detail.value }); },
  onCustomSceneChange(e) {
    const idx = Number(e.detail.value), sc = this.data.phraseScenes[idx];
    if (sc) this.setData({ customSceneIndex: idx, customPhraseScene: sc, customBetterPhrase: "", customSuggestions: this.buildCustomSuggestions(sc) });
  },
  selectCustomSuggestion(e) { this.setData({ customBetterPhrase: e.currentTarget.dataset.text }); },
  generateCustomSwap() {
    const rawPhrase = this.data.customRawPhrase.trim(), betterPhrase = this.data.customBetterPhrase.trim();
    if (!rawPhrase || !betterPhrase) return toast("请先写下气话和想换成的说法");
    const sc = this.data.customPhraseScene || this.data.activePhraseScene;
    if (!this.data.phraseScenes.includes(sc)) return;
    const next = saveCustomSwapCard({ scene: sc, raw_phrase: rawPhrase, better_phrase: betterPhrase });
    const cached = (loadCloudSyncMeta().state && Array.isArray(loadCloudSyncMeta().state.custom_swaps)) ? loadCloudSyncMeta().state.custom_swaps : [];
    const mergedMap = new Map();
    [...next, ...cached].forEach((it) => { if (it && it.id && !mergedMap.has(it.id)) mergedMap.set(it.id, it); });
    this.setData({ customRawPhrase: "", customBetterPhrase: "", customWorkshopOpen: false });
    this.applyPhraseScene(sc);
    this.scheduleCollectionCloudSync({ custom_swaps: Array.from(mergedMap.values()).slice(0, 20) });
  },
  deleteCurrentCustomSwap() {
    const sw = this.data.currentSwap;
    if (!sw || !sw.isCustom) return;
    const next = removeCustomSwapCard(sw.id);
    this.refreshSwapCards();
    this.scheduleCollectionCloudSync({ custom_swaps: next }, this._cloudHydrated ? ["custom_swaps"] : []);
  },
  selectPhraseGroup(e) {
    const g = e.currentTarget.dataset.group || "全部";
    this.setData({ activePhraseGroup: g, showAllScenePhrases: false, ...this.computeVisiblePhrases(this.data.sceneAllPhrases || [], g, false) });
  },
  toggleExpandPhrases() {
    const all = !this.data.showAllScenePhrases;
    this.setData({ showAllScenePhrases: all, ...this.computeVisiblePhrases(this.data.sceneAllPhrases || [], this.data.activePhraseGroup || "全部", all) });
  },
  copyPhrase(e) {
    const text = String(e.currentTarget.dataset.text || "").trim();
    if (!text) return;
    vibe();
    wx.setClipboardData && wx.setClipboardData({ data: text, success: () => toast("已复制这句温和说法"), fail: () => toast("复制失败，请长按手动复制") });
  },
  switchPosterEdition(e) {
    const ed = e.currentTarget.dataset.edition === "celadon" ? "celadon" : "watercolor";
    if (ed !== this.data.posterEdition) this.setData({ posterEdition: ed, activePosterUrl: this.resolvePosterUrl(this.data.selectedCard, ed), posterLoadError: false });
  },
  onPosterImageError() { this.setData({ posterLoadError: true }); },
  previewKnowledgePosters() {
    const c = this.data.selectedCard;
    if (!c || this.data.posterLoadError) return;
    const wc = this.resolvePosterUrl(c, "watercolor"), cel = this.resolvePosterUrl(c, "celadon");
    const urls = [wc, cel].filter(Boolean);
    if (urls.length) preview({ current: (this.data.posterEdition === "celadon" ? cel : wc) || urls[0], urls });
  },
  saveActivePoster() {
    const url = this.data.activePosterUrl;
    if (!url || this.data.posterLoadError || typeof wx.downloadFile !== "function") return this.exportKnowledgeCard();
    if (this.data.exportingCard) return;
    this.setData({ exportingCard: true });
    wx.downloadFile({
      url,
      success: (res) => {
        if (this._disposed) return;
        if (res && res.statusCode === 200 && res.tempFilePath && typeof wx.saveImageToPhotosAlbum === "function") {
          wx.saveImageToPhotosAlbum({
            filePath: res.tempFilePath,
            success: () => { if (!this._disposed) { this.setData({ exportingCard: false }); toast("已保存海报到相册", "success"); } },
            fail: () => { if (!this._disposed) { this.setData({ exportingCard: false }); toast("请长按大图保存"); this.previewKnowledgePosters(); } },
          });
          return;
        }
        this.setData({ exportingCard: false }); this.exportKnowledgeCard();
      },
      fail: () => { if (!this._disposed) { this.setData({ exportingCard: false }); this.exportKnowledgeCard(); } },
    });
  },
  switchTab(e) {
    if (this.data.standaloneTopicMode) return;
    const t = e.currentTarget.dataset.tab;
    if (!["cards", "stories", "phrases"].includes(t) || t === this.data.activeTab) return;
    this.stopSwapMedia();
    this.setData({ activeTab: t });
    if (t === "stories" && this.data.selectedStory) this.loadNextSteps(this.data.selectedStory.id);
    else this.setData({ nextSteps: [] });
  },
  applyCardListFilter(clusterId, query, savedOnly) {
    const savedMap = this.data.savedCardMap || {};
    const visibleCards = filterKnowledgeCards(this.data.cards, clusterId, query, savedOnly, savedMap);
    const nextCard = visibleCards[0] || null;
    this.setData({
      activeClusterId: clusterId, cardSearchQuery: query, savedCardsOnly: savedOnly, visibleCards, selectedCard: nextCard, cardReaderOpen: false,
      ...readerNavState(visibleCards, nextCard, savedMap), evidenceExpanded: false,
      activePosterUrl: this.resolvePosterUrl(nextCard, this.data.posterEdition), posterLoadError: false,
    });
  },
  onCardSearchInput(e) { this.applyCardListFilter(this.data.activeClusterId, String((e && e.detail && e.detail.value) || ""), this.data.savedCardsOnly); },
  clearCardSearch() { this.applyCardListFilter(this.data.activeClusterId, "", this.data.savedCardsOnly); },
  selectClusterFilter(e) { this.applyCardListFilter(e.currentTarget.dataset.clusterId || "all", this.data.cardSearchQuery, false); },
  toggleSavedCardsOnly() { this.applyCardListFilter(this.data.activeClusterId, this.data.cardSearchQuery, !this.data.savedCardsOnly); },
  selectTag(e) {
    const tag = e.currentTarget.dataset.tag || "全部";
    if (this.data.activeTab === "phrases") return this.applyPhraseScene(tag);
    const visibleStories = tag === "全部" ? this.data.stories : this.data.stories.filter((it) => it.tag === tag);
    const selectedStory = visibleStories[0] || this.data.stories[0] || null;
    this.setData({ activeStoryTag: tag, visibleStories, selectedStory });
    if (selectedStory) this.loadNextSteps(selectedStory.id);
  },
  toggleSwapFlip() {
    if (this.data.swapFlipping || this._disposed) return;
    this.stopSwapMedia(); vibe();
    const target = !this.data.swapFlipped;
    this.setData({ swapFlipping: true });
    this.swapFlipTimer = setTimeout(() => {
      if (this._disposed) { this.swapFlipTimer = null; return; }
      this.setData({ swapFlipped: target }, () => {
        if (this._disposed) { this.swapFlipTimer = null; return; }
        this.swapFlipTimer = setTimeout(() => { this.swapFlipTimer = null; if (!this._disposed) this.setData({ swapFlipping: false }); }, 30);
      });
    }, 170);
  },
  toggleSwapReadAlong() {
    const sw = this.data.currentSwap;
    if (!sw || !sw.better_phrase || this._disposed) return;
    if (!this.swapSpeaker) this.swapSpeaker = createGentleSpeaker();
    if (this.data.swapSpeaking) return this.swapSpeaker.stop((st) => { if (!this._disposed) this.setData({ swapSpeaking: st.speaking, swapSubtitle: st.subtitle }); });
    if (!this.data.swapFlipped) this.setData({ swapFlipped: true });
    const audioUrl = sw.audio_url && typeof api.buildMediaUrl === "function" ? api.buildMediaUrl(sw.audio_url) : (sw.audio_url || "");
    this.swapSpeaker.play({
      audioUrl, text: `先停三秒，放轻语气试着这样说。${sw.better_phrase}`,
      onStateChange: (st) => { if (!this._disposed) this.setData({ swapSpeaking: Boolean(st.speaking), swapSubtitle: st.subtitle || "" }); },
    });
  },
  saveCurrentSwapTonight() {
    const sw = this.data.currentSwap;
    if (!sw || !sw.better_phrase) return;
    vibe();
    const next = saveTonightPhrase(sw.better_phrase);
    const cached = (loadCloudSyncMeta().state && Array.isArray(loadCloudSyncMeta().state.tonight_phrases)) ? loadCloudSyncMeta().state.tonight_phrases : [];
    const merged = [...new Set([...next, ...cached])].slice(0, 30);
    this.setData({ tonightPhrases: next, currentSwapSaved: true });
    this.scheduleCollectionCloudSync({ tonight_phrases: merged });
    toast("已收藏为今晚想试的一句");
  },
  nextSwap() {
    const list = this.data.sceneSwaps || [];
    if (list.length <= 1) return;
    this.stopSwapMedia();
    const idx = (this.data.swapIndex + 1) % list.length, next = list[idx], saved = this.data.tonightPhrases || [];
    this.setData({
      swapIndex: idx, swapIndexDisplay: this.padTwo(idx + 1), currentSwap: next,
      swapFlipped: false, swapFlipping: false, currentSwapSaved: Boolean(next && saved.includes(next.better_phrase)),
    });
  },
  nextVoice() {
    const list = this.data.sceneVoices || [];
    if (list.length <= 1) return;
    const idx = (this.data.voiceIndex + 1) % list.length;
    this.setData({ voiceIndex: idx, currentVoice: list[idx] });
  },
  openReaderForCard(card) {
    if (!card) return;
    const readIds = markKnowledgeCardRead(card.id);
    this.setData({
      selectedCard: card, cardReaderOpen: true, readCardIds: readIds, readCardMap: idMap(readIds),
      ...readerNavState(this.data.visibleCards, card, this.data.savedCardMap),
      evidenceExpanded: false, activePosterUrl: this.resolvePosterUrl(card, this.data.posterEdition), posterLoadError: false,
    }, () => { wx.pageScrollTo && wx.pageScrollTo({ scrollTop: 0, duration: 220 }); });
    this.scheduleCollectionCloudSync({ read_knowledge_card_ids: readIds });
  },
  selectCard(e) { this.openReaderForCard(this.data.cards.find((it) => it.id === e.currentTarget.dataset.id)); },
  toggleSaveCurrentCard() {
    const c = this.data.selectedCard;
    if (!c || !c.id) return;
    vibe();
    const res = toggleSavedKnowledgeCardId(c.id), savedMap = idMap(res.ids);
    const visibleCards = this.data.savedCardsOnly ? filterKnowledgeCards(this.data.cards, this.data.activeClusterId, this.data.cardSearchQuery, true, savedMap) : this.data.visibleCards;
    this.setData({ savedCardIds: res.ids, savedCardMap: savedMap, visibleCards, ...readerNavState(visibleCards, c, savedMap) });
    const cached = (loadCloudSyncMeta().state && Array.isArray(loadCloudSyncMeta().state.saved_knowledge_card_ids)) ? loadCloudSyncMeta().state.saved_knowledge_card_ids : [];
    const payloadIds = res.saved ? [...new Set([...res.ids, ...cached])].slice(0, 200) : res.ids;
    this.scheduleCollectionCloudSync({ saved_knowledge_card_ids: payloadIds }, (!res.saved && this._cloudHydrated) ? ["saved_knowledge_card_ids"] : []);
    toast(res.saved ? "已收藏这篇知识卡" : "已取消收藏");
  },
  openPrevCard() {
    const list = this.data.visibleCards || [], c = this.data.selectedCard;
    const idx = c ? list.findIndex((it) => it && it.id === c.id) : -1;
    if (idx > 0) this.openReaderForCard(list[idx - 1]);
  },
  openNextCard() {
    const list = this.data.visibleCards || [], c = this.data.selectedCard;
    const idx = c ? list.findIndex((it) => it && it.id === c.id) : -1;
    if (idx >= 0 && idx < list.length - 1) this.openReaderForCard(list[idx + 1]);
  },
  closeCardReader() {
    if (this.data.standaloneTopicMode && this.data.topicCardReturnTarget === "topic") {
      return this.setData({ activeTab: "topic", cardReaderOpen: false, evidenceExpanded: false });
    }
    this.setData({ cardReaderOpen: false, evidenceExpanded: false });
  },
  backToStandaloneTopic() {
    if (!this.data.standaloneTopicMode) return;
    this.setData({ activeTab: "topic", cardReaderOpen: false, topicCardReturnTarget: "topic", evidenceExpanded: false }, () => {
      wx.pageScrollTo && wx.pageScrollTo({ scrollTop: 0, duration: 220 });
    });
  },
  toggleEvidenceExpanded() { this.setData({ evidenceExpanded: !this.data.evidenceExpanded }); },
  selectStory(e) {
    const sel = this.data.stories.find((it) => it.id === e.currentTarget.dataset.id);
    if (!sel) return;
    this.setData({ selectedStory: sel }, () => { wx.pageScrollTo && wx.pageScrollTo({ selector: ".topic-breakdown", duration: 280 }); });
    this.loadNextSteps(sel.id);
  },
  loadNextSteps(storyId) {
    const reqId = this._nextStepsLoadId = (this._nextStepsLoadId || 0) + 1;
    if (!storyId) return !this._disposed && this.setData({ nextSteps: [] });
    api.getContentMapNextStep(`story:${storyId}`).then((res) => {
      if (!this._disposed && reqId === this._nextStepsLoadId && this.data.selectedStory && this.data.selectedStory.id === storyId) {
        this.setData({ nextSteps: (res && Array.isArray(res.next) ? res.next : []) });
      }
    }).catch(() => {
      if (!this._disposed && reqId === this._nextStepsLoadId && this.data.selectedStory && this.data.selectedStory.id === storyId) this.setData({ nextSteps: [] });
    });
  },
  openNextStepTarget(e) { const u = pathFor(e.currentTarget.dataset.nextId || ""); if (u) nav(u); else tab("/pages/training/index"); },
  openCardById(e) { const id = e.currentTarget.dataset.cardId || ""; if (!id) return; const u = pathFor(`card:${id}`); if (u) nav(u); else tab("/pages/training/index"); },
  exportKnowledgeCard() {
    const c = this.data.selectedCard;
    if (!c || this.data.exportingCard) return;
    const blocks = [{ kind: "quote", title: `${c.scene}`, lines: wrapText(c.coreBody || c.body || "", 24) }];
    if (c.evidencePlain) blocks.push({ kind: "note", title: "研究与标准", lines: wrapText(c.evidencePlain, 24) });
    if (c.replyQuote) blocks.push({ kind: "body", title: "遇冷脸或顶嘴时，顺手接一句", lines: wrapText(c.replyQuote, 24) });
    if (c.tonightStep || c.next_title) blocks.push({ kind: "practice", title: "今晚一分钟试做", lines: wrapText(c.tonightStep || c.next_title, 24) });
    drawAndExportLongImage({
      context: this, canvasId: "knowledgeCardShareCanvas", headerKicker: `${c.scene || "日常陪伴"}`,
      title: c.title || "家庭陪伴手账", subtitle: c.authorityText || "", blocks,
      footnote: c.authorityText ? `权威参考：${c.authorityText}` : "日常情绪理解与亲子沟通参考，非医疗诊断",
      previewOnSuccess: false,
      onHeight: (h, done) => { if (!this._disposed) this.setData({ shareCanvasHeight: h, exportingCard: true }, done); },
      onSuccess: (fp) => {
        if (this._disposed) return;
        this.setData({ exportingCard: false });
        if (typeof wx.saveImageToPhotosAlbum === "function") {
          wx.saveImageToPhotosAlbum({ filePath: fp, success: () => toast("已保存到相册", "success"), fail: () => { toast("请长按预览图保存"); preview({ current: fp, urls: [fp] }); } });
        } else preview({ current: fp, urls: [fp] });
      },
      onFail: () => { if (!this._disposed) { this.setData({ exportingCard: false }); toast("分享卡片生成失败，请稍后重试"); } },
    });
  },
  openTopicCard(e) {
    const id = e.currentTarget.dataset.id || "", cards = this.data.cards || [];
    const tc = filterTopicCards(cards), list = tc.length ? tc : cards;
    const m = list.find((it) => it.id === id) || cards.find((it) => it.id === id) || list[0] || null;
    if (!m) return toast("专题知识卡正在加载，请稍候");
    const readIds = m.id ? markKnowledgeCardRead(m.id) : this.data.readCardIds;
    this.setData({
      activeTab: "cards", topicCardReturnTarget: "topic", activeClusterId: (m && m.clusterId) || "CL-07",
      cardSearchQuery: "", savedCardsOnly: false, visibleCards: list, selectedCard: m, cardReaderOpen: true,
      readCardIds: readIds, readCardMap: idMap(readIds), ...readerNavState(list, m, this.data.savedCardMap),
      evidenceExpanded: false, activePosterUrl: this.resolvePosterUrl(m, this.data.posterEdition), posterLoadError: false,
    }, () => { wx.pageScrollTo && wx.pageScrollTo({ scrollTop: 0, duration: 220 }); });
    if (m.id) this.scheduleCollectionCloudSync({ read_knowledge_card_ids: readIds });
  },
  openAllTopicCards() {
    const cards = this.data.cards || [], tc = filterTopicCards(cards), list = tc.length ? tc : cards, sel = list[0] || cards[0] || null;
    this.setData({
      activeTab: "cards", topicCardReturnTarget: "gallery", activeClusterId: "CL-07",
      cardSearchQuery: "", savedCardsOnly: false, visibleCards: list, selectedCard: sel, cardReaderOpen: false,
      ...readerNavState(list, sel, this.data.savedCardMap), evidenceExpanded: false,
      activePosterUrl: this.resolvePosterUrl(sel, this.data.posterEdition), posterLoadError: false,
    }, () => { wx.pageScrollTo && wx.pageScrollTo({ scrollTop: 0, duration: 220 }); });
  },
  startPerfectionismSelfCheck() { nav("/subpackages/ta/pages/therapeutic-assessment-issue/index?mode=self_check"); },
  openPerfectionismWorkshop(e) {
    const w = e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.workshop;
    const base = "/subpackages/workshops/pages/workshop-hub/index";
    nav(w ? `${base}?workshop=${encodeURIComponent(w)}` : base);
  },
  openBedtimeClosure() { if (getPerfectionismTopicReleaseState().allowed) nav("/pages/training-card/index?mode=perfectionism&workshop=bedtime"); },
  openPerfectionismReview() { nav("/subpackages/tools/pages/personalized-plan/index?tab=review"); },
  goHome() { tab("/pages/home/index"); },
});
