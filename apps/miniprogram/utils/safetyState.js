// Author: Antigravity | Date: 2026-12-01 | Tool created by Antigravity
// 客户端安全熔断状态：统一接收服务端 risk_assessment.commerce_suppression 或离线引擎结果，
// 把 72h 冷却 / 24h 滚动升级的截止时间持久化到本地，当次屏蔽只留在内存（随小程序进程结束）。
// 付费面板等商业元件只问 isCommerceSuppressed()，不各自解析风险结果，避免页面之间出现竞态漏出。
"use strict";

const { scopedStorageKey } = require("./perfectionismFlow");

const STORAGE_KEY = "safehome_safety_state";
const HOUR_MS = 3600 * 1000;
const SCOPE_HOURS = { global_72h_cooldown: 72, rolling_24h_escalation: 24 };

let sessionSuppressed = false;
let sessionReason = "";
let memoryState = null;
let memoryStateKey = "";
const listeners = [];

function nowMs(now) {
  const parsed = now ? Date.parse(now) : NaN;
  return Number.isFinite(parsed) ? parsed : Date.now();
}

function isFuture(iso, ms) {
  const t = iso ? Date.parse(iso) : NaN;
  return Number.isFinite(t) && t > ms;
}

function laterIso(a, b) {
  const ta = a ? Date.parse(a) : NaN;
  const tb = b ? Date.parse(b) : NaN;
  const validA = Number.isFinite(ta);
  const validB = Number.isFinite(tb);
  if (!validA) return validB ? b : "";
  if (!validB) return a;
  return tb > ta ? b : a;
}

function storageKey() {
  return scopedStorageKey(STORAGE_KEY);
}

function readStore() {
  const key = storageKey();
  if (memoryState && memoryStateKey === key) return memoryState;
  if (memoryStateKey && memoryStateKey !== key) {
    sessionSuppressed = false;
    sessionReason = "";
  }
  let stored = null;
  try {
    if (typeof wx !== "undefined" && typeof wx.getStorageSync === "function") stored = wx.getStorageSync(key);
  } catch (error) {
    stored = null;
  }
  memoryStateKey = key;
  memoryState = stored && typeof stored === "object" && !Array.isArray(stored) ? stored : {};
  return memoryState;
}

function writeStore(next) {
  const key = storageKey();
  memoryStateKey = key;
  memoryState = next;
  try {
    if (typeof wx !== "undefined" && typeof wx.setStorageSync === "function") wx.setStorageSync(key, next);
  } catch (error) {
    // 存储失败时仍保留内存态，当次使用期间熔断照常生效。
  }
}

function resetInMemory() {
  memoryState = null;
  memoryStateKey = "";
  sessionSuppressed = false;
  sessionReason = "";
  notify();
}

function getSuppression(now) {
  const ms = nowMs(now);
  const store = readStore();
  if (isFuture(store.cooldown_until_iso, ms)) {
    return { suppressed: true, scope: "global_72h_cooldown", until_iso: store.cooldown_until_iso };
  }
  if (isFuture(store.rolling_escalation_until_iso, ms)) {
    return { suppressed: true, scope: "rolling_24h_escalation", until_iso: store.rolling_escalation_until_iso };
  }
  if (sessionSuppressed) return { suppressed: true, scope: "current_session", until_iso: null, reason: sessionReason };
  return { suppressed: false, scope: "none", until_iso: null };
}

function isCommerceSuppressed(now) {
  return getSuppression(now).suppressed;
}

function notify() {
  const snapshot = getSuppression();
  listeners.slice().forEach((listener) => {
    try {
      listener(snapshot);
    } catch (error) {
      // 单个订阅方出错不影响其他订阅方收到熔断通知。
    }
  });
}

function subscribe(listener) {
  if (typeof listener !== "function") return () => {};
  listeners.push(listener);
  return () => {
    const index = listeners.indexOf(listener);
    if (index >= 0) listeners.splice(index, 1);
  };
}

