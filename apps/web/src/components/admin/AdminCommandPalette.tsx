// Author: Antigravity | Date: 2026-12-12 | Tool created by Antigravity
import { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { UiIcon } from "../WebUi";
import { navigate } from "../../router";

export interface CommandPaletteItem {
  href: string;
  label: string;
  group: string;
  icon: string;
  keywords?: string;
  badgeCount?: number;
  badgeTone?: "alert" | "teal";
}

export interface CommandPaletteAction {
  id: string;
  label: string;
  group?: string;
  icon?: string;
  shortcut?: string;
  keywords?: string;
  onSelect: () => void;
}

interface AdminCommandPaletteProps {
  open: boolean;
  items: ReadonlyArray<CommandPaletteItem>;
  actions?: ReadonlyArray<CommandPaletteAction>;
  recentPaths?: ReadonlyArray<string>;
  currentPath: string;
  onClose: () => void;
}

type PaletteEntry =
  | {
      kind: "route";
      key: string;
      section: string;
      item: CommandPaletteItem;
    }
  | {
      kind: "action";
      key: string;
      section: string;
      action: CommandPaletteAction;
    };

export function AdminCommandPalette({
  open,
  items,
  actions = [],
  recentPaths = [],
  currentPath,
  onClose,
}: AdminCommandPaletteProps) {
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const reducedMotion = useReducedMotion();

  const sections = useMemo(() => {
    const q = query.trim().toLowerCase();
    const result: Array<{ title: string; entries: PaletteEntry[] }> = [];

    if (!q) {
      const recentEntries: PaletteEntry[] = [];
      const itemByHref = new Map(items.map((item) => [item.href, item]));
      for (const href of recentPaths) {
        if (href === currentPath) continue;
        const matched = itemByHref.get(href);
        if (matched) {
          recentEntries.push({
            kind: "route",
            key: `recent:${matched.href}`,
            section: "最近访问",
            item: matched,
          });
        }
      }
      if (recentEntries.length) {
        result.push({ title: "最近访问", entries: recentEntries });
      }

      if (actions.length) {
        result.push({
          title: "快捷操作",
          entries: actions.map((action) => ({
            kind: "action",
            key: `action:${action.id}`,
            section: action.group || "快捷操作",
            action,
          })),
        });
      }

      const byGroup = new Map<string, PaletteEntry[]>();
      for (const item of items) {
        const list = byGroup.get(item.group) || [];
        list.push({
          kind: "route",
          key: `route:${item.href}`,
          section: item.group,
          item,
        });
        byGroup.set(item.group, list);
      }
      byGroup.forEach((entries, title) => {
        result.push({ title, entries });
      });
      return result;
    }

    const matchedActions = actions
      .filter((action) => {
        const hay = `${action.label} ${action.group || ""} ${action.shortcut || ""} ${action.keywords || ""}`.toLowerCase();
        return hay.includes(q);
      })
      .map<PaletteEntry>((action) => ({
        kind: "action",
        key: `action:${action.id}`,
        section: "快捷操作",
        action,
      }));
    if (matchedActions.length) {
      result.push({ title: "快捷操作", entries: matchedActions });
    }

    const byGroup = new Map<string, PaletteEntry[]>();
    for (const item of items) {
      const hay = `${item.label} ${item.group} ${item.href} ${item.keywords || ""}`.toLowerCase();
      if (!hay.includes(q)) continue;
      const list = byGroup.get(item.group) || [];
      list.push({
        kind: "route",
        key: `route:${item.href}`,
        section: item.group,
        item,
      });
      byGroup.set(item.group, list);
    }
    byGroup.forEach((entries, title) => {
      result.push({ title, entries });
    });
    return result;
  }, [actions, currentPath, items, query, recentPaths]);

  const flatEntries = useMemo(
    () => sections.flatMap((section) => section.entries),
    [sections],
  );

  useEffect(() => {
    if (!open) return;
    previousFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setQuery("");
    setActiveIndex(0);
    const frame = window.requestAnimationFrame(() => {
      inputRef.current?.focus();
    });
    return () => {
      window.cancelAnimationFrame(frame);
      previousFocusRef.current?.focus();
    };
  }, [open]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  useEffect(() => {
    if (!open) return;
    optionRefs.current[activeIndex]?.scrollIntoView({ block: "nearest" });
  }, [activeIndex, open]);

  function executeEntry(entry: PaletteEntry) {
    onClose();
    if (entry.kind === "route") {
      navigate(entry.item.href);
    } else {
      entry.action.onSelect();
    }
  }

  let runningIndex = 0;

  return (
    <AnimatePresence>
      {open ? (
        <motion.div
          className="adminCmdBackdrop"
          role="dialog"
          aria-modal="true"
          aria-label="快速跳转工作台页面"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: reducedMotion ? 0.01 : 0.14 }}
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) onClose();
          }}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.preventDefault();
              onClose();
            } else if (event.key === "ArrowDown") {
              event.preventDefault();
              setActiveIndex((prev) => (flatEntries.length ? (prev + 1) % flatEntries.length : 0));
            } else if (event.key === "ArrowUp") {
              event.preventDefault();
              setActiveIndex((prev) => (flatEntries.length ? (prev - 1 + flatEntries.length) % flatEntries.length : 0));
            } else if (event.key === "Enter" && flatEntries[activeIndex]) {
              event.preventDefault();
              executeEntry(flatEntries[activeIndex]);
            }
          }}
        >
          <motion.div
            className="adminCmdDialog"
            initial={reducedMotion ? { opacity: 0 } : { opacity: 0, y: -10, scale: 0.985 }}
            animate={reducedMotion ? { opacity: 1 } : { opacity: 1, y: 0, scale: 1 }}
            exit={reducedMotion ? { opacity: 0 } : { opacity: 0, y: -8, scale: 0.985 }}
            transition={{ duration: reducedMotion ? 0.01 : 0.16, ease: [0.22, 1, 0.36, 1] }}
          >
            <div className="adminCmdInputWrap">
              <svg
                width="16"
                height="16"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <circle cx="11" cy="11" r="7" />
                <path d="m20 20-3.5-3.5" />
              </svg>
              <input
                ref={inputRef}
                type="text"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="输入页面名称、分组、操作或路径（如：人工复核、亲密、/export）"
                aria-label="搜索工作台页面与快捷操作"
              />
              {query ? (
                <button
                  type="button"
                  className="wbGhostBtn"
                  onClick={() => {
                    setQuery("");
                    inputRef.current?.focus();
                  }}
                >
                  清空
                </button>
              ) : (
                <kbd className="adminCmdHintKey">Esc</kbd>
              )}
            </div>
            <div className="adminCmdList" role="listbox" aria-label="匹配的工作台页面与操作">
              {sections.length ? (
                sections.map((section) => (
                  <div className="adminCmdSection" key={section.title}>
                    <div className="adminCmdSectionLabel">{section.title}</div>
                    {section.entries.map((entry) => {
                      const idx = runningIndex;
                      runningIndex += 1;
                      const isActive = idx === activeIndex;
                      if (entry.kind === "action") {
                        return (
                          <button
                            key={entry.key}
                            ref={(el) => {
                              optionRefs.current[idx] = el;
                            }}
                            type="button"
                            role="option"
                            aria-selected={isActive}
                            className={`adminCmdItem ${isActive ? "isActive" : ""}`}
                            onMouseEnter={() => setActiveIndex(idx)}
                            onClick={() => executeEntry(entry)}
                          >
                            <span className="adminCmdItemMain">
                              <UiIcon name={entry.action.icon || "settings"} size={16} />
                              <span>{entry.action.label}</span>
                            </span>
                            <span className="adminCmdItemMeta">
                              {entry.action.shortcut ? <kbd className="adminCmdHintKey">{entry.action.shortcut}</kbd> : null}
                              <span>操作</span>
                            </span>
                          </button>
                        );
                      }
                      const { item } = entry;
                      const isCurrent = item.href === currentPath;
                      return (
                        <button
                          key={entry.key}
                          ref={(el) => {
                            optionRefs.current[idx] = el;
                          }}
                          type="button"
                          role="option"
                          aria-selected={isActive}
                          className={`adminCmdItem ${isActive ? "isActive" : ""}`}
                          onMouseEnter={() => setActiveIndex(idx)}
                          onClick={() => executeEntry(entry)}
                        >
                          <span className="adminCmdItemMain">
                            <UiIcon name={item.icon} size={16} />
                            <span>{item.label}</span>
                            {isCurrent ? <span className="wbPill wbPill--teal">当前页</span> : null}
                          </span>
                          <span className="adminCmdItemMeta">
                            {typeof item.badgeCount === "number" && item.badgeCount > 0 ? (
                              <span
                                className={`adminNavBadge ${
                                  item.badgeTone === "alert" ? "adminNavBadge--alert" : "adminNavBadge--teal"
                                }`}
                              >
                                {item.badgeCount}
                              </span>
                            ) : null}
                            <span className="wbMono">{item.href}</span>
                          </span>
                        </button>
                      );
                    })}
                  </div>
                ))
              ) : (
                <div className="emptyState" style={{ minHeight: "72px", padding: "18px" }}>
                  未找到匹配的工作台页面或操作，请尝试其他关键词。
                </div>
              )}
            </div>
            <div className="adminCmdFooter">
              <span>↑↓ 选择 / Enter 执行 / Esc 关闭</span>
              <span className="wbTabular">可访问 {items.length} 个页面</span>
            </div>
          </motion.div>
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
}
