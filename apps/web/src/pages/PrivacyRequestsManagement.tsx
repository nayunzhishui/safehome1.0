// Author: Antigravity | Date: 2026-12-13 | Tool created by Antigravity
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { DetailSection, PageHeader } from "../components/WebUi";
import {
  WbAuditTimeline,
  WbKpiCard,
  WbPaginationBar,
  WbSegmentedTabs,
  useWorkbenchShortcuts,
  type WbAuditTimelineItem,
  type WbSegmentedOption,
} from "../components/admin/WorkbenchPrimitives";
import { getStoredAuthUser } from "../services/authState";
import { governanceApi } from "../services/domainApi";
import { SafeHomeApiError, formatSafeHomeError } from "../services/safehomeApi";
import { displayActorRole } from "../utils/displayLabels";
import type {
  PrivacyDeletionVerification,
  PrivacyHandlingScope,
  PrivacyRequestAction,
  PrivacyRequestStatus,
  PrivacyReviewAction,
  PrivacyReviewDetail,
  PrivacyReviewListCounts,
  PrivacyReviewRequest,
  PrivacyScopePreview,
} from "../../../../shared/types/api";

type LoadStatus = "idle" | "loading" | "success" | "error";

interface ToastState {
  tone: "ok" | "info" | "error";
  text: string;
}

const PAGE_SIZE = 20;
const MAX_NOTE_LEN = 1000;
const ADMIN_REFRESH_EVENT = "safehome:admin-refresh";
const ADMIN_COUNTS_REFRESH_EVENT = "safehome:admin-counts-refresh";

const STATUS_LABELS: Record<PrivacyRequestStatus, string> = {
  pending: "待处理",
  processing: "核对中",
  completed: "已完成",
  rejected: "未执行",
  cancelled: "已取消",
};

const ACTION_LABELS: Record<string, string> = {
  start_processing: "领取并锁定核对范围",
  return_to_pending: "退回待处理队列",
  reject: "记录为未执行并归档",
  participant_cancel: "参与者主动取消申请",
  participant_appeal: "参与者补充说明重新提交",
};

const SCOPE_LABELS: Record<PrivacyHandlingScope, string> = {
  account_identity: "账号身份信息",
  participant_records: "测评与情绪记录",
  feedback_and_training: "反馈与训练记录",
  messages_and_notifications: "消息与提醒记录",
  relationship_pilot: "关系试点记录",
  research_outputs: "研究导出与离线产物",
  therapeutic_assessment: "支持性评估协作记录",
};

const POLICY_APPROVAL_LABELS: Record<string, string> = {
  approved: "已批准",
  owner_confirmation_required: "待负责人确认",
  not_approved: "未批准",
  pending: "待负责人批准",
  pending_approval: "待负责人批准",
  draft: "草案待批准",
  rejected: "未通过",
};

const EXECUTION_STATUS_LABELS: Record<string, string> = {
  completed: "已完成",
  succeeded: "已完成",
  dry_run_completed: "预演完成",
  failed: "执行失败",
  rolled_back: "已回滚",
  blocked: "已拦截",
};

const APPROVAL_DECISION_LABELS: Record<string, string> = {
  approved: "同意执行",
  approve: "同意执行",
  rejected: "不同意",
};

const BACKUP_STATUS_LABELS: Record<string, string> = {
  human_policy_pending: "待负责人确认离线备份保留与清理策略",
  evidence_only_not_approved: "策略草案阶段，离线备份尚未纳入自动清理",
  verified: "已按策略完成复核",
};

const BLOCKING_REASON_LABELS: Record<string, string> = {
  invalid_transition: "申请当前不在核对中",
  processing_conflict: "仅当前负责人或管理员可执行",
  policy_unavailable: "隐私保存策略不可用",
  scope_required: "缺少有效的核对范围",
  execution_disabled: "真实执行开关未开启（当前仅允许预览与演练）",
  policy_not_approved: "保留与擦除策略尚未获得负责人确认",
  production_execution_disabled: "生产环境真实执行开关未开启",
  dual_approval_required: "尚缺双人审批（需至少 2 人且含管理员）",
};

function mapBlockingReason(code: string): string {
  return BLOCKING_REASON_LABELS[code] || code;
}

const TABLE_CATEGORY_LABELS: Record<string, string> = {
  users: "账号身份主表",
  users_identity: "账号身份匿名化校验",
  user_safety_states: "安全状态记录",
  consent_record_annotations: "授权附注",
  consent_records: "授权同意记录",
  family_links: "家庭绑定关系",
  data_claims: "数据认领记录",
  ai_capability_decisions: "功能使用记录",
  goals: "练习目标",
  emotion_diaries: "情绪日记",
  emotion_thermometer: "情绪温度记录",
  assessment_results: "测评答卷结果",
  student_profiles: "测评画像",
  student_profile_followups: "画像随访记录",
  student_sandplay_entries: "表达性练习记录",
  parent_assessment_submissions: "家长测评提交",
  parent_report_actions: "家长报告互动",
  risk_review_records: "风险复核记录",
  orders: "订单记录（去标识留存）",
  refunds: "退款记录（去标识留存）",
  entitlements: "权益记录",
  product_events: "使用行为记录",
  records_personal: "个人档案记录",
  feedback_results: "支持性反馈",
  feedback_ledger: "反馈评价台账",
  feedback_ledger_actions: "反馈评价操作",
  recommendation_snapshots: "训练推荐记录",
  checkins: "练习打卡",
  weekly_reports: "阶段周报",
  supervision_requests: "人工支持请求",
  perfectionism_states: "主题工坊进度",
  messages: "站内消息",
  notification_preferences: "提醒偏好设置",
  notification_deliveries: "提醒投递记录",
  records: "研究汇总记录",
  profile_reviews: "画像复核记录",
  research_work_item_notes: "关联工单内部备注",
};

function mapTableCategory(tableName: string): string {
  if (TABLE_CATEGORY_LABELS[tableName]) return TABLE_CATEGORY_LABELS[tableName];
  if (tableName.startsWith("therapeutic_assessment_")) return "协作评估记录";
  if (tableName.startsWith("relationship_")) return "关系试点记录";
  if (tableName.startsWith("publication_")) return "交付审批记录";
  if (tableName.startsWith("ai_qa_")) return "问答交互记录";
  return "关联子数据";
}

function mapPolicyApprovalStatus(raw?: string | null): string {
  if (!raw) return "待负责人确认";
  return POLICY_APPROVAL_LABELS[raw] || raw;
}

function mapBackupStatus(raw?: string | null): string {
  if (!raw) return "待负责人确认离线备份策略";
  return BACKUP_STATUS_LABELS[raw] || raw;
}

function statusDotClass(status: PrivacyRequestStatus): string {
  if (status === "pending") return "wbDot wbDot--medium";
  if (status === "processing") return "wbDot wbDot--high";
  if (status === "completed") return "wbDot wbDot--ok";
  return "wbDot wbDot--neutral";
}

function statusPillClass(status: PrivacyRequestStatus): string {
  if (status === "pending") return "wbPill wbPill--warn";
  if (status === "processing") return "wbPill wbPill--danger";
  if (status === "completed") return "wbPill wbPill--teal";
  return "wbPill wbPill--neutral";
}

function formatFullTime(value?: string | null): string {
  if (!value) return "未记录";
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? value
    : date.toLocaleString("zh-CN", {
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
      });
}

function formatCompactTime(value?: string | null): string {
  if (!value) return "未记录";
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? value
    : date.toLocaleString("zh-CN", {
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
      });
}

function displayParticipantCode(item?: Pick<PrivacyReviewRequest, "anonymous_id" | "user_id"> | null): string {
  if (!item) return "匿名参与者";
  if (item.anonymous_id) return item.anonymous_id;
  if (item.user_id && item.user_id.startsWith("deleted_")) return item.user_id;
  return item.user_id ? `参与者 ${item.user_id.slice(-6)}` : "匿名参与者";
}

function createIdempotencyKey(requestId: string, action: string): string {
  const randomPart =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID().slice(0, 12)
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  return `priv-${action}-${requestId.slice(-10)}-${randomPart}`.slice(0, 118);
}

