// Author: Antigravity | Date: 2026-12-01 | Tool created by Antigravity
// 专项陪伴（W4-03）：只列真正面向 2C 家长的专项方向，不再混入旧大学生试点项目，也不再挂 30 秒选路器。
const DIRECTIONS = [
  {
    id: "perfectionism",
    title: "松动完美 · 家长自我苛责专题",
    fitFor: "高投入家长，总觉得自己没做好、怕出错",
    duration: "每次 3–5 分钟，随时可停",
    url: "/pages/training-card/index?mode=perfectionism",
  },
];

Page({
  data: {
    directions: DIRECTIONS,
    boundaryNotice: "专项内容只用于家庭日常的自我观察与温和练习，不构成诊断、筛查或治疗方案。",
  },

  openDirection(event) {
    const url = (event.currentTarget.dataset && event.currentTarget.dataset.url) || "";
    if (url) wx.navigateTo({ url });
  },

  openEmergencyGuide() {
    wx.navigateTo({ url: "/pages/emergency-guide/index" });
  },
});
