// Author: Antigravity | Date: 2026-12-07 | Tool created by Antigravity
const { createTaApi } = require("../../services/taApi");
const { isLoggedIn, requireLogin } = require("../../../../utils/authGuard");
const { FLOW_STEPS, STEP_TITLES, entryUrl, formatDay, statusText, stepUrl } = require("../../utils/supportiveReview");
const { getPageGuide, evaluateWritingAndBuildFeedback } = require("../../../../utils/companionGuides");
const { getUiThemeClass, subscribeUiTheme } = require("../../../../utils/uiTheme");

const api = createTaApi();

function submissionKey(prefix) {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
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

const WORKFLOW_LABELS = {
  submitted: "已提交",
  pending_human_review: "等待真人复核",
  needs_more_info: "待补充一点资料",
  feedback_ready: "正在整理反馈",
  feedback_draft: "反馈整理中",
  professional_review: "等待专业核对",
  participant_check: "有一封反馈等你核对",
  revision_requested: "正在按你的意见修订",
  action_selected: "已选好下一小步",
  followup: "正在小步回看",
  safety_path: "已转入安全支持",
  not_applicable: "本轮暂不适用",
  archived: "已归档保存",
  withdrawn: "已撤回",
};

function shortStatus(item) {
  if (item.status === "completed") return "已完成";
  if (item.status === "followup_due") return "该回看了";
  if (item.next_step === "followup" || item.next_step === "done") return "小实验中";
  return "进行中";
}

function kickerText(item) {
  if (item.status === "followup_due") return `该回看了：${STEP_TITLES.followup}`;
  const index = FLOW_STEPS.indexOf(item.next_step);
  if (index < 0) return statusText(item);
  return `进行中，第 ${index + 1} 步：${STEP_TITLES[item.next_step]}`;
}

Page({
  data: {
    activeMode: "self", // self | human
    loading: true,
    needsLogin: false,
    saving: false,
    reviews: [],
    reviewsLoading: true,
    activeReview: null,
    selfPrimaryLabel: "开始自助整理",
    humanReviewOpen: false,
    policyOpen: false,
    newQuestionOpen: false,
    cases: [],
    activeCase: null,
    question: "",
    shareQuestion: true,
    shareRecentRecord: false,
    actionText: "",
    notice: "",
    errorMessage: "",
    evidenceItems: [],
    evidenceSummary: null,
    productionContract: null,
    adultLaunchScope: null,
    childPolicy: null,
    multiPartyPolicy: null,
    methodCatalog: null,
    launchScreening: null,
    guideStrip: getPageGuide("ta_hub"),
    instantFeedbackMode: "",
    crisisGuidance: {},
    qualityCheck: {},
    instantFeedback: {},
    uiThemeClass: getUiThemeClass(),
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
    this.syncUiTheme();
    if (options.tab === "human" || options.mode === "human") {
      this.setData({ activeMode: "human" });
    }
  },

  onShow() {
    this.syncUiTheme();
    if (!isLoggedIn()) {
      this.setData({
        needsLogin: true,
        loading: false,
        reviewsLoading: false,
        reviews: [],
        activeReview: null,
        selfPrimaryLabel: "开始自助整理",
        cases: [],
        activeCase: null,
        evidenceItems: [],
        evidenceSummary: null,
        launchScreening: null,
        errorMessage: "",
      });
      return;
    }
    this.setData({ needsLogin: false });
    this.loadReviews();
    this.loadCases();
  },

  goLogin() {
    const tab = this.data.activeMode === "human" ? "?tab=human" : "";
    requireLogin({
      redirectUrl: `/subpackages/ta/pages/therapeutic-assessment/index${tab}`,
      message: "请先登录后再查看支持性评估记录。",
    });
  },

  onUnload() {
    if (typeof this._unsubscribeUiTheme === "function") {
      this._unsubscribeUiTheme();
      this._unsubscribeUiTheme = null;
    }
  },

  switchMode(event) {
    const mode = event.currentTarget.dataset.mode === "human" ? "human" : "self";
    if (mode === this.data.activeMode) return;
    vibrateLight();
    this.setData({ activeMode: mode, notice: "", errorMessage: "" });
  },

  async loadReviews() {
    this.setData({ reviewsLoading: true });
    try {
      const result = await api.listSupportiveReviews();
      const reviews = (result.items || []).map((item) => {
        const day = formatDay(item.updated_on);
        const brief = shortStatus(item);
        return {
          ...item,
          statusText: statusText(item),
          shortStatus: brief,
          kickerText: kickerText(item),
          dayText: day,
          rowSubtitle: day ? `${brief}（${day}）` : brief,
        };
      });
      const due = reviews.find((item) => item.status === "followup_due");
      const active = due || reviews.find((item) => item.status === "in_progress" && item.next_step !== "followup");
      this.setData({
        reviews,
        activeReview: active || null,
        selfPrimaryLabel: due ? "回看我的小实验" : active ? "继续整理" : "开始自助整理",
      });
    } catch (_error) {
      this.setData({ reviews: [], activeReview: null, selfPrimaryLabel: "开始自助整理" });
    } finally {
      this.setData({ reviewsLoading: false });
    }
  },

  onSelfPrimary() {
    const target = this.data.activeReview;
    wx.navigateTo({ url: target ? entryUrl(target) : stepUrl("", "question") });
  },

  startNewReview() {
    wx.navigateTo({ url: stepUrl("", "question") });
  },

  openSelfCheckGrid() {
    wx.navigateTo({ url: "/subpackages/ta/pages/therapeutic-assessment-issue/index?mode=self_check" });
  },

  openReview(event) {
    const item = this.data.reviews[Number(event.currentTarget.dataset.index)];
    if (item) wx.navigateTo({ url: entryUrl(item) });
  },

  manageReview(event) {
    const item = this.data.reviews[Number(event.currentTarget.dataset.index)];
    if (!item) return;
    wx.showActionSheet({
      itemList: ["删除这次整理"],
      success: (result) => {
        if (result.tapIndex === 0) this.confirmDeleteReview(item);
      },
    });
  },

  confirmDeleteReview(item) {
    wx.showModal({
      title: "删除这次整理？",
      content: "删除后无法恢复，回看信和小实验记录会一起删除。",
      confirmText: "删除",
      success: async (result) => {
        if (!result.confirm) return;
        try {
          await api.deleteSupportiveReview(item.id);
          this.setData({ notice: "这次整理已删除。", errorMessage: "" });
          await this.loadReviews();
        } catch (error) {
          this.setData({ errorMessage: (error && error.message) || "暂时没有删除成功，请稍后再试。" });
        }
      },
    });
  },

  onHumanPrimary() {
    if (this.data.activeCase) this.continueParticipantFlow();
    else this.startParticipantFlow();
  },

  togglePolicy() {
    this.setData({ policyOpen: !this.data.policyOpen });
  },

  toggleNewQuestion() {
    this.setData({ newQuestionOpen: !this.data.newQuestionOpen });
  },

  openEmergencyGuide() {
    wx.navigateTo({ url: "/pages/emergency-guide/index" });
  },

  openEmergencyResources() {
    wx.navigateTo({ url: "/pages/emergency-resources/index" });
  },

  startParticipantFlow() {
    wx.navigateTo({ url: "/subpackages/ta/pages/therapeutic-assessment-boundary/index" });
  },

  continueParticipantFlow() {
    const activeCase = this.data.activeCase;
    const caseId = activeCase && activeCase.id;
    if (!caseId) {
      this.startParticipantFlow();
      return;
    }
    const target = activeCase.latestFeedback
      ? `/subpackages/ta/pages/therapeutic-assessment-feedback-check/index?caseId=${encodeURIComponent(caseId)}`
      : `/subpackages/ta/pages/therapeutic-assessment-boundary/index?caseId=${encodeURIComponent(caseId)}`;
    wx.navigateTo({ url: target });
  },

  openQualityRecord() {
    const caseId = this.data.activeCase && this.data.activeCase.id;
    wx.navigateTo({
      url: `/subpackages/ta/pages/therapeutic-assessment-quality/index${caseId ? `?caseId=${encodeURIComponent(caseId)}` : ""}`,
    });
  },

  async loadCases() {
    this.setData({ loading: true, errorMessage: "" });
    try {
      const [result, levelStatus, productionContract, adultLaunchScope, childPolicy, multiPartyPolicy, methodCatalog] = await Promise.all([
        api.listTherapeuticAssessmentCases(),
        api.getTherapeuticAssessmentServiceLevels(),
        api.getTherapeuticAssessmentProductionContract(),
        api.getTherapeuticAssessmentAdultLaunchScope(),
        api.getTherapeuticAssessmentChildPolicy(),
        api.getTherapeuticAssessmentMultiPartyPolicy(),
        api.getTherapeuticAssessmentMethodLibrary(),
      ]);
      const cases = (result.items || []).map((item) => ({
        ...item,
        workflowLabel: WORKFLOW_LABELS[item.workflow_state] || "整理进行中",
        latestFeedback: (item.feedback_versions || []).filter((version) => version.status === "sent").slice(-1)[0] || null,
      }));
      this.setData({
        cases,
        activeCase: cases[0] || null,
        humanReviewOpen: Boolean(levelStatus && levelStatus.human_review_open),
        productionContract,
        adultLaunchScope,
        childPolicy,
        multiPartyPolicy,
        methodCatalog,
      });
      if (cases[0]) {
        const [evidence, launchScreening] = await Promise.all([
          api.listTherapeuticAssessmentEvidence(cases[0].id),
          api.getTherapeuticAssessmentLaunchScreening(cases[0].id),
        ]);
        this.setData({
          evidenceItems: evidence.items || [],
          evidenceSummary: evidence.summary || null,
          launchScreening,
        });
      } else {
        this.setData({ evidenceItems: [], evidenceSummary: null, launchScreening: null });
      }
    } catch (error) {
      this.setData({ errorMessage: (error && error.message) || "真人协作记录暂时没能读取，自助整理不受影响。" });
    } finally {
      this.setData({ loading: false });
    }
  },

  async confirmAdultLaunchScope() {
    const activeCase = this.data.activeCase;
    const scope = this.data.adultLaunchScope;
    if (!activeCase || !scope) return;
    this.setData({ saving: true, errorMessage: "", notice: "" });
    try {
      const launchScreening = await api.submitTherapeuticAssessmentLaunchScreening(
        activeCase.id,
        {
          requested_level: "L1",
          age_band: "adult",
          voluntary_participation: true,
          data_scope: "single_person",
          urgency: "non_urgent",
          concern_scope: "ordinary_relationship_stress",
          excluded_signals: [],
          acknowledged_notices: scope.required_notices,
          expected_case_version: activeCase.version,
        },
        submissionKey("mini-ta-launch"),
      );
      this.setData({
        launchScreening,
        notice: "适用范围确认已记录。",
      });
    } catch (error) {
      this.setData({ errorMessage: (error && error.message) || "暂时没有记录成功，请稍后再试。" });
    } finally {
      this.setData({ saving: false });
    }
  },

  onQuestionInput(event) {
    const patch = { question: event.detail.value };
    if (this.data.instantFeedbackMode === "quality") {
      patch.instantFeedbackMode = "";
    }
    this.setData(patch);
  },

  onQualityRefine() {
    this.setData({ instantFeedbackMode: "" });
  },

  onQualitySubmitAnyway() {
    this.performCreateCase(true);
  },

  dismissInstantFeedback() {
    this.setData({ instantFeedbackMode: "" });
  },

  onActionInput(event) {
    this.setData({ actionText: event.detail.value });
  },

  onScopeChange(event) {
    const values = event.detail.value || [];
    this.setData({
      shareQuestion: values.includes("question"),
      shareRecentRecord: values.includes("recent_record"),
    });
  },

  createCase() {
    return this.performCreateCase(false);
  },

  async performCreateCase(skipQualityCheck = false) {
    const question = this.data.question.trim();
    const sharedScope = [];
    if (this.data.shareQuestion) sharedScope.push("question");
    if (this.data.shareRecentRecord) sharedScope.push("recent_record");
    if (!question || !sharedScope.length) {
      this.setData({ errorMessage: "请先写下想共同理解的问题，并至少勾选一项共享内容。" });
      return;
    }
    const review = evaluateWritingAndBuildFeedback({ kind: "ta_question", text: question });
    if (review.crisisIntercept && review.safetyGuidance) {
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
    this.setData({ saving: true, errorMessage: "", notice: "", instantFeedbackMode: "" });
    try {
      await api.createTherapeuticAssessmentCase(
        { assessment_question: question, shared_scope: sharedScope, consent: true },
        submissionKey("mini-ta-case"),
      );
      this.setData({
        question: "",
        newQuestionOpen: false,
        notice: "问题已记下。之后你随时可以调整共享范围、补充不同理解或撤回。",
        instantFeedbackMode: "feedback",
        instantFeedback: review.feedback,
      });
      await this.loadCases();
    } catch (error) {
      this.setData({ errorMessage: (error && error.message) || "问题暂时没有提交成功。" });
    } finally {
      this.setData({ saving: false });
    }
  },

  async chooseAction() {
    const activeCase = this.data.activeCase;
    const actionText = this.data.actionText.trim();
    if (!activeCase || !activeCase.latestFeedback || !actionText) {
      this.setData({ errorMessage: "收到真人复核的反馈后，再写下一个愿意尝试的小行动。" });
      return;
    }
    this.setData({ saving: true, errorMessage: "", notice: "" });
    try {
      await api.createTherapeuticAssessmentAction(
        activeCase.id,
        { feedback_version_id: activeCase.latestFeedback.id, action_text: actionText },
        submissionKey("mini-ta-action"),
      );
      this.setData({ actionText: "", notice: "已记下你挑选的下一小步。" });
      await this.loadCases();
    } catch (error) {
      this.setData({ errorMessage: (error && error.message) || "下一小步暂时没有保存成功。" });
    } finally {
      this.setData({ saving: false });
    }
  },

  async updateQuestionAction(event) {
    const activeCase = this.data.activeCase;
    const action = event.currentTarget.dataset.action;
    if (!activeCase || !action) return;
    this.setData({ saving: true, errorMessage: "" });
    try {
      await api.updateTherapeuticAssessmentQuestion(
        activeCase.id,
        { action, expected_version: activeCase.version },
        submissionKey(`mini-ta-question-${action}`),
      );
      this.setData({ notice: action === "pause" ? "已先暂停，想继续时随时回来就好。" : "问法参考已更新。" });
      await this.loadCases();
    } catch (error) {
      this.setData({ errorMessage: (error && error.message) || "暂时没有更新成功，请稍后再试。" });
    } finally {
      this.setData({ saving: false });
    }
  },

  disagree() {
    const activeCase = this.data.activeCase;
    if (!activeCase) return;
    wx.showModal({
      title: "补充不同的感受",
      editable: true,
      placeholderText: "哪些地方和你的真实体验不太一样？",
      success: async (result) => {
        if (!result.confirm || !String(result.content || "").trim()) return;
        try {
          await api.transitionTherapeuticAssessment(activeCase.id, "disagree", { note: result.content }, submissionKey("mini-ta-disagree"));
          this.setData({ notice: "你的补充已经收好，工作人员会在下一版认真核对。" });
          await this.loadCases();
        } catch (error) {
          this.setData({ errorMessage: (error && error.message) || "暂时没有保存成功，请稍后再试。" });
        }
      },
    });
  },

  withdraw() {
    const activeCase = this.data.activeCase;
    if (!activeCase) return;
    wx.showModal({
      title: "确认撤回本次协作？",
      content: "撤回后会立即停止本次真人协作，不再继续整理或发送新的反馈。确定要撤回吗？",
      confirmText: "确认撤回",
      cancelText: "再想想",
      success: async (result) => {
        if (!result.confirm) return;
        this.setData({ saving: true, errorMessage: "" });
        try {
          await api.transitionTherapeuticAssessment(activeCase.id, "withdraw", { note: "参与者主动撤回" }, submissionKey("mini-ta-withdraw"));
          this.setData({ notice: "本次协作已撤回。" });
          await this.loadCases();
        } catch (error) {
          this.setData({ errorMessage: (error && error.message) || "撤回暂时没有完成，请稍后再试。" });
        } finally {
          this.setData({ saving: false });
        }
      },
    });
  },
});
