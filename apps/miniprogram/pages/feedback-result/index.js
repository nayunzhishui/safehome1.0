const auth = require("../../utils/authGuard");
const { captureAuthSession, isCurrentAuthSession } = auth;
const { createSafeHomeApi } = require("../../services/api");
const { getUiTheme, getUiThemeClass, THEME_MINIMAL } = require("../../utils/uiTheme");
const safetyState = require("../../utils/safetyState");
const { isHighRiskLevel, resolveSpecialtyBridge } = require("../../utils/specialtyRegistry");
const pf = require("../../utils/perfectionismFlow");
const api = createSafeHomeApi();
const REC_KEY = "safehome:latestTrainingRecommendation";
const safeDecode = (raw) => { try { return raw ? decodeURIComponent(String(raw)) : ""; } catch (e) { return String(raw || ""); } };
const vibe = () => { try { wx.vibrateShort && wx.vibrateShort({ type: "light" }); } catch (e) {} };
const delStore = (k) => { try { wx.removeStorageSync(k); } catch (e) {} };
const writeStore = (k, v) => { try { wx.setStorageSync(k, v); } catch (e) {} };
const nav = (url, fb) => wx.navigateTo && wx.navigateTo({
 url,
 fail: () => (fb && wx.redirectTo
  ? wx.redirectTo({ url, fail: () => wx.showToast && wx.showToast({ title: "请直接联系身边可信赖的人或拨打官方热线", icon: "none" }) })
  : wx.showToast && wx.showToast({ title: "页面暂时未能打开，请稍后再试", icon: "none" })),
});
const badgeOf = (ov, hi) => (hi || !ov ? "" : [
 ov.mainEmotion && ov.mainEmotion !== "这次记录中的感受" ? ov.mainEmotion : "",
 ov.intensity && ov.intensity !== "未记录" ? String(ov.intensity).replace(/\s+/g, "") : "",
 ov.scene || "",
].filter(Boolean).join(" / "));
const WORKSHOP_RULES = [
 [/刷群|班群|比较|成绩|别人家/, { key: "compare", title: "刷群 60 秒降温断比较", minutes: 3 }],
 [/睡前|熬夜|回放|失眠|晚上/, { key: "bedtime", title: "睡前 90 秒合上今天", minutes: 2 }],
 [/分工|伴侣|长辈|家务|拖累/, { key: "handoff", title: "低风险放手分工小约定", minutes: 5 }],
 [/吼|发火|失控|后悔|顶嘴|冲突|冷战/, { key: "repair", title: "失控后 3 步去羞耻修复", minutes: 4 }],
 [/作业|规条|必须|催促|拖延|出门/, { key: "rule", title: "规则松动与三层拆解", minutes: 4 }],
 [/自责|完美|不够好|内疚|苛责/, { key: "referee", title: "内在裁判调音台", minutes: 3 }],
 [/气话|说重|沟通|手机/, { key: "phrases", title: "气话换法翻卡", minutes: 3 }],
];
const matchDiaryWorkshop = (scene, emotion, tags) => {
 const hay = [scene, emotion, ...(Array.isArray(tags) ? tags : [])].filter(Boolean).join(" ");
 const hit = WORKSHOP_RULES.find(([re]) => re.test(hay));
 const m = hit ? hit[1] : { key: "up", title: "先降温，再对自己说", minutes: 3 };
 return { ...m, url: `/subpackages/workshops/pages/workshop-hub/index?workshop=${m.key}` };
};
Page({
 onShow() {
  this._hidden = false;
  this.setData({ uiThemeClass: getUiThemeClass(), isMinimalTheme: getUiTheme() === THEME_MINIMAL });
  if (this._readSession && !isCurrentAuthSession(this._readSession)) {
   this.setData({ feedback: null, trainingRecommendation: null, recommendedTrainings: [], alternativeTrainings: [], patternCards: [], emotionOverview: null, emotionBadgeText: "", nextSayText: "", riskSupportText: "", labelsText: "", nextAction: null, feedbackEvaluation: "", feedbackEvaluationSaving: false, isHighRisk: false, canShowTraining: false, specialtyBridge: null, workshopBridge: null });
   this.loadFeedback(this.data.diaryId);
  } else if (this.data.loading && this._readSession) this.loadFeedback(this.data.diaryId);
 },
 onHide() { this._hidden = true; },
 onUnload() { this._consentDisposed = true; this._hidden = true; },
 data: {
  uiThemeClass: getUiThemeClass(), isMinimalTheme: getUiTheme() === THEME_MINIMAL,
  diaryId: "", loading: true, errorMessage: "", feedback: null, isHighRisk: false, canShowTraining: true, missingDiaryId: false,
  nextAction: null, labelsText: "", patternCards: [], emotionOverview: null, emotionBadgeText: "", nextSayText: "",
  trainingRecommendation: null, recommendedTrainings: [], alternativeTrainings: [], riskSupportText: "", feedbackEvaluation: "", feedbackEvaluationSaving: false, specialtyBridge: null, workshopBridge: null, anchorSaved: false,
 },
 onLoad(options = {}) {
  this._consentDisposed = false;
  const diaryId = safeDecode((options && options.diary_id) || "");
  this.setData({ diaryId, uiThemeClass: getUiThemeClass(), isMinimalTheme: getUiTheme() === THEME_MINIMAL });
  this.loadFeedback(diaryId);
 },
 async loadFeedback(diaryId) {
  const s = captureAuthSession();
  this._readSession = s;
  const reqId = this._reqId = (this._reqId || 0) + 1;
  const ok = () => !this._hidden && !this._consentDisposed && reqId === this._reqId && isCurrentAuthSession(s);
  if (!diaryId) return this.setData({ loading: false, missingDiaryId: true, errorMessage: "缺少记录 ID。支持性反馈需要先提交一条情绪记录。" });
  this.setData({ loading: true, errorMessage: "", missingDiaryId: false });
  try {
   const feedback = await api.generateFeedback({ diary_id: diaryId });
   if (!ok()) return;
   const cardRes = await api.listCards().catch(() => ({ items: [] }));
   if (!ok()) return;
   const cards = Array.isArray(cardRes.items) ? cardRes.items : [];
   const isHighRisk = Boolean(isHighRiskLevel(feedback.risk_level) || (feedback.risk && feedback.risk.allow_recommended_training_cards === false));
   const canShowTraining = !isHighRisk;
   const trainingRecommendation = canShowTraining && (feedback.training_recommendation_rules || []).length ? feedback.training_recommendation_rules[0] : null;
   const recommendedTrainings = this.buildRecommendedTrainings(trainingRecommendation, cards);
   if (isHighRisk) {
    safetyState.applyRiskAssessment(feedback.risk_assessment || { risk_tier: "high" });
    delStore(REC_KEY); delStore("safehome:threeDayLightPlan");
   } else {
    if (feedback && feedback.risk_assessment) safetyState.applyRiskAssessment(feedback.risk_assessment);
    this.saveLatestTrainingRecommendation(trainingRecommendation, recommendedTrainings);
   }
   const emotionOverview = this.buildEmotionOverview(feedback, isHighRisk);
   const bridgeScene = [
    emotionOverview && emotionOverview.scene ? emotionOverview.scene : "",
    emotionOverview && emotionOverview.mainEmotion && emotionOverview.mainEmotion !== "这次记录中的感受"
     ? emotionOverview.mainEmotion
     : "",
   ].filter(Boolean).join(" ");
   const specialtyBridge = isHighRisk
    ? null
    : resolveSpecialtyBridge({
      source: "diary",
      scene: bridgeScene,
      riskLevel: (feedback && feedback.risk_level) || "low",
     });
   const workshopBridge = isHighRisk
    ? null
    : matchDiaryWorkshop(
      emotionOverview && emotionOverview.scene,
      emotionOverview && emotionOverview.mainEmotion !== "这次记录中的感受" ? emotionOverview.mainEmotion : "",
      feedback.labels || feedback.tags,
     );
   this.setData({
    feedback, isHighRisk, canShowTraining, specialtyBridge, workshopBridge,
    labelsText: (feedback.labels || feedback.tags || []).join("、"),
    patternCards: this.buildPatternCards(feedback),
    emotionOverview, emotionBadgeText: badgeOf(emotionOverview, isHighRisk),
    nextSayText: isHighRisk ? "" : String(feedback.alternative_response || "先停三秒，把长篇讲道理缩成一句：“我也在着急，我们先从这一小步开始。”").trim(),
    nextAction: this.buildNextAction(feedback, isHighRisk),
    trainingRecommendation, recommendedTrainings,
    alternativeTrainings: recommendedTrainings.slice(1, 3).map((it) => ({ ...it, rowSubtitle: `${it.stage}，约 ${it.duration}` })),
    riskSupportText: (feedback.risk && feedback.risk.safe_response) || "如果这次记录涉及现实安全风险，请先联系现实中的可信成年人、学校老师、专业机构或当地紧急服务。本系统不能替代危机干预。",
    loading: false,
   });
  } catch (e) {
   if (ok()) this.setData({ loading: false, errorMessage: e.message || "反馈暂时没能生成，请检查网络后再试一次。你的这次记录已经保存好了。" });
  }
 },
 buildPatternCards(feedback) {
  const labelsText = (feedback.labels || feedback.tags || []).join("、");
  return [
   { title: "可能出现的互动线索", text: feedback.pattern_summary || labelsText || "暂时没有明显线索，可以先观察情绪强度和当时回应。" },
   { title: "可以练习的位置", text: feedback.alternative_response || "下次可以先停一下，再用一句更短的话表达期待。" },
  ];
 },
 buildNextAction(feedback, isHighRisk) {
  if (isHighRisk) return { title: "先联系现实支持", text: (feedback.risk && feedback.risk.safe_response) || "请优先联系现实中的可信成年人、学校老师、专业机构或当地紧急服务。", buttonText: "查看安全指引" };
  return { title: "开始一个小练习", text: (feedback.recommended_card_ids || []).length ? "系统已为这次记录匹配到可练习动作，建议先选 1 个完成。" : "可以先从暂停和一句短回应开始，不需要一次做很多。", buttonText: "开始一个小练习" };
 },
 buildEmotionOverview(feedback, isHighRisk) {
  const overview = feedback.emotion_overview || {};
  if (isHighRisk) return { mainEmotion: "需要优先关注安全", intensity: "建议先找现实帮助", trigger: feedback.trigger_summary || "本次记录包含需要优先现实支持的线索。" };
  return {
   mainEmotion: overview.primary_emotion || "这次记录中的感受",
   intensity: overview.intensity_text || "未记录",
   scene: overview.scene || "",
   trigger: feedback.trigger_summary || `这次记录发生在“${overview.scene || "具体互动"}”场景。`,
  };
 },
 buildRecommendedTrainings(rule, cards) {
  if (!rule) return [];
  const cmap = {};
  cards.forEach((c) => { cmap[c.id] = c; });
  const roles = Array.isArray(rule.card_roles) ? rule.card_roles : [];
  return (rule.recommended_card_ids || []).slice(0, 3).map((cardId, i) => {
   const c = cmap[cardId] || {};
   const m = roles.find((it) => it.card_id === cardId);
   const role = (m && m.role) || ["今日练习", "备用练习", "长期练习"][i] || "推荐练习";
   return { cardId, title: c.title || cardId, subtitle: c.purpose || rule.today_suggestion || "今日轻量练习", stage: role, duration: c.duration_minutes ? `${c.duration_minutes} 分钟` : "3-10 分钟", reason: rule.reason || "与这次日记中的互动线索相关。", tag: role };
  });
 },
 saveLatestTrainingRecommendation(rule, ts) {
  if (!rule || !ts || !ts.length) return;
  writeStore(REC_KEY, { sourceType: "diary", sourceTitle: "情绪日记今日建议", reason: rule.reason || "", todaySuggestion: rule.today_suggestion || "", longTermSuggestion: "", boundaryNotice: rule.boundary_notice || "", cardIds: ts.map((it) => it.cardId).filter(Boolean), cards: ts.map((it) => ({ id: it.cardId, title: it.title, purpose: it.subtitle, role: it.stage })), updatedAt: new Date().toISOString() });
 },
 copyNextSay() {
  const t = String(this.data.nextSayText || "").trim();
  if (!t) return;
  vibe();
  wx.setClipboardData && wx.setClipboardData({ data: t, success: () => wx.showToast({ title: "已复制，下次可直接用", icon: "none" }) });
 },
 saveNextSayAsAnchor() {
  if (this.data.isHighRisk || this.data.anchorSaved) return;
  const action = String(this.data.nextSayText || "").trim();
  if (!action) return;
  const trigger = String((this.data.emotionOverview && this.data.emotionOverview.scene) || "亲子沟通").trim();
  vibe();
  if (typeof pf.saveIfThenAnchor === "function") {
   const next = pf.saveIfThenAnchor({ trigger, action, source: "feedback_result" });
   if (typeof auth.isLoggedIn === "function" && auth.isLoggedIn() && typeof pf.patchPerfectionismCloudFields === "function") {
    pf.patchPerfectionismCloudFields(api, { if_then_anchors: next }).catch(() => null);
   }
  }
  if (typeof api.trackProductEvent === "function") {
   api.trackProductEvent("retention_hook_set", { hook_type: "if_then_anchor", source: "feedback_result" }).catch(() => {});
  }
  this.setData({ anchorSaved: true });
  wx.showToast && wx.showToast({ title: "已存为情境锚点", icon: "success" });
 },
 openWeeklyReport() {
  if (this.data.isHighRisk) return;
  nav("/pages/weekly-report/index?tab=pattern");
 },
 async submitFeedbackEvaluation(e) {
  const ev = e.detail.evaluation, fb = this.data.feedback;
  if (!fb || !fb.id || this.data.feedbackEvaluationSaving || this._consentDisposed) return;
  this.setData({ feedbackEvaluationSaving: true });
  try {
   await api.createFeedbackLedgerEntry({ source_type: "instant_feedback", source_id: fb.id, content_version: fb.rules_version || fb.id, evaluation: ev, idempotency_key: `instant:${fb.id}:${Date.now()}` });
   if (this._consentDisposed) return;
   this.setData({ feedbackEvaluation: ev });
   wx.showToast({ title: ev === "uncomfortable" ? "已记录并等待人工复核" : "已记录你的核对", icon: "none" });
  } catch (err) {
   if (!this._consentDisposed) wx.showToast({ title: err.message || "暂时没能保存", icon: "none" });
  } finally {
   if (!this._consentDisposed) this.setData({ feedbackEvaluationSaving: false });
  }
 },
 goToDiaryForm() { nav("/pages/diary-form/index"); },
 handleFeedbackStateAction() { return this.data.missingDiaryId ? this.goToDiaryForm() : this.loadFeedback(this.data.diaryId); },
 openAlternativeCard(e) {
  if (!this.data.canShowTraining) return;
  const cid = String((e.currentTarget.dataset && e.currentTarget.dataset.cardId) || "");
  return cid ? nav(`/pages/task-detail/index?card_id=${encodeURIComponent(cid)}&diary_id=${encodeURIComponent(this.data.diaryId)}`) : this.openTrainingCard();
 },
 openTrainingCard() {
  if (!this.data.canShowTraining) return wx.showToast({ title: "当前提示需要优先现实支持，不进入普通训练卡。", icon: "none" });
  const tags = (this.data.feedback && this.data.feedback.tags) || [];
  const rule = this.data.trainingRecommendation || {};
  const ids = Array.isArray(rule.recommended_card_ids) ? rule.recommended_card_ids.join(",") : "";
  nav(`/pages/task-detail/index?tags=${encodeURIComponent(tags.join(","))}&card_ids=${encodeURIComponent(ids)}&diary_id=${encodeURIComponent(this.data.diaryId)}&source=feedback`);
 },
 openSupervision() {
  const id = String(this.data.diaryId || "");
  nav(`/subpackages/staff/pages/supervision/index${id ? `?diary_id=${encodeURIComponent(id)}` : ""}`);
 },
 openWorkshopBridge() {
  const wb = this.data.workshopBridge;
  if (this.data.isHighRisk || !wb || !wb.url) return;
  nav(wb.url);
 },
 openSpecialtyBridge() {
  const bridge = this.data.specialtyBridge;
  if (this.data.isHighRisk || !bridge || !bridge.url) return;
  nav(bridge.url);
 },
 openEmergencyGuide() { nav("/pages/emergency-guide/index", true); },
});
