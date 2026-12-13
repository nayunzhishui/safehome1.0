// Author: Antigravity | Date: 2026-12-13 | Tool created by Antigravity
import type {
  ApiResponse,
  CheckinWorkbenchDetailResponse,
  CheckinWorkbenchListQuery,
  CheckinWorkbenchListResponse,
  RiskLevel,
} from "../../../../../shared/types/api";
import { getToken } from "../authState";
import { buildApiUrl, DomainApiError, requestDomainJson } from "./httpClient";

export interface CheckinExportQuery {
  completed?: "" | "1" | "0";
  worsened?: boolean;
  card_id?: string;
  risk_level?: RiskLevel | "";
  goal_id?: string;
  diary_id?: string;
  user_id?: string;
  anonymous_id?: string;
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

export const checkinWorkbenchApi = {
  listCheckins(params: CheckinWorkbenchListQuery = {}): Promise<CheckinWorkbenchListResponse> {
    const query = buildQuery({
      scope: "all",
      view: "workbench",
      limit: params.limit ?? 20,
      offset: params.offset ?? 0,
      completed: params.completed || undefined,
      worsened: params.worsened ? "true" : undefined,
      card_id: params.card_id || undefined,
      risk_level: params.risk_level || undefined,
      goal_id: params.goal_id || undefined,
      diary_id: params.diary_id || undefined,
      user_id: params.user_id || undefined,
      anonymous_id: params.anonymous_id || undefined,
      id: params.id || undefined,
      q: params.q?.trim() || undefined,
    });
    return requestDomainJson<CheckinWorkbenchListResponse>(`/api/checkins${query}`, {
      fallbackMessage: "练习打卡列表读取失败，请确认当前账号授权范围。",
    });
  },

  getCheckinDetail(checkinId: string): Promise<CheckinWorkbenchDetailResponse> {
    return requestDomainJson<CheckinWorkbenchDetailResponse>(
      `/api/checkins/admin/${encodeURIComponent(checkinId)}`,
      {
        fallbackMessage: "指定练习记录读取失败，可能不在授权范围或参与者已撤回研究同意。",
      },
    );
  },

  async downloadCheckinExport(params: CheckinExportQuery): Promise<{ blob: Blob; filename: string }> {
    const query = buildQuery({
      type: "checkins",
      completed: params.completed || undefined,
      worsened: params.worsened ? "true" : undefined,
      card_id: params.card_id || undefined,
      risk_level: params.risk_level || undefined,
      goal_id: params.goal_id || undefined,
      diary_id: params.diary_id || undefined,
      user_id: params.user_id || undefined,
      anonymous_id: params.anonymous_id || undefined,
      confirm_high_risk: params.confirm_high_risk ? "true" : undefined,
      limit: params.limit,
    });
    const token = getToken();
    const response = await fetch(buildApiUrl(`/api/admin/export${query}`), {
      method: "GET",
      headers: token ? { Authorization: `Bearer ${token}` } : undefined,
    });
    if (!response.ok) {
      let message = "脱敏练习记录导出失败，请稍后重试。";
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
      filename: match?.[1] || "safehome_checkins_redacted.csv",
    };
  },
};
