// Author: Antigravity | Date: 2026-12-01 | Tool created by Antigravity
// 松动完美工坊 Web ↔ 小程序云同步（BE-16 · W5-01）。与小程序 utils/perfectionismFlow.js 同一五键契约：
// value_weights / judge_scales / imperfection_list / repair_records / self_check_grid。
// 已登录：进页拉云端并与本机合并；之后编辑停稳 1.5 秒写回，带 expected_version 乐观锁，遇 409 取最新快照合并后重试一次。
// 未登录：只用本机记录，页面如实提示“登录后可与小程序同步本工坊记录”。
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { getAuthSessionRevision, getToken, getUser, subscribeAuthSession } from "../../services/authState";
import { DomainApiError } from "../../services/domains/httpClient";
import {
  getPerfectionismState,
  savePerfectionismState,
  type PerfectionismCloudState,
  type PerfectionismSnapshot,
} from "../../services/domains/parentCompanionApi";
import { INITIAL_NOW_SLICES, PIE_SLICE_PALETTE, rebalanceSlices, type PieSlice } from "./ValuePieWorkshop";
import { SAFE_EXPERIMENTS } from "./MicroExperimentWorkshop";

const CLOUD_META_KEY = "safehome:perfectionism:sync:";
const SYNC_DEBOUNCE_MS = 1500;
const LIST_LIMIT = 20;

export type CloudSyncStatus = "guest" | "loading" | "synced" | "saving" | "offline";

export interface WorkshopLocalState {
  nowSlices: PieSlice[];
  refereeVolume: number;
  worryScale: number;
  actualScale: number | null;
  expId: string;
  worryText: string;
  actualText: string;
  tonightPhrases: string[];
}

export type WorkshopCloudPatch = Partial<WorkshopLocalState>;

interface CloudMeta {
  owner_user_id: string;
  version: number;
  dirty: boolean;
  state: PerfectionismCloudState | null;
}

function emptyState(): PerfectionismCloudState {
  return { value_weights: {}, judge_scales: {}, imperfection_list: [], repair_records: [], self_check_grid: {} };
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, Math.round(Number(value) || 0)));
}

function metaKey(ownerUserId: string): string {
  return CLOUD_META_KEY + (ownerUserId ? "user:" + encodeURIComponent(ownerUserId) : "guest");
}

function isCurrentOwner(ownerUserId: string, revision: number): boolean {
  return getAuthSessionRevision() === revision && (getToken() ? getUser()?.id || "" : "") === ownerUserId;
}

function readMeta(ownerUserId: string): CloudMeta {
  const empty: CloudMeta = { owner_user_id: ownerUserId, version: 0, dirty: false, state: null };
  try {
    const raw = window.localStorage.getItem(metaKey(ownerUserId));
    const parsed = raw ? (JSON.parse(raw) as Partial<CloudMeta>) : {};
    if (parsed.owner_user_id !== ownerUserId) return empty;
    return { owner_user_id: ownerUserId, version: Math.max(0, Number(parsed.version) || 0), dirty: Boolean(parsed.dirty), state: parsed.state || null };
  } catch {
    return empty;
  }
}

function writeMeta(meta: CloudMeta): void {
  try {
    window.localStorage.setItem(metaKey(meta.owner_user_id), JSON.stringify(meta));
  } catch {
    // 本机存储失败不影响工坊使用。
  }
}

function itemKey(item: unknown): string {
  return typeof item === "string" ? item : JSON.stringify(item);
}

function mergeList<T>(primary: T[] = [], secondary: T[] = []): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  [...primary, ...secondary].forEach((item) => {
    const key = itemKey(item);
    if (!seen.has(key)) {
      seen.add(key);
      out.push(item);
    }
  });
  return out.slice(0, LIST_LIMIT);
}

/** 与小程序 mergeCloudAndLocalState 同口径：本机有饼图权重则以本机为准，量尺与勾选按键合并，列表去重合并。 */
export function mergeCloudAndLocal(cloud: PerfectionismCloudState, local: PerfectionismCloudState): PerfectionismCloudState {
  const hasLocalWeights = Object.keys(local.value_weights || {}).length > 0;
  return {
    value_weights: hasLocalWeights ? local.value_weights : cloud.value_weights || {},
    judge_scales: { ...(cloud.judge_scales || {}), ...(local.judge_scales || {}) },
    imperfection_list: mergeList(local.imperfection_list, cloud.imperfection_list),
    repair_records: mergeList(local.repair_records, cloud.repair_records),
    self_check_grid: { ...(cloud.self_check_grid || {}), ...(local.self_check_grid || {}) },
  };
}

