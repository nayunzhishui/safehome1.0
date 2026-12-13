// Author: Antigravity | Date: 2026-12-13 | Tool created by Antigravity
import type {
  ApiResponse,
  GoalWorkbenchDetailResponse,
  GoalWorkbenchListQuery,
  GoalWorkbenchListResponse,
  RiskLevel,
} from "../../../../../shared/types/api";
import { getToken } from "../authState";
import { buildApiUrl, DomainApiError, requestDomainJson } from "./httpClient";

export interface GoalExportQuery {
  status?: "active" | "done" | "completed" | "paused" | "";
  scene?: string;
  risk_level?: RiskLevel | "";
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

export const goalWorkbenchApi = {
  listGoals(params: GoalWorkbenchListQuery = {}): Promise<GoalWorkbenchListResponse> {
    const query = buildQuery({
      scope: "all",
      view: "workbench",
      limit: params.limit ?? 20,
      offset: params.offset ?? 0,
      status: params.status || undefined,
      scene: params.scene || undefined,
      risk_level: params.risk_level || undefined,
      user_id: params.user_id || undefined,
      anonymous_id: params.anonymous_id || undefined,
      id: params.id || undefined,
      q: params.q?.trim() || undefined,
    });
    return requestDomainJson<GoalWorkbenchListResponse>(`/api/goals${query}`, {
      fallbackMessage: "练习目标列表读取失败，请确认当前账号授权范围。",
    });
  },

  getGoalDetail(goalId: string): Promise<GoalWorkbenchDetailResponse> {
    return requestDomainJson<GoalWorkbenchDetailResponse>(
      `/api/goals/admin/${encodeURIComponent(goalId)}`,
      {
        fallbackMessage: "指定练习目标读取失败，可能不在授权范围或参与者已撤回研究同意。",
      },
    );
  },

  async downloadGoalExport(params: GoalExportQuery): Promise<{ blob: Blob; filename: string }> {
    const query = buildQuery({
      type: "goals",
      status: params.status || undefined,
      scene: params.scene || undefined,
      risk_level: params.risk_level || undefined,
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
      let message = "脱敏目标导出失败，请稍后重试。";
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
      filename: match?.[1] || "safehome_goals_redacted.csv",
    };
  },
};
