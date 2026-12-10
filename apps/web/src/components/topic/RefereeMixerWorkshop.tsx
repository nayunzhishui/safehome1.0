// Author: Antigravity | Date: 2026-12-10 | Tool created by Antigravity
import React, { useMemo, useRef, useState } from "react";
import { AppLink } from "../../router";
import { SpringNumberTicker } from "../SpringNumberTicker";
import { InkVaporizeEffect } from "./InkVaporizeEffect";
import { useGentleSpeech } from "./voiceSpeech";

export interface RefereePresetOption {
  label: string;
  quote: string;
}

export const REFEREE_PRESET_OPTIONS: readonly RefereePresetOption[] = [
  { label: "吼完自责", quote: "刚才又没忍住发火，我根本带不好孩子。" },
  { label: "作业盯不好", quote: "别家都能安排妥当，就我连作业都盯不住。" },
  { label: "怕耽误孩子", quote: "今天又多玩了半小时，再松一点肯定掉队。" },
  { label: "家务没顾全", quote: "晚饭凑合、屋子没收利索，今天又全白忙了。" },
  { label: "班群比较慌", quote: "别人都在打卡加练，我什么都没跟上太不称职。" },
  { label: "嫌自己不稳", quote: "明明懂道理还管不住脾气，我真是一点长进没有。" },
] as const;

export const REFEREE_PRESETS = REFEREE_PRESET_OPTIONS.map((item) => item.quote);

interface KindReplyOption {
  title: string;
  text: string;
}

const KIND_REPLY_OPTIONS: readonly KindReplyOption[] = [
  {
    title: "把这一次和整个人分开",
    text: "刚才确实急了一下，那是今天太累了，不代表我不够用心。",
  },
  {
    title: "让它退成背景音",
    text: "这句苛责还在响，但此刻不用它替我做决定，我先缓一口气。",
  },
  {
    title: "看见担心，留出余地",
    text: "我知道你在怕孩子吃亏；等平静一点，我再去补一句温和的话就好。",
  },
  {
    title: "允许今天做到七分",
    text: "今天没把每件事都顾全，但我已经尽力撑了一整天，先歇十分钟。",
  },
] as const;

export function generateRefereeReply(volume: number): string {
  if (volume <= 2) {
    return "这个声音已经退到背景里了，此刻不用它替我做决定，先缓一口气。";
  }
  if (volume <= 5) {
    return "刚才确实急了一下，不代表我整个人都不合格，等会儿温和补一句就好。";
  }
  return "这会儿苛责声还很响，先不和它争辩，把它当成提醒我“绷太紧了”的信号。";
}

