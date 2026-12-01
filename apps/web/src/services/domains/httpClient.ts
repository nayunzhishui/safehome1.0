// Author: Antigravity | Date: 2026-11-24 | Tool created by Antigravity
import type { ApiResponse } from "../../../../../shared/types/api";
import { getToken } from "../authState";

const DEFAULT_BASE_URL = import.meta.env.DEV ? "http://127.0.0.1:5050" : "";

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

  let response: Response;
  try {
    response = await fetch(buildApiUrl(path), {
      method,
      headers,
      body: serializedBody,
    });
  } catch {
    throw new DomainApiError(
      options.fallbackMessage ?? "当前网络连接不稳定，请确认本地或云端服务已启动后重试。",
      "network_error",
      0,
    );
  }

  if (response.status === 404 && options.fallbackOn404 !== undefined) {
    return options.fallbackOn404;
  }

  const requestId = response.headers.get("X-Request-ID") || "";
  const rawText = await response.text();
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
