// Author: Antigravity | Date: 2026-12-08 | Tool created by Antigravity
const { createPilotApi } = require("../../services/pilotApi");
const { isLoggedIn, requireLogin } = require("../../../../utils/authGuard");
const { getUiThemeClass } = require("../../../../utils/uiTheme");

const api = createPilotApi();

// 4 门动画视频合集课与 24 支导览/量表科普 ID 轻量映射兜底，支持仅传 explainer_id 精准直达
const EXPLAINER_COURSE_MAP = {
  "G-01": "guide_miniprogram_walkthrough",
  "T-01": "guide_miniprogram_walkthrough",
  "T-02": "guide_miniprogram_walkthrough",
  "T-03": "guide_miniprogram_walkthrough",
  "T-04": "guide_miniprogram_walkthrough",
  "SA-01": "scale_emotion_stress_explainers",
  "SA-02": "scale_emotion_stress_explainers",
  "SA-03": "scale_emotion_stress_explainers",
  "SA-05": "scale_emotion_stress_explainers",
  "SA-10": "scale_emotion_stress_explainers",
  "SA-20": "scale_emotion_stress_explainers",
  "SA-04": "scale_protective_resources_explainers",
  "SA-06": "scale_protective_resources_explainers",
  "SA-07": "scale_protective_resources_explainers",
  "SA-08": "scale_protective_resources_explainers",
  "SA-09": "scale_protective_resources_explainers",
  "SA-12": "scale_protective_resources_explainers",
  "SA-16": "scale_protective_resources_explainers",
  "SA-13": "scale_traits_life_explainers",
  "SA-14": "scale_traits_life_explainers",
  "SA-15": "scale_traits_life_explainers",
  "SA-17": "scale_traits_life_explainers",
  "SA-18": "scale_traits_life_explainers",
  "SA-19": "scale_traits_life_explainers",
};

function safeDecode(raw) {
  if (!raw) return "";
  try {
    return decodeURIComponent(String(raw)).trim();
  } catch (_error) {
    return String(raw).trim();
  }
}

function resolveRouteTarget(options = {}) {
  const rawId = safeDecode(options.id);
  const rawSection = safeDecode(options.section);
  const rawExplainer = safeDecode(options.explainer_id || options.explainerId);
  const explainerKey = (rawExplainer || rawSection).toUpperCase();

  let courseId = rawId;
  let targetSection = rawSection || rawExplainer;

  if (!courseId && explainerKey && EXPLAINER_COURSE_MAP[explainerKey]) {
    courseId = EXPLAINER_COURSE_MAP[explainerKey];
    targetSection = explainerKey;
  } else if (courseId && !targetSection && EXPLAINER_COURSE_MAP[courseId.toUpperCase()]) {
    targetSection = courseId.toUpperCase();
    courseId = EXPLAINER_COURSE_MAP[targetSection];
  }

  return {
    courseId,
    targetSection,
    hasRequestedSection: Boolean(targetSection),
  };
}

function formatBooster(plan) {
  if (!plan || !plan.prompt) return "";
  const prompt = String(plan.prompt).trim();
  if (/^[^：:]{0,8}后回看[：:]/.test(prompt)) return prompt;
  return plan.review_after_days ? `${plan.review_after_days} 天后回看：${prompt}` : prompt;
}

function formatVideoDuration(seconds) {
  const total = Number(seconds);
  if (!Number.isFinite(total) || total <= 0) return "约 1 分钟";
  if (total < 120) return `约 ${Math.round(total)} 秒`;
  const mins = Math.max(2, Math.round(total / 60));
  return `约 ${mins} 分钟`;
}

function stripSectionPrefix(title = "") {
  return String(title || "").replace(/^第\s*\d+\s*节[：:\u00b7\s]*/, "").trim();
}

function stripPracticePrefix(text = "") {
  return String(text || "").replace(/^回家(?:和孩子)?练一次[：:\s]*/, "").trim();
}

