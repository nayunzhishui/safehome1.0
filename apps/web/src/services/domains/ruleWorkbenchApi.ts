// Author: Antigravity | Date: 2026-12-14 | Tool created by Antigravity
import type { ContentReplayCase, ContentReplayResult } from "../../../../../shared/types/api";
import {
  contentReviewWorkbenchApi,
  type ContentGovernanceInventoryItemRecord,
  type ContentGovernanceVersionSummary,
} from "./contentReviewWorkbenchApi";
import { DomainApiError } from "./httpClient";

export const RULE_CONTENT_TYPES = [
  "feedback_rule",
  "student_profile_rule",
  "assessment_training_rule",
  "diary_training_rule",
] as const;

export type RuleContentType = (typeof RULE_CONTENT_TYPES)[number];

export const RULE_CONTENT_TYPE_LABELS: Record<RuleContentType, string> = {
  feedback_rule: "反馈规则",
  student_profile_rule: "画像规则",
  assessment_training_rule: "测评推荐规则",
  diary_training_rule: "记录推荐规则",
};

export interface RuleGovernanceStatusRecord {
  inventory: ContentGovernanceInventoryItemRecord | null;
  activePublishedVersion: ContentGovernanceVersionSummary | null;
  latestDraftVersion: ContentGovernanceVersionSummary | null;
  latestVersion: ContentGovernanceVersionSummary | null;
  versionCount: number;
  differsFromDiskBaseline: boolean;
}

export interface RuleTypeSyncOutcome {
  contentType: RuleContentType;
  label: string;
  ok: boolean;
  inventoryOk: boolean;
  versionsOk: boolean;
  errorStatus: number;
  errorCode: string;
  errorMessage: string;
}

export interface RuleGovernanceErrorInfo {
  status: number;
  code: string;
  message: string;
}

