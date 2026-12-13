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
import { formatSafeHomeError } from "../services/safehomeApi";
import { displayRisk, displayStatus } from "../utils/displayLabels";
import type {
  SupervisionDetailResponse,
  SupervisionEventItem,
  SupervisionStaffCounts,
  SupervisionStaffItem,
  SupervisionStatusGroup,
} from "../../../../shared/types/api";

type LoadStatus = "idle" | "loading" | "success" | "error";
type StatusGroupFilter = "" | SupervisionStatusGroup;

interface ToastState {
  tone: "ok" | "error" | "info";
  text: string;
}

interface ActiveRevealedContact {
  requestId: string;
  value: string;
}

const PAGE_SIZE = 20;
const MAX_REPLY_LENGTH = 5000;
const MAX_NOTE_LENGTH = 2000;
const ADMIN_REFRESH_EVENT = "safehome:admin-refresh";
const ADMIN_COUNTS_REFRESH_EVENT = "safehome:admin-counts-refresh";

const CLOSED_STATUSES = new Set(["resolved", "closed", "transferred"]);

const RESOLUTION_LABELS: Record<string, string> = {
  support_completed: "已完成补充支持",
  referred_offline: "已协助转介线下专业资源",
  referred_to_offline_support: "已转介线下专业支持",
  participant_no_response: "回访期满暂未收到进一步补充",
  duplicate_request: "重复提交已合并",
  user_withdrawn: "参与者已主动撤回",
};

const SUPERVISION_STATUS_LABELS: Record<string, string> = {
  pending: "待处理",
  acknowledged: "已接单",
  in_review: "核对中",
  replied: "已回复",
  resolved: "已结案",
  closed: "已结案",
  transferred: "已转介",
};

const EVENT_ACTION_LABELS: Record<string, string> = {
  created: "提交人工支持请求",
  acknowledged: "确认接单跟进",
  replied: "保存对参与者回复",
  resolved: "完成处置并结案",
  withdrawn: "参与者主动撤回留言",
};

const CLINICAL_REPLY_TEMPLATES: ReadonlyArray<{ label: string; text: string }> = [
  {
    label: "温和承接开场",
    text: "谢谢你愿意把这段感受写下来并联系我们。在高压或紧绷的瞬间，感觉撑不住或不知道怎么回应是很常见的。我们先一起把最耗神的一个环节放慢下来：",
  },
  {
    label: "补充确认近况",
    text: "我已看到你的补充说明，想先确认一下你和孩子目前身边的安全与支持情况是否稳定。如果方便，可以回复一下此刻最需要一起商量的一件小事。",
  },
  {
    label: "线下专业转介指引",
    text: "你提到的持续压力已经值得获得更直接、面对面的专业支持。我们建议尽快联系当地三甲医院精神心理科或正规心理咨询机构；如遇紧急危险，请立即拨打 12356 / 120 / 110 / 12338。",
  },
];

