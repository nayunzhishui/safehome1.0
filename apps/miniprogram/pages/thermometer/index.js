const { createSafeHomeApi } = require("../../services/api");
const { formatTime } = require("../../utils/chart");
const { curveLayout } = require("../../utils/thermometer-curve");
const { requireLogin, captureAuthSession, isCurrentAuthSession } = require("../../utils/authGuard");
const safetyState = require("../../utils/safetyState");

const api = createSafeHomeApi();

function navigateSafe(url, { fallbackRedirect = false } = {}) {
  if (!url || typeof wx.navigateTo !== "function") return;
  wx.navigateTo({
    url,
    fail: () => {
      if (fallbackRedirect && typeof wx.redirectTo === "function") {
        wx.redirectTo({
          url,
          fail: () => {
            if (typeof wx.showToast === "function") {
              wx.showToast({ title: "请直接联系身边可信赖的人或拨打官方热线", icon: "none" });
            }
          },
        });
        return;
      }
      if (typeof wx.showToast === "function") {
        wx.showToast({ title: "页面暂时未能打开，请稍后再试", icon: "none" });
      }
    },
  });
}

// 曲线盒子与页面同宽（左右各留 40rpx 页边距）。
function curveBoxWidth() {
  let windowWidth = 375;
  try {
    const info = wx.getWindowInfo ? wx.getWindowInfo() : wx.getSystemInfoSync();
    windowWidth = Number(info.windowWidth) || windowWidth;
  } catch (error) {
    // 读不到窗口宽度时按 375 计算。
  }
  return windowWidth - (80 * windowWidth) / 750;
}

function recordMeta(item) {
  const parts = [];
  if (item.emotion_label) parts.push(item.emotion_label);
  if (item.valence_level) parts.push(`愉悦 ${item.valence_level}`);
  if (item.arousal_level) parts.push(`唤起 ${item.arousal_level}`);
  if (item.control_level) parts.push(`可控 ${item.control_level}`);
  return parts.join(" · ");
}

function todayKey() {
  const now = new Date();
  const year = now.getFullYear();
  const month = `${now.getMonth() + 1}`.padStart(2, "0");
  const day = `${now.getDate()}`.padStart(2, "0");
  return `${year}-${month}-${day}`;
}

