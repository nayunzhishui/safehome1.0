// Author: Antigravity | Date: 2026-12-07 | Tool created by Antigravity
import type {
  GroupNetworkAnalysisInput,
  GroupNetworkAnalysisPolicy,
  GroupNetworkAnalysisReport,
} from "../../../../../shared/types/api";
import {
  BOUNDARY_ZH,
  buildGroupNetworkCsv,
  downloadTextFile,
  type ExtendedNetworkMetrics,
  formatDecimalMetric,
} from "./benchmarkLabels";

export interface BenchmarkGroupNetworkTabProps {
  policy: GroupNetworkAnalysisPolicy | null;
  report: GroupNetworkAnalysisReport | null;
  researchQuestion: GroupNetworkAnalysisInput["research_question_id"];
  missingRate: number;
  loading: boolean;
  busy: boolean;
  onChangeQuestion: (value: GroupNetworkAnalysisInput["research_question_id"]) => void;
  onChangeMissingRate: (value: number) => void;
  onRunAnalysis: () => Promise<boolean>;
  onNotify: (message: string, tone?: "success" | "info" | "error") => void;
}

function NetworkMetricsTable({
  caption,
  rows,
}: {
  caption: string;
  rows: Array<{ label: string; metrics: ExtendedNetworkMetrics }>;
}) {
  return (
    <div className="wbTableScroll" role="region" aria-label={caption} tabIndex={0}>
      <table className="wbMiniTable">
        <caption>{caption}</caption>
        <thead>
          <tr>
            <th scope="col">比较范围</th>
            <th scope="col" className="wbNumCol">
              节点数
            </th>
            <th scope="col" className="wbNumCol">
              边数
            </th>
            <th scope="col" className="wbNumCol">
              网络密度
            </th>
            <th scope="col" className="wbNumCol">
              平均聚类系数
            </th>
            <th scope="col" className="wbNumCol">
              度中心势
            </th>
            <th scope="col" className="wbNumCol">
              连通分量数
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map(({ label, metrics }) => (
            <tr key={label}>
              <th scope="row">{label}</th>
              <td className="wbNumCol wbTabular">{metrics.node_count}</td>
              <td className="wbNumCol wbTabular">{metrics.edge_count}</td>
              <td className="wbNumCol wbTabular">{formatDecimalMetric(metrics.density, 4)}</td>
              <td className="wbNumCol wbTabular">
                {formatDecimalMetric(metrics.average_clustering, 4)}
              </td>
              <td className="wbNumCol wbTabular">
                {formatDecimalMetric(metrics.degree_centralization, 4)}
              </td>
              <td className="wbNumCol wbTabular">{metrics.component_count}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function BenchmarkGroupNetworkTab({
  policy,
  report,
  researchQuestion,
  missingRate,
  loading,
  busy,
  onChangeQuestion,
  onChangeMissingRate,
  onRunAnalysis,
  onNotify,
}: BenchmarkGroupNetworkTabProps) {
  function handleExportJson() {
    if (!report) return;
    downloadTextFile(
      JSON.stringify(report, null, 2),
      `safehome_group_network_${researchQuestion}.json`,
      "application/json; charset=utf-8",
    );
    onNotify("已导出群体网络分析 JSON 报告。", "success");
  }

  function handleExportCsv() {
    if (!report) return;
    downloadTextFile(
      buildGroupNetworkCsv(report),
      `safehome_group_network_${researchQuestion}.csv`,
      "text/csv; charset=utf-8",
    );
    onNotify("已导出群体网络敏感性对比 CSV 表格。", "success");
  }

  return (
    <div className="wbBenchStack" aria-label="群体描述网络分析现场运行">
      <section className="wbPane wbBenchPane">
        <div className="wbPaneHeader">
          <div>
            <h2>群体描述网络分析</h2>
            <p className="rdScopeFootnote">
              仅输出群体聚合统计，不输出个体指标或节点标识；不作因果解释，不评价个人或关系质量。
            </p>
          </div>
          {policy ? (
            <span className="wbPill wbPill--neutral wbMono">策略 {policy.version}</span>
          ) : null}
        </div>

        {loading && !policy ? (
          <div className="wbEmptyPane wbEmptyPane--compact">
            <p>正在读取群体网络分析策略...</p>
          </div>
        ) : policy ? (
          <>
            <div className="wbBenchKpiStrip" aria-label="隐私抑制门槛">
              <div className="wbBenchKpiCell">
                <span>最小节点数</span>
                <strong className="wbTabular">{policy.minimum_privacy_thresholds.nodes}</strong>
              </div>
              <div className="wbBenchKpiCell">
                <span>单窗口最少连边</span>
                <strong className="wbTabular">
                  {policy.minimum_privacy_thresholds.edges_per_window}
                </strong>
              </div>
              <div className="wbBenchKpiCell">
                <span>最小社区规模</span>
                <strong className="wbTabular">
                  {policy.minimum_privacy_thresholds.community_size}
                </strong>
              </div>
              <div className="wbBenchKpiCell">
                <span>最大允许缺失率</span>
                <strong className="wbTabular">
                  {Math.round(policy.minimum_privacy_thresholds.maximum_missing_edge_rate * 100)}%
                </strong>
              </div>
            </div>

            <div className="wbNetworkControlBar">
              <label className="wbFormField wbInlineGrow" htmlFor="network-question">
                研究问题
                <select
                  id="network-question"
                  value={researchQuestion}
                  disabled={busy}
                  onChange={(event) =>
                    onChangeQuestion(
                      event.target.value as GroupNetworkAnalysisInput["research_question_id"],
                    )
                  }
                >
                  {policy.research_questions.map((question) => (
                    <option key={question.id} value={question.id}>
                      {question.description}
                    </option>
                  ))}
                </select>
              </label>

              <label className="wbFormField wbNetworkRateField" htmlFor="network-missing-rate">
                预期缺失率
                <select
                  id="network-missing-rate"
                  value={missingRate}
                  disabled={busy}
                  onChange={(event) => onChangeMissingRate(Number(event.target.value))}
                >
                  <option value={0}>0%</option>
                  <option value={0.05}>5%</option>
                  <option value={0.15}>15%</option>
                </select>
              </label>

              <button
                className="primaryButton wbAutoBtn"
                type="button"
                disabled={busy}
                onClick={() => void onRunAnalysis()}
              >
                {busy ? "分析运行中..." : "载入合成群体样例并运行网络分析"}
              </button>
            </div>

            <p className="wbMuted" style={{ margin: 0 }}>
              合成样例含 15 个节点（14 个已观测、13 个活跃），两个独立 30 天窗口分别含 18 与 24 条连边。
              {policy.missingness_definition ? ` ${policy.missingness_definition}` : ""}
            </p>
          </>
        ) : (
          <div className="wbEmptyPane wbEmptyPane--compact">
            <p>尚未读取群体网络分析策略，可点击右上角「刷新」重试。</p>
          </div>
        )}
      </section>

      {report ? (
        <section className="wbPane wbBenchPane" aria-label="群体网络分析结果">
          <div className="wbPaneHeader">
            <div>
              <h3>本次分析结果</h3>
              <p className="rdScopeFootnote wbTabular">
                节点数 {report.analysis_summary.node_count} / 边数 {report.analysis_summary.edge_count} / 观察窗口{" "}
                {report.analysis_summary.window_count} 个
              </p>
            </div>
            <div className="wbActionRow">
              <span className={`wbPill ${report.suppressed ? "wbPill--warn" : "wbPill--teal"}`}>
                隐私抑制：{report.suppressed ? "已触发，聚合指标不展示" : "未触发"}
              </span>
              <button type="button" className="secondaryButton wbCompactBtn" onClick={handleExportCsv}>
                导出 CSV
              </button>
              <button type="button" className="secondaryButton wbCompactBtn" onClick={handleExportJson}>
                导出 JSON
              </button>
            </div>
          </div>

          <p style={{ margin: 0 }}>{report.analysis_summary.summary_text}</p>

          {!report.suppressed && report.aggregate_metrics ? (
            <>
              <NetworkMetricsTable
                caption="最近窗口群体聚合指标"
                rows={[
                  {
                    label: "全队列",
                    metrics: report.aggregate_metrics as ExtendedNetworkMetrics,
                  },
                ]}
              />
              <NetworkMetricsTable
                caption="边界敏感性对比"
                rows={report.boundary_sensitivity.map((item) => ({
                  label: BOUNDARY_ZH[item.boundary] || "其他群体范围",
                  metrics: item.metrics as ExtendedNetworkMetrics,
                }))}
              />
              <NetworkMetricsTable
                caption="缺失率敏感性对比（按政策模拟移除连边）"
                rows={report.missingness_sensitivity.map((item) => ({
                  label: `移除 ${Math.round(item.removed_edge_rate * 100)}% 连边`,
                  metrics: item.metrics as ExtendedNetworkMetrics,
                }))}
              />
              <div className="wbSoftBand">
                <h4 className="wbDetailBlockTitle">跨窗口密度变化</h4>
                <p className="wbTabular" style={{ margin: 0 }}>
                  首窗至末窗密度变化：
                  <strong>
                    {formatDecimalMetric(report.analysis_summary.density_change_first_to_last, 4)}
                  </strong>
                  （末窗减首窗）
                </p>
                {Array.isArray(report.temporal_change.density_series) ? (
                  <div className="wbPillGroup">
                    {report.temporal_change.density_series.map(
                      (item: { window_index: number; density: number }) => (
                        <span key={item.window_index} className="wbPill wbPill--neutral wbTabular">
                          窗口 {item.window_index}：密度 {formatDecimalMetric(item.density, 4)}
                        </span>
                      ),
                    )}
                  </div>
                ) : null}
              </div>
            </>
          ) : (
            <div className="wbEmptyPane wbEmptyPane--compact">
              <p>未达到最小隐私门槛，敏感性对比与跨窗口指标已按规范自动抑制。</p>
            </div>
          )}

          <p className="wbMuted" style={{ margin: 0 }}>
            {report.analysis_summary.next_check_text}
          </p>
        </section>
      ) : null}
    </div>
  );
}