export interface RuleGovernanceSnapshot {
  byKey: Record<string, RuleGovernanceStatusRecord>;
  outcomes: Record<RuleContentType, RuleTypeSyncOutcome>;
  overallStatus: "ready" | "partial" | "error";
  primaryError: RuleGovernanceErrorInfo | null;
  failedTypes: RuleContentType[];
  succeededTypes: RuleContentType[];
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

function extractErrorInfo(error: unknown, fallback: string): RuleGovernanceErrorInfo {
  if (error instanceof DomainApiError) {
    return {
      status: error.status,
      code: error.code,
      message: error.message || fallback,
    };
  }
  return {
    status: 0,
    code: "unknown_error",
    message: error instanceof Error && error.message ? error.message : fallback,
  };
}

async function fetchInventoryForRuleType(
  contentType: RuleContentType,
  signal?: AbortSignal,
): Promise<{ items: ContentGovernanceInventoryItemRecord[]; truncated: boolean }> {
  const collected: ContentGovernanceInventoryItemRecord[] = [];
  let offset = 0;
  let total = 0;
  let truncated = false;

  for (let pageIndex = 0; pageIndex < MAX_PAGES; pageIndex += 1) {
    const res = await contentReviewWorkbenchApi.listInventory(
      { content_type: contentType, limit: PAGE_LIMIT, offset },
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

  return { items: collected, truncated };
}

async function fetchVersionsForRuleType(
  contentType: RuleContentType,
  signal?: AbortSignal,
): Promise<{ items: ContentGovernanceVersionSummary[]; truncated: boolean }> {
  const collected: ContentGovernanceVersionSummary[] = [];
  let offset = 0;
  let total = 0;
  let truncated = false;

  for (let pageIndex = 0; pageIndex < MAX_PAGES; pageIndex += 1) {
    const res = await contentReviewWorkbenchApi.listVersions(
      { content_type: contentType, limit: PAGE_LIMIT, offset, summary: true },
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

  return { items: collected, truncated };
}

export const ruleWorkbenchApi = {
  async loadRuleGovernanceSnapshot(
    options: { signal?: AbortSignal } = {},
  ): Promise<RuleGovernanceSnapshot> {
    const byKey: Record<string, RuleGovernanceStatusRecord> = {};
    const outcomes = {} as Record<RuleContentType, RuleTypeSyncOutcome>;
    const failedTypes: RuleContentType[] = [];
    const succeededTypes: RuleContentType[] = [];
    let truncated = false;
    let primaryError: RuleGovernanceErrorInfo | null = null;

    const ensureEntry = (contentType: RuleContentType, itemId: string): RuleGovernanceStatusRecord => {
      const key = `${contentType}:${itemId}`;
      if (!byKey[key]) {
        byKey[key] = {
          inventory: null,
          activePublishedVersion: null,
          latestDraftVersion: null,
          latestVersion: null,
          versionCount: 0,
          differsFromDiskBaseline: false,
        };
      }
      return byKey[key];
    };

    const perTypeResults = await Promise.all(
      RULE_CONTENT_TYPES.map(async (contentType) => {
        const [invResult, verResult] = await Promise.allSettled([
          fetchInventoryForRuleType(contentType, options.signal),
          fetchVersionsForRuleType(contentType, options.signal),
        ]);
        return { contentType, invResult, verResult };
      }),
    );

    // If the caller aborted the request, propagate abort so stale responses never commit.
    for (const entry of perTypeResults) {
      if (
        (entry.invResult.status === "rejected" &&
          entry.invResult.reason instanceof DomainApiError &&
          entry.invResult.reason.code === "aborted") ||
        (entry.verResult.status === "rejected" &&
          entry.verResult.reason instanceof DomainApiError &&
          entry.verResult.reason.code === "aborted")
      ) {
        throw new DomainApiError("请求已取消。", "aborted", 0);
      }
    }

    for (const { contentType, invResult, verResult } of perTypeResults) {
      const label = RULE_CONTENT_TYPE_LABELS[contentType];
      const inventoryOk = invResult.status === "fulfilled";
      const versionsOk = verResult.status === "fulfilled";

      if (inventoryOk) {
        if (invResult.value.truncated) truncated = true;
        for (const item of invResult.value.items) {
          const rec = ensureEntry(contentType, item.item_id);
          rec.inventory = item;
          rec.differsFromDiskBaseline =
            typeof item.disk_hash === "string"
              ? item.disk_hash !== item.active_hash
              : item.disk_hash === null;
        }
      }

      if (versionsOk) {
        if (verResult.value.truncated) truncated = true;
        for (const version of verResult.value.items) {
          const rec = ensureEntry(contentType, version.item_id);
          rec.versionCount += 1;
          if (!rec.latestVersion) {
            rec.latestVersion = version;
          }
          if (!rec.activePublishedVersion && version.status === "published") {
            rec.activePublishedVersion = version;
          }
          if (!rec.latestDraftVersion && DRAFT_OR_PENDING_STATUSES.has(version.status)) {
            rec.latestDraftVersion = version;
          }
        }
      }

      const ok = inventoryOk && versionsOk;
      let errInfo: RuleGovernanceErrorInfo | null = null;
      if (!inventoryOk) {
        errInfo = extractErrorInfo(invResult.reason, `${label}运行清单读取失败。`);
      } else if (!versionsOk) {
        errInfo = extractErrorInfo(verResult.reason, `${label}受控版本读取失败。`);
      }

      outcomes[contentType] = {
        contentType,
        label,
        ok,
        inventoryOk,
        versionsOk,
        errorStatus: errInfo?.status ?? 0,
        errorCode: errInfo?.code ?? "",
        errorMessage: errInfo?.message ?? "",
      };

      if (ok) {
        succeededTypes.push(contentType);
      } else {
        failedTypes.push(contentType);
        if (
          errInfo &&
          (!primaryError ||
            ((errInfo.status === 401 || errInfo.status === 403) &&
              primaryError.status !== 401 &&
              primaryError.status !== 403))
        ) {
          primaryError = errInfo;
        }
      }
    }

    const overallStatus: RuleGovernanceSnapshot["overallStatus"] =
      failedTypes.length === 0
        ? "ready"
        : succeededTypes.length === 0 || primaryError?.status === 401 || primaryError?.status === 403
          ? "error"
          : "partial";

    return {
      byKey,
      outcomes,
      overallStatus,
      primaryError,
      failedTypes,
      succeededTypes,
      truncated,
    };
  },

  runSyntheticReplay(cases: ContentReplayCase[]): Promise<ContentReplayResult> {
    return contentReviewWorkbenchApi.runSyntheticReplay(cases);
  },
};
