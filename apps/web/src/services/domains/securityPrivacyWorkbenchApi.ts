// Author: Antigravity | Date: 2026-12-14 | Tool created by Antigravity
import type {
  IdentityMergeWorkflow,
  ResearchParticipantPage,
  SecurityScanResult,
  SecurityWorkbench,
  Task36ReliabilitySecurityRegistry,
} from "../../../../../shared/types/api";
import { createIdempotencyKey, requestDomainJson } from "./httpClient";

export type SecurityEventStatusFilter = "all" | "open" | "resolved";

export interface SecurityEventItem {
  id: string;
  actor_id?: string | null;
  event_type: string;
  severity: string;
  target_type?: string | null;
  target_id?: string | null;
  request_id?: string | null;
  metadata?: Record<string, unknown>;
  status: "open" | "resolved" | string;
  resolved_by?: string | null;
  resolved_at?: string | null;
  created_at: string;
}

export interface PrivacyDeletionVerificationItem {
  id: string;
  request_id: string;
  execution_id?: string;
  scope_hash?: string;
  verification?: Record<string, unknown>;
  status: string;
  verified_at: string;
  created_at?: string;
}

export interface SecurityControlRunItem {
  id: string;
  actor_id?: string | null;
  registry_version?: string;
  registry_hash?: string;
  mode?: string;
  status: string;
  artifact_hash?: string;
  created_at: string;
  summary?: {
    hard_checks_passed?: boolean;
    blockers?: string[];
    warnings?: string[];
    checks?: Array<{
      id: string;
      status: string;
      severity: string;
      count?: number;
      paths?: string[];
      packages?: string[];
      reason?: string;
    }>;
  };
}

export type SecurityPrivacyWorkbenchResponse = Omit<
  SecurityWorkbench,
  "runs" | "events" | "deletion_verifications"
> & {
  task36_integration?: Task36ReliabilitySecurityRegistry;
  runs: SecurityControlRunItem[];
  events: SecurityEventItem[];
  total: number;
  limit: number;
  offset: number;
  deletion_verifications: PrivacyDeletionVerificationItem[];
};

export interface SecurityWorkbenchQuery {
  status?: SecurityEventStatusFilter;
  limit?: number;
  offset?: number;
}

export interface ParticipantSearchQuery {
  q?: string;
  page?: number;
  page_size?: number;
}

export interface CreateIdentityMergeInput {
  source_user_id: string;
  target_user_id: string;
  reason_code: string;
  idempotency_key: string;
}

export type IdentityMergeAction = "confirm" | "execute" | "verify" | "rollback";

function buildQuery(params: Record<string, string | number | undefined | null>): string {
  const sp = new URLSearchParams();
  Object.entries(params).forEach(([key, value]) => {
    if (value === undefined || value === null || value === "") return;
    sp.set(key, String(value));
  });
  const text = sp.toString();
  return text ? `?${text}` : "";
}

function clampInteger(value: number | undefined, fallback: number, min: number, max: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, Math.trunc(value)));
}

