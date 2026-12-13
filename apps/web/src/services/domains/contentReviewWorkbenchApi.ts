// Author: Antigravity | Date: 2026-12-14 | Tool created by Antigravity
import type {
  ContentGovernanceDiff,
  ContentGovernanceDraftInput,
  ContentGovernanceInventoryItem,
  ContentGovernanceMetadata,
  ContentGovernanceReview,
  ContentGovernanceStatus,
  ContentGovernanceValidation,
  ContentReplayCase,
  ContentReplayResult,
  ContentReviewDiscipline,
} from "../../../../../shared/types/api";
import { requestDomainJson } from "./httpClient";

export interface ContentGovernanceInventoryItemRecord extends ContentGovernanceInventoryItem {
  disk_hash?: string | null;
}

export interface ContentGovernanceInventoryQuery {
  content_type?: string;
  q?: string;
  limit?: number;
  offset?: number;
}

export interface ContentGovernanceInventoryListResponse {
  items: ContentGovernanceInventoryItemRecord[];
  total: number;
  counts_by_type: Record<string, number>;
  limit: number | null;
  offset: number;
  missing_sources: string[];
  manifest_version?: string | null;
  import_policy: string;
}

export interface ContentGovernanceReleaseRecord {
  id: string;
  version_id: string;
  content_type: string;
  item_id: string;
  payload_hash: string;
  artifact_id?: string | null;
  previous_release_id?: string | null;
  release_reason?: string | null;
  status: "active" | "paused" | "superseded" | "retired" | string;
  released_by?: string;
  created_at?: string;
}

export interface ContentGovernanceDependencyItem {
  source_file?: string;
  dependency_type?: string;
  dependency_id?: string | null;
  count?: number;
}

export interface ContentGovernanceDependencyImpact {
  content_type?: string;
  item_id?: string;
  has_dependencies: boolean;
  impacts: ContentGovernanceDependencyItem[];
}

export interface ContentGovernanceVersionSummary {
  id: string;
  content_type: string;
  item_id: string;
  version: string;
  parent_version_id?: string | null;
  payload_hash: string;
  payload?: Record<string, unknown> | string;
  metadata: ContentGovernanceMetadata;
  status: ContentGovernanceStatus;
  created_by: string;
  created_at: string;
  updated_at: string;
  submitted_at?: string | null;
  published_at?: string | null;
  retired_at?: string | null;
}

export interface ContentGovernanceVersionDetail extends ContentGovernanceVersionSummary {
  payload: Record<string, unknown> | string;
  reviews: ContentGovernanceReview[];
  releases: ContentGovernanceReleaseRecord[];
  validation?: ContentGovernanceValidation;
  dependency_impact?: ContentGovernanceDependencyImpact;
}

export interface ContentGovernanceVersionListQuery {
  content_type?: string;
  item_id?: string;
  limit?: number;
  offset?: number;
  summary?: boolean;
  include_payload?: boolean;
}

export interface ContentGovernanceVersionListResponse {
  items: ContentGovernanceVersionSummary[];
  total: number;
  limit: number;
  offset: number;
}

export interface ContentGovernanceActiveDescriptor {
  content_type: string;
  item_id: string;
  source_file: string;
  payload_hash: string;
  release_id: string | null;
  version_id: string | null;
  governance_status: "published" | "legacy_active_unregistered" | string;
}

export interface ContentGovernanceRegisterResult {
  created: number;
  skipped: number;
  missing_sources: string[];
  auto_approved: boolean;
}

export interface ContentGovernanceReviewPayload {
  discipline: ContentReviewDiscipline;
  decision: "approved" | "rejected";
  evidence_path: string;
  note?: string;
}

export interface ContentGovernancePublishPayload {
  confirm_publish: true;
  expected_hash: string;
  dependency_impact_confirmed: boolean;
  release_reason: string;
}

export interface ContentGovernanceReleaseActionPayload {
  confirm_action: true;
  dependency_impact_confirmed?: boolean;
  reason?: string;
}

export interface ContentGovernanceReleaseActionResult {
  release_id: string;
  version_id?: string;
  status: string;
  artifact_id?: string;
  artifact_hash?: string;
  generation?: number;
  restored?: boolean;
  dependency_impact?: ContentGovernanceDependencyImpact;
}

function buildQuery(params: Record<string, string | number | boolean | undefined | null>): string {
  const sp = new URLSearchParams();
  Object.entries(params).forEach(([key, value]) => {
    if (value === undefined || value === null || value === "") return;
    sp.set(key, String(value));
  });
  const text = sp.toString();
  return text ? `?${text}` : "";
}

function clampPageLimit(value: number | undefined, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.max(1, Math.min(100, Math.trunc(value)));
}

function clampOffset(value: number | undefined): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return 0;
  return Math.max(0, Math.trunc(value));
}

