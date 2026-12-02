// Author: Antigravity | Date: 2026-11-25 | Tool created by Antigravity
import { useCallback, useEffect, useRef, useState } from "react";

export interface GentleSpeechOptions {
  /** 0.08 – 1.0 loudness scale */
  volume?: number;
  /** 0.78 – 1.05 speech rate */
  rate?: number;
  /** 0.85 – 1.05 speech pitch */
  pitch?: number;
  /** Optional identifier to know which clip is currently active */
  clipId?: string;
}

export interface GentleSpeechState {
  isPlaying: boolean;
  isPaused: boolean;
  mode: "speech" | "caption";
  activeClipId: string | null;
  captionProgress: number;
  captionText: string;
  speak: (text: string, options?: GentleSpeechOptions) => void;
  togglePause: () => void;
  stop: () => void;
}

function pickChineseVoice(): SpeechSynthesisVoice | null {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) return null;
  try {
    const voices = window.speechSynthesis.getVoices() || [];
    if (!voices.length) return null;
    const preferred =
      voices.find((v) => /zh[-_]CN/i.test(v.lang) && /Xiaoxiao|Tingting|Meijia|Sinji|Microsoft|Google|Natural/i.test(v.name)) ||
      voices.find((v) => /zh[-_]CN/i.test(v.lang)) ||
      voices.find((v) => /^zh/i.test(v.lang));
    return preferred || null;
  } catch {
    return null;
  }
}

