const { createSafeHomeApi } = require("../../../../services/api");
const { beginServiceEntry, finishServiceConsent } = require("../../../../utils/serviceConsent");
const { isLoggedIn, requireLogin } = require("../../../../utils/authGuard");
const { createResilientForm } = require("../../../../utils/resilientForm");
const { getUiTheme, getUiThemeClass, THEME_MINIMAL } = require("../../../../utils/uiTheme");
const safetyState = require("../../../../utils/safetyState");
const { evaluateOfflineRisk } = require("../../../../utils/generatedRiskRules");

const api = createSafeHomeApi();
const CHECKIN_HANDOFF_KEY = "safehome:taskDetailCheckinHandoff";
const HANDOFF_TTL_MS = 15 * 60 * 1000;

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

function readStorageSafe(key, fallback = null) {
  try {
    const value = wx.getStorageSync(key);
    return value === undefined || value === null || value === "" ? fallback : value;
  } catch (error) {
    return fallback;
  }
}

function removeStorageSafe(key) {
  try {
    if (typeof wx !== "undefined" && typeof wx.removeStorageSync === "function") {
      wx.removeStorageSync(key);
    }
  } catch (error) {}
}

function parseHandoffPayload(cardId, options = {}) {
  const urlFeeling = safeDecode((options && (options.feeling || options.note)) || "").trim();
  const rawUrlIntensity = options && options.before_intensity !== undefined && options.before_intensity !== ""
    ? Number(safeDecode(options.before_intensity))
    : null;
  let cache = readStorageSafe(CHECKIN_HANDOFF_KEY, null);
  const currentUserId = String((readStorageSafe("auth_user", null) || {}).id || "");
  const cacheOwnerOk = !cache || !cache.user_id || cache.user_id === currentUserId;
  const cacheValid = Boolean(
    cache && typeof cache === "object"
    && cacheOwnerOk
    && cache.card_id === cardId
    && Number.isFinite(Number(cache.created_at))
    && Date.now() - Number(cache.created_at) <= HANDOFF_TTL_MS,
  );
  if (!cacheValid) cache = null;
  const feeling = (cache && String(cache.feeling || cache.note || "").trim()) || urlFeeling;
  const rawIntensity = cache && cache.has_intensity && cache.before_intensity !== null && cache.before_intensity !== undefined
    ? Number(cache.before_intensity)
    : rawUrlIntensity;
  const hasIntensity = rawIntensity !== null && Number.isFinite(rawIntensity) && rawIntensity >= 0 && rawIntensity <= 10;
  return {
    usedCache: Boolean(cache),
    feeling,
    beforeIntensity: hasIntensity ? Math.round(rawIntensity) : null,
    hasIntensity,
  };
}

const REFLECTION_PROMPTS = ["这次做到哪一步？", "练习前后情绪有什么变化？", "下次想轻一点尝试什么？"];

function buildPromptItems(prompts = [], reflectionText = "", pulsingPrompt = "") {
  const current = String(reflectionText || "");
  return (Array.isArray(prompts) ? prompts : []).map((text) => ({
    text,
    applied: Boolean(text && current.includes(text)),
    pulsing: Boolean(text && pulsingPrompt && text === pulsingPrompt),
  }));
}

function sanitizePromptText(raw) {
  return String(raw || "")
    .replace(/\s*\u00b7\s*/g, "、")
    .trim();
}

function extractCardPrompts(card) {
  if (!card || typeof card !== "object") {
    return {
      cardTitle: "",
      beforeNotePrompt: "",
      afterNotePrompt: "",
      reflectionQuestions: [],
      hasCompletePrompts: false,
    };
  }
  const cardTitle = sanitizePromptText(card.user_facing_title || card.title || "");
  const beforeNotePrompt = sanitizePromptText(card.before_note_prompt || card.pre_practice_prompt || "");
  const afterNotePrompt = sanitizePromptText(card.after_note_prompt || card.post_practice_prompt || "");
  const rawQuestions = Array.isArray(card.reflection_questions) ? card.reflection_questions : [];
  const seen = new Set();
  const reflectionQuestions = [];
  rawQuestions.forEach((item) => {
    const clean = sanitizePromptText(item);
    if (clean && !seen.has(clean)) {
      seen.add(clean);
      reflectionQuestions.push(clean);
    }
  });
  const topQuestions = reflectionQuestions.slice(0, 3);
  return {
    cardTitle,
    beforeNotePrompt,
    afterNotePrompt,
    reflectionQuestions: topQuestions,
    hasCompletePrompts: Boolean(beforeNotePrompt && afterNotePrompt && topQuestions.length),
  };
}

