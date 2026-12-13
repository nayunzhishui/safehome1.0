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
import { getStoredAuthUser } from "../services/authState";
import { governanceApi, participantApi } from "../services/domainApi";
import { SafeHomeApiError, formatSafeHomeError } from "../services/safehomeApi";
import type {
  ProfileResultsCounts,
  ProfileReview,
  ProfileReviewInput,
  ProfileReviewStatus,
  ProfileReviewStatusGroup,
  RiskReviewCounts,
  RiskReviewDetailResponse,
  RiskReviewInput,
  RiskReviewRecord,
  RiskReviewStatus,
  RiskReviewStatusGroup,
  RiskReviewTimelineItem,
  StudentProfileRecord,
} from "../../../../shared/types/api";

type ReviewTab = "risk" | "profile";
type LoadStatus = "idle" | "loading" | "success" | "error";
type RiskGroupFilter = "" | RiskReviewStatusGroup;
type ProfileGroupFilter = "" | ProfileReviewStatusGroup;
type RiskSortOption = "default" | "due_asc" | "newest";

interface ToastState {
  tone: "ok" | "error" | "info";
  text: string;
}

interface RiskReviewDraft {
  review_status: RiskReviewStatus;
  review_note: string;
  action_taken: string;
  closed_reason: string;
  baseVersion: number;
  dirty: boolean;
}

interface ProfileReviewDraft {
  review_status: ProfileReviewStatus;
  review_decision: string;
  action_summary: string;
  note: string;
  visible_to_student: boolean;
  baseLatestReviewId: string;
  dirty: boolean;
}

const PAGE_SIZE = 20;
const PROFILE_HISTORY_PAGE_SIZE = 10;
const MAX_ACTION_LEN = 500;
const MAX_NOTE_LEN = 2000;
const MAX_DECISION_LEN = 500;
const MAX_CLOSED_REASON_LEN = 500;
const ADMIN_REFRESH_EVENT = "safehome:admin-refresh";
const ADMIN_COUNTS_REFRESH_EVENT = "safehome:admin-counts-refresh";

const SOURCE_TYPE_LABELS: Record<string, string> = {
  diary: "情绪记录",
  feedback: "支持性反馈",
  supervision: "人工支持请求",
  student_profile: "测评画像",
  assessment: "测评记录",
  goal: "练习目标",
  checkin: "练习打卡",
};

const SOURCE_LINK_LABELS: Record<string, string> = {
  diary: "查看原始情绪记录",
  feedback: "前往支持性反馈",
  supervision: "前往督导工作台",
  student_profile: "查看完整测评画像",
};

const RISK_STATUS_LABELS: Record<string, string> = {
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

const RISK_ACTION_TEMPLATES: ReadonlyArray<{ label: string; text: string }> = [
  {
    label: "核对摘录并确认等级",
    text: "已核对触发记录脱敏摘录与上下文，确认当前安全风险分级并记录处置意见。",
  },
  {
    label: "安排督导持续跟进",
    text: "已同步督导团队安排后续人工回访与安全状态确认，持续追踪近况。",
  },
  {
    label: "指引危机支持与线下转介",
    text: "已核查紧急安全信号，建议尽快对接线下三甲精神心理科或紧急求助渠道（12356 / 120 / 110 / 12338）。",
  },
];

const PROFILE_DECISION_TEMPLATES: ReadonlyArray<{ label: string; text: string }> = [
  {
    label: "维持支持性反馈",
    text: "维持当前支持性画像反馈，建议常规观察并在下一轮测评复核变化。",
  },
  {
    label: "低置信度需后续再评",
    text: "该画像置信度偏低，已人工核查量表与文本特征，建议结合下一轮记录综合评估。",
  },
  {
    label: "高关注同步督导",
    text: "已确认该画像属于高关注对象，已同步督导团队重点留意后续支持需求。",
  },
];

function isConflictError(error: unknown): boolean {
  if (error instanceof SafeHomeApiError) {
    return (
      error.status === 409 &&
      (error.code === "state_conflict" ||
        error.code === "idempotency_state_conflict" ||
        error.code === "invalid_status_transition")
    );
  }
  return false;
}

function createAttemptKey(prefix: string, id: string): string {
  const randomPart =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID().slice(0, 12)
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  return `rev-${prefix}-${id.slice(-12)}-${randomPart}`.slice(0, 118);
}

function readInitialRouteParams(): { tab: ReviewTab | ""; id: string } {
  if (typeof window === "undefined") return { tab: "", id: "" };
  try {
    const params = new URLSearchParams(window.location.search);
    const rawTab = (params.get("tab") || "").trim().toLowerCase();
    const tab: ReviewTab | "" = rawTab === "risk" || rawTab === "profile" ? rawTab : "";
    const id = (tab === "profile" ? params.get("profile_id") || params.get("id") || "" : params.get("id") || "").trim();
    return { tab, id };
  } catch {
    return { tab: "", id: "" };
  }
}

function riskText(level?: string | null): string {
  if (level === "high") return "高风险";
  if (level === "medium") return "需关注";
  return "常规";
}

function riskDotClass(level?: string | null): string {
  if (level === "high") return "wbDot wbDot--high";
  if (level === "medium") return "wbDot wbDot--medium";
  return "wbDot wbDot--low";
}

function riskPillClass(level?: string | null): string {
  if (level === "high") return "wbPill wbPill--danger";
  if (level === "medium") return "wbPill wbPill--warn";
  return "wbPill wbPill--teal";
}

function riskStatusPillClass(status?: string | null): string {
  if (status === "priority_review") return "wbPill wbPill--danger";
  if (status === "pending" || status === "follow_up_needed") return "wbPill wbPill--warn";
  if (status === "reviewed" || status === "transferred") return "wbPill wbPill--teal";
  return "wbPill wbPill--neutral";
}

function profileStatusPillClass(status?: string | null): string {
  if (status === "escalated") return "wbPill wbPill--danger";
  if (status === "pending" || status === "in_progress") return "wbPill wbPill--warn";
  if (status === "reviewed") return "wbPill wbPill--teal";
  return "wbPill wbPill--neutral";
}

function priorityPillMeta(priority?: string | null): { label: string; className: string } | null {
  if (priority === "urgent") return { label: "紧急优先", className: "wbPill wbPill--danger" };
  if (priority === "high") return { label: "高优先", className: "wbPill wbPill--warn" };
  return null;
}

function confidenceText(value?: number | null): string {
  if (value === undefined || value === null || Number.isNaN(Number(value))) return "未计算";
  return `${Math.round(Number(value) * 100)}%`;
}

function profileReviewStatusText(status?: string | null): string {
  if (status === "in_progress") return "复核中";
  if (status === "reviewed") return "已复核";
  if (status === "escalated") return "已升级";
  if (status === "closed") return "已关闭";
  return "待复核";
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

function resolveRiskSlaPill(item: RiskReviewRecord): { label: string; className: string } | null {
  if (item.review_status === "closed" || item.review_status === "reviewed" || item.review_status === "transferred") {
    return null;
  }
  if (item.review_status === "follow_up_needed") {
    return { label: "持续跟进中", className: "wbPill wbPill--warn" };
  }
  if (item.is_overdue) {
    return { label: "安全复核超时", className: "wbPill wbPill--danger" };
  }
  if (!item.due_at) return null;
  const due = new Date(item.due_at);
  if (Number.isNaN(due.getTime())) return null;
  const diffMin = Math.round((due.getTime() - Date.now()) / 60000);
  if (diffMin <= 0) {
    return { label: "安全复核超时", className: "wbPill wbPill--danger" };
  }
  if (diffMin <= 180) {
    const label =
      diffMin >= 60 ? `剩余 ${Math.floor(diffMin / 60)} 小时 ${diffMin % 60} 分` : `剩余 ${diffMin} 分钟`;
    return { label, className: "wbPill wbPill--warn" };
  }
  return { label: `时限 ${formatCompactTime(item.due_at)}`, className: "wbPill wbPill--teal" };
}

function mapCategoryCode(entry: unknown): string {
  if (entry && typeof entry === "object") {
    const obj = entry as { id?: unknown; label?: unknown; name?: unknown; category?: unknown };
    if (typeof obj.label === "string" && obj.label.trim()) return obj.label.trim();
    if (typeof obj.name === "string" && obj.name.trim()) return obj.name.trim();
    const rawId = String(obj.id || obj.category || "").trim();
    if (rawId) return mapCategoryCode(rawId);
    return "安全复核提示";
  }
  const key = String(entry || "").trim();
  if (!key) return "常规安全复核";
  if (CATEGORY_LABELS[key]) return CATEGORY_LABELS[key];
  if (key.startsWith("assessment_item:")) return "量表高危预警题项";
  if (/^[a-z0-9_:-]+$/i.test(key)) return "安全风险触发项";
  return key;
}

function parseMatchedCategoryPills(raw?: string | null): string[] {
  if (!raw) return ["常规安全复核"];
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.length > 0) {
      return Array.from(new Set(parsed.map(mapCategoryCode)));
    }
  } catch {
    // ignore malformed json
  }
  return ["常规安全复核"];
}

function buildInitialRiskDraft(item: RiskReviewRecord): RiskReviewDraft {
  const isInitial = item.review_status === "pending" || item.review_status === "priority_review";
  return {
    review_status: isInitial ? "reviewed" : item.review_status,
    review_note: isInitial ? "" : item.review_note || "",
    action_taken: isInitial ? "" : item.action_taken || "",
    closed_reason: isInitial ? "" : item.closed_reason || "",
    baseVersion: Number(item.review_version ?? 0),
    dirty: false,
  };
}

function buildInitialProfileDraft(item: StudentProfileRecord): ProfileReviewDraft {
  return {
    review_status: "reviewed",
    review_decision: "",
    action_summary: "",
    note: "",
    visible_to_student: false,
    baseLatestReviewId: item.latest_review?.id || "",
    dirty: false,
  };
}

function mapRiskTimelineItem(item: RiskReviewTimelineItem): WbAuditTimelineItem {
  const statusLabel = item.review_status ? RISK_STATUS_LABELS[item.review_status] || item.review_status : "";
  const title =
    item.action === "review_risk"
      ? `更新复核状态为「${statusLabel || "已记录"}」`
      : item.action === "risk_review_created"
        ? "系统触发风险复核记录"
        : item.action === "view_risk_review"
          ? "查阅安全复核详情"
          : item.action === "risk_review_escalated"
            ? "安全时限超时自动升级"
            : item.action;
  const details: string[] = [];
  if (item.action_taken) details.push(`措施：${item.action_taken}`);
  if (item.closed_reason) details.push(`结案原因：${item.closed_reason}`);
  const metaParts: string[] = [];
  if (typeof item.review_version === "number") metaParts.push(`版本 v${item.review_version}`);
  if (statusLabel) metaParts.push(`状态：${statusLabel}`);
  const tone: WbAuditTimelineItem["tone"] =
    item.review_status === "closed" || item.review_status === "reviewed"
      ? "ok"
      : item.review_status === "follow_up_needed" || item.review_status === "transferred"
        ? "warn"
        : item.action === "risk_review_escalated"
          ? "danger"
          : "neutral";
  return {
    id: item.id,
    title,
    actor: item.actor_label || undefined,
    timestamp: formatCompactTime(item.created_at),
    detail: details.length ? details.join(" / ") : undefined,
    meta: metaParts.length ? metaParts.join(" / ") : undefined,
    tone,
  };
}

