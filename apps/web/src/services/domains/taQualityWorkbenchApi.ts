// Author: Antigravity | Date: 2026-12-14 | Tool created by Antigravity
import type {
  TherapeuticAssessmentProductionGate,
  TherapeuticAssessmentQualityDimension,
  TherapeuticAssessmentQualityIncident,
  TherapeuticAssessmentQualityReview,
  TherapeuticAssessmentQualityRuntime,
} from "../../../../../shared/types/api";
import { createIdempotencyKey, DomainApiError, requestDomainJson } from "./httpClient";

export { createIdempotencyKey, DomainApiError };

export type TaQualityDimensionStatus = "pass" | "concern" | "not_applicable";
export type TaQualityResolutionAction = "no_change" | "withdraw" | "correct";
export type TaQualityImpactSeverity = "low" | "medium" | "high" | "critical";
export type TaQualityImpactScope = "single_case" | "same_batch_queue" | "system_rule";

export interface TaQualityDimensionEntry {
  status: TaQualityDimensionStatus;
  note: string;
  evidence_ref: string;
}

export interface TaQualityImpactAnalysis {
  severity?: TaQualityImpactSeverity | string;
  affected_scope?: TaQualityImpactScope | string;
  affected_participant_count?: number;
  immediate_action?: string;
  evidence_refs?: string[];
  [key: string]: unknown;
}

export type TaQualityIncidentItem = Omit<
  TherapeuticAssessmentQualityIncident,
  "reporter_user_id" | "impact_analysis"
> & {
  reporter_user_id?: string | null;
  has_feedback?: boolean;
  analyzed_at?: string | null;
  notified_at?: string | null;
  impact_analysis?: TaQualityImpactAnalysis | null;
};

export interface TaQualityReviewListQuery {
  status?: string;
  page?: number;
  page_size?: number;
}

export interface TaQualityReviewListResponse {
  items: TherapeuticAssessmentQualityReview[];
  total: number;
  page: number;
  page_size: number;
  limit?: number;
  offset?: number;
  runtime: TherapeuticAssessmentQualityRuntime;
  policy: {
    version: string;
    review_dimensions: TherapeuticAssessmentQualityDimension[];
  };
}

export interface TaQualityIncidentListQuery {
  status?: string;
  case_id?: string;
  limit?: number;
  offset?: number;
}

export interface TaQualityIncidentListResponse {
  items: TaQualityIncidentItem[];
  count: number;
  total: number;
  limit: number;
  offset: number;
}

export interface TaQualityCompleteReviewInput {
  expected_version: number;
  dimensions: Record<TherapeuticAssessmentQualityDimension, TaQualityDimensionEntry>;
  decision: "pass" | "remediation_required";
  remediation_summary?: string;
}

export interface TaQualityAnalyzeIncidentInput {
  expected_version: number;
  impact_analysis: {
    severity: TaQualityImpactSeverity;
    affected_scope: TaQualityImpactScope;
    affected_participant_count: number;
    immediate_action: string;
    evidence_refs: string[];
  };
}

export interface TaQualityResolveIncidentInput {
  expected_version: number;
  resolution_action: TaQualityResolutionAction;
  resolution_summary: string;
  replacement_feedback_id?: string;
}

export const TA_QUALITY_LIMITS = {
  dimensionNoteMax: 1000,
  dimensionEvidenceRefMax: 500,
  remediationSummaryMax: 2000,
  resolutionSummaryMax: 2000,
  participantCountMin: 1,
  participantCountMax: 100000,
} as const;

const BASE_PATH = "/api/therapeutic-assessment";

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

export const taQualityWorkbenchApi = {
  listReviews(
    params: TaQualityReviewListQuery = {},
    options: { signal?: AbortSignal } = {},
  ): Promise<TaQualityReviewListResponse> {
    const query = buildQuery({
      status: params.status?.trim() || undefined,
      page: clampInt(params.page, 1, 1, 10000),
      page_size: clampInt(params.page_size, 20, 1, 100),
    });
    return requestDomainJson<TaQualityReviewListResponse>(`${BASE_PATH}/quality/reviews${query}`, {
      signal: options.signal,
      fallbackMessage: "质量抽检队列读取失败，请核对当前账号权限。",
    });
  },

  claimReview(
    reviewId: string,
    expectedVersion: number,
    idempotencyKey: string,
  ): Promise<TherapeuticAssessmentQualityReview> {
    return requestDomainJson<TherapeuticAssessmentQualityReview>(
      `${BASE_PATH}/quality/reviews/${encodeURIComponent(reviewId)}/claim`,
      {
        method: "POST",
        body: { expected_version: expectedVersion },
        idempotencyKey,
        fallbackMessage: "认领抽检任务失败，请稍后重试。",
      },
    );
  },

  completeReview(
    reviewId: string,
    input: TaQualityCompleteReviewInput,
    idempotencyKey: string,
  ): Promise<TherapeuticAssessmentQualityReview & { incident_id?: string | null }> {
    return requestDomainJson<TherapeuticAssessmentQualityReview & { incident_id?: string | null }>(
      `${BASE_PATH}/quality/reviews/${encodeURIComponent(reviewId)}/complete`,
      {
        method: "POST",
        body: input,
        idempotencyKey,
        fallbackMessage: "提交质量复核结论失败，请稍后重试。",
      },
    );
  },

  listIncidents(
    params: TaQualityIncidentListQuery = {},
    options: { signal?: AbortSignal } = {},
  ): Promise<TaQualityIncidentListResponse> {
    const query = buildQuery({
      status: params.status?.trim() || undefined,
      case_id: params.case_id?.trim() || undefined,
      limit: clampInt(params.limit, 20, 1, 100),
      offset: clampInt(params.offset, 0, 0, 100000),
    });
    return requestDomainJson<TaQualityIncidentListResponse>(
      `${BASE_PATH}/quality/incidents${query}`,
      {
        signal: options.signal,
        fallbackMessage: "质量事件列表读取失败，请核对当前账号权限。",
      },
    );
  },

  analyzeIncident(
    incidentId: string,
    input: TaQualityAnalyzeIncidentInput,
    idempotencyKey: string,
  ): Promise<TaQualityIncidentItem> {
    return requestDomainJson<TaQualityIncidentItem>(
      `${BASE_PATH}/quality/incidents/${encodeURIComponent(incidentId)}/impact-analysis`,
      {
        method: "POST",
        body: input,
        idempotencyKey,
        fallbackMessage: "影响分析保存失败，请核对填写内容与任务版本。",
      },
    );
  },

  resolveIncident(
    incidentId: string,
    input: TaQualityResolveIncidentInput,
    idempotencyKey: string,
  ): Promise<TaQualityIncidentItem> {
    return requestDomainJson<TaQualityIncidentItem>(
      `${BASE_PATH}/quality/incidents/${encodeURIComponent(incidentId)}/resolve`,
      {
        method: "POST",
        body: input,
        idempotencyKey,
        fallbackMessage: "独立结案保存失败，请核对处理方式与任务版本。",
      },
    );
  },

  getProductionGate(
    options: { signal?: AbortSignal } = {},
  ): Promise<TherapeuticAssessmentProductionGate> {
    return requestDomainJson<TherapeuticAssessmentProductionGate>(
      `${BASE_PATH}/production-gate`,
      {
        signal: options.signal,
        fallbackMessage: "上线准备门禁检查读取失败。",
      },
    );
  },
};
