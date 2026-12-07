import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import type {
  PublicationCandidate,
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
import { PageHeader } from "../components/WebUi";
import { navigate, useLocationState } from "../router";
import { formatSafeHomeError, safeHomeApi, SafeHomeApiError } from "../services/safehomeApi";

type SubTabKey = "evidence" | "draft" | "lifecycle" | "assist";
type Filters = TherapeuticAssessmentResearcherDraft["filters"];
type AuthorizationState = Record<
  "workbench_draft" | "feedback_draft" | "feedback_review",
  TherapeuticAssessmentAuthorizationStatus
>;

interface ConfirmDialogState {
  kind: "send_feedback" | "withdraw_feedback" | "discard_switch";
  title: string;
  body: string;
  confirmLabel: string;
  danger?: boolean;
  targetCaseId?: string;
}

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

const DEFAULT_LETTER_TITLE = "给你的阶段性反馈";

function mapLabel(dict: Record<string, string>, raw: string | null | undefined, fallback: string): string {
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

function safetyTone(state: string): "ok" | "warn" | "danger" | "neutral" {
  if (state === "safety_path") return "danger";
  if (state === "needs_human_review") return "warn";
  if (state === "low_risk" || state === "stabilized" || state === "closed") return "ok";
  return "neutral";
}

function EvidenceCard({ item }: { item: TherapeuticAssessmentEvidenceItem }) {
  const visibilityText = item.visibility_scope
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
    return (params.get("case_id") || "").trim();
  }, [locationState.search]);

  // Core state
  const [cases, setCases] = useState<TherapeuticAssessmentCase[]>([]);
  const [selectedId, setSelectedId] = useState("");
  const [activeTab, setActiveTab] = useState<SubTabKey>("evidence");
  const [caseKeyword, setCaseKeyword] = useState("");
  const [caseStatusFilter, setCaseStatusFilter] = useState("");
  const [deepLinkNotice, setDeepLinkNotice] = useState("");

  // Non-blocking runtime & KPI state
  const [queueItems, setQueueItems] = useState<TherapeuticAssessmentWorkQueueItem[]>([]);
  const [queueRuntime, setQueueRuntime] = useState<TherapeuticAssessmentQueueRuntime | null>(null);
  const [publicationCandidates, setPublicationCandidates] = useState<PublicationCandidate[]>([]);
  const [lifecycleMetrics, setLifecycleMetrics] = useState<TherapeuticAssessmentLifecycleMetrics | null>(null);
  const [stopRecoveryStatus, setStopRecoveryStatus] = useState<TherapeuticAssessmentStopRecoveryStatus | null>(null);

  // Lazy-loaded policy & protocol state (loaded when <details> expands)
  const [healthOpen, setHealthOpen] = useState(false);
  const [loadingPolicies, setLoadingPolicies] = useState(false);
  const [productionContract, setProductionContract] = useState<TherapeuticAssessmentProductionContract | null>(null);
  const [adultLaunchScope, setAdultLaunchScope] = useState<TherapeuticAssessmentAdultLaunchScope | null>(null);
  const [childPolicy, setChildPolicy] = useState<TherapeuticAssessmentChildPolicy | null>(null);
  const [multiPartyPolicy, setMultiPartyPolicy] = useState<TherapeuticAssessmentMultiPartyPolicy | null>(null);
  const [aiAssistPolicy, setAiAssistPolicy] = useState<TherapeuticAssessmentAiAssistPolicy | null>(null);
  const [methodCatalog, setMethodCatalog] = useState<TherapeuticAssessmentMethodCatalog | null>(null);
  const [researchProtocol, setResearchProtocol] = useState<TherapeuticAssessmentResearchProtocol | null>(null);

  // Per-case detail state
  const [workbench, setWorkbench] = useState<WorkbenchPayload | null>(null);
  const [allCaseEvidence, setAllCaseEvidence] = useState<TherapeuticAssessmentEvidenceItem[]>([]);
  const [launchScreening, setLaunchScreening] = useState<TherapeuticAssessmentLaunchScreening | null>(null);
  const [authorizations, setAuthorizations] = useState<AuthorizationState>(DENIED_AUTHORIZATIONS);
  const [authorizationNotice, setAuthorizationNotice] = useState("");
  const [filters, setFilters] = useState<Filters>({});
  const [page, setPage] = useState(1);

  // Drafting & structured feedback state (no hardcoded fake observations)
  const [internalNotes, setInternalNotes] = useState("");
  const [participantVisibleDraft, setParticipantVisibleDraft] = useState("");
  const [savedInternalNotes, setSavedInternalNotes] = useState("");
  const [savedParticipantDraft, setSavedParticipantDraft] = useState("");
  const [selectedEvidenceIds, setSelectedEvidenceIds] = useState<string[]>([]);
  const [observationsText, setObservationsText] = useState("");
  const [alternativesText, setAlternativesText] = useState("");
  const [uncertaintyText, setUncertaintyText] = useState("");
  const [nextStepText, setNextStepText] = useState("");
  const [feedbackLayer, setFeedbackLayer] = useState<"layer_1" | "layer_2">("layer_1");
  const [letterTitle, setLetterTitle] = useState(DEFAULT_LETTER_TITLE);
  const [lifecycleNote, setLifecycleNote] = useState("");

  // AI assist candidate state (with proper multi-candidate selection index)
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
  const [error, setError] = useState("");
  const [toast, setToast] = useState("");
  const [confirmDialog, setConfirmDialog] = useState<ConfirmDialogState | null>(null);

  const confirmDialogRef = useRef<HTMLDialogElement>(null);
  const loadSeqRef = useRef(0);
  const workbenchSeqRef = useRef(0);
  const urlCaseIdRef = useRef(urlCaseId);
  const healthOpenRef = useRef(healthOpen);
  const loadingPoliciesRef = useRef(false);
  const policiesLoadedRef = useRef(false);

  urlCaseIdRef.current = urlCaseId;
  healthOpenRef.current = healthOpen;

  const selected = useMemo(
    () => cases.find((item) => item.id === selectedId) || null,
    [cases, selectedId],
  );
  const latestFeedback = useMemo(
    () => selected?.feedback_versions?.slice(-1)[0] || null,
    [selected],
  );
  const activeAiCandidate = useMemo(
    () => aiCandidates.find((item) => item.id === activeAiBatchId) || aiCandidates[0] || null,
    [aiCandidates, activeAiBatchId],
  );

  // Full evidence pool for feedback drafting (allCaseEvidence if fetched, fallback to current page items)
  const evidencePool = useMemo(() => {
    if (allCaseEvidence.length) return allCaseEvidence;
    return workbench?.evidence_items || [];
  }, [allCaseEvidence, workbench]);

  const filteredCases = useMemo(() => {
    const kw = caseKeyword.trim().toLowerCase();
    return cases.filter((item) => {
      if (caseStatusFilter && item.workflow_state !== caseStatusFilter) return false;
      if (!kw) return true;
      const haystack = [
        item.assessment_question,
        item.working_question || "",
        item.id,
        item.service_level.display_name,
        WORKFLOW_LABELS[item.workflow_state] || "",
      ]
        .join(" ")
        .toLowerCase();
      return haystack.includes(kw);
    });
  }, [cases, caseKeyword, caseStatusFilter]);

  const isDirty = useMemo(() => {
    if (!selected) return false;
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

  const resetCaseLocalForm = useCallback(() => {
    setSelectedEvidenceIds([]);
    setObservationsText("");
    setAlternativesText("");
    setUncertaintyText("");
    setNextStepText("");
    setFeedbackLayer("layer_1");
    setLetterTitle(DEFAULT_LETTER_TITLE);
    setLifecycleNote("");
    setSelectedCandidateIndex(0);
    setAiEditedText("");
    setAiBaselineText("");
    setPage(1);
    setFilters({});
  }, []);

  const loadPolicies = useCallback(async (force = false) => {
    if (loadingPoliciesRef.current) return;
    if (policiesLoadedRef.current && !force) return;
    loadingPoliciesRef.current = true;
    setLoadingPolicies(true);
    try {
      const [contractRes, launchRes, childRes, multiRes, aiRes, methodRes, protocolRes] =
        await Promise.allSettled([
          safeHomeApi.getTherapeuticAssessmentProductionContract(),
          safeHomeApi.getTherapeuticAssessmentAdultLaunchScope(),
          safeHomeApi.getTherapeuticAssessmentChildPolicy(),
          safeHomeApi.getTherapeuticAssessmentMultiPartyPolicy(),
          safeHomeApi.getTherapeuticAssessmentAiAssistPolicy(),
          safeHomeApi.getTherapeuticAssessmentMethodLibrary(),
          safeHomeApi.getTherapeuticAssessmentResearchProtocol(),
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

  const loadCases = useCallback(async () => {
    const seq = ++loadSeqRef.current;
    const requestedCaseId = urlCaseIdRef.current;
    setLoading(true);
    setError("");
    setDeepLinkNotice("");

    // Fire non-blocking secondary runtime & KPI calls via Promise.allSettled in parallel
    const runtimePromise = Promise.allSettled([
      safeHomeApi.listTherapeuticAssessmentWorkQueue(),
      safeHomeApi.getTherapeuticAssessmentQueueRuntime(),
      safeHomeApi.listPublicationCandidates(),
      safeHomeApi.getTherapeuticAssessmentLifecycleMetrics(),
      safeHomeApi.getTherapeuticAssessmentStopRecoveryStatus(),
    ]);

    try {
      // Primary blocking request: only load authorized cases list
      const result = await safeHomeApi.listTherapeuticAssessmentCases();
      if (seq !== loadSeqRef.current) return;
      setCases(result.items);

      setSelectedId((current) => {
        if (requestedCaseId && result.items.some((item) => item.id === requestedCaseId)) {
          return requestedCaseId;
        }
        if (current && result.items.some((item) => item.id === current)) {
          return current;
        }
        return result.items[0]?.id || "";
      });

      if (requestedCaseId && !result.items.some((item) => item.id === requestedCaseId)) {
        setDeepLinkNotice(`链接指定的个案编号（${requestedCaseId}）不在当前账号可访问列表中，已展示全部授权个案。`);
      }
    } catch (caught) {
      if (seq === loadSeqRef.current) {
        setError(formatSafeHomeError(caught, "协作记录暂时无法读取。"));
      }
    } finally {
      if (seq === loadSeqRef.current) setLoading(false);
    }

    // Apply settled KPI/runtime results without ever blocking or crashing the page
    const [queueRes, runtimeRes, pubRes, lifecycleRes, stopRes] = await runtimePromise;
    if (seq !== loadSeqRef.current) return;
    if (queueRes.status === "fulfilled") setQueueItems(queueRes.value.items);
    if (runtimeRes.status === "fulfilled") setQueueRuntime(runtimeRes.value);
    if (pubRes.status === "fulfilled") setPublicationCandidates(pubRes.value.items);
    if (lifecycleRes.status === "fulfilled") setLifecycleMetrics(lifecycleRes.value);
    if (stopRes.status === "fulfilled") setStopRecoveryStatus(stopRes.value);

    if (healthOpenRef.current) {
      void loadPolicies(true);
    }
  }, [loadPolicies]);

  const loadWorkbench = useCallback(async (caseId: string, nextFilters: Filters, nextPage: number) => {
    const seq = ++workbenchSeqRef.current;
    setLoadingEvidence(true);
    setError("");
    try {
      const result = await safeHomeApi.getTherapeuticAssessmentResearcherWorkbench(caseId, {
        ...nextFilters,
        page: nextPage,
        page_size: 8,
      });
      if (seq !== workbenchSeqRef.current) return;
      setWorkbench(result);
      setInternalNotes(result.draft.internal_notes);
      setParticipantVisibleDraft(result.draft.participant_visible_draft);
      setSavedInternalNotes(result.draft.internal_notes);
      setSavedParticipantDraft(result.draft.participant_visible_draft);
    } catch (caught) {
      if (seq === workbenchSeqRef.current) {
        setWorkbench(null);
        setError(formatSafeHomeError(caught, "证据工作台暂时无法读取。"));
      }
    } finally {
      if (seq === workbenchSeqRef.current) setLoadingEvidence(false);
    }
  }, []);

  const loadAuthorizations = useCallback(async (caseId: string) => {
    setAuthorizationNotice("");
    try {
      const [workbenchDraft, feedbackDraft, feedbackReview] = await Promise.all([
        safeHomeApi.getTherapeuticAssessmentAuthorizationStatus(caseId, "workbench_draft"),
        safeHomeApi.getTherapeuticAssessmentAuthorizationStatus(caseId, "feedback_draft"),
        safeHomeApi.getTherapeuticAssessmentAuthorizationStatus(caseId, "feedback_review"),
      ]);
      setAuthorizations({
        workbench_draft: workbenchDraft,
        feedback_draft: feedbackDraft,
        feedback_review: feedbackReview,
      });
    } catch {
      setAuthorizations(DENIED_AUTHORIZATIONS);
      setAuthorizationNotice("当前账号尚未开通此个案的写入授权，页面仅作只读浏览。");
    }
  }, []);

  useEffect(() => {
    void loadCases();
  }, [loadCases]);

  // React to URL ?case_id=... deep-link changes
  useEffect(() => {
    if (!urlCaseId || !cases.length) return;
    if (cases.some((item) => item.id === urlCaseId) && selectedId !== urlCaseId) {
      resetCaseLocalForm();
      setSelectedId(urlCaseId);
      setDeepLinkNotice("");
    }
  }, [urlCaseId, cases, selectedId, resetCaseLocalForm]);

  useEffect(() => {
    if (selectedId) {
      void loadWorkbench(selectedId, filters, page);
    } else {
      setWorkbench(null);
    }
  }, [selectedId, filters.kind, filters.review_status, filters.visibility, page, loadWorkbench]);

  useEffect(() => {
    if (!selectedId) {
      setAllCaseEvidence([]);
      setAuthorizations(DENIED_AUTHORIZATIONS);
      setAiCandidates([]);
      setActiveAiBatchId("");
      setLaunchScreening(null);
      return;
    }
    let active = true;
    void loadAuthorizations(selectedId);

    void Promise.allSettled([
      safeHomeApi.listTherapeuticAssessmentEvidence(selectedId),
      safeHomeApi.listTherapeuticAssessmentAiAssistCandidates(selectedId),
      safeHomeApi.getTherapeuticAssessmentLaunchScreening(selectedId),
    ]).then(([evRes, aiRes, screenRes]) => {
      if (!active) return;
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

    return () => {
      active = false;
    };
  }, [selectedId, loadAuthorizations]);

  // Auto-dismiss floating Toast
  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(""), 4500);
    return () => window.clearTimeout(timer);
  }, [toast]);

  // Sync native <dialog> confirmation modal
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
      resetCaseLocalForm();
      setSelectedId(nextCaseId);
      setDeepLinkNotice("");
      if (urlCaseId !== nextCaseId) {
        navigate(`/research/therapeutic-assessment?case_id=${encodeURIComponent(nextCaseId)}`, {
          replace: true,
          preserveScroll: true,
        });
      }
    },
    [resetCaseLocalForm, urlCaseId],
  );

  const requestSelectCase = (nextCaseId: string) => {
    if (nextCaseId === selectedId) return;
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
  };

  const changeFilter = (name: keyof Filters, value: string) => {
    setFilters((current) => ({ ...current, [name]: value }));
    setPage(1);
  };

  const toggleEvidenceSelection = (evidenceId: string) => {
    setSelectedEvidenceIds((current) =>
      current.includes(evidenceId) ? current.filter((id) => id !== evidenceId) : [...current, evidenceId],
    );
  };

  const buildStructuredFromSelectedEvidence = (alsoFillParticipantDraft: boolean) => {
    const picked = evidencePool.filter((item) => selectedEvidenceIds.includes(item.id));
    if (!picked.length) {
      setError("请先在上方勾选至少一条真实的 O / P / H / U 证据条目。");
      return;
    }
    setError("");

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
        if (!item.alternative_explanations.length && !item.counter_evidence.length && item.content.trim()) {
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
        sections.push(`一、我们共同整理到的观察线索：\n${observations.map((v, i) => `${i + 1}. ${v}`).join("\n")}`);
      }
      if (alternatives.length) {
        sections.push(`二、可供一起核对的其他理解角度：\n${alternatives.map((v, i) => `${i + 1}. ${v}`).join("\n")}`);
      }
      if (uncertainties.length) {
        sections.push(`三、当前仍需共同确认的未知项与范围局限：\n${uncertainties.join("；")}`);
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
    if (!selected || !workbench) return;
    setSaving(true);
    setError("");
    try {
      const draft = await safeHomeApi.saveTherapeuticAssessmentResearcherDraft(
        selected.id,
        {
          internal_notes: internalNotes,
          participant_visible_draft: participantVisibleDraft,
          filters,
          expected_version: workbench.draft.version,
        },
        `web-ta-workbench-${selected.id}-${Date.now()}`,
      );
      setWorkbench({ ...workbench, draft });
      setSavedInternalNotes(draft.internal_notes);
      setSavedParticipantDraft(draft.participant_visible_draft);
      setToast("工作台草稿已保存。");
    } catch (caught) {
      setError(caught instanceof SafeHomeApiError ? caught.message : "工作台草稿保存失败。");
    } finally {
      setSaving(false);
    }
  };

  const createFeedbackDraft = async () => {
    if (!selected) return;
    const pickedEvidence = evidencePool.filter((item) => selectedEvidenceIds.includes(item.id));
    if (!pickedEvidence.length) {
      setError("请至少勾选一条当前个案的真实 O / P / H / U 证据条目作为反馈依据。");
      return;
    }
    const observations = parseLines(observationsText);
    const alternatives = parseLines(alternativesText);
    if (!observations.length) {
      setError("请填写真实的观察要点（O / P），或点击上方按钮从勾选证据生成。");
      return;
    }
    if (!alternatives.length) {
      setError("给出观察要点时，请至少填写一条其他可能解释或反证线索（H）。");
      return;
    }
    if (!uncertaintyText.trim()) {
      setError("请填写当前资料的未知项与范围局限（U）。");
      return;
    }
    if (!nextStepText.trim()) {
      setError("请填写具体的下一步共议邀请。");
      return;
    }
    if (!participantVisibleDraft.trim()) {
      setError("请填写参与者书面反馈草稿正文。");
      return;
    }

    const evidenceRefs = pickedEvidence.map((item) => item.source_ref || item.id);
    setSaving(true);
    setError("");
    try {
      await safeHomeApi.createTherapeuticAssessmentFeedback(
        selected.id,
        {
          source: "human",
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
        },
        `web-ta-feedback-${selected.id}-${Date.now()}`,
      );
      setObservationsText("");
      setAlternativesText("");
      setUncertaintyText("");
      setNextStepText("");
      setLetterTitle(DEFAULT_LETTER_TITLE);
      setToast("已提交为待复核反馈草稿，经另一位专业成员复核后即可发送。");
      setActiveTab("lifecycle");
      await loadCases();
    } catch (caught) {
      setError(caught instanceof SafeHomeApiError ? caught.message : "提交反馈草稿失败。");
    } finally {
      setSaving(false);
    }
  };

  const runFeedbackAction = async (action: "review" | "send" | "revise" | "withdraw" | "resend") => {
    if (!latestFeedback) return;
    setSaving(true);
    setError("");
    try {
      const key = `web-ta-${action}-${latestFeedback.id}-${Date.now()}`;
      if (action === "review") {
        await safeHomeApi.reviewTherapeuticAssessmentFeedback(latestFeedback.id, "approved", key);
      } else if (action === "send") {
        await safeHomeApi.sendTherapeuticAssessmentFeedback(latestFeedback.id, key);
      } else if (action === "revise") {
        await safeHomeApi.reviseTherapeuticAssessmentFeedback(
          latestFeedback.id,
          {
            expected_lifecycle_version: latestFeedback.lifecycle_version,
            revision_reason: lifecycleNote.trim() || "根据参与者核对意见修订",
            feedback_layer: latestFeedback.feedback_layer === "layer_2" ? "layer_2" : "layer_1",
            participant_content: participantVisibleDraft.trim() || latestFeedback.participant_content,
            letter_title: letterTitle.trim() || latestFeedback.letter_title,
          },
          key,
        );
      } else if (action === "withdraw") {
        await safeHomeApi.withdrawTherapeuticAssessmentFeedback(
          latestFeedback.id,
          {
            expected_lifecycle_version: latestFeedback.lifecycle_version,
            reason: lifecycleNote.trim() || "需修订内容，暂时撤回",
          },
          key,
        );
      } else {
        await safeHomeApi.resendTherapeuticAssessmentFeedback(latestFeedback.id, key);
      }
      setLifecycleNote("");
      const actionToast: Record<typeof action, string> = {
        review: "已记录专业复核通过，现在可以确认发送给参与者。",
        send: "书面反馈已正式发送给参与者。",
        revise: "已基于当前版本创建新的修订草稿。",
        withdraw: "该书面反馈已撤回，并记录撤回原因。",
        resend: "已向参与者重新发送当前书面反馈。",
      };
      setToast(actionToast[action]);
      await loadCases();
    } catch (caught) {
      setError(caught instanceof SafeHomeApiError ? caught.message : "反馈操作失败。");
    } finally {
      setSaving(false);
    }
  };

  const requestSendFeedback = () => {
    if (!latestFeedback) return;
    setConfirmDialog({
      kind: "send_feedback",
      title: "确认发送书面反馈给参与者？",
      body: `即将向参与者发送「${latestFeedback.letter_title}」（${latestFeedback.feedback_layer === "layer_2" ? "第二层新线索" : "第一层一致理解"}）。发送后将生成正式交付回执并在参与者端可见。`,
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
    if (!selected) return;
    setSaving(true);
    setError("");
    try {
      const item = await safeHomeApi.createTherapeuticAssessmentAiAssistCandidates(
        selected.id,
        {
          task_type: aiTask,
          source_field: selected.working_question ? "working_question" : "assessment_question",
          expected_case_version: selected.version,
        },
        `web-ta-ai-${selected.id}-${Date.now()}`,
      );
      setAiCandidates((current) => [item, ...current]);
      setActiveAiBatchId(item.id);
      setSelectedCandidateIndex(0);
      const firstText = item.candidates[0]?.text || "";
      setAiEditedText(firstText);
      setAiBaselineText(firstText);
      setToast("已生成参考候选，人工选择或修改确认后才会保留。");
    } catch (caught) {
      setError(caught instanceof SafeHomeApiError ? caught.message : "辅助整理候选生成失败。");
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
    const safeIndex = Math.max(0, Math.min(selectedCandidateIndex, Math.max(0, item.candidates.length - 1)));
    setSaving(true);
    setError("");
    try {
      const updated = await safeHomeApi.decideTherapeuticAssessmentAiAssistCandidate(
        item.id,
        {
          decision,
          selected_candidate_index: decision === "none_fit" ? undefined : safeIndex,
          modified_text: decision === "modified" ? aiEditedText.trim() : undefined,
          expected_version: item.version,
        },
        `web-ta-ai-decision-${item.id}-${Date.now()}`,
      );
      setAiCandidates((current) => current.map((candidate) => (candidate.id === item.id ? updated : candidate)));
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
      setError(caught instanceof SafeHomeApiError ? caught.message : "保存决定失败。");
    } finally {
      setSaving(false);
    }
  };

  // Live health status badge for collapsed disclosure bar
  const healthBadge = useMemo(() => {
    const flowPaused = stopRecoveryStatus && !stopRecoveryStatus.ordinary_flow_enabled;
    const queuePaused = Boolean(queueRuntime?.paused);
    const overdueCount = queueRuntime?.overdue_count || 0;
    if (flowPaused || queuePaused) {
      return {
        tone: "wbPill--danger",
        dot: "wbDot--danger",
        label: flowPaused ? "保护暂停中" : "队列已暂停",
      };
    }
    if (overdueCount > 0) {
      return {
        tone: "wbPill--warn",
        dot: "wbDot--warn",
        label: `超时 ${overdueCount} 项`,
      };
    }
    if (queueRuntime || stopRecoveryStatus) {
      return {
        tone: "wbPill--teal",
        dot: "wbDot--ok",
        label: "正常运行",
      };
    }
    return {
      tone: "wbPill--neutral",
      dot: "wbDot--neutral",
      label: "待同步状态",
    };
  }, [stopRecoveryStatus, queueRuntime]);

  const publishedCount = useMemo(
    () => publicationCandidates.filter((item) => item.status === "published").length,
    [publicationCandidates],
  );
  const blockedPubCount = useMemo(
    () => publicationCandidates.filter((item) => item.status === "blocked").length,
    [publicationCandidates],
  );
  const approvedPubCount = useMemo(
    () => publicationCandidates.filter((item) => item.status === "approved").length,
    [publicationCandidates],
  );

  return (
    <section className="dashboardShell therapeuticAssessmentWorkbench researchNotebook" aria-labelledby="ta-title">
      <PageHeader className="dashboardHeader taWorkbenchHeader">
        <div>
          <h1 id="ta-title">协作式评估工作台</h1>
          <p className="summary">围绕参与者提出的核心议题，按时间线梳理观察证据、反证与未知项，完成双人复核并发送书面反馈。</p>
        </div>
        <div className="dashboardActions">
          <a className="secondaryButton" href="/research/therapeutic-assessment/quality">
            质量监督队列
          </a>
          <button className="primaryButton" type="button" onClick={() => void loadCases()} disabled={loading}>
            {loading ? "同步中..." : "刷新工作台"}
          </button>
        </div>
      </PageHeader>

      {error ? (
        <div className="status error" role="alert">
          {error}
        </div>
      ) : null}
      {deepLinkNotice ? (
        <div className="wbToast wbToast--info" role="status">
          <span>{deepLinkNotice}</span>
          <button type="button" className="wbToastDismiss" onClick={() => setDeepLinkNotice("")} aria-label="关闭提示">
            ×
          </button>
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
      {stopRecoveryStatus && !stopRecoveryStatus.ordinary_flow_enabled ? (
        <div className="status error" role="alert">
          <strong>当前保护机制已暂停新流程：</strong>
          {stopRecoveryStatus.participant_message}
        </div>
      ) : null}

      <div className="metricGrid" aria-label="协作工作台概况">
        <article className="metricCard">
          <span>授权协作个案</span>
          <strong className="wbTabular">{cases.length}</strong>
        </article>
        <article className="metricCard">
          <span>待处理队列任务</span>
          <strong className="wbTabular">{queueRuntime?.pending_count ?? queueItems.length}</strong>
        </article>
        <article className="metricCard">
          <span>已发布反馈候选</span>
          <strong className="wbTabular">{publishedCount}</strong>
        </article>
        <article className="metricCard">
          <span>交付回执总数</span>
          <strong className="wbTabular">{Number(lifecycleMetrics?.process_quality.delivery_receipt_count || 0)}</strong>
        </article>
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
            {queueRuntime ? (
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
              <strong>{stopRecoveryStatus?.ordinary_flow_enabled === false ? "保护暂停中" : "正常运行"}</strong>
            </div>
            <div className="taHealthItem">
              <span>队列运行状态</span>
              <strong className="wbTabular">
                {queueRuntime?.paused ? "已暂停受理" : `运行可用（超时 ${queueRuntime?.overdue_count || 0} 项）`}
              </strong>
            </div>
            <div className="taHealthItem">
              <span>发布通道统计</span>
              <strong className="wbTabular">
                已拦截 {blockedPubCount} / 待发 {approvedPubCount} / 已发 {publishedCount}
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
                  ? mapLabel(SCREENING_DECISION_LABELS, launchScreening?.decision, "待完成首发筛查")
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
              {filteredCases.length === cases.length
                ? `${cases.length} 例`
                : `${filteredCases.length} / ${cases.length} 例`}
            </span>
          </div>

          <div className="taRailFilters">
            <div className="wbSearchBox">
              <input
                type="search"
                value={caseKeyword}
                onChange={(event) => setCaseKeyword(event.target.value)}
                placeholder="搜索议题关键词或个案号"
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
          {!loading && !cases.length ? (
            <div className="wbEmptyPane">
              <strong>暂无协作记录</strong>
              <p>参与者提交问题并确认共享范围后，个案会出现在此处。</p>
            </div>
          ) : null}
          {!loading && cases.length > 0 && !filteredCases.length ? (
            <div className="wbEmptyPane">
              <strong>未找到匹配个案</strong>
              <p>请调整关键词或切换工作流状态筛选。</p>
            </div>
          ) : null}

          <div className="wbListScroll" role="list">
            {filteredCases.map((item) => {
              const isSelected = selected?.id === item.id;
              const sTone = safetyTone(item.safety_state);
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
                    <span className="wbPill wbPill--neutral">{item.service_level.short_name || item.readiness_level}</span>
                  </div>
                  <p className="wbListRowExcerpt">{item.working_question || item.assessment_question}</p>
                  <div className="wbListRowMeta">
                    <span className="wbMono">{item.id.slice(0, 10)}</span>
                    <span>第 {item.version} 版 / {formatDateTime(item.created_at)}</span>
                  </div>
                </button>
              );
            })}
          </div>
        </aside>

        <main className="wbPane taDetailPane" aria-label="协作个案详情工作台">
          {selected ? (
            <>
              <header className="taStickyHeader">
                <div className="taFocusTop">
                  <div className="wbPillGroup">
                    <span className="wbPill wbPill--teal">
                      {selected.service_level.display_name} / 第 {selected.version} 版
                    </span>
                    <span className="wbPill wbPill--neutral">
                      {mapLabel(WORKFLOW_LABELS, selected.workflow_state, "处理中")}
                    </span>
                    <code className="wbPill wbPill--neutral wbMono" title={selected.id}>
                      {selected.id.slice(0, 12)}
                    </code>
                    {isDirty ? <span className="wbPill wbPill--warn">有未保存草稿</span> : null}
                  </div>
                  <span className={`wbPill ${selected.consent_status === "active" ? "wbPill--teal" : "wbPill--danger"}`}>
                    {selected.consent_status === "active" ? "知情同意有效" : "参与者已撤回授权"}
                  </span>
                </div>

                <h2 className="taFocusQuestion">{selected.working_question || selected.assessment_question}</h2>

                <div className="taMetaRow">
                  <span>
                    共享范围：
                    {selected.shared_scope.length
                      ? selected.shared_scope.map((s) => mapLabel(SHARED_SCOPE_LABELS, s, "已授权资料")).join("、")
                      : "未配置"}
                  </span>
                  <span>
                    当前理解：{mapLabel(HYPOTHESIS_STATE_LABELS, selected.hypothesis_state, "仅整理观察")}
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
                    <span className={`wbPill ${authorizations.workbench_draft.authorized ? "wbPill--teal" : "wbPill--neutral"}`}>
                      工作台整理：{authorizations.workbench_draft.authorized ? "已授权" : "未授权"}
                    </span>
                    <span className={`wbPill ${authorizations.feedback_draft.authorized ? "wbPill--teal" : "wbPill--neutral"}`}>
                      反馈起草：{authorizations.feedback_draft.authorized ? "已授权" : "未授权"}
                    </span>
                    <span className={`wbPill ${authorizations.feedback_review.authorized ? "wbPill--teal" : "wbPill--neutral"}`}>
                      反馈复核：{authorizations.feedback_review.authorized ? "已授权" : "未授权"}
                    </span>
                  </div>
                  {authorizationNotice ? <span className="wbMuted">{authorizationNotice}</span> : null}
                </div>
              </header>

              <div className="taTabBar">
                <div className="wbSegmented" role="tablist" aria-label="协作工作台功能分区">
                  <button
                    type="button"
                    role="tab"
                    className="wbSegmentedBtn"
                    aria-selected={activeTab === "evidence"}
                    onClick={() => setActiveTab("evidence")}
                  >
                    证据时间线 (O/P/H/U)
                    <span className="wbSegmentedCount">{workbench?.evidence_total ?? evidencePool.length}</span>
                  </button>
                  <button
                    type="button"
                    role="tab"
                    className="wbSegmentedBtn"
                    aria-selected={activeTab === "draft"}
                    onClick={() => setActiveTab("draft")}
                  >
                    书面反馈起草（内外隔离）
                  </button>
                  <button
                    type="button"
                    role="tab"
                    className="wbSegmentedBtn"
                    aria-selected={activeTab === "lifecycle"}
                    onClick={() => setActiveTab("lifecycle")}
                  >
                    复核与发布流转
                    <span className="wbSegmentedCount">{selected.feedback_versions.length}</span>
                  </button>
                  <button
                    type="button"
                    role="tab"
                    className="wbSegmentedBtn"
                    aria-selected={activeTab === "assist"}
                    onClick={() => setActiveTab("assist")}
                  >
                    AI 辅助与小行动随访
                    <span className="wbSegmentedCount">{selected.actions.length}</span>
                  </button>
                </div>
              </div>

              <div className="taTabBody" role="tabpanel">
                {activeTab === "evidence" ? (
                  <>
                    {workbench?.evidence_summary ? (
                      <div className="taEvidenceSummaryBar">
                        <span className="wbTabular">
                          共 {workbench.evidence_summary.item_count} 条证据（O 观察 {workbench.evidence_summary.kind_counts.O} / P 模式{" "}
                          {workbench.evidence_summary.kind_counts.P} / H 假设 {workbench.evidence_summary.kind_counts.H} / U 未知项{" "}
                          {workbench.evidence_summary.kind_counts.U}）
                        </span>
                        <span className="wbTabular">
                          来源覆盖率 {Math.round((workbench.evidence_summary.source_coverage_rate || 0) * 100)}%
                        </span>
                      </div>
                    ) : null}

                    <div className="taFilterRow" aria-label="证据筛选">
                      <label className="wbFormField">
                        <span>证据类型</span>
                        <select value={filters.kind || ""} onChange={(event) => changeFilter("kind", event.target.value)}>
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

                    {loadingEvidence ? (
                      <div className="status loading" role="status">
                        正在读取证据记录...
                      </div>
                    ) : null}
                    {!loadingEvidence && !workbench?.evidence_items.length ? (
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
                    {workbench && workbench.evidence_total > workbench.page_size ? (
                      <nav className="taPagination" aria-label="证据分页">
                        <button
                          type="button"
                          className="secondaryButton"
                          disabled={page === 1 || loadingEvidence}
                          onClick={() => setPage((value) => value - 1)}
                        >
                          上一页
                        </button>
                        <span className="wbTabular">
                          第 {page} 页，共 {workbench.evidence_total} 条
                        </span>
                        <button
                          type="button"
                          className="secondaryButton"
                          disabled={!workbench.has_more || loadingEvidence}
                          onClick={() => setPage((value) => value + 1)}
                        >
                          下一页
                        </button>
                      </nav>
                    ) : null}
                  </>
                ) : null}

                {activeTab === "draft" ? (
                  <>
                    <section className="taEvidencePicker" aria-label="勾选当前个案真实证据">
                      <div className="taEvidencePickerHeader">
                        <div>
                          <strong>第一步：勾选当前个案的 O / P / H / U 真实证据</strong>
                          <p className="wbMuted" style={{ margin: "2px 0 0" }}>
                            已选 {selectedEvidenceIds.length} / {evidencePool.length} 条（反馈提交必须关联真实授权依据，严禁占位空话）
                          </p>
                        </div>
                        <div className="wbPillGroup">
                          <button
                            type="button"
                            className="wbGhostBtn"
                            disabled={!evidencePool.length}
                            onClick={() =>
                              setSelectedEvidenceIds(
                                selectedEvidenceIds.length === evidencePool.length
                                  ? []
                                  : evidencePool.map((item) => item.id),
                              )
                            }
                          >
                            {selectedEvidenceIds.length === evidencePool.length && evidencePool.length > 0
                              ? "取消全选"
                              : "全选证据"}
                          </button>
                          <button
                            type="button"
                            className="wbTonalBtn"
                            disabled={!selectedEvidenceIds.length}
                            onClick={() => buildStructuredFromSelectedEvidence(false)}
                          >
                            提取至结构化要点
                          </button>
                          <button
                            type="button"
                            className="wbTonalBtn"
                            disabled={!selectedEvidenceIds.length}
                            onClick={() => buildStructuredFromSelectedEvidence(true)}
                          >
                            拼装写入参与者草稿
                          </button>
                        </div>
                      </div>

                      {!evidencePool.length ? (
                        <p className="wbMuted" style={{ margin: 0 }}>
                          当前个案尚无 O / P / H / U 证据条目，请先补充观察记录后再起草书面反馈。
                        </p>
                      ) : (
                        <div className="taEvidencePickerList">
                          {evidencePool.map((item) => {
                            const checked = selectedEvidenceIds.includes(item.id);
                            return (
                              <label key={item.id} className={`taEvidencePickRow ${checked ? "isChecked" : ""}`}>
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={() => toggleEvidenceSelection(item.id)}
                                />
                                <div className="taEvidencePickMain">
                                  <div className="taEvidencePickTop">
                                    <span className="wbPill wbPill--neutral">
                                      {item.kind}（{KIND_LABELS[item.kind]}）
                                    </span>
                                    <span className="wbMuted">{mapLabel(REVIEW_STATUS_LABELS, item.review_status, "已记录")}</span>
                                    {item.source_ref ? <code className="wbMono wbMuted">{item.source_ref}</code> : null}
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
                          value={observationsText}
                          onChange={(event) => setObservationsText(event.target.value)}
                          placeholder="勾选上方 O / P 证据后点击提取，或据实填写具体观察事实"
                        />
                      </label>
                      <label className="wbFormField">
                        <span>替代解释与反证（H，每行一条）</span>
                        <textarea
                          rows={4}
                          value={alternativesText}
                          onChange={(event) => setAlternativesText(event.target.value)}
                          placeholder="写明至少一种其他可能理解或已注意到的反证线索"
                        />
                      </label>
                      <label className="wbFormField">
                        <span>未知项与方法局限（U）</span>
                        <textarea
                          rows={3}
                          value={uncertaintyText}
                          onChange={(event) => setUncertaintyText(event.target.value)}
                          placeholder="明确当前资料尚不能判断之处与信息缺口"
                        />
                      </label>
                      <label className="wbFormField">
                        <span>下一步共议邀请</span>
                        <textarea
                          rows={3}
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
                          <small style={{ display: "block", marginTop: "2px" }}>仅团队内部留存，绝不向参与者展示</small>
                        </span>
                        <textarea
                          value={internalNotes}
                          onChange={(event) => setInternalNotes(event.target.value)}
                          rows={7}
                        />
                      </label>
                      <label className="taDraftBox taDraftBox--participant wbFormField">
                        <span>
                          参与者书面反馈草稿
                          <small style={{ display: "block", marginTop: "2px" }}>提交后须经另一位专业成员复核方可发送</small>
                        </span>
                        <textarea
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
                          value={feedbackLayer}
                          onChange={(event) => setFeedbackLayer(event.target.value as "layer_1" | "layer_2")}
                        >
                          <option value="layer_1">第一层（与当前理解一致）</option>
                          <option value="layer_2">第二层（可共同探讨的新线索）</option>
                        </select>
                      </label>
                      <label className="wbFormField">
                        <span>书面反馈标题</span>
                        <input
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
                        disabled={saving || !workbench || !authorizations.workbench_draft.authorized}
                        onClick={() => void saveDraft()}
                      >
                        保存工作台草稿
                      </button>
                      <button
                        className="primaryButton"
                        type="button"
                        disabled={saving || !workbench || !authorizations.feedback_draft.authorized}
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
                          <p>请先在「书面反馈起草（内外隔离）」页签勾选真实证据并提交待复核反馈。</p>
                        </div>
                      ) : (
                        <div className="taVersionCard">
                          <div className="taFocusTop">
                            <strong>
                              第 {latestFeedback.version_no} 版：{latestFeedback.letter_title}
                            </strong>
                            <div className="wbPillGroup">
                              <span className="wbPill wbPill--neutral">
                                {latestFeedback.feedback_layer === "layer_2" ? "第二层新线索" : "第一层一致理解"}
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
                                {latestFeedback.evidence.length ? latestFeedback.evidence.join(" / ") : "无"}
                              </span>
                            </div>
                            <div className="wbDetailKvRow">
                              <span className="wbDetailKvLabel">观察要点</span>
                              <span className="wbDetailKvValue">
                                {latestFeedback.observations.length ? latestFeedback.observations.join("\n") : "无"}
                              </span>
                            </div>
                            <div className="wbDetailKvRow">
                              <span className="wbDetailKvLabel">替代解释</span>
                              <span className="wbDetailKvValue">
                                {latestFeedback.alternatives.length ? latestFeedback.alternatives.join("\n") : "无"}
                              </span>
                            </div>
                            <div className="wbDetailKvRow">
                              <span className="wbDetailKvLabel">未知项与局限</span>
                              <span className="wbDetailKvValue">{latestFeedback.uncertainty || "无"}</span>
                            </div>
                            <div className="wbDetailKvRow">
                              <span className="wbDetailKvLabel">参与者核对反馈</span>
                              <span className="wbDetailKvValue">
                                {latestFeedback.participant_responses?.length ? (
                                  <>
                                    {mapLabel(
                                      FEEDBACK_RECOGNITION_LABELS,
                                      latestFeedback.participant_responses.slice(-1)[0].recognition,
                                      "已提交核对",
                                    )}
                                    {latestFeedback.participant_responses.slice(-1)[0].disagreement_note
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
                                <span className="wbDetailKvValue wbTabular">{formatDateTime(latestFeedback.sent_at)}</span>
                              </div>
                            ) : null}
                            {latestFeedback.withdrawal_reason ? (
                              <div className="wbDetailKvRow">
                                <span className="wbDetailKvLabel">撤回原因</span>
                                <span className="wbDetailKvValue">{latestFeedback.withdrawal_reason}</span>
                              </div>
                            ) : null}
                          </div>

                          <label className="wbFormField">
                            <span>修订或撤回原因</span>
                            <input
                              value={lifecycleNote}
                              onChange={(event) => setLifecycleNote(event.target.value)}
                              placeholder="简述本次新建修订版或撤回的具体依据"
                            />
                          </label>

                          <div className="dashboardActions">
                            <button
                              type="button"
                              className="secondaryButton"
                              disabled={saving || latestFeedback.status !== "draft" || !authorizations.feedback_review.authorized}
                              onClick={() => void runFeedbackAction("review")}
                            >
                              复核通过
                            </button>
                            <button
                              type="button"
                              className="primaryButton"
                              disabled={saving || latestFeedback.status !== "reviewed" || !authorizations.feedback_review.authorized}
                              onClick={requestSendFeedback}
                            >
                              发送给参与者
                            </button>
                            <button
                              type="button"
                              className="secondaryButton"
                              disabled={saving || !authorizations.feedback_draft.authorized}
                              onClick={() => void runFeedbackAction("revise")}
                            >
                              新建修订版
                            </button>
                            <button
                              type="button"
                              className="wbDangerOutlineBtn"
                              disabled={
                                saving ||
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
                              disabled={saving || latestFeedback.status !== "sent" || !authorizations.feedback_review.authorized}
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
                        <h3 className="wbDetailBlockTitle">历史版本记录（共 {selected.feedback_versions.length} 版）</h3>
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
                                <td className="wbTabular">{ver.sent_at ? formatDateTime(ver.sent_at) : "未发送"}</td>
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
                      <h3 className="wbDetailBlockTitle">AI 辅助整理候选（仅作草稿参考，须人工选择确认）</h3>
                      <div className="wbToolbar wbToolbar--split">
                        <label className="wbFormField" style={{ flex: "1 1 240px" }}>
                          <span>辅助任务类型</span>
                          <select
                            value={aiTask}
                            onChange={(event) => setAiTask(event.target.value as TherapeuticAssessmentAiAssistTask)}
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
                          disabled={saving}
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
                              className={`wbFilterChip ${activeAiCandidate?.id === batch.id ? "isActive" : ""}`}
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
                            <strong>{AI_TASK_LABELS[activeAiCandidate.task_type] || "辅助整理候选"}</strong>
                            <span className="wbPill wbPill--neutral">
                              {mapLabel(AI_STATUS_LABELS, activeAiCandidate.status, "待人工决定")}
                            </span>
                          </div>

                          <div className="wbSoftBand">
                            <span className="wbMuted">参与者原始表述</span>
                            <p style={{ margin: 0 }}>{activeAiCandidate.original_text}</p>
                          </div>

                          <div className="taAiCandidateList" role="radiogroup" aria-label="选择要采纳或修订的候选条目">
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
                                      <span className={`wbPill ${isPicked ? "wbPill--teal" : "wbPill--neutral"}`}>
                                        候选 {index + 1}
                                      </span>
                                      <span className="wbMuted">
                                        {mapLabel(AI_CANDIDATE_KIND_LABELS, candidate.kind, "草稿参考")}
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
                              value={aiEditedText}
                              onChange={(event) => setAiEditedText(event.target.value)}
                              placeholder="选择上方任一候选后可直接修订，再保存人工决定"
                            />
                          </label>

                          <div className="dashboardActions">
                            <button
                              className="wbTonalBtn"
                              type="button"
                              disabled={saving || !activeAiCandidate.candidates.length}
                              onClick={() => void decideAiCandidate(activeAiCandidate, "accepted")}
                            >
                              直接采纳候选 {selectedCandidateIndex + 1}
                            </button>
                            <button
                              className="primaryButton"
                              type="button"
                              disabled={saving || !aiEditedText.trim()}
                              onClick={() => void decideAiCandidate(activeAiCandidate, "modified")}
                            >
                              保存人工修订（候选 {selectedCandidateIndex + 1}）
                            </button>
                            <button
                              className="secondaryButton"
                              type="button"
                              disabled={saving}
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
                          <p>参与者核对书面反馈并自愿选择低压力小步骤后，记录将在此展示。</p>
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
                                        : action.status === "stopped" || action.status === "declined"
                                          ? "wbPill--warn"
                                          : "wbPill--neutral"
                                    }`}
                                  >
                                    {mapLabel(ACTION_STATUS_LABELS, action.status, "进行中")}
                                  </span>
                                  <span className="wbPill wbPill--neutral">
                                    {mapLabel(REMINDER_MODE_LABELS, action.reminder_mode, "不开启提醒")}
                                  </span>
                                </div>
                              </div>
                              <p style={{ margin: 0 }}>{action.purpose_text}</p>
                              <div className="wbDetailKvList">
                                <div className="wbDetailKvRow">
                                  <span className="wbDetailKvLabel">停止条件</span>
                                  <span className="wbDetailKvValue">
                                    {action.stop_conditions.length ? action.stop_conditions.join("；") : "出现不适随时停止"}
                                  </span>
                                </div>
                                <div className="wbDetailKvRow">
                                  <span className="wbDetailKvLabel">退路安排</span>
                                  <span className="wbDetailKvValue">{action.setback_plan}</span>
                                </div>
                                {action.planned_date ? (
                                  <div className="wbDetailKvRow">
                                    <span className="wbDetailKvLabel">计划尝试日期</span>
                                    <span className="wbDetailKvValue wbTabular">{action.planned_date}</span>
                                  </div>
                                ) : null}
                                {action.followup_note ? (
                                  <div className="wbDetailKvRow">
                                    <span className="wbDetailKvLabel">随访回看</span>
                                    <span className="wbDetailKvValue">{action.followup_note}</span>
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
          ) : (
            <div className="wbEmptyPane" style={{ margin: "20px" }}>
              <strong>请从左侧选择一位参与者的协作议题</strong>
              <p>选定个案后，可在此分标签查看证据时间线、起草内外隔离书面反馈、流转复核与跟踪小行动随访。</p>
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
