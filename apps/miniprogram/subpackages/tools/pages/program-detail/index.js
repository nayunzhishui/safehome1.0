const { captureAuthSession, getAuthUser, isLoggedIn, isCurrentAuthSession } = require("../../../../utils/authGuard");
const { createSafeHomeApi } = require("../../../../services/api");
const { beginServiceEntry, finishServiceConsent } = require("../../../../utils/serviceConsent");
const safetyState = require("../../../../utils/safetyState");
const { getUiTheme, getUiThemeClass, THEME_MINIMAL } = require("../../../../utils/uiTheme");
const {
  getExplainerRoute,
  evaluateWritingAndBuildFeedback,
  buildLocalSafetyGuidance,
  stripInternalCodes,
} = require("../../../../utils/companionGuides");

const PROGRAM_EXPLAINER_MAP = {
  self_compassion_exam_anxiety: "T-03",
  academic_pressure_sleep_health: "SA-20",
};

const api = createSafeHomeApi();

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

function readStorageSafe(key, fallback = "") {
  try {
    const value = wx.getStorageSync(key);
    return value === undefined || value === null || value === "" ? fallback : value;
  } catch (error) {
    return fallback;
  }
}

function writeStorageSafe(key, value) {
  try {
    wx.setStorageSync(key, value);
  } catch (error) {}
}

function removeStorageSafe(key) {
  try {
    wx.removeStorageSync(key);
  } catch (error) {}
}

const RESEARCH_ROLES = ["researcher", "supervisor", "admin"];
const HELP_RESOURCES_URL = "/pages/emergency-resources/index";
const EMERGENCY_GUIDE_URL = "/pages/emergency-guide/index";
const PROGRAM_LIST_URL = "/subpackages/tools/pages/program-list/index";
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
const PARTICIPATION_OPTIONS = [
  { value: "completed", label: "完成了这一节" },
  { value: "skipped", label: "这一节先跳过" },
  { value: "paused", label: "先暂停这个项目" },
];
const PARTICIPATION_TEXT = { completed: "已完成", skipped: "已跳过", paused: "已暂停", withdrawn: "已退出" };
const SUBMITTED_TEXT = {
  completed: "已提交。它只用于本工具内复盘、训练建议和必要的人工补充反馈。",
  skipped: "已记录：这一节先跳过。想回来写的时候随时可以。",
  paused: "已记录暂停。休息好了再回来；需要时可以查看求助资源。",
};
const REVIEW_TEXT = {
  pilot_approved: "研究、心理、伦理三方已批准",
  production_approved: "当前专题仍在审核筹备中，完成后开放",
  pilot_draft: "草案，待研究、心理、伦理审核",
};

function draftKey(programId, sessionNo, ownerId) {
  return `safehome:programDraft:${programId}:${sessionNo}:user:${encodeURIComponent(ownerId)}`;
}

function markActiveSessions(sessions, selectedSession, completedNos = []) {
  const selectedNo = selectedSession ? Number(selectedSession.session_no) : null;
  return (sessions || []).map((session) => ({
    ...session,
    isActive: Number(session.session_no) === selectedNo,
    isDone: completedNos.includes(Number(session.session_no)),
  }));
}

function completedSessionNos(entries) {
  return [...new Set((entries || [])
    .filter((item) => (item.participation_status || "completed") === "completed")
    .map((item) => Number(item.session_no)))];
}

function distressNoticeText(before, after) {
  if (after >= 8) return "现在的不适程度比较高。可以先停在这里，不用继续写；如果需要，请联系身边可信任的人，或查看求助资源。";
  if (after >= 7) return "写完后仍有些紧绷。请放慢呼吸，随时可以暂停并查看求助资源。";
  if (after - before >= 3) return "写完后比开始时更难受了。可以先停一停，做点让自己放松的事；如果需要，请联系身边可信任的人，或查看求助资源。";
  return "";
}

function minutesText(sessions) {
  const minutes = (sessions || []).map((session) => Number(session.duration_minutes)).filter((value) => value > 0);
  if (!minutes.length) return "";
  const low = Math.min(...minutes);
  const high = Math.max(...minutes);
  return low === high ? `${low}` : `${low}–${high}`;
}

function shortDateText(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(value || ""));
  if (!match) return String(value || "").slice(0, 10);
  return `${Number(match[2])}月${Number(match[3])}日`;
}

