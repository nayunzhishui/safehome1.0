// Author: Antigravity | Date: 2026-12-14 | Tool created by Antigravity
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import type {
  TherapeuticAssessmentProductionGate,
  TherapeuticAssessmentQualityDimension,
  TherapeuticAssessmentQualityReview,
  TherapeuticAssessmentQualityRuntime,
  TherapeuticAssessmentReleaseGateName,
} from "../../../../shared/types/api";
import {
  WbKpiCard,
  WbPaginationBar,
  WbSegmentedTabs,
  useWorkbenchShortcuts,
  type WbSegmentedOption,
} from "../components/admin/WorkbenchPrimitives";
import { PageHeader } from "../components/WebUi";
import { AppLink } from "../router";
import {
  TA_QUALITY_LIMITS,
  createIdempotencyKey,
  DomainApiError,
  taQualityWorkbenchApi,
  type TaQualityDimensionEntry,
  type TaQualityDimensionStatus,
  type TaQualityImpactScope,
  type TaQualityImpactSeverity,
  type TaQualityIncidentItem,
  type TaQualityResolutionAction,
} from "../services/domains/taQualityWorkbenchApi";

type DimensionDraft = Record<TherapeuticAssessmentQualityDimension, TaQualityDimensionEntry>;
type ReviewStatusFilter = "" | "pending" | "in_review" | "passed" | "remediation_required";
type IncidentStatusFilter = "" | "reported" | "independent_review" | "resolved";

interface StructuredErrorState {
  status: number;
  code: string;
  message: string;
}

interface ConfirmDialogState {
  kind:
    | "withdraw_incident"
    | "discard_review_switch"
    | "discard_review_filter"
    | "discard_review_page"
    | "discard_incident_switch"
    | "discard_incident_filter"
    | "discard_incident_page";
  title: string;
  body: string;
  confirmLabel: string;
  danger?: boolean;
  targetId?: string;
  targetFilter?: string;
  targetPage?: number;
}

interface StableKeySlot {
  signature: string;
  key: string;
}

const PAGE_SIZE = 20;
const ADMIN_REFRESH_EVENT = "safehome:admin-refresh";

const DIMENSION_LABELS: Record<TherapeuticAssessmentQualityDimension, string> = {
  question_quality: "问题是否清楚且可探索",
  evidence_sufficiency: "依据是否充分且可追溯",
  authorization: "人员与对象范围是否已授权",
  language: "表达是否尊重且非评判",
  participant_recognition: "是否保留参与者的不同理解",
  action_fit: "下一步行动是否具体且可退出",
};

