// Author: Antigravity | Date: 2026-12-02 | Tool created by Antigravity
// 心安处家长工作台统一外壳：左侧固定栏 + 顶部页眉 + 二级子导航 + 移动端 6 项底栏，
// 融入阶段三实时登录态同步（useSyncExternalStore）、?next= 回跳、全站统一「心安处」品牌与紧急求助直达。
import React, { useEffect, useState, useSyncExternalStore } from "react";
import { AppLink, navigate, useLocationState } from "../router";
import {
  clearAuthSession,
  clearPendingLogoutForUser,
  getAuthSessionRevision,
  getUser,
  markPendingLogout,
  subscribeAuthSession,
} from "../services/authState";
import {
  flushChannelAttribution,
  rememberChannelFromSearch,
  syncPendingGuestQuickCheckins,
  type QuickCardGroupKey,
} from "../services/domains/parentCompanionApi";
import { logout as logoutAccount } from "../services/domains/publicAccountApi";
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
    label: "今日工作台",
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
    path: "/companion/library",
    label: "内容库",
    shortLabel: "内容库",
    icon: "library",
    matchPaths: ["/companion/library"],
  },
  {
    path: "/assessment",
    label: "支持性测评",
    shortLabel: "测评",
    icon: "assessment",
    matchPaths: ["/assessment", "/student/assessment", "/relationship-assessment"],
  },
  {
    path: "/companion/training",
    label: "练习与短课",
    shortLabel: "练习短课",
    icon: "practice",
    matchPaths: ["/companion/training", "/companion/courses"],
  },
  {
    path: "/companion/growth",
    label: "探索与复盘",
    shortLabel: "复盘",
    icon: "growth",
    matchPaths: [
      "/companion/growth",
      "/companion/thermometer",
      "/companion/diary",
      "/companion/supervision",
    ],
  },
];

const PRACTICE_SUBNAV = [
  { path: "/companion/training", label: "练习卡库" },
  { path: "/companion/courses", label: "主题短课" },
] as const;

const GROWTH_SUBNAV = [
  { path: "/companion/growth", label: "变化与复盘" },
  { path: "/companion/thermometer", label: "情绪温度计" },
  { path: "/companion/diary", label: "记一件事" },
  { path: "/companion/supervision", label: "督导补充" },
] as const;

export const OPEN_QUICK_CARD_EVENT = "safehome:open-quick-card";

export function triggerQuickCardModal(detail?: { group?: QuickCardGroupKey; cardId?: string }): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(OPEN_QUICK_CARD_EVENT, { detail: detail || {} }));
}

function BrandRoofMark({ size = 22 }: { size?: number }) {
  return (
    <svg
      className="cp-brand-mark"
      width={size}
      height={size}
      viewBox="0 0 32 32"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d="M4.5 14.5 16 5.5l11.5 9" />
      <path d="M8.5 12.2v13.3h15V12.2" />
      <path d="M16 12v13.5" />
      <path d="M14.2 18.2h3.6" />
      <path d="M16 15.2c2.2-1.8 4.4-2.1 5.6-1.7-.7 1.8-2.4 3-5.6 2.2" />
    </svg>
  );
}

