// Author: Antigravity | Date: 2026-12-14 | Tool created by Antigravity
// 个人能力与情境工具台云端状态同步层（读写 /api/perfectionism/state：workshop_mastery / if_then_anchors / weekly_plan_anchors.selectedCardIds）。
// 严格遵循 22 键保留与乐观锁 409 合并重试，向下兼容历史 weekly_plan_anchors.anchors，严防跨账号串写。
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  getAuthSessionRevision,
  getToken,
  getUser,
  subscribeAuthSession,
} from "../../services/authState";
import { DomainApiError } from "../../services/domains/httpClient";
import {
  getPerfectionismState,
  savePerfectionismState,
  type PerfectionismCloudState,
  type PerfectionismSnapshot,
} from "../../services/domains/parentCompanionApi";
import {
  mergeWorkshopMastery,
  nowIsoStamp,
  sanitizeCloudState,
  type CloudSyncStatus,
  type IfThenAnchorRecord,
  type WorkshopMasteryMap,
} from "../topic/perfectionismCloudSync";

export type AnchorReviewStatus = "" | "worked" | "adjusted" | "not_triggered";

export interface WorkbenchAnchorItem {
  id: string;
  trigger: string;
  action: string;
  plan_b: string;
  review_status: AnchorReviewStatus;
  cardId?: string;
  cadence?: string;
  source?: string;
  savedAt: string;
  fromLegacy?: boolean;
}

export interface UpsertAnchorInput {
  id?: string;
  trigger: string;
  action: string;
  plan_b?: string;
  cardId?: string;
  cadence?: string;
}

export interface CapabilityWorkbenchSyncResult {
  anchors: WorkbenchAnchorItem[];
  selectedCardIds: string[];
  workshopMastery: WorkshopMasteryMap;
  syncStatus: CloudSyncStatus;
  upsertAnchor: (input: UpsertAnchorInput) => { ok: boolean; message?: string };
  setAnchorReviewStatus: (id: string, status: AnchorReviewStatus) => void;
  removeAnchor: (id: string) => void;
  setSelectedCardIds: (cardIds: string[]) => void;
  toggleSelectedCard: (cardId: string) => boolean;
}

const CLOUD_META_KEY = "safehome:perfectionism:sync:";
const SYNC_BROADCAST_EVENT = "safehome:perfectionism-state-updated";
const MAX_ANCHORS = 30;
const VALID_REVIEW_STATUSES = new Set<string>(["", "worked", "adjusted", "not_triggered"]);

interface StoredCloudMeta {
  owner_user_id: string;
  version: number;
  dirty: boolean;
  state: PerfectionismCloudState | null;
}

function metaKey(userId: string): string {
  return `${CLOUD_META_KEY}${userId ? `user:${encodeURIComponent(userId)}` : "guest"}`;
}

function readStoredMeta(userId: string): StoredCloudMeta {
  const empty: StoredCloudMeta = { owner_user_id: userId, version: 0, dirty: false, state: null };
  if (typeof window === "undefined") return empty;
  try {
    const raw = window.localStorage.getItem(metaKey(userId));
    if (!raw) return empty;
    const parsed = JSON.parse(raw) as Partial<StoredCloudMeta>;
    if (parsed.owner_user_id !== userId) return empty;
    return {
      owner_user_id: userId,
      version: Math.max(0, Number(parsed.version) || 0),
      dirty: Boolean(parsed.dirty),
      state: parsed.state ? sanitizeCloudState(parsed.state) : null,
    };
  } catch {
    return empty;
  }
}

function writeStoredMeta(meta: StoredCloudMeta, broadcast = true): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(metaKey(meta.owner_user_id), JSON.stringify(meta));
    if (broadcast && typeof window.dispatchEvent === "function" && typeof CustomEvent === "function") {
      window.dispatchEvent(
        new CustomEvent(SYNC_BROADCAST_EVENT, { detail: { owner_user_id: meta.owner_user_id } }),
      );
    }
  } catch {
    // Storage quota failures do not block workbench actions.
  }
}

function isCurrentOwner(userId: string, revision: number): boolean {
  return getAuthSessionRevision() === revision && (getToken() ? getUser()?.id || "" : "") === userId;
}

function sanitizeCardIds(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== "string") continue;
    const clean = item.trim();
    if (!clean || clean.length > 120 || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
    if (out.length >= 3) break;
  }
  return out;
}

