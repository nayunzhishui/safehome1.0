import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import type {
  TherapeuticAssessmentProductionGate,
  TherapeuticAssessmentQualityDimension,
  TherapeuticAssessmentQualityIncident,
  TherapeuticAssessmentQualityReview,
  TherapeuticAssessmentQualityRuntime,
  TherapeuticAssessmentReleaseGateName,
} from "../../../../shared/types/api";
import { PageHeader } from "../components/WebUi";
import { formatSafeHomeError, safeHomeApi } from "../services/safehomeApi";

type DimensionStatus = "pass" | "concern" | "not_applicable";
type DimensionDraft = Record<
  TherapeuticAssessmentQualityDimension,
  { status: DimensionStatus; note: string; evidence_ref: string }
>;
type ImpactSeverity = "low" | "medium" | "high" | "critical";
type ImpactScope = "single_case" | "same_batch_queue" | "system_rule";

interface ConfirmDialogState {
  kind: "withdraw_incident" | "discard_review_switch" | "discard_incident_switch";
  title: string;
  body: string;
  confirmLabel: string;
  danger?: boolean;
  targetId?: string;
}

const DIMENSION_LABELS: Record<TherapeuticAssessmentQualityDimension, string> = {
  question_quality: "问题是否清楚且可探索",
  evidence_sufficiency: "依据是否充分且可追溯",
  authorization: "人员与对象范围是否已授权",
  language: "表达是否尊重且非评判",
  participant_recognition: "是否保留参与者的不同理解",
  action_fit: "下一步行动是否具体且可退出",
};

const DIMENSION_STATUS_LABELS: Record<DimensionStatus, string> = {
  pass: "符合标准",
  concern: "需要修复",
  not_applicable: "不适用",
};

const DIMENSIONS = Object.keys(DIMENSION_LABELS) as TherapeuticAssessmentQualityDimension[];

const SERVICE_LEVEL_LABELS: Record<string, string> = {
  L0: "L0 支持性评估准备",
  L1: "L1 真人支持性复核",
  L2: "L2 协作式阶段性评估",
  L3: "L3 专业治疗性评估",
};

const SAMPLE_REASON_LABELS: Record<string, string> = {
  mandatory_l1: "L1 强制抽检",
  mandatory_l2: "L2 全量必检",
  mandatory_l3: "L3 全量必检",
  deterministic_sample: "按比例随机抽检",
};

const REVIEW_STATUS_LABELS: Record<string, string> = {
  pending: "待认领",
  in_review: "复核中",
  passed: "已通过",
  remediation_required: "需修复",
  closed: "已结案",
};

const INCIDENT_STATUS_LABELS: Record<string, string> = {
  reported: "已上报",
  independent_review: "待独立结案",
  resolved: "已处理",
};

const INCIDENT_CATEGORY_LABELS: Record<string, string> = {
  complaint: "参与者投诉",
  correction_request: "更正请求",
  withdrawal_request: "撤回请求",
  notification_issue: "通知异常",
  quality_review: "质量抽检转入",
};

const INCIDENT_SOURCE_LABELS: Record<string, string> = {
  participant_report: "参与者上报",
  staff_report: "工作人员上报",
  quality_sample: "抽检发现",
};

const NOTIFICATION_STATUS_LABELS: Record<string, string> = {
  pending: "待发送站内说明",
  sent: "已发送站内说明",
};

const RESOLUTION_ACTION_LABELS: Record<string, string> = {
  no_change: "保留原记录并附注双方理解",
  withdraw: "撤回原反馈",
  correct: "更正并替换原反馈",
};

const SEVERITY_LABELS: Record<string, string> = {
  low: "低",
  medium: "中",
  high: "高",
  critical: "紧急高危",
};

const AFFECTED_SCOPE_LABELS: Record<string, string> = {
  single_case: "单个个案",
  same_batch_queue: "同批队列",
  system_rule: "系统规则",
};

const RUNTIME_REASON_LABELS: Record<string, string> = {
  quality_queue_sla_exceeded: "质量抽检队列积压或超时已触发暂停保护",
};

const GATE_ITEMS: ReadonlyArray<readonly [TherapeuticAssessmentReleaseGateName, string]> = [
  ["engineering_content", "工程与内容"],
  ["human_evidence", "人工证据"],
  ["workforce_duty", "人员与值守"],
  ["privacy_recovery", "隐私与恢复"],
  ["infrastructure_release", "基础设施"],
];

const RELEASE_EVIDENCE_CATALOG: Record<string, { title: string; guide: string }> = {
  human_a0_expert_review: {
    title: "A0 专家同行评审签字",
    guide: "邀请临床或咨询心理学外部专家完成评估协议、边界说明与分流规则评审，并登记含 64 位 SHA-256 校验的生产证据。",
  },
  human_a1_cognitive_interview: {
    title: "A1 参与者认知访谈记录",
    guide: "完成真实成人参与者认知访谈，核验知情告知、问题引导与反馈可读性，并由另一位核验人复核归档。",
  },
  human_a2_low_risk_prototype: {
    title: "A2 低风险原型走查记录",
    guide: "在真实人工参与下完成低风险协作评估全流程原型走查，并留存问题修订闭环材料。",
  },
  human_a3_formative_pilot: {
    title: "A3 形成性小样本试点报告",
    guide: "汇总形成性试点阶段的过程质量、异议与无害性核查记录，经双人独立核验后登记。",
  },
  human_a4_feasibility_pilot: {
    title: "A4 可行性试点评估报告",
    guide: "提交正式可行性试点评估结论与督导意见，经独立审核人签核归档生产证据。",
  },
  workforce_t1: {
    title: "T1 初级支持人员资质与授权名单",
    guide: "登记 T1 角色资质核验、培训完成证明与有效授权范围，在生产环境由双人核验生效。",
  },
  workforce_t2: {
    title: "T2 协作评估人员资质与督导链",
    guide: "提交 T2 人员受训背景、督导绑定关系及抽检覆核安排证明。",
  },
  workforce_t3: {
    title: "T3 资深专业人员与督导资质认证",
    guide: "登记 T3 资深专业人员及独立督导的执业或学术资质材料，并由独立核验人确认。",
  },
  workforce_duty_roster: {
    title: "人工值守与响应时限排班表",
    guide: "明确 L1 / L2 复核与安全响应值守班表、交接机制及超时熔断责任人。",
  },
  privacy_multi_party: {
    title: "多人与关联账号隐私隔离核验",
    guide: "核验多人或家庭关联场景不存在默认共享或越权可见，出具双人签署的隔离核验报告。",
  },
  privacy_withdrawal: {
    title: "撤回授权与数据停止传播演练",
    guide: "在生产等价环境完成参与者撤回授权后的反馈收回与通知阻断实测并留存记录。",
  },
  privacy_stop: {
    title: "紧急熔断与暂停新受理演练",
    guide: "完成人工触发暂停新协作受理以及恢复前人工举证门槛的演练验收。",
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
    guide: "完成一次全量迁移与备份恢复实测，附恢复耗时及数据一致性校验哈希。",
  },
  infra_owner_approval: {
    title: "项目负责人正式上线签批",
    guide: "在前述各项生产证据均完成双人核验后，由项目负责人出具正式生产开放签批。",
  },
};

