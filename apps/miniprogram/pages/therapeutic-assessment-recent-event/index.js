// Author: Antigravity | Date: 2026-11-25 | Tool created by Antigravity
const { createTherapeuticAssessmentStepPageConfig } = require("../../utils/therapeuticAssessmentParticipantFlow");
const { getPageGuide, evaluateWritingAndBuildFeedback } = require("../../utils/companionGuides");

const baseConfig = createTherapeuticAssessmentStepPageConfig("recent_event");

Page({
  ...baseConfig,
  data: {
    ...baseConfig.data,
    eventGuide: getPageGuide("ta_recent_event"),
    instantFeedbackMode: "",
    qualityCheck: {},
    instantFeedback: {},
    qualityBypassed: false,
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
    const text = String(this.data.value || "").trim();
    if (!text || this.data.instantFeedbackMode === "feedback") {
      return baseConfig.onContinue.call(this);
    }
    const review = evaluateWritingAndBuildFeedback({ kind: "ta_recent_event", text });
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
