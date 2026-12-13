// Author: Antigravity | Date: 2026-12-13 | Tool created by Antigravity
const { createSafeHomeApi } = require("../../services/api");
const { requireLogin, getAuthUser, isLoggedIn, captureAuthSession, isCurrentAuthSession } = require("../../utils/authGuard");
const { getPlatform } = require("../../utils/commerce");
const { buildTrendPoints, drawThermometerRibbon } = require("../../utils/thermometer-curve");
const { getUiThemeClass } = require("../../utils/uiTheme");
const safetyState = require("../../utils/safetyState");
const api = createSafeHomeApi();
const SAVED_SNAPSHOTS_KEY = "safehome_saved_pattern_snapshots";
const CLOSED_MSG = "个人养育压力模式图谱当前暂未开放。日常记录、情绪温度计与本周复盘均可正常使用。";
const LBL = {
 general_support: "日常陪伴线索", high_demand_language: "要求较密集", repeated_prompting: "重复提醒",
 three_second_pause: "开口前停三秒", one_open_question: "一次只问一个开放问题",
 validation_before_advice: "先回应感受，再讨论办法", emotion_naming: "给情绪起一个名字", nonjudgmental_response: "减少评判，先描述事实",
};
const PROG = { insufficient: "记录还不够", fluctuating: "仍在观察", converging: "开始形成线索", stable: "较稳定", low_confidence: "暂不归纳" };
const nDays = (v) => (+v === 7 || +v === 30 || +v === 90 ? +v : 30);
const sDays = (it) => { const s = (it && it.snapshot) || it || {}; return nDays((it && it.window_days) || s.window_days || (s.window && s.window.days)); };
const is404 = (e) => Boolean(e && (e.status === 404 || e.statusCode === 404));
const is403 = (e) => Boolean(e && (e.status === 403 || e.statusCode === 403 || e.code === "entitlement_required"));
const uLbl = (v, fb = "可继续观察的线索") => { const k = String(v || "").trim(); return !k ? fb : LBL[k] || (/^[a-z0-9_:-]+$/i.test(k) ? fb : k); };
const fPairs = (a = []) => a.map((x) => ({ name: uLbl(x[0]), count: x[1] }));
const dTone = (dir, d) => (typeof d === "number" && Number.isFinite(d) ? (d > 0 ? "up" : d < 0 ? "down" : "flat") : /[升高增]/.test(String(dir || "")) ? "up" : /[降低减]/.test(String(dir || "")) ? "down" : "flat");
const md = (v) => { const m = String(v || "").match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? `${+m[2]}月${+m[3]}日` : String(v || ""); };
const fTime = (v) => { const s = String(v || ""), m = s.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T\s](\d{2}):(\d{2}))?/); return m ? `${+m[2]}月${+m[3]}日${m[4] ? ` ${m[4]}:${m[5]}` : ""}` : s.slice(0, 16); };
const toast = (title, icon = "none") => wx.showToast && wx.showToast({ title, icon });
function readSavedSnapshots(days) {
 try {
  wx.removeStorageSync(SAVED_SNAPSHOTS_KEY);
  const uid = isLoggedIn() && String((getAuthUser() || {}).id || "");
  if (!uid) return [];
  const raw = wx.getStorageSync(`${SAVED_SNAPSHOTS_KEY}:${uid}`);
  const list = Array.isArray(raw) ? raw.filter((it) => it && it.user_id === uid && it.snapshot && String(it.snapshot.user_id || "") === uid) : [];
  return days ? list.filter((it) => sDays(it) === nDays(days)) : list;
 } catch (e) { return []; }
}
function storeSavedSnapshot(snap, sid = "") {
 const all = readSavedSnapshots(), uid = String(sid || (isLoggedIn() && (getAuthUser() || {}).id) || "");
 if (!uid || (snap && snap.user_id && String(snap.user_id) !== uid) || !snap || typeof snap !== "object" || (!snap.sections && !snap.pattern_map)) return all;
 const days = sDays(snap), id = String(snap.id || (snap.window ? `${snap.window.start}_${snap.window.end}_${days}d` : Date.now()));
 const entry = {
  id, title: (snap.pattern_map && snap.pattern_map.title) || "个人养育压力模式图谱",
  windowText: snap.window ? `${snap.window.start} 至 ${snap.window.end}` : `近 ${days} 天快照`,
  window_days: days, user_id: uid, snapshot: { ...snap, window_days: days, user_id: uid },
 };
 const next = [entry, ...all.filter((it) => it && it.id !== id)].slice(0, 12);
 try { wx.setStorageSync(`${SAVED_SNAPSHOTS_KEY}:${uid}`, next); } catch (e) {}
 return next;
}
function fmtDims(items = [], mapId = {}) {
 const groups = [], by = {};
 items.forEach((it) => {
  const wid = it.worksheet_id || "unknown";
  if (!by[wid]) { by[wid] = { worksheetId: wid, resultId: mapId[wid] || "", worksheetTitle: it.worksheet_title || "支持性测评", dimensions: [] }; groups.push(by[wid]); }
  const d = it.score_delta, tone = dTone(it.direction, d);
  by[wid].dimensions.push({
   key: it.key || it.label, label: it.label || it.key, direction: it.direction || "暂无变化", tone,
   arrow: tone === "up" ? "↑" : tone === "down" ? "↓" : "",
   deltaText: d == null ? (it.count > 1 ? "暂不比较" : "首次记录") : `${d > 0 ? "+" : ""}${d}`,
  });
 });
 return groups;
}
const localSafetyHigh = () => {
 const eng = safetyState && typeof safetyState.getEngineState === "function" ? safetyState.getEngineState() : null;
 const sup = safetyState && typeof safetyState.getSuppression === "function" ? safetyState.getSuppression() : null;
 return Boolean((eng && eng.current_tier === "high") || (sup && sup.scope === "global_72h_cooldown"));
};
const hiRisk = ({ report: r, deepPreview: p, deepReport: d }) => Boolean(
 localSafetyHigh()
 || (r && (r.next_week_support || (r.profile_trend && (r.profile_trend.high_risk_count > 0 || r.profile_trend.requires_review_count > 0))))
 || (p && p.show_support_first) || (d && d.safety && d.safety.show_support_first),
);
function filterWeekPts(pts, start, end) {
 if (!Array.isArray(pts) || !pts.length) return [];
 const s = String(start || "").slice(0, 10), e = String(end || "").slice(0, 10);
 if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || !/^\d{4}-\d{2}-\d{2}$/.test(e)) return pts;
 return pts.filter((pt) => { const d = String((pt && (pt.date || pt.fullLabel)) || "").slice(0, 10); return !/^\d{4}-\d{2}-\d{2}$/.test(d) || (d >= s && d <= e); });
}
const lastIdx = (pts) => { for (let i = pts.length - 1; i >= 0; i -= 1) if (pts[i] && pts[i].level != null) return i; return -1; };
const blankState = (days = 30) => ({
 report: null, baseline: null, isHighRisk: false, dimensionGroups: [], trendPoints: [],
 selectedWeeklyIndex: -1, selectedWeeklyPoint: null, wk: null,
 deepReport: null, deepPreview: null, deepErrorMessage: "", deepProductionClosed: false, deepHistoryBlocked: false,
 historySnapshots: readSavedSnapshots(days), generatingDeep: false, deepLoading: false,
 paywallShow: false, paywallSkus: [], paywallSuppressed: false,
});
Page({
 data: {
  uiThemeClass: getUiThemeClass(), activeTab: "weekly", loading: true, needsLogin: false,
  errorMessage: "", deepWindowDays: 30, platform: getPlatform(), paywallSource: "deep_report", ...blankState(30),
 },
 onLoad(opts = {}) {
  this._disposed = false; this._skipNextShow = true; this._deepReqSeq = 0; this._weeklyDrawToken = 0; this._weeklyCoords = [];
  this.setData({ uiThemeClass: getUiThemeClass() }); this._session = captureAuthSession(); readSavedSnapshots();
  const raw = String((opts && opts.tab) || "").trim().toLowerCase();
  const tab = raw === "deep" || raw === "pattern" || raw === "map" ? "deep" : "weekly";
  if (!requireLogin({ redirectUrl: tab === "deep" ? "/pages/weekly-report/index?tab=pattern" : "/pages/weekly-report/index", message: "请先登录后再查看周度复盘与模式图谱。" })) {
   this.setData({ activeTab: tab, loading: false, needsLogin: true, report: null }); return;
  }
  this.setData({ activeTab: tab, needsLogin: false, historySnapshots: readSavedSnapshots(this.data.deepWindowDays) });
  this.loadReport();
  if (tab === "deep") this.loadDeepTab(this.data.deepWindowDays, { allowAuto7d: true });
 },
 onReady() { this.drawWeeklyTrendCanvas(); },
 onUnload() { this._disposed = true; this._deepReqSeq = (this._deepReqSeq || 0) + 1; this._weeklyDrawToken = (this._weeklyDrawToken || 0) + 1; this._weeklyCoords = []; },
 onShow() {
  this.setData({ uiThemeClass: getUiThemeClass() });
  if (this._session && isCurrentAuthSession(this._session)) {
   if (this._skipNextShow) { this._skipNextShow = false; return; }
   if (!this.data.needsLogin && isLoggedIn()) {
    this.loadReport();
    if (this.data.activeTab === "deep" && !this.data.deepProductionClosed && !this.data.deepLoading) this.loadDeepTab(this.data.deepWindowDays);
   }
   return;
  }
  this._skipNextShow = false;
  this._session = captureAuthSession(); this._deepReqSeq = (this._deepReqSeq || 0) + 1;
  this._weeklyDrawToken = (this._weeklyDrawToken || 0) + 1; this._weeklyCoords = [];
  this.setData(blankState(this.data.deepWindowDays));
  if (!requireLogin({ redirectUrl: this.data.activeTab === "deep" ? "/pages/weekly-report/index?tab=pattern" : "/pages/weekly-report/index" })) {
   this.setData({ loading: false, needsLogin: true }); return;
  }
  this.setData({ needsLogin: false }); this.loadReport();
  if (this.data.activeTab === "deep") this.loadDeepTab(this.data.deepWindowDays, { allowAuto7d: true });
 },
 switchTab(e) {
  const tab = e.currentTarget.dataset.tab;
  if (!tab || tab === this.data.activeTab) return;
  if (tab !== "weekly") { this._weeklyDrawToken = (this._weeklyDrawToken || 0) + 1; this._weeklyCoords = []; }
  this.setData({ activeTab: tab }, () => { if (tab === "weekly") this.drawWeeklyTrendCanvas(); });
  if (tab === "deep" && !this.data.needsLogin && !this.data.deepPreview && !this.data.deepReport && !this.data.deepLoading && !this.data.deepProductionClosed) this.loadDeepTab(this.data.deepWindowDays, { allowAuto7d: true });
 },
 onSelectDeepWindow(e) {
  const next = nDays(e && e.detail && e.detail.windowDays);
  if (this._disposed || this.data.isHighRisk || this.data.deepProductionClosed || next === this.data.deepWindowDays) return;
  this._deepReqSeq = (this._deepReqSeq || 0) + 1;
  this.setData({ deepWindowDays: next, deepReport: null, deepPreview: null, deepErrorMessage: "", deepHistoryBlocked: false, historySnapshots: readSavedSnapshots(next) });
  if (!this.data.needsLogin) this.loadDeepTab(next);
 },
 async loadReport() {
  const session = captureAuthSession();
  this.setData({ loading: true, errorMessage: "", needsLogin: false });
  try {
   const [report, progress, baseline, peerCounts, trendRes, resultsRes] = await Promise.all([
    api.getWeeklyReport(),
    api.getProgressSummary({ range: "7d" }).catch(() => null),
    api.getPersonalBaseline().catch(() => null),
    api.getPeerSceneCounts().catch(() => null),
    typeof api.getEmotionThermometerTrend === "function" ? api.getEmotionThermometerTrend({ range: "7d" }).catch(() => null) : Promise.resolve(null),
    typeof api.listAssessmentResults === "function" ? api.listAssessmentResults().catch(() => null) : Promise.resolve(null),
   ]);
   if (this._disposed || !isCurrentAuthSession(session)) return;
   const cards = report.completed_cards || [];
   const pairs = (report.practice_pairs || []).map((it, i) => ({
    key: `${it.card_id || "c"}-${i}`, cardId: it.card_id || "", title: it.title || uLbl(it.card_id, "练习卡"),
    before: +it.before, after: +it.after, timeLabel: fTime(it.created_at),
   }));
   const moments = (report.top_intensity_moments || []).map((it, i) => ({
    key: `${it.scene || "s"}-${i}`, scene: it.scene || "亲子互动", intensity: it.intensity, timeLabel: fTime(it.event_time),
   }));
   const peers = (peerCounts && Array.isArray(peerCounts.items) ? peerCounts.items : []).filter((it) => it && it.scene && +it.n > 0);
   const isHighRisk = hiRisk({ report, deepPreview: this.data.deepPreview, deepReport: this.data.deepReport });
   const latestMap = {};
   (Array.isArray(resultsRes && resultsRes.items) ? resultsRes.items : Array.isArray(resultsRes) ? resultsRes : [])
    .forEach((it) => { if (it && it.worksheet_id && it.id && !latestMap[it.worksheet_id]) latestMap[it.worksheet_id] = it.id; });
   const pNames = ((report.profile_trend && report.profile_trend.profile_names) || []).map((x) => `${x[0]} ${x[1]} 次`).join("、");
   const aNames = ((report.assessment_summary && report.assessment_summary.worksheet_names) || (report.assessment_trend && report.assessment_trend.worksheet_names) || []).map((x) => `${x[0]} ${x[1]} 次`).join("、");
   const dimensionGroups = fmtDims((report.assessment_summary && report.assessment_summary.dimension_summaries) || [], latestMap);
   const recs = ((report.assessment_summary && report.assessment_summary.recommended_card_ids) || []).map((id) => ({ id: String(id), title: uLbl(id, "适合当前阶段的小练习") }));
   const hasP = Boolean((report.profile_trend && (report.profile_trend.profile_count > 0 || report.profile_trend.requires_review_count > 0)) || pNames);
   const hasA = Boolean(dimensionGroups.length || aNames || recs.length);
   const tCnt = +((report.thermometer_trend && report.thermometer_trend.record_count) || (report.thermometer_summary && report.thermometer_summary.count) || 0);
   const aCnt = +((report.assessment_trend && report.assessment_trend.assessment_count) || (report.assessment_summary && report.assessment_summary.count) || 0);
   const rows = [
    ...fPairs(report.frequent_scenes).map((x, i) => ({ ...x, kind: "场景", key: `s-${i}` })),
    ...fPairs(report.frequent_emotions).map((x, i) => ({ ...x, kind: "情绪", key: `e-${i}` })),
    ...fPairs(report.common_patterns).map((x, i) => ({ ...x, kind: "线索", key: `p-${i}` })),
   ];
   const trendPoints = filterWeekPts(trendRes ? buildTrendPoints("7d", trendRes) : [], report.week_start, report.week_end);
   const selIdx = isHighRisk ? -1 : lastIdx(trendPoints);
   const cardsTxt = cards.map((x) => uLbl(x, "已完成一项练习")).join("、");
   const hasEff = Boolean(report.training_effectiveness_summary && Array.isArray(report.training_effectiveness_summary.per_card_effectiveness) && report.training_effectiveness_summary.per_card_effectiveness.length);
   const nextTxt = String((report && report.next_week_suggestion) || "").trim();
   const empty = !tCnt && !aCnt && !cards.length && !moments.length && !rows.length && !pairs.length && !hasA && !hasP && !report.next_week_support;
   if (isHighRisk) { this._weeklyDrawToken = (this._weeklyDrawToken || 0) + 1; this._weeklyCoords = []; }
   const thDet = this.formatThermometerDetail(report.thermometer_summary || report.thermometer_trend);
   this.setData({
    report, baseline, isHighRisk, dimensionGroups, trendPoints,
    selectedWeeklyIndex: selIdx, selectedWeeklyPoint: selIdx >= 0 ? trendPoints[selIdx] : null,
    wk: {
     empty, range: `${md(report.week_start)} – ${md(report.week_end)}`,
     stats: [{ label: "温度记录", value: String(tCnt) }, { label: "测评记录", value: String(aCnt) }, { label: "练习尝试", value: String(cards.length) }],
     peers, pairs, moments, rows, pNames, aNames, recs, hasP, hasA, cardsTxt, hasEff, nextTxt,
     hasTh: Boolean(trendPoints.length || tCnt > 0), hasTr: Boolean(cardsTxt || pairs.length || hasEff),
     hasNext: Boolean(nextTxt || (report && report.next_week_support)),
     thDet: thDet !== "本周还没有情绪温度记录。" ? thDet : "",
     trTxt: this.formatTrainingEffectiveness(report.training_effectiveness_summary),
     prog: progress && typeof progress === "object" ? {
      status: progress.stability_status || "", statusText: PROG[progress.stability_status] || "阶段复盘",
      summaryText: progress.summary_text || "记录还不够，先继续完成测评和练习。", nextAction: progress.next_action || "先完成一次测一测或一张训练卡。",
     } : null,
    },
    deepHistoryBlocked: Boolean(isHighRisk || this.data.deepHistoryBlocked),
    historySnapshots: isHighRisk ? [] : this.data.historySnapshots,
    paywallShow: isHighRisk ? false : this.data.paywallShow,
    paywallSuppressed: Boolean(isHighRisk || this.data.paywallSuppressed || safetyState.isCommerceSuppressed()),
    loading: false,
   }, () => { if (!isHighRisk) this.drawWeeklyTrendCanvas(); });
   api.trackProductEvent("weekly_report_viewed", { stage: "growth", status: "shown" }, `weekly_report_viewed:${session.userId || "u"}:${report.week_start || "current"}`).catch(() => {});
   api.trackProductEvent("pattern_map_viewed", { view_type: "weekly", window_days: "7" }).catch(() => {});
  } catch (err) {
   if (!this._disposed && isCurrentAuthSession(session)) this.setData({ loading: false, errorMessage: err.message || "周度复盘暂时没能加载，请检查网络后再试一次。" });
  }
 },
 drawWeeklyTrendCanvas() {
  const token = (this._weeklyDrawToken = (this._weeklyDrawToken || 0) + 1), wk = this.data.wk;
  if (this._disposed || this.data.activeTab !== "weekly" || !wk || wk.empty || this.data.isHighRisk || !wk.hasTh || !this.data.trendPoints.length || !wx.createSelectorQuery) { this._weeklyCoords = []; return; }
  wx.createSelectorQuery().in(this).select("#weeklyTrendCanvas").fields({ node: true, size: true, rect: true }).exec((res) => {
   const e = res && res[0];
   if (this._disposed || token !== this._weeklyDrawToken || this.data.activeTab !== "weekly" || this.data.isHighRisk || !e || !e.node) return;
   try {
    const w = e.width || 300, h = e.height || 132, info = wx.getWindowInfo ? wx.getWindowInfo() : wx.getSystemInfoSync();
    const dpr = Number(info && info.pixelRatio) > 0 ? Number(info.pixelRatio) : 2;
    e.node.width = Math.round(w * dpr); e.node.height = Math.round(h * dpr);
    const ctx = e.node.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this._weeklyCanvasRect = { left: e.left || 0, width: w, height: h };
    this._weeklyCoords = drawThermometerRibbon(ctx, w, h, this.data.trendPoints, this.data.selectedWeeklyIndex);
   } catch (err) {}
  });
 },
 onTapWeeklyCanvas(e) {
  if (this._disposed || this.data.isHighRisk || this.data.activeTab !== "weekly") return;
  const cs = this._weeklyCoords || [];
  if (!cs.length) return;
  const t = (e.touches && e.touches[0]) || (e.changedTouches && e.changedTouches[0]) || {};
  const rx = Number(e.detail && e.detail.x !== undefined ? e.detail.x : t.clientX);
  if (!Number.isFinite(rx)) return;
  const pick = (r) => {
   const lx = r ? rx - (r.left || 0) : rx;
   let best = cs[0];
   for (let i = 1; i < cs.length; i += 1) if (Math.abs(lx - cs[i].x) < Math.abs(lx - best.x)) best = cs[i];
   if (best) this.setData({ selectedWeeklyIndex: best.index, selectedWeeklyPoint: best.point }, () => this.drawWeeklyTrendCanvas());
  };
  if (wx.createSelectorQuery) wx.createSelectorQuery().in(this).select("#weeklyTrendCanvas").boundingClientRect((r) => pick(r || this._weeklyCanvasRect)).exec();
  else pick(this._weeklyCanvasRect);
 },
 openAssessmentResult(e) {
  const ds = (e && e.currentTarget && e.currentTarget.dataset) || {};
  wx.navigateTo({ url: ds.resultId ? `/pages/assessment-result/index?id=${encodeURIComponent(String(ds.resultId))}&worksheet_id=${encodeURIComponent(String(ds.worksheetId || ""))}` : "/subpackages/tools/pages/assessment-history/index" });
 },
 openPracticeCard(e) {
  if (this.data.isHighRisk) return;
  const id = String((e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.cardId) || "");
  if (id) wx.navigateTo({ url: `/pages/task-detail/index?card_id=${encodeURIComponent(id)}` });
  else wx.switchTab && wx.switchTab({ url: "/pages/training/index" });
 },
 openNextPractice() {
  if (this.data.isHighRisk) return;
  const recs = (this.data.wk && this.data.wk.recs) || [];
  if (recs.length && recs[0].id) return wx.navigateTo({ url: `/pages/task-detail/index?card_id=${encodeURIComponent(recs[0].id)}` });
  const next = (this.data.wk && this.data.wk.prog && this.data.wk.prog.nextAction) || "";
  if (next.includes("测一测") || next.includes("测评")) return wx.navigateTo({ url: "/pages/assessment/index" });
  wx.switchTab && wx.switchTab({ url: "/pages/training/index" });
 },
 _isStaleDeep(s, seq, days) { return this._disposed || !isCurrentAuthSession(s) || seq !== this._deepReqSeq || days !== this.data.deepWindowDays; },
 _setClosed() {
  this.setData({
   deepLoading: false, generatingDeep: false, deepProductionClosed: true, deepHistoryBlocked: true,
   deepPreview: null, deepReport: null, historySnapshots: [], paywallShow: false, paywallSuppressed: true, deepErrorMessage: CLOSED_MSG,
  });
 },
 async loadDeepTab(targetDays, opts = {}) {
  if (this._disposed) return false;
  const rawDays = typeof targetDays === "number" || typeof targetDays === "string" ? targetDays : this.data.deepWindowDays;
  const days = nDays(rawDays), session = captureAuthSession();
  const seq = (this._deepReqSeq = (this._deepReqSeq || 0) + 1);
  this.setData({ deepLoading: true, deepErrorMessage: "", deepWindowDays: days });
  try {
   const [preview, latestRes] = await Promise.all([
    api.getDeepReportPreview({ window_days: days }),
    api.getLatestDeepReport({ window_days: days }).then((data) => ({ ok: true, data }), (err) => ({ ok: false, err })),
   ]);
   if (this._isStaleDeep(session, seq, days)) return false;
   if (!latestRes.ok && is404(latestRes.err)) { this._setClosed(); return false; }
   const forbidden = !latestRes.ok && is403(latestRes.err), raw = latestRes.ok ? latestRes.data : null;
   const valid = raw && (!raw.user_id || String(raw.user_id) === session.userId) && (raw.sections || raw.pattern_map) ? raw : null;
   const isHighRisk = hiRisk({ report: this.data.report, deepPreview: preview, deepReport: valid });
   const recCnt = Number(preview && preview.record_count) || 0, initTh = Number(preview && preview.initial_threshold) || 3;
   if (opts && opts.allowAuto7d && days === 30 && !valid && !isHighRisk && !forbidden && recCnt >= 1 && recCnt < initTh) {
    this.setData({ deepWindowDays: 7, historySnapshots: readSavedSnapshots(7) });
    return this.loadDeepTab(7);
   }
   const blocked = Boolean(isHighRisk || forbidden || (preview && preview.commerce_enabled && !preview.entitled && !valid));
   if (isHighRisk) { this._weeklyDrawToken = (this._weeklyDrawToken || 0) + 1; this._weeklyCoords = []; }
   const commSup = Boolean(preview && preview.commerce_suppression && preview.commerce_suppression.suppressed);
   if (commSup) safetyState.applyRiskAssessment({ commerce_suppression: preview.commerce_suppression });
   const saved = !blocked && valid && (valid.permanently_readable || valid.unlocked_by_order_id) ? storeSavedSnapshot(valid, session.userId) : readSavedSnapshots();
   this.setData({
    deepLoading: false, deepProductionClosed: false, deepHistoryBlocked: blocked, isHighRisk,
    selectedWeeklyIndex: isHighRisk ? -1 : this.data.selectedWeeklyIndex,
    selectedWeeklyPoint: isHighRisk ? null : this.data.selectedWeeklyPoint,
    deepPreview: preview || null, deepReport: forbidden ? null : valid,
    historySnapshots: blocked ? [] : saved.filter((it) => sDays(it) === days),
    paywallShow: isHighRisk ? false : this.data.paywallShow,
    paywallSuppressed: Boolean(isHighRisk || commSup || safetyState.isCommerceSuppressed() || (preview && (preview.show_support_first || preview.commerce_enabled === false))),
   });
   if (!isHighRisk && typeof api.trackProductEvent === "function") {
    const stg = preview && preview.unlock_stage;
    const vt = stg === "deepened" || (valid && recCnt >= 7) ? "pattern_deepened_7" : (stg === "initial_preview" || valid ? "pattern_initial_3" : (days === 7 ? "quick_trend" : "weekly"));
    api.trackProductEvent("pattern_map_viewed", { view_type: vt, window_days: String(days) }).catch(() => {});
   }
   return !isHighRisk;
  } catch (err) {
   if (this._isStaleDeep(session, seq, days)) return false;
   if (is404(err)) { this._setClosed(); return false; }
   this.setData({ deepLoading: false, paywallShow: false, deepErrorMessage: (err && err.message) || "模式图谱暂时没有加载成功。" });
   return false;
  }
 },
 async onGenerateDeepReport() {
  if (this.data.generatingDeep || this._disposed || this.data.isHighRisk || this.data.deepProductionClosed) return;
  const days = this.data.deepWindowDays, session = captureAuthSession(), seq = (this._deepReqSeq = (this._deepReqSeq || 0) + 1);
  this.setData({ generatingDeep: true });
  try {
   const snap = await api.generateDeepReport({ window_days: days });
   if (this._isStaleDeep(session, seq, days)) return;
   const preview = await api.getDeepReportPreview({ window_days: days }).catch(() => this.data.deepPreview);
   if (this._isStaleDeep(session, seq, days)) return;
   const valid = snap && (!snap.user_id || String(snap.user_id) === session.userId) && (snap.sections || snap.pattern_map) ? snap : null;
   const isHighRisk = hiRisk({ report: this.data.report, deepPreview: preview, deepReport: valid });
   const saved = !isHighRisk && valid && (valid.permanently_readable || valid.unlocked_by_order_id) ? storeSavedSnapshot(valid, session.userId) : readSavedSnapshots();
   this.setData({
    generatingDeep: false, isHighRisk, deepHistoryBlocked: isHighRisk, deepReport: valid, deepPreview: preview,
    paywallShow: isHighRisk ? false : this.data.paywallShow,
    historySnapshots: isHighRisk ? [] : saved.filter((it) => sDays(it) === days),
   });
  } catch (err) {
   if (this._isStaleDeep(session, seq, days)) return;
   if (is404(err)) { this._setClosed(); return; }
   this.setData({ generatingDeep: false });
   if (err && err.code === "entitlement_required") return this.openPaywall();
   toast((err && err.message) || "暂时没能生成报告");
  }
 },
 onSelectHistorySnapshot(e) {
  if (this._disposed || this.data.isHighRisk || this.data.deepProductionClosed || this.data.deepHistoryBlocked) return;
  const id = e.detail && e.detail.id, uid = isLoggedIn() && String((getAuthUser() || {}).id || "");
  const list = readSavedSnapshots(this.data.deepWindowDays);
  this.setData({ historySnapshots: list });
  const hit = list.find((it) => it && it.id === id && it.user_id === uid && it.snapshot && String(it.snapshot.user_id || "") === uid);
  if (hit && hit.snapshot) this.setData({ deepReport: hit.snapshot });
 },
 async openPaywall() {
  if (this._openingPaywall || this._disposed || this.data.deepProductionClosed || this.data.isHighRisk || safetyState.isCommerceSuppressed()
   || (this.data.deepReport && this.data.deepReport.safety && this.data.deepReport.safety.show_support_first)
   || (this.data.deepPreview && (this.data.deepPreview.show_support_first || this.data.deepPreview.commerce_enabled === false))) return;
  const session = captureAuthSession(); this._openingPaywall = true;
  try {
   const p = await api.getCommerceSkus();
   if (this._disposed || !isCurrentAuthSession(session)) return;
   if (p && p.commerce_suppression && p.commerce_suppression.suppressed) {
    safetyState.applyRiskAssessment({ commerce_suppression: p.commerce_suppression });
    this.setData({ paywallSkus: [], paywallSuppressed: true, paywallShow: false }); return;
   }
   if (p && p.enabled === false) { this.setData({ paywallSkus: [], paywallShow: false }); toast("进阶图谱当前筹备中，日常分诊与回看均可免费使用"); return; }
   const items = (p && Array.isArray(p.items)) ? p.items : [];
   const deep = items.filter((s) => Array.isArray(s.entitlements) && s.entitlements.some((ent) => ent.type === "deep_report"));
   this.setData({ paywallSkus: deep.length ? deep : items, paywallShow: true, paywallSuppressed: false });
   api.trackProductEvent("paywall_shown", { paywall_source: "deep_report", stage: "growth", status: "shown" }).catch(() => {});
  } catch (err) {
   if (this._disposed || !isCurrentAuthSession(session)) return;
   this.setData({ paywallSkus: [], paywallShow: false });
   toast(is404(err) ? "当前暂未开启付费服务" : "暂时未能获取方案信息，请稍后再试");
  } finally { this._openingPaywall = false; }
 },
 closePaywall() { this.setData({ paywallShow: false }); },
 async onDeepReportPurchased() {
  if (this._disposed || this.data.deepProductionClosed) return;
  const session = captureAuthSession(), days = this.data.deepWindowDays;
  this.setData({ paywallShow: false }); toast("已解锁深度报告", "success");
  const ok = await this.loadDeepTab(days);
  if (!ok || this._disposed || !isCurrentAuthSession(session) || days !== this.data.deepWindowDays) return;
  return this.onGenerateDeepReport();
 },
 openNextWeekSupport() {
  const url = (this.data.report && this.data.report.next_week_support && this.data.report.next_week_support.url) || "/pages/emergency-guide/index";
  wx.navigateTo({ url, fail: () => wx.redirectTo && wx.redirectTo({ url, fail: () => toast("请直接联系身边可信赖的人或拨打官方热线") }) });
 },
 refreshReport() { if (this.data.activeTab === "deep") { if (!this.data.deepProductionClosed) this.loadDeepTab(this.data.deepWindowDays); return; } this.loadReport(); },
 formatThermometerDetail(s) {
  if (!s || !s.count) return "本周还没有情绪温度记录。";
  return [`平均强度 ${s.avg_intensity ?? "-"}`, s.avg_valence != null ? `愉悦 ${s.avg_valence}` : "", s.avg_arousal != null ? `唤起 ${s.avg_arousal}` : "", s.avg_control != null ? `可控 ${s.avg_control}` : ""].filter(Boolean).join("，");
 },
 formatTrainingEffectiveness(s) {
  const list = (s && s.per_card_effectiveness) || [];
  if (!list.length) return "本周练习前后的记录还不多，可以先记一次练习前后的感受变化。";
  const f = list[0], d = f.average_intensity_delta;
  const dt = d < 0 ? `练习后强度平均低 ${Math.abs(d)} 分` : d > 0 ? `练习后强度平均高 ${d} 分` : "练习前后强度变化不大";
  return `${uLbl(f.card_id, "本次练习")}：${f.sample_note ? `${f.sample_note}，` : ""}${dt}。`;
 },
 goLogin() { requireLogin({ redirectUrl: this.data.activeTab === "deep" ? "/pages/weekly-report/index?tab=pattern" : "/pages/weekly-report/index", message: "请先登录后再查看周度复盘与模式图谱。" }); },
 goDiaryForm() { if (this.data.isHighRisk) return; wx.navigateTo({ url: "/pages/diary-form/index" }); },
 goThermometer() { if (this.data.isHighRisk) return; wx.navigateTo({ url: "/pages/thermometer/index" }); },
 openNextWeekAnchor() {
  if (this.data.isHighRisk || typeof wx.navigateTo !== "function") return;
  wx.navigateTo({ url: "/subpackages/tools/pages/personalized-plan/index?tab=rhythm", fail: () => toast("页面暂时未能打开，请稍后再试") });
 },
 openGrowthDashboard() {
  if (this.data.isHighRisk || typeof wx.navigateTo !== "function") return;
  wx.navigateTo({ url: "/subpackages/tools/pages/growth-dashboard/index", fail: () => toast("页面暂时未能打开，请稍后再试") });
 },
 goHome() { wx.reLaunch({ url: "/pages/home/index" }); },
});