Page({
  data: {
    date: todayKey(),
    intensityLevel: 5,
    intensityPercent: 50,
    valenceLevel: 5,
    arousalLevel: 5,
    controlLevel: 5,
    emotionLabel: "",
    briefText: "",
    records: [],
    recentRecords: [],
    curve: null,
    summary: { count: 0, min: null, max: null, avg: null },
    selectedPoint: null,
    loading: false,
    saving: false,
    errorMessage: "",
    saveError: "",
    receipt: null,
    anchorBands: [],
    anchorMine: [],
    savingAnchors: false,
    boundaryNotice: "情绪温度计只用于自我观察和练习提示，不构成诊断或筛查。",
  },

  onLoad(options = {}) {
    this._disposed = false;
    // 首页点刻度会带上初始强度；只作为默认值，确认“记录一次”后才保存。
    const initial = Number(options.intensity);
    const startLevel = initial >= 1 && initial <= 10 ? initial : this.data.intensityLevel;
    if (!requireLogin({
      redirectUrl: initial >= 1 && initial <= 10 ? `/pages/thermometer/index?intensity=${Math.round(initial)}` : "/pages/thermometer/index",
      message: "请先登录后再记录情绪温度。",
    })) {
      return;
    }
    this.loadAnchors();
    this.syncIntensityVisual(startLevel);
    this.loadDay();
  },

  onUnload() {
    this._disposed = true;
    this._dayLoadId = (this._dayLoadId || 0) + 1;
  },

  loadAnchors() {
    const session = captureAuthSession();
    api.getThermometerAnchors()
      .then((data) => {
        if (this._disposed || !isCurrentAuthSession(session) || !data) return;
        this.setData({
          anchorBands: Array.isArray(data.bands) ? data.bands : [],
          anchorMine: Array.isArray(data.mine) ? data.mine : [],
        });
      })
      .catch(() => {});
  },

  saveAnchors(event) {
    const anchors = (event.detail && event.detail.anchors) || [];
    if (this.data.savingAnchors || this._disposed) return;
    const session = captureAuthSession();
    this.setData({ savingAnchors: true });
    api.saveMyThermometerAnchors(anchors)
      .then((res) => {
        if (this._disposed || !isCurrentAuthSession(session)) return;
        this.setData({
          anchorMine: (res && Array.isArray(res.anchors) ? res.anchors : anchors),
          savingAnchors: false,
        });
        wx.showToast({ title: "已保存刻度", icon: "success" });
      })
      .catch((error) => {
        if (this._disposed || !isCurrentAuthSession(session)) return;
        this.setData({ savingAnchors: false });
        wx.showToast({ title: error.message || "刻度保存失败", icon: "none" });
      });
  },

  clampIntensity(value) {
    return Math.max(1, Math.min(10, Math.round(Number(value) || 1)));
  },

  syncIntensityVisual(value) {
    const level = this.clampIntensity(value);
    this.setData({
      intensityLevel: level,
      intensityPercent: Math.round((level / 10) * 100),
    });
  },

  onIntensityChange(event) {
    this.syncIntensityVisual(event.detail.value);
  },

  decreaseIntensity() {
    this.syncIntensityVisual(this.data.intensityLevel - 1);
  },

  increaseIntensity() {
    this.syncIntensityVisual(this.data.intensityLevel + 1);
  },

  onValenceChange(event) {
    this.setData({ valenceLevel: this.clampIntensity(event.detail.value) });
  },

  onArousalChange(event) {
    this.setData({ arousalLevel: this.clampIntensity(event.detail.value) });
  },

  onControlChange(event) {
    this.setData({ controlLevel: this.clampIntensity(event.detail.value) });
  },

  onEmotionLabelInput(event) {
    this.setData({ emotionLabel: event.detail.value });
  },

  onBriefInput(event) {
    this.setData({ briefText: event.detail.value });
  },

  loadDay() {
    if (this._disposed) return;
    const session = captureAuthSession();
    const loadId = this._dayLoadId = (this._dayLoadId || 0) + 1;
    this.setData({ loading: true, errorMessage: "" });
    api
      .getEmotionThermometerDay({ date: this.data.date })
      .then((data) => {
        if (this._disposed || loadId !== this._dayLoadId || !isCurrentAuthSession(session)) return;
        const records = (data.items || []).map((item) => ({ ...item, timeLabel: formatTime(item.created_at), metaText: recordMeta(item) }));
        this.setData({
          records,
          recentRecords: records.slice().reverse(),
          curve: curveLayout(records, curveBoxWidth()),
          selectedPoint: null,
          summary: data.summary || { count: 0, min: null, max: null, avg: null },
          boundaryNotice: data.boundary_notice || this.data.boundaryNotice,
          loading: false,
        });
      })
      .catch((error) => {
        if (this._disposed || loadId !== this._dayLoadId || !isCurrentAuthSession(session)) return;
        this.setData({
          loading: false,
          errorMessage: error.message || "今日温度记录暂时没能读取，请检查网络后再试一次。",
        });
        wx.showToast({ title: error.message || "读取失败", icon: "none" });
      });
  },

  saveRecord() {
    if (this.data.saving || this._disposed) {
      return;
    }
    const session = captureAuthSession();
    this.setData({ saving: true, saveError: "" });
    api
      .createEmotionThermometer({
        intensity_level: this.data.intensityLevel,
        valence_level: this.data.valenceLevel,
        arousal_level: this.data.arousalLevel,
        control_level: this.data.controlLevel,
        emotion_label: this.data.emotionLabel,
        brief_text: this.data.briefText,
      })
      .then((record) => {
        const ra = record && record.risk_assessment;
        const isHighRisk = Boolean(
          record && (
            record.risk_level === "high"
            || (ra && (ra.risk_tier === "high" || ra.risk_level === "high"))
          ),
        );
        if (ra) {
          safetyState.applyRiskAssessment(ra);
        } else if (isHighRisk) {
          safetyState.applyRiskAssessment({ risk_tier: "high" });
        }
        if (this._disposed || !isCurrentAuthSession(session)) return;
        if (isHighRisk) {
          const subtype = (ra && ra.risk_subtype && ra.risk_subtype !== "none" ? ra.risk_subtype : "")
            || (record && record.risk_subtype && record.risk_subtype !== "none" ? record.risk_subtype : "");
          const query = subtype ? `?subtype=${encodeURIComponent(subtype)}` : "";
          this.setData({
            briefText: "",
            emotionLabel: "",
            saving: false,
            receipt: null,
          });
          navigateSafe(`/pages/emergency-guide/index${query}`, { fallbackRedirect: true });
          return;
        }
        wx.showToast({ title: "已记录", icon: "success" });
        this.setData({
          briefText: "",
          emotionLabel: "",
          saving: false,
          receipt: record && record.receipt ? record.receipt : null,
        });
        this.loadDay();
      })
      .catch((error) => {
        if (this._disposed || !isCurrentAuthSession(session)) return;
        this.setData({
          saving: false,
          saveError: error.message || "这次记录暂时没能保存，请检查网络后再试一次。",
        });
        wx.showToast({ title: error.message || "保存失败", icon: "none" });
      });
  },

  openPractice() {
    navigateSafe("/pages/training-card/index");
  },

  dismissReceipt() {
    this.setData({ receipt: null });
  },

  selectPoint(event) {
    const index = Number(event.currentTarget.dataset.index);
    const point = this.data.curve && this.data.curve.points[index];
    if (point) this.setData({ selectedPoint: point });
  },
});
