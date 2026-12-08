const { createSafeHomeApi } = require("../../services/api");
const { formatTime } = require("../../utils/chart");
const { buildTrendPoints, drawThermometerRibbon } = require("../../utils/thermometer-curve");
const { requireLogin, captureAuthSession, isCurrentAuthSession } = require("../../utils/authGuard");
const { getUiThemeClass } = require("../../utils/uiTheme");
const safetyState = require("../../utils/safetyState");

const api = createSafeHomeApi();
const QUICK = ["着急", "烦躁", "生气", "担心", "无力", "疲惫", "委屈", "平静"];
const RANGES = [
  { key: "today", label: "今日", title: "今日情绪丝带", emptyHint: "今天还没有记录" },
  { key: "7d", label: "近 7 天", title: "近 7 天情绪丝带", emptyHint: "近 7 天还没有记录" },
  { key: "30d", label: "近 30 天", title: "近 30 天情绪丝带", emptyHint: "近 30 天还没有记录" },
];
const LABELS = ["", "很平稳", "较放松", "轻微波动", "有点在意", "开始绷紧", "有些拉紧", "明显着急", "接近过载", "非常紧绷", "快撑不住了"];
const toneFor = (v) => (v <= 3 ? "calm" : v <= 5 ? "mid" : v <= 7 ? "tense" : "high");
const vibe = () => { try { wx.vibrateShort && wx.vibrateShort({ type: "light" }); } catch (e) {} };
const nav = (url, fb) => wx.navigateTo && wx.navigateTo({
  url,
  fail: () => (fb && wx.redirectTo
    ? wx.redirectTo({ url, fail: () => wx.showToast && wx.showToast({ title: "请直接联系身边可信赖的人或拨打官方热线", icon: "none" }) })
    : wx.showToast && wx.showToast({ title: "页面暂时未能打开，请稍后再试", icon: "none" })),
});
const fmtTime = (val, range) => {
  const t = formatTime(val);
  if (range === "today") return t;
  const m = String(val || "").match(/^\d{4}-(\d{2})-(\d{2})/);
  return m ? `${Number(m[1])}/${Number(m[2])} ${t}` : t;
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
    quickEmotions: QUICK, showDetails: false, detailsTouched: false,
    valenceLevel: 5, arousalLevel: 5, controlLevel: 5, emotionLabel: "", briefText: "",
    activeRange: "today", rangeOptions: RANGES, rangeTitle: RANGES[0].title, rangeEmptyHint: RANGES[0].emptyHint,
    records: [], recentRecords: [], trendPoints: [], selectedPointIndex: -1, selectedPoint: null,
    summary: { count: 0, min: null, max: null, avg: null }, loading: false, saving: false,
    errorMessage: "", saveError: "", receipt: null, lastSavedIntensity: 5, lastSavedEmotion: "",
    anchorBands: [], anchorMine: [], savingAnchors: false,
    boundaryNotice: "情绪温度计只用于自我观察和练习提示，不构成诊断或筛查。",
  },
  onLoad(options = {}) {
    this._disposed = false;
    this.setData({ uiThemeClass: getUiThemeClass() });
    const init = Number(options.intensity);
    const start = init >= 1 && init <= 10 ? init : this.data.intensityLevel;
    if (!requireLogin({
      redirectUrl: init >= 1 && init <= 10 ? `/pages/thermometer/index?intensity=${Math.round(init)}` : "/pages/thermometer/index",
      message: "请先登录后再记录情绪温度。",
    })) return;
    this.loadAnchors();
    this.syncIntensityVisual(start);
    this.loadTrend();
  },
  onShow() { this.setData({ uiThemeClass: getUiThemeClass() }); },
  onReady() { this.drawTrendCanvas(); },
  onUnload() { this._disposed = true; this._dayLoadId = (this._dayLoadId || 0) + 1; },
  loadAnchors() {
    const s = captureAuthSession();
    api.getThermometerAnchors().then((d) => {
      if (this._disposed || !isCurrentAuthSession(s) || !d) return;
      this.setData({ anchorBands: Array.isArray(d.bands) ? d.bands : [], anchorMine: Array.isArray(d.mine) ? d.mine : [] });
    }).catch(() => {});
  },
  saveAnchors(e) {
    const anchors = (e.detail && e.detail.anchors) || [];
    if (this.data.savingAnchors || this._disposed) return;
    const s = captureAuthSession();
    this.setData({ savingAnchors: true });
    api.saveMyThermometerAnchors(anchors).then((res) => {
      if (this._disposed || !isCurrentAuthSession(s)) return;
      this.setData({ anchorMine: (res && Array.isArray(res.anchors) ? res.anchors : anchors), savingAnchors: false });
      wx.showToast({ title: "已保存刻度", icon: "success" });
    }).catch((err) => {
      if (this._disposed || !isCurrentAuthSession(s)) return;
      this.setData({ savingAnchors: false });
      wx.showToast({ title: err.message || "刻度保存失败", icon: "none" });
    });
  },
  clampIntensity(v) { return Math.max(1, Math.min(10, Math.round(Number(v) || 1))); },
  syncIntensityVisual(v) {
    const l = this.clampIntensity(v);
    this.setData({ intensityLevel: l, intensityPercent: l * 10, intensityTone: toneFor(l), semanticLabel: LABELS[l] || "平稳" });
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
  toggleDetails() { this.setData({ showDetails: !this.data.showDetails }); },
  onValenceChange(event) { this.setData({ valenceLevel: this.clampIntensity(event.detail.value), detailsTouched: true }); },
  onArousalChange(event) { this.setData({ arousalLevel: this.clampIntensity(event.detail.value), detailsTouched: true }); },
  onControlChange(event) { this.setData({ controlLevel: this.clampIntensity(event.detail.value), detailsTouched: true }); },
  onEmotionLabelInput(e) { this.setData({ emotionLabel: e.detail.value }); },
  onBriefInput(e) { this.setData({ briefText: e.detail.value }); },
  switchRange(e) {
    const key = String((e.currentTarget.dataset && e.currentTarget.dataset.range) || "today");
    if (key === this.data.activeRange) return;
    vibe();
    const m = RANGES.find((r) => r.key === key) || RANGES[0];
    this.setData({ activeRange: m.key, rangeTitle: m.title, rangeEmptyHint: m.emptyHint, selectedPointIndex: -1, selectedPoint: null }, () => this.loadTrend());
  },
  loadDay() { return this.loadTrend(); },
  async loadTrend() {
    if (this._disposed) return;
    const s = captureAuthSession();
    const id = this._dayLoadId = (this._dayLoadId || 0) + 1;
    const range = this.data.activeRange || "today";
    this.setData({ loading: true, errorMessage: "" });
    try {
      let d;
      try { d = await api.getEmotionThermometerTrend({ range, date: this.data.date }); }
      catch (err) { if (range === "today") d = await api.getEmotionThermometerDay({ date: this.data.date }); else throw err; }
      if (this._disposed || id !== this._dayLoadId || !isCurrentAuthSession(s)) return;
      const records = (Array.isArray(d && d.items) ? d.items : []).map((it) => ({
        ...it, badgeLevel: this.clampIntensity(it.intensity_level), timeLabel: fmtTime(it.created_at, range), metaText: metaOf(it),
      }));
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
  saveRecord() {
    if (this.data.saving || this._disposed) return;
    const s = captureAuthSession();
    const lv = this.data.intensityLevel;
    const em = String(this.data.emotionLabel || "").trim();
    const ex = this.data.showDetails || this.data.detailsTouched;
    this.setData({ saving: true, saveError: "" });
    api.createEmotionThermometer({
      intensity_level: lv,
      valence_level: ex ? this.data.valenceLevel : undefined,
      arousal_level: ex ? this.data.arousalLevel : undefined,
      control_level: ex ? this.data.controlLevel : undefined,
      emotion_label: em,
      brief_text: this.data.briefText,
    }).then((rec) => {
      const ra = rec && rec.risk_assessment;
      const hi = Boolean(rec && (rec.risk_level === "high" || (ra && (ra.risk_tier === "high" || ra.risk_level === "high"))));
      if (ra) safetyState.applyRiskAssessment(ra);
      else if (hi) safetyState.applyRiskAssessment({ risk_tier: "high" });
      if (this._disposed || !isCurrentAuthSession(s)) return;
      if (hi) {
        const sub = (ra && ra.risk_subtype && ra.risk_subtype !== "none" ? ra.risk_subtype : "") || (rec && rec.risk_subtype && rec.risk_subtype !== "none" ? rec.risk_subtype : "");
        this.setData({ briefText: "", emotionLabel: "", saving: false, receipt: null });
        return nav(`/pages/emergency-guide/index${sub ? `?subtype=${encodeURIComponent(sub)}` : ""}`, true);
      }
      vibe();
      wx.showToast({ title: "已记录", icon: "success" });
      this.setData({
        briefText: "", emotionLabel: "", saving: false, detailsTouched: false,
        lastSavedIntensity: lv, lastSavedEmotion: em,
        receipt: (rec && rec.receipt) || { messages: [`已记下此刻 ${lv} 分的情绪温度。`], practice_available: true },
      });
      this.loadTrend();
    }).catch((err) => {
      if (this._disposed || !isCurrentAuthSession(s)) return;
      this.setData({ saving: false, saveError: err.message || "这次记录暂时没能保存，请检查网络后再试一次。" });
      wx.showToast({ title: err.message || "保存失败", icon: "none" });
    });
  },
  openDiaryWithTemperature() {
    const q = [`intensity=${encodeURIComponent(String(this.data.lastSavedIntensity || this.data.intensityLevel))}`];
    if (this.data.lastSavedEmotion) q.push(`emotion=${encodeURIComponent(this.data.lastSavedEmotion)}`);
    nav(`/pages/diary-form/index?${q.join("&")}`);
  },
  openPractice() { nav(`/pages/task-detail/index?intensity=${encodeURIComponent(String(this.data.lastSavedIntensity || this.data.intensityLevel))}&source=thermometer`); },
  dismissReceipt() { this.setData({ receipt: null }); },
});