function formatDateTime(value?: string | null): string {
  if (!value) return "未记录";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString("zh-CN", {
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
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function displayText(value?: string | number | null): string {
  if (value === undefined || value === null || value === "") return "未填写";
  return String(value);
}

function displaySupervisionStatus(value?: string | null): string {
  if (!value) return "待处理";
  return SUPERVISION_STATUS_LABELS[value] || displayStatus(value);
}

function displayResolution(code?: string | null): string {
  if (!code) return "已结案";
  return RESOLUTION_LABELS[code] || code;
}

function participantLabel(item: SupervisionStaffItem): string {
  if (item.participant_nickname) return item.participant_nickname;
  if (item.anonymous_id) return item.anonymous_id;
  return item.user_id ? `参与者 ${item.user_id.slice(-6)}` : "匿名参与者";
}

function isWithdrawnRequest(item?: SupervisionStaffItem | null): boolean {
  return Boolean(item && item.status === "closed" && item.resolution_code === "user_withdrawn");
}

function resolvePriorityMeta(priority?: string | null) {
  if (priority === "urgent") {
    return {
      label: "紧急优先",
      dotClass: "wbDot wbDot--high",
      pillClass: "wbPill wbPill--danger",
      isHigh: true,
    };
  }
  if (priority === "high") {
    return {
      label: "高优先级",
      dotClass: "wbDot wbDot--medium",
      pillClass: "wbPill wbPill--warn",
      isHigh: true,
    };
  }
  return {
    label: "常规队列",
    dotClass: "wbDot wbDot--low",
    pillClass: "wbPill wbPill--neutral",
    isHigh: false,
  };
}

function resolveRiskPill(riskLevel?: string | null) {
  if (riskLevel === "high") {
    return { label: "文本高风险", pillClass: "wbPill wbPill--danger" };
  }
  if (riskLevel === "medium") {
    return { label: "文本需关注", pillClass: "wbPill wbPill--warn" };
  }
  return null;
}

function resolveFirstResponseSla(item: SupervisionStaffItem) {
  if (isWithdrawnRequest(item)) {
    return { label: "参与者已撤回", pillClass: "wbPill wbPill--neutral" };
  }
  if (CLOSED_STATUSES.has(item.status)) {
    return { label: "已归档", pillClass: "wbPill wbPill--neutral" };
  }
  if (item.status === "replied") {
    return { label: "已完成首次回复", pillClass: "wbPill wbPill--teal" };
  }
  if (item.status === "acknowledged" || item.status === "in_review") {
    return { label: "已接单跟进中", pillClass: "wbPill wbPill--teal" };
  }
  if (!item.due_at) {
    return { label: "非实时留言", pillClass: "wbPill wbPill--neutral" };
  }
  const due = new Date(item.due_at);
  if (Number.isNaN(due.getTime())) return null;
  const diffMin = Math.round((due.getTime() - Date.now()) / 60000);
  if (item.is_overdue || diffMin <= 0) {
    const overdueMin = Math.max(1, Math.abs(diffMin));
    const label =
      overdueMin >= 60
        ? `首响超时 ${Math.floor(overdueMin / 60)} 小时 ${overdueMin % 60} 分`
        : `首响超时 ${overdueMin} 分钟`;
    return { label, pillClass: "wbPill wbPill--danger" };
  }
  if (diffMin <= 240) {
    const label =
      diffMin >= 60 ? `首响剩余 ${Math.floor(diffMin / 60)} 小时 ${diffMin % 60} 分` : `首响剩余 ${diffMin} 分钟`;
    return { label, pillClass: "wbPill wbPill--warn" };
  }
  return { label: `首响目标 ${formatCompactTime(item.due_at)}`, pillClass: "wbPill wbPill--teal" };
}

function createAttemptKey(prefix: string, requestId: string): string {
  const randomPart =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID().slice(0, 12)
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  return `sup-${prefix}-${requestId.slice(-12)}-${randomPart}`.slice(0, 118);
}

function readInitialRequestIdFromUrl(): string {
  if (typeof window === "undefined") return "";
  try {
    const params = new URLSearchParams(window.location.search);
    const queryId = (params.get("id") || "").trim();
    if (queryId) return queryId;
    const match = window.location.pathname.match(/^\/supervision\/([^/]+)$/);
    return match ? decodeURIComponent(match[1]) : "";
  } catch {
    return "";
  }
}

function mapEventToTimelineItem(event: SupervisionEventItem): WbAuditTimelineItem {
  const actionLabel = EVENT_ACTION_LABELS[event.action] || event.action;
  const statusPart = event.from_status
    ? `${displaySupervisionStatus(event.from_status)} -> ${displaySupervisionStatus(event.to_status)}`
    : displaySupervisionStatus(event.to_status);
  const resolutionPart = event.resolution_code ? `，结论：${displayResolution(event.resolution_code)}` : "";
  const tone: WbAuditTimelineItem["tone"] =
    event.action === "resolved"
      ? "ok"
      : event.action === "withdrawn"
        ? "warn"
        : event.action === "replied" || event.action === "acknowledged"
          ? "ok"
          : "neutral";
  return {
    id: event.id,
    title: actionLabel,
    actor: event.actor_label,
    timestamp: formatCompactTime(event.created_at),
    meta: `状态流转：${statusPart}${resolutionPart}`,
    tone,
  };
}

export function SupervisionManagement() {
  const currentUser = getStoredAuthUser();
  const role = currentUser?.role || "";
  const canHandleSupervision = ["supervisor", "admin"].includes(role);
  const canOpenDiaryRoute = ["admin", "researcher"].includes(role);

  const [status, setStatus] = useState<LoadStatus>("loading");
  const [toast, setToast] = useState<ToastState | null>(null);
  const [requests, setRequests] = useState<SupervisionStaffItem[]>([]);
  const [totalMatched, setTotalMatched] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [page, setPage] = useState(1);
  const [overdueCount, setOverdueCount] = useState(0);
  const [counts, setCounts] = useState<SupervisionStaffCounts>({
    total: 0,
    pending: 0,
    claimed: 0,
    replied: 0,
    closed: 0,
    high_priority: 0,
  });

  const [statusGroup, setStatusGroup] = useState<StatusGroupFilter>("");
  const [priorityFilter, setPriorityFilter] = useState("");
  const [riskFilter, setRiskFilter] = useState("");
  const [overdueOnly, setOverdueOnly] = useState(false);
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [keywordInput, setKeywordInput] = useState("");
  const [debouncedKeyword, setDebouncedKeyword] = useState("");

  const [selectedId, setSelectedId] = useState<string>(() => readInitialRequestIdFromUrl());
  const [detailStatus, setDetailStatus] = useState<LoadStatus>("idle");
  const [detailError, setDetailError] = useState("");
  const [detail, setDetail] = useState<SupervisionDetailResponse | null>(null);

  const [replyDraftsById, setReplyDraftsById] = useState<Record<string, string>>({});
  const [noteDraftsById, setNoteDraftsById] = useState<Record<string, string>>({});
  const [resolutionCode, setResolutionCode] = useState("support_completed");
  const [confirmResolveOpen, setConfirmResolveOpen] = useState(false);
  const [revealedContact, setRevealedContact] = useState<ActiveRevealedContact | null>(null);
  const [actionBusy, setActionBusy] = useState(false);
  const [noteBusy, setNoteBusy] = useState(false);
  const [conflictRefreshHint, setConflictRefreshHint] = useState(false);

  const searchInputRef = useRef<HTMLInputElement>(null);
  const listReqSeqRef = useRef(0);
  const detailReqSeqRef = useRef(0);
  const noteAttemptKeyRef = useRef("");

  const dateRangeInvalid = Boolean(dateFrom && dateTo && dateFrom > dateTo);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedKeyword(keywordInput.trim());
    }, 260);
    return () => window.clearTimeout(timer);
  }, [keywordInput]);

  useEffect(() => {
    return () => {
      setRevealedContact(null);
    };
  }, []);

  const loadList = useCallback(
    async (targetPage = page, preferredId = "", preserveToast = false) => {
      if (!canHandleSupervision) {
        setStatus("success");
        return;
      }
      if (dateFrom && dateTo && dateFrom > dateTo) {
        return;
      }
      const seq = ++listReqSeqRef.current;
      setStatus("loading");
      if (!preserveToast) {
        setToast(null);
      }
      try {
        const result = await governanceApi.listSupervisionRequests({
          status_group: statusGroup || undefined,
          priority: priorityFilter || undefined,
          risk_level: riskFilter || undefined,
          overdue: overdueOnly ? true : undefined,
          q: debouncedKeyword || undefined,
          date_from: dateFrom || undefined,
          date_to: dateTo || undefined,
          page: targetPage,
          page_size: PAGE_SIZE,
        });
        if (seq !== listReqSeqRef.current) return;
        const items = result.items || [];
        setRequests(items);
        setTotalMatched(Number(result.total ?? items.length));
        setHasMore(Boolean(result.has_more));
        setOverdueCount(Number(result.overdue_count ?? 0));
        if (result.counts) {
          setCounts({
            total: Number(result.counts.total ?? 0),
            pending: Number(result.counts.pending ?? 0),
            claimed: Number(result.counts.claimed ?? 0),
            replied: Number(result.counts.replied ?? 0),
            closed: Number(result.counts.closed ?? 0),
            high_priority: Number(result.counts.high_priority ?? 0),
          });
        }
        setSelectedId((prev) => {
          if (preferredId && items.some((item) => item.id === preferredId)) return preferredId;
          if (prev && items.some((item) => item.id === prev)) return prev;
          return items[0]?.id || "";
        });
        setStatus("success");
      } catch (error) {
        if (seq !== listReqSeqRef.current) return;
        setStatus("error");
        setToast({
          tone: "error",
          text: formatSafeHomeError(error, "督导请求读取失败，请确认正式督导或管理员权限。"),
        });
      }
    },
    [canHandleSupervision, dateFrom, dateTo, debouncedKeyword, overdueOnly, page, priorityFilter, riskFilter, statusGroup],
  );

  const loadDetail = useCallback(
    async (requestId: string) => {
      if (!canHandleSupervision || !requestId) {
        setDetail(null);
        setDetailStatus("idle");
        setDetailError("");
        return;
      }
      const seq = ++detailReqSeqRef.current;
      setDetailStatus("loading");
      setDetailError("");
      try {
        const data = await governanceApi.getSupervisionDetail(requestId);
        if (seq !== detailReqSeqRef.current) return;
        setDetail(data);
        setDetailStatus("success");
      } catch (error) {
        if (seq !== detailReqSeqRef.current) return;
        setDetail(null);
        setDetailStatus("error");
        setDetailError(formatSafeHomeError(error, "督导详情读取失败，请刷新重试。"));
      }
    },
    [canHandleSupervision],
  );

  useEffect(() => {
    void loadList(page);
  }, [loadList, page]);

  useEffect(() => {
    setRevealedContact(null);
    setConfirmResolveOpen(false);
    setResolutionCode("support_completed");
    setConflictRefreshHint(false);
    noteAttemptKeyRef.current = "";
    if (selectedId) {
      void loadDetail(selectedId);
    } else {
      setDetail(null);
      setDetailStatus("idle");
      setDetailError("");
    }
  }, [selectedId, loadDetail]);

  useEffect(() => {
    if (!canHandleSupervision) return;
    const handleAdminRefresh = () => {
      void loadList(page, selectedId, true);
      if (selectedId) {
        void loadDetail(selectedId);
      }
    };
    window.addEventListener(ADMIN_REFRESH_EVENT, handleAdminRefresh);
    return () => window.removeEventListener(ADMIN_REFRESH_EVENT, handleAdminRefresh);
  }, [canHandleSupervision, loadDetail, loadList, page, selectedId]);

  const selectedListItem = useMemo(
    () => requests.find((item) => item.id === selectedId) ?? null,
    [requests, selectedId],
  );

  const activeRequest = detail?.request ?? selectedListItem;
  const activeId = activeRequest?.id || "";

  const savedServerReply = activeRequest?.supervisor_reply || "";
  const currentReplyDraft = activeId
    ? Object.prototype.hasOwnProperty.call(replyDraftsById, activeId)
      ? replyDraftsById[activeId]
      : savedServerReply
    : "";
  const currentNoteDraft = activeId ? noteDraftsById[activeId] || "" : "";

  const isReplyDirty = Boolean(activeId && currentReplyDraft.trim() !== savedServerReply.trim());
  const isNoteDirty = Boolean(activeId && currentNoteDraft.trim().length > 0);
  const hasActiveDraftDirty = isReplyDirty || isNoteDirty;

  const isClosed = activeRequest ? CLOSED_STATUSES.has(activeRequest.status) : false;
  const isWithdrawn = isWithdrawnRequest(activeRequest);
  const canAct = detail ? detail.can_act : Boolean(activeRequest && !isClosed);
  const activeRevealedValue =
    revealedContact && activeId && revealedContact.requestId === activeId ? revealedContact.value : "";

  const moveSelection = useCallback(
    (step: number) => {
      if (!requests.length) return;
      const currentIdx = requests.findIndex((item) => item.id === selectedId);
      const nextIdx =
        currentIdx < 0
          ? 0
          : Math.max(0, Math.min(requests.length - 1, currentIdx + step));
      const target = requests[nextIdx];
      if (target && target.id !== selectedId) {
        setSelectedId(target.id);
      }
    },
    [requests, selectedId],
  );

  useWorkbenchShortcuts({
    enabled: canHandleSupervision,
    onNext: hasActiveDraftDirty ? undefined : () => moveSelection(1),
    onPrev: hasActiveDraftDirty ? undefined : () => moveSelection(-1),
    onFocusSearch: () => searchInputRef.current?.focus(),
    onEscape: () => {
      if (confirmResolveOpen) {
        setConfirmResolveOpen(false);
      } else if (revealedContact) {
        setRevealedContact(null);
      }
    },
  });

  function updateReplyDraft(nextText: string) {
    if (!activeId) return;
    setReplyDraftsById((prev) => ({
      ...prev,
      [activeId]: nextText.slice(0, MAX_REPLY_LENGTH),
    }));
  }

  function updateNoteDraft(nextText: string) {
    if (!activeId) return;
    noteAttemptKeyRef.current = "";
    setNoteDraftsById((prev) => ({
      ...prev,
      [activeId]: nextText.slice(0, MAX_NOTE_LENGTH),
    }));
  }

  function appendReplyTemplate(templateText: string) {
    if (!activeId) return;
    const base = currentReplyDraft.trim();
    const merged = base ? `${base}\n\n${templateText}` : templateText;
    updateReplyDraft(merged);
  }

  async function handleRevealContact(requestId: string) {
    setActionBusy(true);
    setRevealedContact(null);
    try {
      const data = await governanceApi.getSupervisionForReviewer(requestId);
      setRevealedContact({
        requestId,
        value: data.contact || data.contact_masked || "未留联系方式",
      });
      setToast({
        tone: "info",
        text: "已按正式权限查阅完整联系方式，该次查阅已记入审计日志；切换工单后将自动清除显示。",
      });
    } catch (error) {
      setRevealedContact(null);
      setToast({
        tone: "error",
        text: formatSafeHomeError(error, "完整联系方式查阅失败。"),
      });
    } finally {
      setActionBusy(false);
    }
  }

  async function handleCopyContact(contact: string) {
    try {
      await navigator.clipboard.writeText(contact);
      setToast({ tone: "ok", text: "已复制联系方式到剪贴板。" });
    } catch {
      setToast({ tone: "error", text: "当前浏览器未允许自动复制，请手动选中号码复制。" });
    }
  }

  function detectStateConflict(error: unknown): boolean {
    if (error && typeof error === "object" && "code" in error) {
      const code = String((error as { code?: unknown }).code || "");
      return code === "state_conflict" || code === "invalid_status_transition";
    }
    return false;
  }

  async function handleAcknowledge(item: SupervisionStaffItem) {
    setActionBusy(true);
    setConflictRefreshHint(false);
    try {
      await governanceApi.acknowledgeSupervisionRequest(item.id, {
        expected_status: item.status,
        idempotency_key: createAttemptKey("ack", item.id),
      });
      setToast({ tone: "ok", text: "已确认接单，相关待处理工单状态已同步更新。" });
      await Promise.all([loadDetail(item.id), loadList(page, item.id, true)]);
      window.dispatchEvent(new CustomEvent(ADMIN_COUNTS_REFRESH_EVENT));
    } catch (error) {
      if (detectStateConflict(error)) {
        setConflictRefreshHint(true);
      }
      setToast({
        tone: "error",
        text: formatSafeHomeError(error, "接单失败，请刷新当前状态后重试。"),
      });
    } finally {
      setActionBusy(false);
    }
  }

  async function handleReply(item: SupervisionStaffItem) {
    const trimmed = currentReplyDraft.trim();
    if (!trimmed) {
      setToast({ tone: "error", text: "请先输入要保存给参与者的人工支持回复。" });
      return;
    }
    setActionBusy(true);
    setConflictRefreshHint(false);
    try {
      await governanceApi.replySupervisionRequest(item.id, trimmed, {
        expected_status: item.status,
        expected_replied_at: item.replied_at || "",
        idempotency_key: createAttemptKey("reply", item.id),
      });
      setReplyDraftsById((prev) => {
        const next = { ...prev };
        delete next[item.id];
        return next;
      });
      setToast({
        tone: "ok",
        text: "回复已保存至记录并生成站内提醒（不代表外部短信或电话送达）。",
      });
      await Promise.all([loadDetail(item.id), loadList(page, item.id, true)]);
      window.dispatchEvent(new CustomEvent(ADMIN_COUNTS_REFRESH_EVENT));
    } catch (error) {
      if (detectStateConflict(error)) {
        setConflictRefreshHint(true);
      }
      setToast({
        tone: "error",
        text: formatSafeHomeError(error, "保存回复失败，草稿已保留，请核对最新状态后重试。"),
      });
    } finally {
      setActionBusy(false);
    }
  }

  async function handleResolve(item: SupervisionStaffItem) {
    setActionBusy(true);
    setConfirmResolveOpen(false);
    setConflictRefreshHint(false);
    try {
      await governanceApi.resolveSupervisionRequest(item.id, resolutionCode, {
        expected_status: item.status,
        expected_replied_at: item.replied_at || "",
        idempotency_key: createAttemptKey("resolve", item.id),
      });
      setToast({
        tone: "ok",
        text: `该督导请求已标记结案（${displayResolution(resolutionCode)}）。`,
      });
      await Promise.all([loadDetail(item.id), loadList(page, item.id, true)]);
      window.dispatchEvent(new CustomEvent(ADMIN_COUNTS_REFRESH_EVENT));
    } catch (error) {
      if (detectStateConflict(error)) {
        setConflictRefreshHint(true);
      }
      setToast({
        tone: "error",
        text: formatSafeHomeError(error, "结案操作失败，请刷新最新状态后重试。"),
      });
    } finally {
      setActionBusy(false);
    }
  }

  async function handleAddInternalNote(item: SupervisionStaffItem) {
    const trimmed = currentNoteDraft.trim();
    if (!trimmed) {
      setToast({ tone: "error", text: "请先输入内部协作备注内容。" });
      return;
    }
    if (!noteAttemptKeyRef.current) {
      noteAttemptKeyRef.current = createAttemptKey("note", item.id);
    }
    setNoteBusy(true);
    try {
      const res = await governanceApi.addSupervisionInternalNote(item.id, {
        note: trimmed,
        idempotency_key: noteAttemptKeyRef.current,
      });
      noteAttemptKeyRef.current = "";
      setNoteDraftsById((prev) => {
        const next = { ...prev };
        delete next[item.id];
        return next;
      });
      setToast({
        tone: "ok",
        text: res.already_processed
          ? "该内部备注已记录，未重复写入。"
          : "已保存督导内部协作备注（仅工作人员可见，不会发给参与者）。",
      });
      await loadDetail(item.id);
    } catch (error) {
      setToast({
        tone: "error",
        text: formatSafeHomeError(error, "内部备注保存失败，请稍后重试。"),
      });
    } finally {
      setNoteBusy(false);
    }
  }

  const statusTabOptions = useMemo<WbSegmentedOption<StatusGroupFilter>[]>(
    () => [
      { value: "", label: "全部", count: counts.total },
      { value: "pending", label: "待处理", count: counts.pending, tone: "warn" },
      { value: "claimed", label: "已接单", count: counts.claimed, tone: "neutral" },
      { value: "replied", label: "已回复", count: counts.replied, tone: "ok" },
      { value: "closed", label: "已结案", count: counts.closed, tone: "neutral" },
    ],
    [counts],
  );

  const hasActiveFilters = Boolean(
    statusGroup || priorityFilter || riskFilter || overdueOnly || dateFrom || dateTo || keywordInput.trim(),
  );

  function resetFilters() {
    setStatusGroup("");
    setPriorityFilter("");
    setRiskFilter("");
    setOverdueOnly(false);
    setDateFrom("");
    setDateTo("");
    setKeywordInput("");
    setDebouncedKeyword("");
    setPage(1);
  }

  const timelineItems = useMemo<WbAuditTimelineItem[]>(() => {
    if (!detail?.events?.length) return [];
    return [...detail.events].reverse().map(mapEventToTimelineItem);
  }, [detail?.events]);

  const activePriority = activeRequest ? resolvePriorityMeta(activeRequest.priority) : null;
  const activeRiskPill = activeRequest ? resolveRiskPill(activeRequest.risk_level) : null;
  const activeSla = activeRequest ? resolveFirstResponseSla(activeRequest) : null;

  return (
    <section className="dashboardShell recordWorkspacePage" aria-label="人工督导工作台">
      <PageHeader className="dashboardHeader">
        <div>
          <h1>督导工作台</h1>
          <p className="summary">
            按优先级与首次响应目标分诊参与者人工支持留言，分离明文联系方式查阅、对参与者回复与内部协作备注。
          </p>
        </div>
        <div className="dashboardActions">
          <a className="secondaryButton" href="/dashboard">
            返回总览
          </a>
          {canHandleSupervision ? (
            <button
              className="primaryButton"
              type="button"
              onClick={() => {
                void loadList(page, selectedId, true);
                if (selectedId) void loadDetail(selectedId);
              }}
              disabled={status === "loading"}
            >
              {status === "loading" ? "同步中..." : "刷新队列"}
            </button>
          ) : null}
        </div>
      </PageHeader>

      {!canHandleSupervision ? (
        <section className="guidanceBox">
          <h2>当前账号权限说明</h2>
          <p>
            人工督导工作台涉及参与者联系信息与跟进回复，仅对正式督导与管理员账号开放。如需处理，请切换督导或管理员账号登录。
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
              <div className="wbToolbarGroup">
                {conflictRefreshHint && activeId ? (
                  <button
                    type="button"
                    className="wbGhostBtn"
                    onClick={() => {
                      setConflictRefreshHint(false);
                      void Promise.all([loadDetail(activeId), loadList(page, activeId, true)]);
                    }}
                  >
                    同步最新状态
                  </button>
                ) : null}
                <button
                  type="button"
                  className="wbToastDismiss"
                  aria-label="关闭提示"
                  onClick={() => setToast(null)}
                >
                  ×
                </button>
              </div>
            </div>
          ) : null}

          <div className="wbKpiStrip wbKpiStrip--4" aria-label="督导队列概况">
            <WbKpiCard
              label="全部请求"
              value={counts.total}
              meta={`已回复 ${counts.replied} 条，已结案 ${counts.closed} 条`}
              active={!hasActiveFilters}
              onClick={resetFilters}
            />
            <WbKpiCard
              label="待处理"
              value={counts.pending}
              tone={counts.pending > 0 ? "warn" : "teal"}
              badge={`已接单 ${counts.claimed}`}
              meta="尚未完成首次人工回复的待跟进请求"
              active={statusGroup === "pending" && !overdueOnly}
              onClick={() => {
                setOverdueOnly(false);
                setStatusGroup((prev) => (prev === "pending" ? "" : "pending"));
                setPage(1);
              }}
            />
            <WbKpiCard
              label="首次响应超时"
              value={overdueCount}
              tone={overdueCount > 0 ? "danger" : "teal"}
              badge={overdueCount > 0 ? "优先跟进" : "全部按期"}
              meta="仅统计已配置内部目标时效的待处理请求"
              active={overdueOnly}
              onClick={() => {
                setOverdueOnly((prev) => !prev);
                setPage(1);
              }}
            />
            <WbKpiCard
              label="高优先级"
              value={counts.high_priority}
              tone={counts.high_priority > 0 ? "danger" : "muted"}
              badge={counts.high_priority > 0 ? "紧急与高优先" : "平稳"}
              meta="按紧急与高优先级独立统计，不与文本风险混算"
            />
          </div>

          <div className="wbToolbar" aria-label="督导服务端筛选工具栏">
            <WbSegmentedTabs
              ariaLabel="按处理状态分组筛选"
              layoutId="supervision-status-tabs"
              options={statusTabOptions}
              value={statusGroup}
              onChange={(next) => {
                setStatusGroup(next);
                setPage(1);
              }}
            />

            <div className="wbToolbarGroup">
              <select
                className="wbSelect"
                aria-label="按队列优先级筛选"
                value={priorityFilter}
                onChange={(event) => {
                  setPriorityFilter(event.target.value);
                  setPage(1);
                }}
              >
                <option value="">全部优先级</option>
                <option value="urgent">紧急优先</option>
                <option value="high">高优先级</option>
                <option value="normal">常规队列</option>
              </select>

              <select
                className="wbSelect"
                aria-label="按文本风险等级筛选"
                value={riskFilter}
                onChange={(event) => {
                  setRiskFilter(event.target.value);
                  setPage(1);
                }}
              >
                <option value="">全部文本风险</option>
                <option value="high">文本高风险</option>
                <option value="medium">文本需关注</option>
                <option value="low">常规风险</option>
              </select>

              <button
                type="button"
                className={`wbToggleChip${overdueOnly ? " isActive" : ""}`}
                aria-pressed={overdueOnly}
                onClick={() => {
                  setOverdueOnly((prev) => !prev);
                  setPage(1);
                }}
              >
                <span className="wbDot wbDot--high" aria-hidden="true" />
                <span>仅看首响超时</span>
                <span className="wbSegmentedCount wbTabular">{overdueCount}</span>
              </button>
            </div>

            <div className="wbToolbarGroup" aria-label="按提交日期与关键词筛选">
              <input
                type="date"
                className="wbDateInput"
                aria-label="提交开始日期"
                value={dateFrom}
                onChange={(event) => {
                  setDateFrom(event.target.value);
                  setPage(1);
                }}
              />
              <span className="wbMutedInline">至</span>
              <input
                type="date"
                className="wbDateInput"
                aria-label="提交结束日期"
                value={dateTo}
                onChange={(event) => {
                  setDateTo(event.target.value);
                  setPage(1);
                }}
              />

              <div className="wbSearchBox wbRecordSearch">
                <input
                  ref={searchInputRef}
                  value={keywordInput}
                  onChange={(event) => {
                    setKeywordInput(event.target.value);
                    setPage(1);
                  }}
                  placeholder="搜索昵称、anon 编号、留言或来源（按 / 聚焦）"
                  aria-label="搜索督导请求"
                />
                {keywordInput ? (
                  <button
                    type="button"
                    className="wbSearchClear"
                    aria-label="清空搜索"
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
                <button type="button" className="wbGhostBtn" onClick={resetFilters}>
                  重置筛选
                </button>
              ) : null}
            </div>
          </div>

          {dateRangeInvalid ? (
            <div className="wbToast wbToast--error" role="alert">
              <span>开始日期不能晚于结束日期，请调整日期范围。</span>
            </div>
          ) : null}

          <div className="wbSplitLayout">
            <section className="wbPane" aria-label="督导请求列表">
              <div className="wbPaneHeader">
                <h2>支持队列</h2>
                <span className="countBadge wbTabular">{totalMatched} 条</span>
              </div>
              <p className="wbPaneHint">
                {hasActiveDraftDirty
                  ? "当前工单有未保存草稿，已暂锁 J / K 快捷键防误切"
                  : "按状态、优先级与首次响应目标排序（快捷键 J / K 切行，/ 搜索）"}
              </p>

              {requests.length === 0 ? (
                <div className="emptyState">
                  {status === "loading"
                    ? "正在读取督导请求..."
                    : "当前筛选条件下没有匹配的人工支持请求。"}
                </div>
              ) : (
                <div className="wbListScroll" role="listbox" aria-label="督导请求条目">
                  {requests.map((item) => {
                    const pMeta = resolvePriorityMeta(item.priority);
                    const rPill = resolveRiskPill(item.risk_level);
                    const sla = resolveFirstResponseSla(item);
                    const isSelected = activeId === item.id;
                    const hasRowDraft = Boolean(
                      (Object.prototype.hasOwnProperty.call(replyDraftsById, item.id) &&
                        replyDraftsById[item.id].trim() !== (item.supervisor_reply || "").trim()) ||
                        (noteDraftsById[item.id] && noteDraftsById[item.id].trim().length > 0),
                    );
                    return (
                      <button
                        key={item.id}
                        type="button"
                        role="option"
                        aria-selected={isSelected}
                        className={`workItemRow wbQueueRow${isSelected ? " isActive" : ""}`}
                        onClick={() => setSelectedId(item.id)}
                      >
                        <div className="wbListRowTop">
                          <span className="wbListRowTitle">
                            <span className={pMeta.dotClass} aria-hidden="true" />
                            <span>{displaySupervisionStatus(item.status)}</span>
                            {hasRowDraft ? <span className="wbPill wbPill--warn">有草稿</span> : null}
                          </span>
                          <div className="wbPillGroup">
                            {pMeta.isHigh ? <span className={pMeta.pillClass}>{pMeta.label}</span> : null}
                            {rPill ? <span className={rPill.pillClass}>{rPill.label}</span> : null}
                            {sla ? <span className={sla.pillClass}>{sla.label}</span> : null}
                          </div>
                        </div>
                        <p className="wbListRowExcerpt">{item.message || "未填写说明"}</p>
                        <div className="wbListRowMeta">
                          <span>
                            {participantLabel(item)}
                            {item.anonymous_id && item.participant_nickname ? ` / ${item.anonymous_id}` : ""}
                          </span>
                          <span className="wbTabular">{formatCompactTime(item.created_at)}</span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}

              <WbPaginationBar
                page={page}
                pageSize={PAGE_SIZE}
                total={totalMatched}
                hasMore={hasMore}
                busy={status === "loading"}
                summaryLabel="服务端分页"
                onPageChange={(nextPage) => setPage(nextPage)}
              />
            </section>

            <section className="wbPane wbPaneSticky" aria-label="督导请求详情与处置">
              <div className="wbPaneHeader">
                <div>
                  <h2>请求详情与处置</h2>
                  {activeRequest ? (
                    <p className="wbPaneSubtitle wbMono">
                      {activeRequest.id} / {activeRequest.anonymous_id || "匿名参与者"}
                    </p>
                  ) : null}
                </div>
                {activeRequest ? (
                  <div className="wbPillGroup">
                    {activePriority ? (
                      <span className={activePriority.pillClass}>
                        <span className={activePriority.dotClass} aria-hidden="true" />
                        {activePriority.label}
                      </span>
                    ) : null}
                    {activeRiskPill ? (
                      <span className={activeRiskPill.pillClass}>{activeRiskPill.label}</span>
                    ) : null}
                    {activeSla ? <span className={activeSla.pillClass}>{activeSla.label}</span> : null}
                    <span className="countBadge">{displaySupervisionStatus(activeRequest.status)}</span>
                  </div>
                ) : null}
              </div>

              {detailError ? (
                <div className="wbToast wbToast--error" role="alert">
                  <span>{detailError}</span>
                  {selectedId ? (
                    <button
                      type="button"
                      className="wbGhostBtn"
                      onClick={() => void loadDetail(selectedId)}
                    >
                      重试加载
                    </button>
                  ) : null}
                </div>
              ) : null}

              {activeRequest ? (
                <div className="detailContent">
                  {activeRequest.sla_notice ? (
                    <div className="wbReadonlyNotice" role="note">
                      <strong>服务边界提醒：</strong>
                      {activeRequest.sla_notice}
                    </div>
                  ) : null}

                  <DetailSection title="请求内容与联系信息">
                    <div className="detailRow">
                      <span className="detailLabel">参与者</span>
                      <span className="detailValue">
                        {participantLabel(activeRequest)}
                        {activeRequest.anonymous_id ? (
                          <span className="wbMono muted" style={{ marginLeft: "8px", fontSize: "12.5px" }}>
                            {activeRequest.anonymous_id}
                          </span>
                        ) : null}
                      </span>
                    </div>
                    <DetailRow
                      label="关联来源"
                      value={
                        activeRequest.source_id
                          ? activeRequest.source_title || "已关联记录"
                          : activeRequest.source_title || "直接提交"
                      }
                    />
                    <DetailRow label="提交说明" value={activeRequest.message} />
                    <DetailRow label="队列优先级" value={activePriority?.label || "常规队列"} />
                    <DetailRow label="文本风险等级" value={displayRisk(activeRequest.risk_level)} />
                    <DetailRow label="风险提示备注" value={activeRequest.risk_hint} />
                    <div className="detailRow">
                      <span className="detailLabel">联系方式</span>
                      <span className="detailValue wbInlineContactRow">
                        <span className="wbMono">
                          {activeRevealedValue || activeRequest.contact_masked || "未留联系方式"}
                        </span>
                        {detail?.can_reveal_contact && !activeRevealedValue ? (
                          <button
                            type="button"
                            className="rdStatusActionBtn"
                            disabled={actionBusy || detailStatus === "loading"}
                            onClick={() => void handleRevealContact(activeRequest.id)}
                          >
                            查阅完整号码（记入审计）
                          </button>
                        ) : null}
                        {activeRevealedValue && activeRevealedValue !== "未留联系方式" ? (
                          <>
                            <button
                              type="button"
                              className="rdStatusActionBtn"
                              onClick={() => void handleCopyContact(activeRevealedValue)}
                            >
                              复制号码
                            </button>
                            <button
                              type="button"
                              className="wbGhostBtn"
                              onClick={() => setRevealedContact(null)}
                            >
                              隐藏明文
                            </button>
                          </>
                        ) : null}
                        {isWithdrawn && activeRequest.has_contact ? (
                          <span className="wbMutedNote">参与者已主动撤回，不再开放明文查阅</span>
                        ) : null}
                      </span>
                    </div>
                  </DetailSection>

                  {activeRequest.source_id || detail?.source_context ? (
                    <DetailSection title="关联来源上下文（实时授权脱敏）">
                      {detailStatus === "loading" && !detail ? (
                        <p className="wbMutedNote">正在核验关联记录授权并加载脱敏摘要...</p>
                      ) : detail?.source_context_available && detail.source_context ? (
                        <div className="wbSupervisionContextCard">
                          <div className="wbFeedbackReviewHead">
                            <strong>
                              {detail.source_context.source_type === "diary" ? "关联情绪日记" : "关联支持性测评"}
                              {detail.source_context.scene ? ` / ${detail.source_context.scene}` : ""}
                              {detail.source_context.worksheet_title
                                ? ` / ${detail.source_context.worksheet_title}`
                                : ""}
                            </strong>
                            <span className="wbMutedNote wbTabular">
                              {formatCompactTime(detail.source_context.created_at)}
                            </span>
                          </div>
                          {detail.source_context.excerpt ||
                          detail.source_context.result_summary ||
                          detail.source_context.summary ? (
                            <p className="wbContextExcerpt">
                              {detail.source_context.excerpt ||
                                detail.source_context.result_summary ||
                                detail.source_context.summary}
                            </p>
                          ) : null}
                          <div className="wbToolbarGroup">
                            {detail.source_context.risk_level ? (
                              <span className="wbPill wbPill--neutral">
                                来源风险：{displayRisk(detail.source_context.risk_level)}
                              </span>
                            ) : null}
                            {detail.source_context.source_type === "diary" &&
                            detail.source_context.can_open_link &&
                            canOpenDiaryRoute ? (
                              <a
                                className="textLink"
                                href={`/diaries?id=${encodeURIComponent(detail.source_context.source_id)}`}
                              >
                                在情绪记录页查看完整上下文
                              </a>
                            ) : detail.source_context.source_type === "diary" ? (
                              <span className="wbMutedNote">督导角色仅在页内查阅脱敏摘要，不跳转日记全量列表</span>
                            ) : null}
                          </div>
                        </div>
                      ) : (
                        <div className="wbReadonlyNotice">
                          {detail?.source_context_notice ||
                            (activeRequest.source_title
                              ? `关联标题：${activeRequest.source_title}（暂无查看完整来源权限或原记录已删除，不影响当前督导回复）。`
                              : "暂无可查看的关联来源上下文，不影响当前督导回复。")}
                        </div>
                      )}
                    </DetailSection>
                  ) : null}

                  <DetailSection title="处理进度与首次响应时效">
                    <DetailRow label="提交时间" value={formatDateTime(activeRequest.created_at)} tabular />
                    <DetailRow
                      label="首次响应目标"
                      value={
                        activeRequest.due_at
                          ? formatDateTime(activeRequest.due_at)
                          : "未配置（非实时公开留言）"
                      }
                      tabular={Boolean(activeRequest.due_at)}
                    />
                    <DetailRow label="接单时间" value={formatDateTime(activeRequest.acknowledged_at)} tabular />
                    <DetailRow label="最近回复时间" value={formatDateTime(activeRequest.replied_at)} tabular />
                    <DetailRow label="结案 / 撤回时间" value={formatDateTime(activeRequest.resolved_at)} tabular />
                  </DetailSection>

                  <div className="wbSoftBand" aria-label="对参与者人工处置">
                    <div className="wbFeedbackReviewHead">
                      <h3 className="wbDetailBlockTitle" style={{ margin: 0 }}>
                        对参与者人工处置
                      </h3>
                      <span className="wbPill wbPill--teal">保存后参与者可见</span>
                    </div>

                    {canAct ? (
                      <div className="wbSupervisionActionStack">
                        {activeRequest.status === "pending" ? (
                          <div className="wbActionRowLeft">
                            <button
                              type="button"
                              className="wbTonalBtn"
                              disabled={actionBusy}
                              onClick={() => void handleAcknowledge(activeRequest)}
                            >
                              {actionBusy ? "处理中..." : "确认接单"}
                            </button>
                            <span className="wbMutedNote">
                              接单后将同步完成总览待签收队列项，避免重复领取
                            </span>
                          </div>
                        ) : null}

                        <div className="wbFieldStack">
                          <div className="wbFieldHeader">
                            <span>补充回复正文（保存至记录并生成站内提醒，不代表外部消息已送达）</span>
                            <span className="wbCharCount wbTabular">
                              {currentReplyDraft.length} / {MAX_REPLY_LENGTH}
                            </span>
                          </div>
                          <div className="wbTemplateBar" aria-label="常用临床开场模板">
                            <span className="wbCharCount">快捷模板：</span>
                            {CLINICAL_REPLY_TEMPLATES.map((tpl) => (
                              <button
                                key={tpl.label}
                                type="button"
                                className="wbTemplateBtn"
                                disabled={actionBusy}
                                onClick={() => appendReplyTemplate(tpl.text)}
                              >
                                {tpl.label}
                              </button>
                            ))}
                          </div>
                          <textarea
                            className="wbTextarea"
                            rows={5}
                            value={currentReplyDraft}
                            maxLength={MAX_REPLY_LENGTH}
                            onChange={(event) => updateReplyDraft(event.target.value)}
                            placeholder="输入温和、具体的人工支持回复内容..."
                            aria-label="对参与者补充回复正文"
                          />
                        </div>

                        <div className="wbActionRowLeft">
                          <button
                            type="button"
                            className="wbTonalBtn"
                            disabled={actionBusy || !currentReplyDraft.trim()}
                            onClick={() => void handleReply(activeRequest)}
                          >
                            {actionBusy ? "提交中..." : activeRequest.replied_at ? "更新并保存回复" : "保存人工回复"}
                          </button>
                          {isReplyDirty ? (
                            <button
                              type="button"
                              className="wbGhostBtn"
                              disabled={actionBusy}
                              onClick={() =>
                                setReplyDraftsById((prev) => {
                                  const next = { ...prev };
                                  delete next[activeRequest.id];
                                  return next;
                                })
                              }
                            >
                              还原草稿
                            </button>
                          ) : null}
                        </div>

                        <div className="wbSupervisionResolveBox">
                          <div className="wbSupervisionResolveRow">
                            <label className="tokenField" style={{ margin: 0, flex: "1 1 220px" }}>
                              结案结论
                              <select
                                value={resolutionCode}
                                onChange={(event) => {
                                  setResolutionCode(event.target.value);
                                  setConfirmResolveOpen(false);
                                }}
                              >
                                <option value="support_completed">已完成补充支持</option>
                                <option value="referred_offline">已协助转介线下专业资源</option>
                                <option value="referred_to_offline_support">已转介线下专业支持</option>
                                <option value="participant_no_response">回访期满暂未收到进一步补充</option>
                                <option value="duplicate_request">重复提交已合并</option>
                              </select>
                            </label>
                            {!confirmResolveOpen ? (
                              <button
                                type="button"
                                className="secondaryButton"
                                disabled={actionBusy}
                                onClick={() => setConfirmResolveOpen(true)}
                              >
                                标记已结案
                              </button>
                            ) : null}
                          </div>

                          {confirmResolveOpen ? (
                            <div className="wbInlineConfirm">
                              <span>
                                确认以「{displayResolution(resolutionCode)}」将该请求标记结案？结案后将转为只读归档。
                              </span>
                              <div className="wbToolbarGroup">
                                <button
                                  type="button"
                                  className="wbTonalBtn"
                                  disabled={actionBusy}
                                  onClick={() => void handleResolve(activeRequest)}
                                >
                                  确认结案
                                </button>
                                <button
                                  type="button"
                                  className="wbGhostBtn"
                                  onClick={() => setConfirmResolveOpen(false)}
                                >
                                  取消
                                </button>
                              </div>
                            </div>
                          ) : null}
                        </div>
                      </div>
                    ) : (
                      <div className="wbSupervisionArchiveSummary">
                        <DetailRow
                          label="处置结果"
                          value={displayResolution(activeRequest.resolution_code)}
                        />
                        <DetailRow label="已保存回复" value={activeRequest.supervisor_reply} />
                      </div>
                    )}
                  </div>

                  <div className="wbSupervisionInternalBand" aria-label="督导内部协作备注区">
                    <div className="wbFeedbackReviewHead">
                      <h3 className="wbDetailBlockTitle" style={{ margin: 0 }}>
                        督导内部协作备注
                      </h3>
                      <span className="wbPill wbPill--warn">仅内部可见 / 不发给参与者</span>
                    </div>

                    {detail?.notes?.length ? (
                      <div className="wbEvalHistoryList">
                        {detail.notes.map((note) => (
                          <article key={note.id} className="wbEvalHistoryItem">
                            <div className="wbFeedbackReviewHead">
                              <strong>{note.actor_label}</strong>
                              <span className="wbMutedNote wbTabular">{formatCompactTime(note.created_at)}</span>
                            </div>
                            <p className="wbContextExcerpt">{note.content}</p>
                          </article>
                        ))}
                      </div>
                    ) : (
                      <p className="wbMutedNote">
                        {detailStatus === "loading" ? "正在加载内部协作备注..." : "暂无督导内部协作备注。"}
                      </p>
                    )}

                    {!canAct ? (
                      <div className="wbReadonlyNotice">
                        {isWithdrawn
                          ? "参与者已主动撤回该请求，内部备注区域转为只读。"
                          : "该督导请求已结案归档，内部备注区域转为只读。"}
                      </div>
                    ) : detail && !detail.operations_write_enabled ? (
                      <div className="wbReadonlyNotice">
                        当前环境未开启运营写开关，内部协作备注暂为只读（仍可正常接单、回复与结案）。
                      </div>
                    ) : (
                      <div className="wbFieldStack">
                        <div className="wbFieldHeader">
                          <span>记录交接要点或督导内部评估（纳入参与者隐私删除范围，绝不展示给参与者）</span>
                          <span className="wbCharCount wbTabular">
                            {currentNoteDraft.length} / {MAX_NOTE_LENGTH}
                          </span>
                        </div>
                        <textarea
                          className="wbTextarea"
                          rows={3}
                          value={currentNoteDraft}
                          maxLength={MAX_NOTE_LENGTH}
                          onChange={(event) => updateNoteDraft(event.target.value)}
                          placeholder="输入仅供督导与管理员内部查看的协作备注..."
                          aria-label="督导内部协作备注"
                        />
                        <div className="wbActionRowLeft">
                          <button
                            type="button"
                            className="secondaryButton"
                            disabled={noteBusy || !currentNoteDraft.trim() || detailStatus === "loading"}
                            onClick={() => void handleAddInternalNote(activeRequest)}
                          >
                            {noteBusy ? "保存中..." : "保存内部备注"}
                          </button>
                        </div>
                      </div>
                    )}
                  </div>

                  <div className="wbFeedbackTimelineBlock" aria-label="督导状态流转时间线">
                    <h3 className="wbDetailBlockTitle">流转时间线</h3>
                    <WbAuditTimeline
                      items={timelineItems}
                      emptyText={
                        detailStatus === "loading" ? "正在读取流转记录..." : "暂无流转记录。"
                      }
                    />
                  </div>
                </div>
              ) : (
                <div className="emptyState">从左侧支持队列选择一条请求查看详情并进行处置。</div>
              )}
            </section>
          </div>
        </>
      )}
    </section>
  );
}

function DetailRow({
  label,
  value,
  tabular = false,
}: {
  label: string;
  value?: string | number | null;
  tabular?: boolean;
}) {
  return (
    <div className="detailRow">
      <span className="detailLabel">{label}</span>
      <span className={`detailValue ${tabular ? "wbTabular" : ""}`}>{displayText(value)}</span>
    </div>
  );
}
