// Author: Antigravity | Date: 2026-12-13 | Tool created by Antigravity
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { DetailSection, PageHeader } from "../components/WebUi";
import {
  WbAuditTimeline,
  WbKpiCard,
  WbPaginationBar,
  WbSegmentedTabs,
  useWorkbenchShortcuts,
  type WbAuditTimelineItem,
  type WbSegmentedOption,
} from "../components/admin/WorkbenchPrimitives";
import { governanceApi, participantApi, researchApi } from "../services/domainApi";
import { DomainApiError } from "../services/domains/httpClient";
import { useRecordLocation } from "../services/domains/participantRecords";
import { profileWorkbenchApi, type ProfileExportQuery } from "../services/domains/profileWorkbenchApi";
import type {
  ProfileFollowupSummary,
  ProfileListItem,
  ProfileResultsCounts,
  ProfileReview,
  ProfileReviewStatusGroup,
  ProfileRiskCounts,
  ProfileSandplaySummary,
  ProfileWorkbenchDetail,
  RiskLevel,
  TrainingCard,
} from "../../../../shared/types/api";

type LoadStatus = "idle" | "loading" | "success" | "error";
type DetailTab = "overview" | "followups" | "sandplay" | "reviews";
type ReviewFilterValue = "" | "needs_review" | "processed" | "pending" | "in_progress" | "reviewed" | "escalated" | "closed";

interface ToastState {
  tone: "ok" | "info" | "error";
  text: string;
}

const PAGE_SIZE = 20;
const REVIEW_HISTORY_PAGE_SIZE = 10;
const MAX_SEARCH_LEN = 60;
const ADMIN_REFRESH_EVENT = "safehome:admin-refresh";

const RISK_LABELS: Record<string, string> = {
  high: "高风险",
  medium: "需关注",
  low: "常规",
};

const REVIEW_STATUS_LABELS: Record<string, string> = {
  pending: "待复核",
  in_progress: "复核中",
  reviewed: "已复核",
  escalated: "已升级",
  closed: "已关闭",
};

const CATEGORY_LABELS: Record<string, string> = {
  stress: "压力线索",
  resource: "支持资源",
  choice: "选择与转变",
  task: "任务推进",
  relation: "关系联结",
  emotion: "情绪表达",
  other: "其他线索",
};

const QUALITATIVE_LEVELS: Record<string, { label: string; value?: number; tone: "teal" | "warn" | "danger" | "neutral" }> = {
  high: { label: "较高", value: 3, tone: "warn" },
  elevated: { label: "偏高", value: 3, tone: "warn" },
  medium: { label: "中等", value: 2, tone: "neutral" },
  moderate: { label: "中等", value: 2, tone: "neutral" },
  balanced: { label: "较均衡", value: 2, tone: "teal" },
  low: { label: "较低", value: 1, tone: "teal" },
  available: { label: "可用", value: 3, tone: "teal" },
  developing: { label: "发展中", value: 2, tone: "warn" },
  needs_support: { label: "需要更多支持", value: 1, tone: "danger" },
  mixed: { label: "混合线索", tone: "neutral" },
};

function resolveQualitativeLevel(rawLevel?: string | null) {
  const key = (rawLevel || "").trim().toLowerCase();
  if (QUALITATIVE_LEVELS[key]) return QUALITATIVE_LEVELS[key];
  const fallbackLabel = rawLevel && /[\u4e00-\u9fff]/.test(rawLevel) ? rawLevel : "待核对";
  return { label: fallbackLabel, tone: "neutral" as const };
}

function formatError(error: unknown, fallback: string): string {
  if (error instanceof DomainApiError) return error.message || fallback;
  if (error instanceof Error && error.message) return error.message;
  return fallback;
}

function formatFullTime(value?: string | null): string {
  if (!value) return "未记录";
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? value
    : date.toLocaleString("zh-CN", {
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
      });
}

function formatCompactTime(value?: string | null): string {
  if (!value) return "未记录";
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? value
    : date.toLocaleString("zh-CN", {
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
      });
}

function riskDotClass(level?: string | null): string {
  if (level === "high") return "wbDot wbDot--high";
  if (level === "medium") return "wbDot wbDot--medium";
  if (level === "low") return "wbDot wbDot--low";
  return "wbDot wbDot--neutral";
}

function riskPillClass(level?: string | null): string {
  if (level === "high") return "wbPill wbPill--danger";
  if (level === "medium") return "wbPill wbPill--warn";
  if (level === "low") return "wbPill wbPill--teal";
  return "wbPill wbPill--neutral";
}

function reviewStatusPillClass(status?: string | null): string {
  if (status === "escalated") return "wbPill wbPill--danger";
  if (status === "pending" || status === "in_progress") return "wbPill wbPill--warn";
  if (status === "reviewed") return "wbPill wbPill--teal";
  return "wbPill wbPill--neutral";
}

function isLowConfidence(confidence?: number | null): boolean {
  return typeof confidence === "number" && Number.isFinite(confidence) && confidence < 0.5;
}

function isHighRiskAutoZero(riskLevel?: string | null, confidence?: number | null): boolean {
  return riskLevel === "high" && typeof confidence === "number" && confidence === 0;
}

function formatConfidenceBadge(riskLevel?: string | null, confidence?: number | null): string {
  if (isHighRiskAutoZero(riskLevel, confidence)) return "已转人工关注";
  if (confidence == null || !Number.isFinite(confidence)) return "置信度 未计算";
  return `置信度 ${Math.round(confidence * 100)}%`;
}

function isNeedsAttention(item: Pick<ProfileListItem, "requires_review" | "risk_level" | "confidence" | "latest_review">): boolean {
  const status = item.latest_review?.review_status || "pending";
  if (status === "reviewed" || status === "closed") return false;
  return Boolean(item.requires_review) || item.risk_level === "high" || isLowConfidence(item.confidence);
}

function mapReviewToTimelineItem(review: ProfileReview): WbAuditTimelineItem {
  const statusText = REVIEW_STATUS_LABELS[review.review_status] || review.review_status;
  const visibilityText = review.visible_to_student === 1 ? "学生可见结论" : "仅内部留痕";
  const detailLines = [
    review.review_decision ? `复核结论：${review.review_decision}` : "",
    review.action_summary ? `处置摘要：${review.action_summary}` : "",
    review.note ? `内部备注：${review.note}` : "",
  ].filter(Boolean);
  const tone: WbAuditTimelineItem["tone"] =
    review.review_status === "escalated"
      ? "danger"
      : review.review_status === "reviewed"
        ? "ok"
        : review.review_status === "pending" || review.review_status === "in_progress"
          ? "warn"
          : "neutral";
  return {
    id: review.id,
    title: `${statusText} / ${visibilityText}`,
    actor: review.reviewer_label || "工作人员",
    timestamp: formatFullTime(review.created_at),
    detail: detailLines.join(" ｜ ") || "已登记状态更新。",
    tone,
  };
}

