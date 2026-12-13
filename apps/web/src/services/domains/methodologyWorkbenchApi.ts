// Author: Antigravity | Date: 2026-12-14 | Tool created by Antigravity
import type {
  ResearchMethodologyCheck,
  ResearchMethodologyConfig,
  ResearchMethodologyRegistry,
  ResearchMethodologySimulation,
  ResearchMethodologyVersion,
} from "../../../../../shared/types/api";
import { DomainApiError, requestDomainJson } from "./httpClient";

export { DomainApiError };

export interface MethodologyVersionSummary {
  id: string;
  version_id?: string;
  version: string;
  status: "draft_before_freeze";
  registry_hash: string;
  formal_freeze_allowed: 0;
  real_outcome_data_accessed: 0;
  created_by: string;
  created_at: string;
  measure_count?: number;
  unresolved_blocker_count?: number;
  registry?: ResearchMethodologyRegistry;
}

export interface MethodologyVersionListResponse {
  items: MethodologyVersionSummary[];
  total: number;
  offset?: number;
  limit?: number;
  summary?: boolean;
}

export type MethodologySyncResponse = ResearchMethodologyVersion & {
  version_id?: string;
  reused?: boolean;
};

export interface MethodologyEvidenceCheckRecord {
  id: string;
  version_id: string;
  check_type?: string;
  status: string;
  artifact_hash: string;
  results?: Record<string, unknown>;
  created_by?: string;
  created_at?: string;
  [key: string]: unknown;
}

export interface MethodologyEvidenceSimulationRecord {
  id: string;
  version_id: string;
  simulation_version?: string;
  status: string;
  artifact_hash: string;
  parameters?: Record<string, unknown>;
  metrics?: Record<string, unknown>;
  contains_real_data?: 0 | boolean;
  confirmatory_power_claim?: 0 | boolean;
  created_by?: string;
  created_at?: string;
  [key: string]: unknown;
}

export interface MethodologyEvidencePackagePayload {
  registry_version?: string;
  registry_hash?: string;
  machine_check?: { id: string; status: string; artifact_hash: string };
  synthetic_simulation?: { id: string; status: string; artifact_hash: string };
  signature_placeholders?: Array<{ role: string; status: string; evidence_required: string }>;
  unresolved_blockers?: string[];
  status?: string;
  formal_freeze_recorded?: boolean;
  confirmatory_analysis_allowed?: boolean;
  real_outcome_rows_read?: number;
  boundary_notice?: string;
  [key: string]: unknown;
}

export interface MethodologyEvidencePackageRecord {
  id: string;
  version_id: string;
  status: string;
  artifact_hash: string;
  formal_freeze_recorded?: 0 | boolean;
  package?: MethodologyEvidencePackagePayload;
  created_by?: string;
  created_at?: string;
  [key: string]: unknown;
}

export interface MethodologyEvidenceResponse {
  version_id?: string;
  checks: MethodologyEvidenceCheckRecord[];
  simulations: MethodologyEvidenceSimulationRecord[];
  packages: MethodologyEvidencePackageRecord[];
}

export const MAX_METHODOLOGY_DISABLE_REASON_LEN = 191;

const BASE_PATH = "/api/research/methodology";

function buildQuery(params: Record<string, string | number | undefined | null>): string {
  const sp = new URLSearchParams();
  Object.entries(params).forEach(([key, value]) => {
    if (value === undefined || value === null || value === "") return;
    sp.set(key, String(value));
  });
  const text = sp.toString();
  return text ? `?${text}` : "";
}

function clampInt(value: number | undefined, fallback: number, min: number, max: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, Math.trunc(value)));
}

export const methodologyWorkbenchApi = {
  getConfig(options: { signal?: AbortSignal } = {}): Promise<ResearchMethodologyConfig> {
    return requestDomainJson<ResearchMethodologyConfig>(`${BASE_PATH}/config`, {
      signal: options.signal,
      fallbackMessage: "研究方法工作台配置读取失败。",
    });
  },

  getRegistry(options: { signal?: AbortSignal } = {}): Promise<ResearchMethodologyRegistry> {
    return requestDomainJson<ResearchMethodologyRegistry>(`${BASE_PATH}/registry`, {
      signal: options.signal,
      fallbackMessage: "研究方法注册表读取失败。",
    });
  },

  listVersions(
    params: { offset?: number; limit?: number; summary?: boolean } = {},
    options: { signal?: AbortSignal } = {},
  ): Promise<MethodologyVersionListResponse> {
    const query = buildQuery({
      offset: clampInt(params.offset, 0, 0, 100000),
      limit: clampInt(params.limit, 10, 1, 100),
      summary: params.summary === false ? "0" : "1",
    });
    return requestDomainJson<MethodologyVersionListResponse>(`${BASE_PATH}/versions${query}`, {
      signal: options.signal,
      fallbackMessage: "研究方法历史版本读取失败。",
    });
  },

  syncRegistry(): Promise<MethodologySyncResponse> {
    return requestDomainJson<MethodologySyncResponse>(`${BASE_PATH}/versions/sync`, {
      method: "POST",
      fallbackMessage: "同步研究方法版本失败。",
    });
  },

  runChecks(versionId?: string): Promise<ResearchMethodologyCheck> {
    const body = versionId?.trim() ? { version_id: versionId.trim() } : {};
    return requestDomainJson<ResearchMethodologyCheck>(`${BASE_PATH}/checks/run`, {
      method: "POST",
      body,
      fallbackMessage: "运行结构完整性检查失败。",
    });
  },

  runSimulation(versionId?: string): Promise<ResearchMethodologySimulation> {
    const body = versionId?.trim() ? { version_id: versionId.trim() } : {};
    return requestDomainJson<ResearchMethodologySimulation>(`${BASE_PATH}/simulations/run`, {
      method: "POST",
      body,
      fallbackMessage: "运行合成可行性仿真失败。",
    });
  },

  getEvidence(
    versionId?: string,
    options: { signal?: AbortSignal } = {},
  ): Promise<MethodologyEvidenceResponse> {
    const query = buildQuery({
      version_id: versionId?.trim() || undefined,
    });
    return requestDomainJson<MethodologyEvidenceResponse>(`${BASE_PATH}/evidence${query}`, {
      signal: options.signal,
      fallbackMessage: "研究方法检查证据读取失败。",
    });
  },

  createEvidencePackage(versionId?: string): Promise<Record<string, unknown>> {
    const body = versionId?.trim() ? { version_id: versionId.trim() } : {};
    return requestDomainJson<Record<string, unknown>>(`${BASE_PATH}/evidence-packages`, {
      method: "POST",
      body,
      fallbackMessage: "生成待签字证据包失败。",
    });
  },

  disableWorkbench(reason: string): Promise<{ disabled: boolean; changed_at: string }> {
    return requestDomainJson<{ disabled: boolean; changed_at: string }>(`${BASE_PATH}/disable`, {
      method: "POST",
      body: { reason: reason.trim().slice(0, MAX_METHODOLOGY_DISABLE_REASON_LEN) },
      fallbackMessage: "停用研究方法工作台失败。",
    });
  },
};
