import { DetailSection, PageHeader } from "../components/WebUi";
import { useEffect, useMemo, useState } from "react";

import { getStoredAuthUser } from "../services/authState";
import { formatSafeHomeError, SafeHomeApiClient } from "../services/safehomeApi";
import { displayRisk, displayStatus } from "../utils/displayLabels";
import type { SupervisionRequest } from "../../../../shared/types/api";

type LoadStatus = "idle" | "loading" | "success" | "error";

type StaffSupervisionItem = SupervisionRequest & {
  participant_nickname?: string | null;
  contact_masked?: string | null;
  priority?: string | null;
  due_at?: string | null;
  acknowledged_at?: string | null;
  resolved_at?: string | null;
  resolution_code?: string | null;
  source_type?: string | null;
  source_id?: string | null;
  source_title?: string | null;
};

interface SupervisionCounts {
  total: number;
  pending: number;
  claimed: number;
  replied: number;
  closed: number;
  high_priority: number;
}

interface ToastState {
  tone: "success" | "error" | "info";
  text: string;
}

const api = new SafeHomeApiClient();

const RESOLUTION_LABELS: Record<string, string> = {
  support_completed: "已完成补充支持",
  referred_offline: "已协助转介线下专业资源",
  participant_no_response: "回访期满暂未收到进一步补充",
  duplicate_request: "重复提交已合并",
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

function formatDateTime(value?: string | null) {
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

function formatCompactTime(value?: string | null) {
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

function displayText(value?: string | number | null) {
  if (value === undefined || value === null || value === "") return "未填写";
  return String(value);
}

function displaySupervisionStatus(value?: string | null) {
  if (!value) return "待处理";
  return SUPERVISION_STATUS_LABELS[value] || displayStatus(value);
}

function displayResolution(code?: string | null) {
  if (!code) return "已结案";
  return RESOLUTION_LABELS[code] || "已完成人工处置";
}

function participantLabel(item: StaffSupervisionItem): string {
  if (item.participant_nickname) return item.participant_nickname;
  return item.user_id ? `参与者 ${item.user_id.slice(-6)}` : "匿名参与者";
}

function resolvePriorityMeta(item: StaffSupervisionItem) {
  if (item.priority === "urgent" || item.risk_level === "high") {
    return {
      label: item.priority === "urgent" ? "紧急优先" : "高风险优先",
      dotClass: "wbDot wbDot--high",
      pillClass: "wbPill wbPill--danger",
      isHigh: true,
    };
  }
  if (item.priority === "high" || item.risk_level === "medium") {
    return {
      label: "优先关注",
      dotClass: "wbDot wbDot--medium",
      pillClass: "wbPill wbPill--warn",
      isHigh: true,
    };
  }
  return {
    label: "常规",
    dotClass: "wbDot wbDot--low",
    pillClass: "wbPill wbPill--neutral",
    isHigh: false,
  };
}

function resolveSlaMeta(dueAt?: string | null, isClosed = false) {
  if (!dueAt) return null;
  if (isClosed) {
    return { label: "已按期归档", pillClass: "wbPill wbPill--neutral" };
  }
  const due = new Date(dueAt);
  if (Number.isNaN(due.getTime())) return null;
  const diffMin = Math.round((due.getTime() - Date.now()) / 60000);
  if (diffMin < 0) {
    const overdueMin = Math.abs(diffMin);
    const label =
      overdueMin >= 60
        ? `已超时 ${Math.floor(overdueMin / 60)} 小时 ${overdueMin % 60} 分`
        : `已超时 ${overdueMin} 分钟`;
    return { label, pillClass: "wbPill wbPill--danger" };
  }
  if (diffMin <= 240) {
    const label =
      diffMin >= 60 ? `剩余 ${Math.floor(diffMin / 60)} 小时 ${diffMin % 60} 分` : `剩余 ${diffMin} 分钟`;
    return { label, pillClass: "wbPill wbPill--warn" };
  }
  return { label: `截止 ${formatCompactTime(dueAt)}`, pillClass: "wbPill wbPill--teal" };
}

function resolveSourceHref(item: StaffSupervisionItem): string | null {
  if (item.diary_id) return `/diaries?id=${encodeURIComponent(item.diary_id)}`;
  if (item.source_type === "diary" && item.source_id) {
    return `/diaries?id=${encodeURIComponent(item.source_id)}`;
  }
  if (item.source_type === "feedback") return "/feedback";
  if (item.source_type === "student_profile" && item.source_id) {
    return `/profiles/${encodeURIComponent(item.source_id)}`;
  }
  if (item.source_type === "assessment") return "/dashboard#overview-participants";
  return null;
}

export function SupervisionManagement() {
  const currentUser = getStoredAuthUser();
  const canHandleSupervision = ["supervisor", "admin"].includes(currentUser?.role || "");

  const [status, setStatus] = useState<LoadStatus>("loading");
  const [toast, setToast] = useState<ToastState | null>(null);
  const [requests, setRequests] = useState<StaffSupervisionItem[]>([]);
  const [counts, setCounts] = useState<SupervisionCounts>({
    total: 0,
    pending: 0,
    claimed: 0,
    replied: 0,
    closed: 0,
    high_priority: 0,
  });
  const [selectedId, setSelectedId] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [highRiskOnly, setHighRiskOnly] = useState(false);
  const [keyword, setKeyword] = useState("");
  const [replyDraft, setReplyDraft] = useState("");
  const [resolutionCode, setResolutionCode] = useState("support_completed");
  const [confirmResolveOpen, setConfirmResolveOpen] = useState(false);
  const [revealedContacts, setRevealedContacts] = useState<Record<string, string>>({});
  const [actionBusy, setActionBusy] = useState(false);

  async function loadSupervisionRequests(nextStatus = statusFilter, preferredId = "", preserveToast = false) {
    if (!canHandleSupervision) {
      setStatus("success");
      return;
    }
    setStatus("loading");
    if (!preserveToast) {
      setToast(null);
    }
    try {
      const result = await api.listSupervisionRequests({
        status: nextStatus || undefined,
        limit: 150,
      });
      setRequests(result.items);
      if (result.counts) {
        setCounts({
          total: Number(result.counts.total ?? result.total ?? result.items.length),
          pending: Number(result.counts.pending ?? 0),
          claimed: Number(result.counts.claimed ?? 0),
          replied: Number(result.counts.replied ?? 0),
          closed: Number(result.counts.closed ?? 0),
          high_priority: Number(result.counts.high_priority ?? 0),
        });
      }
      const nextSelected =
        preferredId && result.items.some((item) => item.id === preferredId)
          ? preferredId
          : result.items.some((item) => item.id === selectedId)
            ? selectedId
            : result.items[0]?.id || "";
      setSelectedId(nextSelected);
      setStatus("success");
    } catch (error) {
      setStatus("error");
      setToast({
        tone: "error",
        text: formatSafeHomeError(error, "督导请求读取失败，请确认账号权限。"),
      });
    }
  }

  useEffect(() => {
    void loadSupervisionRequests(statusFilter);
  }, [statusFilter, canHandleSupervision]);

  const filteredRequests = useMemo(() => {
    const q = keyword.trim().toLowerCase();
    return requests.filter((item) => {
      if (highRiskOnly && !resolvePriorityMeta(item).isHigh) return false;
      if (!q) return true;
      const hay = [
        item.participant_nickname || "",
        item.user_id || "",
        item.message || "",
        item.source_title || "",
        item.risk_hint || "",
      ]
        .join(" ")
        .toLowerCase();
      return hay.includes(q);
    });
  }, [requests, highRiskOnly, keyword]);

  const selectedRequest = useMemo(
    () => filteredRequests.find((item) => item.id === selectedId) ?? filteredRequests[0],
    [filteredRequests, selectedId],
  );

  useEffect(() => {
    setConfirmResolveOpen(false);
    if (selectedRequest) {
      setReplyDraft(selectedRequest.supervisor_reply || "");
    }
  }, [selectedRequest?.id]);

  async function handleRevealContact(requestId: string) {
    setActionBusy(true);
    try {
      const detail = await api.getSupervisionForReviewer(requestId);
      setRevealedContacts((prev) => ({
        ...prev,
        [requestId]: detail.contact || detail.contact_masked || "未留联系方式",
      }));
      setToast({
        tone: "info",
        text: "已按权限读取完整联系方式，该查阅操作已记入审计日志。",
      });
    } catch (error) {
      setToast({
        tone: "error",
        text: formatSafeHomeError(error, "联系方式读取失败。"),
      });
    } finally {
      setActionBusy(false);
    }
  }

  async function handleCopyContact(contact: string) {
    try {
      await navigator.clipboard.writeText(contact);
      setToast({ tone: "success", text: "已复制联系方式到剪贴板。" });
    } catch {
      setToast({ tone: "error", text: "当前浏览器未允许自动复制，请手动选中号码复制。" });
    }
  }

  async function handleAcknowledge(requestId: string) {
    setActionBusy(true);
    try {
      await api.acknowledgeSupervisionRequest(requestId);
      setToast({ tone: "success", text: "已确认接单处理。" });
      await loadSupervisionRequests(statusFilter, requestId, true);
    } catch (error) {
      setToast({
        tone: "error",
        text: formatSafeHomeError(error, "接单失败，请稍后重试。"),
      });
    } finally {
      setActionBusy(false);
    }
  }

  async function handleReply(requestId: string) {
    if (!replyDraft.trim()) {
      setToast({ tone: "error", text: "请先输入要发送给参与者的人工回复内容。" });
      return;
    }
    setActionBusy(true);
    try {
      await api.replySupervisionRequest(requestId, replyDraft.trim());
      setToast({ tone: "success", text: "已保存人工回复并同步至参与者消息中心。" });
      await loadSupervisionRequests(statusFilter, requestId, true);
    } catch (error) {
      setToast({
        tone: "error",
        text: formatSafeHomeError(error, "发送回复失败，请稍后重试。"),
      });
    } finally {
      setActionBusy(false);
    }
  }

  async function handleResolve(requestId: string) {
    setActionBusy(true);
    setConfirmResolveOpen(false);
    try {
      await api.resolveSupervisionRequest(requestId, resolutionCode);
      setToast({
        tone: "success",
        text: `该督导请求已标记结案（${displayResolution(resolutionCode)}）。`,
      });
      await loadSupervisionRequests(statusFilter, requestId, true);
    } catch (error) {
      setToast({
        tone: "error",
        text: formatSafeHomeError(error, "结案操作失败，请稍后重试。"),
      });
    } finally {
      setActionBusy(false);
    }
  }

  function appendReplyTemplate(templateText: string) {
    setReplyDraft((prev) => {
      const next = prev.trim() ? `${prev.trim()}\n\n${templateText}` : templateText;
      return next.slice(0, 2000);
    });
  }

  const isClosed = selectedRequest ? ["resolved", "closed", "transferred"].includes(selectedRequest.status) : false;
  const selectedPriority = selectedRequest ? resolvePriorityMeta(selectedRequest) : null;
  const selectedSla = selectedRequest ? resolveSlaMeta(selectedRequest.due_at, isClosed) : null;
  const selectedSourceHref = selectedRequest ? resolveSourceHref(selectedRequest) : null;
  const revealedContact = selectedRequest ? revealedContacts[selectedRequest.id] : "";

  return (
    <section className="dashboardShell recordWorkspacePage" aria-label="人工督导工作台">
      <PageHeader className="dashboardHeader">
        <div>
          <h1>督导工作台</h1>
          <p className="summary">查看参与者提交的人工支持请求，按优先级与 SLA 时效完成接单确认、补充回复与结案归档。</p>
        </div>
        <div className="dashboardActions">
          <a className="secondaryButton" href="/dashboard">
            返回总览
          </a>
          {canHandleSupervision ? (
            <button
              className="primaryButton"
              type="button"
              onClick={() => void loadSupervisionRequests(statusFilter)}
              disabled={status === "loading"}
            >
              {status === "loading" ? "同步中..." : "刷新列表"}
            </button>
          ) : null}
        </div>
      </PageHeader>

      {!canHandleSupervision ? (
        <section className="guidanceBox">
          <h2>当前账号权限说明</h2>
          <p>人工督导工作台涉及参与者联系信息与跟进回复，仅对督导与管理员账号开放。如需处理，请切换督导或管理员账号登录。</p>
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

          <div className="metricGrid" aria-label="督导请求概况">
            <MetricCard label="全部请求" value={counts.total} sublabel="全局实时总数" />
            <MetricCard label="待处理" value={counts.pending} sublabel={`已接单 ${counts.claimed} 条`} />
            <MetricCard label="高风险优先" value={counts.high_priority} sublabel="含高危与紧急优先级" />
            <MetricCard
              label="已回复 / 已结案"
              value={counts.replied + counts.closed}
              sublabel={`已回复 ${counts.replied} / 已结案 ${counts.closed}`}
            />
          </div>

          <div className="wbToolbar wbToolbar--split" aria-label="督导筛选工具栏">
            <div className="wbSegmented" role="group" aria-label="按处理状态筛选">
              {[
                { value: "", label: "全部", count: counts.total },
                { value: "pending", label: "待处理", count: counts.pending },
                { value: "acknowledged", label: "已接单", count: counts.claimed },
                { value: "replied", label: "已回复", count: counts.replied },
                { value: "resolved", label: "已结案", count: counts.closed },
              ].map((opt) => (
                <button
                  key={opt.value || "all"}
                  type="button"
                  aria-pressed={statusFilter === opt.value}
                  className={`wbSegmentedBtn ${statusFilter === opt.value ? "isActive" : ""}`}
                  onClick={() => setStatusFilter(opt.value)}
                >
                  <span>{opt.label}</span>
                  <span className="wbSegmentedCount">{opt.count}</span>
                </button>
              ))}
            </div>

            <div className="wbToolbarGroup">
              <button
                type="button"
                className="wbToggleChip"
                aria-pressed={highRiskOnly}
                onClick={() => setHighRiskOnly((prev) => !prev)}
              >
                <span className="wbDot wbDot--high" aria-hidden="true" />
                <span>仅看高风险优先</span>
              </button>
              <div className="wbSearchBox">
                <input
                  value={keyword}
                  onChange={(event) => setKeyword(event.target.value)}
                  placeholder="搜索参与者、说明或来源"
                  aria-label="搜索督导请求"
                />
                {keyword ? (
                  <button
                    type="button"
                    className="wbSearchClear"
                    aria-label="清空搜索"
                    onClick={() => setKeyword("")}
                  >
                    ×
                  </button>
                ) : null}
              </div>
            </div>
          </div>

          <div className="wbSplitLayout">
            <section className="wbPane" aria-label="督导请求列表">
              <div className="wbPaneHeader">
                <h2>请求列表</h2>
                <span className="countBadge wbTabular">{filteredRequests.length} 条</span>
              </div>

              {filteredRequests.length === 0 ? (
                <div className="emptyState">
                  {status === "loading" ? "正在读取督导请求..." : "当前筛选条件下没有待查看的人工支持请求。"}
                </div>
              ) : (
                <div className="wbListScroll">
                  {filteredRequests.map((item) => {
                    const pMeta = resolvePriorityMeta(item);
                    const rowClosed = ["resolved", "closed", "transferred"].includes(item.status);
                    const sla = resolveSlaMeta(item.due_at, rowClosed);
                    return (
                      <button
                        className={`wbListRow ${selectedRequest?.id === item.id ? "isActive" : ""}`}
                        key={item.id}
                        type="button"
                        onClick={() => setSelectedId(item.id)}
                      >
                        <div className="wbListRowTop">
                          <span className="wbListRowTitle">
                            <span className={pMeta.dotClass} aria-hidden="true" />
                            <span>{displaySupervisionStatus(item.status)}</span>
                          </span>
                          <div className="wbPillGroup">
                            {pMeta.isHigh ? <span className={pMeta.pillClass}>{pMeta.label}</span> : null}
                            {sla ? <span className={sla.pillClass}>{sla.label}</span> : null}
                          </div>
                        </div>
                        <p className="wbListRowExcerpt">{item.message || "未填写说明"}</p>
                        <div className="wbListRowMeta">
                          <span>
                            {participantLabel(item)} / {displayRisk(item.risk_level)}
                          </span>
                          <span>{formatCompactTime(item.created_at)}</span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </section>

            <section className="wbPane wbPaneSticky" aria-label="督导请求详情">
              <div className="wbPaneHeader">
                <h2>请求详情与处置</h2>
                {selectedRequest ? (
                  <div className="wbPillGroup">
                    {selectedPriority ? (
                      <span className={selectedPriority.pillClass}>
                        <span className={selectedPriority.dotClass} aria-hidden="true" />
                        {selectedPriority.label}
                      </span>
                    ) : null}
                    {selectedSla ? <span className={selectedSla.pillClass}>{selectedSla.label}</span> : null}
                    <span className="countBadge">{displaySupervisionStatus(selectedRequest.status)}</span>
                  </div>
                ) : null}
              </div>

              {selectedRequest ? (
                <div className="detailContent">
                  <DetailSection title="请求内容">
                    <div className="detailRow">
                      <span className="detailLabel">参与者</span>
                      <span className="detailValue">
                        {participantLabel(selectedRequest)}
                        {selectedRequest.user_id ? (
                          <span className="wbMono muted" style={{ marginLeft: "8px", fontSize: "12.5px" }}>
                            尾号 {selectedRequest.user_id.slice(-6)}
                          </span>
                        ) : null}
                      </span>
                    </div>
                    <div className="detailRow">
                      <span className="detailLabel">关联来源</span>
                      <span className="detailValue">
                        {selectedSourceHref ? (
                          <a className="textLink" href={selectedSourceHref}>
                            {selectedRequest.source_title || "查看关联原始记录"}
                          </a>
                        ) : (
                          selectedRequest.source_title || "直接提交"
                        )}
                      </span>
                    </div>
                    <DetailRow label="提交说明" value={selectedRequest.message} />
                    <DetailRow label="风险等级" value={displayRisk(selectedRequest.risk_level)} />
                    <DetailRow label="风险备注" value={selectedRequest.risk_hint} />
                    <div className="detailRow">
                      <span className="detailLabel">联系方式</span>
                      <span className="detailValue" style={{ display: "inline-flex", flexWrap: "wrap", gap: "8px", alignItems: "center" }}>
                        <span className="wbMono">
                          {revealedContact || selectedRequest.contact_masked || "未填写"}
                        </span>
                        {selectedRequest.contact_masked && !revealedContact ? (
                          <button
                            type="button"
                            className="rdStatusActionBtn"
                            disabled={actionBusy}
                            onClick={() => void handleRevealContact(selectedRequest.id)}
                          >
                            查阅完整号码
                          </button>
                        ) : null}
                        {revealedContact && revealedContact !== "未留联系方式" ? (
                          <button
                            type="button"
                            className="rdStatusActionBtn"
                            onClick={() => void handleCopyContact(revealedContact)}
                          >
                            复制号码
                          </button>
                        ) : null}
                      </span>
                    </div>
                  </DetailSection>

                  <DetailSection title="处理进度与时效">
                    <DetailRow label="提交时间" value={formatDateTime(selectedRequest.created_at)} tabular />
                    {selectedRequest.due_at ? (
                      <DetailRow label="SLA 响应截止" value={formatDateTime(selectedRequest.due_at)} tabular />
                    ) : null}
                    <DetailRow label="接单时间" value={formatDateTime(selectedRequest.acknowledged_at)} tabular />
                    <DetailRow label="回复时间" value={formatDateTime(selectedRequest.replied_at)} tabular />
                    <DetailRow label="结案时间" value={formatDateTime(selectedRequest.resolved_at)} tabular />
                  </DetailSection>

                  <div className="wbSoftBand" aria-label="督导回复与结案">
                    <h3 className="wbDetailBlockTitle">人工处置</h3>
                    {!isClosed ? (
                      <div style={{ display: "grid", gap: "12px" }}>
                        {selectedRequest.status === "pending" ? (
                          <div className="dashboardActions">
                            <button
                              type="button"
                              className="wbTonalBtn"
                              disabled={actionBusy}
                              onClick={() => void handleAcknowledge(selectedRequest.id)}
                            >
                              确认接单
                            </button>
                          </div>
                        ) : null}

                        <div style={{ display: "grid", gap: "6px" }}>
                          <div className="wbFieldHeader">
                            <span>补充反馈（发送后参与者可在消息中心看到）</span>
                            <span className="wbCharCount">{replyDraft.length} / 2000</span>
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
                            rows={4}
                            value={replyDraft}
                            maxLength={2000}
                            onChange={(event) => setReplyDraft(event.target.value)}
                            placeholder="输入温和、具体的人工支持回复内容..."
                            aria-label="补充反馈正文"
                          />
                        </div>

                        <div className="dashboardActions">
                          <button
                            type="button"
                            className="wbTonalBtn"
                            disabled={actionBusy || !replyDraft.trim()}
                            onClick={() => void handleReply(selectedRequest.id)}
                          >
                            {actionBusy ? "提交中..." : "发送人工回复"}
                          </button>
                        </div>

                        <div
                          style={{
                            display: "grid",
                            gap: "10px",
                            borderTop: "1px solid #dfe8e2",
                            paddingTop: "12px",
                          }}
                        >
                          <div style={{ display: "flex", flexWrap: "wrap", gap: "10px", alignItems: "flex-end" }}>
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
                                  onClick={() => void handleResolve(selectedRequest.id)}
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
                      <div style={{ display: "grid", gap: "6px" }}>
                        <DetailRow label="已发回复" value={selectedRequest.supervisor_reply} />
                        <DetailRow label="结案结论" value={displayResolution(selectedRequest.resolution_code)} />
                      </div>
                    )}
                  </div>
                </div>
              ) : (
                <div className="emptyState">从左侧选择一条请求查看详情并进行处置。</div>
              )}
            </section>
          </div>
        </>
      )}
    </section>
  );
}

function MetricCard({ label, value, sublabel }: { label: string; value: number; sublabel?: string }) {
  return (
    <article className="metricCard">
      <span>{label}</span>
      <strong className="wbTabular">{value}</strong>
      {sublabel ? <span className="wbMetricSub">{sublabel}</span> : null}
    </article>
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
