// Author: Antigravity | Date: 2026-12-14 | Tool created by Antigravity
import type {
  ApiResponse,
  ResearchCapabilitySummary,
  TrainingCard,
} from "../../../../../shared/types/api";
import { getToken } from "../authState";
import { buildApiUrl, DomainApiError, requestDomainJson } from "./httpClient";

export type WeeklyReportLabel = string | [string, number];

export interface StaffWeeklyAssessmentSummary {
  count?: number | null;
  profile_position_count?: number | null;
  requires_review_count?: number | null;
}

export interface StaffWeeklyThermometerSummary {
  count?: number | null;
  avg_intensity?: number | null;
  min_intensity?: number | null;
  max_intensity?: number | null;
  avg_valence?: number | null;
  avg_arousal?: number | null;
  avg_control?: number | null;
  first_half_median?: number | null;
  second_half_median?: number | null;
  intensity_trend?: "none" | "single" | "steady" | "up" | "down" | string;
}

export interface StaffWeeklyCheckinsSummary {
  count?: number | null;
  completed_count?: number | null;
  average_emotion_delta?: number | null;
}

export interface StaffWeeklyTrainingSummary {
  checkins?: StaffWeeklyCheckinsSummary;
}

export interface StaffWeeklyReportItem {
  id: string;
  anonymous_id: string;
  participant_nickname?: string;
  week_start: string;
  week_end: string;
  frequent_scenes: WeeklyReportLabel[];
  frequent_emotions: WeeklyReportLabel[];
  common_patterns: WeeklyReportLabel[];
  completed_cards: WeeklyReportLabel[];
  support_first: boolean;
  assessment_summary: StaffWeeklyAssessmentSummary;
  thermometer_summary: StaffWeeklyThermometerSummary;
  training_effectiveness_summary: StaffWeeklyTrainingSummary;
  next_week_suggestion: string;
  created_at: string;
}

export interface ReportWorkbenchListQuery {
  week_start?: string;
  q?: string;
  limit?: number;
  offset?: number;
}

export interface ReportWorkbenchListResponse {
  items: StaffWeeklyReportItem[];
  total: number;
  limit: number;
  offset: number;
}

export interface ReportExportQuery {
  research_ethics_purpose: string;
  date_from?: string;
  date_to?: string;
  confirm_high_risk?: boolean;
  limit?: number;
}

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function buildQuery(params: Record<string, string | number | boolean | undefined | null>): string {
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

export const reportWorkbenchApi = {
  listReports(
    params: ReportWorkbenchListQuery = {},
    options: { signal?: AbortSignal } = {},
  ): Promise<ReportWorkbenchListResponse> {
    const normalizedWeek = params.week_start?.trim() || "";
    const validWeek = normalizedWeek && ISO_DATE_RE.test(normalizedWeek) ? normalizedWeek : undefined;
    const normalizedKeyword = params.q?.trim().slice(0, 100) || undefined;
    const limit = clampInteger(params.limit, 20, 1, 200);
    const offset = clampInteger(params.offset, 0, 0, 100000);

    const query = buildQuery({
      week_start: validWeek,
      q: normalizedKeyword,
      limit,
      offset,
    });
    return requestDomainJson<ReportWorkbenchListResponse>(`/api/weekly-reports${query}`, {
      signal: options.signal,
      fallbackMessage: "周报记录列表读取失败，请确认当前账号的内部工作台权限。",
    });
  },

  getResearchCapabilities(
    options: { signal?: AbortSignal } = {},
  ): Promise<ResearchCapabilitySummary> {
    return requestDomainJson<ResearchCapabilitySummary>("/api/research/access/capabilities", {
      signal: options.signal,
      fallbackMessage: "账号研究权限读取失败。",
    });
  },

  listTrainingCards(
    options: { signal?: AbortSignal } = {},
  ): Promise<{ items: TrainingCard[] }> {
    return requestDomainJson<{ items: TrainingCard[] }>("/api/cards?include_unapproved=true", {
      signal: options.signal,
      fallbackMessage: "训练卡目录读取失败。",
    });
  },

  async downloadReportExport(params: ReportExportQuery): Promise<{ blob: Blob; filename: string }> {
    const purpose = params.research_ethics_purpose.trim().slice(0, 300);
    const query = buildQuery({
      type: "reports",
      format: "csv_bom",
      research_ethics_purpose: purpose || undefined,
      date_from: params.date_from || undefined,
      date_to: params.date_to || undefined,
      confirm_high_risk: params.confirm_high_risk ? "true" : undefined,
      limit: params.limit,
    });
    const token = getToken();
    let response: Response;
    try {
      response = await fetch(buildApiUrl(`/api/admin/export${query}`), {
        method: "GET",
        headers: token ? { Authorization: `Bearer ${token}` } : undefined,
      });
    } catch {
      throw new DomainApiError(
        "当前网络连接不稳定，周报脱敏导出未能完成，请重试。",
        "network_error",
        0,
      );
    }
    if (!response.ok) {
      let message = "周报脱敏 CSV 导出失败，请稍后重试。";
      let code = `http_${response.status}`;
      let requestId = response.headers.get("X-Request-ID") || "";
      let details: unknown;
      try {
        const parsed = (await response.json()) as ApiResponse<unknown>;
        if (parsed && !parsed.ok) {
          message = parsed.error.message || message;
          code = parsed.error.code || code;
          requestId = parsed.request_id || requestId;
          details = (parsed.error as { details?: unknown }).details;
        }
      } catch {
        // Ignore non-JSON error payloads
      }
      throw new DomainApiError(message, code, response.status, requestId, details);
    }
    const blob = await response.blob();
    const disposition = response.headers.get("Content-Disposition") || "";
    const match = disposition.match(/filename="?([^"]+)"?/i);
    return {
      blob,
      filename: match?.[1] || "safehome_reports_redacted.csv",
    };
  },
};
