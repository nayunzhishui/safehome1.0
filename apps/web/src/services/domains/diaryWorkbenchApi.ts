// Author: Antigravity | Date: 2026-12-13 | Tool created by Antigravity
import type {
  ApiResponse,
  DiaryWorkbenchDetailResponse,
  DiaryWorkbenchListQuery,
  DiaryWorkbenchListResponse,
  FeedbackResult,
  RiskLevel,
} from "../../../../../shared/types/api";
import { getToken } from "../authState";
import { buildApiUrl, DomainApiError, requestDomainJson } from "./httpClient";

export interface DiaryExportQuery {
  scene?: string;
  emotion?: string;
  min_intensity?: number;
  high_intensity?: boolean;
  risk_level?: RiskLevel | "";
  has_feedback?: "1" | "0" | "";
  goal_id?: string;
  user_id?: string;
  anonymous_id?: string;
  date_from?: string;
  date_to?: string;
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

export const diaryWorkbenchApi = {
  listDiaries(params: DiaryWorkbenchListQuery = {}): Promise<DiaryWorkbenchListResponse> {
    const query = buildQuery({
      scope: "all",
      view: "workbench",
      limit: params.limit ?? 20,
      offset: params.offset ?? 0,
      scene: params.scene || undefined,
      emotion: params.emotion || undefined,
      min_intensity: params.min_intensity !== undefined ? params.min_intensity : undefined,
      high_intensity: params.high_intensity ? "true" : undefined,
      risk_level: params.risk_level || undefined,
      has_feedback: params.has_feedback || undefined,
      goal_id: params.goal_id || undefined,
      user_id: params.user_id || undefined,
      anonymous_id: params.anonymous_id || undefined,
      id: params.id || undefined,
      date: params.date || undefined,
      date_from: params.date_from || undefined,
      date_to: params.date_to || undefined,
      q: params.q?.trim() || undefined,
    });
    return requestDomainJson<DiaryWorkbenchListResponse>(`/api/diaries${query}`, {
      fallbackMessage: "情绪记录列表读取失败，请确认当前账号的授权范围。",
    });
  },

  getDiaryDetail(diaryId: string): Promise<DiaryWorkbenchDetailResponse> {
    return requestDomainJson<DiaryWorkbenchDetailResponse>(
      `/api/diaries/admin/${encodeURIComponent(diaryId)}`,
      {
        fallbackMessage: "指定情绪记录读取失败，可能不在授权范围或参与者已撤回研究同意。",
      },
    );
  },

  generateDiaryFeedback(diaryId: string): Promise<FeedbackResult> {
    return requestDomainJson<FeedbackResult>("/api/feedback/generate", {
      method: "POST",
      body: { diary_id: diaryId },
      fallbackMessage: "支持性反馈生成失败，请稍后重试或刷新详情核对。",
    });
  },

  async downloadDiaryExport(params: DiaryExportQuery): Promise<{ blob: Blob; filename: string }> {
    const query = buildQuery({
      type: "diaries",
      scene: params.scene || undefined,
      emotion: params.emotion || undefined,
      min_intensity: params.min_intensity !== undefined ? params.min_intensity : undefined,
      high_intensity: params.high_intensity ? "true" : undefined,
      risk_level: params.risk_level || undefined,
      has_feedback: params.has_feedback || undefined,
      goal_id: params.goal_id || undefined,
      user_id: params.user_id || undefined,
      anonymous_id: params.anonymous_id || undefined,
      date_from: params.date_from || undefined,
      date_to: params.date_to || undefined,
      confirm_high_risk: params.confirm_high_risk ? "true" : undefined,
      limit: params.limit,
    });
    const token = getToken();
    const response = await fetch(buildApiUrl(`/api/admin/export${query}`), {
      method: "GET",
      headers: token ? { Authorization: `Bearer ${token}` } : undefined,
    });
    if (!response.ok) {
      let message = "脱敏情绪记录导出失败，请稍后重试。";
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
      filename: match?.[1] || "safehome_diaries_redacted.csv",
    };
  },
};
