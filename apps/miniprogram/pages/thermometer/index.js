const { createSafeHomeApi } = require("../../services/api");
const { formatLocalDateParts } = require("../../utils/chart");
const { buildTrendPoints, drawThermometerRibbon } = require("../../utils/thermometer-curve");
const { requireLogin, captureAuthSession, isCurrentAuthSession } = require("../../utils/authGuard");
const { getUiThemeClass } = require("../../utils/uiTheme");
const safetyState = require("../../utils/safetyState");
const { evaluateOfflineRisk } = require("../../utils/generatedRiskRules");
const api = createSafeHomeApi();
const QUICK = ["着急", "烦躁", "生气", "担心", "无力", "疲惫", "委屈", "平静"];
const QUICK_SCENES = ["作业催促", "睡前拉扯", "早晨出门", "手机沟通", "情绪过载", "日常平静"];
const RANGES = [
 { key: "today", label: "今日", title: "今日情绪丝带", emptyHint: "今天还没有记录" },
 { key: "7d", label: "近 7 天", title: "近 7 天情绪丝带", emptyHint: "近 7 天还没有记录" },
 { key: "30d", label: "近 30 天", title: "近 30 天情绪丝带", emptyHint: "近 30 天还没有记录" },
];
const LABELS = ["平静松弛", "很平稳", "较放松", "轻微波动", "有点在意", "开始绷紧", "有些拉紧", "明显着急", "接近过载", "非常紧绷", "快撑不住了"];
const toneFor = (v) => (v <= 3 ? "calm" : v <= 5 ? "mid" : v <= 7 ? "tense" : "high");
const vibe = () => { try { wx.vibrateShort && wx.vibrateShort({ type: "light" }); } catch (e) {} };
const cleanSceneLabel = (raw) => String(raw || "").replace(/(?:CL|K)-\d+/gi, "").replace(/\s+/g, " ").trim().slice(0, 40);
const nav = (url, fb) => wx.navigateTo && wx.navigateTo({
 url,
 fail: () => (fb && wx.redirectTo
  ? wx.redirectTo({ url, fail: () => wx.showToast && wx.showToast({ title: "请直接联系身边可信赖的人或拨打官方热线", icon: "none" }) })
  : wx.showToast && wx.showToast({ title: "页面暂时未能打开，请稍后再试", icon: "none" })),
});
const fmtTime = (val, range) => {
 const p = formatLocalDateParts(val);
 if (range === "today") return p.timeText;
 return p.mdText && p.timeText ? `${p.mdText} ${p.timeText}` : (p.timeText || p.mdText);
};
const metaOf = (it) => [it.emotion_label, it.valence_level ? `愉悦 ${it.valence_level}` : "", it.arousal_level ? `唤起 ${it.arousal_level}` : "", it.control_level ? `可控 ${it.control_level}` : ""].filter(Boolean).join(" / ");
const todayKey = () => {
 const n = new Date();
 return `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, "0")}-${String(n.getDate()).padStart(2, "0")}`;
};
Page({
 data: {
  uiThemeClass: getUiThemeClass(),
  date: todayKey(), intensityLevel: 5, intensityPercent: 50, intensityTone: "mid", semanticLabel: LABELS[5],
  quickEmotions: QUICK, quickScenes: QUICK_SCENES, sceneLabel: "", showDetails: false, detailsTouched: false,
  valenceLevel: 5, arousalLevel: 5, controlLevel: 5, emotionLabel: "", briefText: "",
  activeRange: "today", rangeOptions: RANGES, rangeTitle: RANGES[0].title, rangeEmptyHint: RANGES[0].emptyHint,
  records: [], recentRecords: [], trendPoints: [], selectedPointIndex: -1, selectedPoint: null,
  summary: { count: 0, min: null, max: null, avg: null }, loading: false, saving: false, deletingId: "",
  errorMessage: "", saveError: "", receipt: null, lastSavedIntensity: 5, lastSavedEmotion: "", lastSavedScene: "",
  anchorBands: [], anchorMine: [], savingAnchors: false,
  boundaryNotice: "情绪温度计只用于自我观察和练习提示，不构成诊断或筛查。",
 },
 onLoad(options = {}) {
  this._disposed = false; this._skipNextShow = true; this._rangeManual = false;
  this.setData({ uiThemeClass: getUiThemeClass() });
  const hasInit = options && options.intensity !== undefined && options.intensity !== "";
  const init = hasInit ? Number(options.intensity) : NaN;
  const validInit = Number.isFinite(init) && init >= 0 && init <= 10;
  const start = validInit ? Math.round(init) : this.data.intensityLevel;
  if (!requireLogin({
   redirectUrl: validInit ? `/pages/thermometer/index?intensity=${start}` : "/pages/thermometer/index",
   message: "请先登录后再记录情绪温度。",
  })) return;
  this.loadAnchors();
  this.syncIntensityVisual(start);
  this.loadTrend();
 },
 onShow() {
  this.setData({ uiThemeClass: getUiThemeClass() });
  if (this._skipNextShow) { this._skipNextShow = false; return; }
  if (!this._disposed) this.loadTrend();
 },
 onReady() { this.drawTrendCanvas(); },
 onUnload() { this._disposed = true; this._dayLoadId = (this._dayLoadId || 0) + 1; },
 loadAnchors() {
  const s = captureAuthSession();
  api.getThermometerAnchors().then((d) => {
   if (this._disposed || !isCurrentAuthSession(s) || !d) return;
   this.setData({ anchorBands: Array.isArray(d.bands) ? d.bands : [], anchorMine: Array.isArray(d.mine) ? d.mine : [] });
  }).catch(() => {});
 },
 getSubmissionId() {
  if (!this._submissionId) this._submissionId = `thermo-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  return this._submissionId;
 },
 checkOfflineCrisis(text, temperature) {
  let risk = null;
  try {
   const eng = safetyState && typeof safetyState.getEngineState === "function" ? safetyState.getEngineState() : {};
   risk = evaluateOfflineRisk({ text: String(text || ""), ...(temperature !== undefined ? { temperature } : {}) }, { state: eng });
  } catch (e) { risk = null; }
  if (risk && (risk.risk_tier === "high" || risk.risk_level === "high")) {
   if (safetyState && typeof safetyState.applyRiskAssessment === "function") safetyState.applyRiskAssessment(risk);
   const sub = risk.risk_subtype && risk.risk_subtype !== "none" ? `?subtype=${encodeURIComponent(risk.risk_subtype)}` : "";
   this.setData({ saving: false, savingAnchors: false, receipt: null });
   nav(`/pages/emergency-guide/index${sub}`, true);
   return true;
  }
  return false;
 },
 saveAnchors(e) {
  const anchors = (e.detail && e.detail.anchors) || [];
  if (this.data.savingAnchors || this._disposed) return;
  const anchorText = (Array.isArray(anchors) ? anchors : []).map((a) => (typeof a === "string" ? a : [a && a.label, a && a.text, a && a.description, a && a.note].filter(Boolean).join(" "))).filter(Boolean).join("\n");
  if (this.checkOfflineCrisis(anchorText)) return;
  const s = captureAuthSession();
  this.setData({ savingAnchors: true });
  api.saveMyThermometerAnchors(anchors).then((res) => {
   const ra = res && res.risk_assessment;
   const hi = Boolean(res && (res.risk_level === "high" || (ra && (ra.risk_tier === "high" || ra.risk_level === "high"))));
   if (hi) {
    if (safetyState && typeof safetyState.applyRiskAssessment === "function") safetyState.applyRiskAssessment(ra || { risk_tier: "high" });
    if (!this._disposed && isCurrentAuthSession(s)) {
     this.setData({ savingAnchors: false, receipt: null });
     nav("/pages/emergency-guide/index", true);
    }
    return;
   }
   if (this._disposed || !isCurrentAuthSession(s)) return;
   this.setData({ anchorMine: (res && Array.isArray(res.anchors) ? res.anchors : anchors), savingAnchors: false });
   wx.showToast({ title: "已保存刻度", icon: "success" });
  }).catch((err) => {
   if (this._disposed || !isCurrentAuthSession(s)) return;
   this.setData({ savingAnchors: false });
   wx.showToast({ title: err.message || "刻度保存失败", icon: "none" });
  });
 },
 clampIntensity(v) {
  if (v === null || v === undefined || v === "" || typeof v === "boolean") return 0;
  const n = Number(v);
  return Number.isFinite(n) ? Math.max(0, Math.min(10, Math.round(n))) : 0;
 },
 syncIntensityVisual(v) {
  const l = this.clampIntensity(v);
  this.setData({ intensityLevel: l, intensityPercent: l * 10, intensityTone: toneFor(l), semanticLabel: LABELS[l] || LABELS[0] });
 },
 onIntensityChange(e) { this.syncIntensityVisual(e.detail.value); },
 decreaseIntensity() { this.syncIntensityVisual(this.data.intensityLevel - 1); },
 increaseIntensity() { this.syncIntensityVisual(this.data.intensityLevel + 1); },
 pickQuickEmotion(e) {
  const w = String((e.currentTarget.dataset && e.currentTarget.dataset.word) || "");
  if (!w) return;
  vibe();
  this.setData({ emotionLabel: this.data.emotionLabel === w ? "" : w, saveError: "" });
 },
 pickQuickScene(e) {
  const w = cleanSceneLabel((e.currentTarget.dataset && e.currentTarget.dataset.scene) || "");
  if (!w) return;
  vibe();
  this.setData({ sceneLabel: this.data.sceneLabel === w ? "" : w, saveError: "" });
 },
 toggleDetails() { this.setData({ showDetails: !this.data.showDetails }); },
 onValenceChange(event) { this.setData({ valenceLevel: Math.max(1, this.clampIntensity(event.detail.value)), detailsTouched: true }); },
 onArousalChange(event) { this.setData({ arousalLevel: Math.max(1, this.clampIntensity(event.detail.value)), detailsTouched: true }); },
 onControlChange(event) { this.setData({ controlLevel: Math.max(1, this.clampIntensity(event.detail.value)), detailsTouched: true }); },
 onEmotionLabelInput(e) { this.setData({ emotionLabel: e.detail.value }); },
 onBriefInput(e) { this.setData({ briefText: e.detail.value }); },
 switchRange(e) {
  const key = String((e.currentTarget.dataset && e.currentTarget.dataset.range) || "today");
  if (key === this.data.activeRange) return;
  this._rangeManual = true;
  vibe();
  const m = RANGES.find((r) => r.key === key) || RANGES[0];
  this.setData({ activeRange: m.key, rangeTitle: m.title, rangeEmptyHint: m.emptyHint, selectedPointIndex: -1, selectedPoint: null }, () => this.loadTrend());
 },
 loadDay() { return this.loadTrend(); },
 async loadTrend() {
  if (this._disposed) return;
  const s = captureAuthSession();
  const id = this._dayLoadId = (this._dayLoadId || 0) + 1;
  let range = this.data.activeRange || "today";
  this.setData({ loading: true, errorMessage: "" });
  try {
   let d;
   try { d = await api.getEmotionThermometerTrend({ range, date: this.data.date }); }
   catch (err) { if (range === "today") d = await api.getEmotionThermometerDay({ date: this.data.date }); else throw err; }
   if (this._disposed || id !== this._dayLoadId || !isCurrentAuthSession(s)) return;
   let rawItems = Array.isArray(d && d.items) ? d.items : [];
   if (range === "today" && !this._rangeManual && !rawItems.length && typeof api.getEmotionThermometerTrend === "function") {
    const d7 = await api.getEmotionThermometerTrend({ range: "7d", date: this.data.date }).catch(() => null);
    if (this._disposed || id !== this._dayLoadId || !isCurrentAuthSession(s)) return;
    const has7 = Boolean(d7 && ((Array.isArray(d7.items) && d7.items.length) || (Array.isArray(d7.daily_series) && d7.daily_series.some((x) => x && Number(x.count) > 0))));
    if (has7) {
     range = "7d"; d = d7; rawItems = Array.isArray(d7.items) ? d7.items : [];
     this.setData({ activeRange: "7d", rangeTitle: RANGES[1].title, rangeEmptyHint: RANGES[1].emptyHint });
    }
   }
   const records = rawItems.map((it) => {
    const lv = this.clampIntensity(it.intensity_level);
    return { ...it, intensity_level: lv, badgeLevel: Math.max(1, lv), timeLabel: fmtTime(it.created_at, range), metaText: metaOf(it) };
   });
   const pts = buildTrendPoints(range, d || {});
   const idx = pts.length ? pts.length - 1 : -1;
   this.setData({
    records, recentRecords: records.slice().reverse().slice(0, 20), trendPoints: pts,
    selectedPointIndex: idx, selectedPoint: idx >= 0 ? pts[idx] : null,
    summary: (d && d.summary) || { count: 0, min: null, max: null, avg: null },
    boundaryNotice: (d && d.boundary_notice) || this.data.boundaryNotice, loading: false,
   }, () => this.drawTrendCanvas());
  } catch (err) {
   if (this._disposed || id !== this._dayLoadId || !isCurrentAuthSession(s)) return;
   this.setData({ loading: false, errorMessage: (err && err.message) || "温度记录暂时没能读取，请检查网络后再试一次。" });
   wx.showToast({ title: (err && err.message) || "读取失败", icon: "none" });
  }
 },
 drawTrendCanvas() {
  if (this._disposed || !this.data.trendPoints.length || !wx.createSelectorQuery) return;
  wx.createSelectorQuery().in(this).select("#thermoTrendCanvas").fields({ node: true, size: true, rect: true }).exec((res) => {
   const entry = res && res[0];
   if (this._disposed || !entry || !entry.node) return;
   try {
    const w = entry.width || 310, h = entry.height || 160;
    const info = wx.getWindowInfo ? wx.getWindowInfo() : wx.getSystemInfoSync();
    const dpr = Number(info && info.pixelRatio) > 0 ? Number(info.pixelRatio) : 2;
    entry.node.width = Math.round(w * dpr);
    entry.node.height = Math.round(h * dpr);
    const ctx = entry.node.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this._canvasRect = { left: entry.left || 0, width: w, height: h };
    this._pointCoords = drawThermometerRibbon(ctx, w, h, this.data.trendPoints, this.data.selectedPointIndex);
   } catch (e) {}
  });
 },
 onCanvasTap(e) {
  const coords = this._pointCoords || [];
  if (!coords.length) return;
  const rawX = Number((e.detail && e.detail.x !== undefined) ? e.detail.x : ((e.touches && e.touches[0]) || (e.changedTouches && e.changedTouches[0]) || {}).clientX);
  if (!Number.isFinite(rawX)) return;
  const pick = (rect) => {
   const lx = rect ? rawX - rect.left : rawX;
   let best = coords[0];
   for (let i = 1; i < coords.length; i += 1) if (Math.abs(lx - coords[i].x) < Math.abs(lx - best.x)) best = coords[i];
   vibe();
   this.setData({ selectedPointIndex: best.index, selectedPoint: this.data.trendPoints[best.index] || null }, () => this.drawTrendCanvas());
  };
  if (wx.createSelectorQuery) wx.createSelectorQuery().in(this).select("#thermoTrendCanvas").boundingClientRect((r) => pick(r || this._canvasRect)).exec();
  else pick(this._canvasRect);
 },
 selectRecordRow(e) {
  const rec = this.data.recentRecords[Number(e.currentTarget.dataset.index)];
  const idx = rec ? this.data.trendPoints.findIndex((p) => p.id === rec.id) : -1;
  if (idx >= 0) this.setData({ selectedPointIndex: idx, selectedPoint: this.data.trendPoints[idx] }, () => this.drawTrendCanvas());
 },
 confirmDeleteRecord(e) {
  const id = String((e.currentTarget.dataset && e.currentTarget.dataset.id) || "");
  if (!id || this._disposed || this.data.deletingId) return;
  wx.showModal && wx.showModal({
   title: "撤回这条记录？",
   content: "撤回后这条情绪温度记录将从列表和趋势中移除。",
   confirmText: "确认撤回",
   cancelText: "保留",
   success: (res) => { if (res && res.confirm) this.performDeleteRecord(id); },
  });
 },
 async performDeleteRecord(id) {
  if (!id || this._disposed || this.data.deletingId) return;
  const s = captureAuthSession();
  this.setData({ deletingId: id });
  try {
   await api.deleteEmotionThermometer(id);
   if (this._disposed || !isCurrentAuthSession(s)) return;
   const records = this.data.records.filter((r) => r.id !== id);
   const recentRecords = this.data.recentRecords.filter((r) => r.id !== id);
   this.setData({ records, recentRecords });
   wx.showToast && wx.showToast({ title: "已撤回这条记录", icon: "success" });
   this.loadTrend();
  } catch (err) {
   if (!this._disposed && isCurrentAuthSession(s)) wx.showToast && wx.showToast({ title: (err && err.message) || "撤回失败，请稍后再试", icon: "none" });
  } finally {
   if (!this._disposed) this.setData({ deletingId: "" });
  }
 },
 saveRecord() {
  if (this.data.saving || this._disposed) return;
  const s = captureAuthSession();
  const lv = this.clampIntensity(this.data.intensityLevel);
  const em = String(this.data.emotionLabel || "").trim();
  const sc = cleanSceneLabel(this.data.sceneLabel);
  const ex = this.data.showDetails || this.data.detailsTouched;
  if (this.checkOfflineCrisis([em, sc, this.data.briefText].filter(Boolean).join("\n"), lv)) return;
  this.setData({ saving: true, saveError: "" });
  api.createEmotionThermometer({
   intensity_level: lv,
   valence_level: ex ? this.data.valenceLevel : undefined,
   arousal_level: ex ? this.data.arousalLevel : undefined,
   control_level: ex ? this.data.controlLevel : undefined,
   emotion_label: em,
   scene_label: sc || undefined,
   brief_text: this.data.briefText,
   client_submission_id: this.getSubmissionId(),
  }).then((rec) => {
   this._submissionId = "";
   const ra = rec && rec.risk_assessment;
   const hi = Boolean(rec && (rec.risk_level === "high" || (ra && (ra.risk_tier === "high" || ra.risk_level === "high"))));
   if (ra) safetyState.applyRiskAssessment(ra);
   else if (hi) safetyState.applyRiskAssessment({ risk_tier: "high" });
   if (this._disposed || !isCurrentAuthSession(s)) return;
   if (hi) {
    const sub = (ra && ra.risk_subtype && ra.risk_subtype !== "none" ? ra.risk_subtype : "") || (rec && rec.risk_subtype && rec.risk_subtype !== "none" ? rec.risk_subtype : "");
    this.setData({ briefText: "", emotionLabel: "", sceneLabel: "", saving: false, receipt: null });
    return nav(`/pages/emergency-guide/index${sub ? `?subtype=${encodeURIComponent(sub)}` : ""}`, true);
   }
   vibe();
   wx.showToast({ title: "已记录", icon: "success" });
   this.setData({
    briefText: "", emotionLabel: "", sceneLabel: "", saving: false, detailsTouched: false,
    lastSavedIntensity: lv, lastSavedEmotion: em, lastSavedScene: sc,
    receipt: (rec && rec.receipt) || { messages: [`已记下此刻 ${lv} 分的情绪温度。`], practice_available: true },
   });
   this.loadTrend();
  }).catch((err) => {
   if (this._disposed || !isCurrentAuthSession(s)) return;
   this.setData({ saving: false, saveError: err.message || "这次记录暂时没能保存，请检查网络后再试一次。" });
   wx.showToast({ title: err.message || "保存失败", icon: "none" });
  });
 },
 resolveSavedIntensity() {
  const v = this.data.lastSavedIntensity;
  return v !== null && v !== undefined ? v : this.data.intensityLevel;
 },
 openDiaryWithTemperature() {
  const q = [`intensity=${encodeURIComponent(String(this.resolveSavedIntensity()))}`];
  if (this.data.lastSavedEmotion) q.push(`emotion=${encodeURIComponent(this.data.lastSavedEmotion)}`);
  if (this.data.lastSavedScene) q.push(`scene=${encodeURIComponent(this.data.lastSavedScene)}`);
  nav(`/pages/diary-form/index?${q.join("&")}`);
 },
 openPractice() { nav(`/pages/task-detail/index?intensity=${encodeURIComponent(String(this.resolveSavedIntensity()))}&source=thermometer`); },
 openWeeklyReport() { nav("/pages/weekly-report/index?tab=pattern"); },
 openEmergencyGuide() { nav("/pages/emergency-guide/index", true); },
 openSupervision() { nav("/subpackages/staff/pages/supervision/index"); },
 dismissReceipt() { this.setData({ receipt: null }); },
});
