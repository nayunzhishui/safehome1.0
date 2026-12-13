// Author: Antigravity | Date: 2026-12-14 | Tool created by Antigravity
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import type { ReliabilityFeatureFlag } from "../../../../shared/types/api";
import { downloadTextFile } from "../components/admin/benchmarkLabels";
import {
  WbKpiCard,
  WbPaginationBar,
  WbSegmentedTabs,
  useWorkbenchShortcuts,
  type WbSegmentedOption,
} from "../components/admin/WorkbenchPrimitives";
import { PageHeader } from "../components/WebUi";
import { AppLink } from "../router";
import { getStoredAuthUser } from "../services/authState";
import { createIdempotencyKey, DomainApiError } from "../services/domains/httpClient";
import {
  reliabilityReleaseWorkbenchApi,
  type ReliabilityJobExtended,
  type ReliabilityJobStatusFilter,
  type ReliabilityWorkbenchResponse,
} from "../services/domains/reliabilityReleaseWorkbenchApi";
import { formatRoleScope } from "../utils/displayLabels";

type ReliabilityTabKey = "observability" | "resilience" | "drills";

interface ToastMessage {
  text: string;
  tone: "success" | "info" | "error";
}

interface StructuredErrorState {
  status: number;
  code: string;
  message: string;
}

const ADMIN_REFRESH_EVENT = "safehome:admin-refresh";
const JOB_PAGE_SIZE = 12;
const TAB_ORDER: readonly ReliabilityTabKey[] = ["observability", "resilience", "drills"];

const DRILL_LABELS: Record<string, string> = {
  content_missing: "内容文件缺失",
  database_timeout: "数据库响应超时",
  provider_failure: "外部依赖异常",
  token_invalidated: "登录凭证失效",
  duplicate_message: "重复消息拦截",
  artifact_corrupted: "规则或模型文件损坏",
};

const DRILL_EXPECTED_LABELS: Record<string, string> = {
  readiness_blocked_and_recoverable_message: "就绪检查阻断并返回可恢复提示，不暴露内部堆栈",
  transaction_rollback_and_retryable_error: "自动回滚数据库事务并返回可安全重试错误码",
  backoff_or_safe_degradation: "触发退避重试或安全降级，保障核心静态支持可用",
  "401_and_relogin_path": "返回 401 鉴权提示并引导安全重新登录",
  idempotent_single_delivery: "幂等键拦截重复投递，保证单次送达不重发",
  hash_rejection_and_runtime_block: "校验哈希失败后立即阻断加载并触发告警",
};

const JOB_STATUS_LABELS: Record<string, string> = {
  pending: "排队中",
  leased: "执行中",
  retrying: "重试等待",
  running: "执行中",
  completed: "已完成",
  failed: "执行失败",
  dead_letter: "待人工恢复",
  suspended: "已挂起",
  canceled: "已取消",
};

const JOB_TYPE_LABELS: Record<string, string> = {
  notification_delivery: "站内与订阅通知投递",
  privacy_execution: "隐私删除与去识别执行",
  ai_evaluation: "离线评估校核任务",
  offline_benchmark: "离线基准评测任务",
  affective_computation: "离线情感计算任务",
  social_network_analysis: "群体社会网络分析任务",
  participant_ai_qa: "受控问答队列任务",
  research_analysis_job: "在线探索性研究分析",
  ai_qa_generation: "研究沙盒问答任务",
  report_generation: "阶段报告生成",
};

const JOURNEY_RESILIENCE_LABELS: Record<string, string> = {
  messages: "站内消息与订阅通知",
  checkins: "练习打卡提交",
  login: "登录与身份会话",
  research_analysis: "在线探索性研究分析",
  ai_qa: "内部研究问答沙盒",
  therapeutic_assessment: "协作式评估人工复核",
};

const ENGINE_LABELS: Record<string, string> = {
  "notification_deliveries+reliable_jobs": "通知投递表 + 可靠任务队列",
  transactional_business_write: "事务型业务写库",
  identity_lifecycle: "身份生命周期状态机",
  research_analysis_jobs: "研究分析异步任务引擎",
  "ai_qa_sessions+reliable_jobs": "问答会话表 + 可靠任务队列",
  versioned_human_review: "版本化人工复核队列",
};

const CONCURRENCY_LABELS: Record<string, string> = {
  lease: "租约锁控制",
  unique_business_key: "业务唯一键防重",
  identity_unique_key: "身份唯一键约束",
  lease_holder_and_state_machine: "租约持有人与状态机乐观锁",
  session_version: "会话版本号乐观锁",
  expected_version: "期望版本号乐观锁",
};

const RETRY_LABELS: Record<string, string> = {
  exponential_backoff: "指数退避重试",
  client_safe_retry: "客户端幂等安全重试",
  bounded_provider_retry: "有限次数通道重试",
  bounded_backoff: "有界退避重试",
  provider_adapter_bounded_retry: "适配器有界重试",
  review_queue_safe_retry: "复核队列安全重试",
};

const DELETION_SCOPE_LABELS: Record<string, string> = {
  messages_and_notifications: "消息与通知记录范围",
  feedback_and_training: "反馈与练习打卡范围",
  account_identity: "账号身份与令牌范围",
  derived_artifact_tombstone: "派生研究制品墓碑清理",
  therapeutic_assessment: "协作式评估记录范围",
};

const FEATURE_FLAG_LABELS: Record<string, string> = {
  participant_journey: "参与者核心成长动线",
  training_feedback_adaptive_ranking: "训练卡与反馈自适应排序",
  research_operations_write: "研究工作台运营写入能力",
  content_governance_publish: "内容版本治理发布入口",
  ai_qa_sandbox: "内部研究问答沙盒",
  offline_benchmark: "离线情感与网络评测基准",
  affective_computing: "离线情绪计算实验模块",
  social_network_analysis: "群体社会网络描述分析",
  participant_ai_qa: "参与者端智能问答（长期关闭）",
};

const FLAG_REASON_LABELS: Record<string, string> = {
  registry_default: "基线默认配置",
  controlled_rollout: "受控发布变更",
  rollback_test: "回滚演练记录",
  incident_response: "故障响应调整",
  owner_decision: "负责人审定变更",
  drill: "本地演练变更",
};

