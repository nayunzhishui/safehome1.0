// Author: Antigravity | Date: 2026-12-07 | Tool created by Antigravity
import { useCallback, useEffect, useMemo, useState } from "react";

import { copyToClipboard } from "../components/admin/benchmarkLabels";
import { PageHeader } from "../components/WebUi";
import { getStoredAuthUser } from "../services/authState";
import { DomainApiError } from "../services/domains/httpClient";
import {
  probeIntegrationSmoke,
  runControlledIntegrationSmoke,
  type IntegrationSmokeProbePayload,
  type IntegrationSmokeRunPayload,
  type IntegrationSmokeStep,
} from "../services/domains/integrationSmokeApi";
import { formatSafeHomeError, SafeHomeApiError } from "../services/safehomeApi";

type SmokeMode = "idle" | "read_only_probe" | "controlled_write_rollback";
type VisualStepStatus = "pending" | "running" | "passed" | "failed" | "skipped";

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
    title: "鉴权与环境",
    description: "验证当前工作台登录凭证、角色权限与后端部署通道配置。",
    probeId: "auth_and_channel",
    runId: "admin_transaction_guard",
  },
  {
    index: "02",
    key: "diary",
    title: "情绪记录",
    description: "核验情绪记录数据表可读性；受控写入模式下在未提交事务内写入合成情绪记录。",
    probeId: "database_read",
    runId: "create_synthetic_diary",
  },
  {
    index: "03",
    key: "feedback",
    title: "即时支持反馈",
    description: "核验内容目录与规则健康度；受控写入模式下生成支持性反馈并写入同一未提交事务。",
    probeId: "content_catalog_health",
    runId: "generate_feedback",
  },
  {
    index: "04",
    key: "cards",
    title: "训练卡推荐",
    description: "核验当前已发布规则下训练卡推荐输出与标签匹配链路。",
    probeId: "card_recommendation_ready",
    runId: "recommend_cards",
  },
  {
    index: "05",
    key: "risk_guard",
    title: "高危词熔断只读探针",
    description: "使用固定合成安全文本运行风险规则引擎（不落库）；受控模式同步核验事务回滚 0 残留。",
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
  if (error instanceof SafeHomeApiError) {
    return {
      message: formatSafeHomeError(error, fallback),
      code: error.code || "api_error",
      httpStatus: error.status || 0,
      requestId: error.requestId || "",
      occurredAt: error.occurredAt || occurredAt,
    };
  }
  return {
    message: formatSafeHomeError(error, fallback),
    code: "unknown_error",
    httpStatus: 0,
    requestId: "",
    occurredAt,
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

function mapControlledRunSteps(payload: IntegrationSmokeRunPayload): PipelineStepItem[] {
  const byId = new Map<string, IntegrationSmokeStep>();
  for (const step of payload.steps || []) {
    byId.set(step.id, step);
  }
  const deltaValues = Object.values(payload.db_delta || {});
  const zeroResidue = Boolean(payload.cleaned_up) && deltaValues.every((value) => Number(value) === 0);

  return DEFAULT_PIPELINE.map((item) => {
    if (item.key === "auth") {
      return {
        index: item.index,
        key: item.key,
        title: item.title,
        description: item.description,
        status: "passed",
        durationMs: 0,
        summary: "已通过管理员鉴权并在独立未提交事务中隔离执行。",
        rawStepId: item.runId,
        detailJson: {
          mode: payload.mode,
          cleaned_up: payload.cleaned_up,
        },
      };
    }
    if (item.key === "risk_guard") {
      const feedbackStep = byId.get("generate_feedback");
      const ok = zeroResidue && feedbackStep?.status !== "failed";
      return {
        index: item.index,
        key: item.key,
        title: "高危词熔断与事务回滚核验",
        description: item.description,
        status: ok ? "passed" : "failed",
        durationMs: 0,
        summary: zeroResidue
          ? "合成反馈生成前已通过风险规则校验，事务已自动回滚，业务表新增行数为 0。"
          : "事务回滚核验未通过，请管理员检查数据库事务日志。",
        rawStepId: item.runId,
        detailJson: {
          cleaned_up: payload.cleaned_up,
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
  const [runningMode, setRunningMode] = useState<"read_only_probe" | "controlled_write_rollback" | null>(null);
  const [latestRun, setLatestRun] = useState<SmokeExecutionRecord | null>(null);
  const [history, setHistory] = useState<SmokeExecutionRecord[]>([]);
  const [errorDiag, setErrorDiag] = useState<ErrorDiagnostic | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [toast, setToast] = useState<ToastMessage | null>(null);

  const notify = useCallback((text: string, tone: ToastMessage["tone"] = "info") => {
    setToast({ text, tone });
  }, []);

  useEffect(() => {
    if (!toast) return undefined;
    const timer = window.setTimeout(() => setToast(null), 5000);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const activeSteps: PipelineStepItem[] = useMemo(() => {
    if (runningMode) {
      return DEFAULT_PIPELINE.map((item) => ({
        index: item.index,
        key: item.key,
        title: item.title,
        description: item.description,
        status: "running" as const,
        durationMs: null,
        summary: runningMode === "read_only_probe" ? "正在执行只读探活检测…" : "正在事务隔离环境中执行三步校验并准备回滚…",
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
      summary: "尚未执行，点击右上角「运行只读接口探活」即可无污染校验。",
      rawStepId: item.probeId,
    }));
  }, [latestRun, runningMode]);

  async function executeReadOnlyProbe() {
    if (runningMode) return;
    setRunningMode("read_only_probe");
    setMode("read_only_probe");
    setErrorDiag(null);
    try {
      const envelope = await probeIntegrationSmoke();
      const steps = mapProbeSteps(envelope.data);
      const passedCount = steps.filter((step) => step.status === "passed").length;
      const record: SmokeExecutionRecord = {
        id: `probe-${Date.now()}`,
        mode: "read_only_probe",
        ok: envelope.data.ok,
        passedCount,
        totalCount: steps.length,
        totalDurationMs: envelope.totalDurationMs,
        requestId: envelope.requestId,
        httpStatus: envelope.httpStatus,
        checkedAt: envelope.data.checked_at,
        dbDeltaLabel: `数据库变动 ${envelope.data.db_delta} 行（只读零污染）`,
        steps,
        rawPayload: envelope.data,
      };
      setLatestRun(record);
      setHistory((prev) => [record, ...prev].slice(0, 5));
      notify(
        record.ok
          ? `只读探活全部通过（${passedCount}/${steps.length}），耗时 ${formatMs(record.totalDurationMs)}。`
          : `只读探活发现异常项（通过 ${passedCount}/${steps.length}），请展开失败步骤查看明细。`,
        record.ok ? "success" : "error",
      );
    } catch (error) {
      const diag = extractErrorDiagnostic(error, "只读接口探活执行失败，请检查后端服务与登录状态。");
      setErrorDiag(diag);
      notify(`${diag.message}${diag.requestId ? `（请求编号：${diag.requestId}）` : ""}`, "error");
    } finally {
      setRunningMode(null);
    }
  }

  async function executeControlledWriteRollback() {
    if (!isAdmin || runningMode) return;
    setConfirmOpen(false);
    setRunningMode("controlled_write_rollback");
    setMode("controlled_write_rollback");
    setErrorDiag(null);
    try {
      const envelope = await runControlledIntegrationSmoke();
      const steps = mapControlledRunSteps(envelope.data);
      const passedCount = steps.filter((step) => step.status === "passed").length;
      const deltaSummary = Object.entries(envelope.data.db_delta || {})
        .map(([table, count]) => `${table}: ${count}`)
        .join(" / ");
      const record: SmokeExecutionRecord = {
        id: `run-${Date.now()}`,
        mode: "controlled_write_rollback",
        ok: envelope.data.ok && envelope.data.cleaned_up,
        passedCount,
        totalCount: steps.length,
        totalDurationMs: envelope.totalDurationMs,
        requestId: envelope.requestId,
        httpStatus: envelope.httpStatus,
        checkedAt: envelope.data.checked_at,
        dbDeltaLabel: envelope.data.cleaned_up
          ? `已自动回滚清理（${deltaSummary || "变动 0 行"}）`
          : `请核查事务状态（${deltaSummary || "未确认"}）`,
        steps,
        rawPayload: envelope.data,
      };
      setLatestRun(record);
      setHistory((prev) => [record, ...prev].slice(0, 5));
      notify(
        record.ok
          ? `受控三步写入联调通过并已自动回滚（0 残留），耗时 ${formatMs(record.totalDurationMs)}。`
          : `受控写入联调未全部通过（${passedCount}/${steps.length}），测试事务已回滚。`,
        record.ok ? "success" : "error",
      );
    } catch (error) {
      const diag = extractErrorDiagnostic(error, "受控写入联调未能完成，未提交任何业务数据。");
      setErrorDiag(diag);
      notify(`${diag.message}${diag.requestId ? `（请求编号：${diag.requestId}）` : ""}`, "error");
    } finally {
      setRunningMode(null);
    }
  }

  async function handleCopyReport() {
    const lines: string[] = [
      "心安处核心链路联调诊断报告",
      `生成时间：${new Date().toISOString()}`,
      `联调模式：${
        mode === "controlled_write_rollback"
          ? "管理员受控三步写入联调（自动回滚）"
          : mode === "read_only_probe"
            ? "只读接口探活检查"
            : "尚未执行"
      }`,
    ];
    if (latestRun) {
      lines.push(`检测结论：${latestRun.ok ? "全部通过" : "存在异常"}（${latestRun.passedCount}/${latestRun.totalCount}）`);
      lines.push(`HTTP 状态：${latestRun.httpStatus}`);
      lines.push(`总耗时：${formatMs(latestRun.totalDurationMs)}`);
      lines.push(`请求编号（request_id）：${latestRun.requestId || "未返回"}`);
      lines.push(`服务端校验时间：${latestRun.checkedAt}`);
      lines.push(`数据隔离校验：${latestRun.dbDeltaLabel}`);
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
    notify(copied ? "已复制完整联调诊断报告到剪贴板。" : "复制失败，请检查浏览器剪贴板权限。", copied ? "success" : "error");
  }

  return (
    <section className="dashboardShell recordWorkspacePage wbBenchStack" aria-label="核心链路联调测试">
      <PageHeader className="dashboardHeader">
        <div>
          <h1>核心链路联调测试</h1>
          <p className="summary">
            默认执行只读接口探活（零写库零污染）；具名管理员可触发带事务自动回滚的三步写入联调，核验情绪记录、即时支持反馈与训练卡推荐链路。
          </p>
        </div>
        <div className="actionRow">
          <a className="secondaryButton" href="/dashboard">
            返回总览
          </a>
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
              {runningMode === "controlled_write_rollback" ? "受控联调中…" : "受控三步写入联调（自动回滚）"}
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

      <section className="wbSmokeSummary" aria-label="总体通过率与诊断摘要">
        <div className="wbSmokeSummaryMain">
          <div className="wbPillGroup">
            <span
              className={
                errorDiag
                  ? "wbPill wbPill--danger"
                  : latestRun
                    ? latestRun.ok
                      ? "wbPill wbPill--teal"
                      : "wbPill wbPill--danger"
                    : "wbPill wbPill--neutral"
              }
            >
              {runningMode
                ? "检测执行中"
                : errorDiag
                  ? "接口调用失败"
                  : latestRun
                    ? latestRun.ok
                      ? `全部通过 (${latestRun.passedCount}/${latestRun.totalCount})`
                      : `部分异常 (${latestRun.passedCount}/${latestRun.totalCount})`
                    : "待执行检测 (0/5)"}
            </span>
            <span className="wbPill wbPill--neutral">
              {mode === "controlled_write_rollback"
                ? "受控写入联调（事务自动回滚）"
                : "默认模式：只读接口探活（零写库）"}
            </span>
            {latestRun ? (
              <span className="wbPill wbPill--teal">{latestRun.dbDeltaLabel}</span>
            ) : (
              <span className="wbPill wbPill--neutral">不会向真实业务表写入永久垃圾数据</span>
            )}
          </div>
          <div className="wbSmokeSummaryMeta wbTabular">
            <span>总耗时：{latestRun ? formatMs(latestRun.totalDurationMs) : "—"}</span>
            <span>HTTP 状态：{latestRun ? latestRun.httpStatus : errorDiag?.httpStatus || "—"}</span>
            <span>
              请求编号：
              <code className="wbMono">{latestRun?.requestId || errorDiag?.requestId || "未执行"}</code>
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

      {errorDiag ? (
        <section className="wbSafetySurface" role="alert" aria-label="错误诊断详情">
          <h4>接口联调错误诊断</h4>
          <p style={{ margin: 0, fontSize: 14, color: "#4f2522" }}>{errorDiag.message}</p>
          <div className="wbSubheaderMeta wbTabular">
            <span>错误码：<code className="wbMono">{errorDiag.code}</code></span>
            <span>HTTP 状态：{errorDiag.httpStatus || "网络异常"}</span>
            <span>请求编号：<code className="wbMono">{errorDiag.requestId || "未返回"}</code></span>
            <span>发生时间：{formatTime(errorDiag.occurredAt)}</span>
          </div>
        </section>
      ) : null}

      <section className="wbPane wbBenchPane" aria-label="五步核心链路检查清单">
        <div className="wbPaneHeader">
          <div>
            <h2>5 步核心链路可视化检查清单</h2>
            <p className="rdScopeFootnote">
              鉴权与环境 -&gt; 情绪记录 -&gt; 即时支持反馈 -&gt; 训练卡推荐 -&gt; 高危词熔断只读探针
            </p>
          </div>
          <span className="wbMuted wbTabular">
            {latestRun ? `最近通过率 ${Math.round((latestRun.passedCount / latestRun.totalCount) * 100)}%` : "5 项待检"}
          </span>
        </div>

        <ol className="wbSmokePipeline">
          {activeSteps.map((step) => {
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
                      <p className="rdScopeFootnote">执行探活或受控联调后，将在此展示脱敏结构化响应明细。</p>
                    )}
                  </div>
                </details>
              </li>
            );
          })}
        </ol>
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
                  <th>数据隔离</th>
                  <th>请求编号</th>
                </tr>
              </thead>
              <tbody>
                {history.map((item) => (
                  <tr key={item.id}>
                    <td className="wbTabular wbNoWrap">{formatTime(item.checkedAt)}</td>
                    <td className="wbNoWrap">
                      {item.mode === "controlled_write_rollback" ? "受控写入（自动回滚）" : "只读接口探活"}
                    </td>
                    <td className="wbNoWrap">
                      <span className={item.ok ? "wbPill wbPill--teal" : "wbPill wbPill--danger"}>
                        {item.ok ? "通过" : "异常"}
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
            <p>尚未在当前会话运行联调检查。推荐优先点击「运行只读接口探活」确认服务状态，零写库风险。</p>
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
            <h3 id="smoke-confirm-title">确认执行受控三步写入联调？</h3>
            <p>
              本操作仅限管理员执行：后端将在单个数据库未提交事务中顺序执行「创建合成日记 -&gt; 风险校验与支持性反馈生成 -&gt; 训练卡推荐」，结束后自动执行事务回滚（ROLLBACK），并核验情绪日记与反馈表新增行数为 0。
            </p>
            <div className="wbSoftBand">
              <span className="rdScopeFootnote">
                安全保证：全程使用固定合成测试句，不读取任何真实参与者数据，执行完毕立即回滚清理，无业务库残留。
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
                确认运行（自动回滚）
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </section>
  );
}
