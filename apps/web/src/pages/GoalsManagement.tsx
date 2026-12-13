// Author: Antigravity | Date: 2026-12-13 | Tool created by Antigravity
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { DetailSection, PageHeader } from "../components/WebUi";
import {
  WbKpiCard,
  WbPaginationBar,
  WbSegmentedTabs,
  useWorkbenchShortcuts,
  type WbSegmentedOption,
} from "../components/admin/WorkbenchPrimitives";
import { researchApi } from "../services/domainApi";
import { goalWorkbenchApi, type GoalExportQuery } from "../services/domains/goalWorkbenchApi";
import { DomainApiError } from "../services/domains/httpClient";
import { useRecordLocation } from "../services/domains/participantRecords";
import type {
  GoalWorkbenchCounts,
  GoalWorkbenchDetailResponse,
  GoalWorkbenchItem,
  GoalWorkbenchSummary,
  RiskLevel,
} from "../../../../shared/types/api";

type LoadStatus = "idle" | "loading" | "success" | "error";
type GoalStatusFilter = "" | "active" | "done" | "paused";

interface ToastState {
  tone: "ok" | "info" | "error";
  text: string;
}

const PAGE_SIZE = 20;
const MAX_SEARCH_LEN = 60;
const ADMIN_REFRESH_EVENT = "safehome:admin-refresh";

const STATUS_LABELS: Record<string, string> = {
  active: "进行中",
  done: "已完成",
  completed: "已完成",
  paused: "已暂停",
};

const RISK_LABELS: Record<string, string> = {
  high: "高风险",
  medium: "需关注",
  low: "常规",
};

const REVIEW_STATUS_LABELS: Record<string, string> = {
  pending: "待复核",
  priority_review: "优先复核",
  reviewed: "已复核",
  follow_up_needed: "需持续跟进",
  transferred: "已转交",
  closed: "已关闭",
};

const SAFETY_ROUTE_LABELS: Record<string, string> = {
  standard: "常规安全路径",
  human_review: "人工安全复核",
  urgent_human_review: "紧急人工复核",
};

const CATEGORY_LABELS: Record<string, string> = {
  self_harm: "自伤或自杀安全信号",
  harm_to_others: "伤害他人安全信号",
  abuse_or_safety_threat: "被侵害或现实安全威胁",
  extreme_distress: "明显痛苦或功能受影响",
  H1_self_harm_parent: "家长自伤危机信号",
  H2_child_crisis_reported: "孩子危机信号",
  H3_child_harm_or_dv: "儿童受伤害或家暴信号",
  H4_external_safety_threat: "外部现实安全威胁",
  suicide_ideation: "自杀意念安全信号",
  child_safety: "儿童安全风险",
  domestic_violence: "家庭暴力或侵害风险",
  general_support: "常规安全复核",
};

function formatError(error: unknown, fallback: string): string {
  if (error instanceof DomainApiError && error.message) return error.message;
  if (error instanceof Error && error.message) return error.message;
  return fallback;
}

