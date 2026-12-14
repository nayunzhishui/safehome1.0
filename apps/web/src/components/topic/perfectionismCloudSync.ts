// Author: Antigravity | Date: 2026-12-14 | Tool created by Antigravity
// 松动完美 10 工坊与内容库收藏统一云同步层（GET / PATCH merge / 仅 404|405 降级 POST）。
// 严格对齐 backend/routes/perfectionism.py 全部 22 键，禁止静默丢弃历史沉淀或小程序写入的任何键；
// 遇 409 版本冲突按操作差分重基（新 Idempotency-Key），503 state_busy 复用原 Idempotency-Key 重试，
// 413 严禁降级 POST 或截断旧记录，保留本机脏态并明确提示 64 KB 上限。
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { getAuthSessionRevision, getToken, getUser, subscribeAuthSession } from "../../services/authState";
import type { PhraseSwapItem } from "../../services/domains/contentLibraryApi";
import { DomainApiError } from "../../services/domains/httpClient";
import {
  getPerfectionismState,
  mergePerfectionismState,
  savePerfectionismState,
  type PerfectionismCloudState,
  type PerfectionismListPatchOps,
  type PerfectionismMasteryDeltaEntry,
  type PerfectionismMasteryDeltas,
  type PerfectionismMergePatch,
  type PerfectionismMergePayload,
  type PerfectionismSnapshot,
} from "../../services/domains/parentCompanionApi";
import { SAFE_EXPERIMENTS } from "./MicroExperimentWorkshop";
import { INITIAL_NOW_SLICES, PIE_SLICE_PALETTE, rebalanceSlices, type PieSlice, type PieSnapshot } from "./ValuePieWorkshop";

const CLOUD_META_KEY = "safehome:perfectionism:sync:";
const SYNC_DEBOUNCE_MS = 1200;
// 持久化上限与后端 perfectionism_merge_service._valid_state 严格对齐（200 / 50 / 12），不在同步层静默截断 40 条历史沉淀。
const WORKSHOP_LIST_LIMIT = 200;
const PREVENTION_LIST_LIMIT = 200;
const ANCHOR_LIST_LIMIT = 50;
const PHRASE_LIST_LIMIT = 200;
const CUSTOM_SCENE_LIMIT = 12;
const MASTERY_KEY_LIMIT = 20;
const CARD_ID_LIMIT = 200;
const OUTER_QUOTES_RE = /^[“"「『]+|[”"」』]+$/g;
const SYNC_BROADCAST_EVENT = "safehome:perfectionism-state-updated";

export const STATE_BUDGET_EXCEEDED_MESSAGE =
  "云端记录已达 64 KB 上限，新内容已暂存本机，可先清理不需要的旧条后再同步。";

const VALID_CLUSTER_IDS = new Set(["CL-01", "CL-02", "CL-03", "CL-04", "CL-05", "CL-06", "CL-07"]);
const VALID_ANCHOR_REVIEW_STATUSES = new Set(["worked", "adjusted", "not_triggered", ""]);
const MASTERY_COUNTER_KEYS = new Set([
  "count",
  "counts",
  "total",
  "times",
  "uses",
  "sessions",
  "completions",
  "completed",
  "days",
  "practices",
  "runs",
]);
const MASTERY_COUNTER_SUFFIX_RE = /(?:_count|_times|_days|_total|_sessions|_runs)$/;

export type CloudSyncStatus = "guest" | "loading" | "synced" | "saving" | "offline";

export type WorkshopMasteryTierKey = "l1" | "l2" | "l3";

export interface RuleRewriteRecord {
  id: string;
  kind: "guide" | "error" | "exception";
  stage?: string;
  rigid_rule?: string;
  rigid_words?: string[];
  exception_clause?: string;
  flexible_guide?: string;
  scene?: string;
  fact?: string;
  loads?: string[];
  self_conviction?: string;
  stripped?: boolean;
  next_step?: string;
  child_accepted?: string;
  summary?: string;
  savedAt: string;
  saved_at?: string;
  updatedAt?: string;
  [extra: string]: unknown;
}

export interface BedtimeClosureRecord {
  id: string;
  stage?: string;
  worry_text: string;
  steady_thing: string;
  drawer_put: boolean;
  drawer_time?: string;
  morning_status?: "" | "handled" | "not_serious" | "deferred";
  closing_line?: string;
  savedAt: string;
  saved_at?: string;
  updatedAt?: string;
  [extra: string]: unknown;
}

export interface PreventionNoteRecord {
  id: string;
  kind: "comparison" | "handoff" | string;
  stage?: string;
  trigger_source?: string;
  before_temp?: number;
  after_temp?: number | null;
  reality_note?: string;
  next_step?: string;
  noise_rules?: string[];
  task_title?: string;
  bottom_line?: string;
  allow_diff?: string;
  handoff_phrase?: string;
  rest_plan?: string;
  solo_fallback?: boolean;
  review_status?: "" | "held_line" | "rested_ten_min" | "switched_solo";
  note?: string;
  savedAt: string;
  saved_at?: string;
  updatedAt?: string;
  [extra: string]: unknown;
}

export interface RepairRecord {
  id: string;
  kind?: string;
  source?: string;
  stage?: string;
  temp?: number | null;
  step1_ack?: string;
  step2_separate?: string;
  step3_next?: string;
  full_phrase?: string;
  kind_reply?: string;
  self_kind?: string;
  warmth_tags?: string[];
  warmth_note?: string;
  savedAt: string;
  saved_at?: string;
  updatedAt?: string;
  [extra: string]: unknown;
}

export interface IfThenAnchorRecord {
  id: string;
  trigger: string;
  action: string;
  plan_b?: string;
  cadence?: string;
  review_status?: "" | "worked" | "adjusted" | "not_triggered";
  source?: string;
  role?: string;
  day_label?: string;
  savedAt: string;
  saved_at?: string;
  updatedAt?: string;
  [extra: string]: unknown;
}

export interface EffectivePhraseRecord {
  id: string;
  scene: string;
  text: string;
  raw_phrase?: string;
  source?: string;
  savedAt: string;
  saved_at?: string;
  updatedAt?: string;
  [extra: string]: unknown;
}

export type WorkshopMasteryEntry = Record<string, number | string>;
export type WorkshopMasteryMap = Record<string, WorkshopMasteryEntry>;

export interface ExperimentRecord {
  id: string;
  source?: string;
  exp_id: string;
  label: string;
  worry: string;
  actual: string;
  worry_scale: number;
  actual_scale: number | null;
  note?: string;
  savedAt: string;
  saved_at?: string;
  updatedAt?: string;
  [extra: string]: unknown;
}

export interface RefereeRewriteRecord {
  id: string;
  quote: string;
  volume: number;
  reply: string;
  note?: string;
  savedAt: string;
  saved_at?: string;
  updatedAt?: string;
  [extra: string]: unknown;
}

export interface CoolDownNoteRecord {
  id: string;
  temp: number;
  body_parts: string[];
  friend_text: string;
  self_notice: string;
  self_common: string;
  self_kind: string;
  note?: string;
  savedAt: string;
  saved_at?: string;
  updatedAt?: string;
  [extra: string]: unknown;
}

export interface WorkshopLocalState {
  nowSlices: PieSlice[];
  easeSlices: PieSlice[];
  easeEdited: boolean;
  pieSnapshots: PieSnapshot[];
  refereeVolume: number;
  refereeRewrites: RefereeRewriteRecord[];
  worryScale: number;
  actualScale: number | null;
  expId: string;
  worryText: string;
  actualText: string;
  experimentRecords: ExperimentRecord[];
  upTemp: number;
  coolDownNotes: CoolDownNoteRecord[];
  customSwaps: PhraseSwapItem[];
  tonightPhrases: string[];
  ruleRewrites?: RuleRewriteRecord[];
  bedtimeClosures?: BedtimeClosureRecord[];
  preventionNotes?: PreventionNoteRecord[];
  repairRecords?: RepairRecord[];
  ifThenAnchors?: IfThenAnchorRecord[];
  effectivePhrases?: EffectivePhraseRecord[];
  workshopMastery?: WorkshopMasteryMap;
}

export type WorkshopCloudPatch = Partial<WorkshopLocalState>;

interface CloudMeta {
  owner_user_id: string;
  version: number;
  dirty: boolean;
  state: PerfectionismCloudState | null;
  synced_state?: PerfectionismCloudState | null;
  budget_exceeded?: boolean;
  budget_message?: string;
}

const budgetNoticeByOwner = new Map<string, string>();
const budgetNoticeListeners = new Set<() => void>();

export function getSyncBudgetNotice(ownerUserId: string): string {
  return budgetNoticeByOwner.get(ownerUserId) || "";
}

export function setSyncBudgetNotice(ownerUserId: string, message: string): void {
  const clean = String(message || "").trim();
  const prev = budgetNoticeByOwner.get(ownerUserId) || "";
  if (prev === clean) return;
  if (clean) budgetNoticeByOwner.set(ownerUserId, clean);
  else budgetNoticeByOwner.delete(ownerUserId);
  budgetNoticeListeners.forEach((listener) => {
    try {
      listener();
    } catch {
      // ignore subscriber errors
    }
  });
}

export function subscribeSyncBudgetNotice(listener: () => void): () => void {
  budgetNoticeListeners.add(listener);
  return () => {
    budgetNoticeListeners.delete(listener);
  };
}

export function normalizePhraseText(raw?: unknown): string {
  if (typeof raw !== "string") return "";
  return raw.trim().replace(OUTER_QUOTES_RE, "").trim();
}

export function normalizePhraseSceneLabel(raw?: string | null): string {
  const clean = String(raw || "").trim();
  if (!clean) return "亲子沟通";
  if (clean === "妈妈耗竭") return "养育耗竭";
  return clean.replace(/妈妈耗竭/g, "养育耗竭");
}

function emptyState(): PerfectionismCloudState {
  return {
    value_weights: {},
    judge_scales: {},
    imperfection_list: [],
    repair_records: [],
    self_check_grid: {},
  };
}

function clamp(value: number, min: number, max: number): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return min;
  return Math.max(min, Math.min(max, Math.round(num)));
}

function sanitizeNumberMap(raw: unknown, max: number): Record<string, number> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: Record<string, number> = {};
  for (const [key, val] of Object.entries(raw as Record<string, unknown>)) {
    const cleanKey = key.trim();
    if (!cleanKey || typeof val === "boolean") continue;
    const num = Number(val);
    if (!Number.isFinite(num)) continue;
    out[cleanKey] = clamp(num, 0, max);
  }
  return out;
}

function sanitizeSelfCheckGrid(raw: unknown): Record<string, boolean> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: Record<string, boolean> = {};
  for (const [key, val] of Object.entries(raw as Record<string, unknown>)) {
    if (/^[1-9]$/.test(key) && typeof val === "boolean") {
      out[key] = val;
    }
  }
  return out;
}

function sanitizeStringIds(raw: unknown, limit = CARD_ID_LIMIT): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== "string") continue;
    const clean = item.trim();
    if (!clean || clean.length > 120 || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
    if (out.length >= limit) break;
  }
  return out;
}

function sanitizeRecordList(raw: unknown, limit = WORKSHOP_LIST_LIMIT): Array<Record<string, unknown> | string> {
  if (!Array.isArray(raw)) return [];
  const out: Array<Record<string, unknown> | string> = [];
  for (const item of raw) {
    if (typeof item === "string") {
      if (item.trim()) out.push(item.trim());
    } else if (item && typeof item === "object" && !Array.isArray(item)) {
      out.push(item as Record<string, unknown>);
    }
    if (out.length >= limit) break;
  }
  return out;
}

function sanitizeObjectList(raw: unknown, limit = WORKSHOP_LIST_LIMIT): Array<Record<string, unknown>> {
  return sanitizeRecordList(raw, limit).filter(
    (item): item is Record<string, unknown> => typeof item === "object" && item !== null,
  );
}

function sanitizeCustomScenes(raw: unknown): Array<Record<string, unknown> | string> {
  if (!Array.isArray(raw)) return [];
  const out: Array<Record<string, unknown> | string> = [];
  for (const item of raw) {
    if (typeof item === "string") {
      const clean = item.trim().slice(0, 40);
      if (clean) out.push(clean);
    } else if (item && typeof item === "object" && !Array.isArray(item)) {
      const obj = item as Record<string, unknown>;
      const rawLabel = obj.label !== undefined ? obj.label : obj.name;
      if (typeof rawLabel !== "string" || !rawLabel.trim()) continue;
      const cleanObj: Record<string, unknown> = { ...obj };
      if (obj.label !== undefined) {
        cleanObj.label = rawLabel.trim().slice(0, 40);
      } else {
        cleanObj.name = rawLabel.trim().slice(0, 40);
      }
      if (cleanObj.cluster_id !== undefined && cleanObj.cluster_id !== null && cleanObj.cluster_id !== "") {
        const cid = typeof cleanObj.cluster_id === "string" ? cleanObj.cluster_id.trim() : "";
        if (VALID_CLUSTER_IDS.has(cid)) {
          cleanObj.cluster_id = cid;
        } else {
          delete cleanObj.cluster_id;
        }
      }
      out.push(cleanObj);
    }
    if (out.length >= CUSTOM_SCENE_LIMIT) break;
  }
  return out;
}

function sanitizeIfThenAnchors(raw: unknown): Array<Record<string, unknown> | string> {
  if (!Array.isArray(raw)) return [];
  const out: Array<Record<string, unknown> | string> = [];
  for (const item of raw) {
    if (typeof item === "string") {
      const clean = item.trim().slice(0, 500);
      if (clean) out.push(clean);
    } else if (item && typeof item === "object" && !Array.isArray(item)) {
      const obj = item as Record<string, unknown>;
      const next: Record<string, unknown> = { ...obj };
      if (next.review_status !== undefined && next.review_status !== null) {
        const rs = typeof next.review_status === "string" ? next.review_status.trim() : "";
        next.review_status = VALID_ANCHOR_REVIEW_STATUSES.has(rs) ? rs : "";
      }
      for (const key of ["trigger", "action", "plan_b", "cadence"] as const) {
        if (next[key] !== undefined && next[key] !== null && typeof next[key] !== "string") {
          next[key] = String(next[key]);
        }
      }
      out.push(next);
    }
    if (out.length >= ANCHOR_LIST_LIMIT) break;
  }
  return out;
}

function toSafeNonNegInt(raw: unknown): number {
  if (typeof raw === "boolean" || raw === null || raw === undefined || raw === "") return 0;
  const num = Number(raw);
  return Number.isFinite(num) && num >= 0 ? Math.floor(num) : 0;
}

function isMasteryCounterKey(key: string): boolean {
  return (
    key === "l1" ||
    key === "l2" ||
    key === "l3" ||
    MASTERY_COUNTER_KEYS.has(key) ||
    MASTERY_COUNTER_SUFFIX_RE.test(key)
  );
}

function sanitizeWorkshopMastery(raw: unknown): WorkshopMasteryMap {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: WorkshopMasteryMap = {};
  for (const [rawKey, entryVal] of Object.entries(raw as Record<string, unknown>)) {
    const workshopKey = rawKey.trim().slice(0, 64);
    if (!workshopKey || !entryVal || typeof entryVal !== "object" || Array.isArray(entryVal)) continue;
    const cleanEntry: WorkshopMasteryEntry = {};
    for (const [mKeyRaw, mVal] of Object.entries(entryVal as Record<string, unknown>)) {
      const mKey = mKeyRaw.trim();
      if (!mKey) continue;
      if (isMasteryCounterKey(mKey)) {
        if (typeof mVal !== "boolean" && typeof mVal === "number" && Number.isFinite(mVal) && mVal >= 0) {
          cleanEntry[mKey] = Math.floor(mVal);
        } else if (typeof mVal === "string" && mVal.trim() !== "") {
          const parsed = Number(mVal);
          if (Number.isFinite(parsed) && parsed >= 0) cleanEntry[mKey] = Math.floor(parsed);
        }
      } else if (typeof mVal === "number" && Number.isFinite(mVal)) {
        if (mVal >= 0 || /(?:delta|change|drop)/.test(mKey)) {
          cleanEntry[mKey] = mVal;
        }
      } else if (typeof mVal === "string" && mVal.trim()) {
        cleanEntry[mKey] = mVal.trim().slice(0, 64);
      }
    }
    if ("l1" in cleanEntry || "l2" in cleanEntry || "l3" in cleanEntry) {
      const l1 = toSafeNonNegInt(cleanEntry.l1);
      const l2 = toSafeNonNegInt(cleanEntry.l2);
      const l3 = toSafeNonNegInt(cleanEntry.l3);
      cleanEntry.l1 = l1;
      cleanEntry.l2 = l2;
      cleanEntry.l3 = l3;
      cleanEntry.count = Math.max(toSafeNonNegInt(cleanEntry.count), l1 + l2 + l3);
    }
    if (Object.keys(cleanEntry).length > 0) {
      out[workshopKey] = cleanEntry;
    }
    if (Object.keys(out).length >= MASTERY_KEY_LIMIT) break;
  }
  return out;
}

/** 合并两端 workshop_mastery：l1/l2/l3/count 取非负最大值，永不倒退清零。 */
export function mergeWorkshopMastery(
  a?: WorkshopMasteryMap | null,
  b?: WorkshopMasteryMap | null,
): WorkshopMasteryMap {
  const ca = sanitizeWorkshopMastery(a);
  const cb = sanitizeWorkshopMastery(b);
  const keys = Array.from(new Set([...Object.keys(ca), ...Object.keys(cb)])).slice(0, MASTERY_KEY_LIMIT);
  const out: WorkshopMasteryMap = {};
  for (const key of keys) {
    const merged: WorkshopMasteryEntry = {};
    for (const src of [ca[key], cb[key]]) {
      if (!src) continue;
      for (const [mKey, val] of Object.entries(src)) {
        if (isMasteryCounterKey(mKey)) {
          merged[mKey] = Math.max(toSafeNonNegInt(merged[mKey]), toSafeNonNegInt(val));
        } else if (typeof val === "number" && Number.isFinite(val)) {
          merged[mKey] = val;
        } else if (typeof val === "string" && val.trim()) {
          const prev = typeof merged[mKey] === "string" ? String(merged[mKey]) : "";
          const nextVal = val.trim().slice(0, 64);
          if (
            !prev ||
            ((mKey.startsWith("last_") || mKey === "updated_at") && nextVal > prev) ||
            mKey === "last_stamp_code"
          ) {
            merged[mKey] = nextVal;
          }
        }
      }
    }
    if ("l1" in merged || "l2" in merged || "l3" in merged) {
      const l1 = toSafeNonNegInt(merged.l1);
      const l2 = toSafeNonNegInt(merged.l2);
      const l3 = toSafeNonNegInt(merged.l3);
      merged.l1 = l1;
      merged.l2 = l2;
      merged.l3 = l3;
      merged.count = Math.max(toSafeNonNegInt(merged.count), l1 + l2 + l3);
    }
    if (Object.keys(merged).length > 0) {
      out[key] = merged;
    }
  }
  return out;
}

function formatDateIsoLocal(date: Date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function nowIsoStamp(date: Date = new Date()): string {
  return date.toISOString();
}

function stripUndefinedFields(obj: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(obj)) {
    if (val !== undefined) out[key] = val;
  }
  return out;
}

function hasHighRiskReceipt(snapshot: PerfectionismSnapshot | null | undefined): boolean {
  if (!snapshot) return false;
  if (snapshot.risk_level === "high") return true;
  if (typeof snapshot.safe_response === "string" && snapshot.safe_response.trim().length > 0) return true;
  if (snapshot.risk_assessment?.risk_level === "high" || snapshot.risk_assessment?.risk_tier === "high") return true;
  if (snapshot.risk_assessment?.allow_recommended_training_cards === false) return true;
  return false;
}

