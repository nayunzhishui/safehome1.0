// Author: Antigravity | Date: 2026-12-10 | Tool created by Antigravity
// L0 支持性自助整理与回看信组件（Stage 13 · W13-09）：
// 同步小程序 subpackages/ta/pages/supportive-review-* 能力至 Web 端 /companion/growth?tab=review，
// 完整对接 /api/supportive-review 6 个接口，挂接 Stage 11 T-02 100 秒示范动画，
// 支持主题与问题起草、具体经历与例外资源、关联已有测评、手账回看信（含 Level 3 可先不看折叠、核对、复制与轻声听）与小实验，
// 严守 L0 非诊断边界、纯本人隔离与高危零装饰安全熔断。
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { motion } from "motion/react";
import { AppLink } from "../router";
import {
  createSupportiveReview,
  deleteSupportiveReview,
  getSupportiveReview,
  getSupportiveReviewGuide,
  listSupportiveReviews,
  updateSupportiveReview,
  type SupportiveReviewDetail,
  type SupportiveReviewGuide,
  type SupportiveReviewSummary,
} from "../services/domains/growthCommerceApi";
import {
  listAssessmentResults,
  type AssessmentResultSummary,
} from "../services/domains/parentCompanionApi";
import {
  listScaleExplainers,
  type ScaleExplainerItem,
} from "../services/domains/assessmentCenterApi";
import { DomainApiError } from "../services/domains/httpClient";
import { ScaleExplainerPreGuide } from "./ScaleExplainerPreGuide";
import { copyTextSafely } from "./topic/WritingFeedbackPanel";
import { useGentleSpeech } from "./topic/voiceSpeech";
import { GentleReleaseParticles } from "./CompanionMotionFx";

type ReviewStepKey = "question" | "episode" | "scales" | "letter" | "experiment";

const REVIEW_STEPS: readonly { key: ReviewStepKey; label: string }[] = [
  { key: "question", label: "1. 问题与猜测" },
  { key: "episode", label: "2. 经历与例外" },
  { key: "scales", label: "3. 关联测评" },
  { key: "letter", label: "4. 回看信" },
  { key: "experiment", label: "5. 小实验" },
];

const FEATURED_TOPIC_IDS = [
  "parenting_relationship",
  "emotion_handling",
  "self_view",
  "worry_tension",
  "stress_recovery",
] as const;

const STOP_CONDITION_CHIPS = [
  "太累就改天再试",
  "孩子明显抵触就先停下",
  "紧绷到 8 分先暂停降温",
] as const;

const SCORE_0_TO_10 = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10] as const;

function sanitizeLabel(raw?: string | null): string {
  return String(raw || "")
    .replace(/\s*\u00b7\s*/g, " — ")
    .trim();
}

function adaptPlatformPrivacyCopy(raw?: string | null): string {
  return String(raw || "")
    .replace(/在小程序里/g, "在自己的账号里")
    .trim();
}

function statusMeta(status?: string): { label: string; tone: "progress" | "due" | "done" } {
  if (status === "completed") return { label: "已完成", tone: "done" };
  if (status === "followup_due") return { label: "待回看", tone: "due" };
  return { label: "整理中", tone: "progress" };
}

export interface SupportiveSelfReviewTabProps {
  userRole: string;
  onRiskChange?: (highRisk: boolean) => void;
}

