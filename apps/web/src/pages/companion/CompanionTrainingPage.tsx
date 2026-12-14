// Author: Antigravity | Date: 2026-12-10 | Tool created by Antigravity
// 心安处练习卡库与专注练卡工作台（/companion/training）：
// Stage 13（W13-05）改造：对齐小程序 4 步手账卡片流（「分步专注」默认 ↔「全景一页」自由切换）+
// 物理拖拽抽牌堆「手气抽一张」+ 轻声听一句（useGentleSpeech）与可选自然轻声效（默认关闭）+
// 卡片专属 reflection_questions 反思引导碎片 + 近期打卡汇总与一键重练 +
// 390px 顶部全显零裁切与默认折叠目录首屏直达专注练卡。
import React, { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { AnimatePresence, motion } from "motion/react";
import { AppLink, useLocationState } from "../../router";
import { useResilientDraft } from "../../hooks/useResilientDraft";
import {
  getAuthSessionRevision,
  getUser,
  subscribeAuthSession,
} from "../../services/authState";
import {
  createCheckin,
  createFeedbackLedgerEntry,
  groupTrainingCardsByStage,
  isHighRiskTriggered,
  listCheckins,
  listPendingGuestQuickCheckins,
  listTrainingCards,
  recommendTrainingCards,
  type CheckinHelpfulness,
  type CheckinListCounts,
  type CheckinRecord,
  type EffectiveCardItem,
  type FeedbackEvaluationValue,
  type TrainingCardItem,
} from "../../services/domains/parentCompanionApi";
import { CompanionShell, triggerQuickCardModal } from "../../components/CompanionShell";
import {
  GentleReleaseParticles,
  InkBrushUnderline,
  spawnWatercolorRipple,
} from "../../components/CompanionMotionFx";
import { SpringNumberTicker } from "../../components/SpringNumberTicker";
import { SpringCardDeck } from "../../components/SpringCardDeck";
import { WritingFeedbackPanel } from "../../components/topic/WritingFeedbackPanel";
import { useGentleSpeech } from "../../components/topic/voiceSpeech";
import {
  InkParticleCanvas,
  InkStampSeal,
  useQuietSafetyMotion,
  type InkParticleCanvasHandle,
} from "../../components/topic/InkWashFx";
import {
  requestWritingFeedback,
  type WritingFeedbackResponse,
} from "../../services/domains/contentLibraryApi";
import { sanitizeParentCopy } from "../../utils/parentCopySanitizer";
import { playCeladonChime } from "../../utils/gentleAudioCue";

const SCORES_0_TO_10 = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10] as const;
const UNSET_SCORE_LABEL = "还没选，点选或拖动滑块";
const ANCHOR_DURATION_SECONDS = 15;
const CHECKIN_PAGE_SIZE = 12;

function looksLikeInternalCardId(text: string, cardId: string): boolean {
  const clean = text.trim();
  if (!clean) return true;
  if (cardId && clean === cardId.trim()) return true;
  if (/_/.test(clean) && !/[\u4e00-\u9fff]/.test(clean)) return true;
  if (/^[A-Za-z0-9_-]+$/.test(clean)) return true;
  return false;
}

function resolveCheckinCardTitle(
  cardId: string,
  rawTitle: string | undefined,
  cardById: Map<string, TrainingCardItem>,
): string {
  const trimmedRaw = String(rawTitle || "").trim();
  if (trimmedRaw && !looksLikeInternalCardId(trimmedRaw, cardId)) {
    return sanitizeParentCopy(trimmedRaw) || "日常亲子微练习";
  }
  const matched = cardId ? cardById.get(cardId) : undefined;
  const catalogTitle = String(matched?.user_facing_title || matched?.title || "").trim();
  if (catalogTitle && !looksLikeInternalCardId(catalogTitle, cardId)) {
    return sanitizeParentCopy(catalogTitle) || "日常亲子微练习";
  }
  return "日常亲子微练习";
}

type PracticeViewMode = "guided" | "all";
type GuidedStepId = "anchor" | "steps" | "phrases" | "checkin";

interface GuidedStepDef {
  id: GuidedStepId;
  num: string;
  label: string;
}

const STAGE_SHORT_LABELS: Record<number, string> = {
  1: "稳住情绪",
  2: "调整想法",
  3: "修复关系",
};

interface CheckinDraftState {
  emotionBefore: number;
  emotionAfter: number;
  beforeSet: boolean;
  afterSet: boolean;
  helpfulnessRating: CheckinHelpfulness | "";
  reflection: string;
  skipReason: string;
}

const INITIAL_CHECKIN: CheckinDraftState = {
  emotionBefore: 5,
  emotionAfter: 5,
  beforeSet: false,
  afterSet: false,
  helpfulnessRating: "",
  reflection: "",
  skipReason: "",
};

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

function getBreathingCue(secondsLeft: number): string {
  if (secondsLeft > 10) return "双脚轻踩实地面，慢慢吸气…";
  if (secondsLeft > 5) return "把呼气拉长一点，肩颈跟着往下沉…";
  return "稳住这最后几秒，不用急着开口…";
}

function copyPhraseText(text: string): Promise<boolean> {
  if (typeof navigator !== "undefined" && navigator.clipboard && typeof window !== "undefined" && window.isSecureContext) {
    return navigator.clipboard.writeText(text).then(() => true).catch(() => false);
  }
  try {
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(area);
    return Promise.resolve(ok);
  } catch {
    return Promise.resolve(false);
  }
}

/** Ultra-subtle museum botanical corner line-art matching card stage (never shown in high-risk state). */
function StageCornerEmblem({ stageLevel }: { stageLevel: number }) {
  if (stageLevel === 2) {
    return (
      <svg
        className="cp-trn-stage-emblem"
        viewBox="0 0 120 120"
        fill="none"
        aria-hidden="true"
      >
        <circle cx="76" cy="44" r="28" stroke="currentColor" strokeWidth="1.2" strokeDasharray="3 4" />
        <path
          d="M46 88C54 68 68 54 94 34"
          stroke="currentColor"
          strokeWidth="1.4"
          strokeLinecap="round"
        />
        <path
          d="M66 56C63 44 71 33 83 31C84 43 77 53 66 56Z"
          stroke="currentColor"
          strokeWidth="1.2"
        />
        <path
          d="M55 72C66 71 76 64 81 54"
          stroke="currentColor"
          strokeWidth="1.2"
          strokeLinecap="round"
        />
      </svg>
    );
  }
  if (stageLevel === 3) {
    return (
      <svg
        className="cp-trn-stage-emblem"
        viewBox="0 0 120 120"
        fill="none"
        aria-hidden="true"
      >
        <path
          d="M36 92C44 68 62 50 92 32"
          stroke="currentColor"
          strokeWidth="1.35"
          strokeLinecap="round"
        />
        <path
          d="M54 96C62 76 76 60 98 48"
          stroke="currentColor"
          strokeWidth="1.2"
          strokeLinecap="round"
        />
        <path
          d="M58 60C52 49 58 37 69 34C72 45 67 55 58 60Z"
          stroke="currentColor"
          strokeWidth="1.2"
        />
        <path
          d="M74 68C83 61 92 61 99 67C91 74 82 74 74 68Z"
          stroke="currentColor"
          strokeWidth="1.2"
        />
      </svg>
    );
  }
  return (
    <svg
      className="cp-trn-stage-emblem"
      viewBox="0 0 120 120"
      fill="none"
      aria-hidden="true"
    >
      <path
        d="M38 92C48 70 64 52 92 30"
        stroke="currentColor"
        strokeWidth="1.35"
        strokeLinecap="round"
      />
      <path
        d="M56 64C48 54 50 40 60 33C68 42 66 55 56 64Z"
        stroke="currentColor"
        strokeWidth="1.2"
      />
      <path
        d="M72 48C82 44 92 48 97 56C87 60 77 57 72 48Z"
        stroke="currentColor"
        strokeWidth="1.2"
      />
      <circle cx="84" cy="78" r="14" stroke="currentColor" strokeWidth="1.1" strokeOpacity="0.65" />
    </svg>
  );
}

