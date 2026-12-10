// Author: Antigravity | Date: 2026-12-10 | Tool created by Antigravity
// 第二屏 Sticky 三步画幅的实时交互光效层（Canvas 2D · 零依赖）：
// Step 0（停住）：青瓷水波涟漪 + 悬停/点击实时荡开水纹 + 轻浮水露微粒
// Step 1（松开）：暖琥珀与青瓷弧线律动微粒流（轻柔追随光标形成调音光带）
// Step 2（修复）：半掩木门暖金斜射晨光与缓慢升腾的萤火/花尘微光
// 离屏/后台自动暂停，严格遵守 prefers-reduced-motion。
import { useEffect, useRef } from "react";

export interface StoryStageCanvasProps {
  activeStep: number;
  pointerNorm: { x: number; y: number; active: boolean };
  rippleSignal: { x: number; y: number; seq: number };
}

interface WaterRipple {
  x: number;
  y: number;
  r: number;
  maxR: number;
  alpha: number;
  warm: boolean;
}

interface StageSpark {
  angle: number;
  orbitR: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  phase: number;
  warm: boolean;
}

export function StoryStageCanvas({
  activeStep,
  pointerNorm,
  rippleSignal,
}: StoryStageCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stepRef = useRef(activeStep);
  const pointerRef = useRef(pointerNorm);
  const ripplesRef = useRef<WaterRipple[]>([]);
  const lastSeqRef = useRef(rippleSignal.seq);

  useEffect(() => {
    stepRef.current = activeStep;
  }, [activeStep]);

  useEffect(() => {
    pointerRef.current = pointerNorm;
  }, [pointerNorm]);

  useEffect(() => {
    if (rippleSignal.seq !== lastSeqRef.current) {
      lastSeqRef.current = rippleSignal.seq;
      const canvas = canvasRef.current;
      if (canvas) {
        const rect = canvas.getBoundingClientRect();
        ripplesRef.current.push({
          x: rippleSignal.x * Math.max(rect.width, 1),
          y: rippleSignal.y * Math.max(rect.height, 1),
          r: 8,
          maxR: Math.max(rect.width, rect.height) * 0.42,
          alpha: 0.56,
          warm: stepRef.current !== 0,
        });
      }
    }
  }, [rippleSignal]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const reducedMotion =
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    let width = Math.max(canvas.clientWidth, 320);
    let height = Math.max(canvas.clientHeight, 210);
    let dpr = Math.min(window.devicePixelRatio || 1, 2);

    const sparks: StageSpark[] = Array.from({ length: 34 }, (_, i) => {
      const seed = (i + 1) * 1.6180339;
      return {
        angle: (i / 34) * Math.PI * 2,
        orbitR: 0.18 + (i % 7) * 0.045,
        x: (Math.sin(seed * 9.3) * 0.5 + 0.5),
        y: (Math.cos(seed * 6.7) * 0.5 + 0.5),
        vx: (((i * 17) % 9) - 4) * 0.00022,
        vy: -(0.00055 + (i % 6) * 0.00018),
        size: 1.6 + (i % 4) * 0.65,
        phase: seed * 2.7,
        warm: i % 2 === 0,
      };
    });

    const resize = () => {
      width = Math.max(canvas.clientWidth, 320);
      height = Math.max(canvas.clientHeight, 210);
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    resize();

    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
      resizeObserver = new ResizeObserver(() => resize());
      resizeObserver.observe(canvas);
    }

    let isVisible = true;
    let isDocHidden = typeof document !== "undefined" && document.hidden;
    let io: IntersectionObserver | null = null;
    if (typeof IntersectionObserver !== "undefined") {
      io = new IntersectionObserver(
        (entries) => {
          isVisible = entries.some((e) => e.isIntersecting);
        },
        { threshold: 0.01 },
      );
      io.observe(canvas);
    }

    const onVis = () => {
      isDocHidden = document.hidden;
    };
    document.addEventListener("visibilitychange", onVis);

    let lastAmbientRipple = 0;
    let lastPointerRipple = 0;
    let rafId = 0;
    const startTime = performance.now();

    const draw = (now: number, staticFrame = false) => {
      const t = staticFrame ? 3.2 : (now - startTime) * 0.001;
      const step = stepRef.current;
      const ptr = pointerRef.current;
      const ripples = ripplesRef.current;

      ctx.clearRect(0, 0, width, height);

      const cx = width * 0.52;
      const cy = height * 0.54;

      // Ambient periodic water ripples on Step 0 + pointer ripples on hover
      if (!staticFrame) {
        if (step === 0 && now - lastAmbientRipple > 1850 && ripples.length < 8) {
          lastAmbientRipple = now;
          ripples.push({
            x: width * 0.62,
            y: height * 0.58,
            r: 10,
            maxR: Math.min(width, height) * 0.56,
            alpha: 0.42,
            warm: false,
          });
        }
        if (ptr.active && now - lastPointerRipple > 240 && ripples.length < 10) {
          lastPointerRipple = now;
          ripples.push({
            x: ptr.x * width,
            y: ptr.y * height,
            r: 6,
            maxR: 68,
            alpha: 0.34,
            warm: step !== 0,
          });
        }
      }

      // Draw expanding organic watercolor ripples
      for (let i = ripples.length - 1; i >= 0; i--) {
        const rp = ripples[i];
        if (!staticFrame) {
          rp.r += 1.15;
          rp.alpha *= 0.968;
          if (rp.r >= rp.maxR || rp.alpha < 0.015) {
            ripples.splice(i, 1);
            continue;
          }
        }
        const rgb = rp.warm ? "218, 156, 86" : "42, 134, 138";
        ctx.strokeStyle = `rgba(${rgb}, ${rp.alpha.toFixed(3)})`;
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.ellipse(rp.x, rp.y, rp.r, rp.r * 0.68, 0, 0, Math.PI * 2);
        ctx.stroke();
      }

      // Step 2: soft golden doorway sunlight beam across stage
      if (step === 2) {
        const beamGrad = ctx.createLinearGradient(width * 0.78, 0, width * 0.24, height);
        beamGrad.addColorStop(0, "rgba(255, 240, 206, 0.34)");
        beamGrad.addColorStop(0.5, "rgba(244, 204, 152, 0.16)");
        beamGrad.addColorStop(1, "rgba(244, 204, 152, 0)");
        ctx.fillStyle = beamGrad;
        ctx.beginPath();
        ctx.moveTo(width * 0.56, 0);
        ctx.lineTo(width, 0);
        ctx.lineTo(width * 0.68, height);
        ctx.lineTo(width * 0.18, height);
        ctx.closePath();
        ctx.fill();
      }

      // Step-specific organic particles
      for (let i = 0; i < sparks.length; i++) {
        const s = sparks[i];
        let px: number;
        let py: number;

        if (step === 1) {
          // Orbital flowing golden-celadon tuning sparks
          const a = s.angle + (staticFrame ? 0 : t * (0.28 + (i % 4) * 0.06) * (i % 2 === 0 ? 1 : -1));
          const rx = width * s.orbitR * 1.15;
          const ry = height * s.orbitR * 0.88;
          const anchorX = ptr.active ? cx + (ptr.x * width - cx) * 0.26 : cx;
          const anchorY = ptr.active ? cy + (ptr.y * height - cy) * 0.26 : cy;
          px = anchorX + Math.cos(a) * rx;
          py = anchorY + Math.sin(a) * ry;
        } else {
          if (!staticFrame) {
            s.y += s.vy * (step === 2 ? 1.25 : 0.85);
            s.x += s.vx + Math.sin(t * 0.8 + s.phase) * 0.00055;
            if (s.y < -0.05) s.y = 1.05;
            if (s.x < -0.05) s.x = 1.05;
            if (s.x > 1.05) s.x = -0.05;
          }
          px = s.x * width;
          py = s.y * height;

          if (ptr.active && !staticFrame) {
            const dx = px - ptr.x * width;
            const dy = py - ptr.y * height;
            const d = Math.hypot(dx, dy);
            if (d < 110 && d > 1) {
              px += (dx / d) * (1 - d / 110) * 14;
              py += (dy / d) * (1 - d / 110) * 14;
            }
          }
        }

        const pulse = staticFrame ? 0.85 : 0.58 + 0.42 * Math.sin(t * 1.6 + s.phase);
        const alpha = (step === 0 ? 0.36 : 0.48) * pulse;
        const useWarm = step === 2 ? true : step === 0 ? false : s.warm;
        const rgb = useWarm ? "222, 158, 84" : "46, 144, 144";

        const g = ctx.createRadialGradient(px, py, 0, px, py, s.size * 3.1);
        g.addColorStop(0, `rgba(255, 252, 245, ${(alpha * 0.92).toFixed(3)})`);
        g.addColorStop(0.38, `rgba(${rgb}, ${alpha.toFixed(3)})`);
        g.addColorStop(1, `rgba(${rgb}, 0)`);
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(px, py, s.size * 3.1, 0, Math.PI * 2);
        ctx.fill();
      }
    };

    if (reducedMotion) {
      draw(performance.now(), true);
    } else {
      const loop = (now: number) => {
        if (isVisible && !isDocHidden) {
          draw(now, false);
        }
        rafId = window.requestAnimationFrame(loop);
      };
      rafId = window.requestAnimationFrame(loop);
    }

    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      document.removeEventListener("visibilitychange", onVis);
      resizeObserver?.disconnect();
      io?.disconnect();
    };
  }, []);

  return <canvas ref={canvasRef} className="lp-story-fx-canvas" aria-hidden="true" />;
}
