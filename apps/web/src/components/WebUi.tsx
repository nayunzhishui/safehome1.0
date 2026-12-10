import { Children, cloneElement, isValidElement, useEffect, useRef, useState, useSyncExternalStore, type HTMLAttributes, type ReactNode } from "react";
import { motion } from "motion/react";
import { AppLink, navigate, useLocationState } from "../router";
import {
  clearAuthSession,
  clearPendingLogoutForUser,
  getAuthSessionRevision,
  getStoredAuthUser,
  markPendingLogout,
  subscribeAuthSession,
} from "../services/authState";
import { logout as logoutAccount } from "../services/domains/publicAccountApi";

export function UiIcon({ name = "document", size = 20 }: { name?: string; size?: number }) {
  const paths: Record<string, string> = {
    overview: "M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z",
    document: "M7 3h8l4 4v14H5V3h2M14 3v5h5M8 12h8M8 16h6",
    people: "M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M16 4a4 4 0 0 1 0 8M22 21v-2a4 4 0 0 0-3-3.87M13 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0",
    message: "M21 11.5a8.4 8.4 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.4 8.4 0 0 1-3.8-.9L3 21l1.9-5.7a8.4 8.4 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.4 8.4 0 0 1 3.8-.9H13a8.5 8.5 0 0 1 8 8v.5ZM8 10h8M8 14h5",
    book: "M12 5v16M12 5C9 3 5 3 2 4v15c4-1 7 0 10 2 3-2 6-3 10-2V4c-3-1-7-1-10 1",
    chart: "M4 3v17h17M8 15v-4M13 15V7M18 15V5",
    shield: "M12 3 3 7v5c0 5 9 9 9 9s9-4 9-9V7l-9-4ZM8 12l3 3 5-6",
    settings: "M4 6h16M4 12h16M4 18h16M8 3v6M16 9v6M10 15v6",
    download: "M12 3v12M7 10l5 5 5-5M5 16v5h14v-5",
    target: "M21 12a9 9 0 1 1-9-9M17 12a5 5 0 1 1-5-5M12 12 21 3M16 3h5v5",
    check: "m5 12 4 4L19 6",
    arrow: "M4 12h16m-6-6 6 6-6 6",
    external: "M7 17 17 7M7 7h10v10",
    clock: "M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0M12 7v5l3 2",
    home: "m3 10 9-7 9 7v11H3V10ZM9 21v-8h6v8",
    menu: "M4 6h16M4 12h16M4 18h16",
  };
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false"><path d={paths[name] || paths.document} /></svg>;
}

export interface SiteStaffLink {
  href: string;
  label: string;
}

export interface PublicNavItem {
  path: string;
  label: string;
  tone?: "risk";
}

// 顶栏 6 项主导航（与工作台侧边栏同构，零换行溢出）；工作台入口通过 staffLink 传入。
export const PUBLIC_SITE_NAV_ITEMS: ReadonlyArray<PublicNavItem> = [
  { path: "/companion", label: "今日工作台" },
  { path: "/companion/topic", label: "松动完美" },
  { path: "/companion/library", label: "内容库" },
  { path: "/assessment", label: "支持性测评" },
  { path: "/companion/training", label: "练习与短课" },
  { path: "/emergency", label: "紧急求助", tone: "risk" },
];

const FOOTER_SITE_NAV_ITEMS: ReadonlyArray<PublicNavItem> = [
  { path: "/", label: "网站首页" },
  { path: "/companion", label: "今日工作台" },
  { path: "/assessment", label: "支持性测评" },
  { path: "/privacy", label: "隐私中心" },
  { path: "/emergency", label: "紧急求助", tone: "risk" },
];

