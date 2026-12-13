# Author: Antigravity | Date: 2026-12-13 | Tool created by Antigravity
"""P16-05 图 2 & 图 4 深度可视化改造回归与契约测试。"""

import json
from pathlib import Path
import re
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[2]
MP = ROOT / "apps" / "miniprogram"


def _run_node(script: str) -> dict:
    proc = subprocess.run(
        ["node", "-e", script],
        cwd=str(ROOT),
        capture_output=True,
        text=True,
        encoding="utf-8",
        check=False,
    )
    assert proc.returncode == 0, f"Node script failed:\nSTDOUT:\n{proc.stdout}\nSTDERR:\n{proc.stderr}"
    lines = [line for line in proc.stdout.splitlines() if line.strip()]
    return json.loads(lines[-1]) if lines else {}


def test_api_deep_report_window_days_contract():
    script = r"""
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

const storage = new Map([['auth_token', 'tok-1'], ['auth_user', { id: 'u1' }]]);
const calls = [];
const wx = {
  getStorageSync: k => storage.get(k) ?? '',
  setStorageSync: (k, v) => storage.set(k, v),
  removeStorageSync: k => storage.delete(k),
  request(opts) {
    calls.push({ url: opts.url, method: opts.method, data: opts.data, header: opts.header });
    opts.success({ statusCode: 200, data: { ok: true, data: { ok: true } } });
  },
};
const auth = {
  getAuthUser: () => storage.get('auth_user'),
  isLoggedIn: () => true,
  captureAuthSession: () => ({ userId: 'u1', token: 'tok-1' }),
  isCurrentAuthSession: () => true,
};
const filename = path.resolve('apps/miniprogram/services/api.js');
const mod = { exports: {} };
vm.runInNewContext(fs.readFileSync(filename, 'utf8'), {
  wx, console, module: mod, getCurrentPages: () => [{}],
  require(name) {
    if (name === './userIdentity') return { getAnonymousUserId: () => 'guest' };
    if (name === '../utils/authGuard') return auth;
    if (name === '../utils/serviceConsent') return { ensureServiceConsent: async () => true };
    if (name === './cloudConfig') return { DEFAULT_CLOUD_CONFIG: {}, getCloudConfig: () => ({ useLocalHttp: true, localHttpBaseUrl: 'http://localhost:5000' }) };
    throw new Error('Unexpected require ' + name);
  },
}, { filename });

(async () => {
  const api = mod.exports.createSafeHomeApi();
  await api.getDeepReportPreview();
  await api.getLatestDeepReport();
  await api.generateDeepReport();
  await api.getDeepReportPreview({ window_days: 7 });
  await api.getLatestDeepReport({ window_days: 90 });
  await api.generateDeepReport({ window_days: 30 });
  await api.getDeepReportPreview({ window_days: 14 });
  await api.generateDeepReport({ window_days: true });

  assert.equal(calls[0].url, 'http://localhost:5000/api/deep-report/preview');
  assert.equal(calls[0].method, 'GET');
  assert.equal(calls[0].header.Authorization, 'Bearer tok-1');
  assert.equal(calls[1].url, 'http://localhost:5000/api/deep-report/latest');
  assert.equal(calls[2].url, 'http://localhost:5000/api/deep-report');
  const plain = v => JSON.parse(JSON.stringify(v));
  assert.equal(calls[2].method, 'POST');
  assert.deepEqual(plain(calls[2].data), {});

  assert.equal(calls[3].url, 'http://localhost:5000/api/deep-report/preview?window_days=7');
  assert.equal(calls[4].url, 'http://localhost:5000/api/deep-report/latest?window_days=90');
  assert.equal(calls[5].url, 'http://localhost:5000/api/deep-report');
  assert.equal(calls[5].method, 'POST');
  assert.deepEqual(plain(calls[5].data), { window_days: 30 });

  assert.equal(calls[6].url, 'http://localhost:5000/api/deep-report/preview');
  assert.deepEqual(plain(calls[7].data), {});
  for (const c of calls) {
    assert.ok(!c.url.includes('user_id='), 'must not pass user_id in query');
    assert.ok(!(c.data && Object.prototype.hasOwnProperty.call(c.data, 'user_id')), 'must not pass user_id in body');
  }
  console.log(JSON.stringify({ count: calls.length }));
})().catch((e) => { console.error(e); process.exit(1); });
"""
    res = _run_node(script)
    assert res["count"] == 8