function formatCompactTime(value?: string | null): string {
  if (!value) return "未记录";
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

function statusPillClass(status?: string | null): string {
  if (status === "done" || status === "completed") return "wbPill wbPill--teal";
  if (status === "active") return "wbPill wbPill--warn";
  return "wbPill wbPill--neutral";
}

function riskPillClass(level?: string | null): string {
  if (level === "high") return "wbPill wbPill--danger";
  if (level === "medium") return "wbPill wbPill--warn";
  return "wbPill wbPill--teal";
}

function riskDotClass(level?: string | null): string {
  if (level === "high") return "wbDot wbDot--high";
  if (level === "medium") return "wbDot wbDot--medium";
  return "wbDot wbDot--low";
}

function deltaLabel(value?: number | null): string {
  if (typeof value !== "number" || Number.isNaN(value)) return "未记录变化";
  if (value > 0) return `升温 +${value}`;
  if (value < 0) return `降温 ${value}`;
  return "持平 0";
}

function deltaPillClass(value?: number | null): string {
  if (typeof value !== "number" || Number.isNaN(value) || value === 0) return "wbPill wbPill--neutral";
  return value > 0 ? "wbPill wbPill--warn" : "wbPill wbPill--teal";
}

function mapCategoryLabel(raw: string): string {
  const key = raw.trim();
  if (!key) return "常规安全复核";
  if (CATEGORY_LABELS[key]) return CATEGORY_LABELS[key];
  if (/^[a-z0-9_:-]+$/i.test(key)) return "安全风险触发项";
  return key;
}

function parseGoalTargetFromLocation(url: URL): {
  targetId: string;
  anonymousId: string;
  legacyUserId: string;
} {
  const pathMatch = url.pathname.match(/^\/goals\/([^/]+)$/);
  const pathId = pathMatch?.[1] ? decodeURIComponent(pathMatch[1]) : "";
  const queryId = (url.searchParams.get("id") || url.searchParams.get("goal_id") || "").trim();
  return {
    targetId: pathId || queryId,
    anonymousId: (url.searchParams.get("anonymous_id") || "").trim(),
    legacyUserId: (url.searchParams.get("user_id") || "").trim(),
  };
}

export function GoalsManagement() {
  const { url, navigate } = useRecordLocation();
  const routeParams = useMemo(() => parseGoalTargetFromLocation(url), [url]);

  const [listStatus, setListStatus] = useState<LoadStatus>("loading");
  const [listError, setListError] = useState("");
  const [items, setItems] = useState<GoalWorkbenchItem[]>([]);
  const [totalMatched, setTotalMatched] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [page, setPage] = useState(1);
  const [availableScenes, setAvailableScenes] = useState<string[]>([]);
  const [counts, setCounts] = useState<GoalWorkbenchCounts>({
    total: 0,
    active: 0,
    completed: 0,
    paused: 0,
  });
  const [summary, setSummary] = useState<GoalWorkbenchSummary>({
    active_participants: 0,
    high_risk_count: 0,
    medium_risk_count: 0,
    open_review_count: 0,
    with_checkins_count: 0,
    completion_rate: 0,
  });

  const [statusFilter, setStatusFilter] = useState<GoalStatusFilter>("");
  const [riskFilter, setRiskFilter] = useState<RiskLevel | "">("");
  const [sceneFilter, setSceneFilter] = useState("");
  const [keywordInput, setKeywordInput] = useState("");
  const [debouncedKeyword, setDebouncedKeyword] = useState("");

  const [selectedId, setSelectedId] = useState(routeParams.targetId);
  const [detailStatus, setDetailStatus] = useState<LoadStatus>("idle");
  const [detailError, setDetailError] = useState("");
  const [detail, setDetail] = useState<GoalWorkbenchDetailResponse | null>(null);

  const [canExport, setCanExport] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exportPanelOpen, setExportPanelOpen] = useState(false);
  const [highRiskExportPrompt, setHighRiskExportPrompt] = useState<{
    message: string;
    frozenQuery: GoalExportQuery;
  } | null>(null);
  const [toast, setToast] = useState<ToastState | null>(null);

  const searchInputRef = useRef<HTMLInputElement>(null);
  const listSeqRef = useRef(0);
  const detailSeqRef = useRef(0);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedKeyword(keywordInput.trim().slice(0, MAX_SEARCH_LEN));
    }, 260);
    return () => window.clearTimeout(timer);
  }, [keywordInput]);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 5000);
    return () => window.clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    let active = true;
    void researchApi
      .getResearchCapabilities()
      .then((res) => {
        if (active) setCanExport(res.capability_ids.includes("research.export"));
      })
      .catch(() => {
        if (active) setCanExport(false);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (routeParams.targetId) {
      setSelectedId(routeParams.targetId);
    }
  }, [routeParams.targetId]);

  useEffect(() => {
    setPage(1);
    setHighRiskExportPrompt(null);
  }, [routeParams.anonymousId, routeParams.legacyUserId]);

  const currentQueryParams = useMemo(
    () => ({
      status: statusFilter || undefined,
      scene: sceneFilter || undefined,
      risk_level: riskFilter || undefined,
      anonymous_id: routeParams.anonymousId || undefined,
      user_id: !routeParams.anonymousId && routeParams.legacyUserId ? routeParams.legacyUserId : undefined,
      q: debouncedKeyword || undefined,
    }),
    [
      debouncedKeyword,
      riskFilter,
      routeParams.anonymousId,
      routeParams.legacyUserId,
      sceneFilter,
      statusFilter,
    ],
  );

  const loadList = useCallback(
    async (targetPage = page, preferredId?: string) => {
      const seq = ++listSeqRef.current;
      setListStatus("loading");
      setListError("");
      try {
        const res = await goalWorkbenchApi.listGoals({
          ...currentQueryParams,
          limit: PAGE_SIZE,
          offset: (targetPage - 1) * PAGE_SIZE,
        });
        if (seq !== listSeqRef.current) return;
        const nextItems = res.items || [];
        setItems(nextItems);
        setTotalMatched(Number(res.total ?? nextItems.length));
        setHasMore(Boolean(res.has_more));
        setAvailableScenes(Array.isArray(res.available_scenes) ? res.available_scenes : []);
        if (res.counts) {
          setCounts({
            total: Number(res.counts.total ?? 0),
            active: Number(res.counts.active ?? 0),
            completed: Number(res.counts.completed ?? 0),
            paused: Number(res.counts.paused ?? 0),
          });
        }
        if (res.workbench_summary) {
          setSummary({
            active_participants: Number(res.workbench_summary.active_participants ?? 0),
            high_risk_count: Number(res.workbench_summary.high_risk_count ?? 0),
            medium_risk_count: Number(res.workbench_summary.medium_risk_count ?? 0),
            open_review_count: Number(res.workbench_summary.open_review_count ?? 0),
            with_checkins_count: Number(res.workbench_summary.with_checkins_count ?? 0),
            completion_rate: Number(res.workbench_summary.completion_rate ?? 0),
          });
        }
        setListStatus("success");

        setSelectedId((prev) => {
          if (preferredId) return preferredId;
          if (routeParams.targetId && prev === routeParams.targetId) return routeParams.targetId;
          if (prev && nextItems.some((item) => item.id === prev)) return prev;
          return nextItems[0]?.id || "";
        });
      } catch (error) {
        if (seq !== listSeqRef.current) return;
        setListStatus("error");
        setListError(formatError(error, "练习目标列表读取失败，请确认当前账号授权范围。"));
      }
    },
    [currentQueryParams, page, routeParams.targetId],
  );

  const loadDetail = useCallback(async (goalId: string, options?: { preserveCurrent?: boolean }) => {
    if (!goalId) {
      detailSeqRef.current += 1;
      setDetail(null);
      setDetailStatus("idle");
      setDetailError("");
      return;
    }
    const seq = ++detailSeqRef.current;
    if (!options?.preserveCurrent) {
      setDetail(null);
      setDetailStatus("loading");
    }
    setDetailError("");
    try {
      const data = await goalWorkbenchApi.getGoalDetail(goalId);
      if (seq !== detailSeqRef.current) return;
      setDetail(data);
      setDetailStatus("success");
    } catch (error) {
      if (seq !== detailSeqRef.current) return;
      setDetail(null);
      setDetailStatus("error");
      setDetailError(
        formatError(error, "未找到指定练习目标，或该参与者已撤回研究同意、不在当前授权范围内。"),
      );
    }
  }, []);

  useEffect(() => {
    void loadList(page);
  }, [loadList, page]);

  useEffect(() => {
    void loadDetail(selectedId);
  }, [selectedId, loadDetail]);

  const handleRefreshAll = useCallback(() => {
    void loadList(page, selectedId);
    if (selectedId) {
      void loadDetail(selectedId, { preserveCurrent: true });
    }
  }, [loadDetail, loadList, page, selectedId]);

  useEffect(() => {
    const onGlobalRefresh = () => handleRefreshAll();
    window.addEventListener(ADMIN_REFRESH_EVENT, onGlobalRefresh);
    return () => window.removeEventListener(ADMIN_REFRESH_EVENT, onGlobalRefresh);
  }, [handleRefreshAll]);

  function buildLocationWithTarget(nextTargetId: string, overrides?: { anonymousId?: string }) {
    const sp = new URLSearchParams();
    if (nextTargetId) sp.set("id", nextTargetId);
    const nextAnon = overrides?.anonymousId !== undefined ? overrides.anonymousId : routeParams.anonymousId;
    if (nextAnon) {
      sp.set("anonymous_id", nextAnon);
    } else if (routeParams.legacyUserId) {
      sp.set("user_id", routeParams.legacyUserId);
    }
    const query = sp.toString();
    return query ? `/goals?${query}` : "/goals";
  }

  function handleSelectRow(goalId: string) {
    setSelectedId(goalId);
    setToast(null);
    navigate(buildLocationWithTarget(goalId));
  }

  function handleFilterByAnonymousId(anonymousId: string) {
    setPage(1);
    setHighRiskExportPrompt(null);
    setSelectedId("");
    navigate(`/goals?anonymous_id=${encodeURIComponent(anonymousId)}`);
  }

  function handleResetFilters() {
    setStatusFilter("");
    setRiskFilter("");
    setSceneFilter("");
    setKeywordInput("");
    setDebouncedKeyword("");
    setPage(1);
    setHighRiskExportPrompt(null);
    setSelectedId("");
    navigate("/goals");
  }

  const selectRelativeItem = useCallback(
    (delta: number) => {
      if (!items.length) return;
      const idx = items.findIndex((item) => item.id === selectedId);
      const nextIdx = idx < 0 ? 0 : Math.max(0, Math.min(items.length - 1, idx + delta));
      const target = items[nextIdx];
      if (target) {
        setSelectedId(target.id);
        setToast(null);
        navigate(buildLocationWithTarget(target.id));
      }
    },
    [items, navigate, selectedId],
  );

  useWorkbenchShortcuts({
    enabled: true,
    onNext: () => selectRelativeItem(1),
    onPrev: () => selectRelativeItem(-1),
    onFocusSearch: () => {
      searchInputRef.current?.focus();
      searchInputRef.current?.select();
    },
  });

  async function executeExport(query: GoalExportQuery) {
    if (!canExport || exporting) return;
    setExporting(true);
    setToast(null);
    try {
      const { blob, filename } = await goalWorkbenchApi.downloadGoalExport(query);
      const href = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = href;
      link.download = filename;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(href), 1000);
      setExportPanelOpen(false);
      setHighRiskExportPrompt(null);
      setToast({
        tone: "ok",
        text: "已开始下载当前筛选范围内的去标识脱敏 CSV（仅含文本长度，不含目标自由文本原文）。",
      });
    } catch (error) {
      if (
        error instanceof DomainApiError &&
        error.status === 409 &&
        error.code === "high_risk_export_confirmation_required" &&
        !query.confirm_high_risk
      ) {
        setExportPanelOpen(false);
        setHighRiskExportPrompt({
          message:
            error.message ||
            "本次筛选命中的目标包含高风险或需安全复核条目，请确认仅用于已授权研究后再继续导出。",
          frozenQuery: { ...query, confirm_high_risk: true },
        });
      } else {
        setHighRiskExportPrompt(null);
        setToast({ tone: "error", text: formatError(error, "脱敏 CSV 导出失败，请稍后重试。") });
      }
    } finally {
      setExporting(false);
    }
  }

  const currentExportQuery = useMemo<GoalExportQuery>(
    () => ({
      status: statusFilter || undefined,
      scene: sceneFilter || undefined,
      risk_level: riskFilter || undefined,
      anonymous_id: routeParams.anonymousId || undefined,
      user_id: !routeParams.anonymousId && routeParams.legacyUserId ? routeParams.legacyUserId : undefined,
    }),
    [riskFilter, routeParams.anonymousId, routeParams.legacyUserId, sceneFilter, statusFilter],
  );

  const attentionTotal = summary.high_risk_count + summary.medium_risk_count;
  const completionPercent = Math.round((summary.completion_rate || 0) * 100);
  const checkinLinkedPercent =
    counts.total > 0 ? Math.round((summary.with_checkins_count / counts.total) * 100) : 0;

  const statusTabOptions = useMemo<ReadonlyArray<WbSegmentedOption<GoalStatusFilter>>>(
    () => [
      { value: "", label: "全部", count: counts.total },
      { value: "active", label: "进行中", count: counts.active, tone: "warn" },
      { value: "done", label: "已完成", count: counts.completed, tone: "ok" },
      { value: "paused", label: "已暂停", count: counts.paused, tone: "neutral" },
    ],
    [counts],
  );

  const hasActiveFilters = Boolean(
    statusFilter ||
      riskFilter ||
      sceneFilter ||
      keywordInput.trim() ||
      routeParams.anonymousId ||
      routeParams.legacyUserId,
  );

  const activeDetail = detail && detail.goal.id === selectedId ? detail : null;
  const activeGoal = activeDetail?.goal ?? null;

  const exportFilterSummary = useMemo(() => {
    const parts: string[] = [];
    if (statusFilter) parts.push(`状态：${STATUS_LABELS[statusFilter] || statusFilter}`);
    if (riskFilter) parts.push(`风险：${RISK_LABELS[riskFilter] || riskFilter}`);
    if (sceneFilter) parts.push(`场景：${sceneFilter}`);
    if (routeParams.anonymousId) parts.push(`参与者 ${routeParams.anonymousId}`);
    return parts.length ? parts.join(" / ") : "全部已授权练习目标";
  }, [riskFilter, routeParams.anonymousId, sceneFilter, statusFilter]);

  return (
    <section className="dashboardShell recordWorkspacePage" aria-label="练习目标管理">
      <PageHeader className="dashboardHeader">
        <div>
          <h1>练习目标管理</h1>
          <p className="summary">
            按服务端授权范围查看去标识化的练习目标、关联打卡实施进展与安全复核状态。
          </p>
        </div>
        <div className="dashboardActions">
          <a className="secondaryButton" href="/dashboard">
            返回总览
          </a>
          {canExport ? (
            <button
              type="button"
              className="secondaryButton"
              disabled={exporting}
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
            onClick={handleRefreshAll}
          >
            {listStatus === "loading" ? "同步中..." : "刷新目标"}
          </button>
        </div>
      </PageHeader>

      {listError ? (
        <div className="wbToast wbToast--error" role="alert">
          <span>{listError}</span>
        </div>
      ) : null}

      {toast ? (
        <div
          className={`wbToast wbToast--${toast.tone === "error" ? "error" : toast.tone === "ok" ? "success" : "info"}`}
          role="status"
        >
          <span>{toast.text}</span>
        </div>
      ) : null}

      {exportPanelOpen ? (
        <div className="wbReadonlyNotice" role="region" aria-label="脱敏导出确认">
          <div className="wbDetailBlock">
            <strong className="wbDetailBlockTitle">准备导出脱敏练习目标 CSV</strong>
            <p>
              当前筛选范围：{exportFilterSummary}。导出文件采用去标识编号且仅保留目标与动机文本长度，不含原文；若命中高风险或需复核目标，系统将要求二次确认。
            </p>
            <div className="wbPillGroup">
              <button
                type="button"
                className="primaryButton"
                disabled={exporting}
                onClick={() => void executeExport(currentExportQuery)}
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
            <strong>需二次确认：当前导出范围包含高风险或待复核练习目标</strong>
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

      <div className="wbKpiStrip wbKpiStrip--4" role="region" aria-label="练习目标概览指标">
        <WbKpiCard
          label="授权范围目标"
          value={counts.total}
          meta={`活跃参与者 ${summary.active_participants} 人`}
          badge="去标识视图"
          tone="default"
          active={!hasActiveFilters}
          onClick={handleResetFilters}
        />
        <WbKpiCard
          label="已完成目标"
          value={counts.completed}
          meta={`进行中 ${counts.active}，已暂停 ${counts.paused}`}
          badge={`完成率 ${completionPercent}%`}
          tone="teal"
          progressPercent={completionPercent}
          active={statusFilter === "done"}
          onClick={() => {
            setStatusFilter((prev) => (prev === "done" ? "" : "done"));
            setPage(1);
          }}
        />
        <WbKpiCard
          label="安全关注与复核"
          value={attentionTotal}
          meta={`高风险 ${summary.high_risk_count}，待复核 ${summary.open_review_count}`}
          badge={summary.high_risk_count > 0 ? "优先核查" : "常规"}
          tone={summary.high_risk_count > 0 ? "danger" : attentionTotal > 0 ? "warn" : "teal"}
          active={riskFilter === "high"}
          onClick={() => {
            setRiskFilter((prev) => (prev === "high" ? "" : "high"));
            setPage(1);
          }}
        />
        <WbKpiCard
          label="已有打卡推进"
          value={summary.with_checkins_count}
          meta={`覆盖 ${checkinLinkedPercent}% 的已授权目标`}
          badge={`${checkinLinkedPercent}%`}
          tone="default"
          progressPercent={checkinLinkedPercent}
        />
      </div>

      <div className="wbToolbar" role="region" aria-label="练习目标筛选工具栏">
        <WbSegmentedTabs
          ariaLabel="按目标状态筛选"
          layoutId="goals-status-tabs"
          compact
          options={statusTabOptions}
          value={statusFilter}
          onChange={(next) => {
            setStatusFilter(next);
            setPage(1);
          }}
        />

        <select
          className="wbSelect"
          aria-label="按安全风险分级筛选"
          value={riskFilter}
          onChange={(event) => {
            setRiskFilter(event.target.value as RiskLevel | "");
            setPage(1);
          }}
        >
          <option value="">全部风险分级</option>
          <option value="high">高风险</option>
          <option value="medium">需关注</option>
          <option value="low">常规</option>
        </select>

        <select
          className="wbSelect"
          aria-label="按场景筛选"
          value={sceneFilter}
          onChange={(event) => {
            setSceneFilter(event.target.value);
            setPage(1);
          }}
        >
          <option value="">全部场景</option>
          {availableScenes.map((scene) => (
            <option key={scene} value={scene}>
              {scene}
            </option>
          ))}
        </select>

        <div className="wbSearchBox wbRecordSearch">
          <input
            ref={searchInputRef}
            aria-label="服务端搜索练习目标"
            placeholder="搜索目标内容、动机、场景或匿名编号 anon_（快捷键 /）"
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

        {routeParams.anonymousId ? (
          <span className="wbPill wbPill--teal wbMono">参与者 {routeParams.anonymousId}</span>
        ) : routeParams.legacyUserId ? (
          <span className="wbPill wbPill--teal">已按关联参与者筛选</span>
        ) : null}

        {hasActiveFilters ? (
          <button type="button" className="wbGhostBtn" onClick={handleResetFilters}>
            重置筛选
          </button>
        ) : null}
      </div>

      <div className="wbSplitLayout wbRecordSplit">
        <section className="wbPane" aria-label="练习目标队列">
          <div className="wbPaneHeader">
            <h2>目标队列</h2>
            <span className="countBadge wbTabular">
              本页 {items.length} / 命中 {totalMatched} 条
            </span>
          </div>

          {items.length === 0 ? (
            <div className="emptyState">
              {listStatus === "loading"
                ? "正在从服务端读取去标识练习目标..."
                : "当前筛选条件下没有可访问的练习目标。"}
            </div>
          ) : (
            <>
              <div className="wbListScroll" role="list" aria-label="练习目标列表">
                {items.map((goal) => {
                  const isActive = selectedId === goal.id;
                  return (
                    <button
                      key={goal.id}
                      type="button"
                      role="listitem"
                      aria-pressed={isActive}
                      className={`workItemRow wbQueueRow${isActive ? " isActive" : ""}`}
                      onClick={() => handleSelectRow(goal.id)}
                    >
                      <div className="wbListRowTop">
                        <span className="wbMono">{goal.anonymous_id}</span>
                        <span className="wbPillGroup">
                          <span className={statusPillClass(goal.status)}>
                            {STATUS_LABELS[goal.status] || goal.status}
                          </span>
                          {goal.risk_level !== "low" || goal.open_review ? (
                            <span className={riskPillClass(goal.risk_level)}>
                              <span className={riskDotClass(goal.risk_level)} aria-hidden="true" />
                              {RISK_LABELS[goal.risk_level] || "需关注"}
                            </span>
                          ) : null}
                        </span>
                      </div>
                      <strong className="wbListRowTitle">{goal.scene || "未标场景"}</strong>
                      <span className="wbListRowExcerpt">
                        {goal.smart_goal_excerpt || "暂无目标内容"}
                      </span>
                      <div className="wbListRowTop">
                        <span className="wbListRowMeta wbTabular">
                          {formatCompactTime(goal.created_at)}
                        </span>
                        <span className="wbPillGroup">
                          <span className="wbPill wbPill--neutral wbTabular">
                            打卡 {goal.checkin_completed}/{goal.checkin_total}
                          </span>
                          <span className="wbPill wbPill--neutral wbTabular">
                            关联日记 {goal.diary_count}
                          </span>
                          {goal.identifiers_masked > 0 ? (
                            <span className="wbPill wbPill--teal">
                              已脱敏 {goal.identifiers_masked} 处
                            </span>
                          ) : null}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>

              <WbPaginationBar
                page={page}
                pageSize={PAGE_SIZE}
                total={totalMatched}
                hasMore={hasMore}
                busy={listStatus === "loading"}
                onPageChange={(nextPage) => setPage(nextPage)}
              />
            </>
          )}
        </section>

        <section className="wbPane" aria-label="练习目标详情与实施进展">
          <div className="wbPaneHeader">
            <h2>目标详情</h2>
            {activeGoal ? (
              <span className={statusPillClass(activeGoal.status)}>
                {STATUS_LABELS[activeGoal.status] || activeGoal.status}
              </span>
            ) : null}
          </div>

          {detailStatus === "loading" ? (
            <div className="emptyState" role="status">
              正在读取去标识练习目标详情与实施进展...
            </div>
          ) : detailStatus === "error" ? (
            <div className="wbDetailBlock">
              <div className="wbToast wbToast--error" role="alert">
                <span>{detailError}</span>
              </div>
              <div className="wbPillGroup">
                <button type="button" className="wbGhostBtn" onClick={handleResetFilters}>
                  返回全部练习目标
                </button>
                {selectedId ? (
                  <button
                    type="button"
                    className="wbTonalBtn"
                    onClick={() => void loadDetail(selectedId)}
                  >
                    重试读取
                  </button>
                ) : null}
              </div>
            </div>
          ) : activeDetail && activeGoal ? (
            <div className="wbDetailBlock">
              {activeDetail.risk_summary.risk_level === "high" ||
              activeDetail.risk_summary.open_review ||
              activeDetail.risk_summary.requires_review ? (
                <div
                  className={
                    activeDetail.risk_summary.risk_level === "high"
                      ? "wbToast wbToast--error"
                      : "wbReadonlyNotice"
                  }
                  role={activeDetail.risk_summary.risk_level === "high" ? "alert" : "status"}
                >
                  <div className="wbDetailBlock">
                    <div className="wbListRowTop">
                      <strong>
                        安全分流状态：{RISK_LABELS[activeDetail.risk_summary.risk_level] || "需关注"}
                        {activeDetail.risk_summary.safety_route
                          ? ` / ${SAFETY_ROUTE_LABELS[activeDetail.risk_summary.safety_route] || activeDetail.risk_summary.safety_route}`
                          : ""}
                      </strong>
                      {activeDetail.risk_summary.review_status ? (
                        <span className={riskPillClass(activeDetail.risk_summary.risk_level)}>
                          {REVIEW_STATUS_LABELS[activeDetail.risk_summary.review_status] ||
                            activeDetail.risk_summary.review_status}
                        </span>
                      ) : null}
                    </div>
                    {activeDetail.risk_summary.matched_categories.length > 0 ? (
                      <div className="wbPillGroup">
                        {activeDetail.risk_summary.matched_categories.map((cat) => (
                          <span key={cat} className="wbPill wbPill--danger">
                            {mapCategoryLabel(cat)}
                          </span>
                        ))}
                      </div>
                    ) : null}
                    {activeDetail.risk_summary.due_at ? (
                      <span className="wbListRowMeta wbTabular">
                        人工复核响应时限：{formatFullTime(activeDetail.risk_summary.due_at)}
                      </span>
                    ) : null}
                    <div className="wbPillGroup">
                      {activeDetail.risk_summary.can_open_review &&
                      activeDetail.risk_summary.review_id ? (
                        <a
                          className="wbTonalBtn"
                          href={`/reviews?tab=risk&id=${encodeURIComponent(activeDetail.risk_summary.review_id)}`}
                        >
                          前往安全复核处理
                        </a>
                      ) : (
                        <span className="wbMutedNote">
                          已同步至督导/管理员安全复核队列处置，当前角色仅在页内查看风险状态。
                        </span>
                      )}
                    </div>
                  </div>
                </div>
              ) : null}

              <div className="wbSourceExcerpt">
                <div className="wbPillGroup">
                  <span className="wbPill wbPill--neutral wbMono">{activeGoal.anonymous_id}</span>
                  <span className="wbPill wbPill--neutral">{activeGoal.scene || "未标场景"}</span>
                  <span className={riskPillClass(activeDetail.risk_summary.risk_level)}>
                    风险分级：{RISK_LABELS[activeDetail.risk_summary.risk_level] || "常规"}
                  </span>
                  {activeGoal.identifiers_masked > 0 ? (
                    <span className="wbPill wbPill--teal">
                      已自动遮盖 {activeGoal.identifiers_masked} 处隐私标识
                    </span>
                  ) : null}
                </div>
                <h3>{activeGoal.smart_goal}</h3>
                {activeGoal.motivation ? <p>{activeGoal.motivation}</p> : null}
              </div>

              <div className="wbPillGroup">
                <button
                  type="button"
                  className="wbTonalBtn wbMono"
                  onClick={() => handleFilterByAnonymousId(activeGoal.anonymous_id)}
                >
                  只看 {activeGoal.anonymous_id} 的目标
                </button>
                <a
                  className="wbTonalBtn"
                  href={`/checkins?goal_id=${encodeURIComponent(activeGoal.id)}`}
                >
                  查看关联打卡（{activeDetail.checkin_progress.total} 次）
                </a>
                <a
                  className="wbTonalBtn"
                  href={`/diaries?anonymous_id=${encodeURIComponent(activeGoal.anonymous_id)}`}
                >
                  查看参与者情绪记录（关联 {activeDetail.recent_diaries_count} 条）
                </a>
              </div>

              <DetailSection title="打卡实施进展">
                <div className="detailRow">
                  <span className="detailLabel">累计关联打卡</span>
                  <span className="detailValue wbTabular">
                    共 {activeDetail.checkin_progress.total} 次，已完成{" "}
                    {activeDetail.checkin_progress.completed} 次，未完成{" "}
                    {activeDetail.checkin_progress.skipped} 次（完成率{" "}
                    {Math.round((activeDetail.checkin_progress.completion_rate || 0) * 100)}%）
                  </span>
                </div>
                <div className="detailRow">
                  <span className="detailLabel">练后情绪变化</span>
                  <span className="detailValue wbTabular">
                    平均变化{" "}
                    {typeof activeDetail.checkin_progress.avg_delta === "number"
                      ? `${activeDetail.checkin_progress.avg_delta > 0 ? "+" : ""}${activeDetail.checkin_progress.avg_delta.toFixed(1)}`
                      : "—"}
                    {"，"}练后升温 {activeDetail.checkin_progress.worsened_count} 次
                  </span>
                </div>

                {activeDetail.recent_checkins.length > 0 ? (
                  <div className="wbDetailBlock">
                    <h4 className="wbDetailBlockTitle">近期关联练习摘要</h4>
                    {activeDetail.recent_checkins.map((item) => (
                      <div className="wbSoftBand" key={item.id}>
                        <div className="wbListRowTop">
                          <span className="wbPillGroup">
                            <span
                              className={`wbPill wbPill--${item.completed ? "teal" : "neutral"}`}
                            >
                              {item.completed ? "已完成" : "未完成"}
                            </span>
                            <span className={deltaPillClass(item.intensity_delta)}>
                              {deltaLabel(item.intensity_delta)}
                            </span>
                            {typeof item.emotion_before === "number" ||
                            typeof item.emotion_after === "number" ? (
                              <span className="wbListRowMeta wbTabular">
                                练前 {item.emotion_before ?? "—"} → 练后 {item.emotion_after ?? "—"}
                              </span>
                            ) : null}
                          </span>
                          <span className="wbListRowMeta wbTabular">
                            {formatCompactTime(item.created_at)}
                          </span>
                        </div>
                        {item.reflection_excerpt ? <p>{item.reflection_excerpt}</p> : null}
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="wbMutedNote">该目标尚无关联的练习打卡记录。</p>
                )}
              </DetailSection>

              <DetailSection title="目标时间与归档信息">
                {activeGoal.start_date ? (
                  <div className="detailRow">
                    <span className="detailLabel">计划开始日期</span>
                    <span className="detailValue wbTabular">{activeGoal.start_date}</span>
                  </div>
                ) : null}
                <div className="detailRow">
                  <span className="detailLabel">创建时间</span>
                  <span className="detailValue wbTabular">
                    {formatFullTime(activeGoal.created_at)}
                  </span>
                </div>
                <div className="detailRow">
                  <span className="detailLabel">最近更新</span>
                  <span className="detailValue wbTabular">
                    {formatFullTime(activeGoal.updated_at)}
                  </span>
                </div>
              </DetailSection>
            </div>
          ) : (
            <div className="emptyState">从左侧队列选择一条练习目标，查看去标识详情与打卡进展。</div>
          )}
        </section>
      </div>
    </section>
  );
}
