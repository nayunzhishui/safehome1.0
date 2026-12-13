// Author: Antigravity | Date: 2026-12-14 | Tool created by Antigravity
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { DetailSection, PageHeader } from "../components/WebUi";
import {
  WbKpiCard,
  WbPaginationBar,
  WbSegmentedTabs,
  useWorkbenchShortcuts,
  type WbSegmentedOption,
} from "../components/admin/WorkbenchPrimitives";
import { AppLink, navigate, useLocationState } from "../router";
import { getStoredAuthUser } from "../services/authState";
import { DomainApiError } from "../services/domains/httpClient";
import {
  reportWorkbenchApi,
  type ReportExportQuery,
  type StaffWeeklyReportItem,
  type WeeklyReportLabel,
} from "../services/domains/reportWorkbenchApi";
import type { TrainingCard } from "../../../../shared/types/api";

type LoadStatus = "loading" | "success" | "error";
type PageViewMode = "all" | "support_first";

interface ToastState {
  tone: "success" | "info" | "error";
  text: string;
}

interface StructuredErrorState {
  status: number;
  code: string;
  message: string;
}

const PAGE_SIZE = 20;
const MAX_SEARCH_LEN = 100;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const ADMIN_REFRESH_EVENT = "safehome:admin-refresh";

const EXPORT_PURPOSE_TEMPLATES: readonly string[] = [
  "阶段性周报复盘统计核验",
  "研究队列周度推进情况核查",
];

const TREND_LABELS: Record<string, string> = {
  none: "本周暂无记录",
  single: "仅单次记录",
  steady: "整体相对平稳",
  up: "强度呈上升趋势",
  down: "强度呈下降趋势",
};

function classifyApiError(error: unknown, fallback: string): StructuredErrorState {
  if (error instanceof DomainApiError) {
    if (error.status === 401) {
      return {
        status: 401,
        code: error.code,
        message: "当前登录会话已过期或尚未认证，请重新登录后继续查看周报记录。",
      };
    }
    if (error.status === 403) {
      return {
        status: 403,
        code: error.code,
        message:
          error.message ||
          "当前账号暂无周报工作台查看权限，或当前运行通道不支持内部周报查询。",
      };
    }
    return {
      status: error.status,
      code: error.code,
      message: error.message || fallback,
    };
  }
  return {
    status: 0,
    code: "unknown_error",
    message: error instanceof Error && error.message ? error.message : fallback,
  };
}

