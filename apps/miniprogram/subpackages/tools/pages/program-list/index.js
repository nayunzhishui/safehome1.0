// Author: Antigravity | Date: 2026-12-10 | Tool created by Antigravity
// 全员可见特异性专题大厅：单源读取 specialtyRegistry，平等呈现「养育与家庭专题」与「自我关怀与成长专题」。
const { getUiTheme, getUiThemeClass, THEME_MINIMAL } = require("../../../../utils/uiTheme");
const { FLAGSHIP_WEEKS, SPECIALTY_GROUPS } = require("../../../../utils/specialtyRegistry");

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

const PARENTING_GROUP = SPECIALTY_GROUPS.find((item) => item.id === "parenting") || SPECIALTY_GROUPS[0];
const SELF_GROWTH_GROUP = SPECIALTY_GROUPS.find((item) => item.id === "self_growth") || SPECIALTY_GROUPS[1];
const FLAGSHIP_ITEM = (PARENTING_GROUP && (PARENTING_GROUP.flagship || (PARENTING_GROUP.items && PARENTING_GROUP.items[0]))) || {};

Page({
  data: {
    uiThemeClass: getUiThemeClass(),
    isMinimalTheme: getUiTheme() === THEME_MINIMAL,
    parentingGroup: PARENTING_GROUP,
    selfGrowthGroup: SELF_GROWTH_GROUP,
    flagship: FLAGSHIP_ITEM,
    flagshipWeeks: FLAGSHIP_WEEKS,
    selfGrowthPrograms: (SELF_GROWTH_GROUP && SELF_GROWTH_GROUP.items) || [],
    boundaryNotice: "专项内容只用于日常自我观察与温和练习，不构成医学诊断、筛查或心理治疗方案。",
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

  openPerfectionismTopic() {
    navigateSafe(FLAGSHIP_ITEM.topicUrl);
  },

  openPerfectionismSelfCheck() {
    navigateSafe(FLAGSHIP_ITEM.selfCheckUrl);
  },

  openPerfectionismWorkshop() {
    navigateSafe(FLAGSHIP_ITEM.workshopUrl);
  },

  openFlagshipWeek(event) {
    const workshop = String((event.currentTarget.dataset && event.currentTarget.dataset.workshop) || "referee");
    navigateSafe(`${FLAGSHIP_ITEM.workshopUrl}&workshop=${encodeURIComponent(workshop)}`);
  },

  openDirection(event) {
    const url = (event.currentTarget.dataset && event.currentTarget.dataset.url) || "";
    if (url) navigateSafe(url);
  },

  openCourses() {
    navigateSafe("/subpackages/pilot/pages/course/index");
  },

  openEmergencyGuide() {
    navigateSafe("/pages/emergency-guide/index", { fallbackRedirect: true });
  },
});