export const contentReviewWorkbenchApi = {
  listInventory(
    params: ContentGovernanceInventoryQuery = {},
    options: { signal?: AbortSignal } = {},
  ): Promise<ContentGovernanceInventoryListResponse> {
    const query = buildQuery({
      content_type: params.content_type?.trim() || undefined,
      q: params.q?.trim().slice(0, 100) || undefined,
      limit: params.limit !== undefined ? clampPageLimit(params.limit, 20) : undefined,
      offset: params.offset !== undefined ? clampOffset(params.offset) : undefined,
    });
    return requestDomainJson<ContentGovernanceInventoryListResponse>(
      `/api/content-review/inventory${query}`,
      {
        signal: options.signal,
        fallbackMessage: "运行存量清单读取失败，请确认账号权限。",
      },
    );
  },

  registerInventory(): Promise<ContentGovernanceRegisterResult> {
    return requestDomainJson<ContentGovernanceRegisterResult>(
      "/api/content-review/inventory/register",
      {
        method: "POST",
        body: {},
        fallbackMessage: "存量内容登记失败，请确认管理员权限。",
      },
    );
  },

  listVersions(
    params: ContentGovernanceVersionListQuery = {},
    options: { signal?: AbortSignal } = {},
  ): Promise<ContentGovernanceVersionListResponse> {
    const useSummary = params.include_payload ? false : (params.summary ?? true);
    const query = buildQuery({
      content_type: params.content_type?.trim() || undefined,
      item_id: params.item_id?.trim() || undefined,
      limit: clampPageLimit(params.limit, 20),
      offset: clampOffset(params.offset),
      summary: useSummary ? "1" : "0",
      include_payload: params.include_payload ? "true" : undefined,
    });
    return requestDomainJson<ContentGovernanceVersionListResponse>(
      `/api/content-review/versions${query}`,
      {
        signal: options.signal,
        fallbackMessage: "受控版本列表读取失败，请确认账号权限。",
      },
    );
  },

  getVersion(
    versionId: string,
    options: { signal?: AbortSignal } = {},
  ): Promise<ContentGovernanceVersionDetail> {
    return requestDomainJson<ContentGovernanceVersionDetail>(
      `/api/content-review/versions/${encodeURIComponent(versionId)}`,
      {
        signal: options.signal,
        fallbackMessage: "版本详情读取失败，请刷新后重试。",
      },
    );
  },

  getVersionDiff(
    versionId: string,
    options: { signal?: AbortSignal } = {},
  ): Promise<ContentGovernanceDiff> {
    return requestDomainJson<ContentGovernanceDiff>(
      `/api/content-review/versions/${encodeURIComponent(versionId)}/diff`,
      {
        signal: options.signal,
        fallbackMessage: "版本差异读取失败。",
      },
    );
  },

  getActiveDescriptor(
    contentType: string,
    itemId: string,
    options: { signal?: AbortSignal } = {},
  ): Promise<ContentGovernanceActiveDescriptor> {
    return requestDomainJson<ContentGovernanceActiveDescriptor>(
      `/api/content-review/active/${encodeURIComponent(contentType)}/${encodeURIComponent(itemId)}`,
      {
        signal: options.signal,
        fallbackMessage: "当前运行基线状态读取失败。",
      },
    );
  },

  createDraft(input: ContentGovernanceDraftInput): Promise<ContentGovernanceVersionDetail> {
    return requestDomainJson<ContentGovernanceVersionDetail>("/api/content-review/versions", {
      method: "POST",
      body: input,
      fallbackMessage: "新建内容草稿失败，请检查元数据与内容格式。",
    });
  },

  submitVersion(versionId: string): Promise<ContentGovernanceVersionDetail> {
    return requestDomainJson<ContentGovernanceVersionDetail>(
      `/api/content-review/versions/${encodeURIComponent(versionId)}/submit`,
      {
        method: "POST",
        body: {},
        fallbackMessage: "提交专业审核失败，请刷新版本状态后重试。",
      },
    );
  },

  reviewVersion(
    versionId: string,
    payload: ContentGovernanceReviewPayload,
  ): Promise<ContentGovernanceVersionDetail> {
    return requestDomainJson<ContentGovernanceVersionDetail>(
      `/api/content-review/versions/${encodeURIComponent(versionId)}/reviews`,
      {
        method: "POST",
        body: payload,
        fallbackMessage: "专业审核结论保存失败，请检查权限或刷新版本状态。",
      },
    );
  },

  publishVersion(
    versionId: string,
    payload: ContentGovernancePublishPayload,
  ): Promise<Record<string, unknown>> {
    return requestDomainJson<Record<string, unknown>>(
      `/api/content-review/versions/${encodeURIComponent(versionId)}/publish`,
      {
        method: "POST",
        body: payload,
        fallbackMessage: "受控发布失败，请刷新核对版本状态与哈希。",
      },
    );
  },

  changeReleaseState(
    releaseId: string,
    action: "pause" | "retire" | "restore",
    payload: ContentGovernanceReleaseActionPayload,
  ): Promise<ContentGovernanceReleaseActionResult> {
    return requestDomainJson<ContentGovernanceReleaseActionResult>(
      `/api/content-review/releases/${encodeURIComponent(releaseId)}/${encodeURIComponent(action)}`,
      {
        method: "POST",
        body: payload,
        fallbackMessage: "发布状态变更失败，请刷新确认当前发布状态。",
      },
    );
  },

  runSyntheticReplay(cases?: ContentReplayCase[]): Promise<ContentReplayResult> {
    return requestDomainJson<ContentReplayResult>("/api/content-review/replay", {
      method: "POST",
      body: {
        contains_real_data: false,
        ...(cases ? { cases } : {}),
      },
      fallbackMessage: "合成规则回放校验运行失败，请稍后重试。",
    });
  },
};
