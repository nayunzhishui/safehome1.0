// Author: Antigravity | Date: 2026-12-14 | Tool created by Antigravity
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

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
import {
  benchmarkStatusZh,
  type BenchmarkTabKey,
  syntheticGroupInput,
} from "../components/admin/benchmarkLabels";
import {
  WbKpiCard,
  WbSegmentedTabs,
  useWorkbenchShortcuts,
  type WbSegmentedOption,
} from "../components/admin/WorkbenchPrimitives";
import { PageHeader } from "../components/WebUi";
import { AppLink } from "../router";
import { getStoredAuthUser } from "../services/authState";
import {
  benchmarkWorkbenchApi,
  DomainApiError,
  MAX_BENCHMARK_EVIDENCE_PATH_LEN,
  type BenchmarkExternalEvidenceInput,
  type BenchmarkMonitorDrillResult,
  type BenchmarkReleaseGateStatus,
  type BenchmarkRuntimeAction,
} from "../services/domains/benchmarkWorkbenchApi";

const BLIND_BATCH_LIMIT = 50;
const SHADOW_QUEUE_PAGE_SIZE = 20;
const ADMIN_REFRESH_EVENT = "safehome:admin-refresh";

interface ToastMessage {
  text: string;
  tone: "success" | "info" | "error";
}

interface StructuredErrorState {
  status: number;
  code: string;
  message: string;
}

interface ModuleFailure {
  module: string;
  status: number;
  message: string;
}

function classifyApiError(error: unknown, fallback: string): StructuredErrorState {
  if (error instanceof DomainApiError) {
    if (error.status === 401) {
      return {
        status: 401,
        code: error.code,
        message: "当前登录会话已过期或尚未认证，请重新登录后继续操作。",
      };
    }
    if (error.status === 403) {
      return {
        status: 403,
        code: error.code,
        message: error.message || "当前账号暂无离线基准工作台访问或操作权限。",
      };
    }
    return {
      status: error.status,
      code: error.code,
      message: error.message || fallback,
    };
  }
  return {
    status: 0,
    code: "unknown_error",
    message: error instanceof Error && error.message ? error.message : fallback,
  };
}

function isAbortError(error: unknown): boolean {
  return error instanceof DomainApiError && error.code === "aborted";
}

