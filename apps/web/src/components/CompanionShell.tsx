// Author: Antigravity | Date: 2026-11-25 | Tool created by Antigravity
import React, { useEffect, useState } from "react";
import { AppLink, useLocationState } from "../router";
import { getUser } from "../services/authState";
import {
  flushChannelAttribution,
  rememberChannelFromSearch,
  syncPendingGuestQuickCheckins,
  type QuickCardGroupKey,
} from "../services/domains/parentCompanionApi";
import { QuickCardModal } from "./QuickCardModal";
import "../styles/companion.css";

export interface CompanionNavItem {
  path: string;
  label: string;
  shortLabel: string;
  icon: string;
  matchPaths: readonly string[];
}

export const COMPANION_NAV_ITEMS: readonly CompanionNavItem[] = [
  {
    path: "/companion",
    label: "今日",
    shortLabel: "今日",
    icon: "home",
    matchPaths: ["/companion"],
  },
  {
    path: "/companion/topic",
    label: "松动完美",
    shortLabel: "松动完美",
    icon: "topic",
    matchPaths: ["/companion/topic"],
  },
  {
    path: "/companion/growth",
    label: "探索与复盘",
    shortLabel: "探索复盘",
    icon: "growth",
    matchPaths: [
      "/companion/growth",
      "/companion/thermometer",
      "/companion/diary",
      "/companion/supervision",
    ],
  },
  {
    path: "/companion/library",
    label: "内容库",
    shortLabel: "内容库",
    icon: "library",
    matchPaths: ["/companion/library", "/companion/courses", "/companion/training"],
  },
];

const GROWTH_SUBNAV = [
  { path: "/companion/growth", label: "变化与复盘" },
  { path: "/companion/thermometer", label: "情绪温度计" },
  { path: "/companion/diary", label: "记一件事" },
  { path: "/assessment", label: "支持性测评" },
  { path: "/companion/supervision", label: "督导补充" },
] as const;

const LIBRARY_SUBNAV = [
  { path: "/companion/library", label: "知识卡 · 故事 · 说法库" },
  { path: "/companion/courses", label: "主题短课" },
  { path: "/companion/training", label: "练习卡库" },
] as const;

export const OPEN_QUICK_CARD_EVENT = "safehome:open-quick-card";

export function triggerQuickCardModal(detail?: { group?: QuickCardGroupKey; cardId?: string }): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(OPEN_QUICK_CARD_EVENT, { detail: detail || {} }));
}

function CompanionIcon({ name, size = 18 }: { name: string; size?: number }) {
  const paths: Record<string, string> = {
    home: "m3 10 9-7 9 7v11H3V10ZM9 21v-7h6v7",
    topic: "M12 3a9 9 0 1 0 9 9h-9V3Zm3.2 1.2A9 9 0 0 1 19.8 8.8",
    growth: "M4 19h16M7 15l3-4 4 2 4-6",
    library: "M4 5.5A2.5 2.5 0 0 1 6.5 3H20v17H6.5A2.5 2.5 0 0 0 4 22V5.5Z",
  };
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.65"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d={paths[name] || paths.home} />
    </svg>
  );
}

export interface CompanionShellProps {
  title: string;
  subtitle?: string;
  requireAuth?: boolean;
  authPromptTitle?: string;
  authPromptDescription?: string;
  headerActions?: React.ReactNode;
  children: React.ReactNode;
}

