import { PageHeader, SectionNavigation } from "../components/WebUi";
import { useCallback, useEffect, useMemo, useState } from "react";

import type {
  OfflineAdjudicationQueueItem,
  OfflineAgreementSummary,
  OfflineAnnotationGovernance,
  OfflineBenchmarkConfig,
  OfflineBenchmarkRun,
  OfflineBlindCase,
  OfflineDatasetCard,
  OfflineEmotionLabel,
  OfflineModelMonitoringStatus,
  OfflineModelReleaseGateStatus,
  OfflineModelReviewQueueItem,
  OfflineModelShadowRun,
  OfflineModelVersion,
  OfflineSplitReport,
} from "../../../../shared/types/api";
import { getStoredAuthUser } from "../services/authState";
import { formatSafeHomeError, safeHomeApi } from "../services/safehomeApi";

const LABELS: OfflineEmotionLabel[] = [
  "anxiety",
  "fear",
  "anger",
  "irritation",
  "sadness",
  "helplessness",
  "guilt",
  "shame",
  "calm",
  "positive",
  "unknown",
  "unmapped",
];

const EMOTION_LABEL_ZH: Record<OfflineEmotionLabel, string> = {
  anxiety: "焦虑",
  fear: "恐惧",
  anger: "愤怒",
  irritation: "烦躁",
  sadness: "悲伤",
  helplessness: "无助",
  guilt: "愧疚",
  shame: "羞耻",
  calm: "平静",
  positive: "积极",
  unknown: "难以判断",
  unmapped: "其他情绪",
};

const POLARITY_ZH: Record<string, string> = {
  affirmed: "肯定表达",
  negated: "否定表达",
  uncertain: "语气不确定",
};

function labelZh(label: string) {
  return EMOTION_LABEL_ZH[label as OfflineEmotionLabel] || label;
}