// 前后分数不给默认值：没拖过滑块就不记分；0 分写“平静”。
const UNSET_SCORE_TEXT = "还没选，拖一下滑块";
function scoreText(isSet, value) {
  if (!isSet) return UNSET_SCORE_TEXT;
  return `${value} / 10${Number(value) === 0 ? "（平静）" : ""}`;
}

function buildCoolingFeedback(beforeSet, afterSet, before, after) {
  if (!beforeSet || !afterSet) {
    return { showCoolingBadge: false, coolingBadgeText: "", coolingBadgeTone: "calm" };
  }
  const b = Number(before);
  const a = Number(after);
  if (!Number.isFinite(b) || !Number.isFinite(a)) {
    return { showCoolingBadge: false, coolingBadgeText: "", coolingBadgeTone: "calm" };
  }
  const diff = b - a;
  if (diff > 0) {
    return {
      showCoolingBadge: true,
      coolingBadgeText: `${b} -> ${a} / 轻了 ${diff} 分`,
      coolingBadgeTone: "calm",
    };
  }
  if (diff === 0) {
    return {
      showCoolingBadge: true,
      coolingBadgeText: `${b} -> ${a} / 保持平稳`,
      coolingBadgeTone: "flat",
    };
  }
  return {
    showCoolingBadge: true,
    coolingBadgeText: `${b} -> ${a} / 上升了 ${Math.abs(diff)} 分`,
    coolingBadgeTone: "warm",
  };
}

