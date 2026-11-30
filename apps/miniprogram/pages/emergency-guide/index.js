// Author: Antigravity | Date: 2026-12-01 | Tool created by Antigravity
// 紧急安全指引（DK-09）：标题、60 秒步骤、热线排序与首号主按钮全部按子轨从 generatedRiskRules.js 同源渲染。
// 路由参数 ?subtype=H1_self_harm_parent|H2_child_crisis_reported|H3_child_harm_or_dv|H4_external_safety_threat（也接受 H1–H4），默认 H1。
const { getCrisisView, getSubtypeTabs, normalizeSubtype, dialNumber } = require("../../utils/crisisContent");
const safetyState = require("../../utils/safetyState");

function buildData(subtype) {
  const view = getCrisisView(subtype);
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
  data: buildData(""),

  onLoad(options) {
    const subtype = normalizeSubtype(options && options.subtype);
    this.setData(buildData(subtype));
    // 进入危机页即进入当次商业熔断：本次使用期间任何付费面板都不再弹出。
    safetyState.suppressCurrentSession("emergency_guide_visit");
  },

  switchSubtype(event) {
    const subtype = normalizeSubtype(event.currentTarget.dataset.subtype);
    if (subtype === this.data.subtype) return;
    this.setData(buildData(subtype));
  },

  dialPrimary() {
    dialNumber(this.data.primary.dial);
  },

  dialHotline(event) {
    dialNumber(event.currentTarget.dataset.phone);
  },

  openResources() {
    wx.navigateTo({ url: `/pages/emergency-resources/index?subtype=${encodeURIComponent(this.data.subtype)}` });
  },

  goHome() {
    wx.reLaunch({ url: "/pages/home/index" });
  },
});
