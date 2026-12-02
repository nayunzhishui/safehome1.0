// Author: Antigravity | Date: 2026-11-24 | Tool created by Antigravity
import type { ApiResponse } from "../../../../../shared/types/api";
import { getToken } from "../authState";

const DEFAULT_BASE_URL = import.meta.env.DEV ? "http://127.0.0.1:5050" : "";
const DEFAULT_REQUEST_TIMEOUT_MS = 15000;

export class DomainApiError extends Error {
  code: string;
  status: number;
  requestId: string;
  details?: unknown;

  constructor(message: string, code: string, status: number, requestId = "", details?: unknown) {
    super(message);
    this.name = "DomainApiError";
    this.code = code;
    this.status = status;
    this.requestId = requestId;
    this.details = details;
  }
}

export function getApiBaseUrl(): string {
  return (import.meta.env.VITE_SAFEHOME_API_BASE_URL ?? DEFAULT_BASE_URL).replace(/\/+$/, "");
}

export function buildApiUrl(path: string): string {
  if (/^https?:\/\//i.test(path)) return path;
  const normalized = path.startsWith("/") ? path : `/${path}`;
  return `${getApiBaseUrl()}${normalized}`;
}

export function createIdempotencyKey(prefix = "web"): string {
  const rand =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}-${rand}`;
}

export interface DomainRequestOptions<T> {
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  body?: unknown;
  idempotencyKey?: string;
  headers?: Record<string, string>;
  fallbackMessage?: string;
  fallbackOn404?: T;
  timeoutMs?: number;
  signal?: AbortSignal;
}

export async function requestDomainJson<T>(
  path: string,
  options: DomainRequestOptions<T> = {},
): Promise<T> {
  const method = options.method ?? "GET";
  const token = getToken();
  const headers: Record<string, string> = {
    Accept: "application/json",
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...(options.idempotencyKey ? { "Idempotency-Key": options.idempotencyKey } : {}),
    ...(options.headers ?? {}),
  };

  let serializedBody: string | undefined;
  if (options.body !== undefined) {
    headers["Content-Type"] = "application/json";
    serializedBody = JSON.stringify(options.body);
  }

  const externalSignal = options.signal;
  if (externalSignal?.aborted) {
    throw new DomainApiError("请求已取消。", "aborted", 0);
  }

  const timeoutMs =
    options.timeoutMs === undefined ? DEFAULT_REQUEST_TIMEOUT_MS : options.timeoutMs;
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
    if (timeoutMs > 0 && Number.isFinite(timeoutMs)) {
      timeoutId = setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, timeoutMs);
    }
  }

  let response: Response;
  let rawText: string;
  try {
    response = await fetch(buildApiUrl(path), {
      method,
      headers,
      body: serializedBody,
      ...(controller ? { signal: controller.signal } : externalSignal ? { signal: externalSignal } : {}),
    });

    if (response.status === 404 && options.fallbackOn404 !== undefined) {
      return options.fallbackOn404;
    }

    rawText = await response.text();
  } catch (error) {
    if (timedOut) {
      throw new DomainApiError("请求超时，请检查网络连接后重试。", "timeout", 0);
    }
    if (abortedByCaller || externalSignal?.aborted) {
      throw new DomainApiError("请求已取消。", "aborted", 0);
    }
    if (error instanceof DomainApiError) {
      throw error;
    }
    throw new DomainApiError(
      options.fallbackMessage ?? "当前网络连接不稳定，请确认本地或云端服务已启动后重试。",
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

  const requestId = response.headers.get("X-Request-ID") || "";
  let payload: ApiResponse<T> | null = null;

  if (rawText) {
    try {
      payload = JSON.parse(rawText) as ApiResponse<T>;
    } catch {
      throw new DomainApiError(
        "服务返回了无法解析的响应格式，请稍后重试。",
        "invalid_json",
        response.status,
        requestId,
      );
    }
  }

  if (!response.ok || !payload || !payload.ok) {
    const errObj = (payload && !payload.ok ? payload.error : undefined) as
      | { code?: string; message?: string; details?: unknown }
      | undefined;
    const message =
      errObj?.message ||
      (response.status === 401
        ? "请先登录账号后再继续此操作。"
        : response.status === 403
          ? "当前账号暂无权限访问该内容或需先解锁对应方案。"
          : options.fallbackMessage || "请求未能完成，请稍后再试。");
    const code = errObj?.code || `http_${response.status}`;
    throw new DomainApiError(
      message,
      code,
      response.status,
      payload?.request_id || requestId,
      errObj?.details,
    );
  }

  return payload.data;
}