export function SiteBrand({ href = "/", compact = false, workspace = false }: { href?: string; compact?: boolean; workspace?: boolean }) {
  return (
    <AppLink
      className={`siteBrand${compact ? " siteBrand--compact" : ""}`}
      to={href}
      aria-label={workspace ? "心安处工作台" : "心安处首页"}
    >
      <svg
        className="siteBrandMark"
        width={compact ? 24 : 28}
        height={compact ? 24 : 28}
        viewBox="0 0 32 32"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
        focusable="false"
      >
        {/* 精致竹屋极简线标：简笔屋檐 + 清竹一节 */}
        <path d="M4.5 14.5 16 5.5l11.5 9" />
        <path d="M8.5 12.2v13.3h15V12.2" />
        <path d="M16 12v13.5" />
        <path d="M14.2 18.2h3.6" />
        <path d="M16 15.2c2.2-1.8 4.4-2.1 5.6-1.7-.7 1.8-2.4 3-5.6 2.2" />
      </svg>
      <span className="siteBrandName">心安处</span>
    </AppLink>
  );
}

export function SiteHeader({ home: _home = false, staffLink }: { home?: boolean; staffLink?: SiteStaffLink }) {
  useSyncExternalStore(subscribeAuthSession, getAuthSessionRevision, getAuthSessionRevision);
  const location = useLocationState();
  const user = getStoredAuthUser();
  const [logoutBusy, setLogoutBusy] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const [hoveredNav, setHoveredNav] = useState<string | null>(null);
  const mobileNavRef = useRef<HTMLDetailsElement>(null);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const onScroll = () => setScrolled(window.scrollY > 12);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  const currentPath = location.pathname.replace(/\/$/, "") || "/";
  useEffect(() => {
    if (mobileNavRef.current) mobileNavRef.current.open = false;

    const closeOnOutsidePointer = (event: PointerEvent) => {
      const mobileNav = mobileNavRef.current;
      if (mobileNav?.open && event.target instanceof Node && !mobileNav.contains(event.target)) {
        mobileNav.open = false;
      }
    };
    document.addEventListener("pointerdown", closeOnOutsidePointer);
    return () => document.removeEventListener("pointerdown", closeOnOutsidePointer);
  }, [currentPath]);

  const isActive = (item: PublicNavItem) =>
    item.path === "/"
      ? currentPath === "/"
      : item.path === "/companion"
        ? currentPath === "/companion"
        : item.path === "/companion/training"
          ? currentPath === "/companion/training" || currentPath.startsWith("/companion/training/") || currentPath === "/companion/courses" || currentPath.startsWith("/companion/courses/")
          : currentPath === item.path || currentPath.startsWith(`${item.path}/`);
  const displayName = user?.nickname || user?.username || (user ? "心安家长" : "");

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

  return (
    <header className={`siteHeader${scrolled ? " is-scrolled" : ""}`}>
      <div className="siteHeaderInner">
        <SiteBrand />

        <nav
          className="siteDesktopNav"
          aria-label="主导航"
          onMouseLeave={() => setHoveredNav(null)}
        >
          {PUBLIC_SITE_NAV_ITEMS.map((item) => {
            const active = isActive(item);
            const showHighlight = hoveredNav ? hoveredNav === item.path : active;
            return (
              <AppLink
                key={item.path}
                to={item.path}
                aria-current={active ? "page" : undefined}
                className={`siteNavLink${active ? " is-active" : ""}${item.tone === "risk" ? " is-risk" : ""}`}
                onMouseEnter={() => setHoveredNav(item.path)}
                onFocus={() => setHoveredNav(item.path)}
                onBlur={() => setHoveredNav(null)}
              >
                {showHighlight ? (
                  <motion.span
                    layoutId="site-nav-pill"
                    className={`siteNavPill${item.tone === "risk" ? " is-risk" : ""}${active ? " is-active-pill" : ""}`}
                    transition={{ type: "spring", stiffness: 360, damping: 32 }}
                    aria-hidden="true"
                  />
                ) : null}
                <span className="siteNavLabel">{item.label}</span>
              </AppLink>
            );
          })}
        </nav>

        <div className="siteHeaderRight">
          {staffLink ? (
            <AppLink className="siteResearchLink" to={staffLink.href}>
              {staffLink.label}
            </AppLink>
          ) : null}

          <div className="siteHeaderAuth">
            {user ? (
              <>
                <span className="cp-user-badge" title="当前已登录">
                  {displayName}
                </span>
                <button
                  type="button"
                  className="siteAuthGhostBtn"
                  disabled={logoutBusy}
                  onClick={() => {
                    void handleLogout();
                  }}
                >
                  {logoutBusy ? "退出中…" : "退出"}
                </button>
              </>
            ) : (
              <AppLink
                to="/login"
                className={`siteAuthBtn${currentPath === "/login" ? " is-active" : ""}`}
                aria-current={currentPath === "/login" ? "page" : undefined}
              >
                登录
              </AppLink>
            )}
          </div>

          <details
            ref={mobileNavRef}
            className="siteMobileNav"
            onKeyDown={(event) => {
              if (event.key === "Escape" && event.currentTarget.open) {
                event.preventDefault();
                event.currentTarget.open = false;
                event.currentTarget.querySelector("summary")?.focus();
              }
            }}
            onClick={(event) => {
              if (event.target instanceof Element && event.target.closest("a, button")) {
                event.currentTarget.open = false;
                event.currentTarget.querySelector("summary")?.focus();
              }
            }}
          >
            <summary aria-label="展开网站导航">
              <UiIcon name="menu" />
            </summary>
            <nav aria-label="移动网站导航">
              {PUBLIC_SITE_NAV_ITEMS.map((item) => {
                const active = isActive(item);
                return (
                  <AppLink
                    key={item.path}
                    to={item.path}
                    aria-current={active ? "page" : undefined}
                    className={`${active ? "is-active" : ""}${item.tone === "risk" ? " is-risk" : ""}`.trim() || undefined}
                  >
                    {item.label}
                  </AppLink>
                );
              })}
              {staffLink ? <AppLink to={staffLink.href}>{staffLink.label}</AppLink> : null}
              <div className="siteMobileAuthRow">
                {user ? (
                  <>
                    <span className="siteMobileUser">{displayName}</span>
                    <button
                      type="button"
                      className="siteMobileLogout"
                      disabled={logoutBusy}
                      onClick={() => {
                        void handleLogout();
                      }}
                    >
                      {logoutBusy ? "正在退出…" : "退出登录"}
                    </button>
                  </>
                ) : (
                  <AppLink to="/login" className="siteMobileLoginLink">
                    登录账号
                  </AppLink>
                )}
              </div>
            </nav>
          </details>
        </div>
      </div>
    </header>
  );
}

