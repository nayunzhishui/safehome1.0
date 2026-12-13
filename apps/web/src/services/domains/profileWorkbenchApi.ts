// Author: Antigravity | Date: 2026-12-13 | Tool created by Antigravity
import type {
  ApiResponse,
  ProfileFollowupSummaryListResponse,
  ProfileResultsQuery,
  ProfileSandplaySummaryListResponse,
  ProfileSummaryListResponse,
  ProfileVisuals,
  ProfileWorkbenchDetail,
  RiskLevel,
} from "../../../../../shared/types/api";
import { getToken } from "../authState";
import { buildApiUrl, DomainApiError, requestDomainJson } from "./httpClient";

export interface ProfileExportQuery {
  risk_level?: RiskLevel | "";
  low_confidence?: boolean;
  status_group?: "pending" | "processed" | "";
  review_status?: string;
  round?: number;
  q?: string;
  confirm_high_risk?: boolean;
  limit?: number;
}

function buildQuery(params: Record<string, string | number | boolean | undefined | null>): string {
  const sp = new URLSearchParams();
  Object.entries(params).forEach(([key, value]) => {
    if (value === undefined || value === null || value === "") return;
    sp.set(key, String(value));
  });
  const text = sp.toString();
  return text ? `?${text}` : "";
}

export const profileWorkbenchApi = {
  listProfiles(params: ProfileResultsQuery = {}): Promise<ProfileSummaryListResponse> {
    const query = buildQuery({
      view: params.view ?? "summary",
      risk_level: params.risk_level || undefined,
      low_confidence: params.low_confidence ? "true" : undefined,
      status_group: params.status_group || undefined,
      review_status: params.review_status || undefined,
      review_only: params.review_only ? "true" : undefined,
      round: params.round !== undefined ? params.round : undefined,
      q: params.q?.trim() || undefined,
      page: params.page ?? 1,
      page_size: params.page_size ?? 20,
    });
    return requestDomainJson<ProfileSummaryListResponse>(`/api/profile-results${query}`, {
      fallbackMessage: "学生画像列表读取失败，请确认账号授权范围。",
    });
  },

  getProfileDetail(profileId: string): Promise<ProfileWorkbenchDetail> {
    return requestDomainJson<ProfileWorkbenchDetail>(
      `/api/profile-results/${encodeURIComponent(profileId)}?view=workbench`,
      { fallbackMessage: "指定学生画像读取失败，请确认权限或稍后重试。" },
    );
  },

  listProfileFollowups(profileId: string): Promise<ProfileFollowupSummaryListResponse> {
    return requestDomainJson<ProfileFollowupSummaryListResponse>(
      `/api/profile-results/${encodeURIComponent(profileId)}/followups`,
      { fallbackMessage: "追踪随访摘要读取失败，请稍后重试。" },
    );
  },

  listProfileSandplay(profileId: string): Promise<ProfileSandplaySummaryListResponse> {
    return requestDomainJson<ProfileSandplaySummaryListResponse>(
      `/api/profile-results/${encodeURIComponent(profileId)}/sandplay`,
      { fallbackMessage: "沙盘线索摘要读取失败，请稍后重试。" },
    );
  },

  getProfileVisuals(profileId: string): Promise<ProfileVisuals> {
    return requestDomainJson<ProfileVisuals>(
      `/api/profile-results/${encodeURIComponent(profileId)}/visuals`,
      { fallbackMessage: "画像趋势与维度图表读取失败，请稍后重试。" },
    );
  },

  async downloadProfileExport(params: ProfileExportQuery): Promise<{ blob: Blob; filename: string }> {
    const query = buildQuery({
      type: "profile",
      risk_level: params.risk_level || undefined,
      low_confidence: params.low_confidence ? "true" : undefined,
      status_group: params.status_group || undefined,
      review_status: params.review_status || undefined,
      round: params.round !== undefined ? params.round : undefined,
      q: params.q?.trim() || undefined,
      confirm_high_risk: params.confirm_high_risk ? "true" : undefined,
      limit: params.limit,
    });
    const token = getToken();
    const response = await fetch(buildApiUrl(`/api/admin/export${query}`), {
      method: "GET",
      headers: token ? { Authorization: `Bearer ${token}` } : undefined,
    });
    if (!response.ok) {
      let message = "脱敏画像导出失败，请稍后重试。";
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
      filename: match?.[1] || "safehome_profile_redacted.csv",
    };
  },
};
