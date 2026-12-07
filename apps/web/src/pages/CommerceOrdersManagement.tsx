// Author: Antigravity | Date: 2026-12-07 | Tool created by Antigravity
import { useCallback, useEffect, useMemo, useState } from "react";

import { copyToClipboard, downloadTextFile } from "../components/admin/benchmarkLabels";
import { PageHeader } from "../components/WebUi";
import {
  CommerceAdminApiError,
  listAdminOrders,
  refundOrder,
  type CommerceOrder,
  type CommerceOrderStatus,
  type Entitlement,
} from "../services/domains/commerceAdminApi";

type LoadState = "loading" | "ready" | "disabled" | "error";
type OrderFilterValue = "" | "refundable" | CommerceOrderStatus;

interface ToastMessage {
  text: string;
  tone: "success" | "info" | "error";
}

const ORDER_STATUS_OPTIONS: ReadonlyArray<{ value: OrderFilterValue; label: string }> = [
  { value: "", label: "全部状态" },
  { value: "refundable", label: "可办理退款（已支付 / 已生效）" },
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
  h5: "网页端",
};

const PROVIDER_LABELS: Record<string, string> = {
  wechat_virtual: "微信虚拟支付",
  wechat_jsapi: "微信支付",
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

const REFUND_REASON_TEMPLATES: readonly string[] = [
  "家长主动申请退订",
  "重复下单核销退回",
  "联调测试订单回收",
];

function formatTime(value?: string | null): string {
  if (!value) return "—";
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime())
    ? value
    : parsed.toLocaleString("zh-CN", {
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
      });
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

function statusPillTone(status: string): string {
  if (status === "delivered" || status === "paid") return "wbPill wbPill--teal";
  if (status === "created") return "wbPill wbPill--warn";
  return "wbPill wbPill--neutral";
}

function formatOrderError(error: unknown, fallback: string): string {
  if (error instanceof CommerceAdminApiError) {
    return error.requestId
      ? `${error.message}（错误码：${error.code}，请求编号：${error.requestId}）`
      : `${error.message}（错误码：${error.code}）`;
  }
  return error instanceof Error ? error.message : fallback;
}

function csvSafeCell(value: string): string {
  const normalized = String(value ?? "");
  const formulaSafe = /^[=+\-@\t\r]/.test(normalized.trimStart()) ? `'${normalized}` : normalized;
  return /[",\r\n]/.test(formulaSafe) ? `"${formulaSafe.replace(/"/g, '""')}"` : formulaSafe;
}

export function CommerceOrdersManagement() {
  const [statusFilter, setStatusFilter] = useState<OrderFilterValue>("");
  const [searchQuery, setSearchQuery] = useState("");
  const [limit, setLimit] = useState<number>(50);
  const [allOrders, setAllOrders] = useState<CommerceOrder[]>([]);
  const [serverCounts, setServerCounts] = useState<Record<string, number> | null>(null);
  const [loadState, setLoadState] = useState<LoadState>("loading");
  const [loadError, setLoadError] = useState("");
  const [toast, setToast] = useState<ToastMessage | null>(null);

  const [selectedOrder, setSelectedOrder] = useState<CommerceOrder | null>(null);
  const [refundReason, setRefundReason] = useState("");
  const [confirmSuffix, setConfirmSuffix] = useState("");
  const [drawerError, setDrawerError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [lastRefundEntitlements, setLastRefundEntitlements] = useState<Entitlement[]>([]);

  const notify = useCallback((text: string, tone: ToastMessage["tone"] = "info") => {
    setToast({ text, tone });
  }, []);

  useEffect(() => {
    if (!toast) return undefined;
    const timer = window.setTimeout(() => setToast(null), 5000);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const loadOrders = useCallback(
    async (nextLimit = limit, showRefreshToast = false) => {
      setLoadState("loading");
      setLoadError("");
      try {
        const result = await listAdminOrders({ limit: nextLimit });
        if (!result.enabled) {
          setAllOrders([]);
          setServerCounts(result.counts ?? {});
          setSelectedOrder(null);
          setLoadState("disabled");
          if (showRefreshToast) {
            notify("已刷新台账状态：当前环境保持付费服务静默保护。", "info");
          }
          return;
        }
        setAllOrders(result.items);
        setServerCounts(result.counts && Object.keys(result.counts).length ? result.counts : null);
        setSelectedOrder((current) =>
          current ? result.items.find((item) => item.id === current.id && canRefundOrder(item)) || null : null,
        );
        setLoadState("ready");
        if (showRefreshToast) {
          notify(`已刷新方案订单台账，共加载 ${result.items.length} 笔记录。`, "success");
        }
      } catch (error) {
        const message = formatOrderError(error, "订单台账暂时没能读取成功，请稍后重试。");
        setAllOrders([]);
        setLoadState("error");
        setLoadError(message);
        notify(message, "error");
      }
    },
    [limit, notify],
  );

  useEffect(() => {
    void loadOrders(limit, false);
  }, [loadOrders, limit]);

  const globalMetrics = useMemo(() => {
    if (serverCounts && Object.keys(serverCounts).length > 0) {
      const paid = Number(serverCounts.paid || 0);
      const delivered = Number(serverCounts.delivered || 0);
      const refunded = Number(serverCounts.refunded || 0);
      const closed = Number(serverCounts.closed || 0);
      const created = Number(serverCounts.created || 0);
      const total = Number(serverCounts.total ?? paid + delivered + refunded + closed + created);
      return {
        total,
        refundable: paid + delivered,
        refunded,
        closed,
      };
    }
    return {
      total: allOrders.length,
      refundable: allOrders.filter(canRefundOrder).length,
      refunded: allOrders.filter((item) => item.status === "refunded").length,
      closed: allOrders.filter((item) => item.status === "closed").length,
    };
  }, [allOrders, serverCounts]);

  const filteredOrders = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return allOrders.filter((order) => {
      if (statusFilter === "refundable" && !canRefundOrder(order)) return false;
      if (statusFilter && statusFilter !== "refundable" && order.status !== statusFilter) return false;
      if (!q) return true;
      const haystack = [
        order.out_trade_no,
        order.id,
        order.provider_txn_id || "",
        order.sku_id,
        resolveSkuTitle(order),
      ]
        .join(" ")
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [allOrders, searchQuery, statusFilter]);

  function openRefundDrawer(order: CommerceOrder) {
    setSelectedOrder(order);
    setRefundReason("");
    setConfirmSuffix("");
    setDrawerError("");
  }

  function closeRefundDrawer() {
    if (submitting) return;
    setSelectedOrder(null);
    setRefundReason("");
    setConfirmSuffix("");
    setDrawerError("");
  }

  async function handleCopy(label: string, value: string) {
    const copied = await copyToClipboard(value);
    notify(copied ? `已复制${label}：${value}` : "复制失败，请手动选中单号复制。", copied ? "success" : "error");
  }

  function handleExportCsv() {
    if (!filteredOrders.length) {
      notify("当前筛选结果为空，暂无可导出的脱敏订单记录。", "info");
      return;
    }
    const headers = [
      "商户单号",
      "台账编号",
      "渠道流水号",
      "方案名称",
      "实付金额（元）",
      "币种",
      "终端",
      "支付通道",
      "订单状态",
      "下单时间",
      "支付时间",
      "生效时间",
      "退款时间",
      "关闭时间",
    ];
    const rows = filteredOrders.map((order) => [
      order.out_trade_no,
      order.id,
      order.provider_txn_id || "",
      resolveSkuTitle(order),
      (Number(order.amount_fen || 0) / 100).toFixed(2),
      order.currency || "CNY",
      PLATFORM_LABELS[order.platform] || order.platform || "",
      PROVIDER_LABELS[order.provider] || order.provider || "",
      ORDER_STATUS_LABELS[order.status] || order.status,
      order.created_at || "",
      order.paid_at || "",
      order.delivered_at || "",
      order.refunded_at || "",
      order.closed_at || "",
    ]);
    const csv = `\uFEFF${[headers, ...rows].map((line) => line.map(csvSafeCell).join(",")).join("\n")}`;
    const stamp = new Date().toISOString().slice(0, 10);
    downloadTextFile(csv, `safehome_commerce_orders_redacted_${stamp}.csv`, "text/csv; charset=utf-8");
    notify(`已导出 ${filteredOrders.length} 笔脱敏订单台账（CSV）。`, "success");
  }

  const expectedSuffix = selectedOrder ? selectedOrder.out_trade_no.slice(-6) : "";
  const suffixMatched =
    Boolean(selectedOrder) &&
    confirmSuffix.trim().toLowerCase() === expectedSuffix.trim().toLowerCase() &&
    expectedSuffix.length > 0;

  async function handleRefundSubmit() {
    if (!selectedOrder || submitting) return;
    const trimmedReason = refundReason.trim();
    if (!trimmedReason) {
      setDrawerError("请先填写退款原因，以便在审计台账中留存核对记录。");
      return;
    }
    if (!suffixMatched) {
      setDrawerError(`请输入商户单号后 6 位（${expectedSuffix}）以确认办理退款。`);
      return;
    }

    setSubmitting(true);
    setDrawerError("");
    try {
      const result = await refundOrder(selectedOrder.id, trimmedReason);
      const revokedCount = (result.entitlements || []).filter((item) => item.status === "revoked").length;
      setLastRefundEntitlements(result.entitlements || []);
      setSelectedOrder(null);
      setRefundReason("");
      setConfirmSuffix("");
      await loadOrders(limit, false);
      notify(
        `单号 ${result.order.out_trade_no} 已完成原路退款，并同步收回 ${revokedCount} 项关联方案权益。`,
        "success",
      );
    } catch (error) {
      const message = formatOrderError(error, "退款未能完成，原订单状态与方案权益保持不变。");
      setDrawerError(message);
      notify(message, "error");
    } finally {
      setSubmitting(false);
    }
  }

  const headerPill =
    loadState === "disabled"
      ? { label: "付费服务静默保护", cls: "wbPill wbPill--warn" }
      : loadState === "ready"
        ? { label: "台账服务正常", cls: "wbPill wbPill--teal" }
        : loadState === "error"
          ? { label: "台账读取异常", cls: "wbPill wbPill--danger" }
          : { label: "正在同步", cls: "wbPill wbPill--neutral" };

  return (
    <section className="dashboardShell operationsGovernance wbBenchStack" aria-label="方案订单与退款台账">
      <PageHeader className="dashboardHeader operationsHeader">
        <div>
          <h1>方案订单与退款台账</h1>
          <p className="summary">
            核对陪伴方案与深度报告的订单状态、支付明细，并为需要退订的家庭办理原路退款与权益收回。
          </p>
        </div>
        <div className="dashboardActions">
          <a className="secondaryButton" href="/dashboard">
            返回总览
          </a>
          <button
            type="button"
            className="secondaryButton"
            disabled={loadState === "loading" || submitting}
            onClick={() => void loadOrders(limit, true)}
          >
            {loadState === "loading" ? "同步中…" : "刷新台账"}
          </button>
          <span className={headerPill.cls}>{headerPill.label}</span>
        </div>
      </PageHeader>

      {toast ? (
        <div
          className={`wbToast wbToast--${toast.tone} wbFloatingToast`}
          role={toast.tone === "error" ? "alert" : "status"}
          aria-live="polite"
        >
          <span>{toast.text}</span>
          <button
            type="button"
            className="wbToastDismiss"
            aria-label="关闭提示"
            onClick={() => setToast(null)}
          >
            ×
          </button>
        </div>
      ) : null}

      {loadState === "disabled" ? (
        <section className="wbPane wbBenchPane wbSilentGuardCard" aria-label="付费方案静默保护说明">
          <div className="wbPaneHeader">
            <div>
              <h2>当前环境处于付费服务静默保护状态</h2>
              <p className="rdScopeFootnote">
                管理端只读查询接口已返回静默关闭态，不触发业务建单或支付回调。
              </p>
            </div>
            <span className="wbPill wbPill--neutral">COMMERCE_ENABLED = 0</span>
          </div>
          <p className="wbGuardBody">
            体验与试点阶段默认不开放付费方案定价与下单，所有下单、支付及权益扣款接口均处于安全锁死状态。如需在获批联调或正式环境中核对订单台账与退款流程，请由部署负责人在服务端完成商业化开关与渠道密钥校验后刷新本页。
          </p>
          <div className="wbBenchKpiStrip">
            <div className="wbBenchKpiCell">
              <span>用户端下单入口</span>
              <strong>已关闭（禁售锁生效）</strong>
            </div>
            <div className="wbBenchKpiCell">
              <span>方案定价状态</span>
              <strong>未定价（全量禁售）</strong>
            </div>
            <div className="wbBenchKpiCell">
              <span>退款核销规则</span>
              <strong>先退实付再收回权益</strong>
            </div>
            <div className="wbBenchKpiCell">
              <span>台账接口响应</span>
              <strong className="wbTabular">200 静默保护（零报错）</strong>
            </div>
          </div>
          <details className="wbSourceDetails">
            <summary>查看订单与退款规则说明</summary>
            <p className="rdScopeFootnote" style={{ marginTop: 8 }}>
              办理退款时，系统先通过原支付渠道退回实付金额，复用同一退款单号防止重复退款；确认渠道返回成功后再同步收回关联方案权益并记入不可篡改审计台账。
            </p>
          </details>
        </section>
      ) : null}

      {loadState === "error" ? (
        <section className="wbPane wbBenchPane" aria-label="台账加载异常">
          <div className="wbEmptyPane wbEmptyPane--compact">
            <strong>暂时无法读取方案订单台账</strong>
            <p>{loadError || "请确认当前已登录具名管理员账号且后端服务正常运行。"}</p>
            <button
              type="button"
              className="secondaryButton wbAutoBtn"
              onClick={() => void loadOrders(limit, true)}
            >
              重新加载
            </button>
          </div>
        </section>
      ) : null}

      {loadState === "ready" || (loadState === "loading" && allOrders.length > 0) ? (
        <>
          <div className="metricGrid wbBenchMetrics" aria-label="全局订单状态概览">
            <button
              type="button"
              className={`metricCard wbKpiClickable ${statusFilter === "" ? "isSelectedKpi" : ""}`}
              onClick={() => setStatusFilter("")}
            >
              <span>全部订单（当前窗口）</span>
              <strong className="wbTabular">{globalMetrics.total}</strong>
              <small className="wbMetricSub">点击查看全部状态订单</small>
            </button>
            <button
              type="button"
              className={`metricCard wbKpiClickable ${statusFilter === "refundable" ? "isSelectedKpi" : ""}`}
              onClick={() => setStatusFilter("refundable")}
            >
              <span>已支付 / 已生效（可退款）</span>
              <strong className="wbTabular">{globalMetrics.refundable}</strong>
              <small className="wbMetricSub">支持原路退款与权益收回</small>
            </button>
            <button
              type="button"
              className={`metricCard wbKpiClickable ${statusFilter === "refunded" ? "isSelectedKpi" : ""}`}
              onClick={() => setStatusFilter("refunded")}
            >
              <span>已办理退款</span>
              <strong className="wbTabular">{globalMetrics.refunded}</strong>
              <small className="wbMetricSub">款项已退且权益同步收回</small>
            </button>
            <button
              type="button"
              className={`metricCard wbKpiClickable ${statusFilter === "closed" ? "isSelectedKpi" : ""}`}
              onClick={() => setStatusFilter("closed")}
            >
              <span>超时或已关闭</span>
              <strong className="wbTabular">{globalMetrics.closed}</strong>
              <small className="wbMetricSub">未支付自动关单或已关闭</small>
            </button>
          </div>

          <section className="wbPane wbBenchPane" aria-label="方案订单明细">
            <div className="wbPaneHeader">
              <div>
                <h2>方案订单明细</h2>
                <p className="rdScopeFootnote wbTabular">
                  当前匹配 {filteredOrders.length} 笔（已加载最近 {allOrders.length} 笔，仅展示脱敏单据与支付明细）
                </p>
              </div>
              <button
                type="button"
                className="wbTonalBtn wbAutoBtn"
                disabled={!filteredOrders.length}
                onClick={handleExportCsv}
              >
                导出脱敏台账 CSV
              </button>
            </div>

            <div className="wbToolbar wbToolbar--split">
              <div className="wbToolbarGroup">
                <div className="wbSearchBox">
                  <input
                    type="search"
                    aria-label="搜索商户单号、渠道流水号或方案名"
                    value={searchQuery}
                    placeholder="搜索商户单号 / 流水号 / 方案名"
                    onChange={(event) => setSearchQuery(event.target.value)}
                  />
                  {searchQuery ? (
                    <button
                      type="button"
                      className="wbSearchClear"
                      aria-label="清空搜索"
                      onClick={() => setSearchQuery("")}
                    >
                      ×
                    </button>
                  ) : null}
                </div>
                <select
                  className="wbSelect"
                  aria-label="按订单状态筛选"
                  value={statusFilter}
                  disabled={loadState === "loading" || submitting}
                  onChange={(event) => setStatusFilter(event.target.value as OrderFilterValue)}
                >
                  {ORDER_STATUS_OPTIONS.map((option) => (
                    <option key={option.value || "all"} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
                <select
                  className="wbSelect"
                  aria-label="显示范围"
                  value={limit}
                  disabled={loadState === "loading" || submitting}
                  onChange={(event) => setLimit(Number(event.target.value) || 50)}
                >
                  <option value={50}>最近 50 笔</option>
                  <option value={100}>最近 100 笔</option>
                  <option value={200}>最近 200 笔</option>
                </select>
              </div>
              {(statusFilter || searchQuery) ? (
                <button
                  type="button"
                  className="wbGhostBtn"
                  onClick={() => {
                    setStatusFilter("");
                    setSearchQuery("");
                  }}
                >
                  重置筛选
                </button>
              ) : null}
            </div>

            {filteredOrders.length ? (
              <div className="wbTableScroll">
                <table className="wbMiniTable wbOrdersTable">
                  <thead>
                    <tr>
                      <th>商户单号与流水</th>
                      <th>方案内容</th>
                      <th className="wbNumCol">实付金额</th>
                      <th>终端与支付通道</th>
                      <th>当前状态</th>
                      <th>时间记录</th>
                      <th>台账操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredOrders.map((order) => {
                      const skuTitle = resolveSkuTitle(order);
                      const refundable = canRefundOrder(order);
                      const isSelected = selectedOrder?.id === order.id;
                      return (
                        <tr key={order.id}>
                          <td>
                            <div className="wbOrderCodeRow">
                              <code className="wbMono wbOrderPrimaryCode">{order.out_trade_no}</code>
                              <button
                                type="button"
                                className="wbGhostBtn wbCompactBtn"
                                onClick={() => void handleCopy("商户单号", order.out_trade_no)}
                              >
                                复制
                              </button>
                            </div>
                            <div className="wbMuted wbMono">台账：{order.id}</div>
                            {order.provider_txn_id ? (
                              <div className="wbMuted wbMono">流水：{order.provider_txn_id}</div>
                            ) : null}
                          </td>
                          <td>
                            <strong>{skuTitle}</strong>
                            <div className="wbMuted wbMono">{order.sku_id}</div>
                          </td>
                          <td className="wbNumCol wbNoWrap">
                            <strong>{formatAmount(order.amount_fen, order.currency)}</strong>
                          </td>
                          <td>
                            <div>{PLATFORM_LABELS[order.platform] || order.platform || "—"}</div>
                            <div className="wbMuted">{PROVIDER_LABELS[order.provider] || order.provider || "—"}</div>
                          </td>
                          <td className="wbNoWrap">
                            <span className={statusPillTone(order.status)}>
                              {ORDER_STATUS_LABELS[order.status] || "待核对"}
                            </span>
                          </td>
                          <td className="wbTabular">
                            <div>下单：{formatTime(order.created_at)}</div>
                            {order.paid_at ? <div className="wbMuted">支付：{formatTime(order.paid_at)}</div> : null}
                            {order.delivered_at ? <div className="wbMuted">生效：{formatTime(order.delivered_at)}</div> : null}
                            {order.refunded_at ? <div className="wbMuted">退款：{formatTime(order.refunded_at)}</div> : null}
                            {order.closed_at ? <div className="wbMuted">关闭：{formatTime(order.closed_at)}</div> : null}
                          </td>
                          <td className="wbNoWrap">
                            {refundable ? (
                              <button
                                type="button"
                                className={isSelected ? "secondaryButton wbCompactBtn" : "wbDangerOutlineBtn wbCompactBtn"}
                                disabled={submitting}
                                onClick={() => openRefundDrawer(order)}
                              >
                                {isSelected ? "核对中" : "办理退款"}
                              </button>
                            ) : (
                              <span className="wbMuted">
                                {order.status === "refunded" ? "已退回款项" : "无需退款"}
                              </span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="wbEmptyPane wbEmptyPane--compact">
                <strong>当前筛选条件下没有方案订单记录</strong>
                <p>可切换状态筛选或清空关键词重新查看。</p>
              </div>
            )}

            <details className="wbSourceDetails">
              <summary>查看订单与退款规则说明</summary>
              <p className="rdScopeFootnote" style={{ marginTop: 8 }}>
                办理退款时，系统先通过原支付渠道退回实付金额，确认成功后再同步收回对应方案权益并留存审计台账。
              </p>
            </details>
          </section>

          {lastRefundEntitlements.length ? (
            <section className="wbPane wbBenchPane" aria-label="最近一次退款收回的权益">
              <div className="wbPaneHeader">
                <h2>最近退款同步收回的方案权益</h2>
                <button
                  type="button"
                  className="wbGhostBtn wbCompactBtn"
                  onClick={() => setLastRefundEntitlements([])}
                >
                  收起回执
                </button>
              </div>
              <div className="wbDetailKvList">
                {lastRefundEntitlements.map((item) => (
                  <div className="wbDetailKvRow" key={item.id}>
                    <span className="wbDetailKvLabel">
                      {ENTITLEMENT_LABELS[item.entitlement_type] || "方案权益"}
                    </span>
                    <span className="wbDetailKvValue wbTabular">
                      <span className="wbPill wbPill--neutral">
                        {ENTITLEMENT_STATUS_LABELS[item.status] || "已收回"}
                      </span>{" "}
                      更新时间：{formatTime(item.updated_at)}
                    </span>
                  </div>
                ))}
              </div>
            </section>
          ) : null}
        </>
      ) : null}

      {selectedOrder ? (
        <div
          className="wbDrawerBackdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="refund-drawer-title"
          onClick={(event) => {
            if (event.target === event.currentTarget) closeRefundDrawer();
          }}
        >
          <div className="wbDrawer">
            <div className="wbDrawerHeader">
              <div>
                <h2 id="refund-drawer-title">办理原路退款并收回权益</h2>
                <p className="rdScopeFootnote">请核对单据金额并输入单号后 6 位完成二次确认</p>
              </div>
              <button
                type="button"
                className="wbGhostBtn wbCompactBtn"
                disabled={submitting}
                onClick={closeRefundDrawer}
              >
                关闭
              </button>
            </div>

            <div className="wbDrawerBody">
              <div className="wbSoftBand">
                <div className="wbDetailKvList">
                  <div className="wbDetailKvRow">
                    <span className="wbDetailKvLabel">商户单号</span>
                    <span className="wbDetailKvValue">
                      <span className="wbOrderCodeRow">
                        <code className="wbMono">{selectedOrder.out_trade_no}</code>
                        <button
                          type="button"
                          className="wbGhostBtn wbCompactBtn"
                          onClick={() => void handleCopy("商户单号", selectedOrder.out_trade_no)}
                        >
                          复制
                        </button>
                      </span>
                    </span>
                  </div>
                  <div className="wbDetailKvRow">
                    <span className="wbDetailKvLabel">台账编号</span>
                    <span className="wbDetailKvValue wbMono">{selectedOrder.id}</span>
                  </div>
                  <div className="wbDetailKvRow">
                    <span className="wbDetailKvLabel">方案内容</span>
                    <span className="wbDetailKvValue">{resolveSkuTitle(selectedOrder)}</span>
                  </div>
                  <div className="wbDetailKvRow">
                    <span className="wbDetailKvLabel">退回实付金额</span>
                    <span className="wbDetailKvValue">
                      <strong className="wbTabular" style={{ fontSize: 18 }}>
                        {formatAmount(selectedOrder.amount_fen, selectedOrder.currency)}
                      </strong>
                    </span>
                  </div>
                  <div className="wbDetailKvRow">
                    <span className="wbDetailKvLabel">终端与通道</span>
                    <span className="wbDetailKvValue">
                      {PLATFORM_LABELS[selectedOrder.platform] || selectedOrder.platform} /{" "}
                      {PROVIDER_LABELS[selectedOrder.provider] || selectedOrder.provider}
                    </span>
                  </div>
                  <div className="wbDetailKvRow">
                    <span className="wbDetailKvLabel">当前状态</span>
                    <span className="wbDetailKvValue">
                      <span className={statusPillTone(selectedOrder.status)}>
                        {ORDER_STATUS_LABELS[selectedOrder.status] || selectedOrder.status}
                      </span>
                    </span>
                  </div>
                </div>
              </div>

              <div className="wbFormField">
                <label htmlFor="refund-reason-input">退款原因说明（必填，记入审计台账）</label>
                <div className="wbTemplateBar">
                  {REFUND_REASON_TEMPLATES.map((tpl) => (
                    <button
                      key={tpl}
                      type="button"
                      className="wbTemplateBtn"
                      disabled={submitting}
                      onClick={() => setRefundReason(tpl)}
                    >
                      {tpl}
                    </button>
                  ))}
                </div>
                <textarea
                  id="refund-reason-input"
                  rows={3}
                  value={refundReason}
                  disabled={submitting}
                  placeholder="请简要写明退款原因，例如：家长主动申请退订、重复下单核销或联调测试订单回收"
                  onChange={(event) => {
                    setRefundReason(event.target.value);
                    setDrawerError("");
                  }}
                />
              </div>

              <div className="wbFormField">
                <label htmlFor="refund-confirm-suffix">
                  防误退二次确认：请输入商户单号后 6 位（<code className="wbMono">{expectedSuffix}</code>）
                </label>
                <input
                  id="refund-confirm-suffix"
                  type="text"
                  autoComplete="off"
                  value={confirmSuffix}
                  disabled={submitting}
                  placeholder={`输入 ${expectedSuffix} 以解锁退款按钮`}
                  onChange={(event) => {
                    setConfirmSuffix(event.target.value);
                    setDrawerError("");
                  }}
                />
              </div>

              {drawerError ? (
                <p className="wbFieldError" role="alert">
                  {drawerError}
                </p>
              ) : null}
            </div>

            <div className="wbDrawerFooter">
              <button
                type="button"
                className="secondaryButton wbAutoBtn"
                disabled={submitting}
                onClick={closeRefundDrawer}
              >
                暂不办理
              </button>
              <button
                type="button"
                className="wbDangerBtn wbAutoBtn"
                disabled={submitting || !refundReason.trim() || !suffixMatched}
                onClick={() => void handleRefundSubmit()}
              >
                {submitting ? "正在办理退款…" : "确认原路退款并收回权益"}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </section>
  );
}
