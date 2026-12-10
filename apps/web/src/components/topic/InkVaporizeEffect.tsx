// Author: Antigravity | Date: 2026-12-10 | Tool created by Antigravity
// 念头水墨消融特效（DESIGN.md 第 4.5 节专属预留 · /companion/topic 内在裁判调音台）：
// 当苛责念头被移入屋角收音机或音量拧低至背景音（<= 3 格）时，Canvas 2D 在瞬态窗口内将念头卡片
// 化作细密松烟青瓷微粒轻轻向右上方飘散消融，随后自动卸载保持 0% 空闲开销；
// 完整遵守 prefers-reduced-motion: reduce，高危态禁止挂载。
import { useEffect, useRef, useState } from "react";

interface InkParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  alpha: number;
  delay: number;
  life: number;
  tone: "ink" | "celadon" | "amber";
  wobble: number;
}

export interface InkVaporizeEffectProps {
  triggerSeq: number;
  direction?: "right" | "up";
  disabled?: boolean;
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

export function InkVaporizeEffect({
  triggerSeq,
  direction = "right",
  disabled = false,
}: InkVaporizeEffectProps) {
  const [activeSeq, setActiveSeq] = useState(0);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    if (triggerSeq <= 0 || disabled || prefersReducedMotion()) {
      setActiveSeq(0);
      return;
    }
    setActiveSeq(triggerSeq);
  }, [triggerSeq, disabled]);

  useEffect(() => {
    if (activeSeq === 0) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const rect = canvas.getBoundingClientRect();
    const width = Math.max(180, Math.round(rect.width));
    const height = Math.max(120, Math.round(rect.height));
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = width * dpr;
    canvas.height = height * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const originMinX = direction === "right" ? width * 0.08 : width * 0.52;
    const originSpanX = direction === "right" ? width * 0.36 : width * 0.38;
    const originMinY = height * 0.28;
    const originSpanY = height * 0.44;

    const particles: InkParticle[] = Array.from({ length: 76 }, (_, i) => {
      const seed = (i + 1) * 1.6180339;
      const fracX = (i * 0.371) % 1;
      const fracY = Math.sin(seed * 3.1) * 0.5 + 0.5;
      return {
        x: originMinX + fracX * originSpanX,
        y: originMinY + fracY * originSpanY,
        vx:
          direction === "right"
            ? 1.55 + ((i * 7) % 11) * 0.16
            : Math.sin(seed * 5.7) * 0.9,
        vy:
          direction === "right"
            ? -0.32 + Math.cos(seed * 4.2) * 0.55
            : -(0.85 + ((i * 5) % 9) * 0.14),
        size: 1.35 + (i % 5) * 0.52,
        alpha: 0.38 + (i % 4) * 0.11,
        delay: (i % 10) * 24,
        life: 620 + (i % 6) * 72,
        tone: i % 5 === 0 ? "amber" : i % 3 === 0 ? "ink" : "celadon",
        wobble: seed * 2.4,
      };
    });

    const start = performance.now();
    const totalDuration = 1080;
    let rafId = 0;

    const renderFrame = (now: number) => {
      const elapsed = now - start;
      ctx.clearRect(0, 0, width, height);

      if (elapsed >= totalDuration) {
        setActiveSeq(0);
        return;
      }

      for (let i = 0; i < particles.length; i += 1) {
        const p = particles[i];
        const localT = elapsed - p.delay;
        if (localT <= 0 || localT >= p.life) continue;
        const progress = localT / p.life;
        const eased = 1 - Math.pow(1 - progress, 2.4);

        const px = p.x + p.vx * eased * 92 + Math.sin(progress * 5.2 + p.wobble) * 5.5;
        const py = p.y + p.vy * eased * 54 - progress * 14;
        const fade = progress < 0.18 ? progress / 0.18 : 1 - (progress - 0.18) / 0.82;
        const radius = p.size * (0.85 + progress * 1.15);
        const alpha = Math.max(0, p.alpha * fade);

        const rgb =
          p.tone === "ink"
            ? "23, 60, 67"
            : p.tone === "amber"
              ? "198, 146, 84"
              : "46, 128, 134";

        const grad = ctx.createRadialGradient(px, py, 0, px, py, radius * 1.75);
        grad.addColorStop(0, `rgba(${rgb}, ${alpha.toFixed(3)})`);
        grad.addColorStop(0.55, `rgba(${rgb}, ${(alpha * 0.38).toFixed(3)})`);
        grad.addColorStop(1, `rgba(${rgb}, 0)`);

        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(px, py, radius * 1.75, 0, Math.PI * 2);
        ctx.fill();
      }

      rafId = window.requestAnimationFrame(renderFrame);
    };

    rafId = window.requestAnimationFrame(renderFrame);

    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [activeSeq, direction]);

  if (activeSeq === 0) return null;

  return <canvas ref={canvasRef} className="cp-ink-vaporize-canvas" aria-hidden="true" />;
}
