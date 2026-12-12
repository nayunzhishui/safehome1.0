// Author: Antigravity | Date: 2026-12-12 | Tool created by Antigravity
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  useWorkbenchShortcuts,
  WbAuditTimeline,
  WbPaginationBar,
  WbSegmentedTabs,
  type WbAuditTimelineItem,
  type WbSegmentedOption,
} from "./WorkbenchPrimitives";
import { formatSafeHomeError, SafeHomeApiClient } from "../../services/safehomeApi";
import {
  displayActorRole,
  displayNotificationRetry,
  displayStatus,
  displayWorkAction,
  displayWorkPriority,
  displayWorkQueue,
} from "../../utils/displayLabels";
import type {
  ResearchOperationsSnapshot,
  ResearchQueuePage,
  ResearchQueueType,
  ResearchStaffDirectoryItem,
  ResearchWorkItemAction,
  ResearchWorkItemDetail,
  ResearchWorkItemMetrics,
} from "../../../../../shared/types/api";

type LoadStatus = "idle" | "loading" | "success" | "error";

const api = new SafeHomeApiClient();

const QUEUE_PAGE_SIZE = 12;

const STATUS_FILTER_OPTIONS: ReadonlyArray<{ value: string; label: string }> = [
  { value: "active", label: "活跃待处理" },
  { value: "open", label: "未认领" },
  { value: "claimed", label: "已认领" },
  { value: "processing", label: "处理中" },
  { value: "waiting", label: "等待响应" },
  { value: "completed", label: "已完成" },
  { value: "closed", label: "已关闭" },
  { value: "dead_letter", label: "投递死信" },
  { value: "all", label: "全部记录" },
];

const QUEUE_DEEP_LINKS: Partial<Record<ResearchQueueType, { href: string; label: string }>> = {
  stage_feedback: { href: "/feedback", label: "前往支持性反馈" },
  supervision: { href: "/supervision", label: "前往督导工作台" },
  risk_review: { href: "/reviews", label: "前往人工复核" },
  feedback_review: { href: "/feedback", label: "前往反馈复核" },
  privacy_request: { href: "/privacy-requests", label: "前往隐私申请" },
};

const SOURCE_TYPE_LABELS: Record<string, string> = {
  relationship_screening_reports: "亲密关系初筛报告",
  supervision_requests: "人工督导申请",
  risk_review_records: "高风险人工复核",
  feedback_ledger: "支持性反馈复核",
  notification_deliveries: "消息通知投递",
  privacy_requests: "用户隐私申请",
};

function displaySourceType(sourceType?: string | null): string {
  if (!sourceType) return "未知来源";
  return SOURCE_TYPE_LABELS[sourceType] || sourceType;
}

