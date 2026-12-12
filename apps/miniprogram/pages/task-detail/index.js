const { createSafeHomeApi } = require("../../services/api");
const { ensureServiceConsent, finishServiceConsent } = require("../../utils/serviceConsent");
const { joinRules, sanitizeTheorySource } = require("../../utils/card-text");
const { getUiThemeClass } = require("../../utils/uiTheme");
const { canShowPendingClinicalContent, isPendingClinicalCard } = require("../../utils/perfectionismFlow");
const api = createSafeHomeApi();

const CHECKIN_HANDOFF_KEY = "safehome:taskDetailCheckinHandoff";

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

function parseCsvParam(raw) {
  const decoded = safeDecode(raw);
  if (!decoded) return [];
  return decoded
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}

function parseIntensityParam(raw) {
  if (raw === undefined || raw === null || raw === "") return null;
  const num = Number(safeDecode(raw));
  if (!Number.isFinite(num)) return null;
  return Math.max(0, Math.min(10, Math.round(num)));
}

function tagsForIntensity(intensity) {
  if (intensity === null || intensity === undefined) return [];
  if (intensity >= 7) {
    return ["high_emotion_intensity", "pause_before_response", "body_awareness", "emotion_awareness"];
  }
  if (intensity >= 4) {
    return ["emotion_awareness", "cognitive_reappraisal", "parent_child_communication"];
  }
  return ["relationship_growth", "validation", "autonomy_support"];
}

function readStorageSafe(key, fallback = null) {
  try {
    const value = wx.getStorageSync(key);
    return value === undefined || value === null || value === "" ? fallback : value;
  } catch (error) {
    return fallback;
  }
}

function writeStorageSafe(key, value) {
  try {
    if (typeof wx !== "undefined" && typeof wx.setStorageSync === "function") {
      wx.setStorageSync(key, value);
    }
  } catch (error) {}
}

function anchorPhaseFor(secondsLeft, running) {
  if (secondsLeft <= 0) return "已完成 15 秒稳住，肩膀轻放下来";
  if (!running) return secondsLeft === 15 ? "准备就绪：吸气 4 秒 / 呼气 6 秒" : `已暂停，还剩 ${secondsLeft} 秒`;
  const elapsed = 15 - secondsLeft;
  if (elapsed < 4) return "慢慢吸气（4 秒）";
  if (elapsed < 10) return "缓缓吐气（6 秒）";
  return "最后 5 秒，把双脚踩稳地面";
}

// Legacy navigation IDs select a real card; they never provide fallback content.
const TASK_CARD_IDS = {
  emotion_education: "emotion_naming", emotion_awareness: "emotion_naming",
  body_regulation: "three_second_pause", pause_training: "three_second_pause",
  cognitive_adjustment: "cognitive_flexibility", alternative_thought: "cognitive_flexibility",
  communication_expression: "alternative_behavior", positive_interaction: "alternative_behavior",
  nonjudgmental_company: "nonjudgmental_response", relationship_repair: "nonjudgmental_response",
};

function buildTaskView(card) {
  const steps = Array.isArray(card.steps) ? card.steps.map((s) => String(s || "").trim()).filter(Boolean) : [];
  const exampleText = card.example_phrase || card.example || "";
  return {
    id: card.id,
    cardId: card.id,
    title: card.user_facing_title || card.title || "陪伴练习",
    subtitle: card.purpose || card.subtitle || "",
    scenario: card.suitable_scene || (card.suitable_for || [])[0] || "请按个人情况选择",
    duration: card.duration_minutes ? `${card.duration_minutes} 分钟` : "按个人节奏",
    stampDuration: card.duration_minutes ? `约${card.duration_minutes}分钟` : "轻起步",
    ageBandsText: Array.isArray(card.age_bands) ? card.age_bands.join("、") : "",
    goal: card.today_goal || steps[0] || "",
    anchor15s: card.anchor_15s || "",
    ifThen: card.if_then || "",
    hotPhrase: card.hot_phrase || "",
    calmPhrase: card.calm_phrase || "",
    planB: card.plan_b || "",
    theorySource: sanitizeTheorySource(card.theory_source || ""),
    steps,
    scripts: exampleText ? [exampleText] : [],
    boundaryNotice: card.boundary_notice || "陪伴练习不替代专业咨询或紧急帮助。",
    stopText: joinRules(card.stop_rules || card.not_suitable_for || []),
  };
}

