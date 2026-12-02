// Author: Antigravity | Date: 2026-12-01 | Tool created by Antigravity
// 公网 2C 构建入口（默认 `vite build` → dist/）。只导入 7 个 2C 页面与 W5-02 预留占位，
// 不导入任何管理 / 科研 / 学生页面、图表库或后台导航；未知路径与旧后台路径一律渲染温和的 2C 引导页。
// 账号能力只走 services/domains/publicAccountApi，不经过旧的全量 client。
import React, { Suspense, useEffect } from "react";
import { ErrorBoundary, lazyWithRetry as lazy } from "../components/ErrorBoundary";
import { PageSkeleton, SiteFooter, SiteHeader } from "../components/WebUi";
import { AppLink, navigate, usePathname } from "../router";
import {
  clearAuthSession,
  getStoredAuthToken,
  saveAuthSession,
} from "../services/authState";
import { getCurrentUser } from "../services/domains/publicAccountApi";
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
  const clean = path.length > 1 ? path.replace(/\/+$/, "") : path;
  if (clean === "/") return "landing";
  if (clean === "/companion" || clean === "/companion/topic") return "topic";
  if (clean === "/companion/library") return "library";
  if (clean === "/emergency") return "emergency";
  if (clean === "/privacy") return "privacy";
  if (clean === "/login") return "login";
  if (clean === "/register") return "register";
  if (clean === "/h5/triage") return "h5-triage";
  if (clean === "/h5/checkout") return "h5-checkout";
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
        <AppLink to="/emergency" className="cp-btn cp-btn-ghost is-risk">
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

export function EntryApp(_props: EntryProps) {
  const path = usePathname();
  const route = resolveRoute(path);
  const isCompanionRedirect = path.replace(/\/+$/, "") === "/companion";

  useEffect(() => {
    // 旧的「今日工作台」已停更，平稳带到松动完美工坊。
    if (isCompanionRedirect) navigate("/companion/topic", { replace: true });
  }, [isCompanionRedirect]);

  useEffect(() => {
    const titles: Record<PublicRoute, string> = {
      landing: "心安处｜家庭情绪稳态与亲子轻练习",
      topic: "松动完美工坊｜心安处",
      library: "科普精读｜心安处",
      emergency: "免费紧急求助｜心安处",
      "h5-triage": "5 秒分诊｜心安处",
      "h5-checkout": "个人养育压力模式图谱｜心安处",
      privacy: "隐私中心｜心安处",
      login: "登录｜心安处",
      register: "注册｜心安处",
      guide: "页面未找到｜心安处",
    };
    document.title = titles[route];
  }, [route]);

  const page = isCompanionRedirect ? (
    <PageSkeleton label="正在前往松动完美工坊…" />
  ) : (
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

  if (route === "topic" || route === "library" || route === "emergency" || route === "privacy") {
    return (
      <>
        <a className="skipLink" href="#main-content">跳到主要内容</a>
        <div className="h5ViewportRoot" data-route={path}>{suspended}</div>
      </>
    );
  }

  const isLanding = route === "landing";
  return (
    <>
      <a className="skipLink" href="#main-content">跳到主要内容</a>
      {isLanding ? (
        <div className="page landingMode homeMode" data-web-ui>
          <div className="webPageContent" data-route={path}>{suspended}</div>
        </div>
      ) : (
        <div className="page landingMode" data-web-ui>
          <SiteHeader />
          <main className="webPageContent" id="main-content" data-route={path}>{suspended}</main>
          <SiteFooter />
        </div>
      )}
    </>
  );
}
