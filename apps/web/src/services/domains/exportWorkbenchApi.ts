// Author: Antigravity | Date: 2026-12-14 | Tool created by Antigravity
import type {
  RecentExportsSummary,
  ResearchCapabilitySummary,
} from "../../../../../shared/types/api";
import { DomainApiError, requestDomainJson } from "./httpClient";
import {
  downloadResearchExport,
  fetchResearchExport,
  formatResearchSyncError,
  parseDelimitedMatrix,
  RESEARCH_TEXT_SOURCES,
  triggerBlobDownload,
  type ResearchAssessmentCatalogItem,
  type ResearchExportAudience,
  type ResearchExportFormat,
  type ResearchExportLimit,
  type ResearchExportParams,
  type ResearchExportResult,
  type ResearchMissingValue,
  type ResearchTextSourceKey,
  type ResearchWideExportType,
} from "./researchSyncApi";

export {
  DomainApiError,
  formatResearchSyncError,
  parseDelimitedMatrix,
  RESEARCH_TEXT_SOURCES,
  triggerBlobDownload,
};

export type {
  ResearchAssessmentCatalogItem,
  ResearchExportAudience,
  ResearchExportFormat,
  ResearchExportLimit,
  ResearchExportParams,
  ResearchExportResult,
  ResearchMissingValue,
  ResearchTextSourceKey,
  ResearchWideExportType,
};

export const EXPORT_ALL_ROW_CAP = 50000;

export const STUDY_BATCH_SUPPORTED_TYPES = new Set<string>([
  "parent_assessments",
  "raw_wide",
  "long",
]);

export const CODEBOOK_APPLICABLE_TYPES = new Set<string>([
  "parent_assessments",
  "raw_wide",
  "long",
  "profile",
  "student_profiles",
  "codebook",
]);

export const HIGH_RISK_CHECKED_EXPORT_TYPES = new Set<string>([
  "diaries",
  "goals",
  "checkins",
  "profile",
  "student_profiles",
  "records",
  "student_followups",
  "sandplay",
]);

export const HIGH_RISK_TEXT_SOURCES = new Set<ResearchTextSourceKey>([
  "diaries",
  "checkins",
]);

export interface TextAnalysisSummaryPayload {
  items: Record<string, Record<string, unknown>>;
  raw_text_included: boolean;
  boundary_notice: string;
}

export interface ExportHistoryQuery {
  limit?: number;
  offset?: number;
  type?: string;
  q?: string;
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
  params: Record<string, string | number | boolean | undefined | null>,
): string {
  const sp = new URLSearchParams();
  Object.entries(params).forEach(([key, value]) => {
    if (value === undefined || value === null || value === "") return;
    sp.set(key, String(value));
  });
  const text = sp.toString();
  return text ? `?${text}` : "";
}

function sanitizeExportParams(params: ResearchExportParams): ResearchExportParams {
  const exportType = String(params.type || "").trim();
  const supportsBatch = STUDY_BATCH_SUPPORTED_TYPES.has(exportType);
  const supportsCodebookFormat = CODEBOOK_APPLICABLE_TYPES.has(exportType);
  const format: ResearchExportFormat =
    params.format === "codebook" && !supportsCodebookFormat
      ? "csv_bom"
      : params.format || "csv_bom";

  return {
    ...params,
    type: exportType,
    format,
    study_batch: supportsBatch ? params.study_batch?.trim() || undefined : undefined,
    research_ethics_purpose: params.research_ethics_purpose?.trim().slice(0, 300),
  };
}

export const exportWorkbenchApi = {
  getResearchCapabilities(
    options: { signal?: AbortSignal } = {},
  ): Promise<ResearchCapabilitySummary> {
    return requestDomainJson<ResearchCapabilitySummary>("/api/research/access/capabilities", {
      signal: options.signal,
      fallbackMessage: "账号研究导出权限核验失败，请确认当前会话是否有效。",
    });
  },

  async listAssessmentCatalog(
    options: { signal?: AbortSignal } = {},
  ): Promise<ResearchAssessmentCatalogItem[]> {
    const payload = await requestDomainJson<{ items?: ResearchAssessmentCatalogItem[] }>(
      "/api/research/assessment-catalog",
      {
        signal: options.signal,
        fallbackMessage: "开放量表目录暂时无法读取，请稍后重试。",
      },
    );
    return Array.isArray(payload.items) ? payload.items : [];
  },

  getTextAnalysisSummary(
    options: { signal?: AbortSignal } = {},
  ): Promise<TextAnalysisSummaryPayload> {
    return requestDomainJson<TextAnalysisSummaryPayload>("/api/text-analysis/summary", {
      signal: options.signal,
      fallbackMessage: "离线文本分析聚合摘要读取失败，请稍后重试。",
    });
  },

  getExportHistory(
    params: ExportHistoryQuery = {},
    options: { signal?: AbortSignal } = {},
  ): Promise<RecentExportsSummary> {
    const limit = clampInteger(params.limit, 20, 1, 100);
    const offset = clampInteger(params.offset, 0, 0, 100000);
    const type = params.type?.trim().slice(0, 64) || undefined;
    const q = params.q?.trim().slice(0, 100) || undefined;

    const query = buildQuery({
      limit,
      offset,
      type,
      q,
    });
    return requestDomainJson<RecentExportsSummary>(`/api/admin/export-history${query}`, {
      signal: options.signal,
      fallbackMessage: "导出审计记录读取失败，请确认当前账号权限。",
    });
  },

  previewExport(params: ResearchExportParams): Promise<ResearchExportResult> {
    return fetchResearchExport(sanitizeExportParams(params));
  },

  downloadExport(params: ResearchExportParams): Promise<ResearchExportResult> {
    return downloadResearchExport(sanitizeExportParams(params));
  },
};
