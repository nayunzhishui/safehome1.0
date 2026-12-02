// Author: Antigravity | Date: 2026-12-02 | Tool created by Antigravity
// 心安处练习卡库与打卡（/companion/training）：恢复 11.25 原版 84 张 3 阶段训练卡库、推荐队列与练习打卡，
// 按阶段三标准加固登录态同步、异步竞态守卫、高紧绷/高危直达 /emergency、无内联样式与 >=44px 触控。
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
import { CompanionMediaStrip } from "../../components/CompanionMediaStrip";
import { CompanionShell, triggerQuickCardModal } from "../../components/CompanionShell";
import { WritingFeedbackPanel } from "../../components/topic/WritingFeedbackPanel";
import {
  requestWritingFeedback,
  type WritingFeedbackResponse,
} from "../../services/domains/contentLibraryApi";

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
  const reflectionRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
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

  // Clear per-account state when switching account / logging out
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

  const handleSelectCard = (cardId: string) => {
    setSelectedCardId(cardId);
    setCheckinForm(INITIAL_CHECKIN);
    setCheckinSuccess("");
    setCheckinError("");
    setCheckinFeedback(null);
    setPostPracticeHighTension(false);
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
                ...(c.tags || []),
                ...(c.suitable_for || []),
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
        if (nextQueue[0]) setSelectedCardId(nextQueue[0].id);
        setRecEvalNotice(
          evaluation === "uncomfortable"
            ? "已暂停优先推荐这张卡并等待人工复核，已为你换上下一张备选练习。"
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
      setCheckinSuccess("已记录这次练习尝试。可以先留意这个小动作对自己回应方式的帮助。");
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

  return (
    <CompanionShell
      title="练习卡库与练习打卡"
      subtitle={`共收录 ${cards.length || 84} 张分阶段亲子情绪练习卡，按自己的节奏挑 1 张就好`}
    >
      {/* High-risk safety intercept pinned at top */}
      {highRiskCheckin ? (
        <section className="cp-banner-safety" role="alert" aria-live="assertive">
          <h3>此刻先暂停练习，把安全放在第一位</h3>
          <p>
            {checkinFeedback?.safety_guidance?.message ||
              "你在练习反思中提到了需要优先关注安全的线索。现在不必继续打卡，请优先联系身边可信赖的人或官方免费援助热线。"}
          </p>
          <div className="cp-row">
            <AppLink to="/emergency" className="cp-btn cp-btn-danger">
              立即打开免费紧急求助（12356 / 120 / 110 / 12338）
            </AppLink>
            <AppLink to="/companion/supervision" className="cp-btn cp-btn-outline">
              提交人工督导关注
            </AppLink>
          </div>
        </section>
      ) : null}

      {/* Companion Pre-Practice Video / Honest Text Guide Strip */}
      <CompanionMediaStrip
        explainerId="SA-04"
        kicker="练习前置导览短片"
        fallbackTitle="怎么挑一张最顺手的练习卡，不用一次做完所有步骤"
        fallbackDuration="约 75 秒"
        steps={[
          "按此刻精力挑 1 张 1–3 分钟的小练习，不追求连胜或打卡满分。",
          "练完后顺手标一下情绪温度变化，没下降也很正常，只是如实观察。",
          "在简短反思框里写一句具体体验，提交后即可看到三段即时回应并可语音播报。",
        ]}
        vagueExample="做完了，感觉一般。"
        concreteExample="刚才催睡前先试了三秒暂停，虽然孩子还是磨蹭了一会儿，但我声音没抬高，自己也没那么自责。"
        writingPrompt="做完任意一张卡片后，在右侧写一句你最真实的小发现即可。"
        defaultExpanded={false}
        onReadyToWrite={() => reflectionRef.current?.focus()}
      />

      {/* Recommended Queue Spotlight */}
      {recommendedQueue.length > 0 ? (
        <section className="cp-card cp-card-tint cp-stack-sm" aria-labelledby="rec-spotlight-heading">
          <div className="cp-row-between">
            <div>
              <span className="cp-kicker">为你匹配的推荐练习</span>
              <h2 id="rec-spotlight-heading" className="cp-card-title">
                优先推荐：{recommendedQueue[0].user_facing_title || recommendedQueue[0].title}
              </h2>
            </div>
            <button
              type="button"
              className="cp-btn cp-btn-primary cp-btn-sm"
              onClick={() => handleSelectCard(recommendedQueue[0].id)}
            >
              打开并开始练习
            </button>
          </div>
          <p className="cp-copy-soft">
            {recommendedQueue[0].purpose || "不必一次做完所有步骤，今天只需完成第一步。"}
          </p>
          {user ? (
            <div className="cp-row">
              <span className="cp-help">这张推荐合拍吗？</span>
              {(
                [
                  { value: "helpful", label: "合拍" },
                  { value: "does_not_match", label: "不太贴切（换下一张）" },
                  { value: "uncomfortable", label: "有点不舒服（停推并换卡）" },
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

      {/* Search & Stage Filter Toolbar */}
      <section className="cp-card cp-stack-sm" aria-label="训练卡检索">
        <div className="cp-row">
          <input
            type="search"
            className="cp-input cp-trn-search"
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
            placeholder="搜索训练卡标题、亲子场景或关键词（例如：作业、停顿、呼吸、修复）"
            aria-label="搜索训练卡"
          />
          <span className="cp-badge cp-badge-green">当前显示 {visibleCount} 张</span>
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
              本阶段全部类别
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
        <div className="cp-split-main-aside">
          {/* Left: 3-Stage Catalog */}
          <div className="cp-stack">
            {filteredStages.length === 0 ? (
              <div className="cp-card-soft">
                <p className="cp-help">没有找到匹配的训练卡，可以清空关键词试试。</p>
              </div>
            ) : (
              filteredStages.map((stage) => (
                <section key={stage.level} className="cp-card cp-stack">
                  <div>
                    <h2 className="cp-card-title">{stage.title}</h2>
                    <p className="cp-card-subtitle">{stage.subtitle}</p>
                  </div>
                  {stage.categories.map((cat) => (
                    <div key={cat.key} className="cp-stack-sm">
                      <div className="cp-row-between">
                        <strong className="cp-trn-cat-title">{cat.label}</strong>
                        <span className="cp-help">{cat.cards.length} 张</span>
                      </div>
                      <div className="cp-grid-2">
                        {cat.cards.map((card) => {
                          const isSelected = selectedCard?.id === card.id;
                          return (
                            <button
                              key={card.id}
                              type="button"
                              className={`cp-quick-card-btn${isSelected ? " is-active" : ""}`}
                              aria-pressed={isSelected}
                              onClick={() => handleSelectCard(card.id)}
                            >
                              <div className="cp-row-between">
                                <strong>{card.user_facing_title || card.title}</strong>
                                {card.duration_minutes ? (
                                  <span className="cp-badge">约 {card.duration_minutes} 分钟</span>
                                ) : null}
                              </div>
                              <span>
                                {(card.purpose || card.suitable_scene || "点击查看具体步骤与停练提示").slice(0, 48)}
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
          </div>

          {/* Right: Sticky Card Detail + Practice Check-in Drawer */}
          <aside className="cp-stack cp-trn-sticky">
            {selectedCard ? (
              <section className="cp-card cp-stack" aria-labelledby="selected-card-title">
                <div>
                  <div className="cp-row-between">
                    <span className="cp-kicker">训练卡详情</span>
                    {selectedCard.duration_minutes ? (
                      <span className="cp-badge cp-badge-green">
                        每次约 {selectedCard.duration_minutes} 分钟
                      </span>
                    ) : null}
                  </div>
                  <h2 id="selected-card-title" className="cp-card-title cp-trn-detail-title">
                    {selectedCard.user_facing_title || selectedCard.title}
                  </h2>
                  {selectedCard.purpose ? (
                    <p className="cp-card-subtitle">{selectedCard.purpose}</p>
                  ) : null}
                </div>

                {selectedCard.mechanism ? (
                  <div className="cp-card-soft cp-stack-xs">
                    <strong className="cp-trn-subhead">为什么这一步有帮助</strong>
                    <p className="cp-copy-soft">{selectedCard.mechanism}</p>
                  </div>
                ) : null}

                {selectedCard.steps && selectedCard.steps.length > 0 ? (
                  <div className="cp-stack-sm">
                    <strong className="cp-trn-subhead">练习步骤</strong>
                    <ol className="cp-step-list">
                      {selectedCard.steps.map((step, i) => (
                        <li key={i} className="cp-step-item">
                          <span className="cp-step-num">{String(i + 1).padStart(2, "0")}</span>
                          <span>{step}</span>
                        </li>
                      ))}
                    </ol>
                  </div>
                ) : null}

                {selectedCard.example_phrase || selectedCard.example ? (
                  <div className="cp-card-tint cp-stack-xs">
                    <strong className="cp-trn-subhead">参考说法</strong>
                    <p className="cp-copy-body">
                      “{selectedCard.example_phrase || selectedCard.example}”
                    </p>
                  </div>
                ) : null}

                {/* Stop Rules ALWAYS prominently visible */}
                {(selectedCard.stop_rules && selectedCard.stop_rules.length > 0) ||
                (selectedCard.not_suitable_for && selectedCard.not_suitable_for.length > 0) ? (
                  <div className="cp-banner cp-banner-warn">
                    <strong>停练规则与适用边界</strong>
                    <ul className="cp-trn-stop-list">
                      {(selectedCard.stop_rules || selectedCard.not_suitable_for || []).map((r, i) => (
                        <li key={i}>{r}</li>
                      ))}
                    </ul>
                  </div>
                ) : null}

                {/* Practice Check-in Form (0-10 NO DEFAULT; 0 = 平静) */}
                <div className="cp-section-divider cp-stack-sm">
                  <h3 className="cp-card-title">练习打卡（可选打分，不设默认值）</h3>

                  {!user ? (
                    <div className="cp-card-soft cp-stack-sm">
                      <p className="cp-help">登录后可以保存练习前后情绪变化与个人反思。</p>
                      <div>
                        <AppLink to={`/login${nextQuery}`} className="cp-btn cp-btn-primary cp-btn-sm">
                          去登录并记录打卡
                        </AppLink>
                      </div>
                    </div>
                  ) : (
                    <form className="cp-stack-sm" onSubmit={handleSubmitCheckin}>
                      {/* Before Score 0-10 */}
                      <div className="cp-field">
                        <div className="cp-row-between">
                          <label className="cp-label" htmlFor="checkin-before-range">
                            练习前情绪强度（0–10）
                          </label>
                          <span className="cp-badge">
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
                              {s === 0 ? "0" : s}
                              {s === 0 ? <small>平静</small> : null}
                            </button>
                          ))}
                        </div>
                      </div>

                      {/* After Score 0-10 */}
                      <div className="cp-field">
                        <div className="cp-row-between">
                          <label className="cp-label" htmlFor="checkin-after-range">
                            练习后情绪强度（0–10）
                          </label>
                          <span className="cp-badge">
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
                              {s === 0 ? "0" : s}
                              {s === 0 ? <small>平静</small> : null}
                            </button>
                          ))}
                        </div>
                      </div>

                      {/* High-tension grounding prompt after practice (>= 8) */}
                      {currentAfterHighTension || postPracticeHighTension ? (
                        <div className="cp-banner cp-banner-warn" role="status">
                          <p className="cp-copy-soft">
                            练习后紧绷分仍偏高（8 分以上）完全正常，说明此刻身体需要更多缓冲。先不必勉强继续，可以用 3 秒急救缓一缓，或直接联系免费官方热线。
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
                              免费紧急求助（12356 / 120 / 110 / 12338）
                            </AppLink>
                          </div>
                        </div>
                      ) : null}

                      {/* Helpfulness */}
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
                          简短反思（可选）
                        </label>
                        <textarea
                          ref={reflectionRef}
                          id="checkin-reflection"
                          className="cp-textarea cp-textarea--compact"
                          value={checkinForm.reflection}
                          onChange={(e) =>
                            setCheckinForm((prev) => ({ ...prev, reflection: e.target.value }))
                          }
                          placeholder="这次做到哪一步？下次想轻一点尝试什么？"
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

                      <button
                        type="submit"
                        className="cp-btn cp-btn-primary cp-btn-full"
                        disabled={checkinSubmitting}
                      >
                        {checkinSubmitting ? "正在保存打卡…" : "记录这次练习"}
                      </button>
                    </form>
                  )}

                  {checkinFeedback && !highRiskCheckin ? (
                    <div className="cp-trn-feedback-wrap">
                      <WritingFeedbackPanel result={checkinFeedback} savedAt={checkinFeedbackAt} />
                    </div>
                  ) : null}
                </div>
              </section>
            ) : null}
          </aside>
        </div>
      )}

      {/* Recent Checkin History */}
      {user ? (
        <section className="cp-card cp-stack-sm" aria-labelledby="checkin-history-heading">
          <h2 id="checkin-history-heading" className="cp-card-title">
            我的历史练习打卡
          </h2>
          {checkinsLoading ? (
            <p className="cp-help" aria-live="polite">
              正在读取历史练习打卡…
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
            <p className="cp-help">还没有练习打卡记录，挑一张 1 分钟的练习卡片试试看。</p>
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
                          : "未打分完成"}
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