def test_thermometer_curve_zero_sparse_and_90d_bucketing():
    script = r"""
const assert = require('node:assert/strict');
const curve = require('./apps/miniprogram/utils/thermometer-curve.js');

assert.equal(curve.clampLevel(0), 0);
assert.equal(curve.clampLevel('0'), 0);
assert.equal(curve.clampLevel(10), 10);
assert.equal(curve.clampLevel(14), 10);
assert.equal(curve.clampLevel(-2), 0);
assert.equal(curve.clampLevel(null), null);
assert.equal(curve.clampLevel(undefined), null);
assert.equal(curve.clampLevel(''), null);
assert.equal(curve.clampLevel(false), null);
assert.equal(curve.clampLevel(true), null);

const trend = curve.buildTrendPoints('7d', {
  daily_series: [
    { date: '2026-12-08', avg: 0, count: 1, min: 0, max: 0, latest_emotion: '平静', latest_note: '今天顺顺的' },
    { date: '2026-12-09', avg: null, latest_level: null, count: 0 },
  ],
});
assert.equal(trend[0].level, 0);
assert.equal(trend[0].levelInt, 0);
assert.equal(trend[0].date, '2026-12-08');
assert.ok(trend[0].displayLevel.includes('0 分平静'));
assert.equal(trend[1].level, null);
assert.equal(trend[1].levelInt, null);

const days90 = [];
for (let i = 0; i < 90; i += 1) {
  const day = String((i % 28) + 1).padStart(2, '0');
  const month = String(Math.floor(i / 28) + 9).padStart(2, '0');
  let med = null, count = 0;
  if (i === 0) { med = 0; count = 1; }
  else if (i === 2) { med = 4; count = 1; }
  else if (i === 6) { med = 0; count = 1; }
  days90.push({ date: `2026-${month}-${day}`, median_intensity: med, count });
}
const b90 = curve.buildPeriodCurvePoints(days90, 90);
assert.equal(b90.length, 30);
assert.equal(b90[0].level, 2); // median of [0, 4], ignoring null at i=1
assert.deepEqual(b90[0].dayIndices, [0, 1, 2]);
assert.equal(b90[1].level, null); // all 3 empty -> null, never fabricated 0
assert.equal(b90[2].level, 0); // real 0 calm bucket preserved

// Canvas sparse rendering check
const ops = [];
const ctx = {
  _fillStyle: '',
  set fillStyle(v) { this._fillStyle = v; },
  get fillStyle() { return this._fillStyle; },
  strokeStyle: '', lineWidth: 1, lineCap: '', lineJoin: '', font: '', textAlign: '', textBaseline: '',
  clearRect() {}, save() {}, restore() {}, setLineDash() {},
  createLinearGradient() { return { addColorStop() {} }; },
  beginPath() { ops.push({ op: 'beginPath' }); },
  closePath() { ops.push({ op: 'closePath' }); },
  moveTo(x, y) { ops.push({ op: 'moveTo', x, y }); },
  lineTo(x, y) { ops.push({ op: 'lineTo', x, y }); },
  bezierCurveTo(a, b, c, d, x, y) { ops.push({ op: 'bezier', x, y }); },
  arc(x, y, r) { ops.push({ op: 'arc', x, y, r, fill: this._fillStyle }); },
  fill() { ops.push({ op: 'fill', style: this._fillStyle }); },
  stroke() { ops.push({ op: 'stroke', style: this.strokeStyle }); },
  fillText() {},
};
const sparse = [
  { label: '12/1', level: 0, levelInt: 0 },
  { label: '12/2', level: null, levelInt: null },
  { label: '12/3', level: null, levelInt: null },
  { label: '12/4', level: 6, levelInt: 6 },
  { label: '12/5', level: 8, levelInt: 8 },
];
const coords = curve.drawThermometerRibbon(ctx, 300, 148, sparse, 0);
assert.equal(coords.length, 3);
assert.deepEqual(coords.map(c => c.index), [0, 3, 4]);
// Calm 0 point sits on bottom baseline (pT=14, pH=106 -> y=120)
assert.equal(coords[0].y, 120);
// Verify gap slot preserved: index 3 x is > midpoint of chart
assert.ok(coords[1].x > 160);
// Verify no line connects coords[0] across the null gap to coords[1]
const ribbonStrokes = [];
let curMove = null;
for (const o of ops) {
  if (o.op === 'moveTo') curMove = o;
  if ((o.op === 'lineTo' || o.op === 'bezier') && curMove && Math.abs(curMove.x - coords[0].x) < 1 && Math.abs(o.x - coords[1].x) < 1) {
    ribbonStrokes.push([curMove, o]);
  }
}
assert.equal(ribbonStrokes.length, 0, 'must not draw a bridge line across null gaps');
// Verify calm 0 dot uses celadon #8FC6B8
const dotFills = ops.filter(o => o.op === 'fill').map(o => o.style);
assert.ok(dotFills.includes('#8FC6B8'), 'real 0 point must use soft calm celadon #8FC6B8');
console.log(JSON.stringify({ coords: coords.length, buckets: b90.length }));
"""
    res = _run_node(script)
    assert res == {"coords": 3, "buckets": 30}


