// Author: Antigravity | Date: 2026-12-01 | Tool created by Antigravity
// 公网 2C 构建入口（默认 `vite build` → dist/）。只导入 7 个 2C 页面与 W5-02 预留占位，
// 不导入任何管理 / 科研 / 学生页面、图表库或后台导航；未知路径与旧后台路径一律渲染温和的 2C 引导页。
// 账号能力只走 services/domains/publicAccountApi，不经过旧的全量 client。
import React, { Suspense, useEffect, useState } from "react";
import { ErrorBoundary, lazyWithRetry as lazy } from "../components/ErrorBoundary";
import { PageSkeleton, SiteFooter, SiteHeader } from "../components/WebUi";
import { AppLink, navigate, usePathname } from "../router";
import {
  clearAuthSession,
  clearPendingLogoutForUser,
  getStoredAuthToken,
  getStoredAuthUser,
  markPendingLogout,
  saveAuthSession,
  type AuthUser,
} from "../services/authState";
import { getCurrentUser, logout as logoutAccount } from "../services/domains/publicAccountApi";
import { isUnauthorized, type AppMode, type EntryProps } from "./entryTypes";
import "../styles/companion.css";

export const APP_MODE: AppMode = "public-2c";

const LandingPage = lazy(() => import("../pages/LandingPage").then((module) => ({ default: module.LandingPage })));
const CompanionTopicPage = lazy(() => import("../pages/companion/CompanionTopicPage").then((module) => ({ default: module.CompanionTopicPage })));
const CompanionLibraryPage = lazy(() => import("../pages/companion/CompanionLibraryPage").then((module) => ({ default: module.CompanionLibraryPage })));
const EmergencySupportPage = lazy(() => import("../pages/companion/EmergencySupportPage").then((module) => ({ default: module.EmergencySupportPage })));
const H5TriagePage = lazy(() => import("../pages/h5/H5TriagePage").then((module) => ({ default: module.H5TriagePage })));
const H5CheckoutPage = lazy(() => import("../pages/h5/H5CheckoutPage").then((module) => ({ default: module.H5CheckoutPage })));
const PrivacyCenterPage = lazy(() => import("../pages/PrivacyCenterPage").then((module) => ({ default: module.PrivacyCenterPage })));
const LoginPage = lazy(() => import("../pages/LoginPage").then((module) => ({ default: module.LoginPage })));
const RegisterPage = lazy(() => import("../pages/RegisterPage").then((module) => ({ default: module.RegisterPage })));

type PublicRoute = "landing" | "topic" | "library" | "emergency" | "privacy" | "login" | "register" | "h5-triage" | "h5-checkout" | "guide";

function resolveRoute(path: string): PublicRoute {
  if (path === "/") return "landing";
  if (path === "/companion/topic") return "topic";
  if (path === "/companion/library") return "library";
  if (path === "/emergency") return "emergency";
  if (path === "/privacy") return "privacy";
  if (path === "/login") return "login";
  if (path === "/register") return "register";
  if (path === "/h5/triage") return "h5-triage";
  if (path === "/h5/checkout") return "h5-checkout";
  return "guide";
}

function PublicGuidePage() {
  return (
    <section className="publicGuide" aria-labelledby="public-guide-title">
      <span className="cp-kicker">这里没有你要找的页面</span>
      <h1 id="public-guide-title">换个入口继续，也完全可以</h1>
      <p>
        这个地址在公开网站上不提供。你可以先体验 5 秒免登录分诊、松动完美工坊或科普精读，遇到危险请直接打开永久免费紧急求助。
      </p>
      <div className="cp-row">
        <AppLink to="/" className="cp-btn cp-btn-primary">
          回到首页
        </AppLink>
        <AppLink to="/h5/triage" className="cp-btn cp-btn-secondary">
          体验 5 秒分诊
        </AppLink>
        <AppLink to="/emergency" className="cp-btn cp-btn-ghost">
          免费紧急求助
        </AppLink>
      </div>
    </section>
  );
}

export async function bootstrapEntry(): Promise<EntryProps> {
  const token = getStoredAuthToken();
  if (!token) return { initialAuthUser: null, showcaseEnabled: false };
  try {
    const user = await getCurrentUser();
    saveAuthSession(token, user);
    return { initialAuthUser: user, showcaseEnabled: false };
  } catch (error) {
    if (isUnauthorized(error)) clearAuthSession();
    return { initialAuthUser: null, showcaseEnabled: false };
  }
}

export function EntryApp({ initialAuthUser }: EntryProps) {
  const [authUser, setAuthUser] = useState<AuthUser | null>(initialAuthUser);
  const [logoutBusy, setLogoutBusy] = useState(false);
  const path = usePathname();
  const route = resolveRoute(path);

  useEffect(() => {
    setAuthUser(getStoredAuthUser());
  }, [path]);

  useEffect(() => {
    // 旧的「今日工作台」已停更，平稳带到松动完美工坊。
    if (path === "/companion") navigate("/companion/topic", { replace: true });
  }, [path]);

  async function handleLogout() {
    if (!authUser || logoutBusy) return;
    setLogoutBusy(true);
    try {
      await logoutAccount();
      clearPendingLogoutForUser(authUser.id);
    } catch {
      markPendingLogout(authUser);
    } finally {
      clearAuthSession();
      setAuthUser(null);
      setLogoutBusy(false);
      navigate("/login");
    }
  }

  const page = (
    <>
      {route === "landing" ? <LandingPage /> : null}
      {route === "topic" ? <CompanionTopicPage /> : null}
      {route === "library" ? <CompanionLibraryPage /> : null}
      {route === "emergency" ? <EmergencySupportPage /> : null}
      {route === "h5-triage" ? <H5TriagePage /> : null}
      {route === "h5-checkout" ? <H5CheckoutPage /> : null}
      {route === "privacy" ? <PrivacyCenterPage /> : null}
      {route === "login" ? <LoginPage /> : null}
      {route === "register" ? <RegisterPage /> : null}
      {route === "guide" ? <PublicGuidePage /> : null}
    </>
  );
  const suspended = (
    <ErrorBoundary key={path}>
      <Suspense fallback={<PageSkeleton />}>{page}</Suspense>
    </ErrorBoundary>
  );

  if (route === "h5-triage" || route === "h5-checkout") {
    return (
      <>
        <a className="skipLink" href="#main-content">跳到主要内容</a>
        <div className="h5ViewportRoot" data-route={path} id="main-content">{suspended}</div>
      </>
    );
  }

  if (route === "topic" || route === "library" || route === "emergency" || path === "/companion") {
    return (
      <>
        <a className="skipLink" href="#main-content">跳到主要内容</a>
        <div className="h5ViewportRoot" data-route={path} id="main-content">{suspended}</div>
      </>
    );
  }

  const isLanding = route === "landing";
  return (
    <>
      <a className="skipLink" href="#main-content">跳到主要内容</a>
      <main className={`page landingMode${isLanding ? " homeMode" : ""}`} id="main-content" data-web-ui>
        {!isLanding ? <SiteHeader /> : null}
        {authUser && route !== "login" && route !== "register" ? (
          <div className="publicSessionBar">
            <span>当前已登录</span>
            <button className="secondaryButton" type="button" disabled={logoutBusy} onClick={() => { void handleLogout(); }}>
              {logoutBusy ? "正在退出…" : "退出登录"}
            </button>
          </div>
        ) : null}
        <div className="webPageContent" data-route={path}>{suspended}</div>
        {!isLanding ? <SiteFooter /> : null}
      </main>
    </>
  );
}
