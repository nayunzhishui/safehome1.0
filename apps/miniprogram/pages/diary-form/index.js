const { createSafeHomeApi } = require("../../services/api");
const { beginServiceEntry, finishServiceConsent } = require("../../utils/serviceConsent");
const { requireLogin } = require("../../utils/authGuard");
const { createResilientForm } = require("../../utils/resilientForm");
const emotionEntry = require("../../utils/emotion-entry");
const { saveLatestThought } = require("../../utils/perfectionismFlow");
const { getPageGuide, evaluateWritingAndBuildFeedback, buildLocalSafetyGuidance } = require("../../utils/companionGuides");
const { getUiThemeClass } = require("../../utils/uiTheme");
const safetyState = require("../../utils/safetyState");
const api = createSafeHomeApi();
const safeDecode = (raw) => { try { return raw ? decodeURIComponent(String(raw)) : ""; } catch (e) { return String(raw || ""); } };
const vibe = () => { try { wx.vibrateShort && wx.vibrateShort({ type: "light" }); } catch (e) {} };
const todayAnchor = () => { const n = new Date(); return `${n.getMonth() + 1}月${n.getDate()}日 ${"周日周一周二周三周四周五周六".slice(n.getDay() * 2, n.getDay() * 2 + 2)}`; };
const nav = (url, fb) => wx.navigateTo && wx.navigateTo({
 url,
 fail: () => (fb && wx.redirectTo
  ? wx.redirectTo({ url, fail: () => wx.showToast && wx.showToast({ title: "请直接联系身边可信赖的人或拨打官方热线", icon: "none" }) })
  : wx.showToast && wx.showToast({ title: "页面暂时未能打开，请稍后再试", icon: "none" })),
});
const switchTabSafe = (url) => wx.switchTab && wx.switchTab({ url, fail: () => wx.showToast && wx.showToast({ title: "页面切换失败，请稍后再试", icon: "none" }) });
const sceneOptions = ["作业拖延", "睡前冲突", "手机使用", "出门准备", "亲子沟通"];
const TOP_PARENT = ["着急", "烦躁", "生气", "担心", "委屈", "无力", "自责", "疲惫", "紧张", "平静"];
const TOP_SET = new Set(TOP_PARENT);
const SIX_BODY = ["喉咙发紧", "胸口闷", "手心出汗", "头胀", "肩膀僵", "说不清"];
const P_GROUPS = emotionEntry.emotionGroups("parent");
const P_PRESET = new Set(P_GROUPS.reduce((a, g) => a.concat(g.words || []), []));
const C_GROUPS = emotionEntry.emotionGroups("child");
const B_REGIONS = emotionEntry.bodyRegions();
const DRAFT_FIELDS = ["entryMode", "goalId", "selectedScene", "customScene", "eventDescription", "parentEmotions", "parentIntensity", "parentIntensitySet", "childEmotions", "childIntensity", "childIntensitySet", "automaticThought", "bodySensations", "bodySensationNote", "behavior", "rewritePhrase", "childReaction", "shortTermResult", "longTermImpact", "showMoreFields"];
const decSixBody = (s) => { const set = new Set(Array.isArray(s) ? s : []); return SIX_BODY.map((word) => ({ word, selected: set.has(word) })); };
const decQuick = (s) => TOP_PARENT.map((word) => ({ word, order: (s || []).findIndex((it) => !it.custom && it.word === word) + 1 }));
const extraParent = (s) => (s || []).map((it, i) => ({ ...it, order: i + 1 })).filter((it) => it.custom || !TOP_SET.has(it.word));
Page({
 retryServiceEntry() { return this.onLoad(this._entryOptions || {}); },
 returnToPrivacyHome() { switchTabSafe("/pages/home/index"); },
 data: {
  uiThemeClass: getUiThemeClass(),
  serviceReady: false, entryMode: "free", dateAnchorText: todayAnchor(),
  showCustomScene: false, showFullParentVocab: false, showChildSection: false, showBodySection: false,
  sixStepBodyChips: decSixBody([]), sceneOptions, categoryLabels: emotionEntry.customCategoryLabels(),
  customMaxLength: emotionEntry.CUSTOM_MAX_LENGTH, bodyNoteMaxLength: emotionEntry.BODY_NOTE_MAX_LENGTH, maxSelected: emotionEntry.MAX_SELECTED,
  goalId: "", submitting: false, selectedScene: "", customScene: "", eventDescription: "",
  parentEmotions: [], quickParentChips: decQuick([]), extraSelectedParent: [], parentIntensity: 0, parentIntensitySet: false,
  childEmotions: [], childIntensity: 0, childIntensitySet: false, childSummaryText: "", bodySummaryText: "",
  customParentWord: "", customParentCategoryIndex: -1, customChildWord: "", customChildCategoryIndex: -1,
  parentGroups: emotionEntry.decorateEmotionGroups(P_GROUPS, []), childGroups: emotionEntry.decorateEmotionGroups(C_GROUPS, []),
  parentCustom: [], childCustom: [], bodyRegions: emotionEntry.decorateBodyRegions(B_REGIONS, []),
  automaticThought: "", bodySensations: [], bodySensationNote: "", behavior: "", rewritePhrase: "", childReaction: "", shortTermResult: "", longTermImpact: "",
  showMoreFields: false, errorMessage: "", saveStatus: "尚未填写", draftRestored: false, slowSubmitting: false,
  guideStrip: getPageGuide("diary_free"), instantFeedbackMode: "", crisisGuidance: {}, qualityCheck: {}, instantFeedback: {}, submittedDiaryId: "",
 },
 onLoad(options = {}) {
  this.setData({ uiThemeClass: getUiThemeClass() });
  return beginServiceEntry(this, api, "diary", options, "/pages/diary-form/index");
 },
 onShow() { this.setData({ uiThemeClass: getUiThemeClass() }); },
 loadAfterConsent(options = {}) {
  const goalId = options && options.goal_id ? safeDecode(options.goal_id) : "";
  const hasPi = options && options.intensity !== undefined && options.intensity !== "";
  const pi = hasPi ? Number(options.intensity) : NaN;
  const pe = options && options.emotion ? safeDecode(options.emotion).trim() : "";
  const sc = options && options.scene ? safeDecode(options.scene).trim().slice(0, 40) : "";
  const qp = [goalId ? `goal_id=${encodeURIComponent(goalId)}` : "", Number.isFinite(pi) && pi >= 0 && pi <= 10 ? `intensity=${Math.round(pi)}` : "", pe ? `emotion=${encodeURIComponent(pe)}` : "", sc ? `scene=${encodeURIComponent(sc)}` : ""].filter(Boolean);
  if (!requireLogin({ redirectUrl: qp.length ? `/pages/diary-form/index?${qp.join("&")}` : "/pages/diary-form/index", message: "请先登录后再记录事件。" })) return;
  if (options && options.mode === "six_step") this.setData({ entryMode: "six_step", guideStrip: getPageGuide("diary_six_step") });
  if (goalId) this.setData({ goalId });
  this.setData({ dateAnchorText: todayAnchor() });
  this.draftController = createResilientForm({
   storageKey: `safehome:resilientDraft:diary:${this.data.goalId || "general"}`,
   fields: DRAFT_FIELDS,
   submissionPrefix: "diary",
   hasContent: (v) => Boolean(String(v.eventDescription || "").trim() || String(v.customScene || "").trim()),
  });
  const restored = this.draftController.restore();
  if (restored) {
   const m = restored.values && restored.values.entryMode === "six_step" ? "six_step" : (this.data.entryMode || "free");
   this.setData({ ...restored.values, showCustomScene: Boolean(restored.values && restored.values.customScene), guideStrip: getPageGuide(m === "six_step" ? "diary_six_step" : "diary_free"), saveStatus: restored.saveStatus, draftRestored: true });
  }
  const patch = {};
  if (Number.isFinite(pi) && pi >= 0 && pi <= 10 && !this.data.parentIntensitySet) { patch.parentIntensity = Math.round(pi); patch.parentIntensitySet = true; }
  if (pe && (!Array.isArray(this.data.parentEmotions) || !this.data.parentEmotions.length)) {
   if (P_PRESET.has(pe)) { const r = emotionEntry.toggleEmotion([], pe); if (!r.error) patch.parentEmotions = r.selected; }
   else { patch.customParentWord = pe.slice(0, emotionEntry.CUSTOM_MAX_LENGTH); patch.showFullParentVocab = true; }
  }
  if (sc && !this.data.selectedScene && !this.data.customScene) {
   if (sceneOptions.includes(sc)) patch.selectedScene = sc;
   else { patch.customScene = sc; patch.showCustomScene = true; }
  }
  if (Object.keys(patch).length) this.setData(patch);
  this.refreshChoiceViews();
 },
 onHide() { if (this.draftController && !this.data.submitting) this.setData(this.draftController.flush(this.data)); },
 onUnload() {
  this._consentDisposed = true;
  if (this.slowTimer) { clearTimeout(this.slowTimer); this.slowTimer = null; }
  finishServiceConsent(this, false);
  if (this.draftController && !this.data.submitting) this.draftController.flush(this.data);
 },
 scheduleDraftSave() {
  if (!this.draftController) return;
  this.setData({ saveStatus: "正在保存草稿…" });
  this.draftController.schedule(this.data, (st) => this.setData(st));
 },
 refreshChoiceViews() {
  const pe = Array.isArray(this.data.parentEmotions) ? this.data.parentEmotions : [];
  const ce = Array.isArray(this.data.childEmotions) ? this.data.childEmotions : [];
  const bs = Array.isArray(this.data.bodySensations) ? this.data.bodySensations : [];
  const cw = ce.map((it) => it.word).filter(Boolean);
  const bp = [...bs, String(this.data.bodySensationNote || "").trim()].filter(Boolean);
  this.setData({
   parentEmotions: pe, childEmotions: ce, bodySensations: bs,
   quickParentChips: decQuick(pe), extraSelectedParent: extraParent(pe),
   childSummaryText: cw.length ? `已选：${cw.join("、")}` : "",
   bodySummaryText: bp.length ? `已选：${bp.slice(0, 3).join("、")}${bp.length > 3 ? " 等" : ""}` : "",
   parentGroups: emotionEntry.decorateEmotionGroups(P_GROUPS, pe), childGroups: emotionEntry.decorateEmotionGroups(C_GROUPS, ce),
   parentCustom: emotionEntry.customSelections(pe), childCustom: emotionEntry.customSelections(ce),
   bodyRegions: emotionEntry.decorateBodyRegions(B_REGIONS, bs), sixStepBodyChips: decSixBody(bs),
  });
 },
 switchEntryMode(e) {
  const m = e.currentTarget.dataset.mode === "six_step" ? "six_step" : "free";
  if (m === this.data.entryMode) return;
  vibe();
  this.setData({ entryMode: m, guideStrip: getPageGuide(m === "six_step" ? "diary_six_step" : "diary_free"), errorMessage: "", instantFeedbackMode: this.data.instantFeedbackMode === "quality" ? "" : this.data.instantFeedbackMode }, () => this.scheduleDraftSave());
 },
 openQuickCalmSupport() { nav("/pages/emergency-guide/index", true); },
 updateEmotions(role, res) {
  this.setData({ [role === "child" ? "childEmotions" : "parentEmotions"]: res.selected, errorMessage: res.error || "" }, () => {
   this.refreshChoiceViews();
   if (!res.error) this.scheduleDraftSave();
  });
 },
 onTextInput(e) {
  const k = e.currentTarget.dataset.key;
  const p = { [k]: e.detail.value, errorMessage: "" };
  if (this.data.instantFeedbackMode === "quality") p.instantFeedbackMode = "";
  this.setData(p, () => { if (k === "bodySensationNote") this.refreshChoiceViews(); this.scheduleDraftSave(); });
 },
 selectScene(e) { const v = e.currentTarget.dataset.value; vibe(); this.setData({ selectedScene: this.data.selectedScene === v ? "" : v, errorMessage: "" }, () => this.scheduleDraftSave()); },
 toggleCustomScene() { vibe(); this.setData({ showCustomScene: !this.data.showCustomScene }); },
 toggleFullParentVocab() { this.setData({ showFullParentVocab: !this.data.showFullParentVocab }); },
 toggleChildSection() { this.setData({ showChildSection: !this.data.showChildSection }); },
 toggleBodySection() { this.setData({ showBodySection: !this.data.showBodySection }); },
 toggleEmotion(e) {
  const { role, word } = e.currentTarget.dataset;
  vibe();
  this.updateEmotions(role, emotionEntry.toggleEmotion(role === "child" ? this.data.childEmotions : this.data.parentEmotions, word));
 },
 removeCustomEmotion(e) {
  const { role, word } = e.currentTarget.dataset;
  vibe();
  this.updateEmotions(role, { selected: emotionEntry.removeEmotion(role === "child" ? this.data.childEmotions : this.data.parentEmotions, word) });
 },
 onCustomCategoryChange(e) { this.setData({ [e.currentTarget.dataset.role === "child" ? "customChildCategoryIndex" : "customParentCategoryIndex"]: Number(e.detail.value), errorMessage: "" }); },
 addCustomEmotion(e) {
  const role = e.currentTarget.dataset.role, ch = role === "child";
  const res = emotionEntry.addCustomEmotion(ch ? this.data.childEmotions : this.data.parentEmotions, ch ? this.data.customChildWord : this.data.customParentWord, ch ? this.data.customChildCategoryIndex : this.data.customParentCategoryIndex);
  if (!res.error) { vibe(); this.setData(ch ? { customChildWord: "", customChildCategoryIndex: -1 } : { customParentWord: "", customParentCategoryIndex: -1 }); }
  this.updateEmotions(role, res);
 },
 toggleBody(e) { vibe(); this.setData({ bodySensations: emotionEntry.toggleBody(this.data.bodySensations, e.currentTarget.dataset.word), errorMessage: "" }, () => { this.refreshChoiceViews(); this.scheduleDraftSave(); }); },
 onParentIntensityChange(e) { this.setData({ parentIntensity: Number(e.detail.value), parentIntensitySet: true, errorMessage: "" }, () => this.scheduleDraftSave()); },
 onChildIntensityChange(e) { this.setData({ childIntensity: Number(e.detail.value), childIntensitySet: true, errorMessage: "" }, () => this.scheduleDraftSave()); },
 toggleMoreFields() { this.setData({ showMoreFields: !this.data.showMoreFields }, () => this.scheduleDraftSave()); },
 onQualityRefine() { this.setData({ instantFeedbackMode: "" }); },
 onQualitySubmitAnyway() { this.performSubmitDiary(true); },
 openSubmittedFeedbackDetail() { if (this.data.submittedDiaryId) nav(`/pages/feedback-result/index?diary_id=${encodeURIComponent(this.data.submittedDiaryId)}`); },
 resetForAnotherDiary() {
  this.setData({
   selectedScene: "", customScene: "", showCustomScene: false, eventDescription: "", parentEmotions: [], parentIntensity: 0, parentIntensitySet: false,
   childEmotions: [], childIntensity: 0, childIntensitySet: false, automaticThought: "", bodySensations: [], bodySensationNote: "",
   behavior: "", rewritePhrase: "", childReaction: "", shortTermResult: "", longTermImpact: "", showMoreFields: false, showFullParentVocab: false,
   showChildSection: false, showBodySection: false, errorMessage: "", saveStatus: "尚未填写", draftRestored: false,
   instantFeedbackMode: "", qualityCheck: {}, instantFeedback: {}, submittedDiaryId: "",
  }, () => this.refreshChoiceViews());
 },
 submitDiary() { return this.performSubmitDiary(false); },
 async performSubmitDiary(skipQualityCheck = false) {
  const six = this.data.entryMode === "six_step";
  const scene = (this.data.customScene.trim() || this.data.selectedScene || (six ? "养育完美主义" : "")).trim();
  const desc = this.data.eventDescription.trim();
  const eff = this.data.parentEmotions.length ? this.data.parentEmotions : (six ? [{ word: "着急", category: "anxious", label: "焦虑紧绷", order: 1 }] : []);
  const rw = String(this.data.rewritePhrase || "").trim();
  const rawText = [rw ? `重来想换的一句：${rw}` : "", this.data.childReaction.trim() ? `孩子反应：${this.data.childReaction.trim()}` : "", this.data.shortTermResult.trim() ? `短期结果：${this.data.shortTermResult.trim()}` : "", this.data.longTermImpact.trim() ? `长期影响：${this.data.longTermImpact.trim()}` : ""].filter(Boolean).join("\n");
  if (!desc && !eff.length) return this.setData({ errorMessage: "写下一句话，或者点选一个此刻情绪，就能记下这一笔。" });
  const finalScene = scene || "日常瞬间";
  const finalEmotion = eff.length ? emotionEntry.composeEmotions(eff) : "此刻感受";
  const finalDesc = desc || `${finalScene}：${finalEmotion}`;
  const finalIntensity = this.data.parentIntensitySet ? this.data.parentIntensity : 5;
  const allFreeText = [
   this.data.customScene.trim(), desc, this.data.automaticThought.trim(), this.data.behavior.trim(), rw,
   this.data.childReaction.trim(), this.data.shortTermResult.trim(), this.data.longTermImpact.trim(), this.data.bodySensationNote.trim(),
  ].filter(Boolean).join(" ");
  const rev = evaluateWritingAndBuildFeedback({ kind: "diary", text: allFreeText || finalDesc, scene: finalScene, emotion: finalEmotion, intensity: finalIntensity, thought: this.data.automaticThought.trim(), behavior: this.data.behavior.trim() });
  if (rev.crisisIntercept && rev.safetyGuidance) {
   safetyState.applyRiskAssessment(rev.risk_assessment || { risk_tier: "high" });
   return this.setData({ instantFeedbackMode: "crisis", crisisGuidance: rev.safetyGuidance, instantFeedback: {}, errorMessage: "" });
  }
  if (six && !skipQualityCheck && desc.length < 6 && rev.qualityCheck.needsDetail) return this.setData({ instantFeedbackMode: "quality", qualityCheck: rev.qualityCheck, errorMessage: "" });
  saveLatestThought(this.data.automaticThought);
  if (this.data.submitting || this._consentDisposed) return;
  if (this.draftController) this.setData(this.draftController.flush(this.data));
  this.setData({ submitting: true, slowSubmitting: false, errorMessage: "", instantFeedbackMode: "" });
  if (this.slowTimer) clearTimeout(this.slowTimer);
  this.slowTimer = setTimeout(() => { this.slowTimer = null; if (!this._consentDisposed) this.setData({ slowSubmitting: true }); }, 8000);
  const ce = emotionEntry.composeEmotions(this.data.childEmotions);
  try {
   const diary = await api.createDiary({
    goal_id: this.data.goalId || undefined, scene: finalScene, event_description: finalDesc,
    parent_emotion: finalEmotion, parent_emotion_intensity: finalIntensity,
    child_emotion: ce || undefined, child_emotion_intensity: ce && this.data.childIntensitySet ? this.data.childIntensity : undefined,
    automatic_thought: this.data.automaticThought.trim(), body_sensation: emotionEntry.composeBody(this.data.bodySensations, this.data.bodySensationNote) || undefined,
    behavior: this.data.behavior.trim(), raw_text: rawText,
    client_submission_id: this.draftController ? this.draftController.getSubmissionId() : undefined,
   });
   const hi = Boolean(diary && (diary.risk_level === "high" || (diary.risk_assessment && (diary.risk_assessment.risk_tier === "high" || diary.risk_assessment.risk_level === "high"))));
   if (hi) safetyState.applyRiskAssessment(diary.risk_assessment || { risk_tier: "high", safe_response: diary.safe_response });
   else if (diary && diary.risk_assessment) safetyState.applyRiskAssessment(diary.risk_assessment);
   if (this.draftController) this.draftController.clear();
   if (this._consentDisposed) return;
   if (hi) return this.setData({ submittedDiaryId: (diary && diary.id) ? String(diary.id) : "", instantFeedbackMode: "crisis", crisisGuidance: buildLocalSafetyGuidance({ message: (diary && diary.safe_response) || "" }, diary && diary.risk_assessment), instantFeedback: {}, saveStatus: "已保存" });
   this.setData({ submittedDiaryId: (diary && diary.id) ? String(diary.id) : "", instantFeedbackMode: "feedback", instantFeedback: rev.feedback, saveStatus: "已保存" }, () => {
    if (typeof wx !== "undefined" && typeof wx.pageScrollTo === "function") {
     wx.pageScrollTo({ selector: "#diary-feedback-card", duration: 260, fail: () => {} });
    }
   });
   wx.showToast({ title: "已记下", icon: "success" });
  } catch (e) {
   if (!this._consentDisposed) this.setData({ errorMessage: e.message || "这次记录暂时没能保存，可能是网络的原因。你写的内容还在，检查网络后再点一次保存就好。" });
  } finally {
   if (this.slowTimer) { clearTimeout(this.slowTimer); this.slowTimer = null; }
   if (!this._consentDisposed) this.setData({ submitting: false, slowSubmitting: false });
  }
 },
});
