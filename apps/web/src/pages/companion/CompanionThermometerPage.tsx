// Author: Antigravity | Date: 2026-12-10 | Tool created by Antigravity
// 心安处情绪温度计（/companion/thermometer · Stage 13 W13-08）：
// 0–10 统一色阶点选快记（含 0 分平静与逐级体感语义）+ 弹性数字翻牌 + 可选折叠三维度 +
// 右侧平滑贝塞尔青瓷丝带曲线（今日 / 近 7 天 / 近 30 天，layoutId 滑块 + 列表双向联动 + 本人误点二步撤回）+
// 记后日记/微练习闭环 + 一键添加当前分专属锚点 + 高压/高危零装饰静默安全锁。
import React, { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { AnimatePresence, motion } from "motion/react";
import { AppLink, useLocationState } from "../../router";
import {
  getAuthSessionRevision,
  getUser,
  subscribeAuthSession,
} from "../../services/authState";
import {
  createEmotionThermometer,
  deleteEmotionThermometer,
  formatLocalDateKey,
  getEmotionThermometerTrend,
  getThermometerAnchors,
  isHighRiskTriggered,
  listTrainingCards,
  saveMyThermometerAnchors,
  type EmotionThermometerDailySeriesItem,
  type EmotionThermometerRecord,
  type EmotionThermometerTrendRange,
  type EmotionThermometerTrendResponse,
  type PersonalThermometerAnchor,
  type ThermometerAnchorBand,
  type TrainingCardItem,
} from "../../services/domains/parentCompanionApi";
import { CompanionShell, triggerQuickCardModal } from "../../components/CompanionShell";
import {
  GentleReleaseParticles,
  InkBrushUnderline,
  resetOpticalSurface,
  spawnWatercolorRipple,
  updateOpticalSurface,
} from "../../components/CompanionMotionFx";
import { SpringNumberTicker } from "../../components/SpringNumberTicker";
import {
  InkParticleCanvas,
  InkStampSeal,
  useQuietSafetyMotion,
  type InkParticleCanvasHandle,
} from "../../components/topic/InkWashFx";
import { playCeladonChime } from "../../utils/gentleAudioCue";

const QUICK_EMOTION_LABELS = ["着急", "烦躁", "生气", "委屈", "疲惫", "担心", "平静", "欣慰"] as const;
const QUICK_SCENE_LABELS = ["写作业", "睡前", "顶嘴冲突", "手机平板", "起床出门", "伴侣分歧"] as const;
const SCENE_CODE_RE = /(?:CL|K)-\d+/i;

const SCORE_LEVELS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10] as const;