function CompanionIcon({ name, size = 18 }: { name: string; size?: number }) {
  const paths: Record<string, string> = {
    home: "m3 10 9-7 9 7v11H3V10ZM9 21v-7h6v7",
    topic: "M12 3a9 9 0 1 0 9 9h-9V3Zm3.2 1.2A9 9 0 0 1 19.8 8.8",
    library: "M4 5.5A2.5 2.5 0 0 1 6.5 3H20v17H6.5A2.5 2.5 0 0 0 4 22V5.5Z",
    assessment: "M9 5H7a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2M9 5a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2M9 12h6M9 16h4",
    practice: "M12 6.5V19m0-12.5C10.2 5.3 7.6 5 5 5.6v12.8c2.6-.6 5.2-.3 7 .9m0-12.8c1.8-1.2 4.4-1.5 7-.9v12.8c-2.6-.6-5.2-.3-7 .9",
    growth: "M4 19h16M7 15l3-4 4 2 4-6",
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
  authPromptDescription = "情绪温度、事件记录与复盘会按账号隔离保存，网页与小程序互通。未登录时，你仍可以免登录体验「松动完美」工坊、3 秒急救卡与内容库。",
  headerActions,
  children,
}: CompanionShellProps) {
  useSyncExternalStore(subscribeAuthSession, getAuthSessionRevision, getAuthSessionRevision);
  const location = useLocationState();
  const user = getUser();
  const [quickOpen, setQuickOpen] = useState(false);
  const [quickGroup, setQuickGroup] = useState<QuickCardGroupKey>("heat");
  const [quickCardId, setQuickCardId] = useState<string | undefined>(undefined);
  const [logoutBusy, setLogoutBusy] = useState(false);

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
  const nextQuery = `?next=${encodeURIComponent(`${location.pathname}${location.search}`)}`;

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

  async function handleLogout() {
    if (!user || logoutBusy) return;
    setLogoutBusy(true);
    try {
      await logoutAccount();
      clearPendingLogoutForUser(user.id);
    } catch {
      markPendingLogout(user);
    } finally {
      clearAuthSession();
      setLogoutBusy(false);
      navigate("/login");
    }
  }

  const subnavItems = PRACTICE_SUBNAV.some(
    (s) => currentPath === s.path || currentPath.startsWith(`${s.path}/`),
  )
    ? PRACTICE_SUBNAV
    : GROWTH_SUBNAV.some((s) => currentPath === s.path || currentPath.startsWith(`${s.path}/`))
      ? GROWTH_SUBNAV
      : null;

  const displayName = user?.nickname || user?.username || (user ? "心安家长" : "");

  return (
    <div className="cp-shell">
      <aside className="cp-sidebar" aria-label="心安处家长工作台导航">
        <AppLink to="/" className="cp-brand" aria-label="返回心安处首页">
          <BrandRoofMark size={22} />
          <strong className="cp-brand-name">心安处</strong>
        </AppLink>

        <nav className="cp-nav" aria-label="主导航">
          {COMPANION_NAV_ITEMS.map((item) => {
            const active = isNavActive(item);
            return (
              <AppLink
                key={item.path}
                to={item.path}
                aria-current={active ? "page" : undefined}
                className={`cp-nav-item${active ? " is-active" : ""}`}
              >
                <CompanionIcon name={item.icon} size={18} />
                <span>{item.label}</span>
              </AppLink>
            );
          })}
        </nav>

        <div className="cp-sidebar-footer">
          <div className="cp-sidebar-auth">
            {user ? (
              <>
                <span className="cp-user-badge" title="当前已登录">
                  <span>{displayName}</span>
                </span>
                <button
                  type="button"
                  className="cp-btn cp-btn-outline cp-btn-sm cp-btn-full"
                  disabled={logoutBusy}
                  onClick={() => {
                    void handleLogout();
                  }}
                >
                  {logoutBusy ? "正在退出…" : "退出登录"}
                </button>
              </>
            ) : (
              <AppLink to={`/login${nextQuery}`} className="cp-btn cp-btn-secondary cp-btn-sm cp-btn-full">
                登录账号
              </AppLink>
            )}
          </div>

          <AppLink to="/emergency" className="cp-btn cp-btn-ghost is-risk cp-btn-sm cp-btn-full">
            紧急求助
          </AppLink>

          <div className="cp-sidebar-links">
            <AppLink to="/privacy" className="cp-text-link">
              隐私中心
            </AppLink>
            <AppLink to="/dashboard" className="cp-text-link">
              研究者平台
            </AppLink>
          </div>
        </div>
      </aside>

      <div className="cp-main-wrap">
        <header className="cp-topbar">
          <div className="cp-topbar-brand-row cp-topbar-mobile-only">
            <AppLink to="/" className="cp-topbar-brand" aria-label="返回心安处首页">
              <BrandRoofMark size={20} />
              <span>心安处</span>
            </AppLink>

            <div className="cp-topbar-mobile-pills">
              <button
                type="button"
                className="cp-btn cp-btn-warm cp-btn-sm cp-topbar-pill"
                onClick={() => openQuickNow("heat")}
              >
                3 秒急救
              </button>
              <AppLink to="/emergency" className="cp-btn cp-btn-ghost is-risk cp-btn-sm cp-topbar-pill">
                紧急求助
              </AppLink>
              {user ? (
                <span className="cp-user-badge cp-topbar-user-compact" title="当前已登录">
                  <span>{displayName}</span>
                </span>
              ) : (
                <AppLink to={`/login${nextQuery}`} className="cp-btn cp-btn-secondary cp-btn-sm cp-topbar-pill">
                  登录
                </AppLink>
              )}
            </div>
          </div>

          <div className="cp-topbar-left">
            <div>
              <h1 className="cp-topbar-title">{title}</h1>
              {subtitle ? <p className="cp-topbar-subtitle">{subtitle}</p> : null}
            </div>
          </div>

          <div className={`cp-topbar-actions${headerActions ? " has-extra-actions" : ""}`}>
            {headerActions}
            <button
              type="button"
              className="cp-btn cp-btn-warm cp-btn-sm cp-topbar-desktop-only"
              onClick={() => openQuickNow("heat")}
            >
              3 秒急救
            </button>
          </div>
        </header>

        <main className="cp-content" id="main-content">
          {subnavItems ? (
            <nav className="cp-subnav" aria-label="本区快捷切换">
              {subnavItems.map((sub) => {
                const active = currentPath === sub.path;
                return (
                  <AppLink
                    key={sub.path}
                    to={sub.path}
                    aria-current={active ? "page" : undefined}
                    className={`cp-subnav-link${active ? " is-active" : ""}`}
                  >
                    {sub.label}
                  </AppLink>
                );
              })}
            </nav>
          ) : null}

          {requireAuth && !user ? (
            <section className="cp-login-gate" aria-label="登录提示">
              <h2>{authPromptTitle}</h2>
              <p>{authPromptDescription}</p>
              <div className="cp-row">
                <AppLink to={`/login${nextQuery}`} className="cp-btn cp-btn-primary">
                  去登录
                </AppLink>
                <AppLink to={`/register${nextQuery}`} className="cp-btn cp-btn-secondary">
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
        {COMPANION_NAV_ITEMS.map((item) => {
          const active = isNavActive(item);
          return (
            <AppLink
              key={item.path}
              to={item.path}
              aria-current={active ? "page" : undefined}
              className={`cp-mobile-tab${active ? " is-active" : ""}`}
            >
              <CompanionIcon name={item.icon} size={18} />
              <span>{item.shortLabel}</span>
            </AppLink>
          );
        })}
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