function formatProgram(program) {
  const measurementPlan = program.measurement_plan || null;
  const sessions = program.sessions || [];
  const minutes = minutesText(sessions);
  return {
    ...program,
    previewLabel: program.showcase_open ? "临时展示开放" : program.review_status === "pilot_approved" ? "已开放" : program.review_status === "production_approved" ? "已开放" : "筹备预览，尚未正式开放",
    sessionCountText: sessions.length ? `共 ${sessions.length} 节${minutes ? `，每节约 ${minutes} 分钟` : ""}` : "",
    reviewText: REVIEW_TEXT[program.review_status] || program.review_status || "",
    evidence: (program.evidence_basis || []).filter((item) => item && item.finding),
    constructText: (program.target_constructs || []).join("、"),
    doseText: program.minimum_dose
      ? `计划 ${program.minimum_dose.planned_sessions} 节，至少完成 ${program.minimum_dose.minimum_completed_sessions} 节；建议间隔 ${program.minimum_dose.session_interval_days}`
      : "",
    measurementPlan: measurementPlan
      ? {
          ...measurementPlan,
          statusLabel: measurementPlan.status === "pilot_approved" ? "节奏已确认" : "筹备确认中",
          outcomeText: (measurementPlan.primary_outcomes || []).join("、"),
        }
      : null,
  };
}

