// Author: Antigravity | Date: 2026-12-15 | Tool created by Antigravity
// SafeHome 宣纸墨韵 × 青瓷微光 共享本地触感交互基元（Web 2C 工坊复用）
// 临床安全红线：当 quietSafetyMode 为真、当前张力 >= 8 或开启 prefers-reduced-motion 时，
// 立即同步关闭粒子、墨晕、印章压印与动态波纹，零空闲 CPU 占用。

import React, {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from "react";

export interface QuietSafetyMotionState {
  motionAllowed: boolean;
  isQuietLocked: boolean;
}

export function shouldLockQuietMotion(
  quietSafetyMode: boolean,
  currentTension?: number | null,
  reducedMotion = false,
): boolean {
  const tensionLocked =
    typeof currentTension === "number" &&
    Number.isFinite(currentTension) &&
    currentTension >= 8;
  return Boolean(quietSafetyMode) || tensionLocked || Boolean(reducedMotion);
}

function readPrefersReducedMotion(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return false;
  }
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/**
 * 同步响应静音安全模式、实时张力滑块 (>= 8) 与系统减少动态偏好。
 * 张力在本地由 7 滑至 8 或由 8 退回 7 时，同一渲染帧立即生效，无异步延迟。
 */
export function useQuietSafetyMotion(
  quietSafetyMode: boolean,
  currentTension?: number | null,
): QuietSafetyMotionState {
  const [reducedMotion, setReducedMotion] = useState<boolean>(readPrefersReducedMotion);

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
      return undefined;
    }
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const sync = () => setReducedMotion(mq.matches);
    sync();

    if (typeof mq.addEventListener === "function") {
      mq.addEventListener("change", sync);
      return () => mq.removeEventListener("change", sync);
    }
    mq.addListener(sync);
    return () => mq.removeListener(sync);
  }, []);

  const isQuietLocked = shouldLockQuietMotion(
    quietSafetyMode,
    currentTension,
    reducedMotion,
  );
  return {
    motionAllowed: !isQuietLocked,
    isQuietLocked,
  };
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.max(min, Math.min(max, value));
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function easeOutCubic(t: number): number {
  const inv = 1 - clamp(t, 0, 1);
  return 1 - inv * inv * inv;
}

/* ==========================================================================
   1. InkParticleCanvas: 本地 Canvas 2D 松烟墨韵与青瓷/暖金微粒叠加层
   ========================================================================== */

export type InkParticleKind = "ink-bloom" | "celadon-spark" | "warm-seal" | "mist-clear";

export interface InkParticleOrigin {
  x: number;
  y: number;
}

export interface InkParticleTriggerOptions {
  kind?: InkParticleKind;
  origin?: InkParticleOrigin | null;
}

export interface InkParticleCanvasHandle {
  trigger: (opts?: InkParticleTriggerOptions) => void;
  clear: () => void;
}

export interface InkParticleCanvasProps {
  burstId?: number | string | null;
  triggerKey?: number | string | null;
  kind?: InkParticleKind;
  origin?: InkParticleOrigin | null;
  quietSafetyMode?: boolean;
  currentTension?: number | null;
  isQuietLocked?: boolean;
  className?: string;
}

interface DustMote {
  angle: number;
  speed: number;
  lift: number;
  driftX: number;
  size: number;
  maxAlpha: number;
  delayMs: number;
  lifeMs: number;
  wobblePhase: number;
  wobbleAmp: number;
  rgb: string;
  halo: boolean;
}

interface ActiveInkBurst {
  kind: InkParticleKind;
  originX: number;
  originY: number;
  startAt: number;
  durationMs: number;
  ringRgb: string;
  ringMaxRadius: number;
  ringMaxAlpha: number;
  motes: DustMote[];
}

const RGB_PINE_INK = "23, 60, 67";
const RGB_CELADON = "35, 102, 110";
const RGB_CELADON_LIGHT = "78, 140, 142";
const RGB_WARM_GOLD = "194, 142, 91";
const RGB_VERMILION = "154, 62, 46";

