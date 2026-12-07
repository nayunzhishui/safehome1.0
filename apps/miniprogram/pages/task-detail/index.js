const { createSafeHomeApi } = require("../../services/api");
const { ensureServiceConsent, finishServiceConsent } = require("../../utils/serviceConsent");
const { joinRules, sanitizeTheorySource } = require("../../utils/card-text");
const { getUiThemeClass } = require("../../utils/uiTheme");
const api = createSafeHomeApi();

const CHECKIN_HANDOFF_KEY = "safehome:taskDetailCheckinHandoff";

function vibrateLight() {
  try {
    if (typeof wx !== "undefined" && typeof wx.vibrateShort === "function") {
      wx.vibrateShort({ type: "light" });
    }
  } catch (error) {}
}

function safeDecode(raw) {
  if (!raw) return "";
  try {
    return decodeURIComponent(String(raw));
  } catch (error) {
    return String(raw);
  }
}

function readStorageSafe(key, fallback = null) {
  try {
    const value = wx.getStorageSync(key);
    return value === undefined || value === null || value === "" ? fallback : value;
  } catch (error) {
    return fallback;
  }
}

function writeStorageSafe(key, value) {
  try {
    if (typeof wx !== "undefined" && typeof wx.setStorageSync === "function") {
      wx.setStorageSync(key, value);
    }
  } catch (error) {}
}

function anchorPhaseFor(secondsLeft, running) {
  if (secondsLeft <= 0) return "已完成 15 秒稳住，肩膀轻放下来";
  if (!running) return secondsLeft === 15 ? "准备就绪：吸气 4 秒 / 呼气 6 秒" : `已暂停，还剩 ${secondsLeft} 秒`;
  const elapsed = 15 - secondsLeft;
  if (elapsed < 4) return "慢慢吸气（4 秒）";
  if (elapsed < 10) return "缓缓吐气（6 秒）";
  return "最后 5 秒，把双脚踩稳地面";
}

// Legacy navigation IDs select a real card; they never provide fallback content.
const TASK_CARD_IDS = {
  emotion_education: "emotion_naming", emotion_awareness: "emotion_naming",
  body_regulation: "three_second_pause", pause_training: "three_second_pause",
  cognitive_adjustment: "cognitive_flexibility", alternative_thought: "cognitive_flexibility",
  communication_expression: "alternative_behavior", positive_interaction: "alternative_behavior",
  nonjudgmental_company: "nonjudgmental_response", relationship_repair: "nonjudgmental_response",
};

