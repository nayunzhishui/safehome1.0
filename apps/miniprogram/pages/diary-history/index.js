const { createSafeHomeApi } = require("../../services/api");
const { requireLogin, captureAuthSession, isCurrentAuthSession } = require("../../utils/authGuard");
const { displayEmotions } = require("../../utils/emotion-entry");
const { getUiThemeClass } = require("../../utils/uiTheme");
const safetyState = require("../../utils/safetyState");

const api = createSafeHomeApi();
const NET = new Set(["network_error", "local_http_error", "ERR_NETWORK"]);
const PRESETS = ["着急", "烦躁", "生气", "担心", "委屈", "无力", "自责", "疲惫", "紧张", "平静"];
const vibe = () => { try { wx.vibrateShort && wx.vibrateShort({ type: "light" }); } catch (e) {} };
const normInt = (v) => (v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? null : Math.min(10, Math.max(0, Math.round(Number(v)))));
const fmtDT = (v) => {
  const m = String(v || "").match(/^(\d{4})-(\d{2})-(\d{2})(?:[T\s](\d{2}):(\d{2}))?/);
  return m ? { ym: `${m[1]}-${m[2]}`, dayNum: m[3], monthText: `${Number(m[2])}月`, timeText: m[4] && m[5] ? `${m[4]}:${m[5]}` : "" } : { ym: "", dayNum: "--", monthText: "待补充", timeText: "" };
};
const FALLBACK_SCENE = "日常片段";
const sanitizeScene = (raw) => {
  const clean = String(raw || "").trim();
  return !clean || /^[\d\s]+$/.test(clean) ? FALLBACK_SCENE : clean;
};
const fmtRec = (it) => {
  const ts = it.event_time || it.created_at || "";
  const dt = fmtDT(ts);
  const lv = normInt(it.parent_emotion_intensity);
  const em = [it.parent_emotion ? `我：${displayEmotions(it.parent_emotion)}` : "", it.child_emotion ? `孩子：${displayEmotions(it.child_emotion)}` : ""].filter(Boolean).join(" / ") || "情绪待补充";
  const sceneText = sanitizeScene(it.scene);
  return {
    id: it.id || `${ts}-${it.scene || "r"}`, rawScene: it.scene || "", rawDescription: it.event_description || "",
    rawParentEmotion: it.parent_emotion || "", rawIntensity: lv !== null ? lv : 5, ...dt,
    sceneText, descriptionText: it.event_description || it.raw_text || "这次记录暂未填写事件描述。",
    emotionText: em, intensityText: lv !== null ? `${lv} / 10` : "待补充",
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
    sceneFilters: ["全部"], activeScene: "全部", errorMessage: "", errorTitle: "", errorKind: "error",
    editingRecord: null, editScene: "", editDescription: "", editIntensity: 5,
    editEmotion: "", editEmotionDisplay: "", editEmotionChanged: false, editEmotionPresets: PRESETS,
    editError: "", savingEdit: false,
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
  onHide() { this._hidden = true; },
  onUnload() { this._consentDisposed = true; this._hidden = true; },
  noop() {},
  async loadRecords() {
    const s = captureAuthSession();
    this._readSession = s;
    const reqId = this._reqId = (this._reqId || 0) + 1;
    const ok = () => !this._hidden && !this._consentDisposed && reqId === this._reqId && isCurrentAuthSession(s);
    this.setData({ loading: true, errorMessage: "", errorTitle: "", errorKind: "error" });
    try {
      const res = await api.listDiaries({ limit: 50 });
      if (!ok()) return;
      const records = (res && Array.isArray(res.items) ? res.items : []).map(fmtRec);
      this._loadedOnce = true;
      this.setData({ loading: false, records, ...summarize(records, this.data.activeScene) });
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
  selectSceneFilter(e) {
    const sc = String((e.currentTarget.dataset && e.currentTarget.dataset.scene) || "全部");
    if (sc !== this.data.activeScene) { vibe(); this.setData(summarize(this.data.records, sc)); }
  },
  resetSceneFilter() { this.setData(summarize(this.data.records, "全部")); },
  openFeedback(e) {
    const id = String((e.currentTarget.dataset && e.currentTarget.dataset.id) || "");
    if (id) wx.navigateTo({ url: `/pages/feedback-result/index?diary_id=${encodeURIComponent(id)}`, fail: () => wx.showToast && wx.showToast({ title: "页面暂时未能打开，请稍后再试", icon: "none" }) });
  },
  openEditSheet(e) {
    const f = this.data.records.find((r) => r.id === String((e.currentTarget.dataset && e.currentTarget.dataset.id) || ""));
    if (!f) return;
    this.setData({
      editingRecord: f, editScene: sanitizeScene(f.rawScene), editDescription: f.rawDescription || f.descriptionText,
      editIntensity: f.rawIntensity, editEmotion: "", editEmotionDisplay: displayEmotions(f.rawParentEmotion) || "未填写",
      editEmotionChanged: false, editError: "", savingEdit: false,
    });
  },
  closeEditSheet() { this.setData({ editingRecord: null, editError: "", savingEdit: false }); },
  onEditSceneInput(e) { this.setData({ editScene: e.detail.value, editError: "" }); },
  onEditDescriptionInput(e) { this.setData({ editDescription: e.detail.value, editError: "" }); },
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
    const payload = { scene, event_description: desc, parent_emotion_intensity: this.data.editIntensity };
    if (this.data.editEmotionChanged && this.data.editEmotion) payload.parent_emotion = this.data.editEmotion;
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
    if (!id) return;
    wx.showModal({
      title: "删除这条记录？", content: "删除后这条情绪记录将无法恢复。", confirmText: "确认删除", confirmColor: "#8A2F2A", cancelText: "保留",
      success: (res) => { if (res && res.confirm) this.performDeleteRecord(id); },
    });
  },
  async performDeleteRecord(id) {
    const s = captureAuthSession();
    try {
      await api.deleteDiary(id);
      if (this._consentDisposed || !isCurrentAuthSession(s)) return;
      const next = this.data.records.filter((r) => r.id !== id);
      this.setData({ records: next, ...summarize(next, this.data.activeScene) });
      wx.showToast({ title: "已删除", icon: "success" });
    } catch (e) {
      if (!this._consentDisposed && isCurrentAuthSession(s)) wx.showToast({ title: (e && e.message) || "删除失败，请稍后再试", icon: "none" });
    }
  },
  retry() { this.loadRecords(); },
  startDiary() { wx.navigateTo({ url: "/pages/diary-form/index", fail: () => wx.showToast && wx.showToast({ title: "页面暂时未能打开，请稍后再试", icon: "none" }) }); },
});