function createInkBurst(
  kind: InkParticleKind,
  origin: InkParticleOrigin | null | undefined,
  now: number,
  seedOffset: number,
): ActiveInkBurst {
  const ox = clamp(origin?.x ?? 0.5, 0.05, 0.95);
  const oy = clamp(origin?.y ?? 0.5, 0.05, 0.95);

  const count =
    kind === "mist-clear" ? 26 : kind === "celadon-spark" ? 24 : kind === "warm-seal" ? 20 : 22;
  const durationMs =
    kind === "warm-seal" ? 960 : kind === "ink-bloom" ? 1120 : kind === "celadon-spark" ? 1180 : 1240;

  const ringRgb =
    kind === "warm-seal"
      ? RGB_VERMILION
      : kind === "celadon-spark"
        ? RGB_CELADON_LIGHT
        : kind === "mist-clear"
          ? RGB_CELADON
          : RGB_PINE_INK;

  const ringMaxRadius = kind === "warm-seal" ? 42 : kind === "mist-clear" ? 76 : 64;
  const ringMaxAlpha = kind === "warm-seal" ? 0.16 : 0.12;

  const motes: DustMote[] = [];
  for (let i = 0; i < count; i += 1) {
    const idx = i + seedOffset * 13;
    const golden = ((idx + 1) * 0.6180339887) % 1;
    const spread = ((idx * 0.371 + 0.19) % 1);
    const tau = Math.PI * 2;

    let angle = golden * tau;
    let speed = 26 + spread * 46;
    let lift = -(8 + (i % 5) * 4.5);
    let driftX = 0;
    let size = 1.6 + (i % 4) * 0.65;
    let maxAlpha = 0.28 + (i % 4) * 0.06;
    let delayMs = (i % 6) * 26;
    let lifeMs = durationMs - delayMs - 60;
    let rgb = RGB_CELADON;
    let halo = i % 3 === 0;

    if (kind === "ink-bloom") {
      rgb = i % 5 === 0 ? RGB_WARM_GOLD : i % 2 === 0 ? RGB_PINE_INK : RGB_CELADON;
      speed = 22 + spread * 44;
      size = 1.8 + (i % 5) * 0.72;
      maxAlpha = 0.24 + (i % 4) * 0.055;
      halo = i % 2 === 0;
    } else if (kind === "celadon-spark") {
      angle = -Math.PI / 2 + (golden - 0.5) * Math.PI * 1.15;
      speed = 24 + spread * 42;
      lift = -(16 + (i % 5) * 5.2);
      size = 1.35 + (i % 4) * 0.55;
      maxAlpha = 0.32 + (i % 4) * 0.06;
      rgb = i % 4 === 0 ? RGB_WARM_GOLD : i % 2 === 0 ? RGB_CELADON_LIGHT : RGB_CELADON;
      halo = true;
    } else if (kind === "warm-seal") {
      speed = 16 + spread * 30;
      lift = -(4 + (i % 4) * 2.8);
      size = 1.45 + (i % 4) * 0.52;
      maxAlpha = 0.28 + (i % 3) * 0.07;
      delayMs = (i % 5) * 18;
      lifeMs = durationMs - delayMs - 40;
      rgb = i % 3 === 0 ? RGB_VERMILION : i % 3 === 1 ? RGB_WARM_GOLD : RGB_PINE_INK;
      halo = i % 3 === 1;
    } else if (kind === "mist-clear") {
      const side = i % 2 === 0 ? 1 : -1;
      angle = side > 0 ? (golden - 0.5) * 0.9 : Math.PI + (golden - 0.5) * 0.9;
      speed = 38 + spread * 54;
      driftX = side * (16 + spread * 24);
      lift = -(10 + (i % 5) * 3.5);
      size = 2.0 + (i % 4) * 0.75;
      maxAlpha = 0.22 + (i % 4) * 0.045;
      rgb = i % 5 === 0 ? RGB_WARM_GOLD : i % 2 === 0 ? RGB_CELADON_LIGHT : RGB_PINE_INK;
      halo = true;
    }

    motes.push({
      angle,
      speed,
      lift,
      driftX,
      size,
      maxAlpha,
      delayMs,
      lifeMs: Math.max(420, lifeMs),
      wobblePhase: golden * tau * 2,
      wobbleAmp: 2.5 + (i % 4) * 1.4,
      rgb,
      halo,
    });
  }

  return {
    kind,
    originX: ox,
    originY: oy,
    startAt: now,
    durationMs,
    ringRgb,
    ringMaxRadius,
    ringMaxAlpha,
    motes,
  };
}

function isTruthyTriggerKey(value: number | string | null | undefined): boolean {
  if (value === null || value === undefined || value === "") return false;
  if (typeof value === "number") return Number.isFinite(value) && value > 0;
  return true;
}

