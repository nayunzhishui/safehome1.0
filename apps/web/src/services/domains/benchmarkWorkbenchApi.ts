// Author: Antigravity | Date: 2026-12-14 | Tool created by Antigravity
import type {
  AffectModelCandidateRegistry,
  GroupNetworkAnalysisInput,
  GroupNetworkAnalysisReport,
  GroupNetworkAnalysisPolicy,
  OfflineAdjudicationQueueItem,
  OfflineAgreementSummary,
  OfflineAnnotationGovernance,
  OfflineAnnotationInput,
  OfflineBenchmarkConfig,
  OfflineBenchmarkRun,
  OfflineBlindCase,
  OfflineDatasetCard,
  OfflineModelMonitorRun,
  OfflineModelMonitoringStatus,
  OfflineModelReleaseGateRun,
  OfflineModelReleaseGateStatus,
  OfflineModelReviewQueueItem,
  OfflineModelRuntimeControl,
  OfflineModelShadowRun,
  OfflineModelVersion,
  OfflineSplitReport,
} from "../../../../../shared/types/api";
import { DomainApiError, requestDomainJson } from "./httpClient";

export { DomainApiError };

export type ReleaseGateState = "not_generated" | "stale" | "ready";
export type BenchmarkRuntimeAction =
  | "model_rollback"
  | "threshold_rollback"
  | "readonly_degrade"
  | "full_disable";

export type BenchmarkReleaseGateStatus = OfflineModelReleaseGateStatus & {
  gate_state?: ReleaseGateState;
  stale_reason?: string | null;
};

export interface BenchmarkRunListResponse {
  items: OfflineBenchmarkRun[];
  count: number;
  counts?: {
    checked: number;
    integrity_withheld: number;
  };
}

export interface BenchmarkReviewQueueResponse {
  items: OfflineModelReviewQueueItem[];
  total: number;
  offset: number;
  limit: number;
  raw_text_included: false;
  participant_identifiers_included: false;
}

export type BenchmarkMonitorDrillResult = OfflineModelMonitorRun & {
  runtime_control: OfflineModelRuntimeControl;
  boundary_notice: string;
};

export interface BenchmarkRuntimeActionInput {
  reason: string;
  expected_version?: number;
  model_version_id?: string;
  threshold_hash?: string;
}

export interface BenchmarkExternalEvidenceInput {
  gate_id: string;
  evidence_hash: string;
  evidence_type: string;
  signer_name: string;
  source_environment: string;
  notes?: string;
  simulated_agent: false;
}

export interface BenchmarkReviewRunInput {
  decision: "engineering_reviewed" | "changes_required" | "stop";
  evidence_path: string;
  notes?: string;
}

export const BENCHMARK_MYSQL_MAX_VARCHAR = 191;
export const MAX_BENCHMARK_EVIDENCE_PATH_LEN = 191;
export const MAX_BENCHMARK_DISABLE_REASON_LEN = 191;
export const MIN_BENCHMARK_REASON_LEN = 5;

export function getRuntimeActionReasonMaxLen(action: BenchmarkRuntimeAction): number {
  return Math.max(MIN_BENCHMARK_REASON_LEN, BENCHMARK_MYSQL_MAX_VARCHAR - action.length - 1);
}

const BASE_PATH = "/api/research/benchmarks";

function buildQuery(params: Record<string, string | number | undefined | null>): string {
  const sp = new URLSearchParams();
  Object.entries(params).forEach(([key, value]) => {
    if (value === undefined || value === null || value === "") return;
    sp.set(key, String(value));
  });
  const text = sp.toString();
  return text ? `?${text}` : "";
}

function clampInt(value: number | undefined, fallback: number, min: number, max: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, Math.trunc(value)));
}

