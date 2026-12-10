// Author: Antigravity | Date: 2026-11-24 | Tool created by Antigravity
import React, { useEffect, useMemo, useRef, useState } from "react";
import { motion } from "motion/react";
import { AppLink, navigate } from "../router";
import { BreathingCeladonOrb } from "./BreathingCeladonOrb";
import { getUser } from "../services/authState";
import {
  createCheckin,
  getCachedQuickCards,
  getQuickCardsMerged,
  savePendingGuestQuickCheckin,
  trackProductEvent,
  type MergedQuickCard,
  type MergedQuickCardsBundle,
  type QuickCardGroupKey,
} from "../services/domains/parentCompanionApi";
import { createIdempotencyKey } from "../services/domains/httpClient";

const SCORES = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10] as const;

type ModalPhase = "before" | "playing" | "after" | "done";
type BreathStage = "inhale" | "hold" | "exhale";

export interface QuickCardModalProps {
  open: boolean;
  onClose: () => void;
  initialGroup?: QuickCardGroupKey;
  initialCardId?: string;
}

function isPlayableWebAudio(fileId?: string): boolean {
  if (!fileId) return false;
  const trimmed = fileId.trim();
  if (!trimmed || trimmed.startsWith("cloud://")) return false;
  return trimmed.startsWith("http://") || trimmed.startsWith("https://") || trimmed.startsWith("/");
}

function formatScoreDisplay(score: number | null): string {
  if (score === null) return "未打分";
  return `${score} / 10${score === 0 ? "（平静）" : ""}`;
}

