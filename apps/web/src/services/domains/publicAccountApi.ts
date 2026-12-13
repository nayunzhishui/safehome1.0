// Author: Antigravity | Date: 2026-12-01 | Tool created by Antigravity
// 公网 2C 账号与隐私分域 client（W5-01）：登录、注册、退出、当前用户、数据认领、登录方式与隐私申请。
// 只声明这些公开端点，不引入 shared/constants/api.ts 的全量端点表，保证 public-2c 产物里不出现任何后台/科研路径。
// 端点字符串必须与 shared/constants/api.ts 同名键保持一致（tests/test_w5_01_web_build_isolation.py 校验）。
import type { AuthUser } from "../authState";
import { clearPendingLogout, getPendingLogout } from "../authState";
import { clearAnonymousUserId, getAnonymousUserId } from "../userIdentity";
import type { DataClaimPreview, DataClaimResult, IdentityStatus, PrivacyRequest } from "../../../../../shared/types/api";
import { DomainApiError, requestDomainJson } from "./httpClient";

export const PUBLIC_ACCOUNT_ENDPOINTS = {
  authLogin: "/api/auth/login",
  authRegister: "/api/auth/register",
  authLogout: "/api/auth/logout",
  authMe: "/api/auth/me",
  authChangePassword: "/api/auth/change-password",
  authCapabilities: "/api/auth/capabilities",
  authDataClaimPreview: "/api/auth/data-claim-preview",
  authDataClaim: "/api/auth/data-claim",
  authIdentityStatus: "/api/auth/identity-status",
  authIdentityUnbind: "/api/auth/identity-unbind",
  privacyRequests: "/api/privacy/requests",
  privacyConsentStatus: "/api/privacy/consent-status",
  privacyRevokeConsent: "/api/privacy/revoke-consent",
  privacyDeleteMyData: "/api/privacy/delete-my-data",
  privacyExportMyData: "/api/privacy/export-my-data",
  privacySelfDeleteStatus: "/api/privacy/self-delete/status",
  privacySelfDeleteRequest: "/api/privacy/self-delete/request",
  privacySelfDeleteCancel: "/api/privacy/self-delete/cancel",
} as const;

export interface SelfDeleteStatus {
  has_request: boolean;
  id: string | null;
  user_id: string;
  status: "none" | "cooling_off" | "scheduled" | "cancelled" | "executed" | string;
  requested_at: string | null;
  scheduled_delete_at: string | null;
  cancelled_at: string | null;
  executed_at: string | null;
  cooling_off_days: number;
  can_cancel: boolean;
  cancel_endpoint?: string;
  cancel_guidance?: string;
  already_scheduled?: boolean;
}

export interface LoginResult {
  token: string;
  user: AuthUser;
  pending_logout_resolved: boolean;
  pending_logout_user_mismatch: boolean;
}

export async function login(creds: { username: string; password: string }): Promise<LoginResult> {
  const pending = getPendingLogout();
  const data = await requestDomainJson<LoginResult>(PUBLIC_ACCOUNT_ENDPOINTS.authLogin, {
    method: "POST",
    body: {
      ...creds,
      anonymous_id: getAnonymousUserId(),
      ...(pending
        ? {
            revoke_previous_sessions: true,
            pending_logout_user_id: pending.user_id,
            pending_logout_auth_epoch: pending.auth_epoch,
          }
        : {}),
    },
    fallbackMessage: "登录暂时没有完成，请稍后再试。",
  });
  if (data.pending_logout_resolved) clearPendingLogout();
  clearAnonymousUserId();
  return data;
}

export async function register(creds: {
  username: string;
  password: string;
  role?: string;
  nickname?: string;
}): Promise<{ token: string; user: AuthUser }> {
  const data = await requestDomainJson<{ token: string; user: AuthUser }>(PUBLIC_ACCOUNT_ENDPOINTS.authRegister, {
    method: "POST",
    body: { ...creds, anonymous_id: getAnonymousUserId() },
    fallbackMessage: "注册暂时没有完成，请稍后再试。",
  });
  clearAnonymousUserId();
  return data;
}

export function logout(): Promise<{ message: string; tokens_revoked: boolean; already_inactive: boolean }> {
  return requestDomainJson(PUBLIC_ACCOUNT_ENDPOINTS.authLogout, { method: "POST" });
}

export interface AuthCapabilities {
  student_entry_enabled: boolean;
  commerce_enabled: boolean;
}

