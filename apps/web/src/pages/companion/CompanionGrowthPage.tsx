// Author: Antigravity | Date: 2026-12-10 | Tool created by Antigravity
// 心安处变化与复盘（/companion/growth · Stage 13 W13-09）：看见变化轻可视化（0–10 平滑贝塞尔丝带）与 28 天个人基线、
// 周度复盘与同行计数（嵌 7 天迷你丝带）、近 30 天深度规律报告、4 周陪伴节奏（折叠排期配置 + /api/goals 目标闭环 + If-Then 锚点）、
// L0 自助整理与回看信（同步小程序 /api/supportive-review + Stage 11 T-02 示范动画）；严守高危零装饰锁与 COMMERCE_ENABLED=0 零 404 熔断。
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
  getPeerSceneCounts,
  getPersonalBaseline,
  getProgressSummary,
  getTrainingEffectiveness,
  getTrainingPlan,
  getWeeklyReport,
  saveTrainingPlanAssignment,
  type CommerceSku,
  type CommerceSkusResponse,
  type DeepReportPreview,
  type DeepReportSnapshot,
  type PeerSceneCountsResponse,
  type PersonalBaselineResponse,
  type ProgressRangeKey,
  type ProgressSummaryResponse,
  type TrainingEffectivenessResponse,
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
  listMyGoals,
  listTrainingCards,
  type CompanionGoalRecord,
  type EmotionThermometerDailySeriesItem,
  type EmotionThermometerTrendResponse,
  type TrainingCardItem,
} from "../../services/domains/parentCompanionApi";
import { useWeeklyPlanAnchorsSync } from "../../components/topic/perfectionismCloudSync";
import { CompanionShell, triggerQuickCardModal } from "../../components/CompanionShell";
import {
  GentleReleaseParticles,
  InkBrushUnderline,
  resetOpticalSurface,
  updateOpticalSurface,
} from "../../components/CompanionMotionFx";
import { SpringNumberTicker } from "../../components/SpringNumberTicker";
import { SupportiveSelfReviewTab } from "../../components/SupportiveSelfReviewTab";
import { DomainApiError } from "../../services/domains/httpClient";

type GrowthTab = "overview" | "weekly" | "deep" | "plan" | "review";

interface SuppressionFlag {
  suppressed?: boolean;
  reason?: string;
}

const ALLOWED_TABS: GrowthTab[] = ["overview", "weekly", "deep", "plan", "review"];

