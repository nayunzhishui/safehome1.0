// Author: Antigravity | Date: 2026-11-25 | Tool created by Antigravity
const { createTherapeuticAssessmentStepPageConfig } = require("../../utils/therapeuticAssessmentParticipantFlow");
const {
  SELF_CHECK_TILES,
  loadSelfCheckSelection,
  saveSelfCheckSelection,
} = require("../../utils/perfectionismFlow");
const { getPageGuide, evaluateWritingAndBuildFeedback } = require("../../utils/companionGuides");

const baseConfig = createTherapeuticAssessmentStepPageConfig("issue");

function decorateTiles(selectedIds) {
  const set = new Set(Array.isArray(selectedIds) ? selectedIds : []);
  return SELF_CHECK_TILES.map((item) => ({
    ...item,
    selected: set.has(item.id),
  }));
}

Page({
  ...baseConfig,
  data: {
    ...baseConfig.data,
    selfCheckMode: false,
    selfCheckTiles: decorateTiles([]),
    selectedSelfCheckIds: [],
    selectedSelfCheckCount: 0,
    selfCheckGuide: getPageGuide("ta_issue_self_check"),
    issueGuide: getPageGuide("ta_issue"),
    instantFeedbackMode: "",
    qualityCheck: {},
    instantFeedback: {},
    qualityBypassed: false,
  },

  onLoad(options = {}) {
    if (options.mode === "self_check") {
      const selectedIds = loadSelfCheckSelection();
      this.setData({
        selfCheckMode: true,
        loading: false,
        selectedSelfCheckIds: selectedIds,
        selectedSelfCheckCount: selectedIds.length,
        selfCheckTiles: decorateTiles(selectedIds),
      });
      if (typeof wx.setNavigationBarTitle === "function") {
        wx.setNavigationBarTitle({ title: "2 分钟自查" });
      }
      return;
    }
    this.setData({ selfCheckMode: false });
    if (typeof wx.setNavigationBarTitle === "function") {
      wx.setNavigationBarTitle({ title: "我的议题" });
    }
    return baseConfig.onLoad.call(this, options);
  },

  onValueChange(event) {
    baseConfig.onValueChange.call(this, event);
    if (this.data.instantFeedbackMode || this.data.qualityBypassed) {
      this.setData({
        instantFeedbackMode: "",
        qualityBypassed: false,
        nextLabel: baseConfig.data.nextLabel,
      });
    }
  },

  onQualityRefine() {
    this.setData({
      instantFeedbackMode: "",
      qualityBypassed: false,
      nextLabel: baseConfig.data.nextLabel,
    });
  },

  onQualitySubmitAnyway() {
    const review = evaluateWritingAndBuildFeedback({ kind: "ta_issue", text: this.data.value });
    this.setData({
      qualityBypassed: true,
      instantFeedbackMode: "feedback",
      instantFeedback: review.feedback,
      nextLabel: "确认并继续下一步",
    });
  },

  confirmAndContinue() {
    return baseConfig.onContinue.call(this);
  },

  onContinue() {
    const validation = baseConfig.validate.call(this);
    if (validation) {
      return baseConfig.onContinue.call(this);
    }
    if (this.data.instantFeedbackMode === "feedback") {
      return baseConfig.onContinue.call(this);
    }
    const review = evaluateWritingAndBuildFeedback({ kind: "ta_issue", text: this.data.value });
    if (!this.data.qualityBypassed && review.qualityCheck.needsDetail) {
      this.setData({
        instantFeedbackMode: "quality",
        qualityCheck: review.qualityCheck,
        stateKind: "",
      });
      return;
    }
    this.setData({
      instantFeedbackMode: "feedback",
      instantFeedback: review.feedback,
      nextLabel: "确认并继续下一步",
      stateKind: "",
    });
  },

  toggleSelfCheckTile(event) {
    const id = event.currentTarget.dataset.id || "";
    if (!id) return;
    const current = Array.isArray(this.data.selectedSelfCheckIds) ? this.data.selectedSelfCheckIds.slice() : [];
    const idx = current.indexOf(id);
    if (idx >= 0) current.splice(idx, 1);
    else current.push(id);
    this.setData({
      selectedSelfCheckIds: current,
      selectedSelfCheckCount: current.length,
      selfCheckTiles: decorateTiles(current),
    });
  },

  openAssessmentsFromSelfCheck() {
    wx.navigateTo({ url: "/pages/assessment/index" });
  },

  saveSelfCheckAndPractice() {
    const saved = saveSelfCheckSelection(this.data.selectedSelfCheckIds);
    const cardId = (saved && saved.recommendedCardId) || "pp_inner_referee";
    wx.navigateTo({
      url: `/pages/training-card/index?mode=perfectionism&card_ids=${encodeURIComponent(cardId)}`,
    });
  },

  skipSelfCheck() {
    wx.navigateTo({ url: "/pages/diary-form/index?mode=six_step" });
  },
});