function extractLeadSentence(section = {}) {
  const points = Array.isArray(section.key_points) ? section.key_points : [];
  if (points.length && points[0]) {
    const firstPoint = String(points[0]).trim();
    return /[。！？!?]$/.test(firstPoint) ? firstPoint : `${firstPoint}。`;
  }
  const body = String(section.body || "").trim();
  if (!body) return "顺着下面的文字慢慢读，挑一句今天就能试的话。";
  const firstLine = body.split("\n")[0];
  const matched = firstLine.match(/^[^。！？!?]+[。！？!?]/);
  return matched ? matched[0] : firstLine;
}

// 依法保留 AI 辅助合成合规标注，收敛为单行极简轻尾注
function formatAiFootnote(rawNotice = "") {
  const cleaned = String(rawNotice || "")
    .replace(/^AI\s*生成(?:内容)?提示[：:\s]*/i, "")
    .trim();
  if (!cleaned || cleaned.length > 22) {
    return "含 AI 辅助合成音视频，仅供日常参考。";
  }
  return /[。！？]$/.test(cleaned) ? cleaned : `${cleaned}。`;
}

function decorateSections(sections = []) {
  return (sections || []).map((section, index) => {
    const video = section && section.video && typeof section.video === "object" ? section.video : {};
    const hasChannelVideo = Boolean(video.finder_user_name && video.feed_id);
    const isExplicitlyUnplayable = video.playable === false;
    const rawPlayableSrc = isExplicitlyUnplayable
      ? ""
      : ((video.playable === false ? "" : video.video_url) || video.file_id || "");
    const playableVideoUrl = isExplicitlyUnplayable ? "" : api.resolveMediaUrl(rawPlayableSrc);
    const hasPlayableVideo = !hasChannelVideo && !isExplicitlyUnplayable && Boolean(playableVideoUrl);
    const hasVideoReady = Boolean(hasChannelVideo || hasPlayableVideo);
    const rawKey = String(
      (section && section.id)
      || video.explainer_id
      || `s${index + 1}`,
    ).trim();
    const sectionKey = rawKey.replace(/[^A-Za-z0-9_-]/g, "") || `s${index + 1}`;
    const rawTitle = (section && section.title) || `第 ${index + 1} 节`;
    const cleanTitle = stripSectionPrefix(rawTitle) || rawTitle;
    return {
      ...section,
      sectionNo: index + 1,
      sectionKey,
      cleanTitle,
      video,
      hasChannelVideo,
      hasPlayableVideo,
      hasVideoReady,
      playableVideoUrl,
      videoFailed: false,
      videoTitle: video.title || cleanTitle,
      videoDurationText: formatVideoDuration(video.duration_seconds),
      guideLead: extractLeadSentence(section),
      aiNotice: formatAiFootnote(video.ai_notice),
      keyPoints: Array.isArray(section && section.key_points) ? section.key_points : [],
      homePractice: stripPracticePrefix((section && section.home_practice) || ""),
      practiceCardId: (section && section.practice_card_id) || "",
    };
  });
}

function resolveInitialSectionKey(sections = [], targetSection = "") {
  if (!sections.length) return "";
  const needle = String(targetSection || "").trim().toUpperCase();
  if (needle) {
    const matched = sections.find((sec) => (
      String(sec.sectionKey || "").toUpperCase() === needle
      || String(sec.id || "").toUpperCase() === needle
      || String((sec.video && sec.video.explainer_id) || "").toUpperCase() === needle
      || String(sec.sectionNo) === needle
      || `S${sec.sectionNo}` === needle
    ));
    if (matched) return matched.sectionKey;
  }
  return sections[0].sectionKey;
}