export const securityPrivacyWorkbenchApi = {
  getWorkbench(
    params: SecurityWorkbenchQuery = {},
    options: { signal?: AbortSignal } = {},
  ): Promise<SecurityPrivacyWorkbenchResponse> {
    const status = params.status && ["all", "open", "resolved"].includes(params.status)
      ? params.status
      : undefined;
    const limit = clampInteger(params.limit, 20, 1, 200);
    const offset = clampInteger(params.offset, 0, 0, 2_147_483_647);
    const query = buildQuery({ status, limit, offset });

    return requestDomainJson<SecurityPrivacyWorkbenchResponse>(`/api/security/workbench${query}`, {
      signal: options.signal,
      fallbackMessage: "安全与隐私工作台数据读取失败，请确认当前账号权限后重试。",
    });
  },

  runSecurityScan(
    options: { idempotencyKey?: string; signal?: AbortSignal } = {},
  ): Promise<SecurityScanResult> {
    return requestDomainJson<SecurityScanResult>("/api/security/scans", {
      method: "POST",
      idempotencyKey: options.idempotencyKey || createIdempotencyKey("security-scan"),
      signal: options.signal,
      fallbackMessage: "本地安全扫描未能执行，请检查服务端配置。",
    });
  },

  resolveSecurityEvent(
    eventId: string,
    resolutionNote: string,
    options: { idempotencyKey?: string; signal?: AbortSignal } = {},
  ): Promise<SecurityEventItem> {
    const trimmed = resolutionNote.trim().slice(0, 500);
    return requestDomainJson<SecurityEventItem>(
      `/api/security/events/${encodeURIComponent(eventId)}/resolve`,
      {
        method: "POST",
        idempotencyKey: options.idempotencyKey || createIdempotencyKey("security-event-resolve"),
        body: trimmed ? { resolution_note: trimmed } : {},
        signal: options.signal,
        fallbackMessage: "标记安全事件失败，请稍后重试。",
      },
    );
  },

  updateAccountStatus(
    userId: string,
    input: { status: "active" | "disabled"; reason_code: string; expected_auth_epoch?: number },
    options: { idempotencyKey?: string; signal?: AbortSignal } = {},
  ): Promise<Record<string, unknown>> {
    return requestDomainJson<Record<string, unknown>>(
      `/api/security/accounts/${encodeURIComponent(userId)}/status`,
      {
        method: "PATCH",
        idempotencyKey: options.idempotencyKey || createIdempotencyKey("security-account-status"),
        body: input,
        signal: options.signal,
        fallbackMessage: "更新账号状态失败，请刷新后重试。",
      },
    );
  },

  listParticipants(
    params: ParticipantSearchQuery = {},
    options: { signal?: AbortSignal } = {},
  ): Promise<ResearchParticipantPage> {
    const q = params.q?.trim().slice(0, 100) || undefined;
    const page = clampInteger(params.page, 1, 1, 10000);
    const page_size = clampInteger(params.page_size, 10, 1, 100);
    const query = buildQuery({ q, page, page_size });

    return requestDomainJson<ResearchParticipantPage>(`/api/research/participants${query}`, {
      signal: options.signal,
      fallbackMessage: "参与者列表检索失败，请稍后重试。",
    });
  },

  createIdentityMergeCandidate(
    input: CreateIdentityMergeInput,
    options: { signal?: AbortSignal } = {},
  ): Promise<IdentityMergeWorkflow> {
    return requestDomainJson<IdentityMergeWorkflow>("/api/auth/admin-account-merges", {
      method: "POST",
      idempotencyKey: input.idempotency_key,
      body: {
        source_user_id: input.source_user_id,
        target_user_id: input.target_user_id,
        reason_code: input.reason_code,
      },
      signal: options.signal,
      fallbackMessage: "生成账号合并候选预览失败，请检查账号信息后重试。",
    });
  },

  getIdentityMergeWorkflow(
    workflowId: string,
    options: { signal?: AbortSignal } = {},
  ): Promise<IdentityMergeWorkflow> {
    return requestDomainJson<IdentityMergeWorkflow>(
      `/api/auth/admin-account-merges/${encodeURIComponent(workflowId)}`,
      {
        signal: options.signal,
        fallbackMessage: "读取账号合并工作流最新状态失败，请稍后重试。",
      },
    );
  },

  actOnIdentityMerge(
    workflowId: string,
    action: IdentityMergeAction,
    expectedVersion: number,
    idempotencyKey: string,
    options: { signal?: AbortSignal } = {},
  ): Promise<IdentityMergeWorkflow> {
    return requestDomainJson<IdentityMergeWorkflow>(
      `/api/auth/admin-account-merges/${encodeURIComponent(workflowId)}/${action}`,
      {
        method: "POST",
        idempotencyKey,
        body: {
          expected_version: expectedVersion,
          confirm: action === "confirm" || action === "rollback",
        },
        signal: options.signal,
        fallbackMessage: "账号合并流转操作未能完成，请刷新后核对最新状态。",
      },
    );
  },
};
