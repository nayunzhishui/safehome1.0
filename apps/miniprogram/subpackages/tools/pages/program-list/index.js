// Author: Antigravity | Date: 2026-12-02 | Tool created by Antigravity
// 专项陪伴（DEF-03）：家长端首推旗舰《松动完美》4 周自助陪伴专题；
// 高校/青年学生专项默认仅对 student 角色或主动展开“更多校园/学生专项”后可见，
// 杜绝 35–45 岁家长误入恋爱/学生页，同时严格保留 A2 学生自助支持能力。
const { getAuthUser } = require("../../../../utils/authGuard");
const { getUiTheme, getUiThemeClass, THEME_MINIMAL } = require("../../../../utils/uiTheme");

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

const FLAGSHIP_WEEKS = [
  { num: "01", workshop: "referee", title: "看见耳边裁判", note: "把一次具体疏漏与“我不够好”的自我攻击拆开" },
  { num: "02", workshop: "pie", title: "拓宽价值篮子", note: "把自我价值从作业与考分里慢慢松开几格" },
  { num: "03", workshop: "experiment", title: "留白微实验", note: "挑一件低后果小事，允许留一点小瑕疵" },
  { num: "04", workshop: "up", title: "温和修复关系", note: "用三句话真诚修复替代深夜反复自责反刍" },
];

const STUDENT_PROGRAMS = [
  {
    id: "relationship_pilot_campus",
    title: "关系探索试点（仅学生试点账号开放）",
    badge: "学生试点",
    fitFor: "面向受邀高校与青年学生账号：起点测评、互动绘画、变化曲线与阶段手记",
    duration: "五阶段渐进探索，每一步均可随时暂停",
    url: "/subpackages/pilot/pages/relationship-pilot/index",
  },
  {
    id: "self_compassion_exam_anxiety",
    title: "考试焦虑下的自我关怀书写",
    badge: "学生专轨",
    fitFor: "面向备考紧张、担心考砸后陷入自我苛责的在校学生",
    duration: "共 3 节，每节 10–15 分钟",
    url: "/subpackages/tools/pages/program-detail/index?id=self_compassion_exam_anxiety",
  },
  {
    id: "academic_pressure_sleep_health",
    title: "学业压力与睡眠健康促进",
    badge: "学生专轨",
    fitFor: "面向学业节奏紧凑、睡前难放松的在校学生",
    duration: "共 3 节，每节 10–15 分钟",
    url: "/subpackages/tools/pages/program-detail/index?id=academic_pressure_sleep_health",
  },
  {
    id: "self_compassion_relationship_growth",
    title: "亲密关系中的自我成长书写",
    badge: "学生专轨",
    fitFor: "面向高校及青年学生在亲密关系中的自我探索与边界练习",
    duration: "共 3 节，每节 10–15 分钟",
    url: "/subpackages/tools/pages/program-detail/index?id=self_compassion_relationship_growth",
  },
];

Page({
  data: {
    uiThemeClass: getUiThemeClass(),
    isMinimalTheme: getUiTheme() === THEME_MINIMAL,
    flagshipWeeks: FLAGSHIP_WEEKS,
    studentPrograms: STUDENT_PROGRAMS,
    isStudent: false,
    studentSectionOpen: false,
    boundaryNotice: "专项内容只用于日常自我观察与温和练习，不构成医学诊断、筛查或心理治疗方案。",
  },

  onLoad() {
    this.syncUiTheme();
    this.syncRoleVisibility();
  },

  onShow() {
    this.syncUiTheme();
    this.syncRoleVisibility();
  },

  syncUiTheme() {
    const uiThemeClass = getUiThemeClass();
    const isMinimalTheme = getUiTheme() === THEME_MINIMAL;
    if (this.data.uiThemeClass !== uiThemeClass || this.data.isMinimalTheme !== isMinimalTheme) {
      this.setData({ uiThemeClass, isMinimalTheme });
    }
  },

  syncRoleVisibility() {
    const user = getAuthUser() || {};
    const userId = String(user.id || "");
    const isStudent = user.role === "student";
    const accountChanged = this._lastUserId !== undefined && this._lastUserId !== userId;
    this._lastUserId = userId;
    const studentSectionOpen = isStudent
      ? true
      : (accountChanged ? false : this.data.studentSectionOpen);
    this.setData({
      isStudent,
      studentSectionOpen,
    });
  },

  openPerfectionismTopic() {
    navigateSafe("/pages/hot-topics/index?tab=topic");
  },

  openPerfectionismSelfCheck() {
    navigateSafe("/subpackages/ta/pages/therapeutic-assessment-issue/index?mode=self_check");
  },

  openPerfectionismWorkshop() {
    navigateSafe("/pages/training-card/index?mode=perfectionism");
  },

  openCourses() {
    navigateSafe("/subpackages/pilot/pages/course/index");
  },

  openFlagshipWeek(event) {
    const workshop = String((event.currentTarget.dataset && event.currentTarget.dataset.workshop) || "referee");
    navigateSafe(`/pages/training-card/index?mode=perfectionism&workshop=${encodeURIComponent(workshop)}`);
  },

  toggleStudentSection() {
    this.setData({ studentSectionOpen: !this.data.studentSectionOpen });
  },

  openDirection(event) {
    const url = (event.currentTarget.dataset && event.currentTarget.dataset.url) || "";
    if (url) navigateSafe(url);
  },

  openEmergencyGuide() {
    navigateSafe("/pages/emergency-guide/index", { fallbackRedirect: true });
  },
});
