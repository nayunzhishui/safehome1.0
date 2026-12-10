// Author: Antigravity | Date: 2026-12-07 | Tool created by Antigravity
const { createTaApi } = require("../../services/taApi");
const {
  captureAuthSession,
  getAuthUser,
  isCurrentAuthSession,
  isLoggedIn,
  requireLogin,
} = require("../../../../utils/authGuard");
const { createResilientForm } = require("../../../../utils/resilientForm");
const {
  getPageGuide,
  evaluateWritingAndBuildFeedback,
  buildLocalSafetyGuidance,
  stripInternalCodes,
} = require("../../../../utils/companionGuides");
const safetyState = require("../../../../utils/safetyState");
const { getUiThemeClass, subscribeUiTheme } = require("../../../../utils/uiTheme");
const {
  FLOW_STEPS,
  STEP_TITLES,
  backToHub,
  formatDay,
  nextStepAfter,
  progressFor,
  stepUrl,
} = require("../../utils/supportiveReview");

const api = createTaApi();
const OPTIONAL_STEPS = ["guess", "episode", "exceptions", "scales", "inquiry"];
const RECENT_DAYS = 30;
const SECTION_BY_STEP = { followup: "followup" };
const DEFAULT_FEEDBACK_BOUNDARY = "这份即时回应仅用于日常陪伴与自我观察，不构成医学或心理诊断。";

function navigateSafe(url, { fallbackRedirect = false, fallbackToast = "页面暂时未能打开，请稍后再试" } = {}) {
  if (!url || typeof wx === "undefined") return;
  const fallback = () => {
    if (fallbackRedirect && typeof wx.redirectTo === "function") {
      wx.redirectTo({
        url,
        fail: () => {
          if (typeof wx.showToast === "function") {
            wx.showToast({ title: fallbackToast, icon: "none" });
          }
        },
      });
      return;
    }
    if (typeof wx.showToast === "function") {
      wx.showToast({ title: fallbackToast, icon: "none" });
    }
  };
  if (typeof wx.navigateTo === "function") {
    wx.navigateTo({ url, fail: fallback });
    return;
  }
  fallback();
}

function mergeWritingFeedback(local, remote) {
  if (!remote || typeof remote !== "object") return local;
  const resolvedAssessment = (remote.risk_assessment && typeof remote.risk_assessment === "object")
    ? remote.risk_assessment
    : local.risk_assessment;
  if (remote.crisis_intercept) {
    return {
      source: "remote",
      crisisIntercept: true,
      crisisCategories: (resolvedAssessment && Array.isArray(resolvedAssessment.matched_subtypes) && resolvedAssessment.matched_subtypes.length)
        ? resolvedAssessment.matched_subtypes.slice()
        : (local.crisisCategories || []),
      safetyGuidance: buildLocalSafetyGuidance(remote.safety_guidance, resolvedAssessment),
      qualityCheck: { needsDetail: false, title: "", message: "", refineLabel: "补一句", submitAnywayLabel: "先这样提交" },
      feedback: null,
      boundaryNote: stripInternalCodes(remote.boundary_notice) || local.boundaryNote,
      risk_assessment: resolvedAssessment,
    };
  }
  if (local.crisisIntercept) return local;
  const rQuality = remote.quality_check || {};
  const rResp = remote.response || {};
  const qualityCheck = rQuality.needs_gentle_followup
    ? {
        needsDetail: true,
        title: "愿意再多补一句具体小事吗？",
        message: stripInternalCodes(rQuality.gentle_followup) || local.qualityCheck.message,
        refineLabel: "补一句",
        submitAnywayLabel: "先这样提交",
      }
    : {
        needsDetail: false,
        title: "",
        message: "",
        refineLabel: "补一句",
        submitAnywayLabel: "先这样提交",
      };
  return {
    source: "remote",
    crisisIntercept: false,
    crisisCategories: [],
    safetyGuidance: null,
    qualityCheck,
    feedback: {
      quote: local.feedback.quote,
      mirror: stripInternalCodes(rResp.mirror || remote.mirror) || local.feedback.mirror,
      effort: stripInternalCodes(rResp.pattern || remote.pattern) || local.feedback.effort,
      microStep: stripInternalCodes(rResp.micro_step || remote.micro_step) || local.feedback.microStep,
    },
    boundaryNote: stripInternalCodes(remote.boundary_notice) || local.boundaryNote,
    risk_assessment: resolvedAssessment,
  };
}

function vibrateLight() {
  try {
    if (typeof wx !== "undefined" && typeof wx.vibrateShort === "function") {
      wx.vibrateShort({ type: "light" });
    }
  } catch (_err) {
    // ignore
  }
}

