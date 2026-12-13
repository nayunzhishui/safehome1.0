// Author: Antigravity | Date: 2026-12-14 | Tool created by Antigravity
import type { AdminWorksheet, AdminWorksheetInput } from "../../../../../shared/types/api";
import {
  contentReviewWorkbenchApi,
  type ContentGovernanceInventoryItemRecord,
} from "./contentReviewWorkbenchApi";
import { requestDomainJson } from "./httpClient";

export interface AdminWorksheetRecord extends AdminWorksheet {
  scoring_notes?: Record<string, unknown> | null;
  audience_class_detail?: string | null;
  _meta?: Record<string, unknown> | null;
}

export type AdminWorksheetDraftInput = AdminWorksheetInput & {
  scoring_notes?: Record<string, unknown> | null;
  audience_class_detail?: string | null;
  _meta?: Record<string, unknown> | null;
};

export const WORKSHEET_WRITABLE_FIELDS = [
  "display_title",
  "source_title",
  "source_file",
  "category",
  "audience_class",
  "reflex_node",
  "questions",
  "dimensions",
  "dimension_score_method",
  "scoring_notes",
  "search_keywords",
  "boundary_notice",
  "result_disclaimer",
  "instructions",
  "sensitive_category",
  "profile_model_id",
  "enabled_for_user",
  "review_status",
  "review_note",
  "source_version",
  "source_type",
  "audience",
  "audience_class_detail",
  "recommended_card_ids",
  "sections",
  "scoring",
  "pages",
  "_meta",
] as const;

export type WorksheetWritableField = (typeof WORKSHEET_WRITABLE_FIELDS)[number];

const WORKSHEET_WRITABLE_SET = new Set<string>(WORKSHEET_WRITABLE_FIELDS);
const NON_SUBSTANTIVE_FIELDS = new Set<string>(["review_note", "review_status", "enabled_for_user"]);

export interface AdminWorksheetListQuery {
  q?: string;
  review_status?: string;
  category?: string;
  audience_class?: string;
  enabled_for_user?: "" | "1" | "0";
  limit?: number;
  offset?: number;
}

export interface AdminWorksheetListResponse {
  items: AdminWorksheetRecord[];
  count: number;
  total_count: number;
  limit: number | null;
  offset: number;
  has_more: boolean;
}

export interface WorksheetKpiCounts {
  total: number;
  enabled: number;
  hidden: number;
  pilotReview: number;
}

export interface WorksheetGovernanceIndex {
  byWorksheetId: Record<string, ContentGovernanceInventoryItemRecord>;
  total: number;
  truncated: boolean;
}

export interface WorksheetUpdateDiff {
  changes: Record<string, unknown>;
  changedFields: WorksheetWritableField[];
  hasChanges: boolean;
  isSubstantive: boolean;
}

const INVENTORY_PAGE_LIMIT = 100;
const INVENTORY_MAX_PAGES = 10;

function buildQuery(params: Record<string, string | number | undefined | null>): string {
  const sp = new URLSearchParams();
  Object.entries(params).forEach(([key, value]) => {
    if (value === undefined || value === null || value === "") return;
    sp.set(key, String(value));
  });
  const text = sp.toString();
  return text ? `?${text}` : "";
}

function clampLimit(value: number | undefined, fallback = 20): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.max(1, Math.min(100, Math.trunc(value)));
}

function clampOffset(value: number | undefined): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(10000, Math.trunc(value)));
}

function normalizeStringList(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value
      .map((item) => (typeof item === "string" ? item.trim() : ""))
      .filter(Boolean);
  }
  if (typeof value === "string") {
    return value
      .split(/[,，\n]/)
      .map((item) => item.trim())
      .filter(Boolean);
  }
  return [];
}

function canonicalJson(value: unknown): string {
  if (value === null || value === undefined) return "null";
  if (typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalJson(item)).join(",")}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(obj[k])}`).join(",")}}`;
}

