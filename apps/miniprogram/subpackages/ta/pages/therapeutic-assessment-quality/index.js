// Author: Antigravity | Date: 2026-12-07 | Tool created by Antigravity
const { createTaApi } = require("../../services/taApi");
const { getAuthUser, isLoggedIn, requireLogin } = require("../../../../utils/authGuard");
const { getUiThemeClass, subscribeUiTheme } = require("../../../../utils/uiTheme");

const api = createTaApi();

const DIMENSIONS = [
  { key: "question_quality", label: "问题清楚且可探索" },
  { key: "evidence_sufficiency", label: "依据足够且可追溯" },
  { key: "authorization", label: "人员与对象范围已授权" },
  { key: "language", label: "表达尊重且非评判" },
  { key: "participant_recognition", label: "保留参与者的不同理解" },
  { key: "action_fit", label: "下一步具体且可退出" },
];
const STATUS_OPTIONS = ["符合标准", "需要修复", "不适用"];
const STATUS_VALUES = ["pass", "concern", "not_applicable"];

const SEVERITY_OPTIONS = ["低", "中", "高", "紧急高危"];
const SEVERITY_VALUES = ["low", "medium", "high", "critical"];

const SCOPE_OPTIONS = ["单个个案", "同批队列", "系统规则"];
const SCOPE_VALUES = ["single_case", "same_batch_queue", "system_rule"];

const SAMPLE_REASON_LABELS = {
  mandatory_l1: "L1 强制抽检",
  mandatory_l2: "L2 逐项复核",
  mandatory_l3: "L3 逐项复核",
  deterministic_sample: "按规则抽检",
};

const INCIDENT_CATEGORY_LABELS = {
  complaint: "反馈和我的感受不太一致",
  correction_request: "希望补充或更正",
  withdrawal_request: "希望撤回原反馈",
  notification_issue: "没有收到站内通知",
  quality_review: "质量抽检转入",
};

const NOTIFICATION_LABELS = { pending: "待发送站内说明", sent: "已发送站内说明" };

const GATE_LABELS = {
  engineering_content: "工程与内容",
  human_evidence: "人工证据",
  workforce_duty: "人员与值守",
  privacy_recovery: "隐私与恢复",
  infrastructure_release: "基础设施",
};

