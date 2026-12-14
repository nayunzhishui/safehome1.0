// Author: Antigravity | Date: 2026-12-10 | Tool created by Antigravity
// 科普精读与内容库页（Stage 13 · W13-06）：
// 青瓷米纸编辑部画册 + layoutId 滑轨转场 + 双版海报高清灯箱 + 滚轮逐段饱墨显影与阅读丝带 +
// 64 张知识卡配套训练卡直达与上下篇连读 + 10 场景孩子顶嘴 3 秒接话指南（reply_guides）+
// 暖陶泥/青瓷纸情绪温差对照、轻声听与今晚收藏闭环 + 390px 双列画册首屏。
import React, { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { motion } from "motion/react";
import { CompanionShell } from "../../components/CompanionShell";
import {
  GentleReleaseParticles,
  InkBrushUnderline,
  resetOpticalSurface,
  updateOpticalSurface,
} from "../../components/CompanionMotionFx";
import { SpringNumberTicker } from "../../components/SpringNumberTicker";
import { ArticleReadingRibbon, ScrollInkFocusSection } from "../../components/ScrollInkFocusSection";
import { PosterGalleryLightbox } from "../../components/PosterGalleryLightbox";
import { useGentleSpeech } from "../../components/topic/voiceSpeech";
import {
  InkParticleCanvas,
  InkStampSeal,
  useQuietSafetyMotion,
  type InkParticleCanvasHandle,
} from "../../components/topic/InkWashFx";
import {
  normalizePhraseSceneLabel,
  normalizePhraseText,
  useLibraryCollectionSync,
} from "../../components/topic/perfectionismCloudSync";
import { AppLink, navigate, useLocationState } from "../../router";
import {
  getAuthSessionRevision,
  getToken,
  getUser,
  subscribeAuthSession,
} from "../../services/authState";
import {
  getHomeBootstrap,
  getPerfectionismState,
  type HomeBootstrapSafetyState,
} from "../../services/domains/parentCompanionApi";
import { sanitizeParentCopy } from "../../utils/parentCopySanitizer";
import {
  getContentLibrary,
  getNextStep,
  getPhraseLibrary,
  getPosterImageUrl,
  getPosterManifest,
  resolveContentRoute,
  type AuthorityRefItem,
  type CompanionStoryItem,
  type ContentNextStepItem,
  type KnowledgeCardItem,
  type ParentVoiceItem,
  type PhraseItem,
  type PhraseSceneMeta,
  type PhraseSwapItem,
  type PosterEdition,
  type PosterManifestResponse,
} from "../../services/domains/contentLibraryApi";
import { DomainApiError } from "../../services/domains/httpClient";

type LibraryTab = "cards" | "stories" | "phrases";
type CardStatusFilter = "all" | "unread" | "saved";
type ClusterKey =
  | "all"
  | "homework"
  | "morning"
  | "bedtime"
  | "talk"
  | "group"
  | "load"
  | "guilt";

interface SceneClusterOption {
  key: ClusterKey;
  label: string;
  scenes: readonly string[];
  keywords: readonly string[];
}

interface LinkedTrainingCard {
  cardId: string;
  title: string;
}

interface SceneExplainerBridge {
  id: string;
  title: string;
}

interface EffectivePhraseViewItem {
  id: string;
  scene: string;
  text: string;
  rawPhrase?: string;
  clusterKey: Exclude<ClusterKey, "all">;
}

const ALLOWED_TABS: readonly LibraryTab[] = ["cards", "stories", "phrases"];
const QUESTION_CATEGORIES = ["正常吗", "为什么", "常见误解", "可以先做什么"] as const;
const INITIAL_VISIBLE_CARDS = 16;
const CARDS_PAGE_STEP = 16;
const INITIAL_VISIBLE_SWAPS = 8;
const SWAPS_PAGE_STEP = 12;
const INITIAL_VISIBLE_PHRASES = 12;
const PHRASES_PAGE_STEP = 20;

// 7 个高频育儿场景簇白话短名（与小程序同口径，不向家长露出内部编码）
const SCENE_CLUSTERS: readonly SceneClusterOption[] = [
  { key: "all", label: "全部", scenes: [], keywords: [] },
  {
    key: "homework",
    label: "作业考分催不动",
    scenes: ["作业拖延", "考试出分", "周日返校"],
    keywords: ["作业", "考分", "成绩", "错题", "学习", "拖延", "考试", "返校", "书写"],
  },
  {
    key: "morning",
    label: "早晨出门像打仗",
    scenes: ["出门准备"],
    keywords: ["早晨", "出门", "迟到", "起床", "书包"],
  },
  {
    key: "bedtime",
    label: "睡前手机拉扯烦",
    scenes: ["睡前冲突", "手机使用", "睡眠与支持"],
    keywords: ["睡前", "手机", "屏幕", "电子", "熬夜", "作息", "睡眠"],
  },
  {
    key: "talk",
    label: "顶嘴关门聊不拢",
    scenes: ["亲子沟通"],
    keywords: ["顶嘴", "关门", "沟通", "倾听", "哭闹", "冲突", "青春期", "冷脸"],
  },
  {
    key: "group",
    label: "班群通知心里慌",
    scenes: ["自评与路径"],
    keywords: ["班群", "通知", "比较", "面子", "公开", "羞耻", "评判", "自评", "路径"],
  },
  {
    key: "load",
    label: "分工带娃两头压",
    scenes: ["伴侣温差", "养育耗竭", "妈妈耗竭"],
    keywords: ["分工", "伴侣", "长辈", "家务", "两头", "职场", "过载", "耗竭"],
  },
  {
    key: "guilt",
    label: "忍不住火又自责",
    scenes: ["养育完美主义", "情绪性养育", "跨诊断情绪", "家长自身情绪", "专业求助"],
    keywords: ["自责", "发火", "内疚", "完美", "苛责", "吼", "失控", "情绪", "焦虑", "求助", "医院", "门诊", "医生", "老师"],
  },
];

// Stage 11 已发布科普动画与 7 簇场景映射（全部经 scale_explainers_manifest.json 核实）
const SCENE_EXPLAINER_MAP: Record<Exclude<ClusterKey, "all">, SceneExplainerBridge> = {
  homework: { id: "SA-01", title: "60 秒看懂情绪调节：换角度看与硬憋回去" },
  morning: { id: "SA-07", title: "60 秒走出带娃时的自动驾驶模式" },
  bedtime: { id: "SA-20", title: "70 秒分清偶发缺觉与持续失眠" },
  talk: { id: "SA-04", title: "90 秒走出高压下的恶意猜测" },
  group: { id: "SA-02", title: "60 秒看懂越想躲开难受反而越困住" },
  load: { id: "SA-03", title: "90 秒分清累垮没电和不是好家长" },
  guilt: { id: "SA-06", title: "90 秒听懂善待自己不是纵容" },
};

const PERFECTIONISM_EXPLAINER: SceneExplainerBridge = {
  id: "SA-10",
  title: "75 秒看懂完美主义高标准与不一致感",
};

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

function sanitizeDisplayText(raw?: string | null): string {
  return sanitizeParentCopy(raw);
}

function stripOuterQuotes(raw?: string | null): string {
  return normalizePhraseText(sanitizeDisplayText(raw));
}

function formatQuotedPhrase(raw?: string | null): string {
  const clean = stripOuterQuotes(raw);
  return clean ? `“${clean}”` : "";
}

function matchClusterKey(scene?: string, title?: string, extra?: string): Exclude<ClusterKey, "all"> {
  const cleanScene = String(scene || "").trim();
  for (const cluster of SCENE_CLUSTERS) {
    if (cluster.key === "all") continue;
    if (cleanScene && cluster.scenes.includes(cleanScene)) return cluster.key;
  }
  const haystack = `${cleanScene} ${title || ""} ${extra || ""}`;
  for (const cluster of SCENE_CLUSTERS) {
    if (cluster.key === "all") continue;
    if (cluster.keywords.some((kw) => haystack.includes(kw))) return cluster.key;
  }
  return "talk";
}

function clusterLabelForKey(key: ClusterKey): string {
  const hit = SCENE_CLUSTERS.find((item) => item.key === key);
  return hit ? hit.label : "日常陪伴";
}

function resolveInitialCluster(rawCluster: string | null, rawScene: string | null): ClusterKey {
  if (rawCluster) {
    const byKey = SCENE_CLUSTERS.find((item) => item.key === rawCluster || item.label === rawCluster);
    if (byKey) return byKey.key;
  }
  if (rawScene && rawScene !== "全部") {
    const byLabel = SCENE_CLUSTERS.find((item) => item.label === rawScene);
    if (byLabel) return byLabel.key;
    return matchClusterKey(rawScene);
  }
  return "all";
}

function resolveSourceLabel(item: {
  source_label?: string;
  source_type?: string;
  is_example?: boolean;
}): string {
  if (item.source_label) return sanitizeDisplayText(item.source_label);
  if (item.is_example || item.source_type === "ai" || item.source_type === "example") {
    return "情境示例整理";
  }
  if (item.source_type === "real") return "真实访谈改编";
  return "研究文献整理";
}

function resolveExplainerForItem(
  clusterKey: Exclude<ClusterKey, "all">,
  sceneText?: string,
  titleText?: string,
): SceneExplainerBridge {
  if (/完美|苛责|高标准/.test(`${sceneText || ""} ${titleText || ""}`)) {
    return PERFECTIONISM_EXPLAINER;
  }
  return SCENE_EXPLAINER_MAP[clusterKey] || SCENE_EXPLAINER_MAP.talk;
}

function cleanAuthorityRefs(refs: AuthorityRefItem[] | undefined): AuthorityRefItem[] {
  if (!Array.isArray(refs)) return [];
  return refs
    .map((item) => ({
      topic: sanitizeDisplayText(item?.topic),
      summary: sanitizeDisplayText(item?.summary),
      source: sanitizeDisplayText(item?.source),
    }))
    .filter((item) => Boolean(item.topic && !item.topic.startsWith(":") && !item.topic.startsWith("---")));
}

function resolveSafe2CRoute(contentId?: string | null): string | null {
  const route = resolveContentRoute(contentId);
  if (
    route.startsWith("/companion/library") ||
    route.startsWith("/companion/topic") ||
    route.startsWith("/companion/training") ||
    route.startsWith("/companion/courses") ||
    route.startsWith("/assessment/play/") ||
    route === "/emergency"
  ) {
    return route;
  }
  return null;
}

function extractTrainingCardId(rawId?: string | null): string {
  const clean = String(rawId || "").trim();
  if (!clean) return "";
  if (clean.startsWith("card:")) return clean.slice(5).trim();
  return "";
}

function parseEffectivePhrasesFromCloud(raw: unknown): EffectivePhraseViewItem[] {
  if (!Array.isArray(raw)) return [];
  const out: EffectivePhraseViewItem[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < raw.length; i += 1) {
    const entry = raw[i];
    if (typeof entry === "string") {
      const cleanText = stripOuterQuotes(entry);
      if (!cleanText || seen.has(cleanText)) continue;
      seen.add(cleanText);
      const clusterKey = matchClusterKey("", cleanText, "");
      out.push({
        id: `eff-str-${i}`,
        scene: clusterLabelForKey(clusterKey),
        text: cleanText,
        clusterKey,
      });
    } else if (entry && typeof entry === "object" && !Array.isArray(entry)) {
      const obj = entry as Record<string, unknown>;
      const rawText = typeof obj.text === "string" ? obj.text : typeof obj.phrase === "string" ? obj.phrase : "";
      const cleanText = stripOuterQuotes(rawText);
      if (!cleanText || seen.has(cleanText)) continue;
      seen.add(cleanText);
      const rawScene = typeof obj.scene === "string" ? sanitizeDisplayText(obj.scene) : "";
      const rawPhrase = typeof obj.raw_phrase === "string" ? stripOuterQuotes(obj.raw_phrase) : "";
      const clusterKey = matchClusterKey(rawScene, cleanText, rawPhrase);
      const id =
        typeof obj.id === "string" && obj.id.trim()
          ? obj.id.trim()
          : `eff-obj-${i}-${cleanText.slice(0, 6)}`;
      out.push({
        id,
        scene: normalizePhraseSceneLabel(rawScene) || clusterLabelForKey(clusterKey),
        text: cleanText,
        ...(rawPhrase ? { rawPhrase } : {}),
        clusterKey,
      });
    }
    if (out.length >= 60) break;
  }
  return out;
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

interface DecoratedCard {
  raw: KnowledgeCardItem;
  id: string;
  clusterKey: Exclude<ClusterKey, "all">;
  clusterLabel: string;
  scene: string;
  category: string;
  title: string;
  body: string;
  handNote: string;
  evidencePlain: string;
  childResponseGuide: string;
  tonightMicroStep: string;
  authoritySource: string;
  evidenceNote: string;
  sourceLabel: string;
  nextId: string;
  nextTitle: string;
}

interface DecoratedStory {
  raw: CompanionStoryItem;
  id: string;
  clusterKey: Exclude<ClusterKey, "all">;
  clusterLabel: string;
  scene: string;
  title: string;
  readTime: string;
  sourceLabel: string;
  summary: string;
  situation: string;
  usualResponse: string;
  supportiveResponse: string;
  insight: string;
  nextId: string;
  nextTitle: string;
}

function LibraryChevron() {
  return (
    <svg className="cp-lib-chevron" viewBox="0 0 20 20" fill="none" aria-hidden="true" focusable="false">
      <path d="m5 7.5 5 5 5-5" />
    </svg>
  );
}

export function CompanionLibraryPage() {
  const location = useLocationState();
  const params = useMemo(() => new URLSearchParams(location.search), [location.search]);
  const speech = useGentleSpeech();
  const reducedMotion = prefersReducedMotion();
  const authSessionRevision = useSyncExternalStore(
    subscribeAuthSession,
    getAuthSessionRevision,
    getAuthSessionRevision,
  );
  const loggedInUserId = useMemo(
    () => (getToken() ? getUser()?.id || "" : ""),
    [authSessionRevision],
  );
  const {
    tonightPhrases,
    savedCardIds,
    readCardIds,
    toggleTonightPhrase,
    toggleSavedCard,
    toggleReadCard,
  } = useLibraryCollectionSync();

  const [safetyState, setSafetyState] = useState<HomeBootstrapSafetyState | null>(null);
  const [effectivePhrases, setEffectivePhrases] = useState<EffectivePhraseViewItem[]>([]);

  const initialTab = useMemo<LibraryTab>(() => {
    const raw = params.get("tab") as LibraryTab | null;
    if (raw && ALLOWED_TABS.includes(raw)) return raw;
    const reqId = params.get("id") || "";
    if (reqId.startsWith("s")) return "stories";
    return "cards";
  }, [params]);

  const [activeTab, setActiveTab] = useState<LibraryTab>(initialTab);
  const [activeCluster, setActiveCluster] = useState<ClusterKey>(() =>
    resolveInitialCluster(params.get("cluster"), params.get("scene")),
  );
  const [searchQuery, setSearchQuery] = useState("");
  const [cardStatusFilter, setCardStatusFilter] = useState<CardStatusFilter>("all");
  const [categoryFilter, setCategoryFilter] = useState<string>("");
  const [onlyTonightPhrases, setOnlyTonightPhrases] = useState<boolean>(false);
  const [loading, setLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState("");
  const [boundaryNotice, setBoundaryNotice] = useState("");

  // Library content
  const [rawCards, setRawCards] = useState<KnowledgeCardItem[]>([]);
  const [rawStories, setRawStories] = useState<CompanionStoryItem[]>([]);
  const [posterManifest, setPosterManifest] = useState<PosterManifestResponse | null>(null);
  const [posterEdition, setPosterEdition] = useState<PosterEdition>("watercolor");
  const [failedPosterKeys, setFailedPosterKeys] = useState<Record<string, boolean>>({});
  const [posterDownloadState, setPosterDownloadState] = useState<string>("");
  const [lightboxOpen, setLightboxOpen] = useState<boolean>(false);
  const [releaseSeq, setReleaseSeq] = useState<number>(0);

  // Single-column active reader items
  const [selectedCardId, setSelectedCardId] = useState<string>(() => {
    const id = params.get("id") || "";
    const rawTab = params.get("tab");
    const isStoryId = Boolean(id && (rawTab === "stories" || (!rawTab && id.startsWith("s"))));
    return params.get("card") || (isStoryId ? "" : id);
  });
  const [visibleCardCount, setVisibleCardCount] = useState<number>(INITIAL_VISIBLE_CARDS);
  const [visibleSwapCount, setVisibleSwapCount] = useState(INITIAL_VISIBLE_SWAPS);
  const [visiblePhraseCount, setVisiblePhraseCount] = useState(INITIAL_VISIBLE_PHRASES);
  const [cardNextSteps, setCardNextSteps] = useState<ContentNextStepItem[]>([]);
  const [storyTrainingSteps, setStoryTrainingSteps] = useState<ContentNextStepItem[]>([]);
  const [selectedStoryId, setSelectedStoryId] = useState<string>(() => {
    const id = params.get("id") || "";
    const rawTab = params.get("tab");
    return id && (rawTab === "stories" || (!rawTab && id.startsWith("s"))) ? id : "";
  });

  // Phrase library
  const [phraseScenes, setPhraseScenes] = useState<PhraseSceneMeta[]>([]);
  const [allPhrases, setAllPhrases] = useState<PhraseItem[]>([]);
  const [allSwaps, setAllSwaps] = useState<PhraseSwapItem[]>([]);
  const [allVoices, setAllVoices] = useState<ParentVoiceItem[]>([]);
  const [authorityRefs, setAuthorityRefs] = useState<AuthorityRefItem[]>([]);
  const [voiceDisclosure, setVoiceDisclosure] = useState("");
  const [copiedId, setCopiedId] = useState<string>("");

  const copyTimerRef = useRef<number | null>(null);
  const posterTimerRef = useRef<number | null>(null);
  const readerArticleRef = useRef<HTMLElement | null>(null);
  const phrasesInkRef = useRef<InkParticleCanvasHandle | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null && typeof window !== "undefined") {
        window.clearTimeout(copyTimerRef.current);
      }
      if (posterTimerRef.current !== null && typeof window !== "undefined") {
        window.clearTimeout(posterTimerRef.current);
      }
    };
  }, []);

  // Sync external URL changes (e.g., resolveContentRoute ?card=... or ?tab=...)
  useEffect(() => {
    const rawTab = params.get("tab") as LibraryTab | null;
    if (rawTab && ALLOWED_TABS.includes(rawTab)) {
      setActiveTab(rawTab);
    }
    const rawCluster = params.get("cluster");
    const rawScene = params.get("scene");
    if (rawCluster || rawScene) {
      setActiveCluster(resolveInitialCluster(rawCluster, rawScene));
    }
    const reqCard = params.get("card");
    const reqId = params.get("id");
    if (reqCard) {
      setActiveTab("cards");
      setSelectedCardId(reqCard);
      setSelectedStoryId("");
    } else if (reqId) {
      if (rawTab === "stories" || (!rawTab && reqId.startsWith("s"))) {
        setActiveTab("stories");
        setSelectedStoryId(reqId);
        setSelectedCardId("");
      } else {
        setActiveTab("cards");
        setSelectedCardId(reqId);
        setSelectedStoryId("");
      }
    } else {
      setSelectedCardId("");
      setSelectedStoryId("");
      if (!rawCluster && !rawScene) setActiveCluster("all");
      if (!rawTab) setActiveTab("cards");
    }
  }, [params]);

  const updateUrlQuery = useCallback(
    (next: { tab?: LibraryTab; cluster?: ClusterKey; card?: string; id?: string }) => {
      const search = new URLSearchParams(location.search);
      search.delete("scene");
      if (next.tab !== undefined) {
        if (next.tab === "cards") search.delete("tab");
        else search.set("tab", next.tab);
      }
      if (next.cluster !== undefined) {
        if (next.cluster === "all") search.delete("cluster");
        else search.set("cluster", next.cluster);
      }
      if (next.card !== undefined) {
        search.delete("id");
        if (!next.card) search.delete("card");
        else search.set("card", next.card);
      }
      if (next.id !== undefined) {
        search.delete("card");
        if (!next.id) search.delete("id");
        else search.set("id", next.id);
      }
      const qs = search.toString();
      navigate(`${location.pathname}${qs ? `?${qs}` : ""}`, {
        replace: true,
        preserveScroll: false,
      });
    },
    [location.pathname, location.search],
  );

  const loadAll = useCallback(async () => {
    setLoading(true);
    setErrorMessage("");
    try {
      const [libraryData, phraseData, manifestData] = await Promise.all([
        getContentLibrary(),
        getPhraseLibrary().catch(() => null),
        getPosterManifest().catch(() => null),
      ]);
      const nextCards = Array.isArray(libraryData.knowledge_cards) ? libraryData.knowledge_cards : [];
      const nextStories = Array.isArray(libraryData.stories) ? libraryData.stories : [];
      setRawCards(nextCards);
      setRawStories(nextStories);
      setBoundaryNotice(sanitizeDisplayText(libraryData.boundary_notice));
      setPosterManifest(manifestData);
      if (manifestData?.default_edition === "celadon" || manifestData?.default_edition === "watercolor") {
        setPosterEdition(manifestData.default_edition);
      }
      if (phraseData) {
        setPhraseScenes(Array.isArray(phraseData.scenes) ? phraseData.scenes : []);
        setAllPhrases(Array.isArray(phraseData.phrases) ? phraseData.phrases : []);
        setAllSwaps(Array.isArray(phraseData.swaps) ? phraseData.swaps : []);
        setAllVoices(Array.isArray(phraseData.parent_voices) ? phraseData.parent_voices : []);
        setAuthorityRefs(cleanAuthorityRefs(phraseData.authority_refs));
        setVoiceDisclosure(sanitizeDisplayText(phraseData.voice_disclosure));
      }
    } catch (error) {
      const message =
        error instanceof DomainApiError ? error.message : "科普精读暂时未能加载，请稍后重试。";
      setErrorMessage(message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  // 登录用户拉取实时安全态与云端「我家实测管用句」（不影响游客浏览）
  useEffect(() => {
    if (!loggedInUserId) {
      setSafetyState(null);
      setEffectivePhrases([]);
      return;
    }
    let active = true;
    getHomeBootstrap()
      .then((boot) => {
        if (active) setSafetyState(boot?.safety_state || null);
      })
      .catch(() => {
        // 离线或瞬断不阻断内容库阅读
      });

    const loadEffectivePhrases = () => {
      getPerfectionismState()
        .then((snap) => {
          if (active) {
            setEffectivePhrases(parseEffectivePhrasesFromCloud(snap?.state?.effective_phrases));
          }
        })
        .catch(() => {});
    };
    loadEffectivePhrases();

    const onCloudUpdated = () => {
      if (active) loadEffectivePhrases();
    };
    if (typeof window !== "undefined") {
      window.addEventListener("safehome:perfectionism-state-updated", onCloudUpdated);
    }
    return () => {
      active = false;
      if (typeof window !== "undefined") {
        window.removeEventListener("safehome:perfectionism-state-updated", onCloudUpdated);
      }
    };
  }, [loggedInUserId]);

  const isSafetyFirstMode = Boolean(
    safetyState &&
      (safetyState.show_support_first === true ||
        safetyState.risk_level === "high" ||
        safetyState.risk_tier === "high" ||
        safetyState.safety_route === "crisis_intercept" ||
        safetyState.allow_recommended_training_cards === false ||
        safetyState.safety_state?.current_tier === "high"),
  );
  const currentRiskLevel = isSafetyFirstMode
    ? "high"
    : safetyState?.risk_level || safetyState?.risk_tier || undefined;
  const { motionAllowed, isQuietLocked } = useQuietSafetyMotion(isSafetyFirstMode);

  const cards = useMemo<DecoratedCard[]>(() => {
    return rawCards.map((item) => {
      const clusterKey = matchClusterKey(item.scene, item.title, item.category);
      const rawCat = sanitizeDisplayText(item.category);
      return {
        raw: item,
        id: item.id,
        clusterKey,
        clusterLabel: clusterLabelForKey(clusterKey),
        scene: normalizePhraseSceneLabel(sanitizeDisplayText(item.scene)) || clusterLabelForKey(clusterKey),
        category: rawCat && rawCat !== "知识卡" ? rawCat : "常见疑问",
        title: sanitizeDisplayText(item.title),
        body: sanitizeDisplayText(item.body),
        handNote: sanitizeDisplayText(item.hand_note),
        evidencePlain: sanitizeDisplayText(item.deep_read?.evidence_plain),
        childResponseGuide: sanitizeDisplayText(item.deep_read?.child_response_guide),
        tonightMicroStep: sanitizeDisplayText(item.deep_read?.tonight_micro_step),
        authoritySource: sanitizeDisplayText(item.authority_source),
        evidenceNote: sanitizeDisplayText(item.evidence_note),
        sourceLabel: resolveSourceLabel(item),
        nextId: item.next_id || "",
        nextTitle: sanitizeDisplayText(item.next_title),
      };
    });
  }, [rawCards]);

  const stories = useMemo<DecoratedStory[]>(() => {
    return rawStories.map((item) => {
      const clusterKey = matchClusterKey(item.scene, item.title, item.tag);
      return {
        raw: item,
        id: item.id,
        clusterKey,
        clusterLabel: clusterLabelForKey(clusterKey),
        scene: normalizePhraseSceneLabel(sanitizeDisplayText(item.tag || item.scene)) || clusterLabelForKey(clusterKey),
        title: sanitizeDisplayText(item.title),
        readTime: sanitizeDisplayText(item.read_time) || "约 4 分钟",
        sourceLabel: resolveSourceLabel(item),
        summary: sanitizeDisplayText(item.summary),
        situation: sanitizeDisplayText(item.situation),
        usualResponse: sanitizeDisplayText(item.usual_response),
        supportiveResponse: sanitizeDisplayText(item.supportive_response),
        insight: sanitizeDisplayText(item.insight),
        nextId: item.next_id || "",
        nextTitle: sanitizeDisplayText(item.next_title),
      };
    });
  }, [rawStories]);

  const selectedCard = useMemo(
    () => (selectedCardId ? cards.find((item) => item.id === selectedCardId) || null : null),
    [cards, selectedCardId],
  );

  const selectedStory = useMemo(
    () => (selectedStoryId ? stories.find((item) => item.id === selectedStoryId) || null : null),
    [stories, selectedStoryId],
  );

  useEffect(() => {
    if (activeTab === "cards" && selectedCard) {
      document.title = `${selectedCard.title}｜科普精读｜心安处`;
    } else if (activeTab === "stories" && selectedStory) {
      document.title = `${selectedStory.title}｜陪伴故事｜心安处`;
    } else {
      document.title = "内容库｜心安处";
    }
  }, [activeTab, selectedCard, selectedStory]);

  // Load safe next-steps for active card (explicitly passes risk_level; suppressed in safety-first mode)
  useEffect(() => {
    if (!selectedCard) {
      setCardNextSteps([]);
      return;
    }
    let active = true;
    getNextStep(`article:${selectedCard.id}`, currentRiskLevel)
      .then((res) => {
        if (!active) return;
        if (isSafetyFirstMode) {
          setCardNextSteps([]);
          return;
        }
        const items = Array.isArray(res.next) ? res.next : [];
        setCardNextSteps(
          items.filter(
            (step) =>
              step.type === "card" ||
              step.type === "article" ||
              step.type === "topic" ||
              step.type === "story" ||
              step.type === "course" ||
              String(step.id || "").startsWith("card:"),
          ),
        );
      })
      .catch(() => {
        if (active) setCardNextSteps([]);
      });
    return () => {
      active = false;
    };
  }, [selectedCard, currentRiskLevel, isSafetyFirstMode]);

  // Load linked training cards for active story (explicitly passes risk_level; suppressed in safety-first mode)
  useEffect(() => {
    if (!selectedStory) {
      setStoryTrainingSteps([]);
      return;
    }
    let active = true;
    getNextStep(`story:${selectedStory.id}`, currentRiskLevel)
      .then((res) => {
        if (!active) return;
        if (isSafetyFirstMode) {
          setStoryTrainingSteps([]);
          return;
        }
        const items = Array.isArray(res.next) ? res.next : [];
        setStoryTrainingSteps(
          items.filter((step) => step.type === "card" || String(step.id || "").startsWith("card:")),
        );
      })
      .catch(() => {
        if (active) setStoryTrainingSteps([]);
      });
    return () => {
      active = false;
    };
  }, [selectedStory, currentRiskLevel, isSafetyFirstMode]);

  // Linked training cards for Knowledge Card (hidden in safety-first / high-risk mode)
  const cardLinkedTrainingCards = useMemo<LinkedTrainingCard[]>(() => {
    if (!selectedCard || isSafetyFirstMode) return [];
    const seen = new Set<string>();
    const list: LinkedTrainingCard[] = [];
    const primaryCardId = extractTrainingCardId(selectedCard.nextId);
    if (primaryCardId) {
      seen.add(primaryCardId);
      list.push({
        cardId: primaryCardId,
        title: selectedCard.nextTitle || "配套亲子轻练习卡",
      });
    }
    for (const step of cardNextSteps) {
      const cardId = extractTrainingCardId(step.id);
      if (!cardId || seen.has(cardId)) continue;
      seen.add(cardId);
      list.push({
        cardId,
        title: sanitizeDisplayText(step.title) || "配套亲子轻练习卡",
      });
    }
    return list.slice(0, 3);
  }, [selectedCard, cardNextSteps, isSafetyFirstMode]);

  const cardNonTrainingNextSteps = useMemo(
    () =>
      isSafetyFirstMode
        ? []
        : cardNextSteps.filter(
            (step) => step.type !== "card" && !String(step.id || "").startsWith("card:"),
          ),
    [cardNextSteps, isSafetyFirstMode],
  );

  const storyLinkedTrainingCards = useMemo<LinkedTrainingCard[]>(() => {
    if (!selectedStory || isSafetyFirstMode) return [];
    const seen = new Set<string>();
    const list: LinkedTrainingCard[] = [];
    const primaryCardId = extractTrainingCardId(selectedStory.nextId);
    if (primaryCardId) {
      seen.add(primaryCardId);
      list.push({
        cardId: primaryCardId,
        title: selectedStory.nextTitle || "配套亲子轻练习卡",
      });
    }
    for (const step of storyTrainingSteps) {
      const cardId = extractTrainingCardId(step.id);
      if (!cardId || seen.has(cardId)) continue;
      seen.add(cardId);
      list.push({
        cardId,
        title: sanitizeDisplayText(step.title) || "配套亲子轻练习卡",
      });
    }
    return list.slice(0, 3);
  }, [selectedStory, storyTrainingSteps, isSafetyFirstMode]);

  const posterLookup = useMemo(() => {
    const map = new Map<string, Partial<Record<PosterEdition, string>>>();
    for (const entry of posterManifest?.posters || []) {
      if (!entry?.id) continue;
      const watercolorFile = entry.editions?.watercolor?.filename || "";
      const celadonFile = entry.editions?.celadon?.filename || "";
      if (watercolorFile || celadonFile) {
        map.set(entry.id, {
          ...(watercolorFile ? { watercolor: watercolorFile } : {}),
          ...(celadonFile ? { celadon: celadonFile } : {}),
        });
      }
    }
    return map;
  }, [posterManifest]);

  const resolvePosterUrl = useCallback(
    (cardId: string, edition: PosterEdition): string | null => {
      const entry = posterLookup.get(cardId);
      const filename = entry?.[edition];
      if (!filename) return null;
      return getPosterImageUrl(edition, filename);
    },
    [posterLookup],
  );

  const filteredCards = useMemo(() => {
    const kw = searchQuery.trim().toLowerCase();
    return cards.filter((item) => {
      if (cardStatusFilter === "saved" && !savedCardIds.includes(item.id)) return false;
      if (cardStatusFilter === "unread" && readCardIds.includes(item.id)) return false;
      if (categoryFilter && item.category !== categoryFilter) return false;
      if (activeCluster !== "all" && item.clusterKey !== activeCluster) return false;
      if (!kw) return true;
      return (
        item.title.toLowerCase().includes(kw) ||
        item.body.toLowerCase().includes(kw) ||
        item.handNote.toLowerCase().includes(kw) ||
        item.clusterLabel.toLowerCase().includes(kw) ||
        item.scene.toLowerCase().includes(kw) ||
        item.category.toLowerCase().includes(kw)
      );
    });
  }, [cards, activeCluster, searchQuery, cardStatusFilter, categoryFilter, savedCardIds, readCardIds]);

  useEffect(() => {
    setVisibleCardCount(INITIAL_VISIBLE_CARDS);
    setVisibleSwapCount(INITIAL_VISIBLE_SWAPS);
    setVisiblePhraseCount(INITIAL_VISIBLE_PHRASES);
  }, [activeCluster, searchQuery, activeTab, cardStatusFilter, categoryFilter, onlyTonightPhrases]);

  const visibleCards = useMemo(
    () => filteredCards.slice(0, visibleCardCount),
    [filteredCards, visibleCardCount],
  );
  const remainingCardCount = Math.max(0, filteredCards.length - visibleCards.length);
  const isImmersiveReader =
    !loading &&
    !errorMessage &&
    ((activeTab === "cards" && Boolean(selectedCard)) || (activeTab === "stories" && Boolean(selectedStory)));

  const filteredStories = useMemo(() => {
    const kw = searchQuery.trim().toLowerCase();
    return stories.filter((item) => {
      if (activeCluster !== "all" && item.clusterKey !== activeCluster) return false;
      if (!kw) return true;
      return (
        item.title.toLowerCase().includes(kw) ||
        item.summary.toLowerCase().includes(kw) ||
        item.insight.toLowerCase().includes(kw) ||
        item.clusterLabel.toLowerCase().includes(kw)
      );
    });
  }, [stories, activeCluster, searchQuery]);

  const tonightSet = useMemo(
    () => new Set(tonightPhrases.map((p) => normalizePhraseText(p))),
    [tonightPhrases],
  );

  const filteredSwaps = useMemo(() => {
    const kw = searchQuery.trim().toLowerCase();
    return allSwaps.filter((item) => {
      const betterClean = stripOuterQuotes(item.better_phrase);
      if (onlyTonightPhrases && !tonightSet.has(betterClean)) return false;
      const key = matchClusterKey(item.scene, item.raw_phrase, item.better_phrase);
      if (activeCluster !== "all" && key !== activeCluster) return false;
      if (!kw) return true;
      return (
        item.raw_phrase.toLowerCase().includes(kw) ||
        item.child_reaction.toLowerCase().includes(kw) ||
        item.better_phrase.toLowerCase().includes(kw) ||
        (item.scene || "").toLowerCase().includes(kw)
      );
    });
  }, [allSwaps, activeCluster, searchQuery, onlyTonightPhrases, tonightSet]);

  const filteredPhrases = useMemo(() => {
    const kw = searchQuery.trim().toLowerCase();
    return allPhrases.filter((item) => {
      const phraseClean = stripOuterQuotes(item.text);
      if (onlyTonightPhrases && !tonightSet.has(phraseClean)) return false;
      const key = matchClusterKey(item.scene, item.text, item.group);
      if (activeCluster !== "all" && key !== activeCluster) return false;
      if (!kw) return true;
      return (
        item.text.toLowerCase().includes(kw) ||
        (item.group || "").toLowerCase().includes(kw) ||
        (item.scene || "").toLowerCase().includes(kw)
      );
    });
  }, [allPhrases, activeCluster, searchQuery, onlyTonightPhrases, tonightSet]);

  const filteredVoices = useMemo(() => {
    const kw = searchQuery.trim().toLowerCase();
    return allVoices.filter((item) => {
      const key = matchClusterKey(item.scene, item.quote, item.context);
      if (activeCluster !== "all" && key !== activeCluster) return false;
      if (!kw) return true;
      return item.quote.toLowerCase().includes(kw) || (item.context || "").toLowerCase().includes(kw);
    });
  }, [allVoices, activeCluster, searchQuery]);

  const filteredEffectivePhrases = useMemo(() => {
    const kw = searchQuery.trim().toLowerCase();
    return effectivePhrases.filter((item) => {
      if (activeCluster !== "all" && item.clusterKey !== activeCluster) return false;
      if (!kw) return true;
      return (
        item.text.toLowerCase().includes(kw) ||
        item.scene.toLowerCase().includes(kw) ||
        (item.rawPhrase || "").toLowerCase().includes(kw)
      );
    });
  }, [effectivePhrases, activeCluster, searchQuery]);

  const visibleSwaps = filteredSwaps.slice(0, visibleSwapCount);
  const visiblePhrases = filteredPhrases.slice(0, visiblePhraseCount);
  const remainingSwapCount = Math.max(0, filteredSwaps.length - visibleSwaps.length);
  const remainingPhraseCount = Math.max(0, filteredPhrases.length - visiblePhraseCount);

  // Scene guide + reply_guides (now surfaces ALL matching scenes in the selected cluster!)
  const activeSceneGuides = useMemo(() => {
    if (activeCluster === "all") return [];
    const option = SCENE_CLUSTERS.find((item) => item.key === activeCluster);
    if (!option) return [];
    const matched = phraseScenes.filter(
      (meta) =>
        option.scenes.includes(meta.scene) ||
        matchClusterKey(meta.scene, meta.heading) === activeCluster,
    );
    return matched;
  }, [phraseScenes, activeCluster]);

  const primarySceneGuide = activeSceneGuides[0] || null;
  const activeReplyGuides = useMemo(() => {
    const list: Array<{ sceneLabel: string; trigger: string; reply: string }> = [];
    for (const meta of activeSceneGuides) {
      const sceneLabel = normalizePhraseSceneLabel(sanitizeDisplayText(meta.heading || meta.scene));
      for (const guide of meta.reply_guides || []) {
        const trigger = sanitizeDisplayText(guide?.trigger);
        const reply = sanitizeDisplayText(guide?.reply);
        if (trigger && reply) {
          list.push({ sceneLabel, trigger, reply });
        }
      }
    }
    return list;
  }, [activeSceneGuides]);

  // Continuous Prev / Next reader pools
  const cardReaderPool = useMemo(() => {
    if (!selectedCard) return cards;
    return filteredCards.some((c) => c.id === selectedCard.id) ? filteredCards : cards;
  }, [selectedCard, filteredCards, cards]);

  const selectedCardIndex = useMemo(
    () => (selectedCard ? cardReaderPool.findIndex((c) => c.id === selectedCard.id) : -1),
    [selectedCard, cardReaderPool],
  );
  const prevCard = selectedCardIndex > 0 ? cardReaderPool[selectedCardIndex - 1] : null;
  const nextCard =
    selectedCardIndex >= 0 && selectedCardIndex < cardReaderPool.length - 1
      ? cardReaderPool[selectedCardIndex + 1]
      : null;

  const storyReaderPool = useMemo(() => {
    if (!selectedStory) return stories;
    return filteredStories.some((s) => s.id === selectedStory.id) ? filteredStories : stories;
  }, [selectedStory, filteredStories, stories]);

  const selectedStoryIndex = useMemo(
    () => (selectedStory ? storyReaderPool.findIndex((s) => s.id === selectedStory.id) : -1),
    [selectedStory, storyReaderPool],
  );
  const prevStory = selectedStoryIndex > 0 ? storyReaderPool[selectedStoryIndex - 1] : null;
  const nextStory =
    selectedStoryIndex >= 0 && selectedStoryIndex < storyReaderPool.length - 1
      ? storyReaderPool[selectedStoryIndex + 1]
      : null;

  const handleCopy = useCallback(
    async (id: string, text: string) => {
      const ok = await copyTextToClipboard(text);
      if (ok) {
        setCopiedId(id);
        if (motionAllowed) {
          phrasesInkRef.current?.trigger({ kind: "celadon-spark", origin: { x: 0.72, y: 0.32 } });
        }
        if (typeof window !== "undefined") {
          if (copyTimerRef.current !== null) {
            window.clearTimeout(copyTimerRef.current);
          }
          copyTimerRef.current = window.setTimeout(() => {
            setCopiedId((prev) => (prev === id ? "" : prev));
            copyTimerRef.current = null;
          }, 2000);
        }
      }
    },
    [motionAllowed],
  );

  const handleToggleTonightWithFx = useCallback(
    (phraseText: string) => {
      const clean = stripOuterQuotes(phraseText);
      if (!clean) return;
      const wasCollected = tonightSet.has(clean);
      toggleTonightPhrase(clean);
      if (!wasCollected && motionAllowed) {
        phrasesInkRef.current?.trigger({ kind: "celadon-spark", origin: { x: 0.62, y: 0.38 } });
      }
    },
    [tonightSet, toggleTonightPhrase, motionAllowed],
  );

  const handleToggleSpeak = useCallback(
    (clipId: string, text: string) => {
      if (speech.isPlaying && speech.activeClipId === clipId) {
        speech.stop();
        return;
      }
      speech.speak(text, { clipId, rate: 0.9, volume: 0.86 });
    },
    [speech],
  );

  const handleDownloadPoster = useCallback(async (posterUrl: string, cardTitle: string, edition: PosterEdition) => {
    if (typeof window === "undefined" || typeof document === "undefined") return;
    const safeTitle = cardTitle.replace(/[\\/:*?"<>|]/g, "").trim().slice(0, 32) || "心安处知识卡";
    const editionLabel = edition === "watercolor" ? "手账水彩版" : "青瓷书页版";
    const filename = `${safeTitle}-${editionLabel}.jpg`;
    setPosterDownloadState("正在准备海报图…");
    try {
      const response = await fetch(posterUrl);
      if (!response.ok) throw new Error("download_failed");
      const blob = await response.blob();
      const objectUrl = window.URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = objectUrl;
      anchor.download = filename;
      document.body.appendChild(anchor);
      anchor.click();
      document.body.removeChild(anchor);
      window.setTimeout(() => window.URL.revokeObjectURL(objectUrl), 1500);
      setPosterDownloadState("已开始保存海报图");
    } catch {
      const anchor = document.createElement("a");
      anchor.href = posterUrl;
      anchor.download = filename;
      anchor.target = "_blank";
      anchor.rel = "noopener noreferrer";
      document.body.appendChild(anchor);
      anchor.click();
      document.body.removeChild(anchor);
      setPosterDownloadState("已在新窗口打开海报图，可右键或长按保存");
    }
    if (posterTimerRef.current !== null) window.clearTimeout(posterTimerRef.current);
    posterTimerRef.current = window.setTimeout(() => {
      setPosterDownloadState("");
      posterTimerRef.current = null;
    }, 2800);
  }, []);

  const handleTabChange = (tab: LibraryTab) => {
    speech.stop();
    setLightboxOpen(false);
    setActiveTab(tab);
    setSelectedCardId("");
    setSelectedStoryId("");
    updateUrlQuery({ tab, card: "", id: "" });
  };

  const handleClusterSelect = (cluster: ClusterKey) => {
    speech.stop();
    setLightboxOpen(false);
    setActiveCluster(cluster);
    if (selectedCardId) setSelectedCardId("");
    if (selectedStoryId) setSelectedStoryId("");
    updateUrlQuery({ cluster, card: "", id: "" });
  };

  const openCardReader = (card: DecoratedCard) => {
    speech.stop();
    setActiveTab("cards");
    setSelectedCardId(card.id);
    setPosterDownloadState("");
    updateUrlQuery({ tab: "cards", card: card.id });
    if (typeof window !== "undefined") window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const closeCardReader = () => {
    speech.stop();
    setLightboxOpen(false);
    setSelectedCardId("");
    setPosterDownloadState("");
    updateUrlQuery({ tab: "cards", card: "" });
  };

  const openStoryReader = (story: DecoratedStory) => {
    speech.stop();
    setActiveTab("stories");
    setSelectedStoryId(story.id);
    updateUrlQuery({ tab: "stories", id: story.id });
    if (typeof window !== "undefined") window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const closeStoryReader = () => {
    speech.stop();
    setSelectedStoryId("");
    updateUrlQuery({ tab: "stories", id: "" });
  };

  const handleSaveCardWithGlow = (cardId: string) => {
    const wasSaved = savedCardIds.includes(cardId);
    toggleSavedCard(cardId);
    if (!wasSaved) setReleaseSeq((prev) => prev + 1);
  };

  const handleReadCardWithGlow = (cardId: string) => {
    const wasRead = readCardIds.includes(cardId);
    toggleReadCard(cardId);
    if (!wasRead) setReleaseSeq((prev) => prev + 1);
  };

  const renderVoiceProgress = (clipId: string) => {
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
          {speech.mode === "speech" ? "正在轻声朗读" : "静音字幕跟读中"}
        </span>
      </div>
    );
  };

  const selectedCardPosterUrl = selectedCard ? resolvePosterUrl(selectedCard.id, posterEdition) : null;
  const selectedCardPosterKey = selectedCard ? `${posterEdition}:${selectedCard.id}` : "";
  const selectedCardPosterFailed = Boolean(selectedCardPosterKey && failedPosterKeys[selectedCardPosterKey]);
  const selectedCardExplainer = selectedCard
    ? resolveExplainerForItem(selectedCard.clusterKey, selectedCard.scene, selectedCard.title)
    : null;
  const selectedStoryExplainer = selectedStory
    ? resolveExplainerForItem(selectedStory.clusterKey, selectedStory.scene, selectedStory.title)
    : null;

  return (
    <CompanionShell title="内容库" disableEffects={isSafetyFirstMode}>
      <div className={`cp-lib-column${!isImmersiveReader ? " cp-lib-column--catalog" : ""}`}>
        {isSafetyFirstMode ? (
          <section className="cp-banner-safety" role="alert">
            <h3>此刻先把现实里的安全放在第一位</h3>
            <p>
              {safetyState?.safe_response ||
                "我们识别到你近期处于需要优先照顾安全与支持的阶段，已暂时收起常规练习卡推荐。如果你感到难以独自承受，国家官方求助热线 24 小时可拨打，无需登录。"}
            </p>
            <div className="cp-row">
              <AppLink to="/emergency" className="cp-btn cp-btn-danger">
                打开紧急求助（12356 / 120 / 110 / 12338）
              </AppLink>
            </div>
          </section>
        ) : null}

        {/* 顶部分类下划线页签（layoutId 丝滑轨）+ 同行右置搜索 + 7 簇单行横滑筛选 */}
        {!isImmersiveReader ? (
          <section className="cp-lib-panel" aria-label="科普精读筛选">
            <div className="cp-lib-topbar-row">
              <div className="cp-lib-tabs" role="tablist" aria-label="阅读分区">
                {(
                  [
                    { id: "cards", label: "家长知识卡", count: cards.length },
                    { id: "stories", label: "陪伴故事", count: stories.length },
                    { id: "phrases", label: "说法与气话换法", count: allSwaps.length + allPhrases.length },
                  ] as const
                ).map((tab) => {
                  const active = activeTab === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      className={`cp-lib-tab${active ? " is-active" : ""}`}
                      role="tab"
                      aria-selected={active}
                      onClick={() => handleTabChange(tab.id)}
                    >
                      <span>{tab.label}</span>
                      {!loading && !errorMessage ? (
                        <span className="cp-lib-count cp-tabular">
                          <SpringNumberTicker value={tab.count} />
                        </span>
                      ) : null}
                      {active ? (
                        <motion.span
                          layoutId="cp-lib-active-tab-line"
                          className="cp-lib-tab-indicator"
                          transition={
                            reducedMotion
                              ? { duration: 0 }
                              : { type: "spring", stiffness: 360, damping: 32 }
                          }
                        />
                      ) : null}
                    </button>
                  );
                })}
              </div>

              <div className="cp-lib-search-row">
                <input
                  type="search"
                  className="cp-lib-search"
                  value={searchQuery}
                  onChange={(event) => setSearchQuery(event.target.value)}
                  placeholder="搜场景或词：作业、发火、睡前、求助"
                  aria-label="在内容库中搜索"
                />
                {searchQuery ? (
                  <button
                    type="button"
                    className="cp-btn cp-btn-ghost cp-btn-sm cp-lib-search-clear"
                    onClick={() => setSearchQuery("")}
                  >
                    清空
                  </button>
                ) : null}
              </div>
            </div>

            <div className="cp-lib-cluster-wrap">
              <div className="cp-lib-cluster-strip" role="group" aria-label="按高频育儿场景筛选">
                {SCENE_CLUSTERS.map((cluster) => {
                  const isSelected = activeCluster === cluster.key;
                  return (
                    <button
                      key={cluster.key}
                      type="button"
                      className={`cp-lib-cluster-btn${isSelected ? " is-active" : ""}`}
                      aria-pressed={isSelected}
                      onClick={() => handleClusterSelect(cluster.key)}
                    >
                      {cluster.label}
                    </button>
                  );
                })}
              </div>
            </div>
          </section>
        ) : null}

        {errorMessage ? (
          <section className="cp-lib-notice cp-lib-notice--warm" role="alert">
            <h2>内容暂时没能打开</h2>
            <p>{errorMessage}</p>
            <div>
              <button type="button" className="cp-btn cp-btn-primary cp-btn-sm" onClick={() => void loadAll()}>
                重新加载
              </button>
            </div>
          </section>
        ) : null}

        {loading ? (
          <section className="cp-lib-panel" aria-live="polite">
            <p className="cp-lib-muted">正在整理知识卡、陪伴故事与温和说法，请稍候…</p>
          </section>
        ) : null}

        {selectedCardId && !loading && !errorMessage && !selectedCard ? (
          <section className="cp-lib-notice" role="status">
            <p>未找到对应知识卡，已为你展示全部科普精读。</p>
            <div>
              <button type="button" className="cp-btn cp-btn-ghost cp-btn-sm" onClick={closeCardReader}>
                关闭提示，返回目录
              </button>
            </div>
          </section>
        ) : null}
        {selectedStoryId && !loading && !errorMessage && !selectedStory ? (
          <section className="cp-lib-notice" role="status">
            <p>未找到对应陪伴故事，已为你展示全部陪伴故事。</p>
            <div>
              <button type="button" className="cp-btn cp-btn-ghost cp-btn-sm" onClick={closeStoryReader}>
                关闭提示，返回目录
              </button>
            </div>
          </section>
        ) : null}

        {/* ==================== 分区一：家长知识卡（单栏饱墨精读正文） ==================== */}
        {!loading && !errorMessage && activeTab === "cards" && selectedCard ? (
          <article ref={readerArticleRef} className="cp-lib-article" aria-labelledby="cp-lib-card-title">
            <ArticleReadingRibbon targetRef={readerArticleRef} />
            {!isSafetyFirstMode ? (
              <GentleReleaseParticles triggerSeq={releaseSeq} tone="celadon" />
            ) : null}

            <div className="cp-lib-article-nav">
              <button type="button" className="cp-btn cp-btn-ghost cp-btn-sm" onClick={closeCardReader}>
                ← 返回知识卡列表
              </button>
              <div className="cp-lib-article-actions">
                <span className="cp-lib-badge">{selectedCard.clusterLabel}</span>
                {posterLookup.get(selectedCard.id) ? (
                  <button
                    type="button"
                    className="cp-btn cp-btn-secondary cp-btn-sm"
                    onClick={() => {
                      speech.stop();
                      setLightboxOpen(true);
                    }}
                  >
                    看双版高清海报
                  </button>
                ) : null}
                <button
                  type="button"
                  className={`cp-btn cp-btn-sm ${
                    savedCardIds.includes(selectedCard.id) ? "cp-btn-tonal" : "cp-btn-outline"
                  }`}
                  aria-pressed={savedCardIds.includes(selectedCard.id)}
                  onClick={() => handleSaveCardWithGlow(selectedCard.id)}
                >
                  {savedCardIds.includes(selectedCard.id) ? "已收藏" : "收藏"}
                </button>
                <button
                  type="button"
                  className={`cp-btn cp-btn-sm ${
                    readCardIds.includes(selectedCard.id) ? "cp-btn-tonal" : "cp-btn-outline"
                  }`}
                  aria-pressed={readCardIds.includes(selectedCard.id)}
                  onClick={() => handleReadCardWithGlow(selectedCard.id)}
                >
                  {readCardIds.includes(selectedCard.id) ? "已读" : "标记已读"}
                </button>
              </div>
            </div>

            <header className="cp-lib-article-head">
              <span className="cp-lib-meta-text">{selectedCard.category}</span>
              <div className="cp-lib-title-wrap">
                <h2 id="cp-lib-card-title" className="cp-lib-article-title">
                  {selectedCard.title}
                </h2>
                {!isSafetyFirstMode ? (
                  <InkBrushUnderline key={selectedCard.id} tone="celadon" className="cp-lib-title-brush" />
                ) : null}
              </div>
            </header>

            <ScrollInkFocusSection className="cp-lib-prose">
              <p>{selectedCard.body}</p>
              {selectedCard.handNote ? (
                <blockquote
                  className={`cp-lib-highlight${
                    selectedCard.handNote.length <= 28 ? " cp-lib-highlight--compact" : ""
                  }`}
                >
                  <span className="cp-lib-highlight-label">先记住这一句</span>
                  <p>{selectedCard.handNote}</p>
                </blockquote>
              ) : null}
            </ScrollInkFocusSection>

            {selectedCard.evidencePlain ? (
              <ScrollInkFocusSection className="cp-lib-section">
                <h3>为什么会这样</h3>
                <p>{selectedCard.evidencePlain}</p>
              </ScrollInkFocusSection>
            ) : null}

            {selectedCard.childResponseGuide ? (
              <ScrollInkFocusSection className="cp-lib-section cp-lib-section--warm">
                <h3>如果孩子顶嘴或沉默，可以这样接话</h3>
                <p>{selectedCard.childResponseGuide}</p>
              </ScrollInkFocusSection>
            ) : null}

            {selectedCard.tonightMicroStep ? (
              <ScrollInkFocusSection className="cp-lib-section cp-lib-section--soft">
                <div className="cp-lib-section-head">
                  <h3>今晚可以试的一个小动作</h3>
                  <button
                    type="button"
                    className="cp-btn cp-btn-secondary cp-btn-sm cp-lib-copy-btn"
                    aria-live="polite"
                    onClick={() => void handleCopy(`tonight-${selectedCard.id}`, selectedCard.tonightMicroStep)}
                  >
                    {copiedId === `tonight-${selectedCard.id}` ? "已复制" : "复制今晚小动作"}
                  </button>
                </div>
                <p>{selectedCard.tonightMicroStep}</p>
              </ScrollInkFocusSection>
            ) : null}

            {/* 64/64 知识卡配套训练卡直达 + 同场景 Stage 11 科普动画（安全优先态隐藏练习推荐，仅展示温和安全支持与官方热线直达） */}
            {isSafetyFirstMode ? (
              <section className="cp-lib-section cp-lib-safety-support" aria-label="安全支持直达">
                <h3>此刻先把安全与支持放在第一位</h3>
                <p>
                  当前处于安全优先保护状态，已暂时收起常规练习卡推荐。如需要即时人工接住或现实帮助，可直接打开官方求助热线，无需登录。
                </p>
                <div className="cp-row">
                  <AppLink to="/emergency" className="cp-btn cp-btn-danger cp-btn-sm">
                    打开紧急求助（12356 / 120 / 110 / 12338）
                  </AppLink>
                </div>
              </section>
            ) : (cardLinkedTrainingCards.length > 0 || selectedCardExplainer) ? (
              <section className="cp-lib-section cp-lib-bridge-card" aria-label="下一步练习与动画衔接">
                <div className="cp-lib-section-head">
                  <h3>读完顺手练一步</h3>
                  <AppLink className="cp-text-link" to="/companion/training">
                    查看全部练习卡
                  </AppLink>
                </div>
                <div className="cp-lib-story-card-list">
                  {cardLinkedTrainingCards.map((item) => (
                    <AppLink
                      key={item.cardId}
                      to={`/companion/training?card_id=${encodeURIComponent(item.cardId)}`}
                      className="cp-lib-story-card-link"
                    >
                      <span className="cp-lib-bridge-copy">
                        <span className="cp-lib-bridge-tag">配套轻练习</span>
                        <strong>{item.title}</strong>
                      </span>
                      <span aria-hidden="true">去练这张卡 →</span>
                    </AppLink>
                  ))}
                  {selectedCardExplainer ? (
                    <AppLink
                      to={`/companion/courses?explainer=${encodeURIComponent(selectedCardExplainer.id)}`}
                      className="cp-lib-story-card-link"
                    >
                      <span className="cp-lib-bridge-copy">
                        <span className="cp-lib-bridge-tag is-warm">科普动画短课</span>
                        <strong>{selectedCardExplainer.title}</strong>
                      </span>
                      <span aria-hidden="true">看动画短课 →</span>
                    </AppLink>
                  ) : null}
                </div>
              </section>
            ) : null}

            {/* 折叠内嵌海报区（顶部已有「看双版高清海报」一键灯箱，正文更舒展） */}
            <details className="cp-lib-details">
              <summary className="cp-lib-details-summary">
                页内展开或保存这张知识卡的图文海报版
                <LibraryChevron />
              </summary>
              <div className="cp-lib-details-body">
                {(() => {
                  const hasAnyEdition = Boolean(posterLookup.get(selectedCard.id));
                  const canShowPoster = Boolean(selectedCardPosterUrl && !selectedCardPosterFailed);
                  return (
                    <>
                      <div className="cp-lib-poster-toolbar">
                        {hasAnyEdition ? (
                          <div className="cp-lib-edition-row" role="group" aria-label="切换海报风格">
                            <button
                              type="button"
                              className={`cp-lib-cluster-btn${posterEdition === "watercolor" ? " is-active" : ""}`}
                              onClick={() => setPosterEdition("watercolor")}
                            >
                              手账水彩版
                            </button>
                            <button
                              type="button"
                              className={`cp-lib-cluster-btn${posterEdition === "celadon" ? " is-active" : ""}`}
                              onClick={() => setPosterEdition("celadon")}
                            >
                              青瓷书页版
                            </button>
                          </div>
                        ) : null}

                        <div className="cp-lib-poster-toolbar-right">
                          {canShowPoster ? (
                            <button
                              type="button"
                              className="cp-btn cp-btn-outline cp-btn-sm"
                              onClick={() => setLightboxOpen(true)}
                            >
                              放大全屏看图
                            </button>
                          ) : null}
                          {canShowPoster && selectedCardPosterUrl ? (
                            <button
                              type="button"
                              className="cp-btn cp-btn-secondary cp-btn-sm"
                              onClick={() =>
                                void handleDownloadPoster(selectedCardPosterUrl, selectedCard.title, posterEdition)
                              }
                            >
                              保存当前海报图
                            </button>
                          ) : null}
                        </div>
                      </div>

                      {posterDownloadState ? (
                        <p className="cp-help" role="status" aria-live="polite">
                          {posterDownloadState}
                        </p>
                      ) : null}

                      {canShowPoster && selectedCardPosterUrl ? (
                        <img
                          className="cp-lib-poster-img"
                          src={selectedCardPosterUrl}
                          alt={`${selectedCard.title} 图文海报`}
                          loading="lazy"
                          onError={() =>
                            setFailedPosterKeys((prev) => ({
                              ...prev,
                              [selectedCardPosterKey]: true,
                            }))
                          }
                        />
                      ) : (
                        <div className="cp-lib-poster-fallback" role="note">
                          <p className="cp-lib-muted">
                            当前图文海报暂未开启或加载受限，上方文字已完整保留这张知识卡的核心要点与今晚小动作，可直接阅读或复制使用。
                          </p>
                        </div>
                      )}
                    </>
                  );
                })()}
              </div>
            </details>

            {/* 底部默认折叠：研究文献与专业依据 */}
            {(selectedCard.authoritySource || selectedCard.evidenceNote) ? (
              <details className="cp-lib-details">
                <summary className="cp-lib-details-summary">
                  研究依据与参考来源
                  <LibraryChevron />
                </summary>
                <div className="cp-lib-details-body">
                  {selectedCard.authoritySource ? (
                    <p className="cp-lib-evidence-source">{selectedCard.authoritySource}</p>
                  ) : null}
                  {selectedCard.evidenceNote ? (
                    <p className="cp-lib-muted">{selectedCard.evidenceNote}</p>
                  ) : null}
                </div>
              </details>
            ) : null}

            {/* 上一篇 / 下一篇连读导航 */}
            {(prevCard || nextCard) ? (
              <nav className="cp-lib-pager" aria-label="知识卡上下篇连读">
                {prevCard ? (
                  <button
                    type="button"
                    className="cp-lib-pager-btn is-prev"
                    onClick={() => openCardReader(prevCard)}
                  >
                    <span className="cp-lib-pager-dir">← 上一篇</span>
                    <strong>{prevCard.title}</strong>
                  </button>
                ) : (
                  <span />
                )}
                {nextCard ? (
                  <button
                    type="button"
                    className="cp-lib-pager-btn is-next"
                    onClick={() => openCardReader(nextCard)}
                  >
                    <span className="cp-lib-pager-dir">下一篇 →</span>
                    <strong>{nextCard.title}</strong>
                  </button>
                ) : null}
              </nav>
            ) : null}

            <footer className="cp-lib-article-foot">
              <button
                type="button"
                className="cp-btn cp-btn-secondary cp-btn-sm"
                onClick={() => {
                  setActiveTab("phrases");
                  setActiveCluster(selectedCard.clusterKey);
                  setSelectedCardId("");
                  updateUrlQuery({ tab: "phrases", cluster: selectedCard.clusterKey, card: "" });
                }}
              >
                看「{selectedCard.clusterLabel}」同场景说法
              </button>
              {!isSafetyFirstMode ? (
                <>
                  <AppLink className="cp-btn cp-btn-ghost cp-btn-sm" to="/companion/topic">
                    进入松动完美工坊
                  </AppLink>
                  {cardNonTrainingNextSteps
                    .map((step) => ({ step, route: resolveSafe2CRoute(step.id) }))
                    .filter((entry): entry is { step: ContentNextStepItem; route: string } => Boolean(entry.route))
                    .slice(0, 2)
                    .map(({ step, route }) => (
                      <AppLink key={step.id} className="cp-btn cp-btn-ghost cp-btn-sm" to={route}>
                        延伸阅读：{sanitizeDisplayText(step.title)}
                      </AppLink>
                    ))}
                </>
              ) : (
                <AppLink className="cp-btn cp-btn-danger cp-btn-sm" to="/emergency">
                  紧急求助（12356 / 120 / 110 / 12338）
                </AppLink>
              )}
            </footer>
          </article>
        ) : null}

        {/* ==================== 分区一：家长知识卡画册目录 ==================== */}
        {!loading && !errorMessage && activeTab === "cards" && !selectedCard ? (
          <section className="cp-lib-list" aria-label="家长知识卡画册目录">
            <div className="cp-lib-list-head">
              <div className="cp-lib-head-title-group">
                <h2>
                  {activeCluster === "all" ? "家长知识卡画册" : clusterLabelForKey(activeCluster)}
                </h2>
                <span className="cp-lib-muted cp-tabular">
                  共 <SpringNumberTicker value={filteredCards.length} /> 篇
                </span>
                <span className="cp-lib-read-progress cp-tabular">
                  已读 <SpringNumberTicker value={readCardIds.length} /> / {cards.length}
                </span>
              </div>

              <div className="cp-lib-edition-switch cp-lib-edition-switch--morph" role="group" aria-label="切换知识卡画册版本">
                {(
                  [
                    { id: "watercolor", label: "手账水彩版" },
                    { id: "celadon", label: "青瓷书页版" },
                  ] as const
                ).map((ed) => {
                  const active = posterEdition === ed.id;
                  return (
                    <button
                      key={ed.id}
                      type="button"
                      className={`cp-lib-edition-btn${active ? " is-active" : ""}`}
                      aria-pressed={active}
                      onClick={() => setPosterEdition(ed.id)}
                    >
                      {active ? (
                        <motion.span
                          layoutId="cp-lib-edition-pill"
                          className="cp-lib-edition-pill-bg"
                          transition={
                            reducedMotion
                              ? { duration: 0 }
                              : { type: "spring", stiffness: 350, damping: 30 }
                          }
                        />
                      ) : null}
                      <span className="cp-lib-edition-btn-label">{ed.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* 阅读状态 + 4 类疑问二级轻筛 */}
            <div className="cp-lib-subfilter-row">
              <div className="cp-lib-status-pills" role="group" aria-label="按阅读与收藏状态筛选">
                {(
                  [
                    { key: "all", label: "全部" },
                    { key: "unread", label: "未读" },
                    { key: "saved", label: savedCardIds.length > 0 ? `已收藏 ${savedCardIds.length}` : "已收藏" },
                  ] as const
                ).map((item) => (
                  <button
                    key={item.key}
                    type="button"
                    className={`cp-lib-saved-toggle${cardStatusFilter === item.key ? " is-active" : ""}`}
                    aria-pressed={cardStatusFilter === item.key}
                    onClick={() => setCardStatusFilter(item.key)}
                  >
                    {item.label}
                  </button>
                ))}
              </div>

              <div className="cp-lib-cat-chips" role="group" aria-label="按常见疑问类型筛选">
                <button
                  type="button"
                  className={`cp-chip${categoryFilter === "" ? " is-selected" : ""}`}
                  aria-pressed={categoryFilter === ""}
                  onClick={() => setCategoryFilter("")}
                >
                  全部类型
                </button>
                {QUESTION_CATEGORIES.map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    className={`cp-chip${categoryFilter === cat ? " is-selected" : ""}`}
                    aria-pressed={categoryFilter === cat}
                    onClick={() => setCategoryFilter(categoryFilter === cat ? "" : cat)}
                  >
                    {cat}
                  </button>
                ))}
              </div>
            </div>

            {filteredCards.length === 0 ? (
              <div className="cp-lib-panel">
                <p className="cp-lib-muted">这一筛选下暂时没有匹配的知识卡，可以清空搜索词或切回「全部」。</p>
                <div>
                  <button
                    type="button"
                    className="cp-btn cp-btn-outline cp-btn-sm"
                    onClick={() => {
                      setCardStatusFilter("all");
                      setCategoryFilter("");
                      setSearchQuery("");
                      handleClusterSelect("all");
                    }}
                  >
                    恢复查看全部知识卡
                  </button>
                </div>
              </div>
            ) : (
              <>
                <div className="cp-lib-poster-grid">
                  {visibleCards.map((card) => {
                    const posterUrl = resolvePosterUrl(card.id, posterEdition);
                    const posterKey = `${posterEdition}:${card.id}`;
                    const showPoster = Boolean(posterUrl && !failedPosterKeys[posterKey]);
                    const isSaved = savedCardIds.includes(card.id);
                    const isRead = readCardIds.includes(card.id);
                    return (
                      <article key={card.id} className="cp-lib-poster-card">
                        <button
                          type="button"
                          className="cp-lib-poster-card-btn"
                          onClick={() => openCardReader(card)}
                          onPointerMove={(event) => {
                            if (event.pointerType === "mouse") {
                              updateOpticalSurface(event, 1.5);
                            }
                          }}
                          onPointerLeave={resetOpticalSurface}
                        >
                          <div className="cp-lib-poster-thumb">
                            {(isSaved || isRead) ? (
                              <div className="cp-lib-poster-badges" aria-label="阅读与收藏标记">
                                {isSaved ? (
                                  <span className="cp-lib-poster-badge cp-lib-poster-badge--saved">已收藏</span>
                                ) : null}
                                {isRead ? (
                                  <span className="cp-lib-poster-badge cp-lib-poster-badge--read">已读</span>
                                ) : null}
                              </div>
                            ) : null}
                            {showPoster && posterUrl ? (
                              <img
                                key={posterKey}
                                src={posterUrl}
                                alt={`${card.title}（${posterEdition === "watercolor" ? "手账水彩版" : "青瓷书页版"}）`}
                                loading="lazy"
                                className="cp-lib-poster-fade-img"
                                onError={() =>
                                  setFailedPosterKeys((prev) => ({
                                    ...prev,
                                    [posterKey]: true,
                                  }))
                                }
                              />
                            ) : (
                              <div className="cp-lib-poster-thumb-fallback">
                                <span>{card.clusterLabel}</span>
                                <strong>{card.title}</strong>
                                <p>
                                  {card.handNote || (card.body.length > 56 ? `${card.body.slice(0, 56)}…` : card.body)}
                                </p>
                              </div>
                            )}
                          </div>
                          <div className="cp-lib-poster-caption">
                            <span className="cp-lib-poster-cat">{card.category}</span>
                            <h3 className="cp-lib-poster-title">{card.title}</h3>
                          </div>
                        </button>
                      </article>
                    );
                  })}
                </div>
                {remainingCardCount > 0 ? (
                  <div className="cp-lib-more">
                    <p className="cp-lib-muted cp-tabular">
                      已展示 {visibleCards.length} / {filteredCards.length} 篇
                    </p>
                    <button
                      type="button"
                      className="cp-btn cp-btn-secondary"
                      onClick={() => setVisibleCardCount((prev) => prev + CARDS_PAGE_STEP)}
                    >
                      展开更多知识卡（还剩 {remainingCardCount} 篇）
                    </button>
                  </div>
                ) : null}
              </>
            )}
          </section>
        ) : null}

        {/* ==================== 分区二：陪伴故事（单栏饱墨长文 + 关联训练卡与科普动画直达） ==================== */}
        {!loading && !errorMessage && activeTab === "stories" && selectedStory ? (
          <article ref={readerArticleRef} className="cp-lib-article" aria-labelledby="cp-lib-story-title">
            <ArticleReadingRibbon targetRef={readerArticleRef} />

            <div className="cp-lib-article-nav">
              <button type="button" className="cp-btn cp-btn-ghost cp-btn-sm" onClick={closeStoryReader}>
                ← 返回陪伴故事列表
              </button>
              <span className="cp-lib-badge">{selectedStory.clusterLabel}</span>
            </div>

            <figure className="cp-lib-story-hero">
              <img
                src={`/media/stories/${selectedStory.clusterKey}.jpg`}
                alt={`${selectedStory.clusterLabel}家庭陪伴场景`}
              />
            </figure>

            <header className="cp-lib-article-head">
              <div className="cp-lib-meta-row">
                <span className="cp-lib-meta-text">{selectedStory.readTime}</span>
              </div>
              <div className="cp-lib-title-wrap">
                <h2 id="cp-lib-story-title" className="cp-lib-article-title">
                  {selectedStory.title}
                </h2>
                {!isSafetyFirstMode ? (
                  <InkBrushUnderline key={selectedStory.id} tone="warm" className="cp-lib-title-brush" />
                ) : null}
              </div>
              {selectedStory.summary ? <p className="cp-lib-story-lead">{selectedStory.summary}</p> : null}
            </header>

            {selectedStory.situation ? (
              <ScrollInkFocusSection className="cp-lib-section">
                <h3>当时的现场</h3>
                <p>{selectedStory.situation}</p>
              </ScrollInkFocusSection>
            ) : null}

            {selectedStory.usualResponse ? (
              <ScrollInkFocusSection className="cp-lib-section cp-lib-section--warm">
                <h3>卡住的那一刻</h3>
                <p>{selectedStory.usualResponse}</p>
              </ScrollInkFocusSection>
            ) : null}

            {selectedStory.supportiveResponse ? (
              <ScrollInkFocusSection className="cp-lib-section cp-lib-section--soft">
                <h3>换了一个温和稳住的做法</h3>
                <p>{selectedStory.supportiveResponse}</p>
              </ScrollInkFocusSection>
            ) : null}

            {selectedStory.insight ? (
              <ScrollInkFocusSection className="cp-lib-prose">
                <h3>留给自己的启发</h3>
                <p>{selectedStory.insight}</p>
              </ScrollInkFocusSection>
            ) : null}

            {/* 关联训练卡与场景科普动画直达（安全优先态隐藏练习推荐，仅展示安全支持与官方热线直达） */}
            {isSafetyFirstMode ? (
              <section className="cp-lib-section cp-lib-safety-support" aria-label="安全支持直达">
                <h3>此刻先把安全与支持放在第一位</h3>
                <p>
                  当前处于安全优先保护状态，已暂时收起常规练习卡推荐。如需要即时人工接住或现实帮助，国家官方求助热线 24 小时可拨打，无需登录。
                </p>
                <div className="cp-row">
                  <AppLink to="/emergency" className="cp-btn cp-btn-danger cp-btn-sm">
                    打开紧急求助（12356 / 120 / 110 / 12338）
                  </AppLink>
                </div>
              </section>
            ) : (
              <section className="cp-lib-section cp-lib-story-cards" aria-label="关联训练卡直达">
                <div className="cp-lib-section-head">
                  <h3>关联训练卡与短课直达</h3>
                  <AppLink className="cp-text-link" to="/companion/training">
                    查看全部练习卡
                  </AppLink>
                </div>
                <div className="cp-lib-story-card-list">
                  {storyLinkedTrainingCards.length > 0 ? (
                    storyLinkedTrainingCards.map((item) => (
                      <AppLink
                        key={item.cardId}
                        to={`/companion/training?card_id=${encodeURIComponent(item.cardId)}`}
                        className="cp-lib-story-card-link"
                      >
                        <span className="cp-lib-bridge-copy">
                          <span className="cp-lib-bridge-tag">配套轻练习</span>
                          <strong>{item.title}</strong>
                        </span>
                        <span aria-hidden="true">去练这张卡 →</span>
                      </AppLink>
                    ))
                  ) : (
                    <AppLink to="/companion/training" className="cp-lib-story-card-link">
                      <strong>进入练习卡库，挑一张 1 分钟轻练习</strong>
                      <span aria-hidden="true">去练习 →</span>
                    </AppLink>
                  )}
                  {selectedStoryExplainer ? (
                    <AppLink
                      to={`/companion/courses?explainer=${encodeURIComponent(selectedStoryExplainer.id)}`}
                      className="cp-lib-story-card-link"
                    >
                      <span className="cp-lib-bridge-copy">
                        <span className="cp-lib-bridge-tag is-warm">科普动画短课</span>
                        <strong>{selectedStoryExplainer.title}</strong>
                      </span>
                      <span aria-hidden="true">看动画短课 →</span>
                    </AppLink>
                  ) : null}
                </div>
              </section>
            )}

            {/* 故事上下篇连读导航 */}
            {(prevStory || nextStory) ? (
              <nav className="cp-lib-pager" aria-label="陪伴故事上下篇连读">
                {prevStory ? (
                  <button
                    type="button"
                    className="cp-lib-pager-btn is-prev"
                    onClick={() => openStoryReader(prevStory)}
                  >
                    <span className="cp-lib-pager-dir">← 上一篇故事</span>
                    <strong>{prevStory.title}</strong>
                  </button>
                ) : (
                  <span />
                )}
                {nextStory ? (
                  <button
                    type="button"
                    className="cp-lib-pager-btn is-next"
                    onClick={() => openStoryReader(nextStory)}
                  >
                    <span className="cp-lib-pager-dir">下一篇故事 →</span>
                    <strong>{nextStory.title}</strong>
                  </button>
                ) : null}
              </nav>
            ) : null}

            <footer className="cp-lib-article-foot">
              <button
                type="button"
                className="cp-btn cp-btn-secondary cp-btn-sm"
                onClick={() => {
                  setActiveTab("cards");
                  setActiveCluster(selectedStory.clusterKey);
                  setSelectedStoryId("");
                  updateUrlQuery({ tab: "cards", cluster: selectedStory.clusterKey, id: "" });
                }}
              >
                读「{selectedStory.clusterLabel}」知识卡
              </button>
              {!isSafetyFirstMode ? (
                <AppLink className="cp-btn cp-btn-ghost cp-btn-sm" to="/companion/topic">
                  去松动完美工坊
                </AppLink>
              ) : (
                <AppLink className="cp-btn cp-btn-danger cp-btn-sm" to="/emergency">
                  紧急求助（12356 / 120 / 110 / 12338）
                </AppLink>
              )}
            </footer>
          </article>
        ) : null}

        {!loading && !errorMessage && activeTab === "stories" && !selectedStory ? (
          <section className="cp-lib-list" aria-label="陪伴故事杂志列表">
            <div className="cp-lib-list-head">
              <div className="cp-lib-head-title-group">
                <h2>{activeCluster === "all" ? "全部陪伴故事" : `${clusterLabelForKey(activeCluster)}陪伴故事`}</h2>
                <span className="cp-lib-muted cp-tabular">
                  共 <SpringNumberTicker value={filteredStories.length} /> 篇
                </span>
              </div>
            </div>

            {filteredStories.length === 0 ? (
              <div className="cp-lib-panel">
                <p className="cp-lib-muted">当前场景下暂无匹配的陪伴故事，可以切换回「全部」。</p>
              </div>
            ) : (
              <div className="cp-lib-story-stream">
                {filteredStories.map((story) => (
                  <article key={story.id} className="cp-lib-story-row">
                    <button
                      type="button"
                      className="cp-lib-story-row-btn"
                      onClick={() => openStoryReader(story)}
                    >
                      <div className="cp-lib-story-thumb">
                        <img
                          src={`/media/stories/${story.clusterKey}.jpg`}
                          alt={`${story.clusterLabel}居家场景`}
                          loading="lazy"
                        />
                      </div>
                      <div className="cp-lib-story-copy">
                        <div className="cp-lib-story-meta">
                          {activeCluster === "all" ? (
                            <span className="cp-lib-badge">{story.clusterLabel}</span>
                          ) : null}
                          <span className="cp-lib-meta-text">{story.readTime}</span>
                        </div>
                        <h3 className="cp-lib-story-title">{story.title}</h3>
                        {story.summary ? <p className="cp-lib-story-excerpt">{story.summary}</p> : null}
                      </div>
                    </button>
                  </article>
                ))}
              </div>
            )}
          </section>
        ) : null}

        {/* ==================== 分区三：温和说法与气话换法（补齐 15 条 reply_guides + 轻声听 + 配套练习直达） ==================== */}
        {!loading && !errorMessage && activeTab === "phrases" ? (
          <section
            className={`cp-lib-list s17-daily-ink-host${isQuietLocked ? " s17-daily-quiet-lock" : ""}`}
            data-quiet-safety={isQuietLocked ? "true" : undefined}
            aria-label="温和说法与气话换法"
          >
            {!isQuietLocked ? (
              <InkParticleCanvas ref={phrasesInkRef} quietSafetyMode={isSafetyFirstMode} />
            ) : null}
            {primarySceneGuide?.action_tip ? (
              <div className="cp-lib-scene-tip">
                <strong>
                  {normalizePhraseSceneLabel(sanitizeDisplayText(primarySceneGuide.heading || primarySceneGuide.scene))}，先稳住这一步
                </strong>
                <p>{sanitizeDisplayText(primarySceneGuide.action_tip)}</p>
              </div>
            ) : null}

            {/* 补回后端已有 15 条孩子顶嘴/沉默 3 秒接话指南（reply_guides） */}
            {activeReplyGuides.length > 0 ? (
              <section className="cp-lib-reply-guides" aria-label="孩子顶嘴或沉默时的 3 秒接话指南">
                <div className="cp-lib-section-head">
                  <h3 className="cp-lib-reply-guides-title">孩子顶嘴或沉默时，稳住 3 秒这样接</h3>
                  <span className="cp-lib-muted cp-tabular">{activeReplyGuides.length} 条现场接话</span>
                </div>
                <div className="cp-lib-reply-guide-grid">
                  {activeReplyGuides.map((guide, idx) => {
                    const clipId = `reply-guide-${activeCluster}-${idx}`;
                    const copyKey = `rg-${activeCluster}-${idx}`;
                    const speaking = speech.isPlaying && speech.activeClipId === clipId;
                    return (
                      <article key={copyKey} className="cp-lib-reply-guide-card">
                        <div className="cp-lib-reply-guide-head">
                          <span className="cp-lib-reply-trigger">{guide.trigger}</span>
                          <div className="cp-lib-contrast-actions">
                            <button
                              type="button"
                              className={`cp-trn-voice-btn${speaking ? " is-playing" : ""}`}
                              aria-pressed={speaking}
                              onClick={() => handleToggleSpeak(clipId, guide.reply)}
                            >
                              {speaking ? "停播" : "轻声听"}
                            </button>
                            <button
                              type="button"
                              className="cp-lib-quote-copy cp-lib-contrast-copy"
                              onClick={() => void handleCopy(copyKey, guide.reply)}
                            >
                              {copiedId === copyKey ? "已复制" : "复制接话"}
                            </button>
                          </div>
                        </div>
                        <p className="cp-lib-reply-text">{guide.reply}</p>
                        {renderVoiceProgress(clipId)}
                      </article>
                    );
                  })}
                </div>
              </section>
            ) : null}

            {/* 云端回流：「我家实测管用句」（与 15 条 reply_guides 与专业求助入口并存，不喧宾夺主） */}
            {loggedInUserId && effectivePhrases.length > 0 ? (
              <section className="cp-lib-effective-box" aria-label="我家实测管用句">
                <div className="cp-lib-section-head">
                  <h3 className="cp-lib-effective-title">我家实测管用句</h3>
                  <span className="cp-lib-muted cp-tabular">
                    {filteredEffectivePhrases.length > 0
                      ? `已沉淀 ${filteredEffectivePhrases.length} 句`
                      : `全部场景共 ${effectivePhrases.length} 句`}
                  </span>
                </div>
                {filteredEffectivePhrases.length > 0 ? (
                  <div className="cp-lib-effective-grid">
                    {filteredEffectivePhrases.map((item) => {
                      const cleanScene = sanitizeDisplayText(item.scene);
                      const cleanText = stripOuterQuotes(item.text);
                      const copyKey = `eff-${item.id}`;
                      const clipId = `eff-voice-${item.id}`;
                      const speaking = speech.isPlaying && speech.activeClipId === clipId;
                      return (
                        <article
                          key={item.id}
                          className="cp-lib-effective-card s17-daily-collect-card s17-daily-collect-card--effective"
                        >
                          <div className="cp-lib-effective-head">
                            <div className="s17-daily-collect-meta">
                              <span className="cp-lib-badge">{cleanScene}</span>
                              <InkStampSeal
                                label="实测管用"
                                tone="celadon"
                                size="sm"
                                quietSafetyMode={isSafetyFirstMode}
                              />
                            </div>
                            <div className="cp-lib-contrast-actions">
                              <button
                                type="button"
                                className={`cp-trn-voice-btn${speaking ? " is-playing" : ""}`}
                                aria-pressed={speaking}
                                onClick={() => handleToggleSpeak(clipId, cleanText)}
                              >
                                {speaking ? "停播" : "轻声听"}
                              </button>
                              <button
                                type="button"
                                className="cp-lib-quote-copy cp-lib-contrast-copy"
                                onClick={() => void handleCopy(copyKey, cleanText)}
                              >
                                {copiedId === copyKey ? "已复制" : "复制这句"}
                              </button>
                            </div>
                          </div>
                          <p className="cp-lib-effective-text">“{cleanText}”</p>
                          {renderVoiceProgress(clipId)}
                        </article>
                      );
                    })}
                  </div>
                ) : (
                  <p className="cp-lib-muted">
                    当前筛选下暂无实测管用句，
                    <button
                      type="button"
                      className="cp-text-link"
                      onClick={() => {
                        setSearchQuery("");
                        handleClusterSelect("all");
                      }}
                    >
                      切回「全部」查看已保存的 {effectivePhrases.length} 句
                    </button>
                    。
                  </p>
                )}
              </section>
            ) : null}

            {/* 「今晚试一句」收藏夹卡笺（青瓷细边 + 印章，点击即听或复制） */}
            {tonightPhrases.length > 0 ? (
              <section className="cp-lib-effective-box s17-daily-tonight-box" aria-label="今晚试一句收藏">
                <div className="cp-lib-section-head">
                  <h3 className="cp-lib-effective-title">今晚试一句</h3>
                  <span className="cp-lib-muted cp-tabular">已收藏 {tonightPhrases.length} 句</span>
                </div>
                <div className="cp-lib-effective-grid">
                  {tonightPhrases.map((rawPhrase, idx) => {
                    const cleanText = stripOuterQuotes(rawPhrase);
                    if (!cleanText) return null;
                    const copyKey = `tonight-tray-${idx}`;
                    const clipId = `tonight-tray-voice-${idx}`;
                    const speaking = speech.isPlaying && speech.activeClipId === clipId;
                    return (
                      <article
                        key={`${idx}-${cleanText.slice(0, 12)}`}
                        className="cp-lib-effective-card s17-daily-collect-card s17-daily-collect-card--tonight"
                      >
                        <div className="cp-lib-effective-head">
                          <InkStampSeal
                            label="今晚试"
                            tone="celadon"
                            size="sm"
                            quietSafetyMode={isSafetyFirstMode}
                          />
                          <div className="cp-lib-contrast-actions">
                            <button
                              type="button"
                              className={`cp-trn-voice-btn${speaking ? " is-playing" : ""}`}
                              aria-pressed={speaking}
                              onClick={() => handleToggleSpeak(clipId, cleanText)}
                            >
                              {speaking ? "停播" : "轻声听"}
                            </button>
                            <button
                              type="button"
                              className="cp-lib-quote-copy cp-lib-contrast-copy"
                              onClick={() => void handleCopy(copyKey, cleanText)}
                            >
                              {copiedId === copyKey ? "已复制" : "复制这句"}
                            </button>
                            <button
                              type="button"
                              className="cp-lib-save-btn is-saved"
                              aria-pressed="true"
                              onClick={() => handleToggleTonightWithFx(cleanText)}
                            >
                              移出今晚
                            </button>
                          </div>
                        </div>
                        <p className="cp-lib-effective-text">“{cleanText}”</p>
                        {renderVoiceProgress(clipId)}
                      </article>
                    );
                  })}
                </div>
              </section>
            ) : null}

            <div className="cp-lib-list-head">
              <div className="cp-lib-head-title-group">
                <h2>气话换法对照</h2>
                <span className="cp-lib-muted cp-tabular">
                  共 <SpringNumberTicker value={filteredSwaps.length} /> 组
                </span>
                {tonightPhrases.length > 0 ? (
                  <button
                    type="button"
                    className={`cp-lib-saved-toggle${onlyTonightPhrases ? " is-active" : ""}`}
                    aria-pressed={onlyTonightPhrases}
                    onClick={() => setOnlyTonightPhrases((prev) => !prev)}
                  >
                    {onlyTonightPhrases ? "查看全部说法" : `仅看今晚收藏 ${tonightPhrases.length}`}
                  </button>
                ) : null}
              </div>
              {!isSafetyFirstMode ? (
                <AppLink className="cp-btn cp-btn-outline cp-btn-sm" to="/companion/topic?workshop=phrases">
                  去工坊练翻卡
                </AppLink>
              ) : null}
            </div>

            {filteredSwaps.length === 0 ? (
              <div className="cp-lib-panel">
                <p className="cp-lib-muted">
                  {onlyTonightPhrases
                    ? "当前场景下还没有收藏到「今晚试一句」的气话换法，先点回全部挑一句收藏。"
                    : "当前筛选下暂无气话换法，可以清空搜索词或切换回「全部」。"}
                </p>
              </div>
            ) : (
              <div className="cp-lib-contrast-list">
                {visibleSwaps.map((swap) => {
                  const rawDisplay = formatQuotedPhrase(swap.raw_phrase);
                  const betterClean = stripOuterQuotes(swap.better_phrase);
                  const betterDisplay = formatQuotedPhrase(swap.better_phrase);
                  const copyKey = `swap-${swap.id}`;
                  const clipId = `swap-voice-${swap.id}`;
                  const speaking = speech.isPlaying && speech.activeClipId === clipId;
                  const isCollected = Boolean(betterClean && tonightSet.has(betterClean));
                  const linkedCardId = swap.card_ids?.[0] || "";
                  const sceneBadge =
                    activeCluster === "all"
                      ? normalizePhraseSceneLabel(
                          sanitizeDisplayText(swap.scene) ||
                            clusterLabelForKey(matchClusterKey(swap.scene, swap.raw_phrase, swap.better_phrase)),
                        )
                      : "";
                  return (
                    <article
                      key={swap.id}
                      className={`cp-lib-contrast-card${isCollected ? " s17-daily-collect-card is-collected" : ""}`}
                    >
                      <div className={`cp-lib-contrast-top${!sceneBadge && !isCollected ? " is-actions-only" : ""}`}>
                        <div className="s17-daily-collect-meta">
                          {sceneBadge ? <span className="cp-lib-badge">{sceneBadge}</span> : null}
                          {isCollected ? (
                            <InkStampSeal
                              label="今晚试"
                              tone="celadon"
                              size="sm"
                              quietSafetyMode={isSafetyFirstMode}
                            />
                          ) : null}
                        </div>
                        <div className="cp-lib-contrast-actions">
                          <button
                            type="button"
                            className={`cp-trn-voice-btn${speaking ? " is-playing" : ""}`}
                            aria-pressed={speaking}
                            onClick={() => handleToggleSpeak(clipId, betterClean)}
                          >
                            {speaking ? "停播" : "轻声听"}
                          </button>
                          <button
                            type="button"
                            className={`cp-lib-save-btn${isCollected ? " is-saved" : ""}`}
                            aria-pressed={isCollected}
                            onClick={() => handleToggleTonightWithFx(betterClean)}
                          >
                            {isCollected ? "已收藏到今晚" : "收藏到今晚试一句"}
                          </button>
                          <button
                            type="button"
                            className="cp-lib-quote-copy cp-lib-contrast-copy"
                            onClick={() => void handleCopy(copyKey, betterClean)}
                          >
                            {copiedId === copyKey ? "已复制换法" : "复制换法"}
                          </button>
                        </div>
                      </div>
                      <div className="cp-lib-contrast-grid">
                        <div className="cp-lib-contrast-raw">
                          <span className="cp-lib-contrast-label">急躁脱口</span>
                          <p className="cp-lib-contrast-quote">{rawDisplay}</p>
                          <p className="cp-lib-contrast-hear">孩子听到的是：{sanitizeDisplayText(swap.child_reaction)}</p>
                        </div>
                        <div className="cp-lib-contrast-better">
                          <span className="cp-lib-contrast-label">稳住重说</span>
                          <p className="cp-lib-contrast-quote">{betterDisplay}</p>
                          {renderVoiceProgress(clipId)}
                          {!isSafetyFirstMode && linkedCardId ? (
                            <AppLink
                              to={`/companion/training?card_id=${encodeURIComponent(linkedCardId)}`}
                              className="cp-lib-card-bridge-pill"
                            >
                              去练配套练习卡 →
                            </AppLink>
                          ) : null}
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}

            {remainingSwapCount > 0 ? (
              <div className="cp-lib-more">
                <p className="cp-lib-muted cp-tabular">已展示 {visibleSwaps.length} / {filteredSwaps.length} 组</p>
                <button
                  type="button"
                  className="cp-btn cp-btn-secondary"
                  onClick={() => setVisibleSwapCount((prev) => prev + SWAPS_PAGE_STEP)}
                >
                  展开更多气话换法（还剩 {remainingSwapCount} 组）
                </button>
              </div>
            ) : null}

            <div className="cp-lib-list-head">
              <div className="cp-lib-head-title-group">
                <h2>可直接照着说的温和说法</h2>
                <span className="cp-lib-muted cp-tabular">
                  共 <SpringNumberTicker value={filteredPhrases.length} /> 句
                </span>
              </div>
            </div>

            {filteredPhrases.length === 0 ? (
              <div className="cp-lib-panel">
                <p className="cp-lib-muted">当前筛选下暂无匹配说法。</p>
              </div>
            ) : (
              <div className="cp-lib-quote-grid">
                {visiblePhrases.map((phrase) => {
                  const phraseClean = stripOuterQuotes(phrase.text);
                  const phraseDisplay = formatQuotedPhrase(phrase.text);
                  const copyKey = `phrase-${phrase.id}`;
                  const clipId = `phrase-voice-${phrase.id}`;
                  const speaking = speech.isPlaying && speech.activeClipId === clipId;
                  const isCollected = Boolean(phraseClean && tonightSet.has(phraseClean));
                  const linkedCardId = phrase.card_ids?.[0] || "";
                  return (
                    <article
                      key={phrase.id}
                      className={`cp-lib-quote-item${isCollected ? " s17-daily-collect-card is-collected" : ""}`}
                    >
                      {(activeCluster === "all" || phrase.group || isCollected) ? (
                        <div className="cp-lib-story-meta">
                          {activeCluster === "all" ? (
                            <span className="cp-lib-badge">
                              {normalizePhraseSceneLabel(
                                sanitizeDisplayText(phrase.scene) ||
                                  clusterLabelForKey(matchClusterKey(phrase.scene, phrase.text, phrase.group)),
                              )}
                            </span>
                          ) : null}
                          {phrase.group ? <span className="cp-lib-meta-text">{sanitizeDisplayText(phrase.group)}</span> : null}
                          {isCollected ? (
                            <InkStampSeal
                              label="今晚试"
                              tone="celadon"
                              size="sm"
                              quietSafetyMode={isSafetyFirstMode}
                            />
                          ) : null}
                        </div>
                      ) : null}
                      <p className="cp-lib-quote-text">{phraseDisplay}</p>
                      {renderVoiceProgress(clipId)}
                      <div className="cp-lib-contrast-actions">
                        <button
                          type="button"
                          className={`cp-trn-voice-btn${speaking ? " is-playing" : ""}`}
                          aria-pressed={speaking}
                          onClick={() => handleToggleSpeak(clipId, phraseClean)}
                        >
                          {speaking ? "停播" : "轻声听"}
                        </button>
                        <button
                          type="button"
                          className={`cp-lib-save-btn${isCollected ? " is-saved" : ""}`}
                          aria-pressed={isCollected}
                          onClick={() => handleToggleTonightWithFx(phraseClean)}
                        >
                          {isCollected ? "已收藏到今晚" : "收藏到今晚试一句"}
                        </button>
                        <button
                          type="button"
                          className="cp-lib-quote-copy"
                          onClick={() => void handleCopy(copyKey, phraseClean)}
                        >
                          {copiedId === copyKey ? "已复制" : "复制这句"}
                        </button>
                        {!isSafetyFirstMode && linkedCardId ? (
                          <AppLink
                            to={`/companion/training?card_id=${encodeURIComponent(linkedCardId)}`}
                            className="cp-lib-card-bridge-pill"
                          >
                            配套练习 →
                          </AppLink>
                        ) : null}
                      </div>
                    </article>
                  );
                })}
              </div>
            )}

            {remainingPhraseCount > 0 ? (
              <div className="cp-lib-more">
                <p className="cp-lib-muted cp-tabular">已展示 {visiblePhrases.length} / {filteredPhrases.length} 句</p>
                <button
                  type="button"
                  className="cp-btn cp-btn-secondary"
                  onClick={() => setVisiblePhraseCount((prev) => prev + PHRASES_PAGE_STEP)}
                >
                  展开更多温和说法（还剩 {remainingPhraseCount} 句）
                </button>
              </div>
            ) : null}

            {filteredVoices.length > 0 ? (
              <details className="cp-lib-details">
                <summary className="cp-lib-details-summary">
                  同行家长原声（{filteredVoices.length} 条，已隐去个人信息）
                  <LibraryChevron />
                </summary>
                <div className="cp-lib-details-body">
                  {voiceDisclosure ? <p className="cp-lib-muted">{voiceDisclosure}</p> : null}
                  {filteredVoices.slice(0, 12).map((voice) => (
                    <blockquote key={voice.id} className="cp-lib-highlight">
                      <p>{sanitizeDisplayText(voice.quote)}</p>
                      {voice.context ? <span className="cp-lib-muted">{sanitizeDisplayText(voice.context)}</span> : null}
                    </blockquote>
                  ))}
                </div>
              </details>
            ) : null}

            {authorityRefs.length > 0 ? (
              <details className="cp-lib-details">
                <summary className="cp-lib-details-summary">
                  研究依据与专业参考口径（{authorityRefs.length} 项）
                  <LibraryChevron />
                </summary>
                <div className="cp-lib-details-body">
                  {authorityRefs.map((ref, idx) => (
                    <div key={`${ref.topic}-${idx}`} className="cp-lib-ref-item">
                      <strong>{ref.topic}</strong>
                      {ref.summary ? <p className="cp-lib-muted">{ref.summary}</p> : null}
                      {ref.source ? <p className="cp-lib-evidence-source">{ref.source}</p> : null}
                    </div>
                  ))}
                </div>
              </details>
            ) : null}
          </section>
        ) : null}

        {!isImmersiveReader && boundaryNotice ? (
          <p className="cp-boundary-note">{boundaryNotice}</p>
        ) : null}
      </div>

      {/* 双版知识卡海报高清画廊灯箱 */}
      <PosterGalleryLightbox
        open={lightboxOpen && Boolean(selectedCard)}
        card={
          selectedCard
            ? {
                id: selectedCard.id,
                title: selectedCard.title,
                clusterLabel: selectedCard.clusterLabel,
                category: selectedCard.category,
                pairedCardId: isSafetyFirstMode ? undefined : cardLinkedTrainingCards[0]?.cardId,
                pairedCardTitle: isSafetyFirstMode ? undefined : cardLinkedTrainingCards[0]?.title,
              }
            : null
        }
        edition={posterEdition}
        posterUrl={selectedCardPosterUrl}
        posterFailed={selectedCardPosterFailed}
        downloadNotice={posterDownloadState}
        hasPrev={Boolean(prevCard)}
        hasNext={Boolean(nextCard)}
        onClose={() => setLightboxOpen(false)}
        onEditionChange={setPosterEdition}
        onPrev={() => {
          if (prevCard) openCardReader(prevCard);
        }}
        onNext={() => {
          if (nextCard) openCardReader(nextCard);
        }}
        onDownload={(url, title, edition) => void handleDownloadPoster(url, title, edition)}
        onPosterError={() => {
          if (selectedCardPosterKey) {
            setFailedPosterKeys((prev) => ({ ...prev, [selectedCardPosterKey]: true }));
          }
        }}
      />
    </CompanionShell>
  );
}

export const CompanionLibraryView = CompanionLibraryPage;
export default CompanionLibraryPage;
