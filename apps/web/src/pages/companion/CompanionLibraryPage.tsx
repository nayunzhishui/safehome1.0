// Author: Antigravity | Date: 2026-12-07 | Tool created by Antigravity
// 科普精读与内容库页（Web-04）：青瓷米纸编辑部画册 + 单栏静心精读 + 气话换法 + 陪伴故事。
// 100% --cp-* CSS 变量，零原始色值，零 border-left 装饰竖线，与松动完美工坊共享云同步收藏闭环。
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CompanionShell } from "../../components/CompanionShell";
import {
  normalizePhraseSceneLabel,
  normalizePhraseText,
  useLibraryCollectionSync,
} from "../../components/topic/perfectionismCloudSync";
import { AppLink, navigate, useLocationState } from "../../router";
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

const ALLOWED_TABS: readonly LibraryTab[] = ["cards", "stories", "phrases"];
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
    scenes: ["养育完美主义", "情绪性养育", "跨诊断情绪", "家长自身情绪"],
    keywords: ["自责", "发火", "内疚", "完美", "苛责", "吼", "失控", "情绪", "焦虑"],
  },
];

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
  if (route.startsWith("/companion/library") || route.startsWith("/companion/topic") || route === "/emergency") {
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
  const {
    tonightPhrases,
    savedCardIds,
    readCardIds,
    toggleTonightPhrase,
    toggleSavedCard,
    toggleReadCard,
  } = useLibraryCollectionSync();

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
  const [onlySavedCards, setOnlySavedCards] = useState(false);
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

  // Single-column active reader items
  const [selectedCardId, setSelectedCardId] = useState<string>(() => {
    const id = params.get("id") || "";
    return params.get("card") || (id.startsWith("s") ? "" : id);
  });
  const [visibleCardCount, setVisibleCardCount] = useState<number>(INITIAL_VISIBLE_CARDS);
  const [visibleSwapCount, setVisibleSwapCount] = useState(INITIAL_VISIBLE_SWAPS);
  const [visiblePhraseCount, setVisiblePhraseCount] = useState(INITIAL_VISIBLE_PHRASES);
  const [cardNextSteps, setCardNextSteps] = useState<ContentNextStepItem[]>([]);
  const [storyTrainingSteps, setStoryTrainingSteps] = useState<ContentNextStepItem[]>([]);
  const [selectedStoryId, setSelectedStoryId] = useState<string>(() => {
    const id = params.get("id") || "";
    return id.startsWith("s") ? id : "";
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
      if (reqId.startsWith("s")) {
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

  // Load safe next-steps for active card
  useEffect(() => {
    if (!selectedCard) {
      setCardNextSteps([]);
      return;
    }
    let active = true;
    getNextStep(`article:${selectedCard.id}`)
      .then((res) => {
        if (!active) return;
        const items = Array.isArray(res.next) ? res.next : [];
        setCardNextSteps(
          items.filter((step) => step.type === "article" || step.type === "topic" || step.type === "story"),
        );
      })
      .catch(() => {
        if (active) setCardNextSteps([]);
      });
    return () => {
      active = false;
    };
  }, [selectedCard]);

  // Load linked training cards for active story
  useEffect(() => {
    if (!selectedStory) {
      setStoryTrainingSteps([]);
      return;
    }
    let active = true;
    getNextStep(`story:${selectedStory.id}`)
      .then((res) => {
        if (!active) return;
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
  }, [selectedStory]);

  const storyLinkedTrainingCards = useMemo<LinkedTrainingCard[]>(() => {
    if (!selectedStory) return [];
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
  }, [selectedStory, storyTrainingSteps]);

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
      if (onlySavedCards && !savedCardIds.includes(item.id)) return false;
      if (activeCluster !== "all" && item.clusterKey !== activeCluster) return false;
      if (!kw) return true;
      return (
        item.title.toLowerCase().includes(kw) ||
        item.body.toLowerCase().includes(kw) ||
        item.handNote.toLowerCase().includes(kw) ||
        item.clusterLabel.toLowerCase().includes(kw) ||
        item.scene.toLowerCase().includes(kw)
      );
    });
  }, [cards, activeCluster, searchQuery, onlySavedCards, savedCardIds]);

  useEffect(() => {
    setVisibleCardCount(INITIAL_VISIBLE_CARDS);
    setVisibleSwapCount(INITIAL_VISIBLE_SWAPS);
    setVisiblePhraseCount(INITIAL_VISIBLE_PHRASES);
  }, [activeCluster, searchQuery, activeTab, onlySavedCards]);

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

  const filteredSwaps = useMemo(() => {
    const kw = searchQuery.trim().toLowerCase();
    return allSwaps.filter((item) => {
      const key = matchClusterKey(item.scene, item.raw_phrase, item.better_phrase);
      if (activeCluster !== "all" && key !== activeCluster) return false;
      if (!kw) return true;
      return (
        item.raw_phrase.toLowerCase().includes(kw) ||
        item.child_reaction.toLowerCase().includes(kw) ||
        item.better_phrase.toLowerCase().includes(kw)
      );
    });
  }, [allSwaps, activeCluster, searchQuery]);

  const filteredPhrases = useMemo(() => {
    const kw = searchQuery.trim().toLowerCase();
    return allPhrases.filter((item) => {
      const key = matchClusterKey(item.scene, item.text, item.group);
      if (activeCluster !== "all" && key !== activeCluster) return false;
      if (!kw) return true;
      return (
        item.text.toLowerCase().includes(kw) ||
        (item.group || "").toLowerCase().includes(kw) ||
        (item.scene || "").toLowerCase().includes(kw)
      );
    });
  }, [allPhrases, activeCluster, searchQuery]);

  const filteredVoices = useMemo(() => {
    const kw = searchQuery.trim().toLowerCase();
    return allVoices.filter((item) => {
      const key = matchClusterKey(item.scene, item.quote, item.context);
      if (activeCluster !== "all" && key !== activeCluster) return false;
      if (!kw) return true;
      return item.quote.toLowerCase().includes(kw) || (item.context || "").toLowerCase().includes(kw);
    });
  }, [allVoices, activeCluster, searchQuery]);

  const visibleSwaps = filteredSwaps.slice(0, visibleSwapCount);
  const visiblePhrases = filteredPhrases.slice(0, visiblePhraseCount);
  const remainingSwapCount = Math.max(0, filteredSwaps.length - visibleSwaps.length);
  const remainingPhraseCount = Math.max(0, filteredPhrases.length - visiblePhraseCount);

  const activeSceneGuide = useMemo(() => {
    if (activeCluster === "all") return null;
    const option = SCENE_CLUSTERS.find((item) => item.key === activeCluster);
    if (!option) return null;
    return (
      phraseScenes.find((meta) => option.scenes.includes(meta.scene)) ||
      phraseScenes.find((meta) => matchClusterKey(meta.scene, meta.heading) === activeCluster) ||
      null
    );
  }, [phraseScenes, activeCluster]);

  const tonightSet = useMemo(
    () => new Set(tonightPhrases.map((p) => normalizePhraseText(p))),
    [tonightPhrases],
  );

  const handleCopy = useCallback(async (id: string, text: string) => {
    const ok = await copyTextToClipboard(text);
    if (ok) {
      setCopiedId(id);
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
  }, []);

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
    setActiveTab(tab);
    setSelectedCardId("");
    setSelectedStoryId("");
    updateUrlQuery({ tab, card: "", id: "" });
  };

  const handleClusterSelect = (cluster: ClusterKey) => {
    setActiveCluster(cluster);
    if (selectedCardId) setSelectedCardId("");
    if (selectedStoryId) setSelectedStoryId("");
    updateUrlQuery({ cluster, card: "", id: "" });
  };

  const openCardReader = (card: DecoratedCard) => {
    setActiveTab("cards");
    setSelectedCardId(card.id);
    setPosterDownloadState("");
    updateUrlQuery({ tab: "cards", card: card.id });
    if (typeof window !== "undefined") window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const closeCardReader = () => {
    setSelectedCardId("");
    setPosterDownloadState("");
    updateUrlQuery({ tab: "cards", card: "" });
  };

  const openStoryReader = (story: DecoratedStory) => {
    setActiveTab("stories");
    setSelectedStoryId(story.id);
    updateUrlQuery({ tab: "stories", id: story.id });
    if (typeof window !== "undefined") window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const closeStoryReader = () => {
    setSelectedStoryId("");
    updateUrlQuery({ tab: "stories", id: "" });
  };

  return (
    <CompanionShell title="内容库">
      <div className={`cp-lib-column${!isImmersiveReader ? " cp-lib-column--catalog" : ""}`}>
        {/* 顶部分类下划线页签 + 同行右置搜索 + 7 簇单行横滑筛选 */}
        {!isImmersiveReader ? (
          <section className="cp-lib-panel" aria-label="科普精读筛选">
            <div className="cp-lib-topbar-row">
              <div className="cp-lib-tabs" role="tablist" aria-label="阅读分区">
                <button
                  type="button"
                  className={`cp-lib-tab${activeTab === "cards" ? " is-active" : ""}`}
                  role="tab"
                  aria-selected={activeTab === "cards"}
                  onClick={() => handleTabChange("cards")}
                >
                  <span>家长知识卡</span>
                  {!loading && !errorMessage ? (
                    <span className="cp-lib-count cp-tabular">{cards.length}</span>
                  ) : null}
                </button>
                <button
                  type="button"
                  className={`cp-lib-tab${activeTab === "stories" ? " is-active" : ""}`}
                  role="tab"
                  aria-selected={activeTab === "stories"}
                  onClick={() => handleTabChange("stories")}
                >
                  <span>陪伴故事</span>
                  {!loading && !errorMessage ? (
                    <span className="cp-lib-count cp-tabular">{stories.length}</span>
                  ) : null}
                </button>
                <button
                  type="button"
                  className={`cp-lib-tab${activeTab === "phrases" ? " is-active" : ""}`}
                  role="tab"
                  aria-selected={activeTab === "phrases"}
                  onClick={() => handleTabChange("phrases")}
                >
                  <span>说法与气话换法</span>
                  {!loading && !errorMessage ? (
                    <span className="cp-lib-count cp-tabular">{allSwaps.length + allPhrases.length}</span>
                  ) : null}
                </button>
              </div>

              <div className="cp-lib-search-row">
                <input
                  type="search"
                  className="cp-lib-search"
                  value={searchQuery}
                  onChange={(event) => setSearchQuery(event.target.value)}
                  placeholder="搜一个眼下的词：催作业、发火、睡前…"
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

        {/* ==================== 分区一：家长知识卡（画册目录 / 单栏精读正文） ==================== */}
        {!loading && !errorMessage && activeTab === "cards" && selectedCard ? (
          <article className="cp-lib-article" aria-labelledby="cp-lib-card-title">
            <div className="cp-lib-article-nav">
              <button type="button" className="cp-btn cp-btn-ghost cp-btn-sm" onClick={closeCardReader}>
                ← 返回知识卡列表
              </button>
              <div className="cp-lib-article-actions">
                <span className="cp-lib-badge">{selectedCard.clusterLabel}</span>
                <button
                  type="button"
                  className={`cp-btn cp-btn-sm ${
                    savedCardIds.includes(selectedCard.id) ? "cp-btn-tonal" : "cp-btn-outline"
                  }`}
                  aria-pressed={savedCardIds.includes(selectedCard.id)}
                  onClick={() => toggleSavedCard(selectedCard.id)}
                >
                  {savedCardIds.includes(selectedCard.id) ? "已收藏" : "收藏"}
                </button>
                <button
                  type="button"
                  className={`cp-btn cp-btn-sm ${
                    readCardIds.includes(selectedCard.id) ? "cp-btn-tonal" : "cp-btn-outline"
                  }`}
                  aria-pressed={readCardIds.includes(selectedCard.id)}
                  onClick={() => toggleReadCard(selectedCard.id)}
                >
                  {readCardIds.includes(selectedCard.id) ? "已读" : "标记已读"}
                </button>
              </div>
            </div>

            <header className="cp-lib-article-head">
              <h2 id="cp-lib-card-title" className="cp-lib-article-title">
                {selectedCard.title}
              </h2>
            </header>

            <section className="cp-lib-prose">
              <p>{selectedCard.body}</p>
              {selectedCard.handNote ? (
                <blockquote className="cp-lib-highlight">
                  <span className="cp-lib-highlight-label">先记住这一句</span>
                  <p>{selectedCard.handNote}</p>
                </blockquote>
              ) : null}
            </section>

            {selectedCard.evidencePlain ? (
              <section className="cp-lib-section">
                <h3>为什么会这样</h3>
                <p>{selectedCard.evidencePlain}</p>
              </section>
            ) : null}

            {selectedCard.childResponseGuide ? (
              <section className="cp-lib-section cp-lib-section--warm">
                <h3>如果孩子顶嘴或沉默，可以这样接话</h3>
                <p>{selectedCard.childResponseGuide}</p>
              </section>
            ) : null}

            {selectedCard.tonightMicroStep ? (
              <section className="cp-lib-section cp-lib-section--soft">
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
              </section>
            ) : null}

            {/* 可选折叠：双风格视觉笔记海报预览 + 一键保存当前海报图 */}
            <details className="cp-lib-details" open>
              <summary className="cp-lib-details-summary">
                查看并保存这张知识卡的图文海报版
                <LibraryChevron />
              </summary>
              <div className="cp-lib-details-body">
                {(() => {
                  const posterUrl = resolvePosterUrl(selectedCard.id, posterEdition);
                  const posterKey = `${posterEdition}:${selectedCard.id}`;
                  const hasAnyEdition = Boolean(posterLookup.get(selectedCard.id));
                  const canShowPoster = Boolean(posterUrl && !failedPosterKeys[posterKey]);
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

                        {canShowPoster && posterUrl ? (
                          <button
                            type="button"
                            className="cp-btn cp-btn-secondary cp-btn-sm"
                            onClick={() => void handleDownloadPoster(posterUrl, selectedCard.title, posterEdition)}
                          >
                            保存当前海报图
                          </button>
                        ) : null}
                      </div>

                      {posterDownloadState ? (
                        <p className="cp-help" role="status" aria-live="polite">
                          {posterDownloadState}
                        </p>
                      ) : null}

                      {canShowPoster && posterUrl ? (
                        <img
                          className="cp-lib-poster-img"
                          src={posterUrl}
                          alt={`${selectedCard.title} 图文海报`}
                          loading="lazy"
                          onError={() =>
                            setFailedPosterKeys((prev) => ({
                              ...prev,
                              [posterKey]: true,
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
              <AppLink className="cp-btn cp-btn-ghost cp-btn-sm" to="/companion/topic">
                进入松动完美工坊
              </AppLink>
              {cardNextSteps
                .map((step) => ({ step, route: resolveSafe2CRoute(step.id) }))
                .filter((entry): entry is { step: ContentNextStepItem; route: string } => Boolean(entry.route))
                .slice(0, 2)
                .map(({ step, route }) => (
                  <AppLink key={step.id} className="cp-btn cp-btn-ghost cp-btn-sm" to={route}>
                    延伸阅读：{sanitizeDisplayText(step.title)}
                  </AppLink>
                ))}
            </footer>
          </article>
        ) : null}

        {!loading && !errorMessage && activeTab === "cards" && !selectedCard ? (
          <section className="cp-lib-list" aria-label="家长知识卡画册目录">
            <div className="cp-lib-list-head">
              <div className="cp-lib-head-title-group">
                <h2>
                  {activeCluster === "all" ? "家长知识卡画册" : clusterLabelForKey(activeCluster)}
                </h2>
                <span className="cp-lib-muted cp-tabular">共 {filteredCards.length} 篇</span>
                {savedCardIds.length > 0 ? (
                  <button
                    type="button"
                    className={`cp-lib-saved-toggle${onlySavedCards ? " is-active" : ""}`}
                    aria-pressed={onlySavedCards}
                    onClick={() => setOnlySavedCards((prev) => !prev)}
                  >
                    {onlySavedCards ? "查看全部" : `已收藏 ${savedCardIds.length}`}
                  </button>
                ) : null}
              </div>
              <div className="cp-lib-edition-switch" role="group" aria-label="切换知识卡画册版本">
                <button
                  type="button"
                  className={`cp-lib-edition-btn${posterEdition === "watercolor" ? " is-active" : ""}`}
                  aria-pressed={posterEdition === "watercolor"}
                  onClick={() => setPosterEdition("watercolor")}
                >
                  手账水彩版
                </button>
                <button
                  type="button"
                  className={`cp-lib-edition-btn${posterEdition === "celadon" ? " is-active" : ""}`}
                  aria-pressed={posterEdition === "celadon"}
                  onClick={() => setPosterEdition("celadon")}
                >
                  青瓷书页版
                </button>
              </div>
            </div>

            {filteredCards.length === 0 ? (
              <div className="cp-lib-panel">
                <p className="cp-lib-muted">这一筛选下暂时没有匹配的知识卡，可以清空搜索词或切回「全部」。</p>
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
                                src={posterUrl}
                                alt={`${card.title}（${posterEdition === "watercolor" ? "手账水彩版" : "青瓷书页版"}）`}
                                loading="lazy"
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

        {/* ==================== 分区二：陪伴故事（暖调米纸杂志流 / 单栏精读 + 关联训练卡直达） ==================== */}
        {!loading && !errorMessage && activeTab === "stories" && selectedStory ? (
          <article className="cp-lib-article" aria-labelledby="cp-lib-story-title">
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
              <h2 id="cp-lib-story-title" className="cp-lib-article-title">
                {selectedStory.title}
              </h2>
              {selectedStory.summary ? <p className="cp-lib-story-lead">{selectedStory.summary}</p> : null}
            </header>

            {selectedStory.situation ? (
              <section className="cp-lib-section">
                <h3>当时的现场</h3>
                <p>{selectedStory.situation}</p>
              </section>
            ) : null}

            {selectedStory.usualResponse ? (
              <section className="cp-lib-section cp-lib-section--warm">
                <h3>卡住的那一刻</h3>
                <p>{selectedStory.usualResponse}</p>
              </section>
            ) : null}

            {selectedStory.supportiveResponse ? (
              <section className="cp-lib-section cp-lib-section--soft">
                <h3>换了一个温和稳住的做法</h3>
                <p>{selectedStory.supportiveResponse}</p>
              </section>
            ) : null}

            {selectedStory.insight ? (
              <section className="cp-lib-prose">
                <h3>留给自己的启发</h3>
                <p>{selectedStory.insight}</p>
              </section>
            ) : null}

            {/* 关联训练卡直达 */}
            <section className="cp-lib-section cp-lib-story-cards" aria-label="关联训练卡直达">
              <div className="cp-lib-section-head">
                <h3>关联训练卡直达</h3>
                <AppLink className="cp-text-link" to="/companion/training">
                  查看全部练习卡
                </AppLink>
              </div>
              {storyLinkedTrainingCards.length > 0 ? (
                <div className="cp-lib-story-card-list">
                  {storyLinkedTrainingCards.map((item) => (
                    <AppLink
                      key={item.cardId}
                      to={`/companion/training?card_id=${encodeURIComponent(item.cardId)}`}
                      className="cp-lib-story-card-link"
                    >
                      <strong>{item.title}</strong>
                      <span aria-hidden="true">去练这张卡 →</span>
                    </AppLink>
                  ))}
                </div>
              ) : (
                <div className="cp-lib-story-card-list">
                  <AppLink to="/companion/training" className="cp-lib-story-card-link">
                    <strong>进入练习卡库，挑一张 1 分钟轻练习</strong>
                    <span aria-hidden="true">去练习 →</span>
                  </AppLink>
                </div>
              )}
            </section>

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
              <AppLink className="cp-btn cp-btn-ghost cp-btn-sm" to="/companion/topic">
                去松动完美工坊
              </AppLink>
            </footer>
          </article>
        ) : null}

        {!loading && !errorMessage && activeTab === "stories" && !selectedStory ? (
          <section className="cp-lib-list" aria-label="陪伴故事杂志列表">
            <div className="cp-lib-list-head">
              <div className="cp-lib-head-title-group">
                <h2>{activeCluster === "all" ? "全部陪伴故事" : `${clusterLabelForKey(activeCluster)}陪伴故事`}</h2>
                <span className="cp-lib-muted cp-tabular">共 {filteredStories.length} 篇</span>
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

        {/* ==================== 分区三：温和说法与气话换法（高亮右侧「稳住重说」+ 一键收藏到今晚试一句） ==================== */}
        {!loading && !errorMessage && activeTab === "phrases" ? (
          <section className="cp-lib-list" aria-label="温和说法与气话换法">
            {activeSceneGuide?.action_tip ? (
              <div className="cp-lib-scene-tip">
                <strong>
                  {normalizePhraseSceneLabel(sanitizeDisplayText(activeSceneGuide.heading || activeSceneGuide.scene))}，先稳住这一步
                </strong>
                <p>{sanitizeDisplayText(activeSceneGuide.action_tip)}</p>
              </div>
            ) : null}

            <div className="cp-lib-list-head">
              <div className="cp-lib-head-title-group">
                <h2>气话换法对照</h2>
                <span className="cp-lib-muted cp-tabular">共 {filteredSwaps.length} 组</span>
              </div>
              <AppLink className="cp-btn cp-btn-outline cp-btn-sm" to="/companion/topic?workshop=phrases">
                去工坊练翻卡
              </AppLink>
            </div>

            {filteredSwaps.length === 0 ? (
              <div className="cp-lib-panel">
                <p className="cp-lib-muted">当前筛选下暂无气话换法，可以清空搜索词或切换回「全部」。</p>
              </div>
            ) : (
              <div className="cp-lib-contrast-list">
                {visibleSwaps.map((swap) => {
                  const rawDisplay = formatQuotedPhrase(swap.raw_phrase);
                  const betterClean = stripOuterQuotes(swap.better_phrase);
                  const betterDisplay = formatQuotedPhrase(swap.better_phrase);
                  const copyKey = `swap-${swap.id}`;
                  const isCollected = Boolean(betterClean && tonightSet.has(betterClean));
                  const sceneBadge =
                    activeCluster === "all"
                      ? normalizePhraseSceneLabel(
                          sanitizeDisplayText(swap.scene) ||
                            clusterLabelForKey(matchClusterKey(swap.scene, swap.raw_phrase, swap.better_phrase)),
                        )
                      : "";
                  return (
                    <article key={swap.id} className="cp-lib-contrast-card">
                      <div className={`cp-lib-contrast-top${!sceneBadge ? " is-actions-only" : ""}`}>
                        {sceneBadge ? <span className="cp-lib-badge">{sceneBadge}</span> : null}
                        <div className="cp-lib-contrast-actions">
                          <button
                            type="button"
                            className={`cp-lib-save-btn${isCollected ? " is-saved" : ""}`}
                            aria-pressed={isCollected}
                            onClick={() => toggleTonightPhrase(betterClean)}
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
                <span className="cp-lib-muted cp-tabular">共 {filteredPhrases.length} 句</span>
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
                  const isCollected = Boolean(phraseClean && tonightSet.has(phraseClean));
                  return (
                    <article key={phrase.id} className="cp-lib-quote-item">
                      {(activeCluster === "all" || phrase.group) ? (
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
                        </div>
                      ) : null}
                      <p className="cp-lib-quote-text">{phraseDisplay}</p>
                      <div className="cp-lib-contrast-actions">
                        <button
                          type="button"
                          className={`cp-lib-save-btn${isCollected ? " is-saved" : ""}`}
                          aria-pressed={isCollected}
                          onClick={() => toggleTonightPhrase(phraseClean)}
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
    </CompanionShell>
  );
}

export const CompanionLibraryView = CompanionLibraryPage;
export default CompanionLibraryPage;
