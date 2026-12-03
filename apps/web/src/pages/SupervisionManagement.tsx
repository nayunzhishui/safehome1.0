import { PageHeader, DetailSection } from "../components/WebUi";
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
  source_title?: string | null;
};

const api = new SafeHomeApiClient();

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

function displayText(value?: string | number | null) {
  if (value === undefined || value === null || value === "") return "未填写";
  return String(value);
}

function participantLabel(item: StaffSupervisionItem): string {
  if (item.participant_nickname) return item.participant_nickname;
  return item.user_id ? `参与者 ${item.user_id.slice(-6)}` : "匿名参与者";
}

export function SupervisionManagement() {
  const currentUser = getStoredAuthUser();
  const canHandleSupervision = ["supervisor", "admin"].includes(currentUser?.role || "");

  const [status, setStatus] = useState<LoadStatus>("loading");
  const [message, setMessage] = useState("正在读取督导支持请求...");
  const [requests, setRequests] = useState<StaffSupervisionItem[]>([]);
  const [selectedId, setSelectedId] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [replyDraft, setReplyDraft] = useState("");
  const [resolutionCode, setResolutionCode] = useState("support_completed");
  const [revealedContacts, setRevealedContacts] = useState<Record<string, string>>({});
  const [actionBusy, setActionBusy] = useState(false);

  async function loadSupervisionRequests(nextStatus = statusFilter, preferredId = "") {
    if (!canHandleSupervision) {
      setStatus("success");
      setMessage("人工督导工作台仅对督导与管理员开放。");
      return;
    }
    setStatus("loading");
    setMessage("正在读取督导支持请求...");
    try {
      const result = await api.listSupervisionRequests({
        status: nextStatus || undefined,
        limit: 150,
      });
      setRequests(result.items);
      const nextSelected =
        preferredId && result.items.some((item) => item.id === preferredId)
          ? preferredId
          : result.items.some((item) => item.id === selectedId)
            ? selectedId
            : result.items[0]?.id || "";
      setSelectedId(nextSelected);
      setStatus("success");
      setMessage(
        result.items.length > 0 ? `已读取 ${result.total} 条督导请求。` : "当前筛选条件下没有督导请求。",
      );
    } catch (error) {
      setStatus("error");
      setMessage(formatSafeHomeError(error, "督导请求读取失败，请确认账号权限。"));
    }
  }

  useEffect(() => {
    void loadSupervisionRequests(statusFilter);
  }, [statusFilter, canHandleSupervision]);

  const selectedRequest = useMemo(
    () => requests.find((item) => item.id === selectedId) ?? requests[0],
    [requests, selectedId],
  );

  useEffect(() => {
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
      setMessage("已按权限读取联系方式，该查阅操作已记入审计日志。");
    } catch (error) {
      setStatus("error");
      setMessage(formatSafeHomeError(error, "联系方式读取失败。"));
    } finally {
      setActionBusy(false);
    }
  }

  async function handleAcknowledge(requestId: string) {
    setActionBusy(true);
    try {
      await api.acknowledgeSupervisionRequest(requestId);
      setMessage("已确认接单处理。");
      await loadSupervisionRequests(statusFilter, requestId);
    } catch (error) {
      setStatus("error");
      setMessage(formatSafeHomeError(error, "接单失败，请稍后重试。"));
    } finally {
      setActionBusy(false);
    }
  }

  async function handleReply(requestId: string) {
    if (!replyDraft.trim()) {
      setMessage("请先输入要发送给参与者的人工回复内容。");
      return;
    }
    setActionBusy(true);
    try {
      await api.replySupervisionRequest(requestId, replyDraft.trim());
      setMessage("已保存人工回复并同步至参与者消息中心。");
      await loadSupervisionRequests(statusFilter, requestId);
    } catch (error) {
      setStatus("error");
      setMessage(formatSafeHomeError(error, "发送回复失败，请稍后重试。"));
    } finally {
      setActionBusy(false);
    }
  }

  async function handleResolve(requestId: string) {
    setActionBusy(true);
    try {
      await api.resolveSupervisionRequest(requestId, resolutionCode);
      setMessage("该督导请求已标记结案。");
      await loadSupervisionRequests(statusFilter, requestId);
    } catch (error) {
      setStatus("error");
      setMessage(formatSafeHomeError(error, "结案操作失败，请稍后重试。"));
    } finally {
      setActionBusy(false);
    }
  }

  const isClosed = selectedRequest ? ["resolved", "closed"].includes(selectedRequest.status) : false;

  return (
    <section className="dashboardShell recordWorkspacePage" aria-label="人工督导工作台">
      <PageHeader className="dashboardHeader">
        <div>
          <h1>督导工作台</h1>
          <p className="summary">查看参与者提交的人工支持请求，完成接单确认、撰写补充回复并记录结案结果。</p>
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
          {message ? <div className={`status ${status}`}>{message}</div> : null}

          <div className="metricGrid" aria-label="督导请求概况">
            <MetricCard label="全部请求" value={requests.length} />
            <MetricCard label="待处理" value={requests.filter((item) => item.status === "pending").length} />
            <MetricCard label="高风险优先" value={requests.filter((item) => item.risk_level === "high").length} />
            <MetricCard
              label="已回复 / 已结案"
              value={requests.filter((item) => ["replied", "resolved", "closed"].includes(item.status)).length}
            />
          </div>

          <div className="privacyReviewToolbar" aria-label="按状态筛选">
            <label>
              处理状态
              <select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)}>
                <option value="">全部状态</option>
                <option value="pending">待处理</option>
                <option value="acknowledged">已接单</option>
                <option value="replied">已回复</option>
                <option value="resolved">已结案</option>
              </select>
            </label>
          </div>

          <div className="dashboardGrid goalsGrid">
            <section className="listPanel" aria-label="督导请求列表">
              <div className="sectionTitleRow">
                <h2>请求列表</h2>
                <span className="countBadge">{requests.length} 条</span>
              </div>

              {requests.length === 0 ? (
                <div className="emptyState">
                  {status === "loading" ? "正在读取督导请求..." : "当前没有待查看的人工支持请求。"}
                </div>
              ) : (
                <div className="recordList">
                  {requests.map((item) => (
                    <button
                      className={`recordItem ${selectedRequest?.id === item.id ? "active" : ""}`}
                      key={item.id}
                      type="button"
                      onClick={() => setSelectedId(item.id)}
                    >
                      <span className="recordScene">
                        {displayStatus(item.status)}（{displayRisk(item.risk_level)}）
                      </span>
                      <span className="recordDescription">{item.message || "未填写说明"}</span>
                      <span className="recordMeta">
                        {participantLabel(item)} / {formatDateTime(item.created_at)}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </section>

            <section className="detailPanel" aria-label="督导请求详情">
              <div className="sectionTitleRow">
                <h2>请求详情与处置</h2>
                {selectedRequest ? <span className="countBadge">{displayStatus(selectedRequest.status)}</span> : null}
              </div>

              {selectedRequest ? (
                <div className="detailContent">
                  <DetailSection title="请求内容">
                    <DetailRow label="参与者" value={participantLabel(selectedRequest)} />
                    <DetailRow label="关联来源" value={selectedRequest.source_title || "直接提交"} />
                    <DetailRow label="提交说明" value={selectedRequest.message} />
                    <DetailRow label="风险等级" value={displayRisk(selectedRequest.risk_level)} />
                    <DetailRow label="风险备注" value={selectedRequest.risk_hint} />
                    <div className="detailRow">
                      <span className="detailLabel">联系方式</span>
                      <span className="detailValue" style={{ display: "inline-flex", gap: "10px", alignItems: "center" }}>
                        <span>{revealedContacts[selectedRequest.id] || selectedRequest.contact_masked || "未填写"}</span>
                        {selectedRequest.contact_masked && !revealedContacts[selectedRequest.id] ? (
                          <button
                            type="button"
                            className="rdStatusActionBtn"
                            disabled={actionBusy}
                            onClick={() => void handleRevealContact(selectedRequest.id)}
                          >
                            查阅完整号码
                          </button>
                        ) : null}
                      </span>
                    </div>
                  </DetailSection>

                  <DetailSection title="处理进度">
                    <DetailRow label="提交时间" value={formatDateTime(selectedRequest.created_at)} />
                    <DetailRow label="接单时间" value={formatDateTime(selectedRequest.acknowledged_at)} />
                    <DetailRow label="回复时间" value={formatDateTime(selectedRequest.replied_at)} />
                    <DetailRow label="结案时间" value={formatDateTime(selectedRequest.resolved_at)} />
                  </DetailSection>

                  <section className="guidanceBox" aria-label="督导回复与结案">
                    <h3>人工处置</h3>
                    {!isClosed ? (
                      <div style={{ display: "grid", gap: "12px", marginTop: "8px" }}>
                        <div className="dashboardActions">
                          {selectedRequest.status === "pending" ? (
                            <button
                              type="button"
                              className="secondaryButton"
                              disabled={actionBusy}
                              onClick={() => void handleAcknowledge(selectedRequest.id)}
                            >
                              确认接单
                            </button>
                          ) : null}
                        </div>
                        <label className="workItemField">
                          <span>补充反馈（发送后参与者可在消息中心看到）</span>
                          <textarea
                            rows={4}
                            value={replyDraft}
                            maxLength={2000}
                            onChange={(event) => setReplyDraft(event.target.value)}
                            placeholder="输入温和、具体的人工支持回复内容..."
                          />
                        </label>
                        <div className="dashboardActions">
                          <button
                            type="button"
                            className="primaryButton"
                            disabled={actionBusy || !replyDraft.trim()}
                            onClick={() => void handleReply(selectedRequest.id)}
                          >
                            {actionBusy ? "提交中..." : "发送人工回复"}
                          </button>
                        </div>
                        <div style={{ display: "flex", flexWrap: "wrap", gap: "10px", alignItems: "flex-end", borderTop: "1px solid #e4eae6", paddingTop: "12px" }}>
                          <label className="tokenField" style={{ margin: 0, flex: "1 1 200px" }}>
                            结案结论
                            <select value={resolutionCode} onChange={(event) => setResolutionCode(event.target.value)}>
                              <option value="support_completed">已完成补充支持</option>
                              <option value="referred_offline">已协助转介线下专业资源</option>
                              <option value="participant_no_response">回访期满暂未收到进一步补充</option>
                              <option value="duplicate_request">重复提交已合并</option>
                            </select>
                          </label>
                          <button
                            type="button"
                            className="secondaryButton"
                            disabled={actionBusy}
                            onClick={() => void handleResolve(selectedRequest.id)}
                          >
                            标记结案
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div style={{ display: "grid", gap: "8px", marginTop: "8px" }}>
                        <DetailRow label="已发回复" value={selectedRequest.supervisor_reply} />
                        <DetailRow label="结案记录" value={selectedRequest.resolution_code || "已结案"} />
                      </div>
                    )}
                  </section>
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

function MetricCard({ label, value }: { label: string; value: number }) {
  return (
    <article className="metricCard">
      <span>{label}</span>
      <strong>{value}</strong>
    </article>
  );
}

function DetailRow({ label, value }: { label: string; value?: string | number | null }) {
  return (
    <div className="detailRow">
      <span className="detailLabel">{label}</span>
      <span className="detailValue">{displayText(value)}</span>
    </div>
  );
}
