// Author: Antigravity | Date: 2026-11-25 | Tool created by Antigravity
import React, { useMemo, useRef, useState } from "react";
import { useGentleSpeech } from "./voiceSpeech";

export interface RefereePresetOption {
  label: string;
  quote: string;
}

export const REFEREE_PRESET_OPTIONS: readonly RefereePresetOption[] = [
  { label: "吼完自责", quote: "你又没忍住吼他，你根本不是个合格的妈妈。" },
  { label: "作业盯不好", quote: "作业都盯不好，别家妈妈怎么都能安排得清清楚楚。" },
  { label: "家务没顾全", quote: "晚饭少做一个菜、屋子没收利索，今天又白忙了。" },
  { label: "怕耽误孩子", quote: "今天又让他多玩了半小时，再这样下去迟早掉队。" },
] as const;

export const REFEREE_PRESETS = REFEREE_PRESET_OPTIONS.map((item) => item.quote);

const KIND_REPLY_CHOICES = [
  "刚才确实急了一下，但这只是我今天太累了，不代表我不够用心。",
  "这个声音还在屋角里响着，但此刻它不用替我做决定，我先缓一口气。",
  "我知道你在催我把孩子带好；等会儿平静一点，我去补一句温和的话就好。",
] as const;

export function generateRefereeReply(volume: number): string {
  if (volume <= 2) {
    return "这个声音已经退到背景里了，此刻它不用替我做决定。我今晚确实累了，先缓一口气。";
  }
  if (volume <= 5) {
    return "我知道你怕我没把孩子带好。刚才确实急了一下，不代表我整个人都不合格，等会儿温和补一句就好。";
  }
  return "这会儿脑子里的苛责声很响，先不和它辩论，把它当成提醒我“太绷紧了”的信号，试着把推子往下拉到 3 格附近。";
}

export interface RefereeMixerWorkshopProps {
  quote: string;
  onChangeQuote: (value: string) => void;
  volume: number;
  onChangeVolume: (value: number) => void;
  reply: string;
  onChangeReply: (value: string) => void;
}

const OUTER_QUOTES_RE = /^[“"「『]+|[”"」』]+$/g;

function formatQuotedText(raw?: string | null, fallback = ""): string {
  const clean = String(raw || "").trim().replace(OUTER_QUOTES_RE, "").trim() || fallback;
  return clean ? `“${clean}”` : "";
}