const SCORE_FEEL_LABELS: readonly string[] = [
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

const TREND_RANGES: readonly { key: EmotionThermometerTrendRange; label: string }[] = [
  { key: "today", label: "今日" },
  { key: "7d", label: "近 7 天" },
  { key: "30d", label: "近 30 天" },
];

function clampIntensityLevel(val: number): number {
  const num = Number(val);
  if (!Number.isFinite(num)) return 5;
  return Math.max(0, Math.min(10, Math.round(num)));
}

function clampSubDimension(val: number): number {
  const num = Number(val);
  if (!Number.isFinite(num)) return 5;
  return Math.max(1, Math.min(10, Math.round(num)));
}

function parseIsoDate(iso?: string): Date | null {
  const raw = String(iso || "").trim();
  if (!raw) return null;
  const parsed = new Date(raw);
  return Number.isFinite(parsed.getTime()) ? parsed : null;
}

function formatClock(iso?: string): string {
  const parsed = parseIsoDate(iso);
  if (parsed) {
    const hh = String(parsed.getHours()).padStart(2, "0");
    const mm = String(parsed.getMinutes()).padStart(2, "0");
    return `${hh}:${mm}`;
  }
  const match = String(iso || "").match(/T(\d{2}:\d{2})/);
  return match ? match[1] : String(iso || "").slice(11, 16);
}

function formatLocalDayIso(iso?: string): string {
  const parsed = parseIsoDate(iso);
  if (parsed) {
    const y = parsed.getFullYear();
    const m = String(parsed.getMonth() + 1).padStart(2, "0");
    const d = String(parsed.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  }
  return String(iso || "").slice(0, 10);
}

function formatMonthDay(isoDate: string): string {
  if (!isoDate || isoDate.length < 10) return isoDate;
  return isoDate.slice(5, 10);
}

function intensityZoneClass(level: number): string {
  if (level <= 3) return "cp-temp-tile--calm";
  if (level <= 5) return "cp-temp-tile--mild";
  if (level <= 7) return "cp-temp-tile--tense";
  return "cp-temp-tile--high";
}

interface TodayChartPoint {
  kind: "entry";
  key: string;
  record: EmotionThermometerRecord;
  x: number;
  y: number;
  xLabel: string;
}

interface MultiDayChartPoint {
  kind: "day";
  key: string;
  day: EmotionThermometerDailySeriesItem;
  x: number;
  yAvg: number;
  yMin: number;
  yMax: number;
  xLabel: string;
}

const CHART_WIDTH = 560;
const CHART_HEIGHT = 224;
const PAD_LEFT = 36;
const PAD_RIGHT = 20;
const PAD_TOP = 18;
const PAD_BOTTOM = 34;
const USABLE_W = CHART_WIDTH - PAD_LEFT - PAD_RIGHT;
const USABLE_H = CHART_HEIGHT - PAD_TOP - PAD_BOTTOM;

function mapScoreToY(score: number): number {
  const num = Number(score);
  const clamped = Number.isFinite(num) ? Math.max(0, Math.min(10, num)) : 0;
  return Math.round((PAD_TOP + ((10 - clamped) / 10) * USABLE_H) * 10) / 10;
}

function buildSmoothBezierPath(coords: ReadonlyArray<{ x: number; y: number }>): string {
  if (coords.length === 0) return "";
  if (coords.length === 1) return `M ${coords[0].x} ${coords[0].y}`;
  if (coords.length === 2) {
    return `M ${coords[0].x} ${coords[0].y} L ${coords[1].x} ${coords[1].y}`;
  }
  const minY = PAD_TOP;
  const maxY = PAD_TOP + USABLE_H;
  const clampY = (y: number) => Math.round(Math.max(minY, Math.min(maxY, y)) * 10) / 10;
  const round1 = (n: number) => Math.round(n * 10) / 10;
  const parts: string[] = [`M ${coords[0].x} ${coords[0].y}`];
  for (let i = 0; i < coords.length - 1; i += 1) {
    const a = coords[Math.max(0, i - 1)];
    const b = coords[i];
    const c = coords[i + 1];
    const d = coords[Math.min(coords.length - 1, i + 2)];
    const c1x = round1(b.x + (c.x - a.x) / 6);
    const c1y = clampY(b.y + (c.y - a.y) / 6);
    const c2x = round1(c.x - (d.x - b.x) / 6);
    const c2y = clampY(c.y - (d.y - b.y) / 6);
    parts.push(`C ${c1x} ${c1y}, ${c2x} ${c2y}, ${c.x} ${c.y}`);
  }
  return parts.join(" ");
}

function buildSmoothAreaPath(coords: ReadonlyArray<{ x: number; y: number }>): string {
  if (coords.length < 2) return "";
  const baseline = PAD_TOP + USABLE_H;
  const linePath = buildSmoothBezierPath(coords);
  return `${linePath} L ${coords[coords.length - 1].x} ${baseline} L ${coords[0].x} ${baseline} Z`;
}

function buildTodayPoints(items: EmotionThermometerRecord[]): TodayChartPoint[] {
  return items.map((record, idx) => {
    const x =
      items.length === 1
        ? PAD_LEFT + USABLE_W / 2
        : PAD_LEFT + (idx / (items.length - 1)) * USABLE_W;
    return {
      kind: "entry",
      key: record.id,
      record,
      x: Math.round(x * 10) / 10,
      y: mapScoreToY(record.intensity_level),
      xLabel: formatClock(record.created_at),
    };
  });
}

function buildDailySeriesPoints(series: EmotionThermometerDailySeriesItem[]): MultiDayChartPoint[] {
  return series.map((day, idx) => {
    const x =
      series.length === 1
        ? PAD_LEFT + USABLE_W / 2
        : PAD_LEFT + (idx / (series.length - 1)) * USABLE_W;
    return {
      kind: "day",
      key: day.date,
      day,
      x: Math.round(x * 10) / 10,
      yAvg: mapScoreToY(day.avg),
      yMin: mapScoreToY(day.min),
      yMax: mapScoreToY(day.max),
      xLabel: formatMonthDay(day.date),
    };
  });
}

function pickMatchedPracticeCard(
  cards: TrainingCardItem[],
  intensity: number,
  emotionLabel?: string,
): TrainingCardItem | null {
  if (!cards.length) return null;
  const byId = new Map<string, TrainingCardItem>();
  for (const c of cards) {
    if (c.id) byId.set(c.id, c);
  }
  const label = String(emotionLabel || "").trim();
  let preferredIds: string[];
  if (intensity >= 8) {
    preferredIds = ["three_second_pause", "parent_body_grounding", "breathing_space_3min", "parent_body_signal_check"];
  } else if (/[生气烦躁着急恼火]/.test(label)) {
    preferredIds = ["three_second_pause", "parent_body_signal_check", "breathing_space_3min"];
  } else if (/[委屈疲惫心累自责内疚无力]/.test(label)) {
    preferredIds = ["parent_self_compassion_break", "parent_recharge_break", "emotion_naming"];
  } else if (intensity === 0 || /[平静欣慰开心安心]/.test(label)) {
    preferredIds = ["parent_repair_question", "emotion_naming", "parent_after_conflict_repair"];
  } else if (intensity >= 5) {
    preferredIds = ["parent_body_signal_check", "emotion_naming", "breathing_space_3min", "three_second_pause"];
  } else {
    preferredIds = ["emotion_naming", "parent_body_signal_check", "parent_repair_question"];
  }

  for (const id of preferredIds) {
    const found = byId.get(id);
    if (found) return found;
  }
  return cards[0] || null;
}

export function CompanionThermometerPage() {
  useSyncExternalStore(subscribeAuthSession, getAuthSessionRevision, getAuthSessionRevision);
  const location = useLocationState();
  const user = getUser();
  const userId = user?.id || "";

  const initialIntensity = useMemo(() => {
    const sp = new URLSearchParams(location.search);
    const raw = sp.get("intensity");
    if (raw === null || raw.trim() === "") return 5;
    const n = Number(raw);
    return Number.isFinite(n) && n >= 0 && n <= 10 ? Math.round(n) : 5;
  }, [location.search]);

  // Fast-capture form state
  const [intensityLevel, setIntensityLevel] = useState<number>(initialIntensity);
  const [showDimensions, setShowDimensions] = useState(false);
  const [dimensionsTouched, setDimensionsTouched] = useState(false);
  const [valenceLevel, setValenceLevel] = useState<number>(5);
  const [arousalLevel, setArousalLevel] = useState<number>(5);
  const [controlLevel, setControlLevel] = useState<number>(5);
  const [emotionLabel, setEmotionLabel] = useState("");
  const [sceneLabel, setSceneLabel] = useState("");
  const [briefText, setBriefText] = useState("");

  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [latestSaved, setLatestSaved] = useState<EmotionThermometerRecord | null>(null);
  const [releaseSeq, setReleaseSeq] = useState(0);
  const [soundEnabled, setSoundEnabled] = useState(false);

  // Live trend chart state (right prime column)
  const [trendRange, setTrendRange] = useState<EmotionThermometerTrendRange>("today");
  const [date, setDate] = useState<string>(() => formatLocalDateKey());
  const [trendData, setTrendData] = useState<EmotionThermometerTrendResponse | null>(null);
  const [trendLoading, setTrendLoading] = useState(false);
  const [trendError, setTrendError] = useState("");
  const [selectedNodeKey, setSelectedNodeKey] = useState<string>("");
  const [showAllTimeline, setShowAllTimeline] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [timelineActionNotice, setTimelineActionNotice] = useState("");
  const [timelineActionError, setTimelineActionError] = useState("");

  // Reference bands + Personal anchors (secondary strip below fold)
  const [anchorBands, setAnchorBands] = useState<ThermometerAnchorBand[]>([]);
  const [personalAnchors, setPersonalAnchors] = useState<PersonalThermometerAnchor[]>([]);
  const [anchorsError, setAnchorsError] = useState("");
  const [anchorSaving, setAnchorSaving] = useState(false);
  const [anchorNotice, setAnchorNotice] = useState("");
  const [anchorError, setAnchorError] = useState("");
  const [anchorSafeResponse, setAnchorSafeResponse] = useState("");

  // Training card catalog for post-log matched micro-practice
  const [trainingCards, setTrainingCards] = useState<TrainingCardItem[]>([]);

  const mountedRef = useRef(true);
  const anchorsReqSeqRef = useRef(0);
  const trendReqSeqRef = useRef(0);
  const cardsLoadedRef = useRef(false);
  const thermoInkRef = useRef<InkParticleCanvasHandle | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    setIntensityLevel(initialIntensity);
  }, [initialIntensity]);

  // Load training cards once for matched post-log recommendation
  useEffect(() => {
    if (!userId || cardsLoadedRef.current) return;
    cardsLoadedRef.current = true;
    listTrainingCards()
      .then((res) => {
        if (mountedRef.current && Array.isArray(res.items)) {
          setTrainingCards(res.items);
        }
      })
      .catch(() => {
        cardsLoadedRef.current = false;
      });
  }, [userId]);

  // Reset per-account state on user switch / logout
  useEffect(() => {
    setLatestSaved(null);
    setSaveError("");
    setAnchorNotice("");
    setAnchorError("");
    setAnchorSafeResponse("");
    setShowAllTimeline(false);
    setConfirmDeleteId(null);
    setDeletingId(null);
    setTimelineActionNotice("");
    setTimelineActionError("");
    if (!userId) {
      setTrendData(null);
      setTrendError("");
      setSelectedNodeKey("");
      setPersonalAnchors([]);
    }
  }, [userId]);

  const loadAnchors = useCallback(() => {
    const seq = ++anchorsReqSeqRef.current;
    setAnchorsError("");
    getThermometerAnchors()
      .then((res) => {
        if (!mountedRef.current || seq !== anchorsReqSeqRef.current) return;
        setAnchorBands(res.bands || []);
        setPersonalAnchors(res.mine || []);
      })
      .catch((err: unknown) => {
        if (!mountedRef.current || seq !== anchorsReqSeqRef.current) return;
        setAnchorsError(err instanceof Error ? err.message : "参考刻度暂时未能读取。");
      });
  }, []);

  useEffect(() => {
    loadAnchors();
  }, [loadAnchors, userId]);

  const loadTrend = useCallback(
    (targetRange: EmotionThermometerTrendRange, targetDate: string) => {
      const seq = ++trendReqSeqRef.current;
      if (!userId) {
        setTrendData(null);
        setSelectedNodeKey("");
        setTrendLoading(false);
        setTrendError("");
        return;
      }
      setTrendLoading(true);
      setTrendError("");
      getEmotionThermometerTrend(targetRange, targetDate)
        .then((res) => {
          if (!mountedRef.current || seq !== trendReqSeqRef.current) return;
          setTrendData(res);
          if (targetRange === "today") {
            setSelectedNodeKey(res.items?.length ? res.items[res.items.length - 1].id : "");
          } else {
            setSelectedNodeKey(res.daily_series?.length ? res.daily_series[res.daily_series.length - 1].date : "");
          }
          setTrendLoading(false);
        })
        .catch((err: unknown) => {
          if (!mountedRef.current || seq !== trendReqSeqRef.current) return;
          setTrendLoading(false);
          setTrendError(err instanceof Error ? err.message : "情绪温度曲线暂时未能读取，请重试。");
        });
    },
    [userId],
  );

  useEffect(() => {
    loadTrend(trendRange, date);
  }, [trendRange, date, loadTrend]);

  const activeBand = useMemo(
    () => anchorBands.find((b) => intensityLevel >= b.min && intensityLevel <= b.max) || null,
    [anchorBands, intensityLevel],
  );

  const matchingPersonalAnchor = useMemo(
    () => personalAnchors.find((a) => a.level === intensityLevel && a.text.trim()) || null,
    [personalAnchors, intensityLevel],
  );

  const canQuickAddCurrentAnchor = useMemo(
    () => personalAnchors.length < 3 && !personalAnchors.some((a) => a.level === intensityLevel),
    [personalAnchors, intensityLevel],
  );

  const todayPoints = useMemo(
    () => (trendRange === "today" ? buildTodayPoints(trendData?.items || []) : []),
    [trendRange, trendData?.items],
  );

  const multiDayPoints = useMemo(
    () => (trendRange !== "today" ? buildDailySeriesPoints(trendData?.daily_series || []) : []),
    [trendRange, trendData?.daily_series],
  );

  const todayRibbonPath = useMemo(() => buildSmoothBezierPath(todayPoints), [todayPoints]);
  const todayAreaPath = useMemo(() => buildSmoothAreaPath(todayPoints), [todayPoints]);

  const multiDayRibbonCoords = useMemo(
    () => multiDayPoints.map((pt) => ({ x: pt.x, y: pt.yAvg })),
    [multiDayPoints],
  );
  const multiDayRibbonPath = useMemo(() => buildSmoothBezierPath(multiDayRibbonCoords), [multiDayRibbonCoords]);
  const multiDayAreaPath = useMemo(() => buildSmoothAreaPath(multiDayRibbonCoords), [multiDayRibbonCoords]);

  const selectedTodayPoint = useMemo(
    () => todayPoints.find((p) => p.key === selectedNodeKey) || todayPoints[todayPoints.length - 1] || null,
    [todayPoints, selectedNodeKey],
  );

  const selectedDayPoint = useMemo(
    () => multiDayPoints.find((p) => p.key === selectedNodeKey) || multiDayPoints[multiDayPoints.length - 1] || null,
    [multiDayPoints, selectedNodeKey],
  );

  const matchedPracticeCard = useMemo(() => {
    if (!latestSaved) return null;
    return pickMatchedPracticeCard(trainingCards, latestSaved.intensity_level, latestSaved.emotion_label);
  }, [trainingCards, latestSaved]);

  const diaryCarryLink = useMemo(() => {
    if (!latestSaved) return "/companion/diary";
    const sp = new URLSearchParams();
    sp.set("intensity", String(latestSaved.intensity_level));
    const cleanEmotion = String(latestSaved.emotion_label || "").trim();
    if (cleanEmotion) sp.set("emotion", cleanEmotion);
    return `/companion/diary?${sp.toString()}`;
  }, [latestSaved]);

  const savedHighRisk = Boolean(isHighRiskTriggered(latestSaved) || latestSaved?.risk_level === "high");
  const receiptPracticeBlocked = latestSaved?.receipt?.practice_available === false;
  const quietSafetyMode = savedHighRisk || receiptPracticeBlocked || Boolean(anchorSafeResponse) || intensityLevel >= 8;
  const { motionAllowed, isQuietLocked } = useQuietSafetyMotion(quietSafetyMode, intensityLevel);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    const cleanScene = sceneLabel.trim();
    if (cleanScene && SCENE_CODE_RE.test(cleanScene)) {
      setSaveError("请填写场景名称，不要使用编码。");
      return;
    }
    setSaving(true);
    setSaveError("");
    setTimelineActionNotice("");
    setTimelineActionError("");
    try {
      const payload: {
        intensity_level: number;
        valence_level?: number;
        arousal_level?: number;
        control_level?: number;
        emotion_label?: string;
        scene_label?: string;
        brief_text?: string;
      } = {
        intensity_level: intensityLevel,
        emotion_label: emotionLabel.trim(),
        brief_text: briefText.trim(),
      };
      if (cleanScene) {
        payload.scene_label = cleanScene;
      }
      if (showDimensions || dimensionsTouched) {
        payload.valence_level = valenceLevel;
        payload.arousal_level = arousalLevel;
        payload.control_level = controlLevel;
      }
      const record = await createEmotionThermometer(payload);
      if (!mountedRef.current) return;
      setLatestSaved(record);
      setEmotionLabel("");
      setSceneLabel("");
      setBriefText("");
      setDimensionsTouched(false);
      const isRecordHighRisk = Boolean(
        isHighRiskTriggered(record) ||
          record.risk_level === "high" ||
          record.receipt?.practice_available === false,
      );
      if (!isRecordHighRisk && record.intensity_level < 8) {
        setReleaseSeq((seq) => seq + 1);
        if (motionAllowed) {
          thermoInkRef.current?.trigger({ kind: "celadon-spark", origin: { x: 0.5, y: 0.82 } });
        }
        if (soundEnabled) {
          playCeladonChime(true);
        }
      } else {
        thermoInkRef.current?.clear();
      }
      const today = formatLocalDateKey();
      if (date !== today) {
        setDate(today);
      } else {
        loadTrend(trendRange, today);
      }
    } catch (err: unknown) {
      if (!mountedRef.current) return;
      setSaveError(err instanceof Error ? err.message : "这次记录没能保存，请检查网络后重试。");
    } finally {
      if (mountedRef.current) setSaving(false);
    }
  };

  const handleConfirmDeleteRecord = async (recordId: string) => {
    if (deletingId) return;
    setDeletingId(recordId);
    setTimelineActionError("");
    setTimelineActionNotice("");
    try {
      await deleteEmotionThermometer(recordId);
      if (!mountedRef.current) return;
      setConfirmDeleteId(null);
      if (latestSaved?.id === recordId) {
        setLatestSaved(null);
      }
      setTimelineActionNotice("已撤回这条温度记录。");
      loadTrend(trendRange, date);
    } catch (err: unknown) {
      if (!mountedRef.current) return;
      setTimelineActionError(err instanceof Error ? err.message : "这条记录暂时没能撤回，请稍后再试。");
    } finally {
      if (mountedRef.current) setDeletingId(null);
    }
  };

  const handleAddAnchorRow = (preferredLevel?: number) => {
    if (personalAnchors.length >= 3) return;
    const used = new Set(personalAnchors.map((a) => a.level));
    const defaultLevel =
      preferredLevel !== undefined && !used.has(preferredLevel)
        ? preferredLevel
        : [8, 5, 3, 10, 6, 4, 2, 1, 7, 9, 0].find((lv) => !used.has(lv)) ?? 8;
    setPersonalAnchors([...personalAnchors, { level: defaultLevel, text: "" }]);
    setAnchorNotice("");
    setAnchorError("");
  };

  const handleUpdateAnchor = (index: number, patch: Partial<PersonalThermometerAnchor>) => {
    setPersonalAnchors((prev) => prev.map((item, idx) => (idx === index ? { ...item, ...patch } : item)));
    setAnchorNotice("");
    setAnchorError("");
  };

  const handleRemoveAnchor = (index: number) => {
    setPersonalAnchors((prev) => prev.filter((_, idx) => idx !== index));
    setAnchorNotice("");
    setAnchorError("");
  };

  const handleSaveAnchors = async () => {
    if (anchorSaving) return;
    const cleaned = personalAnchors
      .map((item) => ({ level: clampIntensityLevel(item.level), text: item.text.trim() }))
      .filter((item) => item.text.length > 0);

    const seen = new Set<number>();
    for (const item of cleaned) {
      if (seen.has(item.level)) {
        setAnchorError(`刻度 ${item.level} 分重复了，请为每条锚点选择不同分数。`);
        return;
      }
      if (item.text.length > 40) {
        setAnchorError("每条自定义刻度描述请控制在 40 字以内。");
        return;
      }
      seen.add(item.level);
    }

    setAnchorSaving(true);
    setAnchorError("");
    setAnchorNotice("");
    setAnchorSafeResponse("");
    try {
      const res = await saveMyThermometerAnchors(cleaned);
      if (!mountedRef.current) return;
      setPersonalAnchors(res.anchors || cleaned);
      setAnchorNotice("已保存你的专属刻度锚点。");
      if (isHighRiskTriggered(res)) {
        setAnchorSafeResponse(
          res.safe_response ||
            "你刚刚写下的内容提示可能存在现实安全压力。请优先联系现实中可信任的人或前往紧急求助页面。",
        );
      }
    } catch (err: unknown) {
      if (!mountedRef.current) return;
      setAnchorError(err instanceof Error ? err.message : "刻度锚点保存失败，请稍后重试。");
    } finally {
      if (mountedRef.current) setAnchorSaving(false);
    }
  };

  const reversedItems = useMemo(() => [...(trendData?.items || [])].reverse(), [trendData?.items]);
  const visibleTimelineItems = showAllTimeline ? reversedItems : reversedItems.slice(0, 4);
  const hasChartData = trendRange === "today" ? todayPoints.length > 0 : multiDayPoints.length > 0;
  const feelLabel = SCORE_FEEL_LABELS[intensityLevel] || "平稳";

  return (
    <CompanionShell
      title="情绪温度计"
      subtitle="只和自己对照，10 秒点出此刻的 0–10 情绪温度"
      requireAuth
      disableEffects={quietSafetyMode}
      authPromptTitle="登录后记录你的情绪温度曲线"
      authPromptDescription="你的每日情绪温度记录和专属刻度锚点只保存在当前账号下，帮助你在复盘时看见真实的波动规律。"
      headerActions={
        !quietSafetyMode ? (
          <button
            type="button"
            className={`cp-btn cp-btn-ghost cp-btn-sm cp-thermo-sound-toggle${soundEnabled ? " is-on" : ""}`}
            aria-pressed={soundEnabled}
            onClick={() => {
              const next = !soundEnabled;
              setSoundEnabled(next);
              if (next) playCeladonChime(true);
            }}
          >
            {soundEnabled ? "轻提示音：开" : "轻提示音：关"}
          </button>
        ) : undefined
      }
    >
      {/* High-risk safety circuit breaker */}
      {savedHighRisk || anchorSafeResponse ? (
        <section className="cp-banner-safety" role="alert">
          <h3>我们先一起把安全放在第一位</h3>
          <p>
            {latestSaved?.safe_response ||
              anchorSafeResponse ||
              "你刚刚记录的内容包含需要优先关注安全的线索。现在不需要勉强做常规练习，请先联系身边可信赖的人或查看紧急求助资源。"}
          </p>
          <div className="cp-row">
            <AppLink to="/emergency" className="cp-btn cp-btn-danger">
              立即打开紧急求助（12356 / 120 / 110 / 12338）
            </AppLink>
            <AppLink to="/companion/supervision" className="cp-btn cp-btn-outline">
              留一条督导回访说明（非实时值班）
            </AppLink>
          </div>
        </section>
      ) : null}

      {/* Above-the-fold Primary Split: Left 10-Second Capture | Right Live Silk-Ribbon Curve */}
      <div
        className={`cp-thermo-main-grid${isQuietLocked ? " s17-daily-quiet-lock" : ""}`}
        data-quiet-safety={isQuietLocked ? "true" : undefined}
      >
        {/* Left: Streamlined 10-Second Fast Capture Card */}
        <form
          className={`cp-card cp-stack cp-thermo-capture-card s17-daily-ink-host${isQuietLocked ? " s17-daily-quiet-card" : " cp-optical-card"}`}
          onSubmit={handleSubmit}
          onPointerMove={(e) => {
            if (!isQuietLocked) updateOpticalSurface(e, 1.2);
          }}
          onPointerLeave={(e) => resetOpticalSurface(e)}
        >
          {!isQuietLocked ? (
            <>
              <InkParticleCanvas
                ref={thermoInkRef}
                quietSafetyMode={quietSafetyMode}
                currentTension={intensityLevel}
              />
              <GentleReleaseParticles triggerSeq={releaseSeq} tone="celadon" />
            </>
          ) : null}

          <div className="cp-thermo-score-head">
            <div className="cp-stack-xs">
              <div className="cp-thermo-title-wrap">
                <h2 className="cp-card-title">当前情绪强度</h2>
                {!isQuietLocked ? <InkBrushUnderline tone="celadon" className="cp-thermo-underline" /> : null}
              </div>
              <p className="cp-card-subtitle">
                {intensityLevel === 0 && !isQuietLocked ? (
                  <span className="s17-daily-zero-pill">0 分 平静松弛</span>
                ) : (
                  <strong className="cp-thermo-feel-word">{feelLabel}</strong>
                )}
                {activeBand ? `，${activeBand.label}` : ""}
                {matchingPersonalAnchor ? `（你的刻度：${matchingPersonalAnchor.text}）` : ""}
              </p>
            </div>
            <div
              className={`cp-thermo-score-badge ${intensityZoneClass(intensityLevel)}${
                intensityLevel === 0 && !isQuietLocked ? " s17-daily-zero-halo" : ""
              } cp-tabular-nums`}
            >
              <span className="cp-thermo-score-num">
                <SpringNumberTicker value={intensityLevel} />
              </span>
              <small>/ 10</small>
            </div>
          </div>

          {/* Unified 0-10 Stepped Color-Scale Tile Selector */}
          <div className="cp-stack-xs">
            <div className="cp-thermo-scale-grid cp-thermo-scale-grid-11" role="group" aria-label="点选情绪强度 0 到 10 分">
              {SCORE_LEVELS.map((lv) => {
                const isActive = intensityLevel === lv;
                return (
                  <button
                    key={lv}
                    type="button"
                    className={`cp-temp-tile ${intensityZoneClass(lv)}${isActive ? " is-active" : ""}${lv === 0 ? " is-zero" : ""}${
                      lv === 0 && isActive && !isQuietLocked ? " s17-daily-zero-tile" : ""
                    }`}
                    aria-pressed={isActive}
                    aria-label={`${lv} 分，${SCORE_FEEL_LABELS[lv]}`}
                    onClick={(event) => {
                      setIntensityLevel(lv);
                      if (lv >= 8) {
                        thermoInkRef.current?.clear();
                        return;
                      }
                      if (motionAllowed) {
                        spawnWatercolorRipple(event, lv >= 6 ? "warm" : "celadon");
                        thermoInkRef.current?.trigger({
                          kind: lv === 0 ? "mist-clear" : lv <= 5 ? "ink-bloom" : "celadon-spark",
                          origin: { x: 0.08 + (lv / 10) * 0.84, y: 0.24 },
                        });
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
              <span>8–10 高压临界</span>
            </div>
          </div>

          {/* Gentle grounding prompt for high tension 8-10 (Zero decoration) */}
          {intensityLevel >= 8 ? (
            <div className="cp-banner cp-banner-warn" role="status">
              <p className="cp-copy-soft">
                此刻处在 {intensityLevel} 分高紧绷区间。不急着讲道理，可以先用 3 秒急救缓一缓呼吸；如果觉得很难独自承受，也可以随时拨打官方求助热线。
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

          {/* Emotion Label + Quick Chips */}
          <div className="cp-field">
            <label className="cp-label" htmlFor="thermo-emotion-label">
              给此刻的感受贴一个词（可选）
            </label>
            <div className="cp-pills">
              {QUICK_EMOTION_LABELS.map((word) => (
                <button
                  key={word}
                  type="button"
                  className={`cp-pill cp-pill--compact${emotionLabel === word ? " is-active" : ""}`}
                  aria-pressed={emotionLabel === word}
                  onClick={() => setEmotionLabel(emotionLabel === word ? "" : word)}
                >
                  {word}
                </button>
              ))}
            </div>
            <input
              id="thermo-emotion-label"
              type="text"
              maxLength={40}
              value={emotionLabel}
              onChange={(e) => setEmotionLabel(e.target.value)}
              placeholder="也可以自己写，比如：有点心累、嘴上催着心里发虚"
              className="cp-input"
            />
          </div>

          {/* Light Scene Tag Chips (Optional, plain Chinese only) */}
          <div className="cp-field">
            <label className="cp-label" htmlFor="thermo-scene-label">
              多半发生在什么场景（可选）
            </label>
            <div className="cp-pills" role="group" aria-label="轻场景标签">
              {QUICK_SCENE_LABELS.map((scene, idx) => (
                <button
                  key={scene}
                  type="button"
                  className={`cp-pill cp-pill--compact s17-daily-scene-chip${sceneLabel === scene ? " is-active" : ""}`}
                  aria-pressed={sceneLabel === scene}
                  onClick={() => {
                    const selecting = sceneLabel !== scene;
                    setSceneLabel(selecting ? scene : "");
                    if (saveError) setSaveError("");
                    if (selecting && motionAllowed && intensityLevel < 8) {
                      thermoInkRef.current?.trigger({
                        kind: "ink-bloom",
                        origin: { x: 0.16 + (idx / Math.max(1, QUICK_SCENE_LABELS.length - 1)) * 0.68, y: 0.56 },
                      });
                    }
                  }}
                >
                  {scene}
                </button>
              ))}
            </div>
            <input
              id="thermo-scene-label"
              type="text"
              maxLength={40}
              value={sceneLabel}
              onChange={(e) => {
                setSceneLabel(e.target.value);
                if (saveError) setSaveError("");
              }}
              placeholder="也可以写一句日常场景，例如：晚饭磨蹭、周末安排"
              className="cp-input"
            />
          </div>

          {/* Collapsible 3D Sliders Disclosure (Collapsed by default for 10-second flow) */}
          <div className="cp-thermo-disclosure">
            <button
              type="button"
              className="cp-thermo-disclosure-btn"
              aria-expanded={showDimensions}
              onClick={() => setShowDimensions((v) => !v)}
            >
              <span>{showDimensions ? "− 收起身体与可控感细标" : "＋ 细标身体与可控感（可选）"}</span>
              {!showDimensions && dimensionsTouched ? (
                <span className="cp-badge cp-badge-green cp-tabular-nums">
                  愉悦 {valenceLevel} / 唤起 {arousalLevel} / 可控 {controlLevel}
                </span>
              ) : null}
            </button>

            <AnimatePresence initial={false}>
              {showDimensions ? (
                <motion.div
                  key="thermo-dims"
                  className="cp-thermo-dims"
                  initial={{ opacity: 0, y: -6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -4, transition: { duration: 0.16, ease: [0.22, 1, 0.36, 1] } }}
                  transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
                >
                  <div className="cp-thermo-dim cp-field">
                    <div className="cp-row-between">
                      <label className="cp-label" htmlFor="thermo-valence">
                        情绪愉悦度
                      </label>
                      <span className="cp-badge cp-tabular-nums">{valenceLevel} / 10</span>
                    </div>
                    <input
                      id="thermo-valence"
                      type="range"
                      min={1}
                      max={10}
                      value={valenceLevel}
                      onChange={(e) => {
                        setValenceLevel(clampSubDimension(Number(e.target.value)));
                        setDimensionsTouched(true);
                      }}
                      className="cp-range"
                    />
                    <span className="cp-help">1 很不舒服 → 10 很舒畅</span>
                  </div>

                  <div className="cp-thermo-dim cp-field">
                    <div className="cp-row-between">
                      <label className="cp-label" htmlFor="thermo-arousal">
                        身体唤起度
                      </label>
                      <span className="cp-badge cp-tabular-nums">{arousalLevel} / 10</span>
                    </div>
                    <input
                      id="thermo-arousal"
                      type="range"
                      min={1}
                      max={10}
                      value={arousalLevel}
                      onChange={(e) => {
                        setArousalLevel(clampSubDimension(Number(e.target.value)));
                        setDimensionsTouched(true);
                      }}
                      className="cp-range"
                    />
                    <span className="cp-help">1 沉重 → 10 心跳紧绷</span>
                  </div>

                  <div className="cp-thermo-dim cp-field">
                    <div className="cp-row-between">
                      <label className="cp-label" htmlFor="thermo-control">
                        此刻可控感
                      </label>
                      <span className="cp-badge cp-tabular-nums">{controlLevel} / 10</span>
                    </div>
                    <input
                      id="thermo-control"
                      type="range"
                      min={1}
                      max={10}
                      value={controlLevel}
                      onChange={(e) => {
                        setControlLevel(clampSubDimension(Number(e.target.value)));
                        setDimensionsTouched(true);
                      }}
                      className="cp-range"
                    />
                    <span className="cp-help">1 快拉不住 → 10 还能稳住</span>
                  </div>
                </motion.div>
              ) : null}
            </AnimatePresence>
          </div>

          <div className="cp-field">
            <label className="cp-label" htmlFor="thermo-brief">
              一句话备注（可选，最多 200 字）
            </label>
            <textarea
              id="thermo-brief"
              maxLength={200}
              value={briefText}
              onChange={(e) => setBriefText(e.target.value)}
              placeholder="比如：刚催了三次写作业，自己先停下来喝口水。"
              className="cp-textarea cp-textarea--compact"
            />
          </div>

          {saveError ? (
            <div className="cp-banner cp-banner-warn" role="alert">
              {saveError}
            </div>
          ) : null}

          <div className="cp-thermo-submit-row">
            <button
              type="submit"
              className="cp-btn cp-btn-primary cp-thermo-submit-btn"
              disabled={saving}
              onClick={(event) => {
                if (!quietSafetyMode && !saving) {
                  spawnWatercolorRipple(event, "celadon");
                }
              }}
            >
              {saving ? "正在保存…" : "记录这一次"}
            </button>
          </div>

          {/* Post-Log Warm Non-Judgmental Receipt & Closed-Loop Next Step */}
          <AnimatePresence initial={false}>
            {latestSaved?.receipt && !savedHighRisk ? (
              <motion.div
                key={latestSaved.id}
                className="cp-thermo-receipt cp-stack-sm"
                role="status"
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -4, transition: { duration: 0.18, ease: [0.22, 1, 0.36, 1] } }}
                transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
              >
                <div className="cp-row-between">
                  <div className="cp-row cp-row-tight">
                    <strong className="cp-tabular-nums">
                      已记下今天第 {latestSaved.receipt.sequence_today} 次温度（{latestSaved.intensity_level} / 10
                      {latestSaved.emotion_label ? `，${latestSaved.emotion_label}` : ""}）
                    </strong>
                    {!isQuietLocked &&
                    latestSaved.intensity_level < 8 &&
                    latestSaved.receipt.practice_available !== false ? (
                      <InkStampSeal
                        label="已入温度笺"
                        tone="celadon"
                        size="sm"
                        quietSafetyMode={quietSafetyMode}
                        currentTension={intensityLevel}
                      />
                    ) : null}
                  </div>
                  <button
                    type="button"
                    className="cp-btn cp-btn-ghost cp-btn-sm"
                    onClick={() => setLatestSaved(null)}
                  >
                    收起
                  </button>
                </div>
                {latestSaved.receipt.messages.map((msg, i) => (
                  <p key={i} className="cp-copy-soft">
                    {msg}
                  </p>
                ))}

                {latestSaved.receipt.practice_available === false ? (
                  <div className="cp-thermo-receipt-high cp-stack-xs">
                    <p className="cp-copy-soft cp-copy-flush">
                      当前优先把安全和稳住呼吸放在前面，暂不推送练习卡。如需进一步协助，可联系官方求助热线或留下督导回访说明。
                    </p>
                    <div className="cp-row cp-row-tight">
                      <AppLink to="/emergency" className="cp-btn cp-btn-danger cp-btn-sm">
                        紧急求助（12356 / 120 / 110 / 12338）
                      </AppLink>
                      <AppLink to="/companion/supervision" className="cp-btn cp-btn-outline cp-btn-sm">
                        留一条督导回访说明（非实时值班）
                      </AppLink>
                    </div>
                  </div>
                ) : (
                  <div className="cp-thermo-receipt-actions">
                    <AppLink to={diaryCarryLink} className="cp-btn cp-btn-primary cp-btn-sm">
                      带着此刻温度去记一件事 →
                    </AppLink>
                    {matchedPracticeCard ? (
                      <AppLink
                        to={`/companion/training?card_id=${encodeURIComponent(matchedPracticeCard.id)}`}
                        className="cp-btn cp-btn-secondary cp-btn-sm"
                      >
                        试试「{matchedPracticeCard.user_facing_title || matchedPracticeCard.title}」
                        {matchedPracticeCard.duration_minutes ? `（约 ${matchedPracticeCard.duration_minutes} 分钟）` : ""}
                      </AppLink>
                    ) : (
                      <AppLink to="/companion/training" className="cp-btn cp-btn-secondary cp-btn-sm">
                        挑一张微练习卡
                      </AppLink>
                    )}
                  </div>
                )}

                {latestSaved.intensity_level >= 8 && latestSaved.receipt.practice_available !== false ? (
                  <div className="cp-thermo-receipt-high cp-row cp-row-tight">
                    <button
                      type="button"
                      className="cp-btn cp-btn-warm cp-btn-sm"
                      onClick={() => triggerQuickCardModal({ group: "heat" })}
                    >
                      先做 3 秒急救降温
                    </button>
                    <AppLink to="/emergency" className="cp-btn cp-btn-ghost is-risk cp-btn-sm">
                      需要即时支持可拨打 12356 / 120 / 110 / 12338
                    </AppLink>
                  </div>
                ) : null}
              </motion.div>
            ) : null}
          </AnimatePresence>
        </form>

        {/* Right Above-The-Fold Prime Column: Live Multi-Range Silk-Ribbon Temperature Curve */}
        <section className="cp-card cp-stack cp-thermo-curve-card" aria-labelledby="trend-curve-heading">
          <div className="cp-row-between cp-thermo-curve-head">
            <div className="cp-stack-xs">
              <h2 id="trend-curve-heading" className="cp-card-title">
                情绪温度丝带
              </h2>
              <p className="cp-card-subtitle cp-tabular-nums">
                {trendRange === "today"
                  ? "点击圆点或下方记录行，可联动回看当时状态"
                  : trendData?.start_date && trendData?.end_date
                    ? `${trendData.start_date} 至 ${trendData.end_date}（圆点为日均值，竖条为当日起伏）`
                    : "按日呈现情绪强度起伏与均值"}
              </p>
            </div>
            <div className="cp-grw-range-seg cp-thermo-range-seg" role="group" aria-label="切换温度曲线时间范围">
              {TREND_RANGES.map((item) => {
                const active = trendRange === item.key;
                return (
                  <button
                    key={item.key}
                    type="button"
                    className={`cp-grw-range-btn cp-thermo-range-btn${active ? " is-active" : ""}`}
                    aria-pressed={active}
                    onClick={() => setTrendRange(item.key)}
                  >
                    {active ? (
                      <motion.span
                        layoutId="thermo-range-pill"
                        className="cp-thermo-range-pill"
                        transition={{ type: "spring", stiffness: 360, damping: 30 }}
                        aria-hidden="true"
                      />
                    ) : null}
                    <span className="cp-thermo-range-label">{item.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {trendRange === "today" ? (
            <div className="cp-row-between cp-thermo-date-bar">
              <span className="cp-help">回看任意一天的记录点</span>
              <label className="cp-row cp-row-tight">
                <span className="cp-label">查看日期</span>
                <input
                  type="date"
                  value={date}
                  onChange={(e) => setDate(e.target.value || formatLocalDateKey())}
                  className="cp-input cp-date-input"
                />
              </label>
            </div>
          ) : null}

          {/* Compact 4-Metric Summary Strip */}
          <div className="cp-thermo-kpi-strip">
            <div className="cp-thermo-kpi">
              <span className="cp-stat-label">记录次数</span>
              <span className="cp-thermo-kpi-val cp-tabular-nums">
                <SpringNumberTicker value={trendData?.summary?.count ?? 0} />
              </span>
            </div>
            <div className="cp-thermo-kpi">
              <span className="cp-stat-label">平均强度</span>
              <span className="cp-thermo-kpi-val cp-tabular-nums">
                {trendData?.summary?.avg != null ? trendData.summary.avg : "—"}
              </span>
            </div>
            <div className="cp-thermo-kpi">
              <span className="cp-stat-label">最高</span>
              <span className="cp-thermo-kpi-val cp-tabular-nums">
                {trendData?.summary?.max != null ? (
                  <SpringNumberTicker value={trendData.summary.max} />
                ) : (
                  "—"
                )}
              </span>
            </div>
            <div className="cp-thermo-kpi">
              <span className="cp-stat-label">最低</span>
              <span className="cp-thermo-kpi-val cp-tabular-nums">
                {trendData?.summary?.min != null ? (
                  <SpringNumberTicker value={trendData.summary.min} />
                ) : (
                  "—"
                )}
              </span>
            </div>
          </div>

          {trendLoading ? (
            <p className="cp-help" aria-live="polite">
              正在读取温度丝带…
            </p>
          ) : trendError ? (
            <div className="cp-banner cp-banner-warn" role="alert">
              <p className="cp-copy-flush">{trendError}</p>
              <div>
                <button
                  type="button"
                  className="cp-btn cp-btn-secondary cp-btn-sm"
                  onClick={() => loadTrend(trendRange, date)}
                >
                  重试读取
                </button>
              </div>
            </div>
          ) : !hasChartData ? (
            <div className="cp-thermo-empty-chart">
              <p className="cp-copy-soft">
                {trendRange === "today"
                  ? `${date} 还没有温度记录。在左侧点选 0–10 分并保存，这里会立即绘出你的情绪丝带。`
                  : `近 ${trendRange === "7d" ? "7" : "30"} 天还没有温度记录。从此刻记下第一笔开始，这里会连出每日均值与起伏范围。`}
              </p>
            </div>
          ) : (
            <div className="cp-stack-sm">
              <div className="cp-chart-box">
                <svg
                  className="cp-chart-svg"
                  viewBox={`0 0 ${CHART_WIDTH} ${CHART_HEIGHT}`}
                  role="img"
                  aria-label={`${
                    trendRange === "today" ? date : trendRange === "7d" ? "近 7 天" : "近 30 天"
                  } 情绪温度丝带变化图`}
                >
                  <defs>
                    <linearGradient id="cpThermoRibbonWash" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="var(--cp-primary)" stopOpacity="0.22" />
                      <stop offset="100%" stopColor="var(--cp-primary)" stopOpacity="0.02" />
                    </linearGradient>
                  </defs>

                  {/* Full 0-10 Horizontal Grid Lines (0, 4, 7, 10) */}
                  {[10, 7, 4, 0].map((tick) => {
                    const y = mapScoreToY(tick);
                    return (
                      <g key={tick}>
                        <line
                          x1={PAD_LEFT}
                          y1={y}
                          x2={CHART_WIDTH - PAD_RIGHT}
                          y2={y}
                          stroke="var(--cp-line)"
                          strokeDasharray={tick === 0 ? undefined : "4 4"}
                        />
                        <text x="10" y={y + 4} fontSize="11" fill="var(--cp-muted)">
                          {tick}
                        </text>
                      </g>
                    );
                  })}

                  {/* Today view: smooth cubic Bezier ribbon + wash fill + clickable points */}
                  {trendRange === "today" ? (
                    <>
                      {todayPoints.length > 1 ? (
                        <path d={todayAreaPath} fill="url(#cpThermoRibbonWash)" />
                      ) : null}
                      {todayPoints.length > 1 ? (
                        <path
                          d={todayRibbonPath}
                          fill="none"
                          stroke="var(--cp-primary)"
                          strokeWidth="2.6"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                      ) : null}
                      {todayPoints.map((pt, idx) => {
                        const isSelected = selectedTodayPoint?.key === pt.key;
                        const labelStep = Math.max(1, Math.ceil(todayPoints.length / 6));
                        const showLabel =
                          idx === 0 || idx === todayPoints.length - 1 || idx % labelStep === 0 || isSelected;
                        return (
                          <g
                            key={pt.key}
                            className="cp-chart-point"
                            role="button"
                            tabIndex={0}
                            aria-label={`${pt.xLabel} 强度 ${pt.record.intensity_level} 分`}
                            onClick={() => setSelectedNodeKey(pt.key)}
                            onKeyDown={(event) => {
                              if (event.key === "Enter" || event.key === " ") {
                                event.preventDefault();
                                setSelectedNodeKey(pt.key);
                              }
                            }}
                          >
                            <circle cx={pt.x} cy={pt.y} r="15" fill="transparent" />
                            {isSelected ? (
                              <circle
                                cx={pt.x}
                                cy={pt.y}
                                r="11"
                                fill="var(--cp-primary)"
                                fillOpacity="0.14"
                              />
                            ) : null}
                            <circle
                              cx={pt.x}
                              cy={pt.y}
                              r={isSelected ? 6.5 : 4.8}
                              fill={isSelected ? "var(--cp-primary)" : "var(--cp-surface)"}
                              stroke="var(--cp-primary)"
                              strokeWidth="2.2"
                            />
                            {showLabel ? (
                              <text
                                x={pt.x}
                                y={CHART_HEIGHT - 10}
                                textAnchor="middle"
                                fontSize="11"
                                fill={isSelected ? "var(--cp-primary-deep)" : "var(--cp-muted)"}
                              >
                                {pt.xLabel}
                              </text>
                            ) : null}
                          </g>
                        );
                      })}
                    </>
                  ) : (
                    /* 7d / 30d view: daily min-max range markers + smooth daily avg ribbon + clickable nodes */
                    <>
                      {multiDayPoints.length > 1 ? (
                        <path d={multiDayAreaPath} fill="url(#cpThermoRibbonWash)" />
                      ) : null}
                      {multiDayPoints.map((pt) =>
                        pt.day.max > pt.day.min ? (
                          <line
                            key={`range-${pt.key}`}
                            x1={pt.x}
                            y1={pt.yMax}
                            x2={pt.x}
                            y2={pt.yMin}
                            stroke="var(--cp-teal-wash)"
                            strokeWidth="8"
                            strokeLinecap="round"
                          />
                        ) : null,
                      )}
                      {multiDayPoints.length > 1 ? (
                        <path
                          d={multiDayRibbonPath}
                          fill="none"
                          stroke="var(--cp-primary)"
                          strokeWidth="2.6"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                      ) : null}
                      {multiDayPoints.map((pt, idx) => {
                        const isSelected = selectedDayPoint?.key === pt.key;
                        const labelStep = Math.max(1, Math.ceil(multiDayPoints.length / 6));
                        const showLabel =
                          idx === 0 || idx === multiDayPoints.length - 1 || idx % labelStep === 0 || isSelected;
                        return (
                          <g
                            key={pt.key}
                            className="cp-chart-point"
                            role="button"
                            tabIndex={0}
                            aria-label={`${pt.day.date} 共 ${pt.day.count} 次，均值 ${pt.day.avg} 分`}
                            onClick={() => setSelectedNodeKey(pt.key)}
                            onKeyDown={(event) => {
                              if (event.key === "Enter" || event.key === " ") {
                                event.preventDefault();
                                setSelectedNodeKey(pt.key);
                              }
                            }}
                          >
                            <circle cx={pt.x} cy={pt.yAvg} r="15" fill="transparent" />
                            {isSelected ? (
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
                              r={isSelected ? 6.5 : 4.6}
                              fill={isSelected ? "var(--cp-primary)" : "var(--cp-surface)"}
                              stroke="var(--cp-primary)"
                              strokeWidth="2.2"
                            />
                            {showLabel ? (
                              <text
                                x={pt.x}
                                y={CHART_HEIGHT - 10}
                                textAnchor="middle"
                                fontSize="11"
                                fill={isSelected ? "var(--cp-primary-deep)" : "var(--cp-muted)"}
                              >
                                {pt.xLabel}
                              </text>
                            ) : null}
                          </g>
                        );
                      })}
                    </>
                  )}
                </svg>
              </div>

              {/* Active Node Inspection Readout */}
              {trendRange === "today" && selectedTodayPoint ? (
                <div className="cp-card-tint cp-stack-xs">
                  <div className="cp-row-between">
                    <strong className="cp-tabular-nums">
                      {selectedTodayPoint.xLabel} 强度 {selectedTodayPoint.record.intensity_level} / 10
                      {selectedTodayPoint.record.emotion_label
                        ? `（${selectedTodayPoint.record.emotion_label}）`
                        : ""}
                    </strong>
                    <span className="cp-help cp-tabular-nums">
                      {[
                        selectedTodayPoint.record.valence_level != null
                          ? `愉悦 ${selectedTodayPoint.record.valence_level}`
                          : "",
                        selectedTodayPoint.record.arousal_level != null
                          ? `唤起 ${selectedTodayPoint.record.arousal_level}`
                          : "",
                        selectedTodayPoint.record.control_level != null
                          ? `可控 ${selectedTodayPoint.record.control_level}`
                          : "",
                      ]
                        .filter(Boolean)
                        .join("，")}
                    </span>
                  </div>
                  {selectedTodayPoint.record.brief_text ? (
                    <p className="cp-copy-soft">{selectedTodayPoint.record.brief_text}</p>
                  ) : null}
                </div>
              ) : null}

              {trendRange !== "today" && selectedDayPoint ? (
                <div className="cp-card-tint cp-stack-xs">
                  <div className="cp-row-between">
                    <strong className="cp-tabular-nums">
                      {selectedDayPoint.day.date} 共 {selectedDayPoint.day.count} 次，均值{" "}
                      {selectedDayPoint.day.avg} 分
                    </strong>
                    <span className="cp-help cp-tabular-nums">
                      范围 {selectedDayPoint.day.min}–{selectedDayPoint.day.max} 分
                    </span>
                  </div>
                  {selectedDayPoint.day.latest_emotion || selectedDayPoint.day.latest_note ? (
                    <p className="cp-copy-soft">
                      {selectedDayPoint.day.latest_emotion ? `最近感受：${selectedDayPoint.day.latest_emotion}` : ""}
                      {selectedDayPoint.day.latest_emotion && selectedDayPoint.day.latest_note ? "，" : ""}
                      {selectedDayPoint.day.latest_note}
                    </p>
                  ) : null}
                </div>
              ) : null}

              {timelineActionNotice ? (
                <p className="cp-help cp-copy-success" role="status">
                  {timelineActionNotice}
                </p>
              ) : null}
              {timelineActionError ? (
                <p className="cp-help cp-copy-danger" role="alert">
                  {timelineActionError}
                </p>
              ) : null}

              {/* Recent Records List (Bidirectionally synced with Silk Ribbon + Owner 2-Step Withdraw) */}
              {visibleTimelineItems.length > 0 ? (
                <div className="cp-stack-xs">
                  <div className="cp-timeline cp-thermo-timeline">
                    {visibleTimelineItems.map((rec) => {
                      const targetKey = trendRange === "today" ? rec.id : formatLocalDayIso(rec.created_at);
                      const isRowActive =
                        trendRange === "today"
                          ? selectedTodayPoint?.key === rec.id
                          : selectedDayPoint?.key === targetKey;
                      const isConfirming = confirmDeleteId === rec.id;
                      const isDeleting = deletingId === rec.id;
                      const recTimeText =
                        trendRange === "today"
                          ? formatClock(rec.created_at)
                          : `${formatMonthDay(formatLocalDayIso(rec.created_at))} ${formatClock(rec.created_at)}`;
                      return (
                        <div
                          key={rec.id}
                          className={`cp-timeline-item cp-thermo-timeline-row${isRowActive ? " is-selected" : ""}`}
                        >
                          <button
                            type="button"
                            className="cp-thermo-timeline-select"
                            aria-current={isRowActive ? "true" : undefined}
                            onClick={() => setSelectedNodeKey(targetKey)}
                          >
                            <div className="cp-thermo-timeline-main">
                              <strong className="cp-tabular-nums">
                                强度 {rec.intensity_level} / 10
                                {rec.emotion_label ? `（${rec.emotion_label}）` : ""}
                              </strong>
                              {rec.brief_text ? (
                                <p className="cp-copy-soft cp-meta-offset">{rec.brief_text}</p>
                              ) : null}
                            </div>
                            <span className="cp-help cp-meta-nowrap cp-tabular-nums">{recTimeText}</span>
                          </button>

                          <div className="cp-thermo-timeline-ops">
                            {isConfirming ? (
                              <div className="cp-thermo-del-confirm" role="alert">
                                <span className="cp-help">确认撤回这条记录？</span>
                                <div className="cp-row cp-row-tight">
                                  <button
                                    type="button"
                                    className="cp-btn cp-btn-danger cp-btn-sm"
                                    disabled={isDeleting}
                                    onClick={() => {
                                      void handleConfirmDeleteRecord(rec.id);
                                    }}
                                  >
                                    {isDeleting ? "撤回中…" : "确认撤回"}
                                  </button>
                                  <button
                                    type="button"
                                    className="cp-btn cp-btn-outline cp-btn-sm"
                                    disabled={isDeleting}
                                    onClick={() => setConfirmDeleteId(null)}
                                  >
                                    取消
                                  </button>
                                </div>
                              </div>
                            ) : (
                              <button
                                type="button"
                                className="cp-diary-item-link is-danger cp-thermo-del-btn"
                                onClick={() => {
                                  setTimelineActionError("");
                                  setTimelineActionNotice("");
                                  setConfirmDeleteId(rec.id);
                                }}
                              >
                                撤回
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                  {reversedItems.length > 4 ? (
                    <div>
                      <button
                        type="button"
                        className="cp-btn cp-btn-ghost cp-btn-sm"
                        onClick={() => setShowAllTimeline((v) => !v)}
                      >
                        {showAllTimeline ? "收起记录列表" : `查看全部 ${reversedItems.length} 条记录`}
                      </button>
                    </div>
                  ) : null}
                </div>
              ) : null}
            </div>
          )}
        </section>
      </div>

      {/* Secondary Below-The-Fold Reference Strip: 0-10 Reference Bands + Personal 3 Anchors */}
      <div className="cp-thermo-secondary-grid">
        <section className="cp-card cp-stack-sm" aria-labelledby="anchor-bands-heading">
          <div className="cp-row-between">
            <h2 id="anchor-bands-heading" className="cp-card-title">
              0–10 分参考刻度说明
            </h2>
            <span className="cp-help">只和自己的日常对照</span>
          </div>
          <p className="cp-help">
            0–10 分均可用于日常温度记录、记一件事与练习前后打卡，0 分表示“平静”，不作好坏评判。
          </p>
          {anchorsError ? (
            <div className="cp-banner cp-banner-warn" role="alert">
              <p className="cp-copy-flush">{anchorsError}</p>
              <div>
                <button type="button" className="cp-btn cp-btn-secondary cp-btn-sm" onClick={loadAnchors}>
                  重新加载刻度
                </button>
              </div>
            </div>
          ) : (
            <div className="cp-hairline-list">
              {anchorBands.map((band) => {
                const isCurrent = intensityLevel >= band.min && intensityLevel <= band.max;
                return (
                  <div
                    key={`${band.min}-${band.max}`}
                    className={`cp-thermo-band${isCurrent ? " is-current" : ""}`}
                  >
                    <div className="cp-row-between">
                      <strong className="cp-tabular-nums">
                        {band.min === band.max ? `${band.min} 分` : `${band.min}–${band.max} 分`}
                      </strong>
                      {isCurrent ? (
                        <span className="cp-thermo-band-current">当前所在档</span>
                      ) : null}
                    </div>
                    <p className="cp-copy-soft cp-meta-tight">{band.label}</p>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        <section className="cp-card cp-stack-sm" aria-labelledby="my-anchors-heading">
          <div className="cp-stack-xs">
            <h2 id="my-anchors-heading" className="cp-card-title">
              我的专属刻度锚点（最多 3 条）
            </h2>
            <p className="cp-help">写下你自己的几分长什么样，比如“8 分：开始反复叹气、语速变快”。</p>
          </div>

          <div className="cp-stack-sm">
            {personalAnchors.length === 0 ? (
              <p className="cp-help">
                还没有写个人锚点，可以先记下你最常出现的 1–2 个体感信号，下次选分时会自动提醒你。
              </p>
            ) : (
              personalAnchors.map((item, idx) => (
                <div key={idx} className="cp-card-soft cp-card-compact cp-stack-sm">
                  <div className="cp-row-between">
                    <label className="cp-row cp-row-tight">
                      <span className="cp-label">刻度</span>
                      <select
                        className="cp-select cp-anchor-select"
                        value={item.level}
                        onChange={(e) => handleUpdateAnchor(idx, { level: Number(e.target.value) })}
                        aria-label={`第 ${idx + 1} 条锚点分数`}
                      >
                        {SCORE_LEVELS.map((lv) => (
                          <option key={lv} value={lv}>
                            {lv} 分{lv === 0 ? "（平静）" : ""}
                          </option>
                        ))}
                      </select>
                    </label>
                    <button
                      type="button"
                      className="cp-btn cp-btn-ghost cp-btn-sm"
                      onClick={() => handleRemoveAnchor(idx)}
                    >
                      移除
                    </button>
                  </div>
                  <input
                    type="text"
                    maxLength={40}
                    className="cp-input"
                    value={item.text}
                    onChange={(e) => handleUpdateAnchor(idx, { text: e.target.value })}
                    placeholder="例如：喉咙发紧，忍不住想提高声音（40 字以内）"
                  />
                </div>
              ))
            )}
          </div>

          {anchorError ? (
            <p className="cp-help cp-copy-danger" role="alert">
              {anchorError}
            </p>
          ) : null}
          {anchorNotice ? (
            <p className="cp-help cp-copy-success" role="status">
              {anchorNotice}
            </p>
          ) : null}

          <div className="cp-row cp-thermo-anchor-actions">
            {canQuickAddCurrentAnchor ? (
              <button
                type="button"
                className="cp-btn cp-btn-tonal cp-btn-sm"
                onClick={() => handleAddAnchorRow(intensityLevel)}
              >
                把当前 {intensityLevel} 分设为我的锚点
              </button>
            ) : personalAnchors.length < 3 ? (
              <button
                type="button"
                className="cp-btn cp-btn-outline cp-btn-sm"
                onClick={() => handleAddAnchorRow()}
              >
                + 添加一条锚点
              </button>
            ) : null}
            <button
              type="button"
              className="cp-btn cp-btn-secondary cp-btn-sm"
              onClick={handleSaveAnchors}
              disabled={anchorSaving}
            >
              {anchorSaving ? "保存中…" : "保存我的刻度"}
            </button>
          </div>
        </section>
      </div>

      {/* Single subtle bottom boundary disclaimer */}
      <p className="cp-boundary-note">
        情绪温度计仅用于自我观察与练习参考，不作好坏评价，也不构成心理诊断或筛查。
      </p>
    </CompanionShell>
  );
}