function formatCourse(course) {
  const isVideoCollection = Boolean(course && course.course_kind === "video_collection");
  const durationText = course.duration_minutes ? `约 ${course.duration_minutes} 分钟` : "一小节";
  const sections = decorateSections(course.sections || []);
  const sectionCount = sections.length;
  const countLabel = sectionCount
    ? (isVideoCollection ? `${sectionCount} 集动画` : `${sectionCount} 小节`)
    : "";
  return {
    ...course,
    isVideoCollection,
    durationText,
    stampText: isVideoCollection ? `${sectionCount || 1}集动画` : `${sectionCount || 1}小节`,
    metaText: isVideoCollection
      ? [countLabel, durationText].filter(Boolean).join(" / ")
      : [course.theme, course.duration_minutes ? `${course.duration_minutes} 分钟` : "一小节", countLabel].filter(Boolean).join(" / "),
    boundaryText: isVideoCollection
      ? "仅供日常科普与自助参考，不构成医学诊断或心理治疗。"
      : (course.boundary_notice || ""),
    relationText: (course.relation_to_cards_or_programs || []).join("、"),
    relationCount: (course.relation_to_cards_or_programs || []).length,
    sections,
    knowledgeChecks: (course.knowledge_checks || []).map((check) => ({ ...check, selectedValue: "", feedback: "" })),
    boosterText: formatBooster(course.booster_plan),
  };
}

