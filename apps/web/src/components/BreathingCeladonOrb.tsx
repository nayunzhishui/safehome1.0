// Author: Antigravity | Date: 2026-12-10 | Tool created by Antigravity
// 多层水墨流光青瓷呼吸光环（Pass 2 精雕版 · 3 秒急救 60 秒降温节拍）：
// 包含柔和径向晨光射线 + 3 层流动水墨波纹环 + 48 颗金青律动呼吸微粒 + 温润瓷白中心核。
// 随 4s 吸气扩张 / 4s 轻停澄明 / 6s 慢呼收拢，零第三方依赖，严格兼容 prefers-reduced-motion。
import { useEffect, useRef } from "react";

export type BreathOrbStage = "inhale" | "hold" | "exhale";

export interface BreathingCeladonOrbProps {
  stage: BreathOrbStage;
  label: string;
  running: boolean;
  compact?: boolean;
  cueText?: string;
}

const STAGE_CUE: Record<BreathOrbStage, string> = {
  inhale: "缓缓吸入",
  hold: "轻停一拍",
  exhale: "把气吐长",
};

interface OrbParticle {
  angle: number;
  baseRadius: number;
  speed: number;
  size: number;
  alpha: number;
  palette: "celadon" | "amber" | "pearl";
  phase: number;
}