function extractSelectedCardIds(state: PerfectionismCloudState | null): string[] {
  const wpa = state?.weekly_plan_anchors;
  if (!wpa || typeof wpa !== "object" || Array.isArray(wpa)) return [];
  const obj = wpa as Record<string, unknown>;
  const raw = Array.isArray(obj.selectedCardIds)
    ? obj.selectedCardIds
    : Array.isArray(obj.selected_card_ids)
      ? obj.selected_card_ids
      : [];
  return sanitizeCardIds(raw);
}

function normalizeReviewStatus(raw: unknown): AnchorReviewStatus {
  const val = String(raw || "").trim();
  return VALID_REVIEW_STATUSES.has(val) ? (val as AnchorReviewStatus) : "";
}

function normalizeAnchorEntry(
  raw: unknown,
  fallbackId: string,
  fromLegacy = false,
): WorkbenchAnchorItem | null {
  if (!raw) return null;
  const obj: Record<string, unknown> | null =
    typeof raw === "string"
      ? { action: raw }
      : typeof raw === "object" && !Array.isArray(raw)
        ? (raw as Record<string, unknown>)
        : null;
  if (!obj) return null;
  const trigger = String(obj.trigger ?? obj.situation ?? "").trim().slice(0, 140);
  const action = String(obj.action ?? "").trim().slice(0, 160);
  if (!trigger && !action) return null;
  const planB = String(obj.plan_b ?? obj.planB ?? "").trim().slice(0, 140);
  const cardIdRaw = String(obj.cardId ?? obj.card_id ?? "").trim();
  const id = String(obj.id || fallbackId).trim().slice(0, 80) || fallbackId;
  const savedAt = String(obj.savedAt ?? obj.saved_at ?? obj.updatedAt ?? "").trim().slice(0, 40);
  return {
    id,
    trigger,
    action,
    plan_b: planB,
    review_status: normalizeReviewStatus(obj.review_status ?? obj.reviewStatus),
    ...(cardIdRaw ? { cardId: cardIdRaw } : {}),
    cadence: String(obj.cadence || "").trim().slice(0, 40) || undefined,
    source: String(obj.source || "").trim().slice(0, 40) || undefined,
    savedAt,
    fromLegacy,
  };
}

function anchorPairKey(item: { trigger: string; action: string }): string {
  return `${item.trigger.trim().toLowerCase()}|${item.action.trim().toLowerCase()}`;
}

function extractMergedAnchors(state: PerfectionismCloudState | null): WorkbenchAnchorItem[] {
  if (!state) return [];
  const cloudList = Array.isArray(state.if_then_anchors) ? state.if_then_anchors : [];
  const wpa = state.weekly_plan_anchors;
  const legacyList = Array.isArray(wpa)
    ? wpa
    : wpa && typeof wpa === "object" && Array.isArray((wpa as Record<string, unknown>).anchors)
      ? ((wpa as Record<string, unknown>).anchors as unknown[])
      : [];

  const byId = new Map<string, WorkbenchAnchorItem>();
  const byPair = new Map<string, WorkbenchAnchorItem>();
  const out: WorkbenchAnchorItem[] = [];

  const append = (item: WorkbenchAnchorItem | null) => {
    if (!item) return;
    const pk = anchorPairKey(item);
    const existing = byId.get(item.id) || byPair.get(pk);
    if (existing) {
      if (!existing.plan_b && item.plan_b) existing.plan_b = item.plan_b;
      if (!existing.review_status && item.review_status) existing.review_status = item.review_status;
      if (!existing.cardId && item.cardId) existing.cardId = item.cardId;
      if (!existing.savedAt && item.savedAt) existing.savedAt = item.savedAt;
      return;
    }
    const copy = { ...item };
    byId.set(copy.id, copy);
    byPair.set(pk, copy);
    out.push(copy);
  };

  cloudList.forEach((entry, idx) => append(normalizeAnchorEntry(entry, `anc-cloud-${idx}`, false)));
  legacyList.forEach((entry, idx) => append(normalizeAnchorEntry(entry, `anc-legacy-${idx}`, true)));
  return out.slice(0, MAX_ANCHORS);
}

function serializeIfThenAnchor(item: WorkbenchAnchorItem): IfThenAnchorRecord {
  const stamp = item.savedAt || nowIsoStamp();
  const rec: IfThenAnchorRecord = {
    id: item.id,
    trigger: item.trigger.trim().slice(0, 140),
    action: item.action.trim().slice(0, 160),
    plan_b: item.plan_b.trim().slice(0, 140),
    review_status: item.review_status,
    source: item.source || "web_workbench",
    savedAt: stamp,
    saved_at: stamp,
    updatedAt: nowIsoStamp(),
  };
  if (item.cardId) rec.cardId = item.cardId;
  if (item.cadence) rec.cadence = item.cadence;
  return rec;
}

