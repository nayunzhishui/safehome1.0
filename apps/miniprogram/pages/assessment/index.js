const { createSafeHomeApi } = require("../../services/api");
const { isLoggedIn, requireLogin, captureAuthSession, isCurrentAuthSession } = require("../../utils/authGuard");
const { assessmentScene } = require("../../utils/assessment-scenes");
const { getUiTheme, getUiThemeClass, THEME_MINIMAL } = require("../../utils/uiTheme");

const api = createSafeHomeApi();

function safeDecode(raw) {
  if (!raw) return "";
  try {
    return decodeURIComponent(String(raw));
  } catch (error) {
    return String(raw);
  }
}

function vibrateLight() {
  try {
    if (typeof wx !== "undefined" && typeof wx.vibrateShort === "function") {
      wx.vibrateShort({ type: "light" });
    }
  } catch (error) {}
}

function navigateSafe(url) {
  if (!url || typeof wx.navigateTo !== "function") return;
  wx.navigateTo({
    url,
    fail: () => {
      if (typeof wx.showToast === "function") {
        wx.showToast({ title: "页面暂时未能打开，请稍后再试", icon: "none" });
      }
    },
  });
}

const AUDIENCE_TABS = [
  { key: "all", label: "全部", description: "查看当前可填写内容" },
  { key: "student", label: "学生自助", description: "学习、压力和支持画像" },
  { key: "parent", label: "家长自助", description: "亲子理解和陪伴练习" },
  { key: "adult", label: "成人自助", description: "情绪、觉察和自我支持" },
];

const STARTER_MATCHERS = [/rfq/i, /aaq/i, /maas/i, /psi/i, /scs/i, /pba/i, /prfq/i, /erq/i];

const NODE_META = {
  state_observation: { label: "状态观察", subtitle: "先看看最近的整体状态" },
  trait_observation: { label: "特点观察", subtitle: "了解自己比较稳定的倾向" },
  integrated_profile: { label: "阶段性画像", subtitle: "把几方面的作答放在一起看" },
  appraisal: { label: "想法与评估", subtitle: "看看自己怎样解释发生的事" },
  reaction: { label: "反应", subtitle: "情绪上来时，身体和行为的反应" },
  awareness: { label: "觉察", subtitle: "看见当下的体验" },
  emotion_skill: { label: "情绪能力", subtitle: "识别和表达情绪的方式" },
  acceptance: { label: "接纳", subtitle: "和难受的感受相处" },
  fusion: { label: "融合", subtitle: "是否容易被想法卷进去" },
  transformation: { label: "转化", subtitle: "换个角度、调整情绪的方式" },
  behavior: { label: "行为", subtitle: "可以练习的应对行为" },
  motivation: { label: "动机", subtitle: "做事的出发点和目标感" },
  resource: { label: "资源", subtitle: "找到可以依靠的支持" },
  relationship_support: { label: "关系探索", subtitle: "关系里的感受和需要" },
  outcome: { label: "结果", subtitle: "阶段性的适应与发展" },
  reflection: { label: "理解", subtitle: "理解孩子和亲子互动" },
};
const NODE_ORDER = Object.keys(NODE_META);
const NODE_LABELS = Object.fromEntries(NODE_ORDER.map((key) => [key, NODE_META[key].label]));

function cleanDisplayText(value) {
  return String(value || "")
    .replace(/请按照原工作表内容填写。当前电子版保留原文标题和来源，完整题项将按原 PDF 逐页补录。/g, "当前页面是电子版简化记录，先保留最小填写项。你可以按当前问题填写，完整内容后续再补充。")
    .replace(/请按照原工作表内容填写。/g, "请按当前问题填写。")
    .replace(/原工作表/g, "测评内容")
    .replace(/原表/g, "当前内容")
    .replace(/\.pdf/gi, "")
    .replace(/PDF/g, "内容");
}

function cleanDisplayTitle(value) {
  return cleanDisplayText(value).replace(/^工作表\d+(?:\.\d+)?[：:\s]*/, "");
}