export const InkParticleCanvas = forwardRef<InkParticleCanvasHandle, InkParticleCanvasProps>(
  function InkParticleCanvas(
    {
      burstId,
      triggerKey,
      kind = "ink-bloom",
      origin,
      quietSafetyMode = false,
      currentTension,
      isQuietLocked: isQuietLockedProp = false,
      className,
    },
    ref,
  ) {
    const safety = useQuietSafetyMotion(
      Boolean(quietSafetyMode || isQuietLockedProp),
      currentTension,
    );
    const locked = safety.isQuietLocked;

    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    const burstsRef = useRef<ActiveInkBurst[]>([]);
    const rafIdRef = useRef<number>(0);
    const isIntersectingRef = useRef<boolean>(true);
    const seedCounterRef = useRef<number>(1);
    const lastKeyRef = useRef<number | string | null | undefined>(undefined);
    const lastPaintRef = useRef<number>(0);
    const sizeRef = useRef<{ width: number; height: number }>({ width: 0, height: 0 });
    const lockedRef = useRef<boolean>(locked);
    lockedRef.current = locked;

    const measureCanvas = useCallback(() => {
      const canvas = canvasRef.current;
      if (!canvas) return sizeRef.current;
      const rect = canvas.getBoundingClientRect();
      const width = Math.max(1, Math.round(rect.width));
      const height = Math.max(1, Math.round(rect.height));
      sizeRef.current = { width, height };
      return sizeRef.current;
    }, []);

    const stopLoop = useCallback((clearPixels: boolean) => {
      if (rafIdRef.current) {
        window.cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = 0;
      }
      lastPaintRef.current = 0;
      if (clearPixels) {
        burstsRef.current = [];
        const canvas = canvasRef.current;
        if (canvas) {
          const ctx = canvas.getContext("2d");
          if (ctx) {
            ctx.setTransform(1, 0, 0, 1, 0, 0);
            ctx.clearRect(0, 0, canvas.width, canvas.height);
          }
        }
      }
    }, []);

    const paintFrame = useCallback((now: number) => {
      rafIdRef.current = 0;
      if (
        lockedRef.current ||
        !isIntersectingRef.current ||
        (typeof document !== "undefined" && document.visibilityState === "hidden")
      ) {
        return;
      }

      const canvas = canvasRef.current;
      if (!canvas) {
        burstsRef.current = [];
        return;
      }

      // Snappy ~60fps during initial burst launch (<= 260ms), smoothly throttled to ~30fps (~33ms) during gentle fade tail.
      let hasFreshLaunch = false;
      for (let b = 0; b < burstsRef.current.length; b += 1) {
        const elapsed = now - burstsRef.current[b].startAt;
        if (elapsed >= 0 && elapsed < 260) {
          hasFreshLaunch = true;
          break;
        }
      }
      const minFrameDeltaMs = hasFreshLaunch ? 16 : 33;
      if (lastPaintRef.current > 0 && now - lastPaintRef.current < minFrameDeltaMs) {
        if (burstsRef.current.length > 0) {
          rafIdRef.current = window.requestAnimationFrame(paintFrame);
        }
        return;
      }
      lastPaintRef.current = now;

      const ctx = canvas.getContext("2d");
      if (!ctx) {
        burstsRef.current = [];
        return;
      }

      let { width, height } = sizeRef.current;
      if (width <= 1 || height <= 1) {
        const measured = measureCanvas();
        width = measured.width;
        height = measured.height;
      }
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const pixelW = Math.round(width * dpr);
      const pixelH = Math.round(height * dpr);
      if (canvas.width !== pixelW || canvas.height !== pixelH) {
        canvas.width = pixelW;
        canvas.height = pixelH;
      }

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);

      const remaining: ActiveInkBurst[] = [];
      for (let b = 0; b < burstsRef.current.length; b += 1) {
        const burst = burstsRef.current[b];
        const elapsed = now - burst.startAt;
        if (elapsed < 0 || elapsed >= burst.durationMs) {
          continue;
        }
        remaining.push(burst);

        const cx = burst.originX * width;
        const cy = burst.originY * height;
        const overallT = clamp(elapsed / burst.durationMs, 0, 1);

        // 底层宣纸水墨渗化微晕
        if (overallT < 0.82) {
          const ringT = clamp(overallT / 0.82, 0, 1);
          const ringEase = easeOutCubic(ringT);
          const r = Math.max(6, 10 + ringEase * burst.ringMaxRadius);
          const ringAlpha =
            burst.ringMaxAlpha * (ringT < 0.2 ? ringT / 0.2 : 1 - (ringT - 0.2) / 0.8);

          if (ringAlpha > 0.004) {
            if (burst.kind === "warm-seal") {
              ctx.save();
              ctx.strokeStyle = `rgba(${burst.ringRgb}, ${(ringAlpha * 1.45).toFixed(3)})`;
              ctx.lineWidth = Math.max(1, 2.2 - ringEase * 1.1);
              ctx.beginPath();
              ctx.arc(cx, cy, r * 0.72, 0, Math.PI * 2);
              ctx.stroke();
              ctx.restore();
            } else {
              const grad = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
              grad.addColorStop(0, `rgba(${burst.ringRgb}, ${(ringAlpha * 0.85).toFixed(3)})`);
              grad.addColorStop(0.55, `rgba(${burst.ringRgb}, ${(ringAlpha * 0.36).toFixed(3)})`);
              grad.addColorStop(1, `rgba(${burst.ringRgb}, 0)`);
              ctx.fillStyle = grad;
              ctx.beginPath();
              ctx.arc(cx, cy, r, 0, Math.PI * 2);
              ctx.fill();
            }
          }
        }

        // 松烟墨点与青瓷暖金微粒
        for (let i = 0; i < burst.motes.length; i += 1) {
          const m = burst.motes[i];
          const localElapsed = elapsed - m.delayMs;
          if (localElapsed <= 0 || localElapsed >= m.lifeMs) continue;

          const p = localElapsed / m.lifeMs;
          const eased = easeOutCubic(p);
          const fadeIn = p < 0.16 ? p / 0.16 : 1;
          const fadeOut = p > 0.22 ? 1 - (p - 0.22) / 0.78 : 1;
          const alpha = clamp(m.maxAlpha * fadeIn * fadeOut, 0, 1);
          if (alpha <= 0.005) continue;

          const sway = Math.sin(p * Math.PI * 2.2 + m.wobblePhase) * m.wobbleAmp * p;
          const px = cx + Math.cos(m.angle) * m.speed * eased + m.driftX * eased + sway;
          const py = cy + Math.sin(m.angle) * m.speed * eased + m.lift * p;
          const radius = m.size * (0.82 + p * 0.65);

          if (m.halo) {
            const outerR = radius * 2.15;
            const grad = ctx.createRadialGradient(px, py, 0, px, py, outerR);
            grad.addColorStop(0, `rgba(${m.rgb}, ${alpha.toFixed(3)})`);
            grad.addColorStop(0.45, `rgba(${m.rgb}, ${(alpha * 0.42).toFixed(3)})`);
            grad.addColorStop(1, `rgba(${m.rgb}, 0)`);
            ctx.fillStyle = grad;
            ctx.beginPath();
            ctx.arc(px, py, outerR, 0, Math.PI * 2);
            ctx.fill();
          } else {
            ctx.fillStyle = `rgba(${m.rgb}, ${alpha.toFixed(3)})`;
            ctx.beginPath();
            ctx.arc(px, py, radius, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      }

      burstsRef.current = remaining;
      if (remaining.length > 0) {
        rafIdRef.current = window.requestAnimationFrame(paintFrame);
      } else {
        lastPaintRef.current = 0;
        ctx.clearRect(0, 0, width, height);
      }
    }, [measureCanvas]);

    const ensureLoopRunning = useCallback(() => {
      if (
        lockedRef.current ||
        rafIdRef.current !== 0 ||
        burstsRef.current.length === 0 ||
        !isIntersectingRef.current ||
        (typeof document !== "undefined" && document.visibilityState === "hidden")
      ) {
        return;
      }
      rafIdRef.current = window.requestAnimationFrame(paintFrame);
    }, [paintFrame]);

    const triggerBurst = useCallback(
      (opts?: InkParticleTriggerOptions) => {
        if (lockedRef.current) return;
        if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
        if (!isIntersectingRef.current) return;

        measureCanvas();
        lastPaintRef.current = 0;
        const nextKind = opts?.kind ?? kind;
        const nextOrigin = opts?.origin !== undefined ? opts.origin : origin;
        const now = typeof performance !== "undefined" ? performance.now() : Date.now();
        seedCounterRef.current += 1;

        const burst = createInkBurst(nextKind, nextOrigin, now, seedCounterRef.current);
        const kept = burstsRef.current.slice(-2);
        kept.push(burst);
        burstsRef.current = kept;
        ensureLoopRunning();
      },
      [ensureLoopRunning, kind, measureCanvas, origin],
    );

    useImperativeHandle(
      ref,
      () => ({
        trigger: triggerBurst,
        clear: () => stopLoop(true),
      }),
      [stopLoop, triggerBurst],
    );

    // 响应静音/高张力锁：立刻清空画布与停止 RAF
    useEffect(() => {
      if (locked) {
        stopLoop(true);
      }
    }, [locked, stopLoop]);

    // 响应声明式 burstId / triggerKey 变化
    const effectiveKey = triggerKey !== undefined ? triggerKey : burstId;
    useEffect(() => {
      if (effectiveKey === lastKeyRef.current) return;
      lastKeyRef.current = effectiveKey;
      if (!isTruthyTriggerKey(effectiveKey) || locked) return;
      triggerBurst({ kind, origin });
    }, [effectiveKey, kind, locked, origin, triggerBurst]);

    // 监听页面可见性与元素视口交集：不可见时暂停 RAF 保持 0% 空闲开销
    useEffect(() => {
      if (locked) return undefined;

      const onVisibility = () => {
        if (document.visibilityState === "hidden") {
          stopLoop(false);
        } else if (burstsRef.current.length > 0) {
          ensureLoopRunning();
        }
      };

      document.addEventListener("visibilitychange", onVisibility);

      let observer: IntersectionObserver | null = null;
      let resizeObserver: ResizeObserver | null = null;
      const canvas = canvasRef.current;
      if (canvas) {
        measureCanvas();
        if (typeof IntersectionObserver !== "undefined") {
          observer = new IntersectionObserver(
            (entries) => {
              const entry = entries[0];
              const visible = Boolean(entry && entry.isIntersecting);
              isIntersectingRef.current = visible;
              if (!visible) {
                stopLoop(false);
              } else if (burstsRef.current.length > 0) {
                ensureLoopRunning();
              }
            },
            { threshold: 0.01 },
          );
          observer.observe(canvas);
        }
        if (typeof ResizeObserver !== "undefined") {
          resizeObserver = new ResizeObserver((entries) => {
            const box = entries[0]?.contentRect;
            if (box && box.width > 0 && box.height > 0) {
              sizeRef.current = {
                width: Math.max(1, Math.round(box.width)),
                height: Math.max(1, Math.round(box.height)),
              };
            }
          });
          resizeObserver.observe(canvas);
        }
      }

      return () => {
        document.removeEventListener("visibilitychange", onVisibility);
        if (observer) observer.disconnect();
        if (resizeObserver) resizeObserver.disconnect();
        stopLoop(true);
      };
    }, [ensureLoopRunning, locked, measureCanvas, stopLoop]);

    if (locked) {
      return null;
    }

    return (
      <canvas
        ref={canvasRef}
        className={className ? `ink-particle-canvas ${className}` : "ink-particle-canvas"}
        aria-hidden="true"
      />
    );
  },
);

/* ==========================================================================
   2. InkStampSeal: 克制青瓷/朱砂/松烟印章标记（静音态回退为朴素静态文本）
   ========================================================================== */

export type InkStampTone = "celadon" | "vermilion" | "ink";

export interface InkStampSealProps {
  label: string;
  sublabel?: string;
  stamped?: boolean;
  tone?: InkStampTone;
  size?: "sm" | "md";
  quietSafetyMode?: boolean;
  currentTension?: number | null;
  isQuietLocked?: boolean;
  className?: string;
  ariaLabel?: string;
}

export function InkStampSeal({
  label,
  sublabel,
  stamped = true,
  tone = "celadon",
  size = "md",
  quietSafetyMode = false,
  currentTension,
  isQuietLocked: isQuietLockedProp = false,
  className,
  ariaLabel,
}: InkStampSealProps) {
  const { isQuietLocked } = useQuietSafetyMotion(
    Boolean(quietSafetyMode || isQuietLockedProp),
    currentTension,
  );

  const computedAria = ariaLabel || (sublabel ? `${label} ${sublabel}` : label);

  if (isQuietLocked) {
    return (
      <span
        className={className ? `ink-seal-plain ${className}` : "ink-seal-plain"}
        data-quiet-safety="true"
        aria-label={computedAria}
      >
        <span className="ink-seal-plain-label">{label}</span>
        {sublabel ? <span className="ink-seal-plain-sub">{sublabel}</span> : null}
      </span>
    );
  }

  const classes = [
    "ink-seal",
    `ink-seal--${tone}`,
    `ink-seal--${size}`,
    stamped ? "ink-seal--stamped" : "ink-seal--pending",
    className || "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <span className={classes} aria-label={computedAria}>
      <span className="ink-seal-frame">
        <span className="ink-seal-label">{label}</span>
        {sublabel ? <span className="ink-seal-sublabel">{sublabel}</span> : null}
      </span>
    </span>
  );
}

/* ==========================================================================
   3. InkCurtainCompare: 宣纸墨线前后对比拉幕（支持指针拖拽与方向键）
   ========================================================================== */

export interface InkCurtainCompareProps {
  before: React.ReactNode;
  after: React.ReactNode;
  beforeLabel?: string;
  afterLabel?: string;
  initialPosition?: number;
  position?: number;
  onPositionChange?: (pct: number) => void;
  ariaLabel?: string;
  quietSafetyMode?: boolean;
  currentTension?: number | null;
  isQuietLocked?: boolean;
  className?: string;
}

export function InkCurtainCompare({
  before,
  after,
  beforeLabel = "之前",
  afterLabel = "现在",
  initialPosition = 50,
  position,
  onPositionChange,
  ariaLabel = "前后对比拉幕",
  quietSafetyMode = false,
  currentTension,
  isQuietLocked: isQuietLockedProp = false,
  className,
}: InkCurtainCompareProps) {
  const { isQuietLocked } = useQuietSafetyMotion(
    Boolean(quietSafetyMode || isQuietLockedProp),
    currentTension,
  );
  const [internalPct, setInternalPct] = useState<number>(() => clamp(initialPosition, 0, 100));
  const [dragging, setDragging] = useState<boolean>(false);
  const stageRef = useRef<HTMLDivElement | null>(null);

  const isControlled = typeof position === "number" && Number.isFinite(position);
  const pct = clamp(isControlled ? position : internalPct, 0, 100);

  const updatePct = useCallback(
    (next: number) => {
      const clamped = Math.round(clamp(next, 0, 100));
      if (!isControlled) {
        setInternalPct(clamped);
      }
      onPositionChange?.(clamped);
    },
    [isControlled, onPositionChange],
  );

  const pctFromClientX = useCallback((clientX: number): number => {
    const stage = stageRef.current;
    if (!stage) return 50;
    const rect = stage.getBoundingClientRect();
    if (rect.width <= 0) return 50;
    return clamp(((clientX - rect.left) / rect.width) * 100, 0, 100);
  }, []);

  const handlePointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (e.button !== 0 && e.pointerType === "mouse") return;
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);
      setDragging(true);
      updatePct(pctFromClientX(e.clientX));
    },
    [pctFromClientX, updatePct],
  );

  const handlePointerMove = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (!dragging) return;
      updatePct(pctFromClientX(e.clientX));
    },
    [dragging, pctFromClientX, updatePct],
  );

  const handlePointerUp = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    setDragging(false);
  }, []);

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLDivElement>) => {
      const step = e.shiftKey ? 15 : 5;
      if (e.key === "ArrowLeft" || e.key === "ArrowDown") {
        e.preventDefault();
        updatePct(pct - step);
      } else if (e.key === "ArrowRight" || e.key === "ArrowUp") {
        e.preventDefault();
        updatePct(pct + step);
      } else if (e.key === "Home") {
        e.preventDefault();
        updatePct(0);
      } else if (e.key === "End") {
        e.preventDefault();
        updatePct(100);
      }
    },
    [pct, updatePct],
  );

  const rootClasses = [
    "ink-curtain",
    dragging ? "ink-curtain--dragging" : "",
    isQuietLocked ? "ink-curtain--quiet" : "",
    className || "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <div
      className={rootClasses}
      data-quiet-safety={isQuietLocked ? "true" : undefined}
    >
      <div className="ink-curtain-header">
        <button
          type="button"
          className={`ink-curtain-tab${pct >= 62 ? " is-emphasized" : ""}`}
          onClick={() => updatePct(pct >= 80 ? 50 : 86)}
        >
          {beforeLabel}
        </button>
        <span className="ink-curtain-hint">左右拖拉分隔线或使用方向键对比</span>
        <button
          type="button"
          className={`ink-curtain-tab${pct <= 38 ? " is-emphasized" : ""}`}
          onClick={() => updatePct(pct <= 20 ? 50 : 14)}
        >
          {afterLabel}
        </button>
      </div>

      <div ref={stageRef} className="ink-curtain-stage">
        <div className="ink-curtain-layers">
          <div className="ink-curtain-layer ink-curtain-layer--after">{after}</div>
          <div
            className="ink-curtain-layer ink-curtain-layer--before"
            style={{ clipPath: `inset(0 ${100 - pct}% 0 0)` }}
          >
            {before}
          </div>
        </div>

        <div
          className="ink-curtain-divider"
          style={{ left: `clamp(2px, ${pct}%, calc(100% - 2px))` }}
          role="slider"
          tabIndex={0}
          aria-label={ariaLabel}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(pct)}
          aria-valuetext={`${beforeLabel}占 ${Math.round(pct)}%，${afterLabel}占 ${100 - Math.round(pct)}%`}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          onKeyDown={handleKeyDown}
        >
          <span className="ink-curtain-line" aria-hidden="true" />
          <span className="ink-curtain-handle" aria-hidden="true">
            <svg viewBox="0 0 20 20" width="16" height="16" fill="none">
              <path
                d="M7.5 5.5L3.5 10L7.5 14.5M12.5 5.5L16.5 10L12.5 14.5"
                stroke="currentColor"
                strokeWidth="1.6"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </span>
        </div>
      </div>
    </div>
  );
}

