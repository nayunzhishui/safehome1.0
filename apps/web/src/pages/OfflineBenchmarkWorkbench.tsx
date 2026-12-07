// Author: Antigravity | Date: 2026-12-07 | Tool created by Antigravity
import { useCallback, useEffect, useRef, useState } from "react";

import type {
  AffectModelCandidateRegistry,
  GroupNetworkAnalysisInput,
  GroupNetworkAnalysisPolicy,
  GroupNetworkAnalysisReport,
  OfflineAdjudicationQueueItem,
  OfflineAgreementSummary,
  OfflineAnnotationGovernance,
  OfflineAnnotationInput,
  OfflineBenchmarkConfig,
  OfflineBenchmarkRun,
  OfflineBlindCase,
  OfflineDatasetCard,
  OfflineModelMonitoringStatus,
  OfflineModelReleaseGateStatus,
  OfflineModelReviewQueueItem,
  OfflineModelShadowRun,
  OfflineModelVersion,
  OfflineSplitReport,
} from "../../../../shared/types/api";
import { BenchmarkBlindAnnotationTab } from "../components/admin/BenchmarkBlindAnnotationTab";
import { BenchmarkCandidatesTab } from "../components/admin/BenchmarkCandidatesTab";
import { BenchmarkDatasetsRunsTab } from "../components/admin/BenchmarkDatasetsRunsTab";
import { BenchmarkGroupNetworkTab } from "../components/admin/BenchmarkGroupNetworkTab";
import { BenchmarkShadowTab } from "../components/admin/BenchmarkShadowTab";
import { type BenchmarkTabKey, syntheticGroupInput } from "../components/admin/benchmarkLabels";
import { PageHeader } from "../components/WebUi";
import { getStoredAuthUser } from "../services/authState";
import { formatSafeHomeError, safeHomeApi } from "../services/safehomeApi";

const BLIND_BATCH_LIMIT = 50;

interface ToastMessage {
  text: string;
  tone: "success" | "info" | "error";
}