export function useGentleSpeech(): GentleSpeechState {
  const [isPlaying, setIsPlaying] = useState(false);
  const [isPaused, setIsPaused] = useState(false);
  const [mode, setMode] = useState<"speech" | "caption">("speech");
  const [activeClipId, setActiveClipId] = useState<string | null>(null);
  const [captionProgress, setCaptionProgress] = useState(0);
  const [captionText, setCaptionText] = useState("");

  const timerRef = useRef<number | null>(null);
  const fallbackTimeoutRef = useRef<number | null>(null);
  const startedSpeechRef = useRef(false);
  const speechSeqRef = useRef(0);
  const captionStateRef = useRef({ elapsedMs: 0, totalMs: 4000, paused: false });

  const clearTimers = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (fallbackTimeoutRef.current !== null) {
      window.clearTimeout(fallbackTimeoutRef.current);
      fallbackTimeoutRef.current = null;
    }
  }, []);

  const stop = useCallback(() => {
    speechSeqRef.current += 1;
    clearTimers();
    startedSpeechRef.current = false;
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // Ignore browser speech cancel failures
      }
    }
    setIsPlaying(false);
    setIsPaused(false);
    setActiveClipId(null);
    setCaptionProgress(0);
  }, [clearTimers]);

  const startCaptionMode = useCallback(
    (cleanText: string, clipId: string | null, seq: number) => {
      if (seq !== speechSeqRef.current) return;
      clearTimers();
      setMode("caption");
      setIsPlaying(true);
      setIsPaused(false);
      setActiveClipId(clipId);
      setCaptionText(cleanText);
      const totalMs = Math.max(2600, Math.min(18000, cleanText.length * 165));
      captionStateRef.current = { elapsedMs: 0, totalMs, paused: false };
      setCaptionProgress(0.05);

      timerRef.current = window.setInterval(() => {
        if (seq !== speechSeqRef.current) {
          clearTimers();
          return;
        }
        if (captionStateRef.current.paused) return;
        captionStateRef.current.elapsedMs += 100;
        const pct = Math.min(1, captionStateRef.current.elapsedMs / captionStateRef.current.totalMs);
        setCaptionProgress(pct);
        if (pct >= 1) {
          clearTimers();
          setIsPlaying(false);
          setIsPaused(false);
          setActiveClipId(null);
          setCaptionProgress(0);
        }
      }, 100);
    },
    [clearTimers],
  );

  const speak = useCallback(
    (rawText: string, options?: GentleSpeechOptions) => {
      const cleanText = String(rawText || "").trim();
      if (!cleanText) return;

      const clipId = options?.clipId ?? null;
      stop();
      const seq = ++speechSeqRef.current;

      setCaptionText(cleanText);
      setActiveClipId(clipId);

      const canUseSpeech =
        typeof window !== "undefined" &&
        "speechSynthesis" in window &&
        typeof window.SpeechSynthesisUtterance !== "undefined";

      if (!canUseSpeech) {
        startCaptionMode(cleanText, clipId, seq);
        return;
      }

      try {
        const utterance = new window.SpeechSynthesisUtterance(cleanText);
        utterance.lang = "zh-CN";
        utterance.volume = Math.max(0.08, Math.min(1, options?.volume ?? 0.85));
        utterance.rate = Math.max(0.75, Math.min(1.08, options?.rate ?? 0.92));
        utterance.pitch = Math.max(0.82, Math.min(1.08, options?.pitch ?? 1.0));
        const zhVoice = pickChineseVoice();
        if (zhVoice) utterance.voice = zhVoice;

        startedSpeechRef.current = false;
        setMode("speech");
        setIsPlaying(true);
        setIsPaused(false);

        const totalMs = Math.max(2400, Math.min(20000, cleanText.length * 175));
        captionStateRef.current = { elapsedMs: 0, totalMs, paused: false };

        utterance.onstart = () => {
          if (seq !== speechSeqRef.current) return;
          startedSpeechRef.current = true;
          if (fallbackTimeoutRef.current !== null) {
            window.clearTimeout(fallbackTimeoutRef.current);
            fallbackTimeoutRef.current = null;
          }
          timerRef.current = window.setInterval(() => {
            if (seq !== speechSeqRef.current) {
              clearTimers();
              return;
            }
            if (captionStateRef.current.paused) return;
            captionStateRef.current.elapsedMs += 120;
            setCaptionProgress(Math.min(0.96, captionStateRef.current.elapsedMs / captionStateRef.current.totalMs));
          }, 120);
        };

        utterance.onend = () => {
          if (seq !== speechSeqRef.current) return;
          clearTimers();
          setIsPlaying(false);
          setIsPaused(false);
          setActiveClipId(null);
          setCaptionProgress(0);
        };

        utterance.onerror = () => {
          if (seq !== speechSeqRef.current) return;
          if (!startedSpeechRef.current) {
            startCaptionMode(cleanText, clipId, seq);
          } else {
            clearTimers();
            setIsPlaying(false);
            setIsPaused(false);
            setActiveClipId(null);
            setCaptionProgress(0);
          }
        };

        window.speechSynthesis.speak(utterance);

        // If the browser has no speech engine or stays silent, degrade seamlessly to silent timed captions
        fallbackTimeoutRef.current = window.setTimeout(() => {
          if (seq !== speechSeqRef.current) return;
          if (!startedSpeechRef.current) {
            utterance.onstart = null;
            utterance.onend = null;
            utterance.onerror = null;
            try {
              window.speechSynthesis.cancel();
            } catch {
              // Ignore
            }
            startCaptionMode(cleanText, clipId, seq);
          }
        }, 650);
      } catch {
        startCaptionMode(cleanText, clipId, seq);
      }
    },
    [clearTimers, startCaptionMode, stop],
  );

  const togglePause = useCallback(() => {
    if (!isPlaying) return;
    if (mode === "caption") {
      const nextPaused = !isPaused;
      captionStateRef.current.paused = nextPaused;
      setIsPaused(nextPaused);
      return;
    }
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      try {
        if (isPaused) {
          window.speechSynthesis.resume();
          captionStateRef.current.paused = false;
          setIsPaused(false);
        } else {
          window.speechSynthesis.pause();
          captionStateRef.current.paused = true;
          setIsPaused(true);
        }
      } catch {
        stop();
      }
    }
  }, [isPaused, isPlaying, mode, stop]);

  useEffect(() => {
    return () => {
      stop();
    };
  }, [stop]);

  return {
    isPlaying,
    isPaused,
    mode,
    activeClipId,
    captionProgress,
    captionText,
    speak,
    togglePause,
    stop,
  };
}