const ENV_LABELS: Record<string, string> = {
  local_synthetic: "本地模拟观测",
  test_cloud_evidence_pending: "测试云观测（待补齐）",
};

function classifyApiError(error: unknown, fallback: string): StructuredErrorState {
  if (error instanceof DomainApiError) {
    if (error.status === 401) {
      return {
        status: 401,
        code: error.code,
        message: "当前登录会话已过期或尚未认证，请重新登录后继续查看可靠性与发布工作台。",
      };
    }
    if (error.status === 403) {
      return {
        status: 403,
        code: error.code,
        message: error.message || "当前账号暂无执行该操作的权限边界。",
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

function formatTime(value?: string | null): string {
  if (!value) return "—";
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime())
    ? value
    : parsed.toLocaleString("zh-CN", {
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
      });
}

function percent(value: number | undefined): string {
  return typeof value === "number" && Number.isFinite(value)
    ? `${Math.round(value * 1000) / 10}%`
    : "—";
}

function shortHash(value?: unknown): string {
  const raw = String(value || "");
  if (!raw) return "—";
  return raw.length > 16 ? `${raw.slice(0, 10)}…${raw.slice(-6)}` : raw;
}

function jobStatusPillClass(status: string): string {
  if (status === "completed") return "wbPill wbPill--teal";
  if (status === "dead_letter" || status === "failed") return "wbPill wbPill--danger";
  if (status === "retrying" || status === "leased" || status === "suspended") return "wbPill wbPill--warn";
  return "wbPill wbPill--neutral";
}

export function ReliabilityReleaseWorkbench() {
  const actor = getStoredAuthUser();
  const isAdmin = actor?.role === "admin";
  const canPackage = actor?.role === "admin" || actor?.role === "supervisor";
  const canCaptureSlo =
    actor?.role === "admin" || actor?.role === "supervisor" || actor?.role === "researcher";

  const [activeTab, setActiveTab] = useState<ReliabilityTabKey>("observability");
  const [data, setData] = useState<ReliabilityWorkbenchResponse | null>(null);
  const [featureFlags, setFeatureFlags] = useState<ReliabilityFeatureFlag[]>([]);
  const [selectedSnapshotId, setSelectedSnapshotId] = useState<string>("");
  const [sloWindowMinutes, setSloWindowMinutes] = useState<number>(60);

  // Server-side paginated jobs state
  const [jobFilter, setJobFilter] = useState<ReliabilityJobStatusFilter>("all");
  const [jobPage, setJobPage] = useState(1);
  const [jobs, setJobs] = useState<ReliabilityJobExtended[]>([]);
  const [jobsTotal, setJobsTotal] = useState(0);
  const [deadLetterTotal, setDeadLetterTotal] = useState<number | null>(null);
  const [allJobsTotal, setAllJobsTotal] = useState<number | null>(null);
  const [jobsLoading, setJobsLoading] = useState(false);

  const [scenario, setScenario] = useState("provider_failure");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [pageError, setPageError] = useState<StructuredErrorState | null>(null);
  const [actionError, setActionError] = useState<StructuredErrorState | null>(null);
  const [toast, setToast] = useState<ToastMessage | null>(null);

  const reqSeqRef = useRef(0);
  const abortControllerRef = useRef<AbortController | null>(null);
  const jobsReqSeqRef = useRef(0);
  const jobsAbortRef = useRef<AbortController | null>(null);

  const notify = useCallback((text: string, tone: ToastMessage["tone"] = "info") => {
    setToast({ text, tone });
  }, []);

  useEffect(() => {
    if (!toast) return undefined;
    const timer = window.setTimeout(() => setToast(null), 5000);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const loadJobsPage = useCallback(
    async (
      status: ReliabilityJobStatusFilter,
      targetPage: number,
    ): Promise<StructuredErrorState | null> => {
      const reqSeq = ++jobsReqSeqRef.current;
      jobsAbortRef.current?.abort();
      const controller = new AbortController();
      jobsAbortRef.current = controller;

      setJobsLoading(true);
      try {
        const offset = (Math.max(1, targetPage) - 1) * JOB_PAGE_SIZE;
        const mainPromise = reliabilityReleaseWorkbenchApi.listJobs(
          { status, limit: JOB_PAGE_SIZE, offset },
          { signal: controller.signal },
        );
        const deadCountPromise =
          status === "dead_letter"
            ? Promise.resolve(null)
            : reliabilityReleaseWorkbenchApi
                .listJobs({ status: "dead_letter", limit: 1, offset: 0 }, { signal: controller.signal })
                .catch(() => null);
        const allCountPromise =
          status === "all"
            ? Promise.resolve(null)
            : reliabilityReleaseWorkbenchApi
                .listJobs({ status: "all", limit: 1, offset: 0 }, { signal: controller.signal })
                .catch(() => null);

        const [pageRes, deadRes, allRes] = await Promise.all([
          mainPromise,
          deadCountPromise,
          allCountPromise,
        ]);

        if (reqSeq !== jobsReqSeqRef.current) return null;

        const nextItems = Array.isArray(pageRes.items) ? pageRes.items : [];
        const nextTotal = typeof pageRes.total === "number" ? pageRes.total : nextItems.length;
        setJobs(nextItems);
        setJobsTotal(nextTotal);
        if (status === "dead_letter") {
          setDeadLetterTotal(nextTotal);
        } else if (deadRes && typeof deadRes.total === "number") {
          setDeadLetterTotal(deadRes.total);
        }
        if (status === "all") {
          setAllJobsTotal(nextTotal);
        } else if (allRes && typeof allRes.total === "number") {
          setAllJobsTotal(allRes.total);
        }
        return null;
      } catch (error) {
        if (error instanceof DomainApiError && error.code === "aborted") return null;
        if (reqSeq !== jobsReqSeqRef.current) return null;
        return classifyApiError(error, "后台任务队列读取失败，请稍后重试。");
      } finally {
        if (reqSeq === jobsReqSeqRef.current) {
          setJobsLoading(false);
        }
      }
    },
    [],
  );

  const loadWorkbench = useCallback(
    async (options: {
      silent?: boolean;
      statusOverride?: ReliabilityJobStatusFilter;
      pageOverride?: number;
    } = {}): Promise<StructuredErrorState | null> => {
      const targetStatus = options.statusOverride ?? jobFilter;
      const targetPage = options.pageOverride ?? jobPage;
      const offset = (Math.max(1, targetPage) - 1) * JOB_PAGE_SIZE;

      const reqSeq = ++reqSeqRef.current;
      abortControllerRef.current?.abort();
      const controller = new AbortController();
      abortControllerRef.current = controller;

      setLoading(true);
      try {
        const workbenchPromise = reliabilityReleaseWorkbenchApi.getWorkbench(
          { status: targetStatus, limit: JOB_PAGE_SIZE, offset },
          { signal: controller.signal },
        );
        const flagsPromise = reliabilityReleaseWorkbenchApi
          .listFeatureFlags({ signal: controller.signal })
          .catch(() => null);
        const deadCountPromise =
          targetStatus === "dead_letter"
            ? Promise.resolve(null)
            : reliabilityReleaseWorkbenchApi
                .listJobs({ status: "dead_letter", limit: 1, offset: 0 }, { signal: controller.signal })
                .catch(() => null);
        const allCountPromise =
          targetStatus === "all"
            ? Promise.resolve(null)
            : reliabilityReleaseWorkbenchApi
                .listJobs({ status: "all", limit: 1, offset: 0 }, { signal: controller.signal })
                .catch(() => null);

        const [next, latestFlags, deadRes, allRes] = await Promise.all([
          workbenchPromise,
          flagsPromise,
          deadCountPromise,
          allCountPromise,
        ]);

        if (reqSeq !== reqSeqRef.current) return null;

        setData(next);
        setFeatureFlags(latestFlags?.items || next.feature_flags || []);
        setJobs(Array.isArray(next.jobs) ? next.jobs : []);
        const nextJobsTotal = typeof next.total === "number" ? next.total : next.jobs.length;
        setJobsTotal(nextJobsTotal);

        if (targetStatus === "dead_letter") {
          setDeadLetterTotal(nextJobsTotal);
        } else if (deadRes && typeof deadRes.total === "number") {
          setDeadLetterTotal(deadRes.total);
        }
        if (targetStatus === "all") {
          setAllJobsTotal(nextJobsTotal);
        } else if (allRes && typeof allRes.total === "number") {
          setAllJobsTotal(allRes.total);
        }

        setSelectedSnapshotId((current) => {
          if (current && next.slo_snapshots.some((snap) => snap.id === current)) return current;
          return next.slo_snapshots[0]?.id || "";
        });
        setPageError(null);

        if (!options.silent) {
          setActionError(null);
          notify("已刷新核心链路观测指标、分页任务队列、功能开关与演练归档。", "success");
        }
        return null;
      } catch (error) {
        if (error instanceof DomainApiError && error.code === "aborted") return null;
        if (reqSeq !== reqSeqRef.current) return null;
        const classified = classifyApiError(error, "可靠性运行数据暂时无法读取，请稍后重试。");
        setPageError(classified);
        return classified;
      } finally {
        if (reqSeq === reqSeqRef.current) {
          setLoading(false);
        }
      }
    },
    [jobFilter, jobPage, notify],
  );

  useEffect(() => {
    void loadWorkbench({ silent: true });
    return () => {
      abortControllerRef.current?.abort();
      jobsAbortRef.current?.abort();
    };
    // Initial mount load; subsequent job paging uses loadJobsPage directly to avoid double full loads.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const onGlobalRefresh = () => {
      setActionError(null);
      setToast(null);
      void loadWorkbench({ silent: false });
    };
    window.addEventListener(ADMIN_REFRESH_EVENT, onGlobalRefresh);
    return () => window.removeEventListener(ADMIN_REFRESH_EVENT, onGlobalRefresh);
  }, [loadWorkbench]);

  async function handleJobFilterChange(nextFilter: ReliabilityJobStatusFilter) {
    setJobFilter(nextFilter);
    setJobPage(1);
    const err = await loadJobsPage(nextFilter, 1);
    if (err) {
      if (err.status === 401) {
        setPageError(err);
      } else {
        setActionError(err);
      }
    }
  }

  async function handleJobPageChange(nextPage: number) {
    setJobPage(nextPage);
    const err = await loadJobsPage(jobFilter, nextPage);
    if (err) {
      if (err.status === 401) {
        setPageError(err);
      } else {
        setActionError(err);
      }
    }
  }

  async function runMutation(
    actionLabel: string,
    successMessage: string,
    callback: (idempotencyKey: string) => Promise<unknown>,
  ) {
    if (busy) return;
    setBusy(true);
    setActionError(null);
    setToast(null);
    const idempotencyKey = createIdempotencyKey("reliability-action");
    try {
      await callback(idempotencyKey);
      const refreshErr = await loadWorkbench({ silent: true });
      if (refreshErr) {
        setActionError({
          ...refreshErr,
          message: `「${actionLabel}」已提交至服务端，但刷新最新任务队列与归档状态失败：${refreshErr.message}。当前列表可能不是最新数据，请先点击「重新同步」后再确认或下载。`,
        });
        return;
      }
      setActionError(null);
      notify(successMessage, "success");
    } catch (error) {
      const classified = classifyApiError(error, `${actionLabel}未能完成，请稍后重试。`);
      if (classified.status === 401) {
        setPageError(classified);
      } else if (classified.status === 409) {
        const refreshErr = await loadWorkbench({ silent: true });
        setActionError({
          status: 409,
          code: classified.code,
          message: refreshErr
            ? `${actionLabel}遇到并发状态冲突（409）：${classified.message}；且自动重载最新任务与功能开关失败：${refreshErr.message}`
            : `${actionLabel}遇到并发状态冲突（409）：${classified.message} 已自动重载最新任务队列与功能开关状态，请核对后再操作。`,
        });
      } else {
        setActionError(classified);
      }
    } finally {
      setBusy(false);
    }
  }

  const activeSnapshot = useMemo(() => {
    const snapshots = data?.slo_snapshots || [];
    if (!snapshots.length) return null;
    return snapshots.find((item) => item.id === selectedSnapshotId) || snapshots[0];
  }, [data?.slo_snapshots, selectedSnapshotId]);

  const activeMetrics = useMemo(() => activeSnapshot?.metrics || {}, [activeSnapshot?.metrics]);

  const snapshotTotals = useMemo(() => {
    let totalRequests = 0;
    let totalServerErrors = 0;
    let total502 = 0;
    let total401 = 0;
    let total403 = 0;
    let weightedRetryNumerator = 0;
    for (const metric of Object.values(activeMetrics)) {
      const req = Number(metric?.requests || 0);
      totalRequests += req;
      totalServerErrors += Number(metric?.server_error_count || 0);
      total502 += Number(metric?.gateway_502_count || 0);
      total401 += Number(metric?.auth_401_count || 0);
      total403 += Number(metric?.forbidden_403_count || 0);
      weightedRetryNumerator += req * Number(metric?.retry_rate || 0);
    }
    const overallRetryRate = totalRequests > 0 ? weightedRetryNumerator / totalRequests : undefined;
    return {
      totalRequests,
      totalServerErrors,
      total502,
      total401,
      total403,
      overallRetryRate,
    };
  }, [activeMetrics]);

  const selectedScenarioMeta = useMemo(
    () => (data?.registry.fault_scenarios || []).find((item) => item.scenario === scenario),
    [data?.registry.fault_scenarios, scenario],
  );

  function handleDownloadEvidencePackage(pkg: Record<string, unknown>, index: number) {
    const id = String(pkg.id || `package-${index + 1}`);
    downloadTextFile(
      JSON.stringify(pkg, null, 2),
      `safehome_reliability_evidence_${id}.json`,
      "application/json; charset=utf-8",
    );
    notify(`已下载脱敏工程核对包 JSON（${id}）。`, "success");
  }

  const drillRuns = data?.drill_runs || [];
  const evidencePackages = data?.evidence_packages || [];
  const enabledFlagsCount = featureFlags.filter((flag) => flag.enabled).length;

  const mainTabOptions = useMemo<ReadonlyArray<WbSegmentedOption<ReliabilityTabKey>>>(
    () => [
      {
        value: "observability",
        label: "链路观测与队列",
        count: data?.registry.journeys.length ?? 9,
      },
      {
        value: "resilience",
        label: "容错与功能开关",
        count: featureFlags.length,
      },
      {
        value: "drills",
        label: "恢复演练与归档",
        count: drillRuns.length + evidencePackages.length,
      },
    ],
    [data?.registry.journeys.length, drillRuns.length, evidencePackages.length, featureFlags.length],
  );

  const stepMainTab = useCallback(
    (delta: -1 | 1) => {
      const idx = TAB_ORDER.indexOf(activeTab);
      const nextIdx = (idx + delta + TAB_ORDER.length) % TAB_ORDER.length;
      setActiveTab(TAB_ORDER[nextIdx]);
    },
    [activeTab],
  );

  useWorkbenchShortcuts({
    enabled: true,
    onNext: () => stepMainTab(1),
    onPrev: () => stepMainTab(-1),
    onEscape: () => {
      setToast(null);
    },
  });

  return (
    <section className="dashboardShell reliabilityWorkbench governanceDesk wbBenchStack" aria-label="可靠性与发布证据">
      <PageHeader className="dashboardHeader">
        <div>
          <h1>可靠性与发布证据</h1>
          <p className="summary">
            核对核心业务链路响应与异常状态码观测、服务端分页后台任务与死信恢复队列、只读功能开关及本地演练核对包归档。
          </p>
        </div>
        <div className="dashboardActions">
          <AppLink className="secondaryButton" to="/dashboard">
            返回总览
          </AppLink>
          <button
            type="button"
            className="secondaryButton"
            disabled={busy || loading}
            onClick={() => {
              setActionError(null);
              void loadWorkbench({ silent: false });
            }}
          >
            {loading ? "同步中…" : "刷新"}
          </button>
          <span className="wbPill wbPill--warn">云端环境指标待采集</span>
        </div>
      </PageHeader>

      {pageError ? (
        <div className="wbToast wbToast--error" role="alert">
          <div className="wbDetailBlock">
            <strong>
              {pageError.status === 401
                ? "登录状态已失效"
                : pageError.status === 403
                  ? "权限边界提示"
                  : "可靠性运行数据读取失败"}
            </strong>
            <p className="wbMutedNote">{pageError.message}</p>
            <div className="wbPillGroup">
              {pageError.status === 401 ? (
                <AppLink className="primaryButton" to="/login">
                  前往重新登录
                </AppLink>
              ) : pageError.status === 403 ? (
                <AppLink className="secondaryButton" to="/dashboard">
                  返回工作台总览
                </AppLink>
              ) : (
                <button
                  type="button"
                  className="secondaryButton"
                  disabled={loading}
                  onClick={() => void loadWorkbench({ silent: false })}
                >
                  重新读取
                </button>
              )}
            </div>
          </div>
        </div>
      ) : null}

      {actionError ? (
        <div className="wbToast wbToast--error" role="alert">
          <div className="wbDetailBlock">
            <strong>
              {actionError.status === 403
                ? "权限边界提示"
                : actionError.status === 409
                  ? "状态冲突已重载"
                  : "操作或同步未能完成"}
            </strong>
            <p className="wbMutedNote">{actionError.message}</p>
            <div className="wbActionRow">
              <button
                type="button"
                className="secondaryButton wbCompactBtn"
                disabled={loading || busy}
                onClick={() => void loadWorkbench({ silent: false })}
              >
                重新同步
              </button>
              <button
                type="button"
                className="wbGhostBtn wbCompactBtn"
                onClick={() => setActionError(null)}
              >
                关闭提示
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {toast ? (
        <div
          className={`wbToast wbToast--${toast.tone} wbFloatingToast`}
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

      <div className="wbKpiStrip wbKpiStrip--4" role="region" aria-label="可靠性治理关键指标">
        <WbKpiCard
          label="核心观测链路"
          value={pageError && !data ? "—" : data?.registry.journeys.length ?? 9}
          meta={`最近窗口已留档 ${data?.slo_snapshots.length ?? 0} 份 SLO 快照（上限 20 份）`}
          badge={activeSnapshot ? `样本 ${snapshotTotals.totalRequests}` : "待采集"}
          tone="teal"
          active={activeTab === "observability" && jobFilter !== "dead_letter"}
          onClick={() => setActiveTab("observability")}
        />
        <WbKpiCard
          label="待人工恢复死信"
          value={pageError && !data ? "—" : deadLetterTotal ?? "—"}
          meta={
            allJobsTotal !== null
              ? `全库后台任务累计 ${allJobsTotal} 项，支持全量分页恢复`
              : "服务端队列分页统计"
          }
          badge={(deadLetterTotal ?? 0) > 0 ? "需人工恢复" : "无死信积压"}
          tone={(deadLetterTotal ?? 0) > 0 ? "danger" : "teal"}
          active={activeTab === "observability" && jobFilter === "dead_letter"}
          onClick={() => {
            setActiveTab("observability");
            void handleJobFilterChange("dead_letter");
          }}
        />
        <WbKpiCard
          label="功能开关状态"
          value={pageError && !data ? "—" : `${enabledFlagsCount} / ${featureFlags.length}`}
          meta={`已开启 ${enabledFlagsCount} 项，关闭保护 ${Math.max(0, featureFlags.length - enabledFlagsCount)} 项`}
          badge="只读核对"
          tone="default"
          active={activeTab === "resilience"}
          onClick={() => setActiveTab("resilience")}
        />
        <WbKpiCard
          label="演练与核对归档"
          value={pageError && !data ? "—" : drillRuns.length + evidencePackages.length}
          meta={`最近演练 ${drillRuns.length} 次，核对包 ${evidencePackages.length} 份（窗口各限 20）`}
          badge="待云端复核"
          tone="muted"
          active={activeTab === "drills"}
          onClick={() => setActiveTab("drills")}
        />
      </div>

      <ol className="releaseSignalRail" aria-label="发布检查阶段">
        <li className="isReady">
          <span>1</span>
          <div>
            <strong>本地工程验证</strong>
            <small>请求追踪、幂等防重、任务重试、死信恢复与回滚机制已接通</small>
          </div>
        </li>
        <li className="isPending">
          <span>2</span>
          <div>
            <strong>测试云持续观测</strong>
            <small>待补齐云端网关、数据库恢复与多终端实测窗口记录</small>
          </div>
        </li>
        <li className="isBlocked">
          <span>3</span>
          <div>
            <strong>正式上线签署</strong>
            <small>生产 SLO 冻结与灰度放行保持锁定，待运维、安全与项目负责人签署核准</small>
          </div>
        </li>
      </ol>

      <div className="wbToolbar wbToolbar--split">
        <WbSegmentedTabs
          ariaLabel="可靠性工作台页签"
          layoutId="reliability-release-main-tabs"
          options={mainTabOptions}
          value={activeTab}
          onChange={setActiveTab}
        />
        <div className="wbPillGroup">
          <span className="wbPill wbPill--neutral">生产 SLO 冻结：关闭</span>
          <span className="wbPill wbPill--neutral">生产灰度放行：关闭</span>
        </div>
      </div>

      {activeTab === "observability" ? (
        <div className="wbBenchStack">
          <section className="wbPane wbBenchPane" aria-label="核心链路 SLO 观测表">
            <div className="wbPaneHeader">
              <div>
                <h2>核心链路 SLO 观测表</h2>
                <p className="rdScopeFootnote wbTabular">
                  {activeSnapshot
                    ? `${ENV_LABELS[activeSnapshot.environment] || activeSnapshot.environment} | 近 ${activeSnapshot.window_minutes} 分钟窗口 | 采集于 ${formatTime(activeSnapshot.created_at)}`
                    : "尚未采集本地观测快照，所有链路显示待采集状态"}
                </p>
              </div>
              <div className="wbActionRow">
                {(data?.slo_snapshots.length || 0) > 1 ? (
                  <select
                    className="wbSelect"
                    aria-label="切换历史观测快照"
                    value={activeSnapshot?.id || ""}
                    onChange={(event) => setSelectedSnapshotId(event.target.value)}
                  >
                    {(data?.slo_snapshots || []).map((snap, idx) => (
                      <option key={snap.id} value={snap.id}>
                        {idx === 0 ? "最新快照" : `历史 #${idx + 1}`}（{formatTime(snap.created_at)}）
                      </option>
                    ))}
                  </select>
                ) : null}
                {canCaptureSlo ? (
                  <>
                    <select
                      className="wbSelect"
                      aria-label="选择 SLO 快照统计窗口"
                      value={sloWindowMinutes}
                      disabled={busy}
                      onChange={(event) => setSloWindowMinutes(Number(event.target.value) || 60)}
                    >
                      <option value={15}>近 15 分钟</option>
                      <option value={60}>近 60 分钟</option>
                      <option value={360}>近 6 小时</option>
                      <option value={1440}>近 24 小时</option>
                    </select>
                    <button
                      className="primaryButton wbAutoBtn"
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        void runMutation(
                          "采集 SLO 观测快照",
                          `已采集近 ${sloWindowMinutes} 分钟本地核心链路 SLO 观测快照。`,
                          (idempotencyKey) =>
                            reliabilityReleaseWorkbenchApi.createSloSnapshot(sloWindowMinutes, {
                              idempotencyKey,
                            }),
                        )
                      }
                    >
                      采集最新快照
                    </button>
                  </>
                ) : null}
              </div>
            </div>

            {activeSnapshot ? (
              <div className="wbBenchKpiStrip" aria-label="当前快照异常与重试汇总">
                <div className="wbBenchKpiCell">
                  <span>快照总请求数</span>
                  <strong className="wbTabular">{snapshotTotals.totalRequests}</strong>
                </div>
                <div className="wbBenchKpiCell">
                  <span>加权请求重试率</span>
                  <strong className="wbTabular">{percent(snapshotTotals.overallRetryRate)}</strong>
                </div>
                <div className="wbBenchKpiCell">
                  <span>服务端 5xx / 网关 502</span>
                  <strong className="wbTabular">
                    {snapshotTotals.totalServerErrors} / {snapshotTotals.total502}
                  </strong>
                </div>
                <div className="wbBenchKpiCell">
                  <span>鉴权 401 / 越权 403</span>
                  <strong className="wbTabular">
                    {snapshotTotals.total401} / {snapshotTotals.total403}
                  </strong>
                </div>
              </div>
            ) : null}

            <div className="wbTableScroll">
              <table className="wbMiniTable wbSloTable">
                <thead>
                  <tr>
                    <th>核心业务链路</th>
                    <th className="wbNumCol">请求数</th>
                    <th className="wbNumCol">成功率 / 重试率</th>
                    <th className="wbNumCol">P50 / P95 耗时</th>
                    <th className="wbNumCol">5xx / 502</th>
                    <th className="wbNumCol">401 / 403</th>
                    <th className="wbNumCol">恢复率</th>
                    <th>观测状态</th>
                  </tr>
                </thead>
                <tbody>
                  {(data?.registry.journeys || []).map((journey) => {
                    const metric = activeMetrics[journey.journey_id];
                    const requests = metric?.requests ?? 0;
                    const hasTraffic = requests > 0;
                    const err5xx = metric?.server_error_count ?? 0;
                    const err502 = metric?.gateway_502_count ?? 0;
                    const err401 = metric?.auth_401_count ?? 0;
                    const err403 = metric?.forbidden_403_count ?? 0;
                    const isAbnormal = (metric?.error_rate ?? 0) > 0.05 || err5xx > 0;
                    return (
                      <tr key={journey.journey_id}>
                        <td>
                          <strong>{journey.label}</strong>
                          <div className="wbMuted wbMono">{journey.journey_id}</div>
                        </td>
                        <td className="wbNumCol">{requests}</td>
                        <td className="wbNumCol wbNoWrap">
                          {hasTraffic ? (
                            <>
                              <div>{percent(metric?.success_rate)}</div>
                              <div className="wbMuted">重试 {percent(metric?.retry_rate)}</div>
                            </>
                          ) : (
                            "—"
                          )}
                        </td>
                        <td className="wbNumCol wbNoWrap">
                          {hasTraffic && metric
                            ? `${metric.latency_p50_ms} / ${metric.latency_p95_ms} ms`
                            : "—"}
                        </td>
                        <td className="wbNumCol wbNoWrap">
                          {hasTraffic ? (
                            <>
                              <span className={err5xx > 0 ? "wbPill wbPill--danger" : "wbTabular"}>
                                {err5xx} / {err502}
                              </span>
                              {typeof metric?.server_error_rate === "number" && err5xx > 0 ? (
                                <div className="wbMuted">5xx率 {percent(metric.server_error_rate)}</div>
                              ) : null}
                            </>
                          ) : (
                            "—"
                          )}
                        </td>
                        <td className="wbNumCol wbNoWrap">
                          {hasTraffic ? (
                            <span className={err401 + err403 > 0 ? "wbPill wbPill--warn" : "wbTabular"}>
                              {err401} / {err403}
                            </span>
                          ) : (
                            "—"
                          )}
                        </td>
                        <td className="wbNumCol">{hasTraffic ? percent(metric?.recovery_rate) : "—"}</td>
                        <td className="wbNoWrap">
                          {hasTraffic ? (
                            <span className={isAbnormal ? "wbPill wbPill--danger" : "wbPill wbPill--teal"}>
                              {isAbnormal ? "存在异常" : "运行平稳"}
                            </span>
                          ) : (
                            <span className="wbPill wbPill--neutral">暂无样本</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>

          <section className="wbPane wbBenchPane wbPaneSticky" aria-label="后台任务恢复队列">
            <div className="wbPaneHeader">
              <div>
                <h2>后台任务恢复队列</h2>
                <p className="rdScopeFootnote wbTabular">
                  待恢复死信 {deadLetterTotal ?? "—"} 项，当前筛选共 {jobsTotal} 项（本页 {jobs.length} 项）
                </p>
              </div>
              <select
                className="wbSelect"
                aria-label="按任务状态筛选"
                value={jobFilter}
                disabled={jobsLoading || loading}
                onChange={(event) =>
                  void handleJobFilterChange(event.target.value as ReliabilityJobStatusFilter)
                }
              >
                <option value="all">全部状态</option>
                <option value="dead_letter">待人工恢复（死信）</option>
                <option value="pending">排队中</option>
                <option value="leased">执行中（已租约）</option>
                <option value="retrying">重试等待</option>
                <option value="completed">已完成</option>
                <option value="suspended">已挂起</option>
                <option value="canceled">已取消</option>
              </select>
            </div>

            {jobs.length ? (
              <>
                <div className="wbRunHistoryList">
                  {jobs.map((job) => (
                    <article key={job.id} className="wbBenchSubCard">
                      <div className="wbBenchSubCardTop">
                        <div>
                          <h3>{JOB_TYPE_LABELS[job.job_type] || job.job_type}</h3>
                          <span className="wbMuted wbMono">{job.job_type}</span>
                        </div>
                        <span className={jobStatusPillClass(job.status)}>
                          {JOB_STATUS_LABELS[job.status] || job.status}
                        </span>
                      </div>
                      <div className="wbSubheaderMeta wbTabular">
                        <span>来源模块：{job.source_type}</span>
                        <span>
                          已尝试 {job.attempt_count}/{job.max_attempts} 次
                        </span>
                        <span>更新：{formatTime(job.updated_at)}</span>
                      </div>
                      {job.last_error_code ? (
                        <span className="wbMuted wbMono">最近错误码：{job.last_error_code}</span>
                      ) : null}
                      {isAdmin && job.status === "dead_letter" ? (
                        <div className="wbActionRow">
                          <button
                            className="secondaryButton wbCompactBtn"
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              void runMutation(
                                "恢复死信任务",
                                "已重新投递死信任务至排队队列并同步最新状态。",
                                (idempotencyKey) =>
                                  reliabilityReleaseWorkbenchApi.recoverJob(
                                    job.id,
                                    "manual_dependency_recovered",
                                    { idempotencyKey },
                                  ),
                              )
                            }
                          >
                            确认依赖恢复后重试
                          </button>
                        </div>
                      ) : null}
                    </article>
                  ))}
                </div>
                <WbPaginationBar
                  page={jobPage}
                  pageSize={JOB_PAGE_SIZE}
                  total={jobsTotal}
                  busy={jobsLoading || loading}
                  summaryLabel={
                    jobFilter === "dead_letter"
                      ? "死信任务队列"
                      : jobFilter === "all"
                        ? "全部后台任务"
                        : `${JOB_STATUS_LABELS[jobFilter] || jobFilter}任务`
                  }
                  onPageChange={(nextPage) => void handleJobPageChange(nextPage)}
                />
              </>
            ) : (
              <div className="wbEmptyPane wbEmptyPane--compact">
                <strong>
                  {jobsLoading || loading
                    ? "正在读取后台任务队列…"
                    : "当前筛选条件下没有排队的后台任务"}
                </strong>
                <p>所有异步通知、隐私执行与分析任务均运行正常，无死信积压。</p>
              </div>
            )}
          </section>
        </div>
      ) : null}

      {activeTab === "resilience" ? (
        <div className="wbBenchTwoCol">
          <section className="wbPane wbBenchPane" aria-label="关键链路容错配置">
            <div className="wbPaneHeader">
              <div>
                <h2>关键链路容错配置</h2>
                <p className="rdScopeFootnote">幂等、并发锁、失败重试与数据清理范围核对</p>
              </div>
              <span className="wbMuted wbMono">{data?.task36_integration.version || "读取中"}</span>
            </div>

            <div className="wbRunHistoryList">
              {(data?.task36_integration.journeys || []).map((journey) => (
                <article key={journey.id} className="wbBenchSubCard">
                  <div className="wbBenchSubCardTop">
                    <div>
                      <h3>{JOURNEY_RESILIENCE_LABELS[journey.id] || journey.id}</h3>
                      <span className="wbMuted wbMono">{journey.id}</span>
                    </div>
                    <span className={journey.dead_letter ? "wbPill wbPill--teal" : "wbPill wbPill--neutral"}>
                      {journey.dead_letter ? "支持失败重试与死信恢复" : "事务原子保护"}
                    </span>
                  </div>
                  <div className="wbDetailKvList">
                    <div className="wbDetailKvRow">
                      <span className="wbDetailKvLabel">执行引擎</span>
                      <span className="wbDetailKvValue">
                        {ENGINE_LABELS[journey.engine] || journey.engine}
                        <div className="wbMuted wbMono">{journey.engine}</div>
                      </span>
                    </div>
                    <div className="wbDetailKvRow">
                      <span className="wbDetailKvLabel">并发与重试策略</span>
                      <span className="wbDetailKvValue">
                        {CONCURRENCY_LABELS[journey.concurrency] || journey.concurrency} /{" "}
                        {RETRY_LABELS[journey.retry] || journey.retry}
                        <div className="wbMuted wbMono">
                          {journey.concurrency} / {journey.retry}
                        </div>
                      </span>
                    </div>
                    <div className="wbDetailKvRow">
                      <span className="wbDetailKvLabel">数据清理范围</span>
                      <span className="wbDetailKvValue">
                        {DELETION_SCOPE_LABELS[journey.deletion_scope] || journey.deletion_scope}
                        <div className="wbMuted wbMono">{journey.deletion_scope}</div>
                      </span>
                    </div>
                  </div>
                </article>
              ))}
            </div>
          </section>

          <section className="wbPane wbBenchPane" aria-label="功能开关状态">
            <div className="wbPaneHeader">
              <div>
                <h2>功能开关列表</h2>
                <p className="rdScopeFootnote wbTabular">
                  已开启 {enabledFlagsCount} 项，关闭保护{" "}
                  {Math.max(0, featureFlags.length - enabledFlagsCount)} 项
                </p>
              </div>
              <span className="wbPill wbPill--neutral">只读核对视图</span>
            </div>

            <div className="wbRunHistoryList">
              {featureFlags.map((flag) => {
                const rolesZh = formatRoleScope(flag.role_scope);
                return (
                  <article key={flag.flag_name} className="wbBenchSubCard">
                    <div className="wbBenchSubCardTop">
                      <div>
                        <h3>{FEATURE_FLAG_LABELS[flag.flag_name] || flag.flag_name}</h3>
                        <span className="wbMuted wbMono">{flag.flag_name}</span>
                      </div>
                      <span className={flag.enabled ? "wbPill wbPill--teal" : "wbPill wbPill--neutral"}>
                        {flag.enabled ? "已开启" : "已关闭"}
                      </span>
                    </div>
                    <div className="wbSubheaderMeta wbTabular">
                      <span>版本 v{flag.version}</span>
                      <span>灰度比例 {flag.rollout_percent}%</span>
                      <span>适用角色：{rolesZh.join("、") || "—"}</span>
                    </div>
                    <div className="wbSubheaderMeta wbTabular">
                      <span>
                        变更原因：{FLAG_REASON_LABELS[flag.reason_code] || flag.reason_code || "基线默认"}
                      </span>
                      <span>更新时间：{formatTime(flag.changed_at)}</span>
                    </div>
                  </article>
                );
              })}
            </div>
          </section>
        </div>
      ) : null}

      {activeTab === "drills" ? (
        <div className="wbBenchTwoCol">
          <section className="wbPane wbBenchPane" aria-label="演练触发与核对包生成">
            <div className="wbPaneHeader">
              <div>
                <h2>故障恢复演练与核对包生成</h2>
                <p className="rdScopeFootnote">在本地安全沙盒中运行受控场景核验，并导出脱敏工程核对包</p>
              </div>
            </div>

            <div className="wbFormField">
              <label htmlFor="reliability-drill-scenario">选择演练场景</label>
              <select
                id="reliability-drill-scenario"
                value={scenario}
                onChange={(event) => setScenario(event.target.value)}
                disabled={!isAdmin || busy}
              >
                {(data?.registry.fault_scenarios || []).map((item) => (
                  <option key={item.scenario} value={item.scenario}>
                    {DRILL_LABELS[item.scenario] || item.scenario}
                  </option>
                ))}
              </select>
            </div>

            {selectedScenarioMeta ? (
              <div className="wbSoftBand">
                <strong>预期恢复与降级行为</strong>
                <p className="rdScopeFootnote">
                  {DRILL_EXPECTED_LABELS[selectedScenarioMeta.expected] || selectedScenarioMeta.expected}
                </p>
                <span className="wbMuted wbMono">{selectedScenarioMeta.expected}</span>
              </div>
            ) : null}

            <div className="wbActionRow">
              {isAdmin ? (
                <button
                  className="primaryButton wbAutoBtn"
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    void runMutation(
                      "运行故障恢复演练",
                      `已完成「${DRILL_LABELS[scenario] || scenario}」本地恢复演练并同步至归档历史。`,
                      (idempotencyKey) =>
                        reliabilityReleaseWorkbenchApi.runDrill(scenario, { idempotencyKey }),
                    )
                  }
                >
                  {busy ? "执行中…" : "运行恢复演练"}
                </button>
              ) : null}
              {canPackage ? (
                <button
                  className="secondaryButton wbAutoBtn"
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    void runMutation(
                      "生成工程核对包",
                      "已生成脱敏工程核对包并同步至归档列表，可下载 JSON。",
                      (idempotencyKey) =>
                        reliabilityReleaseWorkbenchApi.createEvidencePackage({ idempotencyKey }),
                    )
                  }
                >
                  生成工程核对包
                </button>
              ) : null}
            </div>

            <details className="wbSourceDetails">
              <summary>查看观测与演练边界说明</summary>
              <p className="rdScopeFootnote" style={{ marginTop: 8 }}>
                本页指标均来自本地工程与固定合成演练统计，不含参与者原文或请求正文；本地演练核验结果不替代测试云实测、安全复核及正式上线人工签署。
              </p>
            </details>
          </section>

          <div className="wbBenchStack">
            <section className="wbPane wbBenchPane" aria-label="故障恢复演练历史">
              <div className="wbPaneHeader">
                <h2>恢复演练历史</h2>
                <span className="wbMuted wbTabular">最近 {drillRuns.length} 次（窗口上限 20）</span>
              </div>

              {drillRuns.length ? (
                <div className="wbRunHistoryList">
                  {drillRuns.map((run, idx) => {
                    const scenarioKey = String(run.scenario || "");
                    const runStatus = String(run.status || "passed");
                    const resultObj =
                      run.result && typeof run.result === "object"
                        ? (run.result as Record<string, unknown>)
                        : null;
                    const expectedKey = String(resultObj?.expected || run.expected || "");
                    const measured = resultObj?.observed_is_measured === true;
                    return (
                      <article key={String(run.id || idx)} className="wbBenchSubCard">
                        <div className="wbBenchSubCardTop">
                          <div>
                            <h3>{DRILL_LABELS[scenarioKey] || scenarioKey || "恢复演练"}</h3>
                            <span className="wbMuted wbTabular">{formatTime(String(run.created_at || ""))}</span>
                          </div>
                          <div className="wbPillGroup">
                            <span className="wbPill wbPill--neutral">
                              {measured ? "实测注入" : "合成期望校验"}
                            </span>
                            <span className={runStatus === "passed" ? "wbPill wbPill--teal" : "wbPill wbPill--danger"}>
                              {runStatus === "passed" ? "通过" : "未通过"}
                            </span>
                          </div>
                        </div>
                        <div className="wbSubheaderMeta">
                          <span>
                            摘要：<code className="wbMono">{shortHash(run.artifact_hash)}</code>
                          </span>
                          {expectedKey ? (
                            <span>期望行为：{DRILL_EXPECTED_LABELS[expectedKey] || expectedKey}</span>
                          ) : null}
                        </div>
                      </article>
                    );
                  })}
                </div>
              ) : (
                <div className="wbEmptyPane wbEmptyPane--compact">
                  <p>尚未运行故障恢复演练。可在左侧选择场景后点击「运行恢复演练」留档。</p>
                </div>
              )}
            </section>

            <section className="wbPane wbBenchPane" aria-label="工程核对包归档">
              <div className="wbPaneHeader">
                <h2>工程核对包归档</h2>
                <span className="wbMuted wbTabular">最近 {evidencePackages.length} 份（窗口上限 20）</span>
              </div>

              {evidencePackages.length ? (
                <div className="wbRunHistoryList">
                  {evidencePackages.map((pkg, idx) => {
                    const pkgData =
                      pkg.package && typeof pkg.package === "object"
                        ? (pkg.package as Record<string, unknown>)
                        : pkg;
                    const counts =
                      pkgData.evidence_counts && typeof pkgData.evidence_counts === "object"
                        ? (pkgData.evidence_counts as Record<string, number>)
                        : null;
                    return (
                      <article key={String(pkg.id || idx)} className="wbBenchSubCard">
                        <div className="wbBenchSubCardTop">
                          <div>
                            <h3 className="wbMono">{String(pkg.id || `核对包 #${idx + 1}`)}</h3>
                            <span className="wbMuted wbTabular">{formatTime(String(pkg.created_at || ""))}</span>
                          </div>
                          <div className="wbActionRow">
                            <span className="wbPill wbPill--warn">待人工上线复核</span>
                            <button
                              type="button"
                              className="wbTonalBtn wbCompactBtn"
                              onClick={() => handleDownloadEvidencePackage(pkg, idx)}
                            >
                              下载脱敏 JSON
                            </button>
                          </div>
                        </div>
                        <div className="wbSubheaderMeta wbTabular">
                          <span>
                            摘要：<code className="wbMono">{shortHash(pkg.artifact_hash)}</code>
                          </span>
                          {counts ? (
                            <span>
                              快照 {counts.slo_snapshots ?? 0} / 演练 {counts.fault_drills ?? 0} / 观测事件{" "}
                              {counts.observability_events ?? 0}
                            </span>
                          ) : null}
                        </div>
                      </article>
                    );
                  })}
                </div>
              ) : (
                <div className="wbEmptyPane wbEmptyPane--compact">
                  <p>尚未生成工程核对包，点击左侧「生成工程核对包」即可归档并下载脱敏 JSON。</p>
                </div>
              )}
            </section>
          </div>
        </div>
      ) : null}
    </section>
  );
}
