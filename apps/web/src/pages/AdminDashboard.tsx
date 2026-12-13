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
import { diaryWorkbenchApi, type DiaryExportQuery } from "../services/domains/diaryWorkbenchApi";
import { DomainApiError } from "../services/domains/httpClient";
import { useRecordLocation } from "../services/domains/participantRecords";
import type {
  DiaryWorkbenchCounts,
  DiaryWorkbenchDetailResponse,
  DiaryWorkbenchItem,
  DiaryWorkbenchSummary,
  FeedbackEvaluation,
  RiskLevel,
} from "../../../../shared/types/api";

type LoadStatus = "idle" | "loading" | "success" | "error";
type HasFeedbackFilter = "" | "1" | "0";
type RangeDaysFilter = 0 | 7 | 30;

interface ToastState {
  tone: "ok" | "info" | "error";
  text: string;
}

const PAGE_SIZE = 20;
const MAX_SEARCH_LEN = 60;
const ADMIN_REFRESH_EVENT = "safehome:admin-refresh";

const CARD_TYPES: Record<string, string> = {
  emotion_awareness: "情绪觉察",
  behavior_substitution: "行为替代",
  cognitive_flexibility: "认知灵活性",
  nonjudgmental_response: "非评判回应",
  cbt: "认知行为练习",
  emotion_regulation: "情绪调节",
  self_support: "自我支持",
  expressive_task: "表达练习",
  parent_up: "家长情绪练习",
  parent_support: "家长支持",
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

const FEEDBACK_TAG_LABELS: Record<string, string> = {
  general_support: "通用温和承接",
  writing_general_support: "温和书写承接",
  judgmental_language: "评判性语言",
  high_demand_language: "高要求表达",
  negative_attribution: "负性归因",
  repeated_urging: "反复催促",
  catastrophic_prediction: "灾难化预测",
  parent_repair_attempt: "尝试修复",
  parent_body_alarm: "身体警报",
  student_exam_freeze: "考试卡住",
  perfectionism: "高标准紧绷",
  emotional_overload: "情绪过载",
  repair: "关系修复",
};

const EVALUATION_META: Record<FeedbackEvaluation, { label: string; pillClass: string }> = {
  matches: { label: "觉得贴合", pillClass: "wbPill wbPill--teal" },
  partly_matches: { label: "部分贴合", pillClass: "wbPill wbPill--warn" },
  does_not_match: { label: "不太贴合", pillClass: "wbPill wbPill--warn" },
  uncomfortable: { label: "标记不舒服", pillClass: "wbPill wbPill--danger" },
};

const GOAL_STATUS_LABELS: Record<string, string> = {
  active: "进行中",
  done: "已完成",
  completed: "已完成",
  paused: "已暂停",
};

const BLOCKED_REASON_MESSAGES: Record<string, string> = {
  high_risk_review_active: "该记录存在未关闭的高风险安全复核，已按安全红线暂停自动生成普通支持性反馈与常规训练卡。",
  already_has_feedback: "该情绪记录已生成支持性反馈，无需重复生成。",
  missing_capability: "当前账号为只读查看权限，未授予支持性反馈生成权限。",
};

const RAW_TEXT_PREFIXES = [
  { key: "childReaction", label: "孩子反应", prefix: "孩子反应：" },
  { key: "shortTermResult", label: "短期结果", prefix: "短期结果：" },
  { key: "longTermImpact", label: "长期影响", prefix: "长期影响：" },
] as const;

function parseRawText(value?: string | null) {
  const result: Record<(typeof RAW_TEXT_PREFIXES)[number]["key"], string> = {
    childReaction: "",
    shortTermResult: "",
    longTermImpact: "",
  };
  const extraLines: string[] = [];
  if (!value) return { ...result, extra: "" };

  value
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .forEach((line) => {
      const match = RAW_TEXT_PREFIXES.find((item) => line.startsWith(item.prefix));
      if (match) {
        result[match.key] = line.slice(match.prefix.length).trim();
      } else {
        extraLines.push(line);
      }
    });

  return { ...result, extra: extraLines.join("\n") };
}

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

function isoDateDaysAgo(days: number): string {
  const now = new Date();
  const target = new Date(now.getTime() - (days - 1) * 86400000);
  const year = target.getFullYear();
  const month = String(target.getMonth() + 1).padStart(2, "0");
  const day = String(target.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function intensityTone(value?: number | null): "danger" | "warn" | "teal" | "neutral" {
  if (typeof value !== "number" || Number.isNaN(value)) return "neutral";
  if (value >= 8) return "danger";
  if (value >= 7) return "warn";
  return "teal";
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

function mapTagLabel(tag: string): string {
  const key = tag.trim();
  if (!key) return "温和承接";
  if (FEEDBACK_TAG_LABELS[key]) return FEEDBACK_TAG_LABELS[key];
  if (/^[a-z0-9_:-]+$/i.test(key)) return "规则主题";
  return key;
}

function parseDiaryTargetFromLocation(url: URL): {
  targetId: string;
  anonymousId: string;
  legacyUserId: string;
  goalId: string;
} {
  const pathMatch = url.pathname.match(/^\/diaries\/([^/]+)$/);
  const pathId = pathMatch?.[1] ? decodeURIComponent(pathMatch[1]) : "";
  const queryId = (url.searchParams.get("id") || url.searchParams.get("diary_id") || "").trim();
  return {
    targetId: pathId || queryId,
    anonymousId: (url.searchParams.get("anonymous_id") || "").trim(),
    legacyUserId: (url.searchParams.get("user_id") || "").trim(),
    goalId: (url.searchParams.get("goal_id") || "").trim(),
  };
}

export function AdminDashboard() {
  const { url, navigate } = useRecordLocation();
  const routeParams = useMemo(() => parseDiaryTargetFromLocation(url), [url]);

  const [listStatus, setListStatus] = useState<LoadStatus>("loading");
  const [listError, setListError] = useState("");
  const [items, setItems] = useState<DiaryWorkbenchItem[]>([]);
  const [totalMatched, setTotalMatched] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [page, setPage] = useState(1);
  const [availableScenes, setAvailableScenes] = useState<string[]>([]);
  const [keywordTruncated, setKeywordTruncated] = useState(false);
  const [keywordScanLimit, setKeywordScanLimit] = useState(500);
  const [counts, setCounts] = useState<DiaryWorkbenchCounts>({
    total: 0,
    high_intensity: 0,
    with_child_emotion: 0,
  });
  const [summary, setSummary] = useState<DiaryWorkbenchSummary>({
    active_participants: 0,
    avg_intensity: null,
    high_risk_count: 0,
    medium_risk_count: 0,
    open_review_count: 0,
    with_feedback_count: 0,
  });

  const [riskFilter, setRiskFilter] = useState<RiskLevel | "">("");
  const [sceneFilter, setSceneFilter] = useState("");
  const [highIntensityOnly, setHighIntensityOnly] = useState(false);
  const [hasFeedbackFilter, setHasFeedbackFilter] = useState<HasFeedbackFilter>("");
  const [rangeDays, setRangeDays] = useState<RangeDaysFilter>(0);
  const [keywordInput, setKeywordInput] = useState("");
  const [debouncedKeyword, setDebouncedKeyword] = useState("");

  const [selectedId, setSelectedId] = useState(routeParams.targetId);
  const [detailStatus, setDetailStatus] = useState<LoadStatus>("idle");
  const [detailError, setDetailError] = useState("");
  const [detail, setDetail] = useState<DiaryWorkbenchDetailResponse | null>(null);

  const [generatingId, setGeneratingId] = useState("");
  const [generateError, setGenerateError] = useState("");
  const [canExport, setCanExport] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exportPanelOpen, setExportPanelOpen] = useState(false);
  const [highRiskExportPrompt, setHighRiskExportPrompt] = useState<{
    message: string;
    frozenQuery: DiaryExportQuery;
  } | null>(null);
  const [toast, setToast] = useState<ToastState | null>(null);

  const searchInputRef = useRef<HTMLInputElement>(null);
  const listSeqRef = useRef(0);
  const detailSeqRef = useRef(0);
  const generatingRef = useRef(false);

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
  }, [routeParams.anonymousId, routeParams.legacyUserId, routeParams.goalId]);

  const dateFrom = useMemo(() => (rangeDays > 0 ? isoDateDaysAgo(rangeDays) : ""), [rangeDays]);

  const currentQueryParams = useMemo(
    () => ({
      scene: sceneFilter || undefined,
      high_intensity: highIntensityOnly || undefined,
      risk_level: riskFilter || undefined,
      has_feedback: hasFeedbackFilter || undefined,
      goal_id: routeParams.goalId || undefined,
      anonymous_id: routeParams.anonymousId || undefined,
      user_id: !routeParams.anonymousId && routeParams.legacyUserId ? routeParams.legacyUserId : undefined,
      date_from: dateFrom || undefined,
      q: debouncedKeyword || undefined,
    }),
    [
      dateFrom,
      debouncedKeyword,
      hasFeedbackFilter,
      highIntensityOnly,
      riskFilter,
      routeParams.anonymousId,
      routeParams.goalId,
      routeParams.legacyUserId,
      sceneFilter,
    ],
  );

  const loadList = useCallback(
    async (targetPage = page, preferredId?: string) => {
      const seq = ++listSeqRef.current;
      setListStatus("loading");
      setListError("");
      try {
        const res = await diaryWorkbenchApi.listDiaries({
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
        setKeywordTruncated(Boolean(res.keyword_truncated));
        if (typeof res.keyword_scan_limit === "number") {
          setKeywordScanLimit(res.keyword_scan_limit);
        }
        if (res.counts) {
          setCounts({
            total: Number(res.counts.total ?? 0),
            high_intensity: Number(res.counts.high_intensity ?? 0),
            with_child_emotion: Number(res.counts.with_child_emotion ?? 0),
          });
        }
        if (res.workbench_summary) {
          setSummary({
            active_participants: Number(res.workbench_summary.active_participants ?? 0),
            avg_intensity:
              typeof res.workbench_summary.avg_intensity === "number"
                ? res.workbench_summary.avg_intensity
                : null,
            high_risk_count: Number(res.workbench_summary.high_risk_count ?? 0),
            medium_risk_count: Number(res.workbench_summary.medium_risk_count ?? 0),
            open_review_count: Number(res.workbench_summary.open_review_count ?? 0),
            with_feedback_count: Number(res.workbench_summary.with_feedback_count ?? 0),
          });
        }
        setListStatus("success");

        setSelectedId((prev) => {
          if (preferredId) return preferredId;
          // Strictly preserve deep-linked targetId without falling back to items[0].
          if (routeParams.targetId && prev === routeParams.targetId) return routeParams.targetId;
          if (prev && nextItems.some((item) => item.id === prev)) return prev;
          return nextItems[0]?.id || "";
        });
      } catch (error) {
        if (seq !== listSeqRef.current) return;
        setListStatus("error");
        setListError(formatError(error, "情绪记录列表读取失败，请确认当前账号授权范围。"));
      }
    },
    [currentQueryParams, page, routeParams.targetId],
  );

  const loadDetail = useCallback(async (diaryId: string, options?: { preserveCurrent?: boolean }) => {
    if (!diaryId) {
      detailSeqRef.current += 1;
      setDetail(null);
      setDetailStatus("idle");
      setDetailError("");
      setGenerateError("");
      return;
    }
    const seq = ++detailSeqRef.current;
    if (!options?.preserveCurrent) {
      setDetail(null);
      setDetailStatus("loading");
    }
    setDetailError("");
    setGenerateError("");
    try {
      const data = await diaryWorkbenchApi.getDiaryDetail(diaryId);
      if (seq !== detailSeqRef.current) return;
      setDetail(data);
      setDetailStatus("success");
    } catch (error) {
      if (seq !== detailSeqRef.current) return;
      setDetail(null);
      setDetailStatus("error");
      setDetailError(
        formatError(error, "未找到指定情绪记录，或该参与者已撤回研究同意、不在当前授权范围内。"),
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
      void loadDetail(selectedId);
    }
  }, [loadDetail, loadList, page, selectedId]);

  useEffect(() => {
    const onGlobalRefresh = () => handleRefreshAll();
    window.addEventListener(ADMIN_REFRESH_EVENT, onGlobalRefresh);
    return () => window.removeEventListener(ADMIN_REFRESH_EVENT, onGlobalRefresh);
  }, [handleRefreshAll]);

  function buildLocationWithTarget(nextTargetId: string, overrides?: { anonymousId?: string; clearScope?: boolean }) {
    const sp = new URLSearchParams();
    if (nextTargetId) sp.set("id", nextTargetId);
    if (!overrides?.clearScope) {
      const nextAnon = overrides?.anonymousId !== undefined ? overrides.anonymousId : routeParams.anonymousId;
      if (nextAnon) {
        sp.set("anonymous_id", nextAnon);
      } else if (routeParams.legacyUserId) {
        sp.set("user_id", routeParams.legacyUserId);
      }
      if (routeParams.goalId) {
        sp.set("goal_id", routeParams.goalId);
      }
    }
    const query = sp.toString();
    return query ? `/diaries?${query}` : "/diaries";
  }

  function handleSelectRow(diaryId: string) {
    setSelectedId(diaryId);
    setToast(null);
    navigate(buildLocationWithTarget(diaryId));
  }

  function handleFilterByAnonymousId(anonymousId: string) {
    setPage(1);
    setHighRiskExportPrompt(null);
    setSelectedId("");
    navigate(`/diaries?anonymous_id=${encodeURIComponent(anonymousId)}`);
  }

  function handleResetFilters() {
    setRiskFilter("");
    setSceneFilter("");
    setHighIntensityOnly(false);
    setHasFeedbackFilter("");
    setRangeDays(0);
    setKeywordInput("");
    setDebouncedKeyword("");
    setPage(1);
    setHighRiskExportPrompt(null);
    setSelectedId("");
    navigate("/diaries");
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

  async function handleGenerateFeedback() {
    if (!detail || !detail.can_generate_feedback || generatingRef.current) return;
    const diaryId = detail.diary.id;
    generatingRef.current = true;
    setGeneratingId(diaryId);
    setGenerateError("");
    try {
      await diaryWorkbenchApi.generateDiaryFeedback(diaryId);
      await Promise.all([loadDetail(diaryId, { preserveCurrent: true }), loadList(page, diaryId)]);
      setToast({ tone: "ok", text: "已生成支持性反馈并同步刷新推荐训练卡与安全分流状态。" });
    } catch (error) {
      setGenerateError(formatError(error, "生成结果未确认，请先刷新记录详情核对是否已存在反馈。"));
    } finally {
      generatingRef.current = false;
      setGeneratingId("");
    }
  }

  async function executeExport(query: DiaryExportQuery) {
    if (!canExport || exporting) return;
    setExporting(true);
    setToast(null);
    try {
      const { blob, filename } = await diaryWorkbenchApi.downloadDiaryExport(query);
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
        text: "已开始下载当前筛选范围内的去标识脱敏 CSV（仅含文本长度，不含自由文本原文）。",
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
            "本次筛选命中的情绪记录包含高风险或需安全复核条目，请确认仅用于已授权研究后再继续导出。",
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

  const currentExportQuery = useMemo<DiaryExportQuery>(
    () => ({
      scene: sceneFilter || undefined,
      high_intensity: highIntensityOnly || undefined,
      risk_level: riskFilter || undefined,
      has_feedback: hasFeedbackFilter || undefined,
      goal_id: routeParams.goalId || undefined,
      anonymous_id: routeParams.anonymousId || undefined,
      user_id: !routeParams.anonymousId && routeParams.legacyUserId ? routeParams.legacyUserId : undefined,
      date_from: dateFrom || undefined,
    }),
    [
      dateFrom,
      hasFeedbackFilter,
      highIntensityOnly,
      riskFilter,
      routeParams.anonymousId,
      routeParams.goalId,
      routeParams.legacyUserId,
      sceneFilter,
    ],
  );

  const lowRiskCount = Math.max(
    0,
    counts.total - summary.high_risk_count - summary.medium_risk_count,
  );
  const attentionTotal = summary.high_risk_count + summary.medium_risk_count;
  const highIntensityPercent =
    counts.total > 0 ? Math.round((counts.high_intensity / counts.total) * 100) : 0;
  const feedbackCoveragePercent =
    counts.total > 0 ? Math.round((summary.with_feedback_count / counts.total) * 100) : 0;

  const riskTabOptions = useMemo<ReadonlyArray<WbSegmentedOption<RiskLevel | "">>>(
    () => [
      { value: "", label: "全部", count: counts.total },
      {
        value: "high",
        label: "高风险",
        count: summary.high_risk_count,
        tone: summary.high_risk_count > 0 ? "danger" : "neutral",
      },
      {
        value: "medium",
        label: "需关注",
        count: summary.medium_risk_count,
        tone: summary.medium_risk_count > 0 ? "warn" : "neutral",
      },
      { value: "low", label: "常规", count: lowRiskCount, tone: "ok" },
    ],
    [counts.total, lowRiskCount, summary.high_risk_count, summary.medium_risk_count],
  );

  const hasActiveFilters = Boolean(
    riskFilter ||
      sceneFilter ||
      highIntensityOnly ||
      hasFeedbackFilter ||
      rangeDays > 0 ||
      keywordInput.trim() ||
      routeParams.anonymousId ||
      routeParams.legacyUserId ||
      routeParams.goalId,
  );

  const activeDetail = detail && detail.diary.id === selectedId ? detail : null;
  const activeDiary = activeDetail?.diary ?? null;
  const parsedRaw = useMemo(() => parseRawText(activeDiary?.raw_text), [activeDiary?.raw_text]);

  const structuredFields = useMemo(() => {
    if (!activeDiary) return [];
    const childEmotionText = [
      activeDiary.child_emotion,
      typeof activeDiary.child_emotion_intensity === "number"
        ? `强度 ${activeDiary.child_emotion_intensity}/10`
        : "",
    ]
      .filter(Boolean)
      .join("，");
    return [
      ["孩子情绪", childEmotionText],
      ["当时的想法", activeDiary.automatic_thought || ""],
      ["身体感受", activeDiary.body_sensation || ""],
      ["说了什么 / 做了什么", activeDiary.behavior || ""],
      ["孩子反应", parsedRaw.childReaction],
      ["短期结果", parsedRaw.shortTermResult],
      ["长期影响", parsedRaw.longTermImpact],
      ["补充说明", parsedRaw.extra],
    ] as ReadonlyArray<readonly [string, string]>;
  }, [activeDiary, parsedRaw]);

  const filledFields = structuredFields.filter(([, value]) => Boolean(value.trim()));
  const missingFieldLabels = structuredFields
    .filter(([, value]) => !value.trim())
    .map(([label]) => label);

  const exportFilterSummary = useMemo(() => {
    const parts: string[] = [];
    if (riskFilter) parts.push(`风险等级：${RISK_LABELS[riskFilter] || riskFilter}`);
    if (sceneFilter) parts.push(`场景：${sceneFilter}`);
    if (highIntensityOnly) parts.push("高强度 ≥ 7");
    if (hasFeedbackFilter === "1") parts.push("仅已有反馈");
    if (hasFeedbackFilter === "0") parts.push("仅待生成反馈");
    if (rangeDays > 0) parts.push(`近 ${rangeDays} 天`);
    if (routeParams.anonymousId) parts.push(`参与者 ${routeParams.anonymousId}`);
    if (routeParams.goalId) parts.push(`关联目标 ${routeParams.goalId.slice(-8)}`);
    return parts.length ? parts.join(" / ") : "全部已授权情绪记录";
  }, [
    hasFeedbackFilter,
    highIntensityOnly,
    rangeDays,
    riskFilter,
    routeParams.anonymousId,
    routeParams.goalId,
    sceneFilter,
  ]);

  return (
    <section className="dashboardShell recordWorkspacePage" aria-label="情绪记录管理">
      <PageHeader className="dashboardHeader">
        <div>
          <h1>情绪记录管理</h1>
          <p className="summary">
            按服务端授权范围查阅去标识化的情绪事件、安全复核分流状态与支持性反馈闭环。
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
            <strong className="wbDetailBlockTitle">准备导出脱敏情绪记录 CSV</strong>
            <p>
              当前筛选范围：{exportFilterSummary}。导出文件使用去标识编号且仅输出文本长度，不包含情绪记录自由文本原文；若命中高风险或需安全复核条目，系统将要求二次确认。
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
            <strong>需二次确认：当前导出范围包含高风险或待复核情绪记录</strong>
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

      <div className="wbKpiStrip wbKpiStrip--4" role="region" aria-label="情绪记录概览指标">
        <WbKpiCard
          label="授权范围记录"
          value={counts.total}
          meta={`活跃参与者 ${summary.active_participants} 人`}
          badge="去标识视图"
          tone="default"
          active={!hasActiveFilters}
          onClick={handleResetFilters}
        />
        <WbKpiCard
          label="高强度记录 (≥ 7)"
          value={counts.high_intensity}
          meta={`占比 ${highIntensityPercent}%，平均强度 ${summary.avg_intensity !== null ? summary.avg_intensity.toFixed(1) : "—"}`}
          badge={`${highIntensityPercent}%`}
          tone={counts.high_intensity > 0 ? "warn" : "default"}
          progressPercent={highIntensityPercent}
          active={highIntensityOnly}
          onClick={() => {
            setHighIntensityOnly((prev) => !prev);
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
          label="支持性反馈覆盖"
          value={summary.with_feedback_count}
          meta={`覆盖率 ${feedbackCoveragePercent}%，含孩子情绪 ${counts.with_child_emotion}`}
          badge={`${feedbackCoveragePercent}%`}
          tone="teal"
          progressPercent={feedbackCoveragePercent}
          active={hasFeedbackFilter === "1"}
          onClick={() => {
            setHasFeedbackFilter((prev) => (prev === "1" ? "" : "1"));
            setPage(1);
          }}
        />
      </div>

      <div className="wbToolbar" role="region" aria-label="情绪记录筛选工具栏">
        <WbSegmentedTabs
          ariaLabel="按安全风险分级筛选"
          layoutId="diaries-risk-tabs"
          compact
          options={riskTabOptions}
          value={riskFilter}
          onChange={(next) => {
            setRiskFilter(next);
            setPage(1);
          }}
        />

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

        <button
          type="button"
          className="wbToggleChip"
          aria-pressed={highIntensityOnly}
          onClick={() => {
            setHighIntensityOnly((prev) => !prev);
            setPage(1);
          }}
        >
          高强度 ≥ 7
        </button>

        <select
          className="wbSelect"
          aria-label="按支持性反馈状态筛选"
          value={hasFeedbackFilter}
          onChange={(event) => {
            setHasFeedbackFilter(event.target.value as HasFeedbackFilter);
            setPage(1);
          }}
        >
          <option value="">全部反馈状态</option>
          <option value="1">已生成反馈</option>
          <option value="0">待生成反馈</option>
        </select>

        <select
          className="wbSelect"
          aria-label="按时间范围筛选"
          value={rangeDays}
          onChange={(event) => {
            setRangeDays(Number(event.target.value) as RangeDaysFilter);
            setPage(1);
          }}
        >
          <option value={0}>全部时间</option>
          <option value={7}>近 7 天</option>
          <option value={30}>近 30 天</option>
        </select>

        <div className="wbSearchBox wbRecordSearch">
          <input
            ref={searchInputRef}
            aria-label="服务端搜索情绪记录"
            placeholder="搜索场景、情绪、匿名编号 anon_ 或文本（快捷键 /）"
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
          <span className="wbPill wbPill--neutral wbMono">目标 {routeParams.goalId.slice(-8)}</span>
        ) : null}

        {hasActiveFilters ? (
          <button type="button" className="wbGhostBtn" onClick={handleResetFilters}>
            重置筛选
          </button>
        ) : null}
      </div>

      {keywordTruncated ? (
        <div className="wbReadonlyNotice" role="status">
          当前关键词检索覆盖最新 {keywordScanLimit} 条候选记录，建议叠加场景、时间范围或风险分级进一步精确查找。
        </div>
      ) : null}

      <div className="wbSplitLayout wbRecordSplit">
        <section className="wbPane" aria-label="情绪记录队列">
          <div className="wbPaneHeader">
            <h2>情绪记录队列</h2>
            <span className="countBadge wbTabular">
              本页 {items.length} / 命中 {totalMatched} 条
            </span>
          </div>

          {items.length === 0 ? (
            <div className="emptyState">
              {listStatus === "loading"
                ? "正在从服务端读取脱敏情绪记录..."
                : "当前筛选条件下没有可访问的情绪记录。"}
            </div>
          ) : (
            <>
              <div className="wbListScroll" role="list" aria-label="情绪记录列表">
                {items.map((diary) => {
                  const isActive = selectedId === diary.id;
                  return (
                    <button
                      key={diary.id}
                      type="button"
                      role="listitem"
                      aria-pressed={isActive}
                      className={`workItemRow wbQueueRow${isActive ? " isActive" : ""}`}
                      onClick={() => handleSelectRow(diary.id)}
                    >
                      <div className="wbListRowTop">
                        <span className="wbMono">{diary.anonymous_id}</span>
                        <span className="wbPillGroup">
                          <span className={riskPillClass(diary.risk_level)}>
                            <span className={riskDotClass(diary.risk_level)} aria-hidden="true" />
                            {RISK_LABELS[diary.risk_level] || "常规"}
                          </span>
                          <span className={`wbPill wbPill--${intensityTone(diary.parent_emotion_intensity)}`}>
                            {diary.parent_emotion}{" "}
                            {typeof diary.parent_emotion_intensity === "number"
                              ? `${diary.parent_emotion_intensity}/10`
                              : "—"}
                          </span>
                        </span>
                      </div>
                      <strong className="wbListRowTitle">{diary.scene || "未标场景"}</strong>
                      <span className="wbListRowExcerpt">
                        {diary.event_excerpt || "暂无事件摘要"}
                      </span>
                      <div className="wbListRowTop">
                        <span className="wbListRowMeta wbTabular">
                          {formatCompactTime(diary.created_at)}
                        </span>
                        <span className="wbPillGroup">
                          {diary.open_review ? (
                            <span className="wbPill wbPill--danger">安全复核待处置</span>
                          ) : null}
                          <span className={`wbPill wbPill--${diary.has_feedback ? "teal" : "neutral"}`}>
                            {diary.has_feedback ? "已有反馈" : "待生成反馈"}
                          </span>
                          {diary.identifiers_masked > 0 ? (
                            <span className="wbPill wbPill--neutral">
                              已脱敏 {diary.identifiers_masked} 处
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

        <section className="wbPane" aria-label="情绪记录详情与安全闭环">
          <div className="wbPaneHeader">
            <h2>记录详情</h2>
            {activeDiary ? (
              <span className="wbListRowMeta wbTabular">
                提交于 {formatFullTime(activeDiary.created_at)}
              </span>
            ) : null}
          </div>

          {detailStatus === "loading" ? (
            <div className="emptyState" role="status">
              正在读取脱敏情绪记录详情与关联安全状态...
            </div>
          ) : detailStatus === "error" ? (
            <div className="wbDetailBlock">
              <div className="wbToast wbToast--error" role="alert">
                <span>{detailError}</span>
              </div>
              <div className="wbPillGroup">
                <button type="button" className="wbGhostBtn" onClick={handleResetFilters}>
                  返回全部情绪记录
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
          ) : activeDetail && activeDiary ? (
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
                  <span className="wbPill wbPill--neutral wbMono">{activeDiary.anonymous_id}</span>
                  <span className="wbPill wbPill--neutral">{activeDiary.scene || "未标场景"}</span>
                  <span className={`wbPill wbPill--${intensityTone(activeDiary.parent_emotion_intensity)}`}>
                    家长情绪：{activeDiary.parent_emotion}{" "}
                    {typeof activeDiary.parent_emotion_intensity === "number"
                      ? `${activeDiary.parent_emotion_intensity}/10`
                      : "未评分"}
                  </span>
                  <span className={riskPillClass(activeDetail.risk_summary.risk_level)}>
                    风险分级：{RISK_LABELS[activeDetail.risk_summary.risk_level] || "常规"}
                  </span>
                  {activeDiary.identifiers_masked > 0 ? (
                    <span className="wbPill wbPill--teal">
                      已自动遮盖 {activeDiary.identifiers_masked} 处隐私标识
                    </span>
                  ) : null}
                </div>
                <p>{activeDiary.event_description}</p>
                {activeDiary.event_time ? (
                  <span className="wbListRowMeta wbTabular">
                    事件发生时间：{formatFullTime(activeDiary.event_time)}
                  </span>
                ) : null}
              </div>

              <div className="wbPillGroup">
                <button
                  type="button"
                  className="wbTonalBtn wbMono"
                  onClick={() => handleFilterByAnonymousId(activeDiary.anonymous_id)}
                >
                  只看 {activeDiary.anonymous_id} 的记录
                </button>
                {activeDetail.linked_goal ? (
                  <a
                    className="wbTonalBtn"
                    href={`/goals?id=${encodeURIComponent(activeDetail.linked_goal.id)}`}
                  >
                    查看关联目标（{GOAL_STATUS_LABELS[activeDetail.linked_goal.status] || activeDetail.linked_goal.status}）
                  </a>
                ) : null}
                {activeDetail.latest_feedback ? (
                  <a
                    className="wbTonalBtn"
                    href={`/feedback?diary_id=${encodeURIComponent(activeDiary.id)}`}
                  >
                    在支持性反馈页查看（{activeDetail.feedback_count} 条）
                  </a>
                ) : null}
              </div>

              <DetailSection title="事件与认知反应链（已去标识）">
                {filledFields.length > 0 ? (
                  filledFields.map(([label, value]) => (
                    <div className="detailRow" key={label}>
                      <span className="detailLabel">{label}</span>
                      <span className="detailValue">{value}</span>
                    </div>
                  ))
                ) : (
                  <p className="wbMutedNote">该条记录仅填写了核心场景与事件描述。</p>
                )}
                {missingFieldLabels.length > 0 ? (
                  <p className="wbMutedNote">未补充选填字段：{missingFieldLabels.join("、")}</p>
                ) : null}
              </DetailSection>

              {activeDetail.linked_goal ? (
                <DetailSection title="关联练习目标摘要">
                  <div className="detailRow">
                    <span className="detailLabel">目标场景</span>
                    <span className="detailValue">{activeDetail.linked_goal.scene || "未标场景"}</span>
                  </div>
                  <div className="detailRow">
                    <span className="detailLabel">目标状态</span>
                    <span className="detailValue">
                      {GOAL_STATUS_LABELS[activeDetail.linked_goal.status] ||
                        activeDetail.linked_goal.status}
                    </span>
                  </div>
                  <div className="detailRow">
                    <span className="detailLabel">目标内容</span>
                    <span className="detailValue">{activeDetail.linked_goal.smart_goal_excerpt}</span>
                  </div>
                </DetailSection>
              ) : null}

              <DetailSection title="支持性反馈与实际推荐训练卡">
                {generateError ? (
                  <div className="wbToast wbToast--error" role="alert">
                    <span>{generateError}</span>
                  </div>
                ) : null}

                {activeDetail.latest_feedback ? (
                  <div className="wbDetailBlock">
                    <div className="wbPillGroup">
                      <span className={riskPillClass(activeDetail.latest_feedback.risk_level)}>
                        反馈风险：{RISK_LABELS[activeDetail.latest_feedback.risk_level] || "常规"}
                      </span>
                      {activeDetail.latest_feedback.evaluation &&
                      EVALUATION_META[activeDetail.latest_feedback.evaluation] ? (
                        <span
                          className={
                            EVALUATION_META[activeDetail.latest_feedback.evaluation].pillClass
                          }
                        >
                          参与者评价：
                          {EVALUATION_META[activeDetail.latest_feedback.evaluation].label}
                        </span>
                      ) : (
                        <span className="wbPill wbPill--neutral">参与者尚未评价</span>
                      )}
                      {activeDetail.latest_feedback.tags.map((tag) => (
                        <span key={tag} className="wbPill wbPill--neutral">
                          {mapTagLabel(tag)}
                        </span>
                      ))}
                    </div>

                    {activeDetail.latest_feedback.trigger_summary ? (
                      <div className="detailRow">
                        <span className="detailLabel">触发线索</span>
                        <span className="detailValue">
                          {activeDetail.latest_feedback.trigger_summary}
                        </span>
                      </div>
                    ) : null}
                    {activeDetail.latest_feedback.pattern_summary ? (
                      <div className="detailRow">
                        <span className="detailLabel">互动模式</span>
                        <span className="detailValue">
                          {activeDetail.latest_feedback.pattern_summary}
                        </span>
                      </div>
                    ) : null}
                    <p>{activeDetail.latest_feedback.supportive_feedback}</p>
                    {activeDetail.latest_feedback.alternative_response ? (
                      <p className="wbMutedNote">
                        可尝试替代回应：{activeDetail.latest_feedback.alternative_response}
                      </p>
                    ) : null}

                    {activeDetail.latest_feedback.risk_level === "high" ? (
                      <div className="wbReadonlyNotice">
                        该反馈触发高风险安全响应，已按规则清空常规训练卡推荐，请优先关注人工安全复核进展。
                      </div>
                    ) : activeDetail.latest_feedback.recommended_cards.length > 0 ? (
                      <div className="wbPillGroup">
                        {activeDetail.latest_feedback.recommended_cards.map((card) => (
                          <span key={card.id} className="wbPill wbPill--teal">
                            {CARD_TYPES[card.type] || "支持性练习"} / {card.title}
                            {typeof card.duration_minutes === "number"
                              ? ` (${card.duration_minutes} 分钟)`
                              : ""}
                          </span>
                        ))}
                      </div>
                    ) : (
                      <p className="wbMutedNote">本次反馈未附带训练卡推荐。</p>
                    )}

                    <span className="wbListRowMeta wbTabular">
                      最新反馈生成于 {formatFullTime(activeDetail.latest_feedback.created_at)}
                      {activeDetail.feedback_count > 1
                        ? `（该记录共有 ${activeDetail.feedback_count} 次历史反馈）`
                        : ""}
                    </span>
                  </div>
                ) : activeDetail.can_generate_feedback ? (
                  <div className="wbDetailBlock">
                    <p className="wbMutedNote">
                      该情绪记录尚未生成支持性反馈。点击下方按钮将基于服务端解密记录生成支持性反馈并落库。
                    </p>
                    <div className="wbPillGroup">
                      <button
                        type="button"
                        className="primaryButton"
                        disabled={Boolean(generatingId)}
                        onClick={() => void handleGenerateFeedback()}
                      >
                        {generatingId === activeDiary.id ? "生成中..." : "生成支持性反馈与推荐"}
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="wbReadonlyNotice">
                    {BLOCKED_REASON_MESSAGES[activeDetail.generate_feedback_blocked_reason || ""] ||
                      "当前记录暂不可自动生成支持性反馈。"}
                  </div>
                )}
              </DetailSection>
            </div>
          ) : (
            <div className="emptyState">从左侧队列选择一条情绪记录，查看去标识详情与安全反馈闭环。</div>
          )}
        </section>
      </div>
    </section>
  );
}
