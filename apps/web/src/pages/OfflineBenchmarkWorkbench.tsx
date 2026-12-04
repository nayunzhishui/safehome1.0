import { PageHeader, SectionNavigation } from "../components/WebUi";
import { useCallback, useEffect, useMemo, useState } from "react";

import type {
  AffectModelCandidateRegistry,
  GroupNetworkAggregateMetrics,
  GroupNetworkAnalysisInput,
  GroupNetworkAnalysisPolicy,
  GroupNetworkAnalysisReport,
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

const STATUS_ZH: Record<string, string> = {
  registered: "已登记",
  registered_shadow_only: "已登记，仅影子验证",
  completed: "已完成",
  completed_shadow_only: "已完成影子验证",
  shadow: "影子验证",
  shadow_only: "仅影子验证",
  readonly_degrade: "只读降级",
  readonly_degraded: "只读降级",
  off: "已停用",
  synthetic: "合成样本",
  synthetic_only: "仅合成样本",
  ready: "已就绪",
  ready_internal_synthetic: "内部合成样本已就绪",
  local_synthetic_ready: "本地合成样本已就绪",
  blocked_rights_review: "待数据权利复核",
  blocked_license_review: "待许可复核",
  blocked_artifact_and_rights_review: "待模型制品与权利审查",
  runnable_synthetic_engineering_only: "可运行，仅合成工程评测",
  engineering_threshold_passed: "工程阈值已通过",
  engineering_review_required: "待工程复核",
  engineering_reviewed: "工程复核通过",
  changes_required: "需修改",
  stop: "暂停",
  pending: "待处理",
  green: "监测正常",
  yellow_review: "监测提醒，待复核",
  red_stopped: "监测异常，已暂停",
  ready_for_separate_release_decision: "证据已齐备，待独立上线决策",
  blocked_external_gates: "待补外部证据",
};

const CANDIDATE_KIND_ZH: Record<string, string> = {
  rule_lexicon: "规则词表",
  linear_calibrated: "校准线性模型",
  chinese_pretrained: "中文预训练候选",
};

const CANDIDATE_DETAIL_ZH: Record<string, string> = {
  fixed_rule_score_not_probability: "固定规则评分，不作为概率解释",
  sigmoid_platt_cv3: "三折交叉验证的概率校准",
  not_run: "尚未执行校准",
  model_artifact_not_admitted: "模型制品尚未准入",
  license_evidence_not_archived: "许可证据尚未归档",
  text_too_short: "文本过短",
  out_of_domain_no_emotion_cue: "超出适用范围或缺少情绪线索",
  conflicting_emotion_cues: "情绪线索冲突",
  low_model_confidence: "模型置信度不足",
};

const GATE_ZH: Record<string, string> = {
  data_rights_approval: "数据权利批准",
  annotation_manual_and_double_annotation: "标注手册与双人标注",
  independent_test_and_local_validity: "独立测试与本地效度核验",
  abstention_review_and_rollback: "弃权复核与回滚",
  non_diagnostic_output_boundary: "非诊断输出边界",
  test_cloud_shadow: "测试云影子观察",
  accountable_owner_approval: "责任人签字批准",
};

const DATASET_DETAIL_ZH: Record<string, string> = {
  "zh-CN": "中文",
  en: "英文",
  mixed: "多语言",
  not_applicable: "不适用",
  synthetic: "合成样本",
  "Reddit-derived": "来源于 Reddit 平台",
  multiple_online_networks: "多个在线网络",
  observational_social_network: "观察性社会网络",
  "project-owned-synthetic": "项目自有合成数据",
  "CC-BY-4.0 repository dataset notice": "知识共享署名 4.0，依数据仓库声明",
  dataset_specific_or_unclear: "按数据集单独核验，当前许可不明确",
  source_data_rights_not_confirmed_by_project: "项目尚未确认来源数据权利",
  approved_internal_synthetic: "内部合成数据已批准",
  human_legal_and_platform_review_required: "待人工法务与平台规则复核",
  dataset_specific_human_review_required: "待逐数据集人工复核",
  human_rights_review_required: "待人工数据权利复核",
};

function statusZh(value?: string) {
  return value ? STATUS_ZH[value] || (value.startsWith("blocked_") ? "待完成前置审查" : "待核对状态") : "尚无记录";
}

function benchmarkName(value: OfflineBenchmarkRun["benchmark_type"]) {
  return {
    affect_lexicon: "情感词表基准",
    affect_candidate_comparison: "情感候选方案对比",
    network_algorithms: "网络算法基准",
    network_group_descriptive: "群体描述网络基准",
  }[value];
}

type NetworkMetrics = GroupNetworkAggregateMetrics & {
  average_clustering?: number;
  degree_centralization?: number;
};

function metricText(value: unknown) {
  return typeof value === "number" && Number.isFinite(value) ? value.toFixed(4) : "—";
}

function NetworkMetricsTable({ caption, rows }: {
  caption: string;
  rows: Array<{ label: string; metrics: NetworkMetrics }>;
}) {
  return (
    <div className="offlineTableScroll" role="region" aria-label={caption} tabIndex={0}>
      <table>
        <caption>{caption}</caption>
        <thead><tr><th scope="col">比较范围</th><th scope="col">节点数</th><th scope="col">边数</th><th scope="col">网络密度</th><th scope="col">平均聚类系数</th><th scope="col">度中心势</th><th scope="col">连通分量数</th></tr></thead>
        <tbody>{rows.map(({ label, metrics }) => (
          <tr key={label}>
            <th scope="row">{label}</th><td>{metrics.node_count}</td><td>{metrics.edge_count}</td>
            <td>{metricText(metrics.density)}</td><td>{metricText(metrics.average_clustering)}</td>
            <td>{metricText(metrics.degree_centralization)}</td><td>{metrics.component_count}</td>
          </tr>
        ))}</tbody>
      </table>
    </div>
  );
}

function syntheticGroupInput(researchQuestion: GroupNetworkAnalysisInput["research_question_id"], missingRate: number): GroupNetworkAnalysisInput {
  const nodes = Array.from({ length: 15 }, (_, index) => ({
    id: `n_${(index + 1).toString(16).padStart(12, "0")}`,
    approved_cohort: true,
    observed: index < 14,
    active: index < 13,
  }));
  const ringEdges = nodes.map((node, index) => ({
    source: node.id,
    target: nodes[(index + 1) % nodes.length].id,
    weight: 1,
  }));
  const extraEdges = nodes.slice(0, 9).map((node, index) => ({
    source: node.id,
    target: nodes[index + 2].id,
    weight: 2,
  }));
  return {
    contains_real_data: false,
    data_class: "synthetic",
    output_mode: "group_aggregate",
    research_question_id: researchQuestion,
    expected_missing_edge_rate: missingRate,
    nodes,
    windows: [
      { id: "window_1", start_date: "2026-01-01", end_date: "2026-01-30", edges: [...ringEdges, ...extraEdges.slice(0, 3)] },
      { id: "window_2", start_date: "2026-02-01", end_date: "2026-03-02", edges: [...ringEdges, ...extraEdges] },
    ],
  };
}

function labelZh(label: string) {
  return EMOTION_LABEL_ZH[label as OfflineEmotionLabel] || "其他情绪";
}

export function OfflineBenchmarkWorkbench() {
  const actor = getStoredAuthUser();
  const isAdmin = actor?.role === "admin";
  const canReview = ["supervisor", "admin"].includes(actor?.role || "");
  const [config, setConfig] = useState<OfflineBenchmarkConfig | null>(null);
  const [cards, setCards] = useState<OfflineDatasetCard[]>([]);
  const [runs, setRuns] = useState<OfflineBenchmarkRun[]>([]);
  const [candidates, setCandidates] = useState<AffectModelCandidateRegistry | null>(null);
  const [networkPolicy, setNetworkPolicy] = useState<GroupNetworkAnalysisPolicy | null>(null);
  const [networkReport, setNetworkReport] = useState<GroupNetworkAnalysisReport | null>(null);
  const [researchQuestion, setResearchQuestion] = useState<GroupNetworkAnalysisInput["research_question_id"]>("group_interaction_structure_over_time");
  const [missingRate, setMissingRate] = useState(0);
  const [reviewRunId, setReviewRunId] = useState<string | null>(null);
  const [reviewDecision, setReviewDecision] = useState<"engineering_reviewed" | "changes_required" | "stop">("engineering_reviewed");
  const [reviewPath, setReviewPath] = useState("");
  const [reviewNotes, setReviewNotes] = useState("");
  const [reviewReceipts, setReviewReceipts] = useState<Record<string, string>>({});
  const [evidenceGateId, setEvidenceGateId] = useState("");
  const [evidenceType, setEvidenceType] = useState("");
  const [signerName, setSignerName] = useState("");
  const [sourceEnvironment, setSourceEnvironment] = useState("");
  const [evidenceHash, setEvidenceHash] = useState("");
  const [evidenceNotes, setEvidenceNotes] = useState("");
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
      candidateRegistry,
      groupPolicy,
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
      safeHomeApi.getOfflineModelCandidates(),
      safeHomeApi.getGroupNetworkAnalysisPolicy(),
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
    setCandidates(candidateRegistry);
    setNetworkPolicy(groupPolicy);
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
  const externalGates = releaseGate?.latest?.checks.filter((check) => check.source === "external_evidence") || [];
  const selectedEvidenceGate = externalGates.find((check) => check.gate_id === evidenceGateId)?.gate_id || externalGates[0]?.gate_id || "";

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
          { id: "offline-candidates", label: "候选方案与弃权策略" },
          { id: "offline-group-network", label: "群体描述网络分析" },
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
          <span className="gateBadge gateBlocked">{statusZh(governance?.active_data_class || "synthetic")}</span>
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
                <span className="gateBadge gatePassed">{statusZh(version.status)}</span>
                <h3>{version.model_version}</h3>
                <p>
                  候选方案 {candidates?.candidates.find((candidate) => candidate.id === version.candidate_id)?.name || "已登记方案"}（特征版本 {version.feature_version}）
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
                  <span>{statusZh(run.status)}</span>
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
              <strong>{statusZh(monitoring.runtime_control.mode)}</strong>
            </div>
            <div>
              <span>策略版本</span>
              <strong>{monitoring.runtime_control.version}</strong>
            </div>
            <div>
              <span>最近监测</span>
              <strong>{monitoring.recent_runs[0] ? statusZh(monitoring.recent_runs[0].gate_status) : "尚未演练"}</strong>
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
              {releaseGate?.latest ? statusZh(releaseGate.latest.status) : "尚未生成检查结果"}）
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
        {releaseGate?.latest ? (
          <div className="offlineTableScroll" role="region" aria-label="上线门禁逐项检查" tabIndex={0}>
            <table>
              <caption>上线门禁逐项检查</caption>
              <thead><tr><th scope="col">门禁名称</th><th scope="col">检查来源</th><th scope="col">已登记证据</th><th scope="col">状态</th></tr></thead>
              <tbody>{releaseGate.latest.checks.map((check) => (
                <tr key={check.gate_id}>
                  <th scope="row">{GATE_ZH[check.gate_id] || "其他上线前置项"}</th>
                  <td>{check.source === "machine_contract" ? "自动检查" : "外部人工证据"}</td>
                  <td>{check.evidence_count} 条</td>
                  <td><span className={`gateBadge ${check.passed ? "gatePassed" : "gateBlocked"}`}>{check.passed ? "通过" : "待补"}</span></td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        ) : <p className="emptyState">请督导或管理员生成检查结果，再逐项核对门禁。</p>}
        {isAdmin ? (
          <details className="offlineDisclosure">
            <summary>登记外部人工证据</summary>
            <p className="muted">请据实填写真人签署的材料及其校验哈希。登记只更新证据，不代表上线批准。</p>
            {externalGates.length ? (
              <form className="annotationForm" onSubmit={(event) => {
                event.preventDefault();
                if (busy) return;
                void runAction("登记外部人工证据", async () => {
                  await safeHomeApi.recordOfflineReleaseGateEvidence({
                    gate_id: selectedEvidenceGate,
                    evidence_type: evidenceType.trim(),
                    signer_name: signerName.trim(),
                    source_environment: sourceEnvironment.trim(),
                    evidence_hash: evidenceHash.trim().toLowerCase(),
                    notes: evidenceNotes.trim() || undefined,
                    simulated_agent: false,
                  });
                  setEvidenceHash("");
                  setEvidenceNotes("");
                  await safeHomeApi.buildOfflineModelReleaseGate();
                  await load();
                });
              }}>
                <label className="fieldLabel" htmlFor="external-gate">外部人工门禁项</label>
                <select id="external-gate" value={selectedEvidenceGate} onChange={(event) => setEvidenceGateId(event.target.value)} required>
                  {externalGates.map((check) => <option key={check.gate_id} value={check.gate_id}>{GATE_ZH[check.gate_id] || "其他外部前置项"}</option>)}
                </select>
                <label className="fieldLabel" htmlFor="external-evidence-type">证据类型</label>
                <input id="external-evidence-type" value={evidenceType} onChange={(event) => setEvidenceType(event.target.value)} placeholder="例如：签署的权利批准报告" required />
                <label className="fieldLabel" htmlFor="external-signer">签字人姓名</label>
                <input id="external-signer" value={signerName} onChange={(event) => setSignerName(event.target.value)} minLength={2} required />
                <label className="fieldLabel" htmlFor="external-environment">来源环境</label>
                <input id="external-environment" value={sourceEnvironment} onChange={(event) => setSourceEnvironment(event.target.value)} placeholder="例如：独立测试云或线下签署材料" required />
                <label className="fieldLabel" htmlFor="external-hash">证据 SHA-256 哈希（64 位十六进制）</label>
                <input id="external-hash" value={evidenceHash} onChange={(event) => setEvidenceHash(event.target.value.trim())} pattern="[0-9a-fA-F]{64}" minLength={64} maxLength={64} required />
                <label className="fieldLabel" htmlFor="external-notes">备注（选填）</label>
                <textarea id="external-notes" value={evidenceNotes} onChange={(event) => setEvidenceNotes(event.target.value)} />
                <button className="primaryButton" type="submit" disabled={busy || !selectedEvidenceGate || !evidenceType.trim() || signerName.trim().length < 2 || !sourceEnvironment.trim() || !/^[0-9a-fA-F]{64}$/.test(evidenceHash)}>登记证据并刷新检查</button>
              </form>
            ) : <p className="emptyState">请先生成检查结果，获取可登记的外部人工门禁项。</p>}
          </details>
        ) : null}
      </section>

      <section className="panel" id="offline-candidates" aria-label="情感计算候选方案与弃权策略对比" tabIndex={-1}>
        <h2>情感计算候选方案与弃权策略对比</h2>
        {candidates ? (
          <>
            <div className="shadowVersionGrid">
              {candidates.candidates.map((candidate) => (
                <article key={candidate.id}>
                  <h3>{candidate.name}</h3>
                  <p>{CANDIDATE_KIND_ZH[candidate.kind] || "其他候选方案"}</p>
                  <span className={`gateBadge ${candidate.execution_status === "runnable_synthetic_engineering_only" ? "gatePassed" : "gateBlocked"}`}>{statusZh(candidate.execution_status)}</span>
                  <p>版本：{candidate.version === "unselected" ? "尚未选定" : candidate.version}</p>
                  <p>校准说明：{CANDIDATE_DETAIL_ZH[candidate.calibration] || "待补校准说明"}</p>
                  <p>未准入原因：{candidate.block_reasons?.length ? candidate.block_reasons.map((reason) => CANDIDATE_DETAIL_ZH[reason] || "待补准入材料").join("；") : "仅有合成工程证据，人工金标准与上线审批尚未完成"}</p>
                </article>
              ))}
            </div>
            <h3>数据划分与防泄漏</h3>
            <p>训练 {candidates.split_policy.train_percent}% / 验证 {candidates.split_policy.validation_percent}% / 测试 {candidates.split_policy.test_percent}%；{candidates.split_policy.same_group_cross_split_allowed ? "允许同组跨集" : "同组不跨集，防止数据泄漏"}。</p>
            <h3>弃权交人工复核</h3>
            <p>线性模型置信度门槛：{candidates.abstention_policy.linear_probability_threshold}；文本少于 {candidates.abstention_policy.minimum_text_length} 字时弃权。候选门槛：{candidates.abstention_policy.linear_threshold_candidates.join(" / ")}。</p>
            <ul>{candidates.abstention_policy.reasons.map((reason) => <li key={reason}>{CANDIDATE_DETAIL_ZH[reason] || "其他人工复核条件"}</li>)}</ul>
            <p className="muted">触发后标记为难以判断并交人工复核。模型分数不是临床置信度，不用于诊断。</p>
          </>
        ) : <p className="emptyState">尚未读取候选方案。</p>}
      </section>

      <section className="panel" id="offline-group-network" aria-label="群体描述网络分析现场运行" tabIndex={-1}>
        <h2>群体描述网络分析</h2>
        {networkPolicy ? (
          <>
            <div className="rdMetaLine">
              <span>最小节点数：{networkPolicy.minimum_privacy_thresholds.nodes}</span>
              <span>单窗口最少连边：{networkPolicy.minimum_privacy_thresholds.edges_per_window}</span>
              <span>最小社区规模：{networkPolicy.minimum_privacy_thresholds.community_size}</span>
              <span>最大允许缺失率：{networkPolicy.minimum_privacy_thresholds.maximum_missing_edge_rate * 100}%</span>
            </div>
            <p>仅输出群体聚合统计，不输出个体指标或节点标识；不作因果解释，不评价个人或关系质量。</p>
            <p className="muted">{networkPolicy.missingness_definition}</p>
            <div className="annotationForm">
              <label className="fieldLabel" htmlFor="network-question">研究问题</label>
              <select id="network-question" value={researchQuestion} disabled={busy} onChange={(event) => { setResearchQuestion(event.target.value as GroupNetworkAnalysisInput["research_question_id"]); setNetworkReport(null); }}>
                {networkPolicy.research_questions.map((question) => <option key={question.id} value={question.id}>{question.description}</option>)}
              </select>
              <label className="fieldLabel" htmlFor="network-missing-rate">预期缺失率</label>
              <select id="network-missing-rate" value={missingRate} disabled={busy} onChange={(event) => { setMissingRate(Number(event.target.value)); setNetworkReport(null); }}>
                <option value={0}>0%</option><option value={0.05}>5%</option><option value={0.15}>15%</option>
              </select>
              <p className="muted">合成样例含 15 个节点，其中 14 个已观测、13 个活跃；两个独立的 30 天窗口分别有 18 和 24 条连边。</p>
              <button className="primaryButton" type="button" disabled={busy} onClick={() => void runAction("群体描述网络分析", async () => {
                setNetworkReport(null);
                const report = await safeHomeApi.analyzeGroupNetwork(syntheticGroupInput(researchQuestion, missingRate));
                setNetworkReport(report);
              })}>载入合成群体样例并运行网络分析</button>
            </div>
          </>
        ) : <p className="emptyState">尚未读取网络分析策略。</p>}
        {networkReport ? (
          <article className="benchmarkResult" aria-label="群体网络分析结果">
            <h3>本次分析结果</h3>
            <span className={`gateBadge ${networkReport.suppressed ? "gateBlocked" : "gatePassed"}`}>隐私抑制：{networkReport.suppressed ? "已触发，聚合指标不展示" : "未触发"}</span>
            <p>节点数：{networkReport.analysis_summary.node_count}；边数：{networkReport.analysis_summary.edge_count}；观察窗口：{networkReport.analysis_summary.window_count} 个。</p>
            <p>{networkReport.analysis_summary.summary_text}</p>
            {!networkReport.suppressed && networkReport.aggregate_metrics ? (
              <>
                <NetworkMetricsTable caption="最近窗口群体聚合指标" rows={[{ label: "全队列", metrics: networkReport.aggregate_metrics }]} />
                <NetworkMetricsTable caption="边界敏感性对比" rows={networkReport.boundary_sensitivity.map((item) => ({
                  label: ({ approved_cohort: "全队列", observed_nodes: "已观测节点", active_nodes: "活跃节点" } as Record<string, string>)[item.boundary] || "其他群体范围",
                  metrics: item.metrics,
                }))} />
                <NetworkMetricsTable caption="缺失率敏感性对比（按政策模拟移除连边）" rows={networkReport.missingness_sensitivity.map((item) => ({ label: `移除 ${item.removed_edge_rate * 100}% 连边`, metrics: item.metrics }))} />
                <h4>跨窗口密度变化</h4>
                <p>首窗至末窗密度变化：{metricText(networkReport.analysis_summary.density_change_first_to_last)}（末窗减首窗）。</p>
                {Array.isArray(networkReport.temporal_change.density_series) ? <ul>{networkReport.temporal_change.density_series.map((item: { window_index: number; density: number }) => <li key={item.window_index}>观察窗口 {item.window_index}：密度 {metricText(item.density)}</li>)}</ul> : null}
              </>
            ) : <p className="muted">未达到隐私门槛，敏感性对比与跨窗口指标已抑制。</p>}
            <p className="muted">{networkReport.analysis_summary.next_check_text}</p>
          </article>
        ) : null}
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
                      {DATASET_DETAIL_ZH[card.language] || "其他语言"} / {DATASET_DETAIL_ZH[card.platform] || "其他数据来源"}
                    </span>
                  </div>
                  <span className={`gateBadge ${card.ingest_status.includes("ready") ? "gatePassed" : "gateBlocked"}`}>
                    {statusZh(card.ingest_status)}
                  </span>
                  <p>{card.review_note}</p>
                  <small>
                    许可：{DATASET_DETAIL_ZH[card.license] || "待核验来源许可"} / 权利状态：{DATASET_DETAIL_ZH[card.content_rights_status] || "待核验数据权利"}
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
              <span className={`gateBadge ${latest.status === "engineering_threshold_passed" ? "gatePassed" : "gateBlocked"}`}>{statusZh(latest.status)}</span>
              <h3>{benchmarkName(latest.benchmark_type)}</h3>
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
          <h3>最近 5 条评测历史</h3>
          {runs.length ? runs.slice(0, 5).map((run) => (
            <article className="benchmarkResult" key={run.id}>
              <h4>{benchmarkName(run.benchmark_type)}</h4>
              <p><time dateTime={run.created_at}>{new Date(run.created_at).toLocaleString("zh-CN")}</time></p>
              <span className={`gateBadge ${run.status === "engineering_threshold_passed" ? "gatePassed" : "gateBlocked"}`}>{statusZh(run.status)}</span>
              {reviewReceipts[run.id] ? <p>本次已登记复核：{statusZh(reviewReceipts[run.id])}</p> : null}
              {canReview ? (
                <>
                  <button className="secondaryButton" type="button" disabled={busy} aria-expanded={reviewRunId === run.id} aria-controls={`benchmark-review-${run.id}`} onClick={() => {
                    setReviewRunId((current) => current === run.id ? null : run.id);
                    setReviewDecision("engineering_reviewed");
                    setReviewPath("");
                    setReviewNotes("");
                  }}>{reviewRunId === run.id ? "收起工程复核" : "填写工程复核"}</button>
                  {reviewRunId === run.id ? (
                    <form className="annotationForm" id={`benchmark-review-${run.id}`} onSubmit={(event) => {
                      event.preventDefault();
                      if (busy) return;
                      void runAction("保存工程复核", async () => {
                        await safeHomeApi.reviewOfflineBenchmark(run.id, { decision: reviewDecision, evidence_path: reviewPath.trim(), notes: reviewNotes.trim() || undefined });
                        setReviewReceipts((current) => ({ ...current, [run.id]: reviewDecision }));
                        setReviewRunId(null);
                        await load();
                      });
                    }}>
                      <label className="fieldLabel" htmlFor={`review-decision-${run.id}`}>工程复核决定</label>
                      <select id={`review-decision-${run.id}`} value={reviewDecision} onChange={(event) => setReviewDecision(event.target.value as typeof reviewDecision)}>
                        <option value="engineering_reviewed">工程复核通过</option><option value="changes_required">需修改</option><option value="stop">暂停</option>
                      </select>
                      <label className="fieldLabel" htmlFor={`review-path-${run.id}`}>证据路径</label>
                      <input id={`review-path-${run.id}`} value={reviewPath} onChange={(event) => setReviewPath(event.target.value)} placeholder="docs/reviews/affect-check.md" maxLength={500} required />
                      <label className="fieldLabel" htmlFor={`review-notes-${run.id}`}>复核备注（选填）</label>
                      <textarea id={`review-notes-${run.id}`} value={reviewNotes} onChange={(event) => setReviewNotes(event.target.value)} maxLength={1000} />
                      <button className="primaryButton" type="submit" disabled={busy || !reviewPath.trim() || reviewPath.includes("..")}>保存工程复核</button>
                    </form>
                  ) : null}
                </>
              ) : null}
            </article>
          )) : <p className="emptyState">暂无评测历史。</p>}
        </section>
      </div>

      <section className="panel" aria-label="双人盲标" id="web-offlinebenchmarkworkbench-3" tabIndex={-1}>
        <div className="panelHeading">
          <div>
            <h2>合成中文双人盲标</h2>
            <p className="rdScopeFootnote">独立标注每条合成文本的情绪类别、强度与语气；达到 200 例并经一致性检验和分歧裁决后用于评测基准。</p>
          </div>
          <span className="gateBadge gateBlocked">
            {canReview ? `已完成 ${agreement?.complete_double_annotated_cases || 0} / 200 例` : "一致性汇总由督导或管理员查看"}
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
                        {POLARITY_ZH[annotation.polarity_status] || "待核对语气"}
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