export function buildCloudState(local: WorkshopLocalState, base: PerfectionismCloudState | null): PerfectionismCloudState {
  const prev = base || emptyState();
  const valueWeights: Record<string, number> = {};
  local.nowSlices.forEach((slice) => {
    const key = slice.label.trim();
    if (key) valueWeights[key] = clamp(slice.pct, 0, 100);
  });
  const judgeScales: Record<string, number> = { ...prev.judge_scales, volume: clamp(local.refereeVolume, 0, 10), worry_before: clamp(local.worryScale, 0, 10) };
  if (local.actualScale !== null) judgeScales.worry_after = clamp(local.actualScale, 0, 10);
  const experiment =
    local.actualText.trim() ? [{ source: "web", exp_id: local.expId, worry: local.worryText.trim().slice(0, 80), actual: local.actualText.trim().slice(0, 80) }] : [];
  const keptRecords = (prev.repair_records || []).filter((item) => typeof item !== "string");
  return {
    value_weights: valueWeights,
    judge_scales: judgeScales,
    imperfection_list: mergeList<Record<string, unknown> | string>(experiment, prev.imperfection_list),
    repair_records: mergeList<Record<string, unknown> | string>(local.tonightPhrases, keptRecords),
    self_check_grid: { ...(prev.self_check_grid || {}) },
  };
}

export function patchFromCloud(state: PerfectionismCloudState, currentSlices: PieSlice[], localPhrases: string[]): WorkshopCloudPatch {
  const patch: WorkshopCloudPatch = {};
  const weights = Object.entries(state.value_weights || {}).filter(([label, pct]) => label.trim() && Number(pct) > 0);
  if (weights.length) {
    const slices = weights.map(([label, pct], index) => {
      const existing = currentSlices.find((slice) => slice.label === label);
      return {
        id: existing ? existing.id : `cloud-${index}-${label}`,
        label,
        pct: Number(pct),
        color: existing ? existing.color : PIE_SLICE_PALETTE[index % PIE_SLICE_PALETTE.length],
      };
    });
    patch.nowSlices = rebalanceSlices(slices);
  }
  const scales = state.judge_scales || {};
  if (typeof scales.volume === "number") patch.refereeVolume = clamp(scales.volume, 0, 10);
  if (typeof scales.worry_before === "number") patch.worryScale = clamp(scales.worry_before, 0, 10);
  if (typeof scales.worry_after === "number") patch.actualScale = clamp(scales.worry_after, 0, 10);
  const cloudPhrases = (state.repair_records || []).filter((item): item is string => typeof item === "string");
  if (cloudPhrases.length) patch.tonightPhrases = mergeList(localPhrases, cloudPhrases).slice(0, 8);
  return patch;
}

async function pushWithRetry(state: PerfectionismCloudState, version: number, ownerUserId: string, revision: number): Promise<PerfectionismSnapshot> {
  if (!ownerUserId || !isCurrentOwner(ownerUserId, revision)) throw new Error("Workshop account changed");
  try {
    return await savePerfectionismState(state, version);
  } catch (error) {
    if (!(error instanceof DomainApiError) || error.status !== 409) throw error;
    if (!isCurrentOwner(ownerUserId, revision)) throw new Error("Workshop account changed");
    const details = error.details as PerfectionismSnapshot | undefined;
    const latest = details && details.state ? details : await getPerfectionismState();
    if (!isCurrentOwner(ownerUserId, revision)) throw new Error("Workshop account changed");
    const merged = mergeCloudAndLocal(latest.state, state);
    return savePerfectionismState(merged, latest.version);
  }
}

/**
 * 工坊云同步 hook。local 为当前工坊状态；applyPatch 用于把云端/合并结果写回页面状态。
 */
