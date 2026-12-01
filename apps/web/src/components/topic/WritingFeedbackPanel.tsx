// Author: Antigravity | Date: 2026-11-25 | Tool created by Antigravity
import React from "react";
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
          <ul style={{ margin: 0, paddingLeft: 18, lineHeight: 1.65 }}>
            {result.safety_guidance.immediate_steps.map((step, idx) => (
              <li key={idx}>{step}</li>
            ))}
          </ul>
        )}
        <div className="cp-row">
          <AppLink to="/emergency" className="cp-btn cp-btn-danger">
            前往安全支持与 24 小时免费热线
          </AppLink>
        </div>
      </section>
    );
  }

  // Gentle non-scoring writing-quality follow-up
  if (showQualityGate && result.quality_check?.needs_gentle_followup && result.quality_check.gentle_followup) {
    return (
      <div className="cp-banner cp-banner-warn" role="status" aria-live="polite">
        <p style={{ margin: 0, fontSize: "var(--cp-text-body)", lineHeight: 1.65 }}>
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
    const script = `看见与镜映：${mirror}。命名当下模式：${pattern}。紧接一个两分钟小动作：${microStep}`;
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
          <strong style={{ color: "var(--cp-primary)" }}>即时回应</strong>
          {savedAt && (
            <span className="cp-help" style={{ marginLeft: 8 }}>
              {savedAt} 已记录
            </span>
          )}
        </div>
        <div className="cp-row" style={{ gap: 6 }}>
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
        <div className="cp-stack-sm" style={{ gap: 4 }}>
          <span className="cp-help" style={{ color: "var(--cp-primary)" }}>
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
        <span className="cp-help">01 · 看见与镜映</span>
        <p style={{ margin: 0, fontSize: "var(--cp-text-body)", lineHeight: 1.68 }}>{mirror}</p>
      </div>
      <div className="cp-feedback-part">
        <span className="cp-help">02 · 命名当下模式</span>
        <p style={{ margin: 0, fontSize: "var(--cp-text-body)", lineHeight: 1.68 }}>{pattern}</p>
      </div>
      <div className="cp-feedback-part">
        <span className="cp-help" style={{ color: "var(--cp-primary)" }}>
          03 · 紧接一个 2 分钟小动作
        </span>
        <p style={{ margin: 0, fontSize: "var(--cp-text-body)", fontWeight: 500, lineHeight: 1.68 }}>
          {microStep}
        </p>
      </div>

      {result.suggested_phrase?.text && (
        <div className="cp-spine-note" style={{ paddingBottom: 2 }}>
          <div className="cp-spine-rail" aria-hidden="true">
            <span className="cp-spine-joint" />
            <span className="cp-spine-line" />
          </div>
          <div className="cp-spine-body">
            <span className="cp-help" style={{ color: "var(--cp-primary)" }}>
              顺手可借用的一句话
            </span>
            <p style={{ margin: 0, fontFamily: "var(--cp-font-serif)", fontSize: "var(--cp-text-body)" }}>
              {`“${String(result.suggested_phrase.text || "").trim().replace(/^[“"「『]+|[”"」』]+$/g, "").trim()}”`}
            </p>
          </div>
        </div>
      )}
    </section>
  );
}
