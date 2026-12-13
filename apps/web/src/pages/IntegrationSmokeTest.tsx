// Author: Antigravity | Date: 2026-12-14 | Tool created by Antigravity
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { copyToClipboard } from "../components/admin/benchmarkLabels";
import {
  WbKpiCard,
  WbSegmentedTabs,
  useWorkbenchShortcuts,
  type WbSegmentedOption,
} from "../components/admin/WorkbenchPrimitives";
import { PageHeader } from "../components/WebUi";
import { AppLink } from "../router";
import { getStoredAuthUser } from "../services/authState";
import { DomainApiError } from "../services/domains/httpClient";
import {
  probeIntegrationSmoke,
  runControlledIntegrationSmoke,
  type IntegrationSmokeProbePayload,
  type IntegrationSmokeRunPayload,
  type IntegrationSmokeStep,
} from "../services/domains/integrationSmokeApi";

type SmokeMode = "idle" | "read_only_probe" | "controlled_write_rollback";
type VisualStepStatus = "pending" | "running" | "passed" | "failed" | "skipped";
type StepFilterKey = "all" | "issues" | "passed";

interface PipelineStepItem {
  index: string;
  key: string;
  title: string;
  description: string;
  status: VisualStepStatus;
  durationMs: number | null;
  summary: string;
  rawStepId: string;
  detailJson?: Record<string, unknown>;
}

interface ResidueEvaluation {
  zeroResidue: boolean;
  totalResidual: number | null;
  tableCounts: Record<string, number>;
  detailLabel: string;
  issueSummary: string;
}

interface ErrorDiagnostic {
  message: string;
  code: string;
  httpStatus: number;
  requestId: string;
  occurredAt: string;
}

interface SmokeExecutionRecord {
  id: string;
  mode: "read_only_probe" | "controlled_write_rollback";
  ok: boolean;
  zeroResidue: boolean;
  residueDetail: string;
  residueAlert: string;
  passedCount: number;
  totalCount: number;
  totalDurationMs: number;
  requestId: string;
  httpStatus: number;
  checkedAt: string;
  dbDeltaLabel: string;
  steps: PipelineStepItem[];
  rawPayload: IntegrationSmokeProbePayload | IntegrationSmokeRunPayload;
}

interface ToastMessage {
  text: string;
  tone: "success" | "info" | "error";
}

const ADMIN_REFRESH_EVENT = "safehome:admin-refresh";

const RESIDUE_TABLE_LABELS: Record<string, string> = {
  emotion_diaries: "情绪日记表",
  feedback_results: "支持反馈表",
  risk_review_records: "风险复核记录表",
};

const DEFAULT_PIPELINE: ReadonlyArray<{
  index: string;
  key: string;
  title: string;
  description: string;
  probeId: string;
  runId: string;
}> = [
  {
    index: "01",
    key: "auth",
    title: "鉴权与部署通道",
    description: "验证登录凭证、角色权限边界与后端部署通道配置。",
    probeId: "auth_and_channel",
    runId: "admin_transaction_guard",
  },
  {
    index: "02",
    key: "diary",
    title: "情绪记录校验",
    description: "只读探活核验表可读性；受控模式在事务内写入合成日记并待回滚。",
    probeId: "database_read",
    runId: "create_synthetic_diary",
  },
  {
    index: "03",
    key: "feedback",
    title: "即时支持反馈",
    description: "只读探活核验内容目录健康；受控模式在同一事务内生成支持性反馈。",
    probeId: "content_catalog_health",
    runId: "generate_feedback",
  },
  {
    index: "04",
    key: "cards",
    title: "训练卡推荐",
    description: "在只读上下文中校验训练卡推荐输出与标签匹配链路。",
    probeId: "card_recommendation_ready",
    runId: "recommend_cards",
  },
  {
    index: "05",
    key: "risk_guard",
    title: "风险校验与定向残留核验",
    description: "只读探活执行合成风控 dry-run；受控模式核验事务回滚后本次合成 ID 定向残留为 0。",
    probeId: "risk_engine_dry_run",
    runId: "transaction_rollback_verify",
  },
];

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
        second: "2-digit",
      });
}

function formatMs(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return "—";
  return `${value.toFixed(value < 10 ? 2 : 1)} ms`;
}