/* ==========================================================================
   4. InkBreathWave: 紧绷锯齿波至舒缓青瓷柔波（静音态退为静止细线）
   ========================================================================== */

export interface InkBreathWaveProps {
  calmProgress: number;
  height?: number;
  label?: string;
  animate?: boolean;
  quietSafetyMode?: boolean;
  currentTension?: number | null;
  isQuietLocked?: boolean;
  className?: string;
}

const WAVE_VIEW_WIDTH = 360;

function interpolateWaveColor(calm: number): string {
  const p = clamp(calm, 0, 1);
  // 从克制暖赭 (#8A561C -> 138,86,28) 平滑过渡到青瓷主色 (#23666E -> 35,102,110)
  const r = Math.round(lerp(138, 35, p));
  const g = Math.round(lerp(86, 102, p));
  const b = Math.round(lerp(28, 110, p));
  return `rgb(${r}, ${g}, ${b})`;
}

function buildOrganicWavePath(
  width: number,
  height: number,
  calmProgress: number,
  phase: number,
  echoLayer: boolean,
): string {
  const p = clamp(calmProgress, 0, 1);
  const tense = 1 - p;
  const midY = height / 2;
  const maxAmp = Math.max(6, height * 0.34);
  const amp = lerp(maxAmp * 0.9, maxAmp * 0.36, p) * (echoLayer ? 0.68 : 1);
  const primaryCycles = lerp(5.2, 1.35, p);
  const raggedScale = tense * tense;
  const padX = 10;
  const span = width - padX * 2;
  const steps = 72;
  const phaseOffset = echoLayer ? 1.15 : 0;

  const commands: string[] = [];
  for (let i = 0; i <= steps; i += 1) {
    const u = i / steps;
    const x = padX + u * span;
    const envelope = Math.pow(Math.sin(Math.PI * u), 0.72);
    const base = Math.sin(u * Math.PI * 2 * primaryCycles - phase + phaseOffset);
    const jagA =
      0.42 * raggedScale * Math.sin(u * Math.PI * 2 * 11.5 - phase * 1.85 + phaseOffset);
    const jagB =
      0.18 * raggedScale * Math.sin(u * Math.PI * 2 * 19.3 + phase * 2.4 - phaseOffset);
    const y = midY + (base + jagA + jagB) * amp * envelope;
    commands.push(`${i === 0 ? "M" : "L"}${x.toFixed(1)} ${y.toFixed(2)}`);
  }
  return commands.join(" ");
}

