// Author: Antigravity | Date: 2026-11-24 | Tool created by Antigravity
import React, { useEffect, useMemo, useState } from "react";
import { AppLink, useLocationState } from "../../router";
import { useResilientDraft } from "../../hooks/useResilientDraft";
import { getUser } from "../../services/authState";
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
import { CompanionShell } from "../../components/CompanionShell";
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
  const location = useLocationState();
  const user = getUser();

  const queryParams = useMemo(() => {
    const sp = new URLSearchParams(location.search);
    const cardId = sp.get("card_id") || "";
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

  const [stageFilter, setStageFilter] = useState<number>(0); // 0 = all
  const [categoryFilter, setCategoryFilter] = useState<string>("");
  const [keyword, setKeyword] = useState("");
  const [selectedCardId, setSelectedCardId] = useState<string>(queryParams.cardId || queryParams.cardIds[0] || "");

  const [checkinForm, setCheckinForm] = useState<CheckinDraftState>(INITIAL_CHECKIN);
  const [checkinSubmitting, setCheckinSubmitting] = useState(false);
  const [checkinSuccess, setCheckinSuccess] = useState("");
  const [checkinError, setCheckinError] = useState("");
  const [checkinFeedback, setCheckinFeedback] = useState<WritingFeedbackResponse | null>(null);
  const [checkinFeedbackAt, setCheckinFeedbackAt] = useState("");

  const [checkins, setCheckins] = useState<CheckinRecord[]>([]);
  const [checkinsLoading, setCheckinsLoading] = useState(false);

  // Load 84 training cards (publicly browsable)
  useEffect(() => {
    let active = true;
    setLoading(true);
    setLoadError("");
    listTrainingCards()
      .then((res) => {
        if (!active) return;
        const items = res.items || [];
        setCards(items);
        setLoading(false);

        if (queryParams.cardId) {
          setSelectedCardId(queryParams.cardId);
        } else if (queryParams.cardIds.length > 0) {
          setSelectedCardId(queryParams.cardIds[0]);
        } else if (!selectedCardId && items.length > 0) {
          setSelectedCardId(items[0].id);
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
              if (active) setRecommendedQueue(rec.items || []);
            })
            .catch(() => {});
        }
      })
      .catch((err: unknown) => {
        if (!active) return;
        setLoading(false);
        setLoadError(err instanceof Error ? err.message : "练习卡列表读取失败，请稍后重试。");
      });
    return () => {
      active = false;
    };
  }, [queryParams.cardId, queryParams.cardIds.join(","), queryParams.tags.join(",")]);

  // Load user's checkins history
  const refreshCheckins = () => {
    if (!user) return;
    setCheckinsLoading(true);
    listCheckins({ limit: 12 })
      .then((res) => {
        setCheckins(res.items || []);
        setCheckinsLoading(false);
      })
      .catch(() => setCheckinsLoading(false));
  };

  useEffect(() => {
    refreshCheckins();
  }, [user?.id]);

  const cardById = useMemo(() => new Map(cards.map((c) => [c.id, c])), [cards]);
  const selectedCard = useMemo(
    () => (selectedCardId ? cardById.get(selectedCardId) || null : cards[0] || null),
    [selectedCardId, cardById, cards],
  );

  // Reset checkin UI messages when switching cards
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
      setRecEvalMap((prev) => ({ ...prev, [card.id]: evaluation }));

      // Demote & substitute when does_not_match or uncomfortable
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
      setRecEvalNotice(err instanceof Error ? err.message : "评价暂时没能保存，请稍后再试。");
    } finally {
      setRecEvalSaving(false);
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
      await createCheckin({
        card_id: selectedCard.id,
        diary_id: queryParams.diaryId || undefined,
        completed: true,
        emotion_before: checkinForm.beforeSet ? checkinForm.emotionBefore : undefined,
        emotion_after: checkinForm.afterSet ? checkinForm.emotionAfter : undefined,
        helpfulness_rating: checkinForm.helpfulnessRating || undefined,
        reflection: checkinForm.reflection.trim(),
        skip_reason: checkinForm.skipReason.trim() || undefined,
        client_submission_id: draft.clientSubmissionId,
      });
      draft.clear();
      const reflectionSnapshot = checkinForm.reflection.trim();
      const cardTitleSnapshot = selectedCard.user_facing_title || selectedCard.title;
      const beforeSnapshot = checkinForm.beforeSet ? checkinForm.emotionBefore : undefined;
      const afterSnapshot = checkinForm.afterSet ? checkinForm.emotionAfter : undefined;
      setCheckinForm(INITIAL_CHECKIN);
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
      setCheckinFeedback(wf);
      setCheckinFeedbackAt(new Date().toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" }));
    } catch (err: unknown) {
      setCheckinError(err instanceof Error ? err.message : "打卡暂时没能保存，请检查网络后再试。");
    } finally {
      setCheckinSubmitting(false);
    }
  };

  return (
    <CompanionShell
      title="练习卡库与练习打卡"
      subtitle={`共收录 ${cards.length || 84} 张分阶段亲子情绪练习卡，按自己的节奏挑 1 张就好`}
    >
      {/* Companion Pre-Practice Video Strip */}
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
      />

      {/* Recommended Queue Spotlight (with dynamic demotion on negative feedback) */}
      {recommendedQueue.length > 0 && (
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
          <p className="cp-help" style={{ color: "var(--cp-ink-soft)" }}>
            {recommendedQueue[0].purpose || "不必一次做完所有步骤，今天只需完成第一步。"}
          </p>
          {user && (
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
                  onClick={() => handleEvaluateRecommendation(recommendedQueue[0], opt.value)}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          )}
          {recEvalNotice && <p className="cp-help">{recEvalNotice}</p>}
        </section>
      )}

      {/* Search & Stage Filter Toolbar */}
      <section className="cp-card cp-stack-sm" aria-label="训练卡检索">
        <div className="cp-row">
          <input
            type="search"
            className="cp-input"
            style={{ flex: 1, minWidth: 220 }}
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
              onClick={() => {
                setStageFilter(stage.level);
                setCategoryFilter("");
              }}
            >
              {stage.title}
            </button>
          ))}
        </div>

        {stageFilter !== 0 && (
          <div className="cp-pills" role="group" aria-label="按子类筛选">
            <button
              type="button"
              className={`cp-chip${categoryFilter === "" ? " is-selected" : ""}`}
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
                  onClick={() => setCategoryFilter(categoryFilter === cat.key ? "" : cat.key)}
                >
                  {cat.label}（{cat.cards.length}）
                </button>
              ))}
          </div>
        )}
      </section>

      {loading ? (
        <div className="cp-card">正在加载练习卡库…</div>
      ) : loadError ? (
        <div className="cp-banner cp-banner-warn">{loadError}</div>
      ) : (
        <div className="cp-split-main-aside">
          {/* Left: 3-Stage Catalog */}
          <div className="cp-stack">
            {filteredStages.length === 0 ? (
              <div className="cp-card-soft">
                没有找到匹配的训练卡，可以清空关键词试试。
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
                        <strong style={{ fontSize: "0.94rem", color: "var(--cp-green-deep)" }}>
                          {cat.label}
                        </strong>
                        <span className="cp-help">{cat.cards.length} 张</span>
                      </div>
                      <div className="cp-grid-2">
                        {cat.cards.map((card) => {
                          const isSelected = selectedCard?.id === card.id;
                          return (
                            <button
                              key={card.id}
                              type="button"
                              className="cp-quick-card-btn"
                              style={
                                isSelected
                                  ? {
                                      borderColor: "var(--cp-green-deep)",
                                      background: "var(--cp-green-soft)",
                                    }
                                  : undefined
                              }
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
          <aside className="cp-stack" style={{ position: "sticky", top: 76 }}>
            {selectedCard ? (
              <section className="cp-card cp-stack" aria-labelledby="selected-card-title">
                <div>
                  <div className="cp-row-between">
                    <span className="cp-kicker">训练卡详情</span>
                    {selectedCard.duration_minutes && (
                      <span className="cp-badge cp-badge-green">
                        每次约 {selectedCard.duration_minutes} 分钟
                      </span>
                    )}
                  </div>
                  <h2 id="selected-card-title" className="cp-card-title" style={{ fontSize: "1.16rem" }}>
                    {selectedCard.user_facing_title || selectedCard.title}
                  </h2>
                  {selectedCard.purpose && (
                    <p className="cp-card-subtitle">{selectedCard.purpose}</p>
                  )}
                </div>

                {selectedCard.mechanism && (
                  <div className="cp-card-soft">
                    <strong style={{ fontSize: "0.88rem" }}>为什么这一步有帮助</strong>
                    <p className="cp-help" style={{ marginTop: 4, color: "var(--cp-ink-soft)" }}>
                      {selectedCard.mechanism}
                    </p>
                  </div>
                )}

                {selectedCard.steps && selectedCard.steps.length > 0 && (
                  <div className="cp-stack-sm">
                    <strong style={{ fontSize: "0.94rem" }}>练习步骤</strong>
                    <ol className="cp-step-list">
                      {selectedCard.steps.map((step, i) => (
                        <li key={i} className="cp-step-item">
                          <span className="cp-step-num">{i + 1}</span>
                          <span>{step}</span>
                        </li>
                      ))}
                    </ol>
                  </div>
                )}

                {(selectedCard.example_phrase || selectedCard.example) && (
                  <div className="cp-card-tint">
                    <strong style={{ fontSize: "0.88rem" }}>参考说法</strong>
                    <p style={{ margin: "4px 0 0", fontSize: "0.94rem" }}>
                      “{selectedCard.example_phrase || selectedCard.example}”
                    </p>
                  </div>
                )}

                {/* Stop Rules ALWAYS prominently visible */}
                {((selectedCard.stop_rules && selectedCard.stop_rules.length > 0) ||
                  (selectedCard.not_suitable_for && selectedCard.not_suitable_for.length > 0)) && (
                  <div className="cp-banner cp-banner-warn">
                    <strong>停练规则与适用边界</strong>
                    <ul style={{ margin: 0, paddingLeft: 18, fontSize: "0.88rem" }}>
                      {(selectedCard.stop_rules || selectedCard.not_suitable_for || []).map((r, i) => (
                        <li key={i}>{r}</li>
                      ))}
                    </ul>
                  </div>
                )}

                {/* Practice Check-in Form (0-10 NO DEFAULT; 0 = 平静) */}
                <div style={{ borderTop: "1px solid var(--cp-line)", paddingTop: 16 }}>
                  <h3 className="cp-card-title" style={{ marginBottom: 10 }}>
                    练习打卡（可选打分，不设默认值）
                  </h3>

                  {!user ? (
                    <div className="cp-card-soft cp-stack-sm">
                      <p className="cp-help">登录后可以保存练习前后情绪变化与个人反思。</p>
                      <AppLink to="/login" className="cp-btn cp-btn-primary cp-btn-sm">
                        去登录并记录打卡
                      </AppLink>
                    </div>
                  ) : (
                    <form className="cp-stack-sm" onSubmit={handleSubmitCheckin}>
                      {/* Before Score 0-10 (No default) */}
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
                          className="cp-range"
                        />
                        <div className="cp-pills">
                          {SCORES_0_TO_10.map((s) => (
                            <button
                              key={`b-${s}`}
                              type="button"
                              className={`cp-chip${
                                checkinForm.beforeSet && checkinForm.emotionBefore === s
                                  ? " is-selected"
                                  : ""
                              }`}
                              style={{ minHeight: 30, padding: "2px 8px", fontSize: "0.8rem" }}
                              onClick={() =>
                                setCheckinForm((prev) => ({
                                  ...prev,
                                  emotionBefore: s,
                                  beforeSet: true,
                                }))
                              }
                            >
                              {s === 0 ? "0 平静" : s}
                            </button>
                          ))}
                        </div>
                      </div>

                      {/* After Score 0-10 (No default) */}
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
                          className="cp-range"
                        />
                        <div className="cp-pills">
                          {SCORES_0_TO_10.map((s) => (
                            <button
                              key={`a-${s}`}
                              type="button"
                              className={`cp-chip${
                                checkinForm.afterSet && checkinForm.emotionAfter === s
                                  ? " is-selected"
                                  : ""
                              }`}
                              style={{ minHeight: 30, padding: "2px 8px", fontSize: "0.8rem" }}
                              onClick={() =>
                                setCheckinForm((prev) => ({
                                  ...prev,
                                  emotionAfter: s,
                                  afterSet: true,
                                }))
                              }
                            >
                              {s === 0 ? "0 平静" : s}
                            </button>
                          ))}
                        </div>
                      </div>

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
                          id="checkin-reflection"
                          className="cp-textarea"
                          style={{ minHeight: 76 }}
                          value={checkinForm.reflection}
                          onChange={(e) =>
                            setCheckinForm((prev) => ({ ...prev, reflection: e.target.value }))
                          }
                          placeholder="这次做到哪一步？下次想轻一点尝试什么？"
                        />
                      </div>

                      {checkinError && (
                        <div className="cp-banner cp-banner-warn" role="alert">
                          {checkinError}
                        </div>
                      )}
                      {checkinSuccess && (
                        <div className="cp-banner cp-banner-info" role="status">
                          {checkinSuccess}
                        </div>
                      )}

                      <button
                        type="submit"
                        className="cp-btn cp-btn-primary cp-btn-full"
                        disabled={checkinSubmitting}
                      >
                        {checkinSubmitting ? "正在保存打卡…" : "记录这次练习"}
                      </button>
                    </form>
                  )}
                  {checkinFeedback && (
                    <div style={{ marginTop: 12 }}>
                      <WritingFeedbackPanel result={checkinFeedback} savedAt={checkinFeedbackAt} />
                    </div>
                  )}
                </div>
              </section>
            ) : null}
          </aside>
        </div>
      )}

      {/* Recent Checkin History */}
      {user && (
        <section className="cp-card cp-stack-sm" aria-labelledby="checkin-history-heading">
          <h2 id="checkin-history-heading" className="cp-card-title">
            我的历史练习打卡
          </h2>
          {checkinsLoading ? (
            <p className="cp-help">加载中…</p>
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
                      <p className="cp-help" style={{ marginTop: 4 }}>
                        {item.emotion_before != null || item.emotion_after != null
                          ? `练前 ${item.emotion_before ?? "-"} → 练后 ${item.emotion_after ?? "-"}${item.emotion_after === 0 ? "（平静）" : ""}`
                          : "未打分完成"}
                      </p>
                      {item.reflection && (
                        <p style={{ margin: "4px 0 0", fontSize: "0.88rem", color: "var(--cp-ink-soft)" }}>
                          {item.reflection}
                        </p>
                      )}
                    </div>
                    <span className="cp-help" style={{ flexShrink: 0 }}>
                      {String(item.created_at || "").slice(5, 16).replace("T", " ")}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}
    </CompanionShell>
  );
}
