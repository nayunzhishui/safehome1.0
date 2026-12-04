import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import type {
  ResearchAnalysisArtifact,
  ResearchAnalysisCatalog,
  ResearchAnalysisJob,
  ResearchAnalysisJobStatus,
  ResearchAnalysisType,
} from "../../../../shared/types/api";
import { PageHeader, SectionNavigation } from "../components/WebUi";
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
  sufficient: "充分", limited: "受限", insufficient: "样本不足已抑制",
};
const CATEGORY_LABELS: Record<string, string> = {
  anxiety: "焦虑线索", anger: "愤怒线索", calm: "平静线索", fear: "害怕线索",
  guilt: "内疚线索", helplessness: "无助线索", irritation: "烦躁线索", positive: "积极线索",
  sadness: "难过线索", shame: "羞愧线索", unmapped: "未归类",
  caregiver: "照顾者（合成）", child: "孩子（合成）", supporter: "支持者（合成）",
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
  const artifactHeading = useRef<HTMLHeadingElement>(null);
  const user = getStoredAuthUser();
  const isAdmin = user?.role === "admin";
  const disabled = loading || Boolean(busy);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    setArtifact(null);
    try {
      const [result, catalogResult] = await Promise.all([
        safeHomeApi.listResearchAnalysisJobs(status), safeHomeApi.getResearchAnalysisCatalog(),
      ]);
      setItems(result.items);
      setCatalog(catalogResult);
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setLoading(false);
    }
  }, [status]);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    if (artifact) {
      artifactHeading.current?.focus();
    }
  }, [artifact]);

  const counts = useMemo(() => ({
    active: items.filter((item) => ["queued", "running", "failed"].includes(item.status)).length,
    results: items.filter((item) => item.status === "succeeded").length,
    frozen: items.filter((item) => ["suspended", "expired", "canceled"].includes(item.status)).length,
  }), [items]);

  const perform = async (key: string, action: () => Promise<void>) => {
    if (busy) return;
    setBusy(key);
    setError("");
    setNotice("");
    setArtifact(null);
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
      <SectionNavigation items={[
        { id: "web-researchanalysisworkbench-1", label: "可用分析管线" },
        { id: "web-researchanalysisworkbench-2", label: "任务队列" },
      ]} />
      {error ? <div className="status error" role="alert">{error}</div> : null}
      <p className="analysisLiveStatus" role="status">{busy ? "正在处理，请稍候..." : notice}</p>
      <div className="metricGrid" aria-label="当前筛选任务摘要">
        <article className="metricCard"><span>进行中 / 待恢复</span><strong>{counts.active}</strong></article>
        <article className="metricCard"><span>已生成聚合结果</span><strong>{counts.results}</strong></article>
        <article className="metricCard"><span>已暂停或终止</span><strong>{counts.frozen}</strong></article>
      </div>
      <section className="panel analysisCatalog" aria-labelledby="analysis-catalog-title" id="web-researchanalysisworkbench-1" tabIndex={-1}>
        <div className="sectionHeader">
          <h2 id="analysis-catalog-title">可用分析管线</h2>
          <label className="compactField"><span>合成样本量</span>
            <select value={sampleSize} onChange={(event) => setSampleSize(Number(event.target.value))} disabled={disabled}>
              {SAMPLE_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
            </select>
          </label>
        </div>
        <div className="analysisPipelineGrid">
          {(catalog?.pipelines || []).map((pipeline) => (
            <article key={pipeline.analysis_type} className="analysisPipelineCard">
              <h3>{ANALYSIS_LABELS[pipeline.analysis_type]}</h3>
              <span>最小样本量：{pipeline.minimum_sample} 例</span>
              <button className="primaryButton" type="button" disabled={disabled} onClick={() => void runSynthetic(pipeline.analysis_type)}>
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
            <label className="compactField"><span>授权快照编号</span>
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
      {artifact ? <section className="panel analysisArtifact" aria-labelledby="analysis-artifact-title">
        <div className="sectionHeader">
          <h2 id="analysis-artifact-title" tabIndex={-1} ref={artifactHeading}>{ANALYSIS_LABELS[artifact.analysis_type]}产物明细</h2>
          <button className="secondaryButton" type="button" onClick={() => setArtifact(null)} disabled={disabled}>收起明细</button>
        </div>
        <div className="analysisMetrics">
          <span>质量：{QUALITY_LABELS[artifact.quality_status]}</span>
          <span>覆盖率 {(artifact.metrics.coverage_rate * 100).toFixed(1)}%</span>
          <span>未归类率 {(artifact.metrics.unknown_rate * 100).toFixed(1)}%</span>
          <span>样本量 {artifact.metrics.sample_size} 例</span>
        </div>
        <p className="analysisHash">校验哈希 <code>{artifact.artifact_hash}</code></p>
        <ArtifactDetails artifact={artifact} />
        <p className="fieldHint">{artifact.boundary_notice}</p>
      </section> : null}
      <section className="panel" aria-labelledby="analysis-queue-title" id="web-researchanalysisworkbench-2" tabIndex={-1}>
        <div className="sectionHeader">
          <h2 id="analysis-queue-title">任务队列</h2>
          <label className="compactField"><span>状态筛选</span>
            <select value={status} onChange={(event) => setStatus(event.target.value)} disabled={disabled}>
              <option value="">全部状态</option>
              {Object.entries(STATUS_LABELS).map(([value, label]) => <option value={value} key={value}>{label}</option>)}
            </select>
          </label>
        </div>
        {!loading && !items.length ? <div className="emptyState"><strong>当前没有符合条件的任务</strong><p>选择分析管线，运行一次合成校验。</p></div> : null}
        <div className="analysisJobGrid">
          {items.map((item) => <article className="analysisJobCard" key={item.id}>
            <div className="analysisJobHeader"><span className={"statusPill status-" + item.status}>{STATUS_LABELS[item.status]}</span></div>
            <h3>{ANALYSIS_LABELS[item.analysis_type]}</h3>
            <dl>
              <div><dt>失败次数 / 重试上限</dt><dd>{item.attempt_count} / {item.max_attempts}</dd></div>
              <div><dt>创建时间</dt><dd>{new Date(item.created_at).toLocaleString("zh-CN")}</dd></div>
            </dl>
            {item.artifact ? <div className="analysisMetrics" aria-label="聚合结果质量">
              <span>质量：{QUALITY_LABELS[item.artifact.quality_status]}</span>
              <span>样本量 {item.artifact.metrics.sample_size} 例</span>
            </div> : null}
            {item.last_error_code ? <p className="fieldHint">上次执行未完成，可恢复重试或取消任务。</p> : null}
            <div className="analysisJobActions">
              {isAdmin && item.status === "queued" ? <button className="secondaryButton" type="button" disabled={disabled} onClick={() => void operateJob(item, "execute")}>执行合成校验</button> : null}
              {isAdmin && ["queued", "running", "failed"].includes(item.status) ? <button className="secondaryButton" type="button" disabled={disabled} onClick={() => void operateJob(item, "suspend")}>暂停任务</button> : null}
              {isAdmin && ["failed", "suspended"].includes(item.status) ? <button className="secondaryButton" type="button" disabled={disabled} onClick={() => void operateJob(item, "recover")}>恢复重试</button> : null}
              {(isAdmin || item.created_by === user?.id) && ["queued", "failed", "suspended"].includes(item.status) ? <button className="secondaryButton" type="button" disabled={disabled} onClick={() => void operateJob(item, "cancel")}>取消任务</button> : null}
              {item.result_artifact_id ? <>
                <button className="secondaryButton" type="button" disabled={disabled} onClick={() => void inspectArtifact(item)}>查看产物明细</button>
                <button className="secondaryButton" type="button" disabled={disabled} onClick={() => void inspectArtifact(item, true)}>导出 JSON</button>
              </> : null}
            </div>
          </article>)}
        </div>
      </section>
    </section>
  );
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
  if (artifact.analysis_type === "affect_aggregate") return <div className="analysisTableScroll">
    <table className="rdExportTable"><caption>合成情感分类计数</caption><thead><tr><th scope="col">类别</th><th scope="col">数量</th></tr></thead>
      <tbody>{categories.map((row, index) => <tr key={index}><td>{categoryName(row.key)}</td><td>{Number(row.count || 0)}</td></tr>)}</tbody>
    </table>
  </div>;
  const topology = artifact.analysis_type === "family_topology";
  return <>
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
