// Author: Antigravity | Date: 2026-12-14 | Tool created by Antigravity
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { copyToClipboard, downloadTextFile } from "../components/admin/benchmarkLabels";
import {
  WbInspectorDrawer,
  WbKpiCard,
  WbPaginationBar,
  WbSegmentedTabs,
  useWorkbenchShortcuts,
  type WbSegmentedOption,
} from "../components/admin/WorkbenchPrimitives";
import { PageHeader } from "../components/WebUi";
import { AppLink } from "../router";
import {
  listAdminOrders,
  refundOrder,
  type CommerceOrder,
  type CommerceOrderFilterStatus,
  type Entitlement,
} from "../services/domains/commerceAdminApi";
import { DomainApiError } from "../services/domains/httpClient";

type LoadState = "loading" | "ready" | "disabled" | "error";
type QuickTabValue =
  | ""
  | "delivered"
  | "paid"
  | "late_paid_pending_refund"
  | "refund_pending"
  | "refunded"
  | "closed";

interface ToastMessage {
  text: string;
  tone: "success" | "info" | "error";
}

interface StructuredErrorState {
  status: number;
  code: string;
  message: string;
  requestId: string;
}

interface RefundReceiptState {
  state: "completed" | "pending";
  orderId: string;
  maskedOrderRef: string;
  maskedRefundNo: string;
  entitlementsRevoked: boolean;
  entitlements: Entitlement[];
  recordedAt: string;
}

const ADMIN_REFRESH_EVENT = "safehome:admin-refresh";
const MAX_SEARCH_LEN = 191;

const ORDER_STATUS_OPTIONS: ReadonlyArray<{ value: CommerceOrderFilterStatus; label: string }> = [
  { value: "", label: "全部状态" },
  { value: "pending_prepay", label: "预支付中" },
  { value: "created", label: "待支付" },
  { value: "prepay_failed", label: "预支付失败" },
  { value: "paid", label: "已支付（可退款）" },
  { value: "delivered", label: "已生效（可退款）" },
  { value: "late_paid_pending_refund", label: "迟到支付待退款（可退款）" },
  { value: "late_paid_fulfilled", label: "迟到支付已补发" },
  { value: "refund_pending", label: "退款处理中" },
  { value: "refund_failed", label: "退款失败" },
  { value: "refunded", label: "已退款" },
  { value: "closed", label: "已关闭" },
];

const QUICK_TAB_OPTIONS: ReadonlyArray<WbSegmentedOption<QuickTabValue>> = [
  { value: "", label: "全部订单" },
  { value: "delivered", label: "已生效" },
  { value: "paid", label: "已支付" },
  { value: "late_paid_pending_refund", label: "迟到待退", tone: "danger" },
  { value: "refund_pending", label: "退款处理中", tone: "warn" },
  { value: "refunded", label: "已退款" },
  { value: "closed", label: "已关闭" },
];

const QUICK_TAB_SET = new Set<string>(QUICK_TAB_OPTIONS.map((item) => item.value));

const ORDER_STATUS_LABELS: Record<string, string> = {
  pending_prepay: "预支付中",
  created: "待支付",
  prepay_failed: "预支付失败",
  paid: "已支付",
  delivered: "已生效",
  refunded: "已退款",
  closed: "已关闭",
};

const RECONCILE_STATUS_LABELS: Record<string, string> = {
  none: "正常对账",
  late_paid_fulfilled: "迟到支付已补发",
  late_paid_refund_pending: "迟到支付待退款",
  late_paid_pending_refund: "迟到支付待退款",
  refunded: "迟到款已退回",
};

const REFUND_STATUS_LABELS: Record<string, string> = {
  none: "无退款单",
  refund_pending: "退款处理中（待对账）",
  refund_failed: "退款失败（可重试）",
  refunded: "退款已完成",
};

const PLATFORM_LABELS: Record<string, string> = {
  android: "安卓端",
  ios: "苹果端",
  pc: "电脑端",
  h5: "网页端",
};

const CHANNEL_LABELS: Record<string, string> = {
  wechat_virtual: "微信虚拟支付",
  wechat_jsapi: "微信 JSAPI 支付",
  wechat_pay: "微信支付",
  mock: "体验模拟通道",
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
  "超时关单迟到支付原路退回",
  "重复下单核销退回",
  "联调测试订单回收",
];

function classifyError(error: unknown, fallback: string): StructuredErrorState {
  if (error instanceof DomainApiError) {
    if (error.status === 401) {
      return {
        status: 401,
        code: error.code,
        requestId: error.requestId,
        message: "当前登录会话已失效，请重新登录具名管理员账号后再查看订单台账。",
      };
    }
    if (error.status === 403) {
      return {
        status: 403,
        code: error.code,
        requestId: error.requestId,
        message: error.message || "当前账号无权访问商业化订单管理接口（仅限具名管理员）。",
      };
    }
    return {
      status: error.status,
      code: error.code,
      requestId: error.requestId,
      message: error.message || fallback,
    };
  }
  return {
    status: 0,
    code: "unknown_error",
    requestId: "",
    message: error instanceof Error && error.message ? error.message : fallback,
  };
}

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