Page({
  data: {
    uiThemeClass: getUiThemeClass(),
    task: null,
    loading: true,
    errorMessage: "",
    diaryId: "",
    reflection: "",
    emotionLevel: 5,
    emotionTouched: false,
    serviceReady: false,
    serviceConsent: null,
    serviceEntryError: "",
    theoryOpen: false,
    // Things 3 可勾选步骤
    stepCheckedMap: {},
    completedStepCount: 0,
    // 15 秒呼吸倒计时
    anchorLeft: 15,
    anchorRunning: false,
    anchorPhaseText: anchorPhaseFor(15, false),
  },

  _anchorTimer: null,

  onLoad(options = {}) {
    this._consentDisposed = false;
    this._cardId = safeDecode(options.card_id || "") || TASK_CARD_IDS[safeDecode(options.id || "")] || "";
    this.setData({
      uiThemeClass: getUiThemeClass(),
      diaryId: safeDecode(options.diary_id || ""),
    });
  },

  onShow() {
    this._hidden = false;
    this._userId = (readStorageSafe("auth_user", null) || {}).id;
    this._token = readStorageSafe("auth_token", "");
    this.setData({ uiThemeClass: getUiThemeClass() });
    return this.loadTask();
  },

  isCurrentAccount() {
    return !this._hidden && !this._consentDisposed
      && this._userId === (readStorageSafe("auth_user", null) || {}).id
      && this._token === readStorageSafe("auth_token", "");
  },

  async loadTask() {
    const requestId = this._requestId = (this._requestId || 0) + 1;
    this.setData({ task: null, loading: true, errorMessage: "" });
    try {
      if (!this._cardId) throw new Error("缺少有效的训练卡信息，请返回重新选择。");
      const result = await api.listCards();
      if (requestId !== this._requestId || !this.isCurrentAccount()) return false;
      const card = (result.items || []).find((item) => item.id === this._cardId);
      if (!card) throw new Error("这张训练卡当前未开放，请返回选择可用练习。");
      const steps = card.steps || [];
      this.setData({
        loading: false,
        theoryOpen: false,
        task: {
          id: card.id,
          cardId: card.id,
          title: card.user_facing_title || card.title || "陪伴练习",
          subtitle: card.purpose || card.subtitle || "",
          scenario: card.suitable_scene || (card.suitable_for || [])[0] || "请按个人情况选择",
          duration: card.duration_minutes ? `${card.duration_minutes} 分钟` : "按个人节奏",
          stampDuration: card.duration_minutes ? `约${card.duration_minutes}分钟` : "轻起步",
          ageBandsText: Array.isArray(card.age_bands) ? card.age_bands.join("、") : "",
          goal: card.today_goal || steps[0] || "",
          anchor15s: card.anchor_15s || "",
          ifThen: card.if_then || "",
          hotPhrase: card.hot_phrase || "",
          calmPhrase: card.calm_phrase || "",
          planB: card.plan_b || "",
          theorySource: sanitizeTheorySource(card.theory_source || ""),
          steps,
          scripts: card.example_phrase || card.example ? [card.example_phrase || card.example] : [],
          boundaryNotice: card.boundary_notice || "陪伴练习不替代专业咨询或紧急帮助。",
          stopText: joinRules(card.stop_rules || card.not_suitable_for || []),
        },
      });
      return true;
    } catch (error) {
      if (requestId === this._requestId && this.isCurrentAccount()) {
        this.setData({ loading: false, task: null, errorMessage: error.message || "训练卡未加载成功，请重试。" });
      }
      return false;
    }
  },

  stopAnchorTimer() {
    if (this._anchorTimer) {
      clearInterval(this._anchorTimer);
      this._anchorTimer = null;
    }
    if (!this._consentDisposed && this.data.anchorRunning) {
      this.setData({
        anchorRunning: false,
        anchorPhaseText: anchorPhaseFor(this.data.anchorLeft, false),
      });
    }
  },

  toggleAnchorCountdown() {
    if (this._consentDisposed) return;
    if (this.data.anchorRunning) {
      this.stopAnchorTimer();
      return;
    }
    vibrateLight();
    const startSec = this.data.anchorLeft <= 0 ? 15 : this.data.anchorLeft;
    this.setData({
      anchorRunning: true,
      anchorLeft: startSec,
      anchorPhaseText: anchorPhaseFor(startSec, true),
    });
    this._anchorTimer = setInterval(() => {
      if (this._consentDisposed) {
        clearInterval(this._anchorTimer);
        this._anchorTimer = null;
        return;
      }
      const next = this.data.anchorLeft - 1;
      if (next <= 0) {
        clearInterval(this._anchorTimer);
        this._anchorTimer = null;
        vibrateLight();
        this.setData({
          anchorRunning: false,
          anchorLeft: 0,
          anchorPhaseText: anchorPhaseFor(0, false),
        });
        return;
      }
      this.setData({
        anchorLeft: next,
        anchorPhaseText: anchorPhaseFor(next, true),
      });
    }, 1000);
  },

  resetAnchorCountdown() {
    this.stopAnchorTimer();
    this.setData({
      anchorLeft: 15,
      anchorRunning: false,
      anchorPhaseText: anchorPhaseFor(15, false),
    });
  },

  toggleStepChecked(event) {
    const idx = Number(event.currentTarget.dataset.index);
    if (!Number.isFinite(idx) || idx < 0) return;
    vibrateLight();
    const nextMap = { ...(this.data.stepCheckedMap || {}) };
    nextMap[idx] = !nextMap[idx];
    const completedStepCount = Object.values(nextMap).filter(Boolean).length;
    this.setData({ stepCheckedMap: nextMap, completedStepCount });
  },

  copyPhrase(event) {
    const text = String(event.currentTarget.dataset.text || "").trim();
    if (!text) return;
    vibrateLight();
    if (typeof wx.setClipboardData === "function") {
      wx.setClipboardData({
        data: text,
        success: () => {
          if (typeof wx.showToast === "function") {
            wx.showToast({ title: "已复制这句话", icon: "none" });
          }
        },
        fail: () => {
          if (typeof wx.showToast === "function") {
            wx.showToast({ title: "复制失败，请长按手动复制", icon: "none" });
          }
        },
      });
    }
  },

  onHide() {
    this._hidden = true;
    this._requestId = (this._requestId || 0) + 1;
    this.stopAnchorTimer();
    finishServiceConsent(this, false);
    this.setData({
      task: null,
      serviceReady: false,
      reflection: "",
      emotionLevel: 5,
      emotionTouched: false,
      stepCheckedMap: {},
      completedStepCount: 0,
      anchorLeft: 15,
      anchorRunning: false,
      anchorPhaseText: anchorPhaseFor(15, false),
    });
  },

  onUnload() {
    this._consentDisposed = true;
    this.onHide();
  },

  goBack() {
    wx.navigateBack({
      fail: () => {
        if (typeof wx.switchTab === "function") {
          wx.switchTab({
            url: "/pages/training/index",
            fail: () => {
              if (typeof wx.showToast === "function") {
                wx.showToast({ title: "页面切换失败，请稍后再试", icon: "none" });
              }
            },
          });
        }
      },
    });
  },

  returnToPrivacyHome() {
    wx.switchTab({
      url: "/pages/home/index",
      fail: () => {
        if (typeof wx.showToast === "function") {
          wx.showToast({ title: "页面切换失败，请稍后再试", icon: "none" });
        }
      },
    });
  },

  onServiceConsent(event) {
    finishServiceConsent(this, !!event.detail.agreed);
  },

  async beginReflection() {
    if (!this.data.task || !this.isCurrentAccount() || this._consentPending) return;
    this.setData({ serviceEntryError: "" });
    try {
      const agreed = await ensureServiceConsent(this, api, "checkin");
      if (this.isCurrentAccount()) this.setData({ serviceReady: agreed });
    } catch (error) {
      if (this.isCurrentAccount()) this.setData({ serviceEntryError: error.message || "知情说明暂时无法确认。" });
    }
  },

  onReflectionInput(event) {
    if (this.data.serviceReady && this.isCurrentAccount()) {
      this.setData({ reflection: event.detail.value });
    }
  },

  onEmotionLevelChange(event) {
    if (this.data.serviceReady && this.isCurrentAccount()) {
      this.setData({ emotionLevel: Number(event.detail.value), emotionTouched: true });
    }
  },

  toggleTheory() {
    this.setData({ theoryOpen: !this.data.theoryOpen });
  },

  async finishPractice() {
    if (this._openingCheckin || !this.data.task || !this.isCurrentAccount()) return;
    this._openingCheckin = true;
    // 在跳转（可能触发 onHide 清空表单）前完整抓取当前填写的感受与情绪强度
    const feeling = String(this.data.reflection || "").trim();
    const hasIntensity = Boolean(this.data.emotionTouched || this.data.serviceReady || feeling);
    const beforeIntensity = Math.max(0, Math.min(10, Math.round(Number(this.data.emotionLevel) || 0)));
    try {
      if (!await this.loadTask()) return;
      const task = this.data.task;
      if (feeling || hasIntensity) {
        writeStorageSafe(CHECKIN_HANDOFF_KEY, {
          user_id: String((readStorageSafe("auth_user", null) || {}).id || ""),
          card_id: task.cardId,
          feeling,
          note: feeling,
          before_intensity: hasIntensity ? beforeIntensity : null,
          has_intensity: hasIntensity,
          created_at: Date.now(),
        });
      }
      const queryParts = [
        `card_id=${encodeURIComponent(task.cardId)}`,
        `card_title=${encodeURIComponent(task.title)}`,
      ];
      if (this.data.diaryId) {
        queryParts.push(`diary_id=${encodeURIComponent(this.data.diaryId)}`);
      }
      if (feeling) {
        const urlFeeling = feeling.slice(0, 240);
        queryParts.push(`feeling=${encodeURIComponent(urlFeeling)}`);
        queryParts.push(`note=${encodeURIComponent(urlFeeling)}`);
      }
      if (hasIntensity) {
        queryParts.push(`before_intensity=${encodeURIComponent(String(beforeIntensity))}`);
      }
      wx.navigateTo({
        url: `/subpackages/tools/pages/checkin/index?${queryParts.join("&")}`,
        fail: () => {
          if (typeof wx.showToast === "function") {
            wx.showToast({ title: "页面暂时未能打开，请稍后再试", icon: "none" });
          }
        },
      });
    } finally {
      this._openingCheckin = false;
    }
  },
});