export function SiteFooter({ staffLink }: { staffLink?: SiteStaffLink }) {
  return (
    <footer className="siteFooter">
      <div className="siteFooterInner">
        <div className="siteFooterBrand">
          <SiteBrand compact />
          <p>家庭情绪稳态与亲子轻练习</p>
        </div>
        <nav aria-label="页脚导航">
          {FOOTER_SITE_NAV_ITEMS.map((item) => (
            <AppLink
              key={item.path}
              to={item.path}
              className={item.tone === "risk" ? "is-risk" : undefined}
            >
              {item.label}
            </AppLink>
          ))}
          {staffLink ? (
            <AppLink to={staffLink.href}>
              {staffLink.label} <UiIcon name="external" size={16} />
            </AppLink>
          ) : null}
        </nav>
      </div>
      <p className="siteFooterDisclaimer">本工具仅作家庭日常情绪稳态与沟通轻练习参考，不替代医院精神心理科诊断、临床治疗或危机干预；遇紧急危险请拨打 12356 / 120 / 110 / 12338。</p>
    </footer>
  );
}

export function PageSkeleton({ label = "正在加载页面内容…" }: { label?: string }) {
  return (
    <section className="dashboardShell" aria-live="polite" aria-busy="true" aria-label="页面加载中">
      <div className="status">{label}</div>
    </section>
  );
}

export interface PasswordInputProps {
  id?: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  autoComplete?: string;
  disabled?: boolean;
  maxLength?: number;
  className?: string;
  ariaDescribedBy?: string;
}

