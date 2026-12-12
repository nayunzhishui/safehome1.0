// Author: Antigravity | Date: 2026-12-12 | Tool created by Antigravity
import { useCallback, useEffect, useState } from "react";
import { WbKpiCard, WbSegmentedTabs, type WbSegmentedOption } from "./WorkbenchPrimitives";
import {
  formatResearchSyncError,
  getGroupInsights,
  GROUP_INSIGHTS_WINDOWS,
  type GroupInsightsPayload,
  type GroupInsightsWindow,
} from "../../services/domains/researchSyncApi";

type LoadStatus = "idle" | "loading" | "success" | "error";

const WINDOW_LABELS: Record<GroupInsightsWindow, string> = {
  30: "近 30 天",
  90: "近 90 天",
  180: "近 180 天",
  365: "近一年",
};

function sharePercent(value: number | null | undefined): string {
  return `${Math.round(Number(value || 0) * 100)}%`;
}

function barWidth(value: number | null | undefined, max: number): string {
  const ratio = Number(value || 0) / Math.max(max, 1e-9);
  return `${Math.max(5, Math.min(100, Math.round(ratio * 100)))}%`;
}

function fixedVal(value: number | null | undefined): string {
  return value === null || value === undefined ? "—" : Number(value).toFixed(2);
}

