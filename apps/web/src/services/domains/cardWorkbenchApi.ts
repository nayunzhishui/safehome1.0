// Author: Antigravity | Date: 2026-12-14 | Tool created by Antigravity
import {
  contentReviewWorkbenchApi,
  type ContentGovernanceActiveDescriptor,
  type ContentGovernanceInventoryItemRecord,
  type ContentGovernanceVersionDetail,
  type ContentGovernanceVersionSummary,
} from "./contentReviewWorkbenchApi";

export interface CardGovernanceStatusRecord {
  inventory: ContentGovernanceInventoryItemRecord | null;
  activePublishedVersion: ContentGovernanceVersionSummary | null;
  latestDraftVersion: ContentGovernanceVersionSummary | null;
  latestVersion: ContentGovernanceVersionSummary | null;
  versionCount: number;
  differsFromDiskBaseline: boolean;
}

export interface CardGovernanceSnapshot {
  byCardId: Record<string, CardGovernanceStatusRecord>;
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

async function fetchAllCardInventory(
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
      { content_type: "training_card", limit: PAGE_LIMIT, offset },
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

async function fetchAllCardVersions(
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
      { content_type: "training_card", limit: PAGE_LIMIT, offset, summary: true },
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

export const cardWorkbenchApi = {
  async loadCardGovernanceSnapshot(
    options: { signal?: AbortSignal } = {},
  ): Promise<CardGovernanceSnapshot> {
    // Propagate 401/403/500 directly instead of silently downgrading to "unregistered".
    const [inventoryRes, versionsRes] = await Promise.all([
      fetchAllCardInventory(options.signal),
      fetchAllCardVersions(options.signal),
    ]);

    const byCardId: Record<string, CardGovernanceStatusRecord> = {};

    const ensureEntry = (cardId: string): CardGovernanceStatusRecord => {
      if (!byCardId[cardId]) {
        byCardId[cardId] = {
          inventory: null,
          activePublishedVersion: null,
          latestDraftVersion: null,
          latestVersion: null,
          versionCount: 0,
          differsFromDiskBaseline: false,
        };
      }
      return byCardId[cardId];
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
      byCardId,
      inventoryTotal: inventoryRes.total,
      versionsTotal: versionsRes.total,
      missingSources: inventoryRes.missingSources,
      truncated: inventoryRes.truncated || versionsRes.truncated,
    };
  },

  getCardActiveDescriptor(
    cardId: string,
    options: { signal?: AbortSignal } = {},
  ): Promise<ContentGovernanceActiveDescriptor> {
    return contentReviewWorkbenchApi.getActiveDescriptor("training_card", cardId, options);
  },

  getCardVersionDetail(
    versionId: string,
    options: { signal?: AbortSignal } = {},
  ): Promise<ContentGovernanceVersionDetail> {
    return contentReviewWorkbenchApi.getVersion(versionId, options);
  },
};
