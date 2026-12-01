// Author: Antigravity | Date: 2026-12-02 | Tool created by Antigravity
// 专项陪伴（DEF-03）：家长端首推旗舰《松动完美》4 周自助陪伴专题；
// 高校/青年学生专项默认仅对 student 角色或主动展开“更多校园/学生专项”后可见，
// 杜绝 35–45 岁家长误入恋爱/学生页，同时严格保留 A2 学生自助支持能力。
const { getAuthUser } = require("../../../../utils/authGuard");

const FLAGSHIP_WEEKS = [
  { num: "01", title: "看见耳边裁判", note: "把一次具体疏漏与“我不够好”的自我攻击拆开" },
  { num: "02", title: "拓宽价值篮子", note: "把自我价值从作业与考分里慢慢松开几格" },
  { num: "03", title: "留白微实验", note: "挑一件低后果小事，允许自己留一点小瑕疵" },
  { num: "04", title: "温和修复关系", note: "用三句话真诚修复替代深夜反复自责反刍" },
];

const STUDENT_PROGRAMS = [
  {
    id: "self_compassion_exam_anxiety",
    title: "考试焦虑下的自我关怀书写",
    fitFor: "面向备考紧张、担心考砸后陷入自我苛责的在校学生",
    duration: "共 3 节 · 每节 10–15 分钟",
    url: "/subpackages/tools/pages/program-detail/index?id=self_compassion_exam_anxiety",
  },
  {
    id: "academic_pressure_sleep_health",
    title: "学业压力与睡眠健康促进",
    fitFor: "面向学业节奏紧凑、睡前难放松的在校学生",
    duration: "共 3 节 · 每节 10–15 分钟",
    url: "/subpackages/tools/pages/program-detail/index?id=academic_pressure_sleep_health",
  },
  {
    id: "self_compassion_relationship_growth",
    title: "亲密关系中的自我成长书写",
    fitFor: "面向高校及青年学生在亲密关系中的自我探索与边界练习",
    duration: "共 3 节 · 每节 10–15 分钟",
    url: "/subpackages/tools/pages/program-detail/index?id=self_compassion_relationship_growth",
  },
];

Page({
  data: {
    flagshipWeeks: FLAGSHIP_WEEKS,
    studentPrograms: STUDENT_PROGRAMS,
    isStudent: false,
    studentSectionOpen: false,
    boundaryNotice: "专项内容只用于日常自我观察与温和练习，不构成医学诊断、筛查或心理治疗方案。",
  },

  onLoad() {
    this.syncRoleVisibility();
  },

  onShow() {
    this.syncRoleVisibility();
  },

  syncRoleVisibility() {
    const user = getAuthUser() || {};
    const isStudent = user.role === "student";
    this.setData({
      isStudent,
      studentSectionOpen: isStudent ? true : this.data.studentSectionOpen,
    });
  },

  openPerfectionismTopic() {
    wx.navigateTo({ url: "/pages/hot-topics/index?tab=topic" });
  },

  openPerfectionismWorkshop() {
    wx.navigateTo({ url: "/pages/training-card/index?mode=perfectionism" });
  },

  toggleStudentSection() {
    this.setData({ studentSectionOpen: !this.data.studentSectionOpen });
  },

  openDirection(event) {
    const url = (event.currentTarget.dataset && event.currentTarget.dataset.url) || "";
    if (url) wx.navigateTo({ url });
  },

  openEmergencyGuide() {
    wx.navigateTo({ url: "/pages/emergency-guide/index" });
  },
});
