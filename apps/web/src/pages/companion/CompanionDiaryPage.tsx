// Author: Antigravity | Date: 2026-12-10 | Tool created by Antigravity
// 心安处记一件事（/companion/diary · Stage 13 W13-08）：
// 「随手写 ↔ 按六步拆开」双模式（同步小程序 diary-form 与 T-01 六格法）+ Stage 11 T-01 90 秒写作示范内嵌导览 +
// 统一 0–10 色阶与 >=8 分写中降温护栏 + 本地时区时间修复 + 隐私脱敏提醒 + ?goal_id / ?intensity / ?emotion / ?mode 透传 +
// 手账信笺体写后回信（含非高危青瓷释压微粒与 resolveContentRoute 延伸阅读）+ 历史场景 layoutId 筛选与全字段内联编辑/二步删除。
import React, { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { AnimatePresence, motion } from "motion/react";
import { AppLink, navigate, useLocationState } from "../../router";
import { useResilientDraft } from "../../hooks/useResilientDraft";
import {
  getAuthSessionRevision,
  getUser,
  subscribeAuthSession,
} from "../../services/authState";
import { DomainApiError } from "../../services/domains/httpClient";
import {
  BODY_NOTE_MAX_LENGTH,
  BODY_REGIONS,
  BODY_UNCLEAR_WORD,
  CHILD_UNKNOWN_WORD,
  composeBodySensation,
  composeEmotionString,
  createDiary,
  createFeedbackLedgerEntry,
  CUSTOM_EMOTION_MAX_LENGTH,
  deleteDiary,
  DIARY_SCENE_OPTIONS,
  displayStoredEmotion,
  EMOTION_CATEGORIES,
  EMOTION_MAX_SELECTED,
  generateFeedback,
  getContentNextStep,
  isHighRiskTriggered,
  listDiaries,
  listTrainingCards,
  parseStoredEmotions,
  updateDiary,
  type ContentNextStepItem,
  type DiaryRecord,
  type FeedbackEvaluationValue,
  type FeedbackResult,
  type SelectedEmotionItem,
  type TrainingCardItem,
} from "../../services/domains/parentCompanionApi";
import {
  listScaleExplainers,
  type ScaleExplainerItem,
} from "../../services/domains/assessmentCenterApi";
import {
  requestWritingFeedback,
  resolveContentRoute,
  type WritingFeedbackResponse,
} from "../../services/domains/contentLibraryApi";
import { CompanionShell, triggerQuickCardModal } from "../../components/CompanionShell";
import {
  GentleReleaseParticles,
  InkBrushUnderline,
  spawnWatercolorRipple,
} from "../../components/CompanionMotionFx";
import { ScaleExplainerPreGuide } from "../../components/ScaleExplainerPreGuide";
import {
  extractBorrowableQuote,
  JournalQuoteBlock,
  WritingFeedbackPanel,
} from "../../components/topic/WritingFeedbackPanel";
import {
  InkParticleCanvas,
  InkStampSeal,
  useQuietSafetyMotion,
} from "../../components/topic/InkWashFx";

type DiaryEntryMode = "free" | "six_step";

interface DiaryDraftValues {
  entryMode: DiaryEntryMode;
  goalId: string;
  selectedScene: string;
  customScene: string;
  eventDescription: string;
  parentEmotions: SelectedEmotionItem[];
  parentIntensity: number;
  parentIntensitySet: boolean;
  childEmotions: SelectedEmotionItem[];
  childIntensity: number;
  childIntensitySet: boolean;
  bodySensations: string[];
  bodySensationNote: string;
  automaticThought: string;
  behavior: string;
  reframeWish: string;
  childReaction: string;
  shortTermResult: string;
  longTermImpact: string;
  showMoreFields: boolean;
}

interface DiaryEditDraft {
  scene: string;
  eventDescription: string;
  parentEmotions: SelectedEmotionItem[];
  parentIntensity: number;
  bodySensation: string;
  automaticThought: string;
  behavior: string;
  expectedUpdatedAt?: string;
}

const INITIAL_DRAFT: DiaryDraftValues = {
  entryMode: "free",
  goalId: "",
  selectedScene: "",
  customScene: "",
  eventDescription: "",
  parentEmotions: [],
  parentIntensity: 5,
  parentIntensitySet: false,
  childEmotions: [],
  childIntensity: 5,
  childIntensitySet: false,
  bodySensations: [],
  bodySensationNote: "",
  automaticThought: "",
  behavior: "",
  reframeWish: "",
  childReaction: "",
  shortTermResult: "",
  longTermImpact: "",
  showMoreFields: false,
};

const HISTORY_PAGE_SIZE = 6;
const HISTORY_FETCH_LIMIT = 50;

const DIARY_SCORE_LEVELS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10] as const;

const DIARY_SCORE_FEEL_LABELS: readonly string[] = [
  "平静松弛",
  "很平稳",
  "较放松",
  "轻微波动",
  "有点在意",
  "开始绷紧",
  "有些拉紧",
  "明显着急",
  "接近过载",
  "非常紧绷",
  "快撑不住了",
];

const ENTRY_MODES: readonly { key: DiaryEntryMode; label: string; hint: string }[] = [
  { key: "free", label: "随手写", hint: "30 秒轻手账，几句话记清当下" },
  { key: "six_step", label: "按六步拆开", hint: "顺着情绪、念头、身体与回应一步步理清" },
];

const QUICK_PARENT_EMOTIONS = [
  "着急",
  "生气",
  "烦躁",
  "担心",
  "委屈",
  "无力",
  "自责",
  "心累",
  "失望",
  "紧张",
  "憋闷",
  "平静",
] as const;

const QUICK_CHILD_EMOTIONS = [
  "委屈",
  "生气",
  "烦躁",
  "紧张",
  "担心",
  "难过",
  "害怕",
  "无助",
  "泄气",
  "平静",
] as const;

const QUICK_BODY_SENSATIONS = [
  "胸口发紧",
  "嗓子发堵",
  "肩颈僵硬",
  "心跳加快",
  "头胀发沉",
  "胃里不舒服",
] as const;

function intensityZoneClass(level: number): string {
  if (level <= 3) return "cp-temp-tile--calm";
  if (level <= 5) return "cp-temp-tile--mild";
  if (level <= 7) return "cp-temp-tile--tense";
  return "cp-temp-tile--high";
}

function cleanCustomWord(raw: string): string {
  return Array.from(raw.replace(/[、（）()：:\s]/g, ""))
    .slice(0, CUSTOM_EMOTION_MAX_LENGTH)
    .join("");
}

function toggleEmotionList(
  current: SelectedEmotionItem[],
  word: string,
): { selected: SelectedEmotionItem[]; error?: string } {
  if (current.some((item) => !item.custom && item.word === word)) {
    return { selected: current.filter((item) => item.custom || item.word !== word) };
  }
  const unclearSet = [BODY_UNCLEAR_WORD, CHILD_UNKNOWN_WORD];
  if (unclearSet.includes(word)) {
    return { selected: [{ word, custom: false }] };
  }
  const kept = current.filter((item) => item.custom || !unclearSet.includes(item.word));
  if (kept.length >= EMOTION_MAX_SELECTED) {
    return { selected: current, error: `最多选 ${EMOTION_MAX_SELECTED} 个，先点掉一个再选。` };
  }
  return { selected: [...kept, { word, custom: false }] };
}

function toggleBodyList(current: string[], word: string): string[] {
  if (current.includes(word)) return current.filter((w) => w !== word);
  if (word === BODY_UNCLEAR_WORD) return [word];
  return [...current.filter((w) => w !== BODY_UNCLEAR_WORD), word];
}

function formatHistoryDateTime(iso?: string | null): string {
  const raw = String(iso || "").trim();
  if (!raw) return "";
  const parsed = new Date(raw);
  if (Number.isFinite(parsed.getTime())) {
    const mm = String(parsed.getMonth() + 1).padStart(2, "0");
    const dd = String(parsed.getDate()).padStart(2, "0");
    const hh = String(parsed.getHours()).padStart(2, "0");
    const mi = String(parsed.getMinutes()).padStart(2, "0");
    return `${mm}-${dd} ${hh}:${mi}`;
  }
  return raw.slice(5, 16).replace("T", " ");
}

function resolveNextStepHref(item: ContentNextStepItem): string {
  const rawId = String(item.target_id || item.id || "").trim();
  if (!rawId) return "/companion/library";
  if (rawId.includes(":")) {
    return resolveContentRoute(rawId);
  }
  const typePrefix = String(item.type || "article").trim();
  return resolveContentRoute(`${typePrefix}:${rawId}`);
}

function buildContextualMatchReason(
  diary: DiaryRecord | null,
  card: TrainingCardItem,
  ruleReason?: string,
  todaySuggestion?: string,
): string {
  const cleanRule = String(ruleReason || "").trim();
  if (cleanRule) return cleanRule;
  const cleanSuggestion = String(todaySuggestion || "").trim();
  if (cleanSuggestion) return cleanSuggestion;
  const scene = diary?.scene || "当下互动";
  const emotion = displayStoredEmotion(diary?.parent_emotion);
  const purpose = String(card.today_goal || card.purpose || "").trim();
  if (purpose) return purpose;
  if (emotion) {
    return `贴合「${scene}」里偏${emotion}的时刻，先稳住呼吸与节奏。`;
  }
  return `贴合「${scene}」的当下处境，几分钟就能顺手练一次。`;
}

interface PrecisionWorkshopBridge {
  workshopKey: string;
  title: string;
  hint: string;
}

function pickPrecisionWorkshopBridge(
  diary: DiaryRecord | null,
  fb: FeedbackResult | null,
): PrecisionWorkshopBridge | null {
  if (!diary) return null;
  const blob = [
    diary.scene,
    diary.event_description,
    diary.parent_emotion,
    diary.automatic_thought,
    diary.behavior,
    fb?.pattern_summary,
    fb?.trigger_summary,
  ]
    .filter(Boolean)
    .join(" ");

  if (/睡前|熬夜|上床|拖延睡觉|关灯/.test(blob)) {
    return {
      workshopKey: "bedtime",
      title: "睡前温和收尾",
      hint: "把睡前反复催促换成 3 步固定收尾口令。",
    };
  }
  if (/吼|冷战|摔门|发火|事后后悔|道歉|吵完/.test(blob)) {
    return {
      workshopKey: "repair",
      title: "失控后修复工坊",
      hint: "情绪平复后，用 1 句不自我攻击的话接住关系。",
    };
  }
  if (/自责|内疚|好差|不够好|失职|失败的|没做好|责怪自己/.test(blob)) {
    return {
      workshopKey: "referee",
      title: "内在裁判调音台",
      hint: "把脑子里苛责自己的声音调低几格，听清它在担心什么。",
    };
  }
  if (/别人家|比较|排名|成绩单|不如别人|掉队|落后/.test(blob)) {
    return {
      workshopKey: "compare",
      title: "少比别人多看孩子",
      hint: "从横向排名拉回到眼前孩子这周真实的一小步。",
    };
  }
  if (/作业|写字|磨蹭|拖拉|手机|平板|规则|习惯/.test(blob)) {
    return {
      workshopKey: "rule",
      title: "把绝对规则松成指南",
      hint: "把「必须一次做好」换成可落地的弹性小约定。",
    };
  }
  if (/不放心|帮他|代劳|放手|自己做|收拾/.test(blob)) {
    return {
      workshopKey: "handoff",
      title: "把小事还给孩子",
      hint: "挑一件低风险小事，练一次不立刻接手。",
    };
  }
  if (/顶嘴|反驳|沟通|不听话|说话|嘴硬|回应/.test(blob)) {
    return {
      workshopKey: "phrases",
      title: "一秒换句库",
      hint: "把容易顶牛的那句原话，换成一句短而稳的表达。",
    };
  }
  return {
    workshopKey: "pie",
    title: "自我价值饼图",
    hint: "把紧绷感从「全是我的错」松回到生活里的不同角色。",
  };
}