Page({
  data: {
    uiThemeClass: getUiThemeClass(),
    courseId: "",
    targetSection: "",
    hasRequestedSection: false,
    useCollapsibleSections: false,
    activeSectionKey: "",
    course: null,
    loading: true,
    errorMessage: "",
    progressMessage: "",
    savingProgress: false,
    nextSteps: [],
  },

  onLoad(options = {}) {
    const { courseId, targetSection, hasRequestedSection } = resolveRouteTarget(options);
    this.setData({
      uiThemeClass: getUiThemeClass(),
      courseId,
      targetSection,
      hasRequestedSection,
    });
    return this.loadCourse(courseId, targetSection, hasRequestedSection);
  },

  onShow() {
    this.setData({ uiThemeClass: getUiThemeClass() });
  },

  scrollToSection(sectionKey) {
    if (!sectionKey) return;
    const doScroll = () => {
      try {
        if (typeof wx !== "undefined" && typeof wx.pageScrollTo === "function") {
          wx.pageScrollTo({
            selector: `#course-sec-${sectionKey}`,
            duration: 240,
          });
        }
      } catch (_error) {
        // 忽略页面卸载或不支持选择器滚动时的异常
      }
    };
    if (typeof wx !== "undefined" && typeof wx.nextTick === "function") {
      wx.nextTick(doScroll);
    } else {
      doScroll();
    }
  },

  async loadCourse(courseId, targetSection = this.data.targetSection, shouldAutoScroll = this.data.hasRequestedSection) {
    if (!courseId) {
      this.setData({ loading: false, errorMessage: "缺少课程编号，请返回短课列表重新选择。" });
      return;
    }
    this.setData({ loading: true, errorMessage: "" });
    try {
      const payload = await api.getCourse(courseId);
      const rawCourse = payload.course || {};
      const formatted = formatCourse(rawCourse);
      const sections = formatted.sections || [];
      const useCollapsibleSections = Boolean(formatted.isVideoCollection || sections.length > 3);
      const activeSectionKey = resolveInitialSectionKey(sections, targetSection);
      this.setData({
        course: formatted,
        useCollapsibleSections,
        activeSectionKey,
        loading: false,
      }, () => {
        if (!formatted.isVideoCollection) {
          this.loadNextSteps(courseId);
          if (isLoggedIn()) {
            this.loadProgress();
          }
        }
        if (shouldAutoScroll && activeSectionKey) {
          this.scrollToSection(activeSectionKey);
        }
      });
    } catch (error) {
      this.setData({
        loading: false,
        errorMessage: error.message || "课程详情暂时没能加载，请稍后再试。",
      });
    }
  },

  selectSection(event) {
    const key = event && event.currentTarget && event.currentTarget.dataset && event.currentTarget.dataset.key;
    if (!key || key === this.data.activeSectionKey) return;
    this.setData({ activeSectionKey: key }, () => {
      this.scrollToSection(key);
    });
  },

  onVideoError(event) {
    const key = event && event.currentTarget && event.currentTarget.dataset && event.currentTarget.dataset.key;
    const course = this.data.course;
    if (!course || !Array.isArray(course.sections) || !key) return;
    const index = course.sections.findIndex((sec) => sec.sectionKey === key);
    if (index < 0 || course.sections[index].videoFailed) return;
    const nextSections = course.sections.map((sec, idx) => (
      idx === index ? { ...sec, videoFailed: true, hasVideoReady: false } : sec
    ));
    this.setData({ "course.sections": nextSections });
  },

  loadNextSteps(courseId) {
    api.getContentMapNextStep(`course:${courseId}`)
      .then((res) => {
        this.setData({ nextSteps: (res && Array.isArray(res.next) ? res.next : []) });
      })
      .catch(() => this.setData({ nextSteps: [] }));
  },

  openPracticeCard(event) {
    const cardId = event.currentTarget.dataset.cardId || "";
    if (!cardId) return;
    wx.navigateTo({
      url: `/pages/task-detail/index?card_id=${encodeURIComponent(cardId)}`,
    });
  },

  retryLoadCourse() {
    this.loadCourse(this.data.courseId, this.data.targetSection, this.data.hasRequestedSection);
  },

  chooseKnowledgeAnswer(event) {
    const checkId = event.currentTarget.dataset.checkId || "";
    const value = event.currentTarget.dataset.value || "";
    const course = this.data.course;
    if (!course || !checkId) return;
    const knowledgeChecks = (course.knowledgeChecks || []).map((check) => {
      if (check.id !== checkId) return check;
      const correct = value === check.correct_value;
      return {
        ...check,
        selectedValue: value,
        feedback: correct ? check.feedback_correct : check.feedback_incorrect,
      };
    });
    this.setData({ "course.knowledgeChecks": knowledgeChecks });
  },

  async loadProgress() {
    try {
      const payload = await api.getCourseProgress(this.data.courseId);
      const progress = payload.progress;
      if (progress) {
        this.setData({
          progressMessage: progress.status === "completed"
            ? "这门课已记录完成，可以按巩固提示继续回看。"
            : "已恢复上次课程进度。",
        });
      }
    } catch (_error) {
      this.setData({ progressMessage: "课程内容可继续阅读，进度暂时没有同步。" });
    }
  },

  async markCourseComplete() {
    const sectionQuery = this.data.activeSectionKey
      ? `&section=${encodeURIComponent(this.data.activeSectionKey)}`
      : "";
    if (!requireLogin({
      redirectUrl: `/subpackages/pilot/pages/course-detail/index?id=${encodeURIComponent(this.data.courseId)}${sectionQuery}`,
      message: "请先登录后再保存课程进度。",
    })) {
      return;
    }
    const course = this.data.course;
    if (!course) return;
    const attemptedCheckIds = (course.knowledgeChecks || []).filter((item) => item.selectedValue).map((item) => item.id);
    if (attemptedCheckIds.length < (course.knowledgeChecks || []).length) {
      this.setData({ progressMessage: "请先完成理解检查，再记录课程完成。" });
      return;
    }
    this.setData({ savingProgress: true, progressMessage: "" });
    try {
      await api.saveCourseProgress(this.data.courseId, {
        status: "completed",
        completed_section_count: (course.sections || []).length,
        knowledge_check_completed_ids: attemptedCheckIds,
        transfer_task_status: "planned",
        linked_card_id: course.guided_practice && course.guided_practice.card_id,
      });
      this.setData({ progressMessage: "已记录课程完成。完成只表示学过并尝试，不代表心理状态评价。" });
    } catch (error) {
      this.setData({ progressMessage: error.message || "课程进度暂时没有保存，请稍后重试。" });
    } finally {
      this.setData({ savingProgress: false });
    }
  },

  goTraining() {
    wx.switchTab({ url: "/pages/training/index" });
  },
});
