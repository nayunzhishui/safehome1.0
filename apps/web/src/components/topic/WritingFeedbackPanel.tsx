// Author: Antigravity | Date: 2026-12-07 | Tool created by Antigravity
import React, { useCallback, useEffect, useRef, useState } from "react";
import { AppLink } from "../../router";
import type { WritingFeedbackResponse } from "../../services/domains/contentLibraryApi";
import { useGentleSpeech } from "./voiceSpeech";

export interface WritingFeedbackPanelProps {
  result: WritingFeedbackResponse | null;
  savedAt?: string;
  loading?: boolean;
  /** Render seamlessly inside an outer card without creating a nested box. */
  embedded?: boolean;
  /** When true, show the gentle follow-up banner before displaying the letter response */
  showQualityGate?: boolean;
  onFocusInput?: () => void;
  onContinueAnyway?: () => void;
}

export function stripOuterQuotes(raw: string): string {
  return String(raw || "")
    .trim()
    .replace(/^[“"「『]+|[”"」』]+$/g, "")
    .trim();
}

export function extractBorrowableQuote(raw: string): { quote: string; lead: string; hasExplicitQuote: boolean } {
  const text = String(raw || "").trim();
  if (!text) return { quote: "", lead: "", hasExplicitQuote: false };
  const quotedMatch = text.match(/[“「『"]([^”」』"]{4,})[”」』"]/);
  if (quotedMatch && quotedMatch[1]) {
    const quote = quotedMatch[1].trim();
    const lead = text
      .slice(0, quotedMatch.index ?? 0)
      .replace(/[：:\s]+$/, "")
      .trim();
    return { quote, lead, hasExplicitQuote: true };
  }
  return { quote: stripOuterQuotes(text), lead: "", hasExplicitQuote: false };
}

export async function copyTextSafely(text: string): Promise<boolean> {
  const clean = String(text || "").trim();
  if (!clean || typeof window === "undefined") return false;
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
      await navigator.clipboard.writeText(clean);
      return true;
    }
  } catch {
    // Fall back to temporary textarea selection below.
  }
  try {
    const textarea = document.createElement("textarea");
    textarea.value = clean;
    textarea.setAttribute("readonly", "true");
    textarea.style.position = "fixed";
    textarea.style.opacity = "0";
    textarea.style.pointerEvents = "none";
    document.body.appendChild(textarea);
    textarea.select();
    const copied = document.execCommand("copy");
    document.body.removeChild(textarea);
    return copied;
  } catch {
    return false;
  }
}

export interface JournalQuoteBlockProps {
  label: string;
  quoteText: string;
  leadText?: string;
  wrapInQuotes?: boolean;
}

export function JournalQuoteBlock({
  label,
  quoteText,
  leadText,
  wrapInQuotes = true,
}: JournalQuoteBlockProps) {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    setCopied(false);
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, [quoteText]);

  const cleanQuote = stripOuterQuotes(quoteText);
  if (!cleanQuote) return null;

  const handleCopy = async () => {
    const ok = await copyTextSafely(cleanQuote);
    if (!ok) return;
    setCopied(true);
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => {
      setCopied(false);
      timerRef.current = null;
    }, 2200);
  };

  return (
    <div className="cp-letter-quote">
      <div className="cp-letter-quote-head">
        <span className="cp-letter-quote-label">{label}</span>
        <div className="cp-letter-quote-actions">
          {copied ? (
            <span className="cp-letter-copied-badge" role="status" aria-live="polite">
              已复制
            </span>
          ) : null}
          <button
            type="button"
            className="cp-btn cp-btn-outline cp-btn-sm cp-letter-copy-btn"
            onClick={() => {
              void handleCopy();
            }}
          >
            {copied ? "再次复制" : "复制这句"}
          </button>
        </div>
      </div>
      {leadText ? <p className="cp-letter-quote-lead">{leadText}</p> : null}
      <p className="cp-letter-quote-text">
        {wrapInQuotes ? `“${cleanQuote}”` : cleanQuote}
      </p>
    </div>
  );
}

