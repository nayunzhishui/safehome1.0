// Author: Antigravity | Date: 2026-12-10 | Tool created by Antigravity
// 零重依赖物理拖拽抽牌堆（SpringCardDeck）：
// 供练习卡库「手气抽一张」快速直觉选卡，支持左右微倾弹簧拖拽、场景快筛、键盘左右切换与
// prefers-reduced-motion 无障碍降级，帮助家长免于在 84 张目录里反复翻找。
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { AnimatePresence, motion, useMotionValue, useTransform, type PanInfo } from "motion/react";
import type { TrainingCardItem } from "../services/domains/parentCompanionApi";
import { playPaperSlide } from "../utils/gentleAudioCue";

type DeckSceneKey = "all" | "heat" | "homework" | "perfection" | "bedtime";

const DECK_SCENES: ReadonlyArray<{ key: DeckSceneKey; label: string }> = [
  { key: "all", label: "全部推荐" },
  { key: "heat", label: "急火降温" },
  { key: "homework", label: "作业磨蹭" },
  { key: "perfection", label: "松动完美" },
  { key: "bedtime", label: "睡前缓冲" },
];

function cardSearchText(card: TrainingCardItem): string {
  return [
    card.id,
    card.title,
    card.user_facing_title,
    card.suitable_scene,
    card.today_goal,
    card.purpose,
    card.type,
    ...(card.tags || []),
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
}

function matchesDeckScene(card: TrainingCardItem, scene: DeckSceneKey): boolean {
  if (scene === "all") return true;
  const hay = cardSearchText(card);
  if (scene === "heat") {
    return /pause|body|grounding|emotion_regulation|急救|降温|停顿|暂停|呼吸|火气|生气|愤怒|身体/.test(hay);
  }
  if (scene === "homework") {
    return /作业|磨蹭|拖延|学习|写字|专注|效率|拖拉/.test(hay);
  }
  if (scene === "perfection") {
    return card.id.startsWith("pp_") || /完美|自责|苛责|评判|挑剔|比较|价值|失误/.test(hay);
  }
  if (scene === "bedtime") {
    return /睡|晚|收尾|修复|和好|关系|冲突过后|抱抱/.test(hay);
  }
  return true;
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

export interface SpringCardDeckProps {
  cards: TrainingCardItem[];
  selectedCardId?: string;
  practicedCounts: Record<string, number>;
  soundEnabled: boolean;
  onPickCard: (cardId: string) => void;
  onClose: () => void;
}

interface DraggableTopCardProps {
  card: TrainingCardItem;
  index: number;
  total: number;
  practicedCount: number;
  reducedMotion: boolean;
  exitDirection: number;
  onSwipeStep: (direction: 1 | -1) => void;
  onPick: (cardId: string) => void;
}

function DraggableTopCard({
  card,
  index,
  total,
  practicedCount,
  reducedMotion,
  exitDirection,
  onSwipeStep,
  onPick,
}: DraggableTopCardProps) {
  const dragX = useMotionValue(0);
  const rotate = useTransform(dragX, [-200, 0, 200], [-7.5, 0, 7.5]);
  const nextCueOpacity = useTransform(dragX, [-120, -28, 0], [0.95, 0.25, 0]);
  const prevCueOpacity = useTransform(dragX, [0, 28, 120], [0, 0.25, 0.95]);

  const handleDragEnd = (_: MouseEvent | TouchEvent | PointerEvent, info: PanInfo) => {
    if (reducedMotion) return;
    if (info.offset.x < -82 || info.velocity.x < -420) {
      onSwipeStep(1);
    } else if (info.offset.x > 82 || info.velocity.x > 420) {
      onSwipeStep(-1);
    }
  };

  const title = card.user_facing_title || card.title;
  const summary = card.today_goal || card.purpose || "先挑一个小动作试试，不用一次做到满分。";

  return (
    <motion.div
      className="cp-deck-card is-top"
      style={reducedMotion ? undefined : { x: dragX, rotate }}
      drag={reducedMotion ? false : "x"}
      dragConstraints={{ left: 0, right: 0 }}
      dragElastic={0.68}
      onDragEnd={handleDragEnd}
      initial={
        reducedMotion
          ? { opacity: 0 }
          : { opacity: 0, scale: 0.96, y: 12 }
      }
      animate={{ opacity: 1, scale: 1, y: 0 }}
      exit={
        reducedMotion
          ? { opacity: 0, transition: { duration: 0.1 } }
          : {
              x: exitDirection >= 0 ? -240 : 240,
              rotate: exitDirection >= 0 ? -10 : 10,
              opacity: 0,
              transition: { duration: 0.2, ease: [0.22, 1, 0.36, 1] },
            }
      }
      transition={
        reducedMotion
          ? { duration: 0.14 }
          : { type: "spring", stiffness: 320, damping: 28, mass: 0.85 }
      }
    >
      {!reducedMotion ? (
        <>
          <motion.span
            className="cp-deck-drag-cue is-next"
            style={{ opacity: nextCueOpacity }}
            aria-hidden="true"
          >
            换下一张
          </motion.span>
          <motion.span
            className="cp-deck-drag-cue is-prev"
            style={{ opacity: prevCueOpacity }}
            aria-hidden="true"
          >
            回上一张
          </motion.span>
        </>
      ) : null}

      <div className="cp-deck-card-head">
        <div className="cp-deck-card-tags">
          {card.suitable_scene ? (
            <span className="cp-trn-scene-pill">{card.suitable_scene}</span>
          ) : null}
          {card.duration_minutes ? (
            <span className="cp-help cp-tabular">约 {card.duration_minutes} 分钟</span>
          ) : null}
          {practicedCount > 0 ? (
            <span className="cp-trn-meta-practiced cp-tabular">已练 {practicedCount} 次</span>
          ) : null}
        </div>
        <span className="cp-deck-counter cp-tabular">
          {index + 1} / {total}
        </span>
      </div>

      <h3 className="cp-deck-card-title">{title}</h3>
      <p className="cp-deck-card-summary">{summary}</p>

      {card.anchor_15s ? (
        <div className="cp-deck-card-anchor">
          <span className="cp-deck-card-anchor-label">起手 15 秒</span>
          <p className="cp-deck-card-anchor-text">{card.anchor_15s}</p>
        </div>
      ) : null}

      <div className="cp-deck-card-actions">
        <button
          type="button"
          className="cp-btn cp-btn-primary cp-btn-sm"
          onClick={() => onPick(card.id)}
        >
          就练这张{card.duration_minutes ? `（约 ${card.duration_minutes} 分钟）` : ""}
        </button>
        <button
          type="button"
          className="cp-btn cp-btn-outline cp-btn-sm"
          onClick={() => onSwipeStep(1)}
        >
          换一张看看
        </button>
      </div>
    </motion.div>
  );
}

export function SpringCardDeck({
  cards,
  selectedCardId,
  practicedCounts,
  soundEnabled,
  onPickCard,
  onClose,
}: SpringCardDeckProps) {
  const [scene, setScene] = useState<DeckSceneKey>("all");
  const [cursor, setCursor] = useState(0);
  const [exitDirection, setExitDirection] = useState<1 | -1>(1);
  const reducedMotion = prefersReducedMotion();

  const pool = useMemo(() => {
    if (!cards.length) return [];
    const matched = cards.filter((c) => matchesDeckScene(c, scene));
    const list = matched.length >= 2 ? matched : cards;
    // Place cards not currently open slightly earlier if all-mode starts on same card
    if (scene === "all" && selectedCardId && list.length > 1 && list[0].id === selectedCardId) {
      return [...list.slice(1), list[0]];
    }
    return list;
  }, [cards, scene, selectedCardId]);

  useEffect(() => {
    setCursor(0);
  }, [scene, cards.length]);

  const safeIndex = pool.length > 0 ? ((cursor % pool.length) + pool.length) % pool.length : 0;
  const activeCard = pool[safeIndex] || null;
  const secondCard = pool.length > 1 ? pool[(safeIndex + 1) % pool.length] : null;
  const thirdCard = pool.length > 2 ? pool[(safeIndex + 2) % pool.length] : null;

  const stepDeck = useCallback(
    (direction: 1 | -1) => {
      if (pool.length <= 1) return;
      setExitDirection(direction);
      setCursor((prev) => (prev + direction + pool.length) % pool.length);
      playPaperSlide(soundEnabled);
    },
    [pool.length, soundEnabled],
  );

  const handleRandomDraw = useCallback(() => {
    if (pool.length <= 1) return;
    let next = Math.floor(Math.random() * pool.length);
    if (next === safeIndex) {
      next = (safeIndex + 1) % pool.length;
    }
    setExitDirection(1);
    setCursor(next);
    playPaperSlide(soundEnabled);
  }, [pool.length, safeIndex, soundEnabled]);

  const handleKeyDown = (event: React.KeyboardEvent<HTMLElement>) => {
    if (event.key === "ArrowRight") {
      event.preventDefault();
      stepDeck(1);
    } else if (event.key === "ArrowLeft") {
      event.preventDefault();
      stepDeck(-1);
    }
  };

  if (!activeCard) return null;

  return (
    <section
      className="cp-deck-panel"
      aria-label="手气抽一张练习卡"
      tabIndex={0}
      onKeyDown={handleKeyDown}
    >
      <div className="cp-deck-head">
        <div className="cp-stack-xs">
          <span className="cp-kicker">手气抽一张</span>
          <p className="cp-deck-subtitle">
            {reducedMotion
              ? "按眼下场景挑一张起手卡，点「换一张」依次浏览。"
              : "左右轻滑卡片或点按切换，挑一张此刻看着最顺眼的直接开练。"}
          </p>
        </div>
        <button type="button" className="cp-btn cp-btn-ghost cp-btn-sm" onClick={onClose}>
          收起抽牌堆
        </button>
      </div>

      <div className="cp-deck-scenes" role="group" aria-label="按此刻场景抽牌">
        {DECK_SCENES.map((item) => (
          <button
            key={item.key}
            type="button"
            className={`cp-chip${scene === item.key ? " is-selected" : ""}`}
            aria-pressed={scene === item.key}
            onClick={() => setScene(item.key)}
          >
            {item.label}
          </button>
        ))}
      </div>

      <div className="cp-deck-stage">
        {thirdCard ? (
          <div className="cp-deck-card is-back-2" aria-hidden="true">
            <span className="cp-deck-ghost-title">{thirdCard.user_facing_title || thirdCard.title}</span>
          </div>
        ) : null}
        {secondCard ? (
          <div className="cp-deck-card is-back-1" aria-hidden="true">
            <span className="cp-deck-ghost-title">{secondCard.user_facing_title || secondCard.title}</span>
          </div>
        ) : null}

        <AnimatePresence mode="popLayout" initial={false}>
          <DraggableTopCard
            key={activeCard.id}
            card={activeCard}
            index={safeIndex}
            total={pool.length}
            practicedCount={practicedCounts[activeCard.id] || 0}
            reducedMotion={reducedMotion}
            exitDirection={exitDirection}
            onSwipeStep={stepDeck}
            onPick={onPickCard}
          />
        </AnimatePresence>
      </div>

      <div className="cp-deck-footer">
        <div className="cp-deck-nav-group">
          <button
            type="button"
            className="cp-btn cp-btn-outline cp-btn-sm"
            onClick={() => stepDeck(-1)}
          >
            上一张
          </button>
          <button
            type="button"
            className="cp-btn cp-btn-outline cp-btn-sm"
            onClick={() => stepDeck(1)}
          >
            换一张
          </button>
          <button
            type="button"
            className="cp-btn cp-btn-ghost cp-btn-sm"
            onClick={handleRandomDraw}
          >
            随机抽一张
          </button>
        </div>
        <span className="cp-help">支持键盘左右方向键切卡</span>
      </div>
    </section>
  );
}