export function OfflineBenchmarkWorkbench() {
  const actor = getStoredAuthUser();
  const isAdmin = actor?.role === "admin";
  const canReview = ["supervisor", "admin"].includes(actor?.role || "");

  const [activeTab, setActiveTab] = useState<BenchmarkTabKey>("shadow");
  const [toast, setToast] = useState<ToastMessage | null>(null);
  const [partialError, setPartialError] = useState("");
  const [busy, setBusy] = useState(false);
  const [loadingTab, setLoadingTab] = useState<Record<BenchmarkTabKey, boolean>>({
    shadow: true,
    candidates: false,
    network: false,
    datasets: false,
    blind: false,
  });

  // Shared KPI / Shadow tab state
  const [config, setConfig] = useState<OfflineBenchmarkConfig | null>(null);
  const [governance, setGovernance] = useState<OfflineAnnotationGovernance | null>(null);
  const [modelVersions, setModelVersions] = useState<OfflineModelVersion[]>([]);
  const [shadowRuns, setShadowRuns] = useState<OfflineModelShadowRun[]>([]);
  const [shadowQueue, setShadowQueue] = useState<OfflineModelReviewQueueItem[]>([]);
  const [monitoring, setMonitoring] = useState<OfflineModelMonitoringStatus | null>(null);
  const [releaseGate, setReleaseGate] = useState<OfflineModelReleaseGateStatus | null>(null);

  // Candidates tab state
  const [candidates, setCandidates] = useState<AffectModelCandidateRegistry | null>(null);

  // Group Network tab state
  const [networkPolicy, setNetworkPolicy] = useState<GroupNetworkAnalysisPolicy | null>(null);
  const [networkReport, setNetworkReport] = useState<GroupNetworkAnalysisReport | null>(null);
  const [researchQuestion, setResearchQuestion] =
    useState<GroupNetworkAnalysisInput["research_question_id"]>(
      "group_interaction_structure_over_time",
    );
  const [missingRate, setMissingRate] = useState(0);

  // Datasets & Runs tab state
  const [cards, setCards] = useState<OfflineDatasetCard[]>([]);
  const [runs, setRuns] = useState<OfflineBenchmarkRun[]>([]);

  // Blind Annotation & Adjudication tab state
  const [cases, setCases] = useState<OfflineBlindCase[]>([]);
  const [batchOffset, setBatchOffset] = useState(0);
  const [totalCases, setTotalCases] = useState(240);
  const [agreement, setAgreement] = useState<OfflineAgreementSummary | null>(null);
  const [adjudicationQueue, setAdjudicationQueue] = useState<OfflineAdjudicationQueueItem[]>([]);
  const [splitReport, setSplitReport] = useState<OfflineSplitReport | null>(null);

  const loadedTabsRef = useRef<Record<BenchmarkTabKey, boolean>>({
    shadow: false,
    candidates: false,
    network: false,
    datasets: false,
    blind: false,
  });

  const notify = useCallback((text: string, tone: ToastMessage["tone"] = "success") => {
    setToast({ text, tone });
  }, []);

  useEffect(() => {
    if (!toast || toast.tone === "error") return;
    const timer = window.setTimeout(() => setToast(null), 4200);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const summarizeFailures = useCallback((errors: string[]) => {
    if (!errors.length) {
      setPartialError("");
      return;
    }
    setPartialError(`部分数据未加载（${errors.slice(0, 3).join(" / ")}），其余模块可正常使用。`);
  }, []);

  const loadShadowAndCore = useCallback(async () => {
    setLoadingTab((prev) => ({ ...prev, shadow: true }));
    const results = await Promise.allSettled([
      safeHomeApi.getOfflineBenchmarkConfig(),
      safeHomeApi.getOfflineAnnotationGovernance(),
      safeHomeApi.listOfflineModelVersions(),
      safeHomeApi.listOfflineModelShadowRuns(),
      safeHomeApi.listOfflineModelReviewQueue(),
      safeHomeApi.getOfflineModelMonitoring(),
      safeHomeApi.getOfflineModelReleaseGate(),
      safeHomeApi.listOfflineDatasetCards(),
    ]);
    const failures: string[] = [];

    if (results[0].status === "fulfilled") setConfig(results[0].value);
    else failures.push("基准配置");

    if (results[1].status === "fulfilled") setGovernance(results[1].value);
    else failures.push("标注治理");

    if (results[2].status === "fulfilled") setModelVersions(results[2].value.items);
    else failures.push("模型版本");

    if (results[3].status === "fulfilled") setShadowRuns(results[3].value.items);
    else failures.push("影子运行");

    if (results[4].status === "fulfilled") setShadowQueue(results[4].value.items);
    else failures.push("弃答队列");

    if (results[5].status === "fulfilled") setMonitoring(results[5].value);
    else failures.push("监测状态");

    if (results[6].status === "fulfilled") setReleaseGate(results[6].value);
    else failures.push("上线门禁");

    if (results[7].status === "fulfilled") setCards(results[7].value.items);
    else failures.push("数据集卡");

    loadedTabsRef.current.shadow = true;
    setLoadingTab((prev) => ({ ...prev, shadow: false }));
    summarizeFailures(failures);
  }, [summarizeFailures]);

  const loadCandidatesTab = useCallback(async () => {
    setLoadingTab((prev) => ({ ...prev, candidates: true }));
    const [res] = await Promise.allSettled([safeHomeApi.getOfflineModelCandidates()]);
    if (res.status === "fulfilled") {
      setCandidates(res.value);
      setPartialError("");
    } else {
      summarizeFailures([formatSafeHomeError(res.reason, "候选方案读取失败")]);
    }
    loadedTabsRef.current.candidates = true;
    setLoadingTab((prev) => ({ ...prev, candidates: false }));
  }, [summarizeFailures]);

  const loadNetworkTab = useCallback(async () => {
    setLoadingTab((prev) => ({ ...prev, network: true }));
    const [res] = await Promise.allSettled([safeHomeApi.getGroupNetworkAnalysisPolicy()]);
    if (res.status === "fulfilled") {
      setNetworkPolicy(res.value);
      setPartialError("");
    } else {
      summarizeFailures([formatSafeHomeError(res.reason, "群体网络策略读取失败")]);
    }
    loadedTabsRef.current.network = true;
    setLoadingTab((prev) => ({ ...prev, network: false }));
  }, [summarizeFailures]);

  const loadDatasetsTab = useCallback(async () => {
    setLoadingTab((prev) => ({ ...prev, datasets: true }));
    const results = await Promise.allSettled([
      safeHomeApi.listOfflineDatasetCards(),
      safeHomeApi.listOfflineBenchmarkRuns(),
      safeHomeApi.getOfflineBenchmarkConfig(),
    ]);
    const failures: string[] = [];
    if (results[0].status === "fulfilled") setCards(results[0].value.items);
    else failures.push("公开数据集");
    if (results[1].status === "fulfilled") setRuns(results[1].value.items);
    else failures.push("评测历史");
    if (results[2].status === "fulfilled") setConfig(results[2].value);

    loadedTabsRef.current.datasets = true;
    setLoadingTab((prev) => ({ ...prev, datasets: false }));
    summarizeFailures(failures);
  }, [summarizeFailures]);

  const loadBlindTab = useCallback(
    async (offsetOverride?: number) => {
      const targetOffset = offsetOverride ?? batchOffset;
      setLoadingTab((prev) => ({ ...prev, blind: true }));
      const requests: Array<Promise<unknown>> = [
        safeHomeApi.listOfflineBlindCases(targetOffset, BLIND_BATCH_LIMIT),
      ];
      if (canReview) {
        requests.push(
          safeHomeApi.getOfflineAgreement(),
          safeHomeApi.listOfflineAdjudicationQueue(),
          safeHomeApi.getOfflineSplitReport(),
        );
      }
      const results = await Promise.allSettled(requests);
      const failures: string[] = [];

      if (results[0].status === "fulfilled") {
        const blindPayload = results[0].value as {
          items: OfflineBlindCase[];
          offset: number;
          total: number;
        };
        setCases(blindPayload.items);
        setBatchOffset(blindPayload.offset);
        setTotalCases(blindPayload.total || 240);
      } else {
        failures.push("双人盲标样例");
      }

      if (canReview) {
        if (results[1]?.status === "fulfilled") {
          setAgreement(results[1].value as OfflineAgreementSummary);
        } else {
          failures.push("一致性统计");
        }
        if (results[2]?.status === "fulfilled") {
          const queuePayload = results[2].value as { items: OfflineAdjudicationQueueItem[] };
          setAdjudicationQueue(queuePayload.items);
        } else {
          failures.push("分歧裁决队列");
        }
        if (results[3]?.status === "fulfilled") {
          setSplitReport(results[3].value as OfflineSplitReport);
        } else {
          failures.push("切分防泄漏报告");
        }
      }

      loadedTabsRef.current.blind = true;
      setLoadingTab((prev) => ({ ...prev, blind: false }));
      summarizeFailures(failures);
    },
    [batchOffset, canReview, summarizeFailures],
  );

  // Initial mount: load core KPIs + Shadow tab ONLY (eliminates 15-call Promise.all bottleneck).
  useEffect(() => {
    void loadShadowAndCore();
  }, [loadShadowAndCore]);

  // Lazy load newly activated tab once.
  useEffect(() => {
    if (activeTab === "candidates" && !loadedTabsRef.current.candidates) {
      void loadCandidatesTab();
    } else if (activeTab === "network" && !loadedTabsRef.current.network) {
      void loadNetworkTab();
    } else if (activeTab === "datasets" && !loadedTabsRef.current.datasets) {
      void loadDatasetsTab();
    } else if (activeTab === "blind" && !loadedTabsRef.current.blind) {
      void loadBlindTab(0);
    }
  }, [activeTab, loadBlindTab, loadCandidatesTab, loadDatasetsTab, loadNetworkTab]);

  const refreshActiveTab = useCallback(async () => {
    setBusy(true);
    try {
      if (activeTab === "shadow") await loadShadowAndCore();
      else if (activeTab === "candidates") await loadCandidatesTab();
      else if (activeTab === "network") await loadNetworkTab();
      else if (activeTab === "datasets") await loadDatasetsTab();
      else if (activeTab === "blind") await loadBlindTab(batchOffset);
      notify("当前页签数据已刷新。", "success");
    } finally {
      setBusy(false);
    }
  }, [
    activeTab,
    batchOffset,
    loadBlindTab,
    loadCandidatesTab,
    loadDatasetsTab,
    loadNetworkTab,
    loadShadowAndCore,
    notify,
  ]);

  async function runAction(labelText: string, action: () => Promise<void>): Promise<boolean> {
    setBusy(true);
    notify(`正在执行：${labelText}...`, "info");
    try {
      await action();
      notify(`${labelText}已完成。`, "success");
      return true;
    } catch (error) {
      notify(formatSafeHomeError(error, `${labelText}失败，请稍后重试。`), "error");
      return false;
    } finally {
      setBusy(false);
    }
  }

  return (
    <section
      className="dashboardShell benchmarkWorkbench researchNotebook"
      aria-label="离线算法基准与双人盲标"
    >
      <PageHeader className="dashboardHeader">
        <div>
          <h1>离线算法基准与双人盲标</h1>
          <p className="summary">
            在脱敏合成样本上管理情感模型版本影子验证、公开数据集许可核查、群体描述网络评测及 240 例双人盲标与分歧裁决。
          </p>
        </div>
        <div className="dashboardActions">
          <a className="secondaryButton" href="/dashboard">
            返回总览
          </a>
          <button
            type="button"
            className="secondaryButton"
            disabled={busy}
            onClick={() => void refreshActiveTab()}
          >
            {busy ? "刷新中..." : "刷新"}
          </button>
          <span className="wbPill wbPill--warn">仅离线验证，不影响用户端</span>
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

      {partialError ? (
        <div className="wbInlineConfirm" role="status">
          <span>{partialError}</span>
          <button
            type="button"
            className="wbGhostBtn wbCompactBtn"
            onClick={() => setPartialError("")}
          >
            知道了
          </button>
        </div>
      ) : null}

      <div className="metricGrid wbBenchMetrics" aria-label="离线基准概况">
        <button
          type="button"
          className="metricCard wbKpiClickable"
          onClick={() => setActiveTab("blind")}
        >
          <span>合成测试样例</span>
          <strong className="wbTabular">{config?.synthetic_case_count ?? 240}</strong>
          <small className="wbMetricSub">点击进入双人盲标</small>
        </button>
        <button
          type="button"
          className="metricCard wbKpiClickable"
          onClick={() => setActiveTab("shadow")}
        >
          <span>登记模型版本</span>
          <strong className="wbTabular">{modelVersions.length}</strong>
          <small className="wbMetricSub">影子运行与上线门禁</small>
        </button>
        <button
          type="button"
          className="metricCard wbKpiClickable"
          onClick={() => setActiveTab("shadow")}
        >
          <span>待复核弃答样例</span>
          <strong className="wbTabular">{shadowQueue.length}</strong>
          <small className="wbMetricSub">影子分析未归类项</small>
        </button>
        <button
          type="button"
          className="metricCard wbKpiClickable"
          onClick={() => setActiveTab("datasets")}
        >
          <span>外部数据集登记</span>
          <strong className="wbTabular">{cards.length}</strong>
          <small className="wbMetricSub">许可核查与基准评测</small>
        </button>
      </div>

      <div className="wbToolbar wbToolbar--split">
        <div className="wbSegmented" role="tablist" aria-label="离线基准工作区页签">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "shadow"}
            className="wbSegmentedBtn"
            onClick={() => setActiveTab("shadow")}
          >
            模型影子运行
            {modelVersions.length > 0 ? (
              <span className="wbSegmentedCount wbTabular">{modelVersions.length}</span>
            ) : null}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "candidates"}
            className="wbSegmentedBtn"
            onClick={() => setActiveTab("candidates")}
          >
            候选方案与弃权策略
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "network"}
            className="wbSegmentedBtn"
            onClick={() => setActiveTab("network")}
          >
            群体描述网络分析
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "datasets"}
            className="wbSegmentedBtn"
            onClick={() => setActiveTab("datasets")}
          >
            数据集与算法评测
            {runs.length > 0 ? (
              <span className="wbSegmentedCount wbTabular">{runs.length}</span>
            ) : null}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "blind"}
            className="wbSegmentedBtn"
            onClick={() => setActiveTab("blind")}
          >
            双人盲标与裁决
            {adjudicationQueue.length > 0 ? (
              <span className="wbSegmentedCount wbTabular">{adjudicationQueue.length}</span>
            ) : null}
          </button>
        </div>
      </div>

      {activeTab === "shadow" ? (
        <BenchmarkShadowTab
          isAdmin={isAdmin}
          canReview={canReview}
          busy={busy}
          governance={governance}
          candidates={candidates}
          modelVersions={modelVersions}
          shadowRuns={shadowRuns}
          monitoring={monitoring}
          releaseGate={releaseGate}
          onRegisterModelVersion={(commit) =>
            runAction("登记模型版本", async () => {
              await safeHomeApi.registerOfflineModelVersion(commit);
              await loadShadowAndCore();
            })
          }
          onRunModelShadow={(versionId) =>
            runAction("运行只读影子分析", async () => {
              await safeHomeApi.runOfflineModelShadow(versionId);
              await loadShadowAndCore();
            })
          }
          onReplayModelShadow={(runId, versionId) =>
            runAction("回放历史运行", async () => {
              await safeHomeApi.replayOfflineModelShadow(runId, versionId);
              await loadShadowAndCore();
            })
          }
          onRunMonitorDrill={(scenario, versionId) =>
            runAction(scenario === "baseline" ? "运行基线监测" : "合成漂移演练", async () => {
              await safeHomeApi.runOfflineModelMonitorDrill(scenario, versionId);
              await loadShadowAndCore();
            })
          }
          onDegradeRuntime={() =>
            runAction("切换为只读降级", async () => {
              await safeHomeApi.applyOfflineModelRuntimeAction("readonly_degrade", {
                reason: "研究者工作台人工降级演练",
              });
              await loadShadowAndCore();
            })
          }
          onBuildReleaseGate={() =>
            runAction("生成门禁证据包", async () => {
              await safeHomeApi.buildOfflineModelReleaseGate();
              await loadShadowAndCore();
            })
          }
          onRecordExternalEvidence={(payload) =>
            runAction("登记外部人工证据", async () => {
              await safeHomeApi.recordOfflineReleaseGateEvidence(payload);
              await safeHomeApi.buildOfflineModelReleaseGate();
              await loadShadowAndCore();
            })
          }
          onNotify={notify}
        />
      ) : null}

      {activeTab === "candidates" ? (
        <BenchmarkCandidatesTab candidates={candidates} loading={loadingTab.candidates} />
      ) : null}

      {activeTab === "network" ? (
        <BenchmarkGroupNetworkTab
          policy={networkPolicy}
          report={networkReport}
          researchQuestion={researchQuestion}
          missingRate={missingRate}
          loading={loadingTab.network}
          busy={busy}
          onChangeQuestion={(value) => {
            setResearchQuestion(value);
            setNetworkReport(null);
          }}
          onChangeMissingRate={(value) => {
            setMissingRate(value);
            setNetworkReport(null);
          }}
          onRunAnalysis={() =>
            runAction("群体描述网络分析", async () => {
              setNetworkReport(null);
              const report = await safeHomeApi.analyzeGroupNetwork(
                syntheticGroupInput(researchQuestion, missingRate),
              );
              setNetworkReport(report);
            })
          }
          onNotify={notify}
        />
      ) : null}

      {activeTab === "datasets" ? (
        <BenchmarkDatasetsRunsTab
          config={config}
          cards={cards}
          runs={runs}
          isAdmin={isAdmin}
          canReview={canReview}
          busy={busy}
          loading={loadingTab.datasets}
          onSyncDatasetCards={() =>
            runAction("同步数据集登记", async () => {
              await safeHomeApi.syncOfflineDatasetCards();
              await loadDatasetsTab();
            })
          }
          onRunBenchmark={(type) =>
            runAction(type === "affect" ? "情感规则基准评测" : "网络算法基准评测", async () => {
              await safeHomeApi.runOfflineBenchmark(type);
              await loadDatasetsTab();
            })
          }
          onReviewBenchmark={(runId, payload) =>
            runAction("保存工程复核", async () => {
              await safeHomeApi.reviewOfflineBenchmark(runId, payload);
              await loadDatasetsTab();
            })
          }
          onNotify={notify}
        />
      ) : null}

      {activeTab === "blind" ? (
        <BenchmarkBlindAnnotationTab
          cases={cases}
          batchOffset={batchOffset}
          batchLimit={BLIND_BATCH_LIMIT}
          totalCases={totalCases}
          agreement={agreement}
          adjudicationQueue={adjudicationQueue}
          splitReport={splitReport}
          canReview={canReview}
          busy={busy}
          loading={loadingTab.blind}
          onChangeBatchOffset={async (nextOffset) => {
            await loadBlindTab(nextOffset);
          }}
          onSaveAnnotation={(caseId: string, payload: OfflineAnnotationInput) =>
            runAction("保存盲标结果", async () => {
              await safeHomeApi.saveOfflineAnnotation(caseId, payload);
              await loadBlindTab(batchOffset);
            })
          }
          onAdjudicateCase={(caseId, payload) =>
            runAction("保存独立裁决", async () => {
              await safeHomeApi.adjudicateOfflineCase(caseId, payload);
              await loadBlindTab(batchOffset);
            })
          }
        />
      ) : null}
    </section>
  );
}
