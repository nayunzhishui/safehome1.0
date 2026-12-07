import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import type {
  ResearchAnalysisArtifact,
  ResearchAnalysisCatalog,
  ResearchAnalysisJob,
  ResearchAnalysisJobStatus,
  ResearchAnalysisType,
} from "../../../../shared/types/api";
import { PageHeader } from "../components/WebUi";
import { getStoredAuthUser } from "../services/authState";
import { safeHomeApi, SafeHomeApiError } from "../services/safehomeApi";

const STATUS_LABELS: Record<ResearchAnalysisJobStatus, string> = {
  queued: "等待执行", running: "正在运行", succeeded: "已有结果", failed: "执行失败",
  canceled: "已取消", expired: "已过期", suspended: "已暂停",
};
const ANALYSIS_LABELS: Record<ResearchAnalysisType, string> = {
  affect_aggregate: "群体情感线索", semantic_network: "语义共现网络", family_topology: "家庭结构数据质量",
};
const QUALITY_LABELS: Record<ResearchAnalysisArtifact["quality_status"], string> = {
  sufficient: "样本充分", limited: "数据受限", insufficient: "样本不足已抑制",
};
const CATEGORY_LABELS: Record<string, string> = {
  anxiety: "焦虑线索", anger: "愤怒线索", calm: "平静线索", fear: "害怕线索",
  guilt: "内疚线索", helplessness: "无助线索", irritation: "烦躁线索", positive: "积极线索",
  sadness: "难过线索", shame: "羞愧线索", unmapped: "未归类",
  caregiver: "照顾者（合成）", child: "孩子（合成）", supporter: "支持者（合成）",
};
const PIPELINE_DESCRIPTIONS: Record<ResearchAnalysisType, string> = {
  affect_aggregate: "汇总合成记录中的情感类别与覆盖情况。",
  semantic_network: "查看合成情感线索的共现节点与连边。",
  family_topology: "核查合成角色与交互记录的结构完整性。",
};
const SAMPLE_OPTIONS = [
  { value: 240, label: "240 例全量" }, { value: 120, label: "120 例" },
  { value: 30, label: "30 例" }, { value: 4, label: "4 例小样本隐私抑制测试" },
];

function errorMessage(caught: unknown): string {
  return caught instanceof SafeHomeApiError
    ? caught.message
    : "操作暂时无法完成，请重试。";
}

