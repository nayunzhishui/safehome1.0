// Author: Antigravity | Date: 2026-12-14 | Tool created by Antigravity
// 心安处变化与复盘（/companion/growth · Stage 16 W16-03）：看见变化轻可视化（0–10 平滑贝塞尔丝带）与 28 天个人基线、
// 周度复盘与同行计数（嵌 7 天迷你丝带）、7/30/90 天可视化模式图谱（高危零图表硬锁）、
// 个人能力与情境工具台（4 大能力自选 + 10 工坊中文沉淀度 + 5 档反断签节奏 + If-Then/Plan B + 顺手卡槽 + 轻提醒三态）、
// 自助整理与回看信；严守高危零装饰锁与 COMMERCE_ENABLED=0 零 404 熔断。
import React, { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { motion } from "motion/react";
import { AppLink, navigate, useLocationState } from "../../router";
import {
  getAuthSessionRevision,
  getUser,
  subscribeAuthSession,
} from "../../services/authState";
import {
  generateDeepReport,
  getCommerceSkus,
  getDeepReportPreview,
  getLatestDeepReport,
  getMyEntitlements,
  getNotificationConfig,
  getPeerSceneCounts,
  getPersonalBaseline,
  getProgressSummary,
  getTrainingEffectiveness,
  getTrainingPlan,
  getWeeklyReport,
  saveTrainingPlanAssignment,
  type CommerceSku,
  type CommerceSkusResponse,
  type DeepReportFetchResult,
  type DeepReportPreview,
  type DeepReportPreviewResult,
  type DeepReportSnapshot,
  type DeepReportWindowDays,
  type NotificationConfigResponse,
  type PeerSceneCountsResponse,
  type PersonalBaselineResponse,
  type ProgressRangeKey,
  type ProgressSummaryResponse,
  type TrainingEffectivenessResponse,
  type TrainingFocusCapability,
  type TrainingPlanCadence,
  type TrainingPlanPhase,
  type TrainingPlanResponse,
  type TrainingPlanStatus,
  type UserEntitlement,
  type WeeklyReportResponse,
} from "../../services/domains/growthCommerceApi";
import {
  createMyGoal,
  DIARY_SCENE_OPTIONS,
  getEmotionThermometerTrend,
  listCheckins,
  listMyGoals,
  listTrainingCards,
  type CompanionGoalRecord,
  type EffectiveCardItem,
  type EmotionThermometerDailySeriesItem,
  type EmotionThermometerTrendResponse,
  type TrainingCardItem,
} from "../../services/domains/parentCompanionApi";
import { CompanionShell, triggerQuickCardModal } from "../../components/CompanionShell";
import { InkBrushUnderline } from "../../components/CompanionMotionFx";
import { SpringNumberTicker } from "../../components/SpringNumberTicker";
import type { DrainSlotAnchorHandoff } from "../../components/growth/PatternMapChartsSection";
import { useCapabilityWorkbenchSync } from "../../components/growth/useCapabilityWorkbenchSync";
import {
  InkParticleCanvas,
  InkStampSeal,
  useQuietSafetyMotion,
  type InkParticleCanvasHandle,
} from "../../components/topic/InkWashFx";
import { DomainApiError } from "../../services/domains/httpClient";

const PatternMapChartsSection = React.lazy(() =>
  import("../../components/growth/PatternMapChartsSection").then((mod) => ({
    default: mod.PatternMapChartsSection,
  })),
);
const CapabilityWorkbenchTab = React.lazy(() =>
  import("../../components/growth/CapabilityWorkbenchTab").then((mod) => ({
    default: mod.CapabilityWorkbenchTab,
  })),
);
const InkScrollPanel = React.lazy(() =>
  import("../../components/growth/InkScrollPanel").then((mod) => ({
    default: mod.InkScrollPanel,
  })),
);
const SupportiveSelfReviewTab = React.lazy(() =>
  import("../../components/SupportiveSelfReviewTab").then((mod) => ({
    default: mod.SupportiveSelfReviewTab,
  })),
);

function GrowthTabSuspenseFallback({
  label,
  quietSafety,
}: {
  label: string;
  quietSafety: boolean;
}) {
  return (
    <div
      className={`cp-grw-card s17-next-step-skeleton${quietSafety ? " is-quiet" : ""}`}
      role="status"
      aria-live="polite"
    >
      <div className="s17-next-step-skeleton-line s17-next-step-skeleton-line--title" aria-hidden="true" />
      <div className="s17-next-step-skeleton-line s17-next-step-skeleton-line--body" aria-hidden="true" />
      <p className="cp-help cp-copy-flush">正在展开{label}…</p>
    </div>
  );
}

type GrowthTab = "overview" | "weekly" | "deep" | "plan" | "scroll" | "review";

interface SuppressionFlag {
  suppressed?: boolean;
  reason?: string;
}

const ALLOWED_TABS: GrowthTab[] = ["overview", "weekly", "deep", "plan", "scroll", "review"];

const GROWTH_TAB_ITEMS: readonly { key: GrowthTab; label: string }[] = [
  { key: "overview", label: "看见变化" },
  { key: "weekly", label: "周度复盘" },
  { key: "deep", label: "模式图谱" },
  { key: "plan", label: "能力与工具台" },
  { key: "scroll", label: "手账长卷" },
  { key: "review", label: "自助整理" },
];

const STABILITY_LABELS: Record<string, string> = {
  insufficient: "记录积累中",
  low_confidence: "初步观察线索",
  fluctuating: "波动观察中",
  converging: "规律逐渐清晰",
  stable: "节奏相对平稳",
};

const SLOT_LABELS: Record<string, string> = {
  morning: "早晨（6–9 点）",
  daytime: "白天（9–17 点）",
  evening: "傍晚（17–20 点）",
  night: "晚上（20–23 点）",
  late_night: "深夜（23–6 点）",
};

const SLOT_SHORT_META: Record<string, { label: string; hours: string }> = {
  morning: { label: "早晨", hours: "06:00-09:00" },
  daytime: { label: "白天", hours: "09:00-17:00" },
  evening: { label: "傍晚", hours: "17:00-20:00" },
  night: { label: "晚上", hours: "20:00-23:00" },
  late_night: { label: "深夜", hours: "23:00-06:00" },
};

const HANDOFF_ACTION_PRESETS = [
  "开口前先停三秒",
  "先做 15 秒慢呼气",
  "把要求缩成第一步",
  "倒扣手机喝口水再开口",
] as const;

const HANDOFF_PLAN_B_PRESETS = [
  "直接说我先去透口气",
  "先放下这事缓五分钟",
  "请家人先顶五分钟",
] as const;

interface PendingSlotAnchorDraft {
  slotKey: string;
  slotLabel: string;
  hours: string;
  scene: string;
  trigger: string;
  action: string;
  planB: string;
  saved: boolean;
}

function buildSlotAnchorDraft(payload: DrainSlotAnchorHandoff): PendingSlotAnchorDraft {
  const safeScene = isValidSceneLabel(payload.scene) ? String(payload.scene || "").trim().slice(0, 24) : "";
  const slotLabel = String(payload.slotLabel || SLOT_SHORT_META[payload.slotKey]?.label || "高耗电时段").trim();
  const hours = String(payload.hours || SLOT_SHORT_META[payload.slotKey]?.hours || "").trim();
  const slotTag = hours ? `${slotLabel}（${hours}）` : slotLabel;
  const trigger = safeScene
    ? `${slotTag}遇到「${safeScene}」开始拉紧时`
    : `${slotTag}觉得精力开始告急时`;
  return {
    slotKey: payload.slotKey,
    slotLabel,
    hours,
    scene: safeScene,
    trigger: trigger.slice(0, 140),
    action: HANDOFF_ACTION_PRESETS[0],
    planB: HANDOFF_PLAN_B_PRESETS[0],
    saved: false,
  };
}

const VALID_FOCUS_CAPABILITIES = new Set<TrainingFocusCapability>([
  "body",
  "thought",
  "flexibility",
  "repair",
]);

function parseWindowParam(raw: string | null): DeepReportWindowDays {
  const n = Number(raw);
  return n === 7 || n === 90 ? n : 30;
}

function normalizeFocusCapability(raw?: string | null): TrainingFocusCapability {
  const key = String(raw || "").trim().toLowerCase() as TrainingFocusCapability;
  return VALID_FOCUS_CAPABILITIES.has(key) ? key : "body";
}

function todayIsoDate(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function getMondayIso(offsetWeeks = 0): string {
  const now = new Date();
  const day = now.getDay();
  const diffToMonday = day === 0 ? -6 : 1 - day;
  const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate() + diffToMonday + offsetWeeks * 7);
  const y = monday.getFullYear();
  const m = String(monday.getMonth() + 1).padStart(2, "0");
  const d = String(monday.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function formatDropStatement(drop: number, count: number): string {
  if (!Number.isFinite(drop) || drop === 0) {
    return `练完中位变化不大（${count} 次）`;
  }
  if (drop > 0) {
    return `练完中位降了 ${drop} 分（${count} 次）`;
  }
  return `练完中位升了 ${Math.abs(drop)} 分（${count} 次）`;
}

function isRawInternalCode(text?: string | null): boolean {
  const s = String(text || "").trim();
  return /^[a-z][a-z0-9]*(?:_[a-z0-9]+)+$/i.test(s);
}

function isValidSceneLabel(scene?: string | null): boolean {
  const clean = String(scene || "").trim();
  if (!clean) return false;
  if (/^[\d\s._\-/]+$/.test(clean)) return false;
  if (isRawInternalCode(clean)) return false;
  return true;
}

function cleanSceneLabel(scene?: string | null, fallback = "日常互动"): string {
  const clean = String(scene || "").trim();
  return isValidSceneLabel(clean) ? clean : fallback;
}

function filterValidSceneCounts(pairs?: [string, number][] | null): [string, number][] {
  if (!Array.isArray(pairs)) return [];
  return pairs.filter(([scene]) => isValidSceneLabel(scene));
}

function formatShortDate(value?: string | null): string {
  if (!value) return "—";
  return value.slice(0, 10);
}

function formatMonthDay(isoDate: string): string {
  if (!isoDate || isoDate.length < 10) return isoDate;
  return isoDate.slice(5, 10);
}

function buildSupportiveHeadline(summary: ProgressSummaryResponse, validScenes: [string, number][]): string {
  const totalClues =
    (summary.diaries?.count || 0) +
    (summary.thermometer?.count || 0) +
    (summary.checkins?.completed_count || 0) +
    (summary.assessment?.count || 0);
  const raw = String(summary.summary_text || "").trim();
  if (summary.stability_status === "insufficient" || raw.includes("记录还不够")) {
    if (totalClues > 0) {
      return `已积累 ${totalClues} 条日常线索，再添几笔就能拼出更清晰的节奏`;
    }
    return "你已经打开了复盘本，随手记下一两笔就能慢慢看见自己的节奏";
  }
  if (summary.stability_status === "low_confidence" || raw.includes("还不够稳定")) {
    return `已经记下 ${Math.max(totalClues, 1)} 条日常线索，继续按自己的步调留痕，规律会慢慢浮现`;
  }
  if (raw && !raw.includes("记录还不够")) {
    return raw;
  }
  if (validScenes.length > 0) {
    return `近期「${validScenes[0][0]}」出现较多，已经能看出清晰的高频片段`;
  }
  return "你的日常记录正在稳步累积，继续按自己的节奏观察就好";
}

function buildSupportiveNextAction(summary: ProgressSummaryResponse, validScenes: [string, number][]): string {
  if (validScenes.length > 0) {
    return `下次围绕「${validScenes[0][0]}」场景，可以顺手挑一张 1–3 分钟的短练习试一试。`;
  }
  const raw = String(summary.next_action || "").trim();
  if (!raw || raw.includes("先完成一次测一测")) {
    return "不求每天打卡，下次有点紧绷时记一次 10 秒温度，或挑一张最短练习卡就好。";
  }
  return raw;
}

function exportGrowthSummaryPng(params: {
  title: string;
  subtitle: string;
  lines: string[];
  filename: string;
}): boolean {
  if (typeof document === "undefined") return false;
  const width = 820;
  const lineHeight = 32;
  const paddingX = 48;
  const headerHeight = 148;
  const wrappedLines: string[] = [];
  for (const rawLine of params.lines) {
    const clean = String(rawLine || "").trim();
    if (!clean) continue;
    let cursor = 0;
    while (cursor < clean.length) {
      wrappedLines.push(clean.slice(cursor, cursor + 34));
      cursor += 34;
    }
  }
  const height = Math.max(420, headerHeight + wrappedLines.length * lineHeight + 110);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return false;

  const styles = window.getComputedStyle(document.documentElement);
  const paper = styles.getPropertyValue("--cp-paper").trim() || "#f6f4ef";
  const surface = styles.getPropertyValue("--cp-surface").trim() || "#fffdf9";
  const primary = styles.getPropertyValue("--cp-primary").trim() || "#23666e";
  const ink = styles.getPropertyValue("--cp-ink").trim() || "#173c43";
  const muted = styles.getPropertyValue("--cp-muted").trim() || "#536e73";
  const lineColor = styles.getPropertyValue("--cp-line").trim() || "#e7e1d6";

  ctx.fillStyle = paper;
  ctx.fillRect(0, 0, width, height);

  ctx.fillStyle = surface;
  ctx.strokeStyle = lineColor;
  ctx.lineWidth = 2;
  ctx.fillRect(24, 24, width - 48, height - 48);
  ctx.strokeRect(24, 24, width - 48, height - 48);

  ctx.fillStyle = primary;
  ctx.font = '500 15px "PingFang SC", "Microsoft YaHei", sans-serif';
  ctx.fillText("心安处 个人复盘摘要（仅作自我观察）", paddingX, 66);

  ctx.fillStyle = ink;
  ctx.font = '600 26px "Noto Serif SC", "Songti SC", Georgia, serif';
  ctx.fillText(params.title, paddingX, 106);

  ctx.fillStyle = muted;
  ctx.font = '400 15px "PingFang SC", "Microsoft YaHei", sans-serif';
  ctx.fillText(params.subtitle, paddingX, 134);

  ctx.strokeStyle = lineColor;
  ctx.beginPath();
  ctx.moveTo(paddingX, 152);
  ctx.lineTo(width - paddingX, 152);
  ctx.stroke();

  let y = 188;
  ctx.fillStyle = ink;
  ctx.font = '400 17px "PingFang SC", "Microsoft YaHei", sans-serif';
  for (const row of wrappedLines) {
    ctx.fillText(row, paddingX, y);
    y += lineHeight;
  }

  ctx.fillStyle = muted;
  ctx.font = '400 13px "PingFang SC", "Microsoft YaHei", sans-serif';
  ctx.fillText("非医疗诊断工具，遇紧急危险请拨打 12356 / 120 / 110 / 12338", paddingX, height - 48);

  const url = canvas.toDataURL("image/png");
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = params.filename;
  anchor.click();
  return true;
}

function buildMiniTrendRibbon(series: EmotionThermometerDailySeriesItem[], days: number) {
  const sliced = days === 14 ? series.slice(-14) : days === 7 ? series.slice(-7) : series;
  const width = 460;
  const height = 132;
  const padLeft = 32;
  const padRight = 18;
  const padTop = 14;
  const padBottom = 26;
  const usableW = width - padLeft - padRight;
  const usableH = height - padTop - padBottom;
  const mapY = (val: number) => {
    const num = Number(val);
    const clamped = Number.isFinite(num) ? Math.max(0, Math.min(10, num)) : 0;
    return Math.round((padTop + ((10 - clamped) / 10) * usableH) * 10) / 10;
  };
  const points = sliced.map((item, idx) => {
    const x =
      sliced.length === 1
        ? padLeft + usableW / 2
        : padLeft + (idx / (sliced.length - 1)) * usableW;
    return {
      item,
      x: Math.round(x * 10) / 10,
      yAvg: mapY(item.avg),
      yMin: mapY(item.min),
      yMax: mapY(item.max),
      label: formatMonthDay(item.date),
    };
  });
  const coords = points.map((p) => ({ x: p.x, y: p.yAvg }));
  let linePath = "";
  let areaPath = "";
  if (coords.length === 1) {
    linePath = `M ${coords[0].x} ${coords[0].y}`;
  } else if (coords.length === 2) {
    linePath = `M ${coords[0].x} ${coords[0].y} L ${coords[1].x} ${coords[1].y}`;
  } else if (coords.length > 2) {
    const minY = padTop;
    const maxY = padTop + usableH;
    const clampY = (y: number) => Math.round(Math.max(minY, Math.min(maxY, y)) * 10) / 10;
    const r1 = (n: number) => Math.round(n * 10) / 10;
    const segs = [`M ${coords[0].x} ${coords[0].y}`];
    for (let i = 0; i < coords.length - 1; i += 1) {
      const a = coords[Math.max(0, i - 1)];
      const b = coords[i];
      const c = coords[i + 1];
      const d = coords[Math.min(coords.length - 1, i + 2)];
      segs.push(
        `C ${r1(b.x + (c.x - a.x) / 6)} ${clampY(b.y + (c.y - a.y) / 6)}, ${r1(c.x - (d.x - b.x) / 6)} ${clampY(c.y - (d.y - b.y) / 6)}, ${c.x} ${c.y}`,
      );
    }
    linePath = segs.join(" ");
  }
  if (coords.length >= 2) {
    const baseline = padTop + usableH;
    areaPath = `${linePath} L ${coords[coords.length - 1].x} ${baseline} L ${coords[0].x} ${baseline} Z`;
  }
  return { width, height, padLeft, padRight, padTop, padBottom, usableH, points, linePath, areaPath };
}

export function CompanionGrowthPage() {
  useSyncExternalStore(subscribeAuthSession, getAuthSessionRevision, getAuthSessionRevision);
  const location = useLocationState();
  const params = useMemo(() => new URLSearchParams(location.search), [location.search]);
  const user = getUser();
  const userId = user?.id || "";
  const loggedIn = Boolean(userId);

  const [activeTab, setActiveTab] = useState<GrowthTab>(() => {
    const raw = params.get("tab") as GrowthTab | null;
    return raw && ALLOWED_TABS.includes(raw) ? raw : "overview";
  });

  // Shared safety & loading state
  const [loading, setLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const [assignmentRiskAlert, setAssignmentRiskAlert] = useState<{
    title?: string;
    message?: string;
    support_message?: string;
  } | null>(null);

  // Overview state
  const [rangeKey, setRangeKey] = useState<ProgressRangeKey>("7d");
  const [progressSummary, setProgressSummary] = useState<ProgressSummaryResponse | null>(null);
  const [overviewTrend, setOverviewTrend] = useState<EmotionThermometerTrendResponse | null>(null);
  const [baseline, setBaseline] = useState<PersonalBaselineResponse | null>(null);
  const [effectiveness, setEffectiveness] = useState<TrainingEffectivenessResponse | null>(null);
  const [allCards, setAllCards] = useState<TrainingCardItem[]>([]);
  const [cardTitleMap, setCardTitleMap] = useState<Record<string, string>>({});

  // Weekly state
  const currentMonday = useMemo(() => getMondayIso(0), []);
  const weekOptions = useMemo(
    () => [
      { value: currentMonday, label: "本周" },
      { value: getMondayIso(-1), label: "上周" },
      { value: getMondayIso(-2), label: "前两周" },
    ],
    [currentMonday],
  );
  const [selectedWeekStart, setSelectedWeekStart] = useState<string>(currentMonday);
  const [weeklyReport, setWeeklyReport] = useState<WeeklyReportResponse | null>(null);
  const [currentWeekReport, setCurrentWeekReport] = useState<WeeklyReportResponse | null>(null);
  const [peerCounts, setPeerCounts] = useState<PeerSceneCountsResponse | null>(null);

  // Deep pattern map state (7 / 30 / 90 days with race guard)
  const [deepWindowDays, setDeepWindowDays] = useState<DeepReportWindowDays>(() =>
    parseWindowParam(params.get("window_days")),
  );
  const [deepLoading, setDeepLoading] = useState(false);
  const [deepReportEnabled, setDeepReportEnabled] = useState<boolean>(true);
  const [deepPreview, setDeepPreview] = useState<DeepReportPreview | null>(null);
  const [deepReport, setDeepReport] = useState<DeepReportSnapshot | null>(null);
  const [deepEntitlementRequired, setDeepEntitlementRequired] = useState(false);
  const [deepPaymentReady, setDeepPaymentReady] = useState<boolean | undefined>(undefined);
  const [generatingDeep, setGeneratingDeep] = useState(false);
  const [deepMessage, setDeepMessage] = useState("");

  // Capability workbench & assignment state (preserves focus_capability + 5 cadences)
  const [trainingPlan, setTrainingPlan] = useState<TrainingPlanResponse | null>(null);
  const [focusCapability, setFocusCapability] = useState<TrainingFocusCapability>("body");
  const [phase, setPhase] = useState<TrainingPlanPhase>("start");
  const [cadence, setCadence] = useState<TrainingPlanCadence>("daily");
  const [planStatus, setPlanStatus] = useState<TrainingPlanStatus>("active");
  const [startDate, setStartDate] = useState<string>(() => todayIsoDate());
  const [goalText, setGoalText] = useState<string>("");
  const [savingAssignment, setSavingAssignment] = useState(false);
  const [planMessage, setPlanMessage] = useState("");
  const [effectiveCards, setEffectiveCards] = useState<EffectiveCardItem[]>([]);
  const [notificationConfig, setNotificationConfig] = useState<NotificationConfigResponse | null>(null);
  const [selfReviewHighRisk, setSelfReviewHighRisk] = useState(false);
  const [inkScrollQuietLocked, setInkScrollQuietLocked] = useState(false);

  // Weekly companion goals (/api/goals -> /companion/diary?goal_id=)
  const [myGoals, setMyGoals] = useState<CompanionGoalRecord[]>([]);
  const [newGoalScene, setNewGoalScene] = useState<string>(DIARY_SCENE_OPTIONS[0]);
  const [newGoalText, setNewGoalText] = useState("");
  const [savingGoal, setSavingGoal] = useState(false);
  const [goalNotice, setGoalNotice] = useState("");
  const [goalReleaseSeq, setGoalReleaseSeq] = useState(0);

  const handleWorkbenchHighRisk = useCallback((msg: string) => {
    setAssignmentRiskAlert({
      title: "先优先照顾好眼下的安全",
      message: msg,
    });
  }, []);

  const {
    anchors: workbenchAnchors,
    selectedCardIds,
    workshopMastery,
    syncStatus: workbenchSyncStatus,
    upsertAnchor,
    setAnchorReviewStatus,
    removeAnchor,
    setSelectedCardIds,
    toggleSelectedCard,
  } = useCapabilityWorkbenchSync(loggedIn && activeTab === "plan", handleWorkbenchHighRisk);

  // Commerce state (only populated if preview.commerce_enabled === true!)
  const [commerceEnabled, setCommerceEnabled] = useState(false);
  const [commerceSuppressedByServer, setCommerceSuppressedByServer] = useState(false);
  const [skus, setSkus] = useState<CommerceSku[]>([]);
  const [entitlements, setEntitlements] = useState<UserEntitlement[]>([]);

  const [exportingImage, setExportingImage] = useState(false);
  const [exportNotice, setExportNotice] = useState("");
  const [pendingAnchorDraft, setPendingAnchorDraft] = useState<PendingSlotAnchorDraft | null>(null);
  const [handoffNotice, setHandoffNotice] = useState("");
  const handoffCardRef = useRef<HTMLElement | null>(null);
  const handoffInkRef = useRef<InkParticleCanvasHandle | null>(null);

  // Deduplication caches & race guards (cleared on userId change)
  const mountedRef = useRef(true);
  const inFlightRef = useRef<Set<string>>(new Set());
  const deepReqSeqRef = useRef(0);
  const summaryCacheRef = useRef<Partial<Record<ProgressRangeKey, ProgressSummaryResponse>>>({});
  const trendCacheRef = useRef<Partial<Record<"7d" | "30d", EmotionThermometerTrendResponse>>>({});
  const weeklyReportCacheRef = useRef<Record<string, WeeklyReportResponse>>({});
  const peerCountsCacheRef = useRef<Record<string, PeerSceneCountsResponse>>({});
  const deepPreviewCacheRef = useRef<Partial<Record<DeepReportWindowDays, DeepReportPreviewResult>>>({});
  const deepReportCacheRef = useRef<Partial<Record<DeepReportWindowDays, DeepReportFetchResult>>>({});
  const staticLoadedRef = useRef({
    cards: false,
    baseline: false,
    effectiveness: false,
    plan: false,
    goals: false,
    effectiveCards: false,
    notification: false,
    commerce: false,
  });

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // Reset per-account caches & state on user change / logout
  useEffect(() => {
    inFlightRef.current.clear();
    deepReqSeqRef.current += 1;
    summaryCacheRef.current = {};
    trendCacheRef.current = {};
    weeklyReportCacheRef.current = {};
    peerCountsCacheRef.current = {};
    deepPreviewCacheRef.current = {};
    deepReportCacheRef.current = {};
    staticLoadedRef.current = {
      cards: false,
      baseline: false,
      effectiveness: false,
      plan: false,
      goals: false,
      effectiveCards: false,
      notification: false,
      commerce: false,
    };

    setMyGoals([]);
    setGoalNotice("");
    setSelfReviewHighRisk(false);
    setInkScrollQuietLocked(false);
    setProgressSummary(null);
    setOverviewTrend(null);
    setBaseline(null);
    setEffectiveness(null);
    setWeeklyReport(null);
    setCurrentWeekReport(null);
    setPeerCounts(null);
    setDeepLoading(false);
    setDeepPreview(null);
    setDeepReport(null);
    setDeepEntitlementRequired(false);
    setDeepPaymentReady(undefined);
    setDeepMessage("");
    setTrainingPlan(null);
    setFocusCapability("body");
    setPhase("start");
    setCadence("daily");
    setPlanStatus("active");
    setStartDate(todayIsoDate());
    setGoalText("");
    setEffectiveCards([]);
    setNotificationConfig(null);
    setPlanMessage("");
    setAssignmentRiskAlert(null);
    setCommerceEnabled(false);
    setCommerceSuppressedByServer(false);
    setSkus([]);
    setEntitlements([]);
    setErrorMessage("");
    setExportNotice("");
    setPendingAnchorDraft(null);
    setHandoffNotice("");
  }, [userId]);

  useEffect(() => {
    const raw = params.get("tab") as GrowthTab | null;
    if (raw && ALLOWED_TABS.includes(raw)) {
      setActiveTab(raw);
    }
    const rawWindow = params.get("window_days");
    if (rawWindow) {
      setDeepWindowDays(parseWindowParam(rawWindow));
    }
    const prefillSlot = (params.get("prefill_slot") || "").trim().toLowerCase();
    if (prefillSlot && SLOT_SHORT_META[prefillSlot]) {
      const meta = SLOT_SHORT_META[prefillSlot];
      const rawScene = (params.get("prefill_scene") || "").trim().slice(0, 24);
      setPendingAnchorDraft(
        buildSlotAnchorDraft({
          slotKey: prefillSlot,
          slotLabel: meta.label,
          hours: meta.hours,
          scene: isValidSceneLabel(rawScene) ? rawScene : "",
        }),
      );
      setHandoffNotice("");
    }
  }, [params]);

  const switchTab = useCallback(
    (tab: GrowthTab) => {
      setActiveTab(tab);
      const search = new URLSearchParams(location.search);
      search.set("tab", tab);
      navigate(`${location.pathname}?${search.toString()}`, {
        replace: true,
        preserveScroll: true,
      });
    },
    [location.pathname, location.search],
  );

  const resolveCardTitle = useCallback(
    (cardId?: string | null, explicitTitle?: string | null): string => {
      const cleanExplicit = String(explicitTitle || "").trim();
      if (cleanExplicit && !isRawInternalCode(cleanExplicit)) return cleanExplicit;
      const key = String(cardId || "").trim();
      if (key && cardTitleMap[key]) return cardTitleMap[key];
      return "日常情绪练习卡";
    },
    [cardTitleMap],
  );

  // Deduplicated individual loaders
  const ensureCardsLoaded = useCallback(async () => {
    if (!loggedIn || staticLoadedRef.current.cards || inFlightRef.current.has("cards")) return;
    inFlightRef.current.add("cards");
    try {
      const res = await listTrainingCards();
      if (!mountedRef.current) return;
      staticLoadedRef.current.cards = true;
      const items = Array.isArray(res.items) ? res.items : [];
      setAllCards(items);
      const titleMap: Record<string, string> = {};
      for (const c of items) {
        const displayTitle = String(c.user_facing_title || c.title || "").trim();
        if (c.id && displayTitle && !isRawInternalCode(displayTitle)) {
          titleMap[c.id] = displayTitle;
        }
      }
      if (Object.keys(titleMap).length > 0) {
        setCardTitleMap(titleMap);
      }
    } catch {
      // Non-fatal fallback
    } finally {
      inFlightRef.current.delete("cards");
    }
  }, [loggedIn]);

  const ensureSummaryLoaded = useCallback(
    async (targetRange: ProgressRangeKey, showSpinner = false) => {
      if (!loggedIn) return;
      const cached = summaryCacheRef.current[targetRange];
      if (cached) {
        setProgressSummary(cached);
        return;
      }
      const key = `summary:${targetRange}`;
      if (inFlightRef.current.has(key)) return;
      inFlightRef.current.add(key);
      if (showSpinner) setLoading(true);
      setErrorMessage("");
      try {
        const res = await getProgressSummary(targetRange);
        if (!mountedRef.current) return;
        summaryCacheRef.current[targetRange] = res;
        if (targetRange === rangeKey || !progressSummary) {
          setProgressSummary(res);
        }
      } catch (error) {
        if (!mountedRef.current) return;
        setErrorMessage(
          error instanceof DomainApiError ? error.message : "成长复盘数据暂时无法加载，请稍后重试。",
        );
      } finally {
        inFlightRef.current.delete(key);
        if (mountedRef.current && showSpinner) setLoading(false);
      }
    },
    [loggedIn, rangeKey, progressSummary],
  );

  const ensureTrendLoaded = useCallback(
    async (targetRange: ProgressRangeKey) => {
      if (!loggedIn) return;
      const apiRange: "7d" | "30d" = targetRange === "7d" ? "7d" : "30d";
      const cached = trendCacheRef.current[apiRange];
      if (cached) {
        setOverviewTrend(cached);
        return;
      }
      const key = `trend:${apiRange}`;
      if (inFlightRef.current.has(key)) return;
      inFlightRef.current.add(key);
      try {
        const res = await getEmotionThermometerTrend(apiRange);
        if (!mountedRef.current) return;
        trendCacheRef.current[apiRange] = res;
        setOverviewTrend(res);
      } catch {
        // Trend strip gracefully falls back to record distribution bars
      } finally {
        inFlightRef.current.delete(key);
      }
    },
    [loggedIn],
  );

  const ensureBaselineAndEffectiveness = useCallback(async () => {
    if (!loggedIn) return;
    const tasks: Promise<void>[] = [];
    if (!staticLoadedRef.current.baseline && !inFlightRef.current.has("baseline")) {
      inFlightRef.current.add("baseline");
      tasks.push(
        getPersonalBaseline()
          .then((res) => {
            if (!mountedRef.current) return;
            staticLoadedRef.current.baseline = true;
            setBaseline(res);
          })
          .catch(() => {})
          .finally(() => {
            inFlightRef.current.delete("baseline");
          }),
      );
    }
    if (!staticLoadedRef.current.effectiveness && !inFlightRef.current.has("effectiveness")) {
      inFlightRef.current.add("effectiveness");
      tasks.push(
        getTrainingEffectiveness("30d")
          .then((res) => {
            if (!mountedRef.current) return;
            staticLoadedRef.current.effectiveness = true;
            setEffectiveness(res);
          })
          .catch(() => {})
          .finally(() => {
            inFlightRef.current.delete("effectiveness");
          }),
      );
    }
    if (tasks.length > 0) await Promise.all(tasks);
  }, [loggedIn]);

  const ensureWeeklyReportLoaded = useCallback(
    async (weekStart: string, updateActiveWeekly: boolean) => {
      if (!loggedIn) return;
      const cached = weeklyReportCacheRef.current[weekStart];
      if (cached) {
        if (updateActiveWeekly) setWeeklyReport(cached);
        if (weekStart === currentMonday) setCurrentWeekReport(cached);
        return;
      }
      const key = `weekly:${weekStart}`;
      if (inFlightRef.current.has(key)) return;
      inFlightRef.current.add(key);
      try {
        const rep = await getWeeklyReport(weekStart);
        if (!mountedRef.current) return;
        weeklyReportCacheRef.current[weekStart] = rep;
        if (updateActiveWeekly) setWeeklyReport(rep);
        if (weekStart === currentMonday) setCurrentWeekReport(rep);
      } catch (error) {
        if (!mountedRef.current) return;
        if (updateActiveWeekly) {
          setErrorMessage(
            error instanceof DomainApiError ? error.message : "本周复盘暂时无法加载，请稍后重试。",
          );
        }
      } finally {
        inFlightRef.current.delete(key);
      }
    },
    [loggedIn, currentMonday],
  );

  const ensurePeerCountsLoaded = useCallback(
    async (weekStart: string) => {
      if (!loggedIn) return;
      const cached = peerCountsCacheRef.current[weekStart];
      if (cached) {
        setPeerCounts(cached);
        return;
      }
      const key = `peers:${weekStart}`;
      if (inFlightRef.current.has(key)) return;
      inFlightRef.current.add(key);
      try {
        const res = await getPeerSceneCounts(weekStart);
        if (!mountedRef.current) return;
        peerCountsCacheRef.current[weekStart] = res;
        setPeerCounts(res);
      } catch {
        // Silently omit when unavailable
      } finally {
        inFlightRef.current.delete(key);
      }
    },
    [loggedIn],
  );

  const ensureCommerceLoadedIfEnabled = useCallback(
    async (preview: DeepReportPreview | null) => {
      // HARD ZERO-404 LOCK: NEVER call /api/commerce/* when commerce_enabled !== true!
      if (!loggedIn || !preview || preview.commerce_enabled !== true) return;
      if (preview.show_support_first || preview.high_risk_active || preview.commerce_suppression?.suppressed) return;
      if (staticLoadedRef.current.commerce || inFlightRef.current.has("commerce")) return;
      inFlightRef.current.add("commerce");
      try {
        const [skusRes, entRes] = await Promise.all([
          getCommerceSkus().catch(() => ({ enabled: false, items: [] })),
          getMyEntitlements().catch(() => ({ enabled: false, items: [] })),
        ]);
        if (!mountedRef.current) return;
        staticLoadedRef.current.commerce = true;
        const skusWithSuppression = skusRes as CommerceSkusResponse & {
          commerce_suppression?: SuppressionFlag;
        };
        setCommerceEnabled(Boolean(skusRes.enabled));
        if (skusWithSuppression?.commerce_suppression?.suppressed) {
          setCommerceSuppressedByServer(true);
        }
        setSkus(Array.isArray(skusRes.items) ? skusRes.items : []);
        setEntitlements(Array.isArray(entRes.items) ? entRes.items : []);
      } finally {
        inFlightRef.current.delete("commerce");
      }
    },
    [loggedIn],
  );

  const loadDeepWindowData = useCallback(
    async (targetDays: DeepReportWindowDays, options: { force?: boolean; loadLatest?: boolean } = {}) => {
      if (!loggedIn) return null;
      const { force = false, loadLatest = true } = options;
      const seq = ++deepReqSeqRef.current;

      const cachedPreview = !force ? deepPreviewCacheRef.current[targetDays] : undefined;
      const cachedReport = !force ? deepReportCacheRef.current[targetDays] : undefined;

      if (cachedPreview && (!loadLatest || cachedReport || !cachedPreview.enabled)) {
        setDeepReportEnabled(cachedPreview.enabled);
        setDeepPreview(cachedPreview.preview);
        setDeepPaymentReady(cachedPreview.preview?.payment_ready);
        setCommerceEnabled(Boolean(cachedPreview.preview?.commerce_enabled));
        if (cachedPreview.preview?.commerce_suppression?.suppressed) {
          setCommerceSuppressedByServer(true);
        }
        if (loadLatest && cachedReport) {
          setDeepReport(cachedReport.report);
          setDeepEntitlementRequired(cachedReport.entitlementRequired);
          if (cachedReport.paymentReady !== undefined) setDeepPaymentReady(cachedReport.paymentReady);
        }
        setDeepLoading(false);
        return cachedPreview;
      }

      if (loadLatest) {
        setDeepLoading(true);
        setDeepPreview(cachedPreview?.preview || null);
        setDeepReport(null);
        setDeepEntitlementRequired(false);
        setDeepPaymentReady(undefined);
      }

      try {
        const previewRes = await getDeepReportPreview(targetDays);
        if (!mountedRef.current || deepReqSeqRef.current !== seq) return null;
        deepPreviewCacheRef.current[targetDays] = previewRes;
        setDeepReportEnabled(previewRes.enabled);
        setDeepPreview(previewRes.preview);
        setDeepPaymentReady(previewRes.preview?.payment_ready);
        setCommerceEnabled(Boolean(previewRes.preview?.commerce_enabled));
        if (previewRes.preview?.commerce_suppression?.suppressed) {
          setCommerceSuppressedByServer(true);
        }

        if (loadLatest && previewRes.enabled) {
          const latestRes = await getLatestDeepReport(targetDays);
          if (!mountedRef.current || deepReqSeqRef.current !== seq) return previewRes;
          deepReportCacheRef.current[targetDays] = latestRes;
          setDeepReport(latestRes.report);
          setDeepEntitlementRequired(latestRes.entitlementRequired);
          if (latestRes.paymentReady !== undefined) {
            setDeepPaymentReady(latestRes.paymentReady);
          }
        }
        return previewRes;
      } catch (error) {
        if (!mountedRef.current || deepReqSeqRef.current !== seq) return null;
        if (loadLatest) {
          setErrorMessage(
            error instanceof DomainApiError ? error.message : `近 ${targetDays} 天模式图谱暂时无法加载，请稍后重试。`,
          );
        }
        return null;
      } finally {
        if (mountedRef.current && deepReqSeqRef.current === seq) {
          setDeepLoading(false);
        }
      }
    },
    [loggedIn],
  );

  const ensurePlanLoaded = useCallback(async () => {
    if (!loggedIn || staticLoadedRef.current.plan || inFlightRef.current.has("plan")) return;
    inFlightRef.current.add("plan");
    try {
      const planRes = await getTrainingPlan();
      if (!mountedRef.current) return;
      staticLoadedRef.current.plan = true;
      setTrainingPlan(planRes);
      if (planRes.assignment) {
        setPhase(planRes.assignment.phase);
        setCadence(planRes.assignment.cadence);
        setPlanStatus(planRes.assignment.status);
        setStartDate(planRes.assignment.start_date || todayIsoDate());
        setGoalText(planRes.assignment.goal_text || "");
        if (planRes.assignment.focus_capability) {
          setFocusCapability(normalizeFocusCapability(planRes.assignment.focus_capability));
        }
      }
    } catch {
      // Non-fatal
    } finally {
      inFlightRef.current.delete("plan");
    }
  }, [loggedIn]);

  const ensureGoalsLoaded = useCallback(async () => {
    if (!loggedIn || staticLoadedRef.current.goals || inFlightRef.current.has("goals")) return;
    inFlightRef.current.add("goals");
    try {
      const res = await listMyGoals({ limit: 8 });
      if (!mountedRef.current) return;
      staticLoadedRef.current.goals = true;
      setMyGoals(res.items || []);
    } catch {
      // Non-fatal
    } finally {
      inFlightRef.current.delete("goals");
    }
  }, [loggedIn]);

  const ensureEffectiveCardsLoaded = useCallback(async () => {
    if (!loggedIn || staticLoadedRef.current.effectiveCards || inFlightRef.current.has("effectiveCards")) return;
    inFlightRef.current.add("effectiveCards");
    try {
      const res = await listCheckins({ limit: 50 });
      if (!mountedRef.current) return;
      staticLoadedRef.current.effectiveCards = true;
      setEffectiveCards(Array.isArray(res.effective_cards) ? res.effective_cards : []);
    } catch {
      // Non-fatal fallback
    } finally {
      inFlightRef.current.delete("effectiveCards");
    }
  }, [loggedIn]);

  const ensureNotificationConfigLoaded = useCallback(async () => {
    if (!loggedIn || staticLoadedRef.current.notification || inFlightRef.current.has("notification")) return;
    inFlightRef.current.add("notification");
    try {
      const res = await getNotificationConfig();
      if (!mountedRef.current) return;
      staticLoadedRef.current.notification = true;
      setNotificationConfig(res);
    } finally {
      inFlightRef.current.delete("notification");
    }
  }, [loggedIn]);

  // Tab-scoped lazy effect — fetches ONLY what the active tab needs, zero duplicate fetches!
  useEffect(() => {
    if (!loggedIn) return;
    if (activeTab === "overview") {
      void ensureSummaryLoaded(rangeKey, !summaryCacheRef.current[rangeKey]);
      void ensureTrendLoaded(rangeKey);
      void ensureBaselineAndEffectiveness();
      void ensureCardsLoaded();
      void ensureWeeklyReportLoaded(currentMonday, false);
    } else if (activeTab === "weekly") {
      void ensureWeeklyReportLoaded(selectedWeekStart, true);
      void ensurePeerCountsLoaded(selectedWeekStart);
      void ensureTrendLoaded("7d");
      void ensureCardsLoaded();
    } else if (activeTab === "deep") {
      void ensureCardsLoaded();
      void loadDeepWindowData(deepWindowDays, { loadLatest: true });
    } else if (activeTab === "plan") {
      void ensurePlanLoaded();
      void ensureGoalsLoaded();
      void ensureCardsLoaded();
      void ensureEffectiveCardsLoaded();
      void ensureNotificationConfigLoaded();
      void ensureSummaryLoaded("7d", false);
      void ensureWeeklyReportLoaded(currentMonday, false);
      void loadDeepWindowData(30, { loadLatest: false }).then((previewRes) => {
        if (previewRes?.preview?.commerce_enabled === true) {
          void ensureCommerceLoadedIfEnabled(previewRes.preview);
        }
      });
    }
  }, [
    loggedIn,
    activeTab,
    rangeKey,
    selectedWeekStart,
    currentMonday,
    deepWindowDays,
    ensureSummaryLoaded,
    ensureTrendLoaded,
    ensureBaselineAndEffectiveness,
    ensureCardsLoaded,
    ensureWeeklyReportLoaded,
    ensurePeerCountsLoaded,
    loadDeepWindowData,
    ensurePlanLoaded,
    ensureGoalsLoaded,
    ensureEffectiveCardsLoaded,
    ensureNotificationConfigLoaded,
    ensureCommerceLoadedIfEnabled,
  ]);

  const handleRetryActiveTab = useCallback(() => {
    setErrorMessage("");
    if (activeTab === "overview") {
      delete summaryCacheRef.current[rangeKey];
      void ensureSummaryLoaded(rangeKey, true);
    } else if (activeTab === "weekly") {
      delete weeklyReportCacheRef.current[selectedWeekStart];
      void ensureWeeklyReportLoaded(selectedWeekStart, true);
    } else if (activeTab === "deep") {
      delete deepPreviewCacheRef.current[deepWindowDays];
      delete deepReportCacheRef.current[deepWindowDays];
      void loadDeepWindowData(deepWindowDays, { force: true, loadLatest: true });
    } else if (activeTab === "plan") {
      staticLoadedRef.current.plan = false;
      void ensurePlanLoaded();
    }
  }, [
    activeTab,
    rangeKey,
    selectedWeekStart,
    deepWindowDays,
    ensureSummaryLoaded,
    ensureWeeklyReportLoaded,
    loadDeepWindowData,
    ensurePlanLoaded,
  ]);

  // Compliance Iron Rule: global support-first / commerce suppression state
  const highRiskSupportFirst = useMemo(() => {
    if (selfReviewHighRisk) return true;
    if (inkScrollQuietLocked) return true;
    if (commerceSuppressedByServer) return true;
    if (deepPreview?.show_support_first || deepPreview?.high_risk_active) return true;
    if (deepReport?.safety?.show_support_first || deepReport?.high_risk_active || deepReport?.show_support_first) {
      return true;
    }
    if (trainingPlan?.high_risk_active) return true;
    if (weeklyReport?.next_week_support || currentWeekReport?.next_week_support) return true;
    if ((weeklyReport?.profile_trend?.high_risk_count || 0) > 0) return true;
    if ((currentWeekReport?.profile_trend?.high_risk_count || 0) > 0) return true;
    if (assignmentRiskAlert) return true;
    return false;
  }, [
    selfReviewHighRisk,
    inkScrollQuietLocked,
    commerceSuppressedByServer,
    deepPreview,
    deepReport,
    trainingPlan,
    weeklyReport,
    currentWeekReport,
    assignmentRiskAlert,
  ]);
  const { isQuietLocked: isGrowthMotionLocked } = useQuietSafetyMotion(highRiskSupportFirst);

  const latestRecentTension = useMemo<number | null>(() => {
    const items = overviewTrend?.items;
    if (!Array.isArray(items) || items.length === 0) return null;
    const cutoff = Date.now() - 24 * 60 * 60 * 1000;
    let latestTs = -Infinity;
    let latestVal: number | null = null;
    for (const item of items) {
      const ts = Date.parse(String(item.created_at || ""));
      const lv = Number(item.intensity_level);
      if (Number.isFinite(ts) && ts >= cutoff && Number.isFinite(lv) && ts >= latestTs) {
        latestTs = ts;
        latestVal = lv;
      }
    }
    return latestVal;
  }, [overviewTrend]);

  const hasPricedOnSaleSku = useMemo(
    () =>
      commerceEnabled &&
      skus.some(
        (sku) => sku.on_sale === true && typeof sku.price_fen === "number" && sku.price_fen > 0,
      ),
    [commerceEnabled, skus],
  );

  // Cleaned display datasets (belt-and-suspenders scene sanitization)
  const validOverviewScenes = useMemo(
    () => filterValidSceneCounts(progressSummary?.diaries?.frequent_scenes),
    [progressSummary],
  );

  const validWeeklyScenes = useMemo(
    () => filterValidSceneCounts(weeklyReport?.frequent_scenes),
    [weeklyReport],
  );

  const overviewMoments = useMemo(
    () => (currentWeekReport?.top_intensity_moments || []).slice(0, 4),
    [currentWeekReport],
  );

  const deepDeepenedThreshold = deepPreview?.deepened_threshold ?? 7;

  const thisWeekStats = useMemo(() => {
    const weekCheckins =
      currentWeekReport?.training_effectiveness_summary?.checkins?.completed_count ??
      summaryCacheRef.current["7d"]?.checkins?.completed_count ??
      progressSummary?.checkins?.completed_count ??
      0;
    const weekDiaries =
      summaryCacheRef.current["7d"]?.diaries?.count ?? progressSummary?.diaries?.count ?? 0;
    const weekThermos =
      currentWeekReport?.thermometer_summary?.count ??
      summaryCacheRef.current["7d"]?.thermometer?.count ??
      progressSummary?.thermometer?.count ??
      0;
    return { weekCheckins, weekDiaries, weekThermos };
  }, [currentWeekReport, progressSummary]);

  const handleChangeDeepWindow = useCallback((nextDays: DeepReportWindowDays) => {
    if (nextDays === deepWindowDays) return;
    setDeepMessage("");
    setErrorMessage("");
    setDeepWindowDays(nextDays);
  }, [deepWindowDays]);

  const handleGenerateDeepReport = async () => {
    if (!loggedIn || generatingDeep || highRiskSupportFirst) return;
    const targetDays = deepWindowDays;
    const seq = ++deepReqSeqRef.current;
    setGeneratingDeep(true);
    setDeepMessage("");
    try {
      const res = await generateDeepReport(targetDays);
      if (!mountedRef.current || deepReqSeqRef.current !== seq) return;
      deepReportCacheRef.current[targetDays] = res;
      setDeepReportEnabled(res.enabled);
      setDeepEntitlementRequired(res.entitlementRequired);
      if (res.paymentReady !== undefined) setDeepPaymentReady(res.paymentReady);
      if (res.report) {
        setDeepReport(res.report);
        setDeepMessage(`已整理今日近 ${targetDays} 天模式图谱快照（同一天重复查看直接复用当天快照）。`);
      } else if (res.message) {
        setDeepMessage(res.message);
      }
    } catch (error) {
      if (!mountedRef.current || deepReqSeqRef.current !== seq) return;
      setDeepMessage(
        error instanceof DomainApiError ? error.message : `生成近 ${targetDays} 天模式图谱失败，请稍后重试。`,
      );
    } finally {
      if (mountedRef.current && deepReqSeqRef.current === seq) {
        setGeneratingDeep(false);
      }
    }
  };

  const handleImportSeedCardsToPlan = () => {
    if (highRiskSupportFirst) return;
    const seedIds = deepReport?.plan_seed?.card_ids || [];
    if (!seedIds.length) return;
    const mergedCardIds = Array.from(new Set([...seedIds, ...selectedCardIds])).slice(0, 3);
    setSelectedCardIds(mergedCardIds);
    const seedTitles = seedIds.map((id) => resolveCardTitle(id));
    const seedHint = `优先复练模式图谱合拍卡片：${seedTitles.join("、")}`;
    setGoalText((prev) => {
      if (prev.includes(seedTitles[0])) return prev;
      const merged = prev.trim() ? `${prev.trim()}；${seedHint}` : seedHint;
      return merged.slice(0, 200);
    });
    setPlanMessage(`已将推荐微卡（${seedTitles.join("、")}）加入手边顺手卡槽，保存能力与节奏即可同步。`);
    switchTab("plan");
  };

  const handleCreateAnchorFromSlot = useCallback(
    (payload: DrainSlotAnchorHandoff) => {
      if (highRiskSupportFirst) return;
      const draft = buildSlotAnchorDraft(payload);
      setPendingAnchorDraft(draft);
      setHandoffNotice("");
      switchTab("plan");
      if (typeof window !== "undefined") {
        window.requestAnimationFrame(() => {
          const prefersReduced =
            typeof window.matchMedia === "function" &&
            window.matchMedia("(prefers-reduced-motion: reduce)").matches;
          handoffCardRef.current?.scrollIntoView({
            behavior: prefersReduced ? "auto" : "smooth",
            block: "nearest",
          });
        });
      }
    },
    [highRiskSupportFirst, switchTab],
  );

  const handleSubmitPendingAnchor = (event: React.FormEvent) => {
    event.preventDefault();
    if (!pendingAnchorDraft || highRiskSupportFirst) return;
    const res = upsertAnchor({
      trigger: pendingAnchorDraft.trigger,
      action: pendingAnchorDraft.action,
      plan_b: pendingAnchorDraft.planB,
      cadence,
    });
    if (!res.ok) {
      setHandoffNotice(res.message || "请先填好情境与稳住动作。");
      return;
    }
    setPendingAnchorDraft((prev) => (prev ? { ...prev, saved: true } : null));
    setHandoffNotice(res.message || `已将「${pendingAnchorDraft.slotLabel}」如果-就锚点存入情境工具箱。`);
    setPlanMessage(`已为「${pendingAnchorDraft.slotLabel}」添上一条如果-就锚点，可在下方情境工具箱随时回访。`);
    if (!isGrowthMotionLocked) {
      handoffInkRef.current?.trigger({ kind: "celadon-spark", origin: { x: 0.72, y: 0.45 } });
    }
  };

  const workbenchOverviewScenes = useMemo<[string, number][]>(() => {
    if (!pendingAnchorDraft?.scene) return validOverviewScenes;
    if (validOverviewScenes.some(([sc]) => sc === pendingAnchorDraft.scene)) return validOverviewScenes;
    return [[pendingAnchorDraft.scene, 1], ...validOverviewScenes];
  }, [pendingAnchorDraft?.scene, validOverviewScenes]);

  const handleCreateGoal = async (event: React.FormEvent) => {
    event.preventDefault();
    const cleanGoal = newGoalText.trim();
    if (!cleanGoal) {
      setGoalNotice("先写一句这周想轻试的小目标，越短越好坚持。");
      return;
    }
    if (!loggedIn || savingGoal) return;
    setSavingGoal(true);
    setGoalNotice("");
    try {
      const created = await createMyGoal({
        scene: newGoalScene || "亲子沟通",
        smart_goal: cleanGoal,
        start_date: todayIsoDate(),
      });
      if (!mountedRef.current) return;
      setMyGoals((prev) => [created, ...prev.filter((g) => g.id !== created.id)]);
      setNewGoalText("");
      if (created.risk_level === "high") {
        setAssignmentRiskAlert({
          title: "先优先照顾好眼下的安全",
          message:
            created.safe_response ||
            "目标文本中出现了需要优先关注的安全线索，请先联系身边可信赖的人或官方援助热线。",
        });
      } else {
        setGoalNotice("已保存这条近期小目标，可直接带着它去记一件事。");
        setGoalReleaseSeq((s) => s + 1);
      }
    } catch (err) {
      if (!mountedRef.current) return;
      setGoalNotice(err instanceof Error ? err.message : "保存小目标失败，请稍后再试。");
    } finally {
      if (mountedRef.current) setSavingGoal(false);
    }
  };

  const handleSaveAssignment = async (event?: React.FormEvent) => {
    if (event) event.preventDefault();
    if (!loggedIn || savingAssignment) return;
    setSavingAssignment(true);
    setPlanMessage("");
    setAssignmentRiskAlert(null);
    // 关键保护：始终透传已有 focus_capability，绝不清空小程序写入的能力重心
    const preservedFocus =
      focusCapability || normalizeFocusCapability(trainingPlan?.assignment?.focus_capability);
    try {
      const saved = await saveTrainingPlanAssignment({
        phase,
        cadence,
        focus_capability: preservedFocus,
        status: planStatus,
        start_date: startDate,
        goal_text: goalText.trim(),
      });
      if (!mountedRef.current) return;
      if (saved.risk_level === "high") {
        setAssignmentRiskAlert(
          saved.safe_response || {
            title: "先优先照顾好眼下的安全",
            message: "目标文本中出现了需要优先关注的风险信号，建议先联系身边可信赖的人或官方援助热线。",
          },
        );
      } else {
        setPlanMessage(`能力重心与练习节奏已保存：${saved.due_reason || "按自己的步调慢慢练就好。"}`);
      }
      const updatedPlan = await getTrainingPlan().catch(() => null);
      if (mountedRef.current && updatedPlan) setTrainingPlan(updatedPlan);
    } catch (error) {
      if (!mountedRef.current) return;
      setPlanMessage(
        error instanceof DomainApiError ? error.message : "保存练习节奏失败，请检查日期格式后重试。",
      );
    } finally {
      if (mountedRef.current) setSavingAssignment(false);
    }
  };

  const handleExportReportLongImage = () => {
    if (exportingImage || highRiskSupportFirst) return;
    setExportingImage(true);
    setExportNotice("");
    try {
      const lines: string[] = [];
      let title = "心安处 个人复盘摘要";
      let subtitle = `导出日期：${todayIsoDate()}`;
      let filename = `心安处复盘摘要-${todayIsoDate()}.png`;

      if (activeTab === "deep" && deepReport) {
        const winDays = deepReport.window_days || deepWindowDays;
        title = `近 ${winDays} 天个人养育压力模式图谱`;
        subtitle = `统计周期：${deepReport.window.start} 至 ${deepReport.window.end}（共 ${deepReport.eligibility.records} 条记录）`;
        filename = `心安处${winDays}天模式图谱-${todayIsoDate()}.png`;
        for (const slot of (deepReport.hourly_drain_profile?.slots || []).filter((s) => s.count > 0).slice(0, 5)) {
          const medTxt = slot.median_intensity === 0 ? "0 分平静" : slot.median_intensity !== null ? `中位 ${slot.median_intensity} 分` : "已记录";
          lines.push(`时段分布：${slot.label}（${slot.hours}，${slot.count} 次，${medTxt}）`);
        }
        if (deepReport.pattern_map?.five_factor_available !== false) {
          for (const fac of (deepReport.pattern_map?.five_factor_profile || []).slice(0, 5)) {
            lines.push(`压力维度：${fac.label} ${Math.round((fac.relative_share || 0) * 100)}%`);
          }
        }
        const topCards =
          deepReport.workshop_reflection_summary?.top_effective_cards ||
          deepReport.pattern_map?.protective_strengths?.top_cooling_cards ||
          [];
        for (const card of topCards.slice(0, 3)) {
          lines.push(`实测管用卡：${resolveCardTitle(card.card_id, card.title)}（${formatDropStatement(card.median_drop, card.practice_count)}）`);
        }
        if (deepReport.sections.scene_time?.cells?.length && lines.length < 4) {
          for (const cell of deepReport.sections.scene_time.cells.slice(0, 4)) {
            lines.push(`高频时段：${cleanSceneLabel(cell.scene)}（${SLOT_LABELS[cell.slot] || cell.slot}，${cell.count} 次，中位 ${cell.median_intensity} 分）`);
          }
        }
      } else if (activeTab === "weekly" && weeklyReport) {
        title = "心安处 周度复盘摘要";
        subtitle = `复盘周期：${weeklyReport.week_start} 至 ${weeklyReport.week_end}`;
        filename = `心安处周度复盘-${weeklyReport.week_start}.png`;
        if (validWeeklyScenes.length) {
          lines.push(`高频场景：${validWeeklyScenes.map(([s, n]) => `${s}(${n}次)`).join("、")}`);
        }
        if (weeklyReport.frequent_emotions.length) {
          lines.push(`高频感受词：${weeklyReport.frequent_emotions.map(([e, n]) => `${e}(${n}次)`).join("、")}`);
        }
        lines.push(`温度趋势：${weeklyReport.thermometer_summary.trend_text}`);
        lines.push(`下周微行动：${weeklyReport.next_week_suggestion}`);
      } else if (progressSummary) {
        title = `心安处 近 ${rangeKey.replace("d", "")} 天变化概览`;
        subtitle = `统计窗口：${progressSummary.start_date} 至 ${progressSummary.end_date}`;
        lines.push(buildSupportiveHeadline(progressSummary, validOverviewScenes));
        lines.push(`记录统计：日记 ${progressSummary.diaries.count} 次，温度计 ${progressSummary.thermometer.count} 次，练习打卡 ${progressSummary.checkins.completed_count} 次`);
        if (baseline && baseline.available) {
          lines.push(`28 天个人基线：中位数 ${baseline.median} 分，常见区间 ${baseline.q1}–${baseline.q3} 分`);
        }
        lines.push(`建议下一步：${buildSupportiveNextAction(progressSummary, validOverviewScenes)}`);
      }

      const ok = exportGrowthSummaryPng({
        title,
        subtitle,
        lines: lines.length ? lines : ["继续记录日常情绪温度与轻练习后，这里会生成你的个人规律摘要。"],
        filename,
      });
      setExportNotice(ok ? "已生成个人复盘长图 PNG，请查看浏览器下载。" : "当前浏览器暂不支持导出图片。");
    } catch {
      setExportNotice("长图导出未能完成，请稍后重试。");
    } finally {
      if (mountedRef.current) setExportingImage(false);
    }
  };

  const nextQuery = `?next=${encodeURIComponent(`${location.pathname}${location.search}`)}`;

  const ribbonChart = useMemo(() => {
    const series = overviewTrend?.daily_series || [];
    const daysNum = Number(rangeKey.replace("d", "")) || 7;
    if (series.length === 0) return null;
    return buildMiniTrendRibbon(series, daysNum);
  }, [overviewTrend, rangeKey]);

  const weeklyRibbonChart = useMemo(() => {
    const series = trendCacheRef.current["7d"]?.daily_series || overviewTrend?.daily_series || [];
    if (series.length === 0) return null;
    return buildMiniTrendRibbon(series, 7);
  }, [overviewTrend]);

  const activityBars = useMemo(() => {
    if (!progressSummary) return [];
    const rows = [
      { key: "diaries", label: "情绪日记", count: progressSummary.diaries.count },
      { key: "thermo", label: "情绪温度计", count: progressSummary.thermometer.count },
      { key: "checkins", label: "练习打卡", count: progressSummary.checkins.completed_count },
      { key: "assess", label: "支持性测评", count: progressSummary.assessment.count },
    ];
    const maxCount = Math.max(1, ...rows.map((r) => r.count));
    return rows.map((r) => ({
      ...r,
      pct: Math.round((r.count / maxCount) * 100),
    }));
  }, [progressSummary]);

  const scrollInitialWindow = useMemo<7 | 30 | 90>(() => {
    const raw = params.get("window_days");
    return raw ? parseWindowParam(raw) : 7;
  }, [params]);

  if (!loggedIn) {
    return (
      <CompanionShell title="变化与复盘">
        <div className="cp-grw">
          {activeTab === "scroll" ? (
            <InkScrollPanel loggedIn={false} quietSafetyMode={false} nextQuery={nextQuery} />
          ) : (
            <div className="cp-grw-hero">
              <h2 className="cp-grw-hero-title">把日常温度、模式图谱与个人能力工具台收在同一处</h2>
              <p className="cp-grw-hero-lead">
                登录后可纵向查看 28 天个人情绪基线、7 / 30 / 90 天可视化模式图谱、宣纸手账长卷与个人能力情境工具台。
              </p>
              <div className="cp-row">
                <AppLink className="cp-btn cp-btn-primary" to={`/login${nextQuery}`}>
                  登录后查看我的复盘
                </AppLink>
                <AppLink className="cp-btn cp-btn-secondary" to="/h5/checkout">
                  查看模式图谱样张
                </AppLink>
                <AppLink className="cp-btn cp-btn-outline" to="/companion/library">
                  浏览内容库
                </AppLink>
              </div>
            </div>
          )}
        </div>
      </CompanionShell>
    );
  }

  return (
    <CompanionShell
      title="变化与复盘"
      subtitle="把日常情绪丝带、7 / 30 / 90 天模式图谱、能力工具台与自助回看信收在一处"
      disableEffects={highRiskSupportFirst}
    >
      <div className="cp-grw">
        {/* High-Risk Support-First Pinned Banner */}
        {highRiskSupportFirst ? (
          <section className="cp-banner-safety" role="alert">
            <h3>先照顾好眼下的安全与休息</h3>
            <p>
              {deepReport?.sections?.support?.message ||
                assignmentRiskAlert?.message ||
                "近期记录里出现了需要优先照顾自己的信号。请先联系身边可信赖的人、当地紧急服务或线下专业机构；模式图谱和练习计划都可以放一放，随时等你状态稳一点再回看。"}
            </p>
            <div className="cp-row">
              <AppLink className="cp-btn cp-btn-danger" to="/emergency">
                打开紧急求助（12356 / 120 / 110 / 全国妇联妇女维权公益服务热线 12338）
              </AppLink>
              <button
                type="button"
                className="cp-btn cp-btn-outline"
                onClick={() => triggerQuickCardModal({ group: "heat" })}
              >
                先做 3 秒急救降温
              </button>
            </div>
          </section>
        ) : null}

        {/* Segmented Control Bar */}
        <header className="cp-grw-bar">
          <nav className="cp-grw-segmented cp-thermo-range-seg" aria-label="成长复盘模块切换">
            {GROWTH_TAB_ITEMS.map((tab) => {
              const active = activeTab === tab.key;
              return (
                <button
                  key={tab.key}
                  type="button"
                  className={`cp-grw-seg-btn cp-thermo-range-btn${active ? " is-active" : ""}`}
                  aria-pressed={active}
                  onClick={() => switchTab(tab.key)}
                >
                  {active ? (
                    highRiskSupportFirst ? (
                      <span className="cp-thermo-range-pill" aria-hidden="true" />
                    ) : (
                      <motion.span
                        layoutId="grw-main-tab-pill"
                        className="cp-thermo-range-pill"
                        transition={{ type: "spring", stiffness: 360, damping: 30 }}
                        aria-hidden="true"
                      />
                    )
                  ) : null}
                  <span className="cp-thermo-range-label">{tab.label}</span>
                </button>
              );
            })}
          </nav>
          {activeTab !== "review" && activeTab !== "scroll" && !highRiskSupportFirst ? (
            <button
              type="button"
              className="cp-btn cp-btn-ghost cp-btn-sm cp-grw-export-btn"
              disabled={exportingImage}
              onClick={handleExportReportLongImage}
            >
              {exportingImage ? "正在生成长图…" : "导出本页复盘长图"}
            </button>
          ) : null}
        </header>

        {exportNotice ? (
          <p className="cp-help cp-copy-success" role="status">
            {exportNotice}
          </p>
        ) : null}

        {errorMessage ? (
          <div className="cp-banner cp-banner-warn" role="alert">
            <strong>读取提示</strong>
            <p className="cp-copy-flush">{errorMessage}</p>
            <div>
              <button
                type="button"
                className="cp-btn cp-btn-secondary cp-btn-sm"
                onClick={handleRetryActiveTab}
              >
                重试加载
              </button>
            </div>
          </div>
        ) : null}

        {loading && !progressSummary && activeTab === "overview" ? (
          <div className="cp-grw-panel" aria-live="polite">
            <p className="cp-copy-flush">正在汇总你的情绪温度计、打卡与复盘线索…</p>
          </div>
        ) : null}

        {/* TAB 1: Desktop Editorial Longitudinal Overview */}
        {activeTab === "overview" && progressSummary ? (
          <section className="cp-grw-section-stack" aria-label="看见变化与个人基线">
            {/* Editorial Headline Synthesis Strip */}
            <div className="cp-grw-headline-band">
              <div className="cp-grw-headline-copy">
                <div className="cp-grw-meta-line">
                  <span className="cp-grw-status-kicker">
                    {STABILITY_LABELS[progressSummary.stability_status] || "记录积累中"}
                  </span>
                  <span className="cp-help cp-tabular-nums">
                    {progressSummary.start_date} 至 {progressSummary.end_date}
                  </span>
                </div>
                <div className="cp-thermo-title-wrap">
                  <h2 className="cp-grw-synthesis">
                    {buildSupportiveHeadline(progressSummary, validOverviewScenes)}
                  </h2>
                  {!highRiskSupportFirst ? <InkBrushUnderline tone="celadon" className="cp-thermo-underline" /> : null}
                </div>
                <p className="cp-grw-next-line">
                  {buildSupportiveNextAction(progressSummary, validOverviewScenes)}
                </p>
              </div>
              <div className="cp-grw-range-seg cp-thermo-range-seg" role="group" aria-label="切换统计窗口">
                {(["7d", "14d", "30d"] as ProgressRangeKey[]).map((rk) => {
                  const active = rangeKey === rk;
                  return (
                    <button
                      key={rk}
                      type="button"
                      className={`cp-grw-range-btn cp-thermo-range-btn${active ? " is-active" : ""}`}
                      aria-pressed={active}
                      onClick={() => setRangeKey(rk)}
                    >
                      {active ? (
                        highRiskSupportFirst ? (
                          <span className="cp-thermo-range-pill" aria-hidden="true" />
                        ) : (
                          <motion.span
                            layoutId="grw-range-pill"
                            className="cp-thermo-range-pill"
                            transition={{ type: "spring", stiffness: 360, damping: 30 }}
                            aria-hidden="true"
                          />
                        )
                      ) : null}
                      <span className="cp-thermo-range-label">近 {rk.replace("d", "")} 天</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Borderless 4-Column Typographic Metric Strip */}
            <div className="cp-grw-grid-4">
              <div className="cp-grw-kpi">
                <span className="cp-grw-kpi__label">情绪日记</span>
                <span className="cp-grw-kpi__num">
                  <SpringNumberTicker value={progressSummary.diaries.count} suffix=" 次" />
                </span>
                <span className="cp-help">
                  {validOverviewScenes.length > 0
                    ? validOverviewScenes.map(([s, c]) => `${s} ${c} 次`).join("，")
                    : "随手记下真实片段"}
                </span>
              </div>
              <div className="cp-grw-kpi">
                <span className="cp-grw-kpi__label">情绪温度计</span>
                <span className="cp-grw-kpi__num">
                  {progressSummary.thermometer.avg !== null ? `${progressSummary.thermometer.avg} 分` : "—"}
                </span>
                <span className="cp-help cp-tabular-nums">
                  {progressSummary.thermometer.count > 0
                    ? `共 ${progressSummary.thermometer.count} 次${
                        progressSummary.thermometer.min !== null && progressSummary.thermometer.max !== null
                          ? `（${progressSummary.thermometer.min}–${progressSummary.thermometer.max} 分）`
                          : ""
                      }`
                    : "10 秒标出此刻强度"}
                </span>
              </div>
              <div className="cp-grw-kpi">
                <span className="cp-grw-kpi__label">完成训练打卡</span>
                <span className="cp-grw-kpi__num">
                  <SpringNumberTicker value={progressSummary.checkins.completed_count} suffix=" 次" />
                </span>
                <span className="cp-help cp-tabular-nums">
                  {progressSummary.checkins.average_emotion_delta !== null
                    ? `练完平均变化 ${
                        progressSummary.checkins.average_emotion_delta > 0
                          ? `+${progressSummary.checkins.average_emotion_delta}`
                          : progressSummary.checkins.average_emotion_delta
                      } 分`
                    : progressSummary.checkins.effectiveness_text}
                </span>
              </div>
              <div className="cp-grw-kpi">
                <span className="cp-grw-kpi__label">支持性测评</span>
                <span className="cp-grw-kpi__num">
                  <SpringNumberTicker value={progressSummary.assessment.count} suffix=" 次" />
                </span>
                <span className="cp-help">
                  {progressSummary.assessment.latest
                    ? `最近：${progressSummary.assessment.latest.title}`
                    : "有需要时再测即可"}
                </span>
              </div>
            </div>

            {/* Balanced Two-Column Longitudinal Reflection Canvas */}
            <div className="cp-grw-desktop-grid">
              {/* Left Column: Lightweight Trend Ribbon + 28-Day Baseline */}
              <div className="cp-grw-col">
                <section className="cp-grw-panel">
                  <div className="cp-row-between">
                    <h3>近 {rangeKey.replace("d", "")} 天温度与记录节律</h3>
                    <AppLink className="cp-text-link" to="/companion/thermometer">
                      去记一次温度 →
                    </AppLink>
                  </div>
                  {ribbonChart ? (
                    <div className="cp-grw-viz-card">
                      <svg
                        className="cp-grw-ribbon-svg"
                        viewBox={`0 0 ${ribbonChart.width} ${ribbonChart.height}`}
                        role="img"
                        aria-label={`近 ${rangeKey.replace("d", "")} 天情绪温度丝带图`}
                      >
                        <defs>
                          <linearGradient id="cpGrwRibbonWash" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="0%" stopColor="var(--cp-primary)" stopOpacity="0.22" />
                            <stop offset="100%" stopColor="var(--cp-primary)" stopOpacity="0.02" />
                          </linearGradient>
                        </defs>
                        {[10, 5, 0].map((tick) => {
                          const y = ribbonChart.padTop + ((10 - tick) / 10) * ribbonChart.usableH;
                          return (
                            <g key={tick}>
                              <line
                                x1={ribbonChart.padLeft}
                                y1={y}
                                x2={ribbonChart.width - ribbonChart.padRight}
                                y2={y}
                                stroke="var(--cp-line)"
                                strokeDasharray={tick === 0 ? undefined : "3 3"}
                              />
                              <text x="8" y={y + 4} fontSize="10.5" fill="var(--cp-muted)">
                                {tick}
                              </text>
                            </g>
                          );
                        })}
                        {ribbonChart.areaPath ? (
                          <path d={ribbonChart.areaPath} fill="url(#cpGrwRibbonWash)" />
                        ) : null}
                        {ribbonChart.points.map((pt) =>
                          pt.item.max > pt.item.min ? (
                            <line
                              key={`bar-${pt.item.date}`}
                              x1={pt.x}
                              y1={pt.yMax}
                              x2={pt.x}
                              y2={pt.yMin}
                              stroke="var(--cp-teal-wash)"
                              strokeWidth="7"
                              strokeLinecap="round"
                            />
                          ) : null,
                        )}
                        {ribbonChart.points.length > 1 ? (
                          <path
                            d={ribbonChart.linePath}
                            fill="none"
                            stroke="var(--cp-primary)"
                            strokeWidth="2.4"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                          />
                        ) : null}
                        {ribbonChart.points.map((pt, idx) => {
                          const step = Math.max(1, Math.ceil(ribbonChart.points.length / 6));
                          const showLabel = idx === 0 || idx === ribbonChart.points.length - 1 || idx % step === 0;
                          return (
                            <g key={pt.item.date}>
                              {ribbonChart.points.length === 1 ? (
                                <circle
                                  cx={pt.x}
                                  cy={pt.yAvg}
                                  r="11"
                                  fill="var(--cp-primary)"
                                  fillOpacity="0.14"
                                />
                              ) : null}
                              <circle
                                cx={pt.x}
                                cy={pt.yAvg}
                                r="4.5"
                                fill="var(--cp-surface)"
                                stroke="var(--cp-primary)"
                                strokeWidth="2.2"
                              />
                              {showLabel ? (
                                <text
                                  x={pt.x}
                                  y={ribbonChart.height - 6}
                                  textAnchor="middle"
                                  fontSize="10.5"
                                  fill="var(--cp-muted)"
                                >
                                  {pt.label}
                                </text>
                              ) : null}
                            </g>
                          );
                        })}
                      </svg>
                      <div className="cp-row-between cp-help cp-tabular-nums">
                        <span>覆盖 {ribbonChart.points.length} 个记录日</span>
                        <span>
                          均值 {overviewTrend?.summary?.avg ?? "—"} 分（区间 {overviewTrend?.summary?.min ?? "—"}–
                          {overviewTrend?.summary?.max ?? "—"} 分）
                        </span>
                      </div>
                    </div>
                  ) : (
                    <div className="cp-grw-viz-card cp-stack-sm">
                      <p className="cp-help">
                        近 {rangeKey.replace("d", "")} 天记录分布（记下温度计后，这里会同步绘出每日起伏曲线）
                      </p>
                      <div className="cp-grw-activity-list">
                        {activityBars.map((bar) => (
                          <div key={bar.key} className="cp-grw-activity-row">
                            <span className="cp-grw-activity-label">{bar.label}</span>
                            <div className="cp-grw-activity-track" aria-hidden="true">
                              <div
                                className="cp-grw-activity-fill"
                                style={{ width: `${bar.count > 0 ? Math.max(10, bar.pct) : 0}%` }}
                              />
                            </div>
                            <span className="cp-grw-activity-val cp-tabular-nums">{bar.count} 次</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </section>

                <section className="cp-grw-panel">
                  <div className="cp-row-between">
                    <h3>28 天个人情绪基线</h3>
                    <span className="cp-help">只和自己的日常对照</span>
                  </div>
                  {baseline && baseline.available ? (
                    <>
                      <p className="cp-copy-soft cp-tabular-nums">
                        近 {baseline.window_days} 天共 {baseline.record_count} 条记录：情绪温度中位数为{" "}
                        <strong>{baseline.median} 分</strong>，常见区间落在{" "}
                        <strong>
                          {baseline.q1}–{baseline.q3} 分
                        </strong>
                        。高于 {baseline.q3} 分时，可先用 3 秒急救给自己留出缓冲。
                      </p>
                      <svg
                        className="cp-grw-ruler-svg"
                        viewBox="0 0 360 44"
                        role="img"
                        aria-label={`0到10情绪基线刻度尺，常见区间${baseline.q1}到${baseline.q3}分，中位数${baseline.median}分`}
                      >
                        <rect x="0" y="0" width="360" height="44" rx="12" fill="var(--cp-mist)" stroke="var(--cp-line)" />
                        <rect
                          x={Math.max(4, (baseline.q1 / 10) * 352 + 4)}
                          y="8"
                          width={Math.max(14, ((baseline.q3 - baseline.q1) / 10) * 352)}
                          height="28"
                          rx="8"
                          fill="var(--cp-soft)"
                          stroke="var(--cp-primary)"
                          strokeWidth="1.2"
                        />
                        <rect
                          x={Math.max(4, Math.min(352, (baseline.median / 10) * 352 + 2))}
                          y="4"
                          width="4"
                          height="36"
                          rx="2"
                          fill="var(--cp-primary-deep)"
                        />
                      </svg>
                      <div className="cp-row-between cp-help cp-tabular-nums">
                        <span>0 分（松弛）</span>
                        <span>
                          常见区间 {baseline.q1}–{baseline.q3} 分，中位数 {baseline.median} 分
                        </span>
                        <span>10 分（紧绷）</span>
                      </div>
                    </>
                  ) : (
                    <>
                      <p className="cp-help">
                        累计满 14 天且近 28 天达到 6 条温度计记录后，这里会绘出你的个人常驻区间。
                      </p>
                      {baseline && !baseline.available ? (
                        <div className="cp-stack-sm">
                          <div className="cp-stack-xs">
                            <div className="cp-row-between cp-help cp-tabular-nums">
                              <span>记录跨度（满 14 天）</span>
                              <span>{Math.max(0, 14 - baseline.need_days)} / 14 天</span>
                            </div>
                            <progress
                              className="cp-grw-progress"
                              value={Math.min(14, Math.max(0, 14 - baseline.need_days))}
                              max={14}
                            />
                          </div>
                          <div className="cp-stack-xs">
                            <div className="cp-row-between cp-help cp-tabular-nums">
                              <span>近 28 天记录（满 6 条）</span>
                              <span>{Math.max(0, 6 - baseline.need_records)} / 6 条</span>
                            </div>
                            <progress
                              className="cp-grw-progress"
                              value={Math.min(6, Math.max(0, 6 - baseline.need_records))}
                              max={6}
                            />
                          </div>
                        </div>
                      ) : null}
                      <div>
                        <AppLink className="cp-text-link" to="/companion/thermometer">
                          去记一次情绪温度计 →
                        </AppLink>
                      </div>
                    </>
                  )}
                </section>
              </div>

              {/* Right Column: Card Effectiveness + This Week High-Tension Moments (balanced visual weight) */}
              <div className="cp-grw-col">
                <section className="cp-grw-panel">
                  <div className="cp-row-between">
                    <h3>近 30 天练习卡温度变化</h3>
                    <AppLink className="cp-text-link" to="/companion/training">
                      全部练习卡
                    </AppLink>
                  </div>
                  {effectiveness && effectiveness.per_card_effectiveness.length > 0 ? (
                    <div className="cp-grw-hairline-list">
                      {effectiveness.per_card_effectiveness.map((item) => {
                        const drop = -item.average_intensity_delta;
                        const displayTitle = resolveCardTitle(item.card_id, (item as { title?: string }).title);
                        return (
                          <div key={item.card_id} className="cp-grw-card-eff-row">
                            <div className="cp-grw-card-eff-main">
                              <strong>{displayTitle}</strong>
                              <span className="cp-help cp-tabular-nums">
                                尝试 {item.sample_count} 次，感觉有帮助 {Math.round(item.helpful_rate * 100)}%
                              </span>
                            </div>
                            <div className="cp-grw-card-eff-side">
                              <span
                                className={`cp-grw-delta${
                                  drop > 0 ? " cp-grw-delta--calm" : drop < 0 ? " cp-grw-delta--warm" : ""
                                }`}
                              >
                                {drop > 0
                                  ? `均降 ${drop} 分`
                                  : drop < 0
                                    ? `均升 ${Math.abs(drop)} 分`
                                    : "基本持平"}
                              </span>
                              <AppLink
                                className="cp-text-link"
                                to={`/companion/training?card_id=${encodeURIComponent(item.card_id)}`}
                              >
                                再练
                              </AppLink>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <p className="cp-help">
                      完成几次带练前、练后温度记录的练习卡打卡后，这里会整理每张卡对你的实际降温变化。
                    </p>
                  )}
                </section>

                <section className="cp-grw-panel">
                  <div className="cp-row-between">
                    <h3>本周高紧绷片段</h3>
                    <button
                      type="button"
                      className="cp-text-link cp-grw-inline-btn"
                      onClick={() => switchTab("weekly")}
                    >
                      看完整周报 →
                    </button>
                  </div>
                  {overviewMoments.length > 0 ? (
                    <div className="cp-grw-hairline-list">
                      {overviewMoments.map((m, idx) => (
                        <AppLink key={idx} to="/companion/diary" className="cp-grw-hairline-row cp-grw-row-link">
                          <div>
                            <strong>{cleanSceneLabel(m.scene)}</strong>
                            <div className="cp-help cp-tabular-nums">{formatShortDate(m.event_time)}</div>
                          </div>
                          <span className="cp-grw-delta cp-grw-delta--warm">{m.intensity} / 10</span>
                        </AppLink>
                      ))}
                    </div>
                  ) : (
                    <p className="cp-help">
                      本周暂无高紧绷片段。平时在「记一件事」留下具体画面，会自动汇总到这里。
                    </p>
                  )}
                  {progressSummary.diaries.frequent_emotions.length > 0 ? (
                    <div className="cp-row cp-row-tight">
                      <span className="cp-help">近期常出现的感受：</span>
                      {progressSummary.diaries.frequent_emotions.slice(0, 4).map(([word, count]) => (
                        <span key={word} className="cp-grw-tag cp-tabular-nums">
                          {word} {count} 次
                        </span>
                      ))}
                    </div>
                  ) : null}
                </section>
              </div>
            </div>
          </section>
        ) : null}

        {/* TAB 2: Weekly Report & Peer Scene Counts */}
        {activeTab === "weekly" ? (
          <section className="cp-grw-section-stack" aria-label="周度复盘与同行场景计数">
            <div className="cp-grw-headline-band">
              <div className="cp-grw-headline-copy">
                <h2 className="cp-grw-synthesis">周度复盘</h2>
                <p className="cp-help cp-tabular-nums">
                  {weeklyReport ? `${weeklyReport.week_start} 至 ${weeklyReport.week_end}` : "正在整理本周复盘…"}
                </p>
              </div>
              <div className="cp-grw-range-seg cp-thermo-range-seg" role="group" aria-label="切换复盘周">
                {weekOptions.map((opt) => {
                  const active = selectedWeekStart === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      className={`cp-grw-range-btn cp-thermo-range-btn${active ? " is-active" : ""}`}
                      aria-pressed={active}
                      onClick={() => setSelectedWeekStart(opt.value)}
                    >
                      {active ? (
                        highRiskSupportFirst ? (
                          <span className="cp-thermo-range-pill" aria-hidden="true" />
                        ) : (
                          <motion.span
                            layoutId="grw-week-pill"
                            className="cp-thermo-range-pill"
                            transition={{ type: "spring", stiffness: 360, damping: 30 }}
                            aria-hidden="true"
                          />
                        )
                      ) : null}
                      <span className="cp-thermo-range-label">{opt.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Peer Scene Counts: silently hidden when < min_n peers */}
            {peerCounts && peerCounts.items.length > 0 ? (
              <div className="cp-grw-peer-band">
                <span className="cp-grw-status-kicker">本周同行家长</span>
                <div className="cp-row">
                  {peerCounts.items.map((item) => (
                    <div key={item.scene} className="cp-grw-peer-chip cp-tabular-nums">
                      还有 <strong><SpringNumberTicker value={item.n} /></strong> 位家长同周也在练习应对「<strong>{cleanSceneLabel(item.scene)}</strong>」
                    </div>
                  ))}
                </div>
              </div>
            ) : null}

            {weeklyReport ? (
              <div className="cp-grw-desktop-grid">
                <div className="cp-grw-col">
                  <section className="cp-grw-panel">
                    <h3>本周高频场景与温度</h3>
                    <div className="cp-stack-sm">
                      <div className="cp-copy-soft">
                        <strong>高频场景：</strong>
                        {validWeeklyScenes.length > 0
                          ? validWeeklyScenes.map(([s, n]) => `${s}（${n} 次）`).join("、")
                          : "本周暂无场景记录"}
                      </div>
                      <div className="cp-copy-soft">
                        <strong>常见感受：</strong>
                        {weeklyReport.frequent_emotions.length
                          ? weeklyReport.frequent_emotions.map(([e, n]) => `${e}（${n} 次）`).join("、")
                          : "本周暂无感受词记录"}
                      </div>
                      <div className="cp-copy-soft cp-tabular-nums">
                        <strong>温度走势：</strong>
                        {weeklyReport.thermometer_summary.trend_text}
                        {weeklyReport.thermometer_summary.first_half_median !== null &&
                        weeklyReport.thermometer_summary.second_half_median !== null
                          ? `（前半周中位数 ${weeklyReport.thermometer_summary.first_half_median} 分 → 后半周 ${weeklyReport.thermometer_summary.second_half_median} 分）`
                          : ""}
                      </div>
                      {weeklyRibbonChart ? (
                        <div className="cp-grw-viz-card">
                          <svg
                            className="cp-grw-ribbon-svg"
                            viewBox={`0 0 ${weeklyRibbonChart.width} ${weeklyRibbonChart.height}`}
                            role="img"
                            aria-label="近 7 天迷你情绪温度丝带"
                          >
                            <defs>
                              <linearGradient id="cpWeeklyRibbonWash" x1="0" y1="0" x2="0" y2="1">
                                <stop offset="0%" stopColor="var(--cp-primary)" stopOpacity="0.2" />
                                <stop offset="100%" stopColor="var(--cp-primary)" stopOpacity="0.02" />
                              </linearGradient>
                            </defs>
                            {[10, 5, 0].map((tick) => {
                              const y = weeklyRibbonChart.padTop + ((10 - tick) / 10) * weeklyRibbonChart.usableH;
                              return (
                                <g key={`wk-tk-${tick}`}>
                                  <line
                                    x1={weeklyRibbonChart.padLeft}
                                    y1={y}
                                    x2={weeklyRibbonChart.width - weeklyRibbonChart.padRight}
                                    y2={y}
                                    stroke="var(--cp-line)"
                                    strokeDasharray={tick === 0 ? undefined : "3 3"}
                                  />
                                  <text x="8" y={y + 4} fontSize="10.5" fill="var(--cp-muted)">
                                    {tick}
                                  </text>
                                </g>
                              );
                            })}
                            {weeklyRibbonChart.areaPath ? (
                              <path d={weeklyRibbonChart.areaPath} fill="url(#cpWeeklyRibbonWash)" />
                            ) : null}
                            {weeklyRibbonChart.points.length > 1 ? (
                              <path
                                d={weeklyRibbonChart.linePath}
                                fill="none"
                                stroke="var(--cp-primary)"
                                strokeWidth="2.2"
                                strokeLinecap="round"
                                strokeLinejoin="round"
                              />
                            ) : null}
                            {weeklyRibbonChart.points.map((pt) => (
                              <g key={`wk-pt-${pt.item.date}`}>
                                <circle
                                  cx={pt.x}
                                  cy={pt.yAvg}
                                  r="4.2"
                                  fill="var(--cp-surface)"
                                  stroke="var(--cp-primary)"
                                  strokeWidth="2"
                                />
                                <text
                                  x={pt.x}
                                  y={weeklyRibbonChart.height - 6}
                                  textAnchor="middle"
                                  fontSize="10.5"
                                  fill="var(--cp-muted)"
                                >
                                  {pt.label}
                                </text>
                              </g>
                            ))}
                          </svg>
                        </div>
                      ) : null}
                    </div>
                  </section>

                  <section className="cp-grw-warm-note">
                    <span className="cp-grw-warm-kicker">下周可以试的一小步</span>
                    <p className="cp-copy-body">{weeklyReport.next_week_suggestion}</p>
                    {weeklyReport.next_week_support ? (
                      <div>
                        <AppLink className="cp-btn cp-btn-danger cp-btn-sm" to="/emergency">
                          {weeklyReport.next_week_support.label}
                        </AppLink>
                      </div>
                    ) : null}
                  </section>
                </div>

                <div className="cp-grw-col">
                  <section className="cp-grw-panel">
                    <h3 className="cp-tabular-nums">练习前后变化（{weeklyReport.practice_pairs.length} 次）</h3>
                    {weeklyReport.practice_pairs.length > 0 ? (
                      <div className="cp-grw-hairline-list">
                        {weeklyReport.practice_pairs.map((pair, idx) => {
                          const diff = pair.after - pair.before;
                          return (
                            <AppLink
                              key={`${pair.card_id}-${idx}`}
                              to={`/companion/training?card_id=${encodeURIComponent(pair.card_id)}`}
                              className="cp-grw-hairline-row cp-grw-row-link"
                            >
                              <div>
                                <strong>{resolveCardTitle(pair.card_id, pair.title)}</strong>
                                <div className="cp-help cp-tabular-nums">{formatShortDate(pair.created_at)}</div>
                              </div>
                              <span
                                className={`cp-grw-delta${
                                  diff < 0 ? " cp-grw-delta--calm" : diff > 0 ? " cp-grw-delta--warm" : ""
                                }`}
                              >
                                {pair.before} → {pair.after} 分（
                                {diff < 0 ? `降 ${Math.abs(diff)}` : diff > 0 ? `升 ${diff}` : "持平"}）
                              </span>
                            </AppLink>
                          );
                        })}
                      </div>
                    ) : (
                      <p className="cp-help">本周暂无带练前、练后分数的配对记录。</p>
                    )}
                  </section>

                  <section className="cp-grw-panel">
                    <h3>本周高紧绷时刻</h3>
                    {weeklyReport.top_intensity_moments.length > 0 ? (
                      <div className="cp-grw-hairline-list">
                        {weeklyReport.top_intensity_moments.map((m, idx) => (
                          <AppLink
                            key={idx}
                            to="/companion/diary"
                            className="cp-grw-hairline-row cp-grw-row-link"
                          >
                            <div>
                              <strong>{cleanSceneLabel(m.scene)}</strong>
                              <div className="cp-help cp-tabular-nums">{formatShortDate(m.event_time)}</div>
                            </div>
                            <span className="cp-grw-delta cp-grw-delta--warm">{m.intensity} / 10</span>
                          </AppLink>
                        ))}
                      </div>
                    ) : (
                      <p className="cp-help">本周暂无高紧绷时刻记录。</p>
                    )}
                  </section>
                </div>
              </div>
            ) : null}
          </section>
        ) : null}

        {/* TAB 3: 7 / 30 / 90-Day Visual Pattern Map (P16-03 + S17-02 + High-Risk Zero-Chart Lock) */}
        {activeTab === "deep" ? (
          <React.Suspense
            fallback={<GrowthTabSuspenseFallback label="模式图谱" quietSafety={highRiskSupportFirst} />}
          >
            <PatternMapChartsSection
              windowDays={deepWindowDays}
              onChangeWindowDays={handleChangeDeepWindow}
              enabled={deepReportEnabled}
              loading={deepLoading}
              preview={deepPreview}
              report={deepReport}
              entitlementRequired={deepEntitlementRequired}
              paymentReady={deepPaymentReady}
              generating={generatingDeep}
              message={deepMessage}
              highRisk={highRiskSupportFirst}
              onGenerate={() => void handleGenerateDeepReport()}
              onImportSeedCards={handleImportSeedCardsToPlan}
              onCreateAnchorFromSlot={handleCreateAnchorFromSlot}
              resolveCardTitle={resolveCardTitle}
            />
          </React.Suspense>
        ) : null}

        {/* TAB 4: Personal Capability & Context Workbench (P16-06 + Astra W08b + S17-02 Drain Slot Handoff) */}
        {activeTab === "plan" ? (
          <div className="cp-grw-section-stack">
            {pendingAnchorDraft && !highRiskSupportFirst ? (
              <section
                ref={handoffCardRef}
                className="cp-grw-card s17-pmap-anchor-handoff s17-pmap-ink-host"
                aria-labelledby="s17-slot-anchor-title"
              >
                {!isGrowthMotionLocked ? (
                  <InkParticleCanvas ref={handoffInkRef} quietSafetyMode={highRiskSupportFirst} />
                ) : null}
                <div className="cp-row-between">
                  <div className="cp-stack-xs">
                    <div className="cp-row cp-row-tight">
                      <span className="cp-grw-tag">来自模式图谱</span>
                      <span className="cp-grw-tag cp-grw-tag--warm cp-tabular-nums">
                        {pendingAnchorDraft.slotLabel}
                        {pendingAnchorDraft.hours ? `（${pendingAnchorDraft.hours}）` : ""}
                      </span>
                      {pendingAnchorDraft.scene ? (
                        <span className="cp-grw-tag cp-grw-tag--muted">
                          高频画面：{pendingAnchorDraft.scene}
                        </span>
                      ) : null}
                    </div>
                    <h3 id="s17-slot-anchor-title">
                      给「{pendingAnchorDraft.slotLabel}」存一条顺手的如果-就锚点
                    </h3>
                    <p className="cp-help cp-copy-flush">
                      已按你刚才选中的耗电时段预填好草稿，改顺口后一键存入下方情境工具箱，下次到点更容易接住自己。
                    </p>
                  </div>
                  <div className="cp-row cp-row-tight">
                    {pendingAnchorDraft.saved ? (
                      <InkStampSeal
                        label="已存锚点"
                        tone="celadon"
                        size="sm"
                        quietSafetyMode={highRiskSupportFirst}
                      />
                    ) : null}
                    <button
                      type="button"
                      className="cp-btn cp-btn-ghost cp-btn-sm"
                      onClick={() => {
                        setPendingAnchorDraft(null);
                        setHandoffNotice("");
                      }}
                    >
                      收起
                    </button>
                  </div>
                </div>

                <form className="cp-stack-sm" onSubmit={handleSubmitPendingAnchor}>
                  <label className="cp-field">
                    <span className="cp-label">如果遇到这个时段与情境</span>
                    <input
                      type="text"
                      maxLength={140}
                      className="cp-input"
                      value={pendingAnchorDraft.trigger}
                      onChange={(e) => {
                        const val = e.target.value;
                        setPendingAnchorDraft((prev) => (prev ? { ...prev, trigger: val, saved: false } : null));
                        setHandoffNotice("");
                      }}
                    />
                  </label>

                  <div className="cp-field">
                    <label className="cp-label" htmlFor="s17-handoff-action">
                      我就先这样稳住自己
                    </label>
                    <div className="cp-pills">
                      {HANDOFF_ACTION_PRESETS.map((preset) => (
                        <button
                          key={preset}
                          type="button"
                          className={`cp-pill cp-pill--compact${pendingAnchorDraft.action === preset ? " is-active" : ""}`}
                          onClick={() => {
                            setPendingAnchorDraft((prev) => (prev ? { ...prev, action: preset, saved: false } : null));
                            setHandoffNotice("");
                          }}
                        >
                          {preset}
                        </button>
                      ))}
                    </div>
                    <input
                      id="s17-handoff-action"
                      type="text"
                      maxLength={160}
                      className="cp-input"
                      value={pendingAnchorDraft.action}
                      onChange={(e) => {
                        const val = e.target.value;
                        setPendingAnchorDraft((prev) => (prev ? { ...prev, action: val, saved: false } : null));
                        setHandoffNotice("");
                      }}
                    />
                  </div>

                  <div className="cp-field">
                    <label className="cp-label" htmlFor="s17-handoff-planb">
                      实在忙乱时的保底备选（可选）
                    </label>
                    <div className="cp-pills">
                      {HANDOFF_PLAN_B_PRESETS.map((preset) => (
                        <button
                          key={preset}
                          type="button"
                          className={`cp-pill cp-pill--compact${pendingAnchorDraft.planB === preset ? " is-active" : ""}`}
                          onClick={() => {
                            setPendingAnchorDraft((prev) => (prev ? { ...prev, planB: preset, saved: false } : null));
                          }}
                        >
                          {preset}
                        </button>
                      ))}
                    </div>
                    <input
                      id="s17-handoff-planb"
                      type="text"
                      maxLength={140}
                      className="cp-input"
                      value={pendingAnchorDraft.planB}
                      onChange={(e) => {
                        const val = e.target.value;
                        setPendingAnchorDraft((prev) => (prev ? { ...prev, planB: val, saved: false } : null));
                      }}
                    />
                  </div>

                  {handoffNotice ? (
                    <p className="cp-help cp-copy-success cp-copy-flush" role="status">
                      {handoffNotice}
                    </p>
                  ) : null}

                  <div className="cp-row cp-row-tight">
                    <button type="submit" className="cp-btn cp-btn-primary cp-btn-sm">
                      {pendingAnchorDraft.saved ? "再存一条同时间段锚点" : "一键存入情境工具箱"}
                    </button>
                    <button
                      type="button"
                      className="cp-btn cp-btn-outline cp-btn-sm"
                      onClick={() => switchTab("deep")}
                    >
                      返回模式图谱
                    </button>
                  </div>
                </form>
              </section>
            ) : null}

            <React.Suspense
              fallback={<GrowthTabSuspenseFallback label="能力与工具台" quietSafety={highRiskSupportFirst} />}
            >
              <CapabilityWorkbenchTab
                highRiskSupportFirst={highRiskSupportFirst}
                thisWeekStats={thisWeekStats}
                focusCapability={focusCapability}
                onSelectFocusCapability={setFocusCapability}
                phase={phase}
                onChangePhase={setPhase}
                cadence={cadence}
                onChangeCadence={setCadence}
                planStatus={planStatus}
                onChangePlanStatus={setPlanStatus}
                startDate={startDate}
                onChangeStartDate={setStartDate}
                goalText={goalText}
                onChangeGoalText={setGoalText}
                savingAssignment={savingAssignment}
                planMessage={planMessage}
                onSaveAssignment={(ev) => void handleSaveAssignment(ev)}
                trainingPlan={trainingPlan}
                notificationConfig={notificationConfig}
                anchors={workbenchAnchors}
                selectedCardIds={selectedCardIds}
                workshopMastery={workshopMastery}
                syncStatus={workbenchSyncStatus}
                onUpsertAnchor={upsertAnchor}
                onSetAnchorReview={setAnchorReviewStatus}
                onRemoveAnchor={removeAnchor}
                onSetSelectedCardIds={setSelectedCardIds}
                onToggleSelectedCard={toggleSelectedCard}
                allCards={allCards}
                effectiveCards={effectiveCards}
                validOverviewScenes={workbenchOverviewScenes}
                resolveCardTitle={resolveCardTitle}
                myGoals={myGoals}
                newGoalScene={newGoalScene}
                onChangeNewGoalScene={setNewGoalScene}
                newGoalText={newGoalText}
                onChangeNewGoalText={(txt) => {
                  setNewGoalText(txt);
                  setGoalNotice("");
                }}
                savingGoal={savingGoal}
                goalNotice={goalNotice}
                goalReleaseSeq={goalReleaseSeq}
                onCreateGoal={(ev) => void handleCreateGoal(ev)}
                commerceEnabled={commerceEnabled}
                entitlements={entitlements}
                skus={skus}
                hasPricedOnSaleSku={hasPricedOnSaleSku}
                deepDeepenedThreshold={deepDeepenedThreshold}
              />
            </React.Suspense>
          </div>
        ) : null}
        {/* TAB 5: Unfurling Rice-Paper Handscroll (Stage 17 S17-08) */}
        {activeTab === "scroll" ? (
          <React.Suspense
            fallback={<GrowthTabSuspenseFallback label="宣纸手账长卷" quietSafety={highRiskSupportFirst} />}
          >
            <InkScrollPanel
              loggedIn={loggedIn}
              userId={userId}
              quietSafetyMode={highRiskSupportFirst}
              currentTension={latestRecentTension}
              initialWindowDays={scrollInitialWindow}
              nextQuery={nextQuery}
              onQuietSafetyChange={setInkScrollQuietLocked}
            />
          </React.Suspense>
        ) : null}

        {/* TAB 6: L0 Supportive Self-Review & Reflection Letter (/api/supportive-review + T-02) */}
        {activeTab === "review" ? (
          <React.Suspense
            fallback={<GrowthTabSuspenseFallback label="自助整理" quietSafety={highRiskSupportFirst} />}
          >
            <SupportiveSelfReviewTab
              userRole={String(user?.role || "").toLowerCase()}
              onRiskChange={setSelfReviewHighRisk}
            />
          </React.Suspense>
        ) : null}
      </div>
    </CompanionShell>
  );
}

export const CompanionGrowthView = CompanionGrowthPage;
export default CompanionGrowthPage;