const GROWTH_TAB_ITEMS: readonly { key: GrowthTab; label: string }[] = [
  { key: "overview", label: "看见变化" },
  { key: "weekly", label: "周度复盘" },
  { key: "deep", label: "近 30 天规律" },
  { key: "plan", label: "4 周陪伴节奏" },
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

const SECTION_LABELS: Record<string, string> = {
  scene_time: "什么时间、哪件事容易拉紧",
  pattern_map: "个人压力模式图谱",
  scene_words: "不同场景常出现的感受词",
  scene_cards: "各场景练完卡的温度变化",
  worksheet_compare: "同一份问卷的前后对比",
  vs_previous: "和前 30 天比一比",
  own_words: "你写下的原话回看",
};

const ENTITLEMENT_LABELS: Record<string, string> = {
  deep_report: "近 30 天深度规律报告",
  four_week_plan: "4 周心安处陪伴方案",
  full_courses: "5 门主题短课完整章节",
};

const PHASE_OPTIONS: { value: TrainingPlanPhase; label: string; hint: string }[] = [
  { value: "start", label: "起步阶段", hint: "从最短 1–3 分钟卡开始建立觉察" },
  { value: "practice", label: "练习阶段", hint: "针对高频场景稳定演练新说法" },
  { value: "consolidate", label: "巩固阶段", hint: "把合拍动作变成日常家庭默契" },
];

const CADENCE_OPTIONS: { value: TrainingPlanCadence; label: string }[] = [
  { value: "daily", label: "每日 1 次" },
  { value: "every_other_day", label: "隔日 1 次" },
  { value: "three_per_week", label: "每周 3 次（一/三/五）" },
  { value: "weekly", label: "每周 1 次" },
];

const STATUS_OPTIONS: { value: TrainingPlanStatus; label: string }[] = [
  { value: "active", label: "进行中" },
  { value: "paused", label: "暂缓休息" },
  { value: "completed", label: "阶段已完成" },
];

const FOUR_WEEK_STEPS: readonly {
  step: 1 | 2 | 3 | 4;
  weekLabel: string;
  title: string;
  hint: string;
}[] = [
  { step: 1, weekLabel: "第 1 周", title: "稳住身体", hint: "识别紧绷信号，练熟开口前停 3 秒" },
  { step: 2, weekLabel: "第 2 周", title: "看清念头", hint: "把具体事实和苛责想法轻轻分开" },
  { step: 3, weekLabel: "第 3 周", title: "松动要求", hint: "挑 1 件低后果小事留出弹性空间" },
  { step: 4, weekLabel: "第 4 周", title: "温和修复", hint: "冲突后低压力复盘，积累家庭默契" },
];

const IF_THEN_SITUATION_PRESETS = [
  "晚饭后写作业前",
  "孩子顶嘴或反驳时",
  "睡前催收手机时",
  "早晨出门磨蹭时",
  "看到班群消息心慌时",
] as const;

const IF_THEN_ACTION_PRESETS = [
  "开口前先停三秒",
  "先做 15 秒呼吸引导",
  "给此刻感受贴一个词",
  "把要求缩成第一步",
  "倒扣手机喝口水再说话",
] as const;

const STARTER_RECOMMENDED_CARD_IDS = [
  "three_second_pause",
  "parent_body_signal_check",
  "emotion_naming",
  "breathing_space_3min",
  "parent_after_conflict_repair",
] as const;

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

  // Deep report state
  const [deepReportEnabled, setDeepReportEnabled] = useState<boolean>(true);
  const [deepPreview, setDeepPreview] = useState<DeepReportPreview | null>(null);
  const [deepReport, setDeepReport] = useState<DeepReportSnapshot | null>(null);
  const [deepEntitlementRequired, setDeepEntitlementRequired] = useState(false);
  const [generatingDeep, setGeneratingDeep] = useState(false);
  const [deepMessage, setDeepMessage] = useState("");

  // Plan & Commerce state (strict zero-404 commerce gate + 4-week upgrade)
  const [trainingPlan, setTrainingPlan] = useState<TrainingPlanResponse | null>(null);
  const [phase, setPhase] = useState<TrainingPlanPhase>("start");
  const [cadence, setCadence] = useState<TrainingPlanCadence>("daily");
  const [planStatus, setPlanStatus] = useState<TrainingPlanStatus>("active");
  const [startDate, setStartDate] = useState<string>(() => todayIsoDate());
  const [goalText, setGoalText] = useState<string>("");
  const [seededCardIds, setSeededCardIds] = useState<string[]>([]);
  const [savingAssignment, setSavingAssignment] = useState(false);
  const [planMessage, setPlanMessage] = useState("");

  // 4-week card slot picker + If-Then builder
  const [showCardPicker, setShowCardPicker] = useState(false);
  const [cardSearch, setCardSearch] = useState("");
  const [ifSituation, setIfSituation] = useState("");
  const [thenAction, setThenAction] = useState("");
  const [anchorCardId, setAnchorCardId] = useState("");
  const [anchorFormNotice, setAnchorFormNotice] = useState("");
  const [showScheduleConfig, setShowScheduleConfig] = useState(false);
  const [selfReviewHighRisk, setSelfReviewHighRisk] = useState(false);

  // Weekly companion goals (/api/goals -> /companion/diary?goal_id=)
  const [myGoals, setMyGoals] = useState<CompanionGoalRecord[]>([]);
  const [newGoalScene, setNewGoalScene] = useState<string>(DIARY_SCENE_OPTIONS[0]);
  const [newGoalText, setNewGoalText] = useState("");
  const [savingGoal, setSavingGoal] = useState(false);
  const [goalNotice, setGoalNotice] = useState("");
  const [goalReleaseSeq, setGoalReleaseSeq] = useState(0);

  const {
    planAnchors,
    syncStatus: anchorSyncStatus,
    setWeekStep,
    setSelectedCardIds,
    toggleSelectedCard,
    addIfThenAnchor,
    removeIfThenAnchor,
  } = useWeeklyPlanAnchorsSync(loggedIn && activeTab === "plan");

  // Commerce state (only populated if preview.commerce_enabled === true!)
  const [commerceEnabled, setCommerceEnabled] = useState(false);
  const [commerceSuppressedByServer, setCommerceSuppressedByServer] = useState(false);
  const [skus, setSkus] = useState<CommerceSku[]>([]);
  const [entitlements, setEntitlements] = useState<UserEntitlement[]>([]);

  const [exportingImage, setExportingImage] = useState(false);
  const [exportNotice, setExportNotice] = useState("");

  // Deduplication caches & in-flight guards (cleared on userId change)
  const mountedRef = useRef(true);
  const inFlightRef = useRef<Set<string>>(new Set());
  const summaryCacheRef = useRef<Partial<Record<ProgressRangeKey, ProgressSummaryResponse>>>({});
  const trendCacheRef = useRef<Partial<Record<"7d" | "30d", EmotionThermometerTrendResponse>>>({});
  const weeklyReportCacheRef = useRef<Record<string, WeeklyReportResponse>>({});
  const peerCountsCacheRef = useRef<Record<string, PeerSceneCountsResponse>>({});
  const staticLoadedRef = useRef({
    cards: false,
    baseline: false,
    effectiveness: false,
    deepPreview: false,
    deepLatest: false,
    plan: false,
    goals: false,
    commerce: false,
  });
  const cachedDeepPreviewRef = useRef<{ enabled: boolean; preview: DeepReportPreview | null } | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // Reset per-account caches & state on user change / logout
  useEffect(() => {
    inFlightRef.current.clear();
    summaryCacheRef.current = {};
    trendCacheRef.current = {};
    weeklyReportCacheRef.current = {};
    peerCountsCacheRef.current = {};
    cachedDeepPreviewRef.current = null;
    staticLoadedRef.current = {
      cards: false,
      baseline: false,
      effectiveness: false,
      deepPreview: false,
      deepLatest: false,
      plan: false,
      goals: false,
      commerce: false,
    };

    setMyGoals([]);
    setGoalNotice("");
    setSelfReviewHighRisk(false);
    setProgressSummary(null);
    setOverviewTrend(null);
    setBaseline(null);
    setEffectiveness(null);
    setWeeklyReport(null);
    setCurrentWeekReport(null);
    setPeerCounts(null);
    setDeepPreview(null);
    setDeepReport(null);
    setDeepEntitlementRequired(false);
    setDeepMessage("");
    setTrainingPlan(null);
    setSeededCardIds([]);
    setPlanMessage("");
    setAssignmentRiskAlert(null);
    setCommerceEnabled(false);
    setCommerceSuppressedByServer(false);
    setSkus([]);
    setEntitlements([]);
    setErrorMessage("");
    setExportNotice("");
  }, [userId]);

  useEffect(() => {
    const raw = params.get("tab") as GrowthTab | null;
    if (raw && ALLOWED_TABS.includes(raw)) {
      setActiveTab(raw);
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

  const resolveSectionLabel = useCallback(
    (sectionKey: string): string => {
      const fromBackend = deepPreview?.section_labels?.[sectionKey];
      if (fromBackend && !isRawInternalCode(fromBackend)) return fromBackend;
      if (SECTION_LABELS[sectionKey]) return SECTION_LABELS[sectionKey];
      return "个人规律线索";
    },
    [deepPreview],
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

  const ensureDeepPreviewLoaded = useCallback(async () => {
    if (!loggedIn) return cachedDeepPreviewRef.current;
    if (staticLoadedRef.current.deepPreview && cachedDeepPreviewRef.current) {
      return cachedDeepPreviewRef.current;
    }
    if (inFlightRef.current.has("deepPreview")) return cachedDeepPreviewRef.current;
    inFlightRef.current.add("deepPreview");
    try {
      const res = await getDeepReportPreview();
      if (!mountedRef.current) return null;
      staticLoadedRef.current.deepPreview = true;
      cachedDeepPreviewRef.current = res;
      setDeepReportEnabled(res.enabled);
      setDeepPreview(res.preview);
      const previewWithSuppression = res.preview as
        | (DeepReportPreview & { commerce_suppression?: SuppressionFlag })
        | null;
      setCommerceEnabled(Boolean(res.preview?.commerce_enabled));
      if (previewWithSuppression?.commerce_suppression?.suppressed) {
        setCommerceSuppressedByServer(true);
      }
      return res;
    } catch {
      return null;
    } finally {
      inFlightRef.current.delete("deepPreview");
    }
  }, [loggedIn]);

  const ensureDeepLatestLoaded = useCallback(async () => {
    if (!loggedIn || staticLoadedRef.current.deepLatest || inFlightRef.current.has("deepLatest")) return;
    inFlightRef.current.add("deepLatest");
    try {
      const res = await getLatestDeepReport();
      if (!mountedRef.current) return;
      staticLoadedRef.current.deepLatest = true;
      setDeepReport(res.report);
      setDeepEntitlementRequired(res.entitlementRequired);
    } catch {
      // Non-fatal
    } finally {
      inFlightRef.current.delete("deepLatest");
    }
  }, [loggedIn]);

  const ensureCommerceLoadedIfEnabled = useCallback(
    async (preview: DeepReportPreview | null) => {
      // HARD ZERO-404 LOCK: NEVER call /api/commerce/* when commerce_enabled !== true!
      if (!loggedIn || !preview || preview.commerce_enabled !== true) return;
      if (preview.show_support_first || preview.commerce_suppression?.suppressed) return;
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
      void ensureDeepPreviewLoaded().then((previewRes) => {
        if (previewRes?.enabled) {
          void ensureDeepLatestLoaded();
        }
      });
    } else if (activeTab === "plan") {
      void ensurePlanLoaded();
      void ensureGoalsLoaded();
      void ensureCardsLoaded();
      void ensureSummaryLoaded("7d", false);
      void ensureWeeklyReportLoaded(currentMonday, false);
      void ensureDeepPreviewLoaded().then((previewRes) => {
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
    ensureSummaryLoaded,
    ensureTrendLoaded,
    ensureBaselineAndEffectiveness,
    ensureCardsLoaded,
    ensureWeeklyReportLoaded,
    ensurePeerCountsLoaded,
    ensureDeepPreviewLoaded,
    ensureDeepLatestLoaded,
    ensurePlanLoaded,
    ensureGoalsLoaded,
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
      staticLoadedRef.current.deepPreview = false;
      staticLoadedRef.current.deepLatest = false;
      void ensureDeepPreviewLoaded().then((res) => {
        if (res?.enabled) void ensureDeepLatestLoaded();
      });
    } else {
      staticLoadedRef.current.plan = false;
      void ensurePlanLoaded();
    }
  }, [
    activeTab,
    rangeKey,
    selectedWeekStart,
    ensureSummaryLoaded,
    ensureWeeklyReportLoaded,
    ensureDeepPreviewLoaded,
    ensureDeepLatestLoaded,
    ensurePlanLoaded,
  ]);

  // Compliance Iron Rule: global support-first / commerce suppression state
  const highRiskSupportFirst = useMemo(() => {
    if (selfReviewHighRisk) return true;
    if (commerceSuppressedByServer) return true;
    if (deepPreview?.show_support_first) return true;
    if (deepReport?.safety?.show_support_first) return true;
    if (weeklyReport?.next_week_support || currentWeekReport?.next_week_support) return true;
    if ((weeklyReport?.profile_trend?.high_risk_count || 0) > 0) return true;
    if ((currentWeekReport?.profile_trend?.high_risk_count || 0) > 0) return true;
    if (assignmentRiskAlert) return true;
    return false;
  }, [selfReviewHighRisk, commerceSuppressedByServer, deepPreview, deepReport, weeklyReport, currentWeekReport, assignmentRiskAlert]);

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

  // Deep report unified 3/7 threshold helpers
  const deepInitialThreshold = deepPreview?.initial_threshold ?? deepPreview?.threshold ?? 3;
  const deepDeepenedThreshold = deepPreview?.deepened_threshold ?? 7;
  const deepRecordCount = deepPreview?.record_count ?? 0;
  const deepStage = useMemo(() => {
    if (deepPreview?.unlock_stage) return deepPreview.unlock_stage;
    if (deepRecordCount >= deepDeepenedThreshold) return "deepened";
    if (deepRecordCount >= deepInitialThreshold) return "initial_preview";
    return "locked";
  }, [deepPreview, deepRecordCount, deepInitialThreshold, deepDeepenedThreshold]);

  // Recommended starter cards for 4-week slots (works even before any assessment!)
  const suggestedWeeklyCards = useMemo<TrainingCardItem[]>(() => {
    if (allCards.length === 0) return [];
    const byId = new Map<string, TrainingCardItem>();
    for (const c of allCards) {
      if (c.id) byId.set(c.id, c);
    }
    const picks: TrainingCardItem[] = [];
    const seen = new Set<string>();
    const addById = (id: string) => {
      const card = byId.get(id);
      if (card && !seen.has(card.id)) {
        seen.add(card.id);
        picks.push(card);
      }
    };
    // 1. Seed cards from deep report or training plan
    for (const id of seededCardIds) addById(id);
    for (const item of trainingPlan?.plan_items || []) {
      for (const c of item.cards || []) addById(c.id);
    }
    // 2. Match top frequent scene from diaries
    const topScene = validOverviewScenes[0]?.[0] || "";
    if (topScene) {
      for (const card of allCards) {
        if (picks.length >= 3) break;
        const hay = `${card.suitable_scene || ""} ${card.title || ""} ${card.user_facing_title || ""} ${(card.tags || []).join(" ")}`;
        if (hay.includes(topScene.slice(0, 2))) {
          addById(card.id);
        }
      }
    }
    // 3. Curated quick-start cards
    for (const id of STARTER_RECOMMENDED_CARD_IDS) {
      if (picks.length >= 3) break;
      addById(id);
    }
    // 4. Fallback to first short cards in catalog
    for (const card of allCards) {
      if (picks.length >= 3) break;
      if (card.id) addById(card.id);
    }
    return picks.slice(0, 3);
  }, [allCards, seededCardIds, trainingPlan, validOverviewScenes]);

  const activeWeeklyCards = useMemo<TrainingCardItem[]>(() => {
    const byId = new Map<string, TrainingCardItem>();
    for (const c of allCards) {
      if (c.id) byId.set(c.id, c);
    }
    return planAnchors.selectedCardIds
      .map((id) => byId.get(id))
      .filter((c): c is TrainingCardItem => Boolean(c));
  }, [allCards, planAnchors.selectedCardIds]);

  const filteredCatalogCards = useMemo(() => {
    const q = cardSearch.trim().toLowerCase();
    const list = q
      ? allCards.filter((card) => {
          const text = `${card.user_facing_title || ""} ${card.title || ""} ${card.suitable_scene || ""} ${card.purpose || ""}`.toLowerCase();
          return text.includes(q);
        })
      : allCards;
    return list.slice(0, 12);
  }, [allCards, cardSearch]);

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

  const handleGenerateDeepReport = async () => {
    if (!loggedIn || generatingDeep) return;
    setGeneratingDeep(true);
    setDeepMessage("");
    try {
      const res = await generateDeepReport();
      if (!mountedRef.current) return;
      setDeepReportEnabled(res.enabled);
      setDeepEntitlementRequired(res.entitlementRequired);
      if (res.report) {
        setDeepReport(res.report);
        setDeepMessage("已整理今日近 30 天深度规律报告快照（同一天重复查看直接复用当天快照）。");
      } else if (res.message) {
        setDeepMessage(res.message);
      }
    } catch (error) {
      if (!mountedRef.current) return;
      setDeepMessage(
        error instanceof DomainApiError ? error.message : "生成深度报告失败，请稍后重试。",
      );
    } finally {
      if (mountedRef.current) setGeneratingDeep(false);
    }
  };

  const handleImportSeedCardsToPlan = () => {
    if (highRiskSupportFirst) return;
    const seedIds = deepReport?.plan_seed?.card_ids || [];
    if (!seedIds.length) return;
    setSeededCardIds(seedIds);
    const mergedCardIds = Array.from(new Set([...seedIds, ...planAnchors.selectedCardIds])).slice(0, 3);
    setSelectedCardIds(mergedCardIds);
    const seedTitles = seedIds.map((id) => resolveCardTitle(id));
    const seedHint = `优先复练深度报告合拍卡片：${seedTitles.join("、")}`;
    setGoalText((prev) => {
      if (prev.includes(seedTitles[0])) return prev;
      const merged = prev.trim() ? `${prev.trim()}；${seedHint}` : seedHint;
      return merged.slice(0, 200);
    });
    setPlanMessage(`已将推荐练习卡（${seedTitles.join("、")}）加入本周陪练槽位，保存节奏即可同步。`);
    switchTab("plan");
  };

  const handleAddAnchor = (event: React.FormEvent) => {
    event.preventDefault();
    const cleanSit = ifSituation.trim();
    const cleanAct = thenAction.trim();
    if (!cleanSit || !cleanAct) {
      setAnchorFormNotice("请同时填好「遇到什么情境」和「我先做一个小动作」。");
      return;
    }
    const ok = addIfThenAnchor(cleanSit, cleanAct, anchorCardId || undefined);
    if (!ok) {
      setAnchorFormNotice("最多保存 6 条情境锚点，可先移出不再需要的一条。");
      return;
    }
    setIfSituation("");
    setThenAction("");
    setAnchorCardId("");
    setAnchorFormNotice("已记下这条情境锚点，会自动同步保存。");
  };

  const handleAdoptSuggestedCards = () => {
    if (suggestedWeeklyCards.length === 0) return;
    setSelectedCardIds(suggestedWeeklyCards.slice(0, 3).map((c) => c.id));
    setPlanMessage("已按近期记录为你填好本周陪练卡片，随时可以增减或替换。");
  };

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
        setGoalNotice("已保存这条本周小目标，可直接带着它去记一件事。");
        setGoalReleaseSeq((s) => s + 1);
      }
    } catch (err) {
      if (!mountedRef.current) return;
      setGoalNotice(err instanceof Error ? err.message : "保存小目标失败，请稍后再试。");
    } finally {
      if (mountedRef.current) setSavingGoal(false);
    }
  };

  const handleSaveAssignment = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!loggedIn || savingAssignment) return;
    setSavingAssignment(true);
    setPlanMessage("");
    setAssignmentRiskAlert(null);
    try {
      const saved = await saveTrainingPlanAssignment({
        phase,
        cadence,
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
        setPlanMessage(`练习节奏已保存：${saved.due_reason || "按自己的步调慢慢练就好。"}`);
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
    if (exportingImage) return;
    setExportingImage(true);
    setExportNotice("");
    try {
      const lines: string[] = [];
      let title = "心安处 个人复盘摘要";
      let subtitle = `导出日期：${todayIsoDate()}`;
      let filename = `心安处复盘摘要-${todayIsoDate()}.png`;

      if (activeTab === "deep" && deepReport) {
        title = "近 30 天个人养育规律摘要";
        subtitle = `统计周期：${deepReport.window.start} 至 ${deepReport.window.end}（共 ${deepReport.eligibility.records} 条记录）`;
        filename = `心安处30天规律-${todayIsoDate()}.png`;
        for (const cell of (deepReport.sections.scene_time?.cells || []).slice(0, 4)) {
          lines.push(`高频时段：${cleanSceneLabel(cell.scene)}（${SLOT_LABELS[cell.slot] || cell.slot}，${cell.count} 次，中位 ${cell.median_intensity} 分）`);
        }
        for (const item of (deepReport.sections.scene_words?.items || []).slice(0, 4)) {
          lines.push(`常见感受：${cleanSceneLabel(item.scene)} → ${item.top_emotions.join("、")}`);
        }
        for (const card of (deepReport.sections.scene_cards?.items || []).slice(0, 3)) {
          lines.push(`合拍微练习：${cleanSceneLabel(card.scene)}：${resolveCardTitle(card.card_id, card.title)}（${formatDropStatement(card.median_drop, card.count)}）`);
        }
        if (deepReport.sections.vs_previous?.available && deepReport.sections.vs_previous.label) {
          lines.push(`与前 30 天对照：${deepReport.sections.vs_previous.label}`);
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

  if (!loggedIn) {
    return (
      <CompanionShell title="变化与复盘">
        <div className="cp-grw">
          <div className="cp-grw-hero">
            <h2 className="cp-grw-hero-title">把日常温度、周度复盘与 4 周陪伴节奏收在同一处</h2>
            <p className="cp-grw-hero-lead">
              登录后可纵向查看 28 天个人情绪基线、各张练习卡练完后的温度变化、每周复盘与 4 周陪伴节奏。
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
        </div>
      </CompanionShell>
    );
  }

  return (
    <CompanionShell
      title="变化与复盘"
      subtitle="把日常情绪丝带、周度复盘、陪伴节奏与自助回看信收在一处"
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
                "近期记录里出现了需要优先照顾自己的信号。请先联系身边可信赖的人、当地紧急服务或线下专业机构；报告和练习计划都可以放一放，随时等你状态稳一点再回看。"}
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

        {/* Segmented Control Bar with layoutId pill */}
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
                    <motion.span
                      layoutId="grw-main-tab-pill"
                      className="cp-thermo-range-pill"
                      transition={{ type: "spring", stiffness: 360, damping: 30 }}
                      aria-hidden="true"
                    />
                  ) : null}
                  <span className="cp-thermo-range-label">{tab.label}</span>
                </button>
              );
            })}
          </nav>
          {activeTab !== "review" ? (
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
                        <motion.span
                          layoutId="grw-range-pill"
                          className="cp-thermo-range-pill"
                          transition={{ type: "spring", stiffness: 360, damping: 30 }}
                          aria-hidden="true"
                        />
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
                        <motion.span
                          layoutId="grw-week-pill"
                          className="cp-thermo-range-pill"
                          transition={{ type: "spring", stiffness: 360, damping: 30 }}
                          aria-hidden="true"
                        />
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

        {/* TAB 3: 30-Day Deep Pattern Report */}
        {activeTab === "deep" ? (
          <section className="cp-stack" aria-label="近 30 天深度规律报告">
            {!deepReportEnabled ? (
              <div className="cp-grw-card cp-grw-card--warm">
                <h3>近 30 天深度规律报告暂未开放</h3>
                <p className="cp-copy-soft">
                  深度规律报告服务暂未开启。你仍可直接使用「看见变化」「28 天个人基线」与「每周复盘」，或先查看模式图谱样张。
                </p>
                {!highRiskSupportFirst ? (
                  <div>
                    <AppLink className="cp-btn cp-btn-secondary cp-btn-sm" to="/h5/checkout">
                      查看模式图谱样张
                    </AppLink>
                  </div>
                ) : null}
              </div>
            ) : (
              <>
                <div className="cp-grw-card cp-grw-card--accent">
                  <div className="cp-row-between">
                    <div>
                      <h3>近 30 天深度规律报告</h3>
                      <p className="cp-help cp-meta-offset cp-tabular-nums">
                        近 30 天满 {deepInitialThreshold} 条记录点亮初版预览，满 {deepDeepenedThreshold} 条升级完整深化版；使用中位数刻画个人规律，不替代任何临床诊断。
                      </p>
                    </div>
                    {deepPreview ? (
                      <span className="cp-grw-tag cp-tabular-nums">
                        {deepStage === "deepened"
                          ? `深化版已就绪（近 30 天 ${deepRecordCount} 条）`
                          : deepStage === "initial_preview"
                            ? `初版已点亮（深化进度 ${deepRecordCount} / ${deepDeepenedThreshold} 条）`
                            : `初版进度 ${deepRecordCount} / ${deepInitialThreshold} 条`}
                      </span>
                    ) : null}
                  </div>

                  {deepPreview ? (
                    <>
                      <progress
                        className="cp-grw-progress"
                        value={
                          deepStage === "locked"
                            ? Math.min(deepRecordCount, Math.max(1, deepInitialThreshold))
                            : Math.min(deepRecordCount, Math.max(1, deepDeepenedThreshold))
                        }
                        max={
                          deepStage === "locked"
                            ? Math.max(1, deepInitialThreshold)
                            : Math.max(1, deepDeepenedThreshold)
                        }
                      />

                      {deepPreview.sections_available.length > 0 ? (
                        <div className="cp-row cp-row-tight">
                          <span className="cp-help">当前已满足门槛维度：</span>
                          {deepPreview.sections_available.map((sec) => (
                            <span key={sec} className="cp-grw-tag">
                              {resolveSectionLabel(sec)}
                            </span>
                          ))}
                        </div>
                      ) : null}

                      <div className="cp-row">
                        {!deepPreview.eligible ? (
                          <AppLink className="cp-btn cp-btn-outline cp-btn-sm" to="/companion/diary">
                            再添 {Math.max(1, deepInitialThreshold - deepRecordCount)} 条记录点亮初版预览，去记一件事
                          </AppLink>
                        ) : deepPreview.commerce_enabled && !deepPreview.entitled ? (
                          highRiskSupportFirst ? null : (
                            <AppLink className="cp-btn cp-btn-secondary cp-btn-sm" to="/h5/checkout">
                              查看模式图谱样张
                            </AppLink>
                          )
                        ) : (
                          <button
                            type="button"
                            className="cp-btn cp-btn-primary cp-btn-sm"
                            disabled={generatingDeep}
                            onClick={() => void handleGenerateDeepReport()}
                          >
                            {generatingDeep
                              ? "正在整理近 30 天规律…"
                              : deepReport
                                ? "刷新今日深度规律报告快照"
                                : deepStage === "deepened"
                                  ? "一键生成完整深化版规律报告"
                                  : "一键生成近 30 天初版规律报告"}
                          </button>
                        )}
                        {!highRiskSupportFirst ? (
                          <AppLink className="cp-btn cp-btn-ghost cp-btn-sm" to="/h5/checkout">
                            查看模式图谱样张
                          </AppLink>
                        ) : null}
                      </div>
                    </>
                  ) : null}

                  {deepEntitlementRequired && !highRiskSupportFirst ? (
                    <p className="cp-help">
                      完整模式图谱扩展视图即将开放，当前可先查看日常复盘或浏览匿名模式图谱样张。
                    </p>
                  ) : null}

                  {deepMessage ? (
                    <p className="cp-help cp-copy-success" role="status">
                      {deepMessage}
                    </p>
                  ) : null}
                </div>

                {deepReport ? (
                  <div className="cp-stack">
                    <div className="cp-row-between">
                      <strong className="cp-tabular-nums">
                        报告周期：{deepReport.window.start} 至 {deepReport.window.end}（共{" "}
                        {deepReport.eligibility.records} 条有效记录）
                      </strong>
                      {!highRiskSupportFirst && (deepReport.plan_seed?.card_ids?.length ?? 0) > 0 ? (
                        <button
                          type="button"
                          className="cp-btn cp-btn-primary cp-btn-sm"
                          onClick={handleImportSeedCardsToPlan}
                        >
                          一键将合拍卡片加入 4 周陪伴节奏
                        </button>
                      ) : null}
                    </div>

                    <div className="cp-grw-grid-2">
                      {/* scene_time */}
                      <div className="cp-grw-panel">
                        <h4>{resolveSectionLabel("scene_time")}</h4>
                        {deepReport.sections.scene_time?.available &&
                        (deepReport.sections.scene_time.cells?.length ?? 0) > 0 ? (
                          <div className="cp-grw-hairline-list">
                            {deepReport.sections.scene_time.cells?.map((cell, idx) => (
                              <div key={idx} className="cp-grw-hairline-row">
                                <span>
                                  <strong>{cleanSceneLabel(cell.scene)}</strong>（{SLOT_LABELS[cell.slot] || cell.slot}）
                                </span>
                                <span className="cp-grw-delta cp-grw-delta--warm">
                                  {cell.count} 次，中位 {cell.median_intensity} 分
                                </span>
                              </div>
                            ))}
                          </div>
                        ) : (
                          <p className="cp-help">
                            {deepReport.sections.scene_time?.reason || "再积累几笔带时段的记录后，这里会整理出你的高频拉紧时段。"}
                          </p>
                        )}
                      </div>

                      {/* scene_words */}
                      <div className="cp-grw-panel">
                        <h4>{resolveSectionLabel("scene_words")}</h4>
                        {deepReport.sections.scene_words?.available &&
                        (deepReport.sections.scene_words.items?.length ?? 0) > 0 ? (
                          <div className="cp-grw-hairline-list">
                            {deepReport.sections.scene_words.items?.map((item, idx) => (
                              <div key={idx} className="cp-grw-hairline-row">
                                <div>
                                  <strong>{cleanSceneLabel(item.scene)}</strong>：{item.top_emotions.join("、") || "暂无高频词"}
                                  {item.median_intensity !== null ? `（中位 ${item.median_intensity} 分）` : ""}
                                </div>
                              </div>
                            ))}
                          </div>
                        ) : (
                          <p className="cp-help">
                            {deepReport.sections.scene_words?.reason || "继续给不同场景贴上感受词后，这里会为你归纳常见感受。"}
                          </p>
                        )}
                      </div>

                      {/* scene_cards */}
                      <div className="cp-grw-panel">
                        <h4>{resolveSectionLabel("scene_cards")}</h4>
                        {deepReport.sections.scene_cards?.available &&
                        (deepReport.sections.scene_cards.items?.length ?? 0) > 0 ? (
                          <div className="cp-grw-hairline-list">
                            {deepReport.sections.scene_cards.items?.map((item, idx) => (
                              <div key={idx} className="cp-grw-hairline-row">
                                <div>
                                  <strong>{cleanSceneLabel(item.scene)}</strong>：
                                  {resolveCardTitle((item as { card_id?: string }).card_id, item.title)}
                                </div>
                                <span className="cp-grw-delta cp-grw-delta--calm">
                                  {formatDropStatement(item.median_drop, item.count)}
                                </span>
                              </div>
                            ))}
                          </div>
                        ) : (
                          <p className="cp-help">
                            同一场景下同一张练习卡完成 3 次以上打卡后，会展示该卡的中位温度变化。
                          </p>
                        )}
                      </div>

                      {/* worksheet_compare & vs_previous */}
                      <div className="cp-grw-col">
                        <div className="cp-grw-panel">
                          <h4>{resolveSectionLabel("worksheet_compare")}</h4>
                          {deepReport.sections.worksheet_compare?.available ? (
                            <p className="cp-copy-soft cp-tabular-nums">
                              《{deepReport.sections.worksheet_compare.worksheet_title}》（间隔{" "}
                              {deepReport.sections.worksheet_compare.days_apart} 天）：前{" "}
                              <strong>{deepReport.sections.worksheet_compare.earliest_score}</strong> 分 → 近{" "}
                              <strong>{deepReport.sections.worksheet_compare.latest_score}</strong> 分。
                            </p>
                          ) : (
                            <p className="cp-help">
                              {deepReport.sections.worksheet_compare?.reason ||
                                "同一份问卷间隔 14 天完成两次同版本测评后，这里会呈现前后对比。"}
                            </p>
                          )}
                        </div>

                        <div className="cp-grw-panel">
                          <h4>{resolveSectionLabel("vs_previous")}</h4>
                          {deepReport.sections.vs_previous?.available ? (
                            <p className="cp-copy-soft cp-tabular-nums">
                              整体趋势：<strong>{deepReport.sections.vs_previous.label}</strong>（温度中位数变化{" "}
                              {(deepReport.sections.vs_previous.median_change ?? 0) > 0
                                ? `+${deepReport.sections.vs_previous.median_change}`
                                : deepReport.sections.vs_previous.median_change}{" "}
                              分，记录条数变化{" "}
                              {(deepReport.sections.vs_previous.record_change ?? 0) > 0
                                ? `+${deepReport.sections.vs_previous.record_change}`
                                : deepReport.sections.vs_previous.record_change}{" "}
                              条）。
                            </p>
                          ) : (
                            <p className="cp-help">
                              {deepReport.sections.vs_previous?.reason ||
                                `上一个 30 天记录满 ${deepInitialThreshold} 条后可与本周期对照。`}
                            </p>
                          )}
                        </div>
                      </div>
                    </div>

                    {/* own_words */}
                    <div className="cp-grw-panel">
                      <h4>{resolveSectionLabel("own_words")}</h4>
                      {deepReport.sections.own_words?.available && deepReport.sections.own_words.by_scene ? (
                        <div className="cp-stack-sm">
                          {Object.entries(deepReport.sections.own_words.by_scene)
                            .filter(([scene]) => isValidSceneLabel(scene))
                            .map(([scene, lines]) => (
                              <div key={scene} className="cp-grw-words-card">
                                <span className="cp-grw-tag cp-grw-tag--warm">{scene}</span>
                                <ul className="cp-crs-list">
                                  {lines.slice(0, 5).map((line, i) => (
                                    <li key={i}>{line}</li>
                                  ))}
                                </ul>
                              </div>
                            ))}
                        </div>
                      ) : (
                        <p className="cp-help">暂无可回看的文字原话。</p>
                      )}
                    </div>
                  </div>
                ) : null}
              </>
            )}
          </section>
        ) : null}

        {/* TAB 4: Upgraded 4-Week Companion Rhythm (Week 1-4 Track + 1-3 Card Slots + Gollwitzer If-Then) */}
        {activeTab === "plan" ? (
          <section className="cp-grw-section-stack" aria-label="4 周心安处陪伴节奏">
            {/* Full-Width Week 1-4 Visual Progress Track + Auto This-Week Stats */}
            <div className="cp-grw-card cp-grw-stage-card">
              <div className="cp-row-between">
                <div>
                  <h3>4 周陪伴节奏进度</h3>
                  <p className="cp-help cp-meta-offset">
                    按自己的家庭步调推进，点选当前所在周次，随时可慢下来或反复停留。
                  </p>
                </div>
                <div className="cp-row cp-row-tight cp-tabular-nums">
                  <span className="cp-grw-tag">本周打卡 {thisWeekStats.weekCheckins} 次</span>
                  <span className="cp-grw-tag cp-grw-tag--muted">
                    本周记录 {thisWeekStats.weekDiaries + thisWeekStats.weekThermos} 条
                  </span>
                  <span className="cp-help">
                    {anchorSyncStatus === "saving"
                      ? "正在同步…"
                      : anchorSyncStatus === "offline"
                        ? "已存本机"
                        : "已保存"}
                  </span>
                </div>
              </div>

              <div className="cp-grw-week-track" role="radiogroup" aria-label="选择 4 周陪伴当前周次">
                {FOUR_WEEK_STEPS.map((item) => {
                  const isCurrent = planAnchors.weekStep === item.step;
                  const isPassed = item.step < planAnchors.weekStep;
                  return (
                    <button
                      key={item.step}
                      type="button"
                      role="radio"
                      aria-checked={isCurrent}
                      className={`cp-grw-week-step${isCurrent ? " is-current" : ""}${isPassed ? " is-passed" : ""}${highRiskSupportFirst ? "" : " cp-optical-card"}`}
                      onClick={() => setWeekStep(item.step)}
                      onPointerMove={(e) => {
                        if (!highRiskSupportFirst) updateOpticalSurface(e, 1.8);
                      }}
                      onPointerLeave={(e) => resetOpticalSurface(e)}
                    >
                      <div className="cp-row-between">
                        <span className="cp-grw-week-num cp-tabular-nums">{item.weekLabel}</span>
                        {isCurrent ? (
                          <span className="cp-grw-week-pill">当前周</span>
                        ) : isPassed ? (
                          <span className="cp-help">已走过</span>
                        ) : null}
                      </div>
                      <strong className="cp-grw-week-title">{item.title}</strong>
                      <span className="cp-help">{item.hint}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="cp-grw-grid-2">
              {/* Left Column: Gollwitzer If-Then Anchors + Cadence Assignment Form */}
              <div className="cp-stack">
                {/* Gollwitzer If-Then Situational Anchor Builder */}
                <section className="cp-grw-card" aria-labelledby="ifthen-heading">
                  <div>
                    <h3 id="ifthen-heading">情境微行动锚点（如果……我就先做……）</h3>
                    <p className="cp-help cp-meta-offset">
                      提前把一个容易拉紧的日常瞬间，和一个极小的缓冲动作绑在一起，临场更容易稳住。
                    </p>
                  </div>

                  <form className="cp-stack-sm" onSubmit={handleAddAnchor}>
                    <div className="cp-field">
                      <label className="cp-label" htmlFor="ifthen-situation">
                        如果遇到这个时刻
                      </label>
                      <div className="cp-pills">
                        {IF_THEN_SITUATION_PRESETS.map((preset) => (
                          <button
                            key={preset}
                            type="button"
                            className={`cp-pill cp-pill--compact${ifSituation === preset ? " is-active" : ""}`}
                            onClick={() => setIfSituation(preset)}
                          >
                            {preset}
                          </button>
                        ))}
                      </div>
                      <input
                        id="ifthen-situation"
                        type="text"
                        maxLength={80}
                        className="cp-input"
                        value={ifSituation}
                        onChange={(e) => {
                          setIfSituation(e.target.value);
                          setAnchorFormNotice("");
                        }}
                        placeholder="比如：晚饭后催了两次写作业还没动笔时"
                      />
                    </div>

                    <div className="cp-field">
                      <label className="cp-label" htmlFor="ifthen-action">
                        我就先做这个极小的动作
                      </label>
                      <div className="cp-pills">
                        {IF_THEN_ACTION_PRESETS.map((preset) => (
                          <button
                            key={preset}
                            type="button"
                            className={`cp-pill cp-pill--compact${thenAction === preset ? " is-active" : ""}`}
                            onClick={() => setThenAction(preset)}
                          >
                            {preset}
                          </button>
                        ))}
                      </div>
                      <input
                        id="ifthen-action"
                        type="text"
                        maxLength={80}
                        className="cp-input"
                        value={thenAction}
                        onChange={(e) => {
                          setThenAction(e.target.value);
                          setAnchorFormNotice("");
                        }}
                        placeholder="比如：先停三秒、把手放回桌上再开口"
                      />
                    </div>

                    {activeWeeklyCards.length > 0 ? (
                      <label className="cp-field">
                        <span className="cp-label">关联本周练习卡（可选）</span>
                        <select
                          className="cp-select"
                          value={anchorCardId}
                          onChange={(e) => setAnchorCardId(e.target.value)}
                        >
                          <option value="">不关联特定卡片</option>
                          {activeWeeklyCards.map((c) => (
                            <option key={c.id} value={c.id}>
                              {c.user_facing_title || c.title}
                            </option>
                          ))}
                        </select>
                      </label>
                    ) : null}

                    {anchorFormNotice ? (
                      <p className="cp-help cp-copy-success" role="status">
                        {anchorFormNotice}
                      </p>
                    ) : null}

                    <div>
                      <button type="submit" className="cp-btn cp-btn-secondary cp-btn-sm">
                        + 添加这条情境锚点
                      </button>
                    </div>
                  </form>

                  {planAnchors.anchors.length > 0 ? (
                    <div className="cp-grw-anchor-list">
                      {planAnchors.anchors.map((anchor) => (
                        <div key={anchor.id} className="cp-grw-anchor-item">
                          <div className="cp-grw-anchor-copy">
                            <p className="cp-copy-body">
                              <span className="cp-grw-anchor-tag">如果</span>
                              {anchor.situation}
                            </p>
                            <p className="cp-copy-soft">
                              <span className="cp-grw-anchor-tag cp-grw-anchor-tag--calm">就先做</span>
                              {anchor.action}
                            </p>
                          </div>
                          <div className="cp-row cp-row-tight">
                            {anchor.cardId ? (
                              <AppLink
                                className="cp-text-link"
                                to={`/companion/training?card_id=${encodeURIComponent(anchor.cardId)}`}
                              >
                                打开卡片 →
                              </AppLink>
                            ) : null}
                            <button
                              type="button"
                              className="cp-btn cp-btn-ghost cp-btn-sm"
                              onClick={() => removeIfThenAnchor(anchor.id)}
                            >
                              移除
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="cp-help">
                      写下 1–2 条你最常遇到的家庭情境，就能把好用的动作变成日常顺手习惯。
                    </p>
                  )}
                </section>

                {/* Collapsible Cadence & Schedule Form (Collapsed by default to keep both columns visually balanced) */}
                <section className="cp-grw-card cp-stack-sm">
                  <button
                    type="button"
                    className="cp-thermo-disclosure-btn"
                    aria-expanded={showScheduleConfig}
                    onClick={() => setShowScheduleConfig((v) => !v)}
                  >
                    <span>
                      {showScheduleConfig
                        ? "− 收起阶段与频次排期配置"
                        : "＋ 调整阶段、频次与开始日期（可选）"}
                    </span>
                    <span className="cp-badge cp-badge-green">
                      {PHASE_OPTIONS.find((p) => p.value === phase)?.label || "起步阶段"} /{" "}
                      {CADENCE_OPTIONS.find((c) => c.value === cadence)?.label || "每日 1 次"}
                    </span>
                  </button>

                  {showScheduleConfig ? (
                    <form className="cp-stack-sm" onSubmit={(e) => void handleSaveAssignment(e)}>
                      {trainingPlan?.assignment?.due_reason ? (
                        <div className="cp-banner cp-banner-info">
                          当前排期：{trainingPlan.assignment.cadence_label ? `${trainingPlan.assignment.cadence_label}，` : ""}
                          {trainingPlan.assignment.due_reason}
                        </div>
                      ) : null}

                      <div className="cp-field">
                        <span className="cp-label">当前所处阶段</span>
                        <div className="cp-stack-sm">
                          {PHASE_OPTIONS.map((opt) => (
                            <label
                              key={opt.value}
                              className={`cp-grw-radio-card${phase === opt.value ? " is-selected" : ""}`}
                            >
                              <input
                                type="radio"
                                name="plan-phase"
                                checked={phase === opt.value}
                                onChange={() => setPhase(opt.value)}
                              />
                              <div className="cp-stack-xs">
                                <strong>{opt.label}</strong>
                                <span className="cp-help">{opt.hint}</span>
                              </div>
                            </label>
                          ))}
                        </div>
                      </div>

                      <div className="cp-grw-form-row">
                        <label className="cp-field">
                          <span className="cp-label">练习频次</span>
                          <select
                            className="cp-select"
                            value={cadence}
                            onChange={(e) => setCadence(e.target.value as TrainingPlanCadence)}
                          >
                            {CADENCE_OPTIONS.map((opt) => (
                              <option key={opt.value} value={opt.value}>
                                {opt.label}
                              </option>
                            ))}
                          </select>
                        </label>

                        <label className="cp-field">
                          <span className="cp-label">方案状态</span>
                          <select
                            className="cp-select"
                            value={planStatus}
                            onChange={(e) => setPlanStatus(e.target.value as TrainingPlanStatus)}
                          >
                            {STATUS_OPTIONS.map((opt) => (
                              <option key={opt.value} value={opt.value}>
                                {opt.label}
                              </option>
                            ))}
                          </select>
                        </label>

                        <label className="cp-field">
                          <span className="cp-label">开始日期</span>
                          <input
                            type="date"
                            className="cp-input"
                            value={startDate}
                            onChange={(e) => setStartDate(e.target.value)}
                            required
                          />
                        </label>
                      </div>

                      <label className="cp-field">
                        <span className="cp-label cp-tabular-nums">
                          本阶段微目标（{goalText.length}/200 字，越具体越容易做到）
                        </span>
                        <textarea
                          className="cp-textarea cp-textarea--compact"
                          maxLength={200}
                          value={goalText}
                          onChange={(e) => setGoalText(e.target.value)}
                          placeholder="例如：这周作业时间先练 3 次「开口前停三秒」，不求满分，先稳住第一句。"
                        />
                      </label>

                      <div>
                        <button type="submit" className="cp-btn cp-btn-primary" disabled={savingAssignment}>
                          {savingAssignment ? "保存中…" : "保存 4 周练习节奏"}
                        </button>
                      </div>

                      {planMessage ? (
                        <p className="cp-help cp-copy-success" role="status">
                          {planMessage}
                        </p>
                      ) : null}
                    </form>
                  ) : null}
                </section>
              </div>

              {/* Right Column: This Week's 1-3 Companion Card Slots + Quiet Sample Preview */}
              <div className="cp-stack">
                {highRiskSupportFirst ? (
                  <div className="cp-banner-safety" role="status">
                    <h3>安全优先期间，先把节奏放慢</h3>
                    <p>
                      当前处于优先支持状态，已自动收起方案进阶推荐。请先照顾好自己与孩子，日常记录随时可用，遇紧急情况请直接拨打官方求助热线。
                    </p>
                    <div>
                      <AppLink className="cp-btn cp-btn-danger cp-btn-sm" to="/emergency">
                        打开紧急求助（12356 / 120 / 110 / 12338）
                      </AppLink>
                    </div>
                  </div>
                ) : (
                  <>
                    {/* 1-3 Weekly Companion Card Slots */}
                    <section className="cp-grw-card" aria-labelledby="weekly-slots-heading">
                      <div className="cp-row-between">
                        <div>
                          <h3 id="weekly-slots-heading">本周陪练卡片</h3>
                          <p className="cp-help cp-meta-offset cp-tabular-nums">
                            挑 1–3 张最顺手的小练习放在手边（已选 {activeWeeklyCards.length} / 3 张）
                          </p>
                        </div>
                        <button
                          type="button"
                          className="cp-btn cp-btn-outline cp-btn-sm"
                          aria-expanded={showCardPicker}
                          onClick={() => setShowCardPicker((v) => !v)}
                        >
                          {showCardPicker ? "收起卡片库" : "+ 挑选卡片"}
                        </button>
                      </div>

                      {activeWeeklyCards.length > 0 ? (
                        <div className="cp-grw-slot-list">
                          {activeWeeklyCards.map((card, idx) => (
                            <div key={card.id} className="cp-grw-slot-row">
                              <span className="cp-grw-slot-index cp-tabular-nums">0{idx + 1}</span>
                              <div className="cp-grw-slot-main">
                                <strong>{card.user_facing_title || card.title}</strong>
                                <span className="cp-help">
                                  {card.duration_minutes ? `约 ${card.duration_minutes} 分钟` : "轻练习"}
                                  {card.suitable_scene ? `，适用：${card.suitable_scene}` : ""}
                                </span>
                              </div>
                              <div className="cp-row cp-row-tight">
                                <AppLink
                                  className="cp-btn cp-btn-secondary cp-btn-sm"
                                  to={`/companion/training?card_id=${encodeURIComponent(card.id)}`}
                                >
                                  去练习
                                </AppLink>
                                <button
                                  type="button"
                                  className="cp-btn cp-btn-ghost cp-btn-sm"
                                  onClick={() => toggleSelectedCard(card.id)}
                                >
                                  移出
                                </button>
                              </div>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <div className="cp-grw-subcard--accent cp-stack-sm">
                          <p className="cp-copy-soft">
                            {validOverviewScenes.length > 0
                              ? `结合你近期常遇到的「${validOverviewScenes[0][0]}」，可以先试下面这组 1–3 分钟起手卡：`
                              : "不必等做完测评，现在就可以先放 1–3 张顺手的短练习到本周清单里："}
                          </p>
                          {suggestedWeeklyCards.length > 0 ? (
                            <>
                              <div className="cp-row cp-row-tight">
                                {suggestedWeeklyCards.map((card) => (
                                  <AppLink
                                    key={card.id}
                                    className="cp-btn cp-btn-outline cp-btn-sm"
                                    to={`/companion/training?card_id=${encodeURIComponent(card.id)}`}
                                  >
                                    {card.user_facing_title || card.title}
                                  </AppLink>
                                ))}
                              </div>
                              <div>
                                <button
                                  type="button"
                                  className="cp-btn cp-btn-secondary cp-btn-sm"
                                  onClick={handleAdoptSuggestedCards}
                                >
                                  一键填入本周 3 张槽位
                                </button>
                              </div>
                            </>
                          ) : null}
                        </div>
                      )}

                      {showCardPicker ? (
                        <div className="cp-grw-picker-drawer cp-stack-sm">
                          <input
                            type="search"
                            className="cp-input"
                            value={cardSearch}
                            onChange={(e) => setCardSearch(e.target.value)}
                            placeholder="搜索练习卡名称或场景（如：作业、呼吸、停三秒）"
                            aria-label="搜索练习卡"
                          />
                          <div className="cp-grw-picker-list">
                            {filteredCatalogCards.map((card) => {
                              const picked = planAnchors.selectedCardIds.includes(card.id);
                              const disabled = !picked && planAnchors.selectedCardIds.length >= 3;
                              return (
                                <div key={card.id} className="cp-grw-picker-row">
                                  <div className="cp-grw-slot-main">
                                    <strong>{card.user_facing_title || card.title}</strong>
                                    <span className="cp-help">
                                      {card.duration_minutes ? `约 ${card.duration_minutes} 分钟` : "轻练习"}
                                      {card.suitable_scene ? `，${card.suitable_scene}` : ""}
                                    </span>
                                  </div>
                                  <button
                                    type="button"
                                    className={`cp-btn cp-btn-sm ${picked ? "cp-btn-primary" : "cp-btn-outline"}`}
                                    disabled={disabled}
                                    onClick={() => toggleSelectedCard(card.id)}
                                  >
                                    {picked ? "已选" : "加入"}
                                  </button>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      ) : null}
                    </section>

                    {/* Weekly Companion Goals Card (/api/goals -> /companion/diary?goal_id=) */}
                    <section className="cp-grw-card cp-grw-goals-card cp-stack-sm" aria-labelledby="weekly-goals-heading">
                      {!highRiskSupportFirst ? (
                        <GentleReleaseParticles triggerSeq={goalReleaseSeq} tone="celadon" />
                      ) : null}
                      <div className="cp-row-between">
                        <div>
                          <h3 id="weekly-goals-heading">本周陪伴小目标</h3>
                          <p className="cp-help cp-meta-offset">
                            定一条极小、可做到的目标，写日记时可直接关联追踪。
                          </p>
                        </div>
                        <span className="cp-help cp-tabular-nums">{myGoals.length} 条</span>
                      </div>

                      <form className="cp-stack-sm" onSubmit={(e) => void handleCreateGoal(e)}>
                        <div className="cp-pills">
                          {DIARY_SCENE_OPTIONS.map((sc) => (
                            <button
                              key={`goal-sc-${sc}`}
                              type="button"
                              className={`cp-pill cp-pill--compact${newGoalScene === sc ? " is-active" : ""}`}
                              aria-pressed={newGoalScene === sc}
                              onClick={() => setNewGoalScene(sc)}
                            >
                              {sc}
                            </button>
                          ))}
                        </div>
                        <div className="cp-grw-goal-input-row">
                          <input
                            type="text"
                            maxLength={140}
                            className="cp-input"
                            value={newGoalText}
                            onChange={(e) => {
                              setNewGoalText(e.target.value);
                              setGoalNotice("");
                            }}
                            placeholder="例如：这周催作业前先停三秒，把第一句话说短一点"
                            aria-label="写一条本周陪伴小目标"
                          />
                          <button
                            type="submit"
                            className="cp-btn cp-btn-secondary cp-btn-sm"
                            disabled={savingGoal}
                          >
                            {savingGoal ? "保存中…" : "保存目标"}
                          </button>
                        </div>
                      </form>

                      {goalNotice ? (
                        <p className="cp-help cp-copy-success" role="status">
                          {goalNotice}
                        </p>
                      ) : null}

                      {myGoals.length > 0 ? (
                        <div className="cp-grw-hairline-list">
                          {myGoals.slice(0, 4).map((g) => (
                            <div key={g.id} className="cp-grw-goal-row">
                              <div className="cp-stack-xs">
                                <span className="cp-grw-tag">{g.scene}</span>
                                <p className="cp-copy-soft cp-copy-flush">{g.smart_goal}</p>
                              </div>
                              <AppLink
                                to={`/companion/diary?goal_id=${encodeURIComponent(g.id)}`}
                                className="cp-text-link cp-meta-nowrap"
                              >
                                带着目标记一件事 →
                              </AppLink>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <p className="cp-help">还没有设本周目标，选个常见场景写一句就行。</p>
                      )}
                    </section>

                    {/* System-Matched Cards (only shown when plan_items exist) */}
                    {trainingPlan && trainingPlan.plan_items.length > 0 ? (
                      <section className="cp-grw-card">
                        <h3>结合近期记录与测评的匹配卡片</h3>
                        <div className="cp-stack-sm">
                          {trainingPlan.plan_items.slice(0, 3).map((item, idx) => (
                            <div key={idx} className="cp-grw-subcard">
                              <div className="cp-trn-cat-title">
                                {item.source_type === "profile_cluster" ? "结合近期记录" : "结合测评维度"}：
                                {item.source_worksheet_title || "近期观察"}
                              </div>
                              <p className="cp-copy-soft">{item.reason}</p>
                              <div className="cp-row cp-row-tight">
                                {item.cards.map((card) => {
                                  const picked = planAnchors.selectedCardIds.includes(card.id);
                                  return (
                                    <div key={card.id} className="cp-row cp-row-tight">
                                      <AppLink
                                        className="cp-btn cp-btn-outline cp-btn-sm"
                                        to={`/companion/training?card_id=${encodeURIComponent(card.id)}`}
                                      >
                                        {card.title}
                                        {card.recently_completed ? "（近期已练）" : ""}
                                      </AppLink>
                                      {!picked && planAnchors.selectedCardIds.length < 3 ? (
                                        <button
                                          type="button"
                                          className="cp-btn cp-btn-ghost cp-btn-sm"
                                          onClick={() => toggleSelectedCard(card.id)}
                                        >
                                          + 放进本周
                                        </button>
                                      ) : null}
                                    </div>
                                  );
                                })}
                              </div>
                            </div>
                          ))}
                        </div>
                      </section>
                    ) : null}

                    {/* Active Commerce Block ONLY when commerceEnabled === true */}
                    {commerceEnabled ? (
                      <section className="cp-grw-card">
                        <h3>我的有效方案与权益</h3>
                        {entitlements.length > 0 ? (
                          <div className="cp-stack-sm">
                            {entitlements.map((ent) => (
                              <div key={ent.id} className="cp-grw-subcard--accent cp-row-between">
                                <strong>{ENTITLEMENT_LABELS[ent.entitlement_type] || ent.entitlement_type}</strong>
                                <span className="cp-grw-tag cp-tabular-nums">
                                  {ent.ends_at ? `有效至 ${formatShortDate(ent.ends_at)}` : "长期有效"}
                                </span>
                              </div>
                            ))}
                          </div>
                        ) : null}
                        {hasPricedOnSaleSku ? (
                          <div className="cp-stack-sm">
                            {skus
                              .filter((sku) => sku.on_sale && typeof sku.price_fen === "number" && sku.price_fen > 0)
                              .map((sku) => (
                                <div key={sku.id} className="cp-grw-subcard">
                                  <div className="cp-row-between">
                                    <strong>{sku.name}</strong>
                                    <span className="cp-grw-tag cp-grw-tag--warm cp-tabular-nums">
                                      ¥{(Number(sku.price_fen) / 100).toFixed(0)}
                                    </span>
                                  </div>
                                  <span className="cp-help">
                                    包含内容：
                                    {sku.entitlements
                                      .map((e) => ENTITLEMENT_LABELS[e.type] || e.type)
                                      .join("、")}
                                  </span>
                                </div>
                              ))}
                          </div>
                        ) : null}
                        <div>
                          <AppLink className="cp-btn cp-btn-secondary cp-btn-sm" to="/h5/checkout">
                            查看模式图谱样张
                          </AppLink>
                        </div>
                      </section>
                    ) : (
                      /* Quiet non-commercial sample preview strip when COMMERCE_ENABLED=0 */
                      <section className="cp-grw-sample-strip">
                        <div className="cp-stack-xs">
                          <strong>模式图谱样张参考</strong>
                          <p className="cp-help">
                            连续记录满 {deepDeepenedThreshold} 条后可生成完整的个人压力模式图谱，也可以先浏览一份匿名样张。
                          </p>
                        </div>
                        <AppLink className="cp-btn cp-btn-outline cp-btn-sm" to="/h5/checkout">
                          查看样张 →
                        </AppLink>
                      </section>
                    )}
                  </>
                )}
              </div>
            </div>
          </section>
        ) : null}
        {/* TAB 5: L0 Supportive Self-Review & Reflection Letter (/api/supportive-review + T-02) */}
        {activeTab === "review" ? (
          <SupportiveSelfReviewTab
            userRole={String(user?.role || "").toLowerCase()}
            onRiskChange={setSelfReviewHighRisk}
          />
        ) : null}
      </div>
    </CompanionShell>
  );
}

export const CompanionGrowthView = CompanionGrowthPage;
export default CompanionGrowthPage;