function sanitizeFieldValue(field: WorksheetWritableField, value: unknown): unknown {
  if (value === undefined) return undefined;
  if (field === "recommended_card_ids" || field === "search_keywords") {
    return normalizeStringList(value);
  }
  if (field === "questions" || field === "sections") {
    if (!Array.isArray(value)) return undefined;
    return value.filter((item) => item !== null && typeof item === "object" && !Array.isArray(item));
  }
  if (field === "dimensions") {
    if (!Array.isArray(value)) return undefined;
    return value.filter(
      (item) => typeof item === "string" || (item !== null && typeof item === "object" && !Array.isArray(item)),
    );
  }
  if (field === "scoring_notes" || field === "_meta") {
    if (value !== null && typeof value === "object" && !Array.isArray(value)) {
      return value;
    }
    return undefined;
  }
  if (field === "pages") {
    if (value === null || value === "") return null;
    const n = Number(value);
    if (!Number.isFinite(n)) return null;
    return Math.max(0, Math.min(2147483647, Math.trunc(n)));
  }
  if (field === "enabled_for_user") {
    return Boolean(value);
  }
  if (field === "review_status") {
    const trimmed = typeof value === "string" ? value.trim() : "";
    return trimmed ? trimmed.slice(0, 64) : undefined;
  }
  if (field === "profile_model_id") {
    if (value === null) return null;
    const trimmed = typeof value === "string" ? value.trim() : "";
    return trimmed || null;
  }
  if (value === null) return null;
  return typeof value === "string" ? value : String(value);
}

export function sanitizeWorksheetWritablePayload(
  input: Record<string, unknown>,
  options: { includeId?: boolean } = {},
): Record<string, unknown> {
  const clean: Record<string, unknown> = {};
  if (options.includeId && typeof input.id === "string") {
    clean.id = input.id.trim();
  }
  for (const field of WORKSHEET_WRITABLE_FIELDS) {
    if (!(field in input)) continue;
    const normalized = sanitizeFieldValue(field, input[field]);
    if (normalized !== undefined) {
      clean[field] = normalized;
    }
  }
  return clean;
}

export function computeWorksheetUpdateDiff(
  current: AdminWorksheetRecord,
  draft: AdminWorksheetDraftInput,
  editableFields: ReadonlyArray<WorksheetWritableField>,
): WorksheetUpdateDiff {
  const changes: Record<string, unknown> = {};
  const changedFields: WorksheetWritableField[] = [];

  for (const field of editableFields) {
    if (!WORKSHEET_WRITABLE_SET.has(field)) continue;
    if (field === "enabled_for_user") continue;

    const rawNext = (draft as Record<string, unknown>)[field];
    const nextVal = sanitizeFieldValue(field, rawNext);
    if (nextVal === undefined) continue;

    const rawCur = (current as unknown as Record<string, unknown>)[field];
    const curVal = sanitizeFieldValue(field, rawCur);

    const normalizedCur = curVal === undefined ? null : curVal;
    const normalizedNext = nextVal === undefined ? null : nextVal;

    // Treat empty string and null equivalently for optional text fields so unchanged blanks do not trigger substantive resets.
    const sameOptionalText =
      (normalizedCur === null || normalizedCur === "") &&
      (normalizedNext === null || normalizedNext === "") &&
      typeof normalizedNext !== "boolean" &&
      typeof normalizedNext !== "number";

    if (sameOptionalText) continue;

    if (canonicalJson(normalizedCur) !== canonicalJson(normalizedNext)) {
      changes[field] = nextVal;
      changedFields.push(field);
    }
  }

  const isSubstantive = changedFields.some((field) => !NON_SUBSTANTIVE_FIELDS.has(field));

  // If a substantive change occurs, backend resets review_status to pilot_review_required automatically;
  // avoid sending a conflicting review_status value such as production_approved.
  if (isSubstantive && "review_status" in changes) {
    const rs = changes.review_status;
    if (rs !== "pilot_review_required" && rs !== "disabled") {
      delete changes.review_status;
    }
  }

  return {
    changes,
    changedFields,
    hasChanges: Object.keys(changes).length > 0,
    isSubstantive,
  };
}

