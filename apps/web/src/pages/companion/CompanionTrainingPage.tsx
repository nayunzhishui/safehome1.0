// Author: Antigravity | Date: 2026-12-03 | Tool created by Antigravity
// 心安处练习卡库与专注练卡工作台（/companion/training）：
// P4-10 重构为「场景口袋卡目录 + 专注练卡主舞台（支持分步勾选、15 秒锚点、执行意图、温度分流话术、现实退路与折叠科学依据）+ 轻量化练后打卡」；
// 100% 兼容 84 张既有卡片 ID 与打卡历史，全 --cp-* 令牌、0 中点、0 内联样式、>=44px 触控。
import React, { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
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
  listCheckins,
  listTrainingCards,
  recommendTrainingCards,
  type CheckinHelpfulness,
  type CheckinRecord,
  type FeedbackEvaluationValue,
  type TrainingCardItem,
} from "../../services/domains/parentCompanionApi";
import { CompanionShell, triggerQuickCardModal } from "../../components/CompanionShell";
import { WritingFeedbackPanel } from "../../components/topic/WritingFeedbackPanel";
import {
  requestWritingFeedback,
  type WritingFeedbackResponse,
} from "../../services/domains/contentLibraryApi";
import { sanitizeParentCopy } from "../../utils/parentCopySanitizer";

const SCORES_0_TO_10 = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10] as const;
const UNSET_SCORE_LABEL = "还没选，点选或拖动滑块";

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

