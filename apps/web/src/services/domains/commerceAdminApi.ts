// Author: Antigravity | Date: 2026-12-14 | Tool created by Antigravity
import { DomainApiError, requestDomainJson } from "./httpClient";

export type CommerceOrderStatus =
  | "pending_prepay"
  | "created"
  | "prepay_failed"
  | "paid"
  | "delivered"
  | "refunded"
  | "closed";

export type CommerceReconcileStatus =
  | "none"
  | "late_paid_fulfilled"
  | "late_paid_refund_pending"
  | "refunded";

export type CommerceAdminRefundStatus =
  | "none"
  | "refund_pending"
  | "refund_failed"
  | "refunded";

export type CommerceOrderFilterStatus =
  | ""
  | CommerceOrderStatus
  | "late_paid_pending_refund"
  | "late_paid_refund_pending"
  | "late_paid_fulfilled"
  | "refund_pending"
  | "refund_failed";

export type EntitlementType = "deep_report" | "four_week_plan" | "full_courses";
export type EntitlementStatus = "active" | "revoked" | "expired";

export interface CommerceOrder {
  id: string;
  user_id?: string | null;
  sku_id: string;
  amount_fen: number;
  paid_amount_fen?: number | null;
  currency: string;
  provider?: string | null;
  payment_channel?: string | null;
  platform: string;
  status: CommerceOrderStatus | string;
  reconcile_status?: CommerceReconcileStatus | string | null;
  refund_status?: CommerceAdminRefundStatus | string | null;
  out_trade_no?: string | null;
  provider_txn_id?: string | null;
  transaction_id?: string | null;
  provider_order_no?: string | null;
  sku_snapshot_json?: string | null;
  expires_at?: string | null;
  created_at: string;
  paid_at?: string | null;
  delivered_at?: string | null;
  closed_at?: string | null;
  refunded_at?: string | null;
  updated_at?: string | null;
}

export interface Entitlement {
  id: string;
  user_id?: string;
  entitlement_type: EntitlementType | string;
  source_order_id: string;
  starts_at?: string | null;
  ends_at?: string | null;
  status: EntitlementStatus | string;
  created_at: string;
  updated_at: string;
}

export interface CommerceRefundRecord {
  id: string;
  out_refund_no: string;
  order_id: string;
  provider_refund_id?: string | null;
  amount_fen: number;
  reason?: string | null;
  status: "pending" | "succeeded" | "failed" | string;
  created_at: string;
  updated_at: string;
}

export interface ListAdminOrdersParams {
  status?: CommerceOrderFilterStatus;
  q?: string;
  limit?: number;
  offset?: number;
}

export interface ListAdminOrdersResult {
  enabled: boolean;
  items: CommerceOrder[];
  counts?: Record<string, number>;
  total: number;
  limit: number;
  offset: number;
}

export interface RefundOrderResult {
  order: CommerceOrder;
  entitlements: Entitlement[];
  refund?: CommerceRefundRecord | null;
  refund_state?: "completed" | "pending" | string;
  entitlements_revoked?: boolean;
}

interface RawAdminOrdersPayload {
  enabled?: boolean;
  items?: CommerceOrder[];
  orders?: CommerceOrder[];
  counts?: Record<string, number>;
  total?: number;
  count?: number;
  limit?: number;
  offset?: number;
}

export { DomainApiError as CommerceAdminApiError };

function clampInteger(value: number | undefined, fallback: number, min: number, max: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, Math.trunc(value)));
}

function buildOrdersQuery(params: ListAdminOrdersParams = {}): string {
  const search = new URLSearchParams();
  if (params.status) {
    search.set("status", params.status);
  }
  const keyword = params.q?.trim().slice(0, 191);
  if (keyword) {
    search.set("q", keyword);
  }
  const limit = clampInteger(params.limit, 20, 1, 200);
  const offset = clampInteger(params.offset, 0, 0, 1000000);
  search.set("limit", String(limit));
  if (offset > 0) {
    search.set("offset", String(offset));
  }
  const query = search.toString();
  return query ? `/api/commerce/admin/orders?${query}` : "/api/commerce/admin/orders";
}

/**
 * 纯只读查询管理员订单分页列表（严格保持 GET 零写库）。
 * 当后端 COMMERCE_ENABLED=0 返回 200 { enabled: false } 或 404 时，
 * 静默返回关闭态，不触发写操作或误报 500。
 */
export async function listAdminOrders(
  params: ListAdminOrdersParams = {},
  options: { signal?: AbortSignal } = {},
): Promise<ListAdminOrdersResult> {
  const limit = clampInteger(params.limit, 20, 1, 200);
  const offset = clampInteger(params.offset, 0, 0, 1000000);

  const data = await requestDomainJson<RawAdminOrdersPayload>(buildOrdersQuery({ ...params, limit, offset }), {
    method: "GET",
    signal: options.signal,
    fallbackOn404: { enabled: false, items: [], orders: [], counts: {}, total: 0, count: 0, limit, offset },
    fallbackMessage: "读取订单台账失败，请确认管理员身份与网络状态。",
  });

  if (!data || data.enabled === false) {
    return {
      enabled: false,
      items: [],
      counts: data?.counts ?? {},
      total: 0,
      limit,
      offset: 0,
    };
  }

  const items = Array.isArray(data.items)
    ? data.items
    : Array.isArray(data.orders)
      ? data.orders
      : [];

  return {
    enabled: true,
    items,
    counts: data.counts,
    total:
      typeof data.total === "number"
        ? data.total
        : typeof data.count === "number"
          ? data.count
          : items.length,
    limit: typeof data.limit === "number" ? data.limit : limit,
    offset: typeof data.offset === "number" ? data.offset : offset,
  };
}

/**
 * 管理员发起订单原路退款。
 * 返回结果严格保留后端 refund_state（completed / pending）与 entitlements_revoked 真实状态。
 */
export async function refundOrder(
  orderId: string,
  reason: string,
  options: { paymentChannel?: string } = {},
): Promise<RefundOrderResult> {
  const trimmedOrderId = orderId.trim();
  if (!trimmedOrderId) {
    throw new DomainApiError("缺少订单编号，无法执行退款。", "validation_error", 400);
  }
  const body: Record<string, string> = { reason: reason.trim() };
  if (options.paymentChannel?.trim()) {
    body.payment_channel = options.paymentChannel.trim();
  }
  return requestDomainJson<RefundOrderResult>(
    `/api/commerce/orders/${encodeURIComponent(trimmedOrderId)}/refund`,
    {
      method: "POST",
      body,
      fallbackMessage: "退款申请未能完成，请核对订单状态后重试。",
    },
  );
}

export const commerceAdminApi = {
  listAdminOrders,
  refundOrder,
};