export function usePerfectionismCloudSync(local: WorkshopLocalState, applyPatch: (patch: WorkshopCloudPatch) => void): CloudSyncStatus {
  const revision = useSyncExternalStore(subscribeAuthSession, getAuthSessionRevision, getAuthSessionRevision);
  const user = getUser();
  const userId = getToken() && user ? user.id : "";
  const [status, setStatus] = useState<CloudSyncStatus>(userId ? "loading" : "guest");
  const hydratedRef = useRef(false);
  const skipNextPushRef = useRef(false);
  const baseRef = useRef<PerfectionismCloudState | null>(null);
  const versionRef = useRef(0);
  const timerRef = useRef<number | null>(null);
  const localRef = useRef(local);
  localRef.current = local;

  useEffect(() => {
    hydratedRef.current = false;
    skipNextPushRef.current = true;
    const meta = readMeta(userId);
    versionRef.current = meta.version;
    baseRef.current = meta.state;
    const reset: WorkshopLocalState = {
      nowSlices: INITIAL_NOW_SLICES.map((slice) => ({ ...slice })),
      refereeVolume: 4, worryScale: 7, actualScale: null,
      expId: SAFE_EXPERIMENTS[0].id, worryText: SAFE_EXPERIMENTS[0].defaultWorry,
      actualText: "", tonightPhrases: [],
    };
    applyPatch({ ...reset, ...patchFromCloud(meta.state || emptyState(), reset.nowSlices, []) });
    let active = true;
    const isActive = () => active && isCurrentOwner(userId, revision);
    const cancel = () => {
      active = false;
      hydratedRef.current = false;
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
      timerRef.current = null;
    };
    const unsubscribe = subscribeAuthSession(cancel);
    if (!userId) {
      hydratedRef.current = true;
      setStatus("guest");
      return () => { cancel(); unsubscribe(); };
    }
    setStatus("loading");
    getPerfectionismState()
      .then(async (remote) => {
        if (!isActive()) return;
        versionRef.current = remote.version;
        baseRef.current = remote.state;
        if (meta.dirty && meta.state) {
          const merged = mergeCloudAndLocal(remote.state, meta.state);
          const saved = await pushWithRetry(merged, remote.version, meta.owner_user_id, revision);
          if (!isActive()) return;
          versionRef.current = saved.version;
          baseRef.current = saved.state;
          writeMeta({ owner_user_id: userId, version: saved.version, dirty: false, state: saved.state });
        } else {
          writeMeta({ owner_user_id: userId, version: remote.version, dirty: false, state: remote.state });
        }
        skipNextPushRef.current = true;
        applyPatch({ ...reset, ...patchFromCloud(baseRef.current || emptyState(), reset.nowSlices, []) });
        hydratedRef.current = true;
        setStatus("synced");
      })
      .catch(() => {
        if (!isActive()) return;
        versionRef.current = meta.version;
        baseRef.current = meta.state;
        hydratedRef.current = true;
        setStatus("offline");
      });
    return () => {
      cancel();
      unsubscribe();
    };
    // applyPatch 由页面稳定提供；只在账号变化时重新拉取。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId, revision]);

  const fingerprint = JSON.stringify([
    local.nowSlices.map((s) => [s.label, s.pct]),
    local.refereeVolume,
    local.worryScale,
    local.actualScale,
    local.expId,
    local.actualText,
    local.tonightPhrases,
  ]);

  useEffect(() => {
    if (!hydratedRef.current || !isCurrentOwner(userId, revision)) return;
    if (skipNextPushRef.current) {
      skipNextPushRef.current = false;
      return;
    }
    const next = buildCloudState(localRef.current, baseRef.current);
    writeMeta({ owner_user_id: userId, version: versionRef.current, dirty: true, state: next });
    if (!userId) return;
    const timer = window.setTimeout(() => {
      timerRef.current = null;
      if (!isCurrentOwner(userId, revision)) return;
      setStatus("saving");
      pushWithRetry(next, versionRef.current, userId, revision)
        .then((saved) => {
          if (!isCurrentOwner(userId, revision)) return;
          versionRef.current = saved.version;
          baseRef.current = saved.state;
          writeMeta({ owner_user_id: userId, version: saved.version, dirty: false, state: saved.state });
          setStatus("synced");
        })
        .catch(() => { if (isCurrentOwner(userId, revision)) setStatus("offline"); });
    }, SYNC_DEBOUNCE_MS);
    timerRef.current = timer;
    return () => window.clearTimeout(timer);
  }, [fingerprint, userId, revision, status === "loading"]);

  return status;
}