function drawOrganicInkRing(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number,
  amp: number,
  t: number,
  seed: number,
  fillStyle: string | CanvasGradient,
  strokeStyle?: string,
) {
  const steps = 64;
  ctx.beginPath();
  for (let i = 0; i <= steps; i++) {
    const a = (i / steps) * Math.PI * 2;
    const wave =
      Math.sin(a * 3 + t * 0.9 + seed) * amp +
      Math.cos(a * 5 - t * 0.65 + seed * 1.7) * (amp * 0.55);
    const r = radius + wave;
    const x = cx + Math.cos(a) * r;
    const y = cy + Math.sin(a) * r;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
  ctx.fillStyle = fillStyle;
  ctx.fill();
  if (strokeStyle) {
    ctx.strokeStyle = strokeStyle;
    ctx.lineWidth = 1.15;
    ctx.stroke();
  }
}

export function BreathingCeladonOrb({
  stage,
  label,
  running,
  compact = false,
  cueText,
}: BreathingCeladonOrbProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stageRef = useRef<BreathOrbStage>(stage);
  const runningRef = useRef<boolean>(running);

  useEffect(() => {
    stageRef.current = stage;
  }, [stage]);

  useEffect(() => {
    runningRef.current = running;
  }, [running]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const reducedMotion =
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    const size = 224;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = size * dpr;
    canvas.height = size * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const cx = size / 2;
    const cy = size / 2;

    const particles: OrbParticle[] = Array.from({ length: 48 }, (_, idx) => ({
      angle: (idx / 48) * Math.PI * 2 + (idx % 5) * 0.09,
      baseRadius: 48 + (idx % 7) * 6.4,
      speed: (idx % 2 === 0 ? 1 : -1) * (0.14 + (idx % 5) * 0.042),
      size: 1.35 + (idx % 4) * 0.52,
      alpha: 0.28 + (idx % 5) * 0.11,
      palette: idx % 5 === 0 ? "amber" : idx % 5 === 3 ? "pearl" : "celadon",
      phase: idx * 0.73,
    }));

    let expansion = 0.56;
    let rafId = 0;
    const startTime = performance.now();

    const draw = (now: number, staticFrame = false) => {
      const t = staticFrame ? 2.6 : (now - startTime) * 0.001;
      const curStage = stageRef.current;
      const targetExpansion = curStage === "inhale" ? 1.0 : curStage === "hold" ? 0.96 : 0.22;
      const easeRate = curStage === "exhale" ? 0.017 : curStage === "inhale" ? 0.026 : 0.032;

      if (staticFrame) {
        expansion = 0.76;
      } else if (runningRef.current) {
        expansion += (targetExpansion - expansion) * easeRate;
      }

      ctx.clearRect(0, 0, size, size);

      // 1. Soft rotating radial sunlit rays behind the orb
      const rayCount = 12;
      const raySpin = staticFrame ? 0.2 : t * 0.09;
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(raySpin);
      for (let i = 0; i < rayCount; i++) {
        const a = (i / rayCount) * Math.PI * 2;
        const rayLen = 68 + expansion * 38;
        const rayGrad = ctx.createLinearGradient(0, 0, Math.cos(a) * rayLen, Math.sin(a) * rayLen);
        const alpha = (0.08 + expansion * 0.11).toFixed(3);
        rayGrad.addColorStop(0, `rgba(245, 214, 168, ${alpha})`);
        rayGrad.addColorStop(0.55, `rgba(176, 222, 214, ${(Number(alpha) * 0.75).toFixed(3)})`);
        rayGrad.addColorStop(1, "rgba(176, 222, 214, 0)");
        ctx.fillStyle = rayGrad;
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.arc(0, 0, rayLen, a - 0.11, a + 0.11);
        ctx.closePath();
        ctx.fill();
      }
      ctx.restore();

      // 2. Three layered organic fluid watercolor rings
      const outerR = 62 + expansion * 37;
      const outerGrad = ctx.createRadialGradient(cx, cy, 16, cx, cy, outerR + 8);
      outerGrad.addColorStop(0, "rgba(170, 220, 212, 0.48)");
      outerGrad.addColorStop(0.55, "rgba(206, 234, 228, 0.30)");
      outerGrad.addColorStop(0.84, "rgba(245, 216, 174, 0.24)");
      outerGrad.addColorStop(1, "rgba(245, 216, 174, 0)");
      drawOrganicInkRing(ctx, cx, cy, outerR, staticFrame ? 2 : 3.2 + expansion * 2.4, t, 0.4, outerGrad);

      const midR = 52 + expansion * 26;
      const midGrad = ctx.createRadialGradient(cx - 12, cy - 12, 8, cx, cy, midR + 6);
      midGrad.addColorStop(0, "rgba(247, 232, 212, 0.34)");
      midGrad.addColorStop(0.62, "rgba(148, 208, 200, 0.28)");
      midGrad.addColorStop(1, "rgba(148, 208, 200, 0.04)");
      drawOrganicInkRing(
        ctx,
        cx,
        cy,
        midR,
        staticFrame ? 1.5 : 2.4 + expansion * 1.8,
        -t * 0.85,
        2.1,
        midGrad,
        `rgba(35, 102, 110, ${(0.18 + expansion * 0.22).toFixed(3)})`,
      );

      // Delicate luminous golden-celadon ripple orbit
      const orbitR = 46 + expansion * 22;
      ctx.strokeStyle = `rgba(206, 152, 86, ${(0.18 + expansion * 0.24).toFixed(3)})`;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(cx, cy, orbitR, 0, Math.PI * 2);
      ctx.stroke();

      // 3. 48 rhythmic breathing particles
      for (let i = 0; i < particles.length; i++) {
        const p = particles[i];
        const a = p.angle + (runningRef.current && !staticFrame ? t * p.speed : 0);
        const radialOffset = (expansion - 0.42) * 28;
        const wobble = staticFrame ? 0 : Math.sin(t * 1.3 + p.phase) * 2.8;
        const r = Math.max(38, p.baseRadius + radialOffset + wobble);
        const px = cx + Math.cos(a) * r;
        const py = cy + Math.sin(a) * r;

        const rgb =
          p.palette === "amber"
            ? "218, 154, 82"
            : p.palette === "pearl"
              ? "255, 250, 240"
              : "38, 128, 132";
        const twinkle = staticFrame ? 0.9 : 0.65 + 0.35 * Math.sin(t * 1.8 + p.phase);
        const alpha = Math.min(0.95, p.alpha * twinkle * (0.65 + expansion * 0.45));

        const pGrad = ctx.createRadialGradient(px, py, 0, px, py, p.size * 3.0);
        pGrad.addColorStop(0, `rgba(255, 253, 248, ${(alpha * 0.9).toFixed(3)})`);
        pGrad.addColorStop(0.4, `rgba(${rgb}, ${alpha.toFixed(3)})`);
        pGrad.addColorStop(1, `rgba(${rgb}, 0)`);
        ctx.fillStyle = pGrad;
        ctx.beginPath();
        ctx.arc(px, py, p.size * 3.0, 0, Math.PI * 2);
        ctx.fill();
      }

      // 4. Translucent warm porcelain core with specular highlight
      const coreR = 40 + expansion * 15;
      const coreGrad = ctx.createRadialGradient(cx - 10, cy - 12, 4, cx, cy, coreR);
      coreGrad.addColorStop(0, "rgba(255, 253, 249, 0.98)");
      coreGrad.addColorStop(0.68, "rgba(232, 245, 242, 0.94)");
      coreGrad.addColorStop(1, "rgba(196, 228, 222, 0.90)");
      ctx.fillStyle = coreGrad;
      ctx.beginPath();
      ctx.arc(cx, cy, coreR, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = `rgba(35, 102, 110, ${(0.38 + expansion * 0.24).toFixed(3)})`;
      ctx.lineWidth = 1.6;
      ctx.stroke();
    };

    if (reducedMotion) {
      draw(performance.now(), true);
    } else {
      const loop = (now: number) => {
        draw(now, false);
        rafId = window.requestAnimationFrame(loop);
      };
      rafId = window.requestAnimationFrame(loop);
    }

    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, []);

  return (
    <div
      className={`cp-breath-orb is-${stage}${running ? "" : " is-paused"}${compact ? " cp-breath-orb--compact" : ""}`}
      aria-live="polite"
    >
      <canvas ref={canvasRef} className="cp-breath-orb-canvas" aria-hidden="true" />
      <div className="cp-breath-orb-center">
        <span className="cp-breath-orb-label">{label}</span>
        <span className="cp-breath-orb-cue">{cueText || (running ? STAGE_CUE[stage] : "已暂停")}</span>
      </div>
    </div>
  );
}