function mapLabel(dict: Record<string, string>, raw: string | null | undefined, fallback: string): string {
  const key = String(raw || "").trim();
  if (!key) return fallback;
  return dict[key] || fallback;
}

function describeMissingItem(key: string): { title: string; guide: string } {
  if (RELEASE_EVIDENCE_CATALOG[key]) return RELEASE_EVIDENCE_CATALOG[key];
  return {
    title: `待补门禁检查项（${key}）`,
    guide: "请依据上线发布门禁规范补齐对应的生产级核验材料并完成双人签核。",
  };
}

function formatDateTime(value: string | null | undefined): string {
  if (!value) return "时间未记录";
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  return parsed.toLocaleString("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function newDimensionDraft(): DimensionDraft {
  return Object.fromEntries(
    DIMENSIONS.map((name) => [name, { status: "pass", note: "", evidence_ref: "" }]),
  ) as DimensionDraft;
}

function draftFromReview(review: TherapeuticAssessmentQualityReview | null): {
  dimensions: DimensionDraft;
  remediation: string;
} {
  const base = newDimensionDraft();
  if (review?.dimensions) {
    for (const name of DIMENSIONS) {
      const saved = review.dimensions[name];
      if (saved) {
        base[name] = {
          status: saved.status || "pass",
          note: saved.note || "",
          evidence_ref: saved.evidence_ref || "",
        };
      }
    }
  }
  return {
    dimensions: base,
    remediation: review?.remediation_summary || "",
  };
}

function serializeReviewDraft(dimensions: DimensionDraft, remediation: string): string {
  return JSON.stringify({ dimensions, remediation: remediation.trim() });
}

export function TherapeuticAssessmentQualityWorkbench() {
  const [reviews, setReviews] = useState<TherapeuticAssessmentQualityReview[]>([]);
  const [incidents, setIncidents] = useState<TherapeuticAssessmentQualityIncident[]>([]);
  const [runtime, setRuntime] = useState<TherapeuticAssessmentQualityRuntime | null>(null);
  const [productionGate, setProductionGate] = useState<TherapeuticAssessmentProductionGate | null>(null);

  // Release gate expandable drawer state
  const [expandedGate, setExpandedGate] = useState<TherapeuticAssessmentReleaseGateName | null>(null);

  // Queue filter & selection state
  const [reviewStatusFilter, setReviewStatusFilter] = useState("");
  const [incidentStatusFilter, setIncidentStatusFilter] = useState("");
  const [selectedReviewId, setSelectedReviewId] = useState("");
  const [selectedIncidentId, setSelectedIncidentId] = useState("");

  // Quality review draft state (with baseline tracking to prevent cross-item draft leakage)
  const [dimensionDraft, setDimensionDraft] = useState<DimensionDraft>(newDimensionDraft);
  const [remediationSummary, setRemediationSummary] = useState("");
  const [reviewBaseline, setReviewBaseline] = useState(() => serializeReviewDraft(newDimensionDraft(), ""));

  // Incident impact analysis & resolution form state (no hardcoded severity/scope/count!)
  const [impactSeverity, setImpactSeverity] = useState<ImpactSeverity>("medium");
  const [impactScope, setImpactScope] = useState<ImpactScope>("single_case");
  const [impactParticipantCount, setImpactParticipantCount] = useState<string>("1");
  const [impactSummary, setImpactSummary] = useState("");
  const [resolutionSummary, setResolutionSummary] = useState("");
  const [resolutionAction, setResolutionAction] = useState<"no_change" | "withdraw">("no_change");

  // Async & feedback states
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [toast, setToast] = useState("");
  const [error, setError] = useState("");
  const [confirmDialog, setConfirmDialog] = useState<ConfirmDialogState | null>(null);

  const confirmDialogRef = useRef<HTMLDialogElement>(null);
  const selectedReviewIdRef = useRef(selectedReviewId);
  const selectedIncidentIdRef = useRef(selectedIncidentId);
  selectedReviewIdRef.current = selectedReviewId;
  selectedIncidentIdRef.current = selectedIncidentId;

  const hydrateReviewDraft = useCallback((review: TherapeuticAssessmentQualityReview | null) => {
    const hydrated = draftFromReview(review);
    setDimensionDraft(hydrated.dimensions);
    setRemediationSummary(hydrated.remediation);
    setReviewBaseline(serializeReviewDraft(hydrated.dimensions, hydrated.remediation));
  }, []);

  const resetIncidentForm = useCallback(() => {
    setImpactSeverity("medium");
    setImpactScope("single_case");
    setImpactParticipantCount("1");
    setImpactSummary("");
    setResolutionSummary("");
    setResolutionAction("no_change");
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [reviewRes, incidentRes, gateRes] = await Promise.allSettled([
        safeHomeApi.listTherapeuticAssessmentQualityReviews({ page_size: 100 }),
        safeHomeApi.listTherapeuticAssessmentQualityIncidents(),
        safeHomeApi.getTherapeuticAssessmentProductionGate(),
      ]);

      const errors: string[] = [];
      let nextReviews: TherapeuticAssessmentQualityReview[] = [];
      if (reviewRes.status === "fulfilled") {
        nextReviews = reviewRes.value.items;
        setReviews(nextReviews);
        setRuntime(reviewRes.value.runtime);
      } else {
        errors.push(formatSafeHomeError(reviewRes.reason, "抽检队列读取失败。"));
      }

      let nextIncidents: TherapeuticAssessmentQualityIncident[] = [];
      if (incidentRes.status === "fulfilled") {
        nextIncidents = incidentRes.value.items;
        setIncidents(nextIncidents);
      } else {
        errors.push(formatSafeHomeError(incidentRes.reason, "质量事件列表读取失败。"));
      }

      if (gateRes.status === "fulfilled") {
        setProductionGate(gateRes.value);
      } else {
        errors.push(formatSafeHomeError(gateRes.reason, "上线准备检查读取失败。"));
      }

      if (errors.length) {
        setError(errors.join(" "));
      }

      if (reviewRes.status === "fulfilled") {
        const currentReviewId = selectedReviewIdRef.current;
        const nextId = nextReviews.some((item) => item.id === currentReviewId)
          ? currentReviewId
          : nextReviews[0]?.id || "";
        const nextObj = nextReviews.find((item) => item.id === nextId) || null;
        setSelectedReviewId(nextId);
        hydrateReviewDraft(nextObj);
      }

      if (incidentRes.status === "fulfilled") {
        const currentIncidentId = selectedIncidentIdRef.current;
        const nextId = nextIncidents.some((item) => item.id === currentIncidentId)
          ? currentIncidentId
          : nextIncidents[0]?.id || "";
        setSelectedIncidentId(nextId);
        if (nextId !== currentIncidentId) resetIncidentForm();
      }
    } finally {
      setLoading(false);
    }
  }, [hydrateReviewDraft, resetIncidentForm]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(""), 4500);
    return () => window.clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    const dialog = confirmDialogRef.current;
    if (!dialog) return;
    if (confirmDialog) {
      if (!dialog.open) dialog.showModal();
    } else if (dialog.open) {
      dialog.close();
    }
  }, [confirmDialog]);

  const filteredReviews = useMemo(
    () => (reviewStatusFilter ? reviews.filter((item) => item.status === reviewStatusFilter) : reviews),
    [reviews, reviewStatusFilter],
  );
  const filteredIncidents = useMemo(
    () => (incidentStatusFilter ? incidents.filter((item) => item.status === incidentStatusFilter) : incidents),
    [incidents, incidentStatusFilter],
  );

  const selectedReview = useMemo(
    () => filteredReviews.find((item) => item.id === selectedReviewId) || null,
    [filteredReviews, selectedReviewId],
  );
  const selectedIncident = useMemo(
    () => filteredIncidents.find((item) => item.id === selectedIncidentId) || null,
    [filteredIncidents, selectedIncidentId],
  );

  const hasConcern = useMemo(
    () => DIMENSIONS.some((name) => dimensionDraft[name].status === "concern"),
    [dimensionDraft],
  );

  const isReviewDirty = useMemo(() => {
    if (!selectedReview || selectedReview.status !== "in_review") return false;
    return serializeReviewDraft(dimensionDraft, remediationSummary) !== reviewBaseline;
  }, [selectedReview, dimensionDraft, remediationSummary, reviewBaseline]);

  const isIncidentDirty = useMemo(() => {
    if (!selectedIncident) return false;
    if (selectedIncident.status === "reported") {
      return (
        impactSummary.trim().length > 0 ||
        impactSeverity !== "medium" ||
        impactScope !== "single_case" ||
        impactParticipantCount !== "1"
      );
    }
    if (selectedIncident.status === "independent_review") {
      return resolutionSummary.trim().length > 0 || resolutionAction !== "no_change";
    }
    return false;
  }, [selectedIncident, impactSummary, impactSeverity, impactScope, impactParticipantCount, resolutionSummary, resolutionAction]);

  const commitReviewSwitch = (nextId: string) => {
    const nextReview = reviews.find((item) => item.id === nextId) || null;
    setSelectedReviewId(nextId);
    hydrateReviewDraft(nextReview);
  };

  const requestReviewSwitch = (nextId: string) => {
    if (nextId === selectedReviewId) return;
    if (isReviewDirty) {
      setConfirmDialog({
        kind: "discard_review_switch",
        title: "当前抽检条目有未保存修改",
        body: "切换到其他抽检条目将丢弃当前尚未提交的六维评分与修复意见。是否放弃修改并切换？",
        confirmLabel: "放弃修改并切换",
        danger: true,
        targetId: nextId,
      });
      return;
    }
    commitReviewSwitch(nextId);
  };

  const commitIncidentSwitch = (nextId: string) => {
    setSelectedIncidentId(nextId);
    resetIncidentForm();
  };

  const requestIncidentSwitch = (nextId: string) => {
    if (nextId === selectedIncidentId) return;
    if (isIncidentDirty) {
      setConfirmDialog({
        kind: "discard_incident_switch",
        title: "当前质量事件有未保存填写",
        body: "切换到其他质量事件将清空当前尚未提交的影响分析或结案说明。是否放弃填写并切换？",
        confirmLabel: "放弃填写并切换",
        danger: true,
        targetId: nextId,
      });
      return;
    }
    commitIncidentSwitch(nextId);
  };

  const handleReviewFilterChange = (nextStatus: string) => {
    setReviewStatusFilter(nextStatus);
    const matching = nextStatus ? reviews.filter((item) => item.status === nextStatus) : reviews;
    if (!matching.some((item) => item.id === selectedReviewId)) {
      const first = matching[0] || null;
      setSelectedReviewId(first?.id || "");
      hydrateReviewDraft(first);
    }
  };

  const handleIncidentFilterChange = (nextStatus: string) => {
    setIncidentStatusFilter(nextStatus);
    const matching = nextStatus ? incidents.filter((item) => item.status === nextStatus) : incidents;
    if (!matching.some((item) => item.id === selectedIncidentId)) {
      setSelectedIncidentId(matching[0]?.id || "");
      resetIncidentForm();
    }
  };

  // Readiness progress summary across all 5 gates
  const readinessStats = useMemo(() => {
    if (!productionGate) return null;
    const passedGates = GATE_ITEMS.filter(([name]) => productionGate.checks[name]?.passed).length;
    const totalMissing = GATE_ITEMS.reduce(
      (sum, [name]) => sum + (productionGate.checks[name]?.missing?.length || 0),
      0,
    );
    const totalVerifiedEvidence = GATE_ITEMS.reduce(
      (sum, [name]) => sum + (productionGate.checks[name]?.evidence_ids?.length || 0),
      0,
    );
    const percent = Math.round((passedGates / GATE_ITEMS.length) * 100);
    return {
      passedGates,
      totalGates: GATE_ITEMS.length,
      totalMissing,
      totalVerifiedEvidence,
      percent,
    };
  }, [productionGate]);

  const claim = async () => {
    if (!selectedReview) return;
    setSaving(true);
    setError("");
    try {
      await safeHomeApi.claimTherapeuticAssessmentQualityReview(
        selectedReview.id,
        selectedReview.version,
        `quality-claim-${selectedReview.id}-${Date.now()}`,
      );
      setToast("已认领抽检任务，请逐项核对六维指标后提交。");
      await load();
    } catch (requestError) {
      setError(formatSafeHomeError(requestError, "认领失败，请稍后重试。"));
    } finally {
      setSaving(false);
    }
  };

  const complete = async () => {
    if (!selectedReview) return;
    setSaving(true);
    setError("");
    try {
      await safeHomeApi.completeTherapeuticAssessmentQualityReview(
        selectedReview.id,
        {
          expected_version: selectedReview.version,
          dimensions: dimensionDraft,
          decision: hasConcern ? "remediation_required" : "pass",
          remediation_summary: hasConcern ? remediationSummary.trim() : undefined,
        },
        `quality-complete-${selectedReview.id}-${Date.now()}`,
      );
      setToast(hasConcern ? "已转入修复流程，原始记录完整保留。" : "质量抽检已确认通过。");
      await load();
    } catch (requestError) {
      setError(formatSafeHomeError(requestError, "提交复核结论失败。"));
    } finally {
      setSaving(false);
    }
  };

  const parsedParticipantCount = Number(impactParticipantCount);
  const participantCountValid =
    Number.isInteger(parsedParticipantCount) && parsedParticipantCount >= 1 && parsedParticipantCount <= 100000;

  const analyzeIncident = async () => {
    if (!selectedIncident || !impactSummary.trim()) return;
    if (!participantCountValid) {
      setError("预计影响人数须为大于等于 1 的整数。");
      return;
    }
    setSaving(true);
    setError("");
    try {
      await safeHomeApi.analyzeTherapeuticAssessmentQualityIncident(
        selectedIncident.id,
        {
          expected_version: selectedIncident.version,
          impact_analysis: {
            severity: impactSeverity,
            affected_scope: impactScope,
            affected_participant_count: parsedParticipantCount,
            immediate_action: impactSummary.trim(),
            evidence_refs: [
              selectedIncident.feedback_id
                ? `feedback:${selectedIncident.feedback_id}`
                : `case:${selectedIncident.case_id}`,
            ],
          },
        },
        `quality-analysis-${selectedIncident.id}-${Date.now()}`,
      );
      setToast("影响分析已保存，等待另一位监督人员独立结案。");
      resetIncidentForm();
      await load();
    } catch (requestError) {
      setError(formatSafeHomeError(requestError, "影响分析保存失败。"));
    } finally {
      setSaving(false);
    }
  };

  const executeResolveIncident = async () => {
    if (!selectedIncident || !resolutionSummary.trim()) return;
    setSaving(true);
    setError("");
    try {
      await safeHomeApi.resolveTherapeuticAssessmentQualityIncident(
        selectedIncident.id,
        {
          expected_version: selectedIncident.version,
          resolution_action: resolutionAction,
          resolution_summary: resolutionSummary.trim(),
        },
        `quality-resolution-${selectedIncident.id}-${Date.now()}`,
      );
      setToast(
        resolutionAction === "withdraw"
          ? "已撤回原反馈并向参与者发送站内说明。"
          : "结案结果已存档，并已向参与者发送站内说明。",
      );
      resetIncidentForm();
      await load();
    } catch (requestError) {
      setError(formatSafeHomeError(requestError, "独立结案保存失败。"));
    } finally {
      setSaving(false);
    }
  };

  const requestResolveIncident = () => {
    if (!selectedIncident || !resolutionSummary.trim()) return;
    if (resolutionAction === "withdraw") {
      setConfirmDialog({
        kind: "withdraw_incident",
        title: "确认撤回原反馈并通知参与者？",
        body: `即将撤回该事件关联的原书面反馈，并向参与者发送站内说明（「${resolutionSummary.trim().slice(0, 80)}${resolutionSummary.trim().length > 80 ? "..." : ""}」）。撤回后原反馈将不再对参与者展示且操作不可撤销。`,
        confirmLabel: "确认撤回并通知",
        danger: true,
      });
      return;
    }
    void executeResolveIncident();
  };

  const handleConfirmDialog = async () => {
    if (!confirmDialog) return;
    const current = confirmDialog;
    setConfirmDialog(null);
    if (current.kind === "withdraw_incident") {
      await executeResolveIncident();
    } else if (current.kind === "discard_review_switch" && current.targetId) {
      commitReviewSwitch(current.targetId);
    } else if (current.kind === "discard_incident_switch" && current.targetId) {
      commitIncidentSwitch(current.targetId);
    }
  };

  const expandedGateMeta = expandedGate
    ? GATE_ITEMS.find(([name]) => name === expandedGate) || null
    : null;
  const expandedGateCheck =
    expandedGate && productionGate ? productionGate.checks[expandedGate] : null;

  const reviewStatusCounts = useMemo(() => {
    const counts: Record<string, number> = { "": reviews.length };
    for (const item of reviews) {
      counts[item.status] = (counts[item.status] || 0) + 1;
    }
    return counts;
  }, [reviews]);

  const incidentStatusCounts = useMemo(() => {
    const counts: Record<string, number> = { "": incidents.length };
    for (const item of incidents) {
      counts[item.status] = (counts[item.status] || 0) + 1;
    }
    return counts;
  }, [incidents]);

  return (
    <section className="dashboardShell qualityWorkbench governanceDesk" aria-labelledby="quality-title">
      <PageHeader className="dashboardHeader">
        <div>
          <h1 id="quality-title">评估质量监督</h1>
          <p className="summary">开展协作评估的六维质量抽检、问题修复跟进、投诉影响分析与独立结案，并查看上线门禁就绪状态。</p>
        </div>
        <div className="dashboardActions">
          <a className="secondaryButton" href="/research/therapeutic-assessment">
            返回协作工作台
          </a>
          <button className="primaryButton" type="button" onClick={() => void load()} disabled={loading}>
            {loading ? "同步中..." : "刷新队列"}
          </button>
        </div>
      </PageHeader>

      {runtime ? (
        <div className={`qualityRuntime ${runtime.paused ? "qualityRuntime--paused" : ""}`} role="status">
          <div className="qualityRuntimeLeft">
            <span className={`wbDot ${runtime.paused ? "wbDot--danger" : "wbDot--ok"}`} aria-hidden="true" />
            <strong>{runtime.paused ? "新协作记录已暂停受理" : "质量抽检队列运行正常"}</strong>
            {runtime.reason ? (
              <span className="wbMuted">
                {mapLabel(RUNTIME_REASON_LABELS, runtime.reason, "队列暂停保护生效中")}
              </span>
            ) : null}
          </div>
          <div className="qualityRuntimeRight wbTabular">
            <span>待处理 {runtime.pending_count} 项</span>
            <span>/</span>
            <span>已超时 {runtime.overdue_count} 项</span>
            <code className="wbPill wbPill--neutral wbMono">规则版本 {runtime.policy_version}</code>
          </div>
        </div>
      ) : null}

      {error ? (
        <div className="status error" role="alert">
          {error}
        </div>
      ) : null}

      {toast ? (
        <div className="wbToast wbToast--success wbFloatingToast" role="status">
          <span>{toast}</span>
          <button type="button" className="wbToastDismiss" onClick={() => setToast("")} aria-label="关闭通知">
            ×
          </button>
        </div>
      ) : null}

      {productionGate && readinessStats ? (
        <section className="qualityPanel productionGatePanel" aria-labelledby="production-gate-title">
          <div className="qualitySectionHeading">
            <div>
              <h2 id="production-gate-title">
                上线准备检查（{productionGate.status === "blocked" ? "尚有待补材料" : "待负责人审批"}）
              </h2>
            </div>
            <code className="wbPill wbPill--neutral wbMono">{productionGate.policy_version}</code>
          </div>

          <div className="qualityReadinessRow wbTabular">
            <span>
              总就绪度：已通过 <strong>{readinessStats.passedGates}</strong> / {readinessStats.totalGates} 项门禁（
              {readinessStats.percent}%）
            </span>
            <span>
              待补充材料共 <strong>{readinessStats.totalMissing}</strong> 项 / 已核验生产证据{" "}
              <strong>{readinessStats.totalVerifiedEvidence}</strong> 项（点击下方任一门禁卡片展开清单）
            </span>
          </div>
          <div className="qualityProgressTrack" role="progressbar" aria-valuenow={readinessStats.percent} aria-valuemin={0} aria-valuemax={100} aria-label="上线准备总就绪度">
            <span className="qualityProgressFill" style={{ width: `${readinessStats.percent}%` }} />
          </div>

          <div className="productionGateChecks" role="list">
            {GATE_ITEMS.map(([name, label]) => {
              const check = productionGate.checks[name];
              const isExpanded = expandedGate === name;
              return (
                <button
                  key={name}
                  type="button"
                  role="listitem"
                  aria-expanded={isExpanded}
                  className={`productionGateCheck ${check.passed ? "isPassed" : ""} ${isExpanded ? "isExpanded" : ""}`}
                  onClick={() => setExpandedGate((current) => (current === name ? null : name))}
                >
                  <div className="productionGateCardTop">
                    <strong>{label}</strong>
                    <span className={`wbDot ${check.passed ? "wbDot--ok" : "wbDot--warn"}`} aria-hidden="true" />
                  </div>
                  <span className="wbTabular">
                    {check.passed ? "已就绪" : `待补充 ${check.missing.length} 项`}
                  </span>
                  <span className="productionGateCardCue">{isExpanded ? "收起明细" : "查看明细"}</span>
                </button>
              );
            })}
          </div>

          {expandedGateMeta && expandedGateCheck ? (
            <div className="productionGateDrawer" aria-label={`${expandedGateMeta[1]}待补充材料明细`}>
              <div className="productionGateDrawerHeader">
                <div className="wbPillGroup">
                  <h3>{expandedGateMeta[1]}门禁核查明细</h3>
                  <span className={`wbPill ${expandedGateCheck.passed ? "wbPill--teal" : "wbPill--warn"}`}>
                    {expandedGateCheck.passed
                      ? "全部已就绪"
                      : `尚缺 ${expandedGateCheck.missing.length} 项待补充材料`}
                  </span>
                  <span className="wbPill wbPill--neutral wbTabular">
                    已双人核验 {expandedGateCheck.evidence_ids.length} 项
                  </span>
                </div>
                <button type="button" className="wbGhostBtn" onClick={() => setExpandedGate(null)}>
                  收起明细
                </button>
              </div>

              {expandedGateCheck.missing.length === 0 ? (
                <p className="wbMuted" style={{ margin: 0 }}>
                  该门禁全部检查项均已通过，当前无缺失待补材料。
                </p>
              ) : (
                <ol className="productionGateMissingList">
                  {expandedGateCheck.missing.map((itemKey, idx) => {
                    const info = describeMissingItem(itemKey);
                    return (
                      <li key={itemKey} className="productionGateMissingItem">
                        <span className="productionGateMissingIndex">{idx + 1}</span>
                        <div className="productionGateMissingBody">
                          <strong>{info.title}</strong>
                          <p>{info.guide}</p>
                        </div>
                        <span className="wbPill wbPill--warn">待补充</span>
                      </li>
                    );
                  })}
                </ol>
              )}
              <p className="wbMuted" style={{ margin: 0 }}>
                {productionGate.boundary_notice}
              </p>
            </div>
          ) : null}
        </section>
      ) : null}

      <div className="qualityColumns">
        <section className="qualityPanel" aria-labelledby="review-queue-title">
          <div className="qualitySectionHeading">
            <div>
              <h2 id="review-queue-title">六维质量抽检队列</h2>
            </div>
            <span className="wbTabular">{filteredReviews.length} 项</span>
          </div>

          <div className="wbFilterChipRow" style={{ marginBottom: "12px" }} role="group" aria-label="抽检任务状态筛选">
            {(
              [
                ["", "全部"],
                ["pending", "待认领"],
                ["in_review", "复核中"],
                ["passed", "已通过"],
                ["remediation_required", "需修复"],
              ] as const
            ).map(([statusKey, label]) => (
              <button
                key={statusKey || "all"}
                type="button"
                className={`wbFilterChip ${reviewStatusFilter === statusKey ? "isActive" : ""}`}
                onClick={() => handleReviewFilterChange(statusKey)}
              >
                <span>{label}</span>
                <span className="wbTabular">{reviewStatusCounts[statusKey] || 0}</span>
              </button>
            ))}
          </div>

          {loading ? <p className="wbMuted">正在读取抽检队列...</p> : null}
          {!loading && !filteredReviews.length ? (
            <p className="emptyCopy">
              {reviews.length ? "当前筛选状态下没有抽检任务。" : "当前权限范围内没有待抽检任务。"}
            </p>
          ) : null}

          <div className="qualityList" role="list">
            {filteredReviews.map((item) => {
              const isSelected = selectedReviewId === item.id;
              return (
                <button
                  key={item.id}
                  className={`wbListRow ${isSelected ? "isActive" : ""}`}
                  type="button"
                  onClick={() => requestReviewSwitch(item.id)}
                  aria-pressed={isSelected}
                >
                  <div className="wbListRowTop">
                    <span className="wbListRowTitle">
                      <span
                        className={`wbDot ${
                          item.overdue
                            ? "wbDot--danger"
                            : item.status === "passed"
                              ? "wbDot--ok"
                              : item.status === "remediation_required"
                                ? "wbDot--warn"
                                : "wbDot--neutral"
                        }`}
                        aria-hidden="true"
                      />
                      <span>{item.assessment_question || "协作评估记录"}</span>
                    </span>
                    <span className={`wbPill ${item.overdue ? "wbPill--danger" : "wbPill--neutral"}`}>
                      {item.overdue ? "已超时" : "时限内"}
                    </span>
                  </div>
                  <div className="wbListRowMeta">
                    <span>
                      {mapLabel(SERVICE_LEVEL_LABELS, item.service_level, item.service_level)} /{" "}
                      {mapLabel(REVIEW_STATUS_LABELS, item.status, "处理中")}
                    </span>
                    <span>截止 {formatDateTime(item.due_at)}</span>
                  </div>
                </button>
              );
            })}
          </div>

          {selectedReview ? (
            <div className="qualityDetail">
              <div className="qualityDetailHeader">
                <div className="wbPillGroup">
                  <span className="wbPill wbPill--teal">
                    {mapLabel(SERVICE_LEVEL_LABELS, selectedReview.service_level, selectedReview.service_level)}
                  </span>
                  <span className="wbPill wbPill--neutral">
                    {mapLabel(SAMPLE_REASON_LABELS, selectedReview.sample_reason, "常规质量抽检")}
                  </span>
                  <span className="wbMuted wbTabular">截止时间：{formatDateTime(selectedReview.due_at)}</span>
                </div>
                <a
                  className="wbTonalBtn"
                  href={`/research/therapeutic-assessment?case_id=${encodeURIComponent(selectedReview.case_id)}`}
                >
                  去协作工作台查看个案
                </a>
              </div>

              {selectedReview.status === "pending" ? (
                <button className="primaryButton" type="button" onClick={() => void claim()} disabled={saving}>
                  认领抽检任务
                </button>
              ) : null}

              {selectedReview.status === "in_review" ? (
                <>
                  <div className="qualityDimensions">
                    {DIMENSIONS.map((name) => {
                      const entry = dimensionDraft[name];
                      return (
                        <fieldset key={name} className="qualityDimension">
                          <legend>{DIMENSION_LABELS[name]}</legend>
                          <label>
                            评估结论
                            <select
                              value={entry.status}
                              onChange={(event) =>
                                setDimensionDraft((current) => ({
                                  ...current,
                                  [name]: {
                                    ...current[name],
                                    status: event.target.value as DimensionStatus,
                                  },
                                }))
                              }
                            >
                              <option value="pass">符合标准</option>
                              <option value="concern">需要修复</option>
                              <option value="not_applicable">不适用</option>
                            </select>
                          </label>
                          {entry.status === "concern" ? (
                            <div className="qualityDimensionInputs">
                              <label>
                                问题说明
                                <input
                                  value={entry.note}
                                  onChange={(event) =>
                                    setDimensionDraft((current) => ({
                                      ...current,
                                      [name]: { ...current[name], note: event.target.value },
                                    }))
                                  }
                                />
                              </label>
                              <label>
                                依据引用
                                <input
                                  value={entry.evidence_ref}
                                  onChange={(event) =>
                                    setDimensionDraft((current) => ({
                                      ...current,
                                      [name]: { ...current[name], evidence_ref: event.target.value },
                                    }))
                                  }
                                />
                              </label>
                            </div>
                          ) : null}
                        </fieldset>
                      );
                    })}
                  </div>
                  {hasConcern ? (
                    <label className="qualityTextField">
                      修复意见
                      <textarea
                        value={remediationSummary}
                        onChange={(event) => setRemediationSummary(event.target.value)}
                        placeholder="写明具体问题及建议修复方向"
                      />
                    </label>
                  ) : null}
                  <button
                    className="primaryButton"
                    type="button"
                    onClick={() => void complete()}
                    disabled={saving || (hasConcern && !remediationSummary.trim())}
                  >
                    {hasConcern ? "提交并转入修复流程" : "确认抽检通过"}
                  </button>
                </>
              ) : null}

              {selectedReview.status === "passed" || selectedReview.status === "remediation_required" ? (
                <div className="qualityReadonlyDims" aria-label="已完成六维抽检结论">
                  {DIMENSIONS.map((name) => {
                    const entry = selectedReview.dimensions?.[name];
                    const st: DimensionStatus = entry?.status || "pass";
                    return (
                      <div key={name} className="qualityReadonlyDimRow">
                        <span>{DIMENSION_LABELS[name]}</span>
                        <div className="wbPillGroup">
                          <span
                            className={`wbPill ${
                              st === "concern" ? "wbPill--warn" : st === "pass" ? "wbPill--teal" : "wbPill--neutral"
                            }`}
                          >
                            {DIMENSION_STATUS_LABELS[st]}
                          </span>
                          {entry?.note ? <span className="wbMuted">{entry.note}</span> : null}
                        </div>
                      </div>
                    );
                  })}
                  {selectedReview.remediation_summary ? (
                    <div className="wbSoftBand">
                      <strong>修复意见归档</strong>
                      <p style={{ margin: 0 }}>{selectedReview.remediation_summary}</p>
                    </div>
                  ) : null}
                </div>
              ) : null}
            </div>
          ) : null}
        </section>

        <section className="qualityPanel" aria-labelledby="incident-title">
          <div className="qualitySectionHeading">
            <div>
              <h2 id="incident-title">异议与质量事件处理</h2>
            </div>
            <span className="wbTabular">{filteredIncidents.length} 项</span>
          </div>

          <div className="wbFilterChipRow" style={{ marginBottom: "12px" }} role="group" aria-label="质量事件状态筛选">
            {(
              [
                ["", "全部"],
                ["reported", "已上报"],
                ["independent_review", "待独立结案"],
                ["resolved", "已处理"],
              ] as const
            ).map(([statusKey, label]) => (
              <button
                key={statusKey || "all"}
                type="button"
                className={`wbFilterChip ${incidentStatusFilter === statusKey ? "isActive" : ""}`}
                onClick={() => handleIncidentFilterChange(statusKey)}
              >
                <span>{label}</span>
                <span className="wbTabular">{incidentStatusCounts[statusKey] || 0}</span>
              </button>
            ))}
          </div>

          {!loading && !filteredIncidents.length ? (
            <p className="emptyCopy">
              {incidents.length ? "当前筛选状态下没有质量事件。" : "当前权限范围内没有待处理的质量事件。"}
            </p>
          ) : null}

          <div className="qualityList" role="list">
            {filteredIncidents.map((item) => {
              const isSelected = selectedIncidentId === item.id;
              return (
                <button
                  key={item.id}
                  className={`wbListRow ${isSelected ? "isActive" : ""}`}
                  type="button"
                  onClick={() => requestIncidentSwitch(item.id)}
                  aria-pressed={isSelected}
                >
                  <div className="wbListRowTop">
                    <span className="wbListRowTitle">
                      <span
                        className={`wbDot ${
                          item.status === "reported"
                            ? "wbDot--danger"
                            : item.status === "independent_review"
                              ? "wbDot--warn"
                              : "wbDot--ok"
                        }`}
                        aria-hidden="true"
                      />
                      <span>{mapLabel(INCIDENT_CATEGORY_LABELS, item.category, "质量事件")}</span>
                    </span>
                    <span className="wbPill wbPill--neutral">
                      {mapLabel(INCIDENT_STATUS_LABELS, item.status, "处理中")}
                    </span>
                  </div>
                  <p className="wbListRowExcerpt">{item.description}</p>
                  <div className="wbListRowMeta">
                    <span>{mapLabel(INCIDENT_SOURCE_LABELS, item.source_type, "事件上报")}</span>
                    <span>{formatDateTime(item.created_at)}</span>
                  </div>
                </button>
              );
            })}
          </div>

          {selectedIncident ? (
            <div className="qualityDetail">
              <div className="qualityDetailHeader">
                <div className="wbPillGroup">
                  <span className="wbPill wbPill--warn">
                    {mapLabel(INCIDENT_CATEGORY_LABELS, selectedIncident.category, "质量事件")}
                  </span>
                  <span className="wbPill wbPill--neutral">
                    {mapLabel(INCIDENT_STATUS_LABELS, selectedIncident.status, "处理中")}
                  </span>
                </div>
                <a
                  className="wbTonalBtn"
                  href={`/research/therapeutic-assessment?case_id=${encodeURIComponent(selectedIncident.case_id)}`}
                >
                  去协作工作台查看个案
                </a>
              </div>

              <div className="wbSoftBand">
                <strong>诉求与期望处理方式</strong>
                <p style={{ margin: 0 }}>{selectedIncident.requested_resolution}</p>
              </div>

              {selectedIncident.status !== "reported" &&
              selectedIncident.impact_analysis &&
              Object.keys(selectedIncident.impact_analysis).length > 0 ? (
                <div className="qualityImpactSummary" aria-label="已记录影响分析">
                  <strong>已登记影响分析</strong>
                  <div className="wbPillGroup wbTabular">
                    <span className="wbPill wbPill--neutral">
                      严重度：
                      {mapLabel(SEVERITY_LABELS, String(selectedIncident.impact_analysis.severity || ""), "中")}
                    </span>
                    <span className="wbPill wbPill--neutral">
                      影响范围：
                      {mapLabel(
                        AFFECTED_SCOPE_LABELS,
                        String(selectedIncident.impact_analysis.affected_scope || ""),
                        "单个个案",
                      )}
                    </span>
                    <span className="wbPill wbPill--neutral">
                      预计影响人数：{Number(selectedIncident.impact_analysis.affected_participant_count || 1)} 人
                    </span>
                  </div>
                  {selectedIncident.impact_analysis.immediate_action ? (
                    <p style={{ margin: 0 }}>
                      应急措施：{String(selectedIncident.impact_analysis.immediate_action)}
                    </p>
                  ) : null}
                </div>
              ) : null}

              {selectedIncident.status === "reported" ? (
                <>
                  <div className="qualityImpactGrid" aria-label="影响评估参数">
                    <label className="wbFormField">
                      <span>严重度</span>
                      <select
                        value={impactSeverity}
                        onChange={(event) => setImpactSeverity(event.target.value as ImpactSeverity)}
                      >
                        <option value="low">低（局部措辞或一般体验偏差）</option>
                        <option value="medium">中（单案内容需修订或补说明）</option>
                        <option value="high">高（涉及误导、隐私或群体风险）</option>
                        <option value="critical">紧急高危（需立即熔断止损）</option>
                      </select>
                    </label>
                    <label className="wbFormField">
                      <span>影响范围</span>
                      <select
                        value={impactScope}
                        onChange={(event) => setImpactScope(event.target.value as ImpactScope)}
                      >
                        <option value="single_case">单个个案</option>
                        <option value="same_batch_queue">同批队列</option>
                        <option value="system_rule">系统规则</option>
                      </select>
                    </label>
                    <label className="wbFormField">
                      <span>预计影响人数</span>
                      <input
                        type="number"
                        min={1}
                        step={1}
                        value={impactParticipantCount}
                        onChange={(event) => setImpactParticipantCount(event.target.value)}
                      />
                    </label>
                  </div>

                  <label className="qualityTextField">
                    应急措施与影响分析
                    <textarea
                      value={impactSummary}
                      onChange={(event) => setImpactSummary(event.target.value)}
                      placeholder="写明核查结论、已采取的即时止损措施与后续建议"
                    />
                  </label>
                  <button
                    className="primaryButton"
                    type="button"
                    onClick={() => void analyzeIncident()}
                    disabled={saving || !impactSummary.trim() || !participantCountValid}
                  >
                    保存影响分析
                  </button>
                </>
              ) : null}

              {selectedIncident.status === "independent_review" ? (
                <>
                  <label className="wbFormField">
                    <span>处理方式</span>
                    <select
                      value={resolutionAction}
                      onChange={(event) => setResolutionAction(event.target.value as "no_change" | "withdraw")}
                    >
                      <option value="no_change">保留原记录并附注双方理解</option>
                      <option value="withdraw">撤回原反馈</option>
                    </select>
                  </label>
                  <label className="qualityTextField">
                    向参与者说明处理结果
                    <textarea
                      value={resolutionSummary}
                      onChange={(event) => setResolutionSummary(event.target.value)}
                      placeholder="请使用尊重、非评判的语言向参与者说明核查结果与后续安排"
                    />
                  </label>
                  <button
                    className={resolutionAction === "withdraw" ? "wbDangerBtn" : "primaryButton"}
                    type="button"
                    onClick={requestResolveIncident}
                    disabled={saving || !resolutionSummary.trim()}
                  >
                    {resolutionAction === "withdraw" ? "撤回原反馈并通知参与者" : "独立结案并发送通知"}
                  </button>
                </>
              ) : null}

              {selectedIncident.status === "resolved" ? (
                <div className="qualityResolution">
                  <strong>
                    已完成结案（
                    {mapLabel(RESOLUTION_ACTION_LABELS, selectedIncident.resolution_action, "已归档处理")}）
                  </strong>
                  <p>{selectedIncident.resolution_summary}</p>
                  <small>
                    站内通知状态：
                    {mapLabel(NOTIFICATION_STATUS_LABELS, selectedIncident.notification_status, "已处理")}
                  </small>
                </div>
              ) : null}
            </div>
          ) : null}
        </section>
      </div>

      <dialog
        ref={confirmDialogRef}
        className="wbNativeConfirm"
        aria-labelledby="quality-confirm-title"
        onCancel={(event) => {
          if (saving) event.preventDefault();
          else setConfirmDialog(null);
        }}
      >
        {confirmDialog ? (
          <>
            <h2 id="quality-confirm-title">{confirmDialog.title}</h2>
            <p>{confirmDialog.body}</p>
            <div className="wbModalActions">
              <button
                type="button"
                className="secondaryButton"
                disabled={saving}
                onClick={() => setConfirmDialog(null)}
              >
                返回
              </button>
              <button
                type="button"
                className={confirmDialog.danger ? "wbDangerBtn" : "primaryButton"}
                disabled={saving}
                onClick={() => void handleConfirmDialog()}
              >
                {confirmDialog.confirmLabel}
              </button>
            </div>
          </>
        ) : null}
      </dialog>
    </section>
  );
}
