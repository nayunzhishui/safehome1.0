// Author: Antigravity | Date: 2026-12-07 | Tool created by Antigravity
const LATEST_TRAINING_RECOMMENDATION_KEY = "safehome:latestTrainingRecommendation";
const THREE_DAY_LIGHT_PLAN_KEY = "safehome:threeDayLightPlan";
const HOME_MICRO_RECORDS_KEY = "safehome_home_micro_records";
const PEER_RESONANCE_KEY = "safehome_peer_resonance";
const DEFAULT_VISIBLE_MICRO_CARDS = 4;

const { createSafeHomeApi } = require("../../services/api");
const { getAuthUser, isLoggedIn } = require("../../utils/authGuard");
const { navMetrics } = require("../../utils/nav-metrics");
const { getUiThemeClass } = require("../../utils/uiTheme");
const { groupTrainingLibrary } = require("../../utils/training-library");
const { CHILD_STAGE_OPTIONS, getPerfectionismTopicReleaseState, loadChildStage, saveChildStage, resolveTriageWorkshopUrl } = require("../../utils/perfectionismFlow");
const { FLAGSHIP_SPECIALTY, PROGRAM_LIST_URL } = require("../../utils/specialtyRegistry");
const safetyState = require("../../utils/safetyState");
const triageBundle = require("../../utils/generatedTriageClusters");

