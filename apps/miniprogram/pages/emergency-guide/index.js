// Author: Antigravity | Date: 2026-12-01 | Tool created by Antigravity
// 紧急安全指引（DK-09）：标题、60 秒步骤、热线排序与首号主按钮全部按子轨从 generatedRiskRules.js 同源渲染。
const { getCrisisView, getSubtypeTabs, normalizeSubtype, dialNumber, copyNumber } = require("../../utils/crisisContent");
const safetyState = require("../../utils/safetyState");

function vibrateMedium() {
  try {
    if (typeof wx !== "undefined" && typeof wx.vibrateShort === "function") {
      wx.vibrateShort({ type: "medium" });
    }
  } catch (error) {}
}

function vibrateLight() {
  try {
    if (typeof wx !== "undefined" && typeof wx.vibrateShort === "function") {
      wx.vibrateShort({ type: "light" });
    }
  } catch (error) {}
}

// 4-4-6 静默呼吸锚周期：0-3 吸气4秒，4-7 轻停4秒，8-13 慢呼6秒（共14秒一轮）
function breathStateForTick(tick) {
  const pos = tick % 14;
  if (pos < 4) return { breathPhase: "inhale", breathPhaseLabel: "慢慢吸气", breathSec: 4 - pos };
  if (pos < 8) return { breathPhase: "hold", breathPhaseLabel: "轻停片刻", breathSec: 8 - pos };
  return { breathPhase: "exhale", breathPhaseLabel: "缓缓吐气", breathSec: 14 - pos };
}

function buildData(subtype) {
  let view;
  try {
    view = getCrisisView(subtype);
  } catch (error) {
    view = getCrisisView("");
  }
  return {
    subtype: view.subtype,
    tabs: getSubtypeTabs(view.subtype),
    headline: view.headline,
    banner: view.banner,
    steps: view.steps,
    primary: view.primary,
    hotlines: view.hotlines,
    disclaimer: view.disclaimer,
  };
}

Page({
  data: {
    ...buildData(""),
    breathOpen: false,
    breathRunning: false,
    breathPhase: "idle",
    breathPhaseLabel: "准备呼吸",
    breathSec: 4,
  },

  onLoad(options = {}) {
    const subtype = normalizeSubtype(options && options.subtype);
    this.setData(buildData(subtype));
    // 进入危机页即进入当次商业熔断：本次使用期间任何付费面板都不再弹出。
    try {
      if (safetyState && typeof safetyState.suppressCurrentSession === "function") {
        safetyState.suppressCurrentSession("emergency_guide_visit");
      }
    } catch (error) {
      // 忽略异常，优先确保危机页正常展示
    }
  },

  onHide() {
    this.stopBreathTimer();
  },

  onUnload() {
    this.stopBreathTimer();
  },

  stopBreathTimer() {
    if (this._breathTimer) {
      clearInterval(this._breathTimer);
      this._breathTimer = null;
    }
    if (this.data.breathRunning) {
      this.setData({ breathRunning: false, breathPhase: "idle", breathPhaseLabel: "准备呼吸", breathSec: 4 });
    }
  },

  toggleBreathAnchor() {
    const nextOpen = !this.data.breathOpen;
    if (!nextOpen) {
      this.stopBreathTimer();
    }
    this.setData({ breathOpen: nextOpen });
  },

  toggleBreathTimer() {
    if (this.data.breathRunning) {
      this.stopBreathTimer();
      return;
    }
    this._breathTick = 0;
    this.setData({ breathRunning: true, ...breathStateForTick(0) });
    this._breathTimer = setInterval(() => {
      this._breathTick = (this._breathTick || 0) + 1;
      this.setData(breathStateForTick(this._breathTick));
    }, 1000);
  },

  switchSubtype(event) {
    const subtype = normalizeSubtype(event.currentTarget.dataset.subtype);
    if (subtype === this.data.subtype) return;
    vibrateLight();
    this.setData(buildData(subtype));
  },

  dialPrimary() {
    if (this.data.primary && this.data.primary.dial) {
      vibrateMedium();
      dialNumber(this.data.primary.dial);
    }
  },

  copyPrimary() {
    if (this.data.primary && this.data.primary.dial) {
      vibrateLight();
      copyNumber(this.data.primary.dial);
    }
  },

  dialHotline(event) {
    vibrateMedium();
    dialNumber(event.currentTarget.dataset.phone);
  },

  copyHotline(event) {
    vibrateLight();
    copyNumber(event.currentTarget.dataset.phone);
  },

  openResources() {
    const url = `/pages/emergency-resources/index?subtype=${encodeURIComponent(this.data.subtype)}`;
    wx.navigateTo({
      url,
      fail: () => {
        if (typeof wx.redirectTo === "function") {
          wx.redirectTo({
            url,
            fail: () => {
              if (typeof wx.showToast === "function") {
                wx.showToast({ title: "请直接拨打上方官方求助电话", icon: "none" });
              }
            },
          });
        } else if (typeof wx.showToast === "function") {
          wx.showToast({ title: "请直接拨打上方官方求助电话", icon: "none" });
        }
      },
    });
  },

  goHome() {
    wx.reLaunch({
      url: "/pages/home/index",
      fail: () => {
        if (typeof wx.switchTab === "function") {
          wx.switchTab({
            url: "/pages/home/index",
            fail: () => {
              if (typeof wx.showToast === "function") {
                wx.showToast({ title: "页面暂时未能返回，请稍后再试", icon: "none" });
              }
            },
          });
        } else if (typeof wx.showToast === "function") {
          wx.showToast({ title: "页面暂时未能返回，请稍后再试", icon: "none" });
        }
      },
    });
  },
});
