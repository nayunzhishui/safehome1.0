// Author: Antigravity | Date: 2026-11-29 | Tool created by Antigravity
const { createSafeHomeApi } = require("../../../../services/api");
const { getAuthUser } = require("../../../../utils/authGuard");
const { SPECIALTY_HALL_ITEMS } = require("../../../../utils/entryGuidance");

const api = createSafeHomeApi();

function formatProgramStatusLabel(item) {
  if (!item) return "";
  if (item.showcase_open) return "体验开放";
  if (item.preview_only) return "待三方审核";
  if (item.review_status === "production_approved") return "已开放";
  return "已批准试点";
}

function buildHallItems(programs = []) {
  const byId = {};
  (programs || []).forEach((item) => {
    if (item && item.id) byId[item.id] = item;
  });
  return SPECIALTY_HALL_ITEMS.map((entry) => {
    const live = entry.programId ? byId[entry.programId] : null;
    return {
      ...entry,
      liveStatus: live ? formatProgramStatusLabel(live) : "",
      liveSessionText: live && live.session_count ? `共 ${live.session_count} 小节` : "",
      liveSummary: live && live.summary ? live.summary : "",
      previewOnly: Boolean(live && live.preview_only),
    };
  });
}

Page({
  data: {
    loading: true,
    chooserExpanded: false,
    hallItems: buildHallItems([]),
    programs: [],
    extraPrograms: [],
    availability: null,
    previewMode: false,
    errorMessage: "",
    boundaryNotice: "专项陪伴与项目内容只用于陪伴练习和自我观察，不构成诊断、筛查或治疗方案。",
  },

  onLoad(options = {}) {
    const openChooser = options && (options.chooser === "1" || options.chooser === "true");
    if (openChooser) {
      this.setData({ chooserExpanded: true });
    }
  },

  onShow() {
    this.loadPrograms();
  },

  toggleChooser() {
    this.setData({ chooserExpanded: !this.data.chooserExpanded });
  },

  openUsageMap() {
    wx.navigateTo({ url: "/subpackages/tools/pages/getting-started/index?section=usage-map" });
  },

  openHallItem(event) {
    const dataset = (event && event.currentTarget && event.currentTarget.dataset) || {};
    const url = dataset.url || "";
    if (!url) return;
    const preview = dataset.preview === "true" || dataset.preview === true;
    const target = preview && url.indexOf("preview=1") < 0
      ? `${url}${url.indexOf("?") >= 0 ? "&" : "?"}preview=1`
      : url;
    wx.navigateTo({ url: target });
  },

  loadPrograms() {
    this.setData({ loading: true, errorMessage: "" });
    const user = getAuthUser();
    const previewMode = !!(user && ["researcher", "supervisor", "admin"].includes(user.role));
    const hallProgramIds = new Set(
      SPECIALTY_HALL_ITEMS.map((item) => item.programId).filter(Boolean),
    );
    api
      .listPrograms(previewMode ? { include_drafts: true } : {})
      .then((data) => {
        const programs = (data.items || []).map((item) => ({
          ...item,
          directionText: (item.target_constructs || []).join(" · "),
        }));
        const hasPreviewDrafts = previewMode && programs.some((item) => item.preview_only);
        const extraPrograms = hasPreviewDrafts
          ? programs
          : programs.filter((item) => !hallProgramIds.has(item.id));
        this.setData({
          loading: false,
          hallItems: buildHallItems(programs),
          programs,
          extraPrograms,
          availability: data.availability || null,
          previewMode: hasPreviewDrafts,
          boundaryNotice: data.boundary_notice || this.data.boundaryNotice,
        });
      })
      .catch((error) => {
        this.setData({
          loading: false,
          errorMessage: error.message || "动态项目状态暂时没能读取，你仍可直接进入上方专项。",
        });
      });
  },

  openProgram(event) {
    const id = event.currentTarget.dataset.id;
    if (!id) {
      return;
    }
    const preview = event.currentTarget.dataset.preview === "true" || event.currentTarget.dataset.preview === true;
    wx.navigateTo({ url: `/subpackages/tools/pages/program-detail/index?id=${encodeURIComponent(id)}${preview ? "&preview=1" : ""}` });
  },
});