export function WritingFeedbackPanel({
  result,
  savedAt,
  loading = false,
  embedded = false,
  showQualityGate = false,
  onFocusInput,
  onContinueAnyway,
}: WritingFeedbackPanelProps) {
  const speech = useGentleSpeech();
  const { stop: stopSpeech } = speech;

  useEffect(() => {
    stopSpeech();
    return () => {
      stopSpeech();
    };
  }, [result, stopSpeech]);

  const mirror = result?.response?.mirror || result?.mirror || "";
  const pattern = result?.response?.pattern || result?.pattern || "";
  const microStep = result?.response?.micro_step || result?.micro_step || "";
  const suggestedPhrase = stripOuterQuotes(result?.suggested_phrase?.text || "");

  const handleSpeak = useCallback(() => {
    if (!result) return;
    if (speech.isPlaying && speech.activeClipId === "writing-feedback") {
      speech.togglePause();
      return;
    }
    const parts = [mirror, pattern, microStep, suggestedPhrase ? `可以借用这句话：${suggestedPhrase}` : ""]
      .filter(Boolean)
      .join("。");
    speech.speak(parts, {
      clipId: "writing-feedback",
      volume: 0.88,
      rate: 0.88,
      pitch: 1.0,
    });
  }, [result, mirror, pattern, microStep, suggestedPhrase, speech]);

  if (loading) {
    return (
      <div className={embedded ? "cp-letter-loading" : "cp-letter-sheet"} aria-live="polite">
        <p className="cp-help">正在为你整理写后回信…</p>
      </div>
    );
  }

  if (!result) return null;

  // Crisis hard intercept always takes priority
  if (result.crisis_intercept) {
    return (
      <section className="cp-banner-safety" role="alert" aria-live="assertive">
        <h3>{result.safety_guidance?.title || "此刻先暂停记录，安全放在第一位"}</h3>
        <p>{result.safety_guidance?.message || mirror}</p>
        {result.safety_guidance?.immediate_steps && result.safety_guidance.immediate_steps.length > 0 ? (
          <ul className="cp-feedback-safety-steps">
            {result.safety_guidance.immediate_steps.map((step, idx) => (
              <li key={idx}>{step}</li>
            ))}
          </ul>
        ) : null}
        <div className="cp-row">
          <AppLink to="/emergency" className="cp-btn cp-btn-danger">
            立即打开紧急求助（12356 / 120 / 110 / 12338）
          </AppLink>
        </div>
      </section>
    );
  }

  // Gentle non-scoring writing-quality follow-up
  if (showQualityGate && result.quality_check?.needs_gentle_followup && result.quality_check.gentle_followup) {
    return (
      <div className="cp-banner cp-banner-warn" role="status" aria-live="polite">
        <p className="cp-feedback-followup">{result.quality_check.gentle_followup}</p>
        <div className="cp-row">
          {onFocusInput ? (
            <button type="button" className="cp-btn cp-btn-outline cp-btn-sm" onClick={onFocusInput}>
              补一句具体情境
            </button>
          ) : null}
          {onContinueAnyway ? (
            <button type="button" className="cp-btn cp-btn-ghost cp-btn-sm" onClick={onContinueAnyway}>
              先这样看回应
            </button>
          ) : null}
        </div>
      </div>
    );
  }

  const parsedMicroStep = extractBorrowableQuote(microStep);
  const showSeparateStepText = Boolean(suggestedPhrase && microStep);
  const quoteLabel = suggestedPhrase
    ? "下次可以这样说"
    : parsedMicroStep.hasExplicitQuote
      ? "下次可以这样说"
      : "借用一小步";
  const quoteBody = suggestedPhrase || parsedMicroStep.quote;
  const quoteLead = !suggestedPhrase && parsedMicroStep.hasExplicitQuote ? parsedMicroStep.lead : "";
  const wrapQuoteMarks = Boolean(suggestedPhrase || parsedMicroStep.hasExplicitQuote);

  return (
    <section
      className={embedded ? "cp-letter-sheet cp-letter-sheet--embedded" : "cp-letter-sheet"}
      aria-live="polite"
      aria-label="写后回应信笺"
    >
      <div className="cp-letter-meta-bar">
        {savedAt ? (
          <span className="cp-help cp-tabular-nums">{savedAt} 已记录</span>
        ) : (
          <span className="cp-help">给此刻的你</span>
        )}
        <div className="cp-row cp-feedback-actions">
          <button type="button" className="cp-btn cp-btn-outline cp-btn-sm" onClick={handleSpeak}>
            {speech.isPlaying && speech.activeClipId === "writing-feedback"
              ? speech.isPaused
                ? "继续播报"
                : "暂停播报"
              : "语音播报回应"}
          </button>
          {speech.isPlaying && speech.activeClipId === "writing-feedback" ? (
            <button type="button" className="cp-btn cp-btn-ghost cp-btn-sm" onClick={speech.stop}>
              停止
            </button>
          ) : null}
        </div>
      </div>

      {speech.isPlaying && speech.activeClipId === "writing-feedback" ? (
        <div className="cp-stack-sm cp-feedback-caption">
          <span className="cp-help cp-speech-status">
            {speech.mode === "speech" ? "正在温和播报回应" : "静音字幕陪伴中"}
          </span>
          <div className="cp-caption-bar" aria-hidden="true">
            <div
              className="cp-caption-bar-fill"
              style={{ width: `${Math.round(speech.captionProgress * 100)}%` }}
            />
          </div>
        </div>
      ) : null}

      <div className="cp-letter-prose">
        {mirror ? <p className="cp-letter-lead">{mirror}</p> : null}
        {pattern ? <p className="cp-letter-body">{pattern}</p> : null}
        {showSeparateStepText ? <p className="cp-letter-step">{microStep}</p> : null}
      </div>

      {quoteBody ? (
        <JournalQuoteBlock
          label={quoteLabel}
          quoteText={quoteBody}
          leadText={quoteLead}
          wrapInQuotes={wrapQuoteMarks}
        />
      ) : null}
    </section>
  );
}