function isNetworkOrUnknownError(error: unknown): boolean {
  if (!(error instanceof SafeHomeApiError)) return true;
  return error.status >= 500 || error.status === 0;
}

function isStateConflictError(error: unknown): boolean {
  if (!(error instanceof SafeHomeApiError)) return false;
  return (
    error.status === 409 &&
    ["state_conflict", "preview_changed", "invalid_transition", "processing_conflict"].includes(error.code)
  );
}

function mapActionToTimelineItem(action: PrivacyRequestAction): WbAuditTimelineItem {
  const actionLabel = ACTION_LABELS[action.action] || action.action;
  const flow = `${STATUS_LABELS[action.from_status] || action.from_status} -> ${STATUS_LABELS[action.to_status] || action.to_status}`;
  const scopeText =
    action.scope && action.scope.length > 0
      ? `涉及范围：${action.scope.map((s) => SCOPE_LABELS[s] || s).join("、")}`
      : "";
  const tone: WbAuditTimelineItem["tone"] =
    action.to_status === "completed"
      ? "ok"
      : action.to_status === "processing"
        ? "warn"
        : action.to_status === "rejected" || action.to_status === "cancelled"
          ? "danger"
          : "neutral";
  return {
    id: action.id,
    title: `${actionLabel}（${flow}）`,
    actor: displayActorRole(action.actor_role),
    timestamp: formatCompactTime(action.created_at),
    detail: action.note || undefined,
    meta: scopeText || undefined,
    tone,
  };
}

