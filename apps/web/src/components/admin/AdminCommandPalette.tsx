// Author: Antigravity | Date: 2026-12-07 | Tool created by Antigravity
import { useEffect, useMemo, useRef, useState } from "react";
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

interface AdminCommandPaletteProps {
  open: boolean;
  items: ReadonlyArray<CommandPaletteItem>;
  currentPath: string;
  onClose: () => void;
}

export function AdminCommandPalette({ open, items, currentPath, onClose }: AdminCommandPaletteProps) {
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items;
    return items.filter((item) => {
      const hay = `${item.label} ${item.group} ${item.href} ${item.keywords || ""}`.toLowerCase();
      return hay.includes(q);
    });
  }, [items, query]);

  useEffect(() => {
    if (!open) return;
    setQuery("");
    setActiveIndex(0);
    const frame = window.requestAnimationFrame(() => {
      inputRef.current?.focus();
    });
    return () => window.cancelAnimationFrame(frame);
  }, [open]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  if (!open) return null;

  function selectItem(href: string) {
    onClose();
    navigate(href);
  }

  return (
    <div
      className="adminCmdBackdrop"
      role="dialog"
      aria-modal="true"
      aria-label="快速跳转工作台页面"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          onClose();
        } else if (event.key === "ArrowDown") {
          event.preventDefault();
          setActiveIndex((prev) => (filtered.length ? (prev + 1) % filtered.length : 0));
        } else if (event.key === "ArrowUp") {
          event.preventDefault();
          setActiveIndex((prev) => (filtered.length ? (prev - 1 + filtered.length) % filtered.length : 0));
        } else if (event.key === "Enter" && filtered[activeIndex]) {
          event.preventDefault();
          selectItem(filtered[activeIndex].href);
        }
      }}
    >
      <div className="adminCmdDialog">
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
            placeholder="输入页面名称、分组或路径（例如：人工复核、隐私、/export）"
            aria-label="搜索工作台页面"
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
          ) : null}
        </div>
        <div className="adminCmdList" role="listbox" aria-label="匹配的工作台页面">
          {filtered.length ? (
            filtered.map((item, index) => {
              const isCurrent = item.href === currentPath;
              return (
                <button
                  key={item.href}
                  type="button"
                  role="option"
                  aria-selected={index === activeIndex}
                  className={`adminCmdItem ${index === activeIndex ? "isActive" : ""}`}
                  onMouseEnter={() => setActiveIndex(index)}
                  onClick={() => selectItem(item.href)}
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
                    <span>{item.group}</span>
                    <span className="wbMono">{item.href}</span>
                  </span>
                </button>
              );
            })
          ) : (
            <div className="emptyState" style={{ minHeight: "72px", padding: "18px" }}>
              未找到匹配的工作台页面，请尝试其他关键词。
            </div>
          )}
        </div>
        <div className="adminCmdFooter">
          <span>上下键选择 / 回车直达 / Esc 关闭</span>
          <span className="wbTabular">可访问 {items.length} 个页面</span>
        </div>
      </div>
    </div>
  );
}
