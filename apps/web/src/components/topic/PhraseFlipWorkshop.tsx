// Author: Antigravity | Date: 2026-11-25 | Tool created by Antigravity
import React, { useMemo, useState } from "react";
import type { PhraseSwapItem } from "../../services/domains/contentLibraryApi";
import { useGentleSpeech } from "./voiceSpeech";

const OUTER_QUOTES_RE = /^[“"「『]+|[”"」』]+$/g;

function stripOuterQuotes(raw?: string | null): string {
  return String(raw || "").trim().replace(OUTER_QUOTES_RE, "").trim();
}

function formatQuotedPhrase(raw?: string | null): string {
  const clean = stripOuterQuotes(raw);
  return clean ? `“${clean}”` : "";
}

const FALLBACK_SWAPS: PhraseSwapItem[] = [
  {
    id: "fallback-1",
    scene: "作业拖延",
    raw_phrase: "磨磨蹭蹭干什么呢？天天都要我催！",
    child_reaction: "我又做不好了，干脆更不想动笔。",
    better_phrase: "我看你现在有点累，我们先一起把前两题写完，再休息五分钟好吗？",
  },
  {
    id: "fallback-2",
    scene: "手机冲突",
    raw_phrase: "整天就知道玩手机，把眼睛玩瞎算了！",
    child_reaction: "大人根本不懂我的放松方式，我要藏起来玩。",
    better_phrase: "我知道这局正到紧要处，我们约定再过五分钟收起来，到点我提醒你。",
  },
];

export interface PhraseFlipWorkshopProps {
  allSwaps: PhraseSwapItem[];
  tonightPhrases: string[];
  onSaveTonightPhrase: (phrase: string) => void;
  onRemoveTonightPhrase?: (phrase: string) => void;
}

