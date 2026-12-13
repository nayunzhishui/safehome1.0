// Author: Antigravity | Date: 2026-12-14 | Tool created by Antigravity
import { useCallback, useEffect, useRef, useState } from "react";
import { AppLink } from "../../router";
import {
  DomainApiError,
  formatResearchSyncError,
  GROUP_INSIGHTS_WINDOWS,
  researchAnalysisWorkbenchApi,
  type GroupInsightsPayload,
  type GroupInsightsWindow,
} from "../../services/domains/researchAnalysisWorkbenchApi";
import { WbKpiCard, WbSegmentedTabs, type WbSegmentedOption } from "./WorkbenchPrimitives";

type LoadStatus = "idle" | "loading" | "success" | "error";

interface StructuredError {
  status: number;
  code: string;
  message: string;
}

const WINDOW_LABELS: Record<GroupInsightsWindow, string> = {
  30: "近 30 天",
  90: "近 90 天",
  180: "近 180 天",
  365: "近一年",
};

function sharePercent(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) return "—";
  return `${Math.round(Number(value) * 100)}%`;
}

function barWidth(value: number | null | undefined, max: number): string {
  const ratio = Number(value || 0) / Math.max(max, 1e-9);
  return `${Math.max(5, Math.min(100, Math.round(ratio * 100)))}%`;
}

function fixedVal(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) return "—";
  return Number(value).toFixed(2);
}

function classifyInsightsError(error: unknown): StructuredError {
  if (error instanceof DomainApiError) {
    if (error.status === 401) {
      return {
        status: 401,
        code: error.code,
        message: "当前登录会话已过期或尚未认证，请重新登录后查看群体趋势洞察。",
      };
    }
    if (error.status === 403) {
      return {
        status: 403,
        code: error.code,
        message: error.message || "当前账号暂无查看群体趋势洞察的权限。",
      };
    }
    return {
      status: error.status,
      code: error.code,
      message: formatResearchSyncError(error, "群体趋势洞察暂时无法读取，请稍后重试。"),
    };
  }
  return {
    status: 0,
    code: "unknown_error",
    message: formatResearchSyncError(error, "群体趋势洞察暂时无法读取，请稍后重试。"),
  };
}