export function ProfilesManagement() {
  const { url, navigate } = useRecordLocation();
  const pathId = useMemo(
    () => decodeURIComponent(url.pathname.match(/^\/profiles\/([^/]+)$/)?.[1] || ""),
    [url.pathname],
  );

  // Server-side filter & pagination state
  const [riskFilter, setRiskFilter] = useState<RiskLevel | "">("");
  const [reviewFilter, setReviewFilter] = useState<ReviewFilterValue>("");
  const [roundFilter, setRoundFilter] = useState<string>("");
  const [lowConfOnly, setLowConfOnly] = useState(false);
  const [keywordInput, setKeywordInput] = useState("");
  const [debouncedKeyword, setDebouncedKeyword] = useState("");
  const [page, setPage] = useState(1);

  // List response state
  const [items, setItems] = useState<ProfileListItem[]>([]);
  const [totalMatched, setTotalMatched] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [counts, setCounts] = useState<ProfileResultsCounts>({
    total: 0,
    high_risk: 0,
    low_confidence: 0,
    needs_review: 0,
  });
  const [riskCounts, setRiskCounts] = useState<ProfileRiskCounts>({ low: 0, medium: 0, high: 0 });
  const [listStatus, setListStatus] = useState<LoadStatus>("loading");
  const [listError, setListError] = useState("");

  // Selected profile & independent detail state (NEVER fall back to cached list item on error!)
  const [selectedId, setSelectedId] = useState(pathId);
  const [detail, setDetail] = useState<ProfileWorkbenchDetail | null>(null);
  const [detailStatus, setDetailStatus] = useState<LoadStatus>(pathId ? "loading" : "idle");
  const [detailError, setDetailError] = useState("");
  const [detailTab, setDetailTab] = useState<DetailTab>("overview");

  // Training card catalog for readable titles
  const [cards, setCards] = useState<TrainingCard[]>([]);
  const [cardError, setCardError] = useState("");

  // Sub-tab data (strictly owner-bound to prevent cross-profile flash)
  const [followupsOwnerId, setFollowupsOwnerId] = useState("");
  const [followups, setFollowups] = useState<ProfileFollowupSummary[]>([]);
  const [followupsNotice, setFollowupsNotice] = useState("");
  const [followupsStatus, setFollowupsStatus] = useState<LoadStatus>("idle");
  const [followupsError, setFollowupsError] = useState("");

  const [sandplayOwnerId, setSandplayOwnerId] = useState("");
  const [sandplay, setSandplay] = useState<ProfileSandplaySummary[]>([]);
  const [sandplayNotice, setSandplayNotice] = useState("");
  const [sandplayStatus, setSandplayStatus] = useState<LoadStatus>("idle");
  const [sandplayError, setSandplayError] = useState("");

  const [reviewsOwnerId, setReviewsOwnerId] = useState("");
  const [reviews, setReviews] = useState<ProfileReview[]>([]);
  const [reviewsTotal, setReviewsTotal] = useState(0);
  const [reviewsPage, setReviewsPage] = useState(1);
  const [reviewsHasMore, setReviewsHasMore] = useState(false);
  const [reviewsStatus, setReviewsStatus] = useState<LoadStatus>("idle");
  const [reviewsError, setReviewsError] = useState("");

  // Export state (admin-only via research.export capability, two-stage real 409 high-risk gate)
  const [canExport, setCanExport] = useState(false);
  const [exportPanelOpen, setExportPanelOpen] = useState(false);
  const [highRiskExportPrompt, setHighRiskExportPrompt] = useState<{
    message: string;
    frozenQuery: ProfileExportQuery;
  } | null>(null);
  const [exporting, setExporting] = useState(false);

  const [toast, setToast] = useState<ToastState | null>(null);

  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const listSeqRef = useRef(0);
  const detailSeqRef = useRef(0);
  const followupsSeqRef = useRef(0);
  const sandplaySeqRef = useRef(0);
  const reviewsSeqRef = useRef(0);

  // Sync URL /profiles/:id
  useEffect(() => {
    if (pathId) {
      setSelectedId(pathId);
    }
  }, [pathId]);

  // Debounce keyword search (260ms)
  useEffect(() => {
    const timer = window.setTimeout(() => {
      const next = keywordInput.trim().slice(0, MAX_SEARCH_LEN);
      setDebouncedKeyword((prev) => {
        if (prev !== next) setPage(1);
        return next;
      });
    }, 260);
    return () => window.clearTimeout(timer);
  }, [keywordInput]);

  // Auto-dismiss non-error toast
  useEffect(() => {
    if (!toast || toast.tone === "error") return;
    const timer = window.setTimeout(() => setToast(null), 5000);
    return () => window.clearTimeout(timer);
  }, [toast]);

  // Check export capability & load training card catalog once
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
    void participantApi
      .listCards()
      .then((res) => {
        if (active) {
          setCards(res.items || []);
          setCardError("");
        }
      })
      .catch(() => {
        if (active) setCardError("训练卡名称暂未加载，已回退显示通用名称。");
      });
    return () => {
      active = false;
    };
  }, []);

  const currentQueryParams = useMemo(() => {
    const statusGroup: ProfileReviewStatusGroup | "" =
      reviewFilter === "needs_review" ? "pending" : reviewFilter === "processed" ? "processed" : "";
    const exactReviewStatus =
      reviewFilter && reviewFilter !== "needs_review" && reviewFilter !== "processed" ? reviewFilter : "";
    const roundNum = roundFilter ? Number(roundFilter) : undefined;
    return {
      risk_level: riskFilter || undefined,
      low_confidence: lowConfOnly || undefined,
      status_group: statusGroup || undefined,
      review_status: exactReviewStatus || undefined,
      round: Number.isFinite(roundNum) ? roundNum : undefined,
      q: debouncedKeyword || undefined,
    };
  }, [debouncedKeyword, lowConfOnly, reviewFilter, riskFilter, roundFilter]);

  const loadList = useCallback(
    async (targetPage = page, preferredId?: string) => {
      const seq = ++listSeqRef.current;
      setListStatus("loading");
      setListError("");
      try {
        const res = await profileWorkbenchApi.listProfiles({
          ...currentQueryParams,
          view: "summary",
          page: targetPage,
          page_size: PAGE_SIZE,
        });
        if (seq !== listSeqRef.current) return;
        const nextItems = res.items || [];
        setItems(nextItems);
        setTotalMatched(Number(res.total ?? nextItems.length));
        setHasMore(Boolean(res.has_more));
        if (res.counts) {
          setCounts({
            total: Number(res.counts.total ?? 0),
            high_risk: Number(res.counts.high_risk ?? 0),
            low_confidence: Number(res.counts.low_confidence ?? 0),
            needs_review: Number(res.counts.needs_review ?? 0),
          });
        }
        if (res.risk_counts) {
          setRiskCounts({
            low: Number(res.risk_counts.low ?? 0),
            medium: Number(res.risk_counts.medium ?? 0),
            high: Number(res.risk_counts.high ?? 0),
          });
        }
        setListStatus("success");

        setSelectedId((prev) => {
          if (preferredId) return preferredId;
          if (pathId && prev === pathId) return pathId;
          if (prev && nextItems.some((item) => item.id === prev)) return prev;
          return nextItems[0]?.id || "";
        });
      } catch (error) {
        if (seq !== listSeqRef.current) return;
        setListStatus("error");
        setListError(formatError(error, "学生画像列表读取失败，请确认账号权限与授权范围。"));
      }
    },
    [currentQueryParams, page, pathId],
  );

  const loadDetail = useCallback(async (profileId: string) => {
    if (!profileId) {
      setDetail(null);
      setDetailStatus("idle");
      setDetailError("");
      return;
    }
    const seq = ++detailSeqRef.current;
    setDetail(null);
    setDetailStatus("loading");
    setDetailError("");
    try {
      const data = await profileWorkbenchApi.getProfileDetail(profileId);
      if (seq !== detailSeqRef.current) return;
      setDetail(data);
      setDetailStatus("success");
    } catch (error) {
      if (seq !== detailSeqRef.current) return;
      // Strictly clear stale detail on 403/404/network errors!
      setDetail(null);
      setDetailStatus("error");
      setDetailError(formatError(error, "指定学生画像读取失败或已被撤回研究授权。"));
    }
  }, []);

  const loadFollowups = useCallback(async (profileId: string) => {
    if (!profileId) return;
    const seq = ++followupsSeqRef.current;
    setFollowupsOwnerId(profileId);
    setFollowups([]);
    setFollowupsNotice("");
    setFollowupsError("");
    setFollowupsStatus("loading");
    try {
      const res = await profileWorkbenchApi.listProfileFollowups(profileId);
      if (seq !== followupsSeqRef.current) return;
      setFollowupsOwnerId(profileId);
      setFollowups(res.items || []);
      setFollowupsNotice(res.boundary_notice || "");
      setFollowupsStatus("success");
    } catch (error) {
      if (seq !== followupsSeqRef.current) return;
      setFollowupsOwnerId(profileId);
      setFollowups([]);
      setFollowupsStatus("error");
      setFollowupsError(formatError(error, "追踪随访摘要读取失败，请稍后重试。"));
    }
  }, []);

  const loadSandplay = useCallback(async (profileId: string) => {
    if (!profileId) return;
    const seq = ++sandplaySeqRef.current;
    setSandplayOwnerId(profileId);
    setSandplay([]);
    setSandplayNotice("");
    setSandplayError("");
    setSandplayStatus("loading");
    try {
      const res = await profileWorkbenchApi.listProfileSandplay(profileId);
      if (seq !== sandplaySeqRef.current) return;
      setSandplayOwnerId(profileId);
      setSandplay(res.items || []);
      setSandplayNotice(res.boundary_notice || "");
      setSandplayStatus("success");
    } catch (error) {
      if (seq !== sandplaySeqRef.current) return;
      setSandplayOwnerId(profileId);
      setSandplay([]);
      setSandplayStatus("error");
      setSandplayError(formatError(error, "沙盘线索摘要读取失败，请稍后重试。"));
    }
  }, []);

  const loadReviews = useCallback(async (profileId: string, targetPage = 1) => {
    if (!profileId) return;
    const seq = ++reviewsSeqRef.current;
    setReviewsOwnerId(profileId);
    setReviews([]);
    setReviewsError("");
    setReviewsStatus("loading");
    try {
      const res = await governanceApi.listProfileReviews(profileId, {
        page: targetPage,
        page_size: REVIEW_HISTORY_PAGE_SIZE,
      });
      if (seq !== reviewsSeqRef.current) return;
      setReviewsOwnerId(profileId);
      setReviews(res.items || []);
      setReviewsTotal(Number(res.total ?? (res.items || []).length));
      setReviewsHasMore(Boolean(res.has_more));
      setReviewsStatus("success");
    } catch (error) {
      if (seq !== reviewsSeqRef.current) return;
      setReviewsOwnerId(profileId);
      setReviews([]);
      setReviewsStatus("error");
      setReviewsError(formatError(error, "历史人工复核记录读取失败，请稍后重试。"));
    }
  }, []);

  // Load list whenever query or page changes
  useEffect(() => {
    void loadList(page);
  }, [loadList, page]);

  // Load independent detail whenever selectedId changes, and reset sub-tabs
  useEffect(() => {
    setDetailTab("overview");
    setFollowupsOwnerId("");
    setFollowups([]);
    setFollowupsStatus("idle");
    setFollowupsError("");
    setSandplayOwnerId("");
    setSandplay([]);
    setSandplayStatus("idle");
    setSandplayError("");
    setReviewsOwnerId("");
    setReviews([]);
    setReviewsTotal(0);
    setReviewsPage(1);
    setReviewsHasMore(false);
    setReviewsStatus("idle");
    setReviewsError("");
    if (selectedId) {
      void loadDetail(selectedId);
    } else {
      setDetail(null);
      setDetailStatus("idle");
      setDetailError("");
    }
  }, [loadDetail, selectedId]);

  // On-demand sub-tab loading once detail is verified accessible
  useEffect(() => {
    if (!detail || detail.id !== selectedId) return;
    if (detailTab === "followups" && followupsOwnerId !== detail.id) {
      void loadFollowups(detail.id);
    } else if (detailTab === "sandplay" && sandplayOwnerId !== detail.id) {
      void loadSandplay(detail.id);
    } else if (detailTab === "reviews" && reviewsOwnerId !== detail.id) {
      setReviewsPage(1);
      void loadReviews(detail.id, 1);
    }
  }, [
    detail,
    detailTab,
    followupsOwnerId,
    loadFollowups,
    loadReviews,
    loadSandplay,
    reviewsOwnerId,
    sandplayOwnerId,
    selectedId,
  ]);

  // Listen for AdminShell global refresh
  useEffect(() => {
    const handleGlobalRefresh = () => {
      void loadList(page, selectedId);
      if (selectedId) {
        void loadDetail(selectedId);
        if (detailTab === "followups") void loadFollowups(selectedId);
        if (detailTab === "sandplay") void loadSandplay(selectedId);
        if (detailTab === "reviews") void loadReviews(selectedId, reviewsPage);
      }
    };
    window.addEventListener(ADMIN_REFRESH_EVENT, handleGlobalRefresh);
    return () => window.removeEventListener(ADMIN_REFRESH_EVENT, handleGlobalRefresh);
  }, [detailTab, loadDetail, loadFollowups, loadList, loadReviews, loadSandplay, page, reviewsPage, selectedId]);

  const handleSelectRow = useCallback(
    (nextId: string) => {
      if (nextId === selectedId && detail?.id === nextId) return;
      setSelectedId(nextId);
      navigate(`/profiles/${encodeURIComponent(nextId)}`);
    },
    [detail?.id, navigate, selectedId],
  );

  // Workbench shortcuts: / focuses search, J/K navigates queue, Escape closes export prompts
  useWorkbenchShortcuts({
    enabled: true,
    onFocusSearch: () => searchInputRef.current?.focus(),
    onEscape: () => {
      setExportPanelOpen(false);
      setHighRiskExportPrompt(null);
    },
    onNext: () => {
      if (items.length === 0) return;
      const idx = items.findIndex((i) => i.id === selectedId);
      const nextIdx = idx < 0 ? 0 : Math.min(items.length - 1, idx + 1);
      handleSelectRow(items[nextIdx].id);
    },
    onPrev: () => {
      if (items.length === 0) return;
      const idx = items.findIndex((i) => i.id === selectedId);
      const prevIdx = idx <= 0 ? 0 : idx - 1;
      handleSelectRow(items[prevIdx].id);
    },
  });

  const hasActiveFilters = Boolean(riskFilter || reviewFilter || roundFilter || lowConfOnly || keywordInput.trim());

  const exportFilterSummary = useMemo(() => {
    const parts: string[] = [];
    if (riskFilter) parts.push(`风险等级：${RISK_LABELS[riskFilter]}`);
    if (reviewFilter === "needs_review") parts.push("复核：待人工关注");
    else if (reviewFilter === "processed") parts.push("复核：已处理");
    else if (reviewFilter) parts.push(`复核：${REVIEW_STATUS_LABELS[reviewFilter] || reviewFilter}`);
    if (roundFilter) parts.push(`轮次：第 ${roundFilter} 轮`);
    if (lowConfOnly) parts.push("低置信 < 50%");
    if (debouncedKeyword) parts.push(`关键词：${debouncedKeyword}`);
    return parts.length > 0 ? parts.join(" / ") : "全部授权画像（未附加条件筛选）";
  }, [debouncedKeyword, lowConfOnly, reviewFilter, riskFilter, roundFilter]);

  async function triggerExportDownload(query: ProfileExportQuery) {
    if (!canExport || exporting) return;
    setExporting(true);
    try {
      const { blob, filename } = await profileWorkbenchApi.downloadProfileExport(query);
      const href = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = href;
      link.download = filename;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(href), 1000);
      setExportPanelOpen(false);
      setHighRiskExportPrompt(null);
      setToast({ tone: "ok", text: "已开始下载当前筛选与授权范围内的脱敏画像 CSV。" });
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
            error.message || "本次筛选命中的画像包含高风险或需复核记录，请二次确认用于已授权研究后再导出。",
          frozenQuery: { ...query, confirm_high_risk: true },
        });
      } else {
        setHighRiskExportPrompt(null);
        setToast({ tone: "error", text: formatError(error, "脱敏画像导出失败，请稍后重试。") });
      }
    } finally {
      setExporting(false);
    }
  }

  function handleResetFilters() {
    setRiskFilter("");
    setReviewFilter("");
    setRoundFilter("");
    setLowConfOnly(false);
    setKeywordInput("");
    setDebouncedKeyword("");
    setPage(1);
    setHighRiskExportPrompt(null);
    if (pathId) navigate("/profiles");
  }

  function handleRefreshAll() {
    void loadList(page, selectedId);
    if (selectedId) {
      void loadDetail(selectedId);
      if (detailTab === "followups") void loadFollowups(selectedId);
      if (detailTab === "sandplay") void loadSandplay(selectedId);
      if (detailTab === "reviews") void loadReviews(selectedId, reviewsPage);
    }
  }

  const riskTabOptions = useMemo<ReadonlyArray<WbSegmentedOption<RiskLevel | "">>>(
    () => [
      { value: "", label: "全部", count: counts.total },
      { value: "low", label: "常规", count: riskCounts.low, tone: "ok" },
      { value: "medium", label: "需关注", count: riskCounts.medium, tone: "warn" },
      { value: "high", label: "高风险", count: riskCounts.high, tone: riskCounts.high > 0 ? "danger" : "neutral" },
    ],
    [counts.total, riskCounts],
  );

  const detailTabOptions = useMemo<ReadonlyArray<WbSegmentedOption<DetailTab>>>(
    () => [
      { value: "overview", label: "画像概览" },
      { value: "followups", label: "随访摘要", count: followupsOwnerId === detail?.id ? followups.length : undefined },
      { value: "sandplay", label: "沙盘线索", count: sandplayOwnerId === detail?.id ? sandplay.length : undefined },
      { value: "reviews", label: "复核历史", count: reviewsOwnerId === detail?.id ? reviewsTotal : undefined },
    ],
    [detail?.id, followups.length, followupsOwnerId, reviewsOwnerId, reviewsTotal, sandplay.length, sandplayOwnerId],
  );

  const reviewTimelineItems = useMemo(
    () => (detail && reviewsOwnerId === detail.id ? reviews.map(mapReviewToTimelineItem) : []),
    [detail, reviews, reviewsOwnerId],
  );

  const cardTitleById = useMemo(() => {
    const map = new Map<string, string>();
    cards.forEach((c) => map.set(c.id, c.title));
    return map;
  }, [cards]);

  const activeDetail = detail && detail.id === selectedId ? detail : null;
  const reviewDeepLink = activeDetail
    ? `/reviews?tab=profile&profile_id=${encodeURIComponent(activeDetail.id)}`
    : "/reviews?tab=profile";
  const allowRoutineTrainingCards = Boolean(
    activeDetail && (activeDetail.risk_level === "low" || activeDetail.risk_level === "medium"),
  );

  return (
    <section className="dashboardShell recordWorkspacePage profileManagementPage" aria-label="学生画像管理">
      <PageHeader className="dashboardHeader">
        <div>
          <h1>{pathId ? "学生画像详情" : "学生画像管理"}</h1>
          <p className="summary">
            查看授权范围内的阶段性画像观察、追踪摘要与人工复核留痕，不构成临床诊断。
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
            {listStatus === "loading" ? "同步中..." : "刷新列表"}
          </button>
        </div>
      </PageHeader>

      {toast ? (
        <div className={`wbToast wbToast--${toast.tone}`} role="status">
          <span>{toast.text}</span>
          <button
            type="button"
            className="wbToastClose"
            aria-label="关闭提示"
            onClick={() => setToast(null)}
          >
            ×
          </button>
        </div>
      ) : null}

      {listError ? (
        <div className="wbInlineAlert" role="alert">
          <span>{listError}</span>
          <button type="button" className="wbGhostBtn" onClick={() => void loadList(page)}>
            重试读取
          </button>
        </div>
      ) : null}

      {exportPanelOpen && canExport ? (
        <div className="wbInlineConfirm" role="region" aria-label="确认按当前筛选导出脱敏 CSV">
          <div>
            <strong>准备导出当前筛选范围内的脱敏画像 CSV</strong>
            <p className="wbReviewNotice" style={{ margin: "4px 0 0" }}>
              筛选条件：{exportFilterSummary}（单次上限 1000 条；仅导出具备有效研究同意且未撤回/未删除的脱敏记录，如命中高风险将触发二次确认）。
            </p>
          </div>
          <div className="wbPillGroup">
            <button type="button" className="wbGhostBtn" onClick={() => setExportPanelOpen(false)}>
              取消
            </button>
            <button
              type="button"
              className="wbTonalBtn"
              disabled={exporting}
              onClick={() =>
                void triggerExportDownload({
                  ...currentQueryParams,
                  confirm_high_risk: false,
                })
              }
            >
              {exporting ? "导出校验中..." : "发起导出"}
            </button>
          </div>
        </div>
      ) : null}

      {highRiskExportPrompt && canExport ? (
        <div className="wbInlineConfirm" role="alertdialog" aria-label="高风险画像导出二次确认">
          <div>
            <strong>高风险 / 需复核画像导出二次确认</strong>
            <p className="wbReviewNotice" style={{ margin: "4px 0 0" }}>
              {highRiskExportPrompt.message}
            </p>
          </div>
          <div className="wbPillGroup">
            <button
              type="button"
              className="wbGhostBtn"
              disabled={exporting}
              onClick={() => setHighRiskExportPrompt(null)}
            >
              取消导出
            </button>
            <button
              type="button"
              className="dangerButton"
              disabled={exporting}
              onClick={() => void triggerExportDownload(highRiskExportPrompt.frozenQuery)}
            >
              {exporting ? "导出中..." : "确认用于已授权研究并导出"}
            </button>
          </div>
        </div>
      ) : null}

      <div className="wbKpiStrip wbKpiStrip--4" aria-label="授权范围画像统计概览">
        <WbKpiCard
          label="画像总数"
          value={counts.total}
          meta="当前授权范围全量统计"
          badge="服务端口径"
          tone="default"
          active={!hasActiveFilters}
          onClick={handleResetFilters}
        />
        <WbKpiCard
          label="待人工关注"
          value={counts.needs_review}
          meta="含系统标记、高风险或低置信未完结"
          badge="点击直达"
          tone={counts.needs_review > 0 ? "warn" : "teal"}
          active={reviewFilter === "needs_review" && !riskFilter && !lowConfOnly}
          onClick={() => {
            setRiskFilter("");
            setLowConfOnly(false);
            setReviewFilter("needs_review");
            setPage(1);
          }}
        />
        <WbKpiCard
          label="高风险画像"
          value={counts.high_risk}
          meta="优先人工复核，不展示常规训练建议"
          badge="高优先"
          tone={counts.high_risk > 0 ? "danger" : "teal"}
          active={riskFilter === "high" && !reviewFilter && !lowConfOnly}
          onClick={() => {
            setRiskFilter("high");
            setReviewFilter("");
            setLowConfOnly(false);
            setPage(1);
          }}
        />
        <WbKpiCard
          label="低置信 < 50%"
          value={counts.low_confidence}
          meta="不含未计算项；高风险路径置 0 另行提示"
          badge="需核对"
          tone={counts.low_confidence > 0 ? "warn" : "muted"}
          active={lowConfOnly && !riskFilter && !reviewFilter}
          onClick={() => {
            setRiskFilter("");
            setReviewFilter("");
            setLowConfOnly((prev) => !prev);
            setPage(1);
          }}
        />
      </div>

      <div className="wbToolbar" aria-label="服务端筛选与搜索">
        <div className="wbToolbarGroup">
          <WbSegmentedTabs
            ariaLabel="按风险等级筛选"
            value={riskFilter}
            options={riskTabOptions}
            onChange={(next) => {
              setRiskFilter(next);
              setPage(1);
            }}
          />
          <select
            className="wbSelect"
            aria-label="按复核状态筛选"
            value={reviewFilter}
            onChange={(event) => {
              setReviewFilter(event.target.value as ReviewFilterValue);
              setPage(1);
            }}
          >
            <option value="">全部复核状态</option>
            <option value="needs_review">待人工关注（未完结）</option>
            <option value="processed">已处理（已复核/已关闭）</option>
            <option value="pending">待复核</option>
            <option value="in_progress">复核中</option>
            <option value="reviewed">已复核</option>
            <option value="escalated">已升级</option>
            <option value="closed">已关闭</option>
          </select>
          <select
            className="wbSelect"
            aria-label="按测评轮次筛选"
            value={roundFilter}
            onChange={(event) => {
              setRoundFilter(event.target.value);
              setPage(1);
            }}
          >
            <option value="">全部轮次</option>
            <option value="1">第 1 轮</option>
            <option value="2">第 2 轮</option>
            <option value="3">第 3 轮</option>
          </select>
          <button
            type="button"
            className="wbToggleChip"
            aria-pressed={lowConfOnly}
            onClick={() => {
              setLowConfOnly((prev) => !prev);
              setPage(1);
            }}
          >
            低置信 &lt; 50%
          </button>
        </div>

        <div className="wbToolbarGroup">
          <div className="wbSearchBox">
            <input
              ref={searchInputRef}
              aria-label="搜索匿名编号、画像名称或复核结论"
              placeholder="搜索匿名编号 / 画像名称 / 结论 (/)"
              maxLength={MAX_SEARCH_LEN}
              value={keywordInput}
              onChange={(event) => setKeywordInput(event.target.value)}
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
      </div>

      <div className="wbSplitLayout wbRecordSplit">
        <aside className="wbPane" aria-label="学生画像队列">
          <div className="wbPaneHeader">
            <h2>画像队列</h2>
            <span className="countBadge wbTabular">{totalMatched} 条</span>
          </div>
          <p className="wbMutedNote">
            按最新生成排序（快捷键 J / K 切换，/ 搜索；已按工作人员脱敏视图精简传输）。
          </p>

          {items.length > 0 ? (
            <div className="wbListScroll" role="listbox" aria-label="学生画像列表">
              {items.map((item) => {
                const isSelected = item.id === selectedId;
                const reviewState = item.latest_review?.review_status || "pending";
                const attention = isNeedsAttention(item);
                return (
                  <button
                    key={item.id}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    className={`workItemRow wbQueueRow${isSelected ? " isActive" : ""}`}
                    onClick={() => handleSelectRow(item.id)}
                  >
                    <div className="wbListRowTop">
                      <span className="wbListRowTitle">
                        <span className={riskDotClass(item.risk_level)} aria-hidden="true" />
                        <span>{item.profile_name || "阶段性画像"}</span>
                      </span>
                      <div className="wbPillGroup">
                        <span className={riskPillClass(item.risk_level)}>
                          {RISK_LABELS[item.risk_level] || item.risk_level}
                        </span>
                        <span className={reviewStatusPillClass(reviewState)}>
                          {REVIEW_STATUS_LABELS[reviewState] || reviewState}
                        </span>
                      </div>
                    </div>
                    <div className="wbListRowMeta">
                      <span className="wbMono">{item.anonymous_id}</span>
                      <span
                        className={
                          isHighRiskAutoZero(item.risk_level, item.confidence)
                            ? "wbPill wbPill--danger"
                            : isLowConfidence(item.confidence)
                              ? "wbPill wbPill--warn"
                              : "wbPill wbPill--neutral"
                        }
                      >
                        {formatConfidenceBadge(item.risk_level, item.confidence)}
                      </span>
                    </div>
                    <div className="wbListRowMeta">
                      <span className="wbTabular">
                        第 {item.round} 轮{attention ? "，建议人工关注" : ""}
                      </span>
                      <span className="wbTabular">{formatCompactTime(item.created_at)}</span>
                    </div>
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="emptyState">
              {listStatus === "loading" ? "正在读取授权范围内的学生画像..." : "当前筛选条件下没有匹配的学生画像。"}
            </div>
          )}

          <WbPaginationBar
            page={page}
            pageSize={PAGE_SIZE}
            total={totalMatched}
            hasMore={hasMore}
            busy={listStatus === "loading"}
            summaryLabel="服务端分页"
            onPageChange={(nextPage) => setPage(nextPage)}
          />
        </aside>

        <section className="wbPane wbPaneSticky" aria-label="学生画像详情与追踪摘要">
          <div className="wbPaneHeader">
            <div>
              <h2>{activeDetail ? activeDetail.profile_name || "阶段性画像" : "画像详情"}</h2>
              {activeDetail ? (
                <p className="wbPaneSubtitle wbMono">
                  {activeDetail.anonymous_id} / 第 {activeDetail.round} 轮 / 生成于 {formatFullTime(activeDetail.created_at)}
                </p>
              ) : null}
            </div>
            {activeDetail ? (
              <div className="wbToolbarGroup">
                <span className={riskPillClass(activeDetail.risk_level)}>
                  <span className={riskDotClass(activeDetail.risk_level)} aria-hidden="true" />
                  {RISK_LABELS[activeDetail.risk_level] || activeDetail.risk_level}
                </span>
                <span className={reviewStatusPillClass(activeDetail.latest_review?.review_status || "pending")}>
                  {REVIEW_STATUS_LABELS[activeDetail.latest_review?.review_status || "pending"] || "待复核"}
                </span>
                <a className="primaryButton" href={reviewDeepLink}>
                  进入人工复核
                </a>
              </div>
            ) : null}
          </div>

          {detailStatus === "loading" ? (
            <div className="emptyState" role="status">
              正在读取学生画像详情并记录查阅审计...
            </div>
          ) : detailStatus === "error" ? (
            <div className="wbSoftBand" role="alert" aria-label="画像详情读取失败">
              <strong className="wbDetailBlockTitle">无法查看该学生画像</strong>
              <p className="wbReviewNotice">{detailError}</p>
              <p className="wbReviewNotice">
                为遵守研究同意与对象授权边界，失败时已自动清空详情区，不会显示缓存数据。
              </p>
              <div className="wbActionRowLeft">
                {selectedId ? (
                  <button
                    type="button"
                    className="secondaryButton"
                    onClick={() => void loadDetail(selectedId)}
                  >
                    重试读取
                  </button>
                ) : null}
                {pathId ? (
                  <button
                    type="button"
                    className="wbGhostBtn"
                    onClick={() => {
                      navigate("/profiles");
                      setSelectedId(items[0]?.id || "");
                    }}
                  >
                    返回画像列表
                  </button>
                ) : null}
              </div>
            </div>
          ) : activeDetail ? (
            <div className="detailContent wbFieldStack">
              <div className="wbListRowTop">
                <WbSegmentedTabs
                  ariaLabel="画像详情分区切换"
                  value={detailTab}
                  options={detailTabOptions}
                  onChange={(next) => setDetailTab(next)}
                />
                <div className="wbPillGroup">
                  <span
                    className={
                      isHighRiskAutoZero(activeDetail.risk_level, activeDetail.confidence)
                        ? "wbPill wbPill--danger"
                        : isLowConfidence(activeDetail.confidence)
                          ? "wbPill wbPill--warn"
                          : "wbPill wbPill--neutral"
                    }
                  >
                    {formatConfidenceBadge(activeDetail.risk_level, activeDetail.confidence)}
                  </span>
                  {activeDetail.model_version ? (
                    <span className="wbPill wbPill--neutral wbMono">{activeDetail.model_version}</span>
                  ) : null}
                </div>
              </div>

              {detailTab === "overview" ? (
                <div className="wbFieldStack" aria-label="画像概览分区">
                  {activeDetail.risk_level === "high" ? (
                    <div className="wbSoftBand" role="note" aria-label="高风险临床安全提示">
                      <strong className="wbDetailBlockTitle">高风险人工关注优先</strong>
                      <p className="wbReviewNotice">
                        该画像已触发高风险分流路径，系统已自动屏蔽常规训练建议，请点击右上角「进入人工复核」跟进处置。
                        {isHighRiskAutoZero(activeDetail.risk_level, activeDetail.confidence)
                          ? "（高风险分流时模型置信度自动置 0，仅用于标记进入人工关注，不代表模型报错。）"
                          : ""}
                      </p>
                      {activeDetail.report_summary?.escalation ? (
                        <p className="wbContextExcerpt">{activeDetail.report_summary.escalation}</p>
                      ) : null}
                    </div>
                  ) : isLowConfidence(activeDetail.confidence) ? (
                    <div className="wbSoftBand" role="note" aria-label="低置信度提示">
                      <strong className="wbDetailBlockTitle">低置信度线索提示（&lt; 50%）</strong>
                      <p className="wbReviewNotice">
                        置信度仅表示当前作答与参考模式中心的相对接近度，不代表诊断概率；建议结合维度观察与人工复核综合理解。
                      </p>
                    </div>
                  ) : null}

                  {activeDetail.report_summary?.summary || activeDetail.report_summary?.mechanism ? (
                    <DetailSection title="阶段性支持性摘要">
                      <div className="wbFieldStack">
                        {activeDetail.report_summary.summary ? (
                          <p className="wbContextExcerpt">{activeDetail.report_summary.summary}</p>
                        ) : null}
                        {activeDetail.report_summary.mechanism ? (
                          <p className="wbReviewNotice">
                            <strong>线索机制说明：</strong>
                            {activeDetail.report_summary.mechanism}
                          </p>
                        ) : null}
                      </div>
                    </DetailSection>
                  ) : null}

                  <DetailSection title="维度观察">
                    <div className="wbFieldStack">
                      <p className="wbReviewNotice">
                        横条表示定性等级，不代表测评分数，也不构成任何临床或教育诊断。
                      </p>
                      {activeDetail.dimensions.length > 0 ? (
                        activeDetail.dimensions.map((dimension) => {
                          const lvl = resolveQualitativeLevel(dimension.level);
                          return (
                            <div className="wbDimension" key={dimension.key}>
                              <div className="wbListRowTop">
                                <strong>{dimension.label}</strong>
                                <span className={`wbPill wbPill--${lvl.tone}`}>{lvl.label}</span>
                              </div>
                              {lvl.value != null ? (
                                <meter
                                  className="wbDimensionBar"
                                  min={0}
                                  max={3}
                                  value={lvl.value}
                                  aria-label={`${dimension.label}：定性等级 ${lvl.label}`}
                                />
                              ) : null}
                              {dimension.summary ? <p>{dimension.summary}</p> : null}
                            </div>
                          );
                        })
                      ) : (
                        <p className="wbMutedNote">该画像暂无结构化维度摘要。</p>
                      )}
                    </div>
                  </DetailSection>

                  <DetailSection title="支持性训练建议">
                    {cardError ? <p className="wbMutedNote">{cardError}</p> : null}
                    {!allowRoutineTrainingCards ? (
                      <div className="wbSoftBand">
                        <p className="wbReviewNotice">
                          高风险或未明风险记录优先由督导/管理员人工跟进，此处不展示常规训练卡建议。
                        </p>
                      </div>
                    ) : activeDetail.recommended_task_ids.length > 0 ? (
                      <div className="wbPillGroup">
                        {activeDetail.recommended_task_ids.map((id) => (
                          <span className="wbPill wbPill--teal" key={id}>
                            {cardTitleById.get(id) || "支持性练习卡"}
                          </span>
                        ))}
                      </div>
                    ) : (
                      <p className="wbMutedNote">
                        {activeDetail.requires_review
                          ? "待人工复核确认后再行匹配支持性训练建议。"
                          : "当前暂无关联推荐训练卡。"}
                      </p>
                    )}
                  </DetailSection>

                  <div className="wbSoftBand">
                    <p className="wbReviewNotice">
                      {activeDetail.boundary_notice ||
                        "本画像结果仅用于支持性理解与研究复核，不代表临床诊断、人格标签或能力评价。"}
                    </p>
                  </div>
                </div>
              ) : detailTab === "followups" ? (
                <div className="wbFieldStack" aria-label="追踪随访脱敏摘要">
                  <div className="wbSoftBand">
                    <p className="wbReviewNotice">
                      {followupsNotice ||
                        "工作人员视图仅展示随访结构化摘要与固定词表关键词，不直接展示自由文本原文；未填写的自评分保持空态，不补零。"}
                    </p>
                  </div>
                  {followupsStatus === "loading" || followupsOwnerId !== activeDetail.id ? (
                    <p className="wbMutedNote">正在读取追踪随访摘要并记录查阅审计...</p>
                  ) : followupsStatus === "error" ? (
                    <div className="wbInlineAlert" role="alert">
                      <span>{followupsError}</span>
                      <button
                        type="button"
                        className="wbGhostBtn"
                        onClick={() => void loadFollowups(activeDetail.id)}
                      >
                        重试
                      </button>
                    </div>
                  ) : followups.length > 0 ? (
                    <div className="wbFieldStack">
                      {followups.map((entry) => (
                        <article className="wbSoftBand" key={entry.id}>
                          <div className="wbListRowTop">
                            <strong className="wbTabular">第 {entry.round_no} 轮追踪</strong>
                            <div className="wbPillGroup">
                              <span className="wbPill wbPill--neutral wbTabular">
                                考试压力自评：{entry.state_score != null ? `${entry.state_score} / 5` : "未填写"}
                              </span>
                              <span
                                className={
                                  entry.risk_level ? riskPillClass(entry.risk_level) : "wbPill wbPill--neutral"
                                }
                              >
                                关联风险：{entry.risk_level ? RISK_LABELS[entry.risk_level] || entry.risk_level : "未记录"}
                              </span>
                              {entry.requires_review ? (
                                <span className="wbPill wbPill--warn">需人工复核</span>
                              ) : null}
                            </div>
                          </div>
                          <div className="wbListRowMeta">
                            <span>画像吻合度：{entry.fit_label}</span>
                            <span>任务完成：{entry.task_done_label}</span>
                            <span>
                              自由文本：{entry.has_text ? `已填写（${entry.text_length} 字，原文已脱敏）` : "未填写"}
                            </span>
                            <span className="wbTabular">{formatFullTime(entry.created_at)}</span>
                          </div>
                          {entry.keywords.length > 0 ? (
                            <div className="wbPillGroup" style={{ marginTop: "6px" }}>
                              {entry.keywords.map((kw, kwIdx) => {
                                const label =
                                  typeof kw === "string"
                                    ? kw
                                    : kw.count > 1
                                      ? `${kw.word} ×${kw.count}`
                                      : kw.word;
                                const key = typeof kw === "string" ? kw : `${kw.word}-${kwIdx}`;
                                return (
                                  <span className="wbPill wbPill--teal" key={`${entry.id}-${key}`}>
                                    {label}
                                  </span>
                                );
                              })}
                            </div>
                          ) : null}
                        </article>
                      ))}
                    </div>
                  ) : (
                    <div className="emptyState">该画像暂无追踪随访记录。</div>
                  )}
                </div>
              ) : detailTab === "sandplay" ? (
                <div className="wbFieldStack" aria-label="沙盘线索脱敏摘要">
                  <div className="wbSoftBand">
                    <p className="wbReviewNotice">
                      {sandplayNotice ||
                        "沙盘内容仅作为表达与访谈线索，不用于诊断或潜意识解释；工作人员视图不展示场景坐标明细与反思原文。"}
                    </p>
                  </div>
                  {sandplayStatus === "loading" || sandplayOwnerId !== activeDetail.id ? (
                    <p className="wbMutedNote">正在读取沙盘线索摘要并记录查阅审计...</p>
                  ) : sandplayStatus === "error" ? (
                    <div className="wbInlineAlert" role="alert">
                      <span>{sandplayError}</span>
                      <button
                        type="button"
                        className="wbGhostBtn"
                        onClick={() => void loadSandplay(activeDetail.id)}
                      >
                        重试
                      </button>
                    </div>
                  ) : sandplay.length > 0 ? (
                    <div className="wbFieldStack">
                      {sandplay.map((entry) => (
                        <article className="wbSoftBand" key={entry.id}>
                          <div className="wbListRowTop">
                            <strong>{entry.task_title}</strong>
                            <div className="wbPillGroup">
                              <span
                                className={
                                  entry.risk_level ? riskPillClass(entry.risk_level) : "wbPill wbPill--neutral"
                                }
                              >
                                关联风险：{entry.risk_level ? RISK_LABELS[entry.risk_level] || entry.risk_level : "未记录"}
                              </span>
                              <span className="wbCharCount wbTabular">{formatFullTime(entry.created_at)}</span>
                            </div>
                          </div>
                          <div className="wbPillGroup" style={{ margin: "6px 0" }}>
                            <span className="wbPill wbPill--neutral wbTabular">象征物 {entry.symbol_count} 个</span>
                            <span className="wbPill wbPill--warn wbTabular">压力线索 {entry.stress_count}</span>
                            <span className="wbPill wbPill--teal wbTabular">支持资源 {entry.resource_count}</span>
                            {Object.entries(entry.category_counts || {})
                              .filter(([k, count]) => k !== "stress" && k !== "resource" && count > 0)
                              .map(([category, count]) => (
                                <span className="wbPill wbPill--neutral wbTabular" key={`${entry.id}-${category}`}>
                                  {CATEGORY_LABELS[category] || category} {count}
                                </span>
                              ))}
                          </div>
                          {entry.observation ? <p className="wbContextExcerpt">{entry.observation}</p> : null}
                          <div className="wbListRowMeta">
                            <span>
                              反思记录：
                              {entry.has_reflection
                                ? `已填写（${entry.reflection_length} 字，原文已脱敏）`
                                : "未填写"}
                            </span>
                            {entry.spatial_spread != null ? (
                              <span className="wbTabular">空间离散参考：{entry.spatial_spread}</span>
                            ) : null}
                          </div>
                        </article>
                      ))}
                    </div>
                  ) : (
                    <div className="emptyState">该画像暂无表达性沙盘记录。</div>
                  )}
                </div>
              ) : (
                <div className="wbFieldStack" aria-label="历史人工复核记录">
                  <div className="wbListRowTop">
                    <p className="wbReviewNotice">
                      历史复核按时间倒序追加留痕，不覆盖学生端原始画像。如需新登记复核，请点击右上角「进入人工复核」。
                    </p>
                    <a className="wbTonalBtn" href={reviewDeepLink}>
                      去登记新复核
                    </a>
                  </div>
                  {reviewsStatus === "loading" || reviewsOwnerId !== activeDetail.id ? (
                    <p className="wbMutedNote">正在读取历史人工复核记录...</p>
                  ) : reviewsStatus === "error" ? (
                    <div className="wbInlineAlert" role="alert">
                      <span>{reviewsError}</span>
                      <button
                        type="button"
                        className="wbGhostBtn"
                        onClick={() => void loadReviews(activeDetail.id, reviewsPage)}
                      >
                        重试
                      </button>
                    </div>
                  ) : (
                    <>
                      <WbAuditTimeline
                        items={reviewTimelineItems}
                        emptyText="该画像尚未录入人工复核记录。"
                      />
                      {reviewsTotal > REVIEW_HISTORY_PAGE_SIZE ? (
                        <WbPaginationBar
                          page={reviewsPage}
                          pageSize={REVIEW_HISTORY_PAGE_SIZE}
                          total={reviewsTotal}
                          hasMore={reviewsHasMore}
                          busy={false}
                          summaryLabel="复核历史分页"
                          onPageChange={(nextPage) => {
                            setReviewsPage(nextPage);
                            void loadReviews(activeDetail.id, nextPage);
                          }}
                        />
                      ) : null}
                    </>
                  )}
                </div>
              )}
            </div>
          ) : (
            <div className="emptyState">从左侧选择一条学生画像查看维度观察、追踪摘要与复核历史。</div>
          )}
        </section>
      </div>
    </section>
  );
}