/** 辅助函数：正向递增工坊某一层级沉淀计数（永不倒退，无连胜惩罚）。 */
export function recordWorkshopMastery(
  current: WorkshopMasteryMap | null | undefined,
  workshopKey: string,
  tierKey: WorkshopMasteryTierKey = "l1",
  stampCode?: string,
): WorkshopMasteryMap {
  const wKey = String(workshopKey || "pie").trim().slice(0, 64);
  const tKey: WorkshopMasteryTierKey = tierKey === "l2" || tierKey === "l3" ? tierKey : "l1";
  const base = mergeWorkshopMastery(current, null);
  const prev = base[wKey] ? { ...base[wKey] } : {};
  const nextEntry: WorkshopMasteryEntry = {
    ...prev,
    l1: toSafeNonNegInt(prev.l1),
    l2: toSafeNonNegInt(prev.l2),
    l3: toSafeNonNegInt(prev.l3),
  };
  nextEntry[tKey] = toSafeNonNegInt(nextEntry[tKey]) + 1;
  nextEntry.count = Math.max(
    toSafeNonNegInt(prev.count) + 1,
    toSafeNonNegInt(nextEntry.l1) + toSafeNonNegInt(nextEntry.l2) + toSafeNonNegInt(nextEntry.l3),
  );
  nextEntry.last_at = formatDateIsoLocal();
  nextEntry.updated_at = nowIsoStamp();
  const cleanStamp = typeof stampCode === "string" ? stampCode.trim().slice(0, 64) : "";
  if (cleanStamp) {
    nextEntry.last_stamp_code = cleanStamp;
  }
  return mergeWorkshopMastery(base, { [wKey]: nextEntry });
}

/** 辅助函数：追加一条「如果-就」情境锚点并按 id/触发动作去重。 */
export function appendIfThenAnchor(
  current: IfThenAnchorRecord[] | null | undefined,
  anchor: Partial<IfThenAnchorRecord> & { trigger?: string; action: string },
): IfThenAnchorRecord[] {
  const trigger = String(anchor.trigger || "").trim().slice(0, 140);
  const action = String(anchor.action || "").trim().slice(0, 160);
  if (!trigger && !action) return Array.isArray(current) ? current : [];
  const rawStatus = String(anchor.review_status || "").trim();
  const safeStatus = VALID_ANCHOR_REVIEW_STATUSES.has(rawStatus)
    ? (rawStatus as "" | "worked" | "adjusted" | "not_triggered")
    : "";
  const isoNow = nowIsoStamp();
  const stamp = String(anchor.savedAt || anchor.saved_at || isoNow);
  const record: IfThenAnchorRecord = {
    id: String(anchor.id || `anc-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`).trim(),
    trigger,
    action,
    plan_b: String(anchor.plan_b || "").trim().slice(0, 140),
    cadence: String(anchor.cadence || "").trim().slice(0, 40),
    review_status: safeStatus,
    source: String(anchor.source || "").trim().slice(0, 40),
    role: String(anchor.role || "").trim().slice(0, 32),
    day_label: String(anchor.day_label || "").trim().slice(0, 32),
    savedAt: stamp,
    saved_at: stamp,
    updatedAt: isoNow,
  };
  const existing = Array.isArray(current) ? current : [];
  const filtered = existing.filter(
    (item) =>
      item.id !== record.id &&
      !(item.trigger.trim() === record.trigger && item.action.trim() === record.action),
  );
  return [record, ...filtered].slice(0, ANCHOR_LIST_LIMIT);
}