Page({
  isDraftOwner() { return !!this._draftOwner && String((readStorageSafe("auth_user", null) || {}).id || "") === this._draftOwner; },
  onUnload() {
    this._consentDisposed = true;
    this._disposed = true;
    this._submitReqId = (this._submitReqId || 0) + 1;
    if (this._draftTimer) {
      clearTimeout(this._draftTimer);
      this._draftTimer = null;
    }
    this.flushDraftSilently();
    finishServiceConsent(this, false);
  },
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
    programId: "",
    programGuide: null,
    requestedSessionNo: null,
    previewMode: false,
    program: null,
    sessions: [],
    selectedSession: null,
    prefaceOpen: true,
    researchCardOpen: false,
    notesOpen: false,
    evidenceOpen: false,
    stepCheckedMap: {},
    draftText: "",
    draftSaveText: "草稿将自动保存在本机，点击正式提交后才会上传",
    reflectionAnswers: {},
    submittedEntries: [],
    completedNos: [],
    progressText: "",
    showResearchInfo: false,
    participationOptions: PARTICIPATION_OPTIONS,
    participationStatus: "completed",
    statusNote: "",
    analysisConsent: false,
    distressBefore: 5,
    distressAfter: 5,
    distressNotice: "",
    adverseResponse: false,
    submitting: false,
    successMessage: "",
    safetyMessage: "",
    loading: true,
    errorMessage: "",
    draftFocus: false,
    instantFeedbackMode: "",
    crisisGuidance: {},
    qualityCheck: {},
    instantFeedback: {},
    feedbackBoundaryNote: DEFAULT_FEEDBACK_BOUNDARY,
    feedbackPrimaryLabel: "返回专项陪伴大厅",
    feedbackSecondaryLabel: "",
    nextSessionNo: null,
  },

  onLoad(query = {}) {
    this._disposed = false;
    this.syncUiTheme();
    this._entryOptions = query;
    this._userToggledPreface = false;
    if (query.preview === "1") { this.setData({ serviceReady: true, needsLogin: false }); return this.loadAfterConsent(query); }
    if (!isLoggedIn()) {
      this.setData({ needsLogin: true, serviceReady: false, loading: false });
    } else {
      this.setData({ needsLogin: false });
    }
    return beginServiceEntry(this, api, "program", query, "/subpackages/tools/pages/program-detail/index");
  },
  onShow() {
    this._hidden = false;
    this.syncUiTheme();
    if (!this.data.previewMode && !isLoggedIn()) {
      this.setData({ needsLogin: true, serviceReady: false, loading: false });
      return;
    }
    if (this.data.needsLogin && isLoggedIn()) {
      this.setData({ needsLogin: false });
      return this.onLoad(this._entryOptions || {});
    }
    if (this._readSession && !isCurrentAuthSession(this._readSession)) {
      this.setData({
        submittedEntries: [], completedNos: [], progressText: "", draftText: "", reflectionAnswers: {},
        stepCheckedMap: {}, participationStatus: "completed", statusNote: "", analysisConsent: false,
        distressBefore: 5, distressAfter: 5, distressNotice: "", adverseResponse: false,
        successMessage: "", safetyMessage: "", serviceReady: false, submitting: false,
        instantFeedbackMode: "", crisisGuidance: {}, qualityCheck: {}, instantFeedback: {}, nextSessionNo: null,
      });
      return this.onLoad(this._entryOptions || {});
    }
    if (this.data.loading && this.data.programId) this.loadProgram(this.data.programId);
  },
  onHide() {
    this._hidden = true;
    this.flushDraftSilently();
  },

  syncUiTheme() {
    const uiThemeClass = getUiThemeClass();
    const isMinimalTheme = getUiTheme() === THEME_MINIMAL;
    if (this.data.uiThemeClass !== uiThemeClass || this.data.isMinimalTheme !== isMinimalTheme) {
      this.setData({ uiThemeClass, isMinimalTheme });
    }
  },

  loadAfterConsent(query) {
    this._draftOwner = String((readStorageSafe("auth_user", null) || {}).id || "");
    const programId = safeDecode((query && query.id) || "");
    const previewMode = query.preview === "1";
    const requestedSessionNo = query.session ? Number(query.session) : null;
    const showResearchInfo = previewMode || RESEARCH_ROLES.includes(String((getAuthUser() || {}).role || ""));
    const explainerId = PROGRAM_EXPLAINER_MAP[programId] || "";
    const programGuide = explainerId ? getExplainerRoute(explainerId) : null;
    this.setData({ programId, programGuide, previewMode, requestedSessionNo, showResearchInfo });
    this.loadProgram(programId);
  },

  loadProgram(programId) {
    const session = captureAuthSession();
    this._readSession = session;
    const requestId = this._programRequestId = (this._programRequestId || 0) + 1;
    const isCurrent = () => !this._hidden && !this._consentDisposed && requestId === this._programRequestId && isCurrentAuthSession(session);
    if (!programId) {
      this.setData({ loading: false, errorMessage: "缺少项目 ID，请返回后重新打开。" });
      return;
    }
    this.setData({ loading: true, errorMessage: "" });
    api
      .getProgram(programId, this.data.previewMode ? { include_drafts: true } : {})
      .then((data) => {
        if (!isCurrent()) return;
        const program = formatProgram(data.program);
        const rawSessions = program.sessions || [];
        const selectedSession = rawSessions.find(
          (item) => Number(item.session_no) === Number(this.data.requestedSessionNo),
        ) || rawSessions[0] || null;
        const sessions = markActiveSessions(rawSessions, selectedSession, this.data.completedNos);
        const shouldFoldPreface = Boolean(
          (selectedSession && Number(selectedSession.session_no) >= 2)
          || this.data.completedNos.length > 0
          || this.data.previewMode,
        );
        this.setData(
          {
            program,
            sessions,
            selectedSession,
            prefaceOpen: this._userToggledPreface ? this.data.prefaceOpen : !shouldFoldPreface,
            stepCheckedMap: {},
            loading: false,
          },
          () => {
            this.loadDraft();
            if (!this.data.previewMode) this.loadSubmittedEntries();
          },
        );
      })
      .catch((error) => {
        if (!isCurrent()) return;
        this.setData({
          loading: false,
          errorMessage: error.message || "项目内容暂时没能读取，请检查网络后再试一次。",
        });
        wx.showToast({ title: error.message || "读取失败", icon: "none" });
      });
  },

  retryLoad() {
    this.loadProgram(this.data.programId);
  },

  togglePreface() {
    vibrateLight();
    this._userToggledPreface = true;
    this.setData({ prefaceOpen: !this.data.prefaceOpen });
  },

  toggleResearchCard() {
    vibrateLight();
    this.setData({ researchCardOpen: !this.data.researchCardOpen });
  },

  toggleNotes() {
    vibrateLight();
    this.setData({ notesOpen: !this.data.notesOpen });
  },

  toggleEvidence() {
    vibrateLight();
    this.setData({ evidenceOpen: !this.data.evidenceOpen });
  },

  toggleStepCheck(event) {
    const idx = Number(event.currentTarget.dataset.index);
    if (!Number.isFinite(idx)) return;
    vibrateLight();
    const current = Boolean(this.data.stepCheckedMap && this.data.stepCheckedMap[idx]);
    this.setData({ [`stepCheckedMap.${idx}`]: !current });
  },

  selectSession(event) {
    const sessionNo = Number(event.currentTarget.dataset.sessionNo);
    const selectedSession = (this.data.sessions || []).find((item) => Number(item.session_no) === sessionNo);
    if (!selectedSession) return;
    vibrateLight();
    this.flushDraftSilently();
    this._submitReqId = (this._submitReqId || 0) + 1;
    const shouldFoldPreface = Number(selectedSession.session_no) >= 2 || this.data.completedNos.length > 0;
    this.setData({
      selectedSession,
      sessions: markActiveSessions(this.data.sessions, selectedSession, this.data.completedNos),
      prefaceOpen: this._userToggledPreface ? this.data.prefaceOpen : !shouldFoldPreface,
      stepCheckedMap: {},
      draftText: "",
      draftFocus: false,
      reflectionAnswers: {},
      participationStatus: "completed",
      statusNote: "",
      successMessage: "",
      safetyMessage: "",
      errorMessage: "",
      instantFeedbackMode: "",
      crisisGuidance: {},
      qualityCheck: {},
      instantFeedback: {},
      nextSessionNo: null,
    }, () => this.loadDraft());
  },

  openHelpResources() {
    navigateSafe(HELP_RESOURCES_URL, {
      fallbackRedirect: true,
      fallbackToast: "请直接联系身边可信赖的人或拨打官方热线",
    });
  },

  openEmergencyGuide() {
    navigateSafe(EMERGENCY_GUIDE_URL, {
      fallbackRedirect: true,
      fallbackToast: "请直接拨打 12356 / 120 / 110 / 12338",
    });
  },

  openProgramHall() {
    const pages = typeof getCurrentPages === "function" ? getCurrentPages() : [];
    const targetRoute = PROGRAM_LIST_URL.replace(/^\//, "");
    for (let idx = pages.length - 2; idx >= 0; idx -= 1) {
      if (pages[idx] && pages[idx].route === targetRoute && typeof wx.navigateBack === "function") {
        wx.navigateBack({ delta: pages.length - 1 - idx });
        return;
      }
    }
    navigateSafe(PROGRAM_LIST_URL, { fallbackRedirect: true });
  },

  loadDraft() {
    if (this.data.previewMode || !this.isDraftOwner()) return;
    const session = this.data.selectedSession;
    if (!this.data.programId || !session) return;
    const stored = readStorageSafe(draftKey(this.data.programId, session.session_no, this._draftOwner), "");
    if (stored && typeof stored === "object") {
      const hasAny = Boolean(String(stored.draftText || "").trim() || Object.values(stored.reflectionAnswers || {}).some((v) => String(v || "").trim()));
      this.setData({
        draftText: stored.draftText || "",
        reflectionAnswers: stored.reflectionAnswers || {},
        draftSaveText: hasAny ? "已恢复本机草稿，输入时会自动保存" : "草稿将自动保存在本机，点击正式提交后才会上传",
      });
      return;
    }
    this.setData({
      draftText: stored || "",
      reflectionAnswers: {},
      draftSaveText: stored ? "已恢复本机草稿，输入时会自动保存" : "草稿将自动保存在本机，点击正式提交后才会上传",
    });
  },

  flushDraftSilently() {
    if (this.data.previewMode || !this.isDraftOwner()) return;
    const session = this.data.selectedSession;
    if (!this.data.programId || !session) return;
    const hasContent = Boolean(
      String(this.data.draftText || "").trim()
      || Object.values(this.data.reflectionAnswers || {}).some((v) => String(v || "").trim()),
    );
    if (!hasContent) return;
    writeStorageSafe(draftKey(this.data.programId, session.session_no, this._draftOwner), {
      draftText: this.data.draftText || "",
      reflectionAnswers: this.data.reflectionAnswers || {},
    });
  },

  scheduleDraftAutoSave() {
    if (this.data.previewMode || !this.isDraftOwner()) return;
    if (this._draftTimer) clearTimeout(this._draftTimer);
    this.setData({ draftSaveText: "草稿自动暂存中..." });
    this._draftTimer = setTimeout(() => {
      this._draftTimer = null;
      if (this._consentDisposed) return;
      this.flushDraftSilently();
      this.setData({ draftSaveText: "已自动保存在本机（仅你可见）" });
    }, 500);
  },

  onDraftInput(event) {
    const patch = { draftText: event.detail.value, successMessage: "", errorMessage: "" };
    if (this.data.instantFeedbackMode) patch.instantFeedbackMode = "";
    this.setData(patch, () => {
      this.scheduleDraftAutoSave();
    });
  },

  onDraftBlur() {
    if (this.data.draftFocus) this.setData({ draftFocus: false });
  },

  onReflectionInput(event) {
    const index = Number(event.currentTarget.dataset.index);
    const patch = {
      [`reflectionAnswers.${index}`]: event.detail.value,
      successMessage: "",
      errorMessage: "",
    };
    if (this.data.instantFeedbackMode) patch.instantFeedbackMode = "";
    this.setData(patch, () => {
      this.scheduleDraftAutoSave();
    });
  },

  onQualityRefine() {
    this.setData({ instantFeedbackMode: "", draftFocus: true });
  },

  onQualitySubmitAnyway() {
    return this.submitEntry(true);
  },

  onFeedbackPrimaryAction() {
    const nextNo = this.data.nextSessionNo;
    if (nextNo) {
      this.selectSession({ currentTarget: { dataset: { sessionNo: nextNo } } });
      if (typeof wx !== "undefined" && typeof wx.pageScrollTo === "function") {
        wx.pageScrollTo({ scrollTop: 0, duration: 240 });
      }
      return;
    }
    this.openProgramHall();
  },

  onFeedbackSecondaryAction() {
    this.openProgramHall();
  },

  onAnalysisConsentChange(event) {
    this.setData({ analysisConsent: !!event.detail.value.length });
  },

  onParticipationChange(event) {
    const patch = { participationStatus: event.detail.value || "completed", successMessage: "", errorMessage: "" };
    if (this.data.instantFeedbackMode === "quality") patch.instantFeedbackMode = "";
    this.setData(patch);
  },

  pickParticipation(event) {
    vibrateLight();
    this.onParticipationChange({ detail: { value: event.currentTarget.dataset.value } });
  },

  onStatusNoteInput(event) {
    const patch = { statusNote: event.detail.value };
    if (this.data.instantFeedbackMode === "quality") patch.instantFeedbackMode = "";
    this.setData(patch);
  },

  onDistressBeforeChange(event) {
    const distressBefore = Number(event.detail.value);
    this.setData({ distressBefore, distressNotice: distressNoticeText(distressBefore, this.data.distressAfter) });
  },

  onDistressAfterChange(event) {
    const distressAfter = Number(event.detail.value);
    this.setData({ distressAfter, distressNotice: distressNoticeText(this.data.distressBefore, distressAfter) });
  },

  onAdverseSwitchChange(event) {
    vibrateLight();
    this.setData({ adverseResponse: Boolean(event && event.detail && event.detail.value) });
  },

  onAdverseResponseChange(event) {
    this.setData({ adverseResponse: !!event.detail.value.length });
  },

  flipAdverseResponse() {
    vibrateLight();
    this.setData({ adverseResponse: !this.data.adverseResponse });
  },

  flipAnalysisConsent() {
    vibrateLight();
    this.setData({ analysisConsent: !this.data.analysisConsent });
  },

  saveDraft() {
    if (this.data.previewMode || !this.isDraftOwner()) return;
    this.flushDraftSilently();
    this.setData({ draftSaveText: "已保存在本机（仅你可见）" });
    wx.showToast({ title: "已保存在本机", icon: "success" });
  },

  async loadSubmittedEntries() {
    const session = captureAuthSession();
    this._readSession = session;
    const requestId = this._entriesRequestId = (this._entriesRequestId || 0) + 1;
    const isCurrent = () => !this._hidden && !this._consentDisposed && requestId === this._entriesRequestId && isCurrentAuthSession(session);
    try {
      const payload = await api.listProgramEntries(this.data.programId);
      if (!isCurrent()) return;
      const items = payload.items || [];
      const completedNos = completedSessionNos(items);
      const total = (this.data.sessions || []).length;
      const shouldFoldPreface = Boolean(
        items.length > 0
        || completedNos.length > 0
        || (this.data.selectedSession && Number(this.data.selectedSession.session_no) >= 2),
      );
      this.setData({
        submittedEntries: items.map((item) => ({
          ...item,
          createdAtText: shortDateText(item.created_at),
          sessionText: `第 ${item.session_no} 节`,
          statusText: PARTICIPATION_TEXT[item.participation_status] || "已提交",
        })),
        completedNos,
        prefaceOpen: this._userToggledPreface ? this.data.prefaceOpen : !shouldFoldPreface,
        sessions: markActiveSessions(this.data.sessions, this.data.selectedSession, completedNos),
        progressText: completedNos.length && total ? `已完成 ${completedNos.length} / ${total} 节` : "",
      });
    } catch (error) {
      if (!isCurrent()) return;
      if (error.code !== "auth_required") console.warn("[program entries]", (error && error.code) || "load_failed");
    }
  },

  async evaluateProgramWriting(text, { scene, programId, sessionNo, intensity }) {
    const local = evaluateWritingAndBuildFeedback({
      kind: "program_detail",
      text,
      scene,
      intensity,
    });
    if (local && local.crisisIntercept) {
      if (safetyState && typeof safetyState.applyRiskAssessment === "function") {
        safetyState.applyRiskAssessment(local.risk_assessment || { risk_tier: "high", risk_level: "high" });
      }
      return local;
    }
    if (!text || !api || typeof api.evaluateWritingFeedback !== "function") {
      return local;
    }
    try {
      const clippedText = text.length > 1700 ? text.slice(0, 1700) : text;
      const remote = await api.evaluateWritingFeedback({
        text: clippedText,
        scene,
        source: "program_detail",
        mood_score: intensity != null && intensity !== "" ? Number(intensity) : undefined,
        context: {
          program_id: programId,
          session_no: sessionNo,
        },
      });
      return mergeWritingFeedback(local, remote);
    } catch (_error) {
      return local;
    }
  },

  findNextSessionNo(currentSessionNo) {
    const list = this.data.sessions || [];
    const idx = list.findIndex((item) => Number(item.session_no) === Number(currentSessionNo));
    if (idx >= 0 && idx < list.length - 1) {
      return Number(list[idx + 1].session_no);
    }
    return null;
  },

  async submitEntry(skipQualityArg = false) {
    const forceSubmit = skipQualityArg === true;
    if (this.data.previewMode || this.data.submitting || this._hidden || this._consentDisposed || this._disposed || !this.isDraftOwner() || !isCurrentAuthSession(this._readSession)) return;
    const authSession = captureAuthSession();
    const reqId = this._submitReqId = (this._submitReqId || 0) + 1;
    const isCurrent = () => !this._hidden && !this._consentDisposed && !this._disposed && reqId === this._submitReqId && this.isDraftOwner() && isCurrentAuthSession(authSession);
    const session = this.data.selectedSession;
    if (!this.data.programId || !session) {
      this.setData({ errorMessage: "缺少项目信息，请返回重新打开。" });
      return;
    }
    const draftText = (this.data.draftText || "").trim();
    const reflectionAnswers = (session.reflection_questions || []).map((question, index) => ({
      question,
      answer: String((this.data.reflectionAnswers || {})[index] || "").trim(),
    }));
    const answeredReflections = reflectionAnswers.filter((item) => item.answer);
    const participationStatus = this.data.participationStatus || "completed";
    const statusNote = String(this.data.statusNote || "").trim();
    if (participationStatus === "completed" && !draftText && !answeredReflections.length) {
      this.setData({ errorMessage: "请先填写书写内容或至少一个反思问题；不想写的话，可以选择“这一节先跳过”。" });
      return;
    }
    const combinedText = [draftText, ...answeredReflections.map((item) => item.answer), statusNote]
      .filter(Boolean)
      .join("\n");
    const programTitle = (this.data.program && this.data.program.title) || "自我关怀书写";

    this.setData({ submitting: true, successMessage: "", safetyMessage: "", errorMessage: "", draftFocus: false });
    try {
      let review = null;
      if (combinedText) {
        review = await this.evaluateProgramWriting(combinedText, {
          scene: programTitle,
          programId: this.data.programId,
          sessionNo: session.session_no,
          intensity: this.data.distressAfter,
        });
        if (!isCurrent()) return;
        if (review.crisisIntercept && review.safetyGuidance) {
          safetyState.applyRiskAssessment(review.risk_assessment || { risk_tier: "high" });
          this.setData({
            instantFeedbackMode: "crisis",
            crisisGuidance: review.safetyGuidance,
            qualityCheck: {},
            instantFeedback: {},
            feedbackBoundaryNote: review.boundaryNote || DEFAULT_FEEDBACK_BOUNDARY,
            nextSessionNo: null,
          });
          return;
        }
        if (!forceSubmit && participationStatus === "completed" && review.qualityCheck && review.qualityCheck.needsDetail) {
          this.setData({
            instantFeedbackMode: "quality",
            qualityCheck: review.qualityCheck,
            instantFeedback: {},
          });
          return;
        }
      }

      const result = await api.createProgramEntry(this.data.programId, {
        session_no: session.session_no,
        answers: {
          writing_prompt: session.writing_prompt || "",
          draft_text: draftText,
          reflection_answers: reflectionAnswers,
          participation_note: statusNote,
        },
        reflection: draftText || answeredReflections.map((item) => `${item.question}：${item.answer}`).join("\n") || statusNote,
        analysis_consent: this.data.analysisConsent,
        participation_status: participationStatus,
        recommendation_source: "user_choice",
        distress_before: this.data.distressBefore,
        distress_after: this.data.distressAfter,
        adverse_response: this.data.adverseResponse,
        boundary_notice: this.data.program ? this.data.program.boundary_notice : "",
      });
      const resultHighRisk = Boolean(
        result && (
          result.risk_level === "high"
          || (result.risk_assessment && (result.risk_assessment.risk_tier === "high" || result.risk_assessment.risk_level === "high"))
        ),
      );
      if (result && result.risk_assessment) {
        safetyState.applyRiskAssessment(result.risk_assessment);
      } else if (result && (result.risk_level === "high" || result.requires_review)) {
        safetyState.applyRiskAssessment({
          risk_tier: result.risk_level === "high" ? "high" : "medium",
          needs_confirmation: Boolean(result.requires_review),
        });
      } else if (review && review.risk_assessment) {
        safetyState.applyRiskAssessment(review.risk_assessment);
      }
      if (!isCurrent()) return;
      if (this.isDraftOwner()) removeStorageSafe(draftKey(this.data.programId, session.session_no, this._draftOwner));

      if (resultHighRisk) {
        this.setData({
          draftText: "",
          draftSaveText: "已提交，本机草稿已清除",
          reflectionAnswers: {},
          participationStatus: "completed",
          statusNote: "",
          safetyMessage: result && result.risk_safe_response ? result.risk_safe_response : "",
          instantFeedbackMode: "crisis",
          crisisGuidance: buildLocalSafetyGuidance({ message: (result && result.risk_safe_response) || "" }, result && result.risk_assessment),
          qualityCheck: {},
          instantFeedback: {},
          nextSessionNo: null,
        });
        await this.loadSubmittedEntries();
        return;
      }

      const nextNo = participationStatus === "completed" ? this.findNextSessionNo(session.session_no) : null;
      const hasFeedback = Boolean(review && review.feedback);
      this.setData({
        draftText: "",
        draftSaveText: "已提交，本机草稿已清除",
        reflectionAnswers: {},
        participationStatus: "completed",
        statusNote: "",
        successMessage: SUBMITTED_TEXT[participationStatus] || SUBMITTED_TEXT.completed,
        safetyMessage: result && result.requires_review ? result.risk_safe_response || "" : "",
        instantFeedbackMode: hasFeedback ? "feedback" : "",
        instantFeedback: hasFeedback ? review.feedback : {},
        qualityCheck: {},
        crisisGuidance: {},
        feedbackBoundaryNote: (review && review.boundaryNote) || DEFAULT_FEEDBACK_BOUNDARY,
        nextSessionNo: nextNo,
        feedbackPrimaryLabel: nextNo ? "进入下一节" : "返回专项陪伴大厅",
        feedbackSecondaryLabel: nextNo ? "返回专项陪伴大厅" : "",
      });
      await this.loadSubmittedEntries();
    } catch (error) {
      if (!isCurrent()) return;
      this.setData({
        errorMessage: error.message || "暂时没能提交，请登录后再试一次。",
      });
    } finally {
      if (isCurrentAuthSession(authSession) && !this._consentDisposed && !this._disposed && reqId === this._submitReqId) {
        this.setData({ submitting: false });
      }
    }
  },
});