function formatRequestError(error, fallback) {
  const code = String(error && error.code ? error.code : "");
  const message = error && error.message ? error.message : "";
  if (code === "102002" || message.includes("102002")) {
    console.warn("[safehome assessment] 云托管 102002", api.getDebugConfig());
    return "现在没能连上，请检查网络后再试一次。如果多次失败，可以稍后再来。";
  }
  return message || fallback;
}

function getReviewLabel(item) {
  if (String(item.review_note || "").includes("临时开放")) return "临时开放";
  if (item.enabled_for_user !== false) return "可填写";
  if (item.review_status === "needs_ethics_review") return "需伦理复核";
  if (item.review_status === "draft_only") return "草稿待审核";
  if (item.review_status === "pilot_review_required") return "整理核对中";
  return "待人工审核";
}

function getAudienceLabel(audienceClass) {
  const matched = AUDIENCE_TABS.find((item) => item.key === audienceClass);
  return matched ? matched.label : "支持性测评";
}

function normalizeAssessment(item) {
  const isStudentProfile = item.id === "student_profile_v1" || item.category === "学生画像";
  const isReference = !!item.is_reference || item.category === "示例参考";
  const audienceClass = item.audience_class || (isStudentProfile ? "student" : "adult");
  const reflexNode = item.reflex_node || "reflection";
  const sensitiveCategory = item.sensitive_category || "none";
  return {
    ...item,
    audience_class: audienceClass,
    reflex_node: reflexNode,
    sensitive_category: sensitiveCategory,
    display_title: isStudentProfile ? item.display_title : cleanDisplayTitle(item.display_title || item.source_title),
    instructions: cleanDisplayText(item.instructions),
    is_student_profile: isStudentProfile,
    is_reference: isReference,
    is_enabled_for_user: item.enabled_for_user !== false,
    source_label: getAudienceLabel(audienceClass),
    review_label: getReviewLabel(item),
    topic_label: NODE_LABELS[reflexNode] || item.category || "综合支持",
    sensitive_label: sensitiveCategory !== "none" ? "需边界提示" : "",
    action_text: item.enabled_for_user === false ? "暂不开放" : isStudentProfile ? "开始测一测" : "填写",
    estimated_minutes: Math.max(1, Math.ceil((item.question_count || 0) / 5)),
  };
}

function withRowText(item) {
  const parts = [item.topic_label];
  if (item.question_count) parts.push(`${item.question_count} 题`);
  parts.push(`约 ${item.estimated_minutes} 分钟`);
  if (!item.is_enabled_for_user) parts.push("暂不开放");
  return { ...item, row_meta: parts.join(" / "), row_scene: assessmentScene(item) };
}

function matchesQuery(item, query) {
  if (!query) return true;
  const text = [
    item.id,
    item.display_title,
    item.source_title,
    item.category,
    item.topic_label,
    item.source_label,
    item.review_label,
    item.row_scene,
    (item.search_keywords || []).join(" "),
  ]
    .join(" ")
    .toLowerCase();
  return text.includes(query.toLowerCase());
}

function pickStarterCards(items, activeAudience) {
  const pool = (items || [])
    .map(normalizeAssessment)
    .map(withRowText)
    .filter((item) => item.is_enabled_for_user && !item.is_reference)
    .filter((item) => activeAudience === "all" || item.audience_class === activeAudience);
  const chosen = [];
  const usedIds = new Set();
  for (let i = 0; i < STARTER_MATCHERS.length && chosen.length < 3; i += 1) {
    const rx = STARTER_MATCHERS[i];
    const hit = pool.find((item) => !usedIds.has(item.id) && (rx.test(item.id || "") || rx.test(item.display_title || "")));
    if (hit) {
      usedIds.add(hit.id);
      chosen.push(hit);
    }
  }
  for (let i = 0; i < pool.length && chosen.length < 3; i += 1) {
    if (!usedIds.has(pool[i].id)) {
      usedIds.add(pool[i].id);
      chosen.push(pool[i]);
    }
  }
  return chosen;
}