function extractConflictSnapshot(error: unknown): PerfectionismSnapshot | null {
  if (!(error instanceof DomainApiError) || error.status !== 409) return null;
  const details = error.details as Partial<PerfectionismSnapshot> | undefined;
  if (details && details.state && typeof details.version === "number") {
    return { state: sanitizeCloudState(details.state), version: details.version };
  }
  return null;
}

function hasHighRiskSnapshot(snapshot: PerfectionismSnapshot | null | undefined): boolean {
  if (!snapshot) return false;
  if (snapshot.risk_level === "high") return true;
  if (typeof snapshot.safe_response === "string" && snapshot.safe_response.trim().length > 0) return true;
  if (snapshot.risk_assessment?.risk_level === "high" || snapshot.risk_assessment?.risk_tier === "high") {
    return true;
  }
  return snapshot.risk_assessment?.allow_recommended_training_cards === false;
}

export function useCapabilityWorkbenchSync(
  enabled: boolean,
  onHighRiskDetected?: (message: string) => void,
): CapabilityWorkbenchSyncResult {
  const revision = useSyncExternalStore(
    subscribeAuthSession,
    getAuthSessionRevision,
    getAuthSessionRevision,
  );
  const user = getUser();
  const userId = getToken() && user ? user.id : "";

  const [anchors, setAnchors] = useState<WorkbenchAnchorItem[]>(() =>
    extractMergedAnchors(readStoredMeta(userId).state),
  );
  const [selectedCardIds, setSelectedCardIdsState] = useState<string[]>(() =>
    extractSelectedCardIds(readStoredMeta(userId).state),
  );
  const [workshopMastery, setWorkshopMastery] = useState<WorkshopMasteryMap>(() =>
    mergeWorkshopMastery(readStoredMeta(userId).state?.workshop_mastery, null),
  );
  const [syncStatus, setSyncStatus] = useState<CloudSyncStatus>(userId ? "synced" : "guest");

  const baseStateRef = useRef<PerfectionismCloudState | null>(readStoredMeta(userId).state);
  const versionRef = useRef<number>(readStoredMeta(userId).version);
  const fetchedKeyRef = useRef<string>("");
  const commitQueueRef = useRef<Promise<void>>(Promise.resolve());
  const onHighRiskRef = useRef(onHighRiskDetected);
  onHighRiskRef.current = onHighRiskDetected;

  const anchorsRef = useRef(anchors);
  anchorsRef.current = anchors;
  const cardsRef = useRef(selectedCardIds);
  cardsRef.current = selectedCardIds;

  const hydrateFromCloud = useCallback((state: PerfectionismCloudState | null) => {
    const clean = sanitizeCloudState(state);
    baseStateRef.current = clean;
    const mergedAnchors = extractMergedAnchors(clean);
    const cardIds = extractSelectedCardIds(clean);
    const mastery = mergeWorkshopMastery(clean.workshop_mastery, null);
    anchorsRef.current = mergedAnchors;
    cardsRef.current = cardIds;
    setAnchors(mergedAnchors);
    setSelectedCardIdsState(cardIds);
    setWorkshopMastery(mastery);
  }, []);

  // Reset on account switch or logout
  useEffect(() => {
    const meta = readStoredMeta(userId);
    versionRef.current = meta.version;
    hydrateFromCloud(meta.state);
    if (!userId) {
      fetchedKeyRef.current = "";
      setSyncStatus("guest");
    }
  }, [userId, revision, hydrateFromCloud]);

  // Fetch cloud perfectionism state on demand
  useEffect(() => {
    if (!enabled || !userId) return;
    const key = `${userId}:${revision}`;
    if (fetchedKeyRef.current === key) return;

    let active = true;
    const isActive = () => active && isCurrentOwner(userId, revision);
    const unsub = subscribeAuthSession(() => {
      active = false;
    });

    setSyncStatus("loading");
    getPerfectionismState()
      .then((remote) => {
        if (!isActive()) return;
        fetchedKeyRef.current = key;
        versionRef.current = remote.version;
        const clean = sanitizeCloudState(remote.state);
        writeStoredMeta(
          { owner_user_id: userId, version: remote.version, dirty: false, state: clean },
          false,
        );
        hydrateFromCloud(clean);
        setSyncStatus("synced");
      })
      .catch(() => {
        if (!isActive()) return;
        setSyncStatus("offline");
      });

    return () => {
      active = false;
      unsub();
    };
  }, [enabled, userId, revision, hydrateFromCloud]);

  // Serialized optimistic-concurrency patch writer (preserves all 22 keys)
  const enqueueCloudPatch = useCallback(
    (patcher: (base: PerfectionismCloudState) => PerfectionismCloudState) => {
      const latestMeta = readStoredMeta(userId);
      const localBase = sanitizeCloudState(latestMeta.state || baseStateRef.current);
      const nextLocal = sanitizeCloudState(patcher(localBase));
      baseStateRef.current = nextLocal;
      writeStoredMeta({
        owner_user_id: userId,
        version: versionRef.current,
        dirty: true,
        state: nextLocal,
      });

      if (!userId) return;

      const capturedUserId = userId;
      const capturedRevision = revision;

      commitQueueRef.current = commitQueueRef.current
        .catch(() => {})
        .then(async () => {
          if (!isCurrentOwner(capturedUserId, capturedRevision)) return;
          setSyncStatus("saving");
          let workingBase = baseStateRef.current || sanitizeCloudState(null);
          let workingVersion = versionRef.current;

          for (let attempt = 0; attempt < 3; attempt += 1) {
            if (!isCurrentOwner(capturedUserId, capturedRevision)) return;
            const candidate = sanitizeCloudState(patcher(workingBase));
            try {
              const saved = await savePerfectionismState(candidate, workingVersion);
              if (!isCurrentOwner(capturedUserId, capturedRevision)) return;
              versionRef.current = saved.version;
              const cleanSaved = sanitizeCloudState(saved.state);
              writeStoredMeta(
                { owner_user_id: capturedUserId, version: saved.version, dirty: false, state: cleanSaved },
                false,
              );
              hydrateFromCloud(cleanSaved);
              setSyncStatus("synced");
              if (hasHighRiskSnapshot(saved)) {
                onHighRiskRef.current?.(
                  saved.safe_response ||
                    saved.risk_assessment?.safe_response ||
                    "记录中出现了需要优先照顾安全的内容，请先联系身边可信赖的人或官方求助热线。",
                );
              }
              return;
            } catch (error) {
              const conflict = extractConflictSnapshot(error);
              if (conflict) {
                workingBase = conflict.state;
                workingVersion = conflict.version;
                continue;
              }
              if (error instanceof DomainApiError && error.status === 409) {
                const remote = await getPerfectionismState().catch(() => null);
                if (remote && isCurrentOwner(capturedUserId, capturedRevision)) {
                  workingBase = sanitizeCloudState(remote.state);
                  workingVersion = remote.version;
                  continue;
                }
              }
              if (isCurrentOwner(capturedUserId, capturedRevision)) {
                setSyncStatus("offline");
              }
              return;
            }
          }
          if (isCurrentOwner(capturedUserId, capturedRevision)) {
            setSyncStatus("offline");
          }
        });
    },
    [userId, revision, hydrateFromCloud],
  );

  const upsertAnchor = useCallback(
    (input: UpsertAnchorInput): { ok: boolean; message?: string } => {
      const trigger = String(input.trigger || "").trim().slice(0, 140);
      const action = String(input.action || "").trim().slice(0, 160);
      const planB = String(input.plan_b || "").trim().slice(0, 140);
      if (!trigger || !action) {
        return { ok: false, message: "请先填好「触发情境」和「打算怎么稳住」。" };
      }

      const editingId = String(input.id || "").trim();
      const current = anchorsRef.current;
      const existing = editingId ? current.find((a) => a.id === editingId) : undefined;
      if (!existing && current.length >= MAX_ANCHORS) {
        return { ok: false, message: `最多保留 ${MAX_ANCHORS} 条情境锚点，可先移出不再需要的一条。` };
      }

      const nextItem: WorkbenchAnchorItem = {
        id: existing ? existing.id : `anc-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
        trigger,
        action,
        plan_b: planB,
        review_status: existing ? existing.review_status : "",
        ...(input.cardId ? { cardId: input.cardId.trim() } : existing?.cardId ? { cardId: existing.cardId } : {}),
        cadence: input.cadence || existing?.cadence,
        source: existing?.source || "web_workbench",
        savedAt: existing?.savedAt || nowIsoStamp(),
        fromLegacy: false,
      };

      const nextList = [
        nextItem,
        ...current.filter(
          (item) =>
            item.id !== nextItem.id &&
            !(item.trigger.trim() === nextItem.trigger && item.action.trim() === nextItem.action),
        ),
      ].slice(0, MAX_ANCHORS);

      anchorsRef.current = nextList;
      setAnchors(nextList);

      enqueueCloudPatch((base) => {
        const merged = extractMergedAnchors(base);
        const updated = [
          nextItem,
          ...merged.filter(
            (item) =>
              item.id !== nextItem.id &&
              !(item.trigger.trim() === nextItem.trigger && item.action.trim() === nextItem.action),
          ),
        ].slice(0, MAX_ANCHORS);
        return {
          ...base,
          if_then_anchors: updated.map(serializeIfThenAnchor),
        };
      });

      return { ok: true, message: existing ? "已更新这条情境锚点并自动同步。" : "已记下这条情境锚点并自动同步。" };
    },
    [enqueueCloudPatch],
  );

  const setAnchorReviewStatus = useCallback(
    (id: string, status: AnchorReviewStatus) => {
      const targetId = String(id || "").trim();
      if (!targetId) return;
      const nextList = anchorsRef.current.map((item) => {
        if (item.id !== targetId) return item;
        const toggled: AnchorReviewStatus = item.review_status === status ? "" : status;
        return { ...item, review_status: toggled };
      });
      anchorsRef.current = nextList;
      setAnchors(nextList);

      enqueueCloudPatch((base) => {
        const merged = extractMergedAnchors(base).map((item) => {
          if (item.id !== targetId) return item;
          const toggled: AnchorReviewStatus = item.review_status === status ? "" : status;
          return { ...item, review_status: toggled };
        });
        return {
          ...base,
          if_then_anchors: merged.map(serializeIfThenAnchor),
        };
      });
    },
    [enqueueCloudPatch],
  );

  const removeAnchor = useCallback(
    (id: string) => {
      const targetId = String(id || "").trim();
      if (!targetId) return;
      const removedItem = anchorsRef.current.find((a) => a.id === targetId);
      const removedPair = removedItem ? anchorPairKey(removedItem) : "";
      const nextList = anchorsRef.current.filter((item) => item.id !== targetId);
      anchorsRef.current = nextList;
      setAnchors(nextList);

      enqueueCloudPatch((base) => {
        const merged = extractMergedAnchors(base).filter(
          (item) => item.id !== targetId && (!removedPair || anchorPairKey(item) !== removedPair),
        );
        const wpa = base.weekly_plan_anchors;
        let nextWpa = wpa;
        if (wpa && typeof wpa === "object" && !Array.isArray(wpa)) {
          const obj = wpa as Record<string, unknown>;
          const legacyArr = Array.isArray(obj.anchors) ? obj.anchors : [];
          if (legacyArr.length > 0) {
            const filteredLegacy = legacyArr.filter((entry, idx) => {
              const norm = normalizeAnchorEntry(entry, `anc-legacy-${idx}`, true);
              if (!norm) return false;
              return norm.id !== targetId && (!removedPair || anchorPairKey(norm) !== removedPair);
            });
            nextWpa = { ...obj, anchors: filteredLegacy };
          }
        }
        return {
          ...base,
          if_then_anchors: merged.map(serializeIfThenAnchor),
          ...(nextWpa !== undefined ? { weekly_plan_anchors: nextWpa } : {}),
        };
      });
    },
    [enqueueCloudPatch],
  );

  const setSelectedCardIds = useCallback(
    (cardIds: string[]) => {
      const clean = sanitizeCardIds(cardIds);
      cardsRef.current = clean;
      setSelectedCardIdsState(clean);

      enqueueCloudPatch((base) => {
        const prevWpa =
          base.weekly_plan_anchors &&
          typeof base.weekly_plan_anchors === "object" &&
          !Array.isArray(base.weekly_plan_anchors)
            ? (base.weekly_plan_anchors as Record<string, unknown>)
            : {};
        return {
          ...base,
          weekly_plan_anchors: {
            ...prevWpa,
            selectedCardIds: clean,
            updatedAt: nowIsoStamp(),
          },
        };
      });
    },
    [enqueueCloudPatch],
  );

  const toggleSelectedCard = useCallback(
    (cardId: string): boolean => {
      const cleanId = String(cardId || "").trim();
      if (!cleanId) return false;
      const current = cardsRef.current;
      if (current.includes(cleanId)) {
        setSelectedCardIds(current.filter((id) => id !== cleanId));
        return false;
      }
      if (current.length >= 3) return false;
      setSelectedCardIds([...current, cleanId]);
      return true;
    },
    [setSelectedCardIds],
  );

  return {
    anchors,
    selectedCardIds,
    workshopMastery,
    syncStatus,
    upsertAnchor,
    setAnchorReviewStatus,
    removeAnchor,
    setSelectedCardIds,
    toggleSelectedCard,
  };
}
