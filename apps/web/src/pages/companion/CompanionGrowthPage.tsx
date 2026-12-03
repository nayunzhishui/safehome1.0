// Author: Antigravity | Date: 2026-12-02 | Tool created by Antigravity
// 心安处变化与复盘（/companion/growth）：恢复 11.25 原版看见变化、28 天个人基线、周度复盘与同行计数、
// 近 30 天深度规律报告与 4 周心安处陪伴节奏配置；彻底清除测试态模拟解锁，落实商业熔断与诚实筹备态，
// 并支持长图汇总导出、登录态同步、异步竞态守卫与全 --cp-* 语义类（0 内联样式，fw<=600，触控>=44px）。
import React, { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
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
import { listTrainingCards } from "../../services/domains/parentCompanionApi";
import { CompanionShell, triggerQuickCardModal } from "../../components/CompanionShell";
import { DomainApiError } from "../../services/domains/httpClient";

type GrowthTab = "overview" | "weekly" | "deep" | "plan";

interface SuppressionFlag {
  suppressed?: boolean;
  reason?: string;
}

const ALLOWED_TABS: GrowthTab[] = ["overview", "weekly", "deep", "plan"];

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

const PREPARATION_NOTICE =
  "4 周陪伴方案与完整模式图谱即将开放，目前日常记录、练习卡与基础复盘均可直接使用，也可先浏览模式图谱样张。";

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

function formatShortDate(value?: string | null): string {
  if (!value) return "—";
  return value.slice(0, 10);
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
  const [baseline, setBaseline] = useState<PersonalBaselineResponse | null>(null);
  const [effectiveness, setEffectiveness] = useState<TrainingEffectivenessResponse | null>(null);
  const [cardTitleMap, setCardTitleMap] = useState<Record<string, string>>({});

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

  // Weekly state
  const weekOptions = useMemo(
    () => [
      { value: getMondayIso(0), label: "本周" },
      { value: getMondayIso(-1), label: "上周" },
      { value: getMondayIso(-2), label: "前两周" },
    ],
    [],
  );
  const [selectedWeekStart, setSelectedWeekStart] = useState<string>(() => getMondayIso(0));
  const [weeklyReport, setWeeklyReport] = useState<WeeklyReportResponse | null>(null);
  const [peerCounts, setPeerCounts] = useState<PeerSceneCountsResponse | null>(null);

  // Deep report state
  const [deepReportEnabled, setDeepReportEnabled] = useState<boolean>(true);
  const [deepPreview, setDeepPreview] = useState<DeepReportPreview | null>(null);
  const [deepReport, setDeepReport] = useState<DeepReportSnapshot | null>(null);
  const [deepEntitlementRequired, setDeepEntitlementRequired] = useState(false);
  const [generatingDeep, setGeneratingDeep] = useState(false);
  const [deepMessage, setDeepMessage] = useState("");

  // Plan & Commerce state (read-only + strict suppression, zero mock payment)
  const [trainingPlan, setTrainingPlan] = useState<TrainingPlanResponse | null>(null);
  const [phase, setPhase] = useState<TrainingPlanPhase>("start");
  const [cadence, setCadence] = useState<TrainingPlanCadence>("daily");
  const [planStatus, setPlanStatus] = useState<TrainingPlanStatus>("active");
  const [startDate, setStartDate] = useState<string>(() => todayIsoDate());
  const [goalText, setGoalText] = useState<string>("");
  const [seededCardIds, setSeededCardIds] = useState<string[]>([]);
  const [savingAssignment, setSavingAssignment] = useState(false);
  const [planMessage, setPlanMessage] = useState("");

  const [commerceEnabled, setCommerceEnabled] = useState(false);
  const [commerceSuppressedByServer, setCommerceSuppressedByServer] = useState(false);
  const [skus, setSkus] = useState<CommerceSku[]>([]);
  const [entitlements, setEntitlements] = useState<UserEntitlement[]>([]);

  const [exportingImage, setExportingImage] = useState(false);
  const [exportNotice, setExportNotice] = useState("");

  const mountedRef = useRef(true);
  const overviewReqSeqRef = useRef(0);
  const weeklyReqSeqRef = useRef(0);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // Clear per-account state on user change / logout
  useEffect(() => {
    setProgressSummary(null);
    setBaseline(null);
    setEffectiveness(null);
    setWeeklyReport(null);
    setPeerCounts(null);
    setDeepPreview(null);
    setDeepReport(null);
    setDeepEntitlementRequired(false);
    setDeepMessage("");
    setTrainingPlan(null);
    setSeededCardIds([]);
    setPlanMessage("");
    setAssignmentRiskAlert(null);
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

  const loadOverviewAndCore = useCallback(async () => {
    const seq = ++overviewReqSeqRef.current;
    if (!loggedIn) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setErrorMessage("");
    try {
      const [
        summaryRes,
        baselineRes,
        effRes,
        cardsRes,
        deepPreviewRes,
        deepLatestRes,
        planRes,
        skusRes,
        entRes,
      ] = await Promise.all([
        getProgressSummary(rangeKey),
        getPersonalBaseline().catch(() => null),
        getTrainingEffectiveness("30d").catch(() => null),
        listTrainingCards().catch(() => ({ items: [] })),
        getDeepReportPreview().catch(() => ({ enabled: false, preview: null })),
        getLatestDeepReport().catch(() => ({
          enabled: false,
          entitlementRequired: false,
          report: null,
        })),
        getTrainingPlan().catch(() => null),
        getCommerceSkus().catch(() => ({ enabled: false, items: [] })),
        getMyEntitlements().catch(() => ({ enabled: false, items: [] })),
      ]);

      if (!mountedRef.current || seq !== overviewReqSeqRef.current) return;

      const titleMap: Record<string, string> = {};
      for (const c of cardsRes.items || []) {
        const displayTitle = String(c.user_facing_title || c.title || "").trim();
        if (c.id && displayTitle && !isRawInternalCode(displayTitle)) {
          titleMap[c.id] = displayTitle;
        }
      }
      if (Object.keys(titleMap).length > 0) {
        setCardTitleMap(titleMap);
      }

      setProgressSummary(summaryRes);
      setBaseline(baselineRes);
      setEffectiveness(effRes);

      setDeepReportEnabled(deepPreviewRes.enabled);
      setDeepPreview(deepPreviewRes.preview);
      setDeepReport(deepLatestRes.report);
      setDeepEntitlementRequired(deepLatestRes.entitlementRequired);

      if (planRes) {
        setTrainingPlan(planRes);
        if (planRes.assignment) {
          setPhase(planRes.assignment.phase);
          setCadence(planRes.assignment.cadence);
          setPlanStatus(planRes.assignment.status);
          setStartDate(planRes.assignment.start_date || todayIsoDate());
          setGoalText(planRes.assignment.goal_text || "");
        }
      }

      const skusWithSuppression = skusRes as CommerceSkusResponse & {
        commerce_suppression?: SuppressionFlag;
      };
      const previewWithSuppression = deepPreviewRes.preview as
        | (DeepReportPreview & { commerce_suppression?: SuppressionFlag })
        | null;

      setCommerceEnabled(Boolean(skusRes.enabled));
      setCommerceSuppressedByServer(
        Boolean(
          skusWithSuppression?.commerce_suppression?.suppressed ||
            previewWithSuppression?.commerce_suppression?.suppressed,
        ),
      );
      setSkus(Array.isArray(skusRes.items) ? skusRes.items : []);
      setEntitlements(Array.isArray(entRes.items) ? entRes.items : []);
    } catch (error) {
      if (!mountedRef.current || seq !== overviewReqSeqRef.current) return;
      setErrorMessage(
        error instanceof DomainApiError ? error.message : "成长复盘数据暂时无法加载，请稍后重试。",
      );
    } finally {
      if (mountedRef.current && seq === overviewReqSeqRef.current) setLoading(false);
    }
  }, [loggedIn, rangeKey]);

  const loadWeeklyBundle = useCallback(async () => {
    const seq = ++weeklyReqSeqRef.current;
    if (!loggedIn) return;
    try {
      const [rep, peers] = await Promise.all([
        getWeeklyReport(selectedWeekStart),
        getPeerSceneCounts(selectedWeekStart).catch(() => null),
      ]);
      if (!mountedRef.current || seq !== weeklyReqSeqRef.current) return;
      setWeeklyReport(rep);
      setPeerCounts(peers);
    } catch (error) {
      if (!mountedRef.current || seq !== weeklyReqSeqRef.current) return;
      if (activeTab === "weekly") {
        setErrorMessage(
          error instanceof DomainApiError ? error.message : "本周复盘暂时无法加载，请稍后重试。",
        );
      }
    }
  }, [loggedIn, selectedWeekStart, activeTab]);

  useEffect(() => {
    void loadOverviewAndCore();
  }, [loadOverviewAndCore]);

  useEffect(() => {
    void loadWeeklyBundle();
  }, [loadWeeklyBundle]);

  // Compliance Iron Rule: global support-first / commerce suppression state
  const highRiskSupportFirst = useMemo(() => {
    if (commerceSuppressedByServer) return true;
    if (deepPreview?.show_support_first) return true;
    if (deepReport?.safety?.show_support_first) return true;
    if (weeklyReport?.next_week_support) return true;
    if ((weeklyReport?.profile_trend?.high_risk_count || 0) > 0) return true;
    if (assignmentRiskAlert) return true;
    return false;
  }, [commerceSuppressedByServer, deepPreview, deepReport, weeklyReport, assignmentRiskAlert]);

  const hasPricedOnSaleSku = useMemo(
    () =>
      commerceEnabled &&
      skus.some(
        (sku) => sku.on_sale === true && typeof sku.price_fen === "number" && sku.price_fen > 0,
      ),
    [commerceEnabled, skus],
  );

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
        setDeepMessage("已生成今日近 30 天深度规律报告快照（同一天重复查看直接复用当天快照）。");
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
    const seedTitles = seedIds.map((id) => resolveCardTitle(id));
    const seedHint = `优先复练深度报告合拍卡片：${seedTitles.join("、")}`;
    setGoalText((prev) => {
      if (prev.includes(seedTitles[0])) return prev;
      const merged = prev.trim() ? `${prev.trim()}；${seedHint}` : seedHint;
      return merged.slice(0, 200);
    });
    setPlanMessage(`已将推荐练习卡（${seedTitles.join("、")}）带入下方 4 周方案目标，保存节奏即可生效。`);
    switchTab("plan");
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
          lines.push(`高频时段：${cell.scene}（${SLOT_LABELS[cell.slot] || cell.slot}，${cell.count} 次，中位 ${cell.median_intensity} 分）`);
        }
        for (const item of (deepReport.sections.scene_words?.items || []).slice(0, 4)) {
          lines.push(`常见感受：${item.scene} → ${item.top_emotions.join("、")}`);
        }
        for (const card of (deepReport.sections.scene_cards?.items || []).slice(0, 3)) {
          lines.push(`合拍微练习：${card.scene}：${card.title}（${formatDropStatement(card.median_drop, card.count)}）`);
        }
        if (deepReport.sections.vs_previous?.available && deepReport.sections.vs_previous.label) {
          lines.push(`与前 30 天对照：${deepReport.sections.vs_previous.label}`);
        }
      } else if (activeTab === "weekly" && weeklyReport) {
        title = "心安处 周度复盘摘要";
        subtitle = `复盘周期：${weeklyReport.week_start} 至 ${weeklyReport.week_end}`;
        filename = `心安处周度复盘-${weeklyReport.week_start}.png`;
        if (weeklyReport.frequent_scenes.length) {
          lines.push(`高频场景：${weeklyReport.frequent_scenes.map(([s, n]) => `${s}(${n}次)`).join("、")}`);
        }
        if (weeklyReport.frequent_emotions.length) {
          lines.push(`高频感受词：${weeklyReport.frequent_emotions.map(([e, n]) => `${e}(${n}次)`).join("、")}`);
        }
        lines.push(`温度趋势：${weeklyReport.thermometer_summary.trend_text}`);
        lines.push(`下周微行动：${weeklyReport.next_week_suggestion}`);
      } else if (progressSummary) {
        title = `心安处 近 ${rangeKey.replace("d", "")} 天变化概览`;
        subtitle = `统计窗口：${progressSummary.start_date} 至 ${progressSummary.end_date}`;
        lines.push(progressSummary.summary_text);
        lines.push(`记录统计：日记 ${progressSummary.diaries.count} 次，温度计 ${progressSummary.thermometer.count} 次，练习打卡 ${progressSummary.checkins.completed_count} 次`);
        if (baseline && baseline.available) {
          lines.push(`28 天个人基线：中位数 ${baseline.median} 分，常见区间 ${baseline.q1}–${baseline.q3} 分`);
        }
        lines.push(`建议下一步：${progressSummary.next_action}`);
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
    <CompanionShell title="变化与复盘">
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

        <header className="cp-grw-bar">
          <nav className="cp-grw-tabs" aria-label="成长复盘模块切换">
            <button
              type="button"
              className={`cp-grw-tab${activeTab === "overview" ? " cp-grw-tab--active" : ""}`}
              aria-pressed={activeTab === "overview"}
              onClick={() => switchTab("overview")}
            >
              看见变化
            </button>
            <button
              type="button"
              className={`cp-grw-tab${activeTab === "weekly" ? " cp-grw-tab--active" : ""}`}
              aria-pressed={activeTab === "weekly"}
              onClick={() => switchTab("weekly")}
            >
              周度复盘
            </button>
            <button
              type="button"
              className={`cp-grw-tab${activeTab === "deep" ? " cp-grw-tab--active" : ""}`}
              aria-pressed={activeTab === "deep"}
              onClick={() => switchTab("deep")}
            >
              近 30 天规律
            </button>
            <button
              type="button"
              className={`cp-grw-tab${activeTab === "plan" ? " cp-grw-tab--active" : ""}`}
              aria-pressed={activeTab === "plan"}
              onClick={() => switchTab("plan")}
            >
              4 周陪伴节奏
            </button>
          </nav>
          <button
            type="button"
            className="cp-btn cp-btn-ghost cp-btn-sm"
            disabled={exportingImage}
            onClick={handleExportReportLongImage}
          >
            {exportingImage ? "正在生成长图…" : "导出本页复盘长图"}
          </button>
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
                onClick={() => void loadOverviewAndCore()}
              >
                重试加载
              </button>
            </div>
          </div>
        ) : null}

        {loading && !progressSummary ? (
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
                    {STABILITY_LABELS[progressSummary.stability_status] || progressSummary.stability_status}
                  </span>
                  <span className="cp-help">
                    {progressSummary.start_date} 至 {progressSummary.end_date}
                  </span>
                </div>
                <h2 className="cp-grw-synthesis">{progressSummary.summary_text}</h2>
                <p className="cp-grw-next-line">{progressSummary.next_action}</p>
              </div>
              <div className="cp-row cp-row-tight" role="group" aria-label="切换统计窗口">
                {(["7d", "14d", "30d"] as ProgressRangeKey[]).map((rk) => (
                  <button
                    key={rk}
                    type="button"
                    className={`cp-pill${rangeKey === rk ? " is-active" : ""}`}
                    aria-pressed={rangeKey === rk}
                    onClick={() => setRangeKey(rk)}
                  >
                    近 {rk.replace("d", "")} 天
                  </button>
                ))}
              </div>
            </div>

            {/* Borderless 4-Column Typographic Metric Strip */}
            <div className="cp-grw-grid-4">
              <div className="cp-grw-kpi">
                <span className="cp-grw-kpi__label">情绪日记</span>
                <span className="cp-grw-kpi__num">{progressSummary.diaries.count} 次</span>
                <span className="cp-help">
                  {progressSummary.diaries.frequent_scenes.length
                    ? progressSummary.diaries.frequent_scenes.map(([s, c]) => `${s} ${c} 次`).join("，")
                    : "暂无场景记录"}
                </span>
              </div>
              <div className="cp-grw-kpi">
                <span className="cp-grw-kpi__label">情绪温度计</span>
                <span className="cp-grw-kpi__num">
                  {progressSummary.thermometer.avg !== null ? `${progressSummary.thermometer.avg} 分` : "—"}
                </span>
                <span className="cp-help">
                  {progressSummary.thermometer.count > 0
                    ? `共 ${progressSummary.thermometer.count} 次${
                        progressSummary.thermometer.min !== null && progressSummary.thermometer.max !== null
                          ? `（${progressSummary.thermometer.min}–${progressSummary.thermometer.max} 分）`
                          : ""
                      }`
                    : "暂无记录"}
                </span>
              </div>
              <div className="cp-grw-kpi">
                <span className="cp-grw-kpi__label">完成训练打卡</span>
                <span className="cp-grw-kpi__num">{progressSummary.checkins.completed_count} 次</span>
                <span className="cp-help">
                  {progressSummary.checkins.average_emotion_delta !== null
                    ? `练完平均变化 ${progressSummary.checkins.average_emotion_delta > 0 ? `+${progressSummary.checkins.average_emotion_delta}` : progressSummary.checkins.average_emotion_delta} 分`
                    : progressSummary.checkins.effectiveness_text}
                </span>
              </div>
              <div className="cp-grw-kpi">
                <span className="cp-grw-kpi__label">支持性测评</span>
                <span className="cp-grw-kpi__num">{progressSummary.assessment.count} 次</span>
                <span className="cp-help">
                  {progressSummary.assessment.latest
                    ? `最近：${progressSummary.assessment.latest.title}`
                    : "暂无记录"}
                </span>
              </div>
            </div>

            {/* Desktop Asymmetric Two-Column Longitudinal Reflection Canvas */}
            <div className="cp-grw-desktop-grid">
              {/* Left Column: 28-Day Baseline & High-Tension Review */}
              <div className="cp-grw-col">
                <section className="cp-grw-panel">
                  <div className="cp-row-between">
                    <h3>28 天个人情绪基线</h3>
                    <span className="cp-help">只和自己的日常对照</span>
                  </div>
                  {baseline && baseline.available ? (
                    <>
                      <p className="cp-copy-soft">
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
                      <div className="cp-row-between cp-help">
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
                            <div className="cp-row-between cp-help">
                              <span>记录跨度（满 14 天）</span>
                              <span>
                                {Math.max(0, 14 - baseline.need_days)} / 14 天
                              </span>
                            </div>
                            <progress
                              className="cp-grw-progress"
                              value={Math.min(14, Math.max(0, 14 - baseline.need_days))}
                              max={14}
                            />
                          </div>
                          <div className="cp-stack-xs">
                            <div className="cp-row-between cp-help">
                              <span>近 28 天记录（满 6 条）</span>
                              <span>
                                {Math.max(0, 6 - baseline.need_records)} / 6 条
                              </span>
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

                {/* Surface recent high-tension moments directly on desktop overview */}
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
                  {weeklyReport && weeklyReport.top_intensity_moments.length > 0 ? (
                    <div className="cp-grw-hairline-list">
                      {weeklyReport.top_intensity_moments.map((m, idx) => (
                        <div key={idx} className="cp-grw-hairline-row">
                          <div>
                            <strong>{m.scene || "日常互动"}</strong>
                            <div className="cp-help">{formatShortDate(m.event_time)}</div>
                          </div>
                          <span className="cp-grw-delta cp-grw-delta--warm">{m.intensity} / 10</span>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="cp-help">
                      本周暂无高紧绷片段。平时在「记一件事」留下具体画面，会自动汇总到这里。
                    </p>
                  )}
                </section>
              </div>

              {/* Right Column: Card Effectiveness (strictly mapped to Chinese titles!) */}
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
                              <span className="cp-help">
                                尝试 {item.sample_count} 次，感觉有帮助 {Math.round(item.helpful_rate * 100)}%
                              </span>
                            </div>
                            <div className="cp-grw-card-eff-side">
                              <span className={`cp-grw-delta${drop > 0 ? " cp-grw-delta--calm" : drop < 0 ? " cp-grw-delta--warm" : ""}`}>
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
                <p className="cp-help">
                  {weeklyReport ? `${weeklyReport.week_start} 至 ${weeklyReport.week_end}` : "选择复盘周期"}
                </p>
              </div>
              <div className="cp-row cp-row-tight" role="group" aria-label="切换复盘周">
                {weekOptions.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    className={`cp-pill${selectedWeekStart === opt.value ? " is-active" : ""}`}
                    aria-pressed={selectedWeekStart === opt.value}
                    onClick={() => setSelectedWeekStart(opt.value)}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            {peerCounts && peerCounts.items.length > 0 ? (
              <div className="cp-grw-peer-band">
                <span className="cp-grw-status-kicker">本周同行家长</span>
                <div className="cp-row">
                  {peerCounts.items.map((item) => (
                    <div key={item.scene} className="cp-grw-peer-chip">
                      还有 <strong>{item.n}</strong> 位家长同周也在练习应对「<strong>{item.scene}</strong>」
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <p className="cp-help">
                同行提示：为保护隐私，单场景满 {peerCounts?.min_n ?? 10} 位家长同周记录后展示匿名同行人数。
              </p>
            )}

            {weeklyReport ? (
              <div className="cp-grw-desktop-grid">
                <div className="cp-grw-col">
                  <section className="cp-grw-panel">
                    <h3>本周高频场景与温度</h3>
                    <div className="cp-stack-sm">
                      <div className="cp-copy-soft">
                        <strong>高频场景：</strong>
                        {weeklyReport.frequent_scenes.length
                          ? weeklyReport.frequent_scenes.map(([s, n]) => `${s}（${n} 次）`).join("、")
                          : "本周暂无场景记录"}
                      </div>
                      <div className="cp-copy-soft">
                        <strong>常见感受：</strong>
                        {weeklyReport.frequent_emotions.length
                          ? weeklyReport.frequent_emotions.map(([e, n]) => `${e}（${n} 次）`).join("、")
                          : "本周暂无感受词记录"}
                      </div>
                      <div className="cp-copy-soft">
                        <strong>温度走势：</strong>
                        {weeklyReport.thermometer_summary.trend_text}
                        {weeklyReport.thermometer_summary.first_half_median !== null &&
                        weeklyReport.thermometer_summary.second_half_median !== null
                          ? `（前半周中位数 ${weeklyReport.thermometer_summary.first_half_median} 分 → 后半周 ${weeklyReport.thermometer_summary.second_half_median} 分）`
                          : ""}
                      </div>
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
                    <h3>练习前后变化（{weeklyReport.practice_pairs.length} 次）</h3>
                    {weeklyReport.practice_pairs.length > 0 ? (
                      <div className="cp-grw-hairline-list">
                        {weeklyReport.practice_pairs.map((pair, idx) => {
                          const diff = pair.after - pair.before;
                          return (
                            <div key={`${pair.card_id}-${idx}`} className="cp-grw-hairline-row">
                              <div>
                                <strong>{resolveCardTitle(pair.card_id, pair.title)}</strong>
                                <div className="cp-help">{formatShortDate(pair.created_at)}</div>
                              </div>
                              <span className={`cp-grw-delta${diff < 0 ? " cp-grw-delta--calm" : diff > 0 ? " cp-grw-delta--warm" : ""}`}>
                                {pair.before} → {pair.after} 分（
                                {diff < 0 ? `降 ${Math.abs(diff)}` : diff > 0 ? `升 ${diff}` : "持平"}）
                              </span>
                            </div>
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
                          <div key={idx} className="cp-grw-hairline-row">
                            <div>
                              <strong>{m.scene || "日常互动"}</strong>
                              <div className="cp-help">{formatShortDate(m.event_time)}</div>
                            </div>
                            <span className="cp-grw-delta cp-grw-delta--warm">{m.intensity} / 10</span>
                          </div>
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
                  深度规律报告功能暂未开启。你仍可免费使用「看见变化」「28 天个人基线」与「每周复盘」，或先查看模式图谱样张。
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
                      <h3>近 30 天深度规律报告（满 8 条记录可生成）</h3>
                      <p className="cp-help cp-meta-offset">
                        使用中位数刻画个人规律，仅在达到单节样本门槛后呈现，不替代任何临床诊断。
                      </p>
                    </div>
                    {deepPreview ? (
                      <span className="cp-grw-tag">
                        近 30 天记录：{deepPreview.record_count} / {deepPreview.threshold} 条
                      </span>
                    ) : null}
                  </div>

                  {deepPreview ? (
                    <>
                      <progress
                        className="cp-grw-progress"
                        value={Math.min(deepPreview.record_count, Math.max(1, deepPreview.threshold))}
                        max={Math.max(1, deepPreview.threshold)}
                      />

                      {deepPreview.sections_available.length > 0 ? (
                        <div className="cp-row cp-row-tight">
                          <span className="cp-help">当前已满足门槛维度：</span>
                          {deepPreview.sections_available.map((sec) => (
                            <span key={sec} className="cp-grw-tag">
                              {SECTION_LABELS[sec] || sec}
                            </span>
                          ))}
                        </div>
                      ) : null}

                      <div className="cp-row">
                        {!deepPreview.eligible ? (
                          <AppLink className="cp-btn cp-btn-outline cp-btn-sm" to="/companion/diary">
                            还差 {Math.max(0, deepPreview.threshold - deepPreview.record_count)} 条记录，去记一件事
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
                                ? "刷新 / 查看今日深度报告快照"
                                : "一键生成近 30 天深度规律报告"}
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
                    <p className="cp-help">{PREPARATION_NOTICE}</p>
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
                      <strong>
                        报告周期：{deepReport.window.start} 至 {deepReport.window.end}（共{" "}
                        {deepReport.eligibility.records} 条记录）
                      </strong>
                      {!highRiskSupportFirst && (deepReport.plan_seed?.card_ids?.length ?? 0) > 0 ? (
                        <button
                          type="button"
                          className="cp-btn cp-btn-primary cp-btn-sm"
                          onClick={handleImportSeedCardsToPlan}
                        >
                          一键将推荐种子卡导入 4 周方案
                        </button>
                      ) : null}
                    </div>

                    <div className="cp-grw-grid-2">
                      {/* scene_time */}
                      <div className="cp-grw-panel">
                        <h4>{SECTION_LABELS.scene_time}</h4>
                        {deepReport.sections.scene_time?.available &&
                        (deepReport.sections.scene_time.cells?.length ?? 0) > 0 ? (
                          <div className="cp-grw-hairline-list">
                            {deepReport.sections.scene_time.cells?.map((cell, idx) => (
                              <div key={idx} className="cp-grw-hairline-row">
                                <span>
                                  <strong>{cell.scene}</strong>（{SLOT_LABELS[cell.slot] || cell.slot}）
                                </span>
                                <span className="cp-grw-delta cp-grw-delta--warm">
                                  {cell.count} 次，中位 {cell.median_intensity} 分
                                </span>
                              </div>
                            ))}
                          </div>
                        ) : (
                          <p className="cp-help">
                            {deepReport.sections.scene_time?.reason || "当前记录尚未达到本节门槛。"}
                          </p>
                        )}
                      </div>

                      {/* scene_words */}
                      <div className="cp-grw-panel">
                        <h4>{SECTION_LABELS.scene_words}</h4>
                        {deepReport.sections.scene_words?.available &&
                        (deepReport.sections.scene_words.items?.length ?? 0) > 0 ? (
                          <div className="cp-grw-hairline-list">
                            {deepReport.sections.scene_words.items?.map((item, idx) => (
                              <div key={idx} className="cp-grw-hairline-row">
                                <div>
                                  <strong>{item.scene}</strong>：{item.top_emotions.join("、") || "暂无高频词"}
                                  {item.median_intensity !== null ? `（中位 ${item.median_intensity} 分）` : ""}
                                </div>
                              </div>
                            ))}
                          </div>
                        ) : (
                          <p className="cp-help">
                            {deepReport.sections.scene_words?.reason || "当前记录尚未达到本节门槛。"}
                          </p>
                        )}
                      </div>

                      {/* scene_cards */}
                      <div className="cp-grw-panel">
                        <h4>{SECTION_LABELS.scene_cards}</h4>
                        {deepReport.sections.scene_cards?.available &&
                        (deepReport.sections.scene_cards.items?.length ?? 0) > 0 ? (
                          <div className="cp-grw-hairline-list">
                            {deepReport.sections.scene_cards.items?.map((item, idx) => (
                              <div key={idx} className="cp-grw-hairline-row">
                                <div>
                                  <strong>{item.scene}</strong>：{resolveCardTitle((item as { card_id?: string }).card_id, item.title)}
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
                          <h4>{SECTION_LABELS.worksheet_compare}</h4>
                          {deepReport.sections.worksheet_compare?.available ? (
                            <p className="cp-copy-soft">
                              《{deepReport.sections.worksheet_compare.worksheet_title}》（间隔{" "}
                              {deepReport.sections.worksheet_compare.days_apart} 天）：前{" "}
                              <strong>{deepReport.sections.worksheet_compare.earliest_score}</strong> 分 → 近{" "}
                              <strong>{deepReport.sections.worksheet_compare.latest_score}</strong> 分。
                            </p>
                          ) : (
                            <p className="cp-help">
                              {deepReport.sections.worksheet_compare?.reason ||
                                "同一份问卷需间隔 14 天完成两次同版本测评。"}
                            </p>
                          )}
                        </div>

                        <div className="cp-grw-panel">
                          <h4>{SECTION_LABELS.vs_previous}</h4>
                          {deepReport.sections.vs_previous?.available ? (
                            <p className="cp-copy-soft">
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
                              {deepReport.sections.vs_previous?.reason || "前 30 天记录满 8 条后可与本周期对比。"}
                            </p>
                          )}
                        </div>
                      </div>
                    </div>

                    {/* own_words */}
                    <div className="cp-grw-panel">
                      <h4>{SECTION_LABELS.own_words}</h4>
                      {deepReport.sections.own_words?.available && deepReport.sections.own_words.by_scene ? (
                        <div className="cp-stack-sm">
                          {Object.entries(deepReport.sections.own_words.by_scene).map(([scene, lines]) => (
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

        {/* TAB 4: 4-Week Companion Plan & Honest Preparation State */}
        {activeTab === "plan" ? (
          <section className="cp-stack" aria-label="4 周心安处陪伴方案与权益状态">
            <div className="cp-grw-grid-2">
              {/* Plan Assignment Configuration */}
              <form className="cp-grw-card" onSubmit={(e) => void handleSaveAssignment(e)}>
                <h3>配置 4 周心安处陪伴节奏</h3>
                {trainingPlan?.assignment?.due_reason ? (
                  <div className="cp-banner cp-banner-info">
                    当前排期：{trainingPlan.assignment.cadence_label ? `${trainingPlan.assignment.cadence_label}，` : ""}{trainingPlan.assignment.due_reason}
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
                  <span className="cp-label">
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

                {seededCardIds.length > 0 && !highRiskSupportFirst ? (
                  <div className="cp-row cp-row-tight">
                    <span className="cp-label">来自深度报告的推荐练习：</span>
                    {seededCardIds.map((cardId) => (
                      <AppLink
                        key={cardId}
                        className="cp-btn cp-btn-outline cp-btn-sm"
                        to={`/companion/training?card_id=${encodeURIComponent(cardId)}`}
                      >
                        {resolveCardTitle(cardId)}
                      </AppLink>
                    ))}
                  </div>
                ) : null}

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

              {/* Right Column: Entitlements (Strict Safety Suppression & Honest Preparation State) */}
              <div className="cp-stack">
                {highRiskSupportFirst ? (
                  <div className="cp-banner-safety" role="status">
                    <h3>安全优先期间，不展示任何付费或方案推广</h3>
                    <p>
                      当前处于安全冷静期或优先支持状态，已自动隐藏全部付费与方案卡片。请先照顾好自己与孩子，基础记录持续可用，遇紧急情况请直接拨打官方求助热线。
                    </p>
                    <div>
                      <AppLink className="cp-btn cp-btn-danger cp-btn-sm" to="/emergency">
                        打开紧急求助（12356 / 120 / 110 / 12338）
                      </AppLink>
                    </div>
                  </div>
                ) : (
                  <div className="cp-grw-card">
                    <h3>我的有效权益与方案开放状态</h3>
                    {entitlements.length > 0 ? (
                      <div className="cp-stack-sm">
                        {entitlements.map((ent) => (
                          <div key={ent.id} className="cp-grw-subcard cp-grw-subcard--accent cp-row-between">
                            <strong>
                              {ENTITLEMENT_LABELS[ent.entitlement_type] || ent.entitlement_type}
                            </strong>
                            <span className="cp-grw-tag">
                              {ent.ends_at ? `有效至 ${formatShortDate(ent.ends_at)}` : "长期有效 ✓"}
                            </span>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <p className="cp-help">
                        当前账号暂无已开通的扩展权益。温度计、日记、6 张急救卡、84 张练习卡、64 张双版知识卡、19 篇陪伴故事、250 句说法库与每周复盘均可直接开放使用。
                      </p>
                    )}

                    {!hasPricedOnSaleSku ? (
                      <div className="cp-section-divider cp-stack-sm">
                        <p className="cp-copy-soft">{PREPARATION_NOTICE}</p>
                        <div>
                          <AppLink className="cp-btn cp-btn-secondary cp-btn-sm" to="/h5/checkout">
                            查看模式图谱样张
                          </AppLink>
                        </div>
                      </div>
                    ) : (
                      <div className="cp-stack-sm">
                        {skus
                          .filter((sku) => sku.on_sale && typeof sku.price_fen === "number" && sku.price_fen > 0)
                          .map((sku) => (
                            <div key={sku.id} className="cp-grw-subcard">
                              <div className="cp-row-between">
                                <strong>{sku.name}</strong>
                                <span className="cp-grw-tag cp-grw-tag--warm">
                                  ¥{(Number(sku.price_fen) / 100).toFixed(0)}
                                </span>
                              </div>
                              <span className="cp-help">
                                包含权益：
                                {sku.entitlements
                                  .map((e) => ENTITLEMENT_LABELS[e.type] || e.type)
                                  .join(" + ")}
                              </span>
                            </div>
                          ))}
                        <div>
                          <AppLink className="cp-btn cp-btn-secondary cp-btn-sm" to="/h5/checkout">
                            查看模式图谱样张
                          </AppLink>
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {/* Recommended Training Plan Items */}
                <div className="cp-grw-card">
                  <h3>系统为你匹配的练习卡片</h3>
                  {trainingPlan && trainingPlan.plan_items.length > 0 ? (
                    <div className="cp-stack-sm">
                      {trainingPlan.plan_items.slice(0, 4).map((item, idx) => (
                        <div key={idx} className="cp-grw-subcard">
                          <div className="cp-trn-cat-title">
                            {item.source_type === "profile_cluster" ? "结合近期记录" : "结合测评维度"}：{item.source_worksheet_title || "近期记录"}
                          </div>
                          <p className="cp-copy-soft">{item.reason}</p>
                          <div className="cp-row cp-row-tight">
                            {item.cards.map((card) => (
                              <AppLink
                                key={card.id}
                                className="cp-btn cp-btn-outline cp-btn-sm"
                                to={`/companion/training?card_id=${encodeURIComponent(card.id)}`}
                              >
                                {card.title}
                                {card.recently_completed ? "（近期已练）" : ""}
                              </AppLink>
                            ))}
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="cp-help">
                      {trainingPlan?.empty_state?.description ||
                        "完成支持性测评或几次训练打卡后，系统会自动为你匹配更贴合的卡片清单。"}
                    </p>
                  )}
                </div>
              </div>
            </div>
          </section>
        ) : null}
      </div>
    </CompanionShell>
  );
}

export const CompanionGrowthView = CompanionGrowthPage;
export default CompanionGrowthPage;
