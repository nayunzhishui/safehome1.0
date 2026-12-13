// Author: Antigravity | Date: 2026-12-14 | Tool created by Antigravity
import type { UXGovernanceWorkbench } from "../../../../../shared/types/api";
import { createIdempotencyKey, requestDomainJson } from "./httpClient";

export type ExperienceGovernanceWorkbenchResponse = UXGovernanceWorkbench & {
  total: number;
  audit_runs_total: number;
  evidence_packages_total: number;
  limit: number;
  offset: number;
  window_count: number;
};

export interface ExperienceWorkbenchQuery {
  limit?: number;
  offset?: number;
}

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

export const experienceGovernanceWorkbenchApi = {
  getWorkbench(
    params: ExperienceWorkbenchQuery = {},
    options: { signal?: AbortSignal } = {},
  ): Promise<ExperienceGovernanceWorkbenchResponse> {
    const limit = clampInteger(params.limit, 15, 1, 200);
    const offset = clampInteger(params.offset, 0, 0, 2_147_483_647);
    const query = buildQuery({ limit, offset });

    return requestDomainJson<ExperienceGovernanceWorkbenchResponse>(
      `/api/ux-governance/workbench${query}`,
      {
        signal: options.signal,
        fallbackMessage: "体验与无障碍治理数据读取失败，请确认当前账号权限后重试。",
      },
    );
  },

  createEvidencePackage(
    options: { idempotencyKey?: string; signal?: AbortSignal } = {},
  ): Promise<Record<string, unknown>> {
    return requestDomainJson<Record<string, unknown>>("/api/ux-governance/evidence-packages", {
      method: "POST",
      idempotencyKey: options.idempotencyKey || createIdempotencyKey("ux-evidence-package"),
      signal: options.signal,
      fallbackMessage: "生成体验核对归档包失败，请稍后重试。",
    });
  },
};
