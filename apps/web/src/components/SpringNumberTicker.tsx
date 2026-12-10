// Author: Antigravity | Date: 2026-12-10 | Tool created by Antigravity
// 零依赖纵轴弹簧数字翻牌器（SpringNumberTicker）：
// 适用于脱敏同行共鸣人数、步骤序数、量表/卡片计数、情绪温度计与变化复盘指标；
// 完整响应 prefers-reduced-motion 并保持等宽数字对齐（tabular-nums），零布局抖动。
import { useEffect, useRef, useState } from "react";
import { motion } from "motion/react";

const DIGITS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9] as const;

export interface SpringNumberTickerProps {
  value: number;
  padDigits?: number;
  suffix?: string;
  className?: string;
  rollOnScroll?: boolean;
}

export function SpringNumberTicker({
  value,
  padDigits = 0,
  suffix = "",
  className = "",
  rollOnScroll = false,
}: SpringNumberTickerProps) {
  const hostRef = useRef<HTMLSpanElement | null>(null);
  const [displayValue, setDisplayValue] = useState(value);
  const hasScrolledRollRef = useRef(false);

  const reducedMotion =
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  useEffect(() => {
    setDisplayValue(value);
  }, [value]);

  useEffect(() => {
    if (!rollOnScroll || reducedMotion || hasScrolledRollRef.current) return;
    const node = hostRef.current;
    if (!node || typeof IntersectionObserver === "undefined") return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return;
        if (window.scrollY < 48 || hasScrolledRollRef.current) return;
        hasScrolledRollRef.current = true;
        observer.disconnect();
        const startVal = value >= 10 ? Math.max(0, value - Math.min(8, Math.floor(value * 0.2))) : Math.max(0, value - 2);
        setDisplayValue(startVal);
        window.requestAnimationFrame(() => {
          window.requestAnimationFrame(() => {
            setDisplayValue(value);
          });
        });
      },
      { threshold: 0.35 },
    );

    observer.observe(node);
    return () => observer.disconnect();
  }, [rollOnScroll, reducedMotion, value]);

  const safeInt = Math.max(0, Math.round(displayValue));
  const rawStr = padDigits > 0 ? String(safeInt).padStart(padDigits, "0") : String(safeInt);

  if (reducedMotion) {
    return (
      <span className={`lp-ticker${className ? ` ${className}` : ""}`}>
        {rawStr}
        {suffix}
      </span>
    );
  }

  return (
    <span
      ref={hostRef}
      className={`lp-ticker${className ? ` ${className}` : ""}`}
      aria-label={`${rawStr}${suffix}`}
    >
      {rawStr.split("").map((char, idx) => {
        const digit = Number(char);
        if (!Number.isFinite(digit)) {
          return (
            <span key={`sep-${idx}`} className="lp-ticker-static" aria-hidden="true">
              {char}
            </span>
          );
        }
        return (
          <span key={`col-${rawStr.length - idx}`} className="lp-ticker-col" aria-hidden="true">
            <motion.span
              className="lp-ticker-strip"
              initial={false}
              animate={{ y: `${-digit * 10}%` }}
              transition={{ type: "spring", stiffness: 260, damping: 24, mass: 0.9 }}
            >
              {DIGITS.map((d) => (
                <span key={d} className="lp-ticker-digit">
                  {d}
                </span>
              ))}
            </motion.span>
          </span>
        );
      })}
      {suffix ? (
        <span className="lp-ticker-suffix" aria-hidden="true">
          {suffix}
        </span>
      ) : null}
    </span>
  );
}