/** 辅助函数：标为「管用」或取消标记，写入云端 effective_phrases。 */
export function markPhraseEffective(
  current: EffectivePhraseRecord[] | null | undefined,
  text: string,
  options: { scene?: string; raw_phrase?: string; source?: string; toggle?: boolean } = {},
): EffectivePhraseRecord[] {
  const clean = normalizePhraseText(text).slice(0, 160);
  const existing = Array.isArray(current) ? current : [];
  if (!clean) return existing;
  const alreadyExists = existing.some((item) => normalizePhraseText(item.text) === clean);
  if (alreadyExists && options.toggle) {
    return existing.filter((item) => normalizePhraseText(item.text) !== clean);
  }
  const isoNow = nowIsoStamp();
  const record: EffectivePhraseRecord = {
    id: `ep-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    scene: normalizePhraseSceneLabel(options.scene || "亲子沟通"),
    text: clean,
    raw_phrase: normalizePhraseText(options.raw_phrase || "").slice(0, 120),
    source: String(options.source || "phrases_l3_followup").trim().slice(0, 40),
    savedAt: isoNow,
    saved_at: isoNow,
    updatedAt: isoNow,
  };
  const deduped = existing.filter((item) => normalizePhraseText(item.text) !== clean);
  return [record, ...deduped].slice(0, PHRASE_LIST_LIMIT);
}

/** 严格按照后端 perfectionism.py ALLOWED_STATE_KEYS 清洗对象，保留全部 22 键，绝不静默丢弃小程序字段。 */
export function sanitizeCloudState(raw: PerfectionismCloudState | null | undefined): PerfectionismCloudState {
  const src = raw || emptyState();
  const clean: PerfectionismCloudState = {
    value_weights: sanitizeNumberMap(src.value_weights, 100),
    judge_scales: sanitizeNumberMap(src.judge_scales, 10),
    imperfection_list: sanitizeRecordList(src.imperfection_list, WORKSHOP_LIST_LIMIT),
    repair_records: sanitizeRecordList(src.repair_records, WORKSHOP_LIST_LIMIT),
    self_check_grid: sanitizeSelfCheckGrid(src.self_check_grid),
  };
  if (src.desired_value_weights !== undefined) {
    clean.desired_value_weights = sanitizeNumberMap(src.desired_value_weights, 100);
  }
  if (src.pie_snapshots !== undefined) {
    clean.pie_snapshots = sanitizeObjectList(src.pie_snapshots, WORKSHOP_LIST_LIMIT);
  }
  if (src.custom_swaps !== undefined) {
    clean.custom_swaps = sanitizeObjectList(src.custom_swaps, WORKSHOP_LIST_LIMIT);
  }
  if (src.tonight_phrases !== undefined) {
    clean.tonight_phrases = sanitizeRecordList(src.tonight_phrases, PHRASE_LIST_LIMIT);
  }
  if (src.referee_rewrites !== undefined) {
    clean.referee_rewrites = sanitizeObjectList(src.referee_rewrites, WORKSHOP_LIST_LIMIT);
  }
  if (src.cool_down_notes !== undefined) {
    clean.cool_down_notes = sanitizeObjectList(src.cool_down_notes, WORKSHOP_LIST_LIMIT);
  }
  if (src.rule_rewrites !== undefined) {
    clean.rule_rewrites = sanitizeRecordList(src.rule_rewrites, WORKSHOP_LIST_LIMIT);
  }
  if (src.bedtime_closures !== undefined) {
    clean.bedtime_closures = sanitizeRecordList(src.bedtime_closures, WORKSHOP_LIST_LIMIT);
  }
  if (src.prevention_notes !== undefined) {
    clean.prevention_notes = sanitizeRecordList(src.prevention_notes, PREVENTION_LIST_LIMIT);
  }
  if (src.self_check_history !== undefined) {
    clean.self_check_history = sanitizeRecordList(src.self_check_history, PREVENTION_LIST_LIMIT);
  }
  if (src.if_then_anchors !== undefined) {
    clean.if_then_anchors = sanitizeIfThenAnchors(src.if_then_anchors);
  }
  if (src.effective_phrases !== undefined) {
    clean.effective_phrases = sanitizeRecordList(src.effective_phrases, PHRASE_LIST_LIMIT);
  }
  if (src.custom_scenes !== undefined) {
    clean.custom_scenes = sanitizeCustomScenes(src.custom_scenes);
  }
  if (src.saved_knowledge_card_ids !== undefined) {
    clean.saved_knowledge_card_ids = sanitizeStringIds(src.saved_knowledge_card_ids, CARD_ID_LIMIT);
  }
  if (src.read_knowledge_card_ids !== undefined) {
    clean.read_knowledge_card_ids = sanitizeStringIds(src.read_knowledge_card_ids, CARD_ID_LIMIT);
  }
  if (src.weekly_plan_anchors !== undefined && typeof src.weekly_plan_anchors === "object" && src.weekly_plan_anchors !== null) {
    clean.weekly_plan_anchors = src.weekly_plan_anchors;
  }
  if (src.workshop_mastery !== undefined) {
    clean.workshop_mastery = sanitizeWorkshopMastery(src.workshop_mastery);
  }
  return clean;
}

function metaKey(ownerUserId: string): string {
  return CLOUD_META_KEY + (ownerUserId ? "user:" + encodeURIComponent(ownerUserId) : "guest");
}

function isCurrentOwner(ownerUserId: string, revision: number): boolean {
  return getAuthSessionRevision() === revision && (getToken() ? getUser()?.id || "" : "") === ownerUserId;
}

function readMeta(ownerUserId: string): CloudMeta {
  const empty: CloudMeta = {
    owner_user_id: ownerUserId,
    version: 0,
    dirty: false,
    state: null,
    synced_state: null,
    budget_exceeded: false,
    budget_message: "",
  };
  if (typeof window === "undefined") return empty;
  try {
    const raw = window.localStorage.getItem(metaKey(ownerUserId));
    const parsed = raw ? (JSON.parse(raw) as Partial<CloudMeta>) : {};
    if (parsed.owner_user_id !== ownerUserId) return empty;
    const state = parsed.state ? sanitizeCloudState(parsed.state) : null;
    const syncedState = parsed.synced_state
      ? sanitizeCloudState(parsed.synced_state)
      : !parsed.dirty && state
        ? state
        : null;
    return {
      owner_user_id: ownerUserId,
      version: Math.max(0, Number(parsed.version) || 0),
      dirty: Boolean(parsed.dirty),
      state,
      synced_state: syncedState,
      budget_exceeded: Boolean(parsed.budget_exceeded),
      budget_message: typeof parsed.budget_message === "string" ? parsed.budget_message : "",
    };
  } catch {
    return empty;
  }
}

function writeMeta(meta: CloudMeta, broadcast = true): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(metaKey(meta.owner_user_id), JSON.stringify(meta));
    if (
      broadcast &&
      typeof window.dispatchEvent === "function" &&
      typeof CustomEvent === "function"
    ) {
      window.dispatchEvent(new CustomEvent(SYNC_BROADCAST_EVENT, { detail: { owner_user_id: meta.owner_user_id } }));
    }
  } catch {
    // 本机存储失败不影响工坊与内容库使用。
  }
}

function itemKey(item: unknown): string {
  if (typeof item === "string") return `s:${normalizePhraseText(item)}`;
  if (item && typeof item === "object" && "id" in item && typeof (item as { id?: unknown }).id === "string") {
    const id = (item as { id: string }).id.trim();
    if (id) return `id:${id}`;
  }
  return `j:${JSON.stringify(item)}`;
}

function extractItemTimestampMs(item: unknown): number {
  if (!item || typeof item !== "object" || Array.isArray(item)) return Number.NaN;
  const rec = item as Record<string, unknown>;
  for (const field of ["updatedAt", "updated_at", "savedAt", "saved_at", "createdAt", "created_at"] as const) {
    const val = rec[field];
    if (typeof val === "string" && /^\d{4}-\d{2}-\d{2}/.test(val.trim())) {
      const ms = Date.parse(val.trim());
      if (Number.isFinite(ms)) return ms;
    }
  }
  return Number.NaN;
}

function isPlainRecord(val: unknown): val is Record<string, unknown> {
  return Boolean(val && typeof val === "object" && !Array.isArray(val));
}

function mergeListByKey<T>(
  primary: T[] = [],
  secondary: T[] = [],
  limit = WORKSHOP_LIST_LIMIT,
  keyFn: (item: unknown) => string = itemKey,
): T[] {
  const indexByKey = new Map<string, number>();
  const out: T[] = [];
  for (const item of [...primary, ...secondary]) {
    const key = keyFn(item);
    const existingIdx = indexByKey.get(key);
    if (existingIdx === undefined) {
      if (out.length >= limit) continue;
      indexByKey.set(key, out.length);
      out.push(item);
      continue;
    }
    const existing = out[existingIdx];
    if (isPlainRecord(existing) && isPlainRecord(item)) {
      const tsExisting = extractItemTimestampMs(existing);
      const tsIncoming = extractItemTimestampMs(item);
      if (Number.isFinite(tsIncoming) && (!Number.isFinite(tsExisting) || tsIncoming > tsExisting)) {
        out[existingIdx] = { ...existing, ...item } as T;
      } else {
        out[existingIdx] = { ...item, ...existing } as T;
      }
    }
  }
  return out;
}

function mergeList<T>(primary: T[] = [], secondary: T[] = [], limit = WORKSHOP_LIST_LIMIT): T[] {
  return mergeListByKey(primary, secondary, limit, itemKey);
}

function effectivePhraseKey(item: unknown): string {
  if (typeof item === "string") {
    const clean = normalizePhraseText(item);
    return clean ? `ep:${clean}` : itemKey(item);
  }
  if (item && typeof item === "object") {
    const rec = item as Record<string, unknown>;
    const text = normalizePhraseText(rec.text || rec.better_phrase || "");
    if (text) return `ep:${text}`;
  }
  return itemKey(item);
}

function customSceneKey(item: unknown): string {
  if (typeof item === "string") {
    const clean = item.trim().toLowerCase();
    return clean ? `cs:${clean}` : itemKey(item);
  }
  if (item && typeof item === "object") {
    const rec = item as Record<string, unknown>;
    const label = String(rec.label ?? rec.name ?? "").trim().toLowerCase();
    if (label) return `cs:${label}`;
  }
  return itemKey(item);
}

function mergeWeeklyPlanAnchorsStruct(
  cloudVal: Record<string, unknown> | Array<unknown> | undefined,
  localVal: Record<string, unknown> | Array<unknown> | undefined,
): Record<string, unknown> | Array<unknown> | undefined {
  if (cloudVal === undefined) return localVal;
  if (localVal === undefined) return cloudVal;
  const cState = parseWeeklyPlanAnchors(cloudVal);
  const lState = parseWeeklyPlanAnchors(localVal);
  const cTs = cState.updatedAt ? Date.parse(cState.updatedAt) : Number.NaN;
  const lTs = lState.updatedAt ? Date.parse(lState.updatedAt) : Number.NaN;
  const cloudNewer = Number.isFinite(cTs) && (!Number.isFinite(lTs) || cTs > lTs);
  const primary = cloudNewer ? cState : lState;
  const secondary = cloudNewer ? lState : cState;
  const mergedAnchors = mergeList(primary.anchors, secondary.anchors, 6);
  const mergedCards = sanitizeStringIds([...primary.selectedCardIds, ...secondary.selectedCardIds], 3);
  return {
    ...(isPlainRecord(cloudVal) ? cloudVal : {}),
    ...(isPlainRecord(localVal) ? localVal : {}),
    weekStep: primary.weekStep,
    selectedCardIds: primary.selectedCardIds.length > 0 ? primary.selectedCardIds : mergedCards,
    anchors: mergedAnchors,
    updatedAt: primary.updatedAt || secondary.updatedAt || nowIsoStamp(),
  };
}

function mergeStringIds(primary: string[] = [], secondary: string[] = []): string[] {
  return sanitizeStringIds([...primary, ...secondary], CARD_ID_LIMIT);
}

/** 合并云端与本机完整状态（全量 22 键并集防覆写，workshop_mastery 取最大值永不倒退）。 */
export function mergeCloudAndLocal(cloud: PerfectionismCloudState, local: PerfectionismCloudState): PerfectionismCloudState {
  const c = sanitizeCloudState(cloud);
  const l = sanitizeCloudState(local);
  const hasLocalWeights = Object.keys(l.value_weights).length > 0;
  const hasLocalDesired = Boolean(l.desired_value_weights && Object.keys(l.desired_value_weights).length > 0);
  const merged: PerfectionismCloudState = {
    value_weights: hasLocalWeights ? l.value_weights : c.value_weights,
    judge_scales: { ...c.judge_scales, ...l.judge_scales },
    imperfection_list: mergeList(l.imperfection_list, c.imperfection_list, WORKSHOP_LIST_LIMIT),
    repair_records: mergeList(l.repair_records, c.repair_records, WORKSHOP_LIST_LIMIT),
    self_check_grid: { ...c.self_check_grid, ...l.self_check_grid },
  };
  if (hasLocalDesired || (c.desired_value_weights && Object.keys(c.desired_value_weights).length > 0)) {
    merged.desired_value_weights = hasLocalDesired ? l.desired_value_weights : c.desired_value_weights;
  }
  if (l.pie_snapshots || c.pie_snapshots) {
    merged.pie_snapshots = mergeList(l.pie_snapshots || [], c.pie_snapshots || [], WORKSHOP_LIST_LIMIT);
  }
  if (l.custom_swaps || c.custom_swaps) {
    merged.custom_swaps = mergeList(l.custom_swaps || [], c.custom_swaps || [], WORKSHOP_LIST_LIMIT);
  }
  if (l.tonight_phrases || c.tonight_phrases) {
    merged.tonight_phrases = mergeList(l.tonight_phrases || [], c.tonight_phrases || [], PHRASE_LIST_LIMIT);
  }
  if (l.referee_rewrites || c.referee_rewrites) {
    merged.referee_rewrites = mergeList(l.referee_rewrites || [], c.referee_rewrites || [], WORKSHOP_LIST_LIMIT);
  }
  if (l.cool_down_notes || c.cool_down_notes) {
    merged.cool_down_notes = mergeList(l.cool_down_notes || [], c.cool_down_notes || [], WORKSHOP_LIST_LIMIT);
  }
  if (l.rule_rewrites || c.rule_rewrites) {
    merged.rule_rewrites = mergeList(l.rule_rewrites || [], c.rule_rewrites || [], WORKSHOP_LIST_LIMIT);
  }
  if (l.bedtime_closures || c.bedtime_closures) {
    merged.bedtime_closures = mergeList(l.bedtime_closures || [], c.bedtime_closures || [], WORKSHOP_LIST_LIMIT);
  }
  if (l.prevention_notes || c.prevention_notes) {
    merged.prevention_notes = mergeList(l.prevention_notes || [], c.prevention_notes || [], PREVENTION_LIST_LIMIT);
  }
  if (l.self_check_history || c.self_check_history) {
    merged.self_check_history = mergeList(l.self_check_history || [], c.self_check_history || [], PREVENTION_LIST_LIMIT);
  }
  if (l.if_then_anchors || c.if_then_anchors) {
    merged.if_then_anchors = mergeList(l.if_then_anchors || [], c.if_then_anchors || [], ANCHOR_LIST_LIMIT);
  }
  if (l.effective_phrases || c.effective_phrases) {
    merged.effective_phrases = mergeListByKey(
      l.effective_phrases || [],
      c.effective_phrases || [],
      PHRASE_LIST_LIMIT,
      effectivePhraseKey,
    );
  }
  if (l.custom_scenes || c.custom_scenes) {
    merged.custom_scenes = mergeListByKey(
      l.custom_scenes || [],
      c.custom_scenes || [],
      CUSTOM_SCENE_LIMIT,
      customSceneKey,
    );
  }
  if (l.saved_knowledge_card_ids || c.saved_knowledge_card_ids) {
    merged.saved_knowledge_card_ids = mergeStringIds(l.saved_knowledge_card_ids || [], c.saved_knowledge_card_ids || []);
  }
  if (l.read_knowledge_card_ids || c.read_knowledge_card_ids) {
    merged.read_knowledge_card_ids = mergeStringIds(l.read_knowledge_card_ids || [], c.read_knowledge_card_ids || []);
  }
  if (l.weekly_plan_anchors !== undefined || c.weekly_plan_anchors !== undefined) {
    merged.weekly_plan_anchors = mergeWeeklyPlanAnchorsStruct(c.weekly_plan_anchors, l.weekly_plan_anchors);
  }
  if (l.workshop_mastery !== undefined || c.workshop_mastery !== undefined) {
    merged.workshop_mastery = mergeWorkshopMastery(c.workshop_mastery, l.workshop_mastery);
  }
  return sanitizeCloudState(merged);
}

function extractTonightPhrases(state: PerfectionismCloudState): string[] {
  const fromDedicated: string[] = [];
  for (const item of state.tonight_phrases || []) {
    if (typeof item === "string") {
      const clean = normalizePhraseText(item);
      if (clean) fromDedicated.push(clean);
    } else if (item && typeof item === "object") {
      const text = normalizePhraseText((item as Record<string, unknown>).text || (item as Record<string, unknown>).phrase);
      if (text) fromDedicated.push(text);
    }
  }
  // 兼容旧版保存在 repair_records 里的字符串句
  const fromLegacy = (state.repair_records || [])
    .filter((item): item is string => typeof item === "string")
    .map((item) => normalizePhraseText(item))
    .filter(Boolean);
  const source = state.tonight_phrases !== undefined ? fromDedicated : mergeList(fromDedicated, fromLegacy, PHRASE_LIST_LIMIT);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const s of source) {
    if (!seen.has(s)) {
      seen.add(s);
      out.push(s);
    }
  }
  return out.slice(0, PHRASE_LIST_LIMIT);
}

function parsePieSnapshots(raw: Array<Record<string, unknown>> | undefined): PieSnapshot[] {
  if (!Array.isArray(raw)) return [];
  const out: PieSnapshot[] = [];
  for (let i = 0; i < raw.length; i += 1) {
    const item = raw[i];
    if (!item || typeof item !== "object") continue;
    const summary = String(item.summary || "").trim();
    if (!summary) continue;
    out.push({
      ...item,
      id: String(item.id || `snap-${i}`),
      savedAt: String(item.savedAt || item.saved_at || "").trim() || "近期",
      modeLabel: String(item.modeLabel || item.mode_label || "现在的分配"),
      summary,
      note: String(item.note || "").trim(),
    } as PieSnapshot);
  }
  return out.slice(0, WORKSHOP_LIST_LIMIT);
}

function parseExperimentRecords(raw: Array<Record<string, unknown> | string> | undefined): ExperimentRecord[] {
  if (!Array.isArray(raw)) return [];
  const out: ExperimentRecord[] = [];
  for (let i = 0; i < raw.length; i += 1) {
    const item = raw[i];
    if (typeof item === "string") {
      const text = item.trim();
      if (!text) continue;
      out.push({
        id: `exp-str-${i}`,
        exp_id: "custom",
        label: text.slice(0, 50),
        worry: "",
        actual: "",
        worry_scale: 5,
        actual_scale: null,
        savedAt: "",
      });
      continue;
    }
    if (!item || typeof item !== "object") continue;
    if (item.id === "web-draft" || item.source === "web_draft") continue;
    const expId = String(item.exp_id || item.experimentId || "custom");
    const preset = SAFE_EXPERIMENTS.find((e) => e.id === expId);
    const label = String(item.label || item.title || preset?.label || "低后果小实验").trim();
    const worry = String(item.worry || item.worryText || "").trim();
    const actual = String(item.actual || item.actualText || "").trim();
    if (!label && !worry && !actual) continue;
    const rawActualScale =
      item.actual_scale !== undefined
        ? item.actual_scale
        : item.afterRecorded || item.afterWorrySet
          ? (item.actualSeverity ?? item.afterWorryScore)
          : null;
    const actualScale =
      rawActualScale === null || rawActualScale === undefined || rawActualScale === ""
        ? null
        : clamp(Number(rawActualScale), 0, 10);
    const rawWorryScale = item.worry_scale ?? item.expectedSeverity ?? item.worryScore ?? 7;
    out.push({
      ...item,
      id: String(item.id || `exp-${i}-${expId}`),
      source: typeof item.source === "string" ? item.source : "web",
      exp_id: expId,
      label,
      worry,
      actual,
      worry_scale: clamp(Number(rawWorryScale), 0, 10),
      actual_scale: actualScale,
      note: typeof item.note === "string" ? item.note : "",
      savedAt: String(item.savedAt || item.saved_at || item.dateLabel || "").trim(),
    });
  }
  return out.slice(0, WORKSHOP_LIST_LIMIT);
}

function parseRefereeRewrites(raw: Array<Record<string, unknown>> | undefined): RefereeRewriteRecord[] {
  if (!Array.isArray(raw)) return [];
  const out: RefereeRewriteRecord[] = [];
  for (let i = 0; i < raw.length; i += 1) {
    const item = raw[i];
    if (!item || typeof item !== "object") continue;
    const quote = String(item.quote || "").trim();
    const reply = String(item.reply || "").trim();
    if (!quote && !reply) continue;
    out.push({
      ...item,
      id: String(item.id || `ref-${i}`),
      quote,
      volume: clamp(Number(item.volume ?? 4), 0, 10),
      reply,
      note: typeof item.note === "string" ? item.note : "",
      savedAt: String(item.savedAt || item.saved_at || "").trim(),
    });
  }
  return out.slice(0, WORKSHOP_LIST_LIMIT);
}

function parseCoolDownNotes(raw: Array<Record<string, unknown>> | undefined): CoolDownNoteRecord[] {
  if (!Array.isArray(raw)) return [];
  const out: CoolDownNoteRecord[] = [];
  for (let i = 0; i < raw.length; i += 1) {
    const item = raw[i];
    if (!item || typeof item !== "object") continue;
    const selfNotice = String(item.self_notice || "").trim();
    const selfCommon = String(item.self_common || "").trim();
    const selfKind = String(item.self_kind || "").trim();
    const note = String(item.note || "").trim();
    if (!selfNotice && !selfKind && !note) continue;
    out.push({
      ...item,
      id: String(item.id || `cool-${i}`),
      temp: clamp(Number(item.temp ?? 6), 0, 10),
      body_parts: Array.isArray(item.body_parts)
        ? item.body_parts.filter((p): p is string => typeof p === "string")
        : [],
      friend_text: String(item.friend_text || "").trim(),
      self_notice: selfNotice,
      self_common: selfCommon,
      self_kind: selfKind,
      note,
      savedAt: String(item.savedAt || item.saved_at || "").trim(),
    });
  }
  return out.slice(0, WORKSHOP_LIST_LIMIT);
}

function parseCustomSwaps(raw: Array<Record<string, unknown>> | undefined): PhraseSwapItem[] {
  if (!Array.isArray(raw)) return [];
  const out: PhraseSwapItem[] = [];
  for (let i = 0; i < raw.length; i += 1) {
    const item = raw[i];
    if (!item || typeof item !== "object") continue;
    const rawPhrase = normalizePhraseText(item.raw_phrase);
    const betterPhrase = normalizePhraseText(item.better_phrase);
    if (!rawPhrase || !betterPhrase) continue;
    out.push({
      ...item,
      id: String(item.id || `custom-${i}`),
      scene: normalizePhraseSceneLabel(String(item.scene || "亲子沟通")),
      raw_phrase: rawPhrase,
      child_reaction:
        typeof item.child_reaction === "string" && item.child_reaction.trim()
          ? item.child_reaction.trim()
          : "你为自己定制的气话换法翻卡，可随时翻面回看或收藏。",
      better_phrase: betterPhrase,
    } as PhraseSwapItem);
  }
  return out.slice(0, WORKSHOP_LIST_LIMIT);
}

function parseRuleRewrites(raw: Array<Record<string, unknown> | string> | undefined): RuleRewriteRecord[] {
  if (!Array.isArray(raw)) return [];
  const out: RuleRewriteRecord[] = [];
  for (let i = 0; i < raw.length; i += 1) {
    const entry = raw[i];
    if (!entry || typeof entry !== "object") continue;
    const id = String(entry.id || `rule-c-${i}`).trim();
    const stage = String(entry.stage || "all").trim() || "all";
    const savedAt = String(entry.savedAt || entry.saved_at || "近期").trim();
    if (entry.kind === "exception") {
      const clause = String(entry.exception_clause || entry.exceptionClause || "").trim();
      if (!clause) continue;
      out.push({
        ...entry,
        id,
        kind: "exception",
        stage,
        scene: String(entry.scene || "作业").trim() || "作业",
        exception_clause: clause.slice(0, 140),
        savedAt,
      });
      continue;
    }
    if (entry.kind === "error") {
      const fact = String(entry.fact || "").trim();
      const selfConviction = String(entry.self_conviction || entry.selfConviction || "").trim();
      const summary = String(entry.summary || "").trim();
      if (!fact && !selfConviction && !summary) continue;
      out.push({
        ...entry,
        id,
        kind: "error",
        stage,
        fact: fact.slice(0, 140),
        loads: Array.isArray(entry.loads)
          ? entry.loads.filter((v): v is string => typeof v === "string" && Boolean(v.trim())).slice(0, 8)
          : [],
        self_conviction: selfConviction.slice(0, 140),
        stripped: Boolean(entry.stripped),
        next_step: String(entry.next_step || entry.nextStep || "").trim().slice(0, 120),
        child_accepted: String(entry.child_accepted || entry.childAccepted || "").trim().slice(0, 120),
        summary: summary.slice(0, 180),
        savedAt,
      });
      continue;
    }
    const rigidRule = String(entry.rigid_rule || entry.rigidRule || "").trim();
    const flexibleGuide = String(entry.flexible_guide || entry.flexibleGuide || "").trim();
    if (!rigidRule && !flexibleGuide) continue;
    out.push({
      ...entry,
      id,
      kind: "guide",
      stage,
      rigid_rule: rigidRule.slice(0, 160),
      rigid_words: Array.isArray(entry.rigid_words || entry.rigidWords)
        ? ((entry.rigid_words || entry.rigidWords) as unknown[])
            .filter((v): v is string => typeof v === "string" && Boolean(v.trim()))
            .slice(0, 10)
        : [],
      exception_clause: String(entry.exception_clause || entry.exceptionClause || "").trim().slice(0, 140),
      flexible_guide: flexibleGuide.slice(0, 200),
      savedAt,
    });
  }
  return out.slice(0, WORKSHOP_LIST_LIMIT);
}

function parseBedtimeClosures(raw: Array<Record<string, unknown> | string> | undefined): BedtimeClosureRecord[] {
  if (!Array.isArray(raw)) return [];
  const out: BedtimeClosureRecord[] = [];
  for (let i = 0; i < raw.length; i += 1) {
    const entry = raw[i];
    if (!entry || typeof entry !== "object") continue;
    const worryText = String(entry.worry_text || entry.worryText || "").trim();
    const steadyThing = String(entry.steady_thing || entry.steadyThing || "").trim();
    if (!worryText && !steadyThing) continue;
    const rawStatus = String(entry.morning_status || entry.morningStatus || "").trim();
    const morningStatus =
      rawStatus === "handled" || rawStatus === "not_serious" || rawStatus === "deferred" ? rawStatus : "";
    out.push({
      ...entry,
      id: String(entry.id || `bed-c-${i}`).trim(),
      stage: String(entry.stage || "all").trim() || "all",
      worry_text: worryText.slice(0, 140),
      steady_thing: steadyThing.slice(0, 140),
      drawer_put: Boolean(entry.drawer_put !== undefined ? entry.drawer_put : entry.drawerPut),
      drawer_time: String(entry.drawer_time || entry.drawerTime || "明早 8:00").trim().slice(0, 32),
      morning_status: morningStatus,
      closing_line: String(entry.closing_line || entry.closingLine || "").trim().slice(0, 160),
      savedAt: String(entry.savedAt || entry.saved_at || "近期").trim(),
    });
  }
  return out.slice(0, WORKSHOP_LIST_LIMIT);
}

function parseOptionalScore(raw: unknown): number | null {
  if (raw === null || raw === undefined || raw === "" || typeof raw === "boolean") return null;
  const num = Number(raw);
  return Number.isFinite(num) ? clamp(num, 0, 10) : null;
}

function parsePreventionNotes(raw: Array<Record<string, unknown> | string> | undefined): PreventionNoteRecord[] {
  if (!Array.isArray(raw)) return [];
  const out: PreventionNoteRecord[] = [];
  for (let i = 0; i < raw.length; i += 1) {
    const entry = raw[i];
    if (typeof entry === "string") {
      const note = entry.trim();
      if (!note) continue;
      out.push({ id: `prev-str-${i}`, kind: "note", note, savedAt: "近期" });
      continue;
    }
    if (!entry || typeof entry !== "object") continue;
    const kind = String(entry.kind || "comparison").trim();
    const beforeTemp = parseOptionalScore(entry.before_temp ?? entry.beforeTemp);
    const afterTemp = parseOptionalScore(entry.after_temp ?? entry.afterTemp);
    const rawReview = String(entry.review_status || entry.reviewStatus || "").trim();
    const reviewStatus =
      rawReview === "held_line" || rawReview === "rested_ten_min" || rawReview === "switched_solo" ? rawReview : "";
    out.push({
      ...entry,
      id: String(entry.id || `prev-c-${i}`).trim(),
      kind,
      stage: typeof entry.stage === "string" ? entry.stage : undefined,
      trigger_source: String(entry.trigger_source || entry.triggerSource || "").trim() || undefined,
      before_temp: beforeTemp === null ? undefined : beforeTemp,
      after_temp: afterTemp,
      reality_note: String(entry.reality_note || entry.realityNote || "").trim() || undefined,
      next_step: String(entry.next_step || entry.nextStep || "").trim() || undefined,
      noise_rules: Array.isArray(entry.noise_rules || entry.noiseRules)
        ? ((entry.noise_rules || entry.noiseRules) as unknown[])
            .filter((v): v is string => typeof v === "string" && Boolean(v.trim()))
            .slice(0, 8)
        : undefined,
      task_title: String(entry.task_title || entry.taskTitle || "").trim() || undefined,
      bottom_line: String(entry.bottom_line || entry.bottomLine || "").trim() || undefined,
      allow_diff: String(entry.allow_diff || entry.allowDiff || "").trim() || undefined,
      handoff_phrase: String(entry.handoff_phrase || entry.handoffPhrase || "").trim() || undefined,
      rest_plan: String(entry.rest_plan || entry.restPlan || "").trim() || undefined,
      solo_fallback:
        entry.solo_fallback !== undefined
          ? Boolean(entry.solo_fallback)
          : entry.soloFallback !== undefined
            ? Boolean(entry.soloFallback)
            : undefined,
      review_status: reviewStatus,
      note: typeof entry.note === "string" ? entry.note.trim() : undefined,
      savedAt: String(entry.savedAt || entry.saved_at || "近期").trim(),
    });
  }
  return out.slice(0, PREVENTION_LIST_LIMIT);
}

function parseRepairRecords(raw: Array<Record<string, unknown> | string> | undefined): RepairRecord[] {
  if (!Array.isArray(raw)) return [];
  const out: RepairRecord[] = [];
  for (let i = 0; i < raw.length; i += 1) {
    const entry = raw[i];
    if (!entry || typeof entry !== "object") continue;
    if (entry.source === "web_cooling") continue;
    const step1 = String(entry.step1_ack || entry.step1Ack || "").trim();
    const step2 = String(entry.step2_separate || entry.step2Separate || "").trim();
    const step3 = String(entry.step3_next || entry.step3Next || "").trim();
    const fullPhrase = String(entry.full_phrase || entry.fullPhrase || entry.kind_reply || "").trim();
    if (!step1 && !fullPhrase) continue;
    const rawTags = entry.warmth_tags || entry.warmthTags;
    out.push({
      ...entry,
      id: String(entry.id || `rep-c-${i}`).trim(),
      kind: String(entry.kind || "conflict_repair"),
      source: typeof entry.source === "string" ? entry.source : "web_repair",
      stage: typeof entry.stage === "string" ? entry.stage : "all",
      temp: parseOptionalScore(entry.temp),
      step1_ack: step1,
      step2_separate: step2,
      step3_next: step3,
      full_phrase: fullPhrase || [step1, step2, step3].filter(Boolean).join(" "),
      warmth_tags: Array.isArray(rawTags)
        ? rawTags.filter((t): t is string => typeof t === "string" && Boolean(t.trim())).slice(0, 8)
        : [],
      warmth_note: String(entry.warmth_note || entry.warmthNote || "").trim().slice(0, 140),
      savedAt: String(entry.savedAt || entry.saved_at || "近期").trim(),
    });
  }
  return out.slice(0, WORKSHOP_LIST_LIMIT);
}

function parseIfThenAnchors(raw: Array<Record<string, unknown> | string> | undefined): IfThenAnchorRecord[] {
  if (!Array.isArray(raw)) return [];
  const out: IfThenAnchorRecord[] = [];
  for (let i = 0; i < raw.length; i += 1) {
    const entry = raw[i];
    if (typeof entry === "string") {
      const action = entry.trim();
      if (!action) continue;
      out.push({
        id: `anc-str-${i}`,
        trigger: "",
        action: action.slice(0, 160),
        review_status: "",
        savedAt: "近期",
      });
      continue;
    }
    if (!entry || typeof entry !== "object") continue;
    const trigger = String(entry.trigger || "").trim();
    const action = String(entry.action || "").trim();
    if (!trigger && !action) continue;
    const rs = String(entry.review_status || "").trim();
    out.push({
      ...entry,
      id: String(entry.id || `anc-c-${i}`).trim(),
      trigger: trigger.slice(0, 140),
      action: action.slice(0, 160),
      plan_b: String(entry.plan_b || entry.planB || "").trim().slice(0, 140),
      cadence: String(entry.cadence || "").trim().slice(0, 40),
      review_status: VALID_ANCHOR_REVIEW_STATUSES.has(rs)
        ? (rs as "" | "worked" | "adjusted" | "not_triggered")
        : "",
      source: String(entry.source || "").trim().slice(0, 40),
      role: String(entry.role || "").trim().slice(0, 32),
      day_label: String(entry.day_label || entry.dayLabel || "").trim().slice(0, 32),
      savedAt: String(entry.savedAt || entry.saved_at || "近期").trim(),
    });
  }
  return out.slice(0, ANCHOR_LIST_LIMIT);
}

function parseEffectivePhrases(raw: Array<Record<string, unknown> | string> | undefined): EffectivePhraseRecord[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: EffectivePhraseRecord[] = [];
  for (let i = 0; i < raw.length; i += 1) {
    const entry = raw[i];
    if (typeof entry === "string") {
      const text = normalizePhraseText(entry);
      if (!text || seen.has(text)) continue;
      seen.add(text);
      out.push({
        id: `ep-str-${i}`,
        scene: "亲子沟通",
        text: text.slice(0, 160),
        savedAt: "近期",
      });
      continue;
    }
    if (!entry || typeof entry !== "object") continue;
    const text = normalizePhraseText(entry.text || entry.better_phrase || "");
    if (!text || seen.has(text)) continue;
    seen.add(text);
    out.push({
      ...entry,
      id: String(entry.id || `ep-c-${i}`).trim(),
      scene: normalizePhraseSceneLabel(String(entry.scene || "亲子沟通")),
      text: text.slice(0, 160),
      raw_phrase: normalizePhraseText(entry.raw_phrase || entry.rawPhrase || "").slice(0, 120),
      source: String(entry.source || "").trim().slice(0, 40),
      savedAt: String(entry.savedAt || entry.saved_at || "近期").trim(),
    });
  }
  return out.slice(0, PHRASE_LIST_LIMIT);
}

function weightsToSlices(weights: Record<string, number> | undefined, currentSlices: PieSlice[], prefix: string): PieSlice[] | null {
  const entries = Object.entries(weights || {}).filter(([label, pct]) => label.trim() && Number(pct) > 0);
  if (!entries.length) return null;
  const slices = entries.map(([label, pct], index) => {
    const existing = currentSlices.find((slice) => slice.label === label);
    return {
      id: existing ? existing.id : `${prefix}-${index}-${label}`,
      label,
      pct: Number(pct),
      color: existing ? existing.color : PIE_SLICE_PALETTE[index % PIE_SLICE_PALETTE.length],
    };
  });
  return rebalanceSlices(slices);
}

function slicesToWeights(slices: PieSlice[]): Record<string, number> {
  const map: Record<string, number> = {};
  for (const slice of slices) {
    const key = slice.label.trim();
    if (key) map[key] = clamp(slice.pct, 0, 100);
  }
  return map;
}

export function buildCloudState(local: WorkshopLocalState, base: PerfectionismCloudState | null): PerfectionismCloudState {
  const prev = sanitizeCloudState(base);
  const nowSlices = Array.isArray(local.nowSlices) ? local.nowSlices : [];
  const easeSlices = Array.isArray(local.easeSlices) ? local.easeSlices : [];
  const pieSnapshots = Array.isArray(local.pieSnapshots) ? local.pieSnapshots : [];
  const refereeRewrites = Array.isArray(local.refereeRewrites) ? local.refereeRewrites : [];
  const experimentRecords = Array.isArray(local.experimentRecords) ? local.experimentRecords : [];
  const coolDownNotes = Array.isArray(local.coolDownNotes) ? local.coolDownNotes : [];
  const customSwaps = Array.isArray(local.customSwaps) ? local.customSwaps : [];
  const tonightPhrases = Array.isArray(local.tonightPhrases) ? local.tonightPhrases : [];

  const valueWeights = slicesToWeights(nowSlices);
  const desiredWeights = local.easeEdited ? slicesToWeights(easeSlices) : prev.desired_value_weights;

  const judgeScales: Record<string, number> = {
    ...prev.judge_scales,
    volume: clamp(local.refereeVolume ?? 4, 0, 10),
    worry_before: clamp(local.worryScale ?? 7, 0, 10),
    cooling_temp: clamp(local.upTemp ?? prev.judge_scales?.cooling_temp ?? 6, 0, 10),
  };
  if (local.actualScale !== null && local.actualScale !== undefined) {
    judgeScales.worry_after = clamp(local.actualScale, 0, 10);
  } else {
    delete judgeScales.worry_after;
  }

  const normalizedPhrases = tonightPhrases
    .map((p) => normalizePhraseText(p))
    .filter(Boolean)
    .slice(0, PHRASE_LIST_LIMIT);

  const keptRepairObjects = (prev.repair_records || []).filter((item) => typeof item !== "string");
  const serializedRepairs: Array<Record<string, unknown>> = (Array.isArray(local.repairRecords) ? local.repairRecords : [])
    .slice(0, WORKSHOP_LIST_LIMIT)
    .map((rec) => {
      const stamp = rec.savedAt || rec.saved_at || nowIsoStamp();
      return stripUndefinedFields({
        ...rec,
        id: rec.id,
        kind: rec.kind || "conflict_repair",
        source: rec.source || "web_repair",
        stage: rec.stage || "all",
        temp: rec.temp === null || rec.temp === undefined ? null : clamp(rec.temp, 0, 10),
        step1_ack: String(rec.step1_ack || "").slice(0, 160),
        step2_separate: String(rec.step2_separate || "").slice(0, 160),
        step3_next: String(rec.step3_next || "").slice(0, 160),
        full_phrase: String(rec.full_phrase || "").slice(0, 360),
        warmth_tags: Array.isArray(rec.warmth_tags) ? rec.warmth_tags.slice(0, 8) : [],
        warmth_note: String(rec.warmth_note || "").slice(0, 140),
        savedAt: stamp,
        saved_at: String(rec.saved_at || stamp),
      });
    });
  // 工坊 4 降温记录仅写 cool_down_notes，不再镜像写入 repair_records；兼容保留历史旧记录。
  const mergedRepairs = mergeList<Record<string, unknown> | string>(
    serializedRepairs,
    keptRepairObjects,
    WORKSHOP_LIST_LIMIT,
  );

  // 完整保留小程序写入的额外属性；未提交草稿仅在有输入时以 is_draft=true 的显式 web-draft 条目同步，
  // 后端 deep_report_service._is_workshop_draft 与前端 parseExperimentRecords 均显式忽略草稿条目，避免污染有效统计。
  const keptPrevExperiments = (prev.imperfection_list || []).filter((item) => {
    if (typeof item === "string") return true;
    return Boolean(item && item.id !== "web-draft" && item.source !== "web_draft");
  });
  const serializedExperiments: Array<Record<string, unknown>> = experimentRecords
    .filter((rec) => rec && rec.id !== "web-draft" && rec.source !== "web_draft")
    .slice(0, WORKSHOP_LIST_LIMIT)
    .map((rec) => {
      const stamp = rec.savedAt || rec.saved_at || nowIsoStamp();
      const baseFields: Record<string, unknown> = {
        ...rec,
        id: rec.id,
        source: rec.source || "web",
        exp_id: rec.exp_id,
        label: String(rec.label || "").slice(0, 60),
        worry: String(rec.worry || "").slice(0, 120),
        actual: String(rec.actual || "").slice(0, 120),
        worry_scale: clamp(rec.worry_scale, 0, 10),
        actual_scale: rec.actual_scale === null ? null : clamp(rec.actual_scale, 0, 10),
        note: String(rec.note || "").slice(0, 120),
        savedAt: stamp,
        saved_at: String(rec.saved_at || stamp),
      };
      if (rec.actual_scale !== null && rec.actual_scale !== undefined) {
        if ("actualSeverity" in rec) baseFields.actualSeverity = clamp(rec.actual_scale, 0, 10);
        if ("afterRecorded" in rec) baseFields.afterRecorded = true;
      }
      return stripUndefinedFields(baseFields);
    });
  const draftWorry = String(local.worryText || "").trim().slice(0, 120);
  const draftActual = String(local.actualText || "").trim().slice(0, 120);
  const draftEntries: Array<Record<string, unknown>> =
    draftWorry || draftActual
      ? [
          {
            id: "web-draft",
            source: "web_draft",
            is_draft: true,
            exp_id: String(local.expId || "").slice(0, 40),
            worry: draftWorry,
            actual: draftActual,
          },
        ]
      : [];
  const mergedExperiments = mergeList<Record<string, unknown> | string>(
    [...draftEntries, ...serializedExperiments],
    keptPrevExperiments,
    WORKSHOP_LIST_LIMIT,
  );

  const serializedPieSnapshots = pieSnapshots.slice(0, WORKSHOP_LIST_LIMIT).map((snap) => {
    const rawSnap = snap as unknown as Record<string, unknown>;
    const stamp = snap.savedAt || String(rawSnap.saved_at || "") || nowIsoStamp();
    return stripUndefinedFields({
      ...rawSnap,
      id: snap.id,
      savedAt: stamp,
      saved_at: String(rawSnap.saved_at || stamp),
      modeLabel: snap.modeLabel,
      summary: String(snap.summary || "").slice(0, 160),
      note: String(snap.note || "").slice(0, 140),
    });
  });

  const serializedRefereeRewrites = refereeRewrites.slice(0, WORKSHOP_LIST_LIMIT).map((rec) => {
    const stamp = rec.savedAt || rec.saved_at || nowIsoStamp();
    return stripUndefinedFields({
      ...rec,
      id: rec.id,
      quote: String(rec.quote || "").slice(0, 120),
      volume: clamp(rec.volume, 0, 10),
      reply: String(rec.reply || "").slice(0, 160),
      note: String(rec.note || "").slice(0, 120),
      savedAt: stamp,
      saved_at: String(rec.saved_at || stamp),
    });
  });

  const serializedCoolDownNotes = coolDownNotes.slice(0, WORKSHOP_LIST_LIMIT).map((rec) => {
    const stamp = rec.savedAt || rec.saved_at || nowIsoStamp();
    return stripUndefinedFields({
      ...rec,
      id: rec.id,
      temp: clamp(rec.temp, 0, 10),
      body_parts: (Array.isArray(rec.body_parts) ? rec.body_parts : []).slice(0, 8),
      friend_text: String(rec.friend_text || "").slice(0, 140),
      self_notice: String(rec.self_notice || "").slice(0, 140),
      self_common: String(rec.self_common || "").slice(0, 140),
      self_kind: String(rec.self_kind || "").slice(0, 160),
      note: String(rec.note || "").slice(0, 120),
      savedAt: stamp,
      saved_at: String(rec.saved_at || stamp),
    });
  });

  const next: PerfectionismCloudState = {
    ...prev,
    value_weights: valueWeights,
    judge_scales: judgeScales,
    imperfection_list: mergedExperiments,
    repair_records: mergedRepairs,
    self_check_grid: { ...prev.self_check_grid },
    pie_snapshots: mergeList(serializedPieSnapshots, prev.pie_snapshots || [], WORKSHOP_LIST_LIMIT),
    custom_swaps: customSwaps.slice(0, WORKSHOP_LIST_LIMIT).map((swap) => {
      const rawSwap = swap as unknown as Record<string, unknown>;
      return stripUndefinedFields({
        ...rawSwap,
        id: swap.id,
        scene: normalizePhraseSceneLabel(swap.scene),
        raw_phrase: normalizePhraseText(swap.raw_phrase).slice(0, 120),
        child_reaction: String(swap.child_reaction || "").slice(0, 120),
        better_phrase: normalizePhraseText(swap.better_phrase).slice(0, 160),
      });
    }),
    tonight_phrases: normalizedPhrases,
    referee_rewrites: mergeList(serializedRefereeRewrites, prev.referee_rewrites || [], WORKSHOP_LIST_LIMIT),
    cool_down_notes: mergeList(serializedCoolDownNotes, prev.cool_down_notes || [], WORKSHOP_LIST_LIMIT),
  };

  if (local.ruleRewrites !== undefined) {
    const serializedRules = local.ruleRewrites.map((item) => {
      const stamp = item.savedAt || item.saved_at || nowIsoStamp();
      return stripUndefinedFields({ ...item, savedAt: stamp, saved_at: String(item.saved_at || stamp) });
    });
    next.rule_rewrites = mergeList(serializedRules, prev.rule_rewrites || [], WORKSHOP_LIST_LIMIT);
  }
  if (local.bedtimeClosures !== undefined) {
    const serializedBedtime = local.bedtimeClosures.map((item) => {
      const stamp = item.savedAt || item.saved_at || nowIsoStamp();
      return stripUndefinedFields({ ...item, savedAt: stamp, saved_at: String(item.saved_at || stamp) });
    });
    next.bedtime_closures = mergeList(serializedBedtime, prev.bedtime_closures || [], WORKSHOP_LIST_LIMIT);
  }
  if (local.preventionNotes !== undefined) {
    const serializedPrevention = local.preventionNotes.map((item) => {
      const stamp = item.savedAt || item.saved_at || nowIsoStamp();
      return stripUndefinedFields({ ...item, savedAt: stamp, saved_at: String(item.saved_at || stamp) });
    });
    next.prevention_notes = mergeList(serializedPrevention, prev.prevention_notes || [], PREVENTION_LIST_LIMIT);
  }
  if (local.ifThenAnchors !== undefined) {
    const serializedAnchors = local.ifThenAnchors.map((item) => {
      const stamp = item.savedAt || item.saved_at || nowIsoStamp();
      return stripUndefinedFields({ ...item, savedAt: stamp, saved_at: String(item.saved_at || stamp) });
    });
    next.if_then_anchors = mergeList(serializedAnchors, prev.if_then_anchors || [], ANCHOR_LIST_LIMIT);
  }
  if (local.effectivePhrases !== undefined) {
    next.effective_phrases = local.effectivePhrases
      .slice(0, PHRASE_LIST_LIMIT)
      .map((item) => {
        const stamp = item.savedAt || item.saved_at || nowIsoStamp();
        return stripUndefinedFields({
          ...item,
          id: item.id,
          scene: normalizePhraseSceneLabel(item.scene),
          text: normalizePhraseText(item.text).slice(0, 160),
          raw_phrase: normalizePhraseText(item.raw_phrase || "").slice(0, 120),
          source: String(item.source || "").slice(0, 40),
          savedAt: stamp,
          saved_at: String(item.saved_at || stamp),
        });
      });
  }
  if (local.workshopMastery !== undefined || prev.workshop_mastery !== undefined) {
    const mergedMastery = mergeWorkshopMastery(prev.workshop_mastery, local.workshopMastery);
    if (Object.keys(mergedMastery).length > 0) {
      next.workshop_mastery = mergedMastery;
    }
  }

  if (desiredWeights && Object.keys(desiredWeights).length > 0) {
    next.desired_value_weights = desiredWeights;
  }

  return sanitizeCloudState(next);
}

export function patchFromCloud(state: PerfectionismCloudState, currentSlices: PieSlice[]): WorkshopCloudPatch {
  const clean = sanitizeCloudState(state);
  const patch: WorkshopCloudPatch = {};
  const nowParsed = weightsToSlices(clean.value_weights, currentSlices, "cloud-now");
  if (nowParsed) patch.nowSlices = nowParsed;
  const easeParsed = weightsToSlices(clean.desired_value_weights, nowParsed || currentSlices, "cloud-ease");
  if (easeParsed) {
    patch.easeSlices = easeParsed;
    patch.easeEdited = true;
  }
  const scales = clean.judge_scales || {};
  if (typeof scales.volume === "number") patch.refereeVolume = clamp(scales.volume, 0, 10);
  if (typeof scales.worry_before === "number") patch.worryScale = clamp(scales.worry_before, 0, 10);
  if (typeof scales.worry_after === "number") patch.actualScale = clamp(scales.worry_after, 0, 10);
  if (typeof scales.cooling_temp === "number") patch.upTemp = clamp(scales.cooling_temp, 0, 10);

  if (clean.pie_snapshots !== undefined) {
    patch.pieSnapshots = parsePieSnapshots(clean.pie_snapshots);
  }
  if (clean.imperfection_list.length > 0) {
    const draftItem = clean.imperfection_list.find(
      (item): item is Record<string, unknown> =>
        Boolean(item && typeof item === "object" && (item.id === "web-draft" || item.source === "web_draft")),
    );
    if (draftItem) {
      if (typeof draftItem.exp_id === "string" && draftItem.exp_id.trim()) {
        patch.expId = draftItem.exp_id.trim();
      }
      if (typeof draftItem.worry === "string") {
        patch.worryText = draftItem.worry;
      }
      if (typeof draftItem.actual === "string") {
        patch.actualText = draftItem.actual;
      }
    }
    patch.experimentRecords = parseExperimentRecords(clean.imperfection_list);
  }
  if (clean.referee_rewrites !== undefined) {
    patch.refereeRewrites = parseRefereeRewrites(clean.referee_rewrites);
  }
  if (clean.cool_down_notes !== undefined) {
    patch.coolDownNotes = parseCoolDownNotes(clean.cool_down_notes);
  }
  if (clean.custom_swaps !== undefined) {
    patch.customSwaps = parseCustomSwaps(clean.custom_swaps);
  }
  const phrases = extractTonightPhrases(clean);
  if (clean.tonight_phrases !== undefined || phrases.length > 0) {
    patch.tonightPhrases = phrases;
  }
  if (clean.rule_rewrites !== undefined) {
    patch.ruleRewrites = parseRuleRewrites(clean.rule_rewrites);
  }
  if (clean.bedtime_closures !== undefined) {
    patch.bedtimeClosures = parseBedtimeClosures(clean.bedtime_closures);
  }
  if (clean.prevention_notes !== undefined) {
    patch.preventionNotes = parsePreventionNotes(clean.prevention_notes);
  }
  if (clean.repair_records !== undefined) {
    patch.repairRecords = parseRepairRecords(clean.repair_records);
  }
  if (clean.if_then_anchors !== undefined) {
    patch.ifThenAnchors = parseIfThenAnchors(clean.if_then_anchors);
  }
  if (clean.effective_phrases !== undefined) {
    patch.effectivePhrases = parseEffectivePhrases(clean.effective_phrases);
  }
  if (clean.workshop_mastery !== undefined) {
    patch.workshopMastery = mergeWorkshopMastery(clean.workshop_mastery, null);
  }
  return patch;
}

const MERGE_LIST_FIELDS = [
  "imperfection_list",
  "repair_records",
  "pie_snapshots",
  "custom_swaps",
  "tonight_phrases",
  "referee_rewrites",
  "cool_down_notes",
  "rule_rewrites",
  "bedtime_closures",
  "prevention_notes",
  "self_check_history",
  "if_then_anchors",
  "effective_phrases",
  "custom_scenes",
  "saved_knowledge_card_ids",
  "read_knowledge_card_ids",
] as const;

type MergeListField = (typeof MERGE_LIST_FIELDS)[number];

export function createMergeIdempotencyKey(prefix = "web-pf"): string {
  try {
    if (
      typeof window !== "undefined" &&
      window.crypto &&
      typeof window.crypto.randomUUID === "function"
    ) {
      return `${prefix}-${window.crypto.randomUUID()}`;
    }
  } catch {
    // Fallback to timestamp + random suffix.
  }
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export function isValidMergeId(value: unknown): value is string | number {
  return (
    (typeof value === "string" && value.trim().length > 0) ||
    (typeof value === "number" && Number.isSafeInteger(value))
  );
}

function sortCanonicalValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(sortCanonicalValue);
  }
  if (isPlainRecord(value)) {
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(value).sort()) {
      const v = value[key];
      if (v !== undefined) sorted[key] = sortCanonicalValue(v);
    }
    return sorted;
  }
  return value;
}

export function canonicalJson(value: unknown): string {
  return JSON.stringify(sortCanonicalValue(value));
}

function isValidWeightMapForMerge(raw: unknown): raw is Record<string, number> {
  if (!isPlainRecord(raw)) return false;
  const entries = Object.entries(raw);
  if (entries.length === 0) return false;
  let sum = 0;
  for (const [key, val] of entries) {
    if (!key.trim() || typeof val !== "number" || !Number.isFinite(val) || val < 0 || val > 100) {
      return false;
    }
    sum += val;
  }
  return Math.abs(sum - 100) <= 1e-6;
}

function getErrorStatus(error: unknown): number {
  if (error instanceof DomainApiError) return error.status;
  if (error && typeof error === "object") {
    const rec = error as { status?: unknown; statusCode?: unknown };
    if (typeof rec.status === "number") return rec.status;
    if (typeof rec.statusCode === "number") return rec.statusCode;
  }
  return 0;
}

function getErrorCode(error: unknown): string {
  if (error instanceof DomainApiError) return String(error.code || "");
  if (error && typeof error === "object") {
    const rec = error as { code?: unknown };
    if (typeof rec.code === "string") return rec.code;
  }
  return "";
}

export function isStateBudgetExceededError(error: unknown): boolean {
  const status = getErrorStatus(error);
  const code = getErrorCode(error);
  return status === 413 || code === "state_budget_exceeded" || code === "payload_too_large";
}

export function isLegacyMergeFallbackError(error: unknown): boolean {
  const status = getErrorStatus(error);
  return status === 404 || status === 405;
}

export function isIdempotencyConflictError(error: unknown): boolean {
  return getErrorStatus(error) === 409 && getErrorCode(error) === "idempotency_conflict";
}

export function isVersionConflictError(error: unknown): boolean {
  return getErrorStatus(error) === 409 && getErrorCode(error) !== "idempotency_conflict";
}

export function isTransientBusyError(error: unknown): boolean {
  return getErrorStatus(error) === 503 && getErrorCode(error) === "state_busy";
}

function extractConflictSnapshotFromError(error: unknown): PerfectionismSnapshot | null {
  if (!isVersionConflictError(error)) return null;
  const details =
    error instanceof DomainApiError
      ? (error.details as Partial<PerfectionismSnapshot> | undefined)
      : error && typeof error === "object"
        ? ((error as { details?: Partial<PerfectionismSnapshot> }).details)
        : undefined;
  if (details && details.state && typeof details.version === "number") {
    return { state: sanitizeCloudState(details.state), version: details.version };
  }
  return null;
}

function cleanListOps(ops: PerfectionismListPatchOps | undefined): PerfectionismListPatchOps | null {
  if (!ops) return null;
  const out: PerfectionismListPatchOps = {};
  const upsertIds = new Set<string | number>();
  if (Array.isArray(ops.upsert) && ops.upsert.length > 0) {
    const deduped: Array<Record<string, unknown> & { id: string | number }> = [];
    for (const item of ops.upsert) {
      if (!isPlainRecord(item) || !isValidMergeId(item.id) || upsertIds.has(item.id)) continue;
      upsertIds.add(item.id);
      deduped.push(stripUndefinedFields(item) as Record<string, unknown> & { id: string | number });
    }
    if (deduped.length > 0) out.upsert = deduped;
  }
  if (Array.isArray(ops.remove_ids) && ops.remove_ids.length > 0) {
    const seenRem = new Set<string | number>();
    const rem: Array<string | number> = [];
    for (const id of ops.remove_ids) {
      if (!isValidMergeId(id) || upsertIds.has(id) || seenRem.has(id)) continue;
      seenRem.add(id);
      rem.push(id);
    }
    if (rem.length > 0) out.remove_ids = rem;
  }
  const addTokens = new Set<string>();
  if (Array.isArray(ops.add) && ops.add.length > 0) {
    const adds: Array<Record<string, unknown> | string> = [];
    for (const item of ops.add) {
      const valid =
        typeof item === "string"
          ? item.trim().length > 0
          : isPlainRecord(item) && !("id" in item);
      if (!valid) continue;
      const cleanItem = isPlainRecord(item) ? stripUndefinedFields(item) : item;
      const token = canonicalJson(cleanItem);
      if (addTokens.has(token)) continue;
      addTokens.add(token);
      adds.push(cleanItem);
    }
    if (adds.length > 0) out.add = adds;
  }
  if (Array.isArray(ops.remove) && ops.remove.length > 0) {
    const seenRemPlain = new Set<string>();
    const rems: Array<Record<string, unknown> | string> = [];
    for (const item of ops.remove) {
      const valid =
        typeof item === "string" || (isPlainRecord(item) && !("id" in item));
      if (!valid) continue;
      const cleanItem = isPlainRecord(item) ? stripUndefinedFields(item) : item;
      const token = canonicalJson(cleanItem);
      if (addTokens.has(token) || seenRemPlain.has(token)) continue;
      seenRemPlain.add(token);
      rems.push(cleanItem);
    }
    if (rems.length > 0) out.remove = rems;
  }
  return Object.keys(out).length > 0 ? out : null;
}

function diffListField(
  baseList: ReadonlyArray<unknown> | undefined,
  nextList: ReadonlyArray<unknown> | undefined,
  allowRemovals: boolean,
): PerfectionismListPatchOps | null {
  const baseArr = Array.isArray(baseList) ? baseList : [];
  const nextArr = Array.isArray(nextList) ? nextList : [];

  const baseById = new Map<string | number, Record<string, unknown>>();
  const basePlain = new Map<string, Record<string, unknown> | string>();
  for (const item of baseArr) {
    if (isPlainRecord(item)) {
      if (isValidMergeId(item.id)) {
        if (!baseById.has(item.id)) baseById.set(item.id, stripUndefinedFields(item));
      } else if (!("id" in item)) {
        const clean = stripUndefinedFields(item);
        const tok = canonicalJson(clean);
        if (!basePlain.has(tok)) basePlain.set(tok, clean);
      }
    } else if (typeof item === "string") {
      const tok = canonicalJson(item);
      if (!basePlain.has(tok)) basePlain.set(tok, item);
    }
  }

  const nextById = new Map<string | number, Record<string, unknown> & { id: string | number }>();
  const nextPlain = new Map<string, Record<string, unknown> | string>();
  for (const item of nextArr) {
    if (isPlainRecord(item)) {
      if (isValidMergeId(item.id)) {
        if (!nextById.has(item.id)) {
          nextById.set(item.id, stripUndefinedFields(item) as Record<string, unknown> & { id: string | number });
        }
      } else if (!("id" in item)) {
        const clean = stripUndefinedFields(item);
        const tok = canonicalJson(clean);
        if (!nextPlain.has(tok)) nextPlain.set(tok, clean);
      }
    } else if (typeof item === "string" && item.trim()) {
      const tok = canonicalJson(item);
      if (!nextPlain.has(tok)) nextPlain.set(tok, item);
    }
  }

  const upsert: Array<Record<string, unknown> & { id: string | number }> = [];
  const removeIds: Array<string | number> = [];
  const add: Array<Record<string, unknown> | string> = [];
  const remove: Array<Record<string, unknown> | string> = [];

  for (const [id, nextItem] of nextById.entries()) {
    const prevItem = baseById.get(id);
    if (!prevItem || canonicalJson(prevItem) !== canonicalJson(nextItem)) {
      upsert.push(nextItem);
    }
  }
  if (allowRemovals) {
    for (const id of baseById.keys()) {
      if (!nextById.has(id)) removeIds.push(id);
    }
  }
  for (const [tok, item] of nextPlain.entries()) {
    if (!basePlain.has(tok)) add.push(item);
  }
  if (allowRemovals) {
    for (const [tok, item] of basePlain.entries()) {
      if (!nextPlain.has(tok)) remove.push(item);
    }
  }

  return cleanListOps({
    ...(upsert.length > 0 ? { upsert } : {}),
    ...(removeIds.length > 0 ? { remove_ids: removeIds } : {}),
    ...(add.length > 0 ? { add } : {}),
    ...(remove.length > 0 ? { remove } : {}),
  });
}

export function computePerfectionismMergePayload(
  baseInput: PerfectionismCloudState | null,
  nextInput: PerfectionismCloudState,
  options: { allowRemovals?: boolean | Set<string>; onlyFields?: Set<string> } = {},
): { patch: PerfectionismMergePatch; mastery_deltas: PerfectionismMasteryDeltas; hasChanges: boolean } {
  const base = sanitizeCloudState(baseInput);
  const next = sanitizeCloudState(nextInput);
  const patch: PerfectionismMergePatch = {};
  const masteryDeltas: PerfectionismMasteryDeltas = {};
  const only = options.onlyFields;
  const allowRemovalFor = (field: string): boolean => {
    if (options.allowRemovals === undefined) return true;
    if (typeof options.allowRemovals === "boolean") return options.allowRemovals;
    return options.allowRemovals.has(field);
  };
  const includeField = (field: string): boolean => !only || only.has(field);

  // 1. Weight maps (must sum to 100 when sent)
  for (const weightField of ["value_weights", "desired_value_weights"] as const) {
    if (!includeField(weightField)) continue;
    const nextMap = next[weightField];
    const baseMap = base[weightField];
    if (isValidWeightMapForMerge(nextMap) && canonicalJson(baseMap || {}) !== canonicalJson(nextMap)) {
      patch[weightField] = { ...nextMap };
    }
  }

  // 2. Partial-merge dicts
  if (includeField("judge_scales")) {
    const diffScales: Record<string, number> = {};
    for (const [k, v] of Object.entries(next.judge_scales || {})) {
      if (typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 10 && base.judge_scales?.[k] !== v) {
        diffScales[k] = v;
      }
    }
    if (Object.keys(diffScales).length > 0) patch.judge_scales = diffScales;
  }

  if (includeField("self_check_grid")) {
    const diffGrid: Record<string, boolean> = {};
    for (const [k, v] of Object.entries(next.self_check_grid || {})) {
      if (/^[1-9]$/.test(k) && typeof v === "boolean" && base.self_check_grid?.[k] !== v) {
        diffGrid[k] = v;
      }
    }
    if (Object.keys(diffGrid).length > 0) patch.self_check_grid = diffGrid;
  }

  if (includeField("weekly_plan_anchors") && isPlainRecord(next.weekly_plan_anchors)) {
    const baseWpa = isPlainRecord(base.weekly_plan_anchors) ? base.weekly_plan_anchors : {};
    const diffWpa: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(next.weekly_plan_anchors)) {
      if (v === undefined) continue;
      if (canonicalJson(baseWpa[k]) !== canonicalJson(v)) {
        diffWpa[k] = v;
      }
    }
    if (Object.keys(diffWpa).length > 0) patch.weekly_plan_anchors = diffWpa;
  }

  // 3. Mastery -> additive mastery_deltas + disjoint non-counter fields if changed
  if (includeField("workshop_mastery") && next.workshop_mastery) {
    const baseMastery = base.workshop_mastery || {};
    const absMastery: Record<string, Record<string, number | string>> = {};
    for (const [wKey, nextEntry] of Object.entries(next.workshop_mastery)) {
      if (!wKey.trim() || !isPlainRecord(nextEntry)) continue;
      const prevEntry = isPlainRecord(baseMastery[wKey]) ? baseMastery[wKey] : {};
      const deltaEntry: PerfectionismMasteryDeltaEntry = {};
      const absEntry: Record<string, number | string> = {};
      for (const [mKey, val] of Object.entries(nextEntry)) {
        if (isMasteryCounterKey(mKey)) {
          const prevN = toSafeNonNegInt(prevEntry[mKey]);
          const nextN = toSafeNonNegInt(val);
          if (nextN > prevN) {
            deltaEntry[mKey] = nextN - prevN;
          }
        } else if (mKey === "last_stamp_code" || mKey === "updated_at") {
          if (typeof val === "string" && val.trim() && val.trim() !== String(prevEntry[mKey] || "").trim()) {
            deltaEntry[mKey] = val.trim().slice(0, 64);
          }
        } else if (val !== undefined && val !== prevEntry[mKey]) {
          absEntry[mKey] = val;
        }
      }
      if (Object.keys(deltaEntry).length > 0) {
        masteryDeltas[wKey] = deltaEntry;
      }
      if (Object.keys(absEntry).length > 0) {
        absMastery[wKey] = absEntry;
      }
    }
    if (Object.keys(absMastery).length > 0) {
      patch.workshop_mastery = absMastery;
    }
  }

  // 4. All 16 list fields
  for (const field of MERGE_LIST_FIELDS) {
    if (!includeField(field)) continue;
    const ops = diffListField(
      base[field] as ReadonlyArray<unknown> | undefined,
      next[field] as ReadonlyArray<unknown> | undefined,
      allowRemovalFor(field),
    );
    if (ops) {
      (patch as Record<string, unknown>)[field] = ops;
    }
  }

  const hasChanges = Object.keys(patch).length > 0 || Object.keys(masteryDeltas).length > 0;
  return { patch, mastery_deltas: masteryDeltas, hasChanges };
}

export function rebaseMergePatchForServer(
  serverStateInput: PerfectionismCloudState,
  rawPatch?: PerfectionismMergePatch,
  rawDeltas?: PerfectionismMasteryDeltas,
): { patch: PerfectionismMergePatch; mastery_deltas: PerfectionismMasteryDeltas; hasChanges: boolean } {
  const server = sanitizeCloudState(serverStateInput);
  const patch: PerfectionismMergePatch = {};
  const masteryDeltas: PerfectionismMasteryDeltas = {};

  if (rawPatch) {
    for (const weightField of ["value_weights", "desired_value_weights"] as const) {
      const nextMap = rawPatch[weightField];
      if (isValidWeightMapForMerge(nextMap) && canonicalJson(server[weightField] || {}) !== canonicalJson(nextMap)) {
        patch[weightField] = { ...nextMap };
      }
    }
    if (rawPatch.judge_scales && isPlainRecord(rawPatch.judge_scales)) {
      const diff: Record<string, number> = {};
      for (const [k, v] of Object.entries(rawPatch.judge_scales)) {
        if (typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 10 && server.judge_scales?.[k] !== v) {
          diff[k] = v;
        }
      }
      if (Object.keys(diff).length > 0) patch.judge_scales = diff;
    }
    if (rawPatch.self_check_grid && isPlainRecord(rawPatch.self_check_grid)) {
      const diff: Record<string, boolean> = {};
      for (const [k, v] of Object.entries(rawPatch.self_check_grid)) {
        if (/^[1-9]$/.test(k) && typeof v === "boolean" && server.self_check_grid?.[k] !== v) {
          diff[k] = v;
        }
      }
      if (Object.keys(diff).length > 0) patch.self_check_grid = diff;
    }
    if (rawPatch.weekly_plan_anchors && isPlainRecord(rawPatch.weekly_plan_anchors)) {
      const serverWpa = isPlainRecord(server.weekly_plan_anchors) ? server.weekly_plan_anchors : {};
      const diff: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(rawPatch.weekly_plan_anchors)) {
        if (v !== undefined && canonicalJson(serverWpa[k]) !== canonicalJson(v)) {
          diff[k] = v;
        }
      }
      if (Object.keys(diff).length > 0) patch.weekly_plan_anchors = diff;
    }
    for (const field of MERGE_LIST_FIELDS) {
      const ops = rawPatch[field as MergeListField] as PerfectionismListPatchOps | undefined;
      if (!ops) continue;
      const serverList = Array.isArray(server[field]) ? (server[field] as unknown[]) : [];
      const serverIds = new Set<string | number>();
      const serverPlain = new Set<string>();
      for (const item of serverList) {
        if (isPlainRecord(item) && isValidMergeId(item.id)) {
          serverIds.add(item.id);
        } else if (typeof item === "string" || (isPlainRecord(item) && !("id" in item))) {
          serverPlain.add(canonicalJson(isPlainRecord(item) ? stripUndefinedFields(item) : item));
        }
      }
      const nextOps = cleanListOps({
        ...(ops.upsert ? { upsert: ops.upsert } : {}),
        ...(ops.remove_ids ? { remove_ids: ops.remove_ids.filter((id) => serverIds.has(id)) } : {}),
        ...(ops.add
          ? {
              add: ops.add.filter((item) => {
                const tok = canonicalJson(isPlainRecord(item) ? stripUndefinedFields(item) : item);
                return !serverPlain.has(tok);
              }),
            }
          : {}),
        ...(ops.remove
          ? {
              remove: ops.remove.filter((item) => {
                const tok = canonicalJson(isPlainRecord(item) ? stripUndefinedFields(item) : item);
                return serverPlain.has(tok);
              }),
            }
          : {}),
      });
      if (nextOps) {
        (patch as Record<string, unknown>)[field] = nextOps;
      }
    }
  }

  if (rawDeltas && isPlainRecord(rawDeltas)) {
    for (const [wKey, entry] of Object.entries(rawDeltas)) {
      if (!wKey.trim() || !isPlainRecord(entry)) continue;
      const cleanEntry: PerfectionismMasteryDeltaEntry = {};
      for (const [mKey, val] of Object.entries(entry)) {
        if (isMasteryCounterKey(mKey)) {
          const n = toSafeNonNegInt(val);
          if (n > 0) cleanEntry[mKey] = n;
        } else if ((mKey === "last_stamp_code" || mKey === "updated_at") && typeof val === "string" && val.trim()) {
          cleanEntry[mKey] = val.trim().slice(0, 64);
        }
      }
      if (Object.keys(cleanEntry).length > 0) masteryDeltas[wKey] = cleanEntry;
    }
  }

  if (rawPatch?.workshop_mastery && isPlainRecord(rawPatch.workshop_mastery)) {
    const serverMastery = server.workshop_mastery || {};
    const absMastery: Record<string, Record<string, number | string>> = {};
    for (const [wKey, entry] of Object.entries(rawPatch.workshop_mastery)) {
      if (!wKey.trim() || !isPlainRecord(entry)) continue;
      const sEntry = isPlainRecord(serverMastery[wKey]) ? serverMastery[wKey] : {};
      const deltaKeys = new Set(Object.keys(masteryDeltas[wKey] || {}));
      const cleanEntry: Record<string, number | string> = {};
      for (const [mKey, val] of Object.entries(entry)) {
        if (deltaKeys.has(mKey)) continue;
        if (val !== undefined && val !== sEntry[mKey]) cleanEntry[mKey] = val;
      }
      if (Object.keys(cleanEntry).length > 0) absMastery[wKey] = cleanEntry;
    }
    if (Object.keys(absMastery).length > 0) patch.workshop_mastery = absMastery;
  }

  const hasChanges = Object.keys(patch).length > 0 || Object.keys(masteryDeltas).length > 0;
  return { patch, mastery_deltas: masteryDeltas, hasChanges };
}

function applyListPatchOpsLocally(
  current: ReadonlyArray<unknown> | undefined,
  ops: PerfectionismListPatchOps,
): Array<Record<string, unknown> | string> {
  const baseArr = Array.isArray(current) ? current : [];
  const updates = new Map<string | number, Record<string, unknown> | null>();
  for (const item of ops.upsert || []) {
    if (isPlainRecord(item) && isValidMergeId(item.id)) {
      updates.set(item.id, stripUndefinedFields(item));
    }
  }
  for (const id of ops.remove_ids || []) {
    if (isValidMergeId(id) && !updates.has(id)) {
      updates.set(id, null);
    }
  }
  const removePlain = new Set<string>();
  for (const item of ops.remove || []) {
    removePlain.add(canonicalJson(isPlainRecord(item) ? stripUndefinedFields(item) : item));
  }
  const addPlain = new Map<string, Record<string, unknown> | string>();
  for (const item of ops.add || []) {
    const clean = isPlainRecord(item) ? stripUndefinedFields(item) : item;
    const tok = canonicalJson(clean);
    if (!removePlain.has(tok) && !addPlain.has(tok)) addPlain.set(tok, clean);
  }

  const result: Array<Record<string, unknown> | string> = [];
  const seenIds = new Set<string | number>();
  for (const old of baseArr) {
    if (isPlainRecord(old) && isValidMergeId(old.id) && updates.has(old.id)) {
      if (seenIds.has(old.id)) continue;
      seenIds.add(old.id);
      const upd = updates.get(old.id);
      if (upd !== null && upd !== undefined) {
        result.push({ ...old, ...upd });
      }
      continue;
    }
    if (removePlain.size > 0 || addPlain.size > 0) {
      const tok = canonicalJson(isPlainRecord(old) ? stripUndefinedFields(old) : old);
      if (removePlain.has(tok)) continue;
      addPlain.delete(tok);
    }
    if (typeof old === "string" || isPlainRecord(old)) {
      result.push(old as Record<string, unknown> | string);
    }
  }
  for (const [id, item] of updates.entries()) {
    if (!seenIds.has(id) && item !== null) result.push(item);
  }
  for (const item of addPlain.values()) {
    result.push(item);
  }
  return result;
}

/** 在本机镜像应用后端 PATCH /api/perfectionism/state/merge 语义（因为 200 回执仅含 version 与风险字段）。 */
export function applyMergePatchLocally(
  baseInput: PerfectionismCloudState | null,
  patch?: PerfectionismMergePatch,
  masteryDeltas?: PerfectionismMasteryDeltas,
): PerfectionismCloudState {
  const next: PerfectionismCloudState = { ...sanitizeCloudState(baseInput) };
  if (patch) {
    if (patch.value_weights) next.value_weights = { ...patch.value_weights };
    if (patch.desired_value_weights) next.desired_value_weights = { ...patch.desired_value_weights };
    if (patch.judge_scales) next.judge_scales = { ...next.judge_scales, ...patch.judge_scales };
    if (patch.self_check_grid) next.self_check_grid = { ...next.self_check_grid, ...patch.self_check_grid };
    if (patch.weekly_plan_anchors && isPlainRecord(patch.weekly_plan_anchors)) {
      const prevWpa = isPlainRecord(next.weekly_plan_anchors) ? next.weekly_plan_anchors : {};
      next.weekly_plan_anchors = { ...prevWpa, ...patch.weekly_plan_anchors };
    }
    for (const field of MERGE_LIST_FIELDS) {
      const ops = patch[field as MergeListField] as PerfectionismListPatchOps | undefined;
      if (!ops) continue;
      const mergedList = applyListPatchOpsLocally(
        next[field] as ReadonlyArray<unknown> | undefined,
        ops,
      );
      (next as unknown as Record<string, unknown>)[field] = mergedList;
    }
  }
  if ((patch && patch.workshop_mastery) || masteryDeltas) {
    const mastery: WorkshopMasteryMap = mergeWorkshopMastery(next.workshop_mastery, null);
    if (patch?.workshop_mastery) {
      for (const [wKey, entry] of Object.entries(patch.workshop_mastery)) {
        if (!isPlainRecord(entry)) continue;
        mastery[wKey] = { ...(mastery[wKey] || {}), ...entry };
      }
    }
    if (masteryDeltas) {
      for (const [wKey, entry] of Object.entries(masteryDeltas)) {
        if (!isPlainRecord(entry)) continue;
        const rec: WorkshopMasteryEntry = { ...(mastery[wKey] || {}) };
        for (const [mKey, val] of Object.entries(entry)) {
          if (isMasteryCounterKey(mKey)) {
            rec[mKey] = toSafeNonNegInt(rec[mKey]) + toSafeNonNegInt(val);
          } else if (typeof val === "string" && val.trim()) {
            rec[mKey] = val.trim().slice(0, 64);
          }
        }
        mastery[wKey] = rec;
      }
    }
    next.workshop_mastery = sanitizeWorkshopMastery(mastery);
  }
  return sanitizeCloudState(next);
}

function waitBusyBackoff(ms: number): Promise<void> {
  return new Promise((resolve) => {
    const schedule = typeof setTimeout === "function" ? setTimeout : window.setTimeout.bind(window);
    schedule(resolve, ms);
  });
}

export interface MergeCommitBuildResult {
  patch?: PerfectionismMergePatch;
  mastery_deltas?: PerfectionismMasteryDeltas;
  nextState: PerfectionismCloudState;
  fallbackFullState?: PerfectionismCloudState;
}

/**
 * 统一细粒度云端合并提交器：
 * - 优先走 PATCH /api/perfectionism/state/merge + Idempotency-Key；
 * - 503 state_busy 复用原 Idempotency-Key 重试；
 * - 409 version_conflict 用 details.state 重基并生成新 Idempotency-Key 重试；
 * - 409 idempotency_conflict / 413 state_budget_exceeded / 网络与鉴权错误严禁降级 POST；
 * - 仅在服务端明确返回 404 或 405 时降级旧版 POST /api/perfectionism/state。
 */
export async function commitPerfectionismMerge(options: {
  buildMutation: (base: PerfectionismCloudState) => MergeCommitBuildResult;
  initialBase: PerfectionismCloudState | null;
  initialVersion: number;
  isCurrent: () => boolean;
  keyPrefix?: string;
  maxConflictRetries?: number;
}): Promise<PerfectionismSnapshot> {
  const { buildMutation, isCurrent, keyPrefix = "pf-merge", maxConflictRetries = 3 } = options;
  if (!isCurrent()) throw new Error("Workshop account changed");

  let workingBase = sanitizeCloudState(options.initialBase);
  let workingVersion = Math.max(0, Math.floor(options.initialVersion) || 0);

  const runLegacyPost = async (): Promise<PerfectionismSnapshot> => {
    for (let attempt = 0; attempt <= maxConflictRetries; attempt += 1) {
      if (!isCurrent()) throw new Error("Workshop account changed");
      const built = buildMutation(workingBase);
      const candidate = sanitizeCloudState(built.fallbackFullState || built.nextState);
      try {
        const saved = await savePerfectionismState(candidate, workingVersion);
        if (!isCurrent()) throw new Error("Workshop account changed");
        return {
          ...saved,
          state: sanitizeCloudState(saved.state || candidate),
        };
      } catch (error) {
        if (!isCurrent()) throw new Error("Workshop account changed");
        if (isStateBudgetExceededError(error) || isIdempotencyConflictError(error)) throw error;
        if (!isVersionConflictError(error) || attempt >= maxConflictRetries) throw error;
        const conflict = extractConflictSnapshotFromError(error);
        const latest = conflict || (await getPerfectionismState());
        if (!isCurrent()) throw new Error("Workshop account changed");
        workingBase = sanitizeCloudState(latest.state);
        workingVersion = Math.max(0, Math.floor(latest.version) || 0);
      }
    }
    throw new Error("Workshop sync conflict");
  };

  if (typeof mergePerfectionismState !== "function") {
    return runLegacyPost();
  }

  for (let round = 0; round <= maxConflictRetries; round += 1) {
    if (!isCurrent()) throw new Error("Workshop account changed");
    const built = buildMutation(workingBase);
    const hasPatch = Boolean(built.patch && Object.keys(built.patch).length > 0);
    const hasDeltas = Boolean(built.mastery_deltas && Object.keys(built.mastery_deltas).length > 0);
    if (!hasPatch && !hasDeltas) {
      return { state: workingBase, version: workingVersion };
    }

    const idempotencyKey = createMergeIdempotencyKey(keyPrefix);
    const payload: PerfectionismMergePayload = {
      expected_version: workingVersion,
      ...(hasPatch ? { patch: built.patch } : {}),
      ...(hasDeltas ? { mastery_deltas: built.mastery_deltas } : {}),
    };

    let rebasedForNextRound = false;
    for (let busyAttempt = 0; busyAttempt < 3; busyAttempt += 1) {
      if (!isCurrent()) throw new Error("Workshop account changed");
      try {
        const receipt = await mergePerfectionismState(payload, idempotencyKey);
        if (!isCurrent()) throw new Error("Workshop account changed");
        const mergedState = applyMergePatchLocally(workingBase, built.patch, built.mastery_deltas);
        return {
          state: mergedState,
          version: Math.max(0, Math.floor(receipt.version) || workingVersion + 1),
          ...(receipt.risk_level ? { risk_level: receipt.risk_level } : {}),
          ...(receipt.safe_response ? { safe_response: receipt.safe_response } : {}),
          ...(receipt.risk_assessment ? { risk_assessment: receipt.risk_assessment } : {}),
        };
      } catch (error) {
        if (!isCurrent()) throw new Error("Workshop account changed");
        // 503 state_busy: 必须复用同一 Idempotency-Key 重试，严禁降级 POST
        if (isTransientBusyError(error)) {
          if (busyAttempt < 2) {
            await waitBusyBackoff(120 * (busyAttempt + 1));
            continue;
          }
          throw error;
        }
        // 413 state_budget_exceeded / 409 idempotency_conflict: 严禁降级 POST 或截断旧记录
        if (isStateBudgetExceededError(error) || isIdempotencyConflictError(error)) {
          throw error;
        }
        // 409 version_conflict: 用服务端最新快照重基，外层循环将生成新的 Idempotency-Key 重试
        if (isVersionConflictError(error)) {
          if (round >= maxConflictRetries) throw error;
          const conflict = extractConflictSnapshotFromError(error);
          const latest = conflict || (await getPerfectionismState());
          if (!isCurrent()) throw new Error("Workshop account changed");
          workingBase = sanitizeCloudState(latest.state);
          workingVersion = Math.max(0, Math.floor(latest.version) || 0);
          rebasedForNextRound = true;
          break;
        }
        // 仅当服务端明确返回 HTTP 404 或 405 时允许降级旧版 POST /api/perfectionism/state
        if (isLegacyMergeFallbackError(error)) {
          return runLegacyPost();
        }
        throw error;
      }
    }
    if (!rebasedForNextRound) break;
  }

  throw new Error("Workshop sync conflict");
}

/**
 * 工坊 10 合 1 云同步 hook（CompanionTopicPage 使用），100% 兼容旧版两参数调用签名。
 */
export function usePerfectionismCloudSync(
  local: WorkshopLocalState,
  applyPatch: (patch: WorkshopCloudPatch) => void,
  options?: {
    onHighRisk?: (snapshot: PerfectionismSnapshot) => void;
    onBudgetExceeded?: (message: string) => void;
  },
): CloudSyncStatus {
  const revision = useSyncExternalStore(subscribeAuthSession, getAuthSessionRevision, getAuthSessionRevision);
  const user = getUser();
  const userId = getToken() && user ? user.id : "";
  const [status, setStatus] = useState<CloudSyncStatus>(userId ? "loading" : "guest");
  const hydratedRef = useRef(false);
  const skipNextPushRef = useRef(false);
  const baseRef = useRef<PerfectionismCloudState | null>(null);
  const syncedBaseRef = useRef<PerfectionismCloudState | null>(null);
  const versionRef = useRef(0);
  const timerRef = useRef<number | null>(null);
  const localRef = useRef(local);
  localRef.current = local;
  const onHighRiskRef = useRef(options?.onHighRisk);
  onHighRiskRef.current = options?.onHighRisk;
  const onBudgetExceededRef = useRef(options?.onBudgetExceeded);
  onBudgetExceededRef.current = options?.onBudgetExceeded;

  useEffect(() => {
    hydratedRef.current = false;
    skipNextPushRef.current = true;
    const meta = readMeta(userId);
    versionRef.current = meta.version;
    baseRef.current = meta.state;
    syncedBaseRef.current = meta.synced_state || (!meta.dirty ? meta.state : null);
    setSyncBudgetNotice(userId, meta.budget_exceeded ? meta.budget_message || STATE_BUDGET_EXCEEDED_MESSAGE : "");
    const resetSlices = INITIAL_NOW_SLICES.map((slice) => ({ ...slice }));
    const reset: WorkshopLocalState = {
      nowSlices: resetSlices,
      easeSlices: resetSlices.map((slice) => ({ ...slice })),
      easeEdited: false,
      pieSnapshots: [],
      refereeVolume: 4,
      refereeRewrites: [],
      worryScale: 7,
      actualScale: null,
      expId: SAFE_EXPERIMENTS[0].id,
      worryText: SAFE_EXPERIMENTS[0].defaultWorry,
      actualText: "",
      experimentRecords: [],
      upTemp: 6,
      coolDownNotes: [],
      customSwaps: [],
      tonightPhrases: [],
      ruleRewrites: [],
      bedtimeClosures: [],
      preventionNotes: [],
      repairRecords: [],
      ifThenAnchors: [],
      effectivePhrases: [],
      workshopMastery: {},
    };
    if (meta.state) {
      applyPatch({ ...reset, ...patchFromCloud(meta.state, resetSlices) });
    }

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
      return () => {
        cancel();
        unsubscribe();
      };
    }

    setStatus("loading");
    getPerfectionismState()
      .then(async (remote) => {
        if (!isActive()) return;
        versionRef.current = remote.version;
        const remoteClean = sanitizeCloudState(remote.state);
        syncedBaseRef.current = remoteClean;
        baseRef.current = remoteClean;
        if (meta.dirty && meta.state) {
          try {
            const saved = await commitPerfectionismMerge({
              buildMutation: (latest) => {
                const target = mergeCloudAndLocal(latest, meta.state!);
                const { patch, mastery_deltas } = computePerfectionismMergePayload(latest, target, {
                  allowRemovals: false,
                });
                return { patch, mastery_deltas, nextState: target, fallbackFullState: target };
              },
              initialBase: remoteClean,
              initialVersion: remote.version,
              isCurrent: isActive,
              keyPrefix: "web-ws-hydrate",
            });
            if (!isActive()) return;
            if (hasHighRiskReceipt(saved)) onHighRiskRef.current?.(saved);
            versionRef.current = saved.version;
            baseRef.current = sanitizeCloudState(saved.state);
            syncedBaseRef.current = baseRef.current;
            setSyncBudgetNotice(userId, "");
            writeMeta(
              {
                owner_user_id: userId,
                version: saved.version,
                dirty: false,
                state: baseRef.current,
                synced_state: baseRef.current,
                budget_exceeded: false,
                budget_message: "",
              },
              false,
            );
          } catch (error) {
            if (!isActive()) return;
            const mergedLocal = mergeCloudAndLocal(remoteClean, meta.state);
            baseRef.current = mergedLocal;
            if (isStateBudgetExceededError(error)) {
              setSyncBudgetNotice(userId, STATE_BUDGET_EXCEEDED_MESSAGE);
              onBudgetExceededRef.current?.(STATE_BUDGET_EXCEEDED_MESSAGE);
              writeMeta(
                {
                  owner_user_id: userId,
                  version: remote.version,
                  dirty: true,
                  state: mergedLocal,
                  synced_state: remoteClean,
                  budget_exceeded: true,
                  budget_message: STATE_BUDGET_EXCEEDED_MESSAGE,
                },
                false,
              );
            } else {
              writeMeta(
                {
                  owner_user_id: userId,
                  version: remote.version,
                  dirty: true,
                  state: mergedLocal,
                  synced_state: remoteClean,
                  budget_exceeded: meta.budget_exceeded,
                  budget_message: meta.budget_message,
                },
                false,
              );
            }
            skipNextPushRef.current = true;
            applyPatch({ ...reset, ...patchFromCloud(mergedLocal, resetSlices) });
            hydratedRef.current = true;
            setStatus("offline");
            return;
          }
        } else {
          if (hasHighRiskReceipt(remote)) onHighRiskRef.current?.(remote);
          setSyncBudgetNotice(userId, "");
          writeMeta(
            {
              owner_user_id: userId,
              version: remote.version,
              dirty: false,
              state: remoteClean,
              synced_state: remoteClean,
              budget_exceeded: false,
              budget_message: "",
            },
            false,
          );
        }
        skipNextPushRef.current = true;
        applyPatch({ ...reset, ...patchFromCloud(baseRef.current || emptyState(), resetSlices) });
        hydratedRef.current = true;
        setStatus("synced");
      })
      .catch(() => {
        if (!isActive()) return;
        versionRef.current = meta.version;
        baseRef.current = meta.state;
        syncedBaseRef.current = meta.synced_state || (!meta.dirty ? meta.state : null);
        hydratedRef.current = true;
        setStatus("offline");
      });

    return () => {
      cancel();
      unsubscribe();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId, revision]);

  const fingerprint = JSON.stringify([
    (Array.isArray(local.nowSlices) ? local.nowSlices : []).map((s) => [s.label, s.pct]),
    local.easeEdited && Array.isArray(local.easeSlices) ? local.easeSlices.map((s) => [s.label, s.pct]) : null,
    local.pieSnapshots || [],
    local.refereeVolume ?? 4,
    local.refereeRewrites || [],
    local.worryScale ?? 7,
    local.actualScale ?? null,
    local.expId || "",
    local.worryText || "",
    local.actualText || "",
    local.experimentRecords || [],
    local.upTemp ?? 6,
    local.coolDownNotes || [],
    local.customSwaps || [],
    local.tonightPhrases || [],
    local.ruleRewrites || [],
    local.bedtimeClosures || [],
    local.preventionNotes || [],
    local.repairRecords || [],
    local.ifThenAnchors || [],
    local.effectivePhrases || [],
    local.workshopMastery || {},
  ]);

  useEffect(() => {
    if (!hydratedRef.current || !isCurrentOwner(userId, revision)) return;
    if (skipNextPushRef.current) {
      skipNextPushRef.current = false;
      return;
    }
    const latestMeta = readMeta(userId);
    const currentBase = latestMeta.state || baseRef.current;
    const next = buildCloudState(localRef.current, currentBase);
    baseRef.current = next;
    writeMeta({
      owner_user_id: userId,
      version: versionRef.current,
      dirty: true,
      state: next,
      synced_state: syncedBaseRef.current,
      budget_exceeded: latestMeta.budget_exceeded,
      budget_message: latestMeta.budget_message,
    });
    if (!userId) return;

    const snapshotLocal = localRef.current;
    const timer = window.setTimeout(() => {
      timerRef.current = null;
      if (!isCurrentOwner(userId, revision)) return;
      const syncedSnapshot = sanitizeCloudState(syncedBaseRef.current);
      const intendedNext = buildCloudState(snapshotLocal, syncedSnapshot);
      const userDiff = computePerfectionismMergePayload(syncedSnapshot, intendedNext, {
        allowRemovals: true,
      });

      setStatus("saving");
      commitPerfectionismMerge({
        buildMutation: (latest) => {
          const rebased = rebaseMergePatchForServer(latest, userDiff.patch, userDiff.mastery_deltas);
          const merged = rebased.hasChanges
            ? applyMergePatchLocally(latest, rebased.patch, rebased.mastery_deltas)
            : sanitizeCloudState(latest);
          return {
            patch: rebased.patch,
            mastery_deltas: rebased.mastery_deltas,
            nextState: merged,
            fallbackFullState: buildCloudState(snapshotLocal, latest),
          };
        },
        initialBase: syncedSnapshot,
        initialVersion: versionRef.current,
        isCurrent: () => isCurrentOwner(userId, revision),
        keyPrefix: "web-ws",
      })
        .then((saved) => {
          if (!isCurrentOwner(userId, revision)) return;
          if (hasHighRiskReceipt(saved)) onHighRiskRef.current?.(saved);
          versionRef.current = saved.version;
          const cleanSaved = sanitizeCloudState(saved.state);
          baseRef.current = cleanSaved;
          syncedBaseRef.current = cleanSaved;
          setSyncBudgetNotice(userId, "");
          writeMeta(
            {
              owner_user_id: userId,
              version: saved.version,
              dirty: false,
              state: cleanSaved,
              synced_state: cleanSaved,
              budget_exceeded: false,
              budget_message: "",
            },
            false,
          );
          setStatus("synced");
        })
        .catch((error) => {
          if (!isCurrentOwner(userId, revision)) return;
          if (isStateBudgetExceededError(error)) {
            setSyncBudgetNotice(userId, STATE_BUDGET_EXCEEDED_MESSAGE);
            onBudgetExceededRef.current?.(STATE_BUDGET_EXCEEDED_MESSAGE);
            writeMeta(
              {
                owner_user_id: userId,
                version: versionRef.current,
                dirty: true,
                state: baseRef.current || intendedNext,
                synced_state: syncedBaseRef.current,
                budget_exceeded: true,
                budget_message: STATE_BUDGET_EXCEEDED_MESSAGE,
              },
              false,
            );
          }
          setStatus("offline");
        });
    }, SYNC_DEBOUNCE_MS);
    timerRef.current = timer;
    return () => window.clearTimeout(timer);
  }, [fingerprint, userId, revision, status === "loading"]);

  return status;
}

export interface LibraryCollectionSyncResult {
  tonightPhrases: string[];
  savedCardIds: string[];
  readCardIds: string[];
  syncStatus: CloudSyncStatus;
  budgetExceeded: boolean;
  budgetMessage: string;
  toggleTonightPhrase: (phrase: string) => boolean;
  toggleSavedCard: (cardId: string) => boolean;
  toggleReadCard: (cardId: string) => boolean;
  markCardRead: (cardId: string) => void;
}

/**
 * 内容库收藏闭环 hook（CompanionLibraryPage 使用）：
 * 与松动完美工坊共享同一 `/api/perfectionism/state/merge` 与本机缓存，修改收藏/已读/今晚试一句绝不覆盖工坊记录。
 */
export function useLibraryCollectionSync(): LibraryCollectionSyncResult {
  const revision = useSyncExternalStore(subscribeAuthSession, getAuthSessionRevision, getAuthSessionRevision);
  const user = getUser();
  const userId = getToken() && user ? user.id : "";

  const [tonightPhrases, setTonightPhrases] = useState<string[]>(() => {
    const meta = readMeta(userId);
    return meta.state ? extractTonightPhrases(meta.state) : [];
  });
  const [savedCardIds, setSavedCardIds] = useState<string[]>(() => {
    const meta = readMeta(userId);
    return sanitizeStringIds(meta.state?.saved_knowledge_card_ids);
  });
  const [readCardIds, setReadCardIds] = useState<string[]>(() => {
    const meta = readMeta(userId);
    return sanitizeStringIds(meta.state?.read_knowledge_card_ids);
  });
  const [syncStatus, setSyncStatus] = useState<CloudSyncStatus>(userId ? "loading" : "guest");
  const [budgetExceeded, setBudgetExceeded] = useState<boolean>(() => Boolean(readMeta(userId).budget_exceeded));
  const [budgetMessage, setBudgetMessage] = useState<string>(() => {
    const meta = readMeta(userId);
    return meta.budget_exceeded ? meta.budget_message || STATE_BUDGET_EXCEEDED_MESSAGE : "";
  });

  const baseRef = useRef<PerfectionismCloudState | null>(readMeta(userId).state);
  const syncedBaseRef = useRef<PerfectionismCloudState | null>(
    readMeta(userId).synced_state || (!readMeta(userId).dirty ? readMeta(userId).state : null),
  );
  const versionRef = useRef<number>(readMeta(userId).version);
  const timerRef = useRef<number | null>(null);
  const latestListsRef = useRef({ tonightPhrases, savedCardIds, readCardIds });
  latestListsRef.current = { tonightPhrases, savedCardIds, readCardIds };
  const pendingDeltaRef = useRef<{
    tonightAdd: Set<string>;
    tonightRemove: Set<string>;
    savedAdd: Set<string>;
    savedRemove: Set<string>;
    readAdd: Set<string>;
    readRemove: Set<string>;
  }>({
    tonightAdd: new Set(),
    tonightRemove: new Set(),
    savedAdd: new Set(),
    savedRemove: new Set(),
    readAdd: new Set(),
    readRemove: new Set(),
  });
  const deltaSeqRef = useRef(0);

  const hydrateFromState = useCallback((state: PerfectionismCloudState | null) => {
    const clean = sanitizeCloudState(state);
    baseRef.current = clean;
    const nextTonight = extractTonightPhrases(clean);
    const nextSaved = sanitizeStringIds(clean.saved_knowledge_card_ids);
    const nextRead = sanitizeStringIds(clean.read_knowledge_card_ids);
    latestListsRef.current = { tonightPhrases: nextTonight, savedCardIds: nextSaved, readCardIds: nextRead };
    setTonightPhrases(nextTonight);
    setSavedCardIds(nextSaved);
    setReadCardIds(nextRead);
  }, []);

  useEffect(() => {
    pendingDeltaRef.current = {
      tonightAdd: new Set(),
      tonightRemove: new Set(),
      savedAdd: new Set(),
      savedRemove: new Set(),
      readAdd: new Set(),
      readRemove: new Set(),
    };
    const meta = readMeta(userId);
    versionRef.current = meta.version;
    syncedBaseRef.current = meta.synced_state || (!meta.dirty ? meta.state : null);
    setBudgetExceeded(Boolean(meta.budget_exceeded));
    setBudgetMessage(meta.budget_exceeded ? meta.budget_message || STATE_BUDGET_EXCEEDED_MESSAGE : "");
    hydrateFromState(meta.state);

    let active = true;
    const isActive = () => active && isCurrentOwner(userId, revision);
    const cancel = () => {
      active = false;
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
    const unsubscribe = subscribeAuthSession(cancel);

    if (!userId) {
      setSyncStatus("guest");
      return () => {
        cancel();
        unsubscribe();
      };
    }

    setSyncStatus("loading");
    getPerfectionismState()
      .then(async (remote) => {
        if (!isActive()) return;
        versionRef.current = remote.version;
        const remoteClean = sanitizeCloudState(remote.state);
        syncedBaseRef.current = remoteClean;
        if (meta.dirty && meta.state) {
          try {
            const saved = await commitPerfectionismMerge({
              buildMutation: (latest) => {
                const target = mergeCloudAndLocal(latest, meta.state!);
                const { patch, mastery_deltas } = computePerfectionismMergePayload(latest, target, {
                  allowRemovals: false,
                });
                return { patch, mastery_deltas, nextState: target, fallbackFullState: target };
              },
              initialBase: remoteClean,
              initialVersion: remote.version,
              isCurrent: isActive,
              keyPrefix: "web-lib-hydrate",
            });
            if (!isActive()) return;
            versionRef.current = saved.version;
            const cleanSaved = sanitizeCloudState(saved.state);
            syncedBaseRef.current = cleanSaved;
            setBudgetExceeded(false);
            setBudgetMessage("");
            setSyncBudgetNotice(userId, "");
            writeMeta(
              {
                owner_user_id: userId,
                version: saved.version,
                dirty: false,
                state: cleanSaved,
                synced_state: cleanSaved,
                budget_exceeded: false,
                budget_message: "",
              },
              false,
            );
            hydrateFromState(cleanSaved);
          } catch (error) {
            if (!isActive()) return;
            const mergedLocal = mergeCloudAndLocal(remoteClean, meta.state);
            if (isStateBudgetExceededError(error)) {
              setBudgetExceeded(true);
              setBudgetMessage(STATE_BUDGET_EXCEEDED_MESSAGE);
              setSyncBudgetNotice(userId, STATE_BUDGET_EXCEEDED_MESSAGE);
              writeMeta(
                {
                  owner_user_id: userId,
                  version: remote.version,
                  dirty: true,
                  state: mergedLocal,
                  synced_state: remoteClean,
                  budget_exceeded: true,
                  budget_message: STATE_BUDGET_EXCEEDED_MESSAGE,
                },
                false,
              );
            }
            hydrateFromState(mergedLocal);
            setSyncStatus("offline");
            return;
          }
        } else {
          setBudgetExceeded(false);
          setBudgetMessage("");
          setSyncBudgetNotice(userId, "");
          writeMeta(
            {
              owner_user_id: userId,
              version: remote.version,
              dirty: false,
              state: remoteClean,
              synced_state: remoteClean,
              budget_exceeded: false,
              budget_message: "",
            },
            false,
          );
          hydrateFromState(remoteClean);
        }
        setSyncStatus("synced");
      })
      .catch(() => {
        if (!isActive()) return;
        setSyncStatus("offline");
      });

    return () => {
      cancel();
      unsubscribe();
    };
  }, [userId, revision, hydrateFromState]);

  const buildLibraryMutation = useCallback(
    (
      base: PerfectionismCloudState,
      delta: {
        tonightAdd: string[];
        tonightRemove: string[];
        savedAdd: string[];
        savedRemove: string[];
        readAdd: string[];
        readRemove: string[];
      },
    ): MergeCommitBuildResult => {
      const patch: PerfectionismMergePatch = {};

      // tonight_phrases (supports both plain strings and legacy keyed objects)
      const baseTonightRaw = Array.isArray(base.tonight_phrases) ? base.tonight_phrases : [];
      const removeTonightNorm = new Set(delta.tonightRemove.map((s) => normalizePhraseText(s)).filter(Boolean));
      const existingTonightNorm = new Set(extractTonightPhrases(base).map((s) => normalizePhraseText(s)));
      const tonightRemovePlain: string[] = [];
      const tonightRemoveIds: Array<string | number> = [];
      for (const entry of baseTonightRaw) {
        if (typeof entry === "string") {
          if (removeTonightNorm.has(normalizePhraseText(entry))) tonightRemovePlain.push(entry);
        } else if (isPlainRecord(entry)) {
          const text = normalizePhraseText(entry.text || entry.phrase);
          if (text && removeTonightNorm.has(text)) {
            if (isValidMergeId(entry.id)) tonightRemoveIds.push(entry.id);
          }
        }
      }
      const tonightAddPlain = delta.tonightAdd
        .map((s) => normalizePhraseText(s))
        .filter((s) => s && !removeTonightNorm.has(s) && !existingTonightNorm.has(s));
      const tonightOps = cleanListOps({
        ...(tonightAddPlain.length > 0 ? { add: tonightAddPlain } : {}),
        ...(tonightRemovePlain.length > 0 ? { remove: tonightRemovePlain } : {}),
        ...(tonightRemoveIds.length > 0 ? { remove_ids: tonightRemoveIds } : {}),
      });
      if (tonightOps) patch.tonight_phrases = tonightOps;

      const buildIdListOps = (
        baseIds: string[] | undefined,
        addIds: string[],
        remIds: string[],
      ): PerfectionismListPatchOps<string> | null => {
        const curSet = new Set(sanitizeStringIds(baseIds, CARD_ID_LIMIT));
        const remSet = new Set(remIds.map((id) => id.trim()).filter(Boolean));
        const adds = sanitizeStringIds(addIds, CARD_ID_LIMIT).filter((id) => !remSet.has(id) && !curSet.has(id));
        const rems = Array.from(remSet).filter((id) => curSet.has(id));
        const cleaned = cleanListOps({
          ...(adds.length > 0 ? { add: adds } : {}),
          ...(rems.length > 0 ? { remove: rems } : {}),
        });
        return cleaned as PerfectionismListPatchOps<string> | null;
      };

      const savedOps = buildIdListOps(base.saved_knowledge_card_ids, delta.savedAdd, delta.savedRemove);
      if (savedOps) patch.saved_knowledge_card_ids = savedOps;

      const readOps = buildIdListOps(base.read_knowledge_card_ids, delta.readAdd, delta.readRemove);
      if (readOps) patch.read_knowledge_card_ids = readOps;

      const nextState = applyMergePatchLocally(base, patch);
      return { patch, nextState, fallbackFullState: nextState };
    },
    [],
  );

  const scheduleCommit = useCallback(
    (nextTonight: string[], nextSaved: string[], nextRead: string[]) => {
      const latestMeta = readMeta(userId);
      const currentBase = sanitizeCloudState(latestMeta.state || baseRef.current);
      const patched: PerfectionismCloudState = sanitizeCloudState({
        ...currentBase,
        tonight_phrases: nextTonight.slice(0, PHRASE_LIST_LIMIT),
        saved_knowledge_card_ids: sanitizeStringIds(nextSaved, CARD_ID_LIMIT),
        read_knowledge_card_ids: sanitizeStringIds(nextRead, CARD_ID_LIMIT),
      });
      baseRef.current = patched;
      writeMeta({
        owner_user_id: userId,
        version: versionRef.current,
        dirty: true,
        state: patched,
        synced_state: syncedBaseRef.current,
        budget_exceeded: latestMeta.budget_exceeded,
        budget_message: latestMeta.budget_message,
      });

      if (!userId) return;
      const commitSeq = ++deltaSeqRef.current;
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
      timerRef.current = window.setTimeout(() => {
        timerRef.current = null;
        if (!isCurrentOwner(userId, revision)) return;
        const deltaSnapshot = {
          tonightAdd: Array.from(pendingDeltaRef.current.tonightAdd),
          tonightRemove: Array.from(pendingDeltaRef.current.tonightRemove),
          savedAdd: Array.from(pendingDeltaRef.current.savedAdd),
          savedRemove: Array.from(pendingDeltaRef.current.savedRemove),
          readAdd: Array.from(pendingDeltaRef.current.readAdd),
          readRemove: Array.from(pendingDeltaRef.current.readRemove),
        };
        setSyncStatus("saving");
        commitPerfectionismMerge({
          buildMutation: (latest) => buildLibraryMutation(latest, deltaSnapshot),
          initialBase: syncedBaseRef.current || currentBase,
          initialVersion: versionRef.current,
          isCurrent: () => isCurrentOwner(userId, revision),
          keyPrefix: "web-lib",
        })
          .then((saved) => {
            if (!isCurrentOwner(userId, revision)) return;
            versionRef.current = saved.version;
            const cleanSaved = sanitizeCloudState(saved.state);
            baseRef.current = cleanSaved;
            syncedBaseRef.current = cleanSaved;
            setBudgetExceeded(false);
            setBudgetMessage("");
            setSyncBudgetNotice(userId, "");
            if (deltaSeqRef.current === commitSeq) {
              pendingDeltaRef.current = {
                tonightAdd: new Set(),
                tonightRemove: new Set(),
                savedAdd: new Set(),
                savedRemove: new Set(),
                readAdd: new Set(),
                readRemove: new Set(),
              };
              hydrateFromState(cleanSaved);
              writeMeta(
                {
                  owner_user_id: userId,
                  version: saved.version,
                  dirty: false,
                  state: cleanSaved,
                  synced_state: cleanSaved,
                  budget_exceeded: false,
                  budget_message: "",
                },
                false,
              );
            }
            setSyncStatus("synced");
          })
          .catch((error) => {
            if (!isCurrentOwner(userId, revision)) return;
            if (isStateBudgetExceededError(error)) {
              setBudgetExceeded(true);
              setBudgetMessage(STATE_BUDGET_EXCEEDED_MESSAGE);
              setSyncBudgetNotice(userId, STATE_BUDGET_EXCEEDED_MESSAGE);
              writeMeta(
                {
                  owner_user_id: userId,
                  version: versionRef.current,
                  dirty: true,
                  state: baseRef.current || patched,
                  synced_state: syncedBaseRef.current,
                  budget_exceeded: true,
                  budget_message: STATE_BUDGET_EXCEEDED_MESSAGE,
                },
                false,
              );
            }
            setSyncStatus("offline");
          });
      }, 600);
    },
    [userId, revision, buildLibraryMutation, hydrateFromState],
  );

  const toggleTonightPhrase = useCallback(
    (phrase: string): boolean => {
      const clean = normalizePhraseText(phrase);
      if (!clean) return false;
      const cur = latestListsRef.current;
      const exists = cur.tonightPhrases.some((p) => normalizePhraseText(p) === clean);
      const next = exists
        ? cur.tonightPhrases.filter((p) => normalizePhraseText(p) !== clean)
        : [clean, ...cur.tonightPhrases].slice(0, PHRASE_LIST_LIMIT);
      if (exists) {
        pendingDeltaRef.current.tonightAdd.delete(clean);
        pendingDeltaRef.current.tonightRemove.add(clean);
      } else {
        pendingDeltaRef.current.tonightRemove.delete(clean);
        pendingDeltaRef.current.tonightAdd.add(clean);
      }
      latestListsRef.current = { ...cur, tonightPhrases: next };
      setTonightPhrases(next);
      scheduleCommit(next, cur.savedCardIds, cur.readCardIds);
      return !exists;
    },
    [scheduleCommit],
  );

  const toggleSavedCard = useCallback(
    (cardId: string): boolean => {
      const clean = cardId.trim();
      if (!clean) return false;
      const cur = latestListsRef.current;
      const exists = cur.savedCardIds.includes(clean);
      const next = exists
        ? cur.savedCardIds.filter((id) => id !== clean)
        : [clean, ...cur.savedCardIds].slice(0, CARD_ID_LIMIT);
      if (exists) {
        pendingDeltaRef.current.savedAdd.delete(clean);
        pendingDeltaRef.current.savedRemove.add(clean);
      } else {
        pendingDeltaRef.current.savedRemove.delete(clean);
        pendingDeltaRef.current.savedAdd.add(clean);
      }
      latestListsRef.current = { ...cur, savedCardIds: next };
      setSavedCardIds(next);
      scheduleCommit(cur.tonightPhrases, next, cur.readCardIds);
      return !exists;
    },
    [scheduleCommit],
  );

  const toggleReadCard = useCallback(
    (cardId: string): boolean => {
      const clean = cardId.trim();
      if (!clean) return false;
      const cur = latestListsRef.current;
      const exists = cur.readCardIds.includes(clean);
      const next = exists
        ? cur.readCardIds.filter((id) => id !== clean)
        : [clean, ...cur.readCardIds].slice(0, CARD_ID_LIMIT);
      if (exists) {
        pendingDeltaRef.current.readAdd.delete(clean);
        pendingDeltaRef.current.readRemove.add(clean);
      } else {
        pendingDeltaRef.current.readRemove.delete(clean);
        pendingDeltaRef.current.readAdd.add(clean);
      }
      latestListsRef.current = { ...cur, readCardIds: next };
      setReadCardIds(next);
      scheduleCommit(cur.tonightPhrases, cur.savedCardIds, next);
      return !exists;
    },
    [scheduleCommit],
  );

  const markCardRead = useCallback(
    (cardId: string) => {
      const clean = cardId.trim();
      const cur = latestListsRef.current;
      if (!clean || cur.readCardIds.includes(clean)) return;
      const next = [clean, ...cur.readCardIds].slice(0, CARD_ID_LIMIT);
      pendingDeltaRef.current.readRemove.delete(clean);
      pendingDeltaRef.current.readAdd.add(clean);
      latestListsRef.current = { ...cur, readCardIds: next };
      setReadCardIds(next);
      scheduleCommit(cur.tonightPhrases, cur.savedCardIds, next);
    },
    [scheduleCommit],
  );

  return {
    tonightPhrases,
    savedCardIds,
    readCardIds,
    syncStatus,
    budgetExceeded,
    budgetMessage,
    toggleTonightPhrase,
    toggleSavedCard,
    toggleReadCard,
    markCardRead,
  };
}

export interface WeeklyIfThenAnchor {
  id: string;
  situation: string;
  action: string;
  cardId?: string;
}

export interface WeeklyPlanAnchorsState {
  weekStep: 1 | 2 | 3 | 4;
  selectedCardIds: string[];
  anchors: WeeklyIfThenAnchor[];
  updatedAt?: string;
}

export interface WeeklyPlanAnchorsSyncResult {
  planAnchors: WeeklyPlanAnchorsState;
  syncStatus: CloudSyncStatus;
  budgetExceeded: boolean;
  budgetMessage: string;
  setWeekStep: (step: 1 | 2 | 3 | 4) => void;
  setSelectedCardIds: (cardIds: string[]) => void;
  toggleSelectedCard: (cardId: string) => boolean;
  addIfThenAnchor: (situation: string, action: string, cardId?: string) => boolean;
  removeIfThenAnchor: (id: string) => void;
}

const DEFAULT_WEEKLY_PLAN_ANCHORS: WeeklyPlanAnchorsState = {
  weekStep: 1,
  selectedCardIds: [],
  anchors: [],
};

function normalizeWeekStep(raw: unknown): 1 | 2 | 3 | 4 {
  const num = Math.round(Number(raw));
  if (num === 2 || num === 3 || num === 4) return num;
  return 1;
}

function parseWeeklyPlanAnchors(raw: unknown): WeeklyPlanAnchorsState {
  if (!raw || typeof raw !== "object") return { ...DEFAULT_WEEKLY_PLAN_ANCHORS };
  if (Array.isArray(raw)) {
    const anchors: WeeklyIfThenAnchor[] = [];
    for (let i = 0; i < raw.length; i += 1) {
      const item = raw[i];
      if (!item || typeof item !== "object") continue;
      const rec = item as Record<string, unknown>;
      const situation = String(rec.situation || "").trim().slice(0, 80);
      const action = String(rec.action || "").trim().slice(0, 80);
      if (!situation || !action) continue;
      anchors.push({
        id: String(rec.id || `ifthen-${i}`).trim(),
        situation,
        action,
        cardId: typeof rec.cardId === "string" && rec.cardId.trim() ? rec.cardId.trim() : undefined,
      });
      if (anchors.length >= 6) break;
    }
    return { weekStep: 1, selectedCardIds: [], anchors };
  }
  const obj = raw as Record<string, unknown>;
  const rawCards = Array.isArray(obj.selectedCardIds)
    ? obj.selectedCardIds
    : Array.isArray(obj.selected_card_ids)
      ? obj.selected_card_ids
      : [];
  const selectedCardIds = sanitizeStringIds(rawCards, 3);
  const rawAnchors = Array.isArray(obj.anchors) ? obj.anchors : [];
  const anchors: WeeklyIfThenAnchor[] = [];
  for (let i = 0; i < rawAnchors.length; i += 1) {
    const item = rawAnchors[i];
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    const situation = String(rec.situation || "").trim().slice(0, 80);
    const action = String(rec.action || "").trim().slice(0, 80);
    if (!situation || !action) continue;
    anchors.push({
      id: String(rec.id || `ifthen-${i}`).trim(),
      situation,
      action,
      cardId: typeof rec.cardId === "string" && rec.cardId.trim() ? rec.cardId.trim() : undefined,
    });
    if (anchors.length >= 6) break;
  }
  return {
    weekStep: normalizeWeekStep(obj.weekStep ?? obj.week_step ?? 1),
    selectedCardIds,
    anchors,
    updatedAt: typeof obj.updatedAt === "string" ? obj.updatedAt : undefined,
  };
}

function serializeWeeklyPlanAnchors(data: WeeklyPlanAnchorsState): Record<string, unknown> {
  return {
    weekStep: normalizeWeekStep(data.weekStep),
    selectedCardIds: sanitizeStringIds(data.selectedCardIds, 3),
    anchors: data.anchors.slice(0, 6).map((item) => ({
      id: item.id,
      situation: item.situation.trim().slice(0, 80),
      action: item.action.trim().slice(0, 80),
      ...(item.cardId ? { cardId: item.cardId.trim() } : {}),
    })),
    updatedAt: data.updatedAt || new Date().toISOString(),
  };
}

/**
 * 4 周陪伴节奏周卡槽位与 If-Then 情境锚点云同步 hook（CompanionGrowthPage 使用）：
 * 按需加载（enabled=true 时才拉取云端），仅合并 weekly_plan_anchors 变更字段，完整保留工坊与内容库全部字段。
 */
export function useWeeklyPlanAnchorsSync(enabled = true): WeeklyPlanAnchorsSyncResult {
  const revision = useSyncExternalStore(subscribeAuthSession, getAuthSessionRevision, getAuthSessionRevision);
  const user = getUser();
  const userId = getToken() && user ? user.id : "";

  const [planAnchors, setPlanAnchors] = useState<WeeklyPlanAnchorsState>(() => {
    const meta = readMeta(userId);
    return parseWeeklyPlanAnchors(meta.state?.weekly_plan_anchors);
  });
  const [syncStatus, setSyncStatus] = useState<CloudSyncStatus>(userId ? "synced" : "guest");
  const [budgetExceeded, setBudgetExceeded] = useState<boolean>(() => Boolean(readMeta(userId).budget_exceeded));
  const [budgetMessage, setBudgetMessage] = useState<string>(() => {
    const meta = readMeta(userId);
    return meta.budget_exceeded ? meta.budget_message || STATE_BUDGET_EXCEEDED_MESSAGE : "";
  });

  const baseRef = useRef<PerfectionismCloudState | null>(readMeta(userId).state);
  const syncedBaseRef = useRef<PerfectionismCloudState | null>(
    readMeta(userId).synced_state || (!readMeta(userId).dirty ? readMeta(userId).state : null),
  );
  const versionRef = useRef<number>(readMeta(userId).version);
  const timerRef = useRef<number | null>(null);
  const fetchedKeyRef = useRef<string>("");
  const latestDataRef = useRef<WeeklyPlanAnchorsState>(planAnchors);
  latestDataRef.current = planAnchors;
  const pendingWeeklyDeltaRef = useRef<{
    weekStep?: 1 | 2 | 3 | 4;
    replaceCardIds?: string[];
    cardsAdd: Set<string>;
    cardsRemove: Set<string>;
    anchorsAdd: WeeklyIfThenAnchor[];
    anchorsRemoveIds: Set<string>;
  }>({
    cardsAdd: new Set(),
    cardsRemove: new Set(),
    anchorsAdd: [],
    anchorsRemoveIds: new Set(),
  });
  const weeklyDeltaSeqRef = useRef(0);

  const hydrateFromState = useCallback((state: PerfectionismCloudState | null) => {
    const clean = sanitizeCloudState(state);
    baseRef.current = clean;
    const next = parseWeeklyPlanAnchors(clean.weekly_plan_anchors);
    latestDataRef.current = next;
    setPlanAnchors(next);
  }, []);

  useEffect(() => {
    pendingWeeklyDeltaRef.current = {
      cardsAdd: new Set(),
      cardsRemove: new Set(),
      anchorsAdd: [],
      anchorsRemoveIds: new Set(),
    };
    const meta = readMeta(userId);
    versionRef.current = meta.version;
    syncedBaseRef.current = meta.synced_state || (!meta.dirty ? meta.state : null);
    setBudgetExceeded(Boolean(meta.budget_exceeded));
    setBudgetMessage(meta.budget_exceeded ? meta.budget_message || STATE_BUDGET_EXCEEDED_MESSAGE : "");
    hydrateFromState(meta.state);
    if (!userId) {
      fetchedKeyRef.current = "";
      setSyncStatus("guest");
    }
  }, [userId, revision, hydrateFromState]);

  useEffect(() => {
    if (!enabled || !userId) return;
    const fetchKey = `${userId}:${revision}`;
    if (fetchedKeyRef.current === fetchKey) return;

    const meta = readMeta(userId);
    let active = true;
    const isActive = () => active && isCurrentOwner(userId, revision);
    const cancel = () => {
      active = false;
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
    const unsubscribe = subscribeAuthSession(cancel);

    setSyncStatus("loading");
    getPerfectionismState()
      .then(async (remote) => {
        if (!isActive()) return;
        fetchedKeyRef.current = fetchKey;
        versionRef.current = remote.version;
        const remoteClean = sanitizeCloudState(remote.state);
        syncedBaseRef.current = remoteClean;
        if (meta.dirty && meta.state) {
          try {
            const saved = await commitPerfectionismMerge({
              buildMutation: (latest) => {
                const target = mergeCloudAndLocal(latest, meta.state!);
                const { patch, mastery_deltas } = computePerfectionismMergePayload(latest, target, {
                  allowRemovals: false,
                });
                return { patch, mastery_deltas, nextState: target, fallbackFullState: target };
              },
              initialBase: remoteClean,
              initialVersion: remote.version,
              isCurrent: isActive,
              keyPrefix: "web-wpa-hydrate",
            });
            if (!isActive()) return;
            versionRef.current = saved.version;
            const cleanSaved = sanitizeCloudState(saved.state);
            syncedBaseRef.current = cleanSaved;
            setBudgetExceeded(false);
            setBudgetMessage("");
            setSyncBudgetNotice(userId, "");
            writeMeta(
              {
                owner_user_id: userId,
                version: saved.version,
                dirty: false,
                state: cleanSaved,
                synced_state: cleanSaved,
                budget_exceeded: false,
                budget_message: "",
              },
              false,
            );
            hydrateFromState(cleanSaved);
          } catch (error) {
            if (!isActive()) return;
            const mergedLocal = mergeCloudAndLocal(remoteClean, meta.state);
            if (isStateBudgetExceededError(error)) {
              setBudgetExceeded(true);
              setBudgetMessage(STATE_BUDGET_EXCEEDED_MESSAGE);
              setSyncBudgetNotice(userId, STATE_BUDGET_EXCEEDED_MESSAGE);
              writeMeta(
                {
                  owner_user_id: userId,
                  version: remote.version,
                  dirty: true,
                  state: mergedLocal,
                  synced_state: remoteClean,
                  budget_exceeded: true,
                  budget_message: STATE_BUDGET_EXCEEDED_MESSAGE,
                },
                false,
              );
            }
            hydrateFromState(mergedLocal);
            setSyncStatus("offline");
            return;
          }
        } else {
          setBudgetExceeded(false);
          setBudgetMessage("");
          setSyncBudgetNotice(userId, "");
          writeMeta(
            {
              owner_user_id: userId,
              version: remote.version,
              dirty: false,
              state: remoteClean,
              synced_state: remoteClean,
              budget_exceeded: false,
              budget_message: "",
            },
            false,
          );
          hydrateFromState(remoteClean);
        }
        setSyncStatus("synced");
      })
      .catch(() => {
        if (!isActive()) return;
        setSyncStatus("offline");
      });

    return () => {
      cancel();
      unsubscribe();
    };
  }, [enabled, userId, revision, hydrateFromState]);

  const buildWeeklyMutation = useCallback(
    (
      base: PerfectionismCloudState,
      delta: {
        weekStep?: 1 | 2 | 3 | 4;
        replaceCardIds?: string[];
        cardsAdd: string[];
        cardsRemove: string[];
        anchorsAdd: WeeklyIfThenAnchor[];
        anchorsRemoveIds: string[];
      },
    ): MergeCommitBuildResult => {
      const current = parseWeeklyPlanAnchors(base.weekly_plan_anchors);
      const nextStep = delta.weekStep !== undefined ? delta.weekStep : current.weekStep;
      let nextCards =
        delta.replaceCardIds !== undefined
          ? sanitizeStringIds(delta.replaceCardIds, 3)
          : current.selectedCardIds.filter((id) => !delta.cardsRemove.includes(id));
      if (delta.replaceCardIds === undefined) {
        nextCards = sanitizeStringIds([...nextCards, ...delta.cardsAdd], 3);
      }
      const removeAnchorSet = new Set(delta.anchorsRemoveIds);
      const keptAnchors = current.anchors.filter((item) => !removeAnchorSet.has(item.id));
      const nextAnchors = mergeList(delta.anchorsAdd, keptAnchors, 6);
      const serialized = serializeWeeklyPlanAnchors({
        weekStep: nextStep,
        selectedCardIds: nextCards,
        anchors: nextAnchors,
        updatedAt: nowIsoStamp(),
      });
      const patchFields: Record<string, unknown> = { updatedAt: serialized.updatedAt };
      if (delta.weekStep !== undefined) patchFields.weekStep = serialized.weekStep;
      if (delta.replaceCardIds !== undefined || delta.cardsAdd.length > 0 || delta.cardsRemove.length > 0) {
        patchFields.selectedCardIds = serialized.selectedCardIds;
      }
      if (delta.anchorsAdd.length > 0 || delta.anchorsRemoveIds.length > 0) {
        patchFields.anchors = serialized.anchors;
      }
      const patch: PerfectionismMergePatch = { weekly_plan_anchors: patchFields };
      const prevWpaObj = isPlainRecord(base.weekly_plan_anchors) ? base.weekly_plan_anchors : {};
      const nextState = sanitizeCloudState({
        ...base,
        weekly_plan_anchors: { ...prevWpaObj, ...patchFields },
      });
      return { patch, nextState, fallbackFullState: nextState };
    },
    [],
  );

  const scheduleCommit = useCallback(
    (next: WeeklyPlanAnchorsState) => {
      const normalized: WeeklyPlanAnchorsState = {
        weekStep: normalizeWeekStep(next.weekStep),
        selectedCardIds: sanitizeStringIds(next.selectedCardIds, 3),
        anchors: next.anchors.slice(0, 6),
        updatedAt: nowIsoStamp(),
      };
      latestDataRef.current = normalized;
      setPlanAnchors(normalized);

      const latestMeta = readMeta(userId);
      const currentBase = sanitizeCloudState(latestMeta.state || baseRef.current);
      const prevWpaObj = isPlainRecord(currentBase.weekly_plan_anchors) ? currentBase.weekly_plan_anchors : {};
      const serialized = serializeWeeklyPlanAnchors(normalized);
      const patched: PerfectionismCloudState = sanitizeCloudState({
        ...currentBase,
        weekly_plan_anchors: { ...prevWpaObj, ...serialized },
      });
      baseRef.current = patched;
      writeMeta({
        owner_user_id: userId,
        version: versionRef.current,
        dirty: true,
        state: patched,
        synced_state: syncedBaseRef.current,
        budget_exceeded: latestMeta.budget_exceeded,
        budget_message: latestMeta.budget_message,
      });

      if (!userId) return;
      const commitSeq = ++weeklyDeltaSeqRef.current;
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
      timerRef.current = window.setTimeout(() => {
        timerRef.current = null;
        if (!isCurrentOwner(userId, revision)) return;
        const deltaSnapshot = {
          weekStep: pendingWeeklyDeltaRef.current.weekStep,
          replaceCardIds: pendingWeeklyDeltaRef.current.replaceCardIds,
          cardsAdd: Array.from(pendingWeeklyDeltaRef.current.cardsAdd),
          cardsRemove: Array.from(pendingWeeklyDeltaRef.current.cardsRemove),
          anchorsAdd: [...pendingWeeklyDeltaRef.current.anchorsAdd],
          anchorsRemoveIds: Array.from(pendingWeeklyDeltaRef.current.anchorsRemoveIds),
        };
        setSyncStatus("saving");
        commitPerfectionismMerge({
          buildMutation: (latest) => buildWeeklyMutation(latest, deltaSnapshot),
          initialBase: syncedBaseRef.current || currentBase,
          initialVersion: versionRef.current,
          isCurrent: () => isCurrentOwner(userId, revision),
          keyPrefix: "web-wpa",
        })
          .then((saved) => {
            if (!isCurrentOwner(userId, revision)) return;
            versionRef.current = saved.version;
            const cleanSaved = sanitizeCloudState(saved.state);
            baseRef.current = cleanSaved;
            syncedBaseRef.current = cleanSaved;
            setBudgetExceeded(false);
            setBudgetMessage("");
            setSyncBudgetNotice(userId, "");
            if (weeklyDeltaSeqRef.current === commitSeq) {
              pendingWeeklyDeltaRef.current = {
                cardsAdd: new Set(),
                cardsRemove: new Set(),
                anchorsAdd: [],
                anchorsRemoveIds: new Set(),
              };
              hydrateFromState(cleanSaved);
              writeMeta(
                {
                  owner_user_id: userId,
                  version: saved.version,
                  dirty: false,
                  state: cleanSaved,
                  synced_state: cleanSaved,
                  budget_exceeded: false,
                  budget_message: "",
                },
                false,
              );
            }
            setSyncStatus("synced");
          })
          .catch((error) => {
            if (!isCurrentOwner(userId, revision)) return;
            if (isStateBudgetExceededError(error)) {
              setBudgetExceeded(true);
              setBudgetMessage(STATE_BUDGET_EXCEEDED_MESSAGE);
              setSyncBudgetNotice(userId, STATE_BUDGET_EXCEEDED_MESSAGE);
              writeMeta(
                {
                  owner_user_id: userId,
                  version: versionRef.current,
                  dirty: true,
                  state: baseRef.current || patched,
                  synced_state: syncedBaseRef.current,
                  budget_exceeded: true,
                  budget_message: STATE_BUDGET_EXCEEDED_MESSAGE,
                },
                false,
              );
            }
            setSyncStatus("offline");
          });
      }, 600);
    },
    [userId, revision, buildWeeklyMutation, hydrateFromState],
  );

  const setWeekStep = useCallback(
    (step: 1 | 2 | 3 | 4) => {
      const cur = latestDataRef.current;
      pendingWeeklyDeltaRef.current.weekStep = step;
      scheduleCommit({ ...cur, weekStep: step });
    },
    [scheduleCommit],
  );

  const setSelectedCardIds = useCallback(
    (cardIds: string[]) => {
      const cur = latestDataRef.current;
      const clean = sanitizeStringIds(cardIds, 3);
      pendingWeeklyDeltaRef.current.replaceCardIds = clean;
      pendingWeeklyDeltaRef.current.cardsAdd.clear();
      pendingWeeklyDeltaRef.current.cardsRemove.clear();
      scheduleCommit({ ...cur, selectedCardIds: clean });
    },
    [scheduleCommit],
  );

  const toggleSelectedCard = useCallback(
    (cardId: string): boolean => {
      const clean = cardId.trim();
      if (!clean) return false;
      const cur = latestDataRef.current;
      const exists = cur.selectedCardIds.includes(clean);
      if (exists) {
        pendingWeeklyDeltaRef.current.replaceCardIds = undefined;
        pendingWeeklyDeltaRef.current.cardsAdd.delete(clean);
        pendingWeeklyDeltaRef.current.cardsRemove.add(clean);
        scheduleCommit({
          ...cur,
          selectedCardIds: cur.selectedCardIds.filter((id) => id !== clean),
        });
        return false;
      }
      if (cur.selectedCardIds.length >= 3) return false;
      pendingWeeklyDeltaRef.current.replaceCardIds = undefined;
      pendingWeeklyDeltaRef.current.cardsRemove.delete(clean);
      pendingWeeklyDeltaRef.current.cardsAdd.add(clean);
      scheduleCommit({
        ...cur,
        selectedCardIds: [...cur.selectedCardIds, clean],
      });
      return true;
    },
    [scheduleCommit],
  );

  const addIfThenAnchor = useCallback(
    (situation: string, action: string, cardId?: string): boolean => {
      const cleanSit = situation.trim().slice(0, 80);
      const cleanAct = action.trim().slice(0, 80);
      if (!cleanSit || !cleanAct) return false;
      const cur = latestDataRef.current;
      if (cur.anchors.length >= 6) return false;
      const id = `anchor-${Date.now().toString(36)}`;
      const nextAnchor: WeeklyIfThenAnchor = {
        id,
        situation: cleanSit,
        action: cleanAct,
        ...(cardId && cardId.trim() ? { cardId: cardId.trim() } : {}),
      };
      pendingWeeklyDeltaRef.current.anchorsRemoveIds.delete(id);
      pendingWeeklyDeltaRef.current.anchorsAdd = [
        nextAnchor,
        ...pendingWeeklyDeltaRef.current.anchorsAdd.filter((a) => a.id !== id),
      ].slice(0, 6);
      scheduleCommit({
        ...cur,
        anchors: [nextAnchor, ...cur.anchors].slice(0, 6),
      });
      return true;
    },
    [scheduleCommit],
  );

  const removeIfThenAnchor = useCallback(
    (id: string) => {
      const cur = latestDataRef.current;
      pendingWeeklyDeltaRef.current.anchorsAdd = pendingWeeklyDeltaRef.current.anchorsAdd.filter((a) => a.id !== id);
      pendingWeeklyDeltaRef.current.anchorsRemoveIds.add(id);
      scheduleCommit({
        ...cur,
        anchors: cur.anchors.filter((item) => item.id !== id),
      });
    },
    [scheduleCommit],
  );

  return {
    planAnchors,
    syncStatus,
    budgetExceeded,
    budgetMessage,
    setWeekStep,
    setSelectedCardIds,
    toggleSelectedCard,
    addIfThenAnchor,
    removeIfThenAnchor,
  };
}
