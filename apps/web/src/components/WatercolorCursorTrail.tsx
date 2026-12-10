// Author: Antigravity | Date: 2026-12-10 | Tool created by Antigravity
// 桌面端克制水彩水痕光标拖尾（Watercolor Brush Trail）：
// 1. 仅桌面细指针（pointer: fine）生效，触屏与 prefers-reduced-motion 自动静默零渲染
// 2. 速度感应水晕笔触：快划清细青瓷丝带、慢移轻柔水彩晕开，0.62s 自然化入宣纸
// 3. 表单/高危/阅读专注区自动收敛不触发，静置后自动暂停 RAF（空闲 0% 耗电）
import { useEffect, useRef, useState } from "react";
import type { AmbientMoodTone, CircadianPhase } from "./AmbientCeladonCanvas";

export interface WatercolorCursorTrailProps {
  tone?: AmbientMoodTone;
  circadianPhase?: CircadianPhase;
  disabled?: boolean;
}

interface TrailStamp {
  x: number;
  y: number;
  radius: number;
  age: number;
  maxAge: number;
  alpha: number;
  warm: boolean;
}

const SUPPRESS_SELECTOR = [
  "input",
  "textarea",
  "select",
  "[contenteditable='true']",
  ".lp-checkin-card",
  ".lp-live-response--crisis",
  ".lp-faq-list",
  ".cp-sidebar",
  ".cp-topbar",
  ".cp-banner-safety",
  ".cp-inbox-drawer",
  ".cp-modal",
  "[data-no-brush-trail]",
].join(",");

export function WatercolorCursorTrail({
  tone = "calm",
  circadianPhase = "afternoon",
  disabled = false,
}: WatercolorCursorTrailProps) {
  const [canRender] = useState(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
    return (
      window.matchMedia("(pointer: fine)").matches &&
      !window.matchMedia("(prefers-reduced-motion: reduce)").matches
    );
  });
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const toneRef = useRef<AmbientMoodTone>(tone);
  const phaseRef = useRef<CircadianPhase>(circadianPhase);
  const disabledRef = useRef<boolean>(disabled);

  useEffect(() => {
    toneRef.current = tone;
  }, [tone]);

  useEffect(() => {
    phaseRef.current = circadianPhase;
  }, [circadianPhase]);

  useEffect(() => {
    disabledRef.current = disabled;
  }, [disabled]);

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const finePointer = window.matchMedia("(pointer: fine)").matches;
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (!finePointer || reducedMotion) return;

    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let width = window.innerWidth;
    let height = window.innerHeight;
    let dpr = Math.min(window.devicePixelRatio || 1, 2);

    const resize = () => {
      width = window.innerWidth;
      height = window.innerHeight;
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.max(1, Math.floor(width * dpr));
      canvas.height = Math.max(1, Math.floor(height * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();

    const stamps: TrailStamp[] = [];
    let rafId = 0;
    let lastTime = performance.now();
    let lastX = -999;
    let lastY = -999;
    let lastSpawnAt = 0;
    let strokeCounter = 0;

    const drawLoop = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.004, (now - lastTime) * 0.001));
      lastTime = now;

      ctx.clearRect(0, 0, width, height);

      for (let i = stamps.length - 1; i >= 0; i--) {
        const s = stamps[i];
        s.age += dt;
        if (s.age >= s.maxAge) {
          stamps.splice(i, 1);
          continue;
        }

        const progress = s.age / s.maxAge;
        const fade = Math.pow(1 - progress, 1.75);
        const currentR = s.radius * (0.86 + progress * 0.62);
        const alpha = s.alpha * fade;
        if (alpha < 0.005) continue;

        const rgb = s.warm ? "212, 152, 86" : "48, 134, 136";
        const grad = ctx.createRadialGradient(s.x, s.y, 0, s.x, s.y, currentR);
        grad.addColorStop(0, `rgba(${rgb}, ${(alpha * 0.72).toFixed(3)})`);
        grad.addColorStop(0.54, `rgba(${rgb}, ${(alpha * 0.34).toFixed(3)})`);
        grad.addColorStop(1, `rgba(${rgb}, 0)`);

        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(s.x, s.y, currentR, 0, Math.PI * 2);
        ctx.fill();
      }

      // Connect consecutive stamps with a whisper-thin wet ribbon
      if (stamps.length >= 2) {
        ctx.lineCap = "round";
        for (let i = 1; i < stamps.length; i++) {
          const prev = stamps[i - 1];
          const curr = stamps[i];
          const dx = curr.x - prev.x;
          const dy = curr.y - prev.y;
          const dist = Math.hypot(dx, dy);
          if (dist > 64 || dist < 1) continue;
          const life = 1 - curr.age / curr.maxAge;
          const ribbonAlpha = curr.alpha * life * 0.42;
          if (ribbonAlpha < 0.004) continue;
          const rgb = curr.warm ? "214, 158, 92" : "56, 142, 144";
          ctx.strokeStyle = `rgba(${rgb}, ${ribbonAlpha.toFixed(3)})`;
          ctx.lineWidth = Math.max(1.2, curr.radius * 0.38 * life);
          ctx.beginPath();
          ctx.moveTo(prev.x, prev.y);
          ctx.lineTo(curr.x, curr.y);
          ctx.stroke();
        }
      }

      if (stamps.length > 0) {
        rafId = window.requestAnimationFrame(drawLoop);
      } else {
        rafId = 0;
      }
    };

    const ensureLoop = () => {
      if (!rafId) {
        lastTime = performance.now();
        rafId = window.requestAnimationFrame(drawLoop);
      }
    };

    const onPointerMove = (event: PointerEvent) => {
      if (disabledRef.current || document.hidden || event.pointerType !== "mouse") return;
      const target = event.target as HTMLElement | null;
      if (target && typeof target.closest === "function" && target.closest(SUPPRESS_SELECTOR)) {
        lastX = -999;
        lastY = -999;
        return;
      }

      const x = event.clientX;
      const y = event.clientY;
      const now = performance.now();
      const dx = lastX > -500 ? x - lastX : 0;
      const dy = lastY > -500 ? y - lastY : 0;
      const dist = Math.hypot(dx, dy);
      if (dist < 4 && now - lastSpawnAt < 55) return;

      const speed = Math.min(48, dist);
      // Fast motion = sleek thin stroke; slow motion = soft wet watercolor bloom
      const radius = 15.5 - (speed / 48) * 6.5;
      const isNight = phaseRef.current === "night";
      const isWarm =
        toneRef.current === "warm" ||
        phaseRef.current === "dusk" ||
        phaseRef.current === "night"
          ? strokeCounter % 3 !== 0
          : strokeCounter % 4 === 0;
      strokeCounter += 1;

      stamps.push({
        x,
        y,
        radius,
        age: 0,
        maxAge: 0.62,
        alpha: isNight ? 0.16 : 0.21,
        warm: isWarm,
      });

      if (stamps.length > 34) {
        stamps.splice(0, stamps.length - 34);
      }

      lastX = x;
      lastY = y;
      lastSpawnAt = now;
      ensureLoop();
    };

    const onPointerLeave = () => {
      lastX = -999;
      lastY = -999;
    };

    window.addEventListener("pointermove", onPointerMove, { passive: true });
    window.addEventListener("pointerleave", onPointerLeave, { passive: true });
    window.addEventListener("resize", resize, { passive: true });

    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerleave", onPointerLeave);
      window.removeEventListener("resize", resize);
    };
  }, []);

  if (!canRender) return null;
  return <canvas ref={canvasRef} className="lp-brush-trail-canvas" aria-hidden="true" />;
}