export function PrivacyRequestsManagement() {
  const currentUser = getStoredAuthUser();
  const role = currentUser?.role || "";
  const canHandlePrivacy = ["supervisor", "admin"].includes(role);

  const [statusFilter, setStatusFilter] = useState<PrivacyRequestStatus | "">("");
  const [keywordInput, setKeywordInput] = useState("");
  const [debouncedKeyword, setDebouncedKeyword] = useState("");
  const [page, setPage] = useState(1);

  const [items, setItems] = useState<PrivacyReviewRequest[]>([]);
  const [totalMatched, setTotalMatched] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [counts, setCounts] = useState<PrivacyReviewListCounts>({
    pending: 0,
    processing: 0,
    completed: 0,
    rejected: 0,
    cancelled: 0,
    total: 0,
  });
  const [awaitingDualApprovalCount, setAwaitingDualApprovalCount] = useState(0);
  const [listStatus, setListStatus] = useState<LoadStatus>(canHandlePrivacy ? "loading" : "idle");
  const [listError, setListError] = useState("");

  const [selectedId, setSelectedId] = useState("");
  const [selected, setSelected] = useState<PrivacyReviewDetail | null>(null);
  const [detailStatus, setDetailStatus] = useState<LoadStatus>("idle");
  const [detailError, setDetailError] = useState("");

  // Per-request in-memory drafts ONLY (never persisted to localStorage/sessionStorage)
  const [notesById, setNotesById] = useState<Record<string, string>>({});
  const [pendingScopesById, setPendingScopesById] = useState<Record<string, PrivacyHandlingScope[]>>({});

  // Preview scoped strictly to (request_id, request_version)
  const [preview, setPreview] = useState<PrivacyScopePreview | null>(null);
  const [previewBusy, setPreviewBusy] = useState(false);

  // Completed verification certificate state
  const [verification, setVerification] = useState<PrivacyDeletionVerification | null>(null);
  const [verificationState, setVerificationState] = useState<
    "idle" | "loading" | "ready" | "forbidden" | "not_found" | "error"
  >("idle");
  const [verificationError, setVerificationError] = useState("");

  const [saving, setSaving] = useState(false);
  const [toast, setToast] = useState<ToastState | null>(null);
  const [executeModalOpen, setExecuteModalOpen] = useState(false);
  const [confirmRequestCode, setConfirmRequestCode] = useState("");

  // Sequence guards & per-attempt idempotency key cache (memory only)
  const listSeqRef = useRef(0);
  const detailSeqRef = useRef(0);
  const previewSeqRef = useRef(0);
  const verificationSeqRef = useRef(0);
  const attemptKeysRef = useRef<Record<string, string>>({});
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedKeyword(keywordInput.trim());
    }, 260);
    return () => window.clearTimeout(timer);
  }, [keywordInput]);

  const getOrCreateAttemptKey = useCallback((signature: string, requestId: string, action: string) => {
    if (!attemptKeysRef.current[signature]) {
      attemptKeysRef.current[signature] = createIdempotencyKey(requestId, action);
    }
    return attemptKeysRef.current[signature];
  }, []);

  const clearAttemptKey = useCallback((signature: string) => {
    delete attemptKeysRef.current[signature];
  }, []);

  const loadVerification = useCallback(async (requestId: string) => {
    if (!requestId) return;
    const seq = ++verificationSeqRef.current;
    setVerificationState("loading");
    setVerificationError("");
    try {
      const data = await governanceApi.getPrivacyDeletionVerification(requestId);
      if (seq !== verificationSeqRef.current) return;
      if (data.request_id !== requestId) return;
      setVerification(data);
      setVerificationState("ready");
    } catch (error) {
      if (seq !== verificationSeqRef.current) return;
      setVerification(null);
      if (error instanceof SafeHomeApiError && error.status === 403) {
        setVerificationState("forbidden");
      } else if (error instanceof SafeHomeApiError && error.status === 404) {
        setVerificationState("not_found");
      } else {
        setVerificationState("error");
        setVerificationError(formatSafeHomeError(error, "删除核验证书读取失败，请稍后重试。"));
      }
    }
  }, []);

  const loadDetail = useCallback(
    async (requestId: string, options: { preservePreview?: boolean } = {}) => {
      if (!canHandlePrivacy || !requestId) {
        setSelected(null);
        setDetailStatus("idle");
        setDetailError("");
        setPreview(null);
        setVerification(null);
        setVerificationState("idle");
        return;
      }
      const seq = ++detailSeqRef.current;
      setDetailStatus("loading");
      setDetailError("");
      if (!options.preservePreview) {
        setPreview((prev) => (prev && prev.request_id === requestId ? prev : null));
      }
      try {
        const detail = await governanceApi.getPrivacyRequestForReview(requestId);
        if (seq !== detailSeqRef.current) return;
        if (detail.request.id !== requestId) return;
        setSelected(detail);
        setDetailStatus("success");
        setPendingScopesById((current) => {
          if (detail.request.status !== "pending" || !Object.prototype.hasOwnProperty.call(current, requestId)) {
            return { ...current, [requestId]: detail.request.handling_scope || [] };
          }
          return current;
        });
        setPreview((prev) => {
          if (!prev) return null;
          if (
            prev.request_id !== detail.request.id ||
            prev.request_version !== detail.request.version ||
            detail.request.status !== "processing"
          ) {
            return null;
          }
          return prev;
        });
        if (detail.request.status === "completed") {
          if (detail.can_view_verification === false) {
            setVerification(null);
            setVerificationState("forbidden");
          } else {
            void loadVerification(requestId);
          }
        } else {
          setVerification(null);
          setVerificationState("idle");
        }
      } catch (error) {
        if (seq !== detailSeqRef.current) return;
        setDetailStatus("error");
        setDetailError(formatSafeHomeError(error, "隐私申请详情读取失败，请稍后重试。"));
      }
    },
    [canHandlePrivacy, loadVerification],
  );

  const loadList = useCallback(
    async (targetPage = page, preferredId?: string, options: { preservePreview?: boolean } = {}) => {
      if (!canHandlePrivacy) {
        setListStatus("idle");
        return;
      }
      const seq = ++listSeqRef.current;
      setListStatus("loading");
      setListError("");
      try {
        const result = await governanceApi.listPrivacyRequestsForReview({
          status: statusFilter || undefined,
          q: debouncedKeyword || undefined,
          page: targetPage,
          page_size: PAGE_SIZE,
        });
        if (seq !== listSeqRef.current) return;
        const nextItems = result.items || [];
        setItems(nextItems);
        setTotalMatched(Number(result.total ?? nextItems.length));
        setHasMore(Boolean(result.has_more));
        if (result.counts) {
          setCounts({
            pending: Number(result.counts.pending ?? 0),
            processing: Number(result.counts.processing ?? 0),
            completed: Number(result.counts.completed ?? 0),
            rejected: Number(result.counts.rejected ?? 0),
            cancelled: Number(result.counts.cancelled ?? 0),
            total: Number(result.counts.total ?? result.total ?? nextItems.length),
          });
        }
        setAwaitingDualApprovalCount(
          Number(result.awaiting_dual_approval_count ?? result.counts?.processing ?? 0),
        );
        setListStatus("success");

        setSelectedId((prev) => {
          const wanted = preferredId || prev;
          if (wanted && nextItems.some((item) => item.id === wanted)) return wanted;
          return nextItems[0]?.id || "";
        });

        const resolvedId =
          preferredId && nextItems.some((item) => item.id === preferredId)
            ? preferredId
            : nextItems.some((item) => item.id === selectedId)
              ? selectedId
              : nextItems[0]?.id || "";
        if (resolvedId) {
          void loadDetail(resolvedId, { preservePreview: options.preservePreview });
        } else {
          setSelected(null);
          setPreview(null);
          setVerification(null);
          setVerificationState("idle");
        }
      } catch (error) {
        if (seq !== listSeqRef.current) return;
        setListStatus("error");
        setListError(formatSafeHomeError(error, "隐私申请列表暂时无法读取，请确认正式审核权限。"));
      }
    },
    [canHandlePrivacy, debouncedKeyword, loadDetail, page, selectedId, statusFilter],
  );

  // Trigger list fetch when filters or page change
  useEffect(() => {
    void loadList(page);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [statusFilter, debouncedKeyword, page, canHandlePrivacy]);

  // Listen for AdminShell global refresh
  useEffect(() => {
    const handleGlobalRefresh = () => {
      void loadList(page, selectedId, { preservePreview: true });
    };
    window.addEventListener(ADMIN_REFRESH_EVENT, handleGlobalRefresh);
    return () => window.removeEventListener(ADMIN_REFRESH_EVENT, handleGlobalRefresh);
  }, [loadList, page, selectedId]);

  const handleSelectRow = useCallback(
    (nextId: string) => {
      if (nextId === selectedId && selected?.request.id === nextId) return;
      setExecuteModalOpen(false);
      setConfirmRequestCode("");
      setSelectedId(nextId);
      setPreview(null);
      setVerification(null);
      setVerificationState("idle");
      setToast(null);
      void loadDetail(nextId, { preservePreview: false });
    },
    [loadDetail, selected?.request.id, selectedId],
  );

  const selectedRequest = selected?.request.id === selectedId ? selected.request : null;
  const activeNote = selectedId ? notesById[selectedId] || "" : "";
  const activeScopes = useMemo<PrivacyHandlingScope[]>(() => {
    if (!selectedRequest) return [];
    if (selectedRequest.status === "pending") {
      return pendingScopesById[selectedRequest.id] ?? selectedRequest.handling_scope ?? [];
    }
    return selectedRequest.handling_scope || [];
  }, [pendingScopesById, selectedRequest]);

  const hasActiveUnsavedNote = activeNote.trim().length > 0;

  // Shortcuts: ONLY search, J/K row navigation (locked when note dirty), Escape closes modal.
  // NEVER bind shortcuts to approve or execute!
  useWorkbenchShortcuts({
    enabled: canHandlePrivacy,
    onFocusSearch: () => searchInputRef.current?.focus(),
    onEscape: () => {
      if (executeModalOpen && !saving) {
        setExecuteModalOpen(false);
        setConfirmRequestCode("");
      }
    },
    onNext: () => {
      if (hasActiveUnsavedNote || items.length === 0) return;
      const idx = items.findIndex((i) => i.id === selectedId);
      const nextIdx = idx < 0 ? 0 : Math.min(items.length - 1, idx + 1);
      handleSelectRow(items[nextIdx].id);
    },
    onPrev: () => {
      if (hasActiveUnsavedNote || items.length === 0) return;
      const idx = items.findIndex((i) => i.id === selectedId);
      const prevIdx = idx <= 0 ? 0 : idx - 1;
      handleSelectRow(items[prevIdx].id);
    },
  });

  const availableScopes = useMemo(
    () => selected?.allowed_scopes || (Object.keys(SCOPE_LABELS) as PrivacyHandlingScope[]),
    [selected],
  );

  const isTerminal = Boolean(
    selectedRequest && ["completed", "rejected", "cancelled"].includes(selectedRequest.status),
  );
  const gate = selected?.request.id === selectedId ? selected.execution_gate : undefined;
  const isHandlerOrAdmin = gate
    ? gate.is_handler_or_admin
    : Boolean(selectedRequest && (role === "admin" || selectedRequest.handled_by === currentUser?.id));

  const canStart = selectedRequest?.status === "pending";
  const canReturn = Boolean(selectedRequest?.status === "processing" && isHandlerOrAdmin);
  const canReject = Boolean(
    selectedRequest &&
      (selectedRequest.status === "pending" || (selectedRequest.status === "processing" && isHandlerOrAdmin)),
  );

  const activePreview = useMemo(() => {
    if (!preview || !selectedRequest) return null;
    if (
      preview.request_id !== selectedRequest.id ||
      preview.request_version !== selectedRequest.version ||
      selectedRequest.status !== "processing"
    ) {
      return null;
    }
    return preview;
  }, [preview, selectedRequest]);

  const currentScopeHash = activePreview?.scope_hash || gate?.current_scope_hash || "";
  const currentRoundApprovalCount = gate ? gate.approval_count : 0;
  const hasAdminApproval = gate ? gate.has_admin_approval : false;
  const hasDryRunForCurrentRound = gate ? gate.has_dry_run : false;
  const hasExecuted = Boolean(
    selectedRequest?.status === "completed" ||
      selected?.executions.some((exec) => exec.mode === "execute"),
  );

  const canRunDryRun = Boolean(
    selectedRequest?.status === "processing" &&
      activePreview &&
      (gate ? gate.can_dry_run : isHandlerOrAdmin) &&
      !saving,
  );
  const canApproveCurrent = Boolean(
    selectedRequest?.status === "processing" &&
      activePreview &&
      (gate ? gate.can_approve : true) &&
      !saving,
  );
  const canFormalExecute = Boolean(
    selectedRequest?.status === "processing" &&
      activePreview &&
      gate?.can_execute &&
      !saving,
  );

  const stepStates = useMemo(() => {
    const reqStatus = selectedRequest?.status;
    const step1Done = Boolean(reqStatus && reqStatus !== "pending");
    const step2Done = Boolean(step1Done && (hasDryRunForCurrentRound || hasExecuted));
    const step3Done = Boolean(
      step1Done && (hasExecuted || (currentRoundApprovalCount >= 2 && hasAdminApproval)),
    );
    const step4Done = Boolean(hasExecuted);
    const currentStep = !step1Done ? 0 : !step2Done ? 1 : !step3Done ? 2 : !step4Done ? 3 : 4;
    return [
      { label: "提交核对", done: step1Done, current: currentStep === 0 },
      { label: "范围演练", done: step2Done, current: currentStep === 1 },
      { label: "双人审批", done: step3Done, current: currentStep === 2 },
      { label: "正式执行", done: step4Done, current: currentStep === 3 },
    ];
  }, [currentRoundApprovalCount, hasAdminApproval, hasDryRunForCurrentRound, hasExecuted, selectedRequest?.status]);

  const statusTabs = useMemo<ReadonlyArray<WbSegmentedOption<PrivacyRequestStatus | "">>>(
    () => [
      { value: "", label: "全部", count: counts.total },
      { value: "pending", label: "待处理", count: counts.pending, tone: counts.pending > 0 ? "warn" : "ok" },
      { value: "processing", label: "核对中", count: counts.processing, tone: counts.processing > 0 ? "danger" : "neutral" },
      { value: "completed", label: "已完成", count: counts.completed, tone: "ok" },
      { value: "rejected", label: "未执行", count: counts.rejected },
      { value: "cancelled", label: "已取消", count: counts.cancelled },
    ],
    [counts],
  );

  const timelineItems = useMemo(
    () => (selected?.request.id === selectedId ? (selected.actions || []).map(mapActionToTimelineItem) : []),
    [selected, selectedId],
  );

  const requestTail8 = selectedRequest ? selectedRequest.id.slice(-8) : "";
  const hasActiveFilters = Boolean(statusFilter || keywordInput.trim());

  async function copyText(text: string, label: string) {
    try {
      await navigator.clipboard.writeText(text);
      setToast({ tone: "ok", text: `已复制${label}到剪贴板。` });
    } catch {
      setToast({ tone: "error", text: `浏览器未允许自动复制，请手动复制${label}。` });
    }
  }

  function toggleScope(scope: PrivacyHandlingScope) {
    if (!selectedRequest || selectedRequest.status !== "pending") return;
    const reqId = selectedRequest.id;
    setPendingScopesById((current) => {
      const existing = current[reqId] ?? selectedRequest.handling_scope ?? [];
      const next = existing.includes(scope)
        ? existing.filter((item) => item !== scope)
        : [...existing, scope];
      return { ...current, [reqId]: next };
    });
  }

  async function handleTransition(action: PrivacyReviewAction) {
    if (!selectedRequest || saving) return;
    const reqId = selectedRequest.id;
    const reqVersion = selectedRequest.version;
    const trimmedNote = (notesById[reqId] || "").trim();
    const scopesToSubmit = action === "start_processing" ? activeScopes : [];

    if (action === "start_processing" && scopesToSubmit.length === 0) {
      setToast({ tone: "error", text: "领取并开始核对前，请至少勾选一个处理范围。" });
      return;
    }
    if ((action === "reject" || action === "return_to_pending") && !trimmedNote) {
      setToast({ tone: "error", text: "退回或记录为未执行时，请先填写处理说明。" });
      return;
    }
    if (trimmedNote.length > MAX_NOTE_LEN) {
      setToast({ tone: "error", text: "处理说明不能超过 1000 字。" });
      return;
    }

    const sig = `tr:${reqId}:v${reqVersion}:${action}:${[...scopesToSubmit].sort().join(",")}`;
    const idemKey = getOrCreateAttemptKey(sig, reqId, action);

    setSaving(true);
    try {
      const detail = await governanceApi.transitionPrivacyRequest(reqId, {
        action,
        scope: scopesToSubmit,
        note: trimmedNote,
        idempotency_key: idemKey,
      });
      clearAttemptKey(sig);
      setNotesById((current) => ({ ...current, [reqId]: "" }));
      setSelected(detail);
      setPreview(null);
      setToast({
        tone: "ok",
        text:
          action === "start_processing"
            ? "申请已领取并锁定本轮核对范围，下一步可生成影响范围预览。"
            : action === "reject"
              ? "申请已记录为未执行并同步更新关联工单。"
              : "申请已退回待处理队列，旧轮次审批与演练已自动失效。",
      });
      window.dispatchEvent(new CustomEvent(ADMIN_COUNTS_REFRESH_EVENT));
      await loadList(page, reqId, { preservePreview: false });
    } catch (error) {
      if (isStateConflictError(error)) {
        clearAttemptKey(sig);
        setToast({
          tone: "error",
          text: `${formatSafeHomeError(error, "申请状态已变化")}，已自动刷新最新状态，你的说明草稿已保留。`,
        });
        void loadList(page, reqId, { preservePreview: false });
      } else if (isNetworkOrUnknownError(error)) {
        setToast({
          tone: "error",
          text: "网络或服务响应异常，当前无法确认状态流转是否已生效；已保留原幂等标识，可直接重试或刷新核对。",
        });
      } else {
        clearAttemptKey(sig);
        setToast({
          tone: "error",
          text: formatSafeHomeError(error, "隐私申请状态未更新。"),
        });
      }
    } finally {
      setSaving(false);
    }
  }

  async function handleLoadPreview() {
    if (!selectedRequest || selectedRequest.status !== "processing" || previewBusy) return;
    const reqId = selectedRequest.id;
    const seq = ++previewSeqRef.current;
    setPreviewBusy(true);
    try {
      const result = await governanceApi.previewPrivacyRequest(reqId);
      if (seq !== previewSeqRef.current) return;
      if (result.request_id !== reqId) return;
      setPreview(result);
      setToast({
        tone: "ok",
        text: `已生成第 ${result.request_version} 版影响范围预览：预计涉及 ${result.total_affected} 条记录。`,
      });
      if (result.request_version !== selectedRequest.version) {
        void loadDetail(reqId, { preservePreview: true });
      }
    } catch (error) {
      if (seq !== previewSeqRef.current) return;
      setPreview(null);
      setToast({
        tone: "error",
        text: formatSafeHomeError(error, "范围预览暂时无法生成。"),
      });
    } finally {
      if (seq === previewSeqRef.current) {
        setPreviewBusy(false);
      }
    }
  }

  async function handleApproveExecution() {
    if (!selectedRequest || !activePreview || saving) return;
    if (gate && !gate.can_approve) {
      setToast({ tone: "info", text: "当前账号已完成本轮审批或当前状态不可审批。" });
      return;
    }
    const reqId = selectedRequest.id;
    const sig = `app:${reqId}:v${activePreview.request_version}:${activePreview.scope_hash}:${activePreview.policy_version}`;
    const idemKey = getOrCreateAttemptKey(sig, reqId, "approve");

    setSaving(true);
    try {
      await governanceApi.approvePrivacyExecution(reqId, {
        scope_hash: activePreview.scope_hash,
        policy_version: activePreview.policy_version,
        idempotency_key: idemKey,
      });
      clearAttemptKey(sig);
      await Promise.all([
        loadDetail(reqId, { preservePreview: true }),
        loadList(page, reqId, { preservePreview: true }),
      ]);
      setToast({
        tone: "ok",
        text: "已登记本人对本轮核对范围与保留策略的审批意见，当前范围预览已保留。",
      });
    } catch (error) {
      if (isStateConflictError(error)) {
        clearAttemptKey(sig);
        setPreview(null);
        setToast({
          tone: "error",
          text: `${formatSafeHomeError(error, "范围或版本已变化")}，请重新生成预览后再审批。`,
        });
        void loadDetail(reqId, { preservePreview: false });
      } else if (isNetworkOrUnknownError(error)) {
        setToast({
          tone: "error",
          text: "网络或服务响应异常，无法确认审批是否已写入；已保留原幂等标识，可直接重试或刷新核对。",
        });
      } else {
        clearAttemptKey(sig);
        setToast({
          tone: "error",
          text: formatSafeHomeError(error, "审批记录保存失败。"),
        });
      }
    } finally {
      setSaving(false);
    }
  }

  async function handleRunExecution(dryRun: boolean) {
    if (!selectedRequest || !activePreview || saving) return;
    if (
      activePreview.request_id !== selectedRequest.id ||
      activePreview.request_version !== selectedRequest.version
    ) {
      setToast({ tone: "error", text: "申请版本已变化，请先重新生成最新范围预览。" });
      setExecuteModalOpen(false);
      setConfirmRequestCode("");
      return;
    }
    if (!dryRun && !gate?.can_execute) {
      setToast({ tone: "error", text: "当前尚未满足服务端正式执行前置门禁，操作已拦截。" });
      setExecuteModalOpen(false);
      setConfirmRequestCode("");
      return;
    }

    const reqId = selectedRequest.id;
    const actionName = dryRun ? "dry-run" : "execute";
    const sig = `exec:${reqId}:v${activePreview.request_version}:${actionName}:${activePreview.scope_hash}`;
    const idemKey = getOrCreateAttemptKey(sig, reqId, actionName);

    setSaving(true);
    setExecuteModalOpen(false);
    setConfirmRequestCode("");
    try {
      const result = await governanceApi.executePrivacyRequest(reqId, {
        dry_run: dryRun,
        expected_version: activePreview.request_version,
        idempotency_key: idemKey,
      });
      clearAttemptKey(sig);
      if (dryRun) {
        await Promise.all([
          loadDetail(reqId, { preservePreview: true }),
          loadList(page, reqId, { preservePreview: true }),
        ]);
        setToast({
          tone: "ok",
          text: `演练预演完成：预计涉及 ${result.result.would_affect ?? activePreview.total_affected} 条记录，未修改任何数据。`,
        });
      } else {
        setPreview(null);
        window.dispatchEvent(new CustomEvent(ADMIN_COUNTS_REFRESH_EVENT));
        await loadList(page, reqId, { preservePreview: false });
        setToast({
          tone: "ok",
          text: `正式执行完成并已生成核验证书，证明校验码：${result.execution.proof_hash || "已存档"}`,
        });
      }
    } catch (error) {
      if (isStateConflictError(error)) {
        clearAttemptKey(sig);
        setPreview(null);
        setToast({
          tone: "error",
          text: `${formatSafeHomeError(error, "申请状态或范围已变化")}，已自动刷新，请重新核算范围预览。`,
        });
        void loadList(page, reqId, { preservePreview: false });
      } else if (isNetworkOrUnknownError(error)) {
        setToast({
          tone: "error",
          text: dryRun
            ? "演练请求超时或网络异常，无法确认是否已完成；已保留原幂等标识，可直接重试或刷新核对。"
            : "正式执行请求超时或网络异常，无法确认是否已在服务端提交；已保留原幂等标识，请先刷新核对状态或使用原请求重试。",
        });
      } else {
        clearAttemptKey(sig);
        setToast({
          tone: "error",
          text: formatSafeHomeError(
            error,
            dryRun ? "演练预演未通过校验，数据未修改。" : "正式执行未通过服务端门禁校验。",
          ),
        });
      }
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="dashboardShell privacyReviewShell recordWorkspacePage" aria-label="隐私申请处理工作台">
      <PageHeader className="dashboardHeader privacyReviewHeader">
        <div>
          <h1>隐私申请处理</h1>
          <p className="summary">
            按「提交核对 -&gt; 范围演练 -&gt; 双人审批 -&gt; 正式执行」受控合规流程处理数据删除与撤回申请，所有操作留痕审计。
          </p>
        </div>
        <div className="dashboardActions">
          <a className="secondaryButton" href="/dashboard">
            返回总览
          </a>
          {canHandlePrivacy ? (
            <button
              className="primaryButton"
              type="button"
              onClick={() => void loadList(page, selectedId, { preservePreview: true })}
              disabled={listStatus === "loading"}
            >
              {listStatus === "loading" ? "同步中..." : "刷新列表"}
            </button>
          ) : null}
        </div>
      </PageHeader>

      {!canHandlePrivacy ? (
        <section className="guidanceBox" aria-label="隐私处理权限说明">
          <h2>当前账号权限说明</h2>
          <p>
            隐私删除与匿名化审批仅对正式管理员与督导账号开放。如需查阅或处理隐私申请，请切换正式管理员或督导账号登录。
          </p>
        </section>
      ) : (
        <>
          {toast ? (
            <div
              className={`wbToast wbToast--${toast.tone}`}
              role={toast.tone === "error" ? "alert" : "status"}
              aria-live="polite"
            >
              <span>{toast.text}</span>
              <button
                type="button"
                className="wbToastDismiss"
                aria-label="关闭提示"
                onClick={() => setToast(null)}
              >
                ×
              </button>
            </div>
          ) : null}

          <div className="wbKpiStrip wbKpiStrip--4" aria-label="隐私申请状态概览">
            <WbKpiCard
              label="待处理"
              value={counts.pending}
              tone={counts.pending > 0 ? "warn" : "teal"}
              badge="待领取范围"
              meta="待审核人员领取并锁定数据模块"
              active={statusFilter === "pending"}
              onClick={() => {
                setStatusFilter((prev) => (prev === "pending" ? "" : "pending"));
                setPage(1);
              }}
            />
            <WbKpiCard
              label="核对中"
              value={counts.processing}
              tone={counts.processing > 0 ? "danger" : "teal"}
              badge="范围已锁定"
              meta="可进行范围预览、演练预演与双人审批"
              active={statusFilter === "processing"}
              onClick={() => {
                setStatusFilter((prev) => (prev === "processing" ? "" : "processing"));
                setPage(1);
              }}
            />
            <WbKpiCard
              label="待双人审批"
              value={awaitingDualApprovalCount}
              tone={awaitingDualApprovalCount > 0 ? "warn" : "teal"}
              badge="须含管理员"
              meta="服务端全局精确统计（不足 2 人或缺管理员）"
              active={statusFilter === "processing" && awaitingDualApprovalCount > 0}
              onClick={() => {
                setStatusFilter("processing");
                setPage(1);
              }}
            />
            <WbKpiCard
              label="已完成"
              value={counts.completed}
              tone="teal"
              badge={`未执行 ${counts.rejected} / 取消 ${counts.cancelled}`}
              meta="终态申请只读归档并保留最小删除核验证书"
              active={statusFilter === "completed"}
              onClick={() => {
                setStatusFilter((prev) => (prev === "completed" ? "" : "completed"));
                setPage(1);
              }}
            />
          </div>

          <div className="wbToolbar" aria-label="隐私申请服务端筛选栏">
            <WbSegmentedTabs
              ariaLabel="按申请状态筛选"
              layoutId="privacy-status-tabs"
              options={statusTabs}
              value={statusFilter}
              onChange={(next) => {
                setStatusFilter(next);
                setPage(1);
              }}
            />

            <div className="wbToolbarGroup">
              <div className="wbSearchBox wbRecordSearch">
                <input
                  ref={searchInputRef}
                  value={keywordInput}
                  maxLength={60}
                  onChange={(event) => {
                    setKeywordInput(event.target.value);
                    setPage(1);
                  }}
                  placeholder="搜索单号或 anon 编号（/）"
                  aria-label="搜索隐私申请单号或匿名编号"
                />
                {keywordInput ? (
                  <button
                    type="button"
                    className="wbSearchClear"
                    aria-label="清空隐私搜索"
                    onClick={() => {
                      setKeywordInput("");
                      setDebouncedKeyword("");
                      setPage(1);
                    }}
                  >
                    ×
                  </button>
                ) : null}
              </div>

              {hasActiveFilters ? (
                <button
                  type="button"
                  className="wbGhostBtn"
                  onClick={() => {
                    setStatusFilter("");
                    setKeywordInput("");
                    setDebouncedKeyword("");
                    setPage(1);
                  }}
                >
                  重置筛选
                </button>
              ) : null}

              <span className="wbMutedInline">
                全站正式审核视角（侧栏红点按研究分配范围独立统计）
              </span>
            </div>
          </div>

          {listError ? (
            <div className="wbToast wbToast--error" role="alert">
              <span>{listError}</span>
              <button
                type="button"
                className="wbGhostBtn"
                onClick={() => void loadList(page, selectedId, { preservePreview: false })}
              >
                重试读取
              </button>
            </div>
          ) : null}

          <div className="wbSplitLayout">
            <aside className="wbPane" aria-label="隐私申请列表区">
              <div className="wbPaneHeader">
                <h2>申请队列</h2>
                <span className="countBadge wbTabular">{totalMatched} 条</span>
              </div>
              <p className="wbPaneHint">
                {hasActiveUnsavedNote
                  ? "当前申请有未提交处理说明，已暂锁 J / K 快捷键防误切"
                  : "按待处理与核对中优先排序（快捷键 J / K 切行，/ 搜索；审批与执行仅限鼠标确认）"}
              </p>

              {items.length ? (
                <div className="wbListScroll" role="listbox" aria-label="隐私申请条目列表">
                  {items.map((item) => {
                    const isSelected = selectedId === item.id;
                    const hasRowDraft = Boolean(notesById[item.id]?.trim());
                    const appCount = Number(item.approval_count ?? 0);
                    const dualReady = appCount >= 2 && Boolean(item.has_admin_approval);
                    return (
                      <button
                        type="button"
                        role="option"
                        aria-selected={isSelected}
                        className={`workItemRow wbQueueRow${isSelected ? " isActive" : ""}`}
                        key={item.id}
                        onClick={() => handleSelectRow(item.id)}
                      >
                        <div className="wbListRowTop">
                          <span className="wbListRowTitle">
                            <span className={statusDotClass(item.status)} aria-hidden="true" />
                            <span className="wbMono">{displayParticipantCode(item)}</span>
                            {hasRowDraft ? <span className="wbPill wbPill--warn">有说明草稿</span> : null}
                          </span>
                          <div className="wbPillGroup">
                            <span className={statusPillClass(item.status)}>{STATUS_LABELS[item.status]}</span>
                            {item.status === "processing" ? (
                              <span className={dualReady ? "wbPill wbPill--teal" : "wbPill wbPill--warn"}>
                                审批 {appCount}/2{item.has_admin_approval ? "（含管理员）" : ""}
                              </span>
                            ) : null}
                            {item.status === "processing" && item.has_dry_run ? (
                              <span className="wbPill wbPill--teal">已演练</span>
                            ) : null}
                          </div>
                        </div>
                        <div className="wbListRowMeta">
                          <span className="wbMono">单号 #{item.id.slice(-8)}</span>
                          <span>
                            {item.handled_by_label
                              ? `负责人：${item.handled_by_label}`
                              : item.handled_by
                                ? "已领取"
                                : "尚未领取"}
                          </span>
                        </div>
                        <div className="wbListRowMeta">
                          <span>提交于 {formatCompactTime(item.created_at)}</span>
                          <span className="wbTabular">第 {item.version} 版</span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              ) : (
                <div className="emptyState">
                  {listStatus === "loading" ? "正在读取隐私申请..." : "当前筛选条件下没有匹配的隐私申请。"}
                </div>
              )}

              <WbPaginationBar
                page={page}
                pageSize={PAGE_SIZE}
                total={totalMatched}
                hasMore={hasMore}
                busy={listStatus === "loading"}
                summaryLabel="服务端分页"
                onPageChange={(nextPage) => setPage(nextPage)}
              />
            </aside>

            <section className="wbPane wbPaneSticky" aria-label="隐私申请详情与处置区">
              <div className="wbPaneHeader">
                <div>
                  <h2>
                    {selectedRequest ? (
                      <>
                        申请单 <span className="wbMono">#{requestTail8}</span>
                      </>
                    ) : (
                      "申请详情"
                    )}
                  </h2>
                  {selectedRequest ? (
                    <p className="wbPaneSubtitle wbMono">
                      {displayParticipantCode(selectedRequest)} / 版本 v{selectedRequest.version}
                      {selectedRequest.handled_by_label ? ` / 负责人：${selectedRequest.handled_by_label}` : ""}
                    </p>
                  ) : null}
                </div>
                {selectedRequest ? (
                  <div className="wbPillGroup">
                    <span className={statusPillClass(selectedRequest.status)}>
                      {STATUS_LABELS[selectedRequest.status]}
                    </span>
                    <span className="countBadge wbTabular">第 {selectedRequest.version} 版</span>
                  </div>
                ) : null}
              </div>

              {detailError ? (
                <div className="wbInlineAlert" role="alert">
                  <span>{detailError}</span>
                  <button
                    type="button"
                    className="wbGhostBtn"
                    onClick={() => void loadDetail(selectedId, { preservePreview: false })}
                  >
                    重试读取详情
                  </button>
                </div>
              ) : null}

              {selectedRequest && selected ? (
                <div className="detailContent wbFieldStack">
                  <div className="wbStepper" aria-label="合规处理四步进度">
                    {stepStates.map((step, idx) => (
                      <div
                        key={step.label}
                        className={`wbStep ${step.done ? "isDone" : step.current ? "isCurrent" : ""}`}
                      >
                        <span className="wbStepIndex">{step.done ? "✓" : idx + 1}</span>
                        <span>{step.label}</span>
                      </div>
                    ))}
                  </div>

                  <div className="wbSoftBand">
                    <div className="wbListRowMeta">
                      <span>
                        申请人：<strong className="wbMono">{displayParticipantCode(selectedRequest)}</strong>
                      </span>
                      <span>最近更新：{formatFullTime(selectedRequest.updated_at)}</span>
                    </div>
                    <p className="wbContextExcerpt">
                      <strong>参与者说明：</strong>
                      {selectedRequest.reason || "参与者未填写补充说明（或完成后已按最小保留原则清除）。"}
                    </p>
                  </div>

                  <fieldset className="privacyScopeFieldset" disabled={!canStart || saving} style={{ margin: 0 }}>
                    <div className="wbListRowTop" style={{ marginBottom: "6px" }}>
                      <legend style={{ margin: 0 }}>
                        本次核对范围（{activeScopes.length} / {availableScopes.length} 项）
                      </legend>
                      {canStart ? (
                        <div className="wbToolbarGroup">
                          <button
                            type="button"
                            className="rdStatusActionBtn"
                            disabled={saving}
                            onClick={() =>
                              setPendingScopesById((current) => ({
                                ...current,
                                [selectedRequest.id]: [...availableScopes],
                              }))
                            }
                          >
                            全选 {availableScopes.length} 项
                          </button>
                          <button
                            type="button"
                            className="rdStatusActionBtn"
                            disabled={saving || activeScopes.length === 0}
                            onClick={() =>
                              setPendingScopesById((current) => ({
                                ...current,
                                [selectedRequest.id]: [],
                              }))
                            }
                          >
                            清空
                          </button>
                        </div>
                      ) : null}
                    </div>
                    <p className="wbReviewNotice" style={{ marginBottom: "8px" }}>
                      {canStart
                        ? "勾选需要纳入影响预览与受控执行的数据模块；领取后将锁定本轮核对范围。"
                        : isTerminal
                          ? "终态申请核对范围已归档锁定，仅作合规留痕查阅。"
                          : "当前轮次核对范围已锁定；如需变更范围，请由负责人或管理员退回待处理后重新领取。"}
                    </p>
                    <div className="privacyScopeGrid">
                      {availableScopes.map((scope) => (
                        <label className={activeScopes.includes(scope) ? "selected" : ""} key={scope}>
                          <input
                            type="checkbox"
                            checked={activeScopes.includes(scope)}
                            onChange={() => toggleScope(scope)}
                          />
                          <span>{SCOPE_LABELS[scope]}</span>
                        </label>
                      ))}
                    </div>
                  </fieldset>

                  {isTerminal ? (
                    <div className="wbSoftBand wbSupervisionArchiveSummary" aria-label="终态只读归档区">
                      <strong className="wbDetailBlockTitle">终态归档（只读）</strong>
                      <p className="wbReviewNotice">
                        当前申请已处于「{STATUS_LABELS[selectedRequest.status]}」终态，不可再修改范围或重复执行。
                        {selectedRequest.handled_at ? ` 完结时间：${formatFullTime(selectedRequest.handled_at)}。` : ""}
                      </p>
                      {selectedRequest.handled_note ? (
                        <p className="wbContextExcerpt">最终处理说明：{selectedRequest.handled_note}</p>
                      ) : null}
                      {selectedRequest.execution_proof_hash ? (
                        <div className="wbCodeCopyRow">
                          <span>
                            执行证明校验码：
                            <code className="wbMono" title={selectedRequest.execution_proof_hash}>
                              {selectedRequest.execution_proof_hash.length > 28
                                ? `${selectedRequest.execution_proof_hash.slice(0, 28)}…`
                                : selectedRequest.execution_proof_hash}
                            </code>
                          </span>
                          <button
                            type="button"
                            className="rdStatusActionBtn"
                            onClick={() => void copyText(selectedRequest.execution_proof_hash || "", "执行证明校验码")}
                          >
                            复制校验码
                          </button>
                        </div>
                      ) : null}
                    </div>
                  ) : selectedRequest.status === "processing" && !isHandlerOrAdmin ? (
                    <div className="wbSoftBand" aria-label="跨角色协同审批提示">
                      <strong className="wbDetailBlockTitle">跨角色协同审批视图</strong>
                      <p className="wbReviewNotice">
                        当前申请由其他负责人领取：你可在下方执行范围预览并登记第二人审批；退回、未执行与正式执行仅限当前负责人或管理员操作。
                      </p>
                    </div>
                  ) : (
                    <div className="wbFieldStack" aria-label="状态流转操作区">
                      <div className="wbFieldHeader">
                        <label htmlFor="privacy-note-input">处理说明（仅内存草稿，不落本地缓存）</label>
                        <span className="wbCharCount">
                          {activeNote.length} / {MAX_NOTE_LEN}
                        </span>
                      </div>
                      <textarea
                        id="privacy-note-input"
                        className="wbTextarea"
                        rows={3}
                        value={activeNote}
                        maxLength={MAX_NOTE_LEN}
                        onChange={(event) => {
                          const nextVal = event.target.value;
                          setNotesById((current) => ({ ...current, [selectedRequest.id]: nextVal }));
                        }}
                        placeholder="记录核查依据、需补充的材料或退回/未执行原因（不会向参与者暴露内部备注）。"
                        aria-label="填写隐私处理说明"
                      />

                      <div className="wbActionRowLeft">
                        {canStart ? (
                          <button
                            className="primaryButton"
                            type="button"
                            disabled={saving}
                            onClick={() => void handleTransition("start_processing")}
                          >
                            领取并开始核对
                          </button>
                        ) : null}
                        {canReturn ? (
                          <button
                            className="secondaryButton"
                            type="button"
                            disabled={saving}
                            onClick={() => void handleTransition("return_to_pending")}
                          >
                            退回待处理
                          </button>
                        ) : null}
                        {canReject ? (
                          <button
                            className="dangerButton"
                            type="button"
                            disabled={saving}
                            onClick={() => void handleTransition("reject")}
                          >
                            记录为未执行
                          </button>
                        ) : null}
                      </div>
                    </div>
                  )}

                  {selectedRequest.status === "processing" ? (
                    <DetailSection title="范围预览、双人审批与受控执行">
                      <div className="wbFieldStack">
                        <div className="wbListRowTop">
                          <p className="wbReviewNotice">
                            任意正式审核人员均可生成预览并登记本人审批；退回/重领后旧轮次审批自动失效。
                          </p>
                          <button
                            className="secondaryButton"
                            type="button"
                            disabled={previewBusy || saving}
                            onClick={() => void handleLoadPreview()}
                          >
                            {previewBusy ? "核算中..." : activePreview ? "重新核算范围" : "生成范围预览"}
                          </button>
                        </div>

                        {gate ? (
                          <div className="wbPillGroup" aria-label="服务端执行门禁概览">
                            <span
                              className={
                                currentRoundApprovalCount >= 2 && hasAdminApproval
                                  ? "wbPill wbPill--teal"
                                  : "wbPill wbPill--warn"
                              }
                            >
                              本轮审批 {currentRoundApprovalCount}/2（{hasAdminApproval ? "已含管理员" : "尚缺管理员"}）
                            </span>
                            <span className={hasDryRunForCurrentRound ? "wbPill wbPill--teal" : "wbPill wbPill--neutral"}>
                              {hasDryRunForCurrentRound ? "本轮已演练预演" : "本轮尚未演练"}
                            </span>
                            <span
                              className={
                                gate.policy_approved && gate.policy_approval_status === "approved"
                                  ? "wbPill wbPill--teal"
                                  : "wbPill wbPill--warn"
                              }
                            >
                              策略：{mapPolicyApprovalStatus(gate.policy_approval_status)}
                            </span>
                            <span className={gate.execution_enabled ? "wbPill wbPill--teal" : "wbPill wbPill--neutral"}>
                              {gate.execution_enabled ? "真实执行开关已开启" : "真实执行开关关闭"}
                            </span>
                          </div>
                        ) : null}

                        {activePreview ? (
                          <>
                            <div className="wbSoftBand">
                              <div className="wbListRowTop">
                                <span>
                                  第 {activePreview.request_version} 版预计涉及{" "}
                                  <strong className="wbTabular" style={{ fontSize: "20px" }}>
                                    {activePreview.total_affected}
                                  </strong>{" "}
                                  条记录
                                </span>
                                <div className="wbPillGroup">
                                  <span className="wbPill wbPill--neutral">策略 {activePreview.policy_version}</span>
                                  <span
                                    className={
                                      activePreview.policy_approval_status === "approved"
                                        ? "wbPill wbPill--teal"
                                        : "wbPill wbPill--warn"
                                    }
                                  >
                                    策略状态：{mapPolicyApprovalStatus(activePreview.policy_approval_status)}
                                  </span>
                                </div>
                              </div>
                              <div className="wbCodeCopyRow">
                                <span>
                                  本轮范围校验码：
                                  <code className="wbMono" title={activePreview.scope_hash}>
                                    {activePreview.scope_hash.length > 28
                                      ? `${activePreview.scope_hash.slice(0, 28)}…`
                                      : activePreview.scope_hash}
                                  </code>
                                </span>
                                <button
                                  type="button"
                                  className="rdStatusActionBtn"
                                  onClick={() => void copyText(activePreview.scope_hash, "本轮范围校验码")}
                                >
                                  复制校验码
                                </button>
                              </div>
                            </div>

                            <div className="privacyPreviewModules">
                              {activePreview.modules.map((module) => {
                                const nonZeroCats = module.tables
                                  .filter((t) => t.count > 0)
                                  .map((t) => `${mapTableCategory(t.table)} ${t.count} 条`);
                                return (
                                  <article key={module.scope}>
                                    <strong>{module.label}</strong>
                                    <span className="wbTabular">{module.count} 条</span>
                                    <small className="wbTabular">
                                      {nonZeroCats.length > 0
                                        ? nonZeroCats.join("，")
                                        : `涵盖 ${module.tables.length} 类数据，当前无命中记录`}
                                    </small>
                                  </article>
                                );
                              })}
                            </div>

                            {activePreview.retained_categories.length > 0 ? (
                              <div className="wbSoftBand">
                                <strong className="wbDetailBlockTitle">依规保留的最小记录类别</strong>
                                {activePreview.retained_categories.map((item) => (
                                  <p key={item.key} className="wbReviewNotice">
                                    {item.label}：{item.method}（{item.legal_basis}）
                                  </p>
                                ))}
                              </div>
                            ) : null}

                            <div className="wbActionRowLeft">
                              <button
                                className="secondaryButton"
                                type="button"
                                disabled={!canRunDryRun}
                                onClick={() => void handleRunExecution(true)}
                              >
                                演练预演（不改数据）
                              </button>
                              <button
                                className="wbTonalBtn"
                                type="button"
                                disabled={!canApproveCurrent}
                                onClick={() => void handleApproveExecution()}
                              >
                                {gate?.current_actor_approved
                                  ? `本人已审批（当前 ${currentRoundApprovalCount}/2）`
                                  : `登记本人审批（当前 ${currentRoundApprovalCount}/2）`}
                              </button>
                              <button
                                className="dangerButton"
                                type="button"
                                disabled={!canFormalExecute}
                                onClick={() => {
                                  setConfirmRequestCode("");
                                  setExecuteModalOpen(true);
                                }}
                              >
                                正式执行
                              </button>
                            </div>

                            {gate && gate.blocking_reasons.length > 0 ? (
                              <div className="wbPillGroup" aria-label="正式执行阻断原因">
                                <span className="wbCharCount">服务端门禁阻断条件：</span>
                                {gate.blocking_reasons.map((reason) => (
                                  <span className="wbPill wbPill--warn" key={reason}>
                                    {mapBlockingReason(reason)}
                                  </span>
                                ))}
                              </div>
                            ) : canFormalExecute ? (
                              <div className="wbPillGroup">
                                <span className="wbPill wbPill--teal">
                                  已满足服务端全部前置门禁，可点击「正式执行」进行二次确认
                                </span>
                              </div>
                            ) : null}
                          </>
                        ) : (
                          <div className="emptyState" style={{ minHeight: "72px", padding: "18px" }}>
                            点击右上角「生成范围预览」核算当前轮次（第 {selectedRequest.version} 版）受影响的数据明细与校验指纹。
                          </div>
                        )}
                      </div>
                    </DetailSection>
                  ) : null}

                  {selectedRequest.status === "completed" ? (
                    <DetailSection title="删除核验证书（在线库白名单逐表核验）">
                      {verificationState === "loading" ? (
                        <p className="wbMutedNote">正在读取删除核验证书...</p>
                      ) : verificationState === "forbidden" ? (
                        <div className="wbSoftBand">
                          <p className="wbReviewNotice">
                            逐表删除核验证书仅对本申请处理负责人与管理员开放查阅。
                          </p>
                        </div>
                      ) : verificationState === "not_found" ? (
                        <div className="wbSoftBand">
                          <p className="wbReviewNotice">该申请暂未检索到逐表核验证书记录。</p>
                        </div>
                      ) : verificationState === "error" ? (
                        <div className="wbInlineAlert" role="alert">
                          <span>{verificationError}</span>
                          <button
                            type="button"
                            className="wbGhostBtn"
                            onClick={() => void loadVerification(selectedRequest.id)}
                          >
                            重试读取证书
                          </button>
                        </div>
                      ) : verification && verification.request_id === selectedRequest.id ? (
                        <div className="wbFieldStack" aria-label="删除核验证书详情">
                          <div className="wbSoftBand">
                            <div className="wbListRowTop">
                              <span className={verification.status === "verified" ? "wbPill wbPill--teal" : "wbPill wbPill--danger"}>
                                {verification.status === "verified" ? "在线库白名单核验通过" : "核验未通过"}
                              </span>
                              <span className="wbCharCount wbTabular">
                                核验时间：{formatFullTime(verification.verified_at)}
                              </span>
                            </div>
                            <p className="wbReviewNotice">
                              备份状态：{mapBackupStatus(verification.verification.backup_erasure_status)}。本证书仅证明当前在线库白名单数据表的删除或匿名化核验结果，不代表离线备份或历史副本已完成物理擦除。
                            </p>
                          </div>

                          <div className="tableScroller">
                            <table className="wbMiniTable">
                              <thead>
                                <tr>
                                  <th>数据类别</th>
                                  <th>预览数</th>
                                  <th>已处理</th>
                                  <th>残余数</th>
                                  <th>核验结论</th>
                                </tr>
                              </thead>
                              <tbody>
                                {(verification.verification.checks || []).map((chk) => (
                                  <tr key={chk.table}>
                                    <td>{mapTableCategory(chk.table)}</td>
                                    <td className="wbTabular">{chk.expected_count}</td>
                                    <td className="wbTabular">{chk.deleted_count}</td>
                                    <td className="wbTabular">{chk.post_count}</td>
                                    <td>
                                      <span className={chk.passed ? "wbPill wbPill--teal" : "wbPill wbPill--danger"}>
                                        {chk.passed ? "通过" : "异常"}
                                      </span>
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        </div>
                      ) : null}
                    </DetailSection>
                  ) : null}

                  <DetailSection title={`双人审批记录（${selected.approvals.length}）`}>
                    {selected.approvals.length > 0 ? (
                      <div className="tableScroller">
                        <table className="wbMiniTable">
                          <thead>
                            <tr>
                              <th>审批人</th>
                              <th>轮次效力</th>
                              <th>结论</th>
                              <th>范围指纹</th>
                              <th>审批时间</th>
                            </tr>
                          </thead>
                          <tbody>
                            {selected.approvals.map((app, index) => {
                              const isCurrentRound = Boolean(currentScopeHash && app.scope_hash === currentScopeHash);
                              return (
                                <tr key={`${app.actor_id}-${app.created_at}-${index}`}>
                                  <td>{app.actor_label || displayActorRole(app.actor_role)}</td>
                                  <td>
                                    <span className={isCurrentRound ? "wbPill wbPill--teal" : "wbPill wbPill--neutral"}>
                                      {isCurrentRound ? "本轮有效" : "历史轮次"}
                                    </span>
                                  </td>
                                  <td>{APPROVAL_DECISION_LABELS[app.decision] || app.decision}</td>
                                  <td className="wbMono">{app.scope_hash.slice(0, 12)}</td>
                                  <td className="wbTabular">{formatFullTime(app.created_at)}</td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    ) : (
                      <p className="wbMutedNote">尚无审核人员登记双人审批意见。</p>
                    )}
                  </DetailSection>

                  <DetailSection title={`预演与正式执行记录（${selected.executions.length}）`}>
                    {selected.executions.length > 0 ? (
                      <div className="tableScroller">
                        <table className="wbMiniTable">
                          <thead>
                            <tr>
                              <th>模式</th>
                              <th>状态</th>
                              <th>证明校验码</th>
                              <th>完成时间</th>
                            </tr>
                          </thead>
                          <tbody>
                            {selected.executions.map((exec) => (
                              <tr key={exec.id}>
                                <td>
                                  <span
                                    className={
                                      exec.mode === "execute" ? "wbPill wbPill--danger" : "wbPill wbPill--neutral"
                                    }
                                  >
                                    {exec.mode === "execute" ? "正式执行" : "演练预演"}
                                  </span>
                                </td>
                                <td style={{ whiteSpace: "nowrap" }}>{EXECUTION_STATUS_LABELS[exec.status] || exec.status}</td>
                                <td>
                                  {exec.proof_hash ? (
                                    <span className="wbInlineContactRow" style={{ flexWrap: "nowrap", alignItems: "center" }}>
                                      <code className="wbMono" title={exec.proof_hash}>
                                        {exec.proof_hash.slice(0, 14)}…
                                      </code>
                                      <button
                                        type="button"
                                        className="rdStatusActionBtn"
                                        onClick={() => void copyText(exec.proof_hash || "", "证明校验码")}
                                      >
                                        复制
                                      </button>
                                    </span>
                                  ) : (
                                    "—"
                                  )}
                                </td>
                                <td className="wbTabular" style={{ whiteSpace: "nowrap" }}>
                                  {formatFullTime(exec.completed_at || exec.started_at)}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    ) : (
                      <p className="wbMutedNote">尚未运行范围演练预演或正式执行。</p>
                    )}
                  </DetailSection>

                  <DetailSection title={`状态流转轨迹（${timelineItems.length}）`}>
                    <WbAuditTimeline
                      items={timelineItems}
                      emptyText="当前还没有状态流转记录。"
                    />
                  </DetailSection>
                </div>
              ) : detailStatus === "loading" ? (
                <div className="emptyState">正在读取申请详情并记录查阅审计...</div>
              ) : (
                <div className="emptyState">从左侧选择一条隐私申请查看合规进度与受控执行详情。</div>
              )}
            </section>
          </div>
        </>
      )}

      {executeModalOpen && selectedRequest && activePreview ? (
        <div
          className="wbModalBackdrop"
          role="dialog"
          aria-modal="true"
          aria-label="确认正式执行隐私删除"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget && !saving) {
              setExecuteModalOpen(false);
              setConfirmRequestCode("");
            }
          }}
        >
          <div className="wbModalCard">
            <h3>确认正式执行不可逆数据删除</h3>
            <p>
              此操作将依据第 {activePreview.request_version} 版已锁定范围与保留策略正式删除或匿名化预计{" "}
              <strong className="wbTabular">{activePreview.total_affected}</strong> 条记录，执行完成后不可撤销。
            </p>
            <div className="wbCodeCopyRow">
              <span>
                范围校验码：<code className="wbMono">{activePreview.scope_hash.slice(0, 20)}…</code>
              </span>
              <span className="wbPill wbPill--teal">
                本轮审批 {currentRoundApprovalCount}/2（{hasAdminApproval ? "含管理员" : "未含管理员"}）
              </span>
            </div>
            <label className="tokenField" style={{ margin: 0 }}>
              <span>
                为防止误删，请输入本申请单号后 8 位 <code className="wbMono">{requestTail8}</code> 以确认执行
              </span>
              <input
                aria-label="输入申请单号后 8 位确认执行"
                value={confirmRequestCode}
                onChange={(event) => setConfirmRequestCode(event.target.value)}
                placeholder={`输入 ${requestTail8}`}
                autoFocus
              />
            </label>
            <div className="wbModalActions">
              <button
                type="button"
                className="secondaryButton"
                disabled={saving}
                onClick={() => {
                  setExecuteModalOpen(false);
                  setConfirmRequestCode("");
                }}
              >
                取消
              </button>
              <button
                type="button"
                className="dangerButton"
                disabled={
                  saving ||
                  !canFormalExecute ||
                  confirmRequestCode.trim() !== requestTail8
                }
                onClick={() => void handleRunExecution(false)}
              >
                {saving ? "执行中..." : "确认不可逆执行"}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </section>
  );
}