function buildWizardSteps(task) {
  const steps = [];
  if (task && task.anchor15s) {
    steps.push({ key: "steady", label: "稳住", fullLabel: "15 秒稳住" });
  }
  if (task && Array.isArray(task.steps) && task.steps.length) {
    steps.push({ key: "steps", label: "照做", fullLabel: "照着做" });
  }
  if (task && (task.hotPhrase || task.calmPhrase || (task.scripts && task.scripts.length) || task.planB)) {
    steps.push({ key: "say", label: "换说", fullLabel: "直接这样说" });
  }
  steps.push({ key: "record", label: "打卡", fullLabel: "练完记一下" });
  return steps;
}

function buildWizardNavState(wizardSteps, index) {
  const list = Array.isArray(wizardSteps) && wizardSteps.length
    ? wizardSteps
    : [{ key: "record", label: "打卡", fullLabel: "练完记一下" }];
  const clamped = Math.max(0, Math.min(list.length - 1, Number(index) || 0));
  const current = list[clamped];
  const next = list[clamped + 1] || null;
  return {
    activeStepIndex: clamped,
    activeStepKey: current.key,
    isFirstStep: clamped === 0,
    isLastStep: clamped >= list.length - 1,
    nextStepLabel: next ? next.fullLabel : "",
  };
}

function buildEyebrowText({ topic, source, intensity, cardCount }) {
  if (topic) return cardCount > 1 ? `${topic}推荐` : topic;
  if (cardCount > 1) return "同批推荐";
  if (source === "repeat") return "再次练习";
  if (source === "thermometer" && intensity !== null && intensity !== undefined) {
    return `此刻 ${intensity} 分推荐`;
  }
  return "陪伴练习";
}

function dedupeIds(list) {
  const seen = new Set();
  const out = [];
  (list || []).forEach((item) => {
    const clean = String(item || "").trim();
    if (!clean || seen.has(clean)) return;
    seen.add(clean);
    out.push(clean);
  });
  return out;
}