const api = createSafeHomeApi();
function readStorage(key, fb = "") {
  try { const v = wx.getStorageSync(key); return v === undefined || v === null || v === "" ? fb : v; } catch (e) { return fb; }
}
function navigateSafe(url) {
  if (!url || typeof wx.navigateTo !== "function") return;
  wx.navigateTo({ url, fail: () => { if (typeof wx.showToast === "function") wx.showToast({ title: "页面暂时未能打开，请稍后再试", icon: "none" }); } });
}
const CLUSTER_KEYWORDS = {
  "CL-01": ["作业", "考分", "成绩", "错题", "学习", "拖延"], "CL-02": ["早晨", "出门", "迟到", "书包", "起床"],
  "CL-03": ["睡前", "手机", "屏幕", "熬夜", "电子"], "CL-04": ["顶嘴", "关门", "沟通", "倾听", "情绪", "冲突"],
  "CL-05": ["班群", "通知", "比较", "面子", "评判", "羞耻"], "CL-06": ["分工", "伴侣", "家务", "两头", "过载", "补能"],
  "CL-07": ["自责", "发火", "内疚", "落地", "呼吸", "关怀"],
};
const triageClusters = () => (Array.isArray(triageBundle.scene_clusters) ? triageBundle.scene_clusters : []);
function buildClusterTabs(stage = "all") {
  return [{ id: "all", label: "全部" }, ...triageClusters().map((i) => ({ id: i.cluster_id, label: (i.stage_labels && i.stage_labels[stage]) || i.button_label }))];
}
function resolveClusterWorkshop(clusterId, stage = "all") {
  if (!clusterId || clusterId === "all") return null;
  const found = triageClusters().find((i) => i.cluster_id === clusterId), rec = found && found.recommended_workshop;
  const url = resolveTriageWorkshopUrl(rec, stage);
  return url && rec && rec.label ? { label: rec.label, url } : null;
}
function collectClusterCardIds(clusterId) {
  const found = triageClusters().find((i) => i.cluster_id === clusterId), ids = new Set();
  if (!found || !found.routes_by_temperature) return ids;
  Object.values(found.routes_by_temperature).forEach((r) => {
    if (!r) return;
    if (r.primary_card_id) ids.add(r.primary_card_id);
    if (r.backup_card_id) ids.add(r.backup_card_id);
    if (r.post_cool_card_id) ids.add(r.post_cool_card_id);
  });
  return ids;
}
function filterCardsByClusterAndQuery(cards, clusterId, query = "") {
  const list = Array.isArray(cards) ? cards : [];
  let scoped = list;
  if (clusterId && clusterId !== "all") {
    const directIds = collectClusterCardIds(clusterId), kws = CLUSTER_KEYWORDS[clusterId] || [], matched = [], seen = new Set();
    list.forEach((c) => { if (c && c.id && !seen.has(c.id) && directIds.has(c.id)) { seen.add(c.id); matched.push(c); } });
    list.forEach((c) => {
      if (!c || !c.id || seen.has(c.id)) return;
      const hay = `${c.title || ""} ${c.purpose || ""} ${(c.tags || []).join(" ")} ${(c.scenarios || []).join(" ")}`;
      if (kws.some((kw) => hay.includes(kw))) { seen.add(c.id); matched.push(c); }
    });
    scoped = matched;
  }
  const kw = String(query || "").trim().toLowerCase();
  return kw ? scoped.filter((c) => c && `${c.title || ""} ${c.purpose || ""} ${c.suitable_scene || ""} ${(c.tags || []).join(" ")} ${(c.scenarios || []).join(" ")}`.toLowerCase().includes(kw)) : scoped;
}
// P0-3: 按当前登录账号 owner_id（或游客 null）隔离读取首页分诊历史，防止跨账号泄露推荐。
function detectRecentTriageCluster() {
  const user = isLoggedIn() ? getAuthUser() : null, uid = user && user.id ? String(user.id) : "";
  const records = readStorage(HOME_MICRO_RECORDS_KEY, []);
  if (Array.isArray(records) && records.length) {
    for (let i = records.length - 1; i >= 0; i -= 1) {
      const rec = records[i];
      if (!rec || !rec.cluster_id) continue;
      const owner = rec.owner_id === undefined || rec.owner_id === null || rec.owner_id === "" ? null : String(rec.owner_id);
      if (uid ? owner === uid : owner === null) return String(rec.cluster_id);
    }
  }
  const map = readStorage(`${PEER_RESONANCE_KEY}:${uid ? `user:${uid}` : "guest"}`, null);
  if (map && typeof map === "object") {
    const ids = Object.keys(map).filter((id) => /^CL-0[1-7]$/.test(id));
    if (ids.length) return ids[ids.length - 1];
  }
  return "";
}
const recommendationStampText = (c, fb) => ((c && Number(c.duration_minutes) > 0) ? `约${Number(c.duration_minutes)}分钟` : (fb ? "轻起步" : "约3分钟"));
function reasonRows(rec, hasPlan) {
  const rows = [];
  if (rec.reason) rows.push({ label: "推荐理由", text: rec.reason });
  if (rec.todaySuggestion && !hasPlan) rows.push({ label: "今天可以这样做", text: rec.todaySuggestion });
  if (rec.longTermSuggestion) rows.push({ label: "长期方向", text: rec.longTermSuggestion });
  return rows;
}
function buildFallbackRecommendation(cards, stage = "all") {
  const list = Array.isArray(cards) ? cards : [];
  if (!list.length) return null;
  const available = new Map(list.map((c) => [c.id, c])), recentId = detectRecentTriageCluster();
  const matched = recentId ? triageClusters().find((i) => i.cluster_id === recentId) : null;
  let candidateIds = [], sourceLabel = "温和起步推荐", reason = "不用先完成测评，也可以先挑一张 3 分钟就能落地的小练习开始。";
  if (matched && matched.routes_by_temperature) {
    const mid = matched.routes_by_temperature["4_to_7_mid"] || {}, low = matched.routes_by_temperature["0_to_3_low"] || {};
    candidateIds = [mid.primary_card_id, low.primary_card_id, mid.backup_card_id, low.backup_card_id].filter((id) => id && available.has(id));
    if (candidateIds.length) {
      sourceLabel = `最近关注「${(matched.stage_labels && matched.stage_labels[stage]) || matched.button_label}」`;
      reason = mid.why_this_card || low.why_this_card || reason;
    }
  }
  if (!candidateIds.length) {
    candidateIds = ["three_second_pause", "exam_micro_start", "bedtime_15min_preview", "validation_before_advice"].filter((id) => available.has(id));
    if (!candidateIds.length) candidateIds = list.slice(0, 3).map((i) => i.id);
  }
  const uniqueIds = [...new Set(candidateIds)].slice(0, 3), picked = uniqueIds.map((id) => available.get(id)).filter(Boolean), primaryCard = picked[0] || null;
  return primaryCard ? {
    isFallback: true, cardIds: uniqueIds, cards: picked, primaryCard,
    stampText: recommendationStampText(primaryCard, true),
    reasonRows: [{ label: "为什么先推这一张", text: reason }],
    cardIdsText: uniqueIds.join(","), sourceLabel,
  } : null;
}
function planDays(days, completed) {
  let assigned = false;
  return days.map((day) => {
    const done = completed.has(day.cardId), state = done ? "done" : assigned ? "upcoming" : "current";
    if (!done) assigned = true;
    return { ...day, kicker: `${day.title}：${day.role}`, state };
  });
}

