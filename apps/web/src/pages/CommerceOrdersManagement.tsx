import { PageHeader } from "../components/WebUi";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  CommerceAdminApiError,
  listAdminOrders,
  refundOrder,
  type CommerceOrder,
  type CommerceOrderStatus,
  type Entitlement,
} from "../services/domains/commerceAdminApi";

type LoadState = "loading" | "ready" | "disabled" | "error";

const ORDER_STATUS_OPTIONS: ReadonlyArray<{ value: "" | CommerceOrderStatus; label: string }> = [
  { value: "", label: "全部状态" },
  { value: "created", label: "待支付" },
  { value: "paid", label: "已支付" },
  { value: "delivered", label: "已生效" },
  { value: "refunded", label: "已退款" },
  { value: "closed", label: "已关闭" },
];

const ORDER_STATUS_LABELS: Record<string, string> = {
  created: "待支付",
  paid: "已支付",
  delivered: "已生效",
  refunded: "已退款",
  closed: "已关闭",
};

const PLATFORM_LABELS: Record<string, string> = {
  android: "安卓端",
  ios: "苹果端",
  pc: "电脑端",
};

const PROVIDER_LABELS: Record<string, string> = {
  wechat_virtual: "微信虚拟支付",
  wechat_pay: "微信支付",
  mock: "体验环境通道",
};

const SKU_LABELS: Record<string, string> = {
  deep_report_single: "近 30 天深度报告",
  four_week_plan: "四周安心陪伴方案",
  full_courses: "完整课程小节",
};

const ENTITLEMENT_LABELS: Record<string, string> = {
  deep_report: "近 30 天深度报告",
  four_week_plan: "四周安心陪伴方案",
  full_courses: "完整课程小节",
};

const ENTITLEMENT_STATUS_LABELS: Record<string, string> = {
  active: "生效中",
  revoked: "已收回",
  expired: "已到期",
};

function formatTime(value?: string | null): string {
  if (!value) return "—";
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? value : parsed.toLocaleString("zh-CN");
}

function formatAmount(amountFen: number, currency = "CNY"): string {
  const fen = Number.isFinite(amountFen) ? amountFen : 0;
  const yuan = (fen / 100).toFixed(2);
  return `${currency === "CNY" ? "¥" : `${currency} `}${yuan}`;
}

function resolveSkuTitle(order: CommerceOrder): string {
  if (order.sku_snapshot_json) {
    try {
      const parsed = JSON.parse(order.sku_snapshot_json) as { title?: unknown; name?: unknown };
      if (typeof parsed.title === "string" && parsed.title.trim()) return parsed.title.trim();
      if (typeof parsed.name === "string" && parsed.name.trim()) return parsed.name.trim();
    } catch {
      // ignore invalid snapshot json
    }
  }
  return SKU_LABELS[order.sku_id] || order.sku_id || "陪伴方案";
}

function canRefundOrder(order: CommerceOrder): boolean {
  return order.status === "paid" || order.status === "delivered";
}

function statusPillClass(status: string): string {
  if (status === "delivered" || status === "paid") return "privacyStatus privacyStatus--completed";
  if (status === "created") return "privacyStatus privacyStatus--pending";
  return "privacyStatus privacyStatus--cancelled";
}

function formatOrderError(error: unknown, fallback: string): string {
  if (error instanceof CommerceAdminApiError) {
    return error.requestId ? `${error.message}（单据号：${error.requestId}）` : error.message;
  }
  return error instanceof Error ? error.message : fallback;
}