export function getAuthCapabilities(): Promise<AuthCapabilities> {
  return requestDomainJson<AuthCapabilities>(PUBLIC_ACCOUNT_ENDPOINTS.authCapabilities, {
    fallbackMessage: "暂时未能读取登录注册能力。",
  });
}

export async function getCurrentUser(): Promise<AuthUser> {
  const data = await requestDomainJson<{ user: AuthUser }>(PUBLIC_ACCOUNT_ENDPOINTS.authMe);
  return data.user;
}

export function changePassword(input: {
  current_password: string;
  new_password: string;
}): Promise<{ token: string; user: AuthUser; sessions_revoked: boolean }> {
  return requestDomainJson(PUBLIC_ACCOUNT_ENDPOINTS.authChangePassword, { method: "POST", body: input });
}

export function getDataClaimPreview(): Promise<DataClaimPreview> {
  return requestDomainJson<DataClaimPreview>(PUBLIC_ACCOUNT_ENDPOINTS.authDataClaimPreview);
}

export function claimAnonymousData(claimId: string, expectedVersion = 0): Promise<DataClaimResult> {
  return requestDomainJson<DataClaimResult>(PUBLIC_ACCOUNT_ENDPOINTS.authDataClaim, {
    method: "POST",
    idempotencyKey: `data-claim-${claimId}`,
    body: { claim_id: claimId, confirm: true, expected_version: expectedVersion },
  });
}

export function getIdentityStatus(): Promise<IdentityStatus> {
  return requestDomainJson<IdentityStatus>(PUBLIC_ACCOUNT_ENDPOINTS.authIdentityStatus);
}

export function unbindIdentity(identityType: "wechat" | "phone", expectedAuthEpoch: number): Promise<IdentityStatus> {
  return requestDomainJson<IdentityStatus>(PUBLIC_ACCOUNT_ENDPOINTS.authIdentityUnbind, {
    method: "POST",
    body: { identity_type: identityType, expected_auth_epoch: expectedAuthEpoch, confirm: true },
  });
}

export function appealPrivacyRequest(requestId: string, reason: string, idempotencyKey: string): Promise<PrivacyRequest> {
  return requestDomainJson<PrivacyRequest>(`${PUBLIC_ACCOUNT_ENDPOINTS.privacyRequests}/${encodeURIComponent(requestId)}/appeal`, {
    method: "POST",
    idempotencyKey,
    body: { reason },
  });
}

export function getSelfDeleteStatus(): Promise<SelfDeleteStatus> {
  return requestDomainJson<SelfDeleteStatus>(PUBLIC_ACCOUNT_ENDPOINTS.privacySelfDeleteStatus, {
    fallbackMessage: "暂时未能读取账号注销状态，请稍后刷新。",
  });
}

export function requestSelfDelete(input: { confirm_delete: true; reason?: string }): Promise<SelfDeleteStatus> {
  return requestDomainJson<SelfDeleteStatus>(PUBLIC_ACCOUNT_ENDPOINTS.privacySelfDeleteRequest, {
    method: "POST",
    body: {
      confirm_delete: input.confirm_delete,
      ...(input.reason?.trim() ? { reason: input.reason.trim().slice(0, 500) } : {}),
    },
    fallbackMessage: "发起自助注销申请暂时未完成，请稍后重试。",
  });
}

export function cancelSelfDelete(): Promise<SelfDeleteStatus> {
  return requestDomainJson<SelfDeleteStatus>(PUBLIC_ACCOUNT_ENDPOINTS.privacySelfDeleteCancel, {
    method: "POST",
    fallbackMessage: "撤销注销申请暂时未完成，请稍后重试。",
  });
}

export function exportMyPrivacyData(userId?: string): Promise<Record<string, unknown>> {
  const query = userId ? `?user_id=${encodeURIComponent(userId)}` : "";
  return requestDomainJson<Record<string, unknown>>(`${PUBLIC_ACCOUNT_ENDPOINTS.privacyExportMyData}${query}`, {
    fallbackMessage: "导出数据摘要暂时未完成，请稍后重试。",
  });
}

export function isUnauthorizedError(error: unknown): boolean {
  return error instanceof DomainApiError ? error.status === 401 : Boolean(error && (error as { status?: number }).status === 401);
}

export function formatAccountError(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

export const publicAccountApi = {
  login,
  register,
  logout,
  getAuthCapabilities,
  getCurrentUser,
  changePassword,
  getDataClaimPreview,
  claimAnonymousData,
  getIdentityStatus,
  unbindIdentity,
  appealPrivacyRequest,
  getSelfDeleteStatus,
  requestSelfDelete,
  cancelSelfDelete,
  exportMyPrivacyData,
};