function statusMeta(status: VisualStepStatus): { label: string; pill: string; dot: string } {
  if (status === "passed") {
    return { label: "通过", pill: "wbPill wbPill--teal", dot: "wbDot wbDot--ok" };
  }
  if (status === "failed") {
    return { label: "失败", pill: "wbPill wbPill--danger", dot: "wbDot wbDot--danger" };
  }
  if (status === "running") {
    return { label: "检测中", pill: "wbPill wbPill--warn", dot: "wbDot wbDot--warn" };
  }
  if (status === "skipped") {
    return { label: "已跳过", pill: "wbPill wbPill--neutral", dot: "wbDot wbDot--neutral" };
  }
  return { label: "待检", pill: "wbPill wbPill--neutral", dot: "wbDot wbDot--neutral" };
}

function extractErrorDiagnostic(error: unknown, fallback: string): ErrorDiagnostic {
  const occurredAt = new Date().toISOString();
  if (error instanceof DomainApiError) {
    return {
      message: error.message || fallback,
      code: error.code || "domain_error",
      httpStatus: error.status || 0,
      requestId: error.requestId || "",
      occurredAt,
    };
  }
  return {
    message: error instanceof Error && error.message ? error.message : fallback,
    code: "unknown_error",
    httpStatus: 0,
    requestId: "",
    occurredAt,
  };
}

function evaluateControlledResidue(payload: IntegrationSmokeRunPayload): ResidueEvaluation {
  const tableCounts: Record<string, number> = {};
  let hasInvalidMetric = false;

  const mergeMap = (source?: Record<string, number>) => {
    if (!source || typeof source !== "object") return;
    for (const [key, raw] of Object.entries(source)) {
      if (typeof raw !== "number" || !Number.isFinite(raw)) {
        hasInvalidMetric = true;
      } else {
        tableCounts[key] = raw;
      }
    }
  };

  mergeMap(payload.db_delta);
  mergeMap(payload.remaining_by_table);

  const hasRemainingCount = payload.remaining_count !== undefined && payload.remaining_count !== null;
  const validRemainingCount =
    !hasRemainingCount ||
    (typeof payload.remaining_count === "number" && Number.isFinite(payload.remaining_count));
  if (!validRemainingCount) {
    hasInvalidMetric = true;
  }

  const entries = Object.entries(tableCounts);
  const nonZeroEntries = entries.filter(([, count]) => count !== 0);
  const remainingCountZero = !hasRemainingCount || payload.remaining_count === 0;
  const hasAnyVerifiedMetric = entries.length > 0 || hasRemainingCount;

  const zeroResidue =
    payload.cleaned_up === true &&
    hasAnyVerifiedMetric &&
    !hasInvalidMetric &&
    remainingCountZero &&
    nonZeroEntries.length === 0;

  const sumFromTables = entries.reduce((sum, [, value]) => sum + value, 0);
  const totalResidual = hasInvalidMetric
    ? null
    : hasRemainingCount
      ? Math.max(Number(payload.remaining_count), sumFromTables)
      : sumFromTables;

  const detailLabel = entries.length
    ? entries
        .map(([table, count]) => `${RESIDUE_TABLE_LABELS[table] || table}: ${count}`)
        .join(" / ")
    : hasRemainingCount
      ? `总残留计数: ${String(payload.remaining_count)}`
      : "未返回定向残留指标";

  let issueSummary = "";
  if (!zeroResidue) {
    if (hasInvalidMetric || !hasAnyVerifiedMetric) {
      issueSummary = "服务端未返回完整有效的定向残留计数，无法确认零残留，请核查后端日志与数据库状态。";
    } else if (payload.cleaned_up !== true) {
      issueSummary = `服务端标记回滚清理未完成（cleaned_up=false），当前检测计数：${detailLabel}。`;
    } else {
      issueSummary = `定向残留核验未清零（总计 ${totalResidual ?? "异常"} 条）：${detailLabel}，请立即核查数据库事务与风险复核表。`;
    }
  }

  return {
    zeroResidue,
    totalResidual,
    tableCounts,
    detailLabel,
    issueSummary,
  };
}

function mapProbeSteps(payload: IntegrationSmokeProbePayload): PipelineStepItem[] {
  const byId = new Map<string, IntegrationSmokeStep>();
  for (const step of payload.steps || []) {
    byId.set(step.id, step);
  }
  return DEFAULT_PIPELINE.map((item) => {
    const matched = byId.get(item.probeId);
    if (!matched) {
      return {
        index: item.index,
        key: item.key,
        title: item.title,
        description: item.description,
        status: "skipped",
        durationMs: null,
        summary: "后端未返回该步骤明细。",
        rawStepId: item.probeId,
      };
    }
    return {
      index: item.index,
      key: item.key,
      title: item.title,
      description: item.description,
      status: matched.status,
      durationMs: matched.duration_ms,
      summary: matched.summary,
      rawStepId: matched.id,
      detailJson: {
        id: matched.id,
        label: matched.label,
        status: matched.status,
        duration_ms: matched.duration_ms,
        summary: matched.summary,
      },
    };
  });
}