const DIMENSION_STATUS_LABELS: Record<TaQualityDimensionStatus, string> = {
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
  high: "高危",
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

function classifyApiError(error: unknown, fallback: string): StructuredErrorState {
  if (error instanceof DomainApiError) {
    if (error.status === 401) {
      return {
        status: 401,
        code: error.code,
        message: "当前登录会话已失效或尚未认证，请重新登录后继续操作。",
      };
    }
    if (error.status === 403) {
      return {
        status: 403,
        code: error.code,
        message: error.message || "当前账号暂无评估质量监督权限，请联系督导或管理员核对授权范围。",
      };
    }
    return {
      status: error.status,
      code: error.code,
      message: error.message || fallback,
    };
  }
  return {
    status: 0,
    code: "unknown_error",
    message: error instanceof Error && error.message ? error.message : fallback,
  };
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

function incidentHasFeedback(incident: TaQualityIncidentItem | null): boolean {
  if (!incident) return false;
  if (incident.has_feedback === false) return false;
  return Boolean(incident.feedback_id);
}

function getIncidentSeverity(incident: TaQualityIncidentItem | null): string {
  const raw = incident?.impact_analysis?.severity;
  return typeof raw === "string" ? raw.trim().toLowerCase() : "";
}

function severityPillClass(severity: string): string {
  if (severity === "critical" || severity === "high") return "wbPill--danger";
  if (severity === "medium") return "wbPill--warn";
  return "wbPill--neutral";
}

function getOrCreateStableKey(
  slotRef: { current: StableKeySlot | null },
  prefix: string,
  signature: string,
): string {
  if (slotRef.current && slotRef.current.signature === signature) {
    return slotRef.current.key;
  }
  const key = createIdempotencyKey(prefix);
  slotRef.current = { signature, key };
  return key;
}

export function TherapeuticAssessmentQualityWorkbench() {
  const [reviews, setReviews] = useState<TherapeuticAssessmentQualityReview[]>([]);
  const [reviewsTotal, setReviewsTotal] = useState(0);
  const [incidents, setIncidents] = useState<TaQualityIncidentItem[]>([]);
  const [incidentsTotal, setIncidentsTotal] = useState(0);
  const [runtime, setRuntime] = useState<TherapeuticAssessmentQualityRuntime | null>(null);
  const [productionGate, setProductionGate] = useState<TherapeuticAssessmentProductionGate | null>(null);

  const [expandedGate, setExpandedGate] = useState<TherapeuticAssessmentReleaseGateName | null>(null);

  // Server-side filters & pagination
  const [reviewStatusFilter, setReviewStatusFilter] = useState<ReviewStatusFilter>("");
  const [reviewPage, setReviewPage] = useState(1);
  const [incidentStatusFilter, setIncidentStatusFilter] = useState<IncidentStatusFilter>("");
  const [incidentPage, setIncidentPage] = useState(1);

  const [selectedReviewId, setSelectedReviewId] = useState("");
  const [selectedIncidentId, setSelectedIncidentId] = useState("");
  const [activeShortcutPane, setActiveShortcutPane] = useState<"reviews" | "incidents">("reviews");

  // Six-dimension review draft state (protected across refreshes and cross-pane operations)
  const [dimensionDraft, setDimensionDraft] = useState<DimensionDraft>(newDimensionDraft);
  const [remediationSummary, setRemediationSummary] = useState("");
  const [reviewBaseline, setReviewBaseline] = useState(() => serializeReviewDraft(newDimensionDraft(), ""));
  const [reviewVersionSyncNotice, setReviewVersionSyncNotice] = useState("");
  const [reviewConflict, setReviewConflict] = useState<StructuredErrorState | null>(null);

  // Incident analysis & resolution form state
  const [impactSeverity, setImpactSeverity] = useState<TaQualityImpactSeverity>("medium");
  const [impactScope, setImpactScope] = useState<TaQualityImpactScope>("single_case");
  const [impactParticipantCount, setImpactParticipantCount] = useState("1");
  const [impactSummary, setImpactSummary] = useState("");
  const [resolutionAction, setResolutionAction] = useState<TaQualityResolutionAction>("no_change");
  const [resolutionSummary, setResolutionSummary] = useState("");
  const [replacementFeedbackId, setReplacementFeedbackId] = useState("");
  const [incidentConflict, setIncidentConflict] = useState<StructuredErrorState | null>(null);

  // Loading & error states
  const [reviewsLoading, setReviewsLoading] = useState(true);
  const [incidentsLoading, setIncidentsLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [toast, setToast] = useState("");
  const [reviewsError, setReviewsError] = useState<StructuredErrorState | null>(null);
  const [incidentsError, setIncidentsError] = useState<StructuredErrorState | null>(null);
  const [gateError, setGateError] = useState<StructuredErrorState | null>(null);
  const [actionError, setActionError] = useState<StructuredErrorState | null>(null);
  const [confirmDialog, setConfirmDialog] = useState<ConfirmDialogState | null>(null);

  // Refs for stale-response guards, aborts, draft preservation, and stable idempotency keys
  const confirmDialogRef = useRef<HTMLDialogElement>(null);
  const reviewReqSeqRef = useRef(0);
  const reviewAbortRef = useRef<AbortController | null>(null);
  const incidentReqSeqRef = useRef(0);
  const incidentAbortRef = useRef<AbortController | null>(null);
  const gateReqSeqRef = useRef(0);
  const gateAbortRef = useRef<AbortController | null>(null);

  const selectedReviewIdRef = useRef(selectedReviewId);
  const selectedIncidentIdRef = useRef(selectedIncidentId);
  const isReviewDirtyRef = useRef(false);
  const isIncidentDirtyRef = useRef(false);
  const draftBaseVersionRef = useRef<number | null>(null);

  const claimKeyRef = useRef<StableKeySlot | null>(null);
  const completeKeyRef = useRef<StableKeySlot | null>(null);
  const analyzeKeyRef = useRef<StableKeySlot | null>(null);
  const resolveKeyRef = useRef<StableKeySlot | null>(null);

  selectedReviewIdRef.current = selectedReviewId;
  selectedIncidentIdRef.current = selectedIncidentId;

  const hydrateReviewDraft = useCallback((review: TherapeuticAssessmentQualityReview | null) => {
    const hydrated = draftFromReview(review);
    setDimensionDraft(hydrated.dimensions);
    setRemediationSummary(hydrated.remediation);
    setReviewBaseline(serializeReviewDraft(hydrated.dimensions, hydrated.remediation));
    draftBaseVersionRef.current = review?.version ?? null;
    setReviewVersionSyncNotice("");
    setReviewConflict(null);
  }, []);

  const resetIncidentForm = useCallback(() => {
    setImpactSeverity("medium");
    setImpactScope("single_case");
    setImpactParticipantCount("1");
    setImpactSummary("");
    setResolutionAction("no_change");
    setResolutionSummary("");
    setReplacementFeedbackId("");
    setIncidentConflict(null);
  }, []);

  const loadReviews = useCallback(
    async (options: { preserveDirtyDraft?: boolean; forceHydrate?: boolean } = {}) => {
      const { preserveDirtyDraft = true, forceHydrate = false } = options;
      const reqSeq = ++reviewReqSeqRef.current;
      reviewAbortRef.current?.abort();
      const controller = new AbortController();
      reviewAbortRef.current = controller;

      setReviewsLoading(true);
      setReviewsError(null);

      try {
        const res = await taQualityWorkbenchApi.listReviews(
          {
            status: reviewStatusFilter || undefined,
            page: reviewPage,
            page_size: PAGE_SIZE,
          },
          { signal: controller.signal },
        );
        if (reqSeq !== reviewReqSeqRef.current) return false;

        const nextReviews = Array.isArray(res.items) ? res.items : [];
        setReviews(nextReviews);
        setReviewsTotal(Number(res.total ?? nextReviews.length));
        setRuntime(res.runtime || null);

        const currentId = selectedReviewIdRef.current;
        const matchedCurrent = nextReviews.find((item) => item.id === currentId) || null;
        const nextObj = matchedCurrent || nextReviews[0] || null;
        const nextId = nextObj?.id || "";

        if (
          preserveDirtyDraft &&
          !forceHydrate &&
          matchedCurrent &&
          isReviewDirtyRef.current
        ) {
          // Keep current unsaved 6-dimension draft intact across refresh / cross-pane reload.
          if (matchedCurrent.status !== "in_review") {
            setReviewVersionSyncNotice(
              `远端抽检任务状态已变更为「${mapLabel(REVIEW_STATUS_LABELS, matchedCurrent.status, matchedCurrent.status)}」（版本 v${matchedCurrent.version}）。当前未提交的六维草稿暂为保留，请核对后决定是否同步远端结果。`,
            );
          } else if (
            draftBaseVersionRef.current !== null &&
            matchedCurrent.version !== draftBaseVersionRef.current
          ) {
            setReviewVersionSyncNotice(
              `远端抽检任务已更新至版本 v${matchedCurrent.version}。当前未提交的六维草稿已为您保留，请核对后再提交或同步远端版本。`,
            );
          }
          setSelectedReviewId(matchedCurrent.id);
        } else {
          setSelectedReviewId(nextId);
          hydrateReviewDraft(nextObj);
        }
        return true;
      } catch (caught) {
        if (caught instanceof DomainApiError && caught.code === "aborted") return false;
        if (reqSeq !== reviewReqSeqRef.current) return false;
        setReviewsError(classifyApiError(caught, "质量抽检队列读取失败。"));
        return false;
      } finally {
        if (reqSeq === reviewReqSeqRef.current) {
          setReviewsLoading(false);
        }
      }
    },
    [hydrateReviewDraft, reviewPage, reviewStatusFilter],
  );

  const loadIncidents = useCallback(
    async (options: { preserveDirtyForm?: boolean } = {}) => {
      const { preserveDirtyForm = true } = options;
      const reqSeq = ++incidentReqSeqRef.current;
      incidentAbortRef.current?.abort();
      const controller = new AbortController();
      incidentAbortRef.current = controller;

      setIncidentsLoading(true);
      setIncidentsError(null);

      try {
        const res = await taQualityWorkbenchApi.listIncidents(
          {
            status: incidentStatusFilter || undefined,
            limit: PAGE_SIZE,
            offset: (incidentPage - 1) * PAGE_SIZE,
          },
          { signal: controller.signal },
        );
        if (reqSeq !== incidentReqSeqRef.current) return false;

        const nextIncidents = Array.isArray(res.items) ? res.items : [];
        setIncidents(nextIncidents);
        setIncidentsTotal(Number(res.total ?? res.count ?? nextIncidents.length));

        const currentId = selectedIncidentIdRef.current;
        const matched = nextIncidents.find((item) => item.id === currentId) || null;
        const nextObj = matched || nextIncidents[0] || null;
        const nextId = nextObj?.id || "";

        setSelectedIncidentId(nextId);
        if (!matched || !preserveDirtyForm || !isIncidentDirtyRef.current) {
          if (nextId !== currentId) {
            resetIncidentForm();
          }
        }
        return true;
      } catch (caught) {
        if (caught instanceof DomainApiError && caught.code === "aborted") return false;
        if (reqSeq !== incidentReqSeqRef.current) return false;
        setIncidentsError(classifyApiError(caught, "质量事件列表读取失败。"));
        return false;
      } finally {
        if (reqSeq === incidentReqSeqRef.current) {
          setIncidentsLoading(false);
        }
      }
    },
    [incidentPage, incidentStatusFilter, resetIncidentForm],
  );

  const loadProductionGate = useCallback(async () => {
    const reqSeq = ++gateReqSeqRef.current;
    gateAbortRef.current?.abort();
    const controller = new AbortController();
    gateAbortRef.current = controller;

    setGateError(null);
    try {
      const gate = await taQualityWorkbenchApi.getProductionGate({ signal: controller.signal });
      if (reqSeq !== gateReqSeqRef.current) return false;
      setProductionGate(gate);
      return true;
    } catch (caught) {
      if (caught instanceof DomainApiError && caught.code === "aborted") return false;
      if (reqSeq !== gateReqSeqRef.current) return false;
      setGateError(classifyApiError(caught, "上线准备门禁检查读取失败。"));
      return false;
    }
  }, []);

  const refreshAll = useCallback(
    async (showFeedback = false) => {
      setActionError(null);
      const [reviewsOk, incidentsOk, gateOk] = await Promise.all([
        loadReviews({ preserveDirtyDraft: true }),
        loadIncidents({ preserveDirtyForm: true }),
        loadProductionGate(),
      ]);
      if (showFeedback && reviewsOk && incidentsOk && gateOk) {
        setToast("抽检队列、质量事件与上线门禁已同步最新状态。");
      }
    },
    [loadIncidents, loadProductionGate, loadReviews],
  );

  useEffect(() => {
    void loadReviews({ preserveDirtyDraft: true });
    return () => {
      reviewAbortRef.current?.abort();
    };
  }, [loadReviews]);

  useEffect(() => {
    void loadIncidents({ preserveDirtyForm: true });
    return () => {
      incidentAbortRef.current?.abort();
    };
  }, [loadIncidents]);

  useEffect(() => {
    void loadProductionGate();
    return () => {
      gateAbortRef.current?.abort();
    };
  }, [loadProductionGate]);

  useEffect(() => {
    const onGlobalRefresh = () => {
      void refreshAll(false);
    };
    window.addEventListener(ADMIN_REFRESH_EVENT, onGlobalRefresh);
    return () => window.removeEventListener(ADMIN_REFRESH_EVENT, onGlobalRefresh);
  }, [refreshAll]);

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

  const selectedReview = useMemo(
    () => reviews.find((item) => item.id === selectedReviewId) || null,
    [reviews, selectedReviewId],
  );
  const selectedIncident = useMemo(
    () => incidents.find((item) => item.id === selectedIncidentId) || null,
    [incidents, selectedIncidentId],
  );

  const selectedIncidentCanModifyFeedback = useMemo(
    () => incidentHasFeedback(selectedIncident),
    [selectedIncident],
  );

  // W20b closure: automatically reset resolution action when selected incident lacks feedback_id.
  useEffect(() => {
    if (!selectedIncidentCanModifyFeedback && resolutionAction !== "no_change") {
      setResolutionAction("no_change");
      setReplacementFeedbackId("");
    }
  }, [selectedIncident?.id, selectedIncidentCanModifyFeedback, resolutionAction]);

  const hasConcern = useMemo(
    () => DIMENSIONS.some((name) => dimensionDraft[name].status === "concern"),
    [dimensionDraft],
  );

  const missingConcernDetails = useMemo(
    () =>
      DIMENSIONS.some(
        (name) =>
          dimensionDraft[name].status === "concern" &&
          (!dimensionDraft[name].note.trim() || !dimensionDraft[name].evidence_ref.trim()),
      ),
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
      return (
        resolutionSummary.trim().length > 0 ||
        resolutionAction !== "no_change" ||
        replacementFeedbackId.trim().length > 0
      );
    }
    return false;
  }, [
    selectedIncident,
    impactSummary,
    impactSeverity,
    impactScope,
    impactParticipantCount,
    resolutionSummary,
    resolutionAction,
    replacementFeedbackId,
  ]);

  isReviewDirtyRef.current = isReviewDirty;
  isIncidentDirtyRef.current = isIncidentDirty;

  const commitReviewSwitch = useCallback(
    (nextId: string) => {
      const nextReview = reviews.find((item) => item.id === nextId) || null;
      setSelectedReviewId(nextId);
      setActiveShortcutPane("reviews");
      hydrateReviewDraft(nextReview);
    },
    [hydrateReviewDraft, reviews],
  );

  const requestReviewSwitch = useCallback(
    (nextId: string) => {
      if (nextId === selectedReviewId) {
        setActiveShortcutPane("reviews");
        return;
      }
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
    },
    [commitReviewSwitch, isReviewDirty, selectedReviewId],
  );

  const commitIncidentSwitch = useCallback(
    (nextId: string) => {
      setSelectedIncidentId(nextId);
      setActiveShortcutPane("incidents");
      resetIncidentForm();
    },
    [resetIncidentForm],
  );

  const requestIncidentSwitch = useCallback(
    (nextId: string) => {
      if (nextId === selectedIncidentId) {
        setActiveShortcutPane("incidents");
        return;
      }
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
    },
    [commitIncidentSwitch, isIncidentDirty, selectedIncidentId],
  );

  const handleReviewFilterChange = useCallback(
    (nextStatus: ReviewStatusFilter) => {
      if (nextStatus === reviewStatusFilter) return;
      if (isReviewDirty) {
        setConfirmDialog({
          kind: "discard_review_filter",
          title: "切换筛选将放弃未保存的六维草稿",
          body: "当前抽检条目有未提交的六维复核草稿，切换状态筛选后将重新加载队列并放弃该草稿。是否继续？",
          confirmLabel: "放弃草稿并筛选",
          danger: true,
          targetFilter: nextStatus,
        });
        return;
      }
      setReviewStatusFilter(nextStatus);
      setReviewPage(1);
    },
    [isReviewDirty, reviewStatusFilter],
  );

  const handleReviewPageChange = useCallback(
    (nextPage: number) => {
      if (nextPage === reviewPage) return;
      if (isReviewDirty) {
        setConfirmDialog({
          kind: "discard_review_page",
          title: "翻页将放弃未保存的六维草稿",
          body: "当前抽检条目有未提交的六维复核草稿，翻页后将加载其他抽检任务并放弃该草稿。是否继续？",
          confirmLabel: "放弃草稿并翻页",
          danger: true,
          targetPage: nextPage,
        });
        return;
      }
      setReviewPage(nextPage);
    },
    [isReviewDirty, reviewPage],
  );

  const handleIncidentFilterChange = useCallback(
    (nextStatus: IncidentStatusFilter) => {
      if (nextStatus === incidentStatusFilter) return;
      if (isIncidentDirty) {
        setConfirmDialog({
          kind: "discard_incident_filter",
          title: "切换筛选将清空未保存的事件填写",
          body: "当前质量事件有未提交的分析或结案填写，切换状态筛选后将清空当前输入。是否继续？",
          confirmLabel: "清空填写并筛选",
          danger: true,
          targetFilter: nextStatus,
        });
        return;
      }
      setIncidentStatusFilter(nextStatus);
      setIncidentPage(1);
    },
    [incidentStatusFilter, isIncidentDirty],
  );

  const handleIncidentPageChange = useCallback(
    (nextPage: number) => {
      if (nextPage === incidentPage) return;
      if (isIncidentDirty) {
        setConfirmDialog({
          kind: "discard_incident_page",
          title: "翻页将清空未保存的事件填写",
          body: "当前质量事件有未提交的分析或结案填写，翻页后将清空当前输入。是否继续？",
          confirmLabel: "清空填写并翻页",
          danger: true,
          targetPage: nextPage,
        });
        return;
      }
      setIncidentPage(nextPage);
    },
    [incidentPage, isIncidentDirty],
  );

  const stepActiveList = useCallback(
    (step: -1 | 1) => {
      if (activeShortcutPane === "incidents") {
        if (!incidents.length) return;
        const idx = incidents.findIndex((item) => item.id === selectedIncidentIdRef.current);
        const nextIdx = idx < 0 ? 0 : Math.max(0, Math.min(incidents.length - 1, idx + step));
        const target = incidents[nextIdx];
        if (target) requestIncidentSwitch(target.id);
        return;
      }
      if (!reviews.length) return;
      const idx = reviews.findIndex((item) => item.id === selectedReviewIdRef.current);
      const nextIdx = idx < 0 ? 0 : Math.max(0, Math.min(reviews.length - 1, idx + step));
      const target = reviews[nextIdx];
      if (target) requestReviewSwitch(target.id);
    },
    [activeShortcutPane, incidents, requestIncidentSwitch, requestReviewSwitch, reviews],
  );

  useWorkbenchShortcuts({
    enabled: !confirmDialog,
    onNext: () => stepActiveList(1),
    onPrev: () => stepActiveList(-1),
    onEscape: () => setExpandedGate(null),
  });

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

  const highSeverityCount = useMemo(
    () =>
      incidents.filter((item) => {
        const sev = getIncidentSeverity(item);
        return sev === "critical" || sev === "high";
      }).length,
    [incidents],
  );

  const authBlockingError = useMemo(() => {
    const candidates = [actionError, reviewsError, incidentsError, gateError];
    return candidates.find((err) => err && (err.status === 401 || err.status === 403)) || null;
  }, [actionError, gateError, incidentsError, reviewsError]);

  const claim = async () => {
    if (!selectedReview) return;
    setSaving(true);
    setActionError(null);
    setReviewConflict(null);
    const sig = `claim:${selectedReview.id}:v${selectedReview.version}`;
    const key = getOrCreateStableKey(claimKeyRef, "ta-quality-claim", sig);
    try {
      await taQualityWorkbenchApi.claimReview(selectedReview.id, selectedReview.version, key);
      claimKeyRef.current = null;
      setToast("已认领抽检任务，请逐项核对六维指标后提交。");
      await loadReviews({ preserveDirtyDraft: false, forceHydrate: true });
    } catch (caught) {
      const classified = classifyApiError(caught, "认领失败，请稍后重试。");
      if (classified.status === 409) {
        setReviewConflict(classified);
      } else {
        setActionError(classified);
      }
    } finally {
      setSaving(false);
    }
  };

  const complete = async () => {
    if (!selectedReview) return;
    if (missingConcernDetails) {
      setActionError({
        status: 400,
        code: "validation_error",
        message: "凡标记为「需要修复」的质量维度，均须同时填写问题说明和依据引用。",
      });
      return;
    }
    setSaving(true);
    setActionError(null);
    setReviewConflict(null);
    const payload = {
      expected_version: selectedReview.version,
      dimensions: dimensionDraft,
      decision: (hasConcern ? "remediation_required" : "pass") as "pass" | "remediation_required",
      remediation_summary: hasConcern ? remediationSummary.trim() : undefined,
    };
    const sig = `complete:${selectedReview.id}:v${selectedReview.version}:${JSON.stringify(payload)}`;
    const key = getOrCreateStableKey(completeKeyRef, "ta-quality-complete", sig);
    try {
      await taQualityWorkbenchApi.completeReview(selectedReview.id, payload, key);
      completeKeyRef.current = null;
      setToast(hasConcern ? "已转入修复流程，原始记录完整保留。" : "质量抽检已确认通过。");
      await Promise.all([
        loadReviews({ preserveDirtyDraft: false, forceHydrate: true }),
        hasConcern ? loadIncidents({ preserveDirtyForm: true }) : Promise.resolve(true),
      ]);
    } catch (caught) {
      const classified = classifyApiError(caught, "提交复核结论失败。");
      if (classified.status === 409) {
        setReviewConflict(classified);
      } else {
        setActionError(classified);
      }
    } finally {
      setSaving(false);
    }
  };

  const parsedParticipantCount = Number(impactParticipantCount);
  const participantCountValid =
    Number.isInteger(parsedParticipantCount) &&
    parsedParticipantCount >= TA_QUALITY_LIMITS.participantCountMin &&
    parsedParticipantCount <= TA_QUALITY_LIMITS.participantCountMax;

  const analyzeIncident = async () => {
    if (!selectedIncident || !impactSummary.trim()) return;
    if (!participantCountValid) {
      setActionError({
        status: 400,
        code: "validation_error",
        message: "预计影响人数须为 1 至 100000 的整数。",
      });
      return;
    }
    setSaving(true);
    setActionError(null);
    setIncidentConflict(null);
    const payload = {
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
    };
    const sig = `analyze:${selectedIncident.id}:v${selectedIncident.version}:${JSON.stringify(payload)}`;
    const key = getOrCreateStableKey(analyzeKeyRef, "ta-quality-analysis", sig);
    try {
      await taQualityWorkbenchApi.analyzeIncident(selectedIncident.id, payload, key);
      analyzeKeyRef.current = null;
      setToast("影响分析已保存，等待另一位监督人员独立结案。");
      resetIncidentForm();
      // Only reload incidents so left-side unsaved 6-dimension draft stays intact.
      await loadIncidents({ preserveDirtyForm: false });
    } catch (caught) {
      const classified = classifyApiError(caught, "影响分析保存失败。");
      if (classified.status === 409) {
        setIncidentConflict(classified);
      } else {
        setActionError(classified);
      }
    } finally {
      setSaving(false);
    }
  };

  const executeResolveIncident = async () => {
    if (!selectedIncident || !resolutionSummary.trim()) return;
    const effectiveAction: TaQualityResolutionAction = selectedIncidentCanModifyFeedback
      ? resolutionAction
      : "no_change";
    if (effectiveAction === "correct" && !replacementFeedbackId.trim()) {
      setActionError({
        status: 400,
        code: "validation_error",
        message: "选择「更正并替换原反馈」时，必须填写已发送的修订反馈编号。",
      });
      return;
    }
    setSaving(true);
    setActionError(null);
    setIncidentConflict(null);
    const payload = {
      expected_version: selectedIncident.version,
      resolution_action: effectiveAction,
      resolution_summary: resolutionSummary.trim(),
      replacement_feedback_id:
        effectiveAction === "correct" ? replacementFeedbackId.trim() : undefined,
    };
    const sig = `resolve:${selectedIncident.id}:v${selectedIncident.version}:${JSON.stringify(payload)}`;
    const key = getOrCreateStableKey(resolveKeyRef, "ta-quality-resolution", sig);
    try {
      await taQualityWorkbenchApi.resolveIncident(selectedIncident.id, payload, key);
      resolveKeyRef.current = null;
      setToast(
        effectiveAction === "withdraw"
          ? "已撤回原反馈并向参与者发送站内说明。"
          : effectiveAction === "correct"
            ? "已关联修订反馈完成更正结案，并向参与者发送站内说明。"
            : "结案结果已存档，并已向参与者发送站内说明。",
      );
      resetIncidentForm();
      // Reload incidents only; never overwrite an active 6-dimension review draft.
      await loadIncidents({ preserveDirtyForm: false });
    } catch (caught) {
      const classified = classifyApiError(caught, "独立结案保存失败。");
      if (classified.status === 409) {
        setIncidentConflict(classified);
      } else {
        setActionError(classified);
      }
    } finally {
      setSaving(false);
    }
  };

  const requestResolveIncident = () => {
    if (!selectedIncident || !resolutionSummary.trim()) return;
    if (selectedIncidentCanModifyFeedback && resolutionAction === "withdraw") {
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
    } else if (current.kind === "discard_review_filter" && current.targetFilter !== undefined) {
      setReviewStatusFilter(current.targetFilter as ReviewStatusFilter);
      setReviewPage(1);
    } else if (current.kind === "discard_review_page" && current.targetPage) {
      setReviewPage(current.targetPage);
    } else if (current.kind === "discard_incident_switch" && current.targetId) {
      commitIncidentSwitch(current.targetId);
    } else if (current.kind === "discard_incident_filter" && current.targetFilter !== undefined) {
      setIncidentStatusFilter(current.targetFilter as IncidentStatusFilter);
      setIncidentPage(1);
    } else if (current.kind === "discard_incident_page" && current.targetPage) {
      setIncidentPage(current.targetPage);
    }
  };

  const reviewFilterOptions = useMemo<ReadonlyArray<WbSegmentedOption<ReviewStatusFilter>>>(
    () => [
      { value: "", label: "全部", count: reviewStatusFilter === "" ? reviewsTotal : undefined },
      {
        value: "pending",
        label: "待认领",
        count: reviewStatusFilter === "pending" ? reviewsTotal : undefined,
      },
      {
        value: "in_review",
        label: "复核中",
        count: reviewStatusFilter === "in_review" ? reviewsTotal : undefined,
      },
      {
        value: "passed",
        label: "已通过",
        count: reviewStatusFilter === "passed" ? reviewsTotal : undefined,
      },
      {
        value: "remediation_required",
        label: "需修复",
        tone: "warn",
        count: reviewStatusFilter === "remediation_required" ? reviewsTotal : undefined,
      },
    ],
    [reviewStatusFilter, reviewsTotal],
  );

  const incidentFilterOptions = useMemo<ReadonlyArray<WbSegmentedOption<IncidentStatusFilter>>>(
    () => [
      { value: "", label: "全部", count: incidentStatusFilter === "" ? incidentsTotal : undefined },
      {
        value: "reported",
        label: "已上报",
        tone: "danger",
        count: incidentStatusFilter === "reported" ? incidentsTotal : undefined,
      },
      {
        value: "independent_review",
        label: "待独立结案",
        tone: "warn",
        count: incidentStatusFilter === "independent_review" ? incidentsTotal : undefined,
      },
      {
        value: "resolved",
        label: "已处理",
        tone: "ok",
        count: incidentStatusFilter === "resolved" ? incidentsTotal : undefined,
      },
    ],
    [incidentStatusFilter, incidentsTotal],
  );

  const expandedGateMeta = expandedGate
    ? GATE_ITEMS.find(([name]) => name === expandedGate) || null
    : null;
  const expandedGateCheck =
    expandedGate && productionGate ? productionGate.checks[expandedGate] : null;

  const isAnyLoading = reviewsLoading || incidentsLoading;

  return (
    <section className="dashboardShell qualityWorkbench governanceDesk" aria-labelledby="quality-title">
      <PageHeader className="dashboardHeader">
        <div>
          <h1 id="quality-title">评估质量监督</h1>
          <p className="summary">
            开展协作评估的六维质量抽检、问题修复跟进、投诉影响分析与独立结案，并查看上线门禁就绪状态。
          </p>
        </div>
        <div className="dashboardActions">
          <AppLink className="secondaryButton" to="/research/therapeutic-assessment">
            返回协作工作台
          </AppLink>
          <button
            className="primaryButton"
            type="button"
            onClick={() => void refreshAll(true)}
            disabled={isAnyLoading || saving}
          >
            {isAnyLoading ? "同步中..." : "刷新队列"}
          </button>
        </div>
      </PageHeader>

      {authBlockingError ? (
        <div className="wbToast wbToast--error" role="alert">
          <div className="wbDetailBlock">
            <strong>
              {authBlockingError.status === 401 ? "登录状态已失效" : "权限边界提示"}
            </strong>
            <p className="wbMutedNote">{authBlockingError.message}</p>
            <div className="wbPillGroup">
              {authBlockingError.status === 401 ? (
                <AppLink className="primaryButton" to="/login">
                  前往重新登录
                </AppLink>
              ) : (
                <AppLink className="secondaryButton" to="/dashboard">
                  返回工作台总览
                </AppLink>
              )}
            </div>
          </div>
        </div>
      ) : null}

      {!authBlockingError && actionError ? (
        <div className="wbToast wbToast--error" role="alert">
          <span>{actionError.message}</span>
          <button
            type="button"
            className="wbToastDismiss"
            onClick={() => setActionError(null)}
            aria-label="关闭错误提示"
          >
            ×
          </button>
        </div>
      ) : null}

      {toast ? (
        <div className="wbToast wbToast--success wbFloatingToast" role="status" aria-live="polite">
          <span>{toast}</span>
          <button
            type="button"
            className="wbToastDismiss"
            onClick={() => setToast("")}
            aria-label="关闭通知"
          >
            ×
          </button>
        </div>
      ) : null}

      <div className="wbKpiStrip wbKpiStrip--4" aria-label="评估质量监督核心指标">
        <WbKpiCard
          label="质量队列待办 / 超时"
          value={runtime ? `${runtime.pending_count} / ${runtime.overdue_count}` : "—"}
          badge={runtime?.paused ? "新受理已暂停" : runtime ? "运行正常" : undefined}
          tone={runtime?.paused || (runtime?.overdue_count ?? 0) > 0 ? "danger" : "teal"}
          meta={
            runtime?.reason
              ? mapLabel(RUNTIME_REASON_LABELS, runtime.reason, "队列暂停保护生效中")
              : runtime
                ? `规则版本 ${runtime.policy_version}`
                : "正在核对运行态"
          }
        />
        <WbKpiCard
          label="当前筛选抽检任务"
          value={reviewsTotal}
          tone="default"
          meta={`本页 ${reviews.length} 项（第 ${reviewPage} 页）`}
          onClick={() => setActiveShortcutPane("reviews")}
          active={activeShortcutPane === "reviews"}
        />
        <WbKpiCard
          label="质量事件与异议"
          value={incidentsTotal}
          badge={highSeverityCount > 0 ? `本页高危 ${highSeverityCount}` : undefined}
          tone={highSeverityCount > 0 ? "danger" : "warn"}
          meta={`本页 ${incidents.length} 项（第 ${incidentPage} 页）`}
          onClick={() => setActiveShortcutPane("incidents")}
          active={activeShortcutPane === "incidents"}
        />
        <WbKpiCard
          label="上线门禁就绪度"
          value={readinessStats ? `${readinessStats.passedGates} / ${readinessStats.totalGates}` : "—"}
          badge={
            productionGate
              ? productionGate.status === "blocked"
                ? "待补材料"
                : "待签批"
              : undefined
          }
          tone={
            readinessStats && readinessStats.passedGates === readinessStats.totalGates
              ? "teal"
              : "warn"
          }
          progressPercent={readinessStats?.percent}
          meta={
            readinessStats
              ? `待补 ${readinessStats.totalMissing} 项 / 已核验 ${readinessStats.totalVerifiedEvidence} 项`
              : gateError
                ? "门禁状态读取异常"
                : "正在核查上线门禁"
          }
        />
      </div>

      {runtime?.paused ? (
        <div className="qualityRuntime qualityRuntime--paused" role="alert">
          <div className="qualityRuntimeLeft">
            <span className="wbDot wbDot--danger" aria-hidden="true" />
            <strong>新协作记录已暂停受理</strong>
            <span className="wbMuted">
              {mapLabel(RUNTIME_REASON_LABELS, runtime.reason, "队列暂停保护生效中")}
            </span>
          </div>
          <div className="qualityRuntimeRight wbTabular">
            <span>待处理 {runtime.pending_count} 项</span>
            <span>/</span>
            <span>已超时 {runtime.overdue_count} 项</span>
            <code className="wbPill wbPill--neutral wbMono">规则版本 {runtime.policy_version}</code>
          </div>
        </div>
      ) : null}

      {gateError && gateError.status !== 401 && gateError.status !== 403 ? (
        <div className="wbInlineConfirm" role="alert">
          <span>上线门禁检查加载失败：{gateError.message}</span>
          <button
            type="button"
            className="wbGhostBtn wbCompactBtn"
            onClick={() => void loadProductionGate()}
          >
            重新加载门禁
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
              总就绪度：已通过 <strong>{readinessStats.passedGates}</strong> /{" "}
              {readinessStats.totalGates} 项门禁（{readinessStats.percent}%）
            </span>
            <span>
              待补充材料共 <strong>{readinessStats.totalMissing}</strong> 项 / 已核验生产证据{" "}
              <strong>{readinessStats.totalVerifiedEvidence}</strong> 项（点击下方任一门禁卡片展开清单）
            </span>
          </div>
          <div
            className="qualityProgressTrack"
            role="progressbar"
            aria-valuenow={readinessStats.percent}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-label="上线准备总就绪度"
          >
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
                    <span
                      className={`wbDot ${check.passed ? "wbDot--ok" : "wbDot--warn"}`}
                      aria-hidden="true"
                    />
                  </div>
                  <span className="wbTabular">
                    {check.passed ? "已就绪" : `待补充 ${check.missing.length} 项`}
                  </span>
                  <span className="productionGateCardCue">
                    {isExpanded ? "收起明细" : "查看明细"}
                  </span>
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
            <span className="wbTabular">共 {reviewsTotal} 项</span>
          </div>

          <div style={{ marginBottom: "12px" }}>
            <WbSegmentedTabs
              options={reviewFilterOptions}
              value={reviewStatusFilter}
              onChange={handleReviewFilterChange}
              ariaLabel="抽检任务状态筛选"
              layoutId="ta-quality-review-filter"
              compact
            />
          </div>

          {reviewsError && reviewsError.status !== 401 && reviewsError.status !== 403 ? (
            <div className="wbToast wbToast--error" role="alert">
              <span>{reviewsError.message}</span>
              <button
                type="button"
                className="wbGhostBtn wbCompactBtn"
                onClick={() => void loadReviews({ preserveDirtyDraft: true })}
              >
                重试
              </button>
            </div>
          ) : null}

          {reviewsLoading ? <p className="wbMuted">正在读取抽检队列...</p> : null}
          {!reviewsLoading && !reviewsError && !reviews.length ? (
            <p className="emptyCopy">
              {reviewStatusFilter ? "当前筛选状态下没有抽检任务。" : "当前权限范围内没有待抽检任务。"}
            </p>
          ) : null}

          <div className="qualityList" role="list">
            {reviews.map((item) => {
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
                    <div className="wbPillGroup">
                      {isSelected && isReviewDirty ? (
                        <span className="wbPill wbPill--warn">草稿未提交</span>
                      ) : null}
                      <span className={`wbPill ${item.overdue ? "wbPill--danger" : "wbPill--neutral"}`}>
                        {item.overdue ? "已超时" : "时限内"}
                      </span>
                    </div>
                  </div>
                  <div className="wbListRowMeta">
                    <span>
                      {mapLabel(SERVICE_LEVEL_LABELS, item.service_level, item.service_level)} /{" "}
                      {mapLabel(REVIEW_STATUS_LABELS, item.status, "处理中")} / 版本 v{item.version}
                    </span>
                    <span>截止 {formatDateTime(item.due_at)}</span>
                  </div>
                </button>
              );
            })}
          </div>

          <WbPaginationBar
            page={reviewPage}
            pageSize={PAGE_SIZE}
            total={reviewsTotal}
            busy={reviewsLoading}
            onPageChange={handleReviewPageChange}
            summaryLabel="抽检队列"
          />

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
                  <span className="wbPill wbPill--neutral wbTabular">版本 v{selectedReview.version}</span>
                  <span className="wbMuted wbTabular">截止时间：{formatDateTime(selectedReview.due_at)}</span>
                </div>
                <AppLink
                  className="wbTonalBtn"
                  to={`/research/therapeutic-assessment?case_id=${encodeURIComponent(selectedReview.case_id)}`}
                >
                  去协作工作台查看个案
                </AppLink>
              </div>

              {reviewVersionSyncNotice ? (
                <div className="wbInlineConfirm" role="status">
                  <span>{reviewVersionSyncNotice}</span>
                  <div className="wbActionRow">
                    <button
                      type="button"
                      className="wbGhostBtn wbCompactBtn"
                      onClick={() => {
                        draftBaseVersionRef.current = selectedReview.version;
                        setReviewVersionSyncNotice("");
                      }}
                    >
                      继续保留草稿
                    </button>
                    <button
                      type="button"
                      className="secondaryButton wbCompactBtn"
                      onClick={() => hydrateReviewDraft(selectedReview)}
                    >
                      放弃草稿并加载远端
                    </button>
                  </div>
                </div>
              ) : null}

              {reviewConflict ? (
                <div className="wbToast wbToast--error" role="alert">
                  <div className="wbDetailBlock">
                    <strong>版本或状态冲突（409）</strong>
                    <p className="wbMutedNote">
                      {reviewConflict.message} 当前六维草稿已为您保留，未发生丢失。
                    </p>
                    <div className="wbActionRow">
                      <button
                        type="button"
                        className="secondaryButton wbCompactBtn"
                        disabled={reviewsLoading}
                        onClick={async () => {
                          claimKeyRef.current = null;
                          completeKeyRef.current = null;
                          setReviewConflict(null);
                          await loadReviews({ preserveDirtyDraft: true });
                        }}
                      >
                        保留草稿并同步最新版本
                      </button>
                      <button
                        type="button"
                        className="wbGhostBtn wbCompactBtn"
                        disabled={reviewsLoading}
                        onClick={async () => {
                          claimKeyRef.current = null;
                          completeKeyRef.current = null;
                          setReviewConflict(null);
                          await loadReviews({ preserveDirtyDraft: false, forceHydrate: true });
                        }}
                      >
                        放弃草稿并重置为远端版本
                      </button>
                    </div>
                  </div>
                </div>
              ) : null}

              {selectedReview.status === "pending" ? (
                <button
                  className="primaryButton"
                  type="button"
                  onClick={() => void claim()}
                  disabled={saving}
                >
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
                                    status: event.target.value as TaQualityDimensionStatus,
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
                                问题说明（必填，最多 {TA_QUALITY_LIMITS.dimensionNoteMax} 字）
                                <input
                                  value={entry.note}
                                  maxLength={TA_QUALITY_LIMITS.dimensionNoteMax}
                                  onChange={(event) =>
                                    setDimensionDraft((current) => ({
                                      ...current,
                                      [name]: { ...current[name], note: event.target.value },
                                    }))
                                  }
                                />
                              </label>
                              <label>
                                依据引用（必填，最多 {TA_QUALITY_LIMITS.dimensionEvidenceRefMax} 字）
                                <input
                                  value={entry.evidence_ref}
                                  maxLength={TA_QUALITY_LIMITS.dimensionEvidenceRefMax}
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
                      修复意见（最多 {TA_QUALITY_LIMITS.remediationSummaryMax} 字）
                      <textarea
                        value={remediationSummary}
                        maxLength={TA_QUALITY_LIMITS.remediationSummaryMax}
                        onChange={(event) => setRemediationSummary(event.target.value)}
                        placeholder="写明具体问题及建议修复方向"
                      />
                    </label>
                  ) : null}
                  {missingConcernDetails ? (
                    <p className="wbMutedNote">
                      请为所有标记「需要修复」的维度补齐问题说明与依据引用后再提交。
                    </p>
                  ) : null}
                  <button
                    className="primaryButton"
                    type="button"
                    onClick={() => void complete()}
                    disabled={saving || missingConcernDetails || (hasConcern && !remediationSummary.trim())}
                  >
                    {hasConcern ? "提交并转入修复流程" : "确认抽检通过"}
                  </button>
                </>
              ) : null}

              {selectedReview.status === "passed" || selectedReview.status === "remediation_required" ? (
                <div className="qualityReadonlyDims" aria-label="已完成六维抽检结论">
                  {DIMENSIONS.map((name) => {
                    const entry = selectedReview.dimensions?.[name];
                    const st: TaQualityDimensionStatus = entry?.status || "pass";
                    return (
                      <div key={name} className="qualityReadonlyDimRow">
                        <span>{DIMENSION_LABELS[name]}</span>
                        <div className="wbPillGroup">
                          <span
                            className={`wbPill ${
                              st === "concern"
                                ? "wbPill--warn"
                                : st === "pass"
                                  ? "wbPill--teal"
                                  : "wbPill--neutral"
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
            <span className="wbTabular">共 {incidentsTotal} 项</span>
          </div>

          <div style={{ marginBottom: "12px" }}>
            <WbSegmentedTabs
              options={incidentFilterOptions}
              value={incidentStatusFilter}
              onChange={handleIncidentFilterChange}
              ariaLabel="质量事件状态筛选"
              layoutId="ta-quality-incident-filter"
              compact
            />
          </div>

          {incidentsError && incidentsError.status !== 401 && incidentsError.status !== 403 ? (
            <div className="wbToast wbToast--error" role="alert">
              <span>{incidentsError.message}</span>
              <button
                type="button"
                className="wbGhostBtn wbCompactBtn"
                onClick={() => void loadIncidents({ preserveDirtyForm: true })}
              >
                重试
              </button>
            </div>
          ) : null}

          {incidentsLoading ? <p className="wbMuted">正在读取质量事件...</p> : null}
          {!incidentsLoading && !incidentsError && !incidents.length ? (
            <p className="emptyCopy">
              {incidentStatusFilter ? "当前筛选状态下没有质量事件。" : "当前权限范围内没有待处理的质量事件。"}
            </p>
          ) : null}

          <div className="qualityList" role="list">
            {incidents.map((item) => {
              const isSelected = selectedIncidentId === item.id;
              const severity = getIncidentSeverity(item);
              const isUrgentSeverity = severity === "critical" || severity === "high";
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
                          isUrgentSeverity || item.status === "reported"
                            ? "wbDot--danger"
                            : item.status === "independent_review"
                              ? "wbDot--warn"
                              : "wbDot--ok"
                        }`}
                        aria-hidden="true"
                      />
                      <span>{mapLabel(INCIDENT_CATEGORY_LABELS, item.category, "质量事件")}</span>
                    </span>
                    <div className="wbPillGroup">
                      {severity ? (
                        <span className={`wbPill ${severityPillClass(severity)}`}>
                          {mapLabel(SEVERITY_LABELS, severity, severity)}
                        </span>
                      ) : null}
                      <span className="wbPill wbPill--neutral">
                        {mapLabel(INCIDENT_STATUS_LABELS, item.status, "处理中")}
                      </span>
                    </div>
                  </div>
                  <p className="wbListRowExcerpt">{item.description}</p>
                  <div className="wbListRowMeta">
                    <span>
                      {mapLabel(INCIDENT_SOURCE_LABELS, item.source_type, "事件上报")} /{" "}
                      {incidentHasFeedback(item) ? "含关联反馈" : "无关联反馈"} / 版本 v{item.version}
                    </span>
                    <span>{formatDateTime(item.created_at)}</span>
                  </div>
                </button>
              );
            })}
          </div>

          <WbPaginationBar
            page={incidentPage}
            pageSize={PAGE_SIZE}
            total={incidentsTotal}
            busy={incidentsLoading}
            onPageChange={handleIncidentPageChange}
            summaryLabel="质量事件"
          />

          {selectedIncident ? (
            <div className="qualityDetail">
              <div className="qualityDetailHeader">
                <div className="wbPillGroup">
                  <span className="wbPill wbPill--warn">
                    {mapLabel(INCIDENT_CATEGORY_LABELS, selectedIncident.category, "质量事件")}
                  </span>
                  {getIncidentSeverity(selectedIncident) ? (
                    <span className={`wbPill ${severityPillClass(getIncidentSeverity(selectedIncident))}`}>
                      严重度：{mapLabel(SEVERITY_LABELS, getIncidentSeverity(selectedIncident), "中")}
                    </span>
                  ) : null}
                  <span className="wbPill wbPill--neutral">
                    {mapLabel(INCIDENT_STATUS_LABELS, selectedIncident.status, "处理中")}
                  </span>
                  <span className="wbPill wbPill--neutral wbTabular">
                    版本 v{selectedIncident.version}
                  </span>
                </div>
                <AppLink
                  className="wbTonalBtn"
                  to={`/research/therapeutic-assessment?case_id=${encodeURIComponent(selectedIncident.case_id)}`}
                >
                  去协作工作台查看个案
                </AppLink>
              </div>

              {incidentConflict ? (
                <div className="wbToast wbToast--error" role="alert">
                  <div className="wbDetailBlock">
                    <strong>事件处理冲突（409）</strong>
                    <p className="wbMutedNote">
                      {incidentConflict.message} 当前输入内容已为您保留，请同步最新事件状态后重试。
                    </p>
                    <div className="wbActionRow">
                      <button
                        type="button"
                        className="secondaryButton wbCompactBtn"
                        disabled={incidentsLoading}
                        onClick={async () => {
                          analyzeKeyRef.current = null;
                          resolveKeyRef.current = null;
                          setIncidentConflict(null);
                          await loadIncidents({ preserveDirtyForm: true });
                        }}
                      >
                        保留填写并同步最新事件版本
                      </button>
                      <button
                        type="button"
                        className="wbGhostBtn wbCompactBtn"
                        disabled={incidentsLoading}
                        onClick={async () => {
                          analyzeKeyRef.current = null;
                          resolveKeyRef.current = null;
                          resetIncidentForm();
                          await loadIncidents({ preserveDirtyForm: false });
                        }}
                      >
                        清空表单并重载
                      </button>
                    </div>
                  </div>
                </div>
              ) : null}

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
                    <span
                      className={`wbPill ${severityPillClass(String(selectedIncident.impact_analysis.severity || ""))}`}
                    >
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
                        onChange={(event) =>
                          setImpactSeverity(event.target.value as TaQualityImpactSeverity)
                        }
                      >
                        <option value="low">低（局部措辞或一般体验偏差）</option>
                        <option value="medium">中（单案内容需修订或补说明）</option>
                        <option value="high">高危（涉及误导、隐私或群体风险）</option>
                        <option value="critical">紧急高危（需立即熔断止损）</option>
                      </select>
                    </label>
                    <label className="wbFormField">
                      <span>影响范围</span>
                      <select
                        value={impactScope}
                        onChange={(event) =>
                          setImpactScope(event.target.value as TaQualityImpactScope)
                        }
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
                        min={TA_QUALITY_LIMITS.participantCountMin}
                        max={TA_QUALITY_LIMITS.participantCountMax}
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
                      maxLength={TA_QUALITY_LIMITS.remediationSummaryMax}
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
                      value={selectedIncidentCanModifyFeedback ? resolutionAction : "no_change"}
                      onChange={(event) =>
                        setResolutionAction(event.target.value as TaQualityResolutionAction)
                      }
                    >
                      <option value="no_change">保留原记录并附注双方理解</option>
                      {selectedIncidentCanModifyFeedback ? (
                        <>
                          <option value="correct">更正并替换原反馈</option>
                          <option value="withdraw">撤回原反馈</option>
                        </>
                      ) : null}
                    </select>
                  </label>

                  {!selectedIncidentCanModifyFeedback ? (
                    <div className="wbReadonlyNotice" role="note">
                      该事件未关联具体反馈版本，不支持撤回或替换原反馈；仅可保留原记录并向参与者发送站内说明。
                    </div>
                  ) : null}

                  {selectedIncidentCanModifyFeedback && resolutionAction === "correct" ? (
                    <div className="wbDetailBlock">
                      <label className="wbFormField">
                        <span>承接原版本的修订反馈编号（必填）</span>
                        <input
                          className="wbMono"
                          value={replacementFeedbackId}
                          maxLength={120}
                          onChange={(event) => setReplacementFeedbackId(event.target.value)}
                          placeholder="填写在协作工作台已发送的修订反馈编号"
                        />
                      </label>
                      <p className="wbMutedNote">
                        更正结案前，须先在协作工作台发送一份承接原反馈（
                        <code className="wbMono">{selectedIncident.feedback_id}</code>
                        ）的修订反馈，再将新反馈编号填入此处。
                      </p>
                    </div>
                  ) : null}

                  <label className="qualityTextField">
                    向参与者说明处理结果（最多 {TA_QUALITY_LIMITS.resolutionSummaryMax} 字）
                    <textarea
                      value={resolutionSummary}
                      maxLength={TA_QUALITY_LIMITS.resolutionSummaryMax}
                      onChange={(event) => setResolutionSummary(event.target.value)}
                      placeholder="请使用尊重、非评判的语言向参与者说明核查结果与后续安排"
                    />
                  </label>
                  <button
                    className={
                      selectedIncidentCanModifyFeedback && resolutionAction === "withdraw"
                        ? "wbDangerBtn"
                        : "primaryButton"
                    }
                    type="button"
                    onClick={requestResolveIncident}
                    disabled={
                      saving ||
                      !resolutionSummary.trim() ||
                      (selectedIncidentCanModifyFeedback &&
                        resolutionAction === "correct" &&
                        !replacementFeedbackId.trim())
                    }
                  >
                    {selectedIncidentCanModifyFeedback && resolutionAction === "withdraw"
                      ? "撤回原反馈并通知参与者"
                      : selectedIncidentCanModifyFeedback && resolutionAction === "correct"
                        ? "确认更正替换并通知参与者"
                        : "独立结案并发送通知"}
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
                  {selectedIncident.replacement_feedback_id ? (
                    <p className="wbMutedNote">
                      关联替代修订反馈：<code className="wbMono">{selectedIncident.replacement_feedback_id}</code>
                    </p>
                  ) : null}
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
