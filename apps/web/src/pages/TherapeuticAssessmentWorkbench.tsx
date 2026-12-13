// Author: Antigravity | Date: 2026-12-14 | Tool created by Antigravity
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import type {
  TherapeuticAssessmentAdultLaunchScope,
  TherapeuticAssessmentAiAssistCandidate,
  TherapeuticAssessmentAiAssistPolicy,
  TherapeuticAssessmentAiAssistTask,
  TherapeuticAssessmentAuthorizationStatus,
  TherapeuticAssessmentCase,
  TherapeuticAssessmentChildPolicy,
  TherapeuticAssessmentEvidenceItem,
  TherapeuticAssessmentEvidenceKind,
  TherapeuticAssessmentLaunchScreening,
  TherapeuticAssessmentLifecycleMetrics,
  TherapeuticAssessmentMethodCatalog,
  TherapeuticAssessmentMultiPartyPolicy,
  TherapeuticAssessmentProductionContract,
  TherapeuticAssessmentQueueRuntime,
  TherapeuticAssessmentResearcherDraft,
  TherapeuticAssessmentResearcherWorkbench as WorkbenchPayload,
  TherapeuticAssessmentResearchProtocol,
  TherapeuticAssessmentStopRecoveryStatus,
  TherapeuticAssessmentWorkQueueItem,
} from "../../../../shared/types/api";
import {
  useWorkbenchShortcuts,
  WbKpiCard,
  WbPaginationBar,
  WbSegmentedTabs,
  type WbSegmentedOption,
} from "../components/admin/WorkbenchPrimitives";
import { PageHeader } from "../components/WebUi";
import { AppLink, navigate, useLocationState } from "../router";
import {
  createIdempotencyKey,
  DomainApiError,
  formatTherapeuticError,
  therapeuticAssessmentWorkbenchApi,
  type PublicationCandidateStatusCounts,
} from "../services/domains/therapeuticAssessmentWorkbenchApi";

type SubTabKey = "evidence" | "draft" | "lifecycle" | "assist";
type LoadState = "idle" | "loading" | "ok" | "error";
type Filters = TherapeuticAssessmentResearcherDraft["filters"];
type AuthorizationState = Record<
  "workbench_draft" | "feedback_draft" | "feedback_review",
  TherapeuticAssessmentAuthorizationStatus
>;

interface StructuredError {
  status: number;
  code: string;
  message: string;
}

interface ConfirmDialogState {
  kind: "send_feedback" | "withdraw_feedback" | "discard_switch";
  title: string;
  body: string;
  confirmLabel: string;
  danger?: boolean;
  targetCaseId?: string;
}

interface DraftConflictState {
  message: string;
  latestDraft: TherapeuticAssessmentResearcherDraft | null;
}

const CASES_PAGE_SIZE = 20;
const EVIDENCE_PAGE_SIZE = 8;
const ADMIN_REFRESH_EVENT = "safehome:admin-refresh";

const WORKFLOW_LABELS: Record<string, string> = {
  draft_local: "本地草稿",
  submitted: "已提交",
  pending_human_review: "待人工复核",
  needs_more_info: "待补充资料",
  feedback_ready: "可整理反馈",
  feedback_draft: "反馈草稿",
  professional_review: "待专业复核",
  participant_check: "待参与者核对",
  revision_requested: "待修订",
  action_selected: "已选择小行动",
  followup: "随访中",
  safety_path: "人工安全支持",
  not_applicable: "本轮不适用",
  archived: "已归档",
  withdrawn: "已撤回",
};

const KIND_LABELS: Record<TherapeuticAssessmentEvidenceKind, string> = {
  O: "观察",
  P: "模式候选",
  H: "人工假设",
  U: "未知项",
};

const SERVICE_LEVEL_LABELS: Record<string, string> = {
  L0: "L0 支持性评估准备",
  L1: "L1 真人支持性复核",
  L2: "L2 协作式阶段性评估",
  L3: "L3 专业治疗性评估",
};

const VISIBILITY_LABELS: Record<string, string> = {
  participant: "参与者可见",
  research_team: "研究团队",
  supervisor: "督导",
};

const REVIEW_STATUS_LABELS: Record<string, string> = {
  recorded: "已记录",
  candidate: "模式候选",
  draft: "草稿",
  human_reviewed: "人工已复核",
  changes_requested: "待修订",
  participant_checked: "参与者已核对",
};

const UNCERTAINTY_LABELS: Record<string, string> = {
  missing: "信息缺失",
  conflict: "线索存在分歧",
  permission_denied: "未获共享授权",
  unconfirmed: "尚未核对确认",
};

const SHARED_SCOPE_LABELS: Record<string, string> = {
  question: "核心议题",
  working_question: "工作议题",
  recent_record: "近期事件记录",
  recent_event: "近期事件",
  resources: "已有资源与支持",
  diary: "情绪记录",
  diaries: "情绪记录",
  assessment: "测评摘要",
  assessments: "测评摘要",
  checkin: "练习打卡",
  checkins: "练习打卡",
  goal: "阶段目标",
  goals: "阶段目标",
  report: "周报摘要",
  feedback: "历史反馈",
  profile: "画像摘要",
  none: "暂不共享",
};

const HYPOTHESIS_STATE_LABELS: Record<string, string> = {
  observations_only: "仅整理观察",
  pattern_candidate: "待确认模式线索",
  human_hypothesis_draft: "人工假设草稿",
  human_reviewed: "人工已复核",
  participant_checked: "参与者已核对",
  revised: "已修订",
  withdrawn: "已撤回",
};

const SAFETY_STATE_LABELS: Record<string, string> = {
  not_assessed: "尚未评估",
  low_risk: "常规低风险",
  needs_human_review: "需人工安全复核",
  safety_path: "人工安全支持中",
  stabilized: "已趋于稳定",
  closed: "安全流程已结束",
};

const EVIDENCE_RECOGNITION_LABELS: Record<string, string> = {
  unconfirmed: "尚未核对",
  recognized: "参与者认同",
  partly_recognized: "参与者部分认同",
  not_recognized: "参与者认为不太相符",
};

const FEEDBACK_RECOGNITION_LABELS: Record<string, string> = {
  like: "很贴近我的感受",
  partly_like: "部分贴近，需补充调整",
  not_like: "与我的体验不太一致",
  need_time: "暂需时间消化思考",
};

const FEEDBACK_STATUS_LABELS: Record<string, string> = {
  draft: "草稿",
  reviewed: "已复核",
  sent: "已发送",
  withdrawn: "已撤回",
  revised: "已修订",
};

const ACTION_STATUS_LABELS: Record<string, string> = {
  chosen: "已选定进行中",
  completed: "已完成",
  declined: "暂不尝试",
  stopped: "已按停止条件中止",
};

const REMINDER_MODE_LABELS: Record<string, string> = {
  none: "不开启提醒",
  in_app: "站内提醒",
  wechat_subscription: "微信服务提醒",
};

const SOURCE_ORIGIN_LABELS: Record<string, string> = {
  human: "人工记录",
  ai: "辅助整理候选",
  system: "系统汇总",
};

const SCREENING_DECISION_LABELS: Record<string, string> = {
  screening_required: "待完成首发筛查",
  eligible_l1_l2: "符合低风险成人协作范围（L1/L2）",
  human_review_required: "需人工范围复核",
  outside_first_release_scope: "超出首发开放范围",
};

const FIVE_GATE_LABELS: Record<string, string> = {
  minimum_input: "最小必要输入",
  permission: "权限核验",
  source: "来源追溯",
  language: "非诊断语言校验",
  responsibility: "人工责任归属",
};

const AI_TASK_LABELS: Record<TherapeuticAssessmentAiAssistTask, string> = {
  question_candidates: "议题拆解候选",
  formatting: "结构格式整理",
  deidentification_reminder: "去标识检查提示",
  timeline_sort: "时间线排序",
  missing_field_prompt: "缺项补充提示",
  low_risk_review_questions: "低风险核对提问",
};

const AI_STATUS_LABELS: Record<string, string> = {
  pending_human_decision: "待人工决定",
  accepted: "已采纳候选",
  modified: "已人工修订保留",
  rejected: "已驳回",
  none_fit: "均不采纳（保留原话）",
};

const AI_CANDIDATE_KIND_LABELS: Record<string, string> = {
  format_only: "仅格式整理",
  keep_original: "保留原话",
  reminder_only: "去标识提醒",
  source_order: "时间线梳理",
  focus: "焦点拆解",
  sequence: "过程顺序",
  missing_field_prompt: "缺项提醒",
  review: "核对提问",
  next_step: "低压力小步",
};

const DENIED_AUTHORIZATIONS: AuthorizationState = {
  workbench_draft: { authorized: false, task_code: "workbench_draft" },
  feedback_draft: { authorized: false, task_code: "feedback_draft" },
  feedback_review: { authorized: false, task_code: "feedback_review" },
};

const EMPTY_PUB_COUNTS: PublicationCandidateStatusCounts = {
  published: 0,
  approved: 0,
  blocked: 0,
};

const DEFAULT_LETTER_TITLE = "给你的阶段性反馈";

function classifyError(error: unknown, fallback: string): StructuredError {
  if (error instanceof DomainApiError) {
    if (error.status === 401) {
      return {
        status: 401,
        code: error.code,
        message: "当前登录会话已过期或尚未认证，请重新登录后继续协作评估。",
      };
    }
    if (error.status === 403) {
      return {
        status: 403,
        code: error.code,
        message: error.message || "当前账号暂无该协作个案或工作台的访问权限。",
      };
    }
    return {
      status: error.status,
      code: error.code,
      message: formatTherapeuticError(error, fallback),
    };
  }
  return {
    status: 0,
    code: "unknown_error",
    message: formatTherapeuticError(error, fallback),
  };
}