function mapControlledRunSteps(
  payload: IntegrationSmokeRunPayload,
  residue: ResidueEvaluation,
): PipelineStepItem[] {
  const byId = new Map<string, IntegrationSmokeStep>();
  for (const step of payload.steps || []) {
    byId.set(step.id, step);
  }

  return DEFAULT_PIPELINE.map((item) => {
    if (item.key === "auth") {
      return {
        index: item.index,
        key: item.key,
        title: item.title,
        description: item.description,
        status: "passed",
        durationMs: 0,
        summary: "已通过具名管理员鉴权并进入单连接受控事务流程。",
        rawStepId: item.runId,
        detailJson: {
          mode: payload.mode,
          cleaned_up: payload.cleaned_up,
        },
      };
    }
    if (item.key === "risk_guard") {
      const feedbackStep = byId.get("generate_feedback");
      let status: VisualStepStatus;
      let summary: string;

      if (!residue.zeroResidue) {
        status = "failed";
        summary = residue.issueSummary;
      } else if (feedbackStep?.status === "failed") {
        status = "failed";
        summary = "支持反馈与风险校验步骤执行失败；受控事务已回滚，本次合成 ID 定向残留为 0。";
      } else if (!feedbackStep || feedbackStep.status === "skipped") {
        status = "skipped";
        summary = "前序步骤失败，支持反馈与风险校验已跳过；受控事务已回滚，本次合成 ID 定向残留为 0。";
      } else {
        status = "passed";
        summary = "合成反馈生成前已通过风险规则校验，事务回滚后定向核验日记、反馈及关联风险记录残留均为 0。";
      }

      return {
        index: item.index,
        key: item.key,
        title: "风险校验与定向残留核验",
        description: item.description,
        status,
        durationMs: 0,
        summary,
        rawStepId: item.runId,
        detailJson: {
          feedback_step_status: feedbackStep?.status || "missing",
          cleaned_up: payload.cleaned_up,
          remaining_count: payload.remaining_count ?? residue.totalResidual,
          remaining_by_table: payload.remaining_by_table ?? payload.db_delta,
          db_delta: payload.db_delta,
        },
      };
    }
    const matched = byId.get(item.runId);
    if (!matched) {
      return {
        index: item.index,
        key: item.key,
        title: item.title,
        description: item.description,
        status: "skipped",
        durationMs: null,
        summary: "前序步骤未完成，已跳过。",
        rawStepId: item.runId,
      };
    }
    return {
      index: item.index,
      key: item.key,
      title: item.title,
      description: item.description,
      status: matched.status,
      durationMs: matched.duration_ms,
      summary: matched.summary,
      rawStepId: matched.id,
      detailJson: {
        id: matched.id,
        label: matched.label,
        status: matched.status,
        duration_ms: matched.duration_ms,
        summary: matched.summary,
      },
    };
  });
}

