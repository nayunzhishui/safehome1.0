const { createSafeHomeApi } = require("../../services/api");
const { beginServiceEntry, finishServiceConsent } = require("../../utils/serviceConsent");
const { requireLogin, captureAuthSession, isCurrentAuthSession } = require("../../utils/authGuard");
const { createResilientForm } = require("../../utils/resilientForm");
const { fetchScaleExplainer } = require("../../utils/companionGuides");
const { getUiThemeClass } = require("../../utils/uiTheme");
const safetyState = require("../../utils/safetyState");
const { evaluateOfflineRisk } = require("../../utils/generatedRiskRules");

const api = createSafeHomeApi();
const safeDecode = (raw) => { try { return raw ? decodeURIComponent(String(raw)) : ""; } catch (e) { return String(raw || ""); } };
const vibe = () => { try { wx.vibrateShort && wx.vibrateShort({ type: "light" }); } catch (e) {} };
const nav = (url, fb) => wx.navigateTo && wx.navigateTo({
  url,
  fail: () => (fb && wx.redirectTo
    ? wx.redirectTo({ url, fail: () => wx.showToast && wx.showToast({ title: "页面暂时未能打开，请稍后再试", icon: "none" }) })
    : wx.showToast && wx.showToast({ title: "页面暂时未能打开，请稍后再试", icon: "none" })),
});
const switchTabSafe = (url) => wx.switchTab && wx.switchTab({ url, fail: () => wx.showToast && wx.showToast({ title: "页面切换失败，请稍后再试", icon: "none" }) });
const cleanText = (v) => String(v || "")
  .replace(/请按照原工作表内容填写。当前电子版保留原文标题和来源，完整题项将按原 PDF 逐页补录。/g, "当前页面是电子版简化记录，先保留最小填写项。你可以按当前问题填写，完整内容后续再补充。")
  .replace(/请按照原工作表内容填写。/g, "请按当前问题填写。")
  .replace(/请填写原表中的?/g, "请填写")
  .replace(/原工作表/g, "测评内容")
  .replace(/原表/g, "当前内容")
  .replace(/\.pdf/gi, "")
  .replace(/PDF/g, "内容");
const cleanTitle = (v) => cleanText(v).replace(/^工作表\d+(?:\.\d+)?[：:\s]*/, "");
const escRe = (v) => String(v).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const fmtOpt = (o) => {
  const value = String(o.value ?? o.score ?? "");
  const raw = cleanText(o.label || value);
  return { ...o, value, displayLabel: value ? raw.replace(new RegExp(`^${escRe(value)}[\\.、\\s]*`), "") || raw : raw };
};
const withState = (ws) => {
  const isStudentProfile = ws.id === "student_profile_v1" || ws.category === "学生画像";
  return {
    ...ws,
    display_title: isStudentProfile ? ws.display_title : cleanTitle(ws.display_title || ws.source_title),
    instructions: cleanText(ws.instructions),
    sections: (ws.sections || []).map((s) => ({ ...s, title: cleanTitle(s.title), content: cleanText(s.content) })),
    isStudentProfile,
    questions: (ws.questions || []).map((q) => ({ ...q, prompt: cleanText(q.prompt), options: (q.options || []).map(fmtOpt), answerValue: "", answerScore: undefined })),
  };
};
const countAnswered = (ws) => ((ws && ws.questions) || []).filter((q) => String(q.answerValue || "").trim()).length;
const pct = (a, t) => (t ? Math.round((a / t) * 100) : 0);
const firstEmpty = (ws) => {
  const qs = (ws && ws.questions) || [];
  const i = qs.findIndex((q) => !String(q.answerValue || "").trim());
  return i >= 0 ? i : Math.max(0, qs.length - 1);
};