export function ResearchGroupInsightsPanel({
  refreshSignal = 0,
  layoutIdPrefix = "admin01-group-window",
}: {
  refreshSignal?: number;
  layoutIdPrefix?: string;
}) {
  const [windowDays, setWindowDays] = useState<GroupInsightsWindow>(90);
  const [payload, setPayload] = useState<GroupInsightsPayload | null>(null);
  const [status, setStatus] = useState<LoadStatus>("idle");
  const [errorState, setErrorState] = useState<StructuredError | null>(null);

  const reqSeqRef = useRef(0);
  const abortControllerRef = useRef<AbortController | null>(null);

  const loadInsights = useCallback(async (days: GroupInsightsWindow) => {
    const seq = ++reqSeqRef.current;
    abortControllerRef.current?.abort();
    const controller = new AbortController();
    abortControllerRef.current = controller;

    setStatus("loading");
    setErrorState(null);
    // Clear stale window payload immediately so previous window data is never misattributed.
    setPayload((current) => (current && current.window_days === days ? current : null));

    try {
      const next = await researchAnalysisWorkbenchApi.getGroupInsights(days, {
        signal: controller.signal,
      });
      if (seq !== reqSeqRef.current) return;
      setPayload(next);
      setStatus("success");
    } catch (error) {
      if (error instanceof DomainApiError && error.code === "aborted") return;
      if (seq !== reqSeqRef.current) return;
      // Never retain stale data from an older window or stale refresh after a failed request.
      setPayload(null);
      setStatus("error");
      setErrorState(classifyInsightsError(error));
    }
  }, []);

  useEffect(() => {
    void loadInsights(windowDays);
    return () => {
      abortControllerRef.current?.abort();
    };
  }, [windowDays, refreshSignal, loadInsights]);

  const windowOptions: WbSegmentedOption<string>[] = GROUP_INSIGHTS_WINDOWS.map((days) => ({
    value: String(days),
    label: WINDOW_LABELS[days],
  }));

  const available = payload?.availability === "available" ? payload : null;

  const maxEmotionCount = available
    ? Math.max(1, ...available.affect.emotions.map((item) => item.record_count))
    : 1;
  const maxSceneCount = available
    ? Math.max(1, ...available.affect.scenes.map((item) => item.record_count))
    : 1;
  const maxIntensityBandCount = available
    ? Math.max(1, ...available.affect.intensity_bands.map((item) => item.record_count))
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
            layoutId={layoutIdPrefix}
            compact
          />
          <button
            type="button"
            className="wbGhostBtn"
            disabled={status === "loading"}
            onClick={() => void loadInsights(windowDays)}
          >
            {status === "loading" ? "计算中..." : "刷新"}
          </button>
        </div>
      </div>

      {errorState ? (
        <div className="wbToast wbToast--error" role="alert">
          <div className="wbDetailBlock">
            <strong>
              {errorState.status === 401
                ? "登录会话已失效"
                : errorState.status === 403
                  ? "群体洞察权限边界提示"
                  : `群体趋势洞察加载失败（${WINDOW_LABELS[windowDays]}）`}
            </strong>
            <p className="wbMutedNote">{errorState.message}</p>
            <div className="wbPillGroup">
              {errorState.status === 401 ? (
                <AppLink className="primaryButton" to="/login">
                  前往重新登录
                </AppLink>
              ) : (
                <button
                  type="button"
                  className="secondaryButton"
                  onClick={() => void loadInsights(windowDays)}
                >
                  重试读取（{WINDOW_LABELS[windowDays]}）
                </button>
              )}
            </div>
          </div>
        </div>
      ) : null}

      {status === "loading" && !payload ? (
        <div className="emptyState" role="status">
          正在计算 {WINDOW_LABELS[windowDays]} 群体趋势汇总...
        </div>
      ) : payload?.availability === "suppressed" ? (
        <div className="wbSoftBand wbSuppressedNotice">
          <div className="wbPillGroup">
            <span className="wbPill wbPill--warn">隐私保护阈值未达标</span>
            <span className="wbPill wbPill--neutral">统计窗口：{WINDOW_LABELS[windowDays]}</span>
            <span className="wbPill wbPill--neutral">当前样本区间：{payload.participant_count_band}</span>
            <span className="wbPill wbPill--neutral wbTabular">
              最低门槛：{payload.thresholds.minimum_participants} 人
            </span>
          </div>
          <p style={{ margin: 0 }}>{payload.reason}</p>
          <p className="rdScopeFootnote">{payload.boundary_notice}</p>
        </div>
      ) : available ? (
        <div className="wbGroupInsightsBody">
          <div className="wbKpiStrip wbKpiStrip--4">
            <WbKpiCard
              label="纳入统计参与者"
              value={available.participant_count}
              meta={`授权范围：${available.scope === "all_participants" ? "全部授权参与者" : "已分配参与者"}`}
              tone="teal"
            />
            <WbKpiCard
              label="可用日记样本"
              value={available.usable_record_count}
              meta={`原始 ${available.record_count} 条，排除 ${available.excluded_record_count} 条`}
            />
            <WbKpiCard
              label="平均 / 中位情绪强度"
              value={fixedVal(available.affect.average_intensity)}
              meta={`中位数 ${fixedVal(available.affect.median_intensity)}（0–10 刻度）`}
              tone="warn"
            />
            <WbKpiCard
              label="情绪共现网络"
              value={`${available.network.emotion_cooccurrence.node_count} 节点`}
              meta={`${available.network.emotion_cooccurrence.edge_count} 条边，持续率 ${sharePercent(available.network.emotion_cooccurrence.persistence?.persistence_rate)}`}
            />
          </div>

          {available.summary_text ? <p className="wbInsightSummary">{available.summary_text}</p> : null}

          <div className="dashboardGrid overviewGrid">
            <article className="wbSoftBand">
              <div className="sectionTitleRow">
                <h3>高频情绪分布</h3>
                <span className="recordMeta wbTabular">
                  {available.affect.emotions.length} 类（隐藏低频 {available.affect.emotion_hidden.hidden_category_count} 类）
                </span>
              </div>
              {available.affect.emotions.length > 0 ? (
                <div className="wbBarList">
                  {available.affect.emotions.slice(0, 8).map((row) => (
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
                  {available.affect.scenes.length} 类（隐藏低频 {available.affect.scene_hidden.hidden_category_count} 类）
                </span>
              </div>
              {available.affect.scenes.length > 0 ? (
                <div className="wbBarList">
                  {available.affect.scenes.slice(0, 8).map((row) => (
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
                <h3>情绪强度分布（0–10 刻度）</h3>
                <span className="recordMeta wbTabular">
                  均强 {fixedVal(available.affect.average_intensity)} / 中位 {fixedVal(available.affect.median_intensity)}
                </span>
              </div>
              {available.affect.intensity_bands.length > 0 ? (
                <div className="wbBarList">
                  {available.affect.intensity_bands.map((band) => (
                    <div className="wbBarRow" key={band.key}>
                      <div className="wbBarRowHead">
                        <strong>{band.label}</strong>
                        <span className="wbTabular">
                          {band.record_count} 条（{sharePercent(band.record_share)}）
                        </span>
                      </div>
                      <div className="wbBarTrack" aria-hidden="true">
                        <div
                          className="wbBarFill"
                          style={{ width: barWidth(band.record_count, maxIntensityBandCount) }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="wbMutedNote">当前窗口内暂无可用的情绪强度分层记录。</p>
              )}
            </article>

            <article className="wbSoftBand">
              <div className="sectionTitleRow">
                <h3>亲子情绪配对观察</h3>
                <span className="recordMeta wbTabular">
                  配对记录 {available.affect.parent_child.paired_record_count} 条（隐去低频 {available.affect.parent_child.hidden_pair_count} 组）
                </span>
              </div>
              {available.affect.parent_child.pairs.length > 0 ? (
                <table className="rdExportTable">
                  <thead>
                    <tr>
                      <th>家长情绪</th>
                      <th>孩子情绪</th>
                      <th>次数 / 人数</th>
                      <th>同组占比</th>
                      <th>均强（家 / 子）</th>
                    </tr>
                  </thead>
                  <tbody>
                    {available.affect.parent_child.pairs.slice(0, 6).map((pair) => (
                      <tr key={`${pair.parent_emotion}-${pair.child_emotion}`}>
                        <td>{pair.parent_emotion}</td>
                        <td>{pair.child_emotion}</td>
                        <td className="wbTabular">
                          {pair.record_count} / {pair.participant_count}
                        </td>
                        <td className="wbTabular">{sharePercent(pair.share_of_parent_emotion)}</td>
                        <td className="wbTabular">
                          {fixedVal(pair.average_parent_intensity)} / {fixedVal(pair.average_child_intensity)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <p className="wbMutedNote">当前窗口内达到隐私门槛的亲子情绪配对记录尚不足。</p>
              )}
              <p className="rdScopeFootnote" style={{ marginTop: "8px" }}>
                亲子配对仅反映同一记录中的群体共现频次，不构成亲子因果推断。
              </p>
            </article>
          </div>

          <div className="dashboardGrid overviewGrid">
            <article className="wbSoftBand">
              <div className="sectionTitleRow">
                <h3>场景 × 情绪关联（Top 5）</h3>
                <span className="recordMeta">提升度（Lift）仅作描述参考</span>
              </div>
              {available.network.scene_emotion.links.length > 0 ? (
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
                    {available.network.scene_emotion.links.slice(0, 5).map((link) => (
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
                <p className="wbMutedNote">满足最小样本阈值的场景与情绪共现链接尚未达到展示门槛。</p>
              )}
            </article>

            <article className="wbSoftBand">
              <div className="sectionTitleRow">
                <h3>周度趋势、核心情绪与持续性</h3>
                <span className="recordMeta wbTabular">
                  已隐去低样本周 {available.affect.weekly_trend.suppressed_week_count} 周
                </span>
              </div>
              <div className="wbPillGroup" style={{ marginBottom: "10px" }}>
                <span className="wbPill wbPill--neutral wbTabular">
                  网络密度 {fixedVal(available.network.emotion_cooccurrence.density)}
                </span>
                <span className="wbPill wbPill--neutral wbTabular">
                  跨周持续连边 {available.network.emotion_cooccurrence.persistence.persistent_link_count} /{" "}
                  {available.network.emotion_cooccurrence.persistence.link_count}（
                  {sharePercent(available.network.emotion_cooccurrence.persistence.persistence_rate)}）
                </span>
                {available.network.emotion_cooccurrence.central_emotions.slice(0, 4).map((node) => (
                  <span className="wbPill wbPill--teal" key={node.emotion}>
                    {node.emotion}（关联 {node.linked_emotion_count} 项）
                  </span>
                ))}
              </div>
              {available.network.emotion_cooccurrence.strongest_links.length > 0 ? (
                <p className="rdScopeFootnote" style={{ marginBottom: "8px" }}>
                  高频共现情绪对：
                  {available.network.emotion_cooccurrence.strongest_links
                    .slice(0, 3)
                    .map((edge) => `${edge.emotion_a} 与 ${edge.emotion_b}（${edge.participant_count} 人）`)
                    .join("；")}
                </p>
              ) : null}
              {available.affect.weekly_trend.items.length > 0 ? (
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
                    {available.affect.weekly_trend.items.slice(-6).map((week) => (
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

          <p className="rdScopeFootnote">{available.boundary_notice}</p>
        </div>
      ) : null}
    </section>
  );
}
