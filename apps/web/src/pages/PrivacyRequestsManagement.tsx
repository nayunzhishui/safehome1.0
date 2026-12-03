import { PageHeader } from "../components/WebUi";
import { useEffect, useMemo, useState } from "react";

import { getStoredAuthUser } from "../services/authState";
import { formatSafeHomeError, safeHomeApi } from "../services/safehomeApi";
import { displayActorRole } from "../utils/displayLabels";
import type {
  PrivacyHandlingScope,
  PrivacyRequestStatus,
  PrivacyReviewAction,
  PrivacyReviewDetail,
  PrivacyReviewRequest,
  PrivacyScopePreview,
} from "../../../../shared/types/api";

const STATUS_LABELS: Record<PrivacyRequestStatus, string> = {
  pending: "待处理",
  processing: "核对中",
  completed: "已完成",
  rejected: "未执行",
  cancelled: "已取消",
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

function formatTime(value?: string | null) {
  if (!value) return "未记录";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString("zh-CN");
}

function shortParticipant(userId?: string | null) {
  if (!userId) return "匿名参与者";
  return `参与者 ${userId.slice(-6)}`;
}

function idempotencyKey(requestId: string, action: string) {
  const random =
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random()}`;
  return `privacy-${requestId}-${action}-${random}`;
}

export function PrivacyRequestsManagement() {
  const currentUser = getStoredAuthUser();
  const canHandlePrivacy = ["supervisor", "admin"].includes(currentUser?.role || "");

  const [statusFilter, setStatusFilter] = useState<PrivacyRequestStatus | "">("");
  const [items, setItems] = useState<PrivacyReviewRequest[]>([]);
  const [selected, setSelected] = useState<PrivacyReviewDetail | null>(null);
  const [selectedId, setSelectedId] = useState("");
  const [selectedScopes, setSelectedScopes] = useState<PrivacyHandlingScope[]>([]);
  const [note, setNote] = useState("");
  const [message, setMessage] = useState("正在读取隐私申请...");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [preview, setPreview] = useState<PrivacyScopePreview | null>(null);

  const selectedRequest = selected?.request;
  const canStart = selectedRequest?.status === "pending";
  const canReturn = selectedRequest?.status === "processing";
  const canReject = selectedRequest?.status === "pending" || selectedRequest?.status === "processing";
  const availableScopes = useMemo(
    () => selected?.allowed_scopes || (Object.keys(SCOPE_LABELS) as PrivacyHandlingScope[]),
    [selected],
  );

  async function loadList(preferredId = "") {
    if (!canHandlePrivacy) {
      setLoading(false);
      setMessage("隐私申请处理工作台仅对管理员与督导账号开放。");
      return;
    }
    setLoading(true);
    try {
      const result = await safeHomeApi.listPrivacyRequestsForReview({
        status: statusFilter || undefined,
        page: 1,
        page_size: 100,
      });
      setItems(result.items);
      const nextId =
        preferredId ||
        (result.items.some((item) => item.id === selectedId) ? selectedId : result.items[0]?.id || "");
      setSelectedId(nextId);
      if (nextId) {
        const detail = await safeHomeApi.getPrivacyRequestForReview(nextId);
        setSelected(detail);
        setSelectedScopes(detail.request.handling_scope || []);
        setPreview(null);
      } else {
        setSelected(null);
        setSelectedScopes([]);
      }
      setMessage(result.items.length ? `已读取 ${result.total} 条隐私申请。` : "当前筛选条件下没有隐私申请。");
    } catch (error) {
      setSelected(null);
      setMessage(formatSafeHomeError(error, "隐私申请暂时无法读取。"));
    } finally {
      setLoading(false);
    }
  }

  async function openRequest(requestId: string) {
    setSelectedId(requestId);
    setLoading(true);
    try {
      const detail = await safeHomeApi.getPrivacyRequestForReview(requestId);
      setSelected(detail);
      setSelectedScopes(detail.request.handling_scope || []);
      setPreview(null);
      setNote("");
      setMessage("已加载申请详情并记录查阅审计。");
    } catch (error) {
      setMessage(formatSafeHomeError(error, "申请详情暂时无法读取。"));
    } finally {
      setLoading(false);
    }
  }

  async function transition(action: PrivacyReviewAction) {
    if (!selectedRequest || saving) return;
    if (action === "start_processing" && !selectedScopes.length) {
      setMessage("开始核对前，请至少勾选一个处理范围。");
      return;
    }
    if ((action === "reject" || action === "return_to_pending") && !note.trim()) {
      setMessage("退回或记录为未执行时，请填写处理说明。");
      return;
    }
    setSaving(true);
    try {
      const detail = await safeHomeApi.transitionPrivacyRequest(selectedRequest.id, {
        action,
        scope: selectedScopes,
        note: note.trim(),
        idempotency_key: idempotencyKey(selectedRequest.id, action),
      });
      setSelected(detail);
      setSelectedScopes(detail.request.handling_scope || []);
      setNote("");
      setMessage(
        action === "start_processing"
          ? "申请已领取，核对范围已锁定。"
          : action === "reject"
            ? "申请已记录为未执行。"
            : "申请已退回待处理队列。",
      );
      await loadList(selectedRequest.id);
    } catch (error) {
      setMessage(formatSafeHomeError(error, "隐私申请状态未更新。"));
    } finally {
      setSaving(false);
    }
  }

  function toggleScope(scope: PrivacyHandlingScope) {
    setSelectedScopes((current) =>
      current.includes(scope) ? current.filter((item) => item !== scope) : [...current, scope],
    );
  }

  async function loadPreview() {
    if (!selectedRequest || selectedRequest.status !== "processing") return;
    setSaving(true);
    try {
      const result = await safeHomeApi.previewPrivacyRequest(selectedRequest.id);
      setPreview(result);
      setMessage(`已生成影响范围预览：预计涉及 ${result.total_affected} 条记录。`);
    } catch (error) {
      setPreview(null);
      setMessage(formatSafeHomeError(error, "范围预览暂时无法生成。"));
    } finally {
      setSaving(false);
    }
  }

  async function runExecution(dryRun: boolean) {
    if (!selectedRequest || !preview || saving) return;
    if (
      !dryRun &&
      !window.confirm("此操作将正式执行删除或匿名化且不可逆。仅当策略开关与双人审批均满足时才会执行。确认继续？")
    ) {
      return;
    }
    setSaving(true);
    try {
      const result = await safeHomeApi.executePrivacyRequest(selectedRequest.id, {
        dry_run: dryRun,
        expected_version: preview.request_version,
        idempotency_key: idempotencyKey(selectedRequest.id, dryRun ? "dry-run" : "execute"),
      });
      const completionMessage = dryRun
        ? `演练预演完成：预计影响 ${result.result.would_affect ?? preview.total_affected} 条记录，未修改任何数据。`
        : `正式执行完成，证明校验码：${result.execution.proof_hash || "已存档"}`;
      await loadList(selectedRequest.id);
      setMessage(completionMessage);
    } catch (error) {
      setMessage(formatSafeHomeError(error, dryRun ? "演练预演失败，数据未修改。" : "正式执行未通过审批条件或已回滚。"));
    } finally {
      setSaving(false);
    }
  }

  async function approveExecution() {
    if (!selectedRequest || !preview || saving) return;
    setSaving(true);
    try {
      await safeHomeApi.approvePrivacyExecution(selectedRequest.id, {
        scope_hash: preview.scope_hash,
        policy_version: preview.policy_version,
        idempotency_key: idempotencyKey(selectedRequest.id, "approve"),
      });
      setMessage("已记录本人对当前范围与保留策略的审批意见。");
      await openRequest(selectedRequest.id);
    } catch (error) {
      setMessage(formatSafeHomeError(error, "审批记录保存失败。"));
    } finally {
      setSaving(false);
    }
  }

  useEffect(() => {
    void loadList();
  }, [statusFilter, canHandlePrivacy]);

  return (
    <section className="dashboardShell privacyReviewShell recordWorkspacePage" aria-label="隐私申请处理">
      <PageHeader className="dashboardHeader privacyReviewHeader">
        <div>
          <h1>隐私申请处理</h1>
          <p className="summary">按「领取核对 → 生成影响范围预览 → 演练预演 → 双人审批与正式执行」流程处理数据删除或撤回申请。</p>
        </div>
        <div className="dashboardActions">
          <a className="secondaryButton" href="/dashboard">
            返回总览
          </a>
          {canHandlePrivacy ? (
            <button className="primaryButton" type="button" onClick={() => void loadList()} disabled={loading}>
              {loading ? "同步中..." : "刷新列表"}
            </button>
          ) : null}
        </div>
      </PageHeader>

      {!canHandlePrivacy ? (
        <section className="guidanceBox">
          <h2>当前账号权限说明</h2>
          <p>隐私删除与匿名化审批仅对管理员与督导账号开放。如需查看或处理隐私申请，请使用管理员或督导账号登录。</p>
        </section>
      ) : (
        <>
          <div
            className={`status ${message.includes("无法") || message.includes("失败") ? "error" : ""}`}
            role="status"
            aria-live="polite"
          >
            {message}
          </div>

          <div className="privacyReviewToolbar">
            <label>
              申请状态
              <select
                value={statusFilter}
                onChange={(event) => setStatusFilter(event.target.value as PrivacyRequestStatus | "")}
              >
                <option value="">全部状态</option>
                {(Object.keys(STATUS_LABELS) as PrivacyRequestStatus[]).map((statusKey) => (
                  <option value={statusKey} key={statusKey}>
                    {STATUS_LABELS[statusKey]}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="privacyReviewWorkspace">
            <aside className="privacyRequestList" aria-label="隐私申请列表">
              {items.length ? (
                items.map((item) => (
                  <button
                    type="button"
                    className={`privacyRequestRow ${selectedId === item.id ? "active" : ""}`}
                    key={item.id}
                    onClick={() => void openRequest(item.id)}
                  >
                    <span className={`privacyStatus privacyStatus--${item.status}`}>{STATUS_LABELS[item.status]}</span>
                    <strong>{shortParticipant(item.user_id)}</strong>
                    <small>提交于 {formatTime(item.created_at)}</small>
                    {item.handled_by ? <small>当前负责人已领取</small> : <small>尚未领取</small>}
                  </button>
                ))
              ) : (
                <div className="privacyEmpty">当前筛选条件下没有隐私申请。</div>
              )}
            </aside>

            <section className="privacyCaseFile" aria-label="隐私申请详情">
              {selectedRequest ? (
                <>
                  <div className="privacyCaseHeading">
                    <div>
                      <span className={`privacyStatus privacyStatus--${selectedRequest.status}`}>
                        {STATUS_LABELS[selectedRequest.status]}
                      </span>
                      <h2>申请单 {selectedRequest.id.slice(-8)}</h2>
                      <p>
                        {shortParticipant(selectedRequest.user_id)}，最近更新 {formatTime(selectedRequest.updated_at)}
                      </p>
                    </div>
                    <span className="countBadge">第 {selectedRequest.version} 版</span>
                  </div>

                  <div className="privacyReasonBox">
                    <strong>参与者说明</strong>
                    <p>{selectedRequest.reason || "参与者未填写补充说明。"}</p>
                  </div>

                  <fieldset className="privacyScopeFieldset" disabled={!canStart || saving}>
                    <legend>本次核对范围</legend>
                    <p>勾选需要纳入影响预览与受控执行的数据模块。</p>
                    <div className="privacyScopeGrid">
                      {availableScopes.map((scope) => (
                        <label className={selectedScopes.includes(scope) ? "selected" : ""} key={scope}>
                          <input
                            type="checkbox"
                            checked={selectedScopes.includes(scope)}
                            onChange={() => toggleScope(scope)}
                          />
                          <span>{SCOPE_LABELS[scope]}</span>
                        </label>
                      ))}
                    </div>
                  </fieldset>

                  <label className="privacyNoteField">
                    处理说明
                    <textarea
                      value={note}
                      maxLength={1000}
                      onChange={(event) => setNote(event.target.value)}
                      placeholder="记录核查依据、需补充的材料或退回原因。"
                    />
                  </label>

                  <div className="privacyActionBar">
                    {canStart ? (
                      <button
                        className="primaryButton"
                        type="button"
                        disabled={saving}
                        onClick={() => void transition("start_processing")}
                      >
                        领取并开始核对
                      </button>
                    ) : null}
                    {canReturn ? (
                      <button
                        className="secondaryButton"
                        type="button"
                        disabled={saving}
                        onClick={() => void transition("return_to_pending")}
                      >
                        退回待处理
                      </button>
                    ) : null}
                    {canReject ? (
                      <button
                        className="dangerButton"
                        type="button"
                        disabled={saving}
                        onClick={() => void transition("reject")}
                      >
                        记录为未执行
                      </button>
                    ) : null}
                  </div>

                  {selectedRequest.status === "processing" ? (
                    <section className="privacyExecutionPanel" aria-label="删除范围预览与受控执行">
                      <div className="privacyExecutionPanel__heading">
                        <div>
                          <h3>范围预览与受控执行</h3>
                          <p>先生成影响预览并完成演练预演；正式执行需通过保留策略校验与双人审批。</p>
                        </div>
                        <button
                          className="secondaryButton"
                          type="button"
                          disabled={saving}
                          onClick={() => void loadPreview()}
                        >
                          生成范围预览
                        </button>
                      </div>
                      {preview ? (
                        <>
                          <div className="privacyPreviewSummary">
                            <strong>{preview.total_affected}</strong>
                            <span>条记录可能受影响</span>
                            <small>
                              保留策略 {preview.policy_version}，审批状态 {preview.policy_approval_status}
                            </small>
                          </div>
                          <div className="privacyPreviewModules">
                            {preview.modules.map((module) => (
                              <article key={module.scope}>
                                <strong>{module.label}</strong>
                                <span>{module.count} 条</span>
                                <small>{module.tables.map((item) => `${item.table} ${item.count}`).join(" / ")}</small>
                              </article>
                            ))}
                          </div>
                          <div className="privacyRetainedBox">
                            <strong>依规保留的最小记录类别</strong>
                            {preview.retained_categories.map((item) => (
                              <p key={item.key}>
                                {item.label}：{item.method}（{item.legal_basis}）
                              </p>
                            ))}
                          </div>
                          <div className="privacyActionBar">
                            <button
                              className="secondaryButton"
                              type="button"
                              disabled={saving}
                              onClick={() => void runExecution(true)}
                            >
                              演练预演（不改数据）
                            </button>
                            <button
                              className="secondaryButton"
                              type="button"
                              disabled={saving}
                              onClick={() => void approveExecution()}
                            >
                              登记本人审批
                            </button>
                            <button
                              className="dangerButton"
                              type="button"
                              disabled={saving}
                              onClick={() => void runExecution(false)}
                            >
                              正式执行
                            </button>
                          </div>
                          <code className="privacyScopeHash">范围校验码：{preview.scope_hash}</code>
                        </>
                      ) : (
                        <p className="privacyExecutionBoundary">点击右上角「生成范围预览」即可核算本次受影响的数据明细。</p>
                      )}
                    </section>
                  ) : null}

                  <div className="privacyAuditTrail">
                    <h3>处理轨迹</h3>
                    {selected.actions.length ? (
                      selected.actions.map((action) => (
                        <article key={action.id}>
                          <span aria-hidden="true" />
                          <div>
                            <strong>
                              {STATUS_LABELS[action.from_status]} → {STATUS_LABELS[action.to_status]}
                            </strong>
                            <p>
                              {displayActorRole(action.actor_role)} / {formatTime(action.created_at)}
                            </p>
                            {action.note ? <p>{action.note}</p> : null}
                          </div>
                        </article>
                      ))
                    ) : (
                      <p>当前还没有处理记录。</p>
                    )}
                  </div>
                  {selected.approvals.length ? (
                    <p className="privacyExecutionBoundary">
                      当前范围已有 {selected.approvals.length} 名审核人员登记审批意见。
                    </p>
                  ) : null}
                  {selected.executions.length ? (
                    <p className="privacyExecutionBoundary">已留存 {selected.executions.length} 次预演或执行记录。</p>
                  ) : null}
                </>
              ) : (
                <div className="privacyEmpty">从左侧选择一条申请查看详情。</div>
              )}
            </section>
          </div>
        </>
      )}
    </section>
  );
}