function formatTime(value?: string | null) {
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

function formatWaitMinutes(minutes?: number | null) {
  const m = Number(minutes || 0);
  if (m < 60) return `${m} 分钟`;
  const hours = Math.floor(m / 60);
  if (hours < 24) return `${hours} 小时`;
  const days = Math.floor(hours / 24);
  return `${days} 天 ${hours % 24} 小时`;
}

function priorityTone(priority?: string | null): "danger" | "warn" | "teal" {
  if (priority === "urgent") return "danger";
  if (priority === "attention") return "warn";
  return "teal";
}

function priorityDot(priority?: string | null): "high" | "medium" | "low" {
  if (priority === "urgent") return "high";
  if (priority === "attention") return "medium";
  return "low";
}

function workStatusTone(status?: string | null): "danger" | "warn" | "teal" | "neutral" {
  if (status === "dead_letter") return "danger";
  if (status === "open" || status === "waiting") return "warn";
  if (status === "completed" || status === "claimed" || status === "processing") return "teal";
  return "neutral";
}

export interface ResearchOperationsDeckProps {
  operations: ResearchOperationsSnapshot | null;
  operationsMetrics: ResearchWorkItemMetrics | null;
  staffDirectory: ResearchStaffDirectoryItem[];
  currentUserId: string;
  currentUserRole: string;
  participantLabelById: (userId: string) => string;
  refreshSignal: number;
  onAfterMutation: () => void;
  externalQueueRequest?: { queue: ResearchQueueType; seq: number } | null;
}

export function ResearchOperationsDeck({
  operations,
  operationsMetrics,
  staffDirectory,
  currentUserId,
  currentUserRole,
  participantLabelById,
  refreshSignal,
  onAfterMutation,
  externalQueueRequest,
}: ResearchOperationsDeckProps) {
  const [activeQueue, setActiveQueue] = useState<ResearchQueueType>("stage_feedback");
  const [statusFilter, setStatusFilter] = useState<string>("active");
  const [page, setPage] = useState<number>(1);
  const [queuePage, setQueuePage] = useState<ResearchQueuePage | null>(null);
  const [queueStatus, setQueueStatus] = useState<LoadStatus>("idle");
  const [queueError, setQueueError] = useState("");

  const [selectedId, setSelectedId] = useState<string>("");
  const [detail, setDetail] = useState<ResearchWorkItemDetail | null>(null);
  const [detailStatus, setDetailStatus] = useState<LoadStatus>("idle");
  const [actionBusy, setActionBusy] = useState(false);
  const [banner, setBanner] = useState<{ tone: "success" | "error" | "info"; text: string } | null>(null);

  const [noteText, setNoteText] = useState("");
  const [resolutionCode, setResolutionCode] = useState("handled_and_recorded");
  const [transferTargetId, setTransferTargetId] = useState("");
  const [messageOpen, setMessageOpen] = useState(false);
  const [messageTitle, setMessageTitle] = useState("人工支持进度更新");
  const [messageBody, setMessageBody] = useState("");

  const queueSeqRef = useRef(0);
  const detailSeqRef = useRef(0);
  const selectedIdRef = useRef("");
  const attemptKeyRef = useRef<{ signature: string; key: string } | null>(null);

  const privacyAvailable = Boolean(operations?.privacy_management_available);
  const writeEnabled = operations?.operations_write_enabled !== false;
  const canTransfer = ["admin", "supervisor"].includes(currentUserRole);

  const queueOptions = useMemo<WbSegmentedOption<ResearchQueueType>[]>(() => {
    const backlog = operations?.backlog;
    const failedCount =
      Number(operations?.notification_deliveries?.failed || 0) +
      Number(operations?.notification_deliveries?.retry_queue || 0);
    const items: WbSegmentedOption<ResearchQueueType>[] = [
      {
        value: "stage_feedback",
        label: displayWorkQueue("stage_feedback"),
        count: backlog?.stage_feedback,
        tone: (backlog?.stage_feedback || 0) > 0 ? "ok" : "neutral",
      },
      {
        value: "supervision",
        label: displayWorkQueue("supervision"),
        count: backlog?.supervision,
        tone: (backlog?.supervision || 0) > 0 ? "warn" : "neutral",
      },
      {
        value: "risk_review",
        label: displayWorkQueue("risk_review"),
        count: backlog?.risk_review,
        tone: (backlog?.risk_review || 0) > 0 ? "danger" : "neutral",
      },
      {
        value: "feedback_review",
        label: displayWorkQueue("feedback_review"),
        count: operations?.activity_summary?.pending_feedback_reviews,
        tone: (operations?.activity_summary?.pending_feedback_reviews || 0) > 0 ? "warn" : "neutral",
      },
      {
        value: "notification_failed",
        label: displayWorkQueue("notification_failed"),
        count: failedCount,
        tone: failedCount > 0 ? "danger" : "neutral",
      },
    ];
    if (privacyAvailable) {
      items.push({
        value: "privacy_request",
        label: displayWorkQueue("privacy_request"),
        count: backlog?.privacy_requests,
        tone: (backlog?.privacy_requests || 0) > 0 ? "warn" : "neutral",
      });
    }
    return items;
  }, [operations, privacyAvailable]);

  useEffect(() => {
    if (externalQueueRequest?.queue) {
      if (externalQueueRequest.queue === "privacy_request" && !privacyAvailable) return;
      setActiveQueue(externalQueueRequest.queue);
      setStatusFilter("active");
      setPage(1);
    }
  }, [externalQueueRequest, privacyAvailable]);

  useEffect(() => {
    if (activeQueue === "privacy_request" && !privacyAvailable) {
      setActiveQueue("stage_feedback");
      setPage(1);
    }
  }, [activeQueue, privacyAvailable]);

  const loadWorkItemDetail = useCallback(async (workItemId: string) => {
    if (!workItemId) {
      selectedIdRef.current = "";
      setSelectedId("");
      setDetail(null);
      setDetailStatus("idle");
      return;
    }
    const seq = ++detailSeqRef.current;
    selectedIdRef.current = workItemId;
    setSelectedId(workItemId);
    setDetailStatus("loading");
    setBanner(null);
    setTransferTargetId("");
    try {
      const next = await api.getResearchWorkItem(workItemId);
      if (seq !== detailSeqRef.current || selectedIdRef.current !== workItemId) return;
      setDetail(next);
      setDetailStatus("success");
    } catch (error) {
      if (seq !== detailSeqRef.current || selectedIdRef.current !== workItemId) return;
      setDetail(null);
      setDetailStatus("error");
      setBanner({ tone: "error", text: formatSafeHomeError(error, "读取工单详情失败。") });
    }
  }, []);

  const loadQueue = useCallback(
    async (queue: ResearchQueueType, status: string, targetPage: number, preserveSelection = false) => {
      const seq = ++queueSeqRef.current;
      setQueueStatus("loading");
      setQueueError("");
      try {
        const res = await api.getResearchQueue(queue, {
          page: targetPage,
          page_size: QUEUE_PAGE_SIZE,
          status: status || "active",
        });
        if (seq !== queueSeqRef.current) return;
        setQueuePage(res);
        setQueueStatus("success");

        const items = res.items || [];
        const currentSelectedStillExists =
          preserveSelection && selectedIdRef.current && items.some((it) => it.work_item_id === selectedIdRef.current);
        if (currentSelectedStillExists) {
          void loadWorkItemDetail(selectedIdRef.current);
        } else if (items.length > 0) {
          void loadWorkItemDetail(items[0].work_item_id);
        } else {
          selectedIdRef.current = "";
          setSelectedId("");
          setDetail(null);
          setDetailStatus("idle");
        }
      } catch (error) {
        if (seq !== queueSeqRef.current) return;
        setQueuePage(null);
        setQueueStatus("error");
        setQueueError(formatSafeHomeError(error, "读取待处理队列失败。"));
        selectedIdRef.current = "";
        setSelectedId("");
        setDetail(null);
      }
    },
    [loadWorkItemDetail],
  );

  useEffect(() => {
    void loadQueue(activeQueue, statusFilter, page, false);
  }, [activeQueue, statusFilter, page, refreshSignal, loadQueue]);

  const queueItems = queuePage?.items || [];

  const moveSelection = useCallback(
    (delta: 1 | -1) => {
      if (!queueItems.length) return;
      const idx = queueItems.findIndex((item) => item.work_item_id === selectedIdRef.current);
      const nextIdx =
        idx < 0 ? 0 : (idx + delta + queueItems.length) % queueItems.length;
      const target = queueItems[nextIdx];
      if (target) {
        void loadWorkItemDetail(target.work_item_id);
      }
    },
    [loadWorkItemDetail, queueItems],
  );

  useWorkbenchShortcuts({
    enabled: queueItems.length > 0,
    onNext: () => moveSelection(1),
    onPrev: () => moveSelection(-1),
  });

  const transferCandidates = useMemo(() => {
    if (!detail) return [];
    const queueType = detail.work_item.queue_type;
    const restrictedToSupervisors = queueType === "privacy_request" || queueType === "risk_review";
    return staffDirectory.filter((member) => {
      if (member.id === detail.work_item.assignee_id) return false;
      if (restrictedToSupervisors && !["supervisor", "admin"].includes(member.role)) return false;
      return true;
    });
  }, [detail, staffDirectory]);

  function getStableIdempotencyKey(signature: string): string {
    if (attemptKeyRef.current && attemptKeyRef.current.signature === signature) {
      return attemptKeyRef.current.key;
    }
    const key = `wi-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    attemptKeyRef.current = { signature, key };
    return key;
  }

  async function executeAction(action: ResearchWorkItemAction) {
    if (!detail || actionBusy || !writeEnabled) return;
    const wi = detail.work_item;

    if (action === "reopen" && !noteText.trim()) {
      setBanner({ tone: "error", text: "重新打开工单时需填写 1 至 2000 字原因。" });
      return;
    }
    if (action === "recover_notification" && !noteText.trim()) {
      setBanner({ tone: "error", text: "从死信恢复通知投递时需先填写处置说明。" });
      return;
    }
    if (action === "add_note" && !noteText.trim()) {
      setBanner({ tone: "error", text: "请先输入内部备注内容。" });
      return;
    }
    if (action === "transfer" && !transferTargetId) {
      setBanner({ tone: "error", text: "请先选择转交目标成员。" });
      return;
    }
    if (action === "send_participant_message" && (!messageTitle.trim() || !messageBody.trim())) {
      setBanner({ tone: "error", text: "请填写消息标题与正文后再发送。" });
      return;
    }

    const payloadSig = JSON.stringify({
      id: wi.id,
      v: wi.version,
      action,
      note: noteText.trim(),
      assignee_id: action === "transfer" ? transferTargetId : "",
      resolution_code: action === "complete" || action === "close" ? resolutionCode : "",
      title: action === "send_participant_message" ? messageTitle.trim() : "",
      body: action === "send_participant_message" ? messageBody.trim() : "",
    });
    const idempotencyKey = getStableIdempotencyKey(payloadSig);

    setActionBusy(true);
    setBanner(null);
    try {
      const result = await api.actOnResearchWorkItem(wi.id, {
        action,
        expected_version: wi.version,
        idempotency_key: idempotencyKey,
        note: noteText.trim() || undefined,
        assignee_id: action === "transfer" ? transferTargetId : undefined,
        resolution_code: action === "complete" || action === "close" ? resolutionCode : undefined,
        title: action === "send_participant_message" ? messageTitle.trim() : undefined,
        body: action === "send_participant_message" ? messageBody.trim() : undefined,
      });
      attemptKeyRef.current = null;
      if (action === "add_note" || action === "complete" || action === "close" || action === "return" || action === "wait") {
        setNoteText("");
      }
      if (action === "transfer") {
        setTransferTargetId("");
      }
      if (action === "send_participant_message") {
        setMessageBody("");
        setMessageOpen(false);
      }
      setBanner({
        tone: "success",
        text: result.already_processed
          ? `操作「${displayWorkAction(action)}」已按幂等记录确认。`
          : `已完成「${displayWorkAction(action)}」，工单状态已更新为「${displayStatus(result.work_item.status)}」。`,
      });
      await loadQueue(activeQueue, statusFilter, page, true);
      onAfterMutation();
    } catch (error) {
      setBanner({
        tone: "error",
        text: formatSafeHomeError(error, `执行「${displayWorkAction(action)}」失败，请刷新后重试。`),
      });
    } finally {
      setActionBusy(false);
    }
  }

  const auditTimelineItems = useMemo<WbAuditTimelineItem[]>(() => {
    if (!detail) return [];
    const combined: Array<{ sortKey: string; item: WbAuditTimelineItem }> = [];
    for (const act of detail.actions || []) {
      const tone: WbAuditTimelineItem["tone"] =
        act.to_status === "completed" || act.to_status === "closed"
          ? "ok"
          : act.to_status === "dead_letter"
            ? "danger"
            : "warn";
      combined.push({
        sortKey: act.created_at || "",
        item: {
          id: `act-${act.id}`,
          title: `${displayWorkAction(act.action)}（${displayStatus(act.from_status)} → ${displayStatus(act.to_status)}）`,
          actor: `${displayActorRole(act.actor_role)} #${String(act.actor_id).slice(-6)}`,
          timestamp: formatTime(act.created_at),
          tone,
        },
      });
    }
    for (const note of detail.notes || []) {
      combined.push({
        sortKey: note.created_at || "",
        item: {
          id: `note-${note.id}`,
          title: note.note_type === "handling" ? "处理记录" : "内部备注",
          actor: `${displayActorRole(note.actor_role)} #${String(note.actor_id).slice(-6)}`,
          timestamp: formatTime(note.created_at),
          detail: note.content,
          tone: "neutral",
        },
      });
    }
    combined.sort((a, b) => b.sortKey.localeCompare(a.sortKey));
    return combined.map((entry) => entry.item);
  }, [detail]);

  const wi = detail?.work_item;
  const isClosed = wi ? ["completed", "closed"].includes(wi.status) : false;
  const isAssignedToMe = wi ? Boolean(wi.assignee_id && wi.assignee_id === currentUserId) : false;
  const deepLink = QUEUE_DEEP_LINKS[activeQueue];
  const activeCountTotal = operationsMetrics
    ? Number(operationsMetrics.totals.open || 0) +
      Number(operationsMetrics.totals.claimed || 0) +
      Number(operationsMetrics.totals.processing || 0) +
      Number(operationsMetrics.totals.waiting || 0)
    : 0;
  const closedCountTotal = operationsMetrics
    ? Number(operationsMetrics.totals.completed || 0) + Number(operationsMetrics.totals.closed || 0)
    : 0;

  return (
    <section className="panel" id="overview-operations" aria-label="今日优先待处理与运营队列">
      <div className="sectionHeader">
        <div>
          <h2>今日优先待处理与运营队列</h2>
          <p>
            集中分诊阶段反馈、督导支持、风险复核与通知失败工单；列表支持 <kbd className="wbInlineKbd">J</kbd> / <kbd className="wbInlineKbd">K</kbd> 快速切换。
          </p>
        </div>
        <div className="wbPillGroup">
          {operationsMetrics ? (
            <>
              <span className="wbPill wbPill--neutral">活跃 {activeCountTotal}</span>
              <span className="wbPill wbPill--teal">近 {operationsMetrics.window_days} 天闭环 {closedCountTotal}</span>
              <span className={`wbPill ${operationsMetrics.sla.overdue > 0 ? "wbPill--danger" : "wbPill--neutral"}`}>
                SLA 逾期 {operationsMetrics.sla.overdue}
              </span>
              {operationsMetrics.sla.expired_leases > 0 ? (
                <span className="wbPill wbPill--warn">租约过期 {operationsMetrics.sla.expired_leases}</span>
              ) : null}
            </>
          ) : null}
          {deepLink ? (
            <a className="wbTonalBtn" href={deepLink.href}>
              {deepLink.label}
            </a>
          ) : null}
        </div>
      </div>

      {!writeEnabled ? (
        <div className="wbToast wbToast--info" role="status" style={{ marginBottom: "12px" }}>
          <span>当前环境已将工单队列设为只读模式（`RESEARCH_OPERATIONS_WRITE_ENABLED=0`），仅支持查看队列与审计轨迹。</span>
        </div>
      ) : null}

      <div className="wbToolbar wbToolbar--split" style={{ marginBottom: "14px" }}>
        <WbSegmentedTabs
          options={queueOptions}
          value={activeQueue}
          onChange={(nextQueue) => {
            setActiveQueue(nextQueue);
            setPage(1);
          }}
          ariaLabel="待处理工作队列"
          layoutId="admin01-ops-queue"
        />
        <div className="wbToolbarGroup">
          <label className="wbInlineSelectLabel">
            <span>状态</span>
            <select
              className="wbSelect"
              value={statusFilter}
              onChange={(event) => {
                setStatusFilter(event.target.value);
                setPage(1);
              }}
              aria-label="按工单状态筛选"
            >
              {STATUS_FILTER_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            className="wbGhostBtn"
            disabled={queueStatus === "loading"}
            onClick={() => void loadQueue(activeQueue, statusFilter, page, true)}
          >
            {queueStatus === "loading" ? "同步中…" : "刷新队列"}
          </button>
        </div>
      </div>

      {queuePage?.sync_truncated ? (
        <div className="wbToast wbToast--info" style={{ marginBottom: "12px" }}>
          <span>当前队列上游待同步源记录较多，已优先拉取最新一批并纳入分页视图。</span>
        </div>
      ) : null}

      {queueError ? (
        <div className="wbToast wbToast--error" role="alert" style={{ marginBottom: "12px" }}>
          <span>{queueError}</span>
          <button type="button" className="wbGhostBtn" onClick={() => void loadQueue(activeQueue, statusFilter, page, false)}>
            重试
          </button>
        </div>
      ) : null}

      <div className="wbSplitLayout">
        <div className="wbPane">
          <div className="wbPaneHeader">
            <h3>{displayWorkQueue(activeQueue)}</h3>
            <span className="wbPill wbPill--neutral wbTabular">{queuePage?.total ?? queueItems.length} 条</span>
          </div>

          {queueStatus === "loading" && !queueItems.length ? (
            <div className="emptyState">正在读取队列工单…</div>
          ) : queueItems.length > 0 ? (
            <div className="wbListScroll" role="list" aria-label="工单列表">
              {queueItems.map((item) => {
                const isSelected = item.work_item_id === selectedId;
                return (
                  <button
                    key={item.work_item_id}
                    type="button"
                    className="workItemRow wbQueueRow"
                    aria-pressed={isSelected}
                    onClick={() => void loadWorkItemDetail(item.work_item_id)}
                  >
                    <div className="wbQueueRowTop">
                      <span className="wbQueueRowTitle">
                        <span className={`wbDot wbDot--${priorityDot(item.priority)}`} aria-hidden="true" />
                        <strong>{item.title || displayWorkQueue(activeQueue)}</strong>
                      </span>
                      <span className={`wbPill wbPill--${workStatusTone(item.status)}`}>
                        {displayStatus(item.status)}
                      </span>
                    </div>
                    <div className="wbQueueRowMeta wbTabular">
                      <span>{item.user_id ? participantLabelById(item.user_id) : "脱敏摘要（仅督导/管理员可查详情）"}</span>
                      {item.priority ? <span>{displayWorkPriority(item.priority)}</span> : null}
                      <span>等待 {formatWaitMinutes(item.wait_minutes)}</span>
                      {item.retry_category ? <span>{displayNotificationRetry(item.retry_category)}</span> : null}
                    </div>
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="emptyState">
              当前「{STATUS_FILTER_OPTIONS.find((o) => o.value === statusFilter)?.label || statusFilter}」筛选下暂无工单。
            </div>
          )}

          {(queuePage?.total ?? 0) > QUEUE_PAGE_SIZE || page > 1 ? (
            <WbPaginationBar
              page={page}
              pageSize={QUEUE_PAGE_SIZE}
              total={queuePage?.total ?? queueItems.length}
              hasMore={queuePage?.has_more}
              busy={queueStatus === "loading"}
              onPageChange={(nextPage) => setPage(nextPage)}
            />
          ) : null}
        </div>

        <div className="wbPane">
          <div className="wbPaneHeader">
            <h3>工单详情与处置</h3>
            {wi ? (
              <div className="wbPillGroup">
                <span className={`wbPill wbPill--${priorityTone(wi.priority)}`}>{displayWorkPriority(wi.priority)}</span>
                <span className={`wbPill wbPill--${workStatusTone(wi.status)}`}>{displayStatus(wi.status)}</span>
                <span className="wbPill wbPill--neutral wbTabular">v{wi.version}</span>
              </div>
            ) : null}
          </div>

          {banner ? (
            <div className={`wbToast wbToast--${banner.tone}`} role={banner.tone === "error" ? "alert" : "status"}>
              <span>{banner.text}</span>
              <button type="button" className="wbToastDismiss" aria-label="关闭提示" onClick={() => setBanner(null)}>
                ×
              </button>
            </div>
          ) : null}

          {detailStatus === "loading" ? (
            <div className="emptyState">正在读取工单上下文与流转轨迹…</div>
          ) : wi && detail ? (
            <div className="wbWorkItemDetailBody">
              <div className="wbSoftBand wbWorkItemSummaryGrid">
                <div className="detailRow">
                  <span className="detailLabel">关联参与者</span>
                  <span className="detailValue">{participantLabelById(wi.user_id)}</span>
                </div>
                <div className="detailRow">
                  <span className="detailLabel">当前负责人</span>
                  <span className="detailValue">
                    {detail.assignee_label || wi.assignee_label || (wi.assignee_id ? `尾号 ${wi.assignee_id.slice(-6)}` : "尚未认领")}
                    {isAssignedToMe ? "（当前账号）" : ""}
                  </span>
                </div>
                <div className="detailRow">
                  <span className="detailLabel">来源摘要</span>
                  <span className="detailValue">
                    {detail.source_summary
                      ? `${displaySourceType(detail.source_summary.source_type)}${detail.source_summary.status ? `（${displayStatus(detail.source_summary.status)}）` : ""}${detail.source_summary.risk_level ? `，风险 ${displayStatus(detail.source_summary.risk_level)}` : ""}`
                      : `${displaySourceType(detail.source.source_type)} #${String(detail.source.source_id).slice(-8)}`}
                  </span>
                </div>
                <div className="detailRow">
                  <span className="detailLabel">创建 / 截止</span>
                  <span className="detailValue wbTabular">
                    {formatTime(wi.created_at)}
                    {wi.due_at ? `，截止 ${formatTime(wi.due_at)}` : ""}
                    {wi.lease_expires_at ? `，租约至 ${formatTime(wi.lease_expires_at)}` : ""}
                  </span>
                </div>
              </div>

              <div className="wbActionBar" aria-label="工单状态流转操作">
                {wi.status === "open" ? (
                  <button
                    type="button"
                    className="wbTonalBtn"
                    disabled={!writeEnabled || actionBusy}
                    onClick={() => void executeAction("claim")}
                  >
                    认领工单
                  </button>
                ) : null}
                {!isClosed && wi.status !== "open" ? (
                  <>
                    <button
                      type="button"
                      className="secondaryButton"
                      disabled={!writeEnabled || actionBusy}
                      onClick={() => void executeAction("renew")}
                    >
                      续期租约
                    </button>
                    {wi.status !== "processing" ? (
                      <button
                        type="button"
                        className="wbTonalBtn"
                        disabled={!writeEnabled || actionBusy}
                        onClick={() => void executeAction("start_processing")}
                      >
                        开始处理
                      </button>
                    ) : null}
                    {wi.status !== "waiting" ? (
                      <button
                        type="button"
                        className="secondaryButton"
                        disabled={!writeEnabled || actionBusy}
                        onClick={() => void executeAction("wait")}
                      >
                        等待对方回复
                      </button>
                    ) : null}
                    <button
                      type="button"
                      className="secondaryButton"
                      disabled={!writeEnabled || actionBusy}
                      onClick={() => void executeAction("return")}
                    >
                      退回队列
                    </button>
                  </>
                ) : null}
                {wi.queue_type === "notification_failed" && !isClosed && canTransfer ? (
                  <button
                    type="button"
                    className="wbTonalBtn"
                    disabled={!writeEnabled || actionBusy}
                    onClick={() => void executeAction(wi.status === "dead_letter" ? "recover_notification" : "retry_notification")}
                  >
                    {wi.status === "dead_letter" ? "从死信恢复投递" : "重试通知投递"}
                  </button>
                ) : null}
                {isClosed && canTransfer ? (
                  <button
                    type="button"
                    className="secondaryButton"
                    disabled={!writeEnabled || actionBusy}
                    onClick={() => void executeAction("reopen")}
                  >
                    重新打开
                  </button>
                ) : null}
                {!isClosed && ["stage_feedback", "supervision", "feedback_review"].includes(wi.queue_type) && (isAssignedToMe || canTransfer) ? (
                  <button
                    type="button"
                    className="wbGhostBtn"
                    disabled={!writeEnabled || actionBusy}
                    onClick={() => setMessageOpen((prev) => !prev)}
                  >
                    {messageOpen ? "收起参与者消息" : "发送参与者进度消息"}
                  </button>
                ) : null}
              </div>

              {messageOpen ? (
                <div className="wbSoftBand wbComposerBox">
                  <div className="wbComposerRow">
                    <label>
                      消息标题
                      <input
                        value={messageTitle}
                        maxLength={80}
                        onChange={(event) => setMessageTitle(event.target.value)}
                      />
                    </label>
                  </div>
                  <label>
                    消息正文
                    <textarea
                      rows={3}
                      maxLength={1000}
                      value={messageBody}
                      onChange={(event) => setMessageBody(event.target.value)}
                      placeholder="填写面向参与者的清晰、温和进度说明…"
                    />
                  </label>
                  <div className="dashboardActions">
                    <button
                      type="button"
                      className="wbTonalBtn"
                      disabled={!writeEnabled || actionBusy || !messageBody.trim()}
                      onClick={() => void executeAction("send_participant_message")}
                    >
                      发送消息并记录审计
                    </button>
                    <button type="button" className="wbGhostBtn" onClick={() => setMessageOpen(false)}>
                      取消
                    </button>
                  </div>
                </div>
              ) : null}

              <div className="wbSoftBand wbComposerBox">
                <label>
                  处置备注 / 内部说明
                  <textarea
                    rows={2}
                    maxLength={800}
                    value={noteText}
                    onChange={(event) => setNoteText(event.target.value)}
                    placeholder="记录核实要点、跟进结论或交接说明（完成/关闭工单时一并归档）…"
                  />
                </label>
                <div className="wbActionRowWrap">
                  <button
                    type="button"
                    className="secondaryButton"
                    disabled={!writeEnabled || actionBusy || !noteText.trim()}
                    onClick={() => void executeAction("add_note")}
                  >
                    保存内部备注
                  </button>
                  {["claimed", "processing", "waiting"].includes(wi.status) ? (
                    <>
                      <select
                        className="wbSelect"
                        aria-label="结案原因"
                        value={resolutionCode}
                        onChange={(event) => setResolutionCode(event.target.value)}
                      >
                        <option value="handled_and_recorded">已核实处置并留痕</option>
                        <option value="follow_up_completed">已完成沟通跟进</option>
                        <option value="no_action_needed">经核查无需额外干预</option>
                        <option value="duplicate_or_merged">重复事项已合并处理</option>
                      </select>
                      <button
                        type="button"
                        className="wbTonalBtn"
                        disabled={!writeEnabled || actionBusy}
                        onClick={() => void executeAction("complete")}
                      >
                        标记完成
                      </button>
                    </>
                  ) : null}
                  {wi.status === "completed" && canTransfer ? (
                    <button
                      type="button"
                      className="wbGhostBtn"
                      disabled={!writeEnabled || actionBusy}
                      onClick={() => void executeAction("close")}
                    >
                      关闭工单
                    </button>
                  ) : null}
                </div>

                {canTransfer && !isClosed ? (
                  <div className="wbTransferBar">
                    <select
                      className="wbSelect"
                      aria-label="选择转交负责人"
                      value={transferTargetId}
                      onChange={(event) => setTransferTargetId(event.target.value)}
                    >
                      <option value="">
                        {transferCandidates.length > 0
                          ? "选择转交目标成员…"
                          : wi.queue_type === "privacy_request" || wi.queue_type === "risk_review"
                            ? "暂无其他督导/管理员可转交"
                            : "暂无其他项目组成员可转交"}
                      </option>
                      {transferCandidates.map((member) => (
                        <option key={member.id} value={member.id}>
                          {member.nickname}（{displayActorRole(member.role)}，尾号 {member.id.slice(-6)}）
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      className="secondaryButton"
                      disabled={!writeEnabled || actionBusy || !transferTargetId}
                      onClick={() => void executeAction("transfer")}
                    >
                      转交负责人
                    </button>
                  </div>
                ) : null}
              </div>

              <div className="wbDetailBlock">
                <h4 className="wbDetailSubTitle">流转与备注轨迹（{auditTimelineItems.length}）</h4>
                <WbAuditTimeline items={auditTimelineItems} />
              </div>
            </div>
          ) : (
            <div className="emptyState">从左侧队列选择一条工单以查看来源摘要与流转记录。</div>
          )}
        </div>
      </div>

      {operations?.failure_reasons && operations.failure_reasons.length > 0 ? (
        <div className="rdContentVersions" aria-label="近期通知失败分布">
          <strong>近期通知失败归类：</strong>
          {operations.failure_reasons.slice(0, 6).map((item) => (
            <span key={`${item.error_code}-${item.retry_category || ""}`} className="wbPill wbPill--warn">
              {item.error_code}
              {item.retry_category ? ` / ${displayNotificationRetry(item.retry_category)}` : ""} ({item.count})
            </span>
          ))}
        </div>
      ) : null}
    </section>
  );
}
