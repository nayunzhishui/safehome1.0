// Author: Antigravity | Date: 2026-12-12 | Tool created by Antigravity
import { useEffect, useId, useRef, type ReactNode } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";

export type WbTone = "default" | "teal" | "warn" | "danger" | "muted";

export interface WbKpiCardProps {
  label: string;
  value: string | number;
  meta?: string;
  badge?: string;
  tone?: WbTone;
  href?: string;
  onClick?: () => void;
  active?: boolean;
  progressPercent?: number;
  className?: string;
}

export function WbKpiCard({
  label,
  value,
  meta,
  badge,
  tone = "default",
  href,
  onClick,
  active = false,
  progressPercent,
  className = "",
}: WbKpiCardProps) {
  const clampedProgress =
    typeof progressPercent === "number" && Number.isFinite(progressPercent)
      ? Math.max(0, Math.min(100, Math.round(progressPercent)))
      : null;

  const content = (
    <>
      <div className="wbKpiTop">
        <span className="wbKpiLabel">
          {tone !== "default" ? <span className={`wbDot wbDot--${tone === "teal" ? "ok" : tone === "muted" ? "neutral" : tone}`} aria-hidden="true" /> : null}
          <span>{label}</span>
        </span>
        {badge ? <span className={`wbPill wbPill--${tone === "default" ? "neutral" : tone === "muted" ? "neutral" : tone}`}>{badge}</span> : null}
      </div>
      <strong className="wbKpiValue wbTabular">{value}</strong>
      {meta ? <span className="wbKpiMeta">{meta}</span> : null}
      {clampedProgress !== null ? (
        <span className="wbKpiTrack" aria-hidden="true">
          <span className="wbKpiFill" style={{ width: `${clampedProgress}%` }} />
        </span>
      ) : null}
    </>
  );

  const classes = `wbKpiCard wbKpiCard--${tone}${active ? " isActive" : ""}${href || onClick ? " isInteractive" : ""}${className ? ` ${className}` : ""}`;

  if (href) {
    return (
      <a className={classes} href={href}>
        {content}
      </a>
    );
  }
  if (onClick) {
    return (
      <button type="button" className={classes} aria-pressed={active} onClick={onClick}>
        {content}
      </button>
    );
  }
  return <div className={classes}>{content}</div>;
}

export interface WbSegmentedOption<T extends string> {
  value: T;
  label: string;
  count?: number;
  tone?: "ok" | "warn" | "danger" | "neutral";
  disabled?: boolean;
}

export interface WbSegmentedTabsProps<T extends string> {
  options: ReadonlyArray<WbSegmentedOption<T>>;
  value: T;
  onChange: (next: T) => void;
  ariaLabel: string;
  layoutId?: string;
  compact?: boolean;
  className?: string;
}