def test_weekly_report_race_404_403_high_risk_and_weekly_ribbon():
    script = r"""
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const { createRequire } = require('node:module');

const storage = new Map();
const toasts = [];
const navs = [];
let canvasDraws = 0;

function makeCtx() {
  return {
    setTransform() {}, clearRect() {}, save() {}, restore() {}, setLineDash() {},
    createLinearGradient() { return { addColorStop() {} }; },
    beginPath() {}, closePath() {}, moveTo() {}, lineTo() {}, bezierCurveTo() {},
    arc() {}, fill() {}, stroke() {}, fillText() {},
  };
}
const wx = {
  getStorageSync: k => storage.get(k) ?? '',
  setStorageSync: (k, v) => storage.set(k, JSON.parse(JSON.stringify(v))),
  removeStorageSync: k => storage.delete(k),
  showToast: o => toasts.push(o),
  navigateTo: o => navs.push(o.url),
  redirectTo: o => navs.push(o.url),
  switchTab: o => navs.push(o.url),
  reLaunch: o => navs.push(o.url),
  getWindowInfo: () => ({ pixelRatio: 2 }),
  createSelectorQuery() {
    let sel = '';
    const q = {
      in() { return q; },
      select(s) { sel = s; return q; },
      fields() {
        return {
          exec(cb) {
            canvasDraws += 1;
            cb([{ node: { width: 0, height: 0, getContext: () => makeCtx() }, width: 300, height: 132, left: 20 }]);
          },
        };
      },
      boundingClientRect(cb) {
        return { exec() { cb({ left: 20, width: 300, height: 132 }); } };
      },
    };
    return q;
  },
};

const auth = {
  getAuthUser: () => storage.get('auth_user') || null,
  isLoggedIn: () => Boolean(storage.get('auth_token')),
  captureAuthSession: () => ({ userId: String((storage.get('auth_user') || {}).id || ''), token: storage.get('auth_token') || '' }),
  requireLogin: () => Boolean(storage.get('auth_token')),
};
auth.isCurrentAuthSession = s => Boolean(s) && s.userId === auth.captureAuthSession().userId && s.token === auth.captureAuthSession().token;
function login(id) { storage.set('auth_token', 'tok-' + id); storage.set('auth_user', { id }); }

let suppressed = false;
const safety = {
  applyRiskAssessment(p) { if (p && p.commerce_suppression && p.commerce_suppression.suppressed) suppressed = true; },
  isCommerceSuppressed: () => suppressed,
  getSuppression: () => (suppressed ? { suppressed: true } : null),
};

const api = {
  trackProductEvent: async () => ({}),
  getWeeklyReport: async () => ({
    week_start: '2026-12-07', week_end: '2026-12-13',
    completed_cards: [], practice_pairs: [], top_intensity_moments: [],
    frequent_scenes: [], frequent_emotions: [], common_patterns: [],
    thermometer_summary: { count: 2, avg_intensity: 3 },
  }),
  getProgressSummary: async () => ({ stability_status: 'converging', summary_text: '稳步积累', next_action: '继续观察' }),
  getPersonalBaseline: async () => null,
  getPeerSceneCounts: async () => ({ items: [] }),
  getEmotionThermometerTrend: async () => ({
    daily_series: [
      { date: '2026-12-06', avg: 8, count: 1, min: 8, max: 8, latest_emotion: '焦虑' }, // prior week: MUST be excluded
      { date: '2026-12-07', avg: 0, count: 1, min: 0, max: 0, latest_emotion: '平静', latest_note: '周一安稳' },
      { date: '2026-12-10', avg: 6, count: 2, min: 5, max: 7, latest_emotion: '着急', latest_note: '周四赶作业' },
    ],
  }),
  listAssessmentResults: async () => ({ items: [] }),
  getDeepReportPreview: async () => ({ eligible: true, entitled: true, record_count: 5, window_days: 30 }),
  getLatestDeepReport: async () => null,
  generateDeepReport: async () => null,
  getCommerceSkus: async () => ({ enabled: true, items: [] }),
};

function loadWeeklyPage() {
  const filename = path.resolve('apps/miniprogram/pages/weekly-report/index.js');
  const nativeRequire = createRequire(filename);
  let def;
  const ctx = {
    wx, console, Date, Promise,
    Page: v => { def = v; },
    require(name) {
      if (name.endsWith('/services/api')) return { createSafeHomeApi: () => api };
      if (name.endsWith('/utils/authGuard')) return auth;
      if (name.endsWith('/utils/safetyState')) return safety;
      if (name.endsWith('/utils/commerce')) return { getPlatform: () => 'android' };
      if (name.endsWith('/utils/uiTheme')) return { getUiThemeClass: () => '' };
      return nativeRequire(name);
    },
  };
  vm.runInNewContext(fs.readFileSync(filename, 'utf8'), ctx, { filename });
  const page = { ...def, data: JSON.parse(JSON.stringify(def.data)) };
  page.setData = (vals, cb) => { Object.assign(page.data, vals); if (cb) cb(); };
  return page;
}

const defer = () => { let resolve, reject; const promise = new Promise((res, rej) => { resolve = res; reject = rej; }); return { promise, resolve, reject }; };
const settle = async () => { for (let i = 0; i < 30; i += 1) await Promise.resolve(); };

(async () => {
  // 1. Weekly date-window filter + 0 calm point + tap hit-test + legacy snapshot cleanup
  storage.set('safehome_saved_pattern_snapshots', [{ id: 'legacy-leak' }]);
  login('u1');
  const page = loadWeeklyPage();
  page.onLoad({});
  await settle();
  assert.equal(storage.has('safehome_saved_pattern_snapshots'), false, 'legacy unscoped key must be deleted');
  assert.equal(page.data.trendPoints.length, 2, 'prior-week 2026-12-06 must be excluded');
  assert.equal(page.data.trendPoints[0].date, '2026-12-07');
  assert.equal(page.data.trendPoints[0].level, 0);
  // Tap near first point (left=20, pL=32 -> clientX ~ 52)
  page.onTapWeeklyCanvas({ detail: { x: 52 } });
  assert.equal(page.data.selectedWeeklyIndex, 0);
  assert.ok(page.data.selectedWeeklyPoint.displayLevel.includes('0 分平静'));

  // 2. Race guard: 7 -> 90 -> 30 out-of-order resolution
  const d7 = defer(), d90 = defer(), d30 = defer();
  const seenPreviewDays = [];
  api.getDeepReportPreview = ({ window_days }) => {
    seenPreviewDays.push(window_days);
    if (window_days === 7) return d7.promise;
    if (window_days === 90) return d90.promise;
    return d30.promise;
  };
  api.getLatestDeepReport = async ({ window_days }) => ({ id: `rep-${window_days}`, user_id: 'u1', window_days, sections: {}, pattern_map: {} });
  page.onSelectDeepWindow({ detail: { windowDays: 7 } });
  page.onSelectDeepWindow({ detail: { windowDays: 90 } });
  page.onSelectDeepWindow({ detail: { windowDays: 30 } });
  d30.resolve({ eligible: true, entitled: true, window_days: 30, record_count: 8 });
  await settle();
  assert.equal(page.data.deepWindowDays, 30);
  assert.equal(page.data.deepReport.id, 'rep-30');
  // Now stale 7 and 90 arrive late -> MUST be dropped
  d7.resolve({ eligible: true, entitled: true, window_days: 7, record_count: 2 });
  d90.resolve({ eligible: true, entitled: true, window_days: 90, record_count: 20 });
  await settle();
  assert.equal(page.data.deepWindowDays, 30);
  assert.equal(page.data.deepReport.id, 'rep-30');

  // 3. Retry event object from <page-state bind:action="loadDeepTab"> keeps current 90d window
  api.getDeepReportPreview = async ({ window_days }) => { seenPreviewDays.push(`retry:${window_days}`); return { eligible: true, entitled: true, window_days }; };
  api.getLatestDeepReport = async () => null;
  page.setData({ deepWindowDays: 90 });
  await page.loadDeepTab({ type: 'action', detail: {} });
  assert.ok(seenPreviewDays.includes('retry:90'), 'event object must not reset window_days to 30');

  // 4. P0-3 Entitlement 403 blocks cached snapshot fallback & selection
  storage.set('safehome_saved_pattern_snapshots:u1', [{
    id: 'cached-30', user_id: 'u1', window_days: 30,
    snapshot: { id: 'cached-30', user_id: 'u1', window_days: 30, sections: {}, pattern_map: {} },
  }]);
  api.getDeepReportPreview = async () => ({ eligible: true, entitled: false, commerce_enabled: true, window_days: 30 });
  api.getLatestDeepReport = async () => { throw { status: 403, code: 'entitlement_required', message: '需要权益' }; };
  await page.loadDeepTab(30);
  assert.equal(page.data.deepHistoryBlocked, true);
  assert.equal(page.data.deepReport, null);
  assert.equal(page.data.historySnapshots.length, 0);
  page.onSelectHistorySnapshot({ detail: { id: 'cached-30' } });
  assert.equal(page.data.deepReport, null, '403 must block local snapshot bypass');

  // 5. P0-1 Production closed (404) locks everything & clears cached history
  api.getDeepReportPreview = async () => { throw { status: 404, code: 'not_found', message: '接口不存在' }; };
  await page.loadDeepTab(30);
  assert.equal(page.data.deepProductionClosed, true);
  assert.equal(page.data.deepHistoryBlocked, true);
  assert.equal(page.data.historySnapshots.length, 0);
  assert.ok(page.data.deepErrorMessage.includes('暂未开放'));
  let genCalled = false;
  api.generateDeepReport = async () => { genCalled = true; return {}; };
  await page.onGenerateDeepReport();
  assert.equal(genCalled, false, '404 closed must block generate');
  page.onSelectHistorySnapshot({ detail: { id: 'cached-30' } });
  assert.equal(page.data.deepReport, null, '404 closed must block history snapshot');

  // 6. Medium-risk commerce_suppression vs High-risk lock
  const page2 = loadWeeklyPage();
  suppressed = false;
  api.getDeepReportPreview = async () => ({
    eligible: true, entitled: false, commerce_enabled: true, show_support_first: false,
    commerce_suppression: { suppressed: true },
  });
  api.getLatestDeepReport = async () => null;
  await page2.loadDeepTab(30);
  assert.equal(page2.data.isHighRisk, false, 'medium-risk suppression must not mislabel user as high risk');
  assert.equal(page2.data.paywallSuppressed, true);

  // High-risk via weekly report suppresses canvas + deep actions + paywall
  const drawsBefore = canvasDraws;
  api.getWeeklyReport = async () => ({
    week_start: '2026-12-07', week_end: '2026-12-13',
    next_week_support: { label: '安全指引', url: '/pages/emergency-guide/index' },
    thermometer_summary: { count: 2, avg_intensity: 8 },
  });
  const page3 = loadWeeklyPage();
  page3.onLoad({});
  await settle();
  assert.equal(page3.data.isHighRisk, true);
  assert.equal(page3.data.selectedWeeklyPoint, null);
  assert.equal(canvasDraws, drawsBefore, 'high-risk weekly report must not draw decorative trend canvas');

  // Account switch isolation
  login('u2');
  page.onShow();
  await settle();
  assert.equal(page.data.historySnapshots.length, 0, 'user u2 must never see u1 snapshots');

  console.log(JSON.stringify({ ok: true }));
})().catch((e) => { console.error(e); process.exit(1); });
"""
    res = _run_node(script)
    assert res["ok"] is True


