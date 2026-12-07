// Author: Antigravity | Date: 2026-12-07 | Tool created by Antigravity
const { createTherapeuticAssessmentStepPageConfig } = require("../../utils/therapeuticAssessmentParticipantFlow");
const { getPageGuide, evaluateWritingAndBuildFeedback } = require("../../../../utils/companionGuides");

const baseConfig = createTherapeuticAssessmentStepPageConfig("recent_event");

Page({
  ...baseConfig,
  data: {
    ...baseConfig.data,
    eventGuide: getPageGuide("ta_recent_event"),
    exampleOpen: false,
    instantFeedbackMode: "",
    crisisGuidance: {},
    qualityCheck: {},
    instantFeedback: {},
    qualityBypassed: false,
  },

  toggleExample() {
    this.setData({ exampleOpen: !this.data.exampleOpen });
  },

  useExampleStarter() {
    if (String(this.data.value || "").trim()) {
      wx.showToast({ title: "输入框里已有内容，可直接修改", icon: "none" });
      return;
    }
    const starter = "最近一次卡住是在";
    this.onValueChange({ detail: { value: starter } });
    this.setData({ exampleOpen: false });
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
    const review = evaluateWritingAndBuildFeedback({ kind: "ta_recent_event", text: this.data.value });
    if (review.crisisIntercept && review.safetyGuidance) {
      this.setData({
        instantFeedbackMode: "crisis",
        crisisGuidance: review.safetyGuidance,
        instantFeedback: {},
        stateKind: "",
      });
      return;
    }
    this.setData({
      qualityBypassed: true,
      instantFeedbackMode: "feedback",
      instantFeedback: review.feedback,
      nextLabel: "确认并继续下一步",
    });
  },

  confirmAndContinue() {
    const review = evaluateWritingAndBuildFeedback({ kind: "ta_recent_event", text: this.data.value });
    if (review.crisisIntercept && review.safetyGuidance) {
      this.setData({
        instantFeedbackMode: "crisis",
        crisisGuidance: review.safetyGuidance,
        instantFeedback: {},
      });
      return;
    }
    return baseConfig.onContinue.call(this);
  },

  onContinue() {
    const validation = baseConfig.validate.call(this);
    if (validation) {
      return baseConfig.onContinue.call(this);
    }
    const text = String(this.data.value || "").trim();
    if (!text) {
      return baseConfig.onContinue.call(this);
    }
    const review = evaluateWritingAndBuildFeedback({ kind: "ta_recent_event", text });
    if (review.crisisIntercept && review.safetyGuidance) {
      this.setData({
        instantFeedbackMode: "crisis",
        crisisGuidance: review.safetyGuidance,
        instantFeedback: {},
        stateKind: "",
      });
      return;
    }
    if (this.data.instantFeedbackMode === "feedback") {
      return baseConfig.onContinue.call(this);
    }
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
});
