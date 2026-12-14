// Author: Antigravity | Date: 2026-12-14 | Tool created by Antigravity
// 松动完美 10 工坊三阶全集（入门 / 深化 / 沉淀）+ 4 能力轻筛选 + 全量 22 键云同步防覆写。
import React, { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { getAuthSessionRevision, getToken, getUser, subscribeAuthSession } from "../../services/authState";
import { CompanionShell } from "../../components/CompanionShell";
import {
  CoolingCompassionWorkshop,
  FRIEND_PRESETS,
} from "../../components/topic/CoolingCompassionWorkshop";
import {
  CoreWorkshopTiersPanel,
  emitWorkshopStepCompletedEvent,
  InkStampSeal,
  readWorkshopSyncBudgetNotice,
  subscribeWorkshopSyncBudgetNotice,
  useQuietSafetyMotion,
  type WorkshopRightRailPreview,
  type WorkshopTierActionCompleteHandler,
} from "../../components/topic/CoreWorkshopTiersPanel";
import { ExtensionWorkshopsPanel } from "../../components/topic/ExtensionWorkshopsPanel";
import {
  MicroExperimentWorkshop,
  SAFE_EXPERIMENTS,
} from "../../components/topic/MicroExperimentWorkshop";
import {
  normalizeUnifiedPhraseScene,
  PhraseFlipWorkshop,
} from "../../components/topic/PhraseFlipWorkshop";
import {
  generateRefereeReply,
  REFEREE_PRESETS,
  RefereeMixerWorkshop,
} from "../../components/topic/RefereeMixerWorkshop";
import {
  INITIAL_NOW_SLICES,
  type PieSlice,
  type PieSnapshot,
  ValuePieWorkshop,
} from "../../components/topic/ValuePieWorkshop";
import { WritingFeedbackPanel } from "../../components/topic/WritingFeedbackPanel";
import {
  appendIfThenAnchor,
  markPhraseEffective,
  normalizePhraseText,
  nowIsoStamp,
  recordWorkshopMastery,
  usePerfectionismCloudSync,
  type BedtimeClosureRecord,
  type CloudSyncStatus,
  type CoolDownNoteRecord,
  type EffectivePhraseRecord,
  type ExperimentRecord,
  type IfThenAnchorRecord,
  type PreventionNoteRecord,
  type RefereeRewriteRecord,
  type RepairRecord,
  type RuleRewriteRecord,
  type WorkshopCloudPatch,
  type WorkshopMasteryMap,
} from "../../components/topic/perfectionismCloudSync";
import {
  CAPABILITY_FILTERS,
  CHILD_STAGE_OPTIONS,
  DK09_OFFICIAL_HOTLINES,
  filterWorkshopsByCapability,
  formatDisplayTimestamp,
  formatMasterySummary,
  getFullWorkshopMeta,
  isCoreWorkshopKey,
  loadSavedChildStage,
  normalizeChildStage,
  normalizeTierKey,
  resolveFullWorkshopRoute,
  saveChildStageLocal,
  TIER_OPTIONS,
  type CapabilityFilterKey,
  type ChildStageId,
  type ExperimentLadderItem,
  type FullWorkshopKey,
  type RuleSubMode,
  type WorkshopTierKey,
} from "../../components/topic/workshopSeriesData";
import { AppLink, navigate, useLocationState } from "../../router";
import {
  getPhraseLibrary,
  requestWritingFeedback,
  type PhraseSceneMeta,
  type PhraseSwapItem,
  type WritingFeedbackResponse,
} from "../../services/domains/contentLibraryApi";
import type { PerfectionismSnapshot } from "../../services/domains/parentCompanionApi";

export type { WorkshopRightRailPreview, WorkshopTierActionCompleteHandler };

const safeSubscribeBudgetNotice =
  typeof subscribeWorkshopSyncBudgetNotice === "function"
    ? subscribeWorkshopSyncBudgetNotice
    : () => () => {};

const safeReadBudgetNotice =
  typeof readWorkshopSyncBudgetNotice === "function"
    ? readWorkshopSyncBudgetNotice
    : () => "";

const useSafeQuietSafetyMotion =
  typeof useQuietSafetyMotion === "function"
    ? useQuietSafetyMotion
    : (quiet: boolean, tension?: number | null) => {
        const locked = Boolean(quiet) || (typeof tension === "number" && tension >= 8);
        return { motionAllowed: !locked, isQuietLocked: locked };
      };

const WORKSHOP_L3_TAKEAWAYS: Record<FullWorkshopKey, string> = {
  pie: "自我价值不只系在养育这一块；哪怕隔几天多出一小块属于自己的留白，情绪就会更有缓冲余地。",
  referee: "看见脑海里反复出现的严苛念头并听懂它的保护初衷，苛责音量便更容易自然降下来。",
  experiment: "亲眼核对「事前最坏预期」与「实际发生」之间的落差，本身就在帮高标准一点点松绑。",
  up: "每次停下来给身体降温并留下一句善待自己的话，都在为疲惫时刻攒下可直接取用的安抚底气。",
  phrases: "不必背下所有标准答案，只要在家里攒出两三句顺口管用的话，紧张气氛就更容易转弯。",
  rule: "把死规条改写成留有疲惫余地的灵活指南，既护住养育用心，也让全家少一点硬撑内耗。",
  bedtime: "睡前把打转的小事暂存明早、只留一件做稳的小事，能让夜晚真正回归休息而非审案。",
  compare: "认清家长群里的剪裁高光并回到自家节奏，心慌温度便能慢慢回落到可控区间。",
  handoff: "只守一条低风险底线、允许家人按自己的方式完成，是在帮自己攒出可持续的喘息空间。",
  repair: "先稳住体温再温和补一句修复，不是示弱，而是在给孩子示范犯急之后依然可以重连。",
};

const STAMP_CODE_LABELS: Record<string, string> = {
  pie_budget_15m: "留白 15 分",
  pie_curtain_review: "已照见松动",
  referee_mist_clear: "已缓和",
  referee_cloud_review: "已回看淡墨",
  experiment_ladder_adopt: "已带入对照",
  experiment_ladder_save: "已存实验签",
  experiment_inline_complete: "现实核对落印",
  experiment_evidence_review: "证据本留档",
  cooling_brake_seal: "早 10 秒签",
  cooling_soothing_pin: "首选安抚",
  cooling_soothing_add: "已入语录库",
  phrases_card_minted: "已入今晚试",
  phrases_guide_saved: "已存接话",
  phrases_marked_effective: "我家管用",
  phrases_tweaked: "顺口改写",
  rule_guide_loosen: "已松动指南",
  rule_error_layers: "三层已拆清",
  rule_exception_seal: "弹性例外",
  rule_book_copy: "已抄家规页",
  bedtime_drawer_tuck: "已收抽屉",
  bedtime_morning_sort: "晨间已分拣",
  bedtime_steady_copy: "摘录留存",
  compare_cooldown_save: "扣屏已降温",
  compare_filter_seal: "减噪锚点",
  compare_ebb_log: "回落已记",
  handoff_scale_seal: "守住底线",
  handoff_review_stamp: "轻复盘落印",
  handoff_book_copy: "交接句已抄",
  repair_card_save: "温和修复",
  repair_tonight_seal: "已封缄收藏",
  repair_warmth_seal: "回暖留痕",
};

const PIE_SNAPSHOT_KEY = "safehome:web:topicPieSnapshots";
const TONIGHT_PHRASE_KEY = "safehome:web:tonightPhrases";
const TOPIC_LOGS_KEY = "safehome:web:topicPracticeLogs";
const LEGACY_CUSTOM_SWAPS_KEY = "safehome:customPhraseSwaps";

const SYNC_STATUS_SHORT: Record<CloudSyncStatus, string> = {
  guest: "暂存本机",
  loading: "读取记录中…",
  synced: "网页与小程序互通",
  saving: "正在同步…",
  offline: "暂存本机",
};

function safeNormalizePhraseText(raw?: unknown): string {
  if (typeof normalizePhraseText === "function") {
    return normalizePhraseText(raw);
  }
  return String(raw || "")
    .trim()
    .replace(/^[“"「『]+|[”"」』]+$/g, "")
    .trim();
}

function safeNormalizePhraseScene(raw?: string | null): string {
  if (typeof normalizeUnifiedPhraseScene === "function") {
    return normalizeUnifiedPhraseScene(raw);
  }
  return String(raw || "").trim() || "亲子沟通";
}

function EmptyHistoryGlyph({ workshop }: { workshop: FullWorkshopKey }) {
  if (workshop === "pie" || workshop === "handoff") {
    return (
      <svg className="cp-topic-empty-glyph" width="36" height="36" viewBox="0 0 36 36" fill="none" aria-hidden="true">
        <circle cx="18" cy="18" r="13" stroke="currentColor" strokeWidth="1.4" strokeDasharray="2.5 2.5" />
        <path d="M18 18V5A13 13 0 0 1 30.2 22.5L18 18Z" fill="var(--cp-teal-soft)" stroke="currentColor" strokeWidth="1.4" />
        <circle cx="18" cy="18" r="4.5" fill="var(--cp-surface)" stroke="currentColor" strokeWidth="1.3" />
      </svg>
    );
  }
  if (workshop === "referee" || workshop === "compare") {
    return (
      <svg className="cp-topic-empty-glyph" width="36" height="36" viewBox="0 0 36 36" fill="none" aria-hidden="true">
        <rect x="6" y="10" width="24" height="17" rx="4" fill="var(--cp-mist)" stroke="currentColor" strokeWidth="1.4" />
        <circle cx="13.5" cy="18.5" r="3.5" stroke="currentColor" strokeWidth="1.3" />
        <path d="M21 15.5H26M21 18.5H26M21 21.5H24.5" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
      </svg>
    );
  }
  if (workshop === "experiment" || workshop === "rule") {
    return (
      <svg className="cp-topic-empty-glyph" width="36" height="36" viewBox="0 0 36 36" fill="none" aria-hidden="true">
        <path d="M7 13H29" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
        <path d="M7 23H21" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
        <circle cx="25" cy="13" r="3" fill="var(--cp-warm-soft)" stroke="currentColor" strokeWidth="1.3" />
        <circle cx="14" cy="23" r="3" fill="var(--cp-teal-soft)" stroke="currentColor" strokeWidth="1.3" />
      </svg>
    );
  }
  if (workshop === "up" || workshop === "bedtime") {
    return (
      <svg className="cp-topic-empty-glyph" width="36" height="36" viewBox="0 0 36 36" fill="none" aria-hidden="true">
        <circle cx="18" cy="18" r="12" fill="var(--cp-mist)" stroke="currentColor" strokeWidth="1.3" strokeDasharray="3 3" />
        <circle cx="18" cy="18" r="6.5" fill="var(--cp-surface)" stroke="currentColor" strokeWidth="1.4" />
      </svg>
    );
  }
  return (
    <svg className="cp-topic-empty-glyph" width="36" height="36" viewBox="0 0 36 36" fill="none" aria-hidden="true">
      <rect x="6" y="9" width="16" height="19" rx="3" fill="var(--cp-warm-bg)" stroke="currentColor" strokeWidth="1.3" />
      <rect x="14" y="8" width="16" height="19" rx="3" fill="var(--cp-mist)" stroke="currentColor" strokeWidth="1.4" />
      <path d="M18 15H26M18 19H24" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
    </svg>
  );
}

function scopedStorageKey(key: string, ownerUserId: string): string {
  return key + (ownerUserId ? ":user:" + encodeURIComponent(ownerUserId) : ":guest");
}

function loadJsonStorage<T>(key: string, fallback: T, ownerUserId: string): T {
  if (typeof window === "undefined") return fallback;
  try {
    const raw = window.localStorage.getItem(scopedStorageKey(key, ownerUserId));
    if (!raw) return fallback;
    const stored = JSON.parse(raw) as { owner_user_id: string; values: T };
    return stored.owner_user_id === ownerUserId ? stored.values : fallback;
  } catch {
    return fallback;
  }
}

function saveJsonStorage(key: string, value: unknown, ownerUserId: string): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(
      scopedStorageKey(key, ownerUserId),
      JSON.stringify({ owner_user_id: ownerUserId, values: value }),
    );
  } catch {
    // Ignore storage quota errors
  }
}

function loadLegacyCustomSwaps(): PhraseSwapItem[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(LEGACY_CUSTOM_SWAPS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item) => item && typeof item.raw_phrase === "string" && typeof item.better_phrase === "string")
      .map((item, idx) => ({
        id: String(item.id || `custom-legacy-${idx}`),
        scene: safeNormalizePhraseScene(item.scene),
        raw_phrase: safeNormalizePhraseText(item.raw_phrase),
        child_reaction:
          typeof item.child_reaction === "string" && item.child_reaction.trim()
            ? item.child_reaction.trim()
            : "你为自己定制的气话换法翻卡，可随时翻面回看或收藏。",
        better_phrase: safeNormalizePhraseText(item.better_phrase),
      }))
      .slice(0, 30);
  } catch {
    return [];
  }
}

async function copyTextToClipboard(text: string): Promise<boolean> {
  const clean = text.trim();
  if (!clean) return false;
  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(clean);
      return true;
    } catch {
      // Fallback below
    }
  }
  if (typeof document !== "undefined") {
    try {
      const textarea = document.createElement("textarea");
      textarea.value = clean;
      textarea.setAttribute("readonly", "");
      textarea.style.position = "fixed";
      textarea.style.left = "-9999px";
      textarea.style.opacity = "0";
      document.body.appendChild(textarea);
      textarea.select();
      const ok = document.execCommand("copy");
      document.body.removeChild(textarea);
      return ok;
    } catch {
      return false;
    }
  }
  return false;
}

