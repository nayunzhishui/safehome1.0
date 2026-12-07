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

interface PrivacyCounts {
  pending: number;
  processing: number;
  completed: number;
  rejected: number;
  cancelled: number;
  total: number;
}

interface ToastState {
  tone: "info" | "success" | "error";
  text: string;
}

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

const POLICY_APPROVAL_LABELS: Record<string, string> = {
  approved: "已批准",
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

const TABLE_CATEGORY_LABELS: Record<string, string> = {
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
  orders: "订单记录",
  refunds: "退款记录",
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
  if (!raw) return "待核对";
  return POLICY_APPROVAL_LABELS[raw] || "待核对";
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

function formatTime(value?: string | null) {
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

function formatCompactTime(value?: string | null) {
  if (!value) return "未记录";
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? value
    : date.toLocaleString("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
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
  const [keyword, setKeyword] = useState("");
  const [items, setItems] = useState<PrivacyReviewRequest[]>([]);
  const [counts, setCounts] = useState<PrivacyCounts>({
    pending: 0,
    processing: 0,
    completed: 0,
    rejected: 0,
    cancelled: 0,
    total: 0,
  });
  const [selected, setSelected] = useState<PrivacyReviewDetail | null>(null);
  const [selectedId, setSelectedId] = useState("");
  const [selectedScopes, setSelectedScopes] = useState<PrivacyHandlingScope[]>([]);
  const [note, setNote] = useState("");
  const [toast, setToast] = useState<ToastState | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [preview, setPreview] = useState<PrivacyScopePreview | null>(null);
  const [executeModalOpen, setExecuteModalOpen] = useState(false);
  const [confirmRequestCode, setConfirmRequestCode] = useState("");

  const selectedRequest = selected?.request;
  const isTerminal = Boolean(
    selectedRequest && ["completed", "rejected", "cancelled"].includes(selectedRequest.status),
  );
  const canStart = selectedRequest?.status === "pending";
  const canReturn = selectedRequest?.status === "processing";
  const canReject = selectedRequest?.status === "pending" || selectedRequest?.status === "processing";
  const availableScopes = useMemo(
    () => selected?.allowed_scopes || (Object.keys(SCOPE_LABELS) as PrivacyHandlingScope[]),
    [selected],
  );

  async function loadList(
    preferredId = "",
    options: { preservePreview?: boolean; silent?: boolean } = {},
  ) {
    if (!canHandlePrivacy) {
      setLoading(false);
      return;
    }
    setLoading(true);
    if (!options.silent) {
      setToast(null);
    }
    try {
      const result = await safeHomeApi.listPrivacyRequestsForReview({
        status: statusFilter || undefined,
        page: 1,
        page_size: 100,
      });
      setItems(result.items);
      if (result.counts) {
        setCounts({
          pending: Number(result.counts.pending ?? 0),
          processing: Number(result.counts.processing ?? 0),
          completed: Number(result.counts.completed ?? 0),
          rejected: Number(result.counts.rejected ?? 0),
          cancelled: Number(result.counts.cancelled ?? 0),
          total: Number(result.counts.total ?? result.total ?? result.items.length),
        });
      }
      const nextId =
        preferredId ||
        (result.items.some((item) => item.id === selectedId) ? selectedId : result.items[0]?.id || "");
      setSelectedId(nextId);
      if (nextId) {
        const detail = await safeHomeApi.getPrivacyRequestForReview(nextId);
        setSelected(detail);
        setSelectedScopes(detail.request.handling_scope || []);
        if (!options.preservePreview) {
          setPreview(null);
        }
      } else {
        setSelected(null);
        setSelectedScopes([]);
        setPreview(null);
      }
    } catch (error) {
      setSelected(null);
      setToast({
        tone: "error",
        text: formatSafeHomeError(error, "隐私申请暂时无法读取。"),
      });
    } finally {
      setLoading(false);
    }
  }

  async function openRequest(
    requestId: string,
    options: { preservePreview?: boolean; silent?: boolean } = {},
  ) {
    setSelectedId(requestId);
    setLoading(true);
    try {
      const detail = await safeHomeApi.getPrivacyRequestForReview(requestId);
      setSelected(detail);
      setSelectedScopes(detail.request.handling_scope || []);
      if (!options.preservePreview) {
        setPreview(null);
      }
      if (!options.silent) {
        setNote("");
        setToast({ tone: "info", text: "已加载申请详情并记录查阅审计。" });
      }
    } catch (error) {
      setToast({
        tone: "error",
        text: formatSafeHomeError(error, "申请详情暂时无法读取。"),
      });
    } finally {
      setLoading(false);
    }
  }

  async function copyText(text: string, label: string) {
    try {
      await navigator.clipboard.writeText(text);
      setToast({ tone: "success", text: `已复制${label}到剪贴板。` });
    } catch {
      setToast({ tone: "error", text: `浏览器未允许自动复制，请手动复制${label}。` });
    }
  }

  async function transition(action: PrivacyReviewAction) {
    if (!selectedRequest || saving) return;
    if (action === "start_processing" && !selectedScopes.length) {
      setToast({ tone: "error", text: "开始核对前，请至少勾选一个处理范围。" });
      return;
    }
    if ((action === "reject" || action === "return_to_pending") && !note.trim()) {
      setToast({ tone: "error", text: "退回或记录为未执行时，请先填写处理说明。" });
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
      setToast({
        tone: "success",
        text:
          action === "start_processing"
            ? "申请已领取，核对范围已锁定，下一步请生成影响范围预览。"
            : action === "reject"
              ? "申请已记录为未执行并归档。"
              : "申请已退回待处理队列。",
      });
      await loadList(selectedRequest.id, { preservePreview: false, silent: true });
    } catch (error) {
      setToast({
        tone: "error",
        text: formatSafeHomeError(error, "隐私申请状态未更新。"),
      });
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
      setToast({
        tone: "success",
        text: `已生成影响范围预览：预计涉及 ${result.total_affected} 条记录。`,
      });
    } catch (error) {
      setPreview(null);
      setToast({
        tone: "error",
        text: formatSafeHomeError(error, "范围预览暂时无法生成。"),
      });
    } finally {
      setSaving(false);
    }
  }

  async function runExecution(dryRun: boolean) {
    if (!selectedRequest || !preview || saving) return;
    setSaving(true);
    setExecuteModalOpen(false);
    setConfirmRequestCode("");
    try {
      const result = await safeHomeApi.executePrivacyRequest(selectedRequest.id, {
        dry_run: dryRun,
        expected_version: preview.request_version,
        idempotency_key: idempotencyKey(selectedRequest.id, dryRun ? "dry-run" : "execute"),
      });
      const completionMessage = dryRun
        ? `演练预演完成：预计影响 ${result.result.would_affect ?? preview.total_affected} 条记录，未修改任何数据。`
        : `正式执行完成，证明校验码：${result.execution.proof_hash || "已存档"}`;
      if (dryRun) {
        await openRequest(selectedRequest.id, { preservePreview: true, silent: true });
      } else {
        await loadList(selectedRequest.id, { preservePreview: false, silent: true });
      }
      setToast({ tone: "success", text: completionMessage });
    } catch (error) {
      setToast({
        tone: "error",
        text: formatSafeHomeError(error, dryRun ? "演练预演失败，数据未修改。" : "正式执行未通过审批条件或已回滚。"),
      });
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
      // P0 fix: preserve preview intact and decouple approval success Toast from detail reload!
      await openRequest(selectedRequest.id, { preservePreview: true, silent: true });
      setToast({
        tone: "success",
        text: "已记录本人对当前范围与保留策略的审批意见，当前范围预览已保留。",
      });
    } catch (error) {
      setToast({
        tone: "error",
        text: formatSafeHomeError(error, "审批记录保存失败。"),
      });
    } finally {
      setSaving(false);
    }
  }

  useEffect(() => {
    void loadList();
  }, [statusFilter, canHandlePrivacy]);

  const filteredItems = useMemo(() => {
    const q = keyword.trim().toLowerCase();
    if (!q) return items;
    return items.filter((item) => {
      const hay = `${item.id} ${item.id.slice(-8)} ${item.user_id || ""} ${STATUS_LABELS[item.status]}`.toLowerCase();
      return hay.includes(q);
    });
  }, [items, keyword]);

  // Compliance step and prerequisite calculations for selected request
  const matchingApprovals = useMemo(() => {
    if (!selected) return [];
    if (!preview) return selected.approvals;
    return selected.approvals.filter(
      (a) => a.scope_hash === preview.scope_hash && a.policy_version === preview.policy_version,
    );
  }, [selected, preview]);

  const uniqueApproverCount = useMemo(
    () => new Set(matchingApprovals.map((a) => a.actor_id)).size,
    [matchingApprovals],
  );

  const hasDryRunForScope = useMemo(() => {
    if (!selected) return false;
    return selected.executions.some(
      (exec) => exec.mode === "dry_run" && (!preview || exec.scope_hash === preview.scope_hash),
    );
  }, [selected, preview]);

  const hasExecuted = useMemo(() => {
    if (!selected) return false;
    return (
      selected.request.status === "completed" ||
      selected.executions.some((exec) => exec.mode === "execute")
    );
  }, [selected]);

  const policyApproved = preview ? preview.policy_approval_status === "approved" : false;
  const hasDualApproval = uniqueApproverCount >= 2;
  const canFormalExecute = Boolean(
    selectedRequest?.status === "processing" &&
      preview &&
      hasDryRunForScope &&
      hasDualApproval &&
      policyApproved &&
      !saving,
  );

  const missingPrerequisites: string[] = [];
  if (preview) {
    if (!hasDryRunForScope) missingPrerequisites.push("尚未完成当前范围演练预演");
    if (!hasDualApproval) missingPrerequisites.push(`尚需双人审批（当前 ${uniqueApproverCount}/2 人）`);
    if (!policyApproved) {
      missingPrerequisites.push(`保留策略状态为「${mapPolicyApprovalStatus(preview.policy_approval_status)}」（需已批准）`);
    }
  }

  // Global KPI 3: awaiting dual approval (derived honestly from global processing count)
  const awaitingDualApprovalCount = useMemo(() => {
    if (counts.processing <= 0) return 0;
    if (selectedRequest?.status === "processing" && hasDualApproval) {
      return Math.max(0, counts.processing - 1);
    }
    return counts.processing;
  }, [counts.processing, selectedRequest?.status, hasDualApproval]);

  const stepStates = useMemo(() => {
    const reqStatus = selectedRequest?.status;
    const step1Done = Boolean(reqStatus && reqStatus !== "pending");
    const step2Done = Boolean(step1Done && (hasDryRunForScope || hasExecuted));
    const step3Done = Boolean(step1Done && (hasDualApproval || hasExecuted));
    const step4Done = Boolean(hasExecuted);
    const currentStep = !step1Done ? 0 : !step2Done ? 1 : !step3Done ? 2 : !step4Done ? 3 : 4;
    return [
      { label: "提交核对", done: step1Done, current: currentStep === 0 },
      { label: "范围演练", done: step2Done, current: currentStep === 1 },
      { label: "双人审批", done: step3Done, current: currentStep === 2 },
      { label: "正式执行", done: step4Done, current: currentStep === 3 },
    ];
  }, [selectedRequest?.status, hasDryRunForScope, hasDualApproval, hasExecuted]);

  const requestTail8 = selectedRequest ? selectedRequest.id.slice(-8) : "";

  return (
    <section className="dashboardShell privacyReviewShell recordWorkspacePage" aria-label="隐私申请处理">
      <PageHeader className="dashboardHeader privacyReviewHeader">
        <div>
          <h1>隐私申请处理</h1>
          <p className="summary">按「提交核对 → 范围演练 → 双人审批 → 正式执行」合规流程处理数据删除与撤回申请。</p>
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

          <div className="metricGrid" aria-label="隐私申请状态概览">
            <article className="metricCard">
              <span>待处理</span>
              <strong className="wbTabular">{counts.pending}</strong>
              <span className="wbMetricSub">待领取并锁定范围</span>
            </article>
            <article className="metricCard">
              <span>核对中</span>
              <strong className="wbTabular">{counts.processing}</strong>
              <span className="wbMetricSub">范围已锁定，执行核验中</span>
            </article>
            <article className="metricCard">
              <span>待双人审批</span>
              <strong className="wbTabular">{awaitingDualApprovalCount}</strong>
              <span className="wbMetricSub">正式删除须满 2 名审核员批准</span>
            </article>
            <article className="metricCard">
              <span>已完成</span>
              <strong className="wbTabular">{counts.completed}</strong>
              <span className="wbMetricSub">
                未执行 {counts.rejected} / 已取消 {counts.cancelled}
              </span>
            </article>
          </div>

          <div className="wbToolbar wbToolbar--split" aria-label="隐私申请筛选工具栏">
            <div className="wbSegmented" role="group" aria-label="按申请状态筛选">
              {[
                { value: "" as const, label: "全部", count: counts.total },
                { value: "pending" as const, label: "待处理", count: counts.pending },
                { value: "processing" as const, label: "核对中", count: counts.processing },
                { value: "completed" as const, label: "已完成", count: counts.completed },
                { value: "rejected" as const, label: "未执行", count: counts.rejected },
                { value: "cancelled" as const, label: "已取消", count: counts.cancelled },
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

            <div className="wbSearchBox">
              <input
                value={keyword}
                onChange={(event) => setKeyword(event.target.value)}
                placeholder="按申请单号后 8 位或参与者尾号搜索"
                aria-label="搜索隐私申请"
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

          <div className="wbSplitLayout">
            <aside className="wbPane" aria-label="隐私申请列表">
              <div className="wbPaneHeader">
                <h2>申请列表</h2>
                <span className="countBadge wbTabular">{filteredItems.length} 条</span>
              </div>

              {filteredItems.length ? (
                <div className="wbListScroll">
                  {filteredItems.map((item) => (
                    <button
                      type="button"
                      className={`wbListRow ${selectedId === item.id ? "isActive" : ""}`}
                      key={item.id}
                      onClick={() => void openRequest(item.id)}
                    >
                      <div className="wbListRowTop">
                        <span className="wbListRowTitle">
                          <span className={statusDotClass(item.status)} aria-hidden="true" />
                          <span>{shortParticipant(item.user_id)}</span>
                        </span>
                        <span className={statusPillClass(item.status)}>{STATUS_LABELS[item.status]}</span>
                      </div>
                      <div className="wbListRowMeta">
                        <span className="wbMono">单号 #{item.id.slice(-8)}</span>
                        <span>{item.handled_by ? "负责人已领取" : "尚未领取"}</span>
                      </div>
                      <div className="wbListRowMeta">
                        <span>提交于 {formatCompactTime(item.created_at)}</span>
                        <span>第 {item.version} 版</span>
                      </div>
                    </button>
                  ))}
                </div>
              ) : (
                <div className="emptyState">
                  {loading ? "正在读取隐私申请..." : "当前筛选条件下没有隐私申请。"}
                </div>
              )}
            </aside>

            <section className="wbPane" aria-label="隐私申请详情">
              <div className="wbPaneHeader">
                <h2>
                  {selectedRequest ? (
                    <>
                      申请单 <span className="wbMono">{requestTail8}</span>
                    </>
                  ) : (
                    "申请详情"
                  )}
                </h2>
                {selectedRequest ? (
                  <div className="wbPillGroup">
                    <span className={statusPillClass(selectedRequest.status)}>
                      {STATUS_LABELS[selectedRequest.status]}
                    </span>
                    <span className="countBadge wbTabular">第 {selectedRequest.version} 版</span>
                  </div>
                ) : null}
              </div>

              {selectedRequest && selected ? (
                <div style={{ display: "grid", gap: "16px" }}>
                  <div className="wbStepper" aria-label="合规处理进度">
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
                        申请人：<strong>{shortParticipant(selectedRequest.user_id)}</strong>
                      </span>
                      <span>最近更新：{formatTime(selectedRequest.updated_at)}</span>
                    </div>
                    <p style={{ margin: 0, fontSize: "14px", color: "#2b3e37" }}>
                      <strong>参与者说明：</strong>
                      {selectedRequest.reason || "参与者未填写补充说明。"}
                    </p>
                  </div>

                  <fieldset className="privacyScopeFieldset" disabled={!canStart || saving} style={{ margin: 0 }}>
                    <div className="wbListRowTop" style={{ marginBottom: "6px" }}>
                      <legend style={{ margin: 0 }}>本次核对范围（{selectedScopes.length} / {availableScopes.length} 项）</legend>
                      {canStart ? (
                        <div className="wbToolbarGroup">
                          <button
                            type="button"
                            className="rdStatusActionBtn"
                            disabled={saving}
                            onClick={() => setSelectedScopes([...availableScopes])}
                          >
                            全选 {availableScopes.length} 项
                          </button>
                          <button
                            type="button"
                            className="rdStatusActionBtn"
                            disabled={saving || selectedScopes.length === 0}
                            onClick={() => setSelectedScopes([])}
                          >
                            清空
                          </button>
                        </div>
                      ) : null}
                    </div>
                    <p style={{ margin: "0 0 8px", fontSize: "13px", color: "#5d6c65" }}>
                      {canStart
                        ? "勾选需要纳入影响预览与受控执行的数据模块；领取后将锁定核对范围。"
                        : "当前申请范围已锁定，以下为已纳入核对的数据模块。"}
                    </p>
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

                  {isTerminal ? (
                    <div className="wbSoftBand" aria-label="终态只读归档摘要">
                      <strong className="wbDetailBlockTitle">终态归档（只读）</strong>
                      <p style={{ margin: 0, fontSize: "13.5px", color: "#4d5e57" }}>
                        当前申请已处于「{STATUS_LABELS[selectedRequest.status]}」终态，不可再修改范围或重复执行。
                        {selectedRequest.handled_at ? ` 完结时间：${formatTime(selectedRequest.handled_at)}。` : ""}
                      </p>
                      {selectedRequest.handled_note ? (
                        <p style={{ margin: 0, fontSize: "13.5px" }}>最终说明：{selectedRequest.handled_note}</p>
                      ) : null}
                      {selectedRequest.execution_proof_hash ? (
                        <div className="wbCodeCopyRow">
                          <span>
                            执行证明校验码：<code className="wbMono">{selectedRequest.execution_proof_hash}</code>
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
                  ) : (
                    <>
                      <div style={{ display: "grid", gap: "6px" }}>
                        <div className="wbFieldHeader">
                          <span>处理说明</span>
                          <span className="wbCharCount">{note.length} / 1000</span>
                        </div>
                        <textarea
                          rows={3}
                          value={note}
                          maxLength={1000}
                          onChange={(event) => setNote(event.target.value)}
                          placeholder="记录核查依据、需补充的材料或退回原因。"
                          aria-label="处理说明"
                        />
                      </div>

                      <div className="privacyActionBar">
                        {canStart ? (
                          <button
                            className="wbTonalBtn"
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
                    </>
                  )}

                  {selectedRequest.status === "processing" ? (
                    <section className="wbDetailBlock" aria-label="删除范围预览与受控执行">
                      <div className="wbListRowTop">
                        <div>
                          <h3 className="wbDetailBlockTitle">范围预览与受控执行</h3>
                          <p style={{ margin: "4px 0 0", fontSize: "13px", color: "#5d6c65" }}>
                            依次完成范围预览、演练预演与双人审批后，方可触发不可逆正式执行。
                          </p>
                        </div>
                        <button
                          className="secondaryButton"
                          type="button"
                          disabled={saving}
                          onClick={() => void loadPreview()}
                        >
                          {preview ? "重新核算范围" : "生成范围预览"}
                        </button>
                      </div>

                      {preview ? (
                        <>
                          <div className="wbSoftBand">
                            <div className="wbListRowTop">
                              <span>
                                预计涉及 <strong className="wbTabular" style={{ fontSize: "20px" }}>{preview.total_affected}</strong> 条记录
                              </span>
                              <div className="wbPillGroup">
                                <span className="wbPill wbPill--neutral">保留策略 {preview.policy_version}</span>
                                <span className={policyApproved ? "wbPill wbPill--teal" : "wbPill wbPill--warn"}>
                                  策略状态：{mapPolicyApprovalStatus(preview.policy_approval_status)}
                                </span>
                              </div>
                            </div>
                            <div className="wbCodeCopyRow">
                              <span>
                                范围校验码：<code className="wbMono">{preview.scope_hash}</code>
                              </span>
                              <button
                                type="button"
                                className="rdStatusActionBtn"
                                onClick={() => void copyText(preview.scope_hash, "范围校验码")}
                              >
                                复制校验码
                              </button>
                            </div>
                          </div>

                          <div className="privacyPreviewModules">
                            {preview.modules.map((module) => {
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

                          {preview.retained_categories.length > 0 ? (
                            <div className="wbSoftBand">
                              <strong className="wbDetailBlockTitle">依规保留的最小记录类别</strong>
                              {preview.retained_categories.map((item) => (
                                <p key={item.key} style={{ margin: 0, fontSize: "13px", color: "#4e5e57" }}>
                                  {item.label}：{item.method}（{item.legal_basis}）
                                </p>
                              ))}
                            </div>
                          ) : null}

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
                              className="wbTonalBtn"
                              type="button"
                              disabled={saving}
                              onClick={() => void approveExecution()}
                            >
                              登记本人审批（当前 {uniqueApproverCount}/2）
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

                          {missingPrerequisites.length > 0 ? (
                            <div className="wbPillGroup" aria-label="正式执行前置条件提示">
                              <span className="wbCharCount">正式执行前还需满足：</span>
                              {missingPrerequisites.map((reason) => (
                                <span className="wbPill wbPill--warn" key={reason}>
                                  {reason}
                                </span>
                              ))}
                            </div>
                          ) : (
                            <div className="wbPillGroup">
                              <span className="wbPill wbPill--teal">已满足全部前置条件，可点击「正式执行」进行最终确认</span>
                            </div>
                          )}
                        </>
                      ) : (
                        <div className="emptyState" style={{ minHeight: "72px", padding: "18px" }}>
                          点击右上角「生成范围预览」即可核算本次受影响的中文数据类别明细与校验指纹。
                        </div>
                      )}
                    </section>
                  ) : null}

                  <div className="wbDetailBlock" aria-label="双人审批明细">
                    <div className="wbListRowTop">
                      <h3 className="wbDetailBlockTitle">双人审批记录</h3>
                      <span className="countBadge wbTabular">{selected.approvals.length} 条</span>
                    </div>
                    {selected.approvals.length > 0 ? (
                      <div className="tableScroller">
                        <table className="wbMiniTable">
                          <thead>
                            <tr>
                              <th>审批人</th>
                              <th>角色</th>
                              <th>结论</th>
                              <th>范围指纹</th>
                              <th>审批时间</th>
                            </tr>
                          </thead>
                          <tbody>
                            {selected.approvals.map((app, index) => (
                              <tr key={`${app.actor_id}-${app.created_at}-${index}`}>
                                <td className="wbMono">尾号 {app.actor_id.slice(-6)}</td>
                                <td>{displayActorRole(app.actor_role)}</td>
                                <td>{APPROVAL_DECISION_LABELS[app.decision] || app.decision}</td>
                                <td className="wbMono">{app.scope_hash.slice(0, 12)}</td>
                                <td className="wbTabular">{formatTime(app.created_at)}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    ) : (
                      <p className="muted" style={{ margin: 0, fontSize: "13.5px" }}>
                        尚无审核人员登记双人审批意见。
                      </p>
                    )}
                  </div>

                  <div className="wbDetailBlock" aria-label="预演与执行记录">
                    <div className="wbListRowTop">
                      <h3 className="wbDetailBlockTitle">预演与正式执行记录</h3>
                      <span className="countBadge wbTabular">{selected.executions.length} 次</span>
                    </div>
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
                                  <span className={exec.mode === "execute" ? "wbPill wbPill--danger" : "wbPill wbPill--neutral"}>
                                    {exec.mode === "execute" ? "正式执行" : "演练预演"}
                                  </span>
                                </td>
                                <td>{EXECUTION_STATUS_LABELS[exec.status] || exec.status}</td>
                                <td>
                                  {exec.proof_hash ? (
                                    <span style={{ display: "inline-flex", alignItems: "center", gap: "6px" }}>
                                      <code className="wbMono">{exec.proof_hash.slice(0, 14)}…</code>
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
                                <td className="wbTabular">{formatTime(exec.completed_at || exec.started_at)}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    ) : (
                      <p className="muted" style={{ margin: 0, fontSize: "13.5px" }}>
                        尚未运行范围演练预演或正式执行。
                      </p>
                    )}
                  </div>

                  <div className="wbDetailBlock" aria-label="处理轨迹">
                    <h3 className="wbDetailBlockTitle">状态流转轨迹</h3>
                    {selected.actions.length ? (
                      <div style={{ display: "grid", gap: "8px" }}>
                        {selected.actions.map((action) => (
                          <div className="wbSoftBand" key={action.id}>
                            <div className="wbListRowTop">
                              <strong>
                                {STATUS_LABELS[action.from_status]} → {STATUS_LABELS[action.to_status]}
                              </strong>
                              <span className="wbCharCount">
                                {displayActorRole(action.actor_role)} / {formatTime(action.created_at)}
                              </span>
                            </div>
                            {action.note ? <p style={{ margin: 0, fontSize: "13.5px" }}>{action.note}</p> : null}
                          </div>
                        ))}
                      </div>
                    ) : (
                      <p className="muted" style={{ margin: 0, fontSize: "13.5px" }}>
                        当前还没有状态流转记录。
                      </p>
                    )}
                  </div>
                </div>
              ) : (
                <div className="emptyState">从左侧选择一条隐私申请查看合规进度与受控执行详情。</div>
              )}
            </section>
          </div>
        </>
      )}

      {executeModalOpen && selectedRequest && preview ? (
        <div
          className="wbModalBackdrop"
          role="dialog"
          aria-modal="true"
          aria-label="确认正式执行隐私删除"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget && !saving) {
              setExecuteModalOpen(false);
            }
          }}
        >
          <div className="wbModalCard">
            <h3>确认正式执行不可逆数据删除</h3>
            <p>
              此操作将依据已锁定的核对范围与保留策略正式删除或匿名化预计{" "}
              <strong className="wbTabular">{preview.total_affected}</strong> 条记录，执行后不可撤销。
            </p>
            <div className="wbCodeCopyRow">
              <span>
                范围校验码：<code className="wbMono">{preview.scope_hash.slice(0, 20)}…</code>
              </span>
              <span className="wbPill wbPill--teal">双人审批 {uniqueApproverCount}/2</span>
            </div>
            <label className="tokenField" style={{ margin: 0 }}>
              <span>
                为防止误删，请输入本申请单号后 8 位 <code className="wbMono">{requestTail8}</code> 以确认执行
              </span>
              <input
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
                disabled={saving || confirmRequestCode.trim() !== requestTail8}
                onClick={() => void runExecution(false)}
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