def test_deep_report_view_modules_sanitization_routes_and_high_risk():
    script = r"""
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const { createRequire } = require('node:module');

const navs = [];
const emitted = [];
let exportCalled = 0;
let suppressed = false;

const wx = {
  navigateTo: o => navs.push(o.url),
  redirectTo: o => navs.push(o.url),
  showToast() {},
  getWindowInfo: () => ({ pixelRatio: 2 }),
};
const safety = {
  subscribe: () => () => {},
  isCommerceSuppressed: () => suppressed,
};
const longImg = {
  wrapText: t => [String(t || '')],
  drawAndExportLongImage: () => { exportCalled += 1; },
};

function mountComponent(props = {}) {
  const filename = path.resolve('apps/miniprogram/components/deep-report-view/index.js');
  const nativeRequire = createRequire(filename);
  let def;
  const ctx = {
    wx, console, Date, Promise,
    Component: v => { def = v; },
    require(name) {
      if (name.endsWith('/utils/longImage')) return longImg;
      if (name.endsWith('/utils/safetyState')) return safety;
      return nativeRequire(name);
    },
  };
  vm.runInNewContext(fs.readFileSync(filename, 'utf8'), ctx, { filename });
  const data = JSON.parse(JSON.stringify(def.data));
  for (const [k, spec] of Object.entries(def.properties || {})) {
    data[k] = props[k] !== undefined ? props[k] : (spec && spec.value !== undefined ? JSON.parse(JSON.stringify(spec.value)) : null);
  }
  const inst = {
    data,
    ...def.methods,
    setData(vals, cb) { Object.assign(this.data, vals); if (cb) cb(); },
    triggerEvent(name, detail) { emitted.push({ name, detail }); },
    createSelectorQuery: () => null,
  };
  def.lifetimes.attached.call(inst);
  return inst;
}

// 1. 7d quick_trend progress bar (honest rolling wording, no 永不清零)
const p7 = mountComponent({
  windowDays: 7,
  preview: { window_days: 7, record_count: 2, threshold: 1, initial_threshold: 3, deepened_threshold: 7, unlock_stage: 'quick_trend', eligible: true },
  report: null,
});
assert.equal(p7.data.pp.stage, 'quick_trend');
assert.ok(p7.data.pp.headline.includes('近 7 天'));
assert.ok(!p7.data.pp.headline.includes('永不清零'));

// 2. Full 30d visual modules + sanitization + 0% barWidth + factor_deltas + 7 workshops
const days30 = Array.from({ length: 30 }, (_, i) => ({
  date: `2026-11-${String((i % 28) + 1).padStart(2, '0')}`,
  count: i === 0 ? 1 : i === 29 ? 2 : 0,
  median_intensity: i === 0 ? 0 : i === 29 ? 7 : null,
  top_scene: i === 0 ? '情绪温度计记录' : i === 29 ? '写作业 LF-A' : '',
  records_preview: i === 29 ? [
    { slot: 'night', scene: '情绪温度计记录', intensity: 0, summary: 'CL-01 先停了三秒 · 没吼' },
    { slot: 'evening', scene: '晚饭', intensity: 7, summary: 'K-01 反复催促' },
  ] : [],
}));
const fullReport = {
  id: 'snap-30',
  window_days: 30,
  window: { start: '2026-11-14', end: '2026-12-13', days: 30 },
  permanently_readable: true,
  safety: { show_support_first: false },
  period_series: { available: true, window_days: 30, days: days30 },
  hourly_drain_profile: {
    available: true,
    slots: [
      { slot: 'morning', count: 1, median_intensity: 0, drain_score: 0, top_scene: '情绪温度计记录' },
      { slot: 'night', count: 4, median_intensity: 8, drain_score: 2.8, top_scene: '作业催促' },
    ],
  },
  previous_period_comparison: {
    available: true, window_days: 30, median_delta: -1.5,
    factor_deltas: [
      { code: 'LF-A', label: 'LF-A 高标准苛责', current_pct: 32, previous_pct: 38, delta_pct: -6 },
      { code: 'LF-B', label: '催促控制', current_pct: 0, previous_pct: 10, delta_pct: -10 },
      { code: 'LF-C', label: '情绪压抑', current_pct: 20, previous_pct: 20, delta_pct: 0 },
    ],
  },
  pattern_map: {
    five_factor_available: true,
    five_factor_profile: [
      { code: 'LF-A', label: 'LF-A 高标准苛责', relative_share: 0.32 },
      { code: 'LF-B', label: '催促控制', relative_share: 0 },
      { code: 'LF-C', label: '情绪压抑', relative_share: 0.2 },
    ],
    top_drain_windows: [
      { scene: '情绪温度计记录', slot: 'morning', count: 3, median_intensity: 2 },
      { scene: '写作业', slot: 'night', count: 4, median_intensity: 8 },
    ],
    protective_strengths: { already_doing_well: ['E-001 能在发火前停三秒'] },
    two_week_micro_route: { week_1: { focus_factor_label: 'LF-A 松动完美', micro_action: '晚饭后留 5 分钟缓冲' } },
  },
  sections: {
    scene_words: {
      available: true,
      items: [
        { scene: '情绪温度计记录', top_emotions: ['烦躁'], median_intensity: 4 },
        { scene: '写作业', top_emotions: ['着急', '无力'], median_intensity: 0 },
      ],
    },
    own_words: { available: true, by_scene: { '情绪温度计记录': ['PBA L2 我其实只是累了 · 想喘口气'] } },
  },
  workshop_reflection_summary: {
    top_effective_cards: [{ card_id: 'K-01', title: 'K-01 60秒降温', practice_count: 4, median_drop: 0 }],
    pie_shift: { available: true, snapshot_count: 2, earliest_summary: '育儿70%', latest_summary: '自我30%' },
    experiment_evidence: { available: true, completed_count: 2, pending_count: 1, avg_severity_drop: 2.5 },
    referee_volume_trend: { available: true, count: 3, latest_volume: 4, avg_volume: 5.5, latest_reply: '我已经在尽力' },
    rule_summary: { available: true, total_count: 2, guide_count: 1, error_layer_count: 1, latest_guide: '先保证睡眠' },
    bedtime_summary: { available: true, total_count: 3, drawer_put_count: 2, morning_checked_count: 1, recent_steady_things: ['没发火'] },
    prevention_summary: { available: true, comparison_count: 2, comparison_avg_drop: 1.5, handoff_count: 3, handoff_worked_count: 2 },
    repair_summary: { available: true, total_count: 2, warmth_count: 2, latest_sentence: '刚才妈妈声音大了' },
    self_check_diff: { available: true, eased_tiles: ['CL-02 作业必须全对'], new_tiles: ['睡前自责'], steady_tiles: [] },
    assessment_longitudinal_diff: { available: true, scales: [{ worksheet_id: 's1', scale_title: 'SCS 自我关怀', previous_score: 0, latest_score: 2, days_apart: 14, delta: 2, direction_label: '略有上升' }] },
  },
};

const comp = mountComponent({ windowDays: 30, report: fullReport, preview: { window_days: 30, record_count: 10, unlock_stage: 'deepened' } });
const rv = comp.data.rv;
assert.equal(rv.cMode, 'month');
assert.equal(rv.cells.length, 35); // 30 days + 5 inert pads
assert.equal(rv.pDays[0].tone, 'calm');
assert.equal(rv.pDays[0].iTxt, '0 分平静');
assert.equal(rv.pDays[0].scene, '日常温度快记');
assert.equal(comp.data.selIdx, 29);
assert.equal(comp.data.selDay.previews[0].scene, '日常温度快记');
assert.equal(comp.data.selDay.previews[0].iTxt, '0 分平静');
assert.ok(!comp.data.selDay.previews[0].summary.includes('CL-01'));
assert.ok(!comp.data.selDay.previews[0].summary.includes('\u00b7'));

// Tapping empty day does nothing; tapping calm day 0 selects it
comp.onTapCalendarDay({ currentTarget: { dataset: { dayIndex: 5 } } });
assert.equal(comp.data.selIdx, 29);
comp.onTapCalendarDay({ currentTarget: { dataset: { dayIndex: 0 } } });
assert.equal(comp.data.selIdx, 0);

// Module B: hourly drain normalization (> 1) + calm 0 slot + dirty scene excluded from dWins/sw
const morning = rv.hSlots.find(s => s.k === 'morning');
const night = rv.hSlots.find(s => s.k === 'night');
const daytime = rv.hSlots.find(s => s.k === 'daytime');
assert.equal(morning.tone, 'calm');
assert.ok(morning.meta.includes('中位 0 分平静'));
assert.equal(morning.scene, '日常温度快记');
assert.equal(night.bw, 100);
assert.equal(daytime.bw, 0);
assert.equal(rv.dWins.length, 1);
assert.equal(rv.dWins[0].scene, '写作业');
assert.equal(rv.sw.length, 1);
assert.ok(rv.sw[0].med.includes('0 分平静'));

// Module C: 0% barWidth is 0 (not 8); factor_deltas NOT * 100
assert.equal(rv.fac[0].pct, 32);
assert.equal(rv.fac[0].pLeft, 38);
assert.equal(rv.fac[0].dTxt, '-6 百分点');
assert.equal(rv.fac[0].dTone, 'down');
assert.ok(!rv.fac[0].lbl.includes('LF-A'));
assert.equal(rv.fac[1].pct, 0);
assert.equal(rv.fac[1].bw, 0, '0% factor must have barWidth 0, never 8');
assert.equal(rv.fac[2].dTxt, '持平');
assert.ok(rv.cmpTxt.includes('降 1.5 分'));

// Module D: practice_count + 0 drop + 8 workshop entries (prevention split into compare & handoff) + code scrubbing
assert.equal(rv.cards[0].drop, '中位变化不大（4 次）');
assert.ok(!rv.cards[0].title.includes('K-01'));
const wsKeys = Array.from(rv.ws, w => w.w);
assert.deepEqual(wsKeys, ['pie', 'experiment', 'referee', 'rule', 'bedtime', 'compare', 'handoff', 'repair']);
assert.equal(rv.sc.eaTxt, '作业必须全对');
assert.equal(rv.scales[0].score, '0 → 2');
assert.ok(!rv.scales[0].title.includes('SCS'));
assert.ok(!rv.well[0].includes('E-001'));
assert.ok(!rv.ow[0].lines[0].includes('PBA'));
assert.ok(!rv.ow[0].lines[0].includes('L2'));

// 2b. 90d calendar grid (91 cells with 1 pad) & 30 curve buckets
const days90 = Array.from({ length: 90 }, (_, i) => ({
  date: `2026-10-${String((i % 28) + 1).padStart(2, '0')}`,
  count: i === 0 ? 1 : 0,
  median_intensity: i === 0 ? 0 : null,
}));
const comp90 = mountComponent({
  windowDays: 90,
  report: { window_days: 90, period_series: { available: true, window_days: 90, days: days90 }, sections: {} },
});
assert.equal(comp90.data.rv.cMode, 'quarter');
assert.equal(comp90.data.rv.cells.length, 91);
assert.equal(comp90.data.rv.cells[90].pad, true);
assert.equal(comp90.data.rv.cPts.length, 30);

// Navigation routes
comp.onOpenPlan();
comp.onOpenCard({ currentTarget: { dataset: { cardId: 'K-01' } } });
comp.onOpenWorkshop({ currentTarget: { dataset: { workshop: 'handoff' } } });
comp.onOpenSelfCheck();
comp.onOpenAssessmentHistory();
comp.onOpenDiary();
comp.onOpenThermometer();
assert.deepEqual(navs, [
  '/subpackages/tools/pages/personalized-plan/index?tab=rhythm',
  '/pages/task-detail/index?card_id=K-01',
  '/subpackages/workshops/pages/workshop-hub/index?workshop=handoff',
  '/subpackages/ta/pages/therapeutic-assessment-issue/index?mode=self_check',
  '/subpackages/tools/pages/assessment-history/index',
  '/pages/diary-form/index',
  '/pages/thermometer/index',
]);

// 3. Empty reflection summary renders zero reflection section; five_factor_available=false shows calm reason
const sparseComp = mountComponent({
  windowDays: 7,
  report: {
    window_days: 7,
    pattern_map: { five_factor_available: false, five_factor_profile: [] },
    sections: {},
    workshop_reflection_summary: {},
  },
});
assert.equal(sparseComp.data.rv.fOk, false);
assert.equal(sparseComp.data.rv.refOk, false);

// 4. High-risk lock blocks export, generate, purchase, plan, window switch, snapshot selection
navs.length = 0; emitted.length = 0; exportCalled = 0;
const hrComp = mountComponent({ windowDays: 30, report: fullReport, highRisk: true });
assert.equal(hrComp.data.isSupportFirst, true);
hrComp.onExportImage();
hrComp.onGenerate();
hrComp.onPurchase();
hrComp.onOpenPlan();
hrComp.onSelectWindow({ currentTarget: { dataset: { days: 7 } } });
hrComp.onSelectSnapshot({ currentTarget: { dataset: { id: 'snap-30' } } });
assert.equal(exportCalled, 0, 'high risk must block long-image export');
assert.equal(emitted.length, 0, 'high risk must block all normal report events');
assert.equal(navs.length, 0, 'high risk must block normal report navigations');
hrComp.onOpenSupport();
assert.deepEqual(navs, ['/pages/emergency-guide/index']);

console.log(JSON.stringify({ ok: true }));
"""
    res = _run_node(script)
    assert res["ok"] is True

    # Mutually exclusive WXML check + no unsupported .join() in WXML
    wxml = (MP / "components" / "deep-report-view" / "index.wxml").read_text(encoding="utf-8")
    assert 'wx:if="{{isSupportFirst}}"' in wxml
    assert "<block wx:else>" in wxml
    assert wxml.index('wx:if="{{isSupportFirst}}"') < wxml.index("<block wx:else>")
    assert ".join(" not in wxml
    assert "跨月" not in wxml
    assert "永不清零" not in wxml


