// Author: Antigravity | Date: 2026-12-12 | Tool created by Antigravity
// 方案 B 统一全量构建入口（默认 `vite build` → dist/；`vite build --mode internal-admin` → dist-admin/）。
// 完整挂载首页、全部 9 个家长工作台与安全支持页（含 7 个恢复精修页）、5 秒分诊与图谱样张、隐私/登录、测评以及 28 个内部后台与科研工作台页面。
// 新入口只经由 services/domainApi 分域 facade 调用旧 client，不直接依赖 services/safehomeApi。
import React, { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import {
  AdminCommandPalette,
  type CommandPaletteAction,
  type CommandPaletteItem,
} from "../components/admin/AdminCommandPalette";
import { isEditableKeyboardTarget } from "../components/admin/WorkbenchPrimitives";
import { ErrorBoundary, lazyWithRetry as lazy } from "../components/ErrorBoundary";
import { PageSkeleton, SiteBrand, SiteFooter, SiteHeader, UiIcon, type SiteStaffLink } from "../components/WebUi";
import { navigate, usePathname } from "../router";
import {
  clearAuthSession,
  clearPendingLogoutForUser,
  getStoredAuthToken,
  getStoredAuthUser,
  markPendingLogout,
  saveAuthSession,
  type AuthUser,
} from "../services/authState";
import { participantApi, researchApi } from "../services/domainApi";
import { displayActorRole } from "../utils/displayLabels";
import { isUnauthorized, type AppMode, type EntryProps } from "./entryTypes";
import "../styles/companion.css";
import "../styles/admin-workbench.css";

export const APP_MODE: AppMode = "internal-admin";

const SIDEBAR_COLLAPSE_KEY = "safehome:admin-sidebar-collapsed";
const ADMIN_REFRESH_EVENT = "safehome:admin-refresh";

const AdminDashboard = lazy(() => import("../pages/AdminDashboard").then((module) => ({ default: module.AdminDashboard })));
const CardsManagement = lazy(() => import("../pages/CardsManagement").then((module) => ({ default: module.CardsManagement })));
const CheckinsManagement = lazy(() => import("../pages/CheckinsManagement").then((module) => ({ default: module.CheckinsManagement })));
const ContentReviewOverview = lazy(() => import("../pages/ContentReviewOverview").then((module) => ({ default: module.ContentReviewOverview })));
const DeferredAdminPage = lazy(() => import("../pages/DeferredAdminPage").then((module) => ({ default: module.DeferredAdminPage })));
const ExportManagement = lazy(() => import("../pages/ExportManagement").then((module) => ({ default: module.ExportManagement })));
const FeedbackManagement = lazy(() => import("../pages/FeedbackManagement").then((module) => ({ default: module.FeedbackManagement })));
const GoalsManagement = lazy(() => import("../pages/GoalsManagement").then((module) => ({ default: module.GoalsManagement })));
const IntegrationSmokeTest = lazy(() => import("../pages/IntegrationSmokeTest").then((module) => ({ default: module.IntegrationSmokeTest })));
const LandingPage = lazy(() => import("../pages/LandingPage").then((module) => ({ default: module.LandingPage })));
const ProfilesManagement = lazy(() => import("../pages/ProfilesManagement").then((module) => ({ default: module.ProfilesManagement })));
const AboutStudyPage = lazy(() => import("../pages/ReadFeedbackIntegrationPages").then((module) => ({ default: module.AboutStudyPage })));
const AssessmentCenterPage = lazy(() => import("../pages/AssessmentCenterPage").then((module) => ({ default: module.AssessmentCenterPage })));
const ParentAssessmentPage = lazy(() => import("../pages/ReadFeedbackIntegrationPages").then((module) => ({ default: module.ParentAssessmentPage })));
const ParentReportPage = lazy(() => import("../pages/ReadFeedbackIntegrationPages").then((module) => ({ default: module.ParentReportPage })));
const StudentAssessmentPage = lazy(() => import("../pages/ReadFeedbackIntegrationPages").then((module) => ({ default: module.StudentAssessmentPage })));
const StudentEntryPage = lazy(() => import("../pages/ReadFeedbackIntegrationPages").then((module) => ({ default: module.StudentEntryPage })));
const StudentReportPage = lazy(() => import("../pages/ReadFeedbackIntegrationPages").then((module) => ({ default: module.StudentReportPage })));
const FamilyBindPage = lazy(() => import("../pages/FamilyBindPage").then((module) => ({ default: module.FamilyBindPage })));
const LoginPage = lazy(() => import("../pages/LoginPage").then((module) => ({ default: module.LoginPage })));
const PrivacyCenterPage = lazy(() => import("../pages/PrivacyCenterPage").then((module) => ({ default: module.PrivacyCenterPage })));
const PrivacyRequestsManagement = lazy(() => import("../pages/PrivacyRequestsManagement").then((module) => ({ default: module.PrivacyRequestsManagement })));
const RegisterPage = lazy(() => import("../pages/RegisterPage").then((module) => ({ default: module.RegisterPage })));
const ResearchDashboard = lazy(() => import("../pages/ResearchDashboard").then((module) => ({ default: module.ResearchDashboard })));
const RelationshipAssessmentPage = lazy(() => import("../pages/RelationshipAssessmentPage").then((module) => ({ default: module.RelationshipAssessmentPage })));
const ReportsManagement = lazy(() => import("../pages/ReportsManagement").then((module) => ({ default: module.ReportsManagement })));
const ReviewManagement = lazy(() => import("../pages/ReviewManagement").then((module) => ({ default: module.ReviewManagement })));
const RulesManagement = lazy(() => import("../pages/RulesManagement").then((module) => ({ default: module.RulesManagement })));
const ScalesReview = lazy(() => import("../pages/ScalesReview").then((module) => ({ default: module.ScalesReview })));
const SupervisionManagement = lazy(() => import("../pages/SupervisionManagement").then((module) => ({ default: module.SupervisionManagement })));
const WorksheetsManagement = lazy(() => import("../pages/WorksheetsManagement").then((module) => ({ default: module.WorksheetsManagement })));
const OfflineBenchmarkWorkbench = lazy(() => import("../pages/OfflineBenchmarkWorkbench").then((module) => ({ default: module.OfflineBenchmarkWorkbench })));
const ResearchMethodologyWorkbench = lazy(() => import("../pages/ResearchMethodologyWorkbench").then((module) => ({ default: module.ResearchMethodologyWorkbench })));
const ResearchAnalysisWorkbench = lazy(() => import("../pages/ResearchAnalysisWorkbench").then((module) => ({ default: module.ResearchAnalysisWorkbench })));
const SecurityPrivacyWorkbench = lazy(() => import("../pages/SecurityPrivacyWorkbench").then((module) => ({ default: module.SecurityPrivacyWorkbench })));
const ReliabilityReleaseWorkbench = lazy(() => import("../pages/ReliabilityReleaseWorkbench").then((module) => ({ default: module.ReliabilityReleaseWorkbench })));
const ExperienceGovernanceWorkbench = lazy(() => import("../pages/ExperienceGovernanceWorkbench").then((module) => ({ default: module.ExperienceGovernanceWorkbench })));
const OperationsGovernanceWorkbench = lazy(() => import("../pages/OperationsGovernanceWorkbench").then((module) => ({ default: module.OperationsGovernanceWorkbench })));
const CommerceOrdersManagement = lazy(() => import("../pages/CommerceOrdersManagement").then((module) => ({ default: module.CommerceOrdersManagement })));
const TherapeuticAssessmentWorkbench = lazy(() => import("../pages/TherapeuticAssessmentWorkbench").then((module) => ({ default: module.TherapeuticAssessmentWorkbench })));
const TherapeuticAssessmentQualityWorkbench = lazy(() => import("../pages/TherapeuticAssessmentQualityWorkbench").then((module) => ({ default: module.TherapeuticAssessmentQualityWorkbench })));
const CompanionHomePage = lazy(() => import("../pages/companion/CompanionHomePage").then((module) => ({ default: module.CompanionHomePage })));
const CompanionTopicPage = lazy(() => import("../pages/companion/CompanionTopicPage").then((module) => ({ default: module.CompanionTopicPage })));
const CompanionThermometerPage = lazy(() => import("../pages/companion/CompanionThermometerPage").then((module) => ({ default: module.CompanionThermometerPage })));
const CompanionDiaryPage = lazy(() => import("../pages/companion/CompanionDiaryPage").then((module) => ({ default: module.CompanionDiaryPage })));
const CompanionTrainingPage = lazy(() => import("../pages/companion/CompanionTrainingPage").then((module) => ({ default: module.CompanionTrainingPage })));
const CompanionLibraryPage = lazy(() => import("../pages/companion/CompanionLibraryPage").then((module) => ({ default: module.CompanionLibraryPage })));
const CompanionCoursesPage = lazy(() => import("../pages/companion/CompanionCoursesPage").then((module) => ({ default: module.CompanionCoursesPage })));
const CompanionGrowthPage = lazy(() => import("../pages/companion/CompanionGrowthPage").then((module) => ({ default: module.CompanionGrowthPage })));
const CompanionSupervisionPage = lazy(() => import("../pages/companion/CompanionSupervisionPage").then((module) => ({ default: module.CompanionSupervisionPage })));
const EmergencySupportPage = lazy(() => import("../pages/companion/EmergencySupportPage").then((module) => ({ default: module.EmergencySupportPage })));
const H5TriagePage = lazy(() => import("../pages/h5/H5TriagePage").then((module) => ({ default: module.H5TriagePage })));
const H5CheckoutPage = lazy(() => import("../pages/h5/H5CheckoutPage").then((module) => ({ default: module.H5CheckoutPage })));

interface AdminLink {
  href: string;
  label: string;
  match: (path: string) => boolean;
  roles?: string[];
}

const STAFF_LINK: SiteStaffLink = { href: "/dashboard", label: "研究者平台" };

const allAdminLinks: AdminLink[] = [
  { href: "/dashboard", label: "总览仪表盘", match: (p) => p === "/dashboard", roles: ["admin", "researcher", "supervisor"] },
  { href: "/diaries", label: "情绪记录", match: (p) => p === "/diaries" || p.startsWith("/diaries/"), roles: ["admin", "researcher"] },
  { href: "/feedback", label: "支持性反馈", match: (p) => p === "/feedback" || p.startsWith("/feedback/"), roles: ["admin", "researcher", "supervisor"] },
  { href: "/content/review", label: "内容审核总览", match: (p) => p === "/content/review", roles: ["admin", "researcher", "supervisor"] },
  { href: "/content/scales", label: "量表目录审核", match: (p) => p === "/content/scales", roles: ["admin", "researcher"] },
  { href: "/content/worksheets", label: "测评题库管理", match: (p) => p === "/content/worksheets", roles: ["admin"] },
  { href: "/content/cards", label: "训练卡管理", match: (p) => p === "/content/cards", roles: ["admin", "researcher"] },
  { href: "/supervision", label: "督导工作台", match: (p) => p === "/supervision" || p.startsWith("/supervision/"), roles: ["admin", "supervisor"] },
  { href: "/checkins", label: "练习记录", match: (p) => p === "/checkins", roles: ["admin", "researcher"] },
  { href: "/reports", label: "周报记录", match: (p) => p === "/reports", roles: ["admin", "researcher"] },
  { href: "/profiles", label: "学生画像", match: (p) => p === "/profiles" || p.startsWith("/profiles/"), roles: ["admin", "researcher", "supervisor"] },
  { href: "/reviews", label: "人工复核", match: (p) => p === "/reviews", roles: ["admin", "supervisor"] },
  { href: "/privacy-requests", label: "隐私申请", match: (p) => p === "/privacy-requests", roles: ["admin", "supervisor"] },
  { href: "/goals", label: "目标管理", match: (p) => p === "/goals", roles: ["admin", "researcher"] },
  { href: "/content/rules", label: "反馈规则", match: (p) => p === "/content/rules", roles: ["admin", "researcher"] },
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

const SYSTEM_GOVERNANCE_PATHS = [
  "/security/privacy",
  "/reliability/release",
  "/system/experience",
  "/system/operations-governance",
] as const;

const researcherWorkspaces = [
  { label: "待处理", paths: ["/dashboard", "/feedback", "/supervision", "/reviews", "/privacy-requests"] },
  { label: "参与者", paths: ["/diaries", "/goals", "/checkins", "/reports", "/profiles"] },
  { label: "内容", paths: ["/content/review", "/content/scales", "/content/worksheets", "/content/cards", "/content/rules"] },
  { label: "研究/导出", paths: ["/research/analysis", "/research/therapeutic-assessment", "/research/therapeutic-assessment/quality", "/research/benchmarks", "/research/methodology", "/export"] },
  {
    label: "系统状态",
    paths: ["/commerce-orders", "/integration-test", ...SYSTEM_GOVERNANCE_PATHS],
    foldedPaths: SYSTEM_GOVERNANCE_PATHS as readonly string[],
    foldedLabel: "工程治理与发布检查",
  },
];

const KNOWN_ADMIN_ROUTES = [
  "/dashboard", "/goals", "/diaries", "/feedback", "/checkins", "/reports", "/profiles", "/reviews", "/privacy-requests",
  "/supervision", "/content/review", "/content/scales", "/content/worksheets", "/content/cards", "/content/rules", "/export",
  "/integration-test", "/research/benchmarks", "/research/methodology", "/research/analysis",
  "/research/therapeutic-assessment", "/research/therapeutic-assessment/quality", "/security/privacy", "/reliability/release",
  "/system/experience", "/system/operations-governance", "/commerce-orders",
];

const exact = (route: string) => (path: string) => path === route;
const prefix = (route: string) => (path: string) => path === route || path.startsWith(`${route}/`);

// 与原 main.tsx 的匹配语义保持一致：日记、督导、画像、家庭绑定按前缀匹配，其余精确匹配；未命中的已知后台路径渲染 DeferredAdminPage。
const ADMIN_PAGES: ReadonlyArray<readonly [(path: string) => boolean, React.ComponentType]> = [
  [exact("/dashboard"), ResearchDashboard],
  [exact("/goals"), GoalsManagement],
  [exact("/feedback"), FeedbackManagement],
  [exact("/checkins"), CheckinsManagement],
  [prefix("/supervision"), SupervisionManagement],
  [exact("/content/review"), ContentReviewOverview],
  [exact("/content/scales"), ScalesReview],
  [exact("/content/worksheets"), WorksheetsManagement],
  [exact("/content/cards"), CardsManagement],
  [exact("/content/rules"), RulesManagement],
  [exact("/export"), ExportManagement],
  [exact("/reports"), ReportsManagement],
  [prefix("/profiles"), ProfilesManagement],
  [exact("/reviews"), ReviewManagement],
  [exact("/privacy-requests"), PrivacyRequestsManagement],
  [exact("/research/benchmarks"), OfflineBenchmarkWorkbench],
  [exact("/research/methodology"), ResearchMethodologyWorkbench],
  [exact("/research/analysis"), ResearchAnalysisWorkbench],
  [exact("/research/therapeutic-assessment"), TherapeuticAssessmentWorkbench],
  [exact("/research/therapeutic-assessment/quality"), TherapeuticAssessmentQualityWorkbench],
  [exact("/security/privacy"), SecurityPrivacyWorkbench],
  [exact("/reliability/release"), ReliabilityReleaseWorkbench],
  [exact("/system/experience"), ExperienceGovernanceWorkbench],
  [exact("/system/operations-governance"), OperationsGovernanceWorkbench],
  [exact("/commerce-orders"), CommerceOrdersManagement],
  [exact("/integration-test"), IntegrationSmokeTest],
  [prefix("/diaries"), AdminDashboard],
];

function navigationIcon(path: string) {
  if (path === "/dashboard") return "overview";
  if (path.includes("privacy") || path.includes("security") || path === "/reviews") return "shield";
  if (path.includes("research") || path === "/reports" || path.includes("reliability")) return "chart";
  if (path.includes("content")) return "book";
  if (path.includes("supervision") || path.includes("feedback")) return "message";
  if (path === "/goals") return "target";
  if (path.includes("profiles") || path.includes("family")) return "people";
  if (path.includes("system") || path.includes("integration")) return "settings";
  if (path === "/export") return "download";
  if (path === "/checkins") return "check";
  return "document";
}

function visibleLinks(user: AuthUser | null, showcaseEnabled = false): AdminLink[] {
  if (!user || !user.role) return publicLinks;
  if (showcaseEnabled) return allAdminLinks;
  return allAdminLinks.filter((link) => !link.roles || link.roles.includes(user.role));
}

function groupedVisibleLinks(user: AuthUser | null, showcaseEnabled = false) {
  const links = visibleLinks(user, showcaseEnabled);
  return researcherWorkspaces
    .map((workspace) => ({ ...workspace, links: links.filter((link) => workspace.paths.includes(link.href)) }))
    .filter((workspace) => workspace.links.length);
}

function findAdminLink(path: string): AdminLink | undefined {
  return allAdminLinks.find((link) => link.match(path));
}

function canAccessPath(link: AdminLink | undefined, user: AuthUser | null, showcaseEnabled = false): boolean {
  if (!link || !link.roles) return true;
  if (showcaseEnabled && user) return true;
  return Boolean(user?.role && link.roles.includes(user.role));
}

function readStoredSidebarCollapsed(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.localStorage.getItem(SIDEBAR_COLLAPSE_KEY) === "1";
  } catch {
    return false;
  }
}

function recentRoutesStorageKey(userId?: string | null): string {
  return `safehome:admin-recent:${userId ? String(userId) : "guest"}`;
}

function readRecentRoutes(userId?: string | null): string[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(recentRoutesStorageKey(userId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is string => typeof item === "string" && item.startsWith("/")).slice(0, 4);
  } catch {
    return [];
  }
}

function writeRecentRoutes(userId: string | null | undefined, routes: string[]): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(recentRoutesStorageKey(userId), JSON.stringify(routes.slice(0, 4)));
  } catch {
    // Ignore storage quota errors.
  }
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
          <a className="secondaryButton" href="/">返回网站首页</a>
          <a className="primaryButton" href="/login">{user ? "切换账号" : "登录工作台"}</a>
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

