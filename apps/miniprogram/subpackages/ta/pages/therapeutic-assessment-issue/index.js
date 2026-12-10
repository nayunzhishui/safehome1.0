// Author: Antigravity | Date: 2026-12-07 | Tool created by Antigravity
const { createTherapeuticAssessmentStepPageConfig } = require("../../utils/therapeuticAssessmentParticipantFlow");
const {
  SELF_CHECK_GRID_META,
  SELF_CHECK_TILES,
  CHILD_STAGE_OPTIONS,
  getChildStageProfile,
  loadChildStage,
  saveChildStage,
  canShowPendingClinicalContent,
  loadSelfCheckSelection,
  saveSelfCheckSelection,
} = require("../../../../utils/perfectionismFlow");
const { getGridRelatedCards } = require("../../../../utils/perfectionismWorkshops");
const { getPageGuide, evaluateWritingAndBuildFeedback } = require("../../../../utils/companionGuides");

const baseConfig = createTherapeuticAssessmentStepPageConfig("issue");

function vibrateLight() {
  try {
    if (typeof wx !== "undefined" && typeof wx.vibrateShort === "function") {
      wx.vibrateShort({ type: "light" });
    }
  } catch (_err) {
    // ignore
  }
}

function decorateTiles(selectedIds) {
  const set = new Set(Array.isArray(selectedIds) ? selectedIds : []);
  return SELF_CHECK_TILES.map((item) => ({
    ...item,
    selected: set.has(item.id),
  }));
}

function collectSelectedTiles(selectedIds) {
  const set = new Set(Array.isArray(selectedIds) ? selectedIds : []);
  return SELF_CHECK_TILES.filter((item) => set.has(item.id));
}

