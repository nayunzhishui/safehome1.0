// Author: Antigravity | Date: 2026-12-14 | Tool created by Antigravity
import {
  contentReviewWorkbenchApi,
  type ContentGovernanceActiveDescriptor,
  type ContentGovernanceInventoryItemRecord,
  type ContentGovernanceVersionDetail,
  type ContentGovernanceVersionSummary,
} from "./contentReviewWorkbenchApi";

export type ScaleDraftStatus = "draft" | "pending_review" | "rejected" | "approved";

export interface ScaleGovernanceStatusRecord {
  inventory: ContentGovernanceInventoryItemRecord | null;
  activePublishedVersion: ContentGovernanceVersionSummary | null;
  latestDraftVersion: ContentGovernanceVersionSummary | null;
  latestVersion: ContentGovernanceVersionSummary | null;
  versionCount: number;
  differsFromDiskBaseline: boolean;
}

export interface ScaleGovernanceSnapshot {
  byScaleId: Record<string, ScaleGovernanceStatusRecord>;
  inventoryTotal: number;
  versionsTotal: number;
  missingSources: string[];
  truncated: boolean;
}

const DRAFT_OR_PENDING_STATUSES = new Set<string>([
  "draft",
  "pending_review",
  "rejected",
  "approved",
]);
const PAGE_LIMIT = 100;
const MAX_PAGES = 10;

async function fetchAllScaleInventory(
  signal?: AbortSignal,
): Promise<{
  items: ContentGovernanceInventoryItemRecord[];
  total: number;
  missingSources: string[];
  truncated: boolean;
}> {
  const collected: ContentGovernanceInventoryItemRecord[] = [];
  let offset = 0;
  let total = 0;
  let missingSources: string[] = [];
  let truncated = false;

  for (let pageIndex = 0; pageIndex < MAX_PAGES; pageIndex += 1) {
    const res = await contentReviewWorkbenchApi.listInventory(
      { content_type: "scale", limit: PAGE_LIMIT, offset },
      { signal },
    );
    const batch = Array.isArray(res.items) ? res.items : [];
    total = Number(res.total ?? batch.length);
    if (pageIndex === 0) {
      missingSources = Array.isArray(res.missing_sources) ? res.missing_sources : [];
    }
    collected.push(...batch);
    offset += batch.length;
    if (offset >= total || batch.length === 0) break;
    if (pageIndex === MAX_PAGES - 1 && offset < total) {
      truncated = true;
    }
  }

  return { items: collected, total, missingSources, truncated };
}

async function fetchAllScaleVersions(
  signal?: AbortSignal,
): Promise<{
  items: ContentGovernanceVersionSummary[];
  total: number;
  truncated: boolean;
}> {
  const collected: ContentGovernanceVersionSummary[] = [];
  let offset = 0;
  let total = 0;
  let truncated = false;

  for (let pageIndex = 0; pageIndex < MAX_PAGES; pageIndex += 1) {
    const res = await contentReviewWorkbenchApi.listVersions(
      { content_type: "scale", limit: PAGE_LIMIT, offset, summary: true },
      { signal },
    );
    const batch = Array.isArray(res.items) ? res.items : [];
    total = Number(res.total ?? batch.length);
    collected.push(...batch);
    offset += batch.length;
    if (offset >= total || batch.length === 0) break;
    if (pageIndex === MAX_PAGES - 1 && offset < total) {
      truncated = true;
    }
  }

  return { items: collected, total, truncated };
}

export const scaleWorkbenchApi = {
  async loadScaleGovernanceSnapshot(
    options: { signal?: AbortSignal } = {},
  ): Promise<ScaleGovernanceSnapshot> {
    // Propagate 401/403/500 directly instead of silently downgrading to "unregistered".
    const [inventoryRes, versionsRes] = await Promise.all([
      fetchAllScaleInventory(options.signal),
      fetchAllScaleVersions(options.signal),
    ]);

    const byScaleId: Record<string, ScaleGovernanceStatusRecord> = {};

    const ensureEntry = (scaleId: string): ScaleGovernanceStatusRecord => {
      if (!byScaleId[scaleId]) {
        byScaleId[scaleId] = {
          inventory: null,
          activePublishedVersion: null,
          latestDraftVersion: null,
          latestVersion: null,
          versionCount: 0,
          differsFromDiskBaseline: false,
        };
      }
      return byScaleId[scaleId];
    };

    for (const item of inventoryRes.items) {
      const entry = ensureEntry(item.item_id);
      entry.inventory = item;
      entry.differsFromDiskBaseline =
        typeof item.disk_hash === "string"
          ? item.disk_hash !== item.active_hash
          : item.disk_hash === null;
    }

    // Backend returns versions ordered by created_at DESC, id DESC.
    for (const version of versionsRes.items) {
      const entry = ensureEntry(version.item_id);
      entry.versionCount += 1;
      if (!entry.latestVersion) {
        entry.latestVersion = version;
      }
      if (!entry.activePublishedVersion && version.status === "published") {
        entry.activePublishedVersion = version;
      }
      if (!entry.latestDraftVersion && DRAFT_OR_PENDING_STATUSES.has(version.status)) {
        entry.latestDraftVersion = version;
      }
    }

    return {
      byScaleId,
      inventoryTotal: inventoryRes.total,
      versionsTotal: versionsRes.total,
      missingSources: inventoryRes.missingSources,
      truncated: inventoryRes.truncated || versionsRes.truncated,
    };
  },

  getScaleActiveDescriptor(
    scaleId: string,
    options: { signal?: AbortSignal } = {},
  ): Promise<ContentGovernanceActiveDescriptor> {
    return contentReviewWorkbenchApi.getActiveDescriptor("scale", scaleId, options);
  },

  getScaleVersionDetail(
    versionId: string,
    options: { signal?: AbortSignal } = {},
  ): Promise<ContentGovernanceVersionDetail> {
    return contentReviewWorkbenchApi.getVersion(versionId, options);
  },
};