function KeyboardShortcutsModal({
  open,
  shortcutLabel,
  onClose,
}: {
  open: boolean;
  shortcutLabel: string;
  onClose: () => void;
}) {
  const reducedMotion = useReducedMotion();

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  const rows: ReadonlyArray<{ keys: string; desc: string }> = [
    { keys: shortcutLabel, desc: "打开或关闭工作台快速跳转命令面板" },
    { keys: "[", desc: "折叠或展开左侧导航栏（桌面端）" },
    { keys: "?", desc: "打开或关闭快捷键说明面板" },
    { keys: "J / K", desc: "在总览待处理队列中快速切换上一条 / 下一条工单" },
    { keys: "/", desc: "快速聚焦当前工作台的参与者搜索框" },
    { keys: "Esc", desc: "关闭当前抽屉、命令面板或弹窗" },
  ];

  return (
    <AnimatePresence>
      {open ? (
        <motion.div
          className="adminCmdBackdrop"
          role="dialog"
          aria-modal="true"
          aria-label="工作台快捷键说明"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: reducedMotion ? 0.01 : 0.14 }}
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) onClose();
          }}
        >
          <motion.div
            className="adminCmdDialog adminShortcutDialog"
            initial={reducedMotion ? { opacity: 0 } : { opacity: 0, y: -8, scale: 0.985 }}
            animate={reducedMotion ? { opacity: 1 } : { opacity: 1, y: 0, scale: 1 }}
            exit={reducedMotion ? { opacity: 0 } : { opacity: 0, y: -6, scale: 0.985 }}
            transition={{ duration: reducedMotion ? 0.01 : 0.16, ease: [0.22, 1, 0.36, 1] }}
          >
            <div className="adminShortcutHead">
              <div>
                <h2>工作台快捷键</h2>
                <p>在非输入框状态下可直接使用以下键盘导航。</p>
              </div>
              <button type="button" className="wbGhostBtn" onClick={onClose} aria-label="关闭快捷键说明">
                关闭
              </button>
            </div>
            <div className="adminShortcutList">
              {rows.map((row) => (
                <div className="adminShortcutRow" key={row.keys}>
                  <span>{row.desc}</span>
                  <kbd className="adminCmdHintKey">{row.keys}</kbd>
                </div>
              ))}
            </div>
          </motion.div>
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
}