function formatAmount(amountFen: number | null | undefined, currency = "CNY"): string {
  const fen = typeof amountFen === "number" && Number.isFinite(amountFen) ? amountFen : 0;
  const yuan = (fen / 100).toFixed(2);
  return `${currency === "CNY" ? "¥" : `${currency} `}${yuan}`;
}

function maskSensitiveToken(value?: string | null, visibleSuffix = 4): string {
  const trimmed = String(value ?? "").trim();
  if (!trimmed) return "已隐去";
  if (trimmed.length <= visibleSuffix) return "****";
  return `****${trimmed.slice(-visibleSuffix)}`;
}

function resolveSkuTitle(order: CommerceOrder): string {
  if (order.sku_snapshot_json) {
    try {
      const parsed = JSON.parse(order.sku_snapshot_json) as { title?: unknown; name?: unknown };
      if (typeof parsed.title === "string" && parsed.title.trim()) return parsed.title.trim();
      if (typeof parsed.name === "string" && parsed.name.trim()) return parsed.name.trim();
    } catch {
      // Ignore malformed snapshot JSON
    }
  }
  return SKU_LABELS[order.sku_id] || order.sku_id || "陪伴方案";
}

function resolveChannel(order: CommerceOrder): string {
  const raw = String(order.payment_channel || order.provider || "").trim();
  if (!raw) return "未记录";
  return CHANNEL_LABELS[raw] || raw;
}

function isLatePaidPendingRefund(order: CommerceOrder): boolean {
  return (
    order.reconcile_status === "late_paid_refund_pending" ||
    order.reconcile_status === "late_paid_pending_refund"
  );
}

function canRefundOrder(order: CommerceOrder): boolean {
  if (order.status === "refunded") return false;
  return (
    order.status === "paid" ||
    order.status === "delivered" ||
    isLatePaidPendingRefund(order)
  );
}

function orderStatusPillClass(status: string): string {
  if (status === "delivered" || status === "paid") return "wbPill wbPill--teal";
  if (status === "created" || status === "pending_prepay") return "wbPill wbPill--warn";
  if (status === "prepay_failed") return "wbPill wbPill--danger";
  return "wbPill wbPill--neutral";
}

function reconcilePillClass(status?: string | null): string {
  if (status === "late_paid_refund_pending" || status === "late_paid_pending_refund") {
    return "wbPill wbPill--danger";
  }
  if (status === "late_paid_fulfilled") return "wbPill wbPill--warn";
  if (status === "refunded") return "wbPill wbPill--teal";
  return "wbPill wbPill--neutral";
}

function refundProgressPillClass(status?: string | null): string {
  if (status === "refund_pending") return "wbPill wbPill--warn";
  if (status === "refund_failed") return "wbPill wbPill--danger";
  if (status === "refunded") return "wbPill wbPill--teal";
  return "wbPill wbPill--neutral";
}