function buildAssessmentSections(items, activeAudience, query) {
  if (!(items || []).length) {
    return [
      {
        key: "unavailable",
        title: "暂时没有开放的测一测",
        subtitle: "",
        emptyText: "测一测内容开放后会显示在这里。",
        items: [],
      },
    ];
  }
  const filtered = (items || [])
    .map(normalizeAssessment)
    .map(withRowText)
    .filter((item) => activeAudience === "all" || item.audience_class === activeAudience)
    .filter((item) => matchesQuery(item, query));

  const nodeMap = {};
  filtered.forEach((item) => {
    const key = item.reflex_node || "reflection";
    if (!nodeMap[key]) {
      nodeMap[key] = {
        key,
        title: NODE_LABELS[key] || "综合支持",
        subtitle: NODE_META[key] ? NODE_META[key].subtitle : "",
        emptyText: "",
        items: [],
      };
    }
    nodeMap[key].items.push(item);
  });

  const rank = (key) => (NODE_ORDER.indexOf(key) === -1 ? NODE_ORDER.length : NODE_ORDER.indexOf(key));
  const sections = Object.values(nodeMap).sort((a, b) => rank(a.key) - rank(b.key));
  if (!sections.length) {
    return [
      {
        key: "empty",
        title: (items || []).length ? "没有匹配内容" : "暂无可填写的测评",
        subtitle: "换一个分类或关键词再看",
        emptyText: (items || []).length ? "换一个分类或关键词再看。" : "当前没有向本账号开放的测评。可以稍后重试；这不是你的作答问题。",
        items: [],
      },
    ];
  }
  return sections;
}

function shortDate(value) {
  const matched = String(value || "").match(/^(\d{4})-(\d{2})-(\d{2})/);
  return matched ? `${Number(matched[2])}月${Number(matched[3])}日` : "时间待补充";
}

function formatRecentResult(item) {
  const isProfile = item && (item.worksheet_id === "student_profile_v1" || item.category === "学生画像");
  const dateText = shortDate(item.created_at);
  return {
    ...item,
    is_profile: isProfile,
    badge_text: isProfile ? "阶段性画像" : "测评记录",
    shortDateText: dateText,
    createdAtText: item.created_at ? String(item.created_at).slice(0, 16).replace("T", " ") : "时间待补充",
    worksheet_title: cleanDisplayTitle(item.worksheet_title || "测一测记录"),
    result_summary: cleanDisplayText(item.result_summary || "已保存本次观察记录"),
    row_subtitle: `${dateText}${item.result_summary ? " | " + cleanDisplayText(item.result_summary) : ""}`,
  };
}

