// Author: Antigravity | Date: 2026-11-24 | Tool created by Antigravity
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { AppLink, navigate, useLocationState } from "../../router";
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

const ALLOWED_TABS: LibraryTab[] = ["cards", "stories", "phrases"];

function resolveSourceBadge(item: {
  source_label?: string;
  source_type?: string;
  is_example?: boolean;
}): { label: string; tone: "literature" | "real" | "synthetic" } {
  if (item.source_label) {
    const tone =
      item.source_type === "real"
        ? "real"
        : item.source_type === "ai" || item.is_example
          ? "synthetic"
          : "literature";
    return { label: item.source_label, tone };
  }
  if (item.is_example || item.source_type === "ai" || item.source_type === "example") {
    return { label: "情境合成示例", tone: "synthetic" };
  }
  if (item.source_type === "real") {
    return { label: "真实访谈改编", tone: "real" };
  }
  return { label: "文献案例整理", tone: "literature" };
}

function cleanAuthorityRefs(refs: AuthorityRefItem[] | undefined): AuthorityRefItem[] {
  if (!Array.isArray(refs)) return [];
  return refs.filter((item) => {
    const topic = String(item?.topic || "").trim();
    return Boolean(topic && !topic.startsWith(":") && !topic.startsWith("---"));
  });
}