export function QuickCardModal({
  open,
  onClose,
  initialGroup = "heat",
  initialCardId,
}: QuickCardModalProps) {
  const [bundle, setBundle] = useState<MergedQuickCardsBundle | null>(() => getCachedQuickCards());
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [group, setGroup] = useState<QuickCardGroupKey>(initialGroup);
  const [cardIndex, setCardIndex] = useState(0);
  const [phase, setPhase] = useState<ModalPhase>("before");
  const [emotionBefore, setEmotionBefore] = useState<number | null>(null);
  const [emotionAfter, setEmotionAfter] = useState<number | null>(null);
  const [saveMessage, setSaveMessage] = useState("");
  const [audioFailed, setAudioFailed] = useState(false);

  // Text companion breathing & step timer state
  const [timerRunning, setTimerRunning] = useState(true);
  const [activeStepIndex, setActiveStepIndex] = useState(0);
  const [stepSecondsLeft, setStepSecondsLeft] = useState(15);
  const [breathTick, setBreathTick] = useState(0);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const finishingRef = useRef(false);
  const openRef = useRef(open);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);

  const user = getUser();

  useEffect(() => {
    openRef.current = open;
    return () => {
      openRef.current = false;
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    previousFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    closeBtnRef.current?.focus();
    return () => {
      document.body.style.overflow = previousOverflow;
      previousFocusRef.current?.focus();
    };
  }, [open]);

  useEffect(() => {
    if (open && phase === "before") finishingRef.current = false;
  }, [open, phase]);

  useEffect(() => {
    if (!open) return;
    finishingRef.current = false;
    setGroup(initialGroup);
    setPhase("before");
    setEmotionBefore(null);
    setEmotionAfter(null);
    setSaveMessage("");
    setAudioFailed(false);
    setActiveStepIndex(0);
    setStepSecondsLeft(15);
    setTimerRunning(true);
    setBreathTick(0);
  }, [open, initialGroup, initialCardId]);

  useEffect(() => {
    if (!open) return;
    let active = true;
    const cached = getCachedQuickCards();
    if (cached) setBundle(cached);
    setLoading(!cached);
    setLoadError("");
    getQuickCardsMerged()
      .then((fresh) => {
        if (!active) return;
        setBundle(fresh);
        setLoading(false);
      })
      .catch(() => {
        if (!active) return;
        setLoading(false);
        if (!cached) {
          setLoadError("暂时没能读取到急救卡内容，请检查网络后重试。");
        }
      });
    return () => {
      active = false;
    };
  }, [open]);

  const cards: MergedQuickCard[] = useMemo(() => {
    if (!bundle) return [];
    return bundle.groups[group] || [];
  }, [bundle, group]);

  useEffect(() => {
    if (!open || !cards.length) return;
    if (initialCardId) {
      const idx = cards.findIndex((c) => c.id === initialCardId);
      if (idx >= 0) {
        setCardIndex(idx);
        return;
      }
    }
    if (cardIndex >= cards.length) {
      setCardIndex(0);
    }
  }, [open, cards, initialCardId, cardIndex]);

  const currentCard: MergedQuickCard | null = cards[cardIndex] || cards[0] || null;
  const hasWebAudio = Boolean(currentCard && isPlayableWebAudio(currentCard.audio_file_id) && !audioFailed);

  // Stop audio on phase leave / modal close
  useEffect(() => {
    if (!open || phase !== "playing") {
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current.currentTime = 0;
      }
    }
  }, [open, phase]);

  // Breathing & step countdown loop while playing
  useEffect(() => {
    if (!open || phase !== "playing" || !timerRunning || !currentCard) return;
    const interval = window.setInterval(() => {
      setBreathTick((t) => (t + 1) % 14);
      setStepSecondsLeft((prev) => Math.max(0, prev - 1));
    }, 1000);
    return () => window.clearInterval(interval);
  }, [open, phase, timerRunning, currentCard]);

  useEffect(() => {
    if (!open || phase !== "playing" || !timerRunning || !currentCard || stepSecondsLeft !== 0) return;
    const stepCount = Math.max(1, currentCard.steps.length);
    setActiveStepIndex((idx) => (idx + 1 < stepCount ? idx + 1 : idx));
    setStepSecondsLeft(15);
  }, [open, phase, timerRunning, stepSecondsLeft, currentCard]);

  // Close on Escape
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const breathStage: BreathStage =
    breathTick < 4 ? "inhale" : breathTick < 8 ? "hold" : "exhale";
  const breathLabel =
    breathStage === "inhale"
      ? `吸气 ${4 - breathTick}s`
      : breathStage === "hold"
        ? `轻停 ${8 - breathTick}s`
        : `慢呼 ${14 - breathTick}s`;

  const switchGroup = (nextGroup: QuickCardGroupKey) => {
    setGroup(nextGroup);
    setCardIndex(0);
    setActiveStepIndex(0);
    setStepSecondsLeft(15);
    setAudioFailed(false);
    if (phase === "done") {
      setPhase("before");
      setEmotionBefore(null);
      setEmotionAfter(null);
      setSaveMessage("");
    }
  };

  const startPractice = (score: number | null) => {
    setEmotionBefore(score);
    setActiveStepIndex(0);
    setStepSecondsLeft(15);
    setTimerRunning(true);
    setBreathTick(0);
    setPhase("playing");
    if (user && currentCard) {
      const eventId = `quick_card_started:${currentCard.id}:${Date.now()}`;
      trackProductEvent("quick_card_started", { quick_group: group }, eventId).catch(() => {});
    }
  };

  const finishPractice = (score: number | null) => {
    if (finishingRef.current || !currentCard) return;
    finishingRef.current = true;
    setEmotionAfter(score);
    setPhase("done");

    const checkinPayload = {
      card_id: currentCard.id,
      completed: true,
      emotion_before: emotionBefore ?? undefined,
      emotion_after: score ?? undefined,
      client_submission_id: createIdempotencyKey("quick"),
    };

    if (!user) {
      savePendingGuestQuickCheckin(checkinPayload);
      setSaveMessage("本次练习记录已暂存在本机，登录后可自动同步到你的成长记录。");
      return;
    }

    const eventId = `quick_card_completed:${currentCard.id}:${Date.now()}`;
    trackProductEvent("quick_card_completed", { quick_group: group }, eventId).catch(() => {});

    createCheckin(checkinPayload)
      .then(() => {
        if (openRef.current) setSaveMessage("已保存到你的练习记录。");
      })
      .catch(() => {
        savePendingGuestQuickCheckin(checkinPayload);
        if (openRef.current) setSaveMessage("网络稍有波动，本次记录已先保存在本机，下次打开会自动补传。");
      });
  };

  const handleNextCard = () => {
    if (cards.length < 2) return;
    setCardIndex((idx) => (idx + 1) % cards.length);
    setActiveStepIndex(0);
    setStepSecondsLeft(15);
    setAudioFailed(false);
  };

  const retryLoad = () => {
    setLoading(true);
    setLoadError("");
    getQuickCardsMerged()
      .then((fresh) => {
        setBundle(fresh);
        setLoading(false);
      })
      .catch(() => {
        setLoading(false);
        setLoadError("暂时没能读取到急救卡内容，请检查网络后重试。");
      });
  };

  return (
    <motion.div
      className="cp-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="quick-card-modal-title"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.2, ease: "easeOut" }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <motion.div
        className="cp-modal cp-qm-modal"
        initial={{ opacity: 0, scale: 0.965, y: 10 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
      >
        <div className="cp-row-between">
          <div>
            <span className="cp-kicker cp-kicker-warm">3 秒急救卡（免登录）</span>
            <h2 id="quick-card-modal-title" className="cp-card-title cp-qm-title">
              先稳住这一刻，不用做到完美
            </h2>
          </div>
          <button
            type="button"
            className="cp-btn cp-btn-ghost cp-btn-sm"
            onClick={onClose}
            aria-label="关闭急救卡"
            ref={closeBtnRef}
          >
            关闭
          </button>
        </div>

        {/* Group Tabs: 在气头上 (4) / 冲突过后 (2) */}
        <div className="cp-tabs" role="tablist" aria-label="急救卡场景分组">
          <button
            type="button"
            role="tab"
            aria-selected={group === "heat"}
            className={`cp-tab${group === "heat" ? " is-active" : ""}`}
            onClick={() => switchGroup("heat")}
          >
            在气头上（{bundle?.groups.heat.length ?? 4} 张）
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={group === "after"}
            className={`cp-tab${group === "after" ? " is-active" : ""}`}
            onClick={() => switchGroup("after")}
          >
            冲突过后（{bundle?.groups.after.length ?? 2} 张）
          </button>
        </div>

        {loading && !currentCard ? (
          <div className="cp-card-soft">正在读取急救卡步骤…</div>
        ) : loadError && !currentCard ? (
          <div className="cp-banner cp-banner-warn">
            <p className="cp-qm-error">{loadError}</p>
            <div className="cp-row">
              <button type="button" className="cp-btn cp-btn-secondary cp-btn-sm" onClick={retryLoad}>
                重新读取
              </button>
              <AppLink
                to="/emergency"
                className="cp-btn cp-btn-danger cp-btn-sm"
                onClick={onClose}
              >
                前往紧急支持
              </AppLink>
            </div>
          </div>
        ) : currentCard ? (
          <div className="cp-stack">
            {/* Card Selector Pills inside Group */}
            {cards.length > 1 && (
              <div className="cp-pills" aria-label="切换本组急救卡">
                {cards.map((card, idx) => (
                  <button
                    key={card.id}
                    type="button"
                    className={`cp-pill${idx === cardIndex ? " is-active" : ""}`}
                    aria-pressed={idx === cardIndex}
                    onClick={() => {
                      setCardIndex(idx);
                      setActiveStepIndex(0);
                      setStepSecondsLeft(15);
                      setAudioFailed(false);
                    }}
                  >
                    {card.title}
                  </button>
                ))}
              </div>
            )}

            {/* PHASE 1: BEFORE SCORE */}
            {phase === "before" && (
              <div className="cp-stack">
                <div className="cp-card-tint">
                  <div className="cp-row-between">
                    <strong>{currentCard.title}</strong>
                    <span className="cp-qm-duration">约 {currentCard.duration_minutes} 分钟</span>
                  </div>
                  <p className="cp-help cp-qm-guidance">
                    点一下你现在的情绪强度，立即开始引导；不想打分也可以直接开始。
                  </p>
                </div>

                <div className="cp-field">
                  <span className="cp-label">练习前的情绪温度（0–10，可选）</span>
                  <div className="cp-score-grid">
                    {SCORES.map((score) => (
                      <button
                        key={score}
                        type="button"
                        className="cp-score-btn"
                        onClick={() => startPractice(score)}
                      >
                        <span>{score}</span>
                        {score === 0 && <small>平静</small>}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="cp-row-between">
                  <button
                    type="button"
                    className="cp-btn cp-btn-primary"
                    onClick={() => startPractice(null)}
                  >
                    先不打分，直接开始
                  </button>
                  <button
                    type="button"
                    className="cp-btn cp-btn-danger cp-btn-sm"
                    onClick={() => {
                      onClose();
                      navigate("/emergency");
                    }}
                  >
                    需要紧急支持
                  </button>
                </div>
              </div>
            )}

            {/* PHASE 2: PLAYING */}
            {phase === "playing" && (
              <div className="cp-stack">
                <div className="cp-card-tint">
                  <div className="cp-row-between">
                    <div>
                      <strong>{currentCard.title}</strong>
                      <p className="cp-help cp-qm-practice-meta">
                        练习前记录：{formatScoreDisplay(emotionBefore)}
                      </p>
                    </div>
                    {cards.length > 1 && (
                      <button
                        type="button"
                        className="cp-btn cp-btn-outline cp-btn-sm"
                        onClick={handleNextCard}
                      >
                        换一张卡
                      </button>
                    )}
                  </div>

                  {/* Audio player or gentle breathing text companion fallback */}
                  {hasWebAudio ? (
                    <div className="cp-stack-sm cp-qm-audio">
                      <audio
                        ref={audioRef}
                        controls
                        autoPlay
                        src={currentCard.audio_file_id}
                        onError={() => setAudioFailed(true)}
                        className="cp-qm-audio-player"
                      />
                      {currentCard.ai_notice && (
                        <p className="cp-help">{currentCard.ai_notice}</p>
                      )}
                    </div>
                  ) : (
                    <div className="cp-stack-sm cp-qm-breathing">
                      <BreathingCeladonOrb
                        stage={breathStage}
                        label={breathLabel}
                        running={timerRunning}
                      />
                      <p className="cp-help">
                        温和文字陪伴，第 {activeStepIndex + 1} / {Math.max(1, currentCard.steps.length)} 步（本步还剩 {stepSecondsLeft} 秒）
                      </p>
                      <div className="cp-row cp-qm-controls">
                        <button
                          type="button"
                          className="cp-btn cp-btn-outline cp-btn-sm"
                          onClick={() => setTimerRunning((r) => !r)}
                        >
                          {timerRunning ? "暂停节拍" : "继续节拍"}
                        </button>
                        {currentCard.steps.length > 1 && (
                          <button
                            type="button"
                            className="cp-btn cp-btn-outline cp-btn-sm"
                            onClick={() => {
                              setActiveStepIndex((idx) => (idx + 1) % currentCard.steps.length);
                              setStepSecondsLeft(15);
                            }}
                          >
                            看下一步
                          </button>
                        )}
                      </div>
                    </div>
                  )}
                </div>

                {/* Dynamic Steps from GET /api/cards */}
                <ol className="cp-step-list">
                  {currentCard.steps.map((stepText, idx) => (
                    <li
                      key={`${currentCard.id}-step-${idx}`}
                      className={`cp-step-item${idx === activeStepIndex ? " is-current" : ""}`}
                    >
                      <button
                        type="button"
                        className="cp-step-btn"
                        aria-current={idx === activeStepIndex ? "step" : undefined}
                        onClick={() => {
                          setActiveStepIndex(idx);
                          setStepSecondsLeft(15);
                        }}
                      >
                        <span className="cp-step-num" aria-hidden="true">{String(idx + 1).padStart(2, "0")}</span>
                        <span>{stepText}</span>
                      </button>
                    </li>
                  ))}
                </ol>

                {currentCard.example_phrase && (
                  <div className="cp-card-soft">
                    <span className="cp-label">可以直接这样说</span>
                    <p className="cp-qm-phrase">
                      “{currentCard.example_phrase}”
                    </p>
                  </div>
                )}

                {currentCard.stop_rules.length > 0 && (
                  <div className="cp-banner cp-banner-warn">
                    <strong>停练提示（什么时候先停下来）</strong>
                    <ul className="cp-qm-stop-rules">
                      {currentCard.stop_rules.map((rule, idx) => (
                        <li key={`${currentCard.id}-stop-${idx}`}>{rule}</li>
                      ))}
                    </ul>
                  </div>
                )}

                <div className="cp-row-between">
                  <button
                    type="button"
                    className="cp-btn cp-btn-primary"
                    onClick={() => setPhase("after")}
                  >
                    做完了，感受一下现在
                  </button>
                  <button
                    type="button"
                    className="cp-btn cp-btn-danger cp-btn-sm"
                    onClick={() => {
                      onClose();
                      navigate("/emergency");
                    }}
                  >
                    感觉快失控，去紧急求助
                  </button>
                </div>
              </div>
            )}

            {/* PHASE 3: AFTER SCORE */}
            {phase === "after" && (
              <div className="cp-stack">
                <div className="cp-card-tint">
                  <strong>做完刚才这一小步，现在的情绪强度大概在几分？</strong>
                  <p className="cp-help cp-qm-reflection-note">
                    没有变低也很正常，我们只是如实观察一次变化。
                  </p>
                </div>
                <div className="cp-score-grid">
                  {SCORES.map((score) => (
                    <button
                      key={score}
                      type="button"
                      className="cp-score-btn"
                      onClick={() => finishPractice(score)}
                    >
                      <span>{score}</span>
                      {score === 0 && <small>平静</small>}
                    </button>
                  ))}
                </div>
                <div className="cp-row-between">
                  <button
                    type="button"
                    className="cp-btn cp-btn-outline"
                    onClick={() => finishPractice(null)}
                  >
                    不打分，直接结束
                  </button>
                  <button
                    type="button"
                    className="cp-btn cp-btn-ghost cp-btn-sm"
                    onClick={() => setPhase("playing")}
                  >
                    返回步骤
                  </button>
                </div>
              </div>
            )}

            {/* PHASE 4: DONE */}
            {phase === "done" && (
              <div className="cp-stack">
                <div className="cp-card-tint">
                  <span className="cp-kicker">完成了一次停顿</span>
                  <h3 className="cp-card-title">{currentCard.title}</h3>
                  <div className="cp-grid-2 cp-qm-results">
                    <div className="cp-stat">
                      <span className="cp-stat-label">练习前</span>
                      <span className="cp-stat-value cp-qm-score-value">
                        {formatScoreDisplay(emotionBefore)}
                      </span>
                    </div>
                    <div className="cp-stat">
                      <span className="cp-stat-label">练习后</span>
                      <span className="cp-stat-value cp-qm-score-value">
                        {formatScoreDisplay(emotionAfter)}
                      </span>
                    </div>
                  </div>
                  {saveMessage && (
                    <p className="cp-help cp-qm-save-message">
                      {saveMessage}
                    </p>
                  )}
                </div>

                {emotionAfter !== null && emotionAfter >= 8 && (
                  <div className="cp-qm-safety" role="status">
                    <p>做完这一步紧绷感仍然偏高，可以先喝口冷水再慢呼气 60 秒；如果觉得快扛不住，随时打开紧急求助（12356 / 120 / 110 / 12338）。</p>
                    <AppLink to="/emergency" className="cp-btn cp-btn-ghost is-risk cp-btn-sm" onClick={onClose}>
                      打开紧急求助
                    </AppLink>
                  </div>
                )}

                <div className="cp-row-between">
                  <div className="cp-row">
                    <button
                      type="button"
                      className="cp-btn cp-btn-primary"
                      onClick={onClose}
                    >
                      回到页面
                    </button>
                    <button
                      type="button"
                      className="cp-btn cp-btn-secondary"
                      onClick={() => {
                        setPhase("before");
                        setEmotionBefore(null);
                        setEmotionAfter(null);
                        setSaveMessage("");
                      }}
                    >
                      再练一张
                    </button>
                  </div>
                  {!user && (
                    <AppLink
                      to={`/login?next=${encodeURIComponent(window.location.pathname + window.location.search)}`}
                      className="cp-btn cp-btn-outline cp-btn-sm"
                      onClick={onClose}
                    >
                      去登录同步记录
                    </AppLink>
                  )}
                </div>
              </div>
            )}
          </div>
        ) : null}
      </motion.div>
    </motion.div>
  );
}