def test_paywall_sheet_sample_and_safety_lock():
    script = r"""
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

let suppressed = false;
let purchaseCalls = 0;
const emitted = [];

function mountPaywall(props = {}) {
  const filename = path.resolve('apps/miniprogram/components/paywall-sheet/index.js');
  let def;
  const ctx = {
    wx: { showToast() {} },
    console,
    Component: v => { def = v; },
    require(name) {
      if (name.endsWith('/services/api')) return { createSafeHomeApi: () => ({}) };
      if (name.endsWith('/utils/commerce')) return {
        canPurchase: () => true,
        formatPriceYuan: fen => (fen / 100).toFixed(2),
        getPlatform: () => 'android',
        purchase: async () => { purchaseCalls += 1; return { ok: true }; },
      };
      if (name.endsWith('/utils/safetyState')) return {
        subscribe: () => () => {},
        isCommerceSuppressed: () => suppressed,
        getSuppression: () => (suppressed ? { suppressed: true } : null),
      };
      throw new Error('Unexpected require ' + name);
    },
  };
  vm.runInNewContext(fs.readFileSync(filename, 'utf8'), ctx, { filename });
  const data = JSON.parse(JSON.stringify(def.data));
  for (const [k, spec] of Object.entries(def.properties || {})) {
    data[k] = props[k] !== undefined ? props[k] : (spec && spec.value !== undefined ? JSON.parse(JSON.stringify(spec.value)) : null);
  }
  const inst = {
    data,
    ...def.methods,
    setData(vals, cb) { Object.assign(this.data, vals); if (cb) cb(); },
    triggerEvent(name, detail) { emitted.push({ name, detail }); },
  };
  def.lifetimes.attached.call(inst);
  if (props.skus !== undefined && def.observers && def.observers.skus) def.observers.skus.call(inst, props.skus);
  return inst;
}

(async () => {
  const pw = mountPaywall({ show: true, skus: [{ id: 's1', name: '图谱', price_fen: 0, on_sale: false }] });
  const pctSum = pw.data.sampleMap.stressDimensions.reduce((a, b) => a + b.pct, 0);
  assert.equal(pctSum, 100, 'sample five-factor percentages must sum to 100');
  assert.equal(pw.data.sampleMap.drainSlots.length, 5);
  assert.equal(pw.data.hasSaleableSku, false, 'un-saleable SKU must not show buy button');
  await pw.onBuy({ currentTarget: { dataset: { sku: 's1' } } });
  assert.equal(purchaseCalls, 0);

  // Safety suppression blocks sheet & buy
  suppressed = true;
  emitted.length = 0;
  const blocked = mountPaywall({ show: true, skus: [{ id: 's2', name: '图谱', price_fen: 2900, on_sale: true }] });
  assert.equal(blocked.isBlocked(), true);
  assert.equal(blocked.data.effectiveShow, false);
  assert.ok(emitted.some(e => e.name === 'suppressed'));
  assert.ok(emitted.some(e => e.name === 'close'));
  await blocked.onBuy({ currentTarget: { dataset: { sku: 's2' } } });
  assert.equal(purchaseCalls, 0);
  console.log(JSON.stringify({ pctSum }));
})().catch((e) => { console.error(e); process.exit(1); });
"""
    res = _run_node(script)
    assert res["pctSum"] == 100


