// Author: Antigravity | Date: 2026-11-25 | Tool created by Antigravity
import React, { useEffect } from "react";
import { AppLink } from "../../router";
import type { WritingFeedbackResponse } from "../../services/domains/contentLibraryApi";
import { useGentleSpeech } from "./voiceSpeech";

export interface WritingFeedbackPanelProps {
  result: WritingFeedbackResponse | null;
  savedAt?: string;
  loading?: boolean;
  /** When true, show the gentle follow-up banner before displaying the 3-part card */
  showQualityGate?: boolean;
  onFocusInput?: () => void;
  onContinueAnyway?: () => void;
}

export function WritingFeedbackPanel({
  result,
  savedAt,
  loading = false,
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

  if (loading) {
    return (
      <div className="cp-card-soft" aria-live="polite">
        <p className="cp-help">正在整理针对这条记录的即时回应…</p>
      </div>
    );
  }

  if (!result) return null;

  // Crisis hard intercept always takes priority
  if (result.crisis_intercept) {
    return (
      <section className="cp-banner-safety" role="alert" aria-live="assertive">
        <h3>{result.safety_guidance?.title || "此刻先暂停记录，安全放在第一位"}</h3>
        <p>{result.safety_guidance?.message || result.mirror}</p>
        {result.safety_guidance?.immediate_steps && result.safety_guidance.immediate_steps.length > 0 && (
          <ul className="cp-feedback-safety-steps">
            {result.safety_guidance.immediate_steps.map((step, idx) => (
              <li key={idx}>{step}</li>
            ))}
          </ul>
        )}
        <div className="cp-row">
          <AppLink to="/emergency" className="cp-btn cp-btn-danger">
            前往紧急求助（12356 / 120 / 110 / 12338）
          </AppLink>
        </div>
      </section>
    );
  }

  // Gentle non-scoring writing-quality follow-up
  if (showQualityGate && result.quality_check?.needs_gentle_followup && result.quality_check.gentle_followup) {
    return (
      <div className="cp-banner cp-banner-warn" role="status" aria-live="polite">
        <p className="cp-feedback-followup">
          {result.quality_check.gentle_followup}
        </p>
        <div className="cp-row">
          {onFocusInput && (
            <button type="button" className="cp-btn cp-btn-outline cp-btn-sm" onClick={onFocusInput}>
              补一句具体情境
            </button>
          )}
          {onContinueAnyway && (
            <button type="button" className="cp-btn cp-btn-ghost cp-btn-sm" onClick={onContinueAnyway}>
              先这样看回应
            </button>
          )}
        </div>
      </div>
    );
  }

  const mirror = result.response?.mirror || result.mirror;
  const pattern = result.response?.pattern || result.pattern;
  const microStep = result.response?.micro_step || result.micro_step;

  function handleSpeak() {
    if (speech.isPlaying && speech.activeClipId === "writing-feedback") {
      speech.togglePause();
      return;
    }
    const script = `先听见你：${mirror}。此刻正在发生：${pattern}。接下来可以试的小动作：${microStep}`;
    speech.speak(script, {
      clipId: "writing-feedback",
      volume: 0.88,
      rate: 0.88,
      pitch: 1.0,
    });
  }

  return (
    <section className="cp-feedback-box" aria-live="polite" aria-label="写后三段即时回应">
      <div className="cp-row-between">
        <div>
          <strong className="cp-feedback-heading">即时回应</strong>
          {savedAt && (
            <span className="cp-help cp-feedback-saved">
              {savedAt} 已记录
            </span>
          )}
        </div>
        <div className="cp-row cp-feedback-actions">
          <button type="button" className="cp-btn cp-btn-outline cp-btn-sm" onClick={handleSpeak}>
            {speech.isPlaying && speech.activeClipId === "writing-feedback"
              ? speech.isPaused
                ? "继续播报"
                : "暂停播报"
              : "语音播报回应"}
          </button>
          {speech.isPlaying && speech.activeClipId === "writing-feedback" && (
            <button type="button" className="cp-btn cp-btn-ghost cp-btn-sm" onClick={speech.stop}>
              停止
            </button>
          )}
        </div>
      </div>

      {speech.isPlaying && speech.activeClipId === "writing-feedback" && (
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
      )}

      <div className="cp-feedback-part">
        <span className="cp-help">回应你此刻的感受</span>
        <p className="cp-feedback-text">{mirror}</p>
      </div>
      <div className="cp-feedback-part">
        <span className="cp-help">刚才拉紧的原因</span>
        <p className="cp-feedback-text">{pattern}</p>
      </div>
      <div className="cp-feedback-part">
        <span className="cp-help cp-feedback-part-accent">
          接下来可以试的一小步
        </span>
        <p className="cp-feedback-text cp-feedback-text--step">
          {microStep}
        </p>
      </div>

      {result.suggested_phrase?.text && (
        <div className="cp-spine-note cp-feedback-phrase-note">
          <div className="cp-spine-rail" aria-hidden="true">
            <span className="cp-spine-joint" />
            <span className="cp-spine-line" />
          </div>
          <div className="cp-spine-body">
            <span className="cp-help cp-feedback-part-accent">
              顺手可借用的一句话
            </span>
            <p className="cp-feedback-phrase-text">
              {`“${String(result.suggested_phrase.text || "").trim().replace(/^[“"「『]+|[”"」』]+$/g, "").trim()}”`}
            </p>
          </div>
        </div>
      )}
    </section>
  );
}
