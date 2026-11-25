const { createSafeHomeApi } = require("../../services/api");
const { isLoggedIn, requireLogin } = require("../../utils/authGuard");
const { getPlatform } = require("../../utils/commerce");

const api = createSafeHomeApi();

// 巩固提示：内容里已写明“一周后回看：……”时直接显示，避免“7 天后：一周后回看：”重复。
function formatBooster(plan) {
  if (!plan || !plan.prompt) return "";
  const prompt = String(plan.prompt).trim();
  if (/^[^：:]{0,8}后回看[：:]/.test(prompt)) return prompt;
  return plan.review_after_days ? `${plan.review_after_days} 天后回看：${prompt}` : prompt;
}

function formatVideoDuration(seconds) {
  const total = Number(seconds);
  if (!Number.isFinite(total) || total <= 0) return "约 4 分钟";
  const mins = Math.max(1, Math.round(total / 60));
  return `约 ${mins} 分钟`;
}

function stripSectionPrefix(title = "") {
  return String(title || "").replace(/^第\s*\d+\s*节[：:·\s]*/, "").trim();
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

function decorateSections(sections = [], commerceEnabled = false, hasCoursesEntitlement = false) {
  return (sections || []).map((section, index) => {
    const video = section && section.video && typeof section.video === "object" ? section.video : {};
    const hasChannelVideo = Boolean(video.finder_user_name && video.feed_id);
    const hasCloudVideo = !hasChannelVideo && Boolean(video.file_id);
    const isFreePreview = section && section.free_preview !== undefined ? section.free_preview !== false : index === 0;
    const isLocked = Boolean(commerceEnabled && !hasCoursesEntitlement && !isFreePreview);
    const rawTitle = (section && section.title) || `第 ${index + 1} 节`;
    const cleanTitle = stripSectionPrefix(rawTitle) || rawTitle;
    return {
      ...section,
      sectionNo: index + 1,
      cleanTitle,
      isFreePreview,
      isLocked,
      video,
      hasChannelVideo,
      hasCloudVideo,
      videoTitle: video.title || cleanTitle,
      videoDurationText: formatVideoDuration(video.duration_seconds),
      guideLead: extractLeadSentence(section),
      aiNotice: video.ai_notice || "本节视频与配音含 AI 生成合成内容",
      keyPoints: Array.isArray(section && section.key_points) ? section.key_points : [],
      homePractice: stripPracticePrefix((section && section.home_practice) || ""),
      practiceCardId: (section && section.practice_card_id) || "",
    };
  });
}

function formatCourse(course, commerceEnabled = false, hasCoursesEntitlement = false) {
  const durationText = course.duration_minutes ? `${course.duration_minutes} 分钟` : "一小节";
  const sections = decorateSections(course.sections || [], commerceEnabled, hasCoursesEntitlement);
  const sectionCount = sections.length;
  const hasLockedSections = sections.some((item) => item.isLocked);
  return {
    ...course,
    durationText,
    // “情绪管理 · 12 分钟 · 3 小节”（Figma 655:1909）
    metaText: [course.theme, durationText, sectionCount ? `${sectionCount} 小节` : ""].filter(Boolean).join(" · "),
    relationText: (course.relation_to_cards_or_programs || []).join("、"),
    relationCount: (course.relation_to_cards_or_programs || []).length,
    sections,
    hasLockedSections,
    knowledgeChecks: (course.knowledge_checks || []).map((check) => ({ ...check, selectedValue: "", feedback: "" })),
    boosterText: formatBooster(course.booster_plan),
  };
}

Page({
  data: {
    courseId: "",
    course: null,
    loading: true,
    errorMessage: "",
    progressMessage: "",
    savingProgress: false,
    nextSteps: [],
    platform: getPlatform(),
    commerceEnabled: false,
    commerceAvailable: false,
    hasCoursesEntitlement: false,
    paywallSkus: [],
    paywallShow: false,
  },

  onLoad(options) {
    const courseId = decodeURIComponent(options.id || "");
    this.setData({ courseId });
    this.loadCourse(courseId);
  },

  async loadCourse(courseId) {
    if (!courseId) {
      this.setData({ loading: false, errorMessage: "缺少课程 ID。" });
      return;
    }
    this.setData({ loading: true, errorMessage: "" });
    this.loadNextSteps(courseId);
    try {
      const payload = await api.getCourse(courseId);
      const rawCourse = payload.course || {};
      this.setData({
        course: formatCourse(rawCourse, this.data.commerceEnabled, this.data.hasCoursesEntitlement),
        loading: false,
      }, () => {
        if (isLoggedIn()) {
          this.loadProgress();
          this.loadCommerceState();
        }
      });
    } catch (error) {
      this.setData({
        loading: false,
        errorMessage: error.message || "课程详情暂时没能加载，请稍后再试。",
      });
    }
  },

  loadNextSteps(courseId) {
    api.getContentMapNextStep(`course:${courseId}`)
      .then((res) => {
        this.setData({ nextSteps: (res && Array.isArray(res.next) ? res.next : []) });
      })
      .catch(() => this.setData({ nextSteps: [] }));
  },

  loadCommerceState() {
    Promise.all([
      api.getCommerceSkus().catch(() => null),
      api.getMyEntitlements().catch(() => null),
    ]).then(([skuPayload, entPayload]) => {
      const commerceEnabled = Boolean(skuPayload && skuPayload.enabled);
      const allSkus = (commerceEnabled && Array.isArray(skuPayload.items)) ? skuPayload.items : [];
      const courseSkus = allSkus.filter((sku) => Array.isArray(sku.entitlements)
        && sku.entitlements.some((ent) => ent.type === "full_courses"));
      const entitlements = (entPayload && Array.isArray(entPayload.items)) ? entPayload.items : [];
      const hasCoursesEntitlement = entitlements.some(
        (item) => item && item.entitlement_type === "full_courses" && item.status === "active",
      );
      const patch = {
        commerceEnabled,
        commerceAvailable: courseSkus.length > 0,
        paywallSkus: courseSkus,
        hasCoursesEntitlement,
      };
      if (this.data.course) {
        const nextSections = decorateSections(this.data.course.sections, commerceEnabled, hasCoursesEntitlement);
        patch["course.sections"] = nextSections;
        patch["course.hasLockedSections"] = nextSections.some((item) => item.isLocked);
      }
      this.setData(patch);
    });
  },

  openPaywall() {
    if (!this.data.paywallSkus.length) {
      wx.showToast({ title: "当前体验阶段暂未开启付费", icon: "none" });
      return;
    }
    this.setData({ paywallShow: true });
    api.trackProductEvent("paywall_shown", {
      paywall_source: "full_courses",
      stage: "growth",
      status: "shown",
    }).catch(() => {});
  },

  closePaywall() {
    this.setData({ paywallShow: false });
  },

  onCoursePurchased() {
    const patch = { hasCoursesEntitlement: true, paywallShow: false };
    if (this.data.course) {
      const nextSections = decorateSections(this.data.course.sections, this.data.commerceEnabled, true);
      patch["course.sections"] = nextSections;
      patch["course.hasLockedSections"] = false;
    }
    this.setData(patch);
    wx.showToast({ title: "已开启全部课程小节", icon: "success" });
    this.loadCommerceState();
  },

  openPracticeCard(event) {
    const cardId = event.currentTarget.dataset.cardId || "";
    const cardTitle = event.currentTarget.dataset.cardTitle || "";
    if (!cardId) return;
    const titleQuery = cardTitle ? `&card_title=${encodeURIComponent(cardTitle)}` : "";
    wx.navigateTo({
      url: `/pages/checkin/index?card_id=${encodeURIComponent(cardId)}${titleQuery}`,
    });
  },

  retryLoadCourse() {
    this.loadCourse(this.data.courseId);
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
        this.setData({ progressMessage: progress.status === "completed" ? "这门课已记录完成，可以按巩固提示继续回看。" : "已恢复上次课程进度。" });
      }
    } catch (_error) {
      this.setData({ progressMessage: "课程内容可继续阅读，进度暂时没有同步。" });
    }
  },

  async markCourseComplete() {
    if (!requireLogin({ redirectUrl: `/pages/course-detail/index?id=${encodeURIComponent(this.data.courseId)}`, message: "请先登录后再保存课程进度。" })) return;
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
