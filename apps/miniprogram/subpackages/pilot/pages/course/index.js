// Author: Antigravity | Date: 2026-12-08 | Tool created by Antigravity
const { createPilotApi } = require("../../services/pilotApi");
const { getUiThemeClass } = require("../../../../utils/uiTheme");

const api = createPilotApi();

const CATEGORY_PRIORITY = [
  "使用导览",
  "量表科普",
  "情绪管理",
  "亲子沟通",
  "家庭关系",
  "压力应对",
];

function safeDecode(raw) {
  if (!raw) return "";
  try {
    return decodeURIComponent(String(raw)).trim();
  } catch (_error) {
    return String(raw).trim();
  }
}

function categoryRank(category) {
  const idx = CATEGORY_PRIORITY.indexOf(category);
  return idx === -1 ? CATEGORY_PRIORITY.length : idx;
}

function sortCategories(themes = []) {
  const unique = Array.from(new Set(themes.filter(Boolean)));
  const ordered = [];
  CATEGORY_PRIORITY.forEach((name) => {
    if (unique.includes(name)) ordered.push(name);
  });
  unique.forEach((name) => {
    if (!ordered.includes(name)) ordered.push(name);
  });
  return ["全部"].concat(ordered);
}

function sortCoursesByPriority(courses = []) {
  return courses
    .map((course, index) => ({ course, index }))
    .sort((a, b) => {
      const rankDiff = categoryRank(a.course.category) - categoryRank(b.course.category);
      return rankDiff !== 0 ? rankDiff : a.index - b.index;
    })
    .map((entry) => entry.course);
}

function isVideoCollection(course) {
  return Boolean(course && course.course_kind === "video_collection");
}

function sizeText(course) {
  const unit = course.isVideoCollection
    ? `${course.lessonCount} 集动画`
    : `${course.lessonCount} 小节`;
  const parts = [unit];
  if (course.duration_minutes) parts.push(`约 ${course.duration_minutes} 分钟`);
  return parts.join(" / ");
}

function decorateForView(course, activeCategory) {
  const showCategory = activeCategory === "全部";
  const rawTitle = String(course.title || "").trim();
  const displayTitle = (!showCategory && course.category && rawTitle.startsWith(`${course.category}：`))
    ? rawTitle.slice(course.category.length + 1).trim()
    : rawTitle;
  const durationLabel = course.duration_minutes ? `约 ${course.duration_minutes} 分钟` : "";
  const focusKicker = showCategory ? course.category : "";
  const focusMeta = durationLabel || course.sizeText;
  const rowMeta = showCategory
    ? `${course.category} / ${course.sizeText}`
    : course.sizeText;
  return {
    ...course,
    displayTitle,
    displayScene: course.isVideoCollection ? "" : course.scene,
    focusKicker,
    focusMeta,
    rowMeta,
  };
}

function formatCourse(course) {
  const videoCollection = isVideoCollection(course);
  const lessonCount = course.section_count
    || (Array.isArray(course.sections) ? course.sections.length : 0)
    || 1;
  const formatted = {
    ...course,
    isVideoCollection: videoCollection,
    category: course.theme || "陪伴练习",
    scene: videoCollection ? "" : (course.scene || ""),
    lessonCount,
  };
  formatted.sizeText = sizeText(formatted);
  formatted.stampText = videoCollection ? `${lessonCount}集动画` : `${lessonCount}小节`;
  formatted.metaText = `${formatted.category} / ${formatted.sizeText}`;
  formatted.actionLabel = videoCollection ? "进入观看" : "查看内容";
  return formatted;
}

Page({
  data: {
    uiThemeClass: getUiThemeClass(),
    activeCategory: "全部",
    scrollIntoCategoryId: "",
    categories: ["全部"],
    courses: [],
    focusCourse: null,
    otherCourses: [],
    loading: true,
    errorMessage: "",
    boundaryNotice: "",
  },

  onLoad(options = {}) {
    const requestedCategory = safeDecode(options.category || options.theme);
    this.setData({
      uiThemeClass: getUiThemeClass(),
      activeCategory: requestedCategory || "全部",
    });
    this.loadCourses();
  },

  onShow() {
    this.setData({ uiThemeClass: getUiThemeClass() });
  },

  async loadCourses() {
    this.setData({ loading: true, errorMessage: "" });
    try {
      const payload = await api.listCourses();
      const courses = sortCoursesByPriority((payload.items || []).map(formatCourse));
      const categories = sortCategories(courses.map((item) => item.category));
      const activeCategory = categories.includes(this.data.activeCategory)
        ? this.data.activeCategory
        : "全部";
      this.setData({
        courses,
        categories,
        boundaryNotice: "仅供日常科普与陪伴参考，不构成医学诊断或心理治疗。",
        loading: false,
      });
      this.filterCourses(activeCategory);
    } catch (error) {
      this.setData({
        loading: false,
        errorMessage: error.message || "课程内容暂时没能加载，请检查网络后再试一次。",
      });
    }
  },

  selectCategory(event) {
    const category = event.currentTarget.dataset.category || "全部";
    this.filterCourses(category);
  },

  filterCourses(category) {
    const visibleCourses = (category === "全部"
      ? this.data.courses
      : this.data.courses.filter((course) => course.category === category))
      .map((course) => decorateForView(course, category));
    const categoryIndex = this.data.categories.indexOf(category);
    this.setData({
      activeCategory: category,
      scrollIntoCategoryId: categoryIndex >= 0 ? `course-cat-${categoryIndex}` : "",
      focusCourse: visibleCourses[0] || null,
      otherCourses: visibleCourses.slice(1),
    });
  },

  openCourse(event) {
    const courseId = (event.detail && event.detail.id) || event.currentTarget.dataset.id;
    if (!courseId) {
      wx.showToast({ title: "课程信息暂时不完整", icon: "none" });
      return;
    }
    wx.navigateTo({
      url: `/subpackages/pilot/pages/course-detail/index?id=${encodeURIComponent(courseId)}`,
    });
  },

  retryLoadCourses() {
    this.loadCourses();
  },
});
