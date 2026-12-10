// Author: Antigravity | Date: 2026-12-10 | Tool created by Antigravity
// 零重依赖滚轮逐段饱墨显影（ScrollInkFocusSection）与顶栏 2.5px 青瓷阅读进度丝带（ArticleReadingRibbon）：
// 当前视口阅读段落从柔和茶灰平滑饱墨至清晰松烟墨色（最低不透明度 >= 0.58，始终易读），
// 完整响应 prefers-reduced-motion: reduce 自动静默呈现清晰终态，零布局重排。
import React, { useRef } from "react";
import { motion, useScroll, useSpring, useTransform } from "motion/react";

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

export interface ScrollInkFocusSectionProps {
  className?: string;
  children: React.ReactNode;
  disabled?: boolean;
  "aria-label"?: string;
}

export function ScrollInkFocusSection({
  className = "",
  children,
  disabled = false,
  "aria-label": ariaLabel,
}: ScrollInkFocusSectionProps) {
  const ref = useRef<HTMLElement | null>(null);
  const reduced = disabled || prefersReducedMotion();

  if (reduced) {
    return (
      <section className={className} aria-label={ariaLabel}>
        {children}
      </section>
    );
  }

  return (
    <ScrollInkFocusInner sectionRef={ref} className={className} ariaLabel={ariaLabel}>
      {children}
    </ScrollInkFocusInner>
  );
}

function ScrollInkFocusInner({
  sectionRef,
  className,
  ariaLabel,
  children,
}: {
  sectionRef: React.RefObject<HTMLElement | null>;
  className: string;
  ariaLabel?: string;
  children: React.ReactNode;
}) {
  const { scrollYProgress } = useScroll({
    target: sectionRef,
    offset: ["start 0.94", "start 0.44", "end 0.14"],
  });
  const opacity = useTransform(scrollYProgress, [0, 0.35, 0.82, 1], [0.64, 1, 1, 0.78]);
  const y = useTransform(scrollYProgress, [0, 0.32], [8, 0]);

  return (
    <motion.section
      ref={sectionRef}
      className={className}
      aria-label={ariaLabel}
      style={{ opacity, y }}
    >
      {children}
    </motion.section>
  );
}

export function ArticleReadingRibbon({
  targetRef,
}: {
  targetRef?: React.RefObject<HTMLElement | null>;
}) {
  const reduced = prefersReducedMotion();
  if (reduced) return null;
  return <ArticleReadingRibbonInner targetRef={targetRef} />;
}

function ArticleReadingRibbonInner({
  targetRef,
}: {
  targetRef?: React.RefObject<HTMLElement | null>;
}) {
  const { scrollYProgress } = useScroll(
    targetRef
      ? { target: targetRef, offset: ["start start", "end end"] }
      : undefined,
  );
  const scaleX = useSpring(scrollYProgress, {
    stiffness: 220,
    damping: 32,
    restDelta: 0.001,
  });

  return (
    <div className="cp-lib-reading-ribbon-track" aria-hidden="true">
      <motion.div className="cp-lib-reading-ribbon-bar" style={{ scaleX }} />
    </div>
  );
}
