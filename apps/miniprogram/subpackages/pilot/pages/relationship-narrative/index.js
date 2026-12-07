// Author: Antigravity | Date: 2026-12-07 | Tool created by Antigravity
const { createPilotApi } = require("../../services/pilotApi");
const { getAuthUser, requireLogin } = require("../../../../utils/authGuard");
const { getUiThemeClass } = require("../../../../utils/uiTheme");

const api = createPilotApi();
const ALLOWED_ROLES = ["student", "researcher", "supervisor", "admin"];
const TASK_TYPE_LABELS = {
  relationship_drawing: "关系隐喻绘画",
  sentence_completion: "情境句子补全",
};
const REVIEW_TEXT = {
  pending_review: "已提交，等待人工核对",
  priority_review: "已提交，等待人工核对",
  reviewed: "已查看并留存",
};
const RESEARCHER_REVIEW_TEXT = {
  pending_review: "待复核",
  priority_review: "优先复核",
  reviewed: "已复核",
};

function taskTypeLabel(value) {
  return TASK_TYPE_LABELS[value] || "项目任务";
}

Page({
  data: {
    uiThemeClass: getUiThemeClass(),
    loading: true,
    roleBlocked: false,
    errorMessage: "",
    narrativeId: "",
    narrative: null,
    isConfirmed: false,
    isResearcherView: false,
    companionNotes: [],
    taskRows: [],
  },

  async onLoad(options = {}) {
    const narrativeId = decodeURIComponent(options.id || "");
    this.setData({ uiThemeClass: getUiThemeClass(), narrativeId });
    const redirectUrl = narrativeId
      ? `/subpackages/pilot/pages/relationship-narrative/index?id=${encodeURIComponent(narrativeId)}`
      : "/subpackages/pilot/pages/relationship-narrative/index";
    if (!requireLogin({ redirectUrl })) return;
    const user = getAuthUser();
    const showcase = await api.getShowcaseAccess().catch(() => ({ enabled: false }));
    if (!showcase.enabled && (!user || !ALLOWED_ROLES.includes(user.role))) {
      this.setData({ loading: false, roleBlocked: true, errorMessage: "" });
      return;
    }
    return this.loadNarrative(narrativeId);
  },

  onShow() {
    this.setData({ uiThemeClass: getUiThemeClass() });
  },

  async loadNarrative(id) {
    if (!id) {
      this.setData({ loading: false, errorMessage: "缺少探索手记编号，请从消息或试点主页重新进入。" });
      return;
    }
    this.setData({ loading: true, errorMessage: "" });
    try {
      const narrative = await api.getRelationshipNarrative(id);
      const isResearcherView = narrative.audience === "researcher";
      const reviewText = isResearcherView ? RESEARCHER_REVIEW_TEXT : REVIEW_TEXT;
      const draft = narrative.draft || {};
      const companionNotes = [];
      if (isResearcherView && Array.isArray(draft.researcher_notes)) {
        draft.researcher_notes.forEach((entry) => {
          const clean = String(entry || "").trim();
          if (clean) companionNotes.push(clean);
        });
      }
      if (draft.joint_revision && String(draft.joint_revision).trim()) {
        companionNotes.push(String(draft.joint_revision).trim());
      }
      this.setData({
        loading: false,
        narrative,
        isConfirmed: narrative.status === "confirmed",
        isResearcherView,
        companionNotes,
        taskRows: (draft.online_task_materials || []).map((item, index) => ({
          ...item,
          rowKey: `${item.task_type}-${index}`,
          taskTypeLabel: taskTypeLabel(item.task_type),
          detailText: item.narration || reviewText[item.review_status] || "已提交",
        })),
      });
    } catch (error) {
      this.setData({ loading: false, errorMessage: error.message || "手记尚未确认或无法读取。" });
    }
  },

  retryLoad() {
    this.loadNarrative(this.data.narrativeId);
  },

  returnToPrevious() {
    wx.navigateBack({
      delta: 1,
      fail: () => {
        wx.redirectTo({
          url: "/subpackages/tools/pages/program-list/index",
          fail: () => wx.switchTab({ url: "/pages/home/index" }),
        });
      },
    });
  },

  goHome() {
    wx.switchTab({ url: "/pages/home/index" });
  },
});
