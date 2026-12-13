// Author: Antigravity | Date: 2026-12-14 | Tool created by Antigravity
import type {
  ReliabilityFeatureFlag,
  ReliabilityJob,
  ReliabilitySloSnapshot,
  ReliabilityWorkbench,
} from "../../../../../shared/types/api";
import { createIdempotencyKey, requestDomainJson } from "./httpClient";

export type ReliabilityJobStatusFilter =
  | "all"
  | "dead_letter"
  | "pending"
  | "leased"
  | "retrying"
  | "completed"
  | "suspended"
  | "canceled";

export interface ReliabilityJourneyMetricExtended {
  requests: number;
  success_rate: number;
  error_rate: number;
  server_error_rate?: number;
  retry_rate: number;
  recovery_rate: number;
  latency_p50_ms: number;
  latency_p95_ms: number;
  server_error_count?: number;
  gateway_502_count?: number;
  auth_401_count?: number;
  forbidden_403_count?: number;
}

export type ReliabilitySloSnapshotExtended = Omit<ReliabilitySloSnapshot, "metrics"> & {
  metrics: Record<string, ReliabilityJourneyMetricExtended>;
};

export type ReliabilityJobExtended = Omit<ReliabilityJob, "status"> & {
  status:
    | "pending"
    | "leased"
    | "retrying"
    | "completed"
    | "dead_letter"
    | "canceled"
    | "suspended"
    | string;
  lease_owner?: string | null;
  lease_expires_at?: string | null;
  dead_lettered_at?: string | null;
  completed_at?: string | null;
};

export type ReliabilityWorkbenchResponse = Omit<
  ReliabilityWorkbench,
  "jobs" | "slo_snapshots"
> & {
  jobs: ReliabilityJobExtended[];
  total: number;
  limit: number;
  offset: number;
  slo_snapshots: ReliabilitySloSnapshotExtended[];
};

export interface ReliabilityJobsPageQuery {
  status?: ReliabilityJobStatusFilter;
  limit?: number;
  offset?: number;
}

export interface ReliabilityJobsPageResponse {
  items: ReliabilityJobExtended[];
  total: number;
  limit: number;
  offset: number;
}

const VALID_JOB_STATUSES = new Set<string>([
  "all",
  "dead_letter",
  "pending",
  "leased",
  "retrying",
  "completed",
  "suspended",
  "canceled",
]);

function buildQuery(params: Record<string, string | number | undefined | null>): string {
  const sp = new URLSearchParams();
  Object.entries(params).forEach(([key, value]) => {
    if (value === undefined || value === null || value === "") return;
    sp.set(key, String(value));
  });
  const text = sp.toString();
  return text ? `?${text}` : "";
}

function clampInteger(value: number | undefined, fallback: number, min: number, max: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, Math.trunc(value)));
}

export const reliabilityReleaseWorkbenchApi = {
  getWorkbench(
    params: ReliabilityJobsPageQuery = {},
    options: { signal?: AbortSignal } = {},
  ): Promise<ReliabilityWorkbenchResponse> {
    const status = params.status && VALID_JOB_STATUSES.has(params.status) ? params.status : undefined;
    const limit = clampInteger(params.limit, 12, 1, 200);
    const offset = clampInteger(params.offset, 0, 0, 2_147_483_647);
    const query = buildQuery({ status, limit, offset });

    return requestDomainJson<ReliabilityWorkbenchResponse>(`/api/reliability/workbench${query}`, {
      signal: options.signal,
      fallbackMessage: "可靠性运行数据读取失败，请确认当前账号权限或服务端配置。",
    });
  },

  listJobs(
    params: ReliabilityJobsPageQuery = {},
    options: { signal?: AbortSignal } = {},
  ): Promise<ReliabilityJobsPageResponse> {
    const status = params.status && VALID_JOB_STATUSES.has(params.status) ? params.status : undefined;
    const limit = clampInteger(params.limit, 12, 1, 200);
    const offset = clampInteger(params.offset, 0, 0, 2_147_483_647);
    const query = buildQuery({ status, limit, offset });

    return requestDomainJson<ReliabilityJobsPageResponse>(`/api/reliability/jobs${query}`, {
      signal: options.signal,
      fallbackMessage: "后台任务队列读取失败，请稍后重试。",
    });
  },

  listFeatureFlags(
    options: { signal?: AbortSignal } = {},
  ): Promise<{ items: ReliabilityFeatureFlag[] }> {
    return requestDomainJson<{ items: ReliabilityFeatureFlag[] }>("/api/reliability/feature-flags", {
      signal: options.signal,
      fallbackMessage: "功能开关状态读取失败，请稍后重试。",
    });
  },

  createSloSnapshot(
    windowMinutes = 60,
    options: { idempotencyKey?: string; signal?: AbortSignal } = {},
  ): Promise<ReliabilitySloSnapshotExtended> {
    const normalizedWindow = clampInteger(windowMinutes, 60, 1, 10080);
    return requestDomainJson<ReliabilitySloSnapshotExtended>("/api/reliability/slo-snapshots", {
      method: "POST",
      idempotencyKey: options.idempotencyKey || createIdempotencyKey("reliability-slo"),
      body: {
        environment: "local_synthetic",
        window_minutes: normalizedWindow,
      },
      signal: options.signal,
      fallbackMessage: "采集链路 SLO 观测快照失败，请稍后重试。",
    });
  },

  recoverJob(
    jobId: string,
    reasonCode = "manual_dependency_recovered",
    options: { idempotencyKey?: string; signal?: AbortSignal } = {},
  ): Promise<ReliabilityJobExtended> {
    return requestDomainJson<ReliabilityJobExtended>(
      `/api/reliability/jobs/${encodeURIComponent(jobId)}/recover`,
      {
        method: "POST",
        idempotencyKey: options.idempotencyKey || createIdempotencyKey("reliability-job-recover"),
        body: { reason_code: reasonCode },
        signal: options.signal,
        fallbackMessage: "死信任务人工恢复未能完成，请刷新队列后核对状态。",
      },
    );
  },

  runDrill(
    scenario: string,
    options: { idempotencyKey?: string; signal?: AbortSignal } = {},
  ): Promise<Record<string, unknown>> {
    return requestDomainJson<Record<string, unknown>>("/api/reliability/drills", {
      method: "POST",
      idempotencyKey: options.idempotencyKey || createIdempotencyKey("reliability-drill"),
      body: { scenario },
      signal: options.signal,
      fallbackMessage: "运行本地故障恢复演练失败，请确认环境开关与场景参数。",
    });
  },

  createEvidencePackage(
    options: { idempotencyKey?: string; signal?: AbortSignal } = {},
  ): Promise<Record<string, unknown>> {
    return requestDomainJson<Record<string, unknown>>("/api/reliability/evidence-packages", {
      method: "POST",
      idempotencyKey: options.idempotencyKey || createIdempotencyKey("reliability-evidence"),
      signal: options.signal,
      fallbackMessage: "生成可靠性工程核对包失败，请稍后重试。",
    });
  },
};