export function InkBreathWave({
  calmProgress,
  height = 56,
  label,
  animate = true,
  quietSafetyMode = false,
  currentTension,
  isQuietLocked: isQuietLockedProp = false,
  className,
}: InkBreathWaveProps) {
  const { isQuietLocked } = useQuietSafetyMotion(
    Boolean(quietSafetyMode || isQuietLockedProp),
    currentTension,
  );
  const clampedProgress = clamp(calmProgress, 0, 1);
  const safeHeight = Math.max(28, Math.round(height));

  const containerRef = useRef<HTMLDivElement | null>(null);
  const primaryPathRef = useRef<SVGPathElement | null>(null);
  const echoPathRef = useRef<SVGPathElement | null>(null);
  const progressRef = useRef<number>(clampedProgress);
  progressRef.current = clampedProgress;
  const phaseRef = useRef<number>(0);

  const staticPrimaryD = useMemo(
    () => buildOrganicWavePath(WAVE_VIEW_WIDTH, safeHeight, clampedProgress, 0, false),
    [clampedProgress, safeHeight],
  );
  const staticEchoD = useMemo(
    () => buildOrganicWavePath(WAVE_VIEW_WIDTH, safeHeight, clampedProgress, 0, true),
    [clampedProgress, safeHeight],
  );
  const strokeColor = useMemo(
    () => interpolateWaveColor(clampedProgress),
    [clampedProgress],
  );

  useEffect(() => {
    if (isQuietLocked || !animate) return undefined;
    const node = containerRef.current;
    if (!node) return undefined;

    let rafId = 0;
    let lastTs = 0;
    let isVisible = true;

    const tick = (ts: number) => {
      rafId = 0;
      if (!isVisible || document.visibilityState === "hidden") {
        lastTs = 0;
        return;
      }
      if (lastTs > 0 && ts - lastTs < 33) {
        rafId = window.requestAnimationFrame(tick);
        return;
      }
      if (lastTs > 0) {
        const dt = Math.min(0.064, (ts - lastTs) / 1000);
        const speed = lerp(2.5, 0.58, progressRef.current);
        phaseRef.current = (phaseRef.current + dt * speed) % (Math.PI * 200);
      }
      lastTs = ts;

      const p = progressRef.current;
      if (primaryPathRef.current) {
        primaryPathRef.current.setAttribute(
          "d",
          buildOrganicWavePath(WAVE_VIEW_WIDTH, safeHeight, p, phaseRef.current, false),
        );
      }
      if (echoPathRef.current) {
        echoPathRef.current.setAttribute(
          "d",
          buildOrganicWavePath(WAVE_VIEW_WIDTH, safeHeight, p, phaseRef.current, true),
        );
      }
      rafId = window.requestAnimationFrame(tick);
    };

    const start = () => {
      if (rafId === 0 && isVisible && document.visibilityState !== "hidden") {
        lastTs = 0;
        rafId = window.requestAnimationFrame(tick);
      }
    };

    const stop = () => {
      if (rafId !== 0) {
        window.cancelAnimationFrame(rafId);
        rafId = 0;
      }
      lastTs = 0;
    };

    const onVisibility = () => {
      if (document.visibilityState === "hidden") stop();
      else start();
    };
    document.addEventListener("visibilitychange", onVisibility);

    let observer: IntersectionObserver | null = null;
    if (typeof IntersectionObserver !== "undefined") {
      observer = new IntersectionObserver(
        (entries) => {
          isVisible = Boolean(entries[0] && entries[0].isIntersecting);
          if (isVisible) start();
          else stop();
        },
        { threshold: 0.01 },
      );
      observer.observe(node);
    }

    start();
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      if (observer) observer.disconnect();
      stop();
    };
  }, [animate, isQuietLocked, safeHeight]);

  const midY = (safeHeight / 2).toFixed(1);

  return (
    <div
      ref={containerRef}
      className={className ? `ink-wave ${className}` : "ink-wave"}
      data-quiet-safety={isQuietLocked ? "true" : undefined}
      aria-label={label || "情绪平稳波形示意"}
      role="img"
    >
      <svg
        className="ink-wave-svg"
        viewBox={`0 0 ${WAVE_VIEW_WIDTH} ${safeHeight}`}
        width="100%"
        height={safeHeight}
        preserveAspectRatio="none"
        aria-hidden="true"
      >
        {isQuietLocked ? (
          <line
            className="ink-wave-hairline"
            x1="12"
            y1={midY}
            x2={WAVE_VIEW_WIDTH - 12}
            y2={midY}
            vectorEffect="non-scaling-stroke"
          />
        ) : (
          <>
            <line
              className="ink-wave-baseline"
              x1="10"
              y1={midY}
              x2={WAVE_VIEW_WIDTH - 10}
              y2={midY}
              vectorEffect="non-scaling-stroke"
            />
            <path
              ref={echoPathRef}
              className="ink-wave-echo"
              d={staticEchoD}
              fill="none"
              strokeWidth="1.3"
              strokeLinecap="round"
              vectorEffect="non-scaling-stroke"
            />
            <path
              ref={primaryPathRef}
              className="ink-wave-primary"
              d={staticPrimaryD}
              fill="none"
              stroke={strokeColor}
              strokeWidth="2"
              strokeLinecap="round"
              vectorEffect="non-scaling-stroke"
            />
          </>
        )}
      </svg>
      {label ? <span className="ink-wave-caption">{label}</span> : null}
    </div>
  );
}

