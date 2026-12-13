// Author: Antigravity | Date: 2026-12-14 | Tool created by Antigravity
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import type {
  ResearchAnalysisArtifact,
  ResearchAnalysisCatalog,
  ResearchAnalysisJob,
  ResearchAnalysisJobStatus,
  ResearchAnalysisType,
} from "../../../../shared/types/api";
import { ResearchGroupInsightsPanel } from "../components/admin/ResearchGroupInsightsPanel";
import {
  useWorkbenchShortcuts,
  WbAuditTimeline,
  WbInspectorDrawer,
  WbKpiCard,
  WbPaginationBar,
  WbSegmentedTabs,
  type WbAuditTimelineItem,
  type WbSegmentedOption,
} from "../components/admin/WorkbenchPrimitives";
import { PageHeader } from "../components/WebUi";
import { AppLink } from "../router";
import { getStoredAuthUser } from "../services/authState";
import {
  createIdempotencyKey,
  DomainApiError,
  formatResearchSyncError,
  researchAnalysisWorkbenchApi,
  type ResearchAnalysisJobDetail,
  type ResearchArtifactDeletionReason,
} from "../services/domains/researchAnalysisWorkbenchApi";

interface StructuredError {
  status: number;
  code: string;
  message: string;
}

type PendingJobAction =
  | { kind: "suspend" | "cancel"; item: ResearchAnalysisJob }
  | { kind: "delete_artifact"; artifactId: string; analysisType: ResearchAnalysisType };

const PAGE_SIZE = 20;
const MAX_SEARCH_LEN = 100;
const ADMIN_REFRESH_EVENT = "safehome:admin-refresh";

const STATUS_LABELS: Record<ResearchAnalysisJobStatus, string> = {
  queued: "等待执行",
  running: "正在运行",
  succeeded: "已有结果",
  failed: "执行失败",
  canceled: "已取消",
  expired: "已过期",
  suspended: "已暂停",
};

const ANALYSIS_LABELS: Record<ResearchAnalysisType, string> = {
  affect_aggregate: "群体情感线索",
  semantic_network: "语义共现网络",
  family_topology: "家庭结构数据质量",
};

const QUALITY_LABELS: Record<ResearchAnalysisArtifact["quality_status"], string> = {
  sufficient: "样本充分",
  limited: "数据受限",
  insufficient: "样本不足已抑制",
};

const CATEGORY_LABELS: Record<string, string> = {
  anxiety: "焦虑线索",
  anger: "愤怒线索",
  calm: "平静线索",
  fear: "害怕线索",
  guilt: "内疚线索",
  helplessness: "无助线索",
  irritation: "烦躁线索",
  positive: "积极线索",
  sadness: "难过线索",
  shame: "羞愧线索",
  unmapped: "未归类",
  caregiver: "照顾者（合成）",
  child: "孩子（合成）",
  supporter: "支持者（合成）",
};

const PIPELINE_DESCRIPTIONS: Record<ResearchAnalysisType, string> = {
  affect_aggregate: "汇总项目自有合成记录中的情感类别与覆盖情况。",
  semantic_network: "查看合成情感线索的共现节点与连边算法演示。",
  family_topology: "核查合成角色与交互记录的结构完整性（非真实家庭观测）。",
};

const SAMPLE_OPTIONS = [
  { value: 240, label: "240 例全量" },
  { value: 120, label: "120 例" },
  { value: 30, label: "30 例" },
  { value: 4, label: "4 例（抑制测试）" },
] as const;

const DELETION_REASON_OPTIONS: ReadonlyArray<{
  value: ResearchArtifactDeletionReason;
  label: string;
}> = [
  { value: "participant_withdrawal", label: "参与者撤回授权" },
  { value: "retention_expired", label: "保留期限到期" },
  { value: "correction", label: "结果核验更正重建" },
  { value: "model_retired", label: "分析算法或模型退役" },
];

const EVENT_TYPE_LABELS: Record<string, string> = {
  enqueue: "任务入队",
  claim: "执行器领取租约",
  reclaim: "租约超时重领",
  complete: "执行完成并落盘产物",
  fail: "执行失败",
  cancel: "人工取消任务",
  suspend: "任务冻结暂停",
  recover: "人工恢复重试",
  expire: "授权快照过期终止",
};

function classifyError(caught: unknown, fallback: string): StructuredError {
  if (caught instanceof DomainApiError) {
    if (caught.status === 401) {
      return {
        status: 401,
        code: caught.code,
        message: "当前登录会话已过期或尚未认证，请重新登录后继续操作。",
      };
    }
    if (caught.status === 403) {
      return {
        status: 403,
        code: caught.code,
        message: caught.message || "当前账号暂无执行该操作的权限，已为您同步最新任务状态。",
      };
    }
    return {
      status: caught.status,
      code: caught.code,
      message: formatResearchSyncError(caught, fallback),
    };
  }
  return {
    status: 0,
    code: "unknown_error",
    message: formatResearchSyncError(caught, fallback),
  };
}

function formatDateTime(value?: string | null): string {
  if (!value) return "未记录";
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime())
    ? value
    : parsed.toLocaleString("zh-CN", {
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
      });
}

function describeJobDataSource(item: ResearchAnalysisJob): {
  label: string;
  tone: "wbPill--teal" | "wbPill--neutral";
} {
  const result = item.artifact?.metrics?.result;
  if (result && result.data_mode === "project_owned_synthetic_only") {
    return { label: "项目自有合成基准", tone: "wbPill--teal" };
  }
  if (typeof item.parameters?.synthetic_sample_size === "number") {
    return { label: "含合成参数（以快照来源为准）", tone: "wbPill--neutral" };
  }
  return { label: "授权快照", tone: "wbPill--neutral" };
}