function formatCheckinScore(isSet: boolean, value: number): string {
  if (!isSet) return UNSET_SCORE_LABEL;
  return `${value} / 10${value === 0 ? "（平静）" : ""}`;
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

export function CompanionTrainingPage() {
  useSyncExternalStore(subscribeAuthSession, getAuthSessionRevision, getAuthSessionRevision);
  const location = useLocationState();
  const user = getUser();
  const userId = user?.id || "";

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
  const [keyword, setKeyword] = useState("");
  const [selectedCardId, setSelectedCardId] = useState<string>(
    queryParams.cardId || queryParams.cardIds[0] || "",
  );

  // Interactive Focus-Practice state
  const [checkedSteps, setCheckedSteps] = useState<number[]>([]);
  const [copiedKey, setCopiedKey] = useState<string>("");
  const [checkinOpen, setCheckinOpen] = useState<boolean>(false);

  const [checkinForm, setCheckinForm] = useState<CheckinDraftState>(INITIAL_CHECKIN);
  const [checkinSubmitting, setCheckinSubmitting] = useState(false);
  const [checkinSuccess, setCheckinSuccess] = useState("");
  const [checkinError, setCheckinError] = useState("");
  const [checkinFeedback, setCheckinFeedback] = useState<WritingFeedbackResponse | null>(null);
  const [checkinFeedbackAt, setCheckinFeedbackAt] = useState("");
  const [postPracticeHighTension, setPostPracticeHighTension] = useState(false);

  const [checkins, setCheckins] = useState<CheckinRecord[]>([]);
  const [checkinsLoading, setCheckinsLoading] = useState(false);
  const [checkinsError, setCheckinsError] = useState("");

  const mountedRef = useRef(true);
  const cardsReqSeqRef = useRef(0);
  const checkinsReqSeqRef = useRef(0);
  const copyTimerRef = useRef<number | null>(null);
  const focusStageRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    };
  }, []);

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
    setPostPracticeHighTension(false);
    if (!userId) {
      setCheckins([]);
      setCheckinsError("");
      setCheckinForm(INITIAL_CHECKIN);
    }
  }, [userId]);

  const refreshCheckins = useCallback(() => {
    const seq = ++checkinsReqSeqRef.current;
    if (!userId) {
      setCheckins([]);
      setCheckinsLoading(false);
      setCheckinsError("");
      return;
    }
    setCheckinsLoading(true);
    setCheckinsError("");
    listCheckins({ limit: 12 })
      .then((res) => {
        if (!mountedRef.current || seq !== checkinsReqSeqRef.current) return;
        setCheckins(res.items || []);
        setCheckinsLoading(false);
      })
      .catch((err: unknown) => {
        if (!mountedRef.current || seq !== checkinsReqSeqRef.current) return;
        setCheckinsLoading(false);
        setCheckinsError(err instanceof Error ? err.message : "历史打卡读取失败，请稍后重试。");
      });
  }, [userId]);

  useEffect(() => {
    refreshCheckins();
  }, [refreshCheckins]);

  const cardById = useMemo(() => new Map(cards.map((c) => [c.id, c])), [cards]);
  const selectedCard = useMemo(
    () => (selectedCardId ? cardById.get(selectedCardId) || cards[0] || null : cards[0] || null),
    [selectedCardId, cardById, cards],
  );

  const draft = useResilientDraft<CheckinDraftState>({
    storageKey: `safehome:resilientDraft:checkin:${selectedCard?.id || "none"}`,
    submissionPrefix: "checkin",
    value: checkinForm,
    restore: (values) => setCheckinForm({ ...INITIAL_CHECKIN, ...values }),
    hasContent: (v) =>
      Boolean(v.beforeSet || v.afterSet || v.helpfulnessRating || v.reflection.trim() || v.skipReason.trim()),
  });

  const handleSelectCard = (cardId: string, scrollFocus = false) => {
    setSelectedCardId(cardId);
    setCheckedSteps([]);
    setCopiedKey("");
    setCheckinOpen(false);
    setCheckinForm(INITIAL_CHECKIN);
    setCheckinSuccess("");
    setCheckinError("");
    setCheckinFeedback(null);
    setPostPracticeHighTension(false);
    if (scrollFocus && typeof window !== "undefined" && window.innerWidth <= 960) {
      window.requestAnimationFrame(() => {
        focusStageRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
      });
    }
  };

  const handleToggleStep = (idx: number) => {
    setCheckedSteps((prev) =>
      prev.includes(idx) ? prev.filter((item) => item !== idx) : [...prev, idx],
    );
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

  const stages = useMemo(() => groupTrainingCardsByStage(cards), [cards]);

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
  }, [stages, stageFilter, categoryFilter, keyword]);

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

      await createCheckin({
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
      setPostPracticeHighTension(Boolean(afterSnapshot !== undefined && afterSnapshot >= 8));
      setCheckinSuccess("已记下这次练习尝试，可以继续留意这个小动作在日常里的顺手程度。");
      refreshCheckins();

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
    } catch (err: unknown) {
      if (!mountedRef.current) return;
      setCheckinError(err instanceof Error ? err.message : "打卡暂时没能保存，请检查网络后再试。");
    } finally {
      if (mountedRef.current) setCheckinSubmitting(false);
    }
  };

  const currentAfterHighTension = Boolean(checkinForm.afterSet && checkinForm.emotionAfter >= 8);
  const highRiskCheckin = Boolean(checkinFeedback?.crisis_intercept);
  const nextQuery = `?next=${encodeURIComponent(`${location.pathname}${location.search}`)}`;

  const selectedTheoryClean = useMemo(() => {
    if (!selectedCard) return "";
    return sanitizeParentCopy(selectedCard.theory_source || "");
  }, [selectedCard]);

  const hasTempSplitPhrases = Boolean(selectedCard?.hot_phrase || selectedCard?.calm_phrase);
  const fallbackPhrase = selectedCard?.example_phrase || selectedCard?.example || "";
  const totalSteps = selectedCard?.steps?.length || 0;

  return (
    <CompanionShell
      title="练习卡库"
      subtitle={`共 ${cards.length || 84} 张日常情绪与沟通练习卡，每次挑一张最顺手的就好。`}
    >
      {/* High-risk safety intercept pinned at top */}
      {highRiskCheckin ? (
        <section className="cp-banner-safety" role="alert" aria-live="assertive">
          <h3>此刻先暂停练习，把安全放在第一位</h3>
          <p>
            {checkinFeedback?.safety_guidance?.message ||
              "你在练习反思中提到了需要优先关注安全的线索。现在不必继续打卡，请优先联系身边可信赖的人或官方援助热线。"}
          </p>
          <div className="cp-row">
            <AppLink to="/emergency" className="cp-btn cp-btn-danger">
              立即打开紧急求助（12356 / 120 / 110 / 12338）
            </AppLink>
            <AppLink to="/companion/supervision" className="cp-btn cp-btn-outline">
              提交人工督导关注
            </AppLink>
          </div>
        </section>
      ) : null}

      {/* Recommended Queue Spotlight (only shown when routed with recommendation context) */}
      {recommendedQueue.length > 0 ? (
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
                  { value: "helpful", label: "合拍" },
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
          <span className="cp-help cp-meta-nowrap">当前匹配 {visibleCount} 张</span>
        </div>

        <div className="cp-pills" role="group" aria-label="按阶段筛选">
          <button
            type="button"
            className={`cp-pill${stageFilter === 0 ? " is-active" : ""}`}
            aria-pressed={stageFilter === 0}
            onClick={() => {
              setStageFilter(0);
              setCategoryFilter("");
            }}
          >
            全部 3 个阶段
          </button>
          {stages.map((stage) => (
            <button
              key={stage.level}
              type="button"
              className={`cp-pill${stageFilter === stage.level ? " is-active" : ""}`}
              aria-pressed={stageFilter === stage.level}
              onClick={() => {
                setStageFilter(stage.level);
                setCategoryFilter("");
              }}
            >
              {stage.title}
            </button>
          ))}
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
          {/* Left: Clean Hairline Pocket-Card Catalog */}
          <aside className="cp-trn-catalog" aria-label="练习卡目录">
            {filteredStages.length === 0 ? (
              <div className="cp-trn-empty">
                <p className="cp-help">没有找到匹配的训练卡，可以清空关键词再看看。</p>
              </div>
            ) : (
              filteredStages.map((stage) => (
                <section key={stage.level} className="cp-trn-stage-block">
                  <header className="cp-trn-stage-head">
                    <h2>{stage.title}</h2>
                    <span>{stage.subtitle}</span>
                  </header>

                  {stage.categories.map((cat) => (
                    <div key={cat.key} className="cp-trn-cat-block">
                      <div className="cp-trn-cat-head">
                        <strong className="cp-trn-cat-title">{cat.label}</strong>
                        <span className="cp-help">{cat.cards.length} 张</span>
                      </div>
                      <div className="cp-trn-pocket-list">
                        {cat.cards.map((card) => {
                          const isSelected = selectedCard?.id === card.id;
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
                                {card.duration_minutes ? (
                                  <span className="cp-trn-pocket-time">{card.duration_minutes} 分钟</span>
                                ) : null}
                              </div>
                              <span className="cp-trn-pocket-scene">
                                {card.suitable_scene || card.today_goal || card.purpose || "点击进入专注练习"}
                              </span>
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

          {/* Right: Dedicated Focus-Practice Card Stage */}
          <article
            ref={focusStageRef}
            className="cp-trn-focus"
            aria-labelledby="selected-card-title"
          >
            {selectedCard ? (
              <div className="cp-trn-focus-sheet">
                {/* 1. Card Masthead */}
                <header className="cp-trn-focus-head">
                  <div className="cp-trn-focus-meta">
                    {selectedCard.suitable_scene ? (
                      <span className="cp-trn-scene-label">{selectedCard.suitable_scene}</span>
                    ) : null}
                    {selectedCard.duration_minutes ? (
                      <span className="cp-help">每次约 {selectedCard.duration_minutes} 分钟</span>
                    ) : null}
                    {selectedCard.age_bands && selectedCard.age_bands.length > 0 ? (
                      <span className="cp-help">适用：{selectedCard.age_bands.join("、")}</span>
                    ) : null}
                  </div>
                  <h2 id="selected-card-title" className="cp-trn-focus-title">
                    {selectedCard.user_facing_title || selectedCard.title}
                  </h2>
                  {selectedCard.purpose ? (
                    <p className="cp-trn-focus-purpose">{selectedCard.purpose}</p>
                  ) : null}
                </header>

                {/* 2. Today's 1 Small Goal */}
                {selectedCard.today_goal ? (
                  <div className="cp-trn-callout cp-trn-callout--goal">
                    <span className="cp-trn-callout-kicker">今天只做这一小步</span>
                    <p>{selectedCard.today_goal}</p>
                  </div>
                ) : null}

                {/* 3. 15-Second Immediate Grounding Anchor (if present) */}
                {selectedCard.anchor_15s ? (
                  <div className="cp-trn-callout cp-trn-callout--anchor">
                    <span className="cp-trn-callout-kicker">来不及看全文？先做这 15 秒</span>
                    <p>{selectedCard.anchor_15s}</p>
                  </div>
                ) : null}

                {/* 4. Implementation Intention Trigger (if_then, if present) */}
                {selectedCard.if_then ? (
                  <div className="cp-trn-section">
                    <h3 className="cp-trn-section-title">什么时候用它</h3>
                    <p className="cp-trn-prose">{selectedCard.if_then}</p>
                  </div>
                ) : null}

                {/* 5. Interactive Checkable Practice Steps */}
                {selectedCard.steps && selectedCard.steps.length > 0 ? (
                  <section className="cp-trn-section" aria-label="分步练习清单">
                    <div className="cp-row-between">
                      <h3 className="cp-trn-section-title">按顺序试一遍（点击可勾选）</h3>
                      <span className="cp-help">
                        已完成 {checkedSteps.length} / {totalSteps} 步
                      </span>
                    </div>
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
                                {done ? "✓" : String(i + 1).padStart(2, "0")}
                              </span>
                              <span className="cp-trn-step-text">{step}</span>
                            </button>
                          </li>
                        );
                      })}
                    </ol>
                  </section>
                ) : null}

                {/* 6. Temperature-Split Phrases (hot_phrase / calm_phrase) OR Single Quote */}
                {hasTempSplitPhrases ? (
                  <section className="cp-trn-section" aria-label="按情绪温度分流说法">
                    <h3 className="cp-trn-section-title">可以直接这样说</h3>
                    <div className="cp-trn-phrase-split">
                      {selectedCard.hot_phrase ? (
                        <div className="cp-trn-phrase-box cp-trn-phrase-box--hot">
                          <div className="cp-row-between">
                            <span className="cp-trn-phrase-label">火气上来时（止损短句）</span>
                            <button
                              type="button"
                              className="cp-trn-copy-link"
                              onClick={() => handleCopyPhrase("hot", selectedCard.hot_phrase || "")}
                            >
                              {copiedKey === "hot" ? "已复制" : "复制"}
                            </button>
                          </div>
                          <p className="cp-trn-phrase-quote">“{selectedCard.hot_phrase}”</p>
                        </div>
                      ) : null}
                      {selectedCard.calm_phrase ? (
                        <div className="cp-trn-phrase-box cp-trn-phrase-box--calm">
                          <div className="cp-row-between">
                            <span className="cp-trn-phrase-label">缓下来后再谈（协商句）</span>
                            <button
                              type="button"
                              className="cp-trn-copy-link"
                              onClick={() => handleCopyPhrase("calm", selectedCard.calm_phrase || "")}
                            >
                              {copiedKey === "calm" ? "已复制" : "复制"}
                            </button>
                          </div>
                          <p className="cp-trn-phrase-quote">“{selectedCard.calm_phrase}”</p>
                        </div>
                      ) : null}
                    </div>
                  </section>
                ) : fallbackPhrase ? (
                  <section className="cp-trn-section" aria-label="参考说法">
                    <div className="cp-row-between">
                      <h3 className="cp-trn-section-title">可以直接这样说</h3>
                      <button
                        type="button"
                        className="cp-trn-copy-link"
                        onClick={() => handleCopyPhrase("single", fallbackPhrase)}
                      >
                        {copiedKey === "single" ? "已复制" : "复制这句话"}
                      </button>
                    </div>
                    <blockquote className="cp-trn-single-quote">“{fallbackPhrase}”</blockquote>
                  </section>
                ) : null}

                {/* 7. Realistic Plan B (when child refuses / talks back / shuts door) */}
                {selectedCard.plan_b ? (
                  <div className="cp-trn-callout cp-trn-callout--planb">
                    <span className="cp-trn-callout-kicker">如果孩子顶嘴、冷脸或不配合</span>
                    <p>{selectedCard.plan_b}</p>
                  </div>
                ) : null}

                {/* 8. Stop Rules (Always clearly visible) */}
                {(selectedCard.stop_rules && selectedCard.stop_rules.length > 0) ||
                (selectedCard.not_suitable_for && selectedCard.not_suitable_for.length > 0) ? (
                  <section className="cp-trn-section cp-trn-stop-section" aria-label="停练边界">
                    <h3 className="cp-trn-section-title">什么时候先停下来</h3>
                    <ul className="cp-trn-stop-list">
                      {(selectedCard.stop_rules || selectedCard.not_suitable_for || []).map((r, i) => (
                        <li key={i}>{r}</li>
                      ))}
                    </ul>
                  </section>
                ) : null}

                {/* 9. Theory Source & Mechanism (Folded by default, sanitized) */}
                {selectedTheoryClean || selectedCard.mechanism ? (
                  <details className="cp-trn-details">
                    <summary>科学依据与原理</summary>
                    <div className="cp-trn-details-body">
                      {selectedCard.mechanism ? <p>{sanitizeParentCopy(selectedCard.mechanism)}</p> : null}
                      {selectedTheoryClean ? <p className="cp-help">{selectedTheoryClean}</p> : null}
                    </div>
                  </details>
                ) : null}

                {/* 10. Lightweight On-Demand Post-Practice Check-in */}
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
                      {!user ? (
                        <div className="cp-stack-sm">
                          <p className="cp-help">登录后可以保存练习前后情绪变化与个人反思，方便在复盘页查看哪种方式最合拍。</p>
                          <div>
                            <AppLink to={`/login${nextQuery}`} className="cp-btn cp-btn-primary cp-btn-sm">
                              去登录并记录打卡
                            </AppLink>
                          </div>
                        </div>
                      ) : (
                        <form className="cp-stack" onSubmit={handleSubmitCheckin}>
                          {/* Before Score 0-10 */}
                          <div className="cp-field">
                            <div className="cp-row-between">
                              <label className="cp-label" htmlFor="checkin-before-range">
                                练习前紧绷分（0–10，可选）
                              </label>
                              <span className="cp-help">
                                {formatCheckinScore(checkinForm.beforeSet, checkinForm.emotionBefore)}
                              </span>
                            </div>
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
                                  className={`cp-score-btn${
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
                              <span className="cp-help">
                                {formatCheckinScore(checkinForm.afterSet, checkinForm.emotionAfter)}
                              </span>
                            </div>
                            <input
                              id="checkin-after-range"
                              type="range"
                              min={0}
                              max={10}
                              step={1}
                              value={checkinForm.emotionAfter}
                              onChange={(e) =>
                                setCheckinForm((prev) => ({
                                  ...prev,
                                  emotionAfter: Number(e.target.value),
                                  afterSet: true,
                                }))
                              }
                              className={`cp-range${checkinForm.afterSet ? "" : " is-unset"}`}
                            />
                            <div className="cp-trn-score-grid" role="group" aria-label="练习后情绪强度点选">
                              {SCORES_0_TO_10.map((s) => (
                                <button
                                  key={`a-${s}`}
                                  type="button"
                                  className={`cp-score-btn${
                                    checkinForm.afterSet && checkinForm.emotionAfter === s ? " is-active" : ""
                                  }`}
                                  aria-pressed={checkinForm.afterSet && checkinForm.emotionAfter === s}
                                  onClick={() =>
                                    setCheckinForm((prev) => ({
                                      ...prev,
                                      emotionAfter: s,
                                      afterSet: true,
                                    }))
                                  }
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
                                  className={`cp-pill${
                                    checkinForm.helpfulnessRating === opt.value ? " is-active" : ""
                                  }`}
                                  aria-pressed={checkinForm.helpfulnessRating === opt.value}
                                  onClick={() =>
                                    setCheckinForm((prev) => ({
                                      ...prev,
                                      helpfulnessRating:
                                        prev.helpfulnessRating === opt.value ? "" : opt.value,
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
                            <textarea
                              id="checkin-reflection"
                              className="cp-textarea cp-textarea--compact"
                              value={checkinForm.reflection}
                              onChange={(e) =>
                                setCheckinForm((prev) => ({ ...prev, reflection: e.target.value }))
                              }
                              placeholder="这次做到哪一步？下次想在哪句话上再放轻一点？"
                            />
                          </div>

                          {checkinError ? (
                            <div className="cp-banner cp-banner-warn" role="alert">
                              {checkinError}
                            </div>
                          ) : null}
                          {checkinSuccess ? (
                            <div className="cp-banner cp-banner-info" role="status">
                              {checkinSuccess}
                            </div>
                          ) : null}

                          <div>
                            <button
                              type="submit"
                              className="cp-btn cp-btn-primary"
                              disabled={checkinSubmitting}
                            >
                              {checkinSubmitting ? "正在保存打卡…" : "保存这次练习"}
                            </button>
                          </div>
                        </form>
                      )}

                      {checkinFeedback && !highRiskCheckin ? (
                        <div className="cp-trn-feedback-wrap">
                          <WritingFeedbackPanel result={checkinFeedback} savedAt={checkinFeedbackAt} />
                        </div>
                      ) : null}
                    </div>
                  ) : null}
                </section>
              </div>
            ) : null}
          </article>
        </div>
      )}

      {/* Recent Checkin History */}
      {user ? (
        <section className="cp-trn-history" aria-labelledby="checkin-history-heading">
          <h2 id="checkin-history-heading" className="cp-card-title">
            近期练习记录
          </h2>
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
          ) : checkins.length === 0 ? (
            <p className="cp-help">还没有练习打卡记录，挑一张 1 分钟的卡片试完后记下第一笔。</p>
          ) : (
            <div className="cp-grid-2">
              {checkins.map((item) => {
                const matchedCard = cardById.get(item.card_id);
                return (
                  <div key={item.id} className="cp-timeline-item">
                    <div>
                      <strong>{matchedCard?.user_facing_title || matchedCard?.title || item.card_id}</strong>
                      <p className="cp-help cp-meta-offset">
                        {item.emotion_before != null || item.emotion_after != null
                          ? `练前 ${item.emotion_before ?? "-"} → 练后 ${item.emotion_after ?? "-"}${item.emotion_after === 0 ? "（平静）" : ""}`
                          : "已完成一次练习"}
                      </p>
                      {item.reflection ? (
                        <p className="cp-copy-soft cp-meta-offset">{item.reflection}</p>
                      ) : null}
                    </div>
                    <span className="cp-help cp-meta-nowrap">
                      {String(item.created_at || "").slice(5, 16).replace("T", " ")}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      ) : null}
    </CompanionShell>
  );
}