export function CompanionTopicPage() {
  useSyncExternalStore(subscribeAuthSession, getAuthSessionRevision, getAuthSessionRevision);
  const ownerUserId = getToken() ? getUser()?.id || "" : "";
  return <CompanionTopicContent key={ownerUserId} ownerUserId={ownerUserId} />;
}

function CompanionTopicContent({ ownerUserId }: { ownerUserId: string }) {
  const location = useLocationState();

  const parsedRoute = useMemo(() => {
    const params = new URLSearchParams(location.search || "");
    const resolved = resolveFullWorkshopRoute(params.get("workshop"));
    const tier = normalizeTierKey(params.get("tier"));
    const rawStage = params.get("stage");
    const stage: ChildStageId = rawStage ? normalizeChildStage(rawStage) : loadSavedChildStage();
    return {
      workshop: resolved.workshop,
      ruleSubMode: resolved.ruleSubMode,
      tier,
      stage,
      hasStageParam: Boolean(rawStage),
    };
  }, [location.search]);

  const [capabilityFilter, setCapabilityFilter] = useState<CapabilityFilterKey>("all");
  const [activeWorkshop, setActiveWorkshop] = useState<FullWorkshopKey>(parsedRoute.workshop);
  const [activeTier, setActiveTier] = useState<WorkshopTierKey>(parsedRoute.tier);
  const [childStage, setChildStage] = useState<ChildStageId>(parsedRoute.stage);
  const [ruleSubMode, setRuleSubMode] = useState<RuleSubMode>(parsedRoute.ruleSubMode);

  // --- Workshop 1: Value Pie ---
  const [pieMode, setPieMode] = useState<"now" | "ease">("now");
  const [nowSlices, setNowSlices] = useState<PieSlice[]>(() =>
    INITIAL_NOW_SLICES.map((s) => ({ ...s })),
  );
  const [easeSlices, setEaseSlices] = useState<PieSlice[]>(() =>
    INITIAL_NOW_SLICES.map((s) => ({ ...s })),
  );
  const [easeEdited, setEaseEdited] = useState<boolean>(false);
  const [pieSnapshots, setPieSnapshots] = useState<PieSnapshot[]>(() =>
    loadJsonStorage<PieSnapshot[]>(PIE_SNAPSHOT_KEY, [], ownerUserId),
  );

  // --- Panel-header inline collapsible guide ---
  const [guideOpen, setGuideOpen] = useState(false);

  // --- Workshop 2: Inner Referee ---
  const [refereeQuote, setRefereeQuote] = useState<string>(REFEREE_PRESETS[0]);
  const [refereeVolume, setRefereeVolume] = useState<number>(4);
  const [refereeCustomReply, setRefereeCustomReply] = useState<string>(generateRefereeReply(4));
  const [refereeRewrites, setRefereeRewrites] = useState<RefereeRewriteRecord[]>([]);

  // --- Workshop 3: Micro Experiment ---
  const [expId, setExpId] = useState<string>(SAFE_EXPERIMENTS[0].id);
  const [customExpLabel, setCustomExpLabel] = useState<string>("");
  const [worryScale, setWorryScale] = useState<number>(7);
  const [actualScale, setActualScale] = useState<number | null>(null);
  const [worryText, setWorryText] = useState<string>(SAFE_EXPERIMENTS[0].defaultWorry);
  const [actualText, setActualText] = useState<string>("");
  const [experimentRecords, setExperimentRecords] = useState<ExperimentRecord[]>([]);

  // --- Workshop 4: Cooling + Self-Compassion ---
  const [upTemp, setUpTemp] = useState<number>(6);
  const [bodyParts, setBodyParts] = useState<string[]>(["胸口发紧"]);
  const [friendText, setFriendText] = useState<string>(FRIEND_PRESETS[0]);
  const [flippedToSelf, setFlippedToSelf] = useState<boolean>(false);
  const [selfNotice, setSelfNotice] = useState<string>("");
  const [selfCommon, setSelfCommon] = useState<string>("很多正在带娃的家长，累到傍晚也会绷不住。");
  const [selfKind, setSelfKind] = useState<string>("");
  const [coolDownNotes, setCoolDownNotes] = useState<CoolDownNoteRecord[]>([]);

  // --- Workshop 5: Phrase Flip Cards ---
  const [allSwaps, setAllSwaps] = useState<PhraseSwapItem[]>([]);
  const [phraseScenes, setPhraseScenes] = useState<PhraseSceneMeta[]>([]);
  const [customSwaps, setCustomSwaps] = useState<PhraseSwapItem[]>(() => loadLegacyCustomSwaps());
  const [tonightPhrases, setTonightPhrases] = useState<string[]>(() =>
    loadJsonStorage<string[]>(TONIGHT_PHRASE_KEY, [], ownerUserId),
  );

  // --- Workshops 6-10 & Stage 16 Shared Collections ---
  const [ruleRewrites, setRuleRewrites] = useState<RuleRewriteRecord[]>([]);
  const [bedtimeClosures, setBedtimeClosures] = useState<BedtimeClosureRecord[]>([]);
  const [preventionNotes, setPreventionNotes] = useState<PreventionNoteRecord[]>([]);
  const [repairRecords, setRepairRecords] = useState<RepairRecord[]>([]);
  const [ifThenAnchors, setIfThenAnchors] = useState<IfThenAnchorRecord[]>([]);
  const [effectivePhrases, setEffectivePhrases] = useState<EffectivePhraseRecord[]>([]);
  const [workshopMastery, setWorkshopMastery] = useState<WorkshopMasteryMap>({});

  // --- Controlled High-Stress & Safety Guards for Workshops 8 / 9 / 10 ---
  const [compareTemp, setCompareTemp] = useState<number>(6);
  const [handoffSafetyConfirmed, setHandoffSafetyConfirmed] = useState<boolean>(false);
  const [repairTemp, setRepairTemp] = useState<number | null>(null);
  const [cloudRiskReceipt, setCloudRiskReceipt] = useState<PerfectionismSnapshot | null>(null);

  // --- Right Pane: Shared Note, Copy Feedback & Backend Writing Feedback ---
  const [noteText, setNoteText] = useState("");
  const [feedbackLoading, setFeedbackLoading] = useState(false);
  const [feedbackError, setFeedbackError] = useState("");
  const [feedbackResult, setFeedbackResult] = useState<WritingFeedbackResponse | null>(null);
  const [feedbackSavedAt, setFeedbackSavedAt] = useState("");
  const [qualityGateActive, setQualityGateActive] = useState(false);
  const [releasePulseSeq, setReleasePulseSeq] = useState(0);
  const [tierRightPreview, setTierRightPreview] = useState<WorkshopRightRailPreview | null>(null);
  const [lastStampFeedback, setLastStampFeedback] = useState<{
    workshopKey: FullWorkshopKey;
    tier: WorkshopTierKey;
    stampLabel: string;
    savedAt: string;
    seq: number;
  } | null>(null);
  const [copiedKey, setCopiedKey] = useState("");
  const copyTimerRef = useRef<number | null>(null);
  const noteInputRef = useRef<HTMLTextAreaElement | null>(null);
  const submitSeqRef = useRef(0);
  const telemetrySeqRef = useRef(0);
  const activeWorkshopRef = useRef(activeWorkshop);

  const budgetNotice = useSyncExternalStore(
    safeSubscribeBudgetNotice,
    () => safeReadBudgetNotice(ownerUserId),
    () => "",
  );

  useEffect(() => {
    activeWorkshopRef.current = activeWorkshop;
  }, [activeWorkshop]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null && typeof window !== "undefined") {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  // --- 10 工坊全量 22 键统一云同步（GET/POST /api/perfectionism/state） ---
  const applyCloudPatch = useCallback(
    (patch: WorkshopCloudPatch) => {
      if (patch.nowSlices) setNowSlices(patch.nowSlices);
      if (patch.easeSlices) setEaseSlices(patch.easeSlices);
      if (typeof patch.easeEdited === "boolean") setEaseEdited(patch.easeEdited);
      if (patch.pieSnapshots !== undefined) {
        setPieSnapshots(patch.pieSnapshots);
        saveJsonStorage(PIE_SNAPSHOT_KEY, patch.pieSnapshots, ownerUserId);
      }
      if (typeof patch.refereeVolume === "number") setRefereeVolume(patch.refereeVolume);
      if (patch.refereeRewrites !== undefined) setRefereeRewrites(patch.refereeRewrites);
      if (typeof patch.worryScale === "number") setWorryScale(patch.worryScale);
      if (patch.actualScale !== undefined) setActualScale(patch.actualScale);
      if (patch.expId !== undefined) setExpId(patch.expId);
      if (patch.worryText !== undefined) setWorryText(patch.worryText);
      if (patch.actualText !== undefined) setActualText(patch.actualText);
      if (patch.experimentRecords !== undefined) setExperimentRecords(patch.experimentRecords);
      if (typeof patch.upTemp === "number") setUpTemp(patch.upTemp);
      if (patch.coolDownNotes !== undefined) setCoolDownNotes(patch.coolDownNotes);
      if (patch.customSwaps !== undefined) {
        setCustomSwaps(
          patch.customSwaps.map((item) => ({
            ...item,
            scene: safeNormalizePhraseScene(item.scene),
          })),
        );
      }
      if (patch.tonightPhrases !== undefined) {
        setTonightPhrases(patch.tonightPhrases);
        saveJsonStorage(TONIGHT_PHRASE_KEY, patch.tonightPhrases, ownerUserId);
      }
      if (patch.ruleRewrites !== undefined) setRuleRewrites(patch.ruleRewrites);
      if (patch.bedtimeClosures !== undefined) setBedtimeClosures(patch.bedtimeClosures);
      if (patch.preventionNotes !== undefined) setPreventionNotes(patch.preventionNotes);
      if (patch.repairRecords !== undefined) setRepairRecords(patch.repairRecords);
      if (patch.ifThenAnchors !== undefined) setIfThenAnchors(patch.ifThenAnchors);
      if (patch.effectivePhrases !== undefined) setEffectivePhrases(patch.effectivePhrases);
      if (patch.workshopMastery !== undefined) setWorkshopMastery(patch.workshopMastery);
    },
    [ownerUserId],
  );

  const handleCloudHighRisk = useCallback((snapshot: PerfectionismSnapshot) => {
    setCloudRiskReceipt(snapshot);
  }, []);

  const syncStatus = usePerfectionismCloudSync(
    {
      nowSlices,
      easeSlices,
      easeEdited,
      pieSnapshots,
      refereeVolume,
      refereeRewrites,
      worryScale,
      actualScale,
      expId,
      worryText,
      actualText,
      experimentRecords,
      upTemp,
      coolDownNotes,
      customSwaps,
      tonightPhrases,
      ruleRewrites,
      bedtimeClosures,
      preventionNotes,
      repairRecords,
      ifThenAnchors,
      effectivePhrases,
      workshopMastery,
    },
    applyCloudPatch,
    { onHighRisk: handleCloudHighRisk },
  );

  const lastSearchRef = useRef<string>(location.search || "");

  useEffect(() => {
    const currentSearch = location.search || "";
    if (currentSearch === lastSearchRef.current) return;
    lastSearchRef.current = currentSearch;
    if (parsedRoute.hasStageParam && parsedRoute.stage !== childStage) {
      setChildStage(parsedRoute.stage);
      saveChildStageLocal(parsedRoute.stage);
    }
    if (parsedRoute.tier !== activeTier) {
      setActiveTier(parsedRoute.tier);
    }
    if (parsedRoute.workshop === "rule" && parsedRoute.ruleSubMode === "error") {
      setRuleSubMode("error");
    }
    if (parsedRoute.workshop === activeWorkshopRef.current) return;
    activeWorkshopRef.current = parsedRoute.workshop;
    submitSeqRef.current += 1;
    setActiveWorkshop(parsedRoute.workshop);
    setFeedbackLoading(false);
    setFeedbackResult(null);
    setFeedbackError("");
    setQualityGateActive(false);
    setGuideOpen(false);
  }, [location.search, parsedRoute]);

  useEffect(() => {
    let active = true;
    getPhraseLibrary()
      .then((res) => {
        if (!active) return;
        setAllSwaps(Array.isArray(res.swaps) ? res.swaps : []);
        setPhraseScenes(Array.isArray(res.scenes) ? res.scenes : []);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const visibleWorkshops = useMemo(
    () => filterWorkshopsByCapability(capabilityFilter),
    [capabilityFilter],
  );

  const activeMeta = useMemo(() => getFullWorkshopMeta(activeWorkshop), [activeWorkshop]);
  const activeMastery = useMemo(
    () => formatMasterySummary(workshopMastery, activeWorkshop),
    [workshopMastery, activeWorkshop],
  );

  const currentSlices =
    pieMode === "now" ? nowSlices : easeEdited ? easeSlices : nowSlices;

  const recentCustomExpLabels = useMemo(() => {
    const labels: string[] = [];
    for (const rec of experimentRecords) {
      if (rec.exp_id === "custom" && rec.label.trim() && !labels.includes(rec.label.trim())) {
        labels.push(rec.label.trim());
      }
    }
    return labels.slice(0, 6);
  }, [experimentRecords]);

  // High-stress (>=8) or high-risk safety lock: strictly disable decorative effects & surface DK-09 hotlines
  const isHighStressOrRisk =
    upTemp >= 8 ||
    compareTemp >= 8 ||
    (repairTemp !== null && repairTemp >= 8) ||
    feedbackResult?.risk_level === "high" ||
    Boolean(feedbackResult?.crisis_intercept) ||
    cloudRiskReceipt !== null;

  const activeTension = Math.max(
    upTemp,
    compareTemp,
    repairTemp ?? 0,
    feedbackResult?.risk_level === "high" ||
      Boolean(feedbackResult?.crisis_intercept) ||
      cloudRiskReceipt !== null
      ? 9
      : 0,
  );

  const { isQuietLocked } = useSafeQuietSafetyMotion(isHighStressOrRisk, activeTension);
  const allowEmptySpotArt = !isHighStressOrRisk && !isQuietLocked;

  const updateUrlParams = useCallback(
    (nextWorkshop: FullWorkshopKey, nextTier: WorkshopTierKey, nextStage: ChildStageId) => {
      const params = new URLSearchParams(location.search);
      if (nextWorkshop === "pie") params.delete("workshop");
      else params.set("workshop", nextWorkshop);
      if (nextTier === "l1") params.delete("tier");
      else params.set("tier", nextTier);
      if (nextStage === "all") params.delete("stage");
      else params.set("stage", nextStage);
      const search = params.toString();
      if (typeof navigate === "function") {
        navigate(
          `${location.pathname || "/companion/topic"}${search ? `?${search}` : ""}${location.hash || ""}`,
          { replace: true, preserveScroll: true },
        );
      }
    },
    [location.hash, location.pathname, location.search],
  );

  const handleCopyInline = useCallback(async (key: string, text: string) => {
    const ok = await copyTextToClipboard(text);
    if (!ok) return;
    setCopiedKey(key);
    if (typeof window !== "undefined") {
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => {
        setCopiedKey((prev) => (prev === key ? "" : prev));
        copyTimerRef.current = null;
      }, 2000);
    }
  }, []);

  const handleTierActionComplete = useCallback<WorkshopTierActionCompleteHandler>(
    (workshopKey: FullWorkshopKey, tierKey: WorkshopTierKey, stampCode?: string) => {
      setWorkshopMastery((prev) => recordWorkshopMastery(prev, workshopKey, tierKey, stampCode));

      const label =
        (stampCode && STAMP_CODE_LABELS[stampCode]) ||
        (tierKey === "l1" ? "入门留痕" : tierKey === "l2" ? "深化落印" : "沉淀留档");
      const savedAt = new Date().toLocaleTimeString("zh-CN", {
        hour: "2-digit",
        minute: "2-digit",
      });
      setLastStampFeedback((prev) => ({
        workshopKey,
        tier: tierKey,
        stampLabel: label,
        savedAt,
        seq: (prev?.seq || 0) + 1,
      }));

      // Non-blocking fire-and-forget funnel event when authenticated (P1-05)
      if (ownerUserId && getToken() && typeof emitWorkshopStepCompletedEvent === "function") {
        telemetrySeqRef.current += 1;
        const clientEventId = `ws_${workshopKey}_${tierKey}_${Date.now().toString(36)}_${telemetrySeqRef.current}`;
        emitWorkshopStepCompletedEvent(workshopKey, tierKey, childStage, clientEventId);
      }
    },
    [childStage, ownerUserId],
  );

  const handleRecordWorkshopMastery = handleTierActionComplete;

  const handleAppendIfThenAnchor = useCallback(
    (anchor: Partial<IfThenAnchorRecord> & { trigger?: string; action: string }) => {
      setIfThenAnchors((prev) => appendIfThenAnchor(prev, anchor));
    },
    [],
  );

  const handleMarkPhraseEffective = useCallback(
    (
      text: string,
      options?: { scene?: string; raw_phrase?: string; source?: string; toggle?: boolean },
    ) => {
      setEffectivePhrases((prev) => markPhraseEffective(prev, text, options));
    },
    [],
  );

  function handleChangePieMode(nextMode: "now" | "ease") {
    if (nextMode === "ease" && !easeEdited) {
      setEaseSlices(nowSlices.map((s) => ({ ...s })));
    }
    setPieMode(nextMode);
  }

  function handleChangeEaseSlices(action: React.SetStateAction<PieSlice[]>) {
    setEaseEdited(true);
    setEaseSlices((prev) => {
      const base = easeEdited ? prev : nowSlices.map((s) => ({ ...s }));
      return typeof action === "function" ? action(base) : action;
    });
  }

  function switchWorkshop(next: FullWorkshopKey, keepTier = false) {
    activeWorkshopRef.current = next;
    submitSeqRef.current += 1;
    const targetTier: WorkshopTierKey = keepTier ? activeTier : "l1";
    setActiveWorkshop(next);
    setActiveTier(targetTier);
    setFeedbackLoading(false);
    setFeedbackResult(null);
    setFeedbackError("");
    setQualityGateActive(false);
    setGuideOpen(false);
    updateUrlParams(next, targetTier, childStage);
  }

  function switchTier(nextTier: WorkshopTierKey) {
    setActiveTier(nextTier);
    updateUrlParams(activeWorkshop, nextTier, childStage);
  }

  function handleSelectCapability(nextCap: CapabilityFilterKey) {
    setCapabilityFilter(nextCap);
    const filtered = filterWorkshopsByCapability(nextCap);
    if (filtered.length > 0 && !filtered.some((w) => w.key === activeWorkshop)) {
      switchWorkshop(filtered[0].key);
    }
  }

  function handleSelectChildStage(nextStage: ChildStageId) {
    setChildStage(nextStage);
    saveChildStageLocal(nextStage);
    updateUrlParams(activeWorkshop, activeTier, nextStage);
  }

  function handleWorkshopKeyDown(
    event: React.KeyboardEvent<HTMLButtonElement>,
    key: FullWorkshopKey,
  ) {
    const keys = visibleWorkshops.map((w) => w.key);
    const index = keys.indexOf(key);
    if (index < 0 || keys.length === 0) return;
    let nextIndex: number;
    switch (event.key) {
      case "ArrowRight":
      case "ArrowDown":
        nextIndex = (index + 1) % keys.length;
        break;
      case "ArrowLeft":
      case "ArrowUp":
        nextIndex = (index - 1 + keys.length) % keys.length;
        break;
      case "Home":
        nextIndex = 0;
        break;
      case "End":
        nextIndex = keys.length - 1;
        break;
      default:
        return;
    }
    event.preventDefault();
    const next = keys[nextIndex];
    switchWorkshop(next);
    document.getElementById(`cp-ws-tab-${next}`)?.focus();
  }

  function savePieSnapshot(note: string) {
    const summary = currentSlices.map((s) => `${s.label} ${s.pct}%`).join("、");
    const isoNow = nowIsoStamp();
    const snap: PieSnapshot = {
      id: `snap-${Date.now()}`,
      savedAt: isoNow,
      modeLabel: pieMode === "now" ? "现在的分配" : "想松动一点",
      summary,
      note: note.trim(),
    };
    const next = [snap, ...pieSnapshots].slice(0, 20);
    setPieSnapshots(next);
    saveJsonStorage(PIE_SNAPSHOT_KEY, next, ownerUserId);
  }

  function toggleBodyPart(part: string) {
    setBodyParts((prev) =>
      prev.includes(part) ? prev.filter((item) => item !== part) : [...prev, part],
    );
  }

  function handleAddCustomSwap(item: PhraseSwapItem) {
    const normalized: PhraseSwapItem = {
      ...item,
      scene: safeNormalizePhraseScene(item.scene),
      raw_phrase: safeNormalizePhraseText(item.raw_phrase),
      better_phrase: safeNormalizePhraseText(item.better_phrase),
    };
    setCustomSwaps((prev) =>
      [normalized, ...prev.filter((s) => s.id !== normalized.id)].slice(0, 30),
    );
  }

  function handleDeleteCustomSwap(id: string) {
    setCustomSwaps((prev) => prev.filter((s) => s.id !== id));
  }

  function saveTonightPhrase(phrase: string) {
    const clean = safeNormalizePhraseText(phrase);
    if (!clean) return;
    const exists = tonightPhrases.some((p) => safeNormalizePhraseText(p) === clean);
    const next = exists
      ? tonightPhrases.filter((p) => safeNormalizePhraseText(p) !== clean)
      : [clean, ...tonightPhrases].slice(0, 30);
    setTonightPhrases(next);
    saveJsonStorage(TONIGHT_PHRASE_KEY, next, ownerUserId);
  }

  function removeTonightPhrase(phrase: string) {
    const clean = safeNormalizePhraseText(phrase);
    const next = tonightPhrases.filter((p) => safeNormalizePhraseText(p) !== clean);
    setTonightPhrases(next);
    saveJsonStorage(TONIGHT_PHRASE_KEY, next, ownerUserId);
  }

  function handleRestoreExperiment(rec: ExperimentRecord) {
    setExpId(rec.exp_id || "custom");
    if (rec.exp_id === "custom") {
      setCustomExpLabel(rec.label);
    }
    setWorryScale(rec.worry_scale);
    setActualScale(rec.actual_scale);
    setWorryText(rec.worry);
    setActualText(rec.actual);
  }

  function handleAdoptLadderExperiment(item: ExperimentLadderItem) {
    setExpId("custom");
    setCustomExpLabel(item.label);
    setWorryText(item.worry);
    setWorryScale(item.defaultSeverity);
    setActualScale(null);
    setActualText("");
    switchTier("l1");
  }

  function handleRestoreExperimentAndJump(rec: ExperimentRecord) {
    handleRestoreExperiment(rec);
    switchTier("l1");
  }

  const handleAppendExperimentRecord = useCallback((record: ExperimentRecord) => {
    setExperimentRecords((prev) =>
      [record, ...prev.filter((item) => item.id !== record.id)].slice(0, 20),
    );
  }, []);

  const handleUpdateExperimentRecord = useCallback(
    (id: string, patch: Partial<ExperimentRecord>) => {
      setExperimentRecords((prev) =>
        prev.map((item) => (item.id === id ? { ...item, ...patch } : item)),
      );
    },
    [],
  );

  const handleAppendRuleRewrite = useCallback((record: RuleRewriteRecord) => {
    setRuleRewrites((prev) => [record, ...prev.filter((item) => item.id !== record.id)].slice(0, 30));
  }, []);

  const handleAppendBedtimeClosure = useCallback((record: BedtimeClosureRecord) => {
    setBedtimeClosures((prev) =>
      [record, ...prev.filter((item) => item.id !== record.id)].slice(0, 30),
    );
  }, []);

  const handleUpdateBedtimeClosure = useCallback(
    (id: string, patch: Partial<BedtimeClosureRecord>) => {
      setBedtimeClosures((prev) =>
        prev.map((item) => (item.id === id ? { ...item, ...patch } : item)),
      );
    },
    [],
  );

  const handleAppendPreventionNote = useCallback((record: PreventionNoteRecord) => {
    setPreventionNotes((prev) =>
      [record, ...prev.filter((item) => item.id !== record.id)].slice(0, 40),
    );
  }, []);

  const handleUpdatePreventionNote = useCallback(
    (id: string, patch: Partial<PreventionNoteRecord>) => {
      setPreventionNotes((prev) =>
        prev.map((item) => (item.id === id ? { ...item, ...patch } : item)),
      );
    },
    [],
  );

  const handleAppendRepairRecord = useCallback((record: RepairRecord) => {
    setRepairRecords((prev) =>
      [record, ...prev.filter((item) => item.id !== record.id)].slice(0, 30),
    );
  }, []);

  const handleUpdateRepairRecord = useCallback((id: string, patch: Partial<RepairRecord>) => {
    setRepairRecords((prev) => prev.map((item) => (item.id === id ? { ...item, ...patch } : item)));
  }, []);

  const compareNotes = useMemo(
    () => preventionNotes.filter((n) => n.kind === "comparison"),
    [preventionNotes],
  );
  const handoffNotes = useMemo(
    () => preventionNotes.filter((n) => n.kind === "handoff"),
    [preventionNotes],
  );

  // Right-pane submission guard when repair is overheated/unset or handoff safety is unconfirmed
  const rightSubmitBlockedReason = useMemo(() => {
    if (activeWorkshop === "repair" && (repairTemp === null || repairTemp >= 8)) {
      return repairTemp === null
        ? "请先在左侧点选此刻紧绷温度（确认已降到 7 分及以下）"
        : "此刻温度 8 分及以上，先在左侧完成 1 分钟着陆降温";
    }
    if (activeWorkshop === "handoff" && !handoffSafetyConfirmed) {
      return "请先在左侧完成安全与沟通前提确认";
    }
    return "";
  }, [activeWorkshop, repairTemp, handoffSafetyConfirmed]);

  function composePrimarySubmissionText(): string {
    if (activeWorkshop === "pie") {
      if (noteText.trim()) return noteText.trim();
      const largest = [...currentSlices].sort((a, b) => b.pct - a.pct)[0];
      return `在自我价值饼图里，「${largest?.label || "养育与陪伴"}」目前占了 ${largest?.pct || 0}%。`;
    }
    if (activeWorkshop === "referee") {
      return `${refereeQuote}。音量调到 ${refereeVolume}/10，想对自己说：${refereeCustomReply} ${noteText}`.trim();
    }
    if (activeWorkshop === "experiment") {
      const chosenLabel =
        expId === "custom"
          ? customExpLabel.trim() || "自定义低后果小事"
          : (SAFE_EXPERIMENTS.find((e) => e.id === expId) || SAFE_EXPERIMENTS[0]).label;
      return `微瑕小实验「${chosenLabel}」：担心 ${worryText}；实际 ${actualText || "准备体验"}。${noteText}`.trim();
    }
    if (activeWorkshop === "up") {
      return (
        `${selfNotice} ${selfCommon} ${selfKind} ${noteText}`.trim() ||
        `此刻情绪 ${upTemp} 分，${bodyParts.join("、")}`
      );
    }
    if (activeWorkshop === "phrases") {
      return (
        noteText.trim() ||
        (tonightPhrases[0]
          ? `今晚想试着说：${tonightPhrases[0]}`
          : "翻看了气话换法卡片，准备今晚先停三秒再开口。")
      );
    }
    if (activeWorkshop === "rule") {
      const latestRule = ruleRewrites[0];
      return (
        noteText.trim() ||
        latestRule?.flexible_guide ||
        latestRule?.summary ||
        "刚练习把日常死规条松动成带疲惫余地的灵活指南。"
      );
    }
    if (activeWorkshop === "bedtime") {
      const latestBed = bedtimeClosures[0];
      return (
        noteText.trim() ||
        [latestBed?.worry_text, latestBed?.steady_thing].filter(Boolean).join("；") ||
        "今晚把心里打转的小事放进明早抽屉，留住今天做稳的一件小事安心睡。"
      );
    }
    if (activeWorkshop === "compare") {
      const latestCmp = compareNotes[0];
      return (
        noteText.trim() ||
        latestCmp?.next_step ||
        `刷群心慌 ${compareTemp} 分，先扣屏降温，退回自家今晚这一小步。`
      );
    }
    if (activeWorkshop === "handoff") {
      const latestHo = handoffNotes[0];
      return (
        noteText.trim() ||
        latestHo?.handoff_phrase ||
        "单人私密梳理了一件低风险放手分工小约定，留出自己的喘息时间。"
      );
    }
    const latestRep = repairRecords[0];
    return (
      noteText.trim() ||
      latestRep?.full_phrase ||
      "确认情绪已降温到 7 分及以下，准备用三步温和话术和孩子修复连接。"
    );
  }

  async function handleSubmitWorkshop(forceBypassQuality = false) {
    if (feedbackLoading || rightSubmitBlockedReason) return;
    const reqSeq = ++submitSeqRef.current;
    const submittedWorkshop = activeWorkshop;
    const submittedTier = activeTier;
    const text = composePrimarySubmissionText();
    const isoNow = nowIsoStamp();
    const moodScore =
      activeWorkshop === "up"
        ? upTemp
        : activeWorkshop === "compare"
          ? compareTemp
          : activeWorkshop === "repair" && repairTemp !== null
            ? repairTemp
            : activeWorkshop === "experiment"
              ? worryScale
              : activeWorkshop === "referee"
                ? refereeVolume
                : undefined;

    if (activeWorkshop === "pie") {
      const largest = [...currentSlices].sort((a, b) => b.pct - a.pct)[0];
      savePieSnapshot(
        noteText || `注意到「${largest?.label || "养育与陪伴"}」当前占了 ${largest?.pct || 0}%。`,
      );
    } else if (activeWorkshop === "referee") {
      const rec: RefereeRewriteRecord = {
        id: `ref-${Date.now()}`,
        quote: refereeQuote.trim(),
        volume: refereeVolume,
        reply: refereeCustomReply.trim(),
        note: noteText.trim(),
        savedAt: isoNow,
        saved_at: isoNow,
      };
      setRefereeRewrites((prev) => [rec, ...prev].slice(0, 20));
    } else if (activeWorkshop === "experiment") {
      const chosenLabel =
        expId === "custom"
          ? customExpLabel.trim() || "我自定义的低后果小事"
          : (SAFE_EXPERIMENTS.find((e) => e.id === expId) || SAFE_EXPERIMENTS[0]).label;
      const rec: ExperimentRecord = {
        id: `exp-${Date.now()}`,
        source: "web",
        exp_id: expId,
        label: chosenLabel,
        worry: worryText.trim(),
        actual: actualText.trim(),
        worry_scale: worryScale,
        actual_scale: actualScale,
        note: noteText.trim(),
        savedAt: isoNow,
        saved_at: isoNow,
      };
      setExperimentRecords((prev) => [rec, ...prev].slice(0, 20));
    } else if (activeWorkshop === "up") {
      const rec: CoolDownNoteRecord = {
        id: `cool-${Date.now()}`,
        temp: upTemp,
        body_parts: [...bodyParts],
        friend_text: friendText.trim(),
        self_notice: selfNotice.trim() || `此刻情绪在 ${upTemp} 分`,
        self_common: selfCommon.trim(),
        self_kind: selfKind.trim() || friendText.trim(),
        note: noteText.trim(),
        savedAt: isoNow,
        saved_at: isoNow,
      };
      setCoolDownNotes((prev) => [rec, ...prev].slice(0, 20));
    }

    handleTierActionComplete(
      submittedWorkshop,
      submittedTier,
      `${submittedWorkshop}_${submittedTier}_submit`,
    );

    const existingLogs = loadJsonStorage<Array<Record<string, string>>>(
      TOPIC_LOGS_KEY,
      [],
      ownerUserId,
    );
    const nextLogs = [
      {
        workshop: activeWorkshop,
        title: activeMeta.title,
        summary: text.slice(0, 80),
        savedAt: isoNow,
      },
      ...existingLogs,
    ].slice(0, 12);
    saveJsonStorage(TOPIC_LOGS_KEY, nextLogs, ownerUserId);

    setFeedbackLoading(true);
    setFeedbackError("");
    setFeedbackResult(null);
    setQualityGateActive(false);
    try {
      const res = await requestWritingFeedback({
        text,
        scene: activeMeta.scene,
        mood_score: moodScore,
        context: { workshop: submittedWorkshop, tier: submittedTier, stage: childStage },
      });
      if (reqSeq !== submitSeqRef.current || activeWorkshopRef.current !== submittedWorkshop) return;

      const savedAt = new Date().toLocaleTimeString("zh-CN", {
        hour: "2-digit",
        minute: "2-digit",
      });
      setFeedbackResult(res);
      setFeedbackSavedAt(savedAt);
      const hitHighRisk =
        res.crisis_intercept ||
        res.risk_level === "high" ||
        isHighStressOrRisk;
      if (!hitHighRisk) {
        setReleasePulseSeq((seq) => seq + 1);
      }
      setQualityGateActive(
        !forceBypassQuality &&
          !res.crisis_intercept &&
          res.risk_level !== "high" &&
          Boolean(res.quality_check?.needs_gentle_followup) &&
          (noteText.trim().length > 0 ||
            submittedWorkshop === "experiment" ||
            submittedWorkshop === "up"),
      );
    } catch {
      if (reqSeq === submitSeqRef.current && activeWorkshopRef.current === submittedWorkshop) {
        setFeedbackError("暂时未能生成即时回应，你的记录已保存，可稍后重试。");
      }
    } finally {
      if (reqSeq === submitSeqRef.current) setFeedbackLoading(false);
    }
  }

  // Inline Guide Trigger & Drawer + Tier Switcher embedded cleanly inside EVERY workshop card
  const guideTrigger = (
    <button
      type="button"
      className={`cp-ws-guide-trigger${guideOpen ? " is-open" : ""}`}
      aria-expanded={guideOpen}
      aria-controls={`cp-ws-guide-${activeWorkshop}`}
      onClick={() => setGuideOpen((prev) => !prev)}
    >
      <span>玩法示例</span>
      <svg className="cp-ws-guide-chevron" viewBox="0 0 20 20" fill="none" aria-hidden="true">
        <path d="m5 7.5 5 5 5-5" />
      </svg>
    </button>
  );

  const tierBar = (
    <div className="cp-ws-tier-strip" aria-label="工坊三阶与沉淀提示">
      <div className="cp-ws-tier-tabs" role="tablist" aria-label="切换入门、深化与沉淀层级">
        {TIER_OPTIONS.map((opt) => {
          const active = activeTier === opt.key;
          return (
            <button
              key={opt.key}
              type="button"
              role="tab"
              aria-selected={active}
              className={`cp-ws-tier-tab${active ? " is-active" : ""}`}
              onClick={() => switchTier(opt.key)}
            >
              {opt.label}
            </button>
          );
        })}
      </div>
      <div className="cp-ws-mastery-meta" title={activeMastery.detailText}>
        <span className="cp-ws-mastery-pill cp-tabular">{activeMastery.badgeText}</span>
        <span className="cp-help cp-ws-mastery-detail">{activeMastery.detailText}</span>
      </div>
    </div>
  );

  const guideDrawer = guideOpen ? (
    <div id={`cp-ws-guide-${activeWorkshop}`} className="cp-ws-guide-drawer">
      <div className="cp-row-between">
        <strong className="cp-topic-guide-title">{activeMeta.guideTitle}</strong>
        <button
          type="button"
          className="cp-btn cp-btn-ghost cp-btn-sm"
          onClick={() => setGuideOpen(false)}
        >
          收起
        </button>
      </div>
      <ol className="cp-step-list">
        {activeMeta.steps.slice(0, 3).map((step, i) => (
          <li key={`${activeWorkshop}-step-${i}`} className="cp-step-item">
            <span className="cp-step-num cp-tabular" aria-hidden="true">
              {String(i + 1).padStart(2, "0")}
            </span>
            <span className="cp-topic-guide-step">{step}</span>
          </li>
        ))}
      </ol>

      <div className="cp-guide-compare">
        <div className="cp-guide-col">
          <span className="cp-help">偏笼统的写法</span>
          <span className="cp-topic-muted">{activeMeta.vagueExample}</span>
        </div>
        <div className="cp-guide-col">
          <span className="cp-help cp-topic-example-label">具体可用的写法</span>
          <span className="cp-topic-example-text">{activeMeta.concreteExample}</span>
        </div>
      </div>

      <div className="cp-guide-prompt cp-row-between">
        <span>书写小提示：{activeMeta.writeInstruction}</span>
        <button
          type="button"
          className="cp-btn cp-btn-ghost cp-btn-sm"
          onClick={() => {
            setGuideOpen(false);
            noteInputRef.current?.focus();
          }}
        >
          去右侧写一句
        </button>
      </div>
    </div>
  ) : null;

  const coreWorkshopTopSlot = (
    <>
      {tierBar}
      {guideDrawer}
    </>
  );

  const activeHistoryCount = useMemo(() => {
    switch (activeWorkshop) {
      case "pie":
        return pieSnapshots.length;
      case "referee":
        return refereeRewrites.length;
      case "experiment":
        return experimentRecords.length;
      case "up":
        return coolDownNotes.length;
      case "phrases":
        return customSwaps.length;
      case "rule":
        return ruleRewrites.length;
      case "bedtime":
        return bedtimeClosures.length;
      case "compare":
        return compareNotes.length;
      case "handoff":
        return handoffNotes.length;
      case "repair":
        return repairRecords.length;
      default:
        return 0;
    }
  }, [
    activeWorkshop,
    pieSnapshots.length,
    refereeRewrites.length,
    experimentRecords.length,
    coolDownNotes.length,
    customSwaps.length,
    ruleRewrites.length,
    bedtimeClosures.length,
    compareNotes.length,
    handoffNotes.length,
    repairRecords.length,
  ]);

  const largestSlice = useMemo(
    () => [...currentSlices].sort((a, b) => b.pct - a.pct)[0] || null,
    [currentSlices],
  );

  const pieBudgetAnchors = useMemo(
    () => ifThenAnchors.filter((item) => item.source === "pie_l2_budget"),
    [ifThenAnchors],
  );
  const upBrakeAnchors = useMemo(
    () => ifThenAnchors.filter((item) => item.source === "up_l2_brake"),
    [ifThenAnchors],
  );
  const compareBoundaryAnchors = useMemo(
    () => ifThenAnchors.filter((item) => item.source === "compare_l2_boundary"),
    [ifThenAnchors],
  );
  const ruleExceptionRecords = useMemo(
    () => ruleRewrites.filter((item) => item.kind === "exception"),
    [ruleRewrites],
  );
  const bedtimeReviewedRecords = useMemo(
    () => bedtimeClosures.filter((item) => Boolean(item.morning_status)),
    [bedtimeClosures],
  );
  const handoffReviewedRecords = useMemo(
    () => handoffNotes.filter((item) => Boolean(item.review_status)),
    [handoffNotes],
  );

  const matchedRightPreview = useMemo(() => {
    if (
      tierRightPreview &&
      tierRightPreview.workshopKey === activeWorkshop &&
      tierRightPreview.tier === activeTier
    ) {
      return tierRightPreview;
    }
    if (activeWorkshop === "rule") {
      return {
        workshopKey: activeWorkshop,
        tier: activeTier,
        headline: ruleRewrites[0]?.flexible_guide || "把死规条松动成带疲惫余地的灵活指南",
        detail: `已留存 ${ruleRewrites.length} 条规则改写与疲惫例外`,
        stampLabel: ruleRewrites.length > 0 ? "已松动" : "待落印",
        stamped: ruleRewrites.length > 0,
      };
    }
    if (activeWorkshop === "bedtime") {
      return {
        workshopKey: activeWorkshop,
        tier: activeTier,
        headline: bedtimeClosures[0]?.steady_thing || "今晚先把打转小事放进明早抽屉",
        detail: `已温和合上今天 ${bedtimeClosures.length} 次`,
        stampLabel: bedtimeClosures.length > 0 ? "安心收尾" : "待落印",
        stamped: bedtimeClosures.length > 0,
      };
    }
    if (activeWorkshop === "compare") {
      return {
        workshopKey: activeWorkshop,
        tier: activeTier,
        headline: compareNotes[0]?.next_step || "扣屏降温，退回自家今晚这一小步",
        detail: `断比较留档 ${compareNotes.length} 条`,
        stampLabel: compareNotes.length > 0 ? "回到自家" : "待落印",
        stamped: compareNotes.length > 0,
      };
    }
    if (activeWorkshop === "handoff") {
      return {
        workshopKey: activeWorkshop,
        tier: activeTier,
        headline: handoffNotes[0]?.task_title || "挑一件低风险小事留出 15 分钟喘息",
        detail: `放手分工小约定 ${handoffNotes.length} 条`,
        stampLabel: handoffNotes.length > 0 ? "守住底线" : "待落印",
        stamped: handoffNotes.length > 0,
      };
    }
    if (activeWorkshop === "repair") {
      return {
        workshopKey: activeWorkshop,
        tier: activeTier,
        headline: repairRecords[0]?.full_phrase || "确认已降到 7 分以下，再温和补一句修复",
        detail: `去羞耻修复记录 ${repairRecords.length} 条`,
        stampLabel: repairRecords.length > 0 ? "温和重连" : "待落印",
        stamped: repairRecords.length > 0,
      };
    }
    return {
      workshopKey: activeWorkshop,
      tier: activeTier,
      headline: activeMeta.title,
      detail: activeTier === "l2" ? "在左侧动手操作，这里会实时同步你的落印预览。" : WORKSHOP_L3_TAKEAWAYS[activeWorkshop],
      stampLabel: activeMastery.total > 0 ? `已记 ${activeMastery.total} 次` : "轻起步",
      stamped: activeMastery.total > 0,
    };
  }, [
    tierRightPreview,
    activeWorkshop,
    activeTier,
    ruleRewrites,
    bedtimeClosures,
    compareNotes,
    handoffNotes,
    repairRecords,
    activeMeta.title,
    activeMastery.total,
  ]);

  const activeTierStamp =
    lastStampFeedback &&
    lastStampFeedback.workshopKey === activeWorkshop &&
    lastStampFeedback.tier === activeTier
      ? lastStampFeedback
      : null;

  const activeWorkshopAccumulatedCount = useMemo(() => {
    if (activeWorkshop === "pie") return pieSnapshots.length + pieBudgetAnchors.length;
    if (activeWorkshop === "up") return coolDownNotes.length + upBrakeAnchors.length;
    if (activeWorkshop === "phrases") return customSwaps.length + effectivePhrases.length;
    if (activeWorkshop === "compare") return compareNotes.length + compareBoundaryAnchors.length;
    return activeHistoryCount;
  }, [
    activeWorkshop,
    pieSnapshots.length,
    pieBudgetAnchors.length,
    coolDownNotes.length,
    upBrakeAnchors.length,
    customSwaps.length,
    effectivePhrases.length,
    compareNotes.length,
    compareBoundaryAnchors.length,
    activeHistoryCount,
  ]);

  const threeTierInkDrops = (
    <div className="s17-w15-aside-tiers" role="group" aria-label="本工坊三阶留痕切换">
      {(
        [
          { key: "l1" as WorkshopTierKey, label: "入门", count: activeMastery.l1 },
          { key: "l2" as WorkshopTierKey, label: "深化", count: activeMastery.l2 },
          { key: "l3" as WorkshopTierKey, label: "沉淀", count: activeMastery.l3 },
        ] as const
      ).map((item) => {
        const isCurrent = activeTier === item.key;
        const filled = item.count > 0;
        return (
          <button
            key={item.key}
            type="button"
            className={`s17-w15-aside-tier-pip${filled ? " is-filled" : ""}${
              isCurrent ? " is-current" : ""
            }`}
            aria-pressed={isCurrent}
            onClick={() => switchTier(item.key)}
          >
            <span className="s17-cap-ink-drop" aria-hidden="true" />
            <span>{item.label}</span>
            <strong className="cp-tabular">{item.count}</strong>
          </button>
        );
      })}
    </div>
  );

  const asideSyncStrip = (
    <div className="s17-w15-aside-sync-box">
      <div className="cp-row-between">
        <span className="cp-help">记录同步状态</span>
        <span className={`cp-topic-sync-badge is-${syncStatus}`} role="status">
          <span className="cp-topic-sync-dot" aria-hidden="true" />
          <span>{SYNC_STATUS_SHORT[syncStatus]}</span>
          {syncStatus === "guest" ? (
            <AppLink to="/login?next=%2Fcompanion%2Ftopic" className="cp-topic-sync-login">
              去登录
            </AppLink>
          ) : null}
        </span>
      </div>
      {budgetNotice ? (
        <p className="s17-w15-budget-warn" role="alert">
          {budgetNotice}
        </p>
      ) : null}
    </div>
  );

  return (
    <CompanionShell title="松动完美工坊" disableEffects={isHighStressOrRisk}>
      {/* High-Stress / High-Risk DK-09 Official Hotline & Safety Banner */}
      {isHighStressOrRisk ? (
        <section
          className="cp-banner-safety cp-ws-safety-lock"
          role="alert"
          aria-live="assertive"
        >
          <div className="cp-row-between">
            <strong>此刻优先照顾安全与平稳呼吸（已自动静默页面装饰动效）</strong>
            {cloudRiskReceipt ? (
              <button
                type="button"
                className="cp-btn cp-btn-ghost cp-btn-sm"
                onClick={() => setCloudRiskReceipt(null)}
              >
                我知道了
              </button>
            ) : null}
          </div>
          <p>
            {cloudRiskReceipt?.safe_response ||
              "感受到此刻情绪紧绷偏高或存在安全压力。先不必强撑完成练习，请暂停手头事务，必要时立刻联系身边可信任的人或拨打官方援助热线："}
          </p>
          <div className="cp-ws-hotline-strip" aria-label="官方求助热线">
            {DK09_OFFICIAL_HOTLINES.map((h) => (
              <a key={h.number} href={`tel:${h.number}`} className="cp-ws-hotline-chip">
                <strong>{h.number}</strong>
                <span>{h.name}</span>
              </a>
            ))}
            <AppLink to="/emergency" className="cp-btn cp-btn-danger cp-btn-sm">
              打开紧急求助指引
            </AppLink>
          </div>
        </section>
      ) : null}

      {/* Capability Filter Bar + Child Stage Strip + 10-Workshop Switcher */}
      <div className="cp-topic-header-wrap">
        <div className="cp-topic-filter-row">
          <div className="cp-ws-cap-filters" role="group" aria-label="按当前需要筛选 10 套工坊">
            {CAPABILITY_FILTERS.map((cap) => {
              const active = capabilityFilter === cap.key;
              return (
                <button
                  key={cap.key}
                  type="button"
                  aria-pressed={active}
                  className={`cp-ws-cap-pill${active ? " is-active" : ""}`}
                  onClick={() => handleSelectCapability(cap.key)}
                >
                  {cap.label}
                </button>
              );
            })}
          </div>

          <div className="cp-topic-filter-right">
            <div className="cp-ws-stage-strip" role="group" aria-label="按孩子学段适配示例">
              {CHILD_STAGE_OPTIONS.map((st) => {
                const active = childStage === st.id;
                return (
                  <button
                    key={st.id}
                    type="button"
                    aria-pressed={active}
                    className={`cp-ws-stage-btn${active ? " is-active" : ""}`}
                    onClick={() => handleSelectChildStage(st.id)}
                  >
                    {st.shortLabel}
                  </button>
                );
              })}
            </div>

            <div className={`cp-topic-sync-badge is-${syncStatus}`} role="status" aria-live="polite">
              <span className="cp-topic-sync-dot" aria-hidden="true" />
              <span>{SYNC_STATUS_SHORT[syncStatus]}</span>
              {syncStatus === "guest" ? (
                <AppLink to="/login?next=%2Fcompanion%2Ftopic" className="cp-topic-sync-login">
                  去登录
                </AppLink>
              ) : null}
            </div>
          </div>
        </div>

        <div className="cp-topic-bar">
          <div className="cp-workshop-switcher" role="tablist" aria-label="切换松动完美 10 套循证工坊">
            {visibleWorkshops.map((item) => {
              const active = activeWorkshop === item.key;
              return (
                <button
                  key={item.key}
                  type="button"
                  role="tab"
                  id={`cp-ws-tab-${item.key}`}
                  aria-controls="cp-ws-tabpanel"
                  aria-selected={active}
                  tabIndex={active ? 0 : -1}
                  className={`cp-workshop-tab${active ? " is-active" : ""}`}
                  onClick={() => switchWorkshop(item.key)}
                  onKeyDown={(event) => handleWorkshopKeyDown(event, item.key)}
                >
                  <span>{item.title}</span>
                  <span className="cp-workshop-tab-cue">{item.toneCue}</span>
                </button>
              );
            })}
          </div>
        </div>

        <p className="cp-topic-routing-hint">
          全集 10 套循证工坊：发紧先「稳住」（先降温、合上今天），打转看「念头」（调音台、断比较），平稳再「松动」与「修复」
        </p>
      </div>

      {/* Dual-Pane Workspace */}
      <div
        className={`cp-topic-workspace${isHighStressOrRisk ? " s17-w15-quiet-lock" : ""}`}
        data-quiet-safety={isHighStressOrRisk ? "true" : undefined}
        id="cp-ws-tabpanel"
        role="tabpanel"
        aria-labelledby={`cp-ws-tab-${activeWorkshop}`}
      >
        {/* LEFT PANE: Active Workshop (Core 5 L1 untouched + Core 5 L2/L3 + Extension 5 L1/L2/L3) */}
        <div className="cp-stack">
          {isCoreWorkshopKey(activeWorkshop) ? (
            activeTier === "l1" ? (
              <>
                {activeWorkshop === "pie" && (
                  <ValuePieWorkshop
                    pieMode={pieMode}
                    onChangePieMode={handleChangePieMode}
                    nowSlices={nowSlices}
                    easeSlices={easeSlices}
                    easeEdited={easeEdited}
                    onChangeNowSlices={setNowSlices}
                    onChangeEaseSlices={handleChangeEaseSlices}
                    guideTrigger={guideTrigger}
                    guideDrawer={coreWorkshopTopSlot}
                  />
                )}

                {activeWorkshop === "referee" && (
                  <RefereeMixerWorkshop
                    quote={refereeQuote}
                    onChangeQuote={setRefereeQuote}
                    volume={refereeVolume}
                    onChangeVolume={setRefereeVolume}
                    reply={refereeCustomReply}
                    onChangeReply={setRefereeCustomReply}
                    guideTrigger={guideTrigger}
                    guideDrawer={coreWorkshopTopSlot}
                  />
                )}

                {activeWorkshop === "experiment" && (
                  <MicroExperimentWorkshop
                    expId={expId}
                    customExpLabel={customExpLabel}
                    onChangeCustomExpLabel={setCustomExpLabel}
                    onSelectExperiment={(id, defaultWorry) => {
                      setExpId(id);
                      if (id !== "custom" || defaultWorry) setWorryText(defaultWorry);
                    }}
                    worryScale={worryScale}
                    onChangeWorryScale={setWorryScale}
                    actualScale={actualScale}
                    onChangeActualScale={setActualScale}
                    worryText={worryText}
                    actualText={actualText}
                    recentCustomLabels={recentCustomExpLabels}
                    guideTrigger={guideTrigger}
                    guideDrawer={coreWorkshopTopSlot}
                  />
                )}

                {activeWorkshop === "up" && (
                  <CoolingCompassionWorkshop
                    upTemp={upTemp}
                    onChangeUpTemp={setUpTemp}
                    bodyParts={bodyParts}
                    onToggleBodyPart={toggleBodyPart}
                    friendText={friendText}
                    onChangeFriendText={setFriendText}
                    flippedToSelf={flippedToSelf}
                    onFlipToSelf={setFlippedToSelf}
                    selfNotice={selfNotice}
                    onChangeSelfNotice={setSelfNotice}
                    selfCommon={selfCommon}
                    onChangeSelfCommon={setSelfCommon}
                    selfKind={selfKind}
                    onChangeSelfKind={setSelfKind}
                    guideTrigger={guideTrigger}
                    guideDrawer={coreWorkshopTopSlot}
                  />
                )}

                {activeWorkshop === "phrases" && (
                  <PhraseFlipWorkshop
                    allSwaps={allSwaps}
                    customSwaps={customSwaps}
                    onAddCustomSwap={handleAddCustomSwap}
                    onDeleteCustomSwap={handleDeleteCustomSwap}
                    tonightPhrases={tonightPhrases}
                    onSaveTonightPhrase={saveTonightPhrase}
                    onRemoveTonightPhrase={removeTonightPhrase}
                    guideTrigger={guideTrigger}
                    guideDrawer={coreWorkshopTopSlot}
                  />
                )}
              </>
            ) : (
              <CoreWorkshopTiersPanel
                workshop={activeWorkshop}
                tier={activeTier}
                childStage={childStage}
                ownerUserId={ownerUserId}
                quietSafetyMode={isHighStressOrRisk}
                currentTension={activeTension}
                tierBar={tierBar}
                guideTrigger={guideTrigger}
                guideDrawer={guideDrawer}
                onSwitchTier={switchTier}
                onTierActionComplete={handleTierActionComplete}
                onRecordMastery={handleRecordWorkshopMastery}
                onPreviewChange={setTierRightPreview}
                onCopyText={(k, t) => void handleCopyInline(k, t)}
                copiedKey={copiedKey}
                nowSlices={nowSlices}
                easeSlices={easeSlices}
                easeEdited={easeEdited}
                pieSnapshots={pieSnapshots}
                refereeQuote={refereeQuote}
                onChangeRefereeQuote={setRefereeQuote}
                refereeVolume={refereeVolume}
                onChangeRefereeReply={setRefereeCustomReply}
                refereeRewrites={refereeRewrites}
                onAppendRefereeRewrite={(rec) =>
                  setRefereeRewrites((prev) => [rec, ...prev.filter((r) => r.id !== rec.id)].slice(0, 20))
                }
                experimentRecords={experimentRecords}
                onAdoptLadderExperiment={handleAdoptLadderExperiment}
                onRestoreExperimentAndJump={handleRestoreExperimentAndJump}
                onAppendExperimentRecord={handleAppendExperimentRecord}
                onUpdateExperimentRecord={handleUpdateExperimentRecord}
                upTemp={upTemp}
                coolDownNotes={coolDownNotes}
                onAppendCoolDownNote={(rec) =>
                  setCoolDownNotes((prev) => [rec, ...prev.filter((r) => r.id !== rec.id)].slice(0, 20))
                }
                phraseScenes={phraseScenes}
                customSwaps={customSwaps}
                onAddCustomSwap={handleAddCustomSwap}
                tonightPhrases={tonightPhrases}
                onSaveTonightPhrase={saveTonightPhrase}
                ifThenAnchors={ifThenAnchors}
                onAppendIfThenAnchor={handleAppendIfThenAnchor}
                effectivePhrases={effectivePhrases}
                onMarkPhraseEffective={handleMarkPhraseEffective}
              />
            )
          ) : (
            <ExtensionWorkshopsPanel
              workshop={activeWorkshop}
              tier={activeTier}
              childStage={childStage}
              disableEffects={isHighStressOrRisk}
              quietSafetyMode={isHighStressOrRisk}
              currentTension={activeTension}
              tierBar={tierBar}
              guideTrigger={guideTrigger}
              guideDrawer={guideDrawer}
              onSwitchWorkshop={switchWorkshop}
              onSwitchTier={switchTier}
              onTierActionComplete={handleTierActionComplete}
              onRecordMastery={handleRecordWorkshopMastery}
              onPreviewChange={setTierRightPreview}
              onCopyText={(k, t) => void handleCopyInline(k, t)}
              copiedKey={copiedKey}
              onSaveTonightPhrase={saveTonightPhrase}
              ruleSubMode={ruleSubMode}
              onChangeRuleSubMode={setRuleSubMode}
              ruleRewrites={ruleRewrites}
              onAppendRuleRewrite={handleAppendRuleRewrite}
              bedtimeClosures={bedtimeClosures}
              onAppendBedtimeClosure={handleAppendBedtimeClosure}
              onUpdateBedtimeClosure={handleUpdateBedtimeClosure}
              compareTemp={compareTemp}
              onChangeCompareTemp={setCompareTemp}
              handoffSafetyConfirmed={handoffSafetyConfirmed}
              onChangeHandoffSafetyConfirmed={setHandoffSafetyConfirmed}
              preventionNotes={preventionNotes}
              onAppendPreventionNote={handleAppendPreventionNote}
              onUpdatePreventionNote={handleUpdatePreventionNote}
              repairTemp={repairTemp}
              onChangeRepairTemp={setRepairTemp}
              repairRecords={repairRecords}
              onAppendRepairRecord={handleAppendRepairRecord}
              onUpdateRepairRecord={handleUpdateRepairRecord}
              ifThenAnchors={ifThenAnchors}
              onAppendIfThenAnchor={handleAppendIfThenAnchor}
            />
          )}
        </div>

        {/* RIGHT PANE: Dynamic 3-Tier Sticky Inspector Panel */}
        <aside
          className={`cp-card cp-stack cp-topic-aside-sticky cp-topic-aside-host${
            isHighStressOrRisk ? " s17-w15-quiet-lock" : ""
          }`}
          aria-label={
            activeTier === "l2"
              ? "深化落印台与近期锚点"
              : activeTier === "l3"
                ? "沉淀手账笺与规律图谱入口"
                : "记下此刻与记录回看"
          }
        >
          {activeTier === "l1" ? (
            <>
              {allowEmptySpotArt && releasePulseSeq > 0 ? (
                <div key={releasePulseSeq} className="cp-topic-release-burst" aria-hidden="true">
                  <span className="cp-topic-release-dot d1" />
                  <span className="cp-topic-release-dot d2" />
                  <span className="cp-topic-release-dot d3" />
                  <span className="cp-topic-release-dot d4" />
                  <span className="cp-topic-release-dot d5" />
                  <span className="cp-topic-release-dot d6" />
                  <span className="cp-topic-release-dot d7" />
                  <span className="cp-topic-release-dot d8" />
                </div>
              ) : null}

              {budgetNotice ? (
                <p className="s17-w15-budget-warn" role="alert">
                  {budgetNotice}
                </p>
              ) : null}

              <div className="cp-topic-aside-head">
            <div className="cp-topic-aside-title-wrap">
              <h3 className="cp-card-title">记下此刻</h3>
              {allowEmptySpotArt ? (
                <svg
                  className="cp-topic-brush-line"
                  viewBox="0 0 140 10"
                  fill="none"
                  preserveAspectRatio="none"
                  aria-hidden="true"
                >
                  <path
                    d="M3 6.5 C34 2.8, 86 2.6, 136 5.6"
                    stroke="currentColor"
                    strokeWidth="3.4"
                    strokeLinecap="round"
                  />
                </svg>
              ) : null}
            </div>
            <div className="cp-topic-live-sync cp-tabular" aria-live="polite">
              {activeWorkshop === "pie" && (
                <span>
                  当前{pieMode === "now" ? "分配" : "想松动"}共 {currentSlices.length} 块，最大占比为「
                  {largestSlice?.label || ""}」{largestSlice?.pct || 0}%
                </span>
              )}
              {activeWorkshop === "referee" && (
                <span>当前内在裁判音量：{refereeVolume} / 10</span>
              )}
              {activeWorkshop === "experiment" && (
                <span>
                  事前担心 {worryScale} 分
                  {actualScale !== null
                    ? `，事后实际 ${actualScale} 分${worryScale > actualScale ? `（轻了 ${worryScale - actualScale} 分）` : ""}`
                    : "，待标记事后实际"}
                </span>
              )}
              {activeWorkshop === "up" && (
                <span>
                  当前情绪温度：{upTemp} / 10
                  {bodyParts.length > 0 ? `，紧绷处：${bodyParts.join("、")}` : ""}
                </span>
              )}
              {activeWorkshop === "phrases" && (
                <span>
                  已收藏今晚试一句 {tonightPhrases.length} 句，管用话术 {effectivePhrases.length} 句
                </span>
              )}
              {activeWorkshop === "rule" && (
                <span>已留存弹性指南与拆解记录 {ruleRewrites.length} 条</span>
              )}
              {activeWorkshop === "bedtime" && (
                <span>已温和合上今天 {bedtimeClosures.length} 次，全程米纸暖亮</span>
              )}
              {activeWorkshop === "compare" && (
                <span>当前刷群心慌温度：{compareTemp} / 10，断比较记录 {compareNotes.length} 条</span>
              )}
              {activeWorkshop === "handoff" && (
                <span>
                  {handoffSafetyConfirmed ? "已确认安全前提（单人私密）" : "待确认安全前提"}，小约定{" "}
                  {handoffNotes.length} 条
                </span>
              )}
              {activeWorkshop === "repair" && (
                <span>
                  当前紧绷温度：{repairTemp === null ? "尚未点选" : `${repairTemp} / 10`}，修复记录{" "}
                  {repairRecords.length} 条
                </span>
              )}
            </div>
          </div>

          {activeWorkshop === "referee" && (
            <div className="cp-field">
              <label className="cp-label" htmlFor="referee-reply-edit">
                我想换一句对自己说（可直接微调）
              </label>
              <textarea
                id="referee-reply-edit"
                className="cp-textarea cp-topic-reply-input"
                value={refereeCustomReply}
                onChange={(e) => setRefereeCustomReply(e.target.value)}
              />
            </div>
          )}

          {activeWorkshop === "experiment" && (
            <div className="cp-stack-sm">
              <div className="cp-field">
                <label className="cp-label" htmlFor="exp-worry">
                  担心会发生
                </label>
                <input
                  id="exp-worry"
                  type="text"
                  className="cp-input"
                  value={worryText}
                  onChange={(e) => setWorryText(e.target.value)}
                  placeholder="比如：对方会觉得我敷衍"
                />
              </div>
              <div className="cp-field">
                <label className="cp-label" htmlFor="exp-actual">
                  实际发生了（做完后或回顾类似经历填写）
                </label>
                <input
                  id="exp-actual"
                  type="text"
                  className="cp-input"
                  value={actualText}
                  onChange={(e) => setActualText(e.target.value)}
                  placeholder="比如：大家照常吃饭，没人提起"
                />
              </div>
            </div>
          )}

          {activeWorkshop === "up" && (
            <div className="cp-topic-up-preview">
              <span className="cp-help cp-topic-preview-label">自我关怀三句话预览</span>
              <p className="cp-help cp-topic-preview-text">
                {flippedToSelf && (selfNotice || selfKind)
                  ? `觉察：${selfNotice || "已标注情绪温度"}；善待自己：${selfKind || "待微调"}`
                  : "完成左侧翻卡后，你写给自己的三句话会自动汇总到这里一起保存。"}
              </p>
            </div>
          )}

          <div className="cp-field">
            <label className="cp-label" htmlFor="workshop-note">
              {activeWorkshop === "pie"
                ? "写一句你对这张饼图的观察"
                : "补充一句具体情境（可选）"}
            </label>
            <textarea
              ref={noteInputRef}
              id="workshop-note"
              className="cp-textarea"
              value={noteText}
              onChange={(e) => setNoteText(e.target.value)}
              placeholder={
                activeWorkshop === "pie"
                  ? "例如：拉出「养育与陪伴」时心里很慌，今晚想先给「身体与休息」留出 10 分钟。"
                  : "写一句具体的小事或感受，不用追求完整。"
              }
            />
          </div>

          {rightSubmitBlockedReason ? (
            <p className="cp-help" role="status">
              {rightSubmitBlockedReason}
            </p>
          ) : null}

          {/* Single Solid Primary Button on Page */}
          <button
            type="button"
            className="cp-btn cp-btn-primary cp-btn-full"
            disabled={feedbackLoading || Boolean(rightSubmitBlockedReason)}
            onClick={() => void handleSubmitWorkshop(false)}
          >
            {feedbackLoading
              ? "正在生成即时回应…"
              : activeWorkshop === "pie"
                ? "保存饼图快照并看回应"
                : "保存并获取即时回应"}
          </button>

          {feedbackError && (
            <div className="cp-topic-feedback-error" role="status">
              <p>{feedbackError}</p>
              <button
                type="button"
                className="cp-btn cp-btn-outline cp-btn-sm"
                disabled={feedbackLoading}
                onClick={() => void handleSubmitWorkshop(false)}
              >
                重试
              </button>
            </div>
          )}

          <WritingFeedbackPanel
            result={feedbackResult}
            savedAt={feedbackSavedAt}
            loading={feedbackLoading}
            showQualityGate={qualityGateActive}
            onFocusInput={() => {
              setQualityGateActive(false);
              noteInputRef.current?.focus();
            }}
            onContinueAnyway={() => setQualityGateActive(false)}
          />

          {/* 「今晚试一句」收藏清单 */}
          {(activeWorkshop === "phrases" || activeWorkshop === "repair" || tonightPhrases.length > 0) && (
            <section className="cp-section-divider cp-stack-sm" aria-label="今晚试一句收藏清单">
              <div className="cp-row-between">
                <span className="cp-label">「今晚试一句」收藏清单</span>
                <span className="cp-help cp-tabular">{tonightPhrases.length} 句</span>
              </div>
              {tonightPhrases.length === 0 ? (
                <p className="cp-help">
                  翻到稳住重说版或三步修复后点「收藏今晚试一句」，完整句子会留在这里，随时可一键复制。
                </p>
              ) : (
                <div className="cp-topic-tonight-list">
                  {tonightPhrases.slice(0, 8).map((phrase, idx) => {
                    const key = `tonight-${idx}-${phrase.slice(0, 12)}`;
                    const clean = safeNormalizePhraseText(phrase);
                    return (
                      <div key={`${idx}-${clean}`} className="cp-topic-tonight-item">
                        <p className="cp-topic-tonight-text">“{clean}”</p>
                        <div className="cp-topic-tonight-actions">
                          <button
                            type="button"
                            className="cp-topic-inline-action"
                            aria-live="polite"
                            onClick={() => void handleCopyInline(key, clean)}
                          >
                            {copiedKey === key ? "已复制" : "复制"}
                          </button>
                          <button
                            type="button"
                            className="cp-topic-inline-action is-muted"
                            onClick={() => removeTonightPhrase(clean)}
                          >
                            移出
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          )}

          {/* 「最近 5 条记录回看」：覆盖全部 10 套工坊 */}
          <section className="cp-section-divider cp-stack-sm" aria-label="最近 5 条记录回看">
            <div className="cp-row-between">
              <span className="cp-label">最近 5 条记录回看</span>
              <span className="cp-help cp-tabular">
                {activeHistoryCount > 0 ? `共 ${activeHistoryCount} 条` : "暂无记录"}
              </span>
            </div>

            {activeHistoryCount === 0 ? (
              <div className="cp-topic-history-empty">
                {allowEmptySpotArt ? <EmptyHistoryGlyph workshop={activeWorkshop} /> : null}
                <p className="cp-help">{activeMeta.emptyHistoryCopy}</p>
              </div>
            ) : (
              <div className="cp-topic-history-list">
                {activeWorkshop === "pie" &&
                  pieSnapshots.slice(0, 5).map((snap) => (
                    <div key={snap.id} className="cp-topic-history-item">
                      <div className="cp-row-between">
                        <strong className="cp-topic-snapshot-title">{snap.modeLabel}</strong>
                        <span className="cp-help cp-tabular">{formatDisplayTimestamp(snap.savedAt)}</span>
                      </div>
                      <p className="cp-help cp-topic-snapshot-summary">{snap.summary}</p>
                      {snap.note ? <p className="cp-topic-snapshot-note">{snap.note}</p> : null}
                    </div>
                  ))}

                {activeWorkshop === "referee" &&
                  refereeRewrites.slice(0, 5).map((rec) => {
                    const key = `hist-ref-${rec.id}`;
                    return (
                      <div key={rec.id} className="cp-topic-history-item">
                        <div className="cp-row-between">
                          <strong className="cp-topic-snapshot-title cp-tabular">
                            音量 {rec.volume} / 10
                          </strong>
                          <span className="cp-help cp-tabular">{formatDisplayTimestamp(rec.savedAt)}</span>
                        </div>
                        {rec.quote ? (
                          <p className="cp-help cp-topic-snapshot-summary">原句：{rec.quote}</p>
                        ) : null}
                        <p className="cp-topic-snapshot-note">回应：{rec.reply}</p>
                        <div className="cp-topic-tonight-actions">
                          <button
                            type="button"
                            className="cp-topic-inline-action"
                            onClick={() => void handleCopyInline(key, rec.reply)}
                          >
                            {copiedKey === key ? "已复制回应" : "复制回应"}
                          </button>
                        </div>
                      </div>
                    );
                  })}

                {activeWorkshop === "experiment" &&
                  experimentRecords.slice(0, 5).map((rec) => {
                    const gap = rec.actual_scale !== null ? rec.worry_scale - rec.actual_scale : null;
                    return (
                      <div key={rec.id} className="cp-topic-history-item">
                        <div className="cp-row-between">
                          <strong className="cp-topic-snapshot-title">{rec.label}</strong>
                          <span className="cp-help cp-tabular">{formatDisplayTimestamp(rec.savedAt)}</span>
                        </div>
                        <p className="cp-help cp-tabular cp-topic-history-delta">
                          {rec.actual_scale !== null
                            ? `担心 ${rec.worry_scale} → 实际 ${rec.actual_scale}${gap !== null && gap > 0 ? `（比预期轻 ${gap} 分）` : ""}`
                            : `事前担心 ${rec.worry_scale} / 10（待补记事后实际）`}
                        </p>
                        {rec.actual ? (
                          <p className="cp-topic-snapshot-note">实际：{rec.actual}</p>
                        ) : rec.worry ? (
                          <p className="cp-topic-snapshot-note">担心：{rec.worry}</p>
                        ) : null}
                        <div className="cp-topic-tonight-actions">
                          <button
                            type="button"
                            className="cp-topic-inline-action"
                            onClick={() => handleRestoreExperimentAndJump(rec)}
                          >
                            {rec.actual_scale === null ? "带入补记事后" : "回填对照"}
                          </button>
                        </div>
                      </div>
                    );
                  })}

                {activeWorkshop === "up" &&
                  coolDownNotes.slice(0, 5).map((rec) => (
                    <div key={rec.id} className="cp-topic-history-item">
                      <div className="cp-row-between">
                        <strong className="cp-topic-snapshot-title cp-tabular">
                          情绪温度 {rec.temp} / 10
                        </strong>
                        <span className="cp-help cp-tabular">{formatDisplayTimestamp(rec.savedAt)}</span>
                      </div>
                      {rec.body_parts.length > 0 ? (
                        <p className="cp-help cp-topic-snapshot-summary">
                          身体紧绷：{rec.body_parts.join("、")}
                        </p>
                      ) : null}
                      <p className="cp-topic-snapshot-note">
                        {rec.self_kind || rec.self_notice || rec.note}
                      </p>
                    </div>
                  ))}

                {activeWorkshop === "phrases" &&
                  customSwaps.slice(0, 5).map((swap) => {
                    const key = `hist-swap-${swap.id}`;
                    const cleanBetter = safeNormalizePhraseText(swap.better_phrase);
                    return (
                      <div key={swap.id} className="cp-topic-history-item">
                        <div className="cp-row-between">
                          <strong className="cp-topic-snapshot-title">
                            {safeNormalizePhraseScene(swap.scene)}
                          </strong>
                          <button
                            type="button"
                            className="cp-topic-inline-action"
                            onClick={() => void handleCopyInline(key, cleanBetter)}
                          >
                            {copiedKey === key ? "已复制" : "复制换法"}
                          </button>
                        </div>
                        <p className="cp-help cp-topic-snapshot-summary">
                          原话：{safeNormalizePhraseText(swap.raw_phrase)}
                        </p>
                        <p className="cp-topic-snapshot-note">重说：{cleanBetter}</p>
                      </div>
                    );
                  })}

                {activeWorkshop === "rule" &&
                  ruleRewrites.slice(0, 5).map((rec) => (
                    <div key={rec.id} className="cp-topic-history-item">
                      <div className="cp-row-between">
                        <strong className="cp-topic-snapshot-title">
                          {rec.kind === "error"
                            ? "失误三层拆解"
                            : rec.kind === "exception"
                              ? `${rec.scene || "日常"}疲惫例外`
                              : "必须改为灵活指南"}
                        </strong>
                        <span className="cp-help cp-tabular">{formatDisplayTimestamp(rec.savedAt)}</span>
                      </div>
                      <p className="cp-topic-snapshot-note">
                        {rec.flexible_guide || rec.exception_clause || rec.summary || rec.fact}
                      </p>
                    </div>
                  ))}

                {activeWorkshop === "bedtime" &&
                  bedtimeClosures.slice(0, 5).map((rec) => (
                    <div key={rec.id} className="cp-topic-history-item">
                      <div className="cp-row-between">
                        <strong className="cp-topic-snapshot-title">
                          {rec.drawer_put ? `已存${rec.drawer_time || "明早抽屉"}` : "合上今天"}
                        </strong>
                        <span className="cp-help cp-tabular">{formatDisplayTimestamp(rec.savedAt)}</span>
                      </div>
                      {rec.worry_text ? (
                        <p className="cp-help cp-topic-snapshot-summary">抽屉小事：{rec.worry_text}</p>
                      ) : null}
                      {rec.steady_thing ? (
                        <p className="cp-topic-snapshot-note">做稳小事：{rec.steady_thing}</p>
                      ) : null}
                    </div>
                  ))}

                {activeWorkshop === "compare" &&
                  compareNotes.slice(0, 5).map((rec) => (
                    <div key={rec.id} className="cp-topic-history-item">
                      <div className="cp-row-between">
                        <strong className="cp-topic-snapshot-title">
                          {rec.trigger_source || "断比较降温"}
                        </strong>
                        <span className="cp-help cp-tabular">{formatDisplayTimestamp(rec.savedAt)}</span>
                      </div>
                      <p className="cp-help cp-tabular cp-topic-history-delta">
                        {rec.after_temp !== null && rec.after_temp !== undefined
                          ? `心慌 ${rec.before_temp ?? 6} → ${rec.after_temp} 分`
                          : `降温前 ${rec.before_temp ?? 6} 分（待到「沉淀」补记）`}
                      </p>
                      {rec.next_step ? <p className="cp-topic-snapshot-note">{rec.next_step}</p> : null}
                    </div>
                  ))}

                {activeWorkshop === "handoff" &&
                  handoffNotes.slice(0, 5).map((rec) => (
                    <div key={rec.id} className="cp-topic-history-item">
                      <div className="cp-row-between">
                        <strong className="cp-topic-snapshot-title">
                          {rec.task_title || "放手分工小约定"}
                        </strong>
                        <span className="cp-help cp-tabular">{formatDisplayTimestamp(rec.savedAt)}</span>
                      </div>
                      {rec.rest_plan ? (
                        <p className="cp-topic-snapshot-note">喘息事：{rec.rest_plan}</p>
                      ) : null}
                    </div>
                  ))}

                {activeWorkshop === "repair" &&
                  repairRecords.slice(0, 5).map((rec) => {
                    const key = `hist-rep-${rec.id}`;
                    const phrase = rec.full_phrase || rec.step1_ack || "";
                    return (
                      <div key={rec.id} className="cp-topic-history-item">
                        <div className="cp-row-between">
                          <strong className="cp-topic-snapshot-title cp-tabular">
                            {rec.temp !== null && rec.temp !== undefined
                              ? `降温后 ${rec.temp} / 10`
                              : "温和修复"}
                          </strong>
                          <span className="cp-help cp-tabular">{formatDisplayTimestamp(rec.savedAt)}</span>
                        </div>
                        <p className="cp-topic-snapshot-note">{phrase}</p>
                        {phrase ? (
                          <div className="cp-topic-tonight-actions">
                            <button
                              type="button"
                              className="cp-topic-inline-action"
                              onClick={() => void handleCopyInline(key, phrase)}
                            >
                              {copiedKey === key ? "已复制" : "复制话术"}
                            </button>
                          </div>
                        ) : null}
                      </div>
                    );
                  })}
              </div>
            )}
          </section>
            </>
          ) : activeTier === "l2" ? (
            /* ==================== L2 RIGHT RAIL: 深化落印台 ==================== */
            <div className="cp-stack s17-w15-aside-pane">
              <div className="cp-topic-aside-head">
                <div className="cp-row-between">
                  <div className="cp-topic-aside-title-wrap">
                    <h3 className="cp-card-title">深化落印台</h3>
                    {allowEmptySpotArt ? (
                      <svg
                        className="cp-topic-brush-line"
                        viewBox="0 0 140 10"
                        fill="none"
                        preserveAspectRatio="none"
                        aria-hidden="true"
                      >
                        <path
                          d="M3 6.5 C34 2.8, 86 2.6, 136 5.6"
                          stroke="currentColor"
                          strokeWidth="3.4"
                          strokeLinecap="round"
                        />
                      </svg>
                    ) : null}
                  </div>
                  {InkStampSeal ? (
                    <InkStampSeal
                      label={activeTierStamp?.stampLabel || matchedRightPreview.stampLabel || "待落印"}
                      stamped={Boolean(activeTierStamp || matchedRightPreview.stamped)}
                      tone={activeTierStamp ? "vermilion" : "celadon"}
                      size="sm"
                      quietSafetyMode={isHighStressOrRisk}
                      currentTension={activeTension}
                    />
                  ) : null}
                </div>
                <p className="cp-help">当前工坊：{activeMeta.title}（深化微承诺实时预览）</p>
              </div>

              {/* Live L2 Micro-Commitment Preview Card */}
              <div className="s17-w15-aside-preview-card" aria-live="polite">
                <span className="s17-w15-aside-kicker">此刻落印预览</span>
                <strong className="s17-w15-aside-headline">{matchedRightPreview.headline}</strong>
                {matchedRightPreview.detail ? (
                  <p className="cp-help">{matchedRightPreview.detail}</p>
                ) : null}
                {activeTierStamp ? (
                  <p className="s17-w15-aside-stamp-meta cp-tabular">
                    刚刚于 {activeTierStamp.savedAt} 落印「{activeTierStamp.stampLabel}」
                  </p>
                ) : null}
              </div>

              {/* 3-Tier Ink-Drop Progress (入门 / 深化 / 沉淀) */}
              <div className="cp-stack-xs">
                <span className="cp-label">本工坊三阶留痕</span>
                {threeTierInkDrops}
              </div>

              {asideSyncStrip}

              {/* Quick Jump Controls */}
              <div className="s17-w15-aside-nav-stack">
                <button
                  type="button"
                  className="cp-btn cp-btn-tonal cp-btn-full"
                  onClick={() => switchTier("l3")}
                >
                  去「沉淀」翻看手账与对照 →
                </button>
                <button
                  type="button"
                  className="cp-btn cp-btn-outline cp-btn-sm cp-btn-full"
                  onClick={() => switchTier("l1")}
                >
                  回「入门」继续调松动
                </button>
              </div>

              {/* Recent L2 Anchors / Records Relevant to Active Workshop */}
              <section className="cp-section-divider cp-stack-sm" aria-label="本工坊近期深化记录">
                <div className="cp-row-between">
                  <span className="cp-label">近期深化落印</span>
                  <span className="cp-help cp-tabular">已深化 {activeMastery.l2} 次</span>
                </div>

                {activeWorkshop === "pie" && (
                  pieBudgetAnchors.length > 0 ? (
                    <div className="cp-topic-history-list">
                      {pieBudgetAnchors.slice(0, 4).map((anc) => (
                        <div key={anc.id} className="cp-topic-history-item">
                          <strong className="cp-topic-snapshot-title">{anc.trigger}</strong>
                          <p className="cp-topic-snapshot-note">{anc.action}</p>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="cp-help">在左侧将一块非育儿切片放入时间格并落印，你的 15 分钟微预算会立刻留在这里。</p>
                  )
                )}

                {activeWorkshop === "referee" && (
                  refereeRewrites.length > 0 ? (
                    <div className="cp-topic-history-list">
                      {refereeRewrites.slice(0, 4).map((rec) => {
                        const copyId = `aside-l2-ref-${rec.id}`;
                        return (
                          <div key={rec.id} className="cp-topic-history-item">
                            <div className="cp-row-between">
                              <strong className="cp-topic-snapshot-title cp-tabular">
                                音量 {rec.volume} / 10
                              </strong>
                              <button
                                type="button"
                                className="cp-topic-inline-action"
                                onClick={() => void handleCopyInline(copyId, rec.reply)}
                              >
                                {copiedKey === copyId ? "已复制" : "复制"}
                              </button>
                            </div>
                            <p className="cp-topic-snapshot-note">{rec.reply}</p>
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <p className="cp-help">在左侧完成三步拨雾并落印后，友善回应会立刻同步到这里。</p>
                  )
                )}

                {activeWorkshop === "experiment" && (
                  experimentRecords.length > 0 ? (
                    <div className="cp-topic-history-list">
                      {experimentRecords.slice(0, 4).map((rec) => (
                        <div key={rec.id} className="cp-topic-history-item">
                          <div className="cp-row-between">
                            <strong className="cp-topic-snapshot-title">{rec.label}</strong>
                            <span className="cp-help cp-tabular">
                              {rec.actual_scale !== null
                                ? `${rec.worry_scale} → ${rec.actual_scale}`
                                : `预计 ${rec.worry_scale} 分`}
                            </span>
                          </div>
                          {rec.actual_scale === null ? (
                            <div className="cp-topic-tonight-actions">
                              <button
                                type="button"
                                className="cp-topic-inline-action"
                                onClick={() => switchTier("l3")}
                              >
                                去沉淀原地补记
                              </button>
                            </div>
                          ) : null}
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="cp-help">拨动左侧 2 到 6 分阶梯拨盘并存下实验签，会在这里保留待核对清单。</p>
                  )
                )}

                {activeWorkshop === "up" && (
                  upBrakeAnchors.length > 0 ? (
                    <div className="cp-topic-history-list">
                      {upBrakeAnchors.slice(0, 4).map((anc) => (
                        <div key={anc.id} className="cp-topic-history-item">
                          <strong className="cp-topic-snapshot-title">察觉：{anc.trigger}</strong>
                          <p className="cp-topic-snapshot-note">刹车：{anc.action}</p>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="cp-help">在左侧人体轮廓点亮一个早 10 秒信号并落印，你的刹车签会留在这里。</p>
                  )
                )}

                {activeWorkshop === "phrases" && (
                  customSwaps.length > 0 ? (
                    <div className="cp-topic-history-list">
                      {customSwaps.slice(0, 4).map((sw) => {
                        const copyId = `aside-l2-sw-${sw.id}`;
                        const cleanBetter = safeNormalizePhraseText(sw.better_phrase);
                        return (
                          <div key={sw.id} className="cp-topic-history-item">
                            <div className="cp-row-between">
                              <strong className="cp-topic-snapshot-title">
                                {safeNormalizePhraseScene(sw.scene)}
                              </strong>
                              <button
                                type="button"
                                className="cp-topic-inline-action"
                                onClick={() => void handleCopyInline(copyId, cleanBetter)}
                              >
                                {copiedKey === copyId ? "已复制" : "复制"}
                              </button>
                            </div>
                            <p className="cp-topic-snapshot-note">“{cleanBetter}”</p>
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <p className="cp-help">在左侧 3D 宣纸卡落印制卡后，你的专属双面卡和今晚试一句会留在这里。</p>
                  )
                )}

                {activeWorkshop === "rule" && (
                  ruleExceptionRecords.length > 0 ? (
                    <div className="cp-topic-history-list">
                      {ruleExceptionRecords.slice(0, 4).map((rec) => (
                        <div key={rec.id} className="cp-topic-history-item">
                          <strong className="cp-topic-snapshot-title">
                            {rec.scene || "日常"}低电量例外
                          </strong>
                          <p className="cp-topic-snapshot-note">{rec.exception_clause}</p>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="cp-help">转动左侧四情境转盘并落印，你的低电量疲惫例外会立刻同步到这里。</p>
                  )
                )}

                {activeWorkshop === "bedtime" && (
                  bedtimeReviewedRecords.length > 0 ? (
                    <div className="cp-topic-history-list">
                      {bedtimeReviewedRecords.slice(0, 4).map((rec) => (
                        <div key={rec.id} className="cp-topic-history-item">
                          <strong className="cp-topic-snapshot-title">
                            {rec.morning_status === "handled"
                              ? "已顺手处理"
                              : rec.morning_status === "not_serious"
                                ? "白天看没那么重"
                                : "再往后缓一步"}
                          </strong>
                          <p className="cp-topic-snapshot-note">{rec.worry_text}</p>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="cp-help">在左侧轻划次日晨间抽屉纸笺后，分拣记录会温和留在这里。</p>
                  )
                )}

                {activeWorkshop === "compare" && (
                  compareBoundaryAnchors.length > 0 ? (
                    <div className="cp-topic-history-list">
                      {compareBoundaryAnchors.slice(0, 4).map((anc) => (
                        <div key={anc.id} className="cp-topic-history-item">
                          <strong className="cp-topic-snapshot-title">看群减噪锚点</strong>
                          <p className="cp-topic-snapshot-note">{anc.action}</p>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="cp-help">拖动左侧社媒噪声滤网并落印锚点，你的减噪边界会同步到这里。</p>
                  )
                )}

                {activeWorkshop === "handoff" && (
                  handoffReviewedRecords.length > 0 ? (
                    <div className="cp-topic-history-list">
                      {handoffReviewedRecords.slice(0, 4).map((rec) => (
                        <div key={rec.id} className="cp-topic-history-item">
                          <strong className="cp-topic-snapshot-title">{rec.task_title}</strong>
                          <p className="cp-topic-snapshot-note">
                            {rec.review_status === "held_line"
                              ? "守住底线没返工"
                              : rec.review_status === "rested_ten_min"
                                ? "多歇了十分钟"
                                : "改做自我降级"}
                          </p>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="cp-help">在左侧印章台为已完成的放手小约定盖印后，轻复盘痕迹会留在这里。</p>
                  )
                )}

                {activeWorkshop === "repair" && (
                  repairRecords.length > 0 ? (
                    <div className="cp-topic-history-list">
                      {repairRecords.slice(0, 4).map((rec) => {
                        const copyId = `aside-l2-rep-${rec.id}`;
                        const phrase = rec.full_phrase || rec.step1_ack || "";
                        return (
                          <div key={rec.id} className="cp-topic-history-item">
                            <div className="cp-row-between">
                              <strong className="cp-topic-snapshot-title">
                                {rec.temp !== null && rec.temp !== undefined
                                  ? `降温 ${rec.temp} 分后修复`
                                  : "温和修复"}
                              </strong>
                              {phrase ? (
                                <button
                                  type="button"
                                  className="cp-topic-inline-action"
                                  onClick={() => void handleCopyInline(copyId, phrase)}
                                >
                                  {copiedKey === copyId ? "已复制" : "复制"}
                                </button>
                              ) : null}
                            </div>
                            <p className="cp-topic-snapshot-note">“{phrase}”</p>
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <p className="cp-help">确认温度降到 7 分及以下并封缄收藏后，你的修复话术会留在这里。</p>
                  )
                )}
              </section>
            </div>
          ) : (
            /* ==================== L3 RIGHT RAIL: 沉淀手账笺 ==================== */
            <div className="cp-stack s17-w15-aside-pane">
              <div className="cp-topic-aside-head">
                <div className="cp-row-between">
                  <div className="cp-topic-aside-title-wrap">
                    <h3 className="cp-card-title">沉淀手账笺</h3>
                    {allowEmptySpotArt ? (
                      <svg
                        className="cp-topic-brush-line"
                        viewBox="0 0 140 10"
                        fill="none"
                        preserveAspectRatio="none"
                        aria-hidden="true"
                      >
                        <path
                          d="M3 6.5 C34 2.8, 86 2.6, 136 5.6"
                          stroke="currentColor"
                          strokeWidth="3.4"
                          strokeLinecap="round"
                        />
                      </svg>
                    ) : null}
                  </div>
                  {InkStampSeal ? (
                    <InkStampSeal
                      label={activeTierStamp?.stampLabel || "沉淀留档"}
                      sublabel={activeMastery.total > 0 ? `${activeMastery.total} 枚` : undefined}
                      stamped={activeMastery.total > 0 || activeWorkshopAccumulatedCount > 0}
                      tone="celadon"
                      size="sm"
                      quietSafetyMode={isHighStressOrRisk}
                      currentTension={activeTension}
                    />
                  ) : null}
                </div>
                <p className="cp-help">不打分、不计连胜，只替你温柔收好真实松动过的痕迹。</p>
              </div>

              {/* Accumulated Real Stamps & Records Strip */}
              <div className="s17-w15-aside-ledger-card">
                <div className="s17-w15-aside-ledger-metrics">
                  <div className="s17-w15-aside-ledger-cell">
                    <span className="cp-help">本工坊落印</span>
                    <strong className="cp-tabular">{activeMastery.total} 枚</strong>
                  </div>
                  <div className="s17-w15-aside-ledger-cell">
                    <span className="cp-help">留存手账条目</span>
                    <strong className="cp-tabular">{activeWorkshopAccumulatedCount} 条</strong>
                  </div>
                </div>
                {threeTierInkDrops}
                {activeTierStamp ? (
                  <p className="s17-w15-aside-stamp-meta cp-tabular">
                    刚刚于 {activeTierStamp.savedAt} 记下「{activeTierStamp.stampLabel}」
                  </p>
                ) : null}
              </div>

              {/* Gentle Non-Judgmental Evidence Takeaway */}
              <div className="s17-w15-aside-takeaway">
                <span className="s17-w15-aside-kicker">手账轻注</span>
                <p className="cp-quote-serif s17-w15-aside-takeaway-text">
                  {WORKSHOP_L3_TAKEAWAYS[activeWorkshop]}
                </p>
              </div>

              {asideSyncStrip}

              {/* Quick Jumps + Pattern Map Bridge */}
              <div className="s17-w15-aside-nav-stack">
                <div className="s17-w15-aside-dual-btns">
                  <button
                    type="button"
                    className="cp-btn cp-btn-outline cp-btn-sm"
                    onClick={() => switchTier("l1")}
                  >
                    回「入门」
                  </button>
                  <button
                    type="button"
                    className="cp-btn cp-btn-secondary cp-btn-sm"
                    onClick={() => switchTier("l2")}
                  >
                    去「深化」落一印
                  </button>
                </div>

                <AppLink to="/companion/growth" className="s17-w15-growth-slip">
                  <div className="s17-w15-growth-slip-main">
                    <span className="s17-w15-aside-kicker">跨日松动全景</span>
                    <strong>去我的规律图谱看看整体节奏</strong>
                    <span className="cp-help">把 10 套工坊的沉淀印记汇总到 7 / 30 / 90 天走势里</span>
                  </div>
                  <span className="s17-w15-growth-slip-go" aria-hidden="true">
                    看图谱 →
                  </span>
                </AppLink>
              </div>

              {/* Compact Tonight Phrases Peek when Relevant */}
              {tonightPhrases.length > 0 &&
              (activeWorkshop === "phrases" || activeWorkshop === "up" || activeWorkshop === "repair") ? (
                <section className="cp-section-divider cp-stack-sm" aria-label="今晚试一句快捷取用">
                  <div className="cp-row-between">
                    <span className="cp-label">今晚试一句快捷取用</span>
                    <span className="cp-help cp-tabular">{tonightPhrases.length} 句</span>
                  </div>
                  <div className="cp-topic-tonight-list">
                    {tonightPhrases.slice(0, 3).map((phrase, idx) => {
                      const key = `aside-l3-tonight-${idx}`;
                      const clean = safeNormalizePhraseText(phrase);
                      return (
                        <div key={`${idx}-${clean}`} className="cp-topic-tonight-item">
                          <p className="cp-topic-tonight-text">“{clean}”</p>
                          <div className="cp-topic-tonight-actions">
                            <button
                              type="button"
                              className="cp-topic-inline-action"
                              onClick={() => void handleCopyInline(key, clean)}
                            >
                              {copiedKey === key ? "已复制" : "复制"}
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </section>
              ) : null}
            </div>
          )}
        </aside>
      </div>

      {/* 底部无框编辑部延伸科普动画与自评目录 */}
      <section className="cp-topic-assess-strip" aria-label="延伸科普动画与支持性自评">
        <div className="cp-topic-assess-head">
          <h2>延伸科普动画与自评</h2>
          <div className="cp-row cp-row-tight">
            <AppLink className="cp-text-link" to="/companion/training">
              84 张练习卡
            </AppLink>
            <AppLink className="cp-text-link" to={`/companion/courses?explainer=${activeMeta.explainerId}`}>
              24 支科普动画
            </AppLink>
            <AppLink className="cp-text-link" to="/assessment">
              全部 33 份量表
            </AppLink>
          </div>
        </div>
        <div className="cp-topic-assess-list cp-topic-assess-list--quad">
          <AppLink to="/companion/courses?explainer=SA-10" className="cp-topic-assess-row">
            <div>
              <span className="cp-topic-assess-tag">75 秒科普动画</span>
              <strong>完美主义高标准与不一致感</strong>
              <span>看清「追求用心」与「总觉得差一点」之间的消耗落差</span>
            </div>
            <span className="cp-topic-assess-go" aria-hidden="true">看动画 →</span>
          </AppLink>
          <AppLink to="/companion/courses?explainer=T-03" className="cp-topic-assess-row">
            <div>
              <span className="cp-topic-assess-tag">95 秒书写示范</span>
              <strong>自我关怀双步书写示范</strong>
              <span>跟着示范走一遍从安慰好朋友到稳稳留给自己</span>
            </div>
            <span className="cp-topic-assess-go" aria-hidden="true">看示范 →</span>
          </AppLink>
          <AppLink to="/assessment/play/parental_burnout_pba" className="cp-topic-assess-row">
            <div>
              <span className="cp-topic-assess-tag">支持性自评</span>
              <strong>父母养育倦怠自评（PBA）</strong>
              <span>23 题，约 5 分钟，观察长期带娃后的消耗与疏离感</span>
            </div>
            <span className="cp-topic-assess-go" aria-hidden="true">去自评 →</span>
          </AppLink>
          <AppLink to="/assessment/play/self_compassion_scs_cn" className="cp-topic-assess-row">
            <div>
              <span className="cp-topic-assess-tag">支持性自评</span>
              <strong>自我关怀自评（SCS）</strong>
              <span>26 题，约 5 分钟，留意出错或发火后你习惯怎样对自己说话</span>
            </div>
            <span className="cp-topic-assess-go" aria-hidden="true">去自评 →</span>
          </AppLink>
        </div>
      </section>

      <p className="cp-boundary-note">
        日常自我观察与情绪松动练习参考；如遇持续痛苦或安全风险，请随时打开「
        <AppLink to="/emergency" className="cp-foot-risk-link">紧急求助</AppLink>
        」（全国心理援助热线 12356 / 120 / 110 / 12338）。
      </p>
    </CompanionShell>
  );
}
