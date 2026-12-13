const { createSafeHomeApi } = require("../../services/api");
const { requireLogin, captureAuthSession, isCurrentAuthSession } = require("../../utils/authGuard");
const { displayEmotions } = require("../../utils/emotion-entry");
const { formatLocalDateParts } = require("../../utils/chart");
const { getUiThemeClass } = require("../../utils/uiTheme");
const safetyState = require("../../utils/safetyState");
const { evaluateOfflineRisk } = require("../../utils/generatedRiskRules");

const api = createSafeHomeApi();
const NET = new Set(["network_error", "local_http_error", "ERR_NETWORK"]);
const PRESETS = ["着急", "烦躁", "生气", "担心", "委屈", "无力", "自责", "疲惫", "紧张", "平静"];
const EMOTION_FILTERS = ["全部", "着急", "烦躁", "生气", "担心", "委屈", "自责", "疲惫", "平静"];
const PERIODS = [
  { key: "all", label: "全部" },
  { key: "30d", label: "近 30 天" },
  { key: "90d", label: "近 90 天" },
];
const vibe = () => { try { wx.vibrateShort && wx.vibrateShort({ type: "light" }); } catch (e) {} };
const normInt = (v) => (v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? null : Math.min(10, Math.max(0, Math.round(Number(v)))));
const FALLBACK_SCENE = "日常片段";
const sanitizeScene = (raw) => {
  const clean = String(raw || "").trim();
  return !clean || /^[\d\s]+$/.test(clean) ? FALLBACK_SCENE : clean;
};
const dateFromFor = (period) => {
  if (period !== "30d" && period !== "90d") return "";
  const d = new Date(Date.now() - (period === "30d" ? 29 : 89) * 86400000);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
const fmtRec = (it) => {
  const ts = it.event_time || it.created_at || "";
  const dt = formatLocalDateParts(ts);
  const lv = normInt(it.parent_emotion_intensity);
  const em = [it.parent_emotion ? `我：${displayEmotions(it.parent_emotion)}` : "", it.child_emotion ? `孩子：${displayEmotions(it.child_emotion)}` : ""].filter(Boolean).join(" / ") || "情绪待补充";
  const sceneText = sanitizeScene(it.scene);
  return {
    id: it.id || `${ts}-${it.scene || "r"}`, rawScene: it.scene || "", rawDescription: it.event_description || "",
    rawThought: it.automatic_thought || "", rawBehavior: it.behavior || "",
    rawParentEmotion: it.parent_emotion || "", rawIntensity: lv !== null ? lv : 5, ...dt,
    sceneText, descriptionText: it.event_description || it.raw_text || "这次记录暂未填写事件描述。",
    emotionText: em, intensityText: lv !== null ? (lv === 0 ? "0 / 10 (平静)" : `${lv} / 10`) : "待补充",
    intensityMarks: Array.from({ length: 10 }, (_, i) => ({ key: i, level: i + 1, active: lv !== null && i < lv })),
  };
};
const summarize = (records, active) => {
  const now = new Date();
  const ym = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
  const mItems = records.filter((r) => r.ym === ym);
  const mLevels = mItems.map((r) => r.rawIntensity).filter(Number.isFinite);
  const scenes = [];
  records.forEach((r) => { if (r.sceneText && !scenes.includes(r.sceneText)) scenes.push(r.sceneText); });
  const sceneFilters = ["全部", ...scenes.slice(0, 8)];
  const activeScene = sceneFilters.includes(active) ? active : "全部";
  return {
    monthCount: mItems.length,
    monthAvgText: mLevels.length ? (mLevels.reduce((a, b) => a + b, 0) / mLevels.length).toFixed(1) : "-",
    sceneFilters, activeScene,
    visibleRecords: activeScene === "全部" ? records : records.filter((r) => r.sceneText === activeScene),
  };
};

Page({
  data: {
    uiThemeClass: getUiThemeClass(),
    loading: true, records: [], visibleRecords: [], monthCount: 0, monthAvgText: "-",
    searchQuery: "", emotionFilters: EMOTION_FILTERS, activeEmotion: "全部",
    periodOptions: PERIODS, activePeriod: "all", hasActiveFilter: false,
    sceneFilters: ["全部"], activeScene: "全部", errorMessage: "", errorTitle: "", errorKind: "error",
    editingRecord: null, editScene: "", editDescription: "", editThought: "", editBehavior: "", editIntensity: 5,
    editEmotion: "", editEmotionDisplay: "", editEmotionChanged: false, editEmotionPresets: PRESETS,
    editError: "", savingEdit: false, deletingId: "",
  },
  onLoad() {
    this.setData({ uiThemeClass: getUiThemeClass() });
    if (!requireLogin({ redirectUrl: "/pages/diary-history/index", message: "请先登录后再查看情绪记录。" })) return this.setData({ loading: false });
    this._authorized = true;
    this.loadRecords();
  },
  onShow() {
    this._hidden = false;
    this.setData({ uiThemeClass: getUiThemeClass() });
    if (this._readSession && !isCurrentAuthSession(this._readSession)) { this.setData({ records: [], visibleRecords: [], loading: false }); return this.onLoad(); }
    if (this._authorized && (this._loadedOnce || (this.data.loading && this._readSession))) this.loadRecords();
  },
  onHide() { this._hidden = true; this.clearSearchTimer(); },
  onUnload() { this._consentDisposed = true; this._hidden = true; this.clearSearchTimer(); },
  clearSearchTimer() { if (this._searchTimer) { clearTimeout(this._searchTimer); this._searchTimer = null; } },
  noop() {},
  computeHasFilter(q, em, period, sc) {
    return Boolean(String(q || "").trim() || (em && em !== "全部") || (period && period !== "all") || (sc && sc !== "全部"));
  },
  async loadRecords() {
    const s = captureAuthSession();
    this._readSession = s;
    const reqId = this._reqId = (this._reqId || 0) + 1;
    const ok = () => !this._hidden && !this._consentDisposed && reqId === this._reqId && isCurrentAuthSession(s);
    const q = String(this.data.searchQuery || "").trim();
    const em = this.data.activeEmotion && this.data.activeEmotion !== "全部" ? this.data.activeEmotion : "";
    const df = dateFromFor(this.data.activePeriod);
    const params = { limit: 50 };
    if (q) params.q = q;
    if (em) params.emotion = em;
    if (df) params.date_from = df;
    const hasActiveFilter = this.computeHasFilter(q, this.data.activeEmotion, this.data.activePeriod, this.data.activeScene);
    this.setData({ loading: true, errorMessage: "", errorTitle: "", errorKind: "error", hasActiveFilter });
    try {
      const res = await api.listDiaries(params);
      if (!ok()) return;
      const records = (res && Array.isArray(res.items) ? res.items : []).map(fmtRec);
      this._loadedOnce = true;
      const sum = summarize(records, this.data.activeScene);
      this.setData({
        loading: false, records, ...sum,
        hasActiveFilter: this.computeHasFilter(q, this.data.activeEmotion, this.data.activePeriod, sum.activeScene),
      });
    } catch (e) {
      if (!ok()) return;
      const net = Boolean(e && (NET.has(e.code) || e.status === 0));
      this._loadedOnce = true;
      this.setData({
        loading: false, records: [], visibleRecords: [],
        errorKind: net ? "network" : "error",
        errorTitle: net ? "网络连接不稳定" : "暂时无法读取记录",
        errorMessage: net ? "请检查网络后再试，已经保存的记录仍会保留。" : (e && e.message) || "数据没有成功加载，已经保存的记录不会因此丢失。",
      });
    }
  },
  onSearchInput(e) {
    const val = String((e && e.detail && e.detail.value) || "");
    this.setData({ searchQuery: val, hasActiveFilter: this.computeHasFilter(val, this.data.activeEmotion, this.data.activePeriod, this.data.activeScene) });
    this.clearSearchTimer();
    this._searchTimer = setTimeout(() => { this._searchTimer = null; this.loadRecords(); }, 320);
  },
  onSearchConfirm() { this.clearSearchTimer(); this.loadRecords(); },
  clearSearch() {
    this.clearSearchTimer();
    this.setData({ searchQuery: "" }, () => this.loadRecords());
  },
  selectEmotionFilter(e) {
    const em = String((e.currentTarget.dataset && e.currentTarget.dataset.emotion) || "全部");
    if (em === this.data.activeEmotion) return;
    vibe();
    this.setData({ activeEmotion: em }, () => this.loadRecords());
  },
  selectPeriodFilter(e) {
    const p = String((e.currentTarget.dataset && e.currentTarget.dataset.period) || "all");
    if (p === this.data.activePeriod) return;
    vibe();
    this.setData({ activePeriod: p }, () => this.loadRecords());
  },
  selectSceneFilter(e) {
    const sc = String((e.currentTarget.dataset && e.currentTarget.dataset.scene) || "全部");
    if (sc !== this.data.activeScene) {
      vibe();
      const sum = summarize(this.data.records, sc);
      this.setData({ ...sum, hasActiveFilter: this.computeHasFilter(this.data.searchQuery, this.data.activeEmotion, this.data.activePeriod, sum.activeScene) });
    }
  },
  resetSceneFilter() {
    const sum = summarize(this.data.records, "全部");
    this.setData({ ...sum, hasActiveFilter: this.computeHasFilter(this.data.searchQuery, this.data.activeEmotion, this.data.activePeriod, "全部") });
  },
  resetAllFilters() {
    this.clearSearchTimer();
    this.setData({ searchQuery: "", activeEmotion: "全部", activePeriod: "all", activeScene: "全部", hasActiveFilter: false }, () => this.loadRecords());
  },
  openFeedback(e) {
    const id = String((e.currentTarget.dataset && e.currentTarget.dataset.id) || "");
    if (id) wx.navigateTo({ url: `/pages/feedback-result/index?diary_id=${encodeURIComponent(id)}`, fail: () => wx.showToast && wx.showToast({ title: "页面暂时未能打开，请稍后再试", icon: "none" }) });
  },
  openEditSheet(e) {
    const f = this.data.records.find((r) => r.id === String((e.currentTarget.dataset && e.currentTarget.dataset.id) || ""));
    if (!f) return;
    this.setData({
      editingRecord: f, editScene: sanitizeScene(f.rawScene), editDescription: f.rawDescription || f.descriptionText,
      editThought: f.rawThought || "", editBehavior: f.rawBehavior || "",
      editIntensity: f.rawIntensity, editEmotion: "", editEmotionDisplay: displayEmotions(f.rawParentEmotion) || "未填写",
      editEmotionChanged: false, editError: "", savingEdit: false,
    });
  },
  closeEditSheet() { this.setData({ editingRecord: null, editError: "", savingEdit: false }); },
  onEditSceneInput(e) { this.setData({ editScene: e.detail.value, editError: "" }); },
  onEditDescriptionInput(e) { this.setData({ editDescription: e.detail.value, editError: "" }); },
  onEditThoughtInput(e) { this.setData({ editThought: e.detail.value, editError: "" }); },
  onEditBehaviorInput(e) { this.setData({ editBehavior: e.detail.value, editError: "" }); },
  onEditIntensityChange(e) { this.setData({ editIntensity: Number(e.detail.value), editError: "" }); },
  pickEditEmotion(e) {
    const w = String((e.currentTarget.dataset && e.currentTarget.dataset.word) || "");
    if (w) { vibe(); this.setData({ editEmotion: w, editEmotionDisplay: w, editEmotionChanged: true, editError: "" }); }
  },
  async saveEdit() {
    const target = this.data.editingRecord;
    if (!target || this.data.savingEdit || this._consentDisposed) return;
    const scene = String(this.data.editScene || "").trim(), desc = String(this.data.editDescription || "").trim();
    if (!scene) return this.setData({ editError: "请填写场景。" });
    if (!desc) return this.setData({ editError: "请填写具体经过。" });
    const payload = {
      scene,
      event_description: desc,
      parent_emotion_intensity: this.data.editIntensity,
      automatic_thought: String(this.data.editThought || "").trim(),
      behavior: String(this.data.editBehavior || "").trim(),
    };
    if (this.data.editEmotionChanged && this.data.editEmotion) payload.parent_emotion = this.data.editEmotion;
    let offlineRisk = null;
    try {
      const eng = safetyState && typeof safetyState.getEngineState === "function" ? safetyState.getEngineState() : {};
      offlineRisk = evaluateOfflineRisk({ text: [scene, desc, payload.automatic_thought, payload.behavior, payload.parent_emotion].filter(Boolean).join("\n"), temperature: this.data.editIntensity }, { state: eng });
    } catch (err) { offlineRisk = null; }
    if (offlineRisk && (offlineRisk.risk_tier === "high" || offlineRisk.risk_level === "high")) {
      if (safetyState && typeof safetyState.applyRiskAssessment === "function") safetyState.applyRiskAssessment(offlineRisk);
      this.setData({ editingRecord: null, savingEdit: false, editError: "" });
      const sub = offlineRisk.risk_subtype && offlineRisk.risk_subtype !== "none" ? `?subtype=${encodeURIComponent(offlineRisk.risk_subtype)}` : "";
      const url = `/pages/emergency-guide/index${sub}`;
      wx.navigateTo({ url, fail: () => wx.redirectTo && wx.redirectTo({ url }) });
      return;
    }
    const s = captureAuthSession();
    this.setData({ savingEdit: true, editError: "" });
    try {
      const upd = await api.updateDiary(target.id, payload);
      if (this._consentDisposed || !isCurrentAuthSession(s)) return;
      const hi = Boolean(upd && (upd.risk_level === "high" || (upd.risk_assessment && (upd.risk_assessment.risk_tier === "high" || upd.risk_assessment.risk_level === "high"))));
      if (upd && upd.risk_assessment) safetyState.applyRiskAssessment(upd.risk_assessment);
      else if (hi) safetyState.applyRiskAssessment({ risk_tier: "high" });
      const next = this.data.records.map((r) => (r.id === target.id ? fmtRec(upd) : r));
      this.setData({ records: next, ...summarize(next, this.data.activeScene), editingRecord: null, savingEdit: false });
      if (hi) return wx.navigateTo({ url: "/pages/emergency-guide/index" });
      wx.showToast({ title: "已更新记录", icon: "success" });
    } catch (e) {
      if (!this._consentDisposed && isCurrentAuthSession(s)) this.setData({ savingEdit: false, editError: (e && e.message) || "修改暂时没能保存，请稍后再试。" });
    }
  },
  confirmDeleteRecord(e) {
    const id = String((e.currentTarget.dataset && e.currentTarget.dataset.id) || "");
    if (!id || this.data.deletingId) return;
    wx.showModal({
      title: "删除这条记录？", content: "删除后这条情绪记录将无法恢复。", confirmText: "确认删除", confirmColor: "#8A2F2A", cancelText: "保留",
      success: (res) => { if (res && res.confirm) this.performDeleteRecord(id); },
    });
  },
  async performDeleteRecord(id) {
    if (!id || this.data.deletingId || this._consentDisposed) return;
    const s = captureAuthSession();
    this.setData({ deletingId: id });
    try {
      await api.deleteDiary(id);
      if (this._consentDisposed || !isCurrentAuthSession(s)) return;
      const next = this.data.records.filter((r) => r.id !== id);
      this.setData({ records: next, ...summarize(next, this.data.activeScene) });
      wx.showToast({ title: "已删除", icon: "success" });
    } catch (e) {
      if (!this._consentDisposed && isCurrentAuthSession(s)) wx.showToast({ title: (e && e.message) || "删除失败，请稍后再试", icon: "none" });
    } finally {
      if (!this._consentDisposed) this.setData({ deletingId: "" });
    }
  },
  retry() { this.loadRecords(); },
  startDiary() { wx.navigateTo({ url: "/pages/diary-form/index", fail: () => wx.showToast && wx.showToast({ title: "页面暂时未能打开，请稍后再试", icon: "none" }) }); },
});
