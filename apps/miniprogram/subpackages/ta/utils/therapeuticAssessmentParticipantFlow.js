// Author: Antigravity | Date: 2026-12-07 | Tool created by Antigravity
const { createTaApi } = require("../services/taApi");
const { getAuthUser, isLoggedIn, requireLogin } = require("../../../utils/authGuard");
const { createResilientForm } = require("../../../utils/resilientForm");
const { getUiThemeClass, subscribeUiTheme } = require("../../../utils/uiTheme");

const api = createTaApi();

const STEPS = [
  "boundary",
  "issue",
  "recent_event",
  "resources",
  "sharing",
  "summary",
  "feedback_check",
  "action_review",
];

const CONFIG = {
  boundary: {
    title: "开始前先对齐约定",
    description: "这是一段随时可以暂停、修改和撤回的协作过程。你决定写什么、共享什么，也可以选择现在先不开始。",
    prompt: "你现在愿意继续吗？",
    mode: "choice",
    nextLabel: "按我的选择继续",
    options: [
      { value: "continue", label: "我已了解，继续", description: "进入下一步写下自己最想弄清楚的议题。" },
      { value: "not_now", label: "现在先不开始", description: "先退出这一步，之后随时可以回来。" },
    ],
  },
  issue: {
    title: "我的议题",
    description: "从你真正想弄清楚的问题开始，不急着给关系或自己下结论。写完问题，也可以顺手加一句你现在的猜测。",
    prompt: "这次你最想共同理解什么？",
    placeholder: "我想弄清楚：……\n我现在的猜测：……",
    mode: "text",
    nextLabel: "建立议题并继续",
  },
  recent_event: {
    title: "最近一次经历",
    description: "只记录一次具体片段，先不急着分析原因。可以按顺序写：什么时候、和谁、身体和情绪、脑子里的想法，以及之后发生了什么。",
    prompt: "写下最近一次与议题有关的具体片段",
    placeholder: "例如：周日晚上在家，孩子写作业时……我胸口发紧，想到……于是我……之后……",
    mode: "text",
    nextLabel: "保存这个片段",
  },
  resources: {
    title: "例外与支持资源",
    description: "先照顾好当下安全；在相对安稳时，也看看没有那么紧绷的时刻：那一次有什么不同？什么人或做法曾帮到你？",
    prompt: "哪些时刻有所不同？什么曾经帮到你？",
    placeholder: "例如：上周六我先深呼吸了一下，就没有吵起来；和朋友聊几句会缓和很多。",
    mode: "text",
    nextLabel: "保存例外与资源",
  },
  sharing: {
    title: "资料与共享范围",
    description: "账号关联不等于自动互看。这里只决定本轮共享范围，之后仍可随时逐条修改或撤回。",
    prompt: "本轮你愿意共享到什么范围？",
    mode: "choice",
    nextLabel: "保存共享决定",
    options: [
      { value: "question_only", label: "只共享我的议题", description: "不自动带入最近经历原文。" },
      { value: "question_and_event", label: "议题和最近经历", description: "仅供本轮真人协作查看。" },
      { value: "pause_sharing", label: "暂不扩大共享", description: "保留当前最小范围，稍后再决定。" },
    ],
  },
  summary: {
    title: "提交前最后核对一遍",
    description: "你的原话会完整保留，不会被改写覆盖。点按任意一项都可以直接回到对应步骤修改。",
    prompt: "核对原话与讨论焦点",
    mode: "summary",
    nextLabel: "确认无误，继续",
  },
  feedback_check: {
    title: "看看这封反馈信像不像你",
    description: "反馈是可以一起商量的草稿。不同意不会被当作确认，也不会影响你使用任何功能。",
    prompt: "这份反馈和你的真实体验有多接近？",
    mode: "feedback",
    nextLabel: "保存我的核对",
    options: [
      { value: "like", label: "比较像", description: "大体贴近我的真实体验。" },
      { value: "partly_like", label: "部分像", description: "有些地方贴近，也可以顺手补充哪句不太像。" },
      { value: "not_like", label: "不太像我的体验", description: "请在下方写下哪些地方与你的感受不一致。" },
      { value: "need_time", label: "需要再想想", description: "先留一留，不把沉默当作认可。" },
    ],
  },
  action_review: {
    title: "选一件低压力小行动",
    description: "只挑一件低负担、随时能停下、你自己真正愿意试试的小步子。做不做都没有对错。",
    prompt: "如果你愿意，下一步想先试什么？",
    mode: "action",
    nextLabel: "保存并返回总览",
  },
};

