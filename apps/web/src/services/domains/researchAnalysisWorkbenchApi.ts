// Author: Antigravity | Date: 2026-12-14 | Tool created by Antigravity
import type {
  ResearchAnalysisArtifact,
  ResearchAnalysisCatalog,
  ResearchAnalysisJob,
  ResearchAnalysisJobStatus,
  ResearchAnalysisType,
} from "../../../../../shared/types/api";
import { createIdempotencyKey, DomainApiError, requestDomainJson } from "./httpClient";
import {
  formatResearchSyncError,
  GROUP_INSIGHTS_WINDOWS,
  type GroupInsightsPayload,
  type GroupInsightsWindow,
} from "./researchSyncApi";

export {
  createIdempotencyKey,
  DomainApiError,
  formatResearchSyncError,
  GROUP_INSIGHTS_WINDOWS,
};

export type { GroupInsightsPayload, GroupInsightsWindow };

export type ResearchArtifactDeletionReason =
  | "participant_withdrawal"
  | "retention_expired"
  | "correction"
  | "model_retired";

export type ResearchJobRecoveryReason =
  | "dependency_recovered"
  | "resource_reenabled"
  | "authorization_restored"
  | "operator_retry";

export interface ResearchAnalysisJobEvent {
  id: string;
  job_id: string;
  actor_id?: string | null;
  event_type: string;
  from_status?: string | null;
  to_status?: string | null;
  error_code?: string | null;
  metadata?: Record<string, unknown>;
  created_at: string;
}

export interface ResearchAnalysisJobDetail extends ResearchAnalysisJob {
  events: ResearchAnalysisJobEvent[];
}

export interface ResearchAnalysisJobsPage {
  items: ResearchAnalysisJob[];
  count: number;
  total: number;
  counts: Record<string, number>;
  offset: number;
  raw_text_included: false;
  boundary_notice: string;
}

export interface ListResearchAnalysisJobsQuery {
  status?: ResearchAnalysisJobStatus | "";
  pipeline?: ResearchAnalysisType | "";
  q?: string;
  limit?: number;
  offset?: number;
}

export interface CreateResearchAnalysisJobInput {
  snapshot_id: string;
  analysis_type: ResearchAnalysisType;
  analysis_version: string;
  resource_hash: string;
  parameters: Record<string, unknown>;
}

export interface RunQuickSyntheticInput {
  analysis_type: ResearchAnalysisType;
  synthetic_sample_size?: number;
  minimum_count?: number;
  random_seed?: number;
}

export interface DeleteResearchArtifactResult {
  id: string;
  status: "deleted";
  deleted_at: string;
  derived_data_only?: boolean;
  idempotent?: boolean;
}

export interface WorkshopRetentionD7Summary {
  definition: string;
  suppressed: boolean;
  denominator: number | null;
  numerator: number | null;
  rate: number | null;
}

export interface WorkshopRetentionFunnelRow {
  workshop_key: string;
  suppressed: boolean;
  l1_users: number | null;
  l2_users: number | null;
  l3_users: number | null;
  l1_to_l2_rate: number | null;
  l2_to_l3_rate: number | null;
}

export interface WorkshopRetentionSnapshotCell {
  suppressed: boolean;
  users: number | null;
}

export interface WorkshopRetentionMasteryRow {
  workshop_key: string;
  l1: WorkshopRetentionSnapshotCell;
  l2: WorkshopRetentionSnapshotCell;
  l3: WorkshopRetentionSnapshotCell;
}

export interface WorkshopRetentionMasterySummary {
  source: "workshop_mastery" | string;
  definition: string;
  by_workshop: WorkshopRetentionMasteryRow[];
}

export interface WorkshopRetentionPayload {
  privacy_min_n: number;
  event_source: "product_events" | string;
  d7_return_within_7d: WorkshopRetentionD7Summary;
  workshop_funnel: WorkshopRetentionFunnelRow[];
  mastery_snapshot_summary: WorkshopRetentionMasterySummary;
}

function clampInteger(
  value: number | undefined,
  fallback: number,
  min: number,
  max: number,
): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, Math.trunc(value)));
}

function buildQuery(
  params: Record<string, string | number | undefined | null>,
): string {
  const sp = new URLSearchParams();
  Object.entries(params).forEach(([key, value]) => {
    if (value === undefined || value === null || value === "") return;
    sp.set(key, String(value));
  });
  const text = sp.toString();
  return text ? `?${text}` : "";
}

function normalizeIdempotencyKey(key: string): string {
  return key.trim().slice(0, 191);
}