export async function bootstrapEntry(): Promise<EntryProps> {
  const token = getStoredAuthToken();
  if (!token) return { initialAuthUser: null, showcaseEnabled: false };
  try {
    const user = await participantApi.getCurrentUser();
    saveAuthSession(token, user);
    return { initialAuthUser: user, showcaseEnabled: false };
  } catch (error) {
    if (isUnauthorized(error)) clearAuthSession();
    return { initialAuthUser: null, showcaseEnabled: false };
  }
}

function resolveDocumentTitle(path: string, matchedAdminLink?: AdminLink): string {
  const clean = path.length > 1 ? path.replace(/\/+$/, "") : path;
  if (clean === "/") return "心安处｜家庭情绪稳态与亲子轻练习";
  if (clean === "/companion") return "今日工作台｜心安处";
  if (clean === "/companion/topic") return "松动完美工坊｜心安处";
  if (clean === "/companion/library") return "内容库｜心安处";
  if (clean === "/companion/courses") return "主题短课｜心安处";
  if (clean === "/companion/training") return "练习卡库｜心安处";
  if (clean === "/companion/growth") return "变化与复盘｜心安处";
  if (clean === "/companion/thermometer") return "情绪温度计｜心安处";
  if (clean === "/companion/diary") return "记一件事｜心安处";
  if (clean === "/companion/supervision") return "督导补充｜心安处";
  if (clean === "/emergency") return "紧急求助｜心安处";
  if (clean === "/h5/triage") return "5 秒分诊｜心安处";
  if (clean === "/h5/checkout") return "个人养育压力模式图谱｜心安处";
  if (clean === "/privacy") return "隐私中心｜心安处";
  if (clean === "/family" || clean.startsWith("/family/")) return "家庭绑定｜心安处";
  if (clean === "/login") return "登录｜心安处";
  if (clean === "/register") return "注册｜心安处";
  if (clean === "/assessment" || clean.startsWith("/assessment/report/")) return "支持性测评｜心安处";
  if (clean === "/student" || clean.startsWith("/student/")) return "学生支持性画像｜心安处";
  if (clean === "/about-study") return "研究参与说明｜心安处";
  if (clean === "/relationship-assessment") return "大学生关系探索测评｜心安处";
  if (matchedAdminLink) return `${matchedAdminLink.label}｜心安处`;
  return "心安处｜家庭情绪稳态与亲子轻练习";
}