export function OfflineBenchmarkWorkbench() {
  const actor = getStoredAuthUser();
  const isAdmin = actor?.role === "admin";
  const canReview = ["supervisor", "admin"].includes(actor?.role || "");
  const [config, setConfig] = useState<OfflineBenchmarkConfig | null>(null);
  const [cards, setCards] = useState<OfflineDatasetCard[]>([]);
  const [runs, setRuns] = useState<OfflineBenchmarkRun[]>([]);
  const [cases, setCases] = useState<OfflineBlindCase[]>([]);
  const [agreement, setAgreement] = useState<OfflineAgreementSummary | null>(null);
  const [governance, setGovernance] = useState<OfflineAnnotationGovernance | null>(null);
  const [adjudicationQueue, setAdjudicationQueue] = useState<OfflineAdjudicationQueueItem[]>([]);
  const [splitReport, setSplitReport] = useState<OfflineSplitReport | null>(null);
  const [modelVersions, setModelVersions] = useState<OfflineModelVersion[]>([]);
  const [shadowRuns, setShadowRuns] = useState<OfflineModelShadowRun[]>([]);
  const [shadowQueue, setShadowQueue] = useState<OfflineModelReviewQueueItem[]>([]);
  const [codeCommit, setCodeCommit] = useState("");
  const [monitoring, setMonitoring] = useState<OfflineModelMonitoringStatus | null>(null);
  const [releaseGate, setReleaseGate] = useState<OfflineModelReleaseGateStatus | null>(null);
  const [selectedCase, setSelectedCase] = useState<OfflineBlindCase | null>(null);
  const [labels, setLabels] = useState<OfflineEmotionLabel[]>(["unknown"]);
  const [intensity, setIntensity] = useState<0 | 1 | 2 | 3 | 4>(0);
  const [polarity, setPolarity] = useState<"affirmed" | "negated" | "uncertain">("uncertain");
  const [needsHuman, setNeedsHuman] = useState(false);
  const [rationale, setRationale] = useState("");
  const [adjudicationLabel, setAdjudicationLabel] = useState<OfflineEmotionLabel>("unknown");
  const [adjudicationRationale, setAdjudicationRationale] = useState("");
  const [status, setStatus] = useState("正在读取离线基准工作台...");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const [
      nextConfig,
      cardList,
      runList,
      blindCases,
      nextGovernance,
      versionList,
      shadowRunList,
      shadowQueueList,
      monitorStatus,
      releaseGateStatus,
    ] = await Promise.all([
      safeHomeApi.getOfflineBenchmarkConfig(),
      safeHomeApi.listOfflineDatasetCards(),
      safeHomeApi.listOfflineBenchmarkRuns(),
      safeHomeApi.listOfflineBlindCases(),
      safeHomeApi.getOfflineAnnotationGovernance(),
      safeHomeApi.listOfflineModelVersions(),
      safeHomeApi.listOfflineModelShadowRuns(),
      safeHomeApi.listOfflineModelReviewQueue(),
      safeHomeApi.getOfflineModelMonitoring(),
      safeHomeApi.getOfflineModelReleaseGate(),
    ]);
    setGovernance(nextGovernance);
    setConfig(nextConfig);
    setCards(cardList.items);
    setRuns(runList.items);
    setCases(blindCases.items);
    setModelVersions(versionList.items);
    setShadowRuns(shadowRunList.items);
    setShadowQueue(shadowQueueList.items);
    setMonitoring(monitorStatus);
    setReleaseGate(releaseGateStatus);
    setSelectedCase((current) => current || blindCases.items[0] || null);
    if (canReview) {
      const [nextAgreement, nextQueue, nextSplit] = await Promise.all([
        safeHomeApi.getOfflineAgreement(),
        safeHomeApi.listOfflineAdjudicationQueue(),
        safeHomeApi.getOfflineSplitReport(),
      ]);
      setAgreement(nextAgreement);
      setAdjudicationQueue(nextQueue.items);
      setSplitReport(nextSplit);
    }
    setStatus("离线基准与双人盲标数据已同步。");
  }, [canReview]);

  useEffect(() => {
    load().catch((error) => setStatus(formatSafeHomeError(error, "离线基准读取失败，请核对权限。")));
  }, [load]);

  async function runAction(labelText: string, action: () => Promise<void>) {
    setBusy(true);
    setStatus(`正在执行：${labelText}...`);
    try {
      await action();
      setStatus(`${labelText}已完成。`);
    } catch (error) {
      setStatus(formatSafeHomeError(error, `${labelText}失败，请稍后重试。`));
    } finally {
      setBusy(false);
    }
  }

  const blockedCards = useMemo(() => cards.filter((card) => card.ingest_status.startsWith("blocked_")), [cards]);
  const latest = runs[0];

  function toggleLabel(item: OfflineEmotionLabel) {
    setLabels((current) =>
      current.includes(item)
        ? current.filter((label) => label !== item)
        : current.length < 3
          ? [...current.filter((label) => label !== "unknown"), item]
          : current,
    );
  }

  return (
    <section className="dashboardShell benchmarkWorkbench researchNotebook" aria-label="离线算法基准与双人盲标">
      <PageHeader className="dashboardHeader">
        <div>
          <h1>离线算法基准与双人盲标</h1>
          <p className="summary">
            在脱敏合成样本上管理情感模型版本影子验证、公开数据集许可核查、规则算法评测及双人独立盲标与分歧裁决。
          </p>
        </div>
        <div className="dashboardActions">
          <a className="secondaryButton" href="/dashboard">
            返回总览
          </a>
          <span className="gateBadge gateBlocked">仅离线验证，不影响用户端</span>
        </div>
      </PageHeader>
      <SectionNavigation
        items={[
          { id: "web-offlinebenchmarkworkbench-1", label: "模型影子运行" },
          { id: "web-offlinebenchmarkworkbench-2", label: "数据集与算法评测" },
          { id: "web-offlinebenchmarkworkbench-3", label: "双人盲标与裁决" },
        ]}
      />
      <div className="status" role="status" aria-live="polite">
        {status}
      </div>

      <div className="metricGrid" aria-label="离线基准概况">
        <article className="metricCard">
          <span>合成测试样例</span>
          <strong>{config?.synthetic_case_count || 0}</strong>
        </article>
        <article className="metricCard">
          <span>登记模型版本</span>
          <strong>{modelVersions.length}</strong>
        </article>
        <article className="metricCard">
          <span>待复核弃答样例</span>
          <strong>{shadowQueue.length}</strong>
        </article>
        <article className="metricCard">
          <span>外部数据集登记</span>
          <strong>{cards.length}</strong>
        </article>
      </div>

      <section className="panel shadowRegistryPanel" aria-label="模型注册与影子执行" id="web-offlinebenchmarkworkbench-1" tabIndex={-1}>
        <div className="panelHeading">
          <div>
            <h2>情感模型版本与影子验证</h2>
            <p className="rdScopeFootnote">登记代码提交版本并运行只读影子分析、历史回放与漂移演练，验证模型覆盖率与稳定性。</p>
          </div>
          <span className="gateBadge gateBlocked">{governance?.active_data_class || "合成样本"}</span>
        </div>
        {isAdmin ? (
          <div className="shadowRegistryActions">
            <label htmlFor="model-code-commit">40 位代码提交哈希</label>
            <input
              id="model-code-commit"
              value={codeCommit}
              maxLength={40}
              onChange={(event) => setCodeCommit(event.target.value.trim().toLowerCase())}
              placeholder="输入构建记录提供的 40 位十六进制提交号"
            />
            <button
              className="secondaryButton"
              type="button"
              disabled={busy || !/^[0-9a-f]{40}$/.test(codeCommit)}
              onClick={() =>
                void runAction("登记模型版本", async () => {
                  await safeHomeApi.registerOfflineModelVersion(codeCommit);
                  setCodeCommit("");
                  await load();
                })
              }
            >
              登记模型版本
            </button>
          </div>
        ) : null}
        {modelVersions.length ? (
          <div className="shadowVersionGrid">
            {modelVersions.map((version) => (
              <article key={version.id}>
                <span className="gateBadge gatePassed">{version.status}</span>
                <h3>{version.model_version}</h3>
                <p>
                  候选方案 {version.candidate_id}（特征版本 {version.feature_version}）
                </p>
                <small>
                  数据校验 {version.dataset_hash.slice(0, 10)} / 代码 {version.code_commit.slice(0, 8)}
                </small>
                <button
                  className="primaryButton"
                  disabled={busy}
                  type="button"
                  onClick={() =>
                    void runAction("运行只读影子分析", async () => {
                      await safeHomeApi.runOfflineModelShadow(version.id);
                      await load();
                    })
                  }
                >
                  运行影子分析
                </button>
              </article>
            ))}
          </div>
        ) : (
          <p className="emptyState">尚未登记模型版本。管理员输入提交号登记后即可启动影子验证。</p>
        )}
        {shadowRuns.length ? (
          <div className="shadowRunList">
            {shadowRuns.slice(0, 5).map((run) => (
              <article key={run.id}>
                <div>
                  <strong>{run.model_version}</strong>
                  <span>{run.status}</span>
                </div>
                <dl>
                  <div>
                    <dt>样本量</dt>
                    <dd>{run.sample_count}</dd>
                  </div>
                  <div>
                    <dt>覆盖率</dt>
                    <dd>{Math.round(run.coverage_rate * 100)}%</dd>
                  </div>
                  <div>
                    <dt>未归类</dt>
                    <dd>{run.unknown_count}</dd>
                  </div>
                  <div>
                    <dt>待复核</dt>
                    <dd>{run.review_queue_count}</dd>
                  </div>
                </dl>
                <p>{run.limitations.join("；")}</p>
                <button
                  className="secondaryButton"
                  disabled={busy}
                  type="button"
                  onClick={() =>
                    void runAction("回放历史运行", async () => {
                      await safeHomeApi.replayOfflineModelShadow(run.id, run.model_version_id);
                      await load();
                    })
                  }
                >
                  复现回放
                </button>
              </article>
            ))}
          </div>
        ) : null}
        {monitoring ? (
          <div className="monitoringStrip">
            <div>
              <span>运行模式</span>
              <strong>{monitoring.runtime_control.mode}</strong>
            </div>
            <div>
              <span>策略版本</span>
              <strong>{monitoring.runtime_control.version}</strong>
            </div>
            <div>
              <span>最近监测</span>
              <strong>{monitoring.recent_runs[0]?.gate_status || "尚未演练"}</strong>
            </div>
            <div>
              <span>真实用户数据</span>
              <strong>未接入</strong>
            </div>
          </div>
        ) : null}
        {canReview && modelVersions[0] ? (
          <div className="benchmarkRunActions">
            <button
              className="secondaryButton"
              disabled={busy}
              type="button"
              onClick={() =>
                void runAction("运行基线监测", async () => {
                  await safeHomeApi.runOfflineModelMonitorDrill("baseline", modelVersions[0].id);
                  await load();
                })
              }
            >
              基线监测
            </button>
            <button
              className="secondaryButton"
              disabled={busy}
              type="button"
              onClick={() =>
                void runAction("合成漂移演练", async () => {
                  await safeHomeApi.runOfflineModelMonitorDrill("abstention_spike", modelVersions[0].id);
                  await load();
                })
              }
            >
              漂移演练
            </button>
            {isAdmin ? (
              <button
                className="secondaryButton"
                disabled={busy}
                type="button"
                onClick={() =>
                  void runAction("切换为只读降级", async () => {
                    await safeHomeApi.applyOfflineModelRuntimeAction("readonly_degrade", { reason: "研究者工作台人工降级演练" });
                    await load();
                  })
                }
              >
                只读降级
              </button>
            ) : null}
          </div>
        ) : null}

        <section className="releaseGateSummary" aria-label="模型上线准备检查">
          <div>
            <h3>
              上线准备检查（
              {releaseGate?.latest?.status === "ready_for_separate_release_decision" ? "证据已齐备，待独立决策" : "尚有待完成前置项"}）
            </h3>
            <p className="muted">待解决阻断项：{releaseGate?.latest?.blockers.length ?? "尚未生成证据包"}</p>
          </div>
          {canReview ? (
            <button
              className="secondaryButton"
              disabled={busy}
              type="button"
              onClick={() =>
                void runAction("生成门禁证据包", async () => {
                  await safeHomeApi.buildOfflineModelReleaseGate();
                  await load();
                })
              }
            >
              生成检查证据包
            </button>
          ) : null}
        </section>
      </section>

      <div className="benchmarkColumns" id="web-offlinebenchmarkworkbench-2" tabIndex={-1}>
        <section className="panel" aria-label="外部数据集许可登记">
          <div className="panelHeading">
            <div>
              <h2>公开数据集许可卡</h2>
              <p className="rdScopeFootnote">核验来源许可与权利状态（当前 {blockedCards.length} 项仅登记链接、未下载到本地）。</p>
            </div>
            {isAdmin ? (
              <button
                className="secondaryButton"
                disabled={busy}
                type="button"
                onClick={() =>
                  void runAction("同步数据集登记", async () => {
                    await safeHomeApi.syncOfflineDatasetCards();
                    await load();
                  })
                }
              >
                同步登记
              </button>
            ) : null}
          </div>
          {cards.length ? (
            <div className="datasetCardList">
              {cards.map((card) => (
                <article key={card.id}>
                  <div>
                    <strong>{card.name}</strong>
                    <span>
                      {card.language} / {card.platform}
                    </span>
                  </div>
                  <span className={`gateBadge ${card.ingest_status.includes("ready") ? "gatePassed" : "gateBlocked"}`}>
                    {card.ingest_status}
                  </span>
                  <p>{card.review_note}</p>
                  <small>
                    许可：{card.license} / 权利状态：{card.content_rights_status}
                  </small>
                </article>
              ))}
            </div>
          ) : (
            <p className="emptyState">点击「同步登记」读取本地记录的外部数据集卡片。</p>
          )}
        </section>

        <section className="panel" aria-label="合成算法评测">
          <div className="panelHeading">
            <div>
              <h2>合成样本算法评测</h2>
            </div>
          </div>
          <div className="benchmarkRunActions">
            <button
              className="primaryButton"
              disabled={busy || !config?.enabled}
              type="button"
              onClick={() =>
                void runAction("情感规则基准评测", async () => {
                  await safeHomeApi.runOfflineBenchmark("affect");
                  await load();
                })
              }
            >
              运行情感规则基准
            </button>
            <button
              className="secondaryButton"
              disabled={busy || !config?.enabled}
              type="button"
              onClick={() =>
                void runAction("网络算法基准评测", async () => {
                  await safeHomeApi.runOfflineBenchmark("network");
                  await load();
                })
              }
            >
              运行网络算法基准
            </button>
          </div>
          {latest ? (
            <article className="benchmarkResult">
              <span className="gateBadge gatePassed">{latest.status}</span>
              <h3>
                {latest.benchmark_type === "affect_lexicon"
                  ? "情感词表基准"
                  : latest.benchmark_type === "affect_candidate_comparison"
                    ? "情感候选方案对比"
                    : latest.benchmark_type === "network_group_descriptive"
                      ? "群体描述网络基准"
                      : "网络算法基准"}
              </h3>
              <div className="metricGrid compactMetrics">
                <div>
                  <strong>
                    {String(
                      latest.metrics.sample_count ??
                        (Array.isArray(latest.metrics.synthetic_graphs) ? latest.metrics.synthetic_graphs.length : "—"),
                    )}
                  </strong>
                  <span>样本 / 图组</span>
                </div>
                <div>
                  <strong>{String(latest.metrics.macro_f1_against_generator_seed ?? latest.metrics.passed ?? "—")}</strong>
                  <span>F1 / 通过项</span>
                </div>
                <div>
                  <strong>{latest.raw_text_included ? "含" : "不含"}</strong>
                  <span>真实原文</span>
                </div>
                <div>
                  <strong>{latest.production_replacement_allowed ? "允许" : "关闭"}</strong>
                  <span>线上替换</span>
                </div>
              </div>
              <p>
                结果校验码：<code>{latest.artifact_hash.slice(0, 14)}</code>
              </p>
            </article>
          ) : (
            <p className="emptyState">点击上方按钮运行一次合成基准评测。</p>
          )}
        </section>
      </div>

      <section className="panel" aria-label="双人盲标" id="web-offlinebenchmarkworkbench-3" tabIndex={-1}>
        <div className="panelHeading">
          <div>
            <h2>合成中文双人盲标</h2>
            <p className="rdScopeFootnote">独立标注每条合成文本的情绪类别、强度与语气；达到 200 例并经一致性检验和分歧裁决后用于评测基准。</p>
          </div>
          <span className="gateBadge gateBlocked">
            已完成 {agreement?.complete_double_annotated_cases || 0} / 200 例
          </span>
        </div>
        <div className="blindAnnotationGrid">
          <div className="blindCaseList" role="listbox" aria-label="合成样例列表">
            {cases.map((item, idx) => (
              <button
                className={selectedCase?.id === item.id ? "selected" : ""}
                type="button"
                key={item.id}
                onClick={() => setSelectedCase(item)}
              >
                <span>样例 {idx + 1}</span>
                <strong>{item.text}</strong>
                <em>{item.already_annotated ? "已标" : "待标"}</em>
              </button>
            ))}
          </div>
          <div className="annotationForm">
            {selectedCase ? (
              <>
                <h3>当前标注文本</h3>
                <p>{selectedCase.text}</p>
                <fieldset>
                  <legend>情绪线索（最多选 3 项）</legend>
                  <div className="annotationLabelGrid">
                    {LABELS.map((item) => (
                      <label key={item}>
                        <input type="checkbox" checked={labels.includes(item)} onChange={() => toggleLabel(item)} />
                        {EMOTION_LABEL_ZH[item]}
                      </label>
                    ))}
                  </div>
                </fieldset>
                <label className="fieldLabel" htmlFor="benchmark-intensity">
                  情绪强度（0–4）
                </label>
                <select
                  id="benchmark-intensity"
                  value={intensity}
                  onChange={(event) => setIntensity(Number(event.target.value) as 0 | 1 | 2 | 3 | 4)}
                >
                  {[0, 1, 2, 3, 4].map((item) => (
                    <option key={item} value={item}>
                      {item} 分
                    </option>
                  ))}
                </select>
                <label className="fieldLabel" htmlFor="benchmark-polarity">
                  表达极性
                </label>
                <select
                  id="benchmark-polarity"
                  value={polarity}
                  onChange={(event) => setPolarity(event.target.value as typeof polarity)}
                >
                  <option value="affirmed">肯定表达</option>
                  <option value="negated">否定表达</option>
                  <option value="uncertain">语气不确定</option>
                </select>
                <label className="checkboxField">
                  <input type="checkbox" checked={needsHuman} onChange={(event) => setNeedsHuman(event.target.checked)} />
                  需要人工进一步核对语境
                </label>
                <label className="fieldLabel" htmlFor="benchmark-rationale">
                  标注依据说明
                </label>
                <textarea
                  id="benchmark-rationale"
                  value={rationale}
                  onChange={(event) => setRationale(event.target.value)}
                  maxLength={400}
                  placeholder="简述判断该情绪线索的词句依据"
                />
                <button
                  className="primaryButton"
                  disabled={busy || labels.length === 0}
                  type="button"
                  onClick={() =>
                    void runAction("保存盲标结果", async () => {
                      const positive = labels.some((item) => item === "positive" || item === "calm");
                      await safeHomeApi.saveOfflineAnnotation(selectedCase.id, {
                        emotion_labels: labels,
                        intensity,
                        polarity_status: polarity,
                        valence: positive ? 0.7 : labels.includes("unknown") ? 0 : -0.7,
                        arousal: labels.includes("calm") ? 0.2 : intensity / 4,
                        context: "synthetic_daily_reflection",
                        reflex_node: "emotion",
                        rationale,
                        needs_human_understanding: needsHuman,
                        human_review_reason: needsHuman ? "context_missing" : undefined,
                      });
                      await load();
                    })
                  }
                >
                  保存当前标注
                </button>
              </>
            ) : (
              <p className="emptyState">暂无待标注的合成样例。</p>
            )}
          </div>
        </div>
        {canReview ? (
          <div className="rdMetaLine" style={{ marginTop: "12px" }}>
            <span>双人完整例数：{agreement?.complete_double_annotated_cases || 0} / 200</span>
            <span>一致性 κ：{agreement?.emotion_cohen_kappa ?? "待计算"}</span>
            <span>待裁决分歧：{agreement?.pending_adjudication_cases || 0} 条</span>
            <span>切分防泄漏检查：{splitReport?.passed ? "通过" : "待检查"}</span>
          </div>
        ) : null}
      </section>

      {canReview ? (
        <section className="panel" aria-label="分歧裁决">
          <div className="panelHeading">
            <div>
              <h2>第三人独立分歧裁决</h2>
            </div>
            <span className="gateBadge gateBlocked">{adjudicationQueue.length} 条</span>
          </div>
          {adjudicationQueue.length ? (
            adjudicationQueue.map((item) => (
              <article className="benchmarkResult" key={item.case_id}>
                <h3>样例裁决</h3>
                <p>{item.text}</p>
                <div className="adjudicationCompare">
                  {item.annotations.map((annotation) => (
                    <div key={annotation.annotation_id}>
                      <strong>标注位 {annotation.slot}</strong>
                      <span>
                        {annotation.emotion_labels.map(labelZh).join("、")} / 强度 {annotation.intensity} /{" "}
                        {POLARITY_ZH[annotation.polarity_status] || annotation.polarity_status}
                      </span>
                      <p>{annotation.rationale || "未填写依据"}</p>
                    </div>
                  ))}
                </div>
                <label className="fieldLabel" htmlFor={`adjudication-${item.case_id}`}>
                  裁决标签
                </label>
                <select
                  id={`adjudication-${item.case_id}`}
                  value={adjudicationLabel}
                  onChange={(event) => setAdjudicationLabel(event.target.value as OfflineEmotionLabel)}
                >
                  {LABELS.map((label) => (
                    <option key={label} value={label}>
                      {EMOTION_LABEL_ZH[label]}
                    </option>
                  ))}
                </select>
                <label className="fieldLabel" htmlFor={`adjudication-reason-${item.case_id}`}>
                  裁决理由
                </label>
                <textarea
                  id={`adjudication-reason-${item.case_id}`}
                  value={adjudicationRationale}
                  onChange={(event) => setAdjudicationRationale(event.target.value)}
                />
                <button
                  className="primaryButton"
                  type="button"
                  disabled={busy || adjudicationRationale.trim().length < 5}
                  onClick={() =>
                    void runAction("保存独立裁决", async () => {
                      await safeHomeApi.adjudicateOfflineCase(item.case_id, {
                        emotion_labels: [adjudicationLabel],
                        intensity: 2,
                        polarity_status: adjudicationLabel === "unknown" ? "uncertain" : "affirmed",
                        valence: adjudicationLabel === "positive" || adjudicationLabel === "calm" ? 0.7 : adjudicationLabel === "unknown" ? 0 : -0.7,
                        arousal: adjudicationLabel === "calm" ? 0.2 : 0.5,
                        context: "synthetic_daily_reflection",
                        reflex_node: "emotion",
                        rationale: adjudicationRationale,
                        manual_clause: `标签边界：${EMOTION_LABEL_ZH[adjudicationLabel]}`,
                      });
                      setAdjudicationRationale("");
                      await load();
                    })
                  }
                >
                  保存裁决结论
                </button>
              </article>
            ))
          ) : (
            <p className="emptyState">当前没有待裁决的分歧样例。</p>
          )}
        </section>
      ) : null}
    </section>
  );
}