export function ResearchGroupInsightsPanel({ refreshSignal }: { refreshSignal: number }) {
  const [windowDays, setWindowDays] = useState<GroupInsightsWindow>(90);
  const [payload, setPayload] = useState<GroupInsightsPayload | null>(null);
  const [status, setStatus] = useState<LoadStatus>("idle");
  const [errorText, setErrorText] = useState("");

  const loadInsights = useCallback(async (days: GroupInsightsWindow) => {
    setStatus("loading");
    setErrorText("");
    try {
      const next = await getGroupInsights(days);
      setPayload(next);
      setStatus("success");
    } catch (error) {
      setStatus("error");
      setErrorText(formatResearchSyncError(error, "群体趋势洞察暂时无法读取，请稍后重试。"));
    }
  }, []);

  useEffect(() => {
    void loadInsights(windowDays);
  }, [windowDays, refreshSignal, loadInsights]);

  const windowOptions: WbSegmentedOption<string>[] = GROUP_INSIGHTS_WINDOWS.map((days) => ({
    value: String(days),
    label: WINDOW_LABELS[days],
  }));

  const maxEmotionCount =
    payload?.availability === "available"
      ? Math.max(1, ...payload.affect.emotions.map((item) => item.record_count))
      : 1;
  const maxSceneCount =
    payload?.availability === "available"
      ? Math.max(1, ...payload.affect.scenes.map((item) => item.record_count))
      : 1;

  return (
    <section className="panel" id="overview-group-insights" aria-label="群体趋势洞察">
      <div className="sectionHeader">
        <div>
          <h2>群体情绪与场景趋势洞察</h2>
          <p>严格满足最小人群隐私阈值后呈现脱敏统计，仅呈现群体模式，不构成个体评价或因果推断。</p>
        </div>
        <div className="wbToolbarGroup">
          <WbSegmentedTabs
            options={windowOptions}
            value={String(windowDays)}
            onChange={(next) => setWindowDays(Number(next) as GroupInsightsWindow)}
            ariaLabel="群体洞察统计窗口"
            layoutId="admin01-group-window"
            compact
          />
          <button
            type="button"
            className="wbGhostBtn"
            disabled={status === "loading"}
            onClick={() => void loadInsights(windowDays)}
          >
            {status === "loading" ? "计算中…" : "刷新"}
          </button>
        </div>
      </div>

      {errorText ? (
        <div className="wbToast wbToast--error" role="alert">
          <span>{errorText}</span>
        </div>
      ) : null}

      {status === "loading" && !payload ? (
        <div className="emptyState">正在计算群体趋势汇总…</div>
      ) : payload?.availability === "suppressed" ? (
        <div className="wbSoftBand wbSuppressedNotice">
          <div className="wbPillGroup">
            <span className="wbPill wbPill--warn">隐私保护阈值未达标</span>
            <span className="wbPill wbPill--neutral">当前样本区间：{payload.participant_count_band}</span>
            <span className="wbPill wbPill--neutral wbTabular">
              最低门槛：{payload.thresholds.minimum_participants} 人
            </span>
          </div>
          <p style={{ margin: 0 }}>{payload.reason}</p>
          <p className="rdScopeFootnote">{payload.boundary_notice}</p>
        </div>
      ) : payload?.availability === "available" ? (
        <div className="wbGroupInsightsBody">
          <div className="wbKpiStrip wbKpiStrip--4">
            <WbKpiCard
              label="纳入统计参与者"
              value={payload.participant_count}
              meta={`授权范围：${payload.scope === "all_participants" ? "全部授权参与者" : "已分配参与者"}`}
              tone="teal"
            />
            <WbKpiCard
              label="可用日记样本"
              value={payload.usable_record_count}
              meta={`原始 ${payload.record_count} 条，排除 ${payload.excluded_record_count} 条`}
            />
            <WbKpiCard
              label="平均 / 中位情绪强度"
              value={fixedVal(payload.affect.average_intensity)}
              meta={`中位数 ${fixedVal(payload.affect.median_intensity)}（1–10 刻度）`}
              tone="warn"
            />
            <WbKpiCard
              label="情绪共现网络"
              value={`${payload.network.emotion_cooccurrence.node_count} 节点`}
              meta={`${payload.network.emotion_cooccurrence.edge_count} 条边，密度 ${fixedVal(payload.network.emotion_cooccurrence.density)}`}
            />
          </div>

          {payload.summary_text ? <p className="wbInsightSummary">{payload.summary_text}</p> : null}

          <div className="dashboardGrid overviewGrid">
            <article className="wbSoftBand">
              <div className="sectionTitleRow">
                <h3>高频情绪分布</h3>
                <span className="recordMeta wbTabular">
                  {payload.affect.emotions.length} 类（隐藏低频 {payload.affect.emotion_hidden.hidden_category_count} 类）
                </span>
              </div>
              {payload.affect.emotions.length > 0 ? (
                <div className="wbBarList">
                  {payload.affect.emotions.slice(0, 8).map((row) => (
                    <div className="wbBarRow" key={row.label}>
                      <div className="wbBarRowHead">
                        <strong>{row.label}</strong>
                        <span className="wbTabular">
                          {row.record_count} 次（{sharePercent(row.record_share)}），{row.participant_count} 人，均强{" "}
                          {fixedVal(row.average_intensity)}
                        </span>
                      </div>
                      <div className="wbBarTrack" aria-hidden="true">
                        <div className="wbBarFill" style={{ width: barWidth(row.record_count, maxEmotionCount) }} />
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="wbMutedNote">当前窗口内暂无满足阈值的情绪类别。</p>
              )}
            </article>

            <article className="wbSoftBand">
              <div className="sectionTitleRow">
                <h3>高频生活场景</h3>
                <span className="recordMeta wbTabular">
                  {payload.affect.scenes.length} 类（隐藏低频 {payload.affect.scene_hidden.hidden_category_count} 类）
                </span>
              </div>
              {payload.affect.scenes.length > 0 ? (
                <div className="wbBarList">
                  {payload.affect.scenes.slice(0, 8).map((row) => (
                    <div className="wbBarRow" key={row.label}>
                      <div className="wbBarRowHead">
                        <strong>{row.label}</strong>
                        <span className="wbTabular">
                          {row.record_count} 次（{sharePercent(row.record_share)}），{row.participant_count} 人，均强{" "}
                          {fixedVal(row.average_intensity)}
                        </span>
                      </div>
                      <div className="wbBarTrack" aria-hidden="true">
                        <div className="wbBarFill wbBarFill--sage" style={{ width: barWidth(row.record_count, maxSceneCount) }} />
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="wbMutedNote">当前窗口内暂无满足阈值的场景类别。</p>
              )}
            </article>
          </div>

          <div className="dashboardGrid overviewGrid">
            <article className="wbSoftBand">
              <div className="sectionTitleRow">
                <h3>场景 × 情绪关联（Top 5）</h3>
                <span className="recordMeta">提升度（Lift）仅作描述参考</span>
              </div>
              {payload.network.scene_emotion.links.length > 0 ? (
                <table className="rdExportTable">
                  <thead>
                    <tr>
                      <th>场景</th>
                      <th>情绪</th>
                      <th>记录</th>
                      <th>场景占比</th>
                      <th>Lift</th>
                    </tr>
                  </thead>
                  <tbody>
                    {payload.network.scene_emotion.links.slice(0, 5).map((link) => (
                      <tr key={`${link.scene}-${link.emotion}`}>
                        <td>{link.scene}</td>
                        <td>{link.emotion}</td>
                        <td className="wbTabular">{link.record_count}</td>
                        <td className="wbTabular">{sharePercent(link.share_in_scene)}</td>
                        <td className="wbTabular">{fixedVal(link.lift)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <p className="wbMutedNote">满足最小样本阈值的场景—情绪共现链接尚未达到展示门槛。</p>
              )}
            </article>

            <article className="wbSoftBand">
              <div className="sectionTitleRow">
                <h3>周度趋势与核心共现情绪</h3>
                <span className="recordMeta wbTabular">
                  已隐去低样本周 {payload.affect.weekly_trend.suppressed_week_count} 周
                </span>
              </div>
              {payload.network.emotion_cooccurrence.central_emotions.length > 0 ? (
                <div className="wbPillGroup" style={{ marginBottom: "10px" }}>
                  {payload.network.emotion_cooccurrence.central_emotions.slice(0, 5).map((node) => (
                    <span className="wbPill wbPill--teal" key={node.emotion}>
                      {node.emotion}（关联 {node.linked_emotion_count} 项）
                    </span>
                  ))}
                </div>
              ) : null}
              {payload.affect.weekly_trend.items.length > 0 ? (
                <table className="rdExportTable">
                  <thead>
                    <tr>
                      <th>起始周</th>
                      <th>人数</th>
                      <th>记录数</th>
                      <th>均强</th>
                    </tr>
                  </thead>
                  <tbody>
                    {payload.affect.weekly_trend.items.slice(-6).map((week) => (
                      <tr key={week.week_start}>
                        <td className="wbTabular">{week.week_start}</td>
                        <td className="wbTabular">{week.participant_count}</td>
                        <td className="wbTabular">{week.record_count}</td>
                        <td className="wbTabular">{fixedVal(week.average_intensity)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <p className="wbMutedNote">当前统计窗口内尚无达到周样本门槛的周度趋势点。</p>
              )}
            </article>
          </div>

          <p className="rdScopeFootnote">{payload.boundary_notice}</p>
        </div>
      ) : null}
    </section>
  );
}
