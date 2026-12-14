// Author: Antigravity | Date: 2026-12-10 | Tool created by Antigravity
// 心安处今日工作台（/companion · Stage 13 W13-02）：
// 昼夜自适应焦点卡（手绘水彩笔触自绘制 + 温茶轻烟 + 光学微光）+ 10 秒原地情绪温度快记（渐变色阶轨 + 弹簧翻牌 + 仪式微光粒子）+
// 松动完美工坊与 9 门音视频短课衔接 + 光学微倾 3 秒急救卡 + 接入 /api/home/bootstrap 统一风控/图谱进度/未读消息闭环。
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { motion } from "motion/react";
import { AppLink, navigate, useLocationState } from "../../router";
import {
  getAuthSessionRevision,
  getToken,
  getUser,
  subscribeAuthSession,
} from "../../services/authState";
import {
  buildCompanionGreeting,
  CHANNEL_WELCOME_LABELS,
  createEmotionThermometer,
  displayStoredEmotion,
  formatLocalDateKey,
  getCachedQuickCards,
  getEmotionThermometerDay,
  getHomeBootstrap,
  getNextLightStep,
  getQuickCardsMerged,
  getSavedChannelAttribution,
  getTodayJourney,
  isHighRiskTriggered,
  listCheckins,
  listDiaries,
  mapMiniprogramUrlToWeb,
  rememberChannelFromSearch,
  trackProductEvent,
  type CheckinRecord,
  type DiaryRecord,
  type EmotionThermometerDayResponse,
  type HomeBootstrapResponse,
  type MergedQuickCard,
  type MergedQuickCardsBundle,
  type NextLightStepChildStage,
  type NextLightStepHotlineItem,
  type NextLightStepItem,
  type NextLightStepResponse,
  type TodayJourneyResponse,
} from "../../services/domains/parentCompanionApi";
import {
  GentleReleaseParticles,
  InkBrushUnderline,
  resetOpticalSurface,
  spawnWatercolorRipple,
  updateOpticalSurface,
} from "../../components/CompanionMotionFx";
import {
  CompanionShell,
  triggerInboxDrawer,
  triggerQuickCardModal,
} from "../../components/CompanionShell";
import { SpringNumberTicker } from "../../components/SpringNumberTicker";

const DIARY_DRAFT_STORAGE_PREFIX = "safehome:resilientDraft:diary:general";
const CHILD_STAGE_STORAGE_KEY = "safehome:perfectionismChildStage";

const NEXT_STEP_FALLBACK_HOTLINES: readonly NextLightStepHotlineItem[] = [
  { number: "12356", official_name: "全国心理援助热线" },
  { number: "120", official_name: "医疗急救" },
  { number: "110", official_name: "报警求助" },
  { number: "12338", official_name: "妇联维权热线" },
];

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

interface LocalDiaryDraftSummary {
  savedAt: string;
  scenePreview: string;
}

const THERMO_QUICK_TICKS = [
  { value: 0, label: "平静" },
  { value: 3, label: "轻微" },
  { value: 5, label: "偏紧" },
  { value: 8, label: "较高" },
  { value: 10, label: "临界" },
] as const;

function detectLocalDiaryDraft(userId?: string): LocalDiaryDraftSummary | null {
  if (!userId || typeof window === "undefined") return null;
  try {
    const key = `${DIARY_DRAFT_STORAGE_PREFIX}:user:${encodeURIComponent(userId)}`;
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as {
      ownerId?: string;
      savedAt?: string;
      values?: { eventDescription?: string; selectedScene?: string; customScene?: string };
    };
    if (!parsed || parsed.ownerId !== userId || !parsed.values) return null;
    const desc = String(parsed.values.eventDescription || "").trim();
    const scene = String(parsed.values.customScene || parsed.values.selectedScene || "").trim();
    if (!desc && !scene) return null;
    return {
      savedAt: parsed.savedAt || "",
      scenePreview: scene || desc.slice(0, 22),
    };
  } catch {
    return null;
  }
}

function formatShortTime(iso?: string | null): string {
  if (!iso) return "";
  return String(iso).slice(0, 16).replace("T", " ");
}

function resolveTemperatureBand(level: number): "calm" | "mid" | "high" {
  if (level <= 3) return "calm";
  if (level <= 7) return "mid";
  return "high";
}

function describeTemperature(level: number): string {
  if (level <= 3) return "相对平稳，可以按自己的节奏挑一个小练习。";
  if (level <= 6) return "有点绷紧，先停一拍再决定要不要回应。";
  if (level <= 7) return "情绪偏高，先照顾好呼吸和身体，不必急着讲道理。";
  return "此刻紧绷分已经较高，先点「3 秒急救」慢下来，若感到撑不住可直接打开紧急求助。";
}

function getQuickCardSubtitle(card: MergedQuickCard): string {
  const extended = card as MergedQuickCard & {
    suitable_scene?: string;
    purpose?: string;
  };
  if (extended.suitable_scene?.trim()) return extended.suitable_scene.trim();
  if (extended.purpose?.trim()) return extended.purpose.trim();
  const firstStep = card.steps?.[0]?.trim();
  if (firstStep) return firstStep;
  if (card.example_phrase?.trim()) return card.example_phrase.trim();
  return card.group === "heat" ? "在气头上，先稳住身体" : "冲突过后，温和修复";
}

function HomeTeaSteam() {
  return (
    <svg
      className="cp-home-tea-steam"
      viewBox="0 0 110 96"
      fill="none"
      aria-hidden="true"
      focusable="false"
    >
      <path
        className="lp-steam-strand lp-steam-strand--a"
        d="M40 90 C34 70, 50 56, 42 36 C36 22, 48 12, 44 2"
        stroke="currentColor"
        strokeWidth="4"
        strokeLinecap="round"
      />
      <path
        className="lp-steam-strand lp-steam-strand--b"
        d="M60 92 C68 72, 52 54, 62 34 C68 20, 58 10, 62 2"
        stroke="currentColor"
        strokeWidth="3.2"
        strokeLinecap="round"
      />
    </svg>
  );
}