export function CompanionTrainingPage() {
  useSyncExternalStore(subscribeAuthSession, getAuthSessionRevision, getAuthSessionRevision);
  const location = useLocationState();
  const user = getUser();
  const userId = user?.id || "";
  const speech = useGentleSpeech();
  const reducedMotion = prefersReducedMotion();

  const queryParams = useMemo(() => {
    const sp = new URLSearchParams(location.search);
    const cardId = sp.get("card_id") || sp.get("card") || "";
    const cardIds = (sp.get("card_ids") || "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const tags = (sp.get("tags") || "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const diaryId = sp.get("diary_id") || "";
    return { cardId, cardIds, tags, diaryId };
  }, [location.search]);

  const [cards, setCards] = useState<TrainingCardItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");

  const [recommendedQueue, setRecommendedQueue] = useState<TrainingCardItem[]>([]);
  const [recEvalMap, setRecEvalMap] = useState<Record<string, FeedbackEvaluationValue>>({});
  const [recEvalNotice, setRecEvalNotice] = useState("");
  const [recEvalSaving, setRecEvalSaving] = useState(false);

  const [stageFilter, setStageFilter] = useState<number>(0);
  const [categoryFilter, setCategoryFilter] = useState<string>("");
  const [practicedOnly, setPracticedOnly] = useState<boolean>(false);
  const [keyword, setKeyword] = useState("");
  const [selectedCardId, setSelectedCardId] = useState<string>(
    queryParams.cardId || queryParams.cardIds[0] || "",
  );

  // Stage 13 Focus Workspace Controls
  const [viewMode, setViewMode] = useState<PracticeViewMode>("guided");
  const [activeStepId, setActiveStepId] = useState<GuidedStepId>("anchor");
  const [deckOpen, setDeckOpen] = useState<boolean>(false);
  const [mobileCatalogOpen, setMobileCatalogOpen] = useState<boolean>(false);
  const [soundEnabled, setSoundEnabled] = useState<boolean>(false);
  const [releaseSeq, setReleaseSeq] = useState<number>(0);

  // Interactive Focus-Practice state
  const [checkedSteps, setCheckedSteps] = useState<number[]>([]);
  const [copiedKey, setCopiedKey] = useState<string>("");
  const [checkinOpen, setCheckinOpen] = useState<boolean>(false);
  const [justAppliedPrompt, setJustAppliedPrompt] = useState<string>("");

  // Built-in 15s Breathing Countdown state
  const [anchorStatus, setAnchorStatus] = useState<"idle" | "running" | "paused" | "done">("idle");
  const [anchorLeft, setAnchorLeft] = useState<number>(ANCHOR_DURATION_SECONDS);

  const [checkinForm, setCheckinForm] = useState<CheckinDraftState>(INITIAL_CHECKIN);
  const [checkinSubmitting, setCheckinSubmitting] = useState(false);
  const [checkinSuccess, setCheckinSuccess] = useState("");
  const [checkinError, setCheckinError] = useState("");
  const [checkinFeedback, setCheckinFeedback] = useState<WritingFeedbackResponse | null>(null);
  const [checkinFeedbackAt, setCheckinFeedbackAt] = useState("");
  const [checkinRiskReceipt, setCheckinRiskReceipt] = useState<{
    risk_level?: string;
    safe_response?: string;
  } | null>(null);
  const [postPracticeHighTension, setPostPracticeHighTension] = useState(false);

  const [checkins, setCheckins] = useState<CheckinRecord[]>([]);
  const [checkinCounts, setCheckinCounts] = useState<CheckinListCounts | null>(null);
  const [effectiveCards, setEffectiveCards] = useState<EffectiveCardItem[]>([]);
  const [checkinsHasMore, setCheckinsHasMore] = useState(false);
  const [checkinsTotal, setCheckinsTotal] = useState(0);
  const [checkinsLoading, setCheckinsLoading] = useState(false);
  const [checkinsLoadingMore, setCheckinsLoadingMore] = useState(false);
  const [checkinsError, setCheckinsError] = useState("");

  const mountedRef = useRef(true);
  const cardsReqSeqRef = useRef(0);
  const checkinsReqSeqRef = useRef(0);
  const copyTimerRef = useRef<number | null>(null);
  const promptPulseTimerRef = useRef<number | null>(null);
  const focusStageRef = useRef<HTMLElement | null>(null);
  const focusInkRef = useRef<InkParticleCanvasHandle | null>(null);
  const prevAnchorStatusRef = useRef<"idle" | "running" | "paused" | "done">("idle");

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      if (promptPulseTimerRef.current !== null) window.clearTimeout(promptPulseTimerRef.current);
    };
  }, []);

  const currentAfterHighTension = Boolean(checkinForm.afterSet && checkinForm.emotionAfter >= 8);
  const highRiskCheckin = Boolean(
    checkinFeedback?.crisis_intercept ||
      (checkinRiskReceipt &&
        (checkinRiskReceipt.risk_level === "high" ||
          isHighRiskTriggered(checkinRiskReceipt) ||
          Boolean(checkinRiskReceipt.safe_response))),
  );
  const quietSafetyMode = highRiskCheckin || currentAfterHighTension || postPracticeHighTension;
  const { motionAllowed, isQuietLocked } = useQuietSafetyMotion(
    quietSafetyMode,
    checkinForm.afterSet ? checkinForm.emotionAfter : undefined,
  );
  const allowGentleEffects = !isQuietLocked;
  const effectiveSoundEnabled = soundEnabled && allowGentleEffects;

  // Stop speech when entering high-risk state
  useEffect(() => {
    if (highRiskCheckin) {
      speech.stop();
    }
  }, [highRiskCheckin, speech]);

  // 15-second breathing timer effect
  useEffect(() => {
    if (anchorStatus !== "running") return;
    const timer = window.setInterval(() => {
      setAnchorLeft((prev) => {
        if (prev <= 1) {
          setAnchorStatus("done");
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [anchorStatus]);

  // Play optional soft porcelain chime once when 15-second breathing finishes
  useEffect(() => {
    if (prevAnchorStatusRef.current !== "done" && anchorStatus === "done") {
      playCeladonChime(effectiveSoundEnabled);
    }
    prevAnchorStatusRef.current = anchorStatus;
  }, [anchorStatus, effectiveSoundEnabled]);

  const resetAnchorTimer = useCallback(() => {
    setAnchorStatus("idle");
    setAnchorLeft(ANCHOR_DURATION_SECONDS);
  }, []);

  const handleToggleAnchorTimer = (event: React.MouseEvent<HTMLButtonElement>) => {
    if (allowGentleEffects) {
      spawnWatercolorRipple(event, "warm");
    }
    if (anchorStatus === "running") {
      setAnchorStatus("paused");
      return;
    }
    if (anchorStatus === "done" || anchorLeft <= 0) {
      setAnchorLeft(ANCHOR_DURATION_SECONDS);
    }
    setAnchorStatus("running");
  };

  const cardIdsKey = queryParams.cardIds.join(",");
  const tagsKey = queryParams.tags.join(",");

  const loadCards = useCallback(() => {
    const seq = ++cardsReqSeqRef.current;
    setLoading(true);
    setLoadError("");
    listTrainingCards()
      .then((res) => {
        if (!mountedRef.current || seq !== cardsReqSeqRef.current) return;
        const items = res.items || [];
        setCards(items);
        setLoading(false);

        if (queryParams.cardId) {
          setSelectedCardId(queryParams.cardId);
        } else if (queryParams.cardIds.length > 0) {
          setSelectedCardId(queryParams.cardIds[0]);
        } else if (items.length > 0) {
          setSelectedCardId((prev) => prev || items[0].id);
        }

        if (queryParams.cardIds.length > 0) {
          const map = new Map(items.map((c) => [c.id, c]));
          const matched = queryParams.cardIds
            .map((id) => map.get(id))
            .filter((c): c is TrainingCardItem => Boolean(c));
          setRecommendedQueue(matched);
        } else if (queryParams.tags.length > 0) {
          recommendTrainingCards(queryParams.tags, 4)
            .then((rec) => {
              if (!mountedRef.current || seq !== cardsReqSeqRef.current) return;
              setRecommendedQueue(rec.items || []);
            })
            .catch(() => {});
        } else {
          setRecommendedQueue([]);
        }
      })
      .catch((err: unknown) => {
        if (!mountedRef.current || seq !== cardsReqSeqRef.current) return;
        setLoading(false);
        setLoadError(err instanceof Error ? err.message : "练习卡列表读取失败，请稍后重试。");
      });
  }, [queryParams.cardId, cardIdsKey, tagsKey]);

  useEffect(() => {
    loadCards();
  }, [loadCards]);

  useEffect(() => {
    setRecEvalMap({});
    setRecEvalNotice("");
    setCheckinSuccess("");
    setCheckinError("");
    setCheckinFeedback(null);
    setCheckinRiskReceipt(null);
    setPostPracticeHighTension(false);
    if (!userId) {
      setCheckins([]);
      setCheckinCounts(null);
      setEffectiveCards([]);
      setCheckinsHasMore(false);
      setCheckinsTotal(0);
      setCheckinsError("");
      setCheckinForm(INITIAL_CHECKIN);
    }
  }, [userId]);

  const refreshCheckins = useCallback(() => {
    const seq = ++checkinsReqSeqRef.current;
    if (!userId) {
      setCheckins([]);
      setCheckinCounts(null);
      setEffectiveCards([]);
      setCheckinsHasMore(false);
      setCheckinsTotal(0);
      setCheckinsLoading(false);
      setCheckinsError("");
      return;
    }
    setCheckinsLoading(true);
    setCheckinsError("");
    listCheckins({ limit: CHECKIN_PAGE_SIZE, offset: 0 })
      .then((res) => {
        if (!mountedRef.current || seq !== checkinsReqSeqRef.current) return;
        const loadedItems = res.items || [];
        setCheckins(loadedItems);
        setCheckinCounts(res.counts || null);
        setEffectiveCards(Array.isArray(res.effective_cards) ? res.effective_cards : []);
        setCheckinsHasMore(Boolean(res.has_more));
        setCheckinsTotal(typeof res.total === "number" ? res.total : loadedItems.length);
        setCheckinsLoading(false);
      })
      .catch((err: unknown) => {
        if (!mountedRef.current || seq !== checkinsReqSeqRef.current) return;
        setCheckinsLoading(false);
        setCheckinsError(err instanceof Error ? err.message : "历史打卡读取失败，请稍后重试。");
      });
  }, [userId]);

  const handleLoadMoreCheckins = useCallback(async () => {
    if (!userId || checkinsLoadingMore || !checkinsHasMore) return;
    const seq = checkinsReqSeqRef.current;
    setCheckinsLoadingMore(true);
    try {
      const res = await listCheckins({ limit: CHECKIN_PAGE_SIZE, offset: checkins.length });
      if (!mountedRef.current || seq !== checkinsReqSeqRef.current) return;
      const incoming = res.items || [];
      setCheckins((prev) => {
        const seen = new Set(prev.map((item) => item.id));
        return [...prev, ...incoming.filter((item) => !seen.has(item.id))];
      });
      if (res.counts) setCheckinCounts(res.counts);
      if (Array.isArray(res.effective_cards)) setEffectiveCards(res.effective_cards);
      setCheckinsHasMore(Boolean(res.has_more));
      if (typeof res.total === "number") setCheckinsTotal(res.total);
    } catch (err: unknown) {
      if (mountedRef.current) {
        setCheckinsError(err instanceof Error ? err.message : "更多练习记录暂时未能加载，请稍后重试。");
      }
    } finally {
      if (mountedRef.current) setCheckinsLoadingMore(false);
    }
  }, [userId, checkinsLoadingMore, checkinsHasMore, checkins.length]);

  useEffect(() => {
    refreshCheckins();
  }, [refreshCheckins]);

  // Count completed practice checkins per card (with effective_cards + guest local fallback)
  const practiceCountByCardId = useMemo(() => {
    const counts: Record<string, number> = {};
    if (userId) {
      for (const rec of checkins) {
        if (rec.card_id && rec.completed !== false) {
          counts[rec.card_id] = (counts[rec.card_id] || 0) + 1;
        }
      }
      for (const eff of effectiveCards) {
        if (eff.card_id && eff.completed_count > 0) {
          counts[eff.card_id] = Math.max(counts[eff.card_id] || 0, eff.completed_count);
        }
      }
    } else {
      const pending = listPendingGuestQuickCheckins();
      for (const rec of pending) {
        if (rec.card_id && rec.completed !== false) {
          counts[rec.card_id] = (counts[rec.card_id] || 0) + 1;
        }
      }
    }
    return counts;
  }, [userId, checkins, effectiveCards]);

  const practicedCardCount = useMemo(
    () => Object.keys(practiceCountByCardId).length,
    [practiceCountByCardId],
  );

  const effectiveCoolingByCardId = useMemo(() => {
    const map = new Map<string, EffectiveCardItem>();
    for (const entry of effectiveCards) {
      if (!entry?.card_id) continue;
      const delta = typeof entry.avg_cooling_delta === "number" ? entry.avg_cooling_delta : null;
      const improved = typeof entry.improved_count === "number" ? entry.improved_count : 0;
      if ((delta !== null && Number.isFinite(delta) && delta > 0) || improved > 0) {
        map.set(entry.card_id, entry);
      }
    }
    return map;
  }, [effectiveCards]);

  const cardById = useMemo(() => new Map(cards.map((c) => [c.id, c])), [cards]);
  const selectedCard = useMemo(
    () => (selectedCardId ? cardById.get(selectedCardId) || cards[0] || null : cards[0] || null),
    [selectedCardId, cardById, cards],
  );

  const hasTempSplitPhrases = Boolean(selectedCard?.hot_phrase || selectedCard?.calm_phrase);
  const fallbackPhrase = selectedCard?.example_phrase || selectedCard?.example || "";

  const guidedSteps = useMemo<GuidedStepDef[]>(() => {
    if (!selectedCard) return [];
    const list: GuidedStepDef[] = [];
    if (selectedCard.anchor_15s) {
      list.push({ id: "anchor", num: "01", label: "15 秒稳住" });
    }
    if (selectedCard.steps && selectedCard.steps.length > 0) {
      list.push({ id: "steps", num: String(list.length + 1).padStart(2, "0"), label: "照着做" });
    }
    if (hasTempSplitPhrases || fallbackPhrase || selectedCard.plan_b) {
      list.push({ id: "phrases", num: String(list.length + 1).padStart(2, "0"), label: "直接这样说" });
    }
    list.push({ id: "checkin", num: String(list.length + 1).padStart(2, "0"), label: "练完记一笔" });
    return list;
  }, [selectedCard, hasTempSplitPhrases, fallbackPhrase]);

  const currentStepIndex = useMemo(() => {
    const idx = guidedSteps.findIndex((s) => s.id === activeStepId);
    return idx >= 0 ? idx : 0;
  }, [guidedSteps, activeStepId]);

  const currentGuidedStep = guidedSteps[currentStepIndex] || null;

  useEffect(() => {
    if (guidedSteps.length > 0 && !guidedSteps.some((s) => s.id === activeStepId)) {
      setActiveStepId(guidedSteps[0].id);
    }
  }, [guidedSteps, activeStepId]);

  const draft = useResilientDraft<CheckinDraftState>({
    storageKey: `safehome:resilientDraft:checkin:${selectedCard?.id || "none"}`,
    submissionPrefix: "checkin",
    value: checkinForm,
    restore: (values) => setCheckinForm({ ...INITIAL_CHECKIN, ...values }),
    hasContent: (v) =>
      Boolean(v.beforeSet || v.afterSet || v.helpfulnessRating || v.reflection.trim() || v.skipReason.trim()),
  });

  const handleSelectCard = useCallback(
    (cardId: string, scrollFocus = false) => {
      speech.stop();
      setSelectedCardId(cardId);
      setActiveStepId("anchor");
      setCheckedSteps([]);
      setCopiedKey("");
      setCheckinOpen(false);
      setCheckinForm(INITIAL_CHECKIN);
      setCheckinSuccess("");
      setCheckinError("");
      setCheckinFeedback(null);
      setPostPracticeHighTension(false);
      setMobileCatalogOpen(false);
      resetAnchorTimer();
      if (scrollFocus && typeof window !== "undefined" && window.innerWidth <= 960) {
        window.requestAnimationFrame(() => {
          focusStageRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
        });
      }
    },
    [resetAnchorTimer, speech],
  );

  const handleChangeStep = (stepId: GuidedStepId) => {
    speech.stop();
    setActiveStepId(stepId);
  };

  const handleChangeViewMode = (mode: PracticeViewMode) => {
    speech.stop();
    setViewMode(mode);
  };

  const handlePickFromDeck = (cardId: string) => {
    setDeckOpen(false);
    handleSelectCard(cardId, true);
  };

  const handleToggleStep = (idx: number) => {
    setCheckedSteps((prev) => {
      const alreadyDone = prev.includes(idx);
      if (!alreadyDone) {
        playCeladonChime(effectiveSoundEnabled);
      }
      return alreadyDone ? prev.filter((item) => item !== idx) : [...prev, idx];
    });
  };

  const handleCopyPhrase = (key: string, text: string) => {
    void copyPhraseText(text).then((ok) => {
      if (!ok || !mountedRef.current) return;
      setCopiedKey(key);
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => {
        if (mountedRef.current) setCopiedKey("");
      }, 2200);
    });
  };

  const handleToggleSpeakPhrase = (clipId: string, text: string) => {
    if (speech.isPlaying && speech.activeClipId === clipId) {
      speech.stop();
      return;
    }
    speech.speak(text, { clipId, rate: 0.9, volume: 0.86 });
  };

  const handleApplyReflectionPrompt = (promptText: string) => {
    const clean = promptText.trim();
    if (!clean) return;
    let appended = false;
    setCheckinForm((prev) => {
      const existing = prev.reflection.trim();
      if (existing.includes(clean)) return prev;
      appended = true;
      const starter = `${clean} `;
      return {
        ...prev,
        reflection: existing ? `${existing}\n${starter}` : starter,
      };
    });
    setJustAppliedPrompt(clean);
    if (promptPulseTimerRef.current !== null) {
      window.clearTimeout(promptPulseTimerRef.current);
    }
    promptPulseTimerRef.current = window.setTimeout(() => {
      if (mountedRef.current) setJustAppliedPrompt("");
      promptPulseTimerRef.current = null;
    }, 520);
    if (appended && motionAllowed) {
      focusInkRef.current?.trigger({ kind: "ink-bloom", origin: { x: 0.44, y: 0.72 } });
    }
  };

  const stages = useMemo(() => groupTrainingCardsByStage(cards), [cards]);

  const stageLevelByCardId = useMemo(() => {
    const map: Record<string, number> = {};
    for (const s of stages) {
      for (const cat of s.categories) {
        for (const c of cat.cards) {
          map[c.id] = s.level;
        }
      }
    }
    return map;
  }, [stages]);

  const filteredStages = useMemo(() => {
    const q = keyword.trim().toLowerCase();
    return stages
      .filter((s) => stageFilter === 0 || s.level === stageFilter)
      .map((s) => ({
        ...s,
        categories: s.categories
          .filter((cat) => !categoryFilter || cat.key === categoryFilter)
          .map((cat) => ({
            ...cat,
            cards: cat.cards.filter((c) => {
              if (practicedOnly && !(practiceCountByCardId[c.id] > 0)) return false;
              if (!q) return true;
              const haystack = [
                c.title,
                c.user_facing_title,
                c.purpose,
                c.suitable_scene,
                c.today_goal,
                c.if_then,
                ...(c.tags || []),
                ...(c.suitable_for || []),
                ...(c.age_bands || []),
              ]
                .filter(Boolean)
                .join(" ")
                .toLowerCase();
              return haystack.includes(q);
            }),
          }))
          .filter((cat) => cat.cards.length > 0),
      }))
      .filter((s) => s.categories.length > 0);
  }, [stages, stageFilter, categoryFilter, practicedOnly, practiceCountByCardId, keyword]);

  const visibleCount = useMemo(
    () =>
      filteredStages.reduce(
        (sum, s) => sum + s.categories.reduce((cSum, cat) => cSum + cat.cards.length, 0),
        0,
      ),
    [filteredStages],
  );

  const handleEvaluateRecommendation = async (card: TrainingCardItem, evaluation: FeedbackEvaluationValue) => {
    if (!user || recEvalSaving) return;
    setRecEvalSaving(true);
    setRecEvalNotice("");
    try {
      await createFeedbackLedgerEntry({
        source_type: "training_recommendation",
        source_id: card.id,
        content_version: card.version || card.id,
        evaluation,
      });
      if (!mountedRef.current) return;
      setRecEvalMap((prev) => ({ ...prev, [card.id]: evaluation }));

      if ((evaluation === "does_not_match" || evaluation === "uncomfortable") && recommendedQueue.length > 1) {
        const nextQueue = [
          ...recommendedQueue.filter((item) => item.id !== card.id),
          card,
        ];
        setRecommendedQueue(nextQueue);
        if (nextQueue[0]) handleSelectCard(nextQueue[0].id);
        setRecEvalNotice(
          evaluation === "uncomfortable"
            ? "已暂停优先推荐这张卡，并为你换上下一张备选练习。"
            : "已记录不太贴切，为你把下一张备选练习提到了前面。",
        );
      } else {
        setRecEvalNotice("已记录你对这张推荐卡的核对。");
      }
    } catch (err: unknown) {
      if (!mountedRef.current) return;
      setRecEvalNotice(err instanceof Error ? err.message : "评价暂时没能保存，请稍后再试。");
    } finally {
      if (mountedRef.current) setRecEvalSaving(false);
    }
  };

  const handleSubmitCheckin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedCard || !user || checkinSubmitting) return;
    draft.flush(checkinForm);
    setCheckinSubmitting(true);
    setCheckinError("");
    setCheckinSuccess("");

    try {
      const reflectionSnapshot = checkinForm.reflection.trim();
      const cardTitleSnapshot = selectedCard.user_facing_title || selectedCard.title;
      const beforeSnapshot = checkinForm.beforeSet ? checkinForm.emotionBefore : undefined;
      const afterSnapshot = checkinForm.afterSet ? checkinForm.emotionAfter : undefined;

      const created = await createCheckin({
        card_id: selectedCard.id,
        diary_id: queryParams.diaryId || undefined,
        completed: true,
        emotion_before: beforeSnapshot,
        emotion_after: afterSnapshot,
        helpfulness_rating: checkinForm.helpfulnessRating || undefined,
        reflection: reflectionSnapshot,
        skip_reason: checkinForm.skipReason.trim() || undefined,
        client_submission_id: draft.clientSubmissionId,
      });
      if (!mountedRef.current) return;
      draft.clear();
      setCheckinForm(INITIAL_CHECKIN);
      const isHighAfter = Boolean(afterSnapshot !== undefined && afterSnapshot >= 8);
      setPostPracticeHighTension(isHighAfter);
      refreshCheckins();

      const createdHighRisk = Boolean(
        created.risk_level === "high" ||
          isHighRiskTriggered(created) ||
          Boolean(created.safe_response),
      );
      if (createdHighRisk) {
        speech.stop();
        setCheckinRiskReceipt({
          risk_level: created.risk_level || "high",
          safe_response:
            created.safe_response ||
            created.risk_assessment?.safe_response ||
            "",
        });
        setCheckinFeedback(null);
        setCheckinSuccess("");
        setRecommendedQueue([]);
        return;
      }

      setCheckinSuccess("已记下这次练习尝试，可以继续留意这个小动作在日常里的顺手程度。");

      const summaryText = reflectionSnapshot
        ? `完成练习「${cardTitleSnapshot}」：${reflectionSnapshot}`
        : `完成练习「${cardTitleSnapshot}」${beforeSnapshot != null && afterSnapshot != null ? `，情绪从 ${beforeSnapshot} 分变化到 ${afterSnapshot} 分` : ""}。`;
      const wf = await requestWritingFeedback({
        text: summaryText,
        scene: selectedCard.suitable_scene || "情绪调节练习",
        mood_score: afterSnapshot ?? beforeSnapshot,
        context: { card_id: selectedCard.id },
      });
      if (!mountedRef.current) return;
      setCheckinFeedback(wf);
      setCheckinFeedbackAt(new Date().toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" }));
      if (wf?.crisis_intercept) {
        speech.stop();
        setRecommendedQueue([]);
        return;
      }
      if (!isHighAfter) {
        setReleaseSeq((prev) => prev + 1);
        if (motionAllowed) {
          focusInkRef.current?.trigger({ kind: "warm-seal", origin: { x: 0.5, y: 0.8 } });
        }
        playCeladonChime(soundEnabled);
      } else {
        focusInkRef.current?.clear();
      }
    } catch (err: unknown) {
      if (!mountedRef.current) return;
      setCheckinError(err instanceof Error ? err.message : "打卡暂时没能保存，请检查网络后再试。");
    } finally {
      if (mountedRef.current) setCheckinSubmitting(false);
    }
  };

  const nextQuery = `?next=${encodeURIComponent(`${location.pathname}${location.search}`)}`;

  const selectedTheoryClean = useMemo(() => {
    if (!selectedCard) return "";
    return sanitizeParentCopy(selectedCard.theory_source || "");
  }, [selectedCard]);

  const reflectionQuestions = useMemo(() => {
    if (!selectedCard?.reflection_questions?.length) return [];
    return selectedCard.reflection_questions
      .map((q) => sanitizeParentCopy(String(q || "").trim()))
      .filter(Boolean)
      .slice(0, 3);
  }, [selectedCard]);

  const totalSteps = selectedCard?.steps?.length || 0;
  const stepProgressPct = totalSteps > 0 ? Math.round((checkedSteps.length / totalSteps) * 100) : 0;
  const anchorProgressPct = Math.round(((ANCHOR_DURATION_SECONDS - anchorLeft) / ANCHOR_DURATION_SECONDS) * 100);
  const selectedStageLevel = selectedCard ? stageLevelByCardId[selectedCard.id] || 1 : 1;
  const selectedPracticeCount = selectedCard ? practiceCountByCardId[selectedCard.id] || 0 : 0;
  const stopRulesList = selectedCard?.stop_rules?.length
    ? selectedCard.stop_rules
    : selectedCard?.not_suitable_for || [];
  const recentCheckinsDisplay = checkins;
  const selectedCardTitle = selectedCard ? selectedCard.user_facing_title || selectedCard.title : "选择一张练习卡";

  const isStepComplete = (stepId: GuidedStepId): boolean => {
    if (stepId === "anchor") return anchorStatus === "done";
    if (stepId === "steps") return totalSteps > 0 && checkedSteps.length === totalSteps;
    if (stepId === "checkin") return Boolean(checkinSuccess);
    return false;
  };

  const renderAnchorBlock = () => {
    if (!selectedCard?.anchor_15s) return null;
    return (
      <section className="cp-trn-anchor-card" aria-label="先做这 15 秒">
        <div className="cp-trn-anchor-top">
          <span className="cp-trn-anchor-kicker">先做这 15 秒</span>
          <span className="cp-trn-anchor-clock cp-tabular" aria-live="polite">
            {anchorStatus === "done" ? (
              "已完成 15 秒"
            ) : (
              <SpringNumberTicker value={anchorLeft} suffix=" 秒" />
            )}
          </span>
        </div>
        <p className="cp-trn-anchor-copy">{selectedCard.anchor_15s}</p>
        <div className="cp-trn-anchor-bar-track" aria-hidden="true">
          <div
            className="cp-trn-anchor-bar-fill"
            style={{ width: `${anchorProgressPct}%` }}
          />
        </div>
        <div className="cp-trn-anchor-controls">
          <button
            type="button"
            className={`cp-trn-timer-btn${anchorStatus === "running" ? " is-running" : ""}`}
            onClick={handleToggleAnchorTimer}
          >
            {anchorStatus === "running"
              ? "暂停计时"
              : anchorStatus === "paused"
                ? "继续呼吸"
                : anchorStatus === "done"
                  ? "再来 15 秒"
                  : "开始 15 秒呼吸"}
          </button>
          {anchorStatus !== "idle" ? (
            <button
              type="button"
              className="cp-trn-timer-reset"
              onClick={resetAnchorTimer}
            >
              重置
            </button>
          ) : null}
          <span className="cp-trn-anchor-hint">
            {anchorStatus === "running"
              ? getBreathingCue(anchorLeft)
              : anchorStatus === "done"
                ? "这 15 秒已经替自己留出了缓冲，可以接着走下一步。"
                : "点一下，跟着安静呼气 15 秒。"}
          </span>
        </div>
      </section>
    );
  };

  const renderStepsBlock = (withBorderTop: boolean) => {
    if (!selectedCard?.steps || selectedCard.steps.length === 0) return null;
    return (
      <section
        className={withBorderTop ? "cp-trn-section" : "cp-trn-section cp-trn-section--flush"}
        aria-label="分步练习清单"
      >
        <div className="cp-row-between">
          <h3 className="cp-trn-section-title">练习步骤</h3>
          <span className="cp-trn-step-progress-text cp-tabular">
            已完成 <SpringNumberTicker value={checkedSteps.length} /> / {totalSteps} 步
          </span>
        </div>
        <div className="cp-trn-step-progress-track" aria-hidden="true">
          <div
            className="cp-trn-step-progress-fill"
            style={{ width: `${stepProgressPct}%` }}
          />
        </div>
        {selectedCard.if_then ? (
          <p className="cp-trn-trigger-cue">{selectedCard.if_then}</p>
        ) : null}
        <ol className="cp-trn-step-list">
          {selectedCard.steps.map((step, i) => {
            const done = checkedSteps.includes(i);
            return (
              <li key={i} className={`cp-trn-step-item${done ? " is-done" : ""}`}>
                <button
                  type="button"
                  className="cp-trn-step-btn"
                  aria-pressed={done}
                  onClick={() => handleToggleStep(i)}
                >
                  <span className="cp-trn-step-mark" aria-hidden="true">
                    {done ? "✓" : i + 1}
                  </span>
                  <span className="cp-trn-step-text">{step}</span>
                </button>
              </li>
            );
          })}
        </ol>
        {totalSteps > 0 && checkedSteps.length === totalSteps ? (
          <p className="cp-trn-steps-complete" role="status">
            这一轮步骤都走完啦，可以继续看看直接可用的参考说法，或顺手记下此刻的变化。
          </p>
        ) : null}
      </section>
    );
  };

  const renderPhrasesAndPlanBBlock = (withBorderTop: boolean) => {
    if (!selectedCard) return null;
    const renderVoiceCaptionBar = (clipId: string) => {
      if (!speech.isPlaying || speech.activeClipId !== clipId) return null;
      return (
        <div className="cp-trn-voice-bar" aria-live="polite">
          <div className="cp-trn-voice-track" aria-hidden="true">
            <div
              className="cp-trn-voice-fill"
              style={{ width: `${Math.max(8, Math.round(speech.captionProgress * 100))}%` }}
            />
          </div>
          <span className="cp-trn-voice-hint">
            {speech.mode === "speech" ? "正在轻声朗读参考说法" : "静音字幕跟读中"}
          </span>
        </div>
      );
    };

    return (
      <div className="cp-trn-step-group">
        {hasTempSplitPhrases ? (
          <section
            className={withBorderTop ? "cp-trn-section" : "cp-trn-section cp-trn-section--flush"}
            aria-label="参考说法：即时止损与温和协商"
          >
            <h3 className="cp-trn-section-title">直接这样说</h3>
            <div className="cp-trn-dialogue-grid">
              {selectedCard.hot_phrase ? (
                <div className="cp-trn-dialogue-card cp-trn-dialogue-card--hot">
                  <div className="cp-trn-dialogue-head">
                    <div className="cp-trn-dialogue-title-group">
                      <span className="cp-trn-dialogue-tag is-hot">即时止损</span>
                      <span className="cp-trn-dialogue-sub">火气上来时</span>
                    </div>
                    <div className="cp-trn-dialogue-actions">
                      <button
                        type="button"
                        className={`cp-trn-voice-btn${
                          speech.isPlaying && speech.activeClipId === `hot:${selectedCard.id}` ? " is-playing" : ""
                        }`}
                        aria-pressed={speech.isPlaying && speech.activeClipId === `hot:${selectedCard.id}`}
                        onClick={() =>
                          handleToggleSpeakPhrase(`hot:${selectedCard.id}`, selectedCard.hot_phrase || "")
                        }
                      >
                        {speech.isPlaying && speech.activeClipId === `hot:${selectedCard.id}`
                          ? "停播"
                          : "轻声听"}
                      </button>
                      <button
                        type="button"
                        className={`cp-trn-copy-btn${copiedKey === "hot" ? " is-copied" : ""}`}
                        onClick={() => handleCopyPhrase("hot", selectedCard.hot_phrase || "")}
                      >
                        {copiedKey === "hot" ? "✓ 已复制" : "复制"}
                      </button>
                    </div>
                  </div>
                  <p className="cp-trn-phrase-quote">“{selectedCard.hot_phrase}”</p>
                  {renderVoiceCaptionBar(`hot:${selectedCard.id}`)}
                </div>
              ) : null}

              {selectedCard.calm_phrase ? (
                <div className="cp-trn-dialogue-card cp-trn-dialogue-card--calm">
                  <div className="cp-trn-dialogue-head">
                    <div className="cp-trn-dialogue-title-group">
                      <span className="cp-trn-dialogue-tag is-calm">温和协商</span>
                      <span className="cp-trn-dialogue-sub">缓下来后再谈</span>
                    </div>
                    <div className="cp-trn-dialogue-actions">
                      <button
                        type="button"
                        className={`cp-trn-voice-btn${
                          speech.isPlaying && speech.activeClipId === `calm:${selectedCard.id}` ? " is-playing" : ""
                        }`}
                        aria-pressed={speech.isPlaying && speech.activeClipId === `calm:${selectedCard.id}`}
                        onClick={() =>
                          handleToggleSpeakPhrase(`calm:${selectedCard.id}`, selectedCard.calm_phrase || "")
                        }
                      >
                        {speech.isPlaying && speech.activeClipId === `calm:${selectedCard.id}`
                          ? "停播"
                          : "轻声听"}
                      </button>
                      <button
                        type="button"
                        className={`cp-trn-copy-btn${copiedKey === "calm" ? " is-copied" : ""}`}
                        onClick={() => handleCopyPhrase("calm", selectedCard.calm_phrase || "")}
                      >
                        {copiedKey === "calm" ? "✓ 已复制" : "复制"}
                      </button>
                    </div>
                  </div>
                  <p className="cp-trn-phrase-quote">“{selectedCard.calm_phrase}”</p>
                  {renderVoiceCaptionBar(`calm:${selectedCard.id}`)}
                </div>
              ) : null}
            </div>
          </section>
        ) : fallbackPhrase ? (
          <section
            className={withBorderTop ? "cp-trn-section" : "cp-trn-section cp-trn-section--flush"}
            aria-label="参考说法"
          >
            <h3 className="cp-trn-section-title">直接这样说</h3>
            <div className="cp-trn-dialogue-card cp-trn-dialogue-card--calm">
              <div className="cp-trn-dialogue-head">
                <span className="cp-trn-dialogue-tag is-calm">温和表达</span>
                <div className="cp-trn-dialogue-actions">
                  <button
                    type="button"
                    className={`cp-trn-voice-btn${
                      speech.isPlaying && speech.activeClipId === `single:${selectedCard.id}` ? " is-playing" : ""
                    }`}
                    aria-pressed={speech.isPlaying && speech.activeClipId === `single:${selectedCard.id}`}
                    onClick={() => handleToggleSpeakPhrase(`single:${selectedCard.id}`, fallbackPhrase)}
                  >
                    {speech.isPlaying && speech.activeClipId === `single:${selectedCard.id}` ? "停播" : "轻声听"}
                  </button>
                  <button
                    type="button"
                    className={`cp-trn-copy-btn${copiedKey === "single" ? " is-copied" : ""}`}
                    onClick={() => handleCopyPhrase("single", fallbackPhrase)}
                  >
                    {copiedKey === "single" ? "✓ 已复制" : "复制"}
                  </button>
                </div>
              </div>
              <blockquote className="cp-trn-single-quote">“{fallbackPhrase}”</blockquote>
              {renderVoiceCaptionBar(`single:${selectedCard.id}`)}
            </div>
          </section>
        ) : null}

        {selectedCard.plan_b ? (
          <section className="cp-trn-planb-card" aria-label="如果孩子顶嘴或不配合">
            <h3 className="cp-trn-planb-title">如果孩子顶嘴或不配合</h3>
            <p className="cp-trn-planb-text">{selectedCard.plan_b}</p>
          </section>
        ) : null}
      </div>
    );
  };

  const renderCheckinFormBody = () => {
    if (!selectedCard) return null;
    if (!user) {
      return (
        <div className="cp-stack-sm">
          <p className="cp-help">
            登录后可以保存练习前后情绪变化与个人反思，方便在复盘页查看哪种方式最合拍。
          </p>
          <div>
            <AppLink to={`/login${nextQuery}`} className="cp-btn cp-btn-primary cp-btn-sm">
              去登录并记录打卡
            </AppLink>
          </div>
        </div>
      );
    }

    return (
      <form className="cp-stack" onSubmit={handleSubmitCheckin}>
        {/* Before Score 0-10 */}
        <div className="cp-field">
          <div className="cp-row-between">
            <label className="cp-label" htmlFor="checkin-before-range">
              练习前紧绷分（0–10，可选）
            </label>
            <span className="cp-help cp-tabular">
              {checkinForm.beforeSet ? (
                <>
                  <SpringNumberTicker value={checkinForm.emotionBefore} suffix=" / 10" />
                  {checkinForm.emotionBefore === 0 ? "（平静）" : ""}
                </>
              ) : (
                UNSET_SCORE_LABEL
              )}
            </span>
          </div>
          {selectedCard.before_note_prompt ? (
            <p className="cp-trn-field-hint">{sanitizeParentCopy(selectedCard.before_note_prompt)}</p>
          ) : null}
          <input
            id="checkin-before-range"
            type="range"
            min={0}
            max={10}
            step={1}
            value={checkinForm.emotionBefore}
            onChange={(e) =>
              setCheckinForm((prev) => ({
                ...prev,
                emotionBefore: Number(e.target.value),
                beforeSet: true,
              }))
            }
            className={`cp-range${checkinForm.beforeSet ? "" : " is-unset"}`}
          />
          <div className="cp-trn-score-grid" role="group" aria-label="练习前情绪强度点选">
            {SCORES_0_TO_10.map((s) => (
              <button
                key={`b-${s}`}
                type="button"
                className={`cp-score-btn cp-tabular${
                  checkinForm.beforeSet && checkinForm.emotionBefore === s ? " is-active" : ""
                }`}
                aria-pressed={checkinForm.beforeSet && checkinForm.emotionBefore === s}
                onClick={() =>
                  setCheckinForm((prev) => ({
                    ...prev,
                    emotionBefore: s,
                    beforeSet: true,
                  }))
                }
              >
                {s}
                {s === 0 ? <small>平静</small> : null}
              </button>
            ))}
          </div>
        </div>

        {/* After Score 0-10 */}
        <div className="cp-field">
          <div className="cp-row-between">
            <label className="cp-label" htmlFor="checkin-after-range">
              练习后紧绷分（0–10，可选）
            </label>
            <span className="cp-help cp-tabular">
              {checkinForm.afterSet ? (
                <>
                  <SpringNumberTicker value={checkinForm.emotionAfter} suffix=" / 10" />
                  {checkinForm.emotionAfter === 0 ? "（平静）" : ""}
                </>
              ) : (
                UNSET_SCORE_LABEL
              )}
            </span>
          </div>
          {selectedCard.after_note_prompt ? (
            <p className="cp-trn-field-hint">{sanitizeParentCopy(selectedCard.after_note_prompt)}</p>
          ) : null}
          <input
            id="checkin-after-range"
            type="range"
            min={0}
            max={10}
            step={1}
            value={checkinForm.emotionAfter}
            onChange={(e) => {
              const nextVal = Number(e.target.value);
              if (nextVal >= 8) focusInkRef.current?.clear();
              setCheckinForm((prev) => ({
                ...prev,
                emotionAfter: nextVal,
                afterSet: true,
              }));
            }}
            className={`cp-range${checkinForm.afterSet ? "" : " is-unset"}`}
          />
          <div className="cp-trn-score-grid" role="group" aria-label="练习后情绪强度点选">
            {SCORES_0_TO_10.map((s) => (
              <button
                key={`a-${s}`}
                type="button"
                className={`cp-score-btn cp-tabular${
                  checkinForm.afterSet && checkinForm.emotionAfter === s ? " is-active" : ""
                }`}
                aria-pressed={checkinForm.afterSet && checkinForm.emotionAfter === s}
                onClick={() => {
                  if (s >= 8) focusInkRef.current?.clear();
                  setCheckinForm((prev) => ({
                    ...prev,
                    emotionAfter: s,
                    afterSet: true,
                  }));
                }}
              >
                {s}
                {s === 0 ? <small>平静</small> : null}
              </button>
            ))}
          </div>
        </div>

        {currentAfterHighTension || postPracticeHighTension ? (
          <div className="cp-banner cp-banner-warn" role="status">
            <p className="cp-copy-soft">
              练习后紧绷分仍偏高（8 分以上）很正常，说明此刻身体需要更多缓冲。先不必勉强继续，可以用 3 秒急救缓一缓，或直接联系官方求助热线。
            </p>
            <div className="cp-row">
              <button
                type="button"
                className="cp-btn cp-btn-warm cp-btn-sm"
                onClick={() => triggerQuickCardModal({ group: "heat" })}
              >
                先做 3 秒呼吸降温
              </button>
              <AppLink to="/emergency" className="cp-btn cp-btn-ghost is-risk cp-btn-sm">
                紧急求助（12356 / 120 / 110 / 12338）
              </AppLink>
            </div>
          </div>
        ) : null}

        <div className="cp-field">
          <span className="cp-label">这次尝试的感觉</span>
          <div className="cp-pills">
            {(
              [
                { value: "helpful", label: "有帮助" },
                { value: "neutral", label: "一般" },
                { value: "not_helpful_yet", label: "暂时没有帮助" },
              ] as const
            ).map((opt) => (
              <button
                key={opt.value}
                type="button"
                className={`cp-pill${checkinForm.helpfulnessRating === opt.value ? " is-active" : ""}`}
                aria-pressed={checkinForm.helpfulnessRating === opt.value}
                onClick={() =>
                  setCheckinForm((prev) => ({
                    ...prev,
                    helpfulnessRating: prev.helpfulnessRating === opt.value ? "" : opt.value,
                  }))
                }
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        <div className="cp-field">
          <label className="cp-label" htmlFor="checkin-reflection">
            一句小发现（可选）
          </label>
          {reflectionQuestions.length > 0 ? (
            <div className="cp-trn-prompt-wrap">
              <span className="cp-trn-field-hint">点一句直接填入反思框</span>
              <div className="cp-trn-prompt-chips" role="group" aria-label="本卡反思引导题">
                {reflectionQuestions.map((question, idx) => {
                  const applied = checkinForm.reflection.includes(question);
                  const pulsing = justAppliedPrompt === question && !isQuietLocked;
                  return (
                    <button
                      key={idx}
                      type="button"
                      className={`cp-trn-prompt-chip s17-daily-prompt-chip${applied ? " is-applied" : ""}${
                        pulsing ? " is-pulsing" : ""
                      }`}
                      aria-pressed={applied}
                      onClick={() => handleApplyReflectionPrompt(question)}
                    >
                      {applied ? `✓ ${question}` : `+ ${question}`}
                    </button>
                  );
                })}
              </div>
            </div>
          ) : null}
          <textarea
            id="checkin-reflection"
            className="cp-textarea cp-textarea--compact"
            value={checkinForm.reflection}
            onChange={(e) =>
              setCheckinForm((prev) => ({ ...prev, reflection: e.target.value }))
            }
            placeholder="点上面任一句提示起头，或写下这次做到哪一步、下次想在哪句话上放轻一点"
          />
        </div>

        {checkinError ? (
          <div className="cp-banner cp-banner-warn" role="alert">
            {checkinError}
          </div>
        ) : null}
        {checkinSuccess ? (
          <div className="cp-banner cp-banner-info s17-daily-checkin-done" role="status">
            <span>{checkinSuccess}</span>
            {!isQuietLocked ? (
              <InkStampSeal
                label="已打卡"
                tone="celadon"
                size="sm"
                quietSafetyMode={quietSafetyMode}
                currentTension={checkinForm.afterSet ? checkinForm.emotionAfter : undefined}
              />
            ) : null}
          </div>
        ) : null}

        <div className="cp-row-between">
          <button
            type="submit"
            className="cp-btn cp-btn-primary"
            disabled={checkinSubmitting}
          >
            {checkinSubmitting ? "正在保存打卡…" : "保存这次练习"}
          </button>
          <button
            type="button"
            className="cp-btn cp-btn-ghost cp-btn-sm"
            onClick={() => triggerQuickCardModal({ group: "heat" })}
          >
            眼下火气太高？点 3 秒急救
          </button>
        </div>
      </form>
    );
  };

  return (
    <CompanionShell title="练习卡库" disableEffects={quietSafetyMode}>
      {/* High-risk safety intercept pinned at top */}
      {highRiskCheckin ? (
        <section className="cp-banner-safety" role="alert" aria-live="assertive">
          <h3>此刻先暂停练习，把安全放在第一位</h3>
          <p>
            {checkinRiskReceipt?.safe_response ||
              checkinFeedback?.safety_guidance?.message ||
              "你在练习反思中提到了需要优先关注安全的线索。现在不必继续打卡，请优先联系身边可信赖的人或官方援助热线。"}
          </p>
          <div className="cp-row">
            <AppLink to="/emergency" className="cp-btn cp-btn-danger">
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

      {/* Recommended Queue Spotlight (strictly suppressed when highRiskCheckin is active) */}
      {!highRiskCheckin && recommendedQueue.length > 0 ? (
        <section className="cp-trn-spotlight" aria-labelledby="rec-spotlight-heading">
          <div className="cp-row-between">
            <div className="cp-stack-xs">
              <span className="cp-kicker">为你匹配的推荐练习</span>
              <h2 id="rec-spotlight-heading" className="cp-card-title">
                {recommendedQueue[0].user_facing_title || recommendedQueue[0].title}
              </h2>
            </div>
            <button
              type="button"
              className="cp-btn cp-btn-primary cp-btn-sm"
              onClick={() => handleSelectCard(recommendedQueue[0].id, true)}
            >
              立即打开这张卡
            </button>
          </div>
          <p className="cp-copy-soft">
            {recommendedQueue[0].today_goal || recommendedQueue[0].purpose || "不必一次做完所有步骤，今天只需完成第一步。"}
          </p>
          {user ? (
            <div className="cp-row">
              <span className="cp-help">这张推荐合拍吗？</span>
              {(
                [
                  { value: "matches", label: "合拍" },
                  { value: "does_not_match", label: "不太贴切，换下一张" },
                  { value: "uncomfortable", label: "不太舒服，换卡" },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  disabled={recEvalSaving}
                  className={`cp-pill${recEvalMap[recommendedQueue[0].id] === opt.value ? " is-active" : ""}`}
                  aria-pressed={recEvalMap[recommendedQueue[0].id] === opt.value}
                  onClick={() => {
                    void handleEvaluateRecommendation(recommendedQueue[0], opt.value);
                  }}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          ) : null}
          {recEvalNotice ? <p className="cp-help">{recEvalNotice}</p> : null}
        </section>
      ) : null}

      {/* Borderless Hairline Filter & Search Strip */}
      <section className="cp-trn-toolbar" aria-label="训练卡检索与阶段筛选">
        <div className="cp-trn-toolbar-top">
          <input
            type="search"
            className="cp-input cp-trn-search"
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
            placeholder="搜一个眼下的场景或词，例如：作业、停顿、睡前、顶嘴、自责"
            aria-label="搜索训练卡"
          />
          <div className="cp-trn-toolbar-actions">
            <span className="cp-help cp-meta-nowrap cp-tabular">
              当前匹配 <SpringNumberTicker value={visibleCount} /> 张
            </span>
            {!loading && cards.length > 1 ? (
              <button
                type="button"
                className={`cp-pill cp-trn-deck-pill${deckOpen ? " is-active" : ""}`}
                aria-expanded={deckOpen}
                onClick={() => setDeckOpen((prev) => !prev)}
              >
                {deckOpen ? "收起抽牌堆" : "手气抽一张"}
              </button>
            ) : null}
            <AppLink to="/companion/courses?explainer=T-04" className="cp-trn-explainer-link">
              95 秒练卡示范
            </AppLink>
          </div>
        </div>

        <div className="cp-trn-filter-bar">
          <div className="cp-trn-stage-strip" role="group" aria-label="按阶段筛选">
            <button
              type="button"
              className={`cp-pill cp-trn-stage-pill${stageFilter === 0 ? " is-active" : ""}`}
              aria-pressed={stageFilter === 0}
              onClick={() => {
                setStageFilter(0);
                setCategoryFilter("");
              }}
            >
              <span className="cp-trn-stage-label-full">全部 3 个阶段</span>
              <span className="cp-trn-stage-label-short">全部</span>
            </button>
            {stages.map((stage) => (
              <button
                key={stage.level}
                type="button"
                className={`cp-pill cp-trn-stage-pill${stageFilter === stage.level ? " is-active" : ""}`}
                aria-pressed={stageFilter === stage.level}
                onClick={() => {
                  setStageFilter(stage.level);
                  setCategoryFilter("");
                }}
              >
                <span className="cp-trn-stage-label-full">{stage.title}</span>
                <span className="cp-trn-stage-label-short">
                  {STAGE_SHORT_LABELS[stage.level] || stage.title}
                </span>
              </button>
            ))}
          </div>

          <button
            type="button"
            className={`cp-pill cp-trn-practiced-pill${practicedOnly ? " is-active" : ""}`}
            aria-pressed={practicedOnly}
            onClick={() => setPracticedOnly((prev) => !prev)}
          >
            <span>我练过的</span>
            {practicedCardCount > 0 ? (
              <span className="cp-trn-practiced-badge cp-tabular">{practicedCardCount}</span>
            ) : null}
          </button>
        </div>

        {stageFilter !== 0 ? (
          <div className="cp-pills" role="group" aria-label="按子类筛选">
            <button
              type="button"
              className={`cp-chip${categoryFilter === "" ? " is-selected" : ""}`}
              aria-pressed={categoryFilter === ""}
              onClick={() => setCategoryFilter("")}
            >
              本阶段全部
            </button>
            {stages
              .find((s) => s.level === stageFilter)
              ?.categories.map((cat) => (
                <button
                  key={cat.key}
                  type="button"
                  className={`cp-chip${categoryFilter === cat.key ? " is-selected" : ""}`}
                  aria-pressed={categoryFilter === cat.key}
                  onClick={() => setCategoryFilter(categoryFilter === cat.key ? "" : cat.key)}
                >
                  {cat.label}（{cat.cards.length}）
                </button>
              ))}
          </div>
        ) : null}
      </section>

      {/* Spring Physics Card Deck Drawer ("手气抽一张") */}
      {deckOpen && !loading && cards.length > 0 ? (
        <SpringCardDeck
          cards={cards}
          selectedCardId={selectedCard?.id}
          practicedCounts={practiceCountByCardId}
          soundEnabled={effectiveSoundEnabled}
          onPickCard={handlePickFromDeck}
          onClose={() => setDeckOpen(false)}
        />
      ) : null}

      {loading ? (
        <div className="cp-card" aria-live="polite">
          正在加载练习卡库…
        </div>
      ) : loadError ? (
        <div className="cp-banner cp-banner-warn" role="alert">
          <p className="cp-copy-flush">{loadError}</p>
          <div>
            <button type="button" className="cp-btn cp-btn-secondary cp-btn-sm" onClick={loadCards}>
              重试加载
            </button>
          </div>
        </div>
      ) : (
        <div className="cp-trn-studio">
          {/* Mobile (< 960px) Collapsible Catalog Bar so Focus Card sits directly in Screen 1 */}
          <div className="cp-trn-mobile-bar">
            <div className="cp-trn-mobile-current">
              <span className="cp-trn-mobile-kicker">当前练习卡</span>
              <strong className="cp-trn-mobile-title">{selectedCardTitle}</strong>
            </div>
            <button
              type="button"
              className="cp-btn cp-btn-outline cp-btn-sm cp-trn-mobile-toggle"
              aria-expanded={mobileCatalogOpen}
              onClick={() => setMobileCatalogOpen((prev) => !prev)}
            >
              {mobileCatalogOpen ? "收起目录" : `切换卡片（${visibleCount}）`}
            </button>
          </div>

          {/* Left: Clean Hairline Pocket-Card Catalog with subtle bottom scroll fade mask */}
          <div className={`cp-trn-catalog-wrap${mobileCatalogOpen ? " is-mobile-open" : ""}`}>
            <aside className="cp-trn-catalog" aria-label="练习卡目录">
              {filteredStages.length === 0 ? (
                <div className="cp-trn-empty">
                  <p className="cp-help">
                    {practicedOnly
                      ? user
                        ? "你还没有标记过已练卡片，先打开任意一张完成打卡，就会出现在这里。"
                        : "登录后即可在这里按「我练过的」回看已打卡卡片。"
                      : "没有找到匹配的训练卡，可以清空关键词再看看。"}
                  </p>
                  {practicedOnly ? (
                    <button
                      type="button"
                      className="cp-btn cp-btn-outline cp-btn-sm"
                      onClick={() => setPracticedOnly(false)}
                    >
                      查看全部 84 张练习卡
                    </button>
                  ) : null}
                </div>
              ) : (
                filteredStages.map((stage) => (
                  <section key={stage.level} className="cp-trn-stage-block">
                    <header className="cp-trn-stage-head">
                      <h2>{stage.title}</h2>
                    </header>

                    {stage.categories.map((cat) => (
                      <div key={cat.key} className="cp-trn-cat-block">
                        <div className="cp-trn-cat-head">
                          <strong className="cp-trn-cat-title">{cat.label}</strong>
                          <span className="cp-help cp-tabular">{cat.cards.length} 张</span>
                        </div>
                        <div className="cp-trn-pocket-list">
                          {cat.cards.map((card) => {
                            const isSelected = selectedCard?.id === card.id;
                            const practicedCount = practiceCountByCardId[card.id] || 0;
                            return (
                              <button
                                key={card.id}
                                type="button"
                                className={`cp-trn-pocket${isSelected ? " is-active" : ""}`}
                                aria-pressed={isSelected}
                                onClick={() => handleSelectCard(card.id, true)}
                              >
                                <div className="cp-trn-pocket-top">
                                  <strong>{card.user_facing_title || card.title}</strong>
                                  <span className="cp-trn-pocket-right">
                                    {practicedCount > 0 ? (
                                      <span className="cp-trn-pocket-count cp-tabular">
                                        已练 {practicedCount} 次
                                      </span>
                                    ) : null}
                                    {card.duration_minutes ? (
                                      <span className="cp-trn-pocket-time cp-tabular">
                                        {card.duration_minutes} 分钟
                                      </span>
                                    ) : null}
                                  </span>
                                </div>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    ))}
                  </section>
                ))
              )}
            </aside>
          </div>

          {/* Right: Editorial Focused Journal Stage */}
          <article
            ref={focusStageRef}
            className={`cp-trn-focus${isQuietLocked ? " s17-daily-quiet-lock" : ""}`}
            data-quiet-safety={isQuietLocked ? "true" : undefined}
            aria-labelledby="selected-card-title"
          >
            {selectedCard ? (
              <div className={`cp-trn-focus-sheet s17-daily-ink-host${isQuietLocked ? " s17-daily-quiet-card" : ""}`}>
                {allowGentleEffects ? (
                  <>
                    <InkParticleCanvas
                      ref={focusInkRef}
                      quietSafetyMode={quietSafetyMode}
                      currentTension={checkinForm.afterSet ? checkinForm.emotionAfter : undefined}
                    />
                    <GentleReleaseParticles
                      triggerSeq={releaseSeq}
                      tone={selectedStageLevel === 1 ? "warm" : "celadon"}
                    />
                  </>
                ) : null}
                {!quietSafetyMode ? <StageCornerEmblem stageLevel={selectedStageLevel} /> : null}

                {/* 1. Editorial Masthead + Mode Switch + Optional Sound Cue */}
                <header className="cp-trn-focus-head">
                  <div className="cp-trn-focus-topbar">
                    <div className="cp-trn-focus-meta">
                      {selectedCard.suitable_scene ? (
                        <span className="cp-trn-scene-pill">{selectedCard.suitable_scene}</span>
                      ) : null}
                      {selectedCard.duration_minutes ? (
                        <span className="cp-help cp-tabular">约 {selectedCard.duration_minutes} 分钟</span>
                      ) : null}
                      {selectedPracticeCount > 0 ? (
                        <span className="cp-trn-meta-practiced cp-tabular">
                          你已练过 {selectedPracticeCount} 次
                        </span>
                      ) : null}
                      {!isQuietLocked && effectiveCoolingByCardId.has(selectedCard.id) ? (
                        <InkStampSeal
                          label="实测降温管用"
                          tone="celadon"
                          size="sm"
                          quietSafetyMode={quietSafetyMode}
                        />
                      ) : null}
                      {!isQuietLocked && checkinSuccess ? (
                        <InkStampSeal
                          label="已打卡"
                          tone="celadon"
                          size="sm"
                          quietSafetyMode={quietSafetyMode}
                        />
                      ) : null}
                    </div>

                    <div className="cp-trn-focus-controls">
                      <div className="cp-trn-mode-switch" role="tablist" aria-label="切换练卡视图">
                        <button
                          type="button"
                          role="tab"
                          aria-selected={viewMode === "guided"}
                          className={`cp-trn-mode-btn${viewMode === "guided" ? " is-active" : ""}`}
                          onClick={() => handleChangeViewMode("guided")}
                        >
                          分步专注
                        </button>
                        <button
                          type="button"
                          role="tab"
                          aria-selected={viewMode === "all"}
                          className={`cp-trn-mode-btn${viewMode === "all" ? " is-active" : ""}`}
                          onClick={() => handleChangeViewMode("all")}
                        >
                          全景一页
                        </button>
                      </div>
                      {allowGentleEffects ? (
                        <button
                          type="button"
                          className={`cp-trn-sound-btn${soundEnabled ? " is-on" : ""}`}
                          aria-pressed={soundEnabled}
                          onClick={() => {
                            const next = !soundEnabled;
                            setSoundEnabled(next);
                            if (next) playCeladonChime(true);
                          }}
                        >
                          {soundEnabled ? "轻声效：开" : "轻声效：关"}
                        </button>
                      ) : null}
                    </div>
                  </div>

                  <div className="cp-trn-title-wrap">
                    <h2 id="selected-card-title" className="cp-trn-focus-title">
                      {selectedCard.user_facing_title || selectedCard.title}
                    </h2>
                    {!highRiskCheckin ? (
                      <InkBrushUnderline
                        key={selectedCard.id}
                        tone={selectedStageLevel === 1 ? "warm" : "celadon"}
                        className="cp-trn-title-brush"
                      />
                    ) : null}
                  </div>
                  {selectedCard.today_goal || selectedCard.purpose ? (
                    <p className="cp-trn-focus-purpose">
                      {selectedCard.today_goal || selectedCard.purpose}
                    </p>
                  ) : null}
                </header>

                {/* 2. Guided 4-Step Mode (default) vs Panorama All-in-One Mode */}
                {viewMode === "guided" && currentGuidedStep ? (
                  <div className="cp-trn-guided-wrap">
                    <nav className="cp-trn-stepper" role="tablist" aria-label="四步专注练卡流程">
                      {guidedSteps.map((step) => {
                        const isActive = step.id === currentGuidedStep.id;
                        const done = isStepComplete(step.id);
                        return (
                          <button
                            key={step.id}
                            type="button"
                            role="tab"
                            aria-selected={isActive}
                            className={`cp-trn-step-tab${isActive ? " is-active" : ""}${done ? " is-done" : ""}`}
                            onClick={() => handleChangeStep(step.id)}
                          >
                            <span className="cp-trn-step-tab-num cp-tabular">
                              {done ? "✓" : step.num}
                            </span>
                            <span className="cp-trn-step-tab-label">{step.label}</span>
                          </button>
                        );
                      })}
                    </nav>

                    <AnimatePresence mode="wait" initial={false}>
                      <motion.div
                        key={`${selectedCard.id}-${currentGuidedStep.id}`}
                        className="cp-trn-step-panel"
                        initial={reducedMotion ? { opacity: 1 } : { opacity: 0, y: 6 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={reducedMotion ? { opacity: 1 } : { opacity: 0, y: -4 }}
                        transition={{ duration: reducedMotion ? 0 : 0.2, ease: [0.22, 1, 0.36, 1] }}
                      >
                        {currentGuidedStep.id === "anchor" ? renderAnchorBlock() : null}
                        {currentGuidedStep.id === "steps" ? renderStepsBlock(false) : null}
                        {currentGuidedStep.id === "phrases" ? renderPhrasesAndPlanBBlock(false) : null}
                        {currentGuidedStep.id === "checkin" ? (
                          <section className="cp-trn-section cp-trn-section--flush" aria-label="练完记一笔">
                            <div className="cp-row-between">
                              <h3 className="cp-trn-section-title">练完记一笔</h3>
                              <span className="cp-help">不用写很长，留下一句感受就够了</span>
                            </div>
                            {renderCheckinFormBody()}
                            {checkinFeedback && !highRiskCheckin ? (
                              <div className="cp-trn-feedback-wrap">
                                <WritingFeedbackPanel result={checkinFeedback} savedAt={checkinFeedbackAt} />
                              </div>
                            ) : null}
                          </section>
                        ) : null}
                      </motion.div>
                    </AnimatePresence>

                    <div className="cp-trn-step-footer">
                      <div>
                        {currentStepIndex > 0 ? (
                          <button
                            type="button"
                            className="cp-btn cp-btn-outline cp-btn-sm"
                            onClick={() => handleChangeStep(guidedSteps[currentStepIndex - 1].id)}
                          >
                            上一步：{guidedSteps[currentStepIndex - 1].label}
                          </button>
                        ) : (
                          <button
                            type="button"
                            className="cp-btn cp-btn-ghost cp-btn-sm"
                            onClick={() => triggerQuickCardModal({ group: "heat" })}
                          >
                            眼下火气太高？点 3 秒急救
                          </button>
                        )}
                      </div>

                      <div>
                        {currentStepIndex < guidedSteps.length - 1 ? (
                          <button
                            type="button"
                            className="cp-btn cp-btn-primary cp-btn-sm"
                            onClick={() => handleChangeStep(guidedSteps[currentStepIndex + 1].id)}
                          >
                            下一步：{guidedSteps[currentStepIndex + 1].label}
                          </button>
                        ) : (
                          <button
                            type="button"
                            className="cp-btn cp-btn-ghost cp-btn-sm"
                            onClick={() => handleChangeStep(guidedSteps[0].id)}
                          >
                            回到第一步：{guidedSteps[0].label}
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                ) : (
                  <>
                    {renderAnchorBlock()}
                    {renderStepsBlock(true)}
                    {renderPhrasesAndPlanBBlock(true)}

                    {/* Lightweight On-Demand Post-Practice Check-in (Panorama Mode) */}
                    <section className="cp-trn-checkin-wrap" aria-label="练后轻打卡">
                      <div className="cp-row-between">
                        <button
                          type="button"
                          className={checkinOpen ? "cp-btn cp-btn-outline" : "cp-btn cp-btn-primary"}
                          aria-expanded={checkinOpen}
                          onClick={() => setCheckinOpen((prev) => !prev)}
                        >
                          {checkinOpen ? "收起练后记录" : "练完了，记下此刻变化"}
                        </button>
                        <button
                          type="button"
                          className="cp-btn cp-btn-ghost cp-btn-sm"
                          onClick={() => triggerQuickCardModal({ group: "heat" })}
                        >
                          眼下火气太高？点 3 秒急救
                        </button>
                      </div>

                      {checkinSuccess && !checkinOpen ? (
                        <p className="cp-help cp-copy-success" role="status">
                          {checkinSuccess}
                        </p>
                      ) : null}

                      {checkinOpen ? (
                        <div className="cp-trn-checkin-panel">
                          {renderCheckinFormBody()}
                          {checkinFeedback && !highRiskCheckin ? (
                            <div className="cp-trn-feedback-wrap">
                              <WritingFeedbackPanel result={checkinFeedback} savedAt={checkinFeedbackAt} />
                            </div>
                          ) : null}
                        </div>
                      ) : null}
                    </section>
                  </>
                )}

                {/* Always-Available Sleek Single-Row Safety Disclosure Banner (DK-09 4 official hotlines) */}
                {stopRulesList.length > 0 ? (
                  <details className="cp-trn-stop-banner">
                    <summary className="cp-trn-stop-summary">
                      <span className="cp-trn-stop-summary-text">
                        <strong>先停下来的信号：</strong>
                        情绪冲到 8 分以上或出现安全风险时立即停练，优先照顾安全。
                      </span>
                      <span className="cp-trn-stop-summary-toggle">查看边界</span>
                    </summary>
                    <div className="cp-trn-stop-body">
                      <ul className="cp-trn-stop-list">
                        {stopRulesList.map((r, i) => (
                          <li key={i}>{r}</li>
                        ))}
                      </ul>
                      <div className="cp-trn-stop-actions">
                        <AppLink to="/emergency" className="cp-trn-stop-link">
                          紧急求助热线（12356 / 120 / 110 / 12338）
                        </AppLink>
                      </div>
                    </div>
                  </details>
                ) : null}

                {/* Theory Source, Minimum Dose & Mechanism (Folded by default, sanitized) */}
                {selectedTheoryClean || selectedCard.mechanism || selectedCard.minimum_dose?.suggested_frequency ? (
                  <details className="cp-trn-details">
                    <summary>科学依据与适用年龄</summary>
                    <div className="cp-trn-details-body">
                      {selectedCard.age_bands && selectedCard.age_bands.length > 0 ? (
                        <p>适用阶段：{selectedCard.age_bands.join("、")}</p>
                      ) : null}
                      {selectedCard.minimum_dose?.suggested_frequency ? (
                        <p>建议节奏：{selectedCard.minimum_dose.suggested_frequency}</p>
                      ) : null}
                      {selectedCard.mechanism ? <p>{sanitizeParentCopy(selectedCard.mechanism)}</p> : null}
                      {selectedTheoryClean ? <p className="cp-help">{selectedTheoryClean}</p> : null}
                    </div>
                  </details>
                ) : null}
              </div>
            ) : null}
          </article>
        </div>
      )}

      {/* Recent Checkin History + Effective Cards Strip + Pagination */}
      {user ? (
        <section className="cp-trn-history" aria-labelledby="checkin-history-heading">
          <div className="cp-trn-history-head">
            <h2 id="checkin-history-heading" className="cp-card-title">
              近期练习记录
            </h2>
            {checkinCounts && checkinCounts.completed > 0 ? (
              <div className="cp-trn-history-summary">
                <span className="cp-trn-summary-pill cp-tabular">
                  累计完成 <SpringNumberTicker value={checkinCounts.completed} /> 次练习
                </span>
                {typeof checkinCounts.avg_delta === "number" && checkinCounts.avg_delta < 0 ? (
                  <span className="cp-trn-summary-pill is-calm cp-tabular">
                    平均练后降温 {Math.abs(checkinCounts.avg_delta).toFixed(1)} 分
                  </span>
                ) : null}
              </div>
            ) : null}
          </div>

          {/* 非高危态展示「对我最管用的卡」轻展示条（消费 listCheckins 返回的 effective_cards） */}
          {!highRiskCheckin && effectiveCards.length > 0 ? (
            <div className="cp-trn-effective-strip" aria-label="对我最管用的卡">
              <div className="cp-trn-effective-head">
                <span className="cp-trn-effective-kicker">对我最管用的卡</span>
                <span className="cp-help">按你过往练后的降温变化自然排序，点一下即可再练</span>
              </div>
              <div className="cp-trn-effective-list">
                {effectiveCards.slice(0, 5).map((entry) => {
                  const title = resolveCheckinCardTitle(entry.card_id, entry.card_title, cardById);
                  const hasCooling =
                    (typeof entry.avg_cooling_delta === "number" && entry.avg_cooling_delta > 0) ||
                    (typeof entry.improved_count === "number" && entry.improved_count > 0);
                  const coolingText =
                    typeof entry.avg_cooling_delta === "number" && entry.avg_cooling_delta > 0
                      ? `平均降温 ${entry.avg_cooling_delta.toFixed(1)} 分`
                      : entry.improved_count && entry.improved_count > 0
                        ? `稳住 ${entry.improved_count} 次`
                        : null;
                  return (
                    <button
                      key={entry.card_id}
                      type="button"
                      className={`cp-trn-effective-pill s17-daily-eff-card${
                        selectedCard?.id === entry.card_id ? " is-selected" : ""
                      }`}
                      onClick={() => handleSelectCard(entry.card_id, true)}
                    >
                      <div className="s17-daily-eff-top">
                        <strong className="cp-trn-effective-title">{title}</strong>
                        {hasCooling ? (
                          <InkStampSeal
                            label="实测降温管用"
                            tone="celadon"
                            size="sm"
                            quietSafetyMode={quietSafetyMode}
                          />
                        ) : null}
                      </div>
                      <span className="cp-trn-effective-meta cp-tabular">
                        <span>练过 {entry.completed_count} 次</span>
                        {coolingText ? (
                          <span className="cp-trn-effective-cool">{coolingText}</span>
                        ) : null}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          ) : null}

          {checkinsLoading ? (
            <p className="cp-help" aria-live="polite">
              正在读取近期练习记录…
            </p>
          ) : checkinsError ? (
            <div className="cp-banner cp-banner-warn" role="alert">
              <p className="cp-copy-flush">{checkinsError}</p>
              <div>
                <button
                  type="button"
                  className="cp-btn cp-btn-secondary cp-btn-sm"
                  onClick={refreshCheckins}
                >
                  重试读取
                </button>
              </div>
            </div>
          ) : recentCheckinsDisplay.length === 0 ? (
            <p className="cp-help">还没有练习打卡记录，挑一张 1 分钟的卡片试完后记下第一笔。</p>
          ) : (
            <>
              <div className="cp-grid-2">
                {recentCheckinsDisplay.map((item) => {
                  const title = resolveCheckinCardTitle(item.card_id, item.card_title, cardById);
                  return (
                    <button
                      key={item.id}
                      type="button"
                      className="cp-timeline-item cp-trn-history-card"
                      onClick={() => handleSelectCard(item.card_id, true)}
                    >
                      <div className="cp-trn-history-body">
                        <strong>{title}</strong>
                        <p className="cp-help cp-meta-offset cp-tabular">
                          {item.emotion_before != null || item.emotion_after != null
                            ? `练前 ${item.emotion_before ?? "-"} → 练后 ${item.emotion_after ?? "-"}${item.emotion_after === 0 ? "（平静）" : ""}`
                            : "已完成一次练习"}
                        </p>
                        {item.reflection ? (
                          <p className="cp-copy-soft cp-meta-offset">{item.reflection}</p>
                        ) : null}
                      </div>
                      <div className="cp-trn-history-right">
                        <span className="cp-help cp-meta-nowrap cp-tabular">
                          {String(item.created_at || "").slice(5, 16).replace("T", " ")}
                        </span>
                        <span className="cp-trn-history-reopen">再练一次</span>
                      </div>
                    </button>
                  );
                })}
              </div>
              {checkinsHasMore ? (
                <div className="cp-trn-history-more">
                  <span className="cp-help cp-tabular">
                    已显示 {recentCheckinsDisplay.length} / {Math.max(checkinsTotal, recentCheckinsDisplay.length)} 条
                  </span>
                  <button
                    type="button"
                    className="cp-btn cp-btn-outline cp-btn-sm"
                    disabled={checkinsLoadingMore}
                    onClick={() => void handleLoadMoreCheckins()}
                  >
                    {checkinsLoadingMore ? "正在加载更多…" : "加载更多练习记录"}
                  </button>
                </div>
              ) : null}
            </>
          )}
        </section>
      ) : null}
    </CompanionShell>
  );
}