export function PhraseFlipWorkshop({
  allSwaps,
  tonightPhrases,
  onSaveTonightPhrase,
  onRemoveTonightPhrase,
}: PhraseFlipWorkshopProps) {
  const effectiveSwaps = allSwaps.length > 0 ? allSwaps : FALLBACK_SWAPS;
  const [swapScene, setSwapScene] = useState<string>("全部");
  const [swapIndex, setSwapIndex] = useState<number>(0);
  const [swapFlipped, setSwapFlipped] = useState<boolean>(false);

  const speech = useGentleSpeech();

  const swapScenes = useMemo(() => {
    const list = ["全部"];
    effectiveSwaps.forEach((s) => {
      if (s.scene && !list.includes(s.scene)) list.push(s.scene);
    });
    return list;
  }, [effectiveSwaps]);

  const filteredSwaps = useMemo(() => {
    if (swapScene === "全部") return effectiveSwaps;
    return effectiveSwaps.filter((s) => s.scene === swapScene);
  }, [effectiveSwaps, swapScene]);

  const safeIndex = filteredSwaps.length ? swapIndex % filteredSwaps.length : 0;
  const currentSwap = filteredSwaps[safeIndex] || null;
  const currentRawClean = stripOuterQuotes(currentSwap?.raw_phrase);
  const currentBetterClean = stripOuterQuotes(currentSwap?.better_phrase);
  const isSavedTonight = Boolean(
    currentBetterClean && tonightPhrases.some((p) => stripOuterQuotes(p) === currentBetterClean),
  );

  function goPrev() {
    speech.stop();
    setSwapIndex((prev) =>
      filteredSwaps.length ? (prev - 1 + filteredSwaps.length) % filteredSwaps.length : 0,
    );
    setSwapFlipped(false);
  }

  function goNext() {
    speech.stop();
    setSwapIndex((prev) => (filteredSwaps.length ? (prev + 1) % filteredSwaps.length : 0));
    setSwapFlipped(false);
  }

  function handleSpeakFace(face: "front" | "back", event: React.MouseEvent) {
    event.stopPropagation();
    if (!currentSwap) return;
    const clipId = `phrase-${currentSwap.id}-${face}`;
    if (speech.isPlaying && speech.activeClipId === clipId) {
      speech.togglePause();
      return;
    }
    const text =
      face === "front"
        ? `急躁时容易脱口而出：${currentRawClean}`
        : `先停三秒、放平音量，试着换成：${currentBetterClean}`;
    speech.speak(text, {
      clipId,
      volume: face === "front" ? 0.78 : 0.88,
      rate: face === "front" ? 0.94 : 0.86,
      pitch: 1.0,
    });
  }

  return (
    <section className="cp-card cp-stack" aria-label="气话换法翻卡">
      <div className="cp-row-between">
        <div>
          <h3 className="cp-card-title">
            {allSwaps.length > 0 ? `气话换法翻卡（共 ${allSwaps.length} 组）` : "气话换法翻卡"}
          </h3>
          <p className="cp-help">
            点击卡片翻看背面：正面看脱口而出的急话，背面换个温和说法并可轻声朗读。
          </p>
        </div>
        {filteredSwaps.length > 0 && (
          <span className="cp-help" style={{ fontWeight: 600, color: "var(--cp-primary)" }}>
            {safeIndex + 1} / {filteredSwaps.length}
          </span>
        )}
      </div>

      {/* Scene Filter Bar */}
      <div className="cp-pills" role="group" aria-label="按场景筛选气话换法">
        {swapScenes.map((scene) => (
          <button
            key={scene}
            type="button"
            className={`cp-pill${swapScene === scene ? " is-active" : ""}`}
            aria-pressed={swapScene === scene}
            onClick={() => {
              speech.stop();
              setSwapScene(scene);
              setSwapIndex(0);
              setSwapFlipped(false);
            }}
          >
            {scene}
          </button>
        ))}
      </div>

      {/* Flip Card */}
      {currentSwap ? (
        <div className="cp-stack-sm">
          <div className="cp-flip-scene">
            <div
              className={`cp-flip-inner${swapFlipped ? " is-flipped" : ""}`}
              role="button"
              tabIndex={0}
              aria-pressed={swapFlipped}
              aria-label={swapFlipped ? "当前为稳住重说版，点击翻回正面" : "当前为急躁脱口版，点击翻看稳住重说版"}
              style={{ cursor: "pointer" }}
              onClick={() => {
                speech.stop();
                setSwapFlipped((prev) => !prev);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  speech.stop();
                  setSwapFlipped((prev) => !prev);
                }
              }}
            >
              {/* FRONT FACE: Raw impatient phrase */}
              <div className="cp-flip-face cp-flip-face--front" aria-hidden={swapFlipped}>
                <div className="cp-row-between">
                  <span className="cp-help" style={{ fontWeight: 600, color: "var(--cp-ink-soft)" }}>
                    正面 · 急躁脱口版 · {currentSwap.scene}
                  </span>
                  <span className="cp-help" style={{ color: "var(--cp-primary)" }}>
                    点击卡片翻看换法 ↻
                  </span>
                </div>

                <p className="cp-quote-serif" style={{ border: 0, padding: "8px 0" }}>
                  {formatQuotedPhrase(currentSwap.raw_phrase)}
                </p>

                {currentSwap.child_reaction && (
                  <p className="cp-help" style={{ color: "var(--cp-muted)" }}>
                    孩子听到的往往是：{currentSwap.child_reaction}
                  </p>
                )}

                <div className="cp-row-between">
                  <button
                    type="button"
                    className="cp-btn cp-btn-outline cp-btn-sm"
                    onClick={(e) => handleSpeakFace("front", e)}
                  >
                    {speech.isPlaying && speech.activeClipId === `phrase-${currentSwap.id}-front`
                      ? speech.isPaused
                        ? "继续朗读正面"
                        : "暂停朗读"
                      : "听一听正面语气"}
                  </button>
                  <button
                    type="button"
                    className="cp-btn cp-btn-secondary cp-btn-sm"
                    onClick={(e) => {
                      e.stopPropagation();
                      speech.stop();
                      setSwapFlipped(true);
                    }}
                  >
                    翻到稳住重说版
                  </button>
                </div>
              </div>

              {/* BACK FACE: Calm rephrased version */}
              <div className="cp-flip-face cp-flip-face--back" aria-hidden={!swapFlipped}>
                <div className="cp-row-between">
                  <span className="cp-help" style={{ fontWeight: 600, color: "var(--cp-primary)" }}>
                    背面 · 稳住重说版 · {currentSwap.scene}
                  </span>
                  <span className="cp-help" style={{ color: "var(--cp-primary)" }}>
                    点击卡片翻回正面 ↻
                  </span>
                </div>

                <p className="cp-quote-serif" style={{ border: 0, padding: "8px 0" }}>
                  {formatQuotedPhrase(currentSwap.better_phrase)}
                </p>

                <p className="cp-help" style={{ color: "var(--cp-ink-soft)" }}>
                  先停三秒、把音量放平，只说出这一句就够了。
                </p>

                <div className="cp-row-between">
                  <button
                    type="button"
                    className="cp-btn cp-btn-outline cp-btn-sm"
                    onClick={(e) => handleSpeakFace("back", e)}
                  >
                    {speech.isPlaying && speech.activeClipId === `phrase-${currentSwap.id}-back`
                      ? speech.isPaused
                        ? "继续朗读稳住版"
                        : "暂停朗读"
                      : "轻声朗读这一句"}
                  </button>
                  <button
                    type="button"
                    className="cp-btn cp-btn-secondary cp-btn-sm"
                    onClick={(e) => {
                      e.stopPropagation();
                      if (currentBetterClean) onSaveTonightPhrase(currentBetterClean);
                    }}
                  >
                    {isSavedTonight ? "已收藏今晚试一句" : "收藏今晚试一句"}
                  </button>
                </div>
              </div>
            </div>
          </div>

          {/* Caption fallback progress bar when playing */}
          {speech.isPlaying && (
            <div className="cp-card-soft cp-stack-sm" style={{ padding: "10px 14px" }} aria-live="polite">
              <div className="cp-row-between">
                <span className="cp-help" style={{ color: "var(--cp-primary)" }}>
                  {speech.mode === "speech" ? "正在温和朗读" : "静音字幕陪伴"}
                </span>
                <button type="button" className="cp-btn cp-btn-ghost cp-btn-sm" onClick={speech.stop}>
                  停止
                </button>
              </div>
              <div className="cp-caption-bar" aria-hidden="true">
                <div
                  className="cp-caption-bar-fill"
                  style={{ width: `${Math.round(speech.captionProgress * 100)}%` }}
                />
              </div>
            </div>
          )}

          {/* Prev / Next / Save Bar */}
          <div className="cp-row-between">
            <div className="cp-row" style={{ gap: 8 }}>
              <button type="button" className="cp-btn cp-btn-outline cp-btn-sm" onClick={goPrev}>
                上一组
              </button>
              <button type="button" className="cp-btn cp-btn-outline cp-btn-sm" onClick={goNext}>
                下一组
              </button>
            </div>
            <button
              type="button"
              className="cp-btn cp-btn-secondary cp-btn-sm"
              onClick={() => {
                if (currentBetterClean) onSaveTonightPhrase(currentBetterClean);
              }}
            >
              {isSavedTonight ? "已收藏今晚试一句" : "收藏今晚试一句"}
            </button>
          </div>
        </div>
      ) : (
        <p className="cp-help">正在读取气话换法库…</p>
      )}

      {/* Saved Tonight Phrases */}
      {tonightPhrases.length > 0 && (
        <div className="cp-section-divider cp-stack-sm">
          <span className="cp-label">已收藏 · 今晚想试的一句</span>
          <div className="cp-hairline-list">
            {tonightPhrases.slice(0, 4).map((phrase) => (
              <div key={phrase} className="cp-hairline-row" style={{ cursor: "default" }}>
                <span style={{ fontFamily: "var(--cp-font-serif)", lineHeight: 1.65 }}>
                  {formatQuotedPhrase(phrase)}
                </span>
                {onRemoveTonightPhrase && (
                  <button
                    type="button"
                    className="cp-btn cp-btn-ghost cp-btn-sm"
                    onClick={() => onRemoveTonightPhrase(phrase)}
                  >
                    移出
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