function mapProfileHistoryItem(item: ProfileReview): WbAuditTimelineItem {
  const statusText = profileReviewStatusText(item.review_status);
  const details: string[] = [];
  if (item.review_decision) details.push(`结论：${item.review_decision}`);
  if (item.action_summary) details.push(`处置：${item.action_summary}`);
  if (item.note) details.push(`内部备注：${item.note}`);
  const visLabel = item.visible_to_student ? "状态与结论对学生可见" : "仅工作人员内部可见";
  const tone: WbAuditTimelineItem["tone"] =
    item.review_status === "reviewed" || item.review_status === "closed"
      ? "ok"
      : item.review_status === "escalated"
        ? "danger"
        : "warn";
  return {
    id: item.id,
    title: `画像复核登记（${statusText}）`,
    actor: item.reviewer_label || "工作人员",
    timestamp: formatCompactTime(item.created_at),
    detail: details.length ? details.join(" / ") : undefined,
    meta: visLabel,
    tone,
  };
}

export function ReviewManagement() {
  const currentUser = getStoredAuthUser();
  const role = currentUser?.role || "";
  const canReviewRiskQueue = ["supervisor", "admin"].includes(role);
  const canSubmitProfileReview = ["supervisor", "admin"].includes(role);
  const initialRoute = useMemo(() => readInitialRouteParams(), []);

  const [activeTab, setActiveTab] = useState<ReviewTab>(() => {
    if (initialRoute.tab === "profile") return "profile";
    if (initialRoute.tab === "risk" && canReviewRiskQueue) return "risk";
    return canReviewRiskQueue ? "risk" : "profile";
  });

  // Global toast
  const [toast, setToast] = useState<ToastState | null>(null);

  // ---------------- Risk Queue State ----------------
  const [riskStatusGroup, setRiskStatusGroup] = useState<RiskGroupFilter>("");
  const [riskLevelFilter, setRiskLevelFilter] = useState("");
  const [riskSourceFilter, setRiskSourceFilter] = useState("");
  const [riskSort, setRiskSort] = useState<RiskSortOption>("default");
  const [riskOverdueOnly, setRiskOverdueOnly] = useState(false);
  const [riskDateFrom, setRiskDateFrom] = useState("");
  const [riskDateTo, setRiskDateTo] = useState("");
  const [riskKeywordInput, setRiskKeywordInput] = useState("");
  const [riskKeyword, setRiskKeyword] = useState("");
  const [riskPage, setRiskPage] = useState(1);

  const [riskItems, setRiskItems] = useState<RiskReviewRecord[]>([]);
  const [riskTotal, setRiskTotal] = useState(0);
  const [riskHasMore, setRiskHasMore] = useState(false);
  const [riskCounts, setRiskCounts] = useState<RiskReviewCounts>({
    total: 0,
    pending: 0,
    reviewed: 0,
    high_risk: 0,
  });
  const [riskInitialPending, setRiskInitialPending] = useState(0);
  const [riskFollowUpCount, setRiskFollowUpCount] = useState(0);
  const [riskOverdueCount, setRiskOverdueCount] = useState(0);
  const [riskStatus, setRiskStatus] = useState<LoadStatus>(canReviewRiskQueue ? "loading" : "idle");
  const [riskError, setRiskError] = useState("");

  const [selectedRiskId, setSelectedRiskId] = useState(
    initialRoute.tab === "risk" && initialRoute.id ? initialRoute.id : "",
  );
  const [riskDetail, setRiskDetail] = useState<RiskReviewDetailResponse | null>(null);
  const [riskDetailStatus, setRiskDetailStatus] = useState<LoadStatus>("idle");
  const [riskDetailError, setRiskDetailError] = useState("");
  const [riskDrafts, setRiskDrafts] = useState<Record<string, RiskReviewDraft>>({});
  const [riskConflictById, setRiskConflictById] = useState<Record<string, boolean>>({});
  const [savingRiskId, setSavingRiskId] = useState("");

  // ---------------- Profile Queue State ----------------
  const [profileStatusGroup, setProfileStatusGroup] = useState<ProfileGroupFilter>("");
  const [profileExactStatus, setProfileExactStatus] = useState("");
  const [profileReviewOnly, setProfileReviewOnly] = useState(true);
  const [profileKeywordInput, setProfileKeywordInput] = useState("");
  const [profileKeyword, setProfileKeyword] = useState("");
  const [profilePage, setProfilePage] = useState(1);

  const [profileItems, setProfileItems] = useState<StudentProfileRecord[]>([]);
  const [profileTotal, setProfileTotal] = useState(0);
  const [profileHasMore, setProfileHasMore] = useState(false);
  const [profileCounts, setProfileCounts] = useState<ProfileResultsCounts>({
    total: 0,
    high_risk: 0,
    low_confidence: 0,
    needs_review: 0,
  });
  const [profileHighOrLowConf, setProfileHighOrLowConf] = useState(0);
  const [profileStatus, setProfileStatus] = useState<LoadStatus>("loading");
  const [profileError, setProfileError] = useState("");

  const [pinnedProfileId, setPinnedProfileId] = useState(
    initialRoute.tab === "profile" && initialRoute.id ? initialRoute.id : "",
  );
  const [pinnedProfile, setPinnedProfile] = useState<StudentProfileRecord | null>(null);
  const [pinnedProfileStatus, setPinnedProfileStatus] = useState<LoadStatus>(
    initialRoute.tab === "profile" && initialRoute.id ? "loading" : "idle",
  );
  const [pinnedProfileError, setPinnedProfileError] = useState("");
  const [selectedProfileId, setSelectedProfileId] = useState(
    initialRoute.tab === "profile" && initialRoute.id ? initialRoute.id : "",
  );
  const [profileHistoryOwnerId, setProfileHistoryOwnerId] = useState("");
  const [profileHistory, setProfileHistory] = useState<ProfileReview[]>([]);
  const [profileHistoryTotal, setProfileHistoryTotal] = useState(0);
  const [profileHistoryPage, setProfileHistoryPage] = useState(1);
  const [profileHistoryHasMore, setProfileHistoryHasMore] = useState(false);
  const [profileHistoryStatus, setProfileHistoryStatus] = useState<LoadStatus>("idle");
  const [profileDrafts, setProfileDrafts] = useState<Record<string, ProfileReviewDraft>>({});
  const [profileConflictById, setProfileConflictById] = useState<Record<string, boolean>>({});
  const [savingProfileId, setSavingProfileId] = useState("");

  // Request sequence guards & idempotency key caches
  const riskListSeqRef = useRef(0);
  const riskDetailSeqRef = useRef(0);
  const profileListSeqRef = useRef(0);
  const pinnedProfileSeqRef = useRef(0);
  const profileHistorySeqRef = useRef(0);
  const riskIdempotencyKeysRef = useRef<Record<string, string>>({});
  const profileIdempotencyKeysRef = useRef<Record<string, string>>({});

  const riskSearchRef = useRef<HTMLInputElement | null>(null);
  const profileSearchRef = useRef<HTMLInputElement | null>(null);

  // Debounce keywords
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setRiskKeyword(riskKeywordInput.trim());
    }, 260);
    return () => window.clearTimeout(timer);
  }, [riskKeywordInput]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setProfileKeyword(profileKeywordInput.trim());
    }, 260);
    return () => window.clearTimeout(timer);
  }, [profileKeywordInput]);

  const riskDateRangeInvalid = Boolean(riskDateFrom && riskDateTo && riskDateFrom > riskDateTo);

  // ---------------- Independent Loaders ----------------
  const loadRiskQueue = useCallback(
    async (targetPage = riskPage, preferId?: string) => {
      if (!canReviewRiskQueue) {
        setRiskStatus("idle");
        return;
      }
      if (riskDateRangeInvalid) {
        return;
      }
      const seq = ++riskListSeqRef.current;
      setRiskStatus("loading");
      setRiskError("");
      try {
        const res = await governanceApi.listRiskReviews({
          status_group: riskStatusGroup || undefined,
          risk_level: riskLevelFilter || undefined,
          source_type: riskSourceFilter || undefined,
          overdue: riskOverdueOnly ? true : undefined,
          date_from: riskDateFrom || undefined,
          date_to: riskDateTo || undefined,
          q: riskKeyword || undefined,
          sort: riskSort,
          page: targetPage,
          page_size: PAGE_SIZE,
        });
        if (seq !== riskListSeqRef.current) return;
        const nextItems = res.items || [];
        setRiskItems(nextItems);
        setRiskTotal(Number(res.total ?? nextItems.length));
        setRiskHasMore(Boolean(res.has_more));
        if (res.counts) {
          setRiskCounts({
            total: Number(res.counts.total ?? 0),
            pending: Number(res.counts.pending ?? 0),
            reviewed: Number(res.counts.reviewed ?? 0),
            high_risk: Number(res.counts.high_risk ?? 0),
          });
        }
        setRiskInitialPending(
          Number(
            res.initial_pending_count ??
              nextItems.filter((i) => i.review_status === "pending" || i.review_status === "priority_review").length,
          ),
        );
        setRiskFollowUpCount(
          Number(
            res.follow_up_count ?? nextItems.filter((i) => i.review_status === "follow_up_needed").length,
          ),
        );
        setRiskOverdueCount(Number(res.overdue_count ?? nextItems.filter((i) => i.is_overdue).length));

        setSelectedRiskId((prev) => {
          const wanted = preferId || prev;
          if (wanted && nextItems.some((item) => item.id === wanted)) return wanted;
          return nextItems[0]?.id || "";
        });

        setRiskDrafts((current) => {
          const next = { ...current };
          nextItems.forEach((item) => {
            const existing = next[item.id];
            if (!existing || !existing.dirty) {
              next[item.id] = buildInitialRiskDraft(item);
            }
          });
          return next;
        });

        setRiskStatus("success");
      } catch (error) {
        if (seq !== riskListSeqRef.current) return;
        setRiskStatus("error");
        setRiskError(formatSafeHomeError(error, "高危安全复核队列读取失败，请确认督导或管理员权限。"));
      }
    },
    [
      canReviewRiskQueue,
      riskDateFrom,
      riskDateRangeInvalid,
      riskDateTo,
      riskKeyword,
      riskLevelFilter,
      riskOverdueOnly,
      riskPage,
      riskSort,
      riskSourceFilter,
      riskStatusGroup,
    ],
  );

  const loadRiskDetail = useCallback(
    async (reviewId: string) => {
      if (!canReviewRiskQueue || !reviewId) {
        setRiskDetail(null);
        setRiskDetailStatus("idle");
        setRiskDetailError("");
        return;
      }
      const seq = ++riskDetailSeqRef.current;
      setRiskDetailStatus("loading");
      setRiskDetailError("");
      try {
        const detail = await governanceApi.getRiskReviewDetail(reviewId);
        if (seq !== riskDetailSeqRef.current) return;
        setRiskDetail(detail);
        setRiskDetailStatus("success");
        setRiskDrafts((current) => {
          const existing = current[reviewId];
          if (existing && existing.dirty) {
            return current;
          }
          return {
            ...current,
            [reviewId]: buildInitialRiskDraft(detail.record),
          };
        });
      } catch (error) {
        if (seq !== riskDetailSeqRef.current) return;
        setRiskDetailStatus("error");
        setRiskDetailError(formatSafeHomeError(error, "安全复核详情读取失败，请稍后重试。"));
      }
    },
    [canReviewRiskQueue],
  );

  const loadProfileQueue = useCallback(
    async (targetPage = profilePage, preferId?: string) => {
      const seq = ++profileListSeqRef.current;
      setProfileStatus("loading");
      setProfileError("");
      try {
        const res = await participantApi.listProfileResults({
          review_only: profileReviewOnly ? true : undefined,
          status_group: profileStatusGroup || undefined,
          review_status: profileExactStatus || undefined,
          q: profileKeyword || undefined,
          page: targetPage,
          page_size: PAGE_SIZE,
        });
        if (seq !== profileListSeqRef.current) return;
        const nextItems = res.items || [];
        setProfileItems(nextItems);
        setProfileTotal(Number(res.total ?? nextItems.length));
        setProfileHasMore(Boolean(res.has_more));
        if (res.counts) {
          setProfileCounts({
            total: Number(res.counts.total ?? 0),
            high_risk: Number(res.counts.high_risk ?? 0),
            low_confidence: Number(res.counts.low_confidence ?? 0),
            needs_review: Number(res.counts.needs_review ?? 0),
          });
        }
        setProfileHighOrLowConf(
          Number(
            res.high_risk_or_low_confidence_count ??
              nextItems.filter((item) => item.risk_level === "high" || Number(item.confidence ?? 1) < 0.5).length,
          ),
        );

        setSelectedProfileId((prev) => {
          if (pinnedProfileId) return pinnedProfileId;
          const wanted = preferId || prev;
          if (wanted && nextItems.some((item) => item.id === wanted)) return wanted;
          return nextItems[0]?.id || "";
        });

        setProfileDrafts((current) => {
          const next = { ...current };
          nextItems.forEach((item) => {
            const existing = next[item.id];
            if (!existing || !existing.dirty) {
              next[item.id] = buildInitialProfileDraft(item);
            }
          });
          return next;
        });

        setProfileStatus("success");
      } catch (error) {
        if (seq !== profileListSeqRef.current) return;
        setProfileStatus("error");
        setProfileError(formatSafeHomeError(error, "测评画像复核队列读取失败，请确认账号授权范围。"));
      }
    },
    [pinnedProfileId, profileExactStatus, profileKeyword, profilePage, profileReviewOnly, profileStatusGroup],
  );

  const loadPinnedProfile = useCallback(async (profileId: string) => {
    if (!profileId) {
      setPinnedProfile(null);
      setPinnedProfileStatus("idle");
      setPinnedProfileError("");
      return;
    }
    const seq = ++pinnedProfileSeqRef.current;
    setPinnedProfileStatus("loading");
    setPinnedProfileError("");
    try {
      const record = await participantApi.getProfileResult(profileId);
      if (seq !== pinnedProfileSeqRef.current) return;
      setPinnedProfile(record);
      setPinnedProfileStatus("success");
      setProfileDrafts((current) => {
        const existing = current[record.id];
        if (existing?.dirty) return current;
        return { ...current, [record.id]: buildInitialProfileDraft(record) };
      });
    } catch (error) {
      if (seq !== pinnedProfileSeqRef.current) return;
      setPinnedProfile(null);
      setPinnedProfileStatus("error");
      setPinnedProfileError(
        formatSafeHomeError(error, "指定画像不存在、已被撤回研究授权或当前账号无权限访问。"),
      );
    }
  }, []);

  const clearPinnedProfile = useCallback((nextSelectedId?: string) => {
    setPinnedProfileId("");
    setPinnedProfile(null);
    setPinnedProfileStatus("idle");
    setPinnedProfileError("");
    if (nextSelectedId !== undefined) {
      setSelectedProfileId(nextSelectedId);
    }
    if (typeof window !== "undefined") {
      try {
        const url = new URL(window.location.href);
        url.searchParams.delete("profile_id");
        url.searchParams.delete("id");
        window.history.replaceState(null, "", url.pathname + (url.search || ""));
      } catch {
        // Ignore history update failures
      }
    }
  }, []);

  const loadProfileHistory = useCallback(async (profileId: string, targetPage = 1) => {
    if (!profileId) {
      setProfileHistoryOwnerId("");
      setProfileHistory([]);
      setProfileHistoryTotal(0);
      setProfileHistoryHasMore(false);
      setProfileHistoryStatus("idle");
      return;
    }
    const seq = ++profileHistorySeqRef.current;
    setProfileHistoryOwnerId(profileId);
    setProfileHistory([]);
    setProfileHistoryTotal(0);
    setProfileHistoryHasMore(false);
    setProfileHistoryStatus("loading");
    try {
      const res = await governanceApi.listProfileReviews(profileId, {
        page: targetPage,
        page_size: PROFILE_HISTORY_PAGE_SIZE,
      });
      if (seq !== profileHistorySeqRef.current) return;
      setProfileHistoryOwnerId(profileId);
      setProfileHistory(res.items || []);
      setProfileHistoryTotal(Number(res.total ?? (res.items || []).length));
      setProfileHistoryHasMore(Boolean(res.has_more));
      setProfileHistoryStatus("success");
    } catch {
      if (seq !== profileHistorySeqRef.current) return;
      setProfileHistoryOwnerId(profileId);
      setProfileHistory([]);
      setProfileHistoryStatus("error");
    }
  }, []);

  // Trigger list loads independently
  useEffect(() => {
    void loadRiskQueue(riskPage);
  }, [loadRiskQueue, riskPage]);

  useEffect(() => {
    void loadProfileQueue(profilePage);
  }, [loadProfileQueue, profilePage]);

  useEffect(() => {
    if (pinnedProfileId) {
      void loadPinnedProfile(pinnedProfileId);
    }
  }, [loadPinnedProfile, pinnedProfileId]);

  // Active items
  const activeRisk = useMemo(
    () => riskItems.find((item) => item.id === selectedRiskId) ?? riskItems[0] ?? null,
    [riskItems, selectedRiskId],
  );
  const activeRiskId = activeRisk?.id || "";

  // When a specific profile_id is deep-linked, NEVER fall back to profileItems[0].
  const activeProfile = useMemo(() => {
    if (pinnedProfileId) {
      if (pinnedProfile && pinnedProfile.id === pinnedProfileId) return pinnedProfile;
      return null;
    }
    return profileItems.find((item) => item.id === selectedProfileId) ?? profileItems[0] ?? null;
  }, [pinnedProfile, pinnedProfileId, profileItems, selectedProfileId]);
  const activeProfileId = activeProfile?.id || "";

  // Load detail / history when selection changes
  useEffect(() => {
    if (activeTab === "risk" && activeRiskId && canReviewRiskQueue) {
      void loadRiskDetail(activeRiskId);
    }
  }, [activeTab, activeRiskId, canReviewRiskQueue, loadRiskDetail]);

  useEffect(() => {
    setProfileHistoryPage(1);
    if (activeProfileId) {
      void loadProfileHistory(activeProfileId, 1);
    } else {
      setProfileHistoryOwnerId("");
      setProfileHistory([]);
      setProfileHistoryTotal(0);
      setProfileHistoryHasMore(false);
      setProfileHistoryStatus("idle");
    }
  }, [activeProfileId, loadProfileHistory]);

  // Global AdminShell refresh event listener
  useEffect(() => {
    const handleGlobalRefresh = () => {
      if (canReviewRiskQueue) {
        void loadRiskQueue(riskPage, activeRiskId);
        if (activeTab === "risk" && activeRiskId) {
          void loadRiskDetail(activeRiskId);
        }
      }
      void loadProfileQueue(profilePage, activeProfileId);
      if (pinnedProfileId) {
        void loadPinnedProfile(pinnedProfileId);
      }
      if (activeProfileId) {
        void loadProfileHistory(activeProfileId, profileHistoryPage);
      }
    };
    window.addEventListener(ADMIN_REFRESH_EVENT, handleGlobalRefresh);
    return () => window.removeEventListener(ADMIN_REFRESH_EVENT, handleGlobalRefresh);
  }, [
    activeProfileId,
    activeRiskId,
    activeTab,
    canReviewRiskQueue,
    loadPinnedProfile,
    loadProfileHistory,
    loadProfileQueue,
    loadRiskDetail,
    loadRiskQueue,
    pinnedProfileId,
    profileHistoryPage,
    profilePage,
    riskPage,
  ]);

  // Current drafts & dirty state
  const activeRiskRecord =
    riskDetail && riskDetail.record.id === activeRiskId ? riskDetail.record : activeRisk;
  const activeRiskDraft = activeRiskRecord
    ? riskDrafts[activeRiskRecord.id] ?? buildInitialRiskDraft(activeRiskRecord)
    : null;
  const activeProfileDraft = activeProfile
    ? profileDrafts[activeProfile.id] ?? buildInitialProfileDraft(activeProfile)
    : null;

  const isRiskDraftDirty = Boolean(activeRiskDraft?.dirty);
  const isProfileDraftDirty = Boolean(activeProfileDraft?.dirty);
  const hasActiveDraftDirty = activeTab === "risk" ? isRiskDraftDirty : isProfileDraftDirty;

  // Keyboard shortcuts: / focuses search, J/K switch rows unless active draft is dirty
  useWorkbenchShortcuts({
    enabled: true,
    onFocusSearch: () => {
      if (activeTab === "risk") {
        riskSearchRef.current?.focus();
      } else {
        profileSearchRef.current?.focus();
      }
    },
    onNext: () => {
      if (hasActiveDraftDirty) return;
      if (activeTab === "risk" && riskItems.length > 0) {
        const idx = riskItems.findIndex((i) => i.id === activeRiskId);
        const nextIdx = idx < 0 ? 0 : Math.min(riskItems.length - 1, idx + 1);
        setSelectedRiskId(riskItems[nextIdx].id);
      } else if (activeTab === "profile" && profileItems.length > 0 && !pinnedProfileId) {
        const idx = profileItems.findIndex((i) => i.id === activeProfileId);
        const nextIdx = idx < 0 ? 0 : Math.min(profileItems.length - 1, idx + 1);
        setSelectedProfileId(profileItems[nextIdx].id);
      }
    },
    onPrev: () => {
      if (hasActiveDraftDirty) return;
      if (activeTab === "risk" && riskItems.length > 0) {
        const idx = riskItems.findIndex((i) => i.id === activeRiskId);
        const prevIdx = idx <= 0 ? 0 : idx - 1;
        setSelectedRiskId(riskItems[prevIdx].id);
      } else if (activeTab === "profile" && profileItems.length > 0 && !pinnedProfileId) {
        const idx = profileItems.findIndex((i) => i.id === activeProfileId);
        const prevIdx = idx <= 0 ? 0 : idx - 1;
        setSelectedProfileId(profileItems[prevIdx].id);
      }
    },
  });

  // Draft updaters (reset idempotency key on meaningful draft edits)
  function updateRiskDraft(record: RiskReviewRecord, patch: Partial<RiskReviewDraft>) {
    delete riskIdempotencyKeysRef.current[record.id];
    setRiskDrafts((current) => {
      const base = current[record.id] ?? buildInitialRiskDraft(record);
      return {
        ...current,
        [record.id]: { ...base, ...patch, dirty: true },
      };
    });
  }

  function resetRiskDraft(record: RiskReviewRecord) {
    delete riskIdempotencyKeysRef.current[record.id];
    setRiskConflictById((prev) => ({ ...prev, [record.id]: false }));
    setRiskDrafts((current) => ({
      ...current,
      [record.id]: buildInitialRiskDraft(record),
    }));
  }

  function updateProfileDraft(record: StudentProfileRecord, patch: Partial<ProfileReviewDraft>) {
    delete profileIdempotencyKeysRef.current[record.id];
    setProfileDrafts((current) => {
      const base = current[record.id] ?? buildInitialProfileDraft(record);
      return {
        ...current,
        [record.id]: { ...base, ...patch, dirty: true },
      };
    });
  }

  function resetProfileDraft(record: StudentProfileRecord) {
    delete profileIdempotencyKeysRef.current[record.id];
    setProfileConflictById((prev) => ({ ...prev, [record.id]: false }));
    setProfileDrafts((current) => ({
      ...current,
      [record.id]: buildInitialProfileDraft(record),
    }));
  }

  // ---------------- Submit Handlers ----------------
  async function handleSubmitRiskReview(record: RiskReviewRecord) {
    const draft = riskDrafts[record.id] ?? buildInitialRiskDraft(record);
    const actionTaken = draft.action_taken.trim();
    const reviewNote = draft.review_note.trim();
    const closedReason = draft.closed_reason.trim();

    if (draft.review_status === "closed" && !closedReason) {
      setToast({ tone: "error", text: "请先填写结案原因，再将风险复核状态标记为「已关闭」。" });
      return;
    }
    if (!actionTaken && !reviewNote && !closedReason) {
      setToast({ tone: "error", text: "请至少填写「已采取措施」或「复核说明」后再提交复核结论。" });
      return;
    }
    if (actionTaken.length > MAX_ACTION_LEN || reviewNote.length > MAX_NOTE_LEN || closedReason.length > MAX_CLOSED_REASON_LEN) {
      setToast({ tone: "error", text: "输入内容超出长度上限，请精简后再提交。" });
      return;
    }

    if (!riskIdempotencyKeysRef.current[record.id]) {
      riskIdempotencyKeysRef.current[record.id] = createAttemptKey("risk", record.id);
    }
    const idempotencyKey = riskIdempotencyKeysRef.current[record.id];

    const payload: RiskReviewInput = {
      review_status: draft.review_status,
      review_note: reviewNote,
      action_taken: actionTaken || undefined,
      closed_reason: closedReason || undefined,
      expected_version: draft.baseVersion,
      idempotency_key: idempotencyKey,
    };

    setSavingRiskId(record.id);
    try {
      const updated = await governanceApi.updateRiskReview(record.id, payload);
      delete riskIdempotencyKeysRef.current[record.id];
      setRiskConflictById((prev) => ({ ...prev, [record.id]: false }));
      setRiskDrafts((current) => ({
        ...current,
        [record.id]: buildInitialRiskDraft(updated),
      }));
      setToast({
        tone: "ok",
        text: `风险复核结论已保存为「${RISK_STATUS_LABELS[updated.review_status] || updated.review_status}」，已同步写入审计与工单状态。`,
      });
      window.dispatchEvent(new CustomEvent(ADMIN_COUNTS_REFRESH_EVENT));
      await Promise.all([loadRiskQueue(riskPage, record.id), loadRiskDetail(record.id)]);
    } catch (error) {
      if (isConflictError(error)) {
        delete riskIdempotencyKeysRef.current[record.id];
        setRiskConflictById((prev) => ({ ...prev, [record.id]: true }));
        setToast({
          tone: "error",
          text: "检测到该条目已被其他操作更新或状态流转冲突，你的草稿已完整保留。请点击「同步最新状态」核对后再提交。",
        });
        void Promise.all([loadRiskDetail(record.id), loadRiskQueue(riskPage, record.id)]);
      } else {
        setToast({
          tone: "error",
          text: formatSafeHomeError(error, "风险复核结论保存失败，可保留草稿后重试。"),
        });
      }
    } finally {
      setSavingRiskId("");
    }
  }

  async function handleSubmitProfileReview(record: StudentProfileRecord) {
    if (!canSubmitProfileReview) return;
    const draft = profileDrafts[record.id] ?? buildInitialProfileDraft(record);
    const decision = draft.review_decision.trim();
    const actionSummary = draft.action_summary.trim();
    const note = draft.note.trim();

    if (!decision && !actionSummary && !note) {
      setToast({ tone: "error", text: "请至少填写「复核结论」「处置摘要」或「内部备注」中的一项。" });
      return;
    }
    if (decision.length > MAX_DECISION_LEN || actionSummary.length > MAX_ACTION_LEN || note.length > MAX_NOTE_LEN) {
      setToast({ tone: "error", text: "画像复核字段超出长度限制，请调整后再提交。" });
      return;
    }

    if (!profileIdempotencyKeysRef.current[record.id]) {
      profileIdempotencyKeysRef.current[record.id] = createAttemptKey("prof", record.id);
    }
    const idempotencyKey = profileIdempotencyKeysRef.current[record.id];

    const payload: ProfileReviewInput = {
      review_status: draft.review_status,
      review_decision: decision,
      action_summary: actionSummary,
      note,
      visible_to_student: draft.visible_to_student,
      expected_latest_review_id: draft.baseLatestReviewId,
      idempotency_key: idempotencyKey,
    };

    setSavingProfileId(record.id);
    try {
      const created = await governanceApi.createProfileReview(record.id, payload);
      delete profileIdempotencyKeysRef.current[record.id];
      setProfileConflictById((prev) => ({ ...prev, [record.id]: false }));
      setProfileDrafts((current) => ({
        ...current,
        [record.id]: {
          review_status: "reviewed",
          review_decision: "",
          action_summary: "",
          note: "",
          visible_to_student: false,
          baseLatestReviewId: created.id,
          dirty: false,
        },
      }));
      setToast({
        tone: "ok",
        text: `画像复核已追加登记为「${profileReviewStatusText(created.review_status)}」，原始学生画像保持不变。`,
      });
      window.dispatchEvent(new CustomEvent(ADMIN_COUNTS_REFRESH_EVENT));
      setProfileHistoryPage(1);
      await Promise.all([
        loadProfileQueue(profilePage, record.id),
        loadProfileHistory(record.id, 1),
        pinnedProfileId === record.id ? loadPinnedProfile(record.id) : Promise.resolve(),
      ]);
    } catch (error) {
      if (isConflictError(error)) {
        delete profileIdempotencyKeysRef.current[record.id];
        setProfileConflictById((prev) => ({ ...prev, [record.id]: true }));
        setToast({
          tone: "error",
          text: "检测到该画像已有新增复核记录，你的草稿已完整保留。请同步最新记录后再继续提交。",
        });
        void Promise.all([
          loadProfileQueue(profilePage, record.id),
          loadProfileHistory(record.id, 1),
          pinnedProfileId === record.id ? loadPinnedProfile(record.id) : Promise.resolve(),
        ]);
      } else {
        setToast({
          tone: "error",
          text: formatSafeHomeError(error, "画像复核提交失败，请稍后重试。"),
        });
      }
    } finally {
      setSavingProfileId("");
    }
  }

  // ---------------- Derived UI Options ----------------
  const queueTabs = useMemo<ReadonlyArray<WbSegmentedOption<ReviewTab>>>(
    () => [
      {
        value: "risk",
        label: "高危安全复核队列",
        count: canReviewRiskQueue ? riskInitialPending + riskFollowUpCount : undefined,
        tone: canReviewRiskQueue && riskOverdueCount > 0 ? "danger" : canReviewRiskQueue && riskInitialPending > 0 ? "warn" : "neutral",
      },
      {
        value: "profile",
        label: "测评画像复核队列",
        count: profileCounts.needs_review,
        tone: profileCounts.needs_review > 0 ? "warn" : "ok",
      },
    ],
    [canReviewRiskQueue, profileCounts.needs_review, riskFollowUpCount, riskInitialPending, riskOverdueCount],
  );

  const riskGroupTabs = useMemo<ReadonlyArray<WbSegmentedOption<RiskGroupFilter>>>(
    () => [
      { value: "", label: "全部", count: riskCounts.total },
      { value: "pending", label: "待首次处置", count: riskInitialPending, tone: riskInitialPending > 0 ? "danger" : "ok" },
      { value: "follow_up", label: "需持续跟进", count: riskFollowUpCount, tone: riskFollowUpCount > 0 ? "warn" : "neutral" },
      { value: "processed", label: "已处理", count: riskCounts.reviewed, tone: "ok" },
    ],
    [riskCounts.reviewed, riskCounts.total, riskFollowUpCount, riskInitialPending],
  );

  const profileGroupTabs = useMemo<ReadonlyArray<WbSegmentedOption<ProfileGroupFilter>>>(
    () => [
      { value: "", label: "全部" },
      { value: "pending", label: "待复核", count: profileCounts.needs_review, tone: profileCounts.needs_review > 0 ? "warn" : "ok" },
      { value: "processed", label: "已处理", tone: "ok" },
    ],
    [profileCounts.needs_review],
  );

  const hasRiskFilters = Boolean(
    riskStatusGroup ||
      riskLevelFilter ||
      riskSourceFilter ||
      riskOverdueOnly ||
      riskDateFrom ||
      riskDateTo ||
      riskKeywordInput.trim() ||
      riskSort !== "default",
  );

  const hasProfileFilters = Boolean(
    profileStatusGroup || profileExactStatus || !profileReviewOnly || profileKeywordInput.trim(),
  );

  function resetRiskFilters() {
    setRiskStatusGroup("");
    setRiskLevelFilter("");
    setRiskSourceFilter("");
    setRiskSort("default");
    setRiskOverdueOnly(false);
    setRiskDateFrom("");
    setRiskDateTo("");
    setRiskKeywordInput("");
    setRiskKeyword("");
    setRiskPage(1);
  }

  function resetProfileFilters() {
    setProfileStatusGroup("");
    setProfileExactStatus("");
    setProfileReviewOnly(true);
    setProfileKeywordInput("");
    setProfileKeyword("");
    setProfilePage(1);
  }

  // Safe source link: strictly obeys backend can_open_link + double-guards /diaries to admin only
  const safeRiskSourceLink = useMemo(() => {
    if (!riskDetail || riskDetail.record.id !== activeRiskId) return null;
    const ctx = riskDetail.source_context;
    if (!riskDetail.can_open_link || !ctx || !ctx.can_open_link || !ctx.href) return null;
    if ((ctx.source_type === "diary" || ctx.href.startsWith("/diaries")) && role !== "admin") {
      return null;
    }
    return {
      href: ctx.href,
      label: SOURCE_LINK_LABELS[ctx.source_type] || "查看关联源记录",
    };
  }, [activeRiskId, riskDetail, role]);

  const riskTimelineItems = useMemo(
    () => (riskDetail && riskDetail.record.id === activeRiskId ? (riskDetail.timeline || []).map(mapRiskTimelineItem) : []),
    [activeRiskId, riskDetail],
  );

  const profileHistoryItems = useMemo(
    () => profileHistory.map(mapProfileHistoryItem),
    [profileHistory],
  );

  const isAnyLoading = riskStatus === "loading" || profileStatus === "loading";

  return (
    <section className="dashboardShell recordWorkspacePage reviewManagementPage" aria-label="人工复核工作台">
      <PageHeader className="dashboardHeader">
        <div>
          <h1>人工复核队列</h1>
          <p className="summary">
            分流处置全局高危安全复核工单与授权范围内的测评画像，支持脱敏摘录核查、并发冲突保护与留痕审计。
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
              if (canReviewRiskQueue) {
                void loadRiskQueue(riskPage, activeRiskId);
                if (activeRiskId) void loadRiskDetail(activeRiskId);
              }
              void loadProfileQueue(profilePage, activeProfileId);
              if (activeProfileId) void loadProfileHistory(activeProfileId, profileHistoryPage);
            }}
            disabled={isAnyLoading}
          >
            {isAnyLoading ? "同步中..." : "刷新队列"}
          </button>
        </div>
      </PageHeader>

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

      <div className="wbKpiStrip wbKpiStrip--4" aria-label="人工复核核心指标">
        <WbKpiCard
          label="待首次处置安全复核"
          value={canReviewRiskQueue ? riskInitialPending : "—"}
          tone={!canReviewRiskQueue ? "muted" : riskOverdueCount > 0 ? "danger" : riskInitialPending > 0 ? "warn" : "teal"}
          badge={
            !canReviewRiskQueue
              ? "督导与管理员"
              : riskOverdueCount > 0
                ? `超时 ${riskOverdueCount}`
                : "全部按期"
          }
          meta="全局待复核与优先复核，含安全响应时限监控"
          active={activeTab === "risk" && riskStatusGroup === "pending"}
          onClick={
            canReviewRiskQueue
              ? () => {
                  setActiveTab("risk");
                  setRiskStatusGroup("pending");
                  setRiskOverdueOnly(false);
                  setRiskPage(1);
                }
              : undefined
          }
        />
        <WbKpiCard
          label="需持续跟进安全复核"
          value={canReviewRiskQueue ? riskFollowUpCount : "—"}
          tone={!canReviewRiskQueue ? "muted" : riskFollowUpCount > 0 ? "warn" : "teal"}
          badge={canReviewRiskQueue ? `高风险 ${riskCounts.high_risk}` : "仅督导可见"}
          meta={
            canReviewRiskQueue
              ? `累计安全复核 ${riskCounts.total} 条，已处理 ${riskCounts.reviewed} 条`
              : "当前账号可查阅并处理右侧测评画像队列"
          }
          active={activeTab === "risk" && riskStatusGroup === "follow_up"}
          onClick={
            canReviewRiskQueue
              ? () => {
                  setActiveTab("risk");
                  setRiskStatusGroup("follow_up");
                  setRiskOverdueOnly(false);
                  setRiskPage(1);
                }
              : undefined
          }
        />
        <WbKpiCard
          label="待复核测评画像"
          value={profileCounts.needs_review}
          tone={profileCounts.needs_review > 0 ? "warn" : "teal"}
          badge={`授权画像 ${profileCounts.total}`}
          meta="已自动剔除已复核与已关闭画像"
          active={activeTab === "profile" && profileStatusGroup === "pending"}
          onClick={() => {
            setActiveTab("profile");
            setProfileStatusGroup("pending");
            setProfileExactStatus("");
            setProfilePage(1);
          }}
        />
        <WbKpiCard
          label="高关注画像"
          value={profileHighOrLowConf}
          tone={profileHighOrLowConf > 0 ? "danger" : "muted"}
          badge={`高危 ${profileCounts.high_risk} / 低置信 ${profileCounts.low_confidence}`}
          meta="服务端去重计数（高风险或置信度低于 50%）"
          active={activeTab === "profile" && profileReviewOnly && !profileStatusGroup}
          onClick={() => {
            setActiveTab("profile");
            setProfileReviewOnly(true);
            setProfileStatusGroup("");
            setProfileExactStatus("");
            setProfilePage(1);
          }}
        />
      </div>

      <div className="wbToolbar wbToolbar--split" aria-label="复核主队列切换">
        <WbSegmentedTabs
          ariaLabel="复核队列切换"
          layoutId="review-queue-switch"
          options={queueTabs}
          value={activeTab}
          onChange={(next) => setActiveTab(next)}
        />
        <div className="wbToolbarGroup">
          <span className="wbMutedInline">
            {activeTab === "risk"
              ? "安全复核队列遵循安全响应职责，与研究对象授权分开管理"
              : "测评画像复核严格按当前账号对象授权与研究同意范围展示"}
          </span>
        </div>
      </div>

      {activeTab === "risk" ? (
        !canReviewRiskQueue ? (
          <section className="guidanceBox" aria-label="风险复核权限说明">
            <h2>当前账号权限说明</h2>
            <p>
              高危安全复核队列涉及全站安全响应与风险处置，仅对正式督导与管理员账号开放。当前账号可切换至「测评画像复核队列」查看授权范围内的待复核画像。
            </p>
            <div className="wbActionRowLeft">
              <button
                type="button"
                className="wbTonalBtn"
                onClick={() => setActiveTab("profile")}
              >
                切换至测评画像复核队列
              </button>
            </div>
          </section>
        ) : (
          <>
            <div className="wbToolbar" aria-label="安全复核服务端筛选栏">
              <WbSegmentedTabs
                ariaLabel="按风险复核状态分组筛选"
                layoutId="risk-status-group"
                options={riskGroupTabs}
                value={riskStatusGroup}
                onChange={(next) => {
                  setRiskStatusGroup(next);
                  setRiskPage(1);
                }}
                compact
              />

              <div className="wbToolbarGroup">
                <select
                  className="wbSelect"
                  aria-label="按风险等级筛选"
                  value={riskLevelFilter}
                  onChange={(event) => {
                    setRiskLevelFilter(event.target.value);
                    setRiskPage(1);
                  }}
                >
                  <option value="">全部风险等级</option>
                  <option value="high">高风险</option>
                  <option value="medium">需关注</option>
                  <option value="low">常规风险</option>
                </select>

                <select
                  className="wbSelect"
                  aria-label="按触发来源筛选"
                  value={riskSourceFilter}
                  onChange={(event) => {
                    setRiskSourceFilter(event.target.value);
                    setRiskPage(1);
                  }}
                >
                  <option value="">全部触发来源</option>
                  <option value="diary">情绪记录</option>
                  <option value="feedback">支持性反馈</option>
                  <option value="supervision">人工支持请求</option>
                  <option value="student_profile">测评画像</option>
                  <option value="assessment">测评记录</option>
                </select>

                <select
                  className="wbSelect"
                  aria-label="按排序方式筛选"
                  value={riskSort}
                  onChange={(event) => {
                    setRiskSort(event.target.value as RiskSortOption);
                    setRiskPage(1);
                  }}
                >
                  <option value="default">智能优先级排序</option>
                  <option value="due_asc">响应时限最早优先</option>
                  <option value="newest">触发时间最新优先</option>
                </select>

                <button
                  type="button"
                  className={`wbToggleChip${riskOverdueOnly ? " isActive" : ""}`}
                  aria-pressed={riskOverdueOnly}
                  onClick={() => {
                    setRiskOverdueOnly((prev) => !prev);
                    setRiskPage(1);
                  }}
                >
                  <span className="wbDot wbDot--high" aria-hidden="true" />
                  <span>仅看安全超时</span>
                  <span className="wbSegmentedCount wbTabular">{riskOverdueCount}</span>
                </button>
              </div>

              <div className="wbToolbarGroup" aria-label="安全复核日期与关键词搜索">
                <input
                  type="date"
                  className="wbDateInput"
                  aria-label="触发开始日期"
                  value={riskDateFrom}
                  onChange={(event) => {
                    setRiskDateFrom(event.target.value);
                    setRiskPage(1);
                  }}
                />
                <span className="wbMutedInline">至</span>
                <input
                  type="date"
                  className="wbDateInput"
                  aria-label="触发结束日期"
                  value={riskDateTo}
                  onChange={(event) => {
                    setRiskDateTo(event.target.value);
                    setRiskPage(1);
                  }}
                />

                <div className="wbSearchBox wbRecordSearch">
                  <input
                    ref={riskSearchRef}
                    value={riskKeywordInput}
                    onChange={(event) => {
                      setRiskKeywordInput(event.target.value);
                      setRiskPage(1);
                    }}
                    placeholder="搜索 anon 编号、来源或类别（/）"
                    aria-label="搜索风险复核记录"
                  />
                  {riskKeywordInput ? (
                    <button
                      type="button"
                      className="wbSearchClear"
                      aria-label="清空风险搜索"
                      onClick={() => {
                        setRiskKeywordInput("");
                        setRiskKeyword("");
                        setRiskPage(1);
                      }}
                    >
                      ×
                    </button>
                  ) : null}
                </div>

                {hasRiskFilters ? (
                  <button type="button" className="wbGhostBtn" onClick={resetRiskFilters}>
                    重置筛选
                  </button>
                ) : null}
              </div>
            </div>

            {riskDateRangeInvalid ? (
              <div className="wbToast wbToast--error" role="alert">
                <span>开始日期不能晚于结束日期，请调整日期范围。</span>
              </div>
            ) : null}

            {riskError ? (
              <div className="wbToast wbToast--error" role="alert">
                <span>{riskError}</span>
                <button
                  type="button"
                  className="wbGhostBtn"
                  onClick={() => void loadRiskQueue(riskPage, activeRiskId)}
                >
                  重试读取
                </button>
              </div>
            ) : null}

            <div className="wbSplitLayout" role="tabpanel" aria-label="高危安全复核队列主视图">
              <section className="wbPane" aria-label="风险复核列表区">
                <div className="wbPaneHeader">
                  <h2>安全复核队列</h2>
                  <span className="countBadge wbTabular">{riskTotal} 条</span>
                </div>
                <p className="wbPaneHint">
                  {isRiskDraftDirty
                    ? "当前条目有未保存草稿，已暂锁 J / K 快捷键防误切"
                    : "默认按待处理组、紧急程度与响应时限排序（快捷键 J / K 切行，/ 搜索）"}
                </p>

                {riskItems.length === 0 ? (
                  <div className="emptyState">
                    {riskStatus === "loading"
                      ? "正在读取安全复核队列..."
                      : "当前筛选条件下没有匹配的风险复核条目。"}
                  </div>
                ) : (
                  <div className="wbListScroll" role="listbox" aria-label="风险复核条目列表">
                    {riskItems.map((item) => {
                      const categories = parseMatchedCategoryPills(item.matched_categories_json);
                      const isSelected = activeRiskId === item.id;
                      const pMeta = priorityPillMeta(item.priority);
                      const slaPill = resolveRiskSlaPill(item);
                      const rowDirty = Boolean(riskDrafts[item.id]?.dirty);
                      return (
                        <button
                          key={item.id}
                          type="button"
                          role="option"
                          aria-selected={isSelected}
                          className={`workItemRow wbQueueRow${isSelected ? " isActive" : ""}`}
                          onClick={() => setSelectedRiskId(item.id)}
                        >
                          <div className="wbListRowTop">
                            <span className="wbListRowTitle">
                              <span className={riskDotClass(item.risk_level)} aria-hidden="true" />
                              <span>{SOURCE_TYPE_LABELS[item.source_type] || "安全复核条目"}</span>
                              {rowDirty ? <span className="wbPill wbPill--warn">有草稿</span> : null}
                            </span>
                            <div className="wbPillGroup">
                              <span className={riskStatusPillClass(item.review_status)}>
                                {RISK_STATUS_LABELS[item.review_status] || item.review_status}
                              </span>
                              {pMeta ? <span className={pMeta.className}>{pMeta.label}</span> : null}
                              {slaPill ? <span className={slaPill.className}>{slaPill.label}</span> : null}
                            </div>
                          </div>
                          <p className="wbListRowExcerpt">
                            {item.source_excerpt || categories.join("、")}
                          </p>
                          <div className="wbListRowMeta">
                            <span className="wbMono">
                              {item.anonymous_id || `参与者 ${item.user_id.slice(-6)}`}
                            </span>
                            <span className="wbTabular">{formatCompactTime(item.created_at)}</span>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}

                <WbPaginationBar
                  page={riskPage}
                  pageSize={PAGE_SIZE}
                  total={riskTotal}
                  hasMore={riskHasMore}
                  busy={riskStatus === "loading"}
                  summaryLabel="服务端分页"
                  onPageChange={(nextPage) => setRiskPage(nextPage)}
                />
              </section>

              <section className="wbPane wbPaneSticky" aria-label="风险复核处置区">
                <div className="wbPaneHeader">
                  <div>
                    <h2>风险核查与处置</h2>
                    {activeRiskRecord ? (
                      <p className="wbPaneSubtitle wbMono">
                        {activeRiskRecord.id} / {activeRiskRecord.anonymous_id || `参与者 ${activeRiskRecord.user_id.slice(-6)}`} / 版本 v{activeRiskRecord.review_version ?? 0}
                      </p>
                    ) : null}
                  </div>
                  {activeRiskRecord ? (
                    <div className="wbPillGroup">
                      <span className={riskPillClass(activeRiskRecord.risk_level)}>
                        <span className={riskDotClass(activeRiskRecord.risk_level)} aria-hidden="true" />
                        {riskText(activeRiskRecord.risk_level)}
                      </span>
                      <span className={riskStatusPillClass(activeRiskRecord.review_status)}>
                        {RISK_STATUS_LABELS[activeRiskRecord.review_status] || activeRiskRecord.review_status}
                      </span>
                    </div>
                  ) : null}
                </div>

                {activeRiskRecord && activeRiskDraft ? (
                  <div className="detailContent wbFieldStack">
                    {riskDetailError ? (
                      <div className="wbInlineAlert" role="alert">
                        <span>{riskDetailError}</span>
                        <button
                          type="button"
                          className="wbGhostBtn"
                          onClick={() => void loadRiskDetail(activeRiskRecord.id)}
                        >
                          重试加载详情
                        </button>
                      </div>
                    ) : null}

                    <div className="wbSupervisionContextCard" aria-label="触发记录脱敏摘录区">
                      <div className="wbListRowTop">
                        <strong className="wbDetailBlockTitle">触发记录脱敏摘录</strong>
                        {safeRiskSourceLink ? (
                          <a className="textLink" href={safeRiskSourceLink.href}>
                            {safeRiskSourceLink.label}
                          </a>
                        ) : null}
                      </div>
                      <p className="wbContextExcerpt">
                        {riskDetailStatus === "loading" && !riskDetail
                          ? "正在核验源记录脱敏摘录与访问边界..."
                          : riskDetail?.record.id === activeRiskRecord.id
                            ? riskDetail.source_context?.excerpt ||
                              activeRiskRecord.source_excerpt ||
                              "该条目暂无可展示的脱敏原文摘录。"
                            : activeRiskRecord.source_excerpt || "正在加载完整脱敏摘录..."}
                      </p>
                      {riskDetail?.record.id === activeRiskRecord.id && riskDetail.source_context?.notice ? (
                        <p className="wbReviewNotice">{riskDetail.source_context.notice}</p>
                      ) : null}
                    </div>

                    <DetailSection title="核查元信息">
                      <div className="wbDetailBlock">
                        <div className="detailRow">
                          <span className="detailLabel">触发来源</span>
                          <span className="detailValue">
                            {SOURCE_TYPE_LABELS[activeRiskRecord.source_type] || activeRiskRecord.source_type}
                            <span className="wbMono muted" style={{ marginLeft: "8px", fontSize: "12px" }}>
                              #{activeRiskRecord.source_id.slice(-8)}
                            </span>
                          </span>
                        </div>
                        <div className="detailRow">
                          <span className="detailLabel">触发风险类别</span>
                          <span className="detailValue">
                            <span className="wbPillGroup">
                              {parseMatchedCategoryPills(activeRiskRecord.matched_categories_json).map((cat) => (
                                <span className={riskPillClass(activeRiskRecord.risk_level)} key={cat}>
                                  {cat}
                                </span>
                              ))}
                            </span>
                          </span>
                        </div>
                        <div className="detailRow">
                          <span className="detailLabel">安全处置路由</span>
                          <span className="detailValue">
                            {SAFETY_ROUTE_LABELS[activeRiskRecord.safety_route || ""] ||
                              activeRiskRecord.safety_route ||
                              "人工安全复核"}
                          </span>
                        </div>
                        <div className="detailRow">
                          <span className="detailLabel">响应时限与状态</span>
                          <span className="detailValue wbTabular">
                            {activeRiskRecord.due_at ? formatFullTime(activeRiskRecord.due_at) : "未设固定时限"}
                            {activeRiskRecord.is_overdue ? "（已超时）" : ""}
                            {activeRiskRecord.escalated_at ? ` / 已于 ${formatCompactTime(activeRiskRecord.escalated_at)} 升级` : ""}
                          </span>
                        </div>
                        <div className="detailRow">
                          <span className="detailLabel">触发 / 最近复核</span>
                          <span className="detailValue wbTabular">
                            {formatFullTime(activeRiskRecord.created_at)} /{" "}
                            {activeRiskRecord.reviewed_at ? formatFullTime(activeRiskRecord.reviewed_at) : "尚未复核"}
                          </span>
                        </div>
                        {activeRiskRecord.action_taken ? (
                          <div className="detailRow">
                            <span className="detailLabel">已登记措施</span>
                            <span className="detailValue">{activeRiskRecord.action_taken}</span>
                          </div>
                        ) : null}
                        {activeRiskRecord.review_note ? (
                          <div className="detailRow">
                            <span className="detailLabel">已登记复核说明</span>
                            <span className="detailValue">{activeRiskRecord.review_note}</span>
                          </div>
                        ) : null}
                        {activeRiskRecord.closed_reason ? (
                          <div className="detailRow">
                            <span className="detailLabel">已登记结案原因</span>
                            <span className="detailValue">{activeRiskRecord.closed_reason}</span>
                          </div>
                        ) : null}
                      </div>
                    </DetailSection>

                    {activeRiskRecord.review_status === "closed" || (riskDetail && riskDetail.record.id === activeRiskRecord.id && !riskDetail.can_review) ? (
                      <div className="wbSoftBand wbSupervisionArchiveSummary" aria-label="已关闭复核归档说明">
                        <strong className="wbDetailBlockTitle">安全复核已关闭归档</strong>
                        <p className="wbReviewNotice">
                          该风险复核条目已正式结案归档，为保证安全审计链完整，已关闭记录不可直接重开。如后续出现新安全信号，系统将生成新的复核条目。
                        </p>
                      </div>
                    ) : (
                      <div className="wbSoftBand" aria-label="登记风险复核结论区">
                        <div className="wbListRowTop">
                          <strong className="wbDetailBlockTitle">登记复核结论</strong>
                          <span className="wbCharCount">
                            当前基准版本 v{activeRiskDraft.baseVersion}
                          </span>
                        </div>

                        {riskConflictById[activeRiskRecord.id] ? (
                          <div className="wbInlineConfirm" role="alert">
                            <span>
                              后台记录已更新至版本 v{activeRiskRecord.review_version ?? activeRiskDraft.baseVersion}，你的草稿已完整保留。
                            </span>
                            <button
                              type="button"
                              className="wbGhostBtn"
                              onClick={() => {
                                setRiskConflictById((prev) => ({ ...prev, [activeRiskRecord.id]: false }));
                                delete riskIdempotencyKeysRef.current[activeRiskRecord.id];
                                setRiskDrafts((current) => {
                                  const existing = current[activeRiskRecord.id] ?? activeRiskDraft;
                                  return {
                                    ...current,
                                    [activeRiskRecord.id]: {
                                      ...existing,
                                      baseVersion: Number(activeRiskRecord.review_version ?? existing.baseVersion),
                                    },
                                  };
                                });
                              }}
                            >
                              同步最新状态并沿用草稿
                            </button>
                          </div>
                        ) : null}

                        <div className="wbFieldStack">
                          <label className="tokenField" style={{ margin: 0 }}>
                            <span>更新复核状态</span>
                            <select
                              aria-label="风险复核目标状态"
                              value={activeRiskDraft.review_status}
                              onChange={(event) =>
                                updateRiskDraft(activeRiskRecord, {
                                  review_status: event.target.value as RiskReviewStatus,
                                })
                              }
                            >
                              <option value="reviewed">已复核</option>
                              <option value="follow_up_needed">需持续跟进</option>
                              <option value="transferred">已转交线下或督导</option>
                              <option value="closed">已关闭</option>
                            </select>
                          </label>

                          <div className="wbFieldStack">
                            <div className="wbFieldHeader">
                              <label htmlFor="risk-action-taken-input">已采取措施</label>
                              <span className="wbCharCount">
                                {activeRiskDraft.action_taken.length} / {MAX_ACTION_LEN}
                              </span>
                            </div>
                            <div className="wbTemplateBar" aria-label="快捷措施参考模板">
                              {RISK_ACTION_TEMPLATES.map((tpl) => (
                                <button
                                  key={tpl.label}
                                  type="button"
                                  className="wbTemplateBtn"
                                  onClick={() =>
                                    updateRiskDraft(activeRiskRecord, {
                                      action_taken: activeRiskDraft.action_taken.trim()
                                        ? `${activeRiskDraft.action_taken.trim()} ${tpl.text}`.slice(0, MAX_ACTION_LEN)
                                        : tpl.text,
                                    })
                                  }
                                >
                                  + {tpl.label}
                                </button>
                              ))}
                            </div>
                            <input
                              id="risk-action-taken-input"
                              aria-label="填写已采取措施"
                              maxLength={MAX_ACTION_LEN}
                              value={activeRiskDraft.action_taken}
                              onChange={(event) =>
                                updateRiskDraft(activeRiskRecord, { action_taken: event.target.value })
                              }
                              placeholder="请结合实际核查情况填写已采取的安全措施（不自动预设结论）"
                            />
                          </div>

                          <div className="wbFieldStack">
                            <div className="wbFieldHeader">
                              <label htmlFor="risk-review-note-input">复核说明</label>
                              <span className="wbCharCount">
                                {activeRiskDraft.review_note.length} / {MAX_NOTE_LEN}
                              </span>
                            </div>
                            <textarea
                              id="risk-review-note-input"
                              className="wbTextarea"
                              aria-label="填写风险复核说明"
                              rows={3}
                              maxLength={MAX_NOTE_LEN}
                              value={activeRiskDraft.review_note}
                              onChange={(event) =>
                                updateRiskDraft(activeRiskRecord, { review_note: event.target.value })
                              }
                              placeholder="记录核查依据、风险判断要点与下一步跟进安排"
                            />
                          </div>

                          {activeRiskDraft.review_status === "closed" || activeRiskDraft.review_status === "follow_up_needed" ? (
                            <div className="wbFieldStack">
                              <div className="wbFieldHeader">
                                <label htmlFor="risk-closed-reason-input">
                                  {activeRiskDraft.review_status === "closed" ? "结案原因（关闭必填）" : "跟进/结案补充原因（选填）"}
                                </label>
                                <span className="wbCharCount">
                                  {activeRiskDraft.closed_reason.length} / {MAX_CLOSED_REASON_LEN}
                                </span>
                              </div>
                              <input
                                id="risk-closed-reason-input"
                                aria-label="填写结案原因"
                                maxLength={MAX_CLOSED_REASON_LEN}
                                value={activeRiskDraft.closed_reason}
                                onChange={(event) =>
                                  updateRiskDraft(activeRiskRecord, { closed_reason: event.target.value })
                                }
                                placeholder={
                                  activeRiskDraft.review_status === "closed"
                                    ? "明确填写安全核查关闭依据"
                                    : "选填：补充暂未关闭原因或跟进节点"
                                }
                              />
                            </div>
                          ) : null}

                          <div className="wbActionRowLeft">
                            <button
                              className="primaryButton"
                              type="button"
                              onClick={() => void handleSubmitRiskReview(activeRiskRecord)}
                              disabled={savingRiskId === activeRiskRecord.id}
                            >
                              {savingRiskId === activeRiskRecord.id ? "提交中..." : "提交复核结论"}
                            </button>
                            {activeRiskDraft.dirty ? (
                              <button
                                className="wbGhostBtn"
                                type="button"
                                onClick={() => resetRiskDraft(activeRiskRecord)}
                                disabled={savingRiskId === activeRiskRecord.id}
                              >
                                重置草稿
                              </button>
                            ) : null}
                          </div>
                        </div>
                      </div>
                    )}

                    <DetailSection title={`处置与审计时间线（${riskTimelineItems.length}）`}>
                      <WbAuditTimeline
                        items={riskTimelineItems}
                        emptyText="暂无已留痕的风险复核流转记录。"
                      />
                    </DetailSection>
                  </div>
                ) : (
                  <div className="emptyState">从左侧选择一条风险复核记录查看脱敏摘录并进行人工核查。</div>
                )}
              </section>
            </div>
          </>
        )
      ) : (
        <>
          <div className="wbToolbar" aria-label="测评画像服务端筛选栏">
            <WbSegmentedTabs
              ariaLabel="按画像复核进度分组筛选"
              layoutId="profile-status-group"
              options={profileGroupTabs}
              value={profileStatusGroup}
              onChange={(next) => {
                setProfileStatusGroup(next);
                setProfileExactStatus("");
                setProfilePage(1);
              }}
              compact
            />

            <div className="wbToolbarGroup">
              <select
                className="wbSelect"
                aria-label="按精确画像复核状态筛选"
                value={profileExactStatus}
                onChange={(event) => {
                  setProfileExactStatus(event.target.value);
                  setProfilePage(1);
                }}
              >
                <option value="">全部精确状态</option>
                <option value="pending">待复核</option>
                <option value="in_progress">复核中</option>
                <option value="reviewed">已复核</option>
                <option value="escalated">已升级</option>
                <option value="closed">已关闭</option>
              </select>

              <button
                type="button"
                className={`wbToggleChip${profileReviewOnly ? " isActive" : ""}`}
                aria-pressed={profileReviewOnly}
                onClick={() => {
                  setProfileReviewOnly((prev) => !prev);
                  setProfilePage(1);
                }}
              >
                <span className="wbDot wbDot--medium" aria-hidden="true" />
                <span>仅看需复核画像</span>
              </button>

              <div className="wbSearchBox wbRecordSearch">
                <input
                  ref={profileSearchRef}
                  value={profileKeywordInput}
                  onChange={(event) => {
                    setProfileKeywordInput(event.target.value);
                    setProfilePage(1);
                  }}
                  placeholder="搜索画像名称、匿名编号或结论（/）"
                  aria-label="搜索测评画像记录"
                />
                {profileKeywordInput ? (
                  <button
                    type="button"
                    className="wbSearchClear"
                    aria-label="清空画像搜索"
                    onClick={() => {
                      setProfileKeywordInput("");
                      setProfileKeyword("");
                      setProfilePage(1);
                    }}
                  >
                    ×
                  </button>
                ) : null}
              </div>

              {hasProfileFilters ? (
                <button type="button" className="wbGhostBtn" onClick={resetProfileFilters}>
                  重置筛选
                </button>
              ) : null}
            </div>
          </div>

          {profileError ? (
            <div className="wbToast wbToast--error" role="alert">
              <span>{profileError}</span>
              <button
                type="button"
                className="wbGhostBtn"
                onClick={() => void loadProfileQueue(profilePage, activeProfileId)}
              >
                重试读取
              </button>
            </div>
          ) : null}

          <div className="wbSplitLayout" role="tabpanel" aria-label="测评画像复核队列主视图">
            <section className="wbPane" aria-label="画像复核列表区">
              <div className="wbPaneHeader">
                <h2>测评画像队列</h2>
                <span className="countBadge wbTabular">{profileTotal} 条</span>
              </div>
              <p className="wbPaneHint">
                {isProfileDraftDirty
                  ? "当前画像有未保存复核草稿，已暂锁 J / K 快捷键防误切"
                  : "仅展示当前账号授权且具备有效研究同意的画像（快捷键 J / K 切行，/ 搜索）"}
              </p>

              {profileItems.length === 0 ? (
                <div className="emptyState">
                  {profileStatus === "loading"
                    ? "正在读取授权范围内的测评画像..."
                    : "当前筛选条件下暂无需要处理的测评画像记录。"}
                </div>
              ) : (
                <div className="wbListScroll" role="listbox" aria-label="测评画像条目列表">
                  {profileItems.map((item) => {
                    const reviewState = item.latest_review?.review_status || "pending";
                    const isSelected = activeProfileId === item.id;
                    const rowDirty = Boolean(profileDrafts[item.id]?.dirty);
                    return (
                      <button
                        key={item.id}
                        type="button"
                        role="option"
                        aria-selected={isSelected}
                        className={`workItemRow wbQueueRow${isSelected ? " isActive" : ""}`}
                        onClick={() => {
                          if (pinnedProfileId) clearPinnedProfile(item.id);
                          else setSelectedProfileId(item.id);
                        }}
                      >
                        <div className="wbListRowTop">
                          <span className="wbListRowTitle">
                            <span className={riskDotClass(item.risk_level)} aria-hidden="true" />
                            <span>{item.profile_name || "未命名画像"}</span>
                            {rowDirty ? <span className="wbPill wbPill--warn">有草稿</span> : null}
                          </span>
                          <div className="wbPillGroup">
                            <span className={profileStatusPillClass(reviewState)}>
                              {profileReviewStatusText(reviewState)}
                            </span>
                            <span className="wbPill wbPill--neutral wbTabular">
                              置信度 {confidenceText(item.confidence)}
                            </span>
                          </div>
                        </div>
                        <p className="wbListRowExcerpt">
                          {item.latest_review?.review_decision
                            ? `最新结论：${item.latest_review.review_decision}`
                            : item.requires_review
                              ? "系统标记需人工核查确认"
                              : item.risk_level === "high"
                                ? "高风险画像建议人工复核"
                                : "低置信度画像建议核对"}
                        </p>
                        <div className="wbListRowMeta">
                          <span className="wbMono">{item.anonymous_id}</span>
                          <span className="wbTabular">
                            第 {item.round} 轮 / {formatCompactTime(item.created_at)}
                          </span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}

              <WbPaginationBar
                page={profilePage}
                pageSize={PAGE_SIZE}
                total={profileTotal}
                hasMore={profileHasMore}
                busy={profileStatus === "loading"}
                summaryLabel="服务端分页"
                onPageChange={(nextPage) => setProfilePage(nextPage)}
              />
            </section>

            <section className="wbPane wbPaneSticky" aria-label="测评画像复核处置区">
              <div className="wbPaneHeader">
                <div>
                  <h2>画像核查与处置</h2>
                  {activeProfile ? (
                    <p className="wbPaneSubtitle wbMono">
                      {activeProfile.id} / {activeProfile.anonymous_id}
                    </p>
                  ) : null}
                </div>
                {activeProfile ? (
                  <div className="wbPillGroup">
                    <span className={riskPillClass(activeProfile.risk_level)}>
                      <span className={riskDotClass(activeProfile.risk_level)} aria-hidden="true" />
                      {riskText(activeProfile.risk_level)}
                    </span>
                    <span className="wbPill wbPill--neutral wbTabular">
                      置信度 {confidenceText(activeProfile.confidence)}
                    </span>
                    <span className={profileStatusPillClass(activeProfile.latest_review?.review_status)}>
                      {profileReviewStatusText(activeProfile.latest_review?.review_status)}
                    </span>
                  </div>
                ) : null}
              </div>

              {pinnedProfileId && pinnedProfileStatus === "loading" && !activeProfile ? (
                <div className="emptyState" role="status">
                  正在独立核验并读取指定画像 <code className="wbMono">{pinnedProfileId}</code>...
                </div>
              ) : pinnedProfileId && pinnedProfileStatus === "error" ? (
                <div className="wbSoftBand" role="alert" aria-label="指定画像不可访问">
                  <strong className="wbDetailBlockTitle">无法定位指定的学生画像</strong>
                  <p className="wbReviewNotice">{pinnedProfileError}</p>
                  <p className="wbReviewNotice">
                    为防止误把复核结论登记到其他参与者身上，系统已禁用自动跳转首条记录与保存操作。
                  </p>
                  <div className="wbActionRowLeft">
                    <button
                      type="button"
                      className="secondaryButton"
                      onClick={() => void loadPinnedProfile(pinnedProfileId)}
                    >
                      重试定位
                    </button>
                    <button
                      type="button"
                      className="wbGhostBtn"
                      onClick={() => clearPinnedProfile(profileItems[0]?.id || "")}
                    >
                      返回画像队列
                    </button>
                  </div>
                </div>
              ) : activeProfile && activeProfileDraft ? (
                <div className="detailContent wbFieldStack">
                  {pinnedProfileId === activeProfile.id ? (
                    <div className="wbInlineConfirm" aria-label="已锁定指定画像">
                      <span>
                        当前已锁定指定画像 <strong className="wbMono">{activeProfile.anonymous_id}</strong>（跨页直达模式，不会自动切回队列首条）。
                      </span>
                      <button
                        type="button"
                        className="wbGhostBtn"
                        onClick={() => clearPinnedProfile(profileItems[0]?.id || "")}
                      >
                        退出锁定返回队列
                      </button>
                    </div>
                  ) : null}
                  <div className="wbDetailBlock">
                    <div className="detailRow">
                      <span className="detailLabel">画像名称</span>
                      <span className="detailValue">
                        <strong>{activeProfile.profile_name || "未命名画像"}</strong>
                      </span>
                    </div>
                    <div className="detailRow">
                      <span className="detailLabel">匿名编号 / 轮次</span>
                      <span className="detailValue wbMono">
                        {activeProfile.anonymous_id} / 第 {activeProfile.round} 轮
                      </span>
                    </div>
                    <div className="detailRow">
                      <span className="detailLabel">纳入复核原因</span>
                      <span className="detailValue">
                        <span className="wbPillGroup">
                          {activeProfile.requires_review ? (
                            <span className="wbPill wbPill--warn">系统标记需人工复核</span>
                          ) : null}
                          {activeProfile.risk_level === "high" ? (
                            <span className="wbPill wbPill--danger">高风险提示</span>
                          ) : null}
                          {Number(activeProfile.confidence ?? 1) < 0.5 ? (
                            <span className="wbPill wbPill--warn">
                              低置信度（{confidenceText(activeProfile.confidence)}）
                            </span>
                          ) : null}
                          {!activeProfile.requires_review &&
                          activeProfile.risk_level !== "high" &&
                          Number(activeProfile.confidence ?? 1) >= 0.5 ? (
                            <span className="wbPill wbPill--neutral">常规授权画像</span>
                          ) : null}
                        </span>
                      </span>
                    </div>
                    <div className="detailRow">
                      <span className="detailLabel">最新复核结论</span>
                      <span className="detailValue">
                        {activeProfile.latest_review?.review_decision || "尚未保存人工复核结论"}
                      </span>
                    </div>
                    <div className="detailRow">
                      <span className="detailLabel">画像完整报告</span>
                      <span className="detailValue">
                        <a className="textLink" href={`/profiles/${encodeURIComponent(activeProfile.id)}`}>
                          查看完整画像详情
                        </a>
                      </span>
                    </div>
                  </div>

                  {!canSubmitProfileReview ? (
                    <div className="wbSoftBand" aria-label="研究者只读权限提示">
                      <strong className="wbDetailBlockTitle">当前账号为只读核查模式</strong>
                      <p className="wbReviewNotice">
                        研究者账号可查阅已授权对象的测评画像与既有复核历史；正式画像复核签字登记仅限督导与管理员操作。
                      </p>
                    </div>
                  ) : (
                    <div className="wbSoftBand" aria-label="登记画像复核结论区">
                      <div className="wbListRowTop">
                        <strong className="wbDetailBlockTitle">追加登记画像复核结论</strong>
                        <span className="wbCharCount">不覆盖学生端原始画像</span>
                      </div>

                      {profileConflictById[activeProfile.id] ? (
                        <div className="wbInlineConfirm" role="alert">
                          <span>该画像已有新增复核记录，你的草稿已完整保留。</span>
                          <button
                            type="button"
                            className="wbGhostBtn"
                            onClick={() => {
                              setProfileConflictById((prev) => ({ ...prev, [activeProfile.id]: false }));
                              delete profileIdempotencyKeysRef.current[activeProfile.id];
                              setProfileDrafts((current) => {
                                const existing = current[activeProfile.id] ?? activeProfileDraft;
                                return {
                                  ...current,
                                  [activeProfile.id]: {
                                    ...existing,
                                    baseLatestReviewId: activeProfile.latest_review?.id || "",
                                  },
                                };
                              });
                            }}
                          >
                            同步最新记录并沿用草稿
                          </button>
                        </div>
                      ) : null}

                      <div className="wbFieldStack">
                        <label className="tokenField" style={{ margin: 0 }}>
                          <span>复核状态</span>
                          <select
                            aria-label="画像复核目标状态"
                            value={activeProfileDraft.review_status}
                            onChange={(event) =>
                              updateProfileDraft(activeProfile, {
                                review_status: event.target.value as ProfileReviewStatus,
                              })
                            }
                          >
                            <option value="reviewed">已复核</option>
                            <option value="in_progress">复核中</option>
                            <option value="escalated">已升级</option>
                            <option value="closed">已关闭</option>
                          </select>
                        </label>

                        <div className="wbFieldStack">
                          <div className="wbFieldHeader">
                            <label htmlFor="profile-decision-input">复核结论</label>
                            <span className="wbCharCount">
                              {activeProfileDraft.review_decision.length} / {MAX_DECISION_LEN}
                            </span>
                          </div>
                          <div className="wbTemplateBar" aria-label="画像复核结论参考模板">
                            {PROFILE_DECISION_TEMPLATES.map((tpl) => (
                              <button
                                key={tpl.label}
                                type="button"
                                className="wbTemplateBtn"
                                onClick={() =>
                                  updateProfileDraft(activeProfile, {
                                    review_decision: tpl.text,
                                  })
                                }
                              >
                                + {tpl.label}
                              </button>
                            ))}
                          </div>
                          <input
                            id="profile-decision-input"
                            aria-label="填写画像复核结论"
                            maxLength={MAX_DECISION_LEN}
                            value={activeProfileDraft.review_decision}
                            onChange={(event) =>
                              updateProfileDraft(activeProfile, { review_decision: event.target.value })
                            }
                            placeholder="请填写明确的人工复核结论（不预设默认结论）"
                          />
                        </div>

                        <div className="wbFieldStack">
                          <div className="wbFieldHeader">
                            <label htmlFor="profile-action-summary-input">处置摘要</label>
                            <span className="wbCharCount">
                              {activeProfileDraft.action_summary.length} / {MAX_ACTION_LEN}
                            </span>
                          </div>
                          <input
                            id="profile-action-summary-input"
                            aria-label="填写画像处置摘要"
                            maxLength={MAX_ACTION_LEN}
                            value={activeProfileDraft.action_summary}
                            onChange={(event) =>
                              updateProfileDraft(activeProfile, { action_summary: event.target.value })
                            }
                            placeholder="记录后续观察或督导协同动作（仅工作人员可见）"
                          />
                        </div>

                        <div className="wbFieldStack">
                          <div className="wbFieldHeader">
                            <label htmlFor="profile-note-input">内部复核备注</label>
                            <span className="wbCharCount">
                              {activeProfileDraft.note.length} / {MAX_NOTE_LEN}
                            </span>
                          </div>
                          <textarea
                            id="profile-note-input"
                            className="wbTextarea"
                            aria-label="填写画像内部复核备注"
                            rows={3}
                            maxLength={MAX_NOTE_LEN}
                            value={activeProfileDraft.note}
                            onChange={(event) =>
                              updateProfileDraft(activeProfile, { note: event.target.value })
                            }
                            placeholder="内部核查备注，始终仅授权工作人员可见，不向学生端透出"
                          />
                        </div>

                        <label className="wbCheckboxRow">
                          <input
                            type="checkbox"
                            checked={activeProfileDraft.visible_to_student}
                            onChange={(event) =>
                              updateProfileDraft(activeProfile, {
                                visible_to_student: event.target.checked,
                              })
                            }
                          />
                          <span>
                            允许学生端查看本次复核状态与结论（默认关闭；内部备注与处置摘要始终隐藏）
                          </span>
                        </label>

                        <div className="wbActionRowLeft">
                          <button
                            className="primaryButton"
                            type="button"
                            onClick={() => void handleSubmitProfileReview(activeProfile)}
                            disabled={savingProfileId === activeProfile.id}
                          >
                            {savingProfileId === activeProfile.id ? "保存中..." : "保存画像复核"}
                          </button>
                          {activeProfileDraft.dirty ? (
                            <button
                              className="wbGhostBtn"
                              type="button"
                              onClick={() => resetProfileDraft(activeProfile)}
                              disabled={savingProfileId === activeProfile.id}
                            >
                              重置草稿
                            </button>
                          ) : null}
                        </div>
                      </div>
                    </div>
                  )}

                  <DetailSection title={`历史复核记录（${profileHistoryOwnerId === activeProfile.id ? profileHistoryTotal : 0}）`}>
                    {profileHistoryStatus === "loading" || profileHistoryOwnerId !== activeProfile.id ? (
                      <p className="wbMutedNote">正在读取画像复核历史...</p>
                    ) : profileHistoryStatus === "error" ? (
                      <div className="wbInlineAlert" role="alert">
                        <span>画像复核历史读取失败。</span>
                        <button
                          type="button"
                          className="wbGhostBtn"
                          onClick={() => void loadProfileHistory(activeProfile.id, profileHistoryPage)}
                        >
                          重试
                        </button>
                      </div>
                    ) : (
                      <>
                        <WbAuditTimeline
                          items={profileHistoryItems}
                          emptyText="该画像暂无历史人工复核记录。"
                        />
                        {profileHistoryTotal > PROFILE_HISTORY_PAGE_SIZE ? (
                          <WbPaginationBar
                            page={profileHistoryPage}
                            pageSize={PROFILE_HISTORY_PAGE_SIZE}
                            total={profileHistoryTotal}
                            hasMore={profileHistoryHasMore}
                            busy={false}
                            summaryLabel="历史记录分页"
                            onPageChange={(nextPage) => {
                              setProfileHistoryPage(nextPage);
                              void loadProfileHistory(activeProfile.id, nextPage);
                            }}
                          />
                        ) : null}
                      </>
                    )}
                  </DetailSection>
                </div>
              ) : (
                <div className="emptyState">从左侧选择一条测评画像查看详情、复核历史并登记人工复核结论。</div>
              )}
            </section>
          </div>
        </>
      )}
    </section>
  );
}
