// Author: Antigravity | Date: 2026-12-10 | Tool created by Antigravity
// 5 秒分诊页（路由 /h5/triage，Stage 13 · W13-10）：
// 响应式桌面 720px 对称场景 + 移动端单列，免登录可用；
// 常规低紧绷态挂载昼夜自然光影、BreathingCeladonOrb 呼吸引导光环、SpringNumberTicker 与轻声听/可勾选步骤；
// 高紧绷 >= 8 分或安全确认态严格触发零装饰硬锁（零粒子、零光影、仅静默圆环与官方热线直达）；
// 完练后打通「深练这张配套微卡（/companion/training?card_id=...）」与一键记入今日情绪温度。
import React, { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { AppLink, navigate, useLocationState } from "../../router";
import {
  getAuthSessionRevision,
  getToken,
  getUser,
  subscribeAuthSession,
} from "../../services/authState";
import {
  fetchHomePeerCounts,
  fetchTriageClusters,
  NON_MEDICAL_DISCLAIMER,
  postPeerResonance,
  trackH5Event,
  type HomePeerClusterCount,
  type TriageClusterItem,
  type TriageExpandedSceneItem,
  type TriageRecommendedWorkshop,
} from "../../services/domains/h5FlowApi";
import { createIdempotencyKey, DomainApiError } from "../../services/domains/httpClient";
import {
  createEmotionThermometer,
  getPerfectionismState,
  isHighRiskTriggered,
  mergePerfectionismState,
  savePerfectionismState,
  type PerfectionismCloudState,
  type PerfectionismListPatchOps,
  type PerfectionismSnapshot,
} from "../../services/domains/parentCompanionApi";
import {
  CHILD_STAGE_OPTIONS,
  DK09_OFFICIAL_HOTLINES,
  loadSavedChildStage,
  normalizeChildStage,
  saveChildStageLocal,
  type ChildStageId,
} from "../../components/topic/workshopSeriesData";
import {
  InkParticleCanvas,
  InkStampSeal,
  useQuietSafetyMotion,
  type InkParticleCanvasHandle,
  type InkParticleKind,
  type InkParticleOrigin,
} from "../../components/topic/InkWashFx";
import { AmbientCeladonCanvas, resolveCircadianLight } from "../../components/AmbientCeladonCanvas";
import { BreathingCeladonOrb } from "../../components/BreathingCeladonOrb";
import { InkBrushUnderline } from "../../components/CompanionMotionFx";
import { SpringNumberTicker } from "../../components/SpringNumberTicker";
import { copyTextSafely } from "../../components/topic/WritingFeedbackPanel";
import { useGentleSpeech } from "../../components/topic/voiceSpeech";
import "../../styles/companion.css";

const BREATH_SECONDS = 60;
const BREATH_CYCLE = 10; // 4 秒吸气 + 6 秒呼气
const QUICK_TEMP_MARKS = [0, 3, 5, 8, 10] as const;
const CUSTOM_SCENES_MAX = 12;
const CUSTOM_SCENE_MAX_LEN = 40;
const CUSTOM_SCENE_BUDGET_MSG =
  "云端记录已达 64 KB 上限，新内容已暂存本机，可先清理不需要的旧条后再同步。";
const INTERNAL_CODE_RE = /(?:CL|K)-\d+/gi;
const VALID_CLUSTER_IDS = new Set(["CL-01", "CL-02", "CL-03", "CL-04", "CL-05", "CL-06", "CL-07"]);

interface CustomSceneItem {
  id: string;
  label: string;
  cluster_id: string;
  created_at?: string;
}
const SLIDER_COMMIT_KEYS = new Set([
  "ArrowLeft",
  "ArrowRight",
  "ArrowUp",
  "ArrowDown",
  "Home",
  "End",
  "PageUp",
  "PageDown",
  "Enter",
  " ",
  "Spacebar",
]);

const CLUSTER_EMOTION_LABELS: Record<string, string> = {
  "CL-01": "着急",
  "CL-02": "烦躁",
  "CL-03": "烦躁",
  "CL-04": "委屈",
  "CL-05": "担心",
  "CL-06": "疲惫",
  "CL-07": "生气",
};

const TEMP_FEEL_WORDS: readonly string[] = [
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

function tempMoodLabel(value: number): string {
  const clamped = Math.max(0, Math.min(10, Math.round(value)));
  const word = TEMP_FEEL_WORDS[clamped] || "开始绷紧";
  if (clamped >= 8) return `${word}，优先稳住身体`;
  return word;
}

function formatEmpathyLine(raw: string): string {
  return String(raw || "")
    .replace(/很在意他。/g, "很在意孩子。")
    .replace(/到他身上/g, "到孩子身上");
}

function parseColdFallback(raw: string): { title: string; body: string } {
  const cleaned = String(raw || "")
    .trim()
    .replace(/到他身上/g, "到孩子身上")
    .replace(/逼他原谅/g, "逼孩子原谅");
  const match = cleaned.match(/^如果([^：:]+)[：:]\s*(.+)$/);
  if (match) {
    return {
      title: `${match[1]}时的退路`,
      body: match[2],
    };
  }
  return {
    title: "孩子没回应、摆冷脸时的退路",
    body: cleaned,
  };
}

function resolveInitialClusterId(search: string, clusters: readonly TriageClusterItem[]): string {
  const raw = (new URLSearchParams(search).get("cluster") || "").trim().toLowerCase();
  if (!raw) return "";
  const hit = clusters.find(
    (item) => item.library_cluster.toLowerCase() === raw || item.cluster_id.toLowerCase() === raw,
  );
  return hit ? hit.cluster_id : "";
}

function resolveInitialStage(search: string): ChildStageId {
  const raw = new URLSearchParams(search).get("stage");
  return raw ? normalizeChildStage(raw) : loadSavedChildStage();
}

function getClusterStageLabel(cluster: TriageClusterItem, stage: ChildStageId): string {
  return cluster.stage_labels?.[stage] || cluster.stage_labels?.all || cluster.button_label;
}

function getClusterSubScenes(cluster: TriageClusterItem, stage: ChildStageId): readonly string[] {
  const stageList = cluster.sub_scenes?.[stage];
  if (Array.isArray(stageList) && stageList.length > 0) {
    return stageList.slice(0, 3);
  }
  const allList = cluster.sub_scenes?.all;
  return Array.isArray(allList) ? allList.slice(0, 3) : [];
}

function sanitizeSceneLabelText(raw: string): string {
  return String(raw || "")
    .replace(INTERNAL_CODE_RE, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, CUSTOM_SCENE_MAX_LEN);
}

function buildWorkshopBridgeUrl(rw: TriageRecommendedWorkshop, stage: ChildStageId): string {
  const rawWorkshop = String(rw.workshop || "").trim().toLowerCase();
  const rawSub = String(rw.sub_mode || "").trim().toLowerCase();
  let targetWorkshop = rawWorkshop;
  if (rawWorkshop === "prevention") {
    targetWorkshop = rawSub === "handoff" ? "handoff" : "compare";
  } else if (rawWorkshop === "rule" && rawSub === "error") {
    targetWorkshop = "error_layers";
  }
  return `/companion/topic?workshop=${encodeURIComponent(targetWorkshop)}&stage=${encodeURIComponent(stage)}`;
}

function parseCustomScenesFromCloud(raw: unknown): CustomSceneItem[] {
  if (!Array.isArray(raw)) return [];
  const out: CustomSceneItem[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < raw.length; i += 1) {
    const entry = raw[i];
    if (typeof entry === "string") {
      const label = sanitizeSceneLabelText(entry);
      if (!label || seen.has(label)) continue;
      seen.add(label);
      out.push({ id: `cs-str-${i}`, label, cluster_id: "CL-04" });
    } else if (entry && typeof entry === "object" && !Array.isArray(entry)) {
      const obj = entry as Record<string, unknown>;
      const rawLabel = typeof obj.label === "string" ? obj.label : typeof obj.name === "string" ? obj.name : "";
      const label = sanitizeSceneLabelText(rawLabel);
      if (!label || seen.has(label)) continue;
      seen.add(label);
      const rawCid = typeof obj.cluster_id === "string" ? obj.cluster_id.trim() : "";
      const clusterId = VALID_CLUSTER_IDS.has(rawCid) ? rawCid : "CL-04";
      const id =
        typeof obj.id === "string" && obj.id.trim()
          ? obj.id.trim()
          : `cs-obj-${i}-${label.slice(0, 6)}`;
      out.push({
        id,
        label,
        cluster_id: clusterId,
        created_at: typeof obj.created_at === "string" ? obj.created_at : undefined,
      });
    }
    if (out.length >= CUSTOM_SCENES_MAX) break;
  }
  return out;
}

export function H5TriagePage() {
  const location = useLocationState();
  const authSessionRevision = useSyncExternalStore(
    subscribeAuthSession,
    getAuthSessionRevision,
    getAuthSessionRevision,
  );
  const currentUser = useMemo(() => (getToken() ? getUser() : null), [authSessionRevision]);
  const isLoggedInUser = Boolean(currentUser);
  const userId = currentUser?.id || "";

  const [clustersLoading, setClustersLoading] = useState<boolean>(true);
  const [gateClosed, setGateClosed] = useState<boolean>(false);
  const [clusters, setClusters] = useState<TriageClusterItem[]>([]);
  const [expandedScenes, setExpandedScenes] = useState<TriageExpandedSceneItem[]>([]);
  const [peerCounts, setPeerCounts] = useState<Record<string, HomePeerClusterCount>>({});
  const [disclaimer, setDisclaimer] = useState(NON_MEDICAL_DISCLAIMER);
  const [stage, setStage] = useState<ChildStageId>(() => resolveInitialStage(location.search));
  const [selectedClusterId, setSelectedClusterId] = useState<string>("");
  const [selectedSubScene, setSelectedSubScene] = useState<string>("");
  const [selectedExpandedSceneId, setSelectedExpandedSceneId] = useState<string>("");
  const [selectedCustomSceneId, setSelectedCustomSceneId] = useState<string>("");
  const [moreScenesOpen, setMoreScenesOpen] = useState<boolean>(false);

  // 云端自定义场景（<=40 字，上限 12 条，乐观锁增量合并，绝不覆盖其他 21 键）
  const [customScenes, setCustomScenes] = useState<CustomSceneItem[]>([]);
  const [customInput, setCustomInput] = useState<string>("");
  const [customBindClusterId, setCustomBindClusterId] = useState<string>("CL-01");
  const [customSaving, setCustomSaving] = useState<boolean>(false);
  const [customError, setCustomError] = useState<string>("");
  const [customNotice, setCustomNotice] = useState<string>("");
  const cloudSnapRef = useRef<PerfectionismSnapshot | null>(null);

  const [temperature, setTemperature] = useState<number>(5);
  const [tempCommitted, setTempCommitted] = useState<boolean>(false);
  const [editingInput, setEditingInput] = useState<boolean>(false);
  const [safetyConfirmOpen, setSafetyConfirmOpen] = useState<boolean>(false);
  const [groundingForced, setGroundingForced] = useState<boolean>(false);
  const [serverSafetyLock, setServerSafetyLock] = useState<boolean>(false);
  const [serverSafeMessage, setServerSafeMessage] = useState<string>("");
  const [receiptPracticeAvailable, setReceiptPracticeAvailable] = useState<boolean | null>(null);

  // 60 秒呼吸引导圆环（4 秒吸气 / 6 秒呼气）
  const [breathRunning, setBreathRunning] = useState<boolean>(false);
  const [breathLeft, setBreathLeft] = useState<number>(BREATH_SECONDS);

  // 可轻轻勾选的 3 步微动作、冷脸退路复制、轻声听与宣纸触感状态
  const [checkedStepIndices, setCheckedStepIndices] = useState<number[]>([]);
  const [coldCopied, setColdCopied] = useState<boolean>(false);
  const [stageShiftTick, setStageShiftTick] = useState<number>(0);
  const [lastSavedCustomId, setLastSavedCustomId] = useState<string>("");

  // 单向“我也是”共鸣、完练状态与一键记入情绪温度
  const [resonanceBusy, setResonanceBusy] = useState<boolean>(false);
  const [resonanceMessage, setResonanceMessage] = useState<string>("");
  const [practiceDone, setPracticeDone] = useState<boolean>(false);
  const [thermoBusy, setThermoBusy] = useState<boolean>(false);
  const [thermoSaved, setThermoSaved] = useState<boolean>(false);
  const [thermoReceiptText, setThermoReceiptText] = useState<string>("");
  const [thermoError, setThermoError] = useState<string>("");
  const [focusScrollNonce, setFocusScrollNonce] = useState<number>(0);
  const trackedTriageRef = useRef<string>("");
  const initialSearchRef = useRef<string>(location.search);
  const step1CardRef = useRef<HTMLElement | null>(null);
  const customFormRef = useRef<HTMLFormElement | null>(null);
  const step1InkRef = useRef<InkParticleCanvasHandle | null>(null);
  const resultInkRef = useRef<InkParticleCanvasHandle | null>(null);
  const safetyConfirmRef = useRef<HTMLElement | null>(null);
  const resultCardRef = useRef<HTMLElement | null>(null);
  const circadian = useMemo(() => resolveCircadianLight(), []);
  const speech = useGentleSpeech();
  const { stop: stopSpeech } = speech;

  useEffect(() => {
    void trackH5Event("landing_view", { target_type: "page", target_id: "h5_triage" });
    let active = true;
    setClustersLoading(true);
    fetchTriageClusters()
      .then((res) => {
        if (!active) return;
        setDisclaimer(res.non_medical_disclaimer || NON_MEDICAL_DISCLAIMER);
        if (res.gate_closed || res.scene_clusters.length === 0) {
          setGateClosed(true);
          setClusters([]);
          setExpandedScenes([]);
          setSelectedClusterId("");
          setClustersLoading(false);
          return;
        }
        setGateClosed(false);
        setClusters(res.scene_clusters);
        setExpandedScenes(Array.isArray(res.expanded_scenes) ? res.expanded_scenes : []);
        const initCid = resolveInitialClusterId(initialSearchRef.current, res.scene_clusters);
        if (initCid) {
          setSelectedClusterId((prev) => prev || initCid);
          setCustomBindClusterId(initCid);
        }
        setClustersLoading(false);
      })
      .catch(() => {
        if (!active) return;
        setClustersLoading(false);
      });
    fetchHomePeerCounts()
      .then((counts) => {
        if (active) setPeerCounts(counts);
      })
      .catch(() => {});
    return () => {
      active = false;
      stopSpeech();
    };
  }, [stopSpeech]);

  // 登录家长加载云端 custom_scenes（只读回显，绝不覆盖其他 21 键）
  useEffect(() => {
    if (!userId) {
      cloudSnapRef.current = null;
      setCustomScenes([]);
      setSelectedCustomSceneId("");
      setCustomError("");
      setCustomNotice("");
      return;
    }
    let active = true;
    getPerfectionismState()
      .then((snap) => {
        if (!active) return;
        cloudSnapRef.current = snap;
        setCustomScenes(parseCustomScenesFromCloud(snap.state?.custom_scenes));
      })
      .catch(() => {
        // 离线静默忽略，不影响分诊主流程
      });
    return () => {
      active = false;
    };
  }, [userId]);

  useEffect(() => {
    if (!breathRunning) return;
    const timer = window.setInterval(() => {
      setBreathLeft((prev) => Math.max(0, prev - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [breathRunning]);

  useEffect(() => {
    if (breathRunning && breathLeft <= 0) {
      setBreathRunning(false);
    }
  }, [breathRunning, breathLeft]);

  useEffect(() => {
    if (focusScrollNonce === 0 || typeof window === "undefined") return;
    const rafId = window.requestAnimationFrame(() => {
      const target = safetyConfirmOpen ? safetyConfirmRef.current : resultCardRef.current;
      if (!target) return;
      const prefersReduced =
        typeof window.matchMedia === "function" &&
        window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      target.scrollIntoView({
        behavior: prefersReduced ? "auto" : "smooth",
        block: "nearest",
      });
    });
    return () => window.cancelAnimationFrame(rafId);
  }, [focusScrollNonce, safetyConfirmOpen, tempCommitted]);

  const selectedCluster = useMemo(
    () => clusters.find((item) => item.cluster_id === selectedClusterId) || null,
    [clusters, selectedClusterId],
  );

  const selectedExpandedScene = useMemo(
    () =>
      selectedExpandedSceneId
        ? expandedScenes.find((item) => item.id === selectedExpandedSceneId) || null
        : null,
    [expandedScenes, selectedExpandedSceneId],
  );

  const selectedCustomScene = useMemo(
    () =>
      selectedCustomSceneId
        ? customScenes.find((item) => item.id === selectedCustomSceneId) || null
        : null,
    [customScenes, selectedCustomSceneId],
  );

  const stageExpandedScenes = useMemo(() => {
    if (stage === "all") return expandedScenes;
    return expandedScenes.filter((item) => item.stages.includes(stage) || item.stages.includes("all"));
  }, [expandedScenes, stage]);

  const activeSubScenes = useMemo(
    () => (selectedCluster ? getClusterSubScenes(selectedCluster, stage) : []),
    [selectedCluster, stage],
  );

  const activeSceneLabel = useMemo(() => {
    if (selectedCustomScene) return sanitizeSceneLabelText(selectedCustomScene.label);
    if (selectedExpandedScene) return sanitizeSceneLabelText(selectedExpandedScene.label);
    if (selectedSubScene) return sanitizeSceneLabelText(selectedSubScene);
    if (selectedCluster) return sanitizeSceneLabelText(getClusterStageLabel(selectedCluster, stage));
    return "";
  }, [selectedCustomScene, selectedExpandedScene, selectedSubScene, selectedCluster, stage]);

  const activeRecommendedWorkshop = useMemo<TriageRecommendedWorkshop | null>(() => {
    if (selectedExpandedScene?.recommended_workshop) return selectedExpandedScene.recommended_workshop;
    return selectedCluster?.recommended_workshop || null;
  }, [selectedExpandedScene, selectedCluster]);

  const isServerPracticeBlocked = Boolean(serverSafetyLock || receiptPracticeAvailable === false);
  const isFormCollapsed = Boolean(selectedCluster && tempCommitted && !editingInput);
  const isHighTension = tempCommitted && (temperature >= 8 || groundingForced || isServerPracticeBlocked);
  const isQuietSafetyMode = Boolean(
    gateClosed || isHighTension || safetyConfirmOpen || temperature >= 8 || isServerPracticeBlocked,
  );
  const { isQuietLocked } = useQuietSafetyMotion(isQuietSafetyMode, temperature);
  const isSelfBlameHigh = Boolean(selectedCluster && selectedCluster.cluster_id === "CL-07" && temperature >= 8);
  const selectedPeerCount = selectedCluster ? peerCounts[selectedCluster.cluster_id] : null;
  const sceneEmotionLabel = selectedCluster
    ? CLUSTER_EMOTION_LABELS[selectedCluster.cluster_id] || "紧绷"
    : "紧绷";

  const canShowWorkshopBridge = Boolean(
    activeRecommendedWorkshop &&
      !isHighTension &&
      !isQuietSafetyMode &&
      !isServerPracticeBlocked &&
      !isSelfBlameHigh &&
      temperature >= 0 &&
      temperature <= 7,
  );

  const activeCardId = useMemo(() => {
    if (!selectedCluster) return "";
    if (isHighTension) return selectedCluster.routes_by_temperature["8_to_10_high"].primary_card_id;
    if (selectedExpandedScene?.card_id) return selectedExpandedScene.card_id;
    if (temperature <= 3) return selectedCluster.routes_by_temperature["0_to_3_low"].primary_card_id;
    return selectedCluster.routes_by_temperature["4_to_7_mid"].primary_card_id;
  }, [selectedCluster, selectedExpandedScene, isHighTension, temperature]);

  const activeSteps = useMemo(() => {
    if (!selectedCluster) return [];
    return isHighTension ? selectedCluster.grounding_steps : selectedCluster.steps;
  }, [selectedCluster, isHighTension]);

  const coldFallback = useMemo(
    () => (selectedCluster ? parseColdFallback(selectedCluster.cold_fallback) : null),
    [selectedCluster],
  );

  const breathCompleted = !breathRunning && breathLeft === 0;
  const elapsedBreath = BREATH_SECONDS - breathLeft;
  const phaseSec = elapsedBreath % BREATH_CYCLE;
  const isInhale = phaseSec < 4;
  const phaseRemain = isInhale ? 4 - phaseSec : BREATH_CYCLE - phaseSec;
  const breathOrbStateClass = breathRunning
    ? isInhale
      ? " is-inhale"
      : " is-exhale"
    : breathCompleted
      ? " is-done"
      : "";
  const breathOrbCaption = breathRunning
    ? isInhale
      ? "慢慢吸气"
      : "缓慢呼气"
    : breathCompleted
      ? "已完成"
      : "4吸 6呼";
  const breathOrbDigit = breathRunning ? `${phaseRemain}s` : `${breathLeft}s`;
  const breathPhaseText = breathRunning
    ? isInhale
      ? `跟着圆环慢慢吸气（${phaseRemain} 秒）`
      : `跟着圆环轻轻呼气（${phaseRemain} 秒）`
    : breathCompleted
      ? "已完成 60 秒呼气，肩膀可以放下来一点"
      : "吸气 4 秒，缓慢呼气 6 秒";

  function triggerInkOnCard(
    container: HTMLElement | null,
    inkHandle: InkParticleCanvasHandle | null,
    kind: InkParticleKind,
    targetEl?: HTMLElement | null,
    fallbackOrigin: InkParticleOrigin = { x: 0.5, y: 0.42 },
  ) {
    if (isQuietLocked || isQuietSafetyMode || temperature >= 8 || !inkHandle) return;
    let origin: InkParticleOrigin = fallbackOrigin;
    if (container && targetEl) {
      const cRect = container.getBoundingClientRect();
      const tRect = targetEl.getBoundingClientRect();
      if (cRect.width > 0 && cRect.height > 0) {
        origin = {
          x: Math.max(0.08, Math.min(0.92, (tRect.left + tRect.width / 2 - cRect.left) / cRect.width)),
          y: Math.max(0.08, Math.min(0.92, (tRect.top + tRect.height / 2 - cRect.top) / cRect.height)),
        };
      }
    }
    inkHandle.trigger({ kind, origin });
  }

  function handleChangeStage(nextStage: ChildStageId, targetEl?: HTMLElement | null) {
    setStage(nextStage);
    saveChildStageLocal(nextStage);
    setSelectedSubScene("");
    setStageShiftTick((prev) => prev + 1);
    if (selectedExpandedSceneId) {
      const hit = expandedScenes.find((item) => item.id === selectedExpandedSceneId);
      if (hit && nextStage !== "all" && !hit.stages.includes(nextStage) && !hit.stages.includes("all")) {
        setSelectedExpandedSceneId("");
      }
    }
    triggerInkOnCard(step1CardRef.current, step1InkRef.current, "ink-bloom", targetEl, { x: 0.65, y: 0.14 });
  }

  function resetSelectionTriageProgress() {
    stopSpeech();
    setTempCommitted(false);
    setEditingInput(false);
    setSafetyConfirmOpen(false);
    setGroundingForced(false);
    setPracticeDone(false);
    setCheckedStepIndices([]);
    setColdCopied(false);
    setResonanceMessage("");
    setThermoSaved(false);
    setThermoReceiptText("");
    setThermoError("");
    setBreathRunning(false);
    setBreathLeft(BREATH_SECONDS);
  }

  function handleSelectCluster(clusterId: string, targetEl?: HTMLElement | null) {
    resetSelectionTriageProgress();
    setSelectedClusterId(clusterId);
    setCustomBindClusterId(clusterId);
    setSelectedSubScene("");
    setSelectedExpandedSceneId("");
    setSelectedCustomSceneId("");
    setStageShiftTick((prev) => prev + 1);
    triggerInkOnCard(step1CardRef.current, step1InkRef.current, "ink-bloom", targetEl);
  }

  function handleSelectSubScene(subLabel: string, targetEl?: HTMLElement | null) {
    setSelectedExpandedSceneId("");
    setSelectedCustomSceneId("");
    setSelectedSubScene((prev) => (prev === subLabel ? "" : subLabel));
    triggerInkOnCard(step1CardRef.current, step1InkRef.current, "ink-bloom", targetEl, { x: 0.45, y: 0.72 });
  }

  function handleSelectExpandedScene(scene: TriageExpandedSceneItem, targetEl?: HTMLElement | null) {
    resetSelectionTriageProgress();
    setSelectedClusterId(scene.cluster_id);
    setCustomBindClusterId(scene.cluster_id);
    setSelectedSubScene("");
    setSelectedCustomSceneId("");
    setSelectedExpandedSceneId(scene.id);
    setStageShiftTick((prev) => prev + 1);
    triggerInkOnCard(step1CardRef.current, step1InkRef.current, "ink-bloom", targetEl, { x: 0.5, y: 0.72 });
  }

  function handleSelectCustomScene(scene: CustomSceneItem, targetEl?: HTMLElement | null) {
    resetSelectionTriageProgress();
    setSelectedClusterId(scene.cluster_id);
    setCustomBindClusterId(scene.cluster_id);
    setSelectedSubScene("");
    setSelectedExpandedSceneId("");
    setSelectedCustomSceneId(scene.id);
    setStageShiftTick((prev) => prev + 1);
    triggerInkOnCard(step1CardRef.current, step1InkRef.current, "ink-bloom", targetEl, { x: 0.5, y: 0.78 });
  }

  function applyCustomSceneOpsLocally(
    current: Array<Record<string, unknown> | string>,
    ops: PerfectionismListPatchOps,
  ): Array<Record<string, unknown> | string> {
    const updates = new Map<string | number, Record<string, unknown> | null>();
    for (const item of ops.upsert || []) {
      updates.set(item.id, item);
    }
    for (const id of ops.remove_ids || []) {
      if (!updates.has(id)) updates.set(id, null);
    }
    const removePlain = new Set((ops.remove || []).map((item) => JSON.stringify(item)));
    const addPlain: Array<Record<string, unknown> | string> = [];
    const seenAdd = new Set<string>();
    for (const item of ops.add || []) {
      const tok = JSON.stringify(item);
      if (!removePlain.has(tok) && !seenAdd.has(tok)) {
        seenAdd.add(tok);
        addPlain.push(item);
      }
    }
    const out: Array<Record<string, unknown> | string> = [];
    const seenIds = new Set<string | number>();
    for (const entry of current) {
      if (entry && typeof entry === "object" && !Array.isArray(entry)) {
        const rawId = (entry as Record<string, unknown>).id;
        const validId =
          (typeof rawId === "string" && rawId.trim().length > 0) ||
          (typeof rawId === "number" && Number.isSafeInteger(rawId));
        if (validId && updates.has(rawId as string | number)) {
          const key = rawId as string | number;
          if (seenIds.has(key)) continue;
          seenIds.add(key);
          const nextItem = updates.get(key);
          if (nextItem) out.push({ ...entry, ...nextItem });
          continue;
        }
      }
      if (removePlain.size > 0 || addPlain.length > 0) {
        const tok = JSON.stringify(entry);
        if (removePlain.has(tok)) continue;
        const dupIdx = addPlain.findIndex((item) => JSON.stringify(item) === tok);
        if (dupIdx >= 0) addPlain.splice(dupIdx, 1);
      }
      out.push(entry);
    }
    for (const [id, item] of updates.entries()) {
      if (!seenIds.has(id) && item) out.push(item);
    }
    out.push(...addPlain);
    return out;
  }

  async function commitCustomScenesToCloud(
    buildOps: (existing: Array<Record<string, unknown> | string>) => {
      ops: PerfectionismListPatchOps | null;
      fallbackNext: Array<Record<string, unknown> | string>;
    },
  ): Promise<PerfectionismSnapshot> {
    const capturedUserId = userId;
    const capturedRevision = authSessionRevision;
    const isSameSession = () =>
      getAuthSessionRevision() === capturedRevision &&
      (getToken() ? getUser()?.id || "" : "") === capturedUserId;

    let baseSnap = cloudSnapRef.current;
    if (!baseSnap) {
      baseSnap = await getPerfectionismState();
      if (!isSameSession()) throw new Error("登录状态已变更，请重新操作。");
      cloudSnapRef.current = baseSnap;
    }
    let attemptState = baseSnap.state;
    let attemptVersion = baseSnap.version;
    for (let attempt = 0; attempt < 4; attempt += 1) {
      if (!isSameSession()) throw new Error("登录状态已变更，请重新操作。");
      const currentList = Array.isArray(attemptState.custom_scenes) ? attemptState.custom_scenes : [];
      const { ops, fallbackNext } = buildOps(currentList);
      if (!ops) {
        const noopSnap: PerfectionismSnapshot = { state: attemptState, version: attemptVersion };
        cloudSnapRef.current = noopSnap;
        return noopSnap;
      }

      const idempotencyKey = createIdempotencyKey("triage-cs");
      let rebased = false;
      for (let busyAttempt = 0; busyAttempt < 3; busyAttempt += 1) {
        try {
          const receipt = await mergePerfectionismState(
            {
              expected_version: attemptVersion,
              patch: { custom_scenes: ops },
            },
            idempotencyKey,
          );
          if (!isSameSession()) throw new Error("登录状态已变更，请重新操作。");
          const nextScenes = applyCustomSceneOpsLocally(currentList, ops);
          const mergedSnap: PerfectionismSnapshot = {
            state: { ...attemptState, custom_scenes: nextScenes },
            version: Math.max(0, Math.floor(receipt.version) || attemptVersion + 1),
            ...(receipt.risk_level ? { risk_level: receipt.risk_level } : {}),
            ...(receipt.safe_response ? { safe_response: receipt.safe_response } : {}),
            ...(receipt.risk_assessment ? { risk_assessment: receipt.risk_assessment } : {}),
          };
          cloudSnapRef.current = mergedSnap;
          return mergedSnap;
        } catch (err) {
          if (!isSameSession()) throw new Error("登录状态已变更，请重新操作。");
          if (err instanceof DomainApiError) {
            // 503 state_busy: 复用同一 Idempotency-Key 短退避重试，严禁降级 POST
            if (err.status === 503 && err.code === "state_busy") {
              if (busyAttempt < 2) {
                await new Promise((resolve) => window.setTimeout(resolve, 120 * (busyAttempt + 1)));
                continue;
              }
              throw err;
            }
            // 413 state_budget_exceeded: 严禁降级 POST，严禁截断历史记录
            if (err.status === 413 || err.code === "state_budget_exceeded" || err.code === "payload_too_large") {
              throw new Error(CUSTOM_SCENE_BUDGET_MSG);
            }
            // 409 idempotency_conflict: 严禁降级 POST
            if (err.status === 409 && err.code === "idempotency_conflict") {
              throw new Error("这条同步请求状态已变化，请刷新后再试。");
            }
            // 409 version_conflict: 用最新服务端状态重基，下一轮生成新的 Idempotency-Key
            if (err.status === 409) {
              const details = err.details as Partial<PerfectionismSnapshot> | undefined;
              if (details?.state && typeof details.version === "number") {
                attemptState = details.state;
                attemptVersion = details.version;
                cloudSnapRef.current = { state: details.state, version: details.version };
                rebased = true;
                break;
              }
              const fresh = await getPerfectionismState();
              if (!isSameSession()) throw new Error("登录状态已变更，请重新操作。");
              attemptState = fresh.state;
              attemptVersion = fresh.version;
              cloudSnapRef.current = fresh;
              rebased = true;
              break;
            }
            // 仅当服务端明确返回 404 或 405 时降级旧版 POST /api/perfectionism/state
            if (err.status === 404 || err.status === 405) {
              const mergedPayload: PerfectionismCloudState = {
                ...attemptState,
                custom_scenes: fallbackNext,
              };
              try {
                const saved = await savePerfectionismState(mergedPayload, attemptVersion);
                if (!isSameSession()) throw new Error("登录状态已变更，请重新操作。");
                cloudSnapRef.current = saved;
                return saved;
              } catch (postErr) {
                if (
                  postErr instanceof DomainApiError &&
                  (postErr.status === 413 || postErr.code === "state_budget_exceeded" || postErr.code === "payload_too_large")
                ) {
                  throw new Error(CUSTOM_SCENE_BUDGET_MSG);
                }
                if (postErr instanceof DomainApiError && postErr.status === 409) {
                  const details = postErr.details as Partial<PerfectionismSnapshot> | undefined;
                  if (details?.state && typeof details.version === "number") {
                    attemptState = details.state;
                    attemptVersion = details.version;
                    cloudSnapRef.current = { state: details.state, version: details.version };
                    rebased = true;
                    break;
                  }
                }
                throw postErr;
              }
            }
          }
          throw err;
        }
      }
      if (!rebased) break;
    }
    throw new Error("云端保存冲突，请稍后重试。");
  }

  async function handleAddCustomScene(event: React.FormEvent) {
    event.preventDefault();
    if (!isLoggedInUser || customSaving) return;
    setCustomError("");
    setCustomNotice("");
    const raw = customInput.trim();
    if (!raw) {
      setCustomError("先写一句你家常卡壳的画面，最多 40 字。");
      return;
    }
    if (/(?:CL|K)-\d+/i.test(raw)) {
      setCustomError("请直接填写中文场景描述，不要输入编号代码。");
      return;
    }
    const cleanLabel = raw.slice(0, CUSTOM_SCENE_MAX_LEN);
    if (customScenes.some((item) => item.label === cleanLabel)) {
      setCustomError("这条自定义画面已经保存过了，直接点选即可。");
      return;
    }
    if (customScenes.length >= CUSTOM_SCENES_MAX) {
      setCustomError("已达到 12 条自定义画面上限，可先删掉不常用的一条再添加。");
      return;
    }
    const bindCid = VALID_CLUSTER_IDS.has(customBindClusterId)
      ? customBindClusterId
      : selectedClusterId && VALID_CLUSTER_IDS.has(selectedClusterId)
        ? selectedClusterId
        : "CL-01";
    const newId = `cs_${Date.now().toString(36)}`;
    const newRecord: Record<string, unknown> & { id: string } = {
      id: newId,
      label: cleanLabel,
      cluster_id: bindCid,
      created_at: new Date().toISOString(),
    };
    setCustomSaving(true);
    try {
      const saved = await commitCustomScenesToCloud((existing) => {
        const removeIds: Array<string | number> = [];
        const removePlain: Array<Record<string, unknown> | string> = [];
        const kept: Array<Record<string, unknown> | string> = [];
        for (const entry of existing) {
          if (typeof entry === "string") {
            if (sanitizeSceneLabelText(entry) === cleanLabel) {
              removePlain.push(entry);
            } else {
              kept.push(entry);
            }
          } else if (entry && typeof entry === "object" && !Array.isArray(entry)) {
            const obj = entry as Record<string, unknown>;
            const labelMatch = sanitizeSceneLabelText(String(obj.label || obj.name || "")) === cleanLabel;
            if (labelMatch) {
              const rawId = obj.id;
              const validId =
                (typeof rawId === "string" && rawId.trim().length > 0) ||
                (typeof rawId === "number" && Number.isSafeInteger(rawId));
              if (validId && rawId !== newId) {
                removeIds.push(rawId as string | number);
              } else if (!("id" in obj)) {
                removePlain.push(obj);
              }
            } else {
              kept.push(obj);
            }
          }
        }
        if (kept.length >= CUSTOM_SCENES_MAX) {
          throw new Error("已达到 12 条自定义画面上限，可先删掉不常用的一条再添加。");
        }
        const ops: PerfectionismListPatchOps = {
          upsert: [newRecord],
          ...(removeIds.length > 0 ? { remove_ids: removeIds } : {}),
          ...(removePlain.length > 0 ? { remove: removePlain } : {}),
        };
        return {
          ops,
          fallbackNext: [newRecord, ...kept],
        };
      });
      const parsed = parseCustomScenesFromCloud(saved.state?.custom_scenes);
      setCustomScenes(parsed);
      setCustomInput("");
      if (saved.risk_level === "high" || isHighRiskTriggered(saved) || Boolean(saved.safe_response)) {
        stopSpeech();
        setServerSafetyLock(true);
        setReceiptPracticeAvailable(false);
        setServerSafeMessage(
          saved.safe_response ||
            saved.risk_assessment?.safe_response ||
            "刚才写下的内容包含需要优先关注安全的线索，先暂停常规练习，把现实里的安全放在第一位。",
        );
        return;
      }
      const inserted = parsed.find((item) => item.label === cleanLabel);
      if (inserted) {
        setLastSavedCustomId(inserted.id);
        handleSelectCustomScene(inserted);
      }
      setCustomNotice("已同步保存到你的常用画面，跨设备可用。");
      triggerInkOnCard(
        step1CardRef.current,
        step1InkRef.current,
        "celadon-spark",
        customFormRef.current,
        { x: 0.72, y: 0.84 },
      );
    } catch (err: unknown) {
      setCustomError(err instanceof Error ? err.message : "暂时未能同步保存这条画面，请稍后重试。");
    } finally {
      setCustomSaving(false);
    }
  }

  async function handleRemoveCustomScene(scene: CustomSceneItem) {
    if (!isLoggedInUser || customSaving) return;
    setCustomError("");
    setCustomNotice("");
    setCustomSaving(true);
    try {
      const saved = await commitCustomScenesToCloud((existing) => {
        const removeIds: Array<string | number> = [];
        const removePlain: Array<Record<string, unknown> | string> = [];
        const kept: Array<Record<string, unknown> | string> = [];
        for (const entry of existing) {
          if (typeof entry === "string") {
            if (sanitizeSceneLabelText(entry) === scene.label) {
              removePlain.push(entry);
            } else {
              kept.push(entry);
            }
          } else if (entry && typeof entry === "object" && !Array.isArray(entry)) {
            const obj = entry as Record<string, unknown>;
            const idMatch = typeof obj.id === "string" && obj.id === scene.id;
            const labelMatch = sanitizeSceneLabelText(String(obj.label || obj.name || "")) === scene.label;
            if (idMatch || labelMatch) {
              const rawId = obj.id;
              const validId =
                (typeof rawId === "string" && rawId.trim().length > 0) ||
                (typeof rawId === "number" && Number.isSafeInteger(rawId));
              if (validId) {
                removeIds.push(rawId as string | number);
              } else if (!("id" in obj)) {
                removePlain.push(obj);
              }
            } else {
              kept.push(obj);
            }
          }
        }
        const ops: PerfectionismListPatchOps | null =
          removeIds.length > 0 || removePlain.length > 0
            ? {
                ...(removeIds.length > 0 ? { remove_ids: removeIds } : {}),
                ...(removePlain.length > 0 ? { remove: removePlain } : {}),
              }
            : null;
        return {
          ops,
          fallbackNext: kept,
        };
      });
      setCustomScenes(parseCustomScenesFromCloud(saved.state?.custom_scenes));
      if (selectedCustomSceneId === scene.id) {
        setSelectedCustomSceneId("");
      }
    } catch (err: unknown) {
      setCustomError(err instanceof Error ? err.message : "这条自定义画面暂时未能移除，请稍后再试。");
    } finally {
      setCustomSaving(false);
    }
  }

  function commitTemperature(nextVal: number) {
    if (!selectedCluster) return;
    stopSpeech();
    setTemperature(nextVal);
    setTempCommitted(true);
    setEditingInput(false);
    setPracticeDone(false);
    setCheckedStepIndices([]);
    setColdCopied(false);
    setThermoSaved(false);
    setThermoError("");
    const dedupeKey = `${selectedCluster.cluster_id}:${nextVal}`;
    if (trackedTriageRef.current !== dedupeKey) {
      trackedTriageRef.current = dedupeKey;
      void trackH5Event("triage_complete", {
        target_type: "cluster",
        target_id: selectedCluster.cluster_id,
        status: "completed",
      });
    }
    if (selectedCluster.cluster_id === "CL-07" && nextVal >= 8) {
      setSafetyConfirmOpen(true);
      setGroundingForced(true);
    } else {
      setSafetyConfirmOpen(false);
      setGroundingForced(nextVal >= 8);
    }
    setFocusScrollNonce((prev) => prev + 1);
  }

  function handleReopenForm() {
    stopSpeech();
    setEditingInput(true);
    setSafetyConfirmOpen(false);
  }

  function toggleStepCheck(idx: number) {
    setCheckedStepIndices((prev) =>
      prev.includes(idx) ? prev.filter((item) => item !== idx) : [...prev, idx],
    );
  }

  function handleSpeakResultCard() {
    if (!selectedCluster) return;
    const clipId = `h5-triage-${selectedCluster.cluster_id}-${isHighTension ? "ground" : "micro"}`;
    if (speech.isPlaying && speech.activeClipId === clipId) {
      speech.togglePause();
      return;
    }
    const headline = isHighTension ? selectedCluster.grounding_title : selectedCluster.micro_title;
    const parts = [
      formatEmpathyLine(selectedCluster.normalize_line),
      headline,
      ...activeSteps.map((s, idx) => `第${idx + 1}步，${s}`),
      !isHighTension && coldFallback ? `${coldFallback.title}：${coldFallback.body}` : "",
    ].filter(Boolean);
    speech.speak(parts.join("。"), {
      clipId,
      rate: 0.88,
      volume: 0.9,
      pitch: 1.0,
    });
  }

  async function handleCopyColdFallback() {
    if (!coldFallback) return;
    const ok = await copyTextSafely(coldFallback.body);
    if (!ok) return;
    setColdCopied(true);
    window.setTimeout(() => setColdCopied(false), 2200);
  }

  async function handlePeerResonance() {
    if (!selectedCluster || resonanceBusy) return;
    setResonanceBusy(true);
    try {
      const res = await postPeerResonance(selectedCluster.cluster_id);
      setResonanceMessage(res.message);
    } catch {
      setResonanceMessage("已在本机记下这一刻的共鸣，很多家长也曾经历过同样的时刻。");
    } finally {
      setResonanceBusy(false);
    }
  }

  function handleCompletePractice() {
    setPracticeDone(true);
    setBreathRunning(false);
    if (!isQuietLocked && !isQuietSafetyMode) {
      resultInkRef.current?.trigger({ kind: "celadon-spark", origin: { x: 0.5, y: 0.62 } });
    }
    void trackH5Event("micro_practice_done", {
      target_type: "card",
      target_id: activeCardId || "grounding",
      status: "completed",
    });
  }

  async function handleSaveToThermometer() {
    if (!selectedCluster || !isLoggedInUser || thermoBusy || thermoSaved) return;
    setThermoBusy(true);
    setThermoError("");
    const safeSceneLabel = activeSceneLabel || sanitizeSceneLabelText(getClusterStageLabel(selectedCluster, stage));
    try {
      const record = await createEmotionThermometer({
        intensity_level: temperature,
        emotion_label: sceneEmotionLabel,
        scene_label: safeSceneLabel || undefined,
        brief_text: `5 秒分诊：${safeSceneLabel || selectedCluster.button_label}（完成${isHighTension ? "60 秒躯体落地" : "3 分钟微动作"}）`.slice(0, 200),
        scene_cluster: selectedCluster.cluster_id,
      });
      setThermoSaved(true);
      const seqToday = record.receipt?.sequence_today;
      setThermoReceiptText(
        seqToday
          ? `已记入今日第 ${seqToday} 次情绪温度（${temperature} 分${temperature === 0 ? "，平静" : ""}，${sceneEmotionLabel}）。`
          : `已记入今日情绪温度（${temperature} 分${temperature === 0 ? "，平静" : ""}，${sceneEmotionLabel}）。`,
      );
      const practiceAllowed = record.receipt?.practice_available;
      if (typeof practiceAllowed === "boolean") {
        setReceiptPracticeAvailable(practiceAllowed);
      }
      const triggeredSafetyLock = Boolean(
        record.risk_level === "high" ||
          isHighRiskTriggered(record) ||
          practiceAllowed === false ||
          Boolean(record.safe_response),
      );
      if (triggeredSafetyLock) {
        stopSpeech();
        setBreathRunning(false);
        setServerSafetyLock(true);
        setGroundingForced(true);
        setServerSafeMessage(
          record.safe_response ||
            record.risk_assessment?.safe_response ||
            "当前状态需要先把现实里的安全放在第一位，已为你暂停常规练习推荐。官方求助热线 24 小时可拨打，无需登录。",
        );
      } else if (temperature >= 8) {
        setGroundingForced(true);
      } else if (!isQuietLocked) {
        resultInkRef.current?.trigger({ kind: "warm-seal", origin: { x: 0.5, y: 0.72 } });
      }
    } catch {
      setThermoError("暂时没能记入今日情绪温度，可稍后重试或直接前往情绪温度计记录。");
    } finally {
      setThermoBusy(false);
    }
  }

  function renderWorkshopBridgeSlip() {
    if (!canShowWorkshopBridge || !activeRecommendedWorkshop) return null;
    const bridgeUrl = buildWorkshopBridgeUrl(activeRecommendedWorkshop, stage);
    const stageLabelText =
      CHILD_STAGE_OPTIONS.find((item) => item.id === stage)?.shortLabel || "通用";
    return (
      <AppLink className="s17-triage-workshop-slip" to={bridgeUrl}>
        <div className="s17-triage-workshop-main">
          <span className="s17-triage-workshop-kicker">
            延续这一步（{stageLabelText}学段，约 3 分钟）
          </span>
          <strong className="s17-triage-workshop-title">
            想再松动一步：去「{activeRecommendedWorkshop.label}」花 3 分钟
          </strong>
          <span className="s17-triage-workshop-hint">
            先稳住眼下这一幕，再在宣纸小工坊里把卡住的念头轻轻松动一格。
          </span>
        </div>
        <div className="s17-triage-workshop-side">
          <InkStampSeal
            label="3分钟"
            tone="celadon"
            size="sm"
            quietSafetyMode={isQuietSafetyMode}
            currentTension={temperature}
          />
          <span className="s17-triage-workshop-go" aria-hidden="true">
            前往工坊 →
          </span>
        </div>
      </AppLink>
    );
  }

  return (
    <div
      className={`h5-shell h5-shell--triage${isQuietSafetyMode ? " s17-triage-quiet-lock" : ""}`}
      data-quiet-safety={isQuietLocked ? "true" : undefined}
    >
      {!isQuietSafetyMode && !isQuietLocked ? (
        <AmbientCeladonCanvas
          moodTone={temperature <= 3 ? "calm" : "warm"}
          circadian={circadian}
          className="h5-ambient-bg"
        />
      ) : null}
      <div className="h5-frame">
        <header className="h5-topbar">
          <AppLink className="h5-back-link" to="/">
            ← 返回首页
          </AppLink>
          <span className="h5-brand-pill">心安处</span>
          <AppLink className="h5-risk-link" to="/emergency">
            紧急求助
          </AppLink>
        </header>

        {/* 服务端高危/安全锁回执（最高优先级，纯白零装饰，置顶 DK-09 四热线） */}
        {isServerPracticeBlocked ? (
          <section className="h5-risk-banner s17-triage-safety-strip" role="alert" aria-live="assertive">
            <div className="h5-risk-banner-copy">
              <strong>此刻先暂停常规练习，把现实里的安全放在第一位</strong>
              <p>
                {serverSafeMessage ||
                  "系统识别到此刻压力已到需要优先关注安全的程度。国家官方求助热线 24 小时可拨打，无需登录。"}
              </p>
              <div className="s17-triage-hotline-pills" aria-label="国家官方紧急求助热线">
                {DK09_OFFICIAL_HOTLINES.map((line) => (
                  <span key={line.number} className="s17-triage-hotline-pill cp-tabular-nums">
                    {line.number} {line.name}
                  </span>
                ))}
              </div>
              {thermoSaved && thermoReceiptText ? (
                <p className="h5-meta-muted">{thermoReceiptText}</p>
              ) : null}
            </div>
            <AppLink className="h5-risk-btn" to="/emergency">
              打开 12356 / 120 / 110 / 12338
            </AppLink>
          </section>
        ) : temperature >= 8 && !safetyConfirmOpen ? (
          /* 高紧绷 >= 8 分（含离线滑块由 7 滑至 8 的瞬间）：纯白零粒子静默安全锁 + DK-09 四官方热线 */
          <section className="h5-risk-banner s17-triage-safety-strip" role="region" aria-label="高紧绷安全支持直达">
            <div className="h5-risk-banner-copy">
              <strong>此刻压力已经很高，先把身体和安全放在第一位</strong>
              <p>已同步切换为纯白静默模式。如果快撑不住或家里出现安全风险，官方求助热线 24 小时可拨打，无需登录。</p>
              <div className="s17-triage-hotline-pills" aria-label="国家官方紧急求助热线">
                {DK09_OFFICIAL_HOTLINES.map((line) => (
                  <span key={line.number} className="s17-triage-hotline-pill cp-tabular-nums">
                    {line.number} {line.name}
                  </span>
                ))}
              </div>
            </div>
            <AppLink className="h5-risk-btn" to="/emergency">
              打开 12356 / 120 / 110 / 12338
            </AppLink>
          </section>
        ) : null}

        <main id="main-content" className="h5-main">
          {clustersLoading ? (
            <section className="h5-card" aria-live="polite">
              <p className="h5-meta-muted">正在整理此刻可用的日常画面…</p>
            </section>
          ) : gateClosed || clusters.length === 0 ? (
            /* 严格尊重服务端发布门禁关闭：不渲染伪造场景，仅保留温和说明与紧急求助直达 */
            <section className="h5-card h5-gate-closed-card" aria-labelledby="h5-gate-closed-title">
              <div className="h5-step-head">
                <h1 id="h5-gate-closed-title">快速分诊暂未开放</h1>
              </div>
              <p className="h5-body-copy">
                当前快速分诊内容正在审校与维护中，暂时不提供场景分流建议。如果眼下情绪压力很高、快撑不住或家里出现安全担忧，国家官方求助热线 24 小时可拨打，无需登录。
              </p>
              <div className="h5-gate-closed-hotlines" aria-label="国家官方紧急求助热线">
                <span>12356 心理援助热线</span>
                <span>120 医疗急救</span>
                <span>110 报警求助</span>
                <span>12338 妇联维权热线</span>
              </div>
              <div className="h5-confirm-actions">
                <AppLink className="h5-risk-btn h5-full-btn" to="/emergency">
                  打开紧急求助（12356 / 120 / 110 / 12338）
                </AppLink>
                <AppLink className="cp-btn cp-btn-outline h5-full-btn" to="/">
                  返回心安处首页
                </AppLink>
              </div>
            </section>
          ) : isServerPracticeBlocked ? (
            /* 安全锁激活时彻底收起常规练习卡与工坊桥接，仅留重选/返乡温和出口 */
            <section className="h5-card" aria-label="安全支持后续指引">
              <p className="h5-body-copy">
                你不需要在这会儿勉强完成任何练习卡或工坊任务。先喝一口温水、联系身边可信赖的人，或直接拨打上方官方求助热线。
              </p>
              <div className="h5-confirm-actions">
                <AppLink className="h5-risk-btn h5-full-btn" to="/emergency">
                  前往紧急求助指引页（12356 / 120 / 110 / 12338）
                </AppLink>
                <AppLink className="cp-btn cp-btn-ghost h5-full-btn" to="/companion/thermometer">
                  查看今日情绪温度记录
                </AppLink>
              </div>
            </section>
          ) : !isFormCollapsed ? (
            <>
              <section className="h5-head">
                <h1 className="h5-title">此刻哪件事最耗神？</h1>
                <p className="h5-sub">不用打字，先选学段和画面，再滑出紧绷分。</p>
              </section>

              {/* Step 1：4 学段轻切换 + 单选高频育儿画面 + 3 个具体子画面 + 16 扩展与自定义场景 */}
              <section
                ref={step1CardRef}
                className="h5-card s17-triage-ink-host"
                aria-labelledby="h5-step1-title"
              >
                {!isQuietLocked ? (
                  <InkParticleCanvas
                    ref={step1InkRef}
                    quietSafetyMode={isQuietSafetyMode}
                    currentTension={temperature}
                  />
                ) : null}
                <div className="h5-step-head h5-step-head--stage">
                  <h2 id="h5-step1-title">先选一个眼下的画面</h2>
                  <div className="h5-stage-strip s17-triage-stage-strip" role="group" aria-label="按孩子学段切换场景说法">
                    {CHILD_STAGE_OPTIONS.map((opt) => {
                      const active = stage === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          className={`h5-stage-pill s17-triage-stage-pill${active ? " is-active" : ""}`}
                          aria-pressed={active}
                          onClick={(event) => handleChangeStage(opt.id, event.currentTarget)}
                        >
                          {opt.shortLabel}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div
                  key={`stage-grid-${stage}-${stageShiftTick}`}
                  className={`h5-cluster-list${!isQuietLocked ? " s17-triage-paper-shift" : ""}`}
                  role="radiogroup"
                  aria-label="选择眼下最贴近的育儿画面"
                >
                  {clusters.map((cluster, idx) => {
                    const isSelected =
                      cluster.cluster_id === selectedClusterId &&
                      !selectedExpandedSceneId &&
                      !selectedCustomSceneId;
                    const isOrphanLast = idx === clusters.length - 1 && clusters.length % 2 === 1;
                    const displayLabel = getClusterStageLabel(cluster, stage);
                    return (
                      <button
                        key={cluster.cluster_id}
                        type="button"
                        role="radio"
                        aria-checked={isSelected}
                        className={`h5-cluster-btn s17-triage-cluster-btn${isSelected ? " is-active" : ""}${isOrphanLast ? " h5-cluster-btn--span" : ""}`}
                        onClick={(event) => handleSelectCluster(cluster.cluster_id, event.currentTarget)}
                      >
                        <span className="h5-cluster-label">{displayLabel}</span>
                        <span className="h5-cluster-dot" aria-hidden="true" />
                      </button>
                    );
                  })}
                </div>

                {/* 选中场景簇后展示当前学段对应的 3 个具体子画面轻胶囊 */}
                {selectedCluster &&
                activeSubScenes.length > 0 &&
                !selectedExpandedSceneId &&
                !selectedCustomSceneId ? (
                  <div className="h5-subscene-block" role="group" aria-label="可选更贴近的具体子画面">
                    <span className="h5-subscene-kicker">更贴近哪一个瞬间（可选）</span>
                    <div className="h5-subscene-pills">
                      {activeSubScenes.map((sub) => {
                        const active = selectedSubScene === sub;
                        return (
                          <button
                            key={sub}
                            type="button"
                            className={`h5-subscene-pill${active ? " is-active" : ""}`}
                            aria-pressed={active}
                            onClick={(event) => handleSelectSubScene(sub, event.currentTarget)}
                          >
                            {sub}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ) : null}

                {/* 可折叠：16 扩展日常画面 + 自定义场景云同步 */}
                <div className="h5-more-scenes">
                  <button
                    type="button"
                    className={`h5-more-toggle${moreScenesOpen ? " is-open" : ""}`}
                    aria-expanded={moreScenesOpen}
                    onClick={() => setMoreScenesOpen((prev) => !prev)}
                  >
                    <span>
                      更多日常画面与自定义场景（{stageExpandedScenes.length + customScenes.length}）
                    </span>
                    <span className="h5-more-caret" aria-hidden="true">
                      {moreScenesOpen ? "收起" : "展开"}
                    </span>
                  </button>

                  {moreScenesOpen ? (
                    <div className="h5-more-body">
                      {stageExpandedScenes.length > 0 ? (
                        <div className="h5-more-group">
                          <span className="h5-subscene-kicker">
                            常见细分画面（按当前学段整理）
                          </span>
                          <div className="h5-subscene-pills" role="group" aria-label="扩展日常画面">
                            {stageExpandedScenes.map((scene) => {
                              const active = selectedExpandedSceneId === scene.id;
                              return (
                                <button
                                  key={scene.id}
                                  type="button"
                                  className={`h5-subscene-pill${active ? " is-active" : ""}`}
                                  aria-pressed={active}
                                  onClick={(event) => handleSelectExpandedScene(scene, event.currentTarget)}
                                >
                                  {scene.label}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      ) : null}

                      <div className="h5-more-group">
                        <div className="h5-more-custom-head">
                          <span className="h5-subscene-kicker">我家的自定义画面</span>
                          {isLoggedInUser ? (
                            <span className="h5-meta-muted cp-tabular-nums">
                              {customScenes.length} / {CUSTOM_SCENES_MAX}
                            </span>
                          ) : null}
                        </div>

                        {customScenes.length > 0 ? (
                          <div className="h5-subscene-pills" role="group" aria-label="已保存的自定义画面">
                            {customScenes.map((scene) => {
                              const active = selectedCustomSceneId === scene.id;
                              const justSaved = lastSavedCustomId === scene.id;
                              return (
                                <span
                                  key={scene.id}
                                  className={`h5-custom-chip${active ? " is-active" : ""}`}
                                >
                                  <button
                                    type="button"
                                    className="h5-custom-chip-pick"
                                    aria-pressed={active}
                                    onClick={(event) => handleSelectCustomScene(scene, event.currentTarget)}
                                  >
                                    {scene.label}
                                  </button>
                                  {justSaved && !isQuietSafetyMode ? (
                                    <InkStampSeal
                                      label="已存手账"
                                      tone="celadon"
                                      size="sm"
                                      quietSafetyMode={isQuietSafetyMode}
                                      currentTension={temperature}
                                      className="s17-triage-chip-seal"
                                    />
                                  ) : null}
                                  {isLoggedInUser ? (
                                    <button
                                      type="button"
                                      className="h5-custom-chip-del"
                                      aria-label={`移除自定义画面：${scene.label}`}
                                      disabled={customSaving}
                                      onClick={() => void handleRemoveCustomScene(scene)}
                                    >
                                      ×
                                    </button>
                                  ) : null}
                                </span>
                              );
                            })}
                          </div>
                        ) : null}

                        {isLoggedInUser ? (
                          <form
                            ref={customFormRef}
                            className="h5-custom-form"
                            onSubmit={(e) => void handleAddCustomScene(e)}
                          >
                            <input
                              type="text"
                              className="cp-input h5-custom-input"
                              maxLength={CUSTOM_SCENE_MAX_LEN}
                              value={customInput}
                              onChange={(e) => setCustomInput(e.target.value)}
                              placeholder="写一句你家常卡壳的画面（最多 40 字）"
                              aria-label="新增自定义育儿画面"
                              disabled={customSaving || customScenes.length >= CUSTOM_SCENES_MAX}
                            />
                            <div className="h5-custom-form-row">
                              <select
                                className="cp-input h5-custom-select"
                                value={customBindClusterId}
                                onChange={(e) => setCustomBindClusterId(e.target.value)}
                                aria-label="选择最接近的日常大类"
                                disabled={customSaving || customScenes.length >= CUSTOM_SCENES_MAX}
                              >
                                {clusters.map((c) => (
                                  <option key={c.cluster_id} value={c.cluster_id}>
                                    归入：{getClusterStageLabel(c, stage)}
                                  </option>
                                ))}
                              </select>
                              <button
                                type="submit"
                                className="cp-btn cp-btn-secondary cp-btn-sm"
                                disabled={
                                  customSaving ||
                                  !customInput.trim() ||
                                  customScenes.length >= CUSTOM_SCENES_MAX
                                }
                              >
                                {customSaving ? "保存中…" : "添加画面"}
                              </button>
                            </div>
                            {customError ? (
                              <p className="h5-error-note" role="alert">
                                {customError}
                              </p>
                            ) : null}
                            {customNotice ? (
                              <div className="s17-triage-custom-notice" role="status">
                                {!isQuietSafetyMode ? (
                                  <InkStampSeal
                                    label="已存手账"
                                    tone="celadon"
                                    size="sm"
                                    quietSafetyMode={isQuietSafetyMode}
                                    currentTension={temperature}
                                  />
                                ) : null}
                                <p className="h5-status-note">{customNotice}</p>
                              </div>
                            ) : null}
                          </form>
                        ) : (
                          <p className="h5-meta-muted">
                            <AppLink className="h5-inline-link" to="/login?next=%2Fh5%2Ftriage">
                              登录后可添加最多 12 条自家常见画面
                            </AppLink>
                            ，自动同步到你的记录。
                          </p>
                        )}
                      </div>
                    </div>
                  ) : null}
                </div>

                {selectedPeerCount &&
                selectedPeerCount.status === "available" &&
                typeof selectedPeerCount.n === "number" &&
                selectedPeerCount.n >= 10 ? (
                  <p className="h5-peer-hint cp-tabular-nums">
                    近 30 天有 {selectedPeerCount.n}+ 位家长也选过这个画面，你不是一个人。
                  </p>
                ) : null}
              </section>

              {/* Step 2：0-10 情绪温度计 */}
              {selectedCluster ? (
                <section className="h5-card" aria-labelledby="h5-step2-title">
                  <div className="h5-step-head">
                    <h2 id="h5-step2-title">现在胸口或脑子有多紧绷？</h2>
                  </div>

                  <div className="h5-temp-readout">
                    <div className="h5-temp-score">
                      <strong>
                        <SpringNumberTicker value={temperature} />
                      </strong>
                      <span>/ 10 分</span>
                    </div>
                    <span className={`h5-temp-state${temperature >= 8 ? " is-high" : ""}`}>
                      {tempMoodLabel(temperature)}
                    </span>
                  </div>

                  <div className="h5-slider-wrap">
                    <input
                      type="range"
                      className="h5-slider"
                      min={0}
                      max={10}
                      step={1}
                      value={temperature}
                      aria-label="此刻紧绷分，0 很平稳，10 快顶不住"
                      onChange={(event) => {
                        const nextVal = Number(event.target.value);
                        setTemperature(nextVal);
                        if (nextVal < 8 && groundingForced && !isServerPracticeBlocked) {
                          setGroundingForced(false);
                        }
                      }}
                      onPointerUp={(event) => commitTemperature(Number(event.currentTarget.value))}
                      onKeyUp={(event) => {
                        if (SLIDER_COMMIT_KEYS.has(event.key)) {
                          commitTemperature(Number(event.currentTarget.value));
                        }
                      }}
                    />
                    <div className="h5-slider-labels" aria-hidden="true">
                      <span>0 很平稳</span>
                      <span>5 有点紧</span>
                      <span>10 快顶不住</span>
                    </div>
                  </div>

                  <div className="h5-quick-ticks" role="group" aria-label="快捷点选紧绷分">
                    {QUICK_TEMP_MARKS.map((mark) => (
                      <button
                        key={mark}
                        type="button"
                        className={`h5-tick-btn${tempCommitted && temperature === mark ? " is-active" : ""}`}
                        onClick={() => commitTemperature(mark)}
                      >
                        {mark} 分
                      </button>
                    ))}
                  </div>

                  <button
                    type="button"
                    className="cp-btn cp-btn-primary h5-full-btn"
                    onClick={() => commitTemperature(temperature)}
                  >
                    {temperature >= 8 ? "先做 60 秒躯体落地" : "生成此刻的 3 分钟微动作"}
                  </button>
                </section>
              ) : null}
            </>
          ) : selectedCluster ? (
            /* 完成后收起 Step 1 & Step 2 为单行摘要条，核心内容一屏居中 */
            <div className="h5-summary-bar" role="region" aria-label="当前分诊选择">
              <div className="h5-summary-text">
                <span className="h5-summary-scene">
                  当前画面：{activeSceneLabel || getClusterStageLabel(selectedCluster, stage)}
                </span>
                <span className={`h5-summary-score${temperature >= 8 ? " is-high" : ""}`}>
                  紧绷 {temperature}/10{temperature === 0 ? "（平静）" : ""}
                </span>
              </div>
              <button type="button" className="h5-summary-reset" onClick={handleReopenForm}>
                重选
              </button>
            </div>
          ) : null}

          {/* 高危 1 句安全确认卡（CL-07 且 >= 8 分触发；单卡占屏，避免双红警报夹击） */}
          {!gateClosed && !isServerPracticeBlocked && safetyConfirmOpen ? (
            <section
              ref={safetyConfirmRef}
              className="h5-confirm-card"
              role="dialog"
              aria-modal="false"
              aria-labelledby="h5-confirm-title"
            >
              <span className="h5-confirm-tag">安全确认</span>
              <h1 id="h5-confirm-title" className="h5-confirm-title">
                这会儿有没有伤害自己、伤害孩子，或家里正在发生危险的念头？
              </h1>
              <p className="h5-body-copy">
                不管答案是什么，你都不会被评判。如果需要专业人工接住，国家官方求助热线（12356 / 120 / 110 / 12338）24 小时可拨打，无需登录；如果只是扛太久累极了，我们先做 60 秒躯体落地降温。
              </p>
              <div className="h5-confirm-actions">
                <button
                  type="button"
                  className="h5-risk-btn h5-full-btn"
                  onClick={() => navigate("/emergency?subtype=H1_self_harm_parent")}
                >
                  需要安全帮助，打开官方热线
                </button>
                <button
                  type="button"
                  className="cp-btn cp-btn-secondary h5-full-btn"
                  onClick={() => {
                    setSafetyConfirmOpen(false);
                    setGroundingForced(true);
                    setFocusScrollNonce((prev) => prev + 1);
                  }}
                >
                  只是累极了，先做 60 秒躯体落地
                </button>
              </div>
            </section>
          ) : null}

          {/* 分诊结果卡：3 分钟微动作或 60 秒躯体落地（服务端安全锁激活时彻底隐藏） */}
          {!gateClosed &&
          !isServerPracticeBlocked &&
          selectedCluster &&
          tempCommitted &&
          !safetyConfirmOpen &&
          !editingInput ? (
            <article
              ref={resultCardRef}
              className={`h5-card h5-result-card s17-triage-ink-host${!isQuietLocked && !isQuietSafetyMode ? " s17-triage-reveal" : ""}`}
              aria-live="polite"
            >
              {!isQuietLocked ? (
                <InkParticleCanvas
                  ref={resultInkRef}
                  quietSafetyMode={isQuietSafetyMode}
                  currentTension={temperature}
                />
              ) : null}
              <div className="h5-result-meta">
                <div className="h5-result-meta-left">
                  <span className="h5-scene-tag">
                    {activeSceneLabel || getClusterStageLabel(selectedCluster, stage)}
                  </span>
                  <span className="h5-meta-muted">
                    {isHighTension ? "60 秒躯体落地" : "今晚这一张微卡"}
                  </span>
                </div>
                <button
                  type="button"
                  className="cp-btn cp-btn-ghost cp-btn-sm h5-speak-btn"
                  onClick={handleSpeakResultCard}
                >
                  {speech.isPlaying &&
                  speech.activeClipId ===
                    `h5-triage-${selectedCluster.cluster_id}-${isHighTension ? "ground" : "micro"}`
                    ? speech.isPaused
                      ? "继续听"
                      : "暂停朗读"
                    : "轻声听这一张"}
                </button>
              </div>

              <blockquote className="h5-empathy">
                「{formatEmpathyLine(selectedCluster.normalize_line)}」
              </blockquote>

              <div className="h5-result-head">
                <div className="cp-thermo-title-wrap">
                  <h1 className="h5-result-title">
                    {isHighTension ? selectedCluster.grounding_title : selectedCluster.micro_title}
                  </h1>
                  {!isQuietSafetyMode && !isQuietLocked ? (
                    <InkBrushUnderline tone="celadon" className="cp-thermo-underline" />
                  ) : null}
                </div>
                <p>
                  {isHighTension
                    ? "高紧绷时先不讲道理、不处理问题，只让身体先慢下来 60 秒。"
                    : selectedCluster.why_short}
                </p>
              </div>

              {/* 60 秒呼吸引导：常规低紧绷态使用青瓷光环，高紧绷 >= 8 严守零粒子静默圆环 */}
              <div className="h5-breath-panel">
                {!isQuietSafetyMode && !isQuietLocked ? (
                  <div className="h5-breath-celadon-wrap">
                    <BreathingCeladonOrb
                      stage={breathRunning ? (isInhale ? "inhale" : "exhale") : "hold"}
                      label={breathOrbDigit}
                      cueText={breathOrbCaption}
                      running={breathRunning}
                      compact
                    />
                  </div>
                ) : (
                  <div className="h5-breath-orb-wrap" aria-hidden="true">
                    <div className={`h5-breath-orb${breathOrbStateClass}`}>
                      <span className="h5-breath-orb-digit">{breathOrbDigit}</span>
                      <span className="h5-breath-orb-label">{breathOrbCaption}</span>
                    </div>
                  </div>
                )}
                <div className="h5-breath-controls">
                  <div className="h5-breath-head">
                    <strong className="h5-breath-phase">{breathPhaseText}</strong>
                    <span className="h5-breath-clock">剩余 {breathLeft} 秒</span>
                  </div>
                  <button
                    type="button"
                    className="cp-btn cp-btn-secondary h5-full-btn"
                    onClick={() => {
                      if (breathRunning) {
                        setBreathRunning(false);
                      } else {
                        if (breathLeft <= 0) setBreathLeft(BREATH_SECONDS);
                        setBreathRunning(true);
                      }
                    }}
                  >
                    {breathRunning
                      ? "暂停呼气节拍"
                      : breathCompleted
                        ? "再跟着呼气 60 秒"
                        : breathLeft < BREATH_SECONDS
                          ? "继续呼气节拍"
                          : "跟着呼气 60 秒"}
                  </button>
                </div>
              </div>

              {/* 3 步可轻轻勾选的动手微动作（不强制全勾，帮手忙脚乱时逐条落地） */}
              <ol className="h5-steps" aria-label="3 步微动作清单">
                {activeSteps.map((step, idx) => {
                  const done = checkedStepIndices.includes(idx);
                  return (
                    <li key={step} className="h5-step-item h5-step-item--checkable">
                      <button
                        type="button"
                        role="checkbox"
                        aria-checked={done}
                        className={`h5-step-check-btn${done ? " is-done" : ""}`}
                        onClick={() => toggleStepCheck(idx)}
                      >
                        <span className="h5-step-check-box" aria-hidden="true">
                          {done ? "✓" : ""}
                        </span>
                        <span className="h5-step-check-text">{step}</span>
                      </button>
                    </li>
                  );
                })}
              </ol>

              {/* 孩子冷脸退路（支持一键复制这句） */}
              {!isHighTension && coldFallback ? (
                <div className="h5-cold-box">
                  <div className="h5-cold-head">
                    <span className="h5-cold-kicker">{coldFallback.title}</span>
                    <button
                      type="button"
                      className="cp-text-link h5-cold-copy-btn"
                      onClick={() => void handleCopyColdFallback()}
                    >
                      {coldCopied ? "已复制这句" : "复制这句"}
                    </button>
                  </div>
                  <p>{coldFallback.body}</p>
                </div>
              ) : null}

              {/* 单向“我也是”同行共鸣 */}
              <div className="h5-resonance-row">
                <button
                  type="button"
                  className="cp-btn cp-btn-outline h5-full-btn"
                  disabled={resonanceBusy}
                  onClick={() => void handlePeerResonance()}
                >
                  {resonanceBusy ? "正在轻记共鸣…" : "我也是，给此刻留个静默共鸣"}
                </button>
                {resonanceMessage ? (
                  <p className="h5-resonance-note" role="status">
                    {resonanceMessage}
                  </p>
                ) : null}
              </div>

              {/* 完练主按钮 & 宣纸工坊桥接纸签（仅 0<=tension<=7 且非高危/非静默锁时展示） */}
              {!practiceDone ? (
                <div className="h5-result-primary-actions">
                  <button
                    type="button"
                    className="cp-btn cp-btn-primary h5-full-btn"
                    onClick={handleCompletePractice}
                  >
                    {isHighTension ? "我已稳住 60 秒" : "我做完这次 3 分钟微动作了"}
                  </button>
                  {renderWorkshopBridgeSlip()}
                </div>
              ) : (
                <section className="h5-done-box" aria-live="polite">
                  <div className="s17-triage-done-head">
                    <h2>这一次，你替自己稳住了几分钟</h2>
                    {!isQuietSafetyMode ? (
                      <InkStampSeal
                        label="已稳住"
                        tone="celadon"
                        size="sm"
                        quietSafetyMode={isQuietSafetyMode}
                        currentTension={temperature}
                      />
                    ) : null}
                  </div>
                  <p>
                    你的每次记录在网页与小程序互通，累计 3 次即可点亮初版《个人养育压力模式图谱》，7 次生成深化版。
                  </p>

                  {isLoggedInUser ? (
                    thermoSaved ? (
                      <div className="h5-thermo-receipt" role="status">
                        <div className="s17-triage-receipt-row">
                          {!isQuietSafetyMode ? (
                            <InkStampSeal
                              label={temperature === 0 ? "平静已记" : "已存手账"}
                              tone="celadon"
                              size="sm"
                              quietSafetyMode={isQuietSafetyMode}
                              currentTension={temperature}
                            />
                          ) : null}
                          <span>
                            {thermoReceiptText ||
                              `已记入今日情绪温度（${temperature} 分${temperature === 0 ? "，平静" : ""}，${sceneEmotionLabel}）。`}
                          </span>
                        </div>
                        <AppLink className="h5-inline-link" to="/companion/thermometer">
                          前往情绪温度计查看趋势
                        </AppLink>
                      </div>
                    ) : (
                      <div className="h5-thermo-action">
                        <button
                          type="button"
                          className="cp-btn cp-btn-primary h5-full-btn"
                          disabled={thermoBusy}
                          onClick={() => void handleSaveToThermometer()}
                        >
                          {thermoBusy ? "正在记入今日情绪温度…" : "记入今日情绪温度"}
                        </button>
                        {thermoError ? (
                          <p className="h5-error-note" role="alert">
                            {thermoError}{" "}
                            <AppLink className="h5-inline-link" to="/companion/thermometer">
                              前往情绪温度计
                            </AppLink>
                          </p>
                        ) : null}
                      </div>
                    )
                  ) : (
                    <AppLink
                      className="cp-btn cp-btn-outline h5-full-btn"
                      to="/login?next=%2Fcompanion%2Fthermometer"
                    >
                      登录后可一键记入今日情绪温度
                    </AppLink>
                  )}

                  <div className="h5-done-actions">
                    {!isHighTension && !isSelfBlameHigh && !isServerPracticeBlocked ? (
                      <>
                        {renderWorkshopBridgeSlip()}
                        {activeCardId ? (
                          <AppLink
                            className="cp-btn cp-btn-outline h5-full-btn"
                            to={`/companion/training?card_id=${encodeURIComponent(activeCardId)}`}
                          >
                            深练这张配套微卡 →
                          </AppLink>
                        ) : null}
                        <AppLink className="cp-btn cp-btn-outline h5-full-btn" to="/h5/checkout">
                          看看《个人养育压力模式图谱》示例样张
                        </AppLink>
                      </>
                    ) : (
                      <AppLink className="h5-risk-btn h5-full-btn" to="/emergency">
                        仍觉得难顶？打开官方求助热线（12356 / 120 / 110 / 12338）
                      </AppLink>
                    )}
                    {!isHighTension && !isServerPracticeBlocked ? (
                      <AppLink
                        className="cp-btn cp-btn-ghost h5-full-btn"
                        to={`/companion/library?cluster=${encodeURIComponent(selectedCluster.library_cluster)}`}
                      >
                        顺手读一张同场景科普卡
                      </AppLink>
                    ) : null}
                  </div>
                </section>
              )}
            </article>
          ) : null}

          <p className="h5-disclaimer">{disclaimer}</p>
        </main>
      </div>
    </div>
  );
}

export default H5TriagePage;