export function OfflineBenchmarkWorkbench() {
  const actor = getStoredAuthUser();
  const isAdmin = actor?.role === "admin";
  const canReview = ["supervisor", "admin"].includes(actor?.role || "");

  const [activeTab, setActiveTab] = useState<BenchmarkTabKey>("shadow");
  const [toast, setToast] = useState<ToastMessage | null>(null);
  const [authError, setAuthError] = useState<StructuredErrorState | null>(null);
  const [loadFailures, setLoadFailures] = useState<ModuleFailure[]>([]);
  const [runtimeConflictMessage, setRuntimeConflictMessage] = useState("");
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
  const [shadowQueueTotal, setShadowQueueTotal] = useState(0);
  const [shadowQueuePage, setShadowQueuePage] = useState(1);
  const [shadowQueueLoading, setShadowQueueLoading] = useState(false);
  const [monitoring, setMonitoring] = useState<OfflineModelMonitoringStatus | null>(null);
  const [releaseGate, setReleaseGate] = useState<BenchmarkReleaseGateStatus | null>(null);
  const [lastDrillOutcome, setLastDrillOutcome] = useState<BenchmarkMonitorDrillResult | null>(
    null,
  );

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
  const [runsIntegrityCounts, setRunsIntegrityCounts] = useState<{
    checked: number;
    integrity_withheld: number;
  } | null>(null);

  // Blind Annotation & Adjudication tab state
  const [cases, setCases] = useState<OfflineBlindCase[]>([]);
  const [batchOffset, setBatchOffset] = useState(0);
  const [totalCases, setTotalCases] = useState(240);
  const [agreement, setAgreement] = useState<OfflineAgreementSummary | null>(null);
  const [adjudicationQueue, setAdjudicationQueue] = useState<OfflineAdjudicationQueueItem[]>([]);
  const [splitReport, setSplitReport] = useState<OfflineSplitReport | null>(null);

  // Stale-response sequence & abort refs per tab
  const loadedTabsRef = useRef<Record<BenchmarkTabKey, boolean>>({
    shadow: false,
    candidates: false,
    network: false,
    datasets: false,
    blind: false,
  });
  const shadowSeqRef = useRef(0);
  const shadowAbortRef = useRef<AbortController | null>(null);
  const queueSeqRef = useRef(0);
  const queueAbortRef = useRef<AbortController | null>(null);
  const candidatesSeqRef = useRef(0);
  const candidatesAbortRef = useRef<AbortController | null>(null);
  const networkSeqRef = useRef(0);
  const networkAbortRef = useRef<AbortController | null>(null);
  const datasetsSeqRef = useRef(0);
  const datasetsAbortRef = useRef<AbortController | null>(null);
  const blindSeqRef = useRef(0);
  const blindAbortRef = useRef<AbortController | null>(null);

  const shadowQueuePageRef = useRef(shadowQueuePage);
  shadowQueuePageRef.current = shadowQueuePage;

  const notify = useCallback((text: string, tone: ToastMessage["tone"] = "success") => {
    setToast({ text, tone });
  }, []);

  useEffect(() => {
    if (!toast || toast.tone === "error") return;
    const timer = window.setTimeout(() => setToast(null), 4200);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const applyFailures = useCallback((failures: ModuleFailure[]) => {
    const blocking = failures.find((item) => item.status === 401 || item.status === 403);
    if (blocking) {
      setAuthError({
        status: blocking.status,
        code: blocking.status === 401 ? "unauthorized" : "forbidden",
        message: blocking.message,
      });
    } else {
      setAuthError(null);
    }
    setLoadFailures(failures);
  }, []);

  const loadShadowAndCore = useCallback(
    async (queuePageOverride?: number): Promise<boolean> => {
      const targetQueuePage = queuePageOverride ?? shadowQueuePageRef.current;
      const reqSeq = ++shadowSeqRef.current;
      shadowAbortRef.current?.abort();
      const controller = new AbortController();
      shadowAbortRef.current = controller;

      setLoadingTab((prev) => ({ ...prev, shadow: true }));
      const results = await Promise.allSettled([
        benchmarkWorkbenchApi.getConfig({ signal: controller.signal }),
        benchmarkWorkbenchApi.getAnnotationGovernance({ signal: controller.signal }),
        benchmarkWorkbenchApi.listModelVersions({ signal: controller.signal }),
        benchmarkWorkbenchApi.listModelShadowRuns({ signal: controller.signal }),
        benchmarkWorkbenchApi.listReviewQueue(
          {
            offset: (targetQueuePage - 1) * SHADOW_QUEUE_PAGE_SIZE,
            limit: SHADOW_QUEUE_PAGE_SIZE,
          },
          { signal: controller.signal },
        ),
        benchmarkWorkbenchApi.getMonitoring({ signal: controller.signal }),
        benchmarkWorkbenchApi.getReleaseGate({ signal: controller.signal }),
        benchmarkWorkbenchApi.listDatasetCards({ signal: controller.signal }),
      ]);

      if (reqSeq !== shadowSeqRef.current) return false;
      if (results.every((item) => item.status === "rejected" && isAbortError(item.reason))) {
        return false;
      }

      const failures: ModuleFailure[] = [];
      const recordFailure = (module: string, reason: unknown) => {
        if (isAbortError(reason)) return;
        const classified = classifyApiError(reason, `${module}读取失败`);
        failures.push({ module, status: classified.status, message: classified.message });
      };

      if (results[0].status === "fulfilled") {
        setConfig(results[0].value);
      } else {
        setConfig(null);
        recordFailure("基准配置", results[0].reason);
      }

      if (results[1].status === "fulfilled") {
        setGovernance(results[1].value);
      } else {
        setGovernance(null);
        recordFailure("标注治理", results[1].reason);
      }

      if (results[2].status === "fulfilled") {
        setModelVersions(results[2].value.items);
      } else {
        setModelVersions([]);
        recordFailure("模型版本", results[2].reason);
      }

      if (results[3].status === "fulfilled") {
        setShadowRuns(results[3].value.items);
      } else {
        setShadowRuns([]);
        recordFailure("影子运行", results[3].reason);
      }

      if (results[4].status === "fulfilled") {
        setShadowQueue(results[4].value.items);
        setShadowQueueTotal(Number(results[4].value.total ?? results[4].value.items.length));
      } else {
        setShadowQueue([]);
        setShadowQueueTotal(0);
        recordFailure("弃答复核队列", results[4].reason);
      }

      if (results[5].status === "fulfilled") {
        setMonitoring(results[5].value);
        setRuntimeConflictMessage("");
      } else {
        setMonitoring(null);
        recordFailure("监测状态", results[5].reason);
      }

      if (results[6].status === "fulfilled") {
        setReleaseGate(results[6].value);
      } else {
        setReleaseGate(null);
        recordFailure("上线门禁", results[6].reason);
      }

      if (results[7].status === "fulfilled") {
        setCards(results[7].value.items);
      } else {
        setCards([]);
        recordFailure("数据集许可卡", results[7].reason);
      }

      loadedTabsRef.current.shadow = true;
      setLoadingTab((prev) => ({ ...prev, shadow: false }));
      applyFailures(failures);
      return failures.length === 0;
    },
    [applyFailures],
  );

  const loadShadowQueuePage = useCallback(
    async (nextPage: number) => {
      const reqSeq = ++queueSeqRef.current;
      queueAbortRef.current?.abort();
      const controller = new AbortController();
      queueAbortRef.current = controller;

      setShadowQueuePage(nextPage);
      setShadowQueueLoading(true);
      try {
        const res = await benchmarkWorkbenchApi.listReviewQueue(
          {
            offset: (nextPage - 1) * SHADOW_QUEUE_PAGE_SIZE,
            limit: SHADOW_QUEUE_PAGE_SIZE,
          },
          { signal: controller.signal },
        );
        if (reqSeq !== queueSeqRef.current) return;
        setShadowQueue(res.items);
        setShadowQueueTotal(Number(res.total ?? res.items.length));
      } catch (caught) {
        if (isAbortError(caught)) return;
        if (reqSeq !== queueSeqRef.current) return;
        const classified = classifyApiError(caught, "弃答复核队列翻页失败");
        setShadowQueue([]);
        if (classified.status === 401 || classified.status === 403) {
          setAuthError(classified);
        }
        notify(`弃答复核队列读取失败：${classified.message}`, "error");
      } finally {
        if (reqSeq === queueSeqRef.current) {
          setShadowQueueLoading(false);
        }
      }
    },
    [notify],
  );

  const loadCandidatesTab = useCallback(async (): Promise<boolean> => {
    const reqSeq = ++candidatesSeqRef.current;
    candidatesAbortRef.current?.abort();
    const controller = new AbortController();
    candidatesAbortRef.current = controller;

    setLoadingTab((prev) => ({ ...prev, candidates: true }));
    try {
      const data = await benchmarkWorkbenchApi.getModelCandidates({ signal: controller.signal });
      if (reqSeq !== candidatesSeqRef.current) return false;
      setCandidates(data);
      applyFailures([]);
      loadedTabsRef.current.candidates = true;
      return true;
    } catch (caught) {
      if (isAbortError(caught)) return false;
      if (reqSeq !== candidatesSeqRef.current) return false;
      setCandidates(null);
      const classified = classifyApiError(caught, "候选方案读取失败");
      applyFailures([{ module: "候选方案与弃权策略", status: classified.status, message: classified.message }]);
      return false;
    } finally {
      if (reqSeq === candidatesSeqRef.current) {
        setLoadingTab((prev) => ({ ...prev, candidates: false }));
      }
    }
  }, [applyFailures]);

  const loadNetworkTab = useCallback(async (): Promise<boolean> => {
    const reqSeq = ++networkSeqRef.current;
    networkAbortRef.current?.abort();
    const controller = new AbortController();
    networkAbortRef.current = controller;

    setLoadingTab((prev) => ({ ...prev, network: true }));
    try {
      const data = await benchmarkWorkbenchApi.getNetworkPolicy({ signal: controller.signal });
      if (reqSeq !== networkSeqRef.current) return false;
      setNetworkPolicy(data);
      applyFailures([]);
      loadedTabsRef.current.network = true;
      return true;
    } catch (caught) {
      if (isAbortError(caught)) return false;
      if (reqSeq !== networkSeqRef.current) return false;
      setNetworkPolicy(null);
      const classified = classifyApiError(caught, "群体网络策略读取失败");
      applyFailures([{ module: "群体描述网络分析", status: classified.status, message: classified.message }]);
      return false;
    } finally {
      if (reqSeq === networkSeqRef.current) {
        setLoadingTab((prev) => ({ ...prev, network: false }));
      }
    }
  }, [applyFailures]);

  const loadDatasetsTab = useCallback(async (): Promise<boolean> => {
    const reqSeq = ++datasetsSeqRef.current;
    datasetsAbortRef.current?.abort();
    const controller = new AbortController();
    datasetsAbortRef.current = controller;

    setLoadingTab((prev) => ({ ...prev, datasets: true }));
    const results = await Promise.allSettled([
      benchmarkWorkbenchApi.listDatasetCards({ signal: controller.signal }),
      benchmarkWorkbenchApi.listBenchmarkRuns({ signal: controller.signal }),
      benchmarkWorkbenchApi.getConfig({ signal: controller.signal }),
    ]);

    if (reqSeq !== datasetsSeqRef.current) return false;
    if (results.every((item) => item.status === "rejected" && isAbortError(item.reason))) {
      return false;
    }

    const failures: ModuleFailure[] = [];
    const recordFailure = (module: string, reason: unknown) => {
      if (isAbortError(reason)) return;
      const classified = classifyApiError(reason, `${module}读取失败`);
      failures.push({ module, status: classified.status, message: classified.message });
    };

    if (results[0].status === "fulfilled") {
      setCards(results[0].value.items);
    } else {
      setCards([]);
      recordFailure("公开数据集许可卡", results[0].reason);
    }

    if (results[1].status === "fulfilled") {
      setRuns(results[1].value.items);
      setRunsIntegrityCounts(results[1].value.counts || null);
    } else {
      setRuns([]);
      setRunsIntegrityCounts(null);
      recordFailure("基准评测历史", results[1].reason);
    }

    if (results[2].status === "fulfilled") {
      setConfig(results[2].value);
    } else {
      recordFailure("基准配置", results[2].reason);
    }

    loadedTabsRef.current.datasets = true;
    setLoadingTab((prev) => ({ ...prev, datasets: false }));
    applyFailures(failures);
    return failures.length === 0;
  }, [applyFailures]);

  const loadBlindTab = useCallback(
    async (offsetOverride?: number): Promise<boolean> => {
      const targetOffset = offsetOverride ?? batchOffset;
      const reqSeq = ++blindSeqRef.current;
      blindAbortRef.current?.abort();
      const controller = new AbortController();
      blindAbortRef.current = controller;

      setLoadingTab((prev) => ({ ...prev, blind: true }));
      const requests: Array<Promise<unknown>> = [
        benchmarkWorkbenchApi.listBlindCases(targetOffset, BLIND_BATCH_LIMIT, {
          signal: controller.signal,
        }),
      ];
      if (canReview) {
        requests.push(
          benchmarkWorkbenchApi.getAgreement({ signal: controller.signal }),
          benchmarkWorkbenchApi.listAdjudicationQueue({ signal: controller.signal }),
          benchmarkWorkbenchApi.getSplitReport({ signal: controller.signal }),
        );
      }
      const results = await Promise.allSettled(requests);

      if (reqSeq !== blindSeqRef.current) return false;
      if (results.every((item) => item.status === "rejected" && isAbortError(item.reason))) {
        return false;
      }

      const failures: ModuleFailure[] = [];
      const recordFailure = (module: string, reason: unknown) => {
        if (isAbortError(reason)) return;
        const classified = classifyApiError(reason, `${module}读取失败`);
        failures.push({ module, status: classified.status, message: classified.message });
      };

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
        setCases([]);
        recordFailure("双人盲标样例", results[0].reason);
      }

      if (canReview) {
        if (results[1]?.status === "fulfilled") {
          setAgreement(results[1].value as OfflineAgreementSummary);
        } else if (results[1]) {
          setAgreement(null);
          recordFailure("一致性统计", results[1].reason);
        }
        if (results[2]?.status === "fulfilled") {
          const queuePayload = results[2].value as { items: OfflineAdjudicationQueueItem[] };
          setAdjudicationQueue(queuePayload.items);
        } else if (results[2]) {
          setAdjudicationQueue([]);
          recordFailure("分歧裁决队列", results[2].reason);
        }
        if (results[3]?.status === "fulfilled") {
          setSplitReport(results[3].value as OfflineSplitReport);
        } else if (results[3]) {
          setSplitReport(null);
          recordFailure("切分防泄漏报告", results[3].reason);
        }
      }

      loadedTabsRef.current.blind = true;
      setLoadingTab((prev) => ({ ...prev, blind: false }));
      applyFailures(failures);
      return failures.length === 0;
    },
    [applyFailures, batchOffset, canReview],
  );

  // Initial mount: load core KPIs + Shadow tab ONLY.
  useEffect(() => {
    void loadShadowAndCore(1);
    return () => {
      shadowAbortRef.current?.abort();
      queueAbortRef.current?.abort();
      candidatesAbortRef.current?.abort();
      networkAbortRef.current?.abort();
      datasetsAbortRef.current?.abort();
      blindAbortRef.current?.abort();
    };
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

  const refreshActiveTab = useCallback(
    async (showFeedback = true) => {
      setBusy(true);
      try {
        let ok = false;
        if (activeTab === "shadow") ok = await loadShadowAndCore();
        else if (activeTab === "candidates") ok = await loadCandidatesTab();
        else if (activeTab === "network") ok = await loadNetworkTab();
        else if (activeTab === "datasets") ok = await loadDatasetsTab();
        else if (activeTab === "blind") ok = await loadBlindTab(batchOffset);

        if (showFeedback) {
          if (ok) {
            notify("当前页签数据已刷新。", "success");
          } else {
            notify("刷新未完全成功，请查看上方错误详情并重试。", "error");
          }
        }
      } finally {
        setBusy(false);
      }
    },
    [
      activeTab,
      batchOffset,
      loadBlindTab,
      loadCandidatesTab,
      loadDatasetsTab,
      loadNetworkTab,
      loadShadowAndCore,
      notify,
    ],
  );

  useEffect(() => {
    const onGlobalRefresh = () => {
      void refreshActiveTab(false);
    };
    window.addEventListener(ADMIN_REFRESH_EVENT, onGlobalRefresh);
    return () => window.removeEventListener(ADMIN_REFRESH_EVENT, onGlobalRefresh);
  }, [refreshActiveTab]);

  useWorkbenchShortcuts({
    enabled: true,
    onEscape: () => setToast(null),
  });

  async function runAction(labelText: string, action: () => Promise<void>): Promise<boolean> {
    setBusy(true);
    notify(`正在执行：${labelText}...`, "info");
    try {
      await action();
      notify(`${labelText}已完成。`, "success");
      return true;
    } catch (caught) {
      const classified = classifyApiError(caught, `${labelText}失败，请稍后重试。`);
      if (classified.status === 401 || classified.status === 403) {
        setAuthError(classified);
      }
      notify(classified.message, "error");
      return false;
    } finally {
      setBusy(false);
    }
  }

  const handleRunMonitorDrill = useCallback(
    async (
      scenario: "baseline" | "abstention_spike",
      versionId: string,
    ): Promise<BenchmarkMonitorDrillResult | null> => {
      setBusy(true);
      notify(
        scenario === "baseline" ? "正在执行基线监测..." : "正在执行合成漂移演练...",
        "info",
      );
      try {
        const result = await benchmarkWorkbenchApi.runMonitorDrill(scenario, versionId);
        setLastDrillOutcome(result);
        setRuntimeConflictMessage("");
        await loadShadowAndCore();
        if (result.gate_status === "red_stopped" || result.runtime_control.mode === "off") {
          notify(
            `漂移演练已触发红色停用（运行态已切换为 off，控制版本 v${result.runtime_control.version}），新影子分析已暂停。`,
            "error",
          );
        } else if (result.gate_status === "yellow_review") {
          notify(
            `演练已触发黄色复核提醒（运行态切换为只读降级，控制版本 v${result.runtime_control.version}）。`,
            "info",
          );
        } else {
          notify("基线监测已完成，各项合成指标均处于正常阈值内。", "success");
        }
        return result;
      } catch (caught) {
        const classified = classifyApiError(caught, "监测演练执行失败，请稍后重试。");
        if (classified.status === 401 || classified.status === 403) {
          setAuthError(classified);
        }
        notify(classified.message, "error");
        return null;
      } finally {
        setBusy(false);
      }
    },
    [loadShadowAndCore, notify],
  );

  const handleApplyRuntimeAction = useCallback(
    async (
      action: BenchmarkRuntimeAction,
      payload: { reason: string; expected_version: number; model_version_id?: string },
    ): Promise<boolean> => {
      setBusy(true);
      setRuntimeConflictMessage("");
      notify("正在提交运行控制变更...", "info");
      try {
        const control = await benchmarkWorkbenchApi.applyRuntimeAction(action, payload);
        setLastDrillOutcome(null);
        await loadShadowAndCore();
        notify(
          `运行态已更新为「${benchmarkStatusZh(control.mode)}」（版本 v${control.version}）。`,
          control.mode === "off" ? "info" : "success",
        );
        return true;
      } catch (caught) {
        const classified = classifyApiError(caught, "运行控制操作失败，请稍后重试。");
        if (classified.status === 401 || classified.status === 403) {
          setAuthError(classified);
        } else if (classified.status === 409) {
          setRuntimeConflictMessage(
            `${classified.message}（提交时预期版本 v${payload.expected_version}，请刷新最新运行态后再确认操作。）`,
          );
        }
        notify(classified.message, "error");
        return false;
      } finally {
        setBusy(false);
      }
    },
    [loadShadowAndCore, notify],
  );

  const handleRefreshMonitoring = useCallback(async () => {
    setRuntimeConflictMessage("");
    await loadShadowAndCore();
  }, [loadShadowAndCore]);

  const tabOptions = useMemo<ReadonlyArray<WbSegmentedOption<BenchmarkTabKey>>>(
    () => [
      {
        value: "shadow",
        label: "模型影子运行",
        count: modelVersions.length > 0 ? modelVersions.length : undefined,
        tone: monitoring?.runtime_control.mode === "off" ? "danger" : undefined,
      },
      { value: "candidates", label: "候选方案与弃权策略" },
      { value: "network", label: "群体描述网络分析" },
      {
        value: "datasets",
        label: "数据集与算法评测",
        count: runs.length > 0 ? runs.length : undefined,
        tone:
          runsIntegrityCounts && runsIntegrityCounts.integrity_withheld > 0 ? "danger" : undefined,
      },
      {
        value: "blind",
        label: "双人盲标与裁决",
        count: adjudicationQueue.length > 0 ? adjudicationQueue.length : undefined,
      },
    ],
    [
      adjudicationQueue.length,
      modelVersions.length,
      monitoring?.runtime_control.mode,
      runs.length,
      runsIntegrityCounts,
    ],
  );

  const runtimeMode = monitoring?.runtime_control.mode || "shadow";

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
          <AppLink className="secondaryButton" to="/dashboard">
            返回总览
          </AppLink>
          <button
            type="button"
            className="secondaryButton"
            disabled={busy}
            onClick={() => void refreshActiveTab(true)}
          >
            {busy ? "刷新中..." : "刷新"}
          </button>
          <span className="wbPill wbPill--warn">仅离线验证，不影响用户端</span>
        </div>
      </PageHeader>

      {authError ? (
        <div className="wbToast wbToast--error" role="alert">
          <div className="wbDetailBlock">
            <strong>{authError.status === 401 ? "登录状态已失效" : "权限边界提示"}</strong>
            <p className="wbMutedNote">{authError.message}</p>
            <div className="wbPillGroup">
              {authError.status === 401 ? (
                <AppLink className="primaryButton" to="/login">
                  前往重新登录
                </AppLink>
              ) : (
                <AppLink className="secondaryButton" to="/dashboard">
                  返回工作台总览
                </AppLink>
              )}
            </div>
          </div>
        </div>
      ) : null}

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

      {!authError && loadFailures.length > 0 ? (
        <div className="wbToast wbToast--error" role="alert">
          <div className="wbDetailBlock">
            <strong>
              部分离线基准模块加载失败（{loadFailures.length} 项），对应模块的陈旧数据已清空
            </strong>
            <p className="wbMutedNote">
              {loadFailures.map((item) => `${item.module}：${item.message}`).join("；")}
            </p>
            <div className="wbActionRow">
              <button
                type="button"
                className="secondaryButton wbCompactBtn"
                disabled={busy}
                onClick={() => void refreshActiveTab(true)}
              >
                重新加载当前页签
              </button>
            </div>
          </div>
        </div>
      ) : null}

      <div className="wbKpiStrip wbKpiStrip--4" aria-label="离线基准概况">
        <WbKpiCard
          label="合成测试样例"
          value={config?.synthetic_case_count ?? 240}
          meta="点击进入双人盲标"
          tone="default"
          active={activeTab === "blind"}
          onClick={() => setActiveTab("blind")}
        />
        <WbKpiCard
          label="登记模型版本"
          value={modelVersions.length}
          badge={monitoring ? benchmarkStatusZh(runtimeMode) : undefined}
          tone={
            runtimeMode === "off"
              ? "danger"
              : runtimeMode === "readonly_degraded"
                ? "warn"
                : "teal"
          }
          meta={
            releaseGate?.gate_state === "stale"
              ? "上线门禁历史包已失效，需重新生成"
              : "影子运行与上线门禁"
          }
          active={activeTab === "shadow"}
          onClick={() => setActiveTab("shadow")}
        />
        <WbKpiCard
          label="待复核弃答样例"
          value={shadowQueueTotal}
          tone={shadowQueueTotal > 0 ? "warn" : "default"}
          meta="服务端累计待复核（点击查看明细）"
          onClick={() => {
            setActiveTab("shadow");
            window.requestAnimationFrame(() => {
              document
                .getElementById("shadow-review-queue-section")
                ?.scrollIntoView({ behavior: "smooth", block: "start" });
            });
          }}
        />
        <WbKpiCard
          label="外部数据集登记"
          value={cards.length}
          badge={
            runsIntegrityCounts && runsIntegrityCounts.integrity_withheld > 0
              ? `异常隐藏 ${runsIntegrityCounts.integrity_withheld}`
              : undefined
          }
          tone={
            runsIntegrityCounts && runsIntegrityCounts.integrity_withheld > 0
              ? "danger"
              : "default"
          }
          meta="许可核查与基准评测"
          active={activeTab === "datasets"}
          onClick={() => setActiveTab("datasets")}
        />
      </div>

      <div className="wbToolbar wbToolbar--split">
        <WbSegmentedTabs
          options={tabOptions}
          value={activeTab}
          onChange={setActiveTab}
          ariaLabel="离线基准工作区页签"
          layoutId="offline-benchmark-main-tabs"
        />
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
          shadowQueue={shadowQueue}
          shadowQueueTotal={shadowQueueTotal}
          shadowQueuePage={shadowQueuePage}
          shadowQueuePageSize={SHADOW_QUEUE_PAGE_SIZE}
          shadowQueueLoading={shadowQueueLoading}
          monitoring={monitoring}
          releaseGate={releaseGate}
          lastDrillOutcome={lastDrillOutcome}
          runtimeConflictMessage={runtimeConflictMessage}
          onChangeShadowQueuePage={(nextPage) => void loadShadowQueuePage(nextPage)}
          onRegisterModelVersion={(commit) =>
            runAction("登记模型版本", async () => {
              await benchmarkWorkbenchApi.registerModelVersion(commit);
              await loadShadowAndCore();
            })
          }
          onRunModelShadow={(versionId) =>
            runAction("运行只读影子分析", async () => {
              await benchmarkWorkbenchApi.runModelShadow(versionId);
              await loadShadowAndCore(1);
            })
          }
          onReplayModelShadow={(runId, versionId) =>
            runAction("回放历史运行", async () => {
              await benchmarkWorkbenchApi.replayModelShadow(runId, versionId);
              await loadShadowAndCore(1);
            })
          }
          onRunMonitorDrill={handleRunMonitorDrill}
          onApplyRuntimeAction={handleApplyRuntimeAction}
          onRefreshMonitoring={handleRefreshMonitoring}
          onBuildReleaseGate={() =>
            runAction("生成门禁证据包", async () => {
              await benchmarkWorkbenchApi.buildReleaseGate();
              await loadShadowAndCore();
            })
          }
          onRecordExternalEvidence={(payload: BenchmarkExternalEvidenceInput) =>
            runAction("登记外部人工证据", async () => {
              await benchmarkWorkbenchApi.recordReleaseGateEvidence(payload);
              await benchmarkWorkbenchApi.buildReleaseGate();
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
              const report = await benchmarkWorkbenchApi.analyzeGroupNetwork(
                syntheticGroupInput(researchQuestion, missingRate),
              );
              setNetworkReport(report);
            })
          }
          onNotify={notify}
        />
      ) : null}

      {activeTab === "datasets" ? (
        <div className="wbBenchStack">
          {runsIntegrityCounts && runsIntegrityCounts.integrity_withheld > 0 ? (
            <div className="wbToast wbToast--error" role="alert">
              <div className="wbDetailBlock">
                <strong>评测历史完整性异常提示</strong>
                <p className="wbMutedNote wbTabular">
                  已核验最近 {runsIntegrityCounts.checked} 条评测记录，其中{" "}
                  {runsIntegrityCounts.integrity_withheld}{" "}
                  条因哈希或边界校验未通过已被隐藏，未在下方评测历史中展示，请核查数据库或归档记录。
                </p>
              </div>
            </div>
          ) : null}

          {canReview ? (
            <div className="wbReadonlyNotice" role="note">
              工程复核填写约束：证据路径须不超过 {MAX_BENCHMARK_EVIDENCE_PATH_LEN}{" "}
              个字符（数据库列宽上限）且不得包含相对路径跳跃符（..）。
            </div>
          ) : null}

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
                await benchmarkWorkbenchApi.syncDatasetCards();
                await loadDatasetsTab();
              })
            }
            onRunBenchmark={(type) =>
              runAction(type === "affect" ? "情感规则基准评测" : "网络算法基准评测", async () => {
                await benchmarkWorkbenchApi.runBenchmark(type);
                await loadDatasetsTab();
              })
            }
            onReviewBenchmark={(runId, payload) => {
              const trimmedPath = payload.evidence_path.trim();
              if (trimmedPath.length > MAX_BENCHMARK_EVIDENCE_PATH_LEN) {
                notify(
                  `证据路径长度（${trimmedPath.length} 字符）超过 ${MAX_BENCHMARK_EVIDENCE_PATH_LEN} 字符上限，请缩短后重试。`,
                  "error",
                );
                return Promise.resolve(false);
              }
              return runAction("保存工程复核", async () => {
                await benchmarkWorkbenchApi.reviewBenchmark(runId, {
                  ...payload,
                  evidence_path: trimmedPath,
                });
                await loadDatasetsTab();
              });
            }}
            onNotify={notify}
          />
        </div>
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
              await benchmarkWorkbenchApi.saveAnnotation(caseId, payload);
              await loadBlindTab(batchOffset);
            })
          }
          onAdjudicateCase={(caseId, payload) =>
            runAction("保存独立裁决", async () => {
              await benchmarkWorkbenchApi.adjudicateCase(caseId, payload);
              await loadBlindTab(batchOffset);
            })
          }
        />
      ) : null}
    </section>
  );
}