export function SupportiveSelfReviewTab({
  userRole,
  onRiskChange,
}: SupportiveSelfReviewTabProps) {
  const isParticipant = userRole === "parent" || userRole === "student";
  const speech = useGentleSpeech();
  const { stop: stopSpeech } = speech;

  const [guide, setGuide] = useState<SupportiveReviewGuide | null>(null);
  const [tutorialT02, setTutorialT02] = useState<ScaleExplainerItem | null>(null);
  const [reviews, setReviews] = useState<SupportiveReviewSummary[]>([]);
  const [assessments, setAssessments] = useState<AssessmentResultSummary[]>([]);
  const [loadingList, setLoadingList] = useState(false);
  const [listError, setListError] = useState("");

  const [mode, setMode] = useState<"create" | "detail">("create");
  const [activeReview, setActiveReview] = useState<SupportiveReviewDetail | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [activeStep, setActiveStep] = useState<ReviewStepKey>("question");

  // Create form state
  const [showAllTopics, setShowAllTopics] = useState(false);
  const [newTopicId, setNewTopicId] = useState("parenting_relationship");
  const [newQuestion, setNewQuestion] = useState("");
  const [newQuestionHistory, setNewQuestionHistory] = useState("");
  const [creating, setCreating] = useState(false);

  // Detail editable buffers
  const [guessText, setGuessText] = useState("");
  const [hopedChangeText, setHopedChangeText] = useState("");
  const [epSituation, setEpSituation] = useState("");
  const [epBody, setEpBody] = useState("");
  const [epThought, setEpThought] = useState("");
  const [epAction, setEpAction] = useState("");
  const [epAfter, setEpAfter] = useState("");
  const [epIntensity, setEpIntensity] = useState<number | null>(null);
  const [excException, setExcException] = useState("");
  const [excResources, setExcResources] = useState("");
  const [selectedResultIds, setSelectedResultIds] = useState<string[]>([]);
  const [letterChecksDraft, setLetterChecksDraft] = useState<Record<string, { fit?: string; note?: string }>>({});
  const [expandedAngles, setExpandedAngles] = useState(false);
  const [expIdea, setExpIdea] = useState("");
  const [expObstacle, setExpObstacle] = useState("");
  const [expPlanB, setExpPlanB] = useState("");
  const [expStop, setExpStop] = useState("");
  const [expDate, setExpDate] = useState("");
  const [expCardId, setExpCardId] = useState("");

  const [savingStep, setSavingStep] = useState(false);
  const [actionError, setActionError] = useState("");
  const [actionNotice, setActionNotice] = useState("");
  const [letterCopied, setLetterCopied] = useState(false);
  const [releaseSeq, setReleaseSeq] = useState(0);

  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      stopSpeech();
    };
  }, [stopSpeech]);

  // Load T-02 tutorial video
  useEffect(() => {
    let alive = true;
    listScaleExplainers()
      .then((res) => {
        if (!alive) return;
        const t02 = (res.explainers || []).find((item) => item.id === "T-02") || null;
        setTutorialT02(t02);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  const hydrateDetailBuffers = useCallback((detail: SupportiveReviewDetail) => {
    setGuessText(detail.guess || "");
    setHopedChangeText(detail.hoped_change || "");
    setEpSituation(detail.episode?.situation || "");
    setEpBody(detail.episode?.body_feeling || "");
    setEpThought(detail.episode?.thought || "");
    setEpAction(detail.episode?.action || "");
    setEpAfter(detail.episode?.after || "");
    setEpIntensity(
      typeof detail.episode?.intensity === "number" ? detail.episode.intensity : null,
    );
    setExcException(detail.exceptions?.exception || "");
    setExcResources(detail.exceptions?.resources || "");
    setSelectedResultIds((detail.linked_results || []).map((r) => r.id));
    setLetterChecksDraft(detail.letter_checks || {});
    setExpandedAngles(false);
    setExpIdea(detail.experiment?.own_idea || "");
    setExpObstacle(detail.experiment?.obstacle || "");
    setExpPlanB(detail.experiment?.plan_b || "");
    setExpStop(detail.experiment?.stop_condition || "");
    setExpDate(detail.experiment?.planned_date || "");
    setExpCardId(detail.experiment?.card_id || "");
  }, []);

  const openReviewDetail = useCallback(
    async (reviewId: string, preferredStep?: ReviewStepKey) => {
      stopSpeech();
      setLoadingDetail(true);
      setActionError("");
      setActionNotice("");
      try {
        const detail = await getSupportiveReview(reviewId);
        if (!mountedRef.current) return;
        setActiveReview(detail);
        hydrateDetailBuffers(detail);
        setMode("detail");
        if (preferredStep) {
          setActiveStep(preferredStep);
        } else if (detail.letter?.safety_only || detail.risk?.level === "high") {
          setActiveStep("letter");
        } else {
          setActiveStep("letter");
        }
      } catch (err) {
        if (!mountedRef.current) return;
        setActionError(err instanceof Error ? err.message : "这份自助整理暂时未能打开。");
      } finally {
        if (mountedRef.current) setLoadingDetail(false);
      }
    },
    [hydrateDetailBuffers, stopSpeech],
  );

  const loadWorkspace = useCallback(async () => {
    if (!isParticipant) return;
    setLoadingList(true);
    setListError("");
    try {
      const [guideRes, reviewsRes, assessRes] = await Promise.all([
        getSupportiveReviewGuide(),
        listSupportiveReviews(),
        listAssessmentResults({ limit: 12 }).catch(() => ({ items: [] })),
      ]);
      if (!mountedRef.current) return;
      setGuide(guideRes);
      const items = reviewsRes.items || [];
      setReviews(items);
      setAssessments(assessRes.items || []);
      if (items.length > 0 && !activeReview) {
        await openReviewDetail(items[0].id, "letter");
      }
    } catch (err) {
      if (!mountedRef.current) return;
      setListError(
        err instanceof DomainApiError ? err.message : "自助整理模块暂时未能读取，请稍后重试。",
      );
    } finally {
      if (mountedRef.current) setLoadingList(false);
    }
  }, [isParticipant, activeReview, openReviewDetail]);

  useEffect(() => {
    void loadWorkspace();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isParticipant]);

  const highRisk = Boolean(
    activeReview?.risk?.level === "high" || activeReview?.letter?.safety_only,
  );

  useEffect(() => {
    onRiskChange?.(highRisk);
  }, [highRisk, onRiskChange]);

  const visibleTopics = useMemo(() => {
    const all = guide?.topics || [];
    if (showAllTopics || all.length <= 5) return all;
    const featured = FEATURED_TOPIC_IDS.map((id) => all.find((t) => t.id === id)).filter(
      (t): t is NonNullable<typeof t> => Boolean(t),
    );
    return featured.length > 0 ? featured : all.slice(0, 5);
  }, [guide?.topics, showAllTopics]);

  const selectedTopic = useMemo(
    () => (guide?.topics || []).find((t) => t.id === newTopicId) || null,
    [guide?.topics, newTopicId],
  );

  const refreshSummaryList = useCallback(async () => {
    try {
      const res = await listSupportiveReviews();
      if (mountedRef.current) setReviews(res.items || []);
    } catch {
      // Non-fatal
    }
  }, []);

  const handleCreateReview = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanQ = newQuestion.trim();
    if (!cleanQ) {
      setActionError("先写下你最想弄明白的一个问题，不用很完整，大白话就好。");
      return;
    }
    if (creating) return;
    setCreating(true);
    setActionError("");
    setActionNotice("");
    try {
      const created = await createSupportiveReview({
        question: cleanQ,
        question_history: newQuestionHistory.trim(),
        topic_id: newTopicId || undefined,
      });
      if (!mountedRef.current) return;
      setNewQuestion("");
      setNewQuestionHistory("");
      setActiveReview(created);
      hydrateDetailBuffers(created);
      setMode("detail");
      setActiveStep(created.risk?.level === "high" ? "letter" : "question");
      setActionNotice("已开启这份自助整理，你可以顺着几步慢慢写，也可以随时直接看回看信。");
      if (created.risk?.level !== "high") {
        setReleaseSeq((s) => s + 1);
      }
      await refreshSummaryList();
    } catch (err) {
      if (!mountedRef.current) return;
      setActionError(err instanceof Error ? err.message : "创建这份整理失败，请稍后重试。");
    } finally {
      if (mountedRef.current) setCreating(false);
    }
  };

  const saveSection = async (
    section: Parameters<typeof updateSupportiveReview>[1]["section"],
    data: Record<string, unknown>,
    successMsg: string,
    nextStepAfter?: ReviewStepKey,
  ) => {
    if (!activeReview || savingStep) return;
    setSavingStep(true);
    setActionError("");
    setActionNotice("");
    try {
      const updated = await updateSupportiveReview(activeReview.id, {
        section,
        expected_version: activeReview.version,
        data,
      });
      if (!mountedRef.current) return;
      setActiveReview(updated);
      hydrateDetailBuffers(updated);
      setActionNotice(successMsg);
      if (updated.risk?.level !== "high" && section === "experiment") {
        setReleaseSeq((s) => s + 1);
      }
      if (nextStepAfter && updated.risk?.level !== "high") {
        setActiveStep(nextStepAfter);
      }
      await refreshSummaryList();
    } catch (err) {
      if (!mountedRef.current) return;
      setActionError(err instanceof Error ? err.message : "保存失败，请稍后重试。");
    } finally {
      if (mountedRef.current) setSavingStep(false);
    }
  };

  const handleDelete = async (reviewId: string) => {
    if (deletingId) return;
    setDeletingId(reviewId);
    setActionError("");
    setActionNotice("");
    try {
      await deleteSupportiveReview(reviewId);
      if (!mountedRef.current) return;
      const remaining = reviews.filter((r) => r.id !== reviewId);
      setReviews(remaining);
      setConfirmDeleteId(null);
      if (activeReview?.id === reviewId) {
        stopSpeech();
        setActiveReview(null);
        if (remaining.length > 0) {
          await openReviewDetail(remaining[0].id, "letter");
        } else {
          setMode("create");
        }
      }
      setActionNotice("已删除这份自助整理记录。");
    } catch (err) {
      if (!mountedRef.current) return;
      setActionError(err instanceof Error ? err.message : "删除失败，请稍后重试。");
    } finally {
      if (mountedRef.current) setDeletingId(null);
    }
  };

  const letterPlainText = useMemo(() => {
    const letter = activeReview?.letter;
    if (!letter) return "";
    const lines: string[] = [];
    if (letter.title) lines.push(letter.title);
    if (letter.opening) lines.push(letter.opening);
    for (const sec of letter.sections || []) {
      if (sec.collapsed && !expandedAngles) continue;
      if (sec.title) lines.push(`\n${sec.title}`);
      for (const item of sec.items || []) {
        const prefix = item.label ? `${sanitizeLabel(item.label)}：` : "";
        lines.push(`${prefix}${item.text}`);
      }
    }
    if (letter.closing) lines.push(`\n${letter.closing}`);
    return lines.join("\n");
  }, [activeReview?.letter, expandedAngles]);

  const handleCopyLetter = async () => {
    if (!letterPlainText) return;
    const ok = await copyTextSafely(letterPlainText);
    if (!ok) return;
    setLetterCopied(true);
    window.setTimeout(() => {
      if (mountedRef.current) setLetterCopied(false);
    }, 2200);
  };

  const handleSpeakLetter = () => {
    if (!letterPlainText) return;
    if (speech.isPlaying && speech.activeClipId === "sr-letter") {
      speech.togglePause();
      return;
    }
    speech.speak(letterPlainText.replace(/\n+/g, "。"), {
      clipId: "sr-letter",
      rate: 0.88,
      volume: 0.9,
      pitch: 1.0,
    });
  };

  if (!isParticipant) {
    return (
      <section className="cp-grw-card cp-stack-sm" aria-label="自助整理说明">
        <h3>自助整理（回看信）仅面向参与者本人账号</h3>
        <p className="cp-copy-soft">
          为了严守 L0 纯自助隐私边界，自助整理记录不进入研究导出、不向工作人员后台开放。使用家长或学生本人账号登录后，可在这里整理自己的问题、连接测评线索并生成给自己的回看信。
        </p>
      </section>
    );
  }

  return (
    <section className="cp-stack" aria-label="自助整理与给自己的回看信">
      {/* Stage 11 T-02 100s Supportive Review Guide (hidden under high risk) */}
      {!highRisk && tutorialT02 ? (
        <ScaleExplainerPreGuide explainer={tutorialT02} mode="pretest" variant="tutorial" />
      ) : null}

      {listError ? (
        <div className="cp-banner cp-banner-warn" role="alert">
          <p className="cp-copy-flush">{listError}</p>
          <div>
            <button
              type="button"
              className="cp-btn cp-btn-secondary cp-btn-sm"
              onClick={() => void loadWorkspace()}
            >
              重试读取
            </button>
          </div>
        </div>
      ) : null}

      <div className="cp-sr-layout">
        {/* Left Sidebar: My Self-Review List */}
        <aside className="cp-card cp-stack-sm cp-sr-sidebar" aria-labelledby="sr-list-heading">
          <div className="cp-row-between">
            <h3 id="sr-list-heading" className="cp-card-title">
              我的自助整理
            </h3>
            <span className="cp-help cp-tabular-nums">{reviews.length} 份</span>
          </div>

          <button
            type="button"
            className="cp-btn cp-btn-primary cp-btn-sm"
            onClick={() => {
              stopSpeech();
              setMode("create");
              setActionError("");
              setActionNotice("");
            }}
          >
            + 开始一份新的整理
          </button>

          {loadingList && reviews.length === 0 ? (
            <p className="cp-help">正在读取你的自助整理记录…</p>
          ) : reviews.length === 0 ? (
            <p className="cp-help">
              这里记录只属于你自己，不进入研究导出，随时可删改。在右侧写下眼下最想理清的一个小问题就可以开始。
            </p>
          ) : (
            <div className="cp-sr-list">
              {reviews.map((item) => {
                const isSelected = mode === "detail" && activeReview?.id === item.id;
                const st = statusMeta(item.status);
                const confirming = confirmDeleteId === item.id;
                const deleting = deletingId === item.id;
                return (
                  <div
                    key={item.id}
                    className={`cp-sr-list-item${isSelected ? " is-selected" : ""}`}
                  >
                    <button
                      type="button"
                      className="cp-sr-list-btn"
                      aria-current={isSelected ? "true" : undefined}
                      onClick={() => void openReviewDetail(item.id)}
                    >
                      <div className="cp-row-between">
                        <span className="cp-grw-tag">{item.topic_title || "自我梳理"}</span>
                        <span className={`cp-sr-status is-${st.tone}`}>{st.label}</span>
                      </div>
                      <strong className="cp-sr-list-q">{item.question}</strong>
                      <span className="cp-help cp-tabular-nums">更新于 {item.updated_on}</span>
                    </button>

                    <div className="cp-sr-list-ops">
                      {confirming ? (
                        <div className="cp-thermo-del-confirm" role="alert">
                          <span className="cp-help">删除后无法恢复，确认删除？</span>
                          <div className="cp-row cp-row-tight">
                            <button
                              type="button"
                              className="cp-btn cp-btn-danger cp-btn-sm"
                              disabled={deleting}
                              onClick={() => void handleDelete(item.id)}
                            >
                              {deleting ? "删除中…" : "确认删除"}
                            </button>
                            <button
                              type="button"
                              className="cp-btn cp-btn-outline cp-btn-sm"
                              disabled={deleting}
                              onClick={() => setConfirmDeleteId(null)}
                            >
                              取消
                            </button>
                          </div>
                        </div>
                      ) : (
                        <button
                          type="button"
                          className="cp-diary-item-link is-danger"
                          onClick={() => setConfirmDeleteId(item.id)}
                        >
                          删除
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </aside>

        {/* Right Main Stage: Create Starter OR Active Review Stepper + Letter */}
        <div className="cp-card cp-stack cp-sr-main">
          {!highRisk ? <GentleReleaseParticles triggerSeq={releaseSeq} tone="celadon" /> : null}

          {actionError ? (
            <div className="cp-banner cp-banner-warn" role="alert">
              {actionError}
            </div>
          ) : null}
          {actionNotice ? (
            <p className="cp-help cp-copy-success" role="status">
              {actionNotice}
            </p>
          ) : null}

          {loadingDetail ? (
            <p className="cp-help" aria-live="polite">
              正在展开这份整理与回看信…
            </p>
          ) : mode === "create" || !activeReview ? (
            <form className="cp-stack" onSubmit={(e) => void handleCreateReview(e)}>
              <div className="cp-stack-xs">
                <h3 className="cp-card-title">自己先理清眼下最发紧的一件事</h3>
                <p className="cp-copy-soft">
                  {guide?.boundary?.summary ||
                    "把你的问题、一次具体经历与问卷结果放在一起看，系统只用你自己的原话和固定说明拼出一封回看信，不作诊断或评判。"}
                </p>
                <p className="cp-help">
                  {adaptPlatformPrivacyCopy(
                    guide?.boundary?.privacy ||
                      "只有你本人能在自己的账号里查看这些记录；它们不进入研究导出，你可以随时删除。",
                  )}
                </p>
              </div>

              <div className="cp-field">
                <div className="cp-row-between">
                  <span className="cp-label">最贴近哪类困扰（可选）</span>
                  {(guide?.topics?.length || 0) > 5 ? (
                    <button
                      type="button"
                      className="cp-text-link cp-grw-inline-btn"
                      onClick={() => setShowAllTopics((v) => !v)}
                    >
                      {showAllTopics ? "收起其他主题" : `查看全部 ${guide?.topics.length} 个主题`}
                    </button>
                  ) : null}
                </div>
                <div className="cp-pills">
                  {visibleTopics.map((topic) => (
                    <button
                      key={topic.id}
                      type="button"
                      className={`cp-pill${newTopicId === topic.id ? " is-active" : ""}`}
                      aria-pressed={newTopicId === topic.id}
                      onClick={() => setNewTopicId(topic.id)}
                    >
                      {topic.title}
                    </button>
                  ))}
                </div>
                {selectedTopic ? (
                  <p className="cp-help">{selectedTopic.hint}</p>
                ) : null}
              </div>

              {selectedTopic?.examples && selectedTopic.examples.length > 0 ? (
                <div className="cp-field">
                  <span className="cp-label">可以借用这样温和好奇的问法（点一下填入再改）</span>
                  <div className="cp-pills">
                    {selectedTopic.examples.map((ex) => (
                      <button
                        key={ex}
                        type="button"
                        className="cp-chip"
                        onClick={() => setNewQuestion(ex)}
                      >
                        {ex}
                      </button>
                    ))}
                  </div>
                </div>
              ) : null}

              <div className="cp-field">
                <label className="cp-label" htmlFor="sr-new-question">
                  我眼下最想弄明白的问题
                </label>
                <textarea
                  id="sr-new-question"
                  className="cp-textarea cp-textarea--compact"
                  maxLength={200}
                  value={newQuestion}
                  onChange={(e) => setNewQuestion(e.target.value)}
                  placeholder="例如：孩子发脾气或拖拉时，我为什么也很快急起来？"
                />
                <span className="cp-help">
                  写成你真心想弄明白的问题，而不是“我是不是太差劲了”的是非题；请勿填写真实姓名或学校。
                </span>
              </div>

              <div className="cp-field">
                <label className="cp-label" htmlFor="sr-new-history">
                  这个问题最近是怎么冒出来的（可选）
                </label>
                <input
                  id="sr-new-history"
                  type="text"
                  className="cp-input"
                  maxLength={300}
                  value={newQuestionHistory}
                  onChange={(e) => setNewQuestionHistory(e.target.value)}
                  placeholder="例如：这学期作业变多后，每周总有两三个晚上特别容易绷不住。"
                />
              </div>

              <div>
                <button type="submit" className="cp-btn cp-btn-primary" disabled={creating}>
                  {creating ? "正在创建…" : "保存问题，进入整理"}
                </button>
              </div>
            </form>
          ) : (
            <div className="cp-stack">
              {/* Active Review Header */}
              <div className="cp-stack-xs">
                <div className="cp-row-between">
                  <span className="cp-grw-tag">
                    {activeReview.topic_title || "自助整理"}
                  </span>
                  <span className="cp-help cp-tabular-nums">
                    创建于 {activeReview.created_on}，更新于 {activeReview.updated_on}
                  </span>
                </div>
                <h3 className="cp-card-title">{activeReview.question}</h3>
              </div>

              {/* Risk Safety Intercept */}
              {highRisk ? (
                <section className="cp-banner-safety" role="alert">
                  <h3>先照顾好眼下的安全</h3>
                  <p>
                    {activeReview.risk?.message ||
                      "这份整理里出现了需要优先关注现实安全的信号。现在不需要勉强继续分析或做小实验，请先联系身边可信赖的人或官方援助热线。"}
                  </p>
                  <div className="cp-row">
                    <AppLink to="/emergency" className="cp-btn cp-btn-danger cp-btn-sm">
                      立即打开紧急求助（12356 / 120 / 110 / 12338）
                    </AppLink>
                  </div>
                </section>
              ) : null}

              {/* Stepper Bar */}
              <div className="cp-grw-range-seg cp-sr-step-bar" role="tablist" aria-label="自助整理步骤">
                {REVIEW_STEPS.map((st) => {
                  const active = activeStep === st.key;
                  return (
                    <button
                      key={st.key}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      className={`cp-grw-range-btn cp-thermo-range-btn${active ? " is-active" : ""}`}
                      onClick={() => {
                        setActiveStep(st.key);
                        setActionError("");
                        setActionNotice("");
                      }}
                    >
                      {active ? (
                        <motion.span
                          layoutId="sr-step-pill"
                          className="cp-thermo-range-pill"
                          transition={{ type: "spring", stiffness: 360, damping: 30 }}
                          aria-hidden="true"
                        />
                      ) : null}
                      <span className="cp-thermo-range-label">{st.label}</span>
                    </button>
                  );
                })}
              </div>

              {/* Step 1: Guess & Hoped Change */}
              {activeStep === "question" ? (
                <div className="cp-stack-sm">
                  <div className="cp-field">
                    <label className="cp-label" htmlFor="sr-guess">
                      我目前的初步猜测（可能是什么在推着我发紧）
                    </label>
                    <textarea
                      id="sr-guess"
                      className="cp-textarea cp-textarea--compact"
                      maxLength={300}
                      value={guessText}
                      onChange={(e) => setGuessText(e.target.value)}
                      placeholder="例如：我一看到他磨蹭，心里就觉得后面会一团糟，所以忍不住想马上推着走。"
                    />
                  </div>
                  <div className="cp-field">
                    <label className="cp-label" htmlFor="sr-hope">
                      我希望带来的一小点变化
                    </label>
                    <input
                      id="sr-hope"
                      type="text"
                      className="cp-input"
                      maxLength={300}
                      value={hopedChangeText}
                      onChange={(e) => setHopedChangeText(e.target.value)}
                      placeholder="例如：至少在晚饭后催作业时，能先稳住语气不急着吼。"
                    />
                  </div>
                  <div className="cp-row">
                    <button
                      type="button"
                      className="cp-btn cp-btn-primary cp-btn-sm"
                      disabled={savingStep}
                      onClick={() =>
                        void saveSection(
                          "guess",
                          { guess: guessText, hoped_change: hopedChangeText },
                          "已保存你的猜测与期待。",
                          "episode",
                        )
                      }
                    >
                      {savingStep ? "保存中…" : "保存并进入下一步"}
                    </button>
                  </div>
                </div>
              ) : null}

              {/* Step 2: Concrete Episode + Exceptions */}
              {activeStep === "episode" ? (
                <div className="cp-stack">
                  <div className="cp-diary-step-card cp-stack-sm">
                    <span className="cp-diary-step-kicker">最近一次具体经历</span>
                    <div className="cp-field">
                      <label className="cp-label" htmlFor="sr-ep-sit">
                        当时发生了什么
                      </label>
                      <textarea
                        id="sr-ep-sit"
                        className="cp-textarea cp-textarea--compact"
                        maxLength={300}
                        value={epSituation}
                        onChange={(e) => setEpSituation(e.target.value)}
                        placeholder="写清一个具体画面就好，不用长篇大论。"
                      />
                    </div>
                    <div className="cp-grid-2">
                      <div className="cp-field">
                        <label className="cp-label" htmlFor="sr-ep-body">
                          身体或情绪感觉
                        </label>
                        <input
                          id="sr-ep-body"
                          type="text"
                          className="cp-input"
                          maxLength={300}
                          value={epBody}
                          onChange={(e) => setEpBody(e.target.value)}
                          placeholder="例如：胸口发紧、嗓门变高"
                        />
                      </div>
                      <div className="cp-field">
                        <label className="cp-label" htmlFor="sr-ep-thought">
                          脑海里闪过的念头
                        </label>
                        <input
                          id="sr-ep-thought"
                          type="text"
                          className="cp-input"
                          maxLength={300}
                          value={epThought}
                          onChange={(e) => setEpThought(e.target.value)}
                          placeholder="例如：今天又得拖到十一点"
                        />
                      </div>
                    </div>
                    <div className="cp-grid-2">
                      <div className="cp-field">
                        <label className="cp-label" htmlFor="sr-ep-act">
                          当时我做了什么
                        </label>
                        <input
                          id="sr-ep-act"
                          type="text"
                          className="cp-input"
                          maxLength={300}
                          value={epAction}
                          onChange={(e) => setEpAction(e.target.value)}
                          placeholder="例如：连催了三遍、语气很硬"
                        />
                      </div>
                      <div className="cp-field">
                        <label className="cp-label" htmlFor="sr-ep-after">
                          之后发生了什么
                        </label>
                        <input
                          id="sr-ep-after"
                          type="text"
                          className="cp-input"
                          maxLength={300}
                          value={epAfter}
                          onChange={(e) => setEpAfter(e.target.value)}
                          placeholder="例如：气氛很僵，我也很自责"
                        />
                      </div>
                    </div>
                    <div className="cp-field">
                      <span className="cp-label">当时难受程度（0–10，可选）</span>
                      <div className="cp-thermo-scale-grid cp-thermo-scale-grid-11" role="group" aria-label="难受程度 0 到 10">
                        {SCORE_0_TO_10.map((lv) => (
                          <button
                            key={`sr-lv-${lv}`}
                            type="button"
                            className={`cp-temp-tile ${lv <= 3 ? "cp-temp-tile--calm" : lv <= 5 ? "cp-temp-tile--mild" : lv <= 7 ? "cp-temp-tile--tense" : "cp-temp-tile--high"}${epIntensity === lv ? " is-active" : ""}`}
                            aria-pressed={epIntensity === lv}
                            onClick={() => setEpIntensity(epIntensity === lv ? null : lv)}
                          >
                            {lv}
                          </button>
                        ))}
                      </div>
                    </div>
                    <div>
                      <button
                        type="button"
                        className="cp-btn cp-btn-secondary cp-btn-sm"
                        disabled={savingStep}
                        onClick={() =>
                          void saveSection(
                            "episode",
                            {
                              situation: epSituation,
                              body_feeling: epBody,
                              thought: epThought,
                              action: epAction,
                              after: epAfter,
                              intensity: epIntensity,
                            },
                            "已保存这次具体经历。",
                          )
                        }
                      >
                        {savingStep ? "保存中…" : "保存具体经历"}
                      </button>
                    </div>
                  </div>

                  <div className="cp-diary-step-card cp-stack-sm">
                    <span className="cp-diary-step-kicker">例外时刻与曾经帮到我的事</span>
                    <div className="cp-field">
                      <label className="cp-label" htmlFor="sr-exc-1">
                        有没有哪一次情况稍微好一点（例外时刻）
                      </label>
                      <input
                        id="sr-exc-1"
                        type="text"
                        className="cp-input"
                        maxLength={300}
                        value={excException}
                        onChange={(e) => setExcException(e.target.value)}
                        placeholder="例如：周六不赶时间时，先陪着聊了五分钟，氛围松快很多。"
                      />
                    </div>
                    <div className="cp-field">
                      <label className="cp-label" htmlFor="sr-exc-2">
                        曾经帮我稳住过的人、事或小办法
                      </label>
                      <input
                        id="sr-exc-2"
                        type="text"
                        className="cp-input"
                        maxLength={300}
                        value={excResources}
                        onChange={(e) => setExcResources(e.target.value)}
                        placeholder="例如：先去厨房倒杯温水、让伴侣接手十分钟。"
                      />
                    </div>
                    <div>
                      <button
                        type="button"
                        className="cp-btn cp-btn-primary cp-btn-sm"
                        disabled={savingStep}
                        onClick={() =>
                          void saveSection(
                            "exceptions",
                            { exception: excException, resources: excResources },
                            "已保存例外时刻与支持资源。",
                            "scales",
                          )
                        }
                      >
                        {savingStep ? "保存中…" : "保存并下一步"}
                      </button>
                    </div>
                  </div>
                </div>
              ) : null}

              {/* Step 3: Link Existing Assessment Results (optional, max 3) */}
              {activeStep === "scales" ? (
                <div className="cp-stack-sm">
                  <p className="cp-copy-soft">
                    可以把最近做过的 1–3 份支持性测评结果挂进这份整理里，回看信会自动把固定维度线索和你写的原话放在一起对照（不关联也可以直接看回看信）。
                  </p>
                  {assessments.length === 0 ? (
                    <div className="cp-diary-empty-box cp-stack-xs">
                      <p className="cp-help">还没有支持性测评记录，可以直接跳到「4. 回看信」，或有需要时去测一份。</p>
                      <div>
                        <AppLink to="/assessment" className="cp-text-link">
                          去支持性测评中心 →
                        </AppLink>
                      </div>
                    </div>
                  ) : (
                    <div className="cp-grw-hairline-list">
                      {assessments.slice(0, 8).map((item) => {
                        const checked = selectedResultIds.includes(item.id);
                        const disabled = !checked && selectedResultIds.length >= 3;
                        return (
                          <div key={item.id} className="cp-grw-hairline-row">
                            <div>
                              <strong>{item.worksheet_title || "支持性测评"}</strong>
                              <div className="cp-help cp-tabular-nums">
                                {String(item.created_at || "").slice(0, 10)}
                              </div>
                            </div>
                            <button
                              type="button"
                              className={`cp-btn cp-btn-sm ${checked ? "cp-btn-primary" : "cp-btn-outline"}`}
                              disabled={disabled}
                              onClick={() =>
                                setSelectedResultIds((prev) =>
                                  prev.includes(item.id)
                                    ? prev.filter((id) => id !== item.id)
                                    : [...prev, item.id].slice(0, 3),
                                )
                              }
                            >
                              {checked ? "已加入" : "加入整理"}
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}
                  <div className="cp-row">
                    <button
                      type="button"
                      className="cp-btn cp-btn-primary cp-btn-sm"
                      disabled={savingStep}
                      onClick={() =>
                        void saveSection(
                          "scales",
                          { result_ids: selectedResultIds },
                          "已更新关联测评并刷新回看信。",
                          "letter",
                        )
                      }
                    >
                      {savingStep ? "保存中…" : "保存并查看回看信"}
                    </button>
                    <button
                      type="button"
                      className="cp-btn cp-btn-ghost cp-btn-sm"
                      onClick={() => setActiveStep("letter")}
                    >
                      直接看回看信
                    </button>
                  </div>
                </div>
              ) : null}

              {/* Step 4: Self-Review Letter Sheet */}
              {activeStep === "letter" && activeReview.letter ? (
                <div className="cp-stack">
                  <div className="cp-letter-sheet">
                    <div className="cp-letter-meta-bar">
                      <span className="cp-help">给自己的回看信（基于你的原话与固定说明）</span>
                      {!highRisk ? (
                        <div className="cp-row cp-row-tight">
                          <button
                            type="button"
                            className="cp-btn cp-btn-outline cp-btn-sm"
                            onClick={handleSpeakLetter}
                          >
                            {speech.isPlaying && speech.activeClipId === "sr-letter"
                              ? speech.isPaused
                                ? "继续播报"
                                : "暂停播报"
                              : "轻声听回看信"}
                          </button>
                          <button
                            type="button"
                            className="cp-btn cp-btn-outline cp-btn-sm"
                            onClick={() => void handleCopyLetter()}
                          >
                            {letterCopied ? "已复制全文" : "复制回看信"}
                          </button>
                        </div>
                      ) : null}
                    </div>

                    <div className="cp-letter-prose">
                      {activeReview.letter.opening ? (
                        <p className="cp-letter-lead">{activeReview.letter.opening}</p>
                      ) : null}

                      {(activeReview.letter.sections || []).map((sec) => {
                        const isLevel3Collapsed = Boolean(sec.collapsed) && !expandedAngles;
                        return (
                          <div key={sec.id} className="cp-sr-letter-section">
                            <div className="cp-row-between">
                              {sec.title ? <h4 className="cp-sr-letter-sec-title">{sec.title}</h4> : null}
                              {sec.collapsed ? (
                                <button
                                  type="button"
                                  className="cp-text-link cp-grw-inline-btn"
                                  aria-expanded={expandedAngles}
                                  onClick={() => setExpandedAngles((v) => !v)}
                                >
                                  {expandedAngles ? "先收起" : "点开看看（也可以先不看）"}
                                </button>
                              ) : null}
                            </div>

                            {sec.intro && !isLevel3Collapsed ? (
                              <p className="cp-help">{sec.intro}</p>
                            ) : null}

                            {!isLevel3Collapsed ? (
                              <div className="cp-stack-sm">
                                {(sec.items || []).map((item) => {
                                  const existingFit = letterChecksDraft[item.id]?.fit || "";
                                  return (
                                    <div key={item.id} className="cp-sr-letter-item">
                                      {item.label ? (
                                        <span className="cp-sr-letter-label">
                                          {sanitizeLabel(item.label)}
                                        </span>
                                      ) : null}
                                      <p className="cp-letter-body">{item.text}</p>
                                      {item.checkable &&
                                      (activeReview.letter?.check_options?.length || 0) > 0 ? (
                                        <div className="cp-pills">
                                          {(activeReview.letter?.check_options || []).map((opt) => (
                                            <button
                                              key={`${item.id}-${opt.value}`}
                                              type="button"
                                              className={`cp-pill cp-pill--compact${existingFit === opt.value ? " is-active" : ""}`}
                                              aria-pressed={existingFit === opt.value}
                                              onClick={() =>
                                                setLetterChecksDraft((prev) => ({
                                                  ...prev,
                                                  [item.id]: {
                                                    ...prev[item.id],
                                                    fit: existingFit === opt.value ? "" : opt.value,
                                                  },
                                                }))
                                              }
                                            >
                                              {opt.label}
                                            </button>
                                          ))}
                                        </div>
                                      ) : null}
                                    </div>
                                  );
                                })}
                              </div>
                            ) : null}
                          </div>
                        );
                      })}

                      {activeReview.letter.closing ? (
                        <p className="cp-help cp-sr-letter-closing">{activeReview.letter.closing}</p>
                      ) : null}
                    </div>
                  </div>

                  {!highRisk ? (
                    <div className="cp-row">
                      {Object.keys(letterChecksDraft).length > 0 ? (
                        <button
                          type="button"
                          className="cp-btn cp-btn-secondary cp-btn-sm"
                          disabled={savingStep}
                          onClick={() =>
                            void saveSection(
                              "letter_checks",
                              { checks: letterChecksDraft },
                              "已记下你对回看信线索的核对。",
                            )
                          }
                        >
                          {savingStep ? "保存中…" : "保存线索核对"}
                        </button>
                      ) : null}
                      <button
                        type="button"
                        className="cp-btn cp-btn-primary cp-btn-sm"
                        onClick={() => setActiveStep("experiment")}
                      >
                        下一步：挑一个小实验试一试 →
                      </button>
                    </div>
                  ) : null}
                </div>
              ) : null}

              {/* Step 5: Small Safe Experiment */}
              {activeStep === "experiment" && !highRisk ? (
                <div className="cp-stack-sm">
                  {(activeReview.card_options?.length || 0) > 0 ? (
                    <div className="cp-field">
                      <span className="cp-label">可顺手配合的微练习卡（可选）</span>
                      <div className="cp-pills">
                        {(activeReview.card_options || []).map((card) => (
                          <button
                            key={card.id}
                            type="button"
                            className={`cp-pill${expCardId === card.id ? " is-active" : ""}`}
                            aria-pressed={expCardId === card.id}
                            onClick={() => setExpCardId(expCardId === card.id ? "" : card.id)}
                          >
                            {card.title}
                            {card.duration_minutes ? `（约 ${card.duration_minutes} 分钟）` : ""}
                          </button>
                        ))}
                      </div>
                    </div>
                  ) : null}

                  <div className="cp-field">
                    <label className="cp-label" htmlFor="sr-exp-idea">
                      这周我想轻试的一件小事（必填）
                    </label>
                    <input
                      id="sr-exp-idea"
                      type="text"
                      className="cp-input"
                      maxLength={200}
                      value={expIdea}
                      onChange={(e) => setExpIdea(e.target.value)}
                      placeholder="例如：晚饭后催作业前，先停 3 秒、只提一个最小动作。"
                    />
                  </div>

                  <div className="cp-grid-2">
                    <div className="cp-field">
                      <label className="cp-label" htmlFor="sr-exp-obs">
                        可能遇到的阻碍（可选）
                      </label>
                      <input
                        id="sr-exp-obs"
                        type="text"
                        className="cp-input"
                        maxLength={200}
                        value={expObstacle}
                        onChange={(e) => setExpObstacle(e.target.value)}
                        placeholder="例如：下班太累、时间已经很晚"
                      />
                    </div>
                    <div className="cp-field">
                      <label className="cp-label" htmlFor="sr-exp-planb">
                        备用温和退路（可选）
                      </label>
                      <input
                        id="sr-exp-planb"
                        type="text"
                        className="cp-input"
                        maxLength={200}
                        value={expPlanB}
                        onChange={(e) => setExpPlanB(e.target.value)}
                        placeholder="例如：实在太累就先说“我们先各歇五分钟”"
                      />
                    </div>
                  </div>

                  <div className="cp-field">
                    <label className="cp-label" htmlFor="sr-exp-stop">
                      什么情况下先停下来（停止条件，必填）
                    </label>
                    <div className="cp-pills">
                      {STOP_CONDITION_CHIPS.map((chip) => (
                        <button
                          key={chip}
                          type="button"
                          className={`cp-pill cp-pill--compact${expStop === chip ? " is-active" : ""}`}
                          onClick={() => setExpStop(chip)}
                        >
                          {chip}
                        </button>
                      ))}
                    </div>
                    <input
                      id="sr-exp-stop"
                      type="text"
                      className="cp-input"
                      maxLength={200}
                      value={expStop}
                      onChange={(e) => setExpStop(e.target.value)}
                      placeholder="例如：太累或紧绷冲上 8 分时就先停下，不硬撑。"
                    />
                  </div>

                  <div className="cp-row">
                    <label className="cp-row cp-row-tight">
                      <span className="cp-label">计划尝试日期（可选）</span>
                      <input
                        type="date"
                        className="cp-input cp-date-input"
                        value={expDate}
                        onChange={(e) => setExpDate(e.target.value)}
                      />
                    </label>
                  </div>

                  <div className="cp-row">
                    <button
                      type="button"
                      className="cp-btn cp-btn-primary cp-btn-sm"
                      disabled={savingStep}
                      onClick={() => {
                        if (!expIdea.trim() || !expStop.trim()) {
                          setActionError("请写下想尝试的小事，以及什么情况下先停下来。");
                          return;
                        }
                        void saveSection(
                          "experiment",
                          {
                            own_idea: expIdea,
                            obstacle: expObstacle,
                            plan_b: expPlanB,
                            stop_condition: expStop,
                            card_id: expCardId || undefined,
                            planned_date: expDate || undefined,
                          },
                          "已保存这个小实验，可以按自己的节奏轻试一次。",
                        );
                      }}
                    >
                      {savingStep ? "保存中…" : "保存这个小实验"}
                    </button>
                    {expCardId ? (
                      <AppLink
                        to={`/companion/training?card_id=${encodeURIComponent(expCardId)}`}
                        className="cp-btn cp-btn-secondary cp-btn-sm"
                      >
                        去练这张配套卡 →
                      </AppLink>
                    ) : null}
                  </div>
                </div>
              ) : null}
            </div>
          )}

          <p className="cp-boundary-note">
            {activeReview?.boundary_notice ||
              "自助整理只用于自我了解，不构成诊断、专业评估或治疗建议；遇到紧急情况请直接打开紧急求助（12356 / 120 / 110 / 12338）。"}
          </p>
        </div>
      </div>
    </section>
  );
}