export function EntryApp({ initialAuthUser, showcaseEnabled }: EntryProps) {
  const [authUser, setAuthUser] = useState<AuthUser | null>(initialAuthUser);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(readStoredSidebarCollapsed);
  const [logoutBusy, setLogoutBusy] = useState(false);
  const [cmdPaletteOpen, setCmdPaletteOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [pendingCounts, setPendingCounts] = useState<Record<string, number>>({});
  const [recentPaths, setRecentPaths] = useState<string[]>(() => readRecentRoutes(initialAuthUser?.id));
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({
    内容: true,
    "研究/导出": true,
    系统状态: true,
  });
  const reducedMotion = useReducedMotion();
  const path = usePathname();
  const cleanPath = path.length > 1 ? path.replace(/\/+$/, "") : path;

  const toggleSidebarRail = useCallback(() => {
    setSidebarCollapsed((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(SIDEBAR_COLLAPSE_KEY, next ? "1" : "0");
      } catch {
        // Ignore storage errors.
      }
      return next;
    });
  }, []);

  useEffect(() => {
    setAuthUser(getStoredAuthUser());
    setMobileNavOpen(false);
  }, [path]);

  const isLandingPath = cleanPath === "/";
  const isCompanionPath = cleanPath === "/companion" || cleanPath.startsWith("/companion/");
  const isAssessmentCenterPath =
    cleanPath === "/assessment" ||
    cleanPath.startsWith("/assessment/play/") ||
    cleanPath.startsWith("/assessment/results/");
  const isEmergencyPath = cleanPath === "/emergency";
  const isH5Path = cleanPath === "/h5/triage" || cleanPath === "/h5/checkout";
  const isPrivacyWithCompanionShell = cleanPath === "/privacy";
  const isFamilyWithCompanionShell = cleanPath === "/family" || cleanPath.startsWith("/family/");
  const isStudentEntryPath = cleanPath === "/student";
  const isAboutStudyPath = cleanPath === "/about-study";
  const isKnownAdminPath = KNOWN_ADMIN_ROUTES.some((route) => cleanPath === route || cleanPath.startsWith(`${route}/`));
  const matchedAdminLink = findAdminLink(cleanPath);
  const shouldBlockAdminPath = isKnownAdminPath && matchedAdminLink && !canAccessPath(matchedAdminLink, authUser, showcaseEnabled);

  const isStaffUser = Boolean(authUser?.role && ["admin", "researcher", "supervisor"].includes(authUser.role));

  useEffect(() => {
    document.title = resolveDocumentTitle(cleanPath, matchedAdminLink);
  }, [cleanPath, matchedAdminLink]);

  useEffect(() => {
    setRecentPaths(readRecentRoutes(authUser?.id));
  }, [authUser?.id]);

  useEffect(() => {
    if (!isKnownAdminPath || !matchedAdminLink || shouldBlockAdminPath || !isStaffUser) return;
    setRecentPaths((prev) => {
      const next = [matchedAdminLink.href, ...prev.filter((item) => item !== matchedAdminLink.href)].slice(0, 4);
      writeRecentRoutes(authUser?.id, next);
      return next;
    });
  }, [authUser?.id, isKnownAdminPath, isStaffUser, matchedAdminLink, shouldBlockAdminPath]);

  const syncSidebarCounts = useCallback(() => {
    if (!isKnownAdminPath || !isStaffUser) return;
    let active = true;
    researchApi
      .getResearchOperations()
      .then((ops) => {
        if (!active || !ops?.backlog) return;
        setPendingCounts({
          "/supervision": Number(ops.backlog.supervision || 0),
          "/reviews": Number(ops.backlog.risk_review || 0),
          "/privacy-requests": Number(ops.backlog.privacy_requests || 0),
          "/feedback": Number(ops.activity_summary?.pending_feedback_reviews ?? ops.backlog.stage_feedback ?? 0),
        });
      })
      .catch(() => {
        // Lightweight sidebar badge sync must never interrupt workspace rendering.
      });
    return () => {
      active = false;
    };
  }, [isKnownAdminPath, isStaffUser]);

  useEffect(() => {
    const cleanup = syncSidebarCounts();
    return cleanup;
  }, [syncSidebarCounts, cleanPath]);

  useEffect(() => {
    if (!isKnownAdminPath || !isStaffUser) return;
    const handleCountsRefresh = () => {
      syncSidebarCounts();
    };
    window.addEventListener("safehome:admin-counts-refresh", handleCountsRefresh);
    return () => window.removeEventListener("safehome:admin-counts-refresh", handleCountsRefresh);
  }, [isKnownAdminPath, isStaffUser, syncSidebarCounts]);

  useEffect(() => {
    if (!isKnownAdminPath) return;
    const onGlobalKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setShortcutsOpen(false);
        setCmdPaletteOpen((prev) => !prev);
        return;
      }
      if (event.defaultPrevented || event.isComposing || event.metaKey || event.ctrlKey || event.altKey) return;
      if (isEditableKeyboardTarget(event.target)) return;
      if (cmdPaletteOpen) return;

      if (event.key === "[") {
        if (document.querySelector('[role="dialog"][aria-modal="true"]')) return;
        event.preventDefault();
        toggleSidebarRail();
      } else if (event.key === "?" || (event.shiftKey && event.key === "/")) {
        if (!shortcutsOpen && document.querySelector('[role="dialog"][aria-modal="true"]')) return;
        event.preventDefault();
        setShortcutsOpen((prev) => !prev);
      }
    };
    window.addEventListener("keydown", onGlobalKeyDown);
    return () => window.removeEventListener("keydown", onGlobalKeyDown);
  }, [cmdPaletteOpen, isKnownAdminPath, shortcutsOpen, toggleSidebarRail]);

  const navGroups = useMemo(
    () => groupedVisibleLinks(authUser, showcaseEnabled),
    [authUser, showcaseEnabled],
  );

  const activeWorkspaceLabel = useMemo(() => {
    const matched = navGroups.find((group) => group.links.some((link) => link.match(cleanPath)));
    return matched?.label || "";
  }, [cleanPath, navGroups]);

  const commandPaletteItems = useMemo<CommandPaletteItem[]>(() => {
    const items: CommandPaletteItem[] = [];
    navGroups.forEach((group) => {
      group.links.forEach((link) => {
        const badgeCount = pendingCounts[link.href];
        items.push({
          href: link.href,
          label: link.label,
          group: group.label,
          icon: navigationIcon(link.href),
          badgeCount,
          badgeTone: link.href === "/feedback" ? "teal" : "alert",
        });
      });
    });
    items.push({
      href: "/",
      label: "网站首页",
      group: "公开入口",
      icon: "home",
      keywords: "首页 home 家长端",
    });
    return items;
  }, [navGroups, pendingCounts]);

  const commandPaletteActions = useMemo<CommandPaletteAction[]>(
    () => [
      {
        id: "toggle-sidebar",
        label: sidebarCollapsed ? "展开左侧导航栏" : "折叠左侧导航栏",
        icon: "menu",
        shortcut: "[",
        keywords: "sidebar rail 侧栏 折叠 展开",
        onSelect: toggleSidebarRail,
      },
      {
        id: "refresh-workbench",
        label: "刷新当前工作台数据",
        icon: "clock",
        keywords: "refresh reload 刷新 重载",
        onSelect: () => {
          syncSidebarCounts();
          window.dispatchEvent(new CustomEvent(ADMIN_REFRESH_EVENT));
        },
      },
      {
        id: "open-shortcuts",
        label: "查看工作台快捷键说明",
        icon: "settings",
        shortcut: "?",
        keywords: "shortcut keyboard help 快捷键 帮助",
        onSelect: () => setShortcutsOpen(true),
      },
    ],
    [sidebarCollapsed, syncSidebarCounts, toggleSidebarRail],
  );

  const shortcutLabel =
    typeof navigator !== "undefined" && /Mac|iPhone|iPad/i.test(navigator.platform || "")
      ? "⌘K"
      : "Ctrl+K";

  async function handleLogout() {
    if (!authUser || logoutBusy) return;
    setLogoutBusy(true);
    try {
      await participantApi.logout();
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

  const AdminPageComponent = ADMIN_PAGES.find(([matches]) => matches(cleanPath))?.[1];
  const pageContent = shouldBlockAdminPath ? (
    <AccessDeniedPage path={cleanPath} allowedRoles={matchedAdminLink.roles || []} user={authUser} />
  ) : (
    <>
      {isLandingPath ? <LandingPage /> : null}
      {cleanPath === "/companion" ? <CompanionHomePage /> : null}
      {cleanPath === "/companion/topic" ? <CompanionTopicPage /> : null}
      {cleanPath === "/companion/thermometer" ? <CompanionThermometerPage /> : null}
      {cleanPath === "/companion/diary" ? <CompanionDiaryPage /> : null}
      {cleanPath === "/companion/training" ? <CompanionTrainingPage /> : null}
      {cleanPath === "/companion/library" ? <CompanionLibraryPage /> : null}
      {cleanPath === "/companion/courses" ? <CompanionCoursesPage /> : null}
      {cleanPath === "/companion/growth" ? <CompanionGrowthPage /> : null}
      {cleanPath === "/companion/supervision" ? <CompanionSupervisionPage /> : null}
      {isEmergencyPath ? <EmergencySupportPage /> : null}
      {cleanPath === "/h5/triage" ? <H5TriagePage /> : null}
      {cleanPath === "/h5/checkout" ? <H5CheckoutPage /> : null}
      {isAboutStudyPath ? <AboutStudyPage /> : null}
      {cleanPath === "/login" ? <LoginPage /> : null}
      {cleanPath === "/register" ? <RegisterPage /> : null}
      {cleanPath === "/privacy" ? <PrivacyCenterPage /> : null}
      {isFamilyWithCompanionShell ? <FamilyBindPage /> : null}
      {isAssessmentCenterPath ? <AssessmentCenterPage /> : null}
      {cleanPath === "/assessment/comprehensive" ? <ParentAssessmentPage /> : null}
      {cleanPath.startsWith("/assessment/report/") ? <ParentReportPage /> : null}
      {isStudentEntryPath ? <StudentEntryPage /> : null}
      {cleanPath === "/student/assessment" ? <StudentAssessmentPage /> : null}
      {cleanPath.startsWith("/student/report/") ? <StudentReportPage /> : null}
      {cleanPath === "/relationship-assessment" ? <RelationshipAssessmentPage /> : null}
      {AdminPageComponent ? <AdminPageComponent /> : null}
      {isKnownAdminPath && !AdminPageComponent ? <DeferredAdminPage path={cleanPath} /> : null}
    </>
  );
  const suspendedPageContent = (
    <ErrorBoundary key={path}>
      <Suspense fallback={<PageSkeleton />}>{pageContent}</Suspense>
    </ErrorBoundary>
  );

  if (
    isCompanionPath ||
    isAssessmentCenterPath ||
    isEmergencyPath ||
    isH5Path ||
    isPrivacyWithCompanionShell ||
    isFamilyWithCompanionShell
  ) {
    return (
      <>
        <a className="skipLink" href="#main-content">跳到主要内容</a>
        <div className="h5ViewportRoot" data-route={path}>{suspendedPageContent}</div>
      </>
    );
  }

  if (isLandingPath) {
    return (
      <>
        <a className="skipLink" href="#main-content">跳到主要内容</a>
        <div className="page landingMode homeMode" data-web-ui>
          <div className="webPageContent" data-route={path}>{suspendedPageContent}</div>
        </div>
      </>
    );
  }

  if (!isKnownAdminPath) {
    return (
      <>
        <a className="skipLink" href="#main-content">跳到主要内容</a>
        <div className="page landingMode" data-web-ui>
          <SiteHeader staffLink={STAFF_LINK} />
          <main className="webPageContent" id="main-content" data-route={path}>{suspendedPageContent}</main>
          <SiteFooter staffLink={STAFF_LINK} />
        </div>
      </>
    );
  }

  return (
    <>
      <a className="skipLink" href="#main-content">跳到主要内容</a>
      <main
        className={`adminWorkspace${sidebarCollapsed ? " isSidebarCollapsed" : ""}`}
        id="main-content"
        data-web-ui
      >
        <aside
          className="adminSidebar"
          aria-label="后台导航"
          onKeyDown={(event) => {
            if (event.key === "Escape" && mobileNavOpen) {
              event.preventDefault();
              setMobileNavOpen(false);
              event.currentTarget.querySelector<HTMLButtonElement>(".adminNavToggle")?.focus();
            }
          }}
        >
          <div className="adminSidebarHead">
            <SiteBrand href="/dashboard" workspace compact={sidebarCollapsed} />
            <button
              type="button"
              className="adminRailToggleBtn"
              onClick={toggleSidebarRail}
              aria-label={sidebarCollapsed ? "展开左侧导航栏" : "折叠左侧导航栏"}
              aria-pressed={sidebarCollapsed}
              title={sidebarCollapsed ? "展开侧栏 ([)" : "折叠侧栏 ([)"}
            >
              <svg
                width="15"
                height="15"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <rect x="3" y="4" width="18" height="16" rx="2" />
                <path d="M9 4v16" />
                {sidebarCollapsed ? <path d="m13 9 3 3-3 3" /> : <path d="m16 9-3 3 3 3" />}
              </svg>
            </button>
          </div>
          <button
            type="button"
            className="adminQuickSearchBtn"
            onClick={() => setCmdPaletteOpen(true)}
            aria-label="打开工作台页面快搜"
            title={`快速跳转 (${shortcutLabel})`}
          >
            <svg
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.9"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <circle cx="11" cy="11" r="7" />
              <path d="m20 20-3.5-3.5" />
            </svg>
            <span className="adminRailText">快速跳转页面</span>
            <kbd className="adminRailText">{shortcutLabel}</kbd>
          </button>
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
            {navGroups.map((workspace) => {
              const foldedSet = new Set(workspace.foldedPaths || []);
              const primaryLinks = workspace.links.filter((link) => !foldedSet.has(link.href));
              const foldedLinks = workspace.links.filter((link) => foldedSet.has(link.href));
              const foldedActive = foldedLinks.some((link) => link.match(cleanPath));
              const groupHasActive = workspace.links.some((link) => link.match(cleanPath));
              const isExpanded = sidebarCollapsed || groupHasActive || !collapsedGroups[workspace.label];
              const groupPendingSum = workspace.links.reduce(
                (sum, link) => sum + (pendingCounts[link.href] || 0),
                0,
              );
              const linksToRender = sidebarCollapsed ? workspace.links : primaryLinks;
              return (
                <section className="adminNavGroup" aria-label={workspace.label} key={workspace.label}>
                  <button
                    type="button"
                    className="adminNavGroupToggle"
                    aria-expanded={isExpanded}
                    onClick={() =>
                      setCollapsedGroups((current) => ({
                        ...current,
                        [workspace.label]: isExpanded,
                      }))
                    }
                  >
                    <span>{workspace.label}</span>
                    <span className="adminNavGroupMeta">
                      {!isExpanded && groupPendingSum > 0 ? (
                        <span className="adminNavBadge adminNavBadge--alert">{groupPendingSum}</span>
                      ) : !isExpanded ? (
                        <span className="adminNavBadge adminNavBadge--muted">{workspace.links.length}</span>
                      ) : null}
                      <span className="adminNavGroupChevron" aria-hidden="true">▸</span>
                    </span>
                  </button>
                  {isExpanded ? (
                    <>
                      {linksToRender.map((link) => {
                        const isActive = link.match(cleanPath);
                        const badgeVal = pendingCounts[link.href];
                        const showBadge =
                          typeof badgeVal === "number" &&
                          (badgeVal > 0 || ["/supervision", "/reviews", "/privacy-requests"].includes(link.href));
                        const badgeClass =
                          badgeVal > 0
                            ? link.href === "/feedback"
                              ? "adminNavBadge adminNavBadge--teal"
                              : "adminNavBadge adminNavBadge--alert"
                            : "adminNavBadge adminNavBadge--muted";
                        return (
                          <a
                            className={`adminNavLink${isActive ? " active" : ""}`}
                            aria-current={isActive ? "page" : undefined}
                            href={link.href}
                            key={link.href}
                            title={sidebarCollapsed ? `${link.label}${badgeVal ? ` (${badgeVal})` : ""}` : undefined}
                          >
                            {isActive ? (
                              <motion.span
                                layoutId="admin-sidebar-active"
                                className="adminNavActiveBg"
                                transition={
                                  reducedMotion
                                    ? { duration: 0.01 }
                                    : { type: "spring", stiffness: 520, damping: 40, mass: 0.7 }
                                }
                                aria-hidden="true"
                              />
                            ) : null}
                            <span className="adminNavIconWrap">
                              <UiIcon name={navigationIcon(link.href)} size={16} />
                              {sidebarCollapsed && typeof badgeVal === "number" && badgeVal > 0 ? (
                                <span
                                  className={`adminRailBadgeDot ${link.href === "/feedback" ? "isTeal" : "isAlert"}`}
                                  aria-hidden="true"
                                />
                              ) : null}
                            </span>
                            <span className="adminNavLabel">{link.label}</span>
                            {showBadge ? <span className={badgeClass}>{badgeVal}</span> : null}
                          </a>
                        );
                      })}
                      {!sidebarCollapsed && foldedLinks.length ? (
                        <details className="adminNavFold" open={foldedActive} key={`${workspace.label}-${foldedActive ? "open" : "closed"}`}>
                          <summary className="adminNavFoldSummary">
                            <span>{workspace.foldedLabel || "更多工程工具"}</span>
                            <span className="adminNavFoldCount wbTabular">{foldedLinks.length}</span>
                          </summary>
                          <div className="adminNavFoldList">
                            {foldedLinks.map((link) => {
                              const isActive = link.match(cleanPath);
                              return (
                                <a
                                  className={`adminNavLink${isActive ? " active" : ""}`}
                                  aria-current={isActive ? "page" : undefined}
                                  href={link.href}
                                  key={link.href}
                                >
                                  {isActive ? (
                                    <motion.span
                                      layoutId="admin-sidebar-active"
                                      className="adminNavActiveBg"
                                      transition={
                                        reducedMotion
                                          ? { duration: 0.01 }
                                          : { type: "spring", stiffness: 520, damping: 40, mass: 0.7 }
                                      }
                                      aria-hidden="true"
                                    />
                                  ) : null}
                                  <span className="adminNavIconWrap">
                                    <UiIcon name={navigationIcon(link.href)} size={15} />
                                  </span>
                                  <span className="adminNavLabel">{link.label}</span>
                                </a>
                              );
                            })}
                          </div>
                        </details>
                      ) : null}
                    </>
                  ) : null}
                </section>
              );
            })}
            <a className="adminNavLink adminNavHomeLink" href="/" title={sidebarCollapsed ? "网站首页" : undefined}>
              <span className="adminNavIconWrap">
                <UiIcon name="home" size={16} />
              </span>
              <span className="adminNavLabel">网站首页</span>
            </a>
          </nav>
          <p className="adminPrinciple" aria-label="工作台范围">
            授权研究与督导工作台
          </p>
        </aside>
        <section className="adminMain">
          <header className="adminTopbar">
            <div className="workspaceBreadcrumb">
              <span className="workspaceBreadcrumbRoot">工作台</span>
              {activeWorkspaceLabel ? (
                <>
                  <span className="workspaceBreadcrumbSep" aria-hidden="true">/</span>
                  <span className="workspaceBreadcrumbGroup">{activeWorkspaceLabel}</span>
                </>
              ) : null}
              <span className="workspaceBreadcrumbSep" aria-hidden="true">/</span>
              <strong>{matchedAdminLink?.label || "工作台"}</strong>
            </div>
            <div className="workspaceAccount">
              <button
                type="button"
                className="adminTopbarIconBtn"
                onClick={() => setCmdPaletteOpen(true)}
                aria-label="打开命令面板"
                title={`快速跳转 (${shortcutLabel})`}
              >
                <span className="adminTopbarSearchLabel">跳转</span>
                <kbd>{shortcutLabel}</kbd>
              </button>
              <button
                type="button"
                className="adminTopbarIconBtn adminTopbarHelpBtn"
                onClick={() => setShortcutsOpen(true)}
                aria-label="打开快捷键说明"
                title="快捷键说明 (?)"
              >
                ?
              </button>
              {authUser?.nickname ? <span className="workspaceUserName">{authUser.nickname}</span> : null}
              <span className="workspaceRole">{authUser ? displayActorRole(authUser.role) : "未登录"}</span>
              {authUser ? (
                <button className="secondaryButton" type="button" disabled={logoutBusy} onClick={() => { void handleLogout(); }}>
                  {logoutBusy ? "正在退出…" : "退出登录"}
                </button>
              ) : null}
            </div>
          </header>
          <div className="webPageContent" data-route={path}>{suspendedPageContent}</div>
        </section>
      </main>
      <AdminCommandPalette
        open={cmdPaletteOpen}
        items={commandPaletteItems}
        actions={commandPaletteActions}
        recentPaths={recentPaths}
        currentPath={cleanPath}
        onClose={() => setCmdPaletteOpen(false)}
      />
      <KeyboardShortcutsModal
        open={shortcutsOpen}
        shortcutLabel={shortcutLabel}
        onClose={() => setShortcutsOpen(false)}
      />
    </>
  );
}
