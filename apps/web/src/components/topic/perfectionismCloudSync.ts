// Author: Antigravity | Date: 2026-12-07 | Tool created by Antigravity
// 松动完美 5 工坊与内容库收藏统一云同步层（GET/POST /api/perfectionism/state）。
// 兼容基础五键 + P7-02 扩展键：desired_value_weights / pie_snapshots / custom_swaps /
// tonight_phrases / referee_rewrites / cool_down_notes / saved_knowledge_card_ids /
// read_knowledge_card_ids / weekly_plan_anchors。
// 每次保存仅局部覆写当前页面管理的字段并完整保留其它字段；遇 409 版本冲突自动拉最新快照重合并重试。
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { getAuthSessionRevision, getToken, getUser, subscribeAuthSession } from "../../services/authState";
import type { PhraseSwapItem } from "../../services/domains/contentLibraryApi";
import { DomainApiError } from "../../services/domains/httpClient";
import {
  getPerfectionismState,
  savePerfectionismState,
  type PerfectionismCloudState,
  type PerfectionismSnapshot,
} from "../../services/domains/parentCompanionApi";
import { SAFE_EXPERIMENTS } from "./MicroExperimentWorkshop";
import { INITIAL_NOW_SLICES, PIE_SLICE_PALETTE, rebalanceSlices, type PieSlice, type PieSnapshot } from "./ValuePieWorkshop";

const CLOUD_META_KEY = "safehome:perfectionism:sync:";
const SYNC_DEBOUNCE_MS = 1200;
const WORKSHOP_LIST_LIMIT = 30;
const PHRASE_LIST_LIMIT = 60;
const CARD_ID_LIMIT = 200;
const OUTER_QUOTES_RE = /^[“"「『]+|[”"」』]+$/g;
const SYNC_BROADCAST_EVENT = "safehome:perfectionism-state-updated";

export type CloudSyncStatus = "guest" | "loading" | "synced" | "saving" | "offline";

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
}

export interface RefereeRewriteRecord {
  id: string;
  quote: string;
  volume: number;
  reply: string;
  note?: string;
  savedAt: string;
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
}

export type WorkshopCloudPatch = Partial<WorkshopLocalState>;