function suppressCurrentSession(reason) {
  const changed = !sessionSuppressed;
  sessionSuppressed = true;
  sessionReason = String(reason || sessionReason || "current_session");
  if (changed) notify();
}

// ra：服务端 risk_assessment，或 generatedRiskRules.evaluateOfflineRisk / resolveOfflineConfirmation 的返回值。
function applyRiskAssessment(ra, options) {
  if (!ra || typeof ra !== "object") return getSuppression();
  const ms = nowMs(options && options.now);
  const store = Object.assign({}, readStore());
  const cs = ra.commerce_suppression && typeof ra.commerce_suppression === "object" ? ra.commerce_suppression : {};
  const engineState = ra.safety_state && typeof ra.safety_state === "object" ? ra.safety_state : null;
  const tier = ra.risk_tier || ra.risk_level || "";
  let scope = cs.scope || "none";
  if (tier === "high" && (scope === "none" || scope === "current_session")) scope = "global_72h_cooldown";
  if (scope === "none" && (cs.suppressed || ra.needs_confirmation || tier === "medium")) scope = "current_session";

  if (SCOPE_HOURS[scope]) {
    const field = scope === "global_72h_cooldown" ? "cooldown_until_iso" : "rolling_escalation_until_iso";
    // 未给截止时间时按规则时长补足；已给出但已过期（冷却结束后的复评）则不再续期。
    const until = cs.until_iso || (engineState && engineState[field]) || new Date(ms + SCOPE_HOURS[scope] * HOUR_MS).toISOString();
    if (isFuture(until, ms)) store[field] = laterIso(store[field], until);
  }
  if (engineState) store.engine_state = Object.assign({}, engineState);
  if (ra.risk_subtype && ra.risk_subtype !== "none") store.active_subtype = ra.risk_subtype;
  store.last_scope = scope;
  store.updated_at = new Date(ms).toISOString();
  writeStore(store);

  if (scope !== "none") sessionSuppressed = true;
  if (scope !== "none" && !sessionReason) sessionReason = scope;
  notify();
  return getSuppression(new Date(ms).toISOString());
}

// 离线引擎需要沿用的跨会话状态（cooldown_until_iso / active_subtype 等），供 evaluateOfflineRisk 与 resolveOfflineConfirmation 传入。
function getEngineState() {
  const store = readStore();
  return store.engine_state && typeof store.engine_state === "object" ? Object.assign({}, store.engine_state) : {};
}

function getActiveSubtype() {
  return readStore().active_subtype || "";
}

// 只解除当次屏蔽；72h 冷却与 24h 升级期内不受影响。
function clearSessionSuppression() {
  if (!sessionSuppressed) return getSuppression();
  sessionSuppressed = false;
  sessionReason = "";
  notify();
  return getSuppression();
}

// 用户在冷却期结束后主动选择“恢复日常练习”：清除已过期的截止时间与当次屏蔽。
// 冷却或升级仍在有效期内时拒绝恢复，返回 false。
function resumeNormalPractice(now) {
  const ms = nowMs(now);
  const store = Object.assign({}, readStore());
  if (isFuture(store.cooldown_until_iso, ms) || isFuture(store.rolling_escalation_until_iso, ms)) return false;
  delete store.cooldown_until_iso;
  delete store.rolling_escalation_until_iso;
  if (store.engine_state) {
    const engine = Object.assign({}, store.engine_state);
    delete engine.cooldown_until_iso;
    delete engine.rolling_escalation_until_iso;
    engine.recovery_prompt_eligible = false;
    store.engine_state = engine;
  }
  store.last_scope = "none";
  store.updated_at = new Date(ms).toISOString();
  writeStore(store);
  sessionSuppressed = false;
  sessionReason = "";
  notify();
  return true;
}

module.exports = {
  STORAGE_KEY,
  isCommerceSuppressed,
  getSuppression,
  applyRiskAssessment,
  suppressCurrentSession,
  clearSessionSuppression,
  resetInMemory,
  resumeNormalPractice,
  getEngineState,
  getActiveSubtype,
  subscribe,
};
