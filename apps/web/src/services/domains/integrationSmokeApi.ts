// Author: Antigravity | Date: 2026-12-07 | Tool created by Antigravity
import type { ApiResponse } from "../../../../../shared/types/api";
import { getToken } from "../authState";
import { buildApiUrl, DomainApiError } from "./httpClient";

export type IntegrationSmokeStepStatus = "passed" | "failed" | "skipped";

export interface IntegrationSmokeStep {
  id: string;
  label: string;
  status: IntegrationSmokeStepStatus;
  duration_ms: number;
  summary: string;
}

export interface IntegrationSmokeProbePayload {
  ok: boolean;
  mode: "read_only_probe";
  db_delta: number;
  steps: IntegrationSmokeStep[];
  checked_at: string;
}

export interface IntegrationSmokeRunPayload {
  ok: boolean;
  mode: "controlled_write_rollback";
  cleaned_up: boolean;
  db_delta: Record<string, number>;
  steps: IntegrationSmokeStep[];
  checked_at: string;
}

export interface IntegrationSmokeEnvelope<T> {
  data: T;
  requestId: string;
  httpStatus: number;
  totalDurationMs: number;
}

async function callSmokeEndpoint<T>(
  path: string,
  method: "GET" | "POST",
  fallbackMessage: string,
): Promise<IntegrationSmokeEnvelope<T>> {
  const started = typeof performance !== "undefined" ? performance.now() : Date.now();
  const token = getToken();
  const headers: Record<string, string> = {
    Accept: "application/json",
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...(method === "POST" ? { "Content-Type": "application/json" } : {}),
  };

  let response: Response;
  let rawText: string;
  try {
    response = await fetch(buildApiUrl(path), {
      method,
      headers,
      body: method === "POST" ? "{}" : undefined,
    });
    rawText = await response.text();
  } catch {
    throw new DomainApiError(
      "无法连接接口服务，请确认后端已启动且网络通畅后重试。",
      "network_error",
      0,
    );
  }

  const finished = typeof performance !== "undefined" ? performance.now() : Date.now();
  const totalDurationMs = Math.max(0, Math.round((finished - started) * 100) / 100);
  const headerRequestId = response.headers.get("X-Request-ID") || "";

  let payload: ApiResponse<T> | null = null;
  if (rawText) {
    try {
      payload = JSON.parse(rawText) as ApiResponse<T>;
    } catch {
      throw new DomainApiError(
        "联调接口返回了无法解析的响应格式。",
        "invalid_json",
        response.status,
        headerRequestId,
      );
    }
  }

  const requestId = payload?.request_id || headerRequestId;
  if (!response.ok || !payload || !payload.ok) {
    const errObj = (payload && !payload.ok ? payload.error : undefined) as
      | { code?: string; message?: string; details?: unknown }
      | undefined;
    const message =
      errObj?.message ||
      (response.status === 401
        ? "需要先登录具备研究者、督导或管理员权限的账号。"
        : response.status === 403
          ? "当前账号无权执行该联调操作（受控写入联调仅限管理员）。"
          : fallbackMessage);
    throw new DomainApiError(
      message,
      errObj?.code || `http_${response.status}`,
      response.status,
      requestId,
      errObj?.details,
    );
  }

  return {
    data: payload.data,
    requestId,
    httpStatus: response.status,
    totalDurationMs,
  };
}

export function probeIntegrationSmoke(): Promise<IntegrationSmokeEnvelope<IntegrationSmokeProbePayload>> {
  return callSmokeEndpoint<IntegrationSmokeProbePayload>(
    "/api/admin/integration-smoke/probe",
    "GET",
    "只读接口探活失败，请检查后端服务状态。",
  );
}

export function runControlledIntegrationSmoke(): Promise<IntegrationSmokeEnvelope<IntegrationSmokeRunPayload>> {
  return callSmokeEndpoint<IntegrationSmokeRunPayload>(
    "/api/admin/integration-smoke/run",
    "POST",
    "受控三步写入联调执行失败，未提交任何测试记录。",
  );
}