export function PasswordInput({
  id,
  value,
  onChange,
  placeholder,
  autoComplete,
  disabled = false,
  maxLength,
  className = "",
  ariaDescribedBy,
}: PasswordInputProps) {
  const [visible, setVisible] = useState(false);

  return (
    <div className="passwordInputWrap">
      <input
        id={id}
        type={visible ? "text" : "password"}
        className={`passwordInputField${className ? ` ${className}` : ""}`}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        autoComplete={autoComplete}
        disabled={disabled}
        maxLength={maxLength}
        aria-describedby={ariaDescribedBy}
      />
      <button
        type="button"
        className="passwordToggleBtn"
        aria-label={visible ? "隐藏密码" : "显示密码"}
        aria-pressed={visible}
        disabled={disabled}
        onClick={() => setVisible((current) => !current)}
      >
        {visible ? (
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
            <path d="M17.94 17.94A10.94 10.94 0 0 1 12 20c-7 0-11-8-11-8a21.77 21.77 0 0 1 5.06-5.94" />
            <path d="M9.9 4.24A10.94 10.94 0 0 1 12 4c7 0 11 8 11 8a21.8 21.8 0 0 1-3.17 4.49" />
            <path d="M14.12 14.12a3 3 0 1 1-4.24-4.24" />
            <path d="M1 1l22 22" />
          </svg>
        ) : (
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
            <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8Z" />
            <circle cx="12" cy="12" r="3" />
          </svg>
        )}
      </button>
    </div>
  );
}

export function AuthIntro({ registering = false }: { registering?: boolean }) {
  return (
    <aside className="authIntro">
      <span className="authIntroKicker">心安处家长支持</span>
      <h2>
        {registering ? (
          <>
            给陪伴，
            <br />
            留一个安静开始的位置。
          </>
        ) : (
          <>
            允许自己有情绪。
            <br />
            陪伴，从这里继续。
          </>
        )}
      </h2>
      <p>
        记录具体的小事，
        <br />
        松开紧绷的时刻，
        <br />
        再试一个温和、做得到的回应。
      </p>
      <figure className="authIntroArt" aria-hidden="true">
        <img src="/media/home/hero-tea.jpg" alt="" loading="lazy" />
      </figure>
    </aside>
  );
}

/** Display-only page anatomy. Existing headings, messages and action handlers are retained. */
export function PageHeader({ children, className = "", ...attributes }: HTMLAttributes<HTMLElement>) {
  const identity: ReactNode[] = [];
  const context: ReactNode[] = [];
  const actions: ReactNode[] = [];
  const nodes = Children.toArray(children);
  for (const child of nodes) {
    if (!isValidElement<{ children?: ReactNode; className?: string }>(child)) {
      context.push(child);
      continue;
    }
    const nested = Children.toArray(child.props.children);
    if (child.type === "div" && nested.some((node) => isValidElement(node) && node.type === "h1")) {
      const titleParts = nested.filter(
        (node) => isValidElement<{ className?: string }>(node) && (node.type === "h1" || /eyebrow/i.test(node.props.className || "")),
      );
      identity.push(cloneElement(child, { key: `id-${identity.length}` }, titleParts));
      for (const node of nested.filter((item) => !titleParts.includes(item))) {
        context.push(isValidElement(node) ? cloneElement(node, { key: `ctx-${context.length}` }) : node);
      }
    } else if (child.type === "p" || child.type === "span") {
      context.push(cloneElement(child, { key: `ctx-${context.length}` }));
    } else {
      actions.push(cloneElement(child, { key: `act-${actions.length}` }));
    }
  }
  return (
    <header {...attributes} className={`${className} webPageHeader`}>
      <div className="webPageIdentity">{identity}</div>
      {context.length ? <div className="webPageContext">{context}</div> : null}
      {actions.length ? <div className="webPageActions">{actions}</div> : null}
    </header>
  );
}

export function DetailSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="detailSection" aria-label={title}>
      <h3>{title}</h3>
      <div className="detailSectionRows">{children}</div>
    </section>
  );
}

export function SectionNavigation({ items }: { items: ReadonlyArray<{ id: string; label: string }> }) {
  return (
    <nav className="sectionNavigation" aria-label="本页分区导航">
      {items.map((item) => (
        <a key={item.id} href={`#${item.id}`}>
          {item.label}
        </a>
      ))}
    </nav>
  );
}