def test_p16_05_visual_redlines_lf_and_main_package_budget():
    mp_files = [
        MP / "services" / "api.js",
        MP / "utils" / "thermometer-curve.js",
        MP / "pages" / "weekly-report" / "index.js",
        MP / "pages" / "weekly-report" / "index.wxml",
        MP / "pages" / "weekly-report" / "index.wxss",
        MP / "components" / "deep-report-view" / "index.js",
        MP / "components" / "deep-report-view" / "index.wxml",
        MP / "components" / "deep-report-view" / "index.wxss",
        MP / "components" / "paywall-sheet" / "index.js",
        MP / "components" / "paywall-sheet" / "index.wxml",
        MP / "components" / "paywall-sheet" / "index.wxss",
    ]
    for path in mp_files:
        raw = path.read_bytes()
        assert b"\r" not in raw, f"CRLF detected in {path}"

    wxss_files = [p for p in mp_files if p.suffix == ".wxss"]
    for path in wxss_files:
        txt = path.read_text(encoding="utf-8")
        assert not re.search(r"#[0-9a-fA-F]{3,8}\b", txt), f"Raw hex color in {path}"
        assert "linear-gradient" not in txt and "radial-gradient" not in txt, f"Gradient in {path}"
        assert not re.search(r"font-weight\s*:\s*(bold|[789]\d{2})\b", txt), f"Bold font-weight in {path}"
        for m in re.finditer(r"font-size\s*:\s*(\d+(?:\.\d+)?)rpx", txt):
            assert float(m.group(1)) >= 26, f"Font size < 26rpx ({m.group(0)}) in {path}"

    for path in [p for p in mp_files if p.suffix == ".wxml"]:
        txt = path.read_text(encoding="utf-8")
        assert "\u00b7" not in txt, f"Middle dot found in {path}"

    for path in [
        MP / "pages" / "weekly-report" / "index.js",
        MP / "components" / "deep-report-view" / "index.js",
        MP / "components" / "paywall-sheet" / "index.js",
    ]:
        txt = path.read_text(encoding="utf-8")
        assert "\u00b7" not in txt, f"Literal middle dot found in {path}"

    # Main package hard budget <= 1,450,000 B
    gate = subprocess.run(
        [sys.executable, "-B", str(ROOT / "backend" / "scripts" / "check_miniprogram_release_gate.py"), "--max-main-bytes", "1450001"],
        cwd=str(ROOT),
        capture_output=True,
        text=True,
        encoding="utf-8",
        check=False,
    )
    assert gate.returncode == 0, f"Release gate failed:\n{gate.stdout}\n{gate.stderr}"
    payload = json.loads(gate.stdout)
    assert payload["ok"] is True
    assert payload["packages"]["main"]["bytes"] <= 1_450_000
