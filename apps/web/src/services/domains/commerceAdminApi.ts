import type { ApiResponse } from "../../../../../shared/types/api";
import { getToken } from "../authState";

export type CommerceOrderStatus = "created" | "paid" | "delivered" | "refunded" | "closed";

export type EntitlementType = "deep_report" | "four_week_plan" | "full_courses";

export type EntitlementStatus = "active" | "revoked" | "expired";

export interface CommerceOrder {
  id: string;
  user_id: string;
  sku_id: string;
  amount_fen: number;
  currency: string;
  provider: string;
  platform: string;
  status: CommerceOrderStatus | string;
  out_trade_no: string;
  provider_txn_id?: string | null;
  sku_snapshot_json?: string | null;
  created_at: string;
  paid_at?: string | null;
  delivered_at?: string | null;
  closed_at?: string | null;
  refunded_at?: string | null;
  updated_at: string;
}

export interface Entitlement {
  id: string;
  user_id: string;
  entitlement_type: EntitlementType | string;
  source_order_id: string;
  starts_at?: string | null;
  ends_at?: string | null;
  status: EntitlementStatus | string;
  created_at: string;
  updated_at: string;
}

export interface ListAdminOrdersParams {
  status?: CommerceOrderStatus | "";
  limit?: number;
}

export interface ListAdminOrdersResult {
  enabled: boolean;
  items: CommerceOrder[];
  counts?: Record<string, number>;
  total?: number;
}

export interface RefundOrderResult {
  order: CommerceOrder;
  entitlements: Entitlement[];
}

export class CommerceAdminApiError extends Error {
  code: string;
  status: number;
  requestId: string;

  constructor(message: string, code: string, status: number, requestId = "") {
    super(message);
    this.name = "CommerceAdminApiError";
    this.code = code;
    this.status = status;
    this.requestId = requestId;
  }
}

const DEFAULT_BASE_URL = import.meta.env.DEV ? "http://127.0.0.1:5050" : "";

function getApiBaseUrl(): string {
  return (import.meta.env.VITE_SAFEHOME_API_BASE_URL ?? DEFAULT_BASE_URL).replace(/\/+$/, "");
}

function buildOrdersQuery(params: ListAdminOrdersParams = {}): string {
  const search = new URLSearchParams();
  if (params.status) {
    search.set("status", params.status);
  }
  if (typeof params.limit === "number" && Number.isFinite(params.limit) && params.limit > 0) {
    search.set("limit", String(Math.floor(params.limit)));
  }
  const query = search.toString();
  return query ? `/api/commerce/admin/orders?${query}` : "/api/commerce/admin/orders";
}

function authHeaders(): Record<string, string> {
  const token = getToken();
  return token ? { Authorization: `Bearer ${token}` } : {};
}

async function parseJsonPayload<T>(response: Response): Promise<ApiResponse<T> | null> {
  const text = await response.text();
  if (!text) return null;
  try {
    return JSON.parse(text) as ApiResponse<T>;
  } catch {
    throw new CommerceAdminApiError(
      "服务返回了无法识别的响应内容，请稍后再试。",
      "invalid_response",
      response.status,
      response.headers.get("X-Request-ID") || "",
    );
  }
}

function fallbackErrorMessage(status: number, defaultMessage: string): string {
  if (status === 401) return "需要先使用管理员账号登录工作台。";
  if (status === 403) return "当前账号无权访问商业化订单管理接口（仅限管理员）。";
  if (status === 404) return "商业化订单接口当前未开启或对应订单不存在。";
  if (status === 409) return "当前订单状态不允许执行该操作。";
  if (status === 503) return "当前环境支付服务暂不可用，请稍后重试。";
  return defaultMessage;
}

/**
 * 查询管理员订单列表。
 * 当后端 COMMERCE_ENABLED=0 返回 200 { enabled: false, orders: [], counts: {} } 或历史 404 时，
 * 静默返回 { enabled: false, items: [], counts: {} }，消除浏览器控制台 404 红字。
 */
export async function listAdminOrders(params: ListAdminOrdersParams = {}): Promise<ListAdminOrdersResult> {
  let response: Response;
  try {
    response = await fetch(`${getApiBaseUrl()}${buildOrdersQuery(params)}`, {
      method: "GET",
      headers: {
        "Content-Type": "application/json",
        ...authHeaders(),
      },
    });
  } catch {
    throw new CommerceAdminApiError("现在没能连接服务，请检查网络后再试。", "network_error", 0);
  }

  if (response.status === 404) {
    return { enabled: false, items: [], counts: {}, total: 0 };
  }

  const payload = await parseJsonPayload<{
    enabled?: boolean;
    items?: CommerceOrder[];
    orders?: CommerceOrder[];
    counts?: Record<string, number>;
    total?: number;
    count?: number;
  }>(response);
  const requestId = payload?.request_id || response.headers.get("X-Request-ID") || "";

  if (!response.ok || !payload || !payload.ok) {
    const errorBody = payload && !payload.ok ? payload.error : undefined;
    throw new CommerceAdminApiError(
      errorBody?.message || fallbackErrorMessage(response.status, "读取订单列表失败。"),
      errorBody?.code || "http_error",
      response.status,
      requestId,
    );
  }

  const data = payload.data;
  if (data && data.enabled === false) {
    return {
      enabled: false,
      items: [],
      counts: data.counts ?? {},
      total: 0,
    };
  }

  const items = Array.isArray(data?.items)
    ? data.items
    : Array.isArray(data?.orders)
      ? data.orders
      : [];

  return {
    enabled: true,
    items,
    counts: data?.counts,
    total: typeof data?.total === "number" ? data.total : typeof data?.count === "number" ? data.count : items.length,
  };
}

/**
 * 管理员执行退款并收回订单对应权益。
 */
export async function refundOrder(orderId: string, reason: string): Promise<RefundOrderResult> {
  const trimmedOrderId = orderId.trim();
  if (!trimmedOrderId) {
    throw new CommerceAdminApiError("缺少订单编号，无法执行退款。", "validation_error", 400);
  }

  let response: Response;
  try {
    response = await fetch(`${getApiBaseUrl()}/api/commerce/orders/${encodeURIComponent(trimmedOrderId)}/refund`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...authHeaders(),
      },
      body: JSON.stringify({ reason: reason.trim() }),
    });
  } catch {
    throw new CommerceAdminApiError("现在没能连接服务，请检查网络后再试。", "network_error", 0);
  }

  const payload = await parseJsonPayload<RefundOrderResult>(response);
  const requestId = payload?.request_id || response.headers.get("X-Request-ID") || "";

  if (!response.ok || !payload || !payload.ok) {
    const errorBody = payload && !payload.ok ? payload.error : undefined;
    throw new CommerceAdminApiError(
      errorBody?.message || fallbackErrorMessage(response.status, "退款操作失败。"),
      errorBody?.code || "http_error",
      response.status,
      requestId,
    );
  }

  return payload.data;
}

export const commerceAdminApi = {
  listAdminOrders,
  refundOrder,
};
