// Author: Antigravity | Date: 2026-12-12 | Tool created by Antigravity
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { DetailSection, PageHeader } from "../components/WebUi";
import {
  WbAuditTimeline,
  WbInspectorDrawer,
  WbKpiCard,
  WbPaginationBar,
  WbSegmentedTabs,
  useWorkbenchShortcuts,
  type WbAuditTimelineItem,
  type WbSegmentedOption,
} from "../components/admin/WorkbenchPrimitives";
import { getStoredAuthUser } from "../services/authState";
import { participantApi, researchApi } from "../services/domainApi";
import { formatSafeHomeError } from "../services/safehomeApi";
import { displayActorRole, displayRisk } from "../utils/displayLabels";
import type {
  FeedbackDetailResponse,
  FeedbackEvaluation,
  FeedbackEvaluationHistoryItem,
  FeedbackLedgerSummary,
  FeedbackReviewAction,
  FeedbackStaffCounts,
  FeedbackStaffListItem,
  ResearchStaffDirectoryItem,
  TrainingCard,
} from "../../../../shared/types/api";

type LoadStatus = "idle" | "loading" | "success" | "error";
type RiskFilterValue = "" | "low" | "medium" | "high";

const PAGE_SIZE = 20;
const ADMIN_REFRESH_EVENT = "safehome:admin-refresh";
const ADMIN_COUNTS_REFRESH_EVENT = "safehome:admin-counts-refresh";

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

const SOURCE_TYPE_LABELS: Record<string, string> = {
  instant_feedback: "即时支持性反馈",
  training_recommendation: "训练卡推荐",
  stage_report: "阶段性报告",
  message: "研究者跟进消息",
};

const REASON_CODE_LABELS: Record<string, string> = {
  tone_mismatch: "语气不够贴合",
  content_inaccurate: "内容与处境有偏差",
  felt_judged: "感到被评判或施压",
  too_generic: "过于笼统",
  distressing: "引发情绪不适",
  other: "其他原因",
};

const WORK_ACTION_LABELS: Record<string, string> = {
  claim: "领取处理",
  renew: "续期处理",
  return: "退回队列",
  transfer: "转交处理人",
  start_processing: "进入处理中",
  wait: "等待进一步复核",
  add_note: "补充内部备注",
  complete: "确认已完成复核",
  escalate_supervision: "升级转交督导跟进",
  close: "关闭工单",
  reopen: "重新打开",
};

function mapTagLabel(tag: string): string {
  const key = tag.trim();
  if (!key) return "温和承接";
  if (FEEDBACK_TAG_LABELS[key]) return FEEDBACK_TAG_LABELS[key];
  if (/^[a-z0-9_:-]+$/i.test(key)) return "常规规则主题";
  return key;
}

function mapReasonCodeLabel(code?: string | null): string {
  if (!code) return "";
  return REASON_CODE_LABELS[code] || code;
}

function mapReviewStatusLabel(status?: string | null): string {
  if (status === "pending_review") return "待人工复核";
  if (status === "reviewed") return "已完成复核";
  if (status === "recorded") return "已记录";
  return status || "未记录";
}