export function IntegrationSmokeTest() {
  const actor = getStoredAuthUser();
  const isAdmin = actor?.role === "admin";

  const [mode, setMode] = useState<SmokeMode>("idle");
  const [runningMode, setRunningMode] = useState<
    "read_only_probe" | "controlled_write_rollback" | null
  >(null);
  const [stepFilter, setStepFilter] = useState<StepFilterKey>("all");
  const [latestRun, setLatestRun] = useState<SmokeExecutionRecord | null>(null);
  const [history, setHistory] = useState<SmokeExecutionRecord[]>([]);
  const [errorDiag, setErrorDiag] = useState<ErrorDiagnostic | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [toast, setToast] = useState<ToastMessage | null>(null);

  const reqSeqRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);

  const notify = useCallback((text: string, tone: ToastMessage["tone"] = "info") => {
    setToast({ text, tone });
  }, []);

  useEffect(() => {
    if (!toast) return undefined;
    const timer = window.setTimeout(() => setToast(null), 6000);
    return () => window.clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const executeReadOnlyProbe = useCallback(async () => {
    if (runningMode) return;
    const seq = ++reqSeqRef.current;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setRunningMode("read_only_probe");
    setMode("read_only_probe");
    setErrorDiag(null);
    try {
      const envelope = await probeIntegrationSmoke({ signal: controller.signal });
      if (seq !== reqSeqRef.current) return;

      const steps = mapProbeSteps(envelope.data);
      const passedCount = steps.filter((step) => step.status === "passed").length;
      const probeZeroDelta =
        typeof envelope.data.db_delta === "number" &&
        Number.isFinite(envelope.data.db_delta) &&
        envelope.data.db_delta === 0;
      const overallOk =
        envelope.data.ok === true &&
        probeZeroDelta &&
        steps.every((step) => step.status === "passed");

      const record: SmokeExecutionRecord = {
        id: `probe-${Date.now()}`,
        mode: "read_only_probe",
        ok: overallOk,
        zeroResidue: probeZeroDelta,
        residueDetail: `db_delta: ${String(envelope.data.db_delta)}`,
        residueAlert: probeZeroDelta
          ? ""
          : `只读探活返回非零数据库变动指标（db_delta=${String(envelope.data.db_delta)}），请排查后端探针状态。`,
        passedCount,
        totalCount: steps.length,
        totalDurationMs: envelope.totalDurationMs,
        requestId: envelope.requestId,
        httpStatus: envelope.httpStatus,
        checkedAt: envelope.data.checked_at,
        dbDeltaLabel: probeZeroDelta
          ? "只读核验变动 0 行"
          : `变动指标异常（${String(envelope.data.db_delta)}）`,
        steps,
        rawPayload: envelope.data,
      };
      setLatestRun(record);
      setHistory((prev) => [record, ...prev].slice(0, 8));
      notify(
        record.ok
          ? `只读探活全部通过（${passedCount}/${steps.length}），耗时 ${formatMs(record.totalDurationMs)}。`
          : `只读探活发现异常项（通过 ${passedCount}/${steps.length}），请展开失败步骤查看明细。`,
        record.ok ? "success" : "error",
      );
    } catch (error) {
      if (error instanceof DomainApiError && error.code === "aborted") return;
      if (seq !== reqSeqRef.current) return;
      const diag = extractErrorDiagnostic(error, "只读接口探活执行失败，请检查后端服务与登录状态。");
      setErrorDiag(diag);
      notify(`${diag.message}${diag.requestId ? `（请求编号：${diag.requestId}）` : ""}`, "error");
    } finally {
      if (seq === reqSeqRef.current) {
        setRunningMode(null);
      }
    }
  }, [notify, runningMode]);

  useEffect(() => {
    const onGlobalRefresh = () => {
      // Global refresh only triggers safe read-only probe, never controlled write.
      void executeReadOnlyProbe();
    };
    window.addEventListener(ADMIN_REFRESH_EVENT, onGlobalRefresh);
    return () => window.removeEventListener(ADMIN_REFRESH_EVENT, onGlobalRefresh);
  }, [executeReadOnlyProbe]);

  useWorkbenchShortcuts({
    enabled: true,
    onEscape: () => setConfirmOpen(false),
  });

  async function executeControlledWriteRollback() {
    if (!isAdmin || runningMode) return;
    const seq = ++reqSeqRef.current;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setConfirmOpen(false);
    setRunningMode("controlled_write_rollback");
    setMode("controlled_write_rollback");
    setErrorDiag(null);
    try {
      const envelope = await runControlledIntegrationSmoke({ signal: controller.signal });
      if (seq !== reqSeqRef.current) return;

      const residue = evaluateControlledResidue(envelope.data);
      const steps = mapControlledRunSteps(envelope.data, residue);
      const passedCount = steps.filter((step) => step.status === "passed").length;
      const allBackendStepsPassed =
        Array.isArray(envelope.data.steps) &&
        envelope.data.steps.length > 0 &&
        envelope.data.steps.every((step) => step.status === "passed");
      const overallOk =
        envelope.data.ok === true &&
        residue.zeroResidue === true &&
        allBackendStepsPassed &&
        steps.every((step) => step.status === "passed");

      const record: SmokeExecutionRecord = {
        id: `run-${Date.now()}`,
        mode: "controlled_write_rollback",
        ok: overallOk,
        zeroResidue: residue.zeroResidue,
        residueDetail: residue.detailLabel,
        residueAlert: residue.issueSummary,
        passedCount,
        totalCount: steps.length,
        totalDurationMs: envelope.totalDurationMs,
        requestId: envelope.requestId,
        httpStatus: envelope.httpStatus,
        checkedAt: envelope.data.checked_at,
        dbDeltaLabel: residue.zeroResidue
          ? `定向残留 0（${residue.detailLabel}）`
          : `残留告警（${residue.detailLabel}）`,
        steps,
        rawPayload: envelope.data,
      };
      setLatestRun(record);
      setHistory((prev) => [record, ...prev].slice(0, 8));

      if (!residue.zeroResidue) {
        notify(
          `残留核验告警：受控写入回滚后检测到异常残留（${residue.detailLabel}），未视为通过！`,
          "error",
        );
      } else if (record.ok) {
        notify(
          `受控写入联调全部通过，定向核验 0 残留，耗时 ${formatMs(record.totalDurationMs)}。`,
          "success",
        );
      } else {
        notify(
          `受控写入联调存在失败或跳过步骤（通过 ${passedCount}/${steps.length}），本次合成记录已回滚且定向残留为 0。`,
          "error",
        );
      }
    } catch (error) {
      if (error instanceof DomainApiError && error.code === "aborted") return;
      if (seq !== reqSeqRef.current) return;
      const diag = extractErrorDiagnostic(error, "受控写入联调未能完成，未提交任何业务数据。");
      setErrorDiag(diag);
      notify(`${diag.message}${diag.requestId ? `（请求编号：${diag.requestId}）` : ""}`, "error");
    } finally {
      if (seq === reqSeqRef.current) {
        setRunningMode(null);
      }
    }
  }

  const activeSteps: PipelineStepItem[] = useMemo(() => {
    if (runningMode) {
      return DEFAULT_PIPELINE.map((item) => ({
        index: item.index,
        key: item.key,
        title: item.title,
        description: item.description,
        status: "running" as const,
        durationMs: null,
        summary:
          runningMode === "read_only_probe"
            ? "正在执行只读探活检测…"
            : "正在执行受控事务写入、回滚核验与只读推荐校验…",
        rawStepId: runningMode === "read_only_probe" ? item.probeId : item.runId,
      }));
    }
    if (latestRun) {
      return latestRun.steps;
    }
    return DEFAULT_PIPELINE.map((item) => ({
      index: item.index,
      key: item.key,
      title: item.title,
      description: item.description,
      status: "pending" as const,
      durationMs: null,
      summary: "尚未执行，点击右上角「运行只读接口探活」即可无写库检查。",
      rawStepId: item.probeId,
    }));
  }, [latestRun, runningMode]);

  const filteredSteps = useMemo(() => {
    if (stepFilter === "issues") {
      return activeSteps.filter((step) => step.status === "failed" || step.status === "skipped");
    }
    if (stepFilter === "passed") {
      return activeSteps.filter((step) => step.status === "passed");
    }
    return activeSteps;
  }, [activeSteps, stepFilter]);

  const issueCount = useMemo(
    () => activeSteps.filter((step) => step.status === "failed" || step.status === "skipped").length,
    [activeSteps],
  );
  const passedStepCount = useMemo(
    () => activeSteps.filter((step) => step.status === "passed").length,
    [activeSteps],
  );

  const stepFilterOptions = useMemo<ReadonlyArray<WbSegmentedOption<StepFilterKey>>>(
    () => [
      { value: "all", label: "全部步骤", count: activeSteps.length },
      {
        value: "issues",
        label: "异常与跳过",
        count: issueCount,
        tone: issueCount > 0 ? "danger" : "neutral",
      },
      { value: "passed", label: "已通过", count: passedStepCount, tone: "ok" },
    ],
    [activeSteps.length, issueCount, passedStepCount],
  );

  async function handleCopyReport() {
    const lines: string[] = [
      "心安处核心链路联调诊断报告",
      `生成时间：${new Date().toISOString()}`,
      `联调模式：${
        mode === "controlled_write_rollback"
          ? "管理员受控写入联调（事务回滚 + 只读推荐）"
          : mode === "read_only_probe"
            ? "只读接口探活检查"
            : "尚未执行"
      }`,
    ];
    if (latestRun) {
      lines.push(
        `检测结论：${
          !latestRun.zeroResidue
            ? "残留核验告警"
            : latestRun.ok
              ? "全部通过"
              : "存在异常或跳过"
        }（${latestRun.passedCount}/${latestRun.totalCount}）`,
      );
      lines.push(`HTTP 状态：${latestRun.httpStatus}`);
      lines.push(`总耗时：${formatMs(latestRun.totalDurationMs)}`);
      lines.push(`请求编号（request_id）：${latestRun.requestId || "未返回"}`);
      lines.push(`服务端校验时间：${latestRun.checkedAt}`);
      lines.push(`定向残留核验：${latestRun.dbDeltaLabel}`);
      if (latestRun.residueAlert) {
        lines.push(`残留告警详情：${latestRun.residueAlert}`);
      }
      lines.push("步骤明细：");
      for (const step of latestRun.steps) {
        lines.push(
          `  [${step.index}] ${step.title} (${step.rawStepId}) | ${statusMeta(step.status).label} | ${formatMs(step.durationMs)} | ${step.summary}`,
        );
      }
    }
    if (errorDiag) {
      lines.push("最近一次错误诊断：");
      lines.push(`  错误说明：${errorDiag.message}`);
      lines.push(`  错误码：${errorDiag.code}`);
      lines.push(`  HTTP 状态：${errorDiag.httpStatus || "网络层异常"}`);
      lines.push(`  请求编号（request_id）：${errorDiag.requestId || "未返回"}`);
      lines.push(`  发生时间：${errorDiag.occurredAt}`);
    }
    const copied = await copyToClipboard(lines.join("\n"));
    notify(
      copied ? "已复制完整联调诊断报告到剪贴板。" : "复制失败，请检查浏览器剪贴板权限。",
      copied ? "success" : "error",
    );
  }

  const passPercent = latestRun
    ? Math.round((latestRun.passedCount / Math.max(1, latestRun.totalCount)) * 100)
    : undefined;

  return (
    <section className="dashboardShell recordWorkspacePage wbBenchStack" aria-label="核心链路联调测试">
      <PageHeader className="dashboardHeader">
        <div>
          <h1>核心链路联调测试</h1>
          <p className="summary">
            执行只读探活或管理员受控回滚联调，校验情绪记录、反馈生成、训练卡推荐及本次合成 ID 定向残留核验。
          </p>
        </div>
        <div className="actionRow">
          <AppLink className="secondaryButton" to="/dashboard">
            返回总览
          </AppLink>
          <button
            className="primaryButton"
            type="button"
            disabled={Boolean(runningMode)}
            onClick={() => void executeReadOnlyProbe()}
          >
            {runningMode === "read_only_probe" ? "只读探活中…" : "运行只读接口探活"}
          </button>
          {isAdmin ? (
            <button
              className="wbTonalBtn"
              type="button"
              disabled={Boolean(runningMode)}
              onClick={() => setConfirmOpen(true)}
            >
              {runningMode === "controlled_write_rollback"
                ? "受控联调中…"
                : "受控写入联调（事务回滚）"}
            </button>
          ) : null}
        </div>
      </PageHeader>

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

      {errorDiag ? (
        <section className="wbSafetySurface" role="alert" aria-label="接口联调错误诊断">
          <h4>
            {errorDiag.httpStatus === 401
              ? "登录会话已失效（401）"
              : errorDiag.httpStatus === 403
                ? "账号权限边界提示（403）"
                : "接口联调错误诊断"}
          </h4>
          <p style={{ margin: 0, fontSize: 14, color: "#4f2522" }}>{errorDiag.message}</p>
          <div className="wbSubheaderMeta wbTabular">
            <span>错误码：<code className="wbMono">{errorDiag.code}</code></span>
            <span>HTTP 状态：{errorDiag.httpStatus || "网络异常"}</span>
            <span>请求编号：<code className="wbMono">{errorDiag.requestId || "未返回"}</code></span>
            <span>发生时间：{formatTime(errorDiag.occurredAt)}</span>
          </div>
          <div className="wbActionRow">
            {errorDiag.httpStatus === 401 ? (
              <AppLink className="primaryButton" to="/login">
                前往重新登录
              </AppLink>
            ) : errorDiag.httpStatus === 403 ? (
              <AppLink className="secondaryButton" to="/dashboard">
                返回工作台总览
              </AppLink>
            ) : (
              <button
                type="button"
                className="secondaryButton wbCompactBtn"
                disabled={Boolean(runningMode)}
                onClick={() => void executeReadOnlyProbe()}
              >
                重试只读探活
              </button>
            )}
          </div>
        </section>
      ) : null}

      {latestRun && !latestRun.zeroResidue ? (
        <section className="wbSafetySurface" role="alert" aria-label="定向残留告警">
          <h4>定向残留核验告警（严禁视为通过）</h4>
          <p style={{ margin: 0, fontSize: 14, color: "#4f2522" }}>
            {latestRun.residueAlert}
          </p>
          <div className="wbSubheaderMeta wbTabular">
            <span>核验明细：{latestRun.residueDetail}</span>
            <span>请求编号：<code className="wbMono">{latestRun.requestId || "未返回"}</code></span>
          </div>
        </section>
      ) : null}

      <div className="wbKpiStrip wbKpiStrip--4" aria-label="联调核心指标">
        <WbKpiCard
          label="联调总体结论"
          value={
            runningMode
              ? "检测中"
              : errorDiag
                ? "调用失败"
                : latestRun
                  ? !latestRun.zeroResidue
                    ? "残留告警"
                    : latestRun.ok
                      ? "全部通过"
                      : "部分异常"
                  : "待执行"
          }
          meta={
            mode === "controlled_write_rollback"
              ? "受控事务回滚 + 只读推荐"
              : "默认只读接口探活"
          }
          tone={
            errorDiag || (latestRun && (!latestRun.ok || !latestRun.zeroResidue))
              ? "danger"
              : latestRun?.ok
                ? "teal"
                : "muted"
          }
        />
        <WbKpiCard
          label="步骤通过情况"
          value={latestRun ? `${latestRun.passedCount} / ${latestRun.totalCount}` : "0 / 5"}
          meta={latestRun ? `校验时间 ${formatTime(latestRun.checkedAt)}` : "尚未运行联调"}
          tone={latestRun?.ok ? "teal" : latestRun ? "danger" : "default"}
          progressPercent={passPercent}
        />
        <WbKpiCard
          label="定向残留核验"
          value={
            latestRun
              ? latestRun.zeroResidue
                ? "0 残留"
                : "残留告警"
              : "待核验"
          }
          meta={latestRun ? latestRun.residueDetail : "按合成 ID 定向检查日记、反馈与风险表"}
          tone={
            latestRun
              ? latestRun.zeroResidue
                ? "teal"
                : "danger"
              : "muted"
          }
        />
        <WbKpiCard
          label="耗时与请求追踪"
          value={latestRun ? formatMs(latestRun.totalDurationMs) : "—"}
          meta={`HTTP ${latestRun ? latestRun.httpStatus : errorDiag?.httpStatus || "—"} | ${latestRun?.requestId || errorDiag?.requestId || "无请求编号"}`}
          tone="default"
        />
      </div>

      <section className="wbSmokeSummary" aria-label="联调模式与报告操作">
        <div className="wbSmokeSummaryMain">
          <div className="wbPillGroup">
            <span className="wbPill wbPill--neutral">
              {mode === "controlled_write_rollback"
                ? "当前模式：受控写入回滚联调"
                : "当前模式：只读接口探活（零写库）"}
            </span>
            {latestRun ? (
              <span className={latestRun.zeroResidue ? "wbPill wbPill--teal" : "wbPill wbPill--danger"}>
                {latestRun.dbDeltaLabel}
              </span>
            ) : (
              <span className="wbPill wbPill--neutral">
                {isAdmin
                  ? "管理员可执行只读探活与受控回滚联调"
                  : "当前角色可执行只读探活（受控写入仅限管理员）"}
              </span>
            )}
          </div>
          <div className="wbSmokeSummaryMeta wbTabular">
            <span>
              请求编号：<code className="wbMono">{latestRun?.requestId || errorDiag?.requestId || "未执行"}</code>
            </span>
            <span>校验时间：{latestRun ? formatTime(latestRun.checkedAt) : "尚未运行"}</span>
          </div>
        </div>
        <div className="wbActionRow">
          <button
            type="button"
            className="secondaryButton wbCompactBtn"
            disabled={!latestRun && !errorDiag}
            onClick={() => void handleCopyReport()}
          >
            复制诊断报告
          </button>
        </div>
      </section>

      <section className="wbPane wbBenchPane" aria-label="五步核心链路检查清单">
        <div className="wbPaneHeader">
          <div>
            <h2>5 步核心链路检查清单</h2>
            <p className="rdScopeFootnote">
              鉴权与通道 -&gt; 情绪记录 -&gt; 即时支持反馈 -&gt; 训练卡推荐 -&gt; 风险校验与定向残留核验
            </p>
          </div>
          <WbSegmentedTabs
            options={stepFilterOptions}
            value={stepFilter}
            onChange={setStepFilter}
            ariaLabel="按步骤状态筛选"
            layoutId="smoke-step-filter"
            compact
          />
        </div>

        {filteredSteps.length ? (
          <ol className="wbSmokePipeline">
            {filteredSteps.map((step) => {
              const meta = statusMeta(step.status);
              return (
                <li key={step.key} className={`wbSmokeStep wbSmokeStep--${step.status}`}>
                  <div className="wbSmokeStepHead">
                    <div className="wbSmokeStepTitleWrap">
                      <span className="wbBlockerIndex wbTabular">{step.index}</span>
                      <div>
                        <strong>{step.title}</strong>
                        <p className="rdScopeFootnote">{step.description}</p>
                      </div>
                    </div>
                    <div className="wbSmokeStepBadges">
                      <span className="wbMuted wbTabular">{formatMs(step.durationMs)}</span>
                      <span className={meta.pill}>
                        <span className={meta.dot} aria-hidden="true" />
                        {meta.label}
                      </span>
                    </div>
                  </div>
                  <p className="wbSmokeStepSummary">{step.summary}</p>
                  <details className="wbSourceDetails">
                    <summary>展开返回摘要与诊断参数</summary>
                    <div className="wbDetailStack">
                      <div className="wbSubheaderMeta">
                        <span>检查节点：<code className="wbMono">{step.rawStepId}</code></span>
                        <span className="wbTabular">步骤耗时：{formatMs(step.durationMs)}</span>
                      </div>
                      {step.detailJson ? (
                        <pre className="wbJsonPre">{JSON.stringify(step.detailJson, null, 2)}</pre>
                      ) : (
                        <p className="rdScopeFootnote">执行探活或受控联调后，将展示脱敏结构化响应明细。</p>
                      )}
                    </div>
                  </details>
                </li>
              );
            })}
          </ol>
        ) : (
          <div className="wbEmptyPane wbEmptyPane--compact">
            <p>当前筛选条件下暂无对应状态的联调步骤。</p>
          </div>
        )}
      </section>

      <section className="wbPane wbBenchPane" aria-label="本次会话联调记录">
        <div className="wbPaneHeader">
          <h2>本次会话联调记录</h2>
          <span className="wbMuted wbTabular">保留最近 {history.length} 次</span>
        </div>
        {history.length ? (
          <div className="wbTableScroll">
            <table className="wbMiniTable">
              <thead>
                <tr>
                  <th>校验时间</th>
                  <th>模式</th>
                  <th>结论</th>
                  <th className="wbNumCol">通过步骤</th>
                  <th className="wbNumCol">总耗时</th>
                  <th>定向残留核验</th>
                  <th>请求编号</th>
                </tr>
              </thead>
              <tbody>
                {history.map((item) => (
                  <tr key={item.id}>
                    <td className="wbTabular wbNoWrap">{formatTime(item.checkedAt)}</td>
                    <td className="wbNoWrap">
                      {item.mode === "controlled_write_rollback"
                        ? "受控写入（回滚 + 只读推荐）"
                        : "只读接口探活"}
                    </td>
                    <td className="wbNoWrap">
                      <span className={item.ok && item.zeroResidue ? "wbPill wbPill--teal" : "wbPill wbPill--danger"}>
                        {!item.zeroResidue ? "残留告警" : item.ok ? "通过" : "异常"}
                      </span>
                    </td>
                    <td className="wbNumCol">
                      {item.passedCount} / {item.totalCount}
                    </td>
                    <td className="wbNumCol">{formatMs(item.totalDurationMs)}</td>
                    <td>{item.dbDeltaLabel}</td>
                    <td>
                      <code className="wbMono">{item.requestId || "—"}</code>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="wbEmptyPane wbEmptyPane--compact">
            <p>尚未在当前会话运行联调检查，可先点击「运行只读接口探活」。</p>
          </div>
        )}
      </section>

      {confirmOpen ? (
        <div
          className="wbModalBackdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="smoke-confirm-title"
          onClick={(event) => {
            if (event.target === event.currentTarget) setConfirmOpen(false);
          }}
        >
          <div className="wbModalCard">
            <h3 id="smoke-confirm-title">确认执行受控写入回滚联调？</h3>
            <p>
              本操作仅限具名管理员执行：合成日记写入与支持性反馈生成将在单个数据库事务内顺序执行，并在{" "}
              <code className="wbMono">finally</code> 中强制执行事务回滚（ROLLBACK），随后按本次合成 ID 定向核验情绪日记、反馈及关联风险复核记录残留为 0；训练卡推荐校验在回滚后的只读上下文中执行。
            </p>
            <div className="wbSoftBand">
              <span className="rdScopeFootnote">
                全程仅使用固定合成测试句，不读取真实参与者数据；若任意残留计数非 0，页面将立即标红告警且不判定通过。
              </span>
            </div>
            <div className="wbModalActions">
              <button
                type="button"
                className="secondaryButton wbAutoBtn"
                onClick={() => setConfirmOpen(false)}
              >
                取消
              </button>
              <button
                type="button"
                className="primaryButton wbAutoBtn"
                onClick={() => void executeControlledWriteRollback()}
              >
                确认运行（事务回滚）
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </section>
  );
}
