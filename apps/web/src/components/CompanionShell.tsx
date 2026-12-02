// Author: Antigravity | Date: 2026-12-01 | Tool created by Antigravity
// 2C Web 编辑部统一外壳：复用全站唯一 SiteHeader（心安处品牌 + 6 入口 SPA 导航 + 轻盈登录/退出），
// 移除顶栏冗余「3 秒急救」大胶囊，仍保留 QuickCardModal 事件监听供页面内部触发。
import React, { useEffect, useState, useSyncExternalStore } from "react";
import { AppLink, useLocationState } from "../router";
import { getAuthSessionRevision, getUser, subscribeAuthSession } from "../services/authState";
import {
  flushChannelAttribution,
  rememberChannelFromSearch,
  syncPendingGuestQuickCheckins,
  type QuickCardGroupKey,
} from "../services/domains/parentCompanionApi";
import { QuickCardModal } from "./QuickCardModal";
import { PUBLIC_SITE_NAV_ITEMS, SiteHeader, type PublicNavItem } from "./WebUi";
import "../styles/companion.css";

export type CompanionNavItem = PublicNavItem;
export const COMPANION_NAV_ITEMS: readonly CompanionNavItem[] = PUBLIC_SITE_NAV_ITEMS;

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
  authPromptDescription = "登录后，工坊记录会与微信小程序同步。未登录时，你仍可以免登录体验「松动完美」工坊、5 秒分诊与科普精读。",
  headerActions,
  children,
}: CompanionShellProps) {
  useSyncExternalStore(subscribeAuthSession, getAuthSessionRevision, getAuthSessionRevision);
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

  return (
    <div className="cp-site">
      <SiteHeader />

      <main className="cp-site-main" id="main-content">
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
              <AppLink to={`/login?next=${encodeURIComponent(`${location.pathname}${location.search}`)}`} className="cp-btn cp-btn-primary">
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
        <div className="cp-site-foot-inner">
          <p className="cp-site-foot-brand">心安处 · 家庭情绪稳态与亲子轻练习</p>
          <nav className="cp-site-foot-nav" aria-label="页脚导航">
            {PUBLIC_SITE_NAV_ITEMS.map((item) => (
              <AppLink key={item.path} to={item.path} className={item.tone === "risk" ? "is-risk" : undefined}>
                {item.label}
              </AppLink>
            ))}
          </nav>
          <p>本网站用于家庭日常的自我观察与轻练习，不构成心理诊断或医疗建议；遇到危险请打开「<AppLink to="/emergency" className="cp-foot-risk-link">免费紧急求助</AppLink>」直接拨打官方热线。</p>
        </div>
      </footer>

      <QuickCardModal open={quickOpen} onClose={() => setQuickOpen(false)} initialGroup={quickGroup} initialCardId={quickCardId} />
    </div>
  );
}