// 与 Web Admin-18（TherapeuticAssessmentQualityWorkbench.tsx）完全对齐的 18 项中文门禁明细字典
const RELEASE_EVIDENCE_CATALOG = {
  human_a0_expert_review: {
    title: "A0 专家同行评审签字",
    guide: "需临床或咨询心理学外部专家完成评估协议、边界说明与分流规则评审并登记核验材料。",
  },
  human_a1_cognitive_interview: {
    title: "A1 参与者认知访谈记录",
    guide: "完成真实成人参与者认知访谈，核验知情告知、问题引导与反馈可读性并双人复核归档。",
  },
  human_a2_low_risk_prototype: {
    title: "A2 低风险原型走查记录",
    guide: "在真实人工参与下完成低风险协作评估全流程走查并留存问题修订闭环材料。",
  },
  human_a3_formative_pilot: {
    title: "A3 形成性小样本试点报告",
    guide: "汇总形成性试点过程质量、异议与无害性核查记录，经双人独立核验后登记。",
  },
  human_a4_feasibility_pilot: {
    title: "A4 可行性试点评估报告",
    guide: "提交正式可行性试点评估结论与督导意见，经独立审核人签核归档。",
  },
  workforce_t1: {
    title: "T1 初级支持人员资质与授权名单",
    guide: "登记 T1 角色资质核验、培训完成证明与有效授权范围，双人核验生效。",
  },
  workforce_t2: {
    title: "T2 协作评估人员资质与督导链",
    guide: "提交 T2 人员受训背景、督导绑定关系及抽检覆核安排证明。",
  },
  workforce_t3: {
    title: "T3 资深专业人员与督导资质认证",
    guide: "登记 T3 资深专业人员及独立督导的执业或学术资质材料并独立核验确认。",
  },
  workforce_duty_roster: {
    title: "人工值守与响应时限排班表",
    guide: "明确复核与安全响应值守班表、交接机制及超时熔断责任人。",
  },
  privacy_multi_party: {
    title: "多人与关联账号隐私隔离核验",
    guide: "核验多人或家庭关联场景不存在默认共享或越权可见并出具双人签署报告。",
  },
  privacy_withdrawal: {
    title: "撤回授权与数据停止传播演练",
    guide: "在生产等价环境完成参与者撤回授权后的反馈收回与通知阻断实测并留存记录。",
  },
  privacy_stop: {
    title: "紧急熔断与暂停新受理演练",
    guide: "完成人工触发暂停新协作受理及恢复前举证门槛的演练验收。",
  },
  privacy_incident_repair: {
    title: "隐私与质量事件修复闭环演练",
    guide: "验证异议上报、独立影响分析、反馈撤回与站内说明全链路可追溯闭环。",
  },
  infra_test_cloud: {
    title: "独立测试云环境部署验收",
    guide: "提交独立测试云环境的健康检查、访问隔离与配置校验归档报告。",
  },
  infra_dual_account: {
    title: "双账号权限隔离验收",
    guide: "实测参与者、研究者、督导与管理员四类账号的最小权限隔离与防越权边界。",
  },
  infra_device: {
    title: "多端真机兼容性验收",
    guide: "在真机 Web 与小程序端完成核心流程交互、可读性与无障碍走查记录。",
  },
  infra_migration_restore: {
    title: "数据库迁移与备份恢复演练",
    guide: "完成一次全量迁移与备份恢复实测，附恢复耗时及数据一致性校验。",
  },
  infra_owner_approval: {
    title: "项目负责人正式上线签批",
    guide: "在前述各项生产证据均完成双人核验后，由项目负责人出具正式生产开放签批。",
  },
};

function describeMissingItem(key) {
  const item = RELEASE_EVIDENCE_CATALOG[key];
  if (item) return { key, title: item.title, guide: item.guide };
  return {
    key,
    title: `待补门禁核验项（${key}）`,
    guide: "请按发布门禁规范补齐对应的生产级核验材料并完成双人签核。",
  };
}