export interface RefereeMixerWorkshopProps {
  quote: string;
  onChangeQuote: (value: string) => void;
  volume: number;
  onChangeVolume: (value: number) => void;
  reply: string;
  onChangeReply: (value: string) => void;
  guideTrigger?: React.ReactNode;
  guideDrawer?: React.ReactNode;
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
  guideTrigger,
  guideDrawer,
}: RefereeMixerWorkshopProps) {
  const [externalized, setExternalized] = useState(false);
  const [draggingCard, setDraggingCard] = useState(false);
  const [dragDelta, setDragDelta] = useState({ x: 0, y: 0 });
  const [dropHover, setDropHover] = useState(false);
  const [vaporizeSeq, setVaporizeSeq] = useState(0);
  const [vaporizeDir, setVaporizeDir] = useState<"right" | "up">("right");

  const triggerExternalize = () => {
    setExternalized(true);
    setVaporizeDir("right");
    setVaporizeSeq((seq) => seq + 1);
  };

  const dragStartRef = useRef<{ x: number; y: number } | null>(null);
  const radioZoneRef = useRef<HTMLDivElement | null>(null);

  const speech = useGentleSpeech();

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
      triggerExternalize();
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
      ? `听听屋角那台收音机在重复：“${quote || "你又没做好"}”。现在音量拧到了 ${volume} 格，它只是背景声，不必替你下结论。再听听你给自己的回应：${reply}`
      : `先把这句话放到外面听一听：“${quote || "你又没做好"}”。把它移到右边的收音机里，再把音量慢慢调到 3 格附近。`;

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
    <section className="cp-card cp-stack cp-ws-flat-card" aria-label="内在裁判调音台">
      <div className="cp-ws-panel-head">
        <div className="cp-ws-panel-title-wrap">
          <h3 className="cp-card-title">内在裁判调音台</h3>
          <p className="cp-help">
            不必和脑子里的评判声争辩对错，把它当成屋角背景广播，放远一点再调小音量。
          </p>
        </div>

        <div className="cp-ws-panel-head-actions">
          <div className="cp-row cp-row-tight">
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
                : "语音引导"}
            </button>
            {speech.isPlaying && (
              <button type="button" className="cp-btn cp-btn-ghost cp-btn-sm" onClick={speech.stop}>
                停止
              </button>
            )}
          </div>
          {guideTrigger}
        </div>
      </div>

      {guideDrawer}

      {speech.isPlaying && (
        <div className="cp-card-soft cp-stack-sm cp-speech-caption" aria-live="polite">
          <div className="cp-row-between">
            <span className="cp-help cp-speech-status">
              {speech.mode === "speech" ? "正在温和朗读" : "静音字幕陪伴"}
              {speech.isPaused ? "（已暂停）" : ""}
            </span>
            <span className="cp-help">音量 {volume} / 10</span>
          </div>
          <p className="cp-copy-soft">{speech.captionText}</p>
          <div className="cp-caption-bar" aria-hidden="true">
            <div
              className="cp-caption-bar-fill"
              style={{ width: `${Math.round(speech.captionProgress * 100)}%` }}
            />
          </div>
        </div>
      )}

      {/* Step 1: Pick or type the harsh inner sentence */}
      <div className="cp-stack-sm">
        <div className="cp-pills" role="group" aria-label="常见内心苛责情景">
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
            脑子里刚冒出来的苛责原话
          </label>
          <input
            id="referee-input"
            type="text"
            className="cp-input"
            value={quote}
            onChange={(e) => onChangeQuote(e.target.value)}
            placeholder="原样写下刚才责备自己的那句话"
          />
        </div>
      </div>

      {/* Step 2: Externalize into corner radio + Particle Vaporize Ink Dissolve */}
      <div className="cp-referee-zones cp-referee-zones--stage" aria-label="外化苛责声音区域">
        <InkVaporizeEffect triggerSeq={vaporizeSeq} direction={vaporizeDir} />
        <div className={`cp-referee-zone${!externalized ? " is-occupied" : ""}`}>
          <div className="cp-row-between">
            <strong className="cp-referee-zone-title">脑海里</strong>
            <span className="cp-help">{externalized ? "已腾出空间" : "拖向右方或轻点化散"}</span>
          </div>

          {!externalized ? (
            <>
              <div
                className="cp-referee-drag-card"
                role="button"
                tabIndex={0}
                aria-label="拖入右侧屋角收音机，或按回车外化这句话"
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
                    triggerExternalize();
                  }
                }}
              >
                <p className="cp-referee-quote-text">
                  {formatQuotedText(quote, "写下刚才那句苛责")}
                </p>
              </div>
              <div>
                <button
                  type="button"
                  className="cp-btn cp-btn-outline cp-btn-sm"
                  onClick={triggerExternalize}
                >
                  化散并放进收音机
                </button>
              </div>
            </>
          ) : (
            <p className="cp-help cp-referee-empty-hint">
              这句话已被放到身外，不再贴着你的名字说话。
            </p>
          )}
        </div>

        <div
          ref={radioZoneRef}
          className={`cp-referee-zone${dropHover ? " is-drop-ready" : ""}${externalized ? " is-occupied" : ""}${externalized && volume <= 3 ? " is-softened" : ""}`}
        >
          <div className="cp-row-between">
            <strong className="cp-referee-zone-title is-accent">屋角收音机</strong>
            <span className="cp-help cp-tabular">音量 {volume} / 10</span>
          </div>

          {externalized ? (
            <>
              <blockquote
                className="cp-quote-serif cp-referee-radio-quote"
                style={{
                  opacity: quoteOpacity,
                  fontSize: volume <= 3 ? "var(--cp-text-meta)" : "var(--cp-text-body)",
                }}
              >
                {formatQuotedText(quote, "写下刚才那句苛责")}
              </blockquote>
              <div className="cp-row-between">
                <span className="cp-help">
                  {volume <= 3 ? "已退为轻声背景音" : "拖动下方推子调小音量"}
                </span>
                <div className="cp-row cp-row-tight">
                  {volume > 3 ? (
                    <button
                      type="button"
                      className="cp-btn cp-btn-outline cp-btn-sm"
                      onClick={() => {
                        const prev = volume;
                        onChangeVolume(3);
                        if (!reply.trim() || reply.trim() === generateRefereeReply(prev)) {
                          onChangeReply(generateRefereeReply(3));
                        }
                        setVaporizeDir("up");
                        setVaporizeSeq((s) => s + 1);
                      }}
                    >
                      调到 3 格背景音
                    </button>
                  ) : null}
                  <button
                    type="button"
                    className="cp-btn cp-btn-ghost cp-btn-sm"
                    onClick={() => setExternalized(false)}
                  >
                    移回
                  </button>
                </div>
              </div>
            </>
          ) : (
            <p className="cp-help cp-referee-empty-hint">
              把左边的话移到这里，当成屋角一台重复播报的收音机。
            </p>
          )}
        </div>
      </div>

      {/* Continuous Volume Fader */}
      <div className="cp-field">
        <div className="cp-row-between">
          <label className="cp-label" htmlFor="referee-vol">
            音量推子（试着从高处慢慢调到 3 格附近）
          </label>
          <span className="cp-referee-vol-readout cp-tabular">
            <SpringNumberTicker value={volume} suffix=" / 10" />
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
            const prev = volume;
            onChangeVolume(next);
            if (!externalized && next <= 6) {
              triggerExternalize();
            } else if (prev > 3 && next <= 3) {
              setVaporizeDir("up");
              setVaporizeSeq((s) => s + 1);
            }
            if (!reply.trim() || reply.trim() === generateRefereeReply(prev)) {
              onChangeReply(generateRefereeReply(next));
            }
          }}
        />
        <div className="cp-row-between cp-help">
          <span>0 静音</span>
          <span className="cp-referee-vol-sweet">3 轻柔背景音</span>
          <span>5 减半</span>
          <span>10 震耳刺耳</span>
        </div>
      </div>

      {/* Step 3: Untruncated Kind Response Picker (syncs straight into right-side editor without duplicate text block) */}
      <div className="cp-referee-replies">
        <div className="cp-row-between">
          <span className="cp-label">挑一句更温和的回应（点选即填入右侧，可继续改写）</span>
          <button
            type="button"
            className="cp-btn cp-btn-ghost cp-btn-sm"
            onClick={handleSpeakReplyOnly}
          >
            {speech.isPlaying && speech.activeClipId === "referee-reply" ? "暂停" : "轻声听这句"}
          </button>
        </div>

        <div className="cp-referee-reply-list" role="group" aria-label="备选温和回应">
          {KIND_REPLY_OPTIONS.map((item) => {
            const active = reply.trim() === item.text;
            return (
              <button
                key={item.title}
                type="button"
                className={`cp-referee-reply-item${active ? " is-active" : ""}`}
                aria-pressed={active}
                onClick={() => onChangeReply(item.text)}
              >
                <div className="cp-row-between">
                  <strong>{item.title}</strong>
                  {active ? <span className="cp-ws-picked-tag">已选用</span> : null}
                </div>
                <span>{item.text}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Matching Perfectionism Evidence Card Bridge */}
      <div className="cp-ws-card-bridge">
        <span className="cp-help">配套循证练习卡</span>
        <AppLink
          className="cp-btn cp-btn-outline cp-btn-sm cp-ws-bridge-link"
          to="/companion/training?card_id=pp_inner_referee"
        >
          给耳边的「育儿裁判」拧低音量 →
        </AppLink>
      </div>
    </section>
  );
}