export function ResearchAnalysisWorkbench() {
  const [items, setItems] = useState<ResearchAnalysisJob[]>([]);
  const [catalog, setCatalog] = useState<ResearchAnalysisCatalog | null>(null);
  const [status, setStatus] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [sampleSize, setSampleSize] = useState(240);
  const [snapshotId, setSnapshotId] = useState("");
  const [customType, setCustomType] = useState<ResearchAnalysisType>("affect_aggregate");
  const [customSampleSize, setCustomSampleSize] = useState(240);
  const [artifact, setArtifact] = useState<ResearchAnalysisArtifact | null>(null);
  const drawer = useRef<HTMLDialogElement>(null);
  const confirmation = useRef<HTMLDialogElement>(null);
  const [pendingAction, setPendingAction] = useState<{ item: ResearchAnalysisJob; action: "suspend" | "cancel" } | null>(null);
  const [pipelineFilter, setPipelineFilter] = useState("");
  const [globalCounts, setGlobalCounts] = useState<Record<string, number>>({});
  const [snapshotOptions, setSnapshotOptions] = useState<string[]>([]);
  const [total, setTotal] = useState(0);
  const loadSequence = useRef(0);
  const user = getStoredAuthUser();
  const isAdmin = user?.role === "admin";
  const disabled = loading || Boolean(busy);

  const load = useCallback(async () => {
    const sequence = ++loadSequence.current;
    setLoading(true);
    setError("");
    try {
      // Request all states for global KPIs; filtering never changes these counts.
      const [result, catalogResult] = await Promise.all([
        safeHomeApi.listResearchAnalysisJobs("", { limit: 200, offset: 0 }), safeHomeApi.getResearchAnalysisCatalog(),
      ]);
      if (sequence !== loadSequence.current) return;
      const response = result as typeof result & { counts?: Record<string, number>; total?: number };
      const allItems = [...result.items];
      while (response.total !== undefined && allItems.length < response.total) {
        const next = await safeHomeApi.listResearchAnalysisJobs("", { limit: 200, offset: allItems.length });
        if (sequence !== loadSequence.current) return;
        if (!next.items.length) break;
        allItems.push(...next.items);
      }
      const fallback: Record<string, number> = { total: response.total ?? allItems.length };
      allItems.forEach((item) => { fallback[item.status] = (fallback[item.status] || 0) + 1; });
      setGlobalCounts(response.counts ?? fallback);
      setTotal(response.total ?? result.count);
      setItems(allItems);
      setSnapshotOptions((previous) => [...new Set([...previous, ...allItems.map((item) => item.snapshot_id)])]);
      setCatalog(catalogResult);
    } catch (caught) {
      if (sequence === loadSequence.current) setError(errorMessage(caught));
    } finally {
      if (sequence === loadSequence.current) setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); return () => { loadSequence.current += 1; }; }, [load]);
  useEffect(() => {
    if (artifact) drawer.current?.showModal();
    else drawer.current?.close();
  }, [artifact]);
  useEffect(() => {
    if (pendingAction) confirmation.current?.showModal();
    else confirmation.current?.close();
  }, [pendingAction]);
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(""), 4500);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const counts = {
    active: (globalCounts.queued || 0) + (globalCounts.running || 0) + (globalCounts.failed || 0),
    results: globalCounts.succeeded || 0,
    frozen: (globalCounts.suspended || 0) + (globalCounts.expired || 0) + (globalCounts.canceled || 0),
  };
  const visibleItems = useMemo(() => items.filter((item) => {
    const matches = !status || (status === "active" ? ["queued", "running", "failed"].includes(item.status)
      : status === "frozen" ? ["suspended", "expired", "canceled"].includes(item.status) : item.status === status);
    return matches && (!pipelineFilter || item.analysis_type === pipelineFilter);
  }), [items, status, pipelineFilter]);

  const perform = async (key: string, action: () => Promise<void>) => {
    if (busy) return;
    setBusy(key);
    setError("");
    setNotice("");
    try {
      await action();
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy("");
    }
  };

  const runSynthetic = (analysisType: ResearchAnalysisType) => perform(analysisType, async () => {
    const result = await safeHomeApi.runQuickSyntheticAnalysis({
      analysis_type: analysisType, synthetic_sample_size: sampleSize,
    });
    await load();
    setArtifact(result.job.artifact || null);
    setNotice("合成分析已完成。");
  });

  const operateJob = (item: ResearchAnalysisJob, action: "execute" | "suspend" | "recover" | "cancel") =>
    perform(item.id, async () => {
      if (action === "execute") await safeHomeApi.executeSyntheticResearchAnalysisJob(item.id);
      if (action === "suspend") await safeHomeApi.suspendResearchAnalysisJob(item.id);
      if (action === "recover") await safeHomeApi.recoverResearchAnalysisJob(item.id);
      if (action === "cancel") await safeHomeApi.cancelResearchAnalysisJob(item.id);
      await load();
      setNotice(action === "recover" ? "任务已恢复，可重新执行合成校验。" : "任务状态已更新。");
    });

  const inspectArtifact = (item: ResearchAnalysisJob, download = false) => perform(item.id, async () => {
    if (!item.result_artifact_id) return;
    const result = await safeHomeApi.getResearchAnalysisArtifact(item.result_artifact_id);
    setArtifact(result);
    if (download) {
      const url = URL.createObjectURL(new Blob([JSON.stringify(result, null, 2)], { type: "application/json" }));
      const link = document.createElement("a");
      link.href = url;
      link.download = "safehome_analysis_" + item.analysis_type + "_" + result.id + ".json";
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      setNotice("聚合产物已导出。");
    }
  });

  return (
    <section className="dashboardShell researchAnalysisWorkbench researchNotebook" aria-labelledby="analysis-title" aria-busy={disabled}>
      <PageHeader className="dashboardHeader">
        <div>
          <h1 id="analysis-title">在线分析任务</h1>
          <p className="summary">运行合成样本校验，检视聚合结果与质量指标。</p>
        </div>
        <div className="dashboardActions">
          <a className="secondaryButton" href="/dashboard">返回总览</a>
          <button className="secondaryButton" type="button" onClick={() => void load()} disabled={disabled}>
            {loading ? "同步中..." : "刷新任务"}
          </button>
        </div>
      </PageHeader>
      {error ? <div className="status error" role="alert">{error}</div> : null}
      {notice && !artifact ? <div className="wbToast wbToast--success wbFloatingToast" role="status">{notice}<button className="wbToastDismiss" onClick={() => setNotice("")} aria-label="关闭通知">×</button></div> : null}
      <div className="metricGrid wbAnalysisKpis" aria-label="全部授权任务统计">
        <button type="button" className="metricCard" aria-pressed={status === ""} onClick={() => setStatus("")}><span>全部任务</span><strong>{globalCounts.total ?? total}</strong></button>
        <button type="button" className="metricCard" aria-pressed={status === "active"} onClick={() => setStatus("active")}><span>进行中 / 待恢复</span><strong>{counts.active}</strong></button>
        <button type="button" className="metricCard" aria-pressed={status === "succeeded"} onClick={() => setStatus("succeeded")}><span>已生成聚合结果</span><strong>{counts.results}</strong></button>
        <button type="button" className="metricCard" aria-pressed={status === "frozen"} onClick={() => setStatus("frozen")}><span>已暂停或终止</span><strong>{counts.frozen}</strong></button>
      </div>
      <section className="panel analysisCatalog" aria-labelledby="analysis-catalog-title" id="web-researchanalysisworkbench-1" tabIndex={-1}>
        <div className="sectionHeader">
          <h2 id="analysis-catalog-title">可用分析管线</h2>
          <div className="wbToolbarGroup"><span>合成样本量</span><div className="wbSegmented" aria-label="合成样本量">
            {SAMPLE_OPTIONS.map((option) => <button key={option.value} type="button" className="wbSegmentedBtn" aria-pressed={sampleSize === option.value} onClick={() => setSampleSize(option.value)} disabled={disabled}>{option.value} 例{option.value === 4 ? " / 抑制测试" : ""}</button>)}
          </div></div>
        </div>
        <div className="analysisPipelineGrid">
          {(catalog?.pipelines || []).map((pipeline) => (
            <article key={pipeline.analysis_type} className="analysisPipelineCard">
              <div className="wbPipelineTitle"><h3>{ANALYSIS_LABELS[pipeline.analysis_type]}</h3><code className="wbPill">{pipeline.analysis_version}</code></div>
              <p>{PIPELINE_DESCRIPTIONS[pipeline.analysis_type]}</p>
              <span>最小样本量：{pipeline.minimum_sample} 例</span>
              <button className="secondaryButton" type="button" disabled={disabled} onClick={() => void runSynthetic(pipeline.analysis_type)}>
                {busy === pipeline.analysis_type ? "运行中..." : "运行合成校验"}
              </button>
            </article>
          ))}
        </div>
        <details className="analysisAdvanced">
          <summary>高级：使用已有授权快照创建自定义任务</summary>
          <form className="analysisCustomForm" onSubmit={(event) => {
            event.preventDefault();
            void perform("custom", async () => {
              const pipeline = catalog?.pipelines.find((candidate) => candidate.analysis_type === customType);
              if (!pipeline) return;
              await safeHomeApi.createResearchAnalysisJob({
                snapshot_id: snapshotId.trim(), analysis_type: pipeline.analysis_type,
                analysis_version: pipeline.analysis_version, resource_hash: pipeline.resource_hash,
                parameters: { synthetic_sample_size: customSampleSize, minimum_count: 5 },
                idempotency_key: crypto.randomUUID(),
              });
              await load();
              setNotice("任务已加入队列。");
            });
          }}>
            <label className="compactField"><span>从队列选择已有快照</span>
              <select value={snapshotOptions.includes(snapshotId) ? snapshotId : ""} onChange={(event) => setSnapshotId(event.target.value)} disabled={disabled}>
                <option value="">手动输入快照编号</option>
                {snapshotOptions.map((id) => <option key={id} value={id}>{id}</option>)}
              </select>
            </label>
            <label className="compactField"><span>授权快照编号（可手动填写）</span>
              <input value={snapshotId} onChange={(event) => setSnapshotId(event.target.value)} required disabled={disabled} />
            </label>
            <label className="compactField"><span>分析管线</span>
              <select value={customType} onChange={(event) => setCustomType(event.target.value as ResearchAnalysisType)} disabled={disabled}>
                {Object.entries(ANALYSIS_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
            </label>
            <label className="compactField"><span>样本量</span>
              <select value={customSampleSize} onChange={(event) => setCustomSampleSize(Number(event.target.value))} disabled={disabled}>
                {SAMPLE_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
              </select>
            </label>
            <button className="secondaryButton" type="submit" disabled={disabled || !snapshotId.trim() || !catalog}>创建任务</button>
          </form>
        </details>
      </section>
      <section className="panel" aria-labelledby="analysis-queue-title" id="web-researchanalysisworkbench-2" tabIndex={-1}>
        <div className="sectionHeader">
          <h2 id="analysis-queue-title">任务队列</h2>
          <span className="wbPill">共 {globalCounts.total ?? total} 项</span>
        </div>
        <div className="wbToolbar wbToolbar--split">
          <div className="wbSegmented" aria-label="任务状态筛选">
            {[["", "全部"], ["queued", "等待中"], ["running", "运行中"], ["succeeded", "已有结果"], ["failed", "失败"], ["suspended", "已暂停"], ["frozen", "已暂停或终止"]].map(([value, label]) =>
              <button type="button" className="wbSegmentedBtn" key={value} aria-pressed={status === value} onClick={() => setStatus(value)}>{label}</button>)}
          </div>
          <label>管线 <select className="wbSelect" value={pipelineFilter} onChange={(event) => setPipelineFilter(event.target.value)}>
            <option value="">全部管线</option>{Object.entries(ANALYSIS_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select></label>
        </div>
        {loading ? <p role="status">正在同步任务...</p> : null}
        {!loading && !visibleItems.length ? <div className="emptyState"><strong>没有符合条件的任务</strong><p>调整筛选，或运行一次合成校验。</p></div> : null}
        <div className="analysisTableScroll">
          <table className="wbAnalysisTable"><caption className="srOnly">在线分析任务列表</caption><thead><tr>
            <th scope="col">管线 / 任务短号</th><th scope="col">状态</th><th scope="col">数据源 / 样本量</th><th scope="col">隐私与质量</th><th scope="col">创建时间</th><th scope="col">操作</th>
          </tr></thead><tbody>{visibleItems.map((item) => <tr key={item.id}>
            <td><strong>{ANALYSIS_LABELS[item.analysis_type]}</strong><code title={item.id}>{item.id.slice(0, 8)}</code><span className="wbMuted">版本 {item.analysis_version}</span></td>
            <td><span className={"wbPill " + (item.status === "failed" ? "wbPill--danger" : item.status === "succeeded" ? "wbPill--ok" : "wbPill--warn")}>{STATUS_LABELS[item.status]}</span>
              {item.last_error_code ? <p>{failureReason(item.last_error_code)}</p> : null}
              {item.status === "failed" ? <span>已失败 {item.attempt_count} / {item.max_attempts} 次</span> : null}</td>
            <td><span>{typeof item.parameters.synthetic_sample_size === "number" ? "合成样本" : "授权快照"}</span><code title={item.snapshot_id}>{item.snapshot_id.slice(0, 8)}</code><span>{item.artifact?.metrics.sample_size ?? (typeof item.parameters.synthetic_sample_size === "number" ? item.parameters.synthetic_sample_size : "待计算")} 例</span></td>
            <td>{item.artifact ? <span className={"wbPill " + (item.artifact.quality_status === "sufficient" ? "wbPill--ok" : "wbPill--warn")}>{QUALITY_LABELS[item.artifact.quality_status]}</span> : "待生成结果"}</td>
            <td><time dateTime={item.created_at}>{new Date(item.created_at).toLocaleString("zh-CN")}</time></td>
            <td>            <div className="analysisJobActions">
              {isAdmin && item.status === "queued" ? <button className="secondaryButton" type="button" disabled={disabled} onClick={() => void operateJob(item, "execute")}>执行合成校验</button> : null}
              {isAdmin && ["queued", "running", "failed"].includes(item.status) ? <button className="secondaryButton" type="button" disabled={disabled} onClick={() => setPendingAction({ item, action: "suspend" })}>暂停任务</button> : null}
              {isAdmin && ["failed", "suspended"].includes(item.status) ? <button className="secondaryButton" type="button" disabled={disabled} onClick={() => void operateJob(item, "recover")}>恢复重试</button> : null}
              {(isAdmin || item.created_by === user?.id) && ["queued", "failed", "suspended"].includes(item.status) ? <button className="secondaryButton" type="button" disabled={disabled} onClick={() => setPendingAction({ item, action: "cancel" })}>取消任务</button> : null}
              {item.result_artifact_id ? <>
                <button className="secondaryButton" type="button" disabled={disabled} onClick={() => void inspectArtifact(item)}>查看产物明细</button>
                <button className="secondaryButton" type="button" disabled={disabled} onClick={() => void inspectArtifact(item, true)}>导出 JSON</button>
              </> : null}
            </div></td>
          </tr>)}</tbody></table>
        </div>
        <p className="wbMuted">当前显示 {visibleItems.length} 项 / 全部 {globalCounts.total ?? total} 项</p>
      </section>
      <dialog ref={drawer} className="wbInspector analysisArtifact" aria-labelledby="analysis-artifact-title" onCancel={() => setArtifact(null)} onClose={() => setArtifact(null)}>
      {artifact ? <>
        {notice ? <div className="wbToast wbToast--success" role="status">{notice}</div> : null}
        {error ? <p role="alert">{error}</p> : null}
        <div className="sectionHeader">
          <h2 id="analysis-artifact-title">{ANALYSIS_LABELS[artifact.analysis_type]}产物明细</h2>
          <button className="secondaryButton" type="button" onClick={() => setArtifact(null)}>关闭明细</button>
        </div>
        <div className="analysisMetrics">
          <span>质量：{QUALITY_LABELS[artifact.quality_status]}</span>
          <span>覆盖率 {(artifact.metrics.coverage_rate * 100).toFixed(1)}%</span>
          <span>未归类率 {(artifact.metrics.unknown_rate * 100).toFixed(1)}%</span>
          <span>样本量 {artifact.metrics.sample_size} 例</span>
        </div>
        <p className="analysisHash">校验哈希 <code>{artifact.artifact_hash}</code></p>
        <div className="wbToolbarGroup">
          <button className="secondaryButton" type="button" onClick={async () => {
            try { await navigator.clipboard.writeText(artifact.artifact_hash); setNotice("校验哈希已复制。"); }
            catch { setError("复制失败，请选中校验哈希手动复制。"); }
          }}>复制哈希</button>
          <button className="secondaryButton" type="button" onClick={() => { exportCsv(artifact); setNotice("聚合 CSV 表格已导出。"); }}>导出 CSV 表格</button>
        </div>
        <ArtifactDetails artifact={artifact} />
        <p className="fieldHint">{artifact.boundary_notice}</p>
      </> : null}
      </dialog>
      <dialog ref={confirmation} className="wbNativeConfirm" aria-labelledby="analysis-confirm-title" onCancel={(event) => { if (busy) event.preventDefault(); else setPendingAction(null); }}>
        <h2 id="analysis-confirm-title">{pendingAction?.action === "cancel" ? "确认取消任务？" : "确认暂停任务？"}</h2>
        <p>{pendingAction?.action === "cancel" ? "取消后该任务将停止，若需再次分析，需要创建新任务。" : "暂停后任务停止执行，可在队列中恢复重试。"}</p>
        <div className="wbModalActions"><button type="button" className="secondaryButton" disabled={Boolean(busy)} onClick={() => setPendingAction(null)}>返回</button><button type="button" className="primaryButton" disabled={Boolean(busy)} onClick={() => {
          if (pendingAction) void operateJob(pendingAction.item, pendingAction.action).then(() => setPendingAction(null));
        }}>确认{pendingAction?.action === "cancel" ? "取消" : "暂停"}</button></div>
      </dialog>
    </section>
  );
}

function failureReason(code: string): string {
  const reasons: Record<string, string> = {
    analysis_failed: "分析未完成，请恢复重试。", analysis_suspended: "数据授权已失效，任务已暂停。",
    analysis_expired: "授权快照已过期，请重新取得有效授权。", resource_disabled: "分析资源已停用，请联系管理员。",
    analysis_execution_disabled: "当前环境未开放执行器。", job_lease_conflict: "任务已被其他执行器领取，请刷新状态。",
    validation_error: "任务数据未通过校验，请检查快照和分析参数。",
  };
  return reasons[code] || "执行未完成。请联系管理员核查任务记录，或恢复重试。";
}

function exportCsv(artifact: ResearchAnalysisArtifact) {
  const result = artifact.metrics.result || {};
  const rows: unknown[][] = [["分析管线", "版本", "质量", "样本量", "覆盖率", "未归类率", "产物哈希"],
    [ANALYSIS_LABELS[artifact.analysis_type], artifact.analysis_version, QUALITY_LABELS[artifact.quality_status], artifact.metrics.sample_size, artifact.metrics.coverage_rate, artifact.metrics.unknown_rate, artifact.artifact_hash]];
  if (result.suppressed !== true && artifact.quality_status !== "insufficient") {
    rows.push([], ["分组", "类别 / 起点", "终点", "数量"]);
    resultRows(result.categories).forEach((row) => rows.push(["类别", categoryName(row.key), "", row.count]));
    resultRows(result.nodes).forEach((row) => rows.push(["节点", categoryName(row.id), "", row.support ?? row.recorded_count]));
    resultRows(result.edges).forEach((row) => rows.push(["连边", categoryName(row.source), categoryName(row.target), row.support ?? row.event_count]));
  } else rows.push(["样本不足，分类计数、节点与连边已抑制"]);
  const cell = (value: unknown) => {
    let text = String(value ?? "");
    if (/^[=+@\-\t\r]/.test(text)) text = "'" + text;
    return '"' + text.replace(/"/g, '""') + '"';
  };
  const url = URL.createObjectURL(new Blob(["\uFEFF" + rows.map((row) => row.map(cell).join(",")).join("\r\n")], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url; link.download = "analysis_" + artifact.id + ".csv"; link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function Distribution({ rows }: { rows: { label: string; count: number }[] }) {
  const maximum = Math.max(1, ...rows.map((row) => row.count));
  return <div className="wbDistribution" aria-label="聚合数量分布">{rows.map((row, index) => <div key={index} className="wbDistributionRow">
    <span>{row.label}</span><div className="wbDistributionTrack" aria-hidden="true"><span style={{ width: `${row.count / maximum * 100}%` }} /></div><strong>{row.count}</strong>
  </div>)}</div>;
}

function resultRows(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value) ? value.filter((row): row is Record<string, unknown> => Boolean(row) && typeof row === "object" && !Array.isArray(row)) : [];
}

function categoryName(value: unknown): string {
  return CATEGORY_LABELS[String(value)] || "其他线索";
}

function ArtifactDetails({ artifact }: { artifact: ResearchAnalysisArtifact }) {
  const result = artifact.metrics.result || {};
  if (result.suppressed === true || artifact.quality_status === "insufficient") {
    return <p className="analysisSuppressed">样本不足已抑制，分类计数、节点与连边不展示，也不会写入导出文件。</p>;
  }
  const categories = resultRows(result.categories);
  const nodes = resultRows(result.nodes);
  const edges = resultRows(result.edges);
  if (artifact.analysis_type === "affect_aggregate") return <><Distribution rows={categories.map((row) => ({ label: categoryName(row.key), count: Number(row.count || 0) }))} /><div className="analysisTableScroll">
    <table className="rdExportTable"><caption>合成情感分类计数</caption><thead><tr><th scope="col">类别</th><th scope="col">数量</th></tr></thead>
      <tbody>{categories.map((row, index) => <tr key={index}><td>{categoryName(row.key)}</td><td>{Number(row.count || 0)}</td></tr>)}</tbody>
    </table>
  </div></>;
  const topology = artifact.analysis_type === "family_topology";
  return <>
    <Distribution rows={nodes.map((row) => ({ label: categoryName(row.id), count: Number(row.support ?? row.recorded_count ?? 0) }))} />
    {topology ? <p>仅展示合成角色及明确记录的合成交互，不推断家庭关系质量。</p> : null}
    <div className="analysisTableScroll"><table className="rdExportTable">
      <caption>{topology ? "家庭结构节点" : "语义共现节点"}</caption>
      <thead><tr><th scope="col">{topology ? "合成角色" : "情感类别"}</th><th scope="col">{topology ? "记录数" : "支持样本数"}</th></tr></thead>
      <tbody>{nodes.map((row, index) => <tr key={index}><td>{categoryName(row.id)}</td><td>{Number(row.support ?? row.recorded_count ?? 0)}</td></tr>)}</tbody>
    </table>{!nodes.length ? <p>没有达到最小计数的节点。</p> : null}</div>
    <div className="analysisTableScroll"><table className="rdExportTable">
      <caption>{topology ? "家庭结构交互明细" : "语义共现连边"}</caption>
      <thead><tr><th scope="col">起点</th><th scope="col">终点</th><th scope="col">{topology ? "交互事件数" : "共现次数"}</th></tr></thead>
      <tbody>{edges.map((row, index) => <tr key={index}><td>{categoryName(row.source)}</td><td>{categoryName(row.target)}</td><td>{Number(row.support ?? row.event_count ?? 0)}</td></tr>)}</tbody>
    </table>{!edges.length ? <p>没有达到最小计数的连边。</p> : null}</div>
  </>;
}