function localDeadlineText(value) {
  if (!value) return "未记录";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  const pad = (part) => String(part).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function buildReviewDimensions(review) {
  const savedMap = (review && review.dimensions) || {};
  return DIMENSIONS.map((item) => {
    const saved = savedMap[item.key] || {};
    const status = STATUS_VALUES.includes(saved.status) ? saved.status : "pass";
    const statusIndex = Math.max(0, STATUS_VALUES.indexOf(status));
    return {
      ...item,
      status,
      statusIndex,
      statusLabel: STATUS_OPTIONS[statusIndex],
      note: String(saved.note || ""),
      evidenceRef: String(saved.evidence_ref || ""),
    };
  });
}

function emptyIncidentDraft() {
  return {
    impactSeverityIndex: 1, // 默认“中”，用户可真实调整
    impactScopeIndex: 0, // 默认“单个个案”，用户可真实调整
    impactParticipantCount: "1",
    impactSummary: "",
    resolutionActionIndex: 0,
    resolutionSummary: "",
  };
}

const RESOLUTION_ACTION_KEEP_LABEL = "保留原记录并附注不同理解";
const RESOLUTION_ACTION_WITHDRAW_LABEL = "撤回原反馈";

function buildResolutionActionState(incident, rawIndex = 0) {
  const canWithdrawIncidentFeedback = Boolean(incident && String(incident.feedback_id || "").trim());
  const resolutionActionOptions = canWithdrawIncidentFeedback
    ? [RESOLUTION_ACTION_KEEP_LABEL, RESOLUTION_ACTION_WITHDRAW_LABEL]
    : [RESOLUTION_ACTION_KEEP_LABEL];
  const resolutionActionValues = canWithdrawIncidentFeedback
    ? ["no_change", "withdraw"]
    : ["no_change"];
  const parsedIndex = Number(rawIndex);
  const clampedIndex = Number.isInteger(parsedIndex)
    ? Math.max(0, Math.min(resolutionActionValues.length - 1, parsedIndex))
    : 0;
  return {
    canWithdrawIncidentFeedback,
    resolutionActionOptions,
    resolutionActionValues,
    resolutionActionIndex: canWithdrawIncidentFeedback ? clampedIndex : 0,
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

Page({
  data: {
    loading: true,
    saving: false,
    errorMessage: "",
    notice: "",
    userRole: "",
    // P0 角色隔离：isReviewRole 仅限 researcher / supervisor / admin；普通参与者绝不可见生产门禁与后台队列
    isReviewRole: false,
    canSuperviseQuality: false,
    needsLogin: false,
    runtime: null,
    productionGate: null,
    productionGateChecks: [],
    expandedGateKey: "",
    gatePassedCount: 0,
    gatePercent: 0,
    gateTotalMissing: 0,
    cases: [],
    selectedCaseId: "",
    selectedCaseIndex: 0,
    reviews: [],
    selectedReview: null,
    incidents: [],
    selectedIncident: null,
    reviewDimensions: buildReviewDimensions(null),
    statusOptions: STATUS_OPTIONS,
    remediationSummary: "",
    incidentCategoryIndex: 0,
    incidentCategoryOptions: ["反馈和我的感受不太一致", "希望补充或更正", "希望撤回原反馈", "没有收到站内通知"],
    incidentCategoryValues: ["complaint", "correction_request", "withdrawal_request", "notification_issue"],
    incidentDescription: "",
    requestedResolution: "",
    // P0 修复：影响分析真实可控字段，彻底移除硬编码
    severityOptions: SEVERITY_OPTIONS,
    severityValues: SEVERITY_VALUES,
    scopeOptions: SCOPE_OPTIONS,
    scopeValues: SCOPE_VALUES,
    impactSeverityIndex: 1,
    impactScopeIndex: 0,
    impactParticipantCount: "1",
    impactSummary: "",
    ...buildResolutionActionState(null, 0),
    resolutionSummary: "",
    uiThemeClass: getUiThemeClass(),
  },

  _reviewDrafts: null,
  _incidentDrafts: null,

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

  async onLoad(options = {}) {
    this.syncUiTheme();
    this._entryOptions = options || {};
    this._reviewDrafts = {};
    this._incidentDrafts = {};
    const caseId = decodeURIComponent(options.caseId || "");
    const redirectUrl = `/subpackages/ta/pages/therapeutic-assessment-quality/index${caseId ? `?caseId=${encodeURIComponent(caseId)}` : ""}`;
    if (!requireLogin({ redirectUrl })) {
      this.setData({ loading: false, needsLogin: true, selectedCaseId: caseId, errorMessage: "" });
      return;
    }
    this.setData({ needsLogin: false });
    const user = getAuthUser() || {};
    const role = String(user.role || "");
    const isReviewRole = ["researcher", "supervisor", "admin"].includes(role);
    const canSuperviseQuality = ["supervisor", "admin"].includes(role);
    if (typeof wx.setNavigationBarTitle === "function") {
      wx.setNavigationBarTitle({ title: isReviewRole ? "评估质量监督" : "提出不同理解或更正" });
    }
    this.setData({
      userRole: role,
      isReviewRole,
      canSuperviseQuality,
      selectedCaseId: caseId,
    });
    await this.loadData();
  },

  onShow() {
    this.syncUiTheme();
    if (!isLoggedIn()) {
      this.setData({
        loading: false,
        needsLogin: true,
        isReviewRole: false,
        canSuperviseQuality: false,
        runtime: null,
        productionGate: null,
        productionGateChecks: [],
        cases: [],
        reviews: [],
        selectedReview: null,
        incidents: [],
        selectedIncident: null,
        ...buildResolutionActionState(null, 0),
        errorMessage: "",
      });
      return;
    }
    if (this.data.needsLogin) {
      this.setData({ needsLogin: false });
      this.onLoad(this._entryOptions || {});
    }
  },

  goLogin() {
    const caseId = this.data.selectedCaseId || "";
    const redirectUrl = `/subpackages/ta/pages/therapeutic-assessment-quality/index${caseId ? `?caseId=${encodeURIComponent(caseId)}` : ""}`;
    requireLogin({ redirectUrl });
  },

  onUnload() {
    if (typeof this._unsubscribeUiTheme === "function") {
      this._unsubscribeUiTheme();
      this._unsubscribeUiTheme = null;
    }
  },

  async onPullDownRefresh() {
    try {
      await this.loadData();
    } finally {
      wx.stopPullDownRefresh();
    }
  },

  persistCurrentReviewDraft() {
    const current = this.data.selectedReview;
    if (!current || !current.id) return;
    if (!this._reviewDrafts) this._reviewDrafts = {};
    this._reviewDrafts[current.id] = {
      reviewDimensions: this.data.reviewDimensions.map((item) => ({ ...item })),
      remediationSummary: this.data.remediationSummary,
    };
  },

  hydrateReviewDraft(review) {
    if (!review || !review.id) {
      return { reviewDimensions: buildReviewDimensions(null), remediationSummary: "" };
    }
    const cached = this._reviewDrafts && this._reviewDrafts[review.id];
    if (cached) {
      return {
        reviewDimensions: cached.reviewDimensions.map((item) => ({ ...item })),
        remediationSummary: cached.remediationSummary,
      };
    }
    return {
      reviewDimensions: buildReviewDimensions(review),
      remediationSummary: String(review.remediation_summary || ""),
    };
  },

  persistCurrentIncidentDraft() {
    const current = this.data.selectedIncident;
    if (!current || !current.id) return;
    if (!this._incidentDrafts) this._incidentDrafts = {};
    this._incidentDrafts[current.id] = {
      impactSeverityIndex: this.data.impactSeverityIndex,
      impactScopeIndex: this.data.impactScopeIndex,
      impactParticipantCount: this.data.impactParticipantCount,
      impactSummary: this.data.impactSummary,
      resolutionActionIndex: this.data.resolutionActionIndex,
      resolutionSummary: this.data.resolutionSummary,
    };
  },

  hydrateIncidentDraft(incident) {
    const base = (!incident || !incident.id)
      ? emptyIncidentDraft()
      : ((this._incidentDrafts && this._incidentDrafts[incident.id])
        ? { ...this._incidentDrafts[incident.id] }
        : emptyIncidentDraft());
    return {
      ...base,
      ...buildResolutionActionState(incident, base.resolutionActionIndex),
    };
  },

  async loadData() {
    this.setData({ loading: true, errorMessage: "" });
    const { isReviewRole, canSuperviseQuality } = this.data;
    try {
      const [caseResult, incidentResult, reviewResult, runtimeResult, gateResult] = await Promise.all([
        api.listTherapeuticAssessmentCases(),
        api.listTherapeuticAssessmentQualityIncidents(),
        canSuperviseQuality
          ? api.listTherapeuticAssessmentQualityReviews({ page_size: 100 })
          : Promise.resolve({ items: [], runtime: null }),
        isReviewRole && !canSuperviseQuality
          ? api.getTherapeuticAssessmentQualityRuntime().catch(() => null)
          : Promise.resolve(null),
        isReviewRole
          ? api.getTherapeuticAssessmentProductionGate()
          : Promise.resolve(null),
      ]);

      const cases = (caseResult.items || []).map((item) => ({
        ...item,
        displayQuestion: item.working_question || item.assessment_question,
      }));
      const matchedCaseIndex = cases.findIndex((item) => item.id === this.data.selectedCaseId);
      const selectedCaseIndex = matchedCaseIndex >= 0 ? matchedCaseIndex : 0;
      const selectedCaseId = (cases[selectedCaseIndex] && cases[selectedCaseIndex].id) || "";

      const reviews = (reviewResult.items || []).map((item) => ({
        ...item,
        sampleReasonText: SAMPLE_REASON_LABELS[item.sample_reason] || "质量抽检",
        dueAtText: localDeadlineText(item.due_at),
        statusText: {
          pending: "待认领",
          in_review: "复核中",
          passed: "已通过",
          remediation_required: "需修复",
          closed: "已结案",
        }[item.status] || item.status,
        metaText: `${item.service_level || "L1"} / ${item.overdue ? "已超时" : "时限内"}`,
      }));

      const incidents = (incidentResult.items || []).map((item) => {
        const statusText = {
          reported: "已收到，待核查",
          independent_review: "待独立结案",
          resolved: "已完成处理",
        }[item.status] || item.status;
        return {
          ...item,
          categoryText: INCIDENT_CATEGORY_LABELS[item.category] || item.category,
          notificationStatusText: NOTIFICATION_LABELS[item.notification_status] || "尚未发送",
          statusText,
          rowSubtitle: item.resolution_summary ? `${statusText}：${item.resolution_summary}` : statusText,
        };
      });

      const productionGateChecks = isReviewRole && gateResult && gateResult.checks
        ? Object.keys(GATE_LABELS).map((key) => {
            const check = gateResult.checks[key] || { passed: false, missing: [], evidence_ids: [] };
            const missingKeys = Array.isArray(check.missing) ? check.missing : [];
            return {
              key,
              label: GATE_LABELS[key],
              passed: Boolean(check.passed),
              missingCount: missingKeys.length,
              verifiedCount: Array.isArray(check.evidence_ids) ? check.evidence_ids.length : 0,
              missingItems: missingKeys.map(describeMissingItem),
            };
          })
        : [];

      const gatePassedCount = productionGateChecks.filter((entry) => entry.passed).length;
      const gateTotalMissing = productionGateChecks.reduce((sum, entry) => sum + entry.missingCount, 0);
      const gatePercent = productionGateChecks.length
        ? Math.round((gatePassedCount / productionGateChecks.length) * 100)
        : 0;

      const prevReviewId = this.data.selectedReview && this.data.selectedReview.id;
      const nextReview = reviews.find((item) => item.id === prevReviewId) || reviews[0] || null;
      const nextReviewDraft = this.hydrateReviewDraft(nextReview);

      const prevIncidentId = this.data.selectedIncident && this.data.selectedIncident.id;
      const nextIncident = incidents.find((item) => item.id === prevIncidentId) || incidents[0] || null;
      const nextIncidentDraft = this.hydrateIncidentDraft(nextIncident);

      const effectiveRuntime = isReviewRole ? (reviewResult.runtime || runtimeResult || null) : null;

      this.setData({
        cases,
        selectedCaseId,
        selectedCaseIndex,
        reviews: canSuperviseQuality ? reviews : [],
        incidents,
        runtime: effectiveRuntime,
        productionGate: isReviewRole ? gateResult : null,
        productionGateChecks,
        gatePassedCount,
        gateTotalMissing,
        gatePercent,
        selectedReview: canSuperviseQuality ? nextReview : null,
        ...nextReviewDraft,
        selectedIncident: nextIncident,
        ...nextIncidentDraft,
      });
    } catch (error) {
      this.setData({ errorMessage: (error && error.message) || "记录暂时没有读取成功，请稍后再试。" });
    } finally {
      this.setData({ loading: false });
    }
  },

  toggleGateDetail(event) {
    const key = (event.currentTarget.dataset && event.currentTarget.dataset.key) || "";
    if (!key) return;
    vibrateLight();
    this.setData({
      expandedGateKey: this.data.expandedGateKey === key ? "" : key,
    });
  },

  onCaseChange(event) {
    const selectedCaseIndex = Number(event.detail.value || 0);
    const item = this.data.cases[selectedCaseIndex];
    this.setData({ selectedCaseIndex, selectedCaseId: item ? item.id : "" });
  },

  // 切复核条目按 ID 隔离草稿，杜绝串单
  selectReview(event) {
    const targetId = event.currentTarget.dataset.id;
    if (this.data.selectedReview && this.data.selectedReview.id === targetId) return;
    this.persistCurrentReviewDraft();
    const selectedReview = this.data.reviews.find((item) => item.id === targetId) || null;
    const draft = this.hydrateReviewDraft(selectedReview);
    vibrateLight();
    this.setData({
      selectedReview,
      ...draft,
    });
  },

  async claimReview() {
    const item = this.data.selectedReview;
    if (!item || !this.data.canSuperviseQuality) return;
    this.setData({ saving: true, errorMessage: "" });
    try {
      await api.claimTherapeuticAssessmentQualityReview(
        item.id,
        item.version,
        `mini-quality-claim-${item.id}-${Date.now()}`,
      );
      this.setData({ notice: "已认领抽检任务，请逐项核对六维指标。" });
      await this.loadData();
    } catch (error) {
      this.setData({ errorMessage: (error && error.message) || "认领失败，请刷新后重试。" });
    } finally {
      this.setData({ saving: false });
    }
  },

  onDimensionStatus(event) {
    const index = Number(event.currentTarget.dataset.index);
    const statusIndex = Number(event.detail.value);
    const dimensions = this.data.reviewDimensions.slice();
    dimensions[index] = {
      ...dimensions[index],
      status: STATUS_VALUES[statusIndex],
      statusIndex,
      statusLabel: STATUS_OPTIONS[statusIndex],
    };
    this.setData({ reviewDimensions: dimensions });
    this.persistCurrentReviewDraft();
  },

  onDimensionInput(event) {
    const index = Number(event.currentTarget.dataset.index);
    const key = event.currentTarget.dataset.key;
    const dimensions = this.data.reviewDimensions.slice();
    dimensions[index] = { ...dimensions[index], [key]: event.detail.value };
    this.setData({ reviewDimensions: dimensions });
    this.persistCurrentReviewDraft();
  },

  onFieldInput(event) {
    const key = event.currentTarget.dataset.key;
    if (!key) return;
    this.setData({ [key]: event.detail.value });
    if (key === "remediationSummary") this.persistCurrentReviewDraft();
    if (["impactParticipantCount", "impactSummary", "resolutionSummary"].includes(key)) {
      this.persistCurrentIncidentDraft();
    }
  },

  async completeReview() {
    const item = this.data.selectedReview;
    if (!item || !this.data.canSuperviseQuality) return;
    const hasConcern = this.data.reviewDimensions.some((entry) => entry.status === "concern");
    const dimensions = {};
    for (const entry of this.data.reviewDimensions) {
      if (entry.status === "concern" && (!entry.note.trim() || !entry.evidenceRef.trim())) {
        wx.showToast({ title: "修复项需要填写说明和依据", icon: "none" });
        return;
      }
      dimensions[entry.key] = {
        status: entry.status,
        note: entry.note.trim(),
        evidence_ref: entry.evidenceRef.trim(),
      };
    }
    if (hasConcern && !this.data.remediationSummary.trim()) {
      wx.showToast({ title: "请填写整体修复说明", icon: "none" });
      return;
    }
    this.setData({ saving: true, errorMessage: "" });
    try {
      await api.completeTherapeuticAssessmentQualityReview(
        item.id,
        {
          expected_version: item.version,
          dimensions,
          decision: hasConcern ? "remediation_required" : "pass",
          remediation_summary: hasConcern ? this.data.remediationSummary.trim() : "",
        },
        `mini-quality-complete-${item.id}-${Date.now()}`,
      );
      if (this._reviewDrafts) delete this._reviewDrafts[item.id];
      this.setData({
        notice: hasConcern ? "已转入独立修复流程，原始记录完整保留。" : "质量抽检已确认通过。",
        reviewDimensions: buildReviewDimensions(null),
        remediationSummary: "",
      });
      await this.loadData();
    } catch (error) {
      this.setData({ errorMessage: (error && error.message) || "提交失败，请刷新后重试。" });
    } finally {
      this.setData({ saving: false });
    }
  },

  onIncidentCategory(event) {
    this.setData({ incidentCategoryIndex: Number(event.detail.value) });
  },

  async submitIncident() {
    if (!this.data.selectedCaseId || !this.data.incidentDescription.trim() || !this.data.requestedResolution.trim()) {
      wx.showToast({ title: "请完整写下具体情况和希望的处理方式", icon: "none" });
      return;
    }
    this.setData({ saving: true, errorMessage: "" });
    try {
      await api.createTherapeuticAssessmentQualityIncident(
        this.data.selectedCaseId,
        {
          category: this.data.incidentCategoryValues[this.data.incidentCategoryIndex],
          description: this.data.incidentDescription.trim(),
          requested_resolution: this.data.requestedResolution.trim(),
        },
        `mini-quality-report-${this.data.selectedCaseId}-${Date.now()}`,
      );
      this.setData({
        incidentDescription: "",
        requestedResolution: "",
        notice: "已经收到你的说明。原记录会完整保留，处理结果会发到你的站内消息。",
      });
      await this.loadData();
    } catch (error) {
      this.setData({ errorMessage: (error && error.message) || "暂时没有提交成功，请稍后再试。" });
    } finally {
      this.setData({ saving: false });
    }
  },

  openIncident(event) {
    const item = this.data.incidents.find((entry) => entry.id === event.currentTarget.dataset.id);
    if (!item) return;
    const lines = [
      `情况类型：${item.categoryText}`,
      `希望怎样处理：${item.requested_resolution || "未填写"}`,
      `当前进度：${item.statusText}`,
    ];
    if (item.resolution_summary) lines.push(`处理回复：${item.resolution_summary}`);
    if (item.status === "resolved") lines.push(`站内消息：${item.notificationStatusText}`);
    wx.showModal({
      title: "提交进度详情",
      content: lines.join("\n"),
      showCancel: false,
      confirmText: "知道了",
    });
  },

  // 切事件条目按 ID 隔离草稿，杜绝串单
  selectIncident(event) {
    const targetId = event.currentTarget.dataset.id;
    if (this.data.selectedIncident && this.data.selectedIncident.id === targetId) return;
    this.persistCurrentIncidentDraft();
    const selectedIncident = this.data.incidents.find((item) => item.id === targetId) || null;
    const draft = this.hydrateIncidentDraft(selectedIncident);
    vibrateLight();
    this.setData({
      selectedIncident,
      ...draft,
    });
  },

  onImpactSeverityChange(event) {
    const index = Number(event.currentTarget.dataset.index !== undefined
      ? event.currentTarget.dataset.index
      : event.detail.value);
    if (!Number.isInteger(index) || index < 0 || index >= SEVERITY_VALUES.length) return;
    vibrateLight();
    this.setData({ impactSeverityIndex: index });
    this.persistCurrentIncidentDraft();
  },

  onImpactScopeChange(event) {
    const index = Number(event.currentTarget.dataset.index !== undefined
      ? event.currentTarget.dataset.index
      : event.detail.value);
    if (!Number.isInteger(index) || index < 0 || index >= SCOPE_VALUES.length) return;
    vibrateLight();
    this.setData({ impactScopeIndex: index });
    this.persistCurrentIncidentDraft();
  },

  async analyzeIncident() {
    const item = this.data.selectedIncident;
    if (!item || !this.data.canSuperviseQuality) return;
    const summary = String(this.data.impactSummary || "").trim();
    if (!summary) {
      wx.showToast({ title: "请填写立即措施与影响摘要", icon: "none" });
      return;
    }
    const parsedCount = Number(String(this.data.impactParticipantCount || "").trim());
    if (!Number.isInteger(parsedCount) || parsedCount < 1 || parsedCount > 100000) {
      wx.showToast({ title: "预计影响人数须为大于等于 1 的整数", icon: "none" });
      return;
    }
    const severity = SEVERITY_VALUES[this.data.impactSeverityIndex] || "medium";
    const affectedScope = SCOPE_VALUES[this.data.impactScopeIndex] || "single_case";

    this.setData({ saving: true, errorMessage: "" });
    try {
      await api.analyzeTherapeuticAssessmentQualityIncident(
        item.id,
        {
          expected_version: item.version,
          impact_analysis: {
            severity,
            affected_scope: affectedScope,
            affected_participant_count: parsedCount,
            immediate_action: summary,
            evidence_refs: [item.feedback_id ? `feedback:${item.feedback_id}` : `case:${item.case_id}`],
          },
        },
        `mini-quality-analysis-${item.id}-${Date.now()}`,
      );
      if (this._incidentDrafts) delete this._incidentDrafts[item.id];
      this.setData({
        ...emptyIncidentDraft(),
        ...buildResolutionActionState(item, 0),
        notice: "影响分析已保存，等待另一位督导人员独立结案。",
      });
      await this.loadData();
    } catch (error) {
      this.setData({ errorMessage: (error && error.message) || "影响分析保存失败，请重试。" });
    } finally {
      this.setData({ saving: false });
    }
  },

  onResolutionAction(event) {
    const rawValue = event && event.detail ? event.detail.value : 0;
    const actionState = buildResolutionActionState(this.data.selectedIncident, rawValue);
    this.setData(actionState);
    this.persistCurrentIncidentDraft();
  },

  resolveIncident() {
    const item = this.data.selectedIncident;
    if (!item || !this.data.canSuperviseQuality) return;
    const summary = String(this.data.resolutionSummary || "").trim();
    if (!summary) {
      wx.showToast({ title: "请填写给参与者的处理说明", icon: "none" });
      return;
    }
    const action = this.data.resolutionActionValues[this.data.resolutionActionIndex] || "no_change";
    if (action === "withdraw" && !String(item.feedback_id || "").trim()) {
      if (typeof wx !== "undefined" && typeof wx.showToast === "function") {
        wx.showToast({ title: "当前条目未绑定原反馈，仅可保留原记录并附注说明", icon: "none" });
      }
      return;
    }
    if (action === "withdraw") {
      wx.showModal({
        title: "确认撤回原反馈并通知参与者？",
        content: "撤回后原反馈将不再对参与者展示，并会发送站内说明，操作不可撤销。",
        confirmText: "确认撤回",
        success: (res) => {
          if (res.confirm) this.executeResolveIncident(item, action, summary);
        },
      });
      return;
    }
    this.executeResolveIncident(item, action, summary);
  },

  async executeResolveIncident(item, action, summary) {
    this.setData({ saving: true, errorMessage: "" });
    try {
      await api.resolveTherapeuticAssessmentQualityIncident(
        item.id,
        {
          expected_version: item.version,
          resolution_action: action,
          resolution_summary: summary,
        },
        `mini-quality-resolution-${item.id}-${Date.now()}`,
      );
      if (this._incidentDrafts) delete this._incidentDrafts[item.id];
      this.setData({
        ...emptyIncidentDraft(),
        ...buildResolutionActionState(null, 0),
        notice: action === "withdraw"
          ? "已撤回原反馈并向参与者发送站内说明。"
          : "已独立结案，并向参与者发送站内说明。",
      });
      await this.loadData();
    } catch (error) {
      this.setData({ errorMessage: (error && error.message) || "结案失败，请刷新后重试。" });
    } finally {
      this.setData({ saving: false });
    }
  },
});