export function RefereeMixerWorkshop({
  quote,
  onChangeQuote,
  volume,
  onChangeVolume,
  reply,
  onChangeReply,
}: RefereeMixerWorkshopProps) {
  const [externalized, setExternalized] = useState(false);
  const [draggingCard, setDraggingCard] = useState(false);
  const [dragDelta, setDragDelta] = useState({ x: 0, y: 0 });
  const [dropHover, setDropHover] = useState(false);

  const dragStartRef = useRef<{ x: number; y: number } | null>(null);
  const radioZoneRef = useRef<HTMLDivElement | null>(null);

  const speech = useGentleSpeech();

  // Visual softening tied continuously to volume (10 -> 0)
  const quoteOpacity = useMemo(() => {
    if (!externalized) return 1;
    return Number((0.36 + (volume / 10) * 0.64).toFixed(2));
  }, [externalized, volume]);

  const waveHeights = useMemo(() => {
    const scale = Math.max(0.2, volume / 10);
    return [10, 18, 22, 15, 11].map((base) => Math.max(4, Math.round(base * scale)));
  }, [volume]);

  function handleCardPointerDown(event: React.PointerEvent<HTMLDivElement>) {
    if (externalized) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    dragStartRef.current = { x: event.clientX, y: event.clientY };
    setDraggingCard(true);
    setDragDelta({ x: 0, y: 0 });
  }

  function handleCardPointerMove(event: React.PointerEvent<HTMLDivElement>) {
    if (!draggingCard || !dragStartRef.current) return;
    const dx = event.clientX - dragStartRef.current.x;
    const dy = event.clientY - dragStartRef.current.y;
    setDragDelta({ x: dx, y: dy });

    const targetRect = radioZoneRef.current?.getBoundingClientRect();
    if (targetRect) {
      const inside =
        event.clientX >= targetRect.left - 24 &&
        event.clientX <= targetRect.right + 24 &&
        event.clientY >= targetRect.top - 24 &&
        event.clientY <= targetRect.bottom + 24;
      setDropHover(inside || dx > 72);
    }
  }

  function handleCardPointerUp() {
    if (!draggingCard) return;
    if (dropHover || dragDelta.x > 72) {
      setExternalized(true);
    }
    setDraggingCard(false);
    setDragDelta({ x: 0, y: 0 });
    setDropHover(false);
    dragStartRef.current = null;
  }

  function handleSpeakGuided() {
    if (speech.isPlaying && speech.activeClipId === "referee-guided") {
      speech.togglePause();
      return;
    }
    const spokenVolume = Math.max(0.14, Math.min(1, volume / 10));
    const spokenRate = volume <= 4 ? 0.86 : 0.94;
    const script = externalized
      ? `听听屋角那台收音机在重复：“${quote || "你又没做好"}”。现在你把它的音量拧到了 ${volume} 格，它只是背景里的提醒，不必替你下结论。再听听你给自己的回应：${reply}`
      : `先把这句话放到外面听一听：“${quote || "你又没做好"}”。试着把它拖进右边的内在裁判区，再把音量慢慢调到 3 格附近。`;

    speech.speak(script, {
      clipId: "referee-guided",
      volume: spokenVolume,
      rate: spokenRate,
      pitch: 0.98,
    });
  }

  function handleSpeakReplyOnly() {
    if (speech.isPlaying && speech.activeClipId === "referee-reply") {
      speech.togglePause();
      return;
    }
    speech.speak(reply, {
      clipId: "referee-reply",
      volume: 0.82,
      rate: 0.88,
      pitch: 1.0,
    });
  }

  return (
    <section className="cp-card cp-stack" aria-label="内在裁判调音台">
      <div className="cp-row-between">
        <div>
          <h3 className="cp-card-title">内在裁判调音台</h3>
        </div>

        {/* Gentle Voice Playback Trigger */}
        <div className="cp-row" style={{ gap: 8 }}>
          <div
            className={`cp-wave-bars${speech.isPlaying && !speech.isPaused ? " is-playing" : ""}`}
            aria-hidden="true"
          >
            {waveHeights.map((h, i) => (
              <span
                key={i}
                className="cp-wave-bar"
                style={{ height: `${h}px`, opacity: speech.isPlaying ? 0.95 : 0.42 }}
              />
            ))}
          </div>
          <button
            type="button"
            className="cp-btn cp-btn-secondary cp-btn-sm"
            onClick={handleSpeakGuided}
          >
            {speech.isPlaying && speech.activeClipId === "referee-guided"
              ? speech.isPaused
                ? "继续朗读"
                : "暂停朗读"
              : "温和语音引导"}
          </button>
          {speech.isPlaying && (
            <button type="button" className="cp-btn cp-btn-ghost cp-btn-sm" onClick={speech.stop}>
              停止
            </button>
          )}
        </div>
      </div>

      {/* Graceful Caption Fallback / Live Subtitle Strip */}
      {speech.isPlaying && (
        <div className="cp-card-soft cp-stack-sm" style={{ padding: "12px 14px" }} aria-live="polite">
          <div className="cp-row-between">
            <span className="cp-help" style={{ color: "var(--cp-primary)" }}>
              {speech.mode === "speech" ? "正在温和朗读" : "静音字幕陪伴模式"}
              {speech.isPaused ? "（已暂停）" : ""}
            </span>
            <span className="cp-help">音量档位 {volume} / 10</span>
          </div>
          <p style={{ margin: 0, fontSize: "var(--cp-text-meta)", color: "var(--cp-ink-soft)" }}>
            {speech.captionText}
          </p>
          <div className="cp-caption-bar" aria-hidden="true">
            <div
              className="cp-caption-bar-fill"
              style={{ width: `${Math.round(speech.captionProgress * 100)}%` }}
            />
          </div>
        </div>
      )}

      {/* Preset Harsh Quotes: crisp short labels without ellipsis truncation */}
      <div className="cp-pills" role="group" aria-label="常见内心苛责场景">
        {REFEREE_PRESET_OPTIONS.map((preset) => (
          <button
            key={preset.label}
            type="button"
            className={`cp-pill${quote === preset.quote ? " is-active" : ""}`}
            aria-pressed={quote === preset.quote}
            onClick={() => onChangeQuote(preset.quote)}
          >
            {preset.label}
          </button>
        ))}
      </div>

      <div className="cp-field">
        <label className="cp-label" htmlFor="referee-input">
          刚才脑子里冒出来的苛责原话
        </label>
        <input
          id="referee-input"
          type="text"
          className="cp-input"
          value={quote}
          onChange={(e) => onChangeQuote(e.target.value)}
          placeholder="原样写下脑子里责备自己的那句话"
        />
      </div>

      {/* Two-Zone Externalization Area: Drag or Click to move from "我的心里" to "内在裁判" */}
      <div className="cp-referee-zones" aria-label="外化苛责声音区域">
        <div className={`cp-referee-zone${!externalized ? " is-occupied" : ""}`}>
          <div className="cp-row-between">
            <strong style={{ fontSize: "var(--cp-text-meta)", color: "var(--cp-ink)" }}>我的心里</strong>
            <span className="cp-help">{externalized ? "已腾出空间" : "可按住向右拖"}</span>
          </div>

          {!externalized ? (
            <>
              <div
                className="cp-referee-drag-card"
                role="button"
                tabIndex={0}
                aria-label="按住拖入右侧内在裁判区，或回车外化这句话"
                style={{
                  transform: draggingCard ? `translate(${dragDelta.x}px, ${dragDelta.y}px)` : undefined,
                  borderColor: draggingCard ? "var(--cp-primary)" : undefined,
                }}
                onPointerDown={handleCardPointerDown}
                onPointerMove={handleCardPointerMove}
                onPointerUp={handleCardPointerUp}
                onPointerCancel={handleCardPointerUp}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    setExternalized(true);
                  }
                }}
              >
                <p
                  style={{
                    margin: 0,
                    fontFamily: "var(--cp-font-serif)",
                    fontSize: "var(--cp-text-body)",
                    lineHeight: 1.7,
                    color: "var(--cp-ink)",
                  }}
                >
                  {formatQuotedText(quote, "写下刚才那句苛责")}
                </p>
              </div>
              <div>
                <button
                  type="button"
                  className="cp-btn cp-btn-outline cp-btn-sm"
                  onClick={() => setExternalized(true)}
                >
                  移到「内在裁判」区
                </button>
              </div>
            </>
          ) : (
            <p className="cp-help" style={{ padding: "12px 0" }}>
              这句苛责已经被放到你身外的收音机里，不再贴着你的名字说话。
            </p>
          )}
        </div>

        <div
          ref={radioZoneRef}
          className={`cp-referee-zone${dropHover ? " is-drop-ready" : ""}${externalized ? " is-occupied" : ""}`}
        >
          <div className="cp-row-between">
            <strong style={{ fontSize: "var(--cp-text-meta)", color: "var(--cp-primary)" }}>
              内在裁判（屋角收音机）
            </strong>
            <span className="cp-help">音量 {volume} / 10</span>
          </div>

          {externalized ? (
            <>
              <blockquote
                className="cp-quote-serif"
                style={{
                  opacity: quoteOpacity,
                  fontSize: volume <= 3 ? "var(--cp-text-body)" : "var(--cp-text-h3)",
                  transition: "opacity 0.22s ease, font-size 0.22s ease",
                  padding: "10px 12px",
                  color: "var(--cp-ink)",
                }}
              >
                {formatQuotedText(quote, "写下刚才那句苛责")}
              </blockquote>
              <div className="cp-row-between">
                <span className="cp-help">
                  {volume <= 3 ? "声音已经退到轻声背景" : "拖动下方推子把声音再拧小一点"}
                </span>
                <button
                  type="button"
                  className="cp-btn cp-btn-ghost cp-btn-sm"
                  onClick={() => setExternalized(false)}
                >
                  移回对比
                </button>
              </div>
            </>
          ) : (
            <p className="cp-help" style={{ padding: "16px 0" }}>
              把左侧卡片拖到这里（或点按钮移过来），把它当成屋角一台正在重复播报的收音机。
            </p>
          )}
        </div>
      </div>

      {/* Continuous Volume Fader (10 -> 3 sweet spot) */}
      <div className="cp-field">
        <div className="cp-row-between">
          <label className="cp-label" htmlFor="referee-vol">
            连续音量推子（从 10 格慢慢调到 3 格附近）
          </label>
          <span style={{ color: "var(--cp-primary)", fontWeight: 600 }}>
            当前 {volume} / 10
          </span>
        </div>
        <input
          id="referee-vol"
          type="range"
          min={0}
          max={10}
          step={1}
          value={volume}
          className="cp-range"
          onChange={(e) => {
            const next = Number(e.target.value);
            onChangeVolume(next);
            if (!externalized && next <= 6) {
              setExternalized(true);
            }
            if (!reply.trim() || reply.trim() === generateRefereeReply(volume)) {
              onChangeReply(generateRefereeReply(next));
            }
          }}
        />
        <div className="cp-row-between cp-help">
          <span>0 静音</span>
          <span style={{ color: "var(--cp-primary)" }}>3 轻声背景</span>
          <span>10 刺耳响亮</span>
        </div>
      </div>

      {/* Choose 1 Kind Response (Bamboo Spine Note) */}
      <div className="cp-stack-sm">
        <div className="cp-row-between">
          <span className="cp-label">挑一句更温和、站得住脚的回应（可在右侧继续改写）</span>
          <button
            type="button"
            className="cp-btn cp-btn-ghost cp-btn-sm"
            onClick={handleSpeakReplyOnly}
          >
            {speech.isPlaying && speech.activeClipId === "referee-reply"
              ? "暂停这句"
              : "轻声听这句"}
          </button>
        </div>

        <div className="cp-pills" role="group" aria-label="备选温和回应">
          {KIND_REPLY_CHOICES.map((choice, idx) => (
            <button
              key={choice}
              type="button"
              className={`cp-pill${reply === choice ? " is-active" : ""}`}
              aria-pressed={reply === choice}
              onClick={() => onChangeReply(choice)}
            >
              备选 {idx + 1}：{choice.slice(0, 12)}…
            </button>
          ))}
        </div>

        <div className="cp-spine-note">
          <div className="cp-spine-rail" aria-hidden="true">
            <span className="cp-spine-joint" />
            <span className="cp-spine-line" />
          </div>
          <div className="cp-spine-body">
            <span className="cp-kicker" style={{ marginBottom: 0 }}>
              此刻给自己的友善回应
            </span>
            <p style={{ margin: 0, color: "var(--cp-ink)", lineHeight: 1.7 }}>{reply}</p>
          </div>
        </div>
      </div>
    </section>
  );
}