function csvSafeCell(value: string): string {
  const normalized = String(value ?? "");
  const formulaSafe = /^[=+\-@\t\r]/.test(normalized.trimStart()) ? `'${normalized}` : normalized;
  return /[",\r\n]/.test(formulaSafe) ? `"${formulaSafe.replace(/"/g, '""')}"` : formulaSafe;
}

export function CommerceOrdersManagement() {
  const [statusFilter, setStatusFilter] = useState<CommerceOrderFilterStatus>("");
  const [searchInput, setSearchInput] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<number>(20);

  const [orders, setOrders] = useState<CommerceOrder[]>([]);
  const [serverTotal, setServerTotal] = useState(0);
  const [loadState, setLoadState] = useState<LoadState>("loading");
  const [loadError, setLoadError] = useState<StructuredErrorState | null>(null);
  const [toast, setToast] = useState<ToastMessage | null>(null);

  const [selectedOrder, setSelectedOrder] = useState<CommerceOrder | null>(null);
  const [refundReason, setRefundReason] = useState("");
  const [confirmSuffix, setConfirmSuffix] = useState("");
  const [drawerError, setDrawerError] = useState<StructuredErrorState | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [lastReceipt, setLastReceipt] = useState<RefundReceiptState | null>(null);

  const reqSeqRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const notify = useCallback((text: string, tone: ToastMessage["tone"] = "info") => {
    setToast({ text, tone });
  }, []);

  useEffect(() => {
    if (!toast) return undefined;
    const timer = window.setTimeout(() => setToast(null), 6000);
    return () => window.clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      const normalized = searchInput.trim().slice(0, MAX_SEARCH_LEN);
      setDebouncedSearch((prev) => {
        if (prev !== normalized) {
          setPage(1);
        }
        return normalized;
      });
    }, 260);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  const loadOrders = useCallback(
    async (
      options: {
        showRefreshToast?: boolean;
        syncOrderId?: string;
      } = {},
    ): Promise<{ ok: boolean; items?: CommerceOrder[]; enabled?: boolean }> => {
      const seq = ++reqSeqRef.current;
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      setLoadState("loading");
      try {
        const offset = (page - 1) * pageSize;
        const result = await listAdminOrders(
          {
            status: statusFilter || undefined,
            q: debouncedSearch || undefined,
            limit: pageSize,
            offset,
          },
          { signal: controller.signal },
        );
        if (seq !== reqSeqRef.current) return { ok: true };

        setLoadError(null);
        if (!result.enabled) {
          setOrders([]);
          setServerTotal(0);
          setSelectedOrder(null);
          setLoadState("disabled");
          if (options.showRefreshToast) {
            notify("已刷新台账状态：当前商业化开关已关闭（COMMERCE_ENABLED=0）。", "info");
          }
          return { ok: true, items: [], enabled: false };
        }

        setOrders(result.items);
        setServerTotal(result.total);
        setLoadState("ready");

        if (options.syncOrderId) {
          const updated = result.items.find((item) => item.id === options.syncOrderId) || null;
          if (!updated) {
            setSelectedOrder(null);
            notify("已重新读取订单列表，目标订单状态已变更或不在当前筛选页。", "info");
          } else if (!canRefundOrder(updated)) {
            setSelectedOrder(null);
            notify(
              `订单 ${updated.id} 最新状态为「${ORDER_STATUS_LABELS[updated.status] || updated.status}」，当前无需办理退款。`,
              "info",
            );
          } else {
            setSelectedOrder(updated);
            setDrawerError(null);
            notify(`已重新读取订单 ${updated.id} 最新状态。`, "success");
          }
        } else {
          setSelectedOrder((current) =>
            current ? result.items.find((item) => item.id === current.id) || null : null,
          );
          if (options.showRefreshToast) {
            notify(`已同步方案订单台账，本页 ${result.items.length} 笔（共匹配 ${result.total} 笔）。`, "success");
          }
        }
        return { ok: true, items: result.items, enabled: true };
      } catch (error) {
        if (error instanceof DomainApiError && error.code === "aborted") {
          return { ok: false };
        }
        if (seq !== reqSeqRef.current) return { ok: false };
        const parsed = classifyError(error, "订单台账读取失败，请确认管理员身份与网络状态。");
        setLoadState("error");
        setLoadError(parsed);
        notify(
          parsed.requestId ? `${parsed.message}（请求编号：${parsed.requestId}）` : parsed.message,
          "error",
        );
        return { ok: false };
      }
    },
    [debouncedSearch, notify, page, pageSize, statusFilter],
  );

  useEffect(() => {
    void loadOrders();
    return () => {
      abortRef.current?.abort();
    };
  }, [loadOrders]);

  useEffect(() => {
    const onGlobalRefresh = () => {
      void loadOrders({ showRefreshToast: false });
    };
    window.addEventListener(ADMIN_REFRESH_EVENT, onGlobalRefresh);
    return () => window.removeEventListener(ADMIN_REFRESH_EVENT, onGlobalRefresh);
  }, [loadOrders]);

  const closeRefundDrawer = useCallback(() => {
    if (submitting) return;
    setSelectedOrder(null);
    setRefundReason("");
    setConfirmSuffix("");
    setDrawerError(null);
  }, [submitting]);

  useWorkbenchShortcuts({
    enabled: loadState === "ready",
    onFocusSearch: () => searchInputRef.current?.focus(),
    onEscape: closeRefundDrawer,
  });

  const pageMetrics = useMemo(() => {
    const refundable = orders.filter(canRefundOrder).length;
    const pendingRefund = orders.filter(
      (item) => item.refund_status === "refund_pending" || isLatePaidPendingRefund(item),
    ).length;
    const refunded = orders.filter((item) => item.status === "refunded").length;
    const closed = orders.filter((item) => item.status === "closed").length;
    return { refundable, pendingRefund, refunded, closed };
  }, [orders]);

  function openRefundDrawer(order: CommerceOrder) {
    setSelectedOrder(order);
    setRefundReason(isLatePaidPendingRefund(order) ? "超时关单迟到支付原路退回" : "");
    setConfirmSuffix("");
    setDrawerError(null);
  }

  async function handleCopy(label: string, value: string) {
    const copied = await copyToClipboard(value);
    notify(copied ? `已复制${label}：${value}` : "复制失败，请手动选中单号复制。", copied ? "success" : "error");
  }

  function handleExportCsv() {
    if (!orders.length) {
      notify("当前筛选页为空，暂无可导出的脱敏订单记录。", "info");
      return;
    }
    const headers = [
      "台账编号",
      "商户单号（脱敏）",
      "渠道流水号（脱敏）",
      "用户标识（脱敏）",
      "方案名称",
      "应付金额（元）",
      "实付金额（元）",
      "币种",
      "终端",
      "支付通道",
      "订单状态",
      "对账状态",
      "退款进度",
      "下单时间",
      "支付时间",
      "生效时间",
      "退款时间",
      "关闭时间",
    ];
    const rows = orders.map((order) => {
      const rawTxn = order.provider_txn_id || order.transaction_id || order.provider_order_no || "";
      return [
        order.id,
        maskSensitiveToken(order.out_trade_no, 4),
        maskSensitiveToken(rawTxn, 4),
        maskSensitiveToken(order.user_id, 4),
        resolveSkuTitle(order),
        (Number(order.amount_fen || 0) / 100).toFixed(2),
        (Number(order.paid_amount_fen ?? order.amount_fen ?? 0) / 100).toFixed(2),
        order.currency || "CNY",
        PLATFORM_LABELS[order.platform] || order.platform || "",
        resolveChannel(order),
        ORDER_STATUS_LABELS[order.status] || order.status,
        RECONCILE_STATUS_LABELS[order.reconcile_status || "none"] || order.reconcile_status || "正常对账",
        REFUND_STATUS_LABELS[order.refund_status || "none"] || order.refund_status || "无退款单",
        order.created_at || "",
        order.paid_at || "",
        order.delivered_at || "",
        order.refunded_at || "",
        order.closed_at || "",
      ];
    });
    const csv = `\uFEFF${[headers, ...rows].map((line) => line.map(csvSafeCell).join(",")).join("\n")}`;
    const stamp = new Date().toISOString().slice(0, 10);
    downloadTextFile(csv, `safehome_commerce_orders_redacted_${stamp}.csv`, "text/csv; charset=utf-8");
    notify(`已导出当前页 ${orders.length} 笔脱敏订单台账（交易流水与用户标识均仅保留掩码后缀）。`, "success");
  }

  const confirmSourceCode = selectedOrder ? selectedOrder.out_trade_no || selectedOrder.id : "";
  const confirmSourceLabel = selectedOrder?.out_trade_no ? "商户单号后 6 位" : "订单编号后 6 位";
  const expectedSuffix = confirmSourceCode.slice(-6);
  const suffixMatched =
    Boolean(selectedOrder) &&
    expectedSuffix.length > 0 &&
    confirmSuffix.trim().toLowerCase() === expectedSuffix.trim().toLowerCase();

  async function handleRefundSubmit() {
    if (!selectedOrder || submitting) return;
    const trimmedReason = refundReason.trim();
    if (!trimmedReason) {
      setDrawerError({
        status: 400,
        code: "validation_error",
        requestId: "",
        message: "请先填写退款原因，以便在审计台账中留存核对记录。",
      });
      return;
    }
    if (!suffixMatched) {
      setDrawerError({
        status: 400,
        code: "validation_error",
        requestId: "",
        message: `请输入${confirmSourceLabel}（${expectedSuffix}）以确认办理退款。`,
      });
      return;
    }

    setSubmitting(true);
    setDrawerError(null);
    const targetOrder = selectedOrder;
    try {
      const result = await refundOrder(targetOrder.id, trimmedReason, {
        paymentChannel: targetOrder.payment_channel || undefined,
      });

      const isCompleted =
        result.order.status === "refunded" &&
        result.refund_state !== "pending" &&
        result.refund?.status !== "pending";
      const revokedCount = (result.entitlements || []).filter((item) => item.status === "revoked").length;
      const maskedOrderRef = maskSensitiveToken(result.order.out_trade_no || result.order.id, 6);

      setLastReceipt({
        state: isCompleted ? "completed" : "pending",
        orderId: result.order.id,
        maskedOrderRef,
        maskedRefundNo: maskSensitiveToken(result.refund?.out_refund_no, 6),
        entitlementsRevoked: Boolean(result.entitlements_revoked) && isCompleted,
        entitlements: result.entitlements || [],
        recordedAt: new Date().toISOString(),
      });
      setSelectedOrder(null);
      setRefundReason("");
      setConfirmSuffix("");

      const refreshed = await loadOrders({ showRefreshToast: false });
      if (!refreshed.ok) {
        notify("退款请求已提交，但刷新最新订单列表失败，请点击上方「重新加载」确认终态。", "error");
        return;
      }

      if (!isCompleted) {
        notify(
          `订单 ${targetOrder.id} 退款已提交渠道处理中（待对账确认），请稍后刷新查看终态与权益变化。`,
          "info",
        );
      } else if (revokedCount > 0) {
        notify(
          `订单 ${targetOrder.id} 已完成原路退款，并同步收回 ${revokedCount} 项关联方案权益。`,
          "success",
        );
      } else {
        notify(`订单 ${targetOrder.id} 已完成原路退款（该订单无待收回的有效权益）。`, "success");
      }
    } catch (error) {
      const parsed = classifyError(error, "退款申请未能完成，原订单状态与方案权益保持不变。");
      setDrawerError(parsed);
      if (parsed.status === 401) {
        setLoadError(parsed);
      }
      notify(
        parsed.requestId ? `${parsed.message}（请求编号：${parsed.requestId}）` : parsed.message,
        "error",
      );
    } finally {
      setSubmitting(false);
    }
  }

  function handleSelectStatus(next: CommerceOrderFilterStatus) {
    setStatusFilter(next);
    setPage(1);
  }

  const headerPill =
    loadState === "disabled"
      ? { label: "COMMERCE_ENABLED = 0", cls: "wbPill wbPill--warn" }
      : loadState === "ready"
        ? { label: "台账服务正常", cls: "wbPill wbPill--teal" }
        : loadState === "error"
          ? { label: "台账读取异常", cls: "wbPill wbPill--danger" }
          : { label: "正在同步", cls: "wbPill wbPill--neutral" };

  const activeQuickTab: QuickTabValue = QUICK_TAB_SET.has(statusFilter)
    ? (statusFilter as QuickTabValue)
    : "";

  return (
    <section className="dashboardShell operationsGovernance wbBenchStack" aria-label="方案订单与退款台账">
      <PageHeader className="dashboardHeader operationsHeader">
        <div>
          <h1>方案订单与退款台账</h1>
          <p className="summary">
            按服务端状态分页核对方案订单、对账异常与支付通道，并按原路退款回执追踪终态与权益变化。
          </p>
        </div>
        <div className="dashboardActions">
          <AppLink className="secondaryButton" to="/dashboard">
            返回总览
          </AppLink>
          <button
            type="button"
            className="secondaryButton"
            disabled={loadState === "loading" || submitting}
            onClick={() => void loadOrders({ showRefreshToast: true })}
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
        <section className="wbPane wbBenchPane wbSilentGuardCard" aria-label="商业化关闭态边界说明">
          <div className="wbPaneHeader">
            <div>
              <h2>商业化开关已关闭（COMMERCE_ENABLED=0）</h2>
              <p className="rdScopeFootnote">
                管理端只读订单列表返回静默关闭态，不触发写库或任何支付渠道调用。
              </p>
            </div>
            <span className="wbPill wbPill--warn">COMMERCE_ENABLED = 0</span>
          </div>
          <p className="wbGuardBody">
            商业化开关已关闭（COMMERCE_ENABLED=0），当前全站开放免费使用，无真实收款与订单业务。所有下单、支付回调及退款写接口均由服务端保持关闭保护。
          </p>
          <div className="wbKpiStrip wbKpiStrip--4" aria-label="商业化关闭态检查项">
            <WbKpiCard
              label="商业化开关"
              value="关闭 (0)"
              meta="全站开放免费使用"
              tone="warn"
            />
            <WbKpiCard
              label="真实收款业务"
              value="0 笔"
              meta="下单与收款接口已锁闭"
              tone="muted"
            />
            <WbKpiCard
              label="列表读取副作用"
              value="零写库"
              meta="纯只读查询不改写数据"
              tone="teal"
            />
            <WbKpiCard
              label="退款核销原则"
              value="终态核准"
              meta="渠道确认完成后再收回权益"
              tone="default"
            />
          </div>
        </section>
      ) : null}

      {loadError ? (
        <section className="wbPane wbBenchPane" role="alert" aria-label="台账加载异常">
          <div className="wbEmptyPane wbEmptyPane--compact">
            <strong>
              {loadError.status === 401
                ? "登录状态已失效（401）"
                : loadError.status === 403
                  ? "权限边界提示（403）"
                  : "暂时无法读取方案订单台账"}
            </strong>
            <p>
              {loadError.message}
              {loadError.requestId ? `（请求编号：${loadError.requestId}）` : ""}
            </p>
            <div className="wbActionRow">
              {loadError.status === 401 ? (
                <AppLink className="primaryButton" to="/login">
                  前往重新登录
                </AppLink>
              ) : loadError.status === 403 ? (
                <AppLink className="secondaryButton" to="/dashboard">
                  返回工作台总览
                </AppLink>
              ) : (
                <button
                  type="button"
                  className="primaryButton wbAutoBtn"
                  onClick={() => void loadOrders({ showRefreshToast: true })}
                >
                  重新加载
                </button>
              )}
            </div>
          </div>
        </section>
      ) : null}

      {loadState === "ready" || (loadState === "loading" && orders.length > 0) ? (
        <>
          <div className="wbKpiStrip wbKpiStrip--4" aria-label="订单台账摘要">
            <WbKpiCard
              label="当前筛选匹配总数"
              value={serverTotal}
              meta={`本页展示 ${orders.length} 笔（服务端分页）`}
              tone="default"
              active={statusFilter === ""}
              onClick={() => handleSelectStatus("")}
            />
            <WbKpiCard
              label="本页可办理退款"
              value={pageMetrics.refundable}
              meta="含已支付、已生效及迟到支付待退款"
              tone="teal"
              active={statusFilter === "delivered"}
              onClick={() => handleSelectStatus("delivered")}
            />
            <WbKpiCard
              label="本页待对账 / 迟到待退"
              value={pageMetrics.pendingRefund}
              meta="退款渠道处理中或迟到待退款订单"
              tone={pageMetrics.pendingRefund > 0 ? "danger" : "muted"}
              active={
                statusFilter === "late_paid_pending_refund" || statusFilter === "refund_pending"
              }
              onClick={() => handleSelectStatus("late_paid_pending_refund")}
            />
            <WbKpiCard
              label="本页已退款"
              value={pageMetrics.refunded}
              meta={`本页已关闭 ${pageMetrics.closed} 笔`}
              tone="muted"
              active={statusFilter === "refunded"}
              onClick={() => handleSelectStatus("refunded")}
            />
          </div>

          <section className="wbPane wbBenchPane" aria-label="方案订单明细">
            <div className="wbPaneHeader">
              <div>
                <h2>方案订单明细</h2>
                <p className="rdScopeFootnote wbTabular">
                  服务端匹配 {serverTotal} 笔，当前第 {page} 页展示 {orders.length} 笔（最小脱敏投影，不含用户明文标识）
                </p>
              </div>
              <button
                type="button"
                className="wbTonalBtn wbAutoBtn"
                disabled={!orders.length}
                onClick={handleExportCsv}
              >
                导出脱敏台账 CSV
              </button>
            </div>

            <div className="wbToolbar wbToolbar--split">
              <WbSegmentedTabs
                options={QUICK_TAB_OPTIONS}
                value={activeQuickTab}
                onChange={(next) => handleSelectStatus(next)}
                ariaLabel="按常用订单状态快捷筛选"
                layoutId="commerce-order-tabs"
                compact
              />
            </div>

            <div className="wbToolbar wbToolbar--split">
              <div className="wbToolbarGroup">
                <div className="wbSearchBox">
                  <input
                    ref={searchInputRef}
                    type="search"
                    aria-label="按订单编号、方案编号或完整商户单号搜索"
                    value={searchInput}
                    maxLength={MAX_SEARCH_LEN}
                    placeholder="按 / 聚焦搜索订单编号 / 方案编号 / 完整商户单号"
                    onChange={(event) => setSearchInput(event.target.value)}
                  />
                  {searchInput ? (
                    <button
                      type="button"
                      className="wbSearchClear"
                      aria-label="清空搜索"
                      onClick={() => setSearchInput("")}
                    >
                      ×
                    </button>
                  ) : null}
                </div>
                <select
                  className="wbSelect"
                  aria-label="按全部订单与对账状态筛选"
                  value={statusFilter}
                  disabled={loadState === "loading" || submitting}
                  onChange={(event) =>
                    handleSelectStatus(event.target.value as CommerceOrderFilterStatus)
                  }
                >
                  {ORDER_STATUS_OPTIONS.map((option) => (
                    <option key={option.value || "all"} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
                <select
                  className="wbSelect"
                  aria-label="每页条数"
                  value={pageSize}
                  disabled={loadState === "loading" || submitting}
                  onChange={(event) => {
                    setPageSize(Number(event.target.value) || 20);
                    setPage(1);
                  }}
                >
                  <option value={20}>每页 20 笔</option>
                  <option value={50}>每页 50 笔</option>
                  <option value={100}>每页 100 笔</option>
                  <option value={200}>每页 200 笔</option>
                </select>
              </div>
              {statusFilter || searchInput ? (
                <button
                  type="button"
                  className="wbGhostBtn"
                  onClick={() => {
                    setStatusFilter("");
                    setSearchInput("");
                    setDebouncedSearch("");
                    setPage(1);
                  }}
                >
                  重置筛选
                </button>
              ) : null}
            </div>

            {orders.length ? (
              <div className="wbTableScroll">
                <table className="wbMiniTable wbOrdersTable">
                  <thead>
                    <tr>
                      <th>订单与脱敏单据</th>
                      <th>方案内容</th>
                      <th className="wbNumCol">金额明细</th>
                      <th>终端与支付通道</th>
                      <th>状态与对账进度</th>
                      <th>时间记录</th>
                      <th>台账操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    {orders.map((order) => {
                      const skuTitle = resolveSkuTitle(order);
                      const refundable = canRefundOrder(order);
                      const latePending = isLatePaidPendingRefund(order);
                      const refundPending = order.refund_status === "refund_pending";
                      const isSelected = selectedOrder?.id === order.id;
                      const rawTxn =
                        order.provider_txn_id || order.transaction_id || order.provider_order_no;

                      return (
                        <tr key={order.id}>
                          <td>
                            <div className="wbOrderCodeRow">
                              <code className="wbMono wbOrderPrimaryCode">{order.id}</code>
                              <button
                                type="button"
                                className="wbGhostBtn wbCompactBtn"
                                onClick={() => void handleCopy("订单编号", order.id)}
                              >
                                复制
                              </button>
                            </div>
                            {order.out_trade_no ? (
                              <div className="wbMuted wbMono">
                                商户单号：{maskSensitiveToken(order.out_trade_no, 6)}
                              </div>
                            ) : null}
                            {rawTxn ? (
                              <div className="wbMuted wbMono">
                                渠道流水：{maskSensitiveToken(rawTxn, 4)}
                              </div>
                            ) : null}
                          </td>
                          <td>
                            <strong>{skuTitle}</strong>
                            <div className="wbMuted wbMono">{order.sku_id}</div>
                          </td>
                          <td className="wbNumCol wbNoWrap">
                            <strong>{formatAmount(order.amount_fen, order.currency)}</strong>
                            {typeof order.paid_amount_fen === "number" ? (
                              <div className="wbMuted">
                                实付 {formatAmount(order.paid_amount_fen, order.currency)}
                              </div>
                            ) : null}
                          </td>
                          <td>
                            <div>{PLATFORM_LABELS[order.platform] || order.platform || "—"}</div>
                            <div className="wbMuted">{resolveChannel(order)}</div>
                          </td>
                          <td className="wbNoWrap">
                            <div className="wbPillGroup">
                              <span className={orderStatusPillClass(order.status)}>
                                {ORDER_STATUS_LABELS[order.status] || order.status}
                              </span>
                              {order.reconcile_status && order.reconcile_status !== "none" ? (
                                <span className={reconcilePillClass(order.reconcile_status)}>
                                  {RECONCILE_STATUS_LABELS[order.reconcile_status] ||
                                    order.reconcile_status}
                                </span>
                              ) : null}
                              {order.refund_status &&
                              order.refund_status !== "none" &&
                              order.refund_status !== "refunded" ? (
                                <span className={refundProgressPillClass(order.refund_status)}>
                                  {REFUND_STATUS_LABELS[order.refund_status] || order.refund_status}
                                </span>
                              ) : null}
                            </div>
                          </td>
                          <td className="wbTabular">
                            <div>下单：{formatTime(order.created_at)}</div>
                            {order.paid_at ? <div className="wbMuted">支付：{formatTime(order.paid_at)}</div> : null}
                            {order.delivered_at ? (
                              <div className="wbMuted">生效：{formatTime(order.delivered_at)}</div>
                            ) : null}
                            {order.refunded_at ? (
                              <div className="wbMuted">退款：{formatTime(order.refunded_at)}</div>
                            ) : null}
                            {order.closed_at ? (
                              <div className="wbMuted">关闭：{formatTime(order.closed_at)}</div>
                            ) : null}
                          </td>
                          <td className="wbNoWrap">
                            {refundable ? (
                              <button
                                type="button"
                                className={
                                  isSelected
                                    ? "secondaryButton wbCompactBtn"
                                    : "wbDangerOutlineBtn wbCompactBtn"
                                }
                                disabled={submitting}
                                onClick={() => openRefundDrawer(order)}
                              >
                                {isSelected
                                  ? "核对中"
                                  : refundPending
                                    ? "跟进 / 重试退款"
                                    : latePending
                                      ? "办理迟到退款"
                                      : "办理退款"}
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
                <p>可切换状态筛选或清空搜索词重新查询。</p>
              </div>
            )}

            <WbPaginationBar
              page={page}
              pageSize={pageSize}
              total={serverTotal}
              hasMore={page * pageSize < serverTotal}
              busy={loadState === "loading"}
              onPageChange={(nextPage) => setPage(nextPage)}
              summaryLabel="服务端订单分页"
            />
          </section>

          {lastReceipt ? (
            <section className="wbPane wbBenchPane" aria-label="最近一次退款回执">
              <div className="wbPaneHeader">
                <div>
                  <h2>
                    {lastReceipt.state === "pending"
                      ? "最近退款回执：渠道处理中（待对账确认）"
                      : "最近退款回执：原路退款已完成"}
                  </h2>
                  <p className="rdScopeFootnote">
                    订单 <code className="wbMono">{lastReceipt.orderId}</code>（退款单号脱敏：
                    <code className="wbMono">{lastReceipt.maskedRefundNo}</code>）
                  </p>
                </div>
                <button
                  type="button"
                  className="wbGhostBtn wbCompactBtn"
                  onClick={() => setLastReceipt(null)}
                >
                  收起回执
                </button>
              </div>

              {lastReceipt.state === "pending" ? (
                <div className="wbConflictBanner" role="status">
                  <strong>退款已提交渠道处理中（待对账确认）</strong>
                  <span>
                    支付渠道尚未返回退款终态，系统暂未收回关联方案权益。请稍后点击「刷新台账」核对终态与权益变化。
                  </span>
                </div>
              ) : (
                <div className="wbDetailKvList">
                  {lastReceipt.entitlements.length ? (
                    lastReceipt.entitlements.map((item) => (
                      <div className="wbDetailKvRow" key={item.id}>
                        <span className="wbDetailKvLabel">
                          {ENTITLEMENT_LABELS[item.entitlement_type] || "方案权益"}
                        </span>
                        <span className="wbDetailKvValue wbTabular">
                          <span className="wbPill wbPill--neutral">
                            {ENTITLEMENT_STATUS_LABELS[item.status] || item.status}
                          </span>{" "}
                          更新时间：{formatTime(item.updated_at)}
                        </span>
                      </div>
                    ))
                  ) : (
                    <p className="wbMutedNote">
                      原路退款已完成；该订单未关联待收回的有效方案权益。
                    </p>
                  )}
                </div>
              )}
            </section>
          ) : null}
        </>
      ) : null}

      <WbInspectorDrawer
        open={Boolean(selectedOrder)}
        title="办理原路退款核对"
        subtitle={
          selectedOrder
            ? `请核对订单金额、支付通道与对账状态，输入${confirmSourceLabel}解锁提交`
            : undefined
        }
        onClose={closeRefundDrawer}
        footer={
          <>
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
              {submitting ? "正在提交退款…" : "确认提交原路退款"}
            </button>
          </>
        }
      >
        {selectedOrder ? (
          <div className="wbDrawerStack">
            {selectedOrder.refund_status === "refund_pending" ? (
              <div className="wbConflictBanner">
                <strong>当前存在渠道处理中的退款单</strong>
                <span>
                  再次提交将复用同一退款单号防双退；若刚发起不久，建议先关闭抽屉并刷新台账等待异步回调确认终态。
                </span>
              </div>
            ) : null}

            {isLatePaidPendingRefund(selectedOrder) ? (
              <div className="wbReadonlyNotice">
                该订单属于超时关单后的迟到支付待退款单据，系统将按实付金额发起原路退回；若未发放权益则无须收回权益。
              </div>
            ) : null}

            <div className="wbSoftBand">
              <div className="wbDetailKvList">
                <div className="wbDetailKvRow">
                  <span className="wbDetailKvLabel">订单编号</span>
                  <span className="wbDetailKvValue">
                    <span className="wbOrderCodeRow">
                      <code className="wbMono">{selectedOrder.id}</code>
                      <button
                        type="button"
                        className="wbGhostBtn wbCompactBtn"
                        onClick={() => void handleCopy("订单编号", selectedOrder.id)}
                      >
                        复制
                      </button>
                    </span>
                  </span>
                </div>
                {selectedOrder.out_trade_no ? (
                  <div className="wbDetailKvRow">
                    <span className="wbDetailKvLabel">商户单号（脱敏）</span>
                    <span className="wbDetailKvValue wbMono">
                      {maskSensitiveToken(selectedOrder.out_trade_no, 6)}
                    </span>
                  </div>
                ) : null}
                <div className="wbDetailKvRow">
                  <span className="wbDetailKvLabel">方案内容</span>
                  <span className="wbDetailKvValue">{resolveSkuTitle(selectedOrder)}</span>
                </div>
                <div className="wbDetailKvRow">
                  <span className="wbDetailKvLabel">退回实付金额</span>
                  <span className="wbDetailKvValue">
                    <strong className="wbTabular" style={{ fontSize: 18 }}>
                      {formatAmount(
                        selectedOrder.paid_amount_fen ?? selectedOrder.amount_fen,
                        selectedOrder.currency,
                      )}
                    </strong>
                  </span>
                </div>
                <div className="wbDetailKvRow">
                  <span className="wbDetailKvLabel">终端与支付通道</span>
                  <span className="wbDetailKvValue">
                    {PLATFORM_LABELS[selectedOrder.platform] || selectedOrder.platform || "—"} /{" "}
                    {resolveChannel(selectedOrder)}
                  </span>
                </div>
                <div className="wbDetailKvRow">
                  <span className="wbDetailKvLabel">状态与对账</span>
                  <span className="wbDetailKvValue">
                    <div className="wbPillGroup">
                      <span className={orderStatusPillClass(selectedOrder.status)}>
                        {ORDER_STATUS_LABELS[selectedOrder.status] || selectedOrder.status}
                      </span>
                      <span className={reconcilePillClass(selectedOrder.reconcile_status)}>
                        {RECONCILE_STATUS_LABELS[selectedOrder.reconcile_status || "none"] ||
                          selectedOrder.reconcile_status ||
                          "正常对账"}
                      </span>
                    </div>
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
                    onClick={() => {
                      setRefundReason(tpl);
                      setDrawerError(null);
                    }}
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
                placeholder="请写明退款原因，例如：家长主动申请退订或迟到支付原路退回"
                onChange={(event) => {
                  setRefundReason(event.target.value);
                  setDrawerError(null);
                }}
              />
            </div>

            <div className="wbFormField">
              <label htmlFor="refund-confirm-suffix">
                防误退确认：请输入{confirmSourceLabel}（<code className="wbMono">{expectedSuffix}</code>）
              </label>
              <input
                id="refund-confirm-suffix"
                type="text"
                autoComplete="off"
                value={confirmSuffix}
                disabled={submitting}
                placeholder={`输入 ${expectedSuffix} 以解锁提交`}
                onChange={(event) => {
                  setConfirmSuffix(event.target.value);
                  setDrawerError(null);
                }}
              />
            </div>

            {drawerError ? (
              drawerError.status === 409 ? (
                <div className="wbConflictBanner" role="alert">
                  <strong>订单状态发生冲突（409）</strong>
                  <span>
                    {drawerError.message}
                    {drawerError.requestId ? `（请求编号：${drawerError.requestId}）` : ""}
                  </span>
                  <div className="wbActionRow">
                    <button
                      type="button"
                      className="primaryButton wbCompactBtn"
                      disabled={submitting}
                      onClick={() => void loadOrders({ syncOrderId: selectedOrder.id })}
                    >
                      重新读取该订单最新状态
                    </button>
                  </div>
                </div>
              ) : (
                <p className="wbFieldError" role="alert">
                  {drawerError.message}
                  {drawerError.requestId ? `（请求编号：${drawerError.requestId}）` : ""}
                </p>
              )
            ) : null}
          </div>
        ) : null}
      </WbInspectorDrawer>
    </section>
  );
}
