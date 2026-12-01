// Author: Antigravity | Date: 2026-12-01 | Tool created by Antigravity
// 2C Web 顶栏外壳（W5-01）：只保留官网首页、松动完美工坊、科普精读、隐私中心、免费紧急求助 5 个入口，
// 不再挂今日工作台、温度计、记一件事、短课、复盘与督导等已停更镜像页。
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
  tone?: "risk";
}

export const COMPANION_NAV_ITEMS: readonly CompanionNavItem[] = [
  { path: "/", label: "官网首页" },
  { path: "/companion/topic", label: "松动完美工坊" },
  { path: "/companion/library", label: "科普精读" },
  { path: "/privacy", label: "隐私中心" },
  { path: "/emergency", label: "免费紧急求助", tone: "risk" },
];

export const OPEN_QUICK_CARD_EVENT = "safehome:open-quick-card";

export function triggerQuickCardModal(detail?: { group?: QuickCardGroupKey; cardId?: string }): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(OPEN_QUICK_CARD_EVENT, { detail: detail || {} }));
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
  authPromptDescription = "登录后，工坊记录会与微信小程序同步。未登录时，你仍可以免登录体验「松动完美」工坊、3 秒急救卡与科普精读。",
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
  const isActive = (item: CompanionNavItem) =>
    item.path === "/" ? currentPath === "/" : currentPath === item.path || currentPath.startsWith(`${item.path}/`);
  const displayName = user?.nickname || user?.username || (user ? "安心家长" : "");

  return (
    <div className="cp-site">
      <header className="cp-site-bar">
        <div className="cp-site-bar-inner">
          <AppLink to="/" className="cp-site-brand" aria-label="安心陪伴首页">
            <strong>安心陪伴</strong>
            <span>家长情绪与亲子陪伴</span>
          </AppLink>
          <nav className="cp-site-nav" aria-label="主导航">
            {COMPANION_NAV_ITEMS.map((item) => (
              <AppLink
                key={item.path}
                to={item.path}
                aria-current={isActive(item) ? "page" : undefined}
                className={`cp-site-link${isActive(item) ? " is-active" : ""}${item.tone === "risk" ? " is-risk" : ""}`}
              >
                {item.label}
              </AppLink>
            ))}
          </nav>
          <div className="cp-site-actions">
            <button type="button" className="cp-btn cp-btn-warm" onClick={() => triggerQuickCardModal({ group: "heat" })}>
              3 秒急救
            </button>
            {user ? (
              <span className="cp-user-badge" title="当前已登录">
                {displayName}
              </span>
            ) : (
              <AppLink to="/login" className="cp-btn cp-btn-secondary">
                登录
              </AppLink>
            )}
          </div>
        </div>
      </header>

      <main className="cp-site-main">
        <div className="cp-site-head">
          <div>
            <h1 className="cp-site-title">{title}</h1>
            {subtitle ? <p className="cp-site-subtitle">{subtitle}</p> : null}
          </div>
          {headerActions ? <div className="cp-row">{headerActions}</div> : null}
        </div>

        {requireAuth && !user ? (
          <section className="cp-login-gate" aria-label="登录提示">
            <h2>{authPromptTitle}</h2>
            <p>{authPromptDescription}</p>
            <div className="cp-row">
              <AppLink to="/login" className="cp-btn cp-btn-primary">
                去登录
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

      <footer className="cp-site-foot">
        <p>本网站用于家庭日常的自我观察与轻练习，不构成心理诊断或医疗建议；遇到危险请打开「免费紧急求助」直接拨打官方热线。</p>
      </footer>

      <QuickCardModal open={quickOpen} onClose={() => setQuickOpen(false)} initialGroup={quickGroup} initialCardId={quickCardId} />
    </div>
  );
}
