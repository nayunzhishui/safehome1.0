const { createSafeHomeApi } = require("../../services/api");
const { beginServiceEntry, finishServiceConsent } = require("../../utils/serviceConsent");
const { requireLogin } = require("../../utils/authGuard");
const { createResilientForm } = require("../../utils/resilientForm");
const emotionEntry = require("../../utils/emotion-entry");
const { saveLatestThought } = require("../../utils/perfectionismFlow");
const { getPageGuide, evaluateWritingAndBuildFeedback, buildLocalSafetyGuidance } = require("../../utils/companionGuides");
const safetyState = require("../../utils/safetyState");

const api = createSafeHomeApi();

function safeDecode(raw) {
  if (!raw) return "";
  try {
    return decodeURIComponent(String(raw));
  } catch (error) {
    return String(raw);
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

const sceneOptions = ["作业拖延", "睡前冲突", "手机使用", "出门准备", "亲子沟通"];
const SIX_STEP_BODY_WORDS = ["喉咙发紧", "胸口闷", "手心出汗", "头胀", "肩膀僵", "说不清"];
const PARENT_GROUPS = emotionEntry.emotionGroups("parent");
const CHILD_GROUPS = emotionEntry.emotionGroups("child");
const BODY_REGIONS = emotionEntry.bodyRegions();
const DRAFT_FIELDS = [
  "entryMode", "goalId", "selectedScene", "customScene", "eventDescription",
  "parentEmotions", "parentIntensity", "parentIntensitySet",
  "childEmotions", "childIntensity", "childIntensitySet",
  "automaticThought", "bodySensations", "bodySensationNote",
  "behavior", "childReaction", "shortTermResult", "longTermImpact", "showMoreFields",
];

function decorateSixStepBody(selectedList) {
  const set = new Set(Array.isArray(selectedList) ? selectedList : []);
  return SIX_STEP_BODY_WORDS.map((word) => ({ word, selected: set.has(word) }));
}

// 场景、情绪、强度、身体感觉都不预选，避免没改的默认值进入记录和统计。
Page({
  retryServiceEntry() { return this.onLoad(this._entryOptions || {}); },
  returnToPrivacyHome() { switchTabSafe("/pages/home/index"); },
  data: {
    serviceReady: false,
    entryMode: "free", // free | six_step
    sixStepBodyChips: decorateSixStepBody([]),
    sceneOptions,
    categoryLabels: emotionEntry.customCategoryLabels(),
    customMaxLength: emotionEntry.CUSTOM_MAX_LENGTH,
    bodyNoteMaxLength: emotionEntry.BODY_NOTE_MAX_LENGTH,
    maxSelected: emotionEntry.MAX_SELECTED,
    goalId: "",
    submitting: false,
    selectedScene: "",
    customScene: "",
    eventDescription: "",
    parentEmotions: [],
    parentIntensity: 0,
    parentIntensitySet: false,
    childEmotions: [],
    childIntensity: 0,
    childIntensitySet: false,
    customParentWord: "",
    customParentCategoryIndex: -1,
    customChildWord: "",
    customChildCategoryIndex: -1,
    parentGroups: emotionEntry.decorateEmotionGroups(PARENT_GROUPS, []),
    childGroups: emotionEntry.decorateEmotionGroups(CHILD_GROUPS, []),
    parentCustom: [],
    childCustom: [],
    bodyRegions: emotionEntry.decorateBodyRegions(BODY_REGIONS, []),
    automaticThought: "",
    bodySensations: [],
    bodySensationNote: "",
    behavior: "",
    childReaction: "",
    shortTermResult: "",
    longTermImpact: "",
    showMoreFields: false,
    errorMessage: "",
    saveStatus: "尚未填写",
    draftRestored: false,
    slowSubmitting: false,
    guideStrip: getPageGuide("diary_free"),
    instantFeedbackMode: "",
    crisisGuidance: {},
    qualityCheck: {},
    instantFeedback: {},
    submittedDiaryId: "",
  },

  onLoad(options = {}) { return beginServiceEntry(this, api, "diary", options, "/pages/diary-form/index"); },
  loadAfterConsent(options) {
    const decodedGoalId = options && options.goal_id ? safeDecode(options.goal_id) : "";
    const redirect = decodedGoalId
      ? `/pages/diary-form/index?goal_id=${encodeURIComponent(decodedGoalId)}`
      : "/pages/diary-form/index";
    if (!requireLogin({
      redirectUrl: redirect,
      message: "请先登录后再记录事件。",
    })) {
      return;
    }
    if (options && options.mode === "six_step") {
      this.setData({ entryMode: "six_step", guideStrip: getPageGuide("diary_six_step") });
    }
    if (decodedGoalId) {
      this.setData({ goalId: decodedGoalId });
    }
    this.draftController = createResilientForm({
      storageKey: `safehome:resilientDraft:diary:${this.data.goalId || "general"}`,
      fields: DRAFT_FIELDS,
      submissionPrefix: "diary",
      hasContent: (values) => Boolean(String(values.eventDescription || "").trim() || String(values.customScene || "").trim()),
    });
    const restored = this.draftController.restore();
    if (restored) {
      const restoredMode = restored.values && restored.values.entryMode === "six_step" ? "six_step" : (this.data.entryMode || "free");
      this.setData({
        ...restored.values,
        guideStrip: getPageGuide(restoredMode === "six_step" ? "diary_six_step" : "diary_free"),
        saveStatus: restored.saveStatus,
        draftRestored: true,
      });
      this.refreshChoiceViews();
    }
  },

  onHide() { if (this.draftController && !this.data.submitting) this.setData(this.draftController.flush(this.data)); },
  onUnload() {
    this._consentDisposed = true;
    if (this.slowTimer) {
      clearTimeout(this.slowTimer);
      this.slowTimer = null;
    }
    finishServiceConsent(this, false);
    if (this.draftController && !this.data.submitting) this.draftController.flush(this.data);
  },

  scheduleDraftSave() {
    if (!this.draftController) return;
    this.setData({ saveStatus: "正在保存草稿…" });
    this.draftController.schedule(this.data, (status) => this.setData(status));
  },

  // 早先版本的草稿没有这些数组字段，读回时按空选择处理。
  refreshChoiceViews() {
    const parentEmotions = Array.isArray(this.data.parentEmotions) ? this.data.parentEmotions : [];
    const childEmotions = Array.isArray(this.data.childEmotions) ? this.data.childEmotions : [];
    const bodySensations = Array.isArray(this.data.bodySensations) ? this.data.bodySensations : [];
    this.setData({
      parentEmotions,
      childEmotions,
      bodySensations,
      parentGroups: emotionEntry.decorateEmotionGroups(PARENT_GROUPS, parentEmotions),
      childGroups: emotionEntry.decorateEmotionGroups(CHILD_GROUPS, childEmotions),
      parentCustom: emotionEntry.customSelections(parentEmotions),
      childCustom: emotionEntry.customSelections(childEmotions),
      bodyRegions: emotionEntry.decorateBodyRegions(BODY_REGIONS, bodySensations),
      sixStepBodyChips: decorateSixStepBody(bodySensations),
    });
  },

  switchEntryMode(event) {
    const mode = event.currentTarget.dataset.mode === "six_step" ? "six_step" : "free";
    if (mode === this.data.entryMode) return;
    this.setData({
      entryMode: mode,
      guideStrip: getPageGuide(mode === "six_step" ? "diary_six_step" : "diary_free"),
      errorMessage: "",
      instantFeedbackMode: this.data.instantFeedbackMode === "quality" ? "" : this.data.instantFeedbackMode,
    }, () => this.scheduleDraftSave());
  },

  openQuickCalmSupport() {
    navigateSafe("/pages/emergency-guide/index", { fallbackRedirect: true });
  },

  updateEmotions(role, result) {
    const key = role === "child" ? "childEmotions" : "parentEmotions";
    this.setData({ [key]: result.selected, errorMessage: result.error || "" }, () => {
      this.refreshChoiceViews();
      if (!result.error) this.scheduleDraftSave();
    });
  },

  onTextInput(event) {
    const key = event.currentTarget.dataset.key;
    const patch = { [key]: event.detail.value, errorMessage: "" };
    if (this.data.instantFeedbackMode === "quality") {
      patch.instantFeedbackMode = "";
    }
    this.setData(patch, () => this.scheduleDraftSave());
  },

  selectScene(event) {
    const value = event.currentTarget.dataset.value;
    this.setData({ selectedScene: this.data.selectedScene === value ? "" : value, errorMessage: "" }, () => this.scheduleDraftSave());
  },

  toggleEmotion(event) {
    const { role, word } = event.currentTarget.dataset;
    const selected = role === "child" ? this.data.childEmotions : this.data.parentEmotions;
    this.updateEmotions(role, emotionEntry.toggleEmotion(selected, word));
  },

  removeCustomEmotion(event) {
    const { role, word } = event.currentTarget.dataset;
    const selected = role === "child" ? this.data.childEmotions : this.data.parentEmotions;
    this.updateEmotions(role, { selected: emotionEntry.removeEmotion(selected, word) });
  },

  onCustomCategoryChange(event) {
    const key = event.currentTarget.dataset.role === "child" ? "customChildCategoryIndex" : "customParentCategoryIndex";
    this.setData({ [key]: Number(event.detail.value), errorMessage: "" });
  },

  addCustomEmotion(event) {
    const role = event.currentTarget.dataset.role;
    const child = role === "child";
    const result = emotionEntry.addCustomEmotion(
      child ? this.data.childEmotions : this.data.parentEmotions,
      child ? this.data.customChildWord : this.data.customParentWord,
      child ? this.data.customChildCategoryIndex : this.data.customParentCategoryIndex,
    );
    if (!result.error) {
      this.setData(child
        ? { customChildWord: "", customChildCategoryIndex: -1 }
        : { customParentWord: "", customParentCategoryIndex: -1 });
    }
    this.updateEmotions(role, result);
  },

  toggleBody(event) {
    const bodySensations = emotionEntry.toggleBody(this.data.bodySensations, event.currentTarget.dataset.word);
    this.setData({ bodySensations, errorMessage: "" }, () => {
      this.refreshChoiceViews();
      this.scheduleDraftSave();
    });
  },

  onParentIntensityChange(event) {
    this.setData({ parentIntensity: Number(event.detail.value), parentIntensitySet: true, errorMessage: "" }, () => this.scheduleDraftSave());
  },

  onChildIntensityChange(event) {
    this.setData({ childIntensity: Number(event.detail.value), childIntensitySet: true, errorMessage: "" }, () => this.scheduleDraftSave());
  },

  toggleMoreFields() {
    this.setData({ showMoreFields: !this.data.showMoreFields }, () => this.scheduleDraftSave());
  },

  onQualityRefine() {
    this.setData({ instantFeedbackMode: "" });
  },

  onQualitySubmitAnyway() {
    this.performSubmitDiary(true);
  },

  openSubmittedFeedbackDetail() {
    if (!this.data.submittedDiaryId) return;
    navigateSafe(`/pages/feedback-result/index?diary_id=${encodeURIComponent(this.data.submittedDiaryId)}`);
  },

  resetForAnotherDiary() {
    this.setData({
      selectedScene: "",
      customScene: "",
      eventDescription: "",
      parentEmotions: [],
      parentIntensity: 0,
      parentIntensitySet: false,
      childEmotions: [],
      childIntensity: 0,
      childIntensitySet: false,
      automaticThought: "",
      bodySensations: [],
      bodySensationNote: "",
      behavior: "",
      childReaction: "",
      shortTermResult: "",
      longTermImpact: "",
      showMoreFields: false,
      errorMessage: "",
      saveStatus: "尚未填写",
      draftRestored: false,
      instantFeedbackMode: "",
      qualityCheck: {},
      instantFeedback: {},
      submittedDiaryId: "",
    }, () => this.refreshChoiceViews());
  },

  submitDiary() {
    return this.performSubmitDiary(false);
  },

  async performSubmitDiary(skipQualityCheck = false) {
    const isSixStep = this.data.entryMode === "six_step";
    const scene = (this.data.customScene.trim() || this.data.selectedScene || (isSixStep ? "养育完美主义" : "")).trim();
    const eventDescription = this.data.eventDescription.trim();
    const childReaction = this.data.childReaction.trim();
    const shortTermResult = this.data.shortTermResult.trim();
    const longTermImpact = this.data.longTermImpact.trim();
    const effectiveEmotions = this.data.parentEmotions.length
      ? this.data.parentEmotions
      : (isSixStep ? [{ word: "着急", category: "anxious", label: "焦虑紧绷", order: 1 }] : []);

    const rawText = [
      childReaction ? `孩子反应：${childReaction}` : "",
      shortTermResult ? `短期结果：${shortTermResult}` : "",
      longTermImpact ? `长期影响：${longTermImpact}` : "",
    ]
      .filter(Boolean)
      .join("\n");

    if (!scene) {
      this.setData({ errorMessage: "请选一个场景，或者在“其他场景”里写一个。" });
      return;
    }
    if (!eventDescription) {
      this.setData({ errorMessage: "请先写下发生了什么。" });
      return;
    }
    if (!effectiveEmotions.length) {
      this.setData({ errorMessage: "请至少选一个你当时的情绪。" });
      return;
    }
    if (!this.data.parentIntensitySet) {
      this.setData({ errorMessage: "请在强度条上选一下主要情绪有多强。" });
      return;
    }

    const combinedForReview = [eventDescription, this.data.automaticThought.trim(), this.data.behavior.trim()]
      .filter(Boolean)
      .join(" ");
    const review = evaluateWritingAndBuildFeedback({
      kind: "diary",
      text: combinedForReview,
      scene,
      emotion: emotionEntry.composeEmotions(effectiveEmotions),
      intensity: this.data.parentIntensity,
      thought: this.data.automaticThought.trim(),
      behavior: this.data.behavior.trim(),
    });

    if (review.crisisIntercept && review.safetyGuidance) {
      safetyState.applyRiskAssessment(review.risk_assessment || { risk_tier: "high" });
      this.setData({
        instantFeedbackMode: "crisis",
        crisisGuidance: review.safetyGuidance,
        instantFeedback: {},
        errorMessage: "",
      });
      return;
    }

    if (!skipQualityCheck && review.qualityCheck.needsDetail) {
      this.setData({
        instantFeedbackMode: "quality",
        qualityCheck: review.qualityCheck,
        errorMessage: "",
      });
      return;
    }

    saveLatestThought(this.data.automaticThought);

    if (this.data.submitting || this._consentDisposed) return;
    if (this.draftController) this.setData(this.draftController.flush(this.data));
    this.setData({ submitting: true, slowSubmitting: false, errorMessage: "", instantFeedbackMode: "" });
    if (this.slowTimer) clearTimeout(this.slowTimer);
    this.slowTimer = setTimeout(() => {
      this.slowTimer = null;
      if (!this._consentDisposed) this.setData({ slowSubmitting: true });
    }, 8000);

    const childEmotion = emotionEntry.composeEmotions(this.data.childEmotions);
    try {
      const diary = await api.createDiary({
        goal_id: this.data.goalId || undefined,
        scene,
        event_description: eventDescription,
        parent_emotion: emotionEntry.composeEmotions(effectiveEmotions),
        parent_emotion_intensity: this.data.parentIntensity,
        child_emotion: childEmotion || undefined,
        child_emotion_intensity: childEmotion && this.data.childIntensitySet ? this.data.childIntensity : undefined,
        automatic_thought: this.data.automaticThought.trim(),
        body_sensation: emotionEntry.composeBody(this.data.bodySensations, this.data.bodySensationNote) || undefined,
        behavior: this.data.behavior.trim(),
        raw_text: rawText,
        client_submission_id: this.draftController ? this.draftController.getSubmissionId() : undefined,
      });

      const serverHighRisk = Boolean(
        diary && (
          diary.risk_level === "high"
          || (diary.risk_assessment && (diary.risk_assessment.risk_tier === "high" || diary.risk_assessment.risk_level === "high"))
        ),
      );
      if (serverHighRisk) {
        safetyState.applyRiskAssessment(
          diary.risk_assessment || { risk_tier: "high", safe_response: diary.safe_response },
        );
      } else if (diary && diary.risk_assessment) {
        safetyState.applyRiskAssessment(diary.risk_assessment);
      }

      if (this.draftController) this.draftController.clear();
      if (this._consentDisposed) return;

      if (serverHighRisk) {
        this.setData({
          submittedDiaryId: diary && diary.id ? String(diary.id) : "",
          instantFeedbackMode: "crisis",
          crisisGuidance: buildLocalSafetyGuidance(
            { message: (diary && diary.safe_response) || "" },
            diary && diary.risk_assessment,
          ),
          instantFeedback: {},
          saveStatus: "已保存",
        });
        return;
      }

      this.setData({
        submittedDiaryId: diary && diary.id ? String(diary.id) : "",
        instantFeedbackMode: "feedback",
        instantFeedback: review.feedback,
        saveStatus: "已保存",
      });
      wx.showToast({ title: "已记下", icon: "success" });
    } catch (error) {
      if (this._consentDisposed) return;
      this.setData({
        errorMessage: error.message || "这次记录暂时没能保存，可能是网络的原因。你写的内容还在，检查网络后再点一次保存就好。",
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
});