function localDay(timestamp) {
  const parsed = new Date(timestamp);
  if (Number.isNaN(parsed.getTime())) return "";
  const pad = (value) => String(value).padStart(2, "0");
  return `${parsed.getFullYear()}-${pad(parsed.getMonth() + 1)}-${pad(parsed.getDate())}`;
}

function textOf(value) {
  return typeof value === "string" ? value : "";
}

function initialValues(step, review, fields) {
  const source = !review ? {} : {
    question: { question: review.question, question_history: review.question_history },
    guess: { guess: review.guess, hoped_change: review.hoped_change },
    episode: review.episode || {},
    exceptions: review.exceptions || {},
    experiment: review.experiment || {},
    followup: review.followup || {},
  }[step] || {};
  return fields.reduce((values, field) => ({
    ...values,
    [field.key]: textOf(source[field.key]) || (step === "experiment" ? textOf(field.defaultValue) : ""),
  }), {});
}

Page({
  data: {
    step: "question",
    stepTitle: "",
    prompt: "",
    note: "",
    progress: [],
    stepNumber: 1,
    stepTotal: FLOW_STEPS.length,
    loading: true,
    needsLogin: false,
    saving: false,
    roleBlocked: false,
    roleBoundaryMessage: "自助整理流程面向家长与学生参与账号开放；研究者与督导可在「支持性评估」总页查看流程与质量监督。",
    loadError: "",
    errorMessage: "",
    saveStatus: "",
    reviewId: "",
    review: null,
    risk: null,
    fields: [],
    values: {},
    topics: [],
    topicId: "",
    topicExamples: [],
    starters: [],
    startersText: "",
    rewrites: [],
    rewritesOpen: false,
    intensityItems: [],
    intensity: null,
    intensityMinLabel: "",
    intensityMaxLabel: "",
    scaleRows: [],
    scaleEmpty: false,
    selectedResultIds: [],
    maxResults: 3,
    inquiryRows: [],
    cardOptions: [],
    cardId: "",
    plannedDate: "",
    todayDate: "",
    questionNowOptions: [],
    nextOptions: [],
    questionNow: "",
    nextChoice: "",
    stepDone: false,
    canSkip: false,
    primaryLabel: "保存，下一步",
    guideStrip: getPageGuide("supportive_review"),
    uiThemeClass: getUiThemeClass(),
    primaryFieldFocus: false,
    instantFeedbackMode: "",
    crisisGuidance: {},
    qualityCheck: {},
    instantFeedback: {},
    feedbackBoundaryNote: DEFAULT_FEEDBACK_BOUNDARY,
    feedbackPrimaryLabel: "继续下一步",
    feedbackSecondaryLabel: "回到目录",
    pendingNextType: "",
    pendingNextUrl: "",
  },

  syncUiTheme() {
    const nextThemeClass = getUiThemeClass();
    if (nextThemeClass !== this.data.uiThemeClass) {
      this.setData({ uiThemeClass: nextThemeClass });
    }
    if (!this._unsubscribeUiTheme) {
      this._unsubscribeUiTheme = subscribeUiTheme(() => {
        const updated = getUiThemeClass();
        if (updated !== this.data.uiThemeClass) {
          this.setData({ uiThemeClass: updated });
        }
      });
    }
  },

  onLoad(options = {}) {
    this._disposed = false;
    this._feedbackReqId = 0;
    this.syncUiTheme();
    this._entryOptions = options || {};
    const step = String(options.step || "question");
    const reviewId = decodeURIComponent(options.id || "");
    this.setData({
      step,
      reviewId,
      stepTitle: STEP_TITLES[step] || "自助整理",
      progress: progressFor(step),
      stepNumber: Math.max(1, FLOW_STEPS.indexOf(step) + 1),
      todayDate: localDay(Date.now()),
      primaryLabel: step === "experiment" ? "记下这个实验" : step === "followup" ? "保存回看" : "保存，下一步",
    });
    if (!requireLogin({ redirectUrl: stepUrl(reviewId, step), message: "请先登录后再开始自助整理。" })) {
      this.setData({ loading: false, needsLogin: true, loadError: "" });
      return;
    }
    this.setData({ needsLogin: false });
    const user = getAuthUser();
    if (user && user.role && !["parent", "student"].includes(user.role)) {
      this.setData({ loading: false, roleBlocked: true, loadError: "", errorMessage: "" });
      return;
    }
    this.draftController = createResilientForm({
      storageKey: `safehome:resilientDraft:supportive:${reviewId || "new"}:${step}`,
      fields: ["values", "topicId", "intensity", "selectedResultIds", "inquiryRows", "cardId", "plannedDate", "questionNow", "nextChoice"],
      submissionPrefix: "supportive-review",
      hasContent: (values) => Object.keys(values.values || {}).some((key) => String(values.values[key] || "").trim())
        || (values.inquiryRows || []).some((row) => String(row.stood_out || row.fit || "").trim()),
    });
    this.load();
  },

  onShow() {
    this.syncUiTheme();
    if (!isLoggedIn()) {
      this.setData({ loading: false, needsLogin: true, loadError: "" });
      return;
    }
    if (this.data.needsLogin) {
      this.setData({ needsLogin: false });
      this.onLoad(this._entryOptions || {});
      return;
    }
    if (this.loadedOnce && this.data.step === "scales" && !this.data.loading) this.loadScales();
  },

  goLogin() {
    requireLogin({
      redirectUrl: stepUrl(this.data.reviewId, this.data.step),
      message: "请先登录后再开始自助整理。",
    });
  },

  onHide() {
    this.flushDraft();
  },

  onUnload() {
    this._disposed = true;
    this._feedbackReqId = (this._feedbackReqId || 0) + 1;
    this.flushDraft();
    if (typeof this._unsubscribeUiTheme === "function") {
      this._unsubscribeUiTheme();
      this._unsubscribeUiTheme = null;
    }
  },

  flushDraft() {
    if (!this.draftController || this.data.saving || this.data.loading || this.data.roleBlocked) return;
    const status = this.draftController.flush(this.data);
    if (status.savedAt) {
      this.setData({ saveStatus: status.saveStatus && status.saveStatus !== "尚未填写" ? status.saveStatus : "" });
    }
  },

  scheduleDraft() {
    if (!this.draftController || this.data.roleBlocked) return;
    this.draftController.schedule(this.data, (status) => {
      const next = status && status.saveStatus && status.saveStatus !== "尚未填写" ? status.saveStatus : "";
      this.setData({ saveStatus: next });
    });
  },

  async load() {
    const { step, reviewId } = this.data;
    const loadId = this._loadReqId = (this._loadReqId || 0) + 1;
    this.setData({ loading: true, roleBlocked: false, loadError: "", errorMessage: "" });
    try {
      const [guide, review] = await Promise.all([
        api.getSupportiveReviewGuide(),
        reviewId ? api.getSupportiveReview(reviewId) : Promise.resolve(null),
      ]);
      if (this._disposed || loadId !== this._loadReqId) return;
      if (!review && step !== "question") throw new Error("没有找到这次整理，请回到目录重新开始。");
      this.guide = guide;
      const config = (guide.steps || []).find((item) => item.id === step) || {};
      const fields = (config.fields || []).map((field) => ({
        key: field.key,
        label: field.label,
        placeholder: field.placeholder || "",
        maxLength: field.max_length || 300,
        required: Boolean(field.required),
        defaultValue: field.default || "",
      }));
      const stepDone = Boolean(review && (review.steps_done || []).includes(step));
      this.setData({
        review,
        risk: review ? review.risk : null,
        prompt: config.prompt || "",
        note: config.note || "",
        fields,
        values: initialValues(step, review, fields),
        stepDone,
        maxResults: config.max_results || 3,
      });
      this.setupStep(guide, config, review);
      if (step === "scales") await this.loadScales();
      if (this._disposed || loadId !== this._loadReqId) return;
      this.restoreDraft();
      this.refreshSkip();
      this.loadedOnce = true;
    } catch (error) {
      if (this._disposed || loadId !== this._loadReqId) return;
      const isForbidden = Boolean(
        error && (
          error.code === "forbidden"
          || Number(error.status) === 403
          || Number(error.statusCode) === 403
        )
      );
      if (isForbidden) {
        this.setData({ roleBlocked: true, loadError: "", errorMessage: "" });
        return;
      }
      this.setData({ loadError: (error && error.message) || "请检查网络后再试。" });
    } finally {
      if (!this._disposed && loadId === this._loadReqId) {
        this.setData({ loading: false });
      }
    }
  },

  setupStep(guide, config, review) {
    const step = this.data.step;
    if (step === "question") {
      const topicId = review ? review.topic_id : "";
      const topics = guide.topics || [];
      const topic = topics.find((item) => item.id === topicId);
      this.setData({
        topics,
        topicId,
        topicExamples: topic ? topic.examples || [] : [],
        starters: (guide.question_guide || {}).starters || [],
        startersText: ((guide.question_guide || {}).starters || []).join(" / "),
        rewrites: (guide.question_guide || {}).rewrites || [],
      });
    }
    if (step === "episode") {
      const scale = config.intensity || {};
      const intensity = review && review.episode && typeof review.episode.intensity === "number" ? review.episode.intensity : null;
      this.setData({
        intensity,
        intensityMinLabel: scale.min_label || "",
        intensityMaxLabel: scale.max_label || "",
        intensityItems: this.intensityItems(intensity),
      });
    }
    if (step === "inquiry") {
      const inquiry = (review && review.inquiry) || {};
      this.setData({
        inquiryRows: ((review && review.linked_results) || []).map((result) => ({
          resultId: result.id,
          title: result.worksheet_title || "问卷",
          day: formatDay(result.created_on),
          stood_out: textOf((inquiry[result.id] || {}).stood_out),
          fit: textOf((inquiry[result.id] || {}).fit),
        })),
      });
    }
    if (step === "experiment") {
      const experiment = (review && review.experiment) || {};
      this.setData({
        cardOptions: ((review && review.card_options) || []).map((card) => ({
          ...card,
          durationText: card.duration_minutes ? `约 ${card.duration_minutes} 分钟` : "",
        })),
        cardId: experiment.card_id || "",
        plannedDate: experiment.planned_date || "",
      });
    }
    if (step === "followup") {
      const choices = config.choices || {};
      const followup = (review && review.followup) || {};
      this.setData({
        questionNowOptions: choices.question_now || [],
        nextOptions: choices.next || [],
        questionNow: followup.question_now || "",
        nextChoice: followup.next || "",
        note: review && review.experiment && review.experiment.own_idea ? `你的实验：${review.experiment.own_idea}` : this.data.note,
      });
    }
  },

  restoreDraft() {
    const local = this.draftController && this.draftController.restore();
    if (!local) return;
    const values = local.values || {};
    const patch = { saveStatus: "已恢复本机草稿" };
    if (values.values) patch.values = { ...this.data.values, ...values.values };
    if (this.data.step === "question" && values.topicId) {
      const topic = (this.data.topics || []).find((item) => item.id === values.topicId);
      patch.topicId = values.topicId;
      patch.topicExamples = topic ? topic.examples || [] : [];
    }
    if (this.data.step === "episode" && values.intensity !== undefined) {
      patch.intensity = values.intensity;
      patch.intensityItems = this.intensityItems(values.intensity);
    }
    if (this.data.step === "inquiry" && Array.isArray(values.inquiryRows)) {
      const saved = new Map(values.inquiryRows.map((row) => [row.resultId, row]));
      patch.inquiryRows = this.data.inquiryRows.map((row) => ({ ...row, ...(saved.get(row.resultId) || {}) }));
    }
    if (this.data.step === "experiment") {
      if (values.cardId !== undefined) patch.cardId = values.cardId;
      if (values.plannedDate !== undefined) patch.plannedDate = values.plannedDate;
    }
    if (this.data.step === "followup") {
      if (values.questionNow) patch.questionNow = values.questionNow;
      if (values.nextChoice) patch.nextChoice = values.nextChoice;
    }
    this.setData(patch);
  },

  hasTypedContent() {
    const values = this.data.values || {};
    return Object.keys(values).some((key) => String(values[key] || "").trim())
      || (this.data.inquiryRows || []).some((row) => String(row.stood_out || row.fit || "").trim())
      || (this.data.step === "episode" && this.data.intensity !== null)
      || (this.data.step === "scales" && this.data.selectedResultIds.length > 0);
  },

  refreshSkip() {
    const canSkip = OPTIONAL_STEPS.includes(this.data.step) && !this.data.stepDone && !this.hasTypedContent();
    this.setData({ canSkip });
  },

  intensityItems(selected) {
    return Array.from({ length: 11 }, (_, value) => ({ value, selected: value === selected }));
  },

  async loadScales() {
    const review = this.data.review;
    const topic = ((this.guide && this.guide.topics) || []).find((item) => item.id === (review && review.topic_id));
    try {
      const [catalog, results] = await Promise.all([
        api.listAssessments(),
        api.listAssessmentResults({ page_size: 50 }),
      ]);
      if (this._disposed) return;
      const available = new Map((catalog.items || []).map((item) => [item.id, item]));
      const order = topic ? topic.worksheet_ids || [] : [];
      const recommended = order.filter((id) => available.has(id));
      const fallback = recommended.length ? [] : Array.from(available.keys()).slice(0, 6);
      const cutoff = Date.now() - RECENT_DAYS * 24 * 60 * 60 * 1000;
      const latest = {};
      (results.items || []).forEach((item) => {
        const createdAt = Date.parse(item.created_at);
        if (Number.isNaN(createdAt) || createdAt < cutoff || latest[item.worksheet_id]) return;
        latest[item.worksheet_id] = item;
      });
      const linked = ((review && review.linked_results) || []).map((item) => item.id);
      let selected = this.data.selectedResultIds.length ? this.data.selectedResultIds : linked;
      const startedOn = review ? review.created_on : "";
      const worksheetIds = recommended.concat(fallback);
      ((review && review.linked_results) || []).forEach((item) => {
        if (!worksheetIds.includes(item.worksheet_id)) worksheetIds.push(item.worksheet_id);
      });
      const rows = worksheetIds.map((worksheetId) => {
        const worksheet = available.get(worksheetId) || {};
        const linkedResult = ((review && review.linked_results) || []).find((item) => item.worksheet_id === worksheetId);
        const result = latest[worksheetId] || (linkedResult ? { id: linkedResult.id, created_at: linkedResult.created_on } : null);
        return {
          worksheetId,
          title: worksheet.display_title || (linkedResult && linkedResult.worksheet_title) || "问卷",
          questionCount: worksheet.question_count || 0,
          available: available.has(worksheetId),
          resultId: result ? result.id : "",
          resultDay: result ? formatDay(localDay(result.created_at) || result.created_at) : "",
          fresh: Boolean(result && startedOn && localDay(result.created_at) >= startedOn),
        };
      });
      if (!this.data.selectedResultIds.length && !linked.length) {
        selected = rows.filter((row) => row.fresh && row.resultId).map((row) => row.resultId).slice(0, this.data.maxResults);
      }
      this.setData({
        scaleRows: rows.map((row) => ({ ...row, selected: selected.includes(row.resultId) })),
        selectedResultIds: selected,
        scaleEmpty: rows.length === 0,
      });
      this.refreshSkip();
    } catch (error) {
      if (this._disposed) return;
      this.setData({ errorMessage: (error && error.message) || "问卷列表暂时没有读取成功。" });
    }
  },

  onFieldInput(event) {
    const key = event.currentTarget.dataset.key;
    const patch = { [`values.${key}`]: event.detail.value, errorMessage: "" };
    if (this.data.instantFeedbackMode) patch.instantFeedbackMode = "";
    this.setData(patch);
    this.refreshSkip();
    this.scheduleDraft();
  },

  onFieldBlur() {
    if (this.data.primaryFieldFocus) this.setData({ primaryFieldFocus: false });
  },

  onTopicTap(event) {
    vibrateLight();
    const id = event.currentTarget.dataset.id;
    const topicId = this.data.topicId === id ? "" : id;
    const topic = this.data.topics.find((item) => item.id === topicId);
    this.setData({ topicId, topicExamples: topic ? topic.examples || [] : [] });
    this.scheduleDraft();
  },

  useExample(event) {
    if (String(this.data.values.question || "").trim()) {
      wx.showToast({ title: "已有内容，可直接修改", icon: "none" });
      return;
    }
    const patch = { "values.question": event.currentTarget.dataset.text };
    if (this.data.instantFeedbackMode) patch.instantFeedbackMode = "";
    this.setData(patch);
    this.scheduleDraft();
  },

  toggleRewrites() {
    this.setData({ rewritesOpen: !this.data.rewritesOpen });
  },

  onIntensityTap(event) {
    vibrateLight();
    const value = Number(event.currentTarget.dataset.value);
    const intensity = this.data.intensity === value ? null : value;
    this.setData({ intensity, intensityItems: this.intensityItems(intensity) });
    this.refreshSkip();
    this.scheduleDraft();
  },

  onScaleTap(event) {
    vibrateLight();
    const row = this.data.scaleRows[Number(event.currentTarget.dataset.index)];
    if (!row || !row.resultId) return;
    let selected = this.data.selectedResultIds.slice();
    if (selected.includes(row.resultId)) {
      selected = selected.filter((id) => id !== row.resultId);
    } else if (selected.length >= this.data.maxResults) {
      this.setData({ errorMessage: `最多加入 ${this.data.maxResults} 份问卷结果。` });
      return;
    } else {
      selected.push(row.resultId);
    }
    this.setData({
      selectedResultIds: selected,
      scaleRows: this.data.scaleRows.map((item) => ({ ...item, selected: selected.includes(item.resultId) })),
      errorMessage: "",
    });
    this.refreshSkip();
    this.scheduleDraft();
  },

  openAssessment(event) {
    const id = event.currentTarget.dataset.id;
    this.flushDraft();
    wx.navigateTo({ url: `/pages/assessment-detail/index?id=${encodeURIComponent(id)}` });
  },

  onInquiryInput(event) {
    const { index, key } = event.currentTarget.dataset;
    const patch = { [`inquiryRows[${index}].${key}`]: event.detail.value, errorMessage: "" };
    if (this.data.instantFeedbackMode) patch.instantFeedbackMode = "";
    this.setData(patch);
    this.refreshSkip();
    this.scheduleDraft();
  },

  onCardTap(event) {
    vibrateLight();
    const id = event.currentTarget.dataset.id;
    this.setData({ cardId: this.data.cardId === id ? "" : id });
    this.scheduleDraft();
  },

  onDateChange(event) {
    this.setData({ plannedDate: event.detail.value });
    this.scheduleDraft();
  },

  clearDate() {
    this.setData({ plannedDate: "" });
    this.scheduleDraft();
  },

  onChoiceTap(event) {
    vibrateLight();
    const { group, value } = event.currentTarget.dataset;
    this.setData({ [group]: value, errorMessage: "" });
    this.scheduleDraft();
  },

  openEmergencyGuide() {
    navigateSafe("/pages/emergency-guide/index", {
      fallbackRedirect: true,
      fallbackToast: "请直接拨打 12356 / 120 / 110 / 12338",
    });
  },

  openEmergencyResources() {
    navigateSafe("/pages/emergency-resources/index", {
      fallbackRedirect: true,
      fallbackToast: "请直接联系身边可信赖的人或拨打官方热线",
    });
  },

  goHub() {
    backToHub();
  },

  onQualityRefine() {
    this.setData({ instantFeedbackMode: "", primaryFieldFocus: true });
  },

  onQualitySubmitAnyway() {
    return this.submitWithFeedback(true);
  },

  onFeedbackPrimaryAction() {
    if (this.data.pendingNextType === "hub") {
      backToHub();
      return;
    }
    const url = this.data.pendingNextUrl;
    if (!url) {
      backToHub();
      return;
    }
    if (typeof wx !== "undefined" && typeof wx.redirectTo === "function") {
      wx.redirectTo({
        url,
        fail: () => navigateSafe(url, { fallbackRedirect: false }),
      });
      return;
    }
    navigateSafe(url, { fallbackRedirect: true });
  },

  onFeedbackSecondaryAction() {
    backToHub();
  },

  collectWritingForFeedback() {
    const step = this.data.step;
    if (step === "scales") return { writingText: "", allText: "" };
    if (step === "inquiry") {
      const parts = (this.data.inquiryRows || [])
        .reduce((acc, row) => {
          const s = String((row && row.stood_out) || "").trim();
          const f = String((row && row.fit) || "").trim();
          if (s) acc.push(s);
          if (f) acc.push(f);
          return acc;
        }, []);
      const joined = parts.join("\n");
      return { writingText: joined, allText: joined };
    }
    const values = this.data.values || {};
    const fields = this.data.fields || [];
    if (!fields.length) {
      const rawParts = Object.keys(values).map((k) => String(values[k] || "").trim()).filter(Boolean);
      const joined = rawParts.join("\n");
      return { writingText: joined, allText: joined };
    }
    const allParts = [];
    const userParts = [];
    fields.forEach((field) => {
      const val = String(values[field.key] || "").trim();
      if (!val) return;
      allParts.push(val);
      const isUntouchedDefault = step === "experiment"
        && field.defaultValue
        && val === String(field.defaultValue).trim();
      if (!isUntouchedDefault) userParts.push(val);
    });
    return {
      writingText: userParts.join("\n"),
      allText: allParts.join("\n"),
    };
  },

  async evaluateStepWriting(writingText, allText) {
    const step = this.data.step;
    const intensity = step === "episode" && typeof this.data.intensity === "number" ? this.data.intensity : 0;
    const crisisScan = evaluateWritingAndBuildFeedback({
      kind: `supportive_${step}`,
      text: allText || writingText,
      scene: "支持性自助整理",
      intensity,
    });
    const local = crisisScan.crisisIntercept
      ? crisisScan
      : evaluateWritingAndBuildFeedback({
          kind: `supportive_${step}`,
          text: writingText || allText,
          scene: "支持性自助整理",
          intensity,
        });
    const textForApi = writingText || allText;
    if (!textForApi || !api || typeof api.evaluateWritingFeedback !== "function") {
      return local;
    }
    try {
      const clippedText = textForApi.length > 1700 ? textForApi.slice(0, 1700) : textForApi;
      const remote = await api.evaluateWritingFeedback({
        text: clippedText,
        scene: "支持性自助整理",
        source: "supportive_review",
        mood_score: intensity > 0 ? intensity : undefined,
        context: { step_key: step },
      });
      return mergeWritingFeedback(local, remote);
    } catch (_error) {
      return local;
    }
  },

  validate() {
    const { step, values } = this.data;
    const missing = this.data.fields.find((field) => field.required && !String(values[field.key] || "").trim());
    if (missing) return `请先填写“${missing.label}”。`;
    if (step === "followup" && (!this.data.questionNow || !this.data.nextChoice)) return "请先选择问题现在的情况和接下来的打算。";
    return "";
  },

  sectionPayload(empty = false) {
    const { step, values } = this.data;
    const text = (key) => (empty ? "" : String(values[key] || "").trim());
    if (step === "question") return { question: text("question"), question_history: text("question_history"), topic_id: this.data.topicId };
    if (step === "guess") return { guess: text("guess"), hoped_change: text("hoped_change") };
    if (step === "episode") {
      return {
        situation: text("situation"),
        body_feeling: text("body_feeling"),
        thought: text("thought"),
        action: text("action"),
        after: text("after"),
        intensity: empty ? null : this.data.intensity,
      };
    }
    if (step === "exceptions") return { exception: text("exception"), resources: text("resources") };
    if (step === "scales") return { result_ids: empty ? [] : this.data.selectedResultIds };
    if (step === "inquiry") {
      const entries = {};
      if (!empty) {
        this.data.inquiryRows.forEach((row) => {
          entries[row.resultId] = { stood_out: String(row.stood_out || "").trim(), fit: String(row.fit || "").trim() };
        });
      }
      return { entries };
    }
    if (step === "experiment") {
      return {
        own_idea: text("own_idea"),
        obstacle: text("obstacle"),
        plan_b: text("plan_b"),
        stop_condition: text("stop_condition"),
        card_id: this.data.cardId,
        planned_date: this.data.plannedDate,
      };
    }
    return {
      question_now: this.data.questionNow,
      next: this.data.nextChoice,
      noticed: text("noticed"),
      learned: text("learned"),
    };
  },

  async submit(empty) {
    if (this.data.saving || this._disposed || this.data.roleBlocked) return;
    const { step, reviewId } = this.data;
    const authSession = captureAuthSession();
    const reqId = this._feedbackReqId = (this._feedbackReqId || 0) + 1;
    const isCurrent = () => !this._disposed && reqId === this._feedbackReqId && isCurrentAuthSession(authSession);
    this.setData({ saving: true, errorMessage: "" });
    try {
      let review;
      if (step === "question" && !reviewId) {
        review = await api.createSupportiveReview(this.sectionPayload(false), this.draftController.getSubmissionId());
      } else {
        review = await api.updateSupportiveReview(reviewId, {
          section: SECTION_BY_STEP[step] || step,
          data: this.sectionPayload(empty),
          expected_version: this.data.review.version,
        });
      }
      if (!isCurrent()) return;
      this.draftController.clear();
      this.afterSave(review);
    } catch (error) {
      if (!isCurrent()) return;
      if (error && error.code === "version_conflict") {
        this.setData({ errorMessage: "这次整理在其他位置更新过，已为你重新读取，请再保存一次。" });
        this.load();
        return;
      }
      this.setData({ errorMessage: (error && error.message) || "暂时没有保存成功，内容还在，请稍后再试。" });
    } finally {
      if (!this._disposed && reqId === this._feedbackReqId) {
        this.setData({ saving: false });
      }
    }
  },

  async submitWithFeedback(skipQualityArg = false) {
    const forceSubmit = skipQualityArg === true;
    if (this.data.saving || this._disposed || this.data.roleBlocked) return;
    const message = this.validate();
    if (message) {
      this.setData({ errorMessage: message });
      return;
    }
    const { step, reviewId } = this.data;
    const authSession = captureAuthSession();
    const reqId = this._feedbackReqId = (this._feedbackReqId || 0) + 1;
    const isCurrent = () => !this._disposed && reqId === this._feedbackReqId && isCurrentAuthSession(authSession);
    const { writingText, allText } = this.collectWritingForFeedback();

    this.setData({ saving: true, errorMessage: "", primaryFieldFocus: false });
    try {
      let reviewEval = null;
      if (writingText || allText) {
        reviewEval = await this.evaluateStepWriting(writingText, allText);
        if (!isCurrent()) return;
        if (reviewEval.crisisIntercept && reviewEval.safetyGuidance) {
          safetyState.applyRiskAssessment(reviewEval.risk_assessment || { risk_tier: "high" });
          this.setData({
            instantFeedbackMode: "crisis",
            crisisGuidance: reviewEval.safetyGuidance,
            qualityCheck: {},
            instantFeedback: {},
            feedbackBoundaryNote: reviewEval.boundaryNote || DEFAULT_FEEDBACK_BOUNDARY,
            pendingNextType: "",
            pendingNextUrl: "",
          });
          return;
        }
        if (!forceSubmit && writingText && reviewEval.qualityCheck && reviewEval.qualityCheck.needsDetail) {
          this.setData({
            instantFeedbackMode: "quality",
            qualityCheck: reviewEval.qualityCheck,
            instantFeedback: {},
          });
          return;
        }
      }

      let review;
      if (step === "question" && !reviewId) {
        review = await api.createSupportiveReview(this.sectionPayload(false), this.draftController.getSubmissionId());
      } else {
        review = await api.updateSupportiveReview(reviewId, {
          section: SECTION_BY_STEP[step] || step,
          data: this.sectionPayload(false),
          expected_version: this.data.review ? this.data.review.version : undefined,
        });
      }
      if (!isCurrent()) return;
      if (this.draftController) this.draftController.clear();

      if (review && review.risk && review.risk.level === "high") {
        safetyState.applyRiskAssessment((review && review.risk_assessment) || {
          risk_tier: "high",
          safe_response: review.risk.message || "",
        });
        this.setData({
          review,
          reviewId: review.id || reviewId,
          risk: review.risk,
          saveStatus: "已保存",
          instantFeedbackMode: "crisis",
          crisisGuidance: buildLocalSafetyGuidance({ message: (review.risk && review.risk.message) || "" }, review.risk_assessment),
          qualityCheck: {},
          instantFeedback: {},
          pendingNextType: "",
          pendingNextUrl: "",
        });
        return;
      }

      if (reviewEval && reviewEval.risk_assessment) {
        safetyState.applyRiskAssessment(reviewEval.risk_assessment);
      }

      if (reviewEval && reviewEval.feedback) {
        let pendingNextType = "step";
        let pendingNextUrl = "";
        let feedbackPrimaryLabel = "继续下一步";
        let feedbackSecondaryLabel = "回到目录";
        if (step === "experiment" || step === "followup") {
          pendingNextType = "hub";
          feedbackPrimaryLabel = step === "experiment" ? "完成并返回支持性评估" : "完成回看，返回目录";
          feedbackSecondaryLabel = "";
        } else {
          const next = nextStepAfter(step, review) || "letter";
          pendingNextUrl = stepUrl(review.id, next);
          feedbackPrimaryLabel = next === "letter" ? "生成并查看回看信" : "继续下一步";
        }
        this.setData({
          review,
          reviewId: review.id || reviewId,
          risk: review ? review.risk : null,
          stepDone: true,
          saveStatus: "已保存",
          instantFeedbackMode: "feedback",
          instantFeedback: reviewEval.feedback,
          qualityCheck: {},
          crisisGuidance: {},
          feedbackBoundaryNote: reviewEval.boundaryNote || DEFAULT_FEEDBACK_BOUNDARY,
          feedbackPrimaryLabel,
          feedbackSecondaryLabel,
          pendingNextType,
          pendingNextUrl,
        });
        if (typeof wx !== "undefined" && typeof wx.showToast === "function") {
          wx.showToast({ title: "已保存", icon: "success" });
        }
        return;
      }

      this.afterSave(review);
    } catch (error) {
      if (!isCurrent()) return;
      if (error && error.code === "version_conflict") {
        this.setData({ errorMessage: "这次整理在其他位置更新过，已为你重新读取，请再保存一次。" });
        this.load();
        return;
      }
      this.setData({ errorMessage: (error && error.message) || "暂时没有保存成功，内容还在，请稍后再试。" });
    } finally {
      if (!this._disposed && reqId === this._feedbackReqId) {
        this.setData({ saving: false });
      }
    }
  },

  afterSave(review) {
    const step = this.data.step;
    if (review.risk && review.risk.level === "high") {
      safetyState.applyRiskAssessment((review && review.risk_assessment) || {
        risk_tier: "high",
        safe_response: review.risk.message || "",
      });
      this.setData({
        review,
        reviewId: review.id || this.data.reviewId,
        risk: review.risk,
        instantFeedbackMode: "crisis",
        crisisGuidance: buildLocalSafetyGuidance({ message: (review.risk && review.risk.message) || "" }, review.risk_assessment),
        qualityCheck: {},
        instantFeedback: {},
      });
      return;
    }
    if (step === "experiment" || step === "followup") {
      wx.showToast({ title: step === "experiment" ? "已记下实验" : "回看已保存", icon: "success" });
      setTimeout(() => backToHub(), 600);
      return;
    }
    const next = nextStepAfter(step, review);
    wx.redirectTo({ url: stepUrl(review.id, next || "letter") });
  },

  onSave() {
    return this.submitWithFeedback(false);
  },

  onSkip() {
    if (!this.data.canSkip) return;
    this.submit(true);
  },
});
