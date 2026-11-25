const { createSafeHomeApi } = require("../../services/api");
const { pathFor } = require("../../utils/contentRoute");
const { wrapText, drawAndExportLongImage } = require("../../utils/longImage");
const { FEATURED_CARDS_FALLBACK, loadTonightPhrases, saveTonightPhrase } = require("../../utils/perfectionismFlow");
const { createGentleSpeaker } = require("../../utils/companionGuides");

const api = createSafeHomeApi();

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

function extractReplyQuote(guide = "") {
  const text = String(guide || "").trim();
  if (!text) return "";
  const matches = text.match(/“([^”]{8,90})”/g);
  if (matches && matches.length) {
    return matches[matches.length - 1];
  }
  return text;
}

function decorateCard(item = {}) {
  const rawCategory = item.category || "常见疑问";
  const categoryDisplay = rawCategory === "知识卡" ? "常见疑问" : rawCategory;
  const deep = item.deep_read && typeof item.deep_read === "object" ? item.deep_read : {};
  const evidencePlain = String(deep.evidence_plain || "").trim();
  const replyQuote = extractReplyQuote(deep.child_response_guide || "");
  const tonightStep = String(deep.tonight_micro_step || "").trim();
  const authorityText = String(item.authority_source || "").trim();
  return {
    ...item,
    scene: item.scene || "日常陪伴",
    category: rawCategory,
    categoryDisplay,
    coreBody: String(item.body || "").trim(),
    evidencePlain,
    replyQuote,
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

Page({
  data: {
    loading: true,
    errorMessage: "",
    boundaryNotice: "",
    activeTab: "topic", // topic | cards | stories | phrases
    requestedId: "",
    // 养育完美主义专题（Figma 717:15）
    topicVideoOpen: false,
    topicFeaturedCards: FEATURED_CARDS_FALLBACK,
    topicCardCount: 12,
    topicSceneName: "养育完美主义",
    // 知识卡与双版本手账海报
    cards: [],
    cardTags: ["全部"],
    activeCardTag: "全部",
    visibleCards: [],
    selectedCard: null,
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
    // 说法速查（10 场景 / 186 句 / 48 换法 / 60 原声）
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

  onLoad(options = {}) {
    this.swapSpeaker = createGentleSpeaker();
    const allowedTabs = ["topic", "cards", "stories", "phrases"];
    const tab = allowedTabs.includes(options.tab) ? options.tab : "";
    const requestedId = decodeURIComponent(options.id || "");
    this.setData({
      activeTab: tab || (requestedId ? "stories" : "topic"),
      requestedId,
    });
    this.loadLibrary();
  },

  onHide() {
    this.stopSwapMedia();
  },

  onUnload() {
    this.stopSwapMedia();
  },

  stopSwapMedia() {
    if (this.swapFlipTimer) {
      clearTimeout(this.swapFlipTimer);
      this.swapFlipTimer = null;
    }
    if (this.swapSpeaker) {
      this.swapSpeaker.stop((state) => {
        this.setData({ swapSpeaking: state.speaking, swapSubtitle: state.subtitle });
      });
    }
  },

  async loadLibrary() {
    this.setData({ loading: true, errorMessage: "" });
    try {
      const [payload, phrasePayload] = await Promise.all([
        api.getContentLibrary(),
        api.getPhraseLibrary().catch(() => null),
      ]);
      const cards = ((payload && payload.knowledge_cards) || []).map(decorateCard);
      const stories = ((payload && payload.stories) || []).map(decorateStory);
      const cardTags = uniqueTags(cards, "scene");
      const storyTags = uniqueTags(stories, "tag");

      const reqId = this.data.requestedId;
      const matchedStory = reqId ? stories.find((item) => item.id === reqId) : null;
      const matchedCard = !matchedStory && reqId ? cards.find((item) => item.id === reqId) : null;

      let activeTab = this.data.activeTab;
      if (matchedStory) activeTab = "stories";
      else if (matchedCard) activeTab = "cards";
      else if (!cards.length && stories.length && activeTab === "cards") activeTab = "stories";

      const activeCardTag = matchedCard ? matchedCard.scene : "全部";
      const visibleCards = activeCardTag === "全部" ? cards : cards.filter((item) => item.scene === activeCardTag);
      const selectedCard = matchedCard || visibleCards[0] || cards[0] || null;

      const activeStoryTag = matchedStory ? matchedStory.tag : "全部";
      const visibleStories = activeStoryTag === "全部" ? stories : stories.filter((item) => item.tag === activeStoryTag);
      const selectedStory = matchedStory || visibleStories[0] || stories[0] || null;

      // 整理说法库数据
      const rawScenes = (phrasePayload && Array.isArray(phrasePayload.scenes) ? phrasePayload.scenes : []);
      const phraseScenes = rawScenes.map((s) => s.scene).filter(Boolean);
      const phraseSceneMeta = {};
      rawScenes.forEach((s) => {
        if (s && s.scene) phraseSceneMeta[s.scene] = s;
      });
      const allPhrases = (phrasePayload && Array.isArray(phrasePayload.phrases) ? phrasePayload.phrases : []);
      const allSwaps = (phrasePayload && Array.isArray(phrasePayload.swaps) ? phrasePayload.swaps : []);
      const allVoices = (phrasePayload && Array.isArray(phrasePayload.parent_voices) ? phrasePayload.parent_voices : []);
      const firstPhraseScene = phraseScenes[0] || "";

      const topicCards = cards.filter((item) => String(item.scene || "").includes("完美主义") || String(item.id || "").startsWith("K-5") || String(item.id || "").startsWith("K-6"));
      const perfectionismCards = topicCards.filter((item) => {
        const num = Number(String(item.id || "").replace(/^K-/, ""));
        return String(item.scene || "").includes("完美主义") || (num >= 53 && num <= 64);
      });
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
        cardTags,
        activeCardTag,
        visibleCards,
        selectedCard,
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
    } catch (error) {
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
    const swaps = this.data.allSwaps.filter((it) => it.scene === scene);
    const voices = this.data.allVoices.filter((it) => it.scene === scene);
    const sceneAllPhrases = this.data.allPhrases.filter((it) => it.scene === scene);
    const phraseGroups = uniqueTags(sceneAllPhrases, "group");
    const slice = this.computeVisiblePhrases(sceneAllPhrases, "全部", false);
    const savedList = loadTonightPhrases();
    const firstSwap = swaps[0] || null;
    this.setData({
      activePhraseScene: scene,
      currentSceneMeta: meta,
      sceneSwaps: swaps,
      swapIndex: 0,
      swapIndexDisplay: this.padTwo(1),
      swapTotalDisplay: this.padTwo(swaps.length),
      currentSwap: firstSwap,
      swapFlipped: false,
      tonightPhrases: savedList,
      currentSwapSaved: Boolean(firstSwap && savedList.includes(firstSwap.better_phrase)),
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
    if (typeof wx.setClipboardData === "function") {
      wx.setClipboardData({
        data: text,
        success: () => wx.showToast({ title: "已复制这句温和说法", icon: "none" }),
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
    if (urls.length && typeof wx.previewImage === "function") {
      wx.previewImage({ current: current || urls[0], urls });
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
        if (res && res.statusCode === 200 && res.tempFilePath) {
          if (typeof wx.saveImageToPhotosAlbum === "function") {
            wx.saveImageToPhotosAlbum({
              filePath: res.tempFilePath,
              success: () => {
                this.setData({ exportingCard: false });
                wx.showToast({ title: "已保存海报到相册", icon: "success" });
              },
              fail: () => {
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
        this.setData({ exportingCard: false });
        this.exportKnowledgeCard();
      },
    });
  },

  switchTab(event) {
    const tab = event.currentTarget.dataset.tab;
    if (!tab || tab === this.data.activeTab) return;
    this.stopSwapMedia();
    this.setData({ activeTab: tab });
    if (tab === "stories" && this.data.selectedStory) {
      this.loadNextSteps(this.data.selectedStory.id);
    } else {
      this.setData({ nextSteps: [] });
    }
  },

  selectTag(event) {
    const tag = event.currentTarget.dataset.tag || "全部";
    if (this.data.activeTab === "cards") {
      const visibleCards = tag === "全部" ? this.data.cards : this.data.cards.filter((item) => item.scene === tag);
      const nextCard = visibleCards[0] || this.data.cards[0] || null;
      this.setData({
        activeCardTag: tag,
        visibleCards,
        selectedCard: nextCard,
        activePosterUrl: this.resolvePosterUrl(nextCard, this.data.posterEdition),
        posterLoadError: false,
      });
      return;
    }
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
    if (this.data.swapFlipping) return;
    this.stopSwapMedia();
    const targetFlipped = !this.data.swapFlipped;
    this.setData({ swapFlipping: true });
    this.swapFlipTimer = setTimeout(() => {
      this.setData({ swapFlipped: targetFlipped }, () => {
        this.swapFlipTimer = setTimeout(() => {
          this.setData({ swapFlipping: false });
          this.swapFlipTimer = null;
        }, 30);
      });
    }, 170);
  },

  toggleSwapReadAlong() {
    const swap = this.data.currentSwap;
    if (!swap || !swap.better_phrase) return;
    if (!this.swapSpeaker) this.swapSpeaker = createGentleSpeaker();
    if (this.data.swapSpeaking) {
      this.swapSpeaker.stop((state) => {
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
    const next = saveTonightPhrase(swap.better_phrase);
    this.setData({
      tonightPhrases: next,
      currentSwapSaved: true,
    });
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

  selectCard(event) {
    const id = event.currentTarget.dataset.id;
    const selectedCard = this.data.cards.find((item) => item.id === id);
    if (!selectedCard) return;
    this.setData({
      selectedCard,
      activePosterUrl: this.resolvePosterUrl(selectedCard, this.data.posterEdition),
      posterLoadError: false,
    }, () => {
      if (typeof wx.pageScrollTo === "function") wx.pageScrollTo({ selector: ".topic-breakdown", duration: 280 });
    });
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
    if (!storyId) {
      this.setData({ nextSteps: [] });
      return;
    }
    api.getContentMapNextStep(`story:${storyId}`)
      .then((res) => {
        if (this.data.selectedStory && this.data.selectedStory.id === storyId) {
          this.setData({ nextSteps: (res && Array.isArray(res.next) ? res.next : []) });
        }
      })
      .catch(() => {
        if (this.data.selectedStory && this.data.selectedStory.id === storyId) {
          this.setData({ nextSteps: [] });
        }
      });
  },

  openNextStepTarget(event) {
    const nextId = event.currentTarget.dataset.nextId || "";
    const url = pathFor(nextId);
    if (url) {
      wx.navigateTo({ url });
      return;
    }
    wx.switchTab({ url: "/pages/training/index" });
  },

  openCardById(event) {
    const cardId = event.currentTarget.dataset.cardId || "";
    if (!cardId) return;
    const url = pathFor(`card:${cardId}`);
    if (url) {
      wx.navigateTo({ url });
      return;
    }
    wx.switchTab({ url: "/pages/training/index" });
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
      footnote: card.authorityText ? `权威参考：${card.authorityText}` : "日常情绪理解与亲子沟通参考 · 非医疗诊断",
      previewOnSuccess: false,
      onHeight: (height, done) => this.setData({ shareCanvasHeight: height, exportingCard: true }, done),
      onSuccess: (tempFilePath) => {
        this.setData({ exportingCard: false });
        if (typeof wx.saveImageToPhotosAlbum === "function") {
          wx.saveImageToPhotosAlbum({
            filePath: tempFilePath,
            success: () => wx.showToast({ title: "已保存到相册", icon: "success" }),
            fail: () => {
              wx.showToast({ title: "请长按预览图保存", icon: "none" });
              if (typeof wx.previewImage === "function") {
                wx.previewImage({ current: tempFilePath, urls: [tempFilePath] });
              }
            },
          });
        } else if (typeof wx.previewImage === "function") {
          wx.previewImage({ current: tempFilePath, urls: [tempFilePath] });
        }
      },
      onFail: () => {
        this.setData({ exportingCard: false });
        wx.showToast({ title: "分享卡片生成失败，请稍后重试", icon: "none" });
      },
    });
  },

  toggleTopicVideo() {
    this.setData({ topicVideoOpen: !this.data.topicVideoOpen });
  },

  openTopicCard(event) {
    const id = event.currentTarget.dataset.id || "";
    const cards = this.data.cards || [];
    const matched = cards.find((item) => item.id === id) || cards[0] || null;
    const tag = (matched && matched.scene) || "全部";
    const visibleCards = tag === "全部" ? cards : cards.filter((item) => item.scene === tag);
    this.setData({
      activeTab: "cards",
      activeCardTag: tag,
      visibleCards: visibleCards.length ? visibleCards : cards,
      selectedCard: matched,
      activePosterUrl: this.resolvePosterUrl(matched, this.data.posterEdition),
      posterLoadError: false,
    }, () => {
      if (typeof wx.pageScrollTo === "function") wx.pageScrollTo({ selector: ".topic-breakdown", duration: 280 });
    });
  },

  openAllTopicCards() {
    const cards = this.data.cards || [];
    const sceneName = this.data.topicSceneName || "养育完美主义";
    const hasScene = (this.data.cardTags || []).includes(sceneName);
    const activeCardTag = hasScene ? sceneName : "全部";
    const visibleCards = activeCardTag === "全部" ? cards : cards.filter((item) => item.scene === activeCardTag);
    const selectedCard = visibleCards[0] || cards[0] || null;
    this.setData({
      activeTab: "cards",
      activeCardTag,
      visibleCards,
      selectedCard,
      activePosterUrl: this.resolvePosterUrl(selectedCard, this.data.posterEdition),
      posterLoadError: false,
    });
  },

  startPerfectionismSelfCheck() {
    wx.navigateTo({ url: "/pages/therapeutic-assessment-issue/index?mode=self_check" });
  },

  goHome() {
    wx.switchTab({ url: "/pages/home/index" });
  },
});