export const benchmarkWorkbenchApi = {
  getConfig(options: { signal?: AbortSignal } = {}): Promise<OfflineBenchmarkConfig> {
    return requestDomainJson<OfflineBenchmarkConfig>(`${BASE_PATH}/config`, {
      signal: options.signal,
      fallbackMessage: "基准运行配置读取失败。",
    });
  },

  getAnnotationGovernance(
    options: { signal?: AbortSignal } = {},
  ): Promise<OfflineAnnotationGovernance> {
    return requestDomainJson<OfflineAnnotationGovernance>(`${BASE_PATH}/annotation-governance`, {
      signal: options.signal,
      fallbackMessage: "标注治理规范读取失败。",
    });
  },

  getModelCandidates(
    options: { signal?: AbortSignal } = {},
  ): Promise<AffectModelCandidateRegistry> {
    return requestDomainJson<AffectModelCandidateRegistry>(`${BASE_PATH}/model-candidates`, {
      signal: options.signal,
      fallbackMessage: "候选模型方案读取失败。",
    });
  },

  getNetworkPolicy(options: { signal?: AbortSignal } = {}): Promise<GroupNetworkAnalysisPolicy> {
    return requestDomainJson<GroupNetworkAnalysisPolicy>(`${BASE_PATH}/network-policy`, {
      signal: options.signal,
      fallbackMessage: "群体描述网络策略读取失败。",
    });
  },

  analyzeGroupNetwork(input: GroupNetworkAnalysisInput): Promise<GroupNetworkAnalysisReport> {
    return requestDomainJson<GroupNetworkAnalysisReport>(`${BASE_PATH}/network/analyze`, {
      method: "POST",
      body: input,
      fallbackMessage: "群体描述网络分析执行失败。",
    });
  },

  syncDatasetCards(): Promise<{
    registry_version: string;
    card_count: number;
    external_downloaded: false;
  }> {
    return requestDomainJson(`${BASE_PATH}/dataset-cards/sync`, {
      method: "POST",
      fallbackMessage: "同步外部数据集登记失败。",
    });
  },

  listDatasetCards(
    options: { signal?: AbortSignal } = {},
  ): Promise<{ items: OfflineDatasetCard[] }> {
    return requestDomainJson<{ items: OfflineDatasetCard[] }>(`${BASE_PATH}/dataset-cards`, {
      signal: options.signal,
      fallbackMessage: "数据集许可卡读取失败。",
    });
  },

  listBenchmarkRuns(options: { signal?: AbortSignal } = {}): Promise<BenchmarkRunListResponse> {
    return requestDomainJson<BenchmarkRunListResponse>(`${BASE_PATH}/runs`, {
      signal: options.signal,
      fallbackMessage: "基准评测历史读取失败。",
    });
  },

  runBenchmark(type: "affect" | "network"): Promise<OfflineBenchmarkRun> {
    return requestDomainJson<OfflineBenchmarkRun>(`${BASE_PATH}/runs/${type}`, {
      method: "POST",
      fallbackMessage: "基准评测执行失败。",
    });
  },

  reviewBenchmark(
    runId: string,
    input: BenchmarkReviewRunInput,
  ): Promise<Record<string, unknown>> {
    return requestDomainJson<Record<string, unknown>>(
      `${BASE_PATH}/runs/${encodeURIComponent(runId)}/reviews`,
      {
        method: "POST",
        body: input,
        fallbackMessage: "保存工程复核失败。",
      },
    );
  },

  registerModelVersion(codeCommit: string): Promise<OfflineModelVersion> {
    return requestDomainJson<OfflineModelVersion>(`${BASE_PATH}/model-versions`, {
      method: "POST",
      body: { code_commit: codeCommit },
      fallbackMessage: "登记模型版本失败。",
    });
  },

  listModelVersions(
    options: { signal?: AbortSignal } = {},
  ): Promise<{ items: OfflineModelVersion[]; boundary_notice: string }> {
    return requestDomainJson<{ items: OfflineModelVersion[]; boundary_notice: string }>(
      `${BASE_PATH}/model-versions`,
      {
        signal: options.signal,
        fallbackMessage: "模型版本列表读取失败。",
      },
    );
  },

  runModelShadow(modelVersionId: string): Promise<OfflineModelShadowRun> {
    return requestDomainJson<OfflineModelShadowRun>(`${BASE_PATH}/shadow-runs`, {
      method: "POST",
      body: { model_version_id: modelVersionId },
      fallbackMessage: "运行只读影子分析失败。",
    });
  },

  replayModelShadow(runId: string, modelVersionId: string): Promise<OfflineModelShadowRun> {
    return requestDomainJson<OfflineModelShadowRun>(
      `${BASE_PATH}/shadow-runs/${encodeURIComponent(runId)}/replay`,
      {
        method: "POST",
        body: { model_version_id: modelVersionId },
        fallbackMessage: "历史影子运行回放失败。",
      },
    );
  },

  listModelShadowRuns(
    options: { signal?: AbortSignal } = {},
  ): Promise<{ items: OfflineModelShadowRun[] }> {
    return requestDomainJson<{ items: OfflineModelShadowRun[] }>(`${BASE_PATH}/shadow-runs`, {
      signal: options.signal,
      fallbackMessage: "影子运行历史读取失败。",
    });
  },

  listReviewQueue(
    params: { offset?: number; limit?: number } = {},
    options: { signal?: AbortSignal } = {},
  ): Promise<BenchmarkReviewQueueResponse> {
    const query = buildQuery({
      offset: clampInt(params.offset, 0, 0, 1000000),
      limit: clampInt(params.limit, 20, 1, 200),
    });
    return requestDomainJson<BenchmarkReviewQueueResponse>(
      `${BASE_PATH}/shadow-review-queue${query}`,
      {
        signal: options.signal,
        fallbackMessage: "弃答复核队列读取失败。",
      },
    );
  },

  getMonitoring(options: { signal?: AbortSignal } = {}): Promise<OfflineModelMonitoringStatus> {
    return requestDomainJson<OfflineModelMonitoringStatus>(`${BASE_PATH}/monitoring`, {
      signal: options.signal,
      fallbackMessage: "运行态监测状态读取失败。",
    });
  },

  runMonitorDrill(
    scenario: string,
    modelVersionId?: string,
  ): Promise<BenchmarkMonitorDrillResult> {
    return requestDomainJson<BenchmarkMonitorDrillResult>(`${BASE_PATH}/monitoring/drills`, {
      method: "POST",
      body: { scenario, model_version_id: modelVersionId || undefined },
      fallbackMessage: "监测演练执行失败。",
    });
  },

  applyRuntimeAction(
    action: BenchmarkRuntimeAction,
    input: BenchmarkRuntimeActionInput,
  ): Promise<OfflineModelRuntimeControl> {
    return requestDomainJson<OfflineModelRuntimeControl>(
      `${BASE_PATH}/runtime-actions/${action}`,
      {
        method: "POST",
        body: input,
        fallbackMessage: "运行态控制操作失败。",
      },
    );
  },

  getReleaseGate(options: { signal?: AbortSignal } = {}): Promise<BenchmarkReleaseGateStatus> {
    return requestDomainJson<BenchmarkReleaseGateStatus>(`${BASE_PATH}/release-gate`, {
      signal: options.signal,
      fallbackMessage: "上线门禁状态读取失败。",
    });
  },

  buildReleaseGate(): Promise<
    OfflineModelReleaseGateRun & {
      policy_version?: string;
      boundary_notice: string;
      temporary_showcase_privilege_counts_as_approval: false;
      simulated_agent_counts_as_human_signoff: false;
    }
  > {
    return requestDomainJson(`${BASE_PATH}/release-gate/packages`, {
      method: "POST",
      fallbackMessage: "生成上线门禁证据包失败。",
    });
  },

  recordReleaseGateEvidence(
    input: BenchmarkExternalEvidenceInput,
  ): Promise<
    OfflineModelReleaseGateStatus["evidence"][string][number] & {
      production_release_approved: false;
    }
  > {
    return requestDomainJson(`${BASE_PATH}/release-gate/evidence`, {
      method: "POST",
      body: input,
      fallbackMessage: "登记外部人工证据失败。",
    });
  },

  listBlindCases(
    offset = 0,
    limit = 50,
    options: { signal?: AbortSignal } = {},
  ): Promise<{
    items: OfflineBlindCase[];
    offset: number;
    limit: number;
    total: number;
    blind: true;
    generator_labels_included: false;
  }> {
    const query = buildQuery({
      offset: clampInt(offset, 0, 0, 100000),
      limit: clampInt(limit, 50, 1, 50),
    });
    return requestDomainJson(`${BASE_PATH}/cases${query}`, {
      signal: options.signal,
      fallbackMessage: "双人盲标样例读取失败。",
    });
  },

  getAgreement(options: { signal?: AbortSignal } = {}): Promise<OfflineAgreementSummary> {
    return requestDomainJson<OfflineAgreementSummary>(`${BASE_PATH}/agreement`, {
      signal: options.signal,
      fallbackMessage: "双人标注一致性统计读取失败。",
    });
  },

  listAdjudicationQueue(
    options: { signal?: AbortSignal } = {},
  ): Promise<{ items: OfflineAdjudicationQueueItem[]; total: number; blind_identity: true }> {
    return requestDomainJson(`${BASE_PATH}/adjudication-queue`, {
      signal: options.signal,
      fallbackMessage: "第三人分歧裁决队列读取失败。",
    });
  },

  getSplitReport(options: { signal?: AbortSignal } = {}): Promise<OfflineSplitReport> {
    return requestDomainJson<OfflineSplitReport>(`${BASE_PATH}/split-report`, {
      signal: options.signal,
      fallbackMessage: "切分防泄漏报告读取失败。",
    });
  },

  saveAnnotation(caseId: string, input: OfflineAnnotationInput): Promise<Record<string, unknown>> {
    return requestDomainJson(`${BASE_PATH}/cases/${encodeURIComponent(caseId)}/annotations`, {
      method: "POST",
      body: input,
      fallbackMessage: "保存盲标结果失败。",
    });
  },

  adjudicateCase(
    caseId: string,
    input: OfflineAnnotationInput & { rationale: string; manual_clause: string },
  ): Promise<Record<string, unknown>> {
    return requestDomainJson(`${BASE_PATH}/cases/${encodeURIComponent(caseId)}/adjudications`, {
      method: "POST",
      body: input,
      fallbackMessage: "保存独立裁决失败。",
    });
  },

  disableBenchmarks(reason: string): Promise<{ disabled: boolean; changed_at: string }> {
    return requestDomainJson(`${BASE_PATH}/disable`, {
      method: "POST",
      body: { reason: reason.trim().slice(0, MAX_BENCHMARK_DISABLE_REASON_LEN) },
      fallbackMessage: "停用离线基准工作台失败。",
    });
  },
};