Page({
  retryServiceEntry() { return this.onLoad(this._entryOptions || {}); },
  returnToPrivacyHome() { switchTabSafe("/pages/home/index"); },
  data: {
    uiThemeClass: getUiThemeClass(),
    serviceReady: false, worksheetId: "", worksheet: null, viewMode: "focus", currentIndex: 0,
    introExpanded: false, indexSheetOpen: false, missingMap: {}, firstMissingIndex: -1, progressPercent: 0,
    loading: true, submitting: false, errorMessage: "", needsLogin: false, saveStatus: "尚未填写",
    draftRestored: false, slowSubmitting: false, answeredCount: 0, remainingCount: 0, guideStrip: null,
  },
  onLoad(options = {}) {
    this.setData({ uiThemeClass: getUiThemeClass() });
    return beginServiceEntry(this, api, "assessment", options, "/pages/assessment-detail/index");
  },
  loadAfterConsent(options) {
    const worksheetId = safeDecode((options && options.id) || "");
    if (!requireLogin({ redirectUrl: `/pages/assessment-detail/index?id=${encodeURIComponent(worksheetId)}`, message: "请先登录后再填写测评。" })) {
      return this.setData({ worksheetId, loading: false, needsLogin: true });
    }
    this.setData({ worksheetId });
    this.draftController = createResilientForm({
      storageKey: `safehome:resilientDraft:assessment:${worksheetId}`,
      fields: ["answers"],
      submissionPrefix: "assessment",
      hasContent: (v) => Array.isArray(v.answers) && v.answers.some((a) => String(a.value || "").trim()),
    });
    this.pendingDraft = this.draftController.restore();
    this.loadWorksheet(worksheetId);
  },
  onShow() {
    this._hidden = false;
    this.setData({ uiThemeClass: getUiThemeClass() });
    if (this._readSession && !isCurrentAuthSession(this._readSession)) {
      this.pendingDraft = null;
      this.draftController = null;
      this.setData({ worksheet: null, draftRestored: false, serviceReady: false, submitting: false, slowSubmitting: false });
      return this.onLoad(this._entryOptions || {});
    }
    if (this.data.loading && this.data.serviceReady && this.data.worksheetId) this.loadWorksheet(this.data.worksheetId);
  },
  onHide() {
    this._hidden = true;
    this.clearAutoAdvance();
    if (this.draftController && !this.data.submitting && this.data.worksheet) this.setData(this.draftController.flush({ answers: this.buildAnswers() }));
  },
  onUnload() {
    this._consentDisposed = true;
    this.clearAutoAdvance();
    if (this.slowTimer) { clearTimeout(this.slowTimer); this.slowTimer = null; }
    finishServiceConsent(this, false);
    if (this.draftController && !this.data.submitting && this.data.worksheet) this.draftController.flush({ answers: this.buildAnswers() });
  },
  noop() {},
  clearAutoAdvance() { if (this._autoTimer) { clearTimeout(this._autoTimer); this._autoTimer = null; } },
  loadDetail() { return this.loadWorksheet(this.data.worksheetId); },
  async loadWorksheet(worksheetId) {
    const id = typeof worksheetId === "string" && worksheetId ? worksheetId : this.data.worksheetId;
    const s = captureAuthSession();
    this._readSession = s;
    const reqId = this._reqId = (this._reqId || 0) + 1;
    const ok = () => !this._hidden && !this._consentDisposed && reqId === this._reqId && isCurrentAuthSession(s);
    if (!id) return this.setData({ loading: false, errorMessage: "缺少工作表 ID。" });
    this.setData({ loading: true, errorMessage: "" });
    try {
      const [ws, rawGuide] = await Promise.all([api.getAssessment(id), fetchScaleExplainer(api, id, "pre").catch(() => null)]);
      const guideStrip = rawGuide && rawGuide.courseUrl ? rawGuide : null;
      if (!ok()) return;
      const hydrated = withState(ws);
      const restored = this.pendingDraft && this.pendingDraft.values && this.pendingDraft.values.answers;
      if (Array.isArray(restored)) {
        const map = new Map(restored.map((a) => [a.question_id, a]));
        hydrated.questions = hydrated.questions.map((q) => {
          const a = map.get(q.id);
          return a ? { ...q, answerValue: a.value || "", answerScore: a.score } : q;
        });
      }
      const a = countAnswered(hydrated), t = hydrated.questions.length;
      this.setData({
        worksheet: hydrated, guideStrip, currentIndex: firstEmpty(hydrated),
        answeredCount: a, remainingCount: t - a, progressPercent: pct(a, t),
        missingMap: {}, firstMissingIndex: -1, loading: false, needsLogin: false,
        saveStatus: this.pendingDraft ? this.pendingDraft.saveStatus : "尚未填写",
        draftRestored: Boolean(this.pendingDraft),
      });
    } catch (e) {
      if (!ok()) return;
      this.setData({
        loading: false,
        needsLogin: !!(e && (e.statusCode === 401 || e.status === 401 || e.code === "auth_required" || e.code === "unauthorized")),
        errorMessage: e.message || "内容暂时没能读取，请检查网络后再试一次。",
      });
    }
  },
  toggleViewMode() { this.clearAutoAdvance(); vibe(); this.setData({ viewMode: this.data.viewMode === "focus" ? "all" : "focus" }); },
  toggleIntro() { this.setData({ introExpanded: !this.data.introExpanded }); },
  openIndexSheet() { this.clearAutoAdvance(); this.setData({ indexSheetOpen: true }); },
  closeIndexSheet() { this.setData({ indexSheetOpen: false }); },
  goPrevQuestion() { this.clearAutoAdvance(); if (this.data.currentIndex > 0) { vibe(); this.setData({ currentIndex: this.data.currentIndex - 1 }); } },
  goNextQuestion() {
    this.clearAutoAdvance();
    const n = ((this.data.worksheet && this.data.worksheet.questions) || []).length;
    if (this.data.currentIndex < n - 1) { vibe(); this.setData({ currentIndex: this.data.currentIndex + 1 }); }
  },
  jumpToQuestion(e) {
    const idx = Number(e.currentTarget.dataset.index);
    const n = ((this.data.worksheet && this.data.worksheet.questions) || []).length;
    if (!Number.isInteger(idx) || idx < 0 || idx >= n) return;
    this.clearAutoAdvance();
    vibe();
    this.setData({ indexSheetOpen: false, currentIndex: idx }, () => {
      if (this.data.viewMode === "all" && wx.pageScrollTo) wx.pageScrollTo({ selector: `#q-${idx}`, duration: 240 });
    });
  },
  jumpToFirstMissing() {
    const idx = this.data.firstMissingIndex;
    if (idx < 0) return;
    this.clearAutoAdvance();
    vibe();
    this.setData({ currentIndex: idx }, () => {
      if (this.data.viewMode === "all" && wx.pageScrollTo) wx.pageScrollTo({ selector: `#q-${idx}`, duration: 240 });
    });
  },
  onTextInput(e) {
    const i = Number(e.currentTarget.dataset.index);
    this.setData({ [`worksheet.questions[${i}].answerValue`]: e.detail.value, [`missingMap.${i}`]: false, errorMessage: "" }, () => {
      this.refreshAnsweredCount();
      this.scheduleDraftSave();
    });
  },
  selectOption(e) {
    const i = Number(e.currentTarget.dataset.index);
    const val = String(e.currentTarget.dataset.value);
    const sc = e.currentTarget.dataset.score;
    const score = sc === undefined || sc === "" || Number.isNaN(Number(sc)) ? undefined : Number(sc);
    vibe();
    this.clearAutoAdvance();
    this.setData({ [`worksheet.questions[${i}].answerValue`]: val, [`worksheet.questions[${i}].answerScore`]: score, [`missingMap.${i}`]: false, errorMessage: "" }, () => {
      this.refreshAnsweredCount();
      this.scheduleDraftSave();
      const n = ((this.data.worksheet && this.data.worksheet.questions) || []).length;
      if (this.data.viewMode === "focus" && i === this.data.currentIndex && i < n - 1) {
        this._autoTimer = setTimeout(() => {
          this._autoTimer = null;
          if (!this._consentDisposed && !this._hidden && this.data.viewMode === "focus") this.setData({ currentIndex: i + 1 });
        }, 280);
      }
    });
  },
  refreshAnsweredCount() {
    const ws = this.data.worksheet;
    if (!ws) return;
    const a = countAnswered(ws), t = ws.questions.length;
    this.setData({ answeredCount: a, remainingCount: t - a, progressPercent: pct(a, t) });
  },
  scheduleDraftSave() {
    if (!this.draftController) return;
    this.setData({ saveStatus: "正在保存草稿…" });
    this.draftController.schedule({ answers: this.buildAnswers() }, (st) => this.setData(st));
  },
  buildAnswers() {
    return ((this.data.worksheet && this.data.worksheet.questions) || []).map((q) => {
      const p = { question_id: q.id, prompt: q.prompt, value: q.answerValue || "" };
      if (q.answerScore !== undefined) p.score = q.answerScore;
      return p;
    });
  },
  validateAnswers(answers) {
    const missing = [];
    ((this.data.worksheet && this.data.worksheet.questions) || []).forEach((q, idx) => {
      if (!q.required) return;
      const a = answers.find((it) => it.question_id === q.id);
      if (!a || !String(a.value || "").trim()) missing.push({ index: idx, number: idx + 1 });
    });
    return missing;
  },
  getAnswerValue(answers, id) { const a = answers.find((it) => it.question_id === id); return a ? a.value : ""; },
  getAnswerScore(answers, id) {
    const a = answers.find((it) => it.question_id === id);
    if (!a) return undefined;
    if (a.score !== undefined) return Number(a.score);
    const n = Number(a.value);
    return Number.isNaN(n) ? undefined : n;
  },
  buildProfilePayload(answers) {
    return {
      scores: {
        test_anxiety: this.getAnswerScore(answers, "test_anxiety"),
        iu_score: this.getAnswerScore(answers, "iu_score"),
        fear_score: this.getAnswerScore(answers, "fear_score"),
        self_compassion: this.getAnswerScore(answers, "self_compassion"),
      },
      support_resource: this.getAnswerValue(answers, "support_resource"),
      free_text: this.getAnswerValue(answers, "free_text"),
      client_submission_id: this.draftController ? this.draftController.getSubmissionId() : undefined,
    };
  },
  async submitWorksheet() {
    const s = captureAuthSession();
    if (!isCurrentAuthSession(this._readSession) || this._hidden || this._consentDisposed) return;
    const ok = () => !this._hidden && !this._consentDisposed && isCurrentAuthSession(s);
    const ws = this.data.worksheet;
    if (!ws || this.data.submitting) return;
    this.clearAutoAdvance();
    const answers = this.buildAnswers();
    const missing = this.validateAnswers(answers);
    if (missing.length) {
      const map = {};
      missing.forEach((m) => { map[m.index] = true; });
      const nums = missing.slice(0, 5).map((m) => m.number).join("、");
      const first = missing[0].index;
      this.setData({
        missingMap: map, firstMissingIndex: first,
        errorMessage: `第 ${nums}${missing.length > 5 ? ` 等共 ${missing.length} 题未答` : " 题未答"}，请先补充后再保存。`,
      }, () => {
        if (this.data.viewMode === "focus") this.setData({ currentIndex: first });
        else if (wx.pageScrollTo) wx.pageScrollTo({ selector: `#q-${first}`, duration: 240 });
      });
      return;
    }
    let offlineRisk = null;
    try {
      const freeTexts = answers.map((a) => String((a && a.value) || "").trim()).filter((v) => v && !/^\d+$/.test(v));
      const eng = safetyState && typeof safetyState.getEngineState === "function" ? safetyState.getEngineState() : {};
      offlineRisk = evaluateOfflineRisk({ text: freeTexts, assessments: [{ worksheet_id: ws.id, answers }] }, { state: eng });
    } catch (e) { offlineRisk = null; }
    if (offlineRisk && (offlineRisk.risk_tier === "high" || offlineRisk.risk_level === "high")) {
      if (safetyState && typeof safetyState.applyRiskAssessment === "function") safetyState.applyRiskAssessment(offlineRisk);
      const sub = offlineRisk.risk_subtype && offlineRisk.risk_subtype !== "none" ? `?subtype=${encodeURIComponent(offlineRisk.risk_subtype)}` : "";
      nav(`/pages/emergency-guide/index${sub}`, true);
      return;
    }
    if (this.draftController) this.setData(this.draftController.flush({ answers }));
    this.setData({ submitting: true, slowSubmitting: false, errorMessage: "", missingMap: {}, firstMissingIndex: -1 });
    if (this.slowTimer) clearTimeout(this.slowTimer);
    this.slowTimer = setTimeout(() => { this.slowTimer = null; if (ok()) this.setData({ slowSubmitting: true }); }, 8000);
    try {
      const res = ws.isStudentProfile
        ? await api.createProfile(this.buildProfilePayload(answers))
        : await api.createAssessmentResult({ worksheet_id: ws.id, answers, client_submission_id: this.draftController ? this.draftController.getSubmissionId() : undefined });
      if (res && res.risk_assessment) safetyState.applyRiskAssessment(res.risk_assessment);
      else if (res && (res.risk_level === "high" || res.risk_tier === "high")) safetyState.applyRiskAssessment({ risk_tier: "high" });
      if (!ok()) return;
      const rid = ws.isStudentProfile ? res.assessment_result_id : res.id;
      if (!rid) throw new Error("后端未返回结果 ID，请稍后重试。");
      if (this.draftController) this.draftController.clear();
      wx.showToast({ title: "已保存", icon: "success" });
      nav(`/pages/assessment-result/index?id=${encodeURIComponent(rid)}&worksheet_id=${encodeURIComponent(ws.id)}`, true);
    } catch (e) {
      if (!ok()) return;
      this.setData({
        needsLogin: !!(e && (e.statusCode === 401 || e.status === 401 || e.code === "auth_required" || e.code === "unauthorized")),
        errorMessage: e.message || "保存暂时没能完成，请检查网络后再试一次。你填写的内容还在。",
      });
    } finally {
      if (this.slowTimer) { clearTimeout(this.slowTimer); this.slowTimer = null; }
      if (isCurrentAuthSession(s) && !this._consentDisposed) this.setData({ submitting: false, slowSubmitting: false });
    }
  },
  goLogin() { requireLogin({ redirectUrl: `/pages/assessment-detail/index?id=${encodeURIComponent(this.data.worksheetId)}`, message: "请先登录后再填写测评。" }); },
});
