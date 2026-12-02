/** Auth state helpers for the SafeHome Web client.
 *
 * Bearer tokens are session-scoped instead of persistent localStorage values.
 * This does not make a browser token immune to XSS; CSP and server-side RBAC
 * remain mandatory. It does reduce persistence after the browser session ends.
 */

const AUTH_TOKEN_KEY = "safehome_auth_token";
const AUTH_USER_KEY = "safehome_auth_user";
const PENDING_LOGOUT_KEY = "safehome_pending_logout";
const PENDING_LOGOUT_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const authSessionListeners = new Set<() => void>();
let authSessionRevision = 0;

export function subscribeAuthSession(listener: () => void): () => void {
  authSessionListeners.add(listener);
  return () => { authSessionListeners.delete(listener); };
}

export function getAuthSessionRevision(): number {
  return authSessionRevision;
}

function notifyAuthSessionChanged(): void {
  authSessionRevision += 1;
  authSessionListeners.forEach((listener) => listener());
}

export interface AuthUser {
  id: string;
  username?: string;
  role: string;
  nickname?: string;
  anonymous_id?: string;
  status?: string;
  must_change_password?: boolean;
  auth_epoch?: number;
}

export interface PendingLogout {
  user_id: string;
  auth_epoch: number | null;
  requested_at: string;
}

type StorageKind = "session" | "local";

function getBrowserStorage(kind: StorageKind): Storage | null {
  if (typeof window === "undefined") return null;
  try {
    return kind === "session" ? window.sessionStorage : window.localStorage;
  } catch {
    return null;
  }
}

function safeStorageGet(kind: StorageKind, key: string): string | null {
  try {
    return getBrowserStorage(kind)?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

function safeStorageSet(kind: StorageKind, key: string, value: string): boolean {
  try {
    const store = getBrowserStorage(kind);
    if (!store) return false;
    store.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

function safeStorageRemove(kind: StorageKind, key: string): void {
  try {
    getBrowserStorage(kind)?.removeItem(key);
  } catch {
    // Ignore storage removal failures in strict privacy mode or restricted WebViews
  }
}

function migrateLegacyLocalStorage(): void {
  if (typeof window === "undefined") return;
  const legacyToken = safeStorageGet("local", AUTH_TOKEN_KEY);
  const legacyUser = safeStorageGet("local", AUTH_USER_KEY);
  if (!safeStorageGet("session", AUTH_TOKEN_KEY) && legacyToken) {
    safeStorageSet("session", AUTH_TOKEN_KEY, legacyToken);
  }
  if (!safeStorageGet("session", AUTH_USER_KEY) && legacyUser) {
    safeStorageSet("session", AUTH_USER_KEY, legacyUser);
  }
  // Remove long-lived copies even when migration parsing later fails.
  safeStorageRemove("local", AUTH_TOKEN_KEY);
  safeStorageRemove("local", AUTH_USER_KEY);
}

export function getStoredAuthToken(): string {
  if (typeof window === "undefined") return "";
  migrateLegacyLocalStorage();
  return safeStorageGet("session", AUTH_TOKEN_KEY) || "";
}

export function getToken(): string {
  return getStoredAuthToken();
}

export function getStoredAuthUser(): AuthUser | null {
  if (typeof window === "undefined") return null;
  migrateLegacyLocalStorage();
  try {
    const raw = safeStorageGet("session", AUTH_USER_KEY);
    return raw ? (JSON.parse(raw) as AuthUser) : null;
  } catch {
    clearAuthSession();
    return null;
  }
}

export function getUser(): AuthUser | null {
  return getStoredAuthUser();
}

export function saveAuthSession(token: string, user: AuthUser): void {
  if (typeof window === "undefined") return;
  migrateLegacyLocalStorage();
  safeStorageSet("session", AUTH_TOKEN_KEY, token);
  safeStorageSet("session", AUTH_USER_KEY, JSON.stringify(user));
  notifyAuthSessionChanged();
}

export function login(token: string, user: AuthUser): void {
  saveAuthSession(token, user);
}

export function clearAuthSession(): void {
  if (typeof window === "undefined") return;
  safeStorageRemove("session", AUTH_TOKEN_KEY);
  safeStorageRemove("session", AUTH_USER_KEY);
  safeStorageRemove("local", AUTH_TOKEN_KEY);
  safeStorageRemove("local", AUTH_USER_KEY);
  safeStorageRemove("local", "safehome_anonymous_user_id");
  safeStorageRemove("local", "safehome_dismissed_data_claim_id");
  safeStorageRemove("local", "safehome:selectedTrainingCard");
  safeStorageRemove("local", "safehome:latestTrainingRecommendation");
  safeStorageRemove("local", "safehome:threeDayLightPlan");
  notifyAuthSessionChanged();
}

export function getPendingLogout(): PendingLogout | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = safeStorageGet("local", PENDING_LOGOUT_KEY);
    const parsed = raw ? (JSON.parse(raw) as PendingLogout) : null;
    const requestedAt = parsed ? Date.parse(parsed.requested_at) : Number.NaN;
    if (!parsed?.user_id || !Number.isFinite(requestedAt) || Date.now() - requestedAt > PENDING_LOGOUT_MAX_AGE_MS) {
      safeStorageRemove("local", PENDING_LOGOUT_KEY);
      return null;
    }
    return parsed;
  } catch {
    safeStorageRemove("local", PENDING_LOGOUT_KEY);
    return null;
  }
}

export function markPendingLogout(user: AuthUser): void {
  if (typeof window === "undefined" || !user.id) return;
  const marker: PendingLogout = {
    user_id: user.id,
    auth_epoch: Number.isInteger(user.auth_epoch) ? Number(user.auth_epoch) : null,
    requested_at: new Date().toISOString(),
  };
  safeStorageSet("local", PENDING_LOGOUT_KEY, JSON.stringify(marker));
}

export function clearPendingLogout(): void {
  if (typeof window === "undefined") return;
  safeStorageRemove("local", PENDING_LOGOUT_KEY);
}

export function clearPendingLogoutForUser(userId: string): void {
  const pending = getPendingLogout();
  if (!pending || pending.user_id === userId) {
    clearPendingLogout();
  }
}

export function logout(): void {
  clearAuthSession();
}

export function isLoggedIn(): boolean {
  return !!getStoredAuthToken();
}