export function CommerceOrdersManagement() {
  const [statusFilter, setStatusFilter] = useState<"" | CommerceOrderStatus>("");
  const [limit, setLimit] = useState<number>(50);
  const [orders, setOrders] = useState<CommerceOrder[]>([]);
  const [loadState, setLoadState] = useState<LoadState>("loading");
  const [statusMessage, setStatusMessage] = useState("正在同步方案订单台账…");
  const [selectedOrder, setSelectedOrder] = useState<CommerceOrder | null>(null);
  const [refundReason, setRefundReason] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [lastRefundEntitlements, setLastRefundEntitlements] = useState<Entitlement[]>([]);

  const loadOrders = useCallback(async (nextStatus = statusFilter, nextLimit = limit) => {
    setLoadState("loading");
    setStatusMessage("正在读取方案订单台账…");
    try {
      const result = await listAdminOrders({
        status: nextStatus || undefined,
        limit: nextLimit,
      });
      if (!result.enabled) {
        setOrders([]);
        setSelectedOrder(null);
        setLoadState("disabled");
        setStatusMessage("当前环境暂未开启付费方案服务，台账处于静默保护状态。");
        return;
      }
      setOrders(result.items);
      setSelectedOrder((current) =>
        current ? result.items.find((item) => item.id === current.id && canRefundOrder(item)) || null : null,
      );
      setLoadState("ready");
      setStatusMessage(
        result.items.length
          ? `共整理出 ${result.items.length} 笔方案订单记录。`
          : "当前筛选条件下还没有订单记录。",
      );
    } catch (error) {
      setOrders([]);
      setLoadState("error");
      setStatusMessage(formatOrderError(error, "订单台账暂时没能读取成功，请稍后重试。"));
    }
  }, [limit, statusFilter]);

  useEffect(() => {
    void loadOrders(statusFilter, limit);
  }, [loadOrders, statusFilter, limit]);

  const metrics = useMemo(() => {
    const refundable = orders.filter(canRefundOrder).length;
    const refunded = orders.filter((item) => item.status === "refunded").length;
    const closed = orders.filter((item) => item.status === "closed").length;
    return {
      total: orders.length,
      refundable,
      refunded,
      closed,
    };
  }, [orders]);

  function openRefundPanel(order: CommerceOrder) {
    setSelectedOrder(order);
    setRefundReason("");
    setLastRefundEntitlements([]);
  }

  async function handleRefundSubmit() {
    if (!selectedOrder || submitting) return;
    const trimmedReason = refundReason.trim();
    if (!trimmedReason) {
      setStatusMessage("请先简要填写退款原因，以便在台账中留存核对记录。");
      return;
    }
    const confirmed = window.confirm(
      `确认对单号 ${selectedOrder.out_trade_no}（${formatAmount(selectedOrder.amount_fen, selectedOrder.currency)}）办理原路退款并收回对应方案权益吗？`,
    );
    if (!confirmed) return;

    setSubmitting(true);
    setStatusMessage(`正在为单号 ${selectedOrder.out_trade_no} 办理退款并收回权益…`);
    try {
      const result = await refundOrder(selectedOrder.id, trimmedReason);
      setLastRefundEntitlements(result.entitlements || []);
      setRefundReason("");
      setSelectedOrder(null);
      await loadOrders(statusFilter, limit);
      const revokedCount = (result.entitlements || []).filter((item) => item.status === "revoked").length;
      setLoadState("ready");
      setStatusMessage(
        `单号 ${result.order.out_trade_no} 已完成退款，同步收回 ${revokedCount} 项关联方案权益。`,
      );
    } catch (error) {
      setLoadState("error");
      setStatusMessage(formatOrderError(error, "退款未能完成，原订单状态与方案权益保持不变。"));
    } finally {
      setSubmitting(false);
    }
  }

  const bannerClass =
    loadState === "error"
      ? "status error"
      : loadState === "loading"
        ? "status loading"
        : loadState === "ready"
          ? "status success"
          : "status";

  return (
    <section className="dashboardShell operationsGovernance" aria-label="商业化订单与退款管理">
      <PageHeader className="dashboardHeader operationsHeader">
        <div>
          <h1>方案订单与退款台账</h1>
          <p className="summary">
            核对陪伴方案与深度报告的订单状态、支付明细，并为需要退订的家庭办理原路退款与权益收回。
          </p>
        </div>
        <div className="dashboardActions">
          <span className={`countBadge ${loadState === "disabled" ? "gateBlocked" : ""}`}>
            {loadState === "disabled"
              ? "付费服务未开启"
              : loadState === "ready"
                ? "台账服务正常"
                : "正在同步"}
          </span>
          <button
            type="button"
            className="secondaryButton"
            disabled={loadState === "loading" || submitting}
            onClick={() => {
              void loadOrders(statusFilter, limit);
            }}
          >
            {loadState === "loading" ? "正在同步…" : "刷新台账"}
          </button>
        </div>
      </PageHeader>

      <div className={bannerClass} role="status" aria-live="polite">
        {statusMessage}
      </div>

      {loadState === "disabled" ? (
        <section className="guidanceBox" aria-label="商业化开关状态说明">
          <h2>当前环境暂未开启付费方案服务</h2>
          <p>
            体验与试点阶段默认不开放付费下单，订单与支付接口均处于安全静默状态。如需在联调或正式环境中核对订单台账与退款流程，请由部署负责人在服务端开启付费方案服务后刷新本页。
          </p>
        </section>
      ) : null}

      <details className="rdExportHistoryDrawer" style={{ marginBottom: 14 }}>
        <summary>查看订单与退款规则说明</summary>
        <p className="rdScopeFootnote" style={{ marginTop: 8 }}>
          办理退款时，系统先通过原支付渠道退回实付金额，确认成功后再同步收回对应方案权益并留存审计台账。
        </p>
      </details>

      {loadState !== "disabled" ? (
        <>
          <div className="metricGrid" aria-label="订单状态概览">
            <article className="metricCard">
              <strong>{metrics.total}</strong>
              <span>当前筛选订单</span>
            </article>
            <article className="metricCard">
              <strong>{metrics.refundable}</strong>
              <span>已生效（可办理退款）</span>
            </article>
            <article className="metricCard">
              <strong>{metrics.refunded}</strong>
              <span>已办理退款</span>
            </article>
            <article className="metricCard">
              <strong>{metrics.closed}</strong>
              <span>超时或已关闭</span>
            </article>
          </div>

          <section className="panel" aria-label="订单筛选与列表">
            <div className="panelHeading">
              <div>
                <span className="panelKicker">订单台账</span>
                <h2>方案订单明细</h2>
              </div>
              <div className="privacyReviewToolbar">
                <label>
                  <span>订单状态</span>
                  <select
                    aria-label="按订单状态筛选"
                    value={statusFilter}
                    disabled={loadState === "loading" || submitting}
                    onChange={(event) => {
                      setStatusFilter(event.target.value as "" | CommerceOrderStatus);
                    }}
                  >
                    {ORDER_STATUS_OPTIONS.map((option) => (
                      <option key={option.value || "all"} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  <span>显示范围</span>
                  <select
                    aria-label="每页显示条数"
                    value={limit}
                    disabled={loadState === "loading" || submitting}
                    onChange={(event) => {
                      setLimit(Number(event.target.value) || 50);
                    }}
                  >
                    <option value={50}>最近 50 笔</option>
                    <option value={100}>最近 100 笔</option>
                    <option value={200}>最近 200 笔</option>
                  </select>
                </label>
              </div>
            </div>

            {orders.length ? (
              <div className="admin-table-wrap">
                <table className="admin-table">
                  <thead>
                    <tr>
                      <th>商户单号</th>
                      <th>方案内容</th>
                      <th>实付金额</th>
                      <th>支付终端与通道</th>
                      <th>当前状态</th>
                      <th>时间记录</th>
                      <th>台账操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    {orders.map((order) => {
                      const skuTitle = resolveSkuTitle(order);
                      const refundable = canRefundOrder(order);
                      const isSelected = selectedOrder?.id === order.id;
                      return (
                        <tr key={order.id}>
                          <td>
                            <strong>{order.out_trade_no}</strong>
                            <div><small>台账编号：{order.id}</small></div>
                            {order.provider_txn_id ? <div><small>渠道流水：{order.provider_txn_id}</small></div> : null}
                          </td>
                          <td>
                            <strong>{skuTitle}</strong>
                          </td>
                          <td>
                            <strong>{formatAmount(order.amount_fen, order.currency)}</strong>
                          </td>
                          <td>
                            <div>{PLATFORM_LABELS[order.platform] || order.platform || "—"}</div>
                            <small>{PROVIDER_LABELS[order.provider] || order.provider || "—"}</small>
                          </td>
                          <td>
                            <span className={statusPillClass(order.status)}>
                              {ORDER_STATUS_LABELS[order.status] || "待核对"}
                            </span>
                          </td>
                          <td>
                            <div>下单：{formatTime(order.created_at)}</div>
                            {order.paid_at ? <div>支付：{formatTime(order.paid_at)}</div> : null}
                            {order.delivered_at ? <div>生效：{formatTime(order.delivered_at)}</div> : null}
                            {order.refunded_at ? <div>退款：{formatTime(order.refunded_at)}</div> : null}
                            {order.closed_at ? <div>关闭：{formatTime(order.closed_at)}</div> : null}
                          </td>
                          <td>
                            {refundable ? (
                              <button
                                type="button"
                                className={isSelected ? "secondaryButton" : "dangerButton"}
                                disabled={submitting}
                                onClick={() => openRefundPanel(order)}
                              >
                                {isSelected ? "正在核对退款" : "办理退款"}
                              </button>
                            ) : (
                              <span>{order.status === "refunded" ? "已退回款项" : "无需退款"}</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="emptyState">
                {loadState === "loading" ? "正在读取方案订单台账…" : "当前筛选条件下没有方案订单记录。"}
              </p>
            )}
          </section>

          {selectedOrder ? (
            <section className="reviewCase" aria-label="执行退款并收回权益">
              <div className="reviewCaseSummary">
                <div>
                  <span className="panelKicker">退款核对单</span>
                  <h2>办理原路退款并收回方案权益</h2>
                </div>
                <div className="detailSectionRows">
                  <div className="detailRow">
                    <span className="detailLabel">商户单号</span>
                    <span className="detailValue"><strong>{selectedOrder.out_trade_no}</strong>（台账编号：{selectedOrder.id}）</span>
                  </div>
                  <div className="detailRow">
                    <span className="detailLabel">方案内容</span>
                    <span className="detailValue">{resolveSkuTitle(selectedOrder)}</span>
                  </div>
                  <div className="detailRow">
                    <span className="detailLabel">退回金额</span>
                    <span className="detailValue"><strong>{formatAmount(selectedOrder.amount_fen, selectedOrder.currency)}</strong></span>
                  </div>
                  <div className="detailRow">
                    <span className="detailLabel">当前状态</span>
                    <span className="detailValue">{ORDER_STATUS_LABELS[selectedOrder.status] || "已生效"}</span>
                  </div>
                </div>
              </div>
              <div className="reviewForm">
                <label className="privacyNoteField">
                  <span>退款原因说明（必填，记入台账操作记录）</span>
                  <textarea
                    rows={3}
                    value={refundReason}
                    disabled={submitting}
                    placeholder="请简要写明退款原因，例如：家长主动申请退订、重复下单核销或联调测试订单回收"
                    onChange={(event) => setRefundReason(event.target.value)}
                  />
                </label>
                <div className="buttonRow">
                  <button
                    type="button"
                    className="secondaryButton"
                    disabled={submitting}
                    onClick={() => {
                      setSelectedOrder(null);
                      setRefundReason("");
                    }}
                  >
                    暂不办理
                  </button>
                  <button
                    type="button"
                    className="dangerButton"
                    disabled={submitting || !refundReason.trim()}
                    onClick={() => {
                      void handleRefundSubmit();
                    }}
                  >
                    {submitting ? "正在办理退款…" : "确认退款并收回权益"}
                  </button>
                </div>
              </div>
            </section>
          ) : null}

          {lastRefundEntitlements.length ? (
            <section className="panel" aria-label="最近一次退款收回的权益">
              <div className="panelHeading">
                <div>
                  <span className="panelKicker">权益变动回执</span>
                  <h2>已同步收回的方案权益</h2>
                </div>
              </div>
              <div className="detailSectionRows">
                {lastRefundEntitlements.map((item) => (
                  <div className="detailRow" key={item.id}>
                    <span className="detailLabel">{ENTITLEMENT_LABELS[item.entitlement_type] || "方案权益"}</span>
                    <span className="detailValue">
                      状态：<strong>{ENTITLEMENT_STATUS_LABELS[item.status] || "已收回"}</strong>，更新时间：{formatTime(item.updated_at)}
                    </span>
                  </div>
                ))}
              </div>
            </section>
          ) : null}
        </>
      ) : null}
    </section>
  );
}
