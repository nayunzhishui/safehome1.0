// Author: Antigravity | Date: 2026-12-10 | Tool created by Antigravity
// 零音频文件可选自然微声效工具（Web Audio API 实时合成）：
// 默认关闭，仅在用户主动开启轻声效且未启用 prefers-reduced-motion 时触发，
// 提供极轻青瓷微磬（15 秒呼吸完成 / 步骤打卡）与柔和宣纸滑移声（物理牌堆切卡）。

let sharedAudioCtx: AudioContext | null = null;

function isReducedMotionActive(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

function getAudioContext(): AudioContext | null {
  if (typeof window === "undefined") return null;
  const Ctor =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  try {
    if (!sharedAudioCtx) {
      sharedAudioCtx = new Ctor();
    }
    if (sharedAudioCtx.state === "suspended") {
      void sharedAudioCtx.resume().catch(() => {});
    }
    return sharedAudioCtx;
  } catch {
    return null;
  }
}

/** Plays a soft porcelain chime (528Hz fundamental + gentle 792Hz harmonic, ~440ms). */
export function playCeladonChime(enabled: boolean): void {
  if (!enabled || isReducedMotionActive()) return;
  const ctx = getAudioContext();
  if (!ctx) return;

  try {
    const now = ctx.currentTime;
    const masterGain = ctx.createGain();
    masterGain.gain.setValueAtTime(0.0001, now);
    masterGain.gain.linearRampToValueAtTime(0.055, now + 0.018);
    masterGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.46);
    masterGain.connect(ctx.destination);

    const oscMain = ctx.createOscillator();
    oscMain.type = "sine";
    oscMain.frequency.setValueAtTime(528, now);
    oscMain.connect(masterGain);
    oscMain.start(now);
    oscMain.stop(now + 0.48);

    const overtoneGain = ctx.createGain();
    overtoneGain.gain.setValueAtTime(0.0001, now);
    overtoneGain.gain.linearRampToValueAtTime(0.018, now + 0.015);
    overtoneGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.28);
    overtoneGain.connect(ctx.destination);

    const oscHarmonic = ctx.createOscillator();
    oscHarmonic.type = "sine";
    oscHarmonic.frequency.setValueAtTime(792, now);
    oscHarmonic.connect(overtoneGain);
    oscHarmonic.start(now);
    oscHarmonic.stop(now + 0.3);
  } catch {
    // Non-fatal: audio synthesis must never interrupt practice interaction.
  }
}

/** Plays a very subtle rice-paper brush sound (~95ms filtered noise) for deck swipes. */
export function playPaperSlide(enabled: boolean): void {
  if (!enabled || isReducedMotionActive()) return;
  const ctx = getAudioContext();
  if (!ctx) return;

  try {
    const durationSec = 0.095;
    const frameCount = Math.max(1, Math.floor(ctx.sampleRate * durationSec));
    const buffer = ctx.createBuffer(1, frameCount, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < frameCount; i += 1) {
      const env = Math.sin((i / frameCount) * Math.PI);
      data[i] = (Math.random() * 2 - 1) * env;
    }

    const src = ctx.createBufferSource();
    src.buffer = buffer;

    const filter = ctx.createBiquadFilter();
    filter.type = "bandpass";
    filter.frequency.setValueAtTime(980, ctx.currentTime);
    filter.Q.setValueAtTime(1.4, ctx.currentTime);

    const gain = ctx.createGain();
    const now = ctx.currentTime;
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.032, now + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + durationSec);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);
    src.start(now);
    src.stop(now + durationSec + 0.01);
  } catch {
    // Non-fatal.
  }
}
