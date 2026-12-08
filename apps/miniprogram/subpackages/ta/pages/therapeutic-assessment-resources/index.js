// Author: Antigravity | Date: 2026-12-07 | Tool created by Antigravity
const { createTherapeuticAssessmentStepPageConfig } = require("../../utils/therapeuticAssessmentParticipantFlow");
const { OFFICIAL_HOTLINES_DK09, dialNumber, copyNumber } = require("../../../../utils/crisisContent");
const { getUiThemeClass } = require("../../../../utils/uiTheme");

const baseConfig = createTherapeuticAssessmentStepPageConfig("resources");

const HOTLINE_ORDER = ["12356", "120", "110", "12338"];

function buildOfficialHotlines() {
  const dict = OFFICIAL_HOTLINES_DK09 && typeof OFFICIAL_HOTLINES_DK09 === "object" ? OFFICIAL_HOTLINES_DK09 : {};
  return HOTLINE_ORDER.map((num) => {
    const item = dict[num] || {};
    return {
      number: item.number || num,
      dial: item.dial || item.number || num,
      name: item.official_name || `官方求助热线 ${num}`,
      hours: item.hours || "",
      summary: item.summary || "",
    };
  });
}

function vibrateMedium() {
  try {
    if (typeof wx !== "undefined" && typeof wx.vibrateShort === "function") {
      wx.vibrateShort({ type: "medium" });
    }
  } catch (_err) {
    // ignore
  }
}

function vibrateLight() {
  try {
    if (typeof wx !== "undefined" && typeof wx.vibrateShort === "function") {
      wx.vibrateShort({ type: "light" });
    }
  } catch (_err) {
    // ignore
  }
}

Page({
  ...baseConfig,
  data: {
    ...baseConfig.data,
    hotlines: buildOfficialHotlines(),
    standaloneMode: true,
  },

  onLoad(options = {}) {
    this.syncUiTheme();
    const caseId = decodeURIComponent(options.caseId || "");
    if (!caseId) {
      this.setData({ standaloneMode: true, loading: false, caseId: "", uiThemeClass: getUiThemeClass() });
      return;
    }
    this.setData({ standaloneMode: false, uiThemeClass: getUiThemeClass() });
    return baseConfig.onLoad.call(this, options);
  },

  onShow() {
    if (!this.data.standaloneMode) {
      baseConfig.onShow.call(this);
      return;
    }
    this.syncUiTheme();
  },

  dialOfficialHotline(event) {
    const number = (event.currentTarget.dataset && event.currentTarget.dataset.number) || "";
    if (!number) return;
    vibrateMedium();
    dialNumber(number);
  },

  copyOfficialHotline(event) {
    const number = (event.currentTarget.dataset && event.currentTarget.dataset.number) || "";
    if (!number) return;
    vibrateLight();
    copyNumber(number);
  },

  openEmergencyGuide() {
    wx.navigateTo({
      url: "/pages/emergency-guide/index",
      fail: () => {
        wx.redirectTo({ url: "/pages/emergency-guide/index" });
      },
    });
  },

  openEmergencyResources() {
    wx.navigateTo({ url: "/pages/emergency-resources/index" });
  },

  backToTaHub() {
    wx.redirectTo({ url: "/subpackages/ta/pages/therapeutic-assessment/index" });
  },
});