async function copyTextToClipboard(text: string): Promise<boolean> {
  const clean = text.trim();
  if (!clean) return false;
  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(clean);
      return true;
    } catch {
      // Fallback to execCommand below
    }
  }
  if (typeof document !== "undefined") {
    try {
      const textarea = document.createElement("textarea");
      textarea.value = clean;
      textarea.style.position = "fixed";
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

const SCOPED_CSS = `
.cp-lib {
  display: grid;
  gap: 20px;
  color: var(--cp-ink, #173c43);
}
.cp-lib-hero {
  background: var(--cp-surface, #fffdf9);
  border: 1px solid var(--cp-line, #e7e1d6);
  border-radius: 18px;
  padding: 24px 26px;
  display: grid;
  gap: 14px;
}
.cp-lib-hero__top {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: flex-start;
  gap: 16px;
}
.cp-lib-hero__kicker {
  display: inline-block;
  font-size: 12.5px;
  font-weight: 500;
  letter-spacing: 0.03em;
  color: var(--cp-primary, #23666e);
}
.cp-lib-hero h1 {
  margin: 6px 0 6px;
  font-family: var(--cp-font-serif, Georgia, serif);
  font-size: clamp(22px, 2.4vw, 28px);
  font-weight: 500;
  line-height: 1.28;
  color: var(--cp-ink, #173c43);
}
.cp-lib-hero p {
  margin: 0;
  color: var(--cp-muted, #536e73);
  line-height: 1.65;
  max-width: 760px;
}
.cp-lib-tabs {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
}
.cp-lib-tab {
  min-height: 44px;
  padding: 8px 18px;
  border-radius: 12px;
  border: 1px solid var(--cp-line, #e7e1d6);
  background: var(--cp-surface, #fffdf9);
  color: var(--cp-ink-soft, #31545a);
  font-size: 14px;
  font-weight: 500;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  gap: 8px;
  transition: background-color 0.16s ease, border-color 0.16s ease, color 0.16s ease;
}
.cp-lib-tab:hover {
  border-color: var(--cp-control, #6d9294);
  background: var(--cp-paper, #f6f4ef);
}
.cp-lib-tab--active {
  background: var(--cp-soft, #e2f0ed);
  border-color: var(--cp-primary, #23666e);
  color: var(--cp-primary, #23666e);
  font-weight: 600;
}
.cp-lib-tab--active:hover {
  background: var(--cp-soft, #e2f0ed);
}
.cp-lib-tab__count {
  font-size: 12px;
  padding: 1px 7px;
  border-radius: 6px;
  background: rgba(35, 102, 110, 0.1);
  color: var(--cp-primary, #23666e);
}
.cp-lib-tab--active .cp-lib-tab__count {
  background: rgba(35, 102, 110, 0.16);
  color: var(--cp-primary, #23666e);
}
.cp-lib-toolbar {
  display: grid;
  gap: 12px;
  background: var(--safe-card, #fffdfa);
  border: 1px solid var(--safe-line, #e1d8cc);
  border-radius: 16px;
  padding: 16px 18px;
}
.cp-lib-toolbar__row {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: center;
  gap: 12px;
}
.cp-lib-search {
  flex: 1 1 260px;
  min-height: 42px;
  padding: 8px 14px;
  border-radius: 12px;
  border: 1px solid var(--safe-line, #d7d0c4);
  background: #fff;
  color: var(--safe-ink, #242b27);
  font-size: 14px;
}
.cp-lib-edition-switch {
  display: inline-flex;
  background: #eef3ef;
  padding: 4px;
  border-radius: 12px;
  gap: 4px;
}
.cp-lib-edition-btn {
  min-height: 36px;
  padding: 6px 14px;
  border-radius: 9px;
  border: 0;
  background: transparent;
  color: var(--safe-muted, #55625b);
  font-size: 13px;
  font-weight: 700;
  cursor: pointer;
}
.cp-lib-edition-btn--active {
  background: #fff;
  color: var(--safe-green-deep, #2f5f48);
  box-shadow: 0 2px 8px rgba(36, 43, 39, 0.08);
}
.cp-lib-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.cp-lib-chip {
  min-height: 34px;
  padding: 5px 13px;
  border-radius: 999px;
  border: 1px solid var(--safe-line, #dfd8cc);
  background: #fff;
  color: var(--safe-ink, #2d3832);
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
}
.cp-lib-chip--active {
  background: #e6f2ec;
  border-color: var(--safe-green, #4e7c6b);
  color: var(--safe-green-deep, #2f5f48);
}
.cp-lib-card-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(238px, 1fr));
  gap: 18px;
}
.cp-lib-poster-card {
  background: var(--cp-surface, #fffdf9);
  border: 1px solid var(--cp-line, #e7e1d6);
  border-radius: 16px;
  overflow: hidden;
  display: flex;
  flex-direction: column;
  text-align: left;
  padding: 0;
  cursor: pointer;
  transition: border-color 0.16s ease;
}
.cp-lib-poster-card:hover {
  border-color: var(--cp-primary, #23666e);
}
.cp-lib-poster-thumb {
  width: 100%;
  aspect-ratio: 3 / 4;
  background: var(--cp-paper, #f6f4ef);
  position: relative;
  overflow: hidden;
  display: flex;
  align-items: center;
  justify-content: center;
}
.cp-lib-poster-thumb img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}
.cp-lib-poster-fallback {
  padding: 20px;
  display: grid;
  gap: 8px;
  text-align: left;
  color: var(--safe-green-deep, #2f5f48);
}
.cp-lib-poster-body {
  padding: 14px 15px 16px;
  display: grid;
  gap: 8px;
  flex: 1;
}
.cp-lib-poster-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  align-items: center;
}
.cp-lib-tag {
  display: inline-flex;
  align-items: center;
  font-size: 11px;
  font-weight: 700;
  padding: 3px 8px;
  border-radius: 999px;
  background: #edf4f0;
  color: var(--safe-green-deep, #2f5f48);
}
.cp-lib-tag--warm {
  background: #fff1e4;
  color: #8f4e1d;
}
.cp-lib-tag--muted {
  background: #f0f2f0;
  color: #546059;
}
.cp-lib-poster-body h3 {
  margin: 0;
  font-size: 15px;
  line-height: 1.4;
  color: var(--safe-ink, #242b27);
}
.cp-lib-poster-note {
  margin: 0;
  font-size: 12.5px;
  line-height: 1.5;
  color: var(--safe-muted, #606c65);
}
.cp-lib-modal-backdrop {
  position: fixed;
  inset: 0;
  background: rgba(20, 30, 25, 0.58);
  z-index: 1200;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;
}
.cp-lib-modal {
  background: var(--safe-card, #fffdfa);
  border-radius: 22px;
  max-width: 1080px;
  width: 100%;
  max-height: 90vh;
  overflow: hidden;
  display: grid;
  grid-template-rows: auto 1fr;
  box-shadow: 0 24px 64px rgba(15, 25, 20, 0.28);
}
.cp-lib-modal__header {
  padding: 16px 22px;
  border-bottom: 1px solid var(--safe-line, #e4ddd1);
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: center;
  gap: 12px;
}
.cp-lib-modal__grid {
  display: grid;
  grid-template-columns: minmax(280px, 0.9fr) minmax(0, 1.25fr);
  overflow-y: auto;
}
.cp-lib-modal__media {
  padding: 22px;
  background: #f6f2ea;
  border-right: 1px solid var(--safe-line, #e4ddd1);
  display: grid;
  gap: 12px;
  align-content: start;
}
.cp-lib-modal__poster {
  width: 100%;
  border-radius: 14px;
  box-shadow: 0 10px 26px rgba(36, 43, 39, 0.14);
  cursor: zoom-in;
  display: block;
}
.cp-lib-modal__content {
  padding: 24px 26px;
  display: grid;
  gap: 16px;
  align-content: start;
}
.cp-lib-block {
  background: #fff;
  border: 1px solid var(--safe-line, #e6dfd4);
  border-radius: 14px;
  padding: 14px 16px;
  display: grid;
  gap: 8px;
}
.cp-lib-block--accent {
  background: #f2f8f4;
  border-color: #cde0d5;
}
.cp-lib-block--warm {
  background: #fff9f2;
  border-color: #f0dcc6;
}
.cp-lib-block h4 {
  margin: 0;
  font-size: 14px;
  color: var(--safe-green-deep, #2f5f48);
}
.cp-lib-block p {
  margin: 0;
  font-size: 14.5px;
  line-height: 1.72;
  white-space: pre-line;
}
.cp-lib-stories-layout {
  display: grid;
  grid-template-columns: minmax(270px, 0.82fr) minmax(0, 1.38fr);
  gap: 18px;
  align-items: start;
}
.cp-lib-story-list {
  display: grid;
  gap: 10px;
  max-height: 760px;
  overflow-y: auto;
  padding-right: 4px;
}
.cp-lib-story-item {
  width: 100%;
  text-align: left;
  padding: 14px 16px;
  border-radius: 14px;
  border: 1px solid var(--safe-line, #e1d8cc);
  background: var(--safe-card, #fffdfa);
  cursor: pointer;
  display: grid;
  gap: 6px;
}
.cp-lib-story-item--active {
  border-color: var(--safe-green-deep, #2f5f48);
  background: #f1f8f4;
  box-shadow: inset 3px 0 0 var(--safe-green-deep, #2f5f48);
}
.cp-lib-story-reader {
  background: var(--safe-card, #fffdfa);
  border: 1px solid var(--safe-line, #e1d8cc);
  border-radius: 18px;
  padding: 24px 26px;
  display: grid;
  gap: 18px;
}
.cp-lib-swap-grid {
  display: grid;
  gap: 14px;
}
.cp-lib-swap-card {
  background: var(--safe-card, #fffdfa);
  border: 1px solid var(--safe-line, #e1d8cc);
  border-radius: 16px;
  padding: 16px;
  display: grid;
  gap: 12px;
}
.cp-lib-swap-cols {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 12px;
}
.cp-lib-swap-col {
  border-radius: 12px;
  padding: 12px 14px;
  display: grid;
  gap: 6px;
  align-content: start;
}
.cp-lib-swap-col--raw {
  background: #fdf3f2;
  border: 1px solid #f2d4d0;
}
.cp-lib-swap-col--hear {
  background: #fff8ed;
  border: 1px solid #f0dec2;
}
.cp-lib-swap-col--better {
  background: #eef7f1;
  border: 1px solid #c6e0cf;
}
.cp-lib-phrase-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(310px, 1fr));
  gap: 12px;
}
.cp-lib-phrase-card {
  background: #fff;
  border: 1px solid var(--safe-line, #e2dbd0);
  border-radius: 14px;
  padding: 14px 16px;
  display: grid;
  gap: 10px;
  align-content: space-between;
}
.cp-lib-btn {
  min-height: 36px;
  padding: 6px 14px;
  border-radius: 10px;
  border: 1px solid var(--safe-green, #4e7c6b);
  background: var(--safe-green-deep, #2f5f48);
  color: #fff;
  font-size: 13px;
  font-weight: 700;
  cursor: pointer;
  text-decoration: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
}
.cp-lib-btn--ghost {
  background: #fff;
  color: var(--safe-green-deep, #2f5f48);
  border-color: #c8d8cf;
}
.cp-lib-btn--ghost:hover {
  background: #f1f7f3;
}
.cp-lib-lightbox {
  position: fixed;
  inset: 0;
  background: rgba(12, 18, 15, 0.88);
  z-index: 1400;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 20px;
  gap: 14px;
}
.cp-lib-lightbox img {
  max-width: min(92vw, 760px);
  max-height: 82vh;
  border-radius: 14px;
  box-shadow: 0 20px 60px rgba(0, 0, 0, 0.5);
}
@media (max-width: 920px) {
  .cp-lib-modal__grid,
  .cp-lib-stories-layout,
  .cp-lib-swap-cols {
    grid-template-columns: 1fr;
  }
  .cp-lib-modal__media {
    border-right: 0;
    border-bottom: 1px solid var(--safe-line, #e4ddd1);
  }
  .cp-lib-story-list {
    max-height: 320px;
  }
}
`;

export function CompanionLibraryPage() {
  const location = useLocationState();
  const params = useMemo(() => new URLSearchParams(location.search), [location.search]);

  const initialTab = useMemo<LibraryTab>(() => {
    const raw = params.get("tab") as LibraryTab | null;
    if (raw && ALLOWED_TABS.includes(raw)) return raw;
    const reqId = params.get("id") || "";
    if (reqId.startsWith("s")) return "stories";
    return "cards";
  }, [params]);

  const [activeTab, setActiveTab] = useState<LibraryTab>(initialTab);
  const [loading, setLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState("");
  const [boundaryNotice, setBoundaryNotice] = useState("");

  // Knowledge cards & posters
  const [cards, setCards] = useState<KnowledgeCardItem[]>([]);
  const [stories, setStories] = useState<CompanionStoryItem[]>([]);
  const [posterManifest, setPosterManifest] = useState<PosterManifestResponse | null>(null);
  const [posterEdition, setPosterEdition] = useState<PosterEdition>("watercolor");
  const [failedPosterKeys, setFailedPosterKeys] = useState<Record<string, boolean>>({});

  // Filters & selections
  const [cardScene, setCardScene] = useState<string>(() => params.get("scene") || "全部");
  const [cardSearch, setCardSearch] = useState("");
  const [selectedCard, setSelectedCard] = useState<KnowledgeCardItem | null>(null);
  const [cardNextSteps, setCardNextSteps] = useState<ContentNextStepItem[]>([]);
  const [lightboxCard, setLightboxCard] = useState<KnowledgeCardItem | null>(null);

  const [storyScene, setStoryScene] = useState<string>("全部");
  const [storySearch, setStorySearch] = useState("");
  const [selectedStory, setSelectedStory] = useState<CompanionStoryItem | null>(null);
  const [storyNextSteps, setStoryNextSteps] = useState<ContentNextStepItem[]>([]);

  // Phrase library
  const [phraseScenes, setPhraseScenes] = useState<PhraseSceneMeta[]>([]);
  const [allPhrases, setAllPhrases] = useState<PhraseItem[]>([]);
  const [allSwaps, setAllSwaps] = useState<PhraseSwapItem[]>([]);
  const [allVoices, setAllVoices] = useState<ParentVoiceItem[]>([]);
  const [authorityRefs, setAuthorityRefs] = useState<AuthorityRefItem[]>([]);
  const [voiceDisclosure, setVoiceDisclosure] = useState("");
  const [phraseScene, setPhraseScene] = useState<string>("");
  const [phraseGroup, setPhraseGroup] = useState<string>("全部");
  const [phraseSearch, setPhraseSearch] = useState("");
  const [copiedId, setCopiedId] = useState<string>("");

  // Sync URL query params into tab/scene when external deep link changes
  useEffect(() => {
    const rawTab = params.get("tab") as LibraryTab | null;
    if (rawTab && ALLOWED_TABS.includes(rawTab)) {
      setActiveTab(rawTab);
    }
    const rawScene = params.get("scene");
    if (rawScene) {
      setCardScene(rawScene);
      setPhraseScene(rawScene);
    }
  }, [params]);

  const updateUrlQuery = useCallback(
    (next: { tab?: LibraryTab; scene?: string; id?: string }) => {
      const search = new URLSearchParams(location.search);
      if (next.tab) search.set("tab", next.tab);
      if (next.scene !== undefined) {
        if (!next.scene || next.scene === "全部") search.delete("scene");
        else search.set("scene", next.scene);
      }
      if (next.id !== undefined) {
        if (!next.id) search.delete("id");
        else search.set("id", next.id);
      }
      const qs = search.toString();
      navigate(`${location.pathname}${qs ? `?${qs}` : ""}`, {
        replace: true,
        preserveScroll: true,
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
      setCards(nextCards);
      setStories(nextStories);
      setBoundaryNotice(libraryData.boundary_notice || "");
      setPosterManifest(manifestData);
      if (manifestData?.default_edition === "celadon" || manifestData?.default_edition === "watercolor") {
        setPosterEdition(manifestData.default_edition);
      }

      if (phraseData) {
        const scenes = Array.isArray(phraseData.scenes) ? phraseData.scenes : [];
        setPhraseScenes(scenes);
        setAllPhrases(Array.isArray(phraseData.phrases) ? phraseData.phrases : []);
        setAllSwaps(Array.isArray(phraseData.swaps) ? phraseData.swaps : []);
        setAllVoices(Array.isArray(phraseData.parent_voices) ? phraseData.parent_voices : []);
        setAuthorityRefs(cleanAuthorityRefs(phraseData.authority_refs));
        setVoiceDisclosure(phraseData.voice_disclosure || "");
        setPhraseScene((prev) => {
          if (prev && scenes.some((s) => s.scene === prev)) return prev;
          const queryScene = params.get("scene");
          if (queryScene && scenes.some((s) => s.scene === queryScene)) return queryScene;
          return scenes[0]?.scene || "";
        });
      }

      // Resolve deep link ?id=...
      const requestedId = params.get("id") || "";
      if (requestedId) {
        const matchedCard = nextCards.find((item) => item.id === requestedId);
        const matchedStory = nextStories.find((item) => item.id === requestedId);
        if (matchedCard) {
          setActiveTab("cards");
          setSelectedCard(matchedCard);
        } else if (matchedStory) {
          setActiveTab("stories");
          setSelectedStory(matchedStory);
        }
      } else if (nextStories.length > 0) {
        setSelectedStory((prev) => prev || nextStories[0]);
      }
    } catch (error) {
      const message =
        error instanceof DomainApiError ? error.message : "内容中心暂时无法加载，请稍后重试。";
      setErrorMessage(message);
    } finally {
      setLoading(false);
    }
  }, [params]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  // Load dynamic next-step for selected card
  useEffect(() => {
    if (!selectedCard) {
      setCardNextSteps([]);
      return;
    }
    let cancelled = false;
    getNextStep(`article:${selectedCard.id}`)
      .then((res) => {
        if (!cancelled) setCardNextSteps(Array.isArray(res.next) ? res.next : []);
      })
      .catch(() => {
        if (!cancelled) setCardNextSteps([]);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedCard]);

  // Load dynamic next-step for selected story
  useEffect(() => {
    if (!selectedStory) {
      setStoryNextSteps([]);
      return;
    }
    let cancelled = false;
    getNextStep(`story:${selectedStory.id}`)
      .then((res) => {
        if (!cancelled) setStoryNextSteps(Array.isArray(res.next) ? res.next : []);
      })
      .catch(() => {
        if (!cancelled) setStoryNextSteps([]);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedStory]);

  // Close modals on Escape
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (lightboxCard) {
        setLightboxCard(null);
      } else if (selectedCard) {
        setSelectedCard(null);
        updateUrlQuery({ id: "" });
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [lightboxCard, selectedCard, updateUrlQuery]);

  const posterLookup = useMemo(() => {
    const map = new Map<string, Partial<Record<PosterEdition, string>>>();
    for (const entry of posterManifest?.posters || []) {
      if (!entry?.id) continue;
      map.set(entry.id, {
        watercolor: entry.editions?.watercolor?.filename || `${entry.id}.jpg`,
        celadon: entry.editions?.celadon?.filename || `${entry.id}.jpg`,
      });
    }
    return map;
  }, [posterManifest]);

  const resolvePosterUrl = useCallback(
    (cardId: string, edition: PosterEdition): string => {
      const entry = posterLookup.get(cardId);
      const filename = entry?.[edition] || `${cardId}.jpg`;
      return getPosterImageUrl(edition, filename);
    },
    [posterLookup],
  );

  const cardSceneOptions = useMemo(() => {
    const list = ["全部"];
    for (const item of cards) {
      if (item.scene && !list.includes(item.scene)) list.push(item.scene);
    }
    return list;
  }, [cards]);

  const filteredCards = useMemo(() => {
    const kw = cardSearch.trim().toLowerCase();
    return cards.filter((item) => {
      if (cardScene !== "全部" && item.scene !== cardScene) return false;
      if (!kw) return true;
      return (
        item.id.toLowerCase().includes(kw) ||
        item.title.toLowerCase().includes(kw) ||
        item.body.toLowerCase().includes(kw) ||
        (item.hand_note || "").toLowerCase().includes(kw) ||
        (item.scene || "").toLowerCase().includes(kw) ||
        (item.category || "").toLowerCase().includes(kw)
      );
    });
  }, [cards, cardScene, cardSearch]);

  const storySceneOptions = useMemo(() => {
    const list = ["全部"];
    for (const item of stories) {
      const label = item.tag || item.scene;
      if (label && !list.includes(label)) list.push(label);
    }
    return list;
  }, [stories]);

  const filteredStories = useMemo(() => {
    const kw = storySearch.trim().toLowerCase();
    return stories.filter((item) => {
      const label = item.tag || item.scene;
      if (storyScene !== "全部" && label !== storyScene && item.scene !== storyScene) return false;
      if (!kw) return true;
      return (
        item.title.toLowerCase().includes(kw) ||
        (item.summary || "").toLowerCase().includes(kw) ||
        (item.scene || "").toLowerCase().includes(kw) ||
        (item.insight || "").toLowerCase().includes(kw)
      );
    });
  }, [stories, storyScene, storySearch]);

  useEffect(() => {
    if (filteredStories.length > 0 && (!selectedStory || !filteredStories.some((s) => s.id === selectedStory.id))) {
      setSelectedStory(filteredStories[0]);
    }
  }, [filteredStories, selectedStory]);

  const activeSceneMeta = useMemo(
    () => phraseScenes.find((item) => item.scene === phraseScene) || null,
    [phraseScenes, phraseScene],
  );

  const sceneSwaps = useMemo(() => {
    const kw = phraseSearch.trim().toLowerCase();
    return allSwaps.filter((item) => {
      if (phraseScene && item.scene !== phraseScene) return false;
      if (!kw) return true;
      return (
        item.raw_phrase.toLowerCase().includes(kw) ||
        item.child_reaction.toLowerCase().includes(kw) ||
        item.better_phrase.toLowerCase().includes(kw)
      );
    });
  }, [allSwaps, phraseScene, phraseSearch]);

  const scenePhrases = useMemo(() => {
    const kw = phraseSearch.trim().toLowerCase();
    return allPhrases.filter((item) => {
      if (phraseScene && item.scene !== phraseScene) return false;
      if (phraseGroup !== "全部" && item.group !== phraseGroup) return false;
      if (!kw) return true;
      return (
        item.text.toLowerCase().includes(kw) || (item.group || "").toLowerCase().includes(kw)
      );
    });
  }, [allPhrases, phraseScene, phraseGroup, phraseSearch]);

  const phraseGroupOptions = useMemo(() => {
    const groups = ["全部"];
    for (const item of allPhrases) {
      if (phraseScene && item.scene !== phraseScene) continue;
      if (item.group && !groups.includes(item.group)) groups.push(item.group);
    }
    return groups;
  }, [allPhrases, phraseScene]);

  const sceneVoices = useMemo(() => {
    const kw = phraseSearch.trim().toLowerCase();
    return allVoices.filter((item) => {
      if (phraseScene && item.scene !== phraseScene) return false;
      if (!kw) return true;
      return (
        item.quote.toLowerCase().includes(kw) || (item.context || "").toLowerCase().includes(kw)
      );
    });
  }, [allVoices, phraseScene, phraseSearch]);

  const handleCopy = useCallback(async (id: string, text: string) => {
    const ok = await copyTextToClipboard(text);
    if (ok) {
      setCopiedId(id);
      window.setTimeout(() => {
        setCopiedId((prev) => (prev === id ? "" : prev));
      }, 1800);
    }
  }, []);

  const handleTabChange = (tab: LibraryTab) => {
    setActiveTab(tab);
    updateUrlQuery({ tab, id: "" });
  };

  const openCardDrawer = (card: KnowledgeCardItem) => {
    setSelectedCard(card);
    updateUrlQuery({ tab: "cards", id: card.id });
  };

  const closeCardDrawer = () => {
    setSelectedCard(null);
    updateUrlQuery({ id: "" });
  };

  return (
    <div className="cp-lib">
      <style>{SCOPED_CSS}</style>

      <header className="cp-lib-hero">
        <div className="cp-lib-hero__top">
          <div>
            <span className="cp-lib-hero__kicker">内容库 · 免登录开放阅读</span>
            <h1>知识卡画廊、真实陪伴故事与亲子说法速查库</h1>
            <p>
              汇总 64 张双版知识卡、19 篇非评判陪伴故事，以及 10 大亲子高频场景的 186
              句温和说法、48 组气话换法与 60 条去识别化家长原声，遇到卡壳随时翻开照着用。
            </p>
          </div>
          <AppLink className="cp-lib-btn cp-lib-btn--ghost" to="/companion/courses">
            去看 5 门主题短课 →
          </AppLink>
        </div>

        <nav className="cp-lib-tabs" aria-label="内容中心分类">
          <button
            type="button"
            className={`cp-lib-tab ${activeTab === "cards" ? "cp-lib-tab--active" : ""}`}
            onClick={() => handleTabChange("cards")}
          >
            <span>知识卡与双风格海报</span>
            <span className="cp-lib-tab__count">{cards.length}</span>
          </button>
          <button
            type="button"
            className={`cp-lib-tab ${activeTab === "stories" ? "cp-lib-tab--active" : ""}`}
            onClick={() => handleTabChange("stories")}
          >
            <span>真实陪伴故事</span>
            <span className="cp-lib-tab__count">{stories.length}</span>
          </button>
          <button
            type="button"
            className={`cp-lib-tab ${activeTab === "phrases" ? "cp-lib-tab--active" : ""}`}
            onClick={() => handleTabChange("phrases")}
          >
            <span>说法速查与气话改写</span>
            <span className="cp-lib-tab__count">
              {allPhrases.length} 句 / {allSwaps.length} 换法
            </span>
          </button>
        </nav>
      </header>

      {errorMessage ? (
        <div className="cp-lib-block cp-lib-block--warm" role="alert">
          <h4>内容暂时未能加载</h4>
          <p>{errorMessage}</p>
          <div>
            <button type="button" className="cp-lib-btn" onClick={() => void loadAll()}>
              重新加载
            </button>
          </div>
        </div>
      ) : null}

      {loading ? (
        <div className="cp-lib-block">
          <p>正在整理知识卡、双风格海报与说法速查库，请稍候…</p>
        </div>
      ) : null}

      {/* TAB 1: Knowledge Cards & Dual-Edition Poster Gallery */}
      {!loading && activeTab === "cards" ? (
        <section aria-label="知识卡与双风格海报画廊" style={{ display: "grid", gap: 16 }}>
          <div className="cp-lib-toolbar">
            <div className="cp-lib-toolbar__row">
              <input
                type="search"
                className="cp-lib-search"
                value={cardSearch}
                onChange={(e) => setCardSearch(e.target.value)}
                placeholder="搜索知识卡标题、场景、编号（如 K-01、作业、睡眠、手机）..."
                aria-label="搜索知识卡"
              />
              <div className="cp-lib-edition-switch" role="group" aria-label="切换海报视觉风格">
                <button
                  type="button"
                  className={`cp-lib-edition-btn ${posterEdition === "watercolor" ? "cp-lib-edition-btn--active" : ""}`}
                  onClick={() => setPosterEdition("watercolor")}
                >
                  博物学手账水彩版
                </button>
                <button
                  type="button"
                  className={`cp-lib-edition-btn ${posterEdition === "celadon" ? "cp-lib-edition-btn--active" : ""}`}
                  onClick={() => setPosterEdition("celadon")}
                >
                  青瓷叠层书页版
                </button>
              </div>
            </div>

            <div className="cp-lib-chips" role="group" aria-label="按亲子场景筛选知识卡">
              {cardSceneOptions.map((scene) => (
                <button
                  key={scene}
                  type="button"
                  className={`cp-lib-chip ${cardScene === scene ? "cp-lib-chip--active" : ""}`}
                  onClick={() => {
                    setCardScene(scene);
                    updateUrlQuery({ tab: "cards", scene });
                  }}
                >
                  {scene}
                </button>
              ))}
            </div>
          </div>

          {filteredCards.length === 0 ? (
            <div className="cp-lib-block">
              <p>当前筛选条件下没有找到匹配的知识卡，可以清空搜索词或切换回「全部」场景。</p>
            </div>
          ) : (
            <div className="cp-lib-card-grid">
              {filteredCards.map((card) => {
                const posterKey = `${posterEdition}:${card.id}`;
                const posterUrl = resolvePosterUrl(card.id, posterEdition);
                const failed = Boolean(failedPosterKeys[posterKey]);
                return (
                  <button
                    key={card.id}
                    type="button"
                    className="cp-lib-poster-card"
                    onClick={() => openCardDrawer(card)}
                  >
                    <div className="cp-lib-poster-thumb">
                      {!failed ? (
                        <img
                          src={posterUrl}
                          alt={`${card.id} ${card.title}`}
                          loading="lazy"
                          onError={() =>
                            setFailedPosterKeys((prev) => ({ ...prev, [posterKey]: true }))
                          }
                        />
                      ) : (
                        <div className="cp-lib-poster-fallback">
                          <span className="cp-lib-tag">{card.id}</span>
                          <strong>{card.title}</strong>
                          <small>{card.hand_note || card.body.slice(0, 48)}</small>
                        </div>
                      )}
                    </div>
                    <div className="cp-lib-poster-body">
                      <div className="cp-lib-poster-meta">
                        <span className="cp-lib-tag">{card.scene}</span>
                        {card.category && (
                          <span style={{ fontSize: 12, color: "var(--cp-muted, #536e73)" }}>
                            {card.category}
                          </span>
                        )}
                      </div>
                      <h3>{card.title}</h3>
                      <p className="cp-lib-poster-note">
                        {card.hand_note || `${card.body.slice(0, 56)}…`}
                      </p>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </section>
      ) : null}

      {/* TAB 2: Companion Stories (19 stories) */}
      {!loading && activeTab === "stories" ? (
        <section aria-label="真实陪伴故事" style={{ display: "grid", gap: 16 }}>
          <div className="cp-lib-toolbar">
            <div className="cp-lib-toolbar__row">
              <input
                type="search"
                className="cp-lib-search"
                value={storySearch}
                onChange={(e) => setStorySearch(e.target.value)}
                placeholder="搜索陪伴故事标题、场景或启发关键词..."
                aria-label="搜索陪伴故事"
              />
              <span style={{ fontSize: 13, color: "var(--safe-muted, #606c65)" }}>
                共 {filteredStories.length} 篇陪伴故事（均做去识别化处理）
              </span>
            </div>
            <div className="cp-lib-chips" role="group" aria-label="按主题筛选陪伴故事">
              {storySceneOptions.map((tag) => (
                <button
                  key={tag}
                  type="button"
                  className={`cp-lib-chip ${storyScene === tag ? "cp-lib-chip--active" : ""}`}
                  onClick={() => setStoryScene(tag)}
                >
                  {tag}
                </button>
              ))}
            </div>
          </div>

          <div className="cp-lib-stories-layout">
            <div className="cp-lib-story-list" role="listbox" aria-label="故事目录">
              {filteredStories.map((story) => {
                const badge = resolveSourceBadge(story);
                const isActive = selectedStory?.id === story.id;
                return (
                  <button
                    key={story.id}
                    type="button"
                    className={`cp-lib-story-item ${isActive ? "cp-lib-story-item--active" : ""}`}
                    onClick={() => {
                      setSelectedStory(story);
                      updateUrlQuery({ tab: "stories", id: story.id });
                    }}
                  >
                    <div className="cp-lib-poster-meta">
                      <span className="cp-lib-tag">{story.tag || story.scene}</span>
                      <span
                        className={`cp-lib-tag ${
                          badge.tone === "synthetic" ? "cp-lib-tag--warm" : "cp-lib-tag--muted"
                        }`}
                      >
                        {badge.label}
                      </span>
                      {story.read_time ? (
                        <span style={{ fontSize: 12, color: "var(--safe-muted, #69756e)" }}>
                          {story.read_time}
                        </span>
                      ) : null}
                    </div>
                    <strong style={{ fontSize: 15, lineHeight: 1.4 }}>{story.title}</strong>
                    {story.summary ? (
                      <span
                        style={{
                          fontSize: 13,
                          lineHeight: 1.5,
                          color: "var(--safe-muted, #606c65)",
                        }}
                      >
                        {story.summary}
                      </span>
                    ) : null}
                  </button>
                );
              })}
            </div>

            {selectedStory ? (
              <article className="cp-lib-story-reader">
                <div style={{ display: "grid", gap: 8 }}>
                  <div className="cp-lib-poster-meta">
                    <span className="cp-lib-tag">{selectedStory.scene}</span>
                    {selectedStory.tag && selectedStory.tag !== selectedStory.scene ? (
                      <span className="cp-lib-tag cp-lib-tag--muted">{selectedStory.tag}</span>
                    ) : null}
                    <span className="cp-lib-tag cp-lib-tag--warm">
                      来源标注：{resolveSourceBadge(selectedStory).label}
                    </span>
                    {selectedStory.read_time ? (
                      <span style={{ fontSize: 12.5, color: "var(--safe-muted, #606c65)" }}>
                        {selectedStory.read_time}
                      </span>
                    ) : null}
                  </div>
                  <h2 style={{ margin: 0, fontSize: 22, lineHeight: 1.35 }}>
                    {selectedStory.title}
                  </h2>
                  {selectedStory.summary ? (
                    <p
                      style={{
                        margin: 0,
                        fontSize: 15,
                        color: "var(--safe-green-deep, #2f5f48)",
                        fontWeight: 600,
                        lineHeight: 1.6,
                      }}
                    >
                      {selectedStory.summary}
                    </p>
                  ) : null}
                </div>

                {selectedStory.situation ? (
                  <div className="cp-lib-block">
                    <h4>当时的现场</h4>
                    <p>{selectedStory.situation}</p>
                  </div>
                ) : null}

                {selectedStory.usual_response ? (
                  <div className="cp-lib-block cp-lib-block--warm">
                    <h4>卡住的那一刻 & 心里冒出的念头</h4>
                    <p>{selectedStory.usual_response}</p>
                  </div>
                ) : null}

                {selectedStory.supportive_response ? (
                  <div className="cp-lib-block cp-lib-block--accent">
                    <h4>这一次换了个温和稳住的做法</h4>
                    <p>{selectedStory.supportive_response}</p>
                  </div>
                ) : null}

                {selectedStory.insight ? (
                  <div className="cp-lib-block">
                    <h4>非评判启发（没有完美家长，只有重新接上的瞬间）</h4>
                    <p>{selectedStory.insight}</p>
                  </div>
                ) : null}

                <div
                  style={{
                    display: "flex",
                    flexWrap: "wrap",
                    gap: 10,
                    alignItems: "center",
                    paddingTop: 8,
                    borderTop: "1px solid var(--safe-line, #e6dfd4)",
                  }}
                >
                  {selectedStory.next_id ? (
                    <AppLink className="cp-lib-btn" to={resolveContentRoute(selectedStory.next_id)}>
                      去练关联训练卡：{selectedStory.next_title || selectedStory.next_id} →
                    </AppLink>
                  ) : null}
                  {storyNextSteps
                    .filter((step) => step.id !== selectedStory.next_id)
                    .map((step) => (
                      <AppLink
                        key={step.id}
                        className="cp-lib-btn cp-lib-btn--ghost"
                        to={resolveContentRoute(step.id)}
                      >
                        下一步：{step.title} →
                      </AppLink>
                    ))}
                </div>
              </article>
            ) : (
              <div className="cp-lib-block">
                <p>请从左侧选择一篇陪伴故事开始阅读。</p>
              </div>
            )}
          </div>
        </section>
      ) : null}

      {/* TAB 3: Phrase Library (186 phrases + 48 swaps + 60 voices + authority refs) */}
      {!loading && activeTab === "phrases" ? (
        <section aria-label="说法速查与气话改写" style={{ display: "grid", gap: 18 }}>
          <div className="cp-lib-toolbar">
            <div className="cp-lib-toolbar__row">
              <input
                type="search"
                className="cp-lib-search"
                value={phraseSearch}
                onChange={(e) => setPhraseSearch(e.target.value)}
                placeholder="搜索本场景里的说法、气话改写或家长原声..."
                aria-label="搜索说法库"
              />
              <span style={{ fontSize: 13, color: "var(--safe-muted, #606c65)" }}>
                全库收录 {allPhrases.length} 句说法 · {allSwaps.length} 组气话换法 ·{" "}
                {allVoices.length} 条原声
              </span>
            </div>

            <div className="cp-lib-chips" role="group" aria-label="按 10 大亲子场景切换说法">
              {phraseScenes.map((meta) => (
                <button
                  key={meta.scene}
                  type="button"
                  className={`cp-lib-chip ${phraseScene === meta.scene ? "cp-lib-chip--active" : ""}`}
                  onClick={() => {
                    setPhraseScene(meta.scene);
                    setPhraseGroup("全部");
                    updateUrlQuery({ tab: "phrases", scene: meta.scene });
                  }}
                >
                  {meta.scene}
                  {typeof meta.phrase_count === "number" ? ` (${meta.phrase_count})` : ""}
                </button>
              ))}
            </div>
          </div>

          {activeSceneMeta ? (
            <div className="cp-lib-block cp-lib-block--accent">
              <div
                style={{
                  display: "flex",
                  flexWrap: "wrap",
                  justifyContent: "space-between",
                  gap: 8,
                  alignItems: "center",
                }}
              >
                <h4 style={{ fontSize: 16 }}>
                  {activeSceneMeta.heading || activeSceneMeta.scene} · 现场先稳住这一步
                </h4>
                <span className="cp-lib-tag">
                  本场景 {sceneSwaps.length} 组气话换法 · {scenePhrases.length} 句说法
                </span>
              </div>
              {activeSceneMeta.action_tip ? <p>{activeSceneMeta.action_tip}</p> : null}
              {activeSceneMeta.reply_guides && activeSceneMeta.reply_guides.length > 0 ? (
                <div style={{ display: "grid", gap: 10, marginTop: 6 }}>
                  <strong style={{ fontSize: 13.5, color: "var(--safe-green-deep, #2f5f48)" }}>
                    孩子如果顶嘴或沉默，现场怎么接：
                  </strong>
                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))",
                      gap: 10,
                    }}
                  >
                    {activeSceneMeta.reply_guides.map((guide, index) => {
                      const key = `reply-${activeSceneMeta.scene}-${index}`;
                      return (
                        <div
                          key={key}
                          style={{
                            background: "#fff",
                            border: "1px solid #d2e2d8",
                            borderRadius: 12,
                            padding: 12,
                            display: "grid",
                            gap: 6,
                          }}
                        >
                          <div style={{ fontSize: 12.5, fontWeight: 700, color: "#8f4e1d" }}>
                            {guide.trigger}
                          </div>
                          <div style={{ fontSize: 14, lineHeight: 1.6 }}>{guide.reply}</div>
                          <div>
                            <button
                              type="button"
                              className="cp-lib-btn cp-lib-btn--ghost"
                              onClick={() => void handleCopy(key, guide.reply)}
                            >
                              {copiedId === key ? "已复制接法 ✓" : "一键复制接法"}
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ) : null}
            </div>
          ) : null}

          {/* 48 Swaps Three-Column Comparison */}
          <div style={{ display: "grid", gap: 12 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 10, flexWrap: "wrap" }}>
              <h2 style={{ margin: 0, fontSize: 19 }}>
                气话三栏改写对照（{sceneSwaps.length} 组）
              </h2>
              <span style={{ fontSize: 13, color: "var(--safe-muted, #606c65)" }}>
                脱口而出的气话 → 孩子耳朵里听到的意思 → 稳住底线不伤关系的换法
              </span>
            </div>

            {sceneSwaps.length === 0 ? (
              <div className="cp-lib-block">
                <p>当前搜索条件下暂无匹配的气话改写对照。</p>
              </div>
            ) : (
              <div className="cp-lib-swap-grid">
                {sceneSwaps.map((swap) => (
                  <div key={swap.id} className="cp-lib-swap-card">
                    <div
                      style={{
                        display: "flex",
                        flexWrap: "wrap",
                        justifyContent: "space-between",
                        alignItems: "center",
                        gap: 8,
                      }}
                    >
                      <div className="cp-lib-poster-meta">
                        <span className="cp-lib-tag">{swap.scene}</span>
                      </div>
                      <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                        <button
                          type="button"
                          className="cp-lib-btn cp-lib-btn--ghost"
                          onClick={() => void handleCopy(`swap-${swap.id}`, swap.better_phrase)}
                        >
                          {copiedId === `swap-${swap.id}` ? "已复制换法 ✓" : "复制温和换法"}
                        </button>
                        {swap.card_ids && swap.card_ids.length > 0 ? (
                          <AppLink
                            className="cp-lib-btn cp-lib-btn--ghost"
                            to={`/companion/training?card=${encodeURIComponent(swap.card_ids[0])}`}
                          >
                            关联训练卡 →
                          </AppLink>
                        ) : null}
                      </div>
                    </div>

                    <div className="cp-lib-swap-cols">
                      <div className="cp-lib-swap-col cp-lib-swap-col--raw">
                        <span style={{ fontSize: 12, fontWeight: 600, color: "var(--cp-muted, #536e73)" }}>
                          脱口而出的气话
                        </span>
                        <p style={{ margin: 0, fontSize: 14, lineHeight: 1.65, fontFamily: "var(--cp-font-serif)", color: "var(--cp-ink, #173c43)" }}>
                          {swap.raw_phrase}
                        </p>
                      </div>
                      <div className="cp-lib-swap-col cp-lib-swap-col--hear">
                        <span style={{ fontSize: 12, fontWeight: 700, color: "#92571a" }}>
                          孩子耳朵里听到的意思
                        </span>
                        <p style={{ margin: 0, fontSize: 14, lineHeight: 1.65 }}>
                          {swap.child_reaction}
                        </p>
                      </div>
                      <div className="cp-lib-swap-col cp-lib-swap-col--better">
                        <span style={{ fontSize: 12, fontWeight: 700, color: "#25583e" }}>
                          稳住底线不伤关系的换法
                        </span>
                        <p style={{ margin: 0, fontSize: 14, lineHeight: 1.65, fontWeight: 600 }}>
                          {swap.better_phrase}
                        </p>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Recommended Phrases */}
          <div style={{ display: "grid", gap: 12 }}>
            <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", gap: 10 }}>
              <h2 style={{ margin: 0, fontSize: 19 }}>
                可直接照着说的推荐说法（{scenePhrases.length} 句）
              </h2>
              <div className="cp-lib-chips">
                {phraseGroupOptions.map((grp) => (
                  <button
                    key={grp}
                    type="button"
                    className={`cp-lib-chip ${phraseGroup === grp ? "cp-lib-chip--active" : ""}`}
                    onClick={() => setPhraseGroup(grp)}
                  >
                    {grp}
                  </button>
                ))}
              </div>
            </div>

            {scenePhrases.length === 0 ? (
              <div className="cp-lib-block">
                <p>当前筛选条件下没有匹配的说法。</p>
              </div>
            ) : (
              <div className="cp-lib-phrase-grid">
                {scenePhrases.map((phrase) => (
                  <div key={phrase.id} className="cp-lib-phrase-card">
                    <div style={{ display: "grid", gap: 6 }}>
                      {phrase.group ? (
                        <div className="cp-lib-poster-meta">
                          <span className="cp-lib-tag">{phrase.group}</span>
                        </div>
                      ) : null}
                      <p style={{ margin: 0, fontSize: 15, lineHeight: 1.65 }}>{phrase.text}</p>
                    </div>
                    <div
                      style={{
                        display: "flex",
                        flexWrap: "wrap",
                        justifyContent: "space-between",
                        alignItems: "center",
                        gap: 8,
                        paddingTop: 6,
                        borderTop: "1px dashed #e6e0d6",
                      }}
                    >
                      <button
                        type="button"
                        className="cp-lib-btn cp-lib-btn--ghost"
                        onClick={() => void handleCopy(`phrase-${phrase.id}`, phrase.text)}
                      >
                        {copiedId === `phrase-${phrase.id}` ? "已复制 ✓" : "一键复制"}
                      </button>
                      {phrase.card_ids && phrase.card_ids.length > 0 ? (
                        <AppLink
                          style={{
                            fontSize: 12.5,
                            fontWeight: 700,
                            color: "var(--safe-green-deep, #2f5f48)",
                          }}
                          to={`/companion/training?card=${encodeURIComponent(phrase.card_ids[0])}`}
                        >
                          练对应卡片 →
                        </AppLink>
                      ) : null}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* 60 Parent Voices */}
          {sceneVoices.length > 0 ? (
            <div style={{ display: "grid", gap: 12 }}>
              <div style={{ display: "grid", gap: 4 }}>
                <h2 style={{ margin: 0, fontSize: 19 }}>
                  家长原声共鸣（本场景 {sceneVoices.length} 条）
                </h2>
                {voiceDisclosure ? (
                  <p style={{ margin: 0, fontSize: 13, color: "var(--safe-muted, #606c65)" }}>
                    {voiceDisclosure}
                  </p>
                ) : null}
              </div>
              <div className="cp-lib-phrase-grid">
                {sceneVoices.map((voice) => (
                  <blockquote
                    key={voice.id}
                    className="cp-lib-phrase-card"
                    style={{ margin: 0, background: "#fffbf5" }}
                  >
                    <div className="cp-lib-poster-meta">
                      <span className="cp-lib-tag cp-lib-tag--warm">
                        {voice.source_label || "去识别化家长原声"}
                      </span>
                      {voice.context ? (
                        <span style={{ fontSize: 12, color: "var(--safe-muted, #606c65)" }}>
                          {voice.context}
                        </span>
                      ) : null}
                    </div>
                    <p style={{ margin: 0, fontSize: 14.5, lineHeight: 1.7 }}>{voice.quote}</p>
                  </blockquote>
                ))}
              </div>
            </div>
          ) : null}

          {/* Authority Refs */}
          {authorityRefs.length > 0 ? (
            <div className="cp-lib-block">
              <h4>权威政策与科学研究依据口径</h4>
              <div style={{ display: "grid", gap: 10 }}>
                {authorityRefs.map((ref, idx) => (
                  <div
                    key={`${ref.topic}-${idx}`}
                    style={{
                      padding: "10px 12px",
                      borderRadius: 10,
                      background: "#f8faf8",
                      border: "1px solid #e4ece7",
                      display: "grid",
                      gap: 4,
                    }}
                  >
                    <strong style={{ fontSize: 14, color: "var(--safe-green-deep, #2f5f48)" }}>
                      {ref.topic}
                    </strong>
                    <div style={{ fontSize: 13, color: "var(--safe-muted, #5c6861)" }}>
                      {ref.summary}
                    </div>
                    <div style={{ fontSize: 13.5, lineHeight: 1.6 }}>{ref.source}</div>
                  </div>
                ))}
              </div>
            </div>
          ) : null}
        </section>
      ) : null}

      {boundaryNotice ? (
        <footer
          style={{
            fontSize: 12.5,
            lineHeight: 1.6,
            color: "var(--safe-muted, #68736d)",
            padding: "12px 16px",
            borderRadius: 12,
            background: "#f4f6f4",
          }}
        >
          说明：{boundaryNotice}
        </footer>
      ) : null}

      {/* Card Deep-Read Split Drawer / Modal */}
      {selectedCard ? (
        <div
          className="cp-lib-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label={`知识卡精读：${selectedCard.title}`}
          onClick={(e) => {
            if (e.target === e.currentTarget) closeCardDrawer();
          }}
        >
          <div className="cp-lib-modal">
            <div className="cp-lib-modal__header">
              <div className="cp-lib-poster-meta">
                <span className="cp-lib-tag">{selectedCard.id}</span>
                <span className="cp-lib-tag">{selectedCard.scene}</span>
                <span className="cp-lib-tag cp-lib-tag--warm">
                  {selectedCard.category || "常见疑问"}
                </span>
                <strong style={{ fontSize: 17 }}>{selectedCard.title}</strong>
              </div>
              <button
                type="button"
                className="cp-lib-btn cp-lib-btn--ghost"
                onClick={closeCardDrawer}
              >
                关闭精读
              </button>
            </div>

            <div className="cp-lib-modal__grid">
              <div className="cp-lib-modal__media">
                <div className="cp-lib-edition-switch" style={{ justifySelf: "start" }}>
                  <button
                    type="button"
                    className={`cp-lib-edition-btn ${posterEdition === "watercolor" ? "cp-lib-edition-btn--active" : ""}`}
                    onClick={() => setPosterEdition("watercolor")}
                  >
                    手账水彩版
                  </button>
                  <button
                    type="button"
                    className={`cp-lib-edition-btn ${posterEdition === "celadon" ? "cp-lib-edition-btn--active" : ""}`}
                    onClick={() => setPosterEdition("celadon")}
                  >
                    青瓷书页版
                  </button>
                </div>

                {!failedPosterKeys[`${posterEdition}:${selectedCard.id}`] ? (
                  <img
                    className="cp-lib-modal__poster"
                    src={resolvePosterUrl(selectedCard.id, posterEdition)}
                    alt={`${selectedCard.id} ${selectedCard.title}`}
                    onClick={() => setLightboxCard(selectedCard)}
                    onError={() =>
                      setFailedPosterKeys((prev) => ({
                        ...prev,
                        [`${posterEdition}:${selectedCard.id}`]: true,
                      }))
                    }
                  />
                ) : (
                  <div className="cp-lib-block">
                    <h4>海报加载暂不可用</h4>
                    <p>可继续阅读右侧完整文字与科学依据，或切换另一海报风格版本。</p>
                  </div>
                )}

                <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                  <button
                    type="button"
                    className="cp-lib-btn cp-lib-btn--ghost"
                    onClick={() => setLightboxCard(selectedCard)}
                  >
                    放大查看高清原图
                  </button>
                  <a
                    className="cp-lib-btn cp-lib-btn--ghost"
                    href={resolvePosterUrl(selectedCard.id, posterEdition)}
                    target="_blank"
                    rel="noreferrer"
                    data-hard-nav="true"
                  >
                    新窗口打开原图
                  </a>
                </div>
              </div>

              <div className="cp-lib-modal__content">
                <div className="cp-lib-block cp-lib-block--accent">
                  <h4>核心要点</h4>
                  <p>{selectedCard.body}</p>
                  {selectedCard.hand_note ? (
                    <div
                      style={{
                        fontSize: 13,
                        fontWeight: 700,
                        color: "var(--safe-green-deep, #2f5f48)",
                      }}
                    >
                      手账划重点：{selectedCard.hand_note}
                    </div>
                  ) : null}
                </div>

                {selectedCard.deep_read?.evidence_plain ? (
                  <div className="cp-lib-block">
                    <h4>为什么会这样 · 研究与常见误解拆解</h4>
                    <p>{selectedCard.deep_read.evidence_plain}</p>
                  </div>
                ) : null}

                {selectedCard.deep_read?.child_response_guide ? (
                  <div className="cp-lib-block cp-lib-block--warm">
                    <h4>如果孩子顶嘴或沉默，可以这样温和接话</h4>
                    <p>{selectedCard.deep_read.child_response_guide}</p>
                  </div>
                ) : null}

                {selectedCard.deep_read?.tonight_micro_step ? (
                  <div className="cp-lib-block cp-lib-block--accent">
                    <h4>今晚就能试的一个微动作</h4>
                    <p>{selectedCard.deep_read.tonight_micro_step}</p>
                  </div>
                ) : null}

                {selectedCard.authority_source || selectedCard.evidence_note ? (
                  <div className="cp-lib-block">
                    <h4>科学依据与权威口径</h4>
                    {selectedCard.authority_source ? (
                      <p style={{ fontWeight: 700, fontSize: 13.5 }}>
                        {selectedCard.authority_source}
                      </p>
                    ) : null}
                    {selectedCard.evidence_note ? (
                      <p style={{ fontSize: 13, color: "var(--safe-muted, #5c6861)" }}>
                        {selectedCard.evidence_note}
                      </p>
                    ) : null}
                  </div>
                ) : null}

                <div
                  style={{
                    display: "flex",
                    flexWrap: "wrap",
                    gap: 10,
                    paddingTop: 6,
                    borderTop: "1px solid var(--safe-line, #e6dfd4)",
                  }}
                >
                  {selectedCard.next_id ? (
                    <AppLink className="cp-lib-btn" to={resolveContentRoute(selectedCard.next_id)}>
                      下一步去练：{selectedCard.next_title || selectedCard.next_id} →
                    </AppLink>
                  ) : null}
                  {cardNextSteps
                    .filter((step) => step.id !== selectedCard.next_id)
                    .map((step) => (
                      <AppLink
                        key={step.id}
                        className="cp-lib-btn cp-lib-btn--ghost"
                        to={resolveContentRoute(step.id)}
                      >
                        延伸建议：{step.title} →
                      </AppLink>
                    ))}
                  <AppLink
                    className="cp-lib-btn cp-lib-btn--ghost"
                    to={`/companion/library?tab=phrases&scene=${encodeURIComponent(selectedCard.scene)}`}
                    onClick={() => {
                      setSelectedCard(null);
                      setActiveTab("phrases");
                      setPhraseScene(selectedCard.scene);
                    }}
                  >
                    看「{selectedCard.scene}」同场景说法 →
                  </AppLink>
                </div>
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {/* Full-Screen Poster Lightbox */}
      {lightboxCard ? (
        <div
          className="cp-lib-lightbox"
          role="dialog"
          aria-modal="true"
          aria-label="高清海报原图灯箱"
          onClick={(e) => {
            if (e.target === e.currentTarget) setLightboxCard(null);
          }}
        >
          <img
            src={resolvePosterUrl(lightboxCard.id, posterEdition)}
            alt={`${lightboxCard.id} ${lightboxCard.title} 高清海报`}
          />
          <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center" }}>
            <button
              type="button"
              className="cp-lib-btn"
              onClick={() =>
                setPosterEdition((prev) => (prev === "watercolor" ? "celadon" : "watercolor"))
              }
            >
              切换为{posterEdition === "watercolor" ? "青瓷书页版" : "手账水彩版"}
            </button>
            <button
              type="button"
              className="cp-lib-btn cp-lib-btn--ghost"
              onClick={() => setLightboxCard(null)}
            >
              退出原图预览 (Esc)
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

export const CompanionLibraryView = CompanionLibraryPage;
export default CompanionLibraryPage;