function mapLabel(
  dict: Record<string, string>,
  raw: string | null | undefined,
  fallback: string,
): string {
  const key = String(raw || "").trim();
  if (!key) return fallback;
  return dict[key] || fallback;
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

function isWithdrawnReceipt(item: TherapeuticAssessmentCase | null | undefined): boolean {
  if (!item) return false;
  return item.status === "withdrawn" || item.workflow_state === "withdrawn" || item.consent_status !== "active";
}

function caseDisplayQuestion(item: TherapeuticAssessmentCase): string {
  if (isWithdrawnReceipt(item)) {
    return "该协作记录已撤回授权（仅保留编号与状态回执，历史内容已封存）";
  }
  return item.working_question || item.assessment_question || "未填写核心议题";
}

function caseLevelShort(item: TherapeuticAssessmentCase): string {
  if (isWithdrawnReceipt(item)) return "已撤回";
  return item.service_level?.short_name || item.readiness_level || "待分级";
}

function caseLevelDisplay(item: TherapeuticAssessmentCase): string {
  if (isWithdrawnReceipt(item)) return "已撤回回执";
  return item.service_level?.display_name || mapLabel(SERVICE_LEVEL_LABELS, item.readiness_level, "待分级");
}

function caseTimestamp(item: TherapeuticAssessmentCase): string {
  const record = item as TherapeuticAssessmentCase & { updated_at?: string };
  return formatDateTime(item.created_at || record.updated_at);
}

function normalizeDraftFilters(raw?: Filters | null): Filters {
  if (!raw || typeof raw !== "object") return {};
  return {
    kind: raw.kind || "",
    review_status: raw.review_status || "",
    visibility: raw.visibility || "",
  };
}

function hasAnyFilter(filters: Filters): boolean {
  return Boolean(filters.kind || filters.review_status || filters.visibility);
}

function parseLines(text: string): string[] {
  return text
    .split(/\r?\n+/)
    .map((line) => line.replace(/^[\s\-*•0-9.、]+/, "").trim())
    .filter(Boolean);
}

function textList(items: unknown[]): string[] {
  return items
    .map((item) => {
      if (typeof item === "string") return item;
      if (!item || typeof item !== "object") return "";
      const record = item as Record<string, unknown>;
      const reference = typeof record.ref === "string" ? record.ref : "";
      const source = typeof record.source === "string" ? record.source : "";
      return [reference, source].filter(Boolean).join(" / ") || "结构化资料";
    })
    .filter(Boolean);
}

function safetyTone(state?: string): "ok" | "warn" | "danger" | "neutral" {
  if (state === "safety_path") return "danger";
  if (state === "needs_human_review") return "warn";
  if (state === "low_risk" || state === "stabilized" || state === "closed") return "ok";
  return "neutral";
}

function EvidenceCard({ item }: { item: TherapeuticAssessmentEvidenceItem }) {
  const visibilityText = (item.visibility_scope || [])
    .map((scope) => mapLabel(VISIBILITY_LABELS, scope, "内部受限"))
    .join("、");
  const reviewLabel = mapLabel(REVIEW_STATUS_LABELS, item.review_status, "处理中");
  const originLabel = mapLabel(SOURCE_ORIGIN_LABELS, item.source_origin, "人工记录");
  const kindTone =
    item.kind === "O"
      ? "wbPill--teal"
      : item.kind === "H"
        ? "wbPill--warn"
        : item.kind === "U"
          ? "wbPill--danger"
          : "wbPill--neutral";

  return (
    <article className={`taEvidenceCard taEvidence-${item.kind}`}>
      <header>
        <div className="wbPillGroup">
          <span className={`wbPill ${kindTone}`}>
            {item.kind}（{KIND_LABELS[item.kind]}）
          </span>
          <span className="wbPill wbPill--neutral">{reviewLabel}</span>
          <span className="wbPill wbPill--neutral">{originLabel}</span>
        </div>
        <span className="wbMuted wbTabular">{formatDateTime(item.observed_at || item.created_at)}</span>
      </header>
      <p className="taEvidenceContent">{item.content}</p>
      <dl className="taEvidenceMeta">
        {item.source_ref ? (
          <div>
            <dt>资料来源</dt>
            <dd className="wbMono">{item.source_ref}</dd>
          </div>
        ) : null}
        {item.context ? (
          <div>
            <dt>发生情境</dt>
            <dd>{item.context}</dd>
          </div>
        ) : null}
        <div>
          <dt>可见范围</dt>
          <dd>{visibilityText || "研究团队"}</dd>
        </div>
        <div>
          <dt>方法局限</dt>
          <dd>{item.method_limitations || "未补充"}</dd>
        </div>
        {item.question_link ? (
          <div>
            <dt>关联议题</dt>
            <dd>{item.question_link}</dd>
          </div>
        ) : null}
      </dl>
      {item.kind === "H" ? (
        <div className="taHypothesisGrid" aria-label="假设核对">
          <section>
            <strong>支持依据</strong>
            {textList(item.supporting_evidence).length ? (
              textList(item.supporting_evidence).map((value) => <p key={value}>{value}</p>)
            ) : (
              <p className="wbMuted">尚未补充</p>
            )}
          </section>
          <section>
            <strong>反证线索</strong>
            {item.counter_evidence.length ? (
              item.counter_evidence.map((value) => <p key={value}>{value}</p>)
            ) : (
              <p className="wbMuted">尚未补充</p>
            )}
          </section>
          <section>
            <strong>其他可能解释</strong>
            {item.alternative_explanations.length ? (
              item.alternative_explanations.map((value) => <p key={value}>{value}</p>)
            ) : (
              <p className="wbMuted">尚未补充</p>
            )}
          </section>
          <section>
            <strong>参与者核对</strong>
            <p>{mapLabel(EVIDENCE_RECOGNITION_LABELS, item.participant_recognition, "尚未核对")}</p>
          </section>
        </div>
      ) : null}
      {item.kind === "U" ? (
        <p className="taUncertainty">
          待确认类型：{mapLabel(UNCERTAINTY_LABELS, item.uncertainty_type, "尚未核对确认")}
        </p>
      ) : null}
    </article>
  );
}

export function TherapeuticAssessmentWorkbench() {
  const locationState = useLocationState();
  const urlCaseId = useMemo(() => {
    const params = new URLSearchParams(locationState.search);
    return (params.get("case_id") || params.get("id") || "").trim();
  }, [locationState.search]);

  // Cases list & server pagination
  const [cases, setCases] = useState<TherapeuticAssessmentCase[]>([]);
  const [deepLinkedCase, setDeepLinkedCase] = useState<TherapeuticAssessmentCase | null>(null);
  const [casesTotal, setCasesTotal] = useState(0);
  const [casePage, setCasePage] = useState(1);
  const [selectedId, setSelectedId] = useState("");
  const [activeTab, setActiveTab] = useState<SubTabKey>("evidence");
  const [caseKeyword, setCaseKeyword] = useState("");
  const [caseStatusFilter, setCaseStatusFilter] = useState("");
  const [deepLinkNotice, setDeepLinkNotice] = useState("");

  // Runtime & KPI states (explicit load states so failures never silently degrade to "normal")
  const [queueItems, setQueueItems] = useState<TherapeuticAssessmentWorkQueueItem[]>([]);
  const [queueRuntime, setQueueRuntime] = useState<TherapeuticAssessmentQueueRuntime | null>(null);
  const [queueRuntimeState, setQueueRuntimeState] = useState<LoadState>("loading");
  const [queueRuntimeError, setQueueRuntimeError] = useState("");
  const [pubCounts, setPubCounts] = useState<PublicationCandidateStatusCounts>(EMPTY_PUB_COUNTS);
  const [pubCountsState, setPubCountsState] = useState<LoadState>("loading");
  const [lifecycleMetrics, setLifecycleMetrics] =
    useState<TherapeuticAssessmentLifecycleMetrics | null>(null);
  const [stopRecoveryStatus, setStopRecoveryStatus] =
    useState<TherapeuticAssessmentStopRecoveryStatus | null>(null);
  const [stopRecoveryState, setStopRecoveryState] = useState<LoadState>("loading");
  const [stopRecoveryError, setStopRecoveryError] = useState("");

  // Lazy-loaded policy & protocol state
  const [healthOpen, setHealthOpen] = useState(false);
  const [loadingPolicies, setLoadingPolicies] = useState(false);
  const [productionContract, setProductionContract] =
    useState<TherapeuticAssessmentProductionContract | null>(null);
  const [adultLaunchScope, setAdultLaunchScope] =
    useState<TherapeuticAssessmentAdultLaunchScope | null>(null);
  const [childPolicy, setChildPolicy] = useState<TherapeuticAssessmentChildPolicy | null>(null);
  const [multiPartyPolicy, setMultiPartyPolicy] =
    useState<TherapeuticAssessmentMultiPartyPolicy | null>(null);
  const [aiAssistPolicy, setAiAssistPolicy] =
    useState<TherapeuticAssessmentAiAssistPolicy | null>(null);
  const [methodCatalog, setMethodCatalog] =
    useState<TherapeuticAssessmentMethodCatalog | null>(null);
  const [researchProtocol, setResearchProtocol] =
    useState<TherapeuticAssessmentResearchProtocol | null>(null);

  // Per-case detail state (synchronously cleared on every case switch to prevent cross-case contamination)
  const [caseDetailReady, setCaseDetailReady] = useState(false);
  const [loadingCaseDetail, setLoadingCaseDetail] = useState(false);
  const [workbench, setWorkbench] = useState<WorkbenchPayload | null>(null);
  const [allCaseEvidence, setAllCaseEvidence] = useState<TherapeuticAssessmentEvidenceItem[]>([]);
  const [launchScreening, setLaunchScreening] =
    useState<TherapeuticAssessmentLaunchScreening | null>(null);
  const [authorizations, setAuthorizations] = useState<AuthorizationState>(DENIED_AUTHORIZATIONS);
  const [authLoadState, setAuthLoadState] = useState<LoadState>("idle");
  const [authErrorText, setAuthErrorText] = useState("");
  const [filters, setFilters] = useState<Filters>({});
  const [evidencePage, setEvidencePage] = useState(1);

  // Drafting & structured feedback state
  const [internalNotes, setInternalNotes] = useState("");
  const [participantVisibleDraft, setParticipantVisibleDraft] = useState("");
  const [savedInternalNotes, setSavedInternalNotes] = useState("");
  const [savedParticipantDraft, setSavedParticipantDraft] = useState("");
  const [draftConflict, setDraftConflict] = useState<DraftConflictState | null>(null);
  const [selectedEvidenceIds, setSelectedEvidenceIds] = useState<string[]>([]);
  const [observationsText, setObservationsText] = useState("");
  const [alternativesText, setAlternativesText] = useState("");
  const [uncertaintyText, setUncertaintyText] = useState("");
  const [nextStepText, setNextStepText] = useState("");
  const [feedbackLayer, setFeedbackLayer] = useState<"layer_1" | "layer_2">("layer_1");
  const [letterTitle, setLetterTitle] = useState(DEFAULT_LETTER_TITLE);
  const [lifecycleNote, setLifecycleNote] = useState("");

  // AI assist candidate state
  const [aiCandidates, setAiCandidates] = useState<TherapeuticAssessmentAiAssistCandidate[]>([]);
  const [activeAiBatchId, setActiveAiBatchId] = useState("");
  const [aiTask, setAiTask] = useState<TherapeuticAssessmentAiAssistTask>("question_candidates");
  const [selectedCandidateIndex, setSelectedCandidateIndex] = useState(0);
  const [aiEditedText, setAiEditedText] = useState("");
  const [aiBaselineText, setAiBaselineText] = useState("");

  // Async & feedback states
  const [loading, setLoading] = useState(true);
  const [loadingEvidence, setLoadingEvidence] = useState(false);
  const [saving, setSaving] = useState(false);
  const [pageError, setPageError] = useState<StructuredError | null>(null);
  const [actionError, setActionError] = useState<StructuredError | null>(null);
  const [toast, setToast] = useState("");
  const [confirmDialog, setConfirmDialog] = useState<ConfirmDialogState | null>(null);

  // Refs for guards, aborts, stable idempotency keys, and shortcuts
  const confirmDialogRef = useRef<HTMLDialogElement>(null);
  const caseSearchInputRef = useRef<HTMLInputElement | null>(null);
  const loadSeqRef = useRef(0);
  const loadAbortRef = useRef<AbortController | null>(null);
  const caseReqSeqRef = useRef(0);
  const caseAbortRef = useRef<AbortController | null>(null);
  const evidenceReqSeqRef = useRef(0);
  const evidenceAbortRef = useRef<AbortController | null>(null);
  const idempotencyKeysRef = useRef<Record<string, { signature: string; key: string }>>({});
  const selectedIdRef = useRef(selectedId);
  const urlCaseIdRef = useRef(urlCaseId);
  const healthOpenRef = useRef(healthOpen);
  const loadingPoliciesRef = useRef(false);
  const policiesLoadedRef = useRef(false);

  selectedIdRef.current = selectedId;
  urlCaseIdRef.current = urlCaseId;
  healthOpenRef.current = healthOpen;

  const getStableKey = useCallback((slot: string, prefix: string, signature: string): string => {
    const existing = idempotencyKeysRef.current[slot];
    if (existing && existing.signature === signature) {
      return existing.key;
    }
    const nextKey = createIdempotencyKey(prefix);
    idempotencyKeysRef.current[slot] = { signature, key: nextKey };
    return nextKey;
  }, []);

  const clearStableKey = useCallback((slot: string) => {
    delete idempotencyKeysRef.current[slot];
  }, []);

  // Synchronously wipe every piece of case-specific state before switching cases.
  const clearCaseScopedState = useCallback((nextCaseId: string) => {
    caseReqSeqRef.current += 1;
    evidenceReqSeqRef.current += 1;
    caseAbortRef.current?.abort();
    evidenceAbortRef.current?.abort();
    idempotencyKeysRef.current = {};

    setCaseDetailReady(false);
    setLoadingCaseDetail(Boolean(nextCaseId));
    setLoadingEvidence(false);
    setWorkbench(null);
    setDraftConflict(null);
    setActionError(null);

    setInternalNotes("");
    setParticipantVisibleDraft("");
    setSavedInternalNotes("");
    setSavedParticipantDraft("");
    setAllCaseEvidence([]);
    setSelectedEvidenceIds([]);
    setObservationsText("");
    setAlternativesText("");
    setUncertaintyText("");
    setNextStepText("");
    setFeedbackLayer("layer_1");
    setLetterTitle(DEFAULT_LETTER_TITLE);
    setLifecycleNote("");

    setAuthorizations(DENIED_AUTHORIZATIONS);
    setAuthLoadState(nextCaseId ? "loading" : "idle");
    setAuthErrorText("");

    setAiCandidates([]);
    setActiveAiBatchId("");
    setSelectedCandidateIndex(0);
    setAiEditedText("");
    setAiBaselineText("");
    setLaunchScreening(null);

    setFilters({});
    setEvidencePage(1);
  }, []);

  const allLoadedCases = useMemo(() => {
    if (deepLinkedCase && !cases.some((item) => item.id === deepLinkedCase.id)) {
      return [deepLinkedCase, ...cases];
    }
    return cases;
  }, [cases, deepLinkedCase]);

  const selected = useMemo(
    () => allLoadedCases.find((item) => item.id === selectedId) || null,
    [allLoadedCases, selectedId],
  );
  const selectedIsWithdrawn = useMemo(() => isWithdrawnReceipt(selected), [selected]);

  const latestFeedback = useMemo(
    () => selected?.feedback_versions?.slice(-1)[0] || null,
    [selected],
  );
  const activeAiCandidate = useMemo(
    () => aiCandidates.find((item) => item.id === activeAiBatchId) || aiCandidates[0] || null,
    [aiCandidates, activeAiBatchId],
  );

  const evidencePool = useMemo(() => {
    if (allCaseEvidence.length) return allCaseEvidence;
    return workbench?.evidence_items || [];
  }, [allCaseEvidence, workbench]);

  const filteredCases = useMemo(() => {
    const kw = caseKeyword.trim().toLowerCase();
    return allLoadedCases.filter((item) => {
      if (caseStatusFilter && item.workflow_state !== caseStatusFilter) return false;
      if (!kw) return true;
      const haystack = [
        caseDisplayQuestion(item),
        item.id,
        caseLevelDisplay(item),
        WORKFLOW_LABELS[item.workflow_state] || "",
      ]
        .join(" ")
        .toLowerCase();
      return haystack.includes(kw);
    });
  }, [allLoadedCases, caseKeyword, caseStatusFilter]);

  const isDirty = useMemo(() => {
    if (!selected || !caseDetailReady || selectedIsWithdrawn) return false;
    return (
      internalNotes !== savedInternalNotes ||
      participantVisibleDraft !== savedParticipantDraft ||
      observationsText.trim().length > 0 ||
      alternativesText.trim().length > 0 ||
      uncertaintyText.trim().length > 0 ||
      nextStepText.trim().length > 0 ||
      lifecycleNote.trim().length > 0 ||
      letterTitle !== DEFAULT_LETTER_TITLE ||
      aiEditedText !== aiBaselineText
    );
  }, [
    selected,
    caseDetailReady,
    selectedIsWithdrawn,
    internalNotes,
    savedInternalNotes,
    participantVisibleDraft,
    savedParticipantDraft,
    observationsText,
    alternativesText,
    uncertaintyText,
    nextStepText,
    lifecycleNote,
    letterTitle,
    aiEditedText,
    aiBaselineText,
  ]);

  // Safety lock: whenever stop-recovery failed/unknown OR ordinary flow paused OR queue paused, lock all writes.
  const safetyWriteLocked = useMemo(() => {
    if (stopRecoveryState !== "ok" || !stopRecoveryStatus) return true;
    if (!stopRecoveryStatus.ordinary_flow_enabled) return true;
    if (queueRuntime?.paused) return true;
    return false;
  }, [queueRuntime, stopRecoveryState, stopRecoveryStatus]);

  const workbenchMatchesSelected = Boolean(
    selected &&
      workbench &&
      workbench.case?.id === selected.id &&
      workbench.draft?.case_id === selected.id,
  );

  const canWriteSelectedCase = Boolean(
    selected &&
      !selectedIsWithdrawn &&
      caseDetailReady &&
      !loadingCaseDetail &&
      !safetyWriteLocked &&
      authLoadState === "ok",
  );

  const loadPolicies = useCallback(async (force = false) => {
    if (loadingPoliciesRef.current) return;
    if (policiesLoadedRef.current && !force) return;
    loadingPoliciesRef.current = true;
    setLoadingPolicies(true);
    try {
      const [contractRes, launchRes, childRes, multiRes, aiRes, methodRes, protocolRes] =
        await Promise.allSettled([
          therapeuticAssessmentWorkbenchApi.getProductionContract(),
          therapeuticAssessmentWorkbenchApi.getAdultLaunchScope(),
          therapeuticAssessmentWorkbenchApi.getChildPolicy(),
          therapeuticAssessmentWorkbenchApi.getMultiPartyPolicy(),
          therapeuticAssessmentWorkbenchApi.getAiAssistPolicy(),
          therapeuticAssessmentWorkbenchApi.getMethodLibrary(),
          therapeuticAssessmentWorkbenchApi.getResearchProtocol(),
        ]);
      if (contractRes.status === "fulfilled") setProductionContract(contractRes.value);
      if (launchRes.status === "fulfilled") setAdultLaunchScope(launchRes.value);
      if (childRes.status === "fulfilled") setChildPolicy(childRes.value);
      if (multiRes.status === "fulfilled") setMultiPartyPolicy(multiRes.value);
      if (aiRes.status === "fulfilled") setAiAssistPolicy(aiRes.value);
      if (methodRes.status === "fulfilled") setMethodCatalog(methodRes.value);
      if (protocolRes.status === "fulfilled") setResearchProtocol(protocolRes.value);
      policiesLoadedRef.current = true;
    } finally {
      loadingPoliciesRef.current = false;
      setLoadingPolicies(false);
    }
  }, []);

  const loadRuntimeAndKpis = useCallback(async (signal?: AbortSignal) => {
    setStopRecoveryState("loading");
    setStopRecoveryError("");
    setQueueRuntimeState("loading");
    setQueueRuntimeError("");
    setPubCountsState("loading");

    const [queueRes, runtimeRes, pubRes, lifecycleRes, stopRes] = await Promise.allSettled([
      therapeuticAssessmentWorkbenchApi.listWorkQueue("", { signal }),
      therapeuticAssessmentWorkbenchApi.getQueueRuntime({ signal }),
      therapeuticAssessmentWorkbenchApi.getPublicationCandidateStatusCounts({ signal }),
      therapeuticAssessmentWorkbenchApi.getLifecycleMetrics({ signal }),
      therapeuticAssessmentWorkbenchApi.getStopRecoveryStatus({ signal }),
    ]);

    if (signal?.aborted) return;

    if (queueRes.status === "fulfilled") {
      setQueueItems(queueRes.value.items);
    }

    if (runtimeRes.status === "fulfilled") {
      setQueueRuntime(runtimeRes.value);
      setQueueRuntimeState("ok");
      setQueueRuntimeError("");
    } else {
      setQueueRuntime(null);
      setQueueRuntimeState("error");
      setQueueRuntimeError(classifyError(runtimeRes.reason, "队列运行状态读取失败。").message);
    }

    if (pubRes.status === "fulfilled") {
      setPubCounts(pubRes.value);
      setPubCountsState("ok");
    } else {
      setPubCounts(EMPTY_PUB_COUNTS);
      setPubCountsState("error");
    }

    if (lifecycleRes.status === "fulfilled") {
      setLifecycleMetrics(lifecycleRes.value);
    }

    if (stopRes.status === "fulfilled") {
      setStopRecoveryStatus(stopRes.value);
      setStopRecoveryState("ok");
      setStopRecoveryError("");
    } else {
      // Critical P1: never degrade stop-recovery failure into "normal operation".
      setStopRecoveryStatus(null);
      setStopRecoveryState("error");
      const structured = classifyError(stopRes.reason, "安全暂停保护状态读取失败。");
      setStopRecoveryError(structured.message);
      if (structured.status === 401) {
        setPageError(structured);
      }
    }
  }, []);

  const loadCasesPage = useCallback(
    async (targetPage: number, options: { preserveSelection?: boolean } = {}) => {
      const seq = ++loadSeqRef.current;
      loadAbortRef.current?.abort();
      const controller = new AbortController();
      loadAbortRef.current = controller;

      const requestedCaseId = urlCaseIdRef.current;
      setLoading(true);
      setPageError(null);
      setDeepLinkNotice("");

      const runtimePromise = loadRuntimeAndKpis(controller.signal);

      try {
        const offset = (targetPage - 1) * CASES_PAGE_SIZE;
        const result = await therapeuticAssessmentWorkbenchApi.listCases(
          { limit: CASES_PAGE_SIZE, offset },
          { signal: controller.signal },
        );
        if (seq !== loadSeqRef.current) return;
        setCases(result.items);
        setCasesTotal(Number(result.total ?? result.count ?? result.items.length));

        const currentSelected = selectedIdRef.current;

        if (requestedCaseId) {
          const foundInPage = result.items.find((item) => item.id === requestedCaseId);
          if (foundInPage) {
            setDeepLinkedCase(null);
            if (currentSelected !== foundInPage.id) {
              clearCaseScopedState(foundInPage.id);
              setSelectedId(foundInPage.id);
            }
          } else {
            // Strict ?case_id= lookup: try direct fetch, never silently fall back to another case!
            try {
              const directCase = await therapeuticAssessmentWorkbenchApi.getCase(requestedCaseId, {
                signal: controller.signal,
              });
              if (seq !== loadSeqRef.current) return;
              setDeepLinkedCase(directCase);
              if (currentSelected !== directCase.id) {
                clearCaseScopedState(directCase.id);
                setSelectedId(directCase.id);
              }
            } catch (directErr) {
              if (directErr instanceof DomainApiError && directErr.code === "aborted") return;
              if (seq !== loadSeqRef.current) return;
              setDeepLinkedCase(null);
              clearCaseScopedState("");
              setSelectedId("");
              const errInfo = classifyError(
                directErr,
                `链接指定的个案编号（${requestedCaseId}）不在当前账号可访问范围内。`,
              );
              setDeepLinkNotice(
                `链接指定的个案编号（${requestedCaseId}）无法打开：${errInfo.message} 已锁定不自动切换至其他个案。`,
              );
            }
          }
        } else {
          setDeepLinkedCase(null);
          if (
            options.preserveSelection &&
            currentSelected &&
            result.items.some((item) => item.id === currentSelected)
          ) {
            // Keep current selected case without wiping unsaved draft!
          } else if (
            currentSelected &&
            result.items.some((item) => item.id === currentSelected)
          ) {
            // Still on this page
          } else {
            const firstId = result.items[0]?.id || "";
            if (firstId !== currentSelected) {
              clearCaseScopedState(firstId);
              setSelectedId(firstId);
            }
          }
        }
      } catch (caught) {
        if (caught instanceof DomainApiError && caught.code === "aborted") return;
        if (seq !== loadSeqRef.current) return;
        setCases([]);
        setCasesTotal(0);
        setDeepLinkedCase(null);
        clearCaseScopedState("");
        setSelectedId("");
        setPageError(classifyError(caught, "协作记录列表暂时无法读取。"));
      } finally {
        if (seq === loadSeqRef.current) setLoading(false);
      }

      await runtimePromise;
      if (seq === loadSeqRef.current && healthOpenRef.current) {
        void loadPolicies(true);
      }
    },
    [clearCaseScopedState, loadPolicies, loadRuntimeAndKpis],
  );

  // Fetch evidence page ONLY (when paging or changing evidence filters) — NEVER overwrites unsaved draft text!
  const fetchEvidencePageOnly = useCallback(
    async (caseId: string, nextFilters: Filters, nextPage: number) => {
      const seq = ++evidenceReqSeqRef.current;
      evidenceAbortRef.current?.abort();
      const controller = new AbortController();
      evidenceAbortRef.current = controller;

      setLoadingEvidence(true);
      try {
        const result = await therapeuticAssessmentWorkbenchApi.getResearcherWorkbench(
          caseId,
          {
            ...nextFilters,
            page: nextPage,
            page_size: EVIDENCE_PAGE_SIZE,
          },
          { signal: controller.signal },
        );
        if (seq !== evidenceReqSeqRef.current || caseId !== selectedIdRef.current) return;
        setWorkbench((prev) => {
          if (!prev || prev.case.id !== caseId) return result;
          return {
            ...result,
            // Preserve the draft reference version currently being edited so paging never silently clobbers draft state
            draft: prev.draft,
          };
        });
      } catch (caught) {
        if (caught instanceof DomainApiError && caught.code === "aborted") return;
        if (seq !== evidenceReqSeqRef.current || caseId !== selectedIdRef.current) return;
        const structured = classifyError(caught, "证据分页读取失败，请重试。");
        setActionError(structured);
        if (structured.status === 401) setPageError(structured);
      } finally {
        if (seq === evidenceReqSeqRef.current) setLoadingEvidence(false);
      }
    },
    [],
  );

  // Load authorizations for a specific case with strict 500/network vs 200-denied distinction
  const loadAuthorizationsForCase = useCallback(
    async (caseId: string, seq: number, signal?: AbortSignal) => {
      setAuthLoadState("loading");
      setAuthErrorText("");
      try {
        const [workbenchDraft, feedbackDraft, feedbackReview] = await Promise.all([
          therapeuticAssessmentWorkbenchApi.getAuthorizationStatus(caseId, "workbench_draft", {
            signal,
          }),
          therapeuticAssessmentWorkbenchApi.getAuthorizationStatus(caseId, "feedback_draft", {
            signal,
          }),
          therapeuticAssessmentWorkbenchApi.getAuthorizationStatus(caseId, "feedback_review", {
            signal,
          }),
        ]);
        if (seq !== caseReqSeqRef.current || caseId !== selectedIdRef.current) return;
        setAuthorizations({
          workbench_draft: workbenchDraft,
          feedback_draft: feedbackDraft,
          feedback_review: feedbackReview,
        });
        setAuthLoadState("ok");
        setAuthErrorText("");
      } catch (caught) {
        if (caught instanceof DomainApiError && caught.code === "aborted") return;
        if (seq !== caseReqSeqRef.current || caseId !== selectedIdRef.current) return;
        const structured = classifyError(caught, "个案任务授权状态读取失败。");
        setAuthorizations(DENIED_AUTHORIZATIONS);
        setAuthLoadState("error");
        setAuthErrorText(structured.message);
        if (structured.status === 401) {
          setPageError(structured);
        }
      }
    },
    [],
  );

  // Initial load for a newly selected case (hydrates draft, restores saved filters & selected evidence, loads auth/evidence/AI/screening)
  useEffect(() => {
    if (!selectedId) {
      setCaseDetailReady(false);
      setLoadingCaseDetail(false);
      return;
    }

    const currentCase = allLoadedCases.find((item) => item.id === selectedId);
    if (isWithdrawnReceipt(currentCase)) {
      setCaseDetailReady(false);
      setLoadingCaseDetail(false);
      setAuthLoadState("idle");
      return;
    }

    const seq = ++caseReqSeqRef.current;
    caseAbortRef.current?.abort();
    const controller = new AbortController();
    caseAbortRef.current = controller;

    setCaseDetailReady(false);
    setLoadingCaseDetail(true);
    setLoadingEvidence(true);

    const authPromise = loadAuthorizationsForCase(selectedId, seq, controller.signal);

    const primaryPromise = therapeuticAssessmentWorkbenchApi
      .getResearcherWorkbench(
        selectedId,
        { page: 1, page_size: EVIDENCE_PAGE_SIZE },
        { signal: controller.signal },
      )
      .then(async (initialWorkbench) => {
        if (seq !== caseReqSeqRef.current || selectedId !== selectedIdRef.current) return;

        // Hydrate draft & restore saved filters and selected evidence (P2)
        const restoredFilters = normalizeDraftFilters(initialWorkbench.draft.filters);
        const restoredEvidenceId = initialWorkbench.draft.selected_evidence_id || null;

        setInternalNotes(initialWorkbench.draft.internal_notes || "");
        setParticipantVisibleDraft(initialWorkbench.draft.participant_visible_draft || "");
        setSavedInternalNotes(initialWorkbench.draft.internal_notes || "");
        setSavedParticipantDraft(initialWorkbench.draft.participant_visible_draft || "");
        setDraftConflict(null);
        setFilters(restoredFilters);
        setEvidencePage(1);
        setSelectedEvidenceIds(restoredEvidenceId ? [restoredEvidenceId] : []);

        if (hasAnyFilter(restoredFilters)) {
          try {
            const filteredWorkbench =
              await therapeuticAssessmentWorkbenchApi.getResearcherWorkbench(
                selectedId,
                {
                  ...restoredFilters,
                  page: 1,
                  page_size: EVIDENCE_PAGE_SIZE,
                },
                { signal: controller.signal },
              );
            if (seq !== caseReqSeqRef.current || selectedId !== selectedIdRef.current) return;
            setWorkbench(filteredWorkbench);
          } catch {
            if (seq !== caseReqSeqRef.current || selectedId !== selectedIdRef.current) return;
            setWorkbench(initialWorkbench);
          }
        } else {
          setWorkbench(initialWorkbench);
        }
        setCaseDetailReady(true);
      })
      .catch((caught) => {
        if (caught instanceof DomainApiError && caught.code === "aborted") return;
        if (seq !== caseReqSeqRef.current || selectedId !== selectedIdRef.current) return;
        setWorkbench(null);
        setCaseDetailReady(false);
        const structured = classifyError(caught, "证据工作台暂时无法读取。");
        setActionError(structured);
        if (structured.status === 401) setPageError(structured);
      });

    const secondaryPromise = Promise.allSettled([
      therapeuticAssessmentWorkbenchApi.listEvidence(selectedId, { signal: controller.signal }),
      therapeuticAssessmentWorkbenchApi.listAiAssistCandidates(selectedId, {
        signal: controller.signal,
      }),
      therapeuticAssessmentWorkbenchApi.getLaunchScreening(selectedId, {
        signal: controller.signal,
      }),
    ]).then(([evRes, aiRes, screenRes]) => {
      if (seq !== caseReqSeqRef.current || selectedId !== selectedIdRef.current) return;
      if (evRes.status === "fulfilled") {
        setAllCaseEvidence(evRes.value.items);
      } else {
        setAllCaseEvidence([]);
      }
      if (aiRes.status === "fulfilled") {
        const items = aiRes.value.items;
        setAiCandidates(items);
        const first = items[0] || null;
        setActiveAiBatchId(first?.id || "");
        if (first) {
          const initialIdx =
            typeof first.selected_candidate_index === "number" &&
            first.selected_candidate_index >= 0 &&
            first.selected_candidate_index < first.candidates.length
              ? first.selected_candidate_index
              : 0;
          setSelectedCandidateIndex(initialIdx);
          const initialText = first.reviewer_text || first.candidates[initialIdx]?.text || "";
          setAiEditedText(initialText);
          setAiBaselineText(initialText);
        } else {
          setSelectedCandidateIndex(0);
          setAiEditedText("");
          setAiBaselineText("");
        }
      } else {
        setAiCandidates([]);
        setActiveAiBatchId("");
      }
      if (screenRes.status === "fulfilled") {
        setLaunchScreening(screenRes.value);
      } else {
        setLaunchScreening(null);
      }
    });

    void Promise.allSettled([authPromise, primaryPromise, secondaryPromise]).finally(() => {
      if (seq === caseReqSeqRef.current) {
        setLoadingCaseDetail(false);
        setLoadingEvidence(false);
      }
    });

    return () => {
      controller.abort();
    };
    // Intentionally keyed ONLY on selectedId so paging/filtering or list refreshes NEVER re-trigger full case reset!
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId, loadAuthorizationsForCase]);

  useEffect(() => {
    void loadCasesPage(casePage, { preserveSelection: true });
    return () => {
      loadAbortRef.current?.abort();
    };
  }, [casePage, loadCasesPage]);

  // Listen to external URL ?case_id= changes
  useEffect(() => {
    if (!urlCaseId || urlCaseId === selectedIdRef.current) return;
    void loadCasesPage(casePage, { preserveSelection: false });
  }, [urlCaseId, casePage, loadCasesPage]);

  // Listen to global admin shell refresh event (preserves unsaved draft in active case)
  useEffect(() => {
    const onGlobalRefresh = () => {
      setToast("");
      setActionError(null);
      void loadCasesPage(casePage, { preserveSelection: true });
    };
    window.addEventListener(ADMIN_REFRESH_EVENT, onGlobalRefresh);
    return () => window.removeEventListener(ADMIN_REFRESH_EVENT, onGlobalRefresh);
  }, [casePage, loadCasesPage]);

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

  const commitCaseSwitch = useCallback(
    (nextCaseId: string) => {
      clearCaseScopedState(nextCaseId);
      setSelectedId(nextCaseId);
      setDeepLinkNotice("");
      if (urlCaseId !== nextCaseId) {
        navigate(
          nextCaseId
            ? `/research/therapeutic-assessment?case_id=${encodeURIComponent(nextCaseId)}`
            : "/research/therapeutic-assessment",
          { replace: true, preserveScroll: true },
        );
      }
    },
    [clearCaseScopedState, urlCaseId],
  );

  const requestSelectCase = useCallback(
    (nextCaseId: string) => {
      if (nextCaseId === selectedIdRef.current) return;
      if (isDirty) {
        setConfirmDialog({
          kind: "discard_switch",
          title: "当前个案存在未保存草稿",
          body: "切换至其他个案后，当前尚未保存的工作台备注、书面反馈结构化字段或人工修订文本将会丢失。是否放弃更改并切换？",
          confirmLabel: "放弃更改并切换",
          danger: true,
          targetCaseId: nextCaseId,
        });
        return;
      }
      commitCaseSwitch(nextCaseId);
    },
    [commitCaseSwitch, isDirty],
  );

  const handleStepCase = useCallback(
    (step: -1 | 1) => {
      if (!filteredCases.length) return;
      const idx = filteredCases.findIndex((item) => item.id === selectedIdRef.current);
      const nextIdx =
        idx < 0 ? 0 : Math.max(0, Math.min(filteredCases.length - 1, idx + step));
      const target = filteredCases[nextIdx];
      if (target) requestSelectCase(target.id);
    },
    [filteredCases, requestSelectCase],
  );

  useWorkbenchShortcuts({
    enabled: true,
    onNext: () => handleStepCase(1),
    onPrev: () => handleStepCase(-1),
    onFocusSearch: () => caseSearchInputRef.current?.focus(),
    onEscape: () => {
      if (!saving) setConfirmDialog(null);
    },
  });

  const changeFilter = (name: keyof Filters, value: string) => {
    if (!selected || selectedIsWithdrawn) return;
    const nextFilters: Filters = { ...filters, [name]: value };
    setFilters(nextFilters);
    setEvidencePage(1);
    void fetchEvidencePageOnly(selected.id, nextFilters, 1);
  };

  const changeEvidencePage = (nextPage: number) => {
    if (!selected || selectedIsWithdrawn) return;
    setEvidencePage(nextPage);
    void fetchEvidencePageOnly(selected.id, filters, nextPage);
  };

  const toggleEvidenceSelection = (evidenceId: string) => {
    setSelectedEvidenceIds((current) =>
      current.includes(evidenceId)
        ? current.filter((id) => id !== evidenceId)
        : [...current, evidenceId],
    );
  };

  const buildStructuredFromSelectedEvidence = (alsoFillParticipantDraft: boolean) => {
    const picked = evidencePool.filter((item) => selectedEvidenceIds.includes(item.id));
    if (!picked.length) {
      setActionError({
        status: 400,
        code: "validation_error",
        message: "请先在上方勾选至少一条真实的 O / P / H / U 证据条目。",
      });
      return;
    }
    setActionError(null);

    const observations: string[] = [];
    const alternatives: string[] = [];
    const uncertainties: string[] = [];

    for (const item of picked) {
      if (item.kind === "O" || item.kind === "P") {
        observations.push(item.content.trim());
      } else if (item.kind === "H") {
        if (item.alternative_explanations.length) {
          item.alternative_explanations.forEach((alt) => {
            if (alt.trim()) alternatives.push(alt.trim());
          });
        }
        if (item.counter_evidence.length) {
          item.counter_evidence.forEach((counter) => {
            if (counter.trim()) alternatives.push(`反证线索：${counter.trim()}`);
          });
        }
        if (
          !item.alternative_explanations.length &&
          !item.counter_evidence.length &&
          item.content.trim()
        ) {
          alternatives.push(`待核对视角：${item.content.trim()}`);
        }
      } else if (item.kind === "U") {
        const uType = mapLabel(UNCERTAINTY_LABELS, item.uncertainty_type, "待核对项");
        uncertainties.push(`（${uType}）${item.content.trim()}`);
      }
      if (item.method_limitations?.trim()) {
        const limitation = `方法局限：${item.method_limitations.trim()}`;
        if (!uncertainties.includes(limitation)) uncertainties.push(limitation);
      }
    }

    const nextObservationsText = observations.join("\n");
    const nextAlternativesText = alternatives.join("\n");
    const nextUncertaintyText = uncertainties.join("；");

    if (nextObservationsText) setObservationsText(nextObservationsText);
    if (nextAlternativesText) setAlternativesText(nextAlternativesText);
    if (nextUncertaintyText) setUncertaintyText(nextUncertaintyText);

    if (alsoFillParticipantDraft) {
      const sections: string[] = [];
      if (observations.length) {
        sections.push(
          `一、我们共同整理到的观察线索：\n${observations.map((v, i) => `${i + 1}. ${v}`).join("\n")}`,
        );
      }
      if (alternatives.length) {
        sections.push(
          `二、可供一起核对的其他理解角度：\n${alternatives.map((v, i) => `${i + 1}. ${v}`).join("\n")}`,
        );
      }
      if (uncertainties.length) {
        sections.push(
          `三、当前仍需共同确认的未知项与范围局限：\n${uncertainties.join("；")}`,
        );
      }
      if (nextStepText.trim()) {
        sections.push(`四、建议的下一小步：\n${nextStepText.trim()}`);
      }
      if (sections.length) {
        setParticipantVisibleDraft(sections.join("\n\n"));
      }
    }
    setToast(
      alsoFillParticipantDraft
        ? `已依据 ${picked.length} 条真实证据拼装结构化要点并填入参与者反馈草稿。`
        : `已从 ${picked.length} 条真实证据提取观察、替代解释与未知项，请逐项核对补充。`,
    );
  };

  const saveDraft = async () => {
    if (
      !selected ||
      !workbench ||
      !canWriteSelectedCase ||
      !workbenchMatchesSelected ||
      selected.id !== selectedIdRef.current
    ) {
      return;
    }
    const targetCaseId = selected.id;
    const primaryEvidenceId = selectedEvidenceIds[0] || null;
    const payload = {
      internal_notes: internalNotes,
      participant_visible_draft: participantVisibleDraft,
      filters,
      selected_evidence_id: primaryEvidenceId,
      expected_version: workbench.draft.version,
    };
    const signature = JSON.stringify({ caseId: targetCaseId, ...payload });
    const key = getStableKey("workbench_draft", "web-ta-wb", signature);

    setSaving(true);
    setActionError(null);
    setDraftConflict(null);
    try {
      const draft = await therapeuticAssessmentWorkbenchApi.saveResearcherDraft(
        targetCaseId,
        payload,
        key,
      );
      if (targetCaseId !== selectedIdRef.current) return;
      clearStableKey("workbench_draft");
      setWorkbench((prev) => (prev && prev.case.id === targetCaseId ? { ...prev, draft } : prev));
      setSavedInternalNotes(draft.internal_notes);
      setSavedParticipantDraft(draft.participant_visible_draft);
      setToast(`工作台草稿已保存（第 ${draft.version} 版）。`);
    } catch (caught) {
      if (targetCaseId !== selectedIdRef.current) return;
      if (caught instanceof DomainApiError && caught.status === 409) {
        if (caught.code === "idempotency_conflict") {
          clearStableKey("workbench_draft");
        }
        // Fetch fresh server draft metadata WITHOUT overwriting user's local textarea!
        let latestDraft: TherapeuticAssessmentResearcherDraft | null = null;
        try {
          const fresh = await therapeuticAssessmentWorkbenchApi.getResearcherWorkbench(
            targetCaseId,
            { ...filters, page: evidencePage, page_size: EVIDENCE_PAGE_SIZE },
          );
          if (targetCaseId === selectedIdRef.current) {
            latestDraft = fresh.draft;
          }
        } catch {
          latestDraft = null;
        }
        setDraftConflict({
          message: caught.message || "工作台草稿版本号发生冲突，请选择保留本地草稿或放弃重载。",
          latestDraft,
        });
      } else {
        const structured = classifyError(caught, "工作台草稿保存失败。");
        setActionError(structured);
        if (structured.status === 401) setPageError(structured);
      }
    } finally {
      setSaving(false);
    }
  };

  const resolveDraftConflictKeepLocal = () => {
    if (!draftConflict || !selected) return;
    if (draftConflict.latestDraft) {
      const latest = draftConflict.latestDraft;
      setWorkbench((prev) => (prev && prev.case.id === selected.id ? { ...prev, draft: latest } : prev));
      clearStableKey("workbench_draft");
      setDraftConflict(null);
      setToast(`已保留您的本地编辑并同步至最新版本号（第 ${latest.version} 版），请重新点击「保存工作台草稿」。`);
    } else {
      // Retry fetching latest version if initial refresh failed
      void therapeuticAssessmentWorkbenchApi
        .getResearcherWorkbench(selected.id, { ...filters, page: evidencePage, page_size: EVIDENCE_PAGE_SIZE })
        .then((fresh) => {
          if (selected.id !== selectedIdRef.current) return;
          setWorkbench((prev) =>
            prev && prev.case.id === selected.id ? { ...prev, draft: fresh.draft } : prev,
          );
          clearStableKey("workbench_draft");
          setDraftConflict(null);
          setToast(
            `已保留本地编辑并同步至最新版本号（第 ${fresh.draft.version} 版），请重新点击保存。`,
          );
        })
        .catch((caught) => {
          setActionError(classifyError(caught, "同步最新版本号失败，请重试。"));
        });
    }
  };

  const resolveDraftConflictReloadServer = async () => {
    if (!selected) return;
    setSaving(true);
    try {
      const fresh = await therapeuticAssessmentWorkbenchApi.getResearcherWorkbench(selected.id, {
        ...filters,
        page: evidencePage,
        page_size: EVIDENCE_PAGE_SIZE,
      });
      if (selected.id !== selectedIdRef.current) return;
      setWorkbench(fresh);
      setInternalNotes(fresh.draft.internal_notes || "");
      setParticipantVisibleDraft(fresh.draft.participant_visible_draft || "");
      setSavedInternalNotes(fresh.draft.internal_notes || "");
      setSavedParticipantDraft(fresh.draft.participant_visible_draft || "");
      setFilters(normalizeDraftFilters(fresh.draft.filters));
      setSelectedEvidenceIds(
        fresh.draft.selected_evidence_id ? [fresh.draft.selected_evidence_id] : [],
      );
      clearStableKey("workbench_draft");
      setDraftConflict(null);
      setToast(`已放弃本地草稿并重载服务端最新版本（第 ${fresh.draft.version} 版）。`);
    } catch (caught) {
      setActionError(classifyError(caught, "重载服务端草稿失败，请重试。"));
    } finally {
      setSaving(false);
    }
  };

  const createFeedbackDraft = async () => {
    if (!selected || !canWriteSelectedCase || !workbenchMatchesSelected) return;
    const pickedEvidence = evidencePool.filter((item) => selectedEvidenceIds.includes(item.id));
    if (!pickedEvidence.length) {
      setActionError({
        status: 400,
        code: "validation_error",
        message: "请至少勾选一条当前个案的真实 O / P / H / U 证据条目作为反馈依据。",
      });
      return;
    }
    const observations = parseLines(observationsText);
    const alternatives = parseLines(alternativesText);
    if (!observations.length) {
      setActionError({
        status: 400,
        code: "validation_error",
        message: "请填写真实的观察要点（O / P），或点击上方按钮从勾选证据生成。",
      });
      return;
    }
    if (!alternatives.length) {
      setActionError({
        status: 400,
        code: "validation_error",
        message: "给出观察要点时，请至少填写一条其他可能解释或反证线索（H）。",
      });
      return;
    }
    if (!uncertaintyText.trim()) {
      setActionError({
        status: 400,
        code: "validation_error",
        message: "请填写当前资料的未知项与范围局限（U）。",
      });
      return;
    }
    if (!nextStepText.trim()) {
      setActionError({
        status: 400,
        code: "validation_error",
        message: "请填写具体的下一步共议邀请。",
      });
      return;
    }
    if (!participantVisibleDraft.trim()) {
      setActionError({
        status: 400,
        code: "validation_error",
        message: "请填写参与者书面反馈草稿正文。",
      });
      return;
    }

    const targetCaseId = selected.id;
    const evidenceRefs = pickedEvidence.map((item) => item.source_ref || item.id);
    const input = {
      source: "human" as const,
      feedback_layer: feedbackLayer,
      recipient_user_id: selected.participant_user_id,
      letter_title: letterTitle.trim() || DEFAULT_LETTER_TITLE,
      observations,
      evidence: evidenceRefs,
      alternatives,
      uncertainty: uncertaintyText.trim(),
      next_step: nextStepText.trim(),
      human_discussion: internalNotes.trim() ? [internalNotes.trim()] : [],
      participant_content: participantVisibleDraft.trim(),
    };
    const key = getStableKey(
      "create_feedback",
      "web-ta-fb",
      JSON.stringify({ caseId: targetCaseId, ...input }),
    );

    setSaving(true);
    setActionError(null);
    try {
      await therapeuticAssessmentWorkbenchApi.createFeedback(targetCaseId, input, key);
      if (targetCaseId !== selectedIdRef.current) return;
      clearStableKey("create_feedback");
      setObservationsText("");
      setAlternativesText("");
      setUncertaintyText("");
      setNextStepText("");
      setLetterTitle(DEFAULT_LETTER_TITLE);
      setToast("已提交为待复核反馈草稿，经另一位专业成员复核后即可发送。");
      setActiveTab("lifecycle");
      await loadCasesPage(casePage, { preserveSelection: true });
    } catch (caught) {
      if (caught instanceof DomainApiError && caught.code === "idempotency_conflict") {
        clearStableKey("create_feedback");
      }
      const structured = classifyError(caught, "提交反馈草稿失败。");
      setActionError(structured);
      if (structured.status === 401) setPageError(structured);
      if (structured.status === 409) {
        await loadCasesPage(casePage, { preserveSelection: true });
      }
    } finally {
      setSaving(false);
    }
  };

  const runFeedbackAction = async (
    action: "review" | "request_changes" | "send" | "revise" | "withdraw" | "resend",
  ) => {
    if (!latestFeedback || !selected || !canWriteSelectedCase) return;
    const targetFeedbackId = latestFeedback.id;
    const slot = `feedback_${action}`;
    const signature = JSON.stringify({
      action,
      feedbackId: targetFeedbackId,
      version: latestFeedback.lifecycle_version,
      note: lifecycleNote.trim(),
      draft: action === "revise" ? participantVisibleDraft.trim() : "",
      title: action === "revise" ? letterTitle.trim() : "",
    });
    const key = getStableKey(slot, `web-ta-${action}`, signature);

    setSaving(true);
    setActionError(null);
    try {
      if (action === "review") {
        await therapeuticAssessmentWorkbenchApi.reviewFeedback(targetFeedbackId, "approved", key);
      } else if (action === "request_changes") {
        await therapeuticAssessmentWorkbenchApi.reviewFeedback(
          targetFeedbackId,
          "changes_requested",
          key,
        );
      } else if (action === "send") {
        await therapeuticAssessmentWorkbenchApi.sendFeedback(targetFeedbackId, key);
      } else if (action === "revise") {
        await therapeuticAssessmentWorkbenchApi.reviseFeedback(
          targetFeedbackId,
          {
            expected_lifecycle_version: latestFeedback.lifecycle_version,
            revision_reason: lifecycleNote.trim() || "根据参与者核对意见修订",
            feedback_layer: latestFeedback.feedback_layer === "layer_2" ? "layer_2" : "layer_1",
            participant_content:
              participantVisibleDraft.trim() || latestFeedback.participant_content,
            letter_title: letterTitle.trim() || latestFeedback.letter_title,
          },
          key,
        );
      } else if (action === "withdraw") {
        await therapeuticAssessmentWorkbenchApi.withdrawFeedback(
          targetFeedbackId,
          {
            expected_lifecycle_version: latestFeedback.lifecycle_version,
            reason: lifecycleNote.trim() || "需修订内容，暂时撤回",
          },
          key,
        );
      } else {
        await therapeuticAssessmentWorkbenchApi.resendFeedback(targetFeedbackId, key);
      }

      clearStableKey(slot);
      setLifecycleNote("");
      const actionToast: Record<typeof action, string> = {
        review: "已记录专业复核通过，现在可以确认发送给参与者。",
        request_changes: "已退回修改，该反馈保持草稿状态等待进一步修订。",
        send: "书面反馈已正式发送给参与者。",
        revise: "已基于当前版本创建新的修订草稿。",
        withdraw: "该书面反馈已撤回，并记录撤回原因。",
        resend: "已向参与者重新发送当前书面反馈。",
      };
      setToast(actionToast[action]);
      await loadCasesPage(casePage, { preserveSelection: true });
    } catch (caught) {
      if (caught instanceof DomainApiError && caught.code === "idempotency_conflict") {
        clearStableKey(slot);
      }
      const structured = classifyError(caught, "反馈流转操作失败。");
      setActionError(structured);
      if (structured.status === 401) setPageError(structured);
      if (structured.status === 409) {
        await loadCasesPage(casePage, { preserveSelection: true });
      }
    } finally {
      setSaving(false);
    }
  };

  const requestSendFeedback = () => {
    if (!latestFeedback) return;
    setConfirmDialog({
      kind: "send_feedback",
      title: "确认发送书面反馈给参与者？",
      body: `即将向参与者发送「${latestFeedback.letter_title}」（${
        latestFeedback.feedback_layer === "layer_2" ? "第二层新线索" : "第一层一致理解"
      }）。发送后将生成正式交付回执并在参与者端可见。`,
      confirmLabel: "确认发送给参与者",
      danger: false,
    });
  };

  const requestWithdrawFeedback = () => {
    if (!latestFeedback) return;
    const reasonPreview = lifecycleNote.trim() || "需修订内容，暂时撤回";
    setConfirmDialog({
      kind: "withdraw_feedback",
      title: "确认撤回当前书面反馈？",
      body: `撤回后「${latestFeedback.letter_title}」将从参与者端收回，撤回原因记录为「${reasonPreview}」，且操作不可撤销。`,
      confirmLabel: "确认撤回反馈",
      danger: true,
    });
  };

  const handleConfirmDialog = async () => {
    if (!confirmDialog) return;
    const current = confirmDialog;
    setConfirmDialog(null);
    if (current.kind === "send_feedback") {
      await runFeedbackAction("send");
    } else if (current.kind === "withdraw_feedback") {
      await runFeedbackAction("withdraw");
    } else if (current.kind === "discard_switch" && current.targetCaseId) {
      commitCaseSwitch(current.targetCaseId);
    }
  };

  const createAiCandidates = async () => {
    if (!selected || !canWriteSelectedCase) return;
    const targetCaseId = selected.id;
    const sourceField: "assessment_question" | "working_question" = selected.working_question
      ? "working_question"
      : "assessment_question";
    const input = {
      task_type: aiTask,
      source_field: sourceField,
      expected_case_version: selected.version,
    };
    const key = getStableKey(
      "ai_create",
      "web-ta-ai",
      JSON.stringify({ caseId: targetCaseId, ...input }),
    );

    setSaving(true);
    setActionError(null);
    try {
      const item = await therapeuticAssessmentWorkbenchApi.createAiAssistCandidates(
        targetCaseId,
        input,
        key,
      );
      if (targetCaseId !== selectedIdRef.current) return;
      clearStableKey("ai_create");
      setAiCandidates((current) => [item, ...current]);
      setActiveAiBatchId(item.id);
      setSelectedCandidateIndex(0);
      const firstText = item.candidates[0]?.text || "";
      setAiEditedText(firstText);
      setAiBaselineText(firstText);
      setToast("已生成参考候选，人工选择或修改确认后才会保留。");
    } catch (caught) {
      if (caught instanceof DomainApiError && caught.code === "idempotency_conflict") {
        clearStableKey("ai_create");
      }
      const structured = classifyError(caught, "辅助整理候选生成失败。");
      setActionError(structured);
      if (structured.status === 401) setPageError(structured);
      if (structured.status === 409) {
        await loadCasesPage(casePage, { preserveSelection: true });
      }
    } finally {
      setSaving(false);
    }
  };

  const selectAiBatch = (batch: TherapeuticAssessmentAiAssistCandidate) => {
    setActiveAiBatchId(batch.id);
    const nextIdx =
      typeof batch.selected_candidate_index === "number" &&
      batch.selected_candidate_index >= 0 &&
      batch.selected_candidate_index < batch.candidates.length
        ? batch.selected_candidate_index
        : 0;
    setSelectedCandidateIndex(nextIdx);
    const nextText = batch.reviewer_text || batch.candidates[nextIdx]?.text || "";
    setAiEditedText(nextText);
    setAiBaselineText(nextText);
  };

  const selectCandidateOption = (index: number, candidateText: string) => {
    setSelectedCandidateIndex(index);
    setAiEditedText(candidateText);
    setAiBaselineText(candidateText);
  };

  const decideAiCandidate = async (
    item: TherapeuticAssessmentAiAssistCandidate,
    decision: "accepted" | "modified" | "none_fit",
  ) => {
    if (!selected || !canWriteSelectedCase || item.case_id !== selected.id) return;
    const safeIndex = Math.max(
      0,
      Math.min(selectedCandidateIndex, Math.max(0, item.candidates.length - 1)),
    );
    const input = {
      decision,
      selected_candidate_index: decision === "none_fit" ? undefined : safeIndex,
      modified_text: decision === "modified" ? aiEditedText.trim() : undefined,
      expected_version: item.version,
    };
    const key = getStableKey(
      `ai_decide_${item.id}`,
      "web-ta-aid",
      JSON.stringify({ candidateId: item.id, ...input }),
    );

    setSaving(true);
    setActionError(null);
    try {
      const updated = await therapeuticAssessmentWorkbenchApi.decideAiAssistCandidate(
        item.id,
        input,
        key,
      );
      if (selected.id !== selectedIdRef.current) return;
      clearStableKey(`ai_decide_${item.id}`);
      setAiCandidates((current) =>
        current.map((candidate) => (candidate.id === item.id ? updated : candidate)),
      );
      if (decision === "modified") {
        setAiBaselineText(aiEditedText.trim());
      } else if (decision === "accepted") {
        const chosenText = updated.reviewer_text || item.candidates[safeIndex]?.text || "";
        setAiEditedText(chosenText);
        setAiBaselineText(chosenText);
      } else {
        setAiBaselineText(aiEditedText);
      }
      setToast(
        decision === "none_fit"
          ? "已标记为均不采纳，保留参与者原话。"
          : decision === "accepted"
            ? `已采纳第 ${safeIndex + 1} 条候选并记录人工决定。`
            : `已基于第 ${safeIndex + 1} 条候选保存人工修订文本。`,
      );
    } catch (caught) {
      if (caught instanceof DomainApiError && caught.code === "idempotency_conflict") {
        clearStableKey(`ai_decide_${item.id}`);
      }
      const structured = classifyError(caught, "保存候选人工决定失败。");
      setActionError(structured);
      if (structured.status === 401) setPageError(structured);
      if (structured.status === 409 && selected) {
        // Refresh AI candidate versions cleanly without wiping unsaved workbench notes
        void therapeuticAssessmentWorkbenchApi
          .listAiAssistCandidates(selected.id)
          .then((res) => {
            if (selected.id === selectedIdRef.current) {
              setAiCandidates(res.items);
            }
          })
          .catch(() => undefined);
      }
    } finally {
      setSaving(false);
    }
  };

  // Honest health badge: never show "正常运行" if stop-recovery status is unknown/failed!
  const healthBadge = useMemo(() => {
    if (stopRecoveryState === "error") {
      return {
        tone: "wbPill--danger",
        dot: "wbDot--danger",
        label: "安全暂停状态未知（已锁定写入）",
      };
    }
    if (stopRecoveryState === "loading") {
      return {
        tone: "wbPill--neutral",
        dot: "wbDot--neutral",
        label: "核验安全保护状态中",
      };
    }
    const flowPaused = !stopRecoveryStatus?.ordinary_flow_enabled;
    const queuePaused = Boolean(queueRuntime?.paused);
    const overdueCount = queueRuntime?.overdue_count || 0;
    if (flowPaused || queuePaused) {
      return {
        tone: "wbPill--danger",
        dot: "wbDot--danger",
        label: flowPaused ? "保护暂停中（已锁定写入）" : "队列已暂停（已锁定写入）",
      };
    }
    if (queueRuntimeState === "error") {
      return {
        tone: "wbPill--warn",
        dot: "wbDot--warn",
        label: "队列状态读取异常",
      };
    }
    if (overdueCount > 0) {
      return {
        tone: "wbPill--warn",
        dot: "wbDot--warn",
        label: `超时 ${overdueCount} 项`,
      };
    }
    return {
      tone: "wbPill--teal",
      dot: "wbDot--ok",
      label: "正常运行",
    };
  }, [queueRuntime, queueRuntimeState, stopRecoveryState, stopRecoveryStatus]);

  const subTabOptions = useMemo<ReadonlyArray<WbSegmentedOption<SubTabKey>>>(
    () => [
      {
        value: "evidence",
        label: "证据时间线 (O/P/H/U)",
        count: workbench?.evidence_total ?? evidencePool.length,
      },
      { value: "draft", label: "书面反馈起草（内外隔离）" },
      {
        value: "lifecycle",
        label: "复核与发布流转",
        count: selected?.feedback_versions?.length ?? 0,
      },
      {
        value: "assist",
        label: "AI 辅助与小行动随访",
        count: selected?.actions?.length ?? 0,
      },
    ],
    [evidencePool.length, selected, workbench?.evidence_total],
  );

  const casesHasMore = casePage * CASES_PAGE_SIZE < casesTotal;

  function renderAuthPill(label: string, statusObj: TherapeuticAssessmentAuthorizationStatus) {
    if (authLoadState === "loading") {
      return <span className="wbPill wbPill--neutral">{label}：核验中...</span>;
    }
    if (authLoadState === "error") {
      return <span className="wbPill wbPill--danger">{label}：读取失败</span>;
    }
    return (
      <span className={`wbPill ${statusObj.authorized ? "wbPill--teal" : "wbPill--neutral"}`}>
        {label}：{statusObj.authorized ? "已授权" : "未授权"}
      </span>
    );
  }

  return (
    <section
      className="dashboardShell therapeuticAssessmentWorkbench researchNotebook"
      aria-labelledby="ta-title"
    >
      <PageHeader className="dashboardHeader taWorkbenchHeader">
        <div>
          <h1 id="ta-title">协作式评估工作台</h1>
          <p className="summary">
            围绕参与者提出的核心议题，按时间线梳理观察证据、反证与未知项，完成双人复核并发送书面反馈。
          </p>
        </div>
        <div className="dashboardActions">
          <AppLink className="secondaryButton" to="/research/therapeutic-assessment/quality">
            质量监督队列
          </AppLink>
          <button
            className="primaryButton"
            type="button"
            onClick={() => void loadCasesPage(casePage, { preserveSelection: true })}
            disabled={loading}
          >
            {loading ? "同步中..." : "刷新工作台"}
          </button>
        </div>
      </PageHeader>

      {pageError ? (
        <div className="wbToast wbToast--error" role="alert">
          <div className="wbDetailBlock">
            <strong>
              {pageError.status === 401
                ? "登录会话已失效"
                : pageError.status === 403
                  ? "权限边界提示"
                  : "工作台读取失败"}
            </strong>
            <p className="wbMutedNote">{pageError.message}</p>
            <div className="wbPillGroup">
              {pageError.status === 401 ? (
                <AppLink className="primaryButton" to="/login">
                  前往重新登录
                </AppLink>
              ) : (
                <button
                  type="button"
                  className="secondaryButton"
                  onClick={() => void loadCasesPage(casePage, { preserveSelection: true })}
                >
                  重新读取工作台
                </button>
              )}
            </div>
          </div>
        </div>
      ) : null}

      {actionError && (!pageError || actionError.message !== pageError.message) ? (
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

      {stopRecoveryState === "error" ? (
        <div className="wbToast wbToast--error" role="alert">
          <div className="wbDetailBlock">
            <strong>安全暂停状态未知，已锁定写入</strong>
            <p className="wbMutedNote">
              {stopRecoveryError || "未能核验保护暂停接口，为防止绕过安全熔断机制，所有写入、复核与发送操作已自动禁用。"}
            </p>
            <div className="wbPillGroup">
              <button
                type="button"
                className="secondaryButton"
                onClick={() => void loadRuntimeAndKpis()}
              >
                重试核验安全状态
              </button>
            </div>
          </div>
        </div>
      ) : stopRecoveryState === "ok" && stopRecoveryStatus && !stopRecoveryStatus.ordinary_flow_enabled ? (
        <div className="status error" role="alert">
          <strong>当前保护机制已暂停新流程（已锁定写入）：</strong>
          {stopRecoveryStatus.participant_message}
        </div>
      ) : null}

      {deepLinkNotice ? (
        <div className="wbToast wbToast--info" role="status">
          <span>{deepLinkNotice}</span>
          <div className="wbPillGroup">
            <button
              type="button"
              className="secondaryButton wbCompactBtn"
              onClick={() => {
                setDeepLinkNotice("");
                navigate("/research/therapeutic-assessment", { replace: true });
                void loadCasesPage(1, { preserveSelection: false });
              }}
            >
              返回当前页授权个案
            </button>
            <button
              type="button"
              className="wbToastDismiss"
              onClick={() => setDeepLinkNotice("")}
              aria-label="关闭提示"
            >
              ×
            </button>
          </div>
        </div>
      ) : null}

      {toast ? (
        <div className="wbToast wbToast--success wbFloatingToast" role="status">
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

      <div className="wbKpiStrip wbKpiStrip--4" aria-label="协作工作台概况">
        <WbKpiCard
          label="授权协作个案"
          value={casesTotal}
          meta={`本页展示 ${cases.length} 例（按服务端分页）`}
          tone="teal"
        />
        <WbKpiCard
          label="待处理队列任务"
          value={
            queueRuntimeState === "ok" && queueRuntime
              ? queueRuntime.pending_count
              : queueRuntimeState === "error"
                ? "读取失败"
                : queueItems.length
          }
          meta={
            queueRuntimeState === "error"
              ? "队列运行状态异常"
              : queueRuntime?.paused
                ? "队列已暂停受理"
                : `超时 ${queueRuntime?.overdue_count || 0} 项`
          }
          tone={
            queueRuntimeState === "error" || queueRuntime?.paused
              ? "danger"
              : (queueRuntime?.overdue_count || 0) > 0
                ? "warn"
                : "default"
          }
        />
        <WbKpiCard
          label="已发布反馈候选"
          value={
            pubCountsState === "ok"
              ? pubCounts.published
              : pubCountsState === "error"
                ? "读取失败"
                : "..."
          }
          meta={
            pubCountsState === "ok"
              ? `仅统计当前范围计数（待发 ${pubCounts.approved} / 拦截 ${pubCounts.blocked}）`
              : "按最小权限读取统计计数"
          }
          tone={pubCountsState === "error" ? "warn" : "teal"}
        />
        <WbKpiCard
          label="交付回执总数"
          value={Number(lifecycleMetrics?.process_quality.delivery_receipt_count || 0)}
          meta={safetyWriteLocked ? "当前处于安全写入锁定态" : "普通协作写入已就绪"}
          tone={safetyWriteLocked ? "danger" : "default"}
        />
      </div>

      <details
        className="taHealthDisclosure"
        aria-label="协作范围、方法库与运行状态"
        open={healthOpen}
        onToggle={(event) => {
          const isOpen = event.currentTarget.open;
          setHealthOpen(isOpen);
          if (isOpen) void loadPolicies(false);
        }}
      >
        <summary className="taHealthSummary">
          <span className="taHealthSummaryTitle">查看服务范围、协作协议与运行健康详情</span>
          <span className="taHealthBadges">
            <span className={`wbPill ${healthBadge.tone}`}>
              <span className={`wbDot ${healthBadge.dot}`} aria-hidden="true" />
              {healthBadge.label}
            </span>
            {queueRuntimeState === "ok" && queueRuntime ? (
              <span className="wbPill wbPill--neutral wbTabular">
                待办 {queueRuntime.pending_count} / 超时 {queueRuntime.overdue_count}
              </span>
            ) : null}
          </span>
        </summary>
        <div className="taHealthBody">
          <div className="taHealthGrid">
            <div className="taHealthItem">
              <span>服务流程</span>
              <strong>
                {stopRecoveryState === "error"
                  ? "安全暂停状态未知（已锁定写入）"
                  : stopRecoveryState === "loading"
                    ? "核验中..."
                    : stopRecoveryStatus?.ordinary_flow_enabled === false
                      ? "保护暂停中"
                      : "正常运行"}
              </strong>
            </div>
            <div className="taHealthItem">
              <span>队列运行状态</span>
              <strong className="wbTabular">
                {queueRuntimeState === "error"
                  ? queueRuntimeError || "读取失败"
                  : queueRuntimeState === "loading"
                    ? "核验中..."
                    : queueRuntime?.paused
                      ? "已暂停受理"
                      : `运行可用（超时 ${queueRuntime?.overdue_count || 0} 项）`}
              </strong>
            </div>
            <div className="taHealthItem">
              <span>发布通道统计（当前范围计数）</span>
              <strong className="wbTabular">
                {pubCountsState === "ok"
                  ? `已拦截 ${pubCounts.blocked} / 待发 ${pubCounts.approved} / 已发 ${pubCounts.published}`
                  : pubCountsState === "error"
                    ? "统计读取失败"
                    : "读取中..."}
              </strong>
            </div>
            <div className="taHealthItem">
              <span>方法库登记</span>
              <strong className="wbTabular">
                {loadingPolicies && !methodCatalog ? "加载中..." : `${methodCatalog?.count ?? 0} 项方法`}
              </strong>
            </div>
            <div className="taHealthItem">
              <span>当前个案首发筛查</span>
              <strong>
                {selected
                  ? selectedIsWithdrawn
                    ? "已撤回授权"
                    : mapLabel(SCREENING_DECISION_LABELS, launchScreening?.decision, "待完成首发筛查")
                  : "未选定个案"}
              </strong>
            </div>
            <div className="taHealthItem">
              <span>协作协议版本</span>
              <strong>
                {productionContract ? (
                  <code className="wbMono">{productionContract.version}</code>
                ) : loadingPolicies ? (
                  "加载中..."
                ) : (
                  "暂未读取"
                )}
              </strong>
            </div>
          </div>

          {loadingPolicies && !productionContract ? (
            <p className="wbMuted">正在按需加载协作协议、开放范围与研究指标配置...</p>
          ) : productionContract ? (
            <div className="taHealthProtocolBox">
              <p>
                <strong>服务等级覆盖：</strong>
                {productionContract.service_levels
                  .map((lvl) => mapLabel(SERVICE_LEVEL_LABELS, lvl, lvl))
                  .join("、")}
              </p>
              <p>
                <strong>证据分类与校验关卡：</strong>
                {productionContract.evidence_kinds
                  .map((kind) => `${kind}（${KIND_LABELS[kind]}）`)
                  .join("、")}
                ；共 {productionContract.five_gates.length} 道关卡（
                {productionContract.five_gates
                  .map((gate) => mapLabel(FIVE_GATE_LABELS, gate, "规则校验"))
                  .join("、")}
                ）。
              </p>
              <p>
                <strong>开放范围边界：</strong>
                {[
                  adultLaunchScope ? "当前优先开放成人低风险自愿协作" : "",
                  childPolicy ? "未成年人及亲子子线暂未开放" : "",
                  multiPartyPolicy ? "伴侣与多人协作暂未开放" : "",
                  aiAssistPolicy ? "AI 仅生成可拒绝草稿候选" : "",
                  researchProtocol
                    ? `研究协议已登记过程指标 ${researchProtocol.metrics.process.length} 项、实施指标 ${researchProtocol.metrics.implementation.length} 项`
                    : "",
                ]
                  .filter(Boolean)
                  .join("；")}
                。
              </p>
            </div>
          ) : null}
        </div>
      </details>

      <div className="wbSplitLayout taSplitLayout">
        <aside className="wbPane taCasePane" aria-label="参与者议题列表">
          <div className="wbPaneHeader">
            <h2>参与者议题</h2>
            <span className="countBadge wbTabular">
              {filteredCases.length === allLoadedCases.length
                ? `${allLoadedCases.length} / ${casesTotal} 例`
                : `筛选 ${filteredCases.length} / 本页 ${allLoadedCases.length} 例`}
            </span>
          </div>

          <div className="taRailFilters">
            <div className="wbSearchBox">
              <input
                ref={caseSearchInputRef}
                type="search"
                value={caseKeyword}
                onChange={(event) => setCaseKeyword(event.target.value)}
                placeholder="按 / 搜索本页议题关键词或个案号"
                aria-label="搜索参与者议题"
              />
              {caseKeyword ? (
                <button
                  type="button"
                  className="wbSearchClear"
                  onClick={() => setCaseKeyword("")}
                  aria-label="清空搜索"
                >
                  ×
                </button>
              ) : null}
            </div>
            <select
              className="wbSelect"
              value={caseStatusFilter}
              onChange={(event) => setCaseStatusFilter(event.target.value)}
              aria-label="按工作流状态筛选个案"
            >
              <option value="">全部工作流状态</option>
              {Object.entries(WORKFLOW_LABELS).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </div>

          {loading ? <p className="wbMuted">正在读取授权个案...</p> : null}
          {!loading && !allLoadedCases.length ? (
            <div className="wbEmptyPane">
              <strong>暂无协作记录</strong>
              <p>参与者提交问题并确认共享范围后，个案会出现在此处。</p>
            </div>
          ) : null}
          {!loading && allLoadedCases.length > 0 && !filteredCases.length ? (
            <div className="wbEmptyPane">
              <strong>本页未找到匹配个案</strong>
              <p>请调整关键词、切换状态筛选或翻页查找。</p>
            </div>
          ) : null}

          <div className="wbListScroll" role="list">
            {filteredCases.map((item) => {
              const isSelected = selected?.id === item.id;
              const withdrawn = isWithdrawnReceipt(item);
              const sTone = withdrawn ? "neutral" : safetyTone(item.safety_state);
              return (
                <button
                  type="button"
                  key={item.id}
                  className={`wbListRow ${isSelected ? "isActive" : ""}`}
                  aria-pressed={isSelected}
                  onClick={() => requestSelectCase(item.id)}
                >
                  <div className="wbListRowTop">
                    <span className="wbListRowTitle">
                      <span className={`wbDot wbDot--${sTone}`} aria-hidden="true" />
                      <span>{mapLabel(WORKFLOW_LABELS, item.workflow_state, "处理中")}</span>
                    </span>
                    <span className={`wbPill ${withdrawn ? "wbPill--danger" : "wbPill--neutral"}`}>
                      {caseLevelShort(item)}
                    </span>
                  </div>
                  <p className="wbListRowExcerpt">{caseDisplayQuestion(item)}</p>
                  <div className="wbListRowMeta">
                    <span className="wbMono">{item.id.slice(0, 10)}</span>
                    <span>
                      第 {item.version} 版 / {caseTimestamp(item)}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>

          <WbPaginationBar
            page={casePage}
            pageSize={CASES_PAGE_SIZE}
            total={casesTotal}
            hasMore={casesHasMore}
            busy={loading}
            onPageChange={(nextPage) => setCasePage(nextPage)}
            summaryLabel="授权个案"
          />
        </aside>

        <main className="wbPane taDetailPane" aria-label="协作个案详情工作台">
          {selected ? (
            <>
              <header className="taStickyHeader">
                <div className="taFocusTop">
                  <div className="wbPillGroup">
                    <span className="wbPill wbPill--teal">
                      {caseLevelDisplay(selected)} / 第 {selected.version} 版
                    </span>
                    <span className="wbPill wbPill--neutral">
                      {mapLabel(WORKFLOW_LABELS, selected.workflow_state, "处理中")}
                    </span>
                    <code className="wbPill wbPill--neutral wbMono" title={selected.id}>
                      {selected.id.slice(0, 12)}
                    </code>
                    {loadingCaseDetail ? (
                      <span className="wbPill wbPill--warn">个案数据同步中（写入已锁定）</span>
                    ) : null}
                    {isDirty ? <span className="wbPill wbPill--warn">有未保存草稿</span> : null}
                  </div>
                  <span
                    className={`wbPill ${
                      selected.consent_status === "active" ? "wbPill--teal" : "wbPill--danger"
                    }`}
                  >
                    {selected.consent_status === "active" ? "知情同意有效" : "参与者已撤回授权"}
                  </span>
                </div>

                <h2 className="taFocusQuestion">{caseDisplayQuestion(selected)}</h2>

                {!selectedIsWithdrawn ? (
                  <>
                    <div className="taMetaRow">
                      <span>
                        共享范围：
                        {selected.shared_scope?.length
                          ? selected.shared_scope
                              .map((s) => mapLabel(SHARED_SCOPE_LABELS, s, "已授权资料"))
                              .join("、")
                          : "未配置"}
                      </span>
                      <span>
                        当前理解：
                        {mapLabel(HYPOTHESIS_STATE_LABELS, selected.hypothesis_state, "仅整理观察")}
                      </span>
                      <span>
                        安全状态：
                        <strong className="wbTabular">
                          {" "}
                          {mapLabel(SAFETY_STATE_LABELS, selected.safety_state, "待评估")}
                        </strong>
                      </span>
                    </div>

                    <div className="taAuthStrip" aria-label="当前任务授权">
                      <span>个案任务授权</span>
                      <div className="wbPillGroup">
                        {renderAuthPill("工作台整理", authorizations.workbench_draft)}
                        {renderAuthPill("反馈起草", authorizations.feedback_draft)}
                        {renderAuthPill("反馈复核", authorizations.feedback_review)}
                      </div>
                      {authLoadState === "error" ? (
                        <div className="wbPillGroup">
                          <span className="wbFieldError" role="alert">
                            授权状态读取失败（{authErrorText || "网络或服务异常"}），已锁定写入。
                          </span>
                          <button
                            type="button"
                            className="secondaryButton wbCompactBtn"
                            onClick={() =>
                              void loadAuthorizationsForCase(selected.id, caseReqSeqRef.current)
                            }
                          >
                            重试读取授权
                          </button>
                        </div>
                      ) : authLoadState === "ok" &&
                        !authorizations.workbench_draft.authorized &&
                        !authorizations.feedback_draft.authorized &&
                        !authorizations.feedback_review.authorized ? (
                        <span className="wbMuted">
                          当前账号尚未开通此个案的写入授权，页面仅作只读浏览。
                        </span>
                      ) : null}
                    </div>
                  </>
                ) : null}
              </header>

              {selectedIsWithdrawn ? (
                <div className="wbEmptyPane" style={{ margin: "20px" }} role="status">
                  <strong>该个案知情同意已撤回（只读回执）</strong>
                  <p>
                    参与者已撤回协作授权，系统已封存历史证据、草稿与反馈内容并禁止任何读取与写入操作，当前仅保留状态回执用于合规追踪。
                  </p>
                </div>
              ) : (
                <>
                  <div className="taTabBar">
                    <WbSegmentedTabs
                      options={subTabOptions}
                      value={activeTab}
                      onChange={setActiveTab}
                      ariaLabel="协作工作台功能分区"
                      layoutId="admin18-ta-tabs"
                      compact
                    />
                  </div>

                  <div className="taTabBody" role="tabpanel">
                    {activeTab === "evidence" ? (
                      <>
                        {workbench?.evidence_summary ? (
                          <div className="taEvidenceSummaryBar">
                            <span className="wbTabular">
                              共 {workbench.evidence_summary.item_count} 条证据（O 观察{" "}
                              {workbench.evidence_summary.kind_counts.O} / P 模式{" "}
                              {workbench.evidence_summary.kind_counts.P} / H 假设{" "}
                              {workbench.evidence_summary.kind_counts.H} / U 未知项{" "}
                              {workbench.evidence_summary.kind_counts.U}）
                            </span>
                            <span className="wbTabular">
                              来源覆盖率{" "}
                              {Math.round((workbench.evidence_summary.source_coverage_rate || 0) * 100)}%
                            </span>
                          </div>
                        ) : null}

                        <div className="taFilterRow" aria-label="证据筛选">
                          <label className="wbFormField">
                            <span>证据类型</span>
                            <select
                              value={filters.kind || ""}
                              disabled={loadingCaseDetail}
                              onChange={(event) => changeFilter("kind", event.target.value)}
                            >
                              <option value="">全部类型</option>
                              {Object.entries(KIND_LABELS).map(([value, label]) => (
                                <option key={value} value={value}>
                                  {value}（{label}）
                                </option>
                              ))}
                            </select>
                          </label>
                          <label className="wbFormField">
                            <span>复核状态</span>
                            <select
                              value={filters.review_status || ""}
                              disabled={loadingCaseDetail}
                              onChange={(event) => changeFilter("review_status", event.target.value)}
                            >
                              <option value="">全部状态</option>
                              {Object.entries(REVIEW_STATUS_LABELS).map(([value, label]) => (
                                <option key={value} value={value}>
                                  {label}
                                </option>
                              ))}
                            </select>
                          </label>
                          <label className="wbFormField">
                            <span>可见范围</span>
                            <select
                              value={filters.visibility || ""}
                              disabled={loadingCaseDetail}
                              onChange={(event) => changeFilter("visibility", event.target.value)}
                            >
                              <option value="">全部范围</option>
                              {Object.entries(VISIBILITY_LABELS).map(([value, label]) => (
                                <option key={value} value={value}>
                                  {label}
                                </option>
                              ))}
                            </select>
                          </label>
                        </div>

                        {loadingEvidence || loadingCaseDetail ? (
                          <div className="status loading" role="status">
                            正在读取当前个案证据记录...
                          </div>
                        ) : null}
                        {!loadingEvidence && !loadingCaseDetail && !workbench?.evidence_items.length ? (
                          <div className="wbEmptyPane">
                            <strong>当前筛选条件下暂无证据</strong>
                            <p>可放宽筛选条件，或先记录具体观察与待确认事项。</p>
                          </div>
                        ) : null}
                        <div className="taEvidenceTimeline">
                          {workbench?.evidence_items.map((item) => (
                            <EvidenceCard key={item.id} item={item} />
                          ))}
                        </div>
                        {workbench ? (
                          <WbPaginationBar
                            page={evidencePage}
                            pageSize={workbench.page_size || EVIDENCE_PAGE_SIZE}
                            total={workbench.evidence_total}
                            hasMore={workbench.has_more}
                            busy={loadingEvidence || loadingCaseDetail}
                            onPageChange={changeEvidencePage}
                            summaryLabel="证据时间线"
                          />
                        ) : null}
                      </>
                    ) : null}

                    {activeTab === "draft" ? (
                      <>
                        {draftConflict ? (
                          <div className="wbToast wbToast--error" role="alert">
                            <div className="wbDetailBlock">
                              <strong>工作台草稿版本冲突（409）</strong>
                              <p className="wbMutedNote">
                                {draftConflict.message}
                                {draftConflict.latestDraft
                                  ? `（服务端最新为第 ${draftConflict.latestDraft.version} 版，更新时间：${formatDateTime(draftConflict.latestDraft.updated_at)}）`
                                  : ""}
                              </p>
                              <div className="wbPillGroup">
                                <button
                                  type="button"
                                  className="primaryButton"
                                  disabled={saving}
                                  onClick={resolveDraftConflictKeepLocal}
                                >
                                  保留本地草稿并同步最新版本号
                                </button>
                                <button
                                  type="button"
                                  className="secondaryButton"
                                  disabled={saving}
                                  onClick={() => void resolveDraftConflictReloadServer()}
                                >
                                  放弃本地草稿并重载服务端版本
                                </button>
                              </div>
                            </div>
                          </div>
                        ) : null}

                        <section className="taEvidencePicker" aria-label="勾选当前个案真实证据">
                          <div className="taEvidencePickerHeader">
                            <div>
                              <strong>第一步：勾选当前个案的 O / P / H / U 真实证据</strong>
                              <p className="wbMuted" style={{ margin: "2px 0 0" }}>
                                已选 {selectedEvidenceIds.length} / {evidencePool.length} 条（反馈提交必须关联真实授权依据，保存草稿时将记住首条选中证据与筛选条件）
                              </p>
                            </div>
                            <div className="wbPillGroup">
                              <button
                                type="button"
                                className="wbGhostBtn"
                                disabled={!evidencePool.length || loadingCaseDetail}
                                onClick={() =>
                                  setSelectedEvidenceIds(
                                    selectedEvidenceIds.length === evidencePool.length
                                      ? []
                                      : evidencePool.map((item) => item.id),
                                  )
                                }
                              >
                                {selectedEvidenceIds.length === evidencePool.length &&
                                evidencePool.length > 0
                                  ? "取消全选"
                                  : "全选证据"}
                              </button>
                              <button
                                type="button"
                                className="wbTonalBtn"
                                disabled={!selectedEvidenceIds.length || loadingCaseDetail}
                                onClick={() => buildStructuredFromSelectedEvidence(false)}
                              >
                                提取至结构化要点
                              </button>
                              <button
                                type="button"
                                className="wbTonalBtn"
                                disabled={!selectedEvidenceIds.length || loadingCaseDetail}
                                onClick={() => buildStructuredFromSelectedEvidence(true)}
                              >
                                拼装写入参与者草稿
                              </button>
                            </div>
                          </div>

                          {!evidencePool.length ? (
                            <p className="wbMuted" style={{ margin: 0 }}>
                              {loadingCaseDetail
                                ? "正在读取个案证据..."
                                : "当前个案尚无 O / P / H / U 证据条目，请先补充观察记录后再起草书面反馈。"}
                            </p>
                          ) : (
                            <div className="taEvidencePickerList">
                              {evidencePool.map((item) => {
                                const checked = selectedEvidenceIds.includes(item.id);
                                return (
                                  <label
                                    key={item.id}
                                    className={`taEvidencePickRow ${checked ? "isChecked" : ""}`}
                                  >
                                    <input
                                      type="checkbox"
                                      checked={checked}
                                      disabled={loadingCaseDetail}
                                      onChange={() => toggleEvidenceSelection(item.id)}
                                    />
                                    <div className="taEvidencePickMain">
                                      <div className="taEvidencePickTop">
                                        <span className="wbPill wbPill--neutral">
                                          {item.kind}（{KIND_LABELS[item.kind]}）
                                        </span>
                                        <span className="wbMuted">
                                          {mapLabel(REVIEW_STATUS_LABELS, item.review_status, "已记录")}
                                        </span>
                                        {item.source_ref ? (
                                          <code className="wbMono wbMuted">{item.source_ref}</code>
                                        ) : null}
                                      </div>
                                      <span>{item.content}</span>
                                    </div>
                                  </label>
                                );
                              })}
                            </div>
                          )}
                        </section>

                        <section className="wbEditorGrid2" aria-label="结构化反馈要点">
                          <label className="wbFormField">
                            <span>观察要点（O / P，每行一条）</span>
                            <textarea
                              rows={4}
                              disabled={loadingCaseDetail}
                              value={observationsText}
                              onChange={(event) => setObservationsText(event.target.value)}
                              placeholder="勾选上方 O / P 证据后点击提取，或据实填写具体观察事实"
                            />
                          </label>
                          <label className="wbFormField">
                            <span>替代解释与反证（H，每行一条）</span>
                            <textarea
                              rows={4}
                              disabled={loadingCaseDetail}
                              value={alternativesText}
                              onChange={(event) => setAlternativesText(event.target.value)}
                              placeholder="写明至少一种其他可能理解或已注意到的反证线索"
                            />
                          </label>
                          <label className="wbFormField">
                            <span>未知项与方法局限（U）</span>
                            <textarea
                              rows={3}
                              disabled={loadingCaseDetail}
                              value={uncertaintyText}
                              onChange={(event) => setUncertaintyText(event.target.value)}
                              placeholder="明确当前资料尚不能判断之处与信息缺口"
                            />
                          </label>
                          <label className="wbFormField">
                            <span>下一步共议邀请</span>
                            <textarea
                              rows={3}
                              disabled={loadingCaseDetail}
                              value={nextStepText}
                              onChange={(event) => setNextStepText(event.target.value)}
                              placeholder="例如：邀请参与者核对上述理解，标记最贴近或需要修正的部分"
                            />
                          </label>
                        </section>

                        <section className="taDraftSplit" aria-label="工作备注与反馈起草内外隔离">
                          <label className="taDraftBox taDraftBox--internal wbFormField">
                            <span>
                              内部研究备注
                              <small style={{ display: "block", marginTop: "2px" }}>
                                仅团队内部留存，绝不向参与者展示
                              </small>
                            </span>
                            <textarea
                              disabled={loadingCaseDetail}
                              value={internalNotes}
                              onChange={(event) => setInternalNotes(event.target.value)}
                              rows={7}
                            />
                          </label>
                          <label className="taDraftBox taDraftBox--participant wbFormField">
                            <span>
                              参与者书面反馈草稿
                              <small style={{ display: "block", marginTop: "2px" }}>
                                提交后须经另一位专业成员复核方可发送
                              </small>
                            </span>
                            <textarea
                              disabled={loadingCaseDetail}
                              value={participantVisibleDraft}
                              onChange={(event) => setParticipantVisibleDraft(event.target.value)}
                              rows={7}
                            />
                          </label>
                        </section>

                        <section className="wbEditorGrid2" aria-label="反馈层级与标题">
                          <label className="wbFormField">
                            <span>反馈层级</span>
                            <select
                              disabled={loadingCaseDetail}
                              value={feedbackLayer}
                              onChange={(event) =>
                                setFeedbackLayer(event.target.value as "layer_1" | "layer_2")
                              }
                            >
                              <option value="layer_1">第一层（与当前理解一致）</option>
                              <option value="layer_2">第二层（可共同探讨的新线索）</option>
                            </select>
                          </label>
                          <label className="wbFormField">
                            <span>书面反馈标题</span>
                            <input
                              disabled={loadingCaseDetail}
                              value={letterTitle}
                              maxLength={120}
                              onChange={(event) => setLetterTitle(event.target.value)}
                            />
                          </label>
                        </section>

                        <div className="dashboardActions">
                          <button
                            className="secondaryButton"
                            type="button"
                            disabled={
                              saving ||
                              !canWriteSelectedCase ||
                              !workbenchMatchesSelected ||
                              !authorizations.workbench_draft.authorized
                            }
                            onClick={() => void saveDraft()}
                          >
                            {saving ? "保存中..." : "保存工作台草稿"}
                          </button>
                          <button
                            className="primaryButton"
                            type="button"
                            disabled={
                              saving ||
                              !canWriteSelectedCase ||
                              !workbenchMatchesSelected ||
                              !authorizations.feedback_draft.authorized
                            }
                            onClick={() => void createFeedbackDraft()}
                          >
                            提交待复核反馈
                          </button>
                        </div>
                      </>
                    ) : null}

                    {activeTab === "lifecycle" ? (
                      <>
                        <div className="wbDetailBlock">
                          <h3 className="wbDetailBlockTitle">当前最新书面反馈版本</h3>
                          {!latestFeedback ? (
                            <div className="wbEmptyPane">
                              <strong>当前尚未提交书面反馈版本</strong>
                              <p>
                                请先在「书面反馈起草（内外隔离）」页签勾选真实证据并提交待复核反馈。
                              </p>
                            </div>
                          ) : (
                            <div className="taVersionCard">
                              <div className="taFocusTop">
                                <strong>
                                  第 {latestFeedback.version_no} 版：{latestFeedback.letter_title}
                                </strong>
                                <div className="wbPillGroup">
                                  <span className="wbPill wbPill--neutral">
                                    {latestFeedback.feedback_layer === "layer_2"
                                      ? "第二层新线索"
                                      : "第一层一致理解"}
                                  </span>
                                  <span
                                    className={`wbPill ${
                                      latestFeedback.status === "sent"
                                        ? "wbPill--teal"
                                        : latestFeedback.status === "withdrawn"
                                          ? "wbPill--danger"
                                          : "wbPill--warn"
                                    }`}
                                  >
                                    {mapLabel(FEEDBACK_STATUS_LABELS, latestFeedback.status, "处理中")}
                                  </span>
                                </div>
                              </div>

                              <div className="wbSourceExcerpt">
                                <p>{latestFeedback.participant_content}</p>
                              </div>

                              <div className="wbDetailKvList">
                                <div className="wbDetailKvRow">
                                  <span className="wbDetailKvLabel">关联依据</span>
                                  <span className="wbDetailKvValue wbMono">
                                    {latestFeedback.evidence.length
                                      ? latestFeedback.evidence.join(" / ")
                                      : "无"}
                                  </span>
                                </div>
                                <div className="wbDetailKvRow">
                                  <span className="wbDetailKvLabel">观察要点</span>
                                  <span className="wbDetailKvValue">
                                    {latestFeedback.observations.length
                                      ? latestFeedback.observations.join("\n")
                                      : "无"}
                                  </span>
                                </div>
                                <div className="wbDetailKvRow">
                                  <span className="wbDetailKvLabel">替代解释</span>
                                  <span className="wbDetailKvValue">
                                    {latestFeedback.alternatives.length
                                      ? latestFeedback.alternatives.join("\n")
                                      : "无"}
                                  </span>
                                </div>
                                <div className="wbDetailKvRow">
                                  <span className="wbDetailKvLabel">未知项与局限</span>
                                  <span className="wbDetailKvValue">
                                    {latestFeedback.uncertainty || "无"}
                                  </span>
                                </div>
                                <div className="wbDetailKvRow">
                                  <span className="wbDetailKvLabel">下一步共议邀请</span>
                                  <span className="wbDetailKvValue">
                                    {latestFeedback.next_step || "未填写"}
                                  </span>
                                </div>
                                <div className="wbDetailKvRow">
                                  <span className="wbDetailKvLabel">参与者核对反馈</span>
                                  <span className="wbDetailKvValue">
                                    {latestFeedback.participant_responses?.length ? (
                                      <>
                                        {mapLabel(
                                          FEEDBACK_RECOGNITION_LABELS,
                                          latestFeedback.participant_responses.slice(-1)[0]
                                            .recognition,
                                          "已提交核对",
                                        )}
                                        {latestFeedback.participant_responses.slice(-1)[0]
                                          .disagreement_note
                                          ? `（补充说明：${latestFeedback.participant_responses.slice(-1)[0].disagreement_note}）`
                                          : ""}
                                      </>
                                    ) : (
                                      "等待参与者核对"
                                    )}
                                  </span>
                                </div>
                                {latestFeedback.sent_at ? (
                                  <div className="wbDetailKvRow">
                                    <span className="wbDetailKvLabel">最近发送时间</span>
                                    <span className="wbDetailKvValue wbTabular">
                                      {formatDateTime(latestFeedback.sent_at)}
                                    </span>
                                  </div>
                                ) : null}
                                {latestFeedback.withdrawal_reason ? (
                                  <div className="wbDetailKvRow">
                                    <span className="wbDetailKvLabel">撤回原因</span>
                                    <span className="wbDetailKvValue">
                                      {latestFeedback.withdrawal_reason}
                                    </span>
                                  </div>
                                ) : null}
                              </div>

                              <label className="wbFormField">
                                <span>修订或撤回原因</span>
                                <input
                                  value={lifecycleNote}
                                  disabled={loadingCaseDetail}
                                  onChange={(event) => setLifecycleNote(event.target.value)}
                                  placeholder="简述本次新建修订版或撤回的具体依据"
                                />
                              </label>

                              <div className="dashboardActions">
                                <button
                                  type="button"
                                  className="secondaryButton"
                                  disabled={
                                    saving ||
                                    !canWriteSelectedCase ||
                                    latestFeedback.status !== "draft" ||
                                    !authorizations.feedback_review.authorized
                                  }
                                  onClick={() => void runFeedbackAction("review")}
                                >
                                  复核通过
                                </button>
                                <button
                                  type="button"
                                  className="secondaryButton"
                                  disabled={
                                    saving ||
                                    !canWriteSelectedCase ||
                                    latestFeedback.status !== "draft" ||
                                    !authorizations.feedback_review.authorized
                                  }
                                  onClick={() => void runFeedbackAction("request_changes")}
                                >
                                  退回修改
                                </button>
                                <button
                                  type="button"
                                  className="primaryButton"
                                  disabled={
                                    saving ||
                                    !canWriteSelectedCase ||
                                    latestFeedback.status !== "reviewed" ||
                                    !authorizations.feedback_review.authorized
                                  }
                                  onClick={requestSendFeedback}
                                >
                                  发送给参与者
                                </button>
                                <button
                                  type="button"
                                  className="secondaryButton"
                                  disabled={
                                    saving ||
                                    !canWriteSelectedCase ||
                                    !authorizations.feedback_draft.authorized
                                  }
                                  onClick={() => void runFeedbackAction("revise")}
                                >
                                  新建修订版
                                </button>
                                <button
                                  type="button"
                                  className="wbDangerOutlineBtn"
                                  disabled={
                                    saving ||
                                    !canWriteSelectedCase ||
                                    latestFeedback.status === "withdrawn" ||
                                    !(latestFeedback.status === "sent"
                                      ? authorizations.feedback_review.authorized
                                      : authorizations.feedback_draft.authorized)
                                  }
                                  onClick={requestWithdrawFeedback}
                                >
                                  撤回反馈
                                </button>
                                <button
                                  type="button"
                                  className="secondaryButton"
                                  disabled={
                                    saving ||
                                    !canWriteSelectedCase ||
                                    latestFeedback.status !== "sent" ||
                                    !authorizations.feedback_review.authorized
                                  }
                                  onClick={() => void runFeedbackAction("resend")}
                                >
                                  重新发送
                                </button>
                              </div>
                            </div>
                          )}
                        </div>

                        {selected.feedback_versions.length > 1 ? (
                          <div className="wbDetailBlock">
                            <h3 className="wbDetailBlockTitle">
                              历史版本记录（共 {selected.feedback_versions.length} 版）
                            </h3>
                            <table className="wbMiniTable">
                              <thead>
                                <tr>
                                  <th scope="col">版本号</th>
                                  <th scope="col">标题</th>
                                  <th scope="col">层级</th>
                                  <th scope="col">状态</th>
                                  <th scope="col">发送时间</th>
                                </tr>
                              </thead>
                              <tbody>
                                {[...selected.feedback_versions].reverse().map((ver) => (
                                  <tr key={ver.id}>
                                    <td className="wbTabular">第 {ver.version_no} 版</td>
                                    <td>{ver.letter_title}</td>
                                    <td>{ver.feedback_layer === "layer_2" ? "第二层" : "第一层"}</td>
                                    <td>{mapLabel(FEEDBACK_STATUS_LABELS, ver.status, "处理中")}</td>
                                    <td className="wbTabular">
                                      {ver.sent_at ? formatDateTime(ver.sent_at) : "未发送"}
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        ) : null}
                      </>
                    ) : null}

                    {activeTab === "assist" ? (
                      <>
                        <section className="wbDetailBlock" aria-label="AI 辅助整理候选">
                          <h3 className="wbDetailBlockTitle">
                            AI 辅助整理候选（仅作草稿参考，须人工选择确认）
                          </h3>
                          <div className="wbToolbar wbToolbar--split">
                            <label className="wbFormField" style={{ flex: "1 1 240px" }}>
                              <span>辅助任务类型</span>
                              <select
                                disabled={loadingCaseDetail}
                                value={aiTask}
                                onChange={(event) =>
                                  setAiTask(event.target.value as TherapeuticAssessmentAiAssistTask)
                                }
                              >
                                {Object.entries(AI_TASK_LABELS).map(([value, label]) => (
                                  <option key={value} value={value}>
                                    {label}
                                  </option>
                                ))}
                              </select>
                            </label>
                            <button
                              className="primaryButton"
                              type="button"
                              disabled={
                                saving ||
                                !canWriteSelectedCase ||
                                !authorizations.workbench_draft.authorized
                              }
                              onClick={() => void createAiCandidates()}
                            >
                              生成参考候选
                            </button>
                          </div>

                          {aiCandidates.length > 1 ? (
                            <div className="wbFilterChipRow" aria-label="历史候选批次">
                              {aiCandidates.map((batch, idx) => (
                                <button
                                  key={batch.id}
                                  type="button"
                                  className={`wbFilterChip ${
                                    activeAiCandidate?.id === batch.id ? "isActive" : ""
                                  }`}
                                  onClick={() => selectAiBatch(batch)}
                                >
                                  <span>{AI_TASK_LABELS[batch.task_type] || "辅助候选"}</span>
                                  <span className="wbTabular">#{aiCandidates.length - idx}</span>
                                </button>
                              ))}
                            </div>
                          ) : null}

                          {activeAiCandidate ? (
                            <div className="taVersionCard">
                              <div className="taFocusTop">
                                <strong>
                                  {AI_TASK_LABELS[activeAiCandidate.task_type] || "辅助整理候选"}
                                </strong>
                                <span className="wbPill wbPill--neutral">
                                  {mapLabel(AI_STATUS_LABELS, activeAiCandidate.status, "待人工决定")}
                                </span>
                              </div>

                              <div className="wbSoftBand">
                                <span className="wbMuted">参与者原始表述</span>
                                <p style={{ margin: 0 }}>{activeAiCandidate.original_text}</p>
                              </div>

                              <div
                                className="taAiCandidateList"
                                role="radiogroup"
                                aria-label="选择要采纳或修订的候选条目"
                              >
                                {activeAiCandidate.candidates.map((candidate, index) => {
                                  const isPicked = selectedCandidateIndex === index;
                                  return (
                                    <button
                                      key={`${activeAiCandidate.id}-${candidate.kind}-${index}`}
                                      type="button"
                                      role="radio"
                                      aria-checked={isPicked}
                                      className={`taAiCandidateCard ${isPicked ? "isSelected" : ""}`}
                                      onClick={() => selectCandidateOption(index, candidate.text)}
                                    >
                                      <span className="taAiRadioDot" aria-hidden="true" />
                                      <div className="taAiCandidateBody">
                                        <div className="wbPillGroup">
                                          <span
                                            className={`wbPill ${
                                              isPicked ? "wbPill--teal" : "wbPill--neutral"
                                            }`}
                                          >
                                            候选 {index + 1}
                                          </span>
                                          <span className="wbMuted">
                                            {mapLabel(
                                              AI_CANDIDATE_KIND_LABELS,
                                              candidate.kind,
                                              "草稿参考",
                                            )}
                                          </span>
                                        </div>
                                        <p>{candidate.text}</p>
                                      </div>
                                    </button>
                                  );
                                })}
                              </div>

                              <label className="wbFormField">
                                <span>人工修订文本（当前基于候选 {selectedCandidateIndex + 1}）</span>
                                <textarea
                                  rows={4}
                                  disabled={loadingCaseDetail}
                                  value={aiEditedText}
                                  onChange={(event) => setAiEditedText(event.target.value)}
                                  placeholder="选择上方任一候选后可直接修订，再保存人工决定"
                                />
                              </label>

                              <div className="dashboardActions">
                                <button
                                  className="wbTonalBtn"
                                  type="button"
                                  disabled={
                                    saving ||
                                    !canWriteSelectedCase ||
                                    !authorizations.workbench_draft.authorized ||
                                    !activeAiCandidate.candidates.length ||
                                    activeAiCandidate.status !== "pending_human_decision"
                                  }
                                  onClick={() => void decideAiCandidate(activeAiCandidate, "accepted")}
                                >
                                  直接采纳候选 {selectedCandidateIndex + 1}
                                </button>
                                <button
                                  className="primaryButton"
                                  type="button"
                                  disabled={
                                    saving ||
                                    !canWriteSelectedCase ||
                                    !authorizations.workbench_draft.authorized ||
                                    !aiEditedText.trim() ||
                                    activeAiCandidate.status !== "pending_human_decision"
                                  }
                                  onClick={() => void decideAiCandidate(activeAiCandidate, "modified")}
                                >
                                  保存人工修订（候选 {selectedCandidateIndex + 1}）
                                </button>
                                <button
                                  className="secondaryButton"
                                  type="button"
                                  disabled={
                                    saving ||
                                    !canWriteSelectedCase ||
                                    !authorizations.workbench_draft.authorized ||
                                    activeAiCandidate.status !== "pending_human_decision"
                                  }
                                  onClick={() => void decideAiCandidate(activeAiCandidate, "none_fit")}
                                >
                                  均不采纳
                                </button>
                              </div>
                            </div>
                          ) : (
                            <div className="wbEmptyPane">
                              <strong>尚未生成整理候选</strong>
                              <p>选择上方辅助任务类型后，可生成仅供人工参考的可拒绝候选。</p>
                            </div>
                          )}
                        </section>

                        <section className="wbDetailBlock" aria-label="参与者小行动与随访">
                          <h3 className="wbDetailBlockTitle">参与者小行动与随访</h3>
                          {!selected.actions.length ? (
                            <div className="wbEmptyPane">
                              <strong>参与者尚未选定下一步小行动</strong>
                              <p>
                                参与者核对书面反馈并自愿选择低压力小步骤后，记录将在此展示。
                              </p>
                            </div>
                          ) : (
                            <div className="taEvidenceTimeline">
                              {selected.actions.map((action) => (
                                <article className="taVersionCard" key={action.id}>
                                  <div className="taFocusTop">
                                    <strong>{action.action_text}</strong>
                                    <div className="wbPillGroup">
                                      <span
                                        className={`wbPill ${
                                          action.status === "completed"
                                            ? "wbPill--teal"
                                            : action.status === "stopped" ||
                                                action.status === "declined"
                                              ? "wbPill--warn"
                                              : "wbPill--neutral"
                                        }`}
                                      >
                                        {mapLabel(ACTION_STATUS_LABELS, action.status, "进行中")}
                                      </span>
                                      <span className="wbPill wbPill--neutral">
                                        {mapLabel(
                                          REMINDER_MODE_LABELS,
                                          action.reminder_mode,
                                          "不开启提醒",
                                        )}
                                      </span>
                                    </div>
                                  </div>
                                  <p style={{ margin: 0 }}>{action.purpose_text}</p>
                                  <div className="wbDetailKvList">
                                    <div className="wbDetailKvRow">
                                      <span className="wbDetailKvLabel">停止条件</span>
                                      <span className="wbDetailKvValue">
                                        {action.stop_conditions.length
                                          ? action.stop_conditions.join("；")
                                          : "出现不适随时停止"}
                                      </span>
                                    </div>
                                    <div className="wbDetailKvRow">
                                      <span className="wbDetailKvLabel">退路安排</span>
                                      <span className="wbDetailKvValue">{action.setback_plan}</span>
                                    </div>
                                    {action.planned_date ? (
                                      <div className="wbDetailKvRow">
                                        <span className="wbDetailKvLabel">计划尝试日期</span>
                                        <span className="wbDetailKvValue wbTabular">
                                          {action.planned_date}
                                        </span>
                                      </div>
                                    ) : null}
                                    {action.followup_note ? (
                                      <div className="wbDetailKvRow">
                                        <span className="wbDetailKvLabel">随访回看</span>
                                        <span className="wbDetailKvValue">
                                          {action.followup_note}
                                        </span>
                                      </div>
                                    ) : null}
                                  </div>
                                </article>
                              ))}
                            </div>
                          )}
                        </section>
                      </>
                    ) : null}
                  </div>
                </>
              )}
            </>
          ) : (
            <div className="wbEmptyPane" style={{ margin: "20px" }}>
              <strong>请从左侧选择一位参与者的协作议题</strong>
              <p>
                选定个案后，可在此分标签查看证据时间线、起草内外隔离书面反馈、流转复核与跟踪小行动随访。
              </p>
            </div>
          )}
        </main>
      </div>

      <dialog
        ref={confirmDialogRef}
        className="wbNativeConfirm"
        aria-labelledby="ta-confirm-title"
        onCancel={(event) => {
          if (saving) event.preventDefault();
          else setConfirmDialog(null);
        }}
      >
        {confirmDialog ? (
          <>
            <h2 id="ta-confirm-title">{confirmDialog.title}</h2>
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