function formatDateTime(value?: string | null): string {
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

function displayText(value?: string | number | null): string {
  if (value === undefined || value === null || value === "") return "未填写";
  return String(value);
}

function firstSentenceExcerpt(text?: string | null, maxLen = 78): string {
  if (!text) return "";
  const cleaned = text.replace(/\s+/g, " ").trim();
  if (!cleaned) return "";
  const sentenceEnd = cleaned.search(/[。！？!?]/);
  const first = sentenceEnd > 0 && sentenceEnd < maxLen ? cleaned.slice(0, sentenceEnd + 1) : cleaned;
  return first.length > maxLen ? `${first.slice(0, maxLen)}…` : first;
}

function riskDotClass(level?: string): string {
  if (level === "high") return "wbDot wbDot--high";
  if (level === "medium") return "wbDot wbDot--medium";
  return "wbDot wbDot--low";
}

function riskPillClass(level?: string): string {
  if (level === "high") return "wbPill wbPill--danger";
  if (level === "medium") return "wbPill wbPill--warn";
  return "wbPill wbPill--teal";
}

function createReviewAttemptKey(entryId: string, action: FeedbackReviewAction): string {
  const randomPart =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID().slice(0, 12)
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  return `fb-review-${entryId.slice(-12)}-${action}-${randomPart}`.slice(0, 118);
}

export function FeedbackManagement() {
  const currentUser = getStoredAuthUser();
  const role = currentUser?.role || "";
  const canOpenDiaries = ["admin", "researcher"].includes(role);
  const canOpenReviews = ["admin", "supervisor"].includes(role);
  const canOpenSupervision = ["admin", "supervisor"].includes(role);

  const [status, setStatus] = useState<LoadStatus>("loading");
  const [errorMessage, setErrorMessage] = useState("");
  const [feedback, setFeedback] = useState<FeedbackStaffListItem[]>([]);
  const [totalMatched, setTotalMatched] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [page, setPage] = useState(1);
  const [pendingReviewCount, setPendingReviewCount] = useState(0);
  const [availableScenes, setAvailableScenes] = useState<string[]>([]);
  const [counts, setCounts] = useState<FeedbackStaffCounts>({
    total: 0,
    high_risk: 0,
    medium_risk: 0,
    low_risk: 0,
    uncomfortable_count: 0,
    fit_count: 0,
    evaluated_count: 0,
  });
  const [cards, setCards] = useState<TrainingCard[]>([]);

  const [riskFilter, setRiskFilter] = useState<RiskFilterValue>("");
  const [sceneFilter, setSceneFilter] = useState("");
  const [diaryIdFilter, setDiaryIdFilter] = useState(() => {
    if (typeof window === "undefined") return "";
    return new URLSearchParams(window.location.search).get("diary_id")?.trim() || "";
  });
  const [evaluationFilter, setEvaluationFilter] = useState("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [keywordInput, setKeywordInput] = useState("");
  const [debouncedKeyword, setDebouncedKeyword] = useState("");

  const [selectedId, setSelectedId] = useState(() => {
    if (typeof window === "undefined") return "";
    return new URLSearchParams(window.location.search).get("id")?.trim() || "";
  });
  const [detailStatus, setDetailStatus] = useState<LoadStatus>("idle");
  const [detailError, setDetailError] = useState("");
  const [detail, setDetail] = useState<FeedbackDetailResponse | null>(null);

  const [reviewAction, setReviewAction] = useState<FeedbackReviewAction>("mark_reviewed");
  const [reviewNote, setReviewNote] = useState("");
  const [escalateAssigneeId, setEscalateAssigneeId] = useState("");
  const [staffDirectory, setStaffDirectory] = useState<ResearchStaffDirectoryItem[]>([]);
  const [staffDirectoryLoaded, setStaffDirectoryLoaded] = useState(false);
  const [reviewSubmitting, setReviewSubmitting] = useState(false);
  const [reviewFeedbackMsg, setReviewFeedbackMsg] = useState<{ tone: "ok" | "error"; text: string } | null>(null);

  const [summaryDrawerOpen, setSummaryDrawerOpen] = useState(false);
  const [summaryStatus, setSummaryStatus] = useState<LoadStatus>("idle");
  const [summaryError, setSummaryError] = useState("");
  const [summaryData, setSummaryData] = useState<FeedbackLedgerSummary | null>(null);

  const searchInputRef = useRef<HTMLInputElement>(null);
  const listReqSeqRef = useRef(0);
  const detailReqSeqRef = useRef(0);
  const summaryReqSeqRef = useRef(0);
  const reviewAttemptKeyRef = useRef("");

  const dateRangeInvalid = Boolean(dateFrom && dateTo && dateFrom > dateTo);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedKeyword(keywordInput.trim());
    }, 260);
    return () => window.clearTimeout(timer);
  }, [keywordInput]);

  useEffect(() => {
    let active = true;
    participantApi
      .listCards()
      .then((res) => {
        if (active && res.items?.length) setCards(res.items);
      })
      .catch(() => {
        // Card titles fall back cleanly when catalog is unavailable.
      });
    return () => {
      active = false;
    };
  }, []);

  const cardTitleMap = useMemo(() => {
    const map = new Map<string, string>();
    cards.forEach((card) => {
      if (card.id) map.set(card.id, card.user_facing_title || card.title || card.id);
    });
    return map;
  }, [cards]);

  const loadList = useCallback(
    async (targetPage = page) => {
      if (dateRangeInvalid) return;
      const reqSeq = ++listReqSeqRef.current;
      setStatus("loading");
      setErrorMessage("");
      try {
        const res = await researchApi.listFeedbackResults({
          risk_level: riskFilter || undefined,
          scene: sceneFilter || undefined,
          diary_id: diaryIdFilter || undefined,
          evaluation: evaluationFilter || undefined,
          q: debouncedKeyword || undefined,
          date_from: dateFrom || undefined,
          date_to: dateTo || undefined,
          page: targetPage,
          page_size: PAGE_SIZE,
        });
        if (reqSeq !== listReqSeqRef.current) return;

        const nextItems = res.items || [];
        setFeedback(nextItems);
        setTotalMatched(Number(res.total ?? nextItems.length));
        setHasMore(Boolean(res.has_more));
        if (typeof res.pending_review_count === "number") {
          setPendingReviewCount(res.pending_review_count);
        }
        if (Array.isArray(res.available_scenes)) {
          setAvailableScenes(res.available_scenes);
        }
        if (res.counts) {
          setCounts({
            total: Number(res.counts.total ?? res.total ?? nextItems.length),
            high_risk: Number(res.counts.high_risk ?? 0),
            medium_risk: Number(res.counts.medium_risk ?? 0),
            low_risk: Number(res.counts.low_risk ?? 0),
            uncomfortable_count: Number(res.counts.uncomfortable_count ?? 0),
            fit_count: Number(res.counts.fit_count ?? 0),
            evaluated_count: Number(res.counts.evaluated_count ?? 0),
          });
        }
        setSelectedId((prev) =>
          nextItems.some((item) => item.id === prev) ? prev : nextItems[0]?.id || "",
        );
        setStatus("success");
      } catch (error) {
        if (reqSeq !== listReqSeqRef.current) return;
        setStatus("error");
        setErrorMessage(formatSafeHomeError(error, "支持性反馈列表读取失败，请确认当前账号权限。"));
      }
    },
    [page, riskFilter, sceneFilter, diaryIdFilter, evaluationFilter, debouncedKeyword, dateFrom, dateTo, dateRangeInvalid],
  );

  useEffect(() => {
    void loadList(page);
  }, [loadList, page]);

  const loadDetail = useCallback(async (feedbackId: string) => {
    if (!feedbackId) {
      detailReqSeqRef.current += 1;
      setDetail(null);
      setDetailError("");
      setDetailStatus("idle");
      return;
    }
    const reqSeq = ++detailReqSeqRef.current;
    setDetailStatus("loading");
    setDetailError("");
    try {
      const data = await researchApi.getFeedbackDetail(feedbackId);
      if (reqSeq !== detailReqSeqRef.current) return;
      setDetail(data);
      setDetailStatus("success");
    } catch (error) {
      if (reqSeq !== detailReqSeqRef.current) return;
      setDetail(null);
      setDetailStatus("error");
      setDetailError(formatSafeHomeError(error, "反馈详情读取失败，可能不在授权范围或参与者已撤回研究授权。"));
    }
  }, []);

  useEffect(() => {
    setReviewNote("");
    setReviewAction("mark_reviewed");
    setEscalateAssigneeId("");
    setReviewFeedbackMsg(null);
    reviewAttemptKeyRef.current = "";
    void loadDetail(selectedId);
  }, [selectedId, loadDetail]);

  useEffect(() => {
    const handleGlobalRefresh = () => {
      void loadList(page);
      if (selectedId) void loadDetail(selectedId);
    };
    window.addEventListener(ADMIN_REFRESH_EVENT, handleGlobalRefresh);
    return () => window.removeEventListener(ADMIN_REFRESH_EVENT, handleGlobalRefresh);
  }, [loadList, loadDetail, page, selectedId]);

  useEffect(() => {
    if (reviewAction !== "escalate_supervision" || staffDirectoryLoaded) return;
    let active = true;
    researchApi
      .getResearchStaffDirectory()
      .then((res) => {
        if (!active) return;
        setStaffDirectory(res.items || []);
        setStaffDirectoryLoaded(true);
      })
      .catch(() => {
        if (active) setStaffDirectoryLoaded(true);
      });
    return () => {
      active = false;
    };
  }, [reviewAction, staffDirectoryLoaded]);

  const supervisorCandidates = useMemo(
    () =>
      staffDirectory.filter((member) =>
        ["supervisor", "admin"].includes(String(member.role || "")),
      ),
    [staffDirectory],
  );

  const selectedListItem = useMemo(
    () => feedback.find((item) => item.id === selectedId) ?? null,
    [feedback, selectedId],
  );

  const hasDirtyReviewDraft = Boolean(reviewNote.trim());

  const selectRelativeItem = useCallback(
    (delta: number) => {
      if (!feedback.length || hasDirtyReviewDraft) return;
      const idx = feedback.findIndex((item) => item.id === selectedId);
      const nextIdx =
        idx < 0
          ? 0
          : Math.max(0, Math.min(feedback.length - 1, idx + delta));
      const target = feedback[nextIdx];
      if (target) setSelectedId(target.id);
    },
    [feedback, selectedId, hasDirtyReviewDraft],
  );

  useWorkbenchShortcuts({
    enabled: !summaryDrawerOpen,
    onNext: hasDirtyReviewDraft ? undefined : () => selectRelativeItem(1),
    onPrev: hasDirtyReviewDraft ? undefined : () => selectRelativeItem(-1),
    onFocusSearch: () => {
      searchInputRef.current?.focus();
      searchInputRef.current?.select();
    },
  });

  const diarySequenceMap = useMemo(() => {
    const grouped = new Map<string, FeedbackStaffListItem[]>();
    feedback.forEach((item) => {
      if (!item.diary_id) return;
      const list = grouped.get(item.diary_id) || [];
      list.push(item);
      grouped.set(item.diary_id, list);
    });
    const seq = new Map<string, { index: number; total: number }>();
    grouped.forEach((list) => {
      if (list.length <= 1) return;
      const chronological = [...list].sort((a, b) => a.created_at.localeCompare(b.created_at));
      chronological.forEach((item, idx) => {
        seq.set(item.id, { index: idx + 1, total: list.length });
      });
    });
    return seq;
  }, [feedback]);

  const openSummaryDrawer = useCallback(async () => {
    if (!selectedId) return;
    setSummaryDrawerOpen(true);
    const reqSeq = ++summaryReqSeqRef.current;
    setSummaryStatus("loading");
    setSummaryError("");
    setSummaryData(null);
    try {
      const data = await researchApi.getFeedbackLedgerSummary({ feedback_id: selectedId });
      if (reqSeq !== summaryReqSeqRef.current) return;
      setSummaryData(data);
      setSummaryStatus("success");
    } catch (error) {
      if (reqSeq !== summaryReqSeqRef.current) return;
      setSummaryStatus("error");
      setSummaryError(formatSafeHomeError(error, "参与者历史评价摘要读取失败。"));
    }
  }, [selectedId]);

  const activeEvaluation: FeedbackEvaluationHistoryItem | null = detail?.active_evaluation ?? null;

  async function handleSubmitReview(event: React.FormEvent) {
    event.preventDefault();
    if (!activeEvaluation?.id || reviewSubmitting || !detail?.can_review) return;
    const trimmedNote = reviewNote.trim();
    if (!trimmedNote) {
      setReviewFeedbackMsg({ tone: "error", text: "请填写本次复核处理说明（1 至 1000 字）。" });
      return;
    }
    if (trimmedNote.length > 1000) {
      setReviewFeedbackMsg({ tone: "error", text: "复核处理说明不能超过 1000 字。" });
      return;
    }

    if (!reviewAttemptKeyRef.current) {
      reviewAttemptKeyRef.current = createReviewAttemptKey(activeEvaluation.id, reviewAction);
    }

    setReviewSubmitting(true);
    setReviewFeedbackMsg(null);
    try {
      await researchApi.reviewFeedbackLedgerEntry(activeEvaluation.id, {
        review_action: reviewAction,
        note: trimmedNote,
        assignee_id: reviewAction === "escalate_supervision" && escalateAssigneeId ? escalateAssigneeId : undefined,
        idempotency_key: reviewAttemptKeyRef.current,
      });
      reviewAttemptKeyRef.current = "";
      setReviewNote("");
      setEscalateAssigneeId("");
      setReviewFeedbackMsg({
        tone: "ok",
        text:
          reviewAction === "mark_reviewed"
            ? "已记录人工复核完成，相关不适评价工单状态已同步更新。"
            : "已升级转交督导跟进，评价保持待终核状态并写入处理时间轴。",
      });
      await Promise.all([loadDetail(selectedId), loadList(page)]);
      window.dispatchEvent(new CustomEvent(ADMIN_COUNTS_REFRESH_EVENT));
    } catch (error) {
      setReviewFeedbackMsg({
        tone: "error",
        text: formatSafeHomeError(error, "复核提交失败，请刷新状态后重试。"),
      });
    } finally {
      setReviewSubmitting(false);
    }
  }

  const timelineItems = useMemo<WbAuditTimelineItem[]>(() => {
    const record = detail?.review_record;
    if (!record) return [];
    const entries: Array<{ sortKey: string; item: WbAuditTimelineItem }> = [];
    (record.actions || []).forEach((act) => {
      entries.push({
        sortKey: String(act.created_at || ""),
        item: {
          id: `act-${act.id}`,
          title: WORK_ACTION_LABELS[act.action] || act.action,
          actor: displayActorRole(act.actor_role),
          timestamp: formatCompactTime(act.created_at),
          meta: `状态流转：${act.from_status} -> ${act.to_status}`,
          tone:
            act.action === "complete"
              ? "ok"
              : act.action === "escalate_supervision"
                ? "danger"
                : "neutral",
        },
      });
    });
    (record.notes || []).forEach((note) => {
      entries.push({
        sortKey: String(note.created_at || ""),
        item: {
          id: `note-${note.id}`,
          title: note.note_type === "handling" ? "人工复核说明" : "内部处理备注",
          actor: displayActorRole(note.actor_role),
          timestamp: formatCompactTime(note.created_at),
          detail: note.content,
          tone: note.note_type === "handling" ? "ok" : "neutral",
        },
      });
    });
    return entries
      .sort((a, b) => b.sortKey.localeCompare(a.sortKey))
      .map((entry) => entry.item);
  }, [detail?.review_record]);

  const riskTabOptions = useMemo<WbSegmentedOption<RiskFilterValue>[]>(
    () => [
      { value: "", label: "全部", count: counts.total },
      { value: "low", label: "常规", count: counts.low_risk, tone: "ok" },
      { value: "medium", label: "需关注", count: counts.medium_risk, tone: "warn" },
      { value: "high", label: "高风险", count: counts.high_risk, tone: "danger" },
    ],
    [counts],
  );

  const globalAttentionCount = counts.high_risk + counts.medium_risk;
  const fitRatePercent =
    counts.evaluated_count > 0 ? Math.round((counts.fit_count / counts.evaluated_count) * 100) : 0;
  const hasActiveFilters = Boolean(
    riskFilter || sceneFilter || diaryIdFilter || evaluationFilter || dateFrom || dateTo || keywordInput.trim(),
  );

  function resetFilters() {
    setRiskFilter("");
    setSceneFilter("");
    setDiaryIdFilter("");
    setEvaluationFilter("");
    setDateFrom("");
    setDateTo("");
    setKeywordInput("");
    setDebouncedKeyword("");
    setPage(1);
    if (typeof window !== "undefined" && window.location.search) {
      window.history.replaceState(null, "", "/feedback");
    }
  }

  const displayFeedback = detail?.feedback ?? selectedListItem;
  const detailDiary = detail?.diary ?? null;
  const evalHistory = detail?.evaluation_history ?? [];

  const summaryMaxCount = useMemo(() => {
    if (!summaryData?.evaluation_counts) return 1;
    const vals = Object.values(summaryData.evaluation_counts);
    return Math.max(1, ...vals);
  }, [summaryData]);

  return (
    <section className="dashboardShell recordWorkspacePage" aria-label="支持性反馈工作台">
      <PageHeader className="dashboardHeader">
        <div>
          <h1>支持性反馈记录</h1>
          <p className="summary">
            按服务端权限范围检索系统生成的支持性反馈、核对按需解密的情绪日记原文，并在页内闭环处置参与者标记的不适评价。
          </p>
        </div>
        <div className="dashboardActions">
          <a className="secondaryButton" href="/dashboard">
            返回总览
          </a>
          <button
            className="primaryButton"
            type="button"
            onClick={() => {
              void loadList(page);
              if (selectedId) void loadDetail(selectedId);
            }}
            disabled={status === "loading"}
          >
            {status === "loading" ? "同步中..." : "刷新记录"}
          </button>
        </div>
      </PageHeader>

      {status === "error" && errorMessage ? (
        <div className="wbToast wbToast--error" role="alert">
          <span>{errorMessage}</span>
        </div>
      ) : null}

      <div className="wbKpiStrip wbKpiStrip--4" aria-label="反馈记录核心指标">
        <WbKpiCard
          label="反馈总数"
          value={counts.total}
          meta={`已收到 ${counts.evaluated_count} 条参与者核对`}
          active={!riskFilter && !evaluationFilter}
          onClick={() => {
            setRiskFilter("");
            setEvaluationFilter("");
            setPage(1);
          }}
        />
        <WbKpiCard
          label="需关注 / 高风险"
          value={globalAttentionCount}
          tone={counts.high_risk > 0 ? "danger" : "warn"}
          badge={counts.high_risk > 0 ? `高风险 ${counts.high_risk}` : "平稳"}
          meta={`高风险 ${counts.high_risk} 条，需关注 ${counts.medium_risk} 条`}
          active={riskFilter === "high"}
          onClick={() => {
            setRiskFilter((prev) => (prev === "high" ? "" : "high"));
            setPage(1);
          }}
        />
        <WbKpiCard
          label="待复核不适评价"
          value={pendingReviewCount}
          tone={pendingReviewCount > 0 ? "danger" : "teal"}
          badge={pendingReviewCount > 0 ? "需人工复核" : "已清空"}
          meta={`累计标记不适 ${counts.uncomfortable_count} 条`}
          active={evaluationFilter === "pending_review"}
          onClick={() => {
            setEvaluationFilter((prev) => (prev === "pending_review" ? "" : "pending_review"));
            setPage(1);
          }}
        />
        <WbKpiCard
          label="参与者贴合率"
          value={counts.evaluated_count > 0 ? `${fitRatePercent}%` : "暂无"}
          tone="teal"
          progressPercent={counts.evaluated_count > 0 ? fitRatePercent : undefined}
          meta={
            counts.evaluated_count > 0
              ? `贴合 ${counts.fit_count} 条 / 已核对 ${counts.evaluated_count} 条`
              : "暂未收到参与者核对评价"
          }
          active={evaluationFilter === "matches"}
          onClick={() => {
            setEvaluationFilter((prev) => (prev === "matches" ? "" : "matches"));
            setPage(1);
          }}
        />
      </div>

      <div className="wbToolbar" aria-label="反馈服务端筛选工具栏">
        <WbSegmentedTabs
          ariaLabel="按关注等级筛选"
          layoutId="feedback-risk-tabs"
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

        <select
          className="wbSelect"
          aria-label="按参与者核对评价筛选"
          value={evaluationFilter}
          onChange={(event) => {
            setEvaluationFilter(event.target.value);
            setPage(1);
          }}
        >
          <option value="">全部核对评价</option>
          <option value="pending_review">待人工复核（不适）</option>
          <option value="uncomfortable">全部标记不舒服</option>
          <option value="fit">觉得贴合 / 部分贴合</option>
          <option value="matches">仅觉得贴合</option>
          <option value="partly_matches">仅部分贴合</option>
          <option value="does_not_match">不太贴合</option>
          <option value="none">暂未评价</option>
        </select>

        <div className="wbToolbarGroup" aria-label="按生成日期筛选">
          <input
            type="date"
            className="wbDateInput"
            aria-label="开始日期"
            value={dateFrom}
            onChange={(event) => {
              setDateFrom(event.target.value);
              setPage(1);
            }}
          />
          <span className="wbMutedInline">至</span>
          <input
            type="date"
            className="wbDateInput"
            aria-label="结束日期"
            value={dateTo}
            onChange={(event) => {
              setDateTo(event.target.value);
              setPage(1);
            }}
          />
        </div>

        <div className="wbSearchBox wbRecordSearch">
          <input
            ref={searchInputRef}
            value={keywordInput}
            onChange={(event) => {
              setKeywordInput(event.target.value);
              setPage(1);
            }}
            placeholder="搜索场景、匿名编号 anon_、参与者或反馈内容（快捷键 /）"
            aria-label="服务端关键词检索"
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

        {diaryIdFilter ? (
          <span className="wbPill wbPill--teal wbMono">
            关联情绪记录 {diaryIdFilter.slice(-10)}
          </span>
        ) : null}

        {hasActiveFilters ? (
          <button type="button" className="wbGhostBtn" onClick={resetFilters}>
            重置筛选
          </button>
        ) : null}
      </div>

      {dateRangeInvalid ? (
        <div className="wbToast wbToast--error" role="alert">
          <span>开始日期不能晚于结束日期，请调整后再检索。</span>
        </div>
      ) : null}

      <div className="wbSplitLayout">
        <section className="wbPane" aria-label="反馈记录列表">
          <div className="wbPaneHeader">
            <h2>反馈列表</h2>
            <span className="countBadge wbTabular">
              本页 {feedback.length} 条 / 命中 {totalMatched} 条
            </span>
          </div>

          {feedback.length === 0 ? (
            <div className="emptyState">
              {status === "loading"
                ? "正在从服务端读取支持性反馈记录..."
                : "当前筛选条件下没有可访问的支持性反馈记录。"}
            </div>
          ) : (
            <>
              <div className="wbListScroll" role="list" aria-label="反馈条目">
                {feedback.map((item) => {
                  const isActive = selectedId === item.id;
                  const seq = diarySequenceMap.get(item.id);
                  const evalCode = item.evaluation || undefined;
                  const evalMeta = evalCode ? EVALUATION_META[evalCode] : null;
                  const isPendingDiscomfort =
                    evalCode === "uncomfortable" && item.evaluation_review_status === "pending_review";
                  const isReviewedDiscomfort =
                    evalCode === "uncomfortable" && item.evaluation_review_status === "reviewed";
                  const excerpt =
                    item.diary_excerpt ||
                    firstSentenceExcerpt(item.trigger_summary) ||
                    firstSentenceExcerpt(item.pattern_summary) ||
                    "暂无关联日记摘录";

                  return (
                    <button
                      key={item.id}
                      type="button"
                      className={`workItemRow wbQueueRow${isActive ? " isActive" : ""}`}
                      aria-pressed={isActive}
                      onClick={() => setSelectedId(item.id)}
                    >
                      <div className="wbQueueRowTop">
                        <span className="wbQueueRowTitle">
                          <span className={riskDotClass(item.risk_level)} aria-hidden="true" />
                          <strong>{item.diary_scene || "情绪记录"}</strong>
                          {seq ? (
                            <span className="wbPill wbPill--neutral">
                              第 {seq.index}/{seq.total} 次
                            </span>
                          ) : null}
                        </span>
                        {isPendingDiscomfort ? (
                          <span className="wbPill wbPill--danger">待人工复核</span>
                        ) : isReviewedDiscomfort ? (
                          <span className="wbPill wbPill--teal">不适已复核</span>
                        ) : evalMeta ? (
                          <span className={evalMeta.pillClass}>{evalMeta.label}</span>
                        ) : (
                          <span className={riskPillClass(item.risk_level)}>
                            {displayRisk(item.risk_level)}
                          </span>
                        )}
                      </div>
                      <p className="wbListRowExcerpt">{excerpt}</p>
                      <div className="wbQueueRowMeta">
                        <span>{item.participant_nickname || item.anonymous_id}</span>
                        <span className="wbMono">{item.anonymous_id}</span>
                        <span className="wbTabular">{formatCompactTime(item.created_at)}</span>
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
                busy={status === "loading"}
                onPageChange={(nextPage) => setPage(nextPage)}
                summaryLabel={hasDirtyReviewDraft ? "编辑复核说明中，J/K 切换已暂停" : "支持 J/K 键切换"}
              />
            </>
          )}
        </section>

        <section className="wbPane wbPaneSticky" aria-label="支持性反馈详情与不适复核">
          <div className="wbPaneHeader">
            <h2>反馈详情</h2>
            {displayFeedback ? (
              <div className="wbToolbarGroup">
                <span className={riskPillClass(displayFeedback.risk_level)}>
                  <span className={riskDotClass(displayFeedback.risk_level)} aria-hidden="true" />
                  {displayRisk(displayFeedback.risk_level)}
                </span>
                {activeEvaluation ? (
                  <span className={EVALUATION_META[activeEvaluation.evaluation]?.pillClass || "wbPill wbPill--neutral"}>
                    {EVALUATION_META[activeEvaluation.evaluation]?.label || activeEvaluation.evaluation}
                  </span>
                ) : displayFeedback.evaluation ? (
                  <span className={EVALUATION_META[displayFeedback.evaluation]?.pillClass || "wbPill wbPill--neutral"}>
                    {EVALUATION_META[displayFeedback.evaluation]?.label || displayFeedback.evaluation}
                  </span>
                ) : null}
                <button
                  type="button"
                  className="wbGhostBtn"
                  onClick={() => void openSummaryDrawer()}
                >
                  参与者历史评价摘要
                </button>
              </div>
            ) : null}
          </div>

          {detailError ? (
            <div className="wbToast wbToast--error" role="alert">
              <span>{detailError}</span>
            </div>
          ) : null}

          {!selectedId ? (
            <div className="emptyState">从左侧选择一条支持性反馈查看四段反馈正文、按需解密日记与不适复核台。</div>
          ) : detailStatus === "loading" && !detail ? (
            <div className="emptyState">正在按需读取反馈详情、关联日记与复核记录...</div>
          ) : detailStatus === "error" && !detail ? (
            <div className="emptyState">当前记录无法读取，请切换其他条目或检查参与者授权状态。</div>
          ) : displayFeedback ? (
            <div className="detailContent">
              <DetailSection title="反馈正文与训练建议">
                <DetailRow label="所属场景" value={displayFeedback.diary_scene || "未记录"} />
                <div className="detailRow">
                  <span className="detailLabel">命中主题</span>
                  <span className="detailValue">
                    {displayFeedback.tags.length > 0 ? (
                      <span className="wbPillGroup">
                        {displayFeedback.tags.map((tag) => (
                          <span className="wbPill wbPill--teal" key={tag}>
                            {mapTagLabel(tag)}
                          </span>
                        ))}
                      </span>
                    ) : (
                      <span className="wbPill wbPill--neutral">通用温和承接</span>
                    )}
                  </span>
                </div>
                <DetailRow label="触发点摘要" value={displayFeedback.trigger_summary} />
                <DetailRow label="互动模式" value={displayFeedback.pattern_summary} />
                <DetailRow label="支持性反馈" value={displayFeedback.supportive_feedback} />
                <DetailRow label="替代回应" value={displayFeedback.alternative_response} />
                <div className="detailRow">
                  <span className="detailLabel">推荐训练卡</span>
                  <span className="detailValue">
                    {displayFeedback.risk_level === "high" ? (
                      <span className="wbPill wbPill--danger">
                        高关注记录已转入人工支持流程，不推送普通训练卡
                      </span>
                    ) : displayFeedback.recommended_card_ids?.length ? (
                      <span className="wbPillGroup">
                        {displayFeedback.recommended_card_ids.map((id) => (
                          <span className="wbPill wbPill--teal" key={id}>
                            {cardTitleMap.get(id) || "训练卡练习"}
                          </span>
                        ))}
                      </span>
                    ) : (
                      <span className="wbPill wbPill--neutral">未匹配训练卡</span>
                    )}
                  </span>
                </div>
              </DetailSection>

              <DetailSection title="参与者核对评价与人工复核">
                <DetailRow
                  label="参与者"
                  value={displayFeedback.participant_nickname || displayFeedback.anonymous_id}
                />
                <div className="detailRow">
                  <span className="detailLabel">匿名编号</span>
                  <span className="detailValue wbMono">{displayFeedback.anonymous_id}</span>
                </div>
                <div className="detailRow">
                  <span className="detailLabel">生成时间</span>
                  <span className="detailValue wbTabular">{formatDateTime(displayFeedback.created_at)}</span>
                </div>
                <div className="detailRow">
                  <span className="detailLabel">当前有效评价</span>
                  <span className="detailValue">
                    {activeEvaluation ? (
                      <span className="wbPillGroup">
                        <span
                          className={
                            EVALUATION_META[activeEvaluation.evaluation]?.pillClass || "wbPill wbPill--neutral"
                          }
                        >
                          {EVALUATION_META[activeEvaluation.evaluation]?.label || activeEvaluation.evaluation}
                        </span>
                        <span
                          className={
                            activeEvaluation.review_status === "pending_review"
                              ? "wbPill wbPill--danger"
                              : activeEvaluation.review_status === "reviewed"
                                ? "wbPill wbPill--teal"
                                : "wbPill wbPill--neutral"
                          }
                        >
                          {mapReviewStatusLabel(activeEvaluation.review_status)}
                        </span>
                        {activeEvaluation.stop_reinforcement ? (
                          <span className="wbPill wbPill--warn">已停止强化同类推荐</span>
                        ) : null}
                      </span>
                    ) : (
                      <span className="wbPill wbPill--neutral">暂未收到有效核对评价</span>
                    )}
                  </span>
                </div>
                {activeEvaluation?.reason_code ? (
                  <DetailRow label="不适 / 偏差原因" value={mapReasonCodeLabel(activeEvaluation.reason_code)} />
                ) : null}
                {activeEvaluation?.reason_text ? (
                  <DetailRow label="参与者补充说明" value={activeEvaluation.reason_text} />
                ) : null}

                {activeEvaluation?.evaluation === "uncomfortable" &&
                activeEvaluation.review_status === "pending_review" ? (
                  <div className="wbFeedbackReviewCard" aria-label="不适评价人工复核操作区">
                    <div className="wbFeedbackReviewHead">
                      <strong>不适评价闭环复核</strong>
                      <span className="wbMutedInline">
                        保留参与者真实不适记录，不提供“消除或忽略记录”动作
                      </span>
                    </div>

                    {!detail?.operations_write_enabled || !detail?.can_review ? (
                      <div className="wbReadonlyNotice" role="status">
                        当前处于只读模式（运营写开关未开启或处于展示会话），可查看详情但不可提交复核动作。
                      </div>
                    ) : (
                      <form className="wbComposerBox" onSubmit={(event) => void handleSubmitReview(event)}>
                        <div className="wbActionRowWrap" role="radiogroup" aria-label="选择复核处理方式">
                          <button
                            type="button"
                            role="radio"
                            aria-checked={reviewAction === "mark_reviewed"}
                            className={`wbChoiceChip${reviewAction === "mark_reviewed" ? " isActive" : ""}`}
                            onClick={() => {
                              setReviewAction("mark_reviewed");
                              reviewAttemptKeyRef.current = "";
                            }}
                          >
                            确认已人工复核
                          </button>
                          <button
                            type="button"
                            role="radio"
                            aria-checked={reviewAction === "escalate_supervision"}
                            className={`wbChoiceChip${reviewAction === "escalate_supervision" ? " isActive" : ""}`}
                            onClick={() => {
                              setReviewAction("escalate_supervision");
                              reviewAttemptKeyRef.current = "";
                            }}
                          >
                            升级转交督导跟进
                          </button>
                        </div>

                        {reviewAction === "escalate_supervision" ? (
                          <div className="wbComposerRow">
                            <label className="wbInlineSelectLabel" htmlFor="fb-escalate-assignee">
                              指定接收督导（可选）
                            </label>
                            <select
                              id="fb-escalate-assignee"
                              className="wbSelect"
                              value={escalateAssigneeId}
                              onChange={(event) => {
                                setEscalateAssigneeId(event.target.value);
                                reviewAttemptKeyRef.current = "";
                              }}
                            >
                              <option value="">不指定具体督导，转入待认领督导队列</option>
                              {supervisorCandidates.map((member) => (
                                <option key={member.id} value={member.id}>
                                  {member.nickname || member.id}（{displayActorRole(member.role)}）
                                </option>
                              ))}
                            </select>
                          </div>
                        ) : null}

                        <div className="wbComposerRow">
                          <div className="wbDossierCardHead">
                            <label className="wbInlineSelectLabel" htmlFor="fb-review-note">
                              处理核查说明（必填）
                            </label>
                            <span className="wbMutedInline wbTabular">{reviewNote.trim().length} / 1000</span>
                          </div>
                          <textarea
                            id="fb-review-note"
                            className="wbTextarea"
                            rows={3}
                            maxLength={1000}
                            value={reviewNote}
                            onChange={(event) => {
                              setReviewNote(event.target.value);
                              reviewAttemptKeyRef.current = "";
                            }}
                            placeholder={
                              reviewAction === "mark_reviewed"
                                ? "记录已核对的反馈语境、调整建议或后续跟进要点（不写入公开审计原文）..."
                                : "说明需要督导介入评估的具体要点与建议跟进方向..."
                            }
                          />
                        </div>

                        <div className="wbActionBar">
                          <button
                            type="submit"
                            className="primaryButton"
                            disabled={reviewSubmitting || !reviewNote.trim()}
                          >
                            {reviewSubmitting
                              ? "提交中..."
                              : reviewAction === "mark_reviewed"
                                ? "提交复核完成"
                                : "提交升级转交督导"}
                          </button>
                          {reviewNote.trim() ? (
                            <button
                              type="button"
                              className="wbGhostBtn"
                              disabled={reviewSubmitting}
                              onClick={() => {
                                setReviewNote("");
                                reviewAttemptKeyRef.current = "";
                              }}
                            >
                              清空草稿
                            </button>
                          ) : null}
                        </div>
                      </form>
                    )}

                    {reviewFeedbackMsg ? (
                      <div
                        className={`wbToast ${reviewFeedbackMsg.tone === "error" ? "wbToast--error" : "wbToast--ok"}`}
                        role={reviewFeedbackMsg.tone === "error" ? "alert" : "status"}
                      >
                        <span>{reviewFeedbackMsg.text}</span>
                      </div>
                    ) : null}
                  </div>
                ) : reviewFeedbackMsg ? (
                  <div
                    className={`wbToast ${reviewFeedbackMsg.tone === "error" ? "wbToast--error" : "wbToast--ok"}`}
                    role={reviewFeedbackMsg.tone === "error" ? "alert" : "status"}
                  >
                    <span>{reviewFeedbackMsg.text}</span>
                  </div>
                ) : null}

                {timelineItems.length > 0 ? (
                  <div className="wbFeedbackTimelineBlock">
                    <h3 className="wbDetailSubTitle">复核记录与流转时间轴</h3>
                    <WbAuditTimeline items={timelineItems} emptyText="暂无复核处理记录。" />
                  </div>
                ) : null}

                {evalHistory.length > 1 ||
                evalHistory.some((item) => item.status === "withdrawn" || item.participant_status === "withdrawn") ? (
                  <details className="wbSourceDetails">
                    <summary>展开评价修订与撤回历史（共 {evalHistory.length} 条）</summary>
                    <div className="wbEvalHistoryList">
                      {evalHistory.map((entry) => {
                        const withdrawn =
                          entry.reason_redacted ||
                          entry.status === "withdrawn" ||
                          entry.participant_status === "withdrawn";
                        const meta = EVALUATION_META[entry.evaluation];
                        return (
                          <div key={entry.id} className="wbEvalHistoryItem">
                            <div className="wbDossierCardHead">
                              <span className="wbPillGroup">
                                <span className={meta?.pillClass || "wbPill wbPill--neutral"}>
                                  {meta?.label || entry.evaluation}
                                </span>
                                <span className="wbPill wbPill--neutral">
                                  {entry.status === "active"
                                    ? "当前生效"
                                    : entry.status === "withdrawn"
                                      ? "参与者已撤回"
                                      : "已被修订替代"}
                                </span>
                              </span>
                              <span className="wbMutedInline wbTabular">
                                {formatCompactTime(entry.created_at)}
                              </span>
                            </div>
                            {withdrawn ? (
                              <p className="wbDossierMetaText">参与者已撤回该条评价，原因文本已脱敏隐藏。</p>
                            ) : entry.reason_text ? (
                              <p className="wbDossierBodyText">{entry.reason_text}</p>
                            ) : null}
                          </div>
                        );
                      })}
                    </div>
                  </details>
                ) : null}
              </DetailSection>

              {displayFeedback.diary_id ? (
                <details className="wbSourceDetails" open={Boolean(detailDiary)}>
                  <summary>关联情绪日记原文上下文（按需解密）</summary>
                  {detailDiary ? (
                    <div className="wbDiaryContextBody">
                      <p className="wbDossierBodyText">
                        {detailDiary.event_description || "未填写事件经过"}
                      </p>
                      <div className="wbPillGroup">
                        <span className="wbPill wbPill--neutral">
                          家长情绪：{detailDiary.parent_emotion || "未记录"}
                          {typeof detailDiary.parent_emotion_intensity === "number"
                            ? `（强度 ${detailDiary.parent_emotion_intensity}）`
                            : ""}
                        </span>
                        {detailDiary.child_emotion ? (
                          <span className="wbPill wbPill--neutral">
                            孩子情绪：{detailDiary.child_emotion}
                          </span>
                        ) : null}
                        {detailDiary.event_time ? (
                          <span className="wbPill wbPill--neutral wbTabular">
                            事件时间：{formatCompactTime(detailDiary.event_time)}
                          </span>
                        ) : null}
                      </div>
                      {detailDiary.automatic_thought ? (
                        <p className="wbDossierMetaText">当时脑海念头：{detailDiary.automatic_thought}</p>
                      ) : null}
                      {detailDiary.body_sensation ? (
                        <p className="wbDossierMetaText">身体感受：{detailDiary.body_sensation}</p>
                      ) : null}
                      {detailDiary.behavior ? (
                        <p className="wbDossierMetaText">当时做法：{detailDiary.behavior}</p>
                      ) : null}
                    </div>
                  ) : (
                    <p className="wbDossierMetaText">
                      {detailStatus === "loading"
                        ? "正在按需解密关联情绪日记..."
                        : "未查到对应情绪日记（可能已被参与者删除或未绑定日记）。"}
                    </p>
                  )}
                </details>
              ) : null}

              <div className="wbSoftBand" aria-label="角色感知跟进动作">
                <strong className="wbDetailBlockTitle">跨页跟进动作</strong>
                <p className="wbDossierMetaText">
                  {displayFeedback.risk_level === "high"
                    ? "该记录属于高关注级别，建议结合人工复核队列或督导工作台确认后续人工支持衔接。"
                    : "可在页内直接完成不适评价复核，或根据当前账号权限前往关联页面追踪后续进展。"}
                </p>
                <div className="wbToolbarGroup">
                  {canOpenDiaries && displayFeedback.diary_id ? (
                    <a
                      className="wbTonalBtn"
                      href={`/diaries?id=${encodeURIComponent(displayFeedback.diary_id)}`}
                    >
                      查看原始情绪日记
                    </a>
                  ) : null}
                  {canOpenReviews ? (
                    <a className="secondaryButton" href="/reviews">
                      前往人工复核
                    </a>
                  ) : null}
                  {canOpenSupervision ? (
                    <a className="secondaryButton" href="/supervision">
                      前往督导工作台
                    </a>
                  ) : null}
                  <button
                    type="button"
                    className="wbGhostBtn"
                    onClick={() => void openSummaryDrawer()}
                  >
                    参与者历史评价摘要
                  </button>
                </div>
              </div>

              {detail?.boundary_notice ? (
                <p className="wbMutedNote">{detail.boundary_notice}</p>
              ) : null}
            </div>
          ) : (
            <div className="emptyState">从左侧选择一条记录查看反馈正文、原文上下文与不适复核。</div>
          )}
        </section>
      </div>

      <WbInspectorDrawer
        open={summaryDrawerOpen}
        title="参与者历史评价摘要"
        subtitle={
          summaryData?.anonymous_id
            ? `匿名编号 ${summaryData.anonymous_id}，仅聚合分布不含自由文本原因`
            : "跨来源聚合统计，仅用于共同修订反馈与练习建议"
        }
        onClose={() => setSummaryDrawerOpen(false)}
        width="md"
      >
        {summaryStatus === "loading" ? (
          <div className="emptyState">正在读取参与者历史评价摘要...</div>
        ) : summaryStatus === "error" ? (
          <div className="wbToast wbToast--error" role="alert">
            <span>{summaryError}</span>
          </div>
        ) : summaryData ? (
          <div className="wbDossierBody">
            <div className="wbPillGroup">
              {summaryData.anonymous_id ? (
                <span className="wbPill wbPill--neutral wbMono">{summaryData.anonymous_id}</span>
              ) : null}
              <span className="wbPill wbPill--teal wbTabular">
                有效评价 {summaryData.total_active_count ?? Object.values(summaryData.evaluation_counts).reduce((a, b) => a + b, 0)} 条
              </span>
              <span
                className={
                  summaryData.pending_review_count > 0
                    ? "wbPill wbPill--danger wbTabular"
                    : "wbPill wbPill--neutral wbTabular"
                }
              >
                待人工复核 {summaryData.pending_review_count} 条
              </span>
            </div>

            <div className="wbDossierCard">
              <h3 className="wbDetailSubTitle">有效核对评价分布</h3>
              <div className="wbBarList">
                {(
                  ["matches", "partly_matches", "does_not_match", "uncomfortable"] as FeedbackEvaluation[]
                ).map((key) => {
                  const count = Number(summaryData.evaluation_counts?.[key] ?? 0);
                  const pct = Math.round((count / summaryMaxCount) * 100);
                  return (
                    <div key={key} className="wbBarRow">
                      <div className="wbBarRowHead">
                        <span>{EVALUATION_META[key].label}</span>
                        <strong className="wbTabular">{count} 条</strong>
                      </div>
                      <div className="wbBarTrack" aria-hidden="true">
                        <div
                          className={`wbBarFill${key === "uncomfortable" ? " wbBarFill--danger" : key === "does_not_match" ? " wbBarFill--warn" : ""}`}
                          style={{ width: `${count > 0 ? Math.max(8, pct) : 0}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="wbDossierCard">
              <h3 className="wbDetailSubTitle">评价来源分布</h3>
              {Object.keys(summaryData.source_counts || {}).length > 0 ? (
                <div className="wbPillGroup">
                  {Object.entries(summaryData.source_counts).map(([src, cnt]) => (
                    <span key={src} className="wbPill wbPill--neutral wbTabular">
                      {SOURCE_TYPE_LABELS[src] || src}：{cnt} 条
                    </span>
                  ))}
                </div>
              ) : (
                <p className="wbMutedNote">该参与者暂无当前生效的台账评价记录。</p>
              )}
            </div>

            {(summaryData.legacy_sources?.checkins?.length ||
              summaryData.legacy_sources?.relationship_hypotheses?.length) ? (
              <div className="wbDossierCard">
                <h3 className="wbDetailSubTitle">历史练习与阶段核对参考</h3>
                {summaryData.legacy_sources?.checkins?.length ? (
                  <div className="wbPillGroup">
                    {summaryData.legacy_sources.checkins.map((row, idx) => (
                      <span key={`chk-${idx}`} className="wbPill wbPill--neutral wbTabular">
                        练习反馈 {row.evaluation}：{row.count} 次
                      </span>
                    ))}
                  </div>
                ) : null}
                {summaryData.legacy_sources?.relationship_hypotheses?.length ? (
                  <div className="wbPillGroup">
                    {summaryData.legacy_sources.relationship_hypotheses.map((row, idx) => (
                      <span key={`hyp-${idx}`} className="wbPill wbPill--neutral wbTabular">
                        关系观察 {row.evaluation}：{row.count} 次
                      </span>
                    ))}
                  </div>
                ) : null}
              </div>
            ) : null}

            <p className="wbInsightSummary">{summaryData.boundary_notice}</p>
          </div>
        ) : (
          <div className="emptyState">暂无可展示的评价摘要。</div>
        )}
      </WbInspectorDrawer>
    </section>
  );
}

function DetailRow({ label, value }: { label: string; value?: string | number | null }) {
  return (
    <div className="detailRow">
      <span className="detailLabel">{label}</span>
      <span className="detailValue">{displayText(value)}</span>
    </div>
  );
}
