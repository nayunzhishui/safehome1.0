import React, { Suspense, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";

import {
  clearAuthSession,
  clearPendingLogoutForUser,
  getStoredAuthToken,
  getStoredAuthUser,
  markPendingLogout,
  saveAuthSession,
  type AuthUser,
} from "./services/authState";
import { safeHomeApi, SafeHomeApiError } from "./services/safehomeApi";
import { CompanionShell } from "./components/CompanionShell";
import { ErrorBoundary, lazyWithRetry as lazy } from "./components/ErrorBoundary";
import { PageSkeleton, SiteBrand, SiteHeader, SiteFooter, UiIcon, navigationIcon } from "./components/WebUi";
import { RouterProvider, navigate, usePathname } from "./router";
import { displayActorRole } from "./utils/displayLabels";
import "./styles.css";

const AdminDashboard = lazy(() => import("./pages/AdminDashboard").then((module) => ({ default: module.AdminDashboard })));
const CardsManagement = lazy(() => import("./pages/CardsManagement").then((module) => ({ default: module.CardsManagement })));
const CheckinsManagement = lazy(() => import("./pages/CheckinsManagement").then((module) => ({ default: module.CheckinsManagement })));
const ContentReviewOverview = lazy(() => import("./pages/ContentReviewOverview").then((module) => ({ default: module.ContentReviewOverview })));
const DeferredAdminPage = lazy(() => import("./pages/DeferredAdminPage").then((module) => ({ default: module.DeferredAdminPage })));
const ExportManagement = lazy(() => import("./pages/ExportManagement").then((module) => ({ default: module.ExportManagement })));
const FeedbackManagement = lazy(() => import("./pages/FeedbackManagement").then((module) => ({ default: module.FeedbackManagement })));
const GoalsManagement = lazy(() => import("./pages/GoalsManagement").then((module) => ({ default: module.GoalsManagement })));
const IntegrationSmokeTest = lazy(() => import("./pages/IntegrationSmokeTest").then((module) => ({ default: module.IntegrationSmokeTest })));
const LandingPage = lazy(() => import("./pages/LandingPage").then((module) => ({ default: module.LandingPage })));
const ProfilesManagement = lazy(() => import("./pages/ProfilesManagement").then((module) => ({ default: module.ProfilesManagement })));
const AboutStudyPage = lazy(() => import("./pages/ReadFeedbackIntegrationPages").then((module) => ({ default: module.AboutStudyPage })));
const ParentAssessmentPage = lazy(() => import("./pages/ReadFeedbackIntegrationPages").then((module) => ({ default: module.ParentAssessmentPage })));
const ParentReportPage = lazy(() => import("./pages/ReadFeedbackIntegrationPages").then((module) => ({ default: module.ParentReportPage })));
const StudentAssessmentPage = lazy(() => import("./pages/ReadFeedbackIntegrationPages").then((module) => ({ default: module.StudentAssessmentPage })));
const StudentEntryPage = lazy(() => import("./pages/ReadFeedbackIntegrationPages").then((module) => ({ default: module.StudentEntryPage })));
const StudentReportPage = lazy(() => import("./pages/ReadFeedbackIntegrationPages").then((module) => ({ default: module.StudentReportPage })));
const FamilyBindPage = lazy(() => import("./pages/FamilyBindPage").then((module) => ({ default: module.FamilyBindPage })));
const LoginPage = lazy(() => import("./pages/LoginPage").then((module) => ({ default: module.LoginPage })));
const PrivacyCenterPage = lazy(() => import("./pages/PrivacyCenterPage").then((module) => ({ default: module.PrivacyCenterPage })));
const PrivacyRequestsManagement = lazy(() => import("./pages/PrivacyRequestsManagement").then((module) => ({ default: module.PrivacyRequestsManagement })));
const RegisterPage = lazy(() => import("./pages/RegisterPage").then((module) => ({ default: module.RegisterPage })));
const ResearchDashboard = lazy(() => import("./pages/ResearchDashboard").then((module) => ({ default: module.ResearchDashboard })));
const RelationshipAssessmentPage = lazy(() => import("./pages/RelationshipAssessmentPage").then((module) => ({ default: module.RelationshipAssessmentPage })));
const ReportsManagement = lazy(() => import("./pages/ReportsManagement").then((module) => ({ default: module.ReportsManagement })));
const ReviewManagement = lazy(() => import("./pages/ReviewManagement").then((module) => ({ default: module.ReviewManagement })));
const RulesManagement = lazy(() => import("./pages/RulesManagement").then((module) => ({ default: module.RulesManagement })));
const ScalesReview = lazy(() => import("./pages/ScalesReview").then((module) => ({ default: module.ScalesReview })));
const SupervisionManagement = lazy(() => import("./pages/SupervisionManagement").then((module) => ({ default: module.SupervisionManagement })));
const WorksheetsManagement = lazy(() => import("./pages/WorksheetsManagement").then((module) => ({ default: module.WorksheetsManagement })));
const AiQaSandboxPage = lazy(() => import("./pages/AiQaSandboxPage").then((module) => ({ default: module.AiQaSandboxPage })));
const OfflineBenchmarkWorkbench = lazy(() => import("./pages/OfflineBenchmarkWorkbench").then((module) => ({ default: module.OfflineBenchmarkWorkbench })));
const ResearchMethodologyWorkbench = lazy(() => import("./pages/ResearchMethodologyWorkbench").then((module) => ({ default: module.ResearchMethodologyWorkbench })));
const ResearchAnalysisWorkbench = lazy(() => import("./pages/ResearchAnalysisWorkbench").then((module) => ({ default: module.ResearchAnalysisWorkbench })));
const SecurityPrivacyWorkbench = lazy(() => import("./pages/SecurityPrivacyWorkbench").then((module) => ({ default: module.SecurityPrivacyWorkbench })));
const ReliabilityReleaseWorkbench = lazy(() => import("./pages/ReliabilityReleaseWorkbench").then((module) => ({ default: module.ReliabilityReleaseWorkbench })));
const ExperienceGovernanceWorkbench = lazy(() => import("./pages/ExperienceGovernanceWorkbench").then((module) => ({ default: module.ExperienceGovernanceWorkbench })));
const OperationsGovernanceWorkbench = lazy(() => import("./pages/OperationsGovernanceWorkbench").then((module) => ({ default: module.OperationsGovernanceWorkbench })));
const CommerceOrdersManagement = lazy(() => import("./pages/CommerceOrdersManagement").then((module) => ({ default: module.CommerceOrdersManagement })));
const TherapeuticAssessmentWorkbench = lazy(() => import("./pages/TherapeuticAssessmentWorkbench").then((module) => ({ default: module.TherapeuticAssessmentWorkbench })));
const TherapeuticAssessmentQualityWorkbench = lazy(() => import("./pages/TherapeuticAssessmentQualityWorkbench").then((module) => ({ default: module.TherapeuticAssessmentQualityWorkbench })));
const CompanionHomePage = lazy(() => import("./pages/companion/CompanionHomePage").then((module) => ({ default: module.CompanionHomePage })));
const CompanionTopicPage = lazy(() => import("./pages/companion/CompanionTopicPage").then((module) => ({ default: module.CompanionTopicPage })));
const CompanionThermometerPage = lazy(() => import("./pages/companion/CompanionThermometerPage").then((module) => ({ default: module.CompanionThermometerPage })));
const CompanionDiaryPage = lazy(() => import("./pages/companion/CompanionDiaryPage").then((module) => ({ default: module.CompanionDiaryPage })));
const CompanionTrainingPage = lazy(() => import("./pages/companion/CompanionTrainingPage").then((module) => ({ default: module.CompanionTrainingPage })));
const CompanionLibraryPage = lazy(() => import("./pages/companion/CompanionLibraryPage").then((module) => ({ default: module.CompanionLibraryPage })));
const CompanionCoursesPage = lazy(() => import("./pages/companion/CompanionCoursesPage").then((module) => ({ default: module.CompanionCoursesPage })));
const CompanionGrowthPage = lazy(() => import("./pages/companion/CompanionGrowthPage").then((module) => ({ default: module.CompanionGrowthPage })));
const CompanionSupervisionPage = lazy(() => import("./pages/companion/CompanionSupervisionPage").then((module) => ({ default: module.CompanionSupervisionPage })));
const EmergencySupportPage = lazy(() => import("./pages/companion/EmergencySupportPage").then((module) => ({ default: module.EmergencySupportPage })));

interface AdminLink {
  href: string;
  label: string;
  match: (path: string) => boolean;
  roles?: string[];
}

const allAdminLinks: AdminLink[] = [
  { href: "/dashboard", label: "总览仪表盘", match: (p) => p === "/dashboard", roles: ["admin", "researcher", "supervisor"] },
  { href: "/diaries", label: "用户与记录", match: (p) => p === "/diaries" || p.startsWith("/diaries/"), roles: ["admin", "researcher"] },
  { href: "/feedback", label: "支持性反馈审核", match: (p) => p === "/feedback" || p.startsWith("/feedback/"), roles: ["admin", "researcher"] },
  { href: "/content/review", label: "内容审核总览", match: (p) => p === "/content/review", roles: ["admin", "researcher", "supervisor"] },
  { href: "/content/scales", label: "量表目录审核", match: (p) => p === "/content/scales", roles: ["admin", "researcher"] },
  { href: "/content/worksheets", label: "测评题库管理", match: (p) => p === "/content/worksheets", roles: ["admin"] },
  { href: "/content/cards", label: "训练卡管理", match: (p) => p === "/content/cards", roles: ["admin", "researcher"] },
  { href: "/supervision", label: "督导工作台", match: (p) => p === "/supervision" || p.startsWith("/supervision/"), roles: ["admin", "supervisor"] },
  { href: "/checkins", label: "练习记录", match: (p) => p === "/checkins", roles: ["admin", "researcher"] },
  { href: "/reports", label: "周度报告", match: (p) => p === "/reports", roles: ["admin", "researcher"] },
  { href: "/profiles", label: "学生画像", match: (p) => p === "/profiles" || p.startsWith("/profiles/"), roles: ["admin", "researcher", "supervisor"] },
  { href: "/reviews", label: "人工复核", match: (p) => p === "/reviews", roles: ["admin", "supervisor"] },
  { href: "/privacy-requests", label: "隐私申请", match: (p) => p === "/privacy-requests", roles: ["admin", "supervisor"] },
  { href: "/goals", label: "目标管理", match: (p) => p === "/goals", roles: ["admin", "researcher"] },
  { href: "/content/rules", label: "反馈规则", match: (p) => p === "/content/rules", roles: ["admin", "researcher"] },
  { href: "/ai-sandbox", label: "AI 合成沙盒", match: (p) => p === "/ai-sandbox", roles: ["admin", "researcher", "supervisor"] },
  { href: "/research/benchmarks", label: "离线算法基准", match: (p) => p === "/research/benchmarks", roles: ["admin", "researcher", "supervisor"] },
  { href: "/research/methodology", label: "研究方法冻结准备", match: (p) => p === "/research/methodology", roles: ["admin", "researcher", "supervisor"] },
  { href: "/research/analysis", label: "在线分析任务", match: (p) => p === "/research/analysis", roles: ["admin", "researcher", "supervisor"] },
  { href: "/research/therapeutic-assessment", label: "治疗性评估协作", match: (p) => p === "/research/therapeutic-assessment", roles: ["admin", "researcher", "supervisor"] },
  { href: "/research/therapeutic-assessment/quality", label: "评估质量监督", match: (p) => p === "/research/therapeutic-assessment/quality", roles: ["admin", "supervisor"] },
  { href: "/security/privacy", label: "安全与隐私防护", match: (p) => p === "/security/privacy", roles: ["admin", "researcher", "supervisor"] },
  { href: "/reliability/release", label: "可靠性与发布证据", match: (p) => p === "/reliability/release", roles: ["admin", "researcher", "supervisor"] },
  { href: "/system/experience", label: "体验与无障碍", match: (p) => p === "/system/experience", roles: ["admin", "researcher", "supervisor"] },
  { href: "/system/operations-governance", label: "运营治理", match: (p) => p === "/system/operations-governance", roles: ["admin", "researcher", "supervisor"] },
  { href: "/commerce-orders", label: "商业化订单", match: (p) => p === "/commerce-orders", roles: ["admin"] },
  { href: "/export", label: "数据导出", match: (p) => p === "/export", roles: ["admin", "researcher"] },
  { href: "/integration-test", label: "联调测试", match: (p) => p === "/integration-test", roles: ["admin"] },
  { href: "/privacy", label: "隐私中心", match: (p) => p === "/privacy" },
  { href: "/family", label: "家庭绑定", match: (p) => p === "/family" || p.startsWith("/family/"), roles: ["parent", "student"] },
];

const publicLinks: AdminLink[] = [
  { href: "/privacy", label: "隐私中心", match: (p) => p === "/privacy" },
  { href: "/login", label: "登录", match: (p) => p === "/login" },
  { href: "/register", label: "注册", match: (p) => p === "/register" },
];

const researcherWorkspaces = [
  { label: "待处理", paths: ["/dashboard", "/feedback", "/supervision", "/reviews", "/privacy-requests"] },
  { label: "参与者", paths: ["/diaries", "/goals", "/checkins", "/reports", "/profiles", "/family", "/privacy"] },
  { label: "内容", paths: ["/content/review", "/content/scales", "/content/worksheets", "/content/cards", "/content/rules"] },
  { label: "研究/导出", paths: ["/ai-sandbox", "/research/analysis", "/research/therapeutic-assessment", "/research/therapeutic-assessment/quality", "/research/benchmarks", "/research/methodology", "/export"] },
  { label: "系统状态", paths: ["/security/privacy", "/reliability/release", "/system/experience", "/system/operations-governance", "/commerce-orders", "/integration-test"] },
];

function groupedVisibleLinks(user: AuthUser | null, showcaseEnabled = false) {
  const links = visibleLinks(user, showcaseEnabled);
  return researcherWorkspaces.map((workspace) => ({ ...workspace, links: links.filter((link) => workspace.paths.includes(link.href)) })).filter((workspace) => workspace.links.length);
}

function visibleLinks(user: AuthUser | null, showcaseEnabled = false): AdminLink[] {
  if (!user || !user.role) return publicLinks;
  if (showcaseEnabled) return allAdminLinks;
  return allAdminLinks.filter((link) => !link.roles || link.roles.includes(user.role));
}

function findAdminLink(path: string): AdminLink | undefined {
  return allAdminLinks.find((link) => link.match(path));
}

function canAccessPath(link: AdminLink | undefined, user: AuthUser | null, showcaseEnabled = false): boolean {
  if (!link || !link.roles) return true;
  if (showcaseEnabled && user) return true;
  return Boolean(user?.role && link.roles.includes(user.role));
}

function AccessDeniedPage({ path, allowedRoles, user }: { path: string; allowedRoles: string[]; user: AuthUser | null }) {
  return (
    <section className="dashboardShell" aria-label="权限不足">
      <div className="dashboardHeader">
        <div>
          <p className="eyebrow">访问权限</p>
          <h1>{user ? "当前账号不能访问此页面" : "请先登录工作台"}</h1>
          <p className="summary">{user ? `你正在访问“${findAdminLink(path)?.label || "后台页面"}”。当前账号没有此页面的访问权限。` : "请使用项目负责人开通的研究者、督导或管理员账号登录。家长和学生可返回网站首页使用自己的入口。"}</p>
        </div>
        <div className="dashboardActions">
          <a className="secondaryButton" href="/">
            返回网站首页
          </a>
          <a className="primaryButton" href="/login">
            {user ? "切换账号" : "登录工作台"}
          </a>
        </div>
      </div>

      <div className="status error" role="alert">{user ? "此页面未向当前账号开放。" : "当前未登录，尚未加载后台数据。"}</div>

      <section className="guidanceBox" aria-label="权限说明">
        <h2>权限说明</h2>
        <p>允许角色：{allowedRoles.map(displayActorRole).join("、")}</p>
        <p>后台账号由项目负责人单独开通，不能通过普通注册获得。可执行的操作还取决于账号授权、数据归属及页面当前状态。</p>
      </section>
    </section>
  );
}

function RouteFallback() {
  return (
    <section className="dashboardShell" aria-live="polite" aria-label="页面加载中">
      <div className="status">正在加载页面...</div>
    </section>
  );
}

function App({ initialAuthUser, showcaseEnabled }: { initialAuthUser: AuthUser | null; showcaseEnabled: boolean }) {
  const [authUser, setAuthUser] = useState<AuthUser | null>(initialAuthUser);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [logoutBusy, setLogoutBusy] = useState(false);
  const path = usePathname();

  useEffect(() => {
    setAuthUser(getStoredAuthUser());
    setMobileNavOpen(false);
  }, [path]);

  const isLandingPath = path === "/";
  const isCompanionPath = path === "/companion" || path.startsWith("/companion/");
  const isEmergencyPath = path === "/emergency";
  const isAboutStudyPath = path === "/about-study";
  const isParentAssessmentPath = path === "/assessment";
  const isParentReportPath = path.startsWith("/assessment/report/");
  const isStudentEntryPath = path === "/student";
  const isStudentAssessmentPath = path === "/student/assessment";
  const isStudentReportPath = path.startsWith("/student/report/");
  const isRelationshipAssessmentPath = path === "/relationship-assessment";
  const isDashboardPath = path === "/dashboard";
  const isDiariesPath = path === "/diaries" || path.startsWith("/diaries/");
  const isCheckinsPath = path === "/checkins";
  const isSupervisionPath = path === "/supervision" || path.startsWith("/supervision/");
  const isContentReviewPath = path === "/content/review";
  const isScalesPath = path === "/content/scales";
  const isWorksheetsPath = path === "/content/worksheets";
  const isCardsPath = path === "/content/cards";
  const isRulesPath = path === "/content/rules";
  const isExportPath = path === "/export";
  const isReportsPath = path === "/reports";
  const isProfilesPath = path === "/profiles" || path.startsWith("/profiles/");
  const isReviewsPath = path === "/reviews";
  const isFeedbackPath = path === "/feedback";
  const isPrivacyRequestsPath = path === "/privacy-requests";
  const isFamilyPath = path === "/family" || path.startsWith("/family/");
  const isAiQaSandboxPath = path === "/ai-sandbox";
  const isOfflineBenchmarkPath = path === "/research/benchmarks";
  const isResearchMethodologyPath = path === "/research/methodology";
  const isResearchAnalysisPath = path === "/research/analysis";
  const isTherapeuticAssessmentPath = path === "/research/therapeutic-assessment";
  const isTherapeuticAssessmentQualityPath = path === "/research/therapeutic-assessment/quality";
  const isSecurityPrivacyPath = path === "/security/privacy";
  const isReliabilityReleasePath = path === "/reliability/release";
  const isExperienceGovernancePath = path === "/system/experience";
  const isOperationsGovernancePath = path === "/system/operations-governance";
  const isCommerceOrdersPath = path === "/commerce-orders";
  const isKnownAdminPath = [
    "/dashboard",
    "/goals",
    "/diaries",
    "/feedback",
    "/checkins",
    "/reports",
    "/profiles",
    "/reviews",
    "/privacy-requests",
    "/supervision",
    "/content/review",
    "/content/scales",
    "/content/worksheets",
    "/content/cards",
    "/content/rules",
    "/export",
    "/integration-test",
    "/family",
    "/ai-sandbox",
    "/research/benchmarks",
    "/research/methodology",
    "/research/analysis",
    "/research/therapeutic-assessment",
    "/research/therapeutic-assessment/quality",
    "/security/privacy",
    "/reliability/release",
    "/system/experience",
    "/system/operations-governance",
    "/commerce-orders",
  ].some((route) => path === route || path.startsWith(`${route}/`));
  const matchedAdminLink = findAdminLink(path);
  const shouldBlockAdminPath = isKnownAdminPath && matchedAdminLink && !canAccessPath(matchedAdminLink, authUser, showcaseEnabled);
  const shouldRenderDeferredAdmin =
    isKnownAdminPath &&
    !isDashboardPath &&
    path !== "/goals" &&
    !isDiariesPath &&
    !isFeedbackPath &&
    !isCheckinsPath &&
    !isReportsPath &&
    !isProfilesPath &&
    !isReviewsPath &&
    !isPrivacyRequestsPath &&
    !isFamilyPath &&
    !isAiQaSandboxPath &&
    !isOfflineBenchmarkPath &&
    !isResearchMethodologyPath &&
    !isResearchAnalysisPath &&
    !isTherapeuticAssessmentPath &&
    !isTherapeuticAssessmentQualityPath &&
    !isSecurityPrivacyPath &&
    !isReliabilityReleasePath &&
    !isExperienceGovernancePath &&
    !isOperationsGovernancePath &&
    !isCommerceOrdersPath &&
    !isSupervisionPath &&
    !isContentReviewPath &&
    !isScalesPath &&
    !isWorksheetsPath &&
    !isCardsPath &&
    !isRulesPath &&
    !isExportPath &&
    path !== "/integration-test";

  async function handleLogout() {
    if (!authUser || logoutBusy) return;
    setLogoutBusy(true);
    try {
      await safeHomeApi.logout();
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

  const pageContent = shouldBlockAdminPath ? (
    <AccessDeniedPage path={path} allowedRoles={matchedAdminLink.roles || []} user={authUser} />
  ) : (
    <>
      {isLandingPath ? <LandingPage /> : null}
      {path === "/companion" ? <CompanionHomePage /> : null}
      {path === "/companion/topic" ? <CompanionTopicPage /> : null}
      {path === "/companion/thermometer" ? <CompanionThermometerPage /> : null}
      {path === "/companion/diary" ? <CompanionDiaryPage /> : null}
      {path === "/companion/training" ? <CompanionTrainingPage /> : null}
      {path === "/companion/library" ? (
        <CompanionShell
          title="内容库 · 知识卡、陪伴故事与说法速查"
          subtitle="64 张双版知识卡 · 19 篇陪伴故事 · 10 场景 186 句说法与 48 组换法"
        >
          <CompanionLibraryPage />
        </CompanionShell>
      ) : null}
      {path === "/companion/courses" ? (
        <CompanionShell
          title="主题短课与分节引导书写"
          subtitle="5 门 15 节循证短课 · 3 个分节书写反思项目"
        >
          <CompanionCoursesPage />
        </CompanionShell>
      ) : null}
      {path === "/companion/growth" ? (
        <CompanionShell
          title="看见变化、周报与 4 周安心方案"
          subtitle="28 天个人基线 · 同行场景计数 · 近 30 天深度规律报告"
        >
          <CompanionGrowthPage />
        </CompanionShell>
      ) : null}
      {path === "/companion/supervision" ? <CompanionSupervisionPage /> : null}
      {isEmergencyPath ? <EmergencySupportPage /> : null}
      {isAboutStudyPath ? <AboutStudyPage /> : null}
      {path === "/login" ? <LoginPage /> : null}
      {path === "/register" ? <RegisterPage /> : null}
      {path === "/privacy" ? <PrivacyCenterPage /> : null}
      {isParentAssessmentPath ? <ParentAssessmentPage /> : null}
      {isParentReportPath ? <ParentReportPage /> : null}
      {isStudentEntryPath ? <StudentEntryPage /> : null}
      {isStudentAssessmentPath ? <StudentAssessmentPage /> : null}
      {isStudentReportPath ? <StudentReportPage /> : null}
      {isRelationshipAssessmentPath ? <RelationshipAssessmentPage /> : null}
      {isDashboardPath ? <ResearchDashboard /> : null}
      {path === "/goals" ? <GoalsManagement /> : null}
      {isFeedbackPath ? <FeedbackManagement /> : null}
      {isCheckinsPath ? <CheckinsManagement /> : null}
      {isSupervisionPath ? <SupervisionManagement /> : null}
      {isContentReviewPath ? <ContentReviewOverview /> : null}
      {isScalesPath ? <ScalesReview /> : null}
      {isWorksheetsPath ? <WorksheetsManagement /> : null}
      {isCardsPath ? <CardsManagement /> : null}
      {isRulesPath ? <RulesManagement /> : null}
      {isExportPath ? <ExportManagement /> : null}
      {isReportsPath ? <ReportsManagement /> : null}
      {isProfilesPath ? <ProfilesManagement /> : null}
      {isReviewsPath ? <ReviewManagement /> : null}
      {isPrivacyRequestsPath ? <PrivacyRequestsManagement /> : null}
      {isFamilyPath ? <FamilyBindPage /> : null}
      {isAiQaSandboxPath ? <AiQaSandboxPage /> : null}
      {isOfflineBenchmarkPath ? <OfflineBenchmarkWorkbench /> : null}
      {isResearchMethodologyPath ? <ResearchMethodologyWorkbench /> : null}
      {isResearchAnalysisPath ? <ResearchAnalysisWorkbench /> : null}
      {isTherapeuticAssessmentPath ? <TherapeuticAssessmentWorkbench /> : null}
      {isTherapeuticAssessmentQualityPath ? <TherapeuticAssessmentQualityWorkbench /> : null}
      {isSecurityPrivacyPath ? <SecurityPrivacyWorkbench /> : null}
      {isReliabilityReleasePath ? <ReliabilityReleaseWorkbench /> : null}
      {isExperienceGovernancePath ? <ExperienceGovernanceWorkbench /> : null}
      {isOperationsGovernancePath ? <OperationsGovernanceWorkbench /> : null}
      {isCommerceOrdersPath ? <CommerceOrdersManagement /> : null}
      {path === "/integration-test" ? <IntegrationSmokeTest /> : null}
      {isDiariesPath ? <AdminDashboard /> : null}
      {shouldRenderDeferredAdmin ? <DeferredAdminPage path={path} /> : null}
    </>
  );
  const suspendedPageContent = (
    <ErrorBoundary key={path}>
      <Suspense fallback={<PageSkeleton />}>{pageContent}</Suspense>
    </ErrorBoundary>
  );

  if (isCompanionPath || isEmergencyPath) {
    return (
      <>
        <a className="skipLink" href="#main-content">跳到主要内容</a>
        <div className="webPageContent" data-route={path} id="main-content">{suspendedPageContent}</div>
      </>
    );
  }

  if (!isKnownAdminPath) {
    return (
      <>
        <a className="skipLink" href="#main-content">跳到主要内容</a>
        <main className={`page landingMode${isLandingPath ? " homeMode" : ""}`} id="main-content" data-web-ui>
          {!isLandingPath && !isStudentEntryPath && !isAboutStudyPath ? <SiteHeader /> : null}
          {authUser && path !== "/login" && path !== "/register" ? (
            <div className="publicSessionBar">
              <span>当前已登录</span>
              <button
                className="secondaryButton"
                type="button"
                disabled={logoutBusy}
                onClick={() => { void handleLogout(); }}
              >
                {logoutBusy ? "正在退出…" : "退出登录"}
              </button>
            </div>
          ) : null}
          <div className="webPageContent" data-route={path}>{suspendedPageContent}</div>
          {!isLandingPath ? <SiteFooter /> : null}
        </main>
      </>
    );
  }

  return (
    <>
      <a className="skipLink" href="#main-content">跳到主要内容</a>
      <main className="adminWorkspace" id="main-content" data-web-ui>
      <aside className="adminSidebar" aria-label="后台导航" onKeyDown={(event) => {
        if (event.key === "Escape" && mobileNavOpen) {
          event.preventDefault();
          setMobileNavOpen(false);
          event.currentTarget.querySelector<HTMLButtonElement>(".adminNavToggle")?.focus();
        }
      }}>
        <SiteBrand href="/dashboard" />
        <button
          className="adminNavToggle"
          type="button"
          aria-expanded={mobileNavOpen}
          aria-controls="admin-function-nav"
          onClick={() => setMobileNavOpen((current) => !current)}
        >
          <span>{mobileNavOpen ? "收起导航" : "打开导航"}</span>
          <span aria-hidden="true">{mobileNavOpen ? "−" : "+"}</span>
        </button>
        <nav className={`adminNav ${mobileNavOpen ? "isOpen" : ""}`} id="admin-function-nav" aria-label="后台功能导航">
          {groupedVisibleLinks(authUser, showcaseEnabled).map((workspace) => (
            <section className="adminNavGroup" aria-label={workspace.label} key={workspace.label}>
              <strong className="adminNavGroupLabel">{workspace.label}</strong>
              {workspace.links.map((link) => (
                <a className={link.match(path) ? "active" : ""} aria-current={link.match(path) ? "page" : undefined} href={link.href} key={link.href}>
                  <UiIcon name={navigationIcon(link.href)} size={18} />
                  {link.label}
                </a>
              ))}
            </section>
          ))}
          <a href="/">
            <UiIcon name="home" size={18} />
            网站首页
          </a>
        </nav>
        <section className="adminPrinciple" aria-label="平台原则">
          <strong>非诊断支持原则</strong>
          <span>所有反馈都保持非评判、支持性表达</span>
        </section>
      </aside>
      <section className="adminMain">
        <header className="adminTopbar">
<div className="workspaceBreadcrumb"><span>工作台</span><span aria-hidden="true">/</span><strong>{matchedAdminLink?.label || "工作台"}</strong></div>
          <div className="workspaceAccount"><span className="workspaceRole">{authUser ? displayActorRole(authUser.role) : "未登录"}</span>

          {authUser ? (
            <button
              className="secondaryButton"
              type="button"
              disabled={logoutBusy}
              onClick={() => { void handleLogout(); }}
            >
              {logoutBusy ? "正在退出…" : "退出登录"}
            </button>
          ) : null}
          </div>
        </header>
        <div className="webPageContent" data-route={path}>{suspendedPageContent}</div>
      </section>
      </main>
    </>
  );
}

const root = createRoot(document.getElementById("root") as HTMLElement);

function renderApp(authUser: AuthUser | null, showcaseEnabled = false) {
  root.render(
    <React.StrictMode>
      <ErrorBoundary>
        <RouterProvider>
          <App initialAuthUser={authUser} showcaseEnabled={showcaseEnabled} />
        </RouterProvider>
      </ErrorBoundary>
    </React.StrictMode>,
  );
}

async function bootstrapAuth() {
  const showcase = await safeHomeApi.getShowcaseAccess().catch(() => ({ enabled: false }));
  const token = getStoredAuthToken();
  if (!token) {
    renderApp(null, showcase.enabled);
    return;
  }

  try {
    const user = await safeHomeApi.getCurrentUser();
    saveAuthSession(token, user);
    renderApp(user, showcase.enabled);
  } catch (error) {
    if (error instanceof SafeHomeApiError && error.status === 401) {
      clearAuthSession();
    }
    renderApp(null, showcase.enabled);
  }
}

void bootstrapAuth();