export function ResearchAnalysisWorkbench() {
  const [items, setItems] = useState<ResearchAnalysisJob[]>([]);
  const [catalog, setCatalog] = useState<ResearchAnalysisCatalog | null>(null);
  const [catalogError, setCatalogError] = useState<StructuredError | null>(null);
  const [status, setStatus] = useState<ResearchAnalysisJobStatus | "">("");
  const [pipelineFilter, setPipelineFilter] = useState<ResearchAnalysisType | "">("");
  const [searchInput, setSearchInput] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [page, setPage] = useState(1);

  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState("");
  const [listError, setListError] = useState<StructuredError | null>(null);
  const [actionError, setActionError] = useState<StructuredError | null>(null);
  const [notice, setNotice] = useState("");

  const [sampleSize, setSampleSize] = useState<number>(240);
  const [snapshotId, setSnapshotId] = useState("");
  const [customType, setCustomType] = useState<ResearchAnalysisType>("affect_aggregate");
  const [customMinCount, setCustomMinCount] = useState<number>(5);
  const [globalCounts, setGlobalCounts] = useState<Record<string, number>>({});
  const [snapshotOptions, setSnapshotOptions] = useState<string[]>([]);
  const [total, setTotal] = useState(0);

  // Artifact drawer state
  const [artifact, setArtifact] = useState<ResearchAnalysisArtifact | null>(null);
  const [artifactError, setArtifactError] = useState("");
  const [artifactExporting, setArtifactExporting] = useState<"" | "csv" | "json">("");

  // Job event detail drawer state
  const [jobDetail, setJobDetail] = useState<ResearchAnalysisJobDetail | null>(null);
  const [jobDetailOpen, setJobDetailOpen] = useState(false);
  const [jobDetailLoading, setJobDetailLoading] = useState(false);
  const [jobDetailError, setJobDetailError] = useState("");

  // Confirmation modal (cancel / suspend / delete artifact)
  const confirmation = useRef<HTMLDialogElement>(null);
  const [pendingAction, setPendingAction] = useState<PendingJobAction | null>(null);
  const [deleteReason, setDeleteReason] = useState<ResearchArtifactDeletionReason>("correction");

  // Group insights sync counter
  const [groupRefreshSignal, setGroupRefreshSignal] = useState(0);

  // Refs for stale-response guards, aborts, stable idempotency keys, and shortcuts
  const jobsReqSeqRef = useRef(0);
  const jobsAbortRef = useRef<AbortController | null>(null);
  const catalogReqSeqRef = useRef(0);
  const catalogAbortRef = useRef<AbortController | null>(null);
  const detailReqSeqRef = useRef(0);
  const detailAbortRef = useRef<AbortController | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const quickSyntheticKeyRef = useRef<{ signature: string; key: string } | null>(null);
  const customJobKeyRef = useRef<{ signature: string; key: string } | null>(null);

  const user = getStoredAuthUser();
  const isAdmin = user?.role === "admin";
  const disabled = loading || Boolean(busy);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearch(searchInput.trim().slice(0, MAX_SEARCH_LEN));
      setPage(1);
    }, 260);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  const loadCatalog = useCallback(async () => {
    const seq = ++catalogReqSeqRef.current;
    catalogAbortRef.current?.abort();
    const controller = new AbortController();
    catalogAbortRef.current = controller;
    setCatalogError(null);
    try {
      const next = await researchAnalysisWorkbenchApi.getCatalog({ signal: controller.signal });
      if (seq !== catalogReqSeqRef.current) return;
      setCatalog(next);
    } catch (caught) {
      if (caught instanceof DomainApiError && caught.code === "aborted") return;
      if (seq !== catalogReqSeqRef.current) return;
      setCatalogError(classifyError(caught, "分析管线目录读取失败，请稍后重试。"));
    }
  }, []);

  const loadJobs = useCallback(async () => {
    const seq = ++jobsReqSeqRef.current;
    jobsAbortRef.current?.abort();
    const controller = new AbortController();
    jobsAbortRef.current = controller;

    setLoading(true);
    setListError(null);
    try {
      const offset = (page - 1) * PAGE_SIZE;
      const result = await researchAnalysisWorkbenchApi.listJobs(
        {
          status,
          pipeline: pipelineFilter,
          q: debouncedSearch || undefined,
          limit: PAGE_SIZE,
          offset,
        },
        { signal: controller.signal },
      );
      if (seq !== jobsReqSeqRef.current) return;
      setItems(result.items);
      setTotal(result.total);
      setGlobalCounts(result.counts || { total: result.total });
      setSnapshotOptions((previous) =>
        Array.from(new Set([...previous, ...result.items.map((item) => item.snapshot_id)])).slice(
          0,
          50,
        ),
      );
    } catch (caught) {
      if (caught instanceof DomainApiError && caught.code === "aborted") return;
      if (seq !== jobsReqSeqRef.current) return;
      setItems([]);
      setTotal(0);
      setListError(classifyError(caught, "在线分析任务队列读取失败，请重试。"));
    } finally {
      if (seq === jobsReqSeqRef.current) {
        setLoading(false);
      }
    }
  }, [debouncedSearch, page, pipelineFilter, status]);

  useEffect(() => {
    void loadCatalog();
    return () => {
      catalogAbortRef.current?.abort();
    };
  }, [loadCatalog]);

  useEffect(() => {
    void loadJobs();
    return () => {
      jobsAbortRef.current?.abort();
    };
  }, [loadJobs]);

  useEffect(() => {
    const onGlobalRefresh = () => {
      setActionError(null);
      setNotice("");
      void loadCatalog();
      void loadJobs();
      setGroupRefreshSignal((n) => n + 1);
    };
    window.addEventListener(ADMIN_REFRESH_EVENT, onGlobalRefresh);
    return () => window.removeEventListener(ADMIN_REFRESH_EVENT, onGlobalRefresh);
  }, [loadCatalog, loadJobs]);

  useEffect(() => {
    const dialog = confirmation.current;
    if (!dialog) return;
    if (pendingAction) {
      if (!dialog.open) dialog.showModal();
    } else if (dialog.open) {
      dialog.close();
    }
  }, [pendingAction]);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(""), 4500);
    return () => window.clearTimeout(timer);
  }, [notice]);

  useWorkbenchShortcuts({
    enabled: true,
    onFocusSearch: () => searchInputRef.current?.focus(),
    onEscape: () => {
      if (!busy) {
        setPendingAction(null);
        setArtifact(null);
        setJobDetailOpen(false);
      }
    },
  });

  const summaryCounts = useMemo(() => {
    const inFlight = (globalCounts.queued || 0) + (globalCounts.running || 0);
    const results = globalCounts.succeeded || 0;
    const attention =
      (globalCounts.failed || 0) +
      (globalCounts.suspended || 0) +
      (globalCounts.canceled || 0) +
      (globalCounts.expired || 0);
    return {
      total: globalCounts.total ?? total,
      inFlight,
      results,
      attention,
    };
  }, [globalCounts, total]);

  const statusTabOptions = useMemo<ReadonlyArray<WbSegmentedOption<ResearchAnalysisJobStatus | "">>>(
    () => [
      { value: "", label: "全部", count: globalCounts.total ?? total },
      { value: "queued", label: "等待中", count: globalCounts.queued || 0 },
      { value: "running", label: "运行中", count: globalCounts.running || 0 },
      { value: "succeeded", label: "已有结果", count: globalCounts.succeeded || 0, tone: "ok" },
      {
        value: "failed",
        label: "失败",
        count: globalCounts.failed || 0,
        tone: (globalCounts.failed || 0) > 0 ? "danger" : "neutral",
      },
      { value: "suspended", label: "已暂停", count: globalCounts.suspended || 0, tone: "warn" },
      { value: "canceled", label: "已取消", count: globalCounts.canceled || 0 },
      { value: "expired", label: "已过期", count: globalCounts.expired || 0 },
    ],
    [globalCounts, total],
  );

  const sampleTabOptions = useMemo<ReadonlyArray<WbSegmentedOption<string>>>(
    () =>
      SAMPLE_OPTIONS.map((opt) => ({
        value: String(opt.value),
        label: opt.label,
      })),
    [],
  );

  const handleMutationError = useCallback(
    async (caught: unknown, fallback: string) => {
      const structured = classifyError(caught, fallback);
      setActionError(structured);
      if (structured.status === 401) {
        setArtifact(null);
        setJobDetailOpen(false);
        setPendingAction(null);
        setListError(structured);
        return structured;
      }
      if ([403, 404, 409, 410].includes(structured.status)) {
        await loadJobs();
      }
      return structured;
    },
    [loadJobs],
  );

  const perform = async (key: string, action: () => Promise<void>, fallback: string) => {
    if (busy) return;
    setBusy(key);
    setActionError(null);
    setNotice("");
    try {
      await action();
    } catch (caught) {
      await handleMutationError(caught, fallback);
    } finally {
      setBusy("");
    }
  };

  const runSynthetic = (analysisType: ResearchAnalysisType) =>
    perform(
      analysisType,
      async () => {
        const payload = {
          analysis_type: analysisType,
          synthetic_sample_size: sampleSize,
          minimum_count: 5,
        };
        const signature = JSON.stringify(payload);
        if (!quickSyntheticKeyRef.current || quickSyntheticKeyRef.current.signature !== signature) {
          quickSyntheticKeyRef.current = {
            signature,
            key: createIdempotencyKey("web-syn"),
          };
        }
        const idempotencyKey = quickSyntheticKeyRef.current.key;
        try {
          const result = await researchAnalysisWorkbenchApi.runQuickSynthetic(
            payload,
            idempotencyKey,
          );
          // Rotate key only after successful execution so retries of failed calls stay idempotent.
          quickSyntheticKeyRef.current = null;
          await loadJobs();
          setArtifact(result.job.artifact || null);
          setArtifactError("");
          setNotice("合成基准分析已完成并生成脱敏聚合产物。");
        } catch (caught) {
          if (
            caught instanceof DomainApiError &&
            caught.status === 409 &&
            caught.code === "idempotency_conflict"
          ) {
            quickSyntheticKeyRef.current = null;
          }
          throw caught;
        }
      },
      "合成分析运行失败，请检查权限或执行器状态后重试。",
    );

  const createCustomJob = () =>
    perform(
      "custom",
      async () => {
        const pipeline = catalog?.pipelines.find(
          (candidate) => candidate.analysis_type === customType,
        );
        if (!pipeline) return;
        const normalizedSnapshot = snapshotId.trim();
        const normalizedMin = Math.max(5, Math.min(50, Math.trunc(customMinCount || 5)));
        const input = {
          snapshot_id: normalizedSnapshot,
          analysis_type: pipeline.analysis_type,
          analysis_version: pipeline.analysis_version,
          resource_hash: pipeline.resource_hash,
          // Do not inject synthetic_sample_size onto manually entered snapshots.
          parameters: { minimum_count: normalizedMin },
        };
        const signature = JSON.stringify(input);
        if (!customJobKeyRef.current || customJobKeyRef.current.signature !== signature) {
          customJobKeyRef.current = {
            signature,
            key: createIdempotencyKey("web-job"),
          };
        }
        try {
          await researchAnalysisWorkbenchApi.createJob(input, customJobKeyRef.current.key);
          customJobKeyRef.current = null;
          setPage(1);
          await loadJobs();
          setNotice("自定义快照分析任务已加入队列。");
        } catch (caught) {
          if (
            caught instanceof DomainApiError &&
            caught.status === 409 &&
            caught.code === "idempotency_conflict"
          ) {
            customJobKeyRef.current = null;
          }
          throw caught;
        }
      },
      "创建自定义分析任务失败，请核对快照编号与权限。",
    );

  const operateJob = (
    item: ResearchAnalysisJob,
    action: "execute" | "suspend" | "recover" | "cancel",
  ) =>
    perform(
      item.id,
      async () => {
        if (action === "execute") {
          await researchAnalysisWorkbenchApi.executeSyntheticJob(item.id);
        } else if (action === "suspend") {
          await researchAnalysisWorkbenchApi.suspendJob(item.id, "resource_disabled");
        } else if (action === "recover") {
          await researchAnalysisWorkbenchApi.recoverJob(item.id, "operator_retry");
        } else {
          await researchAnalysisWorkbenchApi.cancelJob(item.id);
        }
        if (artifact && artifact.job_id === item.id && (action === "suspend" || action === "cancel")) {
          setArtifact(null);
        }
        await loadJobs();
        setNotice(
          action === "recover"
            ? "任务已恢复至队列，可重新执行校验。"
            : action === "cancel"
              ? "任务已取消并记录审计事件。"
              : action === "suspend"
                ? "任务与关联派生结果已暂停冻结。"
                : "合成校验已执行完成。",
        );
      },
      "任务状态更新失败，已刷新队列以核对最新状态。",
    );

  const deleteArtifactAction = (artifactId: string, reasonCode: ResearchArtifactDeletionReason) =>
    perform(
      `delete-${artifactId}`,
      async () => {
        await researchAnalysisWorkbenchApi.deleteArtifact(artifactId, reasonCode);
        if (artifact?.id === artifactId) {
          setArtifact(null);
        }
        await loadJobs();
        setNotice("派生聚合产物已按受控原因删除并写入审计。");
      },
      "删除派生聚合产物失败，已同步最新任务状态。",
    );

  const openJobDetailDrawer = useCallback(
    async (jobId: string) => {
      const seq = ++detailReqSeqRef.current;
      detailAbortRef.current?.abort();
      const controller = new AbortController();
      detailAbortRef.current = controller;

      setJobDetailOpen(true);
      setJobDetailLoading(true);
      setJobDetailError("");
      setJobDetail(null);

      try {
        const detail = await researchAnalysisWorkbenchApi.getJob(jobId, {
          signal: controller.signal,
        });
        if (seq !== detailReqSeqRef.current) return;
        setJobDetail(detail);
      } catch (caught) {
        if (caught instanceof DomainApiError && caught.code === "aborted") return;
        if (seq !== detailReqSeqRef.current) return;
        const structured = await handleMutationError(caught, "无法读取该任务的事件明细。");
        setJobDetailError(structured.message);
      } finally {
        if (seq === detailReqSeqRef.current) {
          setJobDetailLoading(false);
        }
      }
    },
    [handleMutationError],
  );

  // Always re-verify artifact with backend before viewing, downloading JSON, or exporting CSV.
  const fetchFreshArtifactAndExport = async (
    artifactId: string,
    mode: "inspect" | "json" | "csv",
  ) => {
    setArtifactError("");
    if (mode === "csv" || mode === "json") {
      setArtifactExporting(mode);
    }
    try {
      const fresh = await researchAnalysisWorkbenchApi.getArtifact(artifactId);
      setArtifact(fresh);
      if (mode === "json") {
        downloadArtifactJson(fresh);
        setNotice("已完成实时权限与完整性复核，聚合 JSON 产物已导出。");
      } else if (mode === "csv") {
        exportCsv(fresh);
        setNotice("已完成实时权限与完整性复核，聚合 CSV 表格已导出。");
      }
    } catch (caught) {
      const structured = await handleMutationError(
        caught,
        "该聚合产物可能已被冻结、删除或当前账号权限已失效，无法导出。",
      );
      // Invalidate stale cached artifact if backend denies or reports gone/conflict.
      if ([401, 403, 404, 409, 410].includes(structured.status)) {
        setArtifact(null);
      } else {
        setArtifactError(structured.message);
      }
    } finally {
      setArtifactExporting("");
    }
  };

  const inspectArtifactFromRow = (item: ResearchAnalysisJob, mode: "inspect" | "json" | "csv") =>
    perform(
      item.id,
      async () => {
        if (!item.result_artifact_id) return;
        await fetchFreshArtifactAndExport(item.result_artifact_id, mode);
      },
      "聚合产物读取失败，已同步最新任务状态。",
    );

  const jobTimelineItems = useMemo<WbAuditTimelineItem[]>(() => {
    if (!jobDetail?.events?.length) return [];
    return jobDetail.events.map((ev) => {
      const tone: WbAuditTimelineItem["tone"] =
        ev.event_type === "fail" || ev.event_type === "expire"
          ? "danger"
          : ev.event_type === "complete"
            ? "ok"
            : ev.event_type === "suspend" || ev.event_type === "cancel"
              ? "warn"
              : "neutral";
      const transition =
        ev.from_status || ev.to_status
          ? `${STATUS_LABELS[ev.from_status as ResearchAnalysisJobStatus] || ev.from_status || "初始"} → ${
              STATUS_LABELS[ev.to_status as ResearchAnalysisJobStatus] || ev.to_status || "未知"
            }`
          : undefined;
      const reasonDetail = ev.error_code
        ? `错误原因：${failureReason(ev.error_code)}`
        : ev.metadata && typeof ev.metadata.reason_code === "string"
          ? `操作原因代码：${ev.metadata.reason_code}`
          : undefined;
      return {
        id: ev.id,
        title: EVENT_TYPE_LABELS[ev.event_type] || ev.event_type,
        timestamp: formatDateTime(ev.created_at),
        detail: transition,
        meta: reasonDetail,
        tone,
      };
    });
  }, [jobDetail]);

  const hasMore = (page - 1) * PAGE_SIZE + items.length < total;
  const activeError = listError || actionError;

  return (
    <section
      className="dashboardShell researchAnalysisWorkbench researchNotebook"
      aria-labelledby="analysis-title"
      aria-busy={disabled}
    >
      <PageHeader className="dashboardHeader">
        <div>
          <h1 id="analysis-title">在线分析任务与群体洞察</h1>
          <p className="summary">
            运行项目自有合成样本校验、按服务端真分页管理分析队列与任务事件，并核查脱敏聚合产物与群体趋势。
          </p>
        </div>
        <div className="dashboardActions">
          <AppLink className="secondaryButton" to="/dashboard">
            返回总览
          </AppLink>
          <button
            className="secondaryButton"
            type="button"
            onClick={() => {
              void loadCatalog();
              void loadJobs();
              setGroupRefreshSignal((n) => n + 1);
            }}
            disabled={disabled}
          >
            {loading ? "同步中..." : "刷新工作台"}
          </button>
        </div>
      </PageHeader>

      {activeError ? (
        <div className="wbToast wbToast--error" role="alert">
          <div className="wbDetailBlock">
            <strong>
              {activeError.status === 401
                ? "登录会话已失效"
                : activeError.status === 403
                  ? "权限边界提示"
                  : activeError.status === 409
                    ? "状态冲突提示（已刷新队列）"
                    : "操作或读取失败"}
            </strong>
            <p className="wbMutedNote">{activeError.message}</p>
            <div className="wbPillGroup">
              {activeError.status === 401 ? (
                <AppLink className="primaryButton" to="/login">
                  前往重新登录
                </AppLink>
              ) : (
                <button
                  type="button"
                  className="secondaryButton"
                  onClick={() => {
                    setActionError(null);
                    void loadJobs();
                  }}
                >
                  重新同步任务
                </button>
              )}
            </div>
          </div>
        </div>
      ) : null}

      {notice && !artifact ? (
        <div className="wbToast wbToast--success wbFloatingToast" role="status">
          <span>{notice}</span>
          <button
            type="button"
            className="wbToastDismiss"
            onClick={() => setNotice("")}
            aria-label="关闭通知"
          >
            ×
          </button>
        </div>
      ) : null}

      <div className="wbKpiStrip wbKpiStrip--4" aria-label="授权分析任务统计">
        <WbKpiCard
          label="全部授权任务"
          value={summaryCounts.total}
          meta="当前检索与管线范围内的任务总数"
          active={status === ""}
          onClick={() => {
            setStatus("");
            setPage(1);
          }}
        />
        <WbKpiCard
          label="等待与运行中"
          value={summaryCounts.inFlight}
          meta={`等待 ${globalCounts.queued || 0} / 运行中 ${globalCounts.running || 0}`}
          tone={summaryCounts.inFlight > 0 ? "warn" : "default"}
          active={status === "queued" || status === "running"}
          onClick={() => {
            setStatus((globalCounts.running || 0) > 0 ? "running" : "queued");
            setPage(1);
          }}
        />
        <WbKpiCard
          label="已生成聚合结果"
          value={summaryCounts.results}
          meta="支持实时复核并导出 JSON / CSV"
          tone="teal"
          active={status === "succeeded"}
          onClick={() => {
            setStatus("succeeded");
            setPage(1);
          }}
        />
        <WbKpiCard
          label="失败 / 暂停 / 终止"
          value={summaryCounts.attention}
          meta={`失败 ${globalCounts.failed || 0} / 暂停 ${globalCounts.suspended || 0} / 终止 ${(globalCounts.canceled || 0) + (globalCounts.expired || 0)}`}
          tone={summaryCounts.attention > 0 ? "danger" : "muted"}
          active={status === "failed" || status === "suspended"}
          onClick={() => {
            setStatus((globalCounts.failed || 0) > 0 ? "failed" : "suspended");
            setPage(1);
          }}
        />
      </div>

      <section
        className="panel analysisCatalog"
        aria-labelledby="analysis-catalog-title"
        id="web-researchanalysisworkbench-1"
        tabIndex={-1}
      >
        <div className="sectionHeader">
          <div>
            <h2 id="analysis-catalog-title">可用分析管线（项目自有合成基准）</h2>
            <p className="rdScopeFootnote">
              快速运行仅使用项目自有合成样本演示算法与隐私抑制阈值，同参数失败重试自动复用稳定幂等键。
            </p>
          </div>
          <div className="wbToolbarGroup">
            <span>合成样本量</span>
            <WbSegmentedTabs
              options={sampleTabOptions}
              value={String(sampleSize)}
              onChange={(next) => {
                setSampleSize(Number(next));
                quickSyntheticKeyRef.current = null;
              }}
              ariaLabel="合成样本量"
              layoutId="admin17-sample-size"
              compact
            />
          </div>
        </div>

        {catalogError ? (
          <div className="wbToast wbToast--error" role="alert">
            <span>{catalogError.message}</span>
            <button type="button" className="secondaryButton" onClick={() => void loadCatalog()}>
              重试加载目录
            </button>
          </div>
        ) : null}

        <div className="analysisPipelineGrid">
          {(catalog?.pipelines || []).map((pipeline) => (
            <article key={pipeline.analysis_type} className="analysisPipelineCard">
              <div className="wbPipelineTitle">
                <h3>{ANALYSIS_LABELS[pipeline.analysis_type]}</h3>
                <code className="wbPill">{pipeline.analysis_version}</code>
              </div>
              <p>{PIPELINE_DESCRIPTIONS[pipeline.analysis_type]}</p>
              <span>最小样本量：{pipeline.minimum_sample} 例（仅合成基准）</span>
              <button
                className="secondaryButton"
                type="button"
                disabled={disabled}
                onClick={() => void runSynthetic(pipeline.analysis_type)}
              >
                {busy === pipeline.analysis_type ? "运行中..." : "运行合成校验"}
              </button>
            </article>
          ))}
        </div>

        <details className="analysisAdvanced">
          <summary>高级：使用已有授权快照入队自定义任务</summary>
          <p className="rdScopeFootnote" style={{ marginBottom: "10px" }}>
            自定义任务直接绑定已授权快照编号（不附加合成样本参数）。注意：在线合成执行器拒绝处理真实参与者快照，真实快照仅在离线受控审批流程中执行。
          </p>
          <form
            className="analysisCustomForm"
            onSubmit={(event) => {
              event.preventDefault();
              void createCustomJob();
            }}
          >
            <label className="compactField">
              <span>从当前队列选择已有快照</span>
              <select
                value={snapshotOptions.includes(snapshotId) ? snapshotId : ""}
                onChange={(event) => {
                  setSnapshotId(event.target.value);
                  customJobKeyRef.current = null;
                }}
                disabled={disabled}
              >
                <option value="">手动输入快照编号</option>
                {snapshotOptions.map((id) => (
                  <option key={id} value={id}>
                    {id}
                  </option>
                ))}
              </select>
            </label>
            <label className="compactField">
              <span>授权快照编号（可手动填写）</span>
              <input
                value={snapshotId}
                maxLength={191}
                onChange={(event) => {
                  setSnapshotId(event.target.value);
                  customJobKeyRef.current = null;
                }}
                required
                disabled={disabled}
              />
            </label>
            <label className="compactField">
              <span>分析管线</span>
              <select
                value={customType}
                onChange={(event) => {
                  setCustomType(event.target.value as ResearchAnalysisType);
                  customJobKeyRef.current = null;
                }}
                disabled={disabled}
              >
                {Object.entries(ANALYSIS_LABELS).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <label className="compactField">
              <span>最小计数门槛（5–50）</span>
              <input
                type="number"
                min={5}
                max={50}
                value={customMinCount}
                onChange={(event) => {
                  setCustomMinCount(Number(event.target.value));
                  customJobKeyRef.current = null;
                }}
                disabled={disabled}
              />
            </label>
            <button
              className="secondaryButton"
              type="submit"
              disabled={disabled || !snapshotId.trim() || !catalog}
            >
              {busy === "custom" ? "入队中..." : "创建任务"}
            </button>
          </form>
        </details>
      </section>

      <section
        className="panel"
        aria-labelledby="analysis-queue-title"
        id="web-researchanalysisworkbench-2"
        tabIndex={-1}
      >
        <div className="sectionHeader">
          <div>
            <h2 id="analysis-queue-title">任务队列（服务端分页）</h2>
            <p className="rdScopeFootnote">
              支持按任务状态、分析管线与编号关键词进行服务端筛选与分页，所有操作均经授权范围复核。
            </p>
          </div>
          <span className="wbPill wbTabular">
            命中 {total} 项（全状态 {summaryCounts.total} 项）
          </span>
        </div>

        <div className="wbToolbar wbToolbar--split">
          <WbSegmentedTabs
            options={statusTabOptions}
            value={status}
            onChange={(next) => {
              setStatus(next);
              setPage(1);
            }}
            ariaLabel="任务状态筛选"
            layoutId="admin17-status-tabs"
            compact
          />
          <div className="wbToolbarGroup">
            <div className="wbSearchBox">
              <input
                ref={searchInputRef}
                type="search"
                maxLength={MAX_SEARCH_LEN}
                value={searchInput}
                onChange={(event) => setSearchInput(event.target.value)}
                placeholder="按 / 搜索任务编号、管线或版本..."
                aria-label="搜索分析任务"
              />
              {searchInput ? (
                <button
                  type="button"
                  className="wbSearchClear"
                  aria-label="清空搜索"
                  onClick={() => {
                    setSearchInput("");
                    setDebouncedSearch("");
                    setPage(1);
                  }}
                >
                  ×
                </button>
              ) : null}
            </div>
            <label className="wbToolbarGroup">
              <span>管线</span>
              <select
                className="wbSelect"
                value={pipelineFilter}
                onChange={(event) => {
                  setPipelineFilter(event.target.value as ResearchAnalysisType | "");
                  setPage(1);
                }}
              >
                <option value="">全部管线</option>
                {Object.entries(ANALYSIS_LABELS).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
          </div>
        </div>

        {loading ? (
          <p role="status" className="wbMuted">
            正在同步分析任务列表...
          </p>
        ) : null}
        {!loading && !listError && !items.length ? (
          <div className="emptyState">
            <strong>没有符合条件的任务</strong>
            <p>调整状态、管线或关键词筛选，或点击上方运行一次合成样本校验。</p>
          </div>
        ) : null}

        {items.length > 0 ? (
          <div className="analysisTableScroll">
            <table className="wbAnalysisTable">
              <caption className="srOnly">在线分析任务列表</caption>
              <thead>
                <tr>
                  <th scope="col">管线 / 任务短号</th>
                  <th scope="col">状态</th>
                  <th scope="col">数据源与样本量</th>
                  <th scope="col">隐私与质量</th>
                  <th scope="col">创建时间</th>
                  <th scope="col">操作</th>
                </tr>
              </thead>
              <tbody>
                {items.map((item) => {
                  const dataSource = describeJobDataSource(item);
                  const canCancel =
                    (isAdmin || item.created_by === user?.id) &&
                    ["queued", "running", "failed", "suspended"].includes(item.status);
                  return (
                    <tr key={item.id}>
                      <td>
                        <strong>{ANALYSIS_LABELS[item.analysis_type]}</strong>
                        <code title={item.id}>{item.id.slice(0, 12)}</code>
                        <span className="wbMuted">版本 {item.analysis_version}</span>
                      </td>
                      <td>
                        <span
                          className={
                            "wbPill " +
                            (item.status === "failed"
                              ? "wbPill--danger"
                              : item.status === "succeeded"
                                ? "wbPill--ok"
                                : "wbPill--warn")
                          }
                        >
                          {STATUS_LABELS[item.status]}
                        </span>
                        {item.last_error_code ? <p>{failureReason(item.last_error_code)}</p> : null}
                        {item.status === "failed" ? (
                          <span className="wbTabular">
                            已失败 {item.attempt_count} / {item.max_attempts} 次
                          </span>
                        ) : null}
                      </td>
                      <td>
                        <span className={`wbPill ${dataSource.tone}`}>{dataSource.label}</span>
                        <code title={item.snapshot_id}>{item.snapshot_id.slice(0, 12)}</code>
                        <span className="wbTabular">
                          {item.artifact?.metrics.sample_size !== undefined
                            ? `${item.artifact.metrics.sample_size} 例`
                            : typeof item.parameters?.synthetic_sample_size === "number"
                              ? `设定 ${item.parameters.synthetic_sample_size} 例`
                              : "待执行计算"}
                        </span>
                      </td>
                      <td>
                        {item.artifact ? (
                          <span
                            className={
                              "wbPill " +
                              (item.artifact.quality_status === "sufficient"
                                ? "wbPill--ok"
                                : "wbPill--warn")
                            }
                          >
                            {QUALITY_LABELS[item.artifact.quality_status]}
                          </span>
                        ) : (
                          <span className="wbMuted">暂无可用产物</span>
                        )}
                      </td>
                      <td className="wbTabular">
                        <time dateTime={item.created_at}>{formatDateTime(item.created_at)}</time>
                      </td>
                      <td>
                        <div className="analysisJobActions">
                          <button
                            className="wbGhostBtn"
                            type="button"
                            disabled={disabled}
                            onClick={() => void openJobDetailDrawer(item.id)}
                          >
                            事件明细
                          </button>
                          {isAdmin && item.status === "queued" ? (
                            <button
                              className="secondaryButton"
                              type="button"
                              disabled={disabled}
                              onClick={() => void operateJob(item, "execute")}
                            >
                              执行合成校验
                            </button>
                          ) : null}
                          {isAdmin && ["queued", "running", "failed"].includes(item.status) ? (
                            <button
                              className="secondaryButton"
                              type="button"
                              disabled={disabled}
                              onClick={() => setPendingAction({ kind: "suspend", item })}
                            >
                              暂停任务
                            </button>
                          ) : null}
                          {isAdmin && ["failed", "suspended"].includes(item.status) ? (
                            <button
                              className="secondaryButton"
                              type="button"
                              disabled={disabled}
                              onClick={() => void operateJob(item, "recover")}
                            >
                              恢复重试
                            </button>
                          ) : null}
                          {canCancel ? (
                            <button
                              className="secondaryButton"
                              type="button"
                              disabled={disabled}
                              onClick={() => setPendingAction({ kind: "cancel", item })}
                            >
                              取消任务
                            </button>
                          ) : null}
                          {item.result_artifact_id ? (
                            <>
                              <button
                                className="secondaryButton"
                                type="button"
                                disabled={disabled}
                                onClick={() => void inspectArtifactFromRow(item, "inspect")}
                              >
                                查看产物明细
                              </button>
                              <button
                                className="secondaryButton"
                                type="button"
                                disabled={disabled}
                                onClick={() => void inspectArtifactFromRow(item, "json")}
                              >
                                导出 JSON
                              </button>
                              <button
                                className="secondaryButton"
                                type="button"
                                disabled={disabled}
                                onClick={() => void inspectArtifactFromRow(item, "csv")}
                              >
                                导出 CSV
                              </button>
                              {isAdmin ? (
                                <button
                                  className="wbDangerOutlineBtn"
                                  type="button"
                                  disabled={disabled}
                                  onClick={() => {
                                    setDeleteReason("correction");
                                    setPendingAction({
                                      kind: "delete_artifact",
                                      artifactId: item.result_artifact_id!,
                                      analysisType: item.analysis_type,
                                    });
                                  }}
                                >
                                  删除产物
                                </button>
                              ) : null}
                            </>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : null}

        {!listError ? (
          <WbPaginationBar
            page={page}
            pageSize={PAGE_SIZE}
            total={total}
            hasMore={hasMore}
            busy={loading}
            onPageChange={(nextPage) => setPage(nextPage)}
            summaryLabel="在线分析任务"
          />
        ) : null}
      </section>

      <ResearchGroupInsightsPanel
        refreshSignal={groupRefreshSignal}
        layoutIdPrefix="admin17-group-window"
      />

      <WbInspectorDrawer
        open={Boolean(artifact)}
        title={artifact ? `${ANALYSIS_LABELS[artifact.analysis_type]}产物明细` : "产物明细"}
        subtitle={
          artifact
            ? `版本 ${artifact.analysis_version} / 样本量 ${artifact.metrics.sample_size} 例`
            : undefined
        }
        width="lg"
        onClose={() => {
          setArtifact(null);
          setArtifactError("");
        }}
      >
        {artifact ? (
          <div className="wbDetailStack">
            {notice ? (
              <div className="wbToast wbToast--success" role="status">
                <span>{notice}</span>
              </div>
            ) : null}
            {artifactError ? (
              <div className="wbToast wbToast--error" role="alert">
                <span>{artifactError}</span>
              </div>
            ) : null}

            <div className="wbPillGroup">
              <span
                className={`wbPill ${
                  artifact.quality_status === "sufficient" ? "wbPill--teal" : "wbPill--warn"
                }`}
              >
                质量：{QUALITY_LABELS[artifact.quality_status]}
              </span>
              <span className="wbPill wbPill--neutral wbTabular">
                覆盖率 {(artifact.metrics.coverage_rate * 100).toFixed(1)}%
              </span>
              <span className="wbPill wbPill--neutral wbTabular">
                未归类率 {(artifact.metrics.unknown_rate * 100).toFixed(1)}%
              </span>
              <span className="wbPill wbPill--neutral wbTabular">
                样本量 {artifact.metrics.sample_size} 例
              </span>
            </div>

            <p className="analysisHash">
              校验哈希 <code className="wbMono">{artifact.artifact_hash}</code>
            </p>

            <div className="wbToolbarGroup">
              <button
                className="secondaryButton"
                type="button"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(artifact.artifact_hash);
                    setNotice("校验哈希已复制。");
                  } catch {
                    setArtifactError("复制失败，请选中校验哈希手动复制。");
                  }
                }}
              >
                复制哈希
              </button>
              <button
                className="secondaryButton"
                type="button"
                disabled={Boolean(artifactExporting) || disabled}
                onClick={() => void fetchFreshArtifactAndExport(artifact.id, "json")}
              >
                {artifactExporting === "json" ? "核验导出中..." : "实时核验并导出 JSON"}
              </button>
              <button
                className="primaryButton"
                type="button"
                disabled={Boolean(artifactExporting) || disabled}
                onClick={() => void fetchFreshArtifactAndExport(artifact.id, "csv")}
              >
                {artifactExporting === "csv" ? "核验导出中..." : "实时核验并导出 CSV"}
              </button>
              {isAdmin ? (
                <button
                  className="wbDangerOutlineBtn"
                  type="button"
                  disabled={Boolean(artifactExporting) || disabled}
                  onClick={() => {
                    setDeleteReason("correction");
                    setPendingAction({
                      kind: "delete_artifact",
                      artifactId: artifact.id,
                      analysisType: artifact.analysis_type,
                    });
                  }}
                >
                  删除该产物
                </button>
              ) : null}
            </div>

            <ArtifactDetails artifact={artifact} />
            <p className="fieldHint">{artifact.boundary_notice}</p>
          </div>
        ) : null}
      </WbInspectorDrawer>

      <WbInspectorDrawer
        open={jobDetailOpen}
        title={
          jobDetail
            ? `任务事件明细：${ANALYSIS_LABELS[jobDetail.analysis_type]}`
            : "任务事件明细"
        }
        subtitle={jobDetail ? `任务编号 ${jobDetail.id}` : undefined}
        width="md"
        onClose={() => {
          detailAbortRef.current?.abort();
          setJobDetailOpen(false);
        }}
      >
        {jobDetailLoading ? (
          <p className="wbMuted" role="status">
            正在读取任务详情与审计事件链...
          </p>
        ) : jobDetailError ? (
          <div className="wbToast wbToast--error" role="alert">
            <span>{jobDetailError}</span>
          </div>
        ) : jobDetail ? (
          <div className="wbDetailStack">
            <div className="wbDetailKvList">
              <div className="wbDetailKvRow">
                <span className="wbDetailKvLabel">当前状态</span>
                <span className="wbDetailKvValue">{STATUS_LABELS[jobDetail.status]}</span>
              </div>
              <div className="wbDetailKvRow">
                <span className="wbDetailKvLabel">数据来源判定</span>
                <span className="wbDetailKvValue">{describeJobDataSource(jobDetail).label}</span>
              </div>
              <div className="wbDetailKvRow">
                <span className="wbDetailKvLabel">快照编号</span>
                <span className="wbDetailKvValue wbMono">{jobDetail.snapshot_id}</span>
              </div>
              <div className="wbDetailKvRow">
                <span className="wbDetailKvLabel">算法版本</span>
                <span className="wbDetailKvValue wbMono">{jobDetail.analysis_version}</span>
              </div>
              <div className="wbDetailKvRow">
                <span className="wbDetailKvLabel">重试次数</span>
                <span className="wbDetailKvValue wbTabular">
                  {jobDetail.attempt_count} / {jobDetail.max_attempts}
                </span>
              </div>
              <div className="wbDetailKvRow">
                <span className="wbDetailKvLabel">创建时间</span>
                <span className="wbDetailKvValue wbTabular">
                  {formatDateTime(jobDetail.created_at)}
                </span>
              </div>
            </div>

            <div className="wbDetailBlock">
              <h3 className="wbDetailBlockTitle">任务状态流转事件</h3>
              <WbAuditTimeline
                items={jobTimelineItems}
                emptyText="该任务暂无已记录的状态流转事件。"
              />
            </div>

            {jobDetail.boundary_notice ? (
              <p className="rdScopeFootnote">{jobDetail.boundary_notice}</p>
            ) : null}
          </div>
        ) : null}
      </WbInspectorDrawer>

      <dialog
        ref={confirmation}
        className="wbNativeConfirm"
        aria-labelledby="analysis-confirm-title"
        onCancel={(event) => {
          if (busy) event.preventDefault();
          else setPendingAction(null);
        }}
      >
        {pendingAction?.kind === "delete_artifact" ? (
          <>
            <h2 id="analysis-confirm-title">确认删除派生聚合产物？</h2>
            <p>
              将对「{ANALYSIS_LABELS[pendingAction.analysisType]}」派生聚合产物执行逻辑清空与删除审计，删除后不可恢复，且不影响参与者原始记录。
            </p>
            <label className="wbFormField">
              受控删除原因
              <select
                value={deleteReason}
                disabled={Boolean(busy)}
                onChange={(event) =>
                  setDeleteReason(event.target.value as ResearchArtifactDeletionReason)
                }
              >
                {DELETION_REASON_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </label>
            <div className="wbModalActions">
              <button
                type="button"
                className="secondaryButton"
                disabled={Boolean(busy)}
                onClick={() => setPendingAction(null)}
              >
                返回
              </button>
              <button
                type="button"
                className="wbDangerBtn"
                disabled={Boolean(busy)}
                onClick={() => {
                  const target = pendingAction;
                  void deleteArtifactAction(target.artifactId, deleteReason).then(() =>
                    setPendingAction(null),
                  );
                }}
              >
                确认删除产物
              </button>
            </div>
          </>
        ) : pendingAction ? (
          <>
            <h2 id="analysis-confirm-title">
              {pendingAction.kind === "cancel" ? "确认取消分析任务？" : "确认暂停分析任务？"}
            </h2>
            <p>
              {pendingAction.kind === "cancel"
                ? "取消后该任务（含运行中租约）将终止，若需再次分析须重新创建任务。"
                : "暂停后任务停止执行且关联产物同步冻结，后续可在队列中恢复重试。"}
            </p>
            <div className="wbModalActions">
              <button
                type="button"
                className="secondaryButton"
                disabled={Boolean(busy)}
                onClick={() => setPendingAction(null)}
              >
                返回
              </button>
              <button
                type="button"
                className={pendingAction.kind === "cancel" ? "wbDangerBtn" : "primaryButton"}
                disabled={Boolean(busy)}
                onClick={() => {
                  const target = pendingAction;
                  void operateJob(target.item, target.kind).then(() => setPendingAction(null));
                }}
              >
                确认{pendingAction.kind === "cancel" ? "取消" : "暂停"}
              </button>
            </div>
          </>
        ) : null}
      </dialog>
    </section>
  );
}

function failureReason(code: string): string {
  const reasons: Record<string, string> = {
    analysis_failed: "分析未完成，请恢复重试。",
    analysis_suspended: "数据授权已失效，任务已暂停。",
    analysis_expired: "授权快照已过期，请重新取得有效授权。",
    resource_disabled: "分析资源已停用，请联系管理员。",
    analysis_execution_disabled: "当前环境未开放执行器。",
    job_lease_conflict: "任务已被其他执行器领取，请刷新状态。",
    validation_error: "任务数据未通过校验，请检查快照和分析参数。",
    real_participant_analysis_blocked: "在线执行器仅支持项目自有合成基准，已阻止真实快照执行。",
  };
  return reasons[code] || "执行未完成，请核查任务事件明细或恢复重试。";
}

function downloadArtifactJson(artifact: ResearchAnalysisArtifact) {
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(artifact, null, 2)], { type: "application/json;charset=utf-8" }),
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = `safehome_analysis_${artifact.analysis_type}_${artifact.id}.json`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function exportCsv(artifact: ResearchAnalysisArtifact) {
  const result = artifact.metrics.result || {};
  const rows: unknown[][] = [
    ["分析管线", "版本", "质量", "样本量", "覆盖率", "未归类率", "产物哈希"],
    [
      ANALYSIS_LABELS[artifact.analysis_type],
      artifact.analysis_version,
      QUALITY_LABELS[artifact.quality_status],
      artifact.metrics.sample_size,
      artifact.metrics.coverage_rate,
      artifact.metrics.unknown_rate,
      artifact.artifact_hash,
    ],
  ];
  if (result.suppressed !== true && artifact.quality_status !== "insufficient") {
    rows.push([], ["分组", "类别 / 起点", "终点", "数量"]);
    resultRows(result.categories).forEach((row) =>
      rows.push(["类别", categoryName(row.key), "", row.count]),
    );
    resultRows(result.nodes).forEach((row) =>
      rows.push(["节点", categoryName(row.id), "", row.support ?? row.recorded_count]),
    );
    resultRows(result.edges).forEach((row) =>
      rows.push([
        "连边",
        categoryName(row.source),
        categoryName(row.target),
        row.support ?? row.event_count,
      ]),
    );
  } else {
    rows.push(["样本不足，分类计数、节点与连边已抑制"]);
  }
  const cell = (value: unknown) => {
    let text = String(value ?? "");
    if (/^[=+@\-\t\r]/.test(text)) text = "'" + text;
    return '"' + text.replace(/"/g, '""') + '"';
  };
  const url = URL.createObjectURL(
    new Blob(["\uFEFF" + rows.map((row) => row.map(cell).join(",")).join("\r\n")], {
      type: "text/csv;charset=utf-8",
    }),
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = `analysis_${artifact.id}.csv`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function Distribution({ rows }: { rows: { label: string; count: number }[] }) {
  const maximum = Math.max(1, ...rows.map((row) => row.count));
  return (
    <div className="wbDistribution" aria-label="聚合数量分布">
      {rows.map((row, index) => (
        <div key={index} className="wbDistributionRow">
          <span>{row.label}</span>
          <div className="wbDistributionTrack" aria-hidden="true">
            <span style={{ width: `${(row.count / maximum) * 100}%` }} />
          </div>
          <strong className="wbTabular">{row.count}</strong>
        </div>
      ))}
    </div>
  );
}

function resultRows(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value)
    ? value.filter(
        (row): row is Record<string, unknown> =>
          Boolean(row) && typeof row === "object" && !Array.isArray(row),
      )
    : [];
}

function categoryName(value: unknown): string {
  return CATEGORY_LABELS[String(value)] || "其他线索";
}

function ArtifactDetails({ artifact }: { artifact: ResearchAnalysisArtifact }) {
  const result = artifact.metrics.result || {};
  if (result.suppressed === true || artifact.quality_status === "insufficient") {
    return (
      <p className="analysisSuppressed">
        样本不足已抑制，分类计数、节点与连边不展示，也不会写入导出文件。
      </p>
    );
  }
  const categories = resultRows(result.categories);
  const nodes = resultRows(result.nodes);
  const edges = resultRows(result.edges);
  if (artifact.analysis_type === "affect_aggregate") {
    return (
      <>
        <Distribution
          rows={categories.map((row) => ({
            label: categoryName(row.key),
            count: Number(row.count || 0),
          }))}
        />
        <div className="analysisTableScroll">
          <table className="rdExportTable">
            <caption>合成情感分类计数</caption>
            <thead>
              <tr>
                <th scope="col">类别</th>
                <th scope="col">数量</th>
              </tr>
            </thead>
            <tbody>
              {categories.map((row, index) => (
                <tr key={index}>
                  <td>{categoryName(row.key)}</td>
                  <td className="wbTabular">{Number(row.count || 0)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </>
    );
  }
  const topology = artifact.analysis_type === "family_topology";
  return (
    <>
      <Distribution
        rows={nodes.map((row) => ({
          label: categoryName(row.id),
          count: Number(row.support ?? row.recorded_count ?? 0),
        }))}
      />
      {topology ? <p>仅展示合成角色及明确记录的合成交互，不推断家庭关系质量。</p> : null}
      <div className="analysisTableScroll">
        <table className="rdExportTable">
          <caption>{topology ? "家庭结构节点" : "语义共现节点"}</caption>
          <thead>
            <tr>
              <th scope="col">{topology ? "合成角色" : "情感类别"}</th>
              <th scope="col">{topology ? "记录数" : "支持样本数"}</th>
            </tr>
          </thead>
          <tbody>
            {nodes.map((row, index) => (
              <tr key={index}>
                <td>{categoryName(row.id)}</td>
                <td className="wbTabular">{Number(row.support ?? row.recorded_count ?? 0)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {!nodes.length ? <p>没有达到最小计数的节点。</p> : null}
      </div>
      <div className="analysisTableScroll">
        <table className="rdExportTable">
          <caption>{topology ? "家庭结构交互明细" : "语义共现连边"}</caption>
          <thead>
            <tr>
              <th scope="col">起点</th>
              <th scope="col">终点</th>
              <th scope="col">{topology ? "交互事件数" : "共现次数"}</th>
            </tr>
          </thead>
          <tbody>
            {edges.map((row, index) => (
              <tr key={index}>
                <td>{categoryName(row.source)}</td>
                <td>{categoryName(row.target)}</td>
                <td className="wbTabular">{Number(row.support ?? row.event_count ?? 0)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {!edges.length ? <p>没有达到最小计数的连边。</p> : null}
      </div>
    </>
  );
}
