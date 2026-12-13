// Author: Antigravity | Date: 2026-12-10 | Tool created by Antigravity
// 心安处家长工作台统一外壳（Stage 13 · W13-02）：
// 左侧固定栏（layoutId 丝滑青瓷选中底块）+ 滚动感知米纸毛玻璃页眉 + 站内消息宣纸信笺抽屉 +
// 桌面端克制水彩水痕光标拖尾 + 昼夜自适应宣纸肌理 + 移动端 6 项底栏，
// 融入登录态同步（useSyncExternalStore）、?next= 回跳、?message= 直达与紧急求助直达。
import React, { useEffect, useState, useSyncExternalStore } from "react";
import { motion } from "motion/react";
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
  listMyMessages,
  rememberChannelFromSearch,
  syncPendingGuestQuickCheckins,
  type QuickCardGroupKey,
} from "../services/domains/parentCompanionApi";
import { logout as logoutAccount } from "../services/domains/publicAccountApi";
import { resolveCircadianLight } from "./AmbientCeladonCanvas";
import { spawnWatercolorRipple } from "./CompanionMotionFx";
import { MessageInboxDrawer } from "./MessageInboxDrawer";
import { QuickCardModal } from "./QuickCardModal";
import { WatercolorCursorTrail } from "./WatercolorCursorTrail";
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
    matchPaths: ["/assessment", "/student/assessment"],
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
      "/relationship-assessment",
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
  { path: "/relationship-assessment", label: "关系成长" },
] as const;

export const OPEN_QUICK_CARD_EVENT = "safehome:open-quick-card";
export const OPEN_INBOX_DRAWER_EVENT = "safehome:open-inbox-drawer";

export function triggerQuickCardModal(detail?: { group?: QuickCardGroupKey; cardId?: string }): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(OPEN_QUICK_CARD_EVENT, { detail: detail || {} }));
}

export function triggerInboxDrawer(detail?: { messageId?: string }): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(OPEN_INBOX_DRAWER_EVENT, { detail: detail || {} }));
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

