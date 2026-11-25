// Author: Antigravity | Date: 2026-11-24 | Tool created by Antigravity
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { AppLink, navigate, useLocationState } from "../../router";
import { isLoggedIn } from "../../services/authState";
import {
  createCommerceOrder,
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
  mockPayOrder,
  saveTrainingPlanAssignment,
  type CommerceSku,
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
import { CompanionMediaStrip } from "../../components/CompanionMediaStrip";
import { DomainApiError } from "../../services/domains/httpClient";

type GrowthTab = "overview" | "weekly" | "deep" | "plan";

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
  four_week_plan: "4 周安心陪伴方案",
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

function todayIsoDate(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function getMondayIso(offsetWeeks = 0): string {
  const now = new Date();
  const day = now.getDay(); // 0=Sun..6=Sat
  const diffToMonday = day === 0 ? -6 : 1 - day;
  const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate() + diffToMonday + offsetWeeks * 7);
  const y = monday.getFullYear();
  const m = String(monday.getMonth() + 1).padStart(2, "0");
  const d = String(monday.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function formatPriceYuan(priceFen: number | null | undefined): string {
  if (typeof priceFen !== "number" || !Number.isFinite(priceFen) || priceFen <= 0) {
    return "暂未定价";
  }
  const yuan = priceFen / 100;
  return Number.isInteger(yuan) ? `¥${yuan}` : `¥${yuan.toFixed(2)}`;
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

function formatShortDate(value?: string | null): string {
  if (!value) return "—";
  return value.slice(0, 10);
}

const SCOPED_CSS = `
.cp-grw {
  display: grid;
  gap: 20px;
  color: var(--cp-ink);
}
.cp-grw-hero {
  background: var(--cp-surface);
  border: 1px solid var(--cp-line);
  border-radius: 18px;
  padding: 24px 26px;
  display: grid;
  gap: 14px;
}
.cp-grw-kicker {
  display: inline-block;
  font-size: 12.5px;
  font-weight: 500;
  color: var(--cp-primary);
  letter-spacing: 0.03em;
}
.cp-grw-hero h1 {
  margin: 6px 0 6px;
  font-family: var(--cp-font-serif, Georgia, serif);
  font-size: clamp(22px, 2.4vw, 28px);
  font-weight: 500;
  line-height: 1.28;
  color: var(--cp-ink);
}
.cp-grw-hero p {
  margin: 0;
  color: var(--cp-muted);
  line-height: 1.65;
  max-width: 780px;
}
.cp-grw-tabs {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
}
.cp-grw-tab {
  min-height: 44px;
  padding: 8px 18px;
  border-radius: 12px;
  border: 1px solid var(--cp-line);
  background: var(--cp-surface);
  color: var(--cp-ink-soft);
  font-size: 14px;
  font-weight: 500;
  cursor: pointer;
}
.cp-grw-tab--active {
  background: var(--cp-soft);
  border-color: var(--cp-primary);
  color: var(--cp-primary);
  font-weight: 600;
}
.cp-grw-grid-4 {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(190px, 1fr));
  gap: 14px;
}
.cp-grw-grid-2 {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 18px;
  align-items: start;
}
.cp-grw-card {
  background: var(--cp-surface);
  border: 1px solid var(--cp-line);
  border-radius: 18px;
  padding: 20px 22px;
  display: grid;
  gap: 12px;
}
.cp-grw-card--accent {
  background: var(--cp-mist);
  border-color: var(--cp-teal-line);
}
.cp-grw-card--warm {
  background: var(--cp-warm-bg);
  border-color: var(--cp-warm-line);
}
.cp-grw-card--danger {
  background: var(--cp-danger-bg);
  border-color: var(--cp-danger-border);
}
.cp-grw-card h2,
.cp-grw-card h3,
.cp-grw-card h4 {
  margin: 0;
  color: var(--cp-primary);
}
.cp-grw-kpi {
  background: var(--cp-surface-pure);
  border: 1px solid var(--cp-line);
  border-radius: 14px;
  padding: 16px;
  display: grid;
  gap: 6px;
}
.cp-grw-kpi__num {
  font-size: 28px;
  font-weight: 800;
  color: var(--cp-primary);
  line-height: 1.15;
}
.cp-grw-tag {
  display: inline-flex;
  align-items: center;
  font-size: 11.5px;
  font-weight: 700;
  padding: 3px 9px;
  border-radius: 999px;
  background: var(--cp-soft);
  color: var(--cp-primary);
}
.cp-grw-tag--warm {
  background: var(--cp-warm-soft);
  color: var(--cp-warm-ink);
}
.cp-grw-tag--muted {
  background: var(--cp-tag-muted-bg);
  color: var(--cp-muted);
}
.cp-grw-btn {
  min-height: 40px;
  padding: 8px 16px;
  border-radius: 10px;
  border: 1px solid var(--cp-primary);
  background: var(--cp-primary);
  color: var(--cp-on-primary);
  font-size: 13.5px;
  font-weight: 700;
  cursor: pointer;
  text-decoration: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
}
.cp-grw-btn:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}
.cp-grw-btn--ghost {
  background: var(--cp-surface-pure);
  color: var(--cp-primary);
  border-color: var(--cp-teal-line);
}
.cp-grw-bar-track {
  height: 10px;
  border-radius: 999px;
  background: var(--cp-tag-muted-bg);
  overflow: hidden;
  position: relative;
}
.cp-grw-bar-fill {
  height: 100%;
  border-radius: 999px;
  background: linear-gradient(90deg, var(--cp-teal-mid), var(--cp-primary));
}
.cp-grw-baseline-ruler {
  position: relative;
  height: 44px;
  border-radius: 12px;
  background: var(--cp-mist);
  border: 1px solid var(--cp-teal-line);
  margin-top: 6px;
}
.cp-grw-baseline-band {
  position: absolute;
  top: 8px;
  bottom: 8px;
  border-radius: 8px;
  background: rgba(35, 102, 110, 0.24);
  border: 1px solid var(--cp-teal-mid);
}
.cp-grw-baseline-median {
  position: absolute;
  top: 4px;
  bottom: 4px;
  width: 4px;
  border-radius: 999px;
  background: var(--cp-primary-deep);
  transform: translateX(-50%);
}
.cp-grw-input,
.cp-grw-select,
.cp-grw-textarea {
  border-radius: 10px;
  border: 1px solid var(--cp-border-strong);
  padding: 9px 12px;
  font-family: inherit;
  font-size: 14px;
  color: var(--cp-ink);
  background: var(--cp-surface-pure);
}
.cp-grw-textarea {
  width: 100%;
  min-height: 88px;
  resize: vertical;
  line-height: 1.6;
}
@media (max-width: 920px) {
  .cp-grw-grid-2 {
    grid-template-columns: 1fr;
  }
}
`;

export function CompanionGrowthPage() {
  const location = useLocationState();
  const params = useMemo(() => new URLSearchParams(location.search), [location.search]);
  const loggedIn = isLoggedIn();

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

  // Plan & Commerce state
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
  const [skus, setSkus] = useState<CommerceSku[]>([]);
  const [entitlements, setEntitlements] = useState<UserEntitlement[]>([]);
  const [unlockingSkuId, setUnlockingSkuId] = useState<string>("");
  const [commerceNotice, setCommerceNotice] = useState("");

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
    if (!loggedIn) return;
    setLoading(true);
    setErrorMessage("");
    try {
      const [
        summaryRes,
        baselineRes,
        effRes,
        deepPreviewRes,
        deepLatestRes,
        planRes,
        skusRes,
        entRes,
      ] = await Promise.all([
        getProgressSummary(rangeKey),
        getPersonalBaseline().catch(() => null),
        getTrainingEffectiveness("30d").catch(() => null),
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

      setCommerceEnabled(Boolean(skusRes.enabled));
      setSkus(Array.isArray(skusRes.items) ? skusRes.items : []);
      setEntitlements(Array.isArray(entRes.items) ? entRes.items : []);
    } catch (error) {
      setErrorMessage(
        error instanceof DomainApiError ? error.message : "成长复盘数据暂时无法加载，请稍后重试。",
      );
    } finally {
      setLoading(false);
    }
  }, [loggedIn, rangeKey]);

  const loadWeeklyBundle = useCallback(async () => {
    if (!loggedIn) return;
    try {
      const [rep, peers] = await Promise.all([
        getWeeklyReport(selectedWeekStart),
        getPeerSceneCounts(selectedWeekStart).catch(() => null),
      ]);
      setWeeklyReport(rep);
      setPeerCounts(peers);
    } catch (error) {
      if (activeTab === "weekly") {
        setErrorMessage(
          error instanceof DomainApiError ? error.message : "本周复盘暂时无法加载。",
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

  // Compliance Iron Rule: compute global support-first safety state
  const highRiskSupportFirst = useMemo(() => {
    if (deepPreview?.show_support_first) return true;
    if (deepReport?.safety?.show_support_first) return true;
    if (weeklyReport?.next_week_support) return true;
    if ((weeklyReport?.profile_trend?.high_risk_count || 0) > 0) return true;
    if (assignmentRiskAlert) return true;
    return false;
  }, [deepPreview, deepReport, weeklyReport, assignmentRiskAlert]);

  const activeEntitlementSet = useMemo(() => {
    const set = new Set<string>();
    for (const item of entitlements) {
      if (item.status === "active") set.add(item.entitlement_type);
    }
    return set;
  }, [entitlements]);

  const handleGenerateDeepReport = async () => {
    if (!loggedIn) return;
    setGeneratingDeep(true);
    setDeepMessage("");
    try {
      const res = await generateDeepReport();
      setDeepReportEnabled(res.enabled);
      setDeepEntitlementRequired(res.entitlementRequired);
      if (res.report) {
        setDeepReport(res.report);
        setDeepMessage("已生成今日近 30 天深度规律报告快照（同一天重复查看直接复用当天快照）。");
      } else if (res.message) {
        setDeepMessage(res.message);
      }
    } catch (error) {
      setDeepMessage(
        error instanceof DomainApiError ? error.message : "生成深度报告失败，请稍后重试。",
      );
    } finally {
      setGeneratingDeep(false);
    }
  };

  const handleImportSeedCardsToPlan = () => {
    if (highRiskSupportFirst) return;
    const seedIds = deepReport?.plan_seed?.card_ids || [];
    if (!seedIds.length) return;
    setSeededCardIds(seedIds);
    const seedHint = `优先复练深度报告合拍卡片：${seedIds.join("、")}`;
    setGoalText((prev) => {
      if (prev.includes(seedIds[0])) return prev;
      const merged = prev.trim() ? `${prev.trim()}；${seedHint}` : seedHint;
      return merged.slice(0, 200);
    });
    setPlanMessage(`已将推荐种子卡（${seedIds.join("、")}）带入下方 4 周方案目标，保存节奏即可生效。`);
    switchTab("plan");
  };

  const handleSaveAssignment = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!loggedIn) return;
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
      if (saved.risk_level === "high") {
        setAssignmentRiskAlert(
          saved.safe_response || {
            title: "先优先照顾好眼下的安全",
            message: "目标文本中出现了需要优先关注的风险信号，建议先联系身边可信赖的人或紧急支持。",
          },
        );
      } else {
        setPlanMessage(`练习节奏已保存：${saved.due_reason || "按自己的步调慢慢练就好。"}`);
      }
      const updatedPlan = await getTrainingPlan().catch(() => null);
      if (updatedPlan) setTrainingPlan(updatedPlan);
    } catch (error) {
      setPlanMessage(
        error instanceof DomainApiError ? error.message : "保存练习节奏失败，请检查日期格式后重试。",
      );
    } finally {
      setSavingAssignment(false);
    }
  };

  const handleMockUnlockSku = async (sku: CommerceSku) => {
    if (highRiskSupportFirst || !commerceEnabled) return;
    setUnlockingSkuId(sku.id);
    setCommerceNotice("");
    const preferredPlatform =
      Array.isArray(sku.platforms) && sku.platforms.length > 0
        ? sku.platforms.includes("pc")
          ? "pc"
          : sku.platforms[0]
        : "pc";
    try {
      const order = await createCommerceOrder(sku.id, preferredPlatform);
      if (order.payment?.provider !== "mock") {
        setCommerceNotice("当前环境未开启测试态模拟支付（mock），网页端暂不发起生产扣款。");
        return;
      }
      const paid = await mockPayOrder(order.order_id);
      const grantedLabels = (paid.entitlements || [])
        .map((e) => ENTITLEMENT_LABELS[e.entitlement_type] || e.entitlement_type)
        .join("、");
      setCommerceNotice(
        `测试环境模拟解锁成功（订单 ${order.order_id}）：已发放 ${grantedLabels || sku.name}。`,
      );
      await loadOverviewAndCore();
    } catch (error) {
      setCommerceNotice(
        error instanceof DomainApiError
          ? error.message
          : "测试态模拟解锁未能完成（生产环境不可用）。",
      );
    } finally {
      setUnlockingSkuId("");
    }
  };

  const worksheetIdFromQuery = useMemo(() => {
    const params = new URLSearchParams(location.search || "");
    return params.get("worksheet_id") || undefined;
  }, [location.search]);

  if (!loggedIn) {
    return (
      <div className="cp-grw">
        <style>{SCOPED_CSS}</style>
        <div className="cp-grw-hero">
          <span className="cp-grw-kicker">个人成长与复盘</span>
          <h1>看见变化、个人情绪基线、周报与 4 周安心陪伴方案</h1>
          <p>
            这里只用你自己的日常情绪记录做纵向对比，不做人群打分与诊断。登录后即可查看 28
            天个人基线、本周同场景同行人数、近 30 天深度规律报告与 4 周陪伴节奏设置。
          </p>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 10 }}>
            <AppLink className="cp-grw-btn" to="/login">
              登录后查看我的成长复盘 →
            </AppLink>
            <AppLink className="cp-grw-btn cp-grw-btn--ghost" to="/companion/library">
              先免登录浏览知识卡与说法库
            </AppLink>
          </div>
        </div>

        <CompanionMediaStrip
          worksheetId={worksheetIdFromQuery}
          allowSwitcher={true}
          kicker="支持性测评与复盘说明短片（免登录可看）"
          fallbackTitle="问卷测什么、不测什么、结果怎么拿来用"
          fallbackDuration="约 75 秒"
          writingPrompt="看完对应说明短片后再看测评结果或复盘趋势，更容易把数字放回日常情境里理解。"
          defaultExpanded={true}
        />
      </div>
    );
  }

  return (
    <div className="cp-grw">
      <style>{SCOPED_CSS}</style>

      {/* High-Risk Support-First Pinned Banner */}
      {highRiskSupportFirst ? (
        <section className="cp-grw-card cp-grw-card--danger" role="alert">
          <div style={{ display: "grid", gap: 8 }}>
            <span className="cp-grw-tag" style={{ background: "var(--cp-danger-soft)", color: "var(--cp-danger-ink)", width: "fit-content" }}>
              安全优先 · 已自动隐藏商业化与权益解锁入口
            </span>
            <h2 style={{ color: "var(--cp-danger-ink)" }}>先照顾好眼下的安全与休息</h2>
            <p style={{ margin: 0, lineHeight: 1.7 }}>
              {deepReport?.sections?.support?.message ||
                assignmentRiskAlert?.message ||
                "近期记录里出现了需要优先照顾自己的信号。请先联系身边可信赖的人、当地紧急服务或线下专业机构；报告和练习计划都可以放一放，随时等你状态稳一点再回看。"}
            </p>
          </div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 10 }}>
            <AppLink className="cp-grw-btn" style={{ background: "var(--cp-danger)", borderColor: "var(--cp-danger)" }} to="/emergency">
              前往紧急支持（永久免费）→
            </AppLink>
            <AppLink className="cp-grw-btn cp-grw-btn--ghost" to="/companion/supervision">
              预约人工督导支持
            </AppLink>
          </div>
        </section>
      ) : null}

      <header className="cp-grw-hero">
        <div>
          <span className="cp-grw-kicker">成长复盘 · 只与昨天的自己比较，不做诊断与常模排名</span>
          <h1>看见变化、周度复盘、30 天深度规律与 4 周方案</h1>
          <p>
            把每一次情绪温度计、亲子记录与训练卡练习沉淀为清晰线索，帮你看清什么时段容易拉紧、哪些小动作最贴合你们家。
          </p>
        </div>

        <nav className="cp-grw-tabs" aria-label="成长复盘模块切换">
          <button
            type="button"
            className={`cp-grw-tab ${activeTab === "overview" ? "cp-grw-tab--active" : ""}`}
            onClick={() => switchTab("overview")}
          >
            看见变化 & 个人基线
          </button>
          <button
            type="button"
            className={`cp-grw-tab ${activeTab === "weekly" ? "cp-grw-tab--active" : ""}`}
            onClick={() => switchTab("weekly")}
          >
            周度复盘 & 同行计数
          </button>
          <button
            type="button"
            className={`cp-grw-tab ${activeTab === "deep" ? "cp-grw-tab--active" : ""}`}
            onClick={() => switchTab("deep")}
          >
            近 30 天深度规律报告
          </button>
          <button
            type="button"
            className={`cp-grw-tab ${activeTab === "plan" ? "cp-grw-tab--active" : ""}`}
            onClick={() => switchTab("plan")}
          >
            4 周安心陪伴方案
          </button>
        </nav>
      </header>

      <CompanionMediaStrip
        worksheetId={worksheetIdFromQuery}
        allowSwitcher={true}
        kicker="量表前置与结果解读短片"
        fallbackTitle="如何看懂自己的测评与成长复盘线索"
        fallbackDuration="约 75 秒"
        writingPrompt="先看短片了解测什么与不测什么，再结合近 28 天自己的节奏挑 1 件小事练习。"
        defaultExpanded={false}
      />

      {errorMessage ? (
        <div className="cp-grw-card cp-grw-card--warm" role="alert">
          <h4>读取提示</h4>
          <p style={{ margin: 0 }}>{errorMessage}</p>
          <div>
            <button type="button" className="cp-grw-btn" onClick={() => void loadOverviewAndCore()}>
              重试加载
            </button>
          </div>
        </div>
      ) : null}

      {loading && !progressSummary ? (
        <div className="cp-grw-card">
          <p style={{ margin: 0 }}>正在汇总你的情绪温度计、打卡与复盘线索…</p>
        </div>
      ) : null}

      {/* TAB 1: Overview & Personal Baseline */}
      {activeTab === "overview" && progressSummary ? (
        <section style={{ display: "grid", gap: 18 }} aria-label="看见变化与个人基线">
          <div className="cp-grw-card cp-grw-card--accent">
            <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", gap: 12 }}>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
                <span className="cp-grw-tag">
                  {STABILITY_LABELS[progressSummary.stability_status] || progressSummary.stability_status}
                </span>
                <span style={{ fontSize: 13, color: "var(--cp-muted)" }}>
                  统计窗口：{progressSummary.start_date} 至 {progressSummary.end_date}
                </span>
              </div>
              <div style={{ display: "flex", gap: 6 }}>
                {(["7d", "14d", "30d"] as ProgressRangeKey[]).map((rk) => (
                  <button
                    key={rk}
                    type="button"
                    className={`cp-grw-btn ${rangeKey === rk ? "" : "cp-grw-btn--ghost"}`}
                    style={{ minHeight: 34, padding: "4px 12px" }}
                    onClick={() => setRangeKey(rk)}
                  >
                    近 {rk.replace("d", "")} 天
                  </button>
                ))}
              </div>
            </div>
            <p style={{ margin: 0, fontSize: 16, fontWeight: 700, lineHeight: 1.6 }}>
              {progressSummary.summary_text}
            </p>
            <p style={{ margin: 0, fontSize: 14, color: "var(--cp-muted)", lineHeight: 1.6 }}>
              建议下一步：{progressSummary.next_action}
            </p>
          </div>

          <div className="cp-grw-grid-4">
            <div className="cp-grw-kpi">
              <span style={{ fontSize: 12.5, color: "var(--cp-muted)" }}>情绪日记</span>
              <span className="cp-grw-kpi__num">{progressSummary.diaries.count} 次</span>
              <span style={{ fontSize: 12.5, color: "var(--cp-muted)" }}>
                高频场景：
                {progressSummary.diaries.frequent_scenes.length
                  ? progressSummary.diaries.frequent_scenes.map(([s, c]) => `${s}(${c})`).join(" · ")
                  : "继续记录后显现"}
              </span>
            </div>
            <div className="cp-grw-kpi">
              <span style={{ fontSize: 12.5, color: "var(--cp-muted)" }}>情绪温度计</span>
              <span className="cp-grw-kpi__num">
                {progressSummary.thermometer.avg !== null ? `${progressSummary.thermometer.avg} 分` : "—"}
              </span>
              <span style={{ fontSize: 12.5, color: "var(--cp-muted)" }}>
                共 {progressSummary.thermometer.count} 次
                {progressSummary.thermometer.min !== null && progressSummary.thermometer.max !== null
                  ? `（${progressSummary.thermometer.min}–${progressSummary.thermometer.max} 分）`
                  : ""}
              </span>
            </div>
            <div className="cp-grw-kpi">
              <span style={{ fontSize: 12.5, color: "var(--cp-muted)" }}>完成训练打卡</span>
              <span className="cp-grw-kpi__num">{progressSummary.checkins.completed_count} 次</span>
              <span style={{ fontSize: 12.5, color: "var(--cp-muted)" }}>
                {progressSummary.checkins.average_emotion_delta !== null
                  ? `练习前后平均变化 ${progressSummary.checkins.average_emotion_delta > 0 ? `+${progressSummary.checkins.average_emotion_delta}` : progressSummary.checkins.average_emotion_delta} 分`
                  : progressSummary.checkins.effectiveness_text}
              </span>
            </div>
            <div className="cp-grw-kpi">
              <span style={{ fontSize: 12.5, color: "var(--cp-muted)" }}>支持性测评</span>
              <span className="cp-grw-kpi__num">{progressSummary.assessment.count} 次</span>
              <span style={{ fontSize: 12.5, color: "var(--cp-muted)" }}>
                {progressSummary.assessment.latest
                  ? `最近：${progressSummary.assessment.latest.title}`
                  : "完成测评后可查看纵向变化"}
              </span>
            </div>
          </div>

          <div className="cp-grw-grid-2">
            {/* B3 Personal Baseline Card */}
            <div className="cp-grw-card">
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                <h3>28 天个人情绪基线</h3>
                <span className="cp-grw-tag">参照物是你自己</span>
              </div>
              {baseline && baseline.available ? (
                <>
                  <p style={{ margin: 0, fontSize: 14, lineHeight: 1.65 }}>
                    近 {baseline.window_days} 天共 {baseline.record_count} 条温度计记录：你的情绪温度中位数为{" "}
                    <strong>{baseline.median} 分</strong>，平时最常落在{" "}
                    <strong>
                      {baseline.q1}–{baseline.q3} 分
                    </strong>
                    （Q1–Q3 四分位带）之间。高于 {baseline.q3} 分时，记得优先先用 3 秒急救卡给自己降降温。
                  </p>
                  <div className="cp-grw-baseline-ruler" aria-label="1到10情绪基线刻度尺">
                    <div
                      className="cp-grw-baseline-band"
                      style={{
                        left: `${Math.max(0, ((baseline.q1 - 1) / 9) * 100)}%`,
                        width: `${Math.max(4, ((baseline.q3 - baseline.q1) / 9) * 100)}%`,
                      }}
                      title={`Q1-Q3 区间：${baseline.q1} - ${baseline.q3} 分`}
                    />
                    <div
                      className="cp-grw-baseline-median"
                      style={{ left: `${((baseline.median - 1) / 9) * 100}%` }}
                      title={`中位数：${baseline.median} 分`}
                    />
                  </div>
                  <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12, color: "var(--cp-muted)" }}>
                    <span>1 分（松弛）</span>
                    <span>Q1={baseline.q1} · 中位数={baseline.median} · Q3={baseline.q3}</span>
                    <span>10 分（紧绷）</span>
                  </div>
                </>
              ) : (
                <>
                  <p style={{ margin: 0, fontSize: 14, lineHeight: 1.65, color: "var(--cp-muted)" }}>
                    个人基线需要「首次记录满 14 天」且「近 28 天至少 6 条情绪温度计记录」后才会呈现，避免样本太少造成误读。
                  </p>
                  {baseline && !baseline.available ? (
                    <div style={{ display: "grid", gap: 10 }}>
                      <div style={{ display: "grid", gap: 4 }}>
                        <div style={{ display: "flex", justifyContent: "space-between", fontSize: 13 }}>
                          <span>记录跨度进度（满 14 天）</span>
                          <span>
                            {Math.max(0, 14 - baseline.need_days)}/14 天
                            {baseline.need_days > 0 ? `（还差 ${baseline.need_days} 天）` : " ✓"}
                          </span>
                        </div>
                        <div className="cp-grw-bar-track">
                          <div
                            className="cp-grw-bar-fill"
                            style={{ width: `${Math.min(100, ((14 - baseline.need_days) / 14) * 100)}%` }}
                          />
                        </div>
                      </div>
                      <div style={{ display: "grid", gap: 4 }}>
                        <div style={{ display: "flex", justifyContent: "space-between", fontSize: 13 }}>
                          <span>近 28 天记录条数（满 6 条）</span>
                          <span>
                            {Math.max(0, 6 - baseline.need_records)}/6 条
                            {baseline.need_records > 0 ? `（还差 ${baseline.need_records} 条）` : " ✓"}
                          </span>
                        </div>
                        <div className="cp-grw-bar-track">
                          <div
                            className="cp-grw-bar-fill"
                            style={{ width: `${Math.min(100, ((6 - baseline.need_records) / 6) * 100)}%` }}
                          />
                        </div>
                      </div>
                    </div>
                  ) : null}
                  <div>
                    <AppLink className="cp-grw-btn cp-grw-btn--ghost" to="/companion/thermometer">
                      去记一次情绪温度计 →
                    </AppLink>
                  </div>
                </>
              )}
            </div>

            {/* Per-card Training Effectiveness */}
            <div className="cp-grw-card">
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                <h3>近 30 天各训练卡实测练习变化</h3>
                <span className="cp-grw-tag cp-grw-tag--muted">仅作个人复盘线索</span>
              </div>
              {effectiveness && effectiveness.per_card_effectiveness.length > 0 ? (
                <div style={{ display: "grid", gap: 10 }}>
                  {effectiveness.per_card_effectiveness.map((item) => {
                    const drop = -item.average_intensity_delta;
                    return (
                      <div
                        key={item.card_id}
                        style={{
                          padding: 12,
                          borderRadius: 12,
                          background: "var(--cp-surface-pure)",
                          border: "1px solid var(--cp-line)",
                          display: "grid",
                          gap: 6,
                        }}
                      >
                        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                          <strong>{item.card_id}</strong>
                          <span className="cp-grw-tag">
                            {drop > 0
                              ? `练完平均降了 ${drop} 分（${item.sample_count} 次）`
                              : drop < 0
                                ? `练完平均升了 ${Math.abs(drop)} 分（${item.sample_count} 次）`
                                : `练完变化不大（${item.sample_count} 次）`}
                          </span>
                        </div>
                        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 12.5, color: "var(--cp-muted)", flexWrap: "wrap", gap: 8 }}>
                          <span>
                            标记“有帮助”占比 {Math.round(item.helpful_rate * 100)}% · {item.sample_note}
                          </span>
                          <AppLink
                            style={{ fontWeight: 700, color: "var(--cp-primary)" }}
                            to={`/companion/training?card=${encodeURIComponent(item.card_id)}`}
                          >
                            再次练习 →
                          </AppLink>
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <p style={{ margin: 0, fontSize: 14, color: "var(--cp-muted)", lineHeight: 1.65 }}>
                  完成几次带“练习前后分数”的训练打卡后，这里会按你的个人记录整理每张卡的温度变化趋势。
                </p>
              )}
            </div>
          </div>

          <p style={{ margin: 0, fontSize: 12.5, color: "var(--cp-muted)" }}>
            说明：{progressSummary.boundary_notice}
          </p>
        </section>
      ) : null}

      {/* TAB 2: Weekly Report & Peer Scene Counts (D1) */}
      {activeTab === "weekly" ? (
        <section style={{ display: "grid", gap: 18 }} aria-label="周度复盘与同行场景计数">
          <div className="cp-grw-card">
            <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", gap: 12 }}>
              <div>
                <h3>周度复盘</h3>
                <p style={{ margin: "4px 0 0", fontSize: 13.5, color: "var(--cp-muted)" }}>
                  {weeklyReport ? `${weeklyReport.week_start} 至 ${weeklyReport.week_end}` : "请选择复盘周期"}
                </p>
              </div>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
                {weekOptions.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    className={`cp-grw-btn ${selectedWeekStart === opt.value ? "" : "cp-grw-btn--ghost"}`}
                    style={{ minHeight: 36, padding: "4px 12px" }}
                    onClick={() => setSelectedWeekStart(opt.value)}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* D1 Peer Scene Counts */}
          <div className="cp-grw-card cp-grw-card--accent">
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
              <h3>同行家长也在练习（匿名群体计数）</h3>
              <span className="cp-grw-tag">隐私保护阈值 N ≥ {peerCounts?.min_n ?? 10}</span>
            </div>
            {peerCounts && peerCounts.items.length > 0 ? (
              <div style={{ display: "flex", flexWrap: "wrap", gap: 10 }}>
                {peerCounts.items.map((item) => (
                  <div
                    key={item.scene}
                    style={{
                      padding: "10px 14px",
                      borderRadius: 12,
                      background: "var(--cp-surface-pure)",
                      border: "1px solid var(--cp-teal-line)",
                      fontSize: 14,
                    }}
                  >
                    本周还有 <strong>{item.n}</strong> 位家长也在练习应对「<strong>{item.scene}</strong>」
                  </div>
                ))}
              </div>
            ) : (
              <p style={{ margin: 0, fontSize: 14, color: "var(--cp-muted)", lineHeight: 1.65 }}>
                你不是一个人在面对家庭里的摩擦。为保护隐私，单场景满 10 位家长同周记录后才会展示匿名同行人数。
              </p>
            )}
          </div>

          {weeklyReport ? (
            <>
              <div className="cp-grw-grid-2">
                <div className="cp-grw-card">
                  <h3>本周高频场景与情绪线索</h3>
                  <div style={{ display: "grid", gap: 8 }}>
                    <div style={{ fontSize: 13.5 }}>
                      <strong>高频场景：</strong>
                      {weeklyReport.frequent_scenes.length
                        ? weeklyReport.frequent_scenes.map(([s, n]) => `${s} (${n}次)`).join("、")
                        : "本周暂无场景日记"}
                    </div>
                    <div style={{ fontSize: 13.5 }}>
                      <strong>高频情绪词：</strong>
                      {weeklyReport.frequent_emotions.length
                        ? weeklyReport.frequent_emotions.map(([e, n]) => `${e} (${n}次)`).join("、")
                        : "本周暂无情绪词记录"}
                    </div>
                    <div style={{ fontSize: 13.5, color: "var(--cp-muted)", lineHeight: 1.6 }}>
                      <strong>温度趋势：</strong>
                      {weeklyReport.thermometer_summary.trend_text}
                      {weeklyReport.thermometer_summary.first_half_median !== null &&
                      weeklyReport.thermometer_summary.second_half_median !== null
                        ? `（前半周中位数 ${weeklyReport.thermometer_summary.first_half_median} 分 → 后半周 ${weeklyReport.thermometer_summary.second_half_median} 分）`
                        : ""}
                    </div>
                  </div>
                </div>

                <div className="cp-grw-card cp-grw-card--warm">
                  <h3>下周微行动建议</h3>
                  <p style={{ margin: 0, fontSize: 14.5, lineHeight: 1.7 }}>
                    {weeklyReport.next_week_suggestion}
                  </p>
                  {weeklyReport.next_week_support ? (
                    <div>
                      <AppLink className="cp-grw-btn" to="/emergency">
                        {weeklyReport.next_week_support.label} →
                      </AppLink>
                    </div>
                  ) : null}
                </div>
              </div>

              <div className="cp-grw-grid-2">
                <div className="cp-grw-card">
                  <h3>本周练习前后配对对比（{weeklyReport.practice_pairs.length} 次）</h3>
                  {weeklyReport.practice_pairs.length > 0 ? (
                    <div style={{ display: "grid", gap: 8 }}>
                      {weeklyReport.practice_pairs.map((pair, idx) => {
                        const diff = pair.after - pair.before;
                        return (
                          <div
                            key={`${pair.card_id}-${idx}`}
                            style={{
                              padding: "10px 12px",
                              borderRadius: 10,
                              background: "var(--cp-surface-pure)",
                              border: "1px solid var(--cp-line)",
                              display: "flex",
                              justifyContent: "space-between",
                              alignItems: "center",
                              gap: 8,
                              flexWrap: "wrap",
                            }}
                          >
                            <div>
                              <strong style={{ fontSize: 14 }}>{pair.title}</strong>
                              <div style={{ fontSize: 12, color: "var(--cp-muted)" }}>
                                {formatShortDate(pair.created_at)}
                              </div>
                            </div>
                            <span
                              className={`cp-grw-tag ${diff > 0 ? "cp-grw-tag--warm" : ""}`}
                            >
                              {pair.before} 分 → {pair.after} 分（{diff < 0 ? `降 ${Math.abs(diff)}` : diff > 0 ? `升 ${diff}` : "持平"}）
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <p style={{ margin: 0, fontSize: 14, color: "var(--cp-muted)" }}>
                      本周暂无带前后分数的打卡配对记录。
                    </p>
                  )}
                </div>

                <div className="cp-grw-card">
                  <h3>本周高强度时刻复盘（Top 3）</h3>
                  {weeklyReport.top_intensity_moments.length > 0 ? (
                    <div style={{ display: "grid", gap: 8 }}>
                      {weeklyReport.top_intensity_moments.map((m, idx) => (
                        <div
                          key={idx}
                          style={{
                            padding: "10px 12px",
                            borderRadius: 10,
                            background: "var(--cp-warm-bg)",
                            border: "1px solid var(--cp-warm-line)",
                            display: "flex",
                            justifyContent: "space-between",
                            alignItems: "center",
                          }}
                        >
                          <div>
                            <strong>{m.scene || "日常互动"}</strong>
                            <div style={{ fontSize: 12, color: "var(--cp-muted)" }}>
                              {formatShortDate(m.event_time)}
                            </div>
                          </div>
                          <span className="cp-grw-tag cp-grw-tag--warm">强度 {m.intensity} 分</span>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p style={{ margin: 0, fontSize: 14, color: "var(--cp-muted)" }}>
                      本周暂无高强度时刻记录，平时记一件事后会自动整理在这里。
                    </p>
                  )}
                </div>
              </div>
            </>
          ) : null}
        </section>
      ) : null}

      {/* TAB 3: 30-Day Deep Pattern Report (B4) */}
      {activeTab === "deep" ? (
        <section style={{ display: "grid", gap: 18 }} aria-label="近 30 天深度规律报告">
          {!deepReportEnabled ? (
            <div className="cp-grw-card cp-grw-card--warm">
              <h3>近 30 天深度规律报告暂未开放</h3>
              <p style={{ margin: 0, lineHeight: 1.65 }}>
                深度规律报告功能暂未开启。你仍可免费使用「看见变化」「28 天个人基线」与「每周复盘」。
              </p>
            </div>
          ) : (
            <>
              <div className="cp-grw-card cp-grw-card--accent">
                <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", gap: 12 }}>
                  <div>
                    <h3>近 30 天深度规律报告（满 8 条记录可生成）</h3>
                    <p style={{ margin: "4px 0 0", fontSize: 13.5, color: "var(--cp-muted)" }}>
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
                    <div className="cp-grw-bar-track">
                      <div
                        className="cp-grw-bar-fill"
                        style={{
                          width: `${Math.min(
                            100,
                            (deepPreview.record_count / Math.max(1, deepPreview.threshold)) * 100,
                          )}%`,
                        }}
                      />
                    </div>

                    {deepPreview.sections_available.length > 0 ? (
                      <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                        <span style={{ fontSize: 13, color: "var(--cp-muted)" }}>当前已满足门槛维度：</span>
                        {deepPreview.sections_available.map((sec) => (
                          <span key={sec} className="cp-grw-tag">
                            {SECTION_LABELS[sec] || sec}
                          </span>
                        ))}
                      </div>
                    ) : null}

                    <div style={{ display: "flex", flexWrap: "wrap", gap: 10, alignItems: "center" }}>
                      {!deepPreview.eligible ? (
                        <AppLink className="cp-grw-btn cp-grw-btn--ghost" to="/companion/diary">
                          还差 {Math.max(0, deepPreview.threshold - deepPreview.record_count)} 条记录，去记一件事 →
                        </AppLink>
                      ) : deepPreview.commerce_enabled && !deepPreview.entitled ? (
                        highRiskSupportFirst ? null : (
                          <button
                            type="button"
                            className="cp-grw-btn"
                            onClick={() => switchTab("plan")}
                          >
                            已达标！前往查看深度报告权益状态 →
                          </button>
                        )
                      ) : (
                        <button
                          type="button"
                          className="cp-grw-btn"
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
                    </div>
                  </>
                ) : null}

                {deepEntitlementRequired && !highRiskSupportFirst ? (
                  <p style={{ margin: 0, fontSize: 13.5, color: "var(--cp-warm-ink)" }}>
                    你已生成过深度报告，需持有有效「近 30 天深度规律报告」权益后回看。可在「4 周安心陪伴方案」标签页查看权益状态。
                  </p>
                ) : null}

                {deepMessage ? (
                  <p style={{ margin: 0, fontSize: 13.5, fontWeight: 600, color: "var(--cp-success-ink)" }}>
                    {deepMessage}
                  </p>
                ) : null}
              </div>

              {deepReport ? (
                <div style={{ display: "grid", gap: 16 }}>
                  <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", gap: 10 }}>
                    <strong style={{ fontSize: 16 }}>
                      报告周期：{deepReport.window.start} 至 {deepReport.window.end}（共 {deepReport.eligibility.records} 条记录）
                    </strong>
                    {!highRiskSupportFirst && (deepReport.plan_seed?.card_ids?.length ?? 0) > 0 ? (
                      <button
                        type="button"
                        className="cp-grw-btn"
                        onClick={handleImportSeedCardsToPlan}
                      >
                        一键将推荐种子卡导入 4 周方案 →
                      </button>
                    ) : null}
                  </div>

                  <div className="cp-grw-grid-2">
                    {/* 1. scene_time */}
                    <div className="cp-grw-card">
                      <h4>1. {SECTION_LABELS.scene_time}</h4>
                      {deepReport.sections.scene_time?.available &&
                      (deepReport.sections.scene_time.cells?.length ?? 0) > 0 ? (
                        <div style={{ display: "grid", gap: 8 }}>
                          {deepReport.sections.scene_time.cells?.map((cell, idx) => (
                            <div
                              key={idx}
                              style={{
                                display: "flex",
                                justifyContent: "space-between",
                                padding: "8px 12px",
                                borderRadius: 10,
                                background: "var(--cp-surface-pure)",
                                border: "1px solid var(--cp-line)",
                                fontSize: 13.5,
                              }}
                            >
                              <span>
                                <strong>{cell.scene}</strong> · {SLOT_LABELS[cell.slot] || cell.slot}
                              </span>
                              <span>
                                {cell.count} 次 · 中位温度 <strong>{cell.median_intensity} 分</strong>
                              </span>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <p style={{ margin: 0, fontSize: 13.5, color: "var(--cp-muted)" }}>
                          {deepReport.sections.scene_time?.reason || "当前样本未达到本节门槛。"}
                        </p>
                      )}
                    </div>

                    {/* 2. scene_words */}
                    <div className="cp-grw-card">
                      <h4>2. {SECTION_LABELS.scene_words}</h4>
                      {deepReport.sections.scene_words?.available &&
                      (deepReport.sections.scene_words.items?.length ?? 0) > 0 ? (
                        <div style={{ display: "grid", gap: 8 }}>
                          {deepReport.sections.scene_words.items?.map((item, idx) => (
                            <div
                              key={idx}
                              style={{
                                padding: "8px 12px",
                                borderRadius: 10,
                                background: "var(--cp-surface-pure)",
                                border: "1px solid var(--cp-line)",
                                fontSize: 13.5,
                              }}
                            >
                              <strong>{item.scene}</strong>：{item.top_emotions.join("、") || "暂无高频词"}
                              {item.median_intensity !== null ? `（温度中位数 ${item.median_intensity} 分）` : ""}
                            </div>
                          ))}
                        </div>
                      ) : (
                        <p style={{ margin: 0, fontSize: 13.5, color: "var(--cp-muted)" }}>
                          {deepReport.sections.scene_words?.reason || "当前样本未达到本节门槛。"}
                        </p>
                      )}
                    </div>

                    {/* 3. scene_cards */}
                    <div className="cp-grw-card">
                      <h4>3. {SECTION_LABELS.scene_cards}</h4>
                      {deepReport.sections.scene_cards?.available &&
                      (deepReport.sections.scene_cards.items?.length ?? 0) > 0 ? (
                        <div style={{ display: "grid", gap: 8 }}>
                          {deepReport.sections.scene_cards.items?.map((item, idx) => (
                            <div
                              key={idx}
                              style={{
                                padding: "10px 12px",
                                borderRadius: 10,
                                background: "var(--cp-mist)",
                                border: "1px solid var(--cp-teal-line)",
                                fontSize: 13.5,
                              }}
                            >
                              <div>
                                <strong>{item.scene}</strong> · {item.title}
                              </div>
                              <div style={{ color: "var(--cp-primary)", fontWeight: 700 }}>
                                {formatDropStatement(item.median_drop, item.count)}
                              </div>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <p style={{ margin: 0, fontSize: 13.5, color: "var(--cp-muted)" }}>
                          同一场景下同一张训练卡完成 3 次以上打卡后，会展示该卡的中位温度变化。
                        </p>
                      )}
                    </div>

                    {/* 4. worksheet_compare & 5. vs_previous */}
                    <div style={{ display: "grid", gap: 16 }}>
                      <div className="cp-grw-card">
                        <h4>4. {SECTION_LABELS.worksheet_compare}</h4>
                        {deepReport.sections.worksheet_compare?.available ? (
                          <p style={{ margin: 0, fontSize: 14, lineHeight: 1.65 }}>
                            《{deepReport.sections.worksheet_compare.worksheet_title}》（间隔{" "}
                            {deepReport.sections.worksheet_compare.days_apart} 天）：前{" "}
                            <strong>{deepReport.sections.worksheet_compare.earliest_score}</strong> 分 → 近{" "}
                            <strong>{deepReport.sections.worksheet_compare.latest_score}</strong> 分。
                          </p>
                        ) : (
                          <p style={{ margin: 0, fontSize: 13.5, color: "var(--cp-muted)" }}>
                            {deepReport.sections.worksheet_compare?.reason || "同一份问卷需间隔 14 天完成两次同版本测评。"}
                          </p>
                        )}
                      </div>

                      <div className="cp-grw-card">
                        <h4>5. {SECTION_LABELS.vs_previous}</h4>
                        {deepReport.sections.vs_previous?.available ? (
                          <p style={{ margin: 0, fontSize: 14, lineHeight: 1.65 }}>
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
                          <p style={{ margin: 0, fontSize: 13.5, color: "var(--cp-muted)" }}>
                            {deepReport.sections.vs_previous?.reason || "前 30 天记录满 8 条后可与本周期对比。"}
                          </p>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* 6. own_words */}
                  <div className="cp-grw-card">
                    <h4>6. 给自己的话 · {SECTION_LABELS.own_words}</h4>
                    {deepReport.sections.own_words?.available && deepReport.sections.own_words.by_scene ? (
                      <div style={{ display: "grid", gap: 12 }}>
                        {Object.entries(deepReport.sections.own_words.by_scene).map(([scene, lines]) => (
                          <div
                            key={scene}
                            style={{
                              padding: 12,
                              borderRadius: 12,
                              background: "var(--cp-warm-bg)",
                              border: "1px solid var(--cp-warm-line)",
                              display: "grid",
                              gap: 6,
                            }}
                          >
                            <span className="cp-grw-tag cp-grw-tag--warm" style={{ width: "fit-content" }}>
                              {scene}
                            </span>
                            <ul style={{ margin: 0, paddingLeft: 18, display: "grid", gap: 4, fontSize: 14, lineHeight: 1.65 }}>
                              {lines.slice(0, 5).map((line, i) => (
                                <li key={i}>{line}</li>
                              ))}
                            </ul>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <p style={{ margin: 0, fontSize: 13.5, color: "var(--cp-muted)" }}>
                        暂无可回看的文字原话。
                      </p>
                    )}
                  </div>
                </div>
              ) : null}
            </>
          )}
        </section>
      ) : null}

      {/* TAB 4: 4-Week Companion Plan & Entitlements (B5) */}
      {activeTab === "plan" ? (
        <section style={{ display: "grid", gap: 18 }} aria-label="4 周安心陪伴方案与权益状态">
          <div className="cp-grw-grid-2">
            {/* Plan Assignment Configuration */}
            <form className="cp-grw-card" onSubmit={(e) => void handleSaveAssignment(e)}>
              <h3>配置 4 周安心陪伴节奏</h3>
              {trainingPlan?.assignment?.due_reason ? (
                <div
                  style={{
                    padding: "10px 12px",
                    borderRadius: 10,
                    background: "var(--cp-mist)",
                    border: "1px solid var(--cp-teal-line)",
                    fontSize: 13.5,
                    color: "var(--cp-success-ink)",
                  }}
                >
                  当前排期：{trainingPlan.assignment.cadence_label || ""} · {trainingPlan.assignment.due_reason}
                </div>
              ) : null}

              <div style={{ display: "grid", gap: 8 }}>
                <span style={{ fontSize: 13.5, fontWeight: 700 }}>当前所处阶段</span>
                <div style={{ display: "grid", gap: 8 }}>
                  {PHASE_OPTIONS.map((opt) => (
                    <label
                      key={opt.value}
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: 10,
                        padding: "10px 12px",
                        borderRadius: 10,
                        border: phase === opt.value ? "1.5px solid var(--cp-primary)" : "1px solid var(--cp-border-strong)",
                        background: phase === opt.value ? "var(--cp-mist)" : "var(--cp-surface-pure)",
                        cursor: "pointer",
                      }}
                    >
                      <input
                        type="radio"
                        name="plan-phase"
                        checked={phase === opt.value}
                        onChange={() => setPhase(opt.value)}
                      />
                      <div>
                        <strong style={{ fontSize: 14 }}>{opt.label}</strong>
                        <div style={{ fontSize: 12.5, color: "var(--cp-muted)" }}>
                          {opt.hint}
                        </div>
                      </div>
                    </label>
                  ))}
                </div>
              </div>

              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))", gap: 10 }}>
                <label style={{ display: "grid", gap: 6, fontSize: 13.5, fontWeight: 700 }}>
                  <span>练习频次</span>
                  <select
                    className="cp-grw-select"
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

                <label style={{ display: "grid", gap: 6, fontSize: 13.5, fontWeight: 700 }}>
                  <span>方案状态</span>
                  <select
                    className="cp-grw-select"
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

                <label style={{ display: "grid", gap: 6, fontSize: 13.5, fontWeight: 700 }}>
                  <span>开始日期</span>
                  <input
                    type="date"
                    className="cp-grw-input"
                    value={startDate}
                    onChange={(e) => setStartDate(e.target.value)}
                    required
                  />
                </label>
              </div>

              <label style={{ display: "grid", gap: 6, fontSize: 13.5, fontWeight: 700 }}>
                <span>本阶段微目标（{goalText.length}/200 字，越具体越容易做到）</span>
                <textarea
                  className="cp-grw-textarea"
                  maxLength={200}
                  value={goalText}
                  onChange={(e) => setGoalText(e.target.value)}
                  placeholder="例如：这周作业时间先练 3 次「开口前停三秒」，不求满分，先稳住第一句。"
                />
              </label>

              {seededCardIds.length > 0 && !highRiskSupportFirst ? (
                <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
                  <span style={{ fontSize: 12.5, color: "var(--cp-primary)", fontWeight: 700 }}>
                    来自深度报告的推荐种子卡：
                  </span>
                  {seededCardIds.map((cardId) => (
                    <AppLink
                      key={cardId}
                      className="cp-grw-btn cp-grw-btn--ghost"
                      style={{ minHeight: 32, padding: "4px 10px", fontSize: 12.5 }}
                      to={`/companion/training?card=${encodeURIComponent(cardId)}`}
                    >
                      去练 {cardId} →
                    </AppLink>
                  ))}
                </div>
              ) : null}

              <div>
                <button type="submit" className="cp-grw-btn" disabled={savingAssignment}>
                  {savingAssignment ? "保存中…" : "保存 4 周练习节奏"}
                </button>
              </div>

              {planMessage ? (
                <p style={{ margin: 0, fontSize: 13.5, fontWeight: 600, color: "var(--cp-success-ink)" }}>
                  {planMessage}
                </p>
              ) : null}
            </form>

            {/* Right Column: Entitlements & Test-Mode Mock Unlock (Strict Compliance) */}
            <div style={{ display: "grid", gap: 16 }}>
              <div className="cp-grw-card">
                <h3>我的有效权益状态</h3>
                {entitlements.length > 0 ? (
                  <div style={{ display: "grid", gap: 8 }}>
                    {entitlements.map((ent) => (
                      <div
                        key={ent.id}
                        style={{
                          padding: "10px 12px",
                          borderRadius: 10,
                          background: "var(--cp-mist)",
                          border: "1px solid var(--cp-teal-line)",
                          display: "flex",
                          justifyContent: "space-between",
                          alignItems: "center",
                          gap: 8,
                          flexWrap: "wrap",
                        }}
                      >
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
                  <p style={{ margin: 0, fontSize: 13.5, color: "var(--cp-muted)", lineHeight: 1.65 }}>
                    当前账号暂无已开通的扩展权益。温度计、日记、6 张急救卡、84 张练习卡、64 张双版知识卡、19 篇陪伴故事、186 句说法库与每周复盘均永久免费开放。
                  </p>
                )}

                {highRiskSupportFirst ? (
                  <div
                    style={{
                      padding: "10px 12px",
                      borderRadius: 10,
                      background: "var(--cp-danger-bg)",
                      border: "1px solid var(--cp-danger-border)",
                      fontSize: 13.5,
                      color: "var(--cp-danger-ink)",
                      lineHeight: 1.6,
                    }}
                  >
                    当前处于安全支持优先状态，已自动隐藏所有方案购买与权益解锁入口。请优先照顾好自己与孩子的安全。
                  </div>
                ) : !commerceEnabled || skus.length === 0 ? (
                  <div
                    style={{
                      padding: "10px 12px",
                      borderRadius: 10,
                      background: "var(--cp-surface-soft)",
                      border: "1px solid var(--cp-mist-line)",
                      fontSize: 13.5,
                      color: "var(--cp-muted)",
                      lineHeight: 1.6,
                    }}
                  >
                    当前暂未开放扩展方案，核心陪伴功能均永久免费使用，本站不提供任何外部导流付费链接。
                  </div>
                ) : (
                  <div style={{ display: "grid", gap: 10, paddingTop: 6 }}>
                    <div style={{ fontSize: 12.5, color: "var(--cp-warm-ink)", fontWeight: 700 }}>
                      非生产测试环境：以下按钮仅调用测试态 Mock 支付闭环（无真实扣款）
                    </div>
                    {skus.map((sku) => {
                      const alreadyOwned =
                        sku.entitlements.length > 0 &&
                        sku.entitlements.every((e) => activeEntitlementSet.has(e.type));
                      return (
                        <div
                          key={sku.id}
                          style={{
                            padding: 14,
                            borderRadius: 12,
                            background: "var(--cp-surface-pure)",
                            border: "1px solid var(--cp-line)",
                            display: "grid",
                            gap: 8,
                          }}
                        >
                          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                            <strong>{sku.name}</strong>
                            <span className="cp-grw-tag cp-grw-tag--warm">
                              {formatPriceYuan(sku.price_fen)}
                            </span>
                          </div>
                          <div style={{ fontSize: 12.5, color: "var(--cp-muted)" }}>
                            包含权益：
                            {sku.entitlements
                              .map((e) => ENTITLEMENT_LABELS[e.type] || e.type)
                              .join(" + ")}
                          </div>
                          <div>
                            <button
                              type="button"
                              className="cp-grw-btn"
                              disabled={alreadyOwned || unlockingSkuId === sku.id}
                              onClick={() => void handleMockUnlockSku(sku)}
                            >
                              {alreadyOwned
                                ? "已拥有全部对应权益 ✓"
                                : unlockingSkuId === sku.id
                                  ? "正在模拟解锁…"
                                  : "测试环境模拟解锁权益"}
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                {commerceNotice ? (
                  <p style={{ margin: 0, fontSize: 13.5, fontWeight: 600, color: "var(--cp-success-ink)" }}>
                    {commerceNotice}
                  </p>
                ) : null}
              </div>

              {/* Recommended Training Plan Items */}
              <div className="cp-grw-card">
                <h3>系统为你匹配的练习卡片</h3>
                {trainingPlan && trainingPlan.plan_items.length > 0 ? (
                  <div style={{ display: "grid", gap: 10 }}>
                    {trainingPlan.plan_items.slice(0, 4).map((item, idx) => (
                      <div
                        key={idx}
                        style={{
                          padding: 12,
                          borderRadius: 12,
                          background: "var(--cp-surface-pure)",
                          border: "1px solid var(--cp-line)",
                          display: "grid",
                          gap: 8,
                        }}
                      >
                        <div style={{ fontSize: 13, fontWeight: 700, color: "var(--cp-primary)" }}>
                          {item.source_type === "profile_cluster" ? "画像线索推荐" : "测评维度推荐"} ·{" "}
                          {item.source_worksheet_title || "近期记录"}
                        </div>
                        <p style={{ margin: 0, fontSize: 13.5, lineHeight: 1.6 }}>{item.reason}</p>
                        <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                          {item.cards.map((card) => (
                            <AppLink
                              key={card.id}
                              className="cp-grw-btn cp-grw-btn--ghost"
                              style={{ minHeight: 34, padding: "4px 12px", fontSize: 12.5 }}
                              to={`/companion/training?card=${encodeURIComponent(card.id)}`}
                            >
                              {card.title}
                              {card.recently_completed ? "（近期已练）" : " →"}
                            </AppLink>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p style={{ margin: 0, fontSize: 13.5, color: "var(--cp-muted)", lineHeight: 1.65 }}>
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
  );
}

export const CompanionGrowthView = CompanionGrowthPage;
export default CompanionGrowthPage;