export function WbSegmentedTabs<T extends string>({
  options,
  value,
  onChange,
  ariaLabel,
  layoutId,
  compact = false,
  className = "",
}: WbSegmentedTabsProps<T>) {
  const autoId = useId();
  const indicatorId = layoutId || `wb-seg-${autoId}`;
  const reducedMotion = useReducedMotion();
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);

  function moveFocus(currentIndex: number, step: number) {
    const enabledIndices = options
      .map((item, idx) => (item.disabled ? -1 : idx))
      .filter((idx) => idx >= 0);
    if (!enabledIndices.length) return;
    const pos = enabledIndices.indexOf(currentIndex);
    const nextPos = pos < 0 ? 0 : (pos + step + enabledIndices.length) % enabledIndices.length;
    const targetIdx = enabledIndices[nextPos];
    const targetOption = options[targetIdx];
    if (targetOption) {
      onChange(targetOption.value);
      tabRefs.current[targetIdx]?.focus();
    }
  }

  return (
    <div
      className={`wbSegTabs${compact ? " wbSegTabs--compact" : ""}${className ? ` ${className}` : ""}`}
      role="tablist"
      aria-label={ariaLabel}
    >
      {options.map((option, index) => {
        const isActive = option.value === value;
        return (
          <button
            key={option.value}
            ref={(el) => {
              tabRefs.current[index] = el;
            }}
            type="button"
            role="tab"
            aria-selected={isActive}
            tabIndex={isActive ? 0 : -1}
            disabled={option.disabled}
            className={`wbSegTab${isActive ? " isActive" : ""}`}
            onClick={() => onChange(option.value)}
            onKeyDown={(event) => {
              if (event.key === "ArrowRight") {
                event.preventDefault();
                moveFocus(index, 1);
              } else if (event.key === "ArrowLeft") {
                event.preventDefault();
                moveFocus(index, -1);
              } else if (event.key === "Home") {
                event.preventDefault();
                const first = options.findIndex((item) => !item.disabled);
                if (first >= 0) {
                  onChange(options[first].value);
                  tabRefs.current[first]?.focus();
                }
              } else if (event.key === "End") {
                event.preventDefault();
                for (let idx = options.length - 1; idx >= 0; idx -= 1) {
                  if (!options[idx].disabled) {
                    onChange(options[idx].value);
                    tabRefs.current[idx]?.focus();
                    break;
                  }
                }
              }
            }}
          >
            {isActive ? (
              <motion.span
                layoutId={indicatorId}
                className="wbSegThumb"
                transition={
                  reducedMotion
                    ? { duration: 0.01 }
                    : { type: "spring", stiffness: 520, damping: 38, mass: 0.7 }
                }
                aria-hidden="true"
              />
            ) : null}
            <span className="wbSegTabContent">
              {option.tone ? <span className={`wbDot wbDot--${option.tone}`} aria-hidden="true" /> : null}
              <span>{option.label}</span>
              {typeof option.count === "number" ? (
                <span className="wbSegmentedCount wbTabular">{option.count}</span>
              ) : null}
            </span>
          </button>
        );
      })}
    </div>
  );
}

export interface WbAuditTimelineItem {
  id: string;
  title: string;
  actor?: string;
  timestamp?: string;
  detail?: string;
  meta?: string;
  tone?: "ok" | "warn" | "danger" | "neutral";
}

export function WbAuditTimeline({
  items,
  emptyText = "暂无流转与审计记录。",
}: {
  items: ReadonlyArray<WbAuditTimelineItem>;
  emptyText?: string;
}) {
  if (!items.length) {
    return <p className="wbMutedNote">{emptyText}</p>;
  }
  return (
    <ol className="wbAuditTimeline">
      {items.map((item) => (
        <li key={item.id} className="wbAuditNode">
          <span className={`wbAuditDot wbDot wbDot--${item.tone || "neutral"}`} aria-hidden="true" />
          <div className="wbAuditBody">
            <div className="wbAuditHead">
              <strong>{item.title}</strong>
              {item.actor ? <span className="wbPill wbPill--neutral">{item.actor}</span> : null}
              {item.timestamp ? <span className="wbAuditTime wbTabular">{item.timestamp}</span> : null}
            </div>
            {item.detail ? <p className="wbAuditDetail">{item.detail}</p> : null}
            {item.meta ? <p className="wbAuditMeta">{item.meta}</p> : null}
          </div>
        </li>
      ))}
    </ol>
  );
}

export interface WbInspectorDrawerProps {
  open: boolean;
  title: string;
  subtitle?: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  width?: "md" | "lg";
}

