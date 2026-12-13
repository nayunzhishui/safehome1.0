// Author: Antigravity | Date: 2026-12-14 | Tool created by Antigravity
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
  remaining_count?: number;
  remaining_by_table?: Record<string, number>;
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

const SMOKE_REQUEST_TIMEOUT_MS = 20000;

async function callSmokeEndpoint<T>(
  path: string,
  method: "GET" | "POST",
  fallbackMessage: string,
  options: { signal?: AbortSignal } = {},
): Promise<IntegrationSmokeEnvelope<T>> {
  const started = typeof performance !== "undefined" ? performance.now() : Date.now();
  const token = getToken();
  const headers: Record<string, string> = {
    Accept: "application/json",
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...(method === "POST" ? { "Content-Type": "application/json" } : {}),
  };

  const externalSignal = options.signal;
  if (externalSignal?.aborted) {
    throw new DomainApiError("请求已取消。", "aborted", 0);
  }

  const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
  let timedOut = false;
  let abortedByCaller = false;
  let timeoutId: ReturnType<typeof setTimeout> | null = null;
  let onExternalAbort: (() => void) | null = null;

  if (controller) {
    if (externalSignal) {
      onExternalAbort = () => {
        abortedByCaller = true;
        controller.abort();
      };
      externalSignal.addEventListener("abort", onExternalAbort, { once: true });
    }
    timeoutId = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, SMOKE_REQUEST_TIMEOUT_MS);
  }

  let response: Response;
  let rawText: string;
  try {
    response = await fetch(buildApiUrl(path), {
      method,
      headers,
      body: method === "POST" ? "{}" : undefined,
      ...(controller ? { signal: controller.signal } : externalSignal ? { signal: externalSignal } : {}),
    });
    rawText = await response.text();
  } catch (error) {
    if (timedOut) {
      throw new DomainApiError("联调请求超时，请检查后端服务响应后重试。", "timeout", 0);
    }
    if (abortedByCaller || externalSignal?.aborted) {
      throw new DomainApiError("请求已取消。", "aborted", 0);
    }
    if (error instanceof DomainApiError) {
      throw error;
    }
    throw new DomainApiError(
      "无法连接接口服务，请确认后端已启动且网络通畅后重试。",
      "network_error",
      0,
    );
  } finally {
    if (timeoutId !== null) {
      clearTimeout(timeoutId);
      timeoutId = null;
    }
    if (externalSignal && onExternalAbort) {
      externalSignal.removeEventListener("abort", onExternalAbort);
    }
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
        ? "当前登录会话已失效，请重新登录后执行联调检查。"
        : response.status === 403
          ? "当前账号无权执行该联调操作（受控写入联调仅限具名管理员）。"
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

export function probeIntegrationSmoke(
  options: { signal?: AbortSignal } = {},
): Promise<IntegrationSmokeEnvelope<IntegrationSmokeProbePayload>> {
  return callSmokeEndpoint<IntegrationSmokeProbePayload>(
    "/api/admin/integration-smoke/probe",
    "GET",
    "只读接口探活失败，请检查后端服务状态。",
    options,
  );
}

export function runControlledIntegrationSmoke(
  options: { signal?: AbortSignal } = {},
): Promise<IntegrationSmokeEnvelope<IntegrationSmokeRunPayload>> {
  return callSmokeEndpoint<IntegrationSmokeRunPayload>(
    "/api/admin/integration-smoke/run",
    "POST",
    "受控写入联调执行失败，未提交任何测试记录。",
    options,
  );
}
