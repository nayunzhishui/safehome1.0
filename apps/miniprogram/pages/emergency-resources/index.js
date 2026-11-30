// Author: Antigravity | Date: 2026-12-01 | Tool created by Antigravity
// 紧急帮助说明：DK-09 四号热线按子轨排序同源渲染（generatedRiskRules.js），并列出现实支持方向与非医疗声明。
const { getCrisisView, normalizeSubtype, dialNumber } = require("../../utils/crisisContent");
const safetyState = require("../../utils/safetyState");

const RESOURCES = [
  { title: "身边可信赖的人", text: "先联系能及时回应你的人，比如家人、朋友、老师或同事，请对方到你身边。" },
  { title: "学校或社区支持", text: "涉及孩子安全时，可以联系学校老师、辅导员、社区或当地未成年人保护相关机构。" },
  { title: "专业心理或医疗机构", text: "风险持续存在时，请尽快前往正规医院精神心理科或心理咨询门诊做面对面评估。" },
];

function buildData(subtype) {
  const view = getCrisisView(subtype);
  return { subtype: view.subtype, hotlines: view.hotlines, resources: RESOURCES, disclaimer: view.disclaimer };
}

Page({
  data: buildData(""),

  onLoad(options) {
    this.setData(buildData(normalizeSubtype(options && options.subtype)));
    safetyState.suppressCurrentSession("emergency_resources_visit");
  },

  dialHotline(event) {
    dialNumber(event.currentTarget.dataset.phone);
  },

  goGuide() {
    wx.navigateTo({ url: `/pages/emergency-guide/index?subtype=${encodeURIComponent(this.data.subtype)}` });
  },
});