export function WbInspectorDrawer({
  open,
  title,
  subtitle,
  onClose,
  children,
  footer,
  width = "md",
}: WbInspectorDrawerProps) {
  const reducedMotion = useReducedMotion();
  const titleId = useId();
  const closeBtnRef = useRef<HTMLButtonElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!open) return;
    previousFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const frame = window.requestAnimationFrame(() => {
      closeBtnRef.current?.focus();
    });
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener("keydown", handleKeyDown);
      document.body.style.overflow = prevOverflow;
      previousFocusRef.current?.focus();
    };
  }, [open, onClose]);

  return (
    <AnimatePresence>
      {open ? (
        <motion.div
          className="wbDrawerBackdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: reducedMotion ? 0.01 : 0.16 }}
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) onClose();
          }}
        >
          <motion.aside
            className={`wbDrawerPanel wbDrawerPanel--${width}`}
            role="dialog"
            aria-modal="true"
            aria-labelledby={titleId}
            initial={reducedMotion ? { opacity: 0 } : { x: "100%", opacity: 0.96 }}
            animate={reducedMotion ? { opacity: 1 } : { x: 0, opacity: 1 }}
            exit={reducedMotion ? { opacity: 0 } : { x: "100%", opacity: 0.96 }}
            transition={reducedMotion ? { duration: 0.01 } : { duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
          >
            <header className="wbDrawerHeader">
              <div className="wbDrawerTitleWrap">
                <h2 id={titleId}>{title}</h2>
                {subtitle ? <p>{subtitle}</p> : null}
              </div>
              <button
                ref={closeBtnRef}
                type="button"
                className="wbGhostBtn wbDrawerClose"
                onClick={onClose}
                aria-label="关闭抽屉"
              >
                关闭 <kbd>Esc</kbd>
              </button>
            </header>
            <div className="wbDrawerBody">{children}</div>
            {footer ? <footer className="wbDrawerFooter">{footer}</footer> : null}
          </motion.aside>
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
}

export interface WbPaginationBarProps {
  page: number;
  pageSize: number;
  total: number;
  hasMore?: boolean;
  busy?: boolean;
  onPageChange: (nextPage: number) => void;
  summaryLabel?: string;
}

export function WbPaginationBar({
  page,
  pageSize,
  total,
  hasMore,
  busy = false,
  onPageChange,
  summaryLabel,
}: WbPaginationBarProps) {
  const safePageSize = Math.max(1, pageSize);
  const totalPages = Math.max(1, Math.ceil(Math.max(0, total) / safePageSize));
  const canPrev = page > 1 && !busy;
  const canNext = (typeof hasMore === "boolean" ? hasMore : page < totalPages) && !busy;

  return (
    <div className="wbPaginationBar" role="navigation" aria-label="分页导航">
      <span className="wbPaginationInfo wbTabular">
        {summaryLabel ? `${summaryLabel}，` : ""}共 {total} 条，第 {page} / {totalPages} 页
      </span>
      <div className="wbPaginationActions">
        <button
          type="button"
          className="wbGhostBtn"
          disabled={!canPrev}
          onClick={() => onPageChange(Math.max(1, page - 1))}
        >
          上一页
        </button>
        <button
          type="button"
          className="wbGhostBtn"
          disabled={!canNext}
          onClick={() => onPageChange(page + 1)}
        >
          下一页
        </button>
      </div>
    </div>
  );
}

export function isEditableKeyboardTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
  if (target.isContentEditable) return true;
  return Boolean(target.closest("[contenteditable='true']"));
}

export interface UseWorkbenchShortcutsOptions {
  enabled?: boolean;
  onNext?: () => void;
  onPrev?: () => void;
  onFocusSearch?: () => void;
  onEscape?: () => void;
}

export function useWorkbenchShortcuts({
  enabled = true,
  onNext,
  onPrev,
  onFocusSearch,
  onEscape,
}: UseWorkbenchShortcutsOptions) {
  useEffect(() => {
    if (!enabled) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) return;
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (document.querySelector('[role="dialog"][aria-modal="true"]')) return;

      if (event.key === "Escape" && onEscape) {
        onEscape();
        return;
      }
      if (isEditableKeyboardTarget(event.target)) return;

      const key = event.key.toLowerCase();
      if (key === "j" && onNext) {
        event.preventDefault();
        onNext();
      } else if (key === "k" && onPrev) {
        event.preventDefault();
        onPrev();
      } else if (event.key === "/" && onFocusSearch) {
        event.preventDefault();
        onFocusSearch();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [enabled, onNext, onPrev, onFocusSearch, onEscape]);
}