function key(prefix) {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

function route(stepId, caseId) {
  const suffix = caseId ? `?caseId=${encodeURIComponent(caseId)}` : "";
  return `/subpackages/ta/pages/therapeutic-assessment-${stepId.replace(/_/g, "-")}/index${suffix}`;
}

function nextStep(stepId) {
  return STEPS[STEPS.indexOf(stepId) + 1] || "";
}

function previousStep(stepId) {
  return STEPS[STEPS.indexOf(stepId) - 1] || "";
}

function scopeDisplayText(scope) {
  const list = Array.isArray(scope) ? scope : [];
  if (list.includes("recent_record")) return "已选共享：我的议题与最近一次经历";
  if (list.includes("question")) return "已选共享：只共享我的议题";
  return "暂未扩大共享范围";
}

function cleanSaveStatus(value) {
  const text = String(value || "");
  return text === "尚未填写" ? "" : text;
}

function createTherapeuticAssessmentStepPageConfig(stepId) {
  const config = CONFIG[stepId];
  if (!config) throw new Error(`Unknown therapeutic assessment step: ${stepId}`);

  return {
    data: {
      ...config,
      placeholder: config.placeholder || "只写你愿意记录的部分，之后随时可以修改。",
      options: Array.isArray(config.options) ? config.options : [],
      stepId,
      stepNumber: STEPS.indexOf(stepId) + 1,
      stepTotal: STEPS.length,
      value: "",
      selected: "",
      actionPlan: {
        purposeText: "",
        plannedDate: "",
        reminderMode: "none",
        stopCondition: "如果感到明显不适、冲突升级或我不再愿意，就先停下来。",
        setbackPlan: "只记录当时发生了什么和阻碍，不责备自己，再决定是否调整。",
        confirmed: false,
      },
      createdActionId: "",
      caseId: "",
      activeCase: null,
      originalText: "",
      systemText: "",
      summaryScopeText: "",
      feedbackTitle: "",
      feedbackContent: "",
      feedbackLayerLabel: "",
      loading: true,
      needsLogin: false,
      saving: false,
      offline: false,
      stateKind: "",
      stateTitle: "",
      stateDescription: "",
      saveStatus: "",
      prefillNotice: "",
      remoteVersion: 0,
      canContinue: true,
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
      this._entryOptions = options || {};
      const caseId = decodeURIComponent(options.caseId || "");
      this.setData({ caseId });
      if (!requireLogin({ redirectUrl: route(stepId, caseId), message: "请先登录后再继续本次协作。" })) {
        this.setData({
          loading: false,
          needsLogin: true,
          stateKind: "login",
          stateTitle: "请先登录后再继续本次协作",
          stateDescription: "登录后，你的协作步骤草稿与共享选择会安全保存在你的账号中。",
          canContinue: false,
        });
        return;
      }
      this.setData({ needsLogin: false });
      this.draftController = createResilientForm({
        storageKey: `safehome:resilientDraft:therapeutic:${caseId || "new"}:${stepId}`,
        fields: ["value", "selected", "actionPlan"],
        submissionPrefix: `ta-${stepId}`,
        hasContent: (values) => Boolean(String(values.value || "").trim() || values.selected),
      });
      const local = this.draftController.restore();
      if (local) {
        const restored = local.values || {};
        this.setData({
          value: String(restored.value || ""),
          selected: String(restored.selected || ""),
          actionPlan: restored.actionPlan && typeof restored.actionPlan === "object"
            ? { ...this.data.actionPlan, ...restored.actionPlan }
            : this.data.actionPlan,
          saveStatus: cleanSaveStatus(local.saveStatus),
        });
      }
      this.networkListener = (status) => this.setData({ offline: !status.isConnected });
      if (wx.onNetworkStatusChange) wx.onNetworkStatusChange(this.networkListener);
      this.loadStep();
    },

    onShow() {
      this.syncUiTheme();
      if (this.data.needsLogin && isLoggedIn()) {
        this.setData({
          needsLogin: false,
          stateKind: "",
          stateTitle: "",
          stateDescription: "",
          canContinue: true,
        });
        this.onLoad(this._entryOptions || {});
      }
    },

    onHide() {
      this.flushLocal();
    },

    onUnload() {
      this.flushLocal();
      if (this.networkListener && wx.offNetworkStatusChange) wx.offNetworkStatusChange(this.networkListener);
      if (typeof this._unsubscribeUiTheme === "function") {
        this._unsubscribeUiTheme();
        this._unsubscribeUiTheme = null;
      }
    },

    flushLocal() {
      if (!this.draftController || this.data.saving) return;
      const flushed = this.draftController.flush({ value: this.data.value, selected: this.data.selected, actionPlan: this.data.actionPlan });
      this.setData({ saveStatus: cleanSaveStatus(flushed && flushed.saveStatus) });
    },

    async loadStep() {
      this.setData({ loading: true, stateKind: "", stateTitle: "", stateDescription: "" });
      try {
        const safetyStatus = await api.getTherapeuticAssessmentStopRecoveryStatus();
        if (!safetyStatus.ordinary_flow_enabled) {
          this.setData({
            loading: false,
            stateKind: "error",
            stateTitle: "当前协作流程暂时暂停",
            stateDescription: String(safetyStatus.participant_message || "工作人员正在处理安全核验，请稍后再来。"),
            canContinue: false,
          });
          return;
        }
        if (stepId === "boundary" && !this.data.caseId) {
          this.setData({ loading: false });
          return;
        }
        if (stepId === "issue" && !this.data.caseId && !String(this.data.value || "").trim()) {
          await this.prefillFromSelfReview();
        }
        const result = await api.listTherapeuticAssessmentCases();
        const activeCase = (result.items || []).find((item) => item.id === this.data.caseId) || null;
        if (!activeCase && stepId !== "issue" && stepId !== "resources") {
          this.setData({
            loading: false,
            stateKind: "empty",
            stateTitle: "还没有建立这次议题",
            stateDescription: "请先从“我的议题”写下你想共同理解的问题。",
            canContinue: false,
          });
          return;
        }
        if (activeCase && (activeCase.status === "withdrawn" || activeCase.consent_status === "withdrawn")) {
          this.setData({
            activeCase,
            loading: false,
            stateKind: "withdrawn",
            stateTitle: "本次协作已撤回",
            stateDescription: "本次协作已停止，不会继续同步或发送新反馈。",
            canContinue: false,
          });
          return;
        }
        const latestFeedback = activeCase
          ? (activeCase.feedback_versions || []).filter((item) => item.status === "sent").slice(-1)[0] || null
          : null;
        this.setData({
          activeCase,
          originalText: String((activeCase ? activeCase.assessment_question : this.data.value) || ""),
          systemText: String((activeCase && activeCase.working_question) || ""),
          summaryScopeText: activeCase ? scopeDisplayText(activeCase.shared_scope) : "",
          feedbackTitle: String((latestFeedback && latestFeedback.letter_title) || ""),
          feedbackContent: String((latestFeedback && latestFeedback.participant_content) || ""),
          feedbackLayerLabel: latestFeedback
            ? (latestFeedback.feedback_layer === "layer_2" ? "第 2 层：一起探讨的新线索" : "第 1 层：你已熟悉的体验")
            : "",
          canContinue: stepId !== "action_review" || Boolean(latestFeedback),
        });
        if (stepId === "feedback_check" && !latestFeedback) {
          this.setData({
            stateKind: "empty",
            stateTitle: "反馈还在认真整理中",
            stateDescription: "真人复核完成后，反馈会直接出现在这里，你可以稍后再回来看。",
          });
        }
        if (stepId === "action_review" && !latestFeedback) {
          this.setData({
            stateKind: "empty",
            stateTitle: "暂时不用挑选小行动",
            stateDescription: "收到真人复核后的反馈，再按自己的节奏决定是否尝试下一小步。",
          });
        }
        if (activeCase) {
          const remote = await api.getTherapeuticAssessmentParticipantDraft(activeCase.id, stepId);
          if (remote && remote.version > 0) {
            const stamp = String(remote.updated_at || "").slice(11, 16) || "刚刚";
            this.setData({
              value: String((remote.payload && remote.payload.value) || ""),
              selected: String((remote.payload && remote.payload.selected) || ""),
              actionPlan: remote.payload && remote.payload.actionPlan && typeof remote.payload.actionPlan === "object"
                ? { ...this.data.actionPlan, ...remote.payload.actionPlan }
                : this.data.actionPlan,
              remoteVersion: Number(remote.version) || 0,
              saveStatus: `已从云端恢复（${stamp}）`,
            });
          }
        }
      } catch (error) {
        this.applyError(error);
      } finally {
        this.setData({ loading: false });
      }
    },

    async prefillFromSelfReview() {
      try {
        const result = await api.listSupportiveReviews();
        const latest = (result.items || [])[0];
        if (!latest || !latest.question) return;
        this.setData({
          value: latest.question,
          prefillNotice: "已带入你在自助整理里写的问题。提交后复核人员会看到这段文字，你可以先修改或删掉。",
          saveStatus: "",
        });
      } catch (error) {
        // 自助整理读取失败不影响真人协作流程。
      }
    },

    applyError(error) {
      const code = String((error && error.code) || "");
      const isAuth = Boolean(error && (
        error.statusCode === 401
        || error.status === 401
        || code === "auth_required"
        || code === "unauthorized"
      ));
      if (isAuth) {
        this.setData({
          needsLogin: true,
          stateKind: "login",
          stateTitle: "请先登录后再继续本次协作",
          stateDescription: "登录状态已过期，重新登录后即可继续这一步。",
          canContinue: false,
        });
        return;
      }
      this.setData({
        stateKind: code === "expired" ? "expired" : code === "withdrawn" ? "withdrawn" : "error",
        stateTitle: code === "expired" ? "本次协作已过期" : code === "withdrawn" ? "本次协作已撤回" : "内容暂时没有读取成功",
        stateDescription: String((error && error.message) || "请检查网络后再试一次。"),
      });
    },

    onValueChange(event) {
      const plan = this.data.actionPlan;
      const canContinue = stepId !== "action_review" || Boolean(
        event.detail.value.trim()
        && plan.purposeText.trim()
        && plan.stopCondition.trim()
        && plan.setbackPlan.trim()
        && plan.confirmed
      );
      this.setData({ value: event.detail.value, canContinue, stateKind: "", saveStatus: "正在保存本机草稿…" });
      this.draftController.schedule(
        { value: event.detail.value, selected: this.data.selected, actionPlan: this.data.actionPlan },
        (status) => this.setData({ saveStatus: cleanSaveStatus(status && status.saveStatus) }),
      );
    },

    onOptionChange(event) {
      this.setData({ selected: event.detail.value, stateKind: "", saveStatus: "正在保存本机草稿…" });
      this.draftController.schedule(
        { value: this.data.value, selected: event.detail.value, actionPlan: this.data.actionPlan },
        (status) => this.setData({ saveStatus: cleanSaveStatus(status && status.saveStatus) }),
      );
    },

    onActionChange(event) {
      const actionPlan = { ...this.data.actionPlan, [event.detail.field]: event.detail.value };
      const canContinue = Boolean(
        this.data.value.trim()
        && actionPlan.purposeText.trim()
        && actionPlan.stopCondition.trim()
        && actionPlan.setbackPlan.trim()
        && actionPlan.confirmed
      );
      this.setData({ actionPlan, canContinue, stateKind: "", saveStatus: "正在保存本机草稿…" });
      this.draftController.schedule(
        { value: this.data.value, selected: this.data.selected, actionPlan },
        (status) => this.setData({ saveStatus: cleanSaveStatus(status && status.saveStatus) }),
      );
    },

    onEditStep(event) {
      const targetStep = String((event && event.detail && event.detail.step) || "issue");
      if (!STEPS.includes(targetStep)) return;
      this.flushLocal();
      wx.redirectTo({ url: route(targetStep, this.data.caseId) });
    },

    async syncDraft(status = "active") {
      if (!this.data.caseId || this.data.offline) {
        this.flushLocal();
        return null;
      }
      const result = await api.saveTherapeuticAssessmentParticipantDraft(
        this.data.caseId,
        stepId,
        {
          payload: { value: this.data.value, selected: this.data.selected, actionPlan: this.data.actionPlan },
          expected_version: this.data.remoteVersion,
          status,
          client_updated_at: new Date().toISOString(),
        },
        key(`mini-ta-draft-${stepId}`),
      );
      this.setData({ remoteVersion: result.version, saveStatus: "已同步到云端" });
      return result;
    },

    validate() {
      if (config.mode === "choice" && !this.data.selected) return "请先选择一项再继续。";
      if (config.mode === "feedback" && !this.data.selected) return "请先选择这封反馈信与你体验的接近程度。";
      if (config.mode === "feedback" && this.data.selected === "not_like" && !this.data.value.trim()) {
        return "请简要写下哪些地方与你的真实感受不太一致。";
      }
      if (stepId === "issue" && !this.data.value.trim()) return "请写下本次最想共同理解的问题。";
      if (stepId === "action_review") {
        const plan = this.data.actionPlan;
        if (!this.data.value.trim() || !plan.purposeText.trim()) return "请写下想尝试的小行动和你的初衷。";
        if (!plan.stopCondition.trim() || !plan.setbackPlan.trim()) return "请补充先停下来的条件和没做到时的记录方式。";
        if (!plan.confirmed) return "请勾选确认这是你自愿选择、随时可停下的一小步。";
      }
      return "";
    },

    async onContinue() {
      const validation = this.validate();
      if (validation) {
        this.setData({ stateKind: "error", stateTitle: "还差一点", stateDescription: validation });
        return;
      }
      if (stepId === "boundary" && this.data.selected === "not_now") {
        wx.navigateBack();
        return;
      }
      if (stepId === "resources" && !this.data.caseId) {
        wx.redirectTo({ url: "/subpackages/ta/pages/therapeutic-assessment/index" });
        return;
      }
      this.setData({ saving: true, stateKind: "" });
      try {
        if (stepId === "issue" && !this.data.caseId) {
          const created = await api.createTherapeuticAssessmentCase(
            { assessment_question: this.data.value.trim(), shared_scope: ["question"], consent: true },
            this.draftController.getSubmissionId(),
          );
          this.setData({
            caseId: created.id,
            activeCase: created,
            originalText: String(created.assessment_question || ""),
            systemText: String(created.working_question || ""),
          });
        }
        await this.syncDraft("completed");
        await this.commitStepContent();
        this.draftController.clear();
        const next = nextStep(stepId);
        if (this.data.createdActionId) {
          wx.redirectTo({
            url: `/subpackages/ta/pages/therapeutic-assessment-action-followup/index?caseId=${encodeURIComponent(this.data.caseId)}&actionId=${encodeURIComponent(this.data.createdActionId)}`,
          });
        } else if (next) wx.redirectTo({ url: route(next, this.data.caseId) });
        else wx.redirectTo({ url: "/subpackages/ta/pages/therapeutic-assessment/index" });
      } catch (error) {
        this.applyError(error);
      } finally {
        this.setData({ saving: false });
      }
    },

    async commitStepContent() {
      const activeCase = this.data.activeCase;
      const actor = getAuthUser() || {};
      if (!activeCase) return;
      if (stepId === "recent_event" && this.data.value.trim()) {
        await api.createTherapeuticAssessmentEvidence(activeCase.id, {
          kind: "O",
          content: this.data.value.trim(),
          source_origin: "human",
          source_ref: `participant-flow:${activeCase.id}:recent_event`,
          provider_id: actor.id,
          observed_at: new Date().toISOString(),
          context: "参与者在协作式阶段性评估中记录的最近一次经历",
          visibility_scope: ["participant", "research_team"],
        }, key("mini-ta-recent-event"));
      }
      if (stepId === "resources" && this.data.value.trim()) {
        await api.createTherapeuticAssessmentEvidence(activeCase.id, {
          kind: "O",
          content: this.data.value.trim(),
          source_origin: "human",
          source_ref: `participant-flow:${activeCase.id}:resources`,
          provider_id: actor.id,
          observed_at: new Date().toISOString(),
          context: "参与者主动补充的例外与支持资源",
          visibility_scope: ["participant", "research_team"],
        }, key("mini-ta-resources"));
      }
      if (stepId === "sharing") {
        const scope = this.data.selected === "question_and_event" ? ["question", "recent_record"] : ["question"];
        const updated = await api.updateTherapeuticAssessmentScope(
          activeCase.id,
          { shared_scope: scope, expected_version: activeCase.version },
          key("mini-ta-sharing"),
        );
        this.setData({ activeCase: updated });
      }
      if (stepId === "feedback_check") {
        const latestFeedback = (activeCase.feedback_versions || []).filter((item) => item.status === "sent").slice(-1)[0];
        if (!latestFeedback) return;
        await api.respondToTherapeuticAssessmentFeedback(
          latestFeedback.id,
          {
            recognition: this.data.selected,
            disagreement_note: this.data.value.trim() || undefined,
          },
          key("mini-ta-feedback-response"),
        );
      }
      if (stepId === "action_review" && this.data.value.trim()) {
        const latestFeedback = (activeCase.feedback_versions || []).filter((item) => item.status === "sent").slice(-1)[0];
        if (latestFeedback) {
          const plan = this.data.actionPlan;
          const action = await api.createTherapeuticAssessmentAction(
            activeCase.id,
            {
              feedback_version_id: latestFeedback.id,
              action_text: this.data.value.trim(),
              purpose_text: plan.purposeText.trim(),
              planned_date: plan.plannedDate || undefined,
              reminder_mode: plan.reminderMode,
              reminder_privacy: "generic_preview",
              stop_conditions: [plan.stopCondition.trim()],
              setback_plan: plan.setbackPlan.trim(),
              voluntary_confirmed: true,
              reversible_confirmed: true,
              stoppable_confirmed: true,
            },
            key("mini-ta-action-review"),
          );
          this.setData({ createdActionId: action.id });
        }
      }
    },

    onRetry() {
      if (this.data.needsLogin || !isLoggedIn()) {
        requireLogin({
          redirectUrl: route(stepId, this.data.caseId),
          message: "请先登录后再继续本次协作。",
        });
        return;
      }
      this.loadStep();
    },

    onBack() {
      const previous = previousStep(stepId);
      if (previous) wx.redirectTo({ url: route(previous, this.data.caseId) });
      else wx.navigateBack();
    },
  };
}

function registerTherapeuticAssessmentStepPage(stepId) {
  Page(createTherapeuticAssessmentStepPageConfig(stepId));
}

module.exports = {
  registerTherapeuticAssessmentStepPage,
  createTherapeuticAssessmentStepPageConfig,
  STEPS,
  CONFIG,
  route,
};