export const researchAnalysisWorkbenchApi = {
  getGroupInsights(
    windowDays: GroupInsightsWindow = 90,
    options: { signal?: AbortSignal } = {},
  ): Promise<GroupInsightsPayload> {
    const query = buildQuery({ window_days: windowDays });
    return requestDomainJson<GroupInsightsPayload>(`/api/research/group-insights${query}`, {
      signal: options.signal,
      fallbackMessage: "群体趋势洞察暂时无法读取，请稍后重试。",
    });
  },

  getWorkshopRetention(
    options: { signal?: AbortSignal } = {},
  ): Promise<WorkshopRetentionPayload> {
    return requestDomainJson<WorkshopRetentionPayload>("/api/admin/research/workshop-retention", {
      signal: options.signal,
      fallbackMessage: "工坊留存聚合观测暂时无法读取，请稍后重试。",
    });
  },

  getCatalog(
    options: { signal?: AbortSignal } = {},
  ): Promise<ResearchAnalysisCatalog> {
    return requestDomainJson<ResearchAnalysisCatalog>("/api/research/analysis/catalog", {
      signal: options.signal,
      fallbackMessage: "在线分析管线目录读取失败。",
    });
  },

  listJobs(
    params: ListResearchAnalysisJobsQuery = {},
    options: { signal?: AbortSignal } = {},
  ): Promise<ResearchAnalysisJobsPage> {
    const limit = clampInteger(params.limit, 20, 1, 200);
    const offset = clampInteger(params.offset, 0, 0, 10000);
    const q = params.q?.trim().slice(0, 100) || undefined;
    const query = buildQuery({
      status: params.status || undefined,
      pipeline: params.pipeline || undefined,
      q,
      limit,
      offset,
    });
    return requestDomainJson<ResearchAnalysisJobsPage>(`/api/research/analysis/jobs${query}`, {
      signal: options.signal,
      fallbackMessage: "在线分析任务队列读取失败，请确认当前账号权限。",
    });
  },

  getJob(
    jobId: string,
    options: { signal?: AbortSignal } = {},
  ): Promise<ResearchAnalysisJobDetail> {
    const safeId = encodeURIComponent(jobId.trim());
    return requestDomainJson<ResearchAnalysisJobDetail>(`/api/research/analysis/jobs/${safeId}`, {
      signal: options.signal,
      fallbackMessage: "分析任务事件明细读取失败。",
    });
  },

  runQuickSynthetic(
    input: RunQuickSyntheticInput,
    idempotencyKey: string,
  ): Promise<{ job: ResearchAnalysisJobDetail }> {
    return requestDomainJson<{ job: ResearchAnalysisJobDetail }>(
      "/api/research/analysis/quick-synthetic",
      {
        method: "POST",
        body: input,
        idempotencyKey: normalizeIdempotencyKey(idempotencyKey),
        fallbackMessage: "合成分析任务运行失败，请检查权限或执行器状态后重试。",
      },
    );
  },

  createJob(
    input: CreateResearchAnalysisJobInput,
    idempotencyKey: string,
  ): Promise<ResearchAnalysisJob> {
    return requestDomainJson<ResearchAnalysisJob>("/api/research/analysis/jobs", {
      method: "POST",
      body: {
        snapshot_id: input.snapshot_id.trim().slice(0, 191),
        analysis_type: input.analysis_type,
        analysis_version: input.analysis_version.trim().slice(0, 191),
        resource_hash: input.resource_hash.trim(),
        parameters: input.parameters,
      },
      idempotencyKey: normalizeIdempotencyKey(idempotencyKey),
      fallbackMessage: "创建自定义分析任务失败，请核对快照编号与权限。",
    });
  },

  executeSyntheticJob(jobId: string): Promise<ResearchAnalysisJob> {
    const safeId = encodeURIComponent(jobId.trim());
    return requestDomainJson<ResearchAnalysisJob>(
      `/api/research/analysis/jobs/${safeId}/execute-synthetic`,
      {
        method: "POST",
        fallbackMessage: "执行合成校验失败，请确认该任务绑定的是项目自有合成基准。",
      },
    );
  },

  suspendJob(jobId: string, reasonCode = "resource_disabled"): Promise<ResearchAnalysisJob> {
    const safeId = encodeURIComponent(jobId.trim());
    return requestDomainJson<ResearchAnalysisJob>(
      `/api/research/analysis/jobs/${safeId}/suspend`,
      {
        method: "POST",
        body: { reason_code: reasonCode },
        fallbackMessage: "暂停分析任务失败。",
      },
    );
  },

  recoverJob(
    jobId: string,
    reasonCode: ResearchJobRecoveryReason = "operator_retry",
  ): Promise<ResearchAnalysisJob> {
    const safeId = encodeURIComponent(jobId.trim());
    return requestDomainJson<ResearchAnalysisJob>(
      `/api/research/analysis/jobs/${safeId}/recover`,
      {
        method: "POST",
        body: { reason_code: reasonCode },
        fallbackMessage: "恢复分析任务失败。",
      },
    );
  },

  cancelJob(jobId: string): Promise<ResearchAnalysisJob> {
    const safeId = encodeURIComponent(jobId.trim());
    return requestDomainJson<ResearchAnalysisJob>(
      `/api/research/analysis/jobs/${safeId}/cancel`,
      {
        method: "POST",
        fallbackMessage: "取消分析任务失败。",
      },
    );
  },

  getArtifact(
    artifactId: string,
    options: { signal?: AbortSignal } = {},
  ): Promise<ResearchAnalysisArtifact> {
    const safeId = encodeURIComponent(artifactId.trim());
    return requestDomainJson<ResearchAnalysisArtifact>(
      `/api/research/analysis/artifacts/${safeId}`,
      {
        signal: options.signal,
        fallbackMessage: "聚合产物读取失败，该产物可能已被冻结、删除或权限已变更。",
      },
    );
  },

  deleteArtifact(
    artifactId: string,
    reasonCode: ResearchArtifactDeletionReason,
  ): Promise<DeleteResearchArtifactResult> {
    const safeId = encodeURIComponent(artifactId.trim());
    return requestDomainJson<DeleteResearchArtifactResult>(
      `/api/research/analysis/artifacts/${safeId}`,
      {
        method: "DELETE",
        body: { reason_code: reasonCode },
        fallbackMessage: "删除派生聚合产物失败。",
      },
    );
  },
};
