// 三步开始：只做导航说明，不读写存储、不提交同意记录；情绪反射弧默认折叠以缩短页面纵深。
const { getUiTheme, getUiThemeClass, THEME_MINIMAL } = require("../../../../utils/uiTheme");
const { getPageGuide } = require("../../../../utils/companionGuides");

const ARC_LABELS = [
  { num: "01", short: "诱因 / 应激源" },
  { num: "02", short: "身心反应" },
  { num: "03", short: "觉察当下" },
  { num: "04", short: "接纳停留" },
  { num: "05", short: "换个角度" },
  { num: "06", short: "温和应对" },
  { num: "07", short: "稳住结果" },
];

Page({
  data: {
    uiThemeClass: getUiThemeClass(),
    isMinimalTheme: getUiTheme() === THEME_MINIMAL,
    walkthroughGuide: getPageGuide("getting_started"),
    arcOpen: false,
    arcNodes: ARC_LABELS,
    eventReasons: [
      "具体事件更容易看清当时发生了什么，而不是把一天都归成“很糟”。",
      "记录具体场景后，反馈才能只围绕这次互动，不评价家长或孩子。",
      "越具体，越容易找到下一次可以轻轻调整的一小步。",
    ],
    exerciseSteps: [
      {
        kicker: "第一步",
        title: "记下一个具体瞬间",
        text: "只写刚才发生的一小段：谁在场、发生了什么、心里哪一下发紧。只有“发生了什么”必填，其他都可以先留空。",
      },
      {
        kicker: "第二步",
        title: "看懂情绪与触发线索",
        text: "对照柔和反馈，在情绪反射弧里找到此刻最容易松动的那一格，例如先停三秒或给情绪起个名字。",
      },
      {
        kicker: "第三步",
        title: "挑一个 3 分钟微动作",
        text: "不用一次完美改变，今晚只试一个小动作并记下前后感受，慢慢攒出自己的节奏。",
      },
    ],
    boundaries: [
      "这里不会给孩子或家长下诊断结论。",
      "高风险情况请优先联系身边可信赖的人、当地紧急服务（110、120）或 12356 心理援助热线。",
      "每次只完成一个小步骤，也算是在练习陪伴能力。",
    ],
  },

  onLoad() {
    this.syncUiTheme();
  },

  onShow() {
    this.syncUiTheme();
  },

  syncUiTheme() {
    const uiThemeClass = getUiThemeClass();
    const isMinimalTheme = getUiTheme() === THEME_MINIMAL;
    if (this.data.uiThemeClass !== uiThemeClass || this.data.isMinimalTheme !== isMinimalTheme) {
      this.setData({ uiThemeClass, isMinimalTheme });
    }
  },

  toggleArc() {
    try {
      if (typeof wx.vibrateShort === "function") wx.vibrateShort({ type: "light" });
    } catch (error) {}
    this.setData({ arcOpen: !this.data.arcOpen });
  },

  openAssessment() {
    wx.navigateTo({
      url: "/pages/assessment/index",
      fail: () => {
        if (typeof wx.showToast === "function") {
          wx.showToast({ title: "页面暂时未能打开，请稍后再试", icon: "none" });
        }
      },
    });
  },

  startDiary() {
    wx.navigateTo({
      url: "/pages/diary-form/index",
      fail: () => {
        if (typeof wx.showToast === "function") {
          wx.showToast({ title: "页面暂时未能打开，请稍后再试", icon: "none" });
        }
      },
    });
  },

  openTraining() {
    wx.switchTab({
      url: "/pages/training/index",
      fail: () => {
        if (typeof wx.showToast === "function") {
          wx.showToast({ title: "页面切换失败，请稍后再试", icon: "none" });
        }
      },
    });
  },
});