/* ==========================================================================
   5. InkSwipeCardDeck: 可拖拽/可点击/支持键盘的宣纸卡片叠
   ========================================================================== */

export type InkSwipeDirection = "left" | "up" | "right";

export interface InkSwipeCardItem {
  id: string;
  title?: string;
  body?: string;
  kicker?: string;
  meta?: string;
}

export interface InkSwipeActionConfig {
  label: string;
  hint?: string;
  tone?: "celadon" | "warm" | "neutral";
}

export interface InkSwipeCardDeckProps<T extends InkSwipeCardItem> {
  items: readonly T[];
  onSwipe: (item: T, direction: InkSwipeDirection) => void;
  renderCard?: (item: T, index: number) => React.ReactNode;
  actions?: Partial<Record<InkSwipeDirection, InkSwipeActionConfig>>;
  emptyState?: React.ReactNode;
  emptyText?: string;
  ariaLabel?: string;
  quietSafetyMode?: boolean;
  currentTension?: number | null;
  isQuietLocked?: boolean;
  className?: string;
}

const DEFAULT_DECK_ACTIONS: Partial<Record<InkSwipeDirection, InkSwipeActionConfig>> = {
  left: { label: "先放一放", tone: "neutral" },
  right: { label: "留下来", tone: "celadon" },
};