function formatCompactTime(value?: string | null): string {
  if (!value) return "未记录时间";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatFullTime(value?: string | null): string {
  if (!value) return "未记录";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatNumber(value?: number | null, digits = 1): string {
  if (typeof value !== "number" || !Number.isFinite(value)) return "—";
  return Number.isInteger(value) ? String(value) : value.toFixed(digits);
}

function formatDeltaLabel(value?: number | null): string {
  if (typeof value !== "number" || !Number.isFinite(value)) return "未记录变化";
  if (value > 0) return `平均升温 +${value.toFixed(1)}`;
  if (value < 0) return `平均降温 ${value.toFixed(1)}`;
  return "平均持平 0";
}

function formatDeltaPillClass(value?: number | null): string {
  if (typeof value !== "number" || !Number.isFinite(value) || value === 0) {
    return "wbPill wbPill--neutral";
  }
  return value > 0 ? "wbPill wbPill--warn" : "wbPill wbPill--teal";
}

function formatLabelItem(item: WeeklyReportLabel): string {
  if (Array.isArray(item)) {
    return `${item[0]} ×${item[1] ?? 0}`;
  }
  return String(item);
}

function hasNumericValues(obj: Record<string, unknown> | undefined | null): boolean {
  if (!obj) return false;
  return Object.values(obj).some(
    (value) => (typeof value === "number" && Number.isFinite(value)) || (typeof value === "string" && value !== "" && value !== "none"),
  );
}

function CountedPills({ title, items }: { title: string; items: WeeklyReportLabel[] }) {
  return (
    <div className="wbDetailBlock">
      <h4 className="wbDetailBlockTitle">{title}</h4>
      <div className="wbPillGroup">
        {items.length > 0 ? (
          items.map((item, index) => (
            <span className="wbPill wbPill--neutral" key={`${title}-${index}`}>
              {formatLabelItem(item)}
            </span>
          ))
        ) : (
          <span className="wbMutedNote">本周未记录</span>
        )}
      </div>
    </div>
  );
}

export function ReportsManagement() {
  const currentUser = getStoredAuthUser();
  const role = currentUser?.role || "";
  const canOpenReviews = role === "admin" || role === "supervisor";
  const canOpenDiaries = role === "admin" || role === "researcher";
  const canOpenCheckins = role === "admin" || role === "researcher";
  const canOpenProfiles = role === "admin" || role === "researcher" || role === "supervisor";

  const location = useLocationState();
  const routeParams = useMemo(() => {
    const sp = new URLSearchParams(location.search);
    const rawWeek = (sp.get("week_start") || sp.get("week") || "").trim();
    const rawQuery = (sp.get("q") || sp.get("anonymous_id") || "").trim().slice(0, MAX_SEARCH_LEN);
    const rawId = (sp.get("id") || "").trim();
    return {
      week: ISO_DATE_RE.test(rawWeek) ? rawWeek : "",
      q: rawQuery,
      pinnedId: rawId,
    };
  }, [location.search]);

  const [weekFilter, setWeekFilter] = useState(routeParams.week);
  const [keywordInput, setKeywordInput] = useState(routeParams.q);
  const [debouncedKeyword, setDebouncedKeyword] = useState(routeParams.q);
  const [pageViewMode, setPageViewMode] = useState<PageViewMode>("all");
  const [page, setPage] = useState(1);

  const [listStatus, setListStatus] = useState<LoadStatus>("loading");
  const [listError, setListError] = useState<StructuredErrorState | null>(null);
  const [items, setItems] = useState<StaffWeeklyReportItem[]>([]);
  const [total, setTotal] = useState(0);
  const [selectedId, setSelectedId] = useState(routeParams.pinnedId);
  const [pinnedNotice, setPinnedNotice] = useState("");

  const [cardsById, setCardsById] = useState<Record<string, string>>({});
  const [canExport, setCanExport] = useState(false);
  const [exportPanelOpen, setExportPanelOpen] = useState(false);
  const [exportPurpose, setExportPurpose] = useState(EXPORT_PURPOSE_TEMPLATES[0]);
  const [exporting, setExporting] = useState(false);
  const [highRiskExportPrompt, setHighRiskExportPrompt] = useState<{
    message: string;
    frozenQuery: ReportExportQuery;
  } | null>(null);
  const [toast, setToast] = useState<ToastState | null>(null);

  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const listReqSeqRef = useRef(0);
  const abortControllerRef = useRef<AbortController | null>(null);
  const selectedIdRef = useRef(selectedId);
  const pinnedIdRef = useRef(routeParams.pinnedId);

  useEffect(() => {
    selectedIdRef.current = selectedId;
  }, [selectedId]);

  useEffect(() => {
    pinnedIdRef.current = routeParams.pinnedId;
    if (routeParams.week !== weekFilter && routeParams.week) {
      setWeekFilter(routeParams.week);
    }
    if (routeParams.q && routeParams.q !== keywordInput) {
      setKeywordInput(routeParams.q);
      setDebouncedKeyword(routeParams.q);
    }
    if (routeParams.pinnedId) {
      setSelectedId(routeParams.pinnedId);
    }
    setPage(1);
    // Sync only on external route search changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [routeParams.pinnedId, routeParams.q, routeParams.week]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedKeyword(keywordInput.trim().slice(0, MAX_SEARCH_LEN));
    }, 260);
    return () => window.clearTimeout(timer);
  }, [keywordInput]);

  useEffect(() => {
    let active = true;
    const controller = new AbortController();

    void reportWorkbenchApi
      .getResearchCapabilities({ signal: controller.signal })
      .then((res) => {
        if (active) {
          setCanExport(Array.isArray(res.capability_ids) && res.capability_ids.includes("research.export"));
        }
      })
      .catch(() => {
        if (active) setCanExport(false);
      });

    void reportWorkbenchApi
      .listTrainingCards({ signal: controller.signal })
      .then((res) => {
        if (!active) return;
        const map: Record<string, string> = {};
        for (const card of (res.items || []) as TrainingCard[]) {
          if (card.id && card.title) {
            map[card.id] = card.title;
          }
        }
        setCardsById(map);
      })
      .catch(() => {
        // Card titles are supplemental; never override main list error states.
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, []);

  const loadReports = useCallback(async () => {
    const reqSeq = ++listReqSeqRef.current;
    abortControllerRef.current?.abort();
    const controller = new AbortController();
    abortControllerRef.current = controller;

    setListStatus("loading");
    setListError(null);
    setPinnedNotice("");

    try {
      const offset = (page - 1) * PAGE_SIZE;
      const res = await reportWorkbenchApi.listReports(
        {
          week_start: weekFilter || undefined,
          q: debouncedKeyword || undefined,
          limit: PAGE_SIZE,
          offset,
        },
        { signal: controller.signal },
      );
      if (reqSeq !== listReqSeqRef.current) return;

      const nextItems = Array.isArray(res.items) ? res.items : [];
      const nextTotal = Number(res.total || 0);
      setItems(nextItems);
      setTotal(nextTotal);
      setListStatus("success");

      const pinned = pinnedIdRef.current;
      const current = selectedIdRef.current;
      if (pinned) {
        if (nextItems.some((item) => item.id === pinned)) {
          setSelectedId(pinned);
        } else {
          setSelectedId("");
          setPinnedNotice("当前页未定位到链接指定的周报记录，可能在其他分页或不在当前筛选与授权范围内。");
        }
      } else if (current && nextItems.some((item) => item.id === current)) {
        // Keep current selection
      } else {
        setSelectedId(nextItems[0]?.id || "");
      }
    } catch (error) {
      if (error instanceof DomainApiError && error.code === "aborted") return;
      if (reqSeq !== listReqSeqRef.current) return;
      setItems([]);
      setTotal(0);
      setSelectedId("");
      setListStatus("error");
      setListError(classifyApiError(error, "周报记录列表加载失败，请稍后重试。"));
    }
  }, [debouncedKeyword, page, weekFilter]);

  useEffect(() => {
    void loadReports();
    return () => {
      abortControllerRef.current?.abort();
    };
  }, [loadReports]);

  useEffect(() => {
    const onGlobalRefresh = () => {
      setToast(null);
      void loadReports();
    };
    window.addEventListener(ADMIN_REFRESH_EVENT, onGlobalRefresh);
    return () => window.removeEventListener(ADMIN_REFRESH_EVENT, onGlobalRefresh);
  }, [loadReports]);

  const pageSupportFirstCount = useMemo(
    () => items.filter((item) => Boolean(item.support_first)).length,
    [items],
  );

  const pageAssessmentCount = useMemo(
    () => items.filter((item) => hasNumericValues(item.assessment_summary as Record<string, unknown>)).length,
    [items],
  );

  const pageThermometerCount = useMemo(
    () => items.filter((item) => hasNumericValues(item.thermometer_summary as Record<string, unknown>)).length,
    [items],
  );

  const pageStructuredCount = useMemo(
    () =>
      items.filter(
        (item) =>
          hasNumericValues(item.assessment_summary as Record<string, unknown>) ||
          hasNumericValues(item.thermometer_summary as Record<string, unknown>),
      ).length,
    [items],
  );

  const pageTrainingCount = useMemo(
    () =>
      items.filter((item) =>
        hasNumericValues(item.training_effectiveness_summary?.checkins as Record<string, unknown>),
      ).length,
    [items],
  );

  const pageUniqueParticipants = useMemo(
    () => new Set(items.map((item) => item.anonymous_id).filter(Boolean)).size,
    [items],
  );

  const visibleItems = useMemo(() => {
    if (pageViewMode === "support_first") {
      return items.filter((item) => Boolean(item.support_first));
    }
    return items;
  }, [items, pageViewMode]);

  const selected = useMemo(() => {
    if (!selectedId) return null;
    return visibleItems.find((item) => item.id === selectedId) || null;
  }, [selectedId, visibleItems]);

  useEffect(() => {
    if (pinnedIdRef.current) return;
    if (selectedId && visibleItems.some((item) => item.id === selectedId)) return;
    setSelectedId(visibleItems[0]?.id || "");
  }, [selectedId, visibleItems]);

  const handleSelectRow = useCallback((reportId: string) => {
    if (pinnedIdRef.current && pinnedIdRef.current !== reportId) {
      pinnedIdRef.current = "";
      setPinnedNotice("");
      navigate("/reports", { replace: true });
    }
    setSelectedId(reportId);
  }, []);

  const handleStepRow = useCallback(
    (step: -1 | 1) => {
      if (!visibleItems.length) return;
      const idx = visibleItems.findIndex((item) => item.id === selectedIdRef.current);
      const nextIdx =
        idx < 0 ? 0 : Math.max(0, Math.min(visibleItems.length - 1, idx + step));
      const target = visibleItems[nextIdx];
      if (target) handleSelectRow(target.id);
    },
    [handleSelectRow, visibleItems],
  );

  useWorkbenchShortcuts({
    enabled: true,
    onFocusSearch: () => searchInputRef.current?.focus(),
    onNext: () => handleStepRow(1),
    onPrev: () => handleStepRow(-1),
    onEscape: () => {
      setExportPanelOpen(false);
      setHighRiskExportPrompt(null);
    },
  });

  const handleResetFilters = useCallback(() => {
    pinnedIdRef.current = "";
    setPinnedNotice("");
    setWeekFilter("");
    setKeywordInput("");
    setDebouncedKeyword("");
    setPageViewMode("all");
    setPage(1);
    setToast(null);
    if (location.search) {
      navigate("/reports", { replace: true });
    }
  }, [location.search]);

  async function executeExport(query: ReportExportQuery) {
    if (!query.research_ethics_purpose.trim()) {
      setToast({ tone: "error", text: "请先填写本次导出的伦理或研究用途说明。" });
      return;
    }
    setExporting(true);
    setToast(null);
    try {
      const { blob, filename } = await reportWorkbenchApi.downloadReportExport(query);
      const blobUrl = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = blobUrl;
      anchor.download = filename;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(blobUrl);
      setExportPanelOpen(false);
      setHighRiskExportPrompt(null);
      setToast({
        tone: "success",
        text: "已开始下载授权范围内的去标识周报 CSV（仅含计数与建议字数，不含自由文本原文）。",
      });
    } catch (error) {
      if (error instanceof DomainApiError && error.status === 401) {
        setExportPanelOpen(false);
        setHighRiskExportPrompt(null);
        setListError(classifyApiError(error, "登录会话已过期，请重新登录。"));
      } else if (error instanceof DomainApiError && error.status === 403) {
        setExportPanelOpen(false);
        setHighRiskExportPrompt(null);
        setToast({
          tone: "error",
          text: error.message || "当前账号暂无导出周报数据的权限。",
        });
      } else if (
        error instanceof DomainApiError &&
        error.status === 409 &&
        error.code === "high_risk_export_confirmation_required" &&
        !query.confirm_high_risk
      ) {
        setExportPanelOpen(false);
        setHighRiskExportPrompt({
          message:
            error.message ||
            "本次导出范围包含需关注或高风险相关记录，请确认已获研究授权后再继续导出。",
          frozenQuery: { ...query, confirm_high_risk: true },
        });
      } else if (error instanceof DomainApiError && error.status === 409) {
        setHighRiskExportPrompt(null);
        setToast({
          tone: "error",
          text: error.message || "生成导出文件期间数据或授权状态已变化，请刷新周报列表后重试。",
        });
      } else {
        setHighRiskExportPrompt(null);
        setToast({
          tone: "error",
          text: classifyApiError(error, "周报脱敏 CSV 导出失败，请稍后重试。").message,
        });
      }
    } finally {
      setExporting(false);
    }
  }

  const pageViewOptions = useMemo<ReadonlyArray<WbSegmentedOption<PageViewMode>>>(
    () => [
      { value: "all", label: "本页全部", count: items.length },
      {
        value: "support_first",
        label: "本页高支持提示",
        count: pageSupportFirstCount,
        tone: pageSupportFirstCount > 0 ? "danger" : "neutral",
      },
    ],
    [items.length, pageSupportFirstCount],
  );

  const hasActiveFilters = Boolean(weekFilter || keywordInput.trim() || pageViewMode !== "all" || routeParams.pinnedId);
  const hasMore = page * PAGE_SIZE < total;

  function resolveCompletedCardTitle(item: WeeklyReportLabel): string {
    if (Array.isArray(item)) {
      const [idOrName, count] = item;
      const mapped = cardsById[idOrName] || idOrName || "支持性练习卡";
      return `${mapped} ×${count ?? 0}`;
    }
    return cardsById[item] || (/^[a-z0-9_-]+$/i.test(item) ? "支持性练习卡" : item);
  }

  return (
    <section className="dashboardShell recordWorkspacePage" aria-label="周报记录">
      <PageHeader className="dashboardHeader">
        <div>
          <h1>周报记录</h1>
          <p className="summary">
            按服务端授权范围分页查看匿名化周度复盘摘要、测评与温度计数值指标及历史支持优先提示。
          </p>
        </div>
        <div className="dashboardActions">
          <AppLink className="secondaryButton" to="/dashboard">
            返回总览
          </AppLink>
          {canExport ? (
            <button
              type="button"
              className="secondaryButton"
              disabled={exporting || listError?.status === 401 || listError?.status === 403}
              onClick={() => {
                setHighRiskExportPrompt(null);
                setExportPanelOpen((prev) => !prev);
              }}
            >
              {exporting ? "导出中..." : "导出脱敏 CSV"}
            </button>
          ) : null}
          <button
            type="button"
            className="primaryButton"
            disabled={listStatus === "loading"}
            onClick={() => {
              setToast(null);
              void loadReports();
            }}
          >
            {listStatus === "loading" ? "同步中..." : "刷新周报"}
          </button>
        </div>
      </PageHeader>

      {listError ? (
        <div className="wbToast wbToast--error" role="alert">
          <div className="wbDetailBlock">
            <strong>
              {listError.status === 401
                ? "登录状态已失效"
                : listError.status === 403
                  ? "权限边界提示"
                  : "周报读取失败"}
            </strong>
            <p className="wbMutedNote">{listError.message}</p>
            <div className="wbPillGroup">
              {listError.status === 401 ? (
                <AppLink className="primaryButton" to="/login">
                  前往重新登录
                </AppLink>
              ) : listError.status === 403 ? (
                <AppLink className="secondaryButton" to="/dashboard">
                  返回工作台总览
                </AppLink>
              ) : (
                <button type="button" className="secondaryButton" onClick={() => void loadReports()}>
                  重新读取
                </button>
              )}
            </div>
          </div>
        </div>
      ) : null}

      {toast ? (
        <div
          className={`wbToast wbToast--${toast.tone}`}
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

      {exportPanelOpen ? (
        <div className="wbReadonlyNotice" role="region" aria-label="周报脱敏导出确认">
          <div className="wbDetailBlock">
            <strong className="wbDetailBlockTitle">导出授权范围内的脱敏周报 CSV</strong>
            <p className="wbMutedNote">
              导出文件采用匿名编号，仅包含周次范围、高频标签计数与建议字数，不含自由文本原文；本次研究用途将写入服务端导出审计日志。
            </p>
            <label className="wbFormField">
              伦理或研究用途（必填）
              <input
                value={exportPurpose}
                maxLength={300}
                placeholder="例如：阶段性周报复盘统计核验"
                onChange={(event) => setExportPurpose(event.target.value)}
              />
            </label>
            <div className="wbTemplateBar">
              {EXPORT_PURPOSE_TEMPLATES.map((tpl) => (
                <button
                  key={tpl}
                  type="button"
                  className="wbTemplateBtn"
                  onClick={() => setExportPurpose(tpl)}
                >
                  {tpl}
                </button>
              ))}
            </div>
            <div className="wbPillGroup">
              <button
                type="button"
                className="primaryButton"
                disabled={exporting || !exportPurpose.trim()}
                onClick={() =>
                  void executeExport({
                    research_ethics_purpose: exportPurpose,
                    date_from: weekFilter || undefined,
                  })
                }
              >
                {exporting ? "生成中..." : "开始导出脱敏 CSV"}
              </button>
              <button
                type="button"
                className="wbGhostBtn"
                disabled={exporting}
                onClick={() => setExportPanelOpen(false)}
              >
                取消
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {highRiskExportPrompt ? (
        <div className="wbToast wbToast--error" role="alert">
          <div className="wbDetailBlock">
            <strong>需二次确认：当前导出范围包含高风险或待复核关联记录</strong>
            <p>{highRiskExportPrompt.message}</p>
            <div className="wbPillGroup">
              <button
                type="button"
                className="primaryButton"
                disabled={exporting}
                onClick={() => void executeExport(highRiskExportPrompt.frozenQuery)}
              >
                {exporting ? "导出中..." : "我已核对研究授权，确认继续导出"}
              </button>
              <button
                type="button"
                className="wbGhostBtn"
                disabled={exporting}
                onClick={() => setHighRiskExportPrompt(null)}
              >
                取消导出
              </button>
            </div>
          </div>
        </div>
      ) : null}

      <div className="wbKpiStrip wbKpiStrip--4" role="region" aria-label="周报概览指标">
        <WbKpiCard
          label="匹配周报总数"
          value={listError ? "—" : total}
          meta={listError ? "待恢复服务端读取" : `第 ${page} 页展示 ${items.length} 份`}
          badge="去标识视图"
          tone="default"
          active={!hasActiveFilters}
          onClick={handleResetFilters}
        />
        <WbKpiCard
          label="本页高支持提示"
          value={listError ? "—" : pageSupportFirstCount}
          meta="历史支持优先路由提示，不生成普通练习建议"
          badge={pageSupportFirstCount > 0 ? "优先核查" : "本页平稳"}
          tone={pageSupportFirstCount > 0 ? "danger" : "teal"}
          active={pageViewMode === "support_first"}
          onClick={() =>
            setPageViewMode((prev) => (prev === "support_first" ? "all" : "support_first"))
          }
        />
        <WbKpiCard
          label="本页含测评或温度计"
          value={listError ? "—" : pageStructuredCount}
          meta={`测评摘要 ${pageAssessmentCount} 份，温度计摘要 ${pageThermometerCount} 份`}
          badge="数值型指标"
          tone="teal"
        />
        <WbKpiCard
          label="本页含练习效果"
          value={listError ? "—" : pageTrainingCount}
          meta={`本页覆盖匿名参与者 ${pageUniqueParticipants} 人`}
          badge={`每页 ${PAGE_SIZE} 份`}
          tone="muted"
        />
      </div>

      <div className="wbToolbar" role="region" aria-label="周报筛选工具栏">
        <WbSegmentedTabs
          ariaLabel="本页视图切换"
          layoutId="reports-page-view-tabs"
          compact
          options={pageViewOptions}
          value={pageViewMode}
          onChange={(next) => setPageViewMode(next)}
        />

        <label className="wbInlineSelectLabel">
          <span>起始周次</span>
          <input
            type="date"
            className="wbDateInput wbTabular"
            aria-label="按周次起始日期筛选"
            value={weekFilter}
            onChange={(event) => {
              setWeekFilter(event.target.value);
              setPage(1);
            }}
          />
        </label>

        <div className="wbSearchBox wbRecordSearch">
          <input
            ref={searchInputRef}
            aria-label="服务端搜索周报"
            placeholder="按匿名编号、高频场景或建议关键词搜索（快捷键 /）"
            maxLength={MAX_SEARCH_LEN}
            value={keywordInput}
            onChange={(event) => {
              setKeywordInput(event.target.value);
              setPage(1);
            }}
          />
          {keywordInput ? (
            <button
              type="button"
              className="wbSearchClear"
              aria-label="清空搜索词"
              onClick={() => {
                setKeywordInput("");
                setDebouncedKeyword("");
                setPage(1);
              }}
            >
              ×
            </button>
          ) : null}
        </div>

        {hasActiveFilters ? (
          <button type="button" className="wbGhostBtn" onClick={handleResetFilters}>
            重置筛选
          </button>
        ) : null}
      </div>

      <div className="wbSplitLayout wbRecordSplit">
        <section className="wbPane" aria-label="周报列表">
          <div className="wbPaneHeader">
            <h2>周报队列</h2>
            <span className="countBadge wbTabular">
              本页 {visibleItems.length} / 总计 {total} 份
            </span>
          </div>

          {listError ? (
            <div className="wbEmptyPane">
              <p>
                {listError.status === 401
                  ? "未登录或登录态已过期，无法读取周报列表。"
                  : listError.status === 403
                    ? "当前账号无权查看此列表，未展示空数据占位。"
                    : "服务端周报列表读取失败，请点击右上角「刷新周报」重试。"}
              </p>
            </div>
          ) : visibleItems.length === 0 ? (
            <div className="emptyState">
              {listStatus === "loading"
                ? "正在从服务端分页读取匿名周报..."
                : pageViewMode === "support_first"
                  ? "本页暂无带高支持优先提示的周报，可切换回「本页全部」或翻页查看。"
                  : "当前筛选与授权范围内没有可查看的周报记录。"}
            </div>
          ) : (
            <>
              <div className="wbListScroll" role="list" aria-label="周报记录列表">
                {visibleItems.map((report) => {
                  const isActive = selected?.id === report.id;
                  const assessmentCount = report.assessment_summary?.count ?? 0;
                  const thermoCount = report.thermometer_summary?.count ?? 0;
                  const checkinsCompleted = report.training_effectiveness_summary?.checkins?.completed_count;
                  return (
                    <button
                      key={report.id}
                      type="button"
                      role="listitem"
                      aria-pressed={isActive}
                      className={`workItemRow wbQueueRow${isActive ? " isActive" : ""}`}
                      onClick={() => handleSelectRow(report.id)}
                    >
                      <div className="wbListRowTop">
                        <span className="wbListRowTitle wbMono">{report.anonymous_id}</span>
                        <span className="wbPillGroup">
                          {report.support_first ? (
                            <span className="wbPill wbPill--danger">
                              <span className="wbDot wbDot--danger" aria-hidden="true" />
                              支持优先提示
                            </span>
                          ) : (
                            <span className="wbPill wbPill--teal">常规复盘</span>
                          )}
                        </span>
                      </div>
                      <div className="wbListRowMeta wbTabular">
                        <span>
                          {report.week_start.slice(0, 10)} 至 {report.week_end.slice(0, 10)}
                        </span>
                        <span>{formatCompactTime(report.created_at)}</span>
                      </div>
                      <span className="wbListRowExcerpt">
                        {report.next_week_suggestion || "本周未补充下周建议"}
                      </span>
                      <div className="wbPillGroup">
                        {assessmentCount > 0 ? (
                          <span className="wbPill wbPill--neutral wbTabular">
                            测评 {assessmentCount} 次
                          </span>
                        ) : null}
                        {thermoCount > 0 ? (
                          <span className="wbPill wbPill--neutral wbTabular">
                            温度计 {thermoCount} 次
                          </span>
                        ) : null}
                        {typeof checkinsCompleted === "number" ? (
                          <span className="wbPill wbPill--neutral wbTabular">
                            完成练习 {checkinsCompleted} 次
                          </span>
                        ) : null}
                      </div>
                    </button>
                  );
                })}
              </div>

              <WbPaginationBar
                page={page}
                pageSize={PAGE_SIZE}
                total={total}
                hasMore={hasMore}
                busy={listStatus === "loading"}
                summaryLabel="服务端分页"
                onPageChange={(nextPage) => setPage(nextPage)}
              />
            </>
          )}
        </section>

        <section className="wbPane" aria-label="周报详情">
          <div className="wbPaneHeader">
            <div>
              <h2>周报详情</h2>
              {selected ? (
                <div className="wbSubheaderMeta">
                  <span className="wbMono">{selected.anonymous_id}</span>
                  <span className="wbTabular">
                    {selected.week_start.slice(0, 10)} 至 {selected.week_end.slice(0, 10)}
                  </span>
                </div>
              ) : null}
            </div>
            {selected ? (
              <span className={selected.support_first ? "wbPill wbPill--danger" : "wbPill wbPill--teal"}>
                {selected.support_first ? "历史支持优先提示" : "常规周报复盘"}
              </span>
            ) : null}
          </div>

          {pinnedNotice ? (
            <div className="wbReadonlyNotice" role="status">
              <p className="wbMutedNote">{pinnedNotice}</p>
              <button type="button" className="wbGhostBtn" onClick={handleResetFilters}>
                清除锁定并返回全部周报
              </button>
            </div>
          ) : null}

          {selected ? (
            <div className="wbDetailBlock">
              {selected.support_first ? (
                <section className="wbSafetySurface" aria-label="历史支持优先提示">
                  <h4>历史支持优先提示（非实时风险评估）</h4>
                  <p className="wbDossierBodyText">
                    本份周报快照带有支持优先路由提示（或含需人工复核测评记录）。为避免与支持路径冲突，本页不叠加全局画像统计或普通微练习引导；请优先结合对应参与者的人工复核与跟进记录评估当前状态。
                  </p>
                  <div className="wbPillGroup">
                    {canOpenReviews ? (
                      <AppLink className="wbTonalBtn" to="/reviews">
                        前往人工复核队列核查
                      </AppLink>
                    ) : (
                      <span className="wbMutedNote">
                        人工复核处置仅向督导与管理员开放，当前研究者账号仅可查阅匿名周报摘要。
                      </span>
                    )}
                  </div>
                </section>
              ) : null}

              <DetailSection title="测评与温度计数值摘要">
                <div className="wbDetailKvList">
                  <div className="wbDetailKvRow">
                    <span className="wbDetailKvLabel">本周测评摘要</span>
                    <div className="wbDetailKvValue">
                      {hasNumericValues(selected.assessment_summary as Record<string, unknown>) ? (
                        <div className="wbPillGroup">
                          <span className="wbPill wbPill--neutral wbTabular">
                            测评 {formatNumber(selected.assessment_summary?.count, 0)} 次
                          </span>
                          {selected.assessment_summary?.profile_position_count != null ? (
                            <span className="wbPill wbPill--neutral wbTabular">
                              画像定位 {formatNumber(selected.assessment_summary.profile_position_count, 0)} 次
                            </span>
                          ) : null}
                          {selected.assessment_summary?.requires_review_count != null ? (
                            <span
                              className={
                                (selected.assessment_summary.requires_review_count || 0) > 0
                                  ? "wbPill wbPill--danger wbTabular"
                                  : "wbPill wbPill--teal wbTabular"
                              }
                            >
                              需复核 {formatNumber(selected.assessment_summary.requires_review_count, 0)} 次
                            </span>
                          ) : null}
                        </div>
                      ) : (
                        <span className="wbMutedNote">本周未记录测评摘要</span>
                      )}
                    </div>
                  </div>

                  <div className="wbDetailKvRow">
                    <span className="wbDetailKvLabel">情绪温度计摘要</span>
                    <div className="wbDetailKvValue">
                      {hasNumericValues(selected.thermometer_summary as Record<string, unknown>) ? (
                        <div className="wbDetailBlock">
                          <div className="wbPillGroup">
                            <span className="wbPill wbPill--neutral wbTabular">
                              记录 {formatNumber(selected.thermometer_summary?.count, 0)} 次
                            </span>
                            <span className="wbPill wbPill--neutral wbTabular">
                              平均强度 {formatNumber(selected.thermometer_summary?.avg_intensity)}
                            </span>
                            {selected.thermometer_summary?.min_intensity != null ||
                            selected.thermometer_summary?.max_intensity != null ? (
                              <span className="wbPill wbPill--neutral wbTabular">
                                区间 {formatNumber(selected.thermometer_summary?.min_intensity)} 至{" "}
                                {formatNumber(selected.thermometer_summary?.max_intensity)}
                              </span>
                            ) : null}
                            {selected.thermometer_summary?.intensity_trend ? (
                              <span
                                className={
                                  selected.thermometer_summary.intensity_trend === "up"
                                    ? "wbPill wbPill--warn"
                                    : selected.thermometer_summary.intensity_trend === "down"
                                      ? "wbPill wbPill--teal"
                                      : "wbPill wbPill--neutral"
                                }
                              >
                                {TREND_LABELS[selected.thermometer_summary.intensity_trend] ||
                                  selected.thermometer_summary.intensity_trend}
                              </span>
                            ) : null}
                          </div>
                          {selected.thermometer_summary?.avg_valence != null ||
                          selected.thermometer_summary?.avg_arousal != null ||
                          selected.thermometer_summary?.avg_control != null ||
                          selected.thermometer_summary?.first_half_median != null ||
                          selected.thermometer_summary?.second_half_median != null ? (
                            <div className="wbKvInlineGrid wbTabular">
                              {selected.thermometer_summary?.avg_valence != null ? (
                                <span>效价均分 {formatNumber(selected.thermometer_summary.avg_valence)}</span>
                              ) : null}
                              {selected.thermometer_summary?.avg_arousal != null ? (
                                <span>唤醒均分 {formatNumber(selected.thermometer_summary.avg_arousal)}</span>
                              ) : null}
                              {selected.thermometer_summary?.avg_control != null ? (
                                <span>掌控均分 {formatNumber(selected.thermometer_summary.avg_control)}</span>
                              ) : null}
                              {selected.thermometer_summary?.first_half_median != null ||
                              selected.thermometer_summary?.second_half_median != null ? (
                                <span>
                                  前后半周中位数 {formatNumber(selected.thermometer_summary?.first_half_median)} →{" "}
                                  {formatNumber(selected.thermometer_summary?.second_half_median)}
                                </span>
                              ) : null}
                            </div>
                          ) : null}
                        </div>
                      ) : (
                        <span className="wbMutedNote">本周未记录情绪温度计摘要</span>
                      )}
                    </div>
                  </div>

                  <div className="wbDetailKvRow">
                    <span className="wbDetailKvLabel">练习效果摘要</span>
                    <div className="wbDetailKvValue">
                      {hasNumericValues(
                        selected.training_effectiveness_summary?.checkins as Record<string, unknown>,
                      ) ? (
                        <div className="wbPillGroup">
                          {selected.training_effectiveness_summary.checkins?.count != null ? (
                            <span className="wbPill wbPill--neutral wbTabular">
                              总打卡 {formatNumber(selected.training_effectiveness_summary.checkins.count, 0)} 次
                            </span>
                          ) : null}
                          {selected.training_effectiveness_summary.checkins?.completed_count != null ? (
                            <span className="wbPill wbPill--teal wbTabular">
                              已完成 {formatNumber(selected.training_effectiveness_summary.checkins.completed_count, 0)} 次
                            </span>
                          ) : null}
                          {selected.training_effectiveness_summary.checkins?.average_emotion_delta != null ? (
                            <span
                              className={formatDeltaPillClass(
                                selected.training_effectiveness_summary.checkins.average_emotion_delta,
                              )}
                            >
                              {formatDeltaLabel(
                                selected.training_effectiveness_summary.checkins.average_emotion_delta,
                              )}
                            </span>
                          ) : null}
                        </div>
                      ) : (
                        <span className="wbMutedNote">本周未记录练习打卡效果摘要</span>
                      )}
                    </div>
                  </div>
                </div>
              </DetailSection>

              <DetailSection title="高频标签与练习线索（已脱敏）">
                <CountedPills title="高频场景" items={selected.frequent_scenes} />
                <CountedPills title="高频情绪" items={selected.frequent_emotions} />
                <CountedPills title="常见互动模式" items={selected.common_patterns} />
                <div className="wbDetailBlock">
                  <h4 className="wbDetailBlockTitle">练习过的训练卡</h4>
                  <div className="wbPillGroup">
                    {selected.completed_cards.length > 0 ? (
                      selected.completed_cards.map((cardItem, index) => (
                        <span className="wbPill wbPill--teal" key={`${selected.id}-card-${index}`}>
                          {resolveCompletedCardTitle(cardItem)}
                        </span>
                      ))
                    ) : (
                      <span className="wbMutedNote">本周未记录训练卡</span>
                    )}
                  </div>
                </div>
              </DetailSection>

              <DetailSection title="下周建议（历史快照）">
                <div className={selected.support_first ? "wbSafetySurface" : "wbSoftBand"}>
                  <p className="wbDossierBodyText">
                    {selected.next_week_suggestion || "本周未补充下周建议。"}
                  </p>
                </div>
              </DetailSection>

              <DetailSection title="关联工作台跳转">
                <div className="wbLinkActionRow">
                  {canOpenDiaries ? (
                    <AppLink
                      className="wbTonalBtn"
                      to={`/diaries?anonymous_id=${encodeURIComponent(selected.anonymous_id)}`}
                    >
                      查看参与者情绪记录
                    </AppLink>
                  ) : null}
                  {canOpenCheckins ? (
                    <AppLink
                      className="wbTonalBtn"
                      to={`/checkins?anonymous_id=${encodeURIComponent(selected.anonymous_id)}`}
                    >
                      查看参与者练习记录
                    </AppLink>
                  ) : null}
                  {canOpenProfiles ? (
                    <AppLink className="wbTonalBtn" to="/profiles">
                      查看学生画像
                    </AppLink>
                  ) : null}
                  {canOpenReviews ? (
                    <AppLink className="wbTonalBtn" to="/reviews">
                      前往人工复核
                    </AppLink>
                  ) : null}
                </div>
                <span className="wbListRowMeta wbTabular">
                  生成时间：{formatFullTime(selected.created_at)}
                </span>
              </DetailSection>
            </div>
          ) : (
            <div className="wbEmptyPane">
              <p>从左侧队列选择一份周报，查看去标识后的数值指标、高频标签与历史建议快照。</p>
            </div>
          )}
        </section>
      </div>
    </section>
  );
}