export function CompanionDiaryPage() {
  useSyncExternalStore(subscribeAuthSession, getAuthSessionRevision, getAuthSessionRevision);
  const location = useLocationState();
  const user = getUser();
  const userId = user?.id || "";
  const isOwnerAccount = user?.role === "parent" || user?.role === "student";

  const [form, setForm] = useState<DiaryDraftValues>(INITIAL_DRAFT);
  const [prefillNotice, setPrefillNotice] = useState("");
  const [showFullEmotionLexicon, setShowFullEmotionLexicon] = useState(false);
  const [showFullChildEmotionLexicon, setShowFullChildEmotionLexicon] = useState(false);
  const [showAllBodyRegions, setShowAllBodyRegions] = useState(false);
  const [customParentWord, setCustomParentWord] = useState("");
  const [customParentCategory, setCustomParentCategory] = useState("");
  const [customChildWord, setCustomChildWord] = useState("");
  const [customChildCategory, setCustomChildCategory] = useState("");

  const [formError, setFormError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [releaseSeq, setReleaseSeq] = useState(0);

  const [diaryTutorial, setDiaryTutorial] = useState<ScaleExplainerItem | null>(null);

  const [activeDiary, setActiveDiary] = useState<DiaryRecord | null>(null);
  const [feedback, setFeedback] = useState<FeedbackResult | null>(null);
  const [feedbackLoading, setFeedbackLoading] = useState(false);
  const [feedbackError, setFeedbackError] = useState("");
  const [writingFeedback, setWritingFeedback] = useState<WritingFeedbackResponse | null>(null);
  const [writingQualityGate, setWritingQualityGate] = useState(false);
  const [writingSavedAt, setWritingSavedAt] = useState("");
  const [feedbackEval, setFeedbackEval] = useState<FeedbackEvaluationValue | "">("");
  const [feedbackEvalSaving, setFeedbackEvalSaving] = useState(false);
  const [feedbackEvalNotice, setFeedbackEvalNotice] = useState("");

  const [allCards, setAllCards] = useState<TrainingCardItem[]>([]);
  const [nextStepItems, setNextStepItems] = useState<ContentNextStepItem[]>([]);
  const [history, setHistory] = useState<DiaryRecord[]>([]);
  const [historyTotal, setHistoryTotal] = useState<number | null>(null);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState("");
  const [historyPage, setHistoryPage] = useState(1);
  const [sceneFilter, setSceneFilter] = useState<string>("all");
  const [historyQuery, setHistoryQuery] = useState("");
  const [historyEmotionFilter, setHistoryEmotionFilter] = useState("");
  const [historyDateFrom, setHistoryDateFrom] = useState("");
  const [historyDateTo, setHistoryDateTo] = useState("");
  const [appliedSearch, setAppliedSearch] = useState<{
    q: string;
    emotion: string;
    date_from: string;
    date_to: string;
  }>({ q: "", emotion: "", date_from: "", date_to: "" });
  const [keywordTruncated, setKeywordTruncated] = useState(false);
  const [keywordScanLimit, setKeywordScanLimit] = useState<number>(500);
  const [historyActionNotice, setHistoryActionNotice] = useState("");

  // Inline edit & two-step delete state for owner accounts
  const [editingDiaryId, setEditingDiaryId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState<DiaryEditDraft | null>(null);
  const [editError, setEditError] = useState("");
  const [editConflict, setEditConflict] = useState(false);
  const [savingEdit, setSavingEdit] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingDiaryId, setDeletingDiaryId] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState("");
  const [deleteConflict, setDeleteConflict] = useState(false);

  const mountedRef = useRef(true);
  const historyReqSeqRef = useRef(0);
  const feedbackReqSeqRef = useRef(0);
  const appliedCarrySearchRef = useRef("");
  const eventTextareaRef = useRef<HTMLTextAreaElement>(null);
  const responseSheetRef = useRef<HTMLElement>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // Load Stage 11 T-01 90s diary writing demonstration explainer (optional progressive enhancement)
  useEffect(() => {
    let alive = true;
    listScaleExplainers()
      .then((res) => {
        if (!alive) return;
        const t01 = (res.explainers || []).find((item) => item.id === "T-01") || null;
        setDiaryTutorial(t01);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  const draft = useResilientDraft<DiaryDraftValues>({
    storageKey: "safehome:resilientDraft:diary:general",
    submissionPrefix: "diary",
    value: form,
    restore: (restoredValues) => {
      setForm({ ...INITIAL_DRAFT, ...restoredValues });
    },
    hasContent: (v) =>
      Boolean(
        v.eventDescription.trim() ||
          v.customScene.trim() ||
          v.selectedScene ||
          v.parentEmotions.length > 0 ||
          v.bodySensations.length > 0 ||
          v.automaticThought.trim() ||
          v.behavior.trim(),
      ),
  });

  // Prefill intensity (0-10), emotion, entry mode (?mode=six_step), and goal (?goal_id=) from URL params
  useEffect(() => {
    const rawSearch = location.search || "";
    if (!rawSearch || appliedCarrySearchRef.current === rawSearch) return;
    const sp = new URLSearchParams(rawSearch);
    const rawIntensity = sp.get("intensity");
    const rawEmotion = cleanCustomWord(sp.get("emotion") || "");
    const rawMode = (sp.get("mode") || "").trim();
    const rawGoalId = (sp.get("goal_id") || "").trim();

    const parsedIntensity =
      rawIntensity !== null && rawIntensity.trim() !== "" ? Number(rawIntensity) : Number.NaN;
    const hasValidIntensity =
      Number.isFinite(parsedIntensity) && parsedIntensity >= 0 && parsedIntensity <= 10;
    const clampedIntensity = hasValidIntensity ? Math.round(parsedIntensity) : null;
    const hasSixStep = rawMode === "six_step";

    if (clampedIntensity === null && !rawEmotion && !hasSixStep && !rawGoalId) return;
    appliedCarrySearchRef.current = rawSearch;

    setForm((prev) => {
      const next = { ...prev };
      if (hasSixStep) next.entryMode = "six_step";
      if (rawGoalId) next.goalId = rawGoalId;
      if (clampedIntensity !== null) {
        next.parentIntensity = clampedIntensity;
        next.parentIntensitySet = true;
      }
      if (rawEmotion) {
        const exists = prev.parentEmotions.some((item) => item.word === rawEmotion);
        if (!exists) {
          const kept = prev.parentEmotions.filter(
            (item) => item.custom || item.word !== BODY_UNCLEAR_WORD,
          );
          if (kept.length < EMOTION_MAX_SELECTED) {
            next.parentEmotions = [{ word: rawEmotion, custom: false }, ...kept];
          } else {
            next.parentEmotions = [
              { word: rawEmotion, custom: false },
              ...kept.slice(0, EMOTION_MAX_SELECTED - 1),
            ];
          }
        }
      }
      return next;
    });

    const summaryParts: string[] = [];
    if (rawEmotion) summaryParts.push(`感受「${rawEmotion}」`);
    if (clampedIntensity !== null) summaryParts.push(`紧绷度 ${clampedIntensity}/10`);
    if (summaryParts.length > 0) {
      setPrefillNotice(`已从情绪温度计为你带入${summaryParts.join("、")}，接着写下刚才那一幕就好。`);
    }
  }, [location.search]);

  // Reset per-account view state when user switches / logs out
  useEffect(() => {
    feedbackReqSeqRef.current += 1;
    setActiveDiary(null);
    setFeedback(null);
    setFeedbackLoading(false);
    setFeedbackError("");
    setWritingFeedback(null);
    setWritingQualityGate(false);
    setFeedbackEval("");
    setFeedbackEvalNotice("");
    setNextStepItems([]);
    setHistoryPage(1);
    setSceneFilter("all");
    setHistoryQuery("");
    setHistoryEmotionFilter("");
    setHistoryDateFrom("");
    setHistoryDateTo("");
    setAppliedSearch({ q: "", emotion: "", date_from: "", date_to: "" });
    setKeywordTruncated(false);
    setFormError("");
    setEditingDiaryId(null);
    setEditDraft(null);
    setEditError("");
    setEditConflict(false);
    setConfirmDeleteId(null);
    setDeleteError("");
    setDeleteConflict(false);
    setHistoryActionNotice("");
    if (!userId) {
      setHistory([]);
      setHistoryTotal(null);
      setHistoryError("");
      setForm(INITIAL_DRAFT);
      setPrefillNotice("");
    }
  }, [userId]);

  useEffect(() => {
    let cancelled = false;
    listTrainingCards()
      .then((res) => {
        if (!cancelled) setAllCards(res.items || []);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const refreshHistory = useCallback(
    (overrideSearch?: { q: string; emotion: string; date_from: string; date_to: string }) => {
      const seq = ++historyReqSeqRef.current;
      const filters = overrideSearch ?? appliedSearch;
      if (!userId) {
        setHistory([]);
        setHistoryTotal(null);
        setKeywordTruncated(false);
        setHistoryLoading(false);
        setHistoryError("");
        return;
      }
      setHistoryLoading(true);
      setHistoryError("");
      listDiaries({
        limit: HISTORY_FETCH_LIMIT,
        q: filters.q || undefined,
        emotion: filters.emotion || undefined,
        date_from: filters.date_from || undefined,
        date_to: filters.date_to || undefined,
      })
        .then((res) => {
          if (!mountedRef.current || seq !== historyReqSeqRef.current) return;
          setHistory(res.items || []);
          setHistoryTotal(typeof res.total === "number" ? res.total : (res.items || []).length);
          setKeywordTruncated(Boolean(res.keyword_truncated));
          if (typeof res.keyword_scan_limit === "number" && res.keyword_scan_limit > 0) {
            setKeywordScanLimit(res.keyword_scan_limit);
          }
          setHistoryPage(1);
          setHistoryLoading(false);
        })
        .catch((err: unknown) => {
          if (!mountedRef.current || seq !== historyReqSeqRef.current) return;
          setHistoryLoading(false);
          setHistoryError(err instanceof Error ? err.message : "历史记录读取失败，请稍后重试。");
        });
    },
    [userId, appliedSearch],
  );

  useEffect(() => {
    refreshHistory();
  }, [refreshHistory]);

  const handleApplyHistorySearch = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const trimmedFrom = historyDateFrom.trim();
    const trimmedTo = historyDateTo.trim();
    if (trimmedFrom && trimmedTo && trimmedFrom > trimmedTo) {
      setHistoryError("开始日期不能晚于结束日期。");
      return;
    }
    const next = {
      q: historyQuery.trim().slice(0, 60),
      emotion: historyEmotionFilter.trim(),
      date_from: trimmedFrom,
      date_to: trimmedTo,
    };
    setSceneFilter("all");
    setAppliedSearch(next);
  };

  const handleResetHistorySearch = () => {
    setHistoryQuery("");
    setHistoryEmotionFilter("");
    setHistoryDateFrom("");
    setHistoryDateTo("");
    setSceneFilter("all");
    setAppliedSearch({ q: "", emotion: "", date_from: "", date_to: "" });
  };

  const hasActiveServerSearch = Boolean(
    appliedSearch.q || appliedSearch.emotion || appliedSearch.date_from || appliedSearch.date_to,
  );

  const cardById = useMemo(() => {
    const map = new Map<string, TrainingCardItem>();
    for (const c of allCards) {
      if (c.id) map.set(c.id, c);
    }
    return map;
  }, [allCards]);

  const loadFeedbackForDiary = useCallback(async (diary: DiaryRecord) => {
    const seq = ++feedbackReqSeqRef.current;
    setActiveDiary(diary);
    setFeedback(null);
    setFeedbackError("");
    setFeedbackEval("");
    setFeedbackEvalNotice("");
    setNextStepItems([]);
    setFeedbackLoading(true);

    try {
      const fb = await generateFeedback({ diary_id: diary.id });
      if (!mountedRef.current || seq !== feedbackReqSeqRef.current) return;
      setFeedback(fb);

      const highRisk =
        isHighRiskTriggered(fb) ||
        fb.risk_level === "high" ||
        isHighRiskTriggered(diary) ||
        diary.risk_level === "high";
      if (!highRisk) {
        const primaryCardId =
          fb.training_recommendation_rules?.[0]?.recommended_card_ids?.[0] ||
          fb.recommended_card_ids?.[0];
        if (primaryCardId) {
          getContentNextStep(`card:${primaryCardId}`, fb.risk_level || "low")
            .then((ns) => {
              if (!mountedRef.current || seq !== feedbackReqSeqRef.current) return;
              setNextStepItems(ns.next || []);
            })
            .catch(() => {});
        }
      }
    } catch (err: unknown) {
      if (!mountedRef.current || seq !== feedbackReqSeqRef.current) return;
      setFeedbackError(
        err instanceof Error
          ? err.message
          : "反馈暂时没能生成，但你的这次记录已经安全保存好了，可以稍后点重试。",
      );
    } finally {
      if (mountedRef.current && seq === feedbackReqSeqRef.current) {
        setFeedbackLoading(false);
      }
    }
  }, []);

  const handleToggleParentEmotion = (word: string) => {
    const res = toggleEmotionList(form.parentEmotions, word);
    setForm((prev) => ({ ...prev, parentEmotions: res.selected }));
    setFormError(res.error || "");
  };

  const handleAddCustomParentEmotion = () => {
    const word = cleanCustomWord(customParentWord);
    if (!word) {
      setFormError("先写一个你当时感受的词。");
      return;
    }
    if (!customParentCategory) {
      setFormError("请给自填词选一个最接近的类别，方便后续复盘统计。");
      return;
    }
    if (form.parentEmotions.some((item) => item.word === word)) {
      setFormError("这个词已经在已选列表里了。");
      return;
    }
    const kept = form.parentEmotions.filter((item) => item.custom || item.word !== BODY_UNCLEAR_WORD);
    if (kept.length >= EMOTION_MAX_SELECTED) {
      setFormError(`最多选 ${EMOTION_MAX_SELECTED} 个情绪词，先取消一个再添加。`);
      return;
    }
    setForm((prev) => ({
      ...prev,
      parentEmotions: [...kept, { word, custom: true, label: customParentCategory }],
    }));
    setCustomParentWord("");
    setCustomParentCategory("");
    setFormError("");
  };

  const handleToggleChildEmotion = (word: string) => {
    const res = toggleEmotionList(form.childEmotions, word);
    setForm((prev) => ({ ...prev, childEmotions: res.selected }));
    setFormError(res.error || "");
  };

  const handleAddCustomChildEmotion = () => {
    const word = cleanCustomWord(customChildWord);
    if (!word || !customChildCategory) {
      setFormError("添加孩子的情绪词时，请同时写词并选一个类别。");
      return;
    }
    if (form.childEmotions.some((item) => item.word === word)) {
      setFormError("这个词已经在已选列表里了。");
      return;
    }
    const kept = form.childEmotions.filter((item) => item.custom || item.word !== CHILD_UNKNOWN_WORD);
    if (kept.length >= EMOTION_MAX_SELECTED) {
      setFormError(`最多选 ${EMOTION_MAX_SELECTED} 个情绪词。`);
      return;
    }
    setForm((prev) => ({
      ...prev,
      childEmotions: [...kept, { word, custom: true, label: customChildCategory }],
    }));
    setCustomChildWord("");
    setCustomChildCategory("");
    setFormError("");
  };

  const submitDiaryCore = async (bypassQuality = false) => {
    const scene = (
      form.customScene.trim() ||
      form.selectedScene ||
      (form.entryMode === "six_step" ? "养育日常" : "")
    ).trim();
    const eventDescription = form.eventDescription.trim();

    if (!scene) {
      setFormError("请先选一个亲子场景，或在“其他场景”里简短写一个。");
      return;
    }
    if (!eventDescription) {
      setFormError("请先写下发生了什么（哪怕只写一两句话也可以）。");
      return;
    }
    if (form.parentEmotions.length === 0) {
      setFormError("请至少选一个你当时的情绪词。");
      return;
    }
    if (!form.parentIntensitySet) {
      setFormError("请在情绪强度格里选一下当时有多紧绷（0–10）。");
      return;
    }
    if (submitting) return;

    draft.flush(form);
    setSubmitting(true);
    setFormError("");

    try {
      const combinedForRule = [
        eventDescription,
        form.automaticThought.trim(),
        form.behavior.trim(),
      ]
        .filter(Boolean)
        .join(" ");
      const wfRes = await requestWritingFeedback({
        text: combinedForRule,
        scene,
        mood_score: form.parentIntensity,
        context: { source: form.entryMode === "six_step" ? "diary_six_step" : "diary" },
      });
      if (!mountedRef.current) return;
      setWritingFeedback(wfRes);
      setWritingSavedAt(new Date().toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" }));

      if (!bypassQuality && !wfRes.crisis_intercept && wfRes.quality_check?.needs_gentle_followup) {
        setWritingQualityGate(true);
        return;
      }
      setWritingQualityGate(false);

      const rawText = [
        form.reframeWish.trim() ? `重来想换的一句：${form.reframeWish.trim()}` : "",
        form.childReaction.trim() ? `孩子反应：${form.childReaction.trim()}` : "",
        form.shortTermResult.trim() ? `短期结果：${form.shortTermResult.trim()}` : "",
        form.longTermImpact.trim() ? `长期影响：${form.longTermImpact.trim()}` : "",
      ]
        .filter(Boolean)
        .join("\n");

      const childEmotionText = composeEmotionString(form.childEmotions);
      const savedIntensity = form.parentIntensity;

      const created = await createDiary({
        goal_id: form.goalId || undefined,
        scene,
        event_description: eventDescription,
        parent_emotion: composeEmotionString(form.parentEmotions),
        parent_emotion_intensity: savedIntensity,
        child_emotion: childEmotionText || undefined,
        child_emotion_intensity:
          childEmotionText && form.childIntensitySet ? form.childIntensity : undefined,
        automatic_thought: form.automaticThought.trim(),
        body_sensation:
          composeBodySensation(form.bodySensations, form.bodySensationNote) || undefined,
        behavior: form.behavior.trim(),
        raw_text: rawText,
        client_submission_id: draft.clientSubmissionId,
      });

      if (!mountedRef.current) return;
      const keepMode = form.entryMode;
      draft.clear();
      setForm({ ...INITIAL_DRAFT, entryMode: keepMode });
      setPrefillNotice("");
      setShowFullEmotionLexicon(false);
      setShowFullChildEmotionLexicon(false);
      setShowAllBodyRegions(false);
      setSceneFilter("all");
      refreshHistory();

      // Immediate high-risk circuit breaker if diary itself triggered high risk
      if (isHighRiskTriggered(created) || created.risk_level === "high") {
        setActiveDiary(created);
        setFeedback(null);
        setFeedbackError("");
        setNextStepItems([]);
        return;
      }

      if (savedIntensity < 8 && !wfRes.crisis_intercept) {
        setReleaseSeq((seq) => seq + 1);
      }
      await loadFeedbackForDiary(created);
    } catch (err: unknown) {
      if (!mountedRef.current) return;
      setFormError(
        err instanceof Error
          ? err.message
          : "这次记录暂时没能保存，你写的内容还安全保存在本机草稿里，检查网络后再试一次就好。",
      );
    } finally {
      if (mountedRef.current) setSubmitting(false);
    }
  };

  const handleSubmitDiary = async (e: React.FormEvent) => {
    e.preventDefault();
    await submitDiaryCore(false);
  };

  const handleEvaluateFeedback = async (evaluation: FeedbackEvaluationValue) => {
    if (!feedback?.id || feedbackEvalSaving) return;
    setFeedbackEvalSaving(true);
    setFeedbackEvalNotice("");
    try {
      await createFeedbackLedgerEntry({
        source_type: "instant_feedback",
        source_id: feedback.id,
        content_version: feedback.rules_version || feedback.id,
        evaluation,
      });
      if (!mountedRef.current) return;
      setFeedbackEval(evaluation);
      setFeedbackEvalNotice(
        evaluation === "uncomfortable"
          ? "已记下你的感受；如果现在心里沉重，随时可以先用 3 秒急救缓一缓或打开紧急求助。"
          : evaluation === "does_not_match"
            ? "已记下你的核对，这能帮我们把回应调得更贴合真实处境。"
            : "谢谢你的反馈。",
      );
    } catch (err: unknown) {
      if (!mountedRef.current) return;
      setFeedbackEvalNotice(err instanceof Error ? err.message : "评价暂时没能保存，请稍后再试。");
    } finally {
      if (mountedRef.current) setFeedbackEvalSaving(false);
    }
  };

  const handleStartEditDiary = (item: DiaryRecord) => {
    setConfirmDeleteId(null);
    setDeleteError("");
    setDeleteConflict(false);
    setHistoryActionNotice("");
    setEditError("");
    setEditConflict(false);
    setEditingDiaryId(item.id);
    setEditDraft({
      scene: item.scene || "",
      eventDescription: item.event_description || "",
      parentEmotions: parseStoredEmotions(item.parent_emotion),
      parentIntensity:
        typeof item.parent_emotion_intensity === "number" &&
        item.parent_emotion_intensity >= 0 &&
        item.parent_emotion_intensity <= 10
          ? item.parent_emotion_intensity
          : 5,
      bodySensation: item.body_sensation || "",
      automaticThought: item.automatic_thought || "",
      behavior: item.behavior || "",
      expectedUpdatedAt: item.updated_at || undefined,
    });
  };

  const handleCancelEditDiary = () => {
    setEditingDiaryId(null);
    setEditDraft(null);
    setEditError("");
    setEditConflict(false);
  };

  const handleToggleEditEmotion = (word: string) => {
    if (!editDraft) return;
    const res = toggleEmotionList(editDraft.parentEmotions, word);
    setEditDraft((prev) => (prev ? { ...prev, parentEmotions: res.selected } : prev));
    setEditError(res.error || "");
  };

  const handleSaveEditDiary = async (diaryId: string) => {
    if (!editDraft || savingEdit) return;
    const scene = editDraft.scene.trim();
    const eventDescription = editDraft.eventDescription.trim();
    const parentEmotion = composeEmotionString(editDraft.parentEmotions);

    if (!scene) {
      setEditError("请填写场景名称。");
      return;
    }
    if (!eventDescription) {
      setEditError("请填写事件经过。");
      return;
    }
    if (!parentEmotion) {
      setEditError("请至少保留一个情绪词。");
      return;
    }

    setSavingEdit(true);
    setEditError("");
    setEditConflict(false);
    try {
      const updated = await updateDiary(diaryId, {
        scene,
        event_description: eventDescription,
        parent_emotion: parentEmotion,
        parent_emotion_intensity: editDraft.parentIntensity,
        body_sensation: editDraft.bodySensation.trim(),
        automatic_thought: editDraft.automaticThought.trim(),
        behavior: editDraft.behavior.trim(),
        ...(editDraft.expectedUpdatedAt
          ? { expected_updated_at: editDraft.expectedUpdatedAt }
          : {}),
      });
      if (!mountedRef.current) return;
      setHistory((prev) => prev.map((row) => (row.id === updated.id ? { ...row, ...updated } : row)));
      setEditingDiaryId(null);
      setEditDraft(null);
      setEditConflict(false);
      setHistoryActionNotice("已更新这条记录。");

      if (activeDiary?.id === updated.id) {
        setWritingFeedback(null);
        if (isHighRiskTriggered(updated) || updated.risk_level === "high") {
          setActiveDiary(updated);
          setFeedback(null);
          setFeedbackError("");
          setNextStepItems([]);
        } else {
          void loadFeedbackForDiary(updated);
        }
      }
    } catch (err: unknown) {
      if (!mountedRef.current) return;
      if (err instanceof DomainApiError && err.status === 409) {
        setEditConflict(true);
        setEditError(
          "这条记录刚在别处被更新过，你的修改草稿仍保留在输入框里。可点下方「刷新列表并保留草稿」核对后再保存。",
        );
      } else {
        setEditError(err instanceof Error ? err.message : "修改暂时没能保存，请稍后再试。");
      }
    } finally {
      if (mountedRef.current) setSavingEdit(false);
    }
  };

  const handleConfirmDeleteDiary = async (item: DiaryRecord) => {
    const diaryId = item.id;
    if (deletingDiaryId) return;
    setDeletingDiaryId(diaryId);
    setDeleteError("");
    setDeleteConflict(false);
    setHistoryActionNotice("");
    try {
      await deleteDiary(diaryId, item.updated_at || undefined);
      if (!mountedRef.current) return;
      setHistory((prev) => prev.filter((row) => row.id !== diaryId));
      setHistoryTotal((prev) => (typeof prev === "number" ? Math.max(0, prev - 1) : prev));
      setConfirmDeleteId(null);
      if (editingDiaryId === diaryId) {
        setEditingDiaryId(null);
        setEditDraft(null);
        setEditError("");
        setEditConflict(false);
      }
      if (activeDiary?.id === diaryId) {
        feedbackReqSeqRef.current += 1;
        setActiveDiary(null);
        setFeedback(null);
        setWritingFeedback(null);
        setFeedbackError("");
        setNextStepItems([]);
      }
      setHistoryActionNotice("已删除这条记录。");
    } catch (err: unknown) {
      if (!mountedRef.current) return;
      if (err instanceof DomainApiError && err.status === 409) {
        setDeleteConflict(true);
        setDeleteError("这条记录刚在别处被修改过，请刷新列表核对最新内容后再确认删除。");
      } else {
        setDeleteError(err instanceof Error ? err.message : "删除暂时没能完成，请稍后再试。");
      }
    } finally {
      if (mountedRef.current) setDeletingDiaryId(null);
    }
  };

  const highRiskActive = Boolean(
    isHighRiskTriggered(activeDiary) ||
      activeDiary?.risk_level === "high" ||
      isHighRiskTriggered(feedback) ||
      feedback?.risk_level === "high" ||
      writingFeedback?.crisis_intercept,
  );
  const formHighTension = form.parentIntensitySet && form.parentIntensity >= 8;
  const activeHighTension =
    typeof activeDiary?.parent_emotion_intensity === "number" &&
    activeDiary.parent_emotion_intensity >= 8;
  const quietSafetyMode = highRiskActive || formHighTension || activeHighTension;
  const { isQuietLocked } = useQuietSafetyMotion(quietSafetyMode);

  const precisionWorkshopBridge = useMemo(() => {
    if (highRiskActive || quietSafetyMode || !activeDiary || !feedback) return null;
    if (feedback.risk?.allow_recommended_training_cards === false) return null;
    return pickPrecisionWorkshopBridge(activeDiary, feedback);
  }, [highRiskActive, quietSafetyMode, activeDiary, feedback]);

  const recommendedRule = !highRiskActive
    ? feedback?.training_recommendation_rules?.[0] || null
    : null;

  const recommendedCards: Array<{ card: TrainingCardItem; role: string }> = useMemo(() => {
    if (highRiskActive || !feedback) return [];
    const ids =
      recommendedRule?.recommended_card_ids?.length
        ? recommendedRule.recommended_card_ids
        : feedback.recommended_card_ids || [];
    return ids
      .slice(0, 3)
      .map((id, idx) => {
        const card = cardById.get(id);
        if (!card) return null;
        const roleMatch = recommendedRule?.card_roles?.find((r) => r.card_id === id)?.role;
        const role = roleMatch || ["今日练习", "备用练习", "长期练习"][idx] || "推荐练习";
        return { card, role };
      })
      .filter((item): item is { card: TrainingCardItem; role: string } => item !== null);
  }, [highRiskActive, feedback, recommendedRule, cardById]);

  const availableScenes = useMemo(() => {
    const present = new Set<string>();
    for (const item of history) {
      const clean = String(item.scene || "").trim();
      if (clean) present.add(clean);
    }
    const ordered: string[] = [];
    for (const preset of DIARY_SCENE_OPTIONS) {
      if (present.has(preset)) {
        ordered.push(preset);
        present.delete(preset);
      }
    }
    for (const custom of present) {
      ordered.push(custom);
    }
    return ordered;
  }, [history]);

  useEffect(() => {
    if (sceneFilter !== "all" && !availableScenes.includes(sceneFilter)) {
      setSceneFilter("all");
      setHistoryPage(1);
    }
  }, [sceneFilter, availableScenes]);

  const filteredHistory = useMemo(() => {
    if (sceneFilter === "all") return history;
    return history.filter((item) => String(item.scene || "").trim() === sceneFilter);
  }, [history, sceneFilter]);

  const totalHistoryPages = Math.max(1, Math.ceil(filteredHistory.length / HISTORY_PAGE_SIZE));
  const safeHistoryPage = Math.min(historyPage, totalHistoryPages);
  const pagedHistory = useMemo(() => {
    const start = (safeHistoryPage - 1) * HISTORY_PAGE_SIZE;
    return filteredHistory.slice(start, start + HISTORY_PAGE_SIZE);
  }, [filteredHistory, safeHistoryPage]);

  const showSavedDraftHint =
    draft.saveStatus.startsWith("草稿已") || draft.saveStatus.startsWith("本机空间不足");

  const fallbackQuoteInfo = useMemo(() => {
    const raw =
      feedback?.alternative_response ||
      "下次先停 3 秒，把长篇讲道理换成一句短而稳的表达。";
    return extractBorrowableQuote(raw);
  }, [feedback?.alternative_response]);

  const activeModeMeta = ENTRY_MODES.find((m) => m.key === form.entryMode) || ENTRY_MODES[0];

  const renderParentIntensityPicker = (labelText: string) => (
    <div className="cp-field">
      <div className="cp-row-between">
        <span className="cp-label">{labelText}</span>
        <span className="cp-help cp-tabular-nums">
          {form.parentIntensitySet
            ? `${form.parentIntensity} / 10（${DIARY_SCORE_FEEL_LABELS[form.parentIntensity] || "平稳"}）`
            : "点选一个数字（0 为平静）"}
        </span>
      </div>
      <div className="cp-thermo-scale-grid cp-thermo-scale-grid-11" role="group" aria-label="选择主要情绪紧绷度 0 到 10">
        {DIARY_SCORE_LEVELS.map((lv) => {
          const isActive = form.parentIntensitySet && form.parentIntensity === lv;
          return (
            <button
              key={`pi-${lv}`}
              type="button"
              className={`cp-temp-tile ${intensityZoneClass(lv)}${isActive ? " is-active" : ""}${lv === 0 ? " is-zero" : ""}`}
              aria-pressed={isActive}
              aria-label={`${lv} 分，${DIARY_SCORE_FEEL_LABELS[lv]}`}
              onClick={(event) => {
                setForm((prev) => ({ ...prev, parentIntensity: lv, parentIntensitySet: true }));
                if (!quietSafetyMode && lv < 8) {
                  spawnWatercolorRipple(event, lv >= 6 ? "warm" : "celadon");
                }
              }}
            >
              <span>{lv}</span>
              {lv === 0 ? <em className="cp-temp-tile-sub">平静</em> : null}
            </button>
          );
        })}
      </div>
      <div className="cp-thermo-scale-legend cp-help">
        <span>0 平静</span>
        <span>1–3 较松弛</span>
        <span>4–7 明显拉紧</span>
        <span>8–10 先稳再写</span>
      </div>

      {formHighTension ? (
        <div className="cp-banner cp-banner-warn" role="status">
          <p className="cp-copy-soft">
            此刻紧绷度已到 {form.parentIntensity} 分。先不急着分析或写长段复盘，可以先用 3 秒急救缓一缓呼吸，落回 6 分以下再回来写；如觉得很难独自承受，随时可联系官方求助热线。
          </p>
          <div className="cp-row">
            <button
              type="button"
              className="cp-btn cp-btn-warm cp-btn-sm"
              onClick={() => triggerQuickCardModal({ group: "heat" })}
            >
              先做 3 秒急救降温
            </button>
            <AppLink to="/emergency" className="cp-btn cp-btn-ghost is-risk cp-btn-sm">
              紧急求助（12356 / 120 / 110 / 12338）
            </AppLink>
          </div>
        </div>
      ) : null}
    </div>
  );

  const renderParentEmotionSection = (labelText: string) => (
    <div className="cp-field">
      <div className="cp-row-between">
        <span className="cp-label">
          {labelText}（最多选 {EMOTION_MAX_SELECTED} 个）
        </span>
        <span className="cp-help cp-tabular-nums">
          已选 {form.parentEmotions.length} / {EMOTION_MAX_SELECTED}
        </span>
      </div>

      <div className="cp-pills">
        {QUICK_PARENT_EMOTIONS.map((word) => {
          const order =
            form.parentEmotions.findIndex((item) => !item.custom && item.word === word) + 1;
          return (
            <button
              key={word}
              type="button"
              className={`cp-chip${order > 0 ? " is-selected" : ""}`}
              aria-pressed={order > 0}
              onClick={() => handleToggleParentEmotion(word)}
            >
              {order > 0 ? <span className="cp-chip-order">{order}</span> : null}
              <span>{word}</span>
            </button>
          );
        })}
        <button
          type="button"
          className={`cp-chip${
            form.parentEmotions.some((item) => item.word === BODY_UNCLEAR_WORD)
              ? " is-selected"
              : ""
          }`}
          aria-pressed={form.parentEmotions.some((item) => item.word === BODY_UNCLEAR_WORD)}
          onClick={() => handleToggleParentEmotion(BODY_UNCLEAR_WORD)}
        >
          {BODY_UNCLEAR_WORD}
        </button>
      </div>

      {form.parentEmotions.some(
        (item) =>
          item.custom ||
          (!QUICK_PARENT_EMOTIONS.includes(item.word as (typeof QUICK_PARENT_EMOTIONS)[number]) &&
            item.word !== BODY_UNCLEAR_WORD),
      ) ? (
        <div className="cp-pills">
          {form.parentEmotions
            .map((item, idx) => ({ ...item, order: idx + 1 }))
            .filter(
              (item) =>
                item.custom ||
                (!QUICK_PARENT_EMOTIONS.includes(item.word as (typeof QUICK_PARENT_EMOTIONS)[number]) &&
                  item.word !== BODY_UNCLEAR_WORD),
            )
            .map((item) => (
              <button
                key={`sel-${item.word}`}
                type="button"
                className="cp-chip is-selected"
                onClick={() =>
                  setForm((prev) => ({
                    ...prev,
                    parentEmotions: prev.parentEmotions.filter((x) => x.word !== item.word),
                  }))
                }
              >
                <span className="cp-chip-order">{item.order}</span>
                <span>
                  {item.word}
                  {item.custom && item.label ? `（${item.label}）` : ""} ×
                </span>
              </button>
            ))}
        </div>
      ) : null}

      <div>
        <button
          type="button"
          className="cp-text-link cp-grw-inline-btn"
          aria-expanded={showFullEmotionLexicon}
          onClick={() => setShowFullEmotionLexicon((prev) => !prev)}
        >
          {showFullEmotionLexicon ? "收起完整情绪词库" : "找不到贴合的词？展开完整词库或自填 →"}
        </button>
      </div>

      {showFullEmotionLexicon ? (
        <div className="cp-diary-inset-zone cp-stack-sm">
          {EMOTION_CATEGORIES.map((cat) => (
            <div key={cat.code} className="cp-diary-group">
              <span className="cp-help cp-diary-group-label">{cat.label}</span>
              <div className="cp-pills cp-diary-group-pills">
                {cat.parent_words.map((word) => {
                  const order =
                    form.parentEmotions.findIndex((item) => !item.custom && item.word === word) + 1;
                  return (
                    <button
                      key={word}
                      type="button"
                      className={`cp-chip${order > 0 ? " is-selected" : ""}`}
                      aria-pressed={order > 0}
                      onClick={() => handleToggleParentEmotion(word)}
                    >
                      {order > 0 ? <span className="cp-chip-order">{order}</span> : null}
                      <span>{word}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          ))}

          <div className="cp-section-divider cp-stack-sm">
            <span className="cp-help">自己填一个词并归类：</span>
            <div className="cp-diary-custom-row">
              <input
                type="text"
                maxLength={CUSTOM_EMOTION_MAX_LENGTH}
                className="cp-input cp-diary-custom-input"
                value={customParentWord}
                onChange={(e) => setCustomParentWord(e.target.value)}
                placeholder="自填词（≤8字）"
                aria-label="自填家长情绪词"
              />
              <select
                className="cp-select cp-diary-custom-select"
                value={customParentCategory}
                onChange={(e) => setCustomParentCategory(e.target.value)}
                aria-label="选择自填情绪所属类别"
              >
                <option value="">选最接近类别</option>
                {EMOTION_CATEGORIES.map((c) => (
                  <option key={c.code} value={c.label}>
                    {c.label}
                  </option>
                ))}
              </select>
              <button
                type="button"
                className="cp-btn cp-btn-secondary cp-btn-sm cp-diary-custom-add"
                onClick={handleAddCustomParentEmotion}
              >
                添加
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );

  const renderSceneSelector = (labelText: string) => (
    <div className="cp-field">
      <span className="cp-label">{labelText}</span>
      <div className="cp-pills">
        {DIARY_SCENE_OPTIONS.map((scene) => (
          <button
            key={scene}
            type="button"
            className={`cp-pill${form.selectedScene === scene ? " is-active" : ""}`}
            aria-pressed={form.selectedScene === scene}
            onClick={() =>
              setForm((prev) => ({
                ...prev,
                selectedScene: prev.selectedScene === scene ? "" : scene,
              }))
            }
          >
            {scene}
          </button>
        ))}
      </div>
      <input
        type="text"
        maxLength={30}
        className="cp-input"
        value={form.customScene}
        onChange={(e) => setForm((prev) => ({ ...prev, customScene: e.target.value }))}
        placeholder="或其他场景（可选，如：练琴、吃饭磨蹭）"
        aria-label="自填其他场景"
      />
    </div>
  );

  const renderBodySensationsSection = (labelText: string) => (
    <div className="cp-field">
      <span className="cp-label">{labelText}</span>
      <div className="cp-pills">
        {QUICK_BODY_SENSATIONS.map((word) => {
          const selected = form.bodySensations.includes(word);
          return (
            <button
              key={`qb-${word}`}
              type="button"
              className={`cp-chip${selected ? " is-selected" : ""}`}
              aria-pressed={selected}
              onClick={() =>
                setForm((prev) => ({
                  ...prev,
                  bodySensations: toggleBodyList(prev.bodySensations, word),
                }))
              }
            >
              {word}
            </button>
          );
        })}
        <button
          type="button"
          className={`cp-chip${form.bodySensations.includes(BODY_UNCLEAR_WORD) ? " is-selected" : ""}`}
          aria-pressed={form.bodySensations.includes(BODY_UNCLEAR_WORD)}
          onClick={() =>
            setForm((prev) => ({
              ...prev,
              bodySensations: toggleBodyList(prev.bodySensations, BODY_UNCLEAR_WORD),
            }))
          }
        >
          {BODY_UNCLEAR_WORD}
        </button>
      </div>

      <div>
        <button
          type="button"
          className="cp-text-link cp-grw-inline-btn"
          aria-expanded={showAllBodyRegions}
          onClick={() => setShowAllBodyRegions((prev) => !prev)}
        >
          {showAllBodyRegions ? "收起按部位身体感觉词" : "按部位展开全部身体感觉词 →"}
        </button>
      </div>

      {showAllBodyRegions ? (
        <div className="cp-diary-sub-inset cp-stack-sm">
          {BODY_REGIONS.map((region) => (
            <div key={region.label} className="cp-diary-group">
              <span className="cp-help cp-diary-group-label cp-diary-group-label--wide">
                {region.label}
              </span>
              <div className="cp-pills cp-diary-group-pills">
                {region.words.map((word) => {
                  const selected = form.bodySensations.includes(word);
                  return (
                    <button
                      key={word}
                      type="button"
                      className={`cp-chip${selected ? " is-selected" : ""}`}
                      aria-pressed={selected}
                      onClick={() =>
                        setForm((prev) => ({
                          ...prev,
                          bodySensations: toggleBodyList(prev.bodySensations, word),
                        }))
                      }
                    >
                      {word}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      ) : null}

      <input
        type="text"
        maxLength={BODY_NOTE_MAX_LENGTH}
        className="cp-input"
        value={form.bodySensationNote}
        onChange={(e) => setForm((prev) => ({ ...prev, bodySensationNote: e.target.value }))}
        placeholder="补充一句身体感受（可选，最多 40 字）"
        aria-label="补充身体感受"
      />
    </div>
  );

  const renderChildObservationSection = () => (
    <>
      <div className="cp-section-divider cp-field">
        <div className="cp-row-between">
          <span className="cp-label">当时观察到孩子可能的情绪（最多 3 个，可选）</span>
          <span className="cp-help cp-tabular-nums">
            已选 {form.childEmotions.length} / {EMOTION_MAX_SELECTED}
          </span>
        </div>
        <div className="cp-pills">
          {QUICK_CHILD_EMOTIONS.map((word) => {
            const order =
              form.childEmotions.findIndex((i) => !i.custom && i.word === word) + 1;
            return (
              <button
                key={`child-quick-${word}`}
                type="button"
                className={`cp-chip${order > 0 ? " is-selected" : ""}`}
                aria-pressed={order > 0}
                onClick={() => handleToggleChildEmotion(word)}
              >
                {order > 0 ? <span className="cp-chip-order">{order}</span> : null}
                <span>{word}</span>
              </button>
            );
          })}
          <button
            type="button"
            className={`cp-chip${
              form.childEmotions.some((item) => item.word === CHILD_UNKNOWN_WORD)
                ? " is-selected"
                : ""
            }`}
            aria-pressed={form.childEmotions.some((item) => item.word === CHILD_UNKNOWN_WORD)}
            onClick={() => handleToggleChildEmotion(CHILD_UNKNOWN_WORD)}
          >
            {CHILD_UNKNOWN_WORD}
          </button>
        </div>

        {form.childEmotions.some(
          (item) =>
            item.custom ||
            (!QUICK_CHILD_EMOTIONS.includes(item.word as (typeof QUICK_CHILD_EMOTIONS)[number]) &&
              item.word !== CHILD_UNKNOWN_WORD),
        ) ? (
          <div className="cp-pills">
            {form.childEmotions
              .map((item, idx) => ({ ...item, order: idx + 1 }))
              .filter(
                (item) =>
                  item.custom ||
                  (!QUICK_CHILD_EMOTIONS.includes(item.word as (typeof QUICK_CHILD_EMOTIONS)[number]) &&
                    item.word !== CHILD_UNKNOWN_WORD),
              )
              .map((item) => (
                <button
                  key={`child-sel-${item.word}`}
                  type="button"
                  className="cp-chip is-selected"
                  onClick={() =>
                    setForm((prev) => ({
                      ...prev,
                      childEmotions: prev.childEmotions.filter((x) => x.word !== item.word),
                    }))
                  }
                >
                  <span className="cp-chip-order">{item.order}</span>
                  <span>
                    {item.word}
                    {item.custom && item.label ? `（${item.label}）` : ""} ×
                  </span>
                </button>
              ))}
          </div>
        ) : null}

        <div>
          <button
            type="button"
            className="cp-text-link cp-grw-inline-btn"
            aria-expanded={showFullChildEmotionLexicon}
            onClick={() => setShowFullChildEmotionLexicon((prev) => !prev)}
          >
            {showFullChildEmotionLexicon
              ? "收起孩子完整情绪词库"
              : "找不到贴合的词？展开完整词库或自填 →"}
          </button>
        </div>

        {showFullChildEmotionLexicon ? (
          <div className="cp-diary-sub-inset cp-stack-sm">
            {EMOTION_CATEGORIES.map((cat) => (
              <div key={`child-cat-${cat.code}`} className="cp-diary-group">
                <span className="cp-help cp-diary-group-label">{cat.label}</span>
                <div className="cp-pills cp-diary-group-pills">
                  {cat.child_words.map((word) => {
                    const order =
                      form.childEmotions.findIndex((i) => !i.custom && i.word === word) + 1;
                    return (
                      <button
                        key={`child-full-${word}`}
                        type="button"
                        className={`cp-chip${order > 0 ? " is-selected" : ""}`}
                        aria-pressed={order > 0}
                        onClick={() => handleToggleChildEmotion(word)}
                      >
                        {order > 0 ? <span className="cp-chip-order">{order}</span> : null}
                        <span>{word}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}

            <div className="cp-section-divider cp-stack-sm">
              <span className="cp-help">自己填一个孩子的情绪词并归类：</span>
              <div className="cp-diary-custom-row">
                <input
                  type="text"
                  maxLength={CUSTOM_EMOTION_MAX_LENGTH}
                  className="cp-input cp-diary-custom-input"
                  value={customChildWord}
                  onChange={(e) => setCustomChildWord(e.target.value)}
                  placeholder="自填词（≤8字）"
                  aria-label="自填孩子情绪词"
                />
                <select
                  className="cp-select cp-diary-custom-select"
                  value={customChildCategory}
                  onChange={(e) => setCustomChildCategory(e.target.value)}
                  aria-label="选择孩子情绪类别"
                >
                  <option value="">选最接近类别</option>
                  {EMOTION_CATEGORIES.map((c) => (
                    <option key={c.code} value={c.label}>
                      {c.label}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  className="cp-btn cp-btn-secondary cp-btn-sm cp-diary-custom-add"
                  onClick={handleAddCustomChildEmotion}
                >
                  添加
                </button>
              </div>
            </div>
          </div>
        ) : null}
      </div>

      {form.childEmotions.length > 0 ? (
        <div className="cp-field">
          <div className="cp-row-between">
            <span className="cp-label">孩子情绪有多紧绷（0–10，可选）</span>
            <span className="cp-help cp-tabular-nums">
              {form.childIntensitySet ? `${form.childIntensity} / 10` : "点选一个数字"}
            </span>
          </div>
          <div className="cp-thermo-scale-grid cp-thermo-scale-grid-11" role="group" aria-label="选择孩子情绪强度 0 到 10">
            {DIARY_SCORE_LEVELS.map((lv) => (
              <button
                key={`ci-${lv}`}
                type="button"
                className={`cp-temp-tile ${intensityZoneClass(lv)}${
                  form.childIntensitySet && form.childIntensity === lv ? " is-active" : ""
                }`}
                aria-pressed={form.childIntensitySet && form.childIntensity === lv}
                onClick={() =>
                  setForm((prev) => ({
                    ...prev,
                    childIntensity: lv,
                    childIntensitySet: true,
                  }))
                }
              >
                {lv}
              </button>
            ))}
          </div>
        </div>
      ) : null}
    </>
  );

  return (
    <CompanionShell
      title="记一件事"
      subtitle="用大白话写下刚发生的一幕，随手记或按六步拆开都可以"
      requireAuth
      disableEffects={quietSafetyMode}
      authPromptTitle="登录后记下这件小事"
      authPromptDescription="记录自动存草稿，保存后会为你整理温和的回应与匹配小练习。"
    >
      {/* HIGH-RISK CIRCUIT BREAKER ALWAYS PINNED AT TOP */}
      {highRiskActive ? (
        <section className="cp-banner-safety" role="alert" aria-live="assertive">
          <h3>先停下来，把现实里的安全和支持放在第一位</h3>
          <p>
            {feedback?.risk?.safe_response ||
              feedback?.safe_response ||
              activeDiary?.safe_response ||
              writingFeedback?.safety_guidance?.message ||
              "本次记录包含需要优先关注安全的线索。此时系统不会推送常规练习卡，请优先联系身边可信赖的人、学校或专业机构。"}
          </p>
          <div className="cp-row">
            <AppLink to="/emergency" className="cp-btn cp-btn-danger cp-diary-crisis-btn">
              立即打开紧急求助（12356 / 120 / 110 / 12338）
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

      {/* Stage 11 T-01 90-second Diary Writing Demonstration Pre-Guide (Collapsed single slim row) */}
      {!highRiskActive && diaryTutorial ? (
        <ScaleExplainerPreGuide explainer={diaryTutorial} mode="pretest" variant="tutorial" />
      ) : null}

      {/* Gentle Quality Check Gate before saving */}
      {!highRiskActive && writingFeedback && writingQualityGate ? (
        <WritingFeedbackPanel
          result={writingFeedback}
          savedAt={writingSavedAt}
          showQualityGate={writingQualityGate}
          onFocusInput={() => {
            setWritingQualityGate(false);
            eventTextareaRef.current?.focus();
          }}
          onContinueAnyway={() => {
            setWritingQualityGate(false);
            void submitDiaryCore(true);
          }}
        />
      ) : null}

      {/* Unified Hand-Journal Letter Post-Submit Response Sheet */}
      <AnimatePresence initial={false}>
        {!highRiskActive && (feedbackLoading || feedback || feedbackError) ? (
          <motion.section
            ref={responseSheetRef}
            key={activeDiary?.id || "diary-response"}
            className={`cp-card cp-diary-response-sheet s17-daily-ink-host cp-stack${
              isQuietLocked ? " s17-daily-quiet-card" : ""
            }`}
            data-quiet-safety={isQuietLocked ? "true" : undefined}
            aria-live="polite"
            aria-labelledby="diary-feedback-heading"
            initial={isQuietLocked ? { opacity: 1, y: 0 } : { opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={
              isQuietLocked
                ? { opacity: 0 }
                : { opacity: 0, y: -6, transition: { duration: 0.18, ease: [0.22, 1, 0.36, 1] } }
            }
            transition={{ duration: isQuietLocked ? 0 : 0.3, ease: [0.22, 1, 0.36, 1] }}
          >
            {!isQuietLocked ? (
              <>
                <InkParticleCanvas
                  triggerKey={releaseSeq}
                  kind="celadon-spark"
                  origin={{ x: 0.5, y: 0.24 }}
                  quietSafetyMode={quietSafetyMode}
                />
                <GentleReleaseParticles triggerSeq={releaseSeq} tone="celadon" />
              </>
            ) : null}

            <div className="cp-row-between">
              <div className="cp-row cp-row-tight">
                <h2 id="diary-feedback-heading" className="cp-card-title cp-diary-response-title">
                  {activeDiary ? `关于「${activeDiary.scene}」的回信` : "写后回信"}
                </h2>
                {feedback?.emotion_overview?.primary_emotion || activeDiary?.parent_emotion ? (
                  <span className="cp-grw-tag">
                    {feedback?.emotion_overview?.primary_emotion || displayStoredEmotion(activeDiary?.parent_emotion)}
                    {feedback?.emotion_overview?.intensity_text ? `（${feedback.emotion_overview.intensity_text}）` : ""}
                  </span>
                ) : null}
              </div>
              <button
                type="button"
                className="cp-btn cp-btn-ghost cp-btn-sm"
                onClick={() => {
                  setActiveDiary(null);
                  setFeedback(null);
                  setWritingFeedback(null);
                  setFeedbackError("");
                }}
              >
                收起，继续记新事件
              </button>
            </div>

            {feedbackLoading ? <p className="cp-help">正在整理回应与匹配练习…</p> : null}

            {feedbackError ? (
              <div className="cp-banner cp-banner-warn" role="alert">
                <p className="cp-copy-flush">{feedbackError}</p>
                {activeDiary ? (
                  <div>
                    <button
                      type="button"
                      className="cp-btn cp-btn-secondary cp-btn-sm"
                      onClick={() => {
                        void loadFeedbackForDiary(activeDiary);
                      }}
                    >
                      重试生成回应
                    </button>
                  </div>
                ) : null}
              </div>
            ) : null}

            {feedback ? (
              <div className="cp-stack">
                {writingFeedback && !writingFeedback.crisis_intercept ? (
                  <WritingFeedbackPanel result={writingFeedback} savedAt={writingSavedAt} embedded />
                ) : (
                  <div className="cp-letter-sheet cp-letter-sheet--embedded">
                    <div className="cp-letter-prose">
                      {feedback.supportive_feedback ? (
                        <p className="cp-letter-lead">{feedback.supportive_feedback}</p>
                      ) : null}
                      <p className="cp-letter-body">
                        {feedback.pattern_summary ||
                          (feedback.labels || []).join("、") ||
                          "先看清情绪来势与身体紧绷感，比立刻讲道理更省力。"}
                      </p>
                    </div>

                    {fallbackQuoteInfo.quote ? (
                      <JournalQuoteBlock
                        label={fallbackQuoteInfo.hasExplicitQuote ? "下次可以这样说" : "借用一小步"}
                        quoteText={fallbackQuoteInfo.quote}
                        leadText={fallbackQuoteInfo.hasExplicitQuote ? fallbackQuoteInfo.lead : ""}
                        wrapInQuotes={fallbackQuoteInfo.hasExplicitQuote}
                      />
                    ) : null}
                  </div>
                )}

                {/* Quiet Inline 3-State Evaluation */}
                <div className="cp-diary-eval-row">
                  <span className="cp-help">这封回信读起来合拍吗？</span>
                  <div className="cp-row cp-row-tight">
                    {(
                      [
                        { value: "matches", label: "有帮助" },
                        { value: "does_not_match", label: "不太贴切" },
                        { value: "uncomfortable", label: "有点不舒服" },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.value}
                        type="button"
                        disabled={feedbackEvalSaving}
                        className={`cp-pill${feedbackEval === opt.value ? " is-active" : ""}`}
                        aria-pressed={feedbackEval === opt.value}
                        onClick={() => {
                          void handleEvaluateFeedback(opt.value);
                        }}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
                {feedbackEvalNotice ? <p className="cp-help">{feedbackEvalNotice}</p> : null}

                {/* Recommended Training Cards (#1 clearly marked 最贴合此刻 with contextual match reason) */}
                {recommendedCards.length > 0 ? (
                  <div className="cp-section-divider cp-stack-sm">
                    <span className="cp-label">顺手可以练一张</span>
                    <div className="cp-grw-hairline-list">
                      {recommendedCards.map(({ card, role }, idx) => {
                        const isPrimary = idx === 0;
                        const matchReason = isPrimary
                          ? buildContextualMatchReason(
                              activeDiary,
                              card,
                              recommendedRule?.reason,
                              recommendedRule?.today_suggestion,
                            )
                          : "";
                        return (
                          <div
                            key={card.id}
                            className={`cp-diary-rec-row${isPrimary ? " is-primary" : ""}`}
                          >
                            <div className="cp-diary-rec-main">
                              <div className="cp-diary-rec-title-row">
                                <strong>{card.user_facing_title || card.title}</strong>
                                {isPrimary ? (
                                  <span className="cp-grw-tag">最贴合此刻</span>
                                ) : null}
                              </div>
                              {isPrimary && matchReason ? (
                                <p className="cp-diary-rec-reason">{matchReason}</p>
                              ) : null}
                              <span className="cp-help cp-tabular-nums">
                                {role}，约 {card.duration_minutes || 3} 分钟
                              </span>
                            </div>
                            <button
                              type="button"
                              className={`cp-btn ${isPrimary ? "cp-btn-tonal" : "cp-btn-secondary"} cp-btn-sm`}
                              onClick={() =>
                                navigate(
                                  `/companion/training?card_id=${encodeURIComponent(card.id)}&diary_id=${encodeURIComponent(activeDiary?.id || "")}`,
                                )
                              }
                            >
                              查看步骤
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ) : null}

                {/* Precision Workshop Bridge (Single clean non-high-risk rice-paper seal slip; hidden on high risk or >=8 tension) */}
                {precisionWorkshopBridge ? (
                  <AppLink
                    to={`/companion/topic?workshop=${encodeURIComponent(precisionWorkshopBridge.workshopKey)}`}
                    className="cp-diary-workshop-bridge s17-daily-workshop-slip"
                    aria-label={`带入「${precisionWorkshopBridge.title}」深练 3 分钟`}
                  >
                    <div className="s17-daily-workshop-main">
                      <span className="s17-daily-workshop-kicker">想顺手把这一幕再松动一点</span>
                      <strong className="s17-daily-workshop-title">{precisionWorkshopBridge.title}</strong>
                      <p className="cp-copy-soft cp-copy-flush">{precisionWorkshopBridge.hint}</p>
                    </div>
                    <div className="s17-daily-workshop-side">
                      <InkStampSeal
                        label="去深练 3 分钟"
                        tone="celadon"
                        size="sm"
                        quietSafetyMode={quietSafetyMode}
                      />
                      <span className="s17-daily-workshop-go" aria-hidden="true">
                        带入工坊 →
                      </span>
                    </div>
                  </AppLink>
                ) : null}

                {/* Content Map Next Step (Resolved cleanly via resolveContentRoute) */}
                {nextStepItems.length > 0 ? (
                  <div className="cp-row cp-row-tight">
                    <span className="cp-help">延伸阅读：</span>
                    {nextStepItems.slice(0, 3).map((item) => (
                      <AppLink
                        key={item.id}
                        to={resolveNextStepHref(item)}
                        className="cp-text-link"
                      >
                        {item.title}
                      </AppLink>
                    ))}
                  </div>
                ) : null}
              </div>
            ) : null}
          </motion.section>
        ) : null}
      </AnimatePresence>

      <div
        className={`cp-split-main-aside${isQuietLocked ? " s17-daily-quiet-lock" : ""}`}
        data-quiet-safety={isQuietLocked ? "true" : undefined}
      >
        {/* Left: Dual-Mode Journal Diary Form (随手写 ↔ 按六步拆开) */}
        <form className={`cp-card cp-stack cp-diary-form-card${isQuietLocked ? " s17-daily-quiet-card" : ""}`} onSubmit={handleSubmitDiary}>
          <div className="cp-diary-form-head">
            <div className="cp-stack-xs">
              <div className="cp-thermo-title-wrap">
                <h2 className="cp-card-title">写下刚才的一幕</h2>
                {!quietSafetyMode ? <InkBrushUnderline tone="celadon" className="cp-thermo-underline" /> : null}
              </div>
              <p className="cp-help">{activeModeMeta.hint}</p>
            </div>

            <div className="cp-diary-head-right">
              {showSavedDraftHint ? (
                <span className="cp-help cp-tabular-nums">{draft.saveStatus}</span>
              ) : null}
              <div className="cp-grw-range-seg cp-diary-mode-seg" role="tablist" aria-label="选择记录方式">
                {ENTRY_MODES.map((m) => {
                  const active = form.entryMode === m.key;
                  return (
                    <button
                      key={m.key}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      className={`cp-grw-range-btn cp-thermo-range-btn${active ? " is-active" : ""}`}
                      onClick={() => {
                        setForm((prev) => ({ ...prev, entryMode: m.key }));
                        setFormError("");
                      }}
                    >
                      {active ? (
                        <motion.span
                          layoutId="diary-mode-pill"
                          className="cp-thermo-range-pill"
                          transition={{ type: "spring", stiffness: 360, damping: 30 }}
                          aria-hidden="true"
                        />
                      ) : null}
                      <span className="cp-thermo-range-label">{m.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {form.goalId ? (
            <div className="cp-diary-carry-note" role="status">
              <span>已关联本周陪伴目标，保存后会自动记入复盘轨迹。</span>
            </div>
          ) : null}

          {prefillNotice ? (
            <div className="cp-diary-carry-note" role="status">
              <span>{prefillNotice}</span>
            </div>
          ) : null}

          {draft.restored ? (
            <div className="cp-banner cp-banner-info" role="status">
              已为你恢复上次未提交的本机草稿，可以接着写。
            </div>
          ) : null}

          {form.entryMode === "six_step" ? (
            /* Mode 2: Six-Step Structured Breakdown (Aligned with Miniprogram & T-01) */
            <div className="cp-stack">
              <div className="cp-diary-step-card cp-stack-sm">
                <span className="cp-diary-step-kicker">01 情绪温度</span>
                {renderParentIntensityPicker("此刻有多紧绷（0–10）")}
              </div>

              <div className="cp-diary-step-card cp-stack-sm">
                <span className="cp-diary-step-kicker">02 刚发生的一幕</span>
                {renderSceneSelector("发生在什么场景（可选）")}
                <div className="cp-field">
                  <label className="cp-label" htmlFor="diary-event-desc">
                    具体发生了什么
                  </label>
                  <textarea
                    ref={eventTextareaRef}
                    id="diary-event-desc"
                    className="cp-textarea"
                    value={form.eventDescription}
                    onChange={(e) => setForm((prev) => ({ ...prev, eventDescription: e.target.value }))}
                    placeholder="例如：晚饭后八点多，语文练笔还差最后一段，孩子一直在转笔发呆。"
                  />
                  <span className="cp-help cp-diary-privacy-hint">
                    记录仅自己可见，请不要填写姓名、学校、电话等可识别身份的信息。
                  </span>
                </div>
              </div>

              <div className="cp-diary-step-card cp-stack-sm">
                <span className="cp-diary-step-kicker">03 感受与冒出的第一句念头</span>
                {renderParentEmotionSection("此刻的感受")}
                <div className="cp-field">
                  <label className="cp-label" htmlFor="diary-thought-six">
                    当时脑海里冒出的那句话（可选）
                  </label>
                  <input
                    id="diary-thought-six"
                    type="text"
                    className="cp-input"
                    value={form.automaticThought}
                    onChange={(e) => setForm((prev) => ({ ...prev, automaticThought: e.target.value }))}
                    placeholder="例如：我都说到这份上了，他怎么还不紧不慢的。"
                  />
                </div>
              </div>

              <div className="cp-diary-step-card cp-stack-sm">
                <span className="cp-diary-step-kicker">04 身体哪儿先紧</span>
                {renderBodySensationsSection("身体当时的感觉（多选，可选）")}
              </div>

              <div className="cp-diary-step-card cp-stack-sm">
                <span className="cp-diary-step-kicker">05 当时的回应</span>
                <div className="cp-field">
                  <label className="cp-label" htmlFor="diary-behavior-six">
                    我接下来做了什么或说了什么（可选）
                  </label>
                  <input
                    id="diary-behavior-six"
                    type="text"
                    className="cp-input"
                    value={form.behavior}
                    onChange={(e) => setForm((prev) => ({ ...prev, behavior: e.target.value }))}
                    placeholder="例如：嗓门一下子提高、催了两遍，或者转身去厨房了。"
                  />
                </div>
              </div>

              <div className="cp-diary-step-card cp-stack-sm">
                <span className="cp-diary-step-kicker">06 重来想换的一句与延伸观察（可先留空）</span>
                <div className="cp-field">
                  <label className="cp-label" htmlFor="diary-reframe-six">
                    如果重来一次，我想换哪一句短而稳的话（可选）
                  </label>
                  <input
                    id="diary-reframe-six"
                    type="text"
                    className="cp-input"
                    value={form.reframeWish}
                    onChange={(e) => setForm((prev) => ({ ...prev, reframeWish: e.target.value }))}
                    placeholder="一时想不出完全可以先留空，提交后回信里也会给你一句参考。"
                  />
                </div>

                <div>
                  <button
                    type="button"
                    className="cp-text-link cp-grw-inline-btn"
                    aria-expanded={form.showMoreFields}
                    onClick={() => setForm((prev) => ({ ...prev, showMoreFields: !prev.showMoreFields }))}
                  >
                    {form.showMoreFields ? "收起孩子观察与短期/长期影响" : "展开孩子观察与短期/长期影响（可选） →"}
                  </button>
                </div>

                {form.showMoreFields ? (
                  <div className="cp-diary-inset-zone cp-stack">
                    {renderChildObservationSection()}
                    <div className="cp-field">
                      <label className="cp-label" htmlFor="diary-child-reaction-six">
                        孩子当时的反应
                      </label>
                      <input
                        id="diary-child-reaction-six"
                        type="text"
                        className="cp-input"
                        value={form.childReaction}
                        onChange={(e) => setForm((prev) => ({ ...prev, childReaction: e.target.value }))}
                        placeholder="例如：低头不说话、把笔摔在桌上"
                      />
                    </div>
                    <div className="cp-grid-2">
                      <div className="cp-field">
                        <label className="cp-label" htmlFor="diary-short-six">
                          短期结果
                        </label>
                        <input
                          id="diary-short-six"
                          type="text"
                          className="cp-input"
                          value={form.shortTermResult}
                          onChange={(e) => setForm((prev) => ({ ...prev, shortTermResult: e.target.value }))}
                          placeholder="比如：暂时开始写了，但气氛很僵"
                        />
                      </div>
                      <div className="cp-field">
                        <label className="cp-label" htmlFor="diary-long-six">
                          我担心的长期影响
                        </label>
                        <input
                          id="diary-long-six"
                          type="text"
                          className="cp-input"
                          value={form.longTermImpact}
                          onChange={(e) => setForm((prev) => ({ ...prev, longTermImpact: e.target.value }))}
                          placeholder="比如：怕孩子以后更不敢跟我说真话"
                        />
                      </div>
                    </div>
                  </div>
                ) : null}
              </div>
            </div>
          ) : (
            /* Mode 1: Low-Friction Free Journal (30-second flow) */
            <>
              {renderSceneSelector("发生在什么场景")}

              <div className="cp-field">
                <label className="cp-label" htmlFor="diary-event-desc">
                  刚才发生了什么
                </label>
                <textarea
                  ref={eventTextareaRef}
                  id="diary-event-desc"
                  className="cp-textarea"
                  value={form.eventDescription}
                  onChange={(e) => setForm((prev) => ({ ...prev, eventDescription: e.target.value }))}
                  placeholder="写下最让你心里一紧的那句话或画面，两三句就够。"
                />
                <span className="cp-help cp-diary-privacy-hint">
                  记录仅自己可见，请不要填写姓名、学校、电话等可识别身份的信息。
                </span>
              </div>

              {renderParentEmotionSection("此刻的感受")}

              {renderParentIntensityPicker("当时有多紧绷（0–10）")}

              <div>
                <button
                  type="button"
                  className="cp-btn cp-btn-outline cp-btn-sm"
                  aria-expanded={form.showMoreFields}
                  onClick={() => setForm((prev) => ({ ...prev, showMoreFields: !prev.showMoreFields }))}
                >
                  {form.showMoreFields
                    ? "收起身体感受与更多细节"
                    : `补充身体感受或更多细节（可选${form.bodySensations.length > 0 ? `，已选 ${form.bodySensations.length} 项` : ""}）`}
                </button>
              </div>

              {form.showMoreFields ? (
                <div className="cp-diary-inset-zone cp-stack">
                  {renderBodySensationsSection("身体当时的感觉（多选）")}

                  {renderChildObservationSection()}

                  <div className="cp-section-divider cp-field">
                    <label className="cp-label" htmlFor="diary-thought">
                      当时脑海里冒出的念头
                    </label>
                    <input
                      id="diary-thought"
                      type="text"
                      className="cp-input"
                      value={form.automaticThought}
                      onChange={(e) => setForm((prev) => ({ ...prev, automaticThought: e.target.value }))}
                      placeholder="例如：再不抓紧以后就跟不上了 / 他根本不把我说的当回事"
                    />
                  </div>

                  <div className="cp-field">
                    <label className="cp-label" htmlFor="diary-behavior">
                      我当时做了什么或说了什么
                    </label>
                    <input
                      id="diary-behavior"
                      type="text"
                      className="cp-input"
                      value={form.behavior}
                      onChange={(e) => setForm((prev) => ({ ...prev, behavior: e.target.value }))}
                      placeholder="例如：提高了嗓门、忍不住一直催、或者转身走开了"
                    />
                  </div>

                  <div className="cp-field">
                    <label className="cp-label" htmlFor="diary-child-reaction">
                      孩子当时的反应
                    </label>
                    <input
                      id="diary-child-reaction"
                      type="text"
                      className="cp-input"
                      value={form.childReaction}
                      onChange={(e) => setForm((prev) => ({ ...prev, childReaction: e.target.value }))}
                      placeholder="例如：低头不说话、把笔摔在桌上"
                    />
                  </div>

                  <div className="cp-grid-2">
                    <div className="cp-field">
                      <label className="cp-label" htmlFor="diary-short">
                        短期结果
                      </label>
                      <input
                        id="diary-short"
                        type="text"
                        className="cp-input"
                        value={form.shortTermResult}
                        onChange={(e) =>
                          setForm((prev) => ({ ...prev, shortTermResult: e.target.value }))
                        }
                        placeholder="比如：暂时开始写了，但气氛很僵"
                      />
                    </div>
                    <div className="cp-field">
                      <label className="cp-label" htmlFor="diary-long">
                        我担心的长期影响
                      </label>
                      <input
                        id="diary-long"
                        type="text"
                        className="cp-input"
                        value={form.longTermImpact}
                        onChange={(e) => setForm((prev) => ({ ...prev, longTermImpact: e.target.value }))}
                        placeholder="比如：怕孩子以后更不敢跟我说真话"
                      />
                    </div>
                  </div>
                </div>
              ) : null}
            </>
          )}

          {formError ? (
            <div className="cp-banner cp-banner-warn" role="alert">
              {formError}
            </div>
          ) : null}

          <div className="cp-diary-submit-row">
            <button
              type="submit"
              className="cp-btn cp-btn-primary"
              disabled={submitting}
              onClick={(event) => {
                if (!quietSafetyMode && !submitting) {
                  spawnWatercolorRipple(event, "celadon");
                }
              }}
            >
              {submitting ? "正在保存…" : "保存并看写后回应"}
            </button>
          </div>
        </form>

        {/* Right: Hairline-Divided Recent Diary History with layoutId Scene Filter & Full Owner Edit/Delete */}
        <aside className="cp-card cp-stack-sm" aria-labelledby="diary-history-heading">
          <div className="cp-row-between">
            <h2 id="diary-history-heading" className="cp-card-title">
              最近记录
            </h2>
            {filteredHistory.length > 0 ? (
              <span className="cp-help cp-tabular-nums">
                {sceneFilter === "all"
                  ? `共 ${historyTotal ?? history.length} 条`
                  : `${filteredHistory.length} / ${history.length} 条`}
              </span>
            ) : null}
          </div>

          {/* Cross-Month Search & Filter Bar (q / emotion / date_from / date_to) */}
          <form className="cp-diary-search-bar" onSubmit={handleApplyHistorySearch}>
            <div className="cp-diary-search-row">
              <input
                type="search"
                maxLength={60}
                className="cp-input cp-diary-search-input"
                value={historyQuery}
                onChange={(e) => setHistoryQuery(e.target.value)}
                placeholder="搜关键词（事件、念头、场景…）"
                aria-label="按关键词搜索历史记录"
              />
              <select
                className="cp-input cp-diary-search-select"
                value={historyEmotionFilter}
                onChange={(e) => setHistoryEmotionFilter(e.target.value)}
                aria-label="按情绪筛选"
              >
                <option value="">全部情绪</option>
                {QUICK_PARENT_EMOTIONS.map((em) => (
                  <option key={`hf-em-${em}`} value={em}>
                    {em}
                  </option>
                ))}
              </select>
            </div>
            <div className="cp-diary-search-dates">
              <input
                type="date"
                className="cp-input cp-diary-date-input"
                value={historyDateFrom}
                onChange={(e) => setHistoryDateFrom(e.target.value)}
                aria-label="开始日期"
              />
              <span className="cp-help">至</span>
              <input
                type="date"
                className="cp-input cp-diary-date-input"
                value={historyDateTo}
                onChange={(e) => setHistoryDateTo(e.target.value)}
                aria-label="结束日期"
              />
            </div>
            <div className="cp-row cp-row-tight">
              <button type="submit" className="cp-btn cp-btn-secondary cp-btn-sm">
                检索
              </button>
              {hasActiveServerSearch || historyQuery || historyEmotionFilter || historyDateFrom || historyDateTo ? (
                <button
                  type="button"
                  className="cp-btn cp-btn-ghost cp-btn-sm"
                  onClick={handleResetHistorySearch}
                >
                  清空筛选
                </button>
              ) : null}
            </div>
          </form>

          {keywordTruncated ? (
            <div className="cp-banner cp-banner-info" role="status">
              当前关键词仅在最近 {keywordScanLimit} 条记录中检索，更早的记录可配合起止日期缩小范围后查找。
            </div>
          ) : null}

          {/* Compact Scene Filter Strip with layoutId pill */}
          {availableScenes.length > 1 ? (
            <div className="cp-diary-filter-strip" role="group" aria-label="按场景筛选最近记录">
              {(["all", ...availableScenes] as const).map((sceneKey) => {
                const isActive = sceneFilter === sceneKey;
                return (
                  <button
                    key={`filter-${sceneKey}`}
                    type="button"
                    className={`cp-diary-filter-pill cp-diary-filter-pill--motion${isActive ? " is-active" : ""}`}
                    aria-pressed={isActive}
                    onClick={() => {
                      setSceneFilter(sceneKey);
                      setHistoryPage(1);
                    }}
                  >
                    {isActive ? (
                      <motion.span
                        layoutId="diary-scene-pill"
                        className="cp-diary-filter-pill-bg"
                        transition={{ type: "spring", stiffness: 360, damping: 30 }}
                        aria-hidden="true"
                      />
                    ) : null}
                    <span className="cp-diary-filter-pill-label">
                      {sceneKey === "all" ? "全部" : sceneKey}
                    </span>
                  </button>
                );
              })}
            </div>
          ) : null}

          {historyActionNotice ? (
            <p className="cp-diary-inline-notice" role="status">
              {historyActionNotice}
            </p>
          ) : null}

          {deleteError ? (
            <div className="cp-banner cp-banner-warn" role="alert">
              <p className="cp-copy-flush">{deleteError}</p>
              {deleteConflict ? (
                <div>
                  <button
                    type="button"
                    className="cp-btn cp-btn-secondary cp-btn-sm"
                    onClick={() => {
                      setDeleteError("");
                      setDeleteConflict(false);
                      setConfirmDeleteId(null);
                      refreshHistory();
                    }}
                  >
                    刷新列表
                  </button>
                </div>
              ) : null}
            </div>
          ) : null}

          {historyLoading ? (
            <p className="cp-help" aria-live="polite">
              正在读取最近记录…
            </p>
          ) : historyError ? (
            <div className="cp-banner cp-banner-warn" role="alert">
              <p className="cp-copy-flush">{historyError}</p>
              <div>
                <button
                  type="button"
                  className="cp-btn cp-btn-secondary cp-btn-sm"
                  onClick={() => refreshHistory()}
                >
                  重试读取
                </button>
              </div>
            </div>
          ) : history.length === 0 ? (
            <div className="cp-diary-empty-box cp-stack-xs">
              <p className="cp-help">你记下的每一件小事都会留在这里，点开即可回看写后回信。</p>
              <p className="cp-diary-empty-sample">
                写法参考：晚饭后八点多，催了三遍写作业还没动，我嗓门一下子提了起来，后来两个人都不说话了。
              </p>
            </div>
          ) : filteredHistory.length === 0 ? (
            <p className="cp-help">这个场景下暂时没有记录。</p>
          ) : (
            <div className="cp-stack-sm">
              <div className="cp-diary-history-list">
                {pagedHistory.map((item) => {
                  const isSelected = activeDiary?.id === item.id;
                  const isEditing = editingDiaryId === item.id && editDraft !== null;
                  const isConfirmingDelete = confirmDeleteId === item.id;
                  const isDeleting = deletingDiaryId === item.id;

                  return (
                    <div
                      key={item.id}
                      className={`cp-diary-history-item${isSelected ? " is-selected" : ""}`}
                    >
                      {isEditing && editDraft ? (
                        <div className="cp-diary-edit-panel cp-stack-sm" aria-label="编辑情绪记录">
                          <div className="cp-row-between">
                            <strong className="cp-diary-edit-heading">编辑这条记录</strong>
                            <span className="cp-help cp-tabular-nums">
                              {formatHistoryDateTime(item.created_at)}
                            </span>
                          </div>

                          <div className="cp-field">
                            <label className="cp-label" htmlFor={`edit-scene-${item.id}`}>
                              场景
                            </label>
                            <div className="cp-pills">
                              {DIARY_SCENE_OPTIONS.map((preset) => (
                                <button
                                  key={`es-${preset}`}
                                  type="button"
                                  className={`cp-diary-filter-pill${editDraft.scene === preset ? " is-active" : ""}`}
                                  onClick={() =>
                                    setEditDraft((prev) => (prev ? { ...prev, scene: preset } : prev))
                                  }
                                >
                                  {preset}
                                </button>
                              ))}
                            </div>
                            <input
                              id={`edit-scene-${item.id}`}
                              type="text"
                              maxLength={30}
                              className="cp-input"
                              value={editDraft.scene}
                              onChange={(e) =>
                                setEditDraft((prev) => (prev ? { ...prev, scene: e.target.value } : prev))
                              }
                            />
                          </div>

                          <div className="cp-field">
                            <label className="cp-label" htmlFor={`edit-desc-${item.id}`}>
                              发生了什么
                            </label>
                            <textarea
                              id={`edit-desc-${item.id}`}
                              className="cp-textarea cp-diary-edit-textarea"
                              value={editDraft.eventDescription}
                              onChange={(e) =>
                                setEditDraft((prev) =>
                                  prev ? { ...prev, eventDescription: e.target.value } : prev,
                                )
                              }
                            />
                          </div>

                          <div className="cp-field">
                            <div className="cp-row-between">
                              <span className="cp-label">当时感受（最多 {EMOTION_MAX_SELECTED} 个）</span>
                              <span className="cp-help cp-tabular-nums">
                                {editDraft.parentEmotions.length} / {EMOTION_MAX_SELECTED}
                              </span>
                            </div>
                            <div className="cp-pills">
                              {QUICK_PARENT_EMOTIONS.map((word) => {
                                const order =
                                  editDraft.parentEmotions.findIndex(
                                    (em) => !em.custom && em.word === word,
                                  ) + 1;
                                return (
                                  <button
                                    key={`ee-${word}`}
                                    type="button"
                                    className={`cp-chip${order > 0 ? " is-selected" : ""}`}
                                    aria-pressed={order > 0}
                                    onClick={() => handleToggleEditEmotion(word)}
                                  >
                                    {order > 0 ? <span className="cp-chip-order">{order}</span> : null}
                                    <span>{word}</span>
                                  </button>
                                );
                              })}
                            </div>
                            {editDraft.parentEmotions.some(
                              (em) =>
                                em.custom ||
                                !QUICK_PARENT_EMOTIONS.includes(
                                  em.word as (typeof QUICK_PARENT_EMOTIONS)[number],
                                ),
                            ) ? (
                              <div className="cp-pills">
                                {editDraft.parentEmotions
                                  .filter(
                                    (em) =>
                                      em.custom ||
                                      !QUICK_PARENT_EMOTIONS.includes(
                                        em.word as (typeof QUICK_PARENT_EMOTIONS)[number],
                                      ),
                                  )
                                  .map((em) => (
                                    <button
                                      key={`ee-extra-${em.word}`}
                                      type="button"
                                      className="cp-chip is-selected"
                                      onClick={() =>
                                        setEditDraft((prev) =>
                                          prev
                                            ? {
                                                ...prev,
                                                parentEmotions: prev.parentEmotions.filter(
                                                  (x) => x.word !== em.word,
                                                ),
                                              }
                                            : prev,
                                        )
                                      }
                                    >
                                      <span>
                                        {em.word}
                                        {em.custom && em.label ? `（${em.label}）` : ""} ×
                                      </span>
                                    </button>
                                  ))}
                              </div>
                            ) : null}
                          </div>

                          <div className="cp-field">
                            <div className="cp-row-between">
                              <span className="cp-label">紧绷程度（0–10）</span>
                              <span className="cp-help cp-tabular-nums">
                                {editDraft.parentIntensity} / 10
                              </span>
                            </div>
                            <div className="cp-diary-edit-score-grid" role="group" aria-label="修改紧绷程度 0 到 10">
                              {DIARY_SCORE_LEVELS.map((lv) => (
                                <button
                                  key={`ei-${lv}`}
                                  type="button"
                                  className={`cp-temp-tile ${intensityZoneClass(lv)}${
                                    editDraft.parentIntensity === lv ? " is-active" : ""
                                  }`}
                                  aria-pressed={editDraft.parentIntensity === lv}
                                  onClick={() =>
                                    setEditDraft((prev) =>
                                      prev ? { ...prev, parentIntensity: lv } : prev,
                                    )
                                  }
                                >
                                  {lv}
                                </button>
                              ))}
                            </div>
                          </div>

                          <div className="cp-field">
                            <label className="cp-label" htmlFor={`edit-body-${item.id}`}>
                              身体感受（可选）
                            </label>
                            <input
                              id={`edit-body-${item.id}`}
                              type="text"
                              className="cp-input"
                              value={editDraft.bodySensation}
                              onChange={(e) =>
                                setEditDraft((prev) =>
                                  prev ? { ...prev, bodySensation: e.target.value } : prev,
                                )
                              }
                              placeholder="例如：胸口发紧、肩颈僵硬"
                            />
                          </div>

                          <div className="cp-field">
                            <label className="cp-label" htmlFor={`edit-thought-${item.id}`}>
                              当时脑海里冒出的念头（可选）
                            </label>
                            <input
                              id={`edit-thought-${item.id}`}
                              type="text"
                              className="cp-input"
                              value={editDraft.automaticThought}
                              onChange={(e) =>
                                setEditDraft((prev) =>
                                  prev ? { ...prev, automaticThought: e.target.value } : prev,
                                )
                              }
                              placeholder="例如：再不抓紧今晚又要拖到很晚"
                            />
                          </div>

                          <div className="cp-field">
                            <label className="cp-label" htmlFor={`edit-behavior-${item.id}`}>
                              当时做了什么或说了什么（可选）
                            </label>
                            <input
                              id={`edit-behavior-${item.id}`}
                              type="text"
                              className="cp-input"
                              value={editDraft.behavior}
                              onChange={(e) =>
                                setEditDraft((prev) =>
                                  prev ? { ...prev, behavior: e.target.value } : prev,
                                )
                              }
                              placeholder="例如：提高了嗓门、催了两遍"
                            />
                          </div>

                          {editError ? (
                            <p className="cp-diary-edit-error" role="alert">
                              {editError}
                            </p>
                          ) : null}

                          <div className="cp-row cp-diary-edit-actions">
                            <button
                              type="button"
                              className="cp-btn cp-btn-primary cp-btn-sm"
                              disabled={savingEdit}
                              onClick={() => {
                                void handleSaveEditDiary(item.id);
                              }}
                            >
                              {savingEdit ? "正在保存…" : "保存修改"}
                            </button>
                            {editConflict ? (
                              <button
                                type="button"
                                className="cp-btn cp-btn-secondary cp-btn-sm"
                                disabled={savingEdit}
                                onClick={() => {
                                  listDiaries({
                                    limit: HISTORY_FETCH_LIMIT,
                                    q: appliedSearch.q || undefined,
                                    emotion: appliedSearch.emotion || undefined,
                                    date_from: appliedSearch.date_from || undefined,
                                    date_to: appliedSearch.date_to || undefined,
                                  })
                                    .then((res) => {
                                      if (!mountedRef.current) return;
                                      const freshList = res.items || [];
                                      setHistory(freshList);
                                      const matched = freshList.find((row) => row.id === item.id);
                                      if (matched) {
                                        setEditDraft((prev) =>
                                          prev
                                            ? { ...prev, expectedUpdatedAt: matched.updated_at || undefined }
                                            : prev,
                                        );
                                        setEditConflict(false);
                                        setEditError("已同步最新记录版本，你的草稿已保留，核对后可再次点「保存修改」。");
                                      } else {
                                        setEditError("这条记录似乎已在别处被删除，可先复制保留你的文字草稿。");
                                      }
                                    })
                                    .catch(() => {
                                      if (mountedRef.current) {
                                        setEditError("刷新失败，你的修改草稿仍保留在输入框中，请稍后再试。");
                                      }
                                    });
                                }}
                              >
                                刷新列表并保留草稿
                              </button>
                            ) : null}
                            <button
                              type="button"
                              className="cp-btn cp-btn-outline cp-btn-sm"
                              disabled={savingEdit}
                              onClick={handleCancelEditDiary}
                            >
                              取消
                            </button>
                          </div>
                        </div>
                      ) : (
                        <>
                          <button
                            type="button"
                            className="cp-diary-history-trigger"
                            aria-current={isSelected ? "true" : undefined}
                            onClick={() => {
                              setWritingFeedback(null);
                              if (isHighRiskTriggered(item) || item.risk_level === "high") {
                                setActiveDiary(item);
                                setFeedback(null);
                                setFeedbackError("");
                                return;
                              }
                              void loadFeedbackForDiary(item);
                              window.requestAnimationFrame(() => {
                                responseSheetRef.current?.scrollIntoView({
                                  behavior: "smooth",
                                  block: "nearest",
                                });
                              });
                            }}
                          >
                            <div className="cp-row-between">
                              <strong className="cp-diary-history-scene">
                                {item.scene || "亲子互动"}
                              </strong>
                              <span className="cp-help cp-meta-nowrap cp-tabular-nums">
                                {formatHistoryDateTime(item.created_at)}
                              </span>
                            </div>
                            <span className="cp-diary-history-meta cp-tabular-nums">
                              {displayStoredEmotion(item.parent_emotion)}
                              {typeof item.parent_emotion_intensity === "number"
                                ? `，紧绷 ${item.parent_emotion_intensity}/10`
                                : ""}
                            </span>
                            <span className="cp-history-excerpt">
                              {item.event_description.slice(0, 48)}
                              {item.event_description.length > 48 ? "…" : ""}
                            </span>
                          </button>

                          {isOwnerAccount ? (
                            <div className="cp-diary-history-footer">
                              {isConfirmingDelete ? (
                                <div className="cp-diary-delete-confirm" role="alert">
                                  <span className="cp-diary-delete-prompt">
                                    确定删除这条记录吗？删除后无法恢复。
                                  </span>
                                  <div className="cp-row cp-row-tight">
                                    <button
                                      type="button"
                                      className="cp-btn cp-btn-danger cp-btn-sm"
                                      disabled={isDeleting}
                                      onClick={() => {
                                        void handleConfirmDeleteDiary(item);
                                      }}
                                    >
                                      {isDeleting ? "删除中…" : "确认删除"}
                                    </button>
                                    <button
                                      type="button"
                                      className="cp-btn cp-btn-outline cp-btn-sm"
                                      disabled={isDeleting}
                                      onClick={() => {
                                        setConfirmDeleteId(null);
                                        setDeleteError("");
                                      }}
                                    >
                                      取消
                                    </button>
                                  </div>
                                </div>
                              ) : (
                                <div className="cp-diary-history-actions">
                                  <button
                                    type="button"
                                    className="cp-diary-item-link"
                                    onClick={() => handleStartEditDiary(item)}
                                  >
                                    编辑
                                  </button>
                                  <button
                                    type="button"
                                    className="cp-diary-item-link is-danger"
                                    onClick={() => {
                                      setEditingDiaryId(null);
                                      setEditDraft(null);
                                      setDeleteError("");
                                      setHistoryActionNotice("");
                                      setConfirmDeleteId(item.id);
                                    }}
                                  >
                                    删除
                                  </button>
                                </div>
                              )}
                            </div>
                          ) : null}
                        </>
                      )}
                    </div>
                  );
                })}
              </div>

              {totalHistoryPages > 1 ? (
                <nav className="cp-history-pagination" aria-label="历史日记分页">
                  <button
                    type="button"
                    className="cp-btn cp-btn-outline cp-btn-sm"
                    disabled={safeHistoryPage <= 1}
                    onClick={() => setHistoryPage((p) => Math.max(1, p - 1))}
                  >
                    上一页
                  </button>
                  <span className="cp-help cp-tabular-nums">
                    {safeHistoryPage} / {totalHistoryPages}
                  </span>
                  <button
                    type="button"
                    className="cp-btn cp-btn-outline cp-btn-sm"
                    disabled={safeHistoryPage >= totalHistoryPages}
                    onClick={() => setHistoryPage((p) => Math.min(totalHistoryPages, p + 1))}
                  >
                    下一页
                  </button>
                </nav>
              ) : null}
            </div>
          )}
        </aside>
      </div>
    </CompanionShell>
  );
}