Page({
  data: {
    uiThemeClass: getUiThemeClass(),
    task: null,
    cardList: [],
    cardCount: 0,
    currentCardIndex: 0,
    currentCardNumber: 1,
    eyebrowText: "陪伴练习",
    loading: true,
    errorMessage: "",
    diaryId: "",
    reflection: "",
    emotionLevel: 5,
    emotionTouched: false,
    serviceReady: false,
    serviceConsent: null,
    serviceEntryError: "",
    detailsOpen: false,
    theoryOpen: false,
    // 4 步向导动态进度状态
    wizardSteps: [],
    activeStepIndex: 0,
    activeStepKey: "record",
    isFirstStep: true,
    isLastStep: true,
    nextStepLabel: "",
    // 可勾选步骤
    stepCheckedMap: {},
    completedStepCount: 0,
    allStepsDone: false,
    // 15 秒呼吸倒计时
    anchorLeft: 15,
    anchorRunning: false,
    anchorPhaseText: anchorPhaseFor(15, false),
  },

  _anchorTimer: null,

  onLoad(options = {}) {
    this._consentDisposed = false;
    const explicitCardId = safeDecode(options.card_id || "").trim();
    const rawAliasId = safeDecode(options.id || "").trim();
    const mappedAliasId = rawAliasId ? (TASK_CARD_IDS[rawAliasId] || rawAliasId) : "";
    const batchCardIds = parseCsvParam(options.card_ids || "");
    const primaryCardId = explicitCardId || mappedAliasId || "";

    this._cardId = primaryCardId;
    this._requestedCardIds = dedupeIds([primaryCardId, ...batchCardIds]);
    this._tags = parseCsvParam(options.tags || "");
    this._intensity = parseIntensityParam(options.intensity);
    this._source = safeDecode(options.source || options.mode || "").trim();
    this._topic = safeDecode(options.topic || "").trim();
    this._rawCards = [];
    this._lastActiveCardId = "";

    const initialEmotion = this._intensity !== null ? this._intensity : 5;
    this.setData({
      uiThemeClass: getUiThemeClass(),
      diaryId: safeDecode(options.diary_id || ""),
      emotionLevel: initialEmotion,
      eyebrowText: buildEyebrowText({
        topic: this._topic,
        source: this._source,
        intensity: this._intensity,
        cardCount: this._requestedCardIds.length,
      }),
    });
  },

  onShow() {
    this._hidden = false;
    const nextUserId = (readStorageSafe("auth_user", null) || {}).id;
    const nextToken = readStorageSafe("auth_token", "");
    if (this._userId !== nextUserId || this._token !== nextToken) {
      this._lastActiveCardId = "";
    }
    this._userId = nextUserId;
    this._token = nextToken;
    this.setData({ uiThemeClass: getUiThemeClass() });
    return this.loadTask({ preserveCardId: this._lastActiveCardId });
  },

  isCurrentAccount() {
    return !this._hidden && !this._consentDisposed
      && this._userId === (readStorageSafe("auth_user", null) || {}).id
      && this._token === readStorageSafe("auth_token", "");
  },

  applyActiveCard(rawCards, index, { keepProgress = false } = {}) {
    const cards = Array.isArray(rawCards) ? rawCards : [];
    const clampedIndex = Math.max(0, Math.min(cards.length - 1, Number(index) || 0));
    const card = cards[clampedIndex];
    if (!card) return;
    const task = buildTaskView(card);
    const wizardSteps = buildWizardSteps(task);
    const stepIdx = keepProgress ? Math.min(this.data.activeStepIndex, wizardSteps.length - 1) : 0;
    const navState = buildWizardNavState(wizardSteps, stepIdx);
    const defaultEmotion = this._intensity !== null ? this._intensity : 5;

    this._rawCards = cards;
    this._lastActiveCardId = task.cardId;

    const patch = {
      loading: false,
      errorMessage: "",
      task,
      cardList: cards.map((item) => ({
        id: item.id,
        title: item.user_facing_title || item.title || "陪伴练习",
      })),
      cardCount: cards.length,
      currentCardIndex: clampedIndex,
      currentCardNumber: clampedIndex + 1,
      eyebrowText: buildEyebrowText({
        topic: this._topic,
        source: this._source,
        intensity: this._intensity,
        cardCount: cards.length,
      }),
      wizardSteps,
      ...navState,
    };

    if (!keepProgress) {
      patch.detailsOpen = false;
      patch.theoryOpen = false;
      patch.stepCheckedMap = {};
      patch.completedStepCount = 0;
      patch.allStepsDone = false;
      patch.anchorLeft = 15;
      patch.anchorRunning = false;
      patch.anchorPhaseText = anchorPhaseFor(15, false);
      patch.reflection = "";
      patch.emotionLevel = defaultEmotion;
      patch.emotionTouched = false;
    }

    this.setData(patch);
  },

  async loadTask(options = {}) {
    const preserveCardId = options && options.preserveCardId ? String(options.preserveCardId) : "";
    const keepProgress = Boolean(options && options.keepProgress);
    const requestId = this._requestId = (this._requestId || 0) + 1;
    if (!keepProgress) {
      this.setData({ task: null, loading: true, errorMessage: "" });
    }
    try {
      const pendingGate = canShowPendingClinicalContent();
      const requestedIds = this._requestedCardIds || (this._cardId ? [this._cardId] : []);
      let resolvedCards = [];

      if (requestedIds.length) {
        const result = await api.listCards();
        if (requestId !== this._requestId || !this.isCurrentAccount()) return false;
        const rawAll = (result && result.items) || [];
        const allowedCards = pendingGate.allowed
          ? rawAll
          : rawAll.filter((item) => !isPendingClinicalCard(item));
        const cardMap = {};
        allowedCards.forEach((item) => {
          cardMap[item.id] = item;
        });
        const matched = requestedIds.map((id) => cardMap[id]).filter(Boolean);
        const requestedBlocked = !pendingGate.allowed && rawAll.some((item) => requestedIds.includes(item.id) && isPendingClinicalCard(item));
        if (matched.length) {
          resolvedCards = matched;
        } else if (requestedBlocked && allowedCards.length) {
          resolvedCards = allowedCards.slice(0, 3);
        } else {
          throw new Error("这张训练卡当前未开放，请返回选择可用练习。");
        }
      } else {
        const queryTags = (this._tags && this._tags.length)
          ? this._tags
          : tagsForIntensity(this._intensity);
        let rawItems = [];
        if (typeof api.recommendCards === "function") {
          try {
            const recResult = await api.recommendCards({ tags: queryTags, limit: 3 });
            if (requestId !== this._requestId || !this.isCurrentAccount()) return false;
            rawItems = (recResult && recResult.items) || [];
          } catch (recError) {
            rawItems = [];
          }
        }
        if (!rawItems.length) {
          const listResult = await api.listCards();
          if (requestId !== this._requestId || !this.isCurrentAccount()) return false;
          rawItems = (listResult && listResult.items) || [];
        }
        const allowedCards = pendingGate.allowed
          ? rawItems
          : rawItems.filter((item) => !isPendingClinicalCard(item));
        resolvedCards = allowedCards.slice(0, 3);
        if (!resolvedCards.length) {
          throw new Error("暂时没有可用的训练卡，请返回重新选择。");
        }
      }

      const targetIndex = preserveCardId
        ? Math.max(0, resolvedCards.findIndex((item) => item.id === preserveCardId))
        : 0;
      const isSameCard = Boolean(keepProgress && this.data.task && resolvedCards[targetIndex] && resolvedCards[targetIndex].id === this.data.task.cardId);
      this.applyActiveCard(resolvedCards, targetIndex, { keepProgress: isSameCard });
      return true;
    } catch (error) {
      if (requestId === this._requestId && this.isCurrentAccount()) {
        this.setData({ loading: false, task: null, errorMessage: error.message || "训练卡未加载成功，请重试。" });
      }
      return false;
    }
  },

  switchNextCard() {
    const cards = this._rawCards || [];
    if (cards.length <= 1 || this._consentDisposed) return;
    this.stopAnchorTimer();
    vibrateLight();
    const nextIndex = (this.data.currentCardIndex + 1) % cards.length;
    this.applyActiveCard(cards, nextIndex, { keepProgress: false });
  },

  selectWizardStep(event) {
    const idx = Number(event && event.currentTarget && event.currentTarget.dataset && event.currentTarget.dataset.index);
    if (!Number.isFinite(idx) || idx < 0 || idx >= this.data.wizardSteps.length) return;
    if (idx === this.data.activeStepIndex) return;
    if (this.data.activeStepKey === "steady" && this.data.anchorRunning) {
      this.stopAnchorTimer();
    }
    vibrateLight();
    this.setData(buildWizardNavState(this.data.wizardSteps, idx));
  },

  goNextStep() {
    if (this.data.isLastStep) {
      return this.finishPractice();
    }
    if (this.data.activeStepKey === "steady" && this.data.anchorRunning) {
      this.stopAnchorTimer();
    }
    vibrateLight();
    this.setData(buildWizardNavState(this.data.wizardSteps, this.data.activeStepIndex + 1));
    return undefined;
  },

  goPrevStep() {
    if (this.data.isFirstStep) return;
    if (this.data.activeStepKey === "steady" && this.data.anchorRunning) {
      this.stopAnchorTimer();
    }
    vibrateLight();
    this.setData(buildWizardNavState(this.data.wizardSteps, this.data.activeStepIndex - 1));
  },

  stopAnchorTimer() {
    if (this._anchorTimer) {
      clearInterval(this._anchorTimer);
      this._anchorTimer = null;
    }
    if (!this._consentDisposed && this.data.anchorRunning) {
      this.setData({
        anchorRunning: false,
        anchorPhaseText: anchorPhaseFor(this.data.anchorLeft, false),
      });
    }
  },

  toggleAnchorCountdown() {
    if (this._consentDisposed) return;
    if (this.data.anchorRunning) {
      this.stopAnchorTimer();
      return;
    }
    vibrateLight();
    const startSec = this.data.anchorLeft <= 0 ? 15 : this.data.anchorLeft;
    this.setData({
      anchorRunning: true,
      anchorLeft: startSec,
      anchorPhaseText: anchorPhaseFor(startSec, true),
    });
    this._anchorTimer = setInterval(() => {
      if (this._consentDisposed) {
        clearInterval(this._anchorTimer);
        this._anchorTimer = null;
        return;
      }
      const next = this.data.anchorLeft - 1;
      if (next <= 0) {
        clearInterval(this._anchorTimer);
        this._anchorTimer = null;
        vibrateLight();
        this.setData({
          anchorRunning: false,
          anchorLeft: 0,
          anchorPhaseText: anchorPhaseFor(0, false),
        });
        return;
      }
      this.setData({
        anchorLeft: next,
        anchorPhaseText: anchorPhaseFor(next, true),
      });
    }, 1000);
  },

  resetAnchorCountdown() {
    this.stopAnchorTimer();
    this.setData({
      anchorLeft: 15,
      anchorRunning: false,
      anchorPhaseText: anchorPhaseFor(15, false),
    });
  },

  toggleStepChecked(event) {
    const idx = Number(event.currentTarget.dataset.index);
    if (!Number.isFinite(idx) || idx < 0) return;
    vibrateLight();
    const nextMap = { ...(this.data.stepCheckedMap || {}) };
    nextMap[idx] = !nextMap[idx];
    const completedStepCount = Object.values(nextMap).filter(Boolean).length;
    const totalSteps = (this.data.task && Array.isArray(this.data.task.steps)) ? this.data.task.steps.length : 0;
    this.setData({
      stepCheckedMap: nextMap,
      completedStepCount,
      allStepsDone: totalSteps > 0 && completedStepCount >= totalSteps,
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
            wx.showToast({ title: "已复制这句话", icon: "none" });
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

  onHide() {
    this._hidden = true;
    this._requestId = (this._requestId || 0) + 1;
    this.stopAnchorTimer();
    finishServiceConsent(this, false);
    const defaultEmotion = this._intensity !== null && this._intensity !== undefined ? this._intensity : 5;
    this.setData({
      task: null,
      serviceReady: false,
      reflection: "",
      emotionLevel: defaultEmotion,
      emotionTouched: false,
      detailsOpen: false,
      theoryOpen: false,
      stepCheckedMap: {},
      completedStepCount: 0,
      allStepsDone: false,
      anchorLeft: 15,
      anchorRunning: false,
      anchorPhaseText: anchorPhaseFor(15, false),
    });
  },

  onUnload() {
    this._consentDisposed = true;
    this.onHide();
  },

  goBack() {
    wx.navigateBack({
      fail: () => {
        if (typeof wx.switchTab === "function") {
          wx.switchTab({
            url: "/pages/training/index",
            fail: () => {
              if (typeof wx.showToast === "function") {
                wx.showToast({ title: "页面切换失败，请稍后再试", icon: "none" });
              }
            },
          });
        }
      },
    });
  },

  returnToPrivacyHome() {
    wx.switchTab({
      url: "/pages/home/index",
      fail: () => {
        if (typeof wx.showToast === "function") {
          wx.showToast({ title: "页面切换失败，请稍后再试", icon: "none" });
        }
      },
    });
  },

  onServiceConsent(event) {
    finishServiceConsent(this, !!event.detail.agreed);
  },

  async beginReflection() {
    if (!this.data.task || !this.isCurrentAccount() || this._consentPending) return;
    this.setData({ serviceEntryError: "" });
    try {
      const agreed = await ensureServiceConsent(this, api, "checkin");
      if (this.isCurrentAccount()) this.setData({ serviceReady: agreed });
    } catch (error) {
      if (this.isCurrentAccount()) this.setData({ serviceEntryError: error.message || "知情说明暂时无法确认。" });
    }
  },

  onReflectionInput(event) {
    if (this.data.serviceReady && this.isCurrentAccount()) {
      this.setData({ reflection: event.detail.value });
    }
  },

  onEmotionLevelChange(event) {
    if (this.data.serviceReady && this.isCurrentAccount()) {
      this.setData({ emotionLevel: Number(event.detail.value), emotionTouched: true });
    }
  },

  toggleDetails() {
    const next = !this.data.detailsOpen;
    this.setData({ detailsOpen: next, theoryOpen: next });
  },

  toggleTheory() {
    this.toggleDetails();
  },

  async finishPractice() {
    if (this._openingCheckin || !this.data.task || !this.isCurrentAccount()) return;
    this._openingCheckin = true;
    // 在跳转（可能触发 onHide 清空表单）前完整抓取当前卡片与填写的感受、情绪强度
    const activeCardId = this.data.task.cardId;
    const feeling = String(this.data.reflection || "").trim();
    const hasIntensity = Boolean(this.data.emotionTouched || this.data.serviceReady || feeling);
    const beforeIntensity = Math.max(0, Math.min(10, Math.round(Number(this.data.emotionLevel) || 0)));
    try {
      if (!await this.loadTask({ preserveCardId: activeCardId, keepProgress: true })) return;
      const task = this.data.task;
      if (!task) return;
      if (feeling || hasIntensity) {
        writeStorageSafe(CHECKIN_HANDOFF_KEY, {
          user_id: String((readStorageSafe("auth_user", null) || {}).id || ""),
          card_id: task.cardId,
          feeling,
          note: feeling,
          before_intensity: hasIntensity ? beforeIntensity : null,
          has_intensity: hasIntensity,
          created_at: Date.now(),
        });
      }
      const queryParts = [
        `card_id=${encodeURIComponent(task.cardId)}`,
        `card_title=${encodeURIComponent(task.title)}`,
      ];
      if (this.data.diaryId) {
        queryParts.push(`diary_id=${encodeURIComponent(this.data.diaryId)}`);
      }
      if (feeling) {
        const urlFeeling = feeling.slice(0, 240);
        queryParts.push(`feeling=${encodeURIComponent(urlFeeling)}`);
        queryParts.push(`note=${encodeURIComponent(urlFeeling)}`);
      }
      if (hasIntensity) {
        queryParts.push(`before_intensity=${encodeURIComponent(String(beforeIntensity))}`);
      }
      wx.navigateTo({
        url: `/subpackages/tools/pages/checkin/index?${queryParts.join("&")}`,
        fail: () => {
          if (typeof wx.showToast === "function") {
            wx.showToast({ title: "页面暂时未能打开，请稍后再试", icon: "none" });
          }
        },
      });
    } finally {
      this._openingCheckin = false;
    }
  },
});
