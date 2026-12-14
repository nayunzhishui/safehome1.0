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
  type WorkshopRetentionPayload,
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

const WORKSHOP_CHINESE_TITLES: Record<string, string> = {
  pie: "自我价值饼图",
  referee: "内在裁判调音台",
  experiment: "微瑕实验对照尺",
  up: "先降温，再对自己说",
  phrases: "气话换法翻卡",
  rule: "规则松动与三层拆解",
  bedtime: "睡前 90 秒合上今天",
  compare: "刷群 60 秒降温断比较",
  handoff: "低风险放手分工小约定",
  repair: "失控后 3 步去羞耻修复",
};

function resolveWorkshopTitle(workshopKey: string): string {
  return WORKSHOP_CHINESE_TITLES[workshopKey] || "专项工坊";
}

function formatRetentionPercent(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) return "—";
  return `${(Number(value) * 100).toFixed(1)}%`;
}

function classifyRetentionError(error: unknown): StructuredError {
  if (error instanceof DomainApiError) {
    if (error.status === 401) {
      return {
        status: 401,
        code: error.code,
        message: "当前登录会话已过期或尚未认证，请重新登录后查看工坊三阶留存聚合观测。",
      };
    }
    if (error.status === 403) {
      return {
        status: 403,
        code: error.code,
        message:
          error.message || "当前账号暂无查看工坊留存聚合统计的权限（仅限正式研究员与管理员账号）。",
      };
    }
    if (error.status === 404) {
      return {
        status: 404,
        code: error.code,
        message: "当前部署通道未开放工坊留存聚合接口（该聚合观测仅限内部科研与管理环境访问）。",
      };
    }
    return {
      status: error.status,
      code: error.code,
      message: formatResearchSyncError(error, "工坊留存聚合观测暂时无法读取，请稍后重试。"),
    };
  }
  return {
    status: 0,
    code: "unknown_error",
    message: formatResearchSyncError(error, "工坊留存聚合观测暂时无法读取，请稍后重试。"),
  };
}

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

  const [retentionPayload, setRetentionPayload] = useState<WorkshopRetentionPayload | null>(null);
  const [retentionStatus, setRetentionStatus] = useState<LoadStatus>("idle");
  const [retentionError, setRetentionError] = useState<StructuredError | null>(null);

  const reqSeqRef = useRef(0);
  const abortControllerRef = useRef<AbortController | null>(null);
  const retentionSeqRef = useRef(0);
  const retentionAbortRef = useRef<AbortController | null>(null);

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

  const loadWorkshopRetention = useCallback(async () => {
    const seq = ++retentionSeqRef.current;
    retentionAbortRef.current?.abort();
    const controller = new AbortController();
    retentionAbortRef.current = controller;

    setRetentionStatus("loading");
    setRetentionError(null);

    try {
      const next = await researchAnalysisWorkbenchApi.getWorkshopRetention({
        signal: controller.signal,
      });
      if (seq !== retentionSeqRef.current) return;
      setRetentionPayload(next);
      setRetentionStatus("success");
    } catch (error) {
      if (error instanceof DomainApiError && error.code === "aborted") return;
      if (seq !== retentionSeqRef.current) return;
      setRetentionPayload(null);
      setRetentionStatus("error");
      setRetentionError(classifyRetentionError(error));
    }
  }, []);

  useEffect(() => {
    void loadInsights(windowDays);
    return () => {
      abortControllerRef.current?.abort();
    };
  }, [windowDays, refreshSignal, loadInsights]);

  useEffect(() => {
    void loadWorkshopRetention();
    return () => {
      retentionAbortRef.current?.abort();
    };
  }, [refreshSignal, loadWorkshopRetention]);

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

  const retentionMinN = retentionPayload?.privacy_min_n ?? 5;
  const retentionD7 = retentionPayload?.d7_return_within_7d ?? null;
  const retentionFunnel = retentionPayload?.workshop_funnel ?? [];
  const retentionSnapshots = retentionPayload?.mastery_snapshot_summary?.by_workshop ?? [];
  const allRetentionSuppressed = Boolean(
    retentionPayload &&
      retentionD7?.suppressed &&
      retentionFunnel.every((row) => row.suppressed),
  );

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

      {/* De-Identified Workshop 3-Tier Retention & Stickiness Observation Card (Internal Researcher/Admin Only) */}
      <div
        className="wbRetentionSection"
        id="overview-workshop-retention"
        aria-label="工坊三阶留存与松动粘性观测"
      >
        <div className="wbRetentionHeader">
          <div>
            <h3>工坊三阶留存与粘性聚合（去标识）</h3>
            <p className="wbMutedNote">
              基于固定口径的工坊完成事件统计 7 日回访与三阶推进转化，独立附带累计掌握快照对照。
            </p>
          </div>
          <div className="wbToolbarGroup">
            <span className="wbPill wbPill--teal wbTabular">
              去标识聚合｜小样本阈值 n &lt; {retentionMinN} 自动抑制｜仅计显式研究授权样本
            </span>
            <button
              type="button"
              className="wbGhostBtn"
              disabled={retentionStatus === "loading"}
              onClick={() => void loadWorkshopRetention()}
            >
              {retentionStatus === "loading" ? "汇总中..." : "刷新工坊留存"}
            </button>
          </div>
        </div>

        {retentionError ? (
          <div className="wbToast wbToast--error" role="alert">
            <div className="wbDetailBlock">
              <strong>
                {retentionError.status === 401
                  ? "登录会话已失效"
                  : retentionError.status === 403
                    ? "工坊留存观测权限边界提示"
                    : retentionError.status === 404
                      ? "当前环境未开放工坊留存聚合接口"
                      : "工坊留存聚合观测加载失败"}
              </strong>
              <p className="wbMutedNote">{retentionError.message}</p>
              <div className="wbPillGroup">
                {retentionError.status === 401 ? (
                  <AppLink className="primaryButton" to="/login">
                    前往重新登录
                  </AppLink>
                ) : retentionError.status !== 404 ? (
                  <button
                    type="button"
                    className="secondaryButton"
                    onClick={() => void loadWorkshopRetention()}
                  >
                    重试读取工坊留存
                  </button>
                ) : null}
              </div>
            </div>
          </div>
        ) : retentionStatus === "loading" && !retentionPayload ? (
          <div className="emptyState" role="status">
            正在汇总去标识工坊三阶留存与粘性指标...
          </div>
        ) : retentionPayload && retentionD7 ? (
          <div className="wbRetentionBody">
            {allRetentionSuppressed ? (
              <div className="wbSoftBand wbRetentionSuppressedNote" role="status">
                <div className="wbPillGroup">
                  <span className="wbPill wbPill--warn">全部单元格暂低于隐私阈值</span>
                  <span className="wbPill wbPill--neutral wbTabular">
                    最小披露门槛：n ≥ {retentionMinN}
                  </span>
                </div>
                <p style={{ margin: 0 }}>
                  当前授权研究样本中尚无达到最小隐私阈值（n ≥ {retentionMinN}）的工坊事件单元格，为防个体可识别已自动抑制明细；系统不会展示任何个人记录。
                </p>
              </div>
            ) : null}

            {/* D7 Return KPI Card */}
            <article className="wbSoftBand wbRetentionD7Card" aria-label="7日回访率观测">
              <div className="wbRetentionD7Main">
                <span className="wbRetentionKicker">7 日回访率（完整观察窗）</span>
                {retentionD7.suppressed ? (
                  <div className="wbRetentionD7ValueRow">
                    <span className="wbPill wbPill--warn wbTabular">
                      小样本已抑制（n &lt; {retentionMinN}）
                    </span>
                  </div>
                ) : (
                  <div className="wbRetentionD7ValueRow wbTabular">
                    <strong className="wbRetentionD7Rate">
                      {formatRetentionPercent(retentionD7.rate)}
                    </strong>
                    <span className="wbRetentionD7Ratio">
                      {retentionD7.numerator} / {retentionD7.denominator} 人
                    </span>
                  </div>
                )}
              </div>
              <p className="rdScopeFootnote">{retentionD7.definition}</p>
            </article>

            {/* 10-Workshop Funnel Table */}
            <article className="wbSoftBand wbRetentionTableCard">
              <div className="sectionTitleRow">
                <h4>十间工坊三阶推进漏斗（按首次有效完成去重）</h4>
                <span className="recordMeta wbTabular">
                  不足 {retentionMinN} 人或相邻差值低于阈值时自动整行抑制
                </span>
              </div>
              <div className="wbRetentionTableScroll">
                <table className="rdExportTable wbRetentionTable">
                  <thead>
                    <tr>
                      <th>工坊名称</th>
                      <th>入门人数</th>
                      <th>深化人数</th>
                      <th>沉淀人数</th>
                      <th>入门→深化转化</th>
                      <th>深化→沉淀转化</th>
                    </tr>
                  </thead>
                  <tbody>
                    {retentionFunnel.map((row) => (
                      <tr key={row.workshop_key}>
                        <td>{resolveWorkshopTitle(row.workshop_key)}</td>
                        {row.suppressed ? (
                          <>
                            <td className="wbTabular">
                              <span className="wbSuppressedCell">&lt;{retentionMinN} 已抑制</span>
                            </td>
                            <td className="wbTabular">
                              <span className="wbSuppressedCell">&lt;{retentionMinN} 已抑制</span>
                            </td>
                            <td className="wbTabular">
                              <span className="wbSuppressedCell">&lt;{retentionMinN} 已抑制</span>
                            </td>
                            <td className="wbTabular">
                              <span className="wbSuppressedCell">&lt;{retentionMinN} 已抑制</span>
                            </td>
                            <td className="wbTabular">
                              <span className="wbSuppressedCell">&lt;{retentionMinN} 已抑制</span>
                            </td>
                          </>
                        ) : (
                          <>
                            <td className="wbTabular">{row.l1_users}</td>
                            <td className="wbTabular">{row.l2_users}</td>
                            <td className="wbTabular">{row.l3_users}</td>
                            <td className="wbTabular">{formatRetentionPercent(row.l1_to_l2_rate)}</td>
                            <td className="wbTabular">{formatRetentionPercent(row.l2_to_l3_rate)}</td>
                          </>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </article>

            {/* Visually Separated Mastery Snapshot Summary */}
            <article className="wbRetentionSnapshotStrip" aria-label="工坊累计掌握快照独立口径">
              <div className="sectionTitleRow">
                <div>
                  <h4>工坊累计掌握快照（独立口径）</h4>
                  <p className="rdScopeFootnote">
                    {retentionPayload.mastery_snapshot_summary.definition ||
                      "独立累计快照，不用于计算留存或转化。"}
                  </p>
                </div>
                <span className="wbPill wbPill--neutral">不用于计算留存或转化</span>
              </div>
              <div className="wbRetentionTableScroll">
                <table className="rdExportTable wbRetentionTable">
                  <thead>
                    <tr>
                      <th>工坊名称</th>
                      <th>入门累计人数</th>
                      <th>深化累计人数</th>
                      <th>沉淀累计人数</th>
                    </tr>
                  </thead>
                  <tbody>
                    {retentionSnapshots.map((row) => (
                      <tr key={`snap-${row.workshop_key}`}>
                        <td>{resolveWorkshopTitle(row.workshop_key)}</td>
                        {(["l1", "l2", "l3"] as const).map((tierKey) => {
                          const cell = row[tierKey];
                          return (
                            <td key={tierKey} className="wbTabular">
                              {cell.suppressed || cell.users === null ? (
                                <span className="wbSuppressedCell">&lt;{retentionMinN} 已抑制</span>
                              ) : (
                                `${cell.users} 人`
                              )}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </article>
          </div>
        ) : null}
      </div>
    </section>
  );
}