Page({
  data: {
    uiThemeClass: getUiThemeClass(), statusBarHeight: 44, scrolled: false, isHighRisk: false,
    latestRecommendation: null, recommendationReasonOpen: false, threeDayPlan: null,
    stageOptions: CHILD_STAGE_OPTIONS, activeStage: "all",
    clusterTabs: buildClusterTabs("all"), selectedClusterId: "all", selectedClusterWorkshop: null,
    searchQuery: "", filteredCards: [], visibleCards: [], filteredTotalCount: 0,
    microCardsExpanded: false, libraryStages: [], libraryExpanded: false, cardsLoading: true, cardsError: "",
  },
  onLoad() {
    this._disposed = false;
    this.setData({ uiThemeClass: getUiThemeClass(), statusBarHeight: Math.round(navMetrics().statusBar) });
  },
  onPageScroll(e) { const next = Boolean(e && Number(e.scrollTop) > 12); if (next !== this.data.scrolled) this.setData({ scrolled: next }); },
  applyMicroCardFilter(clusterId, query, expanded) {
    const matched = filterCardsByClusterAndQuery(this._availableCards || [], clusterId, query), isExp = Boolean(expanded);
    return { filteredCards: matched, visibleCards: isExp ? matched : matched.slice(0, DEFAULT_VISIBLE_MICRO_CARDS), filteredTotalCount: matched.length, microCardsExpanded: isExp };
  },
  async loadAvailableCards() {
    const loadId = (this._cardsLoadId = (this._cardsLoadId || 0) + 1), token = readStorage("auth_token", "");
    this._availableCards = []; this._completedCardIds = new Set();
    if (this._disposed) return;
    this.setData({ cardsLoading: true, cardsError: "", filteredCards: [], visibleCards: [], filteredTotalCount: 0, libraryStages: [], latestRecommendation: null, threeDayPlan: null });
    try {
      const result = await api.listCards();
      if (this._disposed || loadId !== this._cardsLoadId || token !== readStorage("auth_token", "")) return;
      const cards = result.items || [];
      this._availableCards = cards;
      this.setData({ cardsLoading: false, ...this.applyMicroCardFilter(this.data.selectedClusterId, this.data.searchQuery, this.data.microCardsExpanded), libraryStages: groupTrainingLibrary(cards) });
      this.loadLatestRecommendation();
      this.loadThreeDayPlan();
      this.filterCompletedRecommendations(getAuthUser());
    } catch (error) {
      if (!this._disposed && loadId === this._cardsLoadId && token === readStorage("auth_token", "")) {
        this.setData({ cardsLoading: false, cardsError: error.message || "可用练习暂时无法读取，请重试。" });
      }
    }
  },
  onHide() {
    this._cardsLoadId = (this._cardsLoadId || 0) + 1; this._availableCards = [];
    if (!this._disposed) this.setData({ filteredCards: [], visibleCards: [], filteredTotalCount: 0, libraryStages: [], latestRecommendation: null, threeDayPlan: null });
  },
  onUnload() { this._disposed = true; this._cardsLoadId = (this._cardsLoadId || 0) + 1; this._availableCards = []; },
  checkHighRisk() {
    const eng = safetyState && typeof safetyState.getEngineState === "function" ? safetyState.getEngineState() : null;
    const sup = safetyState && typeof safetyState.getSuppression === "function" ? safetyState.getSuppression() : null;
    return Boolean((eng && eng.current_tier === "high") || (sup && sup.scope === "global_72h_cooldown"));
  },
  enterHighRiskState() {
    this._availableCards = [];
    if (!this._disposed) {
      this.setData({
        isHighRisk: true, cardsLoading: false, cardsError: "",
        latestRecommendation: null, threeDayPlan: null,
        filteredCards: [], visibleCards: [], filteredTotalCount: 0, libraryStages: [],
      });
    }
  },
  openEmergencyGuide() {
    const url = "/pages/emergency-guide/index";
    if (typeof wx.navigateTo === "function") wx.navigateTo({ url, fail: () => { if (typeof wx.redirectTo === "function") wx.redirectTo({ url }); } });
    else if (typeof wx.redirectTo === "function") wx.redirectTo({ url });
  },
  async onShow() {
    this._disposed = false;
    const stage = loadChildStage(), highRisk = this.checkHighRisk();
    this.setData({ uiThemeClass: getUiThemeClass(), isHighRisk: highRisk, activeStage: stage, clusterTabs: buildClusterTabs(stage), selectedClusterWorkshop: resolveClusterWorkshop(this.data.selectedClusterId, stage) });
    if (highRisk) { this.enterHighRiskState(); return; }
    await this.loadAvailableCards();
  },
  selectStage(e) {
    const stage = e.currentTarget.dataset.stage;
    if (!stage || stage === this.data.activeStage) return;
    const next = saveChildStage(stage).id;
    this.setData({ activeStage: next, clusterTabs: buildClusterTabs(next), selectedClusterWorkshop: resolveClusterWorkshop(this.data.selectedClusterId, next) });
  },
  onSearchInput(e) { const q = String((e && e.detail && e.detail.value) || ""); this.setData({ searchQuery: q, ...this.applyMicroCardFilter(this.data.selectedClusterId, q, false) }); },
  clearSearch() { this.setData({ searchQuery: "", ...this.applyMicroCardFilter(this.data.selectedClusterId, "", false) }); },
  selectCluster(e) {
    const id = e.currentTarget.dataset.id || "all";
    if (id === this.data.selectedClusterId) return;
    this.setData({ selectedClusterId: id, selectedClusterWorkshop: resolveClusterWorkshop(id, this.data.activeStage), ...this.applyMicroCardFilter(id, this.data.searchQuery, false) });
  },
  openClusterWorkshop() { const ws = this.data.selectedClusterWorkshop; if (ws && ws.url) navigateSafe(ws.url); },
  toggleExpandCards() { this.setData(this.applyMicroCardFilter(this.data.selectedClusterId, this.data.searchQuery, !this.data.microCardsExpanded)); },
  openMicroCard(e) { const { id = "", title = "" } = e.currentTarget.dataset; if (id) navigateSafe(`/pages/task-detail/index?card_id=${encodeURIComponent(id)}&source=library&topic=${encodeURIComponent(title)}`); },
  async filterCompletedRecommendations(user) {
    if (!user || this._disposed) return;
    const loadId = this._cardsLoadId, token = readStorage("auth_token", "");
    try {
      const plan = await api.getTrainingPlan();
      if (this._disposed || loadId !== this._cardsLoadId || token !== readStorage("auth_token", "")) return;
      if (plan && plan.high_risk_active) {
        if (safetyState && typeof safetyState.applyRiskAssessment === "function") safetyState.applyRiskAssessment({ risk_tier: "high", risk_level: "high" });
        this.enterHighRiskState();
        return;
      }
      const completed = new Set(plan.recently_completed_card_ids || []);
      if (!completed.size) return;
      this._completedCardIds = completed;
      const rec = this.data.latestRecommendation, lightPlan = this.data.threeDayPlan;
      const cardIds = rec ? [...rec.cardIds.filter((id) => !completed.has(id)), ...rec.cardIds.filter((id) => completed.has(id))] : [];
      const cardById = {};
      if (rec) rec.cards.forEach((c) => { cardById[c.id] = c; });
      const cards = cardIds.map((id) => ({ ...cardById[id], recentlyCompleted: completed.has(id) })).filter((c) => c.id);
      const primaryCard = cards[0] || null;
      this.setData({
        latestRecommendation: rec ? { ...rec, cardIds, cards, primaryCard, stampText: recommendationStampText(primaryCard, rec.isFallback), cardIdsText: cardIds.slice(0, 3).join(",") } : null,
        threeDayPlan: lightPlan ? { ...lightPlan, days: planDays(lightPlan.days, completed) } : null,
      });
    } catch (e) {}
  },
  loadLatestRecommendation() {
    let rec = readStorage(LATEST_TRAINING_RECOMMENDATION_KEY, null);
    const list = this._availableCards || [], available = new Map(list.map((c) => [c.id, c]));
    const cardIds = rec && Array.isArray(rec.cardIds) ? rec.cardIds.filter((id) => available.has(id)) : [];
    if (!cardIds.length) {
      this.setData({ recommendationReasonOpen: false, latestRecommendation: buildFallbackRecommendation(list, this.data.activeStage) });
      return;
    }
    rec = { ...rec, cardIds, cards: cardIds.map((id) => available.get(id)) };
    const primaryCard = rec.cards[0] || null, plan = readStorage(THREE_DAY_LIGHT_PLAN_KEY, null);
    const hasPlan = Boolean(plan && plan.sourceType === "assessment" && Array.isArray(plan.days) && plan.days.length);
    this.setData({
      recommendationReasonOpen: false,
      latestRecommendation: {
        ...rec, isFallback: false, cards: rec.cards.slice(0, 3), primaryCard,
        stampText: recommendationStampText(primaryCard, false), reasonRows: reasonRows(rec, hasPlan),
        cardIdsText: rec.cardIds.slice(0, 3).join(","), sourceLabel: rec.sourceTitle || "最近推荐",
      },
    });
  },
  loadThreeDayPlan() {
    const plan = readStorage(THREE_DAY_LIGHT_PLAN_KEY, null);
    if (!plan || plan.sourceType !== "assessment" || !Array.isArray(plan.days) || !plan.days.length) { this.setData({ threeDayPlan: null }); return; }
    const available = new Map((this._availableCards || []).map((c) => [c.id, c]));
    const days = plan.days.filter((d) => available.has(d.cardId)).map((d) => ({ ...d, cardTitle: available.get(d.cardId).title }));
    this.setData({ threeDayPlan: days.length ? { ...plan, days: planDays(days.slice(0, 3), this._completedCardIds || new Set()) } : null });
  },
  openPlanDay(e) {
    const id = e.currentTarget.dataset.cardId || "";
    if (!id) { wx.showToast({ title: "这一天还没有对应训练卡。", icon: "none" }); return; }
    navigateSafe(`/pages/task-detail/index?card_id=${encodeURIComponent(id)}&source=plan`);
  },
  openLatestRecommendation() {
    const rec = this.data.latestRecommendation;
    if (!rec || !rec.cardIdsText) { wx.showToast({ title: "还没有可用推荐，可先在下方挑一张练习卡。", icon: "none" }); return; }
    navigateSafe(`/pages/task-detail/index?card_ids=${encodeURIComponent(rec.cardIdsText)}&source=recommendation`);
  },
  toggleRecommendationReason() { this.setData({ recommendationReasonOpen: !this.data.recommendationReasonOpen }); },
  toggleLibrary() { this.setData({ libraryExpanded: !this.data.libraryExpanded }); },
  openLibraryCategory(e) { const { ids, label } = e.currentTarget.dataset; if (ids) navigateSafe(`/pages/task-detail/index?card_ids=${encodeURIComponent(ids)}&source=library&topic=${encodeURIComponent(label || "")}`); },
  openAssessment() { navigateSafe("/pages/assessment/index"); },
  openPerfectionismTopic() { navigateSafe(getPerfectionismTopicReleaseState().allowed ? FLAGSHIP_SPECIALTY.topicUrl : PROGRAM_LIST_URL); },
  openPerfectionismWorkshop() { navigateSafe(getPerfectionismTopicReleaseState().allowed ? FLAGSHIP_SPECIALTY.workshopUrl : PROGRAM_LIST_URL); },
  openPerfectionismSelfCheck() { navigateSafe(getPerfectionismTopicReleaseState().allowed ? FLAGSHIP_SPECIALTY.selfCheckUrl : PROGRAM_LIST_URL); },
  openHotTopicsCards() { navigateSafe("/pages/hot-topics/index?tab=cards"); },
  openPhraseFlipLibrary() { navigateSafe("/pages/hot-topics/index?tab=phrases"); },
  openPersonalizedPlan() { navigateSafe("/subpackages/tools/pages/personalized-plan/index?tab=rhythm"); },
  openProgramList() { navigateSafe(PROGRAM_LIST_URL); },
  openTherapeuticAssessment() { navigateSafe("/subpackages/ta/pages/therapeutic-assessment/index"); },
  openCourses() { navigateSafe("/subpackages/pilot/pages/course/index"); },
});