function InboxEnvelopeIcon({ size = 17 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <rect x="3" y="5" width="18" height="14" rx="2.5" />
      <path d="m4.5 7 7.5 5.4L19.5 7" />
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
  disableEffects?: boolean;
  unreadCountOverride?: number | null;
  children: React.ReactNode;
}

export function CompanionShell({
  title,
  subtitle,
  requireAuth = false,
  authPromptTitle = "登录后继续这段记录",
  authPromptDescription = "情绪温度、事件记录与复盘会按账号隔离保存，网页与小程序互通。未登录时，你仍可以免登录体验「松动完美」工坊、3 秒急救卡与内容库。",
  headerActions,
  disableEffects = false,
  unreadCountOverride = null,
  children,
}: CompanionShellProps) {
  useSyncExternalStore(subscribeAuthSession, getAuthSessionRevision, getAuthSessionRevision);
  const location = useLocationState();
  const user = getUser();
  const [quickOpen, setQuickOpen] = useState(false);
  const [quickGroup, setQuickGroup] = useState<QuickCardGroupKey>("heat");
  const [quickCardId, setQuickCardId] = useState<string | undefined>(undefined);
  const [inboxOpen, setInboxOpen] = useState(false);
  const [inboxMessageId, setInboxMessageId] = useState<string | null>(null);
  const [unreadCount, setUnreadCount] = useState(0);
  const [logoutBusy, setLogoutBusy] = useState(false);
  const [topbarScrolled, setTopbarScrolled] = useState(false);
  const [circadian, setCircadian] = useState(() => resolveCircadianLight());

  useEffect(() => {
    const timer = window.setInterval(() => {
      setCircadian(resolveCircadianLight());
    }, 600_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    const onScroll = () => {
      setTopbarScrolled(window.scrollY > 10);
    };
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  useEffect(() => {
    rememberChannelFromSearch(location.search);
    if (user) {
      flushChannelAttribution().catch(() => {});
      syncPendingGuestQuickCheckins().catch(() => {});
    }
  }, [location.search, user?.id]);

  // Sync unread count from parent override (e.g. /api/home/bootstrap) or quiet fallback fetch
  useEffect(() => {
    if (!user) {
      setUnreadCount(0);
      return;
    }
    if (typeof unreadCountOverride === "number") {
      setUnreadCount(Math.max(0, unreadCountOverride));
      return;
    }
    let alive = true;
    listMyMessages({ page: 1, page_size: 1 })
      .then((res) => {
        if (!alive) return;
        setUnreadCount(typeof res.unread_count === "number" ? res.unread_count : 0);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [user?.id, unreadCountOverride]);

  // Deep link support for ?message=<id> or ?inbox=1 (fixes /pages/message-detail/index?id=... mapping)
  useEffect(() => {
    if (!user) return;
    const sp = new URLSearchParams(location.search || "");
    const messageParam = (sp.get("message") || "").trim();
    const inboxParam = (sp.get("inbox") || "").trim();
    if (messageParam) {
      setInboxMessageId(messageParam);
      setInboxOpen(true);
    } else if (inboxParam === "1" || inboxParam === "true") {
      setInboxMessageId(null);
      setInboxOpen(true);
    }
  }, [location.search, user?.id]);

  useEffect(() => {
    const quickHandler = (event: Event) => {
      const detail = (event as CustomEvent<{ group?: QuickCardGroupKey; cardId?: string }>).detail || {};
      setQuickGroup(detail.group || "heat");
      setQuickCardId(detail.cardId);
      setQuickOpen(true);
    };
    const inboxHandler = (event: Event) => {
      const detail = (event as CustomEvent<{ messageId?: string }>).detail || {};
      setInboxMessageId(detail.messageId || null);
      setInboxOpen(true);
    };
    window.addEventListener(OPEN_QUICK_CARD_EVENT, quickHandler);
    window.addEventListener(OPEN_INBOX_DRAWER_EVENT, inboxHandler);
    return () => {
      window.removeEventListener(OPEN_QUICK_CARD_EVENT, quickHandler);
      window.removeEventListener(OPEN_INBOX_DRAWER_EVENT, inboxHandler);
    };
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

  const closeInboxDrawer = () => {
    setInboxOpen(false);
    setInboxMessageId(null);
    const sp = new URLSearchParams(location.search || "");
    if (sp.has("message") || sp.has("inbox")) {
      sp.delete("message");
      sp.delete("inbox");
      const nextSearch = sp.toString();
      navigate(`${location.pathname}${nextSearch ? `?${nextSearch}` : ""}`, { replace: true });
    }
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
    <div className={`cp-shell is-circadian-${circadian.phase}${disableEffects ? " is-fx-quiet" : ""}`}>
      <div className="cp-shell-grain" aria-hidden="true" />
      <WatercolorCursorTrail
        tone="calm"
        circadianPhase={circadian.phase}
        disabled={disableEffects || quickOpen || inboxOpen}
      />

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
                className={`cp-nav-item lp-ripple-host${active ? " is-active" : ""}`}
                onClick={(event) => spawnWatercolorRipple(event, "celadon")}
              >
                {active ? (
                  <motion.span
                    layoutId="cp-sidebar-active-pill"
                    className="cp-nav-active-plate"
                    transition={{ type: "spring", stiffness: 360, damping: 32 }}
                    aria-hidden="true"
                  />
                ) : null}
                <span className="cp-nav-item-inner">
                  <CompanionIcon name={item.icon} size={18} />
                  <span>{item.label}</span>
                </span>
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
        <header className={`cp-topbar${topbarScrolled ? " is-scrolled" : ""}`}>
          <div className="cp-topbar-brand-row cp-topbar-mobile-only">
            <AppLink to="/" className="cp-topbar-brand" aria-label="返回心安处首页">
              <BrandRoofMark size={20} />
              <span>心安处</span>
            </AppLink>

            <div className="cp-topbar-mobile-pills">
              {user ? (
                <button
                  type="button"
                  className="cp-btn cp-btn-outline cp-btn-sm cp-topbar-pill cp-inbox-trigger-mobile"
                  aria-label={unreadCount > 0 ? `站内消息，${unreadCount} 条未读` : "站内消息"}
                  onClick={() => {
                    setInboxMessageId(null);
                    setInboxOpen(true);
                  }}
                >
                  <InboxEnvelopeIcon size={16} />
                  {unreadCount > 0 ? (
                    <span className="cp-inbox-badge">{unreadCount > 99 ? "99+" : unreadCount}</span>
                  ) : null}
                </button>
              ) : null}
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
            <div className="cp-topbar-heading-group">
              <h1 className="cp-topbar-title">{title}</h1>
              {subtitle ? <p className="cp-topbar-subtitle">{subtitle}</p> : null}
            </div>
          </div>

          <div className={`cp-topbar-actions${headerActions ? " has-extra-actions" : ""}`}>
            {headerActions}
            {user ? (
              <button
                type="button"
                className="cp-btn cp-btn-outline cp-btn-sm cp-topbar-desktop-only cp-inbox-trigger lp-ripple-host"
                aria-label={unreadCount > 0 ? `站内消息，${unreadCount} 条未读` : "站内消息"}
                onClick={(event) => {
                  spawnWatercolorRipple(event, "celadon");
                  setInboxMessageId(null);
                  setInboxOpen(true);
                }}
              >
                <InboxEnvelopeIcon size={16} />
                <span>消息</span>
                {unreadCount > 0 ? (
                  <span className="cp-inbox-badge">{unreadCount > 99 ? "99+" : unreadCount}</span>
                ) : null}
              </button>
            ) : null}
            <button
              type="button"
              className="cp-btn cp-btn-warm cp-btn-sm cp-topbar-desktop-only lp-ripple-host"
              onClick={(event) => {
                spawnWatercolorRipple(event, "warm");
                openQuickNow("heat");
              }}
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
                    <span>{sub.label}</span>
                    {active ? (
                      <motion.span
                        layoutId="cp-subnav-underline"
                        className="cp-subnav-underline"
                        transition={{ type: "spring", stiffness: 360, damping: 32 }}
                        aria-hidden="true"
                      />
                    ) : null}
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

      {user ? (
        <MessageInboxDrawer
          open={inboxOpen}
          initialMessageId={inboxMessageId}
          onClose={closeInboxDrawer}
          onUnreadChange={(nextCount) => setUnreadCount(nextCount)}
        />
      ) : null}
    </div>
  );
}
