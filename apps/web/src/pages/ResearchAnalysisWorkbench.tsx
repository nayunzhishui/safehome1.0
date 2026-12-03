import { PageHeader, SectionNavigation } from "../components/WebUi";
import { useEffect, useMemo, useState } from "react";

import type {
  ResearchAnalysisCatalog,
  ResearchAnalysisJob,
  ResearchAnalysisJobStatus,
} from "../../../../shared/types/api";
import { safeHomeApi, SafeHomeApiError } from "../services/safehomeApi";

const STATUS_LABELS: Record<ResearchAnalysisJobStatus, string> = {
  queued: "等待执行",
  running: "正在运行",
  succeeded: "已有结果",
  failed: "执行失败",
  canceled: "已取消",
  expired: "已过期",
  suspended: "已暂停",
};

const ANALYSIS_LABELS: Record<string, string> = {
  affect_aggregate: "群体情感线索",
  semantic_network: "语义共现网络",
  family_topology: "家庭关系结构",
};

export function ResearchAnalysisWorkbench() {
  const [items, setItems] = useState<ResearchAnalysisJob[]>([]);
  const [catalog, setCatalog] = useState<ResearchAnalysisCatalog | null>(null);
  const [status, setStatus] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = async () => {
    setLoading(true);
    setError("");
    try {
      const [result, catalogResult] = await Promise.all([
        safeHomeApi.listResearchAnalysisJobs(status),
        safeHomeApi.getResearchAnalysisCatalog(),
      ]);
      setItems(result.items);
      setCatalog(catalogResult);
    } catch (caught) {
      setError(
        caught instanceof SafeHomeApiError
          ? `${caught.message}（请求编号：${caught.requestId || "未返回"}）`
          : "在线分析任务暂时无法读取。",
      );
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, [status]);

  const counts = useMemo(() => {
    const result = { active: 0, results: 0, frozen: 0 };
    for (const item of items) {
      if (["queued", "running", "failed"].includes(item.status)) result.active += 1;
      if (item.status === "succeeded") result.results += 1;
      if (["suspended", "expired", "canceled"].includes(item.status)) result.frozen += 1;
    }
    return result;
  }, [items]);

  return (
    <section className="dashboardShell researchAnalysisWorkbench researchNotebook" aria-labelledby="analysis-title">
      <PageHeader className="dashboardHeader">
        <div>
          <h1 id="analysis-title">在线分析任务</h1>
          <p className="summary">查看情感聚合、语义共现与家庭结构三条异步分析管线的运行队列、覆盖率及脱敏汇总结果。</p>
        </div>
        <div className="dashboardActions">
          <a className="secondaryButton" href="/dashboard">
            返回总览
          </a>
          <button className="primaryButton" type="button" onClick={() => void load()} disabled={loading}>
            {loading ? "同步中..." : "刷新任务"}
          </button>
        </div>
      </PageHeader>
      <SectionNavigation
        items={[
          { id: "web-researchanalysisworkbench-1", label: "可用分析管线" },
          { id: "web-researchanalysisworkbench-2", label: "任务队列" },
        ]}
      />

      <div className="metricGrid" aria-label="任务摘要">
        <article className="metricCard">
          <span>进行中 / 待恢复</span>
          <strong>{counts.active}</strong>
        </article>
        <article className="metricCard">
          <span>已生成聚合结果</span>
          <strong>{counts.results}</strong>
        </article>
        <article className="metricCard">
          <span>已暂停或终止</span>
          <strong>{counts.frozen}</strong>
        </article>
      </div>

      <section className="panel analysisCatalog" aria-labelledby="analysis-catalog-title" id="web-researchanalysisworkbench-1" tabIndex={-1}>
        <div className="sectionHeader">
          <div>
            <h2 id="analysis-catalog-title">可用分析管线</h2>
            <p className="rdScopeFootnote">当前仅在脱敏合成样本上运行校验，正式样本分析需由项目负责人开启。</p>
          </div>
          <span className="statusPill status-suspended">仅合成样本</span>
        </div>
        <div className="analysisPipelineGrid">
          {(catalog?.pipelines || []).map((pipeline) => (
            <article key={pipeline.analysis_type} className="analysisPipelineCard">
              <strong>{pipeline.label}</strong>
              <span>版本 {pipeline.analysis_version}</span>
              <small>最小样本门槛：{pipeline.minimum_sample} 例（仅聚合指标）</small>
            </article>
          ))}
        </div>
      </section>

      <section className="panel" aria-labelledby="analysis-queue-title" id="web-researchanalysisworkbench-2" tabIndex={-1}>
        <div className="sectionHeader">
          <div>
            <h2 id="analysis-queue-title">分析任务队列</h2>
          </div>
          <label className="compactField">
            <span>状态筛选</span>
            <select value={status} onChange={(event) => setStatus(event.target.value)}>
              <option value="">全部状态</option>
              {Object.entries(STATUS_LABELS).map(([value, label]) => (
                <option value={value} key={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
        </div>
        {error ? (
          <div className="status error" role="alert">
            {error}
          </div>
        ) : null}
        {loading ? <div className="status">正在读取任务列表...</div> : null}
        {!loading && !items.length ? (
          <div className="emptyState">
            <strong>当前没有在线分析任务</strong>
            <p>建立授权数据快照后，异步分析任务与聚合质量指标会展示在此处。</p>
          </div>
        ) : null}
        <div className="analysisJobGrid">
          {items.map((item) => (
            <article className="analysisJobCard" key={item.id}>
              <div className="analysisJobHeader">
                <span className={`statusPill status-${item.status}`}>{STATUS_LABELS[item.status]}</span>
                <span>{item.shadow_mode ? "影子验证" : "标准运行"}</span>
              </div>
              <h3>{ANALYSIS_LABELS[item.analysis_type] || item.analysis_type}</h3>
              <dl>
                <div>
                  <dt>分析版本</dt>
                  <dd>{item.analysis_version}</dd>
                </div>
                <div>
                  <dt>执行次数</dt>
                  <dd>
                    {item.attempt_count} / {item.max_attempts}
                  </dd>
                </div>
                <div>
                  <dt>创建时间</dt>
                  <dd>{new Date(item.created_at).toLocaleString("zh-CN")}</dd>
                </div>
              </dl>
              {item.artifact ? (
                <>
                  <div className="analysisMetrics" aria-label="聚合结果质量">
                    <span>覆盖率 {(item.artifact.metrics.coverage_rate * 100).toFixed(0)}%</span>
                    <span>未归类率 {(item.artifact.metrics.unknown_rate * 100).toFixed(0)}%</span>
                    <span>样本量 {item.artifact.metrics.sample_size}</span>
                  </div>
                  <AnalysisResultSummary result={item.artifact.metrics.result} />
                </>
              ) : null}
              {item.last_error_code ? <p className="fieldHint">最近异常：{item.last_error_code}</p> : null}
            </article>
          ))}
        </div>
      </section>
    </section>
  );
}

function AnalysisResultSummary({ result }: { result?: Record<string, unknown> }) {
  if (!result) return null;
  if (result.suppressed === true) {
    return <p className="analysisSuppressed">样本量未达匿名保护门槛，细分分布已自动隐藏。</p>;
  }
  const categories = Array.isArray(result.categories) ? result.categories : [];
  const nodes = Array.isArray(result.nodes) ? result.nodes : [];
  const edges = Array.isArray(result.edges) ? result.edges : [];
  return (
    <div className="analysisResultSummary" aria-label="聚合分析摘要">
      {categories.slice(0, 6).map((item, index) => {
        const row = item as { key?: string; count?: number };
        return (
          <span key={`${row.key || "category"}-${index}`}>
            {row.key || "其他"} {Number(row.count || 0)}
          </span>
        );
      })}
      {nodes.length ? <span>节点 {nodes.length}</span> : null}
      {edges.length ? <span>连边 {edges.length}</span> : null}
    </div>
  );
}