interface CloudMeta {
  owner_user_id: string;
  version: number;
  dirty: boolean;
  state: PerfectionismCloudState | null;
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

/** 严格按照后端 perfectionism.py ALLOWED_STATE_KEYS 清洗对象，保证不会发送非法键或超界值。 */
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
  if (src.saved_knowledge_card_ids !== undefined) {
    clean.saved_knowledge_card_ids = sanitizeStringIds(src.saved_knowledge_card_ids, CARD_ID_LIMIT);
  }
  if (src.read_knowledge_card_ids !== undefined) {
    clean.read_knowledge_card_ids = sanitizeStringIds(src.read_knowledge_card_ids, CARD_ID_LIMIT);
  }
  if (src.weekly_plan_anchors !== undefined && typeof src.weekly_plan_anchors === "object" && src.weekly_plan_anchors !== null) {
    clean.weekly_plan_anchors = src.weekly_plan_anchors;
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
  const empty: CloudMeta = { owner_user_id: ownerUserId, version: 0, dirty: false, state: null };
  if (typeof window === "undefined") return empty;
  try {
    const raw = window.localStorage.getItem(metaKey(ownerUserId));
    const parsed = raw ? (JSON.parse(raw) as Partial<CloudMeta>) : {};
    if (parsed.owner_user_id !== ownerUserId) return empty;
    return {
      owner_user_id: ownerUserId,
      version: Math.max(0, Number(parsed.version) || 0),
      dirty: Boolean(parsed.dirty),
      state: parsed.state ? sanitizeCloudState(parsed.state) : null,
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

function mergeList<T>(primary: T[] = [], secondary: T[] = [], limit = WORKSHOP_LIST_LIMIT): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const item of [...primary, ...secondary]) {
    const key = itemKey(item);
    if (!seen.has(key)) {
      seen.add(key);
      out.push(item);
      if (out.length >= limit) break;
    }
  }
  return out;
}

function mergeStringIds(primary: string[] = [], secondary: string[] = []): string[] {
  return sanitizeStringIds([...primary, ...secondary], CARD_ID_LIMIT);
}

/** 合并云端与本机完整状态（保留全部扩展键与周计划锚点）。 */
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
  if (l.saved_knowledge_card_ids || c.saved_knowledge_card_ids) {
    merged.saved_knowledge_card_ids = mergeStringIds(l.saved_knowledge_card_ids || [], c.saved_knowledge_card_ids || []);
  }
  if (l.read_knowledge_card_ids || c.read_knowledge_card_ids) {
    merged.read_knowledge_card_ids = mergeStringIds(l.read_knowledge_card_ids || [], c.read_knowledge_card_ids || []);
  }
  if (l.weekly_plan_anchors !== undefined || c.weekly_plan_anchors !== undefined) {
    merged.weekly_plan_anchors = l.weekly_plan_anchors !== undefined ? l.weekly_plan_anchors : c.weekly_plan_anchors;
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
      id: String(item.id || `snap-${i}`),
      savedAt: String(item.savedAt || item.saved_at || "").trim() || "刚刚",
      modeLabel: String(item.modeLabel || item.mode_label || "现在的分配"),
      summary,
      note: String(item.note || "").trim(),
    });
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
    const expId = String(item.exp_id || "custom");
    const preset = SAFE_EXPERIMENTS.find((e) => e.id === expId);
    const label = String(item.label || preset?.label || "低后果小实验").trim();
    const worry = String(item.worry || "").trim();
    const actual = String(item.actual || "").trim();
    if (!label && !worry && !actual) continue;
    const rawActualScale = item.actual_scale;
    const actualScale =
      rawActualScale === null || rawActualScale === undefined || rawActualScale === ""
        ? null
        : clamp(Number(rawActualScale), 0, 10);
    out.push({
      id: String(item.id || `exp-${i}-${expId}`),
      source: typeof item.source === "string" ? item.source : "web",
      exp_id: expId,
      label,
      worry,
      actual,
      worry_scale: clamp(Number(item.worry_scale ?? 7), 0, 10),
      actual_scale: actualScale,
      note: typeof item.note === "string" ? item.note : "",
      savedAt: String(item.savedAt || item.saved_at || "").trim(),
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
      id: String(item.id || `custom-${i}`),
      scene: normalizePhraseSceneLabel(String(item.scene || "亲子沟通")),
      raw_phrase: rawPhrase,
      child_reaction:
        typeof item.child_reaction === "string" && item.child_reaction.trim()
          ? item.child_reaction.trim()
          : "你为自己定制的气话换法翻卡，可随时翻面回看或收藏。",
      better_phrase: betterPhrase,
    });
  }
  return out.slice(0, WORKSHOP_LIST_LIMIT);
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
  const coolRepairSummaries = coolDownNotes.slice(0, 10).map((note) => ({
    id: note.id,
    source: "web_cooling",
    temp: note.temp,
    self_kind: String(note.self_kind || "").slice(0, 120),
    savedAt: note.savedAt,
  }));

  const serializedExperiments: Array<Record<string, unknown>> = experimentRecords
    .filter((rec) => rec && rec.id !== "web-draft")
    .slice(0, WORKSHOP_LIST_LIMIT - 1)
    .map((rec) => ({
      id: rec.id,
      source: rec.source || "web",
      exp_id: rec.exp_id,
      label: String(rec.label || "").slice(0, 60),
      worry: String(rec.worry || "").slice(0, 120),
      actual: String(rec.actual || "").slice(0, 120),
      worry_scale: clamp(rec.worry_scale, 0, 10),
      actual_scale: rec.actual_scale === null ? null : clamp(rec.actual_scale, 0, 10),
      note: String(rec.note || "").slice(0, 120),
      savedAt: rec.savedAt,
    }));

  const cleanActualDraft = String(local.actualText || "").trim();
  const cleanWorryDraft = String(local.worryText || "").trim();
  const presetDefaultWorry =
    SAFE_EXPERIMENTS.find((item) => item.id === local.expId)?.defaultWorry || "";
  if (cleanActualDraft || (cleanWorryDraft && cleanWorryDraft !== presetDefaultWorry)) {
    serializedExperiments.unshift({
      id: "web-draft",
      source: "web_draft",
      exp_id: String(local.expId || "custom"),
      worry: cleanWorryDraft.slice(0, 120),
      actual: cleanActualDraft.slice(0, 120),
      worry_scale: clamp(local.worryScale ?? 7, 0, 10),
      actual_scale:
        local.actualScale === null || local.actualScale === undefined
          ? null
          : clamp(local.actualScale, 0, 10),
    });
  }

  const next: PerfectionismCloudState = {
    ...prev,
    value_weights: valueWeights,
    judge_scales: judgeScales,
    imperfection_list: serializedExperiments.slice(0, WORKSHOP_LIST_LIMIT),
    repair_records: mergeList<Record<string, unknown> | string>(coolRepairSummaries, keptRepairObjects, WORKSHOP_LIST_LIMIT),
    self_check_grid: { ...prev.self_check_grid },
    pie_snapshots: pieSnapshots.slice(0, WORKSHOP_LIST_LIMIT).map((snap) => ({
      id: snap.id,
      savedAt: snap.savedAt,
      modeLabel: snap.modeLabel,
      summary: String(snap.summary || "").slice(0, 160),
      note: String(snap.note || "").slice(0, 140),
    })),
    custom_swaps: customSwaps.slice(0, WORKSHOP_LIST_LIMIT).map((swap) => ({
      id: swap.id,
      scene: normalizePhraseSceneLabel(swap.scene),
      raw_phrase: normalizePhraseText(swap.raw_phrase).slice(0, 120),
      child_reaction: String(swap.child_reaction || "").slice(0, 120),
      better_phrase: normalizePhraseText(swap.better_phrase).slice(0, 160),
    })),
    tonight_phrases: normalizedPhrases,
    referee_rewrites: refereeRewrites.slice(0, WORKSHOP_LIST_LIMIT).map((rec) => ({
      id: rec.id,
      quote: String(rec.quote || "").slice(0, 120),
      volume: clamp(rec.volume, 0, 10),
      reply: String(rec.reply || "").slice(0, 160),
      note: String(rec.note || "").slice(0, 120),
      savedAt: rec.savedAt,
    })),
    cool_down_notes: coolDownNotes.slice(0, WORKSHOP_LIST_LIMIT).map((rec) => ({
      id: rec.id,
      temp: clamp(rec.temp, 0, 10),
      body_parts: (Array.isArray(rec.body_parts) ? rec.body_parts : []).slice(0, 8),
      friend_text: String(rec.friend_text || "").slice(0, 140),
      self_notice: String(rec.self_notice || "").slice(0, 140),
      self_common: String(rec.self_common || "").slice(0, 140),
      self_kind: String(rec.self_kind || "").slice(0, 160),
      note: String(rec.note || "").slice(0, 120),
      savedAt: rec.savedAt,
    })),
  };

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
  return patch;
}

