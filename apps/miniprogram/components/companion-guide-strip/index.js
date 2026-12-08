// Author: Antigravity | Date: 2026-12-08 | Tool created by Antigravity
const {
  getExplainerRoute,
  buildCourseEpisodeUrl,
  stripInternalCodes,
} = require("../../utils/companionGuides");

const FALLBACK_COURSE_LIST_URL = "/subpackages/pilot/pages/course/index";

function resolveGuideState(props) {
  const explainerId = String((props && props.explainerId) || "").trim();
  const route = getExplainerRoute(explainerId);
  const directUrl = String((props && props.courseUrl) || "").trim();
  const directCourseId = String((props && props.courseId) || "").trim();
  const directSectionId = String((props && props.sectionId) || "").trim();

  let resolvedUrl = "";
  if (directUrl) {
    resolvedUrl = directUrl;
  } else if (directCourseId) {
    resolvedUrl = buildCourseEpisodeUrl(directCourseId, directSectionId || (route && route.sectionId) || explainerId);
  } else if (route && route.courseUrl) {
    resolvedUrl = route.courseUrl;
  }

  const rawTitle = String((props && props.title) || "").trim();
  const cleanedPropTitle = rawTitle ? stripInternalCodes(rawTitle) : "";
  const displayTitle = (cleanedPropTitle && cleanedPropTitle !== "伴随导览短片")
    ? cleanedPropTitle
    : ((route && route.title) || cleanedPropTitle || "看 1 分钟动画说明");

  return { displayTitle, resolvedUrl };
}

Component({
  options: {
    styleIsolation: "apply-shared",
  },
  properties: {
    explainerId: { type: String, value: "" },
    courseId: { type: String, value: "" },
    sectionId: { type: String, value: "" },
    courseUrl: { type: String, value: "" },
    title: { type: String, value: "" },
    durationLabel: { type: String, value: "约 1 分钟" },
    ctaLabel: { type: String, value: "去短课看 ›" },
    videoUrl: { type: String, value: "" },
    posterUrl: { type: String, value: "" },
    writingPrompt: { type: String, value: "" },
    steps: { type: Array, value: [] },
    vagueExample: { type: String, value: "" },
    goodExample: { type: String, value: "" },
    dismissLabel: { type: String, value: "已了解，开始写" },
    defaultExpanded: { type: Boolean, value: false },
  },
  data: {
    displayTitle: "看 1 分钟动画说明",
    resolvedUrl: "",
  },
  lifetimes: {
    attached() {
      this.syncRouteState();
    },
  },
  observers: {
    "explainerId, courseId, sectionId, courseUrl, title": function onGuidePropsChange() {
      this.syncRouteState();
    },
  },
  methods: {
    syncRouteState() {
      const next = resolveGuideState(this.properties);
      if (next.displayTitle !== this.data.displayTitle || next.resolvedUrl !== this.data.resolvedUrl) {
        this.setData(next);
      }
    },
    onTapCapsule() {
      try {
        if (typeof wx !== "undefined" && typeof wx.vibrateShort === "function") {
          wx.vibrateShort({ type: "light" });
        }
      } catch (_error) {}

      const state = resolveGuideState(this.properties);
      const hasSpecificRoute = Boolean(state.resolvedUrl);
      const targetUrl = hasSpecificRoute ? state.resolvedUrl : FALLBACK_COURSE_LIST_URL;

      this.triggerEvent("open", {
        explainerId: this.properties.explainerId,
        courseId: this.properties.courseId,
        sectionId: this.properties.sectionId,
        url: targetUrl,
      });

      if (typeof wx === "undefined" || typeof wx.navigateTo !== "function") {
        return;
      }

      const showFallbackToast = (msg) => {
        if (typeof wx.showToast === "function") {
          wx.showToast({ title: msg, icon: "none" });
        }
      };

      wx.navigateTo({
        url: targetUrl,
        success: () => {
          if (!hasSpecificRoute) {
            showFallbackToast("已为你打开短课合集");
          }
        },
        fail: () => {
          if (targetUrl !== FALLBACK_COURSE_LIST_URL) {
            wx.navigateTo({
              url: FALLBACK_COURSE_LIST_URL,
              fail: () => showFallbackToast("短课页面暂时未能打开，请稍后再试"),
            });
            return;
          }
          showFallbackToast("短课页面暂时未能打开，请稍后再试");
        },
      });
    },
  },
});