export function CompanionShell({
  title,
  subtitle,
  requireAuth = false,
  authPromptTitle = "登录后继续这段记录",
  authPromptDescription = "情绪温度、事件记录与复盘会按账号隔离保存。未登录时，你仍可以免登录体验「松动完美」工坊、3 秒急救卡与内容库。",
  headerActions,
  children,
}: CompanionShellProps) {
  const location = useLocationState();
  const user = getUser();
  const [quickOpen, setQuickOpen] = useState(false);
  const [quickGroup, setQuickGroup] = useState<QuickCardGroupKey>("heat");
  const [quickCardId, setQuickCardId] = useState<string | undefined>(undefined);

  useEffect(() => {
    rememberChannelFromSearch(location.search);
    if (user) {
      flushChannelAttribution().catch(() => {});
      syncPendingGuestQuickCheckins().catch(() => {});
    }
  }, [location.search, user?.id]);

  useEffect(() => {
    const handler = (event: Event) => {
      const detail = (event as CustomEvent<{ group?: QuickCardGroupKey; cardId?: string }>).detail || {};
      setQuickGroup(detail.group || "heat");
      setQuickCardId(detail.cardId);
      setQuickOpen(true);
    };
    window.addEventListener(OPEN_QUICK_CARD_EVENT, handler);
    return () => window.removeEventListener(OPEN_QUICK_CARD_EVENT, handler);
  }, []);

  const currentPath = location.pathname.replace(/\/$/, "") || "/";

  const isNavActive = (item: CompanionNavItem) => {
    if (item.path === "/companion") {
      return currentPath === "/companion";
    }
    return item.matchPaths.some((p) => currentPath === p || currentPath.startsWith(`${p}/`));
  };

  const openQuickNow = (group: QuickCardGroupKey = "heat") => {
    setQuickGroup(group);
    setQuickCardId(undefined);
    setQuickOpen(true);
  };

  const subnavItems = COMPANION_NAV_ITEMS[2].matchPaths.some(
    (p) => currentPath === p || currentPath.startsWith(`${p}/`),
  )
    ? GROWTH_SUBNAV
    : COMPANION_NAV_ITEMS[3].matchPaths.some(
          (p) => currentPath === p || currentPath.startsWith(`${p}/`),
        )
      ? LIBRARY_SUBNAV
      : null;

  const displayName = user?.nickname || user?.username || (user ? "安心家长" : "");

  return (
    <div className="cp-shell">
      <aside className="cp-sidebar" aria-label="家长陪伴工作台导航">
        <AppLink to="/companion" className="cp-brand">
          <span className="cp-brand-text">
            <strong>安心陪伴</strong>
            <span>家长情绪与亲子工作台</span>
          </span>
        </AppLink>

        <nav className="cp-nav" aria-label="主导航">
          {COMPANION_NAV_ITEMS.map((item) => (
            <AppLink
              key={item.path}
              to={item.path}
              className={`cp-nav-item${isNavActive(item) ? " is-active" : ""}`}
            >
              <CompanionIcon name={item.icon} size={18} />
              <span>{item.label}</span>
            </AppLink>
          ))}
        </nav>

        <div className="cp-sidebar-footer">
          <div className="cp-sidebar-links">
            <AppLink to="/" className="cp-text-link">
              首页
            </AppLink>
            <AppLink to="/privacy" className="cp-text-link">
              隐私说明
            </AppLink>
          </div>
          <p className="cp-sidebar-note">
            用于自我观察与日常练习，不构成心理诊断或医疗建议。
          </p>
        </div>
      </aside>

      <div className="cp-main-wrap">
        <header className="cp-topbar">
          <div className="cp-topbar-left">
            <div>
              <h1 className="cp-topbar-title">{title}</h1>
              {subtitle && <p className="cp-topbar-subtitle">{subtitle}</p>}
            </div>
          </div>

          <div className="cp-topbar-actions">
            {headerActions}
            <button
              type="button"
              className="cp-btn cp-btn-warm cp-btn-sm"
              onClick={() => openQuickNow("heat")}
            >
              3 秒急救
            </button>
            <AppLink to="/emergency" className="cp-btn cp-btn-outline cp-btn-sm">
              安全支持
            </AppLink>
            {user ? (
              <span className="cp-user-badge" title="当前已登录">
                <span>{displayName}</span>
              </span>
            ) : (
              <AppLink to="/login" className="cp-btn cp-btn-secondary cp-btn-sm">
                登录
              </AppLink>
            )}
          </div>
        </header>

        <main className="cp-content">
          {subnavItems && (
            <nav className="cp-subnav" aria-label="本区快捷切换">
              {subnavItems.map((sub) => (
                <AppLink
                  key={sub.path}
                  to={sub.path}
                  className={`cp-subnav-link${currentPath === sub.path ? " is-active" : ""}`}
                >
                  {sub.label}
                </AppLink>
              ))}
            </nav>
          )}

          {requireAuth && !user ? (
            <section className="cp-login-gate" aria-label="登录提示">
              <h2>{authPromptTitle}</h2>
              <p>{authPromptDescription}</p>
              <div className="cp-row">
                <AppLink to="/login" className="cp-btn cp-btn-primary">
                  去登录
                </AppLink>
                <AppLink to="/register" className="cp-btn cp-btn-secondary">
                  注册账号
                </AppLink>
                <AppLink to="/companion/topic" className="cp-btn cp-btn-ghost">
                  先体验松动完美
                </AppLink>
              </div>
            </section>
          ) : (
            children
          )}
        </main>
      </div>

      <nav className="cp-mobile-bar" aria-label="移动端主导航">
        {COMPANION_NAV_ITEMS.map((item) => (
          <AppLink
            key={item.path}
            to={item.path}
            className={`cp-mobile-tab${isNavActive(item) ? " is-active" : ""}`}
          >
            <CompanionIcon name={item.icon} size={18} />
            <span>{item.shortLabel}</span>
          </AppLink>
        ))}
      </nav>

      <QuickCardModal
        open={quickOpen}
        onClose={() => setQuickOpen(false)}
        initialGroup={quickGroup}
        initialCardId={quickCardId}
      />
    </div>
  );
}
