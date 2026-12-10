// Author: Antigravity | Date: 2026-12-10 | Tool created by Antigravity
// 陪伴空间全站可复用轻特效套件（Stage 13 · W13-02）：
// 1. 光学微倾与指针聚光更新器（updateOpticalSurface / resetOpticalSurface）
// 2. 水彩墨滴点击涟漪（spawnWatercolorRipple）
// 3. 手绘水彩笔触自绘制（InkBrushUnderline，响应 prefers-reduced-motion）
// 4. 克制情绪仪式粒子（GentleReleaseParticles，落笔/记温度后 16 粒暖金青瓷微光缓升消散，0% 空闲开销）
import { useEffect, useState, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from "react";
import { motion } from "motion/react";

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

export function updateOpticalSurface(
  event: ReactPointerEvent<HTMLElement>,
  maxTiltDeg = 2.4,
  skipTilt = false,
): void {
  const el = event.currentTarget;
  const rect = el.getBoundingClientRect();
  const nx = Math.max(0, Math.min(1, (event.clientX - rect.left) / Math.max(rect.width, 1)));
  const ny = Math.max(0, Math.min(1, (event.clientY - rect.top) / Math.max(rect.height, 1)));
  el.style.setProperty("--spot-x", `${(nx * 100).toFixed(1)}%`);
  el.style.setProperty("--spot-y", `${(ny * 100).toFixed(1)}%`);
  if (skipTilt || maxTiltDeg <= 0 || prefersReducedMotion()) {
    el.style.setProperty("--tilt-x", "0deg");
    el.style.setProperty("--tilt-y", "0deg");
    return;
  }
  const tiltY = (nx - 0.5) * 2 * maxTiltDeg;
  const tiltX = (0.5 - ny) * 2 * maxTiltDeg;
  el.style.setProperty("--tilt-x", `${tiltX.toFixed(2)}deg`);
  el.style.setProperty("--tilt-y", `${tiltY.toFixed(2)}deg`);
}

export function resetOpticalSurface(event: ReactPointerEvent<HTMLElement>): void {
  const el = event.currentTarget;
  el.style.setProperty("--tilt-x", "0deg");
  el.style.setProperty("--tilt-y", "0deg");
}

export function spawnWatercolorRipple(
  event: ReactMouseEvent<HTMLElement>,
  tone: "celadon" | "warm" = "celadon",
): void {
  if (prefersReducedMotion()) return;
  const el = event.currentTarget;
  const rect = el.getBoundingClientRect();
  const size = Math.max(rect.width, rect.height) * 1.1;
  const hasCoords = event.clientX !== 0 || event.clientY !== 0;
  const x = hasCoords ? event.clientX - rect.left - size / 2 : rect.width / 2 - size / 2;
  const y = hasCoords ? event.clientY - rect.top - size / 2 : rect.height / 2 - size / 2;
  const ripple = document.createElement("span");
  ripple.className = `lp-ink-ripple is-${tone}`;
  ripple.style.width = `${size.toFixed(1)}px`;
  ripple.style.height = `${size.toFixed(1)}px`;
  ripple.style.left = `${x.toFixed(1)}px`;
  ripple.style.top = `${y.toFixed(1)}px`;
  ripple.setAttribute("aria-hidden", "true");
  el.appendChild(ripple);
  window.setTimeout(() => {
    ripple.remove();
  }, 600);
}

export function InkBrushUnderline({
  tone = "celadon",
  className = "",
}: {
  tone?: "celadon" | "warm";
  className?: string;
}) {
  const reduced = prefersReducedMotion();
  return (
    <svg
      className={`cp-ink-brush-stroke is-${tone}${className ? ` ${className}` : ""}`}
      viewBox="0 0 220 14"
      fill="none"
      preserveAspectRatio="none"
      aria-hidden="true"
      focusable="false"
    >
      <motion.path
        d="M4 9.5 C46 4.2, 118 3.6, 214 7.8"
        stroke="currentColor"
        strokeWidth="4.6"
        strokeLinecap="round"
        initial={reduced ? { pathLength: 1, opacity: 0.42 } : { pathLength: 0, opacity: 0 }}
        animate={{ pathLength: 1, opacity: 0.42 }}
        transition={{ duration: 0.88, delay: 0.16, ease: [0.22, 1, 0.36, 1] }}
      />
      <motion.path
        d="M16 11.4 C72 8.2, 152 7.2, 204 10.2"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        initial={reduced ? { pathLength: 1, opacity: 0.28 } : { pathLength: 0, opacity: 0 }}
        animate={{ pathLength: 1, opacity: 0.28 }}
        transition={{ duration: 0.78, delay: 0.32, ease: [0.22, 1, 0.36, 1] }}
      />
    </svg>
  );
}

interface ReleaseSpeck {
  id: number;
  leftPct: number;
  driftX: number;
  riseY: number;
  size: number;
  delay: number;
  warm: boolean;
}

const RELEASE_SPECKS: readonly ReleaseSpeck[] = Array.from({ length: 14 }, (_, i) => {
  const seed = (i + 1) * 1.6180339;
  return {
    id: i,
    leftPct: 12 + ((i * 19 + 7) % 76),
    driftX: Math.sin(seed * 4.3) * 22,
    riseY: -(48 + ((i * 13) % 44)),
    size: 4 + (i % 4) * 1.8,
    delay: (i % 5) * 0.055,
    warm: i % 2 === 0,
  };
});

export function GentleReleaseParticles({
  triggerSeq,
  tone = "celadon",
}: {
  triggerSeq: number;
  tone?: "celadon" | "warm";
}) {
  const [activeSeq, setActiveSeq] = useState(0);

  useEffect(() => {
    if (triggerSeq <= 0 || prefersReducedMotion()) return;
    setActiveSeq(triggerSeq);
    const timer = window.setTimeout(() => {
      setActiveSeq(0);
    }, 1350);
    return () => window.clearTimeout(timer);
  }, [triggerSeq]);

  if (activeSeq === 0) return null;

  return (
    <div className="cp-release-particles" aria-hidden="true">
      {RELEASE_SPECKS.map((speck) => {
        const isWarm = tone === "warm" ? true : speck.warm;
        return (
          <motion.span
            key={`${activeSeq}-${speck.id}`}
            className={`cp-release-speck${isWarm ? " is-warm" : " is-celadon"}`}
            style={{
              left: `${speck.leftPct}%`,
              width: `${speck.size}px`,
              height: `${speck.size}px`,
            }}
            initial={{ opacity: 0, y: 0, x: 0, scale: 0.45 }}
            animate={{
              opacity: [0, 0.85, 0.6, 0],
              y: speck.riseY,
              x: speck.driftX,
              scale: [0.45, 1.15, 0.85, 0.3],
            }}
            transition={{
              duration: 1.18,
              delay: speck.delay,
              ease: [0.22, 1, 0.36, 1],
            }}
          />
        );
      })}
    </div>
  );
}
