const { createSafeHomeApi } = require("../../services/api");
const { beginServiceEntry, finishServiceConsent } = require("../../utils/serviceConsent");
const { requireLogin, captureAuthSession, isCurrentAuthSession } = require("../../utils/authGuard");
const { createResilientForm } = require("../../utils/resilientForm");
const { fetchScaleExplainer } = require("../../utils/companionGuides");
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
              wx.showToast({ title: "页面暂时未能打开，请稍后再试", icon: "none" });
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

function cleanDisplayText(value) {
  return String(value || "")
    .replace(/请按照原工作表内容填写。当前电子版保留原文标题和来源，完整题项将按原 PDF 逐页补录。/g, "当前页面是电子版简化记录，先保留最小填写项。你可以按当前问题填写，完整内容后续再补充。")
    .replace(/请按照原工作表内容填写。/g, "请按当前问题填写。")
    .replace(/请填写原表中的/g, "请填写")
    .replace(/请填写原表中/g, "请填写")
    .replace(/原工作表/g, "测评内容")
    .replace(/原表/g, "当前内容")
    .replace(/\.pdf/gi, "")
    .replace(/PDF/g, "内容");
}

function cleanDisplayTitle(value) {
  return cleanDisplayText(value).replace(/^工作表\d+(?:\.\d+)?[：:\s]*/, "");
}

function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function formatOption(option) {
  const value = String(option.value ?? option.score ?? "");
  const rawLabel = cleanDisplayText(option.label || value);
  const displayLabel = value ? rawLabel.replace(new RegExp(`^${escapeRegExp(value)}[\\.、\\s]*`), "") || rawLabel : rawLabel;
  return {
    ...option,
    value,
    displayLabel,
  };
}

function withAnswerState(worksheet) {
  const isStudentProfile = worksheet.id === "student_profile_v1" || worksheet.category === "学生画像";
  const isReference = !!worksheet.is_reference || worksheet.category === "示例参考";
  return {
    ...worksheet,
    display_title: isStudentProfile ? worksheet.display_title : cleanDisplayTitle(worksheet.display_title || worksheet.source_title),
    displaySourceText: isStudentProfile ? "支持性测评" : isReference ? "示例参考" : "电子版简化记录",
    instructions: cleanDisplayText(worksheet.instructions),
    sections: (worksheet.sections || []).map((section) => ({
      ...section,
      title: cleanDisplayTitle(section.title),
      content: cleanDisplayText(section.content),
    })),
    isStudentProfile,
    questions: (worksheet.questions || []).map((question) => ({
      ...question,
      prompt: cleanDisplayText(question.prompt),
      options: (question.options || []).map(formatOption),
      answerValue: "",
      answerScore: undefined,
    })),
  };
}

// 已答题数：竹节进度与“还有 N 题”共用。
function answeredCountOf(worksheet) {
  return ((worksheet && worksheet.questions) || []).filter((question) => String(question.answerValue || "").trim()).length;
}