async function pushPatchWithRetry(
  buildNext: (base: PerfectionismCloudState) => PerfectionismCloudState,
  base: PerfectionismCloudState | null,
  version: number,
  ownerUserId: string,
  revision: number,
): Promise<PerfectionismSnapshot> {
  if (!ownerUserId || !isCurrentOwner(ownerUserId, revision)) throw new Error("Workshop account changed");
  const candidate = sanitizeCloudState(buildNext(sanitizeCloudState(base)));
  try {
    return await savePerfectionismState(candidate, version);
  } catch (error) {
    if (!(error instanceof DomainApiError) || error.status !== 409) throw error;
    if (!isCurrentOwner(ownerUserId, revision)) throw new Error("Workshop account changed");
    const details = error.details as PerfectionismSnapshot | undefined;
    const latest = details && details.state ? details : await getPerfectionismState();
    if (!isCurrentOwner(ownerUserId, revision)) throw new Error("Workshop account changed");
    const reapplied = sanitizeCloudState(buildNext(sanitizeCloudState(latest.state)));
    return savePerfectionismState(reapplied, latest.version);
  }
}

/**
 * 工坊 5 合 1 云同步 hook（CompanionTopicPage 使用）。
 */
export function usePerfectionismCloudSync(
  local: WorkshopLocalState,
  applyPatch: (patch: WorkshopCloudPatch) => void,
): CloudSyncStatus {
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
        baseRef.current = sanitizeCloudState(remote.state);
        if (meta.dirty && meta.state) {
          const saved = await pushPatchWithRetry(
            (latest) => mergeCloudAndLocal(latest, meta.state!),
            remote.state,
            remote.version,
            meta.owner_user_id,
            revision,
          );
          if (!isActive()) return;
          versionRef.current = saved.version;
          baseRef.current = sanitizeCloudState(saved.state);
          writeMeta({ owner_user_id: userId, version: saved.version, dirty: false, state: baseRef.current }, false);
        } else {
          writeMeta({ owner_user_id: userId, version: remote.version, dirty: false, state: baseRef.current }, false);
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
    writeMeta({ owner_user_id: userId, version: versionRef.current, dirty: true, state: next });
    if (!userId) return;

    const snapshotLocal = localRef.current;
    const timer = window.setTimeout(() => {
      timerRef.current = null;
      if (!isCurrentOwner(userId, revision)) return;
      setStatus("saving");
      pushPatchWithRetry(
        (latest) => buildCloudState(snapshotLocal, latest),
        baseRef.current,
        versionRef.current,
        userId,
        revision,
      )
        .then((saved) => {
          if (!isCurrentOwner(userId, revision)) return;
          versionRef.current = saved.version;
          baseRef.current = sanitizeCloudState(saved.state);
          writeMeta({ owner_user_id: userId, version: saved.version, dirty: false, state: baseRef.current }, false);
          setStatus("synced");
        })
        .catch(() => {
          if (isCurrentOwner(userId, revision)) setStatus("offline");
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
  toggleTonightPhrase: (phrase: string) => boolean;
  toggleSavedCard: (cardId: string) => boolean;
  toggleReadCard: (cardId: string) => boolean;
  markCardRead: (cardId: string) => void;
}

/**
 * 内容库收藏闭环 hook（CompanionLibraryPage 使用）：
 * 与松动完美工坊共享同一 `/api/perfectionism/state` 与本机缓存，修改收藏/已读/今晚试一句绝不覆盖工坊记录。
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

  const baseRef = useRef<PerfectionismCloudState | null>(readMeta(userId).state);
  const versionRef = useRef<number>(readMeta(userId).version);
  const timerRef = useRef<number | null>(null);
  const latestListsRef = useRef({ tonightPhrases, savedCardIds, readCardIds });
  latestListsRef.current = { tonightPhrases, savedCardIds, readCardIds };
  const pendingRef = useRef<{
    tonightPhrases: string[];
    savedCardIds: string[];
    readCardIds: string[];
  } | null>(null);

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
    const meta = readMeta(userId);
    versionRef.current = meta.version;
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
        if (meta.dirty && meta.state) {
          const saved = await pushPatchWithRetry(
            (latest) => mergeCloudAndLocal(latest, meta.state!),
            remoteClean,
            remote.version,
            userId,
            revision,
          );
          if (!isActive()) return;
          versionRef.current = saved.version;
          const cleanSaved = sanitizeCloudState(saved.state);
          writeMeta({ owner_user_id: userId, version: saved.version, dirty: false, state: cleanSaved }, false);
          hydrateFromState(cleanSaved);
        } else {
          writeMeta({ owner_user_id: userId, version: remote.version, dirty: false, state: remoteClean }, false);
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
      writeMeta({ owner_user_id: userId, version: versionRef.current, dirty: true, state: patched });

      if (!userId) return;
      pendingRef.current = {
        tonightPhrases: nextTonight,
        savedCardIds: nextSaved,
        readCardIds: nextRead,
      };
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
      timerRef.current = window.setTimeout(() => {
        timerRef.current = null;
        const payload = pendingRef.current;
        if (!payload || !isCurrentOwner(userId, revision)) return;
        setSyncStatus("saving");
        pushPatchWithRetry(
          (latest) => ({
            ...latest,
            tonight_phrases: payload.tonightPhrases.slice(0, PHRASE_LIST_LIMIT),
            saved_knowledge_card_ids: sanitizeStringIds(payload.savedCardIds, CARD_ID_LIMIT),
            read_knowledge_card_ids: sanitizeStringIds(payload.readCardIds, CARD_ID_LIMIT),
          }),
          baseRef.current,
          versionRef.current,
          userId,
          revision,
        )
          .then((saved) => {
            if (!isCurrentOwner(userId, revision)) return;
            versionRef.current = saved.version;
            const cleanSaved = sanitizeCloudState(saved.state);
            baseRef.current = cleanSaved;
            writeMeta({ owner_user_id: userId, version: saved.version, dirty: false, state: cleanSaved }, false);
            setSyncStatus("synced");
          })
          .catch(() => {
            if (isCurrentOwner(userId, revision)) setSyncStatus("offline");
          });
      }, 600);
    },
    [userId, revision],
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
 * 按需加载（enabled=true 时才拉取云端），仅覆写 weekly_plan_anchors 键，完整保留工坊与内容库全部字段。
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

  const baseRef = useRef<PerfectionismCloudState | null>(readMeta(userId).state);
  const versionRef = useRef<number>(readMeta(userId).version);
  const timerRef = useRef<number | null>(null);
  const fetchedKeyRef = useRef<string>("");
  const latestDataRef = useRef<WeeklyPlanAnchorsState>(planAnchors);
  latestDataRef.current = planAnchors;
  const pendingRef = useRef<WeeklyPlanAnchorsState | null>(null);

  const hydrateFromState = useCallback((state: PerfectionismCloudState | null) => {
    const clean = sanitizeCloudState(state);
    baseRef.current = clean;
    const next = parseWeeklyPlanAnchors(clean.weekly_plan_anchors);
    latestDataRef.current = next;
    setPlanAnchors(next);
  }, []);

  useEffect(() => {
    const meta = readMeta(userId);
    versionRef.current = meta.version;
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
        if (meta.dirty && meta.state) {
          const saved = await pushPatchWithRetry(
            (latest) => mergeCloudAndLocal(latest, meta.state!),
            remoteClean,
            remote.version,
            userId,
            revision,
          );
          if (!isActive()) return;
          versionRef.current = saved.version;
          const cleanSaved = sanitizeCloudState(saved.state);
          writeMeta({ owner_user_id: userId, version: saved.version, dirty: false, state: cleanSaved }, false);
          hydrateFromState(cleanSaved);
        } else {
          writeMeta({ owner_user_id: userId, version: remote.version, dirty: false, state: remoteClean }, false);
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

  const scheduleCommit = useCallback(
    (next: WeeklyPlanAnchorsState) => {
      const normalized: WeeklyPlanAnchorsState = {
        weekStep: normalizeWeekStep(next.weekStep),
        selectedCardIds: sanitizeStringIds(next.selectedCardIds, 3),
        anchors: next.anchors.slice(0, 6),
        updatedAt: new Date().toISOString(),
      };
      latestDataRef.current = normalized;
      setPlanAnchors(normalized);

      const latestMeta = readMeta(userId);
      const currentBase = sanitizeCloudState(latestMeta.state || baseRef.current);
      const serialized = serializeWeeklyPlanAnchors(normalized);
      const patched: PerfectionismCloudState = sanitizeCloudState({
        ...currentBase,
        weekly_plan_anchors: serialized,
      });
      baseRef.current = patched;
      writeMeta({ owner_user_id: userId, version: versionRef.current, dirty: true, state: patched });

      if (!userId) return;
      pendingRef.current = normalized;
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
      timerRef.current = window.setTimeout(() => {
        timerRef.current = null;
        const payload = pendingRef.current;
        if (!payload || !isCurrentOwner(userId, revision)) return;
        setSyncStatus("saving");
        pushPatchWithRetry(
          (latest) => ({
            ...latest,
            weekly_plan_anchors: serializeWeeklyPlanAnchors(payload),
          }),
          baseRef.current,
          versionRef.current,
          userId,
          revision,
        )
          .then((saved) => {
            if (!isCurrentOwner(userId, revision)) return;
            versionRef.current = saved.version;
            const cleanSaved = sanitizeCloudState(saved.state);
            baseRef.current = cleanSaved;
            writeMeta({ owner_user_id: userId, version: saved.version, dirty: false, state: cleanSaved }, false);
            setSyncStatus("synced");
          })
          .catch(() => {
            if (isCurrentOwner(userId, revision)) setSyncStatus("offline");
          });
      }, 600);
    },
    [userId, revision],
  );

  const setWeekStep = useCallback(
    (step: 1 | 2 | 3 | 4) => {
      const cur = latestDataRef.current;
      scheduleCommit({ ...cur, weekStep: step });
    },
    [scheduleCommit],
  );

  const setSelectedCardIds = useCallback(
    (cardIds: string[]) => {
      const cur = latestDataRef.current;
      scheduleCommit({ ...cur, selectedCardIds: sanitizeStringIds(cardIds, 3) });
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
        scheduleCommit({
          ...cur,
          selectedCardIds: cur.selectedCardIds.filter((id) => id !== clean),
        });
        return false;
      }
      if (cur.selectedCardIds.length >= 3) return false;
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
    setWeekStep,
    setSelectedCardIds,
    toggleSelectedCard,
    addIfThenAnchor,
    removeIfThenAnchor,
  };
}
