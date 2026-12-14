// Author: Antigravity | Date: 2026-12-14 | Tool created by Antigravity
// 个人能力与情境工具台（Stage 16 P16-06 + Astra W08b）：
// 4 大核心能力自选 + 10 工坊中文沉淀度 + 5 档反断签节奏 + 多条 If-Then / Plan B 锚点与三态非惩罚回访 +
// 联动实测管用卡的 1-3 张顺手卡槽 + 轻提醒三态诚实状态条 + 本周陪伴小目标。
import React, { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { AppLink } from "../../router";
import {
  getAuthSessionRevision,
  getToken,
  getUser,
  subscribeAuthSession,
} from "../../services/authState";
import type {
  CommerceSku,
  NotificationConfigResponse,
  TrainingFocusCapability,
  TrainingPlanCadence,
  TrainingPlanPhase,
  TrainingPlanResponse,
  TrainingPlanStatus,
  UserEntitlement,
} from "../../services/domains/growthCommerceApi";
import {
  DIARY_SCENE_OPTIONS,
  getNextLightStep,
  type CompanionGoalRecord,
  type EffectiveCardItem,
  type NextLightStepChildStage,
  type NextLightStepItem,
  type NextLightStepResponse,
  type TrainingCardItem,
} from "../../services/domains/parentCompanionApi";
import { GentleReleaseParticles } from "../CompanionMotionFx";
import {
  InkParticleCanvas,
  InkStampSeal,
  useQuietSafetyMotion,
  type InkParticleCanvasHandle,
} from "../topic/InkWashFx";
import {
  getSyncBudgetNotice,
  STATE_BUDGET_EXCEEDED_MESSAGE,
  subscribeSyncBudgetNotice,
  type CloudSyncStatus,
  type WorkshopMasteryMap,
} from "../topic/perfectionismCloudSync";
import { CHILD_STAGE_STORAGE_KEY, DK09_OFFICIAL_HOTLINES } from "../topic/workshopSeriesData";
import type {
  AnchorReviewStatus,
  UpsertAnchorInput,
  WorkbenchAnchorItem,
} from "./useCapabilityWorkbenchSync";

export interface CapabilityWorkbenchTabProps {
  highRiskSupportFirst: boolean;
  thisWeekStats: { weekCheckins: number; weekDiaries: number; weekThermos: number };
  focusCapability: TrainingFocusCapability;
  onSelectFocusCapability: (cap: TrainingFocusCapability) => void;
  phase: TrainingPlanPhase;
  onChangePhase: (phase: TrainingPlanPhase) => void;
  cadence: TrainingPlanCadence;
  onChangeCadence: (cadence: TrainingPlanCadence) => void;
  planStatus: TrainingPlanStatus;
  onChangePlanStatus: (status: TrainingPlanStatus) => void;
  startDate: string;
  onChangeStartDate: (date: string) => void;
  goalText: string;
  onChangeGoalText: (text: string) => void;
  savingAssignment: boolean;
  planMessage: string;
  onSaveAssignment: (e?: React.FormEvent) => void;
  trainingPlan: TrainingPlanResponse | null;
  notificationConfig: NotificationConfigResponse | null;
  // Cloud synced workbench state
  anchors: WorkbenchAnchorItem[];
  selectedCardIds: string[];
  workshopMastery: WorkshopMasteryMap;
  syncStatus: CloudSyncStatus;
  budgetExceeded?: boolean;
  budgetMessage?: string;
  onUpsertAnchor: (input: UpsertAnchorInput) => { ok: boolean; message?: string };
  onSetAnchorReview: (id: string, status: AnchorReviewStatus) => void;
  onRemoveAnchor: (id: string) => void;
  onSetSelectedCardIds: (ids: string[]) => void;
  onToggleSelectedCard: (cardId: string) => boolean;
  // Cards & Checkin effectiveness
  allCards: TrainingCardItem[];
  effectiveCards: EffectiveCardItem[];
  validOverviewScenes: [string, number][];
  resolveCardTitle: (cardId?: string | null, explicitTitle?: string | null) => string;
  // Goals
  myGoals: CompanionGoalRecord[];
  newGoalScene: string;
  onChangeNewGoalScene: (scene: string) => void;
  newGoalText: string;
  onChangeNewGoalText: (text: string) => void;
  savingGoal: boolean;
  goalNotice: string;
  goalReleaseSeq: number;
  onCreateGoal: (e: React.FormEvent) => void;
  // Commerce
  commerceEnabled: boolean;
  entitlements: UserEntitlement[];
  skus: CommerceSku[];
  hasPricedOnSaleSku: boolean;
  deepDeepenedThreshold: number;
}

interface CapabilitySpec {
  key: TrainingFocusCapability;
  title: string;
  shortHint: string;
  workshops: readonly { key: string; title: string; durationMinutes: number }[];
  recommendedCardIds: readonly string[];
}

const CAPABILITY_SPECS: readonly CapabilitySpec[] = [
  {
    key: "body",
    title: "稳住身体",
    shortHint: "先接住紧绷与睡前打转",
    workshops: [
      { key: "up", title: "先降温，再对自己说", durationMinutes: 3 },
      { key: "bedtime", title: "睡前 90 秒合上今天", durationMinutes: 2 },
    ],
    recommendedCardIds: [
      "three_second_pause",
      "emotion_naming",
      "parent_body_signal_check",
      "breathing_space_3min",
      "pp_six_part_slice",
    ],
  },
  {
    key: "thought",
    title: "看清念头",
    shortHint: "松开自责独白与对比心慌",
    workshops: [
      { key: "referee", title: "内在裁判调音台", durationMinutes: 3 },
      { key: "compare", title: "刷群 60 秒降温断比较", durationMinutes: 3 },
    ],
    recommendedCardIds: [
      "nonjudgmental_response",
      "pp_inner_referee",
      "pp_comparison_cooldown",
      "defusion_noticing_thought",
    ],
  },
  {
    key: "flexibility",
    title: "松动要求",
    shortHint: "给满分规条留出弹性余地",
    workshops: [
      { key: "pie", title: "自我价值饼图", durationMinutes: 4 },
      { key: "experiment", title: "微瑕实验对照尺", durationMinutes: 4 },
      { key: "rule", title: "规则松动与三层拆解", durationMinutes: 4 },
      { key: "handoff", title: "低风险放手分工小约定", durationMinutes: 5 },
    ],
    recommendedCardIds: [
      "one_open_question",
      "pp_safe_micro_experiment",
      "pp_rule_to_guide",
      "pp_value_basket",
      "pp_low_risk_handoff",
    ],
  },
  {
    key: "repair",
    title: "温和修复",
    shortHint: "换下气话并低羞耻修复",
    workshops: [
      { key: "phrases", title: "气话换法翻卡", durationMinutes: 3 },
      { key: "repair", title: "失控后 3 步去羞耻修复", durationMinutes: 4 },
    ],
    recommendedCardIds: [
      "validation_before_advice",
      "pp_conflict_repair_3step",
      "pp_error_three_layers",
      "parent_after_conflict_repair",
    ],
  },
];

const CADENCE_OPTIONS: readonly { value: TrainingPlanCadence; label: string; hint: string }[] = [
  { value: "daily", label: "每日 1 次", hint: "每天挑 1 分钟轻练" },
  { value: "every_other_day", label: "隔日 1 次", hint: "留出间隔不赶进度" },
  { value: "three_per_week", label: "每周 3 次", hint: "一三五按节奏练" },
  { value: "weekly", label: "每周 1 次", hint: "周末温和复盘一次" },
  { value: "as_needed", label: "按需随时", hint: "需要时打开，不设期限" },
];

const PHASE_OPTIONS: readonly { value: TrainingPlanPhase; label: string; hint: string }[] = [
  { value: "start", label: "起步阶段", hint: "从最短 1–3 分钟卡开始建立觉察" },
  { value: "practice", label: "练习阶段", hint: "针对高频场景稳定演练新说法" },
  { value: "consolidate", label: "巩固阶段", hint: "把合拍动作变成日常家庭默契" },
];

const STATUS_OPTIONS: readonly { value: TrainingPlanStatus; label: string }[] = [
  { value: "active", label: "进行中" },
  { value: "paused", label: "暂缓休息" },
  { value: "completed", label: "阶段已完成" },
];

const ANCHOR_REVIEW_OPTIONS: readonly { value: Exclude<AnchorReviewStatus, "">; label: string }[] = [
  { value: "worked", label: "用上了" },
  { value: "adjusted", label: "改顺口点" },
  { value: "not_triggered", label: "这周没遇到" },
];

const DEFAULT_TRIGGER_PRESETS = [
  "晚饭后写作业催不动时",
  "孩子顶嘴或反驳时",
  "睡前催收手机拉扯时",
  "早晨出门磨蹭催不动时",
  "看到班群消息心里一紧时",
] as const;

const DEFAULT_ACTION_PRESETS = [
  "开口前先停三秒",
  "先做 15 秒慢呼气",
  "叫出此刻感受词",
  "把要求缩成第一步",
  "倒扣手机喝口水再开口",
] as const;

const DEFAULT_PLAN_B_PRESETS = [
  "直接说我先去透口气",
  "先放下这题明早再看",
  "请家人先顶五分钟",
  "去洗手间冷水冲手",
] as const;

const ENTITLEMENT_LABELS: Record<string, string> = {
  deep_report: "个人养育压力模式图谱",
  four_week_plan: "个人能力与陪伴方案",
  full_courses: "5 门主题短课完整章节",
};

function safeNonNeg(val: unknown): number {
  if (typeof val === "boolean" || val === null || val === undefined || val === "") return 0;
  const n = Number(val);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : 0;
}

const MASTERY_TIER_PIPS = [
  { key: "l1", label: "入门" },
  { key: "l2", label: "深化" },
  { key: "l3", label: "沉淀" },
] as const;

function readStoredBudgetExceededNotice(userId: string): string {
  if (!userId || typeof window === "undefined") return "";
  try {
    const raw = window.localStorage.getItem(
      `safehome:perfectionism:sync:user:${encodeURIComponent(userId)}`,
    );
    if (!raw) return "";
    const parsed = JSON.parse(raw) as {
      owner_user_id?: string;
      budget_exceeded?: boolean;
      budget_message?: string;
    };
    if (parsed.owner_user_id !== userId || !parsed.budget_exceeded) return "";
    return String(parsed.budget_message || "").trim() || STATE_BUDGET_EXCEEDED_MESSAGE;
  } catch {
    return "";
  }
}

function formatMasteryChinese(map: WorkshopMasteryMap, workshopKey: string): {
  total: number;
  l1: number;
  l2: number;
  l3: number;
  badgeText: string;
  tierText: string;
} {
  const entry = (map && map[workshopKey]) || {};
  const l1 = safeNonNeg(entry.l1);
  const l2 = safeNonNeg(entry.l2);
  const l3 = safeNonNeg(entry.l3);
  const total = Math.max(safeNonNeg(entry.count), l1 + l2 + l3);
  const segs: string[] = [];
  if (l1 > 0) segs.push(`入门 ${l1}`);
  if (l2 > 0) segs.push(`深化 ${l2}`);
  if (l3 > 0) segs.push(`沉淀 ${l3}`);
  return {
    total,
    l1,
    l2,
    l3,
    badgeText: total > 0 ? `已练 ${total} 次` : "轻起步",
    tierText: segs.length > 0 ? segs.join(" / ") : "入门、深化与沉淀均可直接进入",
  };
}

function buildReminderBanner(config: NotificationConfigResponse | null): {
  tone: "muted" | "warm" | "calm";
  badge: string;
  copy: string;
} {
  if (!config || !config.available) {
    return {
      tone: "muted",
      badge: "暂未开通",
      copy: "当前环境未开通订阅提醒，随时回来按自己的节奏记录即可，不会产生任何催促。",
    };
  }
  const consentStatus = String(config.preference?.consent_status || "unknown");
  if (!config.send_enabled) {
    if (consentStatus === "accepted") {
      return {
        tone: "warm",
        badge: "偏好已记下",
        copy: "已记录你的提醒偏好，实际自动推送待上线开启；正式开放前不会打扰你。",
      };
    }
    return {
      tone: "warm",
      badge: "推送待上线",
      copy: "已支持记录提醒偏好，实际推送待上线开启；不开启也不会影响任何练习与复盘。",
    };
  }
  if (consentStatus === "accepted") {
    return {
      tone: "calm",
      badge: "提醒已就绪",
      copy: "订阅提醒已就绪，将在你设定的下一次练习日轻声提醒；随时可改回「按需随时」。",
    };
  }
  if (consentStatus === "banned") {
    return {
      tone: "muted",
      badge: "已关闭推送",
      copy: "订阅提醒已就绪，你目前在微信端关闭了订阅消息；随时可按自己的节奏手动打开。",
    };
  }
  if (consentStatus === "consumed") {
    return {
      tone: "calm",
      badge: "提醒已就绪",
      copy: "订阅提醒已就绪，上次一次性提醒已完成；如需再次接收，可在微信小程序端重新授权。",
    };
  }
  return {
    tone: "calm",
    badge: "提醒已就绪",
    copy: "订阅提醒已就绪；保存练习节奏后，可在微信小程序端按需开启一次性轻提醒。",
  };
}

function formatShortDate(value?: string | null): string {
  if (!value) return "—";
  return value.slice(0, 10);
}

function readLocalChildStage(): NextLightStepChildStage {
  if (typeof window === "undefined") return "all";
  try {
    const raw = String(window.localStorage.getItem(CHILD_STAGE_STORAGE_KEY) || "")
      .trim()
      .toLowerCase();
    if (raw === "preschool" || raw === "primary" || raw === "teen") {
      return raw;
    }
  } catch {
    // ignore storage access issues
  }
  return "all";
}

function resolveNextStepRoute(step: NextLightStepItem): string {
  if (step.kind === "grounding") return "/emergency";
  if (step.kind === "workshop" && step.workshop_key) {
    const tierParam = step.tier ? `&tier=${encodeURIComponent(step.tier)}` : "";
    return `/companion/topic?workshop=${encodeURIComponent(step.workshop_key)}${tierParam}`;
  }
  return step.route || "/companion/training";
}

function formatNextStepKindLabel(step: NextLightStepItem): string {
  if (step.kind === "workshop") {
    if (step.tier === "l3") return "工坊沉淀";
    if (step.tier === "l2") return "工坊深化";
    return "工坊入门";
  }
  if (step.kind === "card") return "顺手微卡";
  return "安全着陆";
}

function formatNextStepCoolingBadge(step: NextLightStepItem): string {
  if (
    typeof step.measured_count !== "number" ||
    step.measured_count <= 0 ||
    typeof step.avg_cooling_delta !== "number" ||
    !Number.isFinite(step.avg_cooling_delta) ||
    step.avg_cooling_delta <= 0
  ) {
    return "";
  }
  return `实测均降 ${Number(step.avg_cooling_delta.toFixed(1))} 分（${step.measured_count} 次）`;
}

export function CapabilityWorkbenchTab(props: CapabilityWorkbenchTabProps) {
  const {
    highRiskSupportFirst,
    thisWeekStats,
    focusCapability,
    onSelectFocusCapability,
    phase,
    onChangePhase,
    cadence,
    onChangeCadence,
    planStatus,
    onChangePlanStatus,
    startDate,
    onChangeStartDate,
    goalText,
    onChangeGoalText,
    savingAssignment,
    planMessage,
    onSaveAssignment,
    trainingPlan,
    notificationConfig,
    anchors,
    selectedCardIds,
    workshopMastery,
    syncStatus,
    budgetExceeded,
    budgetMessage,
    onUpsertAnchor,
    onSetAnchorReview,
    onRemoveAnchor,
    onSetSelectedCardIds,
    onToggleSelectedCard,
    allCards,
    effectiveCards,
    validOverviewScenes,
    resolveCardTitle,
    myGoals,
    newGoalScene,
    onChangeNewGoalScene,
    newGoalText,
    onChangeNewGoalText,
    savingGoal,
    goalNotice,
    goalReleaseSeq,
    onCreateGoal,
    commerceEnabled,
    entitlements,
    skus,
    hasPricedOnSaleSku,
    deepDeepenedThreshold,
  } = props;

  const [editingAnchorId, setEditingAnchorId] = useState("");
  const [anchorTrigger, setAnchorTrigger] = useState("");
  const [anchorAction, setAnchorAction] = useState("");
  const [anchorPlanB, setAnchorPlanB] = useState("");
  const [anchorCardId, setAnchorCardId] = useState("");
  const [anchorNotice, setAnchorNotice] = useState("");
  const [showScheduleConfig, setShowScheduleConfig] = useState(false);
  const [showCardPicker, setShowCardPicker] = useState(false);
  const [cardSearch, setCardSearch] = useState("");
  const [rhythmStamped, setRhythmStamped] = useState(false);
  const [nextLightStep, setNextLightStep] = useState<NextLightStepResponse | null>(null);

  const stageInkRef = useRef<InkParticleCanvasHandle | null>(null);
  const anchorInkRef = useRef<InkParticleCanvasHandle | null>(null);

  const authRevision = useSyncExternalStore(
    subscribeAuthSession,
    getAuthSessionRevision,
    getAuthSessionRevision,
  );
  const activeUserId = useMemo(
    () => (getToken() ? getUser()?.id || "" : ""),
    [authRevision],
  );

  useEffect(() => {
    if (!activeUserId || highRiskSupportFirst) {
      setNextLightStep(null);
      return undefined;
    }
    const controller = new AbortController();
    let cancelled = false;
    getNextLightStep({ child_stage: readLocalChildStage() }, { signal: controller.signal })
      .then((res) => {
        if (!cancelled) setNextLightStep(res);
      })
      .catch(() => {
        if (!cancelled) setNextLightStep(null);
      });
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [activeUserId, highRiskSupportFirst]);
  const liveBudgetNotice = useSyncExternalStore(
    subscribeSyncBudgetNotice,
    () => getSyncBudgetNotice(activeUserId),
    () => "",
  );
  const storedBudgetNotice = useMemo(
    () => (syncStatus === "offline" ? readStoredBudgetExceededNotice(activeUserId) : ""),
    [activeUserId, syncStatus, liveBudgetNotice],
  );
  const resolvedBudgetMessage = useMemo(() => {
    if (budgetExceeded) {
      return String(budgetMessage || "").trim() || STATE_BUDGET_EXCEEDED_MESSAGE;
    }
    if (liveBudgetNotice) return liveBudgetNotice;
    return storedBudgetNotice;
  }, [budgetExceeded, budgetMessage, liveBudgetNotice, storedBudgetNotice]);
  const isBudgetExceeded = Boolean(resolvedBudgetMessage);

  const nextStepQuiet = Boolean(nextLightStep?.quiet_safety_mode);
  const effectiveQuietSafety = highRiskSupportFirst || nextStepQuiet;
  const { motionAllowed, isQuietLocked } = useQuietSafetyMotion(effectiveQuietSafety);

  const activeCapSpec = useMemo(
    () => CAPABILITY_SPECS.find((c) => c.key === focusCapability) || CAPABILITY_SPECS[0],
    [focusCapability],
  );

  const cardsById = useMemo(() => {
    const m = new Map<string, TrainingCardItem>();
    for (const c of allCards) {
      if (c.id) m.set(c.id, c);
    }
    return m;
  }, [allCards]);

  const activeSlots = useMemo(
    () =>
      selectedCardIds.map((id) => {
        const card = cardsById.get(id);
        return {
          id,
          title: resolveCardTitle(id, card?.user_facing_title || card?.title),
          duration: card?.duration_minutes ?? null,
          scene: card?.suitable_scene || "",
        };
      }),
    [selectedCardIds, cardsById, resolveCardTitle],
  );

  // 3 组优先级选卡：我实测降温管用的卡 -> 当前自选能力推荐卡 -> 其他日常微卡
  const groupedPicker = useMemo(() => {
    const q = cardSearch.trim().toLowerCase();
    const matchesSearch = (id: string, title: string, scene?: string, purpose?: string) => {
      if (!q) return true;
      return `${title} ${scene || ""} ${purpose || ""} ${id}`.toLowerCase().includes(q);
    };

    const used = new Set<string>();
    const effectiveList: Array<{ id: string; title: string; badge: string; meta: string }> = [];
    for (const item of effectiveCards) {
      const id = String(item.card_id || "").trim();
      if (!id || used.has(id)) continue;
      const delta =
        item.avg_cooling_delta !== null && item.avg_cooling_delta !== undefined
          ? Number(item.avg_cooling_delta)
          : null;
      const improved = safeNonNeg(item.improved_count);
      const hasPositive = (delta !== null && Number.isFinite(delta) && delta > 0) || improved > 0;
      if (!hasPositive) continue;
      const card = cardsById.get(id);
      const title = resolveCardTitle(id, item.card_title || card?.user_facing_title || card?.title);
      if (!matchesSearch(id, title, card?.suitable_scene, card?.purpose)) continue;
      used.add(id);
      effectiveList.push({
        id,
        title,
        badge:
          delta !== null && Number.isFinite(delta) && delta > 0
            ? `实测均降 ${Number(delta.toFixed(1))} 分`
            : `已稳住 ${improved} 次`,
        meta: card?.duration_minutes ? `约 ${card.duration_minutes} 分钟` : `已练 ${item.completed_count} 次`,
      });
    }

    const capList: Array<{ id: string; title: string; badge: string; meta: string }> = [];
    const capCandidateIds = [
      ...activeCapSpec.recommendedCardIds,
      ...(trainingPlan?.plan_items || []).flatMap((p) => (p.cards || []).map((c) => c.id)),
    ];
    for (const id of capCandidateIds) {
      if (!id || used.has(id) || capList.length >= 6) continue;
      const card = cardsById.get(id);
      if (!card) continue;
      const title = resolveCardTitle(id, card.user_facing_title || card.title);
      if (!matchesSearch(id, title, card.suitable_scene, card.purpose)) continue;
      used.add(id);
      capList.push({
        id,
        title,
        badge: activeCapSpec.title,
        meta: `${card.duration_minutes ? `约 ${card.duration_minutes} 分钟` : "轻练习"}${card.suitable_scene ? `，${card.suitable_scene}` : ""}`,
      });
    }

    const otherList: Array<{ id: string; title: string; badge: string; meta: string }> = [];
    for (const card of allCards) {
      if (!card.id || used.has(card.id)) continue;
      const title = resolveCardTitle(card.id, card.user_facing_title || card.title);
      if (!matchesSearch(card.id, title, card.suitable_scene, card.purpose)) continue;
      used.add(card.id);
      otherList.push({
        id: card.id,
        title,
        badge: "",
        meta: `${card.duration_minutes ? `约 ${card.duration_minutes} 分钟` : "轻练习"}${card.suitable_scene ? `，${card.suitable_scene}` : ""}`,
      });
      if (otherList.length >= 10) break;
    }

    return [
      { key: "effective", title: "我实测降温管用的卡", items: effectiveList },
      { key: "capability", title: `当前「${activeCapSpec.title}」推荐卡`, items: capList },
      { key: "others", title: "其他日常微卡", items: otherList },
    ].filter((g) => g.items.length > 0);
  }, [effectiveCards, activeCapSpec, trainingPlan, allCards, cardsById, cardSearch, resolveCardTitle]);

  const quickFillIds = useMemo(() => {
    const out: string[] = [];
    for (const grp of groupedPicker) {
      for (const item of grp.items) {
        if (!out.includes(item.id)) out.push(item.id);
        if (out.length >= 3) return out;
      }
    }
    return out;
  }, [groupedPicker]);

  const triggerSuggestions = useMemo(() => {
    const fromScenes = validOverviewScenes
      .slice(0, 2)
      .map(([sc]) => `遇到「${sc}」快压不住火时`);
    return Array.from(new Set([...fromScenes, ...DEFAULT_TRIGGER_PRESETS])).slice(0, 6);
  }, [validOverviewScenes]);

  const reminderInfo = useMemo(() => buildReminderBanner(notificationConfig), [notificationConfig]);

  const handleSubmitAnchor = (e: React.FormEvent) => {
    e.preventDefault();
    const res = onUpsertAnchor({
      id: editingAnchorId || undefined,
      trigger: anchorTrigger,
      action: anchorAction,
      plan_b: anchorPlanB,
      cardId: anchorCardId || undefined,
      cadence,
    });
    if (!res.ok) {
      setAnchorNotice(res.message || "请先填好情境与动作。");
      return;
    }
    setEditingAnchorId("");
    setAnchorTrigger("");
    setAnchorAction("");
    setAnchorPlanB("");
    setAnchorCardId("");
    setAnchorNotice(res.message || "已保存这条情境锚点。");
    if (motionAllowed) {
      anchorInkRef.current?.trigger({ kind: "celadon-spark", origin: { x: 0.5, y: 0.35 } });
    }
  };

  const handleSelectCapabilityWithFx = (capKey: TrainingFocusCapability, idx: number) => {
    onSelectFocusCapability(capKey);
    setRhythmStamped(false);
    if (motionAllowed) {
      stageInkRef.current?.trigger({
        kind: "ink-bloom",
        origin: { x: 0.14 + idx * 0.24, y: 0.32 },
      });
    }
  };

  const handleSelectCadenceWithFx = (nextCadence: TrainingPlanCadence, idx: number) => {
    onChangeCadence(nextCadence);
    setRhythmStamped(false);
    if (motionAllowed) {
      stageInkRef.current?.trigger({
        kind: "celadon-spark",
        origin: { x: 0.12 + idx * 0.19, y: 0.72 },
      });
    }
  };

  const handleSaveAssignmentWithSeal = (e?: React.FormEvent) => {
    onSaveAssignment(e);
    setRhythmStamped(true);
    if (motionAllowed) {
      stageInkRef.current?.trigger({ kind: "warm-seal", origin: { x: 0.84, y: 0.84 } });
    }
  };

  const handleSetAnchorReviewWithSeal = (
    item: WorkbenchAnchorItem,
    status: Exclude<AnchorReviewStatus, "">,
  ) => {
    const turningOn = item.review_status !== status;
    onSetAnchorReview(item.id, status);
    if (motionAllowed && turningOn && (status === "worked" || status === "adjusted")) {
      anchorInkRef.current?.trigger({
        kind: status === "worked" ? "warm-seal" : "celadon-spark",
        origin: { x: 0.52, y: 0.72 },
      });
    }
  };

  const handleStartEditAnchor = (item: WorkbenchAnchorItem) => {
    setEditingAnchorId(item.id);
    setAnchorTrigger(item.trigger);
    setAnchorAction(item.action);
    setAnchorPlanB(item.plan_b || "");
    setAnchorCardId(item.cardId || "");
    setAnchorNotice("正在修改这条情境锚点，改顺口后点保存即可同步。");
  };

  const handleCancelEdit = () => {
    setEditingAnchorId("");
    setAnchorTrigger("");
    setAnchorAction("");
    setAnchorPlanB("");
    setAnchorCardId("");
    setAnchorNotice("");
  };

  return (
    <section
      className={`cp-grw-section-stack${isQuietLocked ? " s17-daily-quiet-lock" : ""}`}
      data-quiet-safety={isQuietLocked ? "true" : undefined}
      aria-label="个人能力与情境工具台"
    >
      {/* 413 云端容量上限提示（保留本机脏态不截断） */}
      {isBudgetExceeded ? (
        <div className="cp-banner cp-banner-warn s17-cap-budget-alert" role="alert">
          <div className="cp-stack-xs">
            <strong>云端同步容量已达上限（新改动已稳妥保存在本机）</strong>
            <p className="cp-copy-soft cp-copy-flush">{resolvedBudgetMessage}</p>
          </div>
        </div>
      ) : null}

      {/* 循证下一步轻建议条（登录且安全时呈现；若后端返回 quiet_safety_mode 则立即切换纯白零装饰安全卡） */}
      {nextStepQuiet && !highRiskSupportFirst ? (
        <section
          className="s17-next-step-quiet"
          role="alert"
          aria-label="安全优先提醒"
          data-quiet-safety="true"
        >
          <span className="s17-next-step-quiet-kicker">安全优先</span>
          <h3 className="s17-next-step-quiet-title">先暂停常规练习，把现实安全放在第一位</h3>
          <p className="s17-next-step-quiet-copy">
            {nextLightStep?.message || "先不用做练习。可以去一个安全的地方，找信任的人陪一会儿。"}
          </p>
          <p className="s17-next-step-quiet-grounding">
            {nextLightStep?.primary_step?.rationale_cn ||
              "双脚踩稳，慢慢呼气。如果此刻有人身危险，请立即拨打 110 或 120。"}
          </p>
          <div className="s17-next-step-hotlines" aria-label="官方求助热线">
            {(nextLightStep?.hotlines && nextLightStep.hotlines.length > 0
              ? nextLightStep.hotlines
              : DK09_OFFICIAL_HOTLINES.map((h) => ({ number: h.number, official_name: h.name }))
            ).map((line) => (
              <a
                key={line.number}
                href={`tel:${line.number}`}
                className="s17-next-step-hotline-item"
              >
                <strong className="s17-next-step-hotline-num cp-tabular-nums">{line.number}</strong>
                <span className="s17-next-step-hotline-name">{line.official_name}</span>
              </a>
            ))}
          </div>
          <div>
            <AppLink className="cp-btn cp-btn-danger cp-btn-sm" to="/emergency">
              打开紧急求助
            </AppLink>
          </div>
        </section>
      ) : !effectiveQuietSafety && activeUserId && nextLightStep?.primary_step ? (
        <section className="s17-next-step-bar" aria-label="此刻顺手的一小步">
          <div className="s17-next-step-bar-main">
            <div className="s17-next-step-tags">
              <span className="s17-next-step-kicker">此刻顺手的一小步</span>
              <span className="s17-next-step-kind-pill">
                {formatNextStepKindLabel(nextLightStep.primary_step)}
              </span>
              {formatNextStepCoolingBadge(nextLightStep.primary_step) ? (
                <span className="s17-next-step-cool-pill cp-tabular-nums">
                  {formatNextStepCoolingBadge(nextLightStep.primary_step)}
                </span>
              ) : null}
            </div>
            <div className="s17-next-step-bar-copy">
              <strong>{nextLightStep.primary_step.title}</strong>
              <p className="cp-help cp-copy-flush">{nextLightStep.primary_step.rationale_cn}</p>
            </div>
            {nextLightStep.secondary_steps && nextLightStep.secondary_steps.length > 0 ? (
              <div className="s17-next-step-bar-alts">
                <span className="cp-help">备选：</span>
                {nextLightStep.secondary_steps.slice(0, 2).map((step, idx) => (
                  <AppLink
                    key={`${step.kind}-${step.card_id || step.workshop_key || idx}`}
                    to={resolveNextStepRoute(step)}
                    className="s17-next-step-bar-alt-link"
                  >
                    {step.title}
                  </AppLink>
                ))}
              </div>
            ) : null}
          </div>
          <AppLink
            to={resolveNextStepRoute(nextLightStep.primary_step)}
            className="cp-btn cp-btn-secondary cp-btn-sm s17-next-step-bar-cta"
          >
            去试试这一步 →
          </AppLink>
        </section>
      ) : null}

      {/* 顶部工具台主面板：4 大核心能力自选 + 实时中文工坊沉淀度 + 5 档反断签节奏 */}
      <div className="cp-grw-card cp-cw-stage-card s17-cap-ink-host">
        {!isQuietLocked ? (
          <InkParticleCanvas ref={stageInkRef} quietSafetyMode={effectiveQuietSafety} />
        ) : null}
        <div className="cp-row-between">
          <div className="cp-stack-xs">
            <h3>个人能力与情境工具台</h3>
            <p className="cp-help cp-copy-flush">
              不按死板周次推进，按眼下最想练的能力自选重心与节奏；网页与小程序互通保存。
            </p>
          </div>
          <div className="cp-row cp-row-tight cp-tabular-nums">
            <span className="cp-grw-tag">本周打卡 {thisWeekStats.weekCheckins} 次</span>
            <span className="cp-grw-tag cp-grw-tag--muted">
              本周记录 {thisWeekStats.weekDiaries + thisWeekStats.weekThermos} 条
            </span>
            <span className={`cp-help${isBudgetExceeded ? " s17-cap-sync-warn" : ""}`}>
              {isBudgetExceeded
                ? "本机暂存（待清理同步）"
                : syncStatus === "saving"
                  ? "正在同步…"
                  : syncStatus === "offline"
                    ? "已存本机"
                    : "已同步"}
            </span>
          </div>
        </div>

        {/* 1. 4 大核心能力自选胶囊 */}
        <div className="cp-stack-xs">
          <span className="cp-label">1. 选一个眼下最想照顾的能力方向</span>
          <div className="cp-cw-cap-grid" role="radiogroup" aria-label="选择个人重点练习能力">
            {CAPABILITY_SPECS.map((cap, capIdx) => {
              const active = focusCapability === cap.key;
              return (
                <button
                  key={cap.key}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  className={`cp-cw-cap-card s17-cap-cap-card${active ? " is-active" : ""}`}
                  onClick={() => handleSelectCapabilityWithFx(cap.key, capIdx)}
                >
                  <div className="cp-row-between">
                    <strong className="cp-cw-cap-title">{cap.title}</strong>
                    {active ? <span className="cp-grw-tag">当前重心</span> : null}
                  </div>
                  <span className="cp-help">{cap.shortHint}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* 关联的 2-4 个工坊及其实时直白中文沉淀度（入门 / 深化 / 沉淀 墨滴直达） */}
        {!effectiveQuietSafety ? (
          <div key={focusCapability} className="cp-cw-ws-strip s17-cap-paper-shift">
            <div className="cp-row-between">
              <span className="cp-cw-ws-kicker">
                「{activeCapSpec.title}」关联工坊（点任意阶梯直接进入，进度与松动完美专题实时互通）
              </span>
              <AppLink className="cp-text-link" to="/companion/topic">
                全部 10 套工坊 →
              </AppLink>
            </div>
            <div className="cp-cw-ws-grid">
              {activeCapSpec.workshops.map((ws) => {
                const mastery = formatMasteryChinese(workshopMastery, ws.key);
                const tierCounts = { l1: mastery.l1, l2: mastery.l2, l3: mastery.l3 };
                return (
                  <article key={ws.key} className="cp-cw-ws-card s17-cap-ws-card">
                    <div className="cp-row-between">
                      <AppLink
                        to={`/companion/topic?workshop=${encodeURIComponent(ws.key)}`}
                        className="s17-cap-ws-main-link"
                      >
                        <strong>{ws.title}</strong>
                      </AppLink>
                      <span
                        className={`cp-grw-tag cp-tabular-nums${mastery.total > 0 ? "" : " cp-grw-tag--muted"}`}
                      >
                        {mastery.badgeText}
                      </span>
                    </div>
                    <div className="s17-cap-ws-foot">
                      <span className="cp-help cp-tabular-nums">约 {ws.durationMinutes} 分钟</span>
                      <div className="s17-cap-tier-pips" aria-label={`${ws.title}进阶沉淀入口`}>
                        {MASTERY_TIER_PIPS.map((tier) => {
                          const count = tierCounts[tier.key];
                          const filled = count > 0;
                          return (
                            <AppLink
                              key={tier.key}
                              to={`/companion/topic?workshop=${encodeURIComponent(ws.key)}&tier=${tier.key}`}
                              className={`s17-cap-tier-pip${filled ? " is-filled" : ""}`}
                              aria-label={`进入「${ws.title}」${tier.label}${filled ? `，已练 ${count} 次` : ""}`}
                            >
                              <span className="s17-cap-ink-drop" aria-hidden="true" />
                              <span>{tier.label}</span>
                              {filled ? <span className="s17-cap-tier-num cp-tabular-nums">{count}</span> : null}
                            </AppLink>
                          );
                        })}
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          </div>
        ) : null}

        {/* 2. 5 档练习节奏自选 + 反断签温和提示 + 一键保存 */}
        <div className="cp-cw-cadence-block">
          <div className="cp-row-between">
            <span className="cp-label">2. 挑一个不添压力的练习节奏</span>
            <span className="cp-help">偶尔停几天，之前攒下的手感也都还在（不设连胜与断签惩罚）</span>
          </div>
          <div className="cp-cw-cadence-pills" role="radiogroup" aria-label="选择练习节奏">
            {CADENCE_OPTIONS.map((opt, optIdx) => {
              const active = cadence === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  className={`cp-cw-cadence-btn s17-cap-cadence-btn${active ? " is-active" : ""}`}
                  onClick={() => handleSelectCadenceWithFx(opt.value, optIdx)}
                >
                  <strong>{opt.label}</strong>
                  <span>{opt.hint}</span>
                </button>
              );
            })}
          </div>

          <div className="cp-row-between cp-cw-save-bar">
            <div className="cp-help">
              {trainingPlan?.assignment?.due_reason
                ? `当前排期：${trainingPlan.assignment.due_reason}`
                : `已选「${activeCapSpec.title}」与「${CADENCE_OPTIONS.find((c) => c.value === cadence)?.label || "按需随时"}」`}
            </div>
            <div className="cp-row cp-row-tight">
              {(rhythmStamped || Boolean(planMessage)) && !savingAssignment && !effectiveQuietSafety ? (
                <InkStampSeal
                  label="已存节奏"
                  tone="celadon"
                  size="sm"
                  quietSafetyMode={effectiveQuietSafety}
                />
              ) : null}
              <button
                type="button"
                className="cp-btn cp-btn-primary cp-btn-sm"
                disabled={savingAssignment}
                onClick={() => handleSaveAssignmentWithSeal()}
              >
                {savingAssignment ? "正在保存…" : "保存能力与节奏"}
              </button>
            </div>
          </div>

          {planMessage ? (
            <p className="cp-help cp-copy-success cp-copy-flush" role="status">
              {planMessage}
            </p>
          ) : null}
        </div>

        {/* Astra W08b 轻提醒状态条（诚实区分三态） */}
        <div className={`cp-cw-reminder-strip cp-cw-reminder-strip--${reminderInfo.tone}`} role="status">
          <div className="cp-row cp-row-tight">
            <span className="cp-cw-reminder-badge">{reminderInfo.badge}</span>
            <strong className="cp-cw-reminder-title">轻提醒状态</strong>
          </div>
          <p className="cp-help cp-copy-flush">{reminderInfo.copy}</p>
        </div>
      </div>

      {/* 主体双栏：左栏 If-Then + Plan B 锚点与高级排期，右栏手边 1-3 顺手卡槽 + 小目标 */}
      <div className="cp-grw-grid-2">
        {/* 左栏 */}
        <div className="cp-stack">
          {/* 3. 多条 If-Then + Plan B 情境锚点工具箱 */}
          <section className="cp-grw-card s17-cap-ink-host" aria-labelledby="cw-ifthen-heading">
            {!isQuietLocked ? (
              <InkParticleCanvas ref={anchorInkRef} quietSafetyMode={effectiveQuietSafety} />
            ) : null}
            <div className="cp-row-between">
              <div className="cp-stack-xs">
                <h3 id="cw-ifthen-heading">情境锚点工具箱（如果 / 就先做 / 忙乱备选）</h3>
                <p className="cp-help cp-copy-flush">
                  提前把容易拉紧的日常瞬间、一句顺手稳住动作和忙乱时的保底备选绑在一起，事后可做无压力回访。
                </p>
              </div>
              <span className="cp-help cp-tabular-nums">{anchors.length} 条</span>
            </div>

            <form className="cp-stack-sm" onSubmit={handleSubmitAnchor}>
              <div className="cp-field">
                <label className="cp-label" htmlFor="cw-anchor-trigger">
                  如果遇到这个情境
                </label>
                <div className="cp-pills">
                  {triggerSuggestions.map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      className={`cp-pill cp-pill--compact${anchorTrigger === preset ? " is-active" : ""}`}
                      onClick={() => {
                        setAnchorTrigger(preset);
                        setAnchorNotice("");
                      }}
                    >
                      {preset}
                    </button>
                  ))}
                </div>
                <input
                  id="cw-anchor-trigger"
                  type="text"
                  maxLength={140}
                  className="cp-input"
                  value={anchorTrigger}
                  onChange={(e) => {
                    setAnchorTrigger(e.target.value);
                    setAnchorNotice("");
                  }}
                  placeholder="比如：晚饭后催了两次写作业还没动笔时"
                />
              </div>

              <div className="cp-field">
                <label className="cp-label" htmlFor="cw-anchor-action">
                  我就先这样稳住自己
                </label>
                <div className="cp-pills">
                  {DEFAULT_ACTION_PRESETS.map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      className={`cp-pill cp-pill--compact${anchorAction === preset ? " is-active" : ""}`}
                      onClick={() => {
                        setAnchorAction(preset);
                        setAnchorNotice("");
                      }}
                    >
                      {preset}
                    </button>
                  ))}
                </div>
                <input
                  id="cw-anchor-action"
                  type="text"
                  maxLength={160}
                  className="cp-input"
                  value={anchorAction}
                  onChange={(e) => {
                    setAnchorAction(e.target.value);
                    setAnchorNotice("");
                  }}
                  placeholder="比如：先停三秒、把手放回桌上再低声开口"
                />
              </div>

              <div className="cp-field">
                <label className="cp-label" htmlFor="cw-anchor-planb">
                  实在忙乱时的备选方案（可选）
                </label>
                <div className="cp-pills">
                  {DEFAULT_PLAN_B_PRESETS.map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      className={`cp-pill cp-pill--compact${anchorPlanB === preset ? " is-active" : ""}`}
                      onClick={() => setAnchorPlanB(preset)}
                    >
                      {preset}
                    </button>
                  ))}
                </div>
                <input
                  id="cw-anchor-planb"
                  type="text"
                  maxLength={140}
                  className="cp-input"
                  value={anchorPlanB}
                  onChange={(e) => setAnchorPlanB(e.target.value)}
                  placeholder="比如：实在稳不住就直接说「我先去喝口水」离开一分钟"
                />
              </div>

              {activeSlots.length > 0 ? (
                <label className="cp-field">
                  <span className="cp-label">关联一张手边顺手卡（可选）</span>
                  <select
                    className="cp-select"
                    value={anchorCardId}
                    onChange={(e) => setAnchorCardId(e.target.value)}
                  >
                    <option value="">不关联特定卡片</option>
                    {activeSlots.map((slot) => (
                      <option key={slot.id} value={slot.id}>
                        {slot.title}
                      </option>
                    ))}
                  </select>
                </label>
              ) : null}

              {anchorNotice ? (
                <p className="cp-help cp-copy-success cp-copy-flush" role="status">
                  {anchorNotice}
                </p>
              ) : null}

              <div className="cp-row cp-row-tight">
                <button type="submit" className="cp-btn cp-btn-secondary cp-btn-sm">
                  {editingAnchorId ? "保存修改" : "+ 存入情境工具箱"}
                </button>
                {editingAnchorId ? (
                  <button
                    type="button"
                    className="cp-btn cp-btn-ghost cp-btn-sm"
                    onClick={handleCancelEdit}
                  >
                    取消编辑
                  </button>
                ) : null}
              </div>
            </form>

            {anchors.length > 0 ? (
              <div className="cp-cw-anchor-list">
                {anchors.map((item) => {
                  const reviewSeal =
                    item.review_status === "worked"
                      ? { label: "用上了", tone: "celadon" as const }
                      : item.review_status === "adjusted"
                        ? { label: "改顺口点", tone: "ink" as const }
                        : null;
                  return (
                  <article
                    key={item.id}
                    className={`cp-cw-anchor-card s17-cap-anchor-card${
                      item.review_status === "worked" ? " is-worked" : ""
                    }`}
                  >
                    <div className="s17-cap-anchor-top">
                      <div className="cp-cw-anchor-body">
                        <p className="cp-copy-body cp-copy-flush">
                          <span className="cp-grw-anchor-tag">如果</span>
                          {item.trigger}
                        </p>
                        <p className="cp-copy-soft cp-copy-flush">
                          <span className="cp-grw-anchor-tag cp-grw-anchor-tag--calm">就先做</span>
                          {item.action}
                        </p>
                        {item.plan_b ? (
                          <p className="cp-help cp-copy-flush">
                            <span className="cp-grw-anchor-tag cp-grw-anchor-tag--muted">备选</span>
                            {item.plan_b}
                          </p>
                        ) : null}
                      </div>
                      {reviewSeal ? (
                        <InkStampSeal
                          label={reviewSeal.label}
                          tone={reviewSeal.tone}
                          size="sm"
                          quietSafetyMode={effectiveQuietSafety}
                          className="s17-cap-anchor-seal"
                        />
                      ) : null}
                    </div>

                    {/* 3 枚非惩罚回访胶囊 */}
                    <div className="cp-cw-anchor-foot">
                      <div className="cp-cw-review-group" role="group" aria-label="这条锚点的使用回访">
                        {ANCHOR_REVIEW_OPTIONS.map((opt) => {
                          const active = item.review_status === opt.value;
                          return (
                            <button
                              key={opt.value}
                              type="button"
                              className={`cp-cw-review-pill s17-cap-review-pill${active ? " is-active" : ""}`}
                              aria-pressed={active}
                              onClick={() => handleSetAnchorReviewWithSeal(item, opt.value)}
                            >
                              {opt.label}
                            </button>
                          );
                        })}
                      </div>
                      <div className="cp-row cp-row-tight">
                        {item.cardId ? (
                          <AppLink
                            className="cp-text-link"
                            to={`/companion/training?card_id=${encodeURIComponent(item.cardId)}`}
                          >
                            打开卡片 →
                          </AppLink>
                        ) : null}
                        <button
                          type="button"
                          className="cp-btn cp-btn-ghost cp-btn-sm"
                          onClick={() => handleStartEditAnchor(item)}
                        >
                          编辑
                        </button>
                        <button
                          type="button"
                          className="cp-btn cp-btn-ghost cp-btn-sm"
                          onClick={() => onRemoveAnchor(item.id)}
                        >
                          移出
                        </button>
                      </div>
                    </div>
                  </article>
                  );
                })}
              </div>
            ) : (
              <p className="cp-help cp-copy-flush">
                先写 1 条你最近最常遇到的紧绷瞬间与保底动作，临场更容易稳住第一句。
              </p>
            )}
          </section>

          {/* 折叠高级排期设置（阶段 / 状态 / 开始日期 / 微目标），保存时保留 focus_capability */}
          <section className="cp-grw-card cp-stack-sm">
            <button
              type="button"
              className="cp-thermo-disclosure-btn"
              aria-expanded={showScheduleConfig}
              onClick={() => setShowScheduleConfig((v) => !v)}
            >
              <span>
                {showScheduleConfig
                  ? "− 收起阶段、日期与微目标设置"
                  : "＋ 调整阶段、开始日期与微目标（可选）"}
              </span>
              <span className="cp-badge cp-badge-green">
                {PHASE_OPTIONS.find((p) => p.value === phase)?.label || "起步阶段"} /{" "}
                {STATUS_OPTIONS.find((s) => s.value === planStatus)?.label || "进行中"}
              </span>
            </button>

            {showScheduleConfig ? (
              <form
                className="cp-stack-sm"
                onSubmit={(e) => {
                  e.preventDefault();
                  onSaveAssignment(e);
                }}
              >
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
                          name="cw-plan-phase"
                          checked={phase === opt.value}
                          onChange={() => onChangePhase(opt.value)}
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
                    <span className="cp-label">方案状态</span>
                    <select
                      className="cp-select"
                      value={planStatus}
                      onChange={(e) => onChangePlanStatus(e.target.value as TrainingPlanStatus)}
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
                      onChange={(e) => onChangeStartDate(e.target.value)}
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
                    onChange={(e) => onChangeGoalText(e.target.value)}
                    placeholder="例如：这周作业时间先练 3 次「开口前停三秒」，不求满分，先稳住第一句。"
                  />
                </label>

                <div>
                  <button type="submit" className="cp-btn cp-btn-primary" disabled={savingAssignment}>
                    {savingAssignment ? "保存中…" : "保存完整个人计划"}
                  </button>
                </div>
              </form>
            ) : null}
          </section>
        </div>

        {/* 右栏 */}
        <div className="cp-stack">
          {highRiskSupportFirst ? (
            <div className="cp-grw-safety-lock" role="status">
              <span className="cp-grw-safety-kicker">安全优先期间</span>
              <h3 className="cp-grw-safety-title">先把节奏放慢，优先照顾好自己与家人</h3>
              <p className="cp-grw-safety-copy">
                当前处于安全优先状态，已自动收起进阶练习与方案推荐。遇紧急情况请直接拨打官方求助热线。
              </p>
              <div className="cp-grw-hotline-grid">
                {DK09_OFFICIAL_HOTLINES.map((line) => (
                  <div key={line.number} className="cp-grw-hotline-card">
                    <span className="cp-grw-hotline-name">{line.name}</span>
                    <strong className="cp-grw-hotline-num cp-tabular-nums">{line.number}</strong>
                  </div>
                ))}
              </div>
              <div>
                <AppLink className="cp-btn cp-btn-danger cp-btn-sm" to="/emergency">
                  打开官方紧急求助页
                </AppLink>
              </div>
            </div>
          ) : (
            <>
              {/* 4. 手边 1-3 张顺手卡槽（联动 listCheckins effective_cards） */}
              <section className="cp-grw-card" aria-labelledby="cw-slots-heading">
                <div className="cp-row-between">
                  <div className="cp-stack-xs">
                    <h3 id="cw-slots-heading">手边 1–3 张顺手卡</h3>
                    <p className="cp-help cp-copy-flush cp-tabular-nums">
                      优先展示你实测降温管用的卡与当前能力推荐卡（已放 {activeSlots.length} / 3 张）
                    </p>
                  </div>
                  <button
                    type="button"
                    className="cp-btn cp-btn-outline cp-btn-sm"
                    aria-expanded={showCardPicker}
                    onClick={() => setShowCardPicker((v) => !v)}
                  >
                    {showCardPicker ? "收起选卡" : "替换 / 挑选"}
                  </button>
                </div>

                {activeSlots.length > 0 ? (
                  <div className="cp-grw-slot-list">
                    {activeSlots.map((slot, idx) => (
                      <div key={slot.id} className="cp-grw-slot-row">
                        <span className="cp-grw-slot-index cp-tabular-nums">0{idx + 1}</span>
                        <div className="cp-grw-slot-main">
                          <strong>{slot.title}</strong>
                          <span className="cp-help">
                            {slot.duration ? `约 ${slot.duration} 分钟` : "轻练习"}
                            {slot.scene ? `，适用：${slot.scene}` : ""}
                          </span>
                        </div>
                        <div className="cp-row cp-row-tight">
                          <AppLink
                            className="cp-btn cp-btn-secondary cp-btn-sm"
                            to={`/companion/training?card_id=${encodeURIComponent(slot.id)}`}
                          >
                            去练习
                          </AppLink>
                          <button
                            type="button"
                            className="cp-btn cp-btn-ghost cp-btn-sm"
                            onClick={() => onToggleSelectedCard(slot.id)}
                          >
                            移出
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="cp-grw-subcard--accent cp-stack-sm">
                    <p className="cp-copy-soft cp-copy-flush">
                      不必等做完测评，现在就能把 1–3 张顺手短练习放在手边，随时一键打开：
                    </p>
                    {quickFillIds.length > 0 ? (
                      <div className="cp-row cp-row-tight">
                        <button
                          type="button"
                          className="cp-btn cp-btn-secondary cp-btn-sm"
                          onClick={() => onSetSelectedCardIds(quickFillIds)}
                        >
                          一键填入 {quickFillIds.length} 张推荐卡
                        </button>
                        <button
                          type="button"
                          className="cp-btn cp-btn-outline cp-btn-sm"
                          onClick={() => setShowCardPicker(true)}
                        >
                          自己挑选
                        </button>
                      </div>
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
                      placeholder="搜索卡片名称或场景（如：作业、呼吸、停三秒、修复）"
                      aria-label="搜索顺手练习卡"
                    />
                    {groupedPicker.length > 0 ? (
                      <div className="cp-stack-sm">
                        {groupedPicker.map((group) => (
                          <div key={group.key} className="cp-stack-xs">
                            <span className="cp-cw-picker-group-title">{group.title}</span>
                            <div className="cp-grw-picker-list">
                              {group.items.map((item) => {
                                const picked = selectedCardIds.includes(item.id);
                                const disabled = !picked && selectedCardIds.length >= 3;
                                return (
                                  <div key={item.id} className="cp-grw-picker-row">
                                    <div className="cp-grw-slot-main">
                                      <div className="cp-row cp-row-tight">
                                        <strong>{item.title}</strong>
                                        {item.badge ? (
                                          <span
                                            className={`cp-grw-tag${
                                              group.key === "effective" ? "" : " cp-grw-tag--muted"
                                            }`}
                                          >
                                            {item.badge}
                                          </span>
                                        ) : null}
                                      </div>
                                      <span className="cp-help">{item.meta}</span>
                                    </div>
                                    <button
                                      type="button"
                                      className={`cp-btn cp-btn-sm ${picked ? "cp-btn-primary" : "cp-btn-outline"}`}
                                      disabled={disabled}
                                      onClick={() => onToggleSelectedCard(item.id)}
                                    >
                                      {picked ? "已放手边" : "放入槽位"}
                                    </button>
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <p className="cp-help cp-copy-flush">没有匹配到相关卡片，可以换个关键词试试。</p>
                    )}
                  </div>
                ) : null}
              </section>

              {/* 本周陪伴小目标（保留既有 /api/goals -> /companion/diary?goal_id= 闭环） */}
              <section
                className="cp-grw-card cp-grw-goals-card cp-stack-sm"
                aria-labelledby="cw-goals-heading"
              >
                {!isQuietLocked ? <GentleReleaseParticles triggerSeq={goalReleaseSeq} tone="celadon" /> : null}
                <div className="cp-row-between">
                  <div className="cp-stack-xs">
                    <h3 id="cw-goals-heading">近期陪伴小目标</h3>
                    <p className="cp-help cp-copy-flush">
                      定一条极小、做得到的小目标，写情绪日记时可直接关联追踪。
                    </p>
                  </div>
                  <span className="cp-help cp-tabular-nums">{myGoals.length} 条</span>
                </div>

                <form className="cp-stack-sm" onSubmit={onCreateGoal}>
                  <div className="cp-pills">
                    {DIARY_SCENE_OPTIONS.map((sc) => (
                      <button
                        key={`goal-sc-${sc}`}
                        type="button"
                        className={`cp-pill cp-pill--compact${newGoalScene === sc ? " is-active" : ""}`}
                        aria-pressed={newGoalScene === sc}
                        onClick={() => onChangeNewGoalScene(sc)}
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
                      onChange={(e) => onChangeNewGoalText(e.target.value)}
                      placeholder="例如：这周催作业前先停三秒，把第一句话说短一点"
                      aria-label="写一条陪伴小目标"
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
                  <p className="cp-help cp-copy-success cp-copy-flush" role="status">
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
                  <p className="cp-help cp-copy-flush">还没有设小目标，选个常见场景写一句就行。</p>
                )}
              </section>

              {/* 结合近期记录与测评的匹配卡片 */}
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
                        <p className="cp-copy-soft cp-copy-flush">{item.reason}</p>
                        <div className="cp-row cp-row-tight">
                          {item.cards.map((card) => {
                            const picked = selectedCardIds.includes(card.id);
                            return (
                              <div key={card.id} className="cp-row cp-row-tight">
                                <AppLink
                                  className="cp-btn cp-btn-outline cp-btn-sm"
                                  to={`/companion/training?card_id=${encodeURIComponent(card.id)}`}
                                >
                                  {resolveCardTitle(card.id, card.title)}
                                  {card.recently_completed ? "（近期已练）" : ""}
                                </AppLink>
                                {!picked && selectedCardIds.length < 3 ? (
                                  <button
                                    type="button"
                                    className="cp-btn cp-btn-ghost cp-btn-sm"
                                    onClick={() => onToggleSelectedCard(card.id)}
                                  >
                                    + 放手边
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

              {/* 权益或静默样张参考条 */}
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
                <section className="cp-grw-sample-strip">
                  <div className="cp-stack-xs">
                    <strong>模式图谱样张参考</strong>
                    <p className="cp-help cp-copy-flush">
                      近 7 天基础图谱免费可读，记录满 {deepDeepenedThreshold} 条可生成深化版图谱；当前免费开放使用，不收费。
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
  );
}
