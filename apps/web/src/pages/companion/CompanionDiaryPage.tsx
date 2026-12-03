// Author: Antigravity | Date: 2026-12-02 | Tool created by Antigravity
// 心安处记一件事（/companion/diary）：恢复 11.25 原版情绪日记、实时三段反馈与匹配练习，
// 按阶段三标准加固登录态同步、完整 try/catch/finally 防重锁、高危熔断置顶直达 /emergency、历史分页/重试与 >=44px 触控。
import React, { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { AppLink, navigate } from "../../router";
import { useResilientDraft } from "../../hooks/useResilientDraft";
import {
  getAuthSessionRevision,
  getUser,
  subscribeAuthSession,
} from "../../services/authState";
import {
  BODY_NOTE_MAX_LENGTH,
  BODY_REGIONS,
  BODY_UNCLEAR_WORD,
  CHILD_UNKNOWN_WORD,
  composeBodySensation,
  composeEmotionString,
  createDiary,
  createFeedbackLedgerEntry,
  CUSTOM_EMOTION_MAX_LENGTH,
  DIARY_SCENE_OPTIONS,
  displayStoredEmotion,
  EMOTION_CATEGORIES,
  EMOTION_MAX_SELECTED,
  generateFeedback,
  getContentNextStep,
  isHighRiskTriggered,
  listDiaries,
  listTrainingCards,
  type ContentNextStepItem,
  type DiaryRecord,
  type FeedbackEvaluationValue,
  type FeedbackResult,
  type SelectedEmotionItem,
  type TrainingCardItem,
} from "../../services/domains/parentCompanionApi";
import { CompanionShell, triggerQuickCardModal } from "../../components/CompanionShell";
import { WritingFeedbackPanel } from "../../components/topic/WritingFeedbackPanel";
import {
  requestWritingFeedback,
  type WritingFeedbackResponse,
} from "../../services/domains/contentLibraryApi";

interface DiaryDraftValues {
  selectedScene: string;
  customScene: string;
  eventDescription: string;
  parentEmotions: SelectedEmotionItem[];
  parentIntensity: number;
  parentIntensitySet: boolean;
  childEmotions: SelectedEmotionItem[];
  childIntensity: number;
  childIntensitySet: boolean;
  bodySensations: string[];
  bodySensationNote: string;
  automaticThought: string;
  behavior: string;
  childReaction: string;
  shortTermResult: string;
  longTermImpact: string;
  showMoreFields: boolean;
}

const INITIAL_DRAFT: DiaryDraftValues = {
  selectedScene: "",
  customScene: "",
  eventDescription: "",
  parentEmotions: [],
  parentIntensity: 5,
  parentIntensitySet: false,
  childEmotions: [],
  childIntensity: 5,
  childIntensitySet: false,
  bodySensations: [],
  bodySensationNote: "",
  automaticThought: "",
  behavior: "",
  childReaction: "",
  shortTermResult: "",
  longTermImpact: "",
  showMoreFields: false,
};

const HISTORY_PAGE_SIZE = 6;
const HISTORY_FETCH_LIMIT = 24;

const QUICK_PARENT_EMOTIONS = [
  "着急",
  "生气",
  "烦躁",
  "担心",
  "委屈",
  "无力",
  "自责",
  "心累",
  "失望",
  "紧张",
  "憋闷",
  "平静",
] as const;

const QUICK_BODY_SENSATIONS = [
  "胸口发紧",
  "嗓子发堵",
  "肩颈僵硬",
  "心跳加快",
  "头胀发沉",
  "胃里不舒服",
] as const;

function cleanCustomWord(raw: string): string {
  return Array.from(raw.replace(/[、（）()：:\s]/g, ""))
    .slice(0, CUSTOM_EMOTION_MAX_LENGTH)
    .join("");
}

function toggleEmotionList(
  current: SelectedEmotionItem[],
  word: string,
): { selected: SelectedEmotionItem[]; error?: string } {
  if (current.some((item) => !item.custom && item.word === word)) {
    return { selected: current.filter((item) => item.custom || item.word !== word) };
  }
  const unclearSet = [BODY_UNCLEAR_WORD, CHILD_UNKNOWN_WORD];
  if (unclearSet.includes(word)) {
    return { selected: [{ word, custom: false }] };
  }
  const kept = current.filter((item) => item.custom || !unclearSet.includes(item.word));
  if (kept.length >= EMOTION_MAX_SELECTED) {
    return { selected: current, error: `最多选 ${EMOTION_MAX_SELECTED} 个，先点掉一个再选。` };
  }
  return { selected: [...kept, { word, custom: false }] };
}

function toggleBodyList(current: string[], word: string): string[] {
  if (current.includes(word)) return current.filter((w) => w !== word);
  if (word === BODY_UNCLEAR_WORD) return [word];
  return [...current.filter((w) => w !== BODY_UNCLEAR_WORD), word];
}

export function CompanionDiaryPage() {
  useSyncExternalStore(subscribeAuthSession, getAuthSessionRevision, getAuthSessionRevision);
  const user = getUser();
  const userId = user?.id || "";

  const [form, setForm] = useState<DiaryDraftValues>(INITIAL_DRAFT);
  const [showFullEmotionLexicon, setShowFullEmotionLexicon] = useState(false);
  const [customParentWord, setCustomParentWord] = useState("");
  const [customParentCategory, setCustomParentCategory] = useState("");
  const [customChildWord, setCustomChildWord] = useState("");
  const [customChildCategory, setCustomChildCategory] = useState("");

  const [formError, setFormError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const [activeDiary, setActiveDiary] = useState<DiaryRecord | null>(null);
  const [feedback, setFeedback] = useState<FeedbackResult | null>(null);
  const [feedbackLoading, setFeedbackLoading] = useState(false);
  const [feedbackError, setFeedbackError] = useState("");
  const [writingFeedback, setWritingFeedback] = useState<WritingFeedbackResponse | null>(null);
  const [writingQualityGate, setWritingQualityGate] = useState(false);
  const [writingSavedAt, setWritingSavedAt] = useState("");
  const [feedbackEval, setFeedbackEval] = useState<FeedbackEvaluationValue | "">("");
  const [feedbackEvalSaving, setFeedbackEvalSaving] = useState(false);
  const [feedbackEvalNotice, setFeedbackEvalNotice] = useState("");

  const [allCards, setAllCards] = useState<TrainingCardItem[]>([]);
  const [nextStepItems, setNextStepItems] = useState<ContentNextStepItem[]>([]);
  const [history, setHistory] = useState<DiaryRecord[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState("");
  const [historyPage, setHistoryPage] = useState(1);

  const mountedRef = useRef(true);
  const historyReqSeqRef = useRef(0);
  const feedbackReqSeqRef = useRef(0);
  const eventTextareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const draft = useResilientDraft<DiaryDraftValues>({
    storageKey: "safehome:resilientDraft:diary:general",
    submissionPrefix: "diary",
    value: form,
    restore: (restoredValues) => {
      setForm({ ...INITIAL_DRAFT, ...restoredValues });
    },
    hasContent: (v) =>
      Boolean(
        v.eventDescription.trim() ||
          v.customScene.trim() ||
          v.selectedScene ||
          v.parentEmotions.length > 0 ||
          v.bodySensations.length > 0,
      ),
  });

  // Reset per-account view state when user switches / logs out
  useEffect(() => {
    feedbackReqSeqRef.current += 1;
    setActiveDiary(null);
    setFeedback(null);
    setFeedbackLoading(false);
    setFeedbackError("");
    setWritingFeedback(null);
    setWritingQualityGate(false);
    setFeedbackEval("");
    setFeedbackEvalNotice("");
    setNextStepItems([]);
    setHistoryPage(1);
    setFormError("");
    if (!userId) {
      setHistory([]);
      setHistoryError("");
      setForm(INITIAL_DRAFT);
    }
  }, [userId]);

  useEffect(() => {
    let cancelled = false;
    listTrainingCards()
      .then((res) => {
        if (!cancelled) setAllCards(res.items || []);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const refreshHistory = useCallback(() => {
    const seq = ++historyReqSeqRef.current;
    if (!userId) {
      setHistory([]);
      setHistoryLoading(false);
      setHistoryError("");
      return;
    }
    setHistoryLoading(true);
    setHistoryError("");
    listDiaries({ limit: HISTORY_FETCH_LIMIT })
      .then((res) => {
        if (!mountedRef.current || seq !== historyReqSeqRef.current) return;
        setHistory(res.items || []);
        setHistoryPage(1);
        setHistoryLoading(false);
      })
      .catch((err: unknown) => {
        if (!mountedRef.current || seq !== historyReqSeqRef.current) return;
        setHistoryLoading(false);
        setHistoryError(err instanceof Error ? err.message : "历史记录读取失败，请稍后重试。");
      });
  }, [userId]);

  useEffect(() => {
    refreshHistory();
  }, [refreshHistory]);

  const cardById = useMemo(() => {
    const map = new Map<string, TrainingCardItem>();
    for (const c of allCards) {
      if (c.id) map.set(c.id, c);
    }
    return map;
  }, [allCards]);

  const loadFeedbackForDiary = useCallback(async (diary: DiaryRecord) => {
    const seq = ++feedbackReqSeqRef.current;
    setActiveDiary(diary);
    setFeedback(null);
    setFeedbackError("");
    setFeedbackEval("");
    setFeedbackEvalNotice("");
    setNextStepItems([]);
    setFeedbackLoading(true);

    try {
      const fb = await generateFeedback({ diary_id: diary.id });
      if (!mountedRef.current || seq !== feedbackReqSeqRef.current) return;
      setFeedback(fb);

      const highRisk =
        isHighRiskTriggered(fb) ||
        fb.risk_level === "high" ||
        isHighRiskTriggered(diary) ||
        diary.risk_level === "high";
      if (!highRisk) {
        const primaryCardId =
          fb.training_recommendation_rules?.[0]?.recommended_card_ids?.[0] ||
          fb.recommended_card_ids?.[0];
        if (primaryCardId) {
          getContentNextStep(`card:${primaryCardId}`, fb.risk_level || "low")
            .then((ns) => {
              if (!mountedRef.current || seq !== feedbackReqSeqRef.current) return;
              setNextStepItems(ns.next || []);
            })
            .catch(() => {});
        }
      }
    } catch (err: unknown) {
      if (!mountedRef.current || seq !== feedbackReqSeqRef.current) return;
      setFeedbackError(
        err instanceof Error
          ? err.message
          : "反馈暂时没能生成，但你的这次记录已经安全保存好了，可以稍后点重试。",
      );
    } finally {
      if (mountedRef.current && seq === feedbackReqSeqRef.current) {
        setFeedbackLoading(false);
      }
    }
  }, []);

  const handleToggleParentEmotion = (word: string) => {
    const res = toggleEmotionList(form.parentEmotions, word);
    setForm((prev) => ({ ...prev, parentEmotions: res.selected }));
    setFormError(res.error || "");
  };

  const handleAddCustomParentEmotion = () => {
    const word = cleanCustomWord(customParentWord);
    if (!word) {
      setFormError("先写一个你当时感受的词。");
      return;
    }
    if (!customParentCategory) {
      setFormError("请给自填词选一个最接近的类别，方便后续复盘统计。");
      return;
    }
    if (form.parentEmotions.some((item) => item.word === word)) {
      setFormError("这个词已经在已选列表里了。");
      return;
    }
    const kept = form.parentEmotions.filter((item) => item.custom || item.word !== BODY_UNCLEAR_WORD);
    if (kept.length >= EMOTION_MAX_SELECTED) {
      setFormError(`最多选 ${EMOTION_MAX_SELECTED} 个情绪词，先取消一个再添加。`);
      return;
    }
    setForm((prev) => ({
      ...prev,
      parentEmotions: [...kept, { word, custom: true, label: customParentCategory }],
    }));
    setCustomParentWord("");
    setCustomParentCategory("");
    setFormError("");
  };

  const handleToggleChildEmotion = (word: string) => {
    const res = toggleEmotionList(form.childEmotions, word);
    setForm((prev) => ({ ...prev, childEmotions: res.selected }));
    setFormError(res.error || "");
  };

  const handleAddCustomChildEmotion = () => {
    const word = cleanCustomWord(customChildWord);
    if (!word || !customChildCategory) {
      setFormError("添加孩子的情绪词时，请同时写词并选一个类别。");
      return;
    }
    const kept = form.childEmotions.filter((item) => item.custom || item.word !== CHILD_UNKNOWN_WORD);
    if (kept.length >= EMOTION_MAX_SELECTED) {
      setFormError(`最多选 ${EMOTION_MAX_SELECTED} 个情绪词。`);
      return;
    }
    setForm((prev) => ({
      ...prev,
      childEmotions: [...kept, { word, custom: true, label: customChildCategory }],
    }));
    setCustomChildWord("");
    setCustomChildCategory("");
    setFormError("");
  };

  const submitDiaryCore = async (bypassQuality = false) => {
    const scene = (form.customScene.trim() || form.selectedScene).trim();
    const eventDescription = form.eventDescription.trim();

    if (!scene) {
      setFormError("请先选一个亲子场景，或在“其他场景”里简短写一个。");
      return;
    }
    if (!eventDescription) {
      setFormError("请先写下发生了什么（哪怕只写一两句话也可以）。");
      return;
    }
    if (form.parentEmotions.length === 0) {
      setFormError("请至少选一个你当时的情绪词。");
      return;
    }
    if (!form.parentIntensitySet) {
      setFormError("请在情绪强度条上选一下当时主要情绪有多强（1–10）。");
      return;
    }
    if (submitting) return;

    draft.flush(form);
    setSubmitting(true);
    setFormError("");

    try {
      const combinedForRule = [eventDescription, form.automaticThought.trim()].filter(Boolean).join(" ");
      const wfRes = await requestWritingFeedback({
        text: combinedForRule,
        scene,
        mood_score: form.parentIntensity,
        context: { source: "diary" },
      });
      if (!mountedRef.current) return;
      setWritingFeedback(wfRes);
      setWritingSavedAt(new Date().toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" }));

      if (!bypassQuality && !wfRes.crisis_intercept && wfRes.quality_check?.needs_gentle_followup) {
        setWritingQualityGate(true);
        return;
      }
      setWritingQualityGate(false);

      const rawText = [
        form.childReaction.trim() ? `孩子反应：${form.childReaction.trim()}` : "",
        form.shortTermResult.trim() ? `短期结果：${form.shortTermResult.trim()}` : "",
        form.longTermImpact.trim() ? `长期影响：${form.longTermImpact.trim()}` : "",
      ]
        .filter(Boolean)
        .join("\n");

      const childEmotionText = composeEmotionString(form.childEmotions);

      const created = await createDiary({
        scene,
        event_description: eventDescription,
        parent_emotion: composeEmotionString(form.parentEmotions),
        parent_emotion_intensity: form.parentIntensity,
        child_emotion: childEmotionText || undefined,
        child_emotion_intensity:
          childEmotionText && form.childIntensitySet ? form.childIntensity : undefined,
        automatic_thought: form.automaticThought.trim(),
        body_sensation:
          composeBodySensation(form.bodySensations, form.bodySensationNote) || undefined,
        behavior: form.behavior.trim(),
        raw_text: rawText,
        client_submission_id: draft.clientSubmissionId,
      });

      if (!mountedRef.current) return;
      draft.clear();
      setForm(INITIAL_DRAFT);
      refreshHistory();

      // Immediate high-risk circuit breaker if diary itself triggered high risk
      if (isHighRiskTriggered(created) || created.risk_level === "high") {
        setActiveDiary(created);
        setFeedback(null);
        setFeedbackError("");
        setNextStepItems([]);
        return;
      }

      await loadFeedbackForDiary(created);
    } catch (err: unknown) {
      if (!mountedRef.current) return;
      setFormError(
        err instanceof Error
          ? err.message
          : "这次记录暂时没能保存，你写的内容还安全保存在本机草稿里，检查网络后再试一次就好。",
      );
    } finally {
      if (mountedRef.current) setSubmitting(false);
    }
  };

  const handleSubmitDiary = async (e: React.FormEvent) => {
    e.preventDefault();
    await submitDiaryCore(false);
  };

  const handleEvaluateFeedback = async (evaluation: FeedbackEvaluationValue) => {
    if (!feedback?.id || feedbackEvalSaving) return;
    setFeedbackEvalSaving(true);
    setFeedbackEvalNotice("");
    try {
      await createFeedbackLedgerEntry({
        source_type: "instant_feedback",
        source_id: feedback.id,
        content_version: feedback.rules_version || feedback.id,
        evaluation,
      });
      if (!mountedRef.current) return;
      setFeedbackEval(evaluation);
      setFeedbackEvalNotice(
        evaluation === "uncomfortable"
          ? "已记下你的感受；如果现在心里沉重，随时可以先用 3 秒急救缓一缓或打开紧急求助。"
          : evaluation === "does_not_match"
            ? "已记下你的核对，这能帮我们把回应调得更贴合真实处境。"
            : "谢谢你的反馈。",
      );
    } catch (err: unknown) {
      if (!mountedRef.current) return;
      setFeedbackEvalNotice(err instanceof Error ? err.message : "评价暂时没能保存，请稍后再试。");
    } finally {
      if (mountedRef.current) setFeedbackEvalSaving(false);
    }
  };

  const highRiskActive = Boolean(
    isHighRiskTriggered(activeDiary) ||
      activeDiary?.risk_level === "high" ||
      isHighRiskTriggered(feedback) ||
      feedback?.risk_level === "high" ||
      writingFeedback?.crisis_intercept,
  );

  const recommendedRule = !highRiskActive
    ? feedback?.training_recommendation_rules?.[0] || null
    : null;

  const recommendedCards: Array<{ card: TrainingCardItem; role: string }> = useMemo(() => {
    if (highRiskActive || !feedback) return [];
    const ids =
      recommendedRule?.recommended_card_ids?.length
        ? recommendedRule.recommended_card_ids
        : feedback.recommended_card_ids || [];
    return ids
      .slice(0, 3)
      .map((id, idx) => {
        const card = cardById.get(id);
        if (!card) return null;
        const roleMatch = recommendedRule?.card_roles?.find((r) => r.card_id === id)?.role;
        const role = roleMatch || ["今日练习", "备用练习", "长期练习"][idx] || "推荐练习";
        return { card, role };
      })
      .filter((item): item is { card: TrainingCardItem; role: string } => item !== null);
  }, [highRiskActive, feedback, recommendedRule, cardById]);

  const totalHistoryPages = Math.max(1, Math.ceil(history.length / HISTORY_PAGE_SIZE));
  const safeHistoryPage = Math.min(historyPage, totalHistoryPages);
  const pagedHistory = useMemo(() => {
    const start = (safeHistoryPage - 1) * HISTORY_PAGE_SIZE;
    return history.slice(start, start + HISTORY_PAGE_SIZE);
  }, [history, safeHistoryPage]);

  return (
    <CompanionShell
      title="记一件事"
      requireAuth
      authPromptTitle="登录后记下这件小事"
      authPromptDescription="记录自动存草稿，保存后会为你整理温和的回应与匹配小练习。"
    >
      {/* HIGH-RISK CIRCUIT BREAKER ALWAYS PINNED AT TOP */}
      {highRiskActive ? (
        <section className="cp-banner-safety" role="alert" aria-live="assertive">
          <h3>先停下来，把现实里的安全和支持放在第一位</h3>
          <p>
            {feedback?.risk?.safe_response ||
              feedback?.safe_response ||
              activeDiary?.safe_response ||
              writingFeedback?.safety_guidance?.message ||
              "本次记录包含需要优先关注安全的线索。此时系统不会推送常规练习卡，请优先联系身边可信赖的人、学校或专业机构。"}
          </p>
          <div className="cp-row">
            <AppLink to="/emergency" className="cp-btn cp-btn-danger">
              立即打开紧急求助（12356 / 120 / 110 / 全国妇联妇女维权公益服务热线 12338）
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

      {/* Gentle Quality Check Gate before saving */}
      {!highRiskActive && writingFeedback && writingQualityGate ? (
        <WritingFeedbackPanel
          result={writingFeedback}
          savedAt={writingSavedAt}
          showQualityGate={writingQualityGate}
          onFocusInput={() => {
            setWritingQualityGate(false);
            eventTextareaRef.current?.focus();
          }}
          onContinueAnyway={() => {
            setWritingQualityGate(false);
            void submitDiaryCore(true);
          }}
        />
      ) : null}

      {/* Unified Calm Post-Submit Response Sheet (zero duplicate cards, zero defensive headers) */}
      {!highRiskActive && (feedbackLoading || feedback || feedbackError) ? (
        <section className="cp-card cp-stack" aria-live="polite" aria-labelledby="diary-feedback-heading">
          <div className="cp-row-between">
            <div className="cp-row cp-row-tight">
              <h2 id="diary-feedback-heading" className="cp-card-title">
                {activeDiary ? `关于「${activeDiary.scene}」的回应` : "写后回应"}
              </h2>
              {feedback?.emotion_overview?.primary_emotion || activeDiary?.parent_emotion ? (
                <span className="cp-grw-tag">
                  {feedback?.emotion_overview?.primary_emotion || displayStoredEmotion(activeDiary?.parent_emotion)}
                  {feedback?.emotion_overview?.intensity_text ? `（${feedback.emotion_overview.intensity_text}）` : ""}
                </span>
              ) : null}
            </div>
            <button
              type="button"
              className="cp-btn cp-btn-ghost cp-btn-sm"
              onClick={() => {
                setActiveDiary(null);
                setFeedback(null);
                setWritingFeedback(null);
                setFeedbackError("");
              }}
            >
              收起，继续记新事件
            </button>
          </div>

          {feedbackLoading ? <p className="cp-help">正在整理回应与匹配练习…</p> : null}

          {feedbackError ? (
            <div className="cp-banner cp-banner-warn" role="alert">
              <p className="cp-copy-flush">{feedbackError}</p>
              {activeDiary ? (
                <div>
                  <button
                    type="button"
                    className="cp-btn cp-btn-secondary cp-btn-sm"
                    onClick={() => {
                      void loadFeedbackForDiary(activeDiary);
                    }}
                  >
                    重试生成回应
                  </button>
                </div>
              ) : null}
            </div>
          ) : null}

          {feedback ? (
            <div className="cp-stack">
              {writingFeedback && !writingFeedback.crisis_intercept ? (
                <WritingFeedbackPanel result={writingFeedback} savedAt={writingSavedAt} />
              ) : (
                <div className="cp-feedback-box">
                  <div className="cp-feedback-part">
                    <span className="cp-help">回应你此刻的感受</span>
                    <p className="cp-feedback-text">{feedback.supportive_feedback}</p>
                  </div>
                  <div className="cp-feedback-part">
                    <span className="cp-help">刚才拉紧的原因</span>
                    <p className="cp-feedback-text">
                      {feedback.pattern_summary ||
                        (feedback.labels || []).join("、") ||
                        "先看清情绪来势与身体紧绷感，比立刻讲道理更省力。"}
                    </p>
                  </div>
                  <div className="cp-feedback-part">
                    <span className="cp-help cp-feedback-part-accent">接下来可以试的一小步</span>
                    <p className="cp-feedback-text cp-feedback-text--step">
                      {feedback.alternative_response ||
                        "下次先停 3 秒，把长篇讲道理换成一句短而稳的表达。"}
                    </p>
                  </div>
                </div>
              )}

              {/* Quiet Inline 3-State Evaluation */}
              <div className="cp-row-between">
                <span className="cp-help">这条回应读起来合拍吗？</span>
                <div className="cp-row cp-row-tight">
                  {(
                    [
                      { value: "helpful", label: "有帮助" },
                      { value: "does_not_match", label: "不太贴切" },
                      { value: "uncomfortable", label: "有点不舒服" },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      disabled={feedbackEvalSaving}
                      className={`cp-pill${feedbackEval === opt.value ? " is-active" : ""}`}
                      aria-pressed={feedbackEval === opt.value}
                      onClick={() => {
                        void handleEvaluateFeedback(opt.value);
                      }}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
              {feedbackEvalNotice ? <p className="cp-help">{feedbackEvalNotice}</p> : null}

              {/* Recommended Training Cards (Clean Hairline Rows) */}
              {recommendedCards.length > 0 ? (
                <div className="cp-section-divider cp-stack-sm">
                  <span className="cp-label">顺手可以练一张</span>
                  <div className="cp-grw-hairline-list">
                    {recommendedCards.map(({ card, role }) => (
                      <div key={card.id} className="cp-grw-card-eff-row">
                        <div className="cp-grw-card-eff-main">
                          <strong>{card.user_facing_title || card.title}</strong>
                          <span className="cp-help">
                            {role}，约 {card.duration_minutes || 3} 分钟
                          </span>
                        </div>
                        <button
                          type="button"
                          className="cp-btn cp-btn-secondary cp-btn-sm"
                          onClick={() =>
                            navigate(
                              `/companion/training?card_id=${encodeURIComponent(card.id)}&diary_id=${encodeURIComponent(activeDiary?.id || "")}`,
                            )
                          }
                        >
                          查看步骤
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              ) : null}

              {/* Content Map Next Step */}
              {nextStepItems.length > 0 ? (
                <div className="cp-row cp-row-tight">
                  <span className="cp-help">延伸阅读：</span>
                  {nextStepItems.slice(0, 3).map((item) => (
                    <AppLink
                      key={item.id}
                      to={
                        item.type === "course"
                          ? `/companion/courses?course=${encodeURIComponent(item.target_id || item.id)}`
                          : `/companion/library?id=${encodeURIComponent(item.target_id || item.id)}`
                      }
                      className="cp-text-link"
                    >
                      {item.title}
                    </AppLink>
                  ))}
                </div>
              ) : null}
            </div>
          ) : null}
        </section>
      ) : null}

      <div className="cp-split-main-aside">
        {/* Left: Low-Friction Journal Diary Form */}
        <form className="cp-card cp-stack" onSubmit={handleSubmitDiary}>
          <div className="cp-row-between">
            <h2 className="cp-card-title">写下刚才的一幕</h2>
            <span className="cp-help">{draft.saveStatus}</span>
          </div>

          {draft.restored ? (
            <div className="cp-banner cp-banner-info" role="status">
              已为你恢复上次未提交的本机草稿，可以接着写。
            </div>
          ) : null}

          {/* Scene */}
          <div className="cp-field">
            <span className="cp-label">发生在什么场景</span>
            <div className="cp-pills">
              {DIARY_SCENE_OPTIONS.map((scene) => (
                <button
                  key={scene}
                  type="button"
                  className={`cp-pill${form.selectedScene === scene ? " is-active" : ""}`}
                  aria-pressed={form.selectedScene === scene}
                  onClick={() =>
                    setForm((prev) => ({
                      ...prev,
                      selectedScene: prev.selectedScene === scene ? "" : scene,
                    }))
                  }
                >
                  {scene}
                </button>
              ))}
            </div>
            <input
              type="text"
              maxLength={30}
              className="cp-input"
              value={form.customScene}
              onChange={(e) => setForm((prev) => ({ ...prev, customScene: e.target.value }))}
              placeholder="或其他场景（可选，如：练琴、吃饭磨蹭）"
              aria-label="自填其他场景"
            />
          </div>

          {/* Event Description */}
          <div className="cp-field">
            <label className="cp-label" htmlFor="diary-event-desc">
              刚才发生了什么
            </label>
            <textarea
              ref={eventTextareaRef}
              id="diary-event-desc"
              className="cp-textarea"
              value={form.eventDescription}
              onChange={(e) => setForm((prev) => ({ ...prev, eventDescription: e.target.value }))}
              placeholder="写下最让你心里一紧的那句话或画面，两三句就够。"
            />
          </div>

          {/* Quick Parent Emotions + Expandable Full 10-Category Lexicon */}
          <div className="cp-field">
            <div className="cp-row-between">
              <span className="cp-label">
                此刻的感受（最多选 {EMOTION_MAX_SELECTED} 个）
              </span>
              <span className="cp-help">
                已选 {form.parentEmotions.length} / {EMOTION_MAX_SELECTED}
              </span>
            </div>

            <div className="cp-pills">
              {QUICK_PARENT_EMOTIONS.map((word) => {
                const order =
                  form.parentEmotions.findIndex((item) => !item.custom && item.word === word) + 1;
                return (
                  <button
                    key={word}
                    type="button"
                    className={`cp-chip${order > 0 ? " is-selected" : ""}`}
                    aria-pressed={order > 0}
                    onClick={() => handleToggleParentEmotion(word)}
                  >
                    {order > 0 ? <span className="cp-chip-order">{order}</span> : null}
                    <span>{word}</span>
                  </button>
                );
              })}
              <button
                type="button"
                className={`cp-chip${
                  form.parentEmotions.some((item) => item.word === BODY_UNCLEAR_WORD)
                    ? " is-selected"
                    : ""
                }`}
                aria-pressed={form.parentEmotions.some((item) => item.word === BODY_UNCLEAR_WORD)}
                onClick={() => handleToggleParentEmotion(BODY_UNCLEAR_WORD)}
              >
                {BODY_UNCLEAR_WORD}
              </button>
            </div>

            {/* Keep selected non-quick emotions visible even when lexicon is collapsed */}
            {form.parentEmotions.some(
              (item) =>
                item.custom ||
                (!QUICK_PARENT_EMOTIONS.includes(item.word as (typeof QUICK_PARENT_EMOTIONS)[number]) &&
                  item.word !== BODY_UNCLEAR_WORD),
            ) ? (
              <div className="cp-pills">
                {form.parentEmotions
                  .map((item, idx) => ({ ...item, order: idx + 1 }))
                  .filter(
                    (item) =>
                      item.custom ||
                      (!QUICK_PARENT_EMOTIONS.includes(item.word as (typeof QUICK_PARENT_EMOTIONS)[number]) &&
                        item.word !== BODY_UNCLEAR_WORD),
                  )
                  .map((item) => (
                    <button
                      key={`sel-${item.word}`}
                      type="button"
                      className="cp-chip is-selected"
                      onClick={() =>
                        setForm((prev) => ({
                          ...prev,
                          parentEmotions: prev.parentEmotions.filter((x) => x.word !== item.word),
                        }))
                      }
                    >
                      <span className="cp-chip-order">{item.order}</span>
                      <span>
                        {item.word}
                        {item.custom && item.label ? `（${item.label}）` : ""} ×
                      </span>
                    </button>
                  ))}
              </div>
            ) : null}

            <div>
              <button
                type="button"
                className="cp-text-link cp-grw-inline-btn"
                aria-expanded={showFullEmotionLexicon}
                onClick={() => setShowFullEmotionLexicon((prev) => !prev)}
              >
                {showFullEmotionLexicon ? "收起完整情绪词库" : "找不到贴合的词？展开完整词库或自填 →"}
              </button>
            </div>

            {showFullEmotionLexicon ? (
              <div className="cp-card-soft cp-stack-sm">
                {EMOTION_CATEGORIES.map((cat) => (
                  <div key={cat.code} className="cp-diary-group">
                    <span className="cp-help cp-diary-group-label">{cat.label}</span>
                    <div className="cp-pills cp-diary-group-pills">
                      {cat.parent_words.map((word) => {
                        const order =
                          form.parentEmotions.findIndex((item) => !item.custom && item.word === word) + 1;
                        return (
                          <button
                            key={word}
                            type="button"
                            className={`cp-chip${order > 0 ? " is-selected" : ""}`}
                            aria-pressed={order > 0}
                            onClick={() => handleToggleParentEmotion(word)}
                          >
                            {order > 0 ? <span className="cp-chip-order">{order}</span> : null}
                            <span>{word}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ))}

                <div className="cp-section-divider cp-stack-sm">
                  <span className="cp-help">自己填一个词并归类：</span>
                  <div className="cp-row">
                    <input
                      type="text"
                      maxLength={CUSTOM_EMOTION_MAX_LENGTH}
                      className="cp-input cp-diary-custom-input"
                      value={customParentWord}
                      onChange={(e) => setCustomParentWord(e.target.value)}
                      placeholder="自填词（≤8字）"
                      aria-label="自填家长情绪词"
                    />
                    <select
                      className="cp-select cp-diary-custom-select"
                      value={customParentCategory}
                      onChange={(e) => setCustomParentCategory(e.target.value)}
                      aria-label="选择自填情绪所属类别"
                    >
                      <option value="">选最接近类别</option>
                      {EMOTION_CATEGORIES.map((c) => (
                        <option key={c.code} value={c.label}>
                          {c.label}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      className="cp-btn cp-btn-secondary cp-btn-sm"
                      onClick={handleAddCustomParentEmotion}
                    >
                      添加
                    </button>
                  </div>
                </div>
              </div>
            ) : null}
          </div>

          {/* Parent Intensity (NO DEFAULT) */}
          <div className="cp-field">
            <div className="cp-row-between">
              <span className="cp-label">当时有多紧绷（1–10）</span>
              <span className="cp-help">
                {form.parentIntensitySet ? `${form.parentIntensity} / 10` : "点选一个数字"}
              </span>
            </div>
            <div className="cp-score-grid-10" role="group" aria-label="选择主要情绪强度 1 到 10">
              {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((lv) => (
                <button
                  key={lv}
                  type="button"
                  className={`cp-score-btn${
                    form.parentIntensitySet && form.parentIntensity === lv ? " is-active" : ""
                  }`}
                  aria-pressed={form.parentIntensitySet && form.parentIntensity === lv}
                  onClick={() =>
                    setForm((prev) => ({ ...prev, parentIntensity: lv, parentIntensitySet: true }))
                  }
                >
                  {lv}
                </button>
              ))}
            </div>
          </div>

          {/* Expandable Optional Body Sensations & Context Details */}
          <div>
            <button
              type="button"
              className="cp-btn cp-btn-outline cp-btn-sm"
              aria-expanded={form.showMoreFields}
              onClick={() => setForm((prev) => ({ ...prev, showMoreFields: !prev.showMoreFields }))}
            >
              {form.showMoreFields
                ? "收起身体感受与更多细节"
                : `补充身体感受或更多细节（可选${form.bodySensations.length > 0 ? `，已选 ${form.bodySensations.length} 项` : ""}）`}
            </button>
          </div>

          {form.showMoreFields ? (
            <div className="cp-card-soft cp-stack">
              {/* Body Sensations */}
              <div className="cp-field">
                <span className="cp-label">身体当时的感觉（多选）</span>
                <div className="cp-pills">
                  {QUICK_BODY_SENSATIONS.map((word) => {
                    const selected = form.bodySensations.includes(word);
                    return (
                      <button
                        key={`qb-${word}`}
                        type="button"
                        className={`cp-chip${selected ? " is-selected" : ""}`}
                        aria-pressed={selected}
                        onClick={() =>
                          setForm((prev) => ({
                            ...prev,
                            bodySensations: toggleBodyList(prev.bodySensations, word),
                          }))
                        }
                      >
                        {word}
                      </button>
                    );
                  })}
                </div>
                <details className="cp-trn-details">
                  <summary>按部位展开全部身体感觉词</summary>
                  <div className="cp-trn-details-body">
                    {BODY_REGIONS.map((region) => (
                      <div key={region.label} className="cp-diary-group">
                        <span className="cp-help cp-diary-group-label cp-diary-group-label--wide">
                          {region.label}
                        </span>
                        <div className="cp-pills cp-diary-group-pills">
                          {region.words.map((word) => {
                            const selected = form.bodySensations.includes(word);
                            return (
                              <button
                                key={word}
                                type="button"
                                className={`cp-chip${selected ? " is-selected" : ""}`}
                                aria-pressed={selected}
                                onClick={() =>
                                  setForm((prev) => ({
                                    ...prev,
                                    bodySensations: toggleBodyList(prev.bodySensations, word),
                                  }))
                                }
                              >
                                {word}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    ))}
                  </div>
                </details>
                <input
                  type="text"
                  maxLength={BODY_NOTE_MAX_LENGTH}
                  className="cp-input"
                  value={form.bodySensationNote}
                  onChange={(e) => setForm((prev) => ({ ...prev, bodySensationNote: e.target.value }))}
                  placeholder="补充一句身体感受（可选，最多 40 字）"
                  aria-label="补充身体感受"
                />
              </div>
              <div className="cp-field">
                <span className="cp-label">当时观察到孩子可能的情绪（最多 3 个，可选）</span>
                <div className="cp-pills">
                  {EMOTION_CATEGORIES.flatMap((c) => c.child_words)
                    .concat([CHILD_UNKNOWN_WORD])
                    .map((word) => {
                      const order =
                        form.childEmotions.findIndex((i) => !i.custom && i.word === word) + 1;
                      return (
                        <button
                          key={`child-${word}`}
                          type="button"
                          className={`cp-chip${order > 0 ? " is-selected" : ""}`}
                          aria-pressed={order > 0}
                          onClick={() => handleToggleChildEmotion(word)}
                        >
                          {order > 0 ? <span className="cp-chip-order">{order}</span> : null}
                          <span>{word}</span>
                        </button>
                      );
                    })}
                </div>
                <div className="cp-row cp-meta-offset">
                  <input
                    type="text"
                    maxLength={CUSTOM_EMOTION_MAX_LENGTH}
                    className="cp-input cp-diary-custom-input"
                    value={customChildWord}
                    onChange={(e) => setCustomChildWord(e.target.value)}
                    placeholder="自填孩子情绪词（可选）"
                    aria-label="自填孩子情绪词"
                  />
                  <select
                    className="cp-select cp-diary-custom-select"
                    value={customChildCategory}
                    onChange={(e) => setCustomChildCategory(e.target.value)}
                    aria-label="选择孩子情绪类别"
                  >
                    <option value="">选择类别</option>
                    {EMOTION_CATEGORIES.map((c) => (
                      <option key={c.code} value={c.label}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    className="cp-btn cp-btn-secondary cp-btn-sm"
                    onClick={handleAddCustomChildEmotion}
                  >
                    添加
                  </button>
                </div>
              </div>

              {form.childEmotions.length > 0 ? (
                <div className="cp-field">
                  <div className="cp-row-between">
                    <span className="cp-label">孩子情绪强度（可选）</span>
                    <span className="cp-badge">
                      {form.childIntensitySet ? `${form.childIntensity} / 10` : "未选择"}
                    </span>
                  </div>
                  <div className="cp-score-grid-10" role="group" aria-label="选择孩子情绪强度">
                    {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((lv) => (
                      <button
                        key={`ci-${lv}`}
                        type="button"
                        className={`cp-score-btn${
                          form.childIntensitySet && form.childIntensity === lv ? " is-active" : ""
                        }`}
                        aria-pressed={form.childIntensitySet && form.childIntensity === lv}
                        onClick={() =>
                          setForm((prev) => ({
                            ...prev,
                            childIntensity: lv,
                            childIntensitySet: true,
                          }))
                        }
                      >
                        {lv}
                      </button>
                    ))}
                  </div>
                </div>
              ) : null}

              <div className="cp-field">
                <label className="cp-label" htmlFor="diary-thought">
                  当时脑海里冒出的念头
                </label>
                <input
                  id="diary-thought"
                  type="text"
                  className="cp-input"
                  value={form.automaticThought}
                  onChange={(e) => setForm((prev) => ({ ...prev, automaticThought: e.target.value }))}
                  placeholder="例如：再不抓紧以后就跟不上了 / 他根本不把我说的当回事"
                />
              </div>

              <div className="cp-field">
                <label className="cp-label" htmlFor="diary-behavior">
                  我当时做了什么或说了什么
                </label>
                <input
                  id="diary-behavior"
                  type="text"
                  className="cp-input"
                  value={form.behavior}
                  onChange={(e) => setForm((prev) => ({ ...prev, behavior: e.target.value }))}
                  placeholder="例如：提高了嗓门、忍不住一直催、或者转身走开了"
                />
              </div>

              <div className="cp-field">
                <label className="cp-label" htmlFor="diary-child-reaction">
                  孩子当时的反应
                </label>
                <input
                  id="diary-child-reaction"
                  type="text"
                  className="cp-input"
                  value={form.childReaction}
                  onChange={(e) => setForm((prev) => ({ ...prev, childReaction: e.target.value }))}
                  placeholder="例如：低头不说话、把笔摔在桌上"
                />
              </div>

              <div className="cp-grid-2">
                <div className="cp-field">
                  <label className="cp-label" htmlFor="diary-short">
                    短期结果
                  </label>
                  <input
                    id="diary-short"
                    type="text"
                    className="cp-input"
                    value={form.shortTermResult}
                    onChange={(e) =>
                      setForm((prev) => ({ ...prev, shortTermResult: e.target.value }))
                    }
                    placeholder="比如：暂时开始写了，但气氛很僵"
                  />
                </div>
                <div className="cp-field">
                  <label className="cp-label" htmlFor="diary-long">
                    我担心的长期影响
                  </label>
                  <input
                    id="diary-long"
                    type="text"
                    className="cp-input"
                    value={form.longTermImpact}
                    onChange={(e) => setForm((prev) => ({ ...prev, longTermImpact: e.target.value }))}
                    placeholder="比如：怕孩子以后更不敢跟我说真话"
                  />
                </div>
              </div>
            </div>
          ) : null}

          {formError ? (
            <div className="cp-banner cp-banner-warn" role="alert">
              {formError}
            </div>
          ) : null}

          <div className="cp-row-between">
            <span className="cp-help">已开启本机自动存草稿</span>
            <button type="submit" className="cp-btn cp-btn-primary" disabled={submitting}>
              {submitting ? "正在保存…" : "保存并看写后回应"}
            </button>
          </div>
        </form>

        {/* Right: Recent Diary History with Pagination & Error Retry */}
        <aside className="cp-card cp-stack-sm" aria-labelledby="diary-history-heading">
          <div className="cp-row-between">
            <h2 id="diary-history-heading" className="cp-card-title">
              最近记录（点击可回看反馈）
            </h2>
            {history.length > 0 ? <span className="cp-badge">{history.length} 条</span> : null}
          </div>

          {historyLoading ? (
            <p className="cp-help" aria-live="polite">
              正在读取最近记录…
            </p>
          ) : historyError ? (
            <div className="cp-banner cp-banner-warn" role="alert">
              <p className="cp-copy-flush">{historyError}</p>
              <div>
                <button
                  type="button"
                  className="cp-btn cp-btn-secondary cp-btn-sm"
                  onClick={refreshHistory}
                >
                  重试读取
                </button>
              </div>
            </div>
          ) : history.length === 0 ? (
            <p className="cp-help">你记下的每一件小事都会留在这里，方便日后看见规律。</p>
          ) : (
            <div className="cp-stack-sm">
              {pagedHistory.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className={`cp-quick-card-btn${activeDiary?.id === item.id ? " is-active" : ""}`}
                  onClick={() => {
                    if (isHighRiskTriggered(item) || item.risk_level === "high") {
                      setActiveDiary(item);
                      setFeedback(null);
                      setFeedbackError("");
                      return;
                    }
                    void loadFeedbackForDiary(item);
                  }}
                >
                  <div className="cp-row-between">
                    <strong>{item.scene || "亲子互动"}</strong>
                    <span className="cp-help cp-meta-nowrap">
                      {String(item.created_at || "").slice(5, 16).replace("T", " ")}
                    </span>
                  </div>
                  <span>
                    {displayStoredEmotion(item.parent_emotion)}
                    {item.parent_emotion_intensity ? `，紧绷 ${item.parent_emotion_intensity}/10` : ""}
                  </span>
                  <span className="cp-history-excerpt">
                    {item.event_description.slice(0, 48)}
                    {item.event_description.length > 48 ? "…" : ""}
                  </span>
                </button>
              ))}

              {totalHistoryPages > 1 ? (
                <nav className="cp-history-pagination" aria-label="历史日记分页">
                  <button
                    type="button"
                    className="cp-btn cp-btn-outline cp-btn-sm"
                    disabled={safeHistoryPage <= 1}
                    onClick={() => setHistoryPage((p) => Math.max(1, p - 1))}
                  >
                    上一页
                  </button>
                  <span className="cp-help">
                    {safeHistoryPage} / {totalHistoryPages}
                  </span>
                  <button
                    type="button"
                    className="cp-btn cp-btn-outline cp-btn-sm"
                    disabled={safeHistoryPage >= totalHistoryPages}
                    onClick={() => setHistoryPage((p) => Math.min(totalHistoryPages, p + 1))}
                  >
                    下一页
                  </button>
                </nav>
              ) : null}
            </div>
          )}
        </aside>
      </div>
    </CompanionShell>
  );
}