Page({
  data: {
    uiThemeClass: getUiThemeClass(),
    isMinimalTheme: getUiTheme() === THEME_MINIMAL,
    loading: true,
    errorMessage: "",
    boundaryNotice: "",
    tabs: AUDIENCE_TABS,
    activeAudience: "parent",
    searchKeyword: "",
    allAssessments: [],
    starterCards: [],
    categories: [],
    visibleCount: 0,
    recentResults: [],
    recentLoginTip: "",
    infoItems: [
      { label: "内容来源", value: "项目内容库与已授权工作表" },
      { label: "结果用途", value: "用于自我观察、阶段性画像和练习记录" },
      { label: "数据保存", value: "提交后保存为本次测一测记录" },
      { label: "边界提示", value: "只作支持性参考，不替代专业帮助" },
    ],
  },

  onLoad(options = {}) {
    this._disposed = false;
    const requestedAudience = String(options.audience_class || "");
    const activeAudience = AUDIENCE_TABS.some((item) => item.key === requestedAudience) ? requestedAudience : this.data.activeAudience;
    const searchKeyword = safeDecode(options.query || "");
    this.setData({
      uiThemeClass: getUiThemeClass(),
      isMinimalTheme: getUiTheme() === THEME_MINIMAL,
      activeAudience,
      searchKeyword,
    });
    this.loadAssessments();
  },

  onShow() {
    this.setData({
      uiThemeClass: getUiThemeClass(),
      isMinimalTheme: getUiTheme() === THEME_MINIMAL,
    });
    if (!isLoggedIn() || (this._recentSession && !isCurrentAuthSession(this._recentSession))) {
      this.setData({ recentResults: [] });
    }
    this.loadRecentResults();
  },

  onUnload() {
    this._disposed = true;
    this._listReqId = (this._listReqId || 0) + 1;
    this._recentReqId = (this._recentReqId || 0) + 1;
  },

  refreshVisibleAssessments() {
    const categories = buildAssessmentSections(this.data.allAssessments, this.data.activeAudience, this.data.searchKeyword);
    const starterCards = pickStarterCards(this.data.allAssessments, this.data.activeAudience);
    this.setData({
      categories,
      starterCards,
      visibleCount: categories.reduce((total, section) => total + section.items.length, 0),
    });
  },

  async loadAssessments() {
    if (this._disposed) return;
    const session = captureAuthSession();
    const reqId = this._listReqId = (this._listReqId || 0) + 1;
    this.setData({ loading: true, errorMessage: "" });
    try {
      const result = await api.listAssessments();
      if (this._disposed || reqId !== this._listReqId || !isCurrentAuthSession(session)) return;
      this.setData({
        loading: false,
        boundaryNotice: result.boundary_notice || "",
        allAssessments: result.items || [],
      });
      this.refreshVisibleAssessments();
    } catch (error) {
      if (this._disposed || reqId !== this._listReqId || !isCurrentAuthSession(session)) return;
      this.setData({
        loading: false,
        errorMessage: formatRequestError(error, "测一测内容暂时没能加载出来，请检查网络后再试一次。"),
      });
    }
  },

  async loadRecentResults() {
    if (this._disposed) return;
    const reqId = this._recentReqId = (this._recentReqId || 0) + 1;
    const session = captureAuthSession();
    this._recentSession = session;
    if (!isLoggedIn() || !session.token) {
      this.setData({
        recentResults: [],
        recentLoginTip: "登录后可在这里回看最近测过的记录。",
      });
      return;
    }
    try {
      const result = await api.listAssessmentResults({ limit: 5 });
      if (this._disposed || reqId !== this._recentReqId || !isCurrentAuthSession(session)) return;
      this.setData({
        recentResults: (result.items || []).map(formatRecentResult),
        recentLoginTip: "",
      });
    } catch (error) {
      if (this._disposed || reqId !== this._recentReqId || !isCurrentAuthSession(session)) return;
      this.setData({
        recentResults: [],
        recentLoginTip: "最近记录暂时没能读取，请稍后再试。",
      });
    }
  },

  switchAudience(event) {
    const key = event.currentTarget.dataset.key || "all";
    vibrateLight();
    this.setData({ activeAudience: key });
    this.refreshVisibleAssessments();
  },

  jumpToSection(event) {
    const key = String((event.currentTarget.dataset && event.currentTarget.dataset.key) || "");
    if (!key || typeof wx.pageScrollTo !== "function") return;
    vibrateLight();
    wx.pageScrollTo({
      selector: `#section-${key}`,
      duration: 260,
    });
  },

  onSearchInput(event) {
    this.setData({ searchKeyword: event.detail.value || "" });
    this.refreshVisibleAssessments();
  },

  clearSearch() {
    this.setData({ searchKeyword: "" });
    this.refreshVisibleAssessments();
  },

  openAssessmentEntry(event) {
    if (!requireLogin({
      redirectUrl: "/pages/assessment/index",
      message: "请先登录后再填写测评。",
    })) {
      return;
    }
    const id = event.detail.id || event.currentTarget.dataset.id;
    const rawEnabled = event.detail.enabled !== undefined ? event.detail.enabled : event.currentTarget.dataset.enabled;
    const enabled = rawEnabled !== false && rawEnabled !== "false";
    if (!id) return;
    if (!enabled) {
      wx.showToast({ title: "内容仍在审核中", icon: "none" });
      return;
    }
    navigateSafe(`/pages/assessment-detail/index?id=${encodeURIComponent(id)}`);
  },

  openRecentResult(event) {
    const id = event.currentTarget.dataset.id || "";
    const worksheetId = event.currentTarget.dataset.worksheetId || "";
    if (!id) return;
    navigateSafe(`/pages/assessment-result/index?id=${encodeURIComponent(id)}&worksheet_id=${encodeURIComponent(worksheetId)}`);
  },

  goLogin() {
    requireLogin({
      redirectUrl: "/pages/assessment/index",
      message: "登录后可以查看自己的测评记录。",
    });
  },
});