Page({
  retryServiceEntry() { return this.onLoad(this._entryOptions || {}); },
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
  data: {
    uiThemeClass: getUiThemeClass(),
    isMinimalTheme: getUiTheme() === THEME_MINIMAL,
    serviceReady: false,
    needsLogin: false,
    cardId: "",
    diaryId: "",
    cardTitle: "这张训练卡",
    sourceRecommendationId: "",
    emotionBefore: 5,
    emotionAfter: 5,
    beforeSet: false,
    afterSet: false,
    beforeText: UNSET_SCORE_TEXT,
    afterText: UNSET_SCORE_TEXT,
    showCoolingBadge: false,
    coolingBadgeText: "",
    coolingBadgeTone: "calm",
    notesOpen: false,
    helpfulnessOptions: [
      { label: "有帮助", value: "helpful" },
      { label: "一般", value: "neutral" },
      { label: "暂时没有帮助", value: "not_helpful_yet" },
    ],
    helpfulnessRating: "",
    skipReason: "",
    reflection: "",
    beforeNotePrompt: "",
    afterNotePrompt: "",
    reflectionPrompts: REFLECTION_PROMPTS,
    reflectionPromptItems: buildPromptItems(REFLECTION_PROMPTS, "", ""),
    reflectionPromptsText: REFLECTION_PROMPTS.join(" / "),
    submitting: false,
    successMessage: "",
    errorMessage: "",
    saveStatus: "尚未填写",
    draftRestored: false,
    slowSubmitting: false,
    submitted: false,
  },

  onLoad(options = {}) {
    this.syncUiTheme();
    this._entryOptions = options || {};
    if (!isLoggedIn()) {
      this.setData({ needsLogin: true, serviceReady: false });
    } else {
      this.setData({ needsLogin: false });
    }
    return beginServiceEntry(this, api, "checkin", options, "/subpackages/tools/pages/checkin/index");
  },
  onShow() {
    this.syncUiTheme();
    if (!isLoggedIn()) {
      this.setData({ needsLogin: true, serviceReady: false });
      return;
    }
    if (this.data.needsLogin && isLoggedIn()) {
      this.setData({ needsLogin: false });
      this.onLoad(this._entryOptions || {});
    }
  },
  syncUiTheme() {
    const uiThemeClass = getUiThemeClass();
    const isMinimalTheme = getUiTheme() === THEME_MINIMAL;
    if (this.data.uiThemeClass !== uiThemeClass || this.data.isMinimalTheme !== isMinimalTheme) {
      this.setData({ uiThemeClass, isMinimalTheme });
    }
  },
  loadAfterConsent(options) {
    const cardId = safeDecode((options && options.card_id) || "");
    const diaryId = safeDecode((options && options.diary_id) || "");
    const explicitCardTitle = safeDecode((options && options.card_title) || "").trim();
    const hasExplicitTitle = Boolean(explicitCardTitle && explicitCardTitle !== "这张训练卡");
    const handoff = parseHandoffPayload(cardId, options);
    const selectedCard = readStorageSafe("safehome:selectedTrainingCard", null);
    const matchedSelectedCard = selectedCard && selectedCard.id === cardId ? selectedCard : null;
    const cachedPrompts = extractCardPrompts(matchedSelectedCard);
    const cardTitle = hasExplicitTitle ? sanitizePromptText(explicitCardTitle) : (cachedPrompts.cardTitle || "这张训练卡");
    const initialReflectionPrompts = cachedPrompts.reflectionQuestions.length
      ? cachedPrompts.reflectionQuestions
      : REFLECTION_PROMPTS;
    const redirectParts = [
      `card_id=${encodeURIComponent(cardId)}`,
      `diary_id=${encodeURIComponent(diaryId)}`,
    ];
    if (hasExplicitTitle) redirectParts.push(`card_title=${encodeURIComponent(explicitCardTitle)}`);
    if (handoff.feeling) redirectParts.push(`feeling=${encodeURIComponent(handoff.feeling.slice(0, 240))}`);
    if (handoff.hasIntensity) redirectParts.push(`before_intensity=${encodeURIComponent(String(handoff.beforeIntensity))}`);
    if (!requireLogin({
      redirectUrl: `/subpackages/tools/pages/checkin/index?${redirectParts.join("&")}`,
      message: "请先登录后再记录练习。",
    })) {
      this.setData({ serviceReady: false, needsLogin: true });
      return;
    }
    this.draftController = createResilientForm({
      storageKey: `safehome:resilientDraft:checkin:${cardId}:${diaryId || "none"}`,
      fields: ["emotionBefore", "emotionAfter", "beforeSet", "afterSet", "helpfulnessRating", "skipReason", "reflection"],
      submissionPrefix: "checkin",
      hasContent: (values) => Boolean(String(values.reflection || "").trim() || String(values.skipReason || "").trim() || values.helpfulnessRating || values.beforeSet || values.afterSet),
    });
    const restored = this.draftController.restore();
    const values = restored ? { ...restored.values } : {};
    let prefilledFromTask = false;
    if (handoff.feeling) {
      values.reflection = handoff.feeling;
      prefilledFromTask = true;
    }
    if (handoff.hasIntensity) {
      values.emotionBefore = handoff.beforeIntensity;
      values.beforeSet = true;
      prefilledFromTask = true;
    }
    if (handoff.usedCache) {
      removeStorageSafe(CHECKIN_HANDOFF_KEY);
    }
    const nextBeforeSet = Boolean(values.beforeSet);
    const nextAfterSet = Boolean(values.afterSet);
    const nextBefore = values.emotionBefore !== undefined ? values.emotionBefore : this.data.emotionBefore;
    const nextAfter = values.emotionAfter !== undefined ? values.emotionAfter : this.data.emotionAfter;
    const hasNotes = Boolean(String(values.reflection || "").trim() || String(values.skipReason || "").trim());
    this.setData({
      cardId,
      diaryId,
      cardTitle,
      beforeNotePrompt: cachedPrompts.beforeNotePrompt,
      afterNotePrompt: cachedPrompts.afterNotePrompt,
      reflectionPrompts: initialReflectionPrompts,
      reflectionPromptItems: buildPromptItems(initialReflectionPrompts, values.reflection || "", ""),
      reflectionPromptsText: initialReflectionPrompts.join(" / "),
      sourceRecommendationId: matchedSelectedCard ? matchedSelectedCard.sourceRecommendationId || "" : "",
      ...values,
      beforeText: scoreText(nextBeforeSet, nextBefore),
      afterText: scoreText(nextAfterSet, nextAfter),
      ...buildCoolingFeedback(nextBeforeSet, nextAfterSet, nextBefore, nextAfter),
      notesOpen: hasNotes,
      saveStatus: prefilledFromTask
        ? "已自动带入刚才填写的感受与情绪强度"
        : (restored ? restored.saveStatus : "尚未填写"),
      draftRestored: Boolean(restored && !prefilledFromTask),
    }, () => {
      if (prefilledFromTask && this.draftController) {
        this.draftController.flush(this.data);
      }
      if (cardId && (!cachedPrompts.hasCompletePrompts || (!hasExplicitTitle && !cachedPrompts.cardTitle))) {
        this.resolveCardPrompts(cardId, { preserveExplicitTitle: hasExplicitTitle });
      }
    });
  },

  resolveCardTitle(cardId) {
    return this.resolveCardPrompts(cardId, { preserveExplicitTitle: false });
  },

  resolveCardPrompts(cardId, options = {}) {
    if (!cardId || this._consentDisposed || typeof api.listCards !== "function") return;
    const reqId = this._cardPromptReqId = (this._cardPromptReqId || 0) + 1;
    this._cardTitleReqId = reqId;
    const preserveExplicitTitle = Boolean(options && options.preserveExplicitTitle);
    api.listCards()
      .then((res) => {
        if (this._consentDisposed || reqId !== this._cardPromptReqId || this.data.cardId !== cardId) return;
        const items = Array.isArray(res && res.items)
          ? res.items
          : Array.isArray(res)
            ? res
            : [];
        const card = items.find((item) => item && String(item.id || "") === cardId);
        if (!card) return;
        const parsed = extractCardPrompts(card);
        const patch = {};
        if (parsed.cardTitle && (!preserveExplicitTitle || !this.data.cardTitle || this.data.cardTitle === "这张训练卡")) {
          patch.cardTitle = parsed.cardTitle;
        }
        if (parsed.beforeNotePrompt) {
          patch.beforeNotePrompt = parsed.beforeNotePrompt;
        }
        if (parsed.afterNotePrompt) {
          patch.afterNotePrompt = parsed.afterNotePrompt;
        }
        if (parsed.reflectionQuestions.length) {
          patch.reflectionPrompts = parsed.reflectionQuestions;
          patch.reflectionPromptItems = buildPromptItems(parsed.reflectionQuestions, this.data.reflection || "", "");
          patch.reflectionPromptsText = parsed.reflectionQuestions.join(" / ");
        }
        if (Object.keys(patch).length) {
          this.setData(patch);
        }
      })
      .catch(() => {});
  },

  onHide() { if (this.draftController && !this.data.submitting && !this.data.submitted) this.setData(this.draftController.flush(this.data)); },
  onUnload() {
    this._consentDisposed = true;
    this._cardTitleReqId = (this._cardTitleReqId || 0) + 1;
    this._cardPromptReqId = (this._cardPromptReqId || 0) + 1;
    if (this.slowTimer) {
      clearTimeout(this.slowTimer);
      this.slowTimer = null;
    }
    if (this._promptPulseTimer) {
      clearTimeout(this._promptPulseTimer);
      this._promptPulseTimer = null;
    }
    finishServiceConsent(this, false);
    if (this.draftController && !this.data.submitting && !this.data.submitted) this.draftController.flush(this.data);
  },

  scheduleDraftSave() {
    if (!this.draftController || this.data.submitted) return;
    this.setData({ saveStatus: "正在保存草稿…" });
    this.draftController.schedule(this.data, (status) => this.setData(status));
  },

  toggleNotes() {
    vibrateLight();
    this.setData({ notesOpen: !this.data.notesOpen });
  },

  onEmotionBeforeChange(event) {
    const value = Number(event.detail.value);
    this.setData({
      emotionBefore: value,
      beforeSet: true,
      beforeText: scoreText(true, value),
      ...buildCoolingFeedback(true, this.data.afterSet, value, this.data.emotionAfter),
      successMessage: "",
      errorMessage: "",
    }, () => this.scheduleDraftSave());
  },

  onEmotionAfterChange(event) {
    const value = Number(event.detail.value);
    this.setData({
      emotionAfter: value,
      afterSet: true,
      afterText: scoreText(true, value),
      ...buildCoolingFeedback(this.data.beforeSet, true, this.data.emotionBefore, value),
      successMessage: "",
      errorMessage: "",
    }, () => this.scheduleDraftSave());
  },

  onReflectionInput(event) {
    const nextVal = event.detail.value;
    this.setData({
      reflection: nextVal,
      reflectionPromptItems: buildPromptItems(this.data.reflectionPrompts, nextVal, ""),
      successMessage: "",
      errorMessage: "",
    }, () => this.scheduleDraftSave());
  },

  tapReflectionPrompt(event) {
    const prompt = sanitizePromptText((event && event.currentTarget && event.currentTarget.dataset && event.currentTarget.dataset.prompt) || "");
    if (!prompt) return;
    vibrateLight();
    const current = String(this.data.reflection || "");
    if (current.includes(prompt)) {
      if (!this.data.notesOpen) {
        this.setData({ notesOpen: true });
      }
      if (typeof wx !== "undefined" && typeof wx.showToast === "function") {
        wx.showToast({ title: "这句引导已在复盘里了", icon: "none" });
      }
      return;
    }
    const trimmed = current.trimEnd();
    const nextReflection = trimmed ? `${trimmed}\n${prompt}` : prompt;
    const isHighTension = Boolean(this.data.afterSet && Number(this.data.emotionAfter) >= 8);
    const pulseKey = isHighTension ? "" : prompt;
    if (this._promptPulseTimer) {
      clearTimeout(this._promptPulseTimer);
      this._promptPulseTimer = null;
    }
    this.setData({
      reflection: nextReflection,
      reflectionPromptItems: buildPromptItems(this.data.reflectionPrompts, nextReflection, pulseKey),
      notesOpen: true,
      successMessage: "",
      errorMessage: "",
    }, () => this.scheduleDraftSave());
    if (pulseKey) {
      this._promptPulseTimer = setTimeout(() => {
        this._promptPulseTimer = null;
        if (this._consentDisposed) return;
        this.setData({
          reflectionPromptItems: buildPromptItems(this.data.reflectionPrompts, this.data.reflection, ""),
        });
      }, 420);
    }
  },

  chooseHelpfulness(event) {
    vibrateLight();
    this.setData({
      helpfulnessRating: event.currentTarget.dataset.value || "",
      successMessage: "",
      errorMessage: "",
    }, () => this.scheduleDraftSave());
  },

  onSkipReasonInput(event) {
    this.setData({ skipReason: event.detail.value, successMessage: "", errorMessage: "" }, () => this.scheduleDraftSave());
  },

  async submitCheckin() {
    if (this.data.submitting || this.data.submitted || this._consentDisposed) return;
    if (!this.data.cardId) {
      this.setData({ errorMessage: "缺少训练卡信息，请返回重新选择训练卡。" });
      return;
    }

    const combinedText = [this.data.reflection, this.data.skipReason].map((s) => String(s || "").trim()).filter(Boolean).join("\n");
    let offlineRisk = null;
    try {
      const engineState = safetyState && typeof safetyState.getEngineState === "function" ? safetyState.getEngineState() : {};
      offlineRisk = evaluateOfflineRisk({ text: combinedText }, { state: engineState });
    } catch (e) {
      offlineRisk = null;
    }
    if (offlineRisk && (offlineRisk.risk_tier === "high" || offlineRisk.risk_level === "high")) {
      if (safetyState && typeof safetyState.applyRiskAssessment === "function") safetyState.applyRiskAssessment(offlineRisk);
      this.openEmergencyGuide(offlineRisk.risk_subtype);
      return;
    }

    if (this.draftController) this.setData(this.draftController.flush(this.data));
    this.setData({ submitting: true, slowSubmitting: false, successMessage: "", errorMessage: "" });
    if (this.slowTimer) clearTimeout(this.slowTimer);
    this.slowTimer = setTimeout(() => {
      this.slowTimer = null;
      if (!this._consentDisposed) this.setData({ slowSubmitting: true });
    }, 8000);

    try {
      const res = await api.createCheckin({
        card_id: this.data.cardId,
        diary_id: this.data.diaryId || undefined,
        completed: true,
        emotion_before: this.data.beforeSet ? this.data.emotionBefore : undefined,
        emotion_after: this.data.afterSet ? this.data.emotionAfter : undefined,
        reflection: this.data.reflection.trim(),
        helpfulness_rating: this.data.helpfulnessRating || undefined,
        skip_reason: this.data.skipReason.trim() || undefined,
        source_recommendation_id: this.data.sourceRecommendationId || undefined,
        client_submission_id: this.draftController ? this.draftController.getSubmissionId() : undefined,
      });

      const ra = res && res.risk_assessment && typeof res.risk_assessment === "object" ? res.risk_assessment : null;
      const isHighRisk = Boolean(res && (res.risk_level === "high" || (ra && (ra.risk_tier === "high" || ra.risk_level === "high"))));
      if (isHighRisk) {
        if (this.draftController) this.draftController.clear();
        if (safetyState && typeof safetyState.applyRiskAssessment === "function") {
          safetyState.applyRiskAssessment(ra || { risk_tier: "high", risk_level: "high", safe_response: res.safe_response });
        }
        if (!this._consentDisposed) {
          this.openEmergencyGuide(ra && ra.risk_subtype);
        }
        return;
      }

      if (this.draftController) this.draftController.clear();
      if (this._consentDisposed) return;
      if (typeof api.trackProductEvent === "function") {
        const meta = { source: "checkin" };
        if (this.data.cardId) meta.card_id = this.data.cardId;
        if (this.data.beforeSet && this.data.afterSet) {
          const d = Number(this.data.emotionBefore) - Number(this.data.emotionAfter);
          meta.delta_bucket = d >= 3 ? "down_3plus" : (d >= 1 ? "down_1_2" : (d === 0 ? "flat" : "up"));
        }
        api.trackProductEvent("micro_practice_done", meta).catch(() => {});
      }
      vibrateLight();
      this.setData({
        successMessage: "已记录这次尝试。可以先观察这次练习对自己回应方式的帮助。",
        submitted: true,
        saveStatus: "已提交",
      });
    } catch (error) {
      if (this._consentDisposed) return;
      this.setData({
        errorMessage: error.message || "这次打卡暂时没能保存，请检查网络后再试一次。",
      });
    } finally {
      if (this.slowTimer) {
        clearTimeout(this.slowTimer);
        this.slowTimer = null;
      }
      if (!this._consentDisposed) {
        this.setData({ submitting: false, slowSubmitting: false });
      }
    }
  },

  openEmergencyGuide(subtype) {
    const sub = subtype && subtype !== "none" ? `?subtype=${encodeURIComponent(subtype)}` : "";
    const url = `/pages/emergency-guide/index${sub}`;
    const fallback = () => {
      if (typeof wx.redirectTo === "function") {
        wx.redirectTo({
          url,
          fail: () => {
            if (typeof wx.showToast === "function") wx.showToast({ title: "请直接联系身边可信赖的人或拨打官方热线", icon: "none" });
          },
        });
      }
    };
    if (typeof wx.navigateTo === "function") wx.navigateTo({ url, fail: fallback });
    else fallback();
  },

  openEmergencyResources() {
    wx.navigateTo({
      url: "/pages/emergency-resources/index",
      fail: () => {
        if (typeof wx.redirectTo === "function") {
          wx.redirectTo({
            url: "/pages/emergency-resources/index",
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

  openWeeklyReport() {
    wx.navigateTo({
      url: "/pages/weekly-report/index?tab=pattern",
      fail: () => {
        if (typeof wx.showToast === "function") {
          wx.showToast({ title: "页面暂时未能打开，请稍后再试", icon: "none" });
        }
      },
    });
  },

  goHome() {
    const fallback = () => {
      if (typeof wx.reLaunch === "function") {
        wx.reLaunch({
          url: "/pages/home/index",
          fail: () => {
            if (typeof wx.showToast === "function") {
              wx.showToast({ title: "页面暂时未能返回，请稍后再试", icon: "none" });
            }
          },
        });
      }
    };
    if (typeof wx.switchTab === "function") {
      wx.switchTab({ url: "/pages/home/index", fail: fallback });
    } else {
      fallback();
    }
  },
});
