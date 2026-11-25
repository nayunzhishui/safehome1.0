const { createSafeHomeApi } = require("../../services/api");
const { FLOW_STEPS, STEP_TITLES, entryUrl, formatDay, statusText, stepUrl } = require("../../utils/supportiveReview");
const { getPageGuide, evaluateWritingAndBuildFeedback } = require("../../utils/companionGuides");

const api = createSafeHomeApi();

function submissionKey(prefix) {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

const WORKFLOW_LABELS = {
  submitted: "已提交",
  pending_human_review: "待人工复核",
  needs_more_info: "待补充资料",
  feedback_ready: "可整理反馈",
  feedback_draft: "反馈草稿",
  professional_review: "待专业复核",
  participant_check: "待你核对",
  revision_requested: "待修订",
  action_selected: "已选择小行动",
  followup: "随访中",
  safety_path: "人工安全支持",
  not_applicable: "本轮不适用",
  archived: "已归档",
  withdrawn: "已撤回",
};

// 列表短状态（Figma 657:1963）：进行中 / 该回看了 / 小实验中 / 已完成。
function shortStatus(item) {
  if (item.status === "completed") return "已完成";
  if (item.status === "followup_due") return "该回看了";
  if (item.next_step === "followup" || item.next_step === "done") return "小实验中";
  return "进行中";
}

// 进行中卡片的小标题（Figma 657:1949）：“进行中 · 第 3 步：一次具体经历”。
function kickerText(item) {
  if (item.status === "followup_due") return `该回看了 · ${STEP_TITLES.followup}`;
  const index = FLOW_STEPS.indexOf(item.next_step);
  if (index < 0) return statusText(item);
  return `进行中 · 第 ${index + 1} 步：${STEP_TITLES[item.next_step]}`;
}

Page({
  data: {
    loading: true,
    saving: false,
    reviews: [],
    reviewsLoading: true,
    activeReview: null,
    selfPrimaryLabel: "开始自助整理",
    humanReviewOpen: false,
    policyOpen: false,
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
    defaultServiceLevel: {
      id: "L0",
      display_name: "支持性评估准备",
      short_name: "自助准备",
    },
    guideStrip: getPageGuide("ta_hub"),
    instantFeedbackMode: "",
    crisisGuidance: {},
    qualityCheck: {},
    instantFeedback: {},
  },

  onShow() {
    this.loadReviews();
    this.loadCases();
  },

  async loadReviews() {
    this.setData({ reviewsLoading: true });
    try {
      const result = await api.listSupportiveReviews();
      const reviews = (result.items || []).map((item) => ({
        ...item,
        statusText: statusText(item),
        shortStatus: shortStatus(item),
        kickerText: kickerText(item),
        dayText: formatDay(item.updated_on),
      }));
      const due = reviews.find((item) => item.status === "followup_due");
      const active = due || reviews.find((item) => item.status === "in_progress" && item.next_step !== "followup");
      this.setData({
        reviews,
        activeReview: active || null,
        selfPrimaryLabel: due ? "回看我的小实验" : active ? "继续整理" : "开始自助整理",
      });
    } catch (error) {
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
      confirmColor: "#a5453f",
      success: async (result) => {
        if (!result.confirm) return;
        try {
          await api.deleteSupportiveReview(item.id);
          this.setData({ notice: "这次整理已删除。", errorMessage: "" });
          await this.loadReviews();
        } catch (error) {
          this.setData({ errorMessage: error.message || "暂时没有删除成功，请稍后再试。" });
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

  openEmergencyResources() {
    wx.navigateTo({ url: "/pages/emergency-resources/index" });
  },

  startParticipantFlow() {
    wx.navigateTo({ url: "/pages/therapeutic-assessment-boundary/index" });
  },

  continueParticipantFlow() {
    const caseId = this.data.activeCase && this.data.activeCase.id;
    if (!caseId) {
      this.startParticipantFlow();
      return;
    }
    wx.navigateTo({
      url: `/pages/therapeutic-assessment-boundary/index?caseId=${encodeURIComponent(caseId)}`,
    });
  },

  openQualityRecord() {
    const caseId = this.data.activeCase && this.data.activeCase.id;
    wx.navigateTo({
      url: `/pages/therapeutic-assessment-quality/index${caseId ? `?caseId=${encodeURIComponent(caseId)}` : ""}`,
    });
  },

  async loadCases() {
    this.setData({ loading: true, errorMessage: "" });
    try {
      // 负责人2026-10-13决定AI先关闭，参与者页不再读取和展示AI辅助政策。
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
        workflowLabel: WORKFLOW_LABELS[item.workflow_state] || item.workflow_state,
        latestFeedback: (item.feedback_versions || []).filter((version) => version.status === "sent").slice(-1)[0] || null,
      }));
      this.setData({
        cases,
        activeCase: cases[0] || null,
        defaultServiceLevel: levelStatus.current_default || this.data.defaultServiceLevel,
        humanReviewOpen: Boolean(levelStatus.human_review_open),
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
      this.setData({ errorMessage: error.message || "真人复核记录暂时无法读取；自助整理不受影响。" });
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
        notice: "首发范围信息已记录；正式服务仍需真人与发布门禁确认。",
      });
    } catch (error) {
      this.setData({ errorMessage: error.message || "首发范围暂时没有记录成功。" });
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
      this.setData({ errorMessage: "请写下想共同理解的问题，并至少选择一项共享范围。" });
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
        notice: "问题已提交。你仍可修改共享范围、表达不同意见或撤回。",
        instantFeedbackMode: "feedback",
        instantFeedback: review.feedback,
      });
      await this.loadCases();
    } catch (error) {
      this.setData({ errorMessage: error.message || "问题暂时没有提交成功。" });
    } finally {
      this.setData({ saving: false });
    }
  },

  async chooseAction() {
    const activeCase = this.data.activeCase;
    const actionText = this.data.actionText.trim();
    if (!activeCase || !activeCase.latestFeedback || !actionText) {
      this.setData({ errorMessage: "收到经人工复核的反馈后，再写下一个愿意尝试的小行动。" });
      return;
    }
    this.setData({ saving: true, errorMessage: "", notice: "" });
    try {
      await api.createTherapeuticAssessmentAction(
        activeCase.id,
        { feedback_version_id: activeCase.latestFeedback.id, action_text: actionText },
        submissionKey("mini-ta-action"),
      );
      this.setData({ actionText: "", notice: "已记录你选择的下一小步。" });
      await this.loadCases();
    } catch (error) {
      this.setData({ errorMessage: error.message || "下一小步暂时没有保存成功。" });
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
      this.setData({ notice: action === "pause" ? "已暂停，你可以稍后继续。" : "问题候选状态已更新。" });
      await this.loadCases();
    } catch (error) {
      this.setData({ errorMessage: error.message || "问题状态暂时没有更新成功。" });
    } finally {
      this.setData({ saving: false });
    }
  },

  disagree() {
    const activeCase = this.data.activeCase;
    if (!activeCase) return;
    wx.showModal({
      title: "表达不同意见",
      editable: true,
      placeholderText: "哪些地方与你的体验不一致？",
      success: async (result) => {
        if (!result.confirm || !String(result.content || "").trim()) return;
        try {
          await api.transitionTherapeuticAssessment(activeCase.id, "disagree", { note: result.content }, submissionKey("mini-ta-disagree"));
          this.setData({ notice: "不同意见已记录，研究者会在下一版本中看到。" });
          await this.loadCases();
        } catch (error) {
          this.setData({ errorMessage: error.message || "不同意见暂时没有保存成功。" });
        }
      },
    });
  },

  withdraw() {
    const activeCase = this.data.activeCase;
    if (!activeCase) return;
    wx.showModal({
      title: "确认撤回本次协作？",
      content: "撤回后不会继续发送新的普通反馈，历史审计按隐私规则保留。",
      success: async (result) => {
        if (!result.confirm) return;
        try {
          await api.transitionTherapeuticAssessment(activeCase.id, "withdraw", { note: "参与者主动撤回" }, submissionKey("mini-ta-withdraw"));
          this.setData({ notice: "本次协作已撤回。" });
          await this.loadCases();
        } catch (error) {
          this.setData({ errorMessage: error.message || "撤回暂时没有完成。" });
        }
      },
    });
  },
});
