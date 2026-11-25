// Author: Antigravity | Date: 2026-11-24 | Tool created by Antigravity
import React, { createContext, useContext, useEffect, useMemo, useState } from "react";

export interface LocationState {
  pathname: string;
  search: string;
  hash: string;
}

function readWindowLocation(): LocationState {
  if (typeof window === "undefined") {
    return { pathname: "/", search: "", hash: "" };
  }
  return {
    pathname: window.location.pathname || "/",
    search: window.location.search || "",
    hash: window.location.hash || "",
  };
}

const RouterContext = createContext<LocationState>(readWindowLocation());

const NAV_EVENT = "safehome:spa-navigate";

export function navigate(to: string, options: { replace?: boolean; preserveScroll?: boolean } = {}): void {
  if (typeof window === "undefined") return;
  const targetUrl = new URL(to, window.location.origin);
  if (targetUrl.origin !== window.location.origin) {
    window.location.assign(to);
    return;
  }
  const current = `${window.location.pathname}${window.location.search}${window.location.hash}`;
  const next = `${targetUrl.pathname}${targetUrl.search}${targetUrl.hash}`;
  const pathChanged = targetUrl.pathname !== window.location.pathname;
  if (current === next && !options.replace) {
    return;
  }
  if (options.replace) {
    window.history.replaceState(null, "", next);
  } else {
    window.history.pushState(null, "", next);
  }
  window.dispatchEvent(new CustomEvent(NAV_EVENT));
  if (pathChanged && !options.preserveScroll) {
    window.scrollTo({ top: 0, left: 0, behavior: "auto" });
  }
}

export function RouterProvider({ children }: { children: React.ReactNode }) {
  const [loc, setLoc] = useState<LocationState>(() => readWindowLocation());

  useEffect(() => {
    const sync = () => setLoc(readWindowLocation());
    window.addEventListener("popstate", sync);
    window.addEventListener(NAV_EVENT, sync);

    const handleDocumentClick = (event: MouseEvent) => {
      if (
        event.defaultPrevented ||
        event.button !== 0 ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey
      ) {
        return;
      }
      const target = event.target as HTMLElement | null;
      const anchor = target?.closest?.("a");
      if (!anchor) return;
      if (anchor.target && anchor.target !== "_self") return;
      if (anchor.hasAttribute("download") || anchor.getAttribute("data-hard-nav") === "true") return;

      const rawHref = anchor.getAttribute("href");
      if (!rawHref || rawHref.startsWith("#") || rawHref.startsWith("mailto:") || rawHref.startsWith("tel:") || rawHref.startsWith("javascript:")) {
        return;
      }
      let parsed: URL;
      try {
        parsed = new URL(anchor.href, window.location.origin);
      } catch {
        return;
      }
      if (parsed.origin !== window.location.origin) return;
      if (parsed.pathname.startsWith("/api/")) return;

      event.preventDefault();
      navigate(`${parsed.pathname}${parsed.search}${parsed.hash}`);
    };

    document.addEventListener("click", handleDocumentClick);
    return () => {
      window.removeEventListener("popstate", sync);
      window.removeEventListener(NAV_EVENT, sync);
      document.removeEventListener("click", handleDocumentClick);
    };
  }, []);

  const value = useMemo(() => loc, [loc.pathname, loc.search, loc.hash]);
  return <RouterContext.Provider value={value}>{children}</RouterContext.Provider>;
}

export function useLocationState(): LocationState {
  return useContext(RouterContext);
}

export function usePathname(): string {
  return useContext(RouterContext).pathname;
}

export interface AppLinkProps extends React.AnchorHTMLAttributes<HTMLAnchorElement> {
  to: string;
  replace?: boolean;
}

export function AppLink({ to, replace, onClick, children, ...rest }: AppLinkProps) {
  return (
    <a
      href={to}
      onClick={(e) => {
        onClick?.(e);
        if (
          e.defaultPrevented ||
          e.button !== 0 ||
          e.metaKey ||
          e.ctrlKey ||
          e.shiftKey ||
          e.altKey
        ) {
          return;
        }
        e.preventDefault();
        navigate(to, { replace });
      }}
      {...rest}
    >
      {children}
    </a>
  );
}