export const worksheetWorkbenchApi = {
  listWorksheets(
    params: AdminWorksheetListQuery = {},
    options: { signal?: AbortSignal } = {},
  ): Promise<AdminWorksheetListResponse> {
    const query = buildQuery({
      q: params.q?.trim().slice(0, 100) || undefined,
      review_status: params.review_status?.trim() || undefined,
      category: params.category?.trim() || undefined,
      audience_class: params.audience_class?.trim() || undefined,
      enabled_for_user: params.enabled_for_user || undefined,
      limit: clampLimit(params.limit, 20),
      offset: clampOffset(params.offset),
    });
    return requestDomainJson<AdminWorksheetListResponse>(`/api/admin/worksheets${query}`, {
      signal: options.signal,
      fallbackMessage: "读取测评题库列表失败，请确认当前管理员权限。",
    });
  },

  async loadWorksheetKpiCounts(
    options: { signal?: AbortSignal } = {},
  ): Promise<WorksheetKpiCounts> {
    const [allRes, enabledRes, hiddenRes, pilotRes] = await Promise.all([
      this.listWorksheets({ limit: 1, offset: 0 }, options),
      this.listWorksheets({ enabled_for_user: "1", limit: 1, offset: 0 }, options),
      this.listWorksheets({ enabled_for_user: "0", limit: 1, offset: 0 }, options),
      this.listWorksheets({ review_status: "pilot_review_required", limit: 1, offset: 0 }, options),
    ]);
    return {
      total: Number(allRes.total_count ?? 0),
      enabled: Number(enabledRes.total_count ?? 0),
      hidden: Number(hiddenRes.total_count ?? 0),
      pilotReview: Number(pilotRes.total_count ?? 0),
    };
  },

  createWorksheet(input: AdminWorksheetDraftInput): Promise<AdminWorksheetRecord> {
    const payload = sanitizeWorksheetWritablePayload(input as Record<string, unknown>, {
      includeId: true,
    });
    payload.enabled_for_user = false;
    payload.review_status = "pilot_review_required";
    return requestDomainJson<AdminWorksheetRecord>("/api/admin/worksheets", {
      method: "POST",
      body: payload,
      fallbackMessage: "新建测评题库失败，请检查编码格式与必填项。",
    });
  },

  updateWorksheet(
    worksheetId: string,
    rawChanges: Record<string, unknown>,
    expectedUpdatedAt?: string | null,
  ): Promise<AdminWorksheetRecord> {
    const payload = sanitizeWorksheetWritablePayload(rawChanges, { includeId: false });
    if (payload.enabled_for_user === true) {
      delete payload.enabled_for_user;
    }
    if (expectedUpdatedAt && expectedUpdatedAt.trim()) {
      payload.expected_updated_at = expectedUpdatedAt.trim();
    }
    return requestDomainJson<AdminWorksheetRecord>(
      `/api/admin/worksheets/${encodeURIComponent(worksheetId)}`,
      {
        method: "PUT",
        body: payload,
        fallbackMessage: "保存测评题库配置失败，请检查权限或刷新后重试。",
      },
    );
  },

  disableWorksheet(
    worksheetId: string,
    expectedUpdatedAt?: string | null,
  ): Promise<AdminWorksheetRecord> {
    const body =
      expectedUpdatedAt && expectedUpdatedAt.trim()
        ? { expected_updated_at: expectedUpdatedAt.trim() }
        : {};
    return requestDomainJson<AdminWorksheetRecord>(
      `/api/admin/worksheets/${encodeURIComponent(worksheetId)}`,
      {
        method: "DELETE",
        body,
        fallbackMessage: "隐藏测评入口失败，请刷新核对当前状态后重试。",
      },
    );
  },

  async loadWorksheetGovernanceIndex(
    options: { signal?: AbortSignal } = {},
  ): Promise<WorksheetGovernanceIndex> {
    const byWorksheetId: Record<string, ContentGovernanceInventoryItemRecord> = {};
    let offset = 0;
    let total = 0;
    let truncated = false;

    for (let pageIndex = 0; pageIndex < INVENTORY_MAX_PAGES; pageIndex += 1) {
      const res = await contentReviewWorkbenchApi.listInventory(
        { content_type: "worksheet", limit: INVENTORY_PAGE_LIMIT, offset },
        { signal: options.signal },
      );
      const batch = Array.isArray(res.items) ? res.items : [];
      total = Number(res.total ?? batch.length);
      for (const item of batch) {
        byWorksheetId[item.item_id] = item;
      }
      offset += batch.length;
      if (offset >= total || batch.length === 0) break;
      if (pageIndex === INVENTORY_MAX_PAGES - 1 && offset < total) {
        truncated = true;
      }
    }

    return { byWorksheetId, total, truncated };
  },
};