Page({
  retryServiceEntry() { return this.onLoad(this._entryOptions || {}); },
  returnToPrivacyHome() { switchTabSafe("/pages/home/index"); },
  data: {
    serviceReady: false,
    worksheetId: "",
    worksheet: null,
    loading: true,
    submitting: false,
    errorMessage: "",
    needsLogin: false,
    saveStatus: "尚未填写",
    draftRestored: false,
    slowSubmitting: false,
    answeredCount: 0,
    remainingCount: 0,
    guideStrip: null,
  },

  onLoad(options = {}) { return beginServiceEntry(this, api, "assessment", options, "/pages/assessment-detail/index"); },
  loadAfterConsent(options) {
    const worksheetId = safeDecode((options && options.id) || "");
    if (!requireLogin({
      redirectUrl: `/pages/assessment-detail/index?id=${encodeURIComponent(worksheetId)}`,
      message: "请先登录后再填写测评。",
    })) {
      this.setData({ worksheetId, loading: false, needsLogin: true });
      return;
    }
    this.setData({ worksheetId });
    this.draftController = createResilientForm({
      storageKey: `safehome:resilientDraft:assessment:${worksheetId}`,
      fields: ["answers"],
      submissionPrefix: "assessment",
      hasContent: (values) => Array.isArray(values.answers) && values.answers.some((answer) => String(answer.value || "").trim()),
    });
    this.pendingDraft = this.draftController.restore();
    this.loadWorksheet(worksheetId);
  },

  onShow() {
    this._hidden = false;
    if (this._readSession && !isCurrentAuthSession(this._readSession)) {
      this.pendingDraft = null; this.draftController = null;
      this.setData({ worksheet: null, draftRestored: false, serviceReady: false, submitting: false, slowSubmitting: false });
      return this.onLoad(this._entryOptions || {});
    }
    if (this.data.loading && this.data.serviceReady && this.data.worksheetId) this.loadWorksheet(this.data.worksheetId);
  },

  onHide() {
    this._hidden = true;
    if (this.draftController && !this.data.submitting && this.data.worksheet) {
      this.setData(this.draftController.flush({ answers: this.buildAnswers() }));
    }
  },

  onUnload() {
    this._consentDisposed = true;
    if (this.slowTimer) {
      clearTimeout(this.slowTimer);
      this.slowTimer = null;
    }
    finishServiceConsent(this, false);
    if (this.draftController && !this.data.submitting && this.data.worksheet) {
      this.draftController.flush({ answers: this.buildAnswers() });
    }
  },

  loadDetail() {
    return this.loadWorksheet(this.data.worksheetId);
  },

  async loadWorksheet(worksheetId) {
    const effectiveId = typeof worksheetId === "string" && worksheetId ? worksheetId : this.data.worksheetId;
    const session = captureAuthSession();
    this._readSession = session;
    const requestId = this._worksheetRequestId = (this._worksheetRequestId || 0) + 1;
    const isCurrent = () => !this._hidden && !this._consentDisposed && requestId === this._worksheetRequestId && isCurrentAuthSession(session);
    if (!effectiveId) {
      this.setData({ loading: false, errorMessage: "缺少工作表 ID。" });
      return;
    }

    this.setData({ loading: true, errorMessage: "" });
    try {
      const [worksheet, guideStrip] = await Promise.all([
        api.getAssessment(effectiveId),
        fetchScaleExplainer(api, effectiveId, "pre").catch(() => null),
      ]);
      if (!isCurrent()) return;
      const hydrated = withAnswerState(worksheet);
      const restoredAnswers = this.pendingDraft && this.pendingDraft.values && this.pendingDraft.values.answers;
      if (Array.isArray(restoredAnswers)) {
        const answerMap = new Map(restoredAnswers.map((answer) => [answer.question_id, answer]));
        hydrated.questions = hydrated.questions.map((question) => {
          const answer = answerMap.get(question.id);
          return answer ? { ...question, answerValue: answer.value || "", answerScore: answer.score } : question;
        });
      }
      const answeredCount = answeredCountOf(hydrated);
      this.setData({
        worksheet: hydrated,
        guideStrip,
        answeredCount,
        remainingCount: hydrated.questions.length - answeredCount,
        loading: false,
        needsLogin: false,
        saveStatus: this.pendingDraft ? this.pendingDraft.saveStatus : "尚未填写",
        draftRestored: Boolean(this.pendingDraft),
      });
    } catch (error) {
      if (!isCurrent()) return;
      this.setData({
        loading: false,
        needsLogin: !!(error && (
          error.statusCode === 401
          || error.status === 401
          || error.code === "auth_required"
          || error.code === "unauthorized"
        )),
        errorMessage: error.message || "内容暂时没能读取，请检查网络后再试一次。",
      });
    }
  },

  onTextInput(event) {
    const index = Number(event.currentTarget.dataset.index);
    this.setData({ [`worksheet.questions[${index}].answerValue`]: event.detail.value, errorMessage: "" }, () => {
      this.refreshAnsweredCount();
      this.scheduleDraftSave();
    });
  },

  selectOption(event) {
    const index = Number(event.currentTarget.dataset.index);
    const value = String(event.currentTarget.dataset.value);
    const scoreText = event.currentTarget.dataset.score;
    const score = scoreText === undefined || scoreText === "" ? undefined : Number(scoreText);
    this.setData({
      [`worksheet.questions[${index}].answerValue`]: value,
      [`worksheet.questions[${index}].answerScore`]: Number.isNaN(score) ? undefined : score,
      errorMessage: "",
    }, () => {
      this.refreshAnsweredCount();
      this.scheduleDraftSave();
    });
  },

  refreshAnsweredCount() {
    const worksheet = this.data.worksheet;
    if (!worksheet) return;
    const answeredCount = answeredCountOf(worksheet);
    this.setData({ answeredCount, remainingCount: worksheet.questions.length - answeredCount });
  },

  scheduleDraftSave() {
    if (!this.draftController) return;
    this.setData({ saveStatus: "正在保存草稿…" });
    this.draftController.schedule({ answers: this.buildAnswers() }, (status) => this.setData(status));
  },

  buildAnswers() {
    const worksheet = this.data.worksheet || {};
    return (worksheet.questions || []).map((question) => {
      const payload = {
        question_id: question.id,
        prompt: question.prompt,
        value: question.answerValue || "",
      };
      if (question.answerScore !== undefined) {
        payload.score = question.answerScore;
      }
      return payload;
    });
  },

  validateAnswers(answers) {
    const worksheet = this.data.worksheet || {};
    const missing = (worksheet.questions || []).filter((question) => {
      if (!question.required) return false;
      const answer = answers.find((item) => item.question_id === question.id);
      return !answer || !String(answer.value || "").trim();
    });
    return missing;
  },

  getAnswerValue(answers, questionId) {
    const answer = answers.find((item) => item.question_id === questionId);
    return answer ? answer.value : "";
  },

  getAnswerScore(answers, questionId) {
    const answer = answers.find((item) => item.question_id === questionId);
    if (!answer) return undefined;
    if (answer.score !== undefined) return Number(answer.score);
    const parsed = Number(answer.value);
    return Number.isNaN(parsed) ? undefined : parsed;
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
    const session = captureAuthSession();
    if (!isCurrentAuthSession(this._readSession) || this._hidden || this._consentDisposed) return;
    const isCurrent = () => !this._hidden && !this._consentDisposed && isCurrentAuthSession(session);
    const worksheet = this.data.worksheet;
    if (!worksheet || this.data.submitting) return;

    const answers = this.buildAnswers();
    const missing = this.validateAnswers(answers);
    if (missing.length) {
      this.setData({ errorMessage: "还有必填内容没有填写，请先补充后再保存。" });
      return;
    }

    if (this.draftController) this.setData(this.draftController.flush({ answers }));
    this.setData({ submitting: true, slowSubmitting: false, errorMessage: "" });
    if (this.slowTimer) clearTimeout(this.slowTimer);
    this.slowTimer = setTimeout(() => {
      this.slowTimer = null;
      if (isCurrent()) this.setData({ slowSubmitting: true });
    }, 8000);
    try {
      const result = worksheet.isStudentProfile
        ? await api.createProfile(this.buildProfilePayload(answers))
        : await api.createAssessmentResult({
            worksheet_id: worksheet.id,
            answers,
            client_submission_id: this.draftController ? this.draftController.getSubmissionId() : undefined,
          });
      if (result && result.risk_assessment) {
        safetyState.applyRiskAssessment(result.risk_assessment);
      } else if (result && (result.risk_level === "high" || result.risk_tier === "high")) {
        safetyState.applyRiskAssessment({ risk_tier: "high" });
      }
      if (!isCurrent()) return;
      const resultId = worksheet.isStudentProfile ? result.assessment_result_id : result.id;
      if (!resultId) {
        throw new Error("后端未返回结果 ID，请稍后重试。");
      }
      if (this.draftController) this.draftController.clear();
      wx.showToast({ title: "已保存", icon: "success" });
      navigateSafe(
        `/pages/assessment-result/index?id=${encodeURIComponent(resultId)}&worksheet_id=${encodeURIComponent(worksheet.id)}`,
        { fallbackRedirect: true },
      );
    } catch (error) {
      if (!isCurrent()) return;
      const needsLogin = error && (
        error.statusCode === 401
        || error.status === 401
        || error.code === "auth_required"
        || error.code === "unauthorized"
      );
      this.setData({
        needsLogin,
        errorMessage: error.message || "保存暂时没能完成，请检查网络后再试一次。你填写的内容还在。",
      });
    } finally {
      if (this.slowTimer) {
        clearTimeout(this.slowTimer);
        this.slowTimer = null;
      }
      if (isCurrentAuthSession(session) && !this._consentDisposed) this.setData({ submitting: false, slowSubmitting: false });
    }
  },

  goLogin() {
    requireLogin({
      redirectUrl: `/pages/assessment-detail/index?id=${encodeURIComponent(this.data.worksheetId)}`,
      message: "请先登录后再填写测评。",
    });
  },
});