Page({
  ...baseConfig,
  data: {
    ...baseConfig.data,
    selfCheckMode: false,
    gridMeta: SELF_CHECK_GRID_META,
    childStageOptions: CHILD_STAGE_OPTIONS,
    activeChildStage: "all",
    activeStageProfile: getChildStageProfile("all"),
    stagePickerOpen: false,
    guideTipOpen: false,
    exampleOpen: false,
    showPendingPreviewBanner: false,
    pendingPreviewBannerText: "",
    selfCheckTiles: decorateTiles([]),
    selectedSelfCheckIds: [],
    selectedSelfCheckCount: 0,
    selectedSelfCheckTiles: [],
    gridRelatedCards: [],
    selfCheckGuide: getPageGuide("ta_issue_self_check"),
    issueGuide: getPageGuide("ta_issue"),
    instantFeedbackMode: "",
    crisisGuidance: {},
    qualityCheck: {},
    instantFeedback: {},
    qualityBypassed: false,
  },

  onLoad(options = {}) {
    this.syncUiTheme();
    const pendingGate = canShowPendingClinicalContent();
    const isGridEnabledInProd = SELF_CHECK_GRID_META.enabledForProduction === true;

    if (options.mode === "self_check") {
      if (!isGridEnabledInProd && !pendingGate.allowed) {
        // 正式发布版严格保持 pending_clinical_review 门禁，安全回退常规问题整理输入。
        this.setData({
          selfCheckMode: false,
          showPendingPreviewBanner: false,
          pendingPreviewBannerText: "",
          prefillNotice: "这份九宫格自查正在审校中，敬请期待。已为你切换为常规问题整理。",
        });
        if (typeof wx.setNavigationBarTitle === "function") {
          wx.setNavigationBarTitle({ title: "我的议题" });
        }
        return baseConfig.onLoad.call(this, { ...options, mode: "" });
      }

      const selectedIds = loadSelfCheckSelection();
      const stageId = options.stage ? saveChildStage(options.stage).id : loadChildStage();
      this.setData({
        selfCheckMode: true,
        activeChildStage: stageId,
        activeStageProfile: getChildStageProfile(stageId),
        stagePickerOpen: false,
        guideTipOpen: false,
        showPendingPreviewBanner: Boolean(pendingGate.showPreviewBanner),
        pendingPreviewBannerText: pendingGate.previewBannerText || "",
        loading: false,
        selectedSelfCheckIds: selectedIds,
        selectedSelfCheckCount: selectedIds.length,
        selectedSelfCheckTiles: collectSelectedTiles(selectedIds),
        gridRelatedCards: getGridRelatedCards(selectedIds),
        selfCheckTiles: decorateTiles(selectedIds),
      });
      if (typeof wx.setNavigationBarTitle === "function") {
        wx.setNavigationBarTitle({ title: "2 分钟自查" });
      }
      return;
    }

    this.setData({
      selfCheckMode: false,
      showPendingPreviewBanner: false,
      pendingPreviewBannerText: "",
    });
    if (typeof wx.setNavigationBarTitle === "function") {
      wx.setNavigationBarTitle({ title: "我的议题" });
    }
    return baseConfig.onLoad.call(this, options);
  },

  toggleStagePicker() {
    vibrateLight();
    this.setData({
      stagePickerOpen: !this.data.stagePickerOpen,
      guideTipOpen: false,
    });
  },

  toggleGuideTip() {
    vibrateLight();
    this.setData({
      guideTipOpen: !this.data.guideTipOpen,
      stagePickerOpen: false,
    });
  },

  toggleExample() {
    this.setData({ exampleOpen: !this.data.exampleOpen });
  },

  useExampleStarter() {
    if (String(this.data.value || "").trim()) {
      wx.showToast({ title: "输入框里已有内容，可直接修改", icon: "none" });
      return;
    }
    this.onValueChange({ detail: { value: "我想弄清楚：" } });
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
    const review = evaluateWritingAndBuildFeedback({ kind: "ta_issue", text: this.data.value });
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
    const review = evaluateWritingAndBuildFeedback({ kind: "ta_issue", text: this.data.value });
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
    const review = evaluateWritingAndBuildFeedback({ kind: "ta_issue", text: this.data.value });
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

  selectChildStage(event) {
    const stageId = (event && event.currentTarget && event.currentTarget.dataset && event.currentTarget.dataset.stage) || "all";
    const profile = saveChildStage(stageId);
    vibrateLight();
    this.setData({
      activeChildStage: profile.id,
      activeStageProfile: profile,
      stagePickerOpen: false,
    });
  },

  toggleSelfCheckTile(event) {
    const id = event.currentTarget.dataset.id || "";
    if (!id) return;
    vibrateLight();
    const current = Array.isArray(this.data.selectedSelfCheckIds) ? this.data.selectedSelfCheckIds.slice() : [];
    const idx = current.indexOf(id);
    if (idx >= 0) current.splice(idx, 1);
    else current.push(id);
    this.setData({
      selectedSelfCheckIds: current,
      selectedSelfCheckCount: current.length,
      selectedSelfCheckTiles: collectSelectedTiles(current),
      gridRelatedCards: getGridRelatedCards(current),
      selfCheckTiles: decorateTiles(current),
    });
  },

  openGridRelatedCard(event) {
    const dataset = (event && event.currentTarget && event.currentTarget.dataset) || {};
    const cardId = String(dataset.id || "").trim();
    const title = String(dataset.title || "").trim();
    if (!cardId) return;
    wx.navigateTo({
      url: `/pages/task-detail/index?card_id=${encodeURIComponent(cardId)}&card_title=${encodeURIComponent(title)}`,
    });
  },

  openAssessmentsFromSelfCheck() {
    wx.navigateTo({ url: "/pages/assessment/index" });
  },

  saveSelfCheckAndPractice() {
    const pendingGate = canShowPendingClinicalContent();
    const saved = saveSelfCheckSelection(this.data.selectedSelfCheckIds);
    if (!pendingGate.allowed) {
      wx.navigateTo({ url: "/pages/task-detail/index?source=ta" });
      return;
    }
    const cardId = (saved && saved.recommendedCardId) || "pp_inner_referee";
    const stage = this.data.activeChildStage || "all";
    wx.navigateTo({
      url: `/pages/training-card/index?mode=perfectionism&card_ids=${encodeURIComponent(cardId)}&stage=${encodeURIComponent(stage)}`,
    });
  },

  skipSelfCheck() {
    wx.navigateTo({ url: "/pages/diary-form/index?mode=six_step" });
  },
});
