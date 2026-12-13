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
import {
  checkinWorkbenchApi,
  type CheckinExportQuery,
} from "../services/domains/checkinWorkbenchApi";
import { DomainApiError } from "../services/domains/httpClient";
import { useRecordLocation } from "../services/domains/participantRecords";
import type {
  CheckinCardOption,
  CheckinWorkbenchCounts,
  CheckinWorkbenchDetailResponse,
  CheckinWorkbenchItem,
  CheckinWorkbenchSummary,
  RiskLevel,
} from "../../../../shared/types/api";

type LoadStatus = "idle" | "loading" | "success" | "error";
type CompletedFilter = "" | "1" | "0";

interface ToastState {
  tone: "ok" | "info" | "error";
  text: string;
}

const PAGE_SIZE = 20;
const MAX_SEARCH_LEN = 60;
const ADMIN_REFRESH_EVENT = "safehome:admin-refresh";

const RISK_LABELS: Record<string, string> = {
  high: "高风险",
  medium: "需关注",
  low: "常规",
};

const GOAL_STATUS_LABELS: Record<string, string> = {
  active: "进行中",
  done: "已完成",
  completed: "已完成",
  paused: "已暂停",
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

const CARD_SAFETY_LABELS: Record<string, string> = {
  standard: "常规安全",
  low_risk: "低风险练习",
  guided: "需引导使用",
  caution: "谨慎使用",
};

const HELPFULNESS_LABELS: Record<string, string> = {
  very_helpful: "非常有帮助",
  helpful: "有帮助",
  somewhat_helpful: "有一点帮助",
  neutral: "一般",
  not_helpful: "帮助不大",
  uncomfortable: "感到不适",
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

function isCompletedFlag(value: number | boolean | undefined): boolean {
  return value === true || value === 1;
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

function mapCategoryLabel(raw: string): string {
  const key = raw.trim();
  if (!key) return "常规安全复核";
  if (CATEGORY_LABELS[key]) return CATEGORY_LABELS[key];
  if (/^[a-z0-9_:-]+$/i.test(key)) return "安全风险触发项";
  return key;
}

function mapHelpfulness(raw?: string | null): string {
  if (!raw) return "";
  const key = raw.trim();
  return HELPFULNESS_LABELS[key] || key;
}

function parseCheckinTargetFromLocation(url: URL): {
  targetId: string;
  goalId: string;
  diaryId: string;
  anonymousId: string;
  legacyUserId: string;
} {
  const pathMatch = url.pathname.match(/^\/checkins\/([^/]+)$/);
  const pathId = pathMatch?.[1] ? decodeURIComponent(pathMatch[1]) : "";
  const queryId = (url.searchParams.get("id") || url.searchParams.get("checkin_id") || "").trim();
  return {
    targetId: pathId || queryId,
    goalId: (url.searchParams.get("goal_id") || "").trim(),
    diaryId: (url.searchParams.get("diary_id") || "").trim(),
    anonymousId: (url.searchParams.get("anonymous_id") || "").trim(),
    legacyUserId: (url.searchParams.get("user_id") || "").trim(),
  };
}

export function CheckinsManagement() {
  const { url, navigate } = useRecordLocation();
  const routeParams = useMemo(() => parseCheckinTargetFromLocation(url), [url]);

  const [listStatus, setListStatus] = useState<LoadStatus>("loading");
  const [listError, setListError] = useState("");
  const [items, setItems] = useState<CheckinWorkbenchItem[]>([]);
  const [totalMatched, setTotalMatched] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [page, setPage] = useState(1);
  const [availableCards, setAvailableCards] = useState<CheckinCardOption[]>([]);
  const [counts, setCounts] = useState<CheckinWorkbenchCounts>({
    total: 0,
    completed: 0,
    skipped: 0,
    avg_delta: null,
    worsened_count: 0,
    completion_rate: 0,
  });
  const [summary, setSummary] = useState<CheckinWorkbenchSummary>({
    active_participants: 0,
    high_risk_count: 0,
    medium_risk_count: 0,
    open_review_count: 0,
    with_diary_count: 0,
    cooling_count: 0,
    worsened_count: 0,
    completion_rate: 0,
    avg_delta: null,
  });

  const [completedFilter, setCompletedFilter] = useState<CompletedFilter>("");
  const [worsenedOnly, setWorsenedOnly] = useState(false);
  const [riskFilter, setRiskFilter] = useState<RiskLevel | "">("");
  const [cardFilter, setCardFilter] = useState("");
  const [keywordInput, setKeywordInput] = useState("");
  const [debouncedKeyword, setDebouncedKeyword] = useState("");

  const [selectedId, setSelectedId] = useState(routeParams.targetId);
  const [detailStatus, setDetailStatus] = useState<LoadStatus>(
    routeParams.targetId ? "loading" : "idle",
  );
  const [detailError, setDetailError] = useState("");
  const [detail, setDetail] = useState<CheckinWorkbenchDetailResponse | null>(null);

  const [canExport, setCanExport] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exportPanelOpen, setExportPanelOpen] = useState(false);
  const [highRiskExportPrompt, setHighRiskExportPrompt] = useState<{
    message: string;
    frozenQuery: CheckinExportQuery;
  } | null>(null);
  const [toast, setToast] = useState<ToastState | null>(null);

  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const listReqIdRef = useRef(0);
  const detailReqIdRef = useRef(0);
  const pinnedTargetRef = useRef(routeParams.targetId);
  const selectedIdRef = useRef(selectedId);

  useEffect(() => {
    selectedIdRef.current = selectedId;
  }, [selectedId]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedKeyword(keywordInput.trim().slice(0, MAX_SEARCH_LEN));
    }, 260);
    return () => window.clearTimeout(timer);
  }, [keywordInput]);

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
    pinnedTargetRef.current = routeParams.targetId;
    setPage(1);
    setHighRiskExportPrompt(null);
    setExportPanelOpen(false);
    if (routeParams.targetId) {
      setSelectedId(routeParams.targetId);
    } else if (
      routeParams.goalId ||
      routeParams.diaryId ||
      routeParams.anonymousId ||
      routeParams.legacyUserId
    ) {
      setSelectedId("");
    }
  }, [
    routeParams.anonymousId,
    routeParams.diaryId,
    routeParams.goalId,
    routeParams.legacyUserId,
    routeParams.targetId,
  ]);

  const loadDetail = useCallback(
    async (checkinId: string, options?: { preserveCurrent?: boolean }) => {
      const reqId = ++detailReqIdRef.current;
      if (!checkinId) {
        setDetail(null);
        setDetailStatus("idle");
        setDetailError("");
        return;
      }
      if (!options?.preserveCurrent) {
        setDetailStatus("loading");
      }
      setDetailError("");
      try {
        const res = await checkinWorkbenchApi.getCheckinDetail(checkinId);
        if (reqId !== detailReqIdRef.current) return;
        setDetail(res);
        setDetailStatus("success");
      } catch (error) {
        if (reqId !== detailReqIdRef.current) return;
        setDetail(null);
        setDetailStatus("error");
        setDetailError(
          formatError(error, "未能读取该练习记录详情，可能不在授权范围或参与者已撤回研究同意。"),
        );
      }
    },
    [],
  );

  const loadList = useCallback(async () => {
    const reqId = ++listReqIdRef.current;
    setListStatus("loading");
    setListError("");
    try {
      const offset = (page - 1) * PAGE_SIZE;
      const res = await checkinWorkbenchApi.listCheckins({
        limit: PAGE_SIZE,
        offset,
        completed: completedFilter || undefined,
        worsened: worsenedOnly || undefined,
        card_id: cardFilter || undefined,
        risk_level: riskFilter || undefined,
        goal_id: routeParams.goalId || undefined,
        diary_id: routeParams.diaryId || undefined,
        anonymous_id: routeParams.anonymousId || undefined,
        user_id:
          !routeParams.anonymousId && routeParams.legacyUserId
            ? routeParams.legacyUserId
            : undefined,
        q: debouncedKeyword || undefined,
      });
      if (reqId !== listReqIdRef.current) return;
      const nextItems = Array.isArray(res.items) ? res.items : [];
      setItems(nextItems);
      setTotalMatched(Number(res.total || 0));
      setHasMore(Boolean(res.has_more));
      if (res.counts) setCounts(res.counts);
      if (res.workbench_summary) setSummary(res.workbench_summary);
      setAvailableCards(Array.isArray(res.available_cards) ? res.available_cards : []);
      setListStatus("success");

      const pinned = pinnedTargetRef.current;
      const current = selectedIdRef.current;
      if (pinned) {
        setSelectedId(pinned);
      } else if (current && nextItems.some((item) => item.id === current)) {
        // Preserve active selection on current page
      } else {
        setSelectedId(nextItems[0]?.id || "");
      }
    } catch (error) {
      if (reqId !== listReqIdRef.current) return;
      setListStatus("error");
      setListError(formatError(error, "练习记录列表加载失败，请稍后重试。"));
    }
  }, [
    cardFilter,
    completedFilter,
    debouncedKeyword,
    page,
    riskFilter,
    routeParams.anonymousId,
    routeParams.diaryId,
    routeParams.goalId,
    routeParams.legacyUserId,
    worsenedOnly,
  ]);

  useEffect(() => {
    void loadList();
  }, [loadList]);

  useEffect(() => {
    if (!selectedId) {
      setDetail(null);
      setDetailStatus("idle");
      setDetailError("");
      return;
    }
    void loadDetail(selectedId);
  }, [loadDetail, selectedId]);

  const handleRefreshAll = useCallback(() => {
    setToast(null);
    void loadList();
    if (selectedIdRef.current) {
      void loadDetail(selectedIdRef.current, { preserveCurrent: true });
    }
  }, [loadDetail, loadList]);

  useEffect(() => {
    const onGlobalRefresh = () => handleRefreshAll();
    window.addEventListener(ADMIN_REFRESH_EVENT, onGlobalRefresh);
    return () => window.removeEventListener(ADMIN_REFRESH_EVENT, onGlobalRefresh);
  }, [handleRefreshAll]);

  const handleSelectRow = useCallback(
    (checkinId: string) => {
      if (pinnedTargetRef.current && pinnedTargetRef.current !== checkinId) {
        pinnedTargetRef.current = "";
        const nextUrl = new URL(window.location.href);
        nextUrl.searchParams.delete("id");
        nextUrl.searchParams.delete("checkin_id");
        if (nextUrl.pathname !== "/checkins") {
          nextUrl.pathname = "/checkins";
        }
        navigate(`${nextUrl.pathname}${nextUrl.search}`);
      }
      setSelectedId(checkinId);
    },
    [navigate],
  );

  const handleStepRow = useCallback(
    (deltaStep: -1 | 1) => {
      if (!items.length) return;
      const idx = items.findIndex((item) => item.id === selectedIdRef.current);
      const nextIdx =
        idx < 0 ? 0 : Math.max(0, Math.min(items.length - 1, idx + deltaStep));
      const target = items[nextIdx];
      if (target) handleSelectRow(target.id);
    },
    [handleSelectRow, items],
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
    pinnedTargetRef.current = "";
    setCompletedFilter("");
    setWorsenedOnly(false);
    setRiskFilter("");
    setCardFilter("");
    setKeywordInput("");
    setDebouncedKeyword("");
    setPage(1);
    setHighRiskExportPrompt(null);
    setExportPanelOpen(false);
    setToast(null);
    navigate("/checkins");
  }, [navigate]);

  const handleFilterByAnonymousId = useCallback(
    (anonymousId: string) => {
      if (!anonymousId) return;
      pinnedTargetRef.current = "";
      setPage(1);
      setHighRiskExportPrompt(null);
      setExportPanelOpen(false);
      navigate(`/checkins?anonymous_id=${encodeURIComponent(anonymousId)}`);
    },
    [navigate],
  );

  async function executeExport(query: CheckinExportQuery) {
    setExporting(true);
    setToast(null);
    try {
      const { blob, filename } = await checkinWorkbenchApi.downloadCheckinExport(query);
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
        tone: "ok",
        text: "已开始下载当前筛选范围内的去标识脱敏 CSV（仅含复盘字数长度，不含自由文本原文）。",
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
            "本次筛选命中的练习记录包含高风险或需安全复核条目，请确认仅用于已授权研究后再继续导出。",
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

  const currentExportQuery = useMemo<CheckinExportQuery>(
    () => ({
      completed: completedFilter || undefined,
      worsened: worsenedOnly || undefined,
      card_id: cardFilter || undefined,
      risk_level: riskFilter || undefined,
      goal_id: routeParams.goalId || undefined,
      diary_id: routeParams.diaryId || undefined,
      anonymous_id: routeParams.anonymousId || undefined,
      user_id:
        !routeParams.anonymousId && routeParams.legacyUserId
          ? routeParams.legacyUserId
          : undefined,
    }),
    [
      cardFilter,
      completedFilter,
      riskFilter,
      routeParams.anonymousId,
      routeParams.diaryId,
      routeParams.goalId,
      routeParams.legacyUserId,
      worsenedOnly,
    ],
  );

  const attentionTotal = summary.high_risk_count + summary.medium_risk_count;
  const completionPercent = Math.round((counts.completion_rate || 0) * 100);
  const avgDeltaDisplay =
    typeof counts.avg_delta === "number" && !Number.isNaN(counts.avg_delta)
      ? `${counts.avg_delta > 0 ? "+" : ""}${counts.avg_delta.toFixed(1)}`
      : "—";

  const completedTabOptions = useMemo<ReadonlyArray<WbSegmentedOption<CompletedFilter>>>(
    () => [
      { value: "", label: "全部", count: counts.total },
      { value: "1", label: "已完成", count: counts.completed, tone: "ok" },
      { value: "0", label: "未完成", count: counts.skipped, tone: "neutral" },
    ],
    [counts],
  );

  const hasActiveFilters = Boolean(
    completedFilter ||
      worsenedOnly ||
      riskFilter ||
      cardFilter ||
      keywordInput.trim() ||
      routeParams.goalId ||
      routeParams.diaryId ||
      routeParams.anonymousId ||
      routeParams.legacyUserId,
  );

  const activeDetail = detail && detail.checkin.id === selectedId ? detail : null;
  const activeCheckin = activeDetail?.checkin ?? null;

  const exportFilterSummary = useMemo(() => {
    const parts: string[] = [];
    if (completedFilter === "1") parts.push("完成状态：已完成");
    if (completedFilter === "0") parts.push("完成状态：未完成");
    if (worsenedOnly) parts.push("仅看练后升温");
    if (riskFilter) parts.push(`风险：${RISK_LABELS[riskFilter] || riskFilter}`);
    if (cardFilter) {
      const matched = availableCards.find((item) => item.card_id === cardFilter);
      parts.push(`训练卡：${matched?.card_title || cardFilter}`);
    }
    if (routeParams.goalId) parts.push("按关联目标筛选");
    if (routeParams.diaryId) parts.push("按关联日记筛选");
    if (routeParams.anonymousId) parts.push(`参与者 ${routeParams.anonymousId}`);
    return parts.length ? parts.join(" / ") : "全部已授权练习记录";
  }, [
    availableCards,
    cardFilter,
    completedFilter,
    riskFilter,
    routeParams.anonymousId,
    routeParams.diaryId,
    routeParams.goalId,
    worsenedOnly,
  ]);

  return (
    <section className="dashboardShell recordWorkspacePage" aria-label="练习尝试记录">
      <PageHeader className="dashboardHeader">
        <div>
          <h1>练习尝试记录</h1>
          <p className="summary">
            按服务端授权范围查看去标识化的练习打卡、练后情绪变化与安全复核状态。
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
            {listStatus === "loading" ? "同步中..." : "刷新记录"}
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
            <strong className="wbDetailBlockTitle">准备导出脱敏练习记录 CSV</strong>
            <p>
              当前筛选范围：{exportFilterSummary}。导出文件采用去标识编号且仅保留复盘字数长度，不含复盘或跳过原因原文；若命中高风险或需复核练习，系统将要求二次确认。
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
            <strong>需二次确认：当前导出范围包含高风险或待复核练习记录</strong>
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

      <div className="wbKpiStrip wbKpiStrip--4" role="region" aria-label="练习记录概览指标">
        <WbKpiCard
          label="授权范围打卡"
          value={counts.total}
          meta={`活跃参与者 ${summary.active_participants} 人`}
          badge="去标识视图"
          tone="default"
          active={!hasActiveFilters}
          onClick={handleResetFilters}
        />
        <WbKpiCard
          label="练习完成率"
          value={`${completionPercent}%`}
          meta={`已完成 ${counts.completed}，未完成 ${counts.skipped}`}
          badge={`关联日记 ${summary.with_diary_count}`}
          tone="teal"
          progressPercent={completionPercent}
          active={completedFilter === "1"}
          onClick={() => {
            setCompletedFilter((prev) => (prev === "1" ? "" : "1"));
            setPage(1);
          }}
        />
        <WbKpiCard
          label="练后情绪变化"
          value={avgDeltaDisplay}
          meta={`降温 ${summary.cooling_count}，升温 ${summary.worsened_count}`}
          badge={summary.worsened_count > 0 ? "升温关注" : "总体平稳"}
          tone={summary.worsened_count > 0 ? "warn" : "teal"}
          active={worsenedOnly}
          onClick={() => {
            setWorsenedOnly((prev) => !prev);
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
      </div>

      <div className="wbToolbar" role="region" aria-label="练习记录筛选工具栏">
        <WbSegmentedTabs
          ariaLabel="按完成状态筛选"
          layoutId="checkins-completed-tabs"
          compact
          options={completedTabOptions}
          value={completedFilter}
          onChange={(next) => {
            setCompletedFilter(next);
            setPage(1);
          }}
        />

        <button
          type="button"
          className="wbToggleChip"
          aria-pressed={worsenedOnly}
          onClick={() => {
            setWorsenedOnly((prev) => !prev);
            setPage(1);
          }}
        >
          仅看练后升温
        </button>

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
          aria-label="按训练卡筛选"
          value={cardFilter}
          onChange={(event) => {
            setCardFilter(event.target.value);
            setPage(1);
          }}
        >
          <option value="">全部训练卡</option>
          {availableCards.map((card) => (
            <option key={card.card_id} value={card.card_id}>
              {card.card_title}（{card.count}）
            </option>
          ))}
        </select>

        <div className="wbSearchBox wbRecordSearch">
          <input
            ref={searchInputRef}
            aria-label="服务端搜索练习记录"
            placeholder="搜索训练卡、复盘、未完成原因或匿名编号 anon_（快捷键 /）"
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

        {routeParams.goalId ? (
          <a
            className="wbPill wbPill--neutral"
            href={`/goals?id=${encodeURIComponent(routeParams.goalId)}`}
          >
            已按关联目标筛选
          </a>
        ) : null}

        {routeParams.diaryId ? (
          <a
            className="wbPill wbPill--neutral"
            href={`/diaries?id=${encodeURIComponent(routeParams.diaryId)}`}
          >
            已按关联情绪记录筛选
          </a>
        ) : null}

        {hasActiveFilters ? (
          <button type="button" className="wbGhostBtn" onClick={handleResetFilters}>
            重置筛选
          </button>
        ) : null}
      </div>

      <div className="wbSplitLayout wbRecordSplit">
        <section className="wbPane" aria-label="练习尝试队列">
          <div className="wbPaneHeader">
            <h2>尝试队列</h2>
            <span className="countBadge wbTabular">
              本页 {items.length} / 命中 {totalMatched} 条
            </span>
          </div>

          {items.length === 0 ? (
            <div className="emptyState">
              {listStatus === "loading"
                ? "正在从服务端读取去标识练习记录..."
                : "当前筛选条件下没有可访问的练习记录。"}
            </div>
          ) : (
            <>
              <div className="wbListScroll" role="list" aria-label="练习尝试列表">
                {items.map((item) => {
                  const isActive = selectedId === item.id;
                  const completed = isCompletedFlag(item.completed);
                  const excerpt = completed
                    ? item.reflection_excerpt || "已完成练习（未填写复盘心得）"
                    : item.skip_reason_excerpt || item.reflection_excerpt || "未完成本次练习";
                  return (
                    <button
                      key={item.id}
                      type="button"
                      role="listitem"
                      aria-pressed={isActive}
                      className={`workItemRow wbQueueRow${isActive ? " isActive" : ""}`}
                      onClick={() => handleSelectRow(item.id)}
                    >
                      <div className="wbListRowTop">
                        <span className="wbMono">{item.anonymous_id}</span>
                        <span className="wbPillGroup">
                          <span className={`wbPill wbPill--${completed ? "teal" : "neutral"}`}>
                            {completed ? "已完成" : "未完成"}
                          </span>
                          <span className={deltaPillClass(item.intensity_delta)}>
                            {deltaLabel(item.intensity_delta)}
                          </span>
                          {item.risk_level !== "low" || item.open_review ? (
                            <span className={riskPillClass(item.risk_level)}>
                              <span className={riskDotClass(item.risk_level)} aria-hidden="true" />
                              {RISK_LABELS[item.risk_level] || "需关注"}
                            </span>
                          ) : null}
                        </span>
                      </div>
                      <strong className="wbListRowTitle">{item.card_title || item.card_id}</strong>
                      <span className="wbListRowExcerpt">{excerpt}</span>
                      <div className="wbListRowTop">
                        <span className="wbListRowMeta wbTabular">
                          {formatCompactTime(item.created_at)}
                        </span>
                        <span className="wbPillGroup">
                          {typeof item.emotion_before === "number" ||
                          typeof item.emotion_after === "number" ? (
                            <span className="wbPill wbPill--neutral wbTabular">
                              {item.emotion_before ?? "—"} → {item.emotion_after ?? "—"}
                            </span>
                          ) : null}
                          {item.goal_id ? (
                            <span className="wbPill wbPill--neutral">关联目标</span>
                          ) : null}
                          {item.identifiers_masked > 0 ? (
                            <span className="wbPill wbPill--teal">
                              已脱敏 {item.identifiers_masked} 处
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

        <section className="wbPane" aria-label="练习尝试详情与安全分流">
          <div className="wbPaneHeader">
            <h2>尝试详情</h2>
            {activeCheckin ? (
              <span
                className={`wbPill wbPill--${isCompletedFlag(activeCheckin.completed) ? "teal" : "neutral"}`}
              >
                {isCompletedFlag(activeCheckin.completed) ? "已完成" : "未完成"}
              </span>
            ) : null}
          </div>

          {detailStatus === "loading" ? (
            <div className="emptyState" role="status">
              正在读取去标识练习详情与关联上下文...
            </div>
          ) : detailStatus === "error" ? (
            <div className="wbDetailBlock">
              <div className="wbToast wbToast--error" role="alert">
                <span>{detailError}</span>
              </div>
              <div className="wbPillGroup">
                <button type="button" className="wbGhostBtn" onClick={handleResetFilters}>
                  返回全部练习记录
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
          ) : activeDetail && activeCheckin ? (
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
                  <span className="wbPill wbPill--neutral wbMono">{activeCheckin.anonymous_id}</span>
                  <span className={riskPillClass(activeDetail.risk_summary.risk_level)}>
                    风险分级：{RISK_LABELS[activeDetail.risk_summary.risk_level] || "常规"}
                  </span>
                  {typeof activeCheckin.card_duration_minutes === "number" ? (
                    <span className="wbPill wbPill--neutral wbTabular">
                      约 {activeCheckin.card_duration_minutes} 分钟
                    </span>
                  ) : null}
                  {activeCheckin.identifiers_masked > 0 ? (
                    <span className="wbPill wbPill--teal">
                      已自动遮盖 {activeCheckin.identifiers_masked} 处隐私标识
                    </span>
                  ) : null}
                </div>
                <h3>{activeCheckin.card_title || activeCheckin.card_id}</h3>
                <div className="wbPillGroup">
                  <strong className="wbEmotionDelta wbTabular">
                    练前 {activeCheckin.emotion_before ?? "—"} → 练后{" "}
                    {activeCheckin.emotion_after ?? "—"}
                  </strong>
                  <span className={deltaPillClass(activeCheckin.intensity_delta)}>
                    {deltaLabel(activeCheckin.intensity_delta)}
                  </span>
                </div>
              </div>

              <div className="wbPillGroup">
                <button
                  type="button"
                  className="wbTonalBtn wbMono"
                  onClick={() => handleFilterByAnonymousId(activeCheckin.anonymous_id)}
                >
                  只看 {activeCheckin.anonymous_id} 的练习
                </button>
                {activeCheckin.diary_id ? (
                  <a
                    className="wbTonalBtn"
                    href={`/diaries?id=${encodeURIComponent(activeCheckin.diary_id)}`}
                  >
                    查看关联情绪记录
                  </a>
                ) : null}
                {activeCheckin.goal_id ? (
                  <a
                    className="wbTonalBtn"
                    href={`/goals?id=${encodeURIComponent(activeCheckin.goal_id)}`}
                  >
                    查看关联练习目标
                  </a>
                ) : null}
                <a
                  className="wbTonalBtn"
                  href={`/diaries?anonymous_id=${encodeURIComponent(activeCheckin.anonymous_id)}`}
                >
                  查看参与者情绪记录
                </a>
              </div>

              <DetailSection title="复盘心得与体验">
                {!isCompletedFlag(activeCheckin.completed) ? (
                  <div className="wbSoftBand">
                    <h4 className="wbDetailBlockTitle">未完成原因</h4>
                    <p>{activeCheckin.skip_reason || "参与者本次未补充未完成原因。"}</p>
                  </div>
                ) : activeCheckin.skip_reason ? (
                  <div className="wbSoftBand">
                    <h4 className="wbDetailBlockTitle">跳过或调整说明</h4>
                    <p>{activeCheckin.skip_reason}</p>
                  </div>
                ) : null}
                {activeCheckin.reflection ? (
                  <div className="wbSoftBand">
                    <h4 className="wbDetailBlockTitle">复盘心得</h4>
                    <p>{activeCheckin.reflection}</p>
                  </div>
                ) : (
                  <p className="wbMutedNote">参与者本次未填写文字复盘心得。</p>
                )}
                {activeCheckin.helpfulness_rating ? (
                  <div className="detailRow">
                    <span className="detailLabel">帮助程度自评</span>
                    <span className="detailValue">
                      {mapHelpfulness(activeCheckin.helpfulness_rating)}
                    </span>
                  </div>
                ) : null}
              </DetailSection>

              {activeDetail.linked_diary || activeDetail.linked_goal ? (
                <DetailSection title="关联上下文">
                  {activeDetail.linked_diary ? (
                    <div className="wbSoftBand">
                      <div className="wbListRowTop">
                        <strong>关联情绪记录：{activeDetail.linked_diary.scene || "未标场景"}</strong>
                        <span className="wbPill wbPill--neutral wbTabular">
                          {activeDetail.linked_diary.parent_emotion || "情绪记录"}
                          {typeof activeDetail.linked_diary.parent_emotion_intensity === "number"
                            ? `（强度 ${activeDetail.linked_diary.parent_emotion_intensity}/10）`
                            : ""}
                        </span>
                      </div>
                      {activeDetail.linked_diary.event_excerpt ? (
                        <p>{activeDetail.linked_diary.event_excerpt}</p>
                      ) : null}
                    </div>
                  ) : null}

                  {activeDetail.linked_goal ? (
                    <div className="wbSoftBand">
                      <div className="wbListRowTop">
                        <strong>关联练习目标：{activeDetail.linked_goal.scene || "未标场景"}</strong>
                        <span className="wbPill wbPill--neutral">
                          {GOAL_STATUS_LABELS[activeDetail.linked_goal.status] ||
                            activeDetail.linked_goal.status}
                        </span>
                      </div>
                      {activeDetail.linked_goal.smart_goal_excerpt ? (
                        <p>{activeDetail.linked_goal.smart_goal_excerpt}</p>
                      ) : null}
                    </div>
                  ) : null}
                </DetailSection>
              ) : null}

              <DetailSection title="训练卡与归档信息">
                <div className="detailRow">
                  <span className="detailLabel">训练卡编号</span>
                  <span className="detailValue wbMono">{activeCheckin.card_id}</span>
                </div>
                {activeCheckin.card_safety_level ? (
                  <div className="detailRow">
                    <span className="detailLabel">卡片安全级别</span>
                    <span className="detailValue">
                      {CARD_SAFETY_LABELS[activeCheckin.card_safety_level] ||
                        activeCheckin.card_safety_level}
                    </span>
                  </div>
                ) : null}
                <div className="detailRow">
                  <span className="detailLabel">记录时间</span>
                  <span className="detailValue wbTabular">
                    {formatFullTime(activeCheckin.created_at)}
                  </span>
                </div>
              </DetailSection>
            </div>
          ) : (
            <div className="emptyState">从左侧队列选择一条练习记录，查看去标识详情与情绪变化。</div>
          )}
        </section>
      </div>
    </section>
  );
}