const INTERACTIVE_TARGET_SELECTOR =
  "button, a, input, textarea, select, label, [data-no-swipe='true']";

export function InkSwipeCardDeck<T extends InkSwipeCardItem>({
  items,
  onSwipe,
  renderCard,
  actions,
  emptyState,
  emptyText = "这一叠已经安放好了",
  ariaLabel = "可整理卡片叠",
  quietSafetyMode = false,
  currentTension,
  isQuietLocked: isQuietLockedProp = false,
  className,
}: InkSwipeCardDeckProps<T>) {
  const { isQuietLocked } = useQuietSafetyMotion(
    Boolean(quietSafetyMode || isQuietLockedProp),
    currentTension,
  );

  const resolvedActions = actions ?? DEFAULT_DECK_ACTIONS;
  const enabledDirs = useMemo(() => {
    const order: InkSwipeDirection[] = ["left", "up", "right"];
    return order.filter((dir) => Boolean(resolvedActions[dir]));
  }, [resolvedActions]);

  const [dragState, setDragState] = useState<{
    active: boolean;
    pointerId: number | null;
    startX: number;
    startY: number;
    dx: number;
    dy: number;
    lockedAxis: "none" | "drag" | "scroll";
  }>({
    active: false,
    pointerId: null,
    startX: 0,
    startY: 0,
    dx: 0,
    dy: 0,
    lockedAxis: "none",
  });

  const [exitingDir, setExitingDir] = useState<InkSwipeDirection | null>(null);
  const exitTimerRef = useRef<number | null>(null);
  const committingRef = useRef<boolean>(false);

  const topItem = items.length > 0 ? items[0] : null;
  const topId = topItem?.id ?? "";

  useEffect(() => {
    return () => {
      if (exitTimerRef.current !== null) {
        window.clearTimeout(exitTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    // 当顶部卡片切换后复位拖拽与退场状态
    setExitingDir(null);
    committingRef.current = false;
    setDragState({
      active: false,
      pointerId: null,
      startX: 0,
      startY: 0,
      dx: 0,
      dy: 0,
      lockedAxis: "none",
    });
  }, [topId]);

  const commitSwipe = useCallback(
    (dir: InkSwipeDirection) => {
      if (!topItem || !resolvedActions[dir] || committingRef.current) return;
      committingRef.current = true;
      setDragState({
        active: false,
        pointerId: null,
        startX: 0,
        startY: 0,
        dx: 0,
        dy: 0,
        lockedAxis: "none",
      });

      if (isQuietLocked) {
        committingRef.current = false;
        onSwipe(topItem, dir);
        return;
      }

      setExitingDir(dir);
      exitTimerRef.current = window.setTimeout(() => {
        exitTimerRef.current = null;
        committingRef.current = false;
        setExitingDir(null);
        onSwipe(topItem, dir);
      }, 210);
    },
    [isQuietLocked, onSwipe, resolvedActions, topItem],
  );

  const detectDirection = useCallback(
    (dx: number, dy: number, thresholdX: number, thresholdY: number): InkSwipeDirection | null => {
      if (resolvedActions.up && dy <= -thresholdY && Math.abs(dy) > Math.abs(dx)) {
        return "up";
      }
      if (resolvedActions.right && dx >= thresholdX) {
        return "right";
      }
      if (resolvedActions.left && dx <= -thresholdX) {
        return "left";
      }
      return null;
    },
    [resolvedActions],
  );

  const handlePointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (isQuietLocked || !topItem || committingRef.current) return;
      if (e.button !== 0 && e.pointerType === "mouse") return;
      const target = e.target as HTMLElement | null;
      if (target && target.closest(INTERACTIVE_TARGET_SELECTOR)) return;

      setDragState({
        active: true,
        pointerId: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        dx: 0,
        dy: 0,
        lockedAxis: "none",
      });
    },
    [isQuietLocked, topItem],
  );

  const handlePointerMove = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (!dragState.active || dragState.pointerId !== e.pointerId) return;
      const dx = e.clientX - dragState.startX;
      const dy = e.clientY - dragState.startY;

      if (dragState.lockedAxis === "scroll") return;

      if (dragState.lockedAxis === "none") {
        const dist = Math.hypot(dx, dy);
        if (dist < 8) return;
        const verticalScroll = !resolvedActions.up && Math.abs(dy) > Math.abs(dx) * 1.25;
        if (verticalScroll) {
          setDragState((prev) => ({ ...prev, lockedAxis: "scroll" }));
          return;
        }
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
          // ignore capture failure on synthetic events
        }
        setDragState((prev) => ({ ...prev, dx, dy, lockedAxis: "drag" }));
        return;
      }

      setDragState((prev) => ({ ...prev, dx, dy }));
    },
    [dragState.active, dragState.lockedAxis, dragState.pointerId, dragState.startX, dragState.startY, resolvedActions.up],
  );

  const handlePointerEnd = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (!dragState.active || dragState.pointerId !== e.pointerId) return;
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }

      const committedDir =
        dragState.lockedAxis === "drag"
          ? detectDirection(dragState.dx, dragState.dy, 72, 62)
          : null;

      if (committedDir) {
        commitSwipe(committedDir);
        return;
      }

      setDragState({
        active: false,
        pointerId: null,
        startX: 0,
        startY: 0,
        dx: 0,
        dy: 0,
        lockedAxis: "none",
      });
    },
    [commitSwipe, detectDirection, dragState],
  );

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLDivElement>) => {
      if (!topItem || committingRef.current) return;
      const target = e.target as HTMLElement | null;
      if (target && target.closest("input, textarea, select")) return;

      if (e.key === "ArrowLeft" && resolvedActions.left) {
        e.preventDefault();
        commitSwipe("left");
      } else if (e.key === "ArrowUp" && resolvedActions.up) {
        e.preventDefault();
        commitSwipe("up");
      } else if (e.key === "ArrowRight" && resolvedActions.right) {
        e.preventDefault();
        commitSwipe("right");
      }
    },
    [commitSwipe, resolvedActions, topItem],
  );

  const previewDir =
    dragState.lockedAxis === "drag"
      ? detectDirection(dragState.dx, dragState.dy, 32, 30)
      : null;

  const frontStyle: React.CSSProperties | undefined =
    !isQuietLocked && dragState.lockedAxis === "drag"
      ? {
          transform: `translate3d(${dragState.dx}px, ${dragState.dy * 0.65}px, 0) rotate(${clamp(
            dragState.dx * 0.04,
            -7,
            7,
          ).toFixed(2)}deg)`,
          transition: "none",
        }
      : undefined;

  if (!topItem) {
    return (
      <div
        className={className ? `ink-deck ink-deck--empty ${className}` : "ink-deck ink-deck--empty"}
        data-quiet-safety={isQuietLocked ? "true" : undefined}
        role="region"
        aria-label={ariaLabel}
      >
        {emptyState ?? <p className="ink-deck-empty">{emptyText}</p>}
      </div>
    );
  }

  const visibleBack = isQuietLocked ? [] : items.slice(1, 3);

  const renderCardContent = (item: T, index: number) => {
    if (renderCard) return renderCard(item, index);
    return (
      <div className="ink-deck-default-body">
        {item.kicker ? <span className="ink-deck-kicker">{item.kicker}</span> : null}
        {item.title ? <strong className="ink-deck-title">{item.title}</strong> : null}
        {item.body ? <p className="ink-deck-body">{item.body}</p> : null}
        {item.meta ? <span className="ink-deck-foot">{item.meta}</span> : null}
      </div>
    );
  };

  return (
    <div
      className={className ? `ink-deck ${className}` : "ink-deck"}
      data-quiet-safety={isQuietLocked ? "true" : undefined}
      role="region"
      aria-label={ariaLabel}
    >
      <div className="ink-deck-meta">
        <span>待安放 {items.length} 张</span>
        {!isQuietLocked ? <span>可轻划卡片，也可直接点按下方按钮</span> : null}
      </div>

      <div className="ink-deck-stage">
        {visibleBack
          .slice()
          .reverse()
          .map((item, revIdx) => {
            const depth = visibleBack.length - revIdx;
            return (
              <div
                key={item.id}
                className={`ink-deck-card ink-deck-card--back-${depth}`}
                aria-hidden="true"
              >
                {renderCardContent(item, depth)}
              </div>
            );
          })}

        <div
          key={topItem.id}
          className={[
            "ink-deck-card",
            "ink-deck-card--front",
            dragState.lockedAxis === "drag" ? "ink-deck-card--dragging" : "",
            exitingDir ? `ink-deck-card--exit-${exitingDir}` : "",
          ]
            .filter(Boolean)
            .join(" ")}
          style={frontStyle}
          tabIndex={0}
          aria-label={topItem.title || topItem.body || "当前卡片"}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerEnd}
          onPointerCancel={handlePointerEnd}
          onKeyDown={handleKeyDown}
        >
          {previewDir && resolvedActions[previewDir] && !isQuietLocked ? (
            <span
              className={`ink-deck-stamp-hint ink-deck-stamp-hint--${
                resolvedActions[previewDir]?.tone || "celadon"
              }`}
            >
              {resolvedActions[previewDir]?.label}
            </span>
          ) : null}
          {renderCardContent(topItem, 0)}
        </div>
      </div>

      {enabledDirs.length > 0 ? (
        <div className="ink-deck-actions">
          {enabledDirs.map((dir) => {
            const cfg = resolvedActions[dir];
            if (!cfg) return null;
            const tone = cfg.tone || (dir === "right" ? "celadon" : dir === "up" ? "warm" : "neutral");
            return (
              <button
                key={dir}
                type="button"
                className={`ink-deck-action ink-deck-action--${tone}`}
                onClick={() => commitSwipe(dir)}
              >
                <span>{cfg.label}</span>
                {cfg.hint ? <small className="ink-deck-action-hint">{cfg.hint}</small> : null}
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}