function RightArrowIcon() {
  return (
    <svg
      className="cp-row-arrow"
      width="15"
      height="15"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d="M5 12h14m-5-5 5 5-5 5" />
    </svg>
  );
}

export function CompanionHomePage() {
  useSyncExternalStore(subscribeAuthSession, getAuthSessionRevision, getAuthSessionRevision);
  const location = useLocationState();
  const user = getUser();
  const userId = user?.id || "";
  const { greeting, dateText } = useMemo(() => buildCompanionGreeting(new Date()), []);

  const [quickBundle, setQuickBundle] = useState<MergedQuickCardsBundle | null>(() => getCachedQuickCards());
  const [intensity, setIntensity] = useState<number>(5);
  const [sliderTouched, setSliderTouched] = useState(false);
  const [thermoSaving, setThermoSaving] = useState(false);
  const [thermoSaveNotice, setThermoSaveNotice] = useState("");
  const [thermoSaveError, setThermoSaveError] = useState("");
  const [thermoSaveSeq, setThermoSaveSeq] = useState(0);

  const [journey, setJourney] = useState<TodayJourneyResponse | null>(null);
  const [journeyLoading, setJourneyLoading] = useState(false);
  const [journeyError, setJourneyError] = useState("");
  const [actionBusy, setActionBusy] = useState(false);

  const [bootstrap, setBootstrap] = useState<HomeBootstrapResponse | null>(null);
  const [thermoDay, setThermoDay] = useState<EmotionThermometerDayResponse | null>(null);
  const [recentDiaries, setRecentDiaries] = useState<DiaryRecord[]>([]);
  const [recentCheckins, setRecentCheckins] = useState<CheckinRecord[]>([]);
  const [overviewLoading, setOverviewLoading] = useState(false);
  const [overviewError, setOverviewError] = useState("");
  const [nextStep, setNextStep] = useState<NextLightStepResponse | null>(null);
  const [nextStepLoading, setNextStepLoading] = useState(false);

  const mountedRef = useRef(true);
  const journeyReqSeqRef = useRef(0);
  const overviewReqSeqRef = useRef(0);
  const nextStepReqSeqRef = useRef(0);
  const nextStepAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const channelInfo = useMemo(() => {
    return rememberChannelFromSearch(location.search) || getSavedChannelAttribution();
  }, [location.search]);

  const localDraft = useMemo(() => detectLocalDiaryDraft(userId), [userId]);

  useEffect(() => {
    let cancelled = false;
    getQuickCardsMerged()
      .then((bundle) => {
        if (cancelled) return;
        setQuickBundle(bundle);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const loadJourney = useCallback(() => {
    const seq = ++journeyReqSeqRef.current;
    if (!userId) {
      setJourney(null);
      setJourneyLoading(false);
      setJourneyError("");
      return;
    }
    const today = formatLocalDateKey();
    setJourneyLoading(true);
    setJourneyError("");
    getTodayJourney()
      .then((res) => {
        if (!mountedRef.current || seq !== journeyReqSeqRef.current) return;
        setJourney(res);
        setJourneyLoading(false);
        if (res?.primary_action?.type) {
          const eventId = `journey_action_impression:${res.primary_action.type}:${today}`;
          trackProductEvent(
            "journey_action_impression",
            { action: res.primary_action.type, stage: "journey", status: "shown", source: "today_journey" },
            eventId,
          ).catch(() => {});
        }
      })
      .catch((err: unknown) => {
        if (!mountedRef.current || seq !== journeyReqSeqRef.current) return;
        setJourneyLoading(false);
        setJourneyError(err instanceof Error ? err.message : "暂时没能整理今天的一小步，请稍后重试。");
      });
  }, [userId]);

  const loadOverview = useCallback(() => {
    const seq = ++overviewReqSeqRef.current;
    if (!userId) {
      setBootstrap(null);
      setThermoDay(null);
      setRecentDiaries([]);
      setRecentCheckins([]);
      setOverviewLoading(false);
      setOverviewError("");
      return;
    }
    const today = formatLocalDateKey();
    setOverviewLoading(true);
    setOverviewError("");

    let failedCount = 0;
    Promise.all([
      getHomeBootstrap().catch(() => null),
      getEmotionThermometerDay(today).catch(() => {
        failedCount += 1;
        return null;
      }),
      listDiaries({ limit: 3 }).catch(() => {
        failedCount += 1;
        return { items: [] as DiaryRecord[] };
      }),
      listCheckins({ limit: 3 }).catch(() => {
        failedCount += 1;
        return { items: [] as CheckinRecord[] };
      }),
    ]).then(([bootRes, thermo, diariesRes, checkinsRes]) => {
      if (!mountedRef.current || seq !== overviewReqSeqRef.current) return;
      setBootstrap(bootRes);
      setThermoDay(thermo);
      setRecentDiaries(diariesRes.items || []);
      setRecentCheckins(checkinsRes.items || []);
      setOverviewLoading(false);
      if (failedCount === 3) {
        setOverviewError("最近的记录暂时未能读取，请检查网络后重试。");
      }
    });
  }, [userId]);

  const loadNextLightStep = useCallback(
    (tensionOverride?: number) => {
      const seq = ++nextStepReqSeqRef.current;
      nextStepAbortRef.current?.abort();
      if (!userId || !getToken()) {
        setNextStep(null);
        setNextStepLoading(false);
        return;
      }
      const controller = new AbortController();
      nextStepAbortRef.current = controller;
      setNextStepLoading(true);
      getNextLightStep(
        {
          child_stage: readLocalChildStage(),
          current_tension: tensionOverride,
        },
        { signal: controller.signal },
      )
        .then((res) => {
          if (!mountedRef.current || seq !== nextStepReqSeqRef.current) return;
          setNextStep(res);
          setNextStepLoading(false);
        })
        .catch(() => {
          if (!mountedRef.current || seq !== nextStepReqSeqRef.current) return;
          setNextStepLoading(false);
        });
    },
    [userId],
  );

  useEffect(() => {
    loadJourney();
    loadOverview();
  }, [loadJourney, loadOverview]);

  useEffect(() => {
    if (!userId || !getToken()) {
      setNextStep(null);
      setNextStepLoading(false);
      return undefined;
    }
    if (!sliderTouched) {
      loadNextLightStep(undefined);
      return () => {
        nextStepAbortRef.current?.abort();
      };
    }
    const timer = window.setTimeout(() => {
      loadNextLightStep(intensity);
    }, 240);
    return () => {
      window.clearTimeout(timer);
      nextStepAbortRef.current?.abort();
    };
  }, [userId, sliderTouched, intensity, loadNextLightStep]);

  // Refresh journey & bootstrap count automatically after user reads a message in Inbox Drawer
  useEffect(() => {
    if (!userId) return;
    const onMessagesUpdated = (event: Event) => {
      const nextCount = (event as CustomEvent<{ unreadCount?: number }>).detail?.unreadCount;
      if (typeof nextCount === "number") {
        setBootstrap((prev) => (prev ? { ...prev, unread_messages_count: nextCount } : prev));
      }
      loadJourney();
    };
    window.addEventListener("safehome:messages-updated", onMessagesUpdated);
    return () => window.removeEventListener("safehome:messages-updated", onMessagesUpdated);
  }, [userId, loadJourney]);

  const handlePrimaryJourneyAction = () => {
    if (actionBusy || !journey?.primary_action) return;
    setActionBusy(true);
    try {
      const actionType = journey.primary_action.type || "continue";
      const rawUrl = journey.primary_action.url || "/companion/diary";
      const targetUrl = mapMiniprogramUrlToWeb(rawUrl);
      trackProductEvent(
        "journey_action_clicked",
        { action: actionType, stage: "journey", status: "clicked", source: "today_journey" },
        `journey_action_clicked:${actionType}:${formatLocalDateKey()}`,
      ).catch(() => {});

      // Directly open Inbox Drawer when primary action points to a message detail
      if (actionType === "read_message" || actionType === "read_feedback" || targetUrl.includes("?message=")) {
        const queryIdx = targetUrl.indexOf("?");
        const sp = new URLSearchParams(queryIdx >= 0 ? targetUrl.slice(queryIdx) : "");
        const messageId = sp.get("message") || journey.primary_action.source_id || undefined;
        triggerInboxDrawer({ messageId });
        return;
      }

      navigate(targetUrl);
    } finally {
      if (mountedRef.current) setActionBusy(false);
    }
  };

  async function handleQuickSaveThermometer() {
    if (!userId) {
      navigate(sliderTouched ? `/companion/thermometer?intensity=${intensity}` : "/companion/thermometer");
      return;
    }
    if (thermoSaving) return;
    setThermoSaving(true);
    setThermoSaveError("");
    setThermoSaveNotice("");
    try {
      const saved = await createEmotionThermometer({ intensity_level: intensity });
      if (!mountedRef.current) return;
      const seq = saved.receipt?.sequence_today;
      setThermoSaveNotice(
        seq ? `已记下 ${intensity} 分，今日第 ${seq} 次记录。` : `已记下此刻的 ${intensity} 分。`,
      );
      setSliderTouched(false);
      if (intensity < 8 && !isHighRiskTriggered(saved)) {
        setThermoSaveSeq((prev) => prev + 1);
      }
      loadOverview();
      loadNextLightStep(intensity);
    } catch (err: unknown) {
      if (!mountedRef.current) return;
      setThermoSaveError(err instanceof Error ? err.message : "这次温度记录暂时没保存成功，请稍后再试。");
    } finally {
      if (mountedRef.current) setThermoSaving(false);
    }
  }

  const protectedJourneyTypes = new Set([
    "read_feedback",
    "read_message",
    "training_paused",
    "training_stage_completed",
    "today_completed",
  ]);
  const serverActionType = journey?.primary_action?.type || "";
  const showDraftFirst = Boolean(user && localDraft && !protectedJourneyTypes.has(serverActionType));

  const latestThermo = thermoDay?.items?.length
    ? thermoDay.items[thermoDay.items.length - 1]
    : bootstrap?.today_thermometer?.latest || null;

  const bootstrapSafety = bootstrap?.safety_state;
  const bootstrapHighRisk = Boolean(
    bootstrapSafety &&
      (bootstrapSafety.show_support_first === true ||
        bootstrapSafety.risk_tier === "high" ||
        bootstrapSafety.risk_level === "high" ||
        bootstrapSafety.safety_route === "crisis_intercept" ||
        bootstrapSafety.allow_recommended_training_cards === false ||
        bootstrapSafety.safety_state?.current_tier === "high"),
  );

  const hasHighRiskSignal = Boolean(
    bootstrapHighRisk ||
      isHighRiskTriggered(latestThermo) ||
      isHighRiskTriggered(recentDiaries[0]) ||
      journey?.state === "high_risk",
  );
  const isHighTension = intensity >= 8 || hasHighRiskSignal;
  const latestThermoHighTension =
    latestThermo?.intensity_level != null && Number(latestThermo.intensity_level) >= 8;
  const isNextStepQuiet = Boolean(
    nextStep?.quiet_safety_mode || isHighTension || latestThermoHighTension,
  );
  const quietHotlines =
    nextStep?.hotlines && nextStep.hotlines.length > 0
      ? nextStep.hotlines
      : NEXT_STEP_FALLBACK_HOTLINES;
  const showInkScrollEntry = !isNextStepQuiet;
  const thermoBand = resolveTemperatureBand(intensity);
  const thermoPct = `${(intensity / 10) * 100}%`;

  const patternProgress = bootstrap?.pattern_progress;
  const showPatternProgress = Boolean(
    user &&
      !hasHighRiskSignal &&
      patternProgress &&
      patternProgress.record_count > 0 &&
      patternProgress.record_count < patternProgress.deepened_threshold,
  );
  const nextPatternGoal =
    patternProgress && patternProgress.record_count < patternProgress.initial_threshold
      ? patternProgress.initial_threshold
      : patternProgress?.deepened_threshold || 7;

  const quickCardsFlat = useMemo(() => {
    if (!quickBundle) return [];
    return [...quickBundle.groups.heat, ...quickBundle.groups.after].slice(0, 4);
  }, [quickBundle]);

  const unreadOverride =
    typeof bootstrap?.unread_messages_count === "number" ? bootstrap.unread_messages_count : null;

  return (
    <CompanionShell
      title={`${greeting}，${user?.nickname || user?.username || "先照顾好此刻的自己"}`}
      subtitle={`${dateText}，挑一件最顺手的小步开始`}
      disableEffects={hasHighRiskSignal || isNextStepQuiet}
      unreadCountOverride={unreadOverride}
    >
      {channelInfo ? (
        <div className="cp-banner cp-banner-info" role="status">
          <span>{CHANNEL_WELCOME_LABELS[channelInfo.ch]}</span>
        </div>
      ) : null}

      {/* High-risk / High-tension gentle grounding notice (strict zero-decoration safety lock) */}
      {hasHighRiskSignal ? (
        <section className="cp-banner-safety" role="alert">
          <h3>此刻先放慢脚步，把现实里的安全放在第一位</h3>
          <p>
            {bootstrapSafety?.safe_response ||
              latestThermo?.safe_response ||
              recentDiaries[0]?.safe_response ||
              "你近期的记录包含需要优先关注安全的线索。现在不必勉强做常规练习，可以先稳住呼吸，或随时联系官方求助热线。"}
          </p>
          <div className="cp-row">
            <AppLink to="/emergency" className="cp-btn cp-btn-danger">
              打开紧急求助（12356 / 120 / 110 / 12338）
            </AppLink>
            <button
              type="button"
              className="cp-btn cp-btn-outline"
              onClick={() => triggerQuickCardModal({ group: "heat" })}
            >
              先做 3 秒呼吸着陆
            </button>
          </div>
        </section>
      ) : null}

      {/* Primary Action Card: Today's One Small Step */}
      <motion.section
        className={`cp-card cp-home-hero${hasHighRiskSignal ? " is-plain" : " cp-home-hero--atmospheric lp-spotlight-card lp-border-beam"}`}
        aria-labelledby="home-journey-heading"
        initial={{ opacity: 0.92, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.42, ease: [0.22, 1, 0.36, 1] }}
        onPointerMove={hasHighRiskSignal ? undefined : (event) => updateOpticalSurface(event, 0, true)}
        onPointerLeave={hasHighRiskSignal ? undefined : resetOpticalSurface}
      >
        {!hasHighRiskSignal ? (
          <>
            <span className="cp-home-hero-ambient" aria-hidden="true" />
            <span className="lp-border-beam-ring" aria-hidden="true" />
          </>
        ) : null}

        <div className="cp-home-hero-main">
          <div className="cp-home-hero-heading-block">
            <h2 id="home-journey-heading" className="cp-home-hero-title">
              {showDraftFirst && localDraft
                ? "继续刚才停下的情绪记录"
                : journey?.primary_action?.title || "给耳边的苛责声音，松一点绑"}
            </h2>
            {!hasHighRiskSignal ? <InkBrushUnderline tone="celadon" className="cp-home-hero-brush" /> : null}
            <p className="cp-card-subtitle cp-home-hero-desc">
              {showDraftFirst && localDraft
                ? `上次写到「${localDraft.scenePreview}」，接着补一两句即可。`
                : journey?.primary_action?.description ||
                  "用 5 秒快速分诊按眼下画面挑一张今晚就能落地的微卡，或先记一件小事。"}
            </p>
          </div>

          {journeyLoading ? (
            <p className="cp-help" aria-live="polite">
              正在整理今天适合你的一小步…
            </p>
          ) : journeyError ? (
            <div className="cp-banner cp-banner-warn" role="alert">
              <p className="cp-copy-flush">{journeyError}</p>
              <div className="cp-row">
                <button type="button" className="cp-btn cp-btn-secondary cp-btn-sm" onClick={loadJourney}>
                  重新加载
                </button>
                <AppLink to="/h5/triage" className="cp-btn cp-btn-primary cp-btn-sm">
                  5 秒快速分诊
                </AppLink>
              </div>
            </div>
          ) : showDraftFirst && localDraft ? (
            <div className="cp-home-hero-actions">
              <AppLink
                to="/companion/diary"
                className="cp-btn cp-btn-primary lp-ripple-host"
                onClick={(event) => spawnWatercolorRipple(event, "warm")}
              >
                继续记录
              </AppLink>
              <div className="cp-home-hero-sub-actions">
                <AppLink
                  to="/h5/triage"
                  className="cp-btn cp-btn-secondary lp-ripple-host"
                  onClick={(event) => spawnWatercolorRipple(event, "celadon")}
                >
                  5 秒快速分诊
                </AppLink>
                <AppLink to="/companion/library" className="cp-btn cp-btn-ghost">
                  翻看内容库
                </AppLink>
              </div>
            </div>
          ) : journey?.primary_action ? (
            <div className="cp-home-hero-actions">
              <button
                type="button"
                className="cp-btn cp-btn-primary lp-ripple-host"
                disabled={actionBusy}
                onClick={(event) => {
                  spawnWatercolorRipple(event, "warm");
                  handlePrimaryJourneyAction();
                }}
              >
                {actionBusy ? "正在前往…" : journey.primary_action.button_label || "开始这一步"}
              </button>
              <div className="cp-home-hero-sub-actions">
                <AppLink
                  to="/h5/triage"
                  className="cp-btn cp-btn-secondary lp-ripple-host"
                  onClick={(event) => spawnWatercolorRipple(event, "celadon")}
                >
                  5 秒快速分诊
                </AppLink>
                <AppLink to="/companion/diary" className="cp-btn cp-btn-ghost">
                  记一件小事
                </AppLink>
              </div>
            </div>
          ) : (
            <div className="cp-home-hero-actions">
              <AppLink
                to="/h5/triage"
                className="cp-btn cp-btn-primary lp-ripple-host"
                onClick={(event) => spawnWatercolorRipple(event, "warm")}
              >
                5 秒快速分诊
              </AppLink>
              <div className="cp-home-hero-sub-actions">
                <AppLink
                  to="/companion/diary"
                  className="cp-btn cp-btn-secondary lp-ripple-host"
                  onClick={(event) => spawnWatercolorRipple(event, "celadon")}
                >
                  记一件小事
                </AppLink>
                <AppLink to="/companion/library" className="cp-btn cp-btn-ghost">
                  翻看内容库
                </AppLink>
              </div>
            </div>
          )}

          {showPatternProgress && patternProgress ? (
            <p className="cp-home-progress-whisper">
              <span>
                已积累 <SpringNumberTicker value={patternProgress.record_count} className="cp-home-progress-num" /> / {nextPatternGoal} 条记录，
                {patternProgress.record_count < patternProgress.initial_threshold
                  ? "满 3 条即可整理初版个人压力模式图谱"
                  : "满 7 条即可生成深化版压力模式图谱"}
              </span>
              <AppLink to="/companion/growth" className="cp-home-progress-link">
                查看复盘
              </AppLink>
            </p>
          ) : null}
        </div>

        {!hasHighRiskSignal ? (
          <figure className="cp-home-hero-art" aria-hidden="true">
            <span className="cp-home-hero-art-aura" />
            <HomeTeaSteam />
            <img src="/media/home/hero-tea.jpg" alt="" loading="eager" />
          </figure>
        ) : null}
      </motion.section>

      {/* Split Row: Inline 10s Emotion Thermometer + Workshop & Courses Index */}
      <div className="cp-grid-2 cp-home-split">
        <section
          className={`cp-card cp-stack cp-home-thermo-card lp-spotlight-card is-band-${thermoBand}`}
          aria-labelledby="home-thermo-heading"
          data-no-brush-trail="true"
          onPointerMove={(event) => updateOpticalSurface(event, 0, true)}
          onPointerLeave={resetOpticalSurface}
        >
          <GentleReleaseParticles
            triggerSeq={thermoSaveSeq}
            tone={thermoBand === "calm" ? "celadon" : "warm"}
          />

          <div className="cp-row-between">
            <div>
              <h2 id="home-thermo-heading" className="cp-card-title">
                此刻的情绪温度
              </h2>
              <p className="cp-help cp-meta-tight">
                {user
                  ? latestThermo && latestThermo.intensity_level != null
                    ? `今日已记 ${thermoDay?.summary?.count ?? bootstrap?.today_thermometer?.summary?.count ?? 1} 次，最近一次 ${latestThermo.intensity_level} / 10${latestThermo.intensity_level === 0 ? "（平静）" : ""}`
                    : "滑动或点选刻度，10 秒留住此刻紧绷程度"
                  : "滑动或点选刻度感受此刻状态，登录后可保存变化"}
              </p>
            </div>
            <strong className={`cp-thermo-readout cp-home-thermo-readout is-band-${thermoBand}`}>
              <SpringNumberTicker value={intensity} />
              <span className="cp-home-thermo-max"> / 10</span>
            </strong>
          </div>

          <div className="cp-field">
            <input
              type="range"
              min={0}
              max={10}
              step={1}
              value={intensity}
              className={`cp-range cp-home-thermo-range is-band-${thermoBand}`}
              style={{ "--thermo-pct": thermoPct } as React.CSSProperties}
              aria-label="选择 0 到 10 的情绪温度"
              onChange={(event) => {
                setIntensity(Number(event.target.value));
                setSliderTouched(true);
                setThermoSaveNotice("");
                setThermoSaveError("");
              }}
            />

            <div className="cp-home-thermo-ticks" role="group" aria-label="快捷情绪温度刻度">
              {THERMO_QUICK_TICKS.map((tick) => {
                const active = intensity === tick.value;
                return (
                  <button
                    key={tick.value}
                    type="button"
                    aria-pressed={active}
                    className={`cp-home-thermo-tick lp-ripple-host${active ? " is-active" : ""}${tick.value >= 8 ? " is-high-tick" : ""}`}
                    onClick={(event) => {
                      spawnWatercolorRipple(event, tick.value >= 5 ? "warm" : "celadon");
                      setIntensity(tick.value);
                      setSliderTouched(true);
                      setThermoSaveNotice("");
                      setThermoSaveError("");
                    }}
                  >
                    <span className="cp-home-thermo-tick-num">{tick.value}</span>
                    <span className="cp-home-thermo-tick-label">{tick.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <p className={`cp-help cp-thermo-note${isHighTension ? " is-high" : ""}`}>
            {describeTemperature(intensity)}
          </p>

          {intensity >= 8 ? (
            <div className="cp-banner cp-banner-warn" role="status">
              <p className="cp-copy-soft">
                此刻情绪紧绷偏高，先给身体 60 秒缓一缓；如出现失控或安全担忧，可免登录直达官方热线。
              </p>
              <div className="cp-row">
                <button
                  type="button"
                  className="cp-btn cp-btn-warm cp-btn-sm lp-ripple-host"
                  onClick={(event) => {
                    spawnWatercolorRipple(event, "warm");
                    triggerQuickCardModal({ group: "heat" });
                  }}
                >
                  先用 3 秒急救降温
                </button>
                <AppLink to="/emergency" className="cp-btn cp-btn-ghost is-risk cp-btn-sm">
                  紧急求助
                </AppLink>
              </div>
            </div>
          ) : null}

          {thermoSaveNotice ? (
            <p className="cp-home-thermo-receipt" role="status" aria-live="polite">
              {thermoSaveNotice}
            </p>
          ) : null}

          {thermoSaveError ? (
            <p className="cp-home-thermo-error" role="alert">
              {thermoSaveError}
            </p>
          ) : null}

          <div className="cp-home-thermo-actions">
            <button
              type="button"
              className={`cp-btn ${user ? "cp-btn-tonal" : "cp-btn-secondary"} cp-btn-sm lp-ripple-host`}
              disabled={thermoSaving}
              onClick={(event) => {
                spawnWatercolorRipple(event, thermoBand === "calm" ? "celadon" : "warm");
                void handleQuickSaveThermometer();
              }}
            >
              {thermoSaving
                ? "正在保存…"
                : user
                  ? `记下此刻 ${intensity} 分`
                  : sliderTouched
                    ? `带着 ${intensity} 分打开温度计`
                    : "打开温度计"}
            </button>
            <AppLink
              to={sliderTouched ? `/companion/thermometer?intensity=${intensity}` : "/companion/thermometer"}
              className="cp-home-workshop-link"
            >
              <span>看趋势与详细记录</span>
              <RightArrowIcon />
            </AppLink>
          </div>
        </section>

        <section
          className="cp-card cp-stack cp-home-workshop-card lp-spotlight-card"
          aria-labelledby="home-topic-heading"
          onPointerMove={(event) => updateOpticalSurface(event, 0, true)}
          onPointerLeave={resetOpticalSurface}
        >
          <div className="cp-row-between cp-home-workshop-head">
            <div>
              <h2 id="home-topic-heading" className="cp-card-title">
                松动完美工坊
              </h2>
              <p className="cp-help cp-meta-offset">
                把“我是不是好家长”从每一件小事上轻轻摘下来。
              </p>
            </div>
            <AppLink to="/companion/topic" className="cp-home-workshop-link">
              <span>进入工坊</span>
              <RightArrowIcon />
            </AppLink>
          </div>

          <div className="cp-hairline-list">
            <AppLink
              to="/companion/topic?workshop=pie"
              className="cp-hairline-row cp-home-workshop-row lp-ripple-host"
              onClick={(event) => spawnWatercolorRipple(event, "celadon")}
            >
              <span className="cp-home-workshop-row-title">自我价值饼图</span>
              <span className="cp-home-workshop-row-meta">
                <span>拖动切分</span>
                <RightArrowIcon />
              </span>
            </AppLink>
            <AppLink
              to="/companion/topic?workshop=referee"
              className="cp-hairline-row cp-home-workshop-row lp-ripple-host"
              onClick={(event) => spawnWatercolorRipple(event, "warm")}
            >
              <span className="cp-home-workshop-row-title">内在裁判调音台</span>
              <span className="cp-home-workshop-row-meta">
                <span>调小音量</span>
                <RightArrowIcon />
              </span>
            </AppLink>
            <AppLink
              to="/companion/topic?workshop=experiment"
              className="cp-hairline-row cp-home-workshop-row lp-ripple-host"
              onClick={(event) => spawnWatercolorRipple(event, "celadon")}
            >
              <span className="cp-home-workshop-row-title">微瑕实验对照尺</span>
              <span className="cp-home-workshop-row-meta">
                <span>担心与实际</span>
                <RightArrowIcon />
              </span>
            </AppLink>
            <AppLink
              to="/companion/topic?workshop=up"
              className="cp-hairline-row cp-home-workshop-row lp-ripple-host"
              onClick={(event) => spawnWatercolorRipple(event, "warm")}
            >
              <span className="cp-home-workshop-row-title">先降温，再对自己说</span>
              <span className="cp-home-workshop-row-meta">
                <span>呼吸与翻转</span>
                <RightArrowIcon />
              </span>
            </AppLink>
            <AppLink
              to="/companion/topic?workshop=phrases"
              className="cp-hairline-row cp-home-workshop-row lp-ripple-host"
              onClick={(event) => spawnWatercolorRipple(event, "celadon")}
            >
              <span className="cp-home-workshop-row-title">气话换法翻卡</span>
              <span className="cp-home-workshop-row-meta cp-tabular-nums">
                <span>80 组换法</span>
                <RightArrowIcon />
              </span>
            </AppLink>
          </div>

          <AppLink
            to="/companion/courses"
            className="cp-home-courses-bridge lp-ripple-host"
            onClick={(event) => spawnWatercolorRipple(event, "warm")}
          >
            <span className="cp-home-courses-bridge-main">
              <span className="cp-home-courses-badge">24 支科普动画</span>
              <span className="cp-home-courses-title">9 门音视频短课</span>
            </span>
            <RightArrowIcon />
          </AppLink>
        </section>
      </div>

      {/* Evidence-Based Next-Light-Step Rice-Paper Slip (strict pure-white safety lock when quiet/high tension) */}
      {isNextStepQuiet ? (
        <section
          className="s17-next-step-quiet"
          role="alert"
          aria-labelledby="home-next-step-quiet-heading"
          data-quiet-safety="true"
        >
          <span className="s17-next-step-quiet-kicker">安全优先</span>
          <h2 id="home-next-step-quiet-heading" className="s17-next-step-quiet-title">
            先不用做练习，先把眼下的安全与呼吸放在第一位
          </h2>
          <p className="s17-next-step-quiet-copy">
            {nextStep?.message || "先不用做练习。可以去一个安全的地方，找信任的人陪一会儿。"}
          </p>
          <p className="s17-next-step-quiet-grounding">
            {nextStep?.primary_step?.rationale_cn ||
              "双脚踩稳，慢慢呼气。如果此刻有人身危险，请立即拨打 110 或 120。"}
          </p>
          <div className="s17-next-step-hotlines" aria-label="官方求助热线">
            {quietHotlines.map((line) => (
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
          <div className="cp-row cp-row-tight">
            <AppLink to="/emergency" className="cp-btn cp-btn-danger cp-btn-sm">
              打开紧急求助
            </AppLink>
          </div>
        </section>
      ) : user ? (
        nextStep?.primary_step ? (
          <section
            className="s17-next-step-slip"
            aria-labelledby="home-next-step-heading"
          >
            <div className="s17-next-step-head">
              <div className="s17-next-step-tags">
                <span className="s17-next-step-kicker">此刻顺手的一小步</span>
                <span className="s17-next-step-kind-pill">
                  {formatNextStepKindLabel(nextStep.primary_step)}
                </span>
                {formatNextStepCoolingBadge(nextStep.primary_step) ? (
                  <span className="s17-next-step-cool-pill cp-tabular-nums">
                    {formatNextStepCoolingBadge(nextStep.primary_step)}
                  </span>
                ) : null}
              </div>
              <AppLink
                to={resolveNextStepRoute(nextStep.primary_step)}
                className="cp-btn cp-btn-secondary cp-btn-sm lp-ripple-host"
                onClick={(event) => spawnWatercolorRipple(event, "celadon")}
              >
                去试试这一步
              </AppLink>
            </div>
            <div className="s17-next-step-body">
              <h2 id="home-next-step-heading" className="s17-next-step-title">
                {nextStep.primary_step.title}
              </h2>
              <p className="s17-next-step-rationale">{nextStep.primary_step.rationale_cn}</p>
            </div>
            {nextStep.secondary_steps && nextStep.secondary_steps.length > 0 ? (
              <div className="s17-next-step-secondary" aria-label="另外两件顺手备选">
                <span className="s17-next-step-secondary-label">也可以换着试</span>
                <div className="s17-next-step-secondary-list">
                  {nextStep.secondary_steps.slice(0, 2).map((step, idx) => (
                    <AppLink
                      key={`${step.kind}-${step.card_id || step.workshop_key || idx}`}
                      to={resolveNextStepRoute(step)}
                      className="s17-next-step-secondary-link"
                    >
                      <span className="s17-next-step-secondary-tag">
                        {formatNextStepKindLabel(step)}
                      </span>
                      <span className="s17-next-step-secondary-title">{step.title}</span>
                      <RightArrowIcon />
                    </AppLink>
                  ))}
                </div>
              </div>
            ) : null}
          </section>
        ) : nextStepLoading ? (
          <section className="s17-next-step-slip s17-next-step-slip--loading" aria-live="polite">
            <span className="s17-next-step-kicker">此刻顺手的一小步</span>
            <p className="cp-help cp-copy-flush">正在结合你近期实测记录整理眼下最轻的一步…</p>
          </section>
        ) : null
      ) : (
        <section className="s17-next-step-slip s17-next-step-slip--guest" aria-labelledby="home-next-step-guest-heading">
          <div className="s17-next-step-head">
            <div className="s17-next-step-body">
              <span className="s17-next-step-kicker">此刻顺手的一小步</span>
              <h2 id="home-next-step-guest-heading" className="s17-next-step-title">
                开口前留三秒，或挑一间松动工坊轻起步
              </h2>
              <p className="s17-next-step-rationale">
                登录后，这里会按你实测降温有效的练卡、工坊进阶位置与高频时段，整理最省力的一步建议。
              </p>
            </div>
            <div className="cp-row cp-row-tight">
              <AppLink to="/login" className="cp-btn cp-btn-secondary cp-btn-sm">
                登录同步建议
              </AppLink>
              <AppLink to="/companion/topic" className="cp-btn cp-btn-ghost cp-btn-sm">
                逛逛工坊
              </AppLink>
            </div>
          </div>
        </section>
      )}

      {/* Restrained Rice-Paper Entry Strip to Handscroll (hidden on high-tension >= 8 or high-risk) */}
      {showInkScrollEntry ? (
        <AppLink
          to="/companion/growth?tab=scroll"
          className="s17-scroll-home-strip lp-ripple-host"
          onClick={(event) => spawnWatercolorRipple(event, "celadon")}
        >
          <span className="s17-scroll-home-strip-badge">宣纸手账长卷</span>
          <span className="s17-scroll-home-strip-copy">
            展卷回看近 7 天松动墨印与实测管用练习
          </span>
          <span className="s17-scroll-home-strip-cta">
            <span>展卷回看</span>
            <RightArrowIcon />
          </span>
        </AppLink>
      ) : null}

      {/* Optical Quick Pause Grid */}
      <section className="cp-section-divider cp-stack-sm" aria-labelledby="home-quick-heading">
        <div className="cp-row-between">
          <h2 id="home-quick-heading" className="cp-card-title">
            情绪上来时，随时点开 3 秒急救
          </h2>
          <button
            type="button"
            className="cp-btn cp-btn-outline cp-btn-sm lp-ripple-host"
            onClick={(event) => {
              spawnWatercolorRipple(event, "celadon");
              triggerQuickCardModal({ group: "heat" });
            }}
          >
            打开全部急救卡
          </button>
        </div>

        {quickCardsFlat.length > 0 ? (
          <div className="cp-grid-2">
            {quickCardsFlat.map((card) => {
              const isHeat = card.group === "heat";
              return (
                <div key={card.id} className="lp-tilt-perspective">
                  <button
                    type="button"
                    className={`cp-quick-card-btn cp-quick-card-btn--optical lp-spotlight-card lp-tilt-card lp-ripple-host${isHeat ? " is-heat" : " is-after"}`}
                    onPointerMove={(event) => updateOpticalSurface(event, 2.4)}
                    onPointerLeave={resetOpticalSurface}
                    onClick={(event) => {
                      spawnWatercolorRipple(event, isHeat ? "celadon" : "warm");
                      triggerQuickCardModal({ group: card.group, cardId: card.id });
                    }}
                  >
                    <div className="cp-row-between">
                      <span className="cp-quick-card-title-group">
                        <span className={`cp-quick-card-tag${isHeat ? " is-heat" : " is-after"}`}>
                          {isHeat ? "稳住身体" : "温和修复"}
                        </span>
                        <strong>{card.title}</strong>
                      </span>
                      <span className="cp-quick-card-duration">约 {card.duration_minutes} 分钟</span>
                    </div>
                    <span className="cp-quick-card-desc">{getQuickCardSubtitle(card)}</span>
                  </button>
                </div>
              );
            })}
          </div>
        ) : null}
      </section>

      {user ? (
        <div className="cp-stack-sm cp-section-divider">
          {overviewError ? (
            <div className="cp-banner cp-banner-warn" role="alert">
              <p className="cp-copy-flush">{overviewError}</p>
              <div>
                <button type="button" className="cp-btn cp-btn-secondary cp-btn-sm" onClick={loadOverview}>
                  重新加载最近记录
                </button>
              </div>
            </div>
          ) : null}

          <div className="cp-grid-2">
            <section className="cp-stack-sm" aria-labelledby="home-recent-diaries">
              <div className="cp-row-between">
                <h2 id="home-recent-diaries" className="cp-card-title">
                  最近的情绪记录
                </h2>
                <AppLink to="/companion/diary" className="cp-text-link">
                  去记录
                </AppLink>
              </div>
              {overviewLoading ? (
                <p className="cp-help">加载中…</p>
              ) : recentDiaries.length === 0 ? (
                <p className="cp-help">还没有情绪记录，遇到亲子波折后写下两三句即可开始。</p>
              ) : (
                <div className="cp-timeline">
                  {recentDiaries.map((item) => (
                    <AppLink
                      key={item.id}
                      to="/companion/diary"
                      className="cp-timeline-item cp-timeline-item--interactive"
                    >
                      <div className="cp-timeline-main">
                        <strong>{item.scene || "亲子互动"}</strong>
                        <p className="cp-help cp-meta-tight">
                          {displayStoredEmotion(item.parent_emotion)}
                          {item.parent_emotion_intensity != null
                            ? `，紧绷 ${item.parent_emotion_intensity}/10${item.parent_emotion_intensity === 0 ? "（平静）" : ""}`
                            : ""}
                        </p>
                        <p className="cp-copy-soft cp-meta-offset">
                          {item.event_description.slice(0, 60)}
                          {item.event_description.length > 60 ? "…" : ""}
                        </p>
                      </div>
                      <span className="cp-help cp-meta-nowrap cp-tabular-nums">
                        {formatShortTime(item.created_at).slice(5, 16)}
                      </span>
                    </AppLink>
                  ))}
                </div>
              )}
            </section>

            <section className="cp-stack-sm" aria-labelledby="home-recent-checkins">
              <div className="cp-row-between">
                <h2 id="home-recent-checkins" className="cp-card-title">
                  最近的练习记录
                </h2>
                <AppLink to="/companion/training" className="cp-text-link">
                  去练习
                </AppLink>
              </div>
              {overviewLoading ? (
                <p className="cp-help">加载中…</p>
              ) : recentCheckins.length === 0 ? (
                <p className="cp-help">还没有练习记录，可以从上面的「松动完美」工坊开始。</p>
              ) : (
                <div className="cp-timeline">
                  {recentCheckins.map((item) => (
                    <AppLink
                      key={item.id}
                      to={item.card_id ? `/companion/training?card=${encodeURIComponent(item.card_id)}` : "/companion/training"}
                      className="cp-timeline-item cp-timeline-item--interactive"
                    >
                      <div className="cp-timeline-main">
                        <strong>
                          {item.card_title?.trim() &&
                          item.card_title.trim() !== item.card_id &&
                          !/^[A-Za-z0-9_-]+$/.test(item.card_title.trim())
                            ? item.card_title.trim()
                            : "日常亲子微练习"}
                        </strong>
                        <p className="cp-help cp-meta-tight">
                          {item.emotion_before != null || item.emotion_after != null
                            ? `练习前 ${item.emotion_before ?? "-"} → 练习后 ${item.emotion_after ?? "-"}${item.emotion_after === 0 ? "（平静）" : ""}`
                            : "已完成一次练习"}
                        </p>
                        {item.reflection ? (
                          <p className="cp-copy-soft cp-meta-offset">
                            {item.reflection.slice(0, 56)}
                            {item.reflection.length > 56 ? "…" : ""}
                          </p>
                        ) : null}
                      </div>
                      <span className="cp-help cp-meta-nowrap cp-tabular-nums">
                        {formatShortTime(item.created_at).slice(5, 16)}
                      </span>
                    </AppLink>
                  ))}
                </div>
              )}
            </section>
          </div>
        </div>
      ) : null}

      <p className="cp-boundary-note">
        心安处仅用于自我观察、情绪调节与日常沟通练习，不构成临床心理诊断、医疗建议或危机干预；遇到危险请直接打开「紧急求助」联系 12356 / 120 / 110 / 12338。
      </p>
    </CompanionShell>
  );
}
